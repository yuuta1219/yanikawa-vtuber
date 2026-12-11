/**
 * Codex が描いた緑背景の絵（art/）から、PNGTuber 用のコマ（public/avatar/）を作る。
 *   npm run frames              ふつうの絵（art/ → public/avatar/）
 *   npm run frames -- parka     きせかえ（art/parka/ → public/avatar/parka/）
 *
 * きせかえの土台は、ふつうの土台（art/01-base.png）に顔が重なるように、位置を合わせてから使う。
 * だから、目・口を貼りかえる場所（PATCH）や、頭・耳を動かす場所（public/warp.js）は、どの衣装でも同じでよい。
 *
 * やること:
 *  1. 緑を抜いて透明にする（ふちに残る緑も引く）
 *  2. 差分の絵を、土台の絵にぴったり重なるように大きさと位置を合わせる
 *     （画像生成は「同じ絵」と頼んでも、体が数ピクセルずれる）
 *  3. 体は土台の1枚をそのまま使い、差分からは「目のまわり」「口のまわり」だけを、ふちをぼかして貼る
 *     → 口パクやまばたきをしても、体がピクピクしない
 *  4. 目2種 × 口3種 = 6コマと、一服ポーズ1コマを書き出す
 *  5. 表情（喜怒哀楽・バキ顔）: art/f-*.png の「顔ぜんぶ」を貼る。表情の絵は、ふつうの土台をもとに描いたものを
 *     どの衣装にも使う（衣装の土台がふつうの土台とちがうところ＝フードや帽子には貼らない）
 */
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTFIT = process.argv[2] || ''; // きせかえの名前（なければ、ふつうの絵）
if (OUTFIT && !/^[a-z0-9-]+$/.test(OUTFIT)) { console.error('衣装の名前は、英小文字・数字・- だけ'); process.exit(1); }
const MAIN_ART = path.join(ROOT, 'art');
const ART = path.join(MAIN_ART, OUTFIT);
const OUT = path.join(ROOT, 'public', 'avatar', OUTFIT);
const S = 1024;

/** 貼りかえる場所（土台の絵の上の座標。だ円。位置は scripts/grid.mjs で測る） */
// だ円の内側 62%（SOLID）に、土台の目・口と差分の目・口がすっぽり入る大きさにする。
// はみ出すと、ぼかしの帯に元の線がうっすら残る
const PATCH = {
  eyeL: { cx: 410, cy: 433, rx: 100, ry: 62 },
  eyeR: { cx: 606, cy: 433, rx: 100, ry: 62 },
  mouth: { cx: 508, cy: 516, rx: 76, ry: 76 },
};
/** だ円の中心からこの割合までは差分の絵そのまま。そこから外へ向かって土台の絵になじませる（だ円ごとに solid で変えられる） */
const SOLID = 0.62;

/** 表情の絵を貼る場所（顔ぜんぶ）。ほっぺや汗まで入るように大きくとり、ぼかしの帯は細くする */
const FACE_PATCH = { cx: 508, cy: 455, rx: 262, ry: 180, solid: 0.84 };
/** 表情。closed = 口を閉じた顔、open = しゃべっているときの顔（なければ、しゃべっても口は変えない） */
const EXPRESSIONS = [
  { id: 'joy', closed: 'f-joy.png', open: 'f-joy-open.png' },
  { id: 'angry', closed: 'f-angry.png', open: 'f-angry-open.png' },
  { id: 'sad', closed: 'f-sad.png', open: 'f-sad-open.png' },
  { id: 'fun', closed: 'f-fun.png', open: 'f-fun-open.png' },
  { id: 'baki', closed: 'f-baki.png' },
];

/** アプリが使う目印（土台の絵の上の座標） */
const META = {
  size: S,
  foot: { x: 512, y: 952 }, // 足もと（ここを軸にゆれる）
  cig: { x: 207, y: 611 }, // タバコの火（煙が出るところ）
  mouth: { x: 508, y: 498 }, // 口（ふう…の煙が出るところ）
  ippukuCig: { x: 0, y: 0 }, // 一服ポーズのときのタバコの火（下で上書き）
};
/** 一服ポーズのタバコの火（05-ippuku を位置合わせしたあとの座標。grid.mjs で測って書く） */
const IPPUKU_CIG = { x: 384, y: 515 };
/** きせかえごとに、ふつうの絵とちがう目印（そでや小物で、タバコの位置が少し変わる。できたコマを grid.mjs で測って書く） */
const OUTFIT_META = {
  parka: { cig: { x: 209, y: 609 }, ippukuCig: { x: 412, y: 526 } },
  detective: { cig: { x: 207, y: 613 }, ippukuCig: { x: 407, y: 528 } },
};

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

