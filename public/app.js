/**
 * やにかわ VTuber。
 *  - マイクの音量で口（閉じる・半開き・開く）を切りかえる
 *  - Web カメラで顔を読みとって、頭のかたむき・向きをまねる（track.js）。映像は画面に出さない
 *  - 動くのは頭だけ。絵をゆがめて、首をふったり、かしげたりしているように見せる（warp.js）。体は動かさない
 *  - 耳が動く。頭の動きに少しおくれてしなり、たまに、ぴこっと動く（折れはしない）
 *  - タバコの煙を出す。だまっていると、たまに一服する
 *  - きせかえ（OUTFITS）。衣装ごとに、同じ 7 コマをもつ
 *  - 表情（EXPRESSIONS）: 喜・怒・哀・楽・バキ顔。キーかボタンで切りかえる。表情のあいだは、まばたきしない
 * 絵は avatar/ の 7 コマ（scripts/build-frames.mjs が作る）。体はどのコマも同じなので、切りかえてもずれない。
 *
 * 画面は2つある:
 *   /        設定の画面。マイクとカメラを使って、やにかわを動かす
 *   /view    配信用の画面。やにかわだけを出す（設定もボタンもない。背景は透明）。マイクもカメラも使わず、
 *            設定の画面から届いた動きをそのまま出す（link.js）。OBS の「ブラウザ」ソースに入れる
 *
 * URL で指定できるもの（設定の画面と同じ名前）:
 *   ?bg=green       背景: dark / green / magenta / blue / clear（透明）
 *   &scale=1.2 &x=0.1 &y=-0.05 &flip=1 &smoke=0 &sway=0 &idle=0 &ears=0 &outfit=parka &t1=0.4 &t2=0.65 &gain=6 &cam=1 &move=1.2
 * URL で指定したものは、その場かぎりで、保存した設定は書きかえない。
 */
import { createWarp, warpPoint } from './warp.js';
import { startCamera } from './track.js';
import { connect } from './link.js';

const $ = (s) => document.querySelector(s);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const qs = new URLSearchParams(location.search);
/** 配信用の画面か（/view。前の名前の ?obs でも同じ） */
const VIEW = location.pathname.replace(/\/+$/, '') === '/view' || qs.has('view') || qs.has('obs');

// ---- 設定（ブラウザに保存する） ----
const KEY = 'yanikawa-vtuber:v1';
const DEFAULTS = { bg: 'dark', scale: 1, x: 0, y: 0, flip: false, smoke: true, sway: true, idle: true, ears: true, outfit: 'normal', t1: 0.42, t2: 0.66, gain: 0, mic: '', cam: false, camId: '', move: 1, panel: true };
let saved = {};
// 配信用の画面は、保存した設定を使わない（大きさ・位置は URL で決める。ほかは設定の画面から届く）
if (!VIEW) { try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { saved = {}; } }
const set = { ...DEFAULTS, ...saved };
const fromUrl = new Set(); // URL で指定したものは、その場かぎり（保存しない）
for (const k of Object.keys(DEFAULTS)) {
  if (!qs.has(k)) continue;
  fromUrl.add(k);
  const v = qs.get(k);
  set[k] = typeof DEFAULTS[k] === 'boolean' ? v !== '0' && v !== 'false' : typeof DEFAULTS[k] === 'number' ? Number(v) : v;
}
if (VIEW && !qs.has('bg')) set.bg = 'clear';
function save() {
  if (VIEW) return;
  const out = { ...set };
  for (const k of fromUrl) { if (k in saved) out[k] = saved[k]; else delete out[k]; }
  localStorage.setItem(KEY, JSON.stringify(out));
}

// ---- 絵（きせかえ） ----
/** 衣装。dir に、同じ名前の 7 コマと meta.json が入っている（scripts/build-frames.mjs が作る）。足すときは、ここに1行足す */
const OUTFITS = {
  normal: { name: 'ふつう', dir: 'avatar' },
  parka: { name: 'パーカー', dir: 'avatar/parka' },
  detective: { name: '名探偵', dir: 'avatar/detective' },
};
/** 表情。key は切りかえるキー（もう一回押すと、ふつうにもどる）。絵は衣装ごとに face-<id>-<0|1>.png（scripts/build-frames.mjs が作る） */
const EXPRESSIONS = {
  normal: { name: 'ふつう', key: 'KeyN', label: 'N' },
  joy: { name: '喜', key: 'KeyA', label: 'A' },
  angry: { name: '怒', key: 'KeyS', label: 'S' },
  sad: { name: '哀', key: 'KeyD', label: 'D' },
  fun: { name: '楽', key: 'KeyF', label: 'F' },
  baki: { name: 'バキ', key: 'KeyG', label: 'G' },
};
async function loadImg(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}
const loaded = {}; // 衣装の名前 → 読みこみ中・読みこみずみの絵（1回だけ読む）
function loadOutfit(id) {
  return (loaded[id] ??= (async () => {
    const dir = OUTFITS[id].dir;
    const meta = await (await fetch(`${dir}/meta.json`)).json();
    const frames = { open: [], blink: [] };
    await Promise.all(['open', 'blink'].flatMap((e) => [0, 1, 2].map(async (m) => { frames[e][m] = await loadImg(`${dir}/${e}-${m}.png`); })));
    // 表情は、なくても動く（読めなかった表情は、ふつうの顔で出す）
    const faces = {};
    await Promise.all(Object.entries(meta.faces || {}).map(async ([id, n]) => {
      try { faces[id] = await Promise.all(Array.from({ length: n }, (_, i) => loadImg(`${dir}/face-${id}-${i}.png`))); } catch { delete faces[id]; }
    }));
    return { meta, frames, faces, ippukuImg: meta.hasIppuku ? await loadImg(`${dir}/ippuku.png`) : null };
  })());
}
// いま着ている衣装の絵。meta: 目印の位置、frames: 目2種 × 口3種、faces: 表情、ippukuImg: 一服のポーズ
let meta, frames, faces, ippukuImg;
if (!OUTFITS[set.outfit]) set.outfit = 'normal';
try { ({ meta, frames, faces, ippukuImg } = await loadOutfit(set.outfit)); }
catch { set.outfit = 'normal'; ({ meta, frames, faces, ippukuImg } = await loadOutfit('normal')); } // 絵がまだ作られていない衣装は、ふつうにもどす
const S = meta.size;
let wearing = set.outfit; // いま画面に出ている衣装
/** 着がえる。絵を読みこみおわってから切りかえる（それまでは、いまの衣装のまま）。読みこめなければ、着がえない */
async function wear(id) {
  if (!OUTFITS[id] || id === set.outfit) return;
  set.outfit = id;
  let o;
  try { o = await loadOutfit(id); } catch { delete loaded[id]; if (set.outfit === id) set.outfit = wearing; return; }
  if (set.outfit !== id) return; // 読みこんでいるあいだに、また着がえた
  ({ meta, frames, faces, ippukuImg } = o);
  wearing = id;
  if (!ippukuImg && st.pose !== 'normal') st.pose = 'normal';
}
const warp = createWarp(S); // 使えなければ null（そのときは、ゆがめずに描く）

