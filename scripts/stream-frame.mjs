/**
 * 朝活配信「あさかわ！」の配信枠（1920×1080 の透明 PNG）を作る。
 *   node scripts/stream-frame.mjs [ロゴのファイル]
 * 右上にチャット欄、下に X（Twitter）の ID とハッシュタグの欄、左下にロゴ、左上に「MORNING LIVE」の札。
 * 欄のなかは空けておく（OBS の「テキスト」「ブラウザ（チャット）」ソースを重ねる）。
 * 見た目は3とおり（THEMES）。どれも、ロゴの4色（黄・オレンジ・ピンク・空色）を細い線と点にだけ使う。
 */
import sharp from 'sharp';

const OUT = 'stream';
const W = 1920, H = 1080;
const LOGO = process.argv[2] || `${OUT}/あさかわロゴ-13-ポップ-アニメ塗り.png`;
// フッターに入れる文字
const X_ID = '@yanikawa_runteq';
const HASHTAG = '#あさからやにかわ';
const ACCENT = ['#ffd84d', '#ff9f43', '#ff7fa8', '#7cc4f2'];
const EN = 'Avenir Next', JA = 'Hiragino Sans';

// 欄の位置（OBS で重ねる場所）
const BOX = {
  chat: { x: 1476, y: 48, w: 412, h: 740 },   // チャットの札（内側にチャットを出す: 下の chatIn）
  chatIn: { x: 1500, y: 132, w: 364, h: 636 },
  foot: { x: 496, y: 978, w: 1392, h: 72 },
  id: { x: 690, y: 990, w: 470, h: 48 },     // X の ID を入れる所
  tag: { x: 1388, y: 990, w: 470, h: 48 },   // ハッシュタグを入れる所
  logo: { x: 16, w: 460 },
};

const THEMES = {
  // あたたかい朝のカフェ: すりガラスのようなクリーム色の札、こげ茶の文字
  cafe: { name: 'カフェ', fill: 'rgba(255,250,243,0.80)', edge: 'rgba(255,255,255,0.95)', edgeW: 2.5, ink: '#5b4636', sub: '#a08672', shadow: 'rgba(110,62,30,0.22)', chip: '#5b4636', chipInk: '#fff8ef', gradEdge: false },
  // 夜明けのガラス: 少し暗いすけた札、白い文字
  glass: { name: 'ガラス', fill: 'rgba(38,28,44,0.46)', edge: 'rgba(255,255,255,0.55)', edgeW: 1.5, ink: '#ffffff', sub: 'rgba(255,255,255,0.72)', shadow: 'rgba(20,10,30,0.30)', chip: 'rgba(255,255,255,0.92)', chipInk: '#3a2a3e', gradEdge: false, shine: true },
  // パステルのふち: 白いすけた札に、4色のグラデーションのふち
  pastel: { name: 'パステル', fill: 'rgba(255,255,255,0.68)', edge: 'url(#grad)', edgeW: 5, ink: '#5b4636', sub: '#a08672', shadow: 'rgba(120,70,90,0.20)', chip: 'url(#grad)', chipInk: '#ffffff', gradEdge: true },
};

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const text = (x, y, s, { size = 20, font = EN, weight = 600, fill, ls = 0, anchor = 'start', opacity = 1 } = {}) =>
  `<text x="${x}" y="${y}" font-family="${font}" font-size="${size}" font-weight="${weight}" fill="${fill}" letter-spacing="${ls}" text-anchor="${anchor}" opacity="${opacity}">${esc(s)}</text>`;
/** 札（角丸・影・ふち） */
const card = (t, x, y, w, h, r) => `
  <rect x="${x}" y="${y + 10}" width="${w}" height="${h}" rx="${r}" fill="${t.shadow}" filter="url(#soft)"/>
  <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${t.fill}"/>
  ${t.shine ? `<rect x="${x}" y="${y}" width="${w}" height="${Math.min(h, 140)}" rx="${r}" fill="url(#shine)"/>` : ''}
  <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="none" stroke="${t.edge}" stroke-width="${t.edgeW}"/>`;
