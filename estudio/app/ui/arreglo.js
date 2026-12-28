// Ventana de proyecto: lista de pistas (cabeceras), regla y visor de eventos con sus herramientas.
const REGLA = 26, ALTO_AUTO = 54, ALTO_CAPA = 40;
const lienzo = $('lienzo'), g2 = lienzo.getContext('2d');
const HERR = [['sel', '➤', 'Seleccionar (1). Otra vez 1: puntero de tiempo, que al estirar un evento cambia su velocidad'], ['div', '✂', 'Dividir (3)'], ['bor', '⌫', 'Borrar (5)'], ['dib', '✎', 'Dibujar (8)'], ['mut', '✕', 'Enmudecer (7)'], ['magia', '', 'Selección mágica (9): marca un tramo de una pista y pide al asistente qué quieres ahí']];
const SVG_MAGIA = '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><defs><linearGradient id="gMagia" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f472b6"/><stop offset=".35" stop-color="#fbbf24"/><stop offset=".65" stop-color="#34d399"/><stop offset="1" stop-color="#60a5fa"/></linearGradient></defs><rect x="4.2" y="2" width="2.6" height="16" rx="1.3" fill="url(#gMagia)"/><path d="M13 3.2l1.1 2.9 2.9 1.1-2.9 1.1L13 11.2l-1.1-2.9L9 7.2l2.9-1.1z" fill="url(#gMagia)"/><path d="M15.2 12.2l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" fill="url(#gMagia)"/></svg>';

/** Elige herramienta. El puntero tiene dos modos: normal, y de tiempo (estirar un borde cambia la velocidad del evento). Volver a elegirlo pasa de uno a otro. */
function elegirHerr(id) {
  A.selTiempo = id === 'sel' && A.herramienta === 'sel' ? !A.selTiempo : false; const era = A.herramienta; A.herramienta = id; pintarHerramientas();
  if (id === 'sel' && era === 'sel') aviso(A.selTiempo ? 'Puntero de tiempo: arrastra un borde y el evento se estira o se encoge entero.' : 'Puntero normal: arrastra un borde y el evento se recorta.', 2600);
}
const punteroTiempo = () => A.herramienta === 'sel' && !!A.selTiempo;
const SVG_TIEMPO = '<svg viewBox="0 0 20 20" width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 2.5v9.6l2.7-2.4 1.8 4 1.7-.8-1.8-3.9h3.4z" fill="currentColor" stroke="none"/><circle cx="14" cy="14" r="4.3"/><path d="M14 11.8V14l1.6 1"/></svg>';
function pintarHerramientas() {
  const h = $('herr'); h.innerHTML = '';
  for (const [id, ic, tit] of HERR) { const b = el('button', { class: (A.herramienta === id ? 'on' : '') + (id === 'magia' ? ' magia' : ''), title: tit, text: ic, onclick: () => elegirHerr(id) }); if (id === 'magia') b.innerHTML = SVG_MAGIA; if (id === 'sel' && punteroTiempo()) { b.innerHTML = SVG_TIEMPO; b.classList.add('tiempo'); b.title = 'Puntero de tiempo: al estirar un borde cambia la velocidad del evento. Pulsa 1 para volver al puntero normal'; } h.append(b); }
  if (A.herramienta !== 'magia') A.magia = null;
  $('bRejilla').classList.toggle('on', A.rejilla.on);
  lienzo.style.cursor = { sel: 'default', div: 'col-resize', bor: 'not-allowed', dib: 'crosshair', mut: 'pointer', magia: 'text' }[A.herramienta];
}
$('bRejilla').onclick = () => { A.rejilla.on = !A.rejilla.on; pintarHerramientas(); };
$('selRejilla').onchange = (e) => { A.rejilla.div = e.target.value === 'c' ? compas() : +e.target.value; e.target.blur(); pintar(); };
const menuAnadir = (pre = '') => [[[icono('audio'), pre + 'Audio…'], () => anadirPista('audio')], [[icono('inst'), pre + 'Instrumento…'], () => anadirPista('inst')], [[icono('fx'), pre + 'Canal FX…'], () => anadirPista('fx')], [[icono('grupo'), pre + 'Canal de grupo…'], () => anadirPista('grupo')], ['-'], [[icono('carpeta'), pre + 'Carpeta'], () => anadirPista('carpeta')]];
$('bMasPista').onclick = (e) => menuFlotante(e.currentTarget, menuAnadir());
// Clic derecho en la zona de pistas, fuera de una cabecera: añadir una pista
for (const id of ['cabeceras', 'cabArriba']) $(id).addEventListener('contextmenu', (e) => { if (e.target.closest('.cab') || e.target.closest('button')) return; e.preventDefault(); menuFlotante(e, menuAnadir('Añadir: ')); });
// Menú de una cabecera cuando hay varias pistas seleccionadas
function menuVarias(e) {
  const ts = pistasSel(), n = ts.length, cs = A.P.pistas.filter((x) => x.tipo === 'carpeta' && !ts.includes(x) && !ts.some((t) => t.tipo === 'carpeta' && dentroDe(x, t)));
  menuFlotante(e, [['Enmudecer o activar las ' + n + ' pistas (M)', () => conmutarSel('mute')], ['Solo de las ' + n + ' pistas (S)', () => conmutarSel('solo')], ['📱 Enviar al móvil, o dejar de enviar', () => { const t = ts.find((x) => x.tipo === 'carpeta' || movilHoja(x)); if (t) movilConmutar(t); }], ['Bounce de la selección…', () => bouncePista()], ['❄ Congelar las seleccionadas', () => congelarPistas(ts.flatMap((t) => (t.tipo === 'carpeta' ? descendientes(t) : [t])))], ...(ts.some((t) => t.congelado) ? [['❄ Descongelar las seleccionadas', () => descongelarPistas(ts.flatMap((t) => (t.tipo === 'carpeta' ? descendientes(t) : [t])))]] : []), ['-'],
    ...cs.map((c) => [[icono('carpeta'), 'Mover a «' + c.nombre + '»'], () => soltarPistas(ts, c, 'dentro')]), [[icono('carpeta'), 'Nueva carpeta con estas pistas'], carpetaConSel],
    ...(ts.some((t) => padreDe(t)) ? [['Sacar de la carpeta', () => { antes(); for (const t of ts) { const p = padreDe(t), ab = p && padreDe(p); if (!p || ts.includes(p)) continue; if (ab) t.carpeta = ab.id; else delete t.carpeta; } estructura(); }]] : []),
    ['-'], ['Suprimir ' + n + ' pistas', borrarPistas], ['-'], ...menuAnadir('Añadir: ')]);
}
$('bAsis').onclick = () => abrirAsistente();
// Botones generales de la cabecera: apagan de golpe todos los M o todos los S que haya encendidos
function quitarTodos(k) { const todas = [...A.P.pistas, ...(A.P.rack || [])]; if (!todas.some((t) => t[k])) return; antes(); for (const t of todas) t[k] = false; A.motor.aplicarMute(); pintarCabeceras(); pintarMezclador(); }
$('bQuitaMute').onclick = (e) => { e.currentTarget.blur(); quitarTodos('mute'); };
$('bQuitaSolo').onclick = (e) => { e.currentTarget.blur(); quitarTodos('solo'); };
$('bCongelaTodo').onclick = (e) => { e.currentTarget.blur(); congelarTodo(); };
$('bIA').onclick = (e) => menuFlotante(e.currentTarget, [[[icono('grupo'), 'Separar en pistas (voz, batería, bajo…)'], () => ordenIA('separar')], [[icono('inst'), 'Convertir audio a MIDI'], () => ordenIA('midi')], [[icono('inst'), 'Crear batería desde el audio (Pads)'], () => kitDeSeleccion()], ['-'], [[icono('audio'), 'Detectar tempo del evento'], detectarTempoSel]]);

/** Filas del visor: una por pista y, debajo, sus carriles de automatización visibles. */
function filas() {
  const f = []; let y = 0;
  for (const t of pistasVista()) { const h = Math.max(24, Math.round((t.alto || 64) * (A.zoomV || 1))); f.push({ tipo: 'pista', t, y, h }); y += h; if (t.capasVis && t.capas?.length) for (const capa of t.capas) { f.push({ tipo: 'capa', t, capa, y, h: ALTO_CAPA }); y += ALTO_CAPA; } if (t.autoVis) for (const param of t.autoCarriles) { f.push({ tipo: 'auto', t, param, y, h: ALTO_AUTO }); y += ALTO_AUTO; } }
  f.total = y; return f;
}
const fracAuto = (param, v) => (AUTO[param]?.lin ? (v - AUTO[param].min) / (AUTO[param].max - AUTO[param].min) : param === 'pan' ? (v + 1) / 2 : dbAFader(v));
const valAuto = (param, f) => { const i = AUTO[param]; if (i?.lin) { const v = i.min + clamp(f, 0, 1) * (i.max - i.min); return i.escalon ? (v < 64 ? 0 : 127) : param === 'pb' ? Math.round(v * 20) / 20 : Math.round(v); } return param === 'pan' ? clamp(f * 2 - 1, -1, 1) : faderADb(clamp(f, 0, 1)); };
const paramsAuto = (t) => ['vol', 'pan', ...t.envios.map((e, i) => (e ? 'env' + i : null)).filter(Boolean), ...(t.tipo === 'inst' ? CC_INST : [])];

