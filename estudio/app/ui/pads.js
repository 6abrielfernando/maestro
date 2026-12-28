// Pads: instrumento propio con 16 sonidos, al estilo de un sampler de pads. Cada pad puede llevar varias capas de fuerza (ver bateria.js). Notas 36 a 51 (pad 1 = nota 36).
// Cada pad guarda el archivo original y sus ajustes. Studio calcula la muestra ya procesada (recorte, fundidos, punch, EQ, compresor)
// y los dos motores solo la disparan: así suena igual en ambos y la onda que ves es la que oyes.
const PAD_NOTA0 = 36, PAD_COLORES = ['#f472b6', '#fb923c', '#fbbf24', '#a3e635', '#34d399', '#22d3ee', '#60a5fa', '#a78bfa'];
A.padBufs = new Map();   // «idPista/n» → AudioBuffer procesado
const padDefecto = (archivo, nombre, ini, fin) => ({ archivo, nombre, ini, fin, fundIn: 0, fundOut: 0.01, curva: 0, punch: 0, gan: 0, pan: 0, tono: 0, modo: 'golpe', grupo: 0, reversa: false, normalizar: false,
  eq: { on: true, corte: 20, graves: 0, medios: 0, fMedios: 1000, agudos: 0 }, comp: { on: false, umbral: -18, ratio: 4, ataque: 0.005, relajacion: 0.12, ganancia: 0 } });
