// Asistente IA: un chat dentro de Studio que habla con Claude por la API, con la clave del usuario.
// La clave se guarda cifrada en el proceso principal: esta ventana nunca la ve.
// El asistente ve un resumen del proyecto y puede actuar con herramientas (pistas, mezcla, efectos, EQ, notas, tempo). Cada turno se deshace con Ctrl+Z.
const IA = { mensajes: [], ocupado: false, vista: [] };
const IA_HERRAMIENTAS = [
  { name: 'crear_pista', description: 'Crea una pista. tipo: audio, inst (instrumento), fx (canal de efecto) o grupo. Para inst, "instrumento" elige el sonido propio de Studio.', input_schema: { type: 'object', properties: { tipo: { type: 'string', enum: ['audio', 'inst', 'fx', 'grupo'] }, nombre: { type: 'string' }, instrumento: { type: 'string', enum: ['Piano eléctrico', 'Bajo', 'Pad', 'Solista', 'Órgano', 'Cuerdas', 'Batería'] }, efecto: { type: 'string', enum: ['comp', 'reverb', 'delay', 'sat', 'filtro', 'gan'], description: 'Solo para tipo fx' } }, required: ['tipo'] } },
  { name: 'ajustar_pista', description: 'Cambia datos de una pista: volumen en dB (-60 a 6), panorama (-1 izquierda a 1 derecha), mute, solo, nombre, instrumento propio o salida (id de un grupo o "master").', input_schema: { type: 'object', properties: { pista: { type: 'string', description: 'id o nombre de la pista' }, vol: { type: 'number' }, pan: { type: 'number' }, mute: { type: 'boolean' }, solo: { type: 'boolean' }, nombre: { type: 'string' }, instrumento: { type: 'string' }, salida: { type: 'string' } }, required: ['pista'] } },
  { name: 'poner_efecto', description: 'Pone o cambia un efecto propio de Studio en una ranura de inserción (0 a 3; sin ranura, la primera libre o la que ya tiene ese efecto). Parámetros: comp {umbral dB -60..0, ratio 1..20, ataque s 0.001..0.2, relajacion s 0.02..1, ganancia dB 0..24}; reverb {mezcla 0..1, decaimiento s 0.2..8, predelay s 0..0.15, brillo Hz 1000..16000}; delay {mezcla 0..1, tiempo en negras 0.125..2, realim 0..0.9, tono Hz 500..16000}; sat {cantidad 0..1, salida dB -24..12}; filtro {corte Hz 30..18000, reson 0.3..15, tipo 0 paso bajo / 1 paso alto / 2 paso banda}; gan {ganancia dB -24..24}.', input_schema: { type: 'object', properties: { pista: { type: 'string' }, efecto: { type: 'string', enum: ['comp', 'reverb', 'delay', 'sat', 'filtro', 'gan'] }, ranura: { type: 'integer' }, parametros: { type: 'object' }, activo: { type: 'boolean' } }, required: ['pista', 'efecto'] } },
  { name: 'quitar_efecto', description: 'Quita el efecto de una ranura de inserción (0 a 3).', input_schema: { type: 'object', properties: { pista: { type: 'string' }, ranura: { type: 'integer' } }, required: ['pista', 'ranura'] } },
  { name: 'ajustar_eq', description: 'Ajusta una banda del EQ del canal. Bandas: 0 corte de graves, 1 estante de graves, 2 y 3 campana, 4 estante de agudos, 5 corte de agudos. f en Hz, g en dB (-18 a 18), q (0.3 a 10).', input_schema: { type: 'object', properties: { pista: { type: 'string' }, banda: { type: 'integer' }, f: { type: 'number' }, g: { type: 'number' }, q: { type: 'number' }, activa: { type: 'boolean' } }, required: ['pista', 'banda'] } },
  { name: 'escribir_notas', description: 'Crea un evento MIDI con notas en una pista de instrumento. inicio y duracion del evento en negras desde el principio del proyecto. Cada nota: t (inicio en negras desde el inicio del evento), d (duración en negras), n (nota MIDI 0-127; 60 = do central), v (fuerza 1-127). Batería General MIDI: 36 bombo, 38 caja, 42 charles cerrado, 46 charles abierto, 49 plato, 51 ride, 41-50 timbales.', input_schema: { type: 'object', properties: { pista: { type: 'string' }, inicio: { type: 'number' }, duracion: { type: 'number' }, notas: { type: 'array', items: { type: 'object', properties: { t: { type: 'number' }, d: { type: 'number' }, n: { type: 'integer' }, v: { type: 'integer' } }, required: ['t', 'd', 'n'] } } }, required: ['pista', 'inicio', 'notas'] } },
  { name: 'poner_tempo', description: 'Cambia el tempo del proyecto (BPM) y, si se da, el compás.', input_schema: { type: 'object', properties: { bpm: { type: 'number' }, numerador: { type: 'integer' }, denominador: { type: 'integer' } }, required: ['bpm'] } },
  { name: 'transporte', description: 'Reproduce, para o mueve el cursor. posicion en negras.', input_schema: { type: 'object', properties: { accion: { type: 'string', enum: ['reproducir', 'parar', 'ir'] }, posicion: { type: 'number' } }, required: ['accion'] } },
];
// Resumen del proyecto que ve el asistente en cada mensaje
function iaResumen() {
  const P = A.P; if (!P) return { proyecto: null };
  const pista = (t) => ({ id: t.id, nombre: t.nombre, tipo: t.tipo, vol: +(+t.vol).toFixed(1), pan: +(+t.pan).toFixed(2), ...(t.mute ? { mute: true } : {}), ...(t.solo ? { solo: true } : {}), ...(t.out && t.out !== 'master' ? { salida: t.out } : {}),
    ...(t.tipo === 'inst' ? { instrumento: t.rack ? 'VST del rack' : t.vsti ? 'VST ' + t.vsti.nombre : t.inst } : {}), ...(t.vsti && t.tipo === 'rack' ? { vst: t.vsti.nombre } : {}),
    efectos: (t.inserts || []).map((x, i) => (x ? { ranura: i, efecto: x.tipo === 'vst' ? 'VST ' + (x.nombre || '') : x.tipo, ...(x.on === false ? { apagado: true } : {}), ...(x.tipo !== 'vst' ? { p: x.p } : {}) } : null)).filter(Boolean),
    eq: (t.eq?.bandas || []).map((b, i) => (b.on && (b.g || b.tipo === 'highpass' || b.tipo === 'lowpass') ? { banda: i, f: b.f, g: b.g, q: b.q } : null)).filter(Boolean),
    eventos: (t.clips || []).map((c) => (t.tipo === 'audio' ? { inicio: +c.ini.toFixed(2), segundos: +(+c.dur).toFixed(2), archivo: c.archivo } : { inicio: c.ini, negras: c.len, notas: c.notas?.length || 0 })).slice(0, 24) });
  return { nombre: P.nombre, bpm: P.bpm, compas: P.compas.join('/'), negrasPorCompas: P.compas[0] * 4 / P.compas[1], cursorEnNegras: +(+A.cursor || 0).toFixed(2), pistaSeleccionada: A.selPista || null, motor: motorEsNativo() ? 'nativo' : 'interno', pistas: P.pistas.filter((t) => t.tipo !== 'carpeta').map(pista), rack: (P.rack || []).map(pista), masterVol: P.master.vol };
}
function iaPista(ref) {
  const todas = [...A.P.pistas, ...(A.P.rack || [])], r = String(ref ?? '').trim(), m = r.toLowerCase();
  const t = todas.find((x) => x.id === r) || todas.find((x) => (x.nombre || '').toLowerCase() === m) || todas.find((x) => (x.nombre || '').toLowerCase().includes(m) && m.length > 1);
  if (!t) throw new Error(`No existe la pista «${r}». Pistas: ${todas.map((x) => x.nombre).join(', ') || 'ninguna'}.`); return t;
}
// Ejecuta una herramienta. Devuelve un texto corto con el resultado.
async function iaEjecutar(nombre, e) {
  if (!A.P) throw new Error('No hay proyecto abierto.');
  const num = (v, a, b, d) => (Number.isFinite(+v) ? clamp(+v, a, b) : d);
  switch (nombre) {
    case 'crear_pista': {
      const t = await anadirPista(e.tipo, { directo: true, nombre: String(e.nombre || '').slice(0, 60) || undefined, ...(e.tipo === 'inst' && SINTES[e.instrumento] ? { inst: e.instrumento } : {}), ...(e.tipo === 'fx' && FX[e.efecto] ? { efecto: e.efecto } : {}) });
      const n = A.P.pistas.find((x) => x.id === A.selPista) || t; return `Pista creada: «${n?.nombre}» (id ${n?.id}).`; }
    case 'ajustar_pista': {
      const t = iaPista(e.pista), hecho = [];
      if (e.vol != null) { t.vol = num(e.vol, -60, 6, t.vol); hecho.push(`volumen ${t.vol} dB`); }
      if (e.pan != null) { t.pan = num(e.pan, -1, 1, t.pan); hecho.push(`panorama ${t.pan}`); }
      if (typeof e.mute === 'boolean') { t.mute = e.mute; hecho.push(e.mute ? 'mute' : 'sin mute'); }
      if (typeof e.solo === 'boolean') { t.solo = e.solo; hecho.push(e.solo ? 'solo' : 'sin solo'); }
      if (e.nombre) { t.nombre = String(e.nombre).slice(0, 60); hecho.push('nombre ' + t.nombre); }
      if (e.instrumento) { if (t.tipo !== 'inst' || !SINTES[e.instrumento]) throw new Error('Instrumento no válido para esa pista.'); t.inst = e.instrumento; delete t.vsti; delete t.rack; hecho.push('instrumento ' + t.inst); }
      if (e.salida) { const d = e.salida === 'master' ? { id: 'master' } : iaPista(e.salida); if (d.id !== 'master' && d.tipo !== 'grupo') throw new Error('La salida debe ser un grupo o master.'); if (d.id === t.id) throw new Error('Una pista no puede salir a sí misma.'); t.out = d.id; hecho.push('salida ' + (d.nombre || 'master')); }
      return `«${t.nombre}»: ${hecho.join(', ') || 'sin cambios'}.`; }
    case 'poner_efecto': {
      const t = iaPista(e.pista), def = FX[e.efecto]; if (!def) throw new Error('Efecto desconocido.');
      let i = Number.isInteger(e.ranura) ? e.ranura : t.inserts.findIndex((x) => x && x.tipo === e.efecto); if (i < 0) i = t.inserts.findIndex((x) => !x); if (i < 0 || i > 3) throw new Error('No hay ranura libre (0 a 3).');
      if (!t.inserts[i] || t.inserts[i].tipo !== e.efecto) t.inserts[i] = fxDefecto(e.efecto);
      for (const [k, v] of Object.entries(e.parametros || {})) if (def.p[k] && Number.isFinite(+v)) t.inserts[i].p[k] = clamp(+v, def.p[k][0], def.p[k][1]);
      if (typeof e.activo === 'boolean') t.inserts[i].on = e.activo;
      return `«${t.nombre}», ranura ${i}: ${def.nombre} ${JSON.stringify(t.inserts[i].p)}.`; }
    case 'quitar_efecto': { const t = iaPista(e.pista), i = e.ranura | 0; if (!t.inserts[i]) throw new Error('Esa ranura está vacía.'); t.inserts[i] = null; return `«${t.nombre}»: ranura ${i} vacía.`; }
    case 'ajustar_eq': {
      const t = iaPista(e.pista), b = t.eq?.bandas?.[e.banda | 0]; if (!b) throw new Error('Banda de EQ no válida (0 a 5).');
      if (e.f != null) b.f = num(e.f, 20, 20000, b.f); if (e.g != null) b.g = num(e.g, -18, 18, b.g); if (e.q != null) b.q = num(e.q, 0.3, 10, b.q); b.on = typeof e.activa === 'boolean' ? e.activa : true; t.eq.on = true;
      return `«${t.nombre}», EQ banda ${e.banda | 0}: ${Math.round(b.f)} Hz, ${b.g} dB, Q ${b.q}${b.on ? '' : ' (apagada)'}.`; }
    case 'escribir_notas': {
      const t = iaPista(e.pista); if (t.tipo !== 'inst') throw new Error('Las notas van en una pista de instrumento.');
      const notas = (Array.isArray(e.notas) ? e.notas : []).slice(0, 2000).map((n) => ({ t: num(n.t, 0, 100000, 0), d: num(n.d, 0.03, 1000, 0.5), n: Math.round(num(n.n, 0, 127, 60)), v: Math.round(num(n.v, 1, 127, 96)) }));
      if (!notas.length) throw new Error('No hay notas.');
      const fin = Math.max(...notas.map((n) => n.t + n.d)), len = Math.max(num(e.duracion, 0.25, 100000, 0), Math.ceil(fin)), ini = num(e.inicio, 0, 100000, 0);
      t.clips.push({ id: uid(), ini, len, notas, mute: false }); A.selPista = t.id;
      return `«${t.nombre}»: evento con ${notas.length} notas, de la negra ${ini} a la ${ini + len}.`; }
    case 'poner_tempo': {
      A.P.bpm = num(e.bpm, 20, 400, A.P.bpm); if (e.numerador && [2, 4, 8, 16].includes(+e.denominador || 4)) A.P.compas = [clamp(Math.round(e.numerador), 1, 16), +e.denominador || 4];
      return `Tempo ${A.P.bpm} BPM, compás ${A.P.compas.join('/')}.`; }
    case 'transporte': {
      if (e.accion === 'parar') { stop(); return 'Parado.'; }
      if (e.accion === 'ir') { irA(num(e.posicion, 0, 1e6, 0)); return `Cursor en la negra ${A.cursor}.`; }
      play(e.posicion != null ? num(e.posicion, 0, 1e6, 0) : undefined); return 'Reproduciendo.'; }
    default: throw new Error('Herramienta desconocida.');
  }
}
const IA_SISTEMA = () => `Eres el asistente de Studio, una estación de audio digital (DAW) parecida a Cubase. Hablas siempre en español, con respuestas muy cortas y directas.
Ayudas con producción musical, mezcla y uso de Studio. Puedes actuar sobre el proyecto con las herramientas: úsalas cuando el usuario pida un cambio, sin pedir permiso para cambios simples. Para consultas, responde sin herramientas.
No puedes: borrar pistas, cargar plugins VST, grabar, importar audio ni exportar. Si te piden eso, di en una frase cómo hacerlo a mano.
Tiempo en negras: la negra 0 es el inicio. Un compás tiene «negrasPorCompas» negras. Volumen en dB. Panorama de -1 a 1.
Al terminar, resume en una o dos frases qué cambiaste. El usuario deshace cada turno con Ctrl+Z.
Estado actual del proyecto (JSON):
${JSON.stringify(iaResumen())}`;
// Recorta la conversación sin separar una herramienta de su resultado: solo corta en mensajes de texto del usuario
function iaRecortar() { while (IA.mensajes.length > 40) { let i = 1; while (i < IA.mensajes.length && !(IA.mensajes[i].role === 'user' && typeof IA.mensajes[i].content === 'string')) i++; if (i >= IA.mensajes.length) break; IA.mensajes.splice(0, i); } }
async function iaEnviar(texto, pintar) {
  if (IA.ocupado || !texto.trim()) return; IA.ocupado = true;
  IA.mensajes.push({ role: 'user', content: texto.trim() }); IA.vista.push({ de: 'yo', texto: texto.trim() }); iaRecortar(); pintar(true);
  let tocado = false, cambios = false; const hecho = [], base = A.deshacer.length;
  try {
    for (let vuelta = 0; vuelta < 10; vuelta++) {
      const r = await window.est.iaMensaje({ system: IA_SISTEMA(), messages: IA.mensajes, tools: IA_HERRAMIENTAS });
      if (!r.ok) throw new Error(r.error || 'Sin respuesta.');
      const bloques = r.content || []; IA.mensajes.push({ role: 'assistant', content: bloques });
      const dicho = bloques.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim(); if (dicho) IA.vista.push({ de: 'bot', texto: dicho });
      const usos = bloques.filter((b) => b.type === 'tool_use'); if (!usos.length || r.stop_reason !== 'tool_use') break;
      const resultados = [];
      for (const u of usos) {
        try { if (!tocado && u.name !== 'transporte') { antes(); tocado = true; } const res = await iaEjecutar(u.name, u.input || {}); if (u.name !== 'transporte') cambios = true; hecho.push(res); resultados.push({ type: 'tool_result', tool_use_id: u.id, content: res }); }
        catch (err) { resultados.push({ type: 'tool_result', tool_use_id: u.id, content: 'Error: ' + err.message, is_error: true }); hecho.push('✕ ' + err.message); }
      }
      IA.mensajes.push({ role: 'user', content: resultados }); if (cambios) estructura(); IA.vista.push({ de: 'hecho', texto: hecho.splice(0).join('\n') }); pintar(true);
    }
  } catch (err) {
    // La conversación no puede quedar con una herramienta sin resultado: se retira el turno a medias
    while (IA.mensajes.length && !(IA.mensajes[IA.mensajes.length - 1].role === 'user' && typeof IA.mensajes[IA.mensajes.length - 1].content === 'string')) IA.mensajes.pop(); IA.mensajes.pop();
    IA.vista.push({ de: 'error', texto: err.message });
  }
  if (A.deshacer.length > base + 1) A.deshacer.splice(base + 1);   // un turno = un solo paso de deshacer
  if (cambios) estructura(); IA.ocupado = false; pintar(false);
}
async function abrirAsistente() {
  if (paneles.asistente) return paneles.asistente.cerrar();
  const lista = el('div', { class: 'iaLista' }), entrada = el('textarea', { class: 'iaEntrada', rows: 2, placeholder: 'Pide algo: «sube la voz 2 dB», «pon una reverb larga al piano», «escribe un bajo en do menor de 4 compases»…' });
  const enviar = el('button', { class: 'prim', text: 'Enviar' }), pie = el('div', { class: 'iaPie' }, entrada, enviar), cuerpo = el('div', { class: 'ia' }, lista, pie);
  const pintar = (pensando) => {
    lista.innerHTML = '';
    if (!IA.vista.length) lista.append(el('div', { class: 'iaVacio', text: 'Soy tu asistente. Veo el proyecto y puedo cambiar pistas, mezcla, efectos, EQ, notas y tempo. Cada cambio se deshace con Ctrl+Z.' }));
    for (const m of IA.vista) lista.append(el('div', { class: 'iaMsg ' + m.de, text: m.texto }));
    if (pensando) lista.append(el('div', { class: 'iaMsg bot pensando', text: 'Pensando…' }));
    lista.scrollTop = lista.scrollHeight; enviar.disabled = !!pensando;
  };
  const mandar = () => { const t = entrada.value; if (!t.trim() || IA.ocupado) return; entrada.value = ''; iaEnviar(t, pintar); };
  enviar.onclick = mandar; entrada.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); mandar(); } }; entrada.onkeyup = (e) => e.stopPropagation();
  const p = panel('asistente', 'Asistente', cuerpo);
  p.querySelector('header').insertBefore(el('button', { text: '⚙', title: 'Clave de API y modelo', onclick: () => iaAjustes(pintar) }), p.querySelector('header button'));
  p.querySelector('header').insertBefore(el('button', { text: '⟲', title: 'Empezar una conversación nueva', onclick: () => { if (IA.ocupado) return; IA.mensajes = []; IA.vista = []; pintar(false); } }), p.querySelector('header button'));
  if (!panel.pos?.asistente && !p.classList.contains('suelto')) { const vw = p.ownerDocument.defaultView || window; p.style.left = Math.max(20, vw.innerWidth - p.offsetWidth - 18) + 'px'; p.style.top = '64px'; }
  pintar(IA.ocupado); entrada.focus();
  const c = await window.est.iaClave(); if (!c.hay) iaAjustes(pintar);
}
async function iaAjustes(pintar) {
  const c = await window.est.iaClave();
  const v = await dialogo('Asistente: conexión con Claude', [
    { id: 'clave', etiqueta: c.hay ? 'Clave de API (ya guardada; escribe otra para cambiarla)' : 'Clave de API de Claude (console.anthropic.com)', tipo: 'clave', valor: '' },
    { id: 'modelo', etiqueta: 'Modelo', tipo: 'sel', valor: c.modelo, opciones: [{ v: 'claude-sonnet-5-5', t: 'Sonnet 5.5 (equilibrado)' }, { v: 'claude-haiku-5-5', t: 'Haiku 5.5 (rápido y barato)' }, { v: 'claude-opus-5-5', t: 'Opus 5.5 (el más capaz)' }] }], 'Guardar');
  if (!v) return; const r = await window.est.iaClave({ ...(v.clave && v.clave.trim() ? { clave: v.clave.trim() } : {}), modelo: v.modelo });
  if (!r.ok) aviso(r.error || 'No se pudo guardar la clave.', 8000); else aviso(r.hay ? 'Asistente conectado.' : 'Falta la clave de API.', 4000); pintar?.(false);
}
