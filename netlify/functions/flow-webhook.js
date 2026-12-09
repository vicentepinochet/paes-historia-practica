// POST /api/flow-webhook  (urlConfirmation de Flow)
// Flow envía `token` (x-www-form-urlencoded). Se consulta el estado real del pago
// y, si está pagado, se activa Premium. Responder 200 = aviso aceptado.

const { procesarPago } = require('../lib/pagos');

function tokenDe(event) {
  const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString() : (event.body || '');
  return new URLSearchParams(raw).get('token') || (event.queryStringParameters || {}).token || null;
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: '' };
  const token = tokenDe(event);
  if (!token) return { statusCode: 400, body: 'falta token' };
  try {
    const r = await procesarPago(token);
    console.log('flow-webhook', r.commerceOrder, r.estado);
    return { statusCode: 200, body: 'ok' };
  } catch (err) {
    // Error de nuestro lado: no respondemos 200 para que el aviso no se dé por aceptado.
    console.error('flow-webhook', err.message);
    return { statusCode: 500, body: 'error' };
  }
};

module.exports.tokenDe = tokenDe;
