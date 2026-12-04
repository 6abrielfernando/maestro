// Servidor de la Consola: el iPad o el iPhone se conectan por la wifi y mandan órdenes al ordenador.
// Seguridad: hay que emparejar cada aparato con un código de 6 cifras que se ve en el ordenador.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const UI = path.join(__dirname, '..', 'ui');
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml' };

function ips() {
  const l = [];
  for (const lista of Object.values(os.networkInterfaces())) for (const i of lista || []) if (i.family === 'IPv4' && !i.internal) l.push(i.address);
  return l;
}

/**
 * @param {object} o
 * @param {number} o.puerto
 * @param {() => string[]} o.tokens          aparatos emparejados
 * @param {(t: string, nombre: string) => void} o.nuevoToken
 * @param {(accion: string, datos: object, aparato: string) => Promise<object>} o.accion
 */
function crear(o) {
  let codigo = null, codigoHasta = 0, fallos = 0, bloqueoHasta = 0;
  const clientes = new Set();

  const json = (res, st, d) => { res.writeHead(st, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(d)); };
  const leer = (req) => new Promise((resolve) => {
    let b = ''; req.on('data', (c) => { b += c; if (b.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch { resolve({}); } });
  });
  const autorizado = (req, url) => {
    const t = req.headers['x-token'] || url.searchParams.get('t') || '';
    return t && o.tokens().some((x) => x.length === t.length && crypto.timingSafeEqual(Buffer.from(x), Buffer.from(t)));
  };

  const servidor = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    try {
      // Página y recursos (sin datos: se pueden ver antes de emparejar)
      if (p === '/' || p === '/index.html') return fichero(res, 'consola.html');
      if (/^\/(consola-[\w.-]+|qrcode\.js|icono-consola-\d+\.png)$/.test(p)) return fichero(res, p.slice(1));
      if (p === '/manifest.webmanifest') return fichero(res, 'consola.webmanifest');

      if (p === '/api/emparejar' && req.method === 'POST') {
        if (Date.now() < bloqueoHasta) return json(res, 429, { error: 'Demasiados intentos. Espera un minuto.' });
        const d = await leer(req);
        if (!codigo || Date.now() > codigoHasta || String(d.codigo || '') !== codigo) {
          if (++fallos >= 5) { bloqueoHasta = Date.now() + 60000; fallos = 0; }
          return json(res, 403, { error: 'Código incorrecto o caducado. Míralo en el ordenador: Respondo → Consola.' });
        }
        fallos = 0; codigo = null;
        const t = crypto.randomBytes(24).toString('hex');
        o.nuevoToken(t, String(d.nombre || 'Aparato').slice(0, 40));
        return json(res, 200, { token: t, equipo: os.hostname().replace(/\.local$/, '') });
      }

      if (!autorizado(req, url)) return json(res, 401, { error: 'Sin emparejar' });

      if (p === '/api/eventos') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        res.write('retry: 1500\n\n');
        clientes.add(res);
        const latido = setInterval(() => res.write(': latido\n\n'), 20000);
        req.on('close', () => { clearInterval(latido); clientes.delete(res); });
        o.alConectar?.();
        return;
      }
      if (p === '/api/accion' && req.method === 'POST') {
        const d = await leer(req);
        const r = await o.accion(String(d.accion || ''), d, req.headers['x-token']);
        return json(res, 200, r || { ok: true });
      }
      json(res, 404, { error: 'No existe' });
    } catch (e) {
      json(res, 500, { error: e.message || String(e) });
    }
  });

  // WebSocket mínimo para el trackpad (muchos mensajes pequeños por segundo)
  servidor.on('upgrade', (req, sock) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname !== '/api/ws' || !autorizado(req, url) || !req.headers['sec-websocket-key']) { sock.destroy(); return; }
    const acepta = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acepta}\r\n\r\n`);
    sock.setNoDelay(true);
    let buf = Buffer.alloc(0);
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 2) {
        const op = buf[0] & 0x0f; let len = buf[1] & 0x7f; let i = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); i = 4; }
        else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); i = 10; }
        if (len > 65536) { sock.destroy(); return; }
        const enmasc = buf[1] & 0x80;
        if (buf.length < i + (enmasc ? 4 : 0) + len) return;
        const mask = enmasc ? buf.subarray(i, i + 4) : null; i += enmasc ? 4 : 0;
        const datos = Buffer.from(buf.subarray(i, i + len));
        if (mask) for (let k = 0; k < datos.length; k++) datos[k] ^= mask[k & 3];
        buf = buf.subarray(i + len);
        if (op === 8) { sock.end(Buffer.from([0x88, 0])); return; }
        if (op === 9) { sock.write(Buffer.concat([Buffer.from([0x8a, datos.length]), datos])); continue; }
        if (op === 1) { try { o.mensaje?.(JSON.parse(datos.toString('utf8'))); } catch { /* mensaje roto */ } }
      }
    });
    sock.on('error', () => {});
    sock.on('close', () => o.wsCerrado?.());
  });

  function fichero(res, nombre) {
    const f = path.join(UI, nombre);
    if (!f.startsWith(UI) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TIPOS[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(f).pipe(res);
  }

  return {
    arrancar: () => new Promise((resolve, reject) => { servidor.once('error', reject); servidor.listen(o.puerto, '0.0.0.0', () => resolve()); }),
    parar: () => servidor.close(),
    /** Código de 6 cifras para emparejar un aparato nuevo (vale 10 minutos). */
    nuevoCodigo() { codigo = String(crypto.randomInt(0, 1e6)).padStart(6, '0'); codigoHasta = Date.now() + 10 * 60000; return codigo; },
    enviar(evento, datos) { const m = `event: ${evento}\ndata: ${JSON.stringify(datos)}\n\n`; for (const c of clientes) c.write(m); },
    hayClientes: () => clientes.size > 0,
    direcciones: () => {
      const host = os.hostname().replace(/\.local$/, '') + '.local';
      return [`http://${host}:${o.puerto}`, ...ips().map((ip) => `http://${ip}:${o.puerto}`)];
    },
  };
}

module.exports = { crear };
