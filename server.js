import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '512kb' }));

const SYSTEM_LABELS = {
  divination: '周易・八字・紫微 三體合一解卦',
  bazi_ziwei: '八字為主・紫微為輔 綜合排盤',
  ziwei: '紫微斗數命盤',
  psychoanalysis: '東西方命理與周易全景診斷',
  qiuqian: '廟宇求籤解籤',
  astrology: '西洋占星本命與運勢',
};

const NVIDIA_NIM_ENDPOINT = 'https://integrate.api.nvidia.com/v1/chat/completions';
const NVIDIA_NIM_RPM_LIMIT = 45;
const NVIDIA_NIM_WINDOW_MS = 60 * 1000;
const nimRequestTimestamps = [];

const NVIDIA_NIM_MODELS = [
  {
    id: 'qwen/qwen4-35b-a3b',
    label: 'Qwen4 35B-A3B（實測最穩・11秒・繁中結構化）',
    supportsStructuredOutput: true,
    allowTemperature: true,
    disableThinking: true,
  },
  {
    id: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    label: 'Nemotron 3.5 Super 120B（大型模型・約18秒）',
    supportsStructuredOutput: false,
    allowTemperature: true,
    disableThinking: true,
  },
  {
    id: 'nvidia/nemotron-3.5-lightning-30b-a3b',
    label: 'Nemotron 3.5 Lightning 30B（輕量高速）',
    supportsStructuredOutput: false,
    allowTemperature: true,
    disableThinking: true,
  },
  {
    id: 'moonshotai/kimi-k3.1-pro',
    label: 'Kimi K3.1 Pro（深度推理・尖峰時段較易排隊）',
    supportsStructuredOutput: true,
    allowTemperature: false,
    disableThinking: false,
  },
];

const NIM_MODEL_MAP = new Map(NVIDIA_NIM_MODELS.map((m) => [m.id, m]));

const RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    overallTendency: {
      type: Type.STRING,
      description: '整體客觀傾向，必須為以下四者之一：「偏吉」、「吉凶參半」、「偏凶」、「變數極大需保守」。',
    },
    overallSummary: {
      type: Type.STRING,
      description: '2至4句直白、不粉飾的總體結論，必須同時涵蓋有利機會與明確風險，不可只說好話或空泛安慰。',
    },
    verifiedFacts: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '從輸入資料中直接擷取並採信的關鍵事實清單（例如干支、用神忌神、本卦之卦動爻、主要星曜四化、籤號吉凶等），用於防幻覺核對。',
    },
    goodAspects: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING, description: '有利面向或吉象的簡短標題' },
          basis: { type: Type.STRING, description: '必須明確指出對應輸入資料中的哪項真實數據作為依據' },
          analysis: { type: Type.STRING, description: '具體說明為何有利、能帶來什麼機會或優勢' },
        },
        required: ['title', 'basis', 'analysis'],
      },
      description: '有利條件與吉象（好的一面），每條都必須有明確盤面依據。',
    },
    badAspects: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING, description: '風險、破綻、沖剋或警訊的簡短標題' },
          basis: { type: Type.STRING, description: '必須明確指出對應輸入資料中的哪項真實數據作為依據' },
          analysis: { type: Type.STRING, description: '直白說明不利之處、潛在損失、失敗風險或需要注意的陷阱，不可淡化或硬轉成好事' },
        },
        required: ['title', 'basis', 'analysis'],
      },
      description: '不利因素、凶象與風險警訊（壞的一面），不得留空，必須誠實指出忌神、煞星、化忌、刑沖或弱點。',
    },
    actionableAdvice: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '3至5條具體務實、可執行的現實決策建議（包含如何把握優勢與如何避險止損），嚴禁迷信開運或空洞口號。',
    },
    unknownsAndLimits: {
      type: Type.STRING,
      description: '坦白說明輸入資料未涵蓋的資訊與判斷邊界（例如未提供具體問題背景、未包含爻辭原文、時辰交界誤差或個人現實條件未知等），嚴禁瞎猜補齊。',
    },
  },
  required: [
    'overallTendency',
    'overallSummary',
    'verifiedFacts',
    'goodAspects',
    'badAspects',
    'actionableAdvice',
    'unknownsAndLimits',
  ],
};

