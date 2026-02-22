# JITTEr — Just-In-Time Typing Exam Recorder

A Chrome extension that proves who wrote an exam response by tracking typing patterns in real time.

**Turnitin guesses after. JITTEr proves it during.**

## What It Does

- Tracks keystroke rhythm (dwell time, flight time, digraph latency) to build a unique "typing passport"
- Locks down the browser during exams — monitors tab switches, blocks copy/paste on external pages, logs focus violations
- Scores each submission's authenticity: **Human**, **Suspicious**, or **Flagged**
- Generates a SHA-256 hash receipt for each completed exam

## How It Works

Humans have a typing rhythm. It's like a fingerprint — consistent for you, different from everyone else. If you paste something in or someone else types it, the pattern breaks. JITTEr watches that pattern and scores it.

## Quick Start

1. Clone this repo
2. Open Chrome → `chrome://extensions/`
3. Enable **Developer mode**
4. Click **Load unpacked** → select this folder
5. Click the JITTEr icon → **Start New Exam**

## CLI Tool

JITTEr includes a command-line tool for analyzing exported typing passports.

### Install

```bash
npm install -g .
```

Or run directly:

```bash
node cli.js <command> [args]
```

### Commands

```
jitter analyze  <passport.json>              Analyze biometrics from a passport
jitter verify   <passport.json>              Verify SHA-256 hash integrity
jitter compare  <a.json> <b.json>            Compare typing patterns between sessions
jitter report   <passport.json> [--out file]  Generate a full text report
jitter help                                   Show help
```

### Examples

```bash
# Analyze a student's exam passport
jitter analyze exam-2024-final.json

# Verify the passport hasn't been tampered with
jitter verify exam-2024-final.json

# Compare two sessions to check if the same person typed both
jitter compare student-a.json student-b.json

# Export a report to a file
jitter report exam-2024-final.json --out report.txt
```

## Project Structure

| File | Purpose |
|------|---------|
| `manifest.json` | Chrome extension config (Manifest V3) |
| `writer.html` | Exam writing interface |
| `writer.js` | Keystroke biometrics engine |
| `lockdown.js` | Content script — browser lockdown on all pages |
| `background.js` | Service worker — session coordinator |
| `background-lockdown.js` | Lockdown state manager |
| `popup.html` / `popup.js` | Extension toolbar popup |
| `styles.css` | Writer page styling |

See [INTEGRATION.md](INTEGRATION.md) for the full architecture and integration guide.

## Note on Icons

The `icons/` folder contains SVG source files. Chrome requires PNG icons — convert the SVGs to 16x16, 48x48, and 128x128 PNGs before publishing. The extension works without icons during development.
