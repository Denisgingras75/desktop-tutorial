/**
 * JITTEr CLI — Unit Tests
 *
 * Tests the CLI tool commands: analyze, verify, compare, report.
 * Uses Node.js built-in test runner (node --test).
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");

const CLI = path.resolve(__dirname, "..", "cli.js");
const FIXTURES = path.resolve(__dirname, "fixtures");
const PASSPORT_A = path.join(FIXTURES, "sample-passport.json");
const PASSPORT_B = path.join(FIXTURES, "sample-passport-b.json");
const PASSPORT_VERIFIED = path.join(FIXTURES, "sample-passport-verified.json");

function run(...args) {
  return execFileSync("node", [CLI, ...args], {
    encoding: "utf8",
    timeout: 10000,
  });
}

function runExpectFail(...args) {
  try {
    execFileSync("node", [CLI, ...args], {
      encoding: "utf8",
      timeout: 10000,
      stdio: ["pipe", "pipe", "pipe"],
    });
    assert.fail("Expected command to fail");
  } catch (err) {
    return {
      stdout: err.stdout || "",
      stderr: err.stderr || "",
      status: err.status,
    };
  }
}

// ─── Help Command ──────────────────────────────────────────────────────
describe("jitter help", () => {
  it("should print usage information", () => {
    const output = run("help");
    assert.match(output, /JITTEr CLI/);
    assert.match(output, /analyze/);
    assert.match(output, /verify/);
    assert.match(output, /compare/);
    assert.match(output, /report/);
  });

  it("should show help with --help flag", () => {
    const output = run("--help");
    assert.match(output, /JITTEr CLI/);
  });

  it("should show help with -h flag", () => {
    const output = run("-h");
    assert.match(output, /JITTEr CLI/);
  });

  it("should show help with no arguments", () => {
    const output = run();
    assert.match(output, /JITTEr CLI/);
  });
});

// ─── Analyze Command ───────────────────────────────────────────────────
describe("jitter analyze", () => {
  it("should analyze a valid passport", () => {
    const output = run("analyze", PASSPORT_A);
    assert.match(output, /Jane Doe/);
    assert.match(output, /CS101-FINAL-2024/);
    assert.match(output, /Human/);
    assert.match(output, /Keystroke Biometrics/);
    assert.match(output, /Total keystrokes/);
  });

  it("should show violation information", () => {
    const output = run("analyze", PASSPORT_B);
    assert.match(output, /John Smith/);
    assert.match(output, /Suspicious/);
    assert.match(output, /Paste events:\s+1/);
    assert.match(output, /Focus violations:\s+3/);
    assert.match(output, /Abnormal bursts:\s+1/);
  });

  it("should display top digraphs", () => {
    const output = run("analyze", PASSPORT_A);
    assert.match(output, /Top Digraphs/);
    assert.match(output, /"th"/);
  });

  it("should display typing windows", () => {
    const output = run("analyze", PASSPORT_A);
    assert.match(output, /Typing Rate Over Time/);
    assert.match(output, /Window/);
    assert.match(output, /ch\/s/);
  });

  it("should fail without a file argument", () => {
    const result = runExpectFail("analyze");
    assert.match(result.stderr, /Usage/);
  });

  it("should fail with a nonexistent file", () => {
    const result = runExpectFail("analyze", "/nonexistent/file.json");
    assert.match(result.stderr, /File not found/);
  });
});

// ─── Verify Command ───────────────────────────────────────────────────
describe("jitter verify", () => {
  it("should verify a passport with valid hash", () => {
    const output = run("verify", PASSPORT_VERIFIED);
    assert.match(output, /VERIFIED/);
    assert.match(output, /Verify Test/);
  });

  it("should detect a passport without a matching hash", () => {
    // The sample-passport.json has no raw field and a made-up score,
    // so verification should indicate it can't verify
    const result = runExpectFail("verify", PASSPORT_A);
    assert.match(result.stdout, /Hash Verification/);
  });

  it("should fail without a file argument", () => {
    const result = runExpectFail("verify");
    assert.match(result.stderr, /Usage/);
  });
});

// ─── Compare Command ──────────────────────────────────────────────────
describe("jitter compare", () => {
  it("should compare two passports", () => {
    const output = run("compare", PASSPORT_A, PASSPORT_B);
    assert.match(output, /Typing Pattern Comparison/);
    assert.match(output, /Jane Doe/);
    assert.match(output, /John Smith/);
    assert.match(output, /Metric Comparison/);
    assert.match(output, /Avg dwell/);
    assert.match(output, /Diff %/);
  });

  it("should show same-author heuristic", () => {
    const output = run("compare", PASSPORT_A, PASSPORT_B);
    assert.match(output, /Same-Author Heuristic/);
    // dwellDiff=23.2, flightDiff=45.8 falls into "POSSIBLY SAME AUTHOR" range
    assert.match(output, /POSSIBLY SAME AUTHOR/);
  });

  it("should identify similar patterns when comparing same file", () => {
    const output = run("compare", PASSPORT_A, PASSPORT_A);
    assert.match(output, /LIKELY SAME AUTHOR/);
  });

  it("should show digraph overlap", () => {
    const output = run("compare", PASSPORT_A, PASSPORT_B);
    assert.match(output, /Digraph Overlap/);
    assert.match(output, /Shared top digraphs/);
  });

  it("should fail without two file arguments", () => {
    const result = runExpectFail("compare", PASSPORT_A);
    assert.match(result.stderr, /Usage/);
  });
});

// ─── Report Command ───────────────────────────────────────────────────
describe("jitter report", () => {
  it("should generate a report to stdout", () => {
    const output = run("report", PASSPORT_A);
    assert.match(output, /Jane Doe/);
    assert.match(output, /Keystroke Biometrics/);
  });

  it("should write a report to a file with --out", () => {
    const outPath = path.join(os.tmpdir(), `jitter-test-report-${Date.now()}.txt`);
    try {
      const output = run("report", PASSPORT_A, "--out", outPath);
      assert.match(output, /Report written to/);
      const content = fs.readFileSync(outPath, "utf8");
      assert.match(content, /Jane Doe/);
      assert.match(content, /Keystroke Biometrics/);
    } finally {
      try { fs.unlinkSync(outPath); } catch { /* ignore */ }
    }
  });

  it("should fail without a file argument", () => {
    const result = runExpectFail("report");
    assert.match(result.stderr, /Usage/);
  });
});

// ─── Unknown Command ──────────────────────────────────────────────────
describe("unknown command", () => {
  it("should fail with an error message", () => {
    const result = runExpectFail("foobar");
    assert.match(result.stderr, /Unknown command/);
  });
});
