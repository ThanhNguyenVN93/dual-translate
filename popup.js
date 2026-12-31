const DEFAULT_SETTINGS = {
  enabled: true,
  triggerMode: "auto",
  triggerKey: "none",
  skipShortChinese: true,
  autoTTS: false,
  altHover: true,
  theme: "dark",
  fontSize: "md",
  translateEngine: "google",
  blacklist: [],
  geminiApiKey: ""
};

const enabledEl = document.getElementById("enabled");
const siteBlockRow = document.getElementById("siteBlockRow");
const siteBlockLabel = document.getElementById("siteBlockLabel");
const siteBlockedEl = document.getElementById("siteBlocked");
const skipShortChineseEl = document.getElementById("skipShortChinese");
const autoTTSEl = document.getElementById("autoTTS");
const altHoverEl = document.getElementById("altHover");
const triggerModeEl = document.getElementById("triggerMode");
const triggerKeyEl = document.getElementById("triggerKey");
const themeEl = document.getElementById("theme");
const fontSizeEl = document.getElementById("fontSize");
const translateEngineEl = document.getElementById("translateEngine");
const geminiApiKeyEl = document.getElementById("geminiApiKey");
const ocrCropBtn = document.getElementById("ocrCropBtn");
const sidePanelBtn = document.getElementById("sidePanelBtn");
const statusEl = document.getElementById("status");

const quickInputEl = document.getElementById("quickInput");
const quickTranslateBtn = document.getElementById("quickTranslateBtn");
const quickResultEl = document.getElementById("quickResult");

const vocabCountEl = document.getElementById("vocabCount");
const historyBtn = document.getElementById("historyBtn");
const historyListEl = document.getElementById("historyList");
const quizBtn = document.getElementById("quizBtn");
const flashcardEl = document.getElementById("flashcard");
const toggleVocabBtn = document.getElementById("toggleVocabBtn");
const vocabListEl = document.getElementById("vocabList");
const exportCsvBtn = document.getElementById("exportCsvBtn");
const exportJsonBtn = document.getElementById("exportJsonBtn");
const importJsonBtn = document.getElementById("importJsonBtn");
const importFileInput = document.getElementById("importFileInput");
const clearVocabBtn = document.getElementById("clearVocabBtn");

const LANG_LABELS = { en: "EN", vi: "VI", "zh-CN": "CNZ" };
let currentHost = "";
let currentBlacklist = [];

function applyPopupTheme(theme) {
  const isLight =
    theme === "light" ||
    (theme === "auto" && window.matchMedia?.("(prefers-color-scheme: light)")?.matches);
  document.body.classList.toggle("light", Boolean(isLight));
}

chrome.storage.sync.get(DEFAULT_SETTINGS, (items) => {
  enabledEl.checked = Boolean(items.enabled);
  skipShortChineseEl.checked = Boolean(items.skipShortChinese);
  autoTTSEl.checked = Boolean(items.autoTTS);
  altHoverEl.checked = Boolean(items.altHover);
  triggerModeEl.value = items.triggerMode;
  triggerKeyEl.value = items.triggerKey || "none";
  themeEl.value = items.theme || "dark";
  applyPopupTheme(themeEl.value);
  fontSizeEl.value = items.fontSize || "md";
  translateEngineEl.value = items.translateEngine || "google";
  geminiApiKeyEl.value = items.geminiApiKey || "";
  currentBlacklist = Array.isArray(items.blacklist) ? items.blacklist : [];

  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const rawUrl = tabs?.[0]?.url || "";
    try {
      const u = new URL(rawUrl);
      if (u.protocol === "http:" || u.protocol === "https:") {
        currentHost = u.hostname;
        siteBlockRow.style.display = "flex";
        siteBlockLabel.textContent = `Tắt tự động trên ${currentHost}`;
        siteBlockedEl.checked = currentBlacklist.includes(currentHost);
      }
    } catch {}
  });
});

function refreshVocabCount() {
  chrome.storage.local.get({ savedItems: [] }, (data) => {
    const list = Array.isArray(data.savedItems) ? data.savedItems : [];
    vocabCountEl.textContent = `Đã lưu: ${list.length}`;
    renderVocabList(list);
  });
}

