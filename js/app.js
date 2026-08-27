/* global Game, LEVELS, WORLDS, worldOf, levelsInWorld, createNet */

const $ = (id) => document.getElementById(id);
const screens = {
  boot: $('screen-boot'),
  home: $('screen-home'),
  lobby: $('screen-lobby'),
  join: $('screen-join'),
  story: $('screen-story'),
  map: $('screen-map'),
};

function show(name) {
  for (const [k, el] of Object.entries(screens)) el.classList.toggle('on', k === name);
}

const state = {
  me: 'local',
  code: null,
  role: 'sayed',
  joinRole: 'yasmin',
  solo: false,
  isHost: false,
  ready: false,
  peerReady: false,
  hearts: 0,
  unlocked: 1,
  level: 0,
  players: {},
};

let game = null;

function toast(msg) {
  const box = $('toasts');
  if (!box) return;
  const d = document.createElement('div');
  d.className = 'toast';
  d.textContent = msg;
  box.appendChild(d);
  setTimeout(() => d.remove(), 3200);
}

function digits(s) {
  const map = {
    '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
    '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
    '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
    '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
  };
  return String(s || '').replace(/[٠-٩۰-۹]/g, (c) => map[c] || c).replace(/\D/g, '');
}

function setJoinStatus(text) {
  const el = $('join-status');
  if (el) el.textContent = text || '';
}

function showScreenOnly(name) {
  show(name);
  $('hud').classList.add('hidden');
  $('wait-peer').classList.add('hidden');
}

function goHome() {
  net.destroy();
  state.ready = false;
  state.peerReady = false;
  state.isHost = false;
  showScreenOnly('home');
}

function amHost() {
  return !!(state.solo || state.isHost);
}

function roleName(role) {
  return role === 'sayed' ? 'سيد' : 'ياسمين';
}

function applyAssign(hostRole, joinRole) {
  const mine = state.isHost ? hostRole : joinRole;
  const theirs = mine === 'sayed' ? 'yasmin' : 'sayed';
  state.role = mine;
  if (state.players.me) {
    state.players.me.role = mine;
    state.players.me.name = roleName(mine);
  }
  state.players.peer = {
    name: roleName(theirs),
    role: theirs,
    ready: state.players.peer ? !!state.players.peer.ready : false,
  };
  if (game && !state.solo) {
    game.myRole = mine;
    game.ctrl = mine;
    game.peerLerp = {};
  }
  setAbilityHud(mine);
  renderLobby();
}

const net = createNet({
  onJoin() {
    const peerRole = state.role === 'sayed' ? 'yasmin' : 'sayed';
    state.players.peer = { name: roleName(peerRole), role: peerRole, ready: false };
    net.send('hello', { role: state.role, name: roleName(state.role), host: true, you: peerRole });
    net.send('assign', { host: state.role, you: peerRole });
    renderLobby();
    toast('الشريك دخل');
    if (game && !$('hud').classList.contains('hidden')) {
      net.send('begin', state.level);
    } else if (screens.story.classList.contains('on')) {
      net.send('setLevel', state.level);
    }
  },
  onLink() {
    $('wait-peer').classList.add('hidden');
  },
  onClose() {
    toast('الشريك خرج');
    if ($('hud') && !$('hud').classList.contains('hidden')) $('wait-peer').classList.remove('hidden');
    state.peerReady = false;
    delete state.players.peer;
    renderLobby();
  },
  onError: toast,
  onMsg: onNet,
});

