// GET /api/questions
// Devuelve el banco según el plan del usuario:
//  - sin sesión o plan gratis → solo las preguntas de config/planes.json (gratis.preguntas)
//  - premium (claim del servidor, no vencido) → el banco completo
// Header opcional: Authorization: Bearer <Firebase ID token>

const { userFromEvent, isPremium } = require('../lib/firebase');
const { QUESTIONS, FREE_QUESTIONS, PLANES, json } = require('../lib/bank');

exports.handler = async function (event) {
  if (event.httpMethod !== 'GET') return json(405, { error: 'Método no permitido.' });

  const user = await userFromEvent(event);
  const premium = isPremium(user);

  return json(200, {
    plan: premium ? 'premium' : 'gratis',
    premiumUntil: premium && user.premiumUntil ? Number(user.premiumUntil) : null,
    limites: premium
      ? { preguntasPorDia: null, modos: PLANES.premium.modos, chat: PLANES.premium.chat }
      : { preguntasPorDia: PLANES.gratis.preguntasPorDia, modos: PLANES.gratis.modos, chat: PLANES.gratis.chat },
    // Para el pop-up de planes (se muestra igual a todos).
    planes: {
      gratis: { preguntasPorDia: PLANES.gratis.preguntasPorDia, totalPreguntas: FREE_QUESTIONS.length, modos: PLANES.gratis.modos, chat: PLANES.gratis.chat },
      premium: { totalPreguntas: QUESTIONS.length, modos: PLANES.premium.modos, chat: PLANES.premium.chat, chatMensajesPorDia: PLANES.premium.chatMensajesPorDia },
      precios: PLANES.precios.planes,
    },
    totalBanco: QUESTIONS.length,
    questions: premium ? QUESTIONS : FREE_QUESTIONS,
  }, { vary: 'Authorization' });
};
