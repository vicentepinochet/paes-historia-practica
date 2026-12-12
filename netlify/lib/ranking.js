// Lógica del ranking: apodos, registro de respuestas, puntaje diario y racha.
//
// Firestore (solo lo escribe el servidor; el cliente no tiene acceso):
//   jugadores/{uid}                          { apodo, racha: {actual, ultimoDia, mejor, temporada} }
//   apodos/{clave}                           { uid }   (reserva: un apodo por persona)
//   respuestas/{uid}_{AAAA-MM-DD}            { uid, fecha, sal, plan, items: [{id, ok, dif, t, dt}],
//                                              puntos, rachaActivada }
//   rankings/mes-AAAA-MM/usuarios/{uid}      { apodo, puntos, dias: {fecha: puntos} }
//   rankings/racha-<temporada>/usuarios/{uid}{ apodo, dias (mejor racha), actual }
//
// Todo está en funciones puras (probables sin Firebase) más `registrarRespuesta`,
// que hace las lecturas y escrituras dentro de una transacción.

const crypto = require('crypto');
const { FieldValue } = require('firebase-admin/firestore');
const RANKING = require('../../config/ranking.json');

const ZONA = 'America/Santiago';
const fechaChile = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: ZONA });
const mesDe = (fecha) => fecha.slice(0, 7);
function diaAnterior(fecha) {
  const d = new Date(fecha + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
function slug(s) {
  return String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
const temporadaId = () => `racha-${slug(RANKING.temporada.nombre)}`;

// ---------- Apodos ----------
const RESERVADOS = ['admin', 'administrador', 'moderador', 'soporte', 'premium', 'anonimo', 'sin-apodo', 'demre', 'oficial'];
function validarApodo(raw) {
  const apodo = String(raw || '').trim().replace(/\s+/g, ' ');
  if (apodo.length < 3 || apodo.length > 20) return { error: 'El apodo debe tener entre 3 y 20 caracteres.' };
  if (!/^[\p{L}\p{N}._\- ]+$/u.test(apodo)) return { error: 'Usa solo letras, números, punto, guion o guion bajo.' };
  if (!/[\p{L}\p{N}]/u.test(apodo)) return { error: 'El apodo necesita al menos una letra o número.' };
  const clave = slug(apodo).replace(/-/g, '');
  if (!clave || RESERVADOS.some(r => clave === r.replace(/-/g, ''))) return { error: 'Ese apodo no está disponible.' };
  return { apodo, clave };
}

// ---------- Puntaje del día ----------
const A = RANKING.antitrampa || {};
const MIN_MS = A.segundosMinimos != null ? A.segundosMinimos * 1000 : 4000;

// Respuestas que pueden contar: no repetidas en el día y no demasiado rápidas.
function elegibles(items) {
  const vistos = new Set();
  return items.filter(it => {
    if (vistos.has(it.id)) return false;
    vistos.add(it.id);
    return it.dt == null || it.dt >= MIN_MS;
  });
}

// Día "demasiado perfecto": muchas respuestas, todas correctas y rápidas.
function diaSospechoso(items) {
  const n = A.perfectoMinRespuestas || 12;
  if (items.length < n) return false;
  if (!items.every(it => it.ok)) return false;
  const tiempos = items.map(it => it.dt).filter(x => x != null).sort((a, b) => a - b);
  if (!tiempos.length) return false;
  const mediana = tiempos[Math.floor(tiempos.length / 2)];
  return mediana < (A.perfectoMedianaSegundos || 8) * 1000;
}

// Mezcla determinista con una sal secreta del día: las que cuentan quedan
// repartidas al azar en todo el día y no se pueden predecir desde el celular.
function muestra(items, k, sal) {
  const conClave = items.map((it, i) => ({
    it, clave: crypto.createHash('sha256').update(`${sal}:${i}:${it.id}`).digest('hex'),
  }));
  conClave.sort((a, b) => (a.clave < b.clave ? -1 : 1));
  return conClave.slice(0, k).map(x => x.it);
}

// Puntos de una respuesta. Las bonus valen como difícil, multiplicado (x2).
function valorRespuesta(it) {
  const p = RANKING.puntos;
  if (it.bonus) return (it.ok ? p.dificil : p.error) * (p.bonusMultiplicador || 2);
  return it.ok ? (it.dif === 'dificil' ? p.dificil : p.moderada) : p.error;
}

function puntajeDelDia(items, plan, sal) {
  const p = RANKING.puntos, c = RANKING.cuentanPorDia;
  const ok = elegibles(items);
  if (ok.length < c.minimo || diaSospechoso(ok)) return { puntos: 0, cuentan: 0, elegibles: ok.length };
  const k = plan === 'premium' ? c.premium : c.gratis;
  const elegidas = muestra(ok, Math.min(k, ok.length), sal);
  const puntos = elegidas.reduce((s, it) => s + valorRespuesta(it), 0);
  return { puntos: Math.round(puntos * 100) / 100, cuentan: elegidas.length, elegibles: ok.length };
}

// ---------- Racha ----------
function tramoRacha(dia) {
  return RANKING.racha.find(t => dia >= t.desde && (t.hasta == null || dia <= t.hasta)) || RANKING.racha[RANKING.racha.length - 1];
}
// Racha vigente hoy (si el último día activo fue antes de ayer, se cortó).
function rachaVigente(r, hoy) {
  if (!r || !r.ultimoDia) return 0;
  return (r.ultimoDia === hoy || r.ultimoDia === diaAnterior(hoy)) ? (r.actual || 0) : 0;
}
// ¿Activa hoy la racha con `n` respuestas válidas? Devuelve la racha nueva o null.
function intentarActivarRacha(r, hoy, n, plan) {
  if (r && r.ultimoDia === hoy) return null; // ya activada hoy
  const sigue = r && r.ultimoDia === diaAnterior(hoy);
  const dia = sigue ? (r.actual || 0) + 1 : 1;
  const tramo = tramoRacha(dia);
  if (tramo.soloPremium && plan !== 'premium') return null;
  if (n < tramo.minimo) return null;
  return dia;
}

// ---------- Registro de una respuesta (transacción) ----------
async function registrarRespuesta(db, { uid, plan, pregunta, elegida, ahora = Date.now() }) {
  const hoy = fechaChile(new Date(ahora));
  const mes = mesDe(hoy);
  const temporada = temporadaId();
  const respRef = db.collection('respuestas').doc(`${uid}_${hoy}`);
  const jugRef = db.collection('jugadores').doc(uid);
  const mesRef = db.collection('rankings').doc(`mes-${mes}`).collection('usuarios').doc(uid);
  const rachaRef = db.collection('rankings').doc(temporada).collection('usuarios').doc(uid);

  return db.runTransaction(async (tx) => {
    const [respSnap, jugSnap, mesSnap] = await Promise.all([tx.get(respRef), tx.get(jugRef), tx.get(mesRef)]);
    const resp = respSnap.exists ? respSnap.data() : { uid, fecha: hoy, sal: crypto.randomBytes(16).toString('hex'), items: [] };
    const jug = jugSnap.exists ? jugSnap.data() : {};
    const items = resp.items || [];

    // Plan gratis: el tope diario también se aplica aquí (no solo en el celular).
    const tope = plan === 'premium' ? null : (RANKING.topeGratisPorDia || 20);
    // (las bonus no gastan el cupo diario, igual que en la app)
    if (tope != null && !pregunta.bonus && items.filter(it => !it.bonus).length >= tope) return { registrada: false, motivo: 'tope-diario' };

    const ultimo = items.length ? items[items.length - 1].t : null;
    const item = {
      id: pregunta.id, ok: elegida === pregunta.correct, dif: pregunta.bonus ? 'dificil' : pregunta.dificultad,
      ...(pregunta.bonus ? { bonus: true } : {}), t: ahora,
      dt: ultimo != null ? ahora - ultimo : null,
    };
    items.push(item);

    const dia = puntajeDelDia(items, plan, resp.sal);
    const n = elegibles(items).length;

    // Racha de temporada (la racha se reinicia al cambiar de temporada).
    let racha = jug.racha && jug.racha.temporada === temporada ? jug.racha : { actual: 0, ultimoDia: null, mejor: 0, temporada };
    const nueva = intentarActivarRacha(racha, hoy, n, plan);
    if (nueva != null) {
      racha = { ...racha, actual: nueva, ultimoDia: hoy, mejor: Math.max(racha.mejor || 0, nueva) };
    }

    tx.set(respRef, { ...resp, plan, items, puntos: dia.puntos, cuentan: dia.cuentan, updatedAt: FieldValue.serverTimestamp() });
    tx.set(jugRef, { racha, updatedAt: FieldValue.serverTimestamp() }, { merge: true });

    // Puntaje del mes = suma de los días (el de hoy se recalcula con cada respuesta).
    const mesData = mesSnap.exists ? mesSnap.data() : { dias: {} };
    const dias = { ...(mesData.dias || {}), [hoy]: dia.puntos };
    const total = Math.round(Object.values(dias).reduce((s, x) => s + x, 0) * 100) / 100;
    const apodo = jug.apodo || null;
    tx.set(mesRef, { apodo, puntos: total, dias, updatedAt: FieldValue.serverTimestamp() });
    if (nueva != null) tx.set(rachaRef, { apodo, dias: racha.mejor, actual: racha.actual, updatedAt: FieldValue.serverTimestamp() });

    return { registrada: true, correcta: item.ok, puntosHoy: dia.puntos, puntosMes: total, racha: racha.actual, rachaActivadaHoy: nueva != null };
  });
}

// ---------- Apodo (transacción) ----------
async function guardarApodo(db, uid, raw) {
  const v = validarApodo(raw);
  if (v.error) return { ok: false, message: v.error };
  const jugRef = db.collection('jugadores').doc(uid);
  const nuevoRef = db.collection('apodos').doc(v.clave);
  const mesRef = db.collection('rankings').doc(`mes-${mesDe(fechaChile())}`).collection('usuarios').doc(uid);
  const rachaRef = db.collection('rankings').doc(temporadaId()).collection('usuarios').doc(uid);

  return db.runTransaction(async (tx) => {
    const [jugSnap, nuevoSnap, mesSnap, rachaSnap] = await Promise.all([tx.get(jugRef), tx.get(nuevoRef), tx.get(mesRef), tx.get(rachaRef)]);
    if (nuevoSnap.exists && nuevoSnap.data().uid !== uid) return { ok: false, message: 'Ese apodo ya lo usa otra persona. Prueba con otro.' };
    const anterior = jugSnap.exists ? jugSnap.data().apodoClave : null;
    if (anterior && anterior !== v.clave) tx.delete(db.collection('apodos').doc(anterior));
    tx.set(nuevoRef, { uid, apodo: v.apodo });
    tx.set(jugRef, { apodo: v.apodo, apodoClave: v.clave, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    if (mesSnap.exists) tx.update(mesRef, { apodo: v.apodo });
    if (rachaSnap.exists) tx.update(rachaRef, { apodo: v.apodo });
    return { ok: true, apodo: v.apodo };
  });
}

module.exports = {
  fechaChile, diaAnterior, temporadaId, validarApodo, elegibles, diaSospechoso, muestra,
  puntajeDelDia, valorRespuesta, tramoRacha, rachaVigente, intentarActivarRacha, registrarRespuesta, guardarApodo,
};
