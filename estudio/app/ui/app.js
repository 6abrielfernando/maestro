// Estudio — estado de la aplicación, proyecto, transporte, grabación, importación, exportación e IA.
const A = {
  P: null, dir: null, archivo: null, sucio: false,
  bufs: new Map(), picos: new Map(), proc: new Map(),
  ctx: null, motor: null,
  selClips: new Set(), selPista: null, herramienta: 'sel', rejilla: { on: true, div: 1 },
  cursor: 0, loc: { l: 0, r: 16, ciclo: false }, zoom: 28, scrollX: 0, scrollY: 0,
  deshacer: [], rehacer: [], portapapeles: [], grab: null, aj: {}, zonaInf: 'mezcla', editor: null,
};
const MAC = window.est.plataforma === 'darwin';

// ---------- modelo ----------
const nuevaPista = (tipo, nombre, extra = {}) => ({
  id: uid(), tipo, nombre, color: COLORES[(A.P ? A.P.pistas.length : 0) % COLORES.length], vol: 0, pan: 0, mute: false, solo: false, out: 'master',
  envios: [null, null, null, null], inserts: [null, null, null, null], eq: eqDefecto(), auto: {}, autoVis: false, autoCarriles: ['vol'], alto: 64, clips: [],
  ...(tipo === 'inst' ? { inst: 'Piano eléctrico' } : {}), ...(tipo === 'audio' ? { entrada: 'st' } : {}), ...extra,
});
const proyectoVacio = () => ({ version: 1, nombre: 'Sin título', bpm: 120, compas: [4, 4], metronomo: false, pistas: [], rack: [], master: { ...nuevaPista('master', 'Stereo Out'), id: 'master', color: '#a1a1aa' } });
const pista = (id) => (id === 'master' ? A.P.master : A.P.pistas.find((t) => t.id === id) || (A.P.rack || []).find((t) => t.id === id));
const pistaDeClip = (id) => A.P.pistas.find((t) => t.clips.some((c) => c.id === id));
const clip = (id) => { for (const t of A.P.pistas) { const c = t.clips.find((x) => x.id === id); if (c) return c; } return null; };
const seg = (b) => b * 60 / A.P.bpm, beat = (s) => s * A.P.bpm / 60;
const largoClip = (t, c) => (t.tipo === 'audio' ? beat(c.dur) : c.len);
const compas = () => A.P.compas[0] * 4 / A.P.compas[1];
// Imán de la rejilla. `inv` (Mayús mientras se arrastra) lo invierte un momento.
const ajustar = (b, forzar) => (A.rejilla.on !== !!A.rejilla.inv || forzar ? Math.round(b / A.rejilla.div) * A.rejilla.div : b);
const bufDe = (c) => A.proc.get(c.id) || A.bufs.get(c.archivo);
function picosDe(c) {
  const k = A.proc.has(c.id) ? 'p:' + c.id : c.archivo; let p = A.picos.get(k);
  if (!p) { const b = bufDe(c); if (!b) return null; p = calcularPicos(b); A.picos.set(k, p); }
  return p;
}

// ---------- deshacer ----------
/** Llamar ANTES de cambiar el proyecto: guarda el estado para poder deshacer. */
function antes() { A.deshacer.push(JSON.stringify(A.P)); if (A.deshacer.length > 80) A.deshacer.shift(); A.rehacer.length = 0; marcarSucio(); }
function marcarSucio() { A.sucio = true; titulo(); }
function titulo() { document.title = `${A.sucio ? '● ' : ''}${A.P.nombre} — Studio`; $('nomProy').textContent = A.P.nombre + (A.sucio ? ' •' : ''); }
async function restaurar(json) {
  const sonaba = A.motor.sonando && !motorVivo(), pos = A.motor.posBeat(); if (!motorVivo()) A.motor.stop();
  const { nube, movil } = A.P; A.P = JSON.parse(json); if (nube) A.P.nube = nube; else delete A.P.nube; A.P.movil ||= movil; A.motor.P = A.P; A.selClips.clear(); if (!pista(A.selPista)) A.selPista = A.P.pistas[0]?.id || null;
  const idEd = A.editor?.clip.id, modoEd = A.editor?.modoActual?.();
  // La vista del editor (zoom y posición) se conserva: al deshacer o rehacer se sigue viendo el mismo sitio
  const vistaEd = {}; if (A.editor) for (const k of ['zoom', 'sx', 'sy', 'ny', 'alto', 'herr', 'cuant']) if (typeof A.editor[k] === 'number' || typeof A.editor[k] === 'string') vistaEd[k] = A.editor[k];
  await reprocesarTodo(); A.motor.construir(); conectarMonitores();
  if (idEd) { const c = clip(idEd); if (c) { abrirEditor(c, modoEd); Object.assign(A.editor, vistaEd); A.editor.dibujar?.(); } else cerrarEditor(); }
  todo(); if (sonaba) A.motor.play(pos);
}
function deshacer() { if (!A.deshacer.length) return; A.rehacer.push(JSON.stringify(A.P)); restaurar(A.deshacer.pop()); marcarSucio(); }
function rehacer() { if (!A.rehacer.length) return; A.deshacer.push(JSON.stringify(A.P)); restaurar(A.rehacer.pop()); marcarSucio(); }

// ---------- refresco ----------
let pendiente = false;
// Seguimiento de la línea de reproducción (tecla F): con él activo, el arreglo y el editor abierto mantienen la línea a la vista.
const seguirOn = () => A.aj?.seguir !== false;
async function alternarSeguir() { const v = !seguirOn(); A.aj = { ...(A.aj || {}), seguir: v }; document.querySelectorAll('.btSeguir').forEach((b) => b.classList.toggle('on', v)); if (v) { A.editor?.seguir?.(); pintar(); } try { A.aj = await window.est.ajustes({ seguir: v }); } catch {} }
const botonSeguir = () => el('button', { class: 'btSeguir' + (seguirOn() ? ' on' : ''), text: '⇥ Seguir', title: 'Seguir la línea de reproducción (F): la vista se mueve con ella', onclick: (e) => { e.currentTarget.blur(); alternarSeguir(); } });
let curVisto = -1;
function pintar() { if (pendiente) return; pendiente = true; requestAnimationFrame(() => { pendiente = false; dibujarArreglo(); if (A.editor) { if (A.cursor !== curVisto) { curVisto = A.cursor; if (seguirOn() && !A.editor.arr) A.editor.seguir?.(); } A.editor.dibujar(); } }); }
/** Cambió la estructura (pistas, ruteo, inserts): se rehace el grafo de audio y la interfaz. */
function estructura() { const s = A.motor.sonando && !motorVivo(), p = A.motor.posBeat(); if (s) A.motor.stop(); A.motor.construir(); if (s) A.motor.play(p); conectarMonitores(); todo(); }
function todo() { pintarCabeceras(); pintarInspector(); pintarMezclador(); paneles.canal?.refrescar?.(); pintarTransporte(); pintar(); titulo(); }
function estado(t) { $('estado').textContent = t || ''; }
let tAviso;
function aviso(t, ms = 6000) { const a = $('aviso'); a.textContent = t; a.classList.add('on'); clearTimeout(tAviso); tAviso = setTimeout(() => a.classList.remove('on'), ms); }

