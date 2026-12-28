// Inspector, MixConsole, configuraciones de canal (inserts, EQ, envíos), transporte y zona inferior.

// ---------- controles comunes ----------
/** Deslizador que guarda el estado para deshacer al empezar a moverlo. */
function desliz(o) {
  const i = el('input', { type: 'range', min: o.min, max: o.max, step: o.paso || 0.001, class: o.clase || '', title: o.titulo || '' }); i.value = o.valor;
  let cogido = false;
  i.addEventListener('pointerdown', () => { if (!cogido) { cogido = true; antes(); } });
  i.addEventListener('input', () => { if (!cogido) { cogido = true; antes(); } o.cambio(+i.value); });
  const fin = () => { if (cogido) { cogido = false; o.fin?.(); } i.blur(); }; i.addEventListener('change', fin); i.addEventListener('pointerup', fin);
  if (o.doble != null) i.addEventListener('dblclick', () => { antes(); i.value = o.doble; o.cambio(+o.doble); o.fin?.(); });
  return i;
}
function cambiarVol(t, db) { t.vol = db; A.motor.ponerVol(t); tocar(t, 'vol', db); refrescarValores(t); }
function cambiarPan(t, v) { t.pan = Math.abs(v) < 0.03 ? 0 : v; A.motor.ponerPan(t); tocar(t, 'pan', t.pan); refrescarValores(t); }
function cambiarEnvio(t, i, db) { t.envios[i].nivel = db; A.motor.ponerEnvio(t, i); tocar(t, 'env' + i, db); }
const fmtPan = (p) => (p === 0 ? 'C' : (p < 0 ? 'L' : 'R') + Math.round(Math.abs(p) * 100));
function refrescarValores(t) { $$(`[data-vol="${t.id}"]`).forEach((e) => { e.textContent = fmtDb(t.vol); }); $$(`[data-pan="${t.id}"]`).forEach((e) => { e.textContent = fmtPan(t.pan); }); }

/** Ranuras de inserción de un canal (se usan en el inspector, el mezclador y la configuración de canal). */
function ranurasInsert(t, compacto) {
  const c = el('div', { class: 'ranuras' });
  t.inserts.forEach((ins, i) => {
    const abrirMenu = (e) => menuFlotante(e.currentTarget, [...Object.entries(FX).map(([k, f]) => [k === 'dineq' ? 'EQ dinámico / De-esser' : f.nombre, () => { antes(); t.inserts[i] = fxDefecto(k); if ((t.tipo === 'fx') && 'mezcla' in t.inserts[i].p) t.inserts[i].p.mezcla = 1; estructura(); abrirFx(t, i); }]), ['-'], [[icono('fx'), 'Plugin VST…'], async () => { const p = await elegirPlugin(false); if (!p) return; antes(); t.inserts[i] = { tipo: 'vst', id: p.id, nombre: p.nombre, on: true }; estructura(); if (motorEsNativo()) abrirVst(t, i); else aviso('Plugin añadido. Sonará al activar el motor nativo (menú Estudio).', 6000); }], ...(ins ? [['-'], ['Quitar efecto', () => { antes(); t.inserts[i] = null; cerrarPanel('fx'); estructura(); }]] : [])]);
    c.append(el('div', { class: 'ranura' + (ins ? ' llena' : '') + (ins && ins.on === false ? ' off' : '') },
      ins ? el('button', { class: 'pot' + (ins.on !== false ? ' on' : ''), title: 'Activar / desactivar', text: '⏻', onclick: () => { antes(); ins.on = ins.on === false; estructura(); } }) : null,
      el('button', { class: 'nom', text: ins ? (ins.tipo === 'vst' ? (PLUG.apartados.has(ins.id) ? '⚠ ' : '') + ins.nombre : ins.lim ? 'Limitador' : FX[ins.tipo].nombre) : compacto ? '' : 'Sin efecto', title: ins?.tipo === 'vst' && PLUG.apartados.has(ins.id) ? PLUG.apartados.get(ins.id) + ' Está apartado: no suena. Clic: probar otra vez.' : ins ? 'Clic: editar · clic derecho: cambiar' : 'Elegir efecto', onclick: (e) => (ins ? abrirFx(t, i) : abrirMenu(e)), oncontextmenu: (e) => { e.preventDefault(); abrirMenu(e); } }),
      el('button', { class: 'mas', text: '▾', onclick: abrirMenu })));
  });
  return c;
}
function ranurasEnvio(t, compacto) {
  const c = el('div', { class: 'ranuras' });
  t.envios.forEach((e, i) => {
    const ds = destinos(t).filter((d) => d.v !== 'master');
    const elegir = (ev) => menuFlotante(ev.currentTarget, [...(ds.length ? ds.map((d) => [d.t, () => { antes(); t.envios[i] = { a: d.v, nivel: e?.nivel ?? -6, on: true, pre: e?.pre || false }; estructura(); }]) : [['Crea antes un canal FX o un grupo', () => anadirPista('fx')]]), ...(e ? [['-'], [e.pre ? 'Post-fader' : 'Pre-fader', () => { antes(); e.pre = !e.pre; estructura(); }], ['Quitar envío', () => { antes(); t.envios[i] = null; delete t.auto['env' + i]; t.autoCarriles = t.autoCarriles.filter((p) => p !== 'env' + i); if (!t.autoCarriles.length) t.autoCarriles = ['vol']; estructura(); }]] : [])]);
    const fila = el('div', { class: 'ranura envio' + (e ? ' llena' : '') + (e && !e.on ? ' off' : '') },
      e ? el('button', { class: 'pot' + (e.on ? ' on' : ''), text: '⏻', title: 'Activar / desactivar', onclick: () => { antes(); e.on = !e.on; A.motor.ponerEnvio(t, i); A.motor.aplicarMute(); todo(); } }) : null,
      el('button', { class: 'nom', text: e ? (pista(e.a)?.nombre || '?') + (e.pre ? ' · pre' : '') : compacto ? '' : 'Sin envío', onclick: elegir }),
      el('button', { class: 'mas', text: '▾', onclick: elegir }));
    c.append(fila); if (e) c.append(desliz({ min: 0, max: 1, valor: dbAFader(e.nivel), clase: 'nivelEnvio', titulo: 'Nivel del envío', doble: dbAFader(0), cambio: (v) => cambiarEnvio(t, i, faderADb(v)), fin: () => soltar(t, 'env' + i) }));
  });
  return c;
}

// ---------- inspector ----------
/** El nombre del inspector: un clic y se escribe encima */
const nombreInspector = (t) => el('b', { class: t.id === 'master' ? '' : 'renombrable', text: t.nombre, title: t.id === 'master' ? '' : 'Clic para renombrar', onclick: (e) => t.id !== 'master' && renombrar(e.currentTarget, t) });
function pintarInspector() {
  const c = $('inspector'); c.innerHTML = ''; const t = pista(A.selPista); if (!t) { c.append(el('div', { class: 'vacio', text: 'Añade una pista con «＋ Pista» o arrastra un audio al proyecto.' })); return; }
  if (t.tipo === 'carpeta') { c.append(el('div', { class: 'insTit', style: `border-color:${t.color}` }, icono('carpeta'), nombreInspector(t), movilBoton(t)), el('div', { class: 'vacio', text: 'Una carpeta solo ordena la lista de pistas. No es un bus: para sumar el audio de varias pistas usa un canal de grupo.' }), el('div', { class: 'vacio', text: 'El botón del móvil envía o quita todas sus pistas. Cada una viaja por separado.' })); return; }
  const sec = (tit, ...h) => el('section', {}, el('h4', { text: tit }), ...h);
  const selec = (ops, val, fn) => { const s = el('select', { onchange: (e) => { fn(e.target.value); e.target.blur(); } }); for (const o of ops) s.append(el('option', { value: o.v ?? o, text: o.t ?? o })); s.value = val; return s; };
  c.append(el('div', { class: 'insTit', style: `border-color:${t.color}` }, icono(t.id === 'master' ? 'grupo' : t.tipo), nombreInspector(t), t.tipo === 'audio' || t.tipo === 'inst' ? movilBoton(t) : null, el('button', { class: 'e', text: 'e', title: 'Configuraciones de canal', onclick: () => abrirCanal(t) })));
  c.append(sec('Canal',
    el('label', { class: 'lin' }, el('span', { text: 'Volumen' }), desliz({ min: 0, max: 1, valor: dbAFader(t.vol), doble: dbAFader(0), cambio: (v) => cambiarVol(t, faderADb(v)), fin: () => soltar(t, 'vol') }), el('span', { class: 'val', 'data-vol': t.id, text: fmtDb(t.vol) })),
    el('label', { class: 'lin' }, el('span', { text: 'Panorama' }), desliz({ min: -1, max: 1, valor: t.pan, doble: 0, cambio: (v) => cambiarPan(t, v), fin: () => soltar(t, 'pan') }), el('span', { class: 'val', 'data-pan': t.id, text: fmtPan(t.pan) })),
    t.id !== 'master' ? el('label', { class: 'lin' }, el('span', { text: 'Salida' }), selec(destinos(t), t.out, (v) => { antes(); t.out = v; estructura(); })) : null,
    t.tipo === 'inst' ? el('label', { class: 'lin' }, el('span', { text: 'Salida MIDI' }), selec([{ v: '', t: 'Instrumento de la pista' }, ...(A.P.rack || []).map((r) => ({ v: r.id, t: 'Rack: ' + r.nombre }))], t.rack && pista(t.rack) ? t.rack : '', (v) => { antes(); if (v) { t.rack = v; t.canal ||= 1; } else { delete t.rack; delete t.canal; } estructura(); })) : null,
    t.tipo === 'inst' && t.rack && pista(t.rack) ? el('label', { class: 'lin' }, el('span', { text: 'Canal MIDI' }), selec([...Array(16)].map((_, i) => ({ v: String(i + 1), t: String(i + 1) })), String(t.canal || 1), (v) => { antes(); t.canal = +v; estructura(); })) : null,
    t.tipo === 'rack' ? el('label', { class: 'lin' }, el('span', { text: 'Instrumento' }), el('button', { class: 'ancho', text: 'Abrir ' + (t.vsti?.nombre || ''), onclick: () => abrirVst(t, -1) })) : null,
    t.tipo === 'inst' && !(t.rack && pista(t.rack)) ? el('label', { class: 'lin' }, el('span', { text: 'Instrumento' }), selec([...Object.keys(SINTES), { v: '__vst', t: t.vsti ? 'VST: ' + t.vsti.nombre : 'Plugin VST…' }], t.vsti ? '__vst' : t.inst, async (v) => { if (v === '__vst') { const p = await elegirPlugin(true); if (p) { antes(); t.vsti = { id: p.id, nombre: p.nombre }; estructura(); if (motorEsNativo()) abrirVst(t, -1); return; } } else { antes(); delete t.vsti; t.inst = v; if (v === 'Pads') { padsDe(t); setTimeout(() => abrirPads(t), 50); } } estructura(); })) : null,
    esPads(t) ? el('button', { class: 'ancho', text: '▦ Abrir los pads', title: '16 pads de muestras: arrastra audios y tócalos', onclick: () => abrirPads(t) }) : null,
    t.tipo === 'inst' && t.vsti ? el('label', { class: 'lin' }, el('span', { text: '' }), el('button', { class: 'ancho', text: (PLUG.apartados.has(t.vsti.id) ? '⚠ ' : 'Abrir ') + t.vsti.nombre, onclick: () => abrirVst(t, -1) })) : null,
    t.tipo === 'audio' ? el('label', { class: 'lin' }, el('span', { text: 'Entrada' }), selec(opcionesEntrada(t.entrada), t.entrada, (v) => { t.entrada = v; conectarMonitores(); })) : null));
  c.append(sec('Inserciones', ranurasInsert(t)));
  c.append(sec('Ecualizadores', el('div', { class: 'lin' }, el('button', { class: 'pot' + (t.eq.on ? ' on' : ''), text: '⏻', onclick: () => { antes(); t.eq.on = !t.eq.on; A.motor.ponerEq(t); pintarInspector(); } }), el('button', { class: 'ancho', text: 'Editar EQ…', onclick: () => abrirCanal(t) })), miniEq(t)));
  c.append(sec('Envíos', ranurasEnvio(t)));
}
/** Redibuja las curvas pequeñas de un canal mientras se mueve su EQ */
function pintarMiniEq(t) { $$(`canvas[data-minieq="${t.id}"]`).forEach((cv) => dibujarCurvaEq(cv, t, null)); }
function miniEq(t) { const cv = el('canvas', { class: 'miniEq', width: 220, height: 56, 'data-minieq': t.id, onclick: () => abrirCanal(t) }); requestAnimationFrame(() => dibujarCurvaEq(cv, t, null)); return cv; }