// 煙の1つぶ（まんなかが濃くて、外へ向かって消える丸）
const puffSprite = document.createElement('canvas');
puffSprite.width = puffSprite.height = 64;
{
  const c = puffSprite.getContext('2d');
  const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(216,219,229,1)');
  g.addColorStop(0.45, 'rgba(216,219,229,0.55)');
  g.addColorStop(1, 'rgba(216,219,229,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, 64, 64);
}

// ---- 画面 ----
const cv = $('#stage');
const ctx = cv.getContext('2d');
let W = 0, H = 0, dpr = 1;
function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth; H = window.innerHeight;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
}
window.addEventListener('resize', resize);
resize();

// ---- マイク ----
let audio = null; // { ac, an, buf, stream }
const micBtn = $('#mic-btn'), micStatus = $('#mic-status'), micSelect = $('#mic-select'), tap = $('#tap');

function stopMic() {
  if (!audio) return;
  audio.stream.getTracks().forEach((t) => t.stop());
  audio.ac.close();
  audio = null;
}

async function startMic(id = set.mic) {
  stopMic();
  if (!navigator.mediaDevices?.getUserMedia) { micStatus.textContent = 'このブラウザではマイクを使えない（http://localhost で開く）'; return false; }
  const want = (deviceId) => ({ audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: false, noiseSuppression: true, autoGainControl: true } });
  let stream;
  try {
    try { stream = await navigator.mediaDevices.getUserMedia(want(id)); }
    catch (e) { if (id && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError')) stream = await navigator.mediaDevices.getUserMedia(want('')); else throw e; }
  } catch (e) {
    micStatus.textContent = e.name === 'NotAllowedError' ? 'マイクが許可されていない（アドレスバーの左のマークから許可する）'
      : e.name === 'NotFoundError' ? 'マイクが見つからない' : `マイクを開けなかった（${e.name}）`;
    micBtn.classList.remove('on'); micBtn.textContent = 'マイクを使う';
    return false;
  }
  const ac = new AudioContext();
  const an = ac.createAnalyser();
  an.fftSize = 1024; an.smoothingTimeConstant = 0;
  ac.createMediaStreamSource(stream).connect(an); // スピーカーにはつながない（音は出さず、音量を見るだけ）
  audio = { ac, an, buf: new Float32Array(an.fftSize), stream };
  const track = stream.getAudioTracks()[0];
  set.mic = track.getSettings().deviceId || ''; save();
  micStatus.textContent = `聞いている: ${track.label || 'マイク'}`;
  micBtn.classList.add('on'); micBtn.textContent = 'マイクを止める';
  // 許可が出たあとでないと、マイクの名前は見えない
  const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
  micSelect.replaceChildren(...devs.map((d, i) => new Option(d.label || `マイク ${i + 1}`, d.deviceId, false, d.deviceId === set.mic)));
  micSelect.hidden = devs.length < 2;
  return true;
}

/** 0〜1 の音量。−60dB を 0、−10dB を 1 にする */
function readLevel() {
  if (!audio || audio.ac.state !== 'running') return 0;
  audio.an.getFloatTimeDomainData(audio.buf);
  let s = 0;
  for (let i = 0; i < audio.buf.length; i++) s += audio.buf[i] * audio.buf[i];
  const db = 10 * Math.log10(s / audio.buf.length + 1e-12) + set.gain;
  return clamp((db + 60) / 50, 0, 1);
}

/** マイクなしで口パクを試すための、にせの音量（しゃべっているような山と谷） */
const fakeLevel = (t) => 0.2 + 0.75 * Math.max(0, Math.sin(t * 13)) * (0.72 + 0.28 * Math.sin(t * 2.3));

// ---- カメラ（顔の読みとり） ----
let cam = null; // track.js の startCamera が返すもの
const camBtn = $('#cam-btn'), camStatus = $('#cam-status'), camSelect = $('#cam-select');
/**
 * 顔の動き（まばたきと口は、カメラからは使わない。まばたきは自動、口はマイク）。
 * raw はカメラの映像のなかでの値、cal は「正面」としておぼえた値。
 * それ以外は、やにかわに使う値（鏡うつしにして、なめらかにしたもの）:
 *   roll 度（時計回りが +） / yaw −1〜1（画面の右が +） / pitch −1〜1（下が +）
 * 顔の位置や、カメラとの近さは使わない（使うと、やにかわが横にすべったり、大きくなったりして、体の軸がぶれる）。
 */
const face = { raw: null, seenAt: -99, cal: null, calSum: null, calN: 0, roll: 0, yaw: 0, pitch: 0 };
const CAL_KEYS = ['roll', 'yaw', 'pitch'];
const recenter = () => { face.cal = null; face.calSum = null; face.calN = 0; };
/** 頭をかしげる角度の上限（度）。これより回すと、ほほのあたりで絵が折り重なる */
const MAX_ROLL = 18;

function stopCam() {
  if (!cam) return;
  cam.stop(); cam = null; face.raw = null;
  camBtn.classList.remove('on'); camBtn.textContent = 'カメラで動かす';
  camSelect.hidden = true;
}

async function startCam(id = set.camId) {
  stopCam();
  camStatus.textContent = '準備している…';
  try {
    cam = await startCamera(id);
  } catch (e) {
    camStatus.textContent = e.name === 'NotAllowedError' ? 'カメラが許可されていない（アドレスバーの左のマークから許可する）'
      : e.name === 'NotFoundError' ? 'カメラが見つからない'
      : e.name === 'NotReadableError' ? 'カメラを開けなかった（ほかのアプリが使っているかも）'
      : `顔の読みとりを始められなかった（${e.message || e.name}）。npm install と npm start をやりなおす`;
    return false;
  }
  set.camId = cam.deviceId; set.cam = true; save();
  recenter();
  camBtn.classList.add('on'); camBtn.textContent = 'カメラを止める';
  const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  camSelect.replaceChildren(...devs.map((d, i) => new Option(d.label || `カメラ ${i + 1}`, d.deviceId, false, d.deviceId === set.camId)));
  camSelect.hidden = devs.length < 2;
  return true;
}

/** カメラの新しいコマがあれば読みとる。最初の 20 コマの平均を「正面」としておぼえる */
function pollCam() {
  if (!cam) return;
  const r = cam.poll();
  if (r === undefined) return;
  if (r) {
    face.raw = r; face.seenAt = st.t;
    if (!face.cal) {
      face.calSum ??= Object.fromEntries(CAL_KEYS.map((k) => [k, 0]));
      for (const k of CAL_KEYS) face.calSum[k] += r[k];
      if (++face.calN >= 20) face.cal = Object.fromEntries(CAL_KEYS.map((k) => [k, face.calSum[k] / face.calN]));
    }
  }
  // カメラの映像は、画面のどこにも出さない（配信に映ると困る）。状態は文字だけ
  if (!body.classList.contains('clean')) camStatus.textContent = `${cam.label} — 顔: ${r ? '読みとり中' : '見つからない'}`;
}

// ---- 状態 ----
const st = {
  t: 0, env: 0,
  mouth: 0, mouthAt: 0, quiet: 0,
  eyes: 0, nextBlink: 1.5, blinkEnd: 0,
  pose: 'normal', poseAt: 0, poseEnd: 0, poseAuto: false, idleGap: 14 + Math.random() * 10,
  hop: 0, hopV: 0,
  expr: 'normal', exprAt: -1e9, // 表情と、それに変えた時刻
  fakeUntil: 0, keyM: false, tracked: false,
};
/** 表情を変える。同じ表情をもう一回えらぶと、ふつうにもどる */
function express(id, toggle = true) {
  if (!EXPRESSIONS[id]) return;
  const next = toggle && id === st.expr ? 'normal' : id;
  if (next === st.expr) return;
  st.expr = next; st.exprAt = st.t;
  if (next !== 'normal') { st.eyes = 0; if (st.pose === 'ippuku') { st.pose = 'normal'; } }
  if (!VIEW) syncUI();
}
const wisps = []; // タバコの先からのぼる細い煙
const puffs = []; // 「ふう…」と吐く煙
let wispDebt = 0, puffDebt = 0;

// ---- 頭と耳 ----
/**
 * 頭の動き（絵の上での値）。shiftX, shiftY: 首ふりで顔のパーツをずらす量（ピクセル）、roll: かしげる角度（ラジアン、時計回りが +）。
 * 左右反転しているときは、絵の上では逆向きになる。
 */
function headPose() {
  const g = set.move, f = set.flip ? -1 : 1, t = st.t;
  // カメラがなくても、ゆっくり小さくゆれる（しゃべっているあいだは少し速く）
  const nod = set.sway ? Math.sin((t * Math.PI * 2) / 7.3) * 1.2 + (st.mouth ? Math.sin(t * 9) * 0.5 : 0) : 0;
  return {
    f,
    shiftX: clamp(face.yaw * 38 * g, -70, 70) * f,
    shiftY: clamp(face.pitch * 26 * g, -50, 50),
    roll: ((clamp(face.roll * g + nod, -MAX_ROLL, MAX_ROLL) * Math.PI) / 180) * f,
  };
}

/**
 * 耳（0 = 絵の左の耳、1 = 絵の右の耳。左右反転しているときは、画面では逆になる）。
 *   a  しなり（度。時計回りが +）と、その速さ av。ばねで 0 にもどる。弱いばねなので、何回かゆれる（ぴこぴこ）
 *   kicks  これから入れる「ぴこっ」（時刻と強さ）
 * 耳を折るのは、やめた（2026-12-08）。動きは、しなりだけ。
 */
const mkEar = () => ({ a: 0, av: 0, kicks: [] });
const ears = [mkEar(), mkEar()];
const earAuto = { nextTwitch: 2 + Math.random() * 3, prevRoll: 0, prevShift: 0, vRoll: 0, vShift: 0, quiet: 0 };
/** 耳を、ぴこっと動かす。ときどき、すぐもう1回 */
function twitch(i, power = 1) {
  const e = ears[i], dir = Math.random() < 0.5 ? -1 : 1;
  e.kicks.push({ at: st.t, v: dir * (380 + Math.random() * 240) * power });
  if (Math.random() < 0.45) e.kicks.push({ at: st.t + 0.15 + Math.random() * 0.06, v: -dir * (300 + Math.random() * 200) * power });
}
const piko = (power = 1) => { twitch(0, power); twitch(1, power); };

function updateEars(dt) {
  const t = st.t, auto = set.ears;
  // 頭がどのくらいの速さで動いているか（耳は、それに少しおくれてついてくる）
  const hp = headPose(), rollDeg = (hp.roll * 180) / Math.PI;
  if (dt > 0) {
    const k = 1 - Math.exp(-dt / 0.04);
    earAuto.vRoll += ((rollDeg - earAuto.prevRoll) / dt - earAuto.vRoll) * k;
    earAuto.vShift += ((hp.shiftX - earAuto.prevShift) / dt - earAuto.vShift) * k;
  }
  earAuto.prevRoll = rollDeg; earAuto.prevShift = hp.shiftX;

  const wasQuiet = earAuto.quiet; earAuto.quiet = st.quiet;
  if (auto) {
    // たまに、ぴこっ（片方だけのことが多い）
    if (t >= earAuto.nextTwitch) {
      const r = Math.random();
      if (r < 0.3) piko(); else twitch(r < 0.65 ? 0 : 1);
      earAuto.nextTwitch = t + 2.5 + Math.random() * 5;
    }
    // しばらくだまっていて、しゃべりだしたとき: 両耳がぴくっ
    if (st.mouth > 0 && wasQuiet > 1.2) piko(0.7);
  }
  // 下を向くと、両耳が少し外へひらく
  const droop = auto ? clamp((face.pitch * set.move - 0.4) / 0.6, 0, 1) * 7 : 0;

  ears.forEach((e, i) => {
    const out = i ? 1 : -1; // 外がわの向き（左の耳は −、右の耳は +）
    // 頭が回る・顔が向く・体が弾むと、耳はその反対へおくれる
    const lag = auto ? clamp(-0.07 * earAuto.vRoll - 0.035 * earAuto.vShift + out * (0.02 * st.hopV + droop), -14, 14) : 0;
    e.kicks = e.kicks.filter((kk) => { if (kk.at > t) return true; e.av += kk.v; return false; });
    for (let left = dt; left > 1e-6; left -= 1 / 120) { // ばね。こまかく分けて進める
      const h = Math.min(left, 1 / 120);
      e.av += ((lag - e.a) * 1100 - e.av * 14) * h; e.a += e.av * h;
    }
    e.a = clamp(e.a, -24, 24);
  });
}

// ---- 配信用の画面（/view）とのやりとり ----
let remote = null, remoteAt = -1e9; // 配信用の画面: 設定の画面から届いた、いちばん新しい動き
const link = connect(VIEW ? 'view' : 'control', (m) => {
  if (VIEW) { remote = m; remoteAt = performance.now(); }
  else if (typeof m.views === 'number') $('#view-status').textContent = m.views ? `配信用の画面: ${m.views} つ つながっている` : '配信用の画面: まだ開かれていない';
});
const r2 = (v) => Math.round(v * 100) / 100, r3 = (v) => Math.round(v * 1000) / 1000;
/** 設定の画面: いまの動きを送る（数だけ。音もカメラの映像も送らない） */
function sendState() {
  link.send({ m: st.mouth, e: st.eyes, p: st.pose, a: r3(st.t - st.poseAt), h: r2(st.hop), r: r2(face.roll), y: r3(face.yaw), i: r3(face.pitch), f: set.flip, s: set.smoke, w: set.sway, g: set.move,
    q: [r2(ears[0].a), r2(ears[1].a)], o: set.outfit, x: st.expr });
}
/** 配信用の画面: 届いた動きをそのまま使う（頭の向きだけ、コマの間をなめらかにつなぐ） */
function follow(dt) {
  const m = remote;
  const num = (v, lo, hi, or) => (Number.isFinite(v) ? clamp(v, lo, hi) : or); // 数でないもの・大きすぎるものは使わない
  st.t += dt;
  st.mouth = m.m === 1 || m.m === 2 ? m.m : 0;
  st.eyes = m.e ? 1 : 0;
  st.pose = (m.p === 'ippuku' && ippukuImg) || m.p === 'exhale' ? m.p : 'normal';
  st.poseAt = st.t - num(m.a, 0, 60, 0);
  st.hop = num(m.h, -6, 24, 0);
  set.flip = !!m.f; set.smoke = !!m.s; set.sway = !!m.w; set.move = num(m.g, 0, 2, 1);
  const ease = 1 - Math.exp(-dt / 0.03);
  face.roll += (num(m.r, -30, 30, 0) - face.roll) * ease;
  face.yaw += (num(m.y, -1, 1, 0) - face.yaw) * ease;
  face.pitch += (num(m.i, -1, 1, 0) - face.pitch) * ease;
  const q = Array.isArray(m.q) ? m.q : [];
  ears.forEach((e, i) => { e.a += (num(q[i], -24, 24, 0) - e.a) * ease; });
  if (typeof m.o === 'string' && m.o !== set.outfit) wear(m.o);
  if (typeof m.x === 'string' && m.x !== st.expr && Object.hasOwn(EXPRESSIONS, m.x)) express(m.x, false);
}

function ippuku(auto = false) {
  if (!ippukuImg || st.pose !== 'normal') return;
  if (!auto && st.expr !== 'normal') express('normal'); // 自分で一服したら、表情はふつうにもどす
  st.pose = 'ippuku'; st.poseAt = st.t; st.poseEnd = st.t + 1.9; st.poseAuto = auto;
}

function update(dt) {
  st.t += dt;
  const t = st.t;
  pollCam();

  // 顔の動き。読みとれていれば顔をまねる。いなければ、ゆっくりあたりを見回す
  const tracked = !!(cam && face.raw && face.cal && t - face.seenAt < 0.6);
  st.tracked = tracked;
  const to = { roll: 0, yaw: 0, pitch: 0 };
  if (tracked) {
    const r = face.raw, c = face.cal;
    // 鏡うつしにするので、左右にかかわるものは符号をひっくり返す
    to.roll = clamp(-(r.roll - c.roll), -30, 30);
    to.yaw = clamp(-(r.yaw - c.yaw) * 3.0, -1, 1);
    to.pitch = clamp((r.pitch - c.pitch) * 4.5, -1, 1);
  } else if (set.sway) {
    to.yaw = Math.sin(t * 0.37) * 0.2 + Math.sin(t * 0.83 + 1) * 0.08;
    to.pitch = Math.sin(t * 0.29 + 2) * 0.12;
  }
  const ease = 1 - Math.exp(-dt / (tracked ? 0.07 : 0.35));
  for (const k of Object.keys(to)) face[k] += (to[k] - face[k]) * ease;

  // 音量（上がるのは速く、下がるのは少しゆっくり）
  const raw = st.keyM || t < st.fakeUntil ? fakeLevel(t) : readLevel();
  st.env += (raw - st.env) * (1 - Math.exp(-dt / (raw > st.env ? 0.025 : 0.09)));

  // 口。下がるときは少し粘って、境目でパタパタしないようにする
  const HYS = 0.035;
  const want = st.env > set.t2 ? 2 : st.env > set.t1 ? 1 : 0;
  let m = st.mouth;
  if (want > m) m = want;
  else if (m === 2 && st.env < set.t2 - HYS) m = st.env > set.t1 - HYS ? 1 : 0;
  else if (m === 1 && st.env < set.t1 - HYS) m = 0;
  if (m !== st.mouth && t - st.mouthAt > 0.045) { st.mouth = m; st.mouthAt = t; }
  st.quiet = st.mouth > 0 ? 0 : st.quiet + dt;

  // まばたき（勝手に、2〜6秒に1回。たまに2回つづけて）。表情のあいだは、しない
  if (st.expr !== 'normal') { st.eyes = 0; st.nextBlink = Math.max(st.nextBlink, t + 0.8); }
  else if (st.eyes === 0 && t >= st.nextBlink) { st.eyes = 1; st.blinkEnd = t + 0.12; }
  else if (st.eyes === 1 && t >= st.blinkEnd) { st.eyes = 0; st.nextBlink = t + (Math.random() < 0.18 ? 0.16 : 2.2 + Math.random() * 4); }

  // 一服: 吸う（1.9秒）→ ふう…と吐く（1.3秒）→ もどる
  if (st.pose === 'normal') {
    if (set.idle && st.quiet > st.idleGap && st.expr === 'normal') ippuku(true);
  } else if (st.pose === 'ippuku') {
    // 勝手に吸いはじめたときは、しゃべりだしたらすぐやめる
    if (t >= st.poseEnd || (st.poseAuto && st.mouth > 0 && t - st.poseAt > 0.3)) { st.pose = 'exhale'; st.poseAt = t; st.poseEnd = t + 1.3; }
  } else if (t >= st.poseEnd) {
    st.pose = 'normal'; st.quiet = 0; st.idleGap = 22 + Math.random() * 28;
  }

  // しゃべると弾む（ばね）
  const talk = st.env > set.t1 ? (st.env - set.t1) / (1 - set.t1) : 0;
  const target = set.sway ? talk * 11 : 0;
  // 1コマが長いと（かくれているあいだ・重いとき）ばねの計算があばれるので、こまかく分けて進める
  for (let left = dt; left > 1e-6; left -= 1 / 120) {
    const h = Math.min(left, 1 / 120);
    st.hopV += ((target - st.hop) * 190 - st.hopV * 15) * h;
    st.hop += st.hopV * h;
  }
  st.hop = clamp(st.hop, -6, 24);

  updateEars(dt);
}

function draw(dt) {
  const t = st.t;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, cv.width, cv.height);

  let img;
  const fx = st.expr !== 'normal' && faces[st.expr];
  if (st.pose === 'ippuku') img = ippukuImg;
  else if (st.pose === 'exhale') img = frames.blink[Math.max(st.mouth, t - st.poseAt < 0.95 ? 1 : 0)];
  else if (fx) img = fx[st.mouth > 0 && fx.length > 1 ? 1 : 0]; // 表情: 口を閉じた顔か、しゃべる顔
  else img = frames[st.eyes ? 'blink' : 'open'][st.mouth];

  // 顔の動きを、絵の動きにする。動かすのは頭と耳だけで、体の位置・大きさ・かたむきは変えない
  const { f, shiftX, shiftY, roll } = headPose();
  const k = (Math.min(W, H) / S) * 0.92 * set.scale; // 絵の 1px が画面の何 px か

  // 体は足もとに置いたまま。呼吸と、しゃべったときの弾みで、たてに少しのびちぢみするだけ
  const breath = set.sway ? Math.sin((t * Math.PI * 2) / 3.6) : 0;
  const sy = 1 + breath * 0.01 + st.hop * 0.0012;
  const sx = 1 - breath * 0.006;
  // バキ顔になった瞬間だけ、ガクガクっとふるえる（0.4 秒）
  const sa = st.expr === 'baki' ? t - st.exprAt : 1;
  const shake = sa >= 0 && sa < 0.4 ? (1 - sa / 0.4) * 9 * k : 0;
  const jx = shake ? Math.sin(t * 95) * shake : 0, jy = shake ? Math.cos(t * 71) * shake * 0.5 : 0;
  const M = new DOMMatrix()
    .translate(W / 2 + set.x * W + (meta.foot.x - S / 2) * k * f + jx, H / 2 + set.y * H + (meta.foot.y - S / 2) * k - st.hop * k + jy)
    .scale(k * sx * f, k * sy)
    .translate(-meta.foot.x, -meta.foot.y);
  /** 絵の上の点が、画面のどこに来るか（ゆがみも入れる） */
  const at = (p) => M.transformPoint(warpPoint(p.x, p.y, shiftX, shiftY, roll));

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.save();
  ctx.transform(M.a, M.b, M.c, M.d, M.e, M.f);
  ctx.imageSmoothingQuality = 'high';
  if (warp?.ok) { warp.draw(img, shiftX, shiftY, roll, (ears[0].a * Math.PI) / 180, (ears[1].a * Math.PI) / 180); ctx.drawImage(warp.canvas, 0, 0); }
  else ctx.drawImage(img, 0, 0);
  ctx.restore();

  // 吸っているあいだ、火が明るくなる
  if (st.pose === 'ippuku') {
    const p = at(meta.ippukuCig);
    const glow = Math.sin(clamp((t - st.poseAt) / 1.9, 0, 1) * Math.PI);
    const r = 20 * k;
    const gr = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
    gr.addColorStop(0, `rgba(255,170,70,${0.75 * glow})`);
    gr.addColorStop(1, 'rgba(255,120,40,0)');
    ctx.fillStyle = gr;
    ctx.fillRect(p.x - r, p.y - r, r * 2, r * 2);
  }

  // 煙を出す
  if (set.smoke) {
    const tip = at(st.pose === 'ippuku' ? meta.ippukuCig : meta.cig);
    wispDebt += dt * 30;
    while (wispDebt >= 1) { wispDebt--; wisps.push({ x: tip.x, y: tip.y, born: t, life: 3.0 + Math.random() * 1.3, drift: (Math.random() - 0.5) * 7 * k, k }); }
    if (st.pose === 'exhale' && t - st.poseAt < 0.7) {
      const mo = at(meta.mouth);
      puffDebt += dt * 46;
      while (puffDebt >= 1) {
        puffDebt--;
        puffs.push({ x: mo.x, y: mo.y + 14 * k, vx: ((Math.random() - 0.5) * 150 - 40 * f) * k, vy: (-70 - Math.random() * 110) * k, r: (4 + Math.random() * 4) * k, gr: (30 + Math.random() * 22) * k, born: t, life: 1.9 + Math.random() * 1.2 });
      }
    }
  }
  // 細い煙: 高さと時間で左右にうねらせる（みんな同じ波に乗るので、1本のすじに見える）
  for (let i = wisps.length - 1; i >= 0; i--) {
    const w = wisps[i], age = t - w.born;
    if (age >= w.life) { wisps.splice(i, 1); continue; }
    const h = age * 50 * w.k * (1 + age * 0.1);
    const x = w.x + Math.sin((h * 0.034) / w.k - t * 1.7) * Math.min(h * 0.15, 20 * w.k) + w.drift * age;
    const r = (2.4 + age * 5.2) * w.k;
    ctx.globalAlpha = 0.26 * Math.min(1, age / 0.25) * Math.pow(1 - age / w.life, 1.3);
    ctx.drawImage(puffSprite, x - r, w.y - h - r, r * 2, r * 2);
  }
  for (let i = puffs.length - 1; i >= 0; i--) {
    const p = puffs[i], age = t - p.born;
    if (age >= p.life) { puffs.splice(i, 1); continue; }
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.vx *= 1 - 1.1 * dt; p.vy *= 1 - 0.6 * dt;
    p.r += p.gr * dt;
    ctx.globalAlpha = 0.2 * Math.min(1, age / 0.3) * Math.pow(1 - age / p.life, 1.5);
    ctx.drawImage(puffSprite, p.x - p.r, p.y - p.r, p.r * 2, p.r * 2);
  }
  ctx.globalAlpha = 1;
}

