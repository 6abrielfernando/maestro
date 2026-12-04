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
Responde SOLO con JSON válido, sin texto alrededor:
{"pasos":[...], "resumen":"qué vas a hacer, en una frase corta en español", "confirmar":true|false, "duda":"<si no se entiende, la pregunta; si no, vacío>"}

${LISTA}

Reglas:
- Usa los nombres de app tal como salen en la lista de apps instaladas (por ejemplo «Cubase 14», «Google Chrome»). Si no está, dilo en "duda".
- Para hacer algo dentro de una app (guardar, grabar, nueva pista…), usa sus atajos de teclado conocidos, activando la app antes.
  Cubase: Espacio = play/stop, num* = grabar, num. o num, = ir al inicio, Command+S = guardar, Command+T = nueva pista (diálogo), C = metrónomo, F3 = mezclador.
- "confirmar": true si la acción puede perder trabajo o es difícil de deshacer (cerrar apps, borrar, Escape en un diálogo con cambios, atajos que envían o publican). En lo demás, false.
- Nunca inventes acciones fuera de la lista. Nada de terminal ni de borrar archivos.
- Si la frase es una idea o nota para guardar («apunta…», «idea:…», «recuérdame pensar en…»), usa "idea".
- Si es ambiguo, pasos vacíos y una pregunta en "duda".`;

async function interpretar({ texto, clave, modelo, contexto, url }) {
  if (!clave) throw new Error('Falta la clave de API (Ajustes de Respondo).');
  const r = await fetch(url || 'https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': clave, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: modelo,
      max_tokens: 800,
      system: [{ type: 'text', text: SISTEMA, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: `Sistema: ${contexto.sistema}
App al frente: ${contexto.alFrente || '—'}
Apps abiertas: ${contexto.abiertas.join(', ') || '—'}
Apps instaladas: ${contexto.instaladas.join(', ')}
Atajos de Apple: ${contexto.atajos.join(', ') || '—'}

Orden de Fernando: «${texto}»` }],
    }),
    signal: AbortSignal.timeout(30000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(r.status === 401 ? 'La clave de API no es válida.' : j?.error?.message || `HTTP ${r.status}`);
  const t = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  const m = t.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('No entendí la respuesta de Claude.');
  const plan = JSON.parse(m[0]);
  plan.pasos = Array.isArray(plan.pasos) ? plan.pasos.slice(0, 12) : [];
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
