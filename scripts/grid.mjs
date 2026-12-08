// 顔のまわりを拡大して、目盛りつきで保存する（位置を測る用）
import sharp from 'sharp';
const [, , src, out, x0, y0, w, h, zoom = '2', step = '20'] = process.argv;
const X = +x0, Y = +y0, W = +w, H = +h, Z = +zoom, ST = +step;
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W * Z}" height="${H * Z}">`;
for (let x = Math.ceil(X / ST) * ST; x < X + W; x += ST) {
  const major = x % 100 === 0;
  svg += `<line x1="${(x - X) * Z}" y1="0" x2="${(x - X) * Z}" y2="${H * Z}" stroke="${major ? '#f0f' : '#00f'}" stroke-width="${major ? 1.5 : 0.5}" opacity="0.7"/>`;
  svg += `<text x="${(x - X) * Z + 2}" y="12" font-size="11" fill="#000" stroke="#fff" stroke-width="0.4">${x}</text>`;
}
for (let y = Math.ceil(Y / ST) * ST; y < Y + H; y += ST) {
  const major = y % 100 === 0;
  svg += `<line x1="0" y1="${(y - Y) * Z}" x2="${W * Z}" y2="${(y - Y) * Z}" stroke="${major ? '#f0f' : '#00f'}" stroke-width="${major ? 1.5 : 0.5}" opacity="0.7"/>`;
  svg += `<text x="2" y="${(y - Y) * Z - 2}" font-size="11" fill="#000" stroke="#fff" stroke-width="0.4">${y}</text>`;
}
svg += '</svg>';
await sharp(src).flatten({ background: process.env.BG || '#c828a0' }).extract({ left: X, top: Y, width: W, height: H }).resize(W * Z, H * Z, { kernel: 'nearest' })
  .composite([{ input: Buffer.from(svg) }]).png().toFile(out);
console.log(out);
