const DEFAULT_CONFIG = {
  baseUrl: "https://api.openai.com/v1",
  apiKey: "",
  model: "gpt-4o-mini",
  visionModel: "",
  temperature: 0.2
};

const state = {
  mode: "solve",
  imageDataUrl: "",
  currentResult: null,
  currentQuestion: "",
  history: [],
  quizFrameId: null,
  quizQuestions: [],
  quizAnswers: [],
  quizPage: { title: "", url: "" }
};

const elements = {
  tabs: [...document.querySelectorAll(".tab")],
  views: [...document.querySelectorAll(".view")],
  modeButtons: [...document.querySelectorAll(".mode-button")],
  openSettingsButton: document.querySelector("#openSettingsButton"),
  pageScanBadge: document.querySelector("#pageScanBadge"),
  pageScanSummary: document.querySelector("#pageScanSummary"),
  scanPageButton: document.querySelector("#scanPageButton"),
  autoAnswerButton: document.querySelector("#autoAnswerButton"),
  autoSubmitCheckbox: document.querySelector("#autoSubmitCheckbox"),
  autoAnswerStatus: document.querySelector("#autoAnswerStatus"),
  quizPreview: document.querySelector("#quizPreview"),
  quizPreviewSummary: document.querySelector("#quizPreviewSummary"),
  quizPreviewList: document.querySelector("#quizPreviewList"),
  questionInput: document.querySelector("#questionInput"),
  charCount: document.querySelector("#charCount"),
  selectionButton: document.querySelector("#selectionButton"),
  clearQuestionButton: document.querySelector("#clearQuestionButton"),
  imageInput: document.querySelector("#imageInput"),
  imagePreview: document.querySelector("#imagePreview"),
  previewImage: document.querySelector("#previewImage"),
  removeImageButton: document.querySelector("#removeImageButton"),
  askButton: document.querySelector("#askButton"),
  statusMessage: document.querySelector("#statusMessage"),
  answerCard: document.querySelector("#answerCard"),
  answerModel: document.querySelector("#answerModel"),
  answerTime: document.querySelector("#answerTime"),
  answerContent: document.querySelector("#answerContent"),
  copyAnswerButton: document.querySelector("#copyAnswerButton"),
  saveAnswerButton: document.querySelector("#saveAnswerButton"),
  connectionLabel: document.querySelector("#connectionLabel"),
  historyList: document.querySelector("#historyList"),
  emptyHistory: document.querySelector("#emptyHistory"),
  clearHistoryButton: document.querySelector("#clearHistoryButton"),
  settingsForm: document.querySelector("#settingsForm"),
  baseUrlInput: document.querySelector("#baseUrlInput"),
  apiKeyInput: document.querySelector("#apiKeyInput"),
  toggleKeyButton: document.querySelector("#toggleKeyButton"),
  modelInput: document.querySelector("#modelInput"),
  visionModelInput: document.querySelector("#visionModelInput"),
  temperatureInput: document.querySelector("#temperatureInput"),
  temperatureOutput: document.querySelector("#temperatureOutput"),
  saveSettingsButton: document.querySelector("#saveSettingsButton"),
  testApiButton: document.querySelector("#testApiButton"),
  settingsStatus: document.querySelector("#settingsStatus")
};

initialize();

async function initialize() {
  bindEvents();
  const [{ config = DEFAULT_CONFIG, history = [] }] = await Promise.all([
    chrome.storage.local.get(["config", "history"])
  ]);
  state.history = history;
  populateSettings(config);
  updateConnectionLabel(config);
  renderHistory();
  refreshQuizPageStatus();
}

function bindEvents() {
  elements.tabs.forEach((button) => {
    button.addEventListener("click", () => activateView(button.dataset.view));
  });

  elements.openSettingsButton.addEventListener("click", () => activateView("settingsView"));

  elements.modeButtons.forEach((button) => {
    button.addEventListener("click", () => {
      state.mode = button.dataset.mode;
      elements.modeButtons.forEach((item) => item.classList.toggle("active", item === button));
    });
  });

  elements.questionInput.addEventListener("input", () => {
    elements.charCount.textContent = `${elements.questionInput.value.length} 字`;
  });

  elements.selectionButton.addEventListener("click", captureSelectedText);
  elements.scanPageButton.addEventListener("click", () => scanQuizPage({ announce: true }));
  elements.autoAnswerButton.addEventListener("click", autoAnswerQuiz);
  elements.clearQuestionButton.addEventListener("click", clearQuestion);
  elements.imageInput.addEventListener("change", handleImage);
  elements.removeImageButton.addEventListener("click", clearImage);
  elements.askButton.addEventListener("click", askQuestion);
  elements.copyAnswerButton.addEventListener("click", copyCurrentAnswer);
  elements.saveAnswerButton.addEventListener("click", saveCurrentAnswer);
  elements.clearHistoryButton.addEventListener("click", clearHistory);
  elements.settingsForm.addEventListener("submit", saveSettings);
  elements.testApiButton.addEventListener("click", testAPI);
  elements.toggleKeyButton.addEventListener("click", toggleKeyVisibility);
  elements.temperatureInput.addEventListener("input", () => {
    elements.temperatureOutput.textContent = elements.temperatureInput.value;
  });
  window.addEventListener("focus", refreshQuizPageStatus);
  chrome.tabs.onActivated.addListener(refreshQuizPageStatus);
  chrome.tabs.onUpdated.addListener((_tabId, changeInfo) => {
    if (changeInfo.url || changeInfo.status === "complete") refreshQuizPageStatus();
  });
}

