// Órdenes por voz: Claude convierte lo que dices en pasos de una lista cerrada de acciones.
const LISTA = `Acciones disponibles (usa solo estas):
- {"accion":"abrir_app","app":"<nombre exacto de la lista de apps instaladas>"}
- {"accion":"cerrar_app","app":"<nombre>"}               (cierre normal; si hay algo sin guardar, la app pregunta)
- {"accion":"ocultar_app","app":"<nombre>"}               (solo Mac)
- {"accion":"activar_app","app":"<nombre>"}               (traerla al frente)
- {"accion":"atajo","teclas":"Command+Shift+S","app":"<opcional: activarla antes>"}
     Teclas: Command, Shift, Alt (Option), Control + una tecla: letra, número, Space, Enter, Escape, Tab, Delete, Left, Right, Up, Down, F1–F12, num0–num9, num*, num+, num-.
- {"accion":"escribir","texto":"<texto>"}                 (lo escribe donde esté el cursor)
- {"accion":"abrir_url","url":"https://…"}
- {"accion":"buscar_archivo","consulta":"<parte del nombre>"} (muestra resultados para elegir)
- {"accion":"ventana","posicion":"izquierda|derecha|maximizar|centro"} (ventana de la app al frente)
- {"accion":"volumen","nivel":"0-100|silencio|sonido"}
- {"accion":"atajo_apple","nombre":"<nombre exacto de la lista de Atajos de Apple>"}
- {"accion":"idea","texto":"<la idea, limpia>"}            (la guarda en el segundo cerebro, 2brain/RAW)
- {"accion":"respondo","instruccion":"<opcional>"}         (borrador de respuesta con Respondo en el campo activo)
- {"accion":"esperar","segundos":1}`;

const SISTEMA = `Eres la Consola de Fernando: conviertes lo que dice por voz en acciones sobre su ordenador.
Responde SIEMPRE llamando a la herramienta «plan».

${LISTA}

Reglas:
- Actúa. Pregunta solo si de verdad no se puede deducir nada razonable.
- «El navegador», «internet», «busca en Google X» → el navegador predeterminado (te lo indico). «Abre YouTube» → abrir_url https://www.youtube.com.
  «Busca X» sin más → abrir_url https://www.google.com/search?q=X en el navegador predeterminado.
- Usa los nombres de app tal como salen en la lista de apps instaladas («Cubase 14», «Google Chrome»). Acepta nombres aproximados o mal transcritos (Handy a veces se equivoca): elige el más parecido.
- Para hacer algo dentro de una app (guardar, grabar, nueva pista…), usa sus atajos de teclado conocidos, activando la app antes.
  Cubase: Espacio = play/stop, num* = grabar, num. = ir al inicio, Command+S = guardar, C = metrónomo, F3 = mezclador.
- "confirmar": true si puede perder trabajo o es difícil de deshacer (cerrar apps, borrar, Escape con cambios, atajos que envían o publican).
- Nunca inventes acciones fuera de la lista. Nada de terminal ni de borrar archivos.
- Si la frase es una idea o nota para guardar («apunta…», «idea:…»), usa "idea".
- Si preguntas, pon la pregunta en "duda" y, si hay opciones claras, hasta 4 en "opciones" (texto corto que se pueda pulsar como respuesta).
- Si Fernando responde a una pregunta tuya anterior, combina ambas cosas y actúa.`;

const HERRAMIENTA = {
  name: 'plan',
  description: 'Plan de acciones para la orden de Fernando.',
  input_schema: {
    type: 'object',
    properties: {
      pasos: { type: 'array', items: { type: 'object', properties: { accion: { type: 'string' } }, required: ['accion'], additionalProperties: true } },
      resumen: { type: 'string', description: 'Qué vas a hacer, una frase corta en español' },
      confirmar: { type: 'boolean' },
      duda: { type: 'string', description: 'Pregunta si no se puede actuar; vacío si se actúa' },
      opciones: { type: 'array', items: { type: 'string' }, maxItems: 4 },
    },
    required: ['pasos', 'resumen', 'confirmar'],
  },
};

async function interpretar({ texto, clave, modelo, contexto, url, antes }) {
  if (!clave) throw new Error('Falta la clave de API (Ajustes de Respondo).');
  const previo = (antes || []).map((x) => `Antes dijo: «${x.texto}». Le preguntaste: «${x.duda}».`).join('\n');
  const r = await fetch(url || 'https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': clave, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: modelo,
      max_tokens: 900,
      system: [{ type: 'text', text: SISTEMA, cache_control: { type: 'ephemeral' } }],
      tools: [HERRAMIENTA],
      tool_choice: { type: 'tool', name: 'plan' },
      messages: [{ role: 'user', content: `Sistema: ${contexto.sistema}
Navegador predeterminado: ${contexto.navegador || 'desconocido'}
App al frente: ${contexto.alFrente || '—'}
Apps abiertas: ${contexto.abiertas.join(', ') || '—'}
Apps instaladas: ${contexto.instaladas.join(', ')}
Atajos de Apple: ${contexto.atajos.join(', ') || '—'}
${previo ? '\n' + previo + '\nAhora responde:' : '\nOrden de Fernando:'} «${texto}»` }],
    }),
    signal: AbortSignal.timeout(30000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(r.status === 401 ? 'La clave de API no es válida.' : j?.error?.message || `HTTP ${r.status}`);
  let plan = (j.content || []).find((c) => c.type === 'tool_use')?.input;
  if (!plan) { // por si el modelo contesta en texto
    const m = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('').match(/\{[\s\S]*\}/);
    try { plan = m && JSON.parse(m[0]); } catch { plan = null; }
  }
  if (!plan) throw new Error('Claude no devolvió un plan. Repite la orden con otras palabras.');
  plan.pasos = Array.isArray(plan.pasos) ? plan.pasos.slice(0, 12) : [];
  plan.opciones = Array.isArray(plan.opciones) ? plan.opciones.slice(0, 4).map(String) : [];
  return plan;
}

const PERMITIDAS = new Set(['abrir_app', 'cerrar_app', 'ocultar_app', 'activar_app', 'atajo', 'escribir', 'abrir_url', 'buscar_archivo', 'ventana', 'volumen', 'atajo_apple', 'idea', 'respondo', 'esperar']);
const RIESGO = new Set(['cerrar_app']);

/** Revisa el plan: quita lo que no está en la lista y fuerza confirmación si hace falta. */
function revisar(plan) {
  plan.pasos = plan.pasos.filter((p) => p && PERMITIDAS.has(p.accion));
  if (plan.pasos.some((p) => RIESGO.has(p.accion))) plan.confirmar = true;
  // Atajos que suelen enviar o borrar: siempre con confirmación
  if (plan.pasos.some((p) => p.accion === 'atajo' && /(enter|return|delete|backspace|borrar|supr)$/i.test(String(p.teclas || '')))) plan.confirmar = true;
  for (const p of plan.pasos) if (p.accion === 'abrir_url' && !/^https?:\/\//i.test(String(p.url || ''))) p.accion = 'invalida';
  plan.pasos = plan.pasos.filter((p) => p.accion !== 'invalida');
  return plan;
}

module.exports = { interpretar, revisar, SISTEMA };
