// El proyecto completo en la nube, para seguir en otro ordenador. El trabajo pesado lo hace motor/nube-proyecto.js; aquí van las preguntas y la ventana.
// A.P.nube = { id, version }: qué proyecto de la nube es este y de qué versión parte.
const NUBE = { ocupada: false };
const nubePide = async (que, d) => { const r = await window.est.nubeProyecto(que, d); if (!r.ok) { const e = new Error(r.error); e.sesion = r.sesion; e.cancelado = r.cancelado; throw e; } return r; };
const nubeMB = (b) => (b >= 1073741824 ? (b / 1073741824).toFixed(1).replace('.', ',') + ' GB' : b >= 1048576 ? Math.round(b / 1048576) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
function nubeCuando(iso) { const d = new Date(iso), h = d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }), dias = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5); return (dias === 0 ? 'hoy' : dias === 1 ? 'ayer' : d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) })) + ' a las ' + h; }
const nubeDe = (x) => `${nubeCuando(x.fecha)}, desde «${x.equipo}»`;
/** Hace algo largo con el avance a la vista. Mientras tanto, el botón ☁ sirve para cancelar. Si falta la cuenta, la pide y repite. */
async function nubeLarga(fn) {
  if (NUBE.ocupada) { aviso('Ya hay una subida o descarga en marcha.'); return null; }
  for (;;) {
    NUBE.ocupada = true; $('bNube').textContent = '✕ Cancelar'; estado('Conectando con la nube…');
    try { return await fn(); }
    catch (e) { if (e.cancelado) { aviso('Cancelado. No se ha cambiado nada.', 4000); return null; } if (!e.sesion) { aviso(e.message, 9000); return null; } estado(''); if (!(await movilEntrar(e.message))) return null; }
    finally { NUBE.ocupada = false; $('bNube').textContent = '☁ Nube'; estado(''); }
  }
}
window.est.al('nube', (d) => { if (NUBE.ocupada) estado(`☁ ${d.texto}… ${d.total ? Math.min(100, Math.floor(d.hecho / d.total * 100)) : 0} % de ${nubeMB(d.total)}`); });

