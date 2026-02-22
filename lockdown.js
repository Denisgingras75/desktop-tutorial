/**
 * JITTEr — Lockdown Content Script
 *
 * Injected into all pages when an exam is active.
 * Monitors for tab focus changes, copy/paste attempts, and navigation
 * away from the exam page. Reports violations to background.js.
 */

(() => {
  "use strict";

  let lockdownActive = false;
  let examTabId = null;
  let violationLog = [];

  // ─── Lockdown State Management ──────────────────────────────────────
  function activateLockdown(tabId) {
    lockdownActive = true;
    examTabId = tabId;
    injectLockdownStyles();
    bindLockdownEvents();
    reportToBackground("lockdown-activated", { tabId });
  }

  function deactivateLockdown() {
    lockdownActive = false;
    examTabId = null;
    removeLockdownStyles();
    unbindLockdownEvents();
  }

  // ─── Copy/Paste Interception ────────────────────────────────────────
  function onCopy(e) {
    if (!lockdownActive) return;
    e.preventDefault();
    logViolation("copy-attempt", {
      url: window.location.href,
      selection: window.getSelection()?.toString()?.substring(0, 100) || "",
    });
    showLockdownWarning("Copying is disabled during the exam.");
  }

  function onCut(e) {
    if (!lockdownActive) return;
    e.preventDefault();
    logViolation("cut-attempt", { url: window.location.href });
    showLockdownWarning("Cutting is disabled during the exam.");
  }

  function onPaste(e) {
    if (!lockdownActive) return;
    // Don't block paste on the exam page itself (writer.js handles that)
    // Block paste on all other pages
    if (!isExamPage()) {
      e.preventDefault();
      logViolation("paste-on-external", { url: window.location.href });
      showLockdownWarning("Pasting is not allowed outside the exam.");
    }
  }

  // ─── Navigation Interception ────────────────────────────────────────
  function onBeforeUnload(e) {
    if (!lockdownActive) return;
    if (isExamPage()) {
      e.preventDefault();
      e.returnValue = "You are in a locked exam. Leaving this page will be recorded as a violation.";
      return e.returnValue;
    }
  }

  // ─── Key Blocking on Non-Exam Pages ─────────────────────────────────
  function onKeyDown(e) {
    if (!lockdownActive) return;
    if (isExamPage()) return; // let writer.js handle exam page keys

    // Block typing on non-exam pages to prevent using other text editors
    if (isTypingKey(e) && isEditableTarget(e.target)) {
      e.preventDefault();
      logViolation("typing-on-external", {
        url: window.location.href,
        key: e.key,
      });
      showLockdownWarning("Typing is only allowed in the exam editor.");
    }

    // Block opening dev tools
    if (e.key === "F12" || (e.ctrlKey && e.shiftKey && (e.key === "I" || e.key === "J"))) {
      e.preventDefault();
      logViolation("devtools-attempt", { url: window.location.href });
    }
  }

  // ─── Visibility Monitoring ──────────────────────────────────────────
  function onVisibilityChange() {
    if (!lockdownActive) return;

    if (document.hidden) {
      logViolation("page-hidden", {
        url: window.location.href,
        isExamPage: isExamPage(),
      });
    }

    reportToBackground("visibility-change", {
      hidden: document.hidden,
      url: window.location.href,
    });
  }

  function onWindowBlur() {
    if (!lockdownActive) return;
    logViolation("window-blur", { url: window.location.href });
    reportToBackground("window-blur", { url: window.location.href });
  }

  function onWindowFocus() {
    if (!lockdownActive) return;
    reportToBackground("window-focus", { url: window.location.href });
  }

  // ─── Selection Monitoring ───────────────────────────────────────────
  function onSelectStart(e) {
    if (!lockdownActive) return;
    if (!isExamPage()) {
      // Log but don't block — blocking selection is too aggressive
      logViolation("selection-on-external", {
        url: window.location.href,
      });
    }
  }

  // ─── Print Blocking ─────────────────────────────────────────────────
  function onBeforePrint() {
    if (!lockdownActive) return;
    logViolation("print-attempt", { url: window.location.href });
  }

  // ─── Lockdown Warning UI ────────────────────────────────────────────
  let warningEl = null;

  function showLockdownWarning(message) {
    if (warningEl) {
      warningEl.remove();
    }

    warningEl = document.createElement("div");
    warningEl.id = "jitter-lockdown-warning";
    warningEl.setAttribute("style", [
      "position: fixed",
      "top: 0",
      "left: 0",
      "right: 0",
      "z-index: 2147483647",
      "background: #dc2626",
      "color: white",
      "padding: 12px 20px",
      "font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      "font-size: 14px",
      "text-align: center",
      "box-shadow: 0 2px 8px rgba(0,0,0,0.3)",
      "animation: jitter-slide-in 0.3s ease-out",
    ].join(";"));
    warningEl.textContent = `🔒 JITTEr Lockdown: ${message}`;

    document.body?.appendChild(warningEl);

    setTimeout(() => {
      warningEl?.remove();
      warningEl = null;
    }, 4000);
  }

  function injectLockdownStyles() {
    if (document.getElementById("jitter-lockdown-styles")) return;

    const style = document.createElement("style");
    style.id = "jitter-lockdown-styles";
    style.textContent = `
      @keyframes jitter-slide-in {
        from { transform: translateY(-100%); opacity: 0; }
        to { transform: translateY(0); opacity: 1; }
      }
    `;
    document.head?.appendChild(style);
  }

  function removeLockdownStyles() {
    document.getElementById("jitter-lockdown-styles")?.remove();
    warningEl?.remove();
  }

  // ─── Helpers ────────────────────────────────────────────────────────
  function isExamPage() {
    return window.location.href.includes("writer.html") ||
      document.getElementById("jitter-app") !== null;
  }

  function isTypingKey(e) {
    return e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
  }

  function isEditableTarget(el) {
    if (!el) return false;
    const tag = el.tagName;
    return (
      tag === "INPUT" ||
      tag === "TEXTAREA" ||
      el.isContentEditable ||
      el.getAttribute("role") === "textbox"
    );
  }

  function logViolation(type, data) {
    const entry = {
      type,
      time: Date.now(),
      ...data,
    };
    violationLog.push(entry);
    reportToBackground("violation", entry);
  }

  function reportToBackground(action, data) {
    try {
      chrome.runtime.sendMessage({
        source: "jitter-lockdown",
        action,
        data,
      });
    } catch (err) {
      // silently ignore if context invalidated
    }
  }

  // ─── Event Binding ──────────────────────────────────────────────────
  function bindLockdownEvents() {
    document.addEventListener("copy", onCopy, true);
    document.addEventListener("cut", onCut, true);
    document.addEventListener("paste", onPaste, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("visibilitychange", onVisibilityChange);
    document.addEventListener("selectstart", onSelectStart);
    window.addEventListener("blur", onWindowBlur);
    window.addEventListener("focus", onWindowFocus);
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("beforeprint", onBeforePrint);
  }

  function unbindLockdownEvents() {
    document.removeEventListener("copy", onCopy, true);
    document.removeEventListener("cut", onCut, true);
    document.removeEventListener("paste", onPaste, true);
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    document.removeEventListener("selectstart", onSelectStart);
    window.removeEventListener("blur", onWindowBlur);
    window.removeEventListener("focus", onWindowFocus);
    window.removeEventListener("beforeunload", onBeforeUnload);
    window.removeEventListener("beforeprint", onBeforePrint);
  }

  // ─── Message Listener ───────────────────────────────────────────────
  chrome.runtime?.onMessage?.addListener((msg, sender, sendResponse) => {
    if (msg.target !== "lockdown") return;

    switch (msg.action) {
      case "activate":
        activateLockdown(msg.data?.tabId);
        sendResponse({ ok: true });
        break;
      case "deactivate":
        deactivateLockdown();
        sendResponse({ ok: true });
        break;
      case "get-status":
        sendResponse({
          active: lockdownActive,
          violations: violationLog.length,
          url: window.location.href,
        });
        break;
    }
  });

  // ─── Auto-activate if exam is already in progress ───────────────────
  chrome.runtime?.sendMessage(
    { source: "jitter-lockdown", action: "check-lockdown" },
    (response) => {
      if (response?.active) {
        activateLockdown(response.tabId);
      }
    }
  );
})();