// ---------- diálogos ----------
/** Diálogo modal sencillo. campos: [{ id, etiqueta, tipo: 'texto'|'num'|'sel', valor, opciones }]. Devuelve los valores o null. */
/** Pregunta con botones, dentro de Studio. El primero es el normal (Intro); el último, el de no hacer nada (Escape). Con casilla devuelve { boton, casilla }; sin ella, el número del botón. */
function preguntar(mensaje, detalle, botones = ['Aceptar', 'Cancelar'], casilla) {
  return new Promise((res) => {
    const doc = docActivo(), antesFoco = doc.activeElement, ch = casilla && el('input', { type: 'checkbox' }); if (ch) { ch.checked = !!casilla.marcada; ch.onchange = () => setTimeout(() => ch.isConnected && ch.focus()); }   // el resto de Studio suelta el foco al pulsar; aquí tiene que quedarse
    const cerrar = (b) => { velo.remove(); preguntar.abiertas--; if (antesFoco?.isConnected) antesFoco.focus?.(); res(casilla ? { boton: b, casilla: ch.checked } : b); };
    const bots = botones.map((t, i) => el('button', { type: 'button', class: i ? '' : 'prim', text: t, onclick: () => cerrar(i) }));
    const caja = el('div', { class: 'dlg pregunta', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': mensaje }, el('h3', { text: mensaje }), !detalle ? null : typeof detalle === 'string' ? el('p', { text: detalle }) : detalle, ch ? el('label', { class: 'casilla' }, ch, el('span', { text: casilla.texto })) : null, el('div', { class: 'bots' }, ...[...bots].reverse()));
    const velo = el('div', { class: 'velo', tabindex: '-1' }, caja);
    velo.onkeydown = (e) => {
      e.stopPropagation(); const foco = [...(ch ? [ch] : []), ...[...bots].reverse()], k = foco.indexOf(doc.activeElement), va = (n) => { e.preventDefault(); foco[(n + foco.length) % foco.length].focus(); };
      if (e.key === 'Escape') { e.preventDefault(); cerrar(botones.length - 1); } else if (e.key === 'Tab') va(k + (e.shiftKey ? -1 : 1)); else if (e.key === 'ArrowRight') va(k + 1); else if (e.key === 'ArrowLeft') va(k - 1); else if (e.code === 'Space' && k >= 0) { e.preventDefault(); if (!e.repeat) foco[k].click(); }
      else if (e.key === 'Enter' && !bots.includes(doc.activeElement)) { e.preventDefault(); cerrar(0); }
    };
    for (const t of ['keyup', 'keypress', 'pointerdown', 'wheel']) velo.addEventListener(t, (e) => e.stopPropagation());
    preguntar.abiertas = (preguntar.abiertas || 0) + 1; doc.body.append(velo); bots[0].focus();
  });
}
function dialogo(tit, campos, botonOk = 'Aceptar') {
  return new Promise((res) => {
    const f = el('form', { class: 'dlg' }, el('h3', { text: tit }));
    const entradas = {};
    for (const c of campos) {
      let i;
      if (c.tipo === 'sel') { i = el('select'); for (const o of c.opciones) i.append(el('option', { value: o.v ?? o, text: o.t ?? o })); i.value = c.valor; }
      else if (c.tipo === 'nota') { f.append(el('p', { class: 'nota', text: c.etiqueta })); continue; }
      else i = el('input', { type: c.tipo === 'num' ? 'number' : c.tipo === 'clave' ? 'password' : 'text', value: c.valor ?? '', step: c.paso || 'any', min: c.min, max: c.max });
      entradas[c.id] = i; f.append(el('label', {}, el('span', { text: c.etiqueta }), i));
    }
    const fondo = el('div', { class: 'velo' }, f), cerrar = (v) => { fondo.remove(); res(v); };
    f.append(el('div', { class: 'bots' }, el('button', { type: 'button', text: 'Cancelar', onclick: () => cerrar(null) }), el('button', { class: 'prim', text: botonOk })));
    f.onsubmit = (e) => { e.preventDefault(); const v = {}; for (const c of campos) if (entradas[c.id]) v[c.id] = c.tipo === 'num' ? parseFloat(entradas[c.id].value) : entradas[c.id].value; cerrar(v); };
    fondo.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Escape') cerrar(null); };
    docActivo().body.append(fondo); (Object.values(entradas)[0] || f).focus(); Object.values(entradas)[0]?.select?.();
  });
}

// ---------- proyecto: nuevo, abrir, guardar ----------
async function iniciarAudio() {
  if (A.ctx) return;
  A.ctx = new AudioContext({ latencyHint: 'interactive' });
  if (A.aj.salida && A.ctx.setSinkId) A.ctx.setSinkId(A.aj.salida).catch(() => {});
  await A.ctx.audioWorklet.addModule('grabador-worklet.js'); await A.ctx.audioWorklet.addModule('dineq-worklet.js');
}
/** El proyecto tal como va al disco: lleva dentro la conversación con el asistente, que no forma parte de deshacer. */
function serieProyecto() { const conv = typeof iaParaGuardar === 'function' ? iaParaGuardar() : null; return JSON.stringify(conv ? { ...A.P, asistente: conv } : A.P); }
async function ponerProyecto(P, dir, archivo) {
  P.rack ||= []; const conv = P.asistente; delete P.asistente; if (typeof iaCargar === 'function') iaCargar(conv);
  A.motor?.stop(); A.P = P; A.dir = dir; A.archivo = archivo; A.sucio = false; A.bufs.clear(); A.picos.clear(); A.proc.clear(); A.obras.clear(); A.selClips.clear(); A.deshacer.length = A.rehacer.length = 0;
  A.selPista = P.pistas[0]?.id || null; A.cursor = 0; A.scrollX = 0; A.scrollY = 0; A.loc = P.loc || { l: 0, r: compas() * 4, ciclo: false }; cerrarEditor();
  await iniciarAudio(); if (A.motorDisponible == null || !A.motorDisponible) { await comprobarMotor(); if (A.motorAntiguo && !A.avisoMotor) { A.avisoMotor = true; setTimeout(() => aviso('El motor nativo instalado es antiguo (' + A.motorVersion + '). Hace falta el ' + MOTOR_MIN + ' para los efectos e instrumentos propios.', 9000), 1500); } } 
  // Primero, con la barra: los audios. Después el proyecto ya se puede tocar y editar, y los instrumentos siguen cargando por su cuenta.
  const barra = barraCarga(P.nombre); A.abriendo = true;
  try {
  await plugAjustar(P); A.motor = crearMotor(P); pintarMotor();
  todo();
  const archivos = new Set(); for (const t of P.pistas) if (t.tipo === 'audio') { for (const c of t.clips) archivos.add(c.archivo); for (const k of t.capas || []) for (const c of k.clips) archivos.add(c.archivo); } for (const t of P.pistas) if (t.inst === 'Pads') for (const p of t.pads || []) if (p) archivos.add(p.archivo);
  const procs = await procesadosGuardados(P, dir), clips = P.pistas.flatMap((t) => (t.tipo === 'audio' ? t.clips : [])), porHacer = clips.filter((c) => tieneProceso(c) && !procs.has(c.id)).length;
  barra.total(archivos.size + procs.size + porHacer * 4, motorVivo());
  // El motor va leyendo a la vez los mismos archivos: cuando acabe la barra, los dos lo tienen todo
  if (motorVivo()) { const l = new Set(); for (const c of clips) if (!c.mute) { if (procs.has(c.id)) l.add(procs.get(c.id)); else if (!tieneProceso(c)) l.add(c.archivo); } if (l.size) window.est.motorOrden({ cmd: 'leer', dir, archivos: [...l] }); }
  const abrir = async (f) => { const d = await window.est.leerAudio(dir, f); return d && A.ctx.decodeAudioData(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength)); };
  await varios([...archivos], 6, async (f) => { try { const b = await abrir(f); if (b) A.bufs.set(f, b); else aviso('Falta el archivo de audio: ' + f); } catch { aviso('No se pudo leer ' + f); } barra.paso('Cargando audios'); pintar(); });
  await varios([...procs], 6, async ([id, f]) => { const c = clips.find((x) => x.id === id); try { const b = await abrir(f); if (b) { A.proc.set(id, b); firmas.set(b, firmaProc(c)); MotorNativo.escritos.set(b, { nombre: Promise.resolve(f), dir }); } } catch {} barra.paso('Cargando audios'); });
  await reprocesarTodo((c) => barra.paso('Ajustando el tempo de los audios', 4));
  A.abriendo = false; if (motorEsNativo()) { barra.texto('Preparando la reproducción'); await A.motor.enviarYa(); await motorListo(); }
  } finally { A.abriendo = false; barra.fin(); }
  estado(''); pintar();
  await aplicarVista(P.vista || A.aj?.vista);
}
/** Hace algo con cada elemento de una lista, como mucho n a la vez */
async function varios(l, n, f) { let i = 0; const uno = async () => { while (i < l.length) await f(l[i++]); }; await Promise.all(Array.from({ length: Math.min(n, l.length) }, uno)); }
/** Barra de carga al abrir un proyecto. Bloquea solo mientras faltan los audios. */
function barraCarga(nombre) {
  const t = el('span', { text: 'Abriendo…' }), pct = el('b'), b = el('i'), caja = el('div', { class: 'velo cargaP' }, el('div', { class: 'dlg', role: 'progressbar' }, el('h3', { text: nombre || 'Proyecto' }), el('div', { class: 'cargaB' }, b), el('p', {}, t, pct)));
  let n = 0, total = 1, motor = 1; const reloj = setTimeout(() => document.body.append(caja), 150);   // un proyecto pequeño abre antes de que haga falta
  const pinta = () => { const v = Math.min(1, n / total) * 0.75 + motor * 0.25; b.style.width = v * 100 + '%'; pct.textContent = Math.round(v * 100) + ' %'; };
  A.cargaP = { motor: (h, tot) => { motor = Math.max(motor, h / tot); pinta(); } };
  return { total: (x, conMotor) => { total = Math.max(1, x); motor = conMotor ? 0 : 1; pinta(); }, paso: (txt, x = 1) => { n += x; t.textContent = txt; pinta(); }, texto: (x) => { t.textContent = x; }, fin: () => { clearTimeout(reloj); caja.remove(); A.cargaP = null; } };
}
// Los audios ya estirados o afinados se guardan junto al proyecto, con una lista de con qué ajustes se hizo cada uno. Al abrir se leen en vez de calcularlos otra vez.
// PROC_V: subirla si cambia la forma de procesar, para que los viejos se rehagan.
const PROC_V = 1, resumenDe = (s) => { let a = 0xdeadbeef, b = 0x41c6ce57; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); } return (a >>> 0).toString(36) + (b >>> 0).toString(36); };
const PROCS = { dir: null, l: {}, t: 0 };
async function procesadosGuardados(P, dir) {
  Object.assign(PROCS, { dir, l: {} }); const m = new Map(); try { const d = await window.est.leerAudio(dir, '_proc.json'), j = d && JSON.parse(new TextDecoder().decode(d)); if (j?.v === PROC_V) PROCS.l = j.l || {}; } catch {}
  for (const t of P.pistas) if (t.tipo === 'audio') for (const c of t.clips) { const g = PROCS.l[c.id]; if (g && tieneProceso(c) && g.f === resumenDe(firmaProc(c))) m.set(c.id, g.a); } return m;
}
function anotarProcesado(dir, id, firma, archivo) {
  if (PROCS.dir !== dir) Object.assign(PROCS, { dir, l: {} }); PROCS.l[id] = { f: resumenDe(firma), a: archivo }; clearTimeout(PROCS.t);
  PROCS.t = setTimeout(() => window.est.sobrescribirAudio(dir, '_proc.json', new TextEncoder().encode(JSON.stringify({ v: PROC_V, l: PROCS.l }))).catch(() => {}), 800);
}
A.obras = new Map();   // evento → cálculo en marcha
const firmas = new WeakMap();   // AudioBuffer procesado → con qué marcadores y notas se generó
const firmaProc = (c) => JSON.stringify([c.archivo, c.warp || [], (c.afin?.notas || []).map((n) => [n.a, n.b, n.des, n.recto])]);
async function reprocesarTodo(alHacer) {
  await prepararPads();
  for (const t of A.P.pistas) if (t.tipo === 'audio') for (const c of t.clips) {
    if (tieneProceso(c) && A.bufs.has(c.archivo) && (!A.proc.has(c.id) || firmas.get(A.proc.get(c.id)) !== firmaProc(c))) { estado('Aplicando warp y afinación…'); await reprocesar(c, true); alHacer?.(c); }
    if (!tieneProceso(c) && A.proc.has(c.id)) { A.proc.delete(c.id); A.picos.delete('p:' + c.id); }
  }
  estado('');
}
/** Vuelve a generar el audio procesado de un clip (tras cambiar marcadores de warp o notas). */
async function reprocesar(c, silencioso) {
  const src = A.bufs.get(c.archivo); if (!src) return;
  const antesDur = bufDe(c).duration, completo = c.off < 0.005 && Math.abs(c.off + c.dur - antesDur) < 0.01;
  if (!silencioso) estado('Procesando audio…');
  // Si el evento cambia otra vez mientras se calcula, vale solo el último cálculo. La firma se toma antes: dice con qué ajustes se hizo este audio
  const firma = firmaProc(c), turno = {}; const obra = procesarClip({ archivo: c.archivo, warp: c.warp && JSON.parse(JSON.stringify(c.warp)), afin: c.afin }, src); A.obras.set(c.id, { turno, obra }); let r; try { r = await obra; } catch (e) { if (A.obras.get(c.id)?.turno === turno) A.obras.delete(c.id); throw e; }
  if (A.obras.get(c.id)?.turno !== turno) { while (A.obras.has(c.id)) await A.obras.get(c.id).obra.catch(() => {}); return; } A.obras.delete(c.id);
  if (r) { A.proc.set(c.id, r); firmas.set(r, firma); } else A.proc.delete(c.id);
  A.picos.delete('p:' + c.id);
  const nueva = bufDe(c).duration; if (completo && !silencioso) c.dur = nueva - c.off; else c.dur = Math.min(c.dur, nueva - c.off);
  if (!silencioso) { estado(''); reiniciarSiSuena(); pintar(); }
}
/** Pregunta si se guardan los cambios. La casilla «Subir también a la nube» viene marcada según el ajuste. alSalir: la subida la espera quien cierra. */
async function confirmarCambios(alSalir) {
  A.subirAlSalir = nubeAuto(); if (!A.sucio) return true; const casilla = !A.P.nubeNo && (await nubeCuenta()) ? { texto: 'Subir también a la nube', marcada: nubeAuto() } : null;
  const r = await preguntar(`¿Guardar los cambios de «${A.P.nombre}»?`, 'Si no los guardas, se perderán.', ['Guardar', 'No guardar', 'Cancelar'], casilla), q = casilla ? r.boton : r; A.subirAlSalir = q === 0 && !!casilla && r.casilla;
  if (q === 2) return false; if (q !== 0) return true;
  if (!(await guardar())) return false; NUBE.guardados.add(A.archivo); if (!alSalir && A.subirAlSalir) nubeTrasGuardar(true); return true;
}
async function nuevoProyecto(preguntar = true) {
  if (preguntar && !(await confirmarCambios())) return;
  const r = await window.est.nuevo(); await ponerProyecto(proyectoVacio(), r.dir, null);
}
async function abrirProyecto(ruta) {
  if (!(await confirmarCambios())) return;
  const r = await window.est.abrir(ruta); if (!r) return; if (r.error) return aviso(r.error);
  const P = r.datos; P.master ||= proyectoVacio().master; await ponerProyecto(P, r.dir, r.archivo); movilAlAbrir();
}
async function guardar(como) {
  A.P.loc = A.loc; A.P.vista = await capturarVista(); if (motorEsNativo()) await A.motor.estados();
  if (!A.archivo || como) {
    const r = await window.est.guardarComo(A.dir, serieProyecto(), A.P.nombre === 'Sin título' ? '' : A.P.nombre); if (!r) return false;
    if (A.archivo) { delete A.P.movil; delete A.P.nube; }   // una copia del proyecto viaja al móvil y a la nube por su cuenta
    A.dir = r.dir; A.archivo = r.archivo; A.P.nombre = r.nombre;
  }
  if (nubeAuto() && !A.P.nubeNo) { A.P.nube ||= { id: crypto.randomUUID() }; A.P.movil ||= { id: crypto.randomUUID(), traidas: [] }; }   // sus códigos en la nube y en el móvil
  await window.est.guardar(A.dir, A.archivo, serieProyecto()); A.sucio = false; titulo(); aviso('Proyecto guardado.', 2000); return true;
}

