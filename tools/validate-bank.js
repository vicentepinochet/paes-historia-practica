// Validador del banco de preguntas. Uso: npm run validate
// (o: node tools/validate-bank.js [archivo.json ...]; por defecto data/questions.json)
//
// ERRORES (sale con código 1): esquema roto, ids o códigos duplicados, etc.
// AVISOS (no bloquean): calidad de redacción según las reglas del banco
// (largo parejo de alternativas, posición de la correcta, siglos en romanos,
// "todas/ninguna de las anteriores").

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2).filter(a => !a.startsWith('--'));
const files = args.length ? args : [path.join(root, 'data', 'questions.json')];

const EJE_PREFIX = { 'Historia de Chile': 'hc', 'Historia Universal': 'hu', 'Formación Ciudadana': 'fc', 'Economía': 'ec' };
const DIFICULTADES = ['moderada', 'dificil'];
const FUENTES = ['DEMRE', 'Propia', 'Preu', 'Variante'];
const BANNED = /\b(todas|ninguna) de las anteriores\b/i;
const SIGLO_ARABIGO = /\bsiglos?\s+(\d{1,2}|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|diecis[eé]is|diecisiete|dieciocho|diecinueve|veinte|veintiuno)\b/i;
const MAX_RATIO = 1.4;

const errors = [];
const warnings = { ratio: [], siglo: [], anteriores: [] };
const err = (q, msg) => errors.push(`${q && q.id ? q.id : '?'}${q && q.code ? ' (' + q.code + ')' : ''}: ${msg}`);

let all = [];
for (const f of files) {
  let data;
  try { data = JSON.parse(fs.readFileSync(f, 'utf8')); }
  catch (e) { console.error(`ERROR: no pude leer ${f}: ${e.message}`); process.exit(1); }
  if (!Array.isArray(data)) { console.error(`ERROR: ${f} no es un arreglo de preguntas`); process.exit(1); }
  all = all.concat(data);
}

const ids = new Map(), codes = new Map();
let correctLongest = 0;
const pos = [0, 0, 0, 0];

for (const q of all) {
  // ---- Estructura ----
  if (!q.id || typeof q.id !== 'string') { err(q, 'falta id'); continue; }
  if (ids.has(q.id)) err(q, 'id duplicado'); else ids.set(q.id, q);

  if (!(q.eje in EJE_PREFIX)) err(q, `eje inválido: ${q.eje}`);
  if (!DIFICULTADES.includes(q.dificultad)) err(q, `dificultad inválida: ${q.dificultad}`);
  if (!FUENTES.includes(q.fuente)) err(q, `fuente inválida: ${q.fuente}`);

  if (!q.code || typeof q.code !== 'string') err(q, 'falta code');
  else {
    if (codes.has(q.code)) err(q, `code duplicado (también en ${codes.get(q.code)})`); else codes.set(q.code, q.id);
    const pref = EJE_PREFIX[q.eje];
    const variante = q.fuente === 'Variante';
    const re = new RegExp(`^${pref}\\d+${variante ? 'v?' : ''}$`);
    if (pref && !re.test(q.code)) err(q, `code no calza con el eje (${q.eje} → ${pref}…)`);
  }

  if (!q.question || !q.question.trim()) err(q, 'enunciado vacío');
  if (!Array.isArray(q.options) || q.options.length !== 4) { err(q, 'debe tener exactamente 4 alternativas'); continue; }
  if (!Number.isInteger(q.correct) || q.correct < 0 || q.correct > 3) err(q, `correct fuera de rango: ${q.correct}`);
  if (q.options.some(o => typeof o !== 'string' || !o.trim())) err(q, 'alternativa vacía');
  const norm = q.options.map(o => String(o).trim().toLowerCase());
  if (new Set(norm).size !== 4) err(q, 'alternativas repetidas');
  if (q.options.some(o => BANNED.test(o))) warnings.anteriores.push(q.code);

  if (!Array.isArray(q.optionExplanations) || q.optionExplanations.length !== 4) err(q, 'optionExplanations debe tener 4 elementos');
  else {
    q.optionExplanations.forEach((e, i) => {
      // "Correcta: …" o, en preguntas tipo "¿cuál es la falsa?", "Correcta (es la afirmación falsa): …"
      const starts = typeof e === 'string' && /^Correcta(: | \([^)]*\): )/.test(e);
      if (i === q.correct && !starts) err(q, `la explicación de la correcta (${'ABCD'[i]}) debe empezar con "Correcta: "`);
      if (i !== q.correct && starts) err(q, `la explicación de ${'ABCD'[i]} dice "Correcta" pero no es la correcta`);
    });
  }

  if (q.image) {
    if (/^data:/.test(q.image)) err(q, 'imagen incrustada: guárdala como archivo en public/img/');
    else if (!fs.existsSync(path.join(root, 'public', q.image))) err(q, `no existe la imagen public/${q.image}`);
    if (!q.imageAlt) err(q, 'tiene imagen pero no imageAlt');
  }

  // ---- Calidad (avisos) ----
  const lens = q.options.map(o => String(o).length);
  const ratio = Math.max(...lens) / Math.min(...lens);
  if (ratio > MAX_RATIO) warnings.ratio.push(`${q.code} ${ratio.toFixed(2)}`);
  if (Number.isInteger(q.correct)) {
    pos[q.correct]++;
    if (lens[q.correct] === Math.max(...lens) && lens.filter(l => l === lens[q.correct]).length === 1) correctLongest++;
  }
  const texto = [q.question, ...q.options].join(' ');
  if (SIGLO_ARABIGO.test(texto)) warnings.siglo.push(q.code);
}

