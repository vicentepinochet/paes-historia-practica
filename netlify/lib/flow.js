// Cliente mínimo de la API de Flow (https://developers.flow.cl/api).
//
// Variables de entorno (las pone Vicente en Netlify; nunca en el repo):
//   FLOW_API_KEY, FLOW_SECRET_KEY
//   FLOW_BASE_URL       opcional; por defecto el SANDBOX (https://sandbox.flow.cl/api)
//   FLOW_COBROS_REALES  debe ser "si" para permitir la URL de producción.
//                       Se activa solo cuando Vicente confirme el inicio de actividades.
//
// Firma (según la documentación): todos los parámetros menos `s`, ordenados
// alfabéticamente por nombre, concatenados nombre+valor sin separadores, y
// HMAC-SHA256 con la secretKey. El resultado va en el parámetro `s`.

const crypto = require('crypto');

const SANDBOX_URL = 'https://sandbox.flow.cl/api';
const PRODUCTION_URL = 'https://www.flow.cl/api';

// Estados de payment/getStatus (OpenAPI de Flow).
const STATUS = { 1: 'pendiente', 2: 'pagado', 3: 'rechazado', 4: 'anulado' };

function config() {
  const apiKey = process.env.FLOW_API_KEY;
  const secretKey = process.env.FLOW_SECRET_KEY;
  if (!apiKey || !secretKey) return null;
  const baseUrl = (process.env.FLOW_BASE_URL || SANDBOX_URL).replace(/\/+$/, '');
  const esProduccion = !baseUrl.includes('sandbox');
  if (esProduccion && process.env.FLOW_COBROS_REALES !== 'si') {
    // Regla del proyecto: sin inicio de actividades no hay cobros reales.
    throw new Error('Cobros reales desactivados: falta FLOW_COBROS_REALES=si');
  }
  return { apiKey, secretKey, baseUrl, esProduccion };
}

function sign(params, secretKey) {
  const toSign = Object.keys(params)
    .filter(k => k !== 's')
    .sort()
    .map(k => k + params[k])
    .join('');
  return crypto.createHmac('sha256', secretKey).update(toSign).digest('hex');
}

async function call(method, path, params) {
  const cfg = config();
  if (!cfg) throw new Error('Flow no está configurado');
  const all = { ...params, apiKey: cfg.apiKey };
  all.s = sign(all, cfg.secretKey);
  const body = new URLSearchParams(all).toString();
  const url = cfg.baseUrl + path;
  const res = method === 'GET'
    ? await fetch(`${url}?${body}`)
    : await fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch (e) { data = { raw: text }; }
  if (!res.ok) {
    const err = new Error(`Flow ${path} respondió ${res.status}: ${data.message || text.slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// Crea un cobro y devuelve { url, token, flowOrder, redirectUrl }.
async function createPayment({ commerceOrder, subject, amount, email, urlConfirmation, urlReturn, optional }) {
  const data = await call('POST', '/payment/create', {
    commerceOrder, subject, currency: 'CLP', amount: String(amount), email,
    urlConfirmation, urlReturn, paymentMethod: '9',
    ...(optional ? { optional: JSON.stringify(optional) } : {}),
  });
  return { ...data, redirectUrl: `${data.url}?token=${data.token}` };
}

// Estado real del cobro (no se confía en lo que llega al webhook).
async function getStatus(token) {
  return call('GET', '/payment/getStatus', { token });
}

function isConfigured() {
  try { return !!config(); } catch (e) { return false; }
}

module.exports = { createPayment, getStatus, sign, isConfigured, config, STATUS };
