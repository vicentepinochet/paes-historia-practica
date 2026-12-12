// POST /api/respuesta { id, elegida }
// Registra una respuesta para el ranking. El servidor corrige con su propio banco
// (no confía en si el celular dice que estuvo bien), mide el tiempo entre
// respuestas y recalcula el puntaje del día y la racha.

const { userFromEvent, isPremium, db, hasServiceAccount } = require('../lib/firebase');
const { BY_ID, PLANES, json } = require('../lib/bank');
const { registrarRespuesta } = require('../lib/ranking');

const FREE_IDS = new Set(PLANES.gratis.preguntas || []);

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { message: 'Método no permitido' });
  const user = await userFromEvent(event);
  if (!user) return json(401, { message: 'Inicia sesión para sumar puntos.' });
  if (!hasServiceAccount()) return json(503, { message: 'El ranking todavía no está habilitado.' });

  let body = {};
  try { body = JSON.parse(event.body || '{}'); } catch (e) {}
  const pregunta = BY_ID.get(body.id);
  const elegida = Number(body.elegida);
  if (!pregunta || !Number.isInteger(elegida) || elegida < 0 || elegida > 3) return json(400, { message: 'Respuesta inválida.' });
  if (pregunta.bonus) return json(200, { registrada: false, motivo: 'bonus' });

  const plan = isPremium(user) ? 'premium' : 'gratis';
  if (plan === 'gratis' && !FREE_IDS.has(pregunta.id)) return json(403, { message: 'Pregunta fuera de tu plan.' });

  try {
    const r = await registrarRespuesta(db(), { uid: user.uid, plan, pregunta, elegida });
    return json(200, r);
  } catch (err) {
    console.error('respuesta', err.message);
    return json(500, { message: 'No se pudo registrar la respuesta.' });
  }
};