// ---------- MixConsole ----------
const tirasUI = new Map();
function pintarMezclador() {
  const c = $('zMezcla'); c.innerHTML = ''; tirasUI.clear();
  for (const t of [...pistasVista(true).filter((x) => x.tipo !== 'carpeta'), ...(A.P.rack || []), A.P.master]) {
    const med = el('canvas', { class: 'med', width: 14, height: 150 });
    const fader = desliz({ min: 0, max: 1, valor: dbAFader(t.vol), clase: 'fader', doble: dbAFader(0), cambio: (v) => cambiarVol(t, faderADb(v)), fin: () => soltar(t, 'vol') });
    const pan = desliz({ min: -1, max: 1, valor: t.pan, clase: 'pan', titulo: 'Panorama', doble: 0, cambio: (v) => cambiarPan(t, v), fin: () => soltar(t, 'pan') });
    const bot = (cls, txt, on, fn, tit) => el('button', { class: cls + (on ? ' on' : ''), text: txt, title: tit || '', onclick: fn });
    const ruta = t.id === 'master' ? el('div', { class: 'rutaM', text: 'Salida' }) : (() => { const s = el('select', { class: 'rutaM', title: 'Ruteo de salida', onchange: (e) => { antes(); t.out = e.target.value; estructura(); } }); for (const o of destinos(t)) s.append(el('option', { value: o.v, text: o.t })); s.value = t.out; return s; })();
    const tira = el('div', { class: 'tira' + (t.id === A.selPista ? ' sel' : '') + (t.id === 'master' ? ' master' : '') + ' t-' + t.tipo, onclick: (e) => { if (t.id === 'master' || /INPUT|SELECT|BUTTON/.test(e.target.tagName)) return; focoPista(); if (A.selPista !== t.id) { A.selPista = t.id; todo(); } } },
      ruta, el('div', { class: 'secM' }, ranurasInsert(t, true)), el('div', { class: 'secM' }, ranurasEnvio(t, true)),
      el('div', { class: 'panM' }, pan, el('span', { class: 'val', 'data-pan': t.id, text: fmtPan(t.pan) })),
      el('div', { class: 'botsM' }, bot('m' + (muteEnEspera(t) ? ' espera' : ''), 'M', t.mute && !muteEnEspera(t), () => { antes(); t.mute = !t.mute; A.motor.aplicarMute(); pintarCabeceras(); pintarMezclador(); }, muteEnEspera(t) ? 'Mute en espera: vuelve al quitar el solo' : 'Enmudecer'), t.id !== 'master' ? bot('s', 'S', t.solo, () => { antes(); t.solo = !t.solo; A.motor.aplicarMute(); pintarCabeceras(); pintarMezclador(); }, 'Solo') : null, bot('e', 'e', false, () => abrirCanal(t), 'Configuraciones de canal')),
      el('div', { class: 'faderM' }, fader, med), el('div', { class: 'val db', 'data-vol': t.id, text: fmtDb(t.vol) }),
      el('div', { class: 'nomM', style: `background:${t.color}`, title: t.nombre + (t.id === 'master' ? '' : '. Con la pista elegida, un clic lo renombra'), text: t.nombre, onclick: (e) => { if (t.id !== 'master' && A.selPista === t.id) { e.stopPropagation(); renombrar(e.currentTarget, t); } } }));
    c.append(tira); tirasUI.set(t.id, { t, med, fader, pan, pico: 0 });
  }
}
function dibujarMedidor(cv, l, r, horizontal) {
  const g = cv.getContext('2d'), w = cv.width, h = cv.height; g.fillStyle = '#0b0b0f'; g.fillRect(0, 0, w, h);
  const f = (v) => clamp(dbAFader(ganADb(v)) / dbAFader(6), 0, 1), col = (v) => (v > 1 ? '#ef4444' : v > 0.7 ? '#eab308' : '#22c55e');
  [l, r].forEach((v, i) => { g.fillStyle = col(v); if (horizontal) g.fillRect(0, i * (h / 2) + 1, f(v) * w, h / 2 - 2); else g.fillRect(i * (w / 2) + 1, h - f(v) * h, w / 2 - 2, f(v) * h); });
}
// Vúmetros: los de las tiras del MixConsole, más los de las cabeceras de pista y el del panel de canal
const MED = { cab: [], canal: null, niv: new Map() };
function pintarMedidores() {
  if (!A.motor || !A.P) return;
  const nivel = (id) => { let [l, r] = A.motor.nivel(id); const en = nivelGrabando(id); if (en) { l = Math.max(l, en[0]); r = Math.max(r, en[1]); }   // al grabar, el vúmetro marca lo que entra
    const n = MED.niv.get(id) || { l: 0, r: 0 }; const k = A.motor.sonando ? 0.86 : 0.55; n.l = Math.max(l, n.l * k); n.r = Math.max(r, n.r * k); if (n.l < 0.0005) n.l = 0; if (n.r < 0.0005) n.r = 0; MED.niv.set(id, n); return n; };
  const hecho = new Map(), de = (id) => hecho.get(id) || (hecho.set(id, nivel(id)), hecho.get(id));
  const mezclaVisible = A.aparte.mezcla || !($('inferior').classList.contains('oculta') || A.zonaInf !== 'mezcla');
  for (const [id, u] of tirasUI) {
    const n = de(id); if (!mezclaVisible) continue; dibujarMedidor(u.med, n.l, n.r);
    if (A.motor.sonando && u.fader.ownerDocument.activeElement !== u.fader) { const a = u.t.auto.vol; if (a?.leer && a.puntos.length && !tocando.has(id + '|vol')) u.fader.value = dbAFader(valorActual(u.t, 'vol')); }
  }
  for (const m of MED.cab) if (m.cv.isConnected) { const n = de(m.id); dibujarMedidor(m.cv, n.l, n.r); }
  if (MED.canal?.cv.isConnected) { const n = de(MED.canal.id); dibujarMedidor(MED.canal.cv, n.l, n.r); }
  const m = de('master'); dibujarMedidor($('medMaster'), m.l, m.r, true);
}
setInterval(() => { if (A.motor && !A.motor.sonando) pintarMedidores(); }, 60);

// ---------- paneles flotantes ----------
/** Trae delante una ventana propia que ya estaba abierta (o minimizada) */
const alFrente = (w, nombre) => { w.focus(); window.est.alFrente(nombre); };
const paneles = {}, sueltos = {};
function cerrarPanel(k) { paneles[k]?.cerrar(); }
// Panel flotante. Con el botón ⧉ pasa a una ventana propia (para llevarlo a otra pantalla) y Studio recuerda esa elección.
function panel(k, tit, cuerpo, alCerrar) {
  paneles[k]?.cerrar(true);
  const p = el('div', { class: 'panel p-' + k }, el('header', {}, el('b', { text: tit }), el('button', { text: '⧉', title: 'Sacar a una ventana propia, o devolver a la ventana principal', onclick: () => soltarPanel(k) }), el('button', { text: '✕', onclick: () => paneles[k].cerrar() })), cuerpo);
  const cab = p.querySelector('header'); cab.onpointerdown = (e) => { if (e.target.tagName === 'BUTTON' || p.classList.contains('suelto')) return; const vw = p.ownerDocument.defaultView || window, ox = e.clientX - p.offsetLeft, oy = e.clientY - p.offsetTop; cab.setPointerCapture(e.pointerId); cab.onpointermove = (m) => { p.style.left = clamp(m.clientX - ox, 0, vw.innerWidth - 80) + 'px'; p.style.top = clamp(m.clientY - oy, 0, vw.innerHeight - 40) + 'px'; }; cab.onpointerup = () => { cab.onpointermove = null; (panel.pos ||= {})[k] = { x: p.offsetLeft, y: p.offsetTop }; }; };
  paneles[k] = { el: p, tit, cerrar: (conservarVentana) => { p.remove(); delete paneles[k]; alCerrar?.(); if (!conservarVentana && sueltos[k]) { const w = sueltos[k]; delete sueltos[k]; const i = DOCS.indexOf(w.document); if (i > 0) DOCS.splice(i, 1); w.close(); } } };
  const w = sueltos[k] && !sueltos[k].closed ? sueltos[k] : null;
  if (w) { p.classList.add('suelto'); w.document.body.append(p); w.document.title = tit + ' — Studio'; alFrente(w, 'studio-panel-' + k); }
  else { const vw = docActivo().defaultView || window; vw.document.body.append(p); const prev = panel.pos?.[k]; p.style.left = (prev?.x ?? Math.max(20, (vw.innerWidth - p.offsetWidth) / 2)) + 'px'; p.style.top = (prev?.y ?? Math.max(50, (vw.innerHeight - p.offsetHeight) / 3)) + 'px'; if (A.aj?.sueltos?.[k]) soltarPanel(k, true); }
  return p;
}
function soltarPanel(k, sinRecordar) {
  const P = paneles[k]; if (!P) return; const recordar = (si) => { const s = { ...(A.aj?.sueltos || {}), [k]: si }; A.aj = { ...A.aj, sueltos: s }; window.est.ajustes({ sueltos: s }); };
  if (sueltos[k]) {   // vuelve a la ventana principal
    const w = sueltos[k]; delete sueltos[k]; const i = DOCS.indexOf(w.document); if (i > 0) DOCS.splice(i, 1);
    P.el.classList.remove('suelto'); document.body.append(P.el); P.el.style.left = Math.max(20, (innerWidth - P.el.offsetWidth) / 2) + 'px'; P.el.style.top = Math.max(50, (innerHeight - P.el.offsetHeight) / 3) + 'px'; w.close(); recordar(false); return;
  }
  const r = P.el.getBoundingClientRect(), l = A.aj?.limSueltos?.[k], pos = l && Number.isFinite(l.x + l.y) ? `left=${l.x},top=${l.y},` : '';
  const w = window.open('', 'studio-panel-' + k, `${pos}width=${Math.ceil(r.width)},height=${Math.ceil(r.height)}`); if (!w) return aviso('No se pudo abrir la ventana.');
  const d = w.document; d.title = P.tit + ' — Studio'; d.documentElement.lang = 'es'; d.body.className = 'cuerpoSuelto';
  d.head.append(Object.assign(d.createElement('link'), { rel: 'stylesheet', href: new URL('estilo.css', location.href).href }));
  d.addEventListener('keydown', teclaGlobal); d.addEventListener('pointerdown', () => A.ctx?.resume()); soltarFoco(d); movilVigilar(d);
  DOCS.push(d); ruedaFaders(d); sueltos[k] = w; P.el.classList.add('suelto'); d.body.append(P.el); if (!sinRecordar) recordar(true);
  let ult = null; const reloj = setInterval(() => {
    if (!w.closed) { if (w.outerWidth > 0) ult = { x: w.screenX, y: w.screenY }; return; }
    clearInterval(reloj); if (ult && !A.cerrando) { A.aj = { ...A.aj, limSueltos: { ...(A.aj?.limSueltos || {}), [k]: ult } }; window.est.ajustes({ limSueltos: A.aj.limSueltos }); }
    if (sueltos[k] === w) { delete sueltos[k]; const i = DOCS.indexOf(d); if (i > 0) DOCS.splice(i, 1); paneles[k]?.cerrar(true); }
  }, 250);
}