function activateView(viewId) {
  elements.views.forEach((view) => view.classList.toggle("active", view.id === viewId));
  elements.tabs.forEach((tab) => tab.classList.toggle("active", tab.dataset.view === viewId));
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function isSupportedPage(tab) {
  if (!tab?.url) return false;
  try {
    const url = new URL(tab.url);
    return ["http:", "https:"].includes(url.protocol);
  } catch {
    return false;
  }
}

async function refreshQuizPageStatus() {
  const tab = await getActiveTab();
  if (!isSupportedPage(tab)) {
    state.quizFrameId = null;
    state.quizQuestions = [];
    state.quizAnswers = [];
    state.quizPage = { title: "", url: "" };
    renderQuizPreview();
    elements.pageScanBadge.textContent = "未检测";
    elements.pageScanBadge.classList.remove("ready");
    elements.pageScanSummary.textContent = "请切换到包含答题控件的网页。";
    return;
  }

  await scanQuizPage({ announce: false });
}

async function scanQuizPage({ announce = false } = {}) {
  const tab = await getActiveTab();
  if (!isSupportedPage(tab) || !tab.id) {
    state.quizFrameId = null;
    state.quizQuestions = [];
    state.quizAnswers = [];
    state.quizPage = { title: "", url: "" };
    renderQuizPreview();
    elements.pageScanBadge.textContent = "未检测";
    elements.pageScanBadge.classList.remove("ready");
    elements.pageScanSummary.textContent = "请切换到包含答题控件的网页。";
    if (announce) showStatus(elements.autoAnswerStatus, "当前标签页不是普通网页。", true);
    return [];
  }

  elements.scanPageButton.disabled = true;
  if (announce) showStatus(elements.autoAnswerStatus, "正在扫描题目…", false);

  try {
    const injections = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: quizPageAutomation,
      args: [{ action: "scan" }]
    });
    const matches = injections
      .map((entry) => ({
        frameId: entry.frameId ?? 0,
        questions: Array.isArray(entry.result?.questions) ? entry.result.questions : []
      }))
      .filter((entry) => entry.questions.length > 0)
      .sort((left, right) => right.questions.length - left.questions.length);

    const match = matches[0];
    state.quizFrameId = match?.frameId ?? null;
    state.quizQuestions = match?.questions || [];
    state.quizAnswers = [];
    state.quizPage = {
      title: tab.title || "",
      url: tab.url || ""
    };
    renderQuizPreview();

    const count = state.quizQuestions.length;
    elements.pageScanBadge.textContent = count ? `${count} 题` : "0 题";
    elements.pageScanBadge.classList.toggle("ready", count > 0);
    elements.pageScanSummary.textContent = count
      ? `已读取 ${count} 题，可开始自动答题。`
      : "页面中没有找到可作答题目。";
    if (announce) {
      showStatus(elements.autoAnswerStatus, count ? `扫描完成：共 ${count} 题。` : "页面中没有找到可作答题目。", !count);
    }
    return state.quizQuestions;
  } catch (error) {
    state.quizFrameId = null;
    state.quizQuestions = [];
    state.quizAnswers = [];
    state.quizPage = { title: "", url: "" };
    renderQuizPreview();
    elements.pageScanBadge.textContent = "扫描失败";
    elements.pageScanBadge.classList.remove("ready");
    elements.pageScanSummary.textContent = "请刷新答题页后重试。";
    if (announce) showStatus(elements.autoAnswerStatus, error.message || "扫描题目失败。", true);
    return [];
  } finally {
    elements.scanPageButton.disabled = false;
  }
}

async function autoAnswerQuiz() {
  const tab = await getActiveTab();
  if (!isSupportedPage(tab) || !tab.id) {
    showStatus(elements.autoAnswerStatus, "请先打开包含答题控件的网页。", true);
    return;
  }

  const questions = state.quizQuestions.length
    ? state.quizQuestions
    : await scanQuizPage({ announce: false });
  if (!questions.length) {
    showStatus(elements.autoAnswerStatus, "页面中没有找到可作答题目。", true);
    return;
  }

  setAutoAnswerBusy(true);
  showStatus(elements.autoAnswerStatus, `正在请求模型答案，共 ${questions.length} 题…`, false);

  try {
    const answers = (await requestQuizAnswers(questions)).map((answer, index) => ({
      ...answer,
      id: String(answer.id || questions[index]?.id || `q${index + 1}`)
    }));
    if (!answers.length) throw new Error("模型没有返回答案。");
    state.quizAnswers = answers;
    renderQuizPreview();

    showStatus(elements.autoAnswerStatus, `已收到 ${answers.length} 个答案，正在填写页面…`, false);
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [state.quizFrameId ?? 0] },
      func: quizPageAutomation,
      args: [{ action: "fill", answers }]
    });
    const result = injection?.result || { filled: 0, missed: questions.length };
    applyQuizFillStatus(result);
    const missing = Math.max(0, questions.length - result.filled);
    const partialCount = Array.isArray(result.partial) ? result.partial.length : 0;
    showStatus(
      elements.autoAnswerStatus,
      `已填写 ${result.filled}/${questions.length} 题${partialCount ? `，${partialCount} 题仅选择了部分答案` : ""}${missing ? `，${missing} 题需要手动确认` : ""}。`,
      missing > 0 || partialCount > 0
    );

    if (elements.autoSubmitCheckbox.checked && result.filled > 0) {
      showStatus(elements.autoAnswerStatus, "答案已填写，正在触发交卷…", false);
      await submitQuizPage(tab.id, state.quizFrameId ?? 0);
      showStatus(elements.autoAnswerStatus, "已触发页面交卷流程。", false);
    }
  } catch (error) {
    showStatus(elements.autoAnswerStatus, error.message || "自动答题失败。", true);
  } finally {
    setAutoAnswerBusy(false);
  }
}

