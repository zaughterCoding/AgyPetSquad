/* AgyPetSquad V4 · Independent Pet Window (PetWindow · /pet.html?agent=<id>) */
(() => {
  'use strict';

  const bridge = window.chrome && window.chrome.webview ? window.chrome.webview : null;
  const isNativeHost = Boolean(bridge);

  // ------------------------------------------------------------------ constants

  const AGENTS = ['gemini', 'codex', 'claude', 'deepseek'];
  const requested = new URLSearchParams(location.search).get('agent');
  const agentId = AGENTS.includes(requested) ? requested : 'gemini';
  const isLead = agentId === 'gemini';

  const INFO = {
    gemini: { name: '氖基米', accent: '#9b7bff' },
    codex: { name: 'Codex', accent: '#6ec8ff' },
    claude: { name: 'Claude', accent: '#ff8a4c' },
    deepseek: { name: 'DeepSeek', accent: '#4c8dff' },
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
  const FAREWELL_MS = 2800;
  const VANISH_MS = 850;
  const BYE_FALLBACK = {
    gemini: ['拜拜喵～', '下次见喵！'],
    codex: ['先走了。', '回见。', '任务完成，收工回巢。'],
    claude: ['那我先下班啦～', '回头见～'],
    deepseek: ['拜拜～我先去吃饭啦！', '下次见！'],
  };

  const AMBIENT_POSES = {
    gemini: ['float', 'hum', 'stretch', 'idle2', 'idle3', 'slack', 'clawd'],
    codex: ['idle2', 'idle3', 'hum', 'stretch', 'clawd', 'float'],
    claude: ['clawd', 'idle2', 'idle3', 'hum', 'stretch', 'float'],
    deepseek: ['eat', 'slack', 'idle2', 'idle3', 'stretch', 'float', 'hum'],
  };
  const PLAYFUL_POSES = ['happy', 'hum', 'float', 'stretch', 'proud', 'asking', 'clawd', 'eat'];

  const PAT_FALLBACK = {
    gemini: ['呼噜呼噜…', '再摸一下喵', '嘿嘿，耳朵好痒～'],
    codex: ['……别摸角。', '哼，就一下。'],
    claude: ['嘿嘿…', '（蹭蹭）'],
    deepseek: ['嘿嘿～', '（尾巴啪嗒啪嗒）'],
  };
  const POKE_LINES = {
    surprised: ['诶？！', '哇！吓我一跳～', '嗯？叫我吗？'],
    annoyed: ['别一直戳我嘛…', '戳、戳哪里呢…', '好痒…别戳啦～'],
    puffed: ['哼，气鼓鼓！', '（鼓起腮帮子）', '哼！不跟你好了…才怪'],
    redhot: ['再戳我要生气了！！', '真的要生气了哦！！', '（头顶冒烟）'],
    sulk: ['……不理你了，摸摸头才好。', '（背过身去）哼。', '……摸摸头才原谅你。'],
    sulkAgain: ['哼。', '……', '（假装没听见）'],
  };
  const COAX_LINES = {
    gemini: ['呜…好吧，原谅你啦喵～', '（蹭蹭手心）下不为例哦！'],
    codex: ['……行吧，原谅你了。', '哼。这次就算了。'],
    claude: ['嘿嘿，那就原谅你啦～', '摸头杀犯规啦…'],
    deepseek: ['好吧好吧～再给我一碗饭就原谅你！', '（尾巴又摇起来了）'],
  };
  const DIZZY_LINES = ['头好晕…世界在转圈圈喵…', '别晃啦，逻辑都要甩散了…', '@_@ 星星在转…', '晕、晕了…让我缓缓…'];
  const BUMP_LINES = ['哎呀撞墙啦！', '痛痛痛…', '咚！轻点嘛～'];
  const THROWN_LINES = ['呜哇飞起来啦～', '哇啊啊——！', '起飞——！'];
  const PEEK_LINES = ['偷看你喵～', '在忙吗？', '（探头）', '要我出来帮忙吗？'];
  const DRAG_LINES = ['要带我去哪呀～', '哇，悬空了！', '慢点慢点～'];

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
    pet: $('pet'), speech: $('speech'), handoff: $('handoff'), handoffText: $('handoffText'),
    bubble: $('bubble'), bubbleText: $('bubbleText'), figure: $('figure'), tilt: $('tilt'), body: $('body'),
    sprite: $('sprite'), fx: $('fx'), hit: $('hit'),
    studio: $('studio'), studioAgent: $('studioAgent'), studioSize: $('studioSize'), studioAgents: $('studioAgents'),
    studioFx: $('studioFx'), previewHud: $('previewHud'), hudFrame: $('hudFrame'), studioToast: $('studioToast'),
  };

  // ------------------------------------------------------------------ state

  let state = null;
  let manifest = null;
  let files = [];
  let connected = false;
  let petScale = 1.45;
  let scaleOverrideUntil = 0;
  let ambientEnabled = true;
  let lastSize = '';
  let renderQueued = false;

  const host = { pinned: false, docked: null, peeking: false, dragging: false, vx: 0, vy: 0, focused: true };
  const hudView = { open: false, pinned: false };
  let hovered = false;
  let hoverTimer = null;

  // reactions / ambient life
  const fx = {
    react: null, // { pose, until, cls } — touch & physics reactions (highest priority after dizzy)
    pose: null, // { pose, until } — ambient / playful pose
    remark: null, // { text, until, cls, user }
    celebrateUntil: 0,
    dizzyUntil: 0,
  };
  const mood = { annoyance: 0, lastPokeAt: 0, sulkUntil: 0 };
  let lastActivityAt = Date.now();
  const sessionStartedAt = Date.now();
  let stretchReminders = 0;
  let greeted = false;
  let wasNapping = false;
  const quotaWarned = new Set();
  let celebrationKey = '';
  let prevTaskStatus = new Map();
  let prevPhase = null;
  let lastBumpLineAt = 0;
  let wasVisible = null;
  let farewellState = { key: '', text: '', sparked: false };

  const channel = 'BroadcastChannel' in window ? new BroadcastChannel('agy-pet-squad') : null;

  // ------------------------------------------------------------------ helpers

  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const isAgent = (id) => AGENTS.includes(id);
  const nameOf = (id) => state?.agents?.[id]?.name || INFO[id]?.name || id;
  function toMs(t) {
    if (t === null || t === undefined || t === '') return NaN;
    if (typeof t === 'number') return t < 1e12 ? t * 1000 : t;
    return Date.parse(t);
  }
  const me = () => state?.agents?.[agentId] || { id: agentId, status: 'idle', resident: isLead };
  const lines = (kind) => {
    const l = manifest?.characters?.[agentId]?.lines?.[kind];
    return Array.isArray(l) ? l.filter((x) => typeof x === 'string' && x.trim()) : [];
  };
  const hasPose = (pose) => !files.length || files.includes(`${pose}.webp`) || files.includes(`${pose}.png`);
  const firstPose = (...poses) => poses.find(hasPose) || 'idle';

  const timers = new Set();
  function later(fn, ms) {
    const t = setTimeout(() => { timers.delete(t); fn(); }, ms);
    timers.add(t);
    return t;
  }

  function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => { renderQueued = false; render(); });
  }
  const renderAt = (until) => later(scheduleRender, Math.max(16, until - Date.now() + 30));

  let tickTimer = null;
  let tickAt = Infinity;
  function scheduleTick(at) {
    if (tickTimer && tickAt <= at) return;
    clearTimeout(tickTimer);
    tickAt = at;
    tickTimer = setTimeout(() => { tickTimer = null; tickAt = Infinity; scheduleRender(); }, Math.max(16, at - Date.now() + 20));
  }

  function restart(node, cls, ms) {
    node.classList.remove(cls);
    void node.offsetWidth;
    node.classList.add(cls);
    if (ms) later(() => node.classList.remove(cls), ms);
  }

  function say(text, { ms = 5600, pose = null, user = false, cls = 'remark' } = {}) {
    if (!text) return;
    const until = Date.now() + ms;
    fx.remark = { text, until, cls, user };
    if (pose) fx.pose = { pose, until: until + 400 };
    renderAt(until + 40);
    scheduleRender();
  }

  function react(pose, ms, cls = '') {
    const until = Date.now() + ms;
    fx.react = { pose: firstPose(pose, 'surprised', 'happy'), until, cls };
    renderAt(until);
    scheduleRender();
  }

  function napping() {
    return ambientEnabled && Date.now() - lastActivityAt >= 8 * 60 * 1000;
  }

  function touch({ share = true } = {}) {
    const wasAsleep = napping();
    lastActivityAt = Date.now();
    if (share) channel?.postMessage({ type: 'petTouch', from: agentId });
    if (wasAsleep) wakeUp();
  }

  function wakeUp() {
    if (fx.pose?.pose === 'sleeping') fx.pose = null;
    if (ambientEnabled && isLead) {
      say(pick(['嗯…？主人回来啦～（揉眼睛）', '喵！我、我没睡着！', '（伸懒腰）睡饱啦，继续干活！']), { pose: firstPose('stretch', 'happy'), ms: 4200 });
    }
    scheduleRender();
  }

  // ------------------------------------------------------------------ host bridge

  function post(payload) {
    if (isNativeHost) {
      try { bridge.postMessage(JSON.stringify(payload)); } catch { /* bridge closing */ }
    } else {
      previewHost(payload);
    }
  }

  function openHud(mode, { width, height, pinned = false }) {
    hudView.open = true;
    hudView.pinned = pinned;
    post({ type: 'openHud', mode, agentId, width, height, pinned });
  }

  function closeHud(force = false) {
    if (force) Object.assign(hudView, { open: false, pinned: false });
    post({ type: 'closeHud', force });
  }

  function parse(data) {
    if (typeof data === 'string') { try { return JSON.parse(data); } catch { return null; } }
    return data && typeof data === 'object' ? data : null;
  }

  // Register BEFORE announcing readiness so the first hostState is never lost.
  bridge?.addEventListener('message', (ev) => {
    const msg = parse(ev.data);
    if (!msg) return;
    if (msg.type === 'hostState') applyHostState(msg);
    else if (msg.type === 'physics') applyPhysics(msg);
    else if (msg.type === 'physicsEvent') onPhysicsEvent(msg);
  });

  function applyDock(docked, peeking) {
    const next = docked === 'left' || docked === 'right' ? docked : null;
    const changed = next !== host.docked || Boolean(peeking) !== host.peeking;
    const dockChanged = next !== host.docked;
    host.docked = next;
    host.peeking = Boolean(peeking) && Boolean(next);
    if (next) ui.pet.dataset.docked = next;
    else delete ui.pet.dataset.docked;
    if (dockChanged) {
      if (next) {
        clearTimeout(hoverTimer);
        if (hudView.open && !hudView.pinned) closeHud(false);
      }
      requestPetSize();
      layoutPreview();
    }
    return changed;
  }

  function applyHostState(d) {
    if (typeof d.pinned === 'boolean') host.pinned = d.pinned;
    if (typeof d.antigravityFocused === 'boolean') host.focused = d.antigravityFocused;
    if ('docked' in d || 'peeking' in d) applyDock(d.docked ?? null, d.peeking);
    if (isLead) channel?.postMessage({ type: 'hostState', pinned: host.pinned });
    scheduleRender();
  }

  function applyPhysics(d) {
    const wasDragging = host.dragging;
    host.dragging = Boolean(d.dragging);
    host.vx = Number(d.vx) || 0;
    host.vy = Number(d.vy) || 0;
    const dockChanged = applyDock(d.docked ?? null, d.peeking);

    const speed = Math.hypot(host.vx, host.vy);
    const flying = host.dragging || speed > 40;
    ui.pet.classList.toggle('flying', flying);
    ui.pet.classList.toggle('grabbing', host.dragging);
    if (flying && !host.docked) {
      const tilt = clamp(host.vx * 0.000045, -0.32, 0.32);
      const lift = host.dragging ? -4 * petScale : -2 * petScale * Math.min(1, speed / 1500);
      const stretch = 1 + Math.min(0.07, speed / 26000) + (host.dragging ? 0.02 : 0);
      ui.tilt.style.setProperty('--tilt', `${tilt.toFixed(4)}rad`);
      ui.tilt.style.setProperty('--lift', `${lift.toFixed(1)}px`);
      ui.tilt.style.setProperty('--stretch', stretch.toFixed(3));
    } else {
      ui.tilt.style.setProperty('--tilt', '0rad');
      ui.tilt.style.setProperty('--lift', '0px');
      ui.tilt.style.setProperty('--stretch', '1');
    }

    if (host.dragging && !wasDragging) {
      touch();
      clearTimeout(hoverTimer);
      setHovered(false, { silent: true });
      if (hudView.open && !hudView.pinned) Object.assign(hudView, { open: false });
      if (Math.random() < 0.45) say(pick(DRAG_LINES), { ms: 1800, user: true });
      scheduleRender();
    } else if (!host.dragging && wasDragging) {
      drag.active = false;
      if (speed < 40 && !host.docked) restart(ui.body, 'squish-y', 440);
      scheduleRender();
    } else if (dockChanged) {
      scheduleRender();
    }
  }

  function onPhysicsEvent(ev) {
    const kind = ev.kind;
    const speed = Number(ev.speed) || 0;
    touch();
    if (kind === 'bump') {
      const side = String(ev.side || '');
      restart(ui.body, side === 'top' || side === 'bottom' ? 'squish-y' : 'squish-x', 440);
      if (speed > 550) {
        spawnPop('!', side === 'left' ? '18%' : side === 'right' ? '74%' : '50%', side === 'top' ? '12%' : '30%');
        if (Date.now() - lastBumpLineAt > 1800) {
          lastBumpLineAt = Date.now();
          react('surprised', 900);
          say(speed > 1400 ? pick(BUMP_LINES) : BUMP_LINES[0], { ms: 1900, user: true });
        }
      }
    } else if (kind === 'thrown') {
      react('surprised', 800);
      say(pick(THROWN_LINES), { ms: 2000, user: true });
    } else if (kind === 'dizzy') {
      fx.dizzyUntil = Date.now() + 3400;
      fx.react = null;
      ui.pet.classList.add('dizzy');
      say(pick(DIZZY_LINES), { ms: 3400, user: true });
      later(() => { if (Date.now() >= fx.dizzyUntil) ui.pet.classList.remove('dizzy'); scheduleRender(); }, 3420);
      scheduleRender();
    }
  }

  channel?.addEventListener('message', (ev) => {
    const msg = ev.data || {};
    switch (msg.type) {
      case 'hudStatus':
        hudView.open = Boolean(msg.open);
        hudView.pinned = Boolean(msg.pinned) && hudView.open;
        break;
      case 'scalePreview':
        if (Number.isFinite(Number(msg.scale))) {
          scaleOverrideUntil = Date.now() + 2500;
          applyScale(Number(msg.scale));
        }
        break;
      case 'hudHello':
        if (isLead) channel.postMessage({ type: 'hostState', pinned: host.pinned });
        break;
      case 'petTouch':
        if (msg.from !== agentId) touch({ share: false });
        break;
      case 'petSay':
        if (msg.agentId === agentId && ambientEnabled && !napping()) say(String(msg.text || ''), { ms: Number(msg.ms) || 4600 });
        break;
      default: break;
    }
  });

  // ------------------------------------------------------------------ sizing

  function applyScale(scale) {
    const s = Math.round(clamp(Number(scale) || 1.45, 0.7, 2.6) * 100) / 100;
    if (s === petScale && lastSize) return;
    petScale = s;
    document.documentElement.style.setProperty('--pet-scale', String(s));
    requestPetSize();
  }

  /** Fires only when petScale or the docked state changes — hover/HUD never resize the pet window. */
  function requestPetSize() {
    const width = Math.ceil(158 * petScale + 32);
    const height = Math.ceil(140 * petScale + 72);
    const key = `${width}x${height}`;
    if (key === lastSize) return;
    lastSize = key;
    post({ type: 'resizePet', width, height });
  }

  // ------------------------------------------------------------------ sprites

  function spriteUrl(pose) {
    const status = me().status || 'idle';
    const candidates = [pose, STATUS_TO_POSE[status], 'idle'].filter(Boolean);
    if (files.length) {
      for (const c of candidates) {
        if (files.includes(`${c}.webp`)) return `/assets/characters/${agentId}/${c}.webp`;
        if (files.includes(`${c}.png`)) return `/assets/characters/${agentId}/${c}.png`;
      }
    }
    return `/assets/characters/${agentId}/${pose || 'idle'}.webp`;
  }

  function preloadSprites() {
    for (const f of files) {
      const img = new Image();
      img.decoding = 'async';
      img.src = `/assets/characters/${agentId}/${f}`;
    }
  }

  function lowQuota() {
    const q = state?.quotas?.[agentId];
    const rem = Number(q?.fiveHour?.remainingPercent);
    return (Number.isFinite(rem) && rem <= 15) || q?.low === true;
  }

  function dismissalInfo(a, now) {
    const status = a.status || 'idle';
    const dismissAt = toMs(a.autoDismissAt);
    const eligible = !a.resident && !a.pinnedSummon && Number.isFinite(dismissAt) && dismissAt > now
      && (RESTING.has(status) || status === 'done' || status === 'proud');
    if (!eligible) return { dismissAt: NaN, remaining: Infinity, leaving: false, vanishing: false };
    const remaining = dismissAt - now;
    return {
      dismissAt,
      remaining,
      leaving: remaining <= FAREWELL_MS,
      vanishing: remaining <= VANISH_MS,
    };
  }

  function awaitingReview(a) {
    const h = state?.activeHandoff;
    const hExpires = toMs(h?.expiresAt);
    const handoffBack = Boolean(h && h.from === agentId && h.to === 'gemini'
      && (!Number.isFinite(hExpires) || hExpires > Date.now()));
    const hasReviewTask = Array.isArray(state?.tasks)
      && state.tasks.some((task) => task.assignee === agentId && task.status === 'review');
    return handoffBack || hasReviewTask;
  }

  function farewellLineFor(dismissAt) {
    const key = String(dismissAt || '');
    if (farewellState.key !== key) {
      const pool = lines('bye');
      farewellState = {
        key,
        text: pick(pool.length ? pool : BYE_FALLBACK[agentId] || ['拜拜～']),
        sparked: false,
      };
    }
    return farewellState.text;
  }

  function poseFor(a, now, dismissal = dismissalInfo(a, now)) {
    const status = a.status || 'idle';
    if (host.dragging) return 'surprised';
    if (host.docked) return `edge_${host.docked}${host.peeking ? '_peek' : ''}`;
    if (fx.dizzyUntil > now) return 'dizzy';
    if (fx.react && fx.react.until > now) return fx.react.pose;
    if (mood.sulkUntil > now) return 'sulk';
    if (dismissal.leaving) return 'bye';
    if (fx.celebrateUntil > now) return 'proud';
    if (a.justSummonedUntil && toMs(a.justSummonedUntil) > now) return 'roll_call';
    if (fx.pose && fx.pose.until > now && (RESTING.has(status) || fx.remark?.user)) return fx.pose.pose;
    if (!RESTING.has(status)) {
      if (status === 'handoff' && state?.activeHandoff?.from === agentId && state?.activeHandoff?.to === 'gemini') {
        return 'happy';
      }
      return STATUS_TO_POSE[status] || 'idle';
    }
    if (status === 'sleeping' || napping()) return 'sleeping';
    if (awaitingReview(a)) return 'happy';
    if (status === 'tired') return 'tired';
    const workflowIdle = !state?.workflow?.phase || state.workflow.phase === 'idle';
    if (workflowIdle && lowQuota()) return 'tired';
    return 'idle';
  }

  // ------------------------------------------------------------------ render

  function bubbleFor(a, now, dismissal = dismissalInfo(a, now)) {
    const status = a.status || 'idle';
    const r = fx.remark && fx.remark.until > now ? fx.remark : null;
    if (r && r.user) return { text: r.text, cls: r.cls };
    if (host.docked) return host.peeking && r ? { text: r.text, cls: r.cls } : null;
    if (dismissal.leaving) {
      return { tag: '👋 告别', text: farewellLineFor(dismissal.dismissAt), cls: 'remark farewell' };
    }
    if (a.justSummonedUntil && toMs(a.justSummonedUntil) > now) {
      return { tag: '✨ 登场', text: a.activity && !RESTING.has(status) ? a.activity : `${nameOf(agentId)} 报到！` };
    }
    if (fx.celebrateUntil > now && r) return { text: r.text, cls: 'remark' };
    const h = state?.activeHandoff;
    if (h && h.to === agentId && h.from !== agentId && h.summary) return { tag: `✉ ${nameOf(h.from)}`, text: h.summary };
    if (!RESTING.has(status)) {
      const suffix = a.source === 'session-watcher' ? ' · 本地' : '';
      return { tag: STATUS_TAG[status] || STATUS_LABELS[status] || status, text: `${a.activity || STATUS_LABELS[status] || ''}${suffix}`, cls: status === 'blocked' ? 'alert' : '' };
    }
    if (ambientEnabled && r) return { text: r.text, cls: r.cls };
    if (!state && isLead) return { text: connected ? '正在同步状态…' : '正在连接本地服务…' };
    return null;
  }

  function renderHandoff() {
    const h = state?.activeHandoff;
    const expires = toMs(h?.expiresAt);
    const live = h && isAgent(h.from) && isAgent(h.to) && h.from !== h.to && (!Number.isFinite(expires) || expires > Date.now());
    let text = '';
    if (live && h.from === agentId) text = h.to === 'gemini' ? `✦ 交付 ➜ ${nameOf(h.to)}` : `✨ 派活 ➜ ${nameOf(h.to)}`;
    else if (live && h.to === agentId) text = `✦ 接棒 ← ${nameOf(h.from)}`;
    if (!text || host.docked) {
      ui.handoff.hidden = true;
      return;
    }
    if (ui.handoffText.textContent !== text) {
      ui.handoffText.textContent = text;
      ui.handoff.style.setProperty('--from', INFO[h.from].accent);
      ui.handoff.style.setProperty('--to', INFO[h.to].accent);
      ui.handoff.title = h.summary || text;
    }
    ui.handoff.hidden = false;
    if (Number.isFinite(expires)) scheduleTick(expires);
  }

  function spawnFarewellSparks() {
    const glyphs = ['✦', '✧', '✨', '✦', '✧'];
    glyphs.forEach((g, i) => {
      const s = document.createElement('span');
      s.className = 'fx-farewell';
      s.textContent = g;
      s.style.setProperty('--x', `${24 + i * 13 + Math.round((Math.random() - 0.5) * 8)}%`);
      s.style.setProperty('--drift', `${Math.round((Math.random() - 0.5) * 24)}px`);
      s.style.animationDelay = `${(i * 0.14).toFixed(2)}s`;
      ui.fx.appendChild(s);
      later(() => s.remove(), 1700 + i * 140);
    });
  }

  // An endless breathing animation keeps the GPU busy all day, so idle pets breathe, then hold still for a while.
  const BREATH_REST_MS = 14000;
  let breaths = 0;
  let breathTimer = 0;

  function wakeBreathing() {
    clearTimeout(breathTimer);
    breaths = 0;
    ui.pet.classList.remove('still');
  }

  function onBreath(ev) {
    if (ev.animationName !== 'breathe') return;
    const { classList } = ui.pet;
    if (!RESTING.has(me().status || 'idle') || classList.contains('leaving')) { breaths = 0; return; }
    if (++breaths < (classList.contains('napping') ? 2 : 1)) return;
    classList.add('still');
    clearTimeout(breathTimer);
    breathTimer = setTimeout(wakeBreathing, BREATH_REST_MS);
  }

  function render() {
    const now = Date.now();
    const a = me();
    const status = a.status || 'idle';
    const justSummoned = Boolean(a.justSummonedUntil && toMs(a.justSummonedUntil) > now);
    const dismissal = dismissalInfo(a, now);
    const pose = poseFor(a, now, dismissal);
    let nextTick = Infinity;

    const visible = !state || isLead || (state.visibleAgents || []).includes(agentId);
    if (wasVisible === false && visible) {
      ui.pet.classList.remove('leaving', 'vanishing');
      farewellState = { key: '', text: '', sparked: false };
      restart(ui.body, 'entering', 950);
    }
    wasVisible = visible;

    if (!dismissal.leaving && farewellState.key) {
      farewellState = { key: '', text: '', sparked: false };
    }
    if (dismissal.leaving && !farewellState.sparked && visible && !host.docked) {
      farewellLineFor(dismissal.dismissAt);
      farewellState.sparked = true;
      spawnFarewellSparks();
    }

    ui.pet.dataset.status = status;
    ui.pet.classList.toggle('working', !RESTING.has(status) && status !== 'done' && status !== 'proud');
    ui.pet.classList.toggle('just-summoned', justSummoned);
    ui.pet.classList.toggle('napping', pose === 'sleeping');
    ui.pet.classList.toggle('leaving', dismissal.leaving);
    ui.pet.classList.toggle('vanishing', dismissal.vanishing);
    ui.pet.classList.toggle('sulking', pose === 'sulk');
    ui.pet.classList.toggle('dizzy', fx.dizzyUntil > now);
    ui.pet.classList.toggle('puffed', pose === 'puffed');
    ui.pet.classList.toggle('redhot', pose === 'redhot');
    if (!RESTING.has(status) || dismissal.leaving) wakeBreathing();

    // sprite
    const url = spriteUrl(pose);
    if (ui.sprite.dataset.url !== url) {
      const had = Boolean(ui.sprite.dataset.url);
      ui.sprite.dataset.url = url;
      ui.sprite.src = url;
      if (had) restart(ui.sprite, 'swap');
    }

    // bubble
    const content = bubbleFor(a, now, dismissal);
    if (content) {
      const key = `${content.tag || ''}|${content.text}`;
      if (ui.bubbleText.dataset.key !== key) {
        const wasOn = ui.bubble.classList.contains('on');
        ui.bubbleText.dataset.key = key;
        ui.bubbleText.textContent = '';
        if (content.tag) {
          const tag = document.createElement('span');
          tag.className = 'tag';
          tag.textContent = content.tag;
          ui.bubbleText.appendChild(tag);
        }
        ui.bubbleText.appendChild(document.createTextNode(content.text || ''));
        if (wasOn) restart(ui.bubble, 'pop', 320);
      }
      ui.bubble.className = `bubble on ${content.cls || ''}${ui.bubble.classList.contains('pop') ? ' pop' : ''}`.trim();
    } else {
      ui.bubble.classList.remove('on');
    }
    renderHandoff();

    if (justSummoned) nextTick = Math.min(nextTick, toMs(a.justSummonedUntil));
    if (Number.isFinite(dismissal.dismissAt)) {
      const byeAt = dismissal.dismissAt - FAREWELL_MS;
      const vanishAt = dismissal.dismissAt - VANISH_MS;
      if (now < byeAt) nextTick = Math.min(nextTick, byeAt);
      else if (now < vanishAt) nextTick = Math.min(nextTick, vanishAt);
    }
    if (Number.isFinite(nextTick)) scheduleTick(Math.max(now + 16, nextTick));
  }

  // ------------------------------------------------------------------ hover → shared HUD / docked peek

  function setHovered(next, { silent = false } = {}) {
    if (hovered === next) return;
    hovered = next;
    ui.pet.classList.toggle('hovered', next && !host.docked);
    if (silent) return;
    if (next) {
      touch();
      if (host.docked) {
        post({ type: 'peek', peeking: true });
        say(pick(PEEK_LINES), { ms: 2600, user: true });
        return;
      }
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(() => {
        if (!hovered || host.dragging || drag.active || host.docked) return;
        if (hudView.open && hudView.pinned) return;
        openHud('hover', { width: 244, height: 132 });
      }, 120);
    } else {
      clearTimeout(hoverTimer);
      ui.pet.classList.remove('in-head');
      rub.dist = 0;
      if (host.docked) post({ type: 'peek', peeking: false });
      else closeHud(false);
    }
  }

  ui.hit.addEventListener('pointerenter', () => { if (!host.dragging) setHovered(true); });
  ui.hit.addEventListener('pointerleave', () => { if (!drag.active) setHovered(false); });

  // ------------------------------------------------------------------ touch: drag / pat / poke / rub

  const drag = { down: null, active: false };
  const rub = { dist: 0, lastX: null, dir: 0, flips: 0, lastAt: 0, cooldownUntil: 0 };
  let clickTimer = null;
  let lastClickAt = 0;

  function headTest(ev) {
    const r = ui.hit.getBoundingClientRect();
    return ev.clientY < r.top + r.height * 0.45;
  }

  ui.hit.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    drag.down = { x: ev.clientX, y: ev.clientY, inHead: headTest(ev), id: ev.pointerId };
    drag.active = false;
  });

  ui.hit.addEventListener('pointermove', (ev) => {
    const inHead = headTest(ev);
    ui.pet.classList.toggle('in-head', inHead && !host.docked);

    if (drag.down && !drag.active && (ev.buttons & 1)) {
      if (Math.hypot(ev.clientX - drag.down.x, ev.clientY - drag.down.y) > 4) {
        drag.active = true;
        clearTimeout(hoverTimer);
        clearTimeout(clickTimer);
        rub.dist = 0;
        touch();
        if (hudView.open && !hudView.pinned) closeHud(false);
        post({ type: 'grabStart' });
        if (!isNativeHost) studioToast('拖拽 / 抛掷 / 摇晕 只在原生悬浮窗中生效 ✋（可用左侧按钮模拟）');
      }
      return;
    }

    // Gentle head rub: back-and-forth motion across the head without any button pressed.
    if (ev.buttons !== 0 || host.docked || host.dragging) return;
    const now = Date.now();
    if (!inHead || now - rub.lastAt > 600) { rub.dist = 0; rub.flips = 0; rub.dir = 0; rub.lastX = ev.clientX; }
    rub.lastAt = now;
    if (!inHead) return;
    const dx = ev.clientX - (rub.lastX ?? ev.clientX);
    rub.lastX = ev.clientX;
    if (Math.abs(dx) < 1) return;
    const dir = Math.sign(dx);
    if (rub.dir && dir !== rub.dir) rub.flips += 1;
    rub.dir = dir;
    rub.dist += Math.abs(dx);
    if (rub.dist > 220 && rub.flips >= 2 && now > rub.cooldownUntil) {
      rub.dist = 0;
      rub.flips = 0;
      rub.cooldownUntil = now + 1600;
      headPat();
    }
  });

  function endPointer(ev) {
    const down = drag.down;
    drag.down = null;
    if (drag.active) {
      drag.active = false;
      post({ type: 'grabEnd' });
      return;
    }
    if (!down || ev.type === 'pointercancel') return;
    touch();
    const now = Date.now();
    if (now - lastClickAt < 260) {
      lastClickAt = 0;
      clearTimeout(clickTimer);
      remark();
      return;
    }
    lastClickAt = now;
    clearTimeout(clickTimer);
    clickTimer = setTimeout(() => {
      if (host.docked) {
        say(pick(PEEK_LINES), { ms: 2200, user: true });
        return;
      }
      if (down.inHead) headPat();
      else poke();
    }, 260);
  }
  ui.hit.addEventListener('pointerup', endPointer);
  ui.hit.addEventListener('pointercancel', endPointer);
  window.addEventListener('pointerup', () => {
    if (drag.active) { drag.active = false; post({ type: 'grabEnd' }); }
    drag.down = null;
  });
  window.addEventListener('blur', () => { if (drag.active) { drag.active = false; post({ type: 'grabEnd' }); } });

  ui.hit.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    clearTimeout(hoverTimer);
    clearTimeout(clickTimer);
    touch();
    openHud('menu', { pinned: true, width: 228, height: isLead ? 344 : 376 });
  });

  function spawnHearts(n = 3) {
    for (let i = 0; i < n; i += 1) {
      const h = document.createElement('span');
      h.className = 'fx-heart';
      h.textContent = '♥';
      h.style.setProperty('--x', `${36 + Math.random() * 30}%`);
      h.style.setProperty('--size', `${11 + Math.random() * 9}px`);
      h.style.setProperty('--drift', `${Math.round((Math.random() - 0.5) * 30)}px`);
      h.style.animationDelay = `${(i * 0.12).toFixed(2)}s`;
      ui.fx.appendChild(h);
      later(() => h.remove(), 1500 + i * 120);
    }
  }

  function spawnPop(text, x = '62%', y = '28%') {
    const p = document.createElement('span');
    p.className = 'fx-pop';
    p.textContent = text;
    p.style.setProperty('--x', x);
    p.style.setProperty('--y', y);
    ui.fx.appendChild(p);
    later(() => p.remove(), 760);
  }

  function headPat() {
    if (host.docked || host.dragging) return;
    touch();
    const now = Date.now();
    if (mood.sulkUntil > now || mood.annoyance >= 5) {
      // Coaxed out of a sulk: coaxed → forgiven, annoyance fully reset.
      mood.sulkUntil = 0;
      mood.annoyance = 0;
      fx.react = { pose: firstPose('coaxed', 'pat'), until: now + 1600, cls: '' };
      say(pick(COAX_LINES[agentId] || COAX_LINES.gemini), { ms: 3600, user: true });
      later(() => {
        fx.react = { pose: firstPose('forgiven', 'happy'), until: Date.now() + 2000, cls: '' };
        spawnHearts(4);
        renderAt(Date.now() + 2000);
        scheduleRender();
      }, 1600);
      restart(ui.body, 'patting', 520);
      spawnHearts(2);
      scheduleRender();
      return;
    }
    mood.annoyance = Math.max(0, mood.annoyance - 2);
    const patLines = lines('pat');
    react('pat', 2200);
    say(pick(patLines.length ? patLines : PAT_FALLBACK[agentId] || ['嘿嘿～']), { ms: 2400, user: true });
    restart(ui.body, 'patting', 520);
    spawnHearts(3);
  }

  function poke() {
    if (host.docked || host.dragging) return;
    touch();
    const now = Date.now();
    mood.lastPokeAt = now;
    restart(ui.body, 'poked', 360);
    if (mood.sulkUntil > now) {
      mood.sulkUntil = now + 12000;
      renderAt(mood.sulkUntil);
      say(pick(POKE_LINES.sulkAgain), { ms: 2200, user: true, cls: 'remark' });
      return;
    }
    mood.annoyance += 1;
    const n = mood.annoyance;
    if (n >= 6) {
      mood.sulkUntil = now + 12000;
      fx.react = null;
      renderAt(mood.sulkUntil);
      say(pick(POKE_LINES.sulk), { ms: 4200, user: true });
      scheduleRender();
      return;
    }
    if (n === 1) { react('surprised', 1400); say(pick(POKE_LINES.surprised), { ms: 1600, user: true }); spawnPop('!'); }
    else if (n <= 3) { react('annoyed', 2200); say(pick(POKE_LINES.annoyed), { ms: 2300, user: true }); }
    else if (n === 4) { react('puffed', 2600); say(pick(POKE_LINES.puffed), { ms: 2600, user: true, cls: 'remark angry' }); }
    else { react('redhot', 3000); say(pick(POKE_LINES.redhot), { ms: 3000, user: true, cls: 'remark angry' }); }
  }

  // Annoyance slowly cools down when left alone.
  setInterval(() => {
    if (mood.annoyance > 0 && Date.now() - mood.lastPokeAt > 8000 && mood.sulkUntil <= Date.now()) mood.annoyance -= 1;
  }, 5000);

  function remark() {
    if (host.docked) return;
    const a = me();
    const status = a.status || 'idle';
    const q = state?.quotas || {};
    const tasks = state?.tasks || [];
    const mine = tasks.filter((t) => t.assignee === agentId && t.status !== 'done');
    const options = [];

    if (!RESTING.has(status)) {
      options.push(`正在${STATUS_LABELS[status] || '忙'}呢${a.activity ? `：「${String(a.activity).slice(0, 24)}」` : ''}，别戳啦～`);
      if (mine.length) options.push(`手上还有 ${mine.length} 项任务，马上就好！`);
    }
    if (isLead) {
      const done = tasks.filter((t) => t.status === 'done').length;
      if (tasks.length) options.push(done === tasks.length ? `清单 ${done}/${tasks.length} 全部搞定！快夸我喵～` : `清单进度 ${done}/${tasks.length}，还差 ${tasks.length - done} 项就收工喵！`);
      const mins = Math.floor((Date.now() - sessionStartedAt) / 60000);
      if (mins >= 30) options.push(`主人已经陪我 ${mins} 分钟啦，要不要喝口水？`);
      if (state?.projects?.length > 1) options.push(`我同时盯着 ${state.projects.length} 个项目哦，现在看的是「${state.activeProject?.name || '当前项目'}」～`);
      const crowd = (state?.visibleAgents || []).filter((x) => x !== 'gemini').length;
      if (crowd) options.push(`${crowd} 位搭档在场～被拖散了就点 ⊞ 让大家排好队！`);
    }
    for (const x of ['codex', 'claude']) {
      const rem = Number(q[x]?.fiveHour?.remainingPercent);
      if (!Number.isFinite(rem)) continue;
      if (agentId === x) options.push(rem < 30 ? `5h 额度只剩 ${Math.round(rem)}% 了…省着点用。` : `5h 额度还有 ${Math.round(rem)}%，放心派活！`);
      else if (isLead && rem < 25) options.push(`悄悄提醒：${INFO[x].name} 的 5h 小鱼干只剩 ${Math.round(rem)}% 啦～`);
    }
    if (agentId === 'deepseek') {
      const ds = q.deepseek;
      if (ds?.status === 'unconfigured') options.push('主人还没给我配 Key 呢…看不到饭钱余额（委屈）');
      else if (ds?.low) options.push('余额快见底了…再不投喂就要饿肚子了！');
      else if (ds?.status === 'ok') options.push('饭钱充足！还能再吃好几碗白饭～');
    }
    if (mood.annoyance >= 3) options.push('刚才戳我的账还没算完呢…哼。');
    const pool = options.length && Math.random() < 0.8 ? options : [...(AMBIENT_REMARKS[agentId] || []), ...lines('idle')];
    const poses = PLAYFUL_POSES.filter(hasPose);
    const pose = pick(poses.length ? poses : ['happy']);
    fx.react = { pose, until: Date.now() + 4800, cls: '' };
    restart(ui.body, 'hop', 700);
    say(pick(pool.length ? pool : ['随时待命中～']), { ms: 5000, user: true });
  }

  // ------------------------------------------------------------------ celebration & ambient life

  function spawnConfetti() {
    const glyphs = ['✦', '★', '♪', '✿', '✨', '◆', '✦', '★', '♪', '✿', '✨', '★'];
    const colors = ['#9b7bff', '#ff7ac8', '#ffd166', '#4ce3a1', '#6ec8ff', '#ff8a4c'];
    glyphs.forEach((g, i) => {
      const n = document.createElement('span');
      n.className = 'fx-confetti';
      n.textContent = g;
      n.style.color = colors[i % colors.length];
      const angle = -Math.PI * 0.94 + (i / (glyphs.length - 1)) * Math.PI * 0.88;
      const dist = (40 + Math.random() * 36) * petScale;
      n.style.setProperty('--dx', `${Math.round(Math.cos(angle) * dist)}px`);
      n.style.setProperty('--dy', `${Math.round(Math.sin(angle) * dist)}px`);
      n.style.setProperty('--rot', `${Math.round((Math.random() - 0.5) * 300)}deg`);
      n.style.animationDelay = `${(i * 0.035).toFixed(3)}s`;
      ui.fx.appendChild(n);
      later(() => n.remove(), 1800);
    });
    const crown = document.createElement('span');
    crown.className = 'fx-crown';
    crown.textContent = '👑';
    ui.fx.appendChild(crown);
    later(() => crown.remove(), 4700);
  }

  function celebrate(leadLine) {
    if (!ambientEnabled || host.docked) return;
    touch({ share: false });
    const until = Date.now() + 4800;
    fx.celebrateUntil = until;
    spawnConfetti();
    restart(ui.body, 'hop', 1900);
    const line = leadLine || pick(CELEBRATION_LINES[agentId] || CELEBRATION_LINES.gemini);
    fx.remark = { text: line, until: until + 400, cls: 'remark', user: false };
    renderAt(until + 450);
    scheduleRender();
  }

  function detectMilestones(next) {
    const wf = next.workflow || {};
    const key = `${next.activeProjectId}|${wf.id || ''}`;
    const tasks = Array.isArray(next.tasks) ? next.tasks : [];
    const phase = wf.phase || 'idle';
    if (key === celebrationKey) {
      const visible = new Set((next.visibleAgents || []).filter(isAgent));
      visible.add('gemini');
      const finished = tasks.filter((t) => t.status === 'done' && prevTaskStatus.has(t.id) && prevTaskStatus.get(t.id) !== 'done');
      if (phase === 'done' && prevPhase && prevPhase !== 'done') {
        if (visible.has(agentId)) {
          later(() => celebrate(isLead ? `✦ 「${wf.title || '本轮工作流'}」全部完工喵！快摸摸小猫的头 ✦` : null), AGENTS.indexOf(agentId) * 160);
        }
      } else if (finished.length) {
        const who = new Set(finished.map((t) => t.assignee).filter((x) => visible.has(x)));
        if (who.has(agentId) || (!who.size && isLead)) celebrate();
      }
    }
    celebrationKey = key;
    prevPhase = phase;
    prevTaskStatus = new Map(tasks.map((t) => [t.id, t.status]));
  }

  function quotaWatch(next) {
    if (!ambientEnabled || !isLead) return;
    const out = [];
    for (const id of ['codex', 'claude']) {
      const rem = Number(next.quotas?.[id]?.fiveHour?.remainingPercent);
      if (!Number.isFinite(rem)) continue;
      if (rem <= 20 && !quotaWarned.has(id)) {
        quotaWarned.add(id);
        out.push(`悄悄提醒：${INFO[id].name} 的 5h 额度只剩 ${Math.round(rem)}% 啦，省着点用喵～`);
      } else if (rem > 30) quotaWarned.delete(id);
    }
    const ds = next.quotas?.deepseek;
    if (ds?.low && !quotaWarned.has('deepseek')) {
      quotaWarned.add('deepseek');
      out.push('DeepSeek 的饭钱快见底了，记得去充值投喂～');
    } else if (ds && !ds.low) quotaWarned.delete('deepseek');
    out.forEach((text, i) => later(() => say(text, { ms: 6500, pose: firstPose('asking'), cls: 'remark alert' }), 1200 + i * 7000));
  }

  function greet() {
    if (greeted || !ambientEnabled || !isLead) return;
    greeted = true;
    const h = new Date().getHours();
    const g = h >= 1 && h < 5 ? ['已经凌晨啦主人…早点休息好不好，小猫会心疼的', 'yawn']
      : h >= 5 && h < 11 ? ['早上好呀主人！今天也元气满满陪你写代码～', 'stretch']
        : h >= 11 && h < 14 ? ['中午啦主人，先好好吃顿午饭再回来忙嘛～', 'eat']
          : h >= 14 && h < 18 ? ['下午好呀主人！喝口水提提神，有活随时召唤搭档～', 'float']
            : h >= 18 && h < 22 ? ['晚上好主人，今天辛苦啦～小猫一直陪着你哦', 'hum']
              : ['夜深啦，别太累着自己，烦活全丢给我们！', 'float'];
    later(() => say(g[0], { ms: 6800, pose: firstPose(g[1], 'happy') }), 900);
  }

  function idleNow() {
    return state && (me().status || 'idle') === 'idle' && !host.docked && !host.dragging
      && mood.sulkUntil <= Date.now() && fx.dizzyUntil <= Date.now();
  }

  function ambientPoseTick() {
    if (!ambientEnabled || !idleNow() || napping()) return;
    const now = Date.now();
    if ((fx.pose?.until || 0) > now || (fx.react?.until || 0) > now || Math.random() < 0.3) return;
    const poses = (AMBIENT_POSES[agentId] || ['idle2']).filter(hasPose);
    if (!poses.length) return;
    const until = now + 7000 + Math.random() * 4500;
    fx.pose = { pose: pick(poses), until };
    renderAt(until);
    scheduleRender();
  }

  function ambientChatTick() {
    if (!ambientEnabled || !idleNow() || napping()) return;
    if ((fx.remark?.until || 0) > Date.now()) return;
    if (isLead) {
      const mins = Math.floor((Date.now() - sessionStartedAt) / 60000);
      if (mins >= (stretchReminders + 1) * 45) {
        stretchReminders += 1;
        say(`主人已经连续忙活 ${mins} 分钟啦，起来喝口水、伸个懒腰嘛～`, { ms: 7000, pose: firstPose('stretch', 'happy') });
        return;
      }
      // The lead orchestrates cross-window banter so lines never collide.
      const idle = new Set(['gemini', ...(state.visibleAgents || []).filter((id) => isAgent(id) && (state.agents?.[id]?.status || 'idle') === 'idle')]);
      const banter = BANTER.filter(([x, , y]) => idle.has(x) && idle.has(y));
      if (channel && banter.length && Math.random() < 0.4) {
        const [x, lx, y, ly] = pick(banter);
        const speak = (id, text) => (id === agentId ? say(text, { ms: 4600 }) : channel.postMessage({ type: 'petSay', agentId: id, text, ms: 4600 }));
        speak(x, lx);
        later(() => speak(y, ly), 2600);
        return;
      }
    } else if (Math.random() < 0.55) {
      return; // companions chatter less so the lead stays the star
    }
    say(pick([...(AMBIENT_REMARKS[agentId] || []), ...lines('idle')]), { ms: 5200 });
  }

  function loop(fn, min, spread) {
    later(() => { fn(); loop(fn, min, spread); }, min + Math.random() * spread);
  }
  loop(ambientPoseTick, 15000, 13000);
  loop(ambientChatTick, 40000, 30000);
  setInterval(() => {
    const sleepy = napping();
    if (sleepy !== wasNapping) {
      wasNapping = sleepy;
      scheduleRender();
    }
  }, 15000);

  // ------------------------------------------------------------------ data

  function applyState(next) {
    if (!next || typeof next !== 'object') return;
    const firstState = !state;
    state = next;
    const s = next.settings || {};
    const amb = s.ambientEnabled !== false;
    if (amb !== ambientEnabled) {
      ambientEnabled = amb;
      if (!ambientEnabled) {
        fx.pose = null;
        if (fx.remark && !fx.remark.user) fx.remark = null;
        fx.celebrateUntil = 0;
      }
    }
    if (Number.isFinite(Number(s.petScale)) && Date.now() > scaleOverrideUntil) applyScale(Number(s.petScale));

    const busy = (next.workflow?.phase && !['idle', 'done'].includes(next.workflow.phase))
      || Object.values(next.agents || {}).some((a) => a && !RESTING.has(a.status || 'idle'));
    if (busy) touch({ share: false });

    detectMilestones(next);
    quotaWatch(next);
    render();
    if (firstState) greet();
  }

  async function bootstrap() {
    try {
      const res = await fetch('/api/manifest', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        manifest = data.manifest || null;
        files = Array.isArray(data.availableFiles?.[agentId]) ? data.availableFiles[agentId] : [];
        preloadSprites();
        scheduleRender();
      }
    } catch { /* sprites fall back to the bundled .webp names */ }
    try {
      const res = await fetch('/api/state', { cache: 'no-store' });
      if (res.ok) {
        connected = true;
        applyState(await res.json());
      }
    } catch { scheduleRender(); }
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

  ui.sprite.addEventListener('error', () => {
    const fallback = `/assets/characters/${agentId}/idle.webp`;
    if (!ui.sprite.src.endsWith(fallback)) ui.sprite.src = fallback;
  });
  ui.sprite.addEventListener('animationend', (ev) => { if (ev.animationName === 'pose-pop') ui.sprite.classList.remove('swap'); });
  ui.sprite.addEventListener('animationiteration', onBreath);

  // ------------------------------------------------------------------ browser preview (no native host)

  const pv = { open: false, ready: false, pinned: false, hovering: false, closeRequested: false, timer: null, msg: null, width: 244, height: 132 };

  function previewHost(p) {
    switch (p.type) {
      case 'openHud':
        clearTimeout(pv.timer);
        pv.open = true;
        pv.closeRequested = false;
        if (typeof p.pinned === 'boolean') pv.pinned = p.pinned;
        if (p.width > 0 && p.height > 0) { pv.width = p.width; pv.height = p.height; }
        pv.msg = { type: 'openHud', mode: p.mode, agentId: p.agentId, pinned: pv.pinned, width: pv.width, height: pv.height };
        if (!ui.hudFrame.src) ui.hudFrame.src = '/hud.html';
        ui.previewHud.hidden = false;
        ui.previewHud.classList.remove('closing');
        layoutPreview();
        deliverPreview();
        break;
      case 'closeHud': previewClose(p.force === true); break;
      case 'setPin':
        applyHostState({ pinned: Boolean(p.pinned) });
        deliverHostState();
        studioToast(p.pinned ? '📌 原生模式下：全队始终置顶' : '原生模式下：贴附 Antigravity 窗口层级');
        break;
      case 'arrangePets': studioToast('⊞ 原生模式下：全员滑回氖基米身边排好队'); break;
      case 'hide':
        previewClose(true);
        ui.pet.style.visibility = 'hidden';
        studioToast('已隐藏（原生模式从托盘唤回）· 2 秒后恢复预览');
        later(() => { ui.pet.style.visibility = ''; }, 2000);
        break;
      case 'peek': applyDock(host.docked, Boolean(p.peeking)); scheduleRender(); break;
      case 'resizePet':
        ui.pet.style.setProperty('--win-w', `${p.width}px`);
        ui.pet.style.setProperty('--win-h', `${p.height}px`);
        ui.studioSize.textContent = `${p.width} × ${p.height}`;
        later(layoutPreview, 320);
        break;
      default: break;
    }
  }

  function deliverPreview() {
    if (pv.ready && pv.open && pv.msg) {
      Object.assign(pv.msg, { pinned: pv.pinned, width: pv.width, height: pv.height });
      ui.hudFrame.contentWindow?.postMessage(pv.msg, location.origin);
      deliverHostState();
    }
  }

  function deliverHostState() {
    if (!pv.ready) return;
    ui.hudFrame.contentWindow?.postMessage({ type: 'hostState', isNativeHost: false, pinned: host.pinned, windowPinned: host.pinned, hudPinned: pv.pinned }, location.origin);
  }

  function previewClose(force) {
    if (!pv.open) return;
    if (force) {
      clearTimeout(pv.timer);
      Object.assign(pv, { open: false, pinned: false, hovering: false, closeRequested: false });
      ui.previewHud.classList.add('closing');
      later(() => { if (!pv.open) ui.previewHud.hidden = true; }, 180);
      Object.assign(hudView, { open: false, pinned: false });
      deliverHostState();
    } else if (!pv.pinned) {
      pv.closeRequested = true;
      if (!pv.hovering) {
        clearTimeout(pv.timer);
        pv.timer = setTimeout(() => { if (!pv.hovering && !pv.pinned) previewClose(true); }, 150);
      }
    }
  }

  function layoutPreview() {
    if (isNativeHost) return;
    ui.pet.style.setProperty('--peek', host.peeking ? '1' : '0');
    if (!pv.open) return;
    const r = ui.pet.getBoundingClientRect();
    const right = window.innerWidth - 8;
    const bottom = window.innerHeight - 8;
    const w = Math.min(pv.width, right - 8);
    const h = Math.min(pv.height, bottom - 8);
    const anchorRight = r.left + r.right >= window.innerWidth;
    const fits = (x) => x >= 8 && x + w <= right;
    const preferred = anchorRight ? r.left - w - 8 : r.right + 8;
    const side = fits(preferred) ? preferred : (anchorRight ? r.right + 8 : r.left - w - 8);
    let left = anchorRight ? r.right - w : r.left;
    let top = r.top - h - 8;
    if ((pv.msg.mode === 'hover' || pv.msg.mode === 'menu') && fits(side)) {
      left = side;
      top = r.top + (r.height - h) / 2;
    } else if (top < 8) {
      top = r.bottom + 8;
      if (top + h > bottom) {
        left = side;
        top = r.top + (r.height - h) / 2;
      }
    }
    left = clamp(left, 8, right - w);
    top = clamp(top, 8, bottom - h);
    Object.assign(ui.previewHud.style, { left: `${left}px`, top: `${top}px`, width: `${w}px`, height: `${h}px` });
  }

  let studioToastTimer = null;
  function studioToast(text) {
    if (isNativeHost) return;
    ui.studioToast.textContent = text;
    ui.studioToast.hidden = false;
    clearTimeout(studioToastTimer);
    studioToastTimer = setTimeout(() => { ui.studioToast.hidden = true; }, 2200);
  }

  function simulate(kind) {
    switch (kind) {
      case 'bump': onPhysicsEvent({ kind: 'bump', side: pick(['left', 'right', 'bottom']), speed: 900 }); break;
      case 'thrown':
        onPhysicsEvent({ kind: 'thrown', speed: 1600 });
        applyPhysics({ dragging: false, vx: 2400, vy: -600, docked: host.docked });
        later(() => applyPhysics({ dragging: false, vx: 0, vy: 0, docked: host.docked }), 650);
        break;
      case 'dizzy': onPhysicsEvent({ kind: 'dizzy' }); break;
      case 'dock-left': applyPhysics({ dragging: false, vx: 0, vy: 0, docked: 'left', peeking: false }); break;
      case 'dock-right': applyPhysics({ dragging: false, vx: 0, vy: 0, docked: 'right', peeking: false }); break;
      case 'undock': applyPhysics({ dragging: false, vx: 0, vy: 0, docked: null, peeking: false }); break;
      case 'confetti': celebrate(isLead ? '✦ 大功告成喵 ✦ 快摸摸小猫的头夸夸我！' : null); break;
      default: break;
    }
    scheduleRender();
  }

  if (!isNativeHost) {
    window.addEventListener('message', (ev) => {
      if (ev.origin !== location.origin || ev.source !== ui.hudFrame.contentWindow) return;
      const m = parse(ev.data) || {};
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
          layoutPreview();
          break;
        case 'hudResize':
          if (m.width > 0 && m.height > 0) { pv.width = m.width; pv.height = m.height; layoutPreview(); }
          break;
        case 'hudHover':
          pv.hovering = Boolean(m.hovering);
          if (pv.hovering) clearTimeout(pv.timer);
          else if (pv.closeRequested && !pv.pinned) previewClose(false);
          break;
        case 'hudPin':
          pv.pinned = Boolean(m.pinned);
          hudView.pinned = pv.pinned;
          if (pv.pinned) clearTimeout(pv.timer);
          else if (pv.closeRequested && !pv.hovering) previewClose(false);
          deliverHostState();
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
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && pv.open && pv.msg.mode === 'menu') previewClose(true);
    });
    window.addEventListener('resize', layoutPreview);
  }

  // ------------------------------------------------------------------ boot

  ui.pet.dataset.agent = agentId;
  ui.sprite.alt = nameOf(agentId);
  document.title = `${nameOf(agentId)} · AgyPetSquad`;
  document.documentElement.style.setProperty('--pet-scale', String(petScale));

  if (!isNativeHost) {
    document.body.classList.add('preview');
    ui.studio.hidden = false;
    ui.studioAgent.textContent = `/pet.html?agent=${agentId}`;
    ui.studioAgents.innerHTML = AGENTS.map((id) => `<a href="/pet.html?agent=${id}" class="${id === agentId ? 'on' : ''}">${INFO[id].name}</a>`).join('');
    ui.studioFx.addEventListener('click', (ev) => {
      const k = ev.target.closest('[data-sim]')?.dataset.sim;
      if (k) simulate(k);
    });
  }

  if (isLead) channel?.postMessage({ type: 'petHello' });
  requestPetSize();
  render();
  post({ type: 'ready', agentId });
  bootstrap();
})();