const padSelec = (ops, val, fn) => { const s = el('select', { onchange: (e) => { fn(e.target.value); e.target.blur(); } }); for (const o of ops) s.append(el('option', { value: o.v ?? o, text: o.t ?? o })); s.value = val; return s; };
const esPads = (t) => !!t && t.tipo === 'inst' && t.inst === 'Pads' && !t.vsti && !t.rack;
const padsDe = (t) => { if (!Array.isArray(t.pads) || t.pads.length !== 16) t.pads = Array.from({ length: 16 }, (_, i) => t.pads?.[i] || null); return t.pads; };
// Filtro de segundo orden con las fórmulas de Web Audio; devuelve una función que procesa un canal en el sitio
function padFiltro(tipo, f, g, q, sr) {
  const w = 2 * Math.PI * clamp(f, 10, sr * 0.49) / sr, cw = Math.cos(w), sw = Math.sin(w); let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;
  if (tipo === 'highpass') { const al = sw / (2 * Math.pow(10, q / 20)); b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
  else if (tipo === 'peaking') { const Am = Math.pow(10, g / 40), al = sw / (2 * q); b0 = 1 + al * Am; b1 = -2 * cw; b2 = 1 - al * Am; a0 = 1 + al / Am; a1 = -2 * cw; a2 = 1 - al / Am; }
  else { const Am = Math.pow(10, g / 40), al = sw / 2 * Math.SQRT2, r = 2 * Math.sqrt(Am) * al;
    if (tipo === 'lowshelf') { b0 = Am * ((Am + 1) - (Am - 1) * cw + r); b1 = 2 * Am * ((Am - 1) - (Am + 1) * cw); b2 = Am * ((Am + 1) - (Am - 1) * cw - r); a0 = (Am + 1) + (Am - 1) * cw + r; a1 = -2 * ((Am - 1) + (Am + 1) * cw); a2 = (Am + 1) + (Am - 1) * cw - r; }
    else { b0 = Am * ((Am + 1) + (Am - 1) * cw + r); b1 = -2 * Am * ((Am - 1) + (Am + 1) * cw); b2 = Am * ((Am + 1) + (Am - 1) * cw - r); a0 = (Am + 1) - (Am - 1) * cw + r; a1 = 2 * ((Am - 1) - (Am + 1) * cw); a2 = (Am + 1) - (Am - 1) * cw - r; } }
  b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
  return (x) => { let z1 = 0, z2 = 0; for (let i = 0; i < x.length; i++) { const e = x[i], y = b0 * e + z1; z1 = b1 * e - a1 * y + z2; z2 = b2 * e - a2 * y; x[i] = y; } };
}
/** Devuelve la muestra del pad ya procesada, como AudioBuffer. capa: { ini, fin, deriva }, si no es la muestra principal */
function procesarPad(buf, p, capa) {
  const sr = buf.sampleRate, q = capa && !capa.deriva ? capa : p, a = clamp(Math.floor((q.ini || 0) * sr), 0, buf.length - 2), b = clamp(Math.ceil((q.fin || buf.duration) * sr), a + 2, buf.length), C = Math.min(2, buf.numberOfChannels);
  let ch = []; for (let c = 0; c < C; c++) ch.push(buf.getChannelData(c).slice(a, b)); if (capa?.deriva) ch = RITMO.derivar(ch, sr, capa.deriva); if (p.reversa) for (const x of ch) x.reverse(); const n = ch[0].length;
  const pico = (i) => (C > 1 ? Math.max(Math.abs(ch[0][i]), Math.abs(ch[1][i])) : Math.abs(ch[0][i]));
  // Punch: compara una envolvente rápida con una lenta. Positivo realza el golpe inicial; negativo lo suaviza.
  if (p.punch) { const k = (ms) => Math.exp(-1 / (ms * 0.001 * sr)), aR = k(0.5), rR = k(15), aL = k(25), rL = k(150); let r = 0, l = 0;
    for (let i = 0; i < n; i++) { const x = pico(i); r = x > r ? x + (r - x) * aR : x + (r - x) * rR; l = x > l ? x + (l - x) * aL : x + (l - x) * rL; const g = clamp(Math.pow((r + 1e-4) / (l + 1e-4), p.punch * 1.2), 0.2, 5); for (const x2 of ch) x2[i] *= g; } }
  if (p.eq?.on !== false && p.eq) { const e = p.eq, fs = [];
    if (e.corte > 25) fs.push(padFiltro('highpass', e.corte, 0, 0, sr)); if (e.graves) fs.push(padFiltro('lowshelf', 120, e.graves, 0.7, sr)); if (e.medios) fs.push(padFiltro('peaking', e.fMedios || 1000, e.medios, 1, sr)); if (e.agudos) fs.push(padFiltro('highshelf', 6000, e.agudos, 0.7, sr));
    for (const x of ch) for (const f of fs) f(x); }
  if (p.comp?.on) { const c = p.comp, ca = Math.exp(-1 / (Math.max(0.0005, c.ataque) * sr)), cr = Math.exp(-1 / (Math.max(0.005, c.relajacion) * sr)), post = dbAGan(c.ganancia || 0), K = 6; let env = 0;
    const curva = (e) => (e < c.umbral - K / 2 ? e : e > c.umbral + K / 2 ? c.umbral + (e - c.umbral) / c.ratio : e + (1 / c.ratio - 1) * (e - c.umbral + K / 2) ** 2 / (2 * K));
    for (let i = 0; i < n; i++) { const xdb = 20 * Math.log10(pico(i) + 1e-9), obj = curva(xdb) - xdb; env = obj + (env - obj) * (obj < env ? ca : cr); const g = Math.pow(10, env / 20) * post; for (const x of ch) x[i] *= g; } }
  // Fundidos con curva: 0 recta; positiva arranca despacio; negativa arranca deprisa
  const kc = Math.pow(2, (p.curva || 0) * 2), fi = Math.max(Math.round(0.0005 * sr), Math.round((p.fundIn || 0) * sr)), fo = Math.max(Math.round(0.002 * sr), Math.round((p.fundOut || 0) * sr));
  for (const x of ch) { for (let i = 0; i < Math.min(fi, n); i++) x[i] *= Math.pow(i / fi, kc); for (let i = 0; i < Math.min(fo, n); i++) x[n - 1 - i] *= Math.pow(i / fo, kc); }
  if (p.normalizar) { let m = 0; for (const x of ch) for (let i = 0; i < n; i++) m = Math.max(m, Math.abs(x[i])); if (m > 1e-5) { const g = 0.966 / m; for (const x of ch) for (let i = 0; i < n; i++) x[i] *= g; } }
  const out = new AudioBuffer({ length: n, numberOfChannels: C, sampleRate: sr }); ch.forEach((x, c) => out.copyToChannel(x, c)); return out;
}
// WAV de 32 bits en coma flotante: la muestra procesada puede pasar de 0 dB (punch, EQ) y no debe recortarse al guardarla
function padWav(buf) {
  const C = buf.numberOfChannels, n = buf.length, v = new DataView(new ArrayBuffer(44 + n * C * 4)), txt = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  txt(0, 'RIFF'); v.setUint32(4, 36 + n * C * 4, true); txt(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 3, true); v.setUint16(22, C, true); v.setUint32(24, buf.sampleRate, true); v.setUint32(28, buf.sampleRate * C * 4, true); v.setUint16(32, C * 4, true); v.setUint16(34, 32, true); txt(36, 'data'); v.setUint32(40, n * C * 4, true);
  const ch = []; for (let c = 0; c < C; c++) ch.push(buf.getChannelData(c)); let o = 44; for (let i = 0; i < n; i++) for (let c = 0; c < C; c++) { v.setFloat32(o, ch[c][i], true); o += 4; } return new Uint8Array(v.buffer);
}
// Recalcula un pad, guarda su archivo procesado (para el motor nativo) y avisa al motor. El guardado espera a que el usuario suelte el control.
const padEscrituras = new Map();
const padLeer = async (archivo) => { let b = A.bufs.get(archivo); if (!b) { const d = A.dir && await window.est.leerAudio(A.dir, archivo); if (!d) return null; b = await A.ctx.decodeAudioData(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength)); A.bufs.set(archivo, b); } return b; };
const padCapasNativo = () => motorEsNativo() && !verMenor(A.motorVersion, '0.9.0');
async function refrescarPad(t, i, ya) {
  const p = padsDe(t)[i], clave = t.id + '/' + i; for (let k = p?.capas?.length || 0; A.padBufs.delete(clave + '/' + k); k++); if (!p) { A.padBufs.delete(clave); return; }
  const orig = await padLeer(p.archivo); if (!orig) return; A.padBufs.set(clave, procesarPad(orig, p));
  // Con muchas capas, al mover un control se rehace primero la muestra principal; las capas, cuando el control se queda quieto
  const capas = async () => { for (const [k, c] of (p.capas || []).entries()) { if (padsDe(t)[i] !== p) return; const b = c.deriva ? orig : await padLeer(c.archivo); if (b) A.padBufs.set(clave + '/' + k, procesarPad(b, p, c)); if (k % 6 === 5) await new Promise((q) => setTimeout(q, 0)); } };
  const escribir = async () => { padEscrituras.delete(clave); await capas(); const actual = padsDe(t)[i]; if (!actual || !A.dir) return; actual.proc = await window.est.sobrescribirAudio(A.dir, `pad-${t.id}-${i + 1}.wav`, padWav(A.padBufs.get(clave)));
    if (padCapasNativo()) for (const [k, c] of (actual.capas || []).entries()) { const b = A.padBufs.get(clave + '/' + k); if (b) c.proc = await window.est.sobrescribirAudio(A.dir, `pad-${t.id}-${i + 1}-c${k + 1}.wav`, padWav(b)); } MotorNativo.clave = null; if (motorEsNativo()) A.motor.enviar(); };   // el archivo se llama igual pero cambió por dentro
  clearTimeout(padEscrituras.get(clave)); if (ya) await escribir(); else padEscrituras.set(clave, setTimeout(escribir, 350));
}
async function prepararPads() { for (const t of A.P.pistas) if (esPads(t)) for (let i = 0; i < 16; i++) if (padsDe(t)[i]) { try { await refrescarPad(t, i, !padsDe(t)[i].proc || !A.padBufs.has(t.id + '/' + i)); } catch (e) { console.warn('pad', e); } } }
// ---------- sonido en el motor interno (Web Audio), con la misma interfaz que Sinte ----------
class PadsWeb {
  constructor(c, destino, t) { this.c = c; this.t = t; this.p = { bateria: true }; this.expr = c.createGain(); this.expr.connect(destino); this.modGan = c.createGain(); this.bend = { offset: c.createGain().gain }; this.brillo = { offset: c.createGain().gain }; this.vivas = new Set(); }
  reposo() { this.expr.gain.value = 1; }
  on(n, v, cuando) {
    const i = n - PAD_NOTA0, p = this.t.pads?.[i]; if (!p) return { off() {} }; const clave = this.t.id + '/' + i, turno = (this.turnos ||= {})[i] || 0, k = p.capas?.length ? RITMO.elige(p.capas, v, turno) : -1, capa = k >= 0 && A.padBufs.has(clave + '/' + k) ? p.capas[k] : null, buf = A.padBufs.get(capa ? clave + '/' + k : clave); this.turnos[i] = turno + 1; if (!buf) return { off() {} };
    const c = this.c, t0 = Math.max(cuando || 0, c.currentTime);
    for (const o of [...this.vivas]) if (o.i === i || (p.grupo > 0 && o.grupo === p.grupo)) o.cortar(t0);   // redisparo y grupo de corte
    const s = c.createBufferSource(), g = c.createGain(), pan = c.createStereoPanner(); s.buffer = buf; s.playbackRate.value = Math.pow(2, (p.tono || 0) / 12); g.gain.value = RITMO.nivelG(v, p.sens) * dbAGan((p.gan || 0) + (capa?.gan || 0)); pan.pan.value = p.pan || 0;
    s.connect(g); g.connect(pan); pan.connect(this.expr); s.start(t0);
    const o = { i, grupo: p.grupo, cortar: (t) => { try { g.gain.setTargetAtTime(0, Math.max(t, c.currentTime), 0.004); s.stop(Math.max(t, c.currentTime) + 0.05); } catch {} this.vivas.delete(o); } };
    this.vivas.add(o); s.onended = () => { this.vivas.delete(o); try { pan.disconnect(); } catch {} };
    return { off: (t) => { if (p.modo === 'mantener') o.cortar(t); } };
  }
  nota(n, v, t, d) { this.on(n, v, t).off(t + d); }
  callar() { for (const o of [...this.vivas]) o.cortar(this.c.currentTime); }
}
// Toca un pad en directo (ratón, teclado del ordenador, iPad). Si se está grabando en esa pista, la nota queda grabada.
const padSonando = new Map();
function tocarPad(t, i, on, v = 110) {
  const n = PAD_NOTA0 + i, clave = t.id + '/' + i;
  if (motorEsNativo()) window.est.motorOrden({ cmd: 'midi', pista: t.id, on, n, v });
  if (on) { A.ctx.resume(); if (!motorEsNativo()) padSonando.set(clave, A.motor.tiras.get(t.id)?.sinte?.on(n, v, A.ctx.currentTime)); if (A.grab && A.grab.inst.includes(t)) { const o = { t: A.motor.posBeat(), n, v, d: null }; A.grab.notas.push(o); A.grab.abiertas[n] = o; } padDestello(t, i); }
  else { padSonando.get(clave)?.off(A.ctx.currentTime); padSonando.delete(clave); const o = A.grab?.abiertas[n]; if (o) { o.d = Math.max(0.05, A.motor.posBeat() - o.t); delete A.grab.abiertas[n]; } }
}
function padDestello(t, i) { for (const d of DOCS) { const c = d.querySelector(`.padCelda[data-pista="${t.id}"][data-i="${i}"]`); if (c) { c.classList.add('toca'); setTimeout(() => c.classList.remove('toca'), 110); } } }
// Cargar muestras en un pad: archivo de fuera, o un evento de audio del proyecto (su tramo exacto)
async function padDesdeArchivo(t, i, ruta) {
  if (!A.dir) return aviso('Guarda el proyecto antes de cargar muestras.'); const r = await window.est.importar(A.dir, ruta), d = r.datos, buf = await A.ctx.decodeAudioData(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength));
  A.bufs.set(r.nombre, buf); antes(); padsDe(t)[i] = padDefecto(r.nombre, r.nombre.replace(/\.[^.]+$/, '').slice(0, 24), 0, Math.min(buf.duration, 30)); await refrescarPad(t, i, true); marcarSucio();
}
async function padDesdeClip(t, i, c) {
  if (!c?.archivo) return aviso('Solo se pueden cargar eventos de audio.'); const buf = A.bufs.get(c.archivo); if (!buf) return;
  antes(); padsDe(t)[i] = padDefecto(c.archivo, String(c.nombre || c.archivo).replace(/\.[^.]+$/, '').slice(0, 24), clamp(c.off || 0, 0, buf.duration - 0.01), clamp((c.off || 0) + (c.dur || buf.duration), 0.01, buf.duration)); await refrescarPad(t, i, true); marcarSucio();
}
/** Pad que hay bajo un punto de la pantalla (para soltar eventos arrastrados desde el arreglo). */
function padBajo(x, y) { const e = document.elementFromPoint(x, y)?.closest?.('.padCelda'); if (!e) return null; const t = pista(e.dataset.pista); return t ? { t, i: +e.dataset.i } : null; }
// ---------- ventana del instrumento: 16 pads a la izquierda y el editor del pad elegido a la derecha ----------
function abrirPads(t) {
  if (!esPads(t)) return; if (paneles.pads) paneles.pads.cerrar(); padsDe(t); let sel = Math.max(0, t.pads.findIndex(Boolean));
  const rejilla = el('div', { class: 'padRejilla' }), editor = el('div', { class: 'padEditor' }), botones = el('div', { class: 'padIa' }, el('button', { text: '✦ Crear con IA…', title: 'Pide sonidos con tus palabras: el set entero o solo el pad elegido', onclick: () => padsPedirIA(t, sel) }), el('button', { text: '▦ Sets de Studio', title: 'Carga un set ya hecho: acústica, rumba y flamenco, 808…', onclick: (e) => padsMenuKits(e.currentTarget, t) }), el('button', { text: '〰 Desde un audio', title: 'Saca los sonidos de una grabación, un bucle o una canción', onclick: (e) => kitMenu(e.currentTarget, t) })), cuerpo = el('div', { class: 'pads' }, el('div', {}, rejilla, botones), editor);
  const cambiar = (i, f, pesado = true) => { const p = t.pads[i]; if (!p) return; f(p); marcarSucio(); if (pesado) refrescarPad(t, i).then(() => pintarOnda()); else if (motorEsNativo()) A.motor.enviar(); };
  let pintarOnda = () => {};
  const pintarRejilla = () => {
    rejilla.innerHTML = '';
    for (let fila = 3; fila >= 0; fila--) for (let col = 0; col < 4; col++) {   // como en las cajas de ritmos: el pad 1 abajo a la izquierda
      const i = fila * 4 + col, p = t.pads[i];
      const c = el('div', { class: 'padCelda' + (p ? ' lleno' : '') + (i === sel ? ' sel' : ''), 'data-pista': t.id, 'data-i': i, style: `--c:${PAD_COLORES[i % 8]}` }, el('span', { class: 'num', text: String(i + 1) }), el('span', { class: 'nom', text: p ? p.nombre : 'Suelta aquí un audio' }));
      c.onpointerdown = (e) => { if (e.button !== 0) return; sel = i; rejilla.querySelectorAll('.padCelda').forEach((x) => x.classList.toggle('sel', +x.dataset.i === i)); pintarEditor(); if (t.pads[i]) { try { c.setPointerCapture(e.pointerId); } catch {} tocarPad(t, i, true, Math.round(127 - 105 * clamp((e.offsetY / c.clientHeight - 0.12) / 0.8, 0, 1) ** 1.5)); } };
      c.onpointerup = c.onpointercancel = () => { if (t.pads[i]) tocarPad(t, i, false); };
      c.oncontextmenu = (e) => { e.preventDefault(); const cl = [...A.selClips].map(clip).find((x) => x?.archivo); menuFlotante(c, [['Cargar varias fuerzas…', async () => { sel = i; await padsAnadirCapas(t, i, await window.est.elegirArchivos('audio'), true); pintarTodo(); }], ['Cargar un archivo…', async () => { const r = await window.est.elegirArchivos('audio'); if (r[0]) { await padDesdeArchivo(t, i, r[0]); sel = i; pintarTodo(); } }], ...(cl ? [['Cargar el evento seleccionado', async () => { await padDesdeClip(t, i, cl); sel = i; pintarTodo(); }]] : []), ...(p ? [['-'], ['Vaciar el pad', () => { antes(); t.pads[i] = null; A.padBufs.delete(t.id + '/' + i); marcarSucio(); if (motorEsNativo()) A.motor.enviar(); pintarTodo(); }]] : [])]); };
      c.ondragover = (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; c.classList.add('sobre'); }; c.ondragleave = () => c.classList.remove('sobre');
      c.ondrop = async (e) => { e.preventDefault(); c.classList.remove('sobre'); const rutas = [...e.dataTransfer.files].map((f) => window.est.rutaDe(f)).filter((r) => /\.(wav|mp3|flac|aiff?|m4a|ogg|opus)$/i.test(r)); if (!rutas.length) return aviso('Suelta un archivo de audio.');
        let k = i; for (const r of rutas.slice(0, 16)) { while (k < 16 && k !== i && t.pads[k]) k++; if (k > 15) break; try { await padDesdeArchivo(t, k, r); } catch (err) { aviso('No se pudo leer ' + r.split(/[\\/]/).pop()); } k++; } sel = i; pintarTodo(); };
      rejilla.append(c);
    }
  };
  const pintarEditor = () => {
    editor.innerHTML = ''; const p = t.pads[sel];
    if (!p) { editor.append(el('div', { class: 'padVacio', text: `Pad ${sel + 1} vacío. Arrastra aquí un audio desde una carpeta o desde el arreglo, o usa el botón derecho.` })); pintarOnda = () => {}; return; }
    const orig = A.bufs.get(p.archivo), dur = orig ? orig.duration : p.fin, cv = el('canvas', { class: 'padOnda' });
    pintarOnda = () => { const g = cv.getContext('2d'), W = cv.width = cv.clientWidth * devicePixelRatio, H = cv.height = cv.clientHeight * devicePixelRatio; g.clearRect(0, 0, W, H); if (!orig) return;
      const d = orig.getChannelData(0), paso = Math.max(1, Math.floor(d.length / W)); g.fillStyle = '#3f3f4a'; for (let x = 0; x < W; x++) { let m = 0; for (let k = x * paso; k < Math.min(d.length, (x + 1) * paso); k += Math.max(1, paso >> 6)) m = Math.max(m, Math.abs(d[k])); g.fillRect(x, H / 2 - m * H / 2, 1, Math.max(1, m * H)); }
      const x0 = p.ini / dur * W, x1 = p.fin / dur * W, pr = A.padBufs.get(t.id + '/' + sel); g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(0, 0, x0, H); g.fillRect(x1, 0, W - x1, H);
      if (pr) { const q = pr.getChannelData(0), ancho = Math.max(1, x1 - x0), ps = Math.max(1, Math.floor(q.length / ancho)); g.fillStyle = PAD_COLORES[sel % 8]; for (let x = 0; x < ancho; x++) { let m = 0; for (let k = Math.floor(x * q.length / ancho); k < Math.min(q.length, Math.floor(x * q.length / ancho) + ps); k += Math.max(1, ps >> 6)) m = Math.max(m, Math.abs(q[k])); m = Math.min(1, m); g.fillRect(x0 + x, H / 2 - m * H / 2, 1, Math.max(1, m * H)); } }
      g.fillStyle = '#fff'; g.fillRect(x0, 0, 2 * devicePixelRatio, H); g.fillRect(x1 - 2 * devicePixelRatio, 0, 2 * devicePixelRatio, H); };
    // Arrastrar en la onda: el extremo más cercano al dedo mueve el inicio o el final
    let lado = null; cv.onpointerdown = (e) => { cv.setPointerCapture(e.pointerId); const s = e.offsetX / cv.clientWidth * dur; lado = Math.abs(s - p.ini) < Math.abs(s - p.fin) ? 'ini' : 'fin'; antes(); cv.onpointermove(e); };
    cv.onpointermove = (e) => { if (!lado) return; const s = clamp(e.offsetX / cv.clientWidth * dur, 0, dur); cambiar(sel, (q) => { if (lado === 'ini') q.ini = Math.min(s, q.fin - 0.005); else q.fin = Math.max(s, q.ini + 0.005); }); pintarOnda(); }; cv.onpointerup = () => { lado = null; pintarEditor(); };
    const fila = (etq, min, max, paso, leer, poner, fmt, pesado = true) => { const r = el('input', { type: 'range', min, max, step: paso, value: leer() }), o = el('output', { text: fmt(leer()) }); let primero = true;
      r.oninput = () => { if (primero) { antes(); primero = false; } const v = +r.value; cambiar(sel, (q) => poner(q, v), pesado); o.textContent = fmt(v); }; r.onchange = () => { primero = true; }; r.ondblclick = () => { r.value = r.defaultValue; r.oninput(); };
      return el('label', { class: 'padFila' }, el('span', { text: etq }), r, o); };
    const ms = (v) => (v < 1 ? Math.round(v * 1000) + ' ms' : (+v).toFixed(2) + ' s'), db = (v) => (v > 0 ? '+' : '') + (+v).toFixed(1) + ' dB', sec = (tit, ...h) => el('div', { class: 'padSec' }, el('h4', { text: tit }), ...h);
    const conmuta = (txt, leer, poner, pesado = true) => { const b = el('button', { class: leer() ? 'on' : '', text: txt, onclick: () => { antes(); cambiar(sel, (q) => poner(q, !leer()), pesado); b.classList.toggle('on', leer()); } }); return b; };
    editor.append(
      el('div', { class: 'padCab' }, el('input', { class: 'padNombre', value: p.nombre, title: 'Nombre del pad', onchange: (e) => { antes(); p.nombre = e.target.value.slice(0, 24) || 'Pad'; marcarSucio(); pintarRejilla(); }, onkeydown: (e) => e.stopPropagation() }), el('button', { text: '▶', title: 'Escuchar', onpointerdown: () => tocarPad(t, sel, true), onpointerup: () => tocarPad(t, sel, false) })),
      cv,
      padsSeccionCapas(t, sel, { sec, fila, conmuta, pintar: pintarEditor }),
      sec('Muestra', fila('Inicio', 0, dur, 0.001, () => p.ini, (q, v) => { q.ini = Math.min(v, q.fin - 0.005); }, ms), fila('Final', 0, dur, 0.001, () => p.fin, (q, v) => { q.fin = Math.max(v, q.ini + 0.005); }, ms),
        fila('Fundido de entrada', 0, 1, 0.001, () => p.fundIn, (q, v) => { q.fundIn = v; }, ms), fila('Fundido de salida', 0, 3, 0.001, () => p.fundOut, (q, v) => { q.fundOut = v; }, ms),
        fila('Curva', -1, 1, 0.01, () => p.curva, (q, v) => { q.curva = v; }, (v) => (Math.abs(v) < 0.01 ? 'recta' : v > 0 ? 'lenta ' + (+v).toFixed(2) : 'rápida ' + (-v).toFixed(2))),
        fila('Punch', -1, 1, 0.01, () => p.punch, (q, v) => { q.punch = v; }, (v) => (Math.abs(v) < 0.01 ? 'sin cambio' : (v > 0 ? '+' : '') + Math.round(v * 100) + ' %')),
        el('div', { class: 'padBot' }, conmuta('Al revés', () => p.reversa, (q, v) => { q.reversa = v; }), conmuta('Normalizar', () => p.normalizar, (q, v) => { q.normalizar = v; }))),
      sec('Toque', fila('Volumen', -24, 12, 0.1, () => p.gan, (q, v) => { q.gan = v; }, db, false), fila('Panorama', -1, 1, 0.01, () => p.pan, (q, v) => { q.pan = v; }, (v) => (Math.abs(v) < 0.01 ? 'centro' : v < 0 ? 'I ' + Math.round(-v * 100) : 'D ' + Math.round(v * 100)), false),
        fila('Tono', -24, 24, 1, () => p.tono, (q, v) => { q.tono = v; }, (v) => (v > 0 ? '+' : '') + v + ' st', false),
        el('div', { class: 'padBot' }, conmuta('Mantener (suena mientras pulsas)', () => p.modo === 'mantener', (q, v) => { q.modo = v ? 'mantener' : 'golpe'; }, false),
          el('label', { class: 'padGrupo' }, 'Grupo de corte ', padSelec([{ v: '0', t: 'ninguno' }, '1', '2', '3', '4'], String(p.grupo || 0), (v) => { antes(); cambiar(sel, (q) => { q.grupo = +v; }, false); })))),
      sec('Ecualizador', fila('Corte de graves', 20, 1000, 1, () => p.eq.corte, (q, v) => { q.eq.corte = v; }, (v) => (v <= 25 ? 'no' : Math.round(v) + ' Hz')), fila('Graves', -18, 18, 0.1, () => p.eq.graves, (q, v) => { q.eq.graves = v; }, db),
        fila('Medios', -18, 18, 0.1, () => p.eq.medios, (q, v) => { q.eq.medios = v; }, db), fila('Frecuencia de medios', 200, 8000, 10, () => p.eq.fMedios, (q, v) => { q.eq.fMedios = v; }, (v) => Math.round(v) + ' Hz'), fila('Agudos', -18, 18, 0.1, () => p.eq.agudos, (q, v) => { q.eq.agudos = v; }, db)),
      sec('Compresor', el('div', { class: 'padBot' }, conmuta('Activo', () => p.comp.on, (q, v) => { q.comp.on = v; })), fila('Umbral', -60, 0, 0.5, () => p.comp.umbral, (q, v) => { q.comp.umbral = v; }, db), fila('Ratio', 1, 20, 0.1, () => p.comp.ratio, (q, v) => { q.comp.ratio = v; }, (v) => (+v).toFixed(1) + ':1'),
        fila('Ataque', 0.0005, 0.1, 0.0005, () => p.comp.ataque, (q, v) => { q.comp.ataque = v; }, ms), fila('Relajación', 0.01, 1, 0.005, () => p.comp.relajacion, (q, v) => { q.comp.relajacion = v; }, ms), fila('Ganancia', 0, 24, 0.1, () => p.comp.ganancia, (q, v) => { q.comp.ganancia = v; }, db)));
    requestAnimationFrame(pintarOnda);
  };
  const pintarTodo = () => { pintarRejilla(); pintarEditor(); };
  const pn = panel('pads', `Pads — ${t.nombre}`, cuerpo, () => { if (PUENTE.pads === t.id) PUENTE.pads = null; });
  pn.pistaId = t.id; pn.repintar = () => { if (A.P.pistas.includes(t)) pintarTodo(); };
  pn.padSoltado = (i) => { sel = i; pintarTodo(); };
  window.est.puenteRespondo().then((hay) => { const h = pn.querySelector('header'); if (!hay || h.querySelector('.aConsola')) return; h.insertBefore(el('button', { class: 'aConsola', text: '📱', title: 'Abrir estos pads en la consola de Respondo, para tocarlos en el iPad', onclick: async () => { PUENTE.pads = t.id; aviso('Pads abiertos en la consola de Respondo.', 4000); } }), h.querySelector('button')); });
  pintarTodo();
}