// ---------- pistas ----------
// Pistas en el orden en que se ven: las de una carpeta van debajo de ella (y se ocultan si está cerrada). Las carpetas admiten carpetas dentro.
const padreDe = (t) => { const p = t.carpeta ? pista(t.carpeta) : null; return p && p.tipo === 'carpeta' ? p : null; };
const nivelDe = (t) => { let n = 0, p = padreDe(t); while (p && n < 12) { n++; p = padreDe(p); } return n; };
const dentroDe = (t, c) => { let p = padreDe(t), n = 0; while (p && n++ < 12) { if (p === c) return true; p = padreDe(p); } return false; };
function pistasVista(todas) {
  const r = []; if (!A.P) return r;
  const bajar = (padre, n) => { if (n > 12) return; for (const t of A.P.pistas) { if (padreDe(t) !== padre) continue; r.push(t); if (t.tipo === 'carpeta' && (todas || !t.cerrada)) bajar(t, n + 1); } };
  bajar(null, 0); return r;
}
const hijas = (c) => A.P.pistas.filter((t) => t.carpeta === c.id);
const descendientes = (c) => A.P.pistas.filter((t) => t.tipo !== 'carpeta' && dentroDe(t, c));
// Carpeta: solo ordena la lista de pistas. No es un bus: el audio de sus pistas no pasa por ella.
function anadirCarpeta(conPista) {
  antes(); const n = A.P.pistas.filter((t) => t.tipo === 'carpeta').length + 1, c = nuevaPista('carpeta', 'Carpeta ' + String(n).padStart(2, '0'), { color: '#8b8b99' }); c.alto = 40;
  const sel = conPista || pista(A.selPista), ref = sel && sel.id !== 'master' ? sel : null, padre = ref ? padreDe(ref) : null, i = ref ? A.P.pistas.indexOf(ref) : -1;
  if (padre) c.carpeta = padre.id; A.P.pistas.splice(i < 0 ? 0 : i, 0, c); if (conPista) conPista.carpeta = c.id; A.selPista = c.id; estructura(); return c;
}
function moverACarpeta(t, c) { if (c && (c === t || dentroDe(c, t))) return aviso('Una carpeta no puede ir dentro de sí misma.'); antes(); if (c) t.carpeta = c.id; else delete t.carpeta; estructura(); }
function moverPista(t, d) {
  const grupo = A.P.pistas.filter((x) => padreDe(x) === padreDe(t)), j = grupo.indexOf(t) + d; if (!grupo[j]) return;
  antes(); const a = A.P.pistas.indexOf(t), b = A.P.pistas.indexOf(grupo[j]); [A.P.pistas[a], A.P.pistas[b]] = [A.P.pistas[b], A.P.pistas[a]]; estructura();
}
// ---------- selección de varias pistas ----------
// A.selPista es la pista principal (la del inspector). A.selPistas guarda el conjunto cuando hay varias. Si alguien cambia A.selPista
// por su cuenta y deja de estar en el conjunto, el conjunto ya no vale: manda la principal.
const hayVarias = () => !!A.selPistas && A.selPistas.size > 1 && A.selPistas.has(A.selPista);
/** Pistas seleccionadas, en el orden en que se ven. */
function pistasSel() { if (!hayVarias()) { const t = pista(A.selPista); return t && t.id !== 'master' ? [t] : []; } return pistasVista(true).filter((t) => A.selPistas.has(t.id)); }
/** Clic en una cabecera. Con Mayús: el tramo desde la última pista marcada hasta esta. Con Ctrl (Cmd en Mac): añade o quita esta. */
function elegirPista(t, e) {
  const vis = pistasVista(false), ctrl = e && (MAC ? e.metaKey : e.ctrlKey);
  if (e?.shiftKey && pista(A.anclaPista)) { const a = vis.findIndex((x) => x.id === A.anclaPista), b = vis.indexOf(t); if (a >= 0 && b >= 0) { A.selPistas = new Set(vis.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.id)); A.selPista = t.id; return; } }
  if (ctrl) { const s = hayVarias() ? new Set(A.selPistas) : new Set(A.selPista ? [A.selPista] : []); if (s.has(t.id) && s.size > 1) { s.delete(t.id); A.selPistas = s; A.selPista = [...s][s.size - 1]; } else { s.add(t.id); A.selPistas = s; A.selPista = t.id; } A.anclaPista = t.id; return; }
  A.selPistas = new Set([t.id]); A.selPista = t.id; A.anclaPista = t.id;
}
// Soltar pistas arrastradas: antes o después de otra, o dentro de una carpeta. Las hijas de una carpeta que también se mueve viajan con ella.
function soltarPistas(ts, d, modo) {
  ts = ts.filter((t) => !ts.some((c) => c.tipo === 'carpeta' && c !== t && dentroDe(t, c)));
  if (!ts.length || ts.includes(d) || ts.some((t) => t.tipo === 'carpeta' && dentroDe(d, t))) return;
  antes(); const L = A.P.pistas; for (const t of ts) L.splice(L.indexOf(t), 1);
  if (modo === 'dentro') { for (const t of ts) t.carpeta = d.id; L.push(...ts); if (d.cerrada) { A.selPista = d.id; A.selPistas = null; } }   // una carpeta cerrada sigue cerrada: solo la abre su flecha
  else { const p = padreDe(d); for (const t of ts) { if (p) t.carpeta = p.id; else delete t.carpeta; } L.splice(L.indexOf(d) + (modo === 'despues' ? 1 : 0), 0, ...ts); }
  estructura();
}
function soltarPista(t, d, modo) { A.selPista = t.id; soltarPistas([t], d, modo); }
/** Enmudece o pone en solo todas las seleccionadas: si ya lo están todas, lo quita. */
function conmutarSel(k) { const ts = pistasSel().flatMap((t) => (t.tipo === 'carpeta' ? descendientes(t) : [t])); if (!ts.length) return; antes(); const v = !ts.every((t) => t[k]); for (const t of new Set(ts)) t[k] = v; A.motor.aplicarMute(); pintarCabeceras(); pintarMezclador(); }
/** Nueva carpeta con todas las pistas seleccionadas dentro. */
function carpetaConSel() { const ts = pistasSel(); if (!ts.length) return; const c = anadirCarpeta(ts[0]); for (const t of ts.slice(1)) if (t !== c && !(t.tipo === 'carpeta' && dentroDe(c, t))) t.carpeta = c.id; A.selPistas = new Set([c.id]); estructura(); }
async function anadirPista(tipo, opciones = {}) {
  if (tipo === 'carpeta') return anadirCarpeta();
  const NOM = { audio: 'Audio', inst: 'Instrumento', fx: 'FX', grupo: 'Grupo' }, n = A.P.pistas.filter((t) => t.tipo === tipo).length + 1;
  let v = opciones;
  if (!opciones.directo) {
    const campos = [{ id: 'nombre', etiqueta: 'Nombre', valor: `${NOM[tipo]} ${String(n).padStart(2, '0')}` }, { id: 'num', etiqueta: 'Cantidad', tipo: 'num', valor: 1, min: 1, max: 32 }];
    if (tipo === 'inst') campos.push({ id: 'inst', etiqueta: 'Instrumento', tipo: 'sel', valor: 'Piano eléctrico', opciones: Object.keys(SINTES) });
    if (tipo === 'fx') campos.push({ id: 'efecto', etiqueta: 'Efecto', tipo: 'sel', valor: 'reverb', opciones: [{ v: '', t: 'Sin efecto' }, ...Object.entries(FX).map(([k, f]) => ({ v: k, t: f.nombre }))] });
    if (tipo !== 'grupo' && tipo !== 'fx') campos.push({ id: 'out', etiqueta: 'Salida', tipo: 'sel', valor: 'master', opciones: destinos(null) });
    v = await dialogo({ audio: 'Añadir pista de audio', inst: 'Añadir pista de instrumento', fx: 'Añadir canal FX', grupo: 'Añadir canal de grupo' }[tipo], campos, 'Añadir pista'); if (!v) return null;
  }
  antes(); let ult = null;
  for (let i = 0; i < (v.num || 1); i++) {
    const t = nuevaPista(tipo, (v.num || 1) > 1 ? `${v.nombre} ${i + 1}` : v.nombre || `${NOM[tipo]} ${n}`, { out: v.out || 'master', ...(v.inst ? { inst: v.inst } : {}), ...(v.extra || {}) });
    if (tipo === 'fx' && v.efecto) { t.inserts[0] = fxDefecto(v.efecto); if ('mezcla' in t.inserts[0].p) t.inserts[0].p.mezcla = 1; }
    // Los grupos y los canales FX van al final, como en Cubase
    if (tipo === 'audio' || tipo === 'inst') { const i0 = A.P.pistas.findIndex((x) => x.tipo === 'grupo' || x.tipo === 'fx'); A.P.pistas.splice(i0 < 0 ? A.P.pistas.length : i0, 0, t); } else A.P.pistas.push(t);
    ult = t;
  }
  A.selPista = ult.id; estructura(); return ult;
}
/** Canales a los que se puede enviar la señal de `t` (sin crear bucles). */
function destinos(t) {
  const l = [{ v: 'master', t: 'Stereo Out' }];
  for (const x of A.P.pistas) if ((x.tipo === 'grupo' || x.tipo === 'fx') && (!t || (x.id !== t.id && !A.motor.alcanza(x.id, t.id)))) l.push({ v: x.id, t: x.nombre });
  return l;
}
/** La última cosa tocada es una pista (su cabecera o su canal): Supr borra la pista. Si lo último fue el arreglo o el editor, Supr borra eventos o notas. */
function focoPista() { A.foco = 'pista'; A.focoEditor = false; if (A.selClips.size) { A.selClips.clear(); pintar(); } }
/** Suprime las pistas elegidas sin preguntar: Ctrl+Z las recupera. Una carpeta se quita y sus pistas siguen en el proyecto. */
async function borrarPistas() {
  if (A.grab) return aviso('Detén la grabación antes de suprimir una pista.');
  const una = pista(A.selPista), ts = hayVarias() ? pistasSel() : una && una.id !== 'master' ? [una] : []; if (!ts.length) return; A.foco = null;
  // El estado de los plugins vive en el motor: se guarda antes, para que al deshacer vuelvan con los mismos ajustes
  if (motorEsNativo() && ts.some((t) => t.vsti || (t.inserts || []).some((x) => x?.tipo === 'vst'))) { await A.motor.estados(); if (ts.some((t) => pista(t.id) !== t)) return; }
  const racks = ts.filter((t) => t.tipo === 'rack'), otras = ts.filter((t) => t.tipo !== 'rack'), vis = pistasVista(false), i = vis.indexOf(otras[0]);
  if (racks.length && !otras.length) { for (const r of racks) quitarDelRack(r); return aviso('Instrumento quitado. Ctrl+Z lo recupera.', 2500); }
  antes(); for (const t of otras) if (t.tipo === 'carpeta') for (const h of hijas(t)) { if (t.carpeta) h.carpeta = t.carpeta; else delete h.carpeta; }
  const fuera = new Set(otras.map((t) => t.id)); if (A.editor && otras.some((t) => t.clips?.includes(A.editor.clip))) cerrarEditor(); A.P.pistas = A.P.pistas.filter((x) => !fuera.has(x.id));
  for (const x of [...A.P.pistas, ...(A.P.rack || [])]) { if (fuera.has(x.out)) x.out = 'master'; if (fuera.has(x.carpeta)) delete x.carpeta; x.envios = (x.envios || []).map((e) => (e && fuera.has(e.a) ? null : e)); }
  // Queda elegida la vecina, pero otro Supr no la borra: antes hay que tocarla
  const quedan = pistasVista(false); A.selPista = (quedan[Math.min(Math.max(i, 0), quedan.length - 1)] || A.P.pistas[0])?.id || null; A.selPistas = null; estructura();
  aviso((otras.length > 1 ? `${otras.length} pistas suprimidas` : otras[0].tipo === 'carpeta' ? 'Carpeta suprimida; sus pistas siguen' : `«${otras[0].nombre}» suprimida`) + '. Ctrl+Z lo deshace.', 2500);
}
function duplicarPista() {
  const t = pista(A.selPista); if (!t || t.id === 'master') return; antes();
  const c = JSON.parse(JSON.stringify(t)); c.id = uid(); c.nombre += ' (copia)';
  for (const cl of c.clips) { const viejo = cl.id; cl.id = uid(); if (A.proc.has(viejo)) A.proc.set(cl.id, A.proc.get(viejo)); }
  A.P.pistas.splice(A.P.pistas.indexOf(t) + 1, 0, c); A.selPista = c.id; estructura();
}

