// Servidor de la Consola: el iPad o el iPhone se conectan por la wifi y mandan órdenes al ordenador.
// Seguridad: hay que emparejar cada aparato con un código de 6 cifras que se ve en el ordenador.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const dns = require('dns');
const dgram = require('dgram');
const { execFileSync } = require('child_process');

// Nombre fijo del ordenador en la red local (Bonjour/mDNS). No cambia al cambiar de wifi ni de IP,
// así que el iPad guarda una sola dirección y su emparejamiento no se pierde.
/** Nombre visible del ordenador («MacBook de Fernando», «FER-STATION»). */
function nombreVisible() {
  if (process.platform === 'darwin') { try { const n = execFileSync('scutil', ['--get', 'ComputerName'], { encoding: 'utf8', timeout: 2000 }).trim(); if (n) return n; } catch {} }
  return os.hostname().replace(/\.local$/i, '');
}
function nombreLocal() {
  let n = '';
  if (process.platform === 'darwin') { try { n = execFileSync('scutil', ['--get', 'LocalHostName'], { encoding: 'utf8', timeout: 2000 }).trim(); } catch {} }
  if (!n) n = os.hostname().replace(/\.local$/i, '');
  return n ? n + '.local' : '';
}
// ¿El nombre .local responde con una IP de este ordenador? Solo entonces lo usamos en el QR.
function nombreLocalValido() {
  const n = nombreLocal();
  if (!n) return Promise.resolve('');
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(''), 2500);
    dns.lookup(n, { family: 4, all: true }, (e, l) => { clearTimeout(t); resolve(!e && (l || []).some((x) => ips().includes(x.address)) ? n : ''); });
  });
}

const UI = path.join(__dirname, '..', 'ui');
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml' };

function ips() {
  const l = [];
  for (const lista of Object.values(os.networkInterfaces())) for (const i of lista || []) if (i.family === 'IPv4' && !i.internal) l.push(i.address);
  return l;
}

const limpiaIp = (ip) => String(ip || '').replace(/^::ffff:/, '');
/** Solo direcciones de la red local. Lo que llega por Tailscale entra como 127.0.0.1 y se queda fuera. */
const deCasa = (ip) => { const i = limpiaIp(ip); return /^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i) || (!!process.env.RESPONDO_PRUEBA_TELE && i === '127.0.0.1'); };

/**
 * @param {object} o
 * @param {number} o.puerto
 * @param {() => string[]} o.tokens          aparatos emparejados
 * @param {(t: string, nombre: string) => void} o.nuevoToken
 * @param {(accion: string, datos: object, aparato: string) => Promise<object>} o.accion
 */