function onNet(type, data) {
  if (type === 'hello') {
    if (state.isHost) {
      const you = state.role === 'sayed' ? 'yasmin' : 'sayed';
      state.players.peer = { name: roleName(you), role: you, ready: false };
      net.send('assign', { host: state.role, you });
      renderLobby();
      return;
    }
    if (data && data.host) {
      applyAssign(data.role, data.you || (data.role === 'sayed' ? 'yasmin' : 'sayed'));
      return;
    }
    state.players.peer = { name: data.name, role: data.role, ready: false };
    renderLobby();
  } else if (type === 'assign') {
    applyAssign(data.host, data.you);
  } else if (type === 'ready') {
    if (state.players.peer) state.players.peer.ready = !!data;
    renderLobby();
    maybeStart();
  } else if (type === 'start') {
    if (state.isHost) return;
    state.ready = false;
    openStory(data.level || 0);
  } else if (type === 'begin') {
    beginGame(data | 0);
  } else if (type === 'sync') {
    if (state.isHost || state.solo) return;
    followHost(data);
  } else if (type === 'move') {
    if (game && !state.solo) game.applyPeer(data);
  } else if (type === 'obj') {
    if (game) game.applyObj(data.key, data.value);
  } else if (type === 'emote') {
    if (game) game.showEmote(data.role, data.emote);
    if (data.role !== state.role) spawnBubble(data.emote, data.role);
  } else if (type === 'chat') {
    toast((data.name || '') + ': ' + data.text);
  } else if (type === 'hearts') {
    state.hearts = data | 0;
    $('hud-hearts').textContent = '❤ ' + state.hearts;
  } else if (type === 'win') {
    state.level = data.next;
    state.unlocked = Math.max(state.unlocked, data.unlocked | 0);
    state.hearts = data.hearts | 0;
    if (game) { game.won = true; game.paused = true; }
    celebrate(data.from != null ? data.from : ((data.next | 0) - 1));
  } else if (type === 'restart') {
    if (game) {
      if (state.solo) game.setHostControl();
      else { game.myRole = state.role; game.ctrl = state.role; }
      game.restart();
    }
  } else if (type === 'setLevel') {
    $('win-banner').classList.add('hidden');
    $('finale').classList.add('hidden');
    if (game) game.paused = true;
    openStory(data | 0);
  } else if (type === 'swap') {
    applyAssign(data.host || (state.role === 'sayed' ? 'yasmin' : 'sayed'), data.you || state.role);
  }
}

function drawQR(code) {
  const canvas = $('qr');
  if (!canvas || !window.QRCode) return;
  const url = location.origin + location.pathname + '?room=' + code;
  window.QRCode.toCanvas(canvas, url, { width: 168, margin: 1, color: { dark: '#0b1c24', light: '#ffffff' } }, () => {});
}

function renderLobby() {
  if (!state.code && !screens.lobby.classList.contains('on')) return;
  if (state.code) {
    $('room-code').textContent = state.code;
    $('wait-code').textContent = state.code;
  }
  const box = $('lobby-players');
  if (!box) return;
  const byRole = { sayed: null, yasmin: null };
  const me = state.players.me;
  const peer = state.players.peer;
  if (me) byRole[me.role] = me;
  if (peer) byRole[peer.role] = peer;
  box.innerHTML = ['sayed', 'yasmin'].map((role) => {
    const p = byRole[role];
    const img = role === 'sayed' ? 'assets/sayed.png' : 'assets/yasmin.png';
    const name = role === 'sayed' ? 'سيد' : 'ياسمين';
    if (!p) return `<div class="lp empty"><img src="${img}" alt=""/><b>${name}</b><div class="st">بتستنى…</div></div>`;
    return `<div class="lp"><img src="${img}" alt=""/><b>${p.name}</b><div class="st">${p.ready ? 'جاهز ✓' : 'داخل'}</div></div>`;
  }).join('');
  const n = (me ? 1 : 0) + (peer ? 1 : 0);
  $('lobby-status').textContent = n < 2 ? 'في انتظار الشريك… ابعتي الكود أو الـ QR' : 'اتنين جاهزين؟ دوسوا أنا جاهز';
  $('btn-ready').textContent = state.ready ? 'جاهز ✓ — دوس للإلغاء' : 'أنا جاهز';
}

function followHost(data) {
  if (!data) return;
  const lv = data.level | 0;
  if (data.hostRole) {
    const you = data.hostRole === 'sayed' ? 'yasmin' : 'sayed';
    if (state.role !== you) applyAssign(data.hostRole, you);
  }
  if (data.won) {
    if (game) { game.won = true; game.paused = true; }
    $('hud').classList.remove('hidden');
    celebrate(data.from != null ? data.from : Math.max(0, lv - 1));
    return;
  }
  if (data.story) {
    if (!screens.story.classList.contains('on') || state.level !== lv) openStory(lv);
    return;
  }
  if (data.playing) {
    const same = game && game.levelIndex === lv && $('hud') && !$('hud').classList.contains('hidden');
    if (!same || screens.story.classList.contains('on') || screens.lobby.classList.contains('on')) beginGame(lv);
  }
}

function hostPulse() {
  if (state.solo || !state.isHost || !net.ready) return;
  const playing = !!(game && !game.paused && !game.won && $('hud') && !$('hud').classList.contains('hidden'));
  net.send('sync', {
    level: state.level | 0,
    playing,
    won: !!(game && game.won),
    story: screens.story.classList.contains('on'),
    hostRole: state.role,
    from: game ? game.levelIndex : state.level,
  });
}

setInterval(hostPulse, 1200);

