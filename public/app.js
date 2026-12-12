// ---------------------------------------------------------------
// FIREBASE — cuentas de usuario y progreso en la nube
// ---------------------------------------------------------------
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js";
import {
  getAuth, onAuthStateChanged, createUserWithEmailAndPassword,
  signInWithEmailAndPassword, GoogleAuthProvider, signInWithPopup, signOut,
  setPersistence, browserLocalPersistence, indexedDBLocalPersistence
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";
import {
  getFirestore, doc, getDoc, setDoc, collection, addDoc, getDocs, serverTimestamp
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyD9N0o70vzdI3X6Mf1JuMAPRc37MXFfDcs",
  authDomain: "practica-historia.firebaseapp.com",
  projectId: "practica-historia",
  storageBucket: "practica-historia.firebasestorage.app",
  messagingSenderId: "866460417971",
  appId: "1:866460417971:web:3c9295c3ce6939c6c955c6"
};
const fbApp = initializeApp(firebaseConfig);
const auth = getAuth(fbApp);
// Sesión persistente: se mantiene iniciada entre visitas (hasta que cierres sesión).
setPersistence(auth, indexedDBLocalPersistence)
  .catch(() => setPersistence(auth, browserLocalPersistence))
  .catch(() => {});
const db = getFirestore(fbApp);

// ---------------------------------------------------------------
// BANCO DE PREGUNTAS — lo entrega el servidor (/api/questions) según el plan:
// sin sesión o gratis → el set gratis; premium → el banco completo.
// Cada pregunta trae `id` (clave del progreso: NUNCA cambiarlo), `code` y `fuente`.
// ---------------------------------------------------------------
async function authHeaders(user) {
  if (!user) return {};
  try { return { Authorization: 'Bearer ' + await user.getIdToken() }; }
  catch (e) { return {}; }
}
// Copia del último banco recibido, en el navegador de ESTE usuario, para poder
// practicar sin internet (tiempos muertos: metro, micro). Una copia por cuenta.
const BANK_CACHE_KEY = 'paes_historia_banco_v1';
function saveBankCopy(uid, bank) {
  try { localStorage.setItem(BANK_CACHE_KEY, JSON.stringify({ uid: uid || null, savedAt: Date.now(), bank })); }
  catch (e) { /* sin espacio: se sigue sin copia */ }
}
function readBankCopy(uid) {
  try {
    const c = JSON.parse(localStorage.getItem(BANK_CACHE_KEY) || 'null');
    if (!c || c.uid !== (uid || null)) return null;
    // Premium vencido mientras estaba sin internet: no se usa la copia completa.
    if (c.bank.plan === 'premium' && c.bank.premiumUntil && c.bank.premiumUntil < Date.now()) return null;
    return c.bank;
  } catch (e) { return null; }
}
let BANK_OFFLINE = false;
async function loadBank(user) {
  const uid = user ? user.uid : null;
  try {
    const res = await fetch('/api/questions', { headers: await authHeaders(user), cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const bank = await res.json();
    saveBankCopy(uid, bank);
    return bank;
  } catch (err) {
    const copy = readBankCopy(uid);
    if (!copy) throw err;
    BANK_OFFLINE = true;
    return copy;
  }
}
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('/sw.js').catch(err => console.warn('Service worker:', err));
}
// Espera a que Firebase restaure la sesión guardada antes de pedir el banco.
await auth.authStateReady();
const bankUid = auth.currentUser ? auth.currentUser.uid : null;
let QUESTIONS, PLAN, LIMITES, PLANES_INFO, TOTAL_BANCO;
try {
  const bank = await loadBank(auth.currentUser);
  QUESTIONS = bank.questions;
  PLAN = bank.plan;               // 'gratis' | 'premium'
  LIMITES = bank.limites;         // { preguntasPorDia, modos, chat }
  PLANES_INFO = bank.planes;      // gratis / premium / precios, para el pop-up
  TOTAL_BANCO = bank.totalBanco;
} catch (err) {
  console.error('No se pudo cargar el banco de preguntas:', err);
  document.getElementById('pool-count').textContent =
    'No se pudieron cargar las preguntas. Revisa tu conexión y recarga la página.';
  throw err;
}
const IS_PREMIUM = PLAN === 'premium';

// ---- Cupo del plan gratis: N preguntas normales cada 24 horas ----
// La ventana de 24 h parte con la primera pregunta respondida; al cumplirse,
// el cupo vuelve completo. No se muestra un contador: solo el aviso al agotarse.
const DAILY_KEY = 'paes_historia_cupo_v2';
const WINDOW_MS = 24 * 60 * 60 * 1000;
function readCupo() {
  try {
    const d = JSON.parse(localStorage.getItem(DAILY_KEY) || '{}');
    if (d.start && Date.now() - d.start < WINDOW_MS) return { start: d.start, n: d.n || 0 };
  } catch (e) {}
  return { start: null, n: 0 };
}
function answeredToday() { return readCupo().n; }
function countAnsweredToday() {
  const c = readCupo();
  localStorage.setItem(DAILY_KEY, JSON.stringify({ start: c.start || Date.now(), n: c.n + 1 }));
}
function dailyLimitReached() {
  return !IS_PREMIUM && LIMITES.preguntasPorDia != null && answeredToday() >= LIMITES.preguntasPorDia;
}
// Milisegundos hasta que vuelve el cupo (0 si ya está disponible).
function msUntilReset() {
  const c = readCupo();
  return c.start ? Math.max(0, c.start + WINDOW_MS - Date.now()) : 0;
}
function formatWait(ms) {
  const min = Math.ceil(ms / 60000);
  const h = Math.floor(min / 60), m = min % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}
// ---- Preguntas "bonus": tocan temas históricos reales pero algo más
// periféricos al temario estricto DEMRE. Se excluyen del pool normal y solo
// aparecen, pocas y al azar, cuando el interruptor de bonus está activado. ----
const NORMAL_QUESTIONS = QUESTIONS.filter(q => !q.bonus);
const BONUS_QUESTIONS = QUESTIONS.filter(q => q.bonus);

let currentUser = null;
let authResolved = false; // true cuando Firebase terminó de restaurar la sesión guardada
let authMode = 'login'; // 'login' | 'register'

function userDocRef(uid) { return doc(db, 'users', uid); }
function historyColRef(uid) { return collection(db, 'users', uid, 'history'); }

const STORAGE_KEY = "paes_historia_progress_v3";
const LETTERS = ["A", "B", "C", "D"];

const CATEGORY_COLORS = {
  "Historia de Chile": "#1c8fcb",
  "Historia Universal": "#1c8fcb",
  "Formación Ciudadana": "#1c8fcb",
  "Economía": "#1c8fcb"
};
const EJES = Object.keys(CATEGORY_COLORS);
function categoryColor(eje) { return CATEGORY_COLORS[eje] || "#4a7fd6"; }

// ---- Progreso persistente (caja Leitner + último resultado) ----
function loadProgress() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) {}
  return {};
}
let progress = loadProgress();
function saveProgress(replaceCloud) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  if (currentUser) {
    // Normal: se fusiona (solo agrega/actualiza preguntas). Al reiniciar: se REEMPLAZA el campo
    // completo en la nube; con merge:true un objeto vacío no borraría el progreso guardado.
    const opts = replaceCloud ? { mergeFields: ['progress', 'updatedAt'] } : { merge: true };
    setDoc(userDocRef(currentUser.uid), { progress, updatedAt: serverTimestamp() }, opts)
      .catch(err => console.warn('No se pudo sincronizar el progreso con la nube:', err));
  }
}
function getEntry(id) {
  if (!progress[id]) progress[id] = { box: 1, result: null };
  return progress[id];
}

