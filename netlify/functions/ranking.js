// GET /api/ranking
// Tabla pública del ranking: cualquiera puede verla (con o sin sesión).
// Solo muestra apodos y puntajes, nunca correos ni ids.
//
// Lee lo que escribe /api/respuesta:
//   rankings/mes-AAAA-MM/usuarios/{uid}       { apodo, puntos }
//   rankings/racha-<temporada>/usuarios/{uid} { apodo, dias }
// Sin cuenta de servicio responde disponible:false y la app muestra una vista
// de ejemplo marcada como tal.

const RANKING = require('../../config/ranking.json');
const { db, hasServiceAccount, userFromEvent } = require('../lib/firebase');
const { json } = require('../lib/bank');
const { fechaChile, temporadaId } = require('../lib/ranking');

function cierreMes(fecha) {
  const [y, m] = fecha.split('-').map(Number);
  const ultimo = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${String(m).padStart(2, '0')}-${String(ultimo).padStart(2, '0')}`;
}

// Top N + la posición del usuario (si participa). Solo entran quienes tienen apodo.
async function tabla(col, campo, uid) {
  const conApodo = col.where('apodo', '!=', null);
  const [topSnap, totalSnap] = await Promise.all([
    col.orderBy(campo, 'desc').limit(RANKING.mostrarTop * 2).get(),
    conApodo.count().get(),
  ]);
  const top = topSnap.docs
    .map(d => d.data())
    .filter(e => e.apodo && typeof e[campo] === 'number')
    .slice(0, RANKING.mostrarTop)
    .map((e, i) => ({ pos: i + 1, apodo: e.apodo, valor: e[campo] }));

  let yo = null;
  if (uid) {
    const mio = await col.doc(uid).get();
    if (mio.exists && typeof mio.data()[campo] === 'number') {
      const valor = mio.data()[campo];
      const arriba = await col.where(campo, '>', valor).count().get();
      yo = { pos: arriba.data().count + 1, apodo: mio.data().apodo || null, valor };
    }
  }
  return { top, yo, participantes: totalSnap.data().count };
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') return json(405, { message: 'Método no permitido' });
  const hoy = fechaChile();
  const mes = hoy.slice(0, 7);
  const base = {
    reglas: {
      puntos: RANKING.puntos, cuentanPorDia: RANKING.cuentanPorDia, racha: RANKING.racha,
      premios: RANKING.premios, temporada: RANKING.temporada,
    },
    mes, cierreMes: cierreMes(hoy),
  };

  if (!hasServiceAccount()) return json(200, { disponible: false, ...base });

  try {
    const user = await userFromEvent(event);
    const uid = user ? user.uid : null;
    const rk = db().collection('rankings');
    const [mesTabla, rachaTabla] = await Promise.all([
      tabla(rk.doc(`mes-${mes}`).collection('usuarios'), 'puntos', uid),
      tabla(rk.doc(temporadaId()).collection('usuarios'), 'dias', uid),
    ]);
    return json(200, { disponible: true, ...base, mesTabla, rachaTabla }, { vary: 'Authorization' });
  } catch (err) {
    console.error('ranking', err.message);
    return json(200, { disponible: false, ...base });
  }
};