async function load(name, dir = ART) {
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) return null;
  const { data } = await sharp(file).resize(S, S, { fit: 'fill' }).removeAlpha().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return new Uint8ClampedArray(data.buffer, data.byteOffset, data.length);
}

/**
 * 緑を抜く。「緑らしさ」= G −（R と B の大きいほう）で透明度を決める。
 * そのままだと、ふちの 2〜3 ピクセルに緑がまざった黄緑の線が残る。
 * なので、ふちの帯の色は捨てて、内側の色を外へ向かって塗りひろげる（透明度だけ元のまま使う）。
 */
function chroma(px, lo = 28, hi = 190, rim = 3) {
  const N = S * S;
  const a0 = new Float32Array(N);
  for (let j = 0, i = 0; j < N; j++, i += 4) {
    const k = px[i + 1] - Math.max(px[i], px[i + 2]);
    a0[j] = clamp01((hi - k) / (hi - lo));
  }
  // 背景（半分より透明）からの距離を、rim+1 まで数える
  const dist = new Uint8Array(N).fill(255);
  let front = [];
  for (let j = 0; j < N; j++) if (a0[j] < 0.5) { dist[j] = 0; front.push(j); }
  for (let d = 1; d <= rim + 1 && front.length; d++) {
    const next = [];
    for (const j of front) {
      const x = j % S, y = (j / S) | 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= S || ny >= S) continue;
        const n = ny * S + nx;
        if (dist[n] === 255) { dist[n] = d; next.push(n); }
      }
    }
    front = next;
  }
  // 内側（ふちから rim より遠い）の色はそのまま。ふちの帯は、となりの「もう色が決まったピクセル」の平均で埋めていく
  const col = new Float32Array(N * 3);
  const done = new Uint8Array(N);
  for (let j = 0; j < N; j++) if (dist[j] > rim && a0[j] >= 1) { col[j * 3] = px[j * 4]; col[j * 3 + 1] = px[j * 4 + 1]; col[j * 3 + 2] = px[j * 4 + 2]; done[j] = 1; }
  let todo = [];
  for (let j = 0; j < N; j++) if (!done[j] && a0[j] > 0) todo.push(j);
  for (let pass = 0; pass < rim + 6 && todo.length; pass++) {
    const fill = [], rest = [];
    for (const j of todo) {
      const x = j % S, y = (j / S) | 0;
      let r = 0, g = 0, b = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= S || ny >= S) continue;
        const m = ny * S + nx;
        if (done[m]) { r += col[m * 3]; g += col[m * 3 + 1]; b += col[m * 3 + 2]; n++; }
      }
      if (n) fill.push([j, r / n, g / n, b / n]); else rest.push(j);
    }
    for (const [j, r, g, b] of fill) { col[j * 3] = r; col[j * 3 + 1] = g; col[j * 3 + 2] = b; done[j] = 1; }
    todo = rest;
  }
  // 透明度: 1ピクセルだけ内側へけずって（3×3 の最小）、3×3 でならす
  const er = new Float32Array(N), al = new Float32Array(N);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let m = 1;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      const v = nx < 0 || ny < 0 || nx >= S || ny >= S ? 0 : a0[ny * S + nx];
      if (v < m) m = v;
    }
    er[y * S + x] = m;
  }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let t = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      t += nx < 0 || ny < 0 || nx >= S || ny >= S ? 0 : er[ny * S + nx];
    }
    al[y * S + x] = t / 9;
  }
  const out = new Uint8ClampedArray(px.length);
  for (let j = 0; j < N; j++) {
    if (!done[j] || al[j] <= 0.004) continue;
    out[j * 4] = col[j * 3]; out[j * 4 + 1] = col[j * 3 + 1]; out[j * 4 + 2] = col[j * 3 + 2]; out[j * 4 + 3] = Math.round(al[j] * 255);
  }
  return out;
}

