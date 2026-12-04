// Actualizaciones desde dentro de la app.
// Se descarga solo el código de Respondo (no el motor de Electron) a la carpeta de datos del usuario;
// el instalador original no se toca, así que la firma de la app sigue intacta.
const { app, net } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CANAL = process.env.RESPONDO_ACT_URL || 'https://raw.githubusercontent.com/6abrielfernando/maestro/main/respondo/';
const MANIFIESTO = CANAL + 'version.json';
const BASE = CANAL + 'app/';
const DESTINO = path.join(app.getPath('userData'), 'codigo');

const mayor = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
const PERMITIDO = /^(main\.js|claude\.js|preload\.js|actualizador\.js|package\.json|(consola|ui|recursos)\/[A-Za-z0-9@._-]+)$/;

async function bajar(url) {
  const r = await net.fetch(`${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}`, { cache: 'no-store' });
  if (!r.ok) throw new Error(`No se pudo descargar (${r.status})`);
  return Buffer.from(await r.arrayBuffer());
}

/** { hay, version, notas, instalador } — `instalador`: hace falta descargar la app completa (cambio de motor). */
async function comprobar(versionActual) {
  const m = JSON.parse((await bajar(MANIFIESTO)).toString('utf8'));
  if (!mayor(m.version, versionActual)) return { hay: false, version: m.version };
  const electron = Number(process.versions.electron.split('.')[0]);
  const instalador = m.electronMinimo && electron < m.electronMinimo;
  return { hay: true, version: m.version, notas: m.notas || '', instalador: instalador ? (m.descarga || '') : '', manifiesto: m };
}

/** Descarga, verifica y deja lista la versión nueva. Se aplica al reiniciar. */
async function instalar(manifiesto, progreso) {
  const tmp = DESTINO + '-nuevo';
  fs.rmSync(tmp, { recursive: true, force: true });
  const lista = Object.entries(manifiesto.archivos || {});
  if (!lista.length || !lista.some(([f]) => f === 'main.js')) throw new Error('Actualización incompleta.');
  let i = 0;
  for (const [f, hash] of lista) {
    if (!PERMITIDO.test(f)) throw new Error(`Archivo no permitido en la actualización: ${f}`);
    const datos = await bajar(BASE + f.split('/').map(encodeURIComponent).join('/'));
    if (crypto.createHash('sha256').update(datos).digest('hex') !== hash) throw new Error(`${f} no coincide con la firma (descarga dañada).`);
    fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true });
    fs.writeFileSync(path.join(tmp, f), datos);
    progreso?.(++i / lista.length);
  }
  // La base de conocimiento de ejemplo no viaja: se queda la del usuario
  const viejo = DESTINO + '-anterior';
  fs.rmSync(viejo, { recursive: true, force: true });
  if (fs.existsSync(DESTINO)) fs.renameSync(DESTINO, viejo);
  fs.renameSync(tmp, DESTINO);
}

function reiniciar() { app.relaunch(); app.exit(0); }

module.exports = { comprobar, instalar, reiniciar, mayor, DESTINO };