// ---- 設定の画面 ----
const body = document.body;
const ui = { t1: $('#t1'), t2: $('#t2'), gain: $('#gain'), scale: $('#scale'), move: $('#move'), flip: $('#flip'), smoke: $('#smoke'), sway: $('#sway'), idle: $('#idle'), ears: $('#ears') };
$('#expr-row').replaceChildren(...Object.entries(EXPRESSIONS).map(([id, x]) => { const b = document.createElement('button'); b.type = 'button'; b.dataset.expr = id; b.textContent = `${x.name}（${x.label}）`; return b; }));
$('#outfit-row').replaceChildren(...Object.entries(OUTFITS).map(([id, o], i) => { const b = document.createElement('button'); b.type = 'button'; b.dataset.outfit = id; b.textContent = `${o.name}（${i + 1}）`; return b; }));
function syncUI() {
  body.dataset.bg = set.bg;
  body.classList.toggle('obs', VIEW);
  body.classList.toggle('clean', VIEW || !set.panel);
  for (const b of document.querySelectorAll('#bg-row button')) b.setAttribute('aria-pressed', String(b.dataset.bg === set.bg));
  for (const b of document.querySelectorAll('#outfit-row button')) b.setAttribute('aria-pressed', String(b.dataset.outfit === set.outfit));
  for (const b of document.querySelectorAll('#expr-row button')) b.setAttribute('aria-pressed', String(b.dataset.expr === st.expr));
  ui.t1.value = set.t1; ui.t2.value = set.t2; ui.gain.value = set.gain; ui.scale.value = set.scale; ui.move.value = set.move;
  ui.flip.checked = set.flip; ui.smoke.checked = set.smoke; ui.sway.checked = set.sway; ui.idle.checked = set.idle; ui.ears.checked = set.ears;
  $('#t1-out').textContent = Math.round(set.t1 * 100);
  $('#t2-out').textContent = Math.round(set.t2 * 100);
  $('#gain-out').textContent = `${set.gain > 0 ? '+' : ''}${set.gain} dB`;
  $('#scale-out').textContent = `${Math.round(set.scale * 100)}%`;
  $('#move-out').textContent = `${Math.round(set.move * 100)}%`;
  $('#mark1').style.left = `${set.t1 * 100}%`;
  $('#mark2').style.left = `${set.t2 * 100}%`;
  $('#ippuku').disabled = !ippukuImg;
}
const changed = () => { syncUI(); save(); };
ui.t1.addEventListener('input', () => { set.t1 = +ui.t1.value; if (set.t2 < set.t1 + 0.03) set.t2 = Math.min(0.98, set.t1 + 0.03); changed(); });
ui.t2.addEventListener('input', () => { set.t2 = +ui.t2.value; if (set.t1 > set.t2 - 0.03) set.t1 = Math.max(0.05, set.t2 - 0.03); changed(); });
ui.gain.addEventListener('input', () => { set.gain = +ui.gain.value; changed(); });
ui.scale.addEventListener('input', () => { set.scale = +ui.scale.value; changed(); });
ui.move.addEventListener('input', () => { set.move = +ui.move.value; changed(); });
for (const k of ['flip', 'smoke', 'sway', 'idle', 'ears']) ui[k].addEventListener('change', () => { set[k] = ui[k].checked; changed(); });
$('#bg-row').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { set.bg = b.dataset.bg; changed(); } });
$('#outfit-row').addEventListener('click', async (e) => { const b = e.target.closest('button'); if (b) { await wear(b.dataset.outfit); changed(); } });
$('#expr-row').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) express(b.dataset.expr, false); });
$('#ear-p').addEventListener('click', () => piko());
$('#ippuku').addEventListener('click', () => ippuku());
$('#reset').addEventListener('click', () => { set.x = 0; set.y = 0; set.scale = 1; changed(); });
$('#hide').addEventListener('click', () => { set.panel = false; changed(); });
$('#gear').addEventListener('click', () => { set.panel = true; changed(); });
micBtn.addEventListener('click', async () => {
  if (audio) { stopMic(); micStatus.textContent = '止めている'; micBtn.classList.remove('on'); micBtn.textContent = 'マイクを使う'; micSelect.hidden = true; }
  else await startMic();
});
micSelect.addEventListener('change', () => startMic(micSelect.value));
camBtn.addEventListener('click', async () => {
  if (cam) { stopCam(); camStatus.textContent = '止めている'; set.cam = false; save(); }
  else await startCam();
});
camSelect.addEventListener('change', () => startCam(camSelect.value));
$('#center').addEventListener('click', recenter);