// ---------- cabeceras ----------
const menuCarpetas = (t) => [...A.P.pistas.filter((x) => x.tipo === 'carpeta' && x !== t && x.id !== t.carpeta && !dentroDe(x, t)).map((x) => [[icono('carpeta'), 'Mover a «' + x.nombre + '»'], () => moverACarpeta(t, x)]), [[icono('carpeta'), 'Nueva carpeta con esta pista'], () => anadirCarpeta(t)], ...(padreDe(t) ? [['Sacar de la carpeta', () => { antes(); const p = padreDe(padreDe(t)); if (p) t.carpeta = p.id; else delete t.carpeta; estructura(); }]] : [])];
// Arrastrar una cabecera: cambia el orden o la mete en una carpeta. Arrastrar su borde inferior: cambia la altura.
{
  const cont = $('cabInt'), linea = el('div', { class: 'lineaDrop' }); let d = null;
  const cabEn = (y) => [...cont.querySelectorAll('.cab[data-id]')].find((c) => { const r = c.getBoundingClientRect(); return y >= r.top && y < r.bottom; });
  cont.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button,select,input')) return; const c = e.target.closest('.cab[data-id]'); if (!c) return;
    const t = pista(c.dataset.id), r = c.getBoundingClientRect();
    if (e.clientY > r.bottom - 6) { d = { tipo: 'alto', t, y0: e.clientY, h0: t.alto || 64 }; cont.setPointerCapture(e.pointerId); e.preventDefault(); } else d = { tipo: 'mover', t, y0: e.clientY };
  });
  cont.addEventListener('pointermove', (e) => {
    if (!d) { const c = e.target.closest?.('.cab[data-id]'); cont.style.cursor = c && e.clientY > c.getBoundingClientRect().bottom - 6 ? 'ns-resize' : ''; return; }
    if (d.tipo === 'alto') { if (!d.hecho) { antes(); d.hecho = true; } d.t.alto = clamp(Math.round(d.h0 + (e.clientY - d.y0) / (A.zoomV || 1)), 26, 320); todo(); return; }
    if (!d.activo) { if (Math.abs(e.clientY - d.y0) < 6) return; d.activo = true; cont.setPointerCapture(e.pointerId); cont.classList.add('arrastrando'); }
    const c = cabEn(e.clientY), o = c && pista(c.dataset.id); d.dest = null;
    const grupo = hayVarias() && A.selPistas.has(d.t.id) ? pistasSel() : [d.t]; d.grupo = grupo;
    if (!o || grupo.includes(o) || grupo.some((g) => g.tipo === 'carpeta' && dentroDe(o, g))) { linea.remove(); return; }
    const r = c.getBoundingClientRect(), cr = cont.getBoundingClientRect(), f = (e.clientY - r.top) / r.height;
    d.dest = o; d.modo = o.tipo === 'carpeta' ? (f < 0.3 ? 'antes' : 'dentro') : f < 0.5 ? 'antes' : 'despues';
    linea.className = 'lineaDrop' + (d.modo === 'dentro' ? ' dentro' : ''); linea.style.top = ((d.modo === 'despues' ? r.bottom : r.top) - cr.top - (d.modo === 'dentro' ? 0 : 1)) + 'px'; linea.style.height = d.modo === 'dentro' ? r.height + 'px' : '';
    cont.append(linea);
  });
  const fin = () => { const x = d; d = null; linea.remove(); cont.classList.remove('arrastrando'); if (x?.tipo === 'mover' && x.activo && x.dest) { if (x.grupo?.length > 1) soltarPistas(x.grupo, x.dest, x.modo); else soltarPista(x.t, x.dest, x.modo); } };
  cont.addEventListener('pointerup', fin); cont.addEventListener('pointercancel', fin);
}
// ---------- zoom horizontal y vertical (esquina inferior derecha) ----------
{
  const zh = $('zoomH').querySelector('input'), zv = $('zoomV').querySelector('input');
  zh.oninput = () => { const ancho = $('lienzo').clientWidth, centro = A.scrollX + ancho / 2 / A.zoom; A.zoom = 2 * Math.pow(300, +zh.value); A.scrollX = Math.max(0, centro - ancho / 2 / A.zoom); pintar(); };
  zv.oninput = () => { A.zoomV = 0.4 * Math.pow(7.5, +zv.value); todo(); };
  zh.onchange = zv.onchange = (e) => e.target.blur();
  zv.ondblclick = () => { A.zoomV = 1; todo(); };
}
const ctrlDe = (e) => e.ctrlKey || (MAC && e.metaKey);
function sincZoom() { const zh = $('zoomH').querySelector('input'), zv = $('zoomV').querySelector('input'); if (document.activeElement !== zh) zh.value = Math.log(A.zoom / 2) / Math.log(300); if (document.activeElement !== zv) zv.value = Math.log((A.zoomV || 1) / 0.4) / Math.log(7.5); }
function pintarCabeceras() {
  if (typeof MED !== 'undefined') MED.cab = [];
  { const todas = [...A.P.pistas, ...(A.P.rack || [])]; $('bQuitaMute').classList.toggle('on', todas.some((t) => t.mute)); $('bQuitaSolo').classList.toggle('on', todas.some((t) => t.solo)); $('bCongelaTodo').classList.toggle('on', A.P.pistas.some((t) => t.congelado)); }
  const c = $('cabInt'); c.innerHTML = ''; $('numPistas').textContent = `${A.P.pistas.length} pista${A.P.pistas.length === 1 ? '' : 's'}`;
  for (const f of filas()) {
    const t = f.t;
    if (f.tipo === 'pista' && t.tipo === 'carpeta') {
      const hs = descendientes(t), bt = (cls, txt, tit, on, fn) => el('button', { class: cls + (on ? ' on' : ''), title: tit, text: txt, onclick: (e) => { e.stopPropagation(); fn(); } });
      const // S en una carpeta respeta las pistas muteadas de dentro, salvo que lo estén todas
        grupo = (k) => (k === 'solo' && hs.some((h) => !h.mute) ? hs.filter((h) => !h.mute || h.solo) : hs), todas = (k) => hs.length > 0 && grupo(k).every((h) => h[k]), poner = (k) => { antes(); const v = !todas(k); (v ? grupo(k) : hs).forEach((h) => { h[k] = v; }); A.motor.aplicarMute(); pintarCabeceras(); pintarMezclador(); };
      const cab = el('div', { class: 'cab carp' + (t.id === A.selPista ? ' sel' : '') + (hayVarias() && A.selPistas.has(t.id) ? ' selm' : ''), style: `height:${f.h}px;--niv:${nivelDe(t)}`, 'data-id': t.id }, el('span', { class: 'col', style: `background:${t.color}` }),
        el('div', { class: 'cuerpo' }, el('div', { class: 'f1' },
          bt('av', t.cerrada ? '▸' : '▾', 'Abrir / cerrar la carpeta', false, () => { t.cerrada = !t.cerrada; marcarSucio(); todo(); }), icono('carpeta'),
          el('span', { class: 'nombre', text: t.nombre, title: 'Clic con la pista elegida, o doble clic, para renombrar' }), movilMarca(t), el('span', { class: 'ruta', text: hs.length + (hs.length === 1 ? ' pista' : ' pistas') }),
          bt('m', 'M', 'Enmudecer todas sus pistas', todas('mute'), () => poner('mute')), bt('s', 'S', 'Solo de todas sus pistas', todas('solo'), () => poner('solo')))));
      cab.onclick = (e) => { const ren = clicNombre(e, t); elegirPista(t, e); focoPista(); pintarCabeceras(); pintarInspector(); if (ren) renombrarPista(t); };
      cab.ondblclick = (e) => { if (e.target.closest('button, input') || e.target.classList.contains('nombre')) return; renombrar(cab.querySelector('.nombre'), t); };
      cab.oncontextmenu = (e) => { e.preventDefault(); if (hayVarias() && A.selPistas.has(t.id)) return menuVarias(e); elegirPista(t); pintarCabeceras(); menuFlotante(e, [['Subir', () => moverPista(t, -1)], ['Bajar', () => moverPista(t, 1)], ['Color…', () => elegirColor(t)], ['-'], ...menuCarpetas(t), ['-'], ['Suprimir carpeta (conserva sus pistas)', borrarPistas], ['-'], ...menuAnadir('Añadir: ')]); };
      c.append(cab);
    } else if (f.tipo === 'pista') {
      const bot = (cls, txt, tit, on, fn) => el('button', { class: cls + (on ? ' on' : ''), title: tit, text: txt, onclick: (e) => { e.stopPropagation(); fn(); } });
      const a = t.auto, leer = Object.values(a).some((x) => x.leer), escr = Object.values(a).some((x) => x.escribir);
      const cab = el('div', { class: 'cab' + (t.id === A.selPista ? ' sel' : '') + (hayVarias() && A.selPistas.has(t.id) ? ' selm' : '') + (t.carpeta && pista(t.carpeta) ? ' hija' : '') + (t.congelado ? ' congelada' : ''), style: `height:${f.h}px;--niv:${nivelDe(t)}`, 'data-id': t.id },
        el('span', { class: 'col', style: `background:${t.color}` }),
        el('div', { class: 'cuerpo' },
          el('div', { class: 'f1' }, icono(t.congelado ? 'inst' : t.tipo), el('span', { class: 'nombre', text: t.nombre, title: 'Clic con la pista elegida, o doble clic, para renombrar' }), t.tipo === 'audio' || t.tipo === 'inst' ? movilMarca(t) : null,
            el('span', { class: 'ruta', text: t.out !== 'master' ? '→ ' + (pista(t.out)?.nombre || '') : '' })),
          el('div', { class: 'f2' },
            bot('m' + (muteEnEspera(t) ? ' espera' : ''), 'M', muteEnEspera(t) ? 'Mute en espera: vuelve al quitar el solo (S)' : 'Enmudecer (M)', t.mute && !muteEnEspera(t), () => { antes(); t.mute = !t.mute; A.motor.aplicarMute(); pintarCabeceras(); pintarMezclador(); }),
            bot('s', 'S', 'Solo (S)', t.solo, () => { antes(); t.solo = !t.solo; A.motor.aplicarMute(); pintarCabeceras(); pintarMezclador(); }),
            (t.tipo === 'audio' || t.tipo === 'inst') && !t.congelado ? bot('rec', '●', 'Activar grabación', t.arm, () => { t.arm = !t.arm; pintarCabeceras(); }) : null,
            (t.tipo === 'audio' || t.tipo === 'inst') && !t.congelado ? bot('mon', '🔈', 'Monitor', t.monitor, () => { t.monitor = !t.monitor; A.ctx.resume(); conectarMonitores(); pintarCabeceras(); }) : null,
            bot('r', 'R', 'Leer automatización', leer, () => { antes(); const v = !leer; t.autoCarriles.forEach((p) => { (a[p] ||= { leer: false, escribir: false, puntos: [] }).leer = v; }); reiniciarSiSuena(); todo(); }),
            bot('w', 'W', 'Escribir automatización', escr, () => { const v = !escr; for (const p of ['vol', 'pan', ...t.envios.map((e, i) => (e ? 'env' + i : null)).filter(Boolean)]) (a[p] ||= { leer: false, escribir: false, puntos: [] }).escribir = v; todo(); }),
            bot('e', 'e', 'Editar configuraciones de canal', false, () => abrirCanal(t)),
            t.congelado || congelable(t) ? bot('cg', '❄', t.congelado ? 'Descongelar: vuelven las notas, el instrumento y sus plugins' : 'Congelar: graba el instrumento en audio y descarga el plugin', !!t.congelado, () => (t.congelado ? descongelarPistas([t]) : congelarPistas([t]))) : null,
            t.tipo === 'grupo' ? bot('g', '=', 'Edición en grupo: editar a la vez los eventos de sus pistas (K)', t.edGrupo, () => { t.edGrupo = !t.edGrupo; marcarSucio(); pintarCabeceras(); }) : null,
            t.capas?.length ? bot('capas', '⧉' + t.capas.length, 'Capas: versiones anteriores de esta pista. Solo suena la de arriba.', t.capasVis, () => { t.capasVis = !t.capasVis; todo(); }) : null,
            bot('av', t.autoVis ? '▴' : '▾', 'Mostrar / ocultar automatización', false, () => { t.autoVis = !t.autoVis; todo(); }))));
      cab.onclick = (e) => { const ren = clicNombre(e, t); elegirPista(t, e); focoPista(); pintarCabeceras(); pintarInspector(); pintarMezclador(); if (ren) renombrarPista(t); };
      cab.ondblclick = (e) => { if (e.target.closest('button, input') || e.target.classList.contains('nombre')) return; renombrar(cab.querySelector('.nombre'), t); };
      cab.oncontextmenu = (e) => { e.preventDefault(); if (hayVarias() && A.selPistas.has(t.id)) return menuVarias(e); elegirPista(t); pintarCabeceras(); menuFlotante(e, [['Duplicar pista', duplicarPista], ['Bounce de esta pista…', () => bouncePista()], ...(t.congelado ? [['❄ Descongelar pista', () => descongelarPistas([t])]] : congelable(t) ? [['❄ Congelar pista', () => congelarPistas([t])]] : []), ['Suprimir pista', borrarPistas], ['Color…', () => elegirColor(t)], ['Subir', () => moverPista(t, -1)], ['Bajar', () => moverPista(t, 1)], ['-'], ...menuCarpetas(t), ['-'], ['Más alta', () => { t.alto = Math.min(200, (t.alto || 64) + 24); todo(); }], ['Más baja', () => { t.alto = Math.max(40, (t.alto || 64) - 24); todo(); }], ['-'], ...menuAnadir('Añadir: ')]); };
      if (typeof MED !== 'undefined') { const mc = el('canvas', { class: 'medCab', width: 9, height: Math.max(12, f.h - 8) }); cab.append(mc); MED.cab.push({ id: t.id, cv: mc }); }
      c.append(cab);
    } else if (f.tipo === 'capa') {
      const k = f.capa;
      c.append(el('div', { class: 'cab cabAuto cabCapa', style: `height:${f.h}px`, title: 'Capa guardada. No suena hasta que la subas.' }, el('span', { class: 'col', style: `background:${t.color};opacity:.4` }), el('div', { class: 'cuerpo' },
        el('div', { class: 'f1' }, el('span', { class: 'nombre', text: k.nombre, title: 'Clic con la pista elegida, o doble clic, para renombrar', ondblclick: (e) => renombrar(e.target, k) })),
        el('div', { class: 'f2' },
          el('button', { text: '↑ Usar', title: 'Subir esta capa: pasa a sonar, y lo que suena ahora baja a su sitio', onclick: () => capaUsar(t, k) }),
          t.tipo === 'audio' ? el('button', { text: '▶', title: 'Escuchar esta capa sola (otro clic la para)', onclick: () => capaEscuchar(t, k) }) : null,
          el('button', { text: '⌫', title: 'Borrar esta capa', onclick: () => capaBorrar(t, k) })))));
    } else {
      const usados = t.autoCarriles, a = (t.auto[f.param] ||= { leer: true, escribir: false, puntos: [] });
      const sel = el('select', { onchange: (e) => { antes(); t.autoCarriles[t.autoCarriles.indexOf(f.param)] = e.target.value; todo(); } });
      for (const p of paramsAuto(t)) if (p === f.param || !usados.includes(p)) sel.append(el('option', { value: p, text: autoInfo(p).nombre }));
      sel.value = f.param;
      c.append(el('div', { class: 'cab cabAuto', style: `height:${f.h}px` }, el('span', { class: 'col', style: `background:${t.color};opacity:.4` }), el('div', { class: 'cuerpo' }, el('div', { class: 'f1' }, sel),
        el('div', { class: 'f2' },
          el('button', { class: 'r' + (a.leer ? ' on' : ''), text: 'R', title: 'Leer', onclick: () => { antes(); a.leer = !a.leer; reiniciarSiSuena(); todo(); } }), el('button', { class: 'w' + (a.escribir ? ' on' : ''), text: 'W', title: 'Escribir', onclick: () => { a.escribir = !a.escribir; todo(); } }),
          el('button', { text: '＋', title: 'Añadir carril de automatización', onclick: () => { const libre = paramsAuto(t).find((p) => !usados.includes(p)); if (libre) { t.autoCarriles.push(libre); todo(); } } }),
          el('button', { text: '－', title: 'Quitar este carril', onclick: () => { if (t.autoCarriles.length > 1) t.autoCarriles = t.autoCarriles.filter((p) => p !== f.param); else t.autoVis = false; todo(); } }),
          el('button', { text: '⌫', title: 'Borrar todos los puntos', onclick: () => { antes(); a.puntos = []; reiniciarSiSuena(); pintar(); } })))));
    }
  }
  c.style.transform = `translateY(${-A.scrollY}px)`;
  if (plugProgreso.pista) marcarCargando();
}
/** ¿Tiene el mute puesto, pero suena porque está en solo? */
function muteEnEspera(t) { return !!t.mute && sinMute(A.P).has(t.id); }
/** Un clic en el nombre de la pista ya elegida lo abre para escribir. El primer clic solo elige: así un atajo de teclado no pisa el nombre. */
const clicNombre = (e, t) => e.target.classList?.contains('nombre') && t.id === A.selPista && !hayVarias() && !e.ctrlKey && !e.metaKey && !e.shiftKey;
const renombrarPista = (t) => renombrar($$(`.cab[data-id="${t.id}"] .nombre`)[0], t);
function renombrar(span, t) {
  if (!span || span.tagName === 'INPUT') return; let hecho = false;
  const i = el('input', { class: 'ren', value: t.nombre }); span.replaceWith(i); i.focus(); i.select();
  const fin = (ok) => { if (hecho) return; hecho = true; if (ok && i.value.trim() && i.value.trim() !== t.nombre) { antes(); t.nombre = i.value.trim().slice(0, 60); } todo(); };
  i.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') fin(true); if (e.key === 'Escape') fin(false); }; i.onblur = () => fin(true); for (const ev of ['onclick', 'ondblclick', 'onpointerdown', 'onmousedown']) i[ev] = (e) => e.stopPropagation();
}
function elegirColor(t) { const m = COLORES.map((c) => [el('span', { class: 'muestra', style: `background:${c}` }), () => { antes(); t.color = c; todo(); }]); menuFlotante(document.querySelector(`.cab[data-id="${t.id}"]`), m); }

