// Editor de teclas (piano roll) para las partes MIDI.
const Q_PASOS = new Map();   // cuántas veces se ha cuantizado ya cada nota
function crearEditorTeclas(cont, t, c) {
  const TEC = 48, REG = 18, VEL = 56;
  const ed = { clip: c, sel: new Set(), zoom: 60, sx: 0, alto: 13, sy: 0, cuant: 0.25, herr: 'sel', arr: null };
  const cv = el('canvas', { class: 'edLienzo' }), g = cv.getContext('2d');
  const selCuant = el('select', { title: 'Cuantización y rejilla', onchange: (e) => { ed.cuant = +e.target.value; e.target.blur(); ed.dibujar(); } }); for (const [v, n] of [[1, '1/4'], [0.5, '1/8'], [0.25, '1/16'], [0.125, '1/32'], [1 / 3, '1/8 T'], [1 / 6, '1/16 T']]) selCuant.append(el('option', { value: v, text: n })); selCuant.value = 0.25;
  const bh = {}; const herr = el('div', { class: 'grupo' }); for (const [id, ic, tit] of [['sel', '➤', 'Seleccionar'], ['dib', '✎', 'Dibujar'], ['bor', '⌫', 'Borrar']]) herr.append(bh[id] = el('button', { text: ic, title: tit, class: id === 'sel' ? 'on' : '', onclick: () => { ed.herr = id; for (const k in bh) bh[k].classList.toggle('on', k === id); } }));
  cont.append(el('div', { class: 'edBarra' }, herr, el('label', {}, 'Rejilla ', selCuant), el('button', { text: 'Cuantizar (Q)', title: 'Cada pulsación acerca las notas un 25 % a la rejilla. Con cuatro quedan exactas.', onclick: () => ed.cuantizar() }), el('button', { text: 'Transponer…', onclick: () => ed.transponer() }), el('button', { text: 'Legato', title: 'Alargar cada nota hasta la siguiente', onclick: () => ed.legato() }), botonSeguir(),
    el('span', { class: 'nota', text: 'Doble clic: crear nota · arrastra el borde: duración · abajo: velocidad · ↑↓ transponer' })), cv);
  const notas = () => c.notas, aj = (b) => Math.round(b / ed.cuant) * ed.cuant;
  // Vista inicial: centrada en las notas que haya
  if (c.notas.length) { const ns = c.notas.map((n) => n.n); ed.sy = clamp(Math.max(...ns) + 4, 24, 127); } else ed.sy = 84;
  const xDeB = (b) => TEC + (b - ed.sx) * ed.zoom, bDeX = (x) => (x - TEC) / ed.zoom + ed.sx, yDeN = (n) => REG + (ed.sy - n) * ed.alto, nDeY = (y) => ed.sy - Math.floor((y - REG) / ed.alto);
  const altoNotas = () => cv.clientHeight - VEL;
  ed.dibujar = () => {
    const w = cont.clientWidth, h = cont.clientHeight - cont.firstChild.offsetHeight, dpr = devicePixelRatio || 1; if (h < 40) return;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.height = h + 'px'; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = '#0f0f13'; g.fillRect(0, 0, w, h); const hn = h - VEL;
    g.save(); g.beginPath(); g.rect(TEC, REG, w - TEC, hn - REG); g.clip();
    for (let n = ed.sy; yDeN(n) < hn; n--) { const y = yDeN(n), negra = [1, 3, 6, 8, 10].includes(((n % 12) + 12) % 12); g.fillStyle = negra ? '#121218' : '#16161d'; g.fillRect(TEC, y, w, ed.alto - 1); if (n % 12 === 0) { g.fillStyle = '#26262f'; g.fillRect(TEC, y + ed.alto - 1, w, 1); } }
    // rejilla
    const cmp = compas(); for (let b = Math.floor(ed.sx / ed.cuant) * ed.cuant; xDeB(b) < w; b += ed.cuant) { if (ed.cuant * ed.zoom < 6 && Math.abs(b % 1) > 1e-6) continue; const abs = c.ini + b, x = Math.round(xDeB(b)) + 0.5, enComp = Math.abs(abs / cmp - Math.round(abs / cmp)) < 1e-6, enNegra = Math.abs(b - Math.round(b)) < 1e-6; g.strokeStyle = enComp ? '#3a3a46' : enNegra ? '#26262f' : '#1b1b22'; g.beginPath(); g.moveTo(x, REG); g.lineTo(x, hn); g.stroke(); }
    g.fillStyle = 'rgba(0,0,0,.35)'; if (xDeB(0) > TEC) g.fillRect(TEC, REG, xDeB(0) - TEC, hn); if (xDeB(c.len) < w) g.fillRect(xDeB(c.len), REG, w, hn);
    for (const n of notas()) { const x = xDeB(n.t), y = yDeN(n.n), ww = Math.max(3, n.d * ed.zoom - 1), s = ed.sel.has(n); g.globalAlpha = 0.45 + 0.55 * n.v / 127; g.fillStyle = s ? '#fff' : n.art ? '#fbbf24' : t.color; if (n.art) g.globalAlpha = 0.95; g.beginPath(); g.roundRect(x, y + 0.5, ww, ed.alto - 2, 2.5); g.fill(); g.globalAlpha = 1; if (s) { g.strokeStyle = t.color; g.stroke(); }
      // las teclas de articulación (las pone el asistente) van en ámbar, con su nombre al lado
      if (n.art) { g.fillStyle = '#fbbf24'; g.font = '10px system-ui'; g.textBaseline = 'middle'; g.fillText(n.art, x + ww + 4, y + ed.alto / 2); }
      else if (ed.alto > 11 && ww > 26) { g.fillStyle = '#0f0f13'; g.font = '9px system-ui'; g.textBaseline = 'middle'; g.fillText(nombreNota(n.n), x + 3, y + ed.alto / 2); } }
    if (ed.caja) { const k = ed.caja; g.strokeStyle = '#8b5cf6'; g.fillStyle = 'rgba(139,92,246,.12)'; g.fillRect(k.x0, k.y0, k.x1 - k.x0, k.y1 - k.y0); g.strokeRect(k.x0 + 0.5, k.y0 + 0.5, k.x1 - k.x0, k.y1 - k.y0); }
    g.restore();
    // teclado
    for (let n = ed.sy; yDeN(n) < hn; n--) { const y = yDeN(n), negra = [1, 3, 6, 8, 10].includes(((n % 12) + 12) % 12); if (y < REG) continue; g.fillStyle = negra ? '#1b1b22' : '#d4d4dc'; g.fillRect(0, y, negra ? TEC * 0.62 : TEC - 1, ed.alto - 1); if (n % 12 === 0) { g.fillStyle = '#44444f'; g.font = '9px system-ui'; g.textBaseline = 'middle'; g.fillText(nombreNota(n), TEC - 20, y + ed.alto / 2); } }
    // regla
    g.fillStyle = '#17171d'; g.fillRect(0, 0, w, REG); g.fillStyle = '#9a9aa8'; g.font = '10px system-ui'; g.textBaseline = 'middle';
    for (let k = Math.ceil((c.ini + ed.sx) / cmp - 1e-6); ; k++) { const x = xDeB(k * cmp - c.ini); if (x > w) break; if (x >= TEC) g.fillText(String(k + 1), x + 3, REG / 2); }
    // carril de velocidad
    g.fillStyle = '#13131a'; g.fillRect(0, hn, w, VEL); g.strokeStyle = '#26262f'; g.beginPath(); g.moveTo(0, hn + 0.5); g.lineTo(w, hn + 0.5); g.stroke(); g.fillStyle = '#6b6b7b'; g.font = '9px system-ui'; g.fillText('Velocidad', 4, hn + 10);
    for (const n of notas()) { const x = xDeB(n.t); if (x < TEC) continue; g.fillStyle = ed.sel.has(n) ? '#fff' : t.color; g.fillRect(x, h - 2 - n.v / 127 * (VEL - 8), 3, n.v / 127 * (VEL - 8)); }
    const xc = xDeB(A.cursor - c.ini); if (xc >= TEC && xc < w) { g.strokeStyle = '#fff'; g.beginPath(); g.moveTo(xc + 0.5, 0); g.lineTo(xc + 0.5, h); g.stroke(); }
  };
  const sonar = (n, v = 100) => { if (motorEsNativo()) { window.est.motorOrden({ cmd: 'midi', pista: t.id, on: true, n, v }); setTimeout(() => window.est.motorOrden({ cmd: 'midi', pista: t.id, on: false, n, v: 0 }), 250); return; } A.ctx.resume(); A.motor.tiras.get(t.id)?.sinte?.nota(n, v, A.ctx.currentTime, 0.25); };
  const pos = (e) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const notaEn = (x, y) => { if (y < REG || y > altoNotas() || x < TEC) return null; const n = nDeY(y), b = bDeX(x); for (let i = c.notas.length - 1; i >= 0; i--) { const q = c.notas[i]; if (q.n === n && b >= q.t && b <= q.t + Math.max(q.d, 3 / ed.zoom)) return q; } return null; };
  cv.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
  // Trae la línea de reproducción a la vista si está dentro de esta parte y se salió de la pantalla
  ed.seguir = () => { const b = A.cursor - c.ini; if (b < 0 || b > largoClip(t, c)) return false; const ancho = ((cv.clientWidth || cont.clientWidth || 800) - TEC) / ed.zoom; if (b >= ed.sx && b <= ed.sx + ancho * 0.95) return false; ed.sx = Math.max(-0.5, b - ancho * 0.1); return true; };
  ed.zoomTecla = (f) => { const w = cv.clientWidth || 800, xm = TEC + (w - TEC) / 2, b = bDeX(xm); ed.zoom = clamp(ed.zoom * f, 8, 600); ed.sx = Math.max(-0.5, b - (xm - TEC) / ed.zoom); ed.dibujar(); return true; };
  cv.addEventListener('pointerdown', (e) => {
    if (e.button === 1) { e.preventDefault(); A.focoEditor = true; A.foco = null; const p = pos(e); cv.setPointerCapture(e.pointerId); ed.arr = { tipo: 'mano', x0: p.x, y0: p.y, sx: ed.sx, sy: ed.sy }; cv.style.cursor = 'grabbing'; return; }
    if (e.button !== 0) return; A.focoEditor = true; A.foco = null; const { x, y } = pos(e); cv.setPointerCapture(e.pointerId);
    if (y < REG) { irA(c.ini + Math.max(0, aj(bDeX(x)))); return; }
    if (y > altoNotas()) { antes(); ed.arr = { tipo: 'vel' }; ponerVel(x, y); return; }
    if (x < TEC) { sonar(nDeY(y)); return; }
    const q = notaEn(x, y), b = bDeX(x);
    if (ed.herr === 'bor') { if (q) { antes(); c.notas = c.notas.filter((n) => n !== q); ed.sel.delete(q); reiniciarSiSuena(); pintar(); } return; }
    if (q) {
      if (e.shiftKey) { if (ed.sel.has(q)) ed.sel.delete(q); else ed.sel.add(q); } else if (!ed.sel.has(q)) ed.sel = new Set([q]);
      const borde = xDeB(q.t + q.d) - x < 6 && q.d * ed.zoom > 10; ed.arr = { tipo: borde ? 'largo' : 'mover', b0: b, n0: nDeY(y), movido: false, orig: [...ed.sel].map((n) => ({ n, t: n.t, d: n.d, nn: n.n })), ref: q }; sonar(q.n, q.v); ed.dibujar(); return;
    }
    if (ed.herr === 'dib') { antes(); const n = { t: Math.max(0, Math.floor(b / ed.cuant) * ed.cuant), d: ed.cuant, n: nDeY(y), v: 100 }; c.notas.push(n); ed.sel = new Set([n]); ed.arr = { tipo: 'crear', n }; sonar(n.n); pintar(); return; }
    if (!e.shiftKey) ed.sel.clear(); ed.arr = { tipo: 'caja', x0: x, y0: y }; ed.dibujar();
  });
  const ponerVel = (x, y) => { const h = cv.clientHeight, v = clamp(Math.round((h - 2 - y) / (VEL - 8) * 127), 1, 127); for (const n of c.notas) { if (ed.sel.size && !ed.sel.has(n)) continue; if (Math.abs(xDeB(n.t) - x) < 6) n.v = v; } pintar(); };
  cv.addEventListener('pointermove', (e) => {
    const { x, y } = pos(e), d = ed.arr, b = bDeX(x);
    if (d?.tipo === 'mano') { ed.sx = Math.max(-0.5, d.sx - (x - d.x0) / ed.zoom); ed.sy = clamp(d.sy + Math.round((y - d.y0) / ed.alto), 12, 127); ed.dibujar(); return; }
    if (!d) { const q = notaEn(x, y); cv.style.cursor = q && xDeB(q.t + q.d) - x < 6 && q.d * ed.zoom > 10 ? 'ew-resize' : ed.herr === 'dib' ? 'crosshair' : 'default'; return; }
    if (d.tipo === 'vel') return ponerVel(x, y);
    if (d.tipo === 'crear') { d.n.d = Math.max(ed.cuant, aj(b) - d.n.t); pintar(); return; }
    if (d.tipo === 'caja') { ed.caja = { x0: Math.min(d.x0, x), y0: Math.min(d.y0, y), x1: Math.max(d.x0, x), y1: Math.max(d.y0, y) }; if (!e.shiftKey) ed.sel.clear(); for (const n of c.notas) { const nx = xDeB(n.t), ny = yDeN(n.n); if (nx < ed.caja.x1 && nx + n.d * ed.zoom > ed.caja.x0 && ny < ed.caja.y1 && ny + ed.alto > ed.caja.y0) ed.sel.add(n); } ed.dibujar(); return; }
    if (!d.movido) { if (Math.abs(b - d.b0) * ed.zoom < 3 && nDeY(y) === d.n0) return; d.movido = true; antes(); }
    if (d.tipo === 'mover') { const o0 = d.orig.find((o) => o.n === d.ref), dt = aj(o0.t + (b - d.b0)) - o0.t, dn = nDeY(y) - d.n0, min = Math.min(...d.orig.map((o) => o.t)); for (const o of d.orig) { o.n.t = o.t + Math.max(dt, -min); o.n.n = clamp(o.nn + dn, 0, 127); } if (d.ult !== d.ref.n) { d.ult = d.ref.n; sonar(d.ref.n, d.ref.v); } }
    else { const o0 = d.orig.find((o) => o.n === d.ref), dd = aj(o0.t + o0.d + (b - d.b0)) - (o0.t + o0.d); for (const o of d.orig) o.n.d = Math.max(ed.cuant / 2, o.d + dd); }
    pintar();
  });
  cv.addEventListener('pointerup', () => { const d = ed.arr; ed.arr = null; ed.caja = null; if (d?.tipo === 'mano') { cv.style.cursor = 'default'; return; } if (d && (d.movido || d.tipo === 'crear' || d.tipo === 'vel')) reiniciarSiSuena(); ed.dibujar(); });
  cv.addEventListener('dblclick', (e) => { const { x, y } = pos(e); if (y < REG || y > altoNotas() || x < TEC) return; const q = notaEn(x, y); antes(); if (q) { c.notas = c.notas.filter((n) => n !== q); ed.sel.delete(q); } else { const n = { t: Math.max(0, Math.floor(bDeX(x) / ed.cuant) * ed.cuant), d: ed.cuant, n: nDeY(y), v: 100 }; c.notas.push(n); ed.sel = new Set([n]); sonar(n.n); if (n.t + n.d > c.len) c.len = Math.ceil((n.t + n.d) / compas()) * compas(); } reiniciarSiSuena(); pintar(); });
  cv.addEventListener('wheel', (e) => { e.preventDefault(); const { x } = pos(e);
    if (e.ctrlKey || e.metaKey) { const b = bDeX(x); ed.zoom = clamp(ed.zoom * Math.exp(-e.deltaY * 0.0022), 8, 600); ed.sx = b - (x - TEC) / ed.zoom; }
    else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) ed.sx += (e.deltaX || e.deltaY) / ed.zoom; else ed.sy = clamp(ed.sy - Math.sign(e.deltaY) * 2, 12, 127);
    ed.sx = Math.max(-0.5, ed.sx); ed.dibujar(); }, { passive: false });
  const objetivo = () => (ed.sel.size ? [...ed.sel] : c.notas);
  ed.suprimir = () => { if (!A.focoEditor || !ed.sel.size) return false; antes(); c.notas = c.notas.filter((n) => !ed.sel.has(n)); ed.sel.clear(); reiniciarSiSuena(); pintar(); return true; };
  ed.todo = () => { if (!A.focoEditor) return false; ed.sel = new Set(c.notas); ed.dibujar(); return true; };
  // Cada Q acerca las notas un cuarto del camino a la rejilla; a la cuarta quedan justas. Cada nota recuerda por dónde va, también al deshacer o al tocar otras.
  ed.cuantizar = () => {
    const l = [...objetivo()].map((n) => ({ n, a: Math.max(0, aj(n.t)) })).filter(({ n, a }) => Math.abs(n.t - a) > 1e-6); if (!l.length) return aviso(c.notas.length ? 'Las notas ya están en la rejilla.' : 'No hay notas que cuantizar.', 1800);
    antes(); if (Q_PASOS.size > 40000) Q_PASOS.clear(); const clave = (n) => `${c.id}|${ed.cuant.toFixed(4)}|${n.n}|${n.t.toFixed(6)}`; let menos = 4;
    for (const { n, a } of l) { const paso = Q_PASOS.get(clave(n)) || 0; n.t = paso >= 3 ? a : n.t + (a - n.t) / (4 - paso); if (paso < 3) Q_PASOS.set(clave(n), paso + 1); menos = Math.min(menos, paso + 1); }
    reiniciarSiSuena(); pintar(); aviso(menos >= 4 ? 'Cuantizado al 100 %.' : `Cuantizado al ${menos * 25} %. Pulsa Q para acercar más.`, 1800);
  };
  ed.legato = () => { antes(); const o = [...objetivo()].sort((a, b) => a.t - b.t); o.forEach((n, i) => { const sig = o.slice(i + 1).find((m) => m.t > n.t + 1e-6); if (sig) n.d = sig.t - n.t; }); reiniciarSiSuena(); pintar(); };
  ed.transponer = async () => { const v = await dialogo('Transponer', [{ id: 's', etiqueta: 'Semitonos (12 = una octava)', tipo: 'num', valor: 12, paso: 1 }]); if (!v || !v.s) return; antes(); for (const n of objetivo()) n.n = clamp(n.n + Math.round(v.s), 0, 127); reiniciarSiSuena(); pintar(); };
  ed.tecla = (e) => { if (!ed.sel.size) return false; const d = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-ed.cuant, 0], ArrowRight: [ed.cuant, 0] }[e.key]; if (!d) return false; antes(); for (const n of ed.sel) { n.t = Math.max(0, n.t + d[0]); n.n = clamp(n.n + d[1] * (e.shiftKey ? 12 : 1), 0, 127); } if (d[1]) sonar([...ed.sel][0].n); reiniciarSiSuena(); pintar(); return true; };
  const ro = new ResizeObserver(() => ed.dibujar()); ro.observe(cont); ed.cerrar = () => ro.disconnect();
  requestAnimationFrame(ed.dibujar); return ed;
}
