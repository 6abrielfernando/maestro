// El proyecto completo en la nube, para seguir en otro ordenador. El trabajo pesado lo hace motor/nube-proyecto.js; aquí van las preguntas y la ventana.
// A.P.nube = { id, version }: qué proyecto de la nube es este y de qué versión parte.
const NUBE = { ocupada: false, fin: null, vers: {}, guardados: new Set() };   // fin: promesa de lo que está en marcha · vers: última versión subida de cada proyecto
const nubePide = async (que, d) => { const r = await window.est.nubeProyecto(que, d); if (!r.ok) { const e = new Error(r.error); e.sesion = r.sesion; e.cancelado = r.cancelado; throw e; } return r; };
const nubeMB = (b) => (b >= 1073741824 ? (b / 1073741824).toFixed(1).replace('.', ',') + ' GB' : b >= 1048576 ? Math.round(b / 1048576) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
function nubeCuando(iso) { const d = new Date(iso), h = d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }), dias = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5); return (dias === 0 ? 'hoy' : dias === 1 ? 'ayer' : d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) })) + ' a las ' + h; }
const nubeDe = (x) => `${nubeCuando(x.fecha)}, desde «${x.equipo}»`;
/** Hace algo largo con el avance a la vista. Mientras tanto, el botón ☁ sirve para cancelar. Si ya hay otra en marcha, espera su turno. */
async function nubeTurno(fn) {
  while (NUBE.fin) await NUBE.fin; let listo; NUBE.fin = new Promise((r) => { listo = r; }); NUBE.ocupada = true; $('bNube').textContent = '✕ Cancelar'; estado('Conectando con la nube…');
  try { return await fn(); } finally { NUBE.ocupada = false; NUBE.fin = null; $('bNube').textContent = '☁ Nube'; estado(''); listo(); }
}
/** Igual, pero contando los fallos al usuario. Si falta la cuenta, la pide y repite. */
async function nubeLarga(fn) {
  for (;;) {
    try { return await nubeTurno(fn); }
    catch (e) { if (e.cancelado) { aviso('Cancelado. No se ha cambiado nada.', 4000); return null; } if (!e.sesion) { aviso(e.message, 9000); return null; } if (!(await movilEntrar(e.message))) return null; }
  }
}
window.est.al('nube', (d) => { NUBE.alAvance?.(d); if (NUBE.ocupada) estado(`☁ ${d.texto}… ${d.total ? Math.min(100, Math.floor(d.hecho / d.total * 100)) : 0} % de ${nubeMB(d.total)}`); });