async function requestQuizAnswers(questions) {
  const batchSize = 10;
  const batches = [];
  for (let index = 0; index < questions.length; index += batchSize) {
    batches.push(questions.slice(index, index + batchSize));
  }

  const responses = await Promise.all(batches.map(async (batch, index) => {
    const response = await chrome.runtime.sendMessage({
      type: "ANSWER_BATCH",
      payload: { questions: batch, page: state.quizPage }
    });
    if (!response?.ok) {
      throw new Error(`第 ${index + 1} 批请求失败：${response?.error || "接口请求失败"}`);
    }
    return response.result.answers || [];
  }));

  return responses.flat();
}

function setAutoAnswerBusy(busy) {
  elements.autoAnswerButton.disabled = busy;
  elements.scanPageButton.disabled = busy;
  elements.autoAnswerButton.firstElementChild.textContent = busy ? "正在答题…" : "自动答题";
}

function renderQuizPreview() {
  const questions = state.quizQuestions;
  elements.quizPreview.classList.toggle("hidden", questions.length === 0);
  elements.quizPreviewList.replaceChildren();
  if (!questions.length) {
    elements.quizPreviewSummary.textContent = "";
    return;
  }

  const answered = state.quizAnswers.length;
  elements.quizPreviewSummary.textContent = answered
    ? `${questions.length} 道题 · ${answered} 个答案`
    : `${questions.length} 道题 · 等待答案`;

  const answerMap = new Map(state.quizAnswers.map((answer) => [String(answer.id), answer]));
  questions.forEach((question, index) => {
    const answer = answerMap.get(String(question.id)) || state.quizAnswers[index];
    const choice = answer?.choice ?? answer?.answer;
    const choiceParts = Array.isArray(choice) ? choice.map((item) => String(item)) : [String(choice ?? "")];
    const selectedKeys = new Set(normalizePreviewKeys(choice));
    const card = document.createElement("article");
    card.className = "quiz-preview-card";

    const meta = document.createElement("div");
    meta.className = "quiz-preview-meta";
    const number = document.createElement("span");
    number.textContent = `第 ${index + 1} 题`;
    const type = document.createElement("span");
    type.className = "quiz-preview-type";
    type.textContent = quizTypeLabel(question.type);
    meta.append(number, type);

    const stem = document.createElement("p");
    stem.className = "quiz-preview-stem";
    stem.textContent = question.stem || "未读取到题干";
    card.append(meta, stem);

    if (question.options?.length) {
      const list = document.createElement("ul");
      list.className = "quiz-option-list";
      question.options.forEach((option) => {
        const item = document.createElement("li");
        const key = String(option.key || "").toUpperCase();
        const optionText = String(option.text || "");
        const chosen = selectedKeys.has(key) || choiceParts.some((part) => {
          const value = part.trim().toLowerCase();
          const optionValue = optionText.toLowerCase();
          if (/^(true|t|正确|对|是)$/.test(value)) return /^(true|t|正确|对|是)$/i.test(optionValue) || /^(true|t|正确|对|是)$/i.test(key);
          if (/^(false|f|错误|错|否)$/.test(value)) return /^(false|f|错误|错|否)$/i.test(optionValue) || /^(false|f|错误|错|否)$/i.test(key);
          return value.length > 2 && (value === optionValue || value.includes(optionValue));
        });
        item.className = `quiz-option${chosen ? " selected" : ""}`;
        item.textContent = `${option.key ? `${option.key}. ` : ""}${optionText}`;
        list.append(item);
      });
      card.append(list);
    }

    const answerBox = document.createElement("div");
    answerBox.className = `quiz-answer-box${answer ? "" : " pending"}`;
    const answerLine = document.createElement("div");
    answerLine.className = "quiz-answer-line";
    const answerText = document.createElement("span");
    answerText.className = "quiz-answer-choice";
    answerText.textContent = answer ? `答案：${formatQuizChoice(choice)}` : "等待生成答案";
    answerLine.append(answerText);
    if (answer?.fillStatus) {
      const fillState = document.createElement("span");
      fillState.className = `quiz-fill-state ${answer.fillStatus}`;
      fillState.textContent = { filled: "已填入", partial: "部分填入", missed: "未填入" }[answer.fillStatus];
      answerLine.append(fillState);
    }
    answerBox.append(answerLine);

    if (answer?.reason) {
      const reason = document.createElement("div");
      reason.textContent = `依据：${answer.reason}`;
      answerBox.append(reason);
    }
    if (Number.isFinite(Number(answer?.confidence))) {
      const confidence = document.createElement("div");
      confidence.textContent = `置信度：${Math.round(Number(answer.confidence) * 100)}%`;
      answerBox.append(confidence);
    }
    card.append(answerBox);
    elements.quizPreviewList.append(card);
  });
}

