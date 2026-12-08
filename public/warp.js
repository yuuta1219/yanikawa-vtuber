/**
 * 絵をゆがめて、頭と耳だけが動いたように見せる（WebGL）。体は1ピクセルも動かさない。
 *
 * 絵を細かい網目に分けて、点ごとに動かす量を変える:
 *  - 首をふる・うなずく: 頭のまんなかほど大きく、ふちに近いほど小さくずらす。
 *    玉に描いた顔を回したときと同じ見え方になる（目・口はよく動き、りんかくは動かない）
 *  - 首をかしげる: 頭のまんなかを軸に回す。目と耳はそのまま回り、あごに近づくほど回さない。あごから下（手・体・足）は動かない
 *  - 耳: つけ根からしならせる（ぴこぴこ）。耳ごとに別々に動かす。頭の上のふちより下は動かさない。
 *    耳を折る案（先をぱたんとたおす）は、やめた（2026-12-08）
 */

/** ずらす場所（絵の上の座標。だ円のまんなかで w 倍、ふちで 0）。頭と、左右の耳 */
export const BUMPS = [
  { cx: 506, cy: 432, rx: 270, ry: 205, w: 1 },
  { cx: 385, cy: 150, rx: 95, ry: 110, w: 0.22 },
  { cx: 633, cy: 150, rx: 95, ry: 110, w: 0.22 },
];
/** 頭（かしげるときの軸は、このまんなか） */
export const HEAD = BUMPS[0];

/**
 * かしげるときに回る高さ。ROLL_Y0 より上（目・耳）はそのまま回り、ROLL_Y1 より下（タバコを持つ手・体・足）はまったく動かない。
 * そのあいだ（ほほ・口・あご）は、下へ行くほど少しずつ回らなくなる。
 * 急に変えると絵が折り重なるので、間は広くとる（回せるのは ±18 度くらいまで）。
 */
export const ROLL_Y0 = 430, ROLL_Y1 = 584;

/** 耳がしなるときの軸（耳のつけ根。絵の上の座標）。0 = 絵の左の耳、1 = 絵の右の耳（ばんそうこうがあるほう） */
export const EAR_BASES = [{ x: 385, y: 240 }, { x: 635, y: 240 }];
/** 左右の耳の境目（耳と耳のすきまのまんなか） */
export const EAR_SPLIT_X = 508;
/** しなり: この高さ（頭の上のふち）より下は動かさず、上へ行くほど大きく回す。EAR_TIP_Y より上は、いっぱいまで回る */
export const EAR_BASE_Y = 240, EAR_TIP_Y = 100;

const smooth = (lo, hi, v) => { const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo))); return t * t * (3 - 2 * t); };

/** 絵の上の点 (x, y) が、首ふりでどれだけずれるか（0〜1） */
export function weightAt(x, y) {
  let w = 0;
  for (const b of BUMPS) {
    const u = (x - b.cx) / b.rx, v = (y - b.cy) / b.ry, d2 = u * u + v * v;
    if (d2 < 1) w += (1 - d2) * (1 - d2) * b.w;
  }
  return w;
}

/** 絵の上の点 (x, y) が、かしげるときにどれだけ回るか（0〜1）。高さだけで決まる */
export function rollWeightAt(x, y) {
  const t = Math.min(1, Math.max(0, (y - ROLL_Y0) / (ROLL_Y1 - ROLL_Y0)));
  return 1 - (t + smooth(0, 1, t)) / 2; // まっすぐ下がる線と、なめらかな線の、まんなか
}

/** 絵の上の点が、ゆがめたあとどこへ行くか（煙の出どころを合わせるのに使う。耳の動きは入れない）。roll はラジアン、時計回りが + */
export function warpPoint(x, y, dx, dy, roll) {
  const w = weightAt(x, y);
  const px = x + dx * w - HEAD.cx, py = y + dy * w - HEAD.cy;
  const a = roll * rollWeightAt(x, y), c = Math.cos(a), s = Math.sin(a);
  return { x: HEAD.cx + px * c - py * s, y: HEAD.cy + px * s + py * c };
}