function bbox(px) {
  let x0 = S, y0 = S, x1 = -1, y1 = -1;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    if (px[(y * S + x) * 4 + 3] > 128) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  return { x0, y0, x1, y1, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** 位置合わせ用の明るさ（透明なところは 0） */
function luma(px) {
  const v = new Float32Array(S * S);
  for (let i = 0, j = 0; i < px.length; i += 4, j++) v[j] = ((px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11) * px[i + 3]) / 255;
  return v;
}

function inPatch(x, y, p, grow = 1) {
  const dx = (x - p.cx) / (p.rx * grow), dy = (y - p.cy) / (p.ry * grow);
  return dx * dx + dy * dy <= 1;
}

/** 大きさを s 倍にする（絵のまんなかを軸に）。画像生成で体が 1〜2% 大きく・小さくなるのを直す */
async function rescale(px, s) {
  const n = Math.round(S * s);
  const buf = await sharp(Buffer.from(px.buffer, px.byteOffset, px.length), { raw: { width: S, height: S, channels: 4 } })
    .resize(n, n, { kernel: 'lanczos3' }).raw().toBuffer();
  const out = new Uint8ClampedArray(S * S * 4);
  const off = Math.round((S - n) / 2);
  for (let y = 0; y < n; y++) {
    const ty = y + off; if (ty < 0 || ty >= S) continue;
    for (let x = 0; x < n; x++) {
      const tx = x + off; if (tx < 0 || tx >= S) continue;
      const si = (y * n + x) * 4, di = (ty * S + tx) * 4;
      out[di] = buf[si]; out[di + 1] = buf[si + 1]; out[di + 2] = buf[si + 2]; out[di + 3] = buf[si + 3];
    }
  }
  return out;
}

/**
 * base に重なるように vari をずらす量をさがす。合わせるのは region（四角）の中で、skip のだ円（貼りかえる場所）は見ない。
 * 返す {dx,dy} は「合わせた絵の (x,y) = vari の (x+dx, y+dy)」。
 */
function findShift(base, vari, region, skip = [], R = 26) {
  const B = luma(base), V = luma(vari);
  const pts = [];
  for (let y = region.y0; y <= region.y1; y += 3) for (let x = region.x0; x <= region.x1; x += 3) {
    if (skip.some((p) => inPatch(x, y, p, 1.2))) continue;
    pts.push(y * S + x);
  }
  let best = { dx: 0, dy: 0, cost: Infinity };
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
    const d = dy * S + dx;
    let c = 0;
    for (let i = 0; i < pts.length; i++) {
      const j = pts[i] + d;
      c += Math.abs(B[pts[i]] - (j >= 0 && j < V.length ? V[j] : 0));
    }
    if (c < best.cost) best = { dx, dy, cost: c };
  }
  best.cost = best.cost / pts.length;
  return best;
}

function shift(px, dx, dy) {
  const out = new Uint8ClampedArray(px.length);
  for (let y = 0; y < S; y++) {
    const sy = y + dy; if (sy < 0 || sy >= S) continue;
    for (let x = 0; x < S; x++) {
      const sx = x + dx; if (sx < 0 || sx >= S) continue;
      const si = (sy * S + sx) * 4, di = (y * S + x) * 4;
      out[di] = px[si]; out[di + 1] = px[si + 1]; out[di + 2] = px[si + 2]; out[di + 3] = px[si + 3];
    }
  }
  return out;
}

/** 差分の絵を、土台に合わせる（大きさ → 位置） */
async function align(base, vari, name, region, skip) {
  const bb = bbox(base), vb = bbox(vari);
  // 耳の先から足先までの高さで大きさを合わせる（腕を動かしても高さは変わらない）
  const s = bb.h / vb.h;
  let v = vari;
  if (Math.abs(s - 1) > 0.003) v = await rescale(vari, s);
  const f = findShift(base, v, region, skip);
  console.log(`  ${name}: 大きさ ×${s.toFixed(4)}  ずれ dx=${f.dx} dy=${f.dy}  合わせたあとの差 ${f.cost.toFixed(2)}`);
  return shift(v, f.dx, f.dy);
}

/**
 * dst の上に、src の patches のところだけを、ふちをぼかして貼る。
 * mask（0〜1、ピクセルごと）があれば、そのぶんだけ貼る（0 のところは dst のまま）。src が透明なところも dst のまま
 */
function paste(dst, src, patches, mask = null) {
  const out = new Uint8ClampedArray(dst);
  for (const p of patches) {
    const solid = p.solid ?? SOLID;
    const x0 = Math.max(0, Math.floor(p.cx - p.rx)), x1 = Math.min(S - 1, Math.ceil(p.cx + p.rx));
    const y0 = Math.max(0, Math.floor(p.cy - p.ry)), y1 = Math.min(S - 1, Math.ceil(p.cy + p.ry));
    // 色あわせ: ぼかしの帯で「土台 − 差分」の平均をとり、差分の側に足す（絵ごとの明るさのわずかな違いを消す）
    const off = [0, 0, 0]; let n = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const dx = (x - p.cx) / p.rx, dy = (y - p.cy) / p.ry, d = Math.sqrt(dx * dx + dy * dy);
      if (d < solid || d > 1) continue;
      const i = (y * S + x) * 4;
      if (src[i + 3] < 250 || dst[i + 3] < 250 || (mask && mask[y * S + x] < 0.9)) continue;
      const e = [dst[i] - src[i], dst[i + 1] - src[i + 1], dst[i + 2] - src[i + 2]];
      if (Math.abs(e[0]) + Math.abs(e[1]) + Math.abs(e[2]) > 60) continue; // 線がかかっているところは数えない
      off[0] += e[0]; off[1] += e[1]; off[2] += e[2]; n++;
    }
    if (n) { off[0] /= n; off[1] /= n; off[2] /= n; }
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const dx = (x - p.cx) / p.rx, dy = (y - p.cy) / p.ry, d = Math.sqrt(dx * dx + dy * dy);
      if (d >= 1) continue;
      let w = d <= solid ? 1 : 1 - (d - solid) / (1 - solid);
      w = w * w * (3 - 2 * w); // なめらかに
      const i = (y * S + x) * 4;
      w *= src[i + 3] / 255;
      if (mask) w *= mask[y * S + x];
      if (w <= 0) continue;
      for (let c = 0; c < 3; c++) out[i + c] = out[i + c] * (1 - w) + (src[i + c] + off[c]) * w;
    }
  }
  return out;
}