function applyQuizFillStatus(result) {
  const filled = new Set((result.filledIds || []).map(String));
  const partial = new Set((result.partial || []).map(String));
  const missed = new Set((result.missedIds || []).map(String));
  state.quizAnswers = state.quizAnswers.map((answer) => ({
    ...answer,
    fillStatus: partial.has(String(answer.id)) ? "partial" : filled.has(String(answer.id)) ? "filled" : missed.has(String(answer.id)) ? "missed" : answer.fillStatus || "missed"
  }));
  renderQuizPreview();
}

function normalizePreviewKeys(value) {
  if (Array.isArray(value)) return [...new Set(value.flatMap(normalizePreviewKeys))];
  const text = String(value ?? "").toUpperCase();
  if (/^(TRUE|T|正确|对|是)$/.test(text)) return ["TRUE"];
  if (/^(FALSE|F|错误|错|否)$/.test(text)) return ["FALSE"];
  return [...new Set(text.match(/[A-Z]/g) || [])];
}

function formatQuizChoice(value) {
  if (Array.isArray(value)) return value.map((item) => String(item)).join("、");
  if (value == null || value === "") return "未返回";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function quizTypeLabel(type) {
  return { single: "单选", multiple: "多选", judge: "判断", text: "文本题" }[type] || "题目";
}

async function submitQuizPage(tabId, frameId) {
  await chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    func: clickQuizSubmitButton
  });
  await new Promise((resolve) => setTimeout(resolve, 500));
  await chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    func: confirmQuizSubmitDialog
  });
}