// 網目の点ごとの計算。耳（しならせる）→ 首ふり・かしげ（上の warpPoint と同じ）の順
const VS = `
attribute vec2 aPos;    // 絵の上の位置（0〜1）
attribute vec2 aW;      // x: 首ふりでずれる割合、y: かしげるときに回る割合
attribute vec2 aEar;    // x: どちらの耳か（0 = 左、1 = 右）、y: しなる割合
uniform vec2 uShift;    // ずらす量（0〜1 の単位）
uniform float uRoll;    // 回す角度（ラジアン）
uniform vec2 uCenter;   // 回す軸（0〜1 の単位）
uniform vec2 uEarSway;  // 耳がしなる角度（左、右。ラジアン）
uniform vec2 uBaseL, uBaseR; // 耳の軸（0〜1 の単位）
varying vec2 vUv;
vec2 turn(vec2 p, vec2 o, float a) { vec2 d = p - o; float c = cos(a), s = sin(a); return o + vec2(d.x * c - d.y * s, d.x * s + d.y * c); }
void main() {
  vUv = aPos;
  vec2 p = turn(aPos, mix(uBaseL, uBaseR, aEar.x), mix(uEarSway.x, uEarSway.y, aEar.x) * aEar.y);
  p = turn(p + uShift * aW.x, uCenter, uRoll * aW.y);
  gl_Position = vec4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0);
}`;
const FS = `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uTex;
void main() { gl_FragColor = texture2D(uTex, vUv); }`;

/**
 * size × size の絵をゆがめる道具を作る。WebGL が使えなければ null。
 * 返すもの: { canvas, ok, draw(img, dx, dy, roll, earL, earR) }。draw のあと canvas を絵として使う。
 * dx, dy は絵のピクセル単位、roll はラジアン（時計回りが +）。
 * earL, earR は、絵の左・右の耳がしなる角度（ラジアン、時計回りが +）。なければ動かさない。
 */
export function createWarp(size, N = 128) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false });
  if (!gl) return null;

  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const prog = gl.createProgram();
  try {
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  } catch (e) { console.warn('ゆがみの準備に失敗', e); return null; }
  gl.useProgram(prog);

  // 網目（(N+1)×(N+1) の点、N×N×2 の三角）
  const STRIDE = 6;
  const verts = new Float32Array((N + 1) * (N + 1) * STRIDE);
  for (let y = 0, i = 0; y <= N; y++) for (let x = 0; x <= N; x++) {
    const px = (x / N) * size, py = (y / N) * size;
    verts[i++] = x / N; verts[i++] = y / N;
    verts[i++] = weightAt(px, py); verts[i++] = rollWeightAt(px, py);
    verts[i++] = px < EAR_SPLIT_X ? 0 : 1;
    verts[i++] = 1 - smooth(EAR_TIP_Y, EAR_BASE_Y, py); // 頭の上のふちで 0、耳の先で 1
  }
  const idx = new Uint16Array(N * N * 6);
  for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const a = y * (N + 1) + x, b = a + 1, c = a + N + 1, d = c + 1;
    idx[i++] = a; idx[i++] = c; idx[i++] = b; idx[i++] = b; idx[i++] = c; idx[i++] = d;
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, 'aPos'), aW = gl.getAttribLocation(prog, 'aW'), aEar = gl.getAttribLocation(prog, 'aEar');
  gl.enableVertexAttribArray(aPos); gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, STRIDE * 4, 0);
  gl.enableVertexAttribArray(aW); gl.vertexAttribPointer(aW, 2, gl.FLOAT, false, STRIDE * 4, 8);
  gl.enableVertexAttribArray(aEar); gl.vertexAttribPointer(aEar, 2, gl.FLOAT, false, STRIDE * 4, 16);
  const U = (name) => gl.getUniformLocation(prog, name);
  const uShift = U('uShift'), uRoll = U('uRoll'), uEarSway = U('uEarSway');
  gl.uniform2f(U('uCenter'), HEAD.cx / size, HEAD.cy / size);
  gl.uniform2f(U('uBaseL'), EAR_BASES[0].x / size, EAR_BASES[0].y / size);
  gl.uniform2f(U('uBaseR'), EAR_BASES[1].x / size, EAR_BASES[1].y / size);
  gl.viewport(0, 0, size, size);
  gl.disable(gl.BLEND);
  gl.clearColor(0, 0, 0, 0);

  const textures = new Map(); // 絵 → テクスチャ（最初に使うときに作る）
  function texture(img) {
    let t = textures.get(img);
    if (t) return t;
    t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    textures.set(img, t);
    return t;
  }

  let lost = false;
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; });

  return {
    canvas,
    get ok() { return !lost; },
    draw(img, dx, dy, roll, earL = 0, earR = 0) {
      gl.bindTexture(gl.TEXTURE_2D, texture(img));
      gl.uniform2f(uShift, dx / size, dy / size);
      gl.uniform1f(uRoll, roll);
      gl.uniform2f(uEarSway, earL, earR);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_SHORT, 0);
    },
  };
}