// ---- Historial de sesiones (para racha + progreso en el tiempo) ----
const HISTORY_KEY = "paes_historia_history_v1";
function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) {}
  return [];
}
function pushHistory(entry) {
  const h = loadHistory();
  h.push(entry);
  localStorage.setItem(HISTORY_KEY, JSON.stringify(h));
  if (currentUser) {
    addDoc(historyColRef(currentUser.uid), entry)
      .catch(err => console.warn('No se pudo sincronizar el historial con la nube:', err));
  }
}
function dayKey(d) { return d.toISOString().slice(0, 10); }
function computeStreak(history) {
  if (history.length === 0) return 0;
  const days = new Set(history.map(h => h.date));
  let streak = 0;
  let cursor = new Date();
  // si hoy no hay sesión todavía, la racha se cuenta desde ayer hacia atrás
  if (!days.has(dayKey(cursor))) cursor.setDate(cursor.getDate() - 1);
  while (days.has(dayKey(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

// ---- Tabla oficial de conversión Puntaje P -> Puntaje PAES (Historia y Cs. Sociales, DEMRE) ----
const TABLA_PUNTAJE_PAES = [100,117,145,169,191,212,233,253,270,286,300,314,331,348,364,377,387,397,406,418,432,447,463,476,486,493,500,508,517,530,545,561,574,585,593,600,607,616,628,643,659,673,686,695,705,714,727,742,759,775,790,804,818,835,853,874,894,915,938,964,1000];
function puntajePAESProyectado(correctas, totalConsiderado) {
  // Escala proporcional a 60 preguntas (base oficial de la tabla)
  const p = Math.round((correctas / totalConsiderado) * 60);
  const idx = Math.max(0, Math.min(60, p));
  return TABLA_PUNTAJE_PAES[idx];
}

// ---- Diagnóstico inicial ----
const DIAG_KEY = "paes_historia_diag_done_v1";

// ==========================================================
// PANTALLA 1: SETUP
// ==========================================================
let setupEjes = new Set(EJES);
let setupDificultad = "mezcla";
let setupMode = "spaced";
let setupCount = 10;
let setupMinutes = 10;
let setupBonus = true;

function renderEjeChips() {
  document.getElementById('eje-chips').innerHTML = EJES.map(eje => `
    <button class="chip eje-chip ${setupEjes.has(eje) ? 'active' : ''}"
      data-eje="${eje}"
      style="${setupEjes.has(eje) ? `background:${categoryColor(eje)};border-color:${categoryColor(eje)}` : ''}">
      ${eje}
    </button>
  `).join('');
  document.querySelectorAll('.eje-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      const eje = btn.dataset.eje;
      if (setupEjes.has(eje)) { if (setupEjes.size > 1) setupEjes.delete(eje); }
      else setupEjes.add(eje);
      renderEjeChips();
      updatePoolCount();
    });
  });
}

function currentPool() {
  return NORMAL_QUESTIONS.filter(q =>
    setupEjes.has(q.eje) &&
    (setupDificultad === "mezcla" || q.dificultad === setupDificultad)
  );
}

// Preguntas bonus disponibles según los mismos filtros de eje/dificultad.
function currentBonusPool() {
  return BONUS_QUESTIONS.filter(q =>
    setupEjes.has(q.eje) &&
    (setupDificultad === "mezcla" || q.dificultad === setupDificultad)
  );
}

function updatePoolCount() {
  const el = document.getElementById('pool-count');
  const btn = document.getElementById('start-btn');
  // Sin contadores a la vista: solo un aviso si el filtro no deja ninguna pregunta.
  const n = currentPool().length;
  el.textContent = n === 0 ? 'No hay preguntas con este filtro.' : '';
  btn.disabled = n === 0;
}

function setupChipGroup(containerId, onPick, initialVal) {
  const container = document.getElementById(containerId);
  container.querySelectorAll('.chip').forEach(btn => {
    if (btn.dataset.val === String(initialVal)) btn.classList.add('active');
    btn.addEventListener('click', () => {
      container.querySelectorAll('.chip').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      onPick(btn.dataset.val);
      updatePoolCount();
    });
  });
}

setupChipGroup('dificultad-chips', v => setupDificultad = v, setupDificultad);
setupChipGroup('count-chips', v => setupCount = parseInt(v), setupCount);
setupChipGroup('time-chips', v => setupMinutes = parseInt(v), setupMinutes);
setupChipGroup('bonus-chips', v => setupBonus = (v === 'on'), setupBonus ? 'on' : 'off');

document.querySelectorAll('.mode-more').forEach(el => {
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    let extra = el.nextElementSibling;
    if (!extra || !extra.classList.contains('mode-more-text')) {
      extra = document.createElement('span');
      extra.className = 'mode-more-text';
      extra.textContent = el.dataset.info;
      el.insertAdjacentElement('afterend', extra);
    }
    extra.classList.toggle('show');
  });
});

// ---- Pop-up de planes: gratis vs premium, con precios (config/planes.json) ----
function formatCLP(n) { return '$' + Number(n).toLocaleString('es-CL'); }
function openPremiumModal(reason, mode) {
  const g = PLANES_INFO.gratis, p = PLANES_INFO.premium;
  const reasons = {
    modo: `${MODE_NAMES[mode] || 'Este modo'} es parte de Premium.`,
    limite: 'Alcanzaste tu límite de hoy.',
    chat: 'El chat con el tutor IA es parte de Premium.',
  };
  const reasonEl = document.getElementById('premium-reason');
  reasonEl.textContent = reasons[reason] || '';
  reasonEl.style.display = reasons[reason] ? 'block' : 'none';

  const yes = '<span class="ok">✓</span>', no = '<span class="no">—</span>';
  const has = (plan, m) => plan.modos.includes(m) ? yes : no;
  const rows = [
    ['Preguntas', `${g.totalPreguntas}, hasta ${g.preguntasPorDia} al día`, `Las ${p.totalPreguntas}, sin tope diario`],
    ['Modo Clásico (repetición por error)', has(g, 'spaced'), has(p, 'spaced')],
    ['Set, Contrarreloj y Barajado', has(g, 'fixed'), has(p, 'fixed')],
    ['Simulacro con puntaje PAES', has(g, 'exam'), has(p, 'exam')],
    ['Chat con tutor IA', g.chat ? yes : no, p.chat ? `${yes} <small>${p.chatMensajesPorDia}/día</small>` : no],
    ['Racha y progreso en la nube', yes, yes],
  ];
  document.getElementById('plan-compare').innerHTML =
    '<thead><tr><th></th><th>Gratis</th><th class="col-premium">Premium</th></tr></thead><tbody>' +
    rows.map(([k, a, b]) => `<tr><td>${k}</td><td>${a}</td><td class="col-premium">${b}</td></tr>`).join('') +
    '</tbody>';

  const precios = PLANES_INFO.precios || [];
  if (!precios.some(p => p.id === selectedPlanId)) selectedPlanId = precios.length ? precios[precios.length - 1].id : null;
  const list = document.getElementById('price-list');
  list.innerHTML = precios.map(pr => `
    <button type="button" class="price-card${pr.id === selectedPlanId ? ' selected' : ''}" data-plan="${pr.id}" aria-pressed="${pr.id === selectedPlanId}">
      <div class="price-name">${pr.nombre}</div>
      <div class="price-amount">${formatCLP(pr.precio)} <small>${pr.periodo || ''}</small></div>
      <div class="price-detail">${pr.detalle || ''}</div>
    </button>`).join('');
  list.querySelectorAll('.price-card').forEach(card => card.addEventListener('click', () => {
    selectedPlanId = card.dataset.plan;
    list.querySelectorAll('.price-card').forEach(c => {
      c.classList.toggle('selected', c === card);
      c.setAttribute('aria-pressed', String(c === card));
    });
  }));
  setBuyState(false, '');
  document.getElementById('premium-modal').style.display = 'flex';
}