/** 2値の地図の、四角いまどの中の合計（積分画像） */
function boxSum(bin, r) {
  const W1 = S + 1, I = new Int32Array(W1 * W1);
  for (let y = 0; y < S; y++) { let row = 0; for (let x = 0; x < S; x++) { row += bin[y * S + x]; I[(y + 1) * W1 + x + 1] = I[y * W1 + x + 1] + row; } }
  const out = new Int32Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const x0 = Math.max(0, x - r), x1 = Math.min(S, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(S, y + r + 1);
    out[y * S + x] = I[y1 * W1 + x1] - I[y0 * W1 + x1] - I[y1 * W1 + x0] + I[y0 * W1 + x0];
  }
  return out;
}
/** けずる: まどの中が全部 1 のところだけ 1 */
function shrink(bin, r) { const s = boxSum(bin, r), a = (2 * r + 1) ** 2, o = new Uint8Array(S * S); for (let j = 0; j < S * S; j++) { const x = j % S, y = (j / S) | 0; const w = (Math.min(S, x + r + 1) - Math.max(0, x - r)) * (Math.min(S, y + r + 1) - Math.max(0, y - r)); o[j] = s[j] === w && w > 0 && a > 0 ? 1 : 0; } return o; }
/** 広げる: まどの中に 1 があれば 1 */
function grow(bin, r) { const s = boxSum(bin, r), o = new Uint8Array(S * S); for (let j = 0; j < S * S; j++) o[j] = s[j] > 0 ? 1 : 0; return o; }

/**
 * 衣装の土台が、ふつうの土台と「同じ」ところ（＝顔の毛のまま）を 1、ちがうところ（フード・帽子など）を 0 にした地図。
 * 色の差をぼかしてから決めるので、筆のタッチの細かいちがいは「同じ」になり、服のふちの少し外まで 0 になる
 */