// 配信用の画面のアドレス
const viewUrl = `${location.origin}/view`;
$('#view-url').value = viewUrl;
$('#view-url').addEventListener('focus', (e) => e.target.select());
$('#view-copy').addEventListener('click', async (e) => {
  try { await navigator.clipboard.writeText(viewUrl); e.target.textContent = 'コピーした'; } catch { $('#view-url').select(); e.target.textContent = '⌘C でコピー'; }
  setTimeout(() => { e.target.textContent = 'コピー'; }, 1500);
});
// ためしに見る用。背景は、いま選んでいる色にする（透明だと、ブラウザでは白く見える）
$('#view-open').addEventListener('click', () => window.open(`${viewUrl}?bg=${set.bg}`, 'yanikawa-view', 'popup,width=720,height=720'));

// ドラッグで移動、ホイールで拡大・縮小
let drag = null;
cv.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, sx: set.x, sy: set.y }; cv.setPointerCapture(e.pointerId); cv.classList.add('drag'); });
cv.addEventListener('pointermove', (e) => { if (drag) { set.x = drag.sx + (e.clientX - drag.x) / W; set.y = drag.sy + (e.clientY - drag.y) / H; } });
const drop = () => { if (drag) { drag = null; cv.classList.remove('drag'); save(); } };
cv.addEventListener('pointerup', drop);
cv.addEventListener('pointercancel', drop);
cv.addEventListener('wheel', (e) => { e.preventDefault(); set.scale = clamp(set.scale * Math.exp(-e.deltaY * 0.0015), 0.2, 2.5); changed(); }, { passive: false });

