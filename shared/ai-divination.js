/* 共用前端 AI 客觀雙面占卜判讀元件 */
(function (root) {
  var KEY_PROVIDER = 'futuremore.ai.provider';
  var KEY_MODEL = 'futuremore.ai.nimModel';

  var DEFAULT_NIM_MODELS = [
    { id: 'qwen/qwen4-35b-a3b', label: 'Qwen4 35B-A3B（實測最穩・11秒・繁中結構化）' },
    { id: 'nvidia/nemotron-3.5-super-vl-120b-a12b', label: 'Nemotron 3.5 Super 120B（大型模型・約18秒）' },
    { id: 'nvidia/nemotron-3.5-lightning-30b-a3b', label: 'Nemotron 3.5 Lightning 30B（輕量高速）' },
    { id: 'moonshotai/kimi-k3.1-pro', label: 'Kimi K3.1 Pro（深度推理・尖峰時段較易排隊）' },
  ];

  function getSaved(k) {
    try { return localStorage.getItem(k); } catch (e) { return null; }
  }
  function setSaved(k, v) {
    try { localStorage.setItem(k, v); } catch (e) {}
  }

  var cachedProvidersPromise = null;
  function loadProviders() {
    if (!cachedProvidersPromise) {
      cachedProvidersPromise = fetch('/api/providers')
        .then(function (r) { return r.ok ? r.json() : null; })
        .catch(function () { return null; });
    }
    return cachedProvidersPromise;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function tendencyClass(t) {
    if (t === '偏吉') return 'ai-tendency-good';
    if (t === '偏凶') return 'ai-tendency-bad';
    return 'ai-tendency-mixed';
  }

  function renderResult(outEl, data, meta) {
    var good = Array.isArray(data.goodAspects) ? data.goodAspects : [];
    var bad = Array.isArray(data.badAspects) ? data.badAspects : [];
    var facts = Array.isArray(data.verifiedFacts) ? data.verifiedFacts : [];
    var advice = Array.isArray(data.actionableAdvice) ? data.actionableAdvice : [];

    var itemHtml = function (it) {
      return (
        '<div class="ai-item">' +
          '<div class="ai-item-title">' + esc(it.title) + '</div>' +
          '<div class="ai-item-basis">依據：' + esc(it.basis) + '</div>' +
          '<div class="ai-item-text">' + esc(it.analysis) + '</div>' +
        '</div>'
      );
    };

    var providerName = meta && meta.provider === 'nvidia' ? 'NVIDIA NIM' : (meta && meta.provider === 'gemini' ? 'Gemini' : '');
    var engineParts = [];
    if (providerName) engineParts.push('實際執行引擎：' + providerName);
    if (meta && meta.model) engineParts.push('模型：' + meta.model);
    var engineLabel = engineParts.join('｜');

    outEl.innerHTML =
      '<div class="ai-judge-verdict">' +
        '<span class="ai-tendency ' + tendencyClass(data.overallTendency) + '">' + esc(data.overallTendency || '吉凶參半') + '</span>' +
        '<span>' + esc(data.overallSummary) + '</span>' +
        (engineLabel ? '<div style="margin-top:6px;font-size:0.78rem;opacity:0.8;">' + esc(engineLabel) + '</div>' : '') +
      '</div>' +
      '<div class="ai-judge-cols">' +
        '<div class="ai-panel ai-panel-good">' +
          '<h4>✅ 有利條件與吉象（好的一面）</h4>' +
          (good.length ? good.map(itemHtml).join('') : '<div class="ai-item-text">盤面未呈現明顯優勢。</div>') +
        '</div>' +
        '<div class="ai-panel ai-panel-bad">' +
          '<h4>⚠️ 風險、阻力與警訊（壞的一面）</h4>' +
          (bad.length ? bad.map(itemHtml).join('') : '<div class="ai-item-text">未回傳風險提示。</div>') +
        '</div>' +
      '</div>' +
      '<div class="ai-block">' +
        '<h4>🧭 務實決策與避險建議</h4>' +
        '<ul>' + advice.map(function (a) { return '<li>' + esc(a) + '</li>'; }).join('') + '</ul>' +
      '</div>' +
      (facts.length
        ? '<details class="ai-details"><summary>查看 AI 本次採計之真實排盤依據（防幻覺核對 ' + facts.length + ' 項）</summary><ul>' +
          facts.map(function (f) { return '<li>' + esc(f) + '</li>'; }).join('') +
          '</ul></details>'
        : '') +
      '<div class="ai-limits"><b>判斷邊界與資料限制：</b>' + esc(data.unknownsAndLimits || '僅供參考，重大決定仍請結合現實條件判斷。') + '</div>';
  }

  /**
   * 掛載 AI 判讀面板
   * @param {HTMLElement} container 容器節點
   * @param {Object} opts
   * @param {string} opts.systemType 系統代號
   * @param {string} [opts.topic] 主題名稱
   * @param {string} [opts.defaultQuestion] 預設問題文字
   * @param {boolean} [opts.hideQuestionInput] 是否隱藏問題輸入框
   * @param {string} [opts.theme] 'light' | 'dark'
   * @param {Function} opts.getPayload 回傳 { topic, question, facts } 的函式
   */
  function mount(container, opts) {
    if (!container) return;
    var themeCls = opts.theme === 'dark' ? ' theme-dark' : '';
    var qDefault = opts.defaultQuestion || '';
    var showQ = !opts.hideQuestionInput;

    container.innerHTML =
      '<div class="ai-judge-card' + themeCls + '">' +
        '<div class="ai-judge-head">' +
          '<h3 class="ai-judge-title">AI 客觀雙面深度判讀</h3>' +
          '<span style="font-size:0.78rem;opacity:0.8;">嚴格依據排盤事實・好壞並陳・不妄斷</span>' +
        '</div>' +
        '<p class="ai-judge-sub">AI 僅根據上方程式實際算出的排盤／卦象／籤詩數據進行交叉判斷，不另行重算或編造依據，並同時直白列出有利機會與風險壞處。</p>' +
        '<div class="ai-judge-controls">' +
          (showQ
            ? '<input type="text" class="ai-judge-input" placeholder="可補充具體想問的事或現況背景（選填，有助精準對焦）" value="' + esc(qDefault) + '">'
            : '') +
          '<label class="ai-judge-label">AI 引擎：</label>' +
          '<select class="ai-judge-select ai-provider-sel" aria-label="選擇 AI 引擎">' +
            '<option value="gemini">Gemini（gemini-4-hydrogen）</option>' +
            '<option value="nvidia">NVIDIA NIM（上限 45 RPM）</option>' +
          '</select>' +
          '<select class="ai-judge-select ai-model-sel" aria-label="選擇 NVIDIA NIM 模型" style="display:none;"></select>' +
          '<button type="button" class="ai-judge-btn">開始 AI 雙面判讀</button>' +
        '</div>' +
        '<div class="ai-judge-meta"></div>' +
        '<div class="ai-judge-out"></div>' +
      '</div>';

    var btn = container.querySelector('.ai-judge-btn');
    var input = container.querySelector('.ai-judge-input');
    var providerSel = container.querySelector('.ai-provider-sel');
    var modelSel = container.querySelector('.ai-model-sel');
    var metaEl = container.querySelector('.ai-judge-meta');
    var outEl = container.querySelector('.ai-judge-out');

    function fillModels(models) {
      var prev = getSaved(KEY_MODEL) || modelSel.value;
      modelSel.innerHTML = '';
      (models || DEFAULT_NIM_MODELS).forEach(function (m) {
        var opt = document.createElement('option');
        opt.value = m.id;
        opt.textContent = m.label;
        modelSel.appendChild(opt);
      });
      if (prev && Array.from(modelSel.options).some(function (o) { return o.value === prev; })) {
        modelSel.value = prev;
      }
    }
    fillModels(DEFAULT_NIM_MODELS);

    var savedProvider = getSaved(KEY_PROVIDER);
    if (savedProvider === 'nvidia' || savedProvider === 'gemini') {
      providerSel.value = savedProvider;
    }

    function syncProviderUI() {
      var isNim = providerSel.value === 'nvidia';
      modelSel.style.display = isNim ? 'inline-block' : 'none';
      metaEl.style.display = 'block';
      metaEl.textContent = isNim
        ? '目前選擇引擎：NVIDIA NIM（模型：' + modelSel.value + '，每分鐘上限 45 次呼叫）'
        : '目前選擇引擎：Gemini（模型：gemini-4-hydrogen）';
    }

    providerSel.addEventListener('change', function () {
      setSaved(KEY_PROVIDER, providerSel.value);
      syncProviderUI();
    });
    modelSel.addEventListener('change', function () {
      setSaved(KEY_MODEL, modelSel.value);
      syncProviderUI();
    });
    syncProviderUI();

    loadProviders().then(function (info) {
      if (!info) return;
      if (info.nvidia && Array.isArray(info.nvidia.models) && info.nvidia.models.length) {
        fillModels(info.nvidia.models);
      }
      if (!savedProvider && info.nvidia && info.nvidia.configured && !(info.gemini && info.gemini.configured)) {
        providerSel.value = 'nvidia';
      }
      syncProviderUI();
    });

    async function run() {
      btn.disabled = true;
      btn.textContent = '判讀中...';
      outEl.innerHTML = '<div class="ai-judge-status">正在核對排盤數據並進行雙面客觀分析，請稍候...</div>';
      var provider = providerSel.value;
      try {
        var extra = typeof opts.getPayload === 'function' ? opts.getPayload() : {};
        var body = {
          provider: provider,
          model: provider === 'nvidia' ? modelSel.value : undefined,
          systemType: opts.systemType,
          topic: extra.topic || opts.topic || '綜合分析',
          question: input ? input.value.trim() : (extra.question || ''),
          facts: extra.facts || {},
        };
        var resp = await fetch('/api/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        var json = await resp.json().catch(function () { return {}; });
        if (!resp.ok || !json.ok) {
          throw new Error(json.error || ('伺服器錯誤 (' + resp.status + ')'));
        }
        renderResult(outEl, json.analysis, { provider: json.provider, model: json.model });
        btn.textContent = '重新 AI 判讀';
      } catch (err) {
        var altProvider = provider === 'nvidia' ? 'gemini' : 'nvidia';
        var altLabel = altProvider === 'nvidia' ? '改用 NVIDIA NIM 重試' : '改用 Gemini 重試';
        outEl.innerHTML =
          '<div class="ai-judge-error">' +
            '<div>AI 判讀失敗：' + esc(err.message || '未知錯誤') + '</div>' +
            '<button type="button" class="ai-retry-alt">' + altLabel + '</button>' +
          '</div>';
        var altBtn = outEl.querySelector('.ai-retry-alt');
        if (altBtn) {
          altBtn.addEventListener('click', function () {
            providerSel.value = altProvider;
            setSaved(KEY_PROVIDER, altProvider);
            syncProviderUI();
            run();
          });
        }
        btn.textContent = '重試 AI 判讀';
      } finally {
        btn.disabled = false;
      }
    }

    btn.addEventListener('click', run);
    return { run: run };
  }

  root.AIDivination = { mount: mount };
})(window);