function renderVocabList(list) {
  if (!vocabListEl.classList.contains("open")) return;
  if (list.length === 0) {
    vocabListEl.innerHTML = `<div style="color:#71717a;font-size:11.5px;padding:4px 0;">Chưa có mục nào được lưu.</div>`;
    return;
  }
  vocabListEl.innerHTML = list
    .map(
      (item, idx) => `
      <div class="vocab-item">
        <div class="vocab-item-text">
          <div><b>${escapeHtml(item.original)}</b></div>
          <div class="vocab-item-sub">${escapeHtml(item.zh || "")}${item.pinyin ? ` (${escapeHtml(item.pinyin)})` : ""}</div>
          <div style="color:#a1a1aa;">${escapeHtml(item.vi || item.en || "")}</div>
        </div>
        <button class="vocab-del" data-idx="${idx}" title="Xóa mục này">×</button>
      </div>
    `
    )
    .join("");

  vocabListEl.querySelectorAll(".vocab-del").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = parseInt(btn.dataset.idx, 10);
      const next = list.filter((_, i) => i !== idx);
      chrome.storage.local.set({ savedItems: next }, refreshVocabCount);
    });
  });
}

toggleVocabBtn.addEventListener("click", () => {
  const isOpen = vocabListEl.classList.toggle("open");
  toggleVocabBtn.textContent = isOpen ? "Ẩn" : "Xem";
  if (isOpen) refreshVocabCount();
});

function showRandomFlashcard() {
  chrome.storage.local.get({ savedItems: [] }, (data) => {
    const list = Array.isArray(data.savedItems) ? data.savedItems : [];
    if (list.length === 0) {
      flashcardEl.innerHTML = `<div style="color:#a1a1aa;font-size:12px;">Chưa có từ nào để ôn tập.</div>`;
      return;
    }
    const item = list[Math.floor(Math.random() * list.length)];
    const question = item.zh || item.original;
    const answerParts = [item.vi ? `VI: ${item.vi}` : "", item.en ? `EN: ${item.en}` : ""].filter(Boolean);

    flashcardEl.innerHTML = `
      <div class="fc-q">${escapeHtml(question)}</div>
      ${item.pinyin ? `<div class="fc-py">${escapeHtml(item.pinyin)}</div>` : ""}
      <div class="fc-a" id="fcAns">${escapeHtml(answerParts.join(" • ") || item.original)}</div>
      <div class="fc-btns">
        <button class="btn-sm" id="fcRevealBtn">Hiện đáp án</button>
        ${item.zh ? `<button class="btn-sm" id="fcSpeakBtn" title="Nghe CNZ">🔊</button><button class="btn-sm" id="fcSlowBtn" title="Nghe chậm CNZ (0.75x)">🐢</button>` : ""}
        <button class="btn-sm" id="fcNextBtn">Câu khác →</button>
      </div>
    `;

    flashcardEl.querySelector("#fcRevealBtn").addEventListener("click", () => {
      flashcardEl.querySelector("#fcAns").classList.add("shown");
    });
    const spk = flashcardEl.querySelector("#fcSpeakBtn");
    if (spk) spk.addEventListener("click", () => playTTS(item.zh, "zh-CN", 1));
    const slw = flashcardEl.querySelector("#fcSlowBtn");
    if (slw) slw.addEventListener("click", () => playTTS(item.zh, "zh-CN", 0.75));
    flashcardEl.querySelector("#fcNextBtn").addEventListener("click", showRandomFlashcard);
  });
}

quizBtn.addEventListener("click", () => {
  const isOpen = flashcardEl.classList.toggle("open");
  quizBtn.textContent = isOpen ? "Đóng ôn" : "Ôn tập";
  if (isOpen) showRandomFlashcard();
});

refreshVocabCount();

function showStatus(msg) {
  statusEl.textContent = msg;
  setTimeout(() => {
    statusEl.textContent = "";
  }, 1200);
}

function saveSettings() {
  const next = {
    enabled: enabledEl.checked,
    skipShortChinese: skipShortChineseEl.checked,
    autoTTS: autoTTSEl.checked,
    altHover: altHoverEl.checked,
    triggerMode: triggerModeEl.value,
    triggerKey: triggerKeyEl.value,
    theme: themeEl.value,
    fontSize: fontSizeEl.value,
    translateEngine: translateEngineEl.value,
    geminiApiKey: geminiApiKeyEl.value.trim()
  };
  applyPopupTheme(themeEl.value);
  chrome.storage.sync.set(next, () => showStatus("Đã lưu!"));
}