const dots = (x, y, r = 5, gap = 16) => ACCENT.map((c, i) => `<circle cx="${x + i * gap}" cy="${y}" r="${r}" fill="${c}"/>`).join('');
/** 小さな朝日のしるし */
const sun = (cx, cy, r, color) => `<g stroke="${color}" stroke-width="2.6" stroke-linecap="round" fill="none">
  <path d="M${cx - r} ${cy} A${r} ${r} 0 0 1 ${cx + r} ${cy}"/><line x1="${cx - r - 8}" y1="${cy}" x2="${cx + r + 8}" y2="${cy}"/>
  ${[-60, -30, 0, 30, 60].map((a) => { const s = Math.sin((a * Math.PI) / 180), c = Math.cos((a * Math.PI) / 180); return `<line x1="${cx + s * (r + 5)}" y1="${cy - c * (r + 5)}" x2="${cx + s * (r + 10)}" y2="${cy - c * (r + 10)}"/>`; }).join('')}</g>`;
/** まるい札の中の X のしるし（2本の線） */
const xMark = (cx, cy, t) => `<circle cx="${cx}" cy="${cy}" r="22" fill="${t.chip}"/>
  <g stroke="${t.chipInk}" stroke-width="3.4" stroke-linecap="round"><line x1="${cx - 8}" y1="${cy - 9}" x2="${cx + 8}" y2="${cy + 9}"/><line x1="${cx + 8}" y1="${cy - 9}" x2="${cx - 8}" y2="${cy + 9}"/></g>`;
const hashMark = (cx, cy, t) => `<circle cx="${cx}" cy="${cy}" r="22" fill="${t.chip}"/>
  <g stroke="${t.chipInk}" stroke-width="3" stroke-linecap="round"><line x1="${cx - 4}" y1="${cy - 10}" x2="${cx - 7}" y2="${cy + 10}"/><line x1="${cx + 6}" y1="${cy - 10}" x2="${cx + 3}" y2="${cy + 10}"/>
  <line x1="${cx - 10}" y1="${cy - 4}" x2="${cx + 10}" y2="${cy - 4}"/><line x1="${cx - 11}" y1="${cy + 4}" x2="${cx + 9}" y2="${cy + 4}"/></g>`;