// ---- Pago con Flow: el servidor crea el cobro y devuelve la URL de pago ----
let selectedPlanId = null;
function setBuyState(busy, msg) {
  const btn = document.getElementById('premium-buy');
  btn.disabled = busy || !selectedPlanId;
  btn.textContent = busy ? 'Abriendo el pago…' : 'Pasar a Premium';
  const foot = document.getElementById('premium-foot');
  foot.textContent = msg || 'El pago se hace en Flow, plataforma de pagos chilena. Precios en pesos chilenos, IVA incluido.';
  foot.classList.toggle('error', !!msg);
}
document.getElementById('premium-buy').addEventListener('click', async () => {
  if (!currentUser) {
    closePremiumModal();
    openAuthModal();
    const note = document.getElementById('auth-error');
    note.textContent = 'Primero inicia sesión o crea tu cuenta: así Premium queda guardado en ella.';
    note.style.display = 'block';
    return;
  }
  setBuyState(true, '');
  try {
    const res = await fetch('/api/flow-checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(await authHeaders(currentUser)) },
      body: JSON.stringify({ plan: selectedPlanId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.url) throw new Error(data.message || 'No pudimos abrir el pago. Intenta de nuevo.');
    location.href = data.url;
  } catch (err) {
    setBuyState(false, err.message);
  }
});

// Vuelta desde Flow: /?pago=<estado>
// Si volvió pagado pero el banco cargó como gratis, refresca la sesión (trae el
// claim premium) y recarga UNA vez; si aún no aparece, avisa que puede tardar.
const PAGO_RELOAD_KEY = 'paes_pago_reload';
async function handlePaymentReturn() {
  const estado = new URLSearchParams(location.search).get('pago');
  if (!estado) { sessionStorage.removeItem(PAGO_RELOAD_KEY); return; }
  if (estado === 'pagado') {
    if (!IS_PREMIUM && !sessionStorage.getItem(PAGO_RELOAD_KEY)) {
      sessionStorage.setItem(PAGO_RELOAD_KEY, '1');
      if (auth.currentUser) await auth.currentUser.getIdToken(true).catch(() => {});
      location.reload();
      return;
    }
    sessionStorage.removeItem(PAGO_RELOAD_KEY);
    history.replaceState(null, '', location.pathname);
    showPaymentNotice(IS_PREMIUM
      ? '¡Listo! Ya eres Premium: tienes todo el banco y todos los modos.'
      : 'Recibimos tu pago. Premium puede tardar un minuto en activarse: recarga la página en un momento.',
      IS_PREMIUM ? 'ok' : 'warn');
    return;
  }
  history.replaceState(null, '', location.pathname);
  const msgs = {
    pendiente: 'Tu pago está pendiente. Apenas Flow lo confirme, se activa Premium solo.',
    rechazado: 'El pago fue rechazado. No se hizo ningún cobro. Puedes intentarlo de nuevo.',
    anulado: 'El pago se anuló. No se hizo ningún cobro.',
  };
  showPaymentNotice(msgs[estado] || 'No pudimos confirmar tu pago. Si se te cobró, escríbenos y lo revisamos.', 'warn');
}
function showPaymentNotice(text, kind) {
  const el = document.createElement('div');
  el.className = `payment-notice ${kind}`;
  el.textContent = text;
  document.getElementById('setup-screen').prepend(el);
}
// ---- Ranking (público: cualquiera puede verlo) ----
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
// Vista de ejemplo mientras no existan puntajes reales (se marca en pantalla como ejemplo).
const RANKING_EJEMPLO = {
  mes: ['HistoriaFan', 'la_cami', 'tomi.paes', 'Bernardita', 'joaco_2027', 'pipe', 'Feña', 'vale.h', 'Martu', 'Seba_R']
    .map((apodo, i) => ({ pos: i + 1, apodo, valor: [412, 388.5, 351, 322, 297.5, 260, 241, 219.5, 188, 162][i] })),
  racha: ['Martu', 'HistoriaFan', 'joaco_2027', 'la_cami', 'Feña', 'vale.h', 'pipe', 'tomi.paes']
    .map((apodo, i) => ({ pos: i + 1, apodo, valor: [64, 58, 47, 41, 33, 26, 19, 12][i] })),
};
let rankingData = null;
let rankingTab = 'mes';
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

function fmtValor(tab, v) {
  if (tab === 'racha') return `${v} día${v === 1 ? '' : 's'}`;
  return `${Number(v).toLocaleString('es-CL', { maximumFractionDigits: 1 })} pts`;
}

async function openRanking() {
  ['setup-screen', 'practice-screen', 'results-screen', 'ranking-screen'].forEach(id => document.getElementById(id).style.display = 'none');
  document.getElementById('ranking-screen').style.display = 'block';
  window.scrollTo(0, 0);
  document.getElementById('rk-list').innerHTML = '<li class="rk-loading">Cargando ranking…</li>';
  document.getElementById('rk-podium').innerHTML = '';
  try {
    const res = await fetch('/api/ranking', { headers: await authHeaders(currentUser), cache: 'no-store' });
    rankingData = await res.json();
  } catch (e) {
    rankingData = { disponible: false, error: true };
  }
  renderRanking();
}
function closeRanking() {
  document.getElementById('ranking-screen').style.display = 'none';
  document.getElementById('setup-screen').style.display = '';
  window.scrollTo(0, 0);
}

function renderRanking() {
  const d = rankingData || {};
  const demo = !d.disponible;
  const reglas = d.reglas || {};
  document.getElementById('rk-demo').style.display = demo ? 'block' : 'none';

  const tabla = demo
    ? { top: RANKING_EJEMPLO[rankingTab], yo: null, participantes: RANKING_EJEMPLO[rankingTab].length }
    : (rankingTab === 'mes' ? d.mesTabla : d.rachaTabla) || { top: [], yo: null, participantes: 0 };

  // Premio y datos del periodo.
  const premios = reglas.premios || {};
  document.getElementById('rk-prize').innerHTML = `🎁 ${escapeHtml(rankingTab === 'mes' ? (premios.mes || '') : (premios.racha || ''))}`;
  const partes = [];
  if (rankingTab === 'mes' && d.cierreMes) {
    const [y, m, dd] = d.cierreMes.split('-').map(Number);
    partes.push(`Ranking de ${MESES[m - 1]} · cierra el ${dd} de ${MESES[m - 1]}`);
  }
  if (!demo) partes.push(`${tabla.participantes} participante${tabla.participantes === 1 ? '' : 's'}`);
  const metaEl = document.getElementById('rk-meta');
  metaEl.innerHTML = partes.join(' · ');
  metaEl.style.display = partes.length ? '' : 'none';
  // La temporada va al fondo de la pantalla, sobre los links legales.
  const seasonEl = document.getElementById('rk-season');
  seasonEl.innerHTML = rankingTab === 'racha' && reglas.temporada
    ? `${escapeHtml(reglas.temporada.nombre)} · cierra al rendir la PAES${reglas.temporada.cierre ? ` (${escapeHtml(reglas.temporada.cierre)})` : ''}`
    : '';
  seasonEl.style.display = seasonEl.innerHTML ? '' : 'none';

  // Podio (2° - 1° - 3°) y resto de la lista.
  const top = tabla.top || [];
  const medal = ['🥇', '🥈', '🥉'];
  const podio = [top[1], top[0], top[2]].map((e, i) => {
    const lugar = [2, 1, 3][i];
    if (!e) return `<div class="rk-step rk-step-${lugar} empty"><div class="rk-medal">${medal[lugar - 1]}</div><div class="rk-name">—</div><div class="rk-block">${lugar}</div></div>`;
    return `<div class="rk-step rk-step-${lugar}">
      <div class="rk-medal">${medal[lugar - 1]}</div>
      <div class="rk-name">${escapeHtml(e.apodo)}</div>
      <div class="rk-val">${fmtValor(rankingTab, e.valor)}</div>
      <div class="rk-block">${lugar}</div>
    </div>`;
  }).join('');
  document.getElementById('rk-podium').innerHTML = podio;

  const resto = top.slice(3);
  const list = document.getElementById('rk-list');
  if (!top.length) {
    list.innerHTML = `<li class="rk-empty">${rankingTab === 'mes' ? 'Aún nadie suma puntos este mes. ¡Puedes ser el primero!' : 'Aún no hay rachas en esta temporada.'}</li>`;
  } else {
    list.innerHTML = resto.map(e => `
      <li class="rk-row${tabla.yo && tabla.yo.pos === e.pos ? ' me' : ''}">
        <span class="rk-pos">${e.pos}</span>
        <span class="rk-apodo">${escapeHtml(e.apodo)}</span>
        <span class="rk-points">${fmtValor(rankingTab, e.valor)}</span>
      </li>`).join('');
  }

  // Tu posición.
  const me = document.getElementById('rk-me');
  if (demo) {
    me.innerHTML = '<span>Cuando parta el ranking, aquí verás tu posición.</span>';
  } else if (!currentUser) {
    me.innerHTML = '<span>Inicia sesión para aparecer en el ranking.</span> <button class="rk-me-btn" id="rk-login">Iniciar sesión</button>';
    document.getElementById('rk-login').addEventListener('click', openAuthModal);
  } else if (!MI_APODO) {
    me.innerHTML = '<span>Elige un apodo para aparecer en el ranking.</span> <button class="rk-me-btn" id="rk-apodo">Elegir apodo</button>';
    document.getElementById('rk-apodo').addEventListener('click', () => openApodoModal());
  } else if (tabla.yo) {
    me.innerHTML = `<span>Tu posición: <b>${tabla.yo.pos}°</b> · ${fmtValor(rankingTab, tabla.yo.valor)} · como <b>${escapeHtml(MI_APODO)}</b></span>`;
  } else {
    me.innerHTML = `<span>${rankingTab === 'mes' ? 'Aún no tienes puntos este mes: responde preguntas para entrar.' : 'Aún no tienes racha en esta temporada.'}</span>`;
  }

  renderRankingRules(reglas);
}

function fmtNum(n) { return Number(n).toLocaleString('es-CL', { maximumFractionDigits: 2 }); }
function renderRankingRules(r) {
  const p = r.puntos || {}, c = r.cuentanPorDia || {};
  const racha = (r.racha || []).map(t => `
    <tr><td>${t.hasta ? `${t.desde} a ${t.hasta}` : `${t.desde} o más`}</td><td>${t.minimo}</td><td>${t.soloPremium ? '<span class="premium-tag">Premium</span>' : ''}</td></tr>`).join('');
  document.getElementById('rk-rules').innerHTML = `
    <p><b>Puntos:</b> pregunta moderada correcta <b>+${fmtNum(p.moderada)}</b>, difícil correcta <b>+${fmtNum(p.dificil)}</b>, error <b>${fmtNum(p.error)}</b>.</p>
    <p><b>Bonus ⭐:</b> puntúan doble. <b>+${fmtNum(p.dificil * (p.bonusMultiplicador || 2))}</b> correcta, <b>${fmtNum(p.error * (p.bonusMultiplicador || 2))}</b> mala.</p>
    <p><b>Qué cuenta:</b> cada día cuentan hasta <b>${c.gratis}</b> respuestas en el plan gratis y <b>${c.premium}</b> en Premium, elegidas al azar entre todas las que diste ese día. Necesitas al menos <b>${c.minimo}</b> respuestas para que el día sume.</p>
    <p><b>Juego limpio:</b> las respuestas demasiado rápidas o con patrones raros no cuentan.</p>
    <p class="rk-warn">📶 <b>Sin internet no se suman puntos.</b> Puedes practicar sin conexión, pero esas respuestas no cuentan para el ranking ni para tu racha de temporada. Para competir, responde con internet y con tu sesión iniciada.</p>
    <p><b>Racha de temporada:</b> un día mantiene tu racha si respondes el mínimo de preguntas que corresponde. El mínimo sube a medida que la racha crece:</p>
    <table class="rk-racha-table"><thead><tr><th>Días de racha</th><th>Preguntas mínimas</th><th></th></tr></thead><tbody>${racha}</tbody></table>`;
}

document.getElementById('ranking-open').addEventListener('click', openRanking);
document.getElementById('rk-help').addEventListener('click', () => {
  renderRankingRules((rankingData && rankingData.reglas) || {});
  document.getElementById('rk-rules-modal').style.display = 'flex';
});
const closeRules = () => { document.getElementById('rk-rules-modal').style.display = 'none'; };
document.getElementById('rk-rules-close').addEventListener('click', closeRules);
document.getElementById('rk-rules-modal').addEventListener('click', (e) => { if (e.target.id === 'rk-rules-modal') closeRules(); });
document.getElementById('ranking-back').addEventListener('click', closeRanking);
document.querySelectorAll('.rk-tab').forEach(btn => btn.addEventListener('click', () => {
  rankingTab = btn.dataset.tab;
  document.querySelectorAll('.rk-tab').forEach(b => b.classList.toggle('active', b === btn));
  renderRanking();
}));

// ---- Instalar como app (PWA) ----
// Android/Chrome: el navegador ofrece su propio botón (beforeinstallprompt).
// iPhone/iPad: no hay botón; se explica Compartir → Agregar a pantalla de inicio.
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isMobile = () => isIOS() || /android/i.test(navigator.userAgent);
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; renderAccountBar(); });
window.addEventListener('appinstalled', () => { deferredInstall = null; closeInstallModal(); renderAccountBar(); });
function canOfferInstall() { return !isStandalone() && (isMobile() || !!deferredInstall); }

