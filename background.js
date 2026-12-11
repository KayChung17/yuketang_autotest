const DEFAULT_CONFIG = {
  baseUrl: "https://api.openai.com/v1",
  apiKey: "",
  model: "gpt-4o-mini",
  visionModel: "",
  temperature: 0.2
};

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "ASK_AI") {
    askAI(message.payload)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type === "TEST_API") {
    testAPI()
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type === "ANSWER_BATCH") {
    answerBatch(message.payload)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
});

async function testAPI() {
  const { config = DEFAULT_CONFIG } = await chrome.storage.local.get("config");
  if (!config.apiKey || !config.baseUrl || !config.model) {
    throw new Error("请先填写接口地址、API Key 和模型名称。");
  }

  const text = await requestChat({
    config,
    useVisionModel: false,
    messages: [
      {
        role: "user",
        content: "这是一次接口连通性测试。请只回复：连接成功"
      }
    ]
  });

  return text.slice(0, 200);
}

async function askAI(payload) {
  const { config = DEFAULT_CONFIG } = await chrome.storage.local.get("config");
  if (!config.apiKey || !config.baseUrl || !config.model) {
    throw new Error("请先在设置中完成接口配置。");
  }

  const mode = payload?.mode || "solve";
  const question = String(payload?.question || "").trim();
  const imageDataUrl = payload?.imageDataUrl || "";
  if (!question && !imageDataUrl) {
    throw new Error("请粘贴题目文字，或上传一张题目图片。");
  }

  const modeInstruction = {
    solve: "请完整分析题目，给出参考答案，并解释关键推理步骤。",
    concept: "请讲解题目涉及的概念、公式和方法，并列出一种容易混淆的理解。",
    review: "请检查用户当前答案是否正确，指出依据、错误位置和改正方向。"
  }[mode] || "请完整分析题目并解释关键推理步骤。";

  const systemPrompt = [
    "你是面向大学课程复习的严谨学习助手。",
    "只依据用户提供的内容作答；信息不足时明确指出，并说明需要补充什么。",
    "答案与解释使用简体中文。数学公式可用 Markdown/LaTeX。",
    "输出结构必须包含：【参考答案】【解析】【知识点】【需要确认的信息】。",
    "最后两个部分没有内容时写“无”。"
  ].join("\n");

  const userPrompt = `${modeInstruction}\n\n用户题目或问题：\n${question || "题目内容见图片。"}`;
  const content = imageDataUrl
    ? [
        { type: "text", text: userPrompt },
        { type: "image_url", image_url: { url: imageDataUrl } }
      ]
    : userPrompt;

  const startedAt = Date.now();
  const answer = await requestChat({
    config,
    useVisionModel: Boolean(imageDataUrl),
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content }
    ]
  });

  return {
    answer,
    model: imageDataUrl && config.visionModel ? config.visionModel : config.model,
    elapsedMs: Date.now() - startedAt
  };
}

async function answerBatch(payload) {
  const { config = DEFAULT_CONFIG } = await chrome.storage.local.get("config");
  if (!config.apiKey || !config.baseUrl || !config.model) {
    throw new Error("请先在扩展设置中完成模型接口配置。");
  }

  const questions = Array.isArray(payload?.questions) ? payload.questions : [];
  if (!questions.length) {
    throw new Error("当前页面没有可作答的题目。");
  }

  const compactQuestions = questions.map((question) => ({
    id: String(question.id || ""),
    type: String(question.type || "single"),
    stem: String(question.stem || ""),
    options: Array.isArray(question.options)
      ? question.options.map((option) => ({
          key: String(option.key || ""),
          text: String(option.text || "")
        }))
      : []
  }));
  const page = {
    title: String(payload?.page?.title || ""),
    url: String(payload?.page?.url || "")
  };

  const response = await requestChat({
    config,
    useVisionModel: false,
    messages: [
      {
        role: "system",
        content: [
          "你是网页课程和在线作业的答题引擎。",
          "逐题选择最符合题干和课程知识体系的答案，在每个 questions 数组中都返回全部题目。",
          "判断判断题时把题目陈述与事实核对，choice 使用选项 key。",
          "结合页面标题、域名和题干判断课程语境，choice 只使用给定选项的 key。",
          "信息不足时降低 confidence，reason 保持简短。",
          "只输出合法 JSON，不使用 Markdown 代码块。",
          "格式：{\"answers\":[{\"id\":\"q1\",\"choice\":\"A\",\"confidence\":0.9,\"reason\":\"简要依据\"}]}。",
          "single 和 judge 各返回一个选项 key；multiple 的 choice 必须是选项 key 数组，即使只有一个答案；text 返回字符串。"
        ].join("\n")
      },
      {
        role: "user",
        content: JSON.stringify({ page, questions: compactQuestions })
      }
    ]
  });

  const parsed = parseJSONResponse(response);
  if (!Array.isArray(parsed?.answers)) {
    throw new Error("模型返回中没有 answers 数组。");
  }

  return {
    answers: parsed.answers,
    model: config.model,
    raw: response
  };
}

function parseJSONResponse(text) {
  const source = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(source);
  } catch {
    const start = source.indexOf("{");
    const end = source.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(source.slice(start, end + 1));
    }
    throw new Error("模型没有返回可解析的 JSON。");
  }
}

async function requestChat({ config, messages, useVisionModel }) {
  const endpoint = makeChatEndpoint(config.baseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90_000);

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${config.apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: useVisionModel && config.visionModel ? config.visionModel : config.model,
        messages,
        temperature: Number.isFinite(Number(config.temperature)) ? Number(config.temperature) : 0.2
      }),
      signal: controller.signal
    });

    const bodyText = await response.text();
    let body;
    try {
      body = JSON.parse(bodyText);
    } catch {
      body = null;
    }

    if (!response.ok) {
      const detail = body?.error?.message || body?.message || bodyText.slice(0, 500);
      throw new Error(`接口返回 HTTP ${response.status}：${detail || "请求失败"}`);
    }

    if (!body) {
      throw new Error("接口返回的内容无法解析为 JSON。");
    }

    return normalizeContent(body?.choices?.[0]?.message?.content);
  } catch (error) {
    if (error.name === "AbortError") {
      throw new Error("接口请求超过 90 秒，已停止等待。");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function makeChatEndpoint(baseUrl) {
  const value = String(baseUrl || "").trim().replace(/\/+$/, "");
  return value.endsWith("/chat/completions") ? value : `${value}/chat/completions`;
}

function normalizeContent(content) {
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === "string" ? part : part?.text || ""))
      .join("\n")
      .trim();
  }
  return "";
}
