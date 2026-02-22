# JITTEr Security Assessment: Keystroke Biometrics Gaps vs. TypingDNA

## Executive Summary

JITTEr implements keystroke biometrics from scratch using simple statistical
measures (mean, standard deviation, coefficient of variation). Comparing this
against what TypingDNA and the academic literature demonstrate is possible in
keystroke dynamics reveals **fundamental architectural gaps** — not just missing
features, but flawed assumptions about what typing rhythm analysis can and
cannot prove.

**Overall severity: HIGH.** JITTEr's biometric system can be defeated by a
moderately motivated student, and its "authenticity scores" create a false
sense of security for instructors.

---

## 1. No Enrollment Baseline — The Core Problem

**Severity: CRITICAL**

TypingDNA works by first *enrolling* a user — collecting their typing pattern
across multiple sessions to build a statistical profile. Authentication then
compares new input against that known profile.

JITTEr does none of this. It collects biometrics during a single exam session
and analyzes them in isolation. There is no baseline for the student. The
system literally cannot answer the question "is this the same person who
registered?" because it never learned who that person types like.

**What JITTEr actually measures:** Whether typing *looks human* — not whether
it's the *right* human.

**Impact:** A friend with natural typing patterns can take the exam for a
student and score 100% authenticity. The system has no way to detect this.

**Affected code:**
- `writer.js:273-331` — `analyzeTypingPattern()` only checks for robotic
  patterns, never compares against a stored profile
- `cli.js:232-243` — `cmdCompare()` same-author heuristic uses fixed thresholds
  (20ms dwell / 30ms flight) instead of trained models

---

## 2. Trivially Gameable Scoring System

**Severity: HIGH**

The authenticity score starts at 100 and subtracts fixed penalties:

| Violation | Penalty |
|-----------|---------|
| Paste event | -15 |
| Abnormal burst | -10 |
| Focus violation | -5 |
| Robotic dwell (CV < 0.1) | -20 |
| Robotic flight (CV < 0.1) | -20 |
| Low keystroke ratio | -25 |

**Problems:**

1. **Additive penalties are predictable.** A cheater who avoids paste and tab
   switches while typing out pre-memorized answers gets 100%.
2. **The "robotic" threshold (CV < 0.1) is far too generous.** TypingDNA
   research shows humans typically have CV of 0.15-0.40 for dwell times.
   A replay attack with even moderate jitter would pass.
3. **No positive verification.** The score only penalizes bad signals — it
   never requires positive evidence of humanity or identity.
4. **Burst threshold of 15 chars/sec is high.** Professional typists hit
   8-10 chars/sec. The threshold should be lower, but even then, burst
   detection alone is insufficient.

**Affected code:** `writer.js:288-316`, `mobile/app.js:314-334`

---

## 3. No Anti-Replay / Anti-Spoofing

**Severity: HIGH**

TypingDNA implements anti-spoofing by:
- Detecting synthetic keyboard events injected via JavaScript
- Checking for timing patterns that match known replay signatures
- Using `isTrusted` event property verification
- Analyzing timing distribution shapes, not just summary stats

JITTEr does none of this:
- **No `isTrusted` check on events.** A script can `dispatchEvent()` with fake
  keydown/keyup events and JITTEr will record them identically to real input.
- **Only summary statistics are analyzed** (mean, stddev, CV). Two completely
  different typing sessions with similar averages are indistinguishable.
- **No timing distribution analysis.** Human typing follows specific
  statistical distributions (roughly log-normal for inter-key intervals).
  JITTEr doesn't check distribution shape.

**Attack:** Record a legitimate typing session's keystroke timings, then replay
them via `dispatchEvent()` with the target text. JITTEr will score it as
100% authentic.

**Affected code:** `writer.js:149-219` — `onKeyDown`/`onKeyUp` never check
`e.isTrusted`

---

## 4. Client-Side Only — No Server Verification

**Severity: HIGH**

All biometric analysis, scoring, and hash generation happens in the browser.
There is no server-side component.

- The SHA-256 hash covers the passport JSON, but the passport is generated
  client-side, so a student can modify the code, generate a fake passport
  with perfect scores, and produce a valid hash for it.
- Chrome extension code is inspectable and modifiable. Students can:
  - Modify `analyzeTypingPattern()` to always return score 100
  - Remove violation tracking entirely
  - Replace the biometrics engine with dummy data
- The `raw` field included in the passport contains the pre-hash payload,
  making it trivial to verify tampering — but also trivial to forge.

**Affected code:**
- `writer.js:334-374` — `buildPassport()` runs entirely client-side
- `writer.js:62-70` — `sha256()` provides integrity but not authenticity
  (no signing key)

---

## 5. Lockdown Bypass

**Severity: MEDIUM**

The browser lockdown is enforcement-by-JavaScript in a content script:

1. **Dev tools blocking is trivially bypassed.** Students can:
   - Launch dev tools before installing the extension
   - Use `--remote-debugging-port` Chrome flag
   - Use a second browser entirely
   - Use a separate device (phone, tablet, another computer)
2. **Copy/paste blocking only covers the current browser.** Content on a
   phone screen can be read and manually typed.
3. **`lockdown.js` runs at `document_start`** but can be disabled by
   unloading the extension, running Chrome with `--disable-extensions`, or
   using a modified extension package.
4. **Tab switch detection** relies on `chrome.tabs.onActivated` which doesn't
   fire for OS-level window switches (Alt+Tab to a different application).