function maybeStart() {
  if (state.solo) return;
  if (!state.isHost) return;
  if (state.ready && state.players.peer && state.players.peer.ready) {
    net.send('start', { level: state.level });
    openStory(state.level);
  }
}

function openStory(levelIndex) {
  const lv = LEVELS[levelIndex];
  if (!lv) return;
  state.level = levelIndex;
  if (game) game.paused = true;
  const w = WORLDS[lv.world];
  const firstOfWorld = LEVELS.findIndex((l) => l.world === lv.world) === levelIndex;
  $('story-world').textContent = w.emoji;
  $('story-title').textContent = firstOfWorld ? w.name : lv.name;
  $('story-text').textContent = firstOfWorld ? w.story : (lv.hint || 'حلوا اللغز سوا');
  showScreenOnly('story');
  const btn = $('btn-story-go');
  if (!state.solo && !amHost()) {
    btn.textContent = 'استنى الهوست يبدأ الدور';
    btn.disabled = true;
    btn.onclick = (e) => { e.preventDefault(); toast('الهوست هو اللي بيبدأ المرحلة'); };
  } else {
    btn.disabled = false;
    btn.textContent = 'يلا نبدأ';
    btn.onclick = () => {
      if (!state.solo) net.send('begin', levelIndex);
      beginGame(levelIndex);
    };
  }
  if (state.isHost) hostPulse();
}

function setAbilityHud(role) {
  const btn = $('btn-skill');
  const chip = $('hud-you');
  if (role === 'sayed') {
    if (btn) { btn.querySelector('span').textContent = '⚒'; btn.querySelector('small').textContent = 'قوة'; }
    if (chip) chip.textContent = 'أنت سيد — القوة';
  } else {
    if (btn) { btn.querySelector('span').textContent = '💨'; btn.querySelector('small').textContent = 'اندفاع'; }
    if (chip) chip.textContent = 'أنت ياسمين — الاندفاع';
  }
}

function beginGame(levelIndex) {
  state.level = levelIndex;
  $('hud').classList.remove('hidden');
  $('win-banner').classList.add('hidden');
  $('finale').classList.add('hidden');
  for (const el of Object.values(screens)) el.classList.remove('on');

  // كل دور جديد: الهوست هو المتحكم في البداية (سيد في التدريب)
  if (state.solo) state.role = 'sayed';
  const startRole = state.solo ? 'sayed' : state.role;
  $('solo-switch').classList.toggle('hidden', !state.solo);
  const lv = LEVELS[levelIndex];
  if (!lv) return;
  const w = worldOf(levelIndex);
  $('hud-level').textContent = 'المرحلة ' + (levelIndex + 1);
  $('hud-world').textContent = w.emoji + ' ' + w.name;
  $('hud-hint').textContent = lv.hint;
  $('hud-hearts').textContent = '❤ ' + state.hearts;
  setAbilityHud(startRole);

  if (!game) {
    game = new Game($('c'), {
      solo: state.solo,
      role: startRole,
      level: levelIndex,
      hearts: state.hearts,
      onMove: (m) => { if (!state.solo && game && !game.paused && !game.won) net.send('move', m); },
      onObj: (k, v) => { if (!state.solo && game && !game.won) net.send('obj', { key: k, value: v }); },
      onWin,
      onHeart: () => {
        state.hearts += 1;
        $('hud-hearts').textContent = '❤ ' + state.hearts;
        if (!state.solo) net.send('hearts', state.hearts);
        toast('قلب!');
      },
      onToast: toast,
    });
    game.start();
  } else {
    game.solo = state.solo;
    game.myRole = startRole;
    game.ctrl = startRole;
    game.paused = false;
    game.won = false;
    game.peerLerp = {};
  }
  game.load(levelIndex);
  if (typeof game.setHostControl === 'function' && state.solo) game.setHostControl();
  if (state.isHost) hostPulse();
}

function onWin(levelIndex) {
  if (game) { game.won = true; game.paused = true; }
  state.unlocked = Math.max(state.unlocked, levelIndex + 2);
  state.level = levelIndex + 1;
  if (!state.solo && state.isHost) {
    net.send('win', { next: state.level, unlocked: state.unlocked, hearts: state.hearts, from: levelIndex });
    hostPulse();
  }
  celebrate(levelIndex);
}

function celebrate(levelIndex) {
  if (!$('win-banner').classList.contains('hidden') || !$('finale').classList.contains('hidden')) return;
  if (levelIndex >= LEVELS.length - 1) {
    $('finale').classList.remove('hidden');
    return;
  }
  $('win-msg').textContent = LEVELS[levelIndex + 1]
    ? ('الجاية: ' + LEVELS[levelIndex + 1].name)
    : 'خلصتوا العالم!';
  const nextBtn = $('btn-next');
  if (nextBtn) {
    const host = amHost();
    nextBtn.disabled = !host;
    nextBtn.textContent = host ? 'المرحلة التالية' : 'استنى الهوست يبدأ…';
  }
  $('win-banner').classList.remove('hidden');
}