// キー: Space = 一服、H = 設定を出す・かくす、C = いまの姿勢を正面にする、M = 押しているあいだ口パクのテスト、
//       W = 耳をぴこぴこ、1 / 2 … = きせかえ、A / S / D / F / G = 喜・怒・哀・楽・バキ（もう一回でもどる）、N = ふつうの顔
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.code === 'Space') { e.preventDefault(); if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); if (!e.repeat) ippuku(); }
  else if (e.code === 'KeyH' && !e.repeat && !VIEW) { set.panel = !set.panel; changed(); }
  else if (e.code === 'KeyC' && !e.repeat) recenter();
  else if (e.code === 'KeyM') st.keyM = true;
  else if (e.code === 'KeyW' && !e.repeat) piko();
  else if (!e.repeat && !VIEW && Object.values(EXPRESSIONS).some((x) => x.key === e.code)) express(Object.keys(EXPRESSIONS).find((id) => EXPRESSIONS[id].key === e.code));
  else if (/^Digit[1-9]$/.test(e.code) && !e.repeat && !VIEW) { const id = Object.keys(OUTFITS)[+e.code.slice(5) - 1]; if (id) wear(id).then(changed); }
});
window.addEventListener('keyup', (e) => { if (e.code === 'KeyM') st.keyM = false; });