function quizPageAutomation(payload) {
  const action = payload?.action || "scan";
  const normalize = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
  const questionSelectors = [
    ".exam-main--content .subject-item",
    "[data-question-id]",
    ".ques-box",
    ".question-item",
    ".question-card",
    ".question-block",
    ".quiz-question",
    ".exam-question",
    ".subject-item",
    ".problem-item",
    ".question"
  ];
  const controlSelector = [
    "input[type='radio']",
    "input[type='checkbox']",
    "select",
    "textarea",
    "input[type='text']",
    "input:not([type])",
    "input[type='number']",
    "[contenteditable]:not([contenteditable='false'])",
    "[role='radio']",
    "[role='checkbox']"
  ].join(",");
  const optionSelector = [
    "input[type='radio']",
    "input[type='checkbox']",
    "[role='radio']",
    "[role='checkbox']"
  ].join(",");
  const textFieldSelector = [
    "textarea",
    "input[type='text']",
    "input:not([type])",
    "input[type='number']",
    "[contenteditable]:not([contenteditable='false'])"
  ].join(",");

  const isVisible = (element) => {
    const style = getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && element.getClientRects().length > 0;
  };
  const isExcluded = (element) => Boolean(element.closest("header, nav, footer, [role='navigation'], [role='banner'], [role='contentinfo']"));
  const rootControls = (root) => [...root.querySelectorAll(controlSelector)];
  const hasUsefulShape = (root) => {
    const controls = rootControls(root);
    const text = normalize(root.innerText);
    return controls.length > 0 && controls.length <= 80 && text.length >= 8 && text.length <= 12_000;
  };

  const roots = [];
  questionSelectors.forEach((selector) => {
    document.querySelectorAll(selector).forEach((root) => {
      if (!isExcluded(root) && isVisible(root) && hasUsefulShape(root) && !roots.includes(root)) roots.push(root);
    });
  });

  const coveredByRoot = (control) => roots.some((root) => root.contains(control));
  const inferRoot = (control) => {
    const optionGroup = control.closest("[role='radiogroup'], [role='group'], fieldset, .el-radio-group, .el-checkbox-group");
    let node = optionGroup?.parentElement || control.parentElement;
    let best = null;
    let bestScore = 0;
    for (let depth = 1; node && node !== document.body && depth <= 10; depth += 1, node = node.parentElement) {
      if (isExcluded(node) || !isVisible(node)) continue;
      const controls = rootControls(node);
      const text = normalize(node.innerText);
      if (!controls.length || controls.length > 50 || text.length < 8 || text.length > 8_000) continue;
      const marker = `${node.id} ${String(node.className || "")}`.toLowerCase();
      let score = Math.max(1, 12 - depth);
      if (/(question|quiz|exam|subject|problem|exercise|ques)/.test(marker)) score += 24;
      if (node.matches("[role='radiogroup'], [role='group'], fieldset, .el-radio-group, .el-checkbox-group")) score += 16;
      if (node.querySelector("h1, h2, h3, h4, h5, h6, .title, .stem, .prompt, [class*='stem'], [class*='question-title']")) score += 10;
      if (controls.length <= 30) score += 4;
      score += Math.min(controls.length, 10);
      if (score > bestScore) {
        bestScore = score;
        best = node;
      }
    }
    return best;
  };

  [...document.querySelectorAll(controlSelector)].forEach((control) => {
    if (coveredByRoot(control) || isExcluded(control)) return;
    const root = inferRoot(control);
    if (root && !roots.includes(root)) roots.push(root);
  });

  const documentOrder = new Map([...document.querySelectorAll("*")].map((element, index) => [element, index]));
  const orderedRoots = roots
    .filter((root) => !roots.some((other) => other !== root && root.contains(other) && hasUsefulShape(other)))
    .sort((left, right) => (documentOrder.get(left) ?? 0) - (documentOrder.get(right) ?? 0));

  const selectStemNode = (root) => {
    const preferred = root.querySelectorAll([
      ".ques-title",
      ".question-stem",
      ".stem",
      ".subject-title",
      ".problem-title",
      ".prompt",
      "[class*='question-title']",
      "[class*='stem']",
      "legend"
    ].join(","));
    for (const node of preferred) {
      const text = normalize(node.innerText || node.textContent);
      if (text.length >= 2 && !node.querySelector(optionSelector)) return text;
    }
    for (const node of root.querySelectorAll("h1, h2, h3, h4, h5, h6, p")) {
      const text = normalize(node.innerText || node.textContent);
      if (text.length >= 2 && !node.querySelector(optionSelector)) return text;
    }
    const clone = root.cloneNode(true);
    clone.querySelectorAll(`${optionSelector}, button, [class*='option'], [class*='answer-card']`).forEach((node) => node.remove());
    return normalize(clone.innerText || clone.textContent).slice(0, 3_000);
  };

  const cleanOptionText = (value, key) => {
    let text = normalize(value);
    const normalizedKey = normalize(key);
    if (normalizedKey && text.toUpperCase().startsWith(normalizedKey.toUpperCase())) {
      text = text.slice(normalizedKey.length);
    }
    return text.replace(/^[\s:：.、)\-]+/, "").trim();
  };

  const collectOptions = (root) => {
    const options = [];
    const nativeInputs = [...root.querySelectorAll("input[type='radio'], input[type='checkbox']")];
    nativeInputs.forEach((input, index) => {
      const wrapper = input.closest("label, [role='radio'], [role='checkbox']") || input.parentElement || input;
      const key = normalize(input.value || wrapper.getAttribute("data-value") || wrapper.getAttribute("data-option") || String.fromCharCode(65 + index));
      const rawText = wrapper.innerText || input.getAttribute("aria-label") || input.getAttribute("title") || "";
      options.push({ key, text: cleanOptionText(rawText, key), input, wrapper, isCustom: false });
    });

    root.querySelectorAll("[role='radio'], [role='checkbox']").forEach((wrapper, index) => {
      if (wrapper.matches("input") || wrapper.querySelector("input[type='radio'], input[type='checkbox']")) return;
      const key = normalize(wrapper.getAttribute("data-value") || wrapper.getAttribute("data-option") || wrapper.getAttribute("aria-valuetext") || String.fromCharCode(65 + index));
      const rawText = wrapper.innerText || wrapper.getAttribute("aria-label") || wrapper.getAttribute("title") || "";
      options.push({ key, text: cleanOptionText(rawText, key), input: null, wrapper, isCustom: true });
    });

    const select = root.querySelector("select");
    if (select) {
      [...select.options].forEach((option, index) => {
        const key = normalize(option.value || String.fromCharCode(65 + index));
        options.push({ key, text: cleanOptionText(option.textContent, key), input: null, wrapper: option, isCustom: false, isSelect: true });
      });
    }

    const unique = new Map();
    options.forEach((option) => unique.set(`${option.key}\n${option.text}`, option));
    return [...unique.values()];
  };

  const analyzeRoot = (root, index) => {
    const typeText = normalize(root.querySelector(".item-type, [class*='question-type'], [class*='type-label']")?.innerText || root.innerText.slice(0, 160));
    const options = collectOptions(root);
    const textField = root.querySelector(textFieldSelector);
    let type = "single";
    if (options.some((option) => option.input?.type === "checkbox" || option.wrapper?.getAttribute("role") === "checkbox")) type = "multiple";
    else if (/多选|multiple[- ]choice|select all/i.test(typeText)) type = "multiple";
    else if (/判断|true\s*\/\s*false|true or false/i.test(typeText)) type = "judge";
    else if (textField || /填空|简答|问答|short answer|essay/i.test(typeText)) type = "text";
    return {
      id: root.dataset.questionId || root.id || `q${index + 1}`,
      type,
      stem: selectStemNode(root),
      options: options.map(({ key, text }) => ({ key, text }))
    };
  };

  if (action === "scan") {
    return {
      page: { title: document.title, url: location.href },
      questions: orderedRoots.map(analyzeRoot)
    };
  }

  const answers = Array.isArray(payload?.answers) ? payload.answers : [];
  const answerMap = new Map(answers.map((answer) => [String(answer.id), answer]));
  let filled = 0;
  let firstFilled = null;
  const partial = [];
  const filledIds = [];
  const missedIds = [];

  const normalizedKeys = (value) => {
    if (Array.isArray(value)) return [...new Set(value.flatMap(normalizedKeys))];
    const text = normalize(value).toUpperCase();
    if (/^(TRUE|T|正确|对|是)$/.test(text)) return ["TRUE"];
    if (/^(FALSE|F|错误|错|否)$/.test(text)) return ["FALSE"];
    return [...new Set(text.match(/[A-Z]/g) || [])];
  };

  const setNativeValue = (field, value) => {
    if (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) {
      const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(field, String(value));
    } else {
      field.textContent = String(value);
    }
    field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: String(value) }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
  };

  orderedRoots.forEach((root, index) => {
    const question = analyzeRoot(root, index);
    const answer = answerMap.get(String(question.id)) || answers[index];
    if (!answer) {
      missedIds.push(question.id);
      return;
    }
    const choice = answer.choice ?? answer.answer;

    if (question.type === "text") {
      const fields = [...root.querySelectorAll(textFieldSelector)];
      if (!fields.length || choice == null) {
        missedIds.push(question.id);
        return;
      }
      fields.forEach((field) => setNativeValue(field, choice));
      filled += 1;
      filledIds.push(question.id);
      firstFilled ||= fields[0];
      return;
    }

    const options = collectOptions(root);
    if (!options.length) {
      missedIds.push(question.id);
      return;
    }
    const wantedKeys = normalizedKeys(choice);
    const choiceText = normalize(choice).toLowerCase();
    const selected = options.filter((option) => {
      const optionKey = option.key.toUpperCase();
      if (wantedKeys.includes(optionKey)) return true;
      if (wantedKeys.includes("TRUE") && /^(TRUE|T|YES|1|正确|对|是)$/.test(optionKey)) return true;
      if (wantedKeys.includes("FALSE") && /^(FALSE|F|NO|0|错误|错|否)$/.test(optionKey)) return true;
      const optionText = option.text.toLowerCase();
      if (wantedKeys.includes("TRUE") && (/^(TRUE|T|YES|1|正确|对|是)$/.test(optionKey) || /^(TRUE|T|YES|1|正确|对|是)$/.test(optionText))) return true;
      if (wantedKeys.includes("FALSE") && (/^(FALSE|F|NO|0|错误|错|否)$/.test(optionKey) || /^(FALSE|F|NO|0|错误|错|否)$/.test(optionText))) return true;
      return choiceText.length > 2 && (choiceText === optionText || choiceText.includes(optionText));
    });
    if (!selected.length) {
      missedIds.push(question.id);
      return;
    }
    const selectedSet = new Set(selected);

    const select = root.querySelector("select");
    if (select) {
      const option = selected[0];
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
      setter?.call(select, option.key);
      select.dispatchEvent(new Event("input", { bubbles: true }));
      select.dispatchEvent(new Event("change", { bubbles: true }));
      filled += 1;
      filledIds.push(question.id);
      firstFilled ||= select;
      return;
    }

    let applied = 0;
    options.forEach((option) => {
      const shouldSelect = selectedSet.has(option);
      if (question.type !== "multiple" && !shouldSelect) return;
      if (option.isCustom) {
        const checked = option.wrapper.getAttribute("aria-checked") === "true" || option.wrapper.classList.contains("checked") || option.wrapper.classList.contains("selected");
        if (checked !== shouldSelect) option.wrapper.click();
        if (shouldSelect) applied += 1;
        return;
      }
      if (option.input.checked === shouldSelect) {
        if (shouldSelect) applied += 1;
        return;
      }
      const target = option.wrapper || option.input;
      target.click();
      if (option.input.checked !== shouldSelect) option.input.checked = shouldSelect;
      option.input.dispatchEvent(new Event("input", { bubbles: true }));
      option.input.dispatchEvent(new Event("change", { bubbles: true }));
      if (shouldSelect && option.input.checked) applied += 1;
    });

    filled += 1;
    filledIds.push(question.id);
    if (applied < selected.length) partial.push(question.id);
    firstFilled ||= selected[0].wrapper || selected[0].input;
  });

  firstFilled?.scrollIntoView({ behavior: "smooth", block: "center" });
  return {
    filled,
    missed: Math.max(0, orderedRoots.length - filled),
    partial,
    filledIds,
    missedIds
  };
}

