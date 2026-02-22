/**
 * JITTEr — Writer Module
 * Keystroke biometrics engine + exam session controller.
 *
 * Tracks typing rhythm (dwell time, flight time, digraph latency) to build
 * a "typing passport" that proves the registered student actually wrote the
 * response. Detects paste events, abnormal bursts, and pattern anomalies.
 */

(() => {
  "use strict";

  // ─── State ───────────────────────────────────────────────────────────
  const state = {
    examActive: false,
    examId: null,
    studentName: "",
    startTime: null,
    endTime: null,
    timerInterval: null,
    timeLimitMs: 60 * 60 * 1000, // default 1 hour

    // Keystroke biometrics
    keystrokes: [],        // raw keystroke events
    dwellTimes: [],        // key-down to key-up per key
    flightTimes: [],       // key-up to next key-down
    digraphs: {},          // pair latencies e.g. "th" → [45, 52, 48]
    lastKeyDown: null,     // timestamp of last keydown
    lastKeyUp: null,       // timestamp of last keyup
    lastKey: null,         // last key pressed

    // Violation tracking
    pasteEvents: [],
    focusViolations: [],
    abnormalBursts: [],

    // Typing rhythm analysis
    typingWindows: [],     // avg speed per 30-second window
    currentWindow: { start: null, count: 0 },
    windowDurationMs: 30000,

    // Thresholds
    burstThreshold: 15,      // chars per second that triggers burst alert
    minDwellMs: 10,          // below this = likely programmatic
    maxDwellMs: 800,         // above this = likely idle, not a real keystroke
  };

  // ─── DOM References ──────────────────────────────────────────────────
  const $ = (sel) => document.querySelector(sel);
  const setupPanel = $("#setup-panel");
  const writingPanel = $("#writing-panel");
  const submitPanel = $("#submit-panel");
  const confirmationPanel = $("#confirmation-panel");
  const editor = $("#exam-editor");
  const violationOverlay = $("#violation-overlay");
  const lockdownCurtain = $("#lockdown-curtain");

  // ─── Utility ─────────────────────────────────────────────────────────
  function now() { return performance.now(); }
  function timestamp() { return Date.now(); }

  function sha256(message) {
    const encoder = new TextEncoder();
    const data = encoder.encode(message);
    return crypto.subtle.digest("SHA-256", data).then((buf) => {
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    });
  }

  function show(el) { el.classList.remove("hidden"); }
  function hide(el) { el.classList.add("hidden"); }

  // ─── Exam Session Control ───────────────────────────────────────────
  function startExam() {
    const name = $("#student-name").value.trim();
    const code = $("#exam-code").value.trim();

    if (!name || !code) {
      alert("Please enter your name and exam code.");
      return;
    }

    state.studentName = name;
    state.examId = code;
    state.startTime = timestamp();
    state.examActive = true;
    state.currentWindow.start = now();

    $("#exam-title").textContent = code;

    hide(setupPanel);
    show(writingPanel);
    editor.focus();

    startTimer();
    notifyBackground("exam-started", {
      examId: code,
      student: name,
      startTime: state.startTime,
    });
  }

  function startTimer() {
    const deadline = state.startTime + state.timeLimitMs;
    state.timerInterval = setInterval(() => {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        clearInterval(state.timerInterval);
        $("#time-remaining").textContent = "TIME UP";
        showSubmitPanel();
        return;
      }
      const mins = Math.floor(remaining / 60000);
      const secs = Math.floor((remaining % 60000) / 1000);
      $("#time-remaining").textContent =
        `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
    }, 1000);
  }

  function showSubmitPanel() {
    const analysis = analyzeTypingPattern();
    $("#authenticity-score").textContent = analysis.authenticityLabel;
    $("#authenticity-score").className = `value ${analysis.authenticityClass}`;
    $("#paste-count").textContent = state.pasteEvents.length;
    $("#focus-violations").textContent = state.focusViolations.length;
    $("#total-keystrokes").textContent = state.keystrokes.length;

    hide(writingPanel);
    show(submitPanel);
  }

  async function submitExam() {
    state.endTime = timestamp();
    state.examActive = false;
    clearInterval(state.timerInterval);

    const passport = await buildPassport();

    hide(submitPanel);
    show(confirmationPanel);
    $("#passport-hash").textContent = passport.hash;

    // Enable passport download
    const btnDownload = $("#btn-download-passport");
    if (btnDownload) {
      btnDownload.addEventListener("click", () => downloadPassport(passport));
    }

    notifyBackground("exam-submitted", passport);
  }

  function downloadPassport(passport) {
    const exportData = { ...passport };
    delete exportData.raw; // raw is internal, not needed in export
    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `jitter-passport-${state.examId}-${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // ─── Keystroke Biometrics Engine ────────────────────────────────────
  function onKeyDown(e) {
    if (!state.examActive) return;

    const t = now();
    const key = e.key;

    // Record raw keystroke
    state.keystrokes.push({
      type: "down",
      key: key,
      code: e.code,
      time: t,
      timestamp: timestamp(),
    });

    // Flight time: gap between last key-up and this key-down
    if (state.lastKeyUp !== null) {
      const flight = t - state.lastKeyUp;
      state.flightTimes.push(flight);

      // Digraph latency
      if (state.lastKey) {
        const pair = state.lastKey + key;
        if (!state.digraphs[pair]) state.digraphs[pair] = [];
        state.digraphs[pair].push(flight);
      }
    }

    state.lastKeyDown = t;
    state.lastKey = key;

    // Typing window tracking
    trackWindow(t);

    // Update word count
    updateWordCount();

    // Update rhythm indicator
    updateRhythmIndicator(t);
  }

  function onKeyUp(e) {
    if (!state.examActive) return;

    const t = now();

    state.keystrokes.push({
      type: "up",
      key: e.key,
      code: e.code,
      time: t,
      timestamp: timestamp(),
    });

    // Dwell time: how long the key was held
    if (state.lastKeyDown !== null) {
      const dwell = t - state.lastKeyDown;
      state.dwellTimes.push(dwell);

      // Flag suspiciously fast keystrokes (programmatic injection)
      if (dwell < state.minDwellMs) {
        flagAnomaly("micro-dwell", {
          key: e.key,
          dwell: dwell,
          time: timestamp(),
        });
      }
    }

    state.lastKeyUp = t;
  }

  function onPaste(e) {
    if (!state.examActive) return;

    const pastedText = (e.clipboardData || window.clipboardData).getData("text");
    state.pasteEvents.push({
      time: timestamp(),
      length: pastedText.length,
      preview: pastedText.substring(0, 50),
    });

    showViolation(
      "Paste Detected",
      `You pasted ${pastedText.length} characters. This has been recorded. Pasting is discouraged during exams.`
    );
  }

  // ─── Typing Window Analysis ─────────────────────────────────────────
  function trackWindow(t) {
    if (state.currentWindow.start === null) {
      state.currentWindow.start = t;
      state.currentWindow.count = 0;
    }

    state.currentWindow.count++;

    const elapsed = t - state.currentWindow.start;
    if (elapsed >= state.windowDurationMs) {
      const charsPerSec = state.currentWindow.count / (elapsed / 1000);
      state.typingWindows.push({
        start: state.currentWindow.start,
        duration: elapsed,
        count: state.currentWindow.count,
        rate: charsPerSec,
      });

      // Detect abnormal bursts
      if (charsPerSec > state.burstThreshold) {
        state.abnormalBursts.push({
          time: timestamp(),
          rate: charsPerSec,
          window: state.typingWindows.length - 1,
        });
        flagAnomaly("burst", { rate: charsPerSec });
      }

      // Reset window
      state.currentWindow.start = t;
      state.currentWindow.count = 0;
    }
  }

  // ─── Rhythm Analysis ────────────────────────────────────────────────
  function analyzeTypingPattern() {
    const result = {
      totalKeystrokes: state.keystrokes.length,
      avgDwell: mean(state.dwellTimes),
      stdDwell: stddev(state.dwellTimes),
      avgFlight: mean(state.flightTimes),
      stdFlight: stddev(state.flightTimes),
      dwellConsistency: coefficientOfVariation(state.dwellTimes),
      flightConsistency: coefficientOfVariation(state.flightTimes),
      pasteCount: state.pasteEvents.length,
      burstCount: state.abnormalBursts.length,
      focusViolationCount: state.focusViolations.length,
      digraphCount: Object.keys(state.digraphs).length,
    };

    // Authenticity scoring
    let score = 100;

    // Heavy paste usage
    score -= state.pasteEvents.length * 15;

    // Abnormal bursts suggest copy-paste or auto-type
    score -= state.abnormalBursts.length * 10;

    // Focus violations
    score -= state.focusViolations.length * 5;

    // Very low dwell variance = robotic typing
    if (result.dwellConsistency < 0.1 && state.dwellTimes.length > 50) {
      score -= 20;
    }

    // Very low flight variance = robotic typing
    if (result.flightConsistency < 0.1 && state.flightTimes.length > 50) {
      score -= 20;
    }

    // Too few keystrokes for the content
    const textLen = editor.value.length;
    if (textLen > 0 && state.keystrokes.length / 2 < textLen * 0.3) {
      score -= 25; // probably pasted most of it
    }

    score = Math.max(0, Math.min(100, score));

    result.authenticityScore = score;
    if (score >= 80) {
      result.authenticityLabel = `${score}% — Human`;
      result.authenticityClass = "score-good";
    } else if (score >= 50) {
      result.authenticityLabel = `${score}% — Suspicious`;
      result.authenticityClass = "score-warn";
    } else {
      result.authenticityLabel = `${score}% — Flagged`;
      result.authenticityClass = "score-bad";
    }

    return result;
  }

  // ─── Typing Passport ────────────────────────────────────────────────
  async function buildPassport() {
    const analysis = analyzeTypingPattern();
    const content = editor.value;

    const payload = {
      version: "1.0.0",
      examId: state.examId,
      student: state.studentName,
      startTime: state.startTime,
      endTime: state.endTime,
      content: content,
      wordCount: content.split(/\s+/).filter(Boolean).length,
      biometrics: {
        totalKeystrokes: analysis.totalKeystrokes,
        avgDwellMs: analysis.avgDwell,
        stdDwellMs: analysis.stdDwell,
        avgFlightMs: analysis.avgFlight,
        stdFlightMs: analysis.stdFlight,
        dwellConsistency: analysis.dwellConsistency,
        flightConsistency: analysis.flightConsistency,
        digraphPairs: Object.keys(state.digraphs).length,
        topDigraphs: getTopDigraphs(10),
      },
      violations: {
        pasteEvents: state.pasteEvents,
        focusViolations: state.focusViolations,
        abnormalBursts: state.abnormalBursts,
      },
      authenticityScore: analysis.authenticityScore,
      typingWindows: state.typingWindows,
    };

    const serialized = JSON.stringify(payload);
    const hash = await sha256(serialized);

    return {
      ...payload,
      hash: hash,
      raw: serialized,
    };
  }

  function getTopDigraphs(n) {
    return Object.entries(state.digraphs)
      .map(([pair, times]) => ({
        pair,
        count: times.length,
        avgMs: mean(times),
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, n);
  }

  // ─── Focus / Visibility Tracking ────────────────────────────────────
  function onVisibilityChange() {
    if (!state.examActive) return;

    if (document.hidden) {
      state.focusViolations.push({
        type: "tab-hidden",
        time: timestamp(),
      });
      show(lockdownCurtain);
      notifyBackground("violation", { type: "tab-hidden" });
    } else {
      hide(lockdownCurtain);
    }
  }

  function onWindowBlur() {
    if (!state.examActive) return;

    state.focusViolations.push({
      type: "window-blur",
      time: timestamp(),
    });
    notifyBackground("violation", { type: "window-blur" });
  }

  // ─── Anomaly Flagging ───────────────────────────────────────────────
  function flagAnomaly(type, data) {
    notifyBackground("anomaly", { type, ...data });
  }

  // ─── Violation Overlay ──────────────────────────────────────────────
  function showViolation(title, message) {
    $("#violation-title").textContent = title;
    $("#violation-message").textContent = message;
    show(violationOverlay);
  }

  function dismissViolation() {
    hide(violationOverlay);
    editor.focus();
  }

  // ─── UI Helpers ─────────────────────────────────────────────────────
  function updateWordCount() {
    const text = editor.value;
    const count = text.split(/\s+/).filter(Boolean).length;
    $("#wc-value").textContent = count;
  }

  function updateRhythmIndicator(t) {
    const dots = document.querySelectorAll(".rhythm-dot");
    const index = state.keystrokes.length % dots.length;
    dots.forEach((dot, i) => {
      dot.classList.toggle("active", i === index);
    });
  }

  // ─── Math Helpers ───────────────────────────────────────────────────
  function mean(arr) {
    if (!arr.length) return 0;
    return arr.reduce((a, b) => a + b, 0) / arr.length;
  }

  function stddev(arr) {
    if (arr.length < 2) return 0;
    const m = mean(arr);
    const variance = arr.reduce((sum, val) => sum + (val - m) ** 2, 0) / (arr.length - 1);
    return Math.sqrt(variance);
  }

  function coefficientOfVariation(arr) {
    const m = mean(arr);
    if (m === 0) return 0;
    return stddev(arr) / m;
  }

  // ─── Background Communication ───────────────────────────────────────
  function notifyBackground(action, data) {
    try {
      chrome.runtime.sendMessage({ source: "jitter-writer", action, data });
    } catch (err) {
      // Extension context may be invalidated; log but don't crash
      console.warn("[JITTEr] Could not reach background:", err.message);
    }
  }

  // ─── Keyboard Shortcut Prevention ───────────────────────────────────
  function blockShortcuts(e) {
    if (!state.examActive) return;

    // Block Ctrl+C, Ctrl+V outside editor (allow inside for basic editing)
    // Block Ctrl+Tab, Alt+Tab (browser handles Alt+Tab, but we log it)
    // Block F12 (dev tools)
    if (e.key === "F12") {
      e.preventDefault();
      showViolation("Blocked", "Developer tools are not allowed during the exam.");
      return;
    }

    // Block Ctrl+Shift+I (dev tools)
    if (e.ctrlKey && e.shiftKey && e.key === "I") {
      e.preventDefault();
      showViolation("Blocked", "Developer tools are not allowed during the exam.");
      return;
    }

    // Block Ctrl+U (view source)
    if (e.ctrlKey && e.key === "u") {
      e.preventDefault();
    }
  }

  // ─── Context Menu Prevention ────────────────────────────────────────
  function blockContextMenu(e) {
    if (!state.examActive) return;
    e.preventDefault();
  }

  // ─── Initialize ─────────────────────────────────────────────────────
  function init() {
    // Setup panel
    $("#btn-start-exam").addEventListener("click", startExam);

    // Editor events
    editor.addEventListener("keydown", onKeyDown);
    editor.addEventListener("keyup", onKeyUp);
    editor.addEventListener("paste", onPaste);

    // Submit flow
    document.getElementById("btn-submit-exam")?.addEventListener("click", submitExam);
    document.getElementById("btn-back-to-writing")?.addEventListener("click", () => {
      hide(submitPanel);
      show(writingPanel);
      editor.focus();
    });

    // Violation overlay
    $("#btn-dismiss-violation").addEventListener("click", dismissViolation);

    // Focus / visibility tracking
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("blur", onWindowBlur);

    // Lockdown: block shortcuts and context menu
    document.addEventListener("keydown", blockShortcuts);
    document.addEventListener("contextmenu", blockContextMenu);

    // Listen for messages from background
    chrome.runtime?.onMessage?.addListener((msg) => {
      if (msg.action === "force-submit") {
        showSubmitPanel();
      }
      if (msg.action === "update-timer") {
        state.timeLimitMs = msg.data.timeLimitMs;
      }
    });

    // Ctrl+Enter to go to submit
    editor.addEventListener("keydown", (e) => {
      if (e.ctrlKey && e.key === "Enter") {
        showSubmitPanel();
      }
    });
  }

  init();
})();
