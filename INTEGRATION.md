# JITTEr — Integration Guide

## Architecture Overview

```
manifest.json          ← Chrome extension config (MV3)
│
├── background.js      ← Service worker: session coordinator
│   └── background-lockdown.js  ← Lockdown state manager (imported as module)
│
├── lockdown.js        ← Content script: injected into ALL pages
│                        Blocks copy/paste, monitors focus, reports violations
│
├── writer.html        ← Exam page UI
│   ├── writer.js      ← Keystroke biometrics engine + exam controller
│   └── styles.css     ← Writer page styles
│
├── popup.html         ← Extension toolbar popup
│   └── popup.js       ← Popup controller
│
└── icons/             ← Extension icons (16, 48, 128)
```

## How It Works

### 1. Exam Flow
1. Student clicks the extension icon → opens `writer.html`
2. Student enters name and exam code → clicks "Begin Exam"
3. **Lockdown activates** across all browser tabs
4. Student types their response in the editor
5. Keystroke biometrics record every keypress timing
6. Student submits → "typing passport" is generated with authenticity score
7. Lockdown deactivates

### 2. Keystroke Biometrics (writer.js)
The engine tracks three timing dimensions:

- **Dwell time**: How long each key is held down (keydown → keyup)
- **Flight time**: Gap between releasing one key and pressing the next
- **Digraph latency**: Time between specific two-letter pairs (e.g., "th", "er")

Humans have natural variation in these rhythms. AI-generated or pasted text has none.

### 3. Lockdown System (lockdown.js + background-lockdown.js)

**Content script (`lockdown.js`)** — injected into every page:
- Blocks copy/cut on non-exam pages
- Monitors paste events
- Detects tab visibility changes
- Blocks dev tools shortcuts
- Reports all violations to background

**Background monitor (`background-lockdown.js`)** — runs in service worker:
- Tracks tab switches away from exam
- Broadcasts lockdown state to all tabs
- Periodic health checks (exam tab still exists?)
- Coordinates violation reporting

### 4. Authenticity Scoring
Score starts at 100 and deducts for:
- Paste events: -15 each
- Abnormal typing bursts: -10 each
- Focus violations: -5 each
- Robotic dwell consistency: -20
- Robotic flight consistency: -20
- Too few keystrokes for content length: -25

Result: **Human** (80-100), **Suspicious** (50-79), **Flagged** (0-49)

## Installation (Development)

1. Open Chrome → `chrome://extensions/`
2. Enable "Developer mode" (top right)
3. Click "Load unpacked"
4. Select this project folder
5. The JITTEr icon appears in your toolbar

## Adding to an Existing Project

If you already have a Chrome extension and want to add JITTEr:

1. Copy `lockdown.js` and `background-lockdown.js` into your project
2. Add `lockdown.js` as a content script in your `manifest.json`:
   ```json
   "content_scripts": [{
     "matches": ["<all_urls>"],
     "js": ["lockdown.js"],
     "run_at": "document_start",
     "all_frames": true
   }]
   ```
3. Import the lockdown monitor in your background script:
   ```js
   import { LockdownMonitor } from "./background-lockdown.js";
   const lockdown = new LockdownMonitor();
   ```
4. Call `lockdown.activate(examTabId)` when an exam starts
5. Call `lockdown.deactivate()` when it ends

## Message Protocol

All components communicate via `chrome.runtime.sendMessage`:

| Source | Action | Description |
|--------|--------|-------------|
| `jitter-writer` | `exam-started` | Exam begins, activates lockdown |
| `jitter-writer` | `exam-submitted` | Exam ends, includes passport |
| `jitter-writer` | `violation` | Writer-detected violation |
| `jitter-writer` | `anomaly` | Biometric anomaly detected |
| `jitter-lockdown` | `check-lockdown` | Content script asks if lockdown is on |
| `jitter-lockdown` | `violation` | Lockdown violation from any tab |
| `jitter-lockdown` | `visibility-change` | Tab hidden/shown |
| `jitter-popup` | `get-status` | Popup requests current state |
| `jitter-popup` | `force-submit` | Instructor forces submission |
| `jitter-popup` | `end-lockdown` | Instructor ends session |