// Panel de un efecto de inserción
function abrirFx(t, i) {
  const ins = t.inserts[i]; if (!ins) return; if (ins.tipo === 'vst') return abrirVst(t, i); if (ins.tipo === 'comp') return abrirCompresor(t, i); if (ins.tipo === 'dineq') return abrirDinEq(t, i); const def = FX[ins.tipo], cuerpo = el('div', { class: 'fxCuerpo' });
  for (const [k, [min, max, , un]] of Object.entries(def.p)) {
    const log = un === 'Hz' || un === 's', aPos = (v) => (log ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min)), aVal = (x) => (log ? min * Math.pow(max / min, x) : min + x * (max - min));
    const fmt = (v) => (un === 'LP/HP/BP' ? ['Paso bajo', 'Paso alto', 'Paso banda'][Math.round(v)] : (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(2)) + ' ' + un), val = el('span', { class: 'val', text: fmt(ins.p[k]) });
    cuerpo.append(el('label', { class: 'lin' }, el('span', { text: k[0].toUpperCase() + k.slice(1) }), desliz({ min: 0, max: 1, paso: un === 'LP/HP/BP' ? 0.5 : 0.001, valor: aPos(ins.p[k]), cambio: (x) => { ins.p[k] = aVal(x); val.textContent = fmt(ins.p[k]); A.motor.ponerFx(t, i); } }), val));
  }
  panel('fx', `${def.nombre} — ${t.nombre}`, cuerpo);
}

// ---------- plugins VST (motor nativo) ----------
// Primer paso del motor nativo: encuentra los plugins instalados, los carga y abre su ventana para probarlos.
const PLUG = { lista: [], estado: '', cargado: null, pintar: null, fallidos: [], carpetas: '', buscando: false, ultimo: '', cortes: [], vigia: 0, visto: 0, reinicios: 0,
  apartados: new Map(), listos: new Set(), cola: [], ventana: null, uno: false, caidas: [] };   // los de esta línea: ver «vigilancia de los plugins» en motor-nativo.js
// La búsqueda de plugins se retoma sola: si un plugin cierra el motor, o lo deja colgado más de minuto y medio, Studio arranca el motor otra vez y sigue.
// El motor aparta al culpable (lo deja anotado antes de analizarlo), así que no tropieza dos veces con el mismo.
// Desde el motor 0.8.0 cada plugin se analiza en un proceso aparte y el motor ya no se cierra; esto queda como red de seguridad.
const PLUG_MAX_CORTES = 8, PLUG_COLGADO_MS = 200000;
function plugFinBusqueda() { PLUG.buscando = false; clearInterval(PLUG.vigia); PLUG.vigia = 0; }
function plugRetomar() {
  if (PLUG.ultimo && !PLUG.cortes.includes(PLUG.ultimo)) PLUG.cortes.push(PLUG.ultimo);
  if (++PLUG.reinicios > PLUG_MAX_CORTES) { plugFinBusqueda(); PLUG.estado = 'La búsqueda se cortó demasiadas veces. Revisa las carpetas añadidas.'; return; }
  PLUG.estado = `«${PLUG.ultimo || 'Un plugin'}» cerró el motor. Lo aparto y sigo buscando…`; PLUG.ultimo = ''; PLUG.visto = Date.now();
  setTimeout(() => { if (PLUG.buscando) ordenMotor({ cmd: 'escanear', carpetas: A.aj.carpetasVst || [], continuar: true }); }, 800);
}
window.est.al('motor', (e) => {
  if (e.ev === 'listo') PLUG.estado = `Motor ${e.version} · formatos: ${e.formatos}`;
  else if (e.ev === 'escaneo') { PLUG.estado = `Buscando plugins ${e.formato}…` + (e.archivos ? ` ${e.archivos} archivos por mirar.` : ''); PLUG.carpetas = e.carpetas || ''; PLUG.visto = Date.now(); }
  else if (e.ev === 'escaneo-fin') plugFinBusqueda();
  else if (e.ev === 'escaneando') { PLUG.estado = `Buscando… ${e.archivo} (${Math.round(e.progreso * 100)} %)` + (PLUG.cortes.length ? ` · apartados: ${PLUG.cortes.length}` : ''); PLUG.ultimo = e.archivo; PLUG.visto = Date.now(); }
  else if (e.ev === 'lista') { PLUG.ventana = null; PLUG.lista = e.plugins.sort((a, b) => a.nombre.localeCompare(b.nombre)); PLUG.estado = PLUG.lista.length ? `${PLUG.lista.length} plugins` : 'Sin plugins todavía: pulsa «Buscar plugins instalados».'; }
  else if (e.ev === 'cargado') { PLUG.probando = null; PLUG.cargado = e; PLUG.estado = `${e.nombre} cargado · ${e.frecuencia / 1000} kHz · bloque ${e.bloque}`; }
  else if (e.ev === 'descargado' || e.ev === 'cerrado') { PLUG.cargado = null; if (e.ev === 'cerrado') { motorOlvidar(); if (PLUG.buscando) { PLUG.listos.clear(); PLUG.cola = []; plugRetomar(); } else { PLUG.estado = 'El motor se ha cerrado.'; plugCaida(e); } } }
  else if (e.ev === 'error' || e.ev === 'aviso') { PLUG.estado = e.texto; aviso(e.texto, 7000); }
  else if (e.ev === 'plugin-fallido') { const n = String(e.archivo || '').split(/[\\/]/).pop(), txt = n + (e.motivo ? ` (${e.motivo})` : ''); if (n && !PLUG.fallidos.some((x) => x.startsWith(n))) PLUG.fallidos.push(txt); }
  else if (e.ev === 'leyendo' || e.ev === 'cargando' || e.ev === 'plugin') { motorCarga(e); return; }
  else if (e.ev === 'leidos') return;
  else if (e.ev === 'pos') { if (A.motor?.nativo) A.motor.alPos(e); return; }
  else if (e.ev === 'estados') { MotorNativo.alEstados?.(e.plugins); return; }
  else if (e.ev === 'parametros') { MotorNativo.alParametros?.(e); return; }
  else if (e.ev === 'bounce') { MotorNativo.alBounce?.(e); return; }
  else if (e.ev === 'grabado') { MotorNativo.alGrabado?.(e); return; }
  else if (e.ev === 'grabando') return;
  else if (e.ev === 'dispositivos') { if (e.cambio) MotorNativo.clave = null; MotorNativo.alDispositivos?.(e); return; }
  else if (e.ev === 'entradas') { const c = Array.isArray(e.canales) ? e.canales.map(String).slice(0, 64) : []; if (c.length && JSON.stringify(c) !== JSON.stringify(A.aj.entradasNat || [])) window.est.ajustes({ entradasNat: c }).then((a) => { A.aj = a; }); MotorNativo.alEntradas?.(c); return; }
  else if (e.ev === 'proyecto') { if (e.hay) motorCarga(e); else plugCargado(); const f = String(e.fallos || '').split(' · ').filter((x) => x && !/^Plugin no encontrado: *$/.test(x)).join(' · '); if (f) aviso('Motor nativo: ' + f, 9000); return; }   // los apartados viajan sin nombre: ya se avisó
  PLUG.pintar?.();
});
async function ordenMotor(o) {
  const r = await window.est.motorOrden(o);
  if (r.falta) { PLUG.estado = 'falta'; PLUG.pintar?.(); return false; }
  if (!r.ok) { aviso('Motor nativo: ' + (r.error || 'no arranca'), 8000); return false; }
  return true;
}
// Busca plugins en las carpetas normales del sistema y en las que el usuario añadió (Carpetas…)
const buscarPlugins = (reintentar) => { PLUG.fallidos = []; PLUG.cortes = []; PLUG.reinicios = 0; PLUG.ultimo = ''; PLUG.buscando = true; PLUG.visto = Date.now(); clearInterval(PLUG.vigia);
  PLUG.vigia = setInterval(() => { if (PLUG.buscando && Date.now() - PLUG.visto > PLUG_COLGADO_MS) { PLUG.visto = Date.now(); window.est.motorMatar(); } }, 5000);   // un plugin colgado: se cierra el motor y la búsqueda se retoma
  return ordenMotor({ cmd: 'escanear', carpetas: A.aj.carpetasVst || [], reintentar: !!reintentar }); };
