(() => {
  if (typeof window.__dualTranslateCleanup === "function") {
    try {
      window.__dualTranslateCleanup();
    } catch {}
  }

  const DEFAULT_SETTINGS = {
    enabled: true,
    triggerMode: "auto", // "auto" | "icon"
    triggerKey: "none", // "none" | "alt" | "ctrl" | "shift"
    skipShortChinese: true,
    autoTTS: false,
    altHover: true,
    theme: "dark",
    fontSize: "md",
    blacklist: []
  };

  let settings = { ...DEFAULT_SETTINGS };
  let hostEl = null;
  let shadowRoot = null;
  let lastSelectionText = "";
  let selectionTimer = null;
  let hoverTimer = null;
  let currentAudio = null;
  let isPinned = false;
  let activeEditable = null; // { el, start, end, range }

  const LANG_LABELS = {
    en: "EN",
    vi: "VI",
    "zh-CN": "CNZ",
    "zh-TW": "CNZ-TW",
    zh: "CNZ",
    ja: "JA",
    ko: "KO",
    fr: "FR",
    de: "DE",
    es: "ES",
    th: "TH"
  };

  function isContextValid() {
    return typeof chrome !== "undefined" && Boolean(chrome?.runtime?.id);
  }

  function safeSendMessage(payload, callback) {
    if (!isContextValid()) {
      if (callback) callback(null, "Extension vừa được cập nhật — hãy F5 lại trang web.");
      return;
    }
    try {
      chrome.runtime.sendMessage(payload, (res) => {
        if (!isContextValid()) {
          if (callback) callback(null, "Extension vừa được cập nhật — hãy F5 lại trang web.");
          return;
        }
        const err = chrome.runtime.lastError;
        if (err) {
          if (callback) callback(null, err.message);
          return;
        }
        if (callback) callback(res, null);
      });
    } catch (e) {
      if (callback) callback(null, e?.message || "Extension context invalidated");
    }
  }

  function loadSettings() {
    if (!isContextValid()) return;
    chrome.storage.sync.get(DEFAULT_SETTINGS, (items) => {
      settings = { ...DEFAULT_SETTINGS, ...items };
    });
  }

  loadSettings();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync") return;
    Object.keys(changes).forEach((key) => {
      settings[key] = changes[key].newValue;
    });
    if (!settings.enabled) {
      isPinned = false;
      removeUI();
    }
  });

  function isShortChineseOnly(text) {
    const clean = text.replace(/\s+/g, "");
    return /^[\u4e00-\u9fff]{1,2}$/.test(clean);
  }

  function ensureHost() {
    if (hostEl && document.documentElement.contains(hostEl)) {
      return shadowRoot;
    }
    hostEl = document.createElement("div");
    hostEl.id = "dual-translate-ext-host";
    hostEl.style.all = "initial";
    hostEl.style.position = "fixed";
    hostEl.style.zIndex = "2147483647";
    hostEl.style.top = "0";
    hostEl.style.left = "0";
    hostEl.style.pointerEvents = "none";

    shadowRoot = hostEl.attachShadow({ mode: "open" });
    document.documentElement.appendChild(hostEl);
    return shadowRoot;
  }

  function stopAudio() {
    if (currentAudio) {
      currentAudio.pause();
      currentAudio = null;
    }
    if (window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
  }

  function removeUI() {
    stopAudio();
    isPinned = false;
    activeEditable = null;
    if (shadowRoot) {
      shadowRoot.innerHTML = "";
    }
  }

  function getSelectionCoords(rect) {
    const padding = 10;
    const x = Math.min(Math.max(padding, rect.left), window.innerWidth - 395);
    const preferBelow = rect.bottom + 260 < window.innerHeight;
    const y = preferBelow
      ? Math.min(window.innerHeight - padding, rect.bottom + 8)
      : Math.max(padding, rect.top - 10);
    return { x, y, preferBelow };
  }

  function formatLangLabel(code) {
    return LANG_LABELS[code] || code.toUpperCase();
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function isLightTheme() {
    if (settings.theme === "light") return true;
    if (settings.theme === "auto") {
      return window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches;
    }
    return false;
  }

  function formatAiMarkdown(str) {
    return escapeHtml(str)
      .replace(/^###\s+(.+)$/gm, '<div style="font-weight:700;margin:6px 0 2px;color:#c4b5fd;">$1</div>')
      .replace(/^---\s*$/gm, '<hr style="border:none;border-top:1px solid rgba(139,92,246,0.28);margin:6px 0;">')
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|\s)\*([^*\n]+)\*/g, "$1<em>$2</em>")
      .replace(/^\s*\*\s+/gm, "• ");
  }

  function getBaseStyles() {
    const light = isLightTheme();
    const bg = light ? "#ffffff" : "#18181b";
    const fg = light ? "#18181b" : "#f4f4f5";
    const muted = light ? "#52525b" : "#a1a1aa";
    const border = light ? "rgba(0,0,0,0.14)" : "rgba(255,255,255,0.14)";
    const rowBg = light ? "rgba(0,0,0,0.04)" : "rgba(255,255,255,0.04)";
    const hoverBg = light ? "rgba(0,0,0,0.08)" : "rgba(255,255,255,0.1)";
    const badgeBg = light ? "rgba(0,0,0,0.06)" : "rgba(255,255,255,0.06)";
    const pinyinColor = light ? "#b45309" : "#fcd34d";
    const ipaColor = light ? "#1d4ed8" : "#93c5fd";
    const aiBg = light ? "rgba(139, 92, 246, 0.08)" : "rgba(139, 92, 246, 0.12)";
    const aiFg = light ? "#27272a" : "#e4e4e7";
    const mainFont = settings.fontSize === "lg" ? "15.5px" : settings.fontSize === "sm" ? "12.5px" : "13.5px";
    const subFont = settings.fontSize === "lg" ? "13.5px" : settings.fontSize === "sm" ? "11px" : "12px";

    return `
      <style>
        * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
        .dt-icon-btn {
          pointer-events: auto;
          position: fixed;
          display: inline-flex;
          align-items: center;
          gap: 5px;
          padding: 5px 10px;
          border-radius: 999px;
          border: 1px solid ${border};
          background: ${bg};
          color: ${fg};
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
          box-shadow: 0 6px 18px rgba(0,0,0,0.22);
          transition: transform 0.12s ease;
        }
        .dt-icon-btn:hover {
          transform: translateY(-1px);
        }
        .dt-card {
          pointer-events: auto;
          position: fixed;
          width: 380px;
          max-width: calc(100vw - 20px);
          max-height: 70vh;
          overflow-y: auto;
          background: ${bg};
          color: ${fg};
          border: 1px solid ${border};
          border-radius: 12px;
          box-shadow: 0 12px 32px rgba(0,0,0,0.28);
          padding: 10px 12px;
          font-size: ${mainFont};
          line-height: 1.48;
        }
        .dt-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-bottom: 8px;
          padding-bottom: 6px;
          border-bottom: 1px solid ${border};
          cursor: move;
          user-select: none;
        }
        .dt-badge {
          font-size: 11px;
          font-weight: 600;
          letter-spacing: 0.3px;
          color: ${muted};
          background: ${badgeBg};
          padding: 2px 7px;
          border-radius: 6px;
        }
        .dt-head-actions {
          display: inline-flex;
          align-items: center;
          gap: 3px;
        }
        .dt-head-btn {
          background: transparent;
          border: none;
          color: ${muted};
          cursor: pointer;
          font-size: 13px;
          line-height: 1;
          padding: 4px 6px;
          border-radius: 6px;
        }
        .dt-head-btn:hover {
          color: ${fg};
          background: ${hoverBg};
        }
        .dt-head-btn.active {
          color: #d97706;
          background: rgba(251,191,36,0.16);
        }
        .dt-row {
          padding: 7px 9px;
          border-radius: 8px;
          background: ${rowBg};
          margin-bottom: 6px;
        }
        .dt-row:last-child {
          margin-bottom: 0;
        }
        .dt-row-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-bottom: 3px;
        }
        .dt-lang-tag {
          font-size: 11px;
          font-weight: 700;
          color: #3b82f6;
        }
        .dt-lang-tag.vi { color: #10b981; }
        .dt-lang-tag.zh { color: #d97706; }
        .dt-actions {
          display: inline-flex;
          align-items: center;
          gap: 4px;
        }
        .dt-btn {
          background: transparent;
          border: none;
          color: ${muted};
          font-size: 11px;
          cursor: pointer;
          padding: 2px 6px;
          border-radius: 4px;
          display: inline-flex;
          align-items: center;
          gap: 3px;
        }
        .dt-btn:hover {
          color: ${fg};
          background: ${hoverBg};
        }
        .dt-btn.playing {
          color: #d97706;
        }
        .dt-text {
          color: ${fg};
          word-break: break-word;
          white-space: pre-wrap;
        }
        .dt-pinyin {
          margin-top: 3px;
          font-size: ${subFont};
          color: ${pinyinColor};
          opacity: 0.95;
          word-break: break-word;
          white-space: pre-wrap;
        }
        .dt-pinyin.en {
          color: ${ipaColor};
        }
        .dt-ai-box {
          margin-top: 8px;
          padding: 8px 9px;
          border-radius: 8px;
          background: ${aiBg};
          border: 1px solid rgba(139, 92, 246, 0.3);
          font-size: 12.5px;
          color: ${aiFg};
          white-space: pre-wrap;
          line-height: 1.5;
        }
        .dt-loading, .dt-error {
          font-size: 13px;
          color: ${muted};
          padding: 6px 2px;
        }
        .dt-error {
          color: #ef4444;
        }
      </style>
    `;
  }

  function showTriggerIcon(text, rect) {
    const root = ensureHost();
    const x = Math.min(window.innerWidth - 85, Math.max(8, rect.right - 20));
    const y = Math.min(window.innerHeight - 36, Math.max(8, rect.bottom + 6));

    root.innerHTML = `
      ${getBaseStyles()}
      <button class="dt-icon-btn" style="left:${x}px; top:${y}px;">
        <span>🌐</span>
        <span>Dịch</span>
      </button>
    `;

    root.querySelector(".dt-icon-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      translateAndRender(text, rect);
    });
  }

  function positionCard(cardEl, rect) {
    if (!cardEl || !rect) return;
    const padding = 10;
    const cardW = cardEl.offsetWidth || 380;
    const cardH = cardEl.offsetHeight || 220;

    const x = Math.min(Math.max(padding, rect.left), Math.max(padding, window.innerWidth - cardW - padding));
    let y = rect.bottom + 8;
    if (y + cardH > window.innerHeight - padding) {
      const aboveY = rect.top - cardH - 8;
      y = aboveY >= padding ? aboveY : Math.max(padding, window.innerHeight - cardH - padding);
    }
    cardEl.style.transform = "none";
    cardEl.style.left = `${x}px`;
    cardEl.style.top = `${y}px`;
  }

  function renderLoading(rect) {
    const root = ensureHost();
    const { x, y } = getSelectionCoords(rect);

    root.innerHTML = `
      ${getBaseStyles()}
      <div class="dt-card" style="left:${x}px; top:${y}px;">
        <div class="dt-header">
          <span class="dt-badge">Đang nhận diện & dịch...</span>
          <button class="dt-head-btn dt-close" title="Đóng (Esc)">×</button>
        </div>
        <div class="dt-loading">Đang tải bản dịch...</div>
      </div>
    `;
    positionCard(root.querySelector(".dt-card"), rect);
    root.querySelector(".dt-close").addEventListener("click", removeUI);

    const cardEl = root.querySelector(".dt-card");
    const headerEl = root.querySelector(".dt-header");
    if (cardEl && headerEl) {
      headerEl.addEventListener("mousedown", (e) => {
        if (e.target.closest("button")) return;
        e.preventDefault();
        const r = cardEl.getBoundingClientRect();
        cardEl.style.transform = "none";
        cardEl.style.left = `${r.left}px`;
        cardEl.style.top = `${r.top}px`;
        const offsetX = e.clientX - r.left;
        const offsetY = e.clientY - r.top;

        const onMove = (mv) => {
          const nx = Math.min(Math.max(6, mv.clientX - offsetX), window.innerWidth - r.width - 6);
          const ny = Math.min(Math.max(6, mv.clientY - offsetY), window.innerHeight - 48);
          cardEl.style.left = `${nx}px`;
          cardEl.style.top = `${ny}px`;
        };
        const onUp = () => {
          document.removeEventListener("mousemove", onMove);
          document.removeEventListener("mouseup", onUp);
        };
        document.addEventListener("mousemove", onMove);
        document.addEventListener("mouseup", onUp);
      });
    }
  }

  function playFallbackSpeech(text, lang, btn, rate = 1) {
    if (!window.speechSynthesis) {
      if (btn) btn.textContent = "🔊 Lỗi";
      return;
    }
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = lang === "zh-CN" ? "zh-CN" : "en-US";
    utter.rate = rate;
    const origIcon = btn ? btn.textContent : "";
    if (btn) btn.classList.add("playing");
    utter.onend = () => {
      if (btn) {
        btn.classList.remove("playing");
        if (origIcon) btn.textContent = origIcon;
      }
    };
    utter.onerror = () => {
      if (btn) {
        btn.classList.remove("playing");
        if (origIcon) btn.textContent = origIcon;
      }
    };
    window.speechSynthesis.speak(utter);
  }

  function speakText(text, lang, btn, rate = 1) {
    stopAudio();
    if (!text) return;

    if (text.length > 200) {
      playFallbackSpeech(text, lang, btn, rate);
      return;
    }

    const origIcon = btn ? btn.textContent : "🔊";
    if (btn) {
      btn.classList.add("playing");
      btn.textContent = "⏳";
    }

    safeSendMessage({ action: "tts", text, lang }, (res, err) => {
      if (err || !res?.ok || !res.dataUrl) {
        if (btn) btn.textContent = origIcon;
        playFallbackSpeech(text, lang, btn, rate);
        return;
      }

      if (btn) btn.textContent = origIcon;
      currentAudio = new Audio(res.dataUrl);
      currentAudio.playbackRate = rate;
      currentAudio.onended = () => {
        if (btn) btn.classList.remove("playing");
        currentAudio = null;
      };
      currentAudio.onerror = () => {
        if (btn) btn.classList.remove("playing");
        currentAudio = null;
        playFallbackSpeech(text, lang, btn, rate);
      };
      currentAudio.play().catch(() => {
        if (btn) btn.classList.remove("playing");
        playFallbackSpeech(text, lang, btn, rate);
      });
    });
  }

  function getLangClass(code) {
    if (code === "vi") return "vi";
    if (code === "zh-CN") return "zh";
    return "";
  }

  function saveToVocab(response, saveBtn) {
    const entry = {
      original: response.original || "",
      detectedLang: response.detectedLang || "auto",
      en: response.results?.en || (response.detectedLang === "en" ? response.original : ""),
      vi: response.results?.vi || (response.detectedLang === "vi" ? response.original : ""),
      zh: response.results?.["zh-CN"] || "",
      pinyin: response.pinyins?.["zh-CN"] || "",
      savedAt: new Date().toISOString()
    };

    if (!isContextValid()) return;
    chrome.storage.local.get({ savedItems: [] }, (data) => {
      const list = Array.isArray(data.savedItems) ? data.savedItems : [];
      const exists = list.some((item) => item.original === entry.original);
      const next = exists ? list : [entry, ...list].slice(0, 500);
      chrome.storage.local.set({ savedItems: next }, () => {
        saveBtn.classList.add("active");
        saveBtn.textContent = "★";
        saveBtn.title = exists ? "Đã có trong từ vựng" : "Đã lưu!";
      });
    });
  }

  function replaceInEditable(replacementText) {
    if (!activeEditable) return;
    const { el, start, end, range } = activeEditable;

    if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") {
      el.focus();
      const val = el.value;
      el.value = val.slice(0, start) + replacementText + val.slice(end);
      el.selectionStart = el.selectionEnd = start + replacementText.length;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    } else if (el.isContentEditable && range) {
      el.focus();
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      document.execCommand("insertText", false, replacementText);
    }
    removeUI();
  }

  function renderResult(rect, response) {
    const root = ensureHost();
    const { x, y } = getSelectionCoords(rect);

    if (!response?.ok) {
      root.innerHTML = `
        ${getBaseStyles()}
        <div class="dt-card" style="left:${x}px; top:${y}px;">
          <div class="dt-header">
            <span class="dt-badge">Lỗi dịch</span>
            <button class="dt-head-btn dt-close" title="Đóng (Esc)">×</button>
          </div>
          <div class="dt-error">Không thể dịch lúc này (${escapeHtml(response?.error || "Unknown error")}).</div>
        </div>
      `;
      positionCard(root.querySelector(".dt-card"), rect);
      root.querySelector(".dt-close").addEventListener("click", removeUI);

    const cardEl = root.querySelector(".dt-card");
    const headerEl = root.querySelector(".dt-header");
    if (cardEl && headerEl) {
      headerEl.addEventListener("mousedown", (e) => {
        if (e.target.closest("button")) return;
        e.preventDefault();
        const r = cardEl.getBoundingClientRect();
        cardEl.style.transform = "none";
        cardEl.style.left = `${r.left}px`;
        cardEl.style.top = `${r.top}px`;
        const offsetX = e.clientX - r.left;
        const offsetY = e.clientY - r.top;

        const onMove = (mv) => {
          const nx = Math.min(Math.max(6, mv.clientX - offsetX), window.innerWidth - r.width - 6);
          const ny = Math.min(Math.max(6, mv.clientY - offsetY), window.innerHeight - 48);
          cardEl.style.left = `${nx}px`;
          cardEl.style.top = `${ny}px`;
        };
        const onUp = () => {
          document.removeEventListener("mousemove", onMove);
          document.removeEventListener("mouseup", onUp);
        };
        document.addEventListener("mousemove", onMove);
        document.addEventListener("mouseup", onUp);
      });
    }
      return;
    }

    const targets = response.targets || [];
    const ttsLangs = new Set(response.ttsLangs || []);
    const srcLabel = formatLangLabel(response.detectedLang || "auto");
    const targetSummary = targets.map(formatLangLabel).join(" + ");
    const canReplace = Boolean(activeEditable);
    const hasSeqTTS = ttsLangs.has("en") && ttsLangs.has("zh-CN");

    const rowsHtml = targets
      .map((lang) => {
        const textVal = response.results?.[lang] || "";
        const pinyinVal = response.pinyins?.[lang] || "";
        const hasTTS = ttsLangs.has(lang);
        const speakBtn = hasTTS
          ? `<button class="dt-btn dt-speak" data-lang="${escapeHtml(lang)}" data-rate="1" title="Phát âm">🔊</button>`
          : "";
        const slowBtn = hasTTS && (lang === "zh-CN" || lang === "en")
          ? `<button class="dt-btn dt-speak" data-lang="${escapeHtml(lang)}" data-rate="0.75" title="Đọc chậm (0.75x)">🐢</button>`
          : "";
        const replaceBtn = canReplace
          ? `<button class="dt-btn dt-replace" data-lang="${escapeHtml(lang)}" title="Thay thế vào ô nhập liệu">↺ Thay</button>`
          : "";
        const pinyinHtml = pinyinVal
          ? `<div class="dt-pinyin ${lang === "en" ? "en" : ""}">${escapeHtml(pinyinVal)}</div>`
          : "";

        return `
          <div class="dt-row">
            <div class="dt-row-head">
              <span class="dt-lang-tag ${getLangClass(lang)}">${formatLangLabel(lang)}</span>
              <div class="dt-actions">
                ${speakBtn}
                ${slowBtn}
                ${replaceBtn}
                <button class="dt-btn dt-copy" data-lang="${escapeHtml(lang)}">Copy</button>
              </div>
            </div>
            <div class="dt-text">${escapeHtml(textVal)}</div>
            ${pinyinHtml || (lang === "en" ? `<div class="dt-pinyin en dt-ipa-slot" style="display:none;"></div>` : "")}
          </div>
        `;
      })
      .join("");

    root.innerHTML = `
      ${getBaseStyles()}
      <div class="dt-card" style="left:${x}px; top:${y}px;">
        <div class="dt-header">
          <span class="dt-badge">${escapeHtml(srcLabel)} → ${escapeHtml(targetSummary)}</span>
          <div class="dt-head-actions">
            ${hasSeqTTS ? `<button class="dt-head-btn dt-speak-all" title="Đọc nối tiếp EN → CNZ">🔊 All</button>` : ""}
            <button class="dt-head-btn dt-ai" title="Giải thích ngữ pháp & sắc thái bằng Gemini AI">✨</button>
            <button class="dt-head-btn dt-save" title="Lưu vào danh sách từ vựng">☆</button>
            <button class="dt-head-btn dt-pin ${isPinned ? "active" : ""}" title="Ghim khung dịch">📌</button>
            <button class="dt-head-btn dt-close" title="Đóng (Esc)">×</button>
          </div>
        </div>
        ${rowsHtml}
        <div class="dt-ai-slot"></div>
      </div>
    `;

    positionCard(root.querySelector(".dt-card"), rect);
    root.querySelector(".dt-close").addEventListener("click", removeUI);

    const cardEl = root.querySelector(".dt-card");
    const headerEl = root.querySelector(".dt-header");
    if (cardEl && headerEl) {
      headerEl.addEventListener("mousedown", (e) => {
        if (e.target.closest("button")) return;
        e.preventDefault();
        const r = cardEl.getBoundingClientRect();
        cardEl.style.transform = "none";
        cardEl.style.left = `${r.left}px`;
        cardEl.style.top = `${r.top}px`;
        const offsetX = e.clientX - r.left;
        const offsetY = e.clientY - r.top;

        const onMove = (mv) => {
          const nx = Math.min(Math.max(6, mv.clientX - offsetX), window.innerWidth - r.width - 6);
          const ny = Math.min(Math.max(6, mv.clientY - offsetY), window.innerHeight - 48);
          cardEl.style.left = `${nx}px`;
          cardEl.style.top = `${ny}px`;
        };
        const onUp = () => {
          document.removeEventListener("mousemove", onMove);
          document.removeEventListener("mouseup", onUp);
        };
        document.addEventListener("mousemove", onMove);
        document.addEventListener("mouseup", onUp);
      });
    }

    const pinBtn = root.querySelector(".dt-pin");
    pinBtn.addEventListener("click", () => {
      isPinned = !isPinned;
      pinBtn.classList.toggle("active", isPinned);
    });

    const saveBtn = root.querySelector(".dt-save");
    saveBtn.addEventListener("click", () => saveToVocab(response, saveBtn));

    const speakAllBtn = root.querySelector(".dt-speak-all");
    if (speakAllBtn) {
      speakAllBtn.addEventListener("click", () => {
        stopAudio();
        const enText = response.results?.en || "";
        const cnText = response.results?.["zh-CN"] || "";
        if (!enText || !cnText) return;

        speakAllBtn.classList.add("active");
        const playItem = (text, lang, onDone) => {
          safeSendMessage({ action: "tts", text: text.slice(0, 200), lang }, (res, err) => {
            if (err || !res?.ok || !res.dataUrl) {
              const u = new SpeechSynthesisUtterance(text);
              u.lang = lang === "zh-CN" ? "zh-CN" : "en-US";
              u.onend = onDone;
              u.onerror = onDone;
              window.speechSynthesis.speak(u);
              return;
            }
            currentAudio = new Audio(res.dataUrl);
            currentAudio.onended = () => {
              currentAudio = null;
              onDone();
            };
            currentAudio.onerror = () => {
              currentAudio = null;
              onDone();
            };
            currentAudio.play().catch(onDone);
          });
        };

        playItem(enText, "en", () => {
          setTimeout(() => {
            playItem(cnText, "zh-CN", () => {
              speakAllBtn.classList.remove("active");
            });
          }, 450);
        });
      });
    }

    const aiBtn = root.querySelector(".dt-ai");
    const aiSlot = root.querySelector(".dt-ai-slot");
    aiBtn.addEventListener("click", () => {
      aiBtn.classList.add("active");
      aiSlot.innerHTML = `<div class="dt-ai-box">✨ Đang hỏi Gemini...</div>`;
      safeSendMessage(
        { action: "aiExplain", text: response.original || lastSelectionText },
        (aiRes, err) => {
          if (err || !aiRes?.ok) {
            aiSlot.innerHTML = `<div class="dt-ai-box" style="color:#fca5a5;">${escapeHtml(
              aiRes?.error || err || "Lỗi AI"
            )}</div>`;
            return;
          }
          aiSlot.innerHTML = `<div class="dt-ai-box">${formatAiMarkdown(aiRes.explanation)}</div>`;
        }
      );
    });

    root.querySelectorAll(".dt-replace").forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = response.results?.[btn.dataset.lang] || "";
        replaceInEditable(val);
      });
    });

    root.querySelectorAll(".dt-copy").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const val = response.results?.[btn.dataset.lang] || "";
        try {
          await navigator.clipboard.writeText(val);
          btn.textContent = "Đã copy!";
          setTimeout(() => {
            btn.textContent = "Copy";
          }, 1200);
        } catch {
          btn.textContent = "Lỗi";
        }
      });
    });

    root.querySelectorAll(".dt-speak").forEach((btn) => {
      btn.addEventListener("click", () => {
        const lang = btn.dataset.lang;
        const rate = parseFloat(btn.dataset.rate || "1") || 1;
        const val = response.results?.[lang] || "";
        speakText(val, lang, btn, rate);
      });
    });

    if (settings.autoTTS && response.results?.["zh-CN"]) {
      const cnSpeakBtn = root.querySelector('.dt-speak[data-lang="zh-CN"][data-rate="1"]');
      speakText(response.results["zh-CN"], "zh-CN", cnSpeakBtn, 1);
    }

    if (response.results?.en && !response.pinyins?.en) {
      safeSendMessage({ action: "getIPA", text: response.results.en }, (ipaRes) => {
        if (!ipaRes?.ok || !ipaRes.ipa) return;
        const slot = root.querySelector(".dt-ipa-slot");
        if (slot) {
          slot.textContent = ipaRes.ipa;
          slot.style.display = "block";
        }
      });
    }
  }

  function translateAndRender(text, rect) {
    renderLoading(rect);
    safeSendMessage({ action: "translate", text }, (response, err) => {
      if (err) {
        renderResult(rect, { ok: false, error: err });
        return;
      }
      renderResult(rect, response);
    });
  }

  function captureEditableSelection() {
    const el = document.activeElement;
    if (!el) return null;
    if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") {
      const start = el.selectionStart;
      const end = el.selectionEnd;
      if (typeof start === "number" && typeof end === "number" && end > start) {
        const text = el.value.slice(start, end).trim();
        if (text) {
          return {
            text,
            rect: el.getBoundingClientRect(),
            editable: { el, start, end }
          };
        }
      }
    } else if (el.isContentEditable) {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        const text = sel.toString().trim();
        if (text) {
          const range = sel.getRangeAt(0).cloneRange();
          return {
            text,
            rect: range.getBoundingClientRect(),
            editable: { el, range }
          };
        }
      }
    }
    return null;
  }

  function isSiteBlocked() {
    const list = Array.isArray(settings.blacklist) ? settings.blacklist : [];
    const host = window.location.hostname;
    return Boolean(host && list.includes(host));
  }

  function handleSelection() {
    if (!isContextValid() || !settings.enabled || isSiteBlocked()) return;

    const editableInfo = captureEditableSelection();
    let text = "";
    let rect = null;

    if (editableInfo) {
      text = editableInfo.text;
      rect = editableInfo.rect;
      activeEditable = editableInfo.editable;
    } else {
      activeEditable = null;
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      text = sel.toString().trim();
      const range = sel.getRangeAt(0);
      rect = range.getBoundingClientRect();
    }

    if (!text || text.length > 3000) return;
    if (settings.skipShortChinese && isShortChineseOnly(text)) return;
    if (text === lastSelectionText && shadowRoot?.innerHTML) return;
    if (!rect || (rect.width === 0 && rect.height === 0)) return;

    lastSelectionText = text;

    if (settings.triggerMode === "icon") {
      showTriggerIcon(text, rect);
    } else {
      translateAndRender(text, rect);
    }
  }

  // Alt + Hover bilingual paragraph injection
  function handleAltHover(target) {
    if (!isContextValid() || !settings.enabled || !settings.altHover || isSiteBlocked()) return;
    const block = target?.closest?.("p, li, h1, h2, h3, h4, blockquote");
    if (!block) return;
    if (block.closest("#dual-translate-ext-host") || block.classList.contains("dt-bilingual-block")) return;

    const existing = block.nextElementSibling;
    if (existing && existing.classList.contains("dt-bilingual-block")) return;

    const text = (block.innerText || "").trim();
    if (text.length < 6 || text.length > 1800) return;

    const note = document.createElement("div");
    note.className = "dt-bilingual-block";
    note.style.cssText =
      "margin:4px 0 10px;padding:6px 10px;border-left:3px solid #3b82f6;background:rgba(59,130,246,0.08);border-radius:0 6px 6px 0;font-size:0.92em;line-height:1.45;color:inherit;cursor:pointer;";
    note.title = "Bấm để ẩn bản dịch";
    note.textContent = "🌐 Đang dịch đoạn...";
    note.addEventListener("click", () => note.remove());
    block.insertAdjacentElement("afterend", note);

    safeSendMessage({ action: "translate", text }, (res, err) => {
      if (err || !res?.ok) {
        note.remove();
        return;
      }
      const lines = (res.targets || []).map((lang) => {
        const label = formatLangLabel(lang);
        const val = res.results?.[lang] || "";
        const py = res.pinyins?.[lang] ? ` (${res.pinyins[lang]})` : "";
        return `${label}: ${val}${py}`;
      });
      note.textContent = lines.join("\n");
      note.style.whiteSpace = "pre-wrap";
    });
  }

  function onMouseMove(e) {
    if (!e.altKey || !settings.enabled || !settings.altHover || isSiteBlocked()) {
      clearTimeout(hoverTimer);
      return;
    }
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => handleAltHover(e.target), 320);
  }

  function onMouseUp(e) {
    if (hostEl && e.composedPath().includes(hostEl)) return;
    if (isPinned) return;
    if (settings.triggerKey === "alt" && !e.altKey) return;
    if (settings.triggerKey === "ctrl" && !e.ctrlKey && !e.metaKey) return;
    if (settings.triggerKey === "shift" && !e.shiftKey) return;
    clearTimeout(selectionTimer);
    selectionTimer = setTimeout(handleSelection, 120);
  }

  function onMouseDown(e) {
    if (hostEl && e.composedPath().includes(hostEl)) return;
    if (isPinned) return;
    removeUI();
    lastSelectionText = "";
  }

  function onKeyDown(e) {
    if (e.key === "Escape") {
      removeUI();
      lastSelectionText = "";
    }
  }

  document.addEventListener("mousemove", onMouseMove);
  document.addEventListener("mouseup", onMouseUp);
  document.addEventListener("mousedown", onMouseDown);
  document.addEventListener("keydown", onKeyDown);

  function startCropOverlay() {
    if (window.top !== window.self) return;
    removeUI();

    const overlay = document.createElement("div");
    overlay.style.cssText =
      "position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,0.28);cursor:crosshair;user-select:none;";

    const box = document.createElement("div");
    box.style.cssText =
      "position:fixed;border:2px dashed #60a5fa;background:rgba(96,165,250,0.14);display:none;pointer-events:none;";
    overlay.appendChild(box);

    const hint = document.createElement("div");
    hint.textContent = "Kéo chọn vùng ảnh cần dịch (Esc để hủy)";
    hint.style.cssText =
      "position:fixed;top:14px;left:50%;transform:translateX(-50%);background:#18181b;color:#fff;padding:6px 12px;border-radius:999px;font-size:12px;font-family:sans-serif;pointer-events:none;box-shadow:0 4px 12px rgba(0,0,0,0.3);";
    overlay.appendChild(hint);

    document.documentElement.appendChild(overlay);

    let startX = 0;
    let startY = 0;
    let dragging = false;

    const cleanup = () => {
      overlay.remove();
      document.removeEventListener("keydown", onEsc);
    };
    const onEsc = (e) => {
      if (e.key === "Escape") cleanup();
    };
    document.addEventListener("keydown", onEsc);

    overlay.addEventListener("mousedown", (e) => {
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      box.style.display = "block";
      box.style.left = `${startX}px`;
      box.style.top = `${startY}px`;
      box.style.width = "0px";
      box.style.height = "0px";
    });

    overlay.addEventListener("mousemove", (e) => {
      if (!dragging) return;
      const x = Math.min(startX, e.clientX);
      const y = Math.min(startY, e.clientY);
      const w = Math.abs(e.clientX - startX);
      const h = Math.abs(e.clientY - startY);
      box.style.left = `${x}px`;
      box.style.top = `${y}px`;
      box.style.width = `${w}px`;
      box.style.height = `${h}px`;
    });

    overlay.addEventListener("mouseup", (e) => {
      if (!dragging) return;
      dragging = false;
      const x = Math.min(startX, e.clientX);
      const y = Math.min(startY, e.clientY);
      const w = Math.abs(e.clientX - startX);
      const h = Math.abs(e.clientY - startY);
      cleanup();

      if (w < 12 || h < 12) return;
      const rect = { left: x, top: y, right: x + w, bottom: y + h, width: w, height: h };

      setTimeout(() => {
        safeSendMessage({ action: "captureVisibleTab" }, (capRes, capErr) => {
          if (capErr || !capRes?.ok) {
            renderResult(rect, { ok: false, error: capErr || capRes?.error || "Không chụp được màn hình" });
            return;
          }

          const img = new Image();
          img.onload = () => {
            const dpr = window.devicePixelRatio || 1;
            const canvas = document.createElement("canvas");
            canvas.width = Math.round(w * dpr);
            canvas.height = Math.round(h * dpr);
            const ctx = canvas.getContext("2d");
            ctx.drawImage(
              img,
              Math.round(x * dpr),
              Math.round(y * dpr),
              Math.round(w * dpr),
              Math.round(h * dpr),
              0,
              0,
              canvas.width,
              canvas.height
            );
            const base64 = canvas.toDataURL("image/png").split(",")[1];
            renderLoading(rect);
            safeSendMessage({ action: "ocrTranslate", imageBase64: base64 }, (ocrRes, ocrErr) => {
              if (ocrErr) {
                renderResult(rect, { ok: false, error: ocrErr });
                return;
              }
              renderResult(rect, ocrRes);
            });
          };
          img.src = capRes.dataUrl;
        });
      }, 60);
    });
  }

  function onRuntimeMessage(msg) {
    if (msg?.action === "contextTranslate" && msg.text) {
      const sel = window.getSelection();
      let rect = { left: 40, top: 40, right: 200, bottom: 80, width: 160, height: 40 };
      if (sel && sel.rangeCount > 0) {
        const r = sel.getRangeAt(0).getBoundingClientRect();
        if (r && (r.width > 0 || r.height > 0)) rect = r;
      }
      translateAndRender(msg.text.trim(), rect);
    } else if (msg?.action === "startCropOCR") {
      startCropOverlay();
    }
  }

  chrome.runtime.onMessage.addListener(onRuntimeMessage);

  window.__dualTranslateCleanup = () => {
    clearTimeout(selectionTimer);
    clearTimeout(hoverTimer);
    removeUI();
    if (hostEl && hostEl.parentNode) {
      hostEl.parentNode.removeChild(hostEl);
    }
    document.removeEventListener("mousemove", onMouseMove);
    document.removeEventListener("mouseup", onMouseUp);
    document.removeEventListener("mousedown", onMouseDown);
    document.removeEventListener("keydown", onKeyDown);
    if (isContextValid()) {
      try {
        chrome.runtime.onMessage.removeListener(onRuntimeMessage);
      } catch {}
    }
  };
})();
