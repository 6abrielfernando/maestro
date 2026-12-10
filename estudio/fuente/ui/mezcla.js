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
    const abrirMenu = (e) => menuFlotante(e.currentTarget, [...Object.entries(FX).map(([k, f]) => [f.nombre, () => { antes(); t.inserts[i] = fxDefecto(k); if ((t.tipo === 'fx') && 'mezcla' in t.inserts[i].p) t.inserts[i].p.mezcla = 1; estructura(); abrirFx(t, i); }]), ...(ins ? [['-'], ['Quitar efecto', () => { antes(); t.inserts[i] = null; cerrarPanel('fx'); estructura(); }]] : [])]);
    c.append(el('div', { class: 'ranura' + (ins ? ' llena' : '') + (ins && ins.on === false ? ' off' : '') },
      ins ? el('button', { class: 'pot' + (ins.on !== false ? ' on' : ''), title: 'Activar / desactivar', text: '⏻', onclick: () => { antes(); ins.on = ins.on === false; estructura(); } }) : null,
      el('button', { class: 'nom', text: ins ? FX[ins.tipo].nombre : compacto ? '' : 'Sin efecto', title: ins ? 'Clic: editar · clic derecho: cambiar' : 'Elegir efecto', onclick: (e) => (ins ? abrirFx(t, i) : abrirMenu(e)), oncontextmenu: (e) => { e.preventDefault(); abrirMenu(e); } }),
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
function pintarInspector() {
  const c = $('inspector'); c.innerHTML = ''; const t = pista(A.selPista); if (!t) { c.append(el('div', { class: 'vacio', text: 'Añade una pista con «＋ Pista» o arrastra un audio al proyecto.' })); return; }
  const sec = (tit, ...h) => el('section', {}, el('h4', { text: tit }), ...h);
  const selec = (ops, val, fn) => { const s = el('select', { onchange: (e) => { fn(e.target.value); e.target.blur(); } }); for (const o of ops) s.append(el('option', { value: o.v ?? o, text: o.t ?? o })); s.value = val; return s; };
  c.append(el('div', { class: 'insTit', style: `border-color:${t.color}` }, el('span', { class: 'ico', text: ICONO[t.tipo] || '◉' }), el('b', { text: t.nombre }), el('button', { class: 'e', text: 'e', title: 'Configuraciones de canal', onclick: () => abrirCanal(t) })));
  c.append(sec('Canal',
    el('label', { class: 'lin' }, el('span', { text: 'Volumen' }), desliz({ min: 0, max: 1, valor: dbAFader(t.vol), doble: dbAFader(0), cambio: (v) => cambiarVol(t, faderADb(v)), fin: () => soltar(t, 'vol') }), el('span', { class: 'val', 'data-vol': t.id, text: fmtDb(t.vol) })),
    el('label', { class: 'lin' }, el('span', { text: 'Panorama' }), desliz({ min: -1, max: 1, valor: t.pan, doble: 0, cambio: (v) => cambiarPan(t, v), fin: () => soltar(t, 'pan') }), el('span', { class: 'val', 'data-pan': t.id, text: fmtPan(t.pan) })),
    t.id !== 'master' ? el('label', { class: 'lin' }, el('span', { text: 'Salida' }), selec(destinos(t), t.out, (v) => { antes(); t.out = v; estructura(); })) : null,
    t.tipo === 'inst' ? el('label', { class: 'lin' }, el('span', { text: 'Instrumento' }), selec(Object.keys(SINTES), t.inst, (v) => { antes(); t.inst = v; estructura(); })) : null,
    t.tipo === 'audio' ? el('label', { class: 'lin' }, el('span', { text: 'Entrada' }), selec([{ v: 'st', t: 'Estéreo' }, { v: 'l', t: 'Mono: izquierda (1)' }, { v: 'r', t: 'Mono: derecha (2)' }], t.entrada, (v) => { t.entrada = v; conectarMonitores(); })) : null));
  c.append(sec('Inserciones', ranurasInsert(t)));
  c.append(sec('Ecualizadores', el('div', { class: 'lin' }, el('button', { class: 'pot' + (t.eq.on ? ' on' : ''), text: '⏻', onclick: () => { antes(); t.eq.on = !t.eq.on; A.motor.ponerEq(t); pintarInspector(); } }), el('button', { class: 'ancho', text: 'Editar EQ…', onclick: () => abrirCanal(t) })), miniEq(t)));
  c.append(sec('Envíos', ranurasEnvio(t)));
}
function miniEq(t) { const cv = el('canvas', { class: 'miniEq', width: 220, height: 56, onclick: () => abrirCanal(t) }); requestAnimationFrame(() => dibujarCurvaEq(cv, t, null)); return cv; }

// ---------- MixConsole ----------
const tirasUI = new Map();
function pintarMezclador() {
  const c = $('zMezcla'); c.innerHTML = ''; tirasUI.clear();
  for (const t of [...A.P.pistas, A.P.master]) {
    const med = el('canvas', { class: 'med', width: 14, height: 150 });
    const fader = desliz({ min: 0, max: 1, valor: dbAFader(t.vol), clase: 'fader', doble: dbAFader(0), cambio: (v) => cambiarVol(t, faderADb(v)), fin: () => soltar(t, 'vol') });
    const pan = desliz({ min: -1, max: 1, valor: t.pan, clase: 'pan', titulo: 'Panorama', doble: 0, cambio: (v) => cambiarPan(t, v), fin: () => soltar(t, 'pan') });
    const bot = (cls, txt, on, fn, tit) => el('button', { class: cls + (on ? ' on' : ''), text: txt, title: tit || '', onclick: fn });
    const ruta = t.id === 'master' ? el('div', { class: 'rutaM', text: 'Salida' }) : (() => { const s = el('select', { class: 'rutaM', title: 'Ruteo de salida', onchange: (e) => { antes(); t.out = e.target.value; estructura(); } }); for (const o of destinos(t)) s.append(el('option', { value: o.v, text: o.t })); s.value = t.out; return s; })();
    const tira = el('div', { class: 'tira' + (t.id === A.selPista ? ' sel' : '') + (t.id === 'master' ? ' master' : '') + ' t-' + t.tipo, onclick: (e) => { if (t.id !== 'master' && A.selPista !== t.id && !/INPUT|SELECT|BUTTON/.test(e.target.tagName)) { A.selPista = t.id; todo(); } } },
      ruta, el('div', { class: 'secM' }, ranurasInsert(t, true)), el('div', { class: 'secM' }, ranurasEnvio(t, true)),
      el('div', { class: 'panM' }, pan, el('span', { class: 'val', 'data-pan': t.id, text: fmtPan(t.pan) })),
      el('div', { class: 'botsM' }, bot('m', 'M', t.mute, () => { antes(); t.mute = !t.mute; A.motor.aplicarMute(); pintarCabeceras(); pintarMezclador(); }, 'Enmudecer'), t.id !== 'master' ? bot('s', 'S', t.solo, () => { antes(); t.solo = !t.solo; A.motor.aplicarMute(); pintarCabeceras(); pintarMezclador(); }, 'Solo') : null, bot('e', 'e', false, () => abrirCanal(t), 'Configuraciones de canal')),
      el('div', { class: 'faderM' }, fader, med), el('div', { class: 'val db', 'data-vol': t.id, text: fmtDb(t.vol) }),
      el('div', { class: 'nomM', style: `background:${t.color}`, title: t.nombre, text: t.nombre }));
    c.append(tira); tirasUI.set(t.id, { t, med, fader, pan, pico: 0 });
  }
}
function dibujarMedidor(cv, l, r, horizontal) {
  const g = cv.getContext('2d'), w = cv.width, h = cv.height; g.fillStyle = '#0b0b0f'; g.fillRect(0, 0, w, h);
  const f = (v) => clamp(dbAFader(ganADb(v)) / dbAFader(6), 0, 1), col = (v) => (v > 1 ? '#ef4444' : v > 0.7 ? '#eab308' : '#22c55e');
  [l, r].forEach((v, i) => { g.fillStyle = col(v); if (horizontal) g.fillRect(0, i * (h / 2) + 1, f(v) * w, h / 2 - 2); else g.fillRect(i * (w / 2) + 1, h - f(v) * h, w / 2 - 2, f(v) * h); });
}
function pintarMedidores() {
  if (!A.motor) return;
  for (const [id, u] of tirasUI) {
    const [l, r] = A.motor.nivel(id); u.l = Math.max(l, (u.l || 0) * 0.86); u.r = Math.max(r, (u.r || 0) * 0.86); if (!A.aparte.mezcla && ($('inferior').classList.contains('oculta') || A.zonaInf !== 'mezcla')) continue;
    dibujarMedidor(u.med, u.l, u.r);
    if (A.motor.sonando && u.fader.ownerDocument.activeElement !== u.fader) { const a = u.t.auto.vol; if (a?.leer && a.puntos.length && !tocando.has(id + '|vol')) u.fader.value = dbAFader(valorActual(u.t, 'vol')); }
  }
  const m = A.motor.nivel('master'); pintarMedidores.l = Math.max(m[0], (pintarMedidores.l || 0) * 0.86); pintarMedidores.r = Math.max(m[1], (pintarMedidores.r || 0) * 0.86); dibujarMedidor($('medMaster'), pintarMedidores.l, pintarMedidores.r, true);
}
setInterval(() => { if (A.motor && !A.motor.sonando) pintarMedidores(); }, 60);

// ---------- paneles flotantes ----------
const paneles = {};
function cerrarPanel(k) { paneles[k]?.cerrar(); }
function panel(k, tit, cuerpo, alCerrar) {
  cerrarPanel(k);
  const p = el('div', { class: 'panel p-' + k }, el('header', {}, el('b', { text: tit }), el('button', { text: '✕', onclick: () => paneles[k].cerrar() })), cuerpo);
  const vw = docActivo().defaultView || window; vw.document.body.append(p); const prev = panel.pos?.[k]; p.style.left = (prev?.x ?? Math.max(20, (vw.innerWidth - p.offsetWidth) / 2)) + 'px'; p.style.top = (prev?.y ?? Math.max(50, (vw.innerHeight - p.offsetHeight) / 3)) + 'px';
  const cab = p.querySelector('header'); cab.onpointerdown = (e) => { if (e.target.tagName === 'BUTTON') return; const ox = e.clientX - p.offsetLeft, oy = e.clientY - p.offsetTop; cab.setPointerCapture(e.pointerId); cab.onpointermove = (m) => { p.style.left = clamp(m.clientX - ox, 0, vw.innerWidth - 80) + 'px'; p.style.top = clamp(m.clientY - oy, 0, vw.innerHeight - 40) + 'px'; }; cab.onpointerup = () => { cab.onpointermove = null; (panel.pos ||= {})[k] = { x: p.offsetLeft, y: p.offsetTop }; }; };
  paneles[k] = { el: p, cerrar: () => { p.remove(); delete paneles[k]; alCerrar?.(); } }; return p;
}

// Panel de un efecto de inserción
function abrirFx(t, i) {
  const ins = t.inserts[i]; if (!ins) return; const def = FX[ins.tipo], cuerpo = el('div', { class: 'fxCuerpo' });
  for (const [k, [min, max, , un]] of Object.entries(def.p)) {
    const log = un === 'Hz' || un === 's', aPos = (v) => (log ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min)), aVal = (x) => (log ? min * Math.pow(max / min, x) : min + x * (max - min));
    const fmt = (v) => (un === 'LP/HP/BP' ? ['Paso bajo', 'Paso alto', 'Paso banda'][Math.round(v)] : (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(2)) + ' ' + un), val = el('span', { class: 'val', text: fmt(ins.p[k]) });
    cuerpo.append(el('label', { class: 'lin' }, el('span', { text: k[0].toUpperCase() + k.slice(1) }), desliz({ min: 0, max: 1, paso: un === 'LP/HP/BP' ? 0.5 : 0.001, valor: aPos(ins.p[k]), cambio: (x) => { ins.p[k] = aVal(x); val.textContent = fmt(ins.p[k]); A.motor.ponerFx(t, i); } }), val));
  }
  panel('fx', `${def.nombre} — ${t.nombre}`, cuerpo);
}

// ---------- configuraciones de canal: EQ con analizador, inserts y envíos ----------
const F_MIN = 20, F_MAX = 20000, G_MAX = 24;
function respuestaEq(t, frecs) {
  const s = A.motor.tiras.get(t.id), total = new Float32Array(frecs.length); if (!s) return total; const mag = new Float32Array(frecs.length), fase = new Float32Array(frecs.length);
  for (const f of s.eq) { f.getFrequencyResponse(frecs, mag, fase); for (let i = 0; i < mag.length; i++) total[i] += 20 * Math.log10(mag[i] || 1e-6); }
  return total;
}
function dibujarCurvaEq(cv, t, espectro, sel) {
  const dpr = devicePixelRatio || 1, w = cv.clientWidth || cv.width, h = cv.clientHeight || cv.height; if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = '#0b0b0f'; g.fillRect(0, 0, w, h);
  const xF = (f) => Math.log(f / F_MIN) / Math.log(F_MAX / F_MIN) * w, yG = (db) => h / 2 - db / G_MAX * (h / 2 - 6), grande = h > 120;
  g.strokeStyle = '#1e1e27'; g.fillStyle = '#55556a'; g.font = '10px system-ui'; g.textBaseline = 'bottom';
  for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) { const x = Math.round(xF(f)) + 0.5; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); if (grande) g.fillText(f >= 1000 ? f / 1000 + 'k' : f, x + 3, h - 2); }
  for (const db of [-18, -12, -6, 0, 6, 12, 18]) { const y = Math.round(yG(db)) + 0.5; g.strokeStyle = db === 0 ? '#34343f' : '#1e1e27'; g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); if (grande && db) g.fillText((db > 0 ? '+' : '') + db, 3, y - 1); }
  if (espectro) { const n = espectro.d.length, sr = A.ctx.sampleRate; g.fillStyle = t.color + '33'; g.beginPath(); g.moveTo(0, h); for (let x = 0; x <= w; x += 2) { const f = F_MIN * Math.pow(F_MAX / F_MIN, x / w), i = clamp(Math.round(f / (sr / 2) * n), 0, n - 1); g.lineTo(x, h - clamp((espectro.d[i] + 100) / 90, 0, 1) * h); } g.lineTo(w, h); g.fill(); }
  const N = Math.max(60, Math.floor(w / 2)), frecs = new Float32Array(N); for (let i = 0; i < N; i++) frecs[i] = F_MIN * Math.pow(F_MAX / F_MIN, i / (N - 1));
  const r = respuestaEq(t, frecs); g.strokeStyle = t.eq.on ? '#fff' : '#666'; g.lineWidth = 1.6; g.beginPath(); for (let i = 0; i < N; i++) { const x = i / (N - 1) * w, y = yG(clamp(r[i], -G_MAX * 1.2, G_MAX * 1.2)); if (i) g.lineTo(x, y); else g.moveTo(x, y); } g.stroke();
  g.lineTo(w, yG(0)); g.lineTo(0, yG(0)); g.fillStyle = 'rgba(255,255,255,.05)'; g.fill(); g.lineWidth = 1;
  if (grande) t.eq.bandas.forEach((b, i) => { const x = xF(b.f), y = yG(b.tipo === 'highpass' || b.tipo === 'lowpass' ? 0 : b.g); g.globalAlpha = b.on && t.eq.on ? 1 : 0.35; g.fillStyle = COLORES[i % COLORES.length]; g.beginPath(); g.arc(x, y, sel === i ? 9 : 7, 0, 7); g.fill(); g.fillStyle = '#0b0b0f'; g.font = 'bold 10px system-ui'; g.textBaseline = 'middle'; g.textAlign = 'center'; g.fillText(['LC', '1', '2', '3', '4', 'HC'][i] || i, x, y + 0.5); g.textAlign = 'left'; g.globalAlpha = 1; });
}
function abrirCanal(t) {
  const cv = el('canvas', { class: 'eqLienzo' }), filaBandas = el('div', { class: 'eqBandas' }); let sel = 2, an = null, raf = 0, datos = null;
  const s = A.motor.tiras.get(t.id);
  const TIPOS = [['highpass', 'Paso alto'], ['lowshelf', 'Estante graves'], ['peaking', 'Paramétrico'], ['highshelf', 'Estante agudos'], ['lowpass', 'Paso bajo'], ['notch', 'Rechazo']];
  const pintarBandas = () => {
    filaBandas.innerHTML = '';
    t.eq.bandas.forEach((b, i) => {
      const num = (k, min, max, paso, tit) => { const inp = el('input', { type: 'number', min, max, step: paso, title: tit, value: k === 'f' ? Math.round(b.f) : b[k].toFixed(1) }); inp.onchange = () => { antes(); b[k] = clamp(parseFloat(inp.value) || 0, min, max); A.motor.ponerEq(t); pintarBandas(); }; return inp; };
      const tipo = el('select', { onchange: (e) => { antes(); b.tipo = e.target.value; A.motor.ponerEq(t); pintarBandas(); } }); TIPOS.forEach(([v, n]) => tipo.append(el('option', { value: v, text: n }))); tipo.value = b.tipo;
      filaBandas.append(el('div', { class: 'banda' + (i === sel ? ' sel' : '') + (b.on ? '' : ' off'), onpointerdown: () => { sel = i; } },
        el('button', { class: 'pot' + (b.on ? ' on' : ''), style: `color:${COLORES[i % COLORES.length]}`, text: ['LC', '1', '2', '3', '4', 'HC'][i], title: 'Activar / desactivar la banda', onclick: () => { antes(); b.on = !b.on; A.motor.ponerEq(t); pintarBandas(); } }),
        tipo, el('label', {}, 'Hz', num('f', 20, 20000, 1, 'Frecuencia')), el('label', {}, 'dB', num('g', -24, 24, 0.1, 'Ganancia')), el('label', {}, 'Q', num('q', 0.1, 18, 0.1, 'Anchura'))));
    });
  };
  const posEq = (e) => { const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; return { x, y, f: F_MIN * Math.pow(F_MAX / F_MIN, clamp(x / r.width, 0, 1)), g: clamp((r.height / 2 - y) / (r.height / 2 - 6) * G_MAX, -G_MAX, G_MAX), r }; };
  const bandaEn = (p) => { let m = -1, md = 16; t.eq.bandas.forEach((b, i) => { const x = Math.log(b.f / F_MIN) / Math.log(F_MAX / F_MIN) * p.r.width, y = p.r.height / 2 - (b.tipo === 'highpass' || b.tipo === 'lowpass' ? 0 : b.g) / G_MAX * (p.r.height / 2 - 6), d = Math.hypot(x - p.x, y - p.y); if (d < md) { md = d; m = i; } }); return m; };
  cv.onpointerdown = (e) => { const p = posEq(e), i = bandaEn(p); if (i < 0) return; sel = i; antes(); const b = t.eq.bandas[i]; if (!b.on) b.on = true; if (!t.eq.on) t.eq.on = true; cv.setPointerCapture(e.pointerId);
    cv.onpointermove = (m) => { const q = posEq(m); b.f = clamp(q.f, 20, 20000); if (b.tipo !== 'highpass' && b.tipo !== 'lowpass') b.g = Math.abs(q.g) < 0.4 ? 0 : q.g; A.motor.ponerEq(t); };
    cv.onpointerup = () => { cv.onpointermove = null; pintarBandas(); pintarInspector(); }; };
  cv.ondblclick = (e) => { const i = bandaEn(posEq(e)); if (i < 0) return; antes(); t.eq.bandas[i].on = !t.eq.bandas[i].on; A.motor.ponerEq(t); pintarBandas(); };
  cv.onwheel = (e) => { e.preventDefault(); const i = bandaEn(posEq(e)); const b = t.eq.bandas[i < 0 ? sel : i]; b.q = clamp(b.q * Math.exp(-e.deltaY * 0.002), 0.1, 18); A.motor.ponerEq(t); pintarBandas(); };
  const eqOn = el('button', { class: 'pot' + (t.eq.on ? ' on' : ''), text: '⏻ EQ', onclick: () => { antes(); t.eq.on = !t.eq.on; A.motor.ponerEq(t); eqOn.classList.toggle('on', t.eq.on); pintarInspector(); } });
  const cuerpo = el('div', { class: 'canal' },
    el('div', { class: 'colC' }, el('h4', { text: 'Inserciones' }), ranurasInsert(t), el('h4', { text: 'Envíos' }), ranurasEnvio(t)),
    el('div', { class: 'colEq' }, el('div', { class: 'lin' }, eqOn, el('span', { class: 'nota', text: 'Arrastra los puntos · rueda: anchura (Q) · doble clic: activar o desactivar' }), el('button', { text: 'Restablecer', onclick: () => { antes(); t.eq = eqDefecto(); A.motor.ponerEq(t); pintarBandas(); pintarInspector(); } })), cv, filaBandas),
    el('div', { class: 'colF' }, el('h4', { text: t.nombre }), el('div', { class: 'faderM' }, desliz({ min: 0, max: 1, valor: dbAFader(t.vol), clase: 'fader', doble: dbAFader(0), cambio: (v) => cambiarVol(t, faderADb(v)), fin: () => soltar(t, 'vol') })), el('div', { class: 'val db', 'data-vol': t.id, text: fmtDb(t.vol) })));
  panel('canal', `Configuraciones de canal — ${t.nombre}`, cuerpo, () => { cancelAnimationFrame(raf); if (an) try { s.post.disconnect(an); } catch {} });
  if (s) { an = A.ctx.createAnalyser(); an.fftSize = 4096; an.smoothingTimeConstant = 0.8; s.post.connect(an); datos = new Float32Array(an.frequencyBinCount); }
  pintarBandas();
  const bucleEq = () => { if (!paneles.canal || !cv.isConnected) return; if (an) an.getFloatFrequencyData(datos); dibujarCurvaEq(cv, t, an ? { d: datos } : null, sel); raf = requestAnimationFrame(bucleEq); }; bucleEq();
}

