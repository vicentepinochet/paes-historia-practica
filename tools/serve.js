// Servidor local mínimo para probar la app (sin netlify-cli). Uso: npm run serve
// Abre http://localhost:8080.
//  - Sirve los archivos de public/ (lo mismo que publica Netlify).
//  - /api/<nombre> ejecuta netlify/functions/<nombre>.js, como en Netlify.
// Variables de entorno opcionales (claves): node --env-file=.env tools/serve.js
const http = require('http');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const pub = path.join(root, 'public');
const port = Number(process.env.PORT) || 8080;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json' };

async function runFunction(name, req, res, body) {
  const file = path.join(root, 'netlify', 'functions', name + '.js');
  if (!/^[a-z0-9-]+$/i.test(name) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  const { handler } = require(file);
  const url = new URL(req.url, 'http://x');
  const out = await handler({
    httpMethod: req.method, headers: req.headers, body,
    path: url.pathname, queryStringParameters: Object.fromEntries(url.searchParams),
  });
  res.writeHead(out.statusCode || 200, out.headers || {});
  res.end(out.body || '');
}

http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const api = p.match(/^\/(?:api|\.netlify\/functions)\/([^/]+)$/);
  if (api) {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => runFunction(api[1], req, res, body).catch(err => {
      console.error(err); res.writeHead(500); res.end('Error en la función');
    }));
    return;
  }
  const file = path.join(pub, p.endsWith('/') ? p + 'index.html' : p);
  if (!file.startsWith(pub + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('No encontrado'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(buf);
  });
}).listen(port, () => console.log(`App en http://localhost:${port}`));
