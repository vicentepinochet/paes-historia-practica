// Dar o quitar Premium a mano (pruebas, beta, regalos) mientras no exista el pago con Flow.
//
// Requiere la cuenta de servicio de Firebase en un archivo .env local (que NO va al repo):
//   FIREBASE_SERVICE_ACCOUNT={...json completo de la cuenta de servicio...}
//
// Uso:
//   node --env-file=.env tools/premium.js dar   <correo> [días]   (por defecto 30 días)
//   node --env-file=.env tools/premium.js quitar <correo>
//   node --env-file=.env tools/premium.js ver   <correo>
//
// El usuario ve el cambio la próxima vez que se renueve su sesión (máx. 1 hora)
// o al cerrar sesión y volver a entrar.

const { FieldValue } = require('firebase-admin/firestore');
const { getAuth, db, app, hasServiceAccount } = require('../netlify/lib/firebase');

async function main() {
  const [accion, correo, diasArg] = process.argv.slice(2);
  if (!['dar', 'quitar', 'ver'].includes(accion) || !correo) {
    console.log('Uso: node --env-file=.env tools/premium.js dar|quitar|ver <correo> [días]');
    process.exit(1);
  }
  if (!hasServiceAccount()) {
    console.error('Falta FIREBASE_SERVICE_ACCOUNT en el archivo .env');
    process.exit(1);
  }
  const auth = getAuth(app());
  const user = await auth.getUserByEmail(correo);
  const claims = user.customClaims || {};

  if (accion === 'ver') {
    const vence = claims.premiumUntil ? new Date(claims.premiumUntil).toLocaleString('es-CL') : '—';
    console.log(`${correo}: premium=${claims.premium === true} · vence: ${vence}`);
    return;
  }

  if (accion === 'dar') {
    const dias = Number(diasArg) || 30;
    const until = Date.now() + dias * 24 * 60 * 60 * 1000;
    await auth.setCustomUserClaims(user.uid, { ...claims, premium: true, premiumUntil: until });
    await db().collection('entitlements').doc(user.uid).set({
      plan: 'premium', status: 'active', source: 'manual',
      currentPeriodEnd: new Date(until), updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    console.log(`Premium activado para ${correo} hasta ${new Date(until).toLocaleString('es-CL')}`);
  } else {
    const { premium, premiumUntil, ...rest } = claims;
    await auth.setCustomUserClaims(user.uid, rest);
    await db().collection('entitlements').doc(user.uid).set({
      status: 'inactive', updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    console.log(`Premium quitado a ${correo}`);
  }
}

main().catch(err => { console.error('Error:', err.message); process.exit(1); });