async function sameMask(a, b) {
  const N = S * S;
  const diff = Buffer.alloc(N);
  for (let j = 0, i = 0; j < N; j++, i += 4) {
    const d = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) + Math.abs(a[i + 3] - b[i + 3]) * 3;
    diff[j] = Math.min(255, d);
  }
  const gray = (buf) => sharp(buf, { raw: { width: S, height: S, channels: 1 } });
  const bl = await gray(diff).blur(2).extractChannel(0).raw().toBuffer();
  let bin = new Uint8Array(N);
  for (let j = 0; j < N; j++) bin[j] = bl[j] > 67 ? 1 : 0;
  // 細い線（眉・目・りんかくが数ピクセルずれただけのところ）を消して、太いかたまり（帽子・フード・服）だけ残す。
  // 半径 R で「けずって」から「広げる」（オープニング）。線は消え、太いものは元の形にもどる
  const R = 8;
  bin = grow(shrink(bin, R), R);
  // 小さいかたまりも「同じ」にもどす
  const MIN_AREA = 4000;
  const seen = new Uint8Array(N);
  const keep = Buffer.alloc(N);
  for (let j0 = 0; j0 < N; j0++) {
    if (!bin[j0] || seen[j0]) continue;
    const comp = [j0]; seen[j0] = 1;
    for (let k = 0; k < comp.length; k++) {
      const j = comp[k], x = j % S, y = (j / S) | 0;
      for (const n of [x > 0 ? j - 1 : -1, x < S - 1 ? j + 1 : -1, y > 0 ? j - S : -1, y < S - 1 ? j + S : -1]) {
        if (n >= 0 && bin[n] && !seen[n]) { seen[n] = 1; comp.push(n); }
      }
    }
    if (comp.length >= MIN_AREA) for (const j of comp) keep[j] = 255;
  }
  // ふちを少し外へ広げて（服のりんかくのにじみまで守る）、なめらかにする
  const soft = await gray(keep).blur(4).extractChannel(0).raw().toBuffer();
  const m = new Float32Array(N);
  for (let j = 0; j < N; j++) { const t = clamp01(soft[j] / 90); m[j] = 1 - t * t * (3 - 2 * t); }
  return m;
}

const raw = (px) => sharp(Buffer.from(px.buffer, px.byteOffset, px.length), { raw: { width: S, height: S, channels: 4 } });
async function save(px, name) {
  await raw(px).png({ compressionLevel: 9 }).toFile(path.join(OUT, name));
}

// ---- ここから本番 ----
fs.mkdirSync(OUT, { recursive: true });
const src = {
  base: await load('01-base.png'),
  half: await load('02-mouth-half.png'),
  open: await load('03-mouth-open.png'),
  blink: await load('04-blink.png'),
  ippuku: await load('05-ippuku.png'),
};
if (!src.base) { console.error(`${path.relative(ROOT, ART)}/01-base.png がない`); process.exit(1); }

// 顔のまんなか（目・ほっぺ・口）。きせかえの土台を、ふつうの土台に合わせるのに使う（フードや服で、まわりは変わるので見ない）
const FACE_CORE = { x0: 330, y0: 380, x1: 690, y1: 540 };
let base = chroma(src.base);
if (OUTFIT) {
  const main = await load('01-base.png', MAIN_ART);
  if (!main) { console.error('art/01-base.png がない（きせかえは、ふつうの土台に位置を合わせる）'); process.exit(1); }
  console.log('きせかえの土台を、ふつうの土台に合わせる:');
  base = await align(chroma(main), base, OUTFIT, FACE_CORE, []);
}
const bb = bbox(base);
console.log(`土台: 体の範囲 x ${bb.x0}–${bb.x1}  y ${bb.y0}–${bb.y1}`);

// 顔のまわりで位置を合わせる（目と口の差分用）。一服は腕が動くので、耳と下半身で合わせる
const FACE = { x0: 250, y0: 250, x1: 770, y1: 600 };
const BODY = { x0: 300, y0: 70, x1: 770, y1: 960 };
const eyes = [PATCH.eyeL, PATCH.eyeR];
const mouth = [PATCH.mouth];