function openInstallModal() {
  const steps = document.getElementById('install-steps');
  const native = document.getElementById('install-native');
  if (deferredInstall) {
    steps.innerHTML = '';
    native.style.display = 'block';
  } else if (isIOS()) {
    native.style.display = 'none';
    steps.innerHTML = `
      <li>Abre esta página en <b>Safari</b>.</li>
      <li>Toca el botón <b>Compartir</b> <span class="ios-share" aria-hidden="true">⬆︎</span> (el cuadrado con una flecha hacia arriba).</li>
      <li>Baja y elige <b>Agregar a pantalla de inicio</b>.</li>
      <li>Toca <b>Agregar</b>. Listo: queda con su ícono, como cualquier app.</li>`;
  } else {
    native.style.display = 'none';
    steps.innerHTML = `
      <li>Abre esta página en <b>Chrome</b>.</li>
      <li>Toca el menú <b>⋮</b> arriba a la derecha.</li>
      <li>Elige <b>Instalar app</b> o <b>Agregar a la pantalla principal</b>.</li>`;
  }
  document.getElementById('install-modal').style.display = 'flex';
}
function closeInstallModal() { document.getElementById('install-modal').style.display = 'none'; }
document.getElementById('install-close').addEventListener('click', closeInstallModal);
document.getElementById('install-later').addEventListener('click', closeInstallModal);
document.getElementById('install-modal').addEventListener('click', (e) => { if (e.target.id === 'install-modal') closeInstallModal(); });
document.getElementById('install-native').addEventListener('click', async () => {
  if (!deferredInstall) return;
  deferredInstall.prompt();
  await deferredInstall.userChoice.catch(() => {});
  deferredInstall = null;
  closeInstallModal();
  renderAccountBar();
});
// Se ofrece solo una vez, al terminar la primera sesión, y solo en celular.
const INSTALL_HINT_KEY = 'paes_historia_install_hint_v1';
function maybeOfferInstall() {
  if (!isMobile() || isStandalone() || localStorage.getItem(INSTALL_HINT_KEY)) return;
  localStorage.setItem(INSTALL_HINT_KEY, '1');
  setTimeout(openInstallModal, 900);
}

handlePaymentReturn();
if (BANK_OFFLINE) showPaymentNotice('Sin internet: estás practicando con las preguntas guardadas en este equipo.', 'warn');
function closePremiumModal() { document.getElementById('premium-modal').style.display = 'none'; }
document.getElementById('premium-close').addEventListener('click', closePremiumModal);
document.getElementById('premium-modal').addEventListener('click', (e) => {
  if (e.target.id === 'premium-modal') closePremiumModal();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePremiumModal(); });

// ---- Límite del plan gratis: aviso con dos salidas (Premium o esperar) ----
function openLimitModal() {
  document.getElementById('limit-text').textContent =
    `Ya respondiste tus ${LIMITES.preguntasPorDia} preguntas gratis. Vuelven en ${formatWait(msUntilReset())}, o puedes seguir ahora mismo con Premium.`;
  document.getElementById('limit-modal').style.display = 'flex';
}
function closeLimitModal() { document.getElementById('limit-modal').style.display = 'none'; }
document.getElementById('limit-premium').addEventListener('click', () => { closeLimitModal(); openPremiumModal('limite'); });
document.getElementById('limit-wait').addEventListener('click', () => { closeLimitModal(); showWaitScreen(); });

// Pantalla de espera: la app queda "cerrada" hasta que vuelve el cupo.
let waitTimer = null;
function showWaitScreen() {
  ['setup-screen', 'practice-screen', 'results-screen'].forEach(id => document.getElementById(id).style.display = 'none');
  document.getElementById('wait-screen').style.display = 'block';
  const update = () => {
    const ms = msUntilReset();
    if (ms <= 0) { clearInterval(waitTimer); location.reload(); return; }
    document.getElementById('wait-text').textContent =
      `Tus ${LIMITES.preguntasPorDia} preguntas gratis vuelven en ${formatWait(ms)}. Mientras tanto, descansa: lo que respondiste hoy ya quedó guardado.`;
  };
  update();
  clearInterval(waitTimer);
  waitTimer = setInterval(update, 30000);
}
document.getElementById('wait-premium').addEventListener('click', () => openPremiumModal('limite'));

// Modos incluidos en el plan del usuario (los demás muestran el pop-up de Premium).
function modeAllowed(mode) { return LIMITES.modos.includes(mode); }
const MODE_NAMES = { spaced: 'Modo Clásico', fixed: 'Set', timed: 'Contrarreloj', random: 'Barajado', exam: 'Simulacro' };

document.querySelectorAll('.mode-option').forEach(btn => {
  btn.addEventListener('click', () => {
    if (!modeAllowed(btn.dataset.mode)) { openPremiumModal('modo', btn.dataset.mode); return; }
    document.querySelectorAll('.mode-option').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    setupMode = btn.dataset.mode;
    document.getElementById('config-fixed').style.display = (setupMode === 'fixed') ? 'block' : 'none';
    document.getElementById('config-timed').style.display = (setupMode === 'timed') ? 'block' : 'none';
    document.getElementById('bonus-section').style.display = (setupMode === 'exam') ? 'none' : '';
    updatePoolCount();
  });
});
document.querySelector('.mode-option[data-mode="spaced"]').classList.add('active');
document.querySelectorAll('.mode-option').forEach(btn => {
  if (modeAllowed(btn.dataset.mode)) return;
  btn.classList.add('locked');
  btn.querySelector('.mode-name').insertAdjacentHTML('beforeend', ' <span class="premium-tag">Premium</span>');
});

function renderGlobalStats() {
  let respondidas = 0, acertadas = 0, falladas = 0, dominadas = 0;
  QUESTIONS.forEach(q => {
    const e = getEntry(q.id);
    if (e.result != null) {
      respondidas++;
      if (e.result === 'correct') acertadas++; else falladas++;
    }
    if (e.result === 'correct') dominadas++; // dominada = respondida bien (basta una vez)
  });
  const total = QUESTIONS.length;
  document.getElementById('global-dominadas').textContent =
    `${respondidas}/${total} respondidas · ${dominadas} dominadas · ${falladas} por repasar · ${total - respondidas} sin ver`;
}

// ---- Panel de progreso: racha ----
function renderProgressPanel() {
  const history = loadHistory();
  const panel = document.getElementById('progress-panel');
  const streak = history.length === 0 ? 0 : computeStreak(history);
  // Sin racha no se muestra el panel (evita una barra vacía).
  if (streak <= 0) { panel.style.display = 'none'; return; }
  panel.style.display = 'block';
  const etapa = flameStage(streak);
  const sig = FLAME_STAGES.find(s => s.desde > streak);
  // Crece de a poco con cada día (hasta 60 días) además del salto de cada etapa.
  const size = 1 + Math.min(streak, 60) * 0.012;
  document.getElementById('streak-badge').innerHTML = `
    <span class="flame-wrap flame-${etapa.id}" style="--flame-size:${size.toFixed(3)}"><span class="flame">🔥</span></span>
    <span class="streak-text">${streak} día${streak === 1 ? '' : 's'} seguidos</span>
    ${sig ? `<span class="streak-next">${sig.desde - streak === 1 ? 'mañana' : `en ${sig.desde - streak} días`}: ${sig.nombre}</span>` : ''}`;
}

// Etapas del fuego de la racha: cambia color, brillo y velocidad.
const FLAME_STAGES = [
  { id: 'chispa',  desde: 1,  nombre: 'chispa' },
  { id: 'fogata',  desde: 3,  nombre: 'fogata' },
  { id: 'rojo',    desde: 7,  nombre: 'fuego rojo' },
  { id: 'violeta', desde: 14, nombre: 'fuego violeta' },
  { id: 'azul',    desde: 30, nombre: 'fuego azul' },
  { id: 'blanco',  desde: 60, nombre: 'fuego blanco' },
];
function flameStage(streak) {
  return FLAME_STAGES.filter(s => streak >= s.desde).pop();
}

// ---- Banner de diagnóstico inicial (solo si nunca se ha completado una sesión) ----
function renderDiagnosticBanner() {
  const done = localStorage.getItem(DIAG_KEY);
  const history = loadHistory();
  document.getElementById('diagnostic-banner').style.display = (!done && history.length === 0) ? 'flex' : 'none';
}

function startDiagnostic() {
  setupEjes = new Set(EJES);
  setupDificultad = 'mezcla';
  setupMode = 'fixed';
  setupCount = 10;
  setupBonus = false;
  startSession(true);
}
document.getElementById('diag-btn').addEventListener('click', startDiagnostic);

renderEjeChips();
updatePoolCount();
renderGlobalStats();
renderProgressPanel();
renderDiagnosticBanner();
// Si el cupo gratis está agotado, la app abre directo en la pantalla de espera.
if (dailyLimitReached()) showWaitScreen();

document.getElementById('reset-btn').addEventListener('click', () => {
  if (confirm('¿Reiniciar todo tu progreso guardado?')) {
    progress = {};
    saveProgress(true);
    renderGlobalStats();
  }
});