// El formato antiguo de plugins (.dll) se carga desde el motor 0.7.0
const motorCargaDll = () => !!A.motorVersion && !verMenor(A.motorVersion, '0.7.0');
function carpetasPlugins() {
  const caja = el('div', { class: 'plLista', style: 'max-height:240px' }), cerrar = () => velo.remove();
  const guardar = async (l) => { A.aj = await window.est.ajustes({ carpetasVst: l }); pintarC(); };
  const pintarC = () => { caja.innerHTML = ''; const l = A.aj.carpetasVst || [];
    if (!l.length) caja.append(el('div', { class: 'vacio', text: 'Sin carpetas añadidas. Studio busca siempre en las carpetas normales de VST3 del sistema.' }));
    for (const c of l) { const info = el('div', { class: 'nota', text: 'Mirando la carpeta…' });
      caja.append(el('div', { class: 'plFila' }, icono('carpeta'), el('b', { text: c, title: c, style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap' }), el('span'), el('span'), el('button', { text: '✕', title: 'Quitar esta carpeta', onclick: () => guardar(l.filter((x) => x !== c)) })), info);
      // Qué hay dentro: los VST3 valen; los VST2 (.dll) no
      window.est.contarPlugins(c).then((r) => { info.style.cssText = 'padding:0 8px 8px 30px' + (r.existe && r.vst3.length ? '' : ';color:#fca5a5'); info.textContent = !r.existe ? 'Esta carpeta ya no existe.' : `${r.vst3.length} plugins VST3${r.vst3.length ? ': ' + r.vst3.slice(0, 12).join(', ') + (r.vst3.length > 12 ? '…' : '') : ''}${r.vst2 ? ` · ${r.vst2} archivos .dll${motorCargaDll() ? ' (Studio probará si son plugins del formato antiguo)' : ', que este motor no carga'}` : ''}${!r.vst3.length && !(r.vst2 && motorCargaDll()) ? '. Aquí no hay nada que Studio pueda cargar.' : ''}`; if (r.existe && r.vst2 && motorCargaDll()) info.style.color = ''; }); } };
  const velo = el('div', { class: 'velo', onclick: (e) => { if (e.target === velo) cerrar(); } }, el('div', { class: 'dlg' }, el('h3', { text: 'Carpetas de plugins' }),
    el('div', { class: 'nota', text: motorCargaDll() ? 'Studio busca plugins dentro de estas carpetas y de sus subcarpetas: VST3 y también los del formato antiguo (.dll). Añade solo carpetas de plugins: en una carpeta con otros archivos .dll la búsqueda tarda y puede fallar.' : 'Studio busca plugins VST3 dentro de estas carpetas y de sus subcarpetas. Los del formato antiguo (.dll) necesitan el motor 0.7.0.' }), caja,
    el('div', { class: 'bots' }, el('button', { text: '＋ Añadir carpeta…', onclick: async () => { const c = await window.est.elegirCarpeta('Carpeta con plugins VST3'); if (c && !(A.aj.carpetasVst || []).includes(c)) guardar([...(A.aj.carpetasVst || []), c].slice(0, 20)); } }),
      el('button', { text: 'Cerrar', onclick: cerrar }), el('button', { class: 'prim', text: 'Buscar ahora', onclick: () => { cerrar(); buscarPlugins(false); } }))));
  velo.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Escape') cerrar(); };
  docActivo().body.append(velo); pintarC();
}
async function abrirPlugins() {
  const estado = el('div', { class: 'nota plEstado' }), lista = el('div', { class: 'plLista' }), pie = el('div', { class: 'plPie' }), filtro = el('input', { type: 'text', placeholder: 'Filtrar…', oninput: () => PLUG.pintar() });
  const cuerpo = el('div', { class: 'plugins' }, el('div', { class: 'plBarra' }, el('button', { class: 'prim', text: 'Buscar plugins instalados', onclick: () => buscarPlugins(false) }), el('button', { text: 'Carpetas…', title: 'Añade carpetas donde buscar plugins, además de las normales del sistema', onclick: () => carpetasPlugins() }), filtro), estado, lista, pie);
  PLUG.pintar = () => {
    if (PLUG.estado === 'falta') { estado.textContent = ''; lista.innerHTML = ''; lista.append(el('div', { class: 'vacio', text: 'El motor nativo no está instalado y no se pudo descargar. Comprueba la conexión a internet y vuelve a abrir este panel. Si todavía no hay motor publicado para este sistema, hay que compilarlo una vez.' })); pie.innerHTML = ''; return; }
    estado.textContent = PLUG.estado; lista.innerHTML = ''; const q = filtro.value.trim().toLowerCase();
    for (const p of PLUG.lista) { if (q && !(p.nombre + ' ' + p.fabricante).toLowerCase().includes(q)) continue;
      lista.append(el('div', { class: 'plFila' + (PLUG.cargado?.nombre === p.nombre ? ' on' : '') }, icono(p.instrumento ? 'inst' : 'fx'), el('b', { text: p.nombre }), el('span', { class: 'nota', text: p.fabricante }), el('span', { class: 'plFmt', text: p.formato }), el('button', { text: 'Probar', title: 'Carga el plugin y abre su ventana', onclick: () => { PLUG.probando = { nombre: p.nombre }; ordenMotor({ cmd: 'cargar', id: p.id }); } }))); }
    pie.innerHTML = '';
    // Lo que la búsqueda encontró pero no pudo cargar, y dónde buscó: así se ve por qué falta un plugin
    if (!PLUG.buscando && PLUG.cortes.length) pie.append(el('div', { class: 'nota', style: 'flex-basis:100%;color:#fca5a5', text: `Cerraron o colgaron el motor durante la búsqueda (${PLUG.cortes.length}) y quedan apartados: ${PLUG.cortes.slice(0, 40).join(', ')}.` }));
    if (PLUG.fallidos.length) pie.append(el('div', { class: 'nota', style: 'flex-basis:100%;color:#fca5a5', text: `No se pudieron cargar (${PLUG.fallidos.length}): ${PLUG.fallidos.slice(0, 60).join(' · ')}. Los que cierran el analizador o tardan demasiado quedan apartados y no se vuelven a probar hasta que pulses «Reintentar».` }), el('button', { text: 'Reintentar los que fallaron', title: 'Vuelve a probar los plugins apartados. Si uno cierra el motor otra vez, Studio lo arranca de nuevo y lo aparta.', onclick: () => buscarPlugins(true) }));
    if (PLUG.carpetas) pie.append(el('div', { class: 'nota', style: 'flex-basis:100%', text: 'Buscó en: ' + PLUG.carpetas.split(';').filter(Boolean).join(' · ') }));
    if (PLUG.cargado) pie.append(el('span', { text: PLUG.cargado.nombre + (PLUG.cargado.ventana ? '' : ' (sin ventana propia)') }), el('button', { text: 'Tocar nota', onclick: () => ordenMotor({ cmd: 'nota', n: 60, vel: 100, ms: 700 }) }), el('button', { text: 'Cerrar plugin', onclick: () => ordenMotor({ cmd: 'descargar' }) }));
  };
  panel('plugins', 'Plugins VST — motor nativo', cuerpo, () => { PLUG.pintar = null; }); PLUG.pintar();
  if (await ordenMotor(null)) { await ordenMotor({ cmd: 'lista' }); }
}

// ---------- rueda del ratón y campos que responden en vivo ----------
/** Cuántos pasos pide la rueda (positivo: hacia arriba). Con Mayús algunos sistemas mandan el giro en horizontal. */
const pasoRueda = (e) => -(e.deltaY || e.deltaX) * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 100 : 1) / 100;
/** Rueda sobre cualquier fader o deslizador (o sobre su vúmetro): lo mueve. Un 1 % del recorrido por paso (medio dB en los volúmenes); con Mayús, más fino. Al parar cuenta como si se soltara. */
function ruedaFaders(d) {
  d.addEventListener('wheel', (e) => {
    const i = e.target.closest?.('input[type=range]') || e.target.closest?.('.faderM')?.querySelector('input[type=range]'); if (!i || i.disabled || e.ctrlKey || e.metaKey) return; e.preventDefault(); e.stopPropagation();
    const a = +i.min || 0, b = i.max === '' ? 100 : +i.max, paso = +i.step || 0; i._r = clamp((i._rt ? i._r : +i.value) + pasoRueda(e) * Math.max(paso >= (b - a) / 100 ? paso : 0, (b - a) / 100) * (e.shiftKey ? 0.2 : 1), a, b);
    const antes = i.value; i.value = i._r; if (i.value !== antes) i.dispatchEvent(new Event('input', { bubbles: true })); clearTimeout(i._rt); i._rt = setTimeout(() => { i._rt = 0; i.dispatchEvent(new Event('change', { bubbles: true })); }, 450);
  }, { passive: false, capture: true });
}
ruedaFaders(document);
/** Un giro seguido de rueda es un solo paso de deshacer */
const gestoRueda = (() => { let quien = null, cuando = 0; return (k) => { const ya = performance.now(); if (k !== quien || ya - cuando > 900) antes(); quien = k; cuando = ya; }; })();
/** Campo numérico: rueda encima, arrastre vertical, flechas o escribir y Entrar. o: { valor(), min, max, paso, log, fmt(v), cambio(v), titulo } */
function campoVivo(o) {
  const inp = el('input', { type: 'text', class: 'vivo', inputmode: 'decimal', spellcheck: 'false', title: `${o.titulo}: rueda del ratón, arrastrar arriba o abajo, o escribir. Con Mayús, más fino.` });
  const poner = () => { inp.value = o.fmt(o.valor()); }, a = (v) => { v = clamp(v, o.min, o.max); if (v !== o.valor()) o.cambio(v); poner(); }, mover = (d, desde = o.valor()) => a(o.log ? desde * Math.pow(o.paso, d) : desde + d * o.paso);
  inp.onwheel = (e) => { e.preventDefault(); e.stopPropagation(); gestoRueda(inp); mover(pasoRueda(e) * (e.shiftKey ? 0.2 : 1)); };
  inp.onpointerdown = (e) => { if (e.button || inp.ownerDocument.activeElement === inp) return; const y0 = e.clientY, v0 = o.valor(); let arr = false; inp.setPointerCapture(e.pointerId);
    inp.onpointermove = (m) => { if (!arr && Math.abs(m.clientY - y0) < 4) return; if (!arr) { arr = true; antes(); } mover((y0 - m.clientY) / (m.shiftKey ? 30 : 6), v0); };
    inp.onpointerup = inp.onpointercancel = (u) => { inp.onpointermove = inp.onpointerup = inp.onpointercancel = null; if (!arr && u.type === 'pointerup') { inp.focus(); inp.select(); } }; };
  inp.onmousedown = (e) => { if (inp.ownerDocument.activeElement !== inp) e.preventDefault(); };
  inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); gestoRueda(inp); mover((e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 0.2 : 1)); } else if (e.key === 'Enter') inp.blur(); else if (e.key === 'Escape') { poner(); inp.blur(); } };
  inp.onchange = () => { const v = parseFloat(inp.value.replace(',', '.')); if (Number.isFinite(v) && inp.value !== o.fmt(o.valor())) { antes(); a(v); } else poner(); };
  inp.poner = () => { if (inp.ownerDocument.activeElement !== inp) poner(); }; poner(); return inp;
}

