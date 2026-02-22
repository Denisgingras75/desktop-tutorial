/**
 * JITTEr — Background Lockdown Monitor
 *
 * Manages lockdown state from the background service worker.
 * Tracks which tabs have lockdown active, monitors tab switches,
 * and coordinates lockdown enforcement across all browser tabs.
 */

export class LockdownMonitor {
  constructor() {
    this.active = false;
    this.examTabId = null;
    this.activeTabs = new Set();
    this.visibilityLog = [];
    this.tabSwitchCount = 0;
    this.lastExamFocusTime = null;
  }

  // ─── Activation ─────────────────────────────────────────────────────
  activate(examTabId) {
    this.active = true;
    this.examTabId = examTabId;
    this.tabSwitchCount = 0;
    this.lastExamFocusTime = Date.now();
    this.visibilityLog = [];

    // Send lockdown activation to all existing tabs
    this.broadcastLockdown("activate");

    // Set up periodic check
    chrome.alarms.create("jitter-lockdown-check", { periodInMinutes: 0.5 });
    chrome.alarms.onAlarm.addListener(this.onAlarm.bind(this));
  }

  deactivate() {
    this.active = false;
    this.examTabId = null;
    this.activeTabs.clear();

    // Send lockdown deactivation to all tabs
    this.broadcastLockdown("deactivate");

    chrome.alarms.clear("jitter-lockdown-check");
  }

  isActive() {
    return this.active;
  }

  // ─── Broadcast to All Tabs ──────────────────────────────────────────
  async broadcastLockdown(action) {
    try {
      const tabs = await chrome.tabs.query({});
      for (const tab of tabs) {
        try {
          await chrome.tabs.sendMessage(tab.id, {
            target: "lockdown",
            action: action,
            data: { tabId: this.examTabId },
          });
          if (action === "activate") {
            this.activeTabs.add(tab.id);
          }
        } catch {
          // Tab may not have content script loaded
        }
      }
    } catch {
      // Query may fail during shutdown
    }
  }

  // ─── Visibility Event Handling ──────────────────────────────────────
  handleVisibilityEvent(eventType, data, tabId) {
    if (!this.active) return;

    this.visibilityLog.push({
      event: eventType,
      tabId,
      url: data?.url,
      hidden: data?.hidden,
      time: Date.now(),
    });

    // Track when the exam tab gets focus back
    if (eventType === "window-focus" && tabId === this.examTabId) {
      this.lastExamFocusTime = Date.now();
    }

    // Count tab switches away from exam
    if (eventType === "window-blur" && tabId === this.examTabId) {
      this.tabSwitchCount++;
    }
  }

  // ─── Periodic Health Check ──────────────────────────────────────────
  async onAlarm(alarm) {
    if (alarm.name !== "jitter-lockdown-check") return;
    if (!this.active) return;

    // Verify exam tab still exists
    try {
      const tab = await chrome.tabs.get(this.examTabId);
      if (!tab) {
        // Exam tab was closed — major violation
        this.logCriticalViolation("exam-tab-closed");
      }
    } catch {
      this.logCriticalViolation("exam-tab-inaccessible");
    }

    // Re-broadcast lockdown to catch any new tabs
    this.broadcastLockdown("activate");
  }

  logCriticalViolation(type) {
    chrome.runtime.sendMessage({
      source: "jitter-lockdown",
      action: "violation",
      data: {
        type,
        critical: true,
        time: Date.now(),
      },
    }).catch(() => {});
  }

  // ─── Status ─────────────────────────────────────────────────────────
  getStatus() {
    return {
      active: this.active,
      examTabId: this.examTabId,
      monitoredTabs: this.activeTabs.size,
      tabSwitches: this.tabSwitchCount,
      violations: this.visibilityLog.length,
      lastExamFocus: this.lastExamFocusTime,
    };
  }
}
