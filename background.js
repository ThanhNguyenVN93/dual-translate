const DEFAULT_SETTINGS = {
  enabled: true,
  triggerMode: "auto", // "auto" | "icon"
  triggerKey: "none", // "none" | "alt" | "ctrl" | "shift"
  skipShortChinese: true,
  autoTTS: false,
  altHover: true,
  theme: "dark", // "dark" | "light" | "auto"
  fontSize: "md", // "sm" | "md" | "lg"
  translateEngine: "google", // "google" | "gemini"
  blacklist: [],
  geminiApiKey: ""
};

chrome.runtime.onInstalled.addListener((details) => {
  chrome.storage.sync.get(DEFAULT_SETTINGS, (items) => {
    chrome.storage.sync.set({
      enabled: items.enabled ?? true,
      triggerMode: items.triggerMode ?? "auto",
      triggerKey: items.triggerKey ?? "none",
      skipShortChinese: items.skipShortChinese ?? true,
      autoTTS: items.autoTTS ?? false,
      altHover: items.altHover ?? true,
      theme: items.theme ?? "dark",
      fontSize: items.fontSize ?? "md",
      translateEngine: items.translateEngine ?? "google",
      blacklist: Array.isArray(items.blacklist) ? items.blacklist : [],
      geminiApiKey: items.geminiApiKey ?? ""
    });
  });

  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "dt-translate-selection",
      title: "Dịch bằng Dual Translate",
      contexts: ["selection"]
    });
  });

  // Re-inject content.js into already-open tabs so users don't need to F5
  if (details?.reason === "install" || details?.reason === "update") {
    chrome.tabs.query({ url: ["http://*/*", "https://*/*"] }, (tabs) => {
      if (!Array.isArray(tabs)) return;
      tabs.forEach((tab) => {
        if (!tab?.id || tab.discarded) return;
        const url = tab.url || "";
        if (url.startsWith("https://chromewebstore.google.com") || url.startsWith("https://chrome.google.com/webstore")) {
          return;
        }
        if (chrome.scripting?.executeScript) {
          chrome.scripting
            .executeScript({
              target: { tabId: tab.id, allFrames: true },
              files: ["content.js"]
            })
            .catch(() => {
              // Fallback: only reload the active tab if script injection fails
              if (tab.active) {
                chrome.tabs.reload(tab.id).catch(() => {});
              }
            });
        } else if (tab.active) {
          chrome.tabs.reload(tab.id).catch(() => {});
        }
      });
    });
  }
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === "dt-translate-selection" && tab?.id && info.selectionText) {
    chrome.tabs.sendMessage(
      tab.id,
      { action: "contextTranslate", text: info.selectionText },
      { frameId: info.frameId ?? 0 }
    );
  }
});

const translateCache = new Map();