enabledEl.addEventListener("change", saveSettings);
skipShortChineseEl.addEventListener("change", saveSettings);
autoTTSEl.addEventListener("change", saveSettings);
altHoverEl.addEventListener("change", saveSettings);
triggerModeEl.addEventListener("change", saveSettings);
triggerKeyEl.addEventListener("change", saveSettings);
themeEl.addEventListener("change", saveSettings);
fontSizeEl.addEventListener("change", saveSettings);
translateEngineEl.addEventListener("change", saveSettings);
geminiApiKeyEl.addEventListener("change", saveSettings);
let keyTimer = null;
geminiApiKeyEl.addEventListener("input", () => {
  clearTimeout(keyTimer);
  keyTimer = setTimeout(saveSettings, 250);
});

siteBlockedEl.addEventListener("change", () => {
  if (!currentHost) return;
  if (siteBlockedEl.checked) {
    if (!currentBlacklist.includes(currentHost)) {
      currentBlacklist = [...currentBlacklist, currentHost];
    }
  } else {
    currentBlacklist = currentBlacklist.filter((h) => h !== currentHost);
  }
  chrome.storage.sync.set({ blacklist: currentBlacklist }, () => showStatus("Đã cập nhật!"));
});

historyBtn.addEventListener("click", () => {
  const isOpen = historyListEl.classList.toggle("open");
  historyBtn.textContent = isOpen ? "Ẩn LS" : "Lịch sử";
  if (!isOpen) return;

  chrome.storage.local.get({ history: [] }, (data) => {
    const list = Array.isArray(data.history) ? data.history : [];
    if (list.length === 0) {
      historyListEl.innerHTML = `<div style="color:#71717a;font-size:11.5px;padding:4px 0;">Chưa có lịch sử dịch.</div>`;
      return;
    }
    historyListEl.innerHTML = list
      .map(
        (item) => `
        <div class="vocab-item">
          <div class="vocab-item-text">
            <div><b>${escapeHtml(item.original)}</b></div>
            ${item.results?.["zh-CN"] ? `<div class="vocab-item-sub">${escapeHtml(item.results["zh-CN"])}${item.pinyins?.["zh-CN"] ? ` (${escapeHtml(item.pinyins["zh-CN"])})` : ""}</div>` : ""}
            <div style="color:#a1a1aa;">${escapeHtml(item.results?.vi || item.results?.en || "")}</div>
          </div>
          ${item.results?.["zh-CN"] ? `<button class="qr-speak hist-speak" data-zh="${escapeHtml(item.results["zh-CN"])}" title="Nghe CNZ">🔊</button>` : ""}
        </div>
      `
      )
      .join("");

    historyListEl.querySelectorAll(".hist-speak").forEach((btn) => {
      btn.addEventListener("click", () => playTTS(btn.dataset.zh, "zh-CN"));
    });
  });
});

if (sidePanelBtn) {
  if (window.innerWidth > 380 || !chrome.sidePanel?.open) {
    sidePanelBtn.style.display = "none";
  } else {
    sidePanelBtn.addEventListener("click", () => {
      chrome.windows.getCurrent((win) => {
        if (win?.id) {
          chrome.sidePanel.open({ windowId: win.id }).then(() => window.close()).catch(() => {});
        }
      });
    });
  }
}

ocrCropBtn.addEventListener("click", () => {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (!tabs?.[0]?.id) return;
    chrome.tabs.sendMessage(tabs[0].id, { action: "startCropOCR" });
    window.close();
  });
});

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function playTTS(text, lang, rate = 1) {
  chrome.runtime.sendMessage({ action: "tts", text, lang }, (res) => {
    if (res?.ok && res.dataUrl) {
      const audio = new Audio(res.dataUrl);
      audio.playbackRate = rate;
      audio.play().catch(() => {});
    }
  });
}

