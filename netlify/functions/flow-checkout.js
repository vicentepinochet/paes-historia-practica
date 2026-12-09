// POST /api/flow-checkout  { plan: "mensual" | "pase-paes" }
// Crea el cobro en Flow para el usuario con sesión y devuelve { url } para
// redirigirlo a pagar. El precio sale de config/planes.json, nunca del cliente.

const crypto = require('crypto');
const { FieldValue } = require('firebase-admin/firestore');
const { userFromEvent, db, hasServiceAccount } = require('../lib/firebase');
const flow = require('../lib/flow');
const { precioPorId } = require('../lib/pagos');
const { json } = require('../lib/bank');

function siteUrl(event) {
  const env = process.env.SITE_URL || process.env.DEPLOY_PRIME_URL || process.env.URL;
  if (env) return env.replace(/\/+$/, '');
  const h = event.headers || {};
  const proto = h['x-forwarded-proto'] || 'https';
  return `${proto}://${h.host}`;
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { message: 'Método no permitido' });

  const user = await userFromEvent(event);
  if (!user) return json(401, { message: 'Inicia sesión para contratar Premium.' });
  if (!user.email) return json(400, { message: 'Tu cuenta necesita un correo para pagar.' });

  let body = {};
  try { body = JSON.parse(event.body || '{}'); } catch (e) {}
  const plan = precioPorId(body.plan);
  if (!plan) return json(400, { message: 'Plan desconocido.' });

  let flowListo = false;
  try { flowListo = !!flow.config(); } catch (e) { return json(503, { message: 'Los pagos todavía no están habilitados.' }); }
  if (!flowListo || !hasServiceAccount()) {
    return json(503, { message: 'Los pagos todavía no están habilitados. Vuelve pronto.' });
  }

  const commerceOrder = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  const base = siteUrl(event);
  try {
    await db().collection('orders').doc(commerceOrder).set({
      uid: user.uid, email: user.email, planId: plan.id, amount: plan.precio,
      status: 'creado', createdAt: FieldValue.serverTimestamp(),
    });
    const pago = await flow.createPayment({
      commerceOrder,
      subject: `Práctica Historia PAES · ${plan.nombre}`,
      amount: plan.precio,
      email: user.email,
      urlConfirmation: `${base}/api/flow-webhook`,
      urlReturn: `${base}/api/flow-return`,
      optional: { uid: user.uid, plan: plan.id },
    });
    await db().collection('orders').doc(commerceOrder).update({ flowToken: pago.token, flowOrder: pago.flowOrder || null });
    return json(200, { url: pago.redirectUrl });
  } catch (err) {
    console.error('flow-checkout', err.message);
    return json(502, { message: 'No pudimos iniciar el pago. Intenta de nuevo en unos minutos.' });
  }
};
