// Acceso remoto a la Consola con Tailscale (red privada entre tus dispositivos, con HTTPS).
// Respondo no toca la red local: la conexión directa por wifi, sin internet, sigue igual.
// Esto solo añade una segunda dirección, https://<equipo>.<red>.ts.net:8443, válida desde cualquier sitio.
const fs = require('fs');
const { execFile } = require('child_process');

const PUERTO_REMOTO = 8443;

function cli() {
  const candidatos = process.platform === 'darwin'
    ? ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale']
    : process.platform === 'win32'
      ? [`${process.env.ProgramFiles || 'C:\\Program Files'}\\Tailscale\\tailscale.exe`, `${process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'}\\Tailscale\\tailscale.exe`]
      : ['/usr/bin/tailscale', '/usr/local/bin/tailscale'];
  return candidatos.find((c) => { try { return fs.existsSync(c); } catch { return false; } }) || null;
}

const ejecutar = (args, ms = 15000) => new Promise((resolve) => {
  const c = cli();
  if (!c) return resolve({ ok: false, sinCli: true, salida: '' });
  execFile(c, args, { timeout: ms, windowsHide: true }, (e, stdout, stderr) => resolve({ ok: !e, salida: `${stdout || ''}${stderr || ''}` }));
});

/** Estado: { instalado, conectado, nombre (equipo.red.ts.net), activo (la Consola ya se sirve), base, aviso } */
async function estado(puertoLocal) {
  if (process.env.RESPONDO_PRUEBA_TS) return JSON.parse(process.env.RESPONDO_PRUEBA_TS);
  if (!cli()) return { instalado: false };
  const st = await ejecutar(['status', '--json'], 8000);
  let j = {}; try { j = JSON.parse(st.salida); } catch {}
  const nombre = String(j.Self?.DNSName || '').replace(/\.$/, '');
  const conectado = j.BackendState === 'Running' && !!nombre;
  let activo = false;
  if (conectado) {
    const sv = await ejecutar(['serve', 'status', '--json'], 8000);
    activo = sv.salida.includes(`:${PUERTO_REMOTO}`) && sv.salida.includes(`127.0.0.1:${puertoLocal}`);
  }
  return { instalado: true, conectado, nombre, activo, base: nombre ? `https://${nombre}:${PUERTO_REMOTO}` : '' };
}

/** Publica la Consola dentro de la red de Tailscale. Si falta activar HTTPS, devuelve el enlace para hacerlo. */
async function activar(puertoLocal) {
  if (process.env.RESPONDO_PRUEBA_TS) return { ok: true };
  const r = await ejecutar(['serve', '--bg', `--https=${PUERTO_REMOTO}`, `http://127.0.0.1:${puertoLocal}`], 30000);
  const enlace = (r.salida.match(/https:\/\/login\.tailscale\.com\/\S+/) || [])[0];
  if (enlace) return { ok: false, enlace, aviso: 'Falta activar HTTPS en tu red de Tailscale. Ábrelo, acepta y vuelve a pulsar «Activar».' };
  if (!r.ok) return { ok: false, aviso: (r.salida.trim().split('\n').pop() || 'Tailscale no aceptó la orden.').slice(0, 300) };
  return { ok: true };
}

async function desactivar() {
  if (process.env.RESPONDO_PRUEBA_TS) return { ok: true };
  const r = await ejecutar(['serve', `--https=${PUERTO_REMOTO}`, 'off'], 15000);
  return { ok: r.ok };
}

module.exports = { estado, activar, desactivar, PUERTO_REMOTO };
