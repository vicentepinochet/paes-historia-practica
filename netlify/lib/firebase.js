// Firebase Admin para las funciones de Netlify.
//
// Credenciales: variable de entorno FIREBASE_SERVICE_ACCOUNT con el JSON
// completo de la cuenta de servicio (la pone Vicente en Netlify; nunca en el repo).
// Sin ella, igual se pueden VERIFICAR tokens de usuarios (solo requiere el
// projectId), pero no leer/escribir Firestore ni cambiar el estado premium.

const { initializeApp, getApps, cert } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore } = require('firebase-admin/firestore');

const PROJECT_ID = 'practica-historia';

function hasServiceAccount() {
  return !!process.env.FIREBASE_SERVICE_ACCOUNT;
}

function app() {
  if (getApps().length) return getApps()[0];
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (raw) {
    return initializeApp({ credential: cert(JSON.parse(raw)), projectId: PROJECT_ID });
  }
  return initializeApp({ projectId: PROJECT_ID });
}

// Devuelve el token decodificado del usuario, o null si no hay token o es inválido.
async function userFromEvent(event) {
  const h = event.headers || {};
  const header = h.authorization || h.Authorization || '';
  const m = header.match(/^Bearer (.+)$/);
  if (!m) return null;
  try {
    return await getAuth(app()).verifyIdToken(m[1]);
  } catch (e) {
    return null;
  }
}

// Premium = claim `premium: true` puesto por el servidor, y no vencido.
// `premiumUntil` va en milisegundos; si no existe, no vence.
function isPremium(user) {
  if (!user || user.premium !== true) return false;
  return !user.premiumUntil || Number(user.premiumUntil) > Date.now();
}

function db() {
  return getFirestore(app());
}

module.exports = { app, userFromEvent, isPremium, db, hasServiceAccount, getAuth };
