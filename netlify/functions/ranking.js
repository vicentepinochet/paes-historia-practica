// GET /api/ranking
// Tabla pública del ranking: cualquiera puede verla (con o sin sesión).
// Solo muestra apodos y puntajes, nunca correos ni nombres reales.
//
// Lee los documentos que escribirá el cálculo de puntajes (aún no existe):
//   rankings/mes-AAAA-MM          { entradas: [{ uid, apodo, puntos }], actualizado }
//   rankings/racha-<temporada>    { entradas: [{ uid, apodo, dias }], actualizado }
// Si no hay cuenta de servicio configurada, responde disponible:false y la app
// muestra una vista de ejemplo claramente marcada.

const RANKING = require('../../config/ranking.json');
const { db, hasServiceAccount, userFromEvent } = require('../lib/firebase');
const { json } = require('../lib/bank');

function mesActual(now = new Date()) {
  const [y, m] = now.toLocaleDateString('en-CA', { timeZone: 'America/Santiago' }).split('-');
  return `${y}-${m}`;
}
// Fin del mes en hora de Chile (aprox.: último día 23:59:59 -03:00/-04:00 según horario).
function cierreMes(now = new Date()) {
  const [y, m] = mesActual(now).split('-').map(Number);
  const ultimo = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${String(m).padStart(2, '0')}-${String(ultimo).padStart(2, '0')}`;
}
function slug(s) {
  return String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function publico(entradas, campo, uid) {
  const lista = (entradas || [])
    .filter(e => e && typeof e[campo] === 'number')
    .sort((a, b) => b[campo] - a[campo]);
  const top = lista.slice(0, RANKING.mostrarTop).map((e, i) => ({ pos: i + 1, apodo: e.apodo || 'Anónimo', valor: e[campo] }));
  let yo = null;
  if (uid) {
    const i = lista.findIndex(e => e.uid === uid);
    if (i >= 0) yo = { pos: i + 1, apodo: lista[i].apodo || 'Anónimo', valor: lista[i][campo] };
  }
  return { top, yo, participantes: lista.length };
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') return json(405, { message: 'Método no permitido' });
  const reglas = {
    puntos: RANKING.puntos, cuentanPorDia: RANKING.cuentanPorDia, racha: RANKING.racha,
    premios: RANKING.premios, temporada: RANKING.temporada,
  };
  const mes = mesActual();
  const base = { reglas, mes, cierreMes: cierreMes() };

  if (!hasServiceAccount()) return json(200, { disponible: false, ...base });

  try {
    const user = await userFromEvent(event);
    const uid = user ? user.uid : null;
    const col = db().collection('rankings');
    const [mesDoc, rachaDoc] = await Promise.all([
      col.doc(`mes-${mes}`).get(),
      col.doc(`racha-${slug(RANKING.temporada.nombre)}`).get(),
    ]);
    return json(200, {
      disponible: true, ...base,
      mesTabla: publico(mesDoc.exists ? mesDoc.data().entradas : [], 'puntos', uid),
      rachaTabla: publico(rachaDoc.exists ? rachaDoc.data().entradas : [], 'dias', uid),
    }, { vary: 'Authorization' });
  } catch (err) {
    console.error('ranking', err.message);
    return json(200, { disponible: false, ...base });
  }
};