// ---------- importar ----------
async function importarAudio(ruta, pistaDestino, ini) {
  const r = await window.est.importar(A.dir, ruta);
  let buf; try { buf = await A.ctx.decodeAudioData(r.datos.buffer.slice(r.datos.byteOffset, r.datos.byteOffset + r.datos.byteLength)); } catch { aviso('No se pudo leer ese audio: ' + ruta.split(/[\\/]/).pop()); return null; }
  A.bufs.set(r.nombre, buf);
  const nombre = r.nombre.replace(/\.[^.]+$/, '');
  let t = pistaDestino && pistaDestino.tipo === 'audio' ? pistaDestino : null;
  if (!t) { t = nuevaPista('audio', nombre.slice(0, 40)); const i0 = A.P.pistas.findIndex((x) => x.tipo === 'grupo' || x.tipo === 'fx'); A.P.pistas.splice(i0 < 0 ? A.P.pistas.length : i0, 0, t); }
  const c = { id: uid(), archivo: r.nombre, nombre, ini: ini ?? A.cursor, off: 0, dur: buf.duration, gan: 0 }; t.clips.push(c); return { t, c };
}
/** mudo: sin preguntar por el tempo (lo usa el asistente) */
async function importarArchivos(rutas, pistaDestino, ini, mudo) {
  if (!rutas.length) return; antes(); let n = 0; const nuevos = [];
  for (const f of rutas) {
    estado(`Importando ${++n} de ${rutas.length}…`);
    if (/\.midi?$/i.test(f)) await importarMidi(f, ini);
    else { const r = await importarAudio(f, rutas.length === 1 ? pistaDestino : null, ini); if (r) { A.selPista = r.t.id; nuevos.push(r.c); } }
  }
  estado(''); estructura(); if (nuevos.length && !mudo) await importarTempo(nuevos);
}
/** Mide el tempo en otro hilo; si no se puede, aquí mismo. */
function tempoHilo(x, sr, dado) {
  return new Promise((ok) => {
    const aqui = () => setTimeout(() => ok(tempoDe(x, sr, dado)), 30); let w; try { w = new Worker(URL.createObjectURL(new Blob([[tempoAtaques, tempoPeriodo, tempoGolpes, tempoTramos, tempoFijo, tempoDe].join('\n') + `\nconst tempoMediana=${tempoMediana},TEMPO_ATAQUE=${TEMPO_ATAQUE};onmessage=({data:d})=>postMessage(tempoDe(d.x,d.sr,d.dado));`], { type: 'text/javascript' }))); } catch { return aqui(); }
    w.onmessage = (e) => { w.terminate(); ok(e.data); }; w.onerror = () => { w.terminate(); aqui(); }; w.postMessage({ x, sr, dado });
  });
}
/** El 1 del compás de un audio, para un encaje dado: qué golpe es y cuántos golpes tiene el compás. Se recuerda en g. */
function tempoCompas(g, e) { const n = Math.round(compas() * 2 ** e.k); if (Math.abs(compas() * 2 ** e.k - n) > 0.01 || n < 2 || g.r.suelto) return null; const u = ((g.unos ||= {})[n] ??= tempoUno(g.x, g.sr, g.r.golpes, n) || { i: 0, claro: false }); return { ...u, n }; }
/** Segundo del audio original que hay en un punto del evento, y al revés, con el warp que ya tenga */
const tempoOrigen = (c, s) => (c.warp?.length ? tempoPasa([[0, 0], ...c.warp.map((w) => [w.dst, w.src])], s) : s);
/** Audios recién importados (o el evento elegido, con «pedido»): si tienen tempo y no van con la grilla, pregunta si se ajustan. Se ajustan con marcadores de warp: el archivo no se toca y se puede deshacer. */
async function importarTempo(clips, pedido) {
  const archivo = A.archivo, P0 = A.P, l = clips.map((c) => ({ c, buf: A.bufs.get(c.archivo), dur: A.bufs.get(c.archivo)?.duration || 0 })).filter((q) => q.dur > 2.6 && q.dur < 1200); if (!l.length) return pedido && aviso('Este audio es demasiado corto o largo para medir el tempo.', 5000); const sigo = () => A.P === P0 && A.archivo === archivo;
  estado('Escuchando el tempo…'); const partes = []; for (const ids of tempoGrupos(l)) { const q = ids.map((i) => l[i]), m = tempoMono(q.map((a) => a.buf)), n = Math.max(0, ...q.map((a) => tempoNombre(a.c.nombre))); let r = await tempoHilo(m.x, m.sr); if (n && (!r || r.confianza < 0.3)) r = tempoDado(await tempoHilo(m.x, m.sr, n), n); if (!sigo()) return estado(''); if (r && r.confianza >= (pedido ? 0.12 : TEMPO_CLARO)) partes.push({ q, r, ...m, dur: q[0].dur }); }
  estado(''); if (pedido && !partes.length) return aviso('No encuentro un pulso claro en este audio.', 5000);
  // Dónde debe empezar el audio original para que su 1 caiga en un compás; si el 1 no está claro, para que sus golpes caigan en los tiempos
  const bpm = A.P.bpm, enc = (g, k = g.k) => tempoEncaje(g.r, g.dur, bpm, k), inicio = (c, s1) => c.ini * s1 - tempoOrigen(c, c.off || 0), sitio = (g, e, s1, u) => { const uno = u != null && u >= 0; return tempoSitio(inicio(g.q[0].c, s1), uno ? tempoPasa(e.pts, g.r.golpes[u]) : e.golpe, uno ? s1 * compas() : s1, g.x, g.sr, e.razon); };
  const pend = partes.filter((g) => { const e = enc(g), u = tempoCompas(g, e), s1 = 60 / bpm; return pedido || !g.r.fijo || Math.abs(e.razon - 1) * g.dur > 0.012 || Math.abs(sitio(g, e, s1, u?.claro ? u.i : null) - inicio(g.q[0].c, s1)) > 0.02; }); if (!pend.length) return;
  const solo = pedido || (pend.length === 1 && partes.length === 1 && !A.P.pistas.some((t) => t.clips?.some((c) => !clips.includes(c)))), campos = [{ tipo: 'nota', etiqueta: `El proyecto va a ${tempoCifra(bpm)} BPM.` }];
  pend.forEach((g, i) => { const e = enc(g), u = tempoCompas(g, e), lg = Math.log2(g.r.bpm / bpm), dudo = Math.abs(Math.abs(lg - Math.floor(lg)) - 0.5) < 0.16; campos.push({ tipo: 'nota', etiqueta: `«${g.q.length > 1 ? g.q.map((a) => a.c.nombre).join('», «') : g.q[0].c.nombre}»: ${g.r.confianza < TEMPO_CLARO ? 'creo que va a este tempo, pero no es muy claro' : g.r.fijo ? 'el tempo es estable' : 'el tempo varía un poco y sigo sus golpes'}. ${tempoCambio(e.razon, g.dur)}` }, { id: 'b' + i, etiqueta: 'Su tempo (BPM)', tipo: 'num', valor: Math.round(e.va * 100) / 100, min: 30, max: 300, paso: 0.01 },
    { id: 'q' + i, etiqueta: 'Qué hago', tipo: 'sel', valor: pedido ? 'proy' : String(e.k), opciones: [...(dudo ? [{ v: String(Math.ceil(lg)), t: `Ajustarlo a ${tempoCifra(bpm)} (más rápido)` }, { v: String(Math.floor(lg)), t: `Ajustarlo a ${tempoCifra(bpm)} (más lento)` }] : [{ v: String(e.k), t: `Ajustarlo a ${tempoCifra(bpm)} BPM` }]), { v: 'no', t: 'Dejarlo como está' }, ...(solo ? [{ v: 'proy', t: g.r.fijo ? 'Poner el proyecto a su tempo' : 'Poner el proyecto a su tempo medio y ajustar sus golpes' }] : [])] });
    if (u) campos.push({ id: 'u' + i, etiqueta: 'El 1 del compás', tipo: 'sel', valor: u.claro ? String(u.i) : '-1', opciones: [...Array.from({ length: Math.min(u.n, 16) }, (_, j) => ({ v: String(j), t: `En ${g.r.golpes[j].toFixed(2).replace('.', ',')} s${j === u.i ? (u.claro ? ' (detectado)' : ' (posible)') : ''}` })), { v: '-1', t: 'No lo sé: solo ajusta los tiempos' }] }); });
  const v = await dialogo(pedido ? 'Tempo detectado' : 'Tempo del audio importado', campos, 'Aceptar'); if (!v || !sigo()) return; let hubo = false;
  for (const [i, g] of pend.entries()) {
    const m = v['q' + i], b = v['b' + i], e0 = enc(g), u0 = tempoCompas(g, e0); if (m === 'no') continue; let k = +m, manual = Math.abs(b - Math.round(e0.va * 100) / 100) > 0.004 && b >= 30 && b <= 300; if (manual) { estado('Escuchando el tempo…'); g.r = tempoDado(await tempoHilo(g.x, g.sr, b), b); g.unos = null; estado(''); if (!sigo()) return; k = undefined; }
    const inis = g.q.map(({ c }) => inicio(c, 60 / A.P.bpm)); if (!hubo) { antes(); hubo = true; } if (m === 'proy') { A.P.bpm = Math.round((manual ? b : e0.va) * 1000) / 1000; k = undefined; } const bp = A.P.bpm, s1 = 60 / bp, e = tempoEncaje(g.r, g.dur, bp, k), cambia = !g.r.fijo || Math.abs(e.razon - 1) * g.dur > 0.012;
    // El 1 que se eligió vale si los golpes son los mismos; si cambió la escala (el doble, la mitad) o el tempo a mano, se vuelve a buscar
    const u1 = tempoCompas(g, e), eleg = !u1 ? -1 : !manual && u0 && u1.n === u0.n && v['u' + i] != null ? +v['u' + i] : u1.claro ? u1.i : -1;
    for (const [j, { c }] of g.q.entries()) {
      const c2 = clip(c.id); if (!c2) continue; const off0 = c2.off || 0, a0 = tempoOrigen(c2, off0), z0 = tempoOrigen(c2, off0 + c2.dur), uno = eleg >= 0, sit = g.r.suelto ? inis[0] : tempoSitio(inis[0], uno ? tempoPasa(e.pts, g.r.golpes[eleg]) : e.golpe, uno ? s1 * compas() : s1, a0 > 0.001 ? new Float32Array(1) : g.x, g.sr, e.razon);
      if (cambia) { estado('Ajustando el tempo…'); c2.warp = e.pts.slice(1).map(([src, dst]) => ({ src, dst })); c2.off = 0; c2.dur = e.pts.at(-1)[1]; c2.bpmOrig = Math.round((g.r.dado || e.va) * 100) / 100; await reprocesar(c2, true); if (!sigo()) return estado(''); }
      else if (c2.warp?.length) { delete c2.warp; delete c2.bpmOrig; await reprocesar(c2, true); if (!sigo()) return estado(''); }
      // Se respeta el recorte que tuviera el evento
      const pasa = (s) => (cambia ? tempoPasa(e.pts, s) : s), tope = bufDe(c2)?.duration ?? Infinity; c2.off = pasa(a0); c2.dur = Math.min(pasa(z0), tope) - c2.off; let ini = sit + (inis[j] - inis[0]) + c2.off; if (ini < 0) { c2.off -= ini; c2.dur += ini; ini = 0; } c2.ini = ini / s1;
    }
  }
  estado(''); if (hubo) { estructura(); reiniciarSiSuena(); aviso('Listo: va con la grilla.', 3000); }
}
async function importarMidi(ruta, ini, bpmOrigen, warp) {
  const d = await window.est.leerArchivo(ruta); let m; try { m = leerMidi(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength)); } catch (e) { aviso(e.message); return; }
  const esc = bpmOrigen ? A.P.bpm / bpmOrigen : 1;   // si viene de audio con otro tempo, se conserva su duración real
  if (!A.P.pistas.some((t) => t.clips.length) && m.bpm && !bpmOrigen) A.P.bpm = m.bpm;
  for (const p of m.pistas) {
    const t = nuevaPista('inst', (p.nombre || ruta.split(/[\\/]/).pop().replace(/\.midi?$/i, '')).slice(0, 40));
    const pasa = warp && bpmOrigen ? (b) => beat(srcADst(warp, b * 60 / bpmOrigen)) : (b) => b * esc, notas = p.notas.map((n) => ({ t: pasa(n.t), d: Math.max(0.02, pasa(n.t + n.d) - pasa(n.t)), n: n.n, v: n.v })), fin = Math.max(...notas.map((n) => n.t + n.d));
    t.clips.push({ id: uid(), nombre: t.nombre, ini: ini ?? 0, len: Math.ceil(fin / compas()) * compas() || compas(), notas });
    const i0 = A.P.pistas.findIndex((x) => x.tipo === 'grupo' || x.tipo === 'fx'); A.P.pistas.splice(i0 < 0 ? A.P.pistas.length : i0, 0, t); A.selPista = t.id;
  }
}

// ---------- transporte ----------
function play(desde) { A.ctx.resume(); if (desde != null) A.cursor = desde; A.inicioPlay = A.cursor; A.motor.play(A.cursor); bucle(); pintarTransporte(); }
function stop() {
  if (A.grab) return pararGrabacion();
  if (A.motor.sonando) { A.motor.stop(); A.cursor = A.motor.b0; } else A.cursor = A.cursor === A.inicioPlay ? 0 : (A.inicioPlay ?? 0);   // segundo «stop»: vuelve al punto de inicio
  pintarTransporte(); pintar();
}
function alternarPlay() { if (A.motor.sonando || A.grab) stop(); else play(); }
function irA(b) { A.cursor = Math.max(0, b); if (A.motor.sonando && !A.grab) A.motor.play(A.cursor); else A.motor.b0 = A.cursor; pintarTransporte(); pintar(); }
let rafBucle = 0;
function bucle() {
  cancelAnimationFrame(rafBucle);
  const paso = () => {
    if (!A.motor.sonando) { pintarMedidores(); return; }
    let p = A.motor.posBeat();
    if (A.loc.ciclo && !A.grab && A.loc.r > A.loc.l && p >= A.loc.r) { A.motor.play(A.loc.l); p = A.loc.l; }
    A.cursor = p; escribirAuto(p);
    const ancho = $('lienzo').clientWidth / A.zoom; if (seguirOn() && (p > A.scrollX + ancho * 0.95 || p < A.scrollX)) A.scrollX = Math.max(0, p - ancho * 0.1);   // la vista sigue al cursor
    if (!A.grab && !A.loc.ciclo && p > finProyecto(A.P) + compas() * 8) { stop(); return; }
    pintarTransporte(true); pintarMedidores(); seguirAuto(p); pintar(); rafBucle = requestAnimationFrame(paso);
  };
  rafBucle = requestAnimationFrame(paso);
}

// ---------- automatización: escribir (W) y seguir en pantalla (R) ----------
const tocando = new Map();   // 'idPista|param' → valor mientras el usuario mueve un control
function tocar(t, param, v) { if (t.auto[param]?.escribir && A.motor.sonando) tocando.set(t.id + '|' + param, { t, param, v, ult: -1 }); }
function soltar(t, param) { tocando.delete(t.id + '|' + param); }
function escribirAuto(p) {
  for (const o of tocando.values()) {
    const a = o.t.auto[o.param]; if (!a) continue; if (o.ult < 0) { antes(); o.ini = p; }
    if (p - o.ult < 0.06 && o.ult >= 0) continue;
    a.puntos = a.puntos.filter((x) => x.t < o.ini - 1e-6 || x.t > p + 0.05); a.puntos.push({ t: p, v: o.v }); a.puntos.sort((x, y) => x.t - y.t); a.leer = true; o.ult = p;
  }
}
function seguirAuto() { /* los controles visibles se actualizan en pintarMedidores (mezcla.js) */ }
function valorActual(t, param) {
  const a = t.auto[param]; if (a && a.leer && a.puntos.length && A.motor.sonando && !tocando.has(t.id + '|' + param)) return valorAuto(a.puntos, A.cursor);
  return param === 'vol' ? t.vol : param === 'pan' ? t.pan : t.envios[+param.slice(3)]?.nivel ?? -60;
}

// ---------- entrada de audio, monitorización y grabación ----------
let flujo = null, fuenteEntrada = null, nodoGrab = null, monitores = [];
async function abrirEntrada() {
  if (flujo) return true;
  try {
    flujo = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: A.aj.entrada ? { exact: A.aj.entrada } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 } });
    fuenteEntrada = A.ctx.createMediaStreamSource(flujo); nodoGrab = new AudioWorkletNode(A.ctx, 'grabador', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 2, channelCountMode: 'explicit' }); fuenteEntrada.connect(nodoGrab); return true;
  } catch (e) { flujo = null; aviso('No se pudo abrir la entrada de audio: ' + e.message + '. Revisa Estudio → Configuración de estudio.'); return false; }
}
function cerrarEntrada() { for (const m of monitores) try { m.disconnect(); } catch {} monitores = []; if (flujo) { flujo.getTracks().forEach((t) => t.stop()); try { fuenteEntrada.disconnect(); } catch {} } flujo = fuenteEntrada = nodoGrab = null; }
/** Escuchar la entrada a través del canal (botón de monitor de la pista). */
async function conectarMonitores() {
  if (motorEsNativo()) { for (const t of A.P.pistas) if (t.tipo === 'audio') A.motor.orden({ cmd: 'mezcla', id: t.id, monitor: !!t.monitor, entrada: t.entrada || 'l' }); return; }   // el motor nativo monitoriza por sí mismo
  for (const m of monitores) try { m.disconnect(); } catch {} monitores = [];
  const con = A.P.pistas.filter((t) => t.tipo === 'audio' && t.monitor);
  if (!con.length) { if (!A.grab && !A.P.pistas.some((t) => t.arm && t.tipo === 'audio')) cerrarEntrada(); return; }
  if (!(await abrirEntrada())) return;
  for (const t of con) { const s = A.motor.tiras.get(t.id); if (!s) continue; const g = A.ctx.createGain(); if (t.entrada === 'st') fuenteEntrada.connect(g); else { const sp = A.ctx.createChannelSplitter(2); fuenteEntrada.connect(sp); sp.connect(g, t.entrada === 'r' ? 1 : 0); monitores.push(sp); } g.connect(s.in); monitores.push(g); }
}
// Motor interno: nivel de la entrada y picos de la toma (100 por segundo), sacados de cada bloque capturado
function medirTrozo(g, ch) {
  const [l, r] = ch, paso = Math.max(1, Math.round(A.ctx.sampleRate / 100)); let ml = 0, mr = 0, ac = g.picoAc || 0, n = g.picoN || 0;
  for (let i = 0; i < l.length; i++) { const a = l[i] < 0 ? -l[i] : l[i], b = r[i] < 0 ? -r[i] : r[i]; if (a > ml) ml = a; if (b > mr) mr = b; const m = a > b ? a : b; if (m > ac) ac = m; if (++n >= paso) { g.picos.push(ac); ac = 0; n = 0; } }
  g.picoAc = ac; g.picoN = n; g.nivel = [Math.max(ml, g.nivel[0] * 0.5), Math.max(mr, g.nivel[1] * 0.5)];
}
/** Nivel de la entrada que se graba en una pista ([izq, der]), o nulo si esa pista no graba audio. */
function nivelGrabando(id) {
  const g = A.grab, t = g && g.audio.find((q) => q.id === id); if (!t) return null; const [l, r] = g.nivel;
  return motorEsNativo() || t.entrada === 'st' ? [l, r] : t.entrada === 'r' ? [r, r] : [l, l];
}
async function grabar() {
  if (A.grab) return pararGrabacion();
  let armadas = A.P.pistas.filter((t) => t.arm && (t.tipo === 'audio' || t.tipo === 'inst'));
  if (!armadas.length) { const t = pista(A.selPista); if (t && (t.tipo === 'audio' || t.tipo === 'inst')) { t.arm = true; armadas = [t]; pintarCabeceras(); } else return aviso('Activa el botón de grabación (●) en una pista de audio o de instrumento.'); }
  const audio = armadas.filter((t) => t.tipo === 'audio');
  await A.ctx.resume();
  const nat = motorEsNativo(); let tomaNativa = null;
  if (audio.length && !nat && !(await abrirEntrada())) return;
  if (A.motor.sonando) A.motor.stop();
  if (audio.length && nat) { await A.motor.enviarYa(); const r = await window.est.motorOrden({ cmd: 'grabar', dir: A.dir, nombre: `${audio[0].nombre}_${String(audio[0].clips.length + 1).padStart(2, '0')}.wav`, canales: audio[0].entrada || 'st' }); if (!r.ok) return aviso('No se pudo preparar la grabación: ' + (r.error || '')); tomaNativa = r.archivo; }
  A.grab = { b0: A.cursor, trozos: [], picos: [], nivel: [0, 0], audio, inst: armadas.filter((t) => t.tipo === 'inst'), notas: [], abiertas: {}, tomaNativa };
  if (audio.length && !nat) { nodoGrab.port.onmessage = (e) => { if (e.data.fin) A.grab?.fin?.(); else if (A.grab) { A.grab.trozos.push(e.data); medirTrozo(A.grab, e.data.ch); } }; nodoGrab.port.postMessage('on'); }
  play(A.cursor); A.grab.t0 = A.motor.t0; pintarTransporte();
}
async function pararGrabacion() {
  const g = A.grab; if (!g) return; const fin = A.motor.posBeat(); A.motor.stop(); A.cursor = fin;
  if (g.tomaNativa) {
    // El motor nativo cierra el archivo al parar y dice cuánta latencia compensar
    const e = await new Promise((r) => { MotorNativo.alGrabado = (x) => { MotorNativo.alGrabado = null; r(x); }; setTimeout(() => { if (MotorNativo.alGrabado) { MotorNativo.alGrabado = null; r(null); } }, 4000); });
    A.grab = null; antes();
    try { const d = await window.est.leerAudio(A.dir, g.tomaNativa), buf = d && await A.ctx.decodeAudioData(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength)), lat = Math.min(0.5, e?.latencia || 0);
      if (buf && buf.duration - lat > 0.05) { A.bufs.set(g.tomaNativa, buf); for (const t of g.audio) t.clips.push({ id: uid(), archivo: g.tomaNativa, nombre: g.tomaNativa.replace(/\.wav$/, ''), ini: g.b0, off: lat, dur: buf.duration - lat, gan: 0 }); } else aviso('La grabación quedó vacía. Revisa la entrada en Estudio → Configuración de estudio.', 8000);
    } catch (x) { aviso('No se pudo leer la grabación: ' + x.message, 7000); }
  } else {
  if (g.audio.length) { await new Promise((r) => { g.fin = r; nodoGrab.port.postMessage('off'); setTimeout(r, 500); }); }
  A.grab = null; antes(); }
  if (g.audio.length && g.trozos.length) {
    const sr = A.ctx.sampleRate, total = g.trozos.reduce((s, x) => s + x.ch[0].length, 0);
    // Se descarta lo capturado antes de arrancar y se compensa la latencia de entrada y salida
    const lat = (A.aj.latGrab ?? Math.round(((A.ctx.outputLatency || 0) + (A.ctx.baseLatency || 0)) * 1000)) / 1000;
    const salto = clamp(Math.round((g.t0 - g.trozos[0].t + lat) * sr), 0, total), n = total - salto;
    if (n > sr * 0.05) {
      const L = new Float32Array(total), R = new Float32Array(total); let o = 0; for (const x of g.trozos) { L.set(x.ch[0], o); R.set(x.ch[1], o); o += x.ch[0].length; }
      for (const t of g.audio) {
        const mono = t.entrada !== 'st', buf = new AudioBuffer({ numberOfChannels: mono ? 1 : 2, length: n, sampleRate: sr });
        if (mono) buf.copyToChannel((t.entrada === 'r' ? R : L).subarray(salto), 0); else { buf.copyToChannel(L.subarray(salto), 0); buf.copyToChannel(R.subarray(salto), 1); }
        const tomas = t.clips.length + 1, nombre = await window.est.escribirAudio(A.dir, `${t.nombre}_${String(tomas).padStart(2, '0')}.wav`, aWav(buf, 24));
        A.bufs.set(nombre, buf); t.clips.push({ id: uid(), archivo: nombre, nombre: nombre.replace(/\.wav$/, ''), ini: g.b0, off: 0, dur: buf.duration, gan: 0 });
      }
    }
  }
  if (g.inst.length && g.notas.length) for (const t of g.inst) { const ini = Math.floor(g.b0 / compas()) * compas(), len = Math.max(compas(), Math.ceil((fin - ini) / compas()) * compas()); t.clips.push({ id: uid(), nombre: t.nombre, ini, len, notas: g.notas.map((n) => ({ t: n.t - ini, d: Math.max(0.05, n.d ?? fin - n.t), n: n.n, v: n.v })) }); }
  conectarMonitores(); todo();
}