const NIM_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    overallTendency: {
      type: 'string',
      enum: ['偏吉', '吉凶參半', '偏凶', '變數極大需保守'],
    },
    overallSummary: { type: 'string' },
    verifiedFacts: { type: 'array', items: { type: 'string' } },
    goodAspects: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          title: { type: 'string' },
          basis: { type: 'string' },
          analysis: { type: 'string' },
        },
        required: ['title', 'basis', 'analysis'],
      },
    },
    badAspects: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          title: { type: 'string' },
          basis: { type: 'string' },
          analysis: { type: 'string' },
        },
        required: ['title', 'basis', 'analysis'],
      },
    },
    actionableAdvice: { type: 'array', items: { type: 'string' } },
    unknownsAndLimits: { type: 'string' },
  },
  required: [
    'overallTendency',
    'overallSummary',
    'verifiedFacts',
    'goodAspects',
    'badAspects',
    'actionableAdvice',
    'unknownsAndLimits',
  ],
};

const SYSTEM_INSTRUCTION = `你是一位極度嚴謹、客觀中立、反對迷信與空泛討好的傳統命理與占卜分析師（使用繁體中文回答）。

你必須嚴格遵守以下四條鐵律：

1. 【零幻覺與事實絕對鎖定】
- 你只能依據使用者 JSON 中「facts」所提供的已計算結果進行推演與交叉比對。
- 嚴禁自己重新推算八字干支、生肖、五行分數、紫微安星、卦象或星盤座標。
- 嚴禁捏造「facts」中未出現的星曜、神煞、四化、相位、古籍原文、或逐字編造未提供的《周易》爻辭原文（若「facts」只給卦名與動爻位置，就依卦象結構、內外卦關係、動爻位階與「facts」中既有說明來論斷，不可假裝背誦並瞎編爻辭）。
- 每一條好與壞的分析，都必須在 basis 欄位清楚寫出它是依據「facts」中的哪一項具體數據。

2. 【好壞並陳、禁止只說好話】
- 嚴禁討好使用者、禁止報喜不報憂、禁止使用「心誠則靈、終會轉好、一切順利」等敷衍好話。
- goodAspects（好的一面）與 badAspects（壞的一面）都必須真實且具體。
- 即使整體看起來偏吉，也必須指出盤中仍存在的忌神、煞星、化忌、刑沖、能量失衡或過度擴張的代價。
- 若整體偏凶、衝突大或用神無力，必須在 overallTendency 與 overallSummary 中如實直說，不可把凶象硬解釋成吉象。

3. 【承認未知、禁止腦補】
- 如果使用者未填寫具體問題（question 為空），或缺少現實背景（如預算、健康史、雙方現況）、或資料中有交界不確定性（如貼近節氣/強弱邊界/未經真太陽時校正），必須在 unknownsAndLimits 誠實指出「哪些部分無法僅憑現有資料斷定」。
- 絕不裝神弄鬼、絕不作百分百保證（如必發財、必復合、必升遷）。

4. 【務實建議】
- actionableAdvice 必須給出實際可行的風險控管、進退節奏、溝通或財務/健康處理建議；禁止建議花錢改運、買法器或恐嚇性言論。`;

function checkAndConsumeNimQuota() {
  const now = Date.now();
  while (nimRequestTimestamps.length > 0 && now - nimRequestTimestamps[0] >= NVIDIA_NIM_WINDOW_MS) {
    nimRequestTimestamps.shift();
  }
  if (nimRequestTimestamps.length >= NVIDIA_NIM_RPM_LIMIT) {
    const oldest = nimRequestTimestamps[0];
    const retryAfterSec = Math.max(1, Math.ceil((NVIDIA_NIM_WINDOW_MS - (now - oldest)) / 1000));
    return { allowed: false, retryAfterSec, remaining: 0 };
  }
  nimRequestTimestamps.push(now);
  return {
    allowed: true,
    retryAfterSec: 0,
    remaining: Math.max(0, NVIDIA_NIM_RPM_LIMIT - nimRequestTimestamps.length),
  };
}

function getNimRemainingQuota() {
  const now = Date.now();
  while (nimRequestTimestamps.length > 0 && now - nimRequestTimestamps[0] >= NVIDIA_NIM_WINDOW_MS) {
    nimRequestTimestamps.shift();
  }
  return Math.max(0, NVIDIA_NIM_RPM_LIMIT - nimRequestTimestamps.length);
}

