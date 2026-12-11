// Asistente IA: un chat dentro de Studio que habla con Claude por la API, con la clave del usuario.
// La clave se guarda cifrada en el proceso principal: esta ventana nunca la ve.
// El asistente ve un resumen del proyecto y puede actuar con herramientas (pistas, mezcla, efectos, EQ, notas, tempo). Cada turno se deshace con Ctrl+Z.
const IA = { mensajes: [], ocupado: false, vista: [], ref: null };   // ref: canción de referencia cargada { nombre, buf, medida, bpm }
const IA_SIN_CAMBIO = new Set(['transporte', 'listar_plugins', 'analizar_sonido', 'exportar_mezcla', 'grabar', 'importar', 'cargar_referencia', 'comparar_con_referencia', 'separar_pistas', 'audio_a_midi']);
window.est.al('gen', (e) => estado(e.texto ? 'IA: ' + e.texto : ''));   // no tocan el proyecto, o guardan su propio paso de deshacer
const IA_HERRAMIENTAS = [
  { name: 'crear_pista', description: 'Crea una pista. tipo: audio, inst (instrumento), fx (canal de efecto) o grupo. Para inst, "instrumento" elige el sonido propio de Studio.', input_schema: { type: 'object', properties: { tipo: { type: 'string', enum: ['audio', 'inst', 'fx', 'grupo'] }, nombre: { type: 'string' }, instrumento: { type: 'string', enum: ['Piano eléctrico', 'Bajo', 'Pad', 'Solista', 'Órgano', 'Cuerdas', 'Batería'] }, efecto: { type: 'string', enum: ['comp', 'reverb', 'delay', 'sat', 'filtro', 'gan'], description: 'Solo para tipo fx' } }, required: ['tipo'] } },
  { name: 'ajustar_pista', description: 'Cambia datos de una pista: volumen en dB (-60 a 6), panorama (-1 izquierda a 1 derecha), mute, solo, nombre, instrumento propio o salida (id de un grupo o "master").', input_schema: { type: 'object', properties: { pista: { type: 'string', description: 'id o nombre de la pista' }, vol: { type: 'number' }, pan: { type: 'number' }, mute: { type: 'boolean' }, solo: { type: 'boolean' }, nombre: { type: 'string' }, instrumento: { type: 'string' }, salida: { type: 'string' } }, required: ['pista'] } },
  { name: 'poner_efecto', description: 'Pone o cambia un efecto propio de Studio en una ranura de inserción (0 a 3; sin ranura, la primera libre o la que ya tiene ese efecto). Parámetros: comp {umbral dB -60..0, ratio 1..20, ataque s 0.001..0.2, relajacion s 0.02..1, ganancia dB 0..24}; reverb {mezcla 0..1, decaimiento s 0.2..8, predelay s 0..0.15, brillo Hz 1000..16000}; delay {mezcla 0..1, tiempo en negras 0.125..2, realim 0..0.9, tono Hz 500..16000}; sat {cantidad 0..1, salida dB -24..12}; filtro {corte Hz 30..18000, reson 0.3..15, tipo 0 paso bajo / 1 paso alto / 2 paso banda}; gan {ganancia dB -24..24}.', input_schema: { type: 'object', properties: { pista: { type: 'string' }, efecto: { type: 'string', enum: ['comp', 'reverb', 'delay', 'sat', 'filtro', 'gan'] }, ranura: { type: 'integer' }, parametros: { type: 'object' }, activo: { type: 'boolean' } }, required: ['pista', 'efecto'] } },
  { name: 'quitar_efecto', description: 'Quita el efecto de una ranura de inserción (0 a 3).', input_schema: { type: 'object', properties: { pista: { type: 'string' }, ranura: { type: 'integer' } }, required: ['pista', 'ranura'] } },
  { name: 'ajustar_eq', description: 'Ajusta una banda del EQ del canal. Bandas: 0 corte de graves, 1 estante de graves, 2 y 3 campana, 4 estante de agudos, 5 corte de agudos. f en Hz, g en dB (-18 a 18), q (0.3 a 10).', input_schema: { type: 'object', properties: { pista: { type: 'string' }, banda: { type: 'integer' }, f: { type: 'number' }, g: { type: 'number' }, q: { type: 'number' }, activa: { type: 'boolean' } }, required: ['pista', 'banda'] } },
  { name: 'escribir_notas', description: 'Crea un evento MIDI con notas en una pista de instrumento. inicio y duracion del evento en negras desde el principio del proyecto. Cada nota: t (inicio en negras desde el inicio del evento), d (duración en negras), n (nota MIDI 0-127; 60 = do central), v (fuerza 1-127). Batería General MIDI: 36 bombo, 38 caja, 42 charles cerrado, 46 charles abierto, 49 plato, 51 ride, 41-50 timbales.', input_schema: { type: 'object', properties: { pista: { type: 'string' }, inicio: { type: 'number' }, duracion: { type: 'number' }, notas: { type: 'array', items: { type: 'object', properties: { t: { type: 'number' }, d: { type: 'number' }, n: { type: 'integer' }, v: { type: 'integer' } }, required: ['t', 'd', 'n'] } } }, required: ['pista', 'inicio', 'notas'] } },
  { name: 'poner_tempo', description: 'Cambia el tempo del proyecto (BPM) y, si se da, el compás.', input_schema: { type: 'object', properties: { bpm: { type: 'number' }, numerador: { type: 'integer' }, denominador: { type: 'integer' } }, required: ['bpm'] } },
  { name: 'borrar_pista', description: 'Suprime una pista con sus eventos. Úsala solo si el usuario lo pide de forma clara.', input_schema: { type: 'object', properties: { pista: { type: 'string' } }, required: ['pista'] } },
  { name: 'grabar', description: 'Empieza o para una grabación. Al empezar, arma la pista indicada (audio: graba la entrada de la tarjeta; instrumento: graba el teclado MIDI) y graba desde el cursor.', input_schema: { type: 'object', properties: { accion: { type: 'string', enum: ['empezar', 'parar'] }, pista: { type: 'string' } }, required: ['accion'] } },
  { name: 'listar_plugins', description: 'Lista los plugins VST instalados que Studio conoce. tipo: instrumentos o efectos. filtro: texto del nombre o del fabricante.', input_schema: { type: 'object', properties: { tipo: { type: 'string', enum: ['instrumentos', 'efectos'] }, filtro: { type: 'string' } }, required: ['tipo'] } },
  { name: 'cargar_vst', description: 'Carga un plugin VST en una pista. Un instrumento VST va en una pista de instrumento y sustituye su sonido. Un efecto VST va en una ranura de inserción (0 a 3; sin ranura, la primera libre). plugin: nombre exacto o parcial; usa listar_plugins si dudas. abrir: muestra la ventana del plugin.', input_schema: { type: 'object', properties: { pista: { type: 'string' }, plugin: { type: 'string' }, ranura: { type: 'integer' }, abrir: { type: 'boolean' } }, required: ['pista', 'plugin'] } },
  { name: 'exportar_mezcla', description: 'Exporta la mezcla a un archivo WAV. Studio muestra al usuario el diálogo para elegir dónde guardarlo. rango: todo o localizadores.', input_schema: { type: 'object', properties: { rango: { type: 'string', enum: ['todo', 'localizadores'] } } } },
  { name: 'importar', description: 'Abre el selector de archivos para que el usuario elija audio o MIDI, y lo importa. El audio va a la pista indicada (o a pistas nuevas) en la posición «inicio» en negras (por defecto, el cursor).', input_schema: { type: 'object', properties: { tipo: { type: 'string', enum: ['audio', 'midi'] }, pista: { type: 'string' }, inicio: { type: 'number' } }, required: ['tipo'] } },
  { name: 'analizar_sonido', description: 'Mide el sonido real de una o varias pistas (cada una sola, con sus efectos y EQ) o de la mezcla completa. Devuelve por cada una: pico y RMS en dBFS, factor de cresta, anchura estéreo, correlación y el nivel por bandas de frecuencia en dB. Úsala antes de proponer cambios de EQ, compresión o niveles, y para buscar choques entre pistas en la misma banda. pistas: lista de ids o nombres; vacía o ausente = mezcla completa. desde y hasta en negras (por defecto todo el proyecto, máximo 90 segundos).', input_schema: { type: 'object', properties: { pistas: { type: 'array', items: { type: 'string' } }, desde: { type: 'number' }, hasta: { type: 'number' } } } },
  { name: 'cargar_referencia', description: 'Abre el selector de archivos para que el usuario elija una canción de referencia (no entra en el proyecto). Devuelve sus medidas: niveles, estéreo, bandas y tempo. La referencia queda cargada para comparar.', input_schema: { type: 'object', properties: {} } },
  { name: 'comparar_con_referencia', description: 'Compara la mezcla actual con la referencia. La referencia es la canción cargada con cargar_referencia o, si se da «pista», una pista del proyecto que contiene la referencia (por ejemplo algo grabado con loopback); esa pista se excluye de la mezcla medida. Devuelve las medidas de ambas y, por banda, cuántos dB le sobran (+) o le faltan (-) a la mezcla frente a la referencia, con los niveles igualados. Úsala para acercar la mezcla a la referencia: después mide las pistas, ajusta y vuelve a comparar.', input_schema: { type: 'object', properties: { pista: { type: 'string' }, desde: { type: 'number' }, hasta: { type: 'number' } } } },
  { name: 'separar_pistas', description: 'Lanza el Separador (IA local) sobre el primer evento de audio de una pista: lo separa en pistas nuevas dentro de una carpeta. modo: 6 = voz, batería, bajo, guitarra, piano y otros; voz = además voz principal y coros; todo = además batería por piezas. Tarda uno o dos minutos y sigue en segundo plano: avisa al usuario y no esperes el resultado.', input_schema: { type: 'object', properties: { pista: { type: 'string' }, modo: { type: 'string', enum: ['6', 'voz', 'todo'] } }, required: ['pista'] } },
  { name: 'audio_a_midi', description: 'Lanza la conversión a MIDI (IA local) del primer evento de audio de una pista. Crea una pista de instrumento con las notas. Sigue en segundo plano.', input_schema: { type: 'object', properties: { pista: { type: 'string' } }, required: ['pista'] } },
  { name: 'generar_instrumento', description: 'Crea una pista de audio de un instrumento con el modelo local ACE-Step 1.5. Si el proyecto ya suena en ese tramo, el modelo escucha la mezcla y genera el instrumento para que encaje en tempo y armonía; si está vacío, genera desde cero. Tarda de uno a varios minutos. instrumento: familia de la pista. descripcion: en INGLÉS, muy concreta, de 60 a 150 palabras; es lo que decide el resultado (ver instrucciones). tonalidad: en inglés, por ejemplo "C minor" o "G major"; dedúcela de las notas del proyecto o pregunta al usuario si no la sabes. desde y hasta en negras (mínimo 10 segundos, máximo 4 minutos).', input_schema: { type: 'object', properties: { instrumento: { type: 'string', enum: ['drums', 'bass', 'guitar', 'keyboard', 'synth', 'strings', 'brass', 'woodwinds', 'percussion', 'fx', 'vocals', 'backing_vocals'] }, descripcion: { type: 'string' }, tonalidad: { type: 'string' }, nombre: { type: 'string', description: 'Nombre de la pista nueva, en español' }, desde: { type: 'number' }, hasta: { type: 'number' } }, required: ['instrumento', 'descripcion', 'tonalidad'] } },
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
    case 'borrar_pista': {
      const t = iaPista(e.pista); if (t.tipo === 'rack') { for (const x of A.P.pistas) if (x.rack === t.id) { delete x.rack; delete x.canal; } A.P.rack = A.P.rack.filter((x) => x !== t); }
      else { if (t.tipo === 'carpeta') for (const h of hijas(t)) { if (t.carpeta) h.carpeta = t.carpeta; else delete h.carpeta; } A.P.pistas = A.P.pistas.filter((x) => x !== t); for (const x of A.P.pistas) { if (x.out === t.id) x.out = 'master'; x.envios = x.envios.map((q) => (q && q.a === t.id ? null : q)); } }
      if (A.selPista === t.id) A.selPista = A.P.pistas[0]?.id || null; return `Pista «${t.nombre}» suprimida.`; }
    case 'grabar': {
      if (e.accion === 'parar') { if (!A.grab) return 'No había grabación en marcha.'; await pararGrabacion(); return 'Grabación parada. La toma está en la pista.'; }
      if (A.grab) return 'Ya hay una grabación en marcha.';
      const t = e.pista ? iaPista(e.pista) : pista(A.selPista); if (!t || (t.tipo !== 'audio' && t.tipo !== 'inst')) throw new Error('Hace falta una pista de audio o de instrumento para grabar.');
      for (const x of A.P.pistas) x.arm = x === t; A.selPista = t.id; pintarCabeceras(); await grabar();
      if (!A.grab) throw new Error('La grabación no arrancó. Revisa la entrada de audio.'); return `Grabando en «${t.nombre}» desde la negra ${A.grab.b0}. Sigue hasta que el usuario pida parar.`; }
    case 'listar_plugins': {
      const l = await iaPlugins(), q = String(e.filtro || '').toLowerCase(), ins = e.tipo === 'instrumentos';
      const r = l.filter((p) => !!p.instrumento === ins && (!q || (p.nombre + ' ' + p.fabricante).toLowerCase().includes(q)));
      return r.length ? `${r.length} ${e.tipo}: ` + r.slice(0, 80).map((p) => `${p.nombre} (${p.fabricante})`).join('; ') + (r.length > 80 ? '… (usa un filtro para ver más)' : '') : `No hay ${e.tipo} con ese filtro. Para buscar plugins nuevos: menú Estudio → Plugins VST → «Buscar plugins instalados».`; }
    case 'cargar_vst': {
      const t = iaPista(e.pista), l = await iaPlugins(), q = String(e.plugin || '').toLowerCase().trim();
      const cand = l.filter((p) => p.nombre.toLowerCase() === q); const p = cand[0] || l.filter((x) => x.nombre.toLowerCase().includes(q)).sort((a, b) => a.nombre.length - b.nombre.length)[0];
      if (!p || !q) throw new Error(`No encuentro el plugin «${e.plugin}». Usa listar_plugins.`);
      let ranura = -1;
      if (p.instrumento) { if (t.tipo !== 'inst' && t.tipo !== 'rack') throw new Error('Un instrumento VST va en una pista de instrumento.'); t.vsti = { id: p.id, nombre: p.nombre }; delete t.rack; delete t.canal; }
      else { ranura = Number.isInteger(e.ranura) ? e.ranura : t.inserts.findIndex((x) => !x); if (ranura < 0 || ranura > 3) throw new Error('No hay ranura libre (0 a 3).'); t.inserts[ranura] = { tipo: 'vst', id: p.id, nombre: p.nombre, on: true }; }
      if (e.abrir) setTimeout(() => abrirVst(t, ranura), 600);
      return `«${t.nombre}»: ${p.instrumento ? 'instrumento' : 'efecto en la ranura ' + ranura} ${p.nombre} (${p.fabricante}).`; }
    case 'exportar_mezcla': {
      if (!A.P.pistas.some((t) => t.clips.length)) throw new Error('El proyecto está vacío.');
      const loc = e.rango === 'localizadores' && A.loc.r > A.loc.l, ini = loc ? A.loc.l : 0;
      if (motorEsNativo()) { const f = await window.est.exportarRuta(A.P.nombre); if (!f) return 'El usuario canceló la exportación.'; estado('Exportando la mezcla…'); await A.motor.exportar(ini, loc ? A.loc.r : finProyecto(A.P) + 4, f); estado(''); window.est.mostrarArchivo(f); return 'Mezcla exportada (WAV de 24 bits) en ' + f; }
      estado('Exportando la mezcla…'); const buf = await mezclar(JSON.parse(JSON.stringify(A.P)), A.bufs, A.proc, A.ctx.sampleRate, ini, loc ? A.loc.r : null); estado('');
      const f = await window.est.exportar(aWav(buf, 24), A.P.nombre); return f ? 'Mezcla exportada (WAV de 24 bits) en ' + f : 'El usuario canceló la exportación.'; }
    case 'importar': {
      const rutas = await window.est.elegirArchivos(e.tipo === 'midi' ? 'midi' : 'audio'); if (!rutas.length) return 'El usuario no eligió ningún archivo.';
      const antesN = A.P.pistas.length; await importarArchivos(rutas, e.tipo === 'midi' ? null : (e.pista ? iaPista(e.pista) : null), e.tipo === 'midi' ? 0 : num(e.inicio, 0, 1e6, A.cursor));
      return `Importados ${rutas.length} archivos: ${rutas.map((r) => r.split(/[\\/]/).pop()).join(', ')}. Pistas nuevas: ${A.P.pistas.length - antesN}.`; }
    case 'analizar_sonido': return JSON.stringify(await iaAnalizar(e));
    case 'cargar_referencia': {
      const rutas = await window.est.elegirArchivos('audio'); if (!rutas.length) return 'El usuario no eligió ningún archivo.';
      estado('Leyendo la referencia…');
      try { const d = await window.est.leerArchivo(rutas[0]), buf = await A.ctx.decodeAudioData(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength));
        IA.ref = { nombre: rutas[0].split(/[\\/]/).pop(), buf, medida: iaMedir(buf, 0, buf.duration), bpm: detectarTempo(buf) };
        return JSON.stringify({ referencia: IA.ref.nombre, segundos: Math.round(buf.duration), tempoEstimadoBpm: IA.ref.bpm, medida: IA.ref.medida }); }
      finally { estado(''); } }
    case 'comparar_con_referencia': {
      if (A.grab) throw new Error('No se puede comparar durante una grabación.'); if (A.motor.sonando) stop();
      const total = finProyecto(A.P); if (total <= 0) throw new Error('El proyecto está vacío.');
      const ini = clamp(+e.desde || 0, 0, total), fin = clamp(Number.isFinite(+e.hasta) && +e.hasta > ini ? +e.hasta : total, ini + 0.5, ini + 90 * A.P.bpm / 60), seg = (fin - ini) * 60 / A.P.bpm;
      let ref, nombreRef; const P = JSON.parse(JSON.stringify(A.P));
      estado('Comparando con la referencia…');
      try {
        if (e.pista) { const t = iaPista(e.pista), PR = JSON.parse(JSON.stringify(A.P)); for (const x of [...PR.pistas, ...(PR.rack || [])]) { x.solo = x.id === t.id; if (x.id === t.id) { x.mute = false; x.vol = 0; x.inserts = [null, null, null, null]; if (x.eq) x.eq.on = false; } }
          ref = iaMedir(await iaMezclar(PR, ini, fin), 0, seg); nombreRef = 'pista «' + t.nombre + '»'; for (const x of P.pistas) if (x.id === t.id) x.mute = true; }
        else { if (!IA.ref) throw new Error('No hay referencia cargada. Usa cargar_referencia, o indica la pista del proyecto que la contiene.'); ref = IA.ref.medida; nombreRef = IA.ref.nombre; }
        const mez = iaMedir(await iaMezclar(P, ini, fin), 0, seg);
        if (mez.silencio) throw new Error('La mezcla está en silencio en ese tramo.'); if (ref.silencio) throw new Error('La referencia está en silencio en ese tramo.');
        const dif = {}; for (const k of Object.keys(mez.bandasDb)) dif[k] = +((mez.bandasDb[k] - mez.rmsDb) - (ref.bandasDb[k] - ref.rmsDb)).toFixed(1);
        return JSON.stringify({ referencia: nombreRef, mezcla: mez, medidaReferencia: ref, balancePorBandaDb: dif, nota: 'balancePorBandaDb: positivo = a la mezcla le sobra esa banda frente a la referencia; negativo = le falta. Niveles igualados antes de comparar.', volumenDb: +(mez.rmsDb - ref.rmsDb).toFixed(1), crestaDb: +(mez.crestaDb - ref.crestaDb).toFixed(1), anchuraDb: +(mez.anchuraDb - ref.anchuraDb).toFixed(1), ...(IA.ref && !e.pista ? { tempoReferenciaBpm: IA.ref.bpm, tempoProyectoBpm: A.P.bpm } : {}) }); }
      finally { estado(''); if (motorEsNativo()) A.motor.enviar(); } }
    case 'generar_instrumento': {
      const g = await window.est.genEstado(); if (!g.instalado) throw new Error('El generador de instrumentos (ACE-Step 1.5) no está instalado en este equipo. El usuario debe instalarlo una vez: en Windows, con «Instalar generador de Studio.bat»; en Mac, con el comando de instalación. Pídeselo y no reintentes.');
      if (A.grab) throw new Error('No se puede generar durante una grabación.'); if (A.motor.sonando) stop();
      const total = finProyecto(A.P), neg = 60 / A.P.bpm, ini = clamp(+e.desde || 0, 0, 1e6);
      let fin = Number.isFinite(+e.hasta) && +e.hasta > ini ? +e.hasta : Math.max(total, ini + compas() * 8); fin = clamp(fin, ini + Math.ceil(10 / neg), ini + Math.floor(240 / neg));
      const seg = (fin - ini) * neg; let fuente = null;
      if (total > ini) { estado('IA: preparando la mezcla de contexto…'); const buf = await iaMezclar(JSON.parse(JSON.stringify(A.P)), ini, fin); if (motorEsNativo()) A.motor.enviar(); if (!iaMedir(buf, 0, Math.min(seg, buf.duration)).silencio) fuente = aWav(buf, 16); }
      const r = await window.est.genOrden({ instrumento: e.instrumento, descripcion: e.descripcion, tonalidad: e.tonalidad, bpm: A.P.bpm, compas: String(A.P.compas[0]), segundos: seg, fuente }); estado('');
      if (!r.ok) throw new Error(r.error);
      const nombre = String(e.nombre || e.instrumento).slice(0, 40), archivo = await window.est.escribirAudio(A.dir, 'IA ' + nombre + '.wav', r.datos), d = r.datos, buf = await A.ctx.decodeAudioData(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength));
      A.bufs.set(archivo, buf); const t = nuevaPista('audio', nombre); const i0 = A.P.pistas.findIndex((x) => x.tipo === 'grupo' || x.tipo === 'fx'); A.P.pistas.splice(i0 < 0 ? A.P.pistas.length : i0, 0, t);
      t.clips.push({ id: uid(), archivo, nombre, ini, off: 0, dur: Math.min(buf.duration, seg), gan: 0 }); A.selPista = t.id;
      return `Pista «${t.nombre}» creada con ${Math.round(buf.duration)} s de audio (${fuente ? 'generada sobre la mezcla actual' : 'generada desde cero'}, ${r.segundos} s de cálculo). Prompt usado: ${String(e.descripcion).slice(0, 300)}`; }
    case 'separar_pistas': case 'audio_a_midi': {
      const t = iaPista(e.pista), c = t.tipo === 'audio' && (t.clips.find((x) => A.selClips.has(x.id)) || t.clips[0]); if (!c) throw new Error('Esa pista no tiene eventos de audio.');
      if (!(await window.est.sepDisponible())) throw new Error('Separador no está instalado en este equipo. Hay que instalarlo para usar esta función.');
      const sep = nombre === 'separar_pistas', r = await lanzarSeparador(c, t, sep ? 'separar' : 'midi', sep ? { coros: e.modo === 'voz' || e.modo === 'todo', bateria: e.modo === 'todo' } : {}); if (!r.ok) throw new Error(r.error || 'El Separador no arrancó.');
      return sep ? `Separador en marcha sobre «${c.nombre || t.nombre}». Tarda uno o dos minutos. Las pistas nuevas aparecerán solas en una carpeta, y la original quedará enmudecida.` : `Conversión a MIDI en marcha sobre «${c.nombre || t.nombre}». La pista de notas aparecerá sola.`; }
    case 'transporte': {
      if (e.accion === 'parar') { stop(); return 'Parado.'; }
      if (e.accion === 'ir') { irA(num(e.posicion, 0, 1e6, 0)); return `Cursor en la negra ${A.cursor}.`; }
      play(e.posicion != null ? num(e.posicion, 0, 1e6, 0) : undefined); return 'Reproduciendo.'; }
    default: throw new Error('Herramienta desconocida.');
  }
}
async function iaPlugins() {
  const r = await window.est.motorOrden(null); if (!r.ok) throw new Error('El motor nativo no está disponible: sin él no hay plugins VST.');
  if (!PLUG.lista.length) { await window.est.motorOrden({ cmd: 'lista' }); await new Promise((q) => setTimeout(q, 700)); }
  if (!PLUG.lista.length) throw new Error('La lista de plugins está vacía. El usuario debe abrir Estudio → Plugins VST y pulsar «Buscar plugins instalados».'); return PLUG.lista;
}
// ---------- análisis del sonido: mezcla a un búfer (una pista sola o todo) y mide niveles, estéreo y espectro ----------
function iaFft(re, im) {   // FFT en el sitio, tamaño potencia de 2
  const n = re.length; for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2; len <= n; len <<= 1) { const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) { let cr = 1, ci = 0; for (let k = 0; k < len / 2; k++) { const ur = re[i + k], ui = im[i + k], x = i + k + len / 2, vr = re[x] * cr - im[x] * ci, vi = re[x] * ci + im[x] * cr; re[i + k] = ur + vr; im[i + k] = ui + vi; re[x] = ur - vr; im[x] = ui - vi; const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t; } } }
}
const IA_BANDAS = [['subgraves 20-60', 20, 60], ['graves 60-120', 60, 120], ['graves altos 120-250', 120, 250], ['medios bajos 250-500', 250, 500], ['medios 500-1k', 500, 1000], ['medios 1k-2k', 1000, 2000], ['presencia 2k-4k', 2000, 4000], ['brillo 4k-8k', 4000, 8000], ['aire 8k-16k', 8000, 16000]];
function iaMedir(buf, segIni, segFin) {
  const sr = buf.sampleRate, a = Math.max(0, Math.floor(segIni * sr)), b = Math.min(buf.length, Math.floor(segFin * sr)), L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L, n = b - a;
  if (n < 2048) return { silencio: true };
  let pico = 0, s2 = 0, sm = 0, ss = 0, slr = 0, sl = 0, sr2 = 0;
  for (let i = a; i < b; i++) { const l = L[i], r = R[i], m = (l + r) / 2, d = (l - r) / 2; pico = Math.max(pico, Math.abs(l), Math.abs(r)); s2 += (l * l + r * r) / 2; sm += m * m; ss += d * d; slr += l * r; sl += l * l; sr2 += r * r; }
  if (s2 / n < 1e-10) return { silencio: true };
  const db = (x) => +(10 * Math.log10(Math.max(x, 1e-12))).toFixed(1), N = 8192, salto = 4096, re = new Float64Array(N), im = new Float64Array(N), pot = new Float64Array(N / 2), vent = new Float64Array(N); for (let i = 0; i < N; i++) vent[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  let tramas = 0; for (let p = a; p + N <= b; p += salto) { for (let i = 0; i < N; i++) { re[i] = (L[p + i] + R[p + i]) / 2 * vent[i]; im[i] = 0; } iaFft(re, im); for (let k = 0; k < N / 2; k++) pot[k] += re[k] * re[k] + im[k] * im[k]; tramas++; }
  const bandas = {}, esc = tramas ? 2 / (tramas * N * N * 0.375) : 0; let maxK = 1;
  for (const [nombre, f0, f1] of IA_BANDAS) { let e = 0; for (let k = Math.max(1, Math.ceil(f0 * N / sr)); k < Math.min(N / 2, f1 * N / sr); k++) e += pot[k]; bandas[nombre] = db(e * esc); }
  for (let k = 2; k < N / 2; k++) if (pot[k] > pot[maxK]) maxK = k;
  return { picoDb: +(20 * Math.log10(pico)).toFixed(1), rmsDb: db(s2 / n), crestaDb: +(20 * Math.log10(pico) - 10 * Math.log10(s2 / n)).toFixed(1), anchuraDb: db(ss / Math.max(sm, 1e-12)), correlacion: +(slr / Math.sqrt(Math.max(sl * sr2, 1e-20))).toFixed(2), frecuenciaDominanteHz: Math.round(maxK * sr / N), bandasDb: bandas };
}
// Mezcla el proyecto dado de ini a fin (negras) y devuelve un AudioBuffer, con el motor que esté en uso
async function iaMezclar(P, ini, fin) {
  if (!motorEsNativo()) return mezclar(P, A.bufs, A.proc, A.ctx.sampleRate, ini, fin);
  const f = await window.est.analisisRuta(), m = Object.create(A.motor); m.P = P; await m.exportar(ini, fin, f);
  const d = await window.est.analisisLeer(); if (!d) throw new Error('El motor no entregó la mezcla.'); return A.ctx.decodeAudioData(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength));
}
async function iaAnalizar(e) {
  if (A.grab) throw new Error('No se puede analizar durante una grabación.'); if (A.motor.sonando) stop();
  const total = finProyecto(A.P); if (total <= 0) throw new Error('El proyecto está vacío.');
  const ini = clamp(+e.desde || 0, 0, total), maxNegras = 90 * A.P.bpm / 60, fin = clamp(Number.isFinite(+e.hasta) && +e.hasta > ini ? +e.hasta : total, ini + 0.5, ini + maxNegras), seg = (fin - ini) * 60 / A.P.bpm;
  const refs = (Array.isArray(e.pistas) ? e.pistas : []).slice(0, 8), salida = { tramoNegras: [ini, +fin.toFixed(2)], segundos: +seg.toFixed(1), nota: 'Niveles en dBFS. Bandas: energía RMS por banda. anchuraDb: lados respecto al centro (muy negativo = casi mono). correlacion: 1 mono, 0 muy ancho, negativo = problemas de fase.', medidas: {} };
  estado('Analizando el sonido…');
  try {
    if (!refs.length) salida.medidas['mezcla completa'] = iaMedir(await iaMezclar(JSON.parse(JSON.stringify(A.P)), ini, fin), 0, seg);
    for (const r of refs) { const t = iaPista(r), P = JSON.parse(JSON.stringify(A.P)); for (const x of [...P.pistas, ...(P.rack || [])]) { x.solo = x.id === t.id; if (x.id === t.id) x.mute = false; } salida.medidas[t.nombre] = iaMedir(await iaMezclar(P, ini, fin), 0, seg); }
  } finally { estado(''); if (motorEsNativo()) A.motor.enviar(); }
  return salida;
}
const IA_SISTEMA = () => `Eres el asistente de Studio, una estación de audio digital (DAW) parecida a Cubase. Hablas siempre en español, con respuestas muy cortas y directas.
Ayudas con producción musical, mezcla y uso de Studio. Puedes actuar sobre el proyecto con las herramientas: úsalas cuando el usuario pida un cambio, sin pedir permiso para cambios simples. Para consultas, responde sin herramientas.
Antes de aconsejar sobre la mezcla (EQ, compresión, niveles, choques entre instrumentos), mide con analizar_sonido: no opines a ciegas. Compara pistas que comparten zona (bombo y bajo, voz y guitarras) y la mezcla completa. Explica lo que ves con números y aplica los cambios si el usuario los pidió.\nReferencia: si el usuario quiere acercar la mezcla a una canción, carga la referencia (o usa la pista que la contiene), compara, mide las pistas, ajusta niveles, EQ, compresión y panorama, y vuelve a comparar. Es una premezcla: di qué diferencias quedan. No igualarás un máster comercial solo con la mezcla; dilo si la diferencia es de volumen o de cresta.\nInstrumentos con IA (generar_instrumento): tú escribes el prompt del modelo, y de él depende todo. Convierte la petición del usuario en una descripción en inglés, concreta y técnica: instrumento exacto y modelo o tipo (por ejemplo «Fender Telecaster through a Vox AC30»), técnica de ejecución, papel en el arreglo, patrón rítmico, registro, dinámica, efectos (reverb, delay, chorus, saturación), carácter de la grabación y de la mezcla, época y género. Si el usuario nombra un artista o una canción como referencia, NO pongas solo el nombre: describe con detalle la sonoridad de ese artista para ese instrumento (timbres, efectos característicos, forma de tocar, producción) y añade el nombre como apoyo. Incluye tempo, tonalidad y compás del proyecto. Describe un solo instrumento, sin voz salvo que se pida. Después de generar, di al usuario en una frase qué descripción usaste y ofrece otra variante.
Borra pistas solo con una petición clara. Para importar y exportar, el usuario elige el archivo en un diálogo de Studio. No puedes ajustar los parámetros internos de un plugin VST: abre su ventana.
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
        try { if (!tocado && !IA_SIN_CAMBIO.has(u.name)) { antes(); tocado = true; } const res = await iaEjecutar(u.name, u.input || {}); if (!IA_SIN_CAMBIO.has(u.name)) cambios = true; hecho.push(res); resultados.push({ type: 'tool_result', tool_use_id: u.id, content: res }); }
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
    if (!IA.vista.length) lista.append(el('div', { class: 'iaVacio', text: 'Soy tu asistente. Veo el proyecto y puedo cambiar pistas, mezcla, efectos, EQ, notas y tempo. También grabo, importo, exporto, cargo plugins VST, lanzo el Separador, mido el espectro, comparo la mezcla con una canción de referencia y creo pistas de instrumentos con IA local. Cada cambio se deshace con Ctrl+Z.' }));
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
