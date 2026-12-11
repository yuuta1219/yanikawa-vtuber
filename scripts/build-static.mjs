/**
 * Vercel に出すための、静的なファイルだけのフォルダ（dist/）をつくる。
 *   node scripts/build-static.mjs
 *   cd dist && vercel deploy --prod
 * - public/ をまるごとコピー
 * - 顔を読みとるライブラリ（MediaPipe）を node_modules から vendor/mediapipe/ へコピー（ローカルでは server.mjs が直接配っている）
 * - /view を index.html へ回す設定（vercel.json）を置く
 * WebSocket の中つぎはないので、/view へは同じブラウザの中だけで届く（public/link.js）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'dist');
const MP = path.join(ROOT, 'node_modules', '@mediapipe', 'tasks-vision');

// 前回の dist/ は、Vercel とのひもづけ（.vercel/）だけ残して作りなおす
for (const f of fs.existsSync(OUT) ? fs.readdirSync(OUT) : []) if (f !== '.vercel') fs.rmSync(path.join(OUT, f), { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

fs.cpSync(path.join(ROOT, 'public'), OUT, { recursive: true, filter: (s) => !s.endsWith('.DS_Store') });
if (!fs.existsSync(path.join(OUT, 'vendor', 'face_landmarker.task'))) throw new Error('public/vendor/face_landmarker.task がない。先に npm start を1回して取ってくる');
fs.mkdirSync(path.join(OUT, 'vendor', 'mediapipe'), { recursive: true });
fs.cpSync(path.join(MP, 'vision_bundle.mjs'), path.join(OUT, 'vendor', 'mediapipe', 'vision_bundle.mjs'));
fs.cpSync(path.join(MP, 'wasm'), path.join(OUT, 'vendor', 'mediapipe', 'wasm'), { recursive: true });

fs.writeFileSync(path.join(OUT, 'vercel.json'), JSON.stringify({
  rewrites: [{ source: '/view', destination: '/index.html' }],
  headers: [{ source: '/(.*)', headers: [{ key: 'Permissions-Policy', value: 'camera=(self), microphone=(self)' }] }],
}, null, 2));

console.log('dist/ をつくった');
