// Elige las preguntas del plan gratis y las guarda en config/planes.json.
// Uso: node tools/elegir-gratis.js [cantidad]   (por defecto 100)
//
// La selección es reproducible (semilla fija) y proporcional por eje.
// Excluye las preguntas bonus. Si ya hay una lista en config/planes.json,
// la REEMPLAZA: úsalo solo cuando quieras cambiar el set gratis.

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const N = Number(process.argv[2]) || 100;
const bank = JSON.parse(fs.readFileSync(path.join(root, 'data', 'questions.json'), 'utf8'));
const cfgPath = path.join(root, 'config', 'planes.json');
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20261209);

const normal = bank.filter(q => !q.bonus);
const porEje = {};
normal.forEach(q => (porEje[q.eje] = porEje[q.eje] || []).push(q));

const elegidas = [];
const ejes = Object.keys(porEje);
let restantes = N;
ejes.forEach((eje, i) => {
  const lista = porEje[eje].slice().sort((a, b) => a.id.localeCompare(b.id));
  for (let j = lista.length - 1; j > 0; j--) { const k = Math.floor(rnd() * (j + 1)); [lista[j], lista[k]] = [lista[k], lista[j]]; }
  const cuota = i === ejes.length - 1 ? restantes : Math.round(N * lista.length / normal.length);
  restantes -= cuota;
  elegidas.push(...lista.slice(0, cuota));
});

cfg.gratis.preguntas = elegidas.map(q => q.id);
fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n');
const resumen = {};
elegidas.forEach(q => resumen[q.eje] = (resumen[q.eje] || 0) + 1);
console.log(`Set gratis: ${elegidas.length} preguntas`, resumen);
