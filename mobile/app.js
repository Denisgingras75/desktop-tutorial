/**
 * JITTEr Mobile — PWA Exam Writer
 *
 * Same keystroke biometrics engine as the Chrome extension,
 * adapted for mobile touch keyboards. No extension APIs needed.
 *
 * Touch keyboards fire the same keydown/keyup/input events,
 * but with some differences:
 *   - Some keys report as "Unidentified" on older Android
 *   - Autocorrect can insert text without individual key events
 *   - Swipe typing produces a single input event for whole words
 *
 * We handle all of these by tracking both key events AND input events,
 * using input timing as a fallback biometric signal when key events
 * are unreliable.
 */

(() => {
  "use strict";

  // ─── State ───────────────────────────────────────────────────────
  const state = {
    active: false,
    student: "",
    examId: "",
    startTime: null,
    endTime: null,
    timerHandle: null,
    timeLimitMs: 60 * 60 * 1000,

    // Keystroke biometrics
    keyEvents: [],
    dwellTimes: [],
    flightTimes: [],
    digraphs: {},
    lastKeyDown: null,
    lastKeyUp: null,
    lastKey: null,

    // Input-level biometrics (fallback for touch keyboards)
    inputEvents: [],
    lastInputTime: null,
    inputIntervals: [],

    // Violations
    pasteEvents: [],
    focusLosses: [],
    bursts: [],

    // Typing windows (30s buckets)
    windows: [],
    curWindow: { start: null, count: 0 },
    windowMs: 30000,

    // Thresholds
    burstRate: 15,
    minDwell: 8,
  };

  // ─── DOM ─────────────────────────────────────────────────────────
  const $ = (s) => document.querySelector(s);
  const screens = {
    setup: $("#screen-setup"),
    write: $("#screen-write"),
    review: $("#screen-review"),
    done: $("#screen-done"),
  };
  const editor = $("#editor");

  function showScreen(name) {
    Object.values(screens).forEach((s) => s.classList.remove("active"));
    screens[name].classList.add("active");
    if (name === "write") {
      $("#info-bar").classList.remove("hidden");
    }
  }

  function show(el) { el.classList.remove("hidden"); }
  function hide(el) { el.classList.add("hidden"); }

  // ─── Utilities ───────────────────────────────────────────────────
  const now = () => performance.now();
  const ts = () => Date.now();

  async function sha256(msg) {
    const data = new TextEncoder().encode(msg);
    const buf = await crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  function mean(a) { return a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0; }
  function stddev(a) {
    if (a.length < 2) return 0;
    const m = mean(a);
    return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1));
  }
  function cv(a) { const m = mean(a); return m ? stddev(a) / m : 0; }

  // ─── Exam Control ───────────────────────────────────────────────
  function startExam() {
    const name = $("#inp-name").value.trim();
    const code = $("#inp-code").value.trim();
    if (!name || !code) {
      toast("Enter your name and exam code.");
      return;
    }

    state.student = name;
    state.examId = code;
    state.startTime = ts();
    state.active = true;
    state.curWindow.start = now();

    $("#lockdown-pill").textContent = "LOCKED";
    $("#lockdown-pill").className = "pill pill-on";

    showScreen("write");
    editor.focus();
    startTimer();
  }

  function startTimer() {
    const deadline = state.startTime + state.timeLimitMs;
    state.timerHandle = setInterval(() => {
      const rem = deadline - Date.now();
      if (rem <= 0) {
        clearInterval(state.timerHandle);
        $("#timer").textContent = "TIME UP";
        goToReview();
        return;
      }
      const m = Math.floor(rem / 60000);
      const s = Math.floor((rem % 60000) / 1000);
      $("#timer").textContent = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    }, 1000);
  }

  function goToReview() {
    const a = analyze();
    $("#r-score").textContent = a.label;
    $("#r-score").className = `stat-value ${a.cls}`;
    $("#r-keys").textContent = state.keyEvents.length;
    $("#r-pastes").textContent = state.pasteEvents.length;
    $("#r-violations").textContent = state.focusLosses.length;

    const text = editor.value;
    $("#r-preview").textContent = text.length > 200 ? text.slice(0, 200) + "..." : text;

    showScreen("review");
  }

  async function submitExam() {
    state.endTime = ts();
    state.active = false;
    clearInterval(state.timerHandle);

    $("#lockdown-pill").textContent = "DONE";
    $("#lockdown-pill").className = "pill pill-off";

    const passport = await buildPassport();
    $("#hash-box").textContent = passport.hash;

    // Store locally
    try {
      const stored = JSON.parse(localStorage.getItem("jitter-sessions") || "[]");
      stored.push(passport);
      localStorage.setItem("jitter-sessions", JSON.stringify(stored));
    } catch { /* storage full or unavailable */ }

    // Enable passport download
    const btnDl = $("#btn-download");
    if (btnDl) {
      btnDl.addEventListener("click", () => {
        const exportData = { ...passport };
        delete exportData.raw;
        const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `jitter-passport-${state.examId}-${Date.now()}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      });
    }

    showScreen("done");
  }

  // ─── Keystroke Biometrics ───────────────────────────────────────
  function onKeyDown(e) {
    if (!state.active) return;
    const t = now();
    const key = e.key;

    state.keyEvents.push({ type: "d", key, code: e.code, t, ts: ts() });

    // Flight time
    if (state.lastKeyUp !== null) {
      const flight = t - state.lastKeyUp;
      state.flightTimes.push(flight);

      if (state.lastKey && key.length === 1 && state.lastKey.length === 1) {
        const pair = state.lastKey + key;
        if (!state.digraphs[pair]) state.digraphs[pair] = [];
        state.digraphs[pair].push(flight);
      }
    }

    state.lastKeyDown = t;
    state.lastKey = key;
    trackWindow(t);
    updateUI();
  }

  function onKeyUp(e) {
    if (!state.active) return;
    const t = now();

    state.keyEvents.push({ type: "u", key: e.key, code: e.code, t, ts: ts() });

    if (state.lastKeyDown !== null) {
      const dwell = t - state.lastKeyDown;
      state.dwellTimes.push(dwell);

      if (dwell < state.minDwell) {
        state.bursts.push({ type: "micro-dwell", dwell, t: ts() });
      }
    }

    state.lastKeyUp = t;
  }

  // ─── Input-Level Biometrics (touch keyboard fallback) ───────────
  function onInput(e) {
    if (!state.active) return;
    const t = now();

    const entry = {
      type: e.inputType,
      data: e.data,
      t,
      ts: ts(),
    };
    state.inputEvents.push(entry);

    // Track intervals between input events
    if (state.lastInputTime !== null) {
      state.inputIntervals.push(t - state.lastInputTime);
    }
    state.lastInputTime = t;

    // Detect swipe typing: long words inserted as single input
    if (e.inputType === "insertText" && e.data && e.data.length > 3) {
      // Likely swipe or autocomplete — record but don't flag as paste
      entry.likelySwipe = true;
    }

    updateUI();
  }

  // ─── Paste Detection ───────────────────────────────────────────
  function onPaste(e) {
    if (!state.active) return;
    const text = (e.clipboardData || window.clipboardData)?.getData("text") || "";
    state.pasteEvents.push({
      t: ts(),
      len: text.length,
      preview: text.substring(0, 50),
    });
    toast(`Paste detected (${text.length} chars). This is recorded.`);
  }

  // ─── Focus / Visibility ─────────────────────────────────────────
  function onVisChange() {
    if (!state.active) return;
    if (document.hidden) {
      state.focusLosses.push({ type: "hidden", t: ts() });
      show($("#curtain"));
    } else {
      hide($("#curtain"));
    }
  }

  function onBlur() {
    if (!state.active) return;
    state.focusLosses.push({ type: "blur", t: ts() });
  }

  // ─── Typing Windows ────────────────────────────────────────────
  function trackWindow(t) {
    if (!state.curWindow.start) {
      state.curWindow.start = t;
      state.curWindow.count = 0;
    }
    state.curWindow.count++;

    const elapsed = t - state.curWindow.start;
    if (elapsed >= state.windowMs) {
      const rate = state.curWindow.count / (elapsed / 1000);
      state.windows.push({
        start: state.curWindow.start,
        dur: elapsed,
        count: state.curWindow.count,
        rate,
      });
      if (rate > state.burstRate) {
        state.bursts.push({ type: "burst", rate, t: ts() });
      }
      state.curWindow = { start: t, count: 0 };
    }
  }

  // ─── Analysis ───────────────────────────────────────────────────
  function analyze() {
    const result = {
      keys: state.keyEvents.length,
      avgDwell: mean(state.dwellTimes),
      stdDwell: stddev(state.dwellTimes),
      avgFlight: mean(state.flightTimes),
      stdFlight: stddev(state.flightTimes),
      cvDwell: cv(state.dwellTimes),
      cvFlight: cv(state.flightTimes),
      avgInputInterval: mean(state.inputIntervals),
      cvInputInterval: cv(state.inputIntervals),
      pastes: state.pasteEvents.length,
      burstCount: state.bursts.length,
      focusLosses: state.focusLosses.length,
    };

    let score = 100;
    score -= state.pasteEvents.length * 15;
    score -= state.bursts.length * 10;
    score -= state.focusLosses.length * 5;

    // Robotic typing detection
    if (result.cvDwell < 0.1 && state.dwellTimes.length > 30) score -= 20;
    if (result.cvFlight < 0.1 && state.flightTimes.length > 30) score -= 20;

    // Input interval consistency (touch fallback)
    if (result.cvInputInterval < 0.08 && state.inputIntervals.length > 30) score -= 15;

    // Content vs keystroke ratio
    const textLen = editor.value.length;
    if (textLen > 0) {
      const keyRatio = state.keyEvents.length / 2 / textLen;
      // If we have very few key events relative to text, lots was pasted/swiped
      if (keyRatio < 0.2) score -= 25;
    }

    score = Math.max(0, Math.min(100, score));

    if (score >= 80) {
      result.label = `${score}% Human`;
      result.cls = "score-good";
    } else if (score >= 50) {
      result.label = `${score}% Suspicious`;
      result.cls = "score-warn";
    } else {
      result.label = `${score}% Flagged`;
      result.cls = "score-bad";
    }
    result.score = score;
    return result;
  }

  // ─── Passport ───────────────────────────────────────────────────
  async function buildPassport() {
    const a = analyze();
    const content = editor.value;

    const payload = {
      version: "1.0.0-mobile",
      platform: "pwa",
      examId: state.examId,
      student: state.student,
      startTime: state.startTime,
      endTime: state.endTime,
      content,
      wordCount: content.split(/\s+/).filter(Boolean).length,
      biometrics: {
        totalKeyEvents: a.keys,
        totalInputEvents: state.inputEvents.length,
        avgDwellMs: a.avgDwell,
        stdDwellMs: a.stdDwell,
        avgFlightMs: a.avgFlight,
        stdFlightMs: a.stdFlight,
        avgInputIntervalMs: a.avgInputInterval,
        cvDwell: a.cvDwell,
        cvFlight: a.cvFlight,
        cvInputInterval: a.cvInputInterval,
        digraphPairs: Object.keys(state.digraphs).length,
        topDigraphs: Object.entries(state.digraphs)
          .map(([pair, times]) => ({ pair, count: times.length, avgMs: mean(times) }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 10),
      },
      violations: {
        pasteEvents: state.pasteEvents,
        focusLosses: state.focusLosses,
        bursts: state.bursts,
      },
      authenticityScore: a.score,
      windows: state.windows,
    };

    const raw = JSON.stringify(payload);
    const hash = await sha256(raw);

    return { ...payload, hash, raw };
  }

  // ─── UI Updates ─────────────────────────────────────────────────
  function updateUI() {
    const text = editor.value;
    const words = text.split(/\s+/).filter(Boolean).length;
    $("#word-count").textContent = `${words} word${words !== 1 ? "s" : ""}`;
    $("#keystroke-count").textContent = `${state.keyEvents.length} keys`;

    // Rhythm dots
    const dots = document.querySelectorAll("#rhythm .dot");
    const idx = state.keyEvents.length % dots.length;
    dots.forEach((d, i) => d.classList.toggle("active", i === idx));
  }

  // ─── Toast ──────────────────────────────────────────────────────
  function toast(msg) {
    const el = $("#toast");
    $("#toast-msg").textContent = msg;
    show(el);
    setTimeout(() => hide(el), 3500);
  }

  // ─── Event Binding ──────────────────────────────────────────────
  function init() {
    // Setup
    $("#btn-start").addEventListener("click", startExam);
    $("#inp-code").addEventListener("keydown", (e) => {
      if (e.key === "Enter") startExam();
    });

    // Editor biometrics
    editor.addEventListener("keydown", onKeyDown);
    editor.addEventListener("keyup", onKeyUp);
    editor.addEventListener("input", onInput);
    editor.addEventListener("paste", onPaste);

    // Review / submit
    $("#btn-review").addEventListener("click", goToReview);
    $("#btn-back").addEventListener("click", () => {
      showScreen("write");
      editor.focus();
    });
    $("#btn-submit").addEventListener("click", submitExam);

    // Focus / visibility lockdown
    document.addEventListener("visibilitychange", onVisChange);
    window.addEventListener("blur", onBlur);

    // Block context menu during exam
    document.addEventListener("contextmenu", (e) => {
      if (state.active) e.preventDefault();
    });

    // Register service worker
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("sw.js").catch(() => {});
    }
  }

  init();
})();
