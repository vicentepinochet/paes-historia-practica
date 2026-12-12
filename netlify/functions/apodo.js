// GET  /api/apodo            → { apodo }  (el apodo del usuario con sesión, o null)
// POST /api/apodo {apodo}    → guarda el apodo (único, validado en el servidor)

const { userFromEvent, db, hasServiceAccount } = require('../lib/firebase');
const { guardarApodo } = require('../lib/ranking');
const { json } = require('../lib/bank');

exports.handler = async (event) => {
  const user = await userFromEvent(event);
  if (!user) return json(401, { message: 'Inicia sesión para elegir tu apodo.' });
  if (!hasServiceAccount()) return json(503, { message: 'El ranking todavía no está habilitado.' });

  try {
    if (event.httpMethod === 'GET') {
      const snap = await db().collection('jugadores').doc(user.uid).get();
      return json(200, { apodo: snap.exists ? (snap.data().apodo || null) : null });
    }
    if (event.httpMethod === 'POST') {
      let body = {};
      try { body = JSON.parse(event.body || '{}'); } catch (e) {}
      const r = await guardarApodo(db(), user.uid, body.apodo);
      return r.ok ? json(200, { apodo: r.apodo }) : json(400, { message: r.message });
    }
    return json(405, { message: 'Método no permitido' });
  } catch (err) {
    console.error('apodo', err.message);
    return json(500, { message: 'No pudimos guardar tu apodo. Intenta de nuevo.' });
  }
};
