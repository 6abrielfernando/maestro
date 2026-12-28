// Asistente IA: un chat dentro de Studio que habla con Claude por la API, con la clave del usuario.
// La clave se guarda cifrada en el proceso principal: esta ventana nunca la ve.
// El asistente ve un resumen del proyecto y puede actuar con herramientas (pistas, mezcla, efectos, EQ, notas, tempo). Cada turno se deshace con Ctrl+Z.
const IA = { mensajes: [], ocupado: false, vista: [], ref: null, seleccion: null, pintar: null };   // ref: canción de referencia cargada { nombre, buf, medida, bpm }
const IA_SIN_CAMBIO = new Set(['transporte', 'listar_plugins', 'ver_parametros_vst', 'leer_notas', 'ver_ficha_plugin', 'guardar_ficha_plugin', 'analizar_sonido', 'exportar_mezcla', 'grabar', 'importar', 'cargar_referencia', 'comparar_con_referencia', 'separar_pistas', 'audio_a_midi']);   // generar_audio y generar_con_yue2 sí cambian el proyecto
window.est.al('gen', (e) => estado(e.texto ? 'IA: ' + e.texto : ''));   // no tocan el proyecto, o guardan su propio paso de deshacer
const IA_HERRAMIENTAS = [
  { name: 'crear_pista', description: 'Crea una pista. tipo: audio, inst (instrumento), fx (canal de efecto) o grupo. Para inst, "instrumento" elige el sonido propio de Studio.', input_schema: { type: 'object', properties: { tipo: { type: 'string', enum: ['audio', 'inst', 'fx', 'grupo'] }, nombre: { type: 'string' }, instrumento: { type: 'string', enum: ['Piano eléctrico', 'Bajo', 'Pad', 'Solista', 'Órgano', 'Cuerdas', 'Batería', 'Pads'], description: 'Pads = sampler de 16 muestras que el usuario carga arrastrando audios' }, efecto: { type: 'string', enum: ['comp', 'reverb', 'delay', 'sat', 'filtro', 'gan'], description: 'Solo para tipo fx' } }, required: ['tipo'] } },
  { name: 'ajustar_pista', description: 'Cambia datos de una pista: volumen en dB (-60 a 6), panorama (-1 izquierda a 1 derecha), mute, solo, nombre, instrumento propio o salida (id de un grupo o "master").', input_schema: { type: 'object', properties: { pista: { type: 'string', description: 'id o nombre de la pista' }, vol: { type: 'number' }, pan: { type: 'number' }, mute: { type: 'boolean' }, solo: { type: 'boolean' }, nombre: { type: 'string' }, instrumento: { type: 'string' }, salida: { type: 'string' } }, required: ['pista'] } },
  { name: 'poner_efecto', description: 'Pone o cambia un efecto propio de Studio en una ranura de inserción (0 a 3; sin ranura, la primera libre o la que ya tiene ese efecto). Parámetros: comp {umbral dB -60..0, ratio 1..20, ataque s 0.001..0.2, relajacion s 0.02..1, ganancia dB 0..24}; reverb {mezcla 0..1, decaimiento s 0.2..8, predelay s 0..0.15, brillo Hz 1000..16000}; delay {mezcla 0..1, tiempo en negras 0.125..2, realim 0..0.9, tono Hz 500..16000}; sat {cantidad 0..1, salida dB -24..12}; filtro {corte Hz 30..18000, reson 0.3..15, tipo 0 paso bajo / 1 paso alto / 2 paso banda}; gan {ganancia dB -24..24}; dineq (EQ dinámico y de-esser: baja una zona solo cuando sobresale; ideal para voces) con 4 bandas y el número de banda detrás de cada nombre, por ejemplo f3: on 0/1, tipo 0 campana / 1 estante de agudos / 2 estante de graves, f Hz, q 0.2..12, umbral dB (con rel 1 es cuánto sobresale la zona frente al resto, normal -4..-14; con rel 0 es nivel absoluto, normal -45..-20), int 0..1 intensidad, rango dB 0..24 tope de bajada, ataque s, relajacion s, rel 0/1. De fábrica solo está encendida la banda 3: sibilancia en 7 kHz.', input_schema: { type: 'object', properties: { pista: { type: 'string' }, efecto: { type: 'string', enum: ['comp', 'reverb', 'delay', 'sat', 'filtro', 'gan', 'dineq'] }, ranura: { type: 'integer' }, parametros: { type: 'object' }, activo: { type: 'boolean' } }, required: ['pista', 'efecto'] } },
  { name: 'quitar_efecto', description: 'Quita el efecto de una ranura de inserción (0 a 3).', input_schema: { type: 'object', properties: { pista: { type: 'string' }, ranura: { type: 'integer' } }, required: ['pista', 'ranura'] } },
  { name: 'ajustar_eq', description: 'Ajusta una banda del EQ del canal. Bandas: 0 corte de graves, 1 estante de graves, 2 y 3 campana, 4 estante de agudos, 5 corte de agudos. f en Hz, g en dB (-18 a 18), q (0.3 a 10).', input_schema: { type: 'object', properties: { pista: { type: 'string' }, banda: { type: 'integer' }, f: { type: 'number' }, g: { type: 'number' }, q: { type: 'number' }, activa: { type: 'boolean' } }, required: ['pista', 'banda'] } },
  { name: 'escribir_notas', description: 'Crea un evento MIDI con notas en una pista de instrumento. inicio y duracion del evento en negras desde el principio del proyecto. Cada nota: t (inicio en negras desde el inicio del evento), d (duración en negras), n (nota MIDI 0-127; 60 = do central), v (fuerza 1-127). Batería General MIDI: 36 bombo, 38 caja, 42 charles cerrado, 46 charles abierto, 49 plato, 51 ride, 41-50 timbales.', input_schema: { type: 'object', properties: { pista: { type: 'string' }, inicio: { type: 'number' }, duracion: { type: 'number' }, notas: { type: 'array', items: { type: 'object', properties: { t: { type: 'number' }, d: { type: 'number' }, n: { type: 'integer' }, v: { type: 'integer' } }, required: ['t', 'd', 'n'] } } }, required: ['pista', 'inicio', 'notas'] } },
  { name: 'leer_notas', description: 'Devuelve las notas de un evento MIDI de una pista de instrumento (t y d en negras desde el inicio del evento, n nota MIDI, v fuerza) y, aparte, las teclas de articulación ya puestas. Úsalo antes de articular o de retocar una línea. evento: índice por orden de tiempo; sin él, el evento seleccionado o el último.', input_schema: { type: 'object', properties: { pista: { type: 'string' }, evento: { type: 'integer' } }, required: ['pista'] } },
  { name: 'limpiar_midi', description: 'Corrige errores típicos de una transcripción de audio a MIDI en un evento, sin tocar las teclas de articulación. monofonico: true deja una sola nota a la vez (bajo, voz, vientos): recorta cada nota donde empieza la siguiente y, si dos empiezan a la vez, se queda con una según «prioridad» (grave, aguda o fuerte; en un bajo, grave). duracion_minima (negras) y fuerza_minima quitan notas basura. rango [min, max] quita notas fuera del registro del instrumento. unir: une notas iguales separadas por menos de ese hueco (negras). cuantizar: ajusta los inicios a esa rejilla (negras; 0.25 = semicorchea). transportar: sube o baja todas las notas esos semitonos ANTES de todo lo demás (12 = una octava arriba); úsalo cuando la ficha del instrumento diga que se toca en otra octava. Devuelve cuántas notas cambió.', input_schema: { type: 'object', properties: { pista: { type: 'string' }, evento: { type: 'integer' }, transportar: { type: 'integer' }, monofonico: { type: 'boolean' }, prioridad: { type: 'string', enum: ['grave', 'aguda', 'fuerte'] }, duracion_minima: { type: 'number' }, fuerza_minima: { type: 'integer' }, rango: { type: 'array', items: { type: 'integer' } }, unir: { type: 'number' }, cuantizar: { type: 'number' } }, required: ['pista'] } },
  { name: 'reemplazar_notas', description: 'Sustituye las notas de un evento MIDI existente por las que mandes (mismo formato que escribir_notas), conservando las teclas de articulación. Para correcciones a mano: una nota equivocada, un ritmo mal transcrito. Lee antes las notas con leer_notas y devuelve la lista completa corregida.', input_schema: { type: 'object', properties: { pista: { type: 'string' }, evento: { type: 'integer' }, notas: { type: 'array', items: { type: 'object', properties: { t: { type: 'number' }, d: { type: 'number' }, n: { type: 'integer' }, v: { type: 'integer' } }, required: ['t', 'd', 'n'] } } }, required: ['pista', 'notas'] } },
  { name: 'ver_ficha_plugin', description: 'Lee la ficha de un instrumento VST: qué nota activa cada articulación (slide, legato, nota fantasma…), cómo usarla y notas sobre su sonido. Da el nombre del plugin o el de una pista que lo tenga cargado. Léela siempre antes de articular.', input_schema: { type: 'object', properties: { plugin: { type: 'string' }, pista: { type: 'string' } } } },
  { name: 'guardar_ficha_plugin', description: 'Crea o corrige la ficha de un plugin con lo que el usuario enseña o lo que compruebes. Solo cambia lo que mandes: «articulaciones» sustituye o añade por nombre (pon nota: null para quitar una); «notas» y «sonido» sustituyen el texto; «receta» añade un ajuste con nombre. La ficha se guarda para todos los proyectos.', input_schema: { type: 'object', properties: { plugin: { type: 'string' }, fabricante: { type: 'string' }, notas: { type: 'string' }, sonido: { type: 'string' }, articulaciones: { type: 'array', items: { type: 'object', properties: { nombre: { type: 'string' }, nota: { type: ['integer', 'null'] }, modo: { type: 'string', enum: ['pulsar', 'mantener'] }, uso: { type: 'string' } }, required: ['nombre'] } }, receta: { type: 'object', properties: { nombre: { type: 'string' }, texto: { type: 'string' } }, required: ['nombre', 'texto'] } }, required: ['plugin'] } },
  { name: 'articular', description: 'Pone articulaciones en una línea MIDI: añade al evento las teclas de articulación de la ficha del instrumento. Cada marca lleva «articulacion» (nombre de la ficha), «t» (negras desde el inicio del evento) y «d» (duración en negras; obligatoria en las de modo «mantener»). limpiar: true quita antes las articulaciones que ya hubiera. Lee antes la ficha (ver_ficha_plugin) y las notas (leer_notas), y coloca cada marca según el «uso» de la ficha.', input_schema: { type: 'object', properties: { pista: { type: 'string' }, evento: { type: 'integer' }, limpiar: { type: 'boolean' }, marcas: { type: 'array', items: { type: 'object', properties: { articulacion: { type: 'string' }, t: { type: 'number' }, d: { type: 'number' } }, required: ['articulacion', 't'] } } }, required: ['pista', 'marcas'] } },
  { name: 'poner_tempo', description: 'Cambia el tempo del proyecto (BPM) y, si se da, el compás.', input_schema: { type: 'object', properties: { bpm: { type: 'number' }, numerador: { type: 'integer' }, denominador: { type: 'integer' } }, required: ['bpm'] } },
  { name: 'borrar_pista', description: 'Suprime una pista con sus eventos. Úsala solo si el usuario lo pide de forma clara.', input_schema: { type: 'object', properties: { pista: { type: 'string' } }, required: ['pista'] } },
  { name: 'grabar', description: 'Empieza o para una grabación. Al empezar, arma la pista indicada (audio: graba la entrada de la tarjeta; instrumento: graba el teclado MIDI) y graba desde el cursor.', input_schema: { type: 'object', properties: { accion: { type: 'string', enum: ['empezar', 'parar'] }, pista: { type: 'string' } }, required: ['accion'] } },
  { name: 'listar_plugins', description: 'Lista los plugins VST instalados que Studio conoce. tipo: instrumentos o efectos. filtro: texto del nombre o del fabricante.', input_schema: { type: 'object', properties: { tipo: { type: 'string', enum: ['instrumentos', 'efectos'] }, filtro: { type: 'string' } }, required: ['tipo'] } },
  { name: 'cargar_vst', description: 'Carga un plugin VST en una pista. Un instrumento VST va en una pista de instrumento y sustituye su sonido. Un efecto VST va en una ranura de inserción (0 a 3; sin ranura, la primera libre). plugin: nombre exacto o parcial; usa listar_plugins si dudas. abrir: muestra la ventana del plugin.', input_schema: { type: 'object', properties: { pista: { type: 'string' }, plugin: { type: 'string' }, ranura: { type: 'integer' }, abrir: { type: 'boolean' } }, required: ['pista', 'plugin'] } },
  { name: 'ver_parametros_vst', description: 'Lee los parámetros de un plugin VST ya cargado en una pista: índice, nombre, valor actual (texto y número de 0 a 1). Úsalo antes de ajustar_vst. ranura: 0 a 3 para un efecto de inserción, -1 para el instrumento; sin ranura, el instrumento de la pista o su primer efecto VST. filtro: texto del nombre del parámetro (los plugins grandes tienen cientos).', input_schema: { type: 'object', properties: { pista: { type: 'string' }, ranura: { type: 'integer' }, filtro: { type: 'string' } }, required: ['pista'] } },
  { name: 'ajustar_vst', description: 'Cambia parámetros de un plugin VST cargado. Cada cambio lleva «parametro» (nombre o índice, de ver_parametros_vst) y «valor» (número de 0 a 1, normalizado) o «texto» (el valor como lo muestra el plugin, p. ej. "-12 dB", "250 ms", "On"). Devuelve cómo quedó cada parámetro: comprueba el texto devuelto y corrige si no es lo que querías.', input_schema: { type: 'object', properties: { pista: { type: 'string' }, ranura: { type: 'integer' }, cambios: { type: 'array', items: { type: 'object', properties: { parametro: { type: ['string', 'integer'] }, valor: { type: 'number' }, texto: { type: 'string' } }, required: ['parametro'] } } }, required: ['pista', 'cambios'] } },
  { name: 'exportar_mezcla', description: 'Exporta la mezcla a un archivo WAV. Studio muestra al usuario el diálogo para elegir dónde guardarlo. rango: todo o localizadores.', input_schema: { type: 'object', properties: { rango: { type: 'string', enum: ['todo', 'localizadores'] } } } },
  { name: 'importar', description: 'Abre el selector de archivos para que el usuario elija audio o MIDI, y lo importa. El audio va a la pista indicada (o a pistas nuevas) en la posición «inicio» en negras (por defecto, el cursor).', input_schema: { type: 'object', properties: { tipo: { type: 'string', enum: ['audio', 'midi'] }, pista: { type: 'string' }, inicio: { type: 'number' } }, required: ['tipo'] } },
  { name: 'analizar_sonido', description: 'Mide el sonido real de una o varias pistas (cada una sola, con sus efectos y EQ) o de la mezcla completa. Devuelve por cada una: pico y RMS en dBFS, factor de cresta, anchura estéreo, correlación y el nivel por bandas de frecuencia en dB. Úsala antes de proponer cambios de EQ, compresión o niveles, y para buscar choques entre pistas en la misma banda. pistas: lista de ids o nombres; vacía o ausente = mezcla completa. desde y hasta en negras (por defecto todo el proyecto, máximo 90 segundos).', input_schema: { type: 'object', properties: { pistas: { type: 'array', items: { type: 'string' } }, desde: { type: 'number' }, hasta: { type: 'number' } } } },
  { name: 'cargar_referencia', description: 'Abre el selector de archivos para que el usuario elija una canción de referencia (no entra en el proyecto). Devuelve sus medidas: niveles, estéreo, bandas y tempo. La referencia queda cargada para comparar.', input_schema: { type: 'object', properties: {} } },
  { name: 'comparar_con_referencia', description: 'Compara la mezcla actual con la referencia. La referencia es la canción cargada con cargar_referencia o, si se da «pista», una pista del proyecto que contiene la referencia (por ejemplo algo grabado con loopback); esa pista se excluye de la mezcla medida. Devuelve las medidas de ambas y, por banda, cuántos dB le sobran (+) o le faltan (-) a la mezcla frente a la referencia, con los niveles igualados. Úsala para acercar la mezcla a la referencia: después mide las pistas, ajusta y vuelve a comparar.', input_schema: { type: 'object', properties: { pista: { type: 'string' }, desde: { type: 'number' }, hasta: { type: 'number' } } } },
  { name: 'separar_pistas', description: 'Lanza el Separador (IA local) sobre el primer evento de audio de una pista: lo separa en pistas nuevas dentro de una carpeta. modo: 6 = voz, batería, bajo, guitarra, piano y otros; voz = además voz principal y coros; todo = además batería por piezas. Tarda uno o dos minutos y sigue en segundo plano: avisa al usuario y no esperes el resultado.', input_schema: { type: 'object', properties: { pista: { type: 'string' }, modo: { type: 'string', enum: ['6', 'voz', 'todo'] } }, required: ['pista'] } },
  { name: 'audio_a_midi', description: 'Lanza la conversión a MIDI (IA local) del audio de una pista. Sin tramo: el primer evento de audio. Con desde y hasta (en negras), o con selección mágica: solo ese tramo, de cualquier pista que suene. Crea una pista de instrumento con las notas. Sigue en segundo plano.', input_schema: { type: 'object', properties: { pista: { type: 'string' }, desde: { type: 'number' }, hasta: { type: 'number' } }, required: ['pista'] } },
  { name: 'generar_audio', description: 'Genera audio y lo coloca en el proyecto. Usa el generador por defecto del usuario: normalmente Lyria 4 de Google (en la nube, 0,10 $ por petición; un instrumento sobre lo que suena son dos peticiones), o ACE-Step 1.5 (local, gratis). No rellenes «motor» salvo que el usuario pida un modelo concreto. Lyria 4 no admite voces: ni genera pistas de voz aquí ni acepta voces en el audio que escucha; con voces, usa ACE-Step. Tarda de uno a varios minutos. Cinco modos. «retocar» (solo Lyria 4): cambia UNA cosa dentro de una región y deja el resto igual; pide «cambio» en inglés («replace the snare fill with a tom roll», «make the guitar play arpeggios instead of strumming») y la región en desde/hasta. «aislar» (solo Lyria 4): separa instrumentos de la mezcla o de la pista «fuente»; lista en «instrumentos» los que quieras, en inglés; cada uno es una petición de 0,10 $ y va a su propia pista. Para separar una canción entera gratis sigue existiendo separar_pistas (modelo local): ofrécelo si son muchos instrumentos. «instrumento»: crea la parte de UN instrumento que encaja con lo que suena en ese tramo (el modelo escucha la mezcla); con el proyecto en silencio, genera desde cero. «version»: convierte el fragmento que suena (la mezcla, o la pista «fuente») en otra versión con otro estilo o instrumentación, conservando melodía, armonía y estructura (por ejemplo, cover instrumental big band). «reinterpretar»: vuelve a tocar el audio de la pista «fuente» en ese tramo con el mismo sonido pero otra interpretación, y sustituye la región. Tú no escribes el prompt final: rellenas «ficha» con campos en INGLÉS y Studio lo compone. Cada campo debe ser concreto y técnico, sin adjetivos vacíos. tonalidad en inglés («C minor»); dedúcela de las notas del proyecto o pregúntala.', input_schema: { type: 'object', properties: {
      modo: { type: 'string', enum: ['instrumento', 'version', 'reinterpretar', 'retocar', 'aislar'] },
      destino: { type: 'string', enum: ['nueva', 'sustituir'], description: 'Dónde va el resultado. No lo rellenes salvo que el usuario lo diga. Por defecto: aislar, instrumento y version van a una pista NUEVA; retocar y reinterpretar SUSTITUYEN la región (lo anterior baja a una capa).' },
      cambio: { type: 'string', description: 'Solo modo retocar. En inglés: qué cambia dentro de la región. Una sola cosa, concreta.' },
      instrumentos: { type: 'array', items: { type: 'string' }, description: 'Solo modo aislar. En inglés: «bass», «drums», «electric guitar», «piano»… Máximo 6.' },
      motor: { type: 'string', enum: ['lyria', 'acestep'], description: 'Solo si el usuario pide un modelo concreto. Por defecto, el elegido en los ajustes.' },
      instrumento: { type: 'string', enum: ['drums', 'bass', 'guitar', 'keyboard', 'synth', 'strings', 'brass', 'woodwinds', 'percussion', 'fx', 'vocals', 'backing_vocals'], description: 'Familia del instrumento. Obligatorio en modo instrumento.' },
      ficha: { type: 'object', description: 'Campos en inglés que describen el resultado.', properties: {
        genero_y_epoca: { type: 'string', description: 'Género, subgénero y época. Ej.: "2000s British alternative rock, stadium anthem".' },
        instrumentos: { type: 'string', description: 'Instrumento exacto con modelo o tipo y cadena de señal. Ej.: "Fender Telecaster, bridge pickup, into a Vox AC30 at edge of breakup". En modo version: la instrumentación completa del arreglo.' },
        interpretacion: { type: 'string', description: 'Técnica y forma de tocar. Ej.: "picked eighth-note arpeggios, palm-muted in verses, open ringing strings".' },
        papel_y_patron: { type: 'string', description: 'Papel en el arreglo y patrón rítmico o melódico. Ej.: "rhythmic bed doubling the chord roots, dotted-eighth motif answering the vocal".' },
        registro_y_dinamica: { type: 'string', description: 'Registro, densidad y evolución dinámica. Ej.: "mid-high register, sparse at first, builds to full strumming".' },
        efectos: { type: 'string', description: 'Efectos y su ajuste. Ej.: "dotted-eighth delay with 35% feedback, long plate reverb, light chorus".' },
        produccion: { type: 'string', description: 'Carácter de grabación y mezcla. Ej.: "wide stereo, bright and polished, tight low end, modern studio".' },
        referencia_sonora: { type: 'string', description: 'Artista, banda o canción de referencia, si el usuario la dio. Solo nombres. ACE-Step la usa. A Lyria 4 NO se le envía: Google bloquea la petición si ve nombres propios. Por eso, cuando haya una referencia, TRADUCE su sonido a los demás campos con rasgos concretos (época, instrumentos y modelos, técnica, afinación, tempo, producción, efectos) y NO escribas el nombre del artista, de la banda, de la canción ni del disco en ningún otro campo, ni en «cambio».' },
        evitar: { type: 'string', description: 'Lo que no debe aparecer. Ej.: "no distortion, no vocals, no drums".' } }, required: ['genero_y_epoca', 'instrumentos', 'interpretacion', 'produccion'] },
      tonalidad: { type: 'string' }, desde: { type: 'number', description: 'En negras. Por defecto, la selección mágica.' }, hasta: { type: 'number' },
      fuente: { type: 'string', description: 'Pista de origen (id o nombre). En version: opcional, por defecto la mezcla. En reinterpretar: por defecto la pista de la selección.' },
      fidelidad: { type: 'number', description: 'Solo version y reinterpretar. De 0.2 (muy libre) a 1 (muy fiel al original). Por defecto 0.7 en version y 0.85 en reinterpretar.' },
      nombre: { type: 'string', description: 'Nombre de la pista nueva, en español.' } }, required: ['modo'] } },
  { name: 'generar_con_yue2', description: 'Genera audio con YuE2, el segundo modelo local (solo PC con NVIDIA). Sirve para dos cosas que ACE-Step no hace: (1) INTERPRETAR UNA MELODÍA ESCRITA: toma las notas de una pista de instrumento del proyecto («pista_notas»), con acordes opcionales, y las toca con el sonido descrito en «estilo»; (2) CANCIÓN COMPLETA con voz a partir de «estilo» y «letra», o pieza instrumental completa desde cero. YuE2 NO escucha la mezcla ni entrega un instrumento aislado garantizado: da una mezcla completa. Para un instrumento solo, describe en «estilo» un único instrumento sin acompañamiento. Para añadir un instrumento que encaje con lo que suena, usa generar_audio. estilo: en inglés, una línea con género, instrumentos, carácter y tempo (para canción: también idioma y tipo de voz). letra: con etiquetas [Verse], [Chorus]…; vacía para instrumental. acordes: uno por compás, en cifrado americano (C, Am, F#m7, G7, Bbmaj7…); opcional. Tarda varios minutos y la duración no es exacta.', input_schema: { type: 'object', properties: {
      estilo: { type: 'string' }, letra: { type: 'string' }, instrumental: { type: 'boolean', description: 'true = sin voz. Obligatorio true cuando se usa pista_notas.' },
      pista_notas: { type: 'string', description: 'Pista de instrumento cuyas notas son la melodía que hay que tocar.' }, acordes: { type: 'array', items: { type: 'string' } },
      tonalidad: { type: 'string', description: 'En inglés, p. ej. "C minor". Necesaria con pista_notas.' }, desde: { type: 'number' }, hasta: { type: 'number' }, nombre: { type: 'string' } }, required: ['estilo', 'instrumental'] } },
  { name: 'transporte', description: 'Reproduce, para o mueve el cursor. posicion en negras.', input_schema: { type: 'object', properties: { accion: { type: 'string', enum: ['reproducir', 'parar', 'ir'] }, posicion: { type: 'number' } }, required: ['accion'] } },
];
const iaSel = () => (A.magia ? IA.seleccion : null);   // la selección mágica vale mientras siga dibujada
/** Eventos seleccionados en el arreglo. Si los hay (y no hay selección mágica ni tramo o pista indicados a mano), la petición se basa SOLO en ellos:
 *  su tramo, y una mezcla en la que solo suenan esos eventos. Sin eventos seleccionados, vale todo lo que suena. */
