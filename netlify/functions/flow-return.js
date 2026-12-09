// /api/flow-return  (urlReturn de Flow)
// Flow devuelve al alumno aquí después de pagar (con `token`, por GET o POST).
// Se procesa el pago (por si el webhook aún no llegó) y se redirige a la app
// con ?pago=<estado>, para que muestre el resultado y refresque su sesión.

const { procesarPago } = require('../lib/pagos');
const { tokenDe } = require('./flow-webhook');

exports.handler = async (event) => {
  const token = tokenDe(event);
  let estado = 'desconocido';
  if (token) {
    try { estado = (await procesarPago(token)).estado; }
    catch (err) { console.error('flow-return', err.message); estado = 'error'; }
  }
  return {
    statusCode: 303,
    headers: { location: `/?pago=${encodeURIComponent(estado)}`, 'cache-control': 'no-store' },
    body: '',
  };
};
