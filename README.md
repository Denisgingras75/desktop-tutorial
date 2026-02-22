# JITTEr — Just-In-Time Typing Exam Recorder

A keystroke biometrics system that proves who wrote an exam response by tracking typing patterns in real time. Available as a Chrome extension, mobile PWA, and CLI analysis tool.

**Turnitin guesses after. JITTEr proves it during.**

## What It Does

- Tracks keystroke rhythm (dwell time, flight time, digraph latency) to build a unique "typing passport"
- Locks down the browser during exams — monitors tab switches, blocks copy/paste on external pages, logs focus violations
- Scores each submission's authenticity: **Human**, **Suspicious**, or **Flagged**
- Generates a SHA-256 hash receipt for each completed exam
- Exports typing passports as JSON for offline analysis

## How It Works

Humans have a typing rhythm. It's like a fingerprint — consistent for you, different from everyone else. If you paste something in or someone else types it, the pattern breaks. JITTEr watches that pattern and scores it.

### Authenticity Scoring

Score starts at 100 and deducts for:
- Paste events: **-15** each
- Abnormal typing bursts (>15 chars/sec): **-10** each
- Focus violations (tab switches): **-5** each
- Robotic dwell consistency (CV < 0.1): **-20**
- Robotic flight consistency (CV < 0.1): **-20**
- Too few keystrokes for content length: **-25**

Result: **Human** (80-100), **Suspicious** (50-79), **Flagged** (0-49)

## Chrome Extension

### Quick Start

1. Clone this repo
2. Open Chrome → `chrome://extensions/`
3. Enable **Developer mode**
4. Click **Load unpacked** → select this folder
5. Click the JITTEr icon → **Start New Exam**

### Features

- Full browser lockdown during exams
- Real-time keystroke biometrics monitoring
- Violation detection (copy/paste, tab switching, dev tools)
- Passport download on submission
- Session history in extension popup

## Mobile PWA

JITTEr includes a Progressive Web App for mobile devices — no extension needed.

### Access

Visit the deployed GitHub Pages URL, or open `mobile/index.html` locally. The PWA can be installed to your home screen for a native app experience.

### Mobile-Specific Features

- Touch keyboard biometrics with input event fallback
- Swipe typing detection (recorded but not penalized)
- Autocorrect-aware tracking
- Offline support via service worker
- Safe area support for notched phones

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
# Analyze the sample passport
jitter analyze test/fixtures/sample-passport.json

# Verify a passport hasn't been tampered with
jitter verify test/fixtures/sample-passport-verified.json

# Compare two sessions to check if the same person typed both
jitter compare test/fixtures/sample-passport.json test/fixtures/sample-passport-b.json

# Export a report to a file
jitter report test/fixtures/sample-passport.json --out report.txt
```

## Testing

Run the test suite with:

```bash
npm test
```

Tests cover all CLI commands (analyze, verify, compare, report) with sample passport fixtures. Requires Node.js 18+.

## Project Structure

| File / Directory | Purpose |
|---|---|
| `manifest.json` | Chrome extension config (Manifest V3) |
| `writer.html` / `writer.js` | Exam writing interface + keystroke biometrics engine |
| `lockdown.js` | Content script — browser lockdown on all pages |
| `background.js` | Service worker — session coordinator |
| `background-lockdown.js` | Lockdown state manager (ES module) |
| `popup.html` / `popup.js` | Extension toolbar popup |
| `styles.css` | Writer page styling |
| `cli.js` | CLI tool for passport analysis |
| `icons/` | Extension icons (SVG sources) |
| `mobile/` | Progressive Web App version |
| `mobile/app.js` | Mobile keystroke biometrics engine |
| `mobile/index.html` | Mobile exam writer UI |
| `mobile/sw.js` | Service worker for offline support |
| `test/` | Unit tests and sample fixtures |

See [INTEGRATION.md](INTEGRATION.md) for the full architecture and integration guide.

## Note on Icons

The `icons/` folder contains SVG source files. Chrome requires PNG icons — convert the SVGs to 16x16, 48x48, and 128x128 PNGs before publishing to the Chrome Web Store. The extension works without PNG icons during development.

## License

[MIT](LICENSE)
