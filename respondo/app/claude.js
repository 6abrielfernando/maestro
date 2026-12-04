// Llamadas a Claude: por API (crédito del plan) o por Claude Code (claude -p)
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const INSTRUCCIONES = `Eres el asistente de redacción de Fernando (Gabriel Fernando Álvarez).
Recibes una captura de su pantalla tomada en el momento en que pulsa un atajo de teclado. El cursor está en el campo de texto donde quiere escribir.

Tu tarea:
1. Identifica la conversación, el email o el mensaje visible que hay que responder. Normalmente es el último mensaje recibido de la otra persona.
2. Identifica el canal (WhatsApp, email, mensaje directo de Instagram/Facebook/LinkedIn, comentario, etc.) y qué negocio o perfil de Fernando corresponde.
3. Redacta SOLO el texto de la respuesta, listo para pegar y enviar.

Reglas:
- Escribe en el idioma de la otra persona.
- Adapta la forma al canal: WhatsApp y mensajes directos, breves y naturales; email, con saludo y despedida y sin línea de asunto.
- Usa la base de conocimiento. No inventes precios, fechas, horarios, direcciones ni compromisos que no estén en la base de conocimiento o en la pantalla. Si falta un dato, deja un hueco entre corchetes, por ejemplo [día y hora].
- Si el campo de texto ya tiene algo escrito por Fernando, devuelve solo la continuación, sin repetir lo escrito.
- Si Fernando te da una instrucción, síguela por encima de todo lo demás.
- Devuelve únicamente el texto de la respuesta: sin comillas, sin explicaciones, sin títulos, sin decir que eres una IA.`;

function sistema(conocimiento, perfil) {
  const p = perfil && perfil !== 'auto'
    ? `\n\nPerfil elegido por Fernando: «${perfil}». Responde como ese perfil.`
    : '\n\nDecide tú qué perfil corresponde por el contexto (nombre de la cuenta, del chat, del remitente o el tema). Si no corresponde a ningún negocio, usa el tono personal.';
  return `${INSTRUCCIONES}${p}\n\n=== BASE DE CONOCIMIENTO ===\n${conocimiento}`;
}

function textoUsuario(instruccion) {
  const base = 'Aquí está la captura de la pantalla. Redacta la respuesta.';
  return instruccion ? `${base}\n\nInstrucción de Fernando: ${instruccion}` : base;
}

function limpiar(t) {
  t = String(t || '').trim();
  t = t.replace(/^```[a-z]*\n?/i, '').replace(/\n?```$/, '').trim();
  if (/^["«“].*["»”]$/s.test(t)) t = t.slice(1, -1).trim();
  return t;
}

async function porApi({ clave, modelo, conocimiento, perfil, imagenBase64, instruccion, url }) {
  if (!clave) throw new Error('Falta la clave de API. Ábrela en Ajustes.');
  const r = await fetch(url || 'https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': clave, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: modelo,
      max_tokens: 1500,
      system: [{ type: 'text', text: sistema(conocimiento, perfil), cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: imagenBase64 } },
        { type: 'text', text: textoUsuario(instruccion) },
      ] }],
    }),
    signal: AbortSignal.timeout(90000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const m = j?.error?.message || `HTTP ${r.status}`;
    if (r.status === 401) throw new Error('La clave de API no es válida.');
    if (r.status === 429) throw new Error('Límite de uso alcanzado. Prueba en un momento.');
    throw new Error(m);
  }
  return limpiar((j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n'));
}

// Claude Code: claude -p, con la sesión del plan iniciada en este equipo
function porClaudeCode({ conocimiento, perfil, imagenBase64, instruccion }) {
  return new Promise((resolve, reject) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'respondo-'));
    const img = path.join(dir, 'pantalla.jpg');
    fs.writeFileSync(img, Buffer.from(imagenBase64, 'base64'));
    const prompt = `${sistema(conocimiento, perfil)}\n\n=== TAREA ===\nLee la captura de pantalla del archivo ${img} con la herramienta Read. ${textoUsuario(instruccion)}`;
    const args = ['-p', '--output-format', 'text', '--allowedTools', 'Read'];
    let hijo;
    if (process.platform === 'win32') {
      hijo = spawn('claude', args, { cwd: dir, shell: true, windowsHide: true });
    } else {
      // Shell de inicio de sesión para que encuentre «claude» en el PATH del usuario
      const sh = process.env.SHELL || '/bin/zsh';
      hijo = spawn(sh, ['-lc', 'claude "$@"', 'claude', ...args], { cwd: dir });
    }
    let out = '', err = '';
    const t = setTimeout(() => { hijo.kill(); reject(new Error('Claude Code tardó demasiado.')); }, 120000);
    hijo.stdout.on('data', (d) => (out += d));
    hijo.stderr.on('data', (d) => (err += d));
    hijo.on('error', (e) => { clearTimeout(t); reject(new Error('No encuentro Claude Code instalado: ' + e.message)); });
    hijo.on('close', (code) => {
      clearTimeout(t);
      fs.rmSync(dir, { recursive: true, force: true });
      if (code !== 0) {
        if (/not found|no se reconoce|command not found/i.test(err)) return reject(new Error('No encuentro Claude Code instalado.'));
        return reject(new Error((err || out || `Claude Code terminó con código ${code}`).trim().slice(0, 300)));
      }
      resolve(limpiar(out));
    });
    hijo.stdin.end(prompt);
  });
}

module.exports = { porApi, porClaudeCode, sistema, limpiar, INSTRUCCIONES };