async function translateSingle(text, targetLang) {
  const dtParams = targetLang === "zh-CN" ? "dt=t&dt=rm" : "dt=t";
  const url =
    `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto` +
    `&tl=${encodeURIComponent(targetLang)}&${dtParams}&q=${encodeURIComponent(text)}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const data = await res.json();
    const translatedText = Array.isArray(data?.[0])
      ? data[0].map((seg) => seg?.[0] || "").join("")
      : "";
    const pinyin =
      targetLang === "zh-CN" && Array.isArray(data?.[0])
        ? data[0]
            .map((seg) => (typeof seg?.[2] === "string" ? seg[2] : ""))
            .filter(Boolean)
            .join(" ")
            .trim()
        : "";
    const detectedLang = typeof data?.[2] === "string" ? data[2] : "auto";

    return { translatedText, pinyin, detectedLang };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchEnglishIPA(enText) {
  const words = (enText || "")
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/^[^a-zA-Z'-]+|[^a-zA-Z'-]+$/g, ""))
    .filter(Boolean);

  if (words.length === 0 || words.length > 3) return "";

  const lookUpWord = async (word) => {
    if (!/^[a-zA-Z'-]+$/.test(word)) return "";
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      const res = await fetch(
        `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word.toLowerCase())}`,
        { signal: controller.signal }
      );
      clearTimeout(timer);
      if (!res.ok) return "";
      const data = await res.json();
      const entry = Array.isArray(data) ? data[0] : null;
      if (!entry) return "";
      if (entry.phonetic) return entry.phonetic;
      const found = Array.isArray(entry.phonetics)
        ? entry.phonetics.find((p) => p?.text)
        : null;
      return found?.text || "";
    } catch {
      return "";
    }
  };

  const ipas = await Promise.all(words.map(lookUpWord));
  const valid = ipas.filter(Boolean);
  return valid.length > 0 ? valid.join(" ") : "";
}

async function translateWithGemini(text, apiKey) {
  if (!apiKey) {
    throw new Error("Chưa nhập Gemini API Key (mở icon extension để dán key).");
  }

  const prompt =
    `Detect the language of the text below (use ISO code like "en", "vi", "zh-CN", "ja", "ko", etc.) and translate it into English (en), Vietnamese (vi), and Simplified Chinese (zh) with Pinyin.\n` +
    `Return ONLY valid JSON with exact keys: {"detectedLang":"...","en":"...","vi":"...","zh":"...","pinyin":"..."}\n` +
    `Text: ${JSON.stringify(text)}`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: "application/json"
      }
    })
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error?.message || `Gemini HTTP ${res.status}`);
  }

  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
  const parsed = JSON.parse(raw);
  const detectedLang = parsed.detectedLang || "auto";
  const src = detectedLang.toLowerCase();

  let targets = [];
  let ttsLangs = [];
  const results = {};
  const pinyins = {};

  if (src === "en" || src.startsWith("en-")) {
    targets = ["vi", "zh-CN"];
    ttsLangs = ["zh-CN"];
    results["vi"] = parsed.vi || "";
    results["zh-CN"] = parsed.zh || "";
    if (parsed.pinyin) pinyins["zh-CN"] = parsed.pinyin;
  } else if (src === "vi" || src.startsWith("vi-")) {
    targets = ["en", "zh-CN"];
    ttsLangs = ["en", "zh-CN"];
    results["en"] = parsed.en || "";
    results["zh-CN"] = parsed.zh || "";
    if (parsed.pinyin) pinyins["zh-CN"] = parsed.pinyin;
  } else {
    targets = ["en", "vi", "zh-CN"];
    ttsLangs = ["en", "zh-CN"];
    results["en"] = parsed.en || "";
    results["vi"] = parsed.vi || "";
    results["zh-CN"] = parsed.zh || "";
    if (parsed.pinyin) pinyins["zh-CN"] = parsed.pinyin;
  }

  return {
    ok: true,
    original: text,
    detectedLang,
    targets,
    ttsLangs,
    results,
    pinyins
  };
}

async function smartTranslate(text) {
  const { translateEngine, geminiApiKey } = await new Promise((resolve) => {
    chrome.storage.sync.get({ translateEngine: "google", geminiApiKey: "" }, resolve);
  });

  const cacheKey = `${translateEngine}:${text}`;
  if (translateCache.has(cacheKey)) {
    return translateCache.get(cacheKey);
  }

  let payload;
  const trimmedKey = (geminiApiKey || "").trim();

  if (translateEngine === "gemini" && trimmedKey) {
    payload = await translateWithGemini(text, trimmedKey);
  } else {
    try {
      // Run all 3 in parallel (1 single round-trip instead of 2 sequential steps!)
      const [enRes, viRes, cnRes] = await Promise.all([
        translateSingle(text, "en"),
        translateSingle(text, "vi"),
        translateSingle(text, "zh-CN")
      ]);

      const detectedLang = enRes.detectedLang || "auto";
      const src = detectedLang.toLowerCase();

      let targets = [];
      let ttsLangs = [];
      const results = {};
      const pinyins = {};

      if (src === "en" || src.startsWith("en-")) {
        targets = ["vi", "zh-CN"];
        ttsLangs = ["zh-CN"];
        results["vi"] = viRes.translatedText;
        results["zh-CN"] = cnRes.translatedText;
        if (cnRes.pinyin) pinyins["zh-CN"] = cnRes.pinyin;
      } else if (src === "vi" || src.startsWith("vi-")) {
        targets = ["en", "zh-CN"];
        ttsLangs = ["en", "zh-CN"];
        results["en"] = enRes.translatedText;
        results["zh-CN"] = cnRes.translatedText;
        if (cnRes.pinyin) pinyins["zh-CN"] = cnRes.pinyin;
      } else {
        targets = ["en", "vi", "zh-CN"];
        ttsLangs = ["en", "zh-CN"];
        results["en"] = enRes.translatedText;
        results["vi"] = viRes.translatedText;
        results["zh-CN"] = cnRes.translatedText;
        if (cnRes.pinyin) pinyins["zh-CN"] = cnRes.pinyin;
      }

      payload = {
        ok: true,
        original: text,
        detectedLang,
        targets,
        ttsLangs,
        results,
        pinyins
      };
    } catch (err) {
      // Auto-fallback to Gemini if Google rate-limits (HTTP 429) and user has an API key
      if (trimmedKey) {
        payload = await translateWithGemini(text, trimmedKey);
      } else {
        throw err;
      }
    }
  }

  translateCache.set(cacheKey, payload);
  if (translateCache.size > 50) {
    const firstKey = translateCache.keys().next().value;
    translateCache.delete(firstKey);
  }

  chrome.storage.local.get({ history: [] }, (data) => {
    const list = Array.isArray(data.history) ? data.history : [];
    const filtered = list.filter((item) => item.original !== text);
    const next = [
      {
        original: text,
        detectedLang: payload.detectedLang,
        results: payload.results,
        pinyins: payload.pinyins,
        ts: Date.now()
      },
      ...filtered
    ].slice(0, 25);
    chrome.storage.local.set({ history: next });
  });

  return payload;
}

async function fetchTTS(text, lang) {
  const ttsLang = lang === "zh-CN" ? "zh-CN" : lang;
  const url =
    "https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob" +
    `&tl=${encodeURIComponent(ttsLang)}&q=${encodeURIComponent(text.slice(0, 200))}`;

  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`TTS HTTP ${res.status}`);
  }

  const buffer = await res.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  const base64 = btoa(binary);
  return `data:audio/mpeg;base64,${base64}`;
}

async function explainWithGemini(text, apiKey) {
  if (!apiKey) {
    throw new Error("Chưa nhập Gemini API Key (mở icon extension để cài đặt).");
  }

  const prompt =
    `Giải thích ngắn gọn bằng tiếng Việt cho người học Anh-Trung-Việt về câu/từ sau: "${text}".\n` +
    `Gồm 3 ý súc tích:\n1. Nghĩa tự nhiên & sắc thái\n2. Ngữ pháp / cấu trúc đáng chú ý\n3. Từ khóa hoặc cách dùng tương đương (nếu có).`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.4, maxOutputTokens: 450 }
    })
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error?.message || `Gemini HTTP ${res.status}`);
  }

  const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
  if (!reply) {
    throw new Error("Gemini không trả về nội dung.");
  }
  return reply;
}

async function ocrWithGemini(imageBase64, apiKey) {
  if (!apiKey) {
    throw new Error("Chưa nhập Gemini API Key (mở icon extension để dán key miễn phí).");
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            {
              text: "Extract ONLY the exact visible text from this image. Preserve line breaks naturally. Do not add any commentary or translation."
            },
            {
              inlineData: {
                mimeType: "image/png",
                data: imageBase64
              }
            }
          ]
        }
      ],
      generationConfig: { temperature: 0.1, maxOutputTokens: 600 }
    })
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error?.message || `Gemini OCR HTTP ${res.status}`);
  }

  const extracted = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
  if (!extracted) {
    throw new Error("Không nhận diện được chữ trong vùng ảnh này.");
  }
  return extracted;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.action === "translate") {
    const text = (message.text || "").trim();
    if (!text) {
      sendResponse({ ok: false, error: "Empty text" });
      return false;
    }

    smartTranslate(text)
      .then((res) => sendResponse(res))
      .catch((err) => {
        sendResponse({ ok: false, error: err?.message || "Translation failed" });
      });

    return true;
  }

  if (message?.action === "getIPA") {
    fetchEnglishIPA(message.text || "")
      .then((ipa) => sendResponse({ ok: true, ipa }))
      .catch(() => sendResponse({ ok: false, ipa: "" }));
    return true;
  }

  if (message?.action === "tts") {
    const text = (message.text || "").trim();
    const lang = message.lang || "en";
    if (!text) {
      sendResponse({ ok: false, error: "Empty text" });
      return false;
    }

    fetchTTS(text, lang)
      .then((dataUrl) => sendResponse({ ok: true, dataUrl }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || "TTS failed" }));

    return true;
  }

  if (message?.action === "aiExplain") {
    const text = (message.text || "").trim();
    if (!text) {
      sendResponse({ ok: false, error: "Empty text" });
      return false;
    }

    chrome.storage.sync.get({ geminiApiKey: "" }, (items) => {
      explainWithGemini(text, (items.geminiApiKey || "").trim())
        .then((explanation) => sendResponse({ ok: true, explanation }))
        .catch((err) => sendResponse({ ok: false, error: err?.message || "AI failed" }));
    });

    return true;
  }

  if (message?.action === "captureVisibleTab") {
    chrome.tabs.captureVisibleTab(null, { format: "png" }, (dataUrl) => {
      if (chrome.runtime.lastError || !dataUrl) {
        sendResponse({ ok: false, error: chrome.runtime.lastError?.message || "Capture failed" });
      } else {
        sendResponse({ ok: true, dataUrl });
      }
    });
    return true;
  }

  if (message?.action === "ocrTranslate") {
    const imageBase64 = message.imageBase64 || "";
    if (!imageBase64) {
      sendResponse({ ok: false, error: "Empty image" });
      return false;
    }

    chrome.storage.sync.get({ geminiApiKey: "" }, (items) => {
      ocrWithGemini(imageBase64, (items.geminiApiKey || "").trim())
        .then((extractedText) => smartTranslate(extractedText))
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({ ok: false, error: err?.message || "OCR failed" }));
    });

    return true;
  }

  return false;
});