// ---- Exportar / Importar progreso (respaldo o cambio de dispositivo) ----
document.getElementById('export-btn').addEventListener('click', () => {
  const data = {
    tipo: 'paes-historia-backup',
    version: 1,
    fecha: new Date().toISOString(),
    progress: loadProgress(),
    history: loadHistory(),
    diagDone: localStorage.getItem(DIAG_KEY) || null
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `paes-historia-progreso-${data.fecha.slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

document.getElementById('import-btn').addEventListener('click', () => {
  document.getElementById('import-file').click();
});

document.getElementById('import-file').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (ev) => {
    try {
      const data = JSON.parse(ev.target.result);
      if (data.tipo !== 'paes-historia-backup') {
        alert('Este archivo no parece ser un respaldo válido de esta app.');
        return;
      }
      if (!confirm('Esto reemplazará tu progreso actual en este dispositivo por el del archivo importado. ¿Continuar?')) return;
      progress = data.progress || {};
      saveProgress();
      localStorage.setItem(HISTORY_KEY, JSON.stringify(data.history || []));
      if (data.diagDone) localStorage.setItem(DIAG_KEY, data.diagDone);
      if (currentUser) {
        setDoc(userDocRef(currentUser.uid), { diagDone: !!data.diagDone, updatedAt: serverTimestamp() }, { merge: true }).catch(() => {});
        (data.history || []).forEach(entry => {
          addDoc(historyColRef(currentUser.uid), entry).catch(() => {});
        });
      }
      renderGlobalStats();
      renderProgressPanel();
      renderDiagnosticBanner();
      updatePoolCount();
      alert('Progreso importado correctamente.');
    } catch (err) {
      alert('No se pudo leer el archivo. ¿Es un respaldo exportado desde esta misma app?');
    }
  };
  reader.readAsText(file);
  e.target.value = '';
});

// ==========================================================
// SESIÓN DE PRÁCTICA (modos: spaced / fixed / timed / random)
// ==========================================================
let session = null; // { mode, pool, queue, index, answered, correct, timerEnd, timerInterval, results: [] }

function startSession(isDiagnostic) {
  // El diagnóstico inicial usa un Set de 10 interno: se permite en el plan gratis.
  if (!isDiagnostic && !modeAllowed(setupMode)) { openPremiumModal('modo', setupMode); return; }
  if (dailyLimitReached()) { openLimitModal(); return; }
  const pool = (setupMode === 'exam') ? NORMAL_QUESTIONS.slice() : currentPool();
  if (pool.length === 0) return;

  // El Simulacro replica la PAES real: nunca lleva preguntas bonus.
  const bonusEnabled = !isDiagnostic && setupBonus && setupMode !== 'exam';

  session = {
    mode: setupMode,
    pool,
    queue: [],
    index: 0,
    lastId: null,
    answered: 0,
    correct: 0,
    normalAnswered: 0,
    normalCorrect: 0,
    bonusAnswered: 0,
    bonusCorrect: 0,
    bonusEnabled,
    missed: [],
    timerInterval: null,
    timerEnd: null,
    current: null,
    selectedIndex: null,
    locked: false,
    isDiagnostic: !!isDiagnostic
  };

  if (session.mode === 'fixed' || session.mode === 'timed') {
    session.queue = shuffle(pool).slice(0, session.mode === 'fixed' ? setupCount : pool.length);
  } else if (session.mode === 'random') {
    session.queue = shuffle(pool);
  } else if (session.mode === 'exam') {
    session.queue = shuffle(pool).slice(0, Math.min(65, pool.length));
  }
  // 'spaced' mode no usa queue fija: pregunta a pregunta con selección ponderada

  // ---- Inserción de preguntas bonus: pocas, aleatorias, fuera del conteo
  // base — solo en modos con cola fija (spaced las sortea aparte). ----
  if (bonusEnabled && session.mode !== 'spaced') {
    const bonusPool = currentBonusPool();
    if (bonusPool.length > 0) {
      const bonusCount = Math.max(1, Math.min(5, Math.round(session.queue.length / 10), bonusPool.length));
      const picked = shuffle(bonusPool).slice(0, bonusCount);
      picked.forEach(q => {
        const at = Math.floor(Math.random() * (session.queue.length + 1));
        session.queue.splice(at, 0, q);
      });
    }
  }

  if (session.mode === 'timed') {
    session.timerEnd = Date.now() + setupMinutes * 60 * 1000;
    session.timerInterval = setInterval(updateTimer, 250);
  } else if (session.mode === 'exam') {
    session.timerEnd = Date.now() + 120 * 60 * 1000;
    session.timerInterval = setInterval(updateTimer, 250);
  }

  document.getElementById('setup-screen').style.display = 'none';
  document.getElementById('results-screen').style.display = 'none';
  document.getElementById('practice-screen').style.display = 'block';

  renderTopStats();
  nextQuestion();
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function updateTimer() {
  const msLeft = session.timerEnd - Date.now();
  if (msLeft <= 0) {
    clearInterval(session.timerInterval);
    finishSession();
    return;
  }
  const totalSec = Math.ceil(msLeft / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  const el = document.getElementById('timer-display');
  if (el) el.textContent = `${m}:${s.toString().padStart(2, '0')}`;
}

function renderTopStats() {
  const el = document.getElementById('practice-topstats');
  if (session.mode === 'spaced') {
    const dominadas = session.pool.filter(q => getEntry(q.id).result === 'correct').length;
    el.innerHTML = `<div class="stat"><b>${dominadas}/${session.pool.length}</b><small>dominadas</small></div>`;
  } else if (session.mode === 'timed') {
    el.innerHTML = `<span class="timer-pill" id="timer-display">--:--</span>`;
  } else if (session.mode === 'exam') {
    el.innerHTML = `<span class="timer-pill" id="timer-display">--:--</span> <span class="progress-pill">${session.index + 1} / ${session.queue.length}</span>`;
  } else {
    el.innerHTML = `<span class="progress-pill">${session.index + 1} / ${session.queue.length}</span>`;
  }
}

function pickSpacedQuestion() {
  // De vez en cuando, si el interruptor de bonus está activo, mezcla una
  // pregunta bonus para practicar — no afecta el puntaje en este modo,
  // que es de repetición continua sin resultado final.
  if (session.bonusEnabled) {
    const bonusPool = currentBonusPool().filter(q => q.id !== session.lastId || currentBonusPool().length === 1);
    if (bonusPool.length > 0 && Math.random() < 0.08) {
      return bonusPool[Math.floor(Math.random() * bonusPool.length)];
    }
  }
  const pool = session.pool.filter(q => q.id !== session.lastId || session.pool.length === 1);
  // Fila de preguntas: salen primero las que nunca has respondido (más peso) y las falladas.
  // Una pregunta respondida bien aunque sea una vez queda "dominada" y pasa de inmediato al
  // final de la fila: solo vuelve cuando ya no quedan preguntas sin ver ni falladas.
  const pending = pool.filter(q => { const e = progress[q.id]; return !e || e.result !== 'correct'; });
  if (pending.length > 0) {
    const weights = pending.map(q => { const e = progress[q.id]; return (!e || e.result == null) ? 10 : 7; });
    const total = weights.reduce((a, b) => a + b, 0);
    let r = Math.random() * total;
    for (let i = 0; i < pending.length; i++) {
      r -= weights[i];
      if (r <= 0) return pending[i];
    }
    return pending[pending.length - 1];
  }
  // Todo está dominado: repasa primero la que lleva más tiempo sin verse.
  let oldest = Infinity, cands = [];
  pool.forEach(q => {
    const tq = (progress[q.id] && progress[q.id].t) || 0;
    if (tq < oldest) { oldest = tq; cands = [q]; } else if (tq === oldest) cands.push(q);
  });
  return cands[Math.floor(Math.random() * cands.length)];
}

function nextQuestion() {
  if (session.mode !== 'spaced' && session.index >= session.queue.length) {
    finishSession();
    return;
  }
  // Plan gratis: al llegar al cupo diario se cierra la sesión con su resultado.
  if (dailyLimitReached()) {
    session.limitReached = true;
    finishSession();
    return;
  }

  session.current = (session.mode === 'spaced') ? pickSpacedQuestion() : session.queue[session.index];
  session.lastId = session.current.id;
  session.selectedIndex = null;
  session.locked = false;

  const color = categoryColor(session.current.eje);
  const ejeEl = document.getElementById('q-eje');
  ejeEl.textContent = session.current.eje;
  ejeEl.style.color = color;
  document.getElementById('q-code-badge').textContent = session.current.code ? ('#' + session.current.code) : '';
  document.getElementById('q-text').textContent = session.current.question;
  const qImg = document.getElementById('q-image');
  if (session.current.image) {
    qImg.src = session.current.image;
    qImg.alt = session.current.imageAlt || '';
    qImg.style.display = 'block';
  } else {
    qImg.removeAttribute('src');
    qImg.style.display = 'none';
  }

  const isBonusQ = !!session.current.bonus;
  document.getElementById('q-bonus-badge').style.display = isBonusQ ? 'inline-flex' : 'none';
  document.getElementById('question-card').classList.toggle('is-bonus', isBonusQ);

  document.getElementById('q-options').innerHTML = session.current.options.map((opt, i) => `
    <button class="option" data-index="${i}">
      <span class="letter" style="color:${color}">${LETTERS[i]}</span>
      <span>${opt}</span>
    </button>
  `).join('');
  document.querySelectorAll('.option').forEach(btn => btn.addEventListener('click', onSelectOption));

  const confirmBtn = document.getElementById('confirm-btn');
  confirmBtn.disabled = true;
  confirmBtn.style.display = 'block';

  const feedback = document.getElementById('feedback');
  feedback.classList.remove('show');
  feedback.innerHTML = '';

  renderMasteryRow();
  renderTopStats();
  document.getElementById('session-count').textContent = `${session.answered} respondidas esta sesión`;
}

function renderMasteryRow() {
  const row = document.getElementById('mastery-row');
  const items = (session.mode === 'spaced') ? session.pool : session.queue;
  row.innerHTML = items.map((q, i) => {
    if (session.mode === 'spaced') {
      const entry = getEntry(q.id);
      if (q.id === session.current.id && !session.locked) return `<div class="tick" style="background:${categoryColor(q.eje)};opacity:1"></div>`;
      if (entry.result === 'correct') return `<div class="tick" style="background:var(--correct);opacity:1"></div>`;
      if (entry.result === 'wrong') return `<div class="tick" style="background:var(--wrong);opacity:1"></div>`;
      return `<div class="tick"></div>`;
    } else {
      if (i === session.index) return `<div class="tick" style="background:${categoryColor(q.eje)};opacity:1"></div>`;
      if (i < session.index) {
        const wasWrong = session.missed.some(m => m.q.id === q.id && m.order === i);
        return `<div class="tick" style="background:${wasWrong ? 'var(--wrong)' : 'var(--correct)'};opacity:1"></div>`;
      }
      return `<div class="tick"></div>`;
    }
  }).join('');
}

function onSelectOption(e) {
  if (session.locked) return;
  session.selectedIndex = parseInt(e.currentTarget.dataset.index);
  document.querySelectorAll('.option').forEach(btn => {
    btn.classList.toggle('selected', parseInt(btn.dataset.index) === session.selectedIndex);
  });
  document.getElementById('confirm-btn').disabled = false;
}

function setupQuestionChat(q, optExps) {
  const toggleBtn = document.getElementById('qchat-toggle');
  const box = document.getElementById('qchat-box');
  const messagesEl = document.getElementById('qchat-messages');
  const input = document.getElementById('qchat-input');
  const sendBtn = document.getElementById('qchat-send');
  const hintEl = document.getElementById('qchat-hint');
  if (!toggleBtn) return;

  const MAX_TURNS = 6;
  let turns = 0;
  let history = [];
  let busy = false;

  // Chat bloqueado: sin sesión o sin plan que lo incluya.
  const lockedMsg = !LIMITES.chat
    ? 'El chat con IA es parte de Premium.'
    : (!currentUser ? 'Inicia sesión para usar el chat.' : null);
  if (lockedMsg) {
    toggleBtn.insertAdjacentHTML('beforeend', ' <span class="premium-tag">Premium</span>');
    toggleBtn.addEventListener('click', () => {
      if (!LIMITES.chat) { openPremiumModal('chat'); return; }
      box.style.display = box.style.display !== 'none' ? 'none' : 'block';
      hintEl.textContent = lockedMsg;
      input.disabled = true;
      sendBtn.disabled = true;
    });
    return;
  }

  toggleBtn.addEventListener('click', () => {
    const open = box.style.display !== 'none';
    box.style.display = open ? 'none' : 'block';
    if (!open) input.focus();
  });

  function addMessage(role, text) {
    const div = document.createElement('div');
    div.className = 'qchat-msg ' + (role === 'user' ? 'user' : 'bot');
    div.textContent = text;
    messagesEl.appendChild(div);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    return div;
  }

  function updateHint() {
    if (turns >= MAX_TURNS) {
      hintEl.textContent = 'Llegaste al máximo de preguntas para esta alternativa. Pasa a la siguiente pregunta para seguir conversando.';
      input.disabled = true;
      sendBtn.disabled = true;
    } else {
      hintEl.textContent = '';
    }
  }

  async function send() {
    if (busy) return;
    const text = input.value.trim();
    if (!text || turns >= MAX_TURNS) return;
    busy = true;
    input.disabled = true;
    sendBtn.disabled = true;
    addMessage('user', text);
    const pending = addMessage('bot', 'Pensando...');
    pending.classList.add('pending');

    try {
      // Solo se manda el id: el servidor busca la pregunta en el banco.
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(await authHeaders(currentUser)) },
        body: JSON.stringify({ id: q.id, message: text, history })
      });
      const data = await res.json().catch(() => ({}));
      pending.remove();
      if (!res.ok || !data.reply) {
        addMessage('bot', data.message || 'No pude responder en este momento. Intenta de nuevo más tarde.').classList.add('error');
      } else {
        addMessage('bot', data.reply);
        history.push({ role: 'user', text });
        history.push({ role: 'assistant', text: data.reply });
        turns++;
      }
    } catch (err) {
      pending.remove();
      addMessage('bot', 'No pude conectar con el tutor. Revisa tu conexión e intenta de nuevo.').classList.add('error');
    } finally {
      input.value = '';
      busy = false;
      if (turns < MAX_TURNS) {
        input.disabled = false;
        sendBtn.disabled = false;
      }
      updateHint();
    }
  }

  sendBtn.addEventListener('click', send);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); send(); }
  });
}

function onConfirm() {
  if (session.locked || session.selectedIndex === null) return;
  session.locked = true;

  const q = session.current;
  const isCorrect = session.selectedIndex === q.correct;
  const isBonus = !!q.bonus;
  session.answered++;
  if (isCorrect) session.correct++;
  else session.missed.push({ q, order: session.index, selected: session.selectedIndex });

  if (isBonus) {
    session.bonusAnswered++;
    if (isCorrect) session.bonusCorrect++;
  } else {
    session.normalAnswered++;
    if (isCorrect) session.normalCorrect++;
    countAnsweredToday();
  }
  enviarRespuesta(q, session.selectedIndex); // ranking (las bonus valen x2)

  const entry = getEntry(q.id);
  entry.box = isCorrect ? Math.min(entry.box + 1, 5) : 1;
  entry.result = isCorrect ? 'correct' : 'wrong';
  entry.t = Date.now(); // para fusionar bien con la nube
  saveProgress();

  document.querySelectorAll('.option').forEach(btn => {
    const idx = parseInt(btn.dataset.index);
    btn.disabled = true;
    btn.classList.remove('selected');
    if (idx === q.correct) btn.classList.add('correct');
    else if (idx === session.selectedIndex) btn.classList.add('wrong');
    else btn.classList.add('dim');
  });

  document.getElementById('confirm-btn').style.display = 'none';
  const feedback = document.getElementById('feedback');
  const optExps = q.optionExplanations || q.options.map((opt, i) => i === q.correct ? q.explanation : '');
  const optionsHtml = q.options.map((opt, i) => {
    const cls = i === q.correct ? 'correct' : (i === session.selectedIndex ? 'chosen-wrong' : '');
    return `<div class="opt-exp ${cls}"><b>${LETTERS[i]}.</b>${optExps[i] || ''}</div>`;
  }).join('');
  feedback.innerHTML = `
    <div class="verdict ${isCorrect ? 'ok' : 'no'}">${isCorrect ? 'Correcto' : 'Incorrecto'}${isBonus ? '<span class="bonus-badge">⭐ Bonus</span>' : ''}</div>
    <div class="option-explanations">${optionsHtml}</div>
    <div class="qchat" id="qchat">
      <button class="qchat-toggle" id="qchat-toggle" type="button">💬 ¿Dudas sobre esta pregunta? Pregúntame</button>
      <div class="qchat-box" id="qchat-box" style="display:none;">
        <div class="qchat-messages" id="qchat-messages"></div>
        <div class="qchat-input-row">
          <input type="text" id="qchat-input" class="qchat-input" placeholder="Escribe tu duda..." maxlength="300" />
          <button id="qchat-send" class="qchat-send" type="button">Enviar</button>
        </div>
        <div class="qchat-hint" id="qchat-hint"></div>
      </div>
    </div>
    <button class="next-btn" id="next-btn">${(session.mode !== 'spaced' && session.index === session.queue.length - 1) ? 'Ver resultados' : 'Siguiente pregunta'}</button>
  `;
  feedback.classList.add('show');
  setupQuestionChat(q, optExps);
  document.getElementById('next-btn').addEventListener('click', () => {
    if (session.mode !== 'spaced') session.index++;
    nextQuestion();
  });

  renderMasteryRow();
  document.getElementById('session-count').textContent = `${session.answered} respondidas esta sesión`;
}

document.getElementById('confirm-btn').addEventListener('click', onConfirm);

document.getElementById('exit-btn').addEventListener('click', () => {
  if (session && session.timerInterval) clearInterval(session.timerInterval);
  // Salir a mitad de sesión: el progreso de cada pregunta ya quedó guardado al responder;
  // además se registra la sesión parcial en el historial (racha y evolución).
  if (session && !session.historySaved && ['spaced', 'fixed', 'random', 'timed'].includes(session.mode) && session.normalAnswered > 0) {
    session.historySaved = true;
    const wrong = session.normalAnswered - session.normalCorrect;
    const eff = session.normalCorrect + Math.min(session.bonusCorrect, wrong);
    pushHistory({ date: dayKey(new Date()), mode: session.mode, correct: eff, answered: session.normalAnswered, pct: Math.round((eff / session.normalAnswered) * 100) });
    renderProgressPanel();
  }
  document.getElementById('practice-screen').style.display = 'none';
  document.getElementById('setup-screen').style.display = 'block';
  renderGlobalStats();
  updatePoolCount();
  if (dailyLimitReached()) showWaitScreen();
});

document.getElementById('start-btn').addEventListener('click', () => startSession(false));

// ==========================================================
// PANTALLA 3: RESULTADOS
// ==========================================================
function finishSession() {
  if (session.timerInterval) clearInterval(session.timerInterval);
  document.getElementById('practice-screen').style.display = 'none';
  document.getElementById('results-screen').style.display = 'block';

  // ---- Puntaje: las preguntas bonus no cuentan en el denominador. Cada
  // bonus acertada "recupera" una pregunta normal fallada, sin superar
  // nunca el puntaje máximo (denominador = preguntas normales respondidas). ----
  const normalAnswered = session.normalAnswered;
  const normalCorrect = session.normalCorrect;
  const normalWrong = normalAnswered - normalCorrect;
  const recovered = Math.min(session.bonusCorrect, normalWrong);
  const effectiveCorrect = normalCorrect + recovered;
  const pct = normalAnswered > 0 ? Math.round((effectiveCorrect / normalAnswered) * 100) : 0;

  document.getElementById('results-score').textContent = `${pct}%`;
  document.getElementById('results-sub').textContent = `${effectiveCorrect} de ${normalAnswered} preguntas correctas`;

  document.getElementById('results-breakdown').innerHTML = `
    <div class="results-stat ok"><b>${normalCorrect}</b><small>Correctas</small></div>
    <div class="results-stat no"><b>${normalAnswered - normalCorrect}</b><small>Incorrectas</small></div>
    ${session.bonusAnswered > 0 ? `<div class="results-stat bonus"><b>${session.bonusCorrect}/${session.bonusAnswered}</b><small>Bonus ⭐</small></div>` : ''}
  `;
  const recoveredNoteEl = document.getElementById('recovered-note');
  if (recoveredNoteEl) {
    recoveredNoteEl.textContent = recovered > 0 ? `⭐ Recuperaste ${recovered} punto${recovered === 1 ? '' : 's'} con preguntas bonus.` : '';
    recoveredNoteEl.style.display = recovered > 0 ? 'block' : 'none';
  }

  // ---- Guardar en el historial (no aplica al modo Clásico, que es infinito) ----
  if (session.mode !== 'spaced' && normalAnswered > 0) {
    pushHistory({ date: dayKey(new Date()), mode: session.mode, correct: effectiveCorrect, answered: normalAnswered, pct });
  }

  // ---- Puntaje PAES proyectado (solo Simulacro) ----
  const paesBox = document.getElementById('paes-score-box');
  if (session.mode === 'exam' && normalAnswered > 0) {
    const proyectado = puntajePAESProyectado(effectiveCorrect, normalAnswered);
    paesBox.style.display = 'block';
    paesBox.innerHTML = `<b>${proyectado} pts</b><small>Puntaje PAES proyectado (escala oficial DEMRE, sobre ${normalAnswered} preguntas)</small>`;
  } else {
    paesBox.style.display = 'none';
  }

  // ---- Recomendación tras el diagnóstico inicial ----
  const diagBox = document.getElementById('diag-recommend');
  if (session.isDiagnostic) {
    localStorage.setItem(DIAG_KEY, '1');
    if (currentUser) {
      setDoc(userDocRef(currentUser.uid), { diagDone: true }, { merge: true }).catch(() => {});
    }
    let msg;
    if (pct >= 70) msg = 'Buen resultado — prueba partir directo en dificultad <b>Difícil</b>.';
    else if (pct <= 35) msg = 'Conviene partir en dificultad <b>Moderada</b> para agarrar confianza antes de subir.';
    else msg = 'Resultado parejo — la opción <b>Mezcla</b> es un buen punto de partida.';
    diagBox.style.display = 'block';
    diagBox.innerHTML = `📋 <b>Diagnóstico completado.</b> ${msg}`;
  } else {
    diagBox.style.display = 'none';
  }

  // ---- Plan gratis: aviso de cupo diario alcanzado ----
  const limitNote = document.getElementById('limit-note');
  if (session.limitReached) {
    limitNote.textContent = `Alcanzaste tu límite de hoy. Tus preguntas vuelven en ${formatWait(msUntilReset())}.`;
    limitNote.style.display = 'block';
    openLimitModal();
  } else {
    limitNote.style.display = 'none';
    maybeOfferInstall();
  }

  // ---- Desglose de preguntas falladas ----
  const missedEl = document.getElementById('missed-list');
  if (session.missed.length > 0) {
    missedEl.innerHTML = `<h3>Preguntas a repasar (${session.missed.length})</h3>` +
      session.missed.map(m => {
        const q = m.q;
        const color = categoryColor(q.eje);
        const tuResp = q.options[m.selected];
        const correcta = q.options[q.correct];
        const optExps = q.optionExplanations;
        const wrongExp = optExps ? optExps[m.selected] : '';
        const rightExp = optExps ? optExps[q.correct] : (q.explanation || '');
        return `
          <div class="missed-item">
            <div class="missed-eje" style="color:${color}">${q.eje}${q.code ? ` <span class="code-badge">#${q.code}</span>` : ''}${q.bonus ? ' <span class="bonus-badge">⭐ Bonus</span>' : ''}</div>
            <div class="missed-q">${q.question}</div>
            <div class="missed-answers">
              <div class="wrong-ans">Tu respuesta (${LETTERS[m.selected]}): ${tuResp}</div>
              ${wrongExp ? `<div class="missed-exp">${wrongExp}</div>` : ''}
              <div class="right-ans">Correcta (${LETTERS[q.correct]}): ${correcta}</div>
              ${rightExp ? `<div class="missed-exp">${rightExp}</div>` : ''}
            </div>
          </div>
        `;
      }).join('');
  } else {
    missedEl.innerHTML = '';
  }
}

document.getElementById('results-again-btn').addEventListener('click', () => {
  document.getElementById('results-screen').style.display = 'none';
  document.getElementById('setup-screen').style.display = 'block';
  renderGlobalStats();
  renderProgressPanel();
  renderDiagnosticBanner();
  updatePoolCount();
  if (dailyLimitReached()) showWaitScreen();
});

// ==========================================================
// CUENTA: iniciar sesión / crear cuenta / Google / sincronizar
// ==========================================================

// OJO: getEntry() crea una entrada por defecto (box:1, result:null) para
// cada pregunta apenas se muestra la pantalla de inicio, así que un objeto
// "progress" nunca está realmente vacío. Solo cuenta como "hay progreso" si
// el usuario ya respondió algo de verdad (result != null o box > 1).
function hasMeaningfulProgress(progressObj) {
  return Object.values(progressObj || {}).some(e => e.result !== null || e.box > 1);
}
function hasLocalData() {
  return hasMeaningfulProgress(progress) || loadHistory().length > 0;
}

async function fetchCloudData(uid) {
  const snap = await getDoc(userDocRef(uid));
  const cloudProgress = snap.exists() ? (snap.data().progress || {}) : {};
  const cloudDiagDone = snap.exists() ? !!snap.data().diagDone : false;
  let cloudHistory = [];
  try {
    const histSnap = await getDocs(historyColRef(uid));
    cloudHistory = histSnap.docs.map(d => d.data());
  } catch (e) {}
  return {
    exists: snap.exists() && (hasMeaningfulProgress(cloudProgress) || cloudHistory.length > 0),
    progress: cloudProgress, diagDone: cloudDiagDone, history: cloudHistory
  };
}

async function uploadLocalToCloud(uid) {
  await setDoc(userDocRef(uid), {
    progress,
    diagDone: !!localStorage.getItem(DIAG_KEY),
    updatedAt: serverTimestamp()
  }, { merge: true });
  const localHist = loadHistory();
  for (const entry of localHist) {
    await addDoc(historyColRef(uid), entry);
  }
}

function applyCloudToLocal(cloud) {
  progress = cloud.progress || {};
  saveProgress();
  localStorage.setItem(HISTORY_KEY, JSON.stringify(cloud.history || []));
  if (cloud.diagDone) localStorage.setItem(DIAG_KEY, '1');
}

// Al iniciar sesión: si hay datos guardados tanto en este dispositivo como
// en la cuenta, se le pregunta al usuario cuál de los dos quiere conservar.
// Fusiona el progreso de este dispositivo con el de la nube sin preguntar:
// por pregunta gana la que fue respondida, y si ambas lo fueron, la más reciente.
function mergeProgress(a, b) {
  const out = {};
  const ids = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  ids.forEach(id => {
    const x = (a || {})[id], y = (b || {})[id];
    if (!x) { out[id] = y; return; }
    if (!y) { out[id] = x; return; }
    const xr = x.result != null, yr = y.result != null;
    if (xr !== yr) { out[id] = xr ? x : y; return; }
    out[id] = ((y.t || 0) > (x.t || 0)) ? y : x;
  });
  return out;
}
function histKey(h) { return [h.date, h.mode, h.answered, h.correct].join('|'); }

async function handleLogin(uid) {
  let cloud;
  try { cloud = await fetchCloudData(uid); }
  catch (err) { console.warn('No se pudo leer la nube; se sigue con el progreso local:', err); return; }

  // Progreso: unión de ambos (así no se pierde nada, ni se pregunta cada vez que abres la app).
  progress = mergeProgress(progress, cloud.progress);
  saveProgress();

  // Historial: unión sin duplicar; solo se sube a la nube lo que le falta.
  const cloudKeys = new Set(cloud.history.map(histKey));
  const localHist = loadHistory();
  const localKeys = new Set(localHist.map(histKey));
  const merged = localHist.concat(cloud.history.filter(h => !localKeys.has(histKey(h))));
  localStorage.setItem(HISTORY_KEY, JSON.stringify(merged));
  for (const entry of localHist) {
    if (!cloudKeys.has(histKey(entry))) {
      try { await addDoc(historyColRef(uid), entry); } catch (e) {}
    }
  }

  if (cloud.diagDone) localStorage.setItem(DIAG_KEY, '1');
  else if (localStorage.getItem(DIAG_KEY)) setDoc(userDocRef(uid), { diagDone: true }, { merge: true }).catch(() => {});

  renderGlobalStats();
  renderProgressPanel();
  renderDiagnosticBanner();
  updatePoolCount();
}

function renderAccountBar() {
  const bar = document.getElementById('account-bar');
  if (!authResolved) {
    bar.innerHTML = `<div class="account-info"><span>Verificando sesión…</span></div>`;
    return;
  }
  const planTag = IS_PREMIUM
    ? '<span class="plan-tag premium">Premium</span>'
    : '<span class="plan-tag">Plan gratis</span>';
  if (currentUser) {
    bar.innerHTML = `
      <div class="account-info">
        <span>👤 ${currentUser.email || 'tu cuenta de Google'} ${planTag}</span>
        <button class="logout-link" id="logout-btn">Cerrar sesión</button>
      </div>`;
    if (RANKING_HABILITADO) {
      bar.insertAdjacentHTML('beforeend', `<button class="apodo-chip" id="apodo-chip">${MI_APODO ? `Apodo en el ranking: ${escapeHtml(MI_APODO)} ✎` : 'Elige tu apodo para el ranking'}</button>`);
      document.getElementById('apodo-chip').addEventListener('click', () => openApodoModal());
    }
    document.getElementById('logout-btn').addEventListener('click', () => {
      localStorage.removeItem(BANK_CACHE_KEY); // no dejar el banco de esta cuenta en un equipo compartido
      signOut(auth);
    });
  } else {
    bar.innerHTML = `<button id="login-open-btn">Iniciar sesión para guardar tu progreso en la nube</button>`;
    document.getElementById('login-open-btn').addEventListener('click', openAuthModal);
  }
  if (!IS_PREMIUM) {
    bar.insertAdjacentHTML('beforeend', '<button class="see-premium-btn" id="see-premium-btn">Ver planes Premium</button>');
    document.getElementById('see-premium-btn').addEventListener('click', () => openPremiumModal());
  }
  if (canOfferInstall()) {
    bar.insertAdjacentHTML('beforeend', '<button class="install-btn" id="install-btn">📲 Instalar en tu celular</button>');
    document.getElementById('install-btn').addEventListener('click', openInstallModal);
  }
}

const AUTH_ERROR_MESSAGES = {
  'auth/invalid-email': 'Ese correo no es válido.',
  'auth/user-not-found': 'No existe una cuenta con ese correo.',
  'auth/wrong-password': 'Contraseña incorrecta.',
  'auth/invalid-credential': 'Correo o contraseña incorrectos.',
  'auth/email-already-in-use': 'Ya existe una cuenta con ese correo — intenta iniciar sesión.',
  'auth/weak-password': 'La contraseña debe tener al menos 6 caracteres.',
  'auth/too-many-requests': 'Demasiados intentos. Espera unos minutos e intenta de nuevo.',
  'auth/popup-closed-by-user': 'Se cerró la ventana de Google antes de terminar.'
};
function friendlyAuthError(err) {
  return AUTH_ERROR_MESSAGES[err.code] || 'Ocurrió un error. Intenta nuevamente.';
}
function showAuthError(message) {
  const el = document.getElementById('auth-error');
  el.textContent = message;
  el.style.display = 'block';
}

function updateAuthModalMode() {
  document.getElementById('auth-title').textContent = authMode === 'login' ? 'Iniciar sesión' : 'Crear cuenta';
  document.getElementById('auth-submit').textContent = authMode === 'login' ? 'Iniciar sesión' : 'Crear cuenta';
  document.getElementById('auth-apodo-wrap').style.display = authMode === 'register' ? 'block' : 'none';
  const switchEl = document.getElementById('auth-switch');
  switchEl.innerHTML = authMode === 'login'
    ? '¿No tienes cuenta? <a href="#" id="auth-switch-link">Crea una</a>'
    : '¿Ya tienes cuenta? <a href="#" id="auth-switch-link">Inicia sesión</a>';
  document.getElementById('auth-switch-link').addEventListener('click', (e) => {
    e.preventDefault();
    authMode = authMode === 'login' ? 'register' : 'login';
    updateAuthModalMode();
  });
}

function openAuthModal() {
  authMode = 'login';
  updateAuthModalMode();
  document.getElementById('auth-error').style.display = 'none';
  document.getElementById('auth-email').value = '';
  document.getElementById('auth-password').value = '';
  document.getElementById('auth-apodo').value = '';
  document.getElementById('auth-modal').style.display = 'flex';
}
function closeAuthModal() { document.getElementById('auth-modal').style.display = 'none'; }

document.getElementById('auth-close').addEventListener('click', closeAuthModal);
document.getElementById('auth-modal').addEventListener('click', (e) => {
  if (e.target.id === 'auth-modal') closeAuthModal();
});

document.getElementById('auth-submit').addEventListener('click', async () => {
  const email = document.getElementById('auth-email').value.trim();
  const password = document.getElementById('auth-password').value;
  if (!email || !password) { showAuthError('Completa correo y contraseña.'); return; }
  let apodo = '';
  if (authMode === 'register') {
    apodo = document.getElementById('auth-apodo').value.trim();
    const err = apodoError(apodo);
    if (err) { showAuthError(err); return; }
  }
  document.getElementById('auth-error').style.display = 'none';
  const btn = document.getElementById('auth-submit');
  btn.disabled = true;
  try {
    if (authMode === 'login') {
      await signInWithEmailAndPassword(auth, email, password);
    } else {
      // La página se recarga al entrar: el apodo se guarda en el servidor después.
      sessionStorage.setItem(APODO_PENDIENTE_KEY, apodo);
      await createUserWithEmailAndPassword(auth, email, password);
    }
    closeAuthModal();
  } catch (err) {
    sessionStorage.removeItem(APODO_PENDIENTE_KEY);
    showAuthError(friendlyAuthError(err));
  } finally {
    btn.disabled = false;
  }
});

// ---- Apodo (cómo te ven los demás en el ranking) ----
const APODO_PENDIENTE_KEY = 'paes_apodo_pendiente';
const APODO_PREGUNTADO_KEY = 'paes_apodo_preguntado';
let MI_APODO = null;          // apodo guardado en el servidor
let RANKING_HABILITADO = false; // el servidor tiene Firebase configurado

function apodoError(a) {
  if (a.length < 3 || a.length > 20) return 'El apodo debe tener entre 3 y 20 caracteres.';
  if (!/^[\p{L}\p{N}._\- ]+$/u.test(a)) return 'En el apodo usa solo letras, números, punto, guion o guion bajo.';
  return null;
}
async function guardarApodoRemoto(apodo) {
  const res = await fetch('/api/apodo', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(await authHeaders(currentUser)) },
    body: JSON.stringify({ apodo }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || 'No pudimos guardar tu apodo.');
  return data.apodo;
}
function openApodoModal(msg) {
  const err = document.getElementById('apodo-error');
  err.textContent = msg || '';
  err.style.display = msg ? 'block' : 'none';
  document.getElementById('apodo-input').value = MI_APODO || sessionStorage.getItem(APODO_PENDIENTE_KEY) || '';
  document.getElementById('apodo-title').textContent = MI_APODO ? 'Cambiar apodo' : 'Elige tu apodo';
  document.getElementById('apodo-modal').style.display = 'flex';
}
function closeApodoModal() { document.getElementById('apodo-modal').style.display = 'none'; }
document.getElementById('apodo-close').addEventListener('click', closeApodoModal);
document.getElementById('apodo-modal').addEventListener('click', (e) => { if (e.target.id === 'apodo-modal') closeApodoModal(); });
document.getElementById('apodo-save').addEventListener('click', async () => {
  const apodo = document.getElementById('apodo-input').value.trim();
  const errEl = document.getElementById('apodo-error');
  const err = apodoError(apodo);
  if (err) { errEl.textContent = err; errEl.style.display = 'block'; return; }
  const btn = document.getElementById('apodo-save');
  btn.disabled = true;
  try {
    MI_APODO = await guardarApodoRemoto(apodo);
    sessionStorage.removeItem(APODO_PENDIENTE_KEY);
    closeApodoModal();
    renderAccountBar();
    if (document.getElementById('ranking-screen').style.display === 'block') openRanking();
  } catch (e) {
    errEl.textContent = e.message; errEl.style.display = 'block';
  } finally {
    btn.disabled = false;
  }
});

// Al entrar: guarda el apodo elegido al crear la cuenta, o lo pide si falta.
async function initApodo() {
  if (!currentUser) return;
  try {
    const res = await fetch('/api/apodo', { headers: await authHeaders(currentUser), cache: 'no-store' });
    if (res.status === 503) { RANKING_HABILITADO = false; return; }
    if (!res.ok) return;
    RANKING_HABILITADO = true;
    MI_APODO = (await res.json()).apodo;
  } catch (e) { return; }
  const pendiente = sessionStorage.getItem(APODO_PENDIENTE_KEY);
  if (!MI_APODO && pendiente) {
    try {
      MI_APODO = await guardarApodoRemoto(pendiente);
      sessionStorage.removeItem(APODO_PENDIENTE_KEY);
    } catch (e) {
      openApodoModal(e.message);
    }
  } else if (!MI_APODO && !sessionStorage.getItem(APODO_PREGUNTADO_KEY)) {
    sessionStorage.setItem(APODO_PREGUNTADO_KEY, '1'); // se pide una vez por visita (p. ej. al entrar con Google)
    openApodoModal();
  }
  renderAccountBar();
}

// Cada respuesta normal se envía al servidor para el ranking (si hay sesión).
async function enviarRespuesta(q, elegida) {
  if (!currentUser) return;
  try {
    await fetch('/api/respuesta', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(await authHeaders(currentUser)) },
      body: JSON.stringify({ id: q.id, elegida }),
      keepalive: true,
    });
  } catch (e) { /* sin internet: esa respuesta no suma al ranking */ }
}

document.getElementById('auth-google').addEventListener('click', async () => {
  document.getElementById('auth-error').style.display = 'none';
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
    closeAuthModal();
  } catch (err) {
    showAuthError(friendlyAuthError(err));
  }
});

onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  authResolved = true;
  renderAccountBar();
  if (user) {
    await handleLogin(user.uid);
  }
  // Si cambió la cuenta respecto de la que se usó para pedir el banco (inició o
  // cerró sesión), se recarga para traer las preguntas de su plan.
  const uid = user ? user.uid : null;
  if (uid !== bankUid) { location.reload(); return; }
  if (user) initApodo();
});

renderAccountBar();