const nubeCuenta = async () => (await window.est.movilCuenta()).email || '';
const nubeAuto = () => A.aj?.nubeAuto !== false;   // subir al guardar: de entrada, sí
/** ¿Toca subirlo al cerrar? Sí si ya está en la nube o si se guardó en esta sesión. Abrir uno antiguo solo para mirarlo no lo sube. */
const nubeToca = () => !!A.archivo && !A.P.nubeNo && !!(A.P.nube?.version || NUBE.guardados.has(A.archivo));
/** Lo que hace falta para subir el proyecto abierto. Se toma en el momento: después se puede abrir otro sin que la subida se confunda. */
function nubeDatos() { A.P.nube ||= { id: crypto.randomUUID() }; return { dir: A.dir, archivo: A.archivo, nombre: A.P.nombre, id: A.P.nube.id, version: A.P.nube.version }; }
async function nubeEnviar(d, extra) {
  const r = await nubePide('subir', { dir: d.dir, archivo: d.archivo, id: d.id, version: NUBE.vers[d.id] || d.version, ...extra });
  if (r.version) { NUBE.vers[d.id] = r.version; if (A.P.nube?.id === d.id && A.archivo === d.archivo) A.P.nube = { id: d.id, version: r.version }; } return r;
}
async function nubeSubir(forzar) {
  if (!A.P || A.grab || !(await movilSesion())) return; delete A.P.nubeNo;
  if ((A.sucio || !A.archivo) && !(await guardar())) return aviso('Para subirlo a la nube, guarda antes el proyecto.');
  const d = nubeDatos(), r = await nubeLarga(() => nubeEnviar(d, { forzar })); if (!r) return;
  if (r.conflicto) {
    const q = await preguntar(`«${d.nombre}» tiene una versión distinta en la nube`, NUBE_CONFLICTO(r), ['Subir la mía', 'Abrir la de la nube', 'Cancelar']);
    if (q === 0) return nubeSubir(true); if (q === 1) return nubeBajar(d.id); return;
  }
  MOVIL.pend.add(d.archivo); if (r.sinCambios) return aviso(`«${d.nombre}» ya estaba al día en la nube.`, 4000);
  aviso(`«${d.nombre}» está en la nube${r.trozos > 1 ? ` (${nubeMB(r.bytes)} subidos)` : ''}. En el otro ordenador: ☁ Nube → «Abrir desde la nube…».`, 9000);
}
/** Las dos versiones de un proyecto, una junto a la otra, con su hora y cuál es más reciente */
function nubeCompara(c, a, nota) {
  const tN = +new Date(c.fecha), tA = a ? +new Date(a.guardado) : 0, una = (t, cuando, donde, gana) => el('div', { class: 'ver' + (gana ? ' gana' : '') }, el('b', { text: t }), el('span', { text: cuando }), el('span', { class: 'nota', text: donde }), gana ? el('em', { text: 'Más reciente' }) : null);
  return el('div', {}, el('div', { class: 'versiones' }, una('En la nube', nubeCuando(c.fecha), `Subida desde «${c.equipo}»`, a && tN > tA), a ? una('En este ordenador', nubeCuando(a.guardado), a.cambiado ? 'Con cambios sin subir' : 'Sin cambios desde la última subida', tA >= tN) : null), nota ? el('p', { text: nota }) : null);
}
const NUBE_CONFLICTO = (r) => nubeCompara(r.conflicto || r.c, r.aqui, 'Si subes la tuya, la otra no se pierde: queda en «Versiones anteriores».');
/** Subida que nadie pidió expresamente (al guardar o al cerrar). Devuelve ok | conflicto | error | no, y no abre ventanas salvo la de un proyecto muy grande. */
async function nubeSola(d, extra) {
  try {
    let r = await nubeTurno(() => nubeEnviar(d, { sola: true, ...extra }));
    if (r.grande) {
      const q = await preguntar(`«${d.nombre}» ocupa ${nubeMB(r.grande)}`, 'Es la primera vez que se sube a la nube y puede tardar.', ['Subirlo', 'No subir este proyecto']);
      if (q !== 0) { if (A.archivo === d.archivo) { A.P.nubeNo = true; A.sucio = true; await guardar(); } return { que: 'no' }; } r = await nubeTurno(() => nubeEnviar(d, extra));
    }
    return r.conflicto ? { que: 'conflicto', c: r.conflicto, aqui: r.aqui } : { que: 'ok', igual: r.sinCambios };
  } catch (e) { return { que: e.cancelado ? 'no' : 'error', texto: e.message }; }
}
/** Tras guardar: sube en segundo plano, sin frenar el trabajo. Si se guarda otra vez mientras sube, al terminar sube lo último. */
async function nubeTrasGuardar(marcada = nubeAuto()) {
  if (!marcada || !A.archivo || A.P.nubeNo) return; const d = nubeDatos();
  if (!(await nubeCuenta())) { if (!NUBE.avisado) { NUBE.avisado = true; aviso('Guardado en este ordenador. Para que también suba a la nube, entra en tu cuenta: ☁ Nube → «Entrar en mi cuenta…».', 9000); } return; }
  if (NUBE.espera === d.archivo) return; if (NUBE.fin) NUBE.espera = d.archivo; while (NUBE.fin) await NUBE.fin; NUBE.espera = null;
  const r = await nubeSola(d);
  if (r.que === 'ok') { MOVIL.pend.add(d.archivo); aviso('Guardado y subido a la nube.', 2500); }
  else if (r.que === 'conflicto') aviso(`Guardado solo en este ordenador: la nube tiene otra versión, de ${nubeDe(r.c)}. Pulsa ☁ Nube → «Subir a la nube» para decidir.`, 12000);
  else if (r.que === 'error') aviso(`Guardado en este ordenador, pero no subió a la nube. ${r.texto} Se intentará otra vez al guardar o al cerrar.`, 9000);
}
/** Guardar como lo pide el usuario (botón, menú o atajo): en el disco y, si la casilla está marcada, también en la nube. */
async function guardarUsuario(como) { const ok = await guardar(como); if (ok) { NUBE.guardados.add(A.archivo); nubeTrasGuardar(); } return ok; }
/** Antes de cerrar o de reiniciar: si queda algo por subir, lo sube a la vista. Devuelve true si se puede salir. */
async function nubeAntesDeSalir(marcada) {
  if (!marcada || !nubeToca() || !(await nubeCuenta())) return true; const d = nubeDatos();
  const movil = () => movilAuto() && MOVIL.pend.has(d.archivo) && NUBE.guardados.has(d.archivo) && movilPuede();
  if (!NUBE.fin && !(await nubePide('pendiente', d).catch(() => ({ pendiente: true }))).pendiente && !movil()) return true;
  for (let extra; ;) {
    const barra = el('i'), txt = el('p', { class: 'nota', text: 'Conectando…' }), tit = el('h3', { text: `Subiendo «${d.nombre}» a la nube` }), pie = el('p', { class: 'nota', text: 'El proyecto ya está guardado en este ordenador. Studio se cierra al terminar.' }); let elegir; const boton = new Promise((r) => { elegir = r; });
    const velo = el('div', { class: 'velo', tabindex: '-1' }, el('div', { class: 'dlg' }, tit, el('div', { class: 'nubeBarra' }, barra), txt, pie, el('div', { class: 'bots' }, el('button', { text: 'Seguir en Studio', onclick: () => elegir('seguir') }), el('button', { text: 'Cerrar ya', onclick: () => elegir('salir') }))));
    velo.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Escape') elegir('seguir'); }; document.body.append(velo); velo.focus();
    NUBE.alAvance = (x) => { const p = x.total ? Math.min(100, Math.floor(x.hecho / x.total * 100)) : 0; barra.style.width = p + '%'; txt.textContent = `${x.texto}… ${p} % de ${nubeMB(x.total)}`; };
    const r = await Promise.race([boton, (async () => {
      while (NUBE.fin) await NUBE.fin; const x = await nubeSola(d, extra); if (x.que !== 'ok') return x; if (!x.igual) MOVIL.pend.add(d.archivo); if (!movil()) return x;
      tit.textContent = `Preparando «${d.nombre}» para el móvil`; pie.textContent = 'El proyecto ya está en la nube. Esto es solo la copia ligera del móvil: si cierras ya, se preparará la próxima vez.'; barra.style.width = '0%';
      await movilPreparar({ cerrando: true, avance: (i, n, t) => { barra.style.width = Math.round(i / n * 100) + '%'; txt.textContent = t; } }); return x;
    })()]); NUBE.alAvance = null; velo.remove();
    if (r === 'salir') return true; if (r === 'seguir') { MOVIL.parar = true; return false; }   // la subida sigue en segundo plano; la copia del móvil, en otro rato
    if (r.que === 'ok' || r.que === 'no') return true;
    if (r.que === 'conflicto') { const q = await preguntar(`«${d.nombre}» tiene una versión distinta en la nube`, NUBE_CONFLICTO(r), ['Subir la mía y cerrar', 'Cerrar sin subir', 'Seguir en Studio']); if (q === 1) return true; if (q !== 0) return false; extra = { forzar: true }; continue; }
    const q = await preguntar('No se pudo subir a la nube', r.texto + '\n\nEl proyecto está guardado en este ordenador.', ['Reintentar', 'Cerrar sin subir', 'Seguir en Studio']); if (q === 1) return true; if (q !== 0) return false;
  }
}
// Botón Guardar y su casilla ☁
$('bGuardar').onclick = (e) => { e.currentTarget.blur(); guardarUsuario(); };
$('chNube').onchange = async (e) => { const c = e.target; if (c.checked && !(await nubeCuenta()) && !(await movilEntrar())) c.checked = false; A.aj = await window.est.ajustes({ nubeAuto: c.checked }); c.blur(); aviso(c.checked ? 'Al guardar y al cerrar, el proyecto también sube a la nube.' : 'Al guardar, el proyecto queda solo en este ordenador.', 5000); };
async function nubeBajar(id, extra = {}) {
  if (A.grab) return; if (!(await confirmarCambios())) return; A.sucio = false; if (A.motor?.sonando) stop();
  const r = await nubeLarga(() => { delete NUBE.vers[id]; return nubePide('bajar', { id, ...extra }); }); if (!r) return;
  if (r.conflicto) {
    const q = await preguntar('Hay cambios en los dos ordenadores', nubeCompara(r.conflicto, r.aqui, 'Puedes abrir la de la nube en una carpeta aparte: la de este ordenador no se toca.'), ['Abrir la de la nube aparte', 'Abrir la de este ordenador', 'Cancelar']);
    if (q === 0) return nubeBajar(id, { copia: true }); if (q === 1) { NUBE.sinMirar = r.archivo; return abrirProyecto(r.archivo); } return;
  }
  await abrirProyecto(r.archivo); if (r.yaEstaba && r.cambiado) aviso('Este ordenador tiene cambios que aún no has subido a la nube.', 7000);
}
const NUBE_AQUI = { '': 'Solo en la nube', igual: 'Al día en este ordenador', cambios: 'Aquí hay cambios sin subir', viejo: 'La nube es más nueva', distinto: 'Cambios aquí y en la nube' };
async function nubeAbrir() {
  if (A.grab || !(await movilSesion())) return;
  const caja = el('div', { class: 'plLista nubeLista' }), velo = el('div', { class: 'velo', tabindex: '-1' }, el('div', { class: 'dlg nubeDlg' }, el('h3', { text: 'Abrir desde la nube' }), caja, el('div', { class: 'bots' }, el('button', { text: 'Cerrar', onclick: () => velo.remove() }))));
  velo.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Escape') velo.remove(); }; docActivo().body.append(velo); velo.focus();
  const pinta = async () => {
    caja.replaceChildren(el('div', { class: 'vacio', text: 'Buscando proyectos…' })); let r;
    try { r = await nubePide('lista'); } catch (e) { velo.remove(); if (e.sesion && (await movilEntrar(e.message))) return nubeAbrir(); if (!e.sesion) aviso(e.message, 8000); return; }
    const nacidos = await movilNacidos(r.lista).catch(() => []); caja.replaceChildren(); if (!r.lista.length && !nacidos.length) caja.append(el('div', { class: 'vacio', text: 'Todavía no hay proyectos completos en la nube. Abre uno y pulsa ☁ Nube → «Subir a la nube».' }));
    for (const p of nacidos) caja.append(el('div', { class: 'nubeFila' }, el('div', {}, el('b', { text: p.nombre }), el('span', { class: 'nota', text: `📱 Empezado en el móvil · ${nubeCuando(p.fecha)} · ${p.bpm} BPM · ${p.canales === 1 ? '1 canal' : p.canales + ' canales'}` })), el('button', { class: 'prim', text: 'Abrir', onclick: () => { velo.remove(); movilAbrirNacido(p); } })));
    for (const p of r.lista) caja.append(el('div', { class: 'nubeFila' }, el('div', {}, el('b', { text: p.nombre }), el('span', { class: 'nota', text: `${nubeDe(p)} · ${p.pistas} pistas · ${nubeMB(p.bytes)}` }), el('span', { class: 'nubeEst e-' + (p.aqui || 'no'), text: NUBE_AQUI[p.aqui] })),
      el('button', { class: 'prim', text: 'Abrir', onclick: () => { velo.remove(); nubeBajar(p.id); } }),
      el('button', { text: '⋯', title: 'Más opciones', onclick: (e) => menuFlotante(e.currentTarget, [['Versiones anteriores…', () => versiones(p)], ['Quitar de la nube…', () => quitar(p)]]) })));
  };
  const versiones = async (p) => {
    let l; try { l = (await nubePide('versiones', { id: p.id })).lista; } catch (e) { return aviso(e.message, 8000); }
    if (!l.length) return aviso(`«${p.nombre}» solo tiene la versión actual.`);
    velo.remove(); const v = await dialogo('Versiones anteriores de «' + p.nombre + '»', [{ id: 'v', etiqueta: 'Versión', tipo: 'sel', valor: l[0].archivo, opciones: l.map((x) => ({ v: x.archivo, t: nubeDe(x) })) }, { tipo: 'nota', etiqueta: 'Se abre como un proyecto aparte. El actual no cambia.' }], 'Abrir');
    if (v) nubeBajar(p.id, { anterior: v.v });
  };
  const quitar = async (p) => {
    const n = p.movil ? (await movilNube({ op: 'listar', ruta: p.movil + '/tomas' }).catch(() => ({ lista: [] }))).lista.filter((x) => x.endsWith('.json')).length : 0;
    if ((await preguntar(`¿Quitar «${p.nombre}» de la nube?`, (p.aqui ? 'La copia de este ordenador se queda. ' : 'Este ordenador no tiene copia de este proyecto. ') + 'En la nube se borra con sus versiones anteriores y no se puede recuperar. También desaparece del móvil' + (n ? `, con ${n === 1 ? 'una toma' : n + ' tomas'} que aún no has traído` : '') + '.', ['Quitar de la nube', 'Cancelar'])) !== 0) return;
    try { await nubePide('quitar', { id: p.id }); delete NUBE.vers[p.id]; if (A.P.nube?.id === p.id) { delete A.P.nube; marcarSucio(); } } catch (e) { aviso(e.message, 8000); } pinta();
  };
  await pinta();
}
$('bNube').onclick = async (e) => {
  if (NUBE.ocupada) { estado('Cancelando…'); window.est.nubeProyecto('cancelar'); return; }
  const b = e.currentTarget, c = await nubeCuenta(); menuFlotante(b, [['Subir a la nube', () => nubeSubir()], ['Abrir desde la nube…', () => nubeAbrir()], ...(c ? [] : [['Entrar en mi cuenta…', async () => { if (await movilEntrar()) aviso('Ya estás dentro.'); }]])]);
};
// ---------- plugins al cambiar de ordenador ----------
// El motor identifica cada plugin por «formato-nombre-archivo-código». El archivo cambia de Windows a Mac, pero el código y el nombre son los mismos.
const plugPartes = (id) => { const m = /^([^-]+)-(.*)-([0-9a-f]+)-([0-9a-f]+)$/i.exec(id || ''); return m && { formato: m[1], nombre: m[2].toLowerCase().trim(), uid: m[4].toLowerCase() }; };
function plugsDe(P) { const r = []; const andar = (t) => { const de = t.nombre; if (t.vsti?.id) r.push({ o: t.vsti, de, callado: t.congelada }); for (const x of t.inserts || []) if (x?.tipo === 'vst' && x.id) r.push({ o: x, de, callado: t.congelada }); if (t.congelado?.orig) andar({ ...t.congelado.orig, nombre: de, congelada: true }); }; for (const t of [...P.pistas, ...(P.rack || []), P.master]) if (t) andar(t); return r; }
/** Cambia los plugins del proyecto por los mismos de este ordenador. Devuelve los que no están instalados. */
function plugEquivalentes(P, lista) {
  const hay = lista.map((p) => ({ id: p.id, q: plugPartes(p.id) })).filter((x) => x.q), ids = new Set(lista.map((p) => p.id)), falta = [];
  for (const { o, de, callado } of plugsDe(P)) {
    if (ids.has(o.id)) continue; const q = plugPartes(o.id), mismos = q ? hay.filter((x) => x.q.formato === q.formato) : [], c = mismos.find((x) => x.q.uid === q.uid && x.q.nombre === q.nombre) || mismos.find((x) => x.q.uid === q.uid) || mismos.find((x) => x.q.nombre === q.nombre);
    if (c) o.id = c.id; else if (!callado) falta.push({ nombre: o.nombre || q?.nombre || o.id, de });   // una pista congelada suena sin su plugin. En otro formato (VST2 frente a VST3) los ajustes no sirven: no se cambia a escondidas
  }
  return falta;
}
async function plugAjustar(P) {
  A.faltanPlugins = []; if (!A.motorDisponible || !plugsDe(P).length) return;
  if (!PLUG.lista.length) { await window.est.motorOrden({ cmd: 'lista' }); for (let i = 0; i < 30 && !PLUG.lista.length; i++) await new Promise((r) => setTimeout(r, 100)); }
  if (!PLUG.lista.length) A.faltanPlugins = plugsDe(P); if (!PLUG.lista.length) return setTimeout(() => aviso('Este proyecto usa plugins y en este ordenador aún no se han buscado. Abre Estudio → Plugins VST, pulsa «Buscar plugins instalados» y vuelve a abrirlo.', 14000), 800);
  const falta = (A.faltanPlugins = plugEquivalentes(P, PLUG.lista)); if (!falta.length) return;
  const n = [...new Set(falta.map((x) => x.nombre))], en = [...new Set(falta.map((x) => x.de))];
  setTimeout(() => aviso(`En este ordenador ${n.length === 1 ? 'falta' : 'faltan'}: ${n.join(', ')} (${en.slice(0, 4).join(', ')}${en.length > 4 ? '…' : ''}). Sus ajustes se conservan. Instálalos, o congela esas pistas (❄) en el otro ordenador.`, 14000), 1200);
}
