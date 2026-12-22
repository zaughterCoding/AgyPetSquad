/* AgyPetSquad V3 · Pure Transparent Pet Stage (MainWindow) */
(() => {
  'use strict';

  const isNativeHost = Boolean(window.chrome && window.chrome.webview);

  // ------------------------------------------------------------------ constants

  const AGENTS = ['gemini', 'codex', 'claude', 'deepseek'];
  const INFO = {
    gemini: { name: '氖基米', accent: '#9b7bff' },
    codex: { name: 'Codex', accent: '#6ec8ff' },
    claude: { name: 'Claude', accent: '#ff8a4c' },
    deepseek: { name: 'DeepSeek', accent: '#4c8dff' },
  };

  // Must mirror the CSS custom properties in styles.css.
  const LAYOUT = { slot: 154, fig: 144, headroom: 60, plate: 30, dock: 36, padX: 8, padB: 4, minWidth: 228 };
  const HUD = {
    hover: { width: 244, height: 132 },
    checklist: { width: 580, height: 440 },
    settings: { width: 460, height: 520 },
  };

  const STATUS_LABELS = {
    idle: '待命', sleeping: '打盹', tired: '累了', planning: '规划中', thinking: '思考中', deepthink: '深度思考',
    reading: '读文件', working: '干活中', writing: '写代码', running: '跑命令', searching: '查资料',
    designing: '设计中', drawing: '画图中', reviewing: '验收中', delegating: '派活中', handoff: '交接中',
    asking: '等你回复', blocked: '阻塞', done: '完工', proud: '大成功',
  };
  const STATUS_TAG = {
    planning: '✦ 规划', thinking: '💭 思考', deepthink: '🌊 深思', reading: '📖 读档', writing: '</> 编码',
    working: '</> 干活', running: '⚡ 执行', searching: '🔍 搜索', designing: '✎ 设计', drawing: '✎ 绘图',
    reviewing: '🔍 验收', delegating: '✨ 派活', handoff: '✉ 交接', asking: '❓ 等你', blocked: '⚠ 阻塞',
    done: '★ 完工', proud: '👑 大成功',
  };
  const STATUS_TO_POSE = {
    idle: 'idle', sleeping: 'sleeping', tired: 'tired', planning: 'thinking', thinking: 'thinking',
    deepthink: 'deepthink', reading: 'reading', writing: 'writing', working: 'writing', running: 'running',
    searching: 'searching', designing: 'drawing', drawing: 'drawing', reviewing: 'reading',
    delegating: 'delegating', handoff: 'delegating', asking: 'asking', blocked: 'oops', done: 'happy', proud: 'proud',
  };
  const RESTING = new Set(['idle', 'sleeping', 'tired']);

  const AMBIENT_POSES = {
    gemini: ['float', 'hum', 'stretch', 'idle2', 'idle3', 'slack'],
    codex: ['idle2', 'idle3', 'hum', 'stretch', 'clawd'],
    claude: ['clawd', 'idle2', 'idle3', 'hum', 'stretch'],
    deepseek: ['eat', 'slack', 'idle2', 'idle3', 'stretch', 'float'],
  };
  const PLAYFUL_POSES = ['happy', 'hum', 'float', 'stretch', 'proud', 'asking', 'clawd', 'eat'];

  const PAT_FALLBACK = {
    gemini: ['呼噜呼噜…', '再摸一下喵', '嘿嘿，耳朵好痒～'],
    codex: ['……别摸角。', '哼，就一下。'],
    claude: ['嘿嘿…', '（蹭蹭）'],
    deepseek: ['嘿嘿～', '（尾巴啪嗒啪嗒）'],
  };
  const AMBIENT_REMARKS = {
    gemini: [
      '（尾巴轻轻摇晃）主人今天打算先做哪块呀？',
      '反重力漂浮中…感觉极其轻松呢，喵～',
      '主人好久没摸小猫的头啦，悄悄扯扯衣角…',
      '有新需求直接丢给我，我来拆清单派活！',
      '（耳朵抖了抖）一切平稳运行中，随时待命喵～',
      '哼哼～♪ 有我在，多 AI 协作稳稳的！',
    ],
    codex: ['核心逻辑和边界测试交给我。', '（整理龙翼）随时准备接管后端。', '先把接口契约理顺，联调才不会翻车。', '少一点废话，多一点验证。'],
    claude: ['（抱紧 Clawd）差 1px 我都看得出来哦～', '在构思更舒服的配色和动效节奏…', '界面要像水晶一样通透才好看呀～'],
    deepseek: ['（偷偷扒一口白饭）难啃的算法题随时叫我！', '摸鱼五分钟…就五分钟！', '让我潜到问题最深处想想…咕噜咕噜～'],
  };
  const CELEBRATION_LINES = {
    gemini: ['✦ 大功告成喵 ✦ 快摸摸小猫的头夸夸我！', '全套验收通过！这次配合得超丝滑～', '好耶！又拿下一个里程碑 ✨'],
    codex: ['完成。测试全绿。', '搞定，收工回巢。', '零报错交付。'],
    claude: ['搞定啦～快看看这次的画面质感！', '全部完成！满意的话夸我一下呀～'],
    deepseek: ['推理大成功！可以再加一碗白饭吗～', '搞定！大肥鱼立大功啦！'],
  };
  const BANTER = [
    ['gemini', '队友们今天状态怎么样喵？', 'codex', '……测试全绿，别担心。'],
    ['claude', '这个阴影再柔一点会更好看～', 'gemini', '听设计师的喵！'],
    ['deepseek', '我又想到一个更优的解法…', 'codex', '先写个单测证明一下。'],
    ['gemini', '谁偷吃了我的小鱼干？', 'deepseek', '（嘴边还有饭粒）不、不是我…'],
    ['codex', 'Claude，你的 CSS 又多了 300 行。', 'claude', '那是艺术，Codex 你不懂～'],
  ];

  // ------------------------------------------------------------------ dom

  const $ = (id) => document.getElementById(id);
  const ui = {
    root: $('root'), stage: $('stage'), lane: $('lane'), dock: $('dock'), grip: $('grip'),
    beam: $('beam'), beamGlow: $('beamGlow'), beamPath: $('beamPath'), beamDash: $('beamDash'), beamSparks: $('beamSparks'),
    beamGrad: $('beamGrad'), beamFrom: $('beamFrom'), beamTo: $('beamTo'),
    btnProject: $('btnProject'), projDot: $('projDot'), projName: $('projName'), projProg: $('projProg'),
    btnDemo: $('btnDemo'), btnRally: $('btnRally'), btnChecklist: $('btnChecklist'), btnSettings: $('btnSettings'),
    btnPin: $('btnPin'), btnHide: $('btnHide'),
    studio: $('studio'), studioSize: $('studioSize'), previewHud: $('previewHud'), hudFrame: $('hudFrame'), studioToast: $('studioToast'),
  };

  // ------------------------------------------------------------------ state

  let state = null;
  let manifest = null;
  let files = {};
  let connected = false;
  let petScale = 1.45;
  let scaleOverrideUntil = 0;
  let ambientEnabled = true;
  let pinnedWindow = false;
  let anchorRight = true;
  let anchorBottom = true;
  let lastSizeKey = '';
  let lastBeamKey = '';
  let hoverId = null;
  let hoverTimer = null;
  let renderQueued = false;
  const timers = new Set();
  const hudView = { open: false, mode: null, agentId: null, pinned: false };

  // Ambient life
  const fx = {
    pat: new Map(), // id -> { text, until }
    remark: new Map(), // id -> { text, until, user, alert }
    pose: new Map(), // id -> { pose, until }
    celebrate: new Map(), // id -> until
  };
  let lastActivityAt = Date.now();
  const sessionStartedAt = Date.now();
  let stretchReminders = 0;
  let greeted = false;
  let wasNapping = false;
  const quotaWarned = new Set();
  let celebrationKey = '';
  let prevTaskStatus = new Map();
  let prevPhase = null;

  const channel = 'BroadcastChannel' in window ? new BroadcastChannel('agy-pet-squad') : null;

  // ------------------------------------------------------------------ helpers

  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const isAgent = (id) => AGENTS.includes(id);
  const nameOf = (id) => state?.agents?.[id]?.name || INFO[id]?.name || id;
  const toMs = (t) => (typeof t === 'number' ? (t < 1e12 ? t * 1000 : t) : Date.parse(t));

  function later(fn, ms) {
    const t = setTimeout(() => { timers.delete(t); fn(); }, ms);
    timers.add(t);
    return t;
  }

  function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      renderStage();
    });
  }
  const renderAt = (until) => later(scheduleRender, Math.max(16, until - Date.now() + 20));

  // Single coalesced timer for countdown/roll-call refreshes so renders never fan out into timer chains.
  let tickTimer = null;
  let tickAt = Infinity;
  function scheduleTick(at) {
    if (tickTimer && tickAt <= at) return;
    clearTimeout(tickTimer);
    tickAt = at;
    tickTimer = setTimeout(() => {
      tickTimer = null;
      tickAt = Infinity;
      scheduleRender();
    }, Math.max(16, at - Date.now() + 20));
  }

  function napping() {
    return ambientEnabled && Date.now() - lastActivityAt >= 8 * 60 * 1000;
  }

  function touch() {
    const wasAsleep = napping();
    lastActivityAt = Date.now();
    if (wasAsleep) wakeUp();
  }

  function wakeUp() {
    for (const [id, p] of fx.pose) if (p.pose === 'sleeping') fx.pose.delete(id);
    if (ambientEnabled && visibleAgents().includes('gemini')) say('gemini', pick(['嗯…？主人回来啦～（揉眼睛）', '喵！我、我没睡着！', '（伸懒腰）睡饱啦，继续干活！']), { pose: 'stretch', ms: 4200 });
    scheduleRender();
  }

  function say(id, text, { ms = 5600, pose = null, user = false, alert = false } = {}) {
    if (!text) return;
    const until = Date.now() + ms;
    fx.remark.set(id, { text, until, user, alert });
    if (pose) fx.pose.set(id, { pose, until: until + 400 });
    renderAt(until + 450);
    scheduleRender();
  }

  // ------------------------------------------------------------------ host bridge

  function postHost(payload) {
    if (isNativeHost) {
      try { window.chrome.webview.postMessage(JSON.stringify(payload)); } catch { /* bridge closing */ }
    } else {
      previewHost(payload);
    }
  }

  function openHud(mode, agentId, extra = {}) {
    const msg = { type: 'openHud', mode, agentId, pinned: false, ...HUD[mode], ...extra };
    hudView.open = true;
    hudView.mode = mode;
    hudView.agentId = agentId;
    hudView.pinned = msg.pinned;
    postHost(msg);
    syncDock();
  }

  function closeHud(force) {
    if (force) Object.assign(hudView, { open: false, pinned: false });
    postHost({ type: 'closeHud', force });
    syncDock();
  }

  function toggleHudMode(mode, agentId = 'gemini') {
    if (hudView.open && hudView.mode === mode) closeHud(true);
    else openHud(mode, agentId, { pinned: true });
  }

  function applyHostState(d) {
    if (typeof d.pinned === 'boolean') pinnedWindow = d.pinned;
    const prevRight = anchorRight;
    if (typeof d.anchorRight === 'boolean') anchorRight = d.anchorRight;
    if (typeof d.anchorBottom === 'boolean') anchorBottom = d.anchorBottom;
    ui.root.classList.toggle('dock-right', anchorRight);
    ui.root.classList.toggle('dock-left', !anchorRight);
    ui.root.classList.toggle('dock-bottom', anchorBottom);
    ui.root.classList.toggle('dock-top', !anchorBottom);
    channel?.postMessage({ type: 'hostState', pinned: pinnedWindow });
    syncDock();
    if (prevRight !== anchorRight) renderStage();
  }

  window.addEventListener('pet-host-event', (ev) => {
    const d = ev.detail || {};
    if (d.type === 'hostState') applyHostState(d);
  });

  channel?.addEventListener('message', (ev) => {
    const msg = ev.data || {};
    if (msg.type === 'hudStatus') {
      hudView.open = Boolean(msg.open);
      hudView.mode = msg.mode || null;
      hudView.agentId = msg.agentId || null;
      hudView.pinned = Boolean(msg.pinned) && hudView.open;
      syncDock();
    } else if (msg.type === 'scalePreview' && Number.isFinite(Number(msg.scale))) {
      scaleOverrideUntil = Date.now() + 2500;
      applyScale(Number(msg.scale));
    } else if (msg.type === 'hudHello') {
      channel.postMessage({ type: 'hostState', pinned: pinnedWindow });
    }
  });

  // ------------------------------------------------------------------ browser preview host emulator

  const pv = { open: false, ready: false, pinned: false, hovering: false, closeRequested: false, timer: null, msg: null, width: 520, height: 316 };

  function previewHost(p) {
    switch (p.type) {
      case 'openHud':
        clearTimeout(pv.timer);
        pv.open = true;
        pv.closeRequested = false;
        if (typeof p.pinned === 'boolean') pv.pinned = p.pinned;
        if (p.width > 0 && p.height > 0) { pv.width = p.width; pv.height = p.height; }
        pv.msg = { type: 'openHud', mode: p.mode, agentId: p.agentId, pinned: pv.pinned, width: pv.width, height: pv.height };
        ui.previewHud.hidden = false;
        ui.previewHud.classList.remove('closing');
        layoutPreviewHud();
        deliverPreview();
        break;
      case 'closeHud': previewClose(p.force === true); break;
      case 'setPin':
        applyHostState({ pinned: Boolean(p.pinned) });
        studioToast(p.pinned ? '📌 原生模式下：全队始终置顶' : '原生模式下：贴附 Antigravity 窗口层级');
        break;
      case 'hide':
        previewClose(true);
        ui.root.style.visibility = 'hidden';
        studioToast('已隐藏（原生模式从托盘唤回）· 2 秒后恢复预览');
        later(() => { ui.root.style.visibility = ''; }, 2000);
        break;
      case 'arrangePets': studioToast('⊞ 原生模式下：全员滑回氖基米身边排好队'); break;
      case 'dragStart': studioToast('拖动只在原生悬浮窗中生效 ✋'); break;
      case 'resizePet':
        ui.root.style.setProperty('--win-w', `${p.width}px`);
        ui.root.style.setProperty('--win-h', `${p.height}px`);
        ui.studioSize.textContent = `${p.width} × ${p.height}`;
        later(layoutPreviewHud, 320);
        break;
      default: break;
    }
  }

  function deliverPreview() {
    if (pv.ready && pv.open && pv.msg) {
      pv.msg.pinned = pv.pinned;
      pv.msg.width = pv.width;
      pv.msg.height = pv.height;
      ui.hudFrame.contentWindow?.postMessage(pv.msg, location.origin);
    }
  }

  function previewClose(force) {
    if (!pv.open) return;
    if (force) {
      clearTimeout(pv.timer);
      pv.open = false;
      pv.pinned = false;
      pv.hovering = false;
      pv.closeRequested = false;
      ui.previewHud.classList.add('closing');
      later(() => { if (!pv.open) ui.previewHud.hidden = true; }, 180);
      Object.assign(hudView, { open: false, pinned: false });
      syncDock();
    } else if (!pv.pinned) {
      pv.closeRequested = true;
      if (!pv.hovering) {
        clearTimeout(pv.timer);
        pv.timer = setTimeout(() => { if (!pv.hovering && !pv.pinned) previewClose(true); }, 150);
      }
    }
  }

  function layoutPreviewHud() {
    if (isNativeHost || !pv.open) return;
    const r = ui.root.getBoundingClientRect();
    const w = Math.min(pv.width, window.innerWidth - 16);
    const h = Math.min(pv.height, window.innerHeight - 16);
    let left = anchorRight ? r.right - w : r.left;
    let top = r.top - h - 8;
    const compact = pv.msg.mode === 'hover' || pv.msg.mode === 'menu';
    const side = anchorRight ? r.left - w - 8 : r.right + 8;
    const otherSide = anchorRight ? r.right + 8 : r.left - w - 8;
    const fits = (x) => x >= 8 && x + w <= window.innerWidth - 8;
    if (compact && (fits(side) || fits(otherSide))) {
      left = fits(side) ? side : otherSide;
      top = r.top + (r.height - h) / 2;
    }
    top = clamp(top, 8, window.innerHeight - h - 8);
    left = clamp(left, 8, window.innerWidth - w - 8);
    Object.assign(ui.previewHud.style, { left: `${left}px`, top: `${top}px`, width: `${w}px`, height: `${h}px` });
  }

  if (!isNativeHost) {
    window.addEventListener('message', (ev) => {
      if (ev.origin !== location.origin || ev.source !== ui.hudFrame.contentWindow) return;
      const m = ev.data || {};
      switch (m.type) {
        case 'hudReady': pv.ready = true; deliverPreview(); break;
        case 'hudMode':
          if (!pv.open) break;
          pv.msg.mode = m.mode;
          if (m.pinned) {
            pv.pinned = hudView.pinned = true;
            clearTimeout(pv.timer);
          }
          if (m.width > 0 && m.height > 0) { pv.width = m.width; pv.height = m.height; }
          layoutPreviewHud();
          break;
        case 'hudResize':
          if (m.width > 0 && m.height > 0) { pv.width = m.width; pv.height = m.height; layoutPreviewHud(); }
          break;
        case 'hudHover':
          pv.hovering = Boolean(m.hovering);
          if (pv.hovering) clearTimeout(pv.timer);
          else if (pv.closeRequested && !pv.pinned) previewClose(false);
          break;
        case 'hudPin':
          pv.pinned = Boolean(m.pinned);
          if (pv.pinned) clearTimeout(pv.timer);
          else if (pv.closeRequested && !pv.hovering) previewClose(false);
          break;
        case 'hudClose': previewClose(true); break;
        case 'setWindowPin': previewHost({ type: 'setPin', pinned: Boolean(m.pinned) }); break;
        case 'arrangePets': previewHost({ type: 'arrangePets' }); break;
        case 'hide':
        case 'hidePets': previewHost({ type: 'hide' }); break;
        default: break;
      }
    });
    document.addEventListener('pointerdown', () => {
      if (pv.open && pv.msg.mode === 'menu') previewClose(true);
    });
    window.addEventListener('resize', layoutPreviewHud);
  }

  let studioToastTimer = null;
  function studioToast(text) {
    if (isNativeHost) return;
    ui.studioToast.textContent = text;
    ui.studioToast.hidden = false;
    clearTimeout(studioToastTimer);
    studioToastTimer = setTimeout(() => { ui.studioToast.hidden = true; }, 2200);
  }

  // ------------------------------------------------------------------ sizing

  function visibleAgents() {
    const raw = state && Array.isArray(state.visibleAgents) ? state.visibleAgents.filter(isAgent) : [];
    const set = new Set(raw.length ? raw : ['gemini']);
    const order = anchorRight ? ['codex', 'claude', 'deepseek', 'gemini'] : ['gemini', 'codex', 'claude', 'deepseek'];
    return order.filter((id) => set.has(id));
  }

  function applyScale(scale) {
    const s = Math.round(clamp(Number(scale) || 1.45, 0.7, 2.6) * 100) / 100;
    if (s === petScale && lastSizeKey) return;
    petScale = s;
    document.documentElement.style.setProperty('--pet-scale', String(s));
    requestPetSize();
    lastBeamKey = '';
    scheduleRender();
  }

  /** Only fires when the visible pet count or scale changes — hover/HUD never resize the pet window. */
  function requestPetSize() {
    const count = Math.max(1, visibleAgents().length);
    const key = `${count}|${petScale}`;
    if (key === lastSizeKey) return;
    lastSizeKey = key;
    const width = Math.max(LAYOUT.minWidth, Math.ceil(count * LAYOUT.slot * petScale + LAYOUT.padX * 2));
    const height = Math.ceil(LAYOUT.headroom + LAYOUT.fig * petScale + LAYOUT.plate + LAYOUT.dock + LAYOUT.padB);
    postHost({ type: 'resizePet', width, height });
  }

  // ------------------------------------------------------------------ sprites

  function spriteUrl(id, pose, status) {
    const have = new Set(files[id] || []);
    const candidates = [pose, STATUS_TO_POSE[status], 'idle'].filter(Boolean);
    if (have.size) {
      for (const c of candidates) {
        if (have.has(`${c}.png`)) return `/assets/characters/${id}/${c}.png`;
        if (have.has(`${c}.webp`)) return `/assets/characters/${id}/${c}.webp`;
      }
    }
    return `/assets/characters/${id}/${pose || 'idle'}.webp`;
  }

  function hasPose(id, pose) {
    const have = files[id];
    return !have?.length || have.includes(`${pose}.webp`) || have.includes(`${pose}.png`);
  }

  function preloadSprites() {
    for (const id of AGENTS) {
      for (const f of files[id] || []) {
        const img = new Image();
        img.decoding = 'async';
        img.src = `/assets/characters/${id}/${f}`;
      }
    }
  }

  const FAREWELL_MS = 2800;
  const VANISH_MS = 850;
  const BYE_FALLBACK = {
    gemini: ['拜拜喵～', '下次见喵！'],
    codex: ['先走了。', '回见。', '任务完成，收工回巢。'],
    claude: ['那我先下班啦～', '回头见～'],
    deepseek: ['拜拜～我先去吃饭啦！', '下次见！'],
  };
  const farewellLines = new Map();

  function lowQuota(id) {
    const q = state?.quotas?.[id];
    const rem = Number(q?.fiveHour?.remainingPercent);
    return (Number.isFinite(rem) && rem <= 15) || q?.low === true;
  }

  function dismissalInfo(id, a, now) {
    const status = a.status || 'idle';
    const dismissAt = toMs(a.autoDismissAt);
    const eligible = !a.resident && !a.pinnedSummon && Number.isFinite(dismissAt) && dismissAt > now
      && (RESTING.has(status) || status === 'done' || status === 'proud');
    if (!eligible) return { dismissAt: NaN, remaining: Infinity, leaving: false, vanishing: false };
    const remaining = dismissAt - now;
    return { dismissAt, remaining, leaving: remaining <= FAREWELL_MS, vanishing: remaining <= VANISH_MS };
  }

  function awaitingReview(id) {
    const h = state?.activeHandoff;
    const hExpires = toMs(h?.expiresAt);
    const handoffBack = Boolean(h && h.from === id && h.to === 'gemini'
      && (!Number.isFinite(hExpires) || hExpires > Date.now()));
    const hasReviewTask = Array.isArray(state?.tasks)
      && state.tasks.some((task) => task.assignee === id && task.status === 'review');
    return handoffBack || hasReviewTask;
  }

  function farewellLineFor(id, dismissAt) {
    const key = String(dismissAt || '');
    const cached = farewellLines.get(id);
    if (cached && cached.key === key) return cached.text;
    const pool = lines(id, 'bye');
    const text = pick(pool.length ? pool : BYE_FALLBACK[id] || ['拜拜～']);
    farewellLines.set(id, { key, text });
    return text;
  }

  function poseFor(id, a, now, dismissal = dismissalInfo(id, a, now)) {
    const status = a.status || 'idle';
    if ((fx.pat.get(id)?.until || 0) > now) return 'pat';
    if (dismissal.leaving) return 'bye';
    if ((fx.celebrate.get(id) || 0) > now) return 'proud';
    if (a.justSummonedUntil && toMs(a.justSummonedUntil) > now) return 'roll_call';
    const user = fx.pose.get(id);
    const userRemark = fx.remark.get(id);
    if (user && user.until > now && (RESTING.has(status) || userRemark?.user)) return user.pose;
    if (!RESTING.has(status)) {
      if (status === 'handoff' && state?.activeHandoff?.from === id && state?.activeHandoff?.to === 'gemini') {
        return 'happy';
      }
      return STATUS_TO_POSE[status] || 'idle';
    }
    if (status === 'sleeping' || napping()) return 'sleeping';
    if (awaitingReview(id)) return 'happy';
    if (status === 'tired') return 'tired';
    const workflowIdle = !state?.workflow?.phase || state.workflow.phase === 'idle';
    if (workflowIdle && lowQuota(id)) return 'tired';
    return 'idle';
  }

  // ------------------------------------------------------------------ stage rendering

  function buildSlot(id, entering) {
    const slot = document.createElement('div');
    slot.className = `slot${entering ? ' summon-enter' : ''}`;
    slot.dataset.agent = id;
    slot.innerHTML = `
      <div class="bubble"><span class="bubble-text"></span></div>
      <div class="figure">
        <div class="portal"></div>
        <div class="shadow"></div>
        <img class="sprite" alt="" draggable="false">
        <div class="fx"><span class="fx-zzz a">z</span><span class="fx-zzz b">z</span><span class="fx-zzz c">Z</span></div>
      </div>
      <div class="plate"><span class="plate-pill"><i class="dot"></i><b class="name"></b><span class="sep">·</span><span class="st"></span><span class="cd"></span></span></div>`;
    slot.querySelector('.name').textContent = nameOf(id);
    slot.querySelector('.sprite').alt = nameOf(id);
    const img = slot.querySelector('.sprite');
    img.addEventListener('error', () => {
      const fallback = `/assets/characters/${id}/idle.webp`;
      if (!img.src.endsWith(fallback)) img.src = fallback;
    });
    img.addEventListener('animationend', (ev) => { if (ev.animationName === 'pose-pop') img.classList.remove('swap'); });
    bindSlot(slot, id);
    if (entering) later(() => slot.classList.remove('summon-enter'), 950);
    return slot;
  }

  function syncRoster() {
    const ids = visibleAgents();
    const existing = new Map([...ui.lane.children].map((n) => [n.dataset.agent, n]));
    const firstPaint = existing.size === 0;
    let changed = false;
    for (const [id, node] of existing) {
      if (!ids.includes(id)) { node.remove(); changed = true; }
    }
    ids.forEach((id, i) => {
      let node = existing.get(id);
      if (!node) { node = buildSlot(id, !firstPaint); changed = true; }
      if (ui.lane.children[i] !== node) ui.lane.insertBefore(node, ui.lane.children[i] || null);
    });
    if (changed) {
      lastBeamKey = '';
      if (hoverId && !ids.includes(hoverId)) hoverId = null;
    }
    requestPetSize();
  }

  function bubbleFor(id, a, now, dismissal = dismissalInfo(id, a, now)) {
    const status = a.status || 'idle';
    const pat = fx.pat.get(id);
    if (pat && pat.until > now) return { text: pat.text, cls: 'remark' };
    const remark = fx.remark.get(id);
    if (remark && remark.until > now && remark.user) return { text: remark.text, cls: remark.alert ? 'remark alert' : 'remark' };
    if (dismissal.leaving) {
      return { tag: '👋 告别', text: farewellLineFor(id, dismissal.dismissAt), cls: 'remark' };
    }
    if (a.justSummonedUntil && toMs(a.justSummonedUntil) > now) {
      return { tag: '✨ 登场', text: a.activity && !RESTING.has(status) ? a.activity : `${nameOf(id)} 报到！` };
    }
    if ((fx.celebrate.get(id) || 0) > now && remark && remark.until > now) return { text: remark.text, cls: 'remark' };
    const handoff = state?.activeHandoff;
    if (handoff && handoff.to === id && handoff.from !== id && handoff.summary) {
      return { tag: `✉ ${nameOf(handoff.from)}`, text: handoff.summary };
    }
    if (!RESTING.has(status)) {
      const suffix = a.source === 'session-watcher' ? ' · 本地' : '';
      return { tag: STATUS_TAG[status] || STATUS_LABELS[status] || status, text: `${a.activity || STATUS_LABELS[status] || ''}${suffix}`, cls: status === 'blocked' ? 'alert' : '' };
    }
    if (ambientEnabled && remark && remark.until > now) return { text: remark.text, cls: remark.alert ? 'remark alert' : 'remark' };
    if (!state && id === 'gemini') return { text: connected ? '正在同步状态…' : '正在连接本地服务…' };
    return null;
  }

  function renderStage() {
    syncRoster();
    const now = Date.now();
    const sleepy = napping();
    let nextTick = Infinity;

    for (const slot of ui.lane.children) {
      const id = slot.dataset.agent;
      const a = state?.agents?.[id] || { id, status: 'idle', resident: id === 'gemini' };
      const status = a.status || 'idle';
      const justSummoned = Boolean(a.justSummonedUntil && toMs(a.justSummonedUntil) > now);
      const dismissal = dismissalInfo(id, a, now);
      const pose = poseFor(id, a, now, dismissal);

      slot.dataset.status = status;
      slot.classList.toggle('working', !RESTING.has(status) && status !== 'done' && status !== 'proud');
      slot.classList.toggle('just-summoned', justSummoned);
      slot.classList.toggle('hovered', hoverId === id);
      slot.classList.toggle('celebrating', (fx.celebrate.get(id) || 0) > now);
      slot.classList.toggle('napping', pose === 'sleeping');
      slot.classList.toggle('leaving', dismissal.leaving);
      slot.classList.toggle('vanishing', dismissal.vanishing);

      // sprite
      const img = slot.querySelector('.sprite');
      const url = spriteUrl(id, pose, status);
      if (img.dataset.url !== url) {
        const had = Boolean(img.dataset.url);
        img.dataset.url = url;
        img.src = url;
        if (had && !slot.classList.contains('summon-enter')) {
          img.classList.remove('swap');
          void img.offsetWidth;
          img.classList.add('swap');
        }
      }

      // bubble
      const bubble = slot.querySelector('.bubble');
      const content = bubbleFor(id, a, now, dismissal);
      const textEl = bubble.querySelector('.bubble-text');
      if (content) {
        const key = `${content.tag || ''}|${content.text}`;
        if (textEl.dataset.key !== key) {
          textEl.dataset.key = key;
          textEl.textContent = '';
          if (content.tag) {
            const tag = document.createElement('span');
            tag.className = 'tag';
            tag.textContent = content.tag;
            textEl.appendChild(tag);
          }
          textEl.appendChild(document.createTextNode(content.text || ''));
        }
        bubble.className = `bubble on ${content.cls || ''}`.trim();
      } else {
        bubble.classList.remove('on');
      }

      // nameplate
      const stEl = slot.querySelector('.st');
      stEl.textContent = !state ? (connected ? '同步中' : '连接中…')
        : justSummoned ? '登场!' : pose === 'sleeping' && sleepy ? '打盹' : pose === 'bye' ? '拜拜～' : (STATUS_LABELS[status] || status);
      const cd = slot.querySelector('.cd');
      const dismissAt = toMs(a.autoDismissAt);
      if (Number.isFinite(dismissal.dismissAt) && dismissal.remaining <= 60000) {
        cd.textContent = `${Math.ceil(dismissal.remaining / 1000)}s`;
        nextTick = Math.min(nextTick, now + 250);
      } else {
        cd.textContent = '';
      }
      if (Number.isFinite(dismissal.dismissAt)) {
        const byeAt = dismissal.dismissAt - FAREWELL_MS;
        const vanishAt = dismissal.dismissAt - VANISH_MS;
        if (now < byeAt) nextTick = Math.min(nextTick, byeAt);
        else if (now < vanishAt) nextTick = Math.min(nextTick, vanishAt);
      }
      if (justSummoned) nextTick = Math.min(nextTick, toMs(a.justSummonedUntil));
    }

    if (Number.isFinite(nextTick)) scheduleTick(nextTick);
    syncDock();
    requestAnimationFrame(renderBeam);
  }

  // ------------------------------------------------------------------ handoff beam

  function renderBeam() {
    const h = state?.activeHandoff;
    const fromSlot = h && ui.lane.querySelector(`.slot[data-agent="${h.from}"]`);
    const toSlot = h && ui.lane.querySelector(`.slot[data-agent="${h.to}"]`);
    if (!h || !fromSlot || !toSlot || h.from === h.to) {
      if (lastBeamKey) {
        ui.beam.classList.remove('on');
        ui.beamSparks.textContent = '';
        lastBeamKey = '';
      }
      return;
    }
    const sr = ui.stage.getBoundingClientRect();
    const point = (slot) => {
      const r = slot.querySelector('.figure').getBoundingClientRect();
      return { x: r.left - sr.left + r.width / 2, y: r.top - sr.top + r.height * 0.4 };
    };
    const a = point(fromSlot);
    const b = point(toSlot);
    const key = `${h.id || h.timestamp}|${a.x.toFixed(0)},${a.y.toFixed(0)}|${b.x.toFixed(0)},${b.y.toFixed(0)}`;
    if (key === lastBeamKey) return;
    lastBeamKey = key;

    const lift = Math.min(70, Math.abs(b.x - a.x) * 0.32 + 20);
    const cy = Math.max(6, Math.min(a.y, b.y) - lift);
    const d = `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${((a.x + b.x) / 2).toFixed(1)} ${cy.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
    ui.beam.setAttribute('viewBox', `0 0 ${sr.width.toFixed(0)} ${sr.height.toFixed(0)}`);
    for (const p of [ui.beamGlow, ui.beamPath, ui.beamDash]) p.setAttribute('d', d);
    ui.beamGrad.setAttribute('x1', a.x.toFixed(1));
    ui.beamGrad.setAttribute('y1', a.y.toFixed(1));
    ui.beamGrad.setAttribute('x2', b.x.toFixed(1));
    ui.beamGrad.setAttribute('y2', b.y.toFixed(1));
    ui.beamFrom.setAttribute('stop-color', INFO[h.from]?.accent || '#9b7bff');
    ui.beamTo.setAttribute('stop-color', INFO[h.to]?.accent || '#6ec8ff');

    const NS = 'http://www.w3.org/2000/svg';
    ui.beamSparks.textContent = '';
    [0, 0.45, 0.9].forEach((delay, i) => {
      const c = document.createElementNS(NS, 'circle');
      c.setAttribute('r', i === 0 ? '3.2' : '2.2');
      const m = document.createElementNS(NS, 'animateMotion');
      m.setAttribute('dur', '1.35s');
      m.setAttribute('begin', `${delay}s`);
      m.setAttribute('repeatCount', 'indefinite');
      m.setAttribute('path', d);
      m.setAttribute('keyPoints', '0;1');
      m.setAttribute('keyTimes', '0;1');
      m.setAttribute('calcMode', 'spline');
      m.setAttribute('keySplines', '0.4 0 0.6 1');
      c.appendChild(m);
      ui.beamSparks.appendChild(c);
    });
    ui.beam.classList.remove('on');
    void ui.beam.getBoundingClientRect();
    ui.beam.classList.add('on');
  }

  // ------------------------------------------------------------------ dock

  function syncDock() {
    const demo = Boolean(state?.demoRunning);
    ui.btnDemo.classList.toggle('running', demo);
    ui.btnDemo.title = demo ? '■ 停止演示' : '▶ 4-AI 召唤全流程演示';
    const crowd = visibleAgents().length > 1;
    ui.btnRally.classList.toggle('on', crowd);
    ui.btnRally.title = crowd ? '🐱 只留氖基米' : '✦ 全员集合';
    ui.btnChecklist.classList.toggle('on', hudView.open && hudView.mode === 'checklist');
    ui.btnSettings.classList.toggle('on', hudView.open && hudView.mode === 'settings');
    ui.btnPin.classList.toggle('on', pinnedWindow);
    ui.btnPin.title = pinnedWindow ? '📌 已全局置顶 · 点击改为贴附 Antigravity' : '📌 始终全局置顶';

    const projects = Array.isArray(state?.projects) ? state.projects : [];
    const ap = state?.activeProject;
    const show = Boolean(ap?.name || ap?.id) && (projects.length > 1 || (state?.tasks || []).length > 0);
    ui.btnProject.hidden = !show;
    if (show) {
      const phase = state.workflow?.phase || 'idle';
      const tasks = state.tasks || [];
      ui.projName.textContent = ap.name || ap.id;
      ui.projProg.textContent = tasks.length ? `${tasks.filter((t) => t.status === 'done').length}/${tasks.length}` : '';
      ui.projDot.className = `pdot ${phase === 'done' ? 'done' : phase === 'blocked' ? 'blocked' : phase === 'idle' ? '' : 'live'}`;
      ui.btnProject.title = `${ap.name || ap.id}${projects.length > 1 ? ` · 共 ${projects.length} 个项目` : ''} · 点击查看清单 / 切换项目`;
    }
  }

  function bindDrag(node, onClick) {
    let down = null;
    node.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      down = { x: ev.clientX, y: ev.clientY, dragged: false };
    });
    node.addEventListener('pointermove', (ev) => {
      if (!down || down.dragged) return;
      if (Math.hypot(ev.clientX - down.x, ev.clientY - down.y) > 5) {
        down.dragged = true;
        clearTimeout(hoverTimer);
        postHost({ type: 'dragStart' });
      }
    });
    node.addEventListener('click', (ev) => {
      const wasDrag = down?.dragged;
      down = null;
      if (!wasDrag && onClick) onClick(ev);
    });
    node.addEventListener('pointerleave', () => { if (down && !down.dragged) down = null; });
  }

  bindDrag(ui.grip, null);

  ui.btnProject.addEventListener('click', () => toggleHudMode('checklist'));
  ui.btnDemo.addEventListener('click', () => api(state?.demoRunning ? '/api/demo/stop' : '/api/demo/start'));
  ui.btnRally.addEventListener('click', () => api('/api/summon', { action: visibleAgents().length > 1 ? 'solo' : 'rally' }));
  ui.btnChecklist.addEventListener('click', () => toggleHudMode('checklist'));
  ui.btnSettings.addEventListener('click', () => toggleHudMode('settings', hoverId || 'gemini'));
  ui.btnPin.addEventListener('click', () => {
    pinnedWindow = !pinnedWindow;
    syncDock();
    postHost({ type: 'setPin', pinned: pinnedWindow });
  });
  ui.btnHide.addEventListener('click', () => {
    Object.assign(hudView, { open: false, pinned: false });
    postHost({ type: 'hide' });
  });

  // ------------------------------------------------------------------ pet interactions

  function bindSlot(slot, id) {
    let clickTimer = null;

    slot.addEventListener('pointerenter', () => {
      touch();
      hoverId = id;
      slot.classList.add('hovered');
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(() => {
        if (hoverId !== id) return;
        if (hudView.open && hudView.pinned) return;
        openHud('hover', id);
      }, 120);
    });

    slot.addEventListener('pointerleave', () => {
      clearTimeout(hoverTimer);
      if (hoverId === id) hoverId = null;
      slot.classList.remove('hovered');
      closeHud(false);
    });

    bindDrag(slot, (ev) => {
      touch();
      if (ev.detail >= 2) {
        clearTimeout(clickTimer);
        remark(id);
        return;
      }
      clearTimeout(clickTimer);
      clickTimer = setTimeout(() => pat(id), 210);
    });

    slot.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      clearTimeout(hoverTimer);
      openHud('menu', id, { pinned: true, width: 228, height: id === 'gemini' ? 344 : 376 });
    });
  }

  function pat(id) {
    const lines = manifest?.characters?.[id]?.lines?.pat;
    const text = pick(Array.isArray(lines) && lines.length ? lines : PAT_FALLBACK[id] || ['嘿嘿～']);
    const until = Date.now() + 2200;
    fx.pat.set(id, { text, until });
    const slot = ui.lane.querySelector(`.slot[data-agent="${id}"]`);
    if (slot) {
      slot.classList.remove('patting');
      void slot.offsetWidth;
      slot.classList.add('patting');
      later(() => slot.classList.remove('patting'), 520);
      const layer = slot.querySelector('.fx');
      for (const cls of ['fx-heart', 'fx-heart small']) {
        const heart = document.createElement('span');
        heart.className = cls;
        heart.textContent = '♥';
        layer.appendChild(heart);
        later(() => heart.remove(), 1300);
      }
    }
    renderAt(until);
    scheduleRender();
  }

  function remark(id) {
    const a = state?.agents?.[id] || {};
    const status = a.status || 'idle';
    const q = state?.quotas || {};
    const tasks = state?.tasks || [];
    const mine = tasks.filter((t) => t.assignee === id && t.status !== 'done');
    const options = [];

    if (!RESTING.has(status)) {
      options.push(`正在${STATUS_LABELS[status] || '忙'}呢${a.activity ? `：「${a.activity.slice(0, 24)}」` : ''}，别戳啦～`);
      if (mine.length) options.push(`手上还有 ${mine.length} 项任务，马上就好！`);
    }
    if (id === 'gemini') {
      const done = tasks.filter((t) => t.status === 'done').length;
      if (tasks.length) options.push(done === tasks.length ? `清单 ${done}/${tasks.length} 全部搞定！快夸我喵～` : `清单进度 ${done}/${tasks.length}，还差 ${tasks.length - done} 项就收工喵！`);
      const mins = Math.floor((Date.now() - sessionStartedAt) / 60000);
      if (mins >= 30) options.push(`主人已经陪我 ${mins} 分钟啦，要不要喝口水？`);
      if (state?.projects?.length > 1) options.push(`我同时盯着 ${state.projects.length} 个项目哦，现在看的是「${state.activeProject?.name || '当前项目'}」～`);
    }
    for (const x of ['codex', 'claude']) {
      const rem = Number(q[x]?.fiveHour?.remainingPercent);
      if (!Number.isFinite(rem)) continue;
      if (id === x) options.push(rem < 30 ? `5h 额度只剩 ${Math.round(rem)}% 了…省着点用。` : `5h 额度还有 ${Math.round(rem)}%，放心派活！`);
      else if (id === 'gemini' && rem < 25) options.push(`悄悄提醒：${INFO[x].name} 的 5h 小鱼干只剩 ${Math.round(rem)}% 啦～`);
    }
    if (id === 'deepseek') {
      const ds = q.deepseek;
      if (ds?.status === 'unconfigured') options.push('主人还没给我配 Key 呢…看不到饭钱余额（委屈）');
      else if (ds?.low) options.push('余额快见底了…再不投喂就要饿肚子了！');
      else if (ds?.status === 'ok') options.push('饭钱充足！还能再吃好几碗白饭～');
    }
    const idleLines = manifest?.characters?.[id]?.lines?.idle;
    const pool = options.length && Math.random() < 0.8 ? options : [...(AMBIENT_REMARKS[id] || []), ...(Array.isArray(idleLines) ? idleLines : [])];
    const poses = PLAYFUL_POSES.filter((p) => hasPose(id, p));
    say(id, pick(pool.length ? pool : ['随时待命中～']), { ms: 5200, pose: pick(poses.length ? poses : ['happy']), user: true });
  }

  // ------------------------------------------------------------------ ambient life engine

  function spawnConfetti(id) {
    const slot = ui.lane.querySelector(`.slot[data-agent="${id}"]`);
    const layer = slot?.querySelector('.fx');
    if (!layer) return;
    const glyphs = ['✦', '★', '♪', '✿', '✨', '◆', '✦', '★', '♪', '✿'];
    const colors = ['#9b7bff', '#ff7ac8', '#ffd166', '#4ce3a1', '#6ec8ff', '#ff8a4c'];
    glyphs.forEach((g, i) => {
      const n = document.createElement('span');
      n.className = 'fx-confetti';
      n.textContent = g;
      n.style.color = colors[i % colors.length];
      const angle = -Math.PI * 0.92 + (i / (glyphs.length - 1)) * Math.PI * 0.84;
      const dist = (40 + Math.random() * 34) * petScale;
      n.style.setProperty('--dx', `${Math.round(Math.cos(angle) * dist)}px`);
      n.style.setProperty('--dy', `${Math.round(Math.sin(angle) * dist)}px`);
      n.style.setProperty('--rot', `${Math.round((Math.random() - 0.5) * 300)}deg`);
      n.style.animationDelay = `${(i * 0.035).toFixed(3)}s`;
      layer.appendChild(n);
      later(() => n.remove(), 1700);
    });
    const crown = document.createElement('span');
    crown.className = 'fx-crown';
    crown.textContent = '👑';
    layer.appendChild(crown);
    later(() => crown.remove(), 4700);
  }

  function celebrate(ids, leadLine) {
    if (!ambientEnabled || !ids.length) return;
    touch();
    const until = Date.now() + 4800;
    ids.forEach((id, i) => {
      fx.celebrate.set(id, until);
      later(() => spawnConfetti(id), i * 160);
      const line = id === 'gemini' && leadLine ? leadLine : pick(CELEBRATION_LINES[id] || CELEBRATION_LINES.gemini);
      fx.remark.set(id, { text: line, until: until + 400, user: false });
    });
    renderAt(until + 450);
    scheduleRender();
  }

  function detectMilestones(next) {
    const wf = next.workflow || {};
    const key = `${next.activeProjectId}|${wf.id || ''}`;
    const tasks = Array.isArray(next.tasks) ? next.tasks : [];
    const phase = wf.phase || 'idle';
    if (key === celebrationKey) {
      const visible = new Set(visibleAgents());
      const finished = tasks.filter((t) => t.status === 'done' && prevTaskStatus.has(t.id) && prevTaskStatus.get(t.id) !== 'done');
      if (phase === 'done' && prevPhase && prevPhase !== 'done') {
        celebrate([...visible], `✦ 「${wf.title || '本轮工作流'}」全部完工喵！快摸摸小猫的头 ✦`);
      } else if (finished.length) {
        const who = [...new Set(finished.map((t) => t.assignee).filter((x) => visible.has(x)))];
        celebrate(who.length ? who : ['gemini']);
      }
    }
    celebrationKey = key;
    prevPhase = phase;
    prevTaskStatus = new Map(tasks.map((t) => [t.id, t.status]));
  }

  function quotaWatch(next) {
    if (!ambientEnabled) return;
    const lines = [];
    for (const id of ['codex', 'claude']) {
      const rem = Number(next.quotas?.[id]?.fiveHour?.remainingPercent);
      if (!Number.isFinite(rem)) continue;
      if (rem <= 20 && !quotaWarned.has(id)) {
        quotaWarned.add(id);
        lines.push(`悄悄提醒：${INFO[id].name} 的 5h 额度只剩 ${Math.round(rem)}% 啦，省着点用喵～`);
      } else if (rem > 30) quotaWarned.delete(id);
    }
    const ds = next.quotas?.deepseek;
    if (ds?.low && !quotaWarned.has('deepseek')) {
      quotaWarned.add('deepseek');
      lines.push('DeepSeek 的饭钱快见底了，记得去充值投喂～');
    } else if (ds && !ds.low) quotaWarned.delete('deepseek');
    lines.forEach((text, i) => later(() => say('gemini', text, { ms: 6500, pose: 'asking', alert: true }), 1200 + i * 7000));
  }

  function greet() {
    if (greeted || !ambientEnabled) return;
    greeted = true;
    const h = new Date().getHours();
    const g = h >= 1 && h < 5 ? ['已经凌晨啦主人…早点休息好不好，小猫会心疼的', 'sleeping']
      : h < 11 && h >= 5 ? ['早上好呀主人！今天也元气满满陪你写代码～', 'stretch']
        : h < 14 && h >= 11 ? ['中午啦主人，先好好吃顿午饭再回来忙嘛～', 'eat']
          : h < 18 && h >= 14 ? ['下午好呀主人！喝口水提提神，有活随时召唤搭档～', 'float']
            : h < 22 && h >= 18 ? ['晚上好主人，今天辛苦啦～小猫一直陪着你哦', 'hum']
              : ['夜深啦，别太累着自己，烦活全丢给我们！', 'float'];
    later(() => say('gemini', g[0], { ms: 6800, pose: hasPose('gemini', g[1]) ? g[1] : 'happy' }), 700);
  }

  function ambientPoseTick() {
    if (!ambientEnabled || !state || napping()) return;
    const now = Date.now();
    for (const id of visibleAgents()) {
      const status = state.agents?.[id]?.status || 'idle';
      if (status !== 'idle' || (fx.pose.get(id)?.until || 0) > now || Math.random() < 0.35) continue;
      const poses = (AMBIENT_POSES[id] || ['idle2']).filter((p) => hasPose(id, p));
      if (!poses.length) continue;
      const until = now + 7000 + Math.random() * 4500;
      fx.pose.set(id, { pose: pick(poses), until });
      renderAt(until);
    }
    scheduleRender();
  }

  function ambientChatTick() {
    if (!ambientEnabled || !state || napping()) return;
    const idle = visibleAgents().filter((id) => (state.agents?.[id]?.status || 'idle') === 'idle');
    if (!idle.length) return;
    const mins = Math.floor((Date.now() - sessionStartedAt) / 60000);
    if (mins >= (stretchReminders + 1) * 45 && idle.includes('gemini')) {
      stretchReminders += 1;
      say('gemini', `主人已经连续忙活 ${mins} 分钟啦，起来喝口水、伸个懒腰嘛～`, { ms: 7000, pose: hasPose('gemini', 'stretch') ? 'stretch' : 'happy' });
      return;
    }
    const banter = BANTER.filter(([a, , b]) => idle.includes(a) && idle.includes(b));
    if (banter.length && Math.random() < 0.4) {
      const [a, la, b, lb] = pick(banter);
      say(a, la, { ms: 4600 });
      later(() => say(b, lb, { ms: 4600 }), 2600);
      return;
    }
    const id = idle.includes('gemini') && Math.random() < 0.6 ? 'gemini' : pick(idle);
    const lines = manifest?.characters?.[id]?.lines?.idle;
    say(id, pick([...(AMBIENT_REMARKS[id] || []), ...(Array.isArray(lines) ? lines : [])]), { ms: 5200 });
  }

  function loop(fn, min, spread) {
    later(() => { fn(); loop(fn, min, spread); }, min + Math.random() * spread);
  }
  loop(ambientPoseTick, 14000, 12000);
  loop(ambientChatTick, 40000, 30000);
  setInterval(() => {
    const sleepy = napping();
    if (sleepy !== wasNapping) {
      wasNapping = sleepy;
      scheduleRender();
    }
  }, 15000);

  // ------------------------------------------------------------------ data

  async function api(path, body = {}) {
    try {
      const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.state) applyState(data.state);
      else if (!res.ok) studioToast(`请求失败：${data?.error || res.status}`);
    } catch {
      studioToast('本地服务未响应');
    }
  }

  function applyState(next) {
    if (!next || typeof next !== 'object') return;
    const firstState = !state;
    state = next;
    const s = next.settings || {};
    if (typeof s.ambientEnabled === 'boolean' && s.ambientEnabled !== ambientEnabled) {
      ambientEnabled = s.ambientEnabled;
      if (!ambientEnabled) {
        fx.pose.clear();
        for (const [id, r] of fx.remark) if (!r.user) fx.remark.delete(id);
        fx.celebrate.clear();
      }
    }
    if (Number.isFinite(Number(s.petScale)) && Date.now() > scaleOverrideUntil) applyScale(Number(s.petScale));

    const busy = (next.workflow?.phase && !['idle', 'done'].includes(next.workflow.phase))
      || Object.values(next.agents || {}).some((a) => a && !RESTING.has(a.status || 'idle'));
    if (busy) touch();

    detectMilestones(next);
    quotaWatch(next);
    renderStage();
    if (firstState) greet();
  }

  async function bootstrap() {
    try {
      const res = await fetch('/api/manifest', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        manifest = data.manifest || null;
        files = data.availableFiles || {};
        preloadSprites();
      }
    } catch { /* sprites fall back to the bundled .webp names */ }
    try {
      const res = await fetch('/api/state', { cache: 'no-store' });
      if (res.ok) {
        connected = true;
        applyState(await res.json());
      }
    } catch { renderStage(); }
    connect();
  }

  let source = null;
  function connect() {
    source?.close();
    try { source = new EventSource('/api/events'); } catch { return; }
    source.addEventListener('state', (ev) => {
      connected = true;
      try { applyState(JSON.parse(ev.data)); } catch { /* malformed frame */ }
    });
    source.addEventListener('error', () => {
      connected = false;
      if (source.readyState === EventSource.CLOSED) later(connect, 3000);
      if (!state) scheduleRender();
    });
  }

  // ------------------------------------------------------------------ boot

  if (!isNativeHost) {
    document.body.classList.add('preview');
    ui.studio.hidden = false;
    ui.hudFrame.src = '/hud.html';
    ui.studio.addEventListener('click', (ev) => {
      const m = ev.target.closest('[data-studio]')?.dataset.studio;
      if (!m) return;
      if (m === 'close') closeHud(true);
      else if (m === 'overview') {
        const id = hoverId || 'gemini';
        openHud(m, id, { pinned: true, width: id === 'gemini' ? 560 : 520, height: id === 'gemini' ? 372 : 316 });
      } else openHud(m, 'gemini', { pinned: true });
    });
  }

  applyHostState({ pinned: false, anchorRight: true, anchorBottom: true });
  document.documentElement.style.setProperty('--pet-scale', String(petScale));
  channel?.postMessage({ type: 'petHello' });
  postHost({ type: 'ready' });
  renderStage();
  bootstrap();
})();
