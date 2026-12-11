/* =====================================================================
 * game.js  -  Snake Arena: host-authoritative multiplayer snake (Slither / Snake.io style)
 *
 * RULES IMPLEMENTED (tags like [R03] are referenced in README / final checklist)
 *  [R01] Large circular arena with visible border; camera follows you and zooms out as you grow; minimap
 *  [R02] Steer toward mouse / touch joystick; boost = Space, mouse button or on-screen button
 *  [R03] Snake always moves, can never stop; turn rate is limited (no instant 180s)
 *  [R04] Fixed number of colored orbs kept on the map; eaten orbs respawn elsewhere
 *  [R05] Eating orbs grows the snake and raises the score
 *  [R06] Boost = more speed, costs mass (shrinks) and drops orbs behind; disabled at minimum length
 *  [R07] Head touching another snake's body = death; own body is harmless
 *  [R08] Head-to-head collision: BOTH snakes die (Snake.io / Slither-style head-on rule)
 *  [R09] Touching the arena border = death
 *  [R10] Death turns the snake into bigger orbs along its body, proportional to length; killer gets
 *        no automatic points (only by eating the orbs)
 *  [R11] Live score/length + live leaderboard of all players
 *  [R12] Game Over screen with final score + Respawn at a safe spawn point at initial length
 *  [R13] Rendering: smooth segmented body, eyes looking in movement direction, glowing orbs,
 *        boost glow, subtle grid
 *  [R14] Canvas 2D, 60 fps, view-culling; guests interpolate host snapshots
 *  [R15] Responsive; touch joystick; no scroll/zoom on mobile; Persian (RTL) + English
 *  [R16] Rooms: max 5 humans, 4-digit code, errors (wrong/none/full/connection), lobby, host/guest leave
 * ===================================================================== */