function clickQuizSubmitButton() {
  const buttons = [...document.querySelectorAll("button.tosubmit, button")];
  const submitButton = buttons.find((button) => {
    const text = button.innerText.replace(/\s+/g, " ").trim();
    const excluded = /登录|取消|返回|上一页|下一页|存储|保存|查看|取消交卷/i.test(text);
    return /^(交卷|提交作业|提交答案|提交|Submit assignment|Submit answers|Submit)$/i.test(text) && !excluded && button.getClientRects().length > 0 && !button.disabled;
  });
  submitButton?.click();
  return Boolean(submitButton);
}

function confirmQuizSubmitDialog() {
  const dialogs = [...document.querySelectorAll(".el-dialog__wrapper, [role='dialog']")]
    .filter((dialog) => dialog.getClientRects().length > 0 && !dialog.classList.contains("pswp"));
  for (const dialog of dialogs) {
    const confirmButton = [...dialog.querySelectorAll("button")].find((button) => {
      const text = button.innerText.replace(/\s+/g, " ").trim();
      return /^(确定|确认|确认交卷|提交|Submit)$/i.test(text) && !button.disabled;
    });
    if (confirmButton) {
      confirmButton.click();
      return true;
    }
  }
  return false;
}

async function captureSelectedText() {
  try {
    const tab = await getActiveTab();
    if (!tab?.id) throw new Error("找不到当前标签页。");
    const [{ result = "" } = {}] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => window.getSelection()?.toString().trim() || ""
    });
    const text = String(result || "").trim();
    if (!text) {
      showStatus(elements.statusMessage, "页面上还没有选中文字。", true);
      return;
    }
    elements.questionInput.value = text;
    elements.questionInput.dispatchEvent(new Event("input"));
    elements.questionInput.focus();
    hideStatus(elements.statusMessage);
  } catch (error) {
    showStatus(elements.statusMessage, error.message || "读取选中文字失败。", true);
  }
}