// ---------- perilla giratoria ----------
// o: { etiqueta, min, max, valor, def, log, fmt(v), cambio(v) }. Se arrastra en vertical; doble clic vuelve al valor por defecto.
function perilla(o) {
  const aPos = (v) => (o.log ? Math.log(v / o.min) / Math.log(o.max / o.min) : (v - o.min) / (o.max - o.min)), aVal = (x) => (o.log ? o.min * Math.pow(o.max / o.min, x) : o.min + x * (o.max - o.min));
  let x = clamp(aPos(o.valor), 0, 1);
  const arco = (a, b) => { const p = (g) => [22 + 16 * Math.cos(g), 22 + 16 * Math.sin(g)], A0 = Math.PI * 0.75, a1 = A0 + a * Math.PI * 1.5, a2 = A0 + b * Math.PI * 1.5, [x1, y1] = p(a1), [x2, y2] = p(a2); return `M${x1.toFixed(2)} ${y1.toFixed(2)}A16 16 0 ${a2 - a1 > Math.PI ? 1 : 0} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`; };
  const cont = el('div', { class: 'perilla', title: 'Arrastra arriba o abajo, o usa la rueda · Mayús: más fino · doble clic: valor por defecto' }), val = el('b'), dial = el('div', { class: 'dial' });
  const pintarP = () => { const g = Math.PI * 0.75 + x * Math.PI * 1.5; dial.innerHTML = `<svg viewBox="0 0 44 44"><path d="${arco(0, 1)}" class="pf"/><path d="${arco(0, Math.max(0.001, x))}" class="pv"/><circle cx="22" cy="22" r="11" class="pc"/><line x1="${(22 + 5 * Math.cos(g)).toFixed(2)}" y1="${(22 + 5 * Math.sin(g)).toFixed(2)}" x2="${(22 + 10 * Math.cos(g)).toFixed(2)}" y2="${(22 + 10 * Math.sin(g)).toFixed(2)}" class="pl"/></svg>`; val.textContent = o.fmt(aVal(x)); };
  const poner = (nx, avisar = true) => { x = clamp(nx, 0, 1); pintarP(); if (avisar) o.cambio(aVal(x)); };
  dial.onpointerdown = (e) => { antes(); const y0 = e.clientY, x0 = x; dial.setPointerCapture(e.pointerId); dial.onpointermove = (m) => poner(x0 + (y0 - m.clientY) / (m.shiftKey ? 600 : 160)); dial.onpointerup = () => { dial.onpointermove = null; }; };
  dial.ondblclick = () => { antes(); poner(aPos(o.def)); };
  dial.onwheel = (e) => { e.preventDefault(); gestoRueda(dial); poner(x + pasoRueda(e) * (e.shiftKey ? 0.004 : 0.02)); };
  cont.append(dial, val, el('span', { text: o.etiqueta })); pintarP(); cont.poner = (v) => poner(aPos(v), false); return cont;
}

// ---------- compresor: curva de transferencia, reducción en vivo y medidores ----------
function abrirCompresor(t, i) {
  const ins = t.inserts[i], p = ins.p, RODILLA = 6, MIN = -60, N = 300, HIST = 300;
  const curva = el('canvas', { class: 'compCurva', width: N, height: N }), hist = el('canvas', { class: 'compHist', width: N, height: 84 }), med = el('canvas', { class: 'compMed', width: 96, height: N + 92 }), gr = el('b', { class: 'compGr', text: '0.0 dB' });
  const sal = (e) => { const T = p.umbral, R = p.ratio, k = RODILLA; return e < T - k / 2 ? e : e > T + k / 2 ? T + (e - T) / R : e + (1 / R - 1) * (e - T + k / 2) ** 2 / (2 * k); };
  const X = (db) => (db - MIN) / -MIN * N, Y = (db) => N - (db - MIN) / -MIN * N;
  const hE = new Float32Array(HIST).fill(MIN), hG = new Float32Array(HIST); let nivE = MIN, nivS = MIN, red = 0, raf = 0, buf = null;
  const perillas = {};
  const cambiar = (k, v) => { p[k] = v; A.motor.ponerFx(t, i); marcarSucio(); };
  const fmtS = (v) => (v < 0.1 ? (v * 1000).toFixed(v < 0.01 ? 1 : 0) + ' ms' : v.toFixed(2) + ' s');
  const P = (k, etiqueta, fmt, log) => { const [min, max, def] = FX.comp.p[k]; return (perillas[k] = perilla({ etiqueta, min, max, def, log, valor: p[k], fmt, cambio: (v) => cambiar(k, v) })); };
  const dibCurva = () => {
    const g = curva.getContext('2d'); g.fillStyle = '#0b0b0f'; g.fillRect(0, 0, N, N); g.lineWidth = 1; g.font = '10px system-ui'; g.fillStyle = '#55556a';
    for (let d = -48; d < 0; d += 12) { g.strokeStyle = '#1d1d26'; g.beginPath(); g.moveTo(X(d), 0); g.lineTo(X(d), N); g.moveTo(0, Y(d)); g.lineTo(N, Y(d)); g.stroke(); g.fillText(d, X(d) + 3, N - 4); g.fillText(d, 3, Y(d) - 3); }
    g.strokeStyle = '#2c2c38'; g.setLineDash([3, 4]); g.beginPath(); g.moveTo(0, N); g.lineTo(N, 0); g.stroke(); g.setLineDash([]);
    // zona comprimida y curva
    g.beginPath(); g.moveTo(X(MIN), Y(MIN)); for (let e = MIN; e <= 0; e += 0.5) g.lineTo(X(e), Y(sal(e))); g.lineTo(N, 0); g.closePath(); g.fillStyle = 'rgba(245,158,11,.16)'; g.fill();
    g.beginPath(); for (let e = MIN; e <= 0; e += 0.5) { const y = Y(sal(e)); if (e === MIN) g.moveTo(X(e), y); else g.lineTo(X(e), y); } g.strokeStyle = '#a78bfa'; g.lineWidth = 2.5; g.stroke();
    if (p.ganancia > 0.05) { g.beginPath(); for (let e = MIN; e <= 0; e += 0.5) { const y = Y(Math.min(0, sal(e) + p.ganancia)); if (e === MIN) g.moveTo(X(e), y); else g.lineTo(X(e), y); } g.strokeStyle = 'rgba(167,139,250,.4)'; g.lineWidth = 1.5; g.setLineDash([5, 4]); g.stroke(); g.setLineDash([]); }
    g.strokeStyle = 'rgba(255,255,255,.25)'; g.lineWidth = 1; g.beginPath(); g.moveTo(X(p.umbral), 0); g.lineTo(X(p.umbral), N); g.stroke();
    g.fillStyle = '#fff'; g.beginPath(); g.arc(X(p.umbral), Y(sal(p.umbral)), 6, 0, 7); g.fill(); g.fillStyle = '#c4b5fd'; g.fillText('Umbral ' + p.umbral.toFixed(1) + ' dB · ' + p.ratio.toFixed(1) + ':1', Math.min(X(p.umbral) + 10, N - 132), Math.max(14, Y(sal(p.umbral)) - 10));
    // punto vivo: nivel de entrada → salida
    if (nivE > MIN + 1) { const e = Math.min(0, nivE); g.strokeStyle = 'rgba(34,197,94,.5)'; g.beginPath(); g.moveTo(X(e), N); g.lineTo(X(e), Y(sal(e))); g.lineTo(0, Y(sal(e))); g.stroke(); g.fillStyle = red < -0.5 ? '#f59e0b' : '#22c55e'; g.beginPath(); g.arc(X(e), Y(sal(e)), 5, 0, 7); g.fill(); }
  };
  const dibHist = () => {
    const g = hist.getContext('2d'), H = hist.height; g.fillStyle = '#0b0b0f'; g.fillRect(0, 0, N, H);
    g.fillStyle = 'rgba(139,92,246,.45)'; for (let x = 0; x < HIST; x++) { const h = (hE[x] - MIN) / -MIN * H; g.fillRect(x, H - h, 1, h); }
    g.strokeStyle = 'rgba(255,255,255,.2)'; const yu = H - (p.umbral - MIN) / -MIN * H; g.beginPath(); g.moveTo(0, yu); g.lineTo(N, yu); g.stroke();
    g.fillStyle = '#f59e0b'; for (let x = 0; x < HIST; x++) { const h = Math.min(H, -hG[x] / 24 * H); if (h > 0.3) g.fillRect(x, 0, 1, h); }
    g.fillStyle = '#55556a'; g.font = '10px system-ui'; g.fillText('Entrada', 4, H - 4); g.fillStyle = '#f59e0b'; g.fillText('Reducción', 4, 11);
  };
  const dibMed = () => {
    const g = med.getContext('2d'), W = med.width, H = med.height - 18; g.clearRect(0, 0, W, med.height); g.font = '10px system-ui'; g.textAlign = 'center';
    const barra = (x, v, col, tit) => { g.fillStyle = '#0b0b0f'; g.fillRect(x, 0, 20, H); const h = clamp((v - MIN) / -MIN, 0, 1) * H; g.fillStyle = col; g.fillRect(x, H - h, 20, h); g.fillStyle = '#8b8b99'; g.fillText(tit, x + 10, H + 13); };
    barra(4, nivE, nivE > -1 ? '#ef4444' : '#22c55e', 'ENT'); barra(72, nivS, nivS > -1 ? '#ef4444' : '#22c55e', 'SAL');
    g.fillStyle = '#0b0b0f'; g.fillRect(38, 0, 20, H); const h = clamp(-red / 24, 0, 1) * H; g.fillStyle = '#f59e0b'; g.fillRect(38, 0, 20, h); g.fillStyle = '#8b8b99'; g.fillText('RED', 48, H + 13);
    g.strokeStyle = 'rgba(255,255,255,.35)'; const yu = H - (p.umbral - MIN) / -MIN * H; g.beginPath(); g.moveTo(2, yu); g.lineTo(26, yu); g.stroke();
  };
  const pico = (an) => { if (!buf || buf.length !== an.fftSize) buf = new Float32Array(an.fftSize); an.getFloatTimeDomainData(buf); let m = 0; for (let k = 0; k < buf.length; k++) { const v = Math.abs(buf[k]); if (v > m) m = v; } return Math.max(MIN, ganADb(m || 1e-6)); };
  let cuenta = 0;
  const paso = () => {
    raf = requestAnimationFrame(paso); const fx = A.motor?.tiras.get(t.id)?.fx[i];
    const dn = A.motor?.nativo ? A.motor.datosFx(t, i) : null;
    if (dn) { const e = Math.max(MIN, ganADb(dn[1] || 1e-6)), s = Math.max(MIN, ganADb(dn[2] || 1e-6)); nivE = Math.max(e, nivE - 1.2); nivS = Math.max(s, nivS - 1.2); red = dn[0] || 0; }
    else if (fx?.comp) { const e = pico(fx.anE), s = pico(fx.anS); nivE = Math.max(e, nivE - 1.2); nivS = Math.max(s, nivS - 1.2); red = fx.comp.reduction || 0; } else { nivE = nivS = MIN; red = 0; }
    if (++cuenta % 2 === 0) { hE.copyWithin(0, 1); hG.copyWithin(0, 1); hE[HIST - 1] = nivE; hG[HIST - 1] = red; }
    gr.textContent = red.toFixed(1) + ' dB'; gr.classList.toggle('on', red < -0.5); dibCurva(); dibHist(); dibMed();
  };
  // arrastrar en la curva: horizontal = umbral, vertical = ratio
  curva.onpointerdown = (e) => { antes(); const r = curva.getBoundingClientRect(), y0 = e.clientY, r0 = p.ratio; curva.setPointerCapture(e.pointerId);
    const mover = (m) => { cambiar('umbral', clamp(MIN + (m.clientX - r.left) / r.width * -MIN, -60, 0)); cambiar('ratio', clamp(r0 * Math.pow(2, (m.clientY - y0) / 60), 1, 20)); perillas.umbral.poner(p.umbral); perillas.ratio.poner(p.ratio); };
    mover(e); curva.onpointermove = mover; curva.onpointerup = () => { curva.onpointermove = null; }; };
  const cuerpo = el('div', { class: 'comp' },
    el('div', { class: 'compIzq' }, curva, hist),
    el('div', { class: 'compDer' }, med, el('div', { class: 'compLect' }, el('span', { text: 'Reducción' }), gr)),
    el('div', { class: 'compPer' }, P('umbral', 'Umbral', (v) => v.toFixed(1) + ' dB'), P('ratio', 'Ratio', (v) => v.toFixed(1) + ':1', true), P('ataque', 'Ataque', fmtS, true), P('relajacion', 'Relajación', fmtS, true), P('ganancia', 'Ganancia', (v) => '+' + v.toFixed(1) + ' dB')));
  panel('fx', `Compresor — ${t.nombre}`, cuerpo, () => cancelAnimationFrame(raf)); paso();
}