// ---------- teclado MIDI ----------
const sonandoMidi = new Map();
function notaMidi(on, n, v) {
  const dest = A.P.pistas.filter((t) => t.tipo === 'inst' && (t.arm || t.monitor)); const t0 = pista(A.selPista); if (!dest.length && t0?.tipo === 'inst') dest.push(t0);
  if (motorEsNativo()) for (const t of dest) window.est.motorOrden({ cmd: 'midi', pista: t.id, on, n, v });
  if (on) { A.ctx.resume(); sonandoMidi.set(n, dest.map((t) => A.motor.tiras.get(t.id)?.sinte?.on(n, v, A.ctx.currentTime))); if (A.grab && A.grab.inst.length) { const o = { t: A.motor.posBeat(), n, v, d: null }; A.grab.notas.push(o); A.grab.abiertas[n] = o; } }
  else { (sonandoMidi.get(n) || []).forEach((h) => h?.off(A.ctx.currentTime)); sonandoMidi.delete(n); const o = A.grab?.abiertas[n]; if (o) { o.d = A.motor.posBeat() - o.t; delete A.grab.abiertas[n]; } }
}
async function iniciarMidi() {
  try { const m = await navigator.requestMIDIAccess(); const enganchar = () => { for (const e of m.inputs.values()) e.onmidimessage = (ev) => { const [s, n, v] = ev.data, tipo = s & 0xf0; if (s < 0xf0) movilActivo(); if (tipo === 0x90 && v > 0) notaMidi(true, n, v); else if (tipo === 0x80 || tipo === 0x90) notaMidi(false, n, 0); }; }; enganchar(); m.onstatechange = enganchar; } catch { /* sin MIDI */ }
}

// ---------- exportar ----------
async function exportarMezcla() {
  if (!A.P.pistas.some((t) => t.clips.length)) return aviso('El proyecto está vacío.');
  const usarLoc = A.loc.r > A.loc.l && A.loc.ciclo;
  const v = await dialogo('Exportar mezcla de audio', [{ id: 'rango', etiqueta: 'Qué exportar', tipo: 'sel', valor: usarLoc ? 'loc' : 'todo', opciones: [{ v: 'todo', t: 'Todo el proyecto' }, { v: 'loc', t: 'Entre los localizadores' }] }, { id: 'bits', etiqueta: 'Formato', tipo: 'sel', valor: '24', opciones: [{ v: '16', t: 'WAV 16 bits' }, { v: '24', t: 'WAV 24 bits' }, { v: '32', t: 'WAV 32 bits flotante' }] }], 'Exportar'); if (!v) return;
  if (motorEsNativo()) { const f = await window.est.exportarRuta(A.P.nombre); if (!f) return; estado('Exportando la mezcla…'); await A.motor.exportar(v.rango === 'loc' ? A.loc.l : 0, v.rango === 'loc' ? A.loc.r : finProyecto(A.P) + 4, f); estado(''); window.est.mostrarArchivo(f); return aviso('Mezcla exportada (WAV de 24 bits).'); }
  estado('Exportando la mezcla…'); await new Promise((r) => setTimeout(r, 30));
  const buf = await mezclar(JSON.parse(JSON.stringify(A.P)), A.bufs, A.proc, A.ctx.sampleRate, v.rango === 'loc' ? A.loc.l : 0, v.rango === 'loc' ? A.loc.r : null);
  estado(''); const f = await window.est.exportar(aWav(buf, +v.bits), A.P.nombre); if (f) aviso('Mezcla exportada.');
}