function extractJsonFromText(text) {
  let cleaned = String(text || '').trim();
  // Strip reasoning blocks (including cases where prompt template opened <think> and output only contains </think>)
  cleaned = cleaned.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const closeThinkIdx = cleaned.lastIndexOf('</think>');
  if (closeThinkIdx !== -1) {
    cleaned = cleaned.slice(closeThinkIdx + '</think>'.length).trim();
  }
  // Remove markdown code fences if present
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  return JSON.parse(cleaned);
}

function validateAnalysisShape(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  return (
    typeof obj.overallTendency === 'string' &&
    typeof obj.overallSummary === 'string' &&
    Array.isArray(obj.verifiedFacts) &&
    Array.isArray(obj.goodAspects) &&
    Array.isArray(obj.badAspects) &&
    Array.isArray(obj.actionableAdvice) &&
    typeof obj.unknownsAndLimits === 'string'
  );
}

function extractGeminiErrorInfo(err) {
  let code = typeof err?.status === 'number' ? err.status : typeof err?.code === 'number' ? err.code : 0;
  let apiStatus = '';
  let message = typeof err?.message === 'string' ? err.message : '';
  const firstBrace = message.indexOf('{');
  const lastBrace = message.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(message.slice(firstBrace, lastBrace + 1));
      const inner = parsed?.error || parsed;
      if (!code && typeof inner?.code === 'number') code = inner.code;
      if (typeof inner?.status === 'string') apiStatus = inner.status;
      if (typeof inner?.message === 'string') message = inner.message;
    } catch {
      // keep original message
    }
  }
  if (!apiStatus && /\bUNAVAILABLE\b/i.test(message)) apiStatus = 'UNAVAILABLE';
  if (!code && /\b503\b/.test(message)) code = 503;
  return { code: code || 500, apiStatus, message };
}

async function generateGeminiWithRetry(ai, params, maxRetries = 3) {
  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await ai.models.generateContent(params);
    } catch (err) {
      lastError = err;
      const info = extractGeminiErrorInfo(err);
      const isTransient =
        info.code === 429 ||
        info.code >= 500 ||
        info.apiStatus === 'UNAVAILABLE' ||
        info.apiStatus === 'RESOURCE_EXHAUSTED';
      if (!isTransient || attempt === maxRetries) break;
      await new Promise((r) => setTimeout(r, 800 * Math.pow(1.8, attempt)));
    }
  }
  throw lastError;
}

async function callGeminiAnalyze(payload) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    const err = new Error('伺服器尚未設定 GEMINI_API_KEY，請確認 Settings > Secrets 設定。');
    err.httpStatus = 503;
    throw err;
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const model = 'gemini-4-hydrogen';
  const response = await generateGeminiWithRetry(ai, {
    model,
    contents: `請嚴格根據以下已計算完成的真實盤面資料進行客觀、雙面（吉凶並陳、不產生幻覺）的深度判讀：\n${JSON.stringify(payload, null, 2)}`,
    config: {
      systemInstruction: SYSTEM_INSTRUCTION,
      responseMimeType: 'application/json',
      responseSchema: RESPONSE_SCHEMA,
    },
  });

  const rawText = (response.text || '').trim();
  if (!rawText) {
    const err = new Error('Gemini 模型未回傳有效分析內容，請稍後再試。');
    err.httpStatus = 502;
    throw err;
  }

  const analysis = JSON.parse(rawText);
  return { analysis, model, provider: 'gemini' };
}