function runQuickTranslate() {
  const text = quickInputEl.value.trim();
  if (!text) return;

  quickResultEl.innerHTML = `<div style="color:#a1a1aa;font-size:12px;">Đang dịch...</div>`;
  chrome.runtime.sendMessage({ action: "translate", text }, (res) => {
    if (!res?.ok) {
      quickResultEl.innerHTML = `<div style="color:#f87171;font-size:12px;">Lỗi: ${escapeHtml(res?.error || "Unknown")}</div>`;
      return;
    }

    const ttsSet = new Set(res.ttsLangs || []);
    quickResultEl.innerHTML = (res.targets || [])
      .map((lang) => {
        const cls = lang === "vi" ? "vi" : lang === "zh-CN" ? "zh" : "en";
        const val = res.results?.[lang] || "";
        const py = res.pinyins?.[lang] || "";
        const speakBtn = ttsSet.has(lang)
          ? `<span style="display:inline-flex;gap:3px;">
               <button class="qr-speak" data-lang="${escapeHtml(lang)}" data-rate="1" title="Phát âm">🔊</button>
               ${lang === "zh-CN" || lang === "en" ? `<button class="qr-speak" data-lang="${escapeHtml(lang)}" data-rate="0.75" title="Đọc chậm (0.75x)">🐢</button>` : ""}
             </span>`
          : "";
        return `
          <div class="qr-row">
            <div class="qr-head ${cls}">
              <span>${LANG_LABELS[lang] || lang}</span>
              ${speakBtn}
            </div>
            <div>${escapeHtml(val)}</div>
            ${py ? `<div class="qr-pinyin">${escapeHtml(py)}</div>` : ""}
          </div>
        `;
      })
      .join("");

    quickResultEl.querySelectorAll(".qr-speak").forEach((btn) => {
      btn.addEventListener("click", () => {
        const lang = btn.dataset.lang;
        const rate = parseFloat(btn.dataset.rate || "1") || 1;
        playTTS(res.results?.[lang] || "", lang, rate);
      });
    });
  });
}

quickTranslateBtn.addEventListener("click", runQuickTranslate);
quickInputEl.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
    e.preventDefault();
    runQuickTranslate();
  }
});

function csvCell(val) {
  const s = String(val ?? "").replace(/"/g, '""');
  return `"${s}"`;
}

exportCsvBtn.addEventListener("click", () => {
  chrome.storage.local.get({ savedItems: [] }, (data) => {
    const list = Array.isArray(data.savedItems) ? data.savedItems : [];
    if (list.length === 0) {
      showStatus("Chưa có mục nào!");
      return;
    }

    const header = ["Original", "EN", "VI", "CNZ", "Pinyin", "SavedAt"];
    const rows = list.map((item) =>
      [item.original, item.en, item.vi, item.zh, item.pinyin, item.savedAt].map(csvCell).join(",")
    );
    const csvContent = "\uFEFF" + [header.join(","), ...rows].join("\r\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);

    const a = document.createElement("a");
    a.href = url;
    a.download = "dual-translate-vocab.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showStatus("Đã xuất CSV!");
  });
});

exportJsonBtn.addEventListener("click", () => {
  chrome.storage.local.get({ savedItems: [] }, (data) => {
    const list = Array.isArray(data.savedItems) ? data.savedItems : [];
    if (list.length === 0) {
      showStatus("Chưa có mục nào!");
      return;
    }
    const blob = new Blob([JSON.stringify(list, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "dual-translate-backup.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showStatus("Đã sao lưu JSON!");
  });
});

importJsonBtn.addEventListener("click", () => importFileInput.click());

importFileInput.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const imported = JSON.parse(String(reader.result || "[]"));
      if (!Array.isArray(imported)) throw new Error("Invalid format");
      chrome.storage.local.get({ savedItems: [] }, (data) => {
        const existing = Array.isArray(data.savedItems) ? data.savedItems : [];
        const seen = new Set(existing.map((i) => i.original));
        const merged = [
          ...existing,
          ...imported.filter((i) => i && i.original && !seen.has(i.original))
        ].slice(0, 500);
        chrome.storage.local.set({ savedItems: merged }, () => {
          refreshVocabCount();
          showStatus(`Đã nhập! (${merged.length} mục)`);
        });
      });
    } catch {
      showStatus("File JSON không hợp lệ!");
    }
    importFileInput.value = "";
  };
  reader.readAsText(file);
});

let clearConfirm = false;
clearVocabBtn.addEventListener("click", () => {
  if (!clearConfirm) {
    clearConfirm = true;
    clearVocabBtn.textContent = "Bấm lại để xóa";
    setTimeout(() => {
      clearConfirm = false;
      clearVocabBtn.textContent = "Xóa";
    }, 2500);
    return;
  }
  chrome.storage.local.set({ savedItems: [] }, () => {
    clearConfirm = false;
    clearVocabBtn.textContent = "Xóa";
    refreshVocabCount();
    showStatus("Đã xóa!");
  });
});
