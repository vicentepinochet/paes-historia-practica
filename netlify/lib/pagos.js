// Activar Premium a partir de un pago de Flow.
//
// Cada cobro se registra en `orders/{commerceOrder}` al crearlo (uid, plan, monto).
// Cuando Flow avisa (webhook) o el alumno vuelve (urlReturn), se consulta el
// estado REAL en Flow con el token y, si está pagado y el monto coincide, se
// extiende Premium. Una transacción en la orden evita activarlo dos veces.

const { FieldValue } = require('firebase-admin/firestore');
const { db, app, getAuth } = require('./firebase');
const { getStatus, STATUS } = require('./flow');
const { PLANES } = require('./bank');

const DAY_MS = 24 * 60 * 60 * 1000;

function precioPorId(id) {
  return (PLANES.precios.planes || []).find(p => p.id === id) || null;
}

// Hasta cuándo queda Premium al pagar `plan`, partiendo de lo que ya tenía.
function nuevoVencimiento(plan, premiumUntilActual, ahora = Date.now()) {
  const base = Math.max(ahora, Number(premiumUntilActual) || 0);
  if (plan.hasta) {
    const hasta = new Date(plan.hasta + 'T23:59:59-03:00').getTime();
    return Math.max(hasta, base);
  }
  return base + (plan.dias || 30) * DAY_MS;
}

async function activarPremium(uid, premiumUntil, detalle) {
  const auth = getAuth(app());
  const user = await auth.getUser(uid);
  const claims = user.customClaims || {};
  await auth.setCustomUserClaims(uid, { ...claims, premium: true, premiumUntil });
  await db().collection('entitlements').doc(uid).set({
    plan: 'premium', status: 'active', source: 'flow',
    currentPeriodEnd: new Date(premiumUntil), updatedAt: FieldValue.serverTimestamp(),
    ...detalle,
  }, { merge: true });
}

// Procesa un token de Flow. Devuelve { estado, commerceOrder, premiumUntil? }.
async function procesarPago(token) {
  const st = await getStatus(token);
  const estado = STATUS[st.status] || 'desconocido';
  const orderRef = db().collection('orders').doc(String(st.commerceOrder));

  const resultado = await db().runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) return { estado: 'orden-desconocida' };
    const order = snap.data();
    if (order.status === 'pagado') return { estado: 'pagado', yaProcesado: true, premiumUntil: order.premiumUntil };
    if (estado !== 'pagado') {
      tx.update(orderRef, { status: estado, flowOrder: st.flowOrder || null, updatedAt: FieldValue.serverTimestamp() });
      return { estado };
    }
    if (Number(st.amount) !== Number(order.amount) || st.currency !== 'CLP') {
      tx.update(orderRef, { status: 'monto-no-coincide', flowAmount: Number(st.amount), updatedAt: FieldValue.serverTimestamp() });
      return { estado: 'monto-no-coincide' };
    }
    // Marcamos la orden como pagada dentro de la transacción; el claim se fija después.
    tx.update(orderRef, { status: 'pagado', flowOrder: st.flowOrder || null, paidAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    return { estado: 'pagado', order };
  });

  if (resultado.order) {
    const { uid, planId } = resultado.order;
    const plan = precioPorId(planId) || { dias: 30 };
    const user = await getAuth(app()).getUser(uid);
    const premiumUntil = nuevoVencimiento(plan, (user.customClaims || {}).premiumUntil);
    await activarPremium(uid, premiumUntil, { lastOrder: String(st.commerceOrder), lastPlan: planId });
    await orderRef.update({ premiumUntil });
    return { estado: 'pagado', commerceOrder: st.commerceOrder, premiumUntil };
  }
  return { ...resultado, commerceOrder: st.commerceOrder };
}

module.exports = { procesarPago, precioPorId, nuevoVencimiento };