(function () {
  'use strict';

  var Net = SnakeNet.Net;
  var TAU = Math.PI * 2;
  function $(id) { return document.getElementById(id); }

  /* ------------------------------------------------------------------ constants */
  var MAX_PLAYERS = 5;
  var ARENA_R = 1400;            // arena radius (world units)
  var ORB_TARGET = 420;          // natural orbs always kept on the map  [R04]
  var ORB_CAP = 1400;            // hard cap including death / boost orbs
  var SEG = 11;                  // distance between body segments
  var START_MASS = 10, MIN_MASS = 10;
  var BASE_SPEED = 175, BOOST_SPEED = 330;
  var BOOST_COST = 6;            // mass per second while boosting
  var BOOST_DROP_EVERY = 0.2;    // s between dropped orbs while boosting
  var SIM_DT = 1 / 60;
  var NET_DIV = 3;               // host sends state every 3rd tick = 20 Hz
  var INTERP_MS = 110;           // guest render delay for interpolation
  var PEER_TIMEOUT = 5000;       // heartbeat timeout (ms)

  var SNAKE_COLORS = [
    { a: '#ff6b81', b: '#e8455e', h: '#ff95a5' },
    { a: '#45c8ff', b: '#2398dd', h: '#85dcff' },
    { a: '#63f5a6', b: '#2fcf7c', h: '#9cffcb' },
    { a: '#ffd95a', b: '#e9b625', h: '#ffe892' },
    { a: '#dc7dff', b: '#b550e8', h: '#eaa9ff' }
  ];
  var ORB_COLORS = ['#ff4d6d', '#ff9f1c', '#ffe14d', '#7cff6b', '#2ee6a6', '#3ddcff', '#4d8dff', '#a66bff', '#ff6bd6', '#ffffff'];

  /* ------------------------------------------------------------------ i18n */
  var I18N = {
    en: {
      title: 'Snake Arena', tagline: 'Real-time multiplayer · up to 5 players',
      create: 'Create Room', join: 'Join Room', enterCode: 'Enter the 4-digit room code', joinBtn: 'Join', back: 'Back',
      roomCode: 'Room code', copy: 'Copy', copied: 'Copied!', players: 'Players', yourName: 'Your name',
      start: 'Start Game', leave: 'Leave', waitHost: 'Waiting for the host to start…', hostTag: 'host', you: 'you',
      score: 'Score', length: 'Length', leaderboard: 'Leaderboard', gameOver: 'Game Over', finalScore: 'Final score',
      killedBy: 'Killed by {0}', hitWall: 'You hit the wall', respawn: 'Respawn', boost: 'BOOST',
      errBadCode: 'Enter a valid 4-digit code', errNoRoom: 'Room not found. Check the code (and that the host is online).',
      errFull: 'Room is full', errConn: 'Could not connect to any server. Check your network.',
      errHostLeft: 'Host left the game', errLost: 'Connection lost', errTimeout: 'The host did not respond',
      connecting: 'Connecting to {0} ({1}/{2})…', searching: 'Looking for the room on {0}…', failed: '{0} failed, trying next…',
      connected: 'Connected · {0}', disconnected: 'Disconnected', idle: 'Not connected',
      hint: 'Move the mouse to steer · Space or click to boost', hintTouch: 'Drag to steer · hold ⚡ to boost',
      creating: 'Creating room…', joining: 'Joining…', player: 'Player'
    },
    fa: {
      title: 'میدان مار', tagline: 'چندنفره آنلاین · تا ۵ بازیکن',
      create: 'ساخت اتاق', join: 'ورود به اتاق', enterCode: 'کد ۴ رقمی اتاق را وارد کنید', joinBtn: 'ورود', back: 'بازگشت',
      roomCode: 'کد اتاق', copy: 'کپی', copied: 'کپی شد!', players: 'بازیکنان', yourName: 'نام شما',
      start: 'شروع بازی', leave: 'خروج', waitHost: 'منتظر شروع بازی توسط میزبان…', hostTag: 'میزبان', you: 'شما',
      score: 'امتیاز', length: 'طول', leaderboard: 'جدول امتیازات', gameOver: 'بازی تمام شد', finalScore: 'امتیاز نهایی',
      killedBy: 'توسط {0} کشته شدی', hitWall: 'به دیوار خوردی', respawn: 'تولد دوباره', boost: 'شتاب',
      errBadCode: 'یک کد ۴ رقمی معتبر وارد کنید', errNoRoom: 'اتاق پیدا نشد. کد را بررسی کنید (و اینکه میزبان آنلاین باشد).',
      errFull: 'اتاق پر است', errConn: 'اتصال به هیچ سروری ممکن نشد. اینترنت خود را بررسی کنید.',
      errHostLeft: 'میزبان بازی را ترک کرد', errLost: 'ارتباط قطع شد', errTimeout: 'میزبان پاسخ نداد',
      connecting: 'اتصال به {0} ({1}/{2})…', searching: 'جستجوی اتاق در {0}…', failed: '{0} ناموفق بود، تلاش بعدی…',
      connected: 'متصل · {0}', disconnected: 'قطع شده', idle: 'متصل نیست',
      hint: 'برای هدایت ماوس را حرکت دهید · فاصله یا کلیک برای شتاب', hintTouch: 'برای هدایت بکشید · برای شتاب ⚡ را نگه دارید',
      creating: 'در حال ساخت اتاق…', joining: 'در حال ورود…', player: 'بازیکن'
    }
  };
  var lang = 'en';
  function t(k, a) {
    var s = (I18N[lang] && I18N[lang][k]) || I18N.en[k] || k;
    if (a) for (var i = 0; i < a.length; i++) s = s.replace('{' + i + '}', a[i]);
    return s;
  }
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }

  /* ------------------------------------------------------------------ helpers */
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function angDiff(from, to) { var d = (to - from) % TAU; if (d > Math.PI) d -= TAU; else if (d < -Math.PI) d += TAU; return d; }
  function segCount(m) { return Math.min(300, Math.floor(6 + m * 0.7)); }
  function radiusOf(m) { return Math.min(22, 7 + Math.sqrt(m) * 0.55); }
  function scoreOf(m) { return Math.max(0, Math.floor(m) - START_MASS); }
  function cleanName(s) { return String(s || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 14); }
  function rnd(a, b) { return a + Math.random() * (b - a); }
  function nowMs() { return performance.now(); }

  /* ------------------------------------------------------------------ state */
  var canvas = $('game'), ctx = canvas.getContext('2d');
  var mm = $('minimap'), mctx = mm.getContext('2d');
  var dpr = 1, W = 0, H = 0;

  var role = null;            // 'host' | 'guest' | null
  var phase = 'home';         // home | lobby | play
  var net = null, netStatus = { state: 'idle' };
  var busy = false;
  var myPid = SnakeNet.randomId();
  var mySlot = -1, roomCode = '', hostPid = null;
  var started = false;
  var myName = cleanName(store('snake4_name')) || '';
  var roster = new Map();     // slot -> {slot,name,pid,lastSeen,inp:{a,b}}  (guests keep slot->{slot,name})
  var myInput = { a: 0, b: 0 };   // steering angle (rad) + boost flag, shared by host and guest
  var playerState = 'alive';  // alive | dead  (local player)
  var respawnRequested = false;

  // host simulation
  var snakes = new Map(), orbs = [], pendingAdd = [], pendingRem = [];
  var nextOrbId = 1, natCount = 0, seq = 0, tickN = 0, acc = 0, lastStepT = 0;
  var hk = { roster: 0, pres: 0, orbs: 0, chk: 0 };

  // guest view
  var frames = [], gOrbs = new Map();
  var lastHostMsg = 0, lastSentA = 0, lastSentB = 0, lastSentT = 0, lastKeep = 0, lastRespawnSent = 0;
  var myAlive = false, lastMyMass = START_MASS;
  var joinWaiter = null, joinTimer = null;

  // rendering
  var cam = { x: 0, y: 0 }, zoom = 1.1;
  var viewSnakes = [], viewBySlot = new Map();
  var orbSprites = {};
  var lastLB = 0, lastHUD = 0;

  /* ------------------------------------------------------------------ UI helpers */
  var toastTimer = null;
  function toast(msg) {
    var el = $('toast'); el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2800);
  }

  function setScreen(name) {
    var ids = ['home', 'joinScr', 'lobby', 'dead'];
    ids.forEach(function (id) { $(id).classList.remove('active'); });
    var showHud = (name === 'play' || name === 'dead');
    if (name === 'home') $('home').classList.add('active');
    else if (name === 'join') $('joinScr').classList.add('active');
    else if (name === 'lobby') $('lobby').classList.add('active');
    else if (name === 'dead') $('dead').classList.add('active');
    $('hud').classList.toggle('hidden', !showHud);
  }

  function renderNet() {
    var s = netStatus, dot = $('netdot'), txt = $('nettext'), cls = 'dot', msg = '';
    switch (s.state) {
      case 'connecting': cls += ' wait'; msg = t('connecting', [s.host, s.index + 1, s.total]); break;
      case 'searching': cls += ' wait'; msg = t('searching', [s.host]); break;
      case 'failed': cls += ' bad'; msg = t('failed', [s.host]); break;
      case 'connected': cls += ' ok'; msg = t('connected', [s.host]); break;
      case 'closed': cls += ' bad'; msg = t('disconnected'); break;
      default: msg = t('idle');
    }
    dot.className = cls; txt.textContent = msg;
  }

  function applyLang() {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'fa' ? 'rtl' : 'ltr';
    var els = document.querySelectorAll('[data-i18n]');
    for (var i = 0; i < els.length; i++) els[i].textContent = t(els[i].getAttribute('data-i18n'));
    var ph = document.querySelectorAll('[data-i18n-ph]');
    for (i = 0; i < ph.length; i++) ph[i].placeholder = t(ph[i].getAttribute('data-i18n-ph'));
    $('langBtn').textContent = lang === 'fa' ? 'English' : 'فارسی';
    $('hint').textContent = document.body.classList.contains('touch') ? t('hintTouch') : t('hint');
    renderNet(); refreshLobby();
  }

  function defName(slot) { return t('player') + ' ' + (slot + 1); }
  function nameOf(slot) { var e = roster.get(slot); return e ? (e.name || defName(slot)) : defName(slot); }

  function refreshLobby() {
    var ul = $('playerList');
    ul.textContent = '';
    var arr = Array.from(roster.values()).sort(function (a, b) { return a.slot - b.slot; });
    arr.forEach(function (e) {
      var li = document.createElement('li');
      var sw = document.createElement('span'); sw.className = 'swatch'; sw.style.background = SNAKE_COLORS[e.slot % 5].a;
      var nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = e.name || defName(e.slot);
      li.appendChild(sw); li.appendChild(nm);
      if (e.slot === 0) { var tg = document.createElement('span'); tg.className = 'tag'; tg.textContent = t('hostTag'); li.appendChild(tg); }
      if (e.slot === mySlot) { var tg2 = document.createElement('span'); tg2.className = 'tag'; tg2.textContent = t('you'); li.appendChild(tg2); }
      ul.appendChild(li);
    });
    $('playerCount').textContent = arr.length + '/' + MAX_PLAYERS;
    $('roomCodeText').textContent = roomCode || '----';
    $('btnStart').classList.toggle('hidden', role !== 'host');
    $('lobbyWait').classList.toggle('hidden', role === 'host');
    var ni = $('nameInput');
    if (document.activeElement !== ni) ni.value = (roster.get(mySlot) && roster.get(mySlot).name) || myName;
  }

  /* ------------------------------------------------------------------ network flows */
  function makeNet() {
    var n = new Net({
      onStatus: function (s) { if (n === net) { netStatus = s; renderNet(); } },
      onMessage: function (kind, data, pid, retained) { if (n === net) onNetMessage(kind, data, pid, retained); },
      onClose: function () { if (n === net) onNetClose(); }
    });
    return n;
  }

  function resetSession() {
    role = null; phase = 'home'; started = false; mySlot = -1; roomCode = ''; hostPid = null;
    roster = new Map(); snakes = new Map(); orbs = []; pendingAdd = []; pendingRem = []; natCount = 0;
    frames = []; gOrbs = new Map(); myAlive = false; playerState = 'alive'; respawnRequested = false;
    viewSnakes = []; viewBySlot = new Map();
    clearTimeout(joinTimer); joinWaiter = null;
    netStatus = { state: 'idle' }; renderNet();
  }

  function leaveRoom(msgKey) {
    var n = net;
    if (n) {
      if (role === 'host') { n.send('state', ['X']); n.send('presence', { c: 0, h: myPid }, true); }
      else if (role === 'guest' && phase !== 'home') n.send('in/' + myPid, ['b']);
      n.close();
    }
    net = null;
    resetSession();
    setBusy(false);
    setScreen('home');
    var hm = $('homeMsg');
    hm.textContent = msgKey ? t(msgKey) : '';
    hm.className = 'msg' + (msgKey ? ' bad' : '');
    if (msgKey) toast(t(msgKey));
  }

  function abortConnect(screenName, msgEl, msgKey) {
    var n = net;
    if (n) n.close();
    net = null; resetSession(); setBusy(false);
    setScreen(screenName);
    msgEl.textContent = t(msgKey); msgEl.className = 'msg bad err';
  }

  function onNetClose() { if (phase !== 'home') leaveRoom('errLost'); }

  function setBusy(b) {
    busy = b;
    ['btnCreate', 'btnJoin', 'btnDoJoin'].forEach(function (id) { $(id).disabled = b; });
  }

  /* ---- host: create room ---- */
  async function createRoom() {
    if (busy) return;
    setBusy(true);
    $('homeMsg').className = 'msg'; $('homeMsg').textContent = t('creating');
    var n = makeNet(); net = n; role = 'host';
    try {
      for (var tries = 0; ; tries++) {
        var code = SnakeNet.randomCode();
        await n.connectHost(code, myPid);
        var p = await n.probePresence(1200);              // retained presence => code in use?
        var inUse = p && p.c === 1 && p.h !== myPid && Math.abs(Date.now() - (p.t || 0)) < 20000;
        if (!inUse) { roomCode = code; break; }
        if (tries >= 8) { var er = new Error('x'); er.code = 'conn'; throw er; }
        n.close();                                          // pick another code
      }
      await n.sub('in/+');
    } catch (e) {
      abortConnect('home', $('homeMsg'), 'errConn');
      return;
    }
    mySlot = 0; started = false; phase = 'lobby';
    roster = new Map();
    roster.set(0, { slot: 0, pid: myPid, name: cleanName(myName) || defName(0), lastSeen: nowMs(), inp: myInput });
    hk.roster = hk.pres = hk.orbs = hk.chk = nowMs();
    publishPresence();
    setBusy(false);
    $('homeMsg').textContent = '';
    setScreen('lobby'); refreshLobby();
  }

  function publishPresence() {
    if (role !== 'host' || !net) return;
    net.send('presence', { c: 1, h: myPid, n: roster.size, m: MAX_PLAYERS, s: started ? 1 : 0, t: Date.now() }, true);
  }

  function broadcastRoster() {
    if (role !== 'host' || !net) return;
    var arr = [];
    roster.forEach(function (e) { arr.push([e.slot, e.name]); });
    net.send('state', ['L', started ? 1 : 0, arr]);
    refreshLobby();
  }

  /* ---- guest: join room ---- */
  async function joinRoom() {
    if (busy) return;
    var code = $('codeInput').value.trim();
    var jm = $('joinMsg');
    if (!/^\d{4}$/.test(code)) { jm.textContent = t('errBadCode'); jm.className = 'msg bad err'; return; }
    setBusy(true); jm.className = 'msg'; jm.textContent = t('joining');
    var n = makeNet(); net = n; role = 'guest';
    var pres;
    try {
      pres = await n.connectGuest(code, myPid);
      await n.sub('state');
    } catch (e) {
      abortConnect('join', jm, e && e.code === 'noroom' ? 'errNoRoom' : 'errConn');
      return;
    }
    roomCode = code; hostPid = pres.h || null; lastHostMsg = nowMs();
    try {
      var slot = await awaitJoin(n);
      if (net !== n) return;
      mySlot = slot;
    } catch (e) {
      var key = e && e.code === 'full' ? 'errFull' : (e && e.code === 'timeout' ? 'errTimeout' : 'errNoRoom');
      abortConnect('join', jm, key);
      return;
    }
    setBusy(false); jm.textContent = '';
    phase = 'lobby'; roster = new Map(); roster.set(mySlot, { slot: mySlot, name: cleanName(myName) || defName(mySlot) });
    setScreen('lobby'); refreshLobby();
  }

  function awaitJoin(n) {
    return new Promise(function (resolve, reject) {
      var tries = 0;
      function attempt() {
        if (net !== n) return reject(new Error('cancel'));
        if (tries++ >= 4) { var e = new Error('timeout'); e.code = 'timeout'; return reject(e); }
        n.send('in/' + myPid, ['j', cleanName(myName)]);
        joinTimer = setTimeout(attempt, 1000);
      }
      joinWaiter = {
        ok: function (slot) { clearTimeout(joinTimer); joinWaiter = null; resolve(slot); },
        no: function (reason) { clearTimeout(joinTimer); joinWaiter = null; var e = new Error(reason); e.code = reason; reject(e); }
      };
      attempt();
    });
  }

  /* ---- message routing ---- */
  function onNetMessage(kind, data, pid, retained) {
    if (role === 'host') { if (kind === 'in') onHostIn(pid, data); return; }
    if (role === 'guest') {
      if (kind === 'state') onGuestState(data);
      else if (kind === 'presence') {
        if (data.c === 0 && (!data.h || data.h === hostPid) && phase !== 'home') leaveRoom('errHostLeft');
        else if (data.c === 1 && !retained) lastHostMsg = nowMs();
      }
    }
  }

  /* ================================================================== HOST ============ */
  function firstFreeSlot() { for (var i = 0; i < MAX_PLAYERS; i++) if (!roster.has(i)) return i; return -1; }
  function findByPid(pid) { var f = null; roster.forEach(function (e) { if (e.pid === pid) f = e; }); return f; }

  function onHostIn(pid, m) {
    if (!Array.isArray(m)) return;
    var type = m[0], ent = findByPid(pid);
    if (type === 'j') { handleJoin(pid, ent, m[1]); return; }
    if (!ent) return;
    ent.lastSeen = nowMs();
    if (type === 'i') { ent.inp.a = (+m[1] || 0) / 100; ent.inp.b = m[2] ? 1 : 0; }
    else if (type === 'n') { ent.name = cleanName(m[1]) || defName(ent.slot); broadcastRoster(); }
    else if (type === 'r') { if (started && !(snakes.get(ent.slot) && snakes.get(ent.slot).alive)) spawnSnake(ent.slot); }
    else if (type === 'b') removePlayer(ent);
  }

  function handleJoin(pid, ent, name) {
    if (ent) { net.send('state', ['a', pid, ent.slot]); return; }           // duplicate request -> re-ack
    var slot = firstFreeSlot();
    if (slot < 0) { net.send('state', ['d', pid, 'full']); return; }        // [R16] room full
    roster.set(slot, { slot: slot, pid: pid, name: cleanName(name) || defName(slot), lastSeen: nowMs(), inp: { a: 0, b: 0 } });
    net.send('state', ['a', pid, slot]);
    if (started) {                                                           // mid-game join into a free slot
      spawnSnake(slot);
      net.send('state', ['G', ARENA_R]);
      broadcastRoster(); sendState(); sendOrbSnapshot();
    }
    broadcastRoster(); publishPresence();
  }

  function removePlayer(ent) {                                               // [R16] guest disconnect -> orbs
    var s = snakes.get(ent.slot);
    if (s && s.alive) killSnake(s, -1);
    snakes.delete(ent.slot);
    roster.delete(ent.slot);
    broadcastRoster(); publishPresence();
  }

  /* ---- orbs ---- */
  function addOrb(x, y, v, c, nat) {
    var d = Math.hypot(x, y), lim = ARENA_R - 12;
    if (d > lim) { x *= lim / d; y *= lim / d; }
    if (orbs.length >= ORB_CAP) {
      for (var i = 0; i < orbs.length; i++) if (!orbs[i].nat) { removeOrbAt(i); break; }
    }
    var o = { id: nextOrbId++, x: x, y: y, v: v, c: c, nat: nat };
    orbs.push(o); pendingAdd.push(o);
    if (nat) natCount++;
  }
  function removeOrbAt(i) {
    var o = orbs[i];
    orbs[i] = orbs[orbs.length - 1]; orbs.pop();
    pendingRem.push(o.id);
    if (o.nat) natCount--;
  }
  function spawnNatural() {                                                  // [R04]
    var a = Math.random() * TAU, r = Math.sqrt(Math.random()) * (ARENA_R - 40);
    var q = Math.random(), v = q < 0.6 ? 1 : (q < 0.9 ? 2 : 3);
    addOrb(Math.cos(a) * r, Math.sin(a) * r, v, Math.floor(Math.random() * 10), true);
  }

  /* ---- snakes ---- */
  function spawnSnake(slot) {                                                // [R12] safe spawn
    var best = [0, 0], bestD = -1;
    for (var k = 0; k < 30; k++) {
      var a = Math.random() * TAU, rr = Math.sqrt(Math.random()) * ARENA_R * 0.7;
      var x = Math.cos(a) * rr, y = Math.sin(a) * rr, md = 1e9;
      snakes.forEach(function (o) {
        if (!o.alive) return;
        for (var i = 0; i < o.px.length; i += 3) {
          var d = Math.hypot(o.px[i] - x, o.py[i] - y); if (d < md) md = d;
        }
      });
      if (md > bestD) { bestD = md; best = [x, y]; }
      if (md > 700) break;
    }
    var ang = Math.atan2(-best[1], -best[0]) + rnd(-0.5, 0.5);
    var s = { slot: slot, alive: true, mass: START_MASS, angle: ang, tx: ang, wantBoost: false, boost: false, dropAcc: 0, px: [], py: [], r: radiusOf(START_MASS) };
    var n = segCount(START_MASS);
    for (var i = 0; i < n; i++) { s.px.push(best[0] - Math.cos(ang) * SEG * i); s.py.push(best[1] - Math.sin(ang) * SEG * i); }
    snakes.set(slot, s);
    if (slot === mySlot) { playerState = 'alive'; respawnRequested = false; }
  }

  function stepSnake(s, dt, inp, stale) {
    s.tx = inp.a;
    s.wantBoost = !!inp.b && !stale;
    var turn = 4.2 - Math.min(1.6, s.mass * 0.004);                          // [R03] limited turn rate
    var maxT = turn * dt;
    s.angle += clamp(angDiff(s.angle, s.tx), -maxT, maxT);
    var speed = BASE_SPEED;
    s.boost = s.wantBoost && s.mass > MIN_MASS + 0.6;                        // [R06] no boost at min length
    if (s.boost) {
      speed = BOOST_SPEED;
      s.mass -= BOOST_COST * dt;                                             // [R06] boost shrinks snake
      s.dropAcc += dt;
      if (s.dropAcc >= BOOST_DROP_EVERY) {                                   // [R06] ...and drops orbs behind
        s.dropAcc -= BOOST_DROP_EVERY;
        var li = s.px.length - 1;
        addOrb(s.px[li] + rnd(-4, 4), s.py[li] + rnd(-4, 4), 1, 10 + (s.slot % 5), false);
      }
    } else s.dropAcc = 0;
    var px = s.px, py = s.py;
    px[0] += Math.cos(s.angle) * speed * dt;                                 // [R03] always moving
    py[0] += Math.sin(s.angle) * speed * dt;
    for (var i = 1; i < px.length; i++) {                                    // chain follow keeps constant spacing
      var dx = px[i - 1] - px[i], dy = py[i - 1] - py[i], d = Math.hypot(dx, dy);
      if (d > SEG) { var k = (d - SEG) / d; px[i] += dx * k; py[i] += dy * k; }
    }
    var want = segCount(s.mass);
    while (px.length < want) { px.push(px[px.length - 1]); py.push(py[py.length - 1]); }
    while (px.length > want) { px.pop(); py.pop(); }
    s.r = radiusOf(s.mass);
  }

  function eatOrbs(s) {                                                      // [R05]
    var hx = s.px[0], hy = s.py[0], er = s.r + 9;
    for (var i = orbs.length - 1; i >= 0; i--) {
      var o = orbs[i], dx = o.x - hx, dy = o.y - hy, rr = er + 3 + o.v;
      if (dx * dx + dy * dy < rr * rr) { s.mass += o.v; removeOrbAt(i); }
    }
  }

  function killSnake(s, killerSlot) {                                        // [R10]
    if (!s.alive) return;
    s.alive = false; s.boost = false;
    var n = s.px.length, k = Math.max(3, Math.ceil(n / 3)), v = Math.max(2, s.mass * 0.9 / k);
    for (var j = 0; j < k; j++) {
      var i = Math.min(n - 1, Math.floor(j * n / k));
      addOrb(s.px[i] + rnd(-s.r, s.r) * 0.6, s.py[i] + rnd(-s.r, s.r) * 0.6, v, 10 + (s.slot % 5), false);
    }
    var sc = scoreOf(s.mass);
    if (net) net.send('state', ['D', s.slot, sc, killerSlot]);
    if (s.slot === mySlot) onLocalDeath(sc, killerSlot);
  }

  function checkCollisions() {
    var alive = [], deaths = [], i, j;
    snakes.forEach(function (s) { if (s.alive) alive.push(s); });
    var mark = {};
    for (i = 0; i < alive.length; i++) {
      var A = alive[i], hx = A.px[0], hy = A.py[0];
      if (Math.hypot(hx, hy) + A.r * 0.6 > ARENA_R) { deaths.push([A, -1]); mark[A.slot] = 1; continue; }   // [R09]
      for (j = 0; j < alive.length; j++) {
        if (i === j) continue;
        var B = alive[j], thr = (A.r + B.r) * 0.78;
        var dh = Math.hypot(hx - B.px[0], hy - B.py[0]);
        if (dh < thr) { if (!mark[A.slot]) { deaths.push([A, B.slot]); mark[A.slot] = 1; } break; }       // [R08] head-to-head: both die (B handled in its own pass)
        if (dh > B.px.length * SEG + thr) continue;                                                       // far from whole body
        var t2 = thr * thr, hit = false;
        for (var q = 1; q < B.px.length; q++) {                                                           // [R07] head vs other body
          var dx = hx - B.px[q], dy = hy - B.py[q];
          if (dx * dx + dy * dy < t2) { hit = true; break; }
        }
        if (hit) { if (!mark[A.slot]) { deaths.push([A, B.slot]); mark[A.slot] = 1; } break; }
      }
    }
    for (i = 0; i < deaths.length; i++) killSnake(deaths[i][0], deaths[i][1]);
  }

  function simTick(dt) {
    var tNow = nowMs();
    snakes.forEach(function (s) {
      if (!s.alive) return;
      var ent = roster.get(s.slot);
      var inp = ent ? ent.inp : { a: s.angle, b: 0 };
      var stale = ent && s.slot !== mySlot && (tNow - ent.lastSeen > 1500);
      stepSnake(s, dt, inp, stale);
      eatOrbs(s);
    });
    checkCollisions();
    while (natCount < ORB_TARGET) spawnNatural();                            // [R04] keep orb count fixed
  }

  /* ---- host -> everybody ---- */
  function encodePts(s) {
    var n = s.px.length, idx = [], i;
    for (i = 0; i < n; i += 2) idx.push(i);
    if (idx[idx.length - 1] !== n - 1) idx.push(n - 1);
    var out = [], px = 0, py = 0;
    for (i = 0; i < idx.length; i++) {
      var x = Math.round(s.px[idx[i]]), y = Math.round(s.py[idx[i]]);
      if (i === 0) out.push(x, y); else out.push(x - px, y - py);
      px = x; py = y;
    }
    return out;
  }
  function flatOrbs(list) {
    var out = [];
    for (var i = 0; i < list.length; i++) { var o = list[i]; out.push(o.id, Math.round(o.x), Math.round(o.y), Math.round(o.v * 10), o.c); }
    return out;
  }
  function sendState() {
    if (!net || !started) return;
    var arr = [];
    snakes.forEach(function (s) {
      if (s.alive) arr.push([s.slot, s.boost ? 3 : 1, Math.round(s.mass), Math.round(s.angle * 100), encodePts(s)]);
    });
    net.send('state', ['S', ++seq, arr, flatOrbs(pendingAdd), pendingRem]);
    pendingAdd = []; pendingRem = [];
  }
  function sendOrbSnapshot() { if (net) net.send('state', ['O', flatOrbs(orbs)]); }

  function startGame() {
    if (role !== 'host' || started) return;
    started = true; orbs = []; pendingAdd = []; pendingRem = []; nextOrbId = 1; natCount = 0; snakes.clear();
    while (natCount < ORB_TARGET) spawnNatural();
    pendingAdd = [];
    roster.forEach(function (e) { spawnSnake(e.slot); });
    net.send('state', ['G', ARENA_R]);
    broadcastRoster(); publishPresence();
    acc = 0; lastStepT = nowMs(); tickN = 0;
    sendState(); sendOrbSnapshot();
    enterGame();
  }

  function hostStep() {
    var t0 = nowMs(), dt = (t0 - lastStepT) / 1000;
    lastStepT = t0;
    if (!started) return;
    if (dt > 0.25) dt = 0.25;
    acc += dt;
    var steps = 0;
    while (acc >= SIM_DT && steps < 12) {
      simTick(SIM_DT); acc -= SIM_DT; steps++; tickN++;
      if (tickN % NET_DIV === 0) sendState();
    }
    if (steps >= 12) acc = 0;
  }

  function hostHousekeeping(tNow) {
    if (tNow - hk.roster > 1000) { hk.roster = tNow; broadcastRoster(); }   // also acts as lobby heartbeat
    if (tNow - hk.pres > 2000) { hk.pres = tNow; publishPresence(); }
    if (started && tNow - hk.orbs > 3000) { hk.orbs = tNow; sendState(); sendOrbSnapshot(); }
    if (tNow - hk.chk > 500) {                                               // guest heartbeat timeout
      hk.chk = tNow;
      var gone = [];
      roster.forEach(function (e) { if (e.slot !== 0 && tNow - e.lastSeen > PEER_TIMEOUT) gone.push(e); });
      gone.forEach(removePlayer);
    }
  }

  /* ================================================================== GUEST =========== */
  function decodePts(a) {
    var out = [], x = a[0], y = a[1];
    out.push(x, y);
    for (var i = 2; i + 1 < a.length; i += 2) { x += a[i]; y += a[i + 1]; out.push(x, y); }
    return out;
  }

  function onGuestState(m) {
    if (!Array.isArray(m)) return;
    lastHostMsg = nowMs();
    switch (m[0]) {
      case 'S': guestOnFrame(m); break;
      case 'O': {
        gOrbs.clear();
        var f = m[1];
        for (var i = 0; i + 4 < f.length; i += 5) gOrbs.set(f[i], { id: f[i], x: f[i + 1], y: f[i + 2], v: f[i + 3] / 10, c: f[i + 4] });
        break;
      }
      case 'L': {
        var map = new Map();
        m[2].forEach(function (e) { map.set(e[0], { slot: e[0], name: e[1] }); });
        roster = map; refreshLobby(); break;
      }
      case 'G': if (phase !== 'play' && mySlot >= 0 && phase === 'lobby') enterGame(); break;
      case 'D': if (m[1] === mySlot) onLocalDeath(m[2], m[3]); break;
      case 'a': if (m[1] === myPid && joinWaiter) joinWaiter.ok(m[2]); break;
      case 'd': if (m[1] === myPid && joinWaiter) joinWaiter.no(m[2]); break;
      case 'X': leaveRoom('errHostLeft'); break;
    }
  }

  function guestOnFrame(m) {
    var fr = { t: nowMs(), sn: new Map() }, list = m[2], i;
    for (i = 0; i < list.length; i++) {
      var e = list[i];
      fr.sn.set(e[0], { f: e[1], m: e[2], a: e[3] / 100, pts: decodePts(e[4]) });
    }
    frames.push(fr); if (frames.length > 12) frames.shift();
    var add = m[3] || [], rem = m[4] || [];
    for (i = 0; i + 4 < add.length; i += 5) gOrbs.set(add[i], { id: add[i], x: add[i + 1], y: add[i + 2], v: add[i + 3] / 10, c: add[i + 4] });
    for (i = 0; i < rem.length; i++) gOrbs.delete(rem[i]);
    var me = fr.sn.get(mySlot);
    if (me) {
      myAlive = true; lastMyMass = me.m;
      if (playerState === 'dead' && respawnRequested) { playerState = 'alive'; respawnRequested = false; setScreen('play'); }
    } else if (myAlive && playerState === 'alive') {            // fallback if the "D" message was lost
      onLocalDeath(scoreOf(lastMyMass), -1);
    }
  }

  function guestLoop(tNow) {
    if (!net || phase === 'home') return;
    if (tNow - lastHostMsg > PEER_TIMEOUT) { leaveRoom('errHostLeft'); return; }   // host heartbeat timeout
    if (phase === 'lobby') {
      if (tNow - lastKeep > 1000) { lastKeep = tNow; net.send('in/' + myPid, ['k']); }
      return;
    }
    // inputs: only when changed (<=30 Hz) + 250 ms keepalive resend
    var a = Math.round(myInput.a * 100), b = myInput.b ? 1 : 0;
    var changed = Math.abs(a - lastSentA) > 3 || b !== lastSentB;
    if ((changed && tNow - lastSentT >= 33) || tNow - lastSentT >= 250) {
      net.send('in/' + myPid, ['i', a, b]);
      lastSentA = a; lastSentB = b; lastSentT = tNow;
    }
    if (respawnRequested && playerState === 'dead' && tNow - lastRespawnSent > 800) {
      lastRespawnSent = tNow; net.send('in/' + myPid, ['r']);
    }
  }

  /* ================================================================== SHARED GAME FLOW ==== */
  function enterGame() {
    phase = 'play'; frames = []; gOrbs = new Map(); myAlive = false; playerState = 'alive'; respawnRequested = false;
    lastSentT = 0; lastMyMass = START_MASS;
    setScreen('play');
    var h = $('hint'); h.style.opacity = 1; h.textContent = document.body.classList.contains('touch') ? t('hintTouch') : t('hint');
    setTimeout(function () { h.style.opacity = 0; }, 7000);
    resize();
  }

  function onLocalDeath(score, killer) {                                        // [R12]
    if (playerState === 'dead') return;
    playerState = 'dead'; myAlive = false; respawnRequested = false;
    $('deadScore').textContent = score;
    $('deadReason').textContent = killer >= 0 ? t('killedBy', [nameOf(killer)]) : t('hitWall');
    setScreen('dead');
  }

  function respawn() {                                                          // [R12]
    if (playerState !== 'dead') return;
    if (role === 'host') { spawnSnake(mySlot); playerState = 'alive'; setScreen('play'); }
    else { respawnRequested = true; lastRespawnSent = nowMs(); net && net.send('in/' + myPid, ['r']); }
  }

  /* ================================================================== INPUT =============== */
  var mouseDown = false, spaceDown = false, btnDown = false, joyId = null;
  function updateBoost() { myInput.b = (mouseDown || spaceDown || btnDown) ? 1 : 0; $('boostBtn').classList.toggle('on', !!btnDown); }

  function setupInput() {
    if ('ontouchstart' in window || (navigator.maxTouchPoints || 0) > 0) document.body.classList.add('touch');
    function mouseAngle(e) { myInput.a = Math.atan2(e.clientY - H / 2, e.clientX - W / 2); }       // [R02]
    canvas.addEventListener('pointerdown', function (e) {
      if (phase !== 'play') return;
      if (e.pointerType === 'mouse') { mouseAngle(e); if (e.button === 0) { mouseDown = true; updateBoost(); } return; }
      document.body.classList.add('touch');
      if (joyId === null) {
        joyId = e.pointerId;
        var jb = $('joyBase'); jb.style.left = e.clientX + 'px'; jb.style.top = e.clientY + 'px'; jb.style.display = 'block';
        $('joyKnob').style.transform = 'translate(0,0)';
        joyOx = e.clientX; joyOy = e.clientY;
        try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      }
    });
    var joyOx = 0, joyOy = 0;
    canvas.addEventListener('pointermove', function (e) {
      if (e.pointerType === 'mouse') { if (phase === 'play') mouseAngle(e); return; }
      if (e.pointerId !== joyId) return;
      var dx = e.clientX - joyOx, dy = e.clientY - joyOy, len = Math.hypot(dx, dy);
      if (len > 8) myInput.a = Math.atan2(dy, dx);
      var k = len > 45 ? 45 / len : 1;
      $('joyKnob').style.transform = 'translate(' + dx * k + 'px,' + dy * k + 'px)';
    });
    function up(e) {
      if (e.pointerType === 'mouse') { mouseDown = false; updateBoost(); return; }
      if (e.pointerId === joyId) { joyId = null; $('joyBase').style.display = 'none'; }
    }
    canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    window.addEventListener('mouseup', function () { mouseDown = false; updateBoost(); });

    var bb = $('boostBtn');
    bb.addEventListener('pointerdown', function (e) { e.preventDefault(); btnDown = true; updateBoost(); try { bb.setPointerCapture(e.pointerId); } catch (_) {} });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (ev) { bb.addEventListener(ev, function () { btnDown = false; updateBoost(); }); });

    window.addEventListener('keydown', function (e) {
      if (e.code === 'Space' && phase === 'play' && document.activeElement.tagName !== 'INPUT') { e.preventDefault(); spaceDown = true; updateBoost(); }
    });
    window.addEventListener('keyup', function (e) { if (e.code === 'Space') { spaceDown = false; updateBoost(); } });
    window.addEventListener('blur', function () { spaceDown = mouseDown = btnDown = false; updateBoost(); });
    document.addEventListener('gesturestart', function (e) { e.preventDefault(); });
    document.addEventListener('touchmove', function (e) { if (phase === 'play') e.preventDefault(); }, { passive: false });
  }

  /* ================================================================== RENDERING =========== */
  function makeOrbSprite(color) {
    var c = document.createElement('canvas'); c.width = c.height = 48;
    var g = c.getContext('2d'), gr = g.createRadialGradient(24, 24, 0, 24, 24, 24);
    gr.addColorStop(0, 'rgba(255,255,255,0.95)'); gr.addColorStop(0.18, color); gr.addColorStop(0.42, color);
    gr.addColorStop(0.55, color + '88'); gr.addColorStop(1, color + '00');
    g.fillStyle = gr; g.fillRect(0, 0, 48, 48);
    return c;
  }
  function orbSprite(ci) {
    var s = orbSprites[ci];
    if (!s) s = orbSprites[ci] = makeOrbSprite(ci < 10 ? ORB_COLORS[ci] : SNAKE_COLORS[(ci - 10) % 5].a);
    return s;
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    mm.width = 120 * dpr; mm.height = 120 * dpr;
  }

  // Interpolated snapshot for guests: blend two host states around (now - INTERP_MS).   [R14]
  function expandPts(flat) {
    var n = flat.length / 2, xs = [], ys = [];
    for (var i = 0; i < n - 1; i++) {
      var i0 = Math.max(0, i - 1) * 2, i1 = i * 2, i2 = (i + 1) * 2, i3 = Math.min(n - 1, i + 2) * 2;
      xs.push(flat[i1]); ys.push(flat[i1 + 1]);
      xs.push(0.5 * (2 * flat[i1] + (flat[i2] - flat[i0]) * 0.5 + (2 * flat[i0] - 5 * flat[i1] + 4 * flat[i2] - flat[i3]) * 0.25 + (-flat[i0] + 3 * flat[i1] - 3 * flat[i2] + flat[i3]) * 0.125));
      ys.push(0.5 * (2 * flat[i1 + 1] + (flat[i2 + 1] - flat[i0 + 1]) * 0.5 + (2 * flat[i0 + 1] - 5 * flat[i1 + 1] + 4 * flat[i2 + 1] - flat[i3 + 1]) * 0.25 + (-flat[i0 + 1] + 3 * flat[i1 + 1] - 3 * flat[i2 + 1] + flat[i3 + 1]) * 0.125));
    }
    xs.push(flat[(n - 1) * 2]); ys.push(flat[(n - 1) * 2 + 1]);
    return { xs: xs, ys: ys };
  }
  function lerpPts(pa, pb, al) {
    var n = pb.length, m = Math.min(pa.length, n), out = new Array(n), i;
    for (i = 0; i < m; i++) out[i] = pa[i] + (pb[i] - pa[i]) * al;
    for (i = m; i < n; i++) out[i] = pb[i];
    return out;
  }

  function buildView() {
    viewSnakes = []; viewBySlot = new Map();
    if (role === 'host') {
      snakes.forEach(function (s) {
        if (!s.alive) return;
        var v = { slot: s.slot, boost: s.boost, mass: s.mass, angle: s.angle, xs: s.px, ys: s.py };
        viewSnakes.push(v); viewBySlot.set(s.slot, v);
      });
      return;
    }
    if (!frames.length) return;
    var rt = nowMs() - INTERP_MS, a = -1, i;
    for (i = 0; i < frames.length; i++) if (frames[i].t <= rt) a = i;
    var fa = a >= 0 ? frames[a] : null, fb = (a >= 0 && a < frames.length - 1) ? frames[a + 1] : null;
    var cur = fb || fa || frames[0], al = 1;
    if (fa && fb) al = clamp((rt - fa.t) / Math.max(1, fb.t - fa.t), 0, 1);
    cur.sn.forEach(function (sb, slot) {
      var sa = (fa && fb) ? fa.sn.get(slot) : null, pts = sb.pts, mass = sb.m, ang = sb.a;
      if (sa) { pts = lerpPts(sa.pts, sb.pts, al); mass = sa.m + (sb.m - sa.m) * al; ang = sa.a + angDiff(sa.a, sb.a) * al; }
      var e = expandPts(pts);
      var v = { slot: slot, boost: !!(sb.f & 2), mass: mass, angle: ang, xs: e.xs, ys: e.ys };
      viewSnakes.push(v); viewBySlot.set(slot, v);
    });
  }

  function drawSnake(v, sc, vw) {
    var col = SNAKE_COLORS[v.slot % 5], r = radiusOf(v.mass), xs = v.xs, ys = v.ys, n = xs.length, i;
    if (!n) return;
    var minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9;
    for (i = 0; i < n; i += 4) { if (xs[i] < minx) minx = xs[i]; if (xs[i] > maxx) maxx = xs[i]; if (ys[i] < miny) miny = ys[i]; if (ys[i] > maxy) maxy = ys[i]; }
    if (maxx + r * 2 < vw.l || minx - r * 2 > vw.r || maxy + r * 2 < vw.t || miny - r * 2 > vw.b) return;   // cull
    var denom = Math.max(1, n - 1);
    if (v.boost) {                                                                    // boost glow
      ctx.globalAlpha = 0.2; ctx.fillStyle = col.a;
      for (i = 0; i < n; i += 3) { ctx.beginPath(); ctx.arc(xs[i], ys[i], r * (1 - 0.35 * i / denom) * 1.8, 0, TAU); ctx.fill(); }
      ctx.globalAlpha = 1;
    }
    for (i = n - 1; i >= 0; i--) {                                                    // body, tail -> head
      var x = xs[i], y = ys[i];
      if (x < vw.l - r || x > vw.r + r || y < vw.t - r || y > vw.b + r) continue;
      ctx.fillStyle = ((i >> 1) & 1) ? col.a : col.b;
      ctx.beginPath(); ctx.arc(x, y, r * (1 - 0.35 * i / denom), 0, TAU); ctx.fill();
    }
    var hx = xs[0], hy = ys[0], ca = Math.cos(v.angle), sa = Math.sin(v.angle);       // head + eyes [R13]
    ctx.fillStyle = col.h; ctx.beginPath(); ctx.arc(hx, hy, r * 1.05, 0, TAU); ctx.fill();
    var er = r * 0.38, fwd = r * 0.38, side = r * 0.55;
    for (var k = -1; k <= 1; k += 2) {
      var ex = hx + ca * fwd - sa * side * k, ey = hy + sa * fwd + ca * side * k;
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(ex, ey, er, 0, TAU); ctx.fill();
      ctx.fillStyle = '#10131c'; ctx.beginPath(); ctx.arc(ex + ca * er * 0.35, ey + sa * er * 0.35, er * 0.55, 0, TAU); ctx.fill();
    }
    ctx.font = '600 ' + (13 / sc) + 'px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.lineWidth = 3 / sc; ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.fillStyle = '#fff';
    var nm = nameOf(v.slot);
    ctx.strokeText(nm, hx, hy - r - 10 / sc); ctx.fillText(nm, hx, hy - r - 10 / sc);
  }

  function draw(ts) {
    var tNow = nowMs();
    buildView();
    var me = viewBySlot.get(mySlot);
    if (me) { cam.x = me.xs[0]; cam.y = me.ys[0]; lastMyMass = me.mass; }
    var zt = Math.max(0.5, 1.15 - lastMyMass * 0.0011);                               // [R01] zoom out as you grow
    zoom += (zt - zoom) * 0.05;
    var sc = Math.min(W, H) / 650 * zoom;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#04060b'; ctx.fillRect(0, 0, W, H);
    ctx.setTransform(dpr * sc, 0, 0, dpr * sc, dpr * (W / 2 - cam.x * sc), dpr * (H / 2 - cam.y * sc));
    var vw = { l: cam.x - W / 2 / sc, r: cam.x + W / 2 / sc, t: cam.y - H / 2 / sc, b: cam.y + H / 2 / sc };

    ctx.fillStyle = '#0e1524'; ctx.beginPath(); ctx.arc(0, 0, ARENA_R, 0, TAU); ctx.fill();   // [R01] arena
    ctx.save(); ctx.clip();                                                                // [R13] subtle grid
    ctx.strokeStyle = 'rgba(120,160,255,0.07)'; ctx.lineWidth = 1.5 / sc; ctx.beginPath();
    var gs = 90, x0 = Math.floor(vw.l / gs) * gs, y0 = Math.floor(vw.t / gs) * gs, g;
    for (g = x0; g <= vw.r; g += gs) { ctx.moveTo(g, vw.t); ctx.lineTo(g, vw.b); }
    for (g = y0; g <= vw.b; g += gs) { ctx.moveTo(vw.l, g); ctx.lineTo(vw.r, g); }
    ctx.stroke(); ctx.restore();

    var list = role === 'host' ? orbs : gOrbs.values();                                      // orbs (culled)
    for (var o of list) {
      if (o.x < vw.l - 30 || o.x > vw.r + 30 || o.y < vw.t - 30 || o.y > vw.b + 30) continue;
      var rr = (3.5 + Math.min(8, o.v * 1.1)) * 2.6 * (1 + 0.07 * Math.sin(tNow * 0.004 + o.id));
      ctx.drawImage(orbSprite(o.c), o.x - rr / 2, o.y - rr / 2, rr, rr);
    }

    var i;
    for (i = 0; i < viewSnakes.length; i++) if (viewSnakes[i].slot !== mySlot) drawSnake(viewSnakes[i], sc, vw);
    if (me) drawSnake(me, sc, vw);

    if (Math.hypot(cam.x, cam.y) + Math.max(W, H) / sc / 2 > ARENA_R - 40) {                // [R01] visible border
      ctx.shadowColor = '#ff3b5c'; ctx.shadowBlur = 24;
      ctx.strokeStyle = '#ff4466'; ctx.lineWidth = 12; ctx.beginPath(); ctx.arc(0, 0, ARENA_R + 6, 0, TAU); ctx.stroke();
      ctx.shadowBlur = 0;
    }

    if (phase === 'play') {
      if (tNow - lastHUD > 100) { lastHUD = tNow; updateScore(me); }
      if (tNow - lastLB > 250) { lastLB = tNow; updateLeaderboard(); }
      drawMinimap(me);
    }
  }

  function updateScore(me) {                                                                 // [R11]
    var m = me ? me.mass : START_MASS;
    $('scoreVal').textContent = me ? scoreOf(m) : 0;
    $('lenVal').textContent = me ? segCount(m) : 0;
  }

  function updateLeaderboard() {                                                             // [R11]
    var rows = [];
    roster.forEach(function (e) { var v = viewBySlot.get(e.slot); rows.push({ slot: e.slot, name: e.name || defName(e.slot), mass: v ? v.mass : -1 }); });
    rows.sort(function (a, b) { return b.mass - a.mass; });
    var ol = $('lbList'); ol.textContent = '';
    rows.forEach(function (r) {
      var li = document.createElement('li');
      li.className = (r.slot === mySlot ? 'me ' : '') + (r.mass < 0 ? 'dead' : '');
      var sw = document.createElement('span'); sw.className = 'sw'; sw.style.background = SNAKE_COLORS[r.slot % 5].a;
      var nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = r.name;
      var sc = document.createElement('span'); sc.className = 'sc'; sc.textContent = r.mass < 0 ? '–' : scoreOf(r.mass);
      li.appendChild(sw); li.appendChild(nm); li.appendChild(sc); ol.appendChild(li);
    });
  }

  function drawMinimap(me) {                                                                 // [R01] minimap
    var s = mm.width, R = s / 2 - 4 * dpr;
    mctx.setTransform(1, 0, 0, 1, 0, 0); mctx.clearRect(0, 0, s, s);
    mctx.strokeStyle = 'rgba(255,90,110,.85)'; mctx.lineWidth = 2 * dpr;
    mctx.beginPath(); mctx.arc(s / 2, s / 2, R, 0, TAU); mctx.stroke();
    viewSnakes.forEach(function (v) {
      var x = s / 2 + v.xs[0] / ARENA_R * R, y = s / 2 + v.ys[0] / ARENA_R * R;
      mctx.fillStyle = SNAKE_COLORS[v.slot % 5].a;
      mctx.beginPath(); mctx.arc(x, y, (v.slot === mySlot ? 4.5 : 3) * dpr, 0, TAU); mctx.fill();
      if (v.slot === mySlot) { mctx.strokeStyle = '#fff'; mctx.lineWidth = 1.5 * dpr; mctx.stroke(); }
    });
  }

  function frameLoop(ts) { draw(ts); requestAnimationFrame(frameLoop); }

  /* ================================================================== TICKER ============== */
  // A Web Worker timer keeps the host simulation running at full speed even when its tab is in
  // the background (rAF / setInterval on the main thread get throttled by browsers).
  function startTicker(fn) {
    try {
      var blob = new Blob(['setInterval(function(){postMessage(0)},16)'], { type: 'application/javascript' });
      var w = new Worker(URL.createObjectURL(blob));
      w.onmessage = fn;
      return;
    } catch (e) {}
    setInterval(fn, 16);
  }
  function tick16() {
    var tn = nowMs();
    if (role === 'host') { hostStep(); hostHousekeeping(tn); }
    else if (role === 'guest') guestLoop(tn);
  }

  /* ================================================================== UI WIRING =========== */
  function copyText(txt) {
    function fallback() {
      var ta = document.createElement('textarea'); ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = 0;
      document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (e) {} document.body.removeChild(ta);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).catch(fallback); else fallback();
    toast(t('copied'));
  }

  function init() {
    var saved = store('snake4_lang');
    lang = saved || ((navigator.language || '').toLowerCase().indexOf('fa') === 0 ? 'fa' : 'en');
    resize(); window.addEventListener('resize', resize); window.addEventListener('orientationchange', resize);
    setupInput();
    applyLang();

    $('langBtn').onclick = function () { lang = lang === 'fa' ? 'en' : 'fa'; store('snake4_lang', lang); applyLang(); };
    $('btnCreate').onclick = createRoom;
    $('btnJoin').onclick = function () { $('joinMsg').textContent = ''; setScreen('join'); $('codeInput').focus(); };
    $('btnJoinBack').onclick = function () { setScreen('home'); };
    $('btnDoJoin').onclick = joinRoom;
    $('codeInput').addEventListener('input', function () { this.value = this.value.replace(/\D/g, '').slice(0, 4); });
    $('codeInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') joinRoom(); });
    $('btnCopy').onclick = function () { copyText(roomCode); };
    $('btnStart').onclick = startGame;
    $('btnLeaveLobby').onclick = function () { leaveRoom(null); };
    $('btnLeaveGame').onclick = function () { leaveRoom(null); };
    $('btnLeaveDead').onclick = function () { leaveRoom(null); };
    $('btnRespawn').onclick = respawn;

    var nameTimer = null, ni = $('nameInput');
    ni.addEventListener('input', function () {
      clearTimeout(nameTimer);
      nameTimer = setTimeout(function () {
        myName = cleanName(ni.value); store('snake4_name', myName);
        if (role === 'host') { var e = roster.get(0); if (e) { e.name = myName || defName(0); broadcastRoster(); } }
        else if (role === 'guest' && net) net.send('in/' + myPid, ['n', myName]);
      }, 300);
    });
    window.addEventListener('beforeunload', function () { if (net) { if (role === 'host') { net.send('state', ['X']); net.send('presence', { c: 0, h: myPid }, true); } else if (role === 'guest') net.send('in/' + myPid, ['b']); } });

    var qp = /[?&]join=(\d{4})/.exec(location.search);
    if (qp) { $('codeInput').value = qp[1]; setScreen('join'); }

    startTicker(tick16);
    requestAnimationFrame(frameLoop);
  }

  init();
})();