function frameSvg(t, sample) {
  const { chat, foot, id, tag } = BOX;
  const lineY = chat.y + 70;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
  <defs>
    <filter id="soft" filterUnits="userSpaceOnUse" x="-100" y="-100" width="2120" height="1280"><feGaussianBlur stdDeviation="14"/></filter>
    <linearGradient id="grad" x1="0" y1="0" x2="1" y2="0">${ACCENT.map((c, i) => `<stop offset="${i / 3}" stop-color="${c}"/>`).join('')}</linearGradient>
    <linearGradient id="shine" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.20"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
  </defs>

  <!-- 左上: MORNING LIVE の札 -->
  ${card(t, 40, 40, 318, 56, 28)}
  <circle cx="70" cy="68" r="7" fill="#ff6b6b"/>
  ${text(88, 76, 'MORNING LIVE', { size: 21, weight: 700, fill: t.ink, ls: 3.5 })}
  ${sun(328, 74, 9, ACCENT[1])}

  <!-- 右上: チャット -->
  ${card(t, chat.x, chat.y, chat.w, chat.h, 30)}
  ${text(chat.x + 30, chat.y + 47, 'CHAT', { size: 25, weight: 700, fill: t.ink, ls: 6 })}
  ${text(chat.x + 146, chat.y + 46, 'チャット', { size: 15, font: JA, weight: 300, fill: t.sub, ls: 2 })}
  ${dots(chat.x + chat.w - 78, chat.y + 38)}
  <rect x="${chat.x + 24}" y="${lineY}" width="${chat.w - 48}" height="3" rx="1.5" fill="url(#grad)"/>

  <!-- 下: X の ID とハッシュタグ -->
  ${card(t, foot.x, foot.y, foot.w, foot.h, 36)}
  ${xMark(foot.x + 40, foot.y + 36, t)}
  ${text(foot.x + 74, foot.y + 31, 'FOLLOW', { size: 12, weight: 700, fill: t.sub, ls: 3 })}
  ${text(foot.x + 74, foot.y + 50, 'フォロー', { size: 12, font: JA, weight: 300, fill: t.sub, ls: 1 })}
  <line x1="${foot.x + 166}" y1="${foot.y + 20}" x2="${foot.x + 166}" y2="${foot.y + 52}" stroke="${t.sub}" stroke-opacity=".45" stroke-width="1.5"/>
  <line x1="${foot.x + foot.w / 2 + 16}" y1="${foot.y + 14}" x2="${foot.x + foot.w / 2 + 16}" y2="${foot.y + 58}" stroke="${t.sub}" stroke-opacity=".35" stroke-width="1.5"/>
  ${hashMark(foot.x + foot.w / 2 + 56, foot.y + 36, t)}
  ${text(foot.x + foot.w / 2 + 90, foot.y + 31, 'HASHTAG', { size: 12, weight: 700, fill: t.sub, ls: 3 })}
  ${text(foot.x + foot.w / 2 + 90, foot.y + 50, 'ハッシュタグ', { size: 12, font: JA, weight: 300, fill: t.sub, ls: 1 })}
  <line x1="${foot.x + foot.w / 2 + 182}" y1="${foot.y + 20}" x2="${foot.x + foot.w / 2 + 182}" y2="${foot.y + 52}" stroke="${t.sub}" stroke-opacity=".45" stroke-width="1.5"/>
  ${text(id.x, id.y + 34, X_ID, { size: 28, weight: 600, fill: t.ink, ls: 0.5 })}
  ${text(tag.x, tag.y + 34, HASHTAG, { size: 27, font: JA, weight: 600, fill: t.ink, ls: 1 })}
</svg>`;
}

const logo = await sharp(LOGO).resize({ width: BOX.logo.w }).toBuffer();
const logoH = (await sharp(logo).metadata()).height;
const logoAt = { input: logo, left: BOX.logo.x, top: H - logoH - 6 };
const blank = { create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } };

for (const [key, t] of Object.entries(THEMES)) {
  await sharp(blank).composite([{ input: Buffer.from(frameSvg(t, false)) }, logoAt]).png().toFile(`${OUT}/配信枠-${t.name}-1920x1080.png`);
  console.log(key, 'ok');
}
console.log(JSON.stringify(BOX));

// ---- パーツに分ける（OBS で1つずつ動かせるように）。影が切れないよう、まわりに余白をつけて切りだす ----
// node scripts/stream-frame.mjs [ロゴ] [見た目: cafe / glass / pastel]（見た目の省略は glass）
const PART_THEME = THEMES[process.argv[3] || 'glass'];
const M = 44; // 影のぶんの余白
const PARTS = [
  { file: '1-左上-MORNING-LIVE', x: 40, y: 40, w: 318, h: 56 },
  { file: '2-右上-チャット', ...BOX.chat },
  { file: '3-下-フッター', ...BOX.foot },
];
const dir = `${OUT}/配信枠-${PART_THEME.name}-パーツ`;
await import('node:fs').then((fs) => fs.mkdirSync(dir, { recursive: true }));
const full = await sharp(Buffer.from(frameSvg(PART_THEME, false))).png().toBuffer();
const placed = [];
for (const p of PARTS) {
  const left = Math.max(0, p.x - M), top = Math.max(0, p.y - M);
  const right = Math.min(W, p.x + p.w + M), bottom = Math.min(H, p.y + p.h + M + 10);
  await sharp(full).extract({ left, top, width: right - left, height: bottom - top }).png().toFile(`${dir}/${p.file}.png`);
  placed.push(`${p.file}: x ${left}, y ${top}（${right - left}×${bottom - top}）`);
}
await sharp(logo).png().toFile(`${dir}/4-左下-ロゴ.png`);
placed.push(`4-左下-ロゴ: x ${logoAt.left}, y ${logoAt.top}（${BOX.logo.w}×${logoH}）`);
console.log(dir); console.log(placed.join('\n'));