console.log('位置合わせ:');
const al = {};
for (const [k, skip, region] of [['half', mouth, FACE], ['open', mouth, FACE], ['blink', eyes, FACE]]) {
  al[k] = src[k] ? await align(base, chroma(src[k]), k, region, skip) : null;
  if (!al[k]) console.log(`  ${k}: 絵がないので、土台で代用する`);
}
// 一服: 顔と左手のまわりは絵が変わるので見ない
const IPPUKU_SKIP = [{ cx: 420, cy: 520, rx: 260, ry: 260 }];
al.ippuku = src.ippuku ? await align(base, chroma(src.ippuku), 'ippuku', BODY, IPPUKU_SKIP) : null;

const eyeFrames = { open: base, blink: al.blink ? paste(base, al.blink, eyes) : base };
const mouths = [null, al.half, al.open];
const made = [];
for (const [ename, e] of Object.entries(eyeFrames)) {
  for (let m = 0; m < 3; m++) {
    const px = mouths[m] ? paste(e, mouths[m], mouth) : e;
    const name = `${ename}-${m}.png`;
    await save(px, name);
    made.push({ name, px });
  }
}
if (al.ippuku) { await save(al.ippuku, 'ippuku.png'); made.push({ name: 'ippuku.png', px: al.ippuku }); }

// 表情: ふつうの土台に合わせてから、顔ぜんぶを貼る。衣装なら、ふつうの土台と同じところ（顔の毛）にだけ貼る
const mainBase = OUTFIT ? chroma(await load('01-base.png', MAIN_ART)) : base;
const mask = OUTFIT ? await sameMask(base, mainBase) : null;
const BODY_ALL = { x0: 200, y0: 70, x1: 790, y1: 960 };
const faces = {};
console.log('表情:');
for (const ex of EXPRESSIONS) {
  const n = [];
  for (const file of [ex.closed, ex.open]) {
    if (!file) break;
    const px = await load(file, MAIN_ART);
    if (!px) break;
    const a = await align(mainBase, chroma(px), `${ex.id}/${file}`, BODY_ALL, [FACE_PATCH]);
    const out = paste(base, a, [FACE_PATCH], mask);
    const name = `face-${ex.id}-${n.length}.png`;
    await save(out, name);
    made.push({ name, px: out });
    n.push(name);
  }
  if (n.length) faces[ex.id] = n.length;
  else console.log(`  ${ex.id}: 絵がないので、とばす`);
}
if (mask) {
  // 確認用: 表情を貼れる場所（白）。フードや帽子が黒になっていればよい
  const g = Buffer.alloc(S * S);
  for (let j = 0; j < S * S; j++) g[j] = Math.round(mask[j] * 255);
  await sharp(g, { raw: { width: S, height: S, channels: 1 } }).png().toFile(path.join(ART, 'check-face-mask.png'));
}

META.ippukuCig = IPPUKU_CIG;
Object.assign(META, OUTFIT_META[OUTFIT] || {});
META.hasIppuku = !!al.ippuku;
META.faces = faces; // 表情の名前 → コマの数（1 = 口を閉じた顔だけ、2 = しゃべる顔もある）
META.bbox = { x0: bb.x0, y0: bb.y0, x1: bb.x1, y1: bb.y1 };
fs.writeFileSync(path.join(OUT, 'meta.json'), JSON.stringify(META, null, 2) + '\n');

// 確認用の一覧（暗い色とマゼンタの上に並べる。ふちの緑や、貼りあとが見えないか目で確かめる）
const T = 512;
const cols = 4, rows = Math.ceil(made.length / cols);
const tiles = [];
for (let i = 0; i < made.length; i++) {
  const bg = i % 2 ? { r: 200, g: 40, b: 160, alpha: 1 } : { r: 34, g: 30, b: 44, alpha: 1 };
  const tile = await raw(made[i].px).resize(T, T).flatten({ background: bg }).png().toBuffer();
  tiles.push({ input: tile, left: (i % cols) * T, top: Math.floor(i / cols) * T });
}
const sheet = path.join(ART, 'check-sheet.png');
await sharp({ create: { width: cols * T, height: rows * T, channels: 3, background: '#000' } }).composite(tiles).png().toFile(sheet);
console.log(`できた: ${made.map((m) => m.name).join(' ')}`);
console.log(`確認用: ${sheet}`);
