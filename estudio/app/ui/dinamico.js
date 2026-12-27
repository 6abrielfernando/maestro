// EQ dinámico: cuatro bandas que bajan solo su zona cuando se pasa. Pensado para voces (sibilancia, dureza, graves embarrados).
// El sonido lo hacen «DinEq» (motor nativo, Internos.h) y dineq-worklet.js (motor interno). Aquí está la ventana.
const DQ_MOTOR = '0.10.0', DQ_COL = ['#fb923c', '#60a5fa', '#f472b6', '#34d399'], DQ_TIPOS = ['Campana', 'Estante de agudos', 'Estante de graves'];
const dqMotorVale = () => !motorEsNativo() || !verMenor(A.motorVersion, DQ_MOTOR);
// Cada preajuste dice qué bandas enciende y con qué valores; las demás quedan apagadas
const DQ_PRE = {
  'Sibilancia suave': { 3: { f: 7000, q: 1.2, umbral: -7, int: 0.6, rango: 6, ataque: 0.001, relajacion: 0.06, rel: 1, tipo: 0 } },
  'Sibilancia fuerte': { 3: { f: 7000, q: 1, umbral: -11, int: 1, rango: 12, ataque: 0.0008, relajacion: 0.07, rel: 1, tipo: 0 } },
  'Sibilancia muy aguda': { 3: { f: 9500, q: 1.2, umbral: -9, int: 0.8, rango: 9, ataque: 0.0008, relajacion: 0.05, rel: 1, tipo: 0 } },
  'Dureza en los medios agudos': { 2: { f: 3200, q: 1.6, umbral: -6, int: 0.6, rango: 5, ataque: 0.004, relajacion: 0.12, rel: 1, tipo: 0 } },
  'Graves embarrados': { 1: { f: 280, q: 1.2, umbral: -4, int: 0.6, rango: 5, ataque: 0.015, relajacion: 0.18, rel: 1, tipo: 0 } },
  'Voz completa': { 1: { f: 280, q: 1.2, umbral: -4, int: 0.5, rango: 4, ataque: 0.015, relajacion: 0.18, rel: 1, tipo: 0 }, 2: { f: 3200, q: 1.6, umbral: -6, int: 0.5, rango: 4, ataque: 0.004, relajacion: 0.12, rel: 1, tipo: 0 }, 3: { f: 7000, q: 1.2, umbral: -8, int: 0.7, rango: 7, ataque: 0.001, relajacion: 0.06, rel: 1, tipo: 0 } },
};
const dqAplicarPre = (p, nombre) => { const d = fxDefecto('dineq').p, u = DQ_PRE[nombre]; Object.assign(p, d); for (let k = 1; k <= 4; k++) { p['on' + k] = u[k] ? 1 : 0; for (const [c, v] of Object.entries(u[k] || {})) p[c + k] = v; } };

