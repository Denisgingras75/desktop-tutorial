/**
 * JITTEr — Popup Controller
 * Displays current exam status and provides quick actions.
 */

(() => {
  "use strict";

  const examActiveEl = document.getElementById("exam-active");
  const noExamEl = document.getElementById("no-exam");

  function init() {
    // Query background for current status
    chrome.runtime.sendMessage(
      { source: "jitter-popup", action: "get-status" },
      (response) => {
        if (chrome.runtime.lastError || !response) {
          showNoExam();
          return;
        }
        if (response.examActive && response.session) {
          showActiveExam(response);
        } else {
          showNoExam();
        }
      }
    );

    // Button handlers
    document.getElementById("btn-start").addEventListener("click", () => {
      chrome.tabs.create({ url: chrome.runtime.getURL("writer.html") });
      window.close();
    });

    document.getElementById("btn-open-exam").addEventListener("click", () => {
      chrome.runtime.sendMessage(
        { source: "jitter-popup", action: "get-status" },
        (resp) => {
          if (resp?.session) {
            // Try to focus the exam tab
            chrome.tabs.create({ url: chrome.runtime.getURL("writer.html") });
          }
          window.close();
        }
      );
    });

    document.getElementById("btn-end").addEventListener("click", () => {
      if (confirm("End the current exam session? This will deactivate lockdown.")) {
        chrome.runtime.sendMessage(
          { source: "jitter-popup", action: "end-lockdown" },
          () => {
            showNoExam();
          }
        );
      }
    });

    document.getElementById("btn-history").addEventListener("click", () => {
      chrome.runtime.sendMessage(
        { source: "jitter-popup", action: "get-history" },
        (resp) => {
          const count = resp?.sessions?.length || 0;
          alert(`${count} completed exam session${count !== 1 ? "s" : ""} on record.`);
        }
      );
    });
  }

  function showActiveExam(data) {
    examActiveEl.style.display = "block";
    noExamEl.style.display = "none";

    const s = data.session;
    document.getElementById("student-name").textContent = s.student;
    document.getElementById("exam-id").textContent = s.examId;
    document.getElementById("violation-count").textContent = s.violationCount;
    document.getElementById("anomaly-count").textContent = s.anomalyCount;

    document.getElementById("lockdown-status").textContent =
      data.lockdownActive ? "Active" : "Inactive";
    document.getElementById("lockdown-status").className =
      `badge ${data.lockdownActive ? "badge-active" : "badge-inactive"}`;

    // Duration
    const elapsed = Date.now() - s.startTime;
    const mins = Math.floor(elapsed / 60000);
    document.getElementById("duration").textContent = `${mins} min`;
  }

  function showNoExam() {
    examActiveEl.style.display = "none";
    noExamEl.style.display = "block";
  }

  init();
})();
