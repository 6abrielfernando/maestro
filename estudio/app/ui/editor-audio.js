// Editor de muestras: AudioWarp (marcadores de estirado), VariAudio (afinación por notas) y hitpoints.
function crearEditorAudio(cont, t, c, modoIni) {
  const REG = 18, ed = { clip: c, modo: null, zoom: 120, sx: 0, sel: new Set(), arr: null, ny: 72, alto: 14, sens: 0.5 };
  const cv = el('canvas', { class: 'edLienzo' }), g = cv.getContext('2d'), barra = el('div', { class: 'edBarra' }); cont.append(barra, cv);
  const src = () => A.bufs.get(c.archivo), pts = () => mapaWarp(c, src()?.duration || 0), durOut = () => bufDe(c)?.duration || 0;
  const xDeT = (s) => (s - ed.sx) * ed.zoom, tDeX = (x) => x / ed.zoom + ed.sx, yDeN = (n) => REG + (ed.ny - n) * ed.alto;
  const aplicar = async () => { await reprocesar(c); ed.dibujar(); pintar(); };

  function pintarBarra() {
    barra.innerHTML = ''; const pest = el('div', { class: 'grupo' });
    for (const [id, n] of [['warp', 'AudioWarp'], ['afin', 'VariAudio'], ['hit', 'Hitpoints']]) pest.append(el('button', { class: ed.modo === id ? 'on' : '', text: n, onclick: () => ed.modo_(id) }));
    barra.append(pest, botonSeguir());
    if (ed.modo === 'warp') {
      const bpm = el('input', { type: 'number', min: 30, max: 300, step: 0.1, value: c.bpmOrig || '', placeholder: 'BPM', class: 'corto', title: 'Tempo original del audio' });
      barra.append(el('span', { class: 'nota', text: 'Clic en la onda: crear marcador y arrastrarlo · doble clic: quitarlo' }), el('label', {}, 'Tempo original ', bpm),
        el('button', { text: 'Ajustar al tempo del proyecto', title: 'Estira todo el audio para que vaya al tempo del proyecto (modo musical)', onclick: () => { const o = parseFloat(bpm.value); if (!(o > 20)) return aviso('Escribe el tempo original del audio.'); antes(); c.bpmOrig = o; const d = src().duration; c.warp = [{ src: d, dst: d * o / A.P.bpm }]; aplicar(); } }),
        el('button', { text: 'Quitar estirado', onclick: () => ed.quitarWarp() }));
    } else if (ed.modo === 'afin') {
      const hay = !!c.afin, cq = el('input', { type: 'range', min: 0, max: 100, value: 0, title: 'Cuantizar tono: acerca las notas al semitono más cercano' }), re = el('input', { type: 'range', min: 0, max: 100, value: 0, title: 'Enderezar tono: reduce el vibrato y las desviaciones dentro de cada nota' });
      const obj = () => (ed.sel.size ? [...ed.sel] : c.afin.notas);
      cq.onpointerdown = re.onpointerdown = () => antes();
      cq.oninput = () => { for (const n of obj()) n.des = Math.round((Math.round(n.tono) - n.tono) * cq.value) / 100; ed.dibujar(); }; re.oninput = () => { for (const n of obj()) n.recto = re.value / 100; ed.dibujar(); };
      cq.onchange = re.onchange = () => aplicar();
      barra.append(el('button', { text: hay ? 'Volver a analizar' : 'Analizar afinación', onclick: () => ed.analizar() }));
      if (hay) barra.append(el('label', {}, 'Cuantizar tono ', cq), el('label', {}, 'Enderezar tono ', re), el('button', { text: 'Restablecer', onclick: () => { antes(); for (const n of obj()) { n.des = 0; n.recto = 0; } aplicar(); } }), el('span', { class: 'nota', text: 'Arrastra una nota: semitonos · con Mayús: afinación fina · ' + c.afin.notas.length + ' notas' }));
      else barra.append(el('span', { class: 'nota', text: 'Para voces e instrumentos de una sola nota a la vez.' }));
    } else {
      const s = el('input', { type: 'range', min: 0, max: 100, value: ed.sens * 100, title: 'Umbral: más a la derecha, más hitpoints' }); s.oninput = () => { ed.sens = s.value / 100; ed.calcularHits(); };
      barra.append(el('label', {}, 'Umbral ', s), el('span', { class: 'nota', text: `${(c.hits || []).length} hitpoints` }),
        el('button', { text: 'Dividir en hitpoints', title: 'Corta el evento en trozos (con edición en grupo, también sus gemelos)', onclick: () => ed.trocear() }),
        el('button', { text: 'Cuantizar a la rejilla', title: 'Estira el audio para que cada golpe caiga en la rejilla', onclick: () => ed.cuantizarAudio() }),
        el('button', { text: 'Crear marcadores de warp', onclick: () => ed.hitAWarp() }));
    }
  }
  ed.modo_ = (m) => { ed.modo = m; ed.sel.clear(); if (m === 'hit' && !c.hits) ed.calcularHits(); if (m === 'afin' && c.afin) encuadrarNotas(); pintarBarra(); ed.dibujar(); };
  const fijarModo = ed.modo_;
  function encuadrarNotas() { const ns = c.afin.notas.map((n) => n.tono + n.des); if (ns.length) { const h = cv.clientHeight || 200; ed.alto = clamp((h - REG) / (Math.max(...ns) - Math.min(...ns) + 8), 8, 22); ed.ny = Math.ceil(Math.max(...ns)) + 3; } }
  ed.calcularHits = () => { if (!src()) return; c.hits = detectarHitpoints(src(), ed.sens); marcarSucio(); pintarBarra(); ed.dibujar(); };
  ed.analizar = async () => { if (!src()) return; estado('Analizando afinación…'); const r = await analizarAfinacion(src(), (p) => estado(`Analizando afinación… ${Math.round(p * 100)} %`)); estado(''); if (!r.notas.length) return aviso('No encuentro notas claras: VariAudio funciona con voces e instrumentos monofónicos.'); antes(); c.afin = r; A.proc.delete(c.id); A.picos.delete('p:' + c.id); await reprocesar(c); encuadrarNotas(); pintarBarra(); ed.dibujar(); };
  ed.quitarWarp = () => { if (!c.warp?.length) return; antes(); c.warp = []; aplicar(); };
  ed.hitAWarp = () => { if (!c.hits?.length) ed.calcularHits(); antes(); const p = pts(); const ya = new Set((c.warp || []).map((m) => m.src.toFixed(3))); c.warp = [...(c.warp || []), ...c.hits.filter((h) => !ya.has(h.toFixed(3))).map((h) => ({ src: h, dst: srcADst(p, h) }))].sort((a, b) => a.src - b.src); fijarModo('warp'); aviso(`${c.hits.length} marcadores creados en los hitpoints.`, 3000); };
  ed.cuantizarAudio = () => {
    if (!c.hits?.length) ed.calcularHits(); if (!c.hits.length) return; antes(); const p = pts(), nuevos = []; let ult = -1;
    for (const h of c.hits) { const d = srcADst(p, h), b = c.ini + beat(d - c.off), obj = Math.round(b / A.rejilla.div) * A.rejilla.div, nd = d + seg(obj - b); if (nd > ult + 0.03 && nd > 0) { nuevos.push({ src: h, dst: nd }); ult = nd; } }
    c.warp = nuevos; aplicar(); aviso(`Audio cuantizado a la rejilla (${nuevos.length} golpes).`, 3000);
  };
  ed.trocear = () => {
    if (!c.hits?.length) ed.calcularHits(); const p = pts(), cortes = c.hits.map((h) => c.ini + beat(srcADst(p, h) - c.off)).filter((b) => b > c.ini + 0.02 && b < c.ini + beat(c.dur) - 0.02); if (!cortes.length) return aviso('No hay hitpoints dentro del evento.');
    antes(); let ids = conGrupo([c.id]);
    for (const b of cortes) { const nuevos = new Set(); for (const id of ids) { const tt = pistaDeClip(id), cc = clip(id); const d = dividirClip(tt, cc, b); nuevos.add(d ? d.id : id); } ids = nuevos; }
    reiniciarSiSuena(); pintar(); aviso(`Evento dividido en ${cortes.length + 1} trozos.`, 3000);
  };

  ed.dibujar = () => {
    const w = cont.clientWidth, h = cont.clientHeight - barra.offsetHeight, dpr = devicePixelRatio || 1; if (h < 40 || !w) return;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.height = h + 'px'; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = '#0f0f13'; g.fillRect(0, 0, w, h); const b = bufDe(c); if (!b) { g.fillStyle = '#f87171'; g.fillText('Falta el audio de este evento', 12, 40); return; }
    const total = b.duration, P = pts();
    if (ed.modo === 'afin' && c.afin) { for (let n = Math.ceil(ed.ny); yDeN(n) < h; n--) { const y = yDeN(n), negra = [1, 3, 6, 8, 10].includes(((n % 12) + 12) % 12); g.fillStyle = negra ? '#121218' : '#16161d'; g.fillRect(0, y, w, ed.alto - 1); if (ed.alto > 10) { g.fillStyle = '#44444f'; g.font = '9px system-ui'; g.textBaseline = 'middle'; g.fillText(nombreNota(n), 3, y + ed.alto / 2); } } }
    // rejilla de compases del proyecto (en el tiempo del evento)
    const cmp = compas(), div = ed.modo === 'afin' ? cmp : A.rejilla.div; for (let k = Math.ceil((c.ini + beat(ed.sx - c.off)) / div - 1e-6); ; k++) { const x = xDeT(c.off + seg(k * div - c.ini)); if (x > w) break; const enComp = Math.abs(k * div / cmp - Math.round(k * div / cmp)) < 1e-6; if (!enComp && seg(div) * ed.zoom < 7) continue; g.strokeStyle = enComp ? '#34343f' : '#1d1d25'; g.beginPath(); g.moveTo(Math.round(x) + 0.5, REG); g.lineTo(Math.round(x) + 0.5, h); g.stroke(); }
    g.globalAlpha = ed.modo === 'afin' && c.afin ? 0.18 : 1;
    // Mientras se arrastra un marcador de warp, la onda se dibuja desde el audio original pasado por el mapa de warp: se ve estirarse y encogerse en vivo.
    if (ed.arr?.m && src()) { let po = A.picos.get(c.archivo); if (!po) { po = calcularPicos(src()); A.picos.set(c.archivo, po); }
      const dd = po.datos, y0 = REG + 4, hh = h - REG - 8, mid = y0 + hh / 2, fin = P[P.length - 1].dst; g.fillStyle = t.color;
      for (let px = Math.max(0, Math.floor(xDeT(0))); px < w; px++) { const d0 = tDeX(px); if (d0 > fin) break; const i0 = Math.floor(dstASrc(P, d0) * po.porSeg), i1 = Math.max(i0 + 1, Math.floor(dstASrc(P, tDeX(px + 1)) * po.porSeg)); let m = 0; for (let i = Math.max(0, i0); i < i1 && i < dd.length; i++) if (dd[i] > m) m = dd[i]; const al = Math.max(0.5, Math.sqrt(m) * (hh / 2 - 1)); g.fillRect(px, mid - al, 1, al * 2); } }
    else dibujarOnda(g, picosDe(c), xDeT(0), REG + 4, total * ed.zoom, h - REG - 8, 0, total, t.color); g.globalAlpha = 1;
    g.fillStyle = 'rgba(0,0,0,.5)'; if (xDeT(c.off) > 0) g.fillRect(0, REG, xDeT(c.off), h); if (xDeT(c.off + c.dur) < w) g.fillRect(xDeT(c.off + c.dur), REG, w, h);
    if (c.hits && ed.modo !== 'afin') { g.strokeStyle = ed.modo === 'hit' ? '#22d3ee' : 'rgba(34,211,238,.3)'; g.fillStyle = '#22d3ee'; for (const s of c.hits) { const x = Math.round(xDeT(srcADst(P, s))) + 0.5; if (x < 0 || x > w) continue; g.beginPath(); g.moveTo(x, REG); g.lineTo(x, h); g.stroke(); if (ed.modo === 'hit') { g.beginPath(); g.moveTo(x - 4, REG); g.lineTo(x + 4, REG); g.lineTo(x, REG + 7); g.fill(); } } }
    if (ed.modo === 'warp') for (const m of c.warp || []) { const x = Math.round(xDeT(m.dst)) + 0.5; g.strokeStyle = '#fb923c'; g.lineWidth = ed.arr?.m === m ? 2.5 : 1.5; g.beginPath(); g.moveTo(x, REG); g.lineTo(x, h); g.stroke(); g.lineWidth = 1; g.fillStyle = '#fb923c'; g.beginPath(); g.moveTo(x - 6, REG); g.lineTo(x + 6, REG); g.lineTo(x, REG + 9); g.fill(); }
    if (ed.modo === 'afin' && c.afin) {
      const af = c.afin;
      // curva de tono (ya con la corrección aplicada) y notas
      g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 1; for (const n of af.notas) { g.beginPath(); let ini = true; for (let s = n.a; s <= n.b; s += af.paso) { const m = af.curva[Math.round(s / af.paso)]; if (!m) { ini = true; continue; } const x = xDeT(srcADst(P, s)), y = yDeN(m + (n.des || 0) + (n.recto || 0) * (n.tono - m)) + ed.alto / 2 + ed.alto; if (ini) g.moveTo(x, y - ed.alto); else g.lineTo(x, y - ed.alto); ini = false; } g.stroke(); }
      for (const n of af.notas) { const x = xDeT(srcADst(P, n.a)), ww = Math.max(4, (srcADst(P, n.b) - srcADst(P, n.a)) * ed.zoom), y = yDeN(n.tono + n.des), s = ed.sel.has(n); g.fillStyle = s ? 'rgba(255,255,255,.5)' : t.color + '88'; g.strokeStyle = s ? '#fff' : t.color; g.beginPath(); g.roundRect(x, y + 1, ww, ed.alto - 2, ed.alto / 2.4); g.fill(); g.stroke(); if (n.des && ww > 34) { g.fillStyle = '#fff'; g.font = '9px system-ui'; g.textBaseline = 'middle'; g.fillText((n.des > 0 ? '+' : '') + n.des.toFixed(2), x + 5, y + ed.alto / 2); } }
    }
    g.fillStyle = '#17171d'; g.fillRect(0, 0, w, REG); g.fillStyle = '#9a9aa8'; g.font = '10px system-ui'; g.textBaseline = 'middle';
    for (let k = Math.ceil((c.ini + beat(ed.sx - c.off)) / cmp - 1e-6); ; k++) { const x = xDeT(c.off + seg(k * cmp - c.ini)); if (x > w) break; g.fillText(String(k + 1), x + 3, REG / 2); }
    const xc = xDeT(c.off + seg(A.cursor - c.ini)); if (xc >= 0 && xc < w) { g.strokeStyle = '#fff'; g.beginPath(); g.moveTo(xc + 0.5, 0); g.lineTo(xc + 0.5, h); g.stroke(); }
  };
  const pos = (e) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const marcadorEn = (x) => (c.warp || []).find((m) => Math.abs(xDeT(m.dst) - x) < 6);
  const notaEn = (x, y) => c.afin?.notas.find((n) => { const P = pts(), x0 = xDeT(srcADst(P, n.a)), x1 = xDeT(srcADst(P, n.b)), yy = yDeN(n.tono + n.des); return x >= x0 && x <= Math.max(x1, x0 + 4) && y >= yy && y <= yy + ed.alto; });
  // Clic de la rueda: arrastrar la vista. Las teclas de zoom (G / H) actúan aquí cuando el editor está activo.
  cv.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
  ed.seguir = () => { const b = A.cursor - c.ini; if (b < 0 || b > largoClip(t, c)) return false; const s = c.off + seg(b), ancho = (cv.clientWidth || 800) / ed.zoom; if (s >= ed.sx && s <= ed.sx + ancho * 0.95) return false; ed.sx = clamp(s - ancho * 0.1, -0.2, Math.max(0, durOut() - 0.5)); return true; };
  ed.zoomTecla = (f) => { const w = cv.clientWidth || 800, s = tDeX(w / 2); ed.zoom = clamp(ed.zoom * f, 4, 4000); ed.sx = clamp(s - w / 2 / ed.zoom, -0.2, Math.max(0, durOut() - 0.5)); ed.dibujar(); return true; };
  cv.addEventListener('pointerdown', (e) => {
    if (e.button === 1) { e.preventDefault(); A.focoEditor = true; A.foco = null; const p = pos(e); cv.setPointerCapture(e.pointerId); ed.arr = { mano: true, x0: p.x, y0: p.y, sx: ed.sx, ny: ed.ny }; cv.style.cursor = 'grabbing'; return; }
    if (e.button !== 0) return; A.focoEditor = true; A.foco = null; const { x, y } = pos(e), s = tDeX(x); cv.setPointerCapture(e.pointerId);
    if (y < REG) { irA(Math.max(0, c.ini + beat(s - c.off))); return; }
    if (ed.modo === 'warp') {
      let m = marcadorEn(x); antes();
      if (!m) { const P = pts(); let d = clamp(s, 0.01, durOut() - 0.01); if (c.hits) { const cerca = c.hits.map((h) => srcADst(P, h)).find((hd) => Math.abs(xDeT(hd) - x) < 8); if (cerca != null) d = cerca; } m = { src: dstASrc(P, d), dst: d }; (c.warp ||= []).push(m); c.warp.sort((a, b) => a.src - b.src); }
      ed.arr = { m, movido: false, x0: x }; ed.dibujar(); return;
    }
    if (ed.modo === 'afin' && c.afin) {
      const n = notaEn(x, y);
      if (n) { if (e.shiftKey && !ed.sel.has(n)) ed.sel.add(n); else if (!ed.sel.has(n)) ed.sel = new Set([n]); ed.arr = { nota: n, y0: y, movido: false, orig: [...ed.sel].map((q) => ({ q, des: q.des })) }; }
      else { ed.sel.clear(); pintarBarra(); }
      ed.dibujar();
    }
  });
  cv.addEventListener('pointermove', (e) => {
    const { x, y } = pos(e), d = ed.arr;
    if (d?.mano) { ed.sx = clamp(d.sx - (x - d.x0) / ed.zoom, -0.2, Math.max(0, durOut() - 0.5)); if (ed.modo === 'afin') ed.ny = clamp(d.ny + Math.round((y - d.y0) / ed.alto), 24, 108); ed.dibujar(); return; }
    if (!d) { cv.style.cursor = ed.modo === 'warp' ? (marcadorEn(x) ? 'ew-resize' : 'crosshair') : ed.modo === 'afin' && notaEn(x, y) ? 'ns-resize' : 'default'; return; }
    if (d.m) { if (Math.abs(x - d.x0) > 2) d.movido = true; const i = c.warp.indexOf(d.m), min = i > 0 ? c.warp[i - 1].dst + 0.02 : 0.01, max = i < c.warp.length - 1 ? c.warp[i + 1].dst - 0.02 : Infinity; d.m.dst = clamp(tDeX(x), min, max); ed.dibujar(); return; }
    if (d.nota) { if (!d.movido) { if (Math.abs(y - d.y0) < 3) return; d.movido = true; antes(); } const dn = (d.y0 - y) / ed.alto; for (const o of d.orig) { const libre = o.des + dn; o.q.des = e.shiftKey ? Math.round(libre * 100) / 100 : Math.round(o.q.tono + libre) - o.q.tono; o.q.des = clamp(Math.round(o.q.des * 100) / 100, -12, 12); } estado(`${nombreNota(Math.round(d.nota.tono + d.nota.des))}  (${d.nota.des > 0 ? '+' : ''}${d.nota.des.toFixed(2)} semitonos)`); ed.dibujar(); }
  });
  cv.addEventListener('pointerup', () => { const d = ed.arr; ed.arr = null; if (!d) return; if (d.mano) { cv.style.cursor = 'default'; return; } estado(''); if (d.m) { if (!d.movido && Math.abs(d.m.dst - srcADst(mapaWarp({ warp: c.warp.filter((q) => q !== d.m) }, src().duration), d.m.src)) < 1e-4) { ed.dibujar(); return; } aplicar(); } else if (d.nota && d.movido) aplicar(); pintarBarra(); });
  cv.addEventListener('dblclick', (e) => { const { x, y } = pos(e); if (ed.modo === 'warp') { const m = marcadorEn(x); if (m) { antes(); c.warp = c.warp.filter((q) => q !== m); aplicar(); } } else if (ed.modo === 'afin') { const n = notaEn(x, y); if (n) { antes(); n.des = Math.round(n.tono) - n.tono; aplicar(); } } });
  cv.addEventListener('wheel', (e) => { e.preventDefault(); const { x } = pos(e);
    if (e.ctrlKey || e.metaKey) { const s = tDeX(x); ed.zoom = clamp(ed.zoom * Math.exp(-e.deltaY * 0.0022), 4, 4000); ed.sx = s - x / ed.zoom; }
    else if (ed.modo === 'afin' && !e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) ed.ny = clamp(ed.ny - Math.sign(e.deltaY), 24, 108); else ed.sx += (e.deltaX || e.deltaY) / ed.zoom;
    ed.sx = clamp(ed.sx, -0.2, Math.max(0, durOut() - 0.5)); ed.dibujar(); }, { passive: false });
  ed.modoActual = () => ed.modo;
  ed.suprimir = () => { if (!A.focoEditor) return false; if (ed.modo === 'afin' && ed.sel.size) { antes(); for (const n of ed.sel) { n.des = 0; n.recto = 0; } aplicar(); return true; } return false; };
  ed.todo = () => { if (!A.focoEditor || ed.modo !== 'afin' || !c.afin) return false; ed.sel = new Set(c.afin.notas); ed.dibujar(); return true; };
  ed.tecla = (e) => { if (ed.modo !== 'afin' || !ed.sel.size) return false; const d = { ArrowUp: 1, ArrowDown: -1 }[e.key]; if (!d) return false; antes(); for (const n of ed.sel) n.des = clamp(e.shiftKey ? n.des + d * 0.1 : Math.round(n.tono + n.des) + d - n.tono, -12, 12); aplicar(); return true; };
  const ro = new ResizeObserver(() => ed.dibujar()); ro.observe(cont); ed.cerrar = () => ro.disconnect();
  // Encuadre inicial: el evento completo a la vista
  requestAnimationFrame(() => { const w = cont.clientWidth || 800; ed.zoom = clamp((w - 30) / Math.max(0.5, c.dur), 4, 4000); ed.sx = Math.max(-0.2, c.off - 10 / ed.zoom); fijarModo(modoIni || (c.afin ? 'afin' : 'warp')); });
  // «modo» es a la vez el estado y la orden pública (ed.modo('hit')); se resuelve con un envoltorio
  const pub = new Proxy(ed, { get: (o, k) => (k === 'modo' ? (m) => fijarModo(m) : o[k]) });
  return pub;
}