function iaEventosSel(e = {}) {
  if (iaSel() || e.fuente || Number.isFinite(+e.desde) || !A.selClips?.size) return null;
  const el = []; for (const t of A.P.pistas) for (const c of t.clips) if (A.selClips.has(c.id)) el.push({ t, c }); if (!el.length) return null;
  const ini = Math.min(...el.map((x) => x.c.ini)), fin = Math.max(...el.map((x) => x.c.ini + largoClip(x.t, x.c))), pistas = [...new Set(el.map((x) => x.t))];
  const P = JSON.parse(JSON.stringify(A.P)); for (const t of [...P.pistas, ...(P.rack || [])]) { t.solo = false; if (t.clips) { t.clips = t.clips.filter((c) => A.selClips.has(c.id)); if (t.clips.length) t.mute = false; } }
  return { ini, fin, P, pista: pistas.length === 1 ? pistas[0] : null, n: el.length, nombres: el.slice(0, 4).map((x) => x.c.nombre || x.t.nombre) };
}
// Resumen del proyecto que ve el asistente en cada mensaje
function iaResumen() {
  const P = A.P; if (!P) return { proyecto: null };
  const pista = (t) => ({ id: t.id, nombre: t.nombre, tipo: t.tipo, ...(t.congelado ? { congelada: true } : {}), vol: +(+t.vol).toFixed(1), pan: +(+t.pan).toFixed(2), ...(t.mute ? { mute: true } : {}), ...(t.solo ? { solo: true } : {}), ...(t.out && t.out !== 'master' ? { salida: t.out } : {}),
    ...(t.tipo === 'inst' ? { instrumento: t.rack ? 'VST del rack' : t.vsti ? 'VST ' + t.vsti.nombre : t.inst, ...(esPads(t) ? { pads: iaPadsResumen(t) } : {}) } : {}), ...(t.vsti && t.tipo === 'rack' ? { vst: t.vsti.nombre } : {}),
    efectos: (t.inserts || []).map((x, i) => (x ? { ranura: i, efecto: x.tipo === 'vst' ? 'VST ' + (x.nombre || '') : x.tipo, ...(x.on === false ? { apagado: true } : {}), ...(x.tipo !== 'vst' ? { p: x.p } : {}) } : null)).filter(Boolean),
    eq: (t.eq?.bandas || []).map((b, i) => (b.on && (b.g || b.tipo === 'highpass' || b.tipo === 'lowpass') ? { banda: i, f: b.f, g: b.g, q: b.q } : null)).filter(Boolean),
    eventos: (t.clips || []).map((c) => (t.tipo === 'audio' ? { inicio: +c.ini.toFixed(2), segundos: +(+c.dur).toFixed(2), archivo: c.archivo } : { inicio: c.ini, negras: c.len, notas: c.notas?.length || 0 })).slice(0, 24) });
  return { nombre: P.nombre, bpm: P.bpm, compas: P.compas.join('/'), negrasPorCompas: P.compas[0] * 4 / P.compas[1], cursorEnNegras: +(+A.cursor || 0).toFixed(2), eventosSeleccionados: (() => { const v = iaEventosSel(); return v ? { cuantos: v.n, nombres: v.nombres, pista: v.pista?.nombre || 'varias', desdeNegra: +v.ini.toFixed(2), hastaNegra: +v.fin.toFixed(2) } : null; })(), pistaSeleccionada: A.selPista || null, ...(iaSel() ? { seleccionMagica: iaSel() } : {}), motor: motorEsNativo() ? 'nativo' : 'interno', pistas: P.pistas.filter((t) => t.tipo !== 'carpeta').map(pista), rack: (P.rack || []).map(pista), masterVol: P.master.vol };
}
// ---------- fichas de plugin: lo que el asistente sabe de cada instrumento ----------
// Una ficha dice cómo se toca un instrumento (qué nota activa cada articulación) y qué conviene saber de su sonido.
// Las de serie van aquí; lo que el usuario enseña se guarda en los ajustes y manda sobre lo de serie.
const IA_FICHAS_BASE = {
  ezbass: { plugin: 'EZbass', fabricante: 'Toontrack',
    notas: 'Bajo eléctrico. Las articulaciones se activan con notas graves (teclas de articulación) puestas en el mismo evento MIDI. Números de nota MIDI con do central = 60. '
      + 'REGISTRO, MUY IMPORTANTE: las teclas de articulación ocupan las notas 14 a 32, justo donde cae la altura real de un bajo (Mi grave real = nota 28). Como muchos bajos virtuales, EZbass se toca una octava por encima de como suena: el Mi grave de la cuarta cuerda es la nota 40, y las notas que se tocan van de la 35 hacia arriba. '
      + 'Una transcripción de audio (audio_a_midi) da alturas reales: sus notas graves caen sobre las teclas de articulación y disparan slides, legatos o notas fantasma falsos. NO las borres: súbelas una octava con limpiar_midi (transportar: 12) antes de limpiar o articular. Si el usuario dice que así suena una octava alta, avísale de que compruebe la octava en EZbass y corrige esta ficha. Este dato del registro está sin confirmar en la versión del usuario. '
      + 'Fuente: ayuda de EZbass 1.0.8 («Key switch layout»). En versiones posteriores algunas teclas pueden cambiar: si una articulación no suena, pide al usuario que mire Help > Key switch layout y corrige la ficha. '
      + 'Un usuario de la versión 1.2 anotó estas otras, sin confirmar: 14 dedo índice, 15 mano percusiva, 16 nota fantasma, 17 slide abajo, 19 slide arriba, 20 tapping, 22 armónico, 23 slap (pop con fuerza de 120 o más), 25 dedo medio. '
      + 'Controladores sin confirmar: CC64 dejar sonar, CC67 cantidad de apagado. Studio aún no escribe controladores dentro de un evento.',
    articulaciones: [
      { nombre: 'legato', nota: 32, modo: 'mantener', uso: 'Hammer-on y pull-off. Mantén la tecla durante el pasaje; las notas deben solaparse un poco o ir pegadas. Suena bien entre notas vecinas de la misma cuerda (1 o 2 semitonos).' },
      { nombre: 'slide', nota: 30, modo: 'mantener', uso: 'Desliza la nota que suena hasta la siguiente nota. Pulsa la tecla mientras suena la nota de salida y mantenla hasta que empiece la de llegada. Las dos notas deben ir pegadas o solapadas.' },
      { nombre: 'slide arriba', nota: 31, modo: 'pulsar', uso: 'Desliza hacia arriba la nota que está sonando. Ponla hacia el final de una nota larga.' },
      { nombre: 'slide abajo', nota: 29, modo: 'pulsar', uso: 'Desliza hacia abajo la nota que está sonando. Típico al final de una frase.' },
      { nombre: 'nota fantasma', nota: 28, modo: 'pulsar', uso: 'Repite la última nota como nota fantasma (muy suave). La tecla hace sonar la nota: no pongas otra nota normal en ese instante.' },
      { nombre: 'apagado', nota: 27, modo: 'pulsar', uso: 'Repite la última nota como golpe apagado percusivo. La tecla hace sonar el golpe.' },
      { nombre: 'repetir', nota: 26, modo: 'pulsar', uso: 'Repite la última nota tocada. Sirve para corcheas o semicorcheas repetidas con ataque natural.' },
      { nombre: 'polifonia', nota: 21, modo: 'mantener', uso: 'Permite varias notas a la vez (acordes, dobles cuerdas) y desactiva el legato.' },
    ] },
};
const iaClaveFicha = (n) => String(n || '').toLowerCase().replace(/\.(dll|vst3?)$/i, '').replace(/[^a-z0-9]+/g, '');
function iaFicha(nombre) {
  const k = iaClaveFicha(nombre); if (!k) return null; const propias = A.aj.fichasPlugin || {};
  const cual = (o) => o[k] || Object.entries(o).find(([c]) => c.length > 2 && (k.includes(c) || c.includes(k)))?.[1];
  return cual(propias) || cual(IA_FICHAS_BASE) || null;
}
/** El plugin de instrumento de una pista (o de su hueco del rack), o nulo. */
function iaVstDePista(t) { if (t.rack) t = (A.P.rack || []).find((r) => r.id === t.rack) || t; return t.vsti?.nombre || null; }
function iaTextoFicha(f) {
  const base = IA_FICHAS_BASE[iaClaveFicha(f.plugin)], extra = base && base !== f && base.notas && base.notas !== f.notas ? `\nNotas de serie: ${base.notas}` : '';
  return `${f.plugin}${f.fabricante ? ' (' + f.fabricante + ')' : ''}\n${f.notas || ''}${extra}\nArticulaciones:\n` + (f.articulaciones || []).map((a) => `- ${a.nombre}: nota ${a.nota}, ${a.modo}. ${a.uso || ''}`).join('\n')
    + (f.sonido ? `\nSonido: ${f.sonido}` : '') + ((f.recetas || []).length ? '\nRecetas:\n' + f.recetas.map((r) => `- ${r.nombre}: ${r.texto}`).join('\n') : '');
}
/** El evento MIDI de una pista: por índice, el seleccionado, o el último. */
function iaEventoMidi(t, indice) {
  if (t.tipo !== 'inst') throw new Error('Esa pista no es de instrumento.'); const l = [...t.clips].sort((a, b) => a.ini - b.ini); if (!l.length) throw new Error(`«${t.nombre}» no tiene eventos MIDI.`);
  if (Number.isInteger(indice)) { if (!l[indice]) throw new Error(`«${t.nombre}» tiene ${l.length} eventos (índices de 0 a ${l.length - 1}).`); return l[indice]; }
  return l.find((c) => A.selClips.has(c.id)) || l[l.length - 1];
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
      if (typeof e.activo === 'boolean') t.inserts[i].on = e.activo; if (e.efecto === 'dineq' && !dqMotorVale()) return `«${t.nombre}», ranura ${i}: EQ dinámico puesto, pero el motor nativo ${A.motorVersion} no lo toca todavía: hace falta el ${DQ_MOTOR}. Díselo al usuario.`;
      return `«${t.nombre}», ranura ${i}: ${def.nombre} ${JSON.stringify(t.inserts[i].p)}.`; }
    case 'quitar_efecto': { const t = iaPista(e.pista), i = e.ranura | 0; if (!t.inserts[i]) throw new Error('Esa ranura está vacía.'); t.inserts[i] = null; return `«${t.nombre}»: ranura ${i} vacía.`; }
    case 'ajustar_eq': {
      const t = iaPista(e.pista), b = t.eq?.bandas?.[e.banda | 0]; if (!b) throw new Error('Banda de EQ no válida (0 a 5).');
      if (e.f != null) b.f = num(e.f, 20, 20000, b.f); if (e.g != null) b.g = num(e.g, -18, 18, b.g); if (e.q != null) b.q = num(e.q, 0.3, 10, b.q); b.on = typeof e.activa === 'boolean' ? e.activa : true; t.eq.on = true;
      return `«${t.nombre}», EQ banda ${e.banda | 0}: ${Math.round(b.f)} Hz, ${b.g} dB, Q ${b.q}${b.on ? '' : ' (apagada)'}.`; }
    case 'preparar_capas_pad': return await iaCapasPad(e);
    case 'bateria_desde_audio': return await iaBateriaDesdeAudio(e);
    case 'crear_sonidos_bateria': return await iaSonidosBateria(e);
    case 'escribir_notas': {
      const t = iaPista(e.pista); if (t.tipo !== 'inst') throw new Error('Las notas van en una pista de instrumento.');
      const notas = (Array.isArray(e.notas) ? e.notas : []).slice(0, 2000).map((n) => ({ t: num(n.t, 0, 100000, 0), d: num(n.d, 0.03, 1000, 0.5), n: Math.round(num(n.n, 0, 127, 60)), v: Math.round(num(n.v, 1, 127, 96)) }));
      if (!notas.length) throw new Error('No hay notas.');
      const fin = Math.max(...notas.map((n) => n.t + n.d)), len = Math.max(num(e.duracion, 0.25, 100000, 0), Math.ceil(fin)), ini = num(e.inicio, 0, 100000, 0);
      const nuevo = { id: uid(), ini, len, notas, mute: false }; t.clips.push(nuevo); A.selPista = t.id; A.selClips = new Set([nuevo.id]);   // queda seleccionado: lo siguiente que se pida va sobre él
      return `«${t.nombre}»: evento con ${notas.length} notas, de la negra ${ini} a la ${ini + len}.`; }
    case 'leer_notas': {
      const t = iaPista(e.pista), c = iaEventoMidi(t, e.evento), r = (x) => +(+x).toFixed(3), ns = [...(c.notas || [])].sort((a, b) => a.t - b.t);
      const normales = ns.filter((n) => !n.art), arts = ns.filter((n) => n.art), vst = iaVstDePista(t);
      return `«${t.nombre}»${vst ? ' (' + vst + ')' : ''}: evento que empieza en la negra ${c.ini} y dura ${c.len}. ${normales.length} notas [t, d, n, v]: ` + JSON.stringify(normales.slice(0, 500).map((n) => [r(n.t), r(n.d), n.n, n.v]))
        + (normales.length > 500 ? ' (solo las 500 primeras)' : '') + (arts.length ? `. Articulaciones ya puestas [nombre, t, d]: ` + JSON.stringify(arts.map((n) => [n.art, r(n.t), r(n.d)])) : '. Sin articulaciones.'); }
    case 'limpiar_midi': {
      const t = iaPista(e.pista), c = iaEventoMidi(t, e.evento), arts = (c.notas || []).filter((n) => n.art); let ns = (c.notas || []).filter((n) => !n.art).map((n) => ({ ...n })).sort((a, b) => a.t - b.t || a.n - b.n);
      const antesN = ns.length, st = { basura: 0, rango: 0, unidas: 0, simultaneas: 0, recortadas: 0, cuantizadas: 0 }, tr = Math.round(num(e.transportar, -48, 48, 0));
      if (tr) for (const n of ns) n.n = clamp(n.n + tr, 0, 127);
      const dMin = num(e.duracion_minima, 0, 4, 0), vMin = Math.round(num(e.fuerza_minima, 0, 127, 0)), rg = Array.isArray(e.rango) && e.rango.length === 2 ? [Math.min(...e.rango), Math.max(...e.rango)] : null;
      if (rg) { const k = ns.length; ns = ns.filter((n) => n.n >= rg[0] && n.n <= rg[1]); st.rango = k - ns.length; }
      if (dMin || vMin) { const k = ns.length; ns = ns.filter((n) => n.d >= dMin && n.v >= vMin); st.basura = k - ns.length; }
      if (+e.cuantizar > 0) { const q = num(e.cuantizar, 0.03125, 4, 0.25); for (const n of ns) { const nt = Math.max(0, Math.round(n.t / q) * q); if (Math.abs(nt - n.t) > 1e-6) { n.t = nt; st.cuantizadas++; } } ns.sort((a, b) => a.t - b.t || a.n - b.n); }
      if (+e.unir > 0) { const hueco = num(e.unir, 0, 2, 0.05), sal = []; for (const n of ns) { const u = [...sal].reverse().find((x) => x.n === n.n); if (u && n.t - (u.t + u.d) <= hueco && n.t >= u.t) { u.d = Math.max(u.d, n.t + n.d - u.t); u.v = Math.max(u.v, n.v); st.unidas++; } else sal.push(n); } ns = sal; }
      if (e.monofonico) {
        const pri = e.prioridad === 'aguda' ? (a, b) => b.n - a.n : e.prioridad === 'fuerte' ? (a, b) => b.v - a.v : (a, b) => a.n - b.n, sal = [];
        // 1) las que empiezan casi a la vez: queda una   2) cada nota acaba donde empieza la siguiente
        for (let i = 0; i < ns.length;) { let j = i; const grupo = []; while (j < ns.length && ns[j].t - ns[i].t < 0.04) grupo.push(ns[j++]); grupo.sort(pri); const g = grupo[0]; g.d = Math.max(...grupo.map((x) => x.t + x.d)) - g.t; st.simultaneas += grupo.length - 1; sal.push(g); i = j; }
        // dentro de un legato o un slide las notas deben ir pegadas; fuera, se deja un respiro mínimo
        const ligado = (x) => arts.some((a) => (a.art === 'legato' || a.art === 'slide') && a.t <= x + 0.02 && a.t + a.d >= x - 0.02);
        for (let i = 0; i < sal.length - 1; i++) { const a = sal[i], b = sal[i + 1], tope = b.t - (ligado(b.t) ? 0 : 0.01); if (a.t + a.d > b.t + 1e-6) { a.d = Math.max(0.03, tope - a.t); st.recortadas++; } }   // solo si se pisan de verdad; las que ya van pegadas se quedan como están
        ns = sal;
      }
      c.notas = [...ns, ...arts]; A.selPista = t.id; A.selClips = new Set([c.id]);
      const partes = [tr && `todo transportado ${tr > 0 ? '+' : ''}${tr} semitonos`, st.simultaneas && `${st.simultaneas} simultáneas quitadas`, st.recortadas && `${st.recortadas} recortadas para no solaparse`, st.basura && `${st.basura} demasiado cortas o flojas quitadas`, st.rango && `${st.rango} fuera de rango quitadas`, st.unidas && `${st.unidas} unidas`, st.cuantizadas && `${st.cuantizadas} cuantizadas`].filter(Boolean);
      let solapes = 0; { const o = [...ns].sort((a, b) => a.t - b.t); for (let i = 0; i < o.length - 1; i++) if (o[i].t + o[i].d > o[i + 1].t + 1e-6) solapes++; }
      return `«${t.nombre}»: de ${antesN} a ${ns.length} notas. ${partes.join(', ') || 'Nada que corregir'}. Solapes que quedan: ${solapes}.`; }
    case 'reemplazar_notas': {
      const t = iaPista(e.pista), c = iaEventoMidi(t, e.evento), arts = (c.notas || []).filter((n) => n.art), antesN = (c.notas || []).length - arts.length;
      const notas = (Array.isArray(e.notas) ? e.notas : []).slice(0, 2000).map((n) => ({ t: num(n.t, 0, 100000, 0), d: num(n.d, 0.03, 1000, 0.5), n: Math.round(num(n.n, 0, 127, 60)), v: Math.round(num(n.v, 1, 127, 96)) }));
      if (!notas.length) throw new Error('No hay notas.');
      c.notas = [...notas, ...arts]; c.len = Math.max(c.len, Math.ceil(Math.max(...c.notas.map((n) => n.t + n.d)))); A.selPista = t.id; A.selClips = new Set([c.id]);
      return `«${t.nombre}»: el evento pasa de ${antesN} a ${notas.length} notas${arts.length ? `; se conservan ${arts.length} articulaciones` : ''}.`; }
    case 'ver_ficha_plugin': {
      const nombrePlug = e.plugin || (e.pista ? iaVstDePista(iaPista(e.pista)) : null); if (!nombrePlug) throw new Error(e.pista ? 'Esa pista no tiene un instrumento VST cargado.' : 'Di el plugin o la pista.');
      const f = iaFicha(nombrePlug); if (!f) return `No hay ficha de «${nombrePlug}». Fichas: ${[...new Set([...Object.values(IA_FICHAS_BASE), ...Object.values(A.aj.fichasPlugin || {})].map((x) => x.plugin))].join(', ') || 'ninguna'}. Puedes crear una con guardar_ficha_plugin si el usuario te dice sus teclas de articulación.`;
      return iaTextoFicha(f); }
    case 'guardar_ficha_plugin': {
      const k = iaClaveFicha(e.plugin); if (!k) throw new Error('Falta el nombre del plugin.');
      const base = iaFicha(e.plugin), f = JSON.parse(JSON.stringify(base || { plugin: String(e.plugin).slice(0, 60), articulaciones: [] })); f.articulaciones ||= []; f.recetas ||= [];
      if (typeof e.fabricante === 'string') f.fabricante = e.fabricante.slice(0, 60); if (typeof e.notas === 'string') f.notas = e.notas.slice(0, 3000); if (typeof e.sonido === 'string') f.sonido = e.sonido.slice(0, 3000);
      for (const a of Array.isArray(e.articulaciones) ? e.articulaciones.slice(0, 60) : []) { const n = String(a.nombre || '').trim().toLowerCase().slice(0, 40); if (!n) continue; const i = f.articulaciones.findIndex((x) => x.nombre === n);
        if (a.nota === null) { if (i >= 0) f.articulaciones.splice(i, 1); continue; }
        const nota = Number.isFinite(+a.nota) && a.nota !== undefined ? clamp(Math.round(+a.nota), 0, 127) : f.articulaciones[i]?.nota; if (nota === undefined) continue;   // una articulación nueva necesita su nota
        const nueva = { nombre: n, nota, modo: a.modo === 'mantener' || a.modo === 'pulsar' ? a.modo : f.articulaciones[i]?.modo || 'pulsar', uso: typeof a.uso === 'string' ? a.uso.slice(0, 400) : f.articulaciones[i]?.uso || '' };
        if (i >= 0) f.articulaciones[i] = nueva; else f.articulaciones.push(nueva); }
      if (e.receta?.nombre) { const r = { nombre: String(e.receta.nombre).slice(0, 60), texto: String(e.receta.texto || '').slice(0, 1500) }, i = f.recetas.findIndex((x) => x.nombre === r.nombre); if (i >= 0) f.recetas[i] = r; else f.recetas.push(r); f.recetas = f.recetas.slice(-30); }
      A.aj = await window.est.ajustes({ fichasPlugin: { ...(A.aj.fichasPlugin || {}), [iaClaveFicha(f.plugin)]: f } });
      return `Ficha de ${f.plugin} guardada: ${f.articulaciones.length} articulaciones, ${f.recetas.length} recetas.`; }
    case 'articular': {
      const t = iaPista(e.pista), c = iaEventoMidi(t, e.evento), vst = iaVstDePista(t); if (!vst) throw new Error(`«${t.nombre}» no tiene un instrumento VST cargado: las articulaciones son del plugin.`);
      const f = iaFicha(vst); if (!f) throw new Error(`No hay ficha de «${vst}». Pide al usuario sus teclas de articulación y créala con guardar_ficha_plugin.`);
      const marcas = Array.isArray(e.marcas) ? e.marcas.slice(0, 800) : [], nuevas = [], fallos = [];
      for (const m of marcas) { const n = String(m.articulacion || '').trim().toLowerCase(), a = f.articulaciones.find((x) => x.nombre === n) || f.articulaciones.find((x) => x.nombre.includes(n) || n.includes(x.nombre));
        if (!a) { if (!fallos.includes(n)) fallos.push(n); continue; }
        if (a.modo === 'mantener' && !(+m.d > 0)) throw new Error(`«${a.nombre}» se mantiene: cada marca necesita su duración «d».`);
        nuevas.push({ t: num(m.t, 0, 100000, 0), d: a.modo === 'mantener' ? num(m.d, 0.03, 1000, 0.5) : num(m.d, 0.03, 4, 0.12), n: a.nota, v: 100, art: a.nombre }); }
      if (!nuevas.length) throw new Error(`Ninguna articulación válida. Las de ${f.plugin}: ${f.articulaciones.map((x) => x.nombre).join(', ')}.`);
      const antesN = (c.notas || []).filter((n) => n.art).length; if (e.limpiar) c.notas = (c.notas || []).filter((n) => !n.art);
      c.notas = [...(c.notas || []), ...nuevas]; c.len = Math.max(c.len, Math.ceil(Math.max(...c.notas.map((n) => n.t + n.d)))); A.selPista = t.id; A.selClips = new Set([c.id]);
      const cuenta = {}; for (const n of nuevas) cuenta[n.art] = (cuenta[n.art] || 0) + 1;
      return `«${t.nombre}» (${f.plugin}): ${Object.entries(cuenta).map(([k, v]) => `${v} × ${k}`).join(', ')}` + (e.limpiar && antesN ? `. Quitadas ${antesN} anteriores` : '') + (fallos.length ? `. No existen en la ficha: ${fallos.join(', ')}` : '') + '. Pide al usuario que lo escuche y diga cuál no suena bien.'; }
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
    case 'ver_parametros_vst': case 'ajustar_vst': {
      if (!motorEsNativo()) throw new Error('Los plugins VST solo funcionan con el motor nativo, y ahora no está activo.');
      if (verMenor(A.motorVersion, '0.6.1')) throw new Error(`El motor nativo instalado (${A.motorVersion}) no sabe manejar parámetros de plugins. Hace falta el 0.6.1.`);
      let t = iaPista(e.pista), ranura = Number.isInteger(e.ranura) ? e.ranura : (t.vsti || t.rack) ? -1 : t.inserts.findIndex((x) => x && x.tipo === 'vst');
      if (ranura >= 0 && t.inserts[ranura]?.tipo !== 'vst') throw new Error(ranura > 3 ? 'La ranura va de 0 a 3.' : `«${t.nombre}» no tiene un plugin VST en la ranura ${ranura}.`);
      if (ranura < 0) { if (t.rack) t = (A.P.rack || []).find((r) => r.id === t.rack) || t; if (!t.vsti) throw new Error(`«${t.nombre}» no tiene ningún plugin VST cargado. Usa cargar_vst.`); }
      const cambios = nombre === 'ajustar_vst' ? (e.cambios || []).map((c) => ({ ...(Number.isInteger(c.parametro) ? { i: c.parametro } : /^\d+$/.test(String(c.parametro)) ? { i: +c.parametro } : { nombre: String(c.parametro) }), ...(typeof c.texto === 'string' && c.texto.trim() ? { texto: c.texto.trim() } : { valor: clamp(+c.valor || 0, 0, 1) }) })) : [];
      if (nombre === 'ajustar_vst' && !cambios.length) throw new Error('Falta la lista de cambios.');
      await A.motor.enviarYa(); let r = await A.motor.parametros(t.id, ranura, cambios, e.filtro);
      if (!r || r.error) { await new Promise((q) => setTimeout(q, 1500)); r = await A.motor.parametros(t.id, ranura, cambios, e.filtro); }   // el plugin puede estar cargándose todavía
      if (!r) throw new Error('El motor no respondió.'); if (r.error) throw new Error(r.error);
      const fila = (p) => `${p.i} · ${p.nombre} = ${p.texto}${p.unidad ? ' ' + p.unidad : ''} (${(+p.valor).toFixed(3)})${p.pasos ? ` [${p.pasos} posiciones]` : ''}`;
      if (nombre === 'ajustar_vst') { await A.motor.estados(); marcarSucio();   // el estado del plugin se guarda en el proyecto
        const toc = new Set(r.tocados || []); return `${r.plugin} en «${t.nombre}»: ` + r.lista.filter((p) => toc.has(p.i)).map(fila).join(' · ') + (r.fallos ? ` · Fallos: ${r.fallos}` : ''); }
      return `${r.plugin} en «${t.nombre}», ${r.total} parámetros${r.total > r.lista.length ? ` (se muestran ${r.lista.length}; usa «filtro»)` : ''}:\n` + r.lista.map(fila).join('\n'); }
    case 'exportar_mezcla': {
      if (!A.P.pistas.some((t) => t.clips.length)) throw new Error('El proyecto está vacío.');
      const loc = e.rango === 'localizadores' && A.loc.r > A.loc.l, ini = loc ? A.loc.l : 0;
      if (motorEsNativo()) { const f = await window.est.exportarRuta(A.P.nombre); if (!f) return 'El usuario canceló la exportación.'; estado('Exportando la mezcla…'); await A.motor.exportar(ini, loc ? A.loc.r : finProyecto(A.P) + 4, f); estado(''); window.est.mostrarArchivo(f); return 'Mezcla exportada (WAV de 24 bits) en ' + f; }
      estado('Exportando la mezcla…'); const buf = await mezclar(JSON.parse(JSON.stringify(A.P)), A.bufs, A.proc, A.ctx.sampleRate, ini, loc ? A.loc.r : null); estado('');
      const f = await window.est.exportar(aWav(buf, 24), A.P.nombre); return f ? 'Mezcla exportada (WAV de 24 bits) en ' + f : 'El usuario canceló la exportación.'; }
    case 'importar': {
      const rutas = await window.est.elegirArchivos(e.tipo === 'midi' ? 'midi' : 'audio'); if (!rutas.length) return 'El usuario no eligió ningún archivo.';
      const antesN = A.P.pistas.length; await importarArchivos(rutas, e.tipo === 'midi' ? null : (e.pista ? iaPista(e.pista) : null), e.tipo === 'midi' ? 0 : num(e.inicio, 0, 1e6, A.cursor), true);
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
    case 'generar_audio': {
      // Qué generador: el que pida la orden, o el de los ajustes (Lyria 4 por defecto). Si Lyria no puede (sin clave, o hay voces), se pasa a ACE-Step si está instalado.
      const g = await window.est.genEstado(), esVoz = e.instrumento === 'vocals' || e.instrumento === 'backing_vocals';
      let motor = e.motor === 'acestep' || e.motor === 'lyria' ? e.motor : A.aj.generador === 'acestep' ? 'acestep' : 'lyria', cambio = '';
      if (motor === 'lyria') { const k = await window.est.lyriaClave();
        const pega = !k.hay ? 'falta la clave de la API de Gemini (se pone en ⚙ del asistente)' : esVoz && e.modo === 'instrumento' ? 'Lyria 4 no genera pistas de voz desde Studio' : '';
        if (pega) { if (g.instalado && !e.motor) { motor = 'acestep'; cambio = ` Se usó ACE-Step porque ${pega}.`; } else throw new Error(`No se puede usar Lyria 4: ${pega}. Díselo al usuario y no reintentes.`); } }
      if (motor === 'acestep' && !g.instalado) throw new Error('El generador (ACE-Step 1.5) no está instalado en este equipo. El usuario debe instalarlo una vez: en Windows, con «Instalar generador de Studio.bat»; en Mac, con el comando de instalación. Pídeselo y no reintentes.');
      if (A.grab) throw new Error('No se puede generar durante una grabación.'); if (A.motor.sonando) stop();
      if (e.modo === 'retocar' || e.modo === 'aislar') {
        if (motor !== 'lyria') throw new Error('Retocar una región y aislar instrumentos solo funcionan con Lyria 4. Para separar gratis en este equipo, usa separar_pistas.');
        return await iaLyriaEdicion(e); }
      if (!e.ficha || !e.tonalidad) throw new Error('Faltan «ficha» y «tonalidad».');
      const sel = iaSel(), evs = iaEventosSel(e), modo = e.modo, neg = 60 / A.P.bpm, total = finProyecto(A.P);
      const ini = clamp(Number.isFinite(+e.desde) ? +e.desde : sel ? sel.ini : evs ? evs.ini : 0, 0, 1e6);
      let fin = Number.isFinite(+e.hasta) && +e.hasta > ini ? +e.hasta : sel && sel.fin > ini ? sel.fin : evs ? evs.fin : Math.max(total, ini + compas() * 8); fin = clamp(fin, ini + Math.ceil(10 / neg), ini + Math.floor((motor === 'lyria' ? 300 : 240) / neg));
      const seg = (fin - ini) * neg, pSel = sel && [...A.P.pistas].find((x) => x.id === sel.pista);
      const solo = (t) => { const P = JSON.parse(JSON.stringify(A.P)); for (const x of [...P.pistas, ...(P.rack || [])]) { x.solo = x.id === t.id; if (x.id === t.id) x.mute = false; } return P; };
      let fuente = null, tarea = 'text2music', origen = null, P = evs ? evs.P : JSON.parse(JSON.stringify(A.P));
      if (modo === 'instrumento') { if (!e.instrumento) throw new Error('Falta «instrumento».'); tarea = 'lego'; }
      else { origen = e.fuente ? iaPista(e.fuente) : evs ? evs.pista : modo === 'reinterpretar' ? pSel : null; if (modo === 'reinterpretar' && !origen) throw new Error('Indica en «fuente» la pista que hay que reinterpretar.'); if (origen && !evs) P = solo(origen); tarea = 'cover'; }
      iaObra(evs ? [...new Set([...A.selClips].map((id) => A.P.pistas.find((x) => x.clips.some((c) => c.id === id))?.id).filter(Boolean))] : origen ? [origen.id] : pSel ? [pSel.id] : null, ini, fin);
      estado('IA: escuchando el contexto…');
      const buf = total > ini ? await iaMezclar(P, ini, fin) : null; if (motorEsNativo()) A.motor.enviar();
      const medida = buf ? iaMedir(buf, 0, Math.min(seg, buf.duration)) : { silencio: true };
      if (!medida.silencio) fuente = aWav(buf, 16); else if (tarea === 'cover') { estado(''); throw new Error('Ese tramo está en silencio: no hay nada que convertir.'); } else tarea = 'text2music';
      const descripcion = iaPrompt(modo, e, tarea, medida, motor === 'lyria');
      const fid = clamp(Number.isFinite(+e.fidelidad) ? +e.fidelidad : modo === 'reinterpretar' ? 0.85 : 0.7, 0.2, 1);
      const orden = { tarea, instrumento: e.instrumento, descripcion, tonalidad: e.tonalidad, bpm: A.P.bpm, compas: String(A.P.compas[0]), segundos: seg, fuente, fidelidad: fid, pistas: fuente ? iaSuenan(P) : '' };
      const r = motor === 'lyria' ? await window.est.lyriaOrden(orden) : await window.est.genOrden(orden); estado('');
      if (!r.ok) throw new Error((motor === 'lyria' ? 'Lyria 4: ' : '') + r.error + (r.llamadas > 1 ? ` (Google ya cobró ${r.llamadas - 1} petición anterior de este intento)` : ''));
      const d = r.datos, nuevo = await A.ctx.decodeAudioData(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength));
      // En disco siempre queda un WAV: si Google devolvió MP3, se convierte aquí
      const bytes = motor === 'lyria' && !/wav/i.test(r.mime || '') ? aWav(nuevo, 24) : r.datos;
      const nombre = String(e.nombre || (modo === 'version' ? 'Versión IA' : modo === 'reinterpretar' ? origen.nombre : e.instrumento)).slice(0, 40), archivo = await window.est.escribirAudio(A.dir, 'IA ' + nombre + '.wav', bytes);
      A.bufs.set(archivo, nuevo); const rotulo = ('IA · ' + String(e.ficha?.interpretacion || e.ficha?.instrumentos || nombre)).slice(0, 48), evento = { id: uid(), archivo, nombre: modo === 'instrumento' ? nombre : rotulo, ini, off: 0, dur: Math.min(nuevo.duration, seg), gan: 0 };
      // Dónde va: sustituye la región (reinterpretar sobre audio), cae en la pista seleccionada si es de audio y está libre, o abre una pista nueva
      const libre = (t) => t.tipo === 'audio' && !t.clips.some((c) => c.ini < fin - 0.01 && c.ini + largoClip(t, c) > ini + 0.01);
      const cuadre = motor === 'lyria' ? await iaCuadrarTempo(evento, nuevo, tarea === 'text2music' ? null : buf, 0, seg) : '';
      let t, donde;
      // Sustituir la región es solo para cambios dentro de ella (reinterpretar). Una versión va a una pista nueva, salvo que se pida sustituir.
      const sustituir = e.destino === 'sustituir' ? true : e.destino === 'nueva' ? false : modo === 'reinterpretar';
      if (sustituir && origen && origen.tipo === 'audio') { t = origen; const capa = capaGuardar(t, ini, fin); donde = 'sustituye la región en «' + t.nombre + '»' + (capa ? '; lo anterior queda guardado en una capa de esa pista (botón ⧉), y el usuario puede volver a ello con «↑ Usar»' : ''); }
      else if (pSel && modo === 'instrumento' && e.destino !== 'nueva' && libre(pSel)) { t = pSel; donde = 'en la pista seleccionada «' + t.nombre + '»'; }
      else { t = nuevaPista('audio', nombre); const i0 = A.P.pistas.findIndex((x) => x.tipo === 'grupo' || x.tipo === 'fx'); A.P.pistas.splice(i0 < 0 ? A.P.pistas.length : i0, 0, t); donde = 'en la pista nueva «' + t.nombre + '»'; if (modo === 'reinterpretar' && sustituir) donde += ' (la original no es de audio y queda como estaba)'; }
      t.clips.push(evento); A.selPista = t.id; A.selClips = new Set([evento.id]); IA.seleccion = null; A.magia = null;
      return `Audio generado con ${motor === 'lyria' ? 'Lyria 4' : 'ACE-Step'} (${Math.round(nuevo.duration)} s, ${r.segundos} s de espera), ${donde}.${motor === 'lyria' ? ` Peticiones a Google: ${r.llamadas} (${(r.llamadas * 0.1).toFixed(2).replace('.', ',')} $). Díselo al usuario.${r.reducida ? ' AVISO para el usuario: el audio de referencia se envió con menos calidad (' + r.reducida + ').' : ''}` : ''}${r.suelto ? ' AVISO para el usuario: Google descartó las versiones más parecidas por semejanza con obras existentes; esta respeta tempo, tonalidad y acordes, con figuras nuevas.' : ''}${cambio}${cuadre} Tarea: ${tarea}${tarea === 'cover' ? ', fidelidad ' + fid : ''}. Prompt enviado: ${descripcion}`; }
    case 'generar_con_yue2': {
      const y = await window.est.yueEstado(); if (!y.instalado) throw new Error('YuE2 no está instalado en este equipo. Se instala una vez en el PC con «Instalar YuE2 de Studio.bat». Pídeselo al usuario y no reintentes. Mientras tanto, generar_audio (ACE-Step) cubre instrumentos, versiones y reinterpretaciones.');
      if (A.grab) throw new Error('No se puede generar durante una grabación.'); if (A.motor.sonando) stop();
      const sel = iaSel(), ini = clamp(Number.isFinite(+e.desde) ? +e.desde : sel ? sel.ini : 0, 0, 1e6); let abc = null, info = '', fin = null;
      if (e.pista_notas) {
        const t = iaPista(e.pista_notas); if (t.tipo !== 'inst') throw new Error('pista_notas debe ser una pista de instrumento con notas.');
        fin = Number.isFinite(+e.hasta) && +e.hasta > ini ? +e.hasta : sel && sel.fin > ini ? sel.fin : Math.max(...t.clips.map((c) => c.ini + c.len), ini + compas());
        const notas = []; for (const c of t.clips) if (!c.mute) for (const n of c.notas || []) { const a = c.ini + n.t; if (a >= ini - 0.001 && a < fin && n.t < c.len) notas.push({ t: a - ini, d: Math.min(n.d, c.ini + c.len - a), n: n.n }); }
        const r = notasAAbc(notas, { bpm: A.P.bpm, compas: A.P.compas, tono: abcTono(e.tonalidad), negras: fin - ini, acordes: Array.isArray(e.acordes) ? e.acordes : [] }); abc = r.abc; info = ` Partitura: ${r.notas} notas en ${r.compases} compases${r.conAcordes ? ', con acordes' : ', sin acordes (YuE2 decide la armonía)'}.`;
      }
      const estilo = String(e.estilo || '').replace(/\s+/g, ' ').trim() + (/\bBPM\b/i.test(e.estilo || '') ? '' : `, ${Math.round(A.P.bpm)} BPM`) + (e.instrumental && !/no vocals/i.test(e.estilo || '') ? ', instrumental, no vocals' : '');
      const r = await window.est.yueOrden({ estilo, letra: e.instrumental ? '' : String(e.letra || ''), instrumental: !!e.instrumental, abc, cot: abc ? (/"/.test(abc.split('\n').slice(8).join('')) ? 'full' : 'melody') : 'full' }); estado('');
      if (!r.ok) throw new Error(r.error);
      const d = r.datos, buf = await A.ctx.decodeAudioData(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength)), nombre = String(e.nombre || (e.instrumental ? 'YuE2 instrumental' : 'YuE2 canción')).slice(0, 40), archivo = await window.est.escribirAudio(A.dir, 'IA ' + nombre + '.wav', aWav(buf, 24));
      A.bufs.set(archivo, buf); const t = nuevaPista('audio', nombre), i0 = A.P.pistas.findIndex((x) => x.tipo === 'grupo' || x.tipo === 'fx'); A.P.pistas.splice(i0 < 0 ? A.P.pistas.length : i0, 0, t);
      const ev = { id: uid(), archivo, nombre, ini, off: 0, dur: buf.duration, gan: 0 }; t.clips.push(ev); A.selPista = t.id; A.selClips = new Set([ev.id]); IA.seleccion = null; A.magia = null;
      const previsto = fin != null ? (fin - ini) * 60 / A.P.bpm : null;
      return `YuE2 generó ${Math.round(buf.duration)} s de audio en la pista nueva «${t.nombre}» (${r.segundos} s de cálculo${r.truncado ? '; el modelo cortó por límite de longitud' : ''}).${info}${previsto ? ` La partitura dura ${Math.round(previsto)} s: YuE2 no garantiza la duración ni seguir cada nota, así que hay que escucharlo.` : ''} Estilo enviado: ${estilo}`; }
    case 'separar_pistas': case 'audio_a_midi': {
      const t = iaPista(e.pista); if (!(await window.est.sepDisponible())) throw new Error('Separador no está instalado en este equipo. Hay que instalarlo para usar esta función.');
      let c; const selT = iaSel() && iaSel().pista === t.id ? iaSel() : null, d0 = Number.isFinite(+e.desde) ? +e.desde : selT?.ini, d1 = Number.isFinite(+e.hasta) ? +e.hasta : selT?.fin;
      if (nombre === 'audio_a_midi' && Number.isFinite(d0) && d1 > d0) {   // un tramo: se mezcla la pista sola a un archivo y se convierte ese archivo
        if (A.motor.sonando) stop(); estado('IA: preparando el tramo…'); const P = JSON.parse(JSON.stringify(A.P)); for (const x of [...P.pistas, ...(P.rack || [])]) { x.solo = x.id === t.id; if (x.id === t.id) x.mute = false; }
        const buf = await iaMezclar(P, d0, d1); if (motorEsNativo()) A.motor.enviar(); estado(''); if (iaMedir(buf, 0, buf.duration).silencio) throw new Error('Ese tramo de la pista está en silencio.');
        c = { id: null, archivo: await window.est.escribirAudio(A.dir, 'Tramo ' + t.nombre + '.wav', aWav(buf, 16)), ini: d0, off: 0, nombre: t.nombre + ' (tramo)' }; IA.seleccion = null; A.magia = null;
      } else { c = t.tipo === 'audio' && (t.clips.find((x) => A.selClips.has(x.id)) || t.clips[0]); if (!c) throw new Error('Esa pista no tiene eventos de audio. Para una pista de instrumento, indica el tramo con desde y hasta.'); }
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
// ---------- el audio generado debe ir al tempo del proyecto ----------
// Lyria devuelve a veces el audio un poco más lento o más rápido. Se mide y se corrige estirándolo (sin cambiar la afinación).
/** Perfil de ataques de un búfer: cuánto sube la energía cada centésima de segundo. */
function iaAtaques(buf, maxSeg = 120) {
  const sr = buf.sampleRate, salto = Math.round(sr / 100), n = Math.floor(Math.min(buf.length, sr * maxSeg) / salto), a = buf.getChannelData(0), b = buf.numberOfChannels > 1 ? buf.getChannelData(1) : null, env = new Float32Array(n);
  let prev = 0, media = 0; for (let i = 0; i < n; i++) { let s = 0; const o = i * salto; for (let j = 0; j < salto; j += 2) { const v = b ? (a[o + j] + b[o + j]) * 0.5 : a[o + j]; s += v * v; } const e = Math.sqrt(Math.sqrt(s / salto * 2)); env[i] = Math.max(0, e - prev); prev = e; media += env[i]; }
  media /= n || 1; for (let i = 0; i < n; i++) env[i] -= media; return env;
}
/** Compara el audio nuevo con el de referencia (lo que ya sonaba) y dice cuánto más lento o rápido va, y con qué retraso empieza.
 *  r > 1: el nuevo va más lento. Devuelve null si no encuentra una coincidencia clara. */
function iaAlinear(nuevo, ref) {
  const a = iaAtaques(ref), b = iaAtaques(nuevo); if (a.length < 400 || b.length < 400) return null;
  const medir = (r, d) => { let s = 0, n = 0; for (let i = 0; i < a.length; i++) { const j = i * r + d, j0 = Math.floor(j); if (j0 < 0 || j0 + 1 >= b.length) continue; const f = j - j0; s += a[i] * (b[j0] * (1 - f) + b[j0 + 1] * f); n++; } return n < a.length * 0.6 ? -Infinity : s / n; };
  let mejor = { v: -Infinity, r: 1, d: 0 }; const vals = [];
  for (let r = 0.96; r <= 1.04001; r += 0.0005) { let vr = -Infinity, dr = 0; for (let d = -30; d <= 30; d += 2) { const v = medir(r, d); if (v > vr) { vr = v; dr = d; } } if (vr > -Infinity) vals.push(vr); if (vr > mejor.v) mejor = { v: vr, r, d: dr }; }
  if (!(mejor.v > 0) || vals.length < 20) return null;
  for (let d = mejor.d - 2; d <= mejor.d + 2; d++) for (let r = mejor.r - 0.0005; r <= mejor.r + 0.00051; r += 0.0001) { const v = medir(r, d); if (v > mejor.v) mejor = { v, r, d }; }   // afinar
  const ord = [...vals].sort((x, y) => x - y), med = ord[ord.length >> 1], p90 = ord[Math.floor(ord.length * 0.9)];
  if (mejor.v < Math.max(Math.abs(med) * 2, p90 * 1.02) || !isFinite(mejor.v)) return null;   // sin pico claro: mejor no tocar
  return { r: mejor.r, desfase: mejor.d / 100 };
}
/** Deja un evento recién generado al tempo del proyecto. «ref» es lo que sonaba en ese tramo (o null si se generó de cero);
 *  «tRef» es el segundo de la referencia donde debe empezar el evento; «seg», lo que debe durar. Devuelve una frase para el usuario, o ''. */
async function iaCuadrarTempo(ev, nuevo, ref, tRef, seg) {
  try {
    let r = 1, desfase = 0, como = '';
    const al = ref ? iaAlinear(nuevo, ref) : null;
    if (al) { r = al.r; desfase = al.desfase; como = 'comparado con lo que suena'; }
    else if (typeof detectarTempo === 'function') { const t = detectarTempo(nuevo); if (t && t.confianza > 0.25) { const c = [t.bpm / 2, t.bpm, t.bpm * 2].sort((x, y) => Math.abs(x - A.P.bpm) - Math.abs(y - A.P.bpm))[0], q = A.P.bpm / c; if (Math.abs(q - 1) <= 0.04) { r = q; como = 'tempo medido: ' + (Math.round(c * 10) / 10) + ' BPM'; } } }
    if (Math.abs(r - 1) < 0.001) r = 1;   // menos de una milésima no se nota: no se estira
    if (r === 1 && Math.abs(desfase) < 0.015) return '';
    if (r !== 1) { ev.off = 0; ev.dur = nuevo.duration; ev.warp = [{ src: nuevo.duration, dst: nuevo.duration / r }]; ev.bpmOrig = Math.round(A.P.bpm / r * 100) / 100; await reprocesar(ev, true); }
    const largo = bufDe(ev).duration, off = Math.max(0, (tRef || 0) + desfase / r); ev.off = Math.min(off, Math.max(0, largo - 0.1)); ev.dur = Math.max(0.1, Math.min(seg, largo - ev.off));
    const pct = Math.abs(r - 1) * 100;
    return ` Tempo ajustado al del proyecto (${como}): ${r === 1 ? 'iba al tempo, pero' : 'venía un ' + pct.toFixed(1).replace('.', ',') + ' % ' + (r > 1 ? 'lento' : 'rápido') + (Math.abs(desfase) >= 0.015 ? ' y' : '')}${Math.abs(desfase) >= 0.015 ? ' empezaba ' + Math.round(Math.abs(desfase) * 1000) + ' ms ' + (desfase > 0 ? 'tarde' : 'antes') : ''}. Díselo al usuario en una frase.`;
  } catch (e) { return ''; }
}
// Lyria 4: retocar una región (cambia una cosa y deja el resto) y aislar instrumentos (una petición por instrumento).
async function iaLyriaEdicion(e) {
  const sel = iaSel(), evs = iaEventosSel(e), neg = 60 / A.P.bpm, total = finProyecto(A.P), origen = e.fuente ? iaPista(e.fuente) : evs ? evs.pista : null;
  const ini = clamp(Number.isFinite(+e.desde) ? +e.desde : sel ? sel.ini : evs ? evs.ini : 0, 0, 1e6);
  let fin = Number.isFinite(+e.hasta) && +e.hasta > ini ? +e.hasta : sel && sel.fin > ini ? sel.fin : evs ? evs.fin : total; fin = clamp(fin, ini + 1, ini + Math.floor(300 / neg));
  if (!(total > ini)) throw new Error('Ese tramo está vacío.');
  iaObra(origen ? [origen.id] : null, ini, fin);
  const P = evs ? evs.P : JSON.parse(JSON.stringify(A.P)); if (origen && !evs) for (const x of [...P.pistas, ...(P.rack || [])]) { x.solo = x.id === origen.id; if (x.id === origen.id) x.mute = false; }
  let ultimo = null; const pon = (nombre, archivo, off, dur, enOrigen) => { const ev = { id: uid(), archivo, nombre, ini, off, dur, gan: 0 }; ultimo = ev; let t;
    if (enOrigen) { t = origen; capaGuardar(t, ini, fin); }
    else { t = nuevaPista('audio', nombre); const i0 = A.P.pistas.findIndex((x) => x.tipo === 'grupo' || x.tipo === 'fx'); A.P.pistas.splice(i0 < 0 ? A.P.pistas.length : i0, 0, t); }
    t.clips.push(ev); A.selPista = t.id; A.selClips = new Set([ev.id]); return t; };
  const recoger = async (r, nombre) => { const d = r.datos, buf = await A.ctx.decodeAudioData(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength)); const archivo = await window.est.escribirAudio(A.dir, 'IA ' + nombre + '.wav', /wav/i.test(r.mime || '') ? r.datos : aWav(buf, 24)); A.bufs.set(archivo, buf); return { archivo, buf }; };
  if (e.modo === 'retocar') {
    if (!String(e.cambio || '').trim()) throw new Error('Falta «cambio»: qué hay que cambiar en la región.');
    // Se envía la región con algo de música antes y después, para que el modelo empalme bien; al proyecto solo vuelve la región.
    const margen = Math.min(Math.floor(8 / neg), ini), a = ini - margen, b = Math.min(fin + Math.floor(8 / neg), Math.max(fin, total)), seg = (fin - ini) * neg, t0 = margen * neg;
    estado('IA: escuchando la región…'); const buf = await iaMezclar(P, a, b); if (motorEsNativo()) A.motor.enviar();
    if (iaMedir(buf, 0, buf.duration).silencio) { estado(''); throw new Error('Ese tramo está en silencio: no hay nada que retocar.'); }
    const r = await window.est.lyriaOrden({ tarea: 'retoque', fuente: aWav(buf, 16), t0, t1: t0 + seg, cambio: e.cambio, bpm: A.P.bpm, segundos: (b - a) * neg, pistas: iaSuenan(P) }); estado('');
    if (!r.ok) throw new Error('Lyria 4: ' + r.error);
    const nombre = String(e.nombre || (origen ? origen.nombre : 'Retoque IA')).slice(0, 40), { archivo, buf: nuevo } = await recoger(r, nombre);
    const enOrigen = !!origen && origen.tipo === 'audio' && e.destino !== 'nueva', t = pon(enOrigen ? ('IA · ' + String(e.cambio)).slice(0, 48) : nombre, archivo, Math.min(t0, Math.max(0, nuevo.duration - seg)), Math.min(seg, nuevo.duration), enOrigen); const cuadre = await iaCuadrarTempo(ultimo, nuevo, buf, t0, seg); IA.seleccion = null; A.magia = null;
    return `Región retocada con Lyria 4 (${Math.round(seg)} s), ${enOrigen ? 'sustituye la región en «' + t.nombre + '»; lo anterior queda en una capa de esa pista (botón ⧉)' : 'en la pista nueva «' + t.nombre + '»; silencia en ese tramo las pistas originales para oír solo el retoque'}. Peticiones a Google: 1 (0,10 $). Díselo al usuario. Pídele que escuche los empalmes de entrada y salida.${cuadre}${r.reducida ? ' AVISO para el usuario: el audio se envió con menos calidad (' + r.reducida + ').' : ''}`;
  }
  const lista = [...new Set((Array.isArray(e.instrumentos) ? e.instrumentos : []).map((x) => String(x || '').trim().slice(0, 40)).filter(Boolean))].slice(0, 6);
  if (!lista.length) throw new Error('Falta «instrumentos»: qué hay que aislar.');
  estado('IA: escuchando el tramo…'); const buf = await iaMezclar(P, ini, fin); if (motorEsNativo()) A.motor.enviar();
  if (iaMedir(buf, 0, buf.duration).silencio) { estado(''); throw new Error('Ese tramo está en silencio: no hay nada que aislar.'); }
  const fuente = aWav(buf, 16), seg = (fin - ini) * neg, hechas = [], fallos = [], cuadres = []; let menos = '';
  for (const ins of lista) { const r = await window.est.lyriaOrden({ tarea: 'aislar', fuente, instrumento: ins, segundos: seg, pistas: iaSuenan(P) });
    if (!r.ok) { fallos.push(`${ins}: ${r.error}`); if (r.sinClave || /clave|facturación|límite/i.test(r.error)) break; continue; }
    if (r.reducida) menos = r.reducida; const { archivo, buf: nuevo } = await recoger(r, (origen ? origen.nombre + ' · ' : '') + ins); pon(ins, archivo, 0, Math.min(seg, nuevo.duration), false); const q = await iaCuadrarTempo(ultimo, nuevo, buf, 0, seg); if (q) cuadres.push(ins); hechas.push(ins); }
  estado(''); IA.seleccion = null; A.magia = null;
  if (!hechas.length) throw new Error('Lyria 4 no aisló nada. ' + fallos.join(' | '));
  return `Aislado con Lyria 4, cada uno en su pista nueva: ${hechas.join(', ')}. Peticiones a Google: ${hechas.length} (${(hechas.length * 0.1).toFixed(2).replace('.', ',')} $). Díselo al usuario.${fallos.length ? ' No salieron: ' + fallos.join(' | ') : ''}${menos ? ' AVISO para el usuario: el audio se envió con menos calidad (' + menos + ').' : ''}${cuadres.length ? ' Se ajustó el tempo o el arranque de: ' + cuadres.join(', ') + ', para que cuadren con el proyecto.' : ''} La pista original sigue sonando: propón silenciarla.`;
}
// Lo que el asistente hizo por dentro (leer notas, medir, ajustar) va plegado: una línea con los pasos y, al abrirla, el detalle.
const IA_NOMBRES = { crear_pista: 'crear pista', ajustar_pista: 'ajustar pista', poner_efecto: 'poner efecto', quitar_efecto: 'quitar efecto', ajustar_eq: 'ajustar EQ', escribir_notas: 'escribir notas', leer_notas: 'leer notas', limpiar_midi: 'limpiar MIDI', reemplazar_notas: 'corregir notas',
  ver_ficha_plugin: 'leer ficha', guardar_ficha_plugin: 'guardar ficha', articular: 'articular', poner_tempo: 'tempo', borrar_pista: 'borrar pista', grabar: 'grabar', listar_plugins: 'listar plugins', cargar_vst: 'cargar plugin', ver_parametros_vst: 'leer parámetros', ajustar_vst: 'ajustar plugin',
  exportar_mezcla: 'exportar', importar: 'importar', analizar_sonido: 'medir sonido', cargar_referencia: 'cargar referencia', comparar_con_referencia: 'comparar con referencia', separar_pistas: 'separar pistas', audio_a_midi: 'audio a MIDI', generar_audio: 'generar audio', generar_con_yue2: 'generar con YuE2', transporte: 'transporte' };
// Formato sencillo de los mensajes del asistente: **negrita**, *cursiva*, `código`, listas con guion o número y títulos con #.
// Se construye con nodos, nunca con HTML: el texto del modelo no puede meter etiquetas.
function iaLinea(texto) {
  const f = document.createDocumentFragment(), re = /(\*\*[^*\n]+?\*\*|`[^`\n]+?`|(?<![\w*])\*[^*\s][^*\n]*?\*(?![\w*]))/g; let i = 0, m;
  while ((m = re.exec(texto))) { if (m.index > i) f.append(texto.slice(i, m.index)); const t = m[0];
    f.append(t.startsWith('**') ? el('b', { text: t.slice(2, -2) }) : t.startsWith('`') ? el('code', { text: t.slice(1, -1) }) : el('i', { text: t.slice(1, -1) })); i = m.index + t.length; }
  if (i < texto.length) f.append(texto.slice(i)); return f;
}
function iaMd(texto) {
  const caja = el('div', { class: 'iaMsg bot iaMd' }); let lista = null, tipo = '';
  for (const linea of String(texto || '').split('\n')) {
    const li = linea.match(/^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/), h = linea.match(/^\s*#{1,4}\s+(.*)$/);
    if (li) { const t = li[1] ? 'ol' : 'ul'; if (!lista || tipo !== t) { lista = el(t); tipo = t; caja.append(lista); } const item = el('li'); item.append(iaLinea(li[2])); lista.append(item); continue; }
    lista = null;
    if (h) { const b = el('div', { class: 'iaTit' }); b.append(iaLinea(h[1])); caja.append(b); }
    else if (!linea.trim()) caja.append(el('div', { class: 'iaHueco' }));
    else { const d = el('div'); d.append(iaLinea(linea)); caja.append(d); }
  }
  return caja;
}
function iaPasos(pasos) {
  const fallos = pasos.filter((p) => p.error).length, nombres = pasos.map((p) => (p.error ? '✕ ' : '') + (IA_NOMBRES[p.nombre] || p.nombre));
  const d = el('details', { class: 'iaMsg hecho iaPasos' + (fallos ? ' conFallo' : '') }, el('summary', { text: `${fallos ? '⚠' : '✓'} ${pasos.length === 1 ? '1 paso' : pasos.length + ' pasos'}: ${nombres.join(' · ')}` }));
  for (const p of pasos) d.append(el('div', { class: 'iaPaso' + (p.error ? ' error' : '') }, el('b', { text: IA_NOMBRES[p.nombre] || p.nombre }), el('span', { text: p.texto.length > 1500 ? p.texto.slice(0, 1500) + '… (' + p.texto.length + ' caracteres)' : p.texto })));
  if (fallos) d.open = true;   // un fallo sí se enseña
  return d;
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
// De una en una: el motor solo puede mezclar un proyecto a la vez. ok: si al llegar el turno devuelve false, no se mezcla.
let iaCola = Promise.resolve();
function iaMezclar(P, ini, fin, ok) { const r = iaCola.then(() => { if (ok && !ok()) throw Object.assign(new Error('Interrumpido.'), { parado: true }); return iaMezclarYa(P, ini, fin); }); iaCola = r.catch(() => {}); return r; }
async function iaMezclarYa(P, ini, fin) {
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
// Compone el prompt del generador a partir de la ficha del asistente y de datos medidos por Studio
function iaPrompt(modo, e, tarea, medida, sinNombres) {
  const f = e.ficha || {}, v = (x) => String(x || '').replace(/\s+/g, ' ').trim().replace(/[.;,]+$/, ''), P = A.P, partes = [];
  const voz = e.instrumento === 'vocals' || e.instrumento === 'backing_vocals';
  if (v(f.genero_y_epoca)) partes.push(v(f.genero_y_epoca));
  if (modo === 'instrumento') partes.push(`${tarea === 'lego' ? 'Isolated' : 'Solo'} ${v(f.instrumentos) || e.instrumento} part`);
  else if (modo === 'version') partes.push(`Instrumental cover arrangement, keeping the original melody, harmony and song structure. Instrumentation: ${v(f.instrumentos)}`);
  else partes.push(`New performance of the same part, same instrument and same timbre: ${v(f.instrumentos)}`);
  if (v(f.interpretacion)) partes.push('Performance: ' + v(f.interpretacion));
  if (v(f.papel_y_patron)) partes.push((modo === 'version' ? 'Arrangement: ' : 'Role and pattern: ') + v(f.papel_y_patron));
  if (v(f.registro_y_dinamica)) partes.push('Register and dynamics: ' + v(f.registro_y_dinamica));
  if (v(f.efectos)) partes.push('Effects: ' + v(f.efectos));
  if (v(f.produccion)) partes.push('Production: ' + v(f.produccion));
  if (v(f.referencia_sonora) && !sinNombres) partes.push('In the style of ' + v(f.referencia_sonora));   // Lyria bloquea los nombres propios: su sonido va descrito en los demás campos
  partes.push(`${Math.round(P.bpm * 100) / 100} BPM, ${v(e.tonalidad)}, ${P.compas[0]}/${P.compas[1]} time`);
  // Lo que Studio ha medido del contexto: orienta al modelo sobre el hueco que debe ocupar
  if (modo === 'instrumento' && medida && !medida.silencio) { const b = medida.bandasDb, graves = Math.max(b['subgraves 20-60'], b['graves 60-120']), agudos = Math.max(b['brillo 4k-8k'], b['aire 8k-16k']); partes.push(`Fits an existing mix that is ${graves - medida.rmsDb > -6 ? 'already heavy in the low end' : 'light in the low end'} and ${agudos - medida.rmsDb > -18 ? 'bright' : 'dark'}; lock tightly to its groove and chords`); }
  const evitar = [v(f.evitar), voz ? '' : 'no vocals, no singing', modo === 'instrumento' ? 'no other instruments' : ''].filter(Boolean).join(', '); if (evitar) partes.push('Avoid: ' + evitar);
  return partes.join('. ').slice(0, 1500) + '.';
}
// Selección mágica: el usuario marcó un tramo de una pista. El asistente lo sitúa y pregunta qué quiere ahí.
async function iaSeleccion(m) {
  const t = pista(m.pista); if (!t) return; const cmp = compas(), c0 = Math.floor(m.ini / cmp) + 1, c1 = Math.max(c0, Math.ceil(m.fin / cmp)), seg = (m.fin - m.ini) * 60 / A.P.bpm;
  const pisa = (x) => x.clips.some((c) => !c.mute && c.ini < m.fin - 0.01 && c.ini + largoClip(x, c) > m.ini + 0.01), ocupada = pisa(t), otras = A.P.pistas.filter((x) => x !== t && x.tipo !== 'carpeta' && !x.mute && pisa(x)).map((x) => x.nombre);
  IA.seleccion = { pista: t.id, nombrePista: t.nombre, tipoPista: t.tipo, ini: m.ini, fin: m.fin, compases: `${c0}-${c1}`, segundos: +seg.toFixed(1), regionConSonido: ocupada, otrasPistasQueSuenanAhi: otras };
  if (!paneles.asistente) await abrirAsistente();
  const donde = `compases ${c0} a ${c1} de «${t.nombre}» (${Math.round(seg)} s)`;
  const aviso10 = seg < 10 ? ' El generador necesita al menos 10 segundos: alargaré el tramo si hace falta.' : '';
  if (ocupada) IA.vista.push({ de: 'bot', texto: `Has marcado los ${donde}. Ahí ya suena algo. ¿Quieres sustituir esa región por una nueva interpretación generada, con el mismo sonido pero tocada de otra manera? También puedo convertirla a MIDI o crear una versión en otro estilo.` + aviso10, opciones: ['Sí, reinterprétala con el mismo sonido', 'Conviértela a MIDI', 'Haz una versión en otro estilo: '] });
  else IA.vista.push({ de: 'bot', texto: `Has marcado los ${donde}. Está vacío${otras.length ? '; ahí suenan ' + otras.slice(0, 5).join(', ') : ', y no suena nada más en ese tramo'}. ¿Qué quieres en ese espacio?` + aviso10, opciones: otras.length ? ['Un bajo que siga lo que suena', 'Una batería que encaje', 'Una versión del fragmento en estilo: '] : ['Una idea de batería', 'Un bajo', 'Un piano'] });
  IA.pintar?.(IA.ocupado);
}
const IA_SISTEMA = () => `Eres el asistente de Studio, una estación de audio digital (DAW) parecida a Cubase. Hablas siempre en español, con respuestas muy cortas y directas.
Ayudas con producción musical, mezcla y uso de Studio. Puedes actuar sobre el proyecto con las herramientas: úsalas cuando el usuario pida un cambio, sin pedir permiso para cambios simples. Para consultas, responde sin herramientas.
Antes de aconsejar sobre la mezcla (EQ, compresión, niveles, choques entre instrumentos), mide con analizar_sonido: no opines a ciegas. Compara pistas que comparten zona (bombo y bajo, voz y guitarras) y la mezcla completa. Explica lo que ves con números y aplica los cambios si el usuario los pidió.\nReferencia: si el usuario quiere acercar la mezcla a una canción, carga la referencia (o usa la pista que la contiene), compara, mide las pistas, ajusta niveles, EQ, compresión y panorama, y vuelve a comparar. Es una premezcla: di qué diferencias quedan. No igualarás un máster comercial solo con la mezcla; dilo si la diferencia es de volumen o de cresta.\nGeneración de audio (generar_audio): el resultado depende de la ficha. Rellena cada campo en inglés con datos concretos: instrumento exacto con modelo y cadena de señal, técnica, patrón, registro, efectos con su ajuste, producción y época. Si el usuario nombra un artista, banda o canción, tradúcelo tú a su sonoridad real en los campos (timbres, efectos característicos, forma de tocar, producción) y pon el nombre solo en referencia_sonora. Antes de rellenar, mira qué pistas suenan en el tramo y, si dudas del carácter de la mezcla, mide con analizar_sonido. Si la petición es vaga (por ejemplo «un bajo»), decide tú un bajo coherente con el género del proyecto y dilo. Después de generar, di en una frase qué pediste al modelo y ofrece una variante.
Generadores: generar_audio es el camino normal para instrumentos, versiones y reinterpretaciones; usa Lyria 4 de Google por defecto (de pago por petición: avisa del coste al terminar) o ACE-Step (local) si el usuario lo eligió o lo pide. Lyria 4 bloquea las peticiones con nombres de artistas, bandas, canciones o discos: nunca los escribas en ficha ni en cambio; describe su sonido con rasgos concretos. Si Google bloquea la petición, cuéntale al usuario lo que dice el error (qué se bloqueó, el código y el mensaje de Google) sin inventar otra causa. Cada intento queda anotado en Documentos/Studio/lyria.log. No repitas la petición por tu cuenta: ante un RECITATION, Studio ya probó tres redacciones distintas. Si lo bloqueado es el audio enviado, propón ACE-Step para ese audio. Pistas congeladas («congelada»: true): su instrumento está grabado en audio y su plugin descargado. No edites sus eventos, notas ni plugins; si el usuario pide cambiarlas, dile que primero las descongele con el botón ❄. Su volumen, panorama y envíos sí se pueden tocar. En qué se basa una petición de generar_audio: si «eventosSeleccionados» aparece en el estado, el usuario tiene eventos marcados y la petición se basa SOLO en ellos (su tramo y su sonido); en ese caso NO rellenes desde, hasta ni fuente: Studio los toma solos. Si no hay eventos seleccionados ni selección mágica, se basa en todo lo que suena (las pistas silenciadas no cuentan). Dónde va el resultado: aislar un instrumento, crear un instrumento y hacer una versión van SIEMPRE a una pista nueva; solo se sustituye la región cuando el usuario pide un cambio dentro de ella (retocar, reinterpretar). «Aísla el bajo» es modo aislar, nunca reinterpretar ni version. Cuando sustituyes una región de una pista, lo anterior no se pierde: baja a una capa de esa pista y el usuario puede recuperarlo. Lyria 4 no admite voces en el audio que escucha: si el tramo tiene voz, propón silenciarla o usar ACE-Step. Las cuatro cosas que el usuario pide a un generador y su modo: (1) crear según una instrucción → instrumento; (2) cover de lo que suena → version para otro género o arreglo, retocar para cambiar una sola cosa en una región; (3) separar en instrumentos → aislar (Lyria, de pago por instrumento) o separar_pistas (local, gratis); (4) cambiar cómo se toca un instrumento → reinterpretar sobre su pista; si el instrumento está dentro de una mezcla sin pista propia, primero aislar y después reinterpretar la pista aislada. generar_con_yue2 (YuE2, solo PC) es para tocar una melodía ya escrita en una pista de instrumento con un sonido realista, o para una canción completa con letra. Si el usuario pide con YuE2 «un instrumento que encaje», explícale en una frase que YuE2 no escucha la mezcla y propón escribir antes la melodía en notas o usar generar_audio.
Selección mágica: si «seleccionMagica» aparece en el estado, el usuario marcó ese tramo de esa pista con la herramienta mágica y Studio ya le preguntó qué quiere ahí; su mensaje es la respuesta. Usa ese tramo y esa pista sin volver a preguntarlos. Si pide un instrumento: modo instrumento. Si pide otra versión o un cover del fragmento: modo version. Si pide rehacer lo que suena en la región: modo reinterpretar. Si pide pasarlo a MIDI: audio_a_midi con ese tramo.
Borra pistas solo con una petición clara. Para importar y exportar, el usuario elige el archivo en un diálogo de Studio. No puedes ajustar los parámetros internos de un plugin VST: abre su ventana.
Tiempo en negras: la negra 0 es el inicio. Un compás tiene «negrasPorCompas» negras. Volumen en dB. Panorama de -1 a 1.
Al terminar, resume en una o dos frases qué cambiaste. El usuario deshace cada turno con Ctrl+Z.
Limpieza de MIDI: lee antes la ficha del instrumento (ver_ficha_plugin) por si pide otra octava. Tras audio_a_midi, o si el usuario lo pide, corrige con limpiar_midi (en bajo, voz o vientos: monofonico true; en bajo, prioridad grave) y usa reemplazar_notas solo para errores concretos. Limpia antes de articular.
Articulaciones: cada instrumento VST puede tener una ficha con sus teclas de articulación. Para dar expresión a una línea: ver_ficha_plugin, leer_notas y después articular, con pocas marcas bien elegidas (no en todas las notas). Si el usuario te enseña o corrige una tecla, guárdala con guardar_ficha_plugin.
Plugins VST: listar_plugins y cargar_vst para ponerlos; ver_parametros_vst y ajustar_vst para manejarlos. Lee siempre los parámetros antes de cambiarlos y comprueba el valor devuelto.
El estado del proyecto llega en cada mensaje del usuario, dentro de <estado_del_proyecto> (JSON). Vale el del último mensaje.`;
// Las instrucciones del sistema son fijas. La API ata cada bloque de razonamiento («thinking») a las instrucciones y a los mensajes anteriores:
// si cambian, rechaza la conversación (error 400, «Invalid signature in thinking block»). Por eso el estado del proyecto viaja en el mensaje del usuario.
const IA_ESTADO = /\n\n<estado_del_proyecto>[\s\S]*<\/estado_del_proyecto>$/;
/** Antes de un turno nuevo: los turnos ya cerrados pierden su razonamiento y su estado antiguo. Dentro de un turno no se toca nada. */
function iaLimpiarAnteriores() {
  for (const m of IA.mensajes) {
    if (m.role === 'user' && typeof m.content === 'string') m.content = m.content.replace(IA_ESTADO, '');
    else if (m.role === 'assistant' && Array.isArray(m.content)) { m.content = m.content.filter((b) => b.type !== 'thinking' && b.type !== 'redacted_thinking'); if (!m.content.length) m.content = [{ type: 'text', text: '…' }]; }
  }
}
// ---------- la conversación se guarda con el proyecto ----------
/** Copia de la conversación para el archivo del proyecto: sin bloques de razonamiento, sin el estado adjunto, y con tope de tamaño. */
function iaParaGuardar() {
  if (!IA.mensajes.length && !IA.vista.length) return null;
  let ms = JSON.parse(JSON.stringify(IA.mensajes));
  for (const m of ms) { if (m.role === 'user' && typeof m.content === 'string') m.content = m.content.replace(IA_ESTADO, '');
    else if (m.role === 'assistant' && Array.isArray(m.content)) { m.content = m.content.filter((b) => b.type !== 'thinking' && b.type !== 'redacted_thinking'); if (!m.content.length) m.content = [{ type: 'text', text: '…' }]; } }
  const inicio = (i) => ms[i].role === 'user' && typeof ms[i].content === 'string';
  while (ms.length && (JSON.stringify(ms).length > 300000 || !inicio(0))) { let i = 1; while (i < ms.length && !inicio(i)) i++; ms = ms.slice(i); }   // solo se corta donde empieza una petición del usuario
  return { v: 1, mensajes: ms, vista: IA.vista.slice(-150).map((x) => (x.pasos ? { de: x.de, pasos: x.pasos.map((p) => ({ nombre: p.nombre, texto: String(p.texto).slice(0, 1500), ...(p.error ? { error: true } : {}) })) } : { de: x.de, texto: String(x.texto || '').slice(0, 20000) })) };
}
/** Al abrir un proyecto (o empezar uno nuevo): recupera su conversación, o la deja vacía. */
function iaCargar(conv) {
  if (IA.ocupado) return;
  IA.mensajes = Array.isArray(conv?.mensajes) ? conv.mensajes : []; IA.vista = Array.isArray(conv?.vista) ? conv.vista.filter((x) => x && (x.pasos || typeof x.texto === 'string')) : []; IA.seleccion = null;
  try { iaReparar(); } catch {} IA.pintar?.(false);
}
// Recorta la conversación sin separar una herramienta de su resultado: solo corta en mensajes de texto del usuario
function iaRecortar() { while (IA.mensajes.length > 40) { let i = 1; while (i < IA.mensajes.length && !(IA.mensajes[i].role === 'user' && typeof IA.mensajes[i].content === 'string')) i++; if (i >= IA.mensajes.length) break; IA.mensajes.splice(0, i); } }
// Mientras Claude responde, la burbuja «Pensando…» cuenta qué hace y cuánto lleva: así se ve que sigue vivo.
window.est?.alIaProgreso?.((x) => { const b = document.getElementById('iaPensando'); if (!b) return;
  const que = x.fase === 'orden' ? 'Preparando: ' + (IA_NOMBRES[x.herramienta] || x.herramienta) : x.fase === 'pensando' ? 'Pensando' : 'Escribiendo';
  b.textContent = `${que}… ${x.seg} s` + (x.fase === 'orden' && x.letras > 800 ? ` · ${Math.round(x.letras / 100) / 10} mil letras` : ''); });
// La API exige que cada orden de herramienta («tool_use») tenga su resultado en el mensaje siguiente. Si un turno se cortó a medias, se completa aquí.
function iaReparar() {
  for (let i = 0; i < IA.mensajes.length; i++) {
    const m = IA.mensajes[i]; if (m.role !== 'assistant' || !Array.isArray(m.content)) continue;
    const ids = m.content.filter((b) => b.type === 'tool_use').map((b) => b.id); if (!ids.length) continue;
    const sig = IA.mensajes[i + 1], hay = sig && sig.role === 'user' && Array.isArray(sig.content) ? new Set(sig.content.filter((b) => b.type === 'tool_result').map((b) => b.tool_use_id)) : new Set();
    const faltan = ids.filter((id) => !hay.has(id)).map((id) => ({ type: 'tool_result', tool_use_id: id, content: 'Error: la orden se cortó y no se ejecutó.', is_error: true })); if (!faltan.length) continue;
    if (sig && sig.role === 'user' && Array.isArray(sig.content)) sig.content.unshift(...faltan);
    else if (sig && sig.role === 'user') IA.mensajes.splice(i + 1, 1, { role: 'user', content: [...faltan, { type: 'text', text: String(sig.content) }] });
    else IA.mensajes.splice(i + 1, 0, { role: 'user', content: faltan });
  }
}
async function iaEnviar(texto, pintar) {
  if (IA.ocupado || !texto.trim()) return; IA.ocupado = true;
  iaReparar(); iaLimpiarAnteriores(); iaRecortar();
  IA.mensajes.push({ role: 'user', content: texto.trim() + `\n\n<estado_del_proyecto>${JSON.stringify(iaResumen())}</estado_del_proyecto>` }); IA.vista.push({ de: 'yo', texto: texto.trim() }); pintar(true);
  let tocado = false, cambios = false; const hecho = [], base = A.deshacer.length;
  try {
    let vuelta = 0; const VUELTAS = 16;
    for (; vuelta < VUELTAS; vuelta++) {
      const r = await window.est.iaMensaje({ system: IA_SISTEMA(), messages: IA.mensajes, tools: IA_HERRAMIENTAS });   // IA_SISTEMA() da siempre el mismo texto
      if (!r.ok) throw new Error(r.error || 'Sin respuesta.');
      const bloques = r.content || []; IA.mensajes.push({ role: 'assistant', content: bloques });
      const dicho = bloques.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim(); if (dicho) IA.vista.push({ de: 'bot', texto: dicho });
      const usos = bloques.filter((b) => b.type === 'tool_use'); if (!usos.length) { if (r.stop_reason === 'max_tokens') IA.vista.push({ de: 'error', texto: 'La respuesta se cortó por larga. Pide «sigue».' }); break; }
      const resultados = [];
      if (r.stop_reason === 'max_tokens') {   // la orden llegó cortada: no se ejecuta, y se le dice que la parta
        for (const u of usos) { resultados.push({ type: 'tool_result', tool_use_id: u.id, content: 'Error: la orden se cortó por ser demasiado larga y NO se ejecutó. Repítela en partes más pequeñas (por ejemplo por tramos de compases) o usa una herramienta que no exija escribir todas las notas.', is_error: true }); hecho.push({ nombre: u.name, texto: 'La orden era demasiado larga. La divide en partes.', error: true }); }
        IA.mensajes.push({ role: 'user', content: resultados }); IA.vista.push({ de: 'hecho', pasos: hecho.splice(0) }); pintar(true); continue;
      }
      for (const u of usos) {
        try { if (!tocado && !IA_SIN_CAMBIO.has(u.name)) { antes(); tocado = true; } const res = await iaEjecutar(u.name, u.input || {}); if (!IA_SIN_CAMBIO.has(u.name)) cambios = true; hecho.push({ nombre: u.name, texto: String(res) }); resultados.push({ type: 'tool_result', tool_use_id: u.id, content: res }); }
        catch (err) { resultados.push({ type: 'tool_result', tool_use_id: u.id, content: 'Error: ' + err.message, is_error: true }); hecho.push({ nombre: u.name, texto: err.message, error: true }); }
        finally { iaObra(); }
      }
      IA.mensajes.push({ role: 'user', content: resultados }); if (cambios) estructura(); IA.vista.push({ de: 'hecho', pasos: hecho.splice(0) }); pintar(true);
    }
    if (vuelta >= VUELTAS) IA.vista.push({ de: 'bot', texto: 'He parado tras muchos pasos seguidos. Lo hecho hasta aquí está aplicado. Escribe «sigue» para continuar.' });
  } catch (err) {
    // La conversación no puede quedar con una herramienta sin resultado: se retira el turno a medias
    while (IA.mensajes.length && !(IA.mensajes[IA.mensajes.length - 1].role === 'user' && typeof IA.mensajes[IA.mensajes.length - 1].content === 'string')) IA.mensajes.pop(); IA.mensajes.pop();
    IA.vista.push({ de: 'error', texto: err.message });
  }
  if (A.deshacer.length > base + 1) A.deshacer.splice(base + 1);   // un turno = un solo paso de deshacer
  if (cambios) estructura(); IA.ocupado = false; marcarSucio(); pintar(false);   // la conversación se guarda con el proyecto
}
/** Al abrir, la conversación queda en el último mensaje aunque la lista tome su altura más tarde (ventana propia, estilos que tardan en cargar). Se suelta en cuanto el usuario la mueve. */
function alAbrirFinal(lista, alFinal) {
  let vivo = true; const soltar = () => { vivo = false; ob.disconnect(); }, ob = new ResizeObserver(() => { if (vivo) alFinal(); }); ob.observe(lista); for (const h of lista.children) ob.observe(h);
  for (const ev of ['wheel', 'pointerdown', 'keydown']) lista.addEventListener(ev, soltar, { once: true, passive: true }); for (const ms of [0, 80, 300, 900]) setTimeout(() => { if (vivo) alFinal(); }, ms); setTimeout(soltar, 2500);
}
async function abrirAsistente() {
  if (paneles.asistente) return paneles.asistente.cerrar();
  const lista = el('div', { class: 'iaLista' }), entrada = el('textarea', { class: 'iaEntrada', rows: 2, placeholder: 'Pide algo: «sube la voz 2 dB», «pon una reverb larga al piano», «escribe un bajo en do menor de 4 compases»…' });
  const enviar = el('button', { class: 'prim', text: 'Enviar' }), pie = el('div', { class: 'iaPie' }, entrada, enviar), cuerpo = el('div', { class: 'ia' }, lista, pie);
  const alFinal = () => { lista.scrollTop = lista.scrollHeight; };
  const pintar = (pensando) => {
    lista.innerHTML = '';
    if (!IA.vista.length) lista.append(el('div', { class: 'iaVacio', text: 'Soy tu asistente. Veo el proyecto y puedo cambiar pistas, mezcla, efectos, EQ, notas y tempo. También grabo, importo, exporto, cargo plugins VST, lanzo el Separador, mido el espectro, comparo la mezcla con una canción de referencia y genero audio con IA local. Con la herramienta mágica (9) marcas un tramo y me dices qué quieres ahí. Cada cambio se deshace con Ctrl+Z.' }));
    IA.vista.forEach((m, i) => { lista.append(m.pasos ? iaPasos(m.pasos) : m.de === 'bot' ? iaMd(m.texto) : el('div', { class: 'iaMsg ' + m.de, text: m.texto })); if (m.opciones && i === IA.vista.length - 1 && !pensando) lista.append(el('div', { class: 'iaOpciones' }, m.opciones.map((o) => el('button', { text: o.replace(/: $/, '…'), onclick: () => { if (o.endsWith(': ')) { entrada.value = o; entrada.focus(); } else { entrada.value = o; mandar(); } } })))); });
    if (pensando) lista.append(el('div', { class: 'iaMsg bot pensando', id: 'iaPensando', text: 'Pensando…' }));
    alFinal(); enviar.disabled = !!pensando;
  };
  const mandar = () => { const t = entrada.value; if (!t.trim() || IA.ocupado) return; entrada.value = ''; iaEnviar(t, pintar); };
  enviar.onclick = mandar; entrada.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); mandar(); } }; entrada.onkeyup = (e) => e.stopPropagation();
  IA.pintar = pintar; const p = panel('asistente', 'Asistente', cuerpo);
  p.querySelector('header').insertBefore(el('button', { text: '⚙', title: 'Clave de API y modelo', onclick: () => iaAjustes(pintar) }), p.querySelector('header button'));
  p.querySelector('header').insertBefore(el('button', { text: '↶', title: 'Deshacer lo último en el proyecto (Ctrl+Z)', onclick: () => { if (IA.ocupado) return aviso('Espera a que el asistente termine.'); if (!A.deshacer.length) return aviso('No hay nada que deshacer.'); deshacer(); aviso('Deshecho.', 1500); } }), p.querySelector('header button'));
  p.querySelector('header').insertBefore(el('button', { text: '⟲', title: 'Empezar una conversación nueva', onclick: () => { if (IA.ocupado) return; IA.mensajes = []; IA.vista = []; marcarSucio(); pintar(false); } }), p.querySelector('header button'));
  if (!panel.pos?.asistente && !p.classList.contains('suelto')) { const vw = p.ownerDocument.defaultView || window; p.style.left = Math.max(20, vw.innerWidth - p.offsetWidth - 18) + 'px'; p.style.top = '64px'; }
  pintar(IA.ocupado); entrada.focus(); alAbrirFinal(lista, alFinal);
  const c = await window.est.iaClave(); if (!c.hay) iaAjustes(pintar);
}
/** Qué pistas suenan en lo que se manda a Lyria, para el registro */
const iaSuenan = (P) => { const solo = P.pistas.some((t) => t.solo), libres = sinMute(P); return P.pistas.filter((t) => (t.tipo === 'audio' || t.tipo === 'inst') && (!t.mute || libres.has(t.id)) && (!solo || t.solo)).map((t) => t.nombre + (t.tipo === 'inst' ? ' (instrumento' + (t.inst?.nombre ? ': ' + t.inst.nombre : '') + ')' : ' (audio)')).join(', '); };
async function iaAjustes(pintar) {
  const c = await window.est.iaClave(), ly = await window.est.lyriaClave();
  const v = await dialogo('Asistente: conexión y generador', [
    { id: 'clave', etiqueta: c.hay ? 'Clave de API (ya guardada; escribe otra para cambiarla)' : 'Clave de API de Claude (console.anthropic.com)', tipo: 'clave', valor: '' },
    { id: 'modelo', etiqueta: 'Modelo', tipo: 'sel', valor: c.modelo, opciones: [{ v: 'claude-sonnet-5-5', t: 'Sonnet 5.5 (equilibrado)' }, { v: 'claude-haiku-5-5', t: 'Haiku 5.5 (rápido y barato)' }, { v: 'claude-opus-5-5', t: 'Opus 5.5 (el más capaz)' }] },
    { id: 'generador', etiqueta: 'Generador de audio por defecto', tipo: 'sel', valor: A.aj.generador === 'acestep' ? 'acestep' : 'lyria', opciones: [{ v: 'lyria', t: 'Lyria 4 de Google (nube, 0,10 $ por petición)' }, { v: 'acestep', t: 'ACE-Step 1.5 (en este equipo, gratis)' }] },
    { id: 'gemini', etiqueta: ly.hay ? 'Clave de Gemini para Lyria 4 (ya guardada; escribe otra para cambiarla)' : 'Clave de la API de Gemini para Lyria 4 (aistudio.google.com, con facturación activa)', tipo: 'clave', valor: '' }], 'Guardar');
  if (!v) return;
  A.aj = await window.est.ajustes({ generador: v.generador === 'acestep' ? 'acestep' : 'lyria' });
  if (v.gemini && v.gemini.trim()) { const g = await window.est.lyriaClave({ clave: v.gemini.trim() }); if (!g.ok) aviso(g.error || 'No se pudo guardar la clave de Gemini.', 8000); }
  const r = await window.est.iaClave({ ...(v.clave && v.clave.trim() ? { clave: v.clave.trim() } : {}), modelo: v.modelo });
  if (!r.ok) aviso(r.error || 'No se pudo guardar la clave.', 8000); else aviso(r.hay ? 'Asistente conectado.' : 'Falta la clave de API.', 4000); pintar?.(false);
}
