/* wired_room フロントエンド（実データ版）。
   見た目・操作感は mock.html v4 を維持し、状態は /api/space から取る。
   URL はすべて相対（Ingress 配下でもそのまま動く）。 */
(function () {
'use strict';
var SKINS = window.WiredArt.SKINS;
var STR = window.WiredArt.STR;
var EXTRA = {
  ja: {
    noteReal: 'lofi再生中は、点灯中のライト=コード / 再生中のメディア=ベース / onのスイッチ=メロディ / 在室=ベル / カーテン開度=雨音、として部屋の状態が音楽レイヤーになります。',
    demoBadge: '（デモ用フェイクHAで動作中）',
    emptyAdmin: 'まだ何も置かれていません。下の「境界」からエンティティを追加してください。',
    emptyUser: 'まだ何も置かれていません。管理者がエンティティを追加すると、ここに現れます。',
    catalog: 'エンティティを選ぶ', searchPh: '名前・entity_idで検索',
    add: '追加', blockedDomain: '境界に入れられないドメイン',
    allowList: '利用できるエンティティ', modeRead: '読み取り専用', modeControl: '操作可',
    confirmLabel: '確認あり', confirmOff: '確認なし', removeAllow: '外す',
    readOnlyNote: 'このエンティティは読み取り専用です。',
    confirmAction: '本当に操作しますか？', variant: '姿を変える',
    temperature: '設定温度', percentage: '風量', value: '値', option: '選択',
    press: '押す', fanOn: '回す', fanOff: '止める',
    devAsUser: '一般ユーザーとして見る', devAsAdmin: '管理者として見る',
    loadError: '読み込みに失敗しました。再読み込みしてください。',
    currentTemp: '現在'
  },
  en: {
    noteReal: 'While lofi plays, room states become music layers: lights on = chords, media playing = bass, switches on = melody, presence = bell, curtain openness = rain.',
    demoBadge: '(running on the demo fake HA)',
    emptyAdmin: 'Nothing placed yet. Add entities from the boundary panel below.',
    emptyUser: 'Nothing placed yet. Objects appear here once an admin adds entities.',
    catalog: 'Choose entities', searchPh: 'Search by name or entity_id',
    add: 'Add', blockedDomain: 'domain not allowed in the space',
    allowList: 'Allowed entities', modeRead: 'read-only', modeControl: 'controllable',
    confirmLabel: 'confirm', confirmOff: 'no confirm', removeAllow: 'Remove',
    readOnlyNote: 'This entity is read-only in this space.',
    confirmAction: 'Really do this?', variant: 'Change form',
    temperature: 'Target temp', percentage: 'Fan speed', value: 'Value', option: 'Option',
    press: 'Press', fanOn: 'Start', fanOff: 'Stop',
    devAsUser: 'View as regular user', devAsAdmin: 'View as admin',
    loadError: 'Failed to load. Please reload.',
    currentTemp: 'now'
  }
};
['ja', 'en'].forEach(function (l) {
  Object.keys(EXTRA[l]).forEach(function (k) { STR[l][k] = EXTRA[l][k]; });
});

var prefs = { mode: 'play', night: true, showLabels: true, lang: 'ja',
  selected: null, uiHidden: false, theme: 'dusk',
  music: { chords: 'yuttari', bass: 'root', melody: 'sparse', rhythm: 'hat' },
  muse: { x: 56, y: 88 } };
var museBubble = '';
var museBlink = false;
var MUSIC_PRESETS = {
  dusk: { theme: 'dusk', night: false,
    music: { chords: 'yuttari', bass: 'root', melody: 'sparse', rhythm: 'hat' } },
  midnight: { theme: 'midnight', night: true,
    music: { chords: 'setsunai', bass: 'walk', melody: 'sparse', rhythm: 'swing' } },
  rain: { theme: 'rain', night: false,
    music: { chords: 'akarui', bass: 'root', melody: 'kirakira', rhythm: 'rain' } },
  sunday: { theme: 'sunday', night: false,
    music: { chords: 'akarui', bass: 'bounce', melody: 'sing', rhythm: 'hat' } }
};
try {
  var saved = JSON.parse(localStorage.getItem('wired-room-prefs') || 'null');
  if (saved) Object.keys(prefs).forEach(function (k) {
    if (saved[k] === undefined) return;
    if (k === 'muse' && saved.muse) {
      if (typeof saved.muse.x === 'number') prefs.muse.x = saved.muse.x;
      if (typeof saved.muse.y === 'number') prefs.muse.y = saved.muse.y;
    } else if (k === 'music' && saved.music) {
      Object.keys(prefs.music).forEach(function (m) {
        if (saved.music[m] !== undefined) prefs.music[m] = saved.music[m];
      });
    } else prefs[k] = saved[k];
  });
} catch (e) { /* localStorage 不可でも動く */ }
function savePrefs() {
  try { localStorage.setItem('wired-room-prefs', JSON.stringify(prefs)); } catch (e) {}
}
var toastTimer = null;
function showToast(msg) {
  var el = document.getElementById('vr-toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { el.classList.remove('show'); }, 6000);
}
function applyUI() {
  var wrap = document.querySelector('.vr-wrap');
  if (wrap) wrap.classList.toggle('ui-hidden', !!prefs.uiHidden);
}
function t(k) { return (STR[prefs.lang] && STR[prefs.lang][k]) || STR.ja[k] || k; }
function esc(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

var D = { allowlist: [], objects: [], entities: {}, me: null };
var catalog = null;
var catalogError = '';
var catalogQuery = '';
var lastGlitch = null;
var dragging = false;
var pointerDown = false; // 押下中はポーリング再描画を止める（クリック消失防止）
var dragState = null;
var lastBarSig = '', lastRoomSig = '', lastPanelSig = '';
var AS = null;
try { AS = new URLSearchParams(location.search).get('as'); } catch (e) {}

function api(path, opts) {
  opts = opts || {};
  var url = path + (AS ? '?as=' + encodeURIComponent(AS) : '');
  var init = { method: opts.method || 'GET', headers: {} };
  if (opts.body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(opts.body);
  }
  return fetch(url, init).then(function (res) {
    return res.json().catch(function () { return {}; }).then(function (data) {
      if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
      return data;
    });
  });
}

function entryOf(eid) {
  for (var i = 0; i < D.allowlist.length; i++)
    if (D.allowlist[i].entity_id === eid) return D.allowlist[i];
  return null;
}
function objectOf(eid) {
  for (var i = 0; i < D.objects.length; i++)
    if (D.objects[i].entity_id === eid) return D.objects[i];
  return null;
}
function kindOf(entity, obj) {
  if (obj && obj.art) return obj.art;
  var d = entity.domain, v = (obj && obj.variant) || '';
  if (d === 'light') return v === 'moon' ? 'moon' : 'star';
  if (d === 'cover') return 'cover';
  if (d === 'media_player') return 'media';
  if (d === 'sensor' || d === 'number' || d === 'select') return 'sensor';
  if (d === 'binary_sensor') return 'binary';
  if (d === 'vacuum') return 'vacuum';
  if (d === 'lock') return 'lock';
  if (d === 'climate' || d === 'fan') return 'fan';
  return v === 'sleep' ? 'sleep' : 'candy'; // switch / input_boolean / script / button
}
function viewOf(entity) {
  var a = entity.attributes || {}, s = entity.state;
  var v = { on: s === 'on', state: s };
  v.brightness = a.brightness != null ? Math.round(a.brightness / 255 * 100)
    : (s === 'on' ? 100 : 0);
  v.open = a.current_position != null ? a.current_position : (s === 'open' ? 100 : 0);
  v.playing = s === 'playing';
  v.volume = Math.round((a.volume_level || 0) * 100);
  v.title = a.media_title || '';
  v.value = s + (a.unit_of_measurement ? ' ' + a.unit_of_measurement : '');
  v.cleaning = s === 'cleaning';
  v.locked = s === 'locked';
  v.percentage = a.percentage != null ? a.percentage : (s === 'on' ? 50 : 0);
  if (entity.domain === 'fan') v.on = s === 'on';
  if (entity.domain === 'climate') {
    v.on = s !== 'off' && s !== 'unavailable';
    v.currentTemp = a.current_temperature;
    v.targetTemp = a.temperature;
  }
  // 見た目を自由に選んでも状態が絵に反映されるよう、ドメイン横断で正規化
  var d = entity.domain;
  if (d === 'cover') v.on = v.open > 0 || s === 'open' || s === 'opening';
  else if (d === 'media_player')
    v.on = s === 'playing' || s === 'paused' || s === 'idle' || s === 'on';
  else if (d === 'vacuum') v.on = v.cleaning || s === 'returning';
  else if (d === 'lock') v.on = v.locked;
  else if (d === 'sensor' || d === 'number' || d === 'select')
    v.on = s !== 'unavailable' && s !== 'unknown' && s !== 'off';
  if (d !== 'media_player') v.playing = v.on;
  if (d !== 'vacuum') v.cleaning = v.on;
  if (d !== 'lock') v.locked = v.on;
  if (d !== 'cover' && a.current_position == null) v.open = v.on ? 100 : 0;
  return v;
}
function statusOf(entity, v) {
  var d = entity.domain;
  if (entity.state === 'unavailable') return 'unavailable';
  if (d === 'light') return v.on ? ('on・' + v.brightness + '%') : 'off';
  if (d === 'cover') return t('stOpen') + v.open + '%';
  if (d === 'media_player') return v.playing ? t('stPlaying') : t('stStopped');
  if (d === 'sensor' || d === 'number' || d === 'select') return v.value;
  if (d === 'binary_sensor') return v.on ? t('stHome') : t('stAway');
  if (d === 'vacuum') return v.cleaning ? t('stCleaning') : t('stIdle');
  if (d === 'lock') return v.locked ? t('stLocked') : t('stUnlocked');
  if (d === 'climate') return v.currentTemp != null ? (v.currentTemp + '℃') : entity.state;
  if (d === 'fan') return v.on ? (v.percentage + '%') : 'off';
  return v.on ? 'on' : 'off';
}
function dispLabel(obj, entity) {
  return obj.label || entity.name || obj.entity_id;
}

/* ---------- 操作 ---------- */
var actionTimers = {};
function doAction(eid, action, params, skipConfirm) {
  var entry = entryOf(eid);
  if (!entry || entry.mode !== 'control') return Promise.resolve();
  if (entry.confirm && !skipConfirm) {
    var ent = D.entities[eid];
    if (!window.confirm(t('confirmAction') + '\n' + (ent ? ent.name : eid))) {
      renderAll();
      return Promise.resolve();
    }
  }
  lastGlitch = eid;
  setTimeout(function () { lastGlitch = null; }, 600);
  return api('api/action', {
    method: 'POST',
    body: { entity_id: eid, action: action, params: params || {}, confirmed: true }
  }).then(function (res) {
    if (res.entity) D.entities[eid] = res.entity;
    renderRoom(); renderPanels();
  }).catch(function (err) {
    showToast(String(err.message || err));
    refresh();
  });
}
function debouncedAction(eid, action, params) {
  var key = eid + ':' + action;
  clearTimeout(actionTimers[key]);
  actionTimers[key] = setTimeout(function () {
    doAction(eid, action, params, true);
  }, 500);
}
function primary(eid) {
  var ent = D.entities[eid];
  if (!ent) return;
  var v = viewOf(ent), d = ent.domain;
  if (d === 'light' || d === 'switch' || d === 'input_boolean' || d === 'fan')
    doAction(eid, 'toggle');
  else if (d === 'cover') doAction(eid, v.open > 50 ? 'close' : 'open');
  else if (d === 'media_player') doAction(eid, 'play_pause');
  else if (d === 'vacuum') doAction(eid, v.cleaning ? 'return' : 'start');
  else if (d === 'lock') doAction(eid, v.locked ? 'unlock' : 'lock');
  else if (d === 'script' || d === 'button') doAction(eid, 'press');
}

/* ---------- 保存 ---------- */
var objectsTimer = null;
var objectsDirty = false; // ローカル配置がサーバーより新しい間 true
function saveObjects() {
  objectsDirty = true;
  clearTimeout(objectsTimer);
  objectsTimer = setTimeout(function () {
    var snapshot = JSON.parse(JSON.stringify(D.objects));
    api('api/objects', { method: 'PUT', body: { objects: snapshot } })
      .then(function (space) {
        if (JSON.stringify(D.objects) !== JSON.stringify(snapshot)) {
          saveObjects(); // 保存中にさらに編集されたら送り直す
        } else {
          objectsDirty = false;
          adoptSpace(space, false);
        }
      })
      .catch(function (err) {
        objectsDirty = false;
        showToast(String(err.message || err)); refresh();
      });
  }, 300);
}
function saveAllowlist(entries) {
  return api('api/allowlist', { method: 'PUT', body: { entries: entries } })
    .then(function (space) { adoptSpace(space, true); })
    .catch(function (err) { showToast(String(err.message || err)); refresh(); });
}
function adoptSpace(space, render, forceObjects) {
  D.allowlist = space.allowlist || [];
  if (forceObjects || (!dragging && !objectsDirty)) {
    D.objects = space.objects || [];
  }
  D.entities = space.entities || {};
  if (space.me) D.me = space.me;
  if (render) renderAll();
}
function refresh() {
  return api('api/space').then(function (space) {
    adoptSpace(space, false, true);
    renderAll();
  });
}

/* ---------- 描画 ---------- */
function renderBar() {
  var me = D.me || {};
  var role = me.is_admin ? t('admin') : t('user');
  var devLink = '';
  if (me.dev) {
    devLink = me.is_admin
      ? '<a class="vr-btn" href="?as=user">' + t('devAsUser') + '</a>'
      : '<a class="vr-btn" href="?">' + t('devAsAdmin') + '</a>';
  }
  document.getElementById('vr-bar').innerHTML =
    '<button class="vr-btn' + (prefs.mode === 'play' ? ' on' : '') + '" data-act="mode-play">' + t('play') + '</button>'
    + '<button class="vr-btn' + (prefs.mode === 'edit' ? ' on' : '') + '" data-act="mode-edit">' + t('edit') + '</button>'
    + '<button class="vr-btn" data-act="night">' + (prefs.night ? t('day') : t('night')) + '</button>'
    + '<span class="vr-btn" style="cursor:default">' + esc(me.display_name || me.name || '') + '（' + role + '）</span>'
    + devLink
    + '<button class="vr-btn' + (prefs.showLabels ? ' on' : '') + '" data-act="labels">' + t('labels') + ': ' + (prefs.showLabels ? t('show') : t('hide')) + '</button>'
    + '<button class="vr-btn' + (musicOn ? ' on' : '') + '" data-act="music">lofi: ' + (musicOn ? t('playing') : t('stopped')) + '</button>'
    + '<button class="vr-btn" data-act="lang">' + (prefs.lang === 'ja' ? 'English' : '日本語') + '</button>'
    + '<button class="vr-btn" data-act="ui-hide">'
    + (prefs.lang === 'ja' ? 'UIを隠す' : 'Hide UI') + '</button>';
  bindBar();
}

var SCENE =
  '<div class="vr-scene"><div class="vr-ceil"></div><div class="vr-wall-l"></div><div class="vr-wall-r"></div>'
  + '<div class="vr-wall-b"></div><div class="vr-floor2"></div><div class="vr-rug"></div>'
  + '<div class="vr-pic"></div><div class="vr-garland"></div>'
  + '<div class="dc dc-poster p1"></div><div class="dc dc-poster p2"></div><div class="dc dc-poster p3"></div>'
  + '<div class="dc dc-window"><div class="dc-win-sun"></div><div class="dc-win-city"></div>'
  + '<div class="dc-cat"><div class="dc-cat-tail"></div><div class="dc-cat-body"></div><div class="dc-cat-head"></div></div><div class="dc-sill"></div></div>'
  + '<div class="dc dc-clock"></div><div class="dc dc-neon">wired</div><div class="dc dc-shelf"></div>'
  + '<div class="dc dc-hang"></div>'
  + '<div class="dc dc-bed"><div class="dc-head"></div><div class="dc-mattress"></div><div class="dc-blanket"></div><div class="dc-pillow"></div><div class="dc-plush"></div></div>'
  + '<div class="dc dc-desk"><div class="dc-mon m1"></div><div class="dc-mon m2"></div><div class="dc-desktop"></div><div class="dc-kb"></div><div class="dc-leg" style="left:3%"></div><div class="dc-pc"></div></div>'
  + '<div class="dc dc-chair"></div>'
  + '<div class="dc dc-plant pl"></div><div class="dc dc-plant pr"></div>'
  + '<div class="dc dc-books"></div><div class="dc dc-cable"></div><div class="dc dc-snack"></div>';

function drawMuse(cv) {
  var ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, 36, 36);
  function px(x, y, w, h, c) { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); }
  // もちっとした体（フェルト調クリーム色）
  px(9, 6, 18, 3, '#f6ead8'); px(6, 9, 24, 16, '#f6ead8');
  px(8, 25, 20, 4, '#f6ead8'); px(11, 29, 14, 2, '#ecdcc4');
  px(6, 9, 3, 16, '#ecdcc4'); px(27, 9, 3, 16, '#e2cdb0');
  // 耳
  px(8, 3, 5, 5, '#f6ead8'); px(23, 3, 5, 5, '#f6ead8');
  px(9, 4, 3, 3, '#e8a7bd'); px(24, 4, 3, 3, '#e8a7bd');
  // 目・ほっぺ・口
  if (museBlink) { px(12, 16, 4, 1, '#4a3a52'); px(21, 16, 4, 1, '#4a3a52'); }
  else { px(13, 14, 3, 4, '#4a3a52'); px(21, 14, 3, 4, '#4a3a52');
         px(14, 14, 1, 1, '#fffaf8'); px(22, 14, 1, 1, '#fffaf8'); }
  px(9, 19, 4, 2, '#f2b8c6'); px(24, 19, 4, 2, '#f2b8c6');
  px(17, 19, 3, 1, '#8a5a6e'); px(18, 20, 1, 1, '#8a5a6e');
  // 足
  px(11, 31, 5, 2, '#e2cdb0'); px(21, 31, 5, 2, '#e2cdb0');
  // 星の飾り
  px(26, 7, 2, 2, '#f2c94c'); px(27, 6, 1, 4, '#f2c94c'); px(25, 8, 4, 1, '#f2c94c');
}
function museLine() {
  var ja = prefs.lang === 'ja';
  var onCount = 0, coverOpen = null;
  D.objects.forEach(function (o) {
    var e = D.entities[o.entity_id];
    if (!e) return;
    var v = viewOf(e);
    if (v.on && e.domain !== 'sensor') onCount++;
    if (e.domain === 'cover') coverOpen = v.open;
  });
  var lines = ja ? [
    'ここ、落ち着くね。',
    '猫は窓の外を見てるよ。',
    'lofi、いい感じ。',
    prefs.night ? '夜の部屋って静かだね。' : '昼の光も悪くないね。'
  ] : [
    'Cozy in here.',
    'The cat is watching outside.',
    'This lofi feels right.',
    prefs.night ? 'Quiet night room.' : 'Nice daylight.'
  ];
  if (onCount > 0) lines.push(ja
    ? 'いま ' + onCount + ' 個ついてるよ。'
    : onCount + ' thing(s) on right now.');
  if (coverOpen !== null) lines.push(ja
    ? (coverOpen > 50 ? 'カーテン、開いてるね。' : 'カーテン、閉まってるね。')
    : (coverOpen > 50 ? 'Curtain is open.' : 'Curtain is closed.'));
  if (musicOn) lines.push(ja ? '音楽に合わせて揺れたい気分。'
                             : 'I could sway to this.');
  return lines[Math.floor(Math.random() * lines.length)];
}
function museHTML() {
  return '<div class="vr-muse" id="vr-muse" style="left:' + prefs.muse.x
    + '%;top:' + prefs.muse.y + '%">'
    + (museBubble ? '<div class="vr-muse-bubble">' + esc(museBubble)
      + '</div>' : '')
    + '<canvas width="36" height="36" id="vr-muse-canvas"></canvas></div>';
}
function bindMuse(room) {
  var el = room.querySelector('#vr-muse');
  if (!el) return;
  var cv = el.querySelector('canvas');
  if (cv) drawMuse(cv);
  el.addEventListener('pointerdown', function (ev) {
    if (prefs.mode !== 'edit') return;
    dragging = true;
    dragState = { eid: '__muse__', sx: ev.clientX, sy: ev.clientY,
                  moved: false };
    ev.preventDefault();
  });
  el.addEventListener('click', function () {
    if (prefs.mode === 'edit') return;
    museBubble = museLine();
    renderRoom();
    setTimeout(function () {
      if (museBubble) { museBubble = ''; renderRoom(); }
    }, 4200);
  });
}

function renderRoom() {
  var room = document.getElementById('vr-room');
  room.className = 'vr-room ' + (prefs.mode === 'play' ? 'play' : 'edit')
    + (prefs.night ? ' night' : '') + (prefs.showLabels ? '' : ' nolabels')
    + ' theme-' + (prefs.theme || 'dusk');
  if (prefs.mode === 'edit') {
  }
  var html = SCENE;
  var coverObj = null;
  D.objects.forEach(function (o) {
    var e = D.entities[o.entity_id];
    if (e && e.domain === 'cover' && !coverObj) coverObj = o;
  });
  if (coverObj) {
    var cv = viewOf(D.entities[coverObj.entity_id]);
    var op = cv.open / 100 * (prefs.night ? 0.2 : 0.34);
    html += '<div class="vr-shaft" style="left:' + (coverObj.x - 16) + '%;top:'
      + (coverObj.y + 4) + '%;width:32%;height:62%;opacity:' + op + '"></div>';
  }
  html += '</div>';
  D.objects.forEach(function (o) {
    var e = D.entities[o.entity_id];
    if (!e || e.domain !== 'light') return;
    var v = viewOf(e);
    if (!v.on) return;
    var a = 0.1 + v.brightness / 100 * 0.3;
    var col = kindOf(e, o) === 'moon' ? '190,205,255' : '255,196,150';
    html += '<div class="vr-ambient" style="background:radial-gradient(circle at '
      + o.x + '% ' + o.y + '%, rgba(' + col + ',' + a + '), transparent 46%)"></div>';
  });
  html += '<div class="vr-objs">';
  D.objects.forEach(function (o) {
    var e = D.entities[o.entity_id];
    if (!e) return;
    var v = viewOf(e), kind = kindOf(e, o);
    var w = o.scale * (0.8 + o.y / 100 * 0.5);
    var stateCls = e.state === 'unavailable' ? ' is-unavailable'
      : (e.domain === 'sensor' || e.domain === 'number'
          || e.domain === 'select') ? ''
      : (v.on ? ' is-on' : ' is-off');
    var cls = 'vr-obj' + (prefs.selected === o.entity_id ? ' sel' : '')
      + (lastGlitch === o.entity_id ? ' glitch' : '')
      + ((e.domain === 'vacuum' && v.cleaning) ? ' cleaning' : '')
      + stateCls;
    var soft = (kind === 'cover' || kind === 'star' || kind === 'moon' || kind === 'binary')
      ? ' soft' : '';
    var glow = (v.on && e.state !== 'unavailable'
        && e.domain !== 'sensor' && e.domain !== 'number'
        && e.domain !== 'select')
      ? '<div class="vr-glow" style="background:radial-gradient(circle,'
        + SKINS[o.skin % SKINS.length].main + '66,transparent 65%)"></div>' : '';
    html += '<div class="' + cls + '" data-obj="' + esc(o.entity_id)
      + '" data-type="' + kind + '" style="left:' + o.x + '%;top:' + o.y
      + '%;width:' + w + '%;z-index:' + Math.round(o.y) + '">'
      + glow + '<div class="vr-shadow' + soft + '" style="transform:translateX(calc(-50% + '
      + Math.round((o.x - 50) * 0.35) + 'px))"></div>'
      + '<canvas width="36" height="36" data-pixel="' + esc(o.entity_id) + '"></canvas>'
      + '<div class="vr-label">' + esc(dispLabel(o, e)) + '<small>'
      + esc(statusOf(e, v)) + '</small></div></div>';
  });
  html += '</div>';
  if (!D.objects.length) {
    html += '<div class="vr-empty">'
      + t(D.me && D.me.is_admin ? 'emptyAdmin' : 'emptyUser') + '</div>';
  }
  html += museHTML();
  html += '<div class="vr-dither"></div><div class="vr-vignette"></div>'
    + '<div class="vr-scan"></div><div class="vr-grain"></div>';
  room.innerHTML = html;
  room.querySelectorAll('[data-pixel]').forEach(function (cv) {
    var eid = cv.getAttribute('data-pixel');
    var o = objectOf(eid), e = D.entities[eid];
    if (o && e) window.WiredArt.drawObj(cv, kindOf(e, o), viewOf(e), o.skin, prefs.night);
  });
  bindObjects(room);
  bindMuse(room);
}

function detailHTML() {
  var eid = prefs.selected;
  var obj = eid && objectOf(eid), ent = eid && D.entities[eid];
  if (!obj || !ent) return '<div class="vr-panel"><p>' + t('pick') + '</p></div>';
  var entry = entryOf(eid) || { mode: 'read', confirm: false };
  var ro = entry.mode !== 'control'
    || ent.domain === 'sensor' || ent.domain === 'binary_sensor';
  var dis = ro ? ' disabled' : '';
  var v = viewOf(ent), d = ent.domain, a = ent.attributes || {};
  var h = '<div class="vr-panel"><h4>' + esc(dispLabel(obj, ent))
    + ' <small style="color:var(--hatch-widget-muted);font-weight:500">'
    + esc(eid) + '</small></h4>';
  if (prefs.mode === 'play') {
    if (ro) h += '<p>' + t('readOnlyNote') + '</p>';
    if (d === 'light') {
      h += '<div class="vr-row"><button class="vr-btn' + (v.on ? ' on' : '')
        + '" data-act="toggle"' + dis + '>' + (v.on ? t('turnOff') : t('turnOn'))
        + '</button><span>' + t('brightness') + '</span>'
        + '<input type="range" min="1" max="100" value="' + v.brightness
        + '" data-range="brightness"' + dis + '><span data-val>' + v.brightness + '%</span></div>';
    } else if (d === 'cover') {
      h += '<div class="vr-row"><button class="vr-btn" data-act="cover-open"' + dis + '>'
        + t('open') + '</button><button class="vr-btn" data-act="cover-close"' + dis + '>'
        + t('close') + '</button><span>' + t('openness') + '</span>'
        + '<input type="range" min="0" max="100" value="' + v.open
        + '" data-range="open"' + dis + '><span data-val>' + v.open + '%</span></div>';
    } else if (d === 'media_player') {
      h += (v.title ? '<p>♪ ' + esc(v.title) + '</p>' : '')
        + '<div class="vr-row"><button class="vr-btn' + (v.playing ? ' on' : '')
        + '" data-act="toggle"' + dis + '>' + (v.playing ? t('pause') : t('playBtn'))
        + '</button><span>' + t('volume') + '</span>'
        + '<input type="range" min="0" max="100" value="' + v.volume
        + '" data-range="volume"' + dis + '><span data-val>' + v.volume + '</span></div>';
    } else if (d === 'sensor') {
      h += '<p>' + t('currentValue') + ': <b>' + esc(v.value) + '</b></p>';
    } else if (d === 'binary_sensor') {
      h += '<p>' + (v.on ? t('presenceYes') : t('presenceNo')) + '</p>';
    } else if (d === 'vacuum') {
      h += '<div class="vr-row"><button class="vr-btn' + (v.cleaning ? ' on' : '')
        + '" data-act="toggle"' + dis + '>'
        + (v.cleaning ? t('returnDock') : t('startClean')) + '</button></div>';
    } else if (d === 'lock') {
      h += '<div class="vr-row"><button class="vr-btn' + (v.locked ? ' on' : '')
        + '" data-act="toggle"' + dis + '>' + (v.locked ? t('unlock') : t('lock'))
        + '</button></div>';
    } else if (d === 'climate') {
      var min = a.min_temp != null ? a.min_temp : 16;
      var max = a.max_temp != null ? a.max_temp : 30;
      var step = a.target_temp_step || 0.5;
      h += '<p>' + t('currentTemp') + ': <b>'
        + (v.currentTemp != null ? v.currentTemp + '℃' : '-') + '</b></p>'
        + '<div class="vr-row"><span>' + t('temperature') + '</span>'
        + '<input type="range" min="' + min + '" max="' + max + '" step="' + step
        + '" value="' + (v.targetTemp != null ? v.targetTemp : 22)
        + '" data-range="temperature"' + dis + '><span data-val>'
        + (v.targetTemp != null ? v.targetTemp : 22) + '℃</span></div>';
    } else if (d === 'fan') {
      h += '<div class="vr-row"><button class="vr-btn' + (v.on ? ' on' : '')
        + '" data-act="toggle"' + dis + '>' + (v.on ? t('fanOff') : t('fanOn'))
        + '</button><span>' + t('percentage') + '</span>'
        + '<input type="range" min="0" max="100" value="' + v.percentage
        + '" data-range="percentage"' + dis + '><span data-val>' + v.percentage + '%</span></div>';
    } else if (d === 'number') {
      h += '<div class="vr-row"><span>' + t('value') + '</span>'
        + '<input type="range" min="' + (a.min != null ? a.min : 0)
        + '" max="' + (a.max != null ? a.max : 100)
        + '" step="' + (a.step || 1) + '" value="' + esc(ent.state)
        + '" data-range="value"' + dis + '><span data-val>' + esc(v.value) + '</span></div>';
    } else if (d === 'select') {
      var opts = (a.options || []).map(function (o) {
        return '<option value="' + esc(o) + '"'
          + (o === ent.state ? ' selected' : '') + '>' + esc(o) + '</option>';
      }).join('');
      h += '<div class="vr-row"><span>' + t('option') + '</span>'
        + '<select data-select="option"' + dis + '>' + opts + '</select></div>';
    } else if (d === 'script' || d === 'button') {
      h += '<div class="vr-row"><button class="vr-btn" data-act="press"' + dis + '>'
        + t('press') + '</button></div>';
    } else {
      h += '<div class="vr-row"><button class="vr-btn' + (v.on ? ' on' : '')
        + '" data-act="toggle"' + dis + '>' + (v.on ? t('toOff') : t('toOn'))
        + '</button></div>';
    }
  } else {
    var artNames = prefs.lang === 'ja'
      ? [['', '自動'], ['star', '星ランプ'], ['moon', '月ランプ'],
         ['cover', 'カーテン'], ['media', 'ブラウン管テレビ'],
         ['sensor', 'ドーム'], ['binary', '幽霊さん'], ['vacuum', 'まるロボ'],
         ['candy', 'キャンディ'], ['sleep', 'おやすみ'], ['lock', 'ドア'],
         ['fan', '扇風機']]
      : [['', 'Auto'], ['star', 'Star lamp'], ['moon', 'Moon lamp'],
         ['cover', 'Curtain'], ['media', 'CRT TV'], ['sensor', 'Dome'],
         ['binary', 'Ghostie'], ['vacuum', 'Maru robot'], ['candy', 'Candy'],
         ['sleep', 'Goodnight'], ['lock', 'Door'], ['fan', 'Fan']];
    var artOpts = artNames.map(function (pair) {
      return '<option value="' + pair[0] + '"'
        + ((obj.art || '') === pair[0] ? ' selected' : '') + '>'
        + pair[1] + '</option>';
    }).join('');
    var swatches = SKINS.map(function (sk, i) {
      return '<button class="vr-btn small' + (obj.skin === i ? ' on' : '')
        + '" data-skin="' + i + '" title="' + t('color') + ' ' + (i + 1)
        + '" style="background:' + sk.main + ';min-width:30px">&nbsp;</button>';
    }).join('');
    h += '<div class="vr-row"><span>' + t('size') + '</span>'
      + '<input type="range" min="9" max="32" value="' + obj.scale
      + '" data-range="scale"><span data-val>' + obj.scale + '</span></div>'
      + '<div class="vr-row"><span>' + (prefs.lang === 'ja' ? '見た目' : 'Look')
      + '</span><select data-art>' + artOpts + '</select>' + swatches + '</div>'
      + '<div class="vr-row"><span>' + t('name') + '</span>'
      + '<input type="text" value="' + esc(obj.label) + '" placeholder="'
      + esc(ent.name) + '" data-label maxlength="20">'
      + '<button class="vr-btn" data-act="remove">' + t('remove') + '</button></div>'
      + '<p>' + t('dragHint') + '</p>';
  }
  return h + '</div>';
}

function musicHTML() {
  var ja = prefs.lang === 'ja';
  var presets = ja
    ? [['dusk', '夕暮れ'], ['midnight', '深夜'], ['rain', '雨上がり'], ['sunday', '日曜の朝']]
    : [['dusk', 'Dusk'], ['midnight', 'Midnight'], ['rain', 'After rain'], ['sunday', 'Sunday morning']];
  var fields = ja
    ? [['chords', '伴奏', [['yuttari', 'ゆったり'], ['setsunai', '切ない'],
        ['akarui', '明るい'], ['off', 'なし']]],
       ['bass', 'ベース', [['root', 'ルート'], ['walk', '歩く'],
        ['bounce', '跳ねる'], ['off', 'なし']]],
       ['melody', 'メロディ', [['sparse', 'まばら'], ['sing', '歌う'],
        ['kirakira', 'きらきら'], ['off', 'なし']]],
       ['rhythm', 'リズム', [['hat', 'ハット'], ['swing', 'スウィング'],
        ['rain', '雨まじり'], ['off', 'なし']]]]
    : [['chords', 'Chords', [['yuttari', 'Mellow'], ['setsunai', 'Wistful'],
        ['akarui', 'Bright'], ['off', 'Off']]],
       ['bass', 'Bass', [['root', 'Root'], ['walk', 'Walking'],
        ['bounce', 'Bouncy'], ['off', 'Off']]],
       ['melody', 'Melody', [['sparse', 'Sparse'], ['sing', 'Singing'],
        ['kirakira', 'Sparkly'], ['off', 'Off']]],
       ['rhythm', 'Rhythm', [['hat', 'Hat'], ['swing', 'Swing'],
        ['rain', 'Rainy'], ['off', 'Off']]]];
  var h = '<details class="vr-panel" data-panel="music"' + (musicOn ? ' open' : '')
    + '><summary>lofi ' + (ja ? 'プリセットと要素' : 'presets & elements')
    + '</summary><div class="vr-row">'
    + presets.map(function (p) {
        return '<button class="vr-btn small' + (prefs.theme === p[0] ? ' on' : '')
          + '" data-preset="' + p[0] + '">' + p[1] + '</button>';
      }).join('') + '</div>';
  fields.forEach(function (f) {
    h += '<div class="vr-row"><span>' + f[1] + '</span>'
      + '<select data-music="' + f[0] + '">'
      + f[2].map(function (o) {
          return '<option value="' + o[0] + '"'
            + (prefs.music[f[0]] === o[0] ? ' selected' : '') + '>'
            + o[1] + '</option>';
        }).join('') + '</select></div>';
  });
  return h + '<p>' + (ja
    ? 'プリセットで窓の外・壁紙・猫のいる風景も一緒に変わります。'
    : 'Presets also change the window view, wallpaper and the cat.')
    + '</p></details>';
}

function paletteHTML() {
  if (prefs.mode !== 'edit') return '';
  var placed = {};
  D.objects.forEach(function (o) { placed[o.entity_id] = true; });
  var items = D.allowlist.filter(function (e) { return !placed[e.entity_id]; });
  var h = '<details class="vr-panel" data-panel="palette"' + (prefs.mode === 'edit' ? ' open' : '')
    + '><summary>' + t('palette') + '</summary>';
  if (!items.length) h += '<p>' + t('paletteEmpty') + '</p>';
  else h += '<div class="vr-row">' + items.map(function (e) {
    var ent = D.entities[e.entity_id];
    return '<button class="vr-btn" data-add="' + esc(e.entity_id) + '">＋ '
      + esc(ent ? ent.name : e.entity_id) + '</button>';
  }).join('') + '</div>';
  return h + '</details>';
}

function adminHTML() {
  if (!D.me || !D.me.is_admin) {
    return '<div class="vr-panel"><h4>' + t('adminLocked') + '</h4><p>'
      + t('adminLockedBody') + '</p></div>';
  }
  var h = '<details class="vr-panel" data-panel="admin"' + (prefs.mode === 'edit' ? ' open' : '')
    + '><summary>' + t('adminTitle') + '</summary>';
  h += '<h4 style="margin-top:8px">' + t('allowList') + '</h4>';
  if (!D.allowlist.length) h += '<p>' + t('paletteEmpty') + '</p>';
  h += '<div class="vr-catalog">' + D.allowlist.map(function (e) {
    var ent = D.entities[e.entity_id];
    return '<div class="vr-cat-row"><div class="grow">' + esc(ent ? ent.name : e.entity_id)
      + '<small>' + esc(e.entity_id) + '</small></div>'
      + '<button class="vr-btn small" data-allow-mode="' + esc(e.entity_id) + '"'
      + ((ent && (ent.domain === 'sensor' || ent.domain === 'binary_sensor'))
        ? ' disabled title="' + (prefs.lang === 'ja'
            ? 'センサーは操作サービスが無いため読み取りのみ'
            : 'Sensors have no control service') + '"' : '')
      + '>' + (e.mode === 'control' ? t('modeControl') : t('modeRead'))
      + '</button>'
      + '<button class="vr-btn small' + (e.confirm ? ' on' : '') + '" data-allow-confirm="'
      + esc(e.entity_id) + '"' + (ent && ent.domain === 'lock' ? ' disabled' : '') + '>'
      + (e.confirm ? t('confirmLabel') : t('confirmOff')) + '</button>'
      + '<button class="vr-btn small" data-allow-remove="' + esc(e.entity_id) + '">'
      + t('removeAllow') + '</button></div>';
  }).join('') + '</div>';
  h += '<h4 style="margin-top:10px">' + t('catalog') + '</h4>'
    + '<div class="vr-row"><input class="vr-search" id="vr-search" type="text" placeholder="'
    + t('searchPh') + '" value="' + esc(catalogQuery) + '"></div>';
  h += '<div id="vr-catalog-list">' + catalogListHTML() + '</div>';
  return h + '<p>' + t('adminNote') + '</p></details>';
}

function catalogListHTML() {
  var h = '';
  if (catalog === null) {
    h += '<p>…</p>';
    fetchCatalog();
  } else if (catalogError) {
    h += '<p>' + (prefs.lang === 'ja'
      ? 'エンティティ一覧を取得できませんでした: '
      : 'Could not load the entity list: ') + esc(catalogError) + '</p>'
      + '<div class="vr-row"><button class="vr-btn" data-catalog-retry>'
      + (prefs.lang === 'ja' ? 'もう一度取得' : 'Retry') + '</button></div>';
  } else {
    var q = catalogQuery.trim().toLowerCase();
    if (!q) {
      h += '<p>' + (prefs.lang === 'ja'
        ? '検索すると候補が出ます（全' + catalog.length + '件）'
        : 'Type to search (' + catalog.length + ' entities)') + '</p>';
    }
    var matched = !q ? [] : catalog.filter(function (c) {
      if (entryOf(c.entity_id)) return false;
      return c.entity_id.toLowerCase().indexOf(q) >= 0
        || (c.name || '').toLowerCase().indexOf(q) >= 0;
    });
    var rows = matched.slice(0, 30);
    if (q && !rows.length) {
      h += '<p>' + (prefs.lang === 'ja'
        ? '一致するエンティティがありません（全' + catalog.length + '件）'
        : 'No matching entities (' + catalog.length + ' total)') + '</p>';
    } else if (matched.length > rows.length) {
      h += '<p>' + (prefs.lang === 'ja'
        ? matched.length + '件中 ' + rows.length + '件を表示。絞り込んでください'
        : 'Showing ' + rows.length + ' of ' + matched.length + ' — refine the search')
        + '</p>';
    }
    h += '<div class="vr-catalog">' + rows.map(function (c) {
      var blocked = !c.allowed_domain;
      return '<div class="vr-cat-row' + (blocked ? ' blocked' : '') + '">'
        + '<div class="grow">' + esc(c.name)
        + '<small>' + esc(c.entity_id) + ' — ' + esc(c.state)
        + (blocked ? '（' + t('blockedDomain') + '）' : '') + '</small></div>'
        + '<button class="vr-btn small" data-allow-add="' + esc(c.entity_id) + '"'
        + (blocked ? ' disabled' : '') + '>' + t('add') + '</button></div>';
    }).join('') + '</div>';
  }
  return h;
}

function refreshCatalogList() {
  var el = document.getElementById('vr-catalog-list');
  if (!el) return;
  el.innerHTML = catalogListHTML();
  bindCatalogList(el);
}

function bindCatalogList(root) {
  bindCatalogList(root);
  var retry = root.querySelector('[data-catalog-retry]');
  if (retry) retry.addEventListener('click', function () {
    catalog = null; catalogError = ''; refreshCatalogList();
  });
}

var catalogFetching = false;
function fetchCatalog() {
  if (catalogFetching) return;
  catalogFetching = true;
  api('api/catalog').then(function (data) {
    catalog = data.entities || [];
    catalogError = '';
    catalogFetching = false;
    renderPanels();
  }).catch(function (err) {
    catalog = [];
    catalogError = String(err && err.message || err);
    catalogFetching = false;
    renderPanels();
  });
}

function renderPanels() {
  var root = document.getElementById('vr-panels');
  var openState = {};
  root.querySelectorAll('details[data-panel]').forEach(function (el) {
    openState[el.getAttribute('data-panel')] = el.open;
  });
  root.innerHTML =
    detailHTML() + musicHTML() + paletteHTML() + adminHTML();
  root.querySelectorAll('details[data-panel]').forEach(function (el) {
    var key = el.getAttribute('data-panel');
    if (key in openState) el.open = openState[key];
  });
  bindPanels();
}
function renderAll() {
  renderBar();
  renderRoom();
  renderPanels();
  lastBarSig = barSig(); lastRoomSig = roomSig(); lastPanelSig = panelSig();
  document.getElementById('vr-note').textContent =
    t('noteReal') + (D.me && D.me.fake_ha ? ' ' + t('demoBadge') : '');
}

/* ---------- イベント ---------- */
function bindBar() {
  document.querySelectorAll('#vr-bar [data-act]').forEach(function (el) {
    el.addEventListener('click', function () {
      var a = el.getAttribute('data-act');
      if (a === 'mode-play') prefs.mode = 'play';
      else if (a === 'mode-edit') prefs.mode = 'edit';
      else if (a === 'night') prefs.night = !prefs.night;
      else if (a === 'labels') prefs.showLabels = !prefs.showLabels;
      else if (a === 'lang') prefs.lang = prefs.lang === 'ja' ? 'en' : 'ja';
      else if (a === 'music') { toggleMusic(); renderBar(); return; }
      else if (a === 'ui-hide') { prefs.uiHidden = true; savePrefs(); applyUI(); return; }
      savePrefs();
      renderAll();
    });
  });
}

function bindObjects(room) {
  room.querySelectorAll('[data-obj]').forEach(function (el) {
    var eid = el.getAttribute('data-obj');
    el.addEventListener('pointerdown', function (ev) {
      var obj = objectOf(eid);
      if (prefs.mode !== 'edit' || !obj) return;
      dragging = true;
      dragState = { eid: eid, sx: ev.clientX, sy: ev.clientY, moved: false };
      ev.preventDefault();
    });
    el.addEventListener('click', function () {
      if (prefs.mode === 'edit') return;
      prefs.selected = eid;
      savePrefs();
      renderRoom(); renderPanels();
      primary(eid);
    });
  });
}
window.addEventListener('pointermove', function (ev) {
  if (!dragging || !dragState) return;
  if (dragState.eid === '__muse__') {
    if (Math.abs(ev.clientX - dragState.sx)
        + Math.abs(ev.clientY - dragState.sy) > 4) dragState.moved = true;
    if (!dragState.moved) return;
    var rm = document.getElementById('vr-room');
    var rr = rm.getBoundingClientRect();
    prefs.muse.x = Math.round(Math.min(94, Math.max(6,
      (ev.clientX - rr.left) / rr.width * 100)) * 10) / 10;
    prefs.muse.y = Math.round(Math.min(98, Math.max(20,
      (ev.clientY - rr.top) / rr.height * 100)) * 10) / 10;
    var mel = rm.querySelector('#vr-muse');
    if (mel) { mel.style.left = prefs.muse.x + '%';
               mel.style.top = prefs.muse.y + '%'; }
    return;
  }
  var obj = objectOf(dragState.eid);
  if (!obj) return;
  if (Math.abs(ev.clientX - dragState.sx)
      + Math.abs(ev.clientY - dragState.sy) > 4) dragState.moved = true;
  if (!dragState.moved) return;
  var room = document.getElementById('vr-room');
  var r = room.getBoundingClientRect();
  var x = Math.min(94, Math.max(6, (ev.clientX - r.left) / r.width * 100));
  var y = Math.min(92, Math.max(10, (ev.clientY - r.top) / r.height * 100));
  obj.x = Math.round(x * 10) / 10;
  obj.y = Math.round(y * 10) / 10;
  var el = room.querySelector('[data-obj="' + dragState.eid + '"]');
  if (el) {
    el.style.left = x + '%';
    el.style.top = y + '%';
    el.style.width = (obj.scale * (0.8 + y / 100 * 0.5)) + '%';
    el.style.zIndex = Math.round(y);
  }
});
function endDrag() {
  if (!dragging || !dragState) return;
  var moved = dragState.moved, eid = dragState.eid;
  dragging = false; dragState = null;
  if (eid === '__muse__') { savePrefs(); renderRoom(); return; }
  prefs.selected = eid;
  savePrefs();
  if (moved) saveObjects();
  renderAll();
}
window.addEventListener('pointerup', endDrag);
window.addEventListener('pointercancel', endDrag);
document.addEventListener('pointerdown', function () { pointerDown = true; }, true);
['pointerup', 'pointercancel'].forEach(function (type) {
  document.addEventListener(type, function () {
    pointerDown = false;
  }, true);
});

function defaultObject(eid) {
  var ent = D.entities[eid];
  var n = D.objects.length;
  var scale = 16;
  if (ent && ent.domain === 'cover') scale = 24;
  else if (ent && ent.domain === 'media_player') scale = 21;
  return {
    entity_id: eid,
    x: 18 + (n % 5) * 16,
    y: Math.min(85, 32 + Math.floor(n / 5) * 20),
    scale: scale, skin: n % SKINS.length, label: '', variant: '', art: ''
  };
}

function bindPanels() {
  var root = document.getElementById('vr-panels');
  root.querySelectorAll('[data-preset]').forEach(function (el) {
    el.addEventListener('click', function () {
      var preset = MUSIC_PRESETS[el.getAttribute('data-preset')];
      if (!preset) return;
      prefs.theme = preset.theme;
      prefs.night = preset.night;
      prefs.music = JSON.parse(JSON.stringify(preset.music));
      savePrefs(); renderAll();
    });
  });
  root.querySelectorAll('[data-music]').forEach(function (el) {
    el.addEventListener('change', function () {
      prefs.music[el.getAttribute('data-music')] = el.value;
      savePrefs();
    });
  });
  root.querySelectorAll('[data-act]').forEach(function (el) {
    el.addEventListener('click', function () {
      var a = el.getAttribute('data-act'), eid = prefs.selected;
      var obj = eid && objectOf(eid), ent = eid && D.entities[eid];
      if (a === 'toggle' || a === 'press') primary(eid);
      else if (a === 'cover-open') doAction(eid, 'open');
      else if (a === 'cover-close') doAction(eid, 'close');
      else if (a === 'skin' && obj) {
        obj.skin = (obj.skin + 1) % SKINS.length;
        saveObjects(); renderRoom();
      } else if (a === 'variant' && obj && ent) {
        if (ent.domain === 'light')
          obj.variant = obj.variant === 'moon' ? 'star' : 'moon';
        else
          obj.variant = obj.variant === 'sleep' ? 'candy' : 'sleep';
        saveObjects(); renderRoom();
      } else if (a === 'remove') {
        D.objects = D.objects.filter(function (o) { return o.entity_id !== eid; });
        prefs.selected = null; savePrefs();
        saveObjects(); renderAll();
      }
    });
  });
  root.querySelectorAll('[data-add]').forEach(function (el) {
    el.addEventListener('click', function () {
      var eid = el.getAttribute('data-add');
      D.objects.push(defaultObject(eid));
      prefs.selected = eid; savePrefs();
      saveObjects(); renderAll();
    });
  });
  root.querySelectorAll('[data-allow-add]').forEach(function (el) {
    el.addEventListener('click', function () {
      var eid = el.getAttribute('data-allow-add');
      var domain = eid.split('.')[0];
      var entry = {
        entity_id: eid,
        mode: (domain === 'sensor' || domain === 'binary_sensor') ? 'read' : 'control',
        confirm: domain === 'lock'
      };
      saveAllowlist(D.allowlist.concat([entry])).then(function () {
        if (entryOf(eid) && !objectOf(eid)) {
          D.objects.push(defaultObject(eid));
          prefs.selected = eid; savePrefs();
          saveObjects(); renderAll();
        }
      });
    });
  });
  root.querySelectorAll('[data-allow-remove]').forEach(function (el) {
    el.addEventListener('click', function () {
      var eid = el.getAttribute('data-allow-remove');
      saveAllowlist(D.allowlist.filter(function (e) { return e.entity_id !== eid; }));
    });
  });
  root.querySelectorAll('[data-allow-mode]').forEach(function (el) {
    el.addEventListener('click', function () {
      var eid = el.getAttribute('data-allow-mode');
      saveAllowlist(D.allowlist.map(function (e) {
        return e.entity_id === eid
          ? { entity_id: eid, mode: e.mode === 'control' ? 'read' : 'control', confirm: e.confirm }
          : e;
      }));
    });
  });
  root.querySelectorAll('[data-allow-confirm]').forEach(function (el) {
    el.addEventListener('click', function () {
      var eid = el.getAttribute('data-allow-confirm');
      saveAllowlist(D.allowlist.map(function (e) {
        return e.entity_id === eid
          ? { entity_id: eid, mode: e.mode, confirm: !e.confirm } : e;
      }));
    });
  });
  var artSel = root.querySelector('[data-art]');
  if (artSel) artSel.addEventListener('change', function () {
    var obj = prefs.selected && objectOf(prefs.selected);
    if (!obj) return;
    obj.art = artSel.value;
    saveObjects(); renderRoom();
  });
  root.querySelectorAll('[data-skin]').forEach(function (el) {
    el.addEventListener('click', function () {
      var obj = prefs.selected && objectOf(prefs.selected);
      if (!obj) return;
      obj.skin = Number(el.getAttribute('data-skin'));
      saveObjects(); renderRoom(); renderPanels();
    });
  });
  var search = root.querySelector('#vr-search');
  if (search) {
    var searchTimer = null;
    var composing = false;
    function scheduleCatalogRefresh() {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(refreshCatalogList, 180);
    }
    search.addEventListener('compositionstart', function () {
      composing = true;
    });
    search.addEventListener('compositionend', function () {
      composing = false;
      catalogQuery = search.value;
      scheduleCatalogRefresh();
    });
    search.addEventListener('input', function (ev) {
      catalogQuery = search.value;
      if (composing || ev.isComposing) return; // IME変換中は確定させない
      scheduleCatalogRefresh();
    });
  }
  root.querySelectorAll('[data-range]').forEach(function (el) {
    el.addEventListener('input', function () {
      var k = el.getAttribute('data-range'), eid = prefs.selected;
      var obj = eid && objectOf(eid), ent = eid && D.entities[eid];
      var val = Number(el.value);
      var out = el.parentNode.querySelector('[data-val]');
      if (k === 'scale' && obj) {
        obj.scale = val;
        if (out) out.textContent = val;
        saveObjects(); renderRoom();
        return;
      }
      if (!ent) return;
      var a = ent.attributes;
      if (k === 'brightness') {
        a.brightness = Math.round(val / 100 * 255);
        ent.state = 'on';
        if (out) out.textContent = val + '%';
        debouncedAction(eid, 'set_brightness', { brightness: val });
      } else if (k === 'open') {
        a.current_position = val;
        if (out) out.textContent = val + '%';
        debouncedAction(eid, 'set_position', { position: val });
      } else if (k === 'volume') {
        a.volume_level = val / 100;
        if (out) out.textContent = val;
        debouncedAction(eid, 'set_volume', { volume: val });
      } else if (k === 'percentage') {
        a.percentage = val;
        ent.state = val > 0 ? 'on' : 'off';
        if (out) out.textContent = val + '%';
        debouncedAction(eid, 'set_percentage', { percentage: val });
      } else if (k === 'temperature') {
        a.temperature = val;
        if (out) out.textContent = val + '℃';
        debouncedAction(eid, 'set_temperature', { temperature: val });
      } else if (k === 'value') {
        ent.state = String(val);
        if (out) out.textContent = val;
        debouncedAction(eid, 'set_value', { value: val });
      }
      renderRoom();
    });
  });
  root.querySelectorAll('[data-select]').forEach(function (el) {
    el.addEventListener('change', function () {
      doAction(prefs.selected, 'select_option', { option: el.value });
    });
  });
  var label = root.querySelector('[data-label]');
  if (label) {
    label.addEventListener('input', function () {
      var obj = objectOf(prefs.selected);
      if (!obj) return;
      obj.label = label.value;
      saveObjects(); renderRoom();
    });
  }
}

/* ---------- lofi レイヤー（種別ベース） ---------- */
var AC = null, master = null, rainGain = null;
var musicOn = false, musicTimer = null, musicStep = 0;
var CHORD_SETS = {
  yuttari: { chords: [[220, 261.63, 329.63, 392], [174.61, 220, 261.63, 329.63],
                      [261.63, 329.63, 392, 493.88], [196, 246.94, 293.66, 392]],
             roots: [110, 87.31, 130.81, 98] },
  setsunai: { chords: [[220, 261.63, 329.63, 493.88], [164.81, 196, 246.94, 293.66],
                       [174.61, 220, 261.63, 329.63], [164.81, 207.65, 246.94, 311.13]],
              roots: [110, 82.41, 87.31, 82.41] },
  akarui: { chords: [[261.63, 329.63, 392, 493.88], [220, 261.63, 329.63, 392],
                     [174.61, 220, 261.63, 329.63], [196, 246.94, 293.66, 349.23]],
            roots: [130.81, 110, 87.31, 98] }
};
var PENTA = [440, 523.25, 587.33, 659.25, 783.99];
var MEL = [0, -1, 2, -1, 3, 2, -1, 1];
function note(freq, type, dur, vol, when, cutoff) {
  var o = AC.createOscillator(), g = AC.createGain(), f = AC.createBiquadFilter();
  o.type = type; o.frequency.value = freq;
  f.type = 'lowpass'; f.frequency.value = cutoff || 2400;
  g.gain.setValueAtTime(0, when);
  g.gain.linearRampToValueAtTime(vol, when + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
  o.connect(f); f.connect(g); g.connect(master);
  o.start(when); o.stop(when + dur + 0.05);
}
function hat(when, vol) {
  var len = Math.floor(AC.sampleRate * 0.05);
  var buf = AC.createBuffer(1, len, AC.sampleRate), d = buf.getChannelData(0);
  for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  var src = AC.createBufferSource(); src.buffer = buf;
  var f = AC.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 6000;
  var g = AC.createGain(); g.gain.value = vol;
  src.connect(f); f.connect(g); g.connect(master); src.start(when);
}
function layerFlags() {
  var flags = { chords: false, bass: false, melody: false, bell: false, rain: 0 };
  Object.keys(D.entities).forEach(function (eid) {
    var e = D.entities[eid], v = viewOf(e);
    if (e.domain === 'light' && v.on) flags.chords = true;
    if (e.domain === 'media_player' && v.playing) flags.bass = true;
    if ((e.domain === 'switch' || e.domain === 'input_boolean') && v.on)
      flags.melody = true;
    if (e.domain === 'binary_sensor' && v.on) flags.bell = true;
    if (e.domain === 'cover') flags.rain = Math.max(flags.rain, v.open / 100);
  });
  return flags;
}
function playStep() {
  var bar = Math.floor(musicStep / 8) % 4, s = musicStep % 8;
  var mp = prefs.music;
  var swing = mp.rhythm === 'swing' ? 0.09 : 0.055;
  var when = AC.currentTime + 0.03 + (s % 2 === 1 ? swing : 0);
  var flags = layerFlags();
  var set = CHORD_SETS[mp.chords] || CHORD_SETS.yuttari;
  var chords = set.chords, roots = set.roots;
  if (mp.chords !== 'off' && s === 0) {
    // 土台のコードは常時。点灯中のライトがあると濃くなる
    var cv = flags.chords ? 0.055 : 0.032;
    chords[bar].forEach(function (fr) { note(fr, 'triangle', 3.4, cv, when, 1400); });
  }
  var bassPat = mp.bass;
  if (bassPat === 'off' && flags.bass) bassPat = 'root'; // 再生中メディアのレイヤー
  if (bassPat === 'root' && (s === 0 || s === 3 || s === 6))
    note(roots[bar] * (s === 6 ? 1.5 : 1), 'sine', 0.55, 0.16, when, 500);
  else if (bassPat === 'walk' && s % 2 === 0)
    note(roots[bar] * [1, 1.5, 2, 1.5][s / 2], 'sine', 0.5, 0.13, when, 500);
  else if (bassPat === 'bounce' && s % 2 === 0)
    note(roots[bar] * (s % 4 === 0 ? 1 : 2), 'sine', 0.4, 0.14, when, 550);
  var melPat = mp.melody;
  if (melPat === 'off' && flags.melody) melPat = 'sparse'; // オン中スイッチのレイヤー
  if (melPat === 'sparse') {
    var m = MEL[(s + bar) % 8];
    if (m >= 0) note(PENTA[m], 'square', 0.32, 0.028, when, 2200);
  } else if (melPat === 'sing') {
    var m2 = [0, 2, 4, 3, 2, 1, 2, -1][(s + bar * 3) % 8];
    if (m2 >= 0) note(PENTA[m2], 'triangle', 0.5, 0.045, when, 2600);
  } else if (melPat === 'kirakira' && s % 2 === 1) {
    note(PENTA[(s * 2 + bar) % 5] * 2, 'sine', 0.7, 0.03, when, 3800);
  }
  if (flags.bell && s === 4)
    note(chords[bar][2] * 2, 'sine', 1.6, 0.045, when, 3000);
  if (mp.rhythm === 'hat' && s % 2 === 0) hat(when, 0.03);
  else if (mp.rhythm === 'swing' && s % 2 === 1) hat(when, 0.035);
  else if (mp.rhythm === 'rain' && s % 4 === 2) hat(when, 0.016);
  if (rainGain) {
    var rainBase = mp.rhythm === 'rain' ? 0.035 : 0;
    rainGain.gain.setTargetAtTime(
      rainBase + flags.rain * 0.05, AC.currentTime, 0.4);
  }
  musicStep++;
}
function toggleMusic() {
  if (!AC) {
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    AC = new Ctx();
    master = AC.createGain(); master.gain.value = 0.55;
    master.connect(AC.destination);
    var len = AC.sampleRate * 2;
    var buf = AC.createBuffer(1, len, AC.sampleRate), d = buf.getChannelData(0), last = 0;
    for (var i = 0; i < len; i++) {
      var w = Math.random() * 2 - 1;
      last = (last + 0.03 * w) / 1.03;
      d[i] = last * 3.2;
    }
    var src = AC.createBufferSource(); src.buffer = buf; src.loop = true;
    var f = AC.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 750;
    rainGain = AC.createGain(); rainGain.gain.value = 0;
    src.connect(f); f.connect(rainGain); rainGain.connect(master); src.start();
  }
  if (musicOn) {
    musicOn = false; clearInterval(musicTimer); AC.suspend();
  } else {
    musicOn = true; AC.resume(); musicStep = 0; playStep();
    musicTimer = setInterval(playStep, 60 / 72 / 2 * 1000);
  }
}

/* ---------- 起動・ポーリング・視差 ---------- */
function barSig() {
  var me = D.me || {};
  return [me.name, me.is_admin, me.dev, prefs.mode, prefs.night,
    prefs.showLabels, prefs.lang, musicOn].join('|');
}
function roomSig() {
  return JSON.stringify([D.objects, D.entities, prefs.mode, prefs.night,
    prefs.showLabels, prefs.lang, prefs.selected, prefs.theme]);
}
function panelSig() {
  return JSON.stringify([D.allowlist, D.objects,
    prefs.selected && D.entities[prefs.selected],
    prefs.mode, prefs.lang, prefs.selected, prefs.theme, prefs.music, musicOn]);
}
function poll() {
  api('api/space').then(function (space) {
    adoptSpace(space, false);
    var ae = document.activeElement;
    var typing = ae && (ae.tagName === 'INPUT' || ae.tagName === 'SELECT'
      || ae.tagName === 'TEXTAREA');
    if (!dragging && !pointerDown && roomSig() !== lastRoomSig) {
      lastRoomSig = roomSig(); renderRoom();
    }
    if (!typing && !dragging && !pointerDown) {
      if (barSig() !== lastBarSig) { lastBarSig = barSig(); renderBar(); }
      if (panelSig() !== lastPanelSig) {
        lastPanelSig = panelSig(); renderPanels();
      }
    }
  }).catch(function () { /* 次回ポーリングで回復を試みる */ });
}

/* 視差で画面を揺らす演出は酔いのため廃止（2026-12-30） */

document.getElementById('vr-show-ui').addEventListener('click', function () {
  prefs.uiHidden = false; savePrefs(); applyUI();
});
applyUI();
setInterval(function () {
  if (dragging || pointerDown) return;
  museBlink = true;
  var cv = document.getElementById('vr-muse-canvas');
  if (cv) drawMuse(cv);
  setTimeout(function () {
    museBlink = false;
    var cv2 = document.getElementById('vr-muse-canvas');
    if (cv2) drawMuse(cv2);
  }, 160);
}, 3400);
api('api/space').then(function (space) {
  adoptSpace(space, false);
  renderAll();
  setInterval(poll, 2500);
}).catch(function () {
  document.getElementById('vr-panels').innerHTML =
    '<div class="vr-panel"><p>' + t('loadError') + '</p></div>';
});
})();
