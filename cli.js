#!/usr/bin/env node

/**
 * JITTEr CLI — Analyze and verify exam typing passports
 *
 * Usage:
 *   jitter analyze  <passport.json>         Analyze biometrics from a passport
 *   jitter verify   <passport.json>         Verify SHA-256 hash integrity
 *   jitter compare  <a.json> <b.json>       Compare typing patterns between two sessions
 *   jitter report   <passport.json> [--out]  Generate a full text report
 *   jitter help                              Show this help message
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

// ─── Helpers ──────────────────────────────────────────────────────────────

function die(msg) {
  console.error(`Error: ${msg}`);
  process.exit(1);
}

function loadPassport(filePath) {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) die(`File not found: ${resolved}`);
  try {
    return JSON.parse(fs.readFileSync(resolved, "utf8"));
  } catch {
    die(`Invalid JSON: ${resolved}`);
  }
}

function mean(arr) {
  if (!arr || !arr.length) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function stddev(arr) {
  if (!arr || arr.length < 2) return 0;
  const m = mean(arr);
  const variance = arr.reduce((sum, val) => sum + (val - m) ** 2, 0) / (arr.length - 1);
  return Math.sqrt(variance);
}

function cv(arr) {
  const m = mean(arr);
  return m === 0 ? 0 : stddev(arr) / m;
}

function sha256(str) {
  return crypto.createHash("sha256").update(str).digest("hex");
}

function formatMs(ms) {
  return `${ms.toFixed(1)} ms`;
}

function bar(value, max, width = 30) {
  const filled = Math.round((value / max) * width);
  return "\u2588".repeat(Math.min(filled, width)) + "\u2591".repeat(Math.max(0, width - filled));
}

function scoreLabel(score) {
  if (score >= 80) return `${score}% — Human`;
  if (score >= 50) return `${score}% — Suspicious`;
  return `${score}% — Flagged`;
}

function divider(title) {
  const line = "\u2500".repeat(50);
  if (title) {
    console.log(`\n${line}`);
    console.log(`  ${title}`);
    console.log(line);
  } else {
    console.log(line);
  }
}

// ─── Commands ─────────────────────────────────────────────────────────────

function cmdAnalyze(file) {
  const p = loadPassport(file);
  const bio = p.biometrics;
  const v = p.violations || {};

  divider("JITTEr Passport Analysis");
  console.log(`  Student:     ${p.student}`);
  console.log(`  Exam ID:     ${p.examId}`);
  console.log(`  Words:       ${p.wordCount}`);
  console.log(`  Duration:    ${((p.endTime - p.startTime) / 60000).toFixed(1)} min`);
  console.log(`  Score:       ${scoreLabel(p.authenticityScore)}`);

  divider("Keystroke Biometrics");
  console.log(`  Total keystrokes:   ${bio.totalKeystrokes}`);
  console.log(`  Avg dwell time:     ${formatMs(bio.avgDwellMs)}`);
  console.log(`  Std dwell time:     ${formatMs(bio.stdDwellMs)}`);
  console.log(`  Avg flight time:    ${formatMs(bio.avgFlightMs)}`);
  console.log(`  Std flight time:    ${formatMs(bio.stdFlightMs)}`);
  console.log(`  Dwell consistency:  ${(bio.dwellConsistency * 100).toFixed(1)}% CV`);
  console.log(`  Flight consistency: ${(bio.flightConsistency * 100).toFixed(1)}% CV`);
  console.log(`  Unique digraphs:    ${bio.digraphPairs}`);

  if (bio.topDigraphs && bio.topDigraphs.length > 0) {
    divider("Top Digraphs");
    const maxCount = bio.topDigraphs[0].count;
    for (const d of bio.topDigraphs) {
      const pair = JSON.stringify(d.pair).padEnd(6);
      console.log(`  ${pair} ${bar(d.count, maxCount, 20)} ${d.count}x  avg ${formatMs(d.avgMs)}`);
    }
  }

  divider("Violations");
  const pastes = v.pasteEvents || [];
  const focus = v.focusViolations || [];
  const bursts = v.abnormalBursts || [];
  console.log(`  Paste events:       ${pastes.length}`);
  console.log(`  Focus violations:   ${focus.length}`);
  console.log(`  Abnormal bursts:    ${bursts.length}`);

  if (pastes.length > 0) {
    console.log("\n  Paste details:");
    for (const pe of pastes) {
      console.log(`    - ${pe.length} chars: "${pe.preview}${pe.length > 50 ? "..." : ""}"`);
    }
  }

  if (p.typingWindows && p.typingWindows.length > 0) {
    divider("Typing Rate Over Time");
    const maxRate = Math.max(...p.typingWindows.map((w) => w.rate));
    for (let i = 0; i < p.typingWindows.length; i++) {
      const w = p.typingWindows[i];
      const label = `Window ${(i + 1).toString().padStart(2)}`;
      console.log(`  ${label} ${bar(w.rate, maxRate, 25)} ${w.rate.toFixed(1)} ch/s`);
    }
  }

  console.log();
}

function cmdVerify(file) {
  const p = loadPassport(file);

  divider("Hash Verification");
  console.log(`  Student:  ${p.student}`);
  console.log(`  Exam ID:  ${p.examId}`);

  if (!p.hash) {
    console.log("  Status:   No hash found in passport");
    process.exit(1);
  }

  // The passport hash covers the raw serialized payload (without the hash itself)
  if (p.raw) {
    const computed = sha256(p.raw);
    const match = computed === p.hash;
    console.log(`  Stored:   ${p.hash}`);
    console.log(`  Computed: ${computed}`);
    console.log(`  Status:   ${match ? "VERIFIED — Hash matches" : "MISMATCH — Passport may have been tampered with"}`);
    process.exit(match ? 0 : 1);
  } else {
    // Try hashing without hash/raw fields
    const copy = { ...p };
    delete copy.hash;
    delete copy.raw;
    const serialized = JSON.stringify(copy);
    const computed = sha256(serialized);
    const match = computed === p.hash;
    console.log(`  Stored:   ${p.hash}`);
    console.log(`  Computed: ${computed}`);
    console.log(`  Status:   ${match ? "VERIFIED" : "CANNOT VERIFY — missing raw payload"}`);
    process.exit(match ? 0 : 1);
  }
}

function cmdCompare(fileA, fileB) {
  const a = loadPassport(fileA);
  const b = loadPassport(fileB);

  divider("Typing Pattern Comparison");
  console.log(`  Session A: ${a.student} — ${a.examId}`);
  console.log(`  Session B: ${b.student} — ${b.examId}`);

  const fields = [
    { label: "Avg dwell (ms)", a: a.biometrics.avgDwellMs, b: b.biometrics.avgDwellMs },
    { label: "Std dwell (ms)", a: a.biometrics.stdDwellMs, b: b.biometrics.stdDwellMs },
    { label: "Avg flight (ms)", a: a.biometrics.avgFlightMs, b: b.biometrics.avgFlightMs },
    { label: "Std flight (ms)", a: a.biometrics.stdFlightMs, b: b.biometrics.stdFlightMs },
    { label: "Dwell CV", a: a.biometrics.dwellConsistency, b: b.biometrics.dwellConsistency },
    { label: "Flight CV", a: a.biometrics.flightConsistency, b: b.biometrics.flightConsistency },
    { label: "Keystrokes", a: a.biometrics.totalKeystrokes, b: b.biometrics.totalKeystrokes },
    { label: "Auth score", a: a.authenticityScore, b: b.authenticityScore },
  ];

  divider("Metric Comparison");
  console.log(`  ${"Metric".padEnd(20)} ${"Session A".padStart(12)} ${"Session B".padStart(12)} ${"Diff %".padStart(10)}`);
  console.log(`  ${"─".repeat(20)} ${"─".repeat(12)} ${"─".repeat(12)} ${"─".repeat(10)}`);

  for (const f of fields) {
    const av = typeof f.a === "number" ? f.a : 0;
    const bv = typeof f.b === "number" ? f.b : 0;
    const diff = av === 0 ? 0 : ((bv - av) / av) * 100;
    console.log(
      `  ${f.label.padEnd(20)} ${av.toFixed(1).padStart(12)} ${bv.toFixed(1).padStart(12)} ${(diff >= 0 ? "+" : "") + diff.toFixed(1).padStart(9)}%`
    );
  }

  // Compare top digraphs if available
  const aDigraphs = a.biometrics.topDigraphs || [];
  const bDigraphs = b.biometrics.topDigraphs || [];
  if (aDigraphs.length > 0 && bDigraphs.length > 0) {
    divider("Digraph Overlap");
    const aPairs = new Set(aDigraphs.map((d) => d.pair));
    const bPairs = new Set(bDigraphs.map((d) => d.pair));
    const shared = [...aPairs].filter((p) => bPairs.has(p));
    console.log(`  Shared top digraphs: ${shared.length} / ${aPairs.size}`);
    if (shared.length > 0) {
      for (const pair of shared) {
        const ad = aDigraphs.find((d) => d.pair === pair);
        const bd = bDigraphs.find((d) => d.pair === pair);
        const diff = ad.avgMs === 0 ? 0 : ((bd.avgMs - ad.avgMs) / ad.avgMs) * 100;
        console.log(
          `    ${JSON.stringify(pair).padEnd(6)}  A: ${formatMs(ad.avgMs).padStart(10)}  B: ${formatMs(bd.avgMs).padStart(10)}  (${diff >= 0 ? "+" : ""}${diff.toFixed(1)}%)`
        );
      }
    }
  }

  // Same-author heuristic
  const dwellDiff = Math.abs(a.biometrics.avgDwellMs - b.biometrics.avgDwellMs);
  const flightDiff = Math.abs(a.biometrics.avgFlightMs - b.biometrics.avgFlightMs);
  divider("Same-Author Heuristic");
  if (dwellDiff < 20 && flightDiff < 30) {
    console.log("  Result: LIKELY SAME AUTHOR — typing rhythms are very similar");
  } else if (dwellDiff < 40 && flightDiff < 60) {
    console.log("  Result: POSSIBLY SAME AUTHOR — some variation in rhythm");
  } else {
    console.log("  Result: LIKELY DIFFERENT AUTHORS — significant rhythm differences");
  }

  console.log();
}

function cmdReport(file, outPath) {
  // Redirect console.log to capture output
  const lines = [];
  const origLog = console.log;
  const origErr = console.error;
  console.log = (...args) => lines.push(args.join(" "));
  console.error = (...args) => lines.push(args.join(" "));

  cmdAnalyze(file);

  // Restore
  console.log = origLog;
  console.error = origErr;

  const report = lines.join("\n");

  if (outPath) {
    fs.writeFileSync(outPath, report, "utf8");
    console.log(`Report written to ${outPath}`);
  } else {
    console.log(report);
  }
}

function cmdHelp() {
  console.log(`
JITTEr CLI — Analyze and verify exam typing passports

Usage:
  jitter analyze  <passport.json>              Analyze biometrics from a passport
  jitter verify   <passport.json>              Verify SHA-256 hash integrity
  jitter compare  <a.json> <b.json>            Compare typing patterns between sessions
  jitter report   <passport.json> [--out file]  Generate a full text report
  jitter help                                   Show this help message

Examples:
  jitter analyze exam-2024-final.json
  jitter verify  exam-2024-final.json
  jitter compare student-a.json student-b.json
  jitter report  exam-2024-final.json --out report.txt
`);
}

// ─── Main ─────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const command = args[0];

if (!command || command === "help" || command === "--help" || command === "-h") {
  cmdHelp();
  process.exit(0);
}

switch (command) {
  case "analyze":
    if (!args[1]) die("Usage: jitter analyze <passport.json>");
    cmdAnalyze(args[1]);
    break;

  case "verify":
    if (!args[1]) die("Usage: jitter verify <passport.json>");
    cmdVerify(args[1]);
    break;

  case "compare":
    if (!args[1] || !args[2]) die("Usage: jitter compare <a.json> <b.json>");
    cmdCompare(args[1], args[2]);
    break;

  case "report": {
    if (!args[1]) die("Usage: jitter report <passport.json> [--out file]");
    const outIdx = args.indexOf("--out");
    const outPath = outIdx !== -1 ? args[outIdx + 1] : null;
    cmdReport(args[1], outPath);
    break;
  }

  default:
    die(`Unknown command: ${command}\nRun "jitter help" for usage.`);
}