async function callNvidiaNimAnalyze(payload, requestedModel) {
  const apiKey = process.env.NVIDIA_NIM_API_KEY;
  if (!apiKey) {
    const err = new Error('伺服器尚未設定 NVIDIA_NIM_API_KEY，請至 Settings > Secrets 設定（金鑰有效期限 12 小時，到期後請更新）。');
    err.httpStatus = 503;
    throw err;
  }

  const modelId =
    typeof requestedModel === 'string' && NIM_MODEL_MAP.has(requestedModel)
      ? requestedModel
      : NVIDIA_NIM_MODELS[0].id;
  const modelMeta = NIM_MODEL_MAP.get(modelId);

  const quota = checkAndConsumeNimQuota();
  if (!quota.allowed) {
    const err = new Error(`已達 NVIDIA NIM 每分鐘 ${NVIDIA_NIM_RPM_LIMIT} 次呼叫上限，請稍候 ${quota.retryAfterSec} 秒再試。`);
    err.httpStatus = 429;
    err.retryAfterSec = quota.retryAfterSec;
    throw err;
  }

  const jsonFormatGuide = `請務必只輸出合法的單一 JSON 物件（不要任何多餘文字或 Markdown 標記），欄位結構如下：
{
  "overallTendency": "偏吉" | "吉凶參半" | "偏凶" | "變數極大需保守",
  "overallSummary": "2至4句直白不粉飾的總體結論",
  "verifiedFacts": ["引用的真實盤面事實1", "事實2"],
  "goodAspects": [{"title": "標題", "basis": "盤面依據", "analysis": "分析"}],
  "badAspects": [{"title": "風險標題", "basis": "盤面依據", "analysis": "直白風險分析"}],
  "actionableAdvice": ["建議1", "建議2", "建議3"],
  "unknownsAndLimits": "資料限制與不可妄斷之處"
}`;

  const body = {
    model: modelId,
    messages: [
      { role: 'system', content: `${SYSTEM_INSTRUCTION}\n\n${jsonFormatGuide}` },
      {
        role: 'user',
        content: `請嚴格根據以下已計算完成的真實盤面資料進行客觀、雙面（吉凶並陳、不產生幻覺）的深度判讀：\n${JSON.stringify(payload, null, 2)}`,
      },
    ],
    max_tokens: 8192,
    stream: false,
  };

  if (modelMeta?.allowTemperature) {
    body.temperature = 0.2;
  }
  if (modelMeta?.disableThinking) {
    body.chat_template_kwargs = { enable_thinking: false };
  }

  if (modelMeta?.supportsStructuredOutput) {
    body.response_format = {
      type: 'json_schema',
      json_schema: {
        name: 'divination_analysis',
        strict: true,
        schema: NIM_JSON_SCHEMA,
      },
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 95000);
  let resp;
  try {
    resp = await fetch(NVIDIA_NIM_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (fetchErr) {
    const err = new Error(
      fetchErr?.name === 'AbortError'
        ? `NVIDIA NIM（${modelId}）回應逾時（超過 95 秒），建議改選較快的 Lightning / Flash / Gemma 模型。`
        : `無法連線至 NVIDIA NIM：${fetchErr?.message || '網路錯誤'}`
    );
    err.httpStatus = 504;
    throw err;
  } finally {
    clearTimeout(timeout);
  }

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    if (resp.status === 401 || resp.status === 403) {
      const err = new Error('NVIDIA NIM API 金鑰無效或已超過 12 小時有效期限，請於 Settings > Secrets 更新 NVIDIA_NIM_API_KEY。');
      err.httpStatus = resp.status;
      throw err;
    }
    if (resp.status === 429) {
      const err = new Error('NVIDIA NIM 上游請求次數已達上限，請稍候再試。');
      err.httpStatus = 429;
      throw err;
    }
    let detail = errText.slice(0, 200);
    try {
      const parsedErr = JSON.parse(errText);
      detail = parsedErr?.detail || parsedErr?.error?.message || parsedErr?.message || detail;
    } catch {
      // keep raw snippet
    }
    if (resp.status === 503 && /queue max_wait_ms/i.test(detail)) {
      const err = new Error(`NVIDIA NIM 模型（${modelId}）目前上游排隊壅塞，請改選 Qwen4 35B 或 Nemotron 3.5 Super 120B。`);
      err.httpStatus = 503;
      throw err;
    }
    const err = new Error(`NVIDIA NIM 回傳錯誤 (${resp.status})${detail ? `：${detail}` : ''}`);
    err.httpStatus = resp.status >= 400 && resp.status < 600 ? resp.status : 502;
    throw err;
  }

  const data = await resp.json();
  const choice = data?.choices?.[0];
  let rawContent = choice?.message?.content;
  if (Array.isArray(rawContent)) {
    rawContent = rawContent.map((part) => (typeof part === 'string' ? part : part?.text || '')).join('');
  }
  const content = typeof rawContent === 'string' && rawContent.trim()
    ? rawContent
    : (typeof choice?.message?.reasoning_content === 'string' ? choice.message.reasoning_content : '');

  if (!content || !content.trim()) {
    const reason = choice?.finish_reason ? `（finish_reason: ${choice.finish_reason}）` : '';
    const err = new Error(`NVIDIA NIM 模型 ${modelId} 未回傳有效內容${reason}，請改選其他模型或重試。`);
    err.httpStatus = 502;
    throw err;
  }

  let analysis;
  try {
    analysis = extractJsonFromText(content);
  } catch {
    const err = new Error(`NVIDIA NIM（${modelId}）回傳內容無法解析為結構化 JSON，請重試或改選 Qwen4 35B。`);
    err.httpStatus = 502;
    throw err;
  }

  if (!validateAnalysisShape(analysis)) {
    const err = new Error(`NVIDIA NIM（${modelId}）回傳資料缺少必要判讀欄位，請重試一次或改選其他模型。`);
    err.httpStatus = 502;
    throw err;
  }

  return { analysis, model: modelId, provider: 'nvidia', remainingRpm: quota.remaining };
}

app.get('/api/providers', (_req, res) => {
  res.json({
    gemini: {
      configured: Boolean(process.env.GEMINI_API_KEY),
      defaultModel: 'gemini-4-hydrogen',
    },
    nvidia: {
      configured: Boolean(process.env.NVIDIA_NIM_API_KEY),
      rpmLimit: NVIDIA_NIM_RPM_LIMIT,
      remainingRpm: getNimRemainingQuota(),
      models: NVIDIA_NIM_MODELS.map(({ id, label }) => ({ id, label })),
    },
  });
});

app.post('/api/analyze', async (req, res) => {
  try {
    const { systemType, topic, question, facts, provider, model } = req.body || {};
    if (typeof systemType !== 'string' || !SYSTEM_LABELS[systemType]) {
      return res.status(400).json({ error: '無效的占卜系統類型。' });
    }
    if (!facts || typeof facts !== 'object' || Array.isArray(facts)) {
      return res.status(400).json({ error: '缺少有效的排盤計算資料 (facts)。' });
    }

    const selectedProvider = provider === 'nvidia' ? 'nvidia' : 'gemini';
    const cleanTopic = typeof topic === 'string' ? topic.trim().slice(0, 100) : '綜合分析';
    const cleanQuestion = typeof question === 'string' ? question.trim().slice(0, 500) : '';

    const payload = {
      system: SYSTEM_LABELS[systemType],
      topic: cleanTopic,
      userQuestion:
        cleanQuestion ||
        '（使用者未填寫具體問題，請勿自行臆測特定事件，僅就所選主題與真實盤面數據作一般性客觀判斷）',
      facts,
    };

    const result =
      selectedProvider === 'nvidia'
        ? await callNvidiaNimAnalyze(payload, model)
        : await callGeminiAnalyze(payload);

    return res.json({
      ok: true,
      provider: result.provider,
      model: result.model,
      remainingRpm: result.remainingRpm,
      analysis: result.analysis,
    });
  } catch (err) {
    console.error('[AI Analyze Error]', err);
    if (err?.retryAfterSec) {
      res.set('Retry-After', String(err.retryAfterSec));
    }
    const geminiInfo = extractGeminiErrorInfo(err);
    const status = typeof err?.httpStatus === 'number' ? err.httpStatus : geminiInfo.code;

    if (status === 400 || status === 403) {
      return res.status(status).json({
        error: err?.message && !err.message.trim().startsWith('{')
          ? err.message
          : 'API 金鑰驗證失敗或權限不足，請檢查 Settings > Secrets。',
      });
    }
    if (status === 429) {
      return res.status(429).json({
        error: err?.message && !err.message.trim().startsWith('{')
          ? err.message
          : '目前 AI 請求次數已達上限，請稍候片刻再試，或切換其他引擎。',
      });
    }
    if (status === 503 || geminiInfo.apiStatus === 'UNAVAILABLE') {
      return res.status(503).json({
        error: err?.httpStatus === 503
          ? err.message
          : 'Gemini 模型目前暫時流量過高（503 暫時無法使用），已自動重試仍忙碌中。請稍候幾秒再試，或切換改用 NVIDIA NIM 引擎。',
      });
    }
    return res.status(status >= 400 && status < 600 ? status : 500).json({
      error: (err?.httpStatus ? err.message : geminiInfo.message) || 'AI 判讀服務發生錯誤，請稍後再試。',
    });
  }
});

app.use(
  express.static(__dirname, {
    index: 'index.html',
    extensions: ['html'],
  })
);

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running at http://0.0.0.0:${PORT}`);
});
