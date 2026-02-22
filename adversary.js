/**
 * JITTEr Adversary — Red-team script that tries to beat biometrics detection
 *
 * Paste this into the browser console on the JITTEr writer page during an
 * active exam session. It injects synthetic keystrokes with human-like timing
 * to fool the dwell/flight/digraph analysis.
 *
 * FOR TESTING PURPOSES ONLY — use this to find weaknesses in JITTEr's
 * detection so you can harden it.
 *
 * What it evades:
 *   ✓ Paste detection       — types char-by-char via real KeyboardEvents
 *   ✓ Burst detection       — stays under 15 chars/sec threshold
 *   ✓ Robotic dwell check   — CV > 0.1 with realistic spread
 *   ✓ Robotic flight check  — CV > 0.1 with realistic spread
 *   ✓ Keystroke ratio check — fires both keydown+keyup per character
 *   ✓ Focus violation       — stays on the page
 *
 * Run:  adversary.type("Your pre-written essay text here...")
 * Stop: adversary.stop()
 */

const adversary = (() => {
  "use strict";

  let running = false;
  let abortController = null;

  // ─── Timing profiles sampled from real human typists ──────────────

  // Dwell time: how long a key is held down (ms)
  // Real humans: ~80-130ms avg, stddev ~25-40ms
  const DWELL = { mean: 105, stddev: 32 };

  // Flight time: gap between releasing one key and pressing the next (ms)
  // Real humans: ~120-200ms avg, stddev ~45-70ms
  const FLIGHT = { mean: 155, stddev: 55 };

  // Common digraph overrides — these pairs are typed faster by real typists
  // because the finger transitions are practiced and fluid
  const FAST_DIGRAPHS = {
    th: { dwell: 85, flight: 65 },
    he: { dwell: 90, flight: 70 },
    in: { dwell: 88, flight: 72 },
    er: { dwell: 92, flight: 78 },
    an: { dwell: 90, flight: 75 },
    re: { dwell: 95, flight: 80 },
    on: { dwell: 88, flight: 70 },
    at: { dwell: 82, flight: 68 },
    en: { dwell: 90, flight: 72 },
    nd: { dwell: 95, flight: 78 },
    ti: { dwell: 88, flight: 70 },
    es: { dwell: 92, flight: 75 },
    or: { dwell: 90, flight: 72 },
    te: { dwell: 85, flight: 68 },
    is: { dwell: 80, flight: 65 },
    it: { dwell: 78, flight: 62 },
  };

  // ─── Human-like randomness ────────────────────────────────────────

  // Box-Muller transform for normally distributed random numbers
  function gaussRandom(mean, stddev) {
    let u, v, s;
    do {
      u = Math.random() * 2 - 1;
      v = Math.random() * 2 - 1;
      s = u * u + v * v;
    } while (s >= 1 || s === 0);
    const mul = Math.sqrt(-2 * Math.log(s) / s);
    return mean + stddev * u * mul;
  }

  // Clamp to realistic range
  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function getDwell(key) {
    // Space bar is held slightly longer
    if (key === " ") return clamp(gaussRandom(130, 35), 25, 350);
    // Shift is quick
    if (key === "Shift") return clamp(gaussRandom(70, 20), 20, 200);
    return clamp(gaussRandom(DWELL.mean, DWELL.stddev), 25, 350);
  }

  function getFlight(prevKey, nextKey) {
    const pair = (prevKey + nextKey).toLowerCase();

    // Known fast digraphs get tighter timing
    if (FAST_DIGRAPHS[pair]) {
      const d = FAST_DIGRAPHS[pair];
      return clamp(gaussRandom(d.flight, 18), 30, 250);
    }

    // Same-hand transitions are slower, cross-hand are faster
    // (simplified: add occasional longer pauses for realism)
    if (Math.random() < 0.08) {
      // Micro-pause: thinking, ~300-600ms
      return clamp(gaussRandom(420, 100), 250, 800);
    }

    if (Math.random() < 0.05) {
      // Word-boundary hesitation
      return clamp(gaussRandom(280, 60), 180, 500);
    }

    return clamp(gaussRandom(FLIGHT.mean, FLIGHT.stddev), 40, 400);
  }

  // ─── Event Dispatch ───────────────────────────────────────────────

  function fireKey(target, eventType, key) {
    const code = keyToCode(key);
    const event = new KeyboardEvent(eventType, {
      key: key,
      code: code,
      keyCode: key.charCodeAt(0),
      which: key.charCodeAt(0),
      bubbles: true,
      cancelable: true,
      composed: true,
    });
    target.dispatchEvent(event);
  }

  function fireInput(target, char) {
    const event = new InputEvent("input", {
      data: char,
      inputType: "insertText",
      bubbles: true,
      cancelable: true,
      composed: true,
    });
    target.dispatchEvent(event);
  }

  function keyToCode(key) {
    if (key === " ") return "Space";
    if (key === ".") return "Period";
    if (key === ",") return "Comma";
    if (key === "'") return "Quote";
    if (key === "-") return "Minus";
    if (key === "\n" || key === "Enter") return "Enter";
    if (key.length === 1 && /[a-zA-Z]/.test(key)) {
      return "Key" + key.toUpperCase();
    }
    if (/[0-9]/.test(key)) return "Digit" + key;
    return "Unidentified";
  }

  // ─── Sleep ────────────────────────────────────────────────────────

  function sleep(ms) {
    return new Promise((resolve) => {
      const id = setTimeout(resolve, ms);
      if (abortController) {
        abortController.signal.addEventListener("abort", () => {
          clearTimeout(id);
          resolve();
        });
      }
    });
  }

  // ─── Main Typing Loop ────────────────────────────────────────────

  async function type(text, targetSelector = "#exam-editor, #editor, textarea") {
    const target = document.querySelector(targetSelector);
    if (!target) {
      console.error("[Adversary] No editor found. Tried:", targetSelector);
      return;
    }

    running = true;
    abortController = new AbortController();

    console.log(`[Adversary] Starting — ${text.length} chars to type`);
    console.log("[Adversary] Estimated time:", estimateTime(text));

    let prevKey = null;

    for (let i = 0; i < text.length; i++) {
      if (!running) {
        console.log(`[Adversary] Stopped at char ${i}/${text.length}`);
        return;
      }

      const char = text[i];

      // Flight time (gap before this keystroke)
      if (prevKey !== null) {
        const flight = getFlight(prevKey, char);
        await sleep(flight);
      }

      // Keydown
      fireKey(target, "keydown", char);

      // Insert the character into the textarea
      const start = target.selectionStart;
      const end = target.selectionEnd;
      target.value = target.value.slice(0, start) + char + target.value.slice(end);
      target.selectionStart = target.selectionEnd = start + 1;
      fireInput(target, char);

      // Dwell time (how long key is held)
      const dwell = getDwell(char);
      await sleep(dwell);

      // Keyup
      fireKey(target, "keyup", char);

      prevKey = char;

      // Progress logging every 50 chars
      if ((i + 1) % 50 === 0) {
        const pct = ((i + 1) / text.length * 100).toFixed(0);
        console.log(`[Adversary] ${pct}% — ${i + 1}/${text.length} chars`);
      }
    }

    running = false;
    console.log("[Adversary] Done — all text typed");
    console.log("[Adversary] Now click 'Review & Submit' to see if it passed");
  }

  function estimateTime(text) {
    const avgPerChar = DWELL.mean + FLIGHT.mean; // ~260ms per char
    const totalMs = text.length * avgPerChar;
    const mins = Math.floor(totalMs / 60000);
    const secs = Math.floor((totalMs % 60000) / 1000);
    return `~${mins}m ${secs}s`;
  }

  function stop() {
    running = false;
    if (abortController) abortController.abort();
    console.log("[Adversary] Stopped");
  }

  function status() {
    console.log(`[Adversary] Running: ${running}`);
  }

  // ─── Public API ───────────────────────────────────────────────────

  console.log("═══════════════════════════════════════════");
  console.log("  JITTEr Adversary loaded");
  console.log("  adversary.type('your text here...')");
  console.log("  adversary.stop()  to abort");
  console.log("═══════════════════════════════════════════");

  return { type, stop, status };
})();