function clearQuestion() {
  elements.questionInput.value = "";
  elements.questionInput.dispatchEvent(new Event("input"));
  clearImage();
  hideStatus(elements.statusMessage);
  elements.answerCard.classList.add("hidden");
  state.currentResult = null;
  state.currentQuestion = "";
}

function handleImage(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  if (file.size > 8 * 1024 * 1024) {
    showStatus(elements.statusMessage, "图片大小请控制在 8 MB 以内。", true);
    clearImage();
    return;
  }

  const reader = new FileReader();
  reader.onload = () => {
    state.imageDataUrl = String(reader.result || "");
    elements.previewImage.src = state.imageDataUrl;
    elements.imagePreview.classList.remove("hidden");
  };
  reader.readAsDataURL(file);
}

function clearImage() {
  state.imageDataUrl = "";
  elements.imageInput.value = "";
  elements.previewImage.removeAttribute("src");
  elements.imagePreview.classList.add("hidden");
}

async function askQuestion() {
  const question = elements.questionInput.value.trim();
  if (!question && !state.imageDataUrl) {
    showStatus(elements.statusMessage, "请粘贴题目文字，或上传一张题目图片。", true);
    return;
  }
  setBusy(true);
  showStatus(elements.statusMessage, "正在请求模型并整理解析……", false);
  elements.answerCard.classList.add("hidden");

  try {
    const response = await chrome.runtime.sendMessage({
      type: "ASK_AI",
      payload: {
        mode: state.mode,
        question,
        imageDataUrl: state.imageDataUrl
      }
    });
    if (!response?.ok) throw new Error(response?.error || "接口请求失败。");
    state.currentQuestion = question || "图片题目";
    state.currentResult = response.result;
    renderAnswer(response.result);
    hideStatus(elements.statusMessage);
  } catch (error) {
    showStatus(elements.statusMessage, error.message || "生成解析失败。", true);
  } finally {
    setBusy(false);
  }
}

function setBusy(busy) {
  elements.askButton.disabled = busy;
  elements.askButton.firstElementChild.textContent = busy ? "正在分析……" : "生成解析";
}

function renderAnswer(result) {
  elements.answerModel.textContent = result.model || "AI";
  elements.answerTime.textContent = formatElapsed(result.elapsedMs);
  renderSafeMarkdown(elements.answerContent, result.answer || "模型没有返回文本内容。");
  elements.answerCard.classList.remove("hidden");
}

function renderSafeMarkdown(container, text) {
  container.replaceChildren();
  const blocks = String(text).split(/\n{2,}/);
  blocks.forEach((block) => {
    const trimmed = block.trim();
    if (!trimmed) return;
    if (trimmed.startsWith("```") && trimmed.endsWith("```")) {
      const pre = document.createElement("pre");
      const code = document.createElement("code");
      code.textContent = trimmed.replace(/^```[^\n]*\n?/, "").replace(/```$/, "");
      pre.append(code);
      container.append(pre);
      return;
    }

    const paragraph = document.createElement("p");
    const lines = trimmed.split("\n");
    lines.forEach((line, index) => {
      if (index) paragraph.append(document.createElement("br"));
      appendInlineText(paragraph, line);
    });
    container.append(paragraph);
  });
}

function appendInlineText(parent, line) {
  const tokenMatch = line.match(/^【([^】]+)】\s*(.*)$/);
  if (tokenMatch) {
    const token = document.createElement("span");
    token.className = "section-token";
    token.textContent = tokenMatch[1];
    parent.append(token, document.createElement("br"));
    line = tokenMatch[2];
  }

  const parts = line.split(/(\*\*[^*]+\*\*)/g);
  parts.forEach((part) => {
    if (/^\*\*[^*]+\*\*$/.test(part)) {
      const strong = document.createElement("strong");
      strong.textContent = part.slice(2, -2);
      parent.append(strong);
    } else {
      parent.append(document.createTextNode(part));
    }
  });
}

async function copyCurrentAnswer() {
  if (!state.currentResult?.answer) return;
  await navigator.clipboard.writeText(state.currentResult.answer);
  showStatus(elements.statusMessage, "解析已复制到剪贴板。", false);
}

async function saveCurrentAnswer() {
  if (!state.currentResult?.answer || !state.currentQuestion) return;
  const alreadySaved = state.history.some((item) => item.question === state.currentQuestion && item.answer === state.currentResult.answer);
  if (alreadySaved) {
    showStatus(elements.statusMessage, "这条记录已经保存在错题本。", false);
    return;
  }

  state.history.unshift({
    id: crypto.randomUUID(),
    question: state.currentQuestion,
    answer: state.currentResult.answer,
    model: state.currentResult.model || "AI",
    createdAt: new Date().toISOString()
  });
  state.history = state.history.slice(0, 100);
  await chrome.storage.local.set({ history: state.history });
  renderHistory();
  showStatus(elements.statusMessage, "已存入错题记录。", false);
}

