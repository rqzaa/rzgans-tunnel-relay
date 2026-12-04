// render-relay/server.js — WebSocket -> TCP relay (PLAN C, Render free tier)
// Dipakai karena: Worker Cloudflare menolak TCP ke IP Cloudflare sendiri,
// Deno Deploy sudah tutup pendaftaran baru.
// Deploy: Render.com -> New Web Service -> repo ini -> Build: npm install,
// Start: node server.js. URL publik: https://<nama>.onrender.com
// ws-proxy.js di VM tinggal ganti RELAY_URL ke wss://<nama>.onrender.com/relay.
// Hanya host edge tunnel yang diizinkan (bukan open relay).
// Free tier Render: instance tidur setelah 15 mnt tanpa aktivitas —
// selama 6 tunnel memegang koneksi WebSocket, service tetap bangun.
const http = require('http');
const net = require('net');
const { WebSocketServer } = require('ws');

const ALLOWED = new Set([
  'h2.cftunnel.com',
  'region1.v2.argotunnel.com',
  'region2.v2.argotunnel.com',
]);

const PORT = process.env.PORT || 10000;

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const host = url.searchParams.get('host') || '';
  const port = Number(url.searchParams.get('port') || '443');

  // GET /test?host=...&port=... — cek apakah TCP ke host itu bisa.
  if (url.pathname === '/test') {
    if (!ALLOWED.has(host)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'host not allowed' }));
      return;
    }
    const sock = net.connect(port, host);
    const timer = setTimeout(() => { sock.destroy(); }, 15000);
    sock.once('connect', () => {
      clearTimeout(timer);
      sock.destroy();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, host, port }));
    });
    sock.once('error', (e) => {
      clearTimeout(timer);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, host, port, error: String((e && e.message) || e) }));
    });
    return;
  }

  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('render-tunnel-relay: pakai /relay?host=...&port=... via WebSocket, atau /test?host=...&port=...');
});

const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const host = url.searchParams.get('host') || '';
  const port = Number(url.searchParams.get('port') || '443');
  if (url.pathname !== '/relay' || !ALLOWED.has(host)) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    const tcp = net.connect(port, host);
    tcp.once('connect', () => {
      tcp.on('data', (chunk) => {
        if (ws.readyState === ws.OPEN) ws.send(chunk);
      });
      tcp.on('close', () => { try { ws.close(); } catch {} });
      tcp.on('error', () => { try { ws.close(); } catch {} });
      ws.on('message', (data) => {
        tcp.write(Buffer.isBuffer(data) ? data : Buffer.from(data));
      });
      ws.on('close', () => tcp.destroy());
      ws.on('error', () => tcp.destroy());
    });
    tcp.once('error', () => { try { ws.close(1011, 'connect failed'); } catch {} });
  });
});

server.listen(PORT, () => {
  console.log(`render-tunnel-relay listening on ${PORT}`);
});