// ---------- transporte ----------
const fmtPos = (b) => { const c = compas(), comp = Math.floor(b / c + 1e-9), r = b - comp * c; return `${comp + 1}. ${Math.floor(r + 1e-9) + 1}. ${Math.floor((r % 1) * 4 + 1e-9) + 1}`; };
const fmtTiempo = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, '0')}`;
const leerPos = (txt) => { const p = txt.trim().split(/[.\s:]+/).map(Number); if (!(p[0] >= 1)) return null; return (p[0] - 1) * compas() + ((p[1] || 1) - 1) + ((p[2] || 1) - 1) / 4; };
function pintarTransporte(soloPos) {
  $('posCompas').textContent = fmtPos(A.cursor); $('posTiempo').textContent = fmtTiempo(seg(A.cursor)); if (soloPos) return;
  $('bPlay').classList.toggle('on', A.motor.sonando && !A.grab); $('bRec').classList.toggle('on', !!A.grab); $('bCiclo').classList.toggle('on', A.loc.ciclo); $('bClic').classList.toggle('on', !!A.P.metronomo);
  if (document.activeElement !== $('tempo')) $('tempo').value = A.P.bpm; $('bCompas').textContent = `${A.P.compas[0]}/${A.P.compas[1]}`;
  if (document.activeElement !== $('locL')) $('locL').value = fmtPos(A.loc.l); if (document.activeElement !== $('locR')) $('locR').value = fmtPos(A.loc.r);
}
$('bPlay').onclick = () => { if (!A.motor.sonando) play(); }; $('bStop').onclick = () => stop(); $('bRec').onclick = () => grabar(); $('bInicio').onclick = () => irA(0);
$('bCiclo').onclick = () => comando('ciclo'); $('bClic').onclick = () => comando('metronomo'); $('bCompas').onclick = () => dialogoTempo();
$('tempo').onchange = (e) => { const v = parseFloat(e.target.value); if (v >= 20 && v <= 400) { antes(); A.P.bpm = v; estructura(); } e.target.blur(); };
$('locL').onchange = (e) => { const v = leerPos(e.target.value); if (v != null) A.loc.l = v; e.target.blur(); pintarTransporte(); pintar(); };
$('locR').onchange = (e) => { const v = leerPos(e.target.value); if (v != null) A.loc.r = v; e.target.blur(); pintarTransporte(); pintar(); };

// ---------- zona inferior ----------
const ZONAS = { mezcla: ['zMezcla', 'MixConsole'], editor: ['zEditor', 'Editor'] };
A.aparte = {};
// cual: 'mezcla' | 'editor' | null (mostrar u ocultar) | undefined (solo refrescar)
function zonaInferior(cual, abrir) {
  if (cual && A.aparte[cual]) { A.aparte[cual].focus(); cual = undefined; }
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
function separar(z) {
  if (A.aparte[z]) return A.aparte[z].focus();
  const [id, tit] = ZONAS[z], nodo = $(id), w = window.open('', 'studio-' + z, z === 'mezcla' ? 'width=1200,height=520' : 'width=1300,height=620');
  if (!w) return aviso('No se pudo abrir la ventana.');
  const d = w.document; d.title = tit + ' — Studio'; d.documentElement.lang = 'es';
  d.head.append(Object.assign(d.createElement('link'), { rel: 'stylesheet', href: new URL('estilo.css', location.href).href }));
  nodo.hidden = false; d.body.append(nodo); DOCS.push(d); A.aparte[z] = w;
  d.addEventListener('keydown', teclaGlobal); d.addEventListener('pointerdown', () => A.ctx?.resume());
  w.addEventListener('resize', () => { pintar(); A.editor?.dibujar(); });
  let reloj = 0;
  const volver = () => {
    if (A.aparte[z] !== w) return; clearInterval(reloj); delete A.aparte[z];
    for (const k in paneles) if (paneles[k].el.ownerDocument === d) paneles[k].cerrar();
    d.querySelectorAll('.menu,.velo').forEach((m) => m.remove()); DOCS.splice(DOCS.indexOf(d), 1);
    $('inferior').append(nodo); if (!A.cerrando) recordarAparte(z, false); A.zonaInf = z; $('inferior').classList.remove('oculta'); zonaInferior();
  };
  reloj = setInterval(() => { if (w.closed) volver(); }, 250);
  recordarAparte(z, true); zonaInferior(); if (z === 'editor') A.focoEditor = true;
}
function recordarAparte(z, si) { const a = { ...(A.aj?.aparte || {}), [z]: si }; A.aj = { ...A.aj, aparte: a }; window.est.ajustes({ aparte: a }); }
document.querySelectorAll('#pestanas [data-z]').forEach((b) => { b.onclick = () => zonaInferior(b.dataset.z); });
$('bCerrarInf').onclick = () => zonaInferior(null);
$('bSeparar').onclick = () => separar(A.zonaInf);
$('tirador').onpointerdown = (e) => { const z = $('inferior'), y0 = e.clientY, h0 = z.offsetHeight; $('tirador').setPointerCapture(e.pointerId); $('tirador').onpointermove = (m) => { z.style.height = clamp(h0 + (y0 - m.clientY), 140, innerHeight - 220) + 'px'; pintar(); A.editor?.dibujar(); }; $('tirador').onpointerup = () => { $('tirador').onpointermove = null; }; };

// ---------- editores ----------
function cerrarEditor() { A.editor?.cerrar?.(); A.editor = null; $('zEditor').innerHTML = '<div class="vacio">Haz doble clic en un evento para editarlo: MIDI en el editor de teclas, audio en el editor de muestras (AudioWarp, VariAudio y hitpoints).</div>'; $('tituloEditor').textContent = ''; }
function abrirEditor(c, modo) {
  const t = pistaDeClip(c.id); if (!t) return; A.editor?.cerrar?.(); $('zEditor').innerHTML = '';
  A.editor = t.tipo === 'inst' ? crearEditorTeclas($('zEditor'), t, c) : crearEditorAudio($('zEditor'), t, c, modo);
  $('tituloEditor').textContent = `${t.tipo === 'inst' ? 'Editor de teclas' : 'Editor de muestras'} — ${c.nombre || t.nombre}`; zonaInferior('editor');
}
function abrirEditorDeSeleccion(tipo) { const c = [...A.selClips].map(clip).find((x) => x && pistaDeClip(x.id).tipo === tipo); if (c) abrirEditor(c); else aviso(tipo === 'inst' ? 'Selecciona antes una parte MIDI.' : 'Selecciona antes un evento de audio.'); }
function conEditorAudio(fn) {
  let c = A.editor && pistaDeClip(A.editor.clip.id)?.tipo === 'audio' ? A.editor.clip : null; const s = [...A.selClips].map(clip).find((x) => x && pistaDeClip(x.id).tipo === 'audio');
  if (s && s !== c) { abrirEditor(s); c = s; } if (!c) return aviso('Selecciona antes un evento de audio.'); if (A.zonaInf !== 'editor' || $('inferior').classList.contains('oculta')) zonaInferior('editor'); fn(A.editor);
}