// ---------- configuraciones de canal: EQ con analizador, inserts y envíos ----------
const F_MIN = 20, F_MAX = 20000, G_MAX = 24;
// Respuesta del EQ en dB, calculada con las mismas fórmulas que usan los dos motores (filtros bicuadráticos del «cookbook»).
// No depende del motor: antes se pedía a los filtros de Web Audio, que con el motor nativo no existen, y la curva salía plana.
function coefBanda(b, sr) {
  const w = 2 * Math.PI * clamp(b.f, 10, sr * 0.49) / sr, cw = Math.cos(w), sw = Math.sin(w), tipo = b.tipo, g = b.g || 0, q = b.q ?? 1; let B0 = 1, B1 = 0, B2 = 0, A0 = 1, A1 = 0, A2 = 0;
  if (tipo === 'lowpass' || tipo === 'highpass') { const al = sw / (2 * Math.pow(10, q / 20)); if (tipo === 'lowpass') { B0 = (1 - cw) / 2; B1 = 1 - cw; B2 = B0; } else { B0 = (1 + cw) / 2; B1 = -(1 + cw); B2 = B0; } A0 = 1 + al; A1 = -2 * cw; A2 = 1 - al; }
  else if (tipo === 'bandpass') { const al = sw / (2 * Math.max(0.05, q)); B0 = al; B1 = 0; B2 = -al; A0 = 1 + al; A1 = -2 * cw; A2 = 1 - al; }
  else if (tipo === 'notch') { const al = sw / (2 * Math.max(0.05, q)); B0 = 1; B1 = -2 * cw; B2 = 1; A0 = 1 + al; A1 = -2 * cw; A2 = 1 - al; }
  else if (tipo === 'lowshelf' || tipo === 'highshelf') { const Am = Math.pow(10, g / 40), al = sw / 2 * Math.SQRT2, r = 2 * Math.sqrt(Am) * al;
    if (tipo === 'lowshelf') { B0 = Am * ((Am + 1) - (Am - 1) * cw + r); B1 = 2 * Am * ((Am - 1) - (Am + 1) * cw); B2 = Am * ((Am + 1) - (Am - 1) * cw - r); A0 = (Am + 1) + (Am - 1) * cw + r; A1 = -2 * ((Am - 1) + (Am + 1) * cw); A2 = (Am + 1) + (Am - 1) * cw - r; }
    else { B0 = Am * ((Am + 1) + (Am - 1) * cw + r); B1 = -2 * Am * ((Am - 1) + (Am + 1) * cw); B2 = Am * ((Am + 1) + (Am - 1) * cw - r); A0 = (Am + 1) - (Am - 1) * cw + r; A1 = 2 * ((Am - 1) - (Am + 1) * cw); A2 = (Am + 1) - (Am - 1) * cw - r; } }
  else { const Am = Math.pow(10, g / 40), al = sw / (2 * Math.max(0.05, q)); B0 = 1 + al * Am; B1 = -2 * cw; B2 = 1 - al * Am; A0 = 1 + al / Am; A1 = -2 * cw; A2 = 1 - al / Am; }   // peaking
  return [B0 / A0, B1 / A0, B2 / A0, A1 / A0, A2 / A0];
}
function respuestaEq(t, frecs) {
  const total = new Float32Array(frecs.length), eq = t.eq; if (!eq || !eq.on) return total; const sr = A.ctx?.sampleRate || 48000;
  for (const b of eq.bandas || []) { if (!b.on) continue; const [b0, b1, b2, a1, a2] = coefBanda(b, sr);
    for (let i = 0; i < frecs.length; i++) { const w = 2 * Math.PI * frecs[i] / sr, c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
      const nr = b0 + b1 * c1 + b2 * c2, ni = -(b1 * s1 + b2 * s2), dr = 1 + a1 * c1 + a2 * c2, di = -(a1 * s1 + a2 * s2);
      total[i] += 10 * Math.log10(Math.max(1e-12, (nr * nr + ni * ni) / (dr * dr + di * di))); } }
  return total;
}
const usaQ = (b) => b.tipo !== 'lowshelf' && b.tipo !== 'highshelf', usaG = (b) => b.tipo !== 'highpass' && b.tipo !== 'lowpass' && b.tipo !== 'notch';
/** Nivel del espectro en una frecuencia. Vale para el analizador de Web Audio ({ d }) y para el del motor nativo ({ b }: 120 zonas de 20 Hz a 20 kHz). */
function dbEspectro(e, f) {
  if (e.b) { const x = clamp(Math.log(f / F_MIN) / Math.log(F_MAX / F_MIN) * 120 - 0.5, 0, 119), i = Math.floor(x), k = x - i; return e.b[i] * (1 - k) + e.b[Math.min(119, i + 1)] * k; }
  const n = e.d.length; return e.d[clamp(Math.round(f / (A.ctx.sampleRate / 2) * n), 0, n - 1)];
}
// El motor analiza un canal a la vez: manda la última ventana abierta y, al cerrarla, vuelve la anterior.
const ESPECTROS = [];
const mandarEspectro = () => { const u = ESPECTROS.at(-1); A.motor?.analizar?.(u?.id, u?.r); };
function pedirEspectro(clave, id, r) { const i = ESPECTROS.findIndex((x) => x.clave === clave); if (i >= 0) ESPECTROS.splice(i, 1); ESPECTROS.push({ clave, id, r }); mandarEspectro(); }
function soltarEspectro(clave) { const i = ESPECTROS.findIndex((x) => x.clave === clave); if (i < 0) return; ESPECTROS.splice(i, 1); mandarEspectro(); }
/** Espectro vivo de esa ventana, con caída suave. Devuelve null si no hay. */
function leerEspectro(clave, ant, t, ranura) {
  if (A.motor?.nativo) { const u = ESPECTROS.find((x) => x.clave === clave), e = A.motor.espectro, hay = u && e && e.de === `${u.id}/${u.r}`; if (!hay && !ant?.b) return null; const b = ant?.b || new Float32Array(120).fill(-120); let vivo = false; for (let i = 0; i < 120; i++) { const v = hay ? e.b[i] : -120; b[i] = v > b[i] ? b[i] + (v - b[i]) * 0.6 : Math.max(v, b[i] - 1.2); if (b[i] > -119) vivo = true; } return vivo ? { b } : null; }
  const an = ranura == null ? null : A.motor?.tiras.get(t.id)?.fx[ranura]?.din?.an; if (!an) return null; const d = ant?.d?.length === an.frequencyBinCount ? ant.d : new Float32Array(an.frequencyBinCount); an.getFloatFrequencyData(d); return { d };
}
function dibujarCurvaEq(cv, t, espectro, sel) {
  const dpr = devicePixelRatio || 1, w = cv.clientWidth || cv.width, h = cv.clientHeight || cv.height; if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = '#0b0b0f'; g.fillRect(0, 0, w, h);
  const xF = (f) => Math.log(f / F_MIN) / Math.log(F_MAX / F_MIN) * w, yG = (db) => h / 2 - db / G_MAX * (h / 2 - 6), grande = h > 120;
  g.strokeStyle = '#1e1e27'; g.fillStyle = '#55556a'; g.font = '10px system-ui'; g.textBaseline = 'bottom';
  for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) { const x = Math.round(xF(f)) + 0.5; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); if (grande) g.fillText(f >= 1000 ? f / 1000 + 'k' : f, x + 3, h - 2); }
  for (const db of [-18, -12, -6, 0, 6, 12, 18]) { const y = Math.round(yG(db)) + 0.5; g.strokeStyle = db === 0 ? '#34343f' : '#1e1e27'; g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); if (grande && db) g.fillText((db > 0 ? '+' : '') + db, 3, y - 1); }
  if (espectro) { g.fillStyle = t.color + '33'; g.beginPath(); g.moveTo(0, h); for (let x = 0; x <= w; x += 2) { g.lineTo(x, h - clamp((dbEspectro(espectro, F_MIN * Math.pow(F_MAX / F_MIN, x / w)) + 100) / 90, 0, 1) * h); } g.lineTo(w, h); g.fill(); }
  const N = Math.max(60, Math.floor(w / 2)), frecs = new Float32Array(N); for (let i = 0; i < N; i++) frecs[i] = F_MIN * Math.pow(F_MAX / F_MIN, i / (N - 1));
  // La banda elegida, en su color: su forma y el ancho que ocupa. Así el Q se ve aunque la ganancia esté a cero.
  const bs = grande ? t.eq.bandas[sel] : null;
  if (bs) { const col = COLORES[sel % COLORES.length], fuerte = bs.on && t.eq.on; if (usaQ(bs) && usaG(bs) || bs.tipo === 'notch') { const o = Math.asinh(1 / (2 * bs.q)) / Math.LN2, x0 = xF(bs.f * 2 ** -o), x1 = xF(bs.f * 2 ** o); g.fillStyle = col + (fuerte ? '1f' : '10'); g.fillRect(x0, 0, x1 - x0, h); g.fillStyle = col + '99'; g.fillRect(x0, 0, 1, h); g.fillRect(x1, 0, 1, h); }
    const rb = respuestaEq({ eq: { on: true, bandas: [{ ...bs, on: true }] } }, frecs); g.beginPath(); for (let i = 0; i < N; i++) { const x = i / (N - 1) * w, y = yG(clamp(rb[i], -G_MAX * 1.2, G_MAX * 1.2)); if (i) g.lineTo(x, y); else g.moveTo(x, y); } g.strokeStyle = col; g.lineWidth = 1.2; g.stroke(); g.lineTo(w, yG(0)); g.lineTo(0, yG(0)); g.closePath(); g.fillStyle = col + (fuerte ? '40' : '18'); g.fill(); g.lineWidth = 1; }
  const r = respuestaEq(t, frecs); g.strokeStyle = t.eq.on ? '#fff' : '#666'; g.lineWidth = 1.6; g.beginPath(); for (let i = 0; i < N; i++) { const x = i / (N - 1) * w, y = yG(clamp(r[i], -G_MAX * 1.2, G_MAX * 1.2)); if (i) g.lineTo(x, y); else g.moveTo(x, y); } g.stroke();
  g.lineTo(w, yG(0)); g.lineTo(0, yG(0)); g.fillStyle = 'rgba(255,255,255,.05)'; g.fill(); g.lineWidth = 1;
  if (grande) t.eq.bandas.forEach((b, i) => { const x = xF(b.f), y = yG(b.tipo === 'highpass' || b.tipo === 'lowpass' ? 0 : b.g); g.globalAlpha = b.on && t.eq.on ? 1 : 0.35; g.fillStyle = COLORES[i % COLORES.length]; g.beginPath(); g.arc(x, y, sel === i ? 9 : 7, 0, 7); g.fill(); g.fillStyle = '#0b0b0f'; g.font = 'bold 10px system-ui'; g.textBaseline = 'middle'; g.textAlign = 'center'; g.fillText(['LC', '1', '2', '3', '4', 'HC'][i] || i, x, y + 0.5); g.textAlign = 'left'; g.globalAlpha = 1; });
  if (bs) { const txt = (bs.f >= 1000 ? (bs.f / 1000).toFixed(2) + ' kHz' : Math.round(bs.f) + ' Hz') + (usaG(bs) ? ` · ${bs.g > 0 ? '+' : ''}${bs.g.toFixed(1)} dB` : '') + (usaQ(bs) ? ` · Q ${bs.q.toFixed(2)}` : ''); g.font = '600 11px system-ui'; g.textBaseline = 'middle'; const an = g.measureText(txt).width + 14, y0 = yG(usaG(bs) ? bs.g : 0), x = clamp(xF(bs.f) - an / 2, 4, w - an - 4), y = y0 < 40 ? y0 + 24 : y0 - 24; g.fillStyle = 'rgba(20,20,28,.88)'; g.beginPath(); g.roundRect(x, y - 9, an, 18, 5); g.fill(); g.fillStyle = '#fff'; g.fillText(txt, x + 7, y + 0.5); }
}
function abrirCanal(t) {
  const cv = el('canvas', { class: 'eqLienzo' }), filaBandas = el('div', { class: 'eqBandas' }), clave = 'canal/' + t.id; let sel = 2, an = null, raf = 0, datos = null, esp = null;
  const sinUso = (tit) => el('input', { type: 'text', class: 'vivo', disabled: true, value: '—', title: tit });
  const s = A.motor.tiras.get(t.id);
  const TIPOS = [['highpass', 'Paso alto'], ['lowshelf', 'Estante graves'], ['peaking', 'Paramétrico'], ['highshelf', 'Estante agudos'], ['lowpass', 'Paso bajo'], ['notch', 'Rechazo']];
  let campos = [];   // los campos de cada banda, para refrescarlos sin rehacerlos mientras se mueve un parámetro
  const cambia = (i, nada) => { A.motor.ponerEq(t); marcarSucio(); if (!nada) refrescar(i); pintarMiniEq(t); };
  const refrescar = (i) => { for (const c of campos[i] || []) c.poner(); };
  const elige = (i) => { sel = i; [...filaBandas.children].forEach((d, k) => d.classList.toggle('sel', k === i)); };
  const enciende = (i) => { const b = t.eq.bandas[i]; if (b.on) return; b.on = true; const d = filaBandas.children[i]; d?.classList.remove('off'); d?.querySelector('.pot').classList.add('on'); };
  const pintarBandas = () => {
    filaBandas.innerHTML = ''; campos = [];
    t.eq.bandas.forEach((b, i) => {
      const num = (k, min, max, tit, o) => { const c = campoVivo({ min, max, titulo: tit, valor: () => b[k], fmt: (v) => (k === 'f' ? String(Math.round(v)) : v.toFixed(k === 'q' ? 2 : 1)), cambio: (v) => { b[k] = v; elige(i); enciende(i); cambia(i, true); }, ...o }); campos[i].push(c); return c; };
      campos[i] = [];
      const tipo = el('select', { onchange: (e) => { antes(); b.tipo = e.target.value; A.motor.ponerEq(t); pintarBandas(); pintarMiniEq(t); } }); TIPOS.forEach(([v, n]) => tipo.append(el('option', { value: v, text: n }))); tipo.value = b.tipo;
      filaBandas.append(el('div', { class: 'banda' + (i === sel ? ' sel' : '') + (b.on ? '' : ' off'), onpointerdown: () => elige(i) },
        el('button', { class: 'pot' + (b.on ? ' on' : ''), style: `color:${COLORES[i % COLORES.length]}`, text: ['LC', '1', '2', '3', '4', 'HC'][i], title: 'Activar / desactivar la banda', onclick: () => { antes(); b.on = !b.on; A.motor.ponerEq(t); pintarBandas(); pintarMiniEq(t); } }),
        tipo, el('label', {}, 'Hz', num('f', 20, 20000, 'Frecuencia', { log: true, paso: 1.05 })), el('label', {}, 'dB', usaG(b) ? num('g', -24, 24, 'Ganancia', { paso: 0.5 }) : sinUso('Este tipo no usa ganancia')), el('label', {}, 'Q', usaQ(b) ? num('q', 0.1, 18, 'Anchura', { log: true, paso: 1.1 }) : sinUso('Los estantes tienen una anchura fija'))));
    });
  };
  const posEq = (e) => { const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; return { x, y, f: F_MIN * Math.pow(F_MAX / F_MIN, clamp(x / r.width, 0, 1)), g: clamp((r.height / 2 - y) / (r.height / 2 - 6) * G_MAX, -G_MAX, G_MAX), r }; };
  const bandaEn = (p) => { let m = -1, md = 16; t.eq.bandas.forEach((b, i) => { const x = Math.log(b.f / F_MIN) / Math.log(F_MAX / F_MIN) * p.r.width, y = p.r.height / 2 - (b.tipo === 'highpass' || b.tipo === 'lowpass' ? 0 : b.g) / G_MAX * (p.r.height / 2 - 6), d = Math.hypot(x - p.x, y - p.y); if (d < md) { md = d; m = i; } }); return m; };
  cv.onpointerdown = (e) => { const p = posEq(e), i = bandaEn(p); if (i < 0) return; elige(i); antes(); const b = t.eq.bandas[i]; enciende(i); if (!t.eq.on) { t.eq.on = true; eqOn.classList.add('on'); } cv.setPointerCapture(e.pointerId);
    cv.onpointermove = (m) => { const q = posEq(m); b.f = clamp(q.f, 20, 20000); if (usaG(b)) b.g = Math.abs(q.g) < 0.4 ? 0 : q.g; cambia(i); };
    cv.onpointerup = cv.onpointercancel = () => { cv.onpointermove = null; }; };
  cv.ondblclick = (e) => { const i = bandaEn(posEq(e)); if (i < 0) return; antes(); t.eq.bandas[i].on = !t.eq.bandas[i].on; A.motor.ponerEq(t); pintarBandas(); pintarMiniEq(t); };
  // Rueda: anchura (en los estantes, ganancia). Con Mayús: ganancia. Con Ctrl: frecuencia.
  cv.onwheel = (e) => { e.preventDefault(); const c = bandaEn(posEq(e)), i = c < 0 ? sel : c, b = t.eq.bandas[i], d = pasoRueda(e); if (c >= 0) elige(c); gestoRueda(cv); enciende(i);
    if (e.ctrlKey || e.metaKey) b.f = clamp(b.f * 1.05 ** d, 20, 20000); else if ((e.shiftKey || !usaQ(b)) && usaG(b)) b.g = clamp(b.g + d * 0.5, -G_MAX, G_MAX); else if (usaQ(b)) b.q = clamp(b.q * 1.12 ** d, 0.1, 18); cambia(i); };
  const eqOn = el('button', { class: 'pot' + (t.eq.on ? ' on' : ''), text: '⏻ EQ', onclick: () => { antes(); t.eq.on = !t.eq.on; A.motor.ponerEq(t); eqOn.classList.toggle('on', t.eq.on); pintarInspector(); } });
  // Inserciones y envíos: se rehacen cada vez que cambia el proyecto. Antes se dibujaban una sola vez y un plugin recién puesto no aparecía aquí
  let colC; const pintarColC = () => colC.replaceChildren(el('h4', { text: 'Inserciones' }), ranurasInsert(t), el('h4', { text: 'Envíos' }), ranurasEnvio(t));
  const cuerpo = el('div', { class: 'canal' },
    (colC = el('div', { class: 'colC' })),
    el('div', { class: 'colEq' }, el('div', { class: 'lin' }, eqOn, el('span', { class: 'nota', text: 'Arrastra los puntos · rueda: Q · Mayús + rueda: ganancia · Ctrl + rueda: frecuencia' }), el('button', { text: 'Restablecer', onclick: () => { antes(); t.eq = eqDefecto(); A.motor.ponerEq(t); pintarBandas(); pintarInspector(); } })), cv, filaBandas),
    el('div', { class: 'colF' }, el('h4', { text: t.nombre }), el('div', { class: 'faderM' }, desliz({ min: 0, max: 1, valor: dbAFader(t.vol), clase: 'fader', doble: dbAFader(0), cambio: (v) => cambiarVol(t, faderADb(v)), fin: () => soltar(t, 'vol') }), (MED.canal = { id: t.id, cv: el('canvas', { class: 'med', width: 16, height: 240 }) }).cv), el('div', { class: 'val db', 'data-vol': t.id, text: fmtDb(t.vol) })));
  const pCanal = panel('canal', `Configuraciones de canal — ${t.nombre}`, cuerpo, () => { cancelAnimationFrame(raf); if (an) try { s.post.disconnect(an); } catch {} soltarEspectro(clave); if (PUENTE.canal === t.id) PUENTE.canal = null; });
  pintarColC(); paneles.canal.refrescar = () => { if (pista(t.id) === t && !colC.contains(colC.ownerDocument.activeElement?.closest('select, input'))) pintarColC(); };
  // Icono pequeño: abrir este canal en la consola de Respondo (iPad). Solo aparece si Respondo está escuchando.
  window.est.puenteRespondo().then((hay) => { const h = pCanal?.querySelector('header'); if (!hay || !h || h.querySelector('.aConsola')) return; h.insertBefore(el('button', { class: 'aConsola', text: '📱', title: 'Abrir este canal en la consola de Respondo', onclick: () => canalAConsola(t) }), h.querySelector('button')); });
  if (s) { an = A.ctx.createAnalyser(); an.fftSize = 4096; an.smoothingTimeConstant = 0.8; s.post.connect(an); datos = new Float32Array(an.frequencyBinCount); }
  pintarBandas(); pedirEspectro(clave, t.id, -1);
  const bucleEq = () => { if (!paneles.canal || !cv.isConnected) return; const ahora = t.id === 'master' ? A.P.master : pista(t.id); if (ahora && ahora !== t) return abrirCanal(ahora);   // deshacer cambia los datos: se vuelve a abrir con los buenos
    if (an) an.getFloatFrequencyData(datos); esp = an ? { d: datos } : leerEspectro(clave, esp, t); dibujarCurvaEq(cv, t, esp, sel); raf = requestAnimationFrame(bucleEq); }; bucleEq();
}

