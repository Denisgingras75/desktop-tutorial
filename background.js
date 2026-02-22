/**
 * JITTEr — Background Service Worker
 *
 * Central coordinator for exam sessions, lockdown state, and violation tracking.
 * Communicates with writer.js (exam page) and lockdown.js (all pages).
 */

import { LockdownMonitor } from "./background-lockdown.js";

const lockdown = new LockdownMonitor();

// ─── Exam Session State ───────────────────────────────────────────────
const sessions = {
  active: null,     // current active exam session
  history: [],      // completed sessions
};

// ─── Message Router ───────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const { source, action, data } = msg;

  // Route based on source
  if (source === "jitter-writer") {
    handleWriterMessage(action, data, sender, sendResponse);
  } else if (source === "jitter-lockdown") {
    handleLockdownMessage(action, data, sender, sendResponse);
  } else if (source === "jitter-popup") {
    handlePopupMessage(action, data, sender, sendResponse);
  }

  // Return true to keep message channel open for async responses
  return true;
});

// ─── Writer Message Handlers ──────────────────────────────────────────
function handleWriterMessage(action, data, sender, sendResponse) {
  switch (action) {
    case "exam-started":
      sessions.active = {
        examId: data.examId,
        student: data.student,
        startTime: data.startTime,
        tabId: sender.tab?.id,
        violations: [],
        anomalies: [],
      };

      // Activate lockdown on all tabs
      lockdown.activate(sender.tab?.id);

      // Store session start
      chrome.storage.local.set({
        activeSession: sessions.active,
      });

      sendResponse({ ok: true });
      break;

    case "exam-submitted":
      if (sessions.active) {
        const completed = {
          ...sessions.active,
          endTime: Date.now(),
          passport: data,
        };
        sessions.history.push(completed);
        sessions.active = null;

        // Deactivate lockdown
        lockdown.deactivate();

        // Store completed session
        chrome.storage.local.get("completedSessions", (result) => {
          const existing = result.completedSessions || [];
          existing.push(completed);
          chrome.storage.local.set({
            completedSessions: existing,
            activeSession: null,
          });
        });

        // Notify user
        chrome.notifications.create({
          type: "basic",
          iconUrl: "icons/icon128.png",
          title: "Exam Submitted",
          message: `${completed.student}'s exam has been submitted and verified.`,
        });
      }
      sendResponse({ ok: true });
      break;

    case "anomaly":
      if (sessions.active) {
        sessions.active.anomalies.push({
          ...data,
          time: Date.now(),
        });
      }
      sendResponse({ ok: true });
      break;

    case "violation":
      if (sessions.active) {
        sessions.active.violations.push({
          ...data,
          time: Date.now(),
        });
      }
      sendResponse({ ok: true });
      break;
  }
}

// ─── Lockdown Message Handlers ────────────────────────────────────────
function handleLockdownMessage(action, data, sender, sendResponse) {
  switch (action) {
    case "check-lockdown":
      sendResponse({
        active: lockdown.isActive(),
        tabId: sessions.active?.tabId,
      });
      break;

    case "lockdown-activated":
      sendResponse({ ok: true });
      break;

    case "violation":
      if (sessions.active) {
        sessions.active.violations.push({
          ...data,
          source: "lockdown-content-script",
          senderTab: sender.tab?.id,
        });

        // If too many violations, warn the student
        const recentViolations = sessions.active.violations.filter(
          (v) => Date.now() - v.time < 60000
        );
        if (recentViolations.length >= 5) {
          chrome.tabs.sendMessage(sessions.active.tabId, {
            action: "excessive-violations",
            count: recentViolations.length,
          });
        }
      }
      sendResponse({ ok: true });
      break;

    case "visibility-change":
    case "window-blur":
    case "window-focus":
      lockdown.handleVisibilityEvent(action, data, sender.tab?.id);
      sendResponse({ ok: true });
      break;
  }
}

// ─── Popup Message Handlers ───────────────────────────────────────────
function handlePopupMessage(action, data, sender, sendResponse) {
  switch (action) {
    case "get-status":
      sendResponse({
        examActive: sessions.active !== null,
        session: sessions.active
          ? {
              examId: sessions.active.examId,
              student: sessions.active.student,
              startTime: sessions.active.startTime,
              violationCount: sessions.active.violations.length,
              anomalyCount: sessions.active.anomalies.length,
            }
          : null,
        lockdownActive: lockdown.isActive(),
        historyCount: sessions.history.length,
      });
      break;

    case "force-submit":
      if (sessions.active?.tabId) {
        chrome.tabs.sendMessage(sessions.active.tabId, {
          action: "force-submit",
        });
      }
      sendResponse({ ok: true });
      break;

    case "end-lockdown":
      lockdown.deactivate();
      sessions.active = null;
      chrome.storage.local.set({ activeSession: null });
      sendResponse({ ok: true });
      break;

    case "get-history":
      chrome.storage.local.get("completedSessions", (result) => {
        sendResponse({ sessions: result.completedSessions || [] });
      });
      break;
  }
}

// ─── Tab Monitoring ───────────────────────────────────────────────────
chrome.tabs.onActivated.addListener((activeInfo) => {
  if (!lockdown.isActive()) return;

  // Log when user switches away from exam tab
  if (sessions.active && activeInfo.tabId !== sessions.active.tabId) {
    sessions.active.violations.push({
      type: "tab-switch",
      fromTab: sessions.active.tabId,
      toTab: activeInfo.tabId,
      time: Date.now(),
    });
  }
});

chrome.tabs.onCreated.addListener((tab) => {
  if (!lockdown.isActive()) return;

  // Log new tab creation during exam
  if (sessions.active) {
    sessions.active.violations.push({
      type: "new-tab-created",
      tabId: tab.id,
      url: tab.pendingUrl || tab.url || "unknown",
      time: Date.now(),
    });

    // Activate lockdown on the new tab
    setTimeout(() => {
      chrome.tabs.sendMessage(tab.id, {
        target: "lockdown",
        action: "activate",
        data: { tabId: sessions.active.tabId },
      }).catch(() => {
        // Tab might not have content script yet
      });
    }, 1000);
  }
});

// ─── Startup Recovery ─────────────────────────────────────────────────
chrome.runtime.onStartup.addListener(() => {
  chrome.storage.local.get("activeSession", (result) => {
    if (result.activeSession) {
      sessions.active = result.activeSession;
      lockdown.activate(sessions.active.tabId);
    }
  });
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get("activeSession", (result) => {
    if (result.activeSession) {
      sessions.active = result.activeSession;
      lockdown.activate(sessions.active.tabId);
    }
  });
});
