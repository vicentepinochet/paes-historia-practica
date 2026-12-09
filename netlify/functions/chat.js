// POST /api/chat — chat de dudas sobre UNA pregunta del banco.
//
// Protecciones:
//  1. Exige sesión: Authorization: Bearer <Firebase ID token>      → si no, 401
//  2. Exige premium (claim del servidor) si el plan gratis no incluye chat → si no, 403
//  3. El cliente manda solo { id, message, history }: la pregunta, alternativas y
//     explicaciones se buscan AQUÍ en el banco, así no sirve como chatbot general.
//  4. Tope de mensajes por usuario por día (Firestore, colección `usage`)    → 429
//  5. Largo de mensaje/historial y max_tokens fijos (config/planes.json).
//
// Variables de entorno (las pone Vicente en Netlify, nunca en el repo):
//  ANTHROPIC_API_KEY, FIREBASE_SERVICE_ACCOUNT, ANTHROPIC_MODEL (opcional).

const Anthropic = require('@anthropic-ai/sdk');
const { FieldValue } = require('firebase-admin/firestore');
const { userFromEvent, isPremium, db, hasServiceAccount } = require('../lib/firebase');
const { BY_ID, PLANES, json } = require('../lib/bank');

const CFG = PLANES.chat;
const MODEL = process.env.ANTHROPIC_MODEL || CFG.modelo;
const LETTERS = ['A', 'B', 'C', 'D'];

function chatAllowed(premium) {
  return premium ? PLANES.premium.chat : PLANES.gratis.chat;
}
function dailyLimit(premium) {
  return premium ? PLANES.premium.chatMensajesPorDia : (PLANES.gratis.chatMensajesPorDia || 0);
}

// Fecha del día en Chile, para que el cupo se reinicie a medianoche chilena.
function todayCL() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date());
}

// Reserva un mensaje del cupo diario. Devuelve false si ya se agotó.
async function reserveMessage(uid, limit) {
  const ref = db().collection('usage').doc(uid);
  const day = todayCL();
  return db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const d = snap.exists ? snap.data() : {};
    const used = d.chatDay === day ? (d.chatCount || 0) : 0;
    if (used >= limit) return false;
    tx.set(ref, { chatDay: day, chatCount: used + 1, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return true;
  });
}

// Suma tokens usados (para saber el costo real por usuario). No bloquea si falla.
function recordUsage(uid, usage) {
  if (!usage) return Promise.resolve();
  return db().collection('usage').doc(uid).set({
    inputTokens: FieldValue.increment(usage.input_tokens || 0),
    outputTokens: FieldValue.increment(usage.output_tokens || 0),
  }, { merge: true }).catch(err => console.warn('No se pudo registrar el uso:', err.message));
}

function systemPrompt(q) {
  const optionsBlock = q.options.map((opt, i) => {
    const tag = i === q.correct ? ' (CORRECTA)' : '';
    const exp = q.optionExplanations && q.optionExplanations[i] ? ` — ${q.optionExplanations[i]}` : '';
    return `${LETTERS[i]}. ${opt}${tag}${exp}`;
  }).join('\n');

  return `Eres un profesor que ayuda a un estudiante chileno a prepararse para la prueba PAES de Historia y Ciencias Sociales.
Estás ayudando SOLO con esta pregunta específica (eje: ${q.eje}, código ${q.code}):

PREGUNTA:
${q.question}

ALTERNATIVAS:
${optionsBlock}

EXPLICACIÓN GENERAL:
${q.explanation || '(no disponible)'}

Responde de forma breve y clara (máximo un par de párrafos cortos), en español, enfocándote solo en resolver la duda puntual del estudiante sobre esta pregunta (por ejemplo por qué una alternativa es incorrecta, o contexto histórico/económico adicional relacionado). No repitas toda la explicación si no es necesario. Si el estudiante pregunta algo sin relación con esta pregunta, redirígelo amablemente a enfocarse en ella.`;
}

exports.handler = async function (event) {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Método no permitido.' });

  // 1. Sesión
  const user = await userFromEvent(event);
  if (!user) return json(401, { error: 'login', message: 'Inicia sesión para usar el chat.' });

  // 2. Plan
  const premium = isPremium(user);
  if (!chatAllowed(premium)) return json(403, { error: 'premium', message: 'El chat con IA es parte de Premium.' });

  // Configuración del servidor
  if (!process.env.ANTHROPIC_API_KEY || !hasServiceAccount()) {
    console.error('Chat sin configurar: falta ANTHROPIC_API_KEY o FIREBASE_SERVICE_ACCOUNT');
    return json(503, { error: 'config', message: 'El chat todavía no está disponible.' });
  }

  // 3. Datos de entrada
  let payload;
  try { payload = JSON.parse(event.body || '{}'); }
  catch (e) { return json(400, { error: 'json', message: 'Solicitud inválida.' }); }

  const q = BY_ID.get(String(payload.id || ''));
  if (!q) return json(404, { error: 'pregunta', message: 'No encontré esa pregunta.' });
  if (q.bonus && !premium) return json(403, { error: 'premium', message: 'El chat con IA es parte de Premium.' });

  const userMessage = String(payload.message || '').slice(0, CFG.largoMensaje).trim();
  if (!userMessage) return json(400, { error: 'vacio', message: 'Escribe tu duda.' });

  const history = (Array.isArray(payload.history) ? payload.history : [])
    .slice(-CFG.turnosHistorial * 2)
    .map(m => ({
      role: m && m.role === 'assistant' ? 'assistant' : 'user',
      content: String((m && m.text) || '').slice(0, 1500),
    }))
    .filter(m => m.content);
  // La API exige que el primer mensaje sea del usuario.
  while (history.length && history[0].role !== 'user') history.shift();

  // 4. Cupo diario
  try {
    const ok = await reserveMessage(user.uid, dailyLimit(premium));
    if (!ok) return json(429, { error: 'cupo', message: 'Llegaste al máximo de mensajes del chat por hoy. Mañana se renueva.' });
  } catch (err) {
    console.error('Error al revisar el cupo del chat:', err);
    return json(503, { error: 'cupo', message: 'No pude responder en este momento. Intenta de nuevo más tarde.' });
  }

  // 5. Llamada al modelo
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 20000, maxRetries: 1 });
  try {
    const response = await client.messages.create({
      model: MODEL,
      max_tokens: CFG.maxTokens,
      // Respuestas cortas: sin razonamiento extendido, para que no consuma el tope de tokens.
      thinking: { type: 'disabled' },
      output_config: { effort: 'low' },
      system: systemPrompt(q),
      messages: [...history, { role: 'user', content: userMessage }],
    });

    recordUsage(user.uid, response.usage);

    if (response.stop_reason === 'refusal') {
      return json(200, { reply: 'No puedo ayudarte con eso. Pregúntame algo sobre esta pregunta de historia.' });
    }
    const reply = response.content
      .filter(b => b.type === 'text')
      .map(b => b.text)
      .join('')
      .trim();
    return json(200, { reply: reply || 'No pude generar una respuesta.' });
  } catch (error) {
    if (error instanceof Anthropic.RateLimitError) {
      console.error('Anthropic: límite de uso', error.message);
    } else if (error instanceof Anthropic.AuthenticationError) {
      console.error('Anthropic: clave inválida');
    } else if (error instanceof Anthropic.APIError) {
      console.error(`Anthropic: error ${error.status}`, error.message);
    } else {
      console.error('Chat: error inesperado', error);
    }
    return json(502, { error: 'ia', message: 'No pude responder en este momento. Intenta de nuevo más tarde.' });
  }
};