// ---- Plan gratis (config/planes.json) ----
const planesPath = path.join(root, 'config', 'planes.json');
if (fs.existsSync(planesPath)) {
  const gratis = (JSON.parse(fs.readFileSync(planesPath, 'utf8')).gratis || {}).preguntas || [];
  if (new Set(gratis).size !== gratis.length) errors.push('config/planes.json: hay ids repetidos en gratis.preguntas');
  gratis.forEach(id => {
    if (!ids.has(id)) errors.push(`config/planes.json: el id ${id} del plan gratis no existe en el banco`);
    else if (ids.get(id).bonus) errors.push(`config/planes.json: el id ${id} del plan gratis es bonus`);
  });
  console.log(`Plan gratis: ${gratis.length} preguntas.`);
}

// ---- Reporte ----
const n = all.length;
console.log(`Banco: ${n} preguntas en ${files.length} archivo(s).`);
console.log(`Correcta por posición: A ${pos[0]} · B ${pos[1]} · C ${pos[2]} · D ${pos[3]}`);
console.log(`La correcta es la alternativa más larga en ${correctLongest} (${Math.round(100 * correctLongest / n)}%; lo esperable por azar ≈ 25%).`);
if (warnings.ratio.length) console.log(`AVISO: ${warnings.ratio.length} preguntas con alternativas de largo muy disparejo (máx/mín > ${MAX_RATIO}). Ver con --detalle.`);
if (warnings.anteriores.length) console.log(`AVISO: ${warnings.anteriores.length} preguntas usan "todas/ninguna de las anteriores": ${warnings.anteriores.join(', ')}`);
if (warnings.siglo.length) console.log(`AVISO: ${warnings.siglo.length} preguntas con siglos que no están en romanos: ${warnings.siglo.join(', ')}`);
if (process.argv.includes('--detalle') && warnings.ratio.length) console.log('  ' + warnings.ratio.join('\n  '));

if (errors.length) {
  console.error(`\n${errors.length} ERROR(ES):`);
  errors.forEach(e => console.error('  - ' + e));
  process.exit(1);
}
console.log('\nOK: sin errores.');