// ---------- menú flotante ----------
function cerrarFlotantes() { $$('.menu').forEach((m) => m.remove()); }
function menuFlotante(ancla, items) {
  cerrarFlotantes();
  const m = el('div', { class: 'menu' }); for (const [txt, fn, on] of items) m.append(txt === '-' ? el('hr') : el('button', { class: on ? 'on' : '', onclick: () => { cerrarFlotantes(); fn(); } }, txt));
  const d = ancla.ownerDocument || ancla.view?.document || document, w = d.defaultView || window; d.body.append(m);
  const r = ancla.getBoundingClientRect ? ancla.getBoundingClientRect() : { left: ancla.clientX, bottom: ancla.clientY, top: ancla.clientY };
  m.style.left = Math.min(r.left, w.innerWidth - m.offsetWidth - 6) + 'px'; m.style.top = (r.bottom + m.offsetHeight > w.innerHeight ? Math.max(4, r.top - m.offsetHeight) : r.bottom + 2) + 'px';
  setTimeout(() => d.addEventListener('pointerdown', function f(e) { if (!m.contains(e.target)) { cerrarFlotantes(); d.removeEventListener('pointerdown', f); } }), 0);
}

// ---------- dibujo ----------
const xDe = (b) => (b - A.scrollX) * A.zoom, bDe = (x) => x / A.zoom + A.scrollX;
function dibujarRejilla(g, w, y0, y1, zoom, scroll, fuerte) {
  const c = compas(), b0 = Math.floor(scroll / c) * c, pxComp = c * zoom; let paso = 1; while (pxComp * paso < 46) paso *= 2;
  for (let b = b0; (b - scroll) * zoom < w; b += c) {
    const n = Math.round(b / c), x = Math.round((b - scroll) * zoom) + 0.5;
    if (n % paso === 0) { g.strokeStyle = fuerte ? '#34343f' : '#2a2a33'; g.beginPath(); g.moveTo(x, y0); g.lineTo(x, y1); g.stroke(); }
    if (paso === 1 && zoom > 9) { g.strokeStyle = '#1d1d25'; const sub = A.rejilla.div < 1 && zoom * A.rejilla.div > 7 ? A.rejilla.div : 1; for (let k = sub; k < c - 1e-6; k += sub) { const xx = Math.round((b + k - scroll) * zoom) + 0.5; g.beginPath(); g.moveTo(xx, y0); g.lineTo(xx, y1); g.stroke(); } }
  }
  return paso;
}
function dibujarOnda(g, p, x, y, w, h, t0, t1, color, k = 1) {   // k: ganancia con la que se dibuja
  if (!p) return; const d = p.datos, mid = y + h / 2, x0 = Math.max(0, Math.floor(x)), x1 = Math.min(g.canvas.clientWidth, Math.ceil(x + w)); g.fillStyle = color;
  for (let px = x0; px < x1; px++) {
    const a = Math.floor((t0 + (px - x) / w * (t1 - t0)) * p.porSeg), b = Math.max(a + 1, Math.floor((t0 + (px + 1 - x) / w * (t1 - t0)) * p.porSeg)); let m = 0;
    for (let i = Math.max(0, a); i < b && i < d.length; i++) if (d[i] > m) m = d[i];
    const al = Math.max(0.5, Math.sqrt(Math.min(1, m * k)) * (h / 2 - 1)); g.fillRect(px, mid - al, 1, al * 2);
  }
}
// ---------- fundidos de los eventos de audio ----------
// Cada evento tiene un triángulo en cada esquina de arriba. Al arrastrarlo cambia el largo del fundido. Con el botón derecho se elige la curva.
const FUND = { alto: 11, ancho: 10 };
const fundPx = (c, r) => ({ xi: r.x + beat(c.fin || 0) * A.zoom, xo: r.x + r.w - beat(c.fout || 0) * A.zoom });
function fundidoEn(c, r, x, y) {
  if (r.w < 34 || y < r.y || y > r.y + FUND.alto + 2) return null; const { xi, xo } = fundPx(c, r);
  // si los dos triángulos se tocan, gana el más cercano
  const di = x >= xi - 3 && x <= xi + FUND.ancho + 2 ? Math.abs(x - xi - 4) : Infinity, dn = x <= xo + 3 && x >= xo - FUND.ancho - 2 ? Math.abs(x - xo + 4) : Infinity;
  return di === Infinity && dn === Infinity ? null : di <= dn ? 'in' : 'out';
}
function dibujarFundidos(g, c, r, activo) {
  const { xi, xo } = fundPx(c, r), y0 = r.y, y1 = r.y + r.h, N = 24;
  const zona = (xa, xb, tipo, sube) => {   // xa: borde del evento; xb: fin del fundido
    if (Math.abs(xb - xa) < 2) return; const pts = []; for (let i = 0; i <= N; i++) { const u = i / N, v = curvaFundido(tipo | 0, sube ? u : 1 - u); pts.push([sube ? xa + (xb - xa) * u : xb + (xa - xb) * u, y1 - v * (y1 - y0)]); }
    g.fillStyle = 'rgba(0,0,0,.42)'; g.beginPath(); g.moveTo(xa, y0); g.lineTo(xb, y0); if (sube) for (let i = N; i >= 0; i--) g.lineTo(pts[i][0], pts[i][1]); else for (let i = 0; i <= N; i++) g.lineTo(pts[i][0], pts[i][1]); g.closePath(); g.fill();
    g.strokeStyle = 'rgba(255,255,255,.85)'; g.lineWidth = 1.2; g.beginPath(); pts.forEach((q, i) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]))); g.stroke(); g.lineWidth = 1;
  };
  zona(r.x, xi, c.cin, true); zona(r.x + r.w, xo, c.cout, false);
  if (!activo || r.w < 34) return; const a = FUND.ancho - 1;
  g.fillStyle = '#fff'; g.strokeStyle = 'rgba(0,0,0,.6)';
  g.beginPath(); g.moveTo(xi, y0 + 1); g.lineTo(xi + a, y0 + 1); g.lineTo(xi, y0 + 1 + a); g.closePath(); g.fill(); g.stroke();
  g.beginPath(); g.moveTo(xo, y0 + 1); g.lineTo(xo - a, y0 + 1); g.lineTo(xo, y0 + 1 + a); g.closePath(); g.fill(); g.stroke();
}
// Volumen del evento: un cuadrado arriba, en el centro. Se arrastra hacia arriba o hacia abajo. Doble clic: 0 dB.
const GAN = { min: -48, max: 12, porPx: 0.2 };
const ganEn = (c, r, x, y) => r.w >= 60 && y >= r.y && y <= r.y + FUND.alto + 2 && Math.abs(x - (r.x + r.w / 2)) <= 7;
const fmtGan = (v) => (v > 0 ? '+' : '') + v.toFixed(1) + ' dB';
function dibujarGanancia(g, c, r, activo) {
  const cx = r.x + r.w / 2, v = c.gan || 0;
  if (v && r.w >= 60) { g.fillStyle = 'rgba(255,255,255,.85)'; g.fillText(fmtGan(v), cx + 9, r.y + 2); }
  if (!activo || r.w < 60) return; g.fillStyle = v ? '#fbbf24' : '#fff'; g.strokeStyle = 'rgba(0,0,0,.6)'; g.beginPath(); g.rect(cx - 4.5, r.y + 1.5, 9, 9); g.fill(); g.stroke();
}
const fmtFundido = (s) => (s < 1 ? Math.round(s * 1000) + ' ms' : s.toFixed(2) + ' s');
function menuFundido(e, c, lado) {
  const k = lado === 'in' ? 'cin' : 'cout', largo = lado === 'in' ? 'fin' : 'fout', poner = (f) => { antes(); for (const q of clipsFundido(c)) f(q); reiniciarSiSuena(); pintar(); };
  menuFlotante(e, [...CURVAS_FUNDIDO.map((n, i) => [n, () => poner((q) => { q[k] = i; }), (c[k] | 0) === i]), ['-'], [lado === 'in' ? 'Quitar el fundido de entrada' : 'Quitar el fundido de salida', () => poner((q) => { q[largo] = 0; })]]);
}
/** El evento y, si está seleccionado, los demás eventos de audio seleccionados: el fundido se aplica a todos. */
function clipsFundido(c) { if (!A.selClips.has(c.id)) return [c]; const l = []; for (const t of A.P.pistas) if (t.tipo === 'audio') for (const q of t.clips) if (A.selClips.has(q.id)) l.push(q); return l.length ? l : [c]; }
function rectClip(t, c, f) { return { x: xDe(c.ini), y: REGLA + f.y - A.scrollY + 1, w: Math.max(2, largoClip(t, c) * A.zoom), h: f.h - 2 }; }
function dibujarArreglo() {
  if (!A.P) return;
  const cont = $('zonaLienzo'), w = cont.clientWidth, h = cont.clientHeight, dpr = devicePixelRatio || 1;
  if (lienzo.width !== Math.round(w * dpr) || lienzo.height !== Math.round(h * dpr)) { lienzo.width = Math.round(w * dpr); lienzo.height = Math.round(h * dpr); lienzo.style.width = w + 'px'; lienzo.style.height = h + 'px'; }
  const g = g2; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = '#0f0f13'; g.fillRect(0, 0, w, h);
  sincZoom(); const F = filas(); A.scrollY = clamp(A.scrollY, 0, Math.max(0, F.total - (h - REGLA) + 40)); $('cabInt').style.transform = `translateY(${-A.scrollY}px)`;
  g.save(); g.beginPath(); g.rect(0, REGLA, w, h - REGLA); g.clip();
  for (const f of F) { const y = REGLA + f.y - A.scrollY; if (y > h || y + f.h < REGLA) continue; g.fillStyle = f.tipo === 'auto' || f.tipo === 'capa' ? '#101016' : f.t.id === A.selPista ? '#17171f' : '#13131a'; g.fillRect(0, y, w, f.h - 1); }
  dibujarRejilla(g, w, REGLA, h, A.zoom, A.scrollX);
  g.font = '11px system-ui, sans-serif'; g.textBaseline = 'top';
  for (const f of F) {
    const t = f.t, y = REGLA + f.y - A.scrollY; if (y > h || y + f.h < REGLA) continue;
    if (f.tipo === 'pista') {
      for (const c of t.clips) {
        const r = rectClip(t, c, f); if (r.x > w || r.x + r.w < 0) continue; const sel = A.selClips.has(c.id);
        g.globalAlpha = c.mute ? 0.35 : 1; g.fillStyle = t.color + (sel ? '55' : '30'); g.beginPath(); g.roundRect(r.x, r.y, r.w, r.h, 4); g.fill();
        g.save(); g.beginPath(); g.rect(Math.max(0, r.x), r.y, Math.min(w, r.w), r.h); g.clip();
        if (t.tipo === 'audio') { const b = bufDe(c); const pv = arr.estira?.get(c.id) || c; if (b) dibujarOnda(g, picosDe(c), r.x, r.y + 12, r.w, r.h - 13, pv.off, pv.off + pv.dur, t.color, dbAGan(c.gan || 0)); else { g.fillStyle = '#f87171'; g.fillText('Falta el audio', r.x + 5, r.y + 16); } dibujarFundidos(g, c, r, A.herramienta === 'sel' && (sel || arr.sobre === c.id)); dibujarGanancia(g, c, r, A.herramienta === 'sel' && (sel || arr.sobre === c.id)); if (tieneProceso(c)) { g.fillStyle = '#fff'; g.globalAlpha = 0.7; g.fillText((c.warp?.length ? '⇔' : '') + (c.afin?.notas.some((n) => n.des || n.recto) ? ' ♯' : ''), r.x + r.w - 26, r.y + 2); g.globalAlpha = c.mute ? 0.35 : 1; } }
        else if (c.notas.length) { let lo = 127, hi = 0; for (const n of c.notas) { if (n.n < lo) lo = n.n; if (n.n > hi) hi = n.n; } const rango = Math.max(12, hi - lo + 1), ah = Math.max(1.5, (r.h - 16) / rango); g.fillStyle = t.color; for (const n of c.notas) g.fillRect(r.x + n.t * A.zoom, r.y + 13 + (r.h - 16) - (n.n - lo + 1) / rango * (r.h - 16), Math.max(1.5, n.d * A.zoom - 0.5), ah); }
        g.fillStyle = sel ? '#fff' : '#d4d4dc'; g.fillText(c.nombre || '', Math.max(r.x, 0) + 5 + (t.tipo === 'audio' ? Math.max(FUND.ancho, beat(c.fin || 0) * A.zoom - Math.max(0, -r.x)) + 2 : 0), r.y + 2); g.restore();
        g.strokeStyle = sel ? '#fff' : t.color; g.lineWidth = sel ? 1.5 : 1; g.beginPath(); g.roundRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, 4); g.stroke(); g.lineWidth = 1; g.globalAlpha = 1;
      }
      if (A.grab && (A.grab.audio.includes(t) || A.grab.inst.includes(t))) { const x = xDe(A.grab.b0), ww = Math.max(2, (A.cursor - A.grab.b0) * A.zoom); g.fillStyle = 'rgba(239,68,68,.3)'; g.fillRect(x, y + 1, ww, f.h - 2); g.strokeStyle = '#ef4444'; g.strokeRect(x + 0.5, y + 1.5, ww, f.h - 3);
        // la onda de lo que se va grabando (100 picos por segundo)
        const pc = A.grab.picos; if (t.tipo === 'audio' && pc.length > 1) { const s = pc.length / 100; g.save(); g.beginPath(); g.rect(x, y + 1, ww, f.h - 2); g.clip(); dibujarOnda(g, { datos: pc, porSeg: 100 }, x, y + 4, beat(s) * A.zoom, f.h - 8, 0, s, '#fecaca'); g.restore(); } }
    } else if (f.tipo === 'capa') {
      // capa guardada: sus eventos, apagados, para ver qué hay debajo
      g.globalAlpha = 0.55;
      for (const c of f.capa.clips) { const r = rectClip(t, c, f); if (r.x > w || r.x + r.w < 0) continue;
        g.fillStyle = t.color + '22'; g.beginPath(); g.roundRect(r.x, r.y + 1, r.w, r.h - 2, 3); g.fill();
        g.save(); g.beginPath(); g.rect(Math.max(0, r.x), r.y, Math.min(w, r.w), r.h); g.clip();
        if (t.tipo === 'audio') { if (bufDe(c)) dibujarOnda(g, picosDe(c), r.x, r.y + 3, r.w, r.h - 6, c.off, c.off + c.dur, t.color, dbAGan(c.gan || 0)); }
        else if (c.notas?.length) { let lo = 127, hi = 0; for (const n of c.notas) { if (n.n < lo) lo = n.n; if (n.n > hi) hi = n.n; } const rango = Math.max(12, hi - lo + 1); g.fillStyle = t.color; for (const n of c.notas) g.fillRect(r.x + n.t * A.zoom, r.y + 3 + (r.h - 8) - (n.n - lo + 1) / rango * (r.h - 8), Math.max(1, n.d * A.zoom - 1), 2); }
        g.restore(); g.strokeStyle = t.color; g.setLineDash([3, 3]); g.beginPath(); g.roundRect(r.x + 0.5, r.y + 1.5, r.w - 1, r.h - 3, 3); g.stroke(); g.setLineDash([]); }
      g.globalAlpha = 1;
    } else {
      const a = t.auto[f.param], pts = a?.puntos || [], yDe = (v) => y + f.h - 5 - fracAuto(f.param, v) * (f.h - 10), est = AUTO[f.param]?.inst ? AUTO[f.param].def : f.param === 'vol' ? t.vol : f.param === 'pan' ? t.pan : t.envios[+f.param.slice(3)]?.nivel ?? -60;
      g.strokeStyle = t.color; g.globalAlpha = a?.leer ? 1 : 0.4; g.lineWidth = 1.5; g.beginPath();
      if (!pts.length) { g.setLineDash([4, 4]); g.moveTo(0, yDe(est)); g.lineTo(w, yDe(est)); }
      else { g.moveTo(0, yDe(pts[0].v)); for (const p of pts) g.lineTo(xDe(p.t), yDe(p.v)); g.lineTo(w, yDe(pts[pts.length - 1].v)); }
      g.stroke(); g.setLineDash([]); g.lineWidth = 1; g.fillStyle = '#fff'; for (const p of pts) { const x = xDe(p.t); if (x < -5 || x > w + 5) continue; g.beginPath(); g.arc(x, yDe(p.v), arr.punto === p ? 5 : 3.2, 0, 7); g.fill(); }
      g.globalAlpha = 1;
    }
  }
  // La IA está trabajando sobre este tramo: brillo de colores en movimiento mientras dura
  if (A.iaObra) { const o = A.iaObra, x0 = Math.max(0, xDe(o.ini)), x1 = Math.min(w, xDe(o.fin)), seg = performance.now() / 1000;
    const fs = F.filter((f) => f.tipo === 'pista' && (!o.pistas || o.pistas.includes(f.t.id))), rects = fs.length && o.pistas ? fs.map((f) => [REGLA + f.y - A.scrollY + 1, f.h - 2]) : [[REGLA, Math.min(h - REGLA, F.total - A.scrollY)]];
    if (x1 > x0) for (const [y0, hh] of rects) { if (y0 > h || y0 + hh < REGLA) continue;
      const largo = 420, d = (seg * 160) % largo, gr = g.createLinearGradient(x0 - largo + d, 0, x0 + d, 0); [['#f472b6', 0], ['#fbbf24', 0.2], ['#34d399', 0.4], ['#60a5fa', 0.6], ['#a78bfa', 0.8], ['#f472b6', 1]].forEach(([c, p]) => gr.addColorStop(p, c));
      g.save(); g.beginPath(); g.roundRect(x0, y0, x1 - x0, hh, 5); g.clip();
      // el degradado se repite a lo ancho
      g.globalAlpha = 0.20 + 0.08 * Math.sin(seg * 3); for (let x = x0 - largo + d; x < x1; x += largo) { const gg = g.createLinearGradient(x, 0, x + largo, 0); [['#f472b6', 0], ['#fbbf24', 0.2], ['#34d399', 0.4], ['#60a5fa', 0.6], ['#a78bfa', 0.8], ['#f472b6', 1]].forEach(([c, p]) => gg.addColorStop(p, c)); g.fillStyle = gg; g.fillRect(x, y0, largo, hh); }
      // una franja de luz que cruza el tramo
      const bx = x0 + (((seg * 0.55) % 1) * (x1 - x0 + 160)) - 80, luz = g.createLinearGradient(bx - 80, 0, bx + 80, 0); luz.addColorStop(0, 'rgba(255,255,255,0)'); luz.addColorStop(0.5, 'rgba(255,255,255,.28)'); luz.addColorStop(1, 'rgba(255,255,255,0)'); g.globalAlpha = 1; g.fillStyle = luz; g.fillRect(bx - 80, y0, 160, hh);
      g.restore(); g.strokeStyle = gr; g.lineWidth = 2; g.beginPath(); g.roundRect(x0 + 1, y0 + 1, Math.max(2, x1 - x0 - 2), hh - 2, 5); g.stroke(); g.lineWidth = 1; } }
  if (A.magia) { const fm = F.find((f) => f.tipo === 'pista' && f.t.id === A.magia.pista); if (fm) { const x0 = xDe(A.magia.ini), x1 = xDe(A.magia.fin), y0 = REGLA + fm.y - A.scrollY, gr = g.createLinearGradient(x0, 0, Math.max(x1, x0 + 1), 0); [['#f472b6', 0], ['#fbbf24', 0.25], ['#34d399', 0.5], ['#60a5fa', 0.75], ['#a78bfa', 1]].forEach(([c, p]) => gr.addColorStop(p, c)); g.save(); g.globalAlpha = 0.2; g.fillStyle = gr; g.fillRect(x0, y0, x1 - x0, fm.h); g.globalAlpha = 1; g.strokeStyle = gr; g.lineWidth = 2; g.strokeRect(x0 + 1, y0 + 1, Math.max(0, x1 - x0 - 2), fm.h - 2); g.restore(); } }
  if (arr.caja) { const c = arr.caja; g.strokeStyle = '#8b5cf6'; g.fillStyle = 'rgba(139,92,246,.12)'; g.fillRect(c.x0, c.y0, c.x1 - c.x0, c.y1 - c.y0); g.strokeRect(c.x0 + 0.5, c.y0 + 0.5, c.x1 - c.x0, c.y1 - c.y0); }
  g.restore();
  // Regla: compases, localizadores y cursor
  g.fillStyle = '#17171d'; g.fillRect(0, 0, w, REGLA); g.strokeStyle = '#26262f'; g.beginPath(); g.moveTo(0, REGLA - 0.5); g.lineTo(w, REGLA - 0.5); g.stroke();
  if (A.loc.r > A.loc.l) { g.fillStyle = A.loc.ciclo ? 'rgba(139,92,246,.45)' : 'rgba(161,161,170,.18)'; g.fillRect(xDe(A.loc.l), 0, (A.loc.r - A.loc.l) * A.zoom, REGLA - 1); if (A.loc.ciclo) { g.fillStyle = 'rgba(139,92,246,.06)'; g.fillRect(xDe(A.loc.l), REGLA, (A.loc.r - A.loc.l) * A.zoom, h); } }
  const c = compas(), pxComp = c * A.zoom; let paso = 1; while (pxComp * paso < 46) paso *= 2;
  g.fillStyle = '#9a9aa8'; g.textBaseline = 'middle'; g.font = '11px system-ui, sans-serif';
  for (let b = Math.floor(A.scrollX / c) * c; xDe(b) < w; b += c) { const n = Math.round(b / c); if (n % paso) continue; const x = Math.round(xDe(b)) + 0.5; g.strokeStyle = '#3a3a46'; g.beginPath(); g.moveTo(x, REGLA - 9); g.lineTo(x, REGLA); g.stroke(); g.fillText(String(n + 1), x + 4, REGLA / 2 - 1); }
  const xc = Math.round(xDe(A.cursor)) + 0.5; g.strokeStyle = '#fff'; g.beginPath(); g.moveTo(xc, 0); g.lineTo(xc, h); g.stroke(); g.fillStyle = '#fff'; g.beginPath(); g.moveTo(xc - 5, 0); g.lineTo(xc + 5, 0); g.lineTo(xc, 7); g.fill();
}