async function nubeSubir(forzar) {
  if (!A.P || A.grab) return; if (NUBE.ocupada) return aviso('Ya hay una subida o descarga en marcha.'); if (!(await movilSesion())) return;
  const primera = !A.P.nube; if (primera) A.P.nube = { id: crypto.randomUUID() };   // el código se fija ya: si se corta la red, al repetir sigue donde estaba
  if ((primera || A.sucio || !A.archivo) && !(await guardar())) return aviso('Para subirlo a la nube, guarda antes el proyecto.');
  const archivo = A.archivo, id = A.P.nube.id, nombre = A.P.nombre;
  const r = await nubeLarga(() => nubePide('subir', { dir: A.dir, archivo, id, version: A.P.nube.version, forzar })); if (!r) return;
  if (r.conflicto) {
    const q = await window.est.confirmar(`«${nombre}» tiene una versión distinta en la nube`, `Se subió ${nubeDe(r.conflicto)}, y este ordenador no la tiene.\n\nSi subes la tuya, la otra no se pierde: queda en «Versiones anteriores».`, ['Subir la mía', 'Abrir la de la nube', 'Cancelar']);
    if (q === 0) return nubeSubir(true); if (q === 1) return nubeBajar(id); return;
  }
  if (A.archivo === archivo) A.P.nube = { id, version: r.version };
  if (r.sinCambios) return aviso(`«${nombre}» ya estaba al día en la nube.`, 4000);
  aviso(`«${nombre}» está en la nube${r.trozos > 1 ? ` (${nubeMB(r.bytes)} subidos)` : ''}. En el otro ordenador: ☁ Nube → «Abrir desde la nube…».`, 9000);
}
async function nubeBajar(id, extra = {}) {
  if (A.grab) return; if (!(await confirmarCambios())) return; A.sucio = false; if (A.motor?.sonando) stop();
  const r = await nubeLarga(() => nubePide('bajar', { id, ...extra })); if (!r) return;
  if (r.conflicto) {
    const q = await window.est.confirmar('Hay cambios en los dos ordenadores', `La nube tiene una versión de ${nubeDe(r.conflicto)}. Aquí también hay cambios que no subiste.\n\nPuedes abrir la de la nube en una carpeta aparte: la de este ordenador no se toca.`, ['Abrir la de la nube aparte', 'Abrir la de este ordenador', 'Cancelar']);
    if (q === 0) return nubeBajar(id, { copia: true }); if (q === 1) return abrirProyecto(r.archivo); return;
  }
  await abrirProyecto(r.archivo); if (r.yaEstaba && r.cambiado) aviso('Este ordenador tiene cambios que aún no has subido a la nube.', 7000);
}
const NUBE_AQUI = { '': 'Solo en la nube', igual: 'Al día en este ordenador', cambios: 'Aquí hay cambios sin subir', viejo: 'La nube es más nueva', distinto: 'Cambios aquí y en la nube' };
async function nubeAbrir() {
  if (A.grab) return; if (NUBE.ocupada) return aviso('Ya hay una subida o descarga en marcha.'); if (!(await movilSesion())) return;
  const caja = el('div', { class: 'plLista nubeLista' }), velo = el('div', { class: 'velo', tabindex: '-1' }, el('div', { class: 'dlg nubeDlg' }, el('h3', { text: 'Abrir desde la nube' }), caja, el('div', { class: 'bots' }, el('button', { text: 'Cerrar', onclick: () => velo.remove() }))));
  velo.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Escape') velo.remove(); }; docActivo().body.append(velo); velo.focus();
  const pinta = async () => {
    caja.replaceChildren(el('div', { class: 'vacio', text: 'Buscando proyectos…' })); let r;
    try { r = await nubePide('lista'); } catch (e) { velo.remove(); if (e.sesion && (await movilEntrar(e.message))) return nubeAbrir(); if (!e.sesion) aviso(e.message, 8000); return; }
    caja.replaceChildren(); if (!r.lista.length) caja.append(el('div', { class: 'vacio', text: 'Todavía no hay proyectos completos en la nube. Abre uno y pulsa ☁ Nube → «Subir a la nube».' }));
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
    if ((await window.est.confirmar(`¿Quitar «${p.nombre}» de la nube?`, (p.aqui ? 'La copia de este ordenador se queda. ' : 'Este ordenador no tiene copia de este proyecto. ') + 'En la nube se borra con sus versiones anteriores y no se puede recuperar.', ['Quitar de la nube', 'Cancelar'])) !== 0) return;
    try { await nubePide('quitar', { id: p.id }); if (A.P.nube?.id === p.id) { delete A.P.nube; marcarSucio(); } } catch (e) { aviso(e.message, 8000); } pinta();
  };
  await pinta();
}
$('bNube').onclick = async (e) => {
  if (NUBE.ocupada) { estado('Cancelando…'); window.est.nubeProyecto('cancelar'); return; }
  menuFlotante(e.currentTarget, [['Subir a la nube', () => nubeSubir()], ['Abrir desde la nube…', () => nubeAbrir()]]);
};
/** Al abrir un proyecto que está en la nube: avisa si otro ordenador subió una versión distinta. En silencio si no hay conexión. */
async function nubeAvisar() { try { const n = A.P?.nube; if (!n || !(await window.est.movilCuenta()).email) return; const r = await nubePide('mirar', n); if (r.nueva && A.P.nube?.id === n.id) aviso(`La nube tiene otra versión de este proyecto: ${nubeDe(r.nueva)}. Para verla: ☁ Nube → «Abrir desde la nube…».`, 12000); } catch {} }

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
  if (!A.motorDisponible || !plugsDe(P).length) return;
  if (!PLUG.lista.length) { await window.est.motorOrden({ cmd: 'lista' }); for (let i = 0; i < 30 && !PLUG.lista.length; i++) await new Promise((r) => setTimeout(r, 100)); }
  if (!PLUG.lista.length) return setTimeout(() => aviso('Este proyecto usa plugins y en este ordenador aún no se han buscado. Abre Estudio → Plugins VST, pulsa «Buscar plugins instalados» y vuelve a abrirlo.', 14000), 800);
  const falta = plugEquivalentes(P, PLUG.lista); if (!falta.length) return;
  const n = [...new Set(falta.map((x) => x.nombre))], en = [...new Set(falta.map((x) => x.de))];
  setTimeout(() => aviso(`En este ordenador ${n.length === 1 ? 'falta' : 'faltan'}: ${n.join(', ')} (${en.slice(0, 4).join(', ')}${en.length > 4 ? '…' : ''}). Sus ajustes se conservan. Instálalos, o congela esas pistas (❄) en el otro ordenador.`, 14000), 1200);
}