**Affected code:**
- `lockdown.js:72-91` — key blocking on non-exam pages
- `lockdown.js:33-58` — copy/paste interception
- `background.js:205-241` — tab monitoring

---

## 6. Weak Same-Author Comparison

**Severity: MEDIUM**

The CLI `compare` command uses hardcoded thresholds:

```javascript
if (dwellDiff < 20 && flightDiff < 30) {
  // "LIKELY SAME AUTHOR"
} else if (dwellDiff < 40 && flightDiff < 60) {
  // "POSSIBLY SAME AUTHOR"
}
```

**Problems:**
- TypingDNA uses ML models trained on large datasets to determine authorship.
  Fixed ms thresholds have no empirical basis and produce high false-positive
  and false-negative rates.
- Only compares aggregate means. Two people with similar average speeds but
  completely different digraph profiles would be flagged as same author.
- Doesn't use the digraph comparison data it actually computes — the digraph
  overlap section is printed but not factored into the verdict.

**Affected code:** `cli.js:232-243`

---

## 7. Mobile PWA Has Weaker Biometrics

**Severity: MEDIUM**

The mobile PWA (`mobile/app.js`) has additional weaknesses:

- **No lockdown enforcement.** The PWA has no ability to block other apps,
  prevent screenshots, or detect app switching beyond basic
  `visibilitychange` events.
- **Touch keyboard unreliability.** The code acknowledges that Android
  keyboards often report keys as `"Unidentified"`, degrading digraph
  tracking.
- **Swipe typing.** Words entered via swipe appear as single input events.
  The code marks these as `likelySwipe` but doesn't penalize or account for
  them in scoring, creating a way to enter pre-composed text that looks
  like natural input.
- **localStorage for session storage.** Passports stored in localStorage
  can be trivially read and modified by any script on the same origin.

**Affected code:** `mobile/app.js:217-243`, `mobile/app.js:164-168`

---

## 8. Missing Biometric Dimensions

**Severity: MEDIUM**

TypingDNA and academic research use additional biometric signals that JITTEr
ignores:

| Signal | TypingDNA | JITTEr |
|--------|-----------|--------|
| Key pressure (where available) | Yes | No |
| Typing cadence patterns (acceleration/deceleration) | Yes | No |
| Error correction patterns (backspace frequency/timing) | Yes | No |
| Pause-before-word patterns | Yes | No |
| N-graph analysis (trigraphs, quadgraphs) | Yes | No (digraphs only) |
| Per-finger timing profiles | Yes | No |
| Fatigue modeling (rhythm drift over time) | Yes | No |
| Language-specific models | Yes | No |
| Cross-session drift compensation | Yes | No (single session) |

---

## 9. Timing Precision Concerns

**Severity: LOW**

JITTEr uses `performance.now()` for sub-millisecond timing, which is good.
However:
- Browsers reduce `performance.now()` precision to 5-100 microseconds as a
  Spectre mitigation. This affects the fidelity of dwell time measurements
  for fast typists.
- The code doesn't account for event loop delays — if the main thread is busy,
  keydown/keyup event handlers fire late, skewing biometric measurements.
- No calibration or baseline correction for system load.

**Affected code:** `writer.js:59` — `function now() { return performance.now(); }`

---

## Summary of Gaps

| # | Issue | Severity | Exploitability |
|---|-------|----------|----------------|
| 1 | No enrollment baseline | CRITICAL | Trivial — anyone can take the exam |
| 2 | Gameable scoring | HIGH | Easy — avoid obvious triggers |
| 3 | No anti-replay/spoofing | HIGH | Moderate — requires scripting |
| 4 | Client-side only | HIGH | Easy — modify extension code |
| 5 | Lockdown bypass | MEDIUM | Easy — use second device |
| 6 | Weak comparison | MEDIUM | N/A — affects instructor tools |
| 7 | Mobile PWA gaps | MEDIUM | Trivial — no lockdown |
| 8 | Missing biometric dimensions | MEDIUM | N/A — reduces detection power |
| 9 | Timing precision | LOW | N/A — minor accuracy impact |

---

## Recommendations

1. **Implement enrollment.** Require students to complete typing exercises
   before exams to build a baseline profile. Compare exam biometrics against
   the enrolled profile using proper distance metrics (e.g., Manhattan
   distance or Mahalanobis distance on digraph vectors).

2. **Add `isTrusted` checks.** Reject keyboard events where `e.isTrusted`
   is `false` — this blocks programmatic event injection.

3. **Move scoring server-side.** The biometric analysis and scoring must
   happen on a server the student cannot modify. Send raw keystroke timings
   to a backend; return the score.

4. **Use distribution analysis.** Check that timing distributions match
   expected human patterns (log-normal inter-key intervals, specific
   digraph timing fingerprints) rather than just checking summary stats.

5. **Consider integrating TypingDNA or a similar service.** Their API
   provides enrollment, matching, and anti-spoofing that would take
   significant effort to replicate correctly.

6. **Digital signatures instead of hashes.** Replace SHA-256 hashing with
   asymmetric signing (server holds the private key) so passports cannot be
   forged client-side.

7. **Lower the robotic detection thresholds.** CV < 0.15 is a more
   appropriate threshold for flagging robotic patterns, based on published
   keystroke dynamics research.

8. **Add n-graph analysis.** Track trigraphs and quadgraphs in addition to
   digraphs for richer biometric profiles.