function buildMap() {
  const root = $('map-scroll');
  root.innerHTML = WORLDS.map((w) => {
    const list = levelsInWorld(w.id);
    const cells = list.map((l) => {
      const open = l.index < state.unlocked || state.solo;
      const cur = l.index === state.level;
      return `<button class="lv ${open ? 'on' : 'lock'} ${cur ? 'cur' : ''}" data-i="${l.index}" ${open ? '' : 'disabled'}>${l.index + 1}</button>`;
    }).join('');
    return `<div class="world-block"><h3><span>${w.emoji} ${w.name}</span><span>${list.length} مراحل</span></h3><div class="lv-grid">${cells}</div></div>`;
  }).join('');
  root.querySelectorAll('.lv.on').forEach((b) => {
    b.onclick = () => {
      if (!amHost()) return toast('الهوست يختار المرحلة');
      const i = +b.dataset.i;
      if (!state.solo) net.send('setLevel', i);
      openStory(i);
    };
  });
  $('hearts-num').textContent = state.hearts;
}

function on(id, ev, fn) {
  const el = $(id);
  if (el) el.addEventListener(ev, fn);
}

on('btn-create', 'click', async () => {
  const btn = $('btn-create');
  if (btn) btn.disabled = true;
  state.solo = false;
  state.isHost = true;
  state.role = 'sayed';
  state.ready = false;
  state.players = { me: { name: 'سيد', role: 'sayed', ready: false } };
  toast('بنفتح الغرفة…');
  try {
    const code = await net.host();
    state.code = code;
    drawQR(code);
    renderLobby();
    showScreenOnly('lobby');
    toast('الغرفة جاهزة — ابعتي الكود ' + code);
  } catch (e) {
    toast('ما قدرناش نفتح غرفة. حدّث الصفحة وجرّب تاني');
  } finally {
    if (btn) btn.disabled = false;
  }
});

on('btn-join', 'click', () => showScreenOnly('join'));
on('btn-solo', 'click', () => {
  state.solo = true;
  state.unlocked = LEVELS.length;
  state.role = 'sayed';
  openStory(0);
});
on('lobby-back', 'click', goHome);
on('join-back', 'click', goHome);
on('map-back', 'click', () => {
  $('hud').classList.add('hidden');
  if (state.solo) goHome();
  else showScreenOnly('lobby');
});
on('btn-do-join', 'click', doJoin);
on('join-code', 'keydown', (e) => { if (e.key === 'Enter') doJoin(); });
on('join-code', 'input', () => {
  const el = $('join-code');
  if (!el) return;
  const v = digits(el.value).slice(0, 4);
  if (el.value !== v) el.value = v;
});
document.querySelectorAll('.who-btn').forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll('.who-btn').forEach((x) => x.classList.remove('on'));
    b.classList.add('on');
    state.joinRole = b.dataset.role;
  };
});
on('btn-copy', 'click', async () => {
  const url = location.origin + location.pathname + '?room=' + state.code;
  try {
    await navigator.clipboard.writeText(state.code + ' — ' + url);
    toast('اتنسخ الكود والرابط');
  } catch { toast(state.code); }
});
on('btn-share', 'click', async () => {
  const url = location.origin + location.pathname + '?room=' + state.code;
  const text = 'تعالي نلعب سيد وياسمين. الكود: ' + state.code;
  if (navigator.share) {
    try { await navigator.share({ title: 'سيد وياسمين', text, url }); } catch {}
  } else {
    try { await navigator.clipboard.writeText(url); toast('الرابط اتنسخ'); } catch {}
  }
});
on('btn-swap', 'click', () => {
  if (!amHost()) return toast('الهوست بس يبدّل الشخصيات');
  const hostRole = state.role === 'sayed' ? 'yasmin' : 'sayed';
  const you = hostRole === 'sayed' ? 'yasmin' : 'sayed';
  net.send('assign', { host: hostRole, you });
'sayed' ? 'yasmin' : 'sayed';
  net.send('assign', { host: hostRole, you });
  applyAssign(hostRole, you);
  toast('اتبدلت الشخصيات — الهوست يبدأ كل دور');
});
on('btn-ready', 'click', () => {
  state.ready = !state.ready;
  if (state.players.me) state.players.me.ready = state.ready;
  net.send('ready', state.ready);
  renderLobby();
  maybeStart();
});
on('btn-next', 'click', () => {
  if (!amHost()) {
    toast('استنى الهوست يفتح المرحلة الجاية');
    return;
  }
  const next = Math.min(LEVELS.length - 1, state.level);
  $('win-banner').classList.add('hidden');
  if (game) game.paused = true;
  if (!state.solo) net.send('setLevel', next);
  openStory(next);
});
on('btn-replay', 'click', () => {
  if (!amHost()) {
    toast('استنى الهوست يرجع اللعب');
    return;
  }
  $('finale').classList.add('hidden');
  state.level = 0;
  if (!state.solo) net.send('setLevel', 0);
  openStory(0);
});
on('btn-restart', 'click', () => {
  if (!game) return;
  if (state.solo) game.setHostControl();
  else { game.myRole = state.role; game.ctrl = state.role; }
  game.restart();
  setAbilityHud(game.ctrl);
  if (!state.solo) net.send('restart', 1);
});
on('btn-map', 'click', () => {
  if (game) game.paused = true;
  buildMap();
  showScreenOnly('map');
});
on('btn-hint', 'click', () => toast(LEVELS[state.level] ? LEVELS[state.level].hint : ''));
on('btn-switch', 'click', () => {
  if (!game) return;
  game.switchSolo();
  setAbilityHud(game.ctrl);
});
on('emotes', 'click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const em = b.dataset.e;
  const role = state.solo ? (game ? game.ctrl : 'sayed') : state.role;
  if (!state.solo) net.send('emote', { role, emote: em });
  if (game) game.showEmote(role, em);
  spawnBubble(em, role);
});
on('quick-chat', 'click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const t = b.dataset.c;
  const name = (state.solo ? (game && game.ctrl === 'yasmin' ? 'ياسمين' : 'سيد') : (state.role === 'sayed' ? 'سيد' : 'ياسمين'));
  toast(name + ': ' + t);
  if (!state.solo) net.send('chat', { name, text: t });
});