function renderHistory() {
  elements.historyList.replaceChildren();
  elements.emptyHistory.classList.toggle("hidden", state.history.length > 0);

  state.history.forEach((item) => {
    const card = document.createElement("article");
    card.className = "history-card";

    const header = document.createElement("header");
    const date = document.createElement("span");
    date.textContent = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(item.createdAt));
    const model = document.createElement("span");
    model.textContent = item.model;
    header.append(date, model);

    const title = document.createElement("h3");
    title.textContent = item.question;
    const preview = document.createElement("p");
    preview.textContent = item.answer;

    const actions = document.createElement("div");
    actions.className = "history-actions";
    const loadButton = document.createElement("button");
    loadButton.className = "small-button";
    loadButton.type = "button";
    loadButton.textContent = "查看";
    loadButton.addEventListener("click", () => loadHistoryItem(item));
    const deleteButton = document.createElement("button");
    deleteButton.className = "small-button";
    deleteButton.type = "button";
    deleteButton.textContent = "删除";
    deleteButton.addEventListener("click", () => deleteHistoryItem(item.id));
    actions.append(loadButton, deleteButton);

    card.append(header, title, preview, actions);
    elements.historyList.append(card);
  });
}

function loadHistoryItem(item) {
  state.currentQuestion = item.question;
  state.currentResult = { answer: item.answer, model: item.model, elapsedMs: 0 };
  elements.questionInput.value = item.question === "图片题目" ? "" : item.question;
  elements.questionInput.dispatchEvent(new Event("input"));
  renderAnswer(state.currentResult);
  activateView("askView");
}

async function deleteHistoryItem(id) {
  state.history = state.history.filter((item) => item.id !== id);
  await chrome.storage.local.set({ history: state.history });
  renderHistory();
}

async function clearHistory() {
  if (!state.history.length) return;
  state.history = [];
  await chrome.storage.local.set({ history: [] });
  renderHistory();
}

async function saveSettings(event) {
  event.preventDefault();
  const config = readSettingsForm();
  if (!config.baseUrl || !config.model) {
    showStatus(elements.settingsStatus, "请填写接口地址和文本模型。", true);
    return;
  }

  try {
    await requestOriginPermission(config.baseUrl);
    await chrome.storage.local.set({ config });
    updateConnectionLabel(config);
    showStatus(elements.settingsStatus, "配置已保存。", false);
  } catch (error) {
    showStatus(elements.settingsStatus, error.message || "配置保存失败。", true);
  }
}

async function testAPI() {
  const config = readSettingsForm();
  elements.testApiButton.disabled = true;
  showStatus(elements.settingsStatus, "正在测试接口连接……", false);
  try {
    await requestOriginPermission(config.baseUrl);
    await chrome.storage.local.set({ config });
    const response = await chrome.runtime.sendMessage({ type: "TEST_API" });
    if (!response?.ok) throw new Error(response?.error || "测试失败。");
    updateConnectionLabel(config);
    showStatus(elements.settingsStatus, `连接成功：${response.result || "模型已响应"}`, false);
  } catch (error) {
    showStatus(elements.settingsStatus, error.message || "接口测试失败。", true);
  } finally {
    elements.testApiButton.disabled = false;
  }
}

async function requestOriginPermission(baseUrl) {
  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error("接口地址格式不正确。");
  }
  if (!["https:", "http:"].includes(url.protocol)) {
    throw new Error("接口地址需要使用 http 或 https。");
  }
  const origin = `${url.origin}/*`;
  const granted = await chrome.permissions.contains({ origins: [origin] });
  if (granted) return;
  const accepted = await chrome.permissions.request({ origins: [origin] });
  if (!accepted) throw new Error("需要授予该接口域名的网络访问权限。");
}

function readSettingsForm() {
  return {
    baseUrl: elements.baseUrlInput.value.trim(),
    apiKey: elements.apiKeyInput.value.trim(),
    model: elements.modelInput.value.trim(),
    visionModel: elements.visionModelInput.value.trim(),
    temperature: Number(elements.temperatureInput.value)
  };
}

function populateSettings(config) {
  elements.baseUrlInput.value = config.baseUrl || DEFAULT_CONFIG.baseUrl;
  elements.apiKeyInput.value = config.apiKey || "";
  elements.modelInput.value = config.model || DEFAULT_CONFIG.model;
  elements.visionModelInput.value = config.visionModel || "";
  elements.temperatureInput.value = String(config.temperature ?? DEFAULT_CONFIG.temperature);
  elements.temperatureOutput.textContent = elements.temperatureInput.value;
}

function updateConnectionLabel(config) {
  elements.connectionLabel.textContent = config.apiKey && config.model ? `已配置 · ${config.model}` : "等待配置模型";
}

function toggleKeyVisibility() {
  const visible = elements.apiKeyInput.type === "text";
  elements.apiKeyInput.type = visible ? "password" : "text";
  elements.toggleKeyButton.textContent = visible ? "显示" : "隐藏";
}

function showStatus(element, message, error) {
  element.textContent = message;
  element.classList.remove("hidden");
  element.classList.toggle("error", error);
}

function hideStatus(element) {
  element.classList.add("hidden");
  element.textContent = "";
}

function formatElapsed(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return "历史记录";
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} 秒`;
}