// 設定をかくしているあいだは、マウスを動かしたときだけ ⚙ を出す
let movedTimer = 0;
window.addEventListener('mousemove', () => {
  body.classList.add('moved');
  clearTimeout(movedTimer);
  movedTimer = setTimeout(() => body.classList.remove('moved'), 2000);
});

// ブラウザは、クリックなどがあるまで音の処理を止めていることがある
const wake = () => { if (audio && audio.ac.state === 'suspended') audio.ac.resume(); };
window.addEventListener('pointerdown', wake);
window.addEventListener('keydown', wake);

syncUI();

// 前に許可してあれば、開いたらすぐ始める（配信用の画面は、マイクもカメラも使わない）
const allowed = async (name) => { try { return (await navigator.permissions.query({ name })).state === 'granted'; } catch { return false; } };
if (!VIEW) {
  (async () => { if (await allowed('microphone')) await startMic(); })();
  (async () => { if (set.cam && (await allowed('camera'))) await startCam(); })();
}

// ---- まわす ----
const meterBar = $('#meter-bar');
let last = performance.now();
/** 1コマ進める。shown が false なら、絵は描かない（画面が見えていないとき） */
function step(now, shown) {
  // 時刻が前後することがある（requestAnimationFrame の時刻と、Worker から呼ばれたときの時刻は、出どころがちがう）。もどった分は 0 として扱う
  const dt = clamp((now - last) / 1000, 0, 0.1);
  last = Math.max(last, now);
  if (VIEW && remote && performance.now() - remoteAt < 1000) follow(dt);
  else update(dt); // 配信用の画面でも、設定の画面が開かれていないあいだは、ひとりで動く（まばたきと、ゆれだけ）
  if (!VIEW) sendState();
  if (!shown) return;
  draw(dt);
  if (!body.classList.contains('clean')) meterBar.style.width = `${st.env * 100}%`;
  tap.hidden = !(audio && audio.ac.state === 'suspended');
}
let lastFrame = performance.now(); // さいごに requestAnimationFrame が来た時刻
function frame(now) {
  requestAnimationFrame(frame); // 先に次をたのんでおく（途中でエラーが出ても、止まったままにならない）
  lastFrame = performance.now();
  step(now, true);
}
requestAnimationFrame(frame);

// ブラウザは、見えていないウィンドウ（ほかのウィンドウの下・別のタブ・最小化）では requestAnimationFrame を止める。
// そうなると配信用の画面のやにかわも固まるので、そのあいだは Worker のタイマー（こちらは止められない）で進めて、動きを送りつづける
if (!VIEW) {
  const ticker = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 33)'], { type: 'text/javascript' })));
  ticker.onmessage = () => { const now = performance.now(); if (now - lastFrame > 100) step(now, false); };
}

// 動きを手で確かめるための入口（コンソールから）: __yk.say(3) で 3 秒しゃべるふり、__yk.ippuku() で一服
window.__yk = { st, set, face, ears, piko, wear, express, link, view: VIEW, remote: () => remote, say: (sec = 2) => { st.fakeUntil = st.t + sec; }, ippuku: () => ippuku(), mic: () => (audio ? audio.ac.state : 'off'), cam: () => !!cam, warp: () => !!warp?.ok };
