// OpenRouter Credits Indicator for SillyTavern
// ───────────────────────────────────────────────────────────
// - 화면 구석에 떠 있는 작은 동전(🪙) 위젯
// - 탭하면 잔액이 옆으로 펼쳐짐 / 펼친 상태에서 탭하면 새로고침
// - 펼침 상태에서 톱니(⚙) → 설정 모달
// - 드래그로 위치 이동, 위치/접힘 상태/캐시는 localStorage 저장
// - SillyTavern 테마 변수(--SmartTheme*) 자동 연동
// - 잔액이 설정한 기준치($1 미만 등)보다 적으면 경고색, 오류 시 빨간색

(function () {
  'use strict';

  const SETTINGS_KEY = 'st_or_credits_settings_v1';
  const CACHE_KEY = 'st_or_credits_cache_v1';
  const POS_KEY = 'st_or_credits_pos_v1';
  const STATE_KEY = 'st_or_credits_expanded_v1';
  const WIDGET_ID = 'orc-fixed-widget';
  const STYLE_ID = 'orc-styles';

  // ── OpenRouter 잔액 조회 ──
  async function fetchOpenRouterBalance(apiKey) {
    const headers = { Authorization: 'Bearer ' + apiKey };

    // 1) /credits (Management 키 또는 전체 잔액 조회 지원 키)
    try {
      const res = await fetch('https://openrouter.ai/api/v1/credits', { headers });
      if (res.ok) {
        const d = (await res.json()).data || {};
        const total = Number(d.total_credits) || 0;
        const used = Number(d.total_usage) || 0;
        return {
          remaining: total - used,
          total: total,
          used: used,
          note: 'credits'
        };
      }
    } catch (e) {
      console.warn('[OpenRouter Credits] /credits 조회 실패:', e);
    }

    // 2) /key (일반 추론 API 키의 한도 기준 잔액)
    try {
      const res = await fetch('https://openrouter.ai/api/v1/key', { headers });
      if (res.ok) {
        const d = (await res.json()).data || {};
        const limit = d.limit == null ? null : Number(d.limit);
        const usage = Number(d.usage) || 0;
        const remaining = limit == null ? null : limit - usage;
        return {
          remaining: remaining,
          total: limit,
          used: usage,
          note: 'key'
        };
      }
      return { error: 'HTTP ' + res.status };
    } catch (e) {
      return { error: String(e) };
    }
  }

  // ── 저장소 헬퍼 ──
  function defaultSettings() {
    return { apiKey: '', intervalMin: 0, lowThreshold: 1.0 };
  }
  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw) return defaultSettings();
      const s = JSON.parse(raw);
      return {
        apiKey: typeof s.apiKey === 'string' ? s.apiKey : '',
        intervalMin: Number(s.intervalMin) || 0,
        lowThreshold: s.lowThreshold != null ? Number(s.lowThreshold) : 1.0
      };
    } catch (e) { return defaultSettings(); }
  }
  function saveSettings(s) {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch (e) {}
  }
  function loadCache() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function saveCache(c) {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(c)); } catch (e) {}
  }
  function loadPos() {
    try {
      const raw = localStorage.getItem(POS_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function savePos(p) {
    try {
      if (p === null) localStorage.removeItem(POS_KEY);
      else localStorage.setItem(POS_KEY, JSON.stringify(p));
    } catch (e) {}
  }
  function loadExpanded() {
    try { return localStorage.getItem(STATE_KEY) === '1'; }
    catch (e) { return false; }
  }
  function saveExpanded(v) {
    try { localStorage.setItem(STATE_KEY, v ? '1' : '0'); } catch (e) {}
  }

  let settings = loadSettings();
  let lastResult = loadCache();
  let expanded = loadExpanded();
  let refreshTimer = null;
  let inFlight = false;

  // ── 스타일 (SillyTavern 테마 변수 자동 연동) ──
  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      #${WIDGET_ID} {
        position: fixed;
        z-index: 3000;
        display: flex; align-items: center;
        height: 34px;
        border-radius: 999px;
        border: 1px solid var(--SmartThemeBorderColor, rgba(255,255,255,0.2));
        background: var(--SmartThemeBlurTintColor, rgba(30,30,30,0.88));
        backdrop-filter: blur(var(--SmartThemeBlurStrength, 8px));
        -webkit-backdrop-filter: blur(var(--SmartThemeBlurStrength, 8px));
        color: var(--SmartThemeBodyColor, #e6e6e6);
        font-size: 12px; font-weight: 600; font-family: inherit;
        cursor: pointer; white-space: nowrap; user-select: none;
        box-shadow: 0 2px 10px rgba(0,0,0,0.35);
        opacity: 0.94;
        overflow: hidden;
        transition: opacity 0.15s, filter 0.12s;
        -webkit-tap-highlight-color: transparent;
        touch-action: none;
        margin-top: env(safe-area-inset-top, 0px);
      }
      #${WIDGET_ID}:hover { opacity: 1; filter: brightness(1.08); }
      #${WIDGET_ID}.orc-dragging { opacity: 0.7; }
      #${WIDGET_ID} .orc-icon {
        width: 34px; height: 34px; flex: 0 0 34px;
        display: flex; align-items: center; justify-content: center;
        font-size: 15px; line-height: 1;
      }
      #${WIDGET_ID} .orc-expand {
        display: flex; align-items: center; gap: 6px;
        max-width: 0; opacity: 0;
        padding-right: 0;
        transition: max-width 0.2s ease, opacity 0.15s ease, padding-right 0.2s ease;
      }
      #${WIDGET_ID}.orc-open .orc-expand {
        max-width: 160px; opacity: 1;
        padding-right: 10px;
      }
      #${WIDGET_ID} .orc-text { line-height: 1; }
      #${WIDGET_ID} .orc-gear {
        font-size: 13px; opacity: 0.65; padding: 4px;
      }
      #${WIDGET_ID} .orc-gear:hover { opacity: 1; }
      #${WIDGET_ID}.orc-low { color: #f0c050; border-color: #f0c050; }
      #${WIDGET_ID}.orc-error { color: #e06c53; border-color: #e06c53; }
      #${WIDGET_ID}.orc-loading { opacity: 0.6; }

      .orc-modal-bg {
        position: fixed; inset: 0;
        background: rgba(0,0,0,0.65);
        z-index: 99999;
        display: flex; align-items: center; justify-content: center;
        padding: 16px;
      }
      .orc-modal {
        width: 100%; max-width: 420px;
        display: flex; flex-direction: column;
        background: var(--SmartThemeBlurTintColor, #1c1c1e);
        backdrop-filter: blur(var(--SmartThemeBlurStrength, 12px));
        -webkit-backdrop-filter: blur(var(--SmartThemeBlurStrength, 12px));
        color: var(--SmartThemeBodyColor, #e6e6e6);
        border-radius: 16px;
        border: 1px solid var(--SmartThemeBorderColor, rgba(255,255,255,0.18));
        box-shadow: 0 16px 48px rgba(0,0,0,0.5);
        font-family: inherit;
      }
      .orc-modal-head {
        padding: 16px 18px 12px;
        border-bottom: 1px solid var(--SmartThemeBorderColor, rgba(255,255,255,0.12));
      }
      .orc-modal-head h3 { font-size: 16px; font-weight: 700; margin: 0; }
      .orc-modal-head p { font-size: 11px; opacity: 0.65; margin: 4px 0 0; line-height: 1.5; }
      .orc-modal-body { padding: 14px 18px; }
      .orc-field { margin-bottom: 12px; }
      .orc-field:last-child { margin-bottom: 0; }
      .orc-field label {
        display: block; font-size: 11px; font-weight: 700;
        opacity: 0.75; margin-bottom: 4px;
      }
      .orc-field input {
        font-size: 13px; padding: 8px 10px; border-radius: 9px;
        border: 1px solid var(--SmartThemeBorderColor, rgba(255,255,255,0.2));
        background: var(--SmartThemeChatTintColor, rgba(0,0,0,0.3));
        color: var(--SmartThemeBodyColor, #e6e6e6);
        font-family: inherit; width: 100%; box-sizing: border-box; outline: none;
      }
      .orc-field input:focus {
        border-color: var(--SmartThemeQuoteColor, #3b82f6);
        box-shadow: 0 0 0 2px rgba(59,130,246,0.2);
      }
      .orc-status {
        font-size: 12px; padding: 8px 10px; border-radius: 9px;
        background: rgba(128,128,128,0.15);
        line-height: 1.5;
      }
      .orc-modal-foot {
        display: flex; gap: 8px; padding: 12px 18px;
        border-top: 1px solid var(--SmartThemeBorderColor, rgba(255,255,255,0.12));
      }
      .orc-modal-foot button {
        padding: 10px; border-radius: 10px;
        font-size: 13px; font-weight: 700; cursor: pointer;
        font-family: inherit; border: none;
      }
      .orc-btn-sub {
        flex: 0 0 auto; padding-left: 13px; padding-right: 13px;
        background: rgba(128,128,128,0.25);
        color: var(--SmartThemeBodyColor, #e6e6e6);
      }
      .orc-btn-sub:hover { background: rgba(128,128,128,0.38); }
      .orc-btn-save { flex: 1; background: #3b82f6; color: #fff; }
      .orc-btn-save:hover { background: #2563eb; }
      .orc-toast {
        position: fixed; bottom: 20px; left: 50%;
        transform: translateX(-50%);
        background: rgba(0,0,0,0.88); color: #fff;
        font-size: 13px; padding: 9px 16px; border-radius: 999px;
        z-index: 100000; font-family: inherit;
      }
    `;
    document.head.appendChild(style);
  }

  function toast(msg) {
    const t = document.createElement('div');
    t.className = 'orc-toast';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 2600);
  }

  function fmt(n) {
    if (n == null) return '∞';
    return '$' + Number(n).toFixed(2);
  }

  // ── 잔액 새로고침 ──
  async function refresh() {
    if (inFlight) return;
    const key = settings.apiKey.trim();
    if (!key) {
      lastResult = { ok: false, error: 'no-key', at: Date.now() };
      saveCache(lastResult);
      render();
      return;
    }
    inFlight = true;
    render();

    let r;
    try {
      r = await fetchOpenRouterBalance(key);
    } catch (e) {
      r = { error: String(e) };
    }
    r.ok = !r.error;
    r.at = Date.now();
    lastResult = r;
    saveCache(r);
    inFlight = false;
    render();
  }

  // ── 위젯 표시 갱신 ──
  function render() {
    const widget = document.getElementById(WIDGET_ID);
    if (!widget) return;
    const textEl = widget.querySelector('.orc-text');
    const iconEl = widget.querySelector('.orc-icon');

    widget.classList.remove('orc-low', 'orc-error', 'orc-loading');
    widget.classList.toggle('orc-open', expanded);

    if (inFlight) {
      widget.classList.add('orc-loading');
      textEl.textContent = '…';
      iconEl.textContent = '🪙';
      widget.title = 'OpenRouter 크레딧 불러오는 중…';
      return;
    }

    const r = lastResult;
    if (!r) {
      textEl.textContent = '—';
      iconEl.textContent = '🪙';
      widget.title = 'OpenRouter · 눌러서 새로고침';
      return;
    }
    if (!r.ok) {
      if (r.error === 'no-key') {
        textEl.textContent = '키 없음';
        iconEl.textContent = '🪙';
        widget.title = '⚙ 를 눌러 OpenRouter API 키를 입력하세요';
      } else {
        widget.classList.add('orc-error');
        textEl.textContent = '오류';
        iconEl.textContent = '⚠️';
        widget.title = 'OpenRouter 조회 실패: ' + (r.error || '알 수 없음') + '\n눌러서 다시 시도';
      }
      return;
    }

    iconEl.textContent = '🪙';
    if (r.remaining == null) {
      textEl.textContent = '∞';
      widget.title = 'OpenRouter 무제한 키' +
        (r.used != null ? '\n사용 ' + fmt(r.used) : '') + '\n눌러서 새로고침';
    } else {
      textEl.textContent = fmt(r.remaining);
      let tip = 'OpenRouter 남은 크레딧 ' + fmt(r.remaining);
      if (r.used != null) {
        tip += '\n사용 ' + fmt(r.used) + ' / 한도(총) ' + fmt(r.total);
      }
      tip += '\n눌러서 새로고침 · 드래그로 이동';
      widget.title = tip;
      if (r.remaining < settings.lowThreshold) widget.classList.add('orc-low');
    }
  }

  // ── 자동 새로고침 타이머 ──
  function setupTimer() {
    if (refreshTimer) { clearInterval(refreshTimer); refreshTimer = null; }
    const min = Number(settings.intervalMin) || 0;
    if (min > 0) {
      refreshTimer = setInterval(refresh, min * 60 * 1000);
    }
  }

  // ── 설정 모달 ──
  function openSettings() {
    const bg = document.createElement('div');
    bg.className = 'orc-modal-bg';
    const modal = document.createElement('div');
    modal.className = 'orc-modal';

    const head = document.createElement('div');
    head.className = 'orc-modal-head';
    head.innerHTML =
      '<h3>OpenRouter 크레딧</h3>' +
      '<p>· API 키는 브라우저 localStorage에만 저장되며 외부로 전송되지 않습니다.<br>' +
      '· 동전 아이콘을 탭하면 잔액이 펼쳐지고, 다시 탭하면 새로고침됩니다.</p>';
    modal.appendChild(head);

    const body = document.createElement('div');
    body.className = 'orc-modal-body';

    const keyField = document.createElement('div');
    keyField.className = 'orc-field';
    const keyLabel = document.createElement('label');
    keyLabel.textContent = 'OpenRouter API 키';
    const keyInput = document.createElement('input');
    keyInput.type = 'password';
    keyInput.placeholder = 'sk-or-v1-...';
    keyInput.value = settings.apiKey;
    keyField.appendChild(keyLabel);
    keyField.appendChild(keyInput);

    const intField = document.createElement('div');
    intField.className = 'orc-field';
    const intLabel = document.createElement('label');
    intLabel.textContent = '자동 새로고침 주기 (분, 0 = 끔)';
    const intInput = document.createElement('input');
    intInput.type = 'number';
    intInput.min = '0';
    intInput.step = '1';
    intInput.value = String(settings.intervalMin || 0);
    intField.appendChild(intLabel);
    intField.appendChild(intInput);

    const lowField = document.createElement('div');
    lowField.className = 'orc-field';
    const lowLabel = document.createElement('label');
    lowLabel.textContent = '잔액 부족 경고 기준 ($)';
    const lowInput = document.createElement('input');
    lowInput.type = 'number';
    lowInput.min = '0';
    lowInput.step = '0.5';
    lowInput.value = String(settings.lowThreshold);
    lowField.appendChild(lowLabel);
    lowField.appendChild(lowInput);

    const statusField = document.createElement('div');
    statusField.className = 'orc-field';
    const statusBox = document.createElement('div');
    statusBox.className = 'orc-status';
    function fillStatus() {
      const r = lastResult;
      if (!r) { statusBox.textContent = '아직 조회 기록이 없습니다.'; return; }
      if (!r.ok) {
        statusBox.textContent = r.error === 'no-key'
          ? 'API 키를 입력하면 잔액을 조회합니다.'
          : '조회 실패: ' + (r.error || '알 수 없음');
        return;
      }
      const when = new Date(r.at).toLocaleTimeString();
      let txt = 'OpenRouter · ';
      txt += r.remaining == null
        ? '무제한 키'
        : '남은 크레딧 ' + fmt(r.remaining);
      if (r.used != null && r.total != null) {
        txt += ' (사용 ' + fmt(r.used) + ' / ' + fmt(r.total) + ')';
      }
      txt += ' · ' + when;
      statusBox.textContent = txt;
    }
    fillStatus();
    statusField.appendChild(statusBox);

    body.appendChild(keyField);
    body.appendChild(intField);
    body.appendChild(lowField);
    body.appendChild(statusField);
    modal.appendChild(body);

    const foot = document.createElement('div');
    foot.className = 'orc-modal-foot';

    const resetBtn = document.createElement('button');
    resetBtn.className = 'orc-btn-sub';
    resetBtn.textContent = '위치 초기화';
    resetBtn.addEventListener('click', function () {
      savePos(null);
      applyPos(null);
      toast('위젯 위치를 우상단으로 되돌렸어요');
    });

    function commit() {
      settings.apiKey = keyInput.value.trim();
      settings.intervalMin = Number(intInput.value) || 0;
      settings.lowThreshold = Math.max(0, Number(lowInput.value) || 0);
      saveSettings(settings);
    }

    const refreshBtn = document.createElement('button');
    refreshBtn.className = 'orc-btn-sub';
    refreshBtn.textContent = '지금 조회';
    refreshBtn.addEventListener('click', async function () {
      commit();
      await refresh();
      fillStatus();
    });

    const saveBtn = document.createElement('button');
    saveBtn.className = 'orc-btn-save';
    saveBtn.textContent = '저장';
    saveBtn.addEventListener('click', function () {
      commit();
      setupTimer();
      document.body.removeChild(bg);
      toast('설정을 저장했어요');
      refresh();
    });

    foot.appendChild(resetBtn);
    foot.appendChild(refreshBtn);
    foot.appendChild(saveBtn);
    modal.appendChild(foot);

    bg.appendChild(modal);
    bg.addEventListener('click', function (e) {
      if (e.target === bg) document.body.removeChild(bg);
    });
    document.body.appendChild(bg);
    keyInput.focus();
  }

  // ── 위치 적용 ──
  function applyPos(pos) {
    const widget = document.getElementById(WIDGET_ID);
    if (!widget) return;
    if (pos && typeof pos.top === 'number') {
      const maxTop = Math.max(0, window.innerHeight - 44);
      const maxLeft = Math.max(0, window.innerWidth - 44);
      const top = Math.min(Math.max(0, pos.top), maxTop);
      const left = Math.min(Math.max(0, pos.left), maxLeft);
      widget.style.top = top + 'px';
      widget.style.left = left + 'px';
      widget.style.right = 'auto';
    } else {
      widget.style.top = '8px';
      widget.style.right = '10px';
      widget.style.left = 'auto';
    }
  }

  // ── 드래그 이동 + 탭 처리 ──
  function enableInteraction(widget) {
    let dragging = false;
    let moved = false;
    let startX = 0, startY = 0;
    let originLeft = 0, originTop = 0;

    function down(x, y) {
      dragging = true;
      moved = false;
      startX = x;
      startY = y;
      const rect = widget.getBoundingClientRect();
      originLeft = rect.left;
      originTop = rect.top;
    }
    function move(x, y) {
      if (!dragging) return;
      const dx = x - startX;
      const dy = y - startY;
      if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
        moved = true;
        widget.classList.add('orc-dragging');
      }
      if (moved) {
        widget.style.left = (originLeft + dx) + 'px';
        widget.style.top = (originTop + dy) + 'px';
        widget.style.right = 'auto';
      }
    }
    function up() {
      if (!dragging) return;
      dragging = false;
      widget.classList.remove('orc-dragging');
      if (moved) {
        const rect = widget.getBoundingClientRect();
        savePos({ left: rect.left, top: rect.top });
      }
    }

    widget.addEventListener('mousedown', function (e) { down(e.clientX, e.clientY); });
    document.addEventListener('mousemove', function (e) { move(e.clientX, e.clientY); });
    document.addEventListener('mouseup', up);

    widget.addEventListener('touchstart', function (e) {
      const t = e.touches[0];
      down(t.clientX, t.clientY);
    }, { passive: true });
    document.addEventListener('touchmove', function (e) {
      if (!dragging) return;
      const t = e.touches[0];
      move(t.clientX, t.clientY);
      if (moved) e.preventDefault();
    }, { passive: false });
    document.addEventListener('touchend', up);

    widget.addEventListener('click', function (e) {
      if (moved) { moved = false; return; }
      e.stopPropagation();
      if (e.target.closest('.orc-gear')) {
        openSettings();
        return;
      }
      if (!expanded) {
        expanded = true;
        saveExpanded(true);
        render();
        refresh();
      } else {
        refresh();
      }
    });

    widget.addEventListener('contextmenu', function (e) {
      e.preventDefault();
      expanded = !expanded;
      saveExpanded(expanded);
      render();
    });

    let lastTap = 0;
    widget.querySelector('.orc-icon').addEventListener('click', function (e) {
      const now = Date.now();
      if (expanded && now - lastTap < 350) {
        expanded = false;
        saveExpanded(false);
        render();
        e.stopPropagation();
      }
      lastTap = now;
    });
  }

  // ── 위젯 생성 ──
  function buildWidget() {
    if (document.getElementById(WIDGET_ID)) return;

    const widget = document.createElement('div');
    widget.id = WIDGET_ID;
    widget.setAttribute('role', 'button');
    widget.setAttribute('aria-label', 'OpenRouter 크레딧');

    const icon = document.createElement('span');
    icon.className = 'orc-icon';
    icon.textContent = '🪙';

    const expand = document.createElement('span');
    expand.className = 'orc-expand';
    const text = document.createElement('span');
    text.className = 'orc-text';
    text.textContent = '—';
    const gear = document.createElement('span');
    gear.className = 'orc-gear';
    gear.textContent = '⚙';
    expand.appendChild(text);
    expand.appendChild(gear);

    widget.appendChild(icon);
    widget.appendChild(expand);

    document.body.appendChild(widget);

    applyPos(loadPos());
    enableInteraction(widget);
    render();
  }

  function init() {
    injectStyles();
    buildWidget();
  }

  new MutationObserver(function () {
    if (!document.getElementById(WIDGET_ID)) {
      injectStyles();
      buildWidget();
    }
  }).observe(document.documentElement, { childList: true, subtree: true });

  window.addEventListener('resize', function () {
    const pos = loadPos();
    if (pos) applyPos(pos);
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  setupTimer();
  if (settings.apiKey) refresh();
})();