function crear(o) {
  let codigo = null, codigoHasta = 0, fallos = 0, bloqueoHasta = 0, nombreOk = '';
  nombreLocalValido().then((n) => { nombreOk = n; });
  // Al encender el ordenador la red puede tardar: el nombre fijo se vuelve a comprobar de vez en cuando
  setInterval(() => nombreLocalValido().then((n) => { if (n) nombreOk = n; }), 60000).unref();
  const clientes = new Set();

  // La Consola abierta desde otro ordenador también puede hablar con este (selector de ordenadores).
  // No hay riesgo: todo lo que no es emparejar exige el token del aparato.
  const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, X-Token', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
  const json = (res, st, d) => { res.writeHead(st, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS }); res.end(JSON.stringify(d)); };
  const NOMBRE = nombreVisible();
  // Otros Respondo de la red: cada uno se anuncia por UDP cada 5 s
  const otros = new Map();
  let remotaBase = ''; // https://equipo.red.ts.net:8443 si el acceso remoto con Tailscale está activo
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
    if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
    try {
      // Página y recursos (sin datos: se pueden ver antes de emparejar)
      if (p === '/' || p === '/index.html') return fichero(res, 'consola.html');
      if (/^\/(consola-[\w.-]+|qrcode\.js|icono-consola-\d+\.png)$/.test(p)) return fichero(res, p.slice(1));
      if (p === '/manifest.webmanifest') return fichero(res, 'consola.webmanifest');

      if (p === '/api/emparejar' && req.method === 'POST') {
        if (Date.now() < bloqueoHasta) return json(res, 429, { error: `Demasiados intentos. Espera ${Math.ceil((bloqueoHasta - Date.now()) / 1000)} segundos o pide un código nuevo en el ordenador.` });
        const d = await leer(req);
        if (!codigo || Date.now() > codigoHasta || String(d.codigo || '') !== codigo) {
          // Freno contra quien pruebe códigos al azar: 8 fallos seguidos = 20 s de espera.
          // Pedir un código nuevo en el ordenador quita la espera.
          if (++fallos >= 8) { bloqueoHasta = Date.now() + 20000; fallos = 0; }
          return json(res, 403, { error: 'Código incorrecto o caducado. Míralo en el ordenador: Respondo → Consola.' });
        }
        // El código sirve durante su media hora para varios aparatos (Safari y la app de la pantalla de inicio guardan por separado)
        fallos = 0;
        const t = crypto.randomBytes(24).toString('hex');
        o.nuevoToken(t, String(d.nombre || 'Aparato').slice(0, 40));
        return json(res, 200, { token: t, equipo: NOMBRE });
      }

      // ¿Quién eres? Solo nombre e identidad, sin datos: el móvil comprueba que la dirección sigue siendo del mismo ordenador
      // A la tele le dice además qué otros ordenadores hay en casa, con su IP: la tele no entiende los nombres .local
      if (p === '/api/quien') return json(res, 200, { app: 'respondo', id: o.id || '', equipo: NOMBRE, sistema: process.platform === 'darwin' ? 'mac' : 'win', tele: o.tele ? 1 : 0, vecinos: deCasa(req.socket.remoteAddress) ? [...otros.values()].filter((x) => Date.now() - x.visto < 20000).map((x) => ({ id: x.id, ip: x.ip, puerto: x.puerto })) : [] });

      if (!autorizado(req, url)) return json(res, 401, { error: 'Sin emparejar' });

      if (p === '/api/eventos') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', ...CORS });
        res.write('retry: 1500\n\n');
        clientes.add(res);
        // Latido visible para el móvil: si deja de llegar, sabe que el ordenador se apagó aunque la red no avise
        res.write('event: latido\ndata: {}\n\n');
        const latido = setInterval(() => res.write('event: latido\ndata: {}\n\n'), 4000);
        res.on('error', () => {});
        req.on('close', () => { clearInterval(latido); clientes.delete(res); });
        o.alConectar?.();
        return;
      }
      // Ordenadores emparejados por este aparato: se guardan aquí, en el ordenador, para que no se pierdan si el iPad borra sus datos
      if (p === '/api/equipos' && req.method === 'POST') {
        const d = await leer(req), tk = req.headers['x-token'] || url.searchParams.get('t') || '';
        const txt = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
        const lista = (Array.isArray(d.equipos) ? d.equipos : []).slice(0, 16).map((e) => ({ base: txt(e?.base, 200), nombre: txt(e?.nombre, 80), token: txt(e?.token, 200), remota: txt(e?.remota, 200), id: txt(e?.id, 40), dirs: (Array.isArray(e?.dirs) ? e.dirs : []).slice(0, 10).map((x) => txt(x, 200)).filter((x) => /^https?:\/\/[^\s]+$/.test(x)) })).filter((e) => /^https?:\/\/[^\s]+$/.test(e.base));
        o.guardarEquipos?.(tk, lista); return json(res, 200, { ok: true });
      }
      if (p === '/api/equipos') {
        const ahora = Date.now();
        for (const [k, v] of otros) if (ahora - v.visto > 20000) otros.delete(k);
        return json(res, 200, { yo: { id: o.id || '', nombre: NOMBRE, base: baseFija(), remota: remotaBase }, otros: [...otros.values()].map(({ id, nombre, base, remota }) => ({ id, nombre, base, remota })), guardados: o.equiposDe?.(req.headers['x-token'] || url.searchParams.get('t') || '') || [] });
      }
      // Studio (el DAW): la consola pregunta su estado y le manda órdenes a través del puente local que Studio abre
      if (p === '/api/studio' && req.method === 'POST') {
        const d = await leer(req);
        return json(res, 200, (await o.studio?.(String(d.tipo || 'estado'), d.datos)) || { abierto: false });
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

  // WebSocket mínimo: el trackpad de la Consola (/api/ws) y la tele (/api/tv)
  servidor.on('upgrade', (req, sock) => {
    const url = new URL(req.url, 'http://x');
    const clave = req.headers['sec-websocket-key'];
    if (url.pathname === '/api/tv' && o.tele && clave && deCasa(req.socket.remoteAddress)) {
      const c = o.tele({ ip: limpiaIp(sock.remoteAddress), propia: limpiaIp(sock.localAddress), manda: (m) => canal.manda(m), corta: () => canal.corta() });
      const canal = abrirWs(clave, sock, c.mensaje, c.cerrado);
      return;
    }
    if (url.pathname !== '/api/ws' || !autorizado(req, url) || !clave) { sock.destroy(); return; }
    abrirWs(clave, sock, (m) => o.mensaje?.(m), () => o.wsCerrado?.());
  });

  function abrirWs(clave, sock, alMensaje, alCerrar) {
    const acepta = crypto.createHash('sha1').update(clave + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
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
        if (op === 1) { try { alMensaje(JSON.parse(datos.toString('utf8'))); } catch { /* mensaje roto */ } }
      }
    });
    sock.on('error', () => {});
    sock.on('close', () => alCerrar());
    return {
      manda(m) {
        const d = Buffer.from(JSON.stringify(m)), n = d.length;
        const cab = n < 126 ? Buffer.from([0x81, n]) : n < 65536 ? Buffer.from([0x81, 126, n >> 8, n & 255]) : null;
        if (cab && !sock.destroyed) sock.write(Buffer.concat([cab, d]));
      },
      corta() { if (!sock.destroyed) sock.end(Buffer.from([0x88, 0])); },
    };
  }

  function fichero(res, nombre) {
    const f = path.join(UI, nombre);
    if (!f.startsWith(UI) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TIPOS[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(f).pipe(res);
  }

  const baseFija = () => { const ip = ips()[0]; return nombreOk ? `http://${nombreOk}:${o.puerto}` : ip ? `http://${ip}:${o.puerto}` : ''; };
  const PUERTO_AVISO = 7782;
  function anunciar() {
    let sock;
    try {
      sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      sock.on('error', () => { try { sock.close(); } catch {} });
      sock.on('message', (buf, rinfo) => {
        try {
          const m = JSON.parse(buf.toString());
          if (m.app !== 'respondo' || ips().includes(rinfo.address)) return;
          const base = m.base || `http://${rinfo.address}:${m.puerto}`;
          otros.set(m.id || base, { id: String(m.id || '').slice(0, 40), nombre: String(m.nombre || rinfo.address).slice(0, 60), base, remota: /^https:\/\/[\w.-]+\.ts\.net:\d+$/.test(m.remota || '') ? m.remota : '', ip: rinfo.address, puerto: Number(m.puerto) || o.puerto, visto: Date.now() });
        } catch {}
      });
      sock.bind(PUERTO_AVISO, () => {
        try { sock.setBroadcast(true); } catch {}
        const enviar = () => {
          const b = baseFija(); if (!b) return;
          const msg = Buffer.from(JSON.stringify({ app: 'respondo', v: 1, id: o.id || '', nombre: NOMBRE, puerto: o.puerto, base: b, remota: remotaBase }));
          try { sock.send(msg, PUERTO_AVISO, '255.255.255.255', () => {}); } catch { /* sin red todavía */ }
        };
        enviar(); setInterval(enviar, 5000).unref();
      });
    } catch {}
  }

  return {
    arrancar: () => new Promise((resolve, reject) => { servidor.removeAllListeners('error'); servidor.once('error', reject); servidor.listen(o.puerto, '0.0.0.0', () => { anunciar(); resolve(); }); }),
    parar: () => servidor.close(),
    /** Código de 6 cifras para emparejar un aparato nuevo (vale 10 minutos). */
    nuevoCodigo() { codigo = String(crypto.randomInt(0, 1e6)).padStart(6, '0'); codigoHasta = Date.now() + 30 * 60000; fallos = 0; bloqueoHasta = 0; nombreLocalValido().then((n) => { nombreOk = n; }); return codigo; },
    enviar(evento, datos) { const m = `event: ${evento}\ndata: ${JSON.stringify(datos)}\n\n`; for (const c of clientes) c.write(m); },
    hayClientes: () => clientes.size > 0,
    /** Primero la dirección fija por nombre (si responde), luego las IP de ahora. */
    direcciones: () => {
      const n = nombreOk || nombreLocal();
      return [...(n ? [`http://${n}:${o.puerto}`] : []), ...ips().map((ip) => `http://${ip}:${o.puerto}`)];
    },
    nombreFijo: () => nombreOk,
    nombre: () => NOMBRE,
    ponerRemota: (b) => { remotaBase = b || ''; },
    remota: () => remotaBase,
    comprobarNombre: async () => (nombreOk = await nombreLocalValido()),
  };
}

module.exports = { crear };