// ---------- IA: separar en pistas y convertir a MIDI con el motor de Separador ----------
let trabajoIA = null;
async function ordenIA(orden) {
  const c = clip([...A.selClips][0]), t = c && pistaDeClip(c.id); if (!c || t.tipo !== 'audio') return aviso('Selecciona antes un evento de audio.');
  if (trabajoIA) return aviso('Ya hay un proceso de IA en marcha.');
  let extra = {};
  if (orden === 'separar') { const v = await dialogo('Separar en pistas (IA)', [{ id: 'modo', etiqueta: 'Pistas', tipo: 'sel', valor: '6', opciones: [{ v: '6', t: '6 pistas: voz, batería, bajo, guitarra, piano y otros' }, { v: 'voz', t: '6 pistas + voz principal y coros' }, { v: 'todo', t: 'Todo: + coros + batería por piezas' }] }, { id: 'n', tipo: 'nota', etiqueta: 'Se separa el archivo completo del evento. Tarda uno o dos minutos con gráfica.' }], 'Separar'); if (!v) return; extra = { coros: v.modo !== '6', bateria: v.modo === 'todo' }; }
  const r = await lanzarSeparador(c, t, orden, extra); if (!r.ok) aviso(r.error, 9000);
}
// Lanza el motor de Separador sobre un evento de audio, sin diálogos (lo usan el menú IA y el asistente)
async function lanzarSeparador(c, t, orden, extra = {}) {
  if (trabajoIA) return { ok: false, error: 'Ya hay un proceso de IA en marcha.' };
  const r = await window.est.sepOrden({ orden, dir: A.dir, archivo: c.archivo, ...extra }); if (!r.ok) return r;
  trabajoIA = { orden, clip: c.id, pista: t.id, virtual: c.id ? null : c }; iaProgreso(orden === 'separar' ? 'Separando en pistas' : 'Convirtiendo a MIDI'); return { ok: true };
}
// Cartel fijo mientras trabaja la IA: qué hace, el porcentaje y el tiempo que lleva. Así se ve que sigue viva.
const IAP = { el: null, t0: 0, iv: 0, texto: '', pct: null };
function iaProgreso(texto, pct) {
  if (!IAP.el) { IAP.el = el('div', { class: 'iaProg' }, el('div', { class: 'iaProgT' }), el('div', { class: 'iaProgB' }, el('i')), el('button', { text: 'Cancelar', title: 'Detiene el motor de separación', onclick: () => (trabajoIA?.cancela ? trabajoIA.cancela() : window.est.sepOrden({ orden: 'cancelar' })) })); document.body.append(IAP.el); IAP.t0 = Date.now(); IAP.iv = setInterval(() => iaProgreso(), 1000); }
  if (texto != null) { IAP.texto = texto; IAP.pct = null; } if (pct != null) IAP.pct = pct;
  const s = Math.floor((Date.now() - IAP.t0) / 1000); IAP.el.firstChild.textContent = `IA: ${IAP.texto}${IAP.pct != null ? ` · ${IAP.pct} %` : ''} · ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  IAP.el.children[1].firstChild.style.width = (IAP.pct ?? 0) + '%'; IAP.el.children[1].classList.toggle('sinPct', IAP.pct == null);
}
function iaProgresoFin() { clearInterval(IAP.iv); IAP.el?.remove(); IAP.el = null; estado(''); }
window.est.al('sep', async (e) => {
  if (!trabajoIA) return; if (trabajoIA.orden === 'kit') return kitEvento(e); const c = trabajoIA.virtual || clip(trabajoIA.clip);   // virtual: un tramo mezclado a un archivo, sin evento propio
  if (e.evento === 'progreso') { if (e.texto) iaProgreso(e.texto + (e.pasos > 1 ? ` (paso ${e.paso} de ${e.pasos})` : '')); }
  else if (e.evento === 'porcentaje') iaProgreso(null, e.valor);
  else if (e.evento === 'hecho' && c) {
    const tr = trabajoIA; trabajoIA = null; iaProgreso('Colocando las pistas en el proyecto');
    try {
      antes(); const carpeta = e.carpeta.split(/[\\/]/).pop(), origen = pista(tr.pista), nombre = (origen?.nombre || c.nombre || 'Audio').slice(0, 28);
      // Las pistas nuevas van en una carpeta con el nombre del canal separado, justo debajo de ese canal, y salen por un grupo con el mismo nombre
      const cp = nuevaPista('carpeta', nombre + ' · pistas', { color: origen?.color || '#8b8b99' }); cp.alto = 40; const g = nuevaPista('grupo', nombre + ' · pistas'); g.carpeta = cp.id;
      const COL = { Voz: '#f472b6', Bateria: '#fbbf24', Bajo: '#60a5fa', Guitarra: '#fb923c', Piano: '#a78bfa', Otros: '#34d399' }, nuevas = [], fallos = [];
      for (const p of e.pistas) {
        const rel = carpeta + '/' + p.archivo.split(/[\\/]/).pop(), d = await window.est.leerAudio(A.dir, rel); if (!d) { fallos.push(p.nombre); continue; }
        const buf = await A.ctx.decodeAudioData(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength)); A.bufs.set(rel, buf);
        const base = p.nombre.startsWith('Bateria') ? 'Bateria' : p.nombre === 'Voz principal' || p.nombre === 'Coros' ? 'Voz' : p.nombre;
        const t = nuevaPista('audio', p.nombre.replace('Bateria', 'Batería'), { out: g.id, color: COL[base] || '#94a3b8' });
        // Se separa el archivo original: si el evento estaba ajustado al tempo (o con AudioWarp), cada pista lleva el mismo ajuste y sigue en la rejilla
        const q = { id: uid(), archivo: rel, nombre: t.nombre, ini: c.ini, off: c.off, dur: c.dur, gan: 0 }; if (c.warp?.length) { q.warp = JSON.parse(JSON.stringify(c.warp)); if (c.bpmOrig) q.bpmOrig = c.bpmOrig; iaProgreso(`Ajustando el tempo de «${t.nombre}»`); await reprocesar(q, true); }
        q.dur = Math.min(c.dur, bufDe(q).duration - c.off); t.clips.push(q); t.carpeta = cp.id; nuevas.push(t);
      }
      if (!nuevas.length) throw new Error('el motor terminó, pero no encuentro los archivos separados en la carpeta del proyecto.');
      let en = origen ? A.P.pistas.indexOf(origen) + 1 : A.P.pistas.length; if (origen?.tipo === 'carpeta') en = A.P.pistas.length;
      A.P.pistas.splice(en, 0, cp, ...nuevas, g);
      if (origen) origen.mute = true; A.motor.aplicarMute?.(); iaProgresoFin(); estructura();
      aviso(`Separado en ${nuevas.length} pistas (${Math.round(e.segundos)} s), dentro de la carpeta «${cp.nombre}». La pista original queda enmudecida.` + (fallos.length ? ' No se pudo leer: ' + fallos.join(', ') + '.' : ''), 9000);
    } catch (x) { iaProgresoFin(); aviso('IA: no se pudieron colocar las pistas: ' + x.message, 12000); }
  }
  else if (e.evento === 'midi' && e.estado === 'hecho' && c) { trabajoIA = null; try { antes(); await importarMidi(e.midi, c.ini - beat(c.off), e.bpm, c.warp?.length ? mapaWarp(c, A.bufs.get(c.archivo)?.duration || 0) : null); iaProgresoFin(); aviso(`MIDI creado: ${e.notas} notas.`); estructura(); } catch (x) { iaProgresoFin(); aviso('IA: no se pudo importar el MIDI: ' + x.message, 12000); } }
  else if (e.evento === 'midi' && e.estado === 'procesando') { if (e.texto) iaProgreso(e.texto); }
  else if (e.evento === 'error' || (e.evento === 'midi' && e.estado === 'error') || e.evento === 'caido') { trabajoIA = null; iaProgresoFin(); aviso('IA: ' + (e.texto || 'el motor se ha cerrado.'), 15000); }
});

// ---------- edición de eventos (comunes al arreglo y a los menús) ----------
/** Edición en grupo: al tocar un evento de una pista cuyo grupo tiene «=» activo, se incluyen los eventos gemelos de las otras pistas del grupo. */
function conGrupo(ids) {
  const res = new Set(ids);
  for (const id of ids) {
    const t = pistaDeClip(id), g = t && pista(t.out); if (!g || g.tipo !== 'grupo' || !g.edGrupo) continue; const c = clip(id), l = largoClip(t, c);
    for (const h of A.P.pistas) if (h !== t && h.out === g.id) for (const x of h.clips) if (Math.abs(x.ini - c.ini) < 0.02 && Math.abs(largoClip(h, x) - l) < 0.02) res.add(x.id);
  }
  return res;
}
// ---------- animación mientras la IA trabaja sobre un tramo ----------
let obraRaf = 0;
/** Marca el tramo (y las pistas, o null para todas) sobre el que trabaja la IA. Sin argumentos, lo apaga. */
function iaObra(pistas, ini, fin) {
  A.iaObra = pistas === undefined || !(fin > ini) ? null : { pistas: pistas && pistas.length ? pistas : null, ini, fin };
  const paso = () => { obraRaf = 0; if (!A.iaObra) { pintar(); return; } dibujarArreglo(); obraRaf = requestAnimationFrame(paso); };
  if (A.iaObra) { if (!obraRaf) obraRaf = requestAnimationFrame(paso); } else pintar();
}
// ---------- capas: el historial de una pista. Lo que la IA sustituye no se borra: baja a una capa. Solo suena lo que está en la pista (arriba). ----------
/** Saca de la pista lo que hay entre ini y fin (negras) y lo guarda como capa. Devuelve la capa, o null si no había nada. */
function capaGuardar(t, ini, fin, nombre) {
  for (const c of [...t.clips]) dividirClip(t, c, ini); for (const c of [...t.clips]) dividirClip(t, c, fin);
  const dentro = t.clips.filter((c) => c.ini >= ini - 0.001 && c.ini + largoClip(t, c) <= fin + 0.001); if (!dentro.length) return null;
  t.clips = t.clips.filter((c) => !dentro.includes(c)); for (const c of dentro) A.selClips.delete(c.id);
  const capa = { id: uid(), nombre: String(nombre || dentro[0].nombre || 'Anterior').slice(0, 60), ini, fin, clips: dentro };
  (t.capas ||= []).unshift(capa); if (t.capas.length > 12) t.capas.length = 12; t.capasVis = true; return capa;
}
/** Sube una capa: sus eventos vuelven a la pista y lo que sonaba en ese tramo baja a ocupar su sitio. */
function capaUsar(t, capa) {
  antes(); const i = t.capas.indexOf(capa); if (i < 0) return; t.capas.splice(i, 1);
  const actual = capaGuardar(t, capa.ini, capa.fin, null); if (actual) { t.capas.splice(t.capas.indexOf(actual), 1); t.capas.splice(i, 0, actual); }
  t.clips.push(...capa.clips); A.selPista = t.id; A.selClips = new Set(capa.clips.map((c) => c.id)); if (!t.capas.length) t.capasVis = false; estructura();
}
let capaSon = null;
/** Escucha previa de una capa de audio, sin tocar el proyecto. */
function capaEscuchar(t, k) {
  if (capaSon) { const mismo = capaSon.k === k; capaSon.forEach((s) => { try { s.stop(); } catch {} }); capaSon = null; if (mismo) return; }
  if (A.motor.sonando) stop(); A.ctx.resume(); const neg = 60 / A.P.bpm, t0 = A.ctx.currentTime + 0.05, fs = [];
  for (const c of k.clips) { const b = bufDe(c); if (!b) continue; const s = A.ctx.createBufferSource(), g = A.ctx.createGain(); s.buffer = b; g.gain.value = dbAGan((c.gan || 0) + Math.min(0, t.vol || 0)); s.connect(g).connect(A.ctx.destination); s.start(t0 + Math.max(0, (c.ini - k.ini) * neg), c.off, c.dur); fs.push(s); }
  fs.k = k; capaSon = fs; if (fs.length) fs[fs.length - 1].onended = () => { if (capaSon === fs) capaSon = null; };
}
function capaBorrar(t, capa) { antes(); t.capas = t.capas.filter((k) => k !== capa); if (!t.capas.length) t.capasVis = false; todo(); }
function dividirClip(t, c, b) {
  const l = largoClip(t, c); if (b <= c.ini + 0.001 || b >= c.ini + l - 0.001) return null;
  const d = JSON.parse(JSON.stringify(c)); d.id = uid(); d.ini = b;
  if (t.tipo === 'audio') { const s = seg(b - c.ini); d.off = c.off + s; d.dur = c.dur - s; c.dur = s; d.fin = 0; c.fout = 0; if (A.proc.has(c.id)) A.proc.set(d.id, A.proc.get(c.id)); }
  else { d.len = l - (b - c.ini); c.len = b - c.ini; d.notas = c.notas.filter((n) => n.t >= c.len).map((n) => ({ ...n, t: n.t - c.len })); c.notas = c.notas.filter((n) => n.t < c.len); }
  t.clips.push(d); return d;
}
function dividirEn(b, ids) {
  const sel = ids || (A.selClips.size ? conGrupo(A.selClips) : new Set(A.P.pistas.flatMap((t) => t.clips.map((c) => c.id)))); let hecho = false;
  for (const id of sel) { const t = pistaDeClip(id), c = clip(id); if (!c) continue; const l = largoClip(t, c); if (b > c.ini + 0.001 && b < c.ini + l - 0.001) { if (!hecho) { antes(); hecho = true; } dividirClip(t, c, b); } }
  if (hecho) { reiniciarSiSuena(); pintar(); }
}
/** Fundido cruzado (X): entre cada par de eventos de audio seleccionados que se pisan en la misma pista. El primero sale mientras entra el segundo,
 *  a lo largo de todo el tramo en que coinciden. Si solo se tocan, se alargan un poco (si hay audio de sobra) para que haya dónde cruzar. */
function fundidoCruzado() {
  const neg = 60 / A.P.bpm, MIN = 0.06; let n = 0, tocan = 0, hecho = false; const paso = () => { if (!hecho) { antes(); hecho = true; } };
  for (const t of A.P.pistas) { if (t.tipo !== 'audio') continue; const cs = t.clips.filter((c) => A.selClips.has(c.id)).sort((a, b) => a.ini - b.ini);
    for (let i = 0; i < cs.length - 1; i++) { const a = cs[i], b = cs[i + 1], finA = () => a.ini + a.dur / neg, finB = b.ini + b.dur / neg; if (finB <= finA() + 0.0001) continue;   // uno dentro del otro: no hay cruce
      let sol = (finA() - b.ini) * neg;
      if (sol < 0.004) { if (sol < -0.03) continue; tocan++;   // se tocan: se alarga el final del primero y se adelanta el inicio del segundo
        const sobraA = Math.max(0, (bufDe(a)?.duration ?? 0) - (a.off + a.dur)), xa = Math.min(sobraA, MIN / 2 - Math.min(0, sol)), xb = Math.min(b.off, MIN / 2); if (xa + xb + sol < 0.01) continue;
        paso(); a.dur += xa; b.ini -= xb / neg; b.off -= xb; b.dur += xb; sol = (finA() - b.ini) * neg; }
      paso(); a.fout = Math.min(sol, a.dur); b.fin = Math.min(sol, b.dur); a.cout = 2; b.cin = 2; n++; } }
  if (!n) return aviso(tocan ? 'Esos eventos se tocan, pero no queda audio de sobra para cruzarlos. Solápalos un poco.' : 'Selecciona dos eventos de audio de la misma pista que se pisen o se toquen.', 5000);
  reiniciarSiSuena(); pintar(); aviso(n === 1 ? 'Fundido cruzado hecho.' : n + ' fundidos cruzados hechos.', 2500);
}
function reiniciarSiSuena() { if (!A.motor.sonando || A.grab) return; if (motorVivo()) A.motor.enviar(); else A.motor.play(A.motor.posBeat()); }   // el motor nuevo cambia el proyecto sin parar
function suprimir() {
  if (A.foco === 'pista') return borrarPistas();
  if (A.editor?.suprimir?.()) return;
  if (!A.selClips.size) return; antes(); const ids = conGrupo(A.selClips);
  for (const t of A.P.pistas) t.clips = t.clips.filter((c) => !ids.has(c.id)); if (A.editor && ids.has(A.editor.clip.id)) cerrarEditor();
  A.selClips.clear(); reiniciarSiSuena(); pintar();
}
function copiar(cortar) {
  if (!A.selClips.size) return; const ids = conGrupo(A.selClips); A.portapapeles = [];
  for (const t of A.P.pistas) for (const c of t.clips) if (ids.has(c.id)) A.portapapeles.push({ pista: t.id, c: JSON.parse(JSON.stringify(c)), proc: A.proc.get(c.id) });
  if (cortar) { A.foco = null; suprimir(); }
}
function pegar() {
  if (!A.portapapeles.length) return; antes(); const min = Math.min(...A.portapapeles.map((x) => x.c.ini)), unica = new Set(A.portapapeles.map((x) => x.pista)).size === 1; A.selClips.clear();
  for (const x of A.portapapeles) {
    let t = pista(x.pista); const ts = pista(A.selPista); if (unica && ts && t && ts.tipo === t.tipo) t = ts; if (!t) continue;
    const c = JSON.parse(JSON.stringify(x.c)); c.id = uid(); c.ini = A.cursor + (x.c.ini - min); t.clips.push(c); if (x.proc) A.proc.set(c.id, x.proc); A.selClips.add(c.id);
  }
  reiniciarSiSuena(); pintar();
}
function duplicar() {
  if (!A.selClips.size) return; antes(); const ids = conGrupo(A.selClips), nuevos = new Set();
  let ini = Infinity, fin = 0; for (const id of ids) { const t = pistaDeClip(id), c = clip(id); ini = Math.min(ini, c.ini); fin = Math.max(fin, c.ini + largoClip(t, c)); }
  for (const id of ids) { const t = pistaDeClip(id), c = clip(id), d = JSON.parse(JSON.stringify(c)); d.id = uid(); d.ini = c.ini + (fin - ini); t.clips.push(d); if (A.proc.has(c.id)) A.proc.set(d.id, A.proc.get(c.id)); nuevos.add(d.id); }
  A.selClips = nuevos; reiniciarSiSuena(); pintar();
}
function enmudecerEventos() { if (!A.selClips.size) return; antes(); const ids = conGrupo(A.selClips), v = !clip([...ids][0]).mute; for (const id of ids) clip(id).mute = v; reiniciarSiSuena(); pintar(); }
function seleccionarTodo() { if (A.editor?.todo?.()) return; A.selClips = new Set(A.P.pistas.filter((t) => !t.congelado).flatMap((t) => t.clips.map((c) => c.id))); pintar(); }
function locALaSeleccion() { if (!A.selClips.size) return; let a = Infinity, b = 0; for (const id of A.selClips) { const t = pistaDeClip(id), c = clip(id); a = Math.min(a, c.ini); b = Math.max(b, c.ini + largoClip(t, c)); } A.loc.l = a; A.loc.r = b; pintar(); pintarTransporte(); }

// ---------- configuración de estudio y tempo ----------
// Entradas que puede elegir una pista de audio. Con el motor nativo salen los canales reales de la tarjeta:
// 'st' = estéreo 1+2, 'l' = mono 1, 'r' = mono 2, 's3' = estéreo 3+4, 'm3' = mono 3…
function opcionesEntrada(actual) {
  const n = motorEsNativo() ? (A.aj.entradasNat || []) : [], op = [];
  if (n.length <= 2) op.push({ v: 'st', t: 'Estéreo (1+2)' }, { v: 'l', t: 'Mono: izquierda (1)' }, { v: 'r', t: 'Mono: derecha (2)' });
  else { for (let i = 1; i < n.length; i += 2) op.push({ v: i === 1 ? 'st' : 's' + i, t: `Estéreo ${i}+${i + 1}` }); n.forEach((nom, k) => op.push({ v: k === 0 ? 'l' : k === 1 ? 'r' : 'm' + (k + 1), t: `Mono ${k + 1} · ${nom}` })); }
  if (actual && !op.some((o) => o.v === actual)) op.push({ v: actual, t: (actual[0] === 's' ? 'Estéreo ' : 'Mono ') + actual.slice(1) + ' (no está en esta tarjeta)' });
  return op;
}
const pedirEntradas = () => new Promise((res) => { const t = setTimeout(() => { MotorNativo.alEntradas = null; res(null); }, 8000); MotorNativo.alEntradas = (c) => { clearTimeout(t); MotorNativo.alEntradas = null; res(c); }; window.est.motorOrden({ cmd: 'entradas' }); });
// Tarjeta de sonido del motor nativo: controlador (ASIO, WASAPI, CoreAudio…), salida, entrada, frecuencia y búfer.
// Cada cambio se aplica al momento, se guarda y se vuelve a leer del motor, porque las opciones dependen de la tarjeta elegida.
const pedirAudio = (orden) => new Promise((res) => { const t = setTimeout(() => { MotorNativo.alDispositivos = null; res(null); }, 12000); MotorNativo.alDispositivos = (e) => { clearTimeout(t); MotorNativo.alDispositivos = null; res(e); }; window.est.motorOrden(orden); });
async function configAudioNativo() {
  let d = await pedirAudio({ cmd: 'dispositivos' }); if (!d) return aviso('El motor de audio no responde.', 6000);
  if (!('tipoEnUso' in d)) return aviso('Este motor es antiguo y no deja elegir la tarjeta. Studio descarga el motor nuevo al abrir, con conexión a internet.', 9000);
  const cuerpo = el('div'), f = el('div', { class: 'dlg' }, el('h3', { text: 'Tarjeta de sonido' }), cuerpo);
  const fondo = el('div', { class: 'velo' }, f), cerrar = () => fondo.remove(); let ocupado = false, canales = null;
  const aplicar = async (orden) => {
    if (ocupado) return; ocupado = true; if (A.motor.sonando || A.grab) stop(); cuerpo.querySelectorAll('select,button').forEach((x) => { x.disabled = true; });
    const n = await pedirAudio(orden); ocupado = false;
    if (n) { d = n; if (orden.cmd === 'audio') A.aj = await window.est.ajustes({ audioNativo: { tipo: d.tipoEnUso, salida: d.salida, entrada: d.entrada, frecuencia: d.frecuencia, bloque: d.bloque } }); canales = await pedirEntradas(); A.motor.enviarYa?.(); } else aviso('El motor de audio no responde.', 6000);
    pintarA(); pintarInspector?.();
  };
  const fila = (etq, opciones, valor, alCambiar) => { const s = el('select'); for (const o of opciones) s.append(el('option', { value: o.v, text: o.t })); s.value = valor; s.onchange = () => alCambiar(s.value); return el('label', {}, el('span', { text: etq }), s); };
  const pintarA = () => {
    cuerpo.innerHTML = ''; const tipo = d.tipos.find((t) => t.tipo === d.tipoEnUso) || { salidas: [], entradas: [], separadas: true };
    const base = { cmd: 'audio', tipo: d.tipoEnUso, salida: d.salida, entrada: d.entrada, frecuencia: d.frecuencia, bloque: d.bloque };
    cuerpo.append(fila('Controlador', d.tipos.map((t) => ({ v: t.tipo, t: t.tipo + (t.salidas.length ? '' : ' (sin tarjetas)') })), d.tipoEnUso, (v) => aplicar({ cmd: 'audio', tipo: v, salida: '', entrada: '', frecuencia: 0, bloque: 0 })));
    cuerpo.append(fila(tipo.separadas ? 'Salida' : 'Tarjeta', tipo.salidas.map((n) => ({ v: n, t: n })), d.salida, (v) => aplicar({ ...base, salida: v, bloque: 0 })));
    if (tipo.separadas) cuerpo.append(fila('Entrada', [{ v: '', t: 'Predeterminada del sistema' }, ...tipo.entradas.map((n) => ({ v: n, t: n }))], d.entrada || '', (v) => aplicar({ ...base, entrada: v })));
    if (d.frecuencias.length) cuerpo.append(fila('Frecuencia', d.frecuencias.map((x) => ({ v: String(x), t: (x / 1000) + ' kHz' })), String(d.frecuencia), (v) => aplicar({ ...base, frecuencia: +v })));
    if (d.bloques.length) cuerpo.append(fila('Búfer', d.bloques.map((x) => ({ v: String(x), t: `${x} muestras · ${(x * 1000 / (d.frecuencia || 48000)).toFixed(1)} ms` })), String(d.bloque), (v) => aplicar({ ...base, bloque: +v })));
    cuerpo.append(el('p', { class: 'nota', text: d.enUso ? `En uso: ${d.enUso} · ${d.frecuencia / 1000} kHz · latencia de salida ${d.latenciaMs.toFixed(1)} ms` : 'No hay ninguna tarjeta abierta.' }));
    cuerpo.append(el('p', { class: 'nota', text: canales == null ? 'Entradas: comprobando…' : canales.length ? `Entradas: ${canales.length} ${canales.length === 1 ? 'canal' : 'canales'} (${canales.slice(0, 8).join(', ')}${canales.length > 8 ? '…' : ''}). Cada pista de audio elige el suyo en el inspector, campo «Entrada».` : 'Entradas: esta tarjeta no tiene ninguna abierta. Elige otra entrada o revisa el permiso del micrófono.' }));
    if (!d.tipos.some((t) => t.tipo === 'ASIO') && /Windows|DirectSound/.test(d.tipos.map((t) => t.tipo).join(' '))) cuerpo.append(el('p', { class: 'nota', text: 'Este motor no trae ASIO. Con «Windows Audio (Exclusive Mode)» o «(Low Latency Mode)» la latencia baja.' }));
    const bots = el('div', { class: 'bots' });
    if (d.panel) bots.append(el('button', { type: 'button', text: 'Panel del controlador…', onclick: () => aplicar({ cmd: 'panelAudio' }) }));
    bots.append(el('button', { type: 'button', class: 'prim', text: 'Cerrar', onclick: cerrar })); cuerpo.append(bots);
  };
  fondo.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Escape') cerrar(); }; fondo.onclick = (e) => { if (e.target === fondo) cerrar(); };
  pintarA(); docActivo().body.append(fondo); cuerpo.querySelector('select')?.focus();
  pedirEntradas().then((c) => { canales = c || []; if (fondo.isConnected && !ocupado) pintarA(); pintarInspector?.(); });
}
async function configEstudio() {
  if (motorEsNativo()) return configAudioNativo();
  let disp = []; try { await navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => s.getTracks().forEach((t) => t.stop())); disp = await navigator.mediaDevices.enumerateDevices(); } catch {}
  const ent = disp.filter((d) => d.kind === 'audioinput'), sal = disp.filter((d) => d.kind === 'audiooutput');
  const latAuto = Math.round(((A.ctx.outputLatency || 0) + (A.ctx.baseLatency || 0)) * 1000);
  const v = await dialogo('Configuración de estudio', [
    { id: 'entrada', etiqueta: 'Entrada de audio', tipo: 'sel', valor: A.aj.entrada || '', opciones: [{ v: '', t: 'Predeterminada del sistema' }, ...ent.map((d) => ({ v: d.deviceId, t: d.label || 'Entrada' }))] },
    { id: 'salida', etiqueta: 'Salida de audio', tipo: 'sel', valor: A.aj.salida || '', opciones: [{ v: '', t: 'Predeterminada del sistema' }, ...sal.map((d) => ({ v: d.deviceId, t: d.label || 'Salida' }))] },
    { id: 'latGrab', etiqueta: `Compensación de grabación (ms). Automática: ${latAuto}`, tipo: 'num', valor: A.aj.latGrab ?? latAuto, min: 0, max: 500 },
    { id: 'n', tipo: 'nota', etiqueta: `Motor: ${A.ctx.sampleRate} Hz · latencia de salida ${latAuto} ms. Los plugins VST3 llegarán con el motor nativo.` }]);
  if (!v) return; A.aj = await window.est.ajustes({ entrada: v.entrada, salida: v.salida, latGrab: v.latGrab });
  if (A.ctx.setSinkId) A.ctx.setSinkId(v.salida || '').catch((e) => aviso('No se pudo cambiar la salida: ' + e.message)); cerrarEntrada(); conectarMonitores();
}
async function detectarTempoSel() {
  const c = clip([...A.selClips][0]) || A.editor?.clip, t = c && pistaDeClip(c.id); if (!c || !t || t.tipo !== 'audio') return aviso('Selecciona antes un evento de audio.');
  if (!A.bufs.get(c.archivo)) return aviso('El audio de este evento no está cargado.');
  await importarTempo([c], true);   // el mismo camino que al importar: mide, alinea los golpes y el compás
}
async function dialogoTempo() {
  const v = await dialogo('Tempo y compás del proyecto', [{ id: 'bpm', etiqueta: 'Tempo (BPM), con hasta dos decimales', tipo: 'num', valor: Math.round(A.P.bpm * 100) / 100, min: 20, max: 400, paso: 0.01 }, { id: 'num', etiqueta: 'Compás: tiempos', tipo: 'num', valor: A.P.compas[0], min: 1, max: 16 }, { id: 'den', etiqueta: 'Compás: figura', tipo: 'sel', valor: String(A.P.compas[1]), opciones: ['2', '4', '8', '16'] }]);
  if (!v || !(v.bpm >= 20)) return; antes(); if (Math.abs(v.bpm - A.P.bpm) > 0.0051) A.P.bpm = Math.round(clamp(v.bpm, 20, 400) * 100) / 100; A.P.compas = [clamp(Math.round(v.num) || 4, 1, 16), +v.den]; estructura();
}

// ---------- menús y teclado ----------
function comando(id) {
  if (preguntar.abiertas) return;   // con una pregunta en pantalla, los menús y atajos esperan
  movilActivo();
  if (typeof id === 'object') { if (id.id === 'abrirRuta') abrirProyecto(id.ruta); return; }
  const c = {
    nuevo: () => nuevoProyecto(), abrir: () => abrirProyecto(), guardar: () => guardarUsuario(), guardarComo: () => guardarUsuario(true),
    importarAudio: async () => importarArchivos(await window.est.elegirArchivos('audio'), pista(A.selPista), A.cursor), importarMidi: async () => importarArchivos(await window.est.elegirArchivos('midi'), null, 0),
    exportar: exportarMezcla, deshacer, rehacer, cortar: () => copiar(true), copiar: () => copiar(false), pegar, suprimir, dividir: () => dividirEn(ajustar(A.cursor)), duplicar, silenciarEv: enmudecerEventos,
    todo: seleccionarTodo, nada: () => { A.selClips.clear(); pintar(); }, edGrupo: alternarEdGrupo,
    pistaAudio: () => anadirPista('audio'), pistaInst: () => anadirPista('inst'), pistaFx: () => anadirPista('fx'), pistaGrupo: () => anadirPista('grupo'), pistaCarpeta: () => anadirPista('carpeta'), dupPista: duplicarPista, borrarPista: borrarPistas,
    autoMostrar: () => { const t = pista(A.selPista); if (t) { t.autoVis = !t.autoVis; todo(); } }, tempo: dialogoTempo, detectarTempo: detectarTempoSel,
    editorAudio: () => abrirEditorDeSeleccion('audio'), editorTeclas: () => abrirEditorDeSeleccion('inst'), hitpoints: () => conEditorAudio((e) => e.modo('hit')), trocear: () => conEditorAudio((e) => e.trocear()), hitWarp: () => conEditorAudio((e) => e.hitAWarp()),
    variaudio: () => conEditorAudio((e) => e.modo('afin')), warpQuitar: () => conEditorAudio((e) => e.quitarWarp()), separar: () => ordenIA('separar'), aMidi: () => ordenIA('midi'), kitAudio: () => kitDeSeleccion(),
    cuantizar: () => A.editor?.cuantizar?.(), transponer: () => A.editor?.transponer?.(),
    play: alternarPlay, grabar, inicio: () => irA(0), ciclo: () => { A.loc.ciclo = !A.loc.ciclo; pintarTransporte(); pintar(); }, metronomo: () => { A.P.metronomo = !A.P.metronomo; A.motor.ponerMetronomo?.(); pintarTransporte(); }, locSel: locALaSeleccion,
    plugins: () => abrirPlugins(), rack: () => abrirRack(), asistente: () => abrirAsistente(), bounce: () => bouncePista(), movilEnviar: () => movilEnviar(), movilTraer: () => movilTraer(), nubeSubir: () => nubeSubir(), nubeAbrir: () => nubeAbrir(), mezclador: () => zonaInferior('mezcla', true), mezclaVentana: () => separar('mezcla'), editorVentana: () => separar('editor'), zonaInf: () => zonaInferior(null), configEstudio, buscarAct: () => window.est.buscarAct(), atajos: mostrarAtajos,
    cerrando: async () => { if (A.saliendo) return; A.saliendo = true; try { const limpio = !A.sucio; if (!(await confirmarCambios(true))) return; const subir = A.subirAlSalir; if (subir && nubeToca() && (await nubeCuenta())) nubeDatos(); try { const v = await capturarVista(); A.aj = await window.est.ajustes({ vista: v }); if (limpio && A.archivo) { A.P.vista = v; await window.est.guardar(A.dir, A.archivo, serieProyecto()); } } catch {} if (!(await nubeAntesDeSalir(subir))) return; A.cerrando = true; window.est.cerrarYa(); } finally { A.saliendo = false; } },
  }[id];
  if (c) c();
}
function alternarEdGrupo() {
  const t = pista(A.selPista), g = t && (t.tipo === 'grupo' ? t : pista(t.out)); if (!g || g.tipo !== 'grupo') return aviso('La edición en grupo se activa en un canal de grupo (o en una pista enviada a un grupo).');
  g.edGrupo = !g.edGrupo; marcarSucio(); pintarCabeceras(); aviso(`Edición en grupo de «${g.nombre}»: ${g.edGrupo ? 'activada' : 'desactivada'}.`, 2500);
}
// ---------- atajos de teclado: tabla de órdenes, valores por defecto y ventana para cambiarlos ----------
const ATAJOS = [
  ['Transporte', 'play', 'Iniciar / detener', ['Espacio']], ['Transporte', 'grabar', 'Grabar', ['Num*', 'R']], ['Transporte', 'inicio', 'Ir al inicio', ['Num.', 'Home']], ['Transporte', 'ciclo', 'Ciclo', ['Num/']], ['Transporte', 'metronomo', 'Metrónomo', ['C']], ['Transporte', 'locSel', 'Localizadores a la selección', ['P']],
  ['Archivo', 'nuevo', 'Nuevo proyecto', ['Ctrl+N']], ['Archivo', 'abrir', 'Abrir…', ['Ctrl+O']], ['Archivo', 'guardar', 'Guardar', ['Ctrl+S']], ['Archivo', 'guardarComo', 'Guardar como…', ['Ctrl+Shift+S']], ['Archivo', 'importarAudio', 'Importar audio…', []], ['Archivo', 'importarMidi', 'Importar MIDI…', []], ['Archivo', 'exportar', 'Exportar mezcla…', []], ['Archivo', 'nubeSubir', 'Subir a la nube', []], ['Archivo', 'nubeAbrir', 'Abrir desde la nube…', []], ['Archivo', 'movilEnviar', 'Enviar al móvil…', []], ['Archivo', 'movilTraer', 'Traer las tomas del móvil', []],
  ['Edición', 'deshacer', 'Deshacer', ['Ctrl+Z']], ['Edición', 'rehacer', 'Rehacer', ['Ctrl+Shift+Z', 'Ctrl+Y']], ['Edición', 'cortar', 'Cortar', ['Ctrl+X']], ['Edición', 'copiar', 'Copiar', ['Ctrl+C']], ['Edición', 'pegar', 'Pegar', ['Ctrl+V']], ['Edición', 'duplicar', 'Duplicar', ['Ctrl+D']], ['Edición', 'suprimir', 'Suprimir', ['Delete', 'Backspace']],
  ['Edición', 'dividir', 'Dividir en el cursor', ['Alt+X']], ['Edición', 'silenciarEv', 'Enmudecer eventos', ['Shift+M']], ['Edición', 'fundidoCruzado', 'Fundido cruzado entre los eventos seleccionados', ['X']], ['Edición', 'todo', 'Seleccionar todo', ['Ctrl+A']], ['Edición', 'nada', 'Deseleccionar', ['Ctrl+Shift+A']], ['Edición', 'cuantizar', 'Cuantizar', ['Q']], ['Edición', 'transponer', 'Transponer…', []], ['Audio', 'bounce', 'Bounce de las pistas seleccionadas o de toda la mezcla', ['Ctrl+B']], ['Edición', 'edGrupo', 'Edición en grupo', ['K']],
  ['Herramientas', 'herrSel', 'Seleccionar (otra vez: puntero de tiempo)', ['1']], ['Herramientas', 'herrDiv', 'Dividir', ['3']], ['Herramientas', 'herrBor', 'Borrar', ['5']], ['Herramientas', 'herrDib', 'Dibujar', ['8']], ['Herramientas', 'herrMagia', 'Selección mágica (IA)', ['9']], ['Herramientas', 'herrMut', 'Enmudecer', ['7']], ['Herramientas', 'rejillaAlt', 'Imán: activar o desactivar el ajuste a la rejilla', ['J']], ['Herramientas', 'seguirAlt', 'Seguir la línea de reproducción', ['F']],
  ['Zoom', 'zoomMas', 'Ampliar', ['H']], ['Zoom', 'zoomMenos', 'Reducir', ['G']],
  ['Pista', 'pistaMute', 'Enmudecer la pista', ['M']], ['Pista', 'pistaSolo', 'Solo de la pista', ['S']], ['Pista', 'quitaMutes', 'Quitar todos los enmudecidos', []], ['Pista', 'quitaSolos', 'Quitar todos los solos', []], ['Pista', 'pistaBorrar', 'Suprimir las pistas seleccionadas', []], ['Pista', 'carpetaSel', 'Nueva carpeta con las pistas seleccionadas', []], ['Pista', 'congelar', 'Congelar o descongelar las pistas seleccionadas', []], ['Pista', 'congelarTodo', 'Congelar todos los instrumentos VST', []], ['Pista', 'descongelarTodo', 'Descongelar todas las pistas', []], ['Pista', 'autoMostrar', 'Mostrar automatización', ['Ctrl+Shift+T']], ['Pista', 'pistaAudio', 'Añadir pista de audio', []], ['Pista', 'pistaInst', 'Añadir pista de instrumento', []], ['Pista', 'pistaFx', 'Añadir canal FX', []], ['Pista', 'pistaGrupo', 'Añadir canal de grupo', []], ['Pista', 'pistaCarpeta', 'Añadir carpeta', []], ['Pista', 'dupPista', 'Duplicar pista', []], ['Pista', 'borrarPista', 'Suprimir pista', []],
  ['Audio', 'editorAudio', 'Abrir editor de muestras', []], ['Audio', 'hitpoints', 'Hitpoints', []], ['Audio', 'variaudio', 'VariAudio', []], ['Audio', 'detectarTempo', 'Detectar tempo', []], ['Audio', 'separar', 'Separar en pistas (IA)', []], ['Audio', 'kitAudio', 'Crear batería desde el audio', []], ['Audio', 'aMidi', 'Audio a MIDI (IA)', []], ['Audio', 'editorTeclas', 'Abrir editor de teclas', []],
  ['Ventanas', 'mezclador', 'MixConsole', ['F3']], ['Ventanas', 'mezclaVentana', 'MixConsole en ventana aparte', ['Alt+F3']], ['Ventanas', 'editorVentana', 'Editor en ventana aparte', []], ['Ventanas', 'zonaInf', 'Mostrar / ocultar zona inferior', ['Ctrl+Alt+E']], ['Ventanas', 'cerrarEd', 'Cerrar el editor de abajo (teclas, muestras, AudioWarp, VariAudio)', ['Enter', 'NumIntro']], ['Ventanas', 'rack', 'Instrumentos VST', ['F11']], ['Ventanas', 'asistente', 'Asistente IA', ['Ctrl+Alt+A']], ['Ventanas', 'plugins', 'Plugins VST', []], ['Ventanas', 'tempo', 'Tempo y compás…', []], ['Ventanas', 'atajos', 'Atajos de teclado', []],
];
// Órdenes que no pasan por el menú
const ACC = {
  herrMagia: () => { A.herramienta = 'magia'; pintarHerramientas(); },
  herrSel: () => elegirHerr('sel'), herrDiv: () => { A.herramienta = 'div'; pintarHerramientas(); }, herrBor: () => { A.herramienta = 'bor'; pintarHerramientas(); }, herrDib: () => { A.herramienta = 'dib'; pintarHerramientas(); }, herrMut: () => { A.herramienta = 'mut'; pintarHerramientas(); },
  rejillaAlt: () => { A.rejilla.on = !A.rejilla.on; pintarHerramientas(); },
  seguirAlt: () => alternarSeguir(),
  zoomMas: () => zoomTeclado(1.3), zoomMenos: () => zoomTeclado(1 / 1.3),
  pistaMute: () => conmutarSel('mute'), fundidoCruzado: () => fundidoCruzado(),
  quitaMutes: () => quitarTodos('mute'), quitaSolos: () => quitarTodos('solo'), pistaBorrar: () => borrarPistas(), carpetaSel: () => carpetaConSel(), congelar: () => congelarSel(), congelarTodo: () => congelarTodo(), descongelarTodo: () => descongelarPistas(A.P.pistas.filter((t) => t.congelado)),
  pistaSolo: () => conmutarSel('solo'), cerrarEd: () => ocultarEditor(),
};
function zoomTeclado(f) { if (A.focoEditor && A.editor?.zoomTecla) return A.editor.zoomTecla(f);   // con el editor activo, el zoom es del editor
  const c = A.cursor, x = (c - A.scrollX) * A.zoom; A.zoom = clamp(A.zoom * f, 2, 600); A.scrollX = Math.max(0, c - x / A.zoom); pintar(); }
function comboDe(e) {
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock'].includes(e.key)) return null;
  const m = []; if (MAC ? e.metaKey : e.ctrlKey) m.push('Ctrl'); if (e.altKey) m.push('Alt'); if (e.shiftKey) m.push('Shift');
  const c = e.code || '', k = c === 'Space' ? 'Espacio' : c === 'NumpadMultiply' ? 'Num*' : c === 'NumpadDecimal' ? 'Num.' : c === 'NumpadDivide' ? 'Num/' : c === 'NumpadAdd' ? 'Num+' : c === 'NumpadSubtract' ? 'Num-' : c === 'NumpadEnter' ? 'NumIntro' : /^Numpad\d$/.test(c) ? 'Num' + c.slice(6) : /^Key[A-Z]$/.test(c) ? c.slice(3) : /^Digit\d$/.test(c) ? c.slice(5) : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  return [...m, k].join('+');
}
const teclasDe = (id) => A.aj?.atajos?.[id] ?? ATAJOS.find((x) => x[1] === id)?.[3] ?? [];
let mapaAt = null;
function mapaAtajos() { if (!mapaAt) { mapaAt = {}; for (const [, id] of ATAJOS) for (const k of teclasDe(id)) mapaAt[k] = id; } return mapaAt; }
const verCombo = (k) => (MAC ? k.replace(/Ctrl/g, '⌘').replace(/Alt/g, '⌥').replace(/Shift/g, '⇧') : k).replace('Delete', 'Supr').replace('Backspace', 'Retroceso').replace('Home', 'Inicio');
let capturaAtajo = null;
async function ponerAtajos(id, teclas) { const at = { ...(A.aj?.atajos || {}) }; if (teclas == null) delete at[id]; else at[id] = teclas; A.aj = await window.est.ajustes({ atajos: at }); mapaAt = null; }
function mostrarAtajos() {
  const filtro = el('input', { type: 'text', placeholder: 'Buscar una orden o una tecla…' }), lista = el('div', { class: 'atLista' });
  const pintarA = () => {
    lista.innerHTML = ''; const q = filtro.value.trim().toLowerCase(); let cat = '';
    for (const [c, id, nombre, def] of ATAJOS) {
      const ts = teclasDe(id); if (q && !(nombre + ' ' + c + ' ' + ts.join(' ')).toLowerCase().includes(q)) continue;
      if (c !== cat) { cat = c; lista.append(el('h4', { text: c })); }
      const cambiado = JSON.stringify(ts) !== JSON.stringify(def);
      const pedir = (i) => { aviso('Pulsa la tecla o combinación para «' + nombre + '». Esc para cancelar.', 6000);
        capturaAtajo = async (e) => { const k = comboDe(e); if (!k) return; e.preventDefault(); e.stopPropagation(); capturaAtajo = null; if (k === 'Escape') return pintarA();
          const otro = mapaAtajos()[k]; if (otro && otro !== id) { await ponerAtajos(otro, teclasDe(otro).filter((x) => x !== k)); aviso('«' + verCombo(k) + '» estaba en «' + ATAJOS.find((x) => x[1] === otro)[2] + '». Se le ha quitado.', 5000); }
          const n = [...teclasDe(id)]; if (i == null) n.push(k); else n[i] = k; await ponerAtajos(id, [...new Set(n)]); pintarA(); }; };
      lista.append(el('div', { class: 'atFila' }, el('span', { text: nombre }), el('div', { class: 'atTeclas' },
        ...ts.map((k, i) => el('span', { class: 'atTecla' }, el('button', { text: verCombo(k), title: 'Cambiar', onclick: () => pedir(i) }), el('button', { class: 'x', text: '✕', title: 'Quitar', onclick: async () => { await ponerAtajos(id, ts.filter((_, j) => j !== i)); pintarA(); } }))),
        el('button', { class: 'mas', text: '＋', title: 'Añadir otra tecla', onclick: () => pedir(null) }),
        cambiado ? el('button', { class: 'mas', text: '↺', title: 'Volver al valor por defecto', onclick: async () => { await ponerAtajos(id, null); pintarA(); } }) : null)));
    }
  };
  filtro.oninput = pintarA;
  const cuerpo = el('div', { class: 'atajosP' }, filtro, lista, el('div', { class: 'plBarra' }, el('button', { text: 'Restablecer todos', onclick: async () => { if ((await preguntar('¿Volver todos los atajos a sus valores por defecto?', '', ['Restablecer', 'Cancelar'])) !== 0) return; A.aj = await window.est.ajustes({ atajos: {} }); mapaAt = null; pintarA(); } }), el('span', { class: 'nota', text: 'Clic en una tecla para cambiarla. Los cambios se guardan al momento.' })));
  panel('atajos', 'Atajos de teclado', cuerpo, () => { capturaAtajo = null; }); pintarA();
}
const teclaGlobal = (e) => {
  if (capturaAtajo) return capturaAtajo(e);
  if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && !(e.target.type === 'range')) {
    // En la caja del asistente, vacía, Ctrl+Z deshace en el proyecto (lo último que hizo la IA), no en el texto
    if (e.target.classList?.contains('iaEntrada') && !e.target.value && (MAC ? e.metaKey : e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); (e.shiftKey ? rehacer : deshacer)(); return; }
    if (e.key === 'Enter' || e.key === 'Escape') e.target.blur(); return; }
  const ctrl = MAC ? e.metaKey : e.ctrlKey;
  if (A.focoEditor && A.editor?.tecla && !ctrl && A.editor.tecla(e)) { e.preventDefault(); return; }
  const combo = comboDe(e); if (!combo) return;
  const id = mapaAtajos()[combo]; if (id === 'cerrarEd' && (!editorALaVista() || e.target.closest?.('.panel, .velo, .menu'))) return;   // Entrar en un botón de un panel o de un diálogo sigue siendo pulsarlo
  if (id) { e.preventDefault(); (ACC[id] || (() => comando(id)))(); return; }
  if (ctrl || e.altKey) return;
  const t = pista(A.selPista);
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { const pv = pistasVista(), i = pv.indexOf(t) + (e.key === 'ArrowUp' ? -1 : 1); if (pv[i]) { A.selPista = pv[i].id; focoPista(); todo(); } e.preventDefault(); }
  if (e.key === 'Escape') cerrarFlotantes();
};
document.addEventListener('keydown', teclaGlobal);
// Para que los atajos (sobre todo la barra espaciadora) funcionen siempre: un botón o un desplegable no se quedan con el foco del teclado
function soltarFoco(d) {
  d.addEventListener('click', (e) => { const b = e.target.closest?.('button'); if (b) b.blur(); }, true);
  d.addEventListener('change', (e) => { if (e.target.tagName === 'SELECT' || e.target.type === 'range' || e.target.type === 'checkbox') e.target.blur(); }, true);
  d.addEventListener('pointerup', (e) => { if (e.target.type === 'range') e.target.blur(); }, true);
  d.addEventListener('keyup', (e) => { if (e.code === 'Space' && e.target.tagName === 'BUTTON') e.preventDefault(); }, true);
}
soltarFoco(document);
