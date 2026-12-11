/**
 * 設定の画面（マイクとカメラを使うほう）から、配信用の画面（/view）へ、やにかわの動きを送る道。
 * 送るのは「口の形・目・頭の向き」といった数だけ。音も、カメラの映像も送らない。
 *
 * - このパソコンで動かすとき（localhost）: サーバー（server.mjs）が WebSocket で中つぎする。OBS のブラウザソースにも届く
 * - Vercel など、ネットに置いたとき: 中つぎのサーバーがないので、同じブラウザの別のタブ・ウィンドウにだけ届く（BroadcastChannel）
 *
 * role: 'control'（送るほう）か 'view'（受けるほう）。切れたら、1秒おきにつなぎなおす。
 * 返すもの: { send(obj), ok }
 */
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);

export function connect(role, onMessage) {
  return LOCAL ? viaServer(role, onMessage) : viaChannel(role, onMessage);
}

function viaServer(role, onMessage) {
  let ws = null;
  const open = () => {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?role=${role}`);
    ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } onMessage(m); };
    ws.onclose = () => { ws = null; setTimeout(open, 1000); };
    ws.onerror = () => ws?.close();
  };
  open();
  return {
    /** つながっていれば送る。相手がつまっているときは、そのコマを捨てる（古い動きをためない） */
    send(obj) { if (ws && ws.readyState === 1 && ws.bufferedAmount < 16384) ws.send(JSON.stringify(obj)); },
    get ok() { return !!ws && ws.readyState === 1; },
  };
}

/** 同じブラウザの中だけでつなぐ。配信用の画面は 1 秒おきに「いるよ」と知らせ、設定の画面はその数を出す */
function viaChannel(role, onMessage) {
  const bc = new BroadcastChannel('yanikawa-link');
  const id = Math.random().toString(36).slice(2);
  const seen = new Map(); // 配信用の画面の id → 最後に「いるよ」が届いた時刻
  bc.onmessage = (e) => {
    const d = e.data;
    if (role === 'view' && d?.state) onMessage(d.state);
    else if (role === 'control' && d?.hello) seen.set(d.hello, Date.now());
  };
  setInterval(() => {
    if (role === 'view') { bc.postMessage({ hello: id }); return; }
    const now = Date.now();
    for (const [k, t] of seen) if (now - t > 3000) seen.delete(k);
    onMessage({ views: seen.size });
  }, 1000);
  return {
    send(obj) { if (role === 'control') bc.postMessage({ state: obj }); },
    get ok() { return true; },
  };
}