// ---------- transporte ----------
const fmtPos = (b) => { const c = compas(), comp = Math.floor(b / c + 1e-9), r = b - comp * c; return `${comp + 1}. ${Math.floor(r + 1e-9) + 1}. ${Math.floor((r % 1) * 4 + 1e-9) + 1}`; };
const fmtTiempo = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, '0')}`;
const leerPos = (txt) => { const p = txt.trim().split(/[.\s:]+/).map(Number); if (!(p[0] >= 1)) return null; return (p[0] - 1) * compas() + ((p[1] || 1) - 1) + ((p[2] || 1) - 1) / 4; };
function pintarTransporte(soloPos) {
  $('posCompas').textContent = fmtPos(A.cursor); $('posTiempo').textContent = fmtTiempo(seg(A.cursor)); if (soloPos) return;
  $('bPlay').classList.toggle('on', A.motor.sonando && !A.grab); $('bRec').classList.toggle('on', !!A.grab); $('bCiclo').classList.toggle('on', A.loc.ciclo); $('bClic').classList.toggle('on', !!A.P.metronomo);
  if (document.activeElement !== $('tempo')) $('tempo').value = (Math.round(A.P.bpm * 100) / 100).toFixed(2); $('bCompas').textContent = `${A.P.compas[0]}/${A.P.compas[1]}`;
  if (document.activeElement !== $('locL')) $('locL').value = fmtPos(A.loc.l); if (document.activeElement !== $('locR')) $('locR').value = fmtPos(A.loc.r);
}
$('bPlay').onclick = () => { if (!A.motor.sonando) play(); }; $('bStop').onclick = () => stop(); $('bRec').onclick = () => grabar(); $('bInicio').onclick = () => irA(0);
$('bCiclo').onclick = () => comando('ciclo'); $('bClic').onclick = () => comando('metronomo'); $('bCompas').onclick = () => dialogoTempo();
$('tempo').onchange = (e) => { const v = Math.round(parseFloat(String(e.target.value).replace(',', '.')) * 100) / 100; if (v >= 20 && v <= 400) { antes(); A.P.bpm = v; estructura(); } e.target.blur(); };
$('locL').onchange = (e) => { const v = leerPos(e.target.value); if (v != null) A.loc.l = v; e.target.blur(); pintarTransporte(); pintar(); };
$('locR').onchange = (e) => { const v = leerPos(e.target.value); if (v != null) A.loc.r = v; e.target.blur(); pintarTransporte(); pintar(); };

// ---------- zona inferior ----------
const ZONAS = { mezcla: ['zMezcla', 'MixConsole'], editor: ['zEditor', 'Editor'] };
A.aparte = {};
// cual: 'mezcla' | 'editor' | null (mostrar u ocultar) | undefined (solo refrescar)
function zonaInferior(cual, abrir) {
  if (cual && A.aparte[cual]) { alFrente(A.aparte[cual], 'studio-' + cual); cual = undefined; }
  else if (cual && A.aj?.aparte?.[cual]) return separar(cual);
  const z = $('inferior'), oculta = z.classList.contains('oculta'), libres = Object.keys(ZONAS).filter((k) => !A.aparte[k]);
  if (cual === null) z.classList.toggle('oculta'); else if (cual && abrir && !oculta && A.zonaInf === cual && cual === 'mezcla') z.classList.add('oculta'); else if (cual) { z.classList.remove('oculta'); A.zonaInf = cual; }
  if (!libres.includes(A.zonaInf) && libres.length) A.zonaInf = libres[0];
  if (!libres.length) z.classList.add('oculta');
  $('tirador').hidden = z.classList.contains('oculta');
  document.querySelectorAll('#pestanas [data-z]').forEach((b) => { b.classList.toggle('on', b.dataset.z === A.zonaInf && !A.aparte[b.dataset.z]); b.classList.toggle('fuera', !!A.aparte[b.dataset.z]); });
  for (const k in ZONAS) $(ZONAS[k][0]).hidden = A.aparte[k] ? false : A.zonaInf !== k;
  if (A.aparte.editor) A.aparte.editor.document.title = ($('tituloEditor').textContent || 'Editor') + ' — Studio';
  pintar(); requestAnimationFrame(() => A.editor?.dibujar());
}
// Saca el MixConsole o el editor a una ventana propia, que se puede llevar a otra pantalla. Al cerrarla, vuelve a la zona inferior.
const limDe = (w) => ({ x: w.screenX, y: w.screenY, w: w.outerWidth, h: w.outerHeight });
function separar(z, lim) {
  if (A.aparte[z]) return alFrente(A.aparte[z], 'studio-' + z);
  const l = lim || A.aj?.limAparte?.[z], ok = l && [l.x, l.y, l.w, l.h].every(Number.isFinite);
  const [id, tit] = ZONAS[z], nodo = $(id), w = window.open('', 'studio-' + z, ok ? `left=${l.x},top=${l.y},width=${Math.max(480, l.w)},height=${Math.max(220, l.h)}` : z === 'mezcla' ? 'width=1200,height=520' : 'width=1300,height=620');
  if (!w) return aviso('No se pudo abrir la ventana.');
  const d = w.document; d.title = tit + ' — Studio'; d.documentElement.lang = 'es';
  d.head.append(Object.assign(d.createElement('link'), { rel: 'stylesheet', href: new URL('estilo.css', location.href).href }));
  nodo.hidden = false; d.body.append(nodo); DOCS.push(d); ruedaFaders(d); A.aparte[z] = w;
  d.addEventListener('keydown', teclaGlobal); d.addEventListener('pointerdown', () => A.ctx?.resume()); soltarFoco(d); movilVigilar(d);
  w.addEventListener('resize', () => { pintar(); A.editor?.dibujar(); });
  let reloj = 0, ult = null;
  const volver = () => {
    if (A.aparte[z] !== w) return; clearInterval(reloj); delete A.aparte[z];
    if (ult && !A.cerrando) { A.aj = { ...A.aj, limAparte: { ...(A.aj?.limAparte || {}), [z]: ult } }; window.est.ajustes({ limAparte: A.aj.limAparte }); }
    for (const k in paneles) if (paneles[k].el.ownerDocument === d) paneles[k].cerrar(true);
    d.querySelectorAll('.menu,.velo').forEach((m) => m.remove()); DOCS.splice(DOCS.indexOf(d), 1);
    $('inferior').append(nodo); if (A.porEntrar === z) { A.porEntrar = null; return zonaInferior(); }   // cerrada con Entrar: abajo no cambia nada
    if (!A.cerrando) recordarAparte(z, false); A.zonaInf = z; $('inferior').classList.remove('oculta'); zonaInferior();
  };
  reloj = setInterval(() => { if (w.closed) volver(); else if (w.outerWidth > 0) ult = limDe(w); }, 250);
  recordarAparte(z, true); zonaInferior(); if (z === 'editor') A.focoEditor = true;
}
// Distribución de trabajo: dónde está cada ventana y cómo está la zona inferior. Se guarda con el proyecto y al salir.
async function capturarVista() {
  const inf = $('inferior'), v = { principal: await window.est.limites(), inferior: { alto: inf.classList.contains('oculta') ? null : inf.offsetHeight, zona: A.zonaInf, oculta: inf.classList.contains('oculta') }, aparte: {}, zoom: A.zoom, zoomV: A.zoomV || 1, editorClip: A.editor?.clip?.id || null };
  for (const z in A.aparte) if (!A.aparte[z].closed) v.aparte[z] = limDe(A.aparte[z]);
  return v;
}
async function aplicarVista(v) {
  if (!v) return;
  try {
    if (v.principal) await window.est.limites(v.principal);
    if (v.inferior?.alto) $('inferior').style.height = clamp(v.inferior.alto, 140, 900) + 'px';
    if (v.zoom) A.zoom = clamp(v.zoom, 2, 600); if (v.zoomV) A.zoomV = clamp(v.zoomV, 0.4, 3);
    for (const z in ZONAS) { if (v.aparte?.[z]) { if (!A.aparte[z]) separar(z, v.aparte[z]); } else if (A.aparte[z]) A.aparte[z].close(); }
    const c = v.editorClip && clip(v.editorClip); if (c) abrirEditor(c);
    if (v.inferior) { const libre = !v.aparte?.[v.inferior.zona]; if (libre && v.inferior.zona) A.zonaInf = v.inferior.zona; $('inferior').classList.toggle('oculta', !!v.inferior.oculta); }
    zonaInferior();
  } catch (e) { console.warn('vista', e); }
}
function recordarAparte(z, si) { const a = { ...(A.aj?.aparte || {}), [z]: si }; A.aj = { ...A.aj, aparte: a }; window.est.ajustes({ aparte: a }); }
document.querySelectorAll('#pestanas [data-z]').forEach((b) => { b.onclick = () => zonaInferior(b.dataset.z); });
$('bCerrarInf').onclick = () => zonaInferior(null);
$('bSeparar').onclick = () => separar(A.zonaInf);
$('tirador').onpointerdown = (e) => { const z = $('inferior'), y0 = e.clientY, h0 = z.offsetHeight; $('tirador').setPointerCapture(e.pointerId); $('tirador').onpointermove = (m) => { z.style.height = clamp(h0 + (y0 - m.clientY), 140, innerHeight - 220) + 'px'; pintar(); A.editor?.dibujar(); }; $('tirador').onpointerup = () => { $('tirador').onpointermove = null; }; };

// ---------- editores ----------
function cerrarEditor() { A.editor?.cerrar?.(); A.editor = null; $('zEditor').innerHTML = '<div class="vacio">Haz doble clic en un evento para editarlo: MIDI en el editor de teclas, audio en el editor de muestras (AudioWarp, VariAudio y hitpoints).</div>'; $('tituloEditor').textContent = ''; }
const editorALaVista = () => !!A.editor && (!!A.aparte.editor || (A.zonaInf === 'editor' && !$('inferior').classList.contains('oculta')));
/** Cierra el editor y deja la zona de abajo como estaba antes de abrirlo: oculta, o con el mezclador */
function ocultarEditor() {
  if (!A.editor) return; const era = A.antesEditor; A.antesEditor = null; cerrarEditor();
  if (A.aparte.editor) { const w = A.aparte.editor; A.porEntrar = 'editor'; w.close(); return; }   // en ventana propia: se cierra, y el próximo editor vuelve a abrirse en ella
  if (era?.mezcla) zonaInferior('mezcla'); else { $('inferior').classList.add('oculta'); zonaInferior(); } $('lienzo').focus?.();
}
function abrirEditor(c, modo) {
  const t = pistaDeClip(c.id); if (!t) return; if (!editorALaVista()) A.antesEditor = { mezcla: A.zonaInf === 'mezcla' && !A.aparte.mezcla && !$('inferior').classList.contains('oculta') }; A.editor?.cerrar?.(); $('zEditor').innerHTML = '';
  A.editor = t.tipo === 'inst' ? crearEditorTeclas($('zEditor'), t, c) : crearEditorAudio($('zEditor'), t, c, modo);
  $('tituloEditor').textContent = `${t.tipo === 'inst' ? 'Editor de teclas' : 'Editor de muestras'} — ${c.nombre || t.nombre}`; zonaInferior('editor');
  if (seguirOn()) A.editor.seguir?.();   // se abre donde está la línea de reproducción
}
function abrirEditorDeSeleccion(tipo) { const c = [...A.selClips].map(clip).find((x) => x && pistaDeClip(x.id).tipo === tipo); if (c) abrirEditor(c); else aviso(tipo === 'inst' ? 'Selecciona antes una parte MIDI.' : 'Selecciona antes un evento de audio.'); }
function conEditorAudio(fn) {
  let c = A.editor && pistaDeClip(A.editor.clip.id)?.tipo === 'audio' ? A.editor.clip : null; const s = [...A.selClips].map(clip).find((x) => x && pistaDeClip(x.id).tipo === 'audio');
  if (s && s !== c) { abrirEditor(s); c = s; } if (!c) return aviso('Selecciona antes un evento de audio.'); if (A.zonaInf !== 'editor' || $('inferior').classList.contains('oculta')) zonaInferior('editor'); fn(A.editor);
}
