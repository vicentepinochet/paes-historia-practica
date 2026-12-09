// Extracción única (Fase 1): saca el banco de preguntas del <script> de datos
// del index.html antiguo y lo guarda en data/questions.json con `code` y
// `fuente` EXPLÍCITOS, tal como los calculaba la app en tiempo de carga.
// Las imágenes incrustadas (data URI) se guardan como archivos en data/images/.
//
// Uso: node tools/extract-bank.js <ruta al index.html antiguo>
// No hace falta volver a correrlo: desde ahora la fuente de verdad es data/questions.json.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = process.argv[2];
if (!src) { console.error('Uso: node tools/extract-bank.js <index.html antiguo>'); process.exit(1); }

const html = fs.readFileSync(src, 'utf8');
const start = html.indexOf('<script>\n') >= 0 ? html.indexOf('<script>\n') : html.indexOf('<script>\r\n');
const end = html.indexOf('</script>', start);
if (start < 0 || end < 0) throw new Error('No encontré el <script> de datos');
const code = html.slice(start + '<script>'.length, end);

// Ejecuta el script de datos tal cual (incluye assignQuestionCodes) y devuelve QUESTIONS.
const QUESTIONS = vm.runInNewContext(code + '\n;QUESTIONS;', {});

const root = path.resolve(__dirname, '..');
const imgDir = path.join(root, 'data', 'images');
fs.mkdirSync(imgDir, { recursive: true });

const KEY_ORDER = ['id', 'code', 'eje', 'dificultad', 'fuente', 'fuenteDetalle', 'bonus',
  'question', 'image', 'imageAlt', 'options', 'correct', 'explanation', 'optionExplanations'];

const out = QUESTIONS.map(q => {
  const o = {};
  for (const k of KEY_ORDER) if (q[k] !== undefined) o[k] = q[k];
  for (const k of Object.keys(q)) if (!(k in o)) o[k] = q[k]; // por si hay campos no previstos
  if (typeof o.image === 'string' && o.image.startsWith('data:')) {
    const m = o.image.match(/^data:image\/([a-z+]+)(;base64)?,(.*)$/s);
    if (!m) throw new Error('Data URI no reconocido en ' + o.id);
    const ext = m[1] === 'jpeg' ? 'jpg' : (m[1] === 'svg+xml' ? 'svg' : m[1]);
    const buf = m[2] ? Buffer.from(m[3], 'base64') : Buffer.from(decodeURIComponent(m[3]), 'utf8');
    const file = `${o.id}.${ext}`;
    fs.writeFileSync(path.join(imgDir, file), buf);
    o.image = `data/images/${file}`;
  }
  return o;
});

fs.writeFileSync(path.join(root, 'data', 'questions.json'), JSON.stringify(out, null, 1) + '\n');
console.log(`OK: ${out.length} preguntas → data/questions.json (${out.filter(q => q.image).length} imágenes)`);
