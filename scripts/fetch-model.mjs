/**
 * 顔を読みとるモデル（Google の MediaPipe Face Landmarker、約 3.7MB）を、なければ1回だけ取ってくる。
 * npm start の前に勝手に走る。取れなくても止めない（カメラが使えないだけで、ほかは動く）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = 'https://storage.googleapis.com/mediapipe-models';
const MODELS = {
  'face_landmarker.task': `${BASE}/face_landmarker/face_landmarker/float16/1/face_landmarker.task`,
};
const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'vendor');

for (const [name, src] of Object.entries(MODELS)) {
  const out = path.join(DIR, name);
  if (fs.existsSync(out)) continue;
  try {
    const res = await fetch(src);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(out, buf);
    console.log(`読みとりのモデルを取ってきた: ${name}（${(buf.length / 1e6).toFixed(1)}MB）`);
  } catch (e) {
    console.warn(`読みとりのモデルを取れなかった: ${name}（${e.message}）。カメラは使えないが、ほかは動く`);
  }
}