// ---------- interacción ----------
const arr = { arrastre: null, caja: null, punto: null, sobre: null };
function filaEn(y) { const yy = y - REGLA + A.scrollY; return filas().find((f) => yy >= f.y && yy < f.y + f.h) || null; }
function clipEn(x, y) {
  const f = filaEn(y); if (!f || f.tipo !== 'pista') return { f };
  for (let i = f.t.clips.length - 1; i >= 0; i--) { const c = f.t.clips[i], r = rectClip(f.t, c, f); if (x >= r.x && x <= r.x + r.w) { const au = f.t.tipo === 'audio' && A.herramienta === 'sel', gan = au && ganEn(c, r, x, y), fund = au && !gan ? fundidoEn(c, r, x, y) : null; return { f, c, fund, gan, borde: fund ? null : r.w > 16 && x - r.x < 6 ? 'izq' : r.w > 16 && r.x + r.w - x < 6 ? 'der' : null }; } }
  return { f };
}
function puntoEn(f, x, y) { const a = f.t.auto[f.param]; if (!a) return null; const y0 = REGLA + f.y - A.scrollY; return a.puntos.find((p) => Math.abs(xDe(p.t) - x) < 7 && Math.abs(y0 + f.h - 5 - fracAuto(f.param, p.v) * (f.h - 10) - y) < 8) || null; }
const pos = (e) => { const r = lienzo.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

// Botón central (clic de la rueda): arrastrar la vista del arreglo, como con una mano
lienzo.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
lienzo.addEventListener('pointerdown', (e) => {
  if (e.button === 1) { e.preventDefault(); cerrarFlotantes(); lienzo.setPointerCapture(e.pointerId); const p = pos(e); arr.arrastre = { tipo: 'mano', x0: p.x, y0: p.y, sx: A.scrollX, sy: A.scrollY }; lienzo.style.cursor = 'grabbing'; return; }
  if (e.button !== 0) return; cerrarFlotantes(); document.activeElement?.blur?.(); A.ctx?.resume(); A.focoEditor = false; A.foco = null;
  const { x, y } = pos(e), b = bDe(x); lienzo.setPointerCapture(e.pointerId);
  A.rejilla.inv = y > REGLA && (e.ctrlKey || (MAC && e.metaKey)) && A.rejilla.on;   // Ctrl mantenida: sin imán mientras dure
  if (y < REGLA) {
    if (MAC ? e.metaKey : e.ctrlKey) { A.loc.l = ajustar(b); if (A.loc.r < A.loc.l) A.loc.r = A.loc.l; pintarTransporte(); pintar(); return; }
    if (e.altKey) { A.loc.r = ajustar(b); if (A.loc.l > A.loc.r) A.loc.l = A.loc.r; pintarTransporte(); pintar(); return; }
    arr.arrastre = { tipo: 'cursor' }; irA(ajustar(b)); return;
  }
  if (A.herramienta === 'magia') { const fm = filaEn(y); if (!fm || fm.tipo !== 'pista' || fm.t.tipo === 'carpeta') { A.magia = null; pintar(); return; } const b0 = Math.max(0, ajustar(b)); A.selClips.clear(); A.selPista = fm.t.id; A.magia = { pista: fm.t.id, ini: b0, fin: b0 }; arr.arrastre = { tipo: 'magia', b0 }; pintarCabeceras(); pintar(); return; }
  const h = clipEn(x, y), f = h.f; if (!f) { A.selClips.clear(); irA(ajustar(b)); return; }
  if (f.tipo === 'capa') { A.selPista = f.t.id; irA(ajustar(b)); pintarCabeceras(); return; }   // las capas se manejan desde su cabecera
  if (f.tipo === 'auto') {
    const a = (f.t.auto[f.param] ||= { leer: true, escribir: false, puntos: [] }), y0 = REGLA + f.y - A.scrollY; let p = puntoEn(f, x, y);
    if (A.herramienta === 'bor' && p) { antes(); a.puntos = a.puntos.filter((q) => q !== p); reiniciarSiSuena(); pintar(); return; }
    antes(); if (!p) { p = { t: Math.max(0, ajustar(b)), v: valAuto(f.param, (y0 + f.h - 5 - y) / (f.h - 10)) }; a.puntos.push(p); a.puntos.sort((q, r) => q.t - r.t); a.leer = true; pintarCabeceras(); }
    arr.punto = p; arr.arrastre = { tipo: 'punto', f, a, p }; pintar(); return;
  }
  const t = f.t; if (A.selPista !== t.id) { A.selPista = t.id; pintarCabeceras(); pintarInspector(); pintarMezclador(); }
  if (t.congelado) { A.selClips.clear(); irA(ajustar(b)); aviso('Pista congelada: descongélala (❄) para editarla.', 2500); return; }
  const c = h.c;
  if (c) {
    // Cortar: si el evento pulsado está entre varios seleccionados, se cortan todos en ese punto; si no, solo él
    if (A.herramienta === 'div') { dividirEn(ajustar(b), conGrupo(A.selClips.has(c.id) && A.selClips.size > 1 ? A.selClips : [c.id])); return; }
    if (A.herramienta === 'bor') { A.selClips = new Set([c.id]); suprimir(); return; }
    if (A.herramienta === 'mut') { A.selClips = new Set([c.id]); enmudecerEventos(); return; }
    if (e.shiftKey) { if (A.selClips.has(c.id)) A.selClips.delete(c.id); else A.selClips.add(c.id); pintar(); return; }
    if (!A.selClips.has(c.id)) A.selClips = new Set([c.id]);
    if (h.gan) { arr.arrastre = { tipo: 'ganancia', c, y0: y, movido: false, orig: clipsFundido(c).map((q) => ({ q, g: q.gan || 0 })) }; pintar(); return; }
    if (h.fund) { arr.arrastre = { tipo: 'fundido', lado: h.fund, c, movido: false, x0: x }; pintar(); return; }
    const ids = [...conGrupo(A.selClips)];
    arr.arrastre = { tipo: h.borde ? (punteroTiempo() ? 'estirar' : 'borde') : 'mover', borde: h.borde, c, t, b0: b, x0: x, y0: y, movido: false, copia: e.altKey && !ctrlDe(e) && !h.borde, desliza: e.altKey && ctrlDe(e) && !h.borde, corteAlt: e.altKey && !ctrlDe(e) && !h.borde ? ajustar(b) : null, orig: ids.map((id) => { const cc = clip(id), tt = pistaDeClip(id); return { c: cc, t: tt, ini: cc.ini, off: cc.off, dur: cc.dur, len: cc.len, fila: A.P.pistas.indexOf(tt) }; }) };
    pintar(); return;
  }
  if (A.herramienta === 'dib' && t.tipo === 'inst') { antes(); const ini = ajustar(b, true) > b ? ajustar(b, true) - A.rejilla.div : ajustar(b, true), n = { id: uid(), nombre: t.nombre, ini: Math.max(0, ini), len: Math.max(A.rejilla.div, 1), notas: [] }; t.clips.push(n); A.selClips = new Set([n.id]); arr.arrastre = { tipo: 'crear', c: n }; pintar(); return; }
  A.selClips.clear(); arr.arrastre = { tipo: 'caja', x0: x, y0: y, b }; pintar();
});
lienzo.addEventListener('pointermove', (e) => {
  const { x, y } = pos(e), b = bDe(x), d = arr.arrastre;
  if (!d) { // cursor según lo que hay debajo
    if (A.herramienta !== 'sel') return; const h = y > REGLA ? clipEn(x, y) : {}; lienzo.style.cursor = h.gan ? 'ns-resize' : h.fund ? 'col-resize' : h.borde ? (punteroTiempo() ? 'col-resize' : 'ew-resize') : h.f?.tipo === 'auto' ? 'crosshair' : e.altKey && h.c ? (ctrlDe(e) ? 'ew-resize' : 'copy') : 'default'; arr.sobreEv = !!(h.c && !h.borde && !h.gan && !h.fund);
    const sobre = h.c && h.f.t.tipo === 'audio' ? h.c.id : null; if (sobre !== arr.sobre) { arr.sobre = sobre; pintar(); }
    if (h.gan) { estado(`Volumen del evento: ${fmtGan(h.c.gan || 0)} · arrastra arriba o abajo · doble clic: 0 dB`); return; }
    estado(h.fund ? `${h.fund === 'in' ? 'Fundido de entrada' : 'Fundido de salida'}: ${fmtFundido(h.c[h.fund === 'in' ? 'fin' : 'fout'] || 0)} · ${CURVAS_FUNDIDO[h.c[h.fund === 'in' ? 'cin' : 'cout'] | 0]} · arrastra para cambiarlo, botón derecho para la curva` : ''); return;
  }
  if (d.tipo === 'mano') { A.scrollX = Math.max(0, d.sx - (x - d.x0) / A.zoom); A.scrollY = Math.max(0, d.sy - (y - d.y0)); pintar(); return; }
  // Mayús invierte el imán al mover o recortar. Ctrl mantenida lo apaga mientras dure (si estaba encendido).
  A.rejilla.inv = ((e.ctrlKey || (MAC && e.metaKey)) && A.rejilla.on) || (e.shiftKey && (d.tipo === 'mover' || d.tipo === 'borde' || d.tipo === 'estirar'));
  if (d.tipo === 'cursor') { irA(ajustar(Math.max(0, b))); return; }
  if (d.tipo === 'magia') { const b1 = Math.max(0, ajustar(b)); A.magia.ini = Math.min(d.b0, b1); A.magia.fin = Math.max(d.b0, b1); pintar(); return; }
  if (d.tipo === 'punto') { const y0 = REGLA + d.f.y - A.scrollY, i = d.a.puntos.indexOf(d.p), min = i > 0 ? d.a.puntos[i - 1].t : 0, max = i < d.a.puntos.length - 1 ? d.a.puntos[i + 1].t : Infinity; d.p.t = clamp(ajustar(b), min, max); d.p.v = valAuto(d.f.param, (y0 + d.f.h - 5 - y) / (d.f.h - 10)); estado(`${autoInfo(d.f.param).nombre}: ${d.f.param === 'pan' ? (d.p.v * 100).toFixed(0) : fmtDb(d.p.v) + ' dB'}`); pintar(); return; }
  if (d.tipo === 'ganancia') {
    if (!d.movido) { if (Math.abs(y - d.y0) < 2) return; d.movido = true; antes(); }
    const dif = (d.y0 - y) * GAN.porPx * (e.shiftKey ? 0.25 : 1);   // Mayús: ajuste fino
    for (const o of d.orig) o.q.gan = clamp(Math.round((o.g + dif) * 10) / 10, GAN.min, GAN.max);
    estado(`Volumen del evento: ${fmtGan(d.c.gan)}`); pintar(); return;
  }
  if (d.tipo === 'fundido') {
    if (!d.movido) { if (Math.abs(x - d.x0) < 2) return; d.movido = true; antes(); }
    const s = d.lado === 'in' ? seg(b - d.c.ini) : seg(d.c.ini + beat(d.c.dur) - b);
    for (const q of clipsFundido(d.c)) { if (d.lado === 'in') q.fin = clamp(s, 0, Math.max(0, q.dur - (q.fout || 0))); else q.fout = clamp(s, 0, Math.max(0, q.dur - (q.fin || 0))); }
    estado(`${d.lado === 'in' ? 'Fundido de entrada' : 'Fundido de salida'}: ${fmtFundido(d.c[d.lado === 'in' ? 'fin' : 'fout'])}`); pintar(); return;
  }
  if (d.tipo === 'crear') { d.c.len = Math.max(A.rejilla.div, ajustar(b, true) - d.c.ini); pintar(); return; }
  if (d.tipo === 'caja') { arr.caja = { x0: Math.min(d.x0, x), y0: Math.min(d.y0, y), x1: Math.max(d.x0, x), y1: Math.max(d.y0, y) }; A.selClips.clear(); for (const f of filas()) if (f.tipo === 'pista' && !f.t.congelado) for (const c of f.t.clips) { const r = rectClip(f.t, c, f); if (r.x < arr.caja.x1 && r.x + r.w > arr.caja.x0 && r.y < arr.caja.y1 && r.y + r.h > arr.caja.y0) A.selClips.add(c.id); } pintar(); return; }
  // Alt + arrastrar: clona el evento (o los seleccionados) y lleva la copia a cualquier sitio y pista.
  // Ctrl + Alt + arrastrar sobre audio: desliza el sonido por dentro del evento. Los cortes (inicio y final) no se mueven.
  if (d.tipo === 'deslizar') { const au = d.orig.filter((o) => o.t.tipo === 'audio'); let dt = -(x - d.x0) / A.zoom * (60 / A.P.bpm), lo = -Infinity, hi = Infinity;
    // Todos los eventos seleccionados se deslizan lo mismo: el recorrido lo limita el que antes llegue al principio o al final de su audio
    for (const o of au) { const tope = Math.max(0, (bufDe(o.c)?.duration ?? o.off + o.dur) - o.c.dur); lo = Math.max(lo, -o.off); hi = Math.min(hi, tope - o.off); } dt = clamp(dt, Math.min(lo, 0), Math.max(hi, 0));
    for (const o of au) o.c.off = o.off + dt; estado('Deslizar el audio: ' + (d.c.off - (d.orig.find((o) => o.c === d.c)?.off || 0) >= 0 ? '+' : '') + (d.c.off - (d.orig.find((o) => o.c === d.c)?.off || 0)).toFixed(3) + ' s'); pintar(); return; }
  if (d.tipo === 'estirar') return moverEstirar(d, x, b);
  if (!d.movido) { if (Math.abs(x - d.x0) < 3 && Math.abs(y - d.y0) < 3) return; d.movido = true; antes();
    if (d.desliza && d.t.tipo === 'audio') { d.tipo = 'deslizar'; lienzo.style.cursor = 'ew-resize'; return; }
    if (d.copia) { lienzo.style.cursor = 'copy'; const nuevos = new Set(); for (const o of d.orig) { const n = JSON.parse(JSON.stringify(o.c)); n.id = uid(); o.t.clips.push(n); if (A.proc.has(o.c.id)) A.proc.set(n.id, A.proc.get(o.c.id)); o.c = n; nuevos.add(n.id); } A.selClips = nuevos; d.c = d.orig.find((o) => o.ini === d.c.ini && o.t === d.t)?.c || d.orig[0].c; } }
  const ref = d.orig.find((o) => o.c === d.c) || d.orig[0];
  if (d.tipo === 'mover') {
    const delta = ajustar(ref.ini + (b - d.b0)) - ref.ini, minIni = Math.min(...d.orig.map((o) => o.ini)), dd = Math.max(delta, -minIni);
    for (const o of d.orig) o.c.ini = o.ini + dd;
    // Cambio de pista: solo si todos los eventos caben en pistas del mismo tipo
    const fd = filaEn(y), fo = filaEn(d.y0); if (fd && fo && fd.tipo === 'pista' && fo.tipo === 'pista') { const salto = A.P.pistas.indexOf(fd.t) - A.P.pistas.indexOf(fo.t); if (d.orig.every((o) => { const dest = A.P.pistas[o.fila + salto]; return dest && dest.tipo === o.t.tipo; })) for (const o of d.orig) { const dest = A.P.pistas[o.fila + salto], act = pistaDeClip(o.c.id); if (dest !== act) { act.clips = act.clips.filter((q) => q !== o.c); dest.clips.push(o.c); } } }
  } else for (const o of d.orig) {
    const audio = o.t.tipo === 'audio', largo = audio ? beat(o.dur) : o.len, total = audio ? beat((bufDe(o.c)?.duration ?? o.off + o.dur)) : Infinity;
    if (d.borde === 'der') { const fin = clamp(ajustar(ref.ini + (audio ? beat(ref.dur) : ref.len) + (b - d.b0)), o.ini + 0.05, audio ? o.ini + total - beat(o.off) : Infinity), l = fin - o.ini; if (audio) o.c.dur = seg(l); else o.c.len = l; }
    else { const ini = clamp(ajustar(ref.ini + (b - d.b0)), audio ? Math.max(0, o.ini - beat(o.off)) : 0, o.ini + largo - 0.05), dx = ini - o.ini; o.c.ini = ini; if (audio) { o.c.off = o.off + seg(dx); o.c.dur = o.dur - seg(dx); } else { o.c.len = o.len - dx; o.c.notas = JSON.parse(JSON.stringify(o.notas0 ||= o.c.notas)).map((n) => ({ ...n, t: n.t - dx })); } }
  }
  pintar();
});
// ---------- puntero de tiempo: estirar un evento entero ----------
// El lado contrario queda quieto. Si hay varios elegidos (o en grupo), se estiran como un bloque: conservan sus distancias en proporción.
function moverEstirar(d, x, b) {
  const largo = (o) => (o.t.tipo === 'audio' ? beat(o.dur) : o.len);
  if (!d.movido) {
    if (Math.abs(x - d.x0) < 3) return; if (d.orig.some((o) => A.estirando?.has(o.c.id))) return estado('Espera: ese evento todavía se está ajustando.');
    d.movido = true; antes(); d.ancla = d.borde === 'der' ? Math.min(...d.orig.map((o) => o.ini)) : Math.max(...d.orig.map((o) => o.ini + largo(o))); for (const o of d.orig) if (o.t.tipo !== 'audio') o.notas0 = JSON.parse(JSON.stringify(o.c.notas));
    arr.estira = new Map(d.orig.filter((o) => o.t.tipo === 'audio').map((o) => [o.c.id, { off: o.off, dur: o.dur }]));   // mientras se arrastra se dibuja la onda de siempre, estirada
    d.min = 0.02; d.max = 50; for (const o of d.orig) { d.min = Math.max(d.min, 0.05 / largo(o)); if (o.t.tipo === 'audio') { const src = A.bufs.get(o.c.archivo)?.duration || o.dur, p = mapaWarp(o.c, src), v = (dstASrc(p, o.off + o.dur) - dstASrc(p, o.off)) / o.dur; d.min = Math.max(d.min, v / 4); d.max = Math.min(d.max, v * 4); } }   // el audio aguanta entre cuatro veces más rápido y cuatro más lento que el original
  }
  const ref = d.orig.find((o) => o.c === d.c) || d.orig[0], punta = ref.ini + (d.borde === 'der' ? largo(ref) : 0), va = Math.max(0, ajustar(punta + (b - d.b0))), k = (d.k = clamp((va - d.ancla) / (punta - d.ancla || 1e-6), d.min, Math.max(d.min, d.max)));
  for (const o of d.orig) { o.c.ini = Math.max(0, d.ancla + (o.ini - d.ancla) * k); if (o.t.tipo === 'audio') o.c.dur = o.dur * k; else { o.c.len = o.len * k; o.c.notas = o.notas0.map((n) => ({ ...n, t: n.t * k, d: n.d * k })); } }
  estado(`Estirar: duración ${(k * 100).toFixed(1).replace('.', ',')} % · velocidad ${(100 / k).toFixed(1).replace('.', ',')} %`); pintar();
}
async function soltarEstirar(d) {
  lienzo.style.cursor = 'default'; if (!d.movido) { arr.estira = null; pintar(); return; } const P = A.P, au = d.orig.filter((o) => o.t.tipo === 'audio'), ed = A.editor && d.orig.some((o) => o.c === A.editor.clip) ? A.editor.modoActual?.() : null, conEd = A.editor && d.orig.some((o) => o.c === A.editor.clip);
  if (Math.abs(d.k - 1) < 1e-6) { arr.estira = null; estado(''); pintar(); return; }
  A.estirando ||= new Set(); au.forEach((o) => A.estirando.add(o.c.id));
  for (const [i, o] of au.entries()) {
    const c = o.c, src = A.bufs.get(c.archivo)?.duration; if (!src) continue; const m = mapaWarp(c, src), dur = o.dur * d.k; c.warp = (m[0].dst > 1e-6 ? m : m.slice(1)).map((q) => ({ src: q.src, dst: q.dst * d.k })); c.off = o.off * d.k; c.dur = dur;
    for (const f of ['fin', 'fout']) if (c[f]) c[f] = Math.min(c[f], dur / 2);
    estado(au.length > 1 ? `Ajustando el audio… ${i + 1} de ${au.length}` : 'Ajustando el audio…'); try { await reprocesar(c, true); } catch (e) { console.warn('estirar', e); } A.estirando.delete(c.id); arr.estira?.delete(c.id); if (A.P !== P) break; pintar();
  }
  au.forEach((o) => A.estirando.delete(o.c.id)); arr.estira = null; estado(''); if (A.P !== P) { await reprocesarTodo(); A.motor.construir(); return pintar(); }   // se deshizo a mitad: vuelve a valer lo que diga el proyecto
  marcarSucio(); if (conEd) abrirEditor(A.editor.clip, ed); A.motor.construir(); reiniciarSiSuena(); pintar();
}
// Alt mantenida con la herramienta de selección: clona al arrastrar y corta con un clic
for (const ev of ['keydown', 'keyup']) window.addEventListener(ev, (e) => { if (e.key !== 'Alt' || A.herramienta !== 'sel' || arr.arrastre) return; if (ev === 'keyup') e.preventDefault(); lienzo.style.cursor = ev === 'keydown' && arr.sobreEv ? (ctrlDe(e) ? 'ew-resize' : 'copy') : 'default'; });
lienzo.addEventListener('pointerup', (e) => {
  const d = arr.arrastre; arr.arrastre = null; arr.caja = null; arr.punto = null; A.rejilla.inv = false; if (!d) return;
  if (d.tipo === 'mano') { pintarHerramientas(); return; }
  if (d.tipo === 'magia') { if (!A.magia || A.magia.fin - A.magia.ini < 0.24) { A.magia = null; pintar(); return; } pintar(); iaSeleccion(A.magia); return; }
  if (d.tipo === 'punto') { estado(''); reiniciarSiSuena(); }
  if (d.tipo === 'fundido' || d.tipo === 'ganancia') { estado(''); if (d.movido) reiniciarSiSuena(); pintar(); return; }
  if (d.tipo === 'estirar') { soltarEstirar(d); return; }
  if (d.tipo === 'deslizar') { estado(''); lienzo.style.cursor = 'default'; reiniciarSiSuena(); pintar(); return; }
  // Alt + clic con la herramienta de selección: corta ahí (todos los seleccionados).
  if (d.tipo === 'mover' && !d.movido && d.corteAlt != null) { dividirEn(d.corteAlt, conGrupo(A.selClips)); return; }
  if (d.tipo === 'caja' && !A.selClips.size && Math.abs(pos(e).x - d.x0) < 3) irA(ajustar(d.b));
  // Soltar un evento de audio sobre un pad: el evento vuelve a su sitio y el pad captura su tramo
  if (d.tipo === 'mover' && d.orig) { const pd = padBajo(e.clientX, e.clientY); if (pd) { for (const o of d.orig) { o.c.ini = o.ini; const act = pistaDeClip(o.c.id); if (act && act !== o.t) { act.clips = act.clips.filter((q) => q !== o.c); o.t.clips.push(o.c); } } const c = d.orig.map((o) => o.c).find((c) => c.archivo); pintar(); if (c) padDesdeClip(pd.t, pd.i, c).then(() => paneles.pads?.el?.padSoltado?.(pd.i)); else aviso('Solo se pueden soltar eventos de audio en un pad.'); return; } }
  if ((d.tipo === 'mover' || d.tipo === 'borde') && d.movido) reiniciarSiSuena();
  if (d.tipo === 'crear') abrirEditor(d.c);
  pintar();
});
lienzo.addEventListener('dblclick', (e) => {
  const { x, y } = pos(e), h = clipEn(x, y); if (y < REGLA || !h.f) return;
  if (h.f.tipo === 'capa' || h.f.t?.congelado) return;
  if (h.f.tipo === 'auto') { const p = puntoEn(h.f, x, y); if (p) { antes(); const a = h.f.t.auto[h.f.param]; a.puntos = a.puntos.filter((q) => q !== p); reiniciarSiSuena(); pintar(); } return; }
  if (h.gan) { antes(); for (const q of clipsFundido(h.c)) q.gan = 0; reiniciarSiSuena(); pintar(); return; }
  if (h.fund) return;
  if (h.c) return abrirEditor(h.c);
  if (h.f.t.tipo === 'inst') { antes(); const c = compas(), ini = Math.floor(bDe(x) / c) * c, n = { id: uid(), nombre: h.f.t.nombre, ini, len: c, notas: [] }; h.f.t.clips.push(n); A.selClips = new Set([n.id]); pintar(); abrirEditor(n); }
});
lienzo.addEventListener('contextmenu', (e) => {
  e.preventDefault(); const { x, y } = pos(e), h = clipEn(x, y); if (!h.c) return; if (!A.selClips.has(h.c.id)) A.selClips = new Set([h.c.id]); pintar();
  if (h.fund) return menuFundido(e, h.c, h.fund);
  const au = h.f.t.tipo === 'audio';
  menuFlotante(e, [['Abrir editor', () => abrirEditor(h.c)], ['Dividir en el cursor', () => dividirEn(ajustar(A.cursor))], ['Duplicar', duplicar], ['Enmudecer', enmudecerEventos], ['Renombrar…', async () => { const v = await dialogo('Renombrar evento', [{ id: 'n', etiqueta: 'Nombre', valor: h.c.nombre }]); if (v?.n) { antes(); h.c.nombre = v.n; pintar(); } }],
    ...(au ? [['-'], ['Hitpoints…', () => conEditorAudio((ed) => ed.modo('hit'))], ['AudioWarp…', () => conEditorAudio((ed) => ed.modo('warp'))], ['VariAudio…', () => conEditorAudio((ed) => ed.modo('afin'))], ['Detectar tempo…', detectarTempoSel], ['-'], ['Separar en pistas (IA)…', () => ordenIA('separar')], ['Convertir a MIDI (IA)…', () => ordenIA('midi')], ['Crear batería desde el audio…', () => kitDeSeleccion()]] : []), ['-'], ['Suprimir', suprimir]]);
});
lienzo.addEventListener('wheel', (e) => {
  e.preventDefault(); const { x } = pos(e);
  if (e.ctrlKey || e.metaKey) { const b = bDe(x); A.zoom = clamp(A.zoom * Math.exp(-e.deltaY * 0.0022), 2, 600); A.scrollX = Math.max(0, b - x / A.zoom); }
  else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) A.scrollX = Math.max(0, A.scrollX + (e.deltaX || e.deltaY) / A.zoom);
  else A.scrollY = Math.max(0, A.scrollY + e.deltaY);
  pintar();
}, { passive: false });
$('cabeceras').addEventListener('wheel', (e) => { A.scrollY = Math.max(0, A.scrollY + e.deltaY); pintar(); }, { passive: true });
new ResizeObserver(() => pintar()).observe($('zonaLienzo'));

// Soltar archivos (del sistema, o arrastrados desde Separador)
lienzo.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
lienzo.addEventListener('drop', (e) => {
  e.preventDefault(); const { x, y } = pos(e), rutas = [...e.dataTransfer.files].map((f) => window.est.rutaDe(f)).filter((p) => /\.(wav|mp3|flac|aiff?|m4a|ogg|opus|midi?)$/i.test(p));
  const f = y > REGLA ? filaEn(y) : null; importarArchivos(rutas, f?.t, Math.max(0, ajustar(bDe(x))));
});
