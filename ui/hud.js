/* AgyPetSquad V3 · Floating Glass HUD (HudWindow) */
(() => {
  'use strict';

  const isNativeHost = Boolean(window.chrome && window.chrome.webview);
  const inFrame = !isNativeHost && window.parent !== window;

  // ------------------------------------------------------------------ constants

  const AGENTS = ['gemini', 'codex', 'claude', 'deepseek'];
  const INFO = {
    gemini: { name: '氖基米', role: '常驻主桌宠 · 总架构师 & 验收', accent: '#9b7bff' },
    codex: { name: 'Codex', role: '后端引擎 · 核心逻辑', accent: '#6ec8ff' },
    claude: { name: 'Claude', role: '前端设计 · 视觉交互', accent: '#ff8a4c' },
    deepseek: { name: 'DeepSeek', role: '深度推理 · 算法分析', accent: '#4c8dff' },
  };
  const FULL_MODES = ['overview', 'checklist', 'settings'];
  const MODES = ['hover', 'menu', ...FULL_MODES];
  const MODE_SIZE = { checklist: { width: 580, height: 440 }, settings: { width: 472, height: 560 } };
  const overviewSize = (id) => (id === 'gemini' ? { width: 560, height: 372 } : { width: 520, height: 316 });

  const STATUS_LABELS = {
    idle: '待命', sleeping: '打盹', tired: '累了', planning: '规划中', thinking: '思考中', deepthink: '深度思考',
    reading: '读文件', working: '干活中', writing: '写代码', running: '跑命令', searching: '查资料',
    designing: '设计中', drawing: '画图中', reviewing: '验收中', delegating: '派活中', handoff: '交接中',
    asking: '等你回复', blocked: '阻塞', done: '完工', proud: '大成功',
  };
  const TASK_LABELS = { pending: '待办', in_progress: '进行中', review: '待验收', blocked: '阻塞', done: '已完成' };
  const TASK_ICON = { pending: '', in_progress: '', review: '?', blocked: '!', done: '✓' };
  const PHASE_LABELS = {
    idle: '待命', planning: '规划中', coding: '编码中', reasoning: '推理中', designing: '设计中',
    reviewing: '验收中', blocked: '阻塞', done: '完工',
  };
  const PIPELINE = [
    { label: '规划', phase: 'planning', accent: '#9b7bff' },
    { label: 'Codex', agent: 'codex', phase: 'coding', accent: '#6ec8ff' },
    { label: 'DeepSeek', agent: 'deepseek', phase: 'reasoning', accent: '#4c8dff' },
    { label: 'Claude', agent: 'claude', phase: 'designing', accent: '#ff8a4c' },
    { label: '验收', phase: 'reviewing', accent: '#9b7bff' },
    { label: '完工', phase: 'done', accent: '#4ce3a1' },
  ];
  const POSE_STATUSES = [
    'idle', 'thinking', 'deepthink', 'reading', 'writing', 'running', 'searching', 'drawing',
    'delegating', 'reviewing', 'asking', 'blocked', 'done', 'proud', 'sleeping', 'tired',
  ];
  const HANDOFF_SAMPLES = [
    ['gemini', 'codex', '召唤 Codex：实现状态机与核心 API'],
    ['codex', 'deepseek', '召唤 DeepSeek：推理边界条件与复杂度'],
    ['deepseek', 'claude', '召唤 Claude：精修 HUD 视觉与动效'],
    ['claude', 'gemini', '前端完工，提交给氖基米验收'],
  ];
  const POSE_CYCLE = ['thinking', 'writing', 'reading', 'searching', 'running', 'done'];
  const CURRENCY = { CNY: '¥', USD: '$', EUR: '€', JPY: '¥' };

  // ------------------------------------------------------------------ state

  let state = null;
  let mode = 'hover';
  let agentId = 'gemini';
  let pinned = false;
  let windowPinned = false;
  let connected = false;
  let everConnected = false;
  let settingsTab = 'look';
  let poseAgent = 'codex';
  let hovering = false;
  let sliderActive = false;
  let refreshing = false;
  let lastCompactHeight = 0;
  let lastHtml = { left: '', right: '', checklist: '', projects: '' };
  const prevWidths = new Map();
  let eventSource = null;
  let reconnectTimer = null;
  let toastTimer = null;
  let scalePostTimer = null;
  let lastScalePost = 0;

  const $ = (id) => document.getElementById(id);
  const el = {
    hud: $('hud'), tabs: $('tabs'), tabInk: $('tabInk'), conn: $('conn'), connText: $('connText'),
    btnRefresh: $('btnRefresh'), btnPin: $('btnPin'), btnClose: $('btnClose'), projects: $('projects'),
    btnArrange: $('btnArrange'), btnWinPin: $('btnWinPin'),
    compact: $('compact'), compactAvatar: $('compactAvatar'), compactName: $('compactName'), compactStatus: $('compactStatus'),
    compactRefresh: $('compactRefresh'), compactQuotas: $('compactQuotas'), contextMenu: $('contextMenu'),
    menuProject: $('menuProject'), menuProjectName: $('menuProjectName'), menuProjectProgress: $('menuProjectProgress'),
    menuProjectDot: $('menuProjectDot'), menuDemoIcon: $('menuDemoIcon'), menuDemoLabel: $('menuDemoLabel'),
    menuSummonIcon: $('menuSummonIcon'), menuSummonLabel: $('menuSummonLabel'), menuDismiss: $('menuDismiss'), menuPin: $('menuPin'),
    ovLeft: $('ovLeft'), ovRight: $('ovRight'), checklist: $('viewChecklist'),
    subtabs: $('subtabs'), scaleReadout: $('scaleReadout'), scalePresets: $('scalePresets'), scaleSlider: $('scaleSlider'),
    agentCards: $('agentCards'), modeSeg: $('modeSeg'), dismissInput: $('dismissInput'), ambientToggle: $('ambientToggle'),
    windowPinBtn: $('windowPinBtn'), keyHint: $('keyHint'), keyInput: $('keyInput'), keySave: $('keySave'), keyClear: $('keyClear'),
    noteInput: $('noteInput'), noteSave: $('noteSave'), handoffGrid: $('handoffGrid'), poseAgents: $('poseAgents'), poseGrid: $('poseGrid'),
    toast: $('toast'),
  };

  const channel = 'BroadcastChannel' in window ? new BroadcastChannel('agy-pet-squad') : null;

  // ------------------------------------------------------------------ utils

  function esc(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  const isAgent = (id) => AGENTS.includes(id);
  const avatar = (id) => `/assets/characters/${isAgent(id) ? id : 'gemini'}/avatar.webp`;
  const nameOf = (id) => INFO[id]?.name || String(id || '');
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

  function toMs(t) {
    if (t === null || t === undefined || t === '') return NaN;
    if (typeof t === 'number') return t < 1e12 ? t * 1000 : t;
    if (/^\d+$/.test(String(t))) return toMs(Number(t));
    return Date.parse(t);
  }

  function fmtReset(t) {
    const ms = toMs(t);
    if (!Number.isFinite(ms)) return '';
    const diff = ms - Date.now();
    if (diff <= 0) return '即将重置';
    const mins = Math.ceil(diff / 60000);
    if (mins < 60) return `${mins}m 后重置`;
    const h = Math.floor(mins / 60);
    if (h < 24) return `${h}h ${mins % 60}m 后重置`;
    return `${Math.floor(h / 24)}d ${h % 24}h 后重置`;
  }

  function fmtDuration(start, end) {
    const s = toMs(start);
    if (!Number.isFinite(s)) return '';
    const e = end ? toMs(end) : Date.now();
    if (!Number.isFinite(e) || e < s) return '';
    const sec = Math.floor((e - s) / 1000);
    if (sec < 60) return `${sec}s`;
    const m = Math.floor(sec / 60);
    if (m < 60) return `${m}m ${String(sec % 60).padStart(2, '0')}s`;
    return `${Math.floor(m / 60)}h ${m % 60}m`;
  }

  function fmtClock(t) {
    const ms = toMs(t);
    if (!Number.isFinite(ms)) return '';
    return new Date(ms).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' });
  }

  function level(remaining) {
    if (remaining === null) return 'mute';
    if (remaining >= 50) return 'ok';
    if (remaining >= 20) return 'warn';
    return 'bad';
  }

  /** Normalizes the DeepSeek balance shapes used by the sidecar and the shared service. */
  function balances(q) {
    const raw = q?.balances ?? q?.balance_infos ?? q?.balanceInfos;
    const entries = Array.isArray(raw) ? raw.map((b) => [b?.currency, b]) : Object.entries(raw || {});
    const list = entries.map(([currency, b]) => ({
      currency,
      total: b && typeof b === 'object' ? (b.totalBalance ?? b.total_balance ?? b.total) : b,
      granted: b?.granted ?? b?.grantedBalance ?? b?.granted_balance,
      toppedUp: b?.toppedUp ?? b?.toppedUpBalance ?? b?.topped_up_balance,
    }));
    return list.filter((b) => b.currency && b.total !== undefined && b.total !== null && b.total !== '');
  }

  function money(b) {
    const n = Number(b.total);
    const amount = Number.isFinite(n) ? n.toFixed(2) : String(b.total);
    return { sym: CURRENCY[String(b.currency).toUpperCase()] || '', amount, currency: String(b.currency).toUpperCase() };
  }

  function bar(key, pct, cls = '', thin = false) {
    const p = clamp(Number(pct) || 0, 0, 100);
    const prev = prevWidths.has(key) ? prevWidths.get(key) : 0;
    return `<div class="track${thin ? ' thin' : ''}"><div class="fill ${cls}" data-key="${esc(key)}" data-w="${p.toFixed(1)}" style="width:${prev}%"></div></div>`;
  }

  function animateBars(root) {
    const fills = root.querySelectorAll('.fill[data-w]');
    if (!fills.length) return;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      fills.forEach((f) => {
        f.style.width = `${f.dataset.w}%`;
        prevWidths.set(f.dataset.key, Number(f.dataset.w));
      });
    }));
  }

  /** Replaces innerHTML only when changed, keeping scroll position and animating meters. */
  function patch(node, key, html) {
    if (lastHtml[key] === html) return;
    lastHtml[key] = html;
    const scrollers = [node, ...node.querySelectorAll('.scroll')].map((n) => n.scrollTop);
    node.innerHTML = html;
    [node, ...node.querySelectorAll('.scroll')].forEach((n, i) => { if (scrollers[i]) n.scrollTop = scrollers[i]; });
    animateBars(node);
    tickLive();
  }

  function toast(text, err = false) {
    el.toast.textContent = text;
    el.toast.classList.toggle('err', err);
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('show'), 1800);
  }

  // ------------------------------------------------------------------ host bridge

  function post(payload) {
    if (isNativeHost) {
      try { window.chrome.webview.postMessage(JSON.stringify(payload)); } catch { /* bridge gone */ }
    } else if (inFrame) {
      try { window.parent.postMessage({ ...payload, __agyHud: true }, location.origin); } catch { /* detached */ }
    }
  }

  function emitStatus(open = true) {
    channel?.postMessage({ type: 'hudStatus', open, mode, agentId, pinned });
  }

  function handleOpenHud(msg) {
    const wasHidden = document.visibilityState === 'hidden' || !el.hud.dataset.opened;
    if (MODES.includes(msg.mode)) mode = msg.mode;
    if (isAgent(msg.agentId)) agentId = msg.agentId;
    pinned = mode === 'menu' || (mode !== 'hover' && Boolean(msg.pinned));
    if (mode === 'settings' && agentId !== 'gemini') poseAgent = agentId;
    lastCompactHeight = 0;
    el.hud.dataset.opened = '1';
    if (wasHidden) {
      el.hud.classList.remove('enter');
      void el.hud.offsetWidth;
      el.hud.classList.add('enter');
    }
    render();
    emitStatus(true);
  }

  /**
   * hostState { isNativeHost, pinned, windowPinned, hudPinned }:
   * `windowPinned` (falls back to legacy `pinned`) is the global topmost flag for every pet,
   * `hudPinned` is whether this HUD stays open when the pointer leaves.
   */
  function handleHostState(msg) {
    const win = typeof msg.windowPinned === 'boolean' ? msg.windowPinned : (typeof msg.pinned === 'boolean' ? msg.pinned : null);
    if (win !== null && win !== windowPinned) {
      windowPinned = win;
      syncWindowPin();
    }
    if (typeof msg.hudPinned === 'boolean' && msg.hudPinned !== pinned) {
      pinned = msg.hudPinned;
      renderBar();
      emitStatus(document.visibilityState !== 'hidden' && Boolean(el.hud.dataset.opened));
    }
  }

  function handleHostMessage(msg) {
    if (msg?.type === 'openHud') handleOpenHud(msg);
    else if (msg?.type === 'hostState') handleHostState(msg);
  }

  // Register BEFORE announcing readiness so the first openHud is never lost.
  if (window.chrome?.webview) {
    window.chrome.webview.addEventListener('message', (ev) => {
      let msg = ev.data;
      if (typeof msg === 'string') { try { msg = JSON.parse(msg); } catch { return; } }
      handleHostMessage(msg);
    });
  }
  window.addEventListener('message', (ev) => {
    if (ev.origin !== location.origin) return;
    let msg = ev.data;
    if (typeof msg === 'string') { try { msg = JSON.parse(msg); } catch { return; } }
    if (msg && !msg.__agyHud) handleHostMessage(msg);
  });
  post({ type: 'hudReady' });

  function setHover(next) {
    if (hovering === next) return;
    hovering = next;
    post({ type: 'hudHover', hovering: next });
  }
  document.documentElement.addEventListener('mouseenter', () => setHover(true));
  document.documentElement.addEventListener('mouseleave', () => setHover(false));
  document.addEventListener('mousemove', () => { if (!hovering) setHover(true); }, { passive: true });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      // The host force-closes (and unpins) the HUD by hiding the window.
      hovering = false;
      pinned = false;
      delete el.hud.dataset.opened;
      emitStatus(false);
      renderBar();
    }
  });

  channel?.addEventListener('message', (ev) => {
    const msg = ev.data || {};
    if (msg.type === 'hostState' && typeof msg.pinned === 'boolean') {
      windowPinned = msg.pinned;
      syncWindowPin();
    } else if (msg.type === 'petHello') {
      emitStatus(document.visibilityState !== 'hidden' && Boolean(el.hud.dataset.opened));
    }
  });
  channel?.postMessage({ type: 'hudHello' });

  function setMode(next) {
    if (!FULL_MODES.includes(next)) return;
    mode = next;
    pinned = true;
    if (next === 'settings' && agentId !== 'gemini') poseAgent = agentId;
    post({ type: 'hudMode', mode, pinned, ...(next === 'overview' ? overviewSize(agentId) : MODE_SIZE[next]) });
    render();
    emitStatus(true);
  }

  function setAgent(next) {
    if (!isAgent(next) || next === agentId) return;
    const before = overviewSize(agentId);
    agentId = next;
    const after = overviewSize(agentId);
    if (mode === 'overview' && (before.width !== after.width || before.height !== after.height)) {
      post({ type: 'hudResize', ...after });
    }
    render();
    emitStatus(true);
  }

  // ------------------------------------------------------------------ api

  async function api(path, body = {}, { quiet = false, okText = '' } = {}) {
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.ok === false) throw new Error(data?.error || `HTTP ${res.status}`);
      if (data?.state) applyState(data.state);
      if (okText) toast(okText);
      return data;
    } catch (err) {
      if (!quiet) toast(`操作失败：${String(err.message || err).slice(0, 40)}`, true);
      return null;
    }
  }

  async function bootstrap() {
    try {
      const res = await fetch('/api/state', { cache: 'no-store' });
      if (res.ok) {
        applyState(await res.json());
        setConn(true);
      }
    } catch { setConn(false); }
    connect();
  }

  function connect() {
    clearTimeout(reconnectTimer);
    eventSource?.close();
    try { eventSource = new EventSource('/api/events'); } catch { setConn(false); return; }
    eventSource.addEventListener('state', (ev) => {
      setConn(true);
      try { applyState(JSON.parse(ev.data)); } catch { /* malformed frame */ }
    });
    eventSource.addEventListener('open', () => setConn(true));
    eventSource.addEventListener('error', () => {
      setConn(false);
      if (eventSource.readyState === EventSource.CLOSED) reconnectTimer = setTimeout(connect, 3000);
    });
  }

  function setConn(live) {
    connected = live;
    if (live) everConnected = true;
    el.conn.classList.toggle('live', live);
    el.conn.classList.toggle('off', !live && everConnected);
    el.connText.textContent = live ? '在线' : (everConnected ? '重连中' : '连接中');
    el.conn.title = live ? '实时同步中' : '与本地服务断开，正在重连…';
  }

  function applyState(next) {
    if (!next || typeof next !== 'object') return;
    state = next;
    render();
  }

  // ------------------------------------------------------------------ render: shell

  function render() {
    el.hud.dataset.mode = mode;
    el.hud.dataset.agent = mode === 'checklist' ? 'gemini' : agentId;
    el.compact.hidden = FULL_MODES.includes(mode);
    if (!el.compact.hidden) {
      renderCompact();
      return;
    }
    renderBar();
    if (mode === 'overview') renderOverview();
    else if (mode === 'checklist') renderChecklist();
    else renderSettings();
  }

  function renderBar() {
    el.tabs.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.mode === mode));
    positionInk();
    el.btnPin.classList.toggle('on', pinned);
    el.btnPin.title = pinned ? '已钉住 · 点击取消（移开鼠标会自动收起）' : '钉住 HUD（移开鼠标也不关闭）';
    syncRefresh();
    syncWindowPin();
    renderProjects();
  }

  function renderCompact() {
    const menu = mode === 'menu';
    const a = state?.agents?.[agentId] || {};
    const status = a.status || 'idle';
    const src = avatar(agentId);
    if (el.compactAvatar.getAttribute('src') !== src) {
      el.compactAvatar.classList.remove('broken');
      el.compactAvatar.src = src;
    }
    el.compactName.textContent = a.name || nameOf(agentId);
    el.compactStatus.className = `badge ${statusClass(status)}`;
    el.compactStatus.textContent = STATUS_LABELS[status] || status;
    el.compactRefresh.hidden = el.compactQuotas.hidden = menu;
    el.contextMenu.hidden = !menu;
    if (menu) renderMenu();
    else {
      syncRefresh();
      patch(el.compactQuotas, 'compactQuotas', compactQuotas());
    }
    reportCompactSize();
  }

  function reportCompactSize() {
    if (el.compact.hidden || !el.hud.dataset.opened) return;
    // Match the shell's 3px inset and 1px border on both edges.
    const menu = mode === 'menu';
    const height = Math.max(menu ? 1 : 124, el.compact.scrollHeight + 8);
    if (height === lastCompactHeight) return;
    lastCompactHeight = height;
    post({ type: 'hudResize', width: menu ? 228 : 244, height });
  }

  function renderMenu() {
    const project = state?.activeProject;
    const projectName = project?.name || project?.id;
    const phase = state?.workflow?.phase || 'idle';
    const tasks = state?.tasks || [];
    el.menuProject.hidden = !projectName;
    el.menuProject.title = el.menuProjectName.textContent = projectName || '';
    el.menuProjectDot.className = `pdot ${projectDot(phase)}`;
    el.menuProjectProgress.textContent = tasks.length ? `${tasks.filter((t) => t.status === 'done').length}/${tasks.length}` : '';
    const demo = state?.demoRunning;
    el.menuDemoIcon.textContent = demo ? '⏹' : '▶';
    el.menuDemoLabel.textContent = demo ? '停止演示' : '演示协作';
    const crowd = hasCompanions();
    el.menuSummonIcon.textContent = crowd ? '🌙' : '✦';
    el.menuSummonLabel.textContent = crowd ? '只留氖基米' : '召唤全员集合';
    el.menuDismiss.hidden = agentId === 'gemini';
    syncWindowPin();
  }

  function hasCompanions() {
    return (state?.visibleAgents || []).some((id) => isAgent(id) && id !== 'gemini');
  }

  function compactQuotas() {
    const quotas = state?.quotas;
    if (agentId === 'deepseek') {
      const q = quotas?.deepseek;
      const balance = balances(q)[0];
      const amount = (value) => {
        const b = money({ currency: balance.currency, total: value });
        return b.sym ? `${b.sym}${b.amount}` : `${b.currency} ${b.amount}`;
      };
      const status = q?.status === 'unconfigured' ? '未配置 API Key'
        : q?.status === 'ok' ? (q.available === false ? '不可用' : '可用') : '暂无数据';
      const details = balance
        ? [['赠金', balance.granted], ['充值', balance.toppedUp]]
          .filter(([, value]) => num(value) !== null).map(([label, value]) => `${label} ${amount(value)}`).join(' · ')
        : '';
      return compactQuotaRow('账户余额', balance ? amount(balance.total) : '暂无数据', q?.low ? 'bad' : balance ? 'ok' : 'mute')
        + compactQuotaRow('赠金 / 状态', status, q?.status === 'ok' ? (q.available === false ? 'bad' : 'ok') : 'mute',
          details ? `<span>${esc(details)}</span>` : '');
    }
    if (agentId === 'gemini') {
      const q = quotas?.gemini;
      if (q?.fiveHour || q?.sevenDay) {
        return compactMeter('gemini-5h', 'Gemini 5h', q.fiveHour)
          + compactMeter('gemini-7d', 'Gemini 7d', q.sevenDay);
      }
      const metrics = q?.rows?.filter((row) => Number.isFinite(row.remainingPercent)).slice(0, 2);
      if (metrics?.length) return metrics.map((row, i) => compactMeter(`gemini-metric-${i}`, row.label, row)).join('');
      const phase = state?.workflow?.phase;
      const taskStatus = q?.totalTasks > 0 ? `进行中 ${q.activeTasks} · 完成 ${q.doneTasks}/${q.totalTasks}`
        : PHASE_LABELS[phase] || '待命';
      const project = q?.projectName || state?.activeProject?.name || state?.activeProjectId || '默认项目';
      const note = q?.note?.trim() || '官方暂未开放百分比接口';
      return compactQuotaRow('Gemini 配额', 'Antigravity 托管', 'ok', `<span>${esc(note)}</span>`)
        + compactQuotaRow('当前项目主控', taskStatus, 'ok', `<span>项目：${esc(project)}</span>`);
    }
    const quota = quotas?.[agentId];
    return compactMeter(`${agentId}-5h`, '5h 窗口', quota?.fiveHour)
      + compactMeter(`${agentId}-7d`, '7d 周窗口', quota?.sevenDay);
  }

  function compactQuotaRow(label, value, cls, sub = '') {
    return `<div class="compact-quota">
      <div class="meter-top"><span class="meter-label">${esc(label)}</span><strong class="meter-val ${cls}">${esc(value)}</strong></div>
      <div class="meter-sub">${sub}</div>
    </div>`;
  }

  function compactMeter(key, label, quotaWindow) {
    const remaining = remainingPercent(quotaWindow);
    if (remaining === null) return compactQuotaRow(label, '暂无数据', 'mute', '<div class="track thin"></div>');
    const p = clamp(remaining, 0, 100);
    const cls = level(p);
    const reset = quotaWindow?.resetsAt ?? quotaWindow?.resetAt ?? '';
    return compactQuotaRow(label, `${Math.round(p)}%`, cls,
      `${bar(`compact-${key}`, p, cls, true)}<span data-reset-at="${esc(reset)}">${esc(fmtReset(reset))}</span>`);
  }

  function positionInk() {
    const on = el.tabs.querySelector('.tab.on');
    if (!on) return;
    el.tabInk.style.left = `${on.offsetLeft}px`;
    el.tabInk.style.width = `${on.offsetWidth}px`;
  }

  function projectList() {
    if (!state) return [];
    const list = Array.isArray(state.projects) ? state.projects.filter((p) => p && p.id) : [];
    if (list.length) return list;
    const ap = state.activeProject;
    if (!ap?.id) return [];
    const tasks = Array.isArray(state.tasks) ? state.tasks : [];
    return [{
      ...ap, phase: state.workflow?.phase || 'idle', taskCount: tasks.length,
      doneCount: tasks.filter((t) => t.status === 'done').length, activeAgents: state.visibleAgents || [],
    }];
  }

  function projectDot(phase) {
    return phase === 'done' ? 'done' : phase === 'blocked' ? 'blocked' : phase === 'idle' ? '' : 'live';
  }

  function renderProjects() {
    let html;
    if (!state) {
      html = '<span class="skel" style="width:120px;height:24px"></span><span class="skel" style="width:80px;height:24px"></span>';
    } else {
      const list = projectList();
      const activeId = state.activeProjectId || state.activeProject?.id;
      html = list.map((p) => {
        const phase = p.phase || 'idle';
        const dot = projectDot(phase);
        const total = num(p.taskCount) ?? 0;
        const done = num(p.doneCount) ?? 0;
        const stack = (Array.isArray(p.activeAgents) ? p.activeAgents : []).filter((a) => isAgent(a) && a !== 'gemini').slice(0, 3);
        const tip = [p.name || p.id, PHASE_LABELS[phase] || phase, p.workspacePath || ''].filter(Boolean).join(' · ');
        return `<button class="proj${p.id === activeId ? ' on' : ''}" data-project="${esc(p.id)}" title="${esc(tip)}">
          <i class="pdot ${dot}"></i><span class="pname">${esc(p.name || p.id)}</span>
          ${stack.length ? `<span class="pstack">${stack.map((a) => `<img src="${avatar(a)}" alt="">`).join('')}</span>` : ''}
          ${total ? `<span class="pcount">${done}/${total}</span>` : ''}
        </button>`;
      }).join('') || '<span class="hint" style="align-self:center">尚未检测到项目 · 在 Antigravity 中打开工作区即可自动出现</span>';
      const follow = state.autoFollowProject !== false;
      html += `<button class="follow${follow ? ' on' : ''}" data-follow title="跟随 Antigravity 当前窗口自动切换项目"><span class="knob"></span>自动跟随</button>`;
    }
    if (lastHtml.projects !== html) {
      lastHtml.projects = html;
      const x = el.projects.scrollLeft;
      el.projects.innerHTML = html;
      el.projects.scrollLeft = x;
    }
  }

  // ------------------------------------------------------------------ render: overview

  function loadingCol() {
    return '<div class="skel" style="height:44px"></div><div class="skel" style="height:62px"></div><div class="skel" style="height:62px"></div>';
  }

  function renderOverview() {
    if (!state) {
      patch(el.ovLeft, 'left', loadingCol());
      patch(el.ovRight, 'right', loadingCol());
      return;
    }
    patch(el.ovLeft, 'left', agentHeader(agentId) + quotaHtml(agentId));
    patch(el.ovRight, 'right', agentId === 'gemini' ? checklistCompact() : agentProgress(agentId));
  }

  function agentHeader(id) {
    const a = state.agents?.[id] || {};
    const status = a.status || 'idle';
    const visible = (state.visibleAgents || []).includes(id);
    const cls = statusClass(status);
    const switcher = AGENTS.map((x) => {
      const away = !(state.visibleAgents || []).includes(x);
      return `<button class="${x === id ? 'on' : ''}${away ? ' away' : ''}" data-agent="${x}" style="--a:${INFO[x].accent}" title="查看 ${esc(nameOf(x))}${away ? '（未出场）' : ''}"><img src="${avatar(x)}" alt=""></button>`;
    }).join('');
    return `<div class="ahead">
      <img class="avatar" src="${avatar(id)}" alt="">
      <div class="ahead-main">
        <div class="ahead-name">${esc(a.name || nameOf(id))}<span class="badge ${cls}">${esc(STATUS_LABELS[status] || status)}</span></div>
        <div class="ahead-role">${esc(a.role || INFO[id].role)}${!visible && id !== 'gemini' ? ' · 未出场' : ''}</div>
      </div>
    </div>
    <div class="switcher">${switcher}</div>`;
  }

  function statusClass(status) {
    if (status === 'blocked') return 'bad';
    if (status === 'asking') return 'warn';
    if (status === 'done' || status === 'proud') return 'ok';
    return ['idle', 'sleeping', 'tired'].includes(status) ? 'mute' : 'live';
  }

  function remainingPercent(w) {
    const used = num(w?.usedPercent);
    return num(w?.remainingPercent) ?? (used === null ? null : 100 - used);
  }

  function windowMeter(key, title, w) {
    const rem = remainingPercent(w);
    if (rem === null) {
      return `<div class="card meter"><div class="meter-top"><span class="meter-label">${esc(title)}</span><span class="meter-val mute" style="font-size:13px;color:var(--text-3)">暂无数据</span></div></div>`;
    }
    const r = clamp(rem, 0, 100);
    const lv = level(r);
    const reset = w?.resetsAt ?? w?.resetAt;
    return `<div class="card meter">
      <div class="meter-top"><span class="meter-label">${esc(title)}</span><span class="meter-val ${lv}">${Math.round(r)}<small>% 剩余</small></span></div>
      ${bar(key, r, lv)}
      <div class="meter-sub"><span>已用 ${Math.round(100 - r)}%</span><span data-reset-at="${esc(reset ?? '')}">${esc(fmtReset(reset))}</span></div>
    </div>`;
  }

  function quotaError(id, q, fallback) {
    const msg = q?.error || q?.statusText || q?.message || q?.hint || fallback;
    return `<div class="empty"><span class="em-title">额度暂不可读</span><span>${esc(msg)}</span>
      <button class="btn small" data-act="refresh">↻ 重新读取</button></div>`;
  }

  function quotaHtml(id) {
    const q = state.quotas?.[id];
    if (!q) return `<div class="sec-title">额度</div><div class="skel" style="height:70px"></div><div class="skel" style="height:70px"></div>`;

    if (id === 'codex' || id === 'claude') {
      const ok = q.status === 'ok' || (q.available && (q.fiveHour || q.sevenDay));
      if (!ok) return `<div class="sec-title">额度</div>${quotaError(id, q, id === 'codex' ? '未找到 ~/.codex 会话里的额度记录' : '请确认 Claude 本地登录有效')}`;
      const chips = id === 'codex'
        ? [['方案', (q.planType || '').toUpperCase()], ['模型', q.model], ['推理', q.reasoningEffort]]
        : [['订阅', (q.subscriptionType || '').toUpperCase()], ['状态', q.statusText]];
      return `<div class="sec-title">额度余量 <em>${id === 'codex' ? 'Codex CLI' : 'Claude Code'}</em></div>
        ${windowMeter(`${id}-5h`, '5 小时窗口', q.fiveHour)}
        ${windowMeter(`${id}-7d`, '7 天周窗口', q.sevenDay)}
        <div class="meta">${chips.filter(([, v]) => v).map(([k, v]) => `<span class="chip">${esc(k)}<b>${esc(v)}</b></span>`).join('')}</div>`;
    }

    if (id === 'deepseek') {
      const list = balances(q);
      if (q.status === 'pending') {
        return `<div class="sec-title">账户余额</div><div class="skel" style="height:88px"></div><div class="hint">正在查询官方余额…</div>`;
      }
      if (q.status === 'unconfigured' || (!list.length && q.status !== 'ok' && !state.settings?.hasDeepseekApiKey)) {
        return `<div class="sec-title">账户余额</div>
          <div class="empty"><span class="glyph">🔑</span><span class="em-title">尚未配置 DeepSeek API Key</span>
          <span>${esc(q.hint || '填入 Key 后即可实时查看官方余额（只读 Balance API，不消耗 Token）。')}</span>
          <button class="btn primary small" data-act="config-key">去配置 API Key</button></div>`;
      }
      if (q.status !== 'ok' && !list.length) return `<div class="sec-title">账户余额</div>${quotaError(id, q, '余额接口暂不可用')}`;
      const [main, ...rest] = list.map(money);
      const hero = main
        ? `<div class="card accent balance-hero${q.low ? ' low' : ''}">
            <span class="cur">${esc(main.currency)} 余额</span>
            <span class="amt"><small>${esc(main.sym)}</small>${esc(main.amount)}</span>
            ${rest.length ? `<span class="alt">${rest.map((b) => `${esc(b.currency)} ${esc(b.sym)}${esc(b.amount)}`).join(' · ')}</span>` : ''}
          </div>`
        : `<div class="card accent balance-hero"><span class="cur">账户</span><span class="amt" style="font-size:20px">${esc(q.summary || (q.available ? '可用' : '不可用'))}</span></div>`;
      return `<div class="sec-title">账户余额 <em>官方 Balance API</em></div>${hero}
        ${q.low ? '<div class="note" style="border-left-color:var(--bad)">⚠ 余额偏低，记得投喂大肥鱼～</div>' : ''}
        <div class="meta"><span class="chip">状态<b>${q.available === false ? '不可用' : '可用'}</b></span><span class="chip">不耗 Token</span></div>`;
    }

    // Gemini · Antigravity lead
    const tasks = state.tasks || [];
    const done = tasks.filter((t) => t.status === 'done').length;
    const companions = (state.visibleAgents || []).filter((x) => x !== 'gemini').length;
    const phase = state.workflow?.phase || 'idle';
    const metrics = Array.isArray(q.metrics) ? q.metrics.filter((m) => m && m.percent !== undefined && m.percent !== null && m.label !== '已完成任务') : [];
    const windows = q.fiveHour || q.sevenDay ? `<div class="sec-title">Gemini 配额</div>
      ${windowMeter('gemini-5h', 'Gemini 5 小时窗口', q.fiveHour)}
      ${windowMeter('gemini-7d', 'Gemini 7 天周窗口', q.sevenDay)}` : '';
    return `${windows}<div class="card accent">
        <div class="wf-head"><span class="wf-title">${esc(q.label || 'Antigravity 主控')}</span><span class="badge ${phase === 'idle' ? 'mute' : phase === 'done' ? 'ok' : phase === 'blocked' ? 'bad' : 'live'}">${esc(PHASE_LABELS[phase] || phase)}</span></div>
        <dl class="kv" style="margin:7px 0 0">
          <dt>项目</dt><dd title="${esc(state.activeProject?.workspacePath || '')}">${esc(state.activeProject?.name || state.activeProjectId || '—')}</dd>
          <dt>任务</dt><dd>${done} / ${tasks.length}</dd>
          <dt>出场搭档</dt><dd>${companions} 位</dd>
          <dt>交接</dt><dd>${(state.handoffs || []).length} 次</dd>
        </dl>
        ${metrics.map((m, i) => `<div class="meter" style="margin-top:7px"><div class="meter-sub"><span>${esc(m.label)}</span><span>${esc(m.value ?? `${Math.round(m.percent)}%`)}</span></div>${bar(`gm-${i}`, m.percent, level(num(m.percent)), true)}</div>`).join('')}
      </div>
      ${q.note || state.settings?.geminiQuotaNote ? `<div class="note">${esc(q.note || state.settings.geminiQuotaNote)}</div>` : ''}
      <div class="sec-title">全队弹药</div>
      <div class="card ammo">${ammoRows()}</div>`;
  }

  function ammoRows() {
    const rows = [];
    for (const id of ['codex', 'claude']) {
      const w = state.quotas?.[id]?.fiveHour;
      const rem = remainingPercent(w);
      const lv = level(rem);
      rows.push(`<div class="ammo-row" title="${esc(nameOf(id))} 5h 窗口${rem !== null ? ` · ${esc(fmtReset(w?.resetsAt))}` : ''}">
        <img src="${avatar(id)}" alt=""><span class="an">${esc(nameOf(id))} 5h</span>
        ${rem !== null ? bar(`ammo-${id}`, rem, lv, true) : '<div class="track thin"></div>'}
        <span class="av ${lv}">${rem !== null ? `${Math.round(rem)}%` : '—'}</span></div>`);
    }
    const dq = state.quotas?.deepseek;
    const b = balances(dq).map(money)[0];
    const dv = b ? `${b.sym}${b.amount}` : dq?.status === 'unconfigured' ? '未配置' : '—';
    rows.push(`<div class="ammo-row"><img src="${avatar('deepseek')}" alt=""><span class="an">DeepSeek</span>
      <span class="hint">${dq?.low ? '余额偏低' : b ? b.currency : ''}</span>
      <span class="av ${b ? (dq?.low ? 'bad' : 'ok') : 'mute'}">${esc(dv)}</span></div>`);
    return rows.join('');
  }

  function workflowCard(compact) {
    const tasks = state.tasks || [];
    const done = tasks.filter((t) => t.status === 'done').length;
    const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
    const wf = state.workflow || {};
    const phase = wf.phase || 'idle';
    const title = wf.title || (phase === 'idle' ? '暂无进行中的工作流' : '当前工作流');
    return `<div class="card accent">
      <div class="wf-head">
        <span class="wf-title" title="${esc(title)}">${esc(title)}</span>
        <span class="wf-pct">${pct}<small>%</small></span>
      </div>
      <div class="wf-bar">${bar(compact ? 'wf-c' : 'wf-full', pct, phase === 'done' ? 'ok' : '')}</div>
      ${pipeline(phase)}
      ${!compact && wf.startedAt ? `<div class="meter-sub" style="margin-top:6px"><span>${done}/${tasks.length} 项完成</span><span>已用时 <span data-start="${esc(wf.startedAt)}" data-end="${esc(wf.finishedAt || '')}">${esc(fmtDuration(wf.startedAt, wf.finishedAt))}</span></span></div>` : ''}
    </div>`;
  }

  function pipeline(phase) {
    // Only companions that take part in this workflow get a step; an idle stage shows the full default flow.
    const since = Date.parse(state.workflow?.startedAt || '') || 0;
    const joined = new Set([
      ...(state.tasks || []).map((t) => t.assignee),
      ...(state.handoffs || []).filter((h) => Date.parse(h.timestamp) >= since).flatMap((h) => [h.from, h.to]),
      ...PIPELINE.filter((s) => s.agent && (s.phase === phase || state.agents?.[s.agent]?.summoned)).map((s) => s.agent),
    ]);
    const steps = PIPELINE.filter((s) => !s.agent || phase === 'idle' || joined.has(s.agent));
    const idx = steps.findIndex((s) => s.phase === phase);
    const blocked = phase === 'blocked';
    return `<div class="pipeline">${steps.map((s, i) => {
      const cls = idx === -1 ? '' : i < idx || (phase === 'done' && i === idx) ? 'done' : i === idx ? 'now' : '';
      const sep = i < steps.length - 1 ? '<span class="sep">›</span>' : '';
      return `<span class="step ${blocked ? '' : cls}" style="--step:${s.accent}">${cls === 'done' && !blocked ? '✓ ' : ''}${esc(s.label)}</span>${sep}`;
    }).join('')}</div>${blocked ? '<div class="note" style="margin-top:6px;border-left-color:var(--bad)">⚠ 工作流阻塞中，等待处理</div>' : ''}`;
  }

  function taskRow(t, withAvatar) {
    const st = TASK_LABELS[t.status] ? t.status : 'pending';
    const who = isAgent(t.assignee) ? t.assignee : 'gemini';
    const live = st === 'in_progress' || st === 'review';
    const dur = fmtDuration(t.startedAt, t.finishedAt);
    return `<div class="task" data-status="${st}" title="${esc(t.title)}${t.detail ? `\n${esc(t.detail)}` : ''}">
      ${withAvatar ? `<img class="t-av" src="${avatar(who)}" alt="" style="--a:${INFO[who].accent}">` : `<span class="t-ic">${TASK_ICON[st]}</span>`}
      <div class="t-main">
        <div class="t-title">${esc(t.title || t.id)}</div>
        <div class="t-sub">${withAvatar ? `<span>${esc(nameOf(who))}</span>` : ''}${t.detail ? `<span class="t-detail">${esc(t.detail)}</span>` : ''}</div>
      </div>
      <div class="t-right">
        <span class="badge st ${st}">${esc(TASK_LABELS[st])}</span>
        ${t.startedAt ? `<span class="t-dur" ${live ? `data-start="${esc(t.startedAt)}" data-end="${esc(t.finishedAt || '')}"` : ''}>⏱ ${esc(dur)}</span>` : ''}
      </div>
    </div>`;
  }

  function handoffRow(h) {
    const from = isAgent(h.from) ? h.from : 'gemini';
    const to = isAgent(h.to) ? h.to : 'gemini';
    return `<div class="hand" style="--a:${INFO[to].accent}">
      <div class="hand-top"><img src="${avatar(from)}" alt="">${esc(nameOf(from))}<span class="arrow">➜</span><img src="${avatar(to)}" alt="">${esc(nameOf(to))}<time>${esc(fmtClock(h.timestamp))}</time></div>
      <div class="hand-msg">${esc(h.summary || '交接阶段成果')}${h.artifact ? ` · <span style="color:var(--text-3)">${esc(h.artifact)}</span>` : ''}</div>
    </div>`;
  }

  function sortedTasks(list) {
    const order = { in_progress: 0, review: 1, blocked: 2, pending: 3, done: 4 };
    return [...list].sort((a, b) => (order[a.status] ?? 5) - (order[b.status] ?? 5));
  }

  function checklistCompact() {
    const tasks = state.tasks || [];
    const handoffs = (state.handoffs || []).slice(-3).reverse();
    let html = workflowCard(true);
    html += `<div class="sec-title">完整任务清单 <em>${tasks.filter((t) => t.status === 'done').length}/${tasks.length}</em></div>`;
    html += tasks.length
      ? `<div class="tasks">${sortedTasks(tasks).map((t) => taskRow(t, true)).join('')}</div>`
      : `<div class="empty center"><span class="glyph">🗒️</span><span class="em-title">还没有任务清单</span><span>给氖基米派个活，或去「设置与试玩」跑一遍 4-AI 演示</span><button class="btn small primary" data-act="demo">▶ 试玩演示</button></div>`;
    if (handoffs.length) html += `<div class="sec-title">最近交接</div><div class="timeline">${handoffs.map(handoffRow).join('')}</div>`;
    return html;
  }

  function agentProgress(id) {
    const a = state.agents?.[id] || {};
    const status = a.status || 'idle';
    const tasks = (state.tasks || []).filter((t) => t.assignee === id);
    const current = tasks.find((t) => t.id === a.currentTaskId) || tasks.find((t) => t.status === 'in_progress' || t.status === 'review');
    const handoffs = (state.handoffs || []).filter((h) => h.from === id || h.to === id).slice(-3).reverse();
    const visible = (state.visibleAgents || []).includes(id);
    const enabled = state.settings?.enabledAgents?.[id] !== false;
    const dismissAt = toMs(a.autoDismissAt || a.dismissAt);
    const working = !['idle', 'sleeping', 'done', 'proud', 'tired'].includes(status);

    let html = `<div class="card accent">
      <div class="wf-head"><span class="sec-title" style="margin:0">当前动态</span>
        <span class="badge ${working ? 'live' : visible ? 'info' : 'mute'}">${visible ? (a.pinnedSummon ? '已召唤 · 常驻' : '已召唤') : '休息中'}</span></div>
      <div class="spot-act">${esc(a.activity || (visible ? '随时待命～' : '在后台休息，有活随时叫我'))}</div>
      ${current ? `<div class="spot-task">📌 <b>${esc(current.title)}</b></div>` : ''}
      ${visible && Number.isFinite(dismissAt) && dismissAt > Date.now() && !a.pinnedSummon ? `<div class="meter-sub" style="margin-top:6px"><span>空闲后自动退场</span><span data-countdown="${dismissAt}"></span></div>` : ''}
      ${a.source === 'session-watcher' ? '<div class="hint" style="margin-top:4px">· 来自本地 CLI 会话的实时活动</div>' : ''}
    </div>`;

    html += `<div class="sec-title">负责的任务 <em>${tasks.filter((t) => t.status === 'done').length}/${tasks.length}</em></div>`;
    html += tasks.length
      ? `<div class="tasks">${sortedTasks(tasks).map((t) => taskRow(t, false)).join('')}</div>`
      : `<div class="empty" style="padding:9px 11px">暂未分配专属任务</div>`;
    if (handoffs.length) html += `<div class="sec-title">相关交接</div><div class="timeline">${handoffs.map(handoffRow).join('')}</div>`;

    html += `<div class="actions">
      ${enabled
        ? `<button class="btn primary small" data-act="summon-pose">${visible ? '✦ 切换姿势' : '✨ 召唤出场'}</button>
           <button class="btn small" data-act="dismiss" ${visible ? '' : 'disabled'}>☾ 先退下休息</button>`
        : `<button class="btn small" data-act="enable">已在设置中隐藏 · 点此启用</button>`}
    </div>`;
    return html;
  }

  // ------------------------------------------------------------------ render: checklist

  function renderChecklist() {
    if (!state) {
      patch(el.checklist, 'checklist', `<div class="cl-top"><div class="skel" style="height:70px"></div></div><div class="cl-body"><div class="cl-tasks">${loadingCol()}</div></div>`);
      return;
    }
    const tasks = state.tasks || [];
    const handoffs = (state.handoffs || []).slice(-8).reverse();
    const groups = { live: [], pending: [], done: [] };
    for (const t of sortedTasks(tasks)) {
      if (t.status === 'done') groups.done.push(t);
      else if (t.status === 'pending') groups.pending.push(t);
      else groups.live.push(t);
    }
    const section = (title, list) => (list.length
      ? `<div class="sec-title">${esc(title)} <em>${list.length}</em></div><div class="tasks">${list.map((t) => taskRow(t, true)).join('')}</div>` : '');
    const body = tasks.length
      ? section('进行中', groups.live) + section('待办', groups.pending) + section('已完成', groups.done)
      : `<div class="empty center" style="margin-top:6px"><span class="glyph">🗒️</span><span class="em-title">「${esc(state.activeProject?.name || '当前项目')}」还没有任务清单</span>
          <span>在 Antigravity 中让氖基米拆解需求，或先试玩一遍召唤演示</span><button class="btn small primary" data-act="demo">▶ 4-AI 召唤演示</button></div>`;
    const side = `<div class="sec-title">全队弹药</div><div class="card ammo">${ammoRows()}</div>
      <div class="sec-title">交接时间线 <em>${(state.handoffs || []).length}</em></div>
      ${handoffs.length ? `<div class="timeline">${handoffs.map(handoffRow).join('')}</div>` : '<div class="hint">还没有跨 AI 交接</div>'}`;
    patch(el.checklist, 'checklist', `<div class="cl-top">${workflowCard(false)}</div>
      <div class="cl-body"><div class="cl-tasks scroll">${body}</div><div class="cl-side scroll">${side}</div></div>`);
  }

  // ------------------------------------------------------------------ render: settings

  function buildStaticSettings() {
    el.handoffGrid.innerHTML = HANDOFF_SAMPLES.map(([from, to], i) => `<button class="hbtn" data-handoff="${i}">
      <img src="${avatar(from)}" alt="">${esc(nameOf(from))}<span class="arrow">➜</span><img src="${avatar(to)}" alt="">${esc(nameOf(to))}</button>`).join('');
    el.poseGrid.innerHTML = POSE_STATUSES.map((s) => `<button data-pose="${s}">${esc(STATUS_LABELS[s] || s)}</button>`).join('');
  }

  function renderSettings() {
    el.subtabs.querySelectorAll('.subtab').forEach((b) => b.classList.toggle('on', b.dataset.stab === settingsTab));
    document.querySelectorAll('.spane').forEach((p) => p.classList.toggle('on', p.dataset.spane === settingsTab));
    const s = state?.settings || {};

    if (!sliderActive && Number.isFinite(Number(s.petScale))) showScale(Number(s.petScale));

    const enabled = s.enabledAgents || {};
    el.agentCards.innerHTML = AGENTS.map((id) => {
      const on = id === 'gemini' || enabled[id] !== false;
      return `<button class="acard${on ? ' on' : ''}${id === 'gemini' ? ' locked' : ''}" data-toggle-agent="${id}" style="--a:${INFO[id].accent}" ${id === 'gemini' ? 'aria-disabled="true" title="氖基米是常驻主桌宠，始终显示"' : `title="${on ? '点击隐藏' : '点击启用'} ${esc(nameOf(id))}"`}>
        ${id === 'gemini' ? '<span class="lock">🔒</span>' : ''}
        <img src="${avatar(id)}" alt=""><b>${esc(nameOf(id))}</b><small>${id === 'gemini' ? '常驻' : on ? '已启用' : '已隐藏'}</small></button>`;
    }).join('');

    const cm = s.companionMode === 'always' ? 'always' : 'summon';
    el.modeSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.companion === cm));
    if (document.activeElement !== el.dismissInput && Number.isFinite(Number(s.autoDismissSec))) el.dismissInput.value = String(Math.round(Number(s.autoDismissSec)));
    el.ambientToggle.checked = s.ambientEnabled !== false;
    el.keyHint.textContent = s.deepseekKeySource === 'env' ? '✓ 来自环境变量 DEEPSEEK_API_KEY'
      : s.hasDeepseekApiKey ? '✓ 已保存在本机（明文）' : '未配置 · 也可用环境变量 DEEPSEEK_API_KEY';
    el.keyHint.style.color = s.hasDeepseekApiKey ? 'var(--ok)' : '';
    el.keyClear.disabled = !s.hasDeepseekApiKey || s.deepseekKeySource === 'env';
    if (document.activeElement !== el.noteInput && typeof s.geminiQuotaNote === 'string' && el.noteInput.dataset.dirty !== '1') el.noteInput.value = s.geminiQuotaNote;
    syncWindowPin();

    const demoBtn = document.querySelector('[data-play="demo"]');
    if (demoBtn) {
      demoBtn.classList.toggle('running', Boolean(state?.demoRunning));
      demoBtn.textContent = state?.demoRunning ? '■ 停止演示' : '▶ 4-AI 召唤全流程演示';
    }

    el.poseAgents.innerHTML = AGENTS.map((id) => `<button class="${id === poseAgent ? 'on' : ''}" data-pose-agent="${id}" style="--a:${INFO[id].accent}"><img src="${avatar(id)}" alt="">${esc(nameOf(id))}</button>`).join('');
    const cur = state?.agents?.[poseAgent]?.status;
    el.poseGrid.querySelectorAll('button').forEach((b) => b.classList.toggle('cur', b.dataset.pose === cur));
  }

  function syncWindowPin() {
    el.windowPinBtn.classList.toggle('on', windowPinned);
    el.windowPinBtn.textContent = windowPinned ? '📌 已开启 · 全局置顶' : '关闭 · 贴附 Antigravity';
    el.btnWinPin.classList.toggle('on', windowPinned);
    el.btnWinPin.title = windowPinned ? '全队已全局置顶 · 点击改为贴附 Antigravity' : '全队始终全局置顶';
    el.menuPin.setAttribute('aria-pressed', String(windowPinned));
  }

  function toggleWindowPin() {
    windowPinned = !windowPinned;
    syncWindowPin();
    post({ type: 'setWindowPin', pinned: windowPinned });
    toast(windowPinned ? '📌 全队始终置顶' : '跟随 Antigravity 窗口层级');
  }

  function arrangePets() {
    post({ type: 'arrangePets' });
    el.btnArrange.classList.remove('fired');
    void el.btnArrange.offsetWidth;
    el.btnArrange.classList.add('fired');
    toast('⊞ 全员排好队，回到氖基米身边～');
  }

  function showScale(scale) {
    const s = clamp(Math.round(scale * 100) / 100, 0.7, 2.6);
    el.scaleSlider.value = String(s);
    el.scaleSlider.style.setProperty('--p', `${((s - 0.7) / 1.9) * 100}%`);
    el.scaleReadout.textContent = `${Math.round(140 * s)}px · ${Math.round(s * 100)}%`;
    el.scalePresets.querySelectorAll('button').forEach((b) => b.classList.toggle('on', Math.abs(Number(b.dataset.scale) - s) < 0.026));
  }

  function previewScale(scale, commit) {
    const s = clamp(Math.round(scale * 100) / 100, 0.7, 2.6);
    showScale(s);
    channel?.postMessage({ type: 'scalePreview', scale: s });
    clearTimeout(scalePostTimer);
    const send = () => {
      lastScalePost = Date.now();
      api('/api/settings', { petScale: s }, { quiet: !commit });
    };
    if (commit) send();
    else if (Date.now() - lastScalePost > 280) send();
    else scalePostTimer = setTimeout(send, 280);
  }

  // ------------------------------------------------------------------ live tickers

  function tickLive() {
    document.querySelectorAll('[data-reset-at]').forEach((n) => { n.textContent = fmtReset(n.dataset.resetAt); });
    document.querySelectorAll('[data-start]').forEach((n) => {
      const d = fmtDuration(n.dataset.start, n.dataset.end || null);
      n.textContent = n.classList.contains('t-dur') ? `⏱ ${d}` : d;
    });
    document.querySelectorAll('[data-countdown]').forEach((n) => {
      const left = Math.max(0, Math.ceil((Number(n.dataset.countdown) - Date.now()) / 1000));
      n.textContent = left ? `${left}s` : '退场中…';
    });
  }
  setInterval(() => { if (document.visibilityState !== 'hidden') tickLive(); }, 1000);

  // ------------------------------------------------------------------ events

  el.tabs.addEventListener('click', (ev) => {
    const t = ev.target.closest('.tab');
    if (t) setMode(t.dataset.mode);
  });

  el.btnPin.addEventListener('click', () => {
    pinned = !pinned;
    post({ type: 'hudPin', pinned });
    renderBar();
    emitStatus(true);
    toast(pinned ? '📍 已钉住 HUD' : 'HUD 会在鼠标移开后收起');
  });

  function closeHud() {
    pinned = false;
    post({ type: 'hudClose' });
    emitStatus(false);
  }
  el.btnClose.addEventListener('click', closeHud);
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && !ev.target.closest('input')) closeHud();
  });

  function syncRefresh() {
    for (const button of [el.btnRefresh, el.compactRefresh]) {
      button.disabled = refreshing;
      button.classList.toggle('spin', refreshing);
    }
  }

  async function refreshQuotas() {
    if (refreshing) return;
    refreshing = true;
    syncRefresh();
    await api('/api/quotas/refresh', {}, { okText: '额度已刷新' });
    refreshing = false;
    syncRefresh();
  }
  el.btnRefresh.addEventListener('click', refreshQuotas);
  el.compactRefresh.addEventListener('click', refreshQuotas);

  el.contextMenu.addEventListener('click', (ev) => {
    const button = ev.target.closest('button');
    if (!button) return;
    if (button.dataset.panel) {
      setMode(button.dataset.panel);
      return;
    }
    switch (button.dataset.action) {
      case 'demo': api(state?.demoRunning ? '/api/demo/stop' : '/api/demo/start'); break;
      case 'summon': api('/api/summon', { action: hasCompanions() ? 'dismiss_all' : 'summon_all' }); break;
      case 'dismiss': api('/api/summon', { action: 'dismiss', agentId }); break;
      case 'arrange': arrangePets(); break;
      case 'pin': toggleWindowPin(); break;
      case 'hide': post({ type: 'hide' }); break;
      default: return;
    }
    closeHud();
  });

  el.projects.addEventListener('click', (ev) => {
    const p = ev.target.closest('[data-project]');
    if (p) {
      if (p.dataset.project !== state?.activeProjectId) api('/api/project/select', { projectId: p.dataset.project }, { okText: `已切换到 ${p.querySelector('.pname')?.textContent || ''}` });
      return;
    }
    if (ev.target.closest('[data-follow]')) {
      const next = !(state?.autoFollowProject !== false);
      api('/api/project/select', { autoFollow: next }, { okText: next ? '自动跟随 Antigravity 窗口' : '已锁定当前项目' });
    }
  });
  el.projects.addEventListener('wheel', (ev) => {
    if (Math.abs(ev.deltaY) > Math.abs(ev.deltaX)) {
      el.projects.scrollLeft += ev.deltaY;
      ev.preventDefault();
    }
  }, { passive: false });

  // Delegated actions inside rendered views
  document.querySelector('.views').addEventListener('click', (ev) => {
    const sw = ev.target.closest('.switcher [data-agent]');
    if (sw) { setAgent(sw.dataset.agent); return; }
    const act = ev.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    const a = state?.agents?.[agentId] || {};
    switch (act) {
      case 'refresh': el.btnRefresh.click(); break;
      case 'demo': api('/api/demo/start', {}, { okText: '▶ 演示开始，看桌宠们登场！' }); break;
      case 'config-key':
        settingsTab = 'behave';
        setMode('settings');
        setTimeout(() => el.keyInput.focus(), 60);
        break;
      case 'enable':
        api('/api/settings', { enabledAgents: { [agentId]: true } }, { okText: `已启用 ${nameOf(agentId)}` });
        break;
      case 'dismiss':
        api('/api/summon', { action: 'dismiss', agentId }, { okText: `${nameOf(agentId)} 去休息啦` });
        break;
      case 'summon-pose': {
        const visible = (state?.visibleAgents || []).includes(agentId);
        if (!visible) {
          api('/api/summon', { action: 'summon', agentId, status: 'thinking', activity: '收到召唤，马上就位！' }, { okText: `✨ 召唤 ${nameOf(agentId)}` });
        } else {
          const status = POSE_CYCLE[(POSE_CYCLE.indexOf(a.status) + 1) % POSE_CYCLE.length];
          api('/api/agent', { agentId, status, activity: `换个姿势：${STATUS_LABELS[status] || status}` });
        }
        break;
      }
      default: break;
    }
  });

  el.subtabs.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-stab]');
    if (!b) return;
    settingsTab = b.dataset.stab;
    renderSettings();
  });

  el.scalePresets.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-scale]');
    if (b) previewScale(Number(b.dataset.scale), true);
  });
  el.scaleSlider.addEventListener('pointerdown', () => { sliderActive = true; });
  el.scaleSlider.addEventListener('input', () => previewScale(Number(el.scaleSlider.value), false));
  el.scaleSlider.addEventListener('change', () => {
    sliderActive = false;
    previewScale(Number(el.scaleSlider.value), true);
  });
  window.addEventListener('pointerup', () => { sliderActive = false; });

  el.agentCards.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-toggle-agent]');
    if (!b || b.dataset.toggleAgent === 'gemini') return;
    const id = b.dataset.toggleAgent;
    const on = state?.settings?.enabledAgents?.[id] !== false;
    api('/api/settings', { enabledAgents: { [id]: !on } }, { okText: `${nameOf(id)} ${on ? '已隐藏' : '已启用'}` });
  });

  el.modeSeg.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-companion]');
    if (b) api('/api/settings', { companionMode: b.dataset.companion }, { okText: b.dataset.companion === 'always' ? '全员常驻陪伴' : '有活才召唤出场' });
  });

  function commitDismiss() {
    const raw = Math.round(Number(el.dismissInput.value));
    const sec = Number.isFinite(raw) ? clamp(raw, 0, 86400) : 15;
    el.dismissInput.value = String(sec);
    if (sec !== Number(state?.settings?.autoDismissSec)) {
      api('/api/settings', { autoDismissSec: sec }, { okText: sec ? `空闲 ${sec}s 后退场` : '搭档会一直留到手动退下' });
    }
  }
  el.dismissInput.addEventListener('change', commitDismiss);
  el.dismissInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') el.dismissInput.blur(); });
  document.querySelector('.stepper').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-step]');
    if (!b) return;
    el.dismissInput.value = String(clamp((Number(el.dismissInput.value) || 0) + Number(b.dataset.step), 0, 86400));
    commitDismiss();
  });

  el.ambientToggle.addEventListener('change', () => {
    api('/api/settings', { ambientEnabled: el.ambientToggle.checked }, { okText: el.ambientToggle.checked ? '✨ 日常小动作已开启' : '已关闭日常小动作' });
  });

  el.windowPinBtn.addEventListener('click', toggleWindowPin);
  el.btnWinPin.addEventListener('click', toggleWindowPin);
  el.btnArrange.addEventListener('click', arrangePets);
  el.btnArrange.addEventListener('animationend', () => el.btnArrange.classList.remove('fired'));

  el.keySave.addEventListener('click', async () => {
    const key = el.keyInput.value.trim();
    if (!key) { el.keyInput.focus(); return; }
    el.keyInput.value = '';
    await api('/api/settings', { deepseekApiKey: key }, { okText: '🔑 Key 已保存，正在查询余额…' });
  });
  el.keyInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') el.keySave.click(); });
  el.keyClear.addEventListener('click', () => {
    el.keyInput.value = '';
    api('/api/settings', { deepseekApiKey: '' }, { okText: '已清除 DeepSeek Key' });
  });

  el.noteInput.addEventListener('input', () => { el.noteInput.dataset.dirty = '1'; });
  const saveNote = async () => {
    await api('/api/settings', { geminiQuotaNote: el.noteInput.value.trim() }, { okText: '备注已保存' });
    delete el.noteInput.dataset.dirty;
  };
  el.noteSave.addEventListener('click', saveNote);
  el.noteInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') saveNote(); });

  document.querySelector('.play-grid').addEventListener('click', (ev) => {
    const p = ev.target.closest('[data-play]')?.dataset.play;
    if (p === 'demo') {
      if (state?.demoRunning) api('/api/demo/stop', {}, { okText: '演示已停止' });
      else api('/api/demo/start', {}, { okText: '▶ 演示开始，看桌宠们登场！' });
    } else if (p === 'rally') api('/api/summon', { action: 'rally' }, { okText: '✨ 全员集合！' });
    else if (p === 'solo') api('/api/summon', { action: 'solo' }, { okText: '🐱 只留氖基米' });
    else if (p === 'arrange') arrangePets();
    else if (p === 'reset') api('/api/reset', {}, { okText: '↺ 当前项目已重置' });
  });

  el.handoffGrid.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-handoff]');
    if (!b) return;
    const [from, to, summary] = HANDOFF_SAMPLES[Number(b.dataset.handoff)];
    api('/api/handoff', { from, to, summary }, { okText: `${nameOf(from)} ➜ ${nameOf(to)}` });
  });

  el.poseAgents.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-pose-agent]');
    if (!b) return;
    poseAgent = b.dataset.poseAgent;
    renderSettings();
  });

  el.poseGrid.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-pose]');
    if (!b) return;
    const status = b.dataset.pose;
    const activity = `动作试玩：${STATUS_LABELS[status] || status}`;
    const visible = (state?.visibleAgents || []).includes(poseAgent);
    if (poseAgent !== 'gemini' && !visible && status !== 'idle') {
      api('/api/summon', { action: 'summon', agentId: poseAgent, status, activity });
    } else {
      api('/api/agent', { agentId: poseAgent, status, activity });
    }
  });

  // Hide broken images gracefully (e.g. a custom avatar was removed).
  document.addEventListener('error', (ev) => {
    if (ev.target instanceof HTMLImageElement) ev.target.classList.add('broken');
  }, true);

  window.addEventListener('resize', positionInk);
  document.fonts?.ready.then(positionInk).catch(() => {});
  new ResizeObserver(reportCompactSize).observe(el.compact);

  // ------------------------------------------------------------------ boot

  buildStaticSettings();
  if (!isNativeHost && !inFrame) {
    // Standalone tab (e.g. http://127.0.0.1:17892/hud.html): show a usable overview immediately.
    mode = 'overview';
    el.hud.dataset.opened = '1';
  }
  render();
  bootstrap();
})();
