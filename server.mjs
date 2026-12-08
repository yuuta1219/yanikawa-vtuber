/**
 * やにかわ VTuber のサーバー。
 *   npm start   →   http://localhost:5188        設定の画面（マイクとカメラを使う）
 *                   http://localhost:5188/view   配信用の画面（やにかわだけ。OBS の「ブラウザ」ソースに入れる）
 * やること:
 *  - public/ を配る（マイクは http://localhost でないとブラウザが許可を覚えてくれない）
 *  - 設定の画面から届いた「やにかわの動き」を、配信用の画面へそのまま渡す（WebSocket の /ws）
 * このパソコンの中からしか開けない（127.0.0.1 だけで待つ）。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const PORT = Number(process.env.PORT || 5188);
// 顔を読みとるライブラリ（MediaPipe）は、node_modules から直接配る（30MB あるので public/ にコピーしない）
const MEDIAPIPE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'node_modules', '@mediapipe', 'tasks-vision');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/view') p = '/index.html'; // 配信用の画面も同じページ（app.js がアドレスを見て切りかえる）
  if (p.endsWith('/')) p += 'index.html';
  const VP = '/vendor/mediapipe/';
  const base = p.startsWith(VP) ? MEDIAPIPE : ROOT;
  const file = path.join(base, p.startsWith(VP) ? p.slice(VP.length) : p);
  if (!file.startsWith(base + path.sep)) { res.writeHead(403).end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('ない: ' + p); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' }).end(data);
  });
});

// ---- 動きの中つぎ（WebSocket）----
// 設定の画面（role=control）が送った文字を、配信用の画面（role=view）ぜんぶへ渡すだけ。中身は見ない。
// 設定の画面を2つ開いてしまったときは、あとから開いたほうだけを使う（まざると、やにかわがガタガタする）。
// ここから開いたページだけを受けつける（ほかのサイトのページが、勝手につないで動かしたり、のぞいたりできないように）。
const ORIGINS = new Set([`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`]);
const MAX_MESSAGE = 4096; // 1回に送れる長さ（動きは 200 バイトもない）
const clients = new Set(); // { sock, role }

/** サーバーから送る 1 通（マスクなし） */
function packet(op, payload) {
  const n = payload.length;
  const head = n < 126 ? Buffer.from([0x80 | op, n]) : Buffer.from([0x80 | op, 126, n >> 8, n & 255]);
  return Buffer.concat([head, payload]);
}
const sendTo = (c, buf) => { if (!c.sock.destroyed && c.sock.writableLength < 65536) c.sock.write(buf); }; // つまっている相手には送らない（古い動きをためない）

/** いちばんあとにつないだ設定の画面（Set は、入れた順に並ぶ） */
function lastControl() {
  let last = null;
  for (const c of clients) if (c.role === 'control') last = c;
  return last;
}

/** 設定の画面へ、配信用の画面がいくつ つながっているかを知らせる */
function tellCount() {
  let views = 0;
  for (const c of clients) if (c.role === 'view') views++;
  const buf = packet(1, Buffer.from(JSON.stringify({ views })));
  for (const c of clients) if (c.role === 'control') sendTo(c, buf);
}

server.on('upgrade', (req, sock) => {
  const url = new URL(req.url, 'http://x');
  const key = req.headers['sec-websocket-key'];
  if (url.pathname !== '/ws' || !key || !ORIGINS.has(req.headers.origin)) { sock.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  sock.setNoDelay(true);
  const c = { sock, role: url.searchParams.get('role') === 'control' ? 'control' : 'view' };
  clients.add(c);
  tellCount();

  let buf = Buffer.alloc(0);
  sock.on('data', (d) => {
    buf = buf.length ? Buffer.concat([buf, d]) : d;
    for (;;) { // たまっているぶんを、1 通ずつ取りだす
      if (buf.length < 2) return;
      const op = buf[0] & 0x0f;
      let len = buf[1] & 0x7f, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      // ブラウザからの文字は、かならずマスクつき。長すぎるもの・マスクなしは、おかしいので切る
      if (!(buf[1] & 0x80) || len > MAX_MESSAGE) { sock.destroy(); return; }
      if (buf.length < off + 4 + len) return;
      const mask = buf.subarray(off, off + 4);
      const payload = Buffer.from(buf.subarray(off + 4, off + 4 + len));
      for (let i = 0; i < len; i++) payload[i] ^= mask[i & 3];
      buf = buf.subarray(off + 4 + len);
      if (op === 8) { sock.end(packet(8, payload.subarray(0, 2))); return; } // 閉じる
      if (op === 9) sendTo(c, packet(10, payload)); // ping には pong を返す
      else if (op === 1 && c === lastControl()) {
        const out = packet(1, payload);
        for (const v of clients) if (v.role === 'view') sendTo(v, out);
      }
    }
  });
  const bye = () => { if (clients.delete(c)) tellCount(); };
  sock.on('close', bye);
  sock.on('error', bye);
});

server.listen(PORT, '127.0.0.1', () => console.log(`やにかわ VTuber: http://localhost:${PORT}\n配信用の画面:   http://localhost:${PORT}/view`));
