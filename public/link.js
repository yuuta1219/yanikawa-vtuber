/**
 * 設定の画面（マイクとカメラを使うほう）から、配信用の画面（/view）へ、やにかわの動きを送る道。
 * サーバー（server.mjs）が、このパソコンの中だけで中つぎする。
 * 送るのは「口の形・目・頭の向き」といった数だけ。音も、カメラの映像も送らない。
 *
 * role: 'control'（送るほう）か 'view'（受けるほう）。切れたら、1秒おきにつなぎなおす。
 * 返すもの: { send(obj), ok }
 */
export function connect(role, onMessage) {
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
