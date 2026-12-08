/**
 * Web カメラの映像から、顔の動き（かたむき・向き・位置）を読みとる（MediaPipe Face Landmarker）。
 *
 * カメラの映像は、画面のどこにも出さない: 映像を受ける video はページに置かず、読みとりに渡すだけ。
 * 映像はこのブラウザの中だけで処理する。どこにも送らない（ライブラリもモデルも、このパソコンから読みこむ）。
 */

let landmarker = null;
async function getLandmarker() {
  if (landmarker) return landmarker;
  const { FaceLandmarker, FilesetResolver } = await import('./vendor/mediapipe/vision_bundle.mjs');
  const files = await FilesetResolver.forVisionTasks('./vendor/mediapipe/wasm');
  const make = (delegate) => FaceLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: './vendor/face_landmarker.task', delegate },
    runningMode: 'VIDEO', numFaces: 1,
  });
  try { landmarker = await make('GPU'); } catch { landmarker = await make('CPU'); }
  return landmarker;
}

// 顔の点の番号（MediaPipe の顔の網目）
const EYE_A = 33, EYE_B = 263; // 左右の目じり
const CHEEK_A = 234, CHEEK_B = 454; // 顔の左右のはし（耳の前）
const NOSE = 1, TOP = 10, CHIN = 152; // 鼻の先・おでこの上・あご

/**
 * 1コマぶんの結果を、使いやすい数にする。顔がなければ null。
 * どれも「カメラの映像のなかで」の値（鏡うつしにする前）:
 *   roll   顔のかたむき（度。映像の上で時計回りが +）
 *   yaw    鼻の先が、顔のまんなかから左右にどれだけずれているか（顔の幅を 1 として。映像の右が +）
 *   pitch  同じく上下に（顔の高さを 1 として。下が +）
 *   x, y   顔のまんなかの位置（映像の幅・高さを 1 として）
 *   w      顔の幅（映像の高さを 1 として。カメラに近いほど大きい）
 */
function read(res, vw, vh) {
  const lm = res.faceLandmarks?.[0];
  if (!lm) return null;
  const px = (i) => ({ x: lm[i].x * vw, y: lm[i].y * vh });
  let a = px(EYE_A), b = px(EYE_B);
  if (a.x > b.x) [a, b] = [b, a]; // 映像の左にあるほうを a に
  const el = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const u = { x: (b.x - a.x) / el, y: (b.y - a.y) / el }; // 顔の「横」の向き
  const v = { x: -u.y, y: u.x }; // 顔の「下」の向き
  const c1 = px(CHEEK_A), c2 = px(CHEEK_B), nose = px(NOSE), top = px(TOP), chin = px(CHIN);
  const mid = { x: (c1.x + c2.x) / 2, y: (c1.y + c2.y) / 2 };
  const midV = { x: (top.x + chin.x) / 2, y: (top.y + chin.y) / 2 };
  const faceW = Math.hypot(c2.x - c1.x, c2.y - c1.y) || 1;
  const faceH = Math.hypot(chin.x - top.x, chin.y - top.y) || 1;
  return {
    roll: (Math.atan2(u.y, u.x) * 180) / Math.PI,
    yaw: ((nose.x - mid.x) * u.x + (nose.y - mid.y) * u.y) / faceW,
    pitch: ((nose.x - midV.x) * v.x + (nose.y - midV.y) * v.y) / faceH,
    x: mid.x / vw, y: midV.y / vh, w: faceW / vh,
  };
}

/**
 * カメラを開いて、読みとりをはじめる。
 * 返すもの: { label, deviceId, poll(), stop() }。
 * poll() を毎コマ呼ぶ。新しい映像のコマが来ていたら読みとって、結果（顔がなければ null）を返す。来ていなければ undefined。
 */
export async function startCamera(deviceId) {
  const lmk = await getLandmarker();
  const want = (id) => ({ video: { deviceId: id ? { exact: id } : undefined, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } }, audio: false });
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia(want(deviceId)); }
  catch (e) { if (deviceId && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError')) stream = await navigator.mediaDevices.getUserMedia(want('')); else throw e; }
  // この video は、ページに置かない。だから、カメラの映像が画面に出ることはない（読みとりに使うだけ）
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true; video.srcObject = stream;
  await video.play();
  const track = stream.getVideoTracks()[0];
  let lastTime = -1, stopped = false;
  return {
    label: track.label || 'カメラ',
    deviceId: track.getSettings().deviceId || '',
    poll() {
      if (stopped || video.readyState < 2 || video.currentTime === lastTime) return undefined;
      lastTime = video.currentTime;
      return read(lmk.detectForVideo(video, performance.now()), video.videoWidth, video.videoHeight);
    },
    stop() { stopped = true; stream.getTracks().forEach((t) => t.stop()); video.srcObject = null; },
  };
}