function abrirDinEq(t, i) {
  const ins = t.inserts[i], p = ins.p, W = 640, H = 250, CAE = 24; let k = [3, 1, 2, 4].find((n) => p['on' + n] >= 0.5) || 3, raf = 0, esp = null; const vis = [1, 2, 3, 4].map(() => ({ red: 0, niv: -100 }));
  for (const [c, d] of Object.entries(FX.dineq.p)) if (!Number.isFinite(p[c])) p[c] = d[2];
  const V = (c, n = k) => p[c + n], nombre = `${t.id}/${i}`;
  const cv = el('canvas', { class: 'dqLienzo' }), med = el('canvas', { class: 'dqMed', title: 'Nivel de la banda. Arrastra la línea blanca: umbral' }), tabs = el('div', { class: 'dqTabs' }), fila = el('div', { class: 'dqFila' }), ops = el('div', { class: 'dqOps' }), nota = el('div', { class: 'nota dqNota' }); let perillas = {};
  const mandar = () => { A.motor.ponerFx(t, i); marcarSucio(); };
  const cambiar = (c, v, n = k) => { const [a, b] = FX.dineq.p[c + n]; p[c + n] = clamp(v, a, b); mandar(); if (n === k) perillas[c]?.poner(p[c + n]); };
  const fHz = (v) => (v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 1 : 2) + ' kHz' : Math.round(v) + ' Hz'), fS = (v) => (v < 0.1 ? (v * 1000).toFixed(v < 0.01 ? 1 : 0) + ' ms' : v.toFixed(2) + ' s');
  const xF = (f, w) => Math.log(f / F_MIN) / Math.log(F_MAX / F_MIN) * w, fX = (x, w) => F_MIN * Math.pow(F_MAX / F_MIN, clamp(x / w, 0, 1)), yG = (db) => 24 - db / CAE * (H - 48), gY = (y) => clamp(-(y - 24) / (H - 48) * CAE, -CAE, 0);
  const curva = (n, g, fr) => respuestaEq({ eq: { on: true, bandas: [{ on: true, tipo: ['peaking', 'highshelf', 'lowshelf'][Math.round(V('tipo', n))], f: V('f', n), q: V('q', n), g }] } }, fr);
  const escuchar = (n) => { A.dqEscucha = n && A.dqEscucha?.b !== n - 1 ? { ins, b: n - 1 } : null; A.motor.ponerFx(t, i); pintarOps(); };
  const elegir = (n) => { if (n === k) return; k = n; if (A.dqEscucha?.ins === ins) { A.dqEscucha = { ins, b: k - 1 }; A.motor.ponerFx(t, i); } pintarTodo(); };
  const pintarTabs = () => { tabs.innerHTML = ''; for (let n = 1; n <= 4; n++) { const on = V('on', n) >= 0.5; tabs.append(el('div', { class: 'dqTab' + (n === k ? ' sel' : '') + (on ? '' : ' off'), style: `--c:${DQ_COL[n - 1]}`, onclick: () => elegir(n) }, el('button', { class: 'pot' + (on ? ' on' : ''), text: '⏻', title: 'Encender o apagar la banda', onclick: (e) => { e.stopPropagation(); antes(); cambiar('on', on ? 0 : 1, n); k = n; pintarTodo(); } }), el('b', { text: 'Banda ' + n }), el('span', { text: fHz(V('f', n)), 'data-dqf': n }), el('i', { 'data-dqr': n, text: '0.0 dB' }))); } };
  const pintarOps = () => {
    ops.innerHTML = ''; const sel = (l, val, fn, tit) => { const s = el('select', { title: tit, onchange: (e) => { antes(); fn(+e.target.value); e.target.blur(); } }); l.forEach((x, n) => s.append(el('option', { value: n, text: x }))); s.value = val; return s; };
    const oye = A.dqEscucha?.ins === ins && A.dqEscucha.b === k - 1;
    ops.append(el('label', {}, 'Forma', sel(DQ_TIPOS, Math.round(V('tipo')), (v) => { cambiar('tipo', v); pintarTodo(); }, 'Qué zona baja')),
      el('label', {}, 'Detecta', sel(['Nivel de la zona', 'Exceso frente al resto'], V('rel') >= 0.5 ? 1 : 0, (v) => { cambiar('rel', v); cambiar('umbral', v ? -9 : -30); pintarTodo(); }, 'Exceso: actúa cuando la zona sobresale de la voz, cante suave o fuerte. Nivel: actúa cuando la zona pasa de un volumen fijo.')),
      el('button', { class: 'dqOir' + (oye ? ' on' : ''), text: oye ? '🎧 Oyendo la zona' : '🎧 Oír solo la zona', title: 'Se oye únicamente lo que detecta la banda. Sirve para encontrar la frecuencia. Se apaga al cerrar o exportar.', onclick: () => escuchar(k) }));
  };
  const pintarFila = () => {
    fila.innerHTML = ''; perillas = {}; const P = (c, etiqueta, fmt, log) => { const [min, max, def] = FX.dineq.p[c + k]; fila.append((perillas[c] = perilla({ etiqueta, min, max, def, log, valor: V(c), fmt, cambio: (v) => { p[c + k] = v; if (c !== 'on' && V('on') < 0.5) { p['on' + k] = 1; pintarTabs(); } mandar(); } }))); };
    P('f', 'Frecuencia', fHz, true); if (V('tipo') < 0.5) P('q', 'Anchura (Q)', (v) => v.toFixed(2), true); P('umbral', 'Umbral', (v) => v.toFixed(1) + ' dB'); P('int', 'Intensidad', (v) => Math.round(v * 100) + ' %'); P('rango', 'Tope', (v) => '−' + v.toFixed(1) + ' dB'); P('ataque', 'Ataque', fS, true); P('relajacion', 'Relajación', fS, true);
  };
  const pintarTodo = () => { pintarTabs(); pintarOps(); pintarFila(); };
  const pre = el('select', { title: 'Punto de partida. Después ajusta a oído.', onchange: (e) => { const n = e.target.value; e.target.value = ''; e.target.blur(); if (!DQ_PRE[n]) return; antes(); dqAplicarPre(p, n); k = [3, 2, 1, 4].find((x) => p['on' + x] >= 0.5); mandar(); pintarTodo(); } }, el('option', { value: '', text: 'Preajustes…' }), ...Object.keys(DQ_PRE).map((n) => el('option', { value: n, text: n })));
  const lienzo = (c, w, h) => { const d = devicePixelRatio || 1; if (c.width !== Math.round(w * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); } const g = c.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.fillStyle = '#0b0b0f'; g.fillRect(0, 0, w, h); g.font = '10px system-ui'; return g; };
  const N = 214, fr = new Float32Array(N); for (let x = 0; x < N; x++) fr[x] = fX(x / (N - 1) * W, W);
  const trazo = (g, r, cerrar) => { g.beginPath(); for (let x = 0; x < N; x++) { const X = x / (N - 1) * W, Y = yG(Math.max(-CAE * 1.1, r[x])); x ? g.lineTo(X, Y) : g.moveTo(X, Y); } if (cerrar) { g.lineTo(W, yG(0)); g.lineTo(0, yG(0)); g.closePath(); } };
  const dibujar = () => {
    const g = lienzo(cv, W, H), act = V('on') >= 0.5, col = DQ_COL[k - 1];
    for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) { const x = Math.round(xF(f, W)) + 0.5; g.strokeStyle = '#1e1e27'; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); g.fillStyle = '#55556a'; g.fillText(f >= 1000 ? f / 1000 + 'k' : f, x + 3, H - 4); }
    for (const db of [0, -6, -12, -18, -24]) { const y = Math.round(yG(db)) + 0.5; g.strokeStyle = db ? '#1e1e27' : '#34343f'; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); g.fillStyle = '#55556a'; g.fillText(db, 4, y - 3); }
    // zona que escucha la banda elegida
    const tp = Math.round(V('tipo')), b2 = Math.asinh(1 / (2 * V('q'))) / Math.LN2, x0 = tp === 2 ? 0 : xF(tp === 1 ? V('f') : V('f') * 2 ** -b2, W), x1 = tp === 1 ? W : xF(tp === 2 ? V('f') : V('f') * 2 ** b2, W); g.fillStyle = col + (act ? '1c' : '0e'); g.fillRect(x0, 0, x1 - x0, H);
    if (esp) { g.fillStyle = 'rgba(160,160,185,.28)'; g.beginPath(); g.moveTo(0, H); for (let x = 0; x <= W; x += 3) g.lineTo(x, H - clamp((dbEspectro(esp, fX(x, W)) + 96) / 90, 0, 1) * H); g.lineTo(W, H); g.fill(); }
    const total = new Float32Array(N);
    for (let n = 1; n <= 4; n++) { if (V('on', n) < 0.5 && n !== k) continue; const c = DQ_COL[n - 1], on = V('on', n) >= 0.5;
      trazo(g, curva(n, -V('rango', n), fr)); g.strokeStyle = c + (on ? '99' : '44'); g.lineWidth = 1; g.setLineDash([4, 4]); g.stroke(); g.setLineDash([]);   // hasta dónde puede bajar
      if (on && vis[n - 1].red < -0.05) { const r = curva(n, vis[n - 1].red, fr); trazo(g, r, true); g.fillStyle = c + '55'; g.fill(); for (let x = 0; x < N; x++) total[x] += r[x]; } }
    trazo(g, total); g.strokeStyle = ins.on === false ? '#666' : '#fff'; g.lineWidth = 2; g.stroke(); g.lineWidth = 1;
    for (let n = 1; n <= 4; n++) { const x = xF(V('f', n), W), y = yG(-V('rango', n)); g.globalAlpha = V('on', n) >= 0.5 ? 1 : 0.35; g.fillStyle = DQ_COL[n - 1]; g.beginPath(); g.arc(x, y, n === k ? 10 : 7, 0, 7); g.fill(); g.fillStyle = '#0b0b0f'; g.font = 'bold 10px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(n, x, y + 0.5); g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.globalAlpha = 1; }
    // medidor de la banda elegida: nivel, umbral y reducción
    const MW = 92, m = lienzo(med, MW, H), MIN = V('rel') >= 0.5 ? -40 : -60, yN = (d) => 14 + (1 - clamp((d - MIN) / -MIN, 0, 1)) * (H - 30), z = vis[k - 1]; m.fillStyle = '#16161d'; m.fillRect(26, 14, 20, H - 30); m.fillRect(62, 14, 16, H - 30);
    m.fillStyle = '#55556a'; for (let d = 0; d >= MIN; d -= 10) m.fillText(d, 4, yN(d) + 3); if (z.niv > MIN) { m.fillStyle = z.niv > V('umbral') ? '#f59e0b' : '#22c55e'; m.fillRect(26, yN(z.niv), 20, H - 16 - yN(z.niv)); }
    m.strokeStyle = '#fff'; m.lineWidth = 2; m.beginPath(); m.moveTo(22, yN(V('umbral'))); m.lineTo(50, yN(V('umbral'))); m.stroke(); m.lineWidth = 1; m.fillStyle = col; m.fillRect(62, 14, 16, clamp(-z.red / CAE, 0, 1) * (H - 30)); m.fillStyle = '#8b8b99'; m.fillText('Nivel', 25, H - 4); m.fillText('Baja', 60, H - 4);
    for (let n = 1; n <= 4; n++) { const r = tabs.querySelector(`[data-dqr="${n}"]`), f = tabs.querySelector(`[data-dqf="${n}"]`); if (r) { r.textContent = (vis[n - 1].red < -0.05 ? '−' + (-vis[n - 1].red).toFixed(1) : '0.0') + ' dB'; r.classList.toggle('on', vis[n - 1].red < -0.5); } if (f) f.textContent = fHz(V('f', n)); }
  };
  const paso = () => {
    if (!cv.isConnected) return; raf = requestAnimationFrame(paso); { const v = t.id === 'master' ? A.P.master : pista(t.id), n = v?.inserts[i]; if (n !== ins) { if (n?.tipo === 'dineq') abrirFx(v, i); else cerrarPanel('fx'); return; } }   // deshacer cambia los datos: se vuelve a abrir
    const d = A.motor.datosFx?.(t, i); vis.forEach((z, n) => { const r = d ? d[3 + n * 2] || 0 : 0, v = d ? d[4 + n * 2] ?? -100 : -100; z.red = r < z.red ? r : z.red + (r - z.red) * 0.25; z.niv = v > z.niv ? v : Math.max(v, z.niv - 1.5); }); esp = leerEspectro(nombre, esp, t, i); dibujar();
    const falta = !dqMotorVale(); nota.classList.toggle('falta', falta); nota.textContent = falta ? `El motor nativo ${A.motorVersion} todavía no toca este efecto. Hace falta el ${DQ_MOTOR}: compílalo una vez.` : 'Arrastra los puntos: frecuencia y tope · rueda: anchura · Mayús + rueda: intensidad · Ctrl + rueda: frecuencia';
  };
  const pos = (e) => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width * W, y: (e.clientY - r.top) / r.height * H }; }, en = (q) => { let m = 0, md = 18; for (let n = 1; n <= 4; n++) { const d = Math.hypot(xF(V('f', n), W) - q.x, yG(-V('rango', n)) - q.y); if (d < md) { md = d; m = n; } } return m; };
  cv.onpointerdown = (e) => { const n = en(pos(e)); if (!n) return; elegir(n); antes(); if (V('on') < 0.5) { cambiar('on', 1); pintarTabs(); } cv.setPointerCapture(e.pointerId); cv.onpointermove = (m) => { const q = pos(m); cambiar('f', fX(q.x, W)); cambiar('rango', -gY(q.y)); }; cv.onpointerup = cv.onpointercancel = () => { cv.onpointermove = null; }; };
  cv.ondblclick = (e) => { const n = en(pos(e)); if (!n) return; antes(); cambiar('on', V('on', n) >= 0.5 ? 0 : 1, n); pintarTodo(); };
  cv.onwheel = (e) => { e.preventDefault(); const n = en(pos(e)); if (n) elegir(n); const d = pasoRueda(e); gestoRueda(cv); if (e.ctrlKey || e.metaKey) cambiar('f', V('f') * 1.05 ** d); else if (e.shiftKey) cambiar('int', V('int') + d * 0.05); else cambiar('q', V('q') * 1.1 ** d); };
  const umbralEn = (e) => { const r = med.getBoundingClientRect(), MIN = V('rel') >= 0.5 ? -40 : -60; cambiar('umbral', MIN * clamp(((e.clientY - r.top) / r.height * H - 14) / (H - 30), 0, 1)); };
  med.onpointerdown = (e) => { antes(); med.setPointerCapture(e.pointerId); umbralEn(e); med.onpointermove = umbralEn; med.onpointerup = med.onpointercancel = () => { med.onpointermove = null; }; };
  med.onwheel = (e) => { e.preventDefault(); gestoRueda(med); cambiar('umbral', V('umbral') + pasoRueda(e) * (e.shiftKey ? 0.1 : 0.5)); };
  const cuerpo = el('div', { class: 'dq' }, el('div', { class: 'dqSup' }, tabs, pre), el('div', { class: 'dqCent' }, cv, med), ops, fila, nota);
  panel('fx', `EQ dinámico — ${t.nombre}`, cuerpo, () => { cancelAnimationFrame(raf); if (A.dqEscucha?.ins === ins) { A.dqEscucha = null; A.motor?.ponerFx(t, i); } soltarEspectro(nombre); });
  pedirEspectro(nombre, t.id, i); pintarTodo(); paso();
}