function spawnBubble(text, role) {
  if (!game) return;
  const p = game.players[role || state.role];
  if (!p) return;
  const pos = game.project(p);
  const d = document.createElement('div');
  d.className = 'bubble';
  d.textContent = text;
  d.style.left = pos.x + 'px';
  d.style.top = pos.y + 'px';
  $('bubbles').appendChild(d);
  setTimeout(() => d.remove(), 1800);
}

let joining = false;

async function doJoin() {
  if (joining) return;
  const input = $('join-code');
  const code = digits(input ? input.value : '').slice(0, 4);
  if (input) input.value = code;
  if (code.length < 4) {
    setJoinStatus('اكتبي الأربع أرقام كامل');
    return toast('اكتب الكود كامل');
  }
  joining = true;
  const btn = $('btn-do-join');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'بندور على الغرفة…';
  }
  setJoinStatus('بندور على غرفة ' + code + '… خلي صفحة سيد مفتوحة');
  state.solo = false;
  state.isHost = false;
  state.role = state.joinRole;
  state.ready = false;
  state.players = { me: { name: state.role === 'sayed' ? 'سيد' : 'ياسمين', role: state.role, ready: false } };
  toast('بندور على الغرفة…');
  try {
    await net.join(code);
    state.code = code;
    net.send('hello', { role: state.role, name: state.players.me.name });
    drawQR(code);
    renderLobby();
    showScreenOnly('lobby');
    toast('دخلتي الغرفة');
    setJoinStatus('');
  } catch (e) {
    const msg = (e && e.message) || 'الكود غلط أو سيد لسه ما فتحش الغرفة';
    setJoinStatus(msg);
    toast(msg);
  } finally {
    joining = false;
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'دخول';
    }
  }
}

function boot() {
  window.__gameReady = true;
  const q = new URLSearchParams(location.search);
  const room = digits(q.get('room')).slice(0, 4);
  showScreenOnly('home');
  if (room.length === 4) {
    $('join-code').value = room;
    showScreenOnly('join');
    setJoinStatus('الكود من الرابط جاهز — دوس دخول');
    setTimeout(() => { if (!state.code) doJoin(); }, 350);
  }
}
try {
  window.__gameReady = true;
} catch (e) {}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => setTimeout(boot, 200));
} else {
  setTimeout(boot, 200);
}

document.addEventListener('touchmove', (e) => {
  if (!screens.map.classList.contains('on') && !screens.home.classList.contains('on')) e.preventDefault();
}, { passive: false });
document.addEventListener('gesturestart', (e) => e.preventDefault());
