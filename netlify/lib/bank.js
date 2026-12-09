// Banco de preguntas y configuración de planes, empaquetados dentro de las
// funciones (no se publican como archivos de la web).
const QUESTIONS = require('../../data/questions.json');
const PLANES = require('../../config/planes.json');

const BY_ID = new Map(QUESTIONS.map(q => [q.id, q]));
const FREE_IDS = new Set(PLANES.gratis.preguntas || []);
const FREE_QUESTIONS = QUESTIONS.filter(q => FREE_IDS.has(q.id));

function json(statusCode, body, extraHeaders) {
  return {
    statusCode,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store', ...extraHeaders },
    body: JSON.stringify(body),
  };
}

module.exports = { QUESTIONS, BY_ID, FREE_QUESTIONS, PLANES, json };
