// App completa no PC, sem Cloudflare (nada fica guardado): python3 cripto/sync.py --ficheiro && node cripto/ensaio.mjs
// Abre http://localhost:8913 e entra com a palavra-passe  segredo-de-teste
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { handle, robo } from './core.js';
import { falsa } from './falsa-cloudflare.mjs';

const aqui = new URL('.', import.meta.url), env = falsa(JSON.parse(await readFile(new URL('ensaio.json', aqui))));
const livro = await (await fetch('https://data-api.binance.vision/api/v3/ticker/bookTicker')).json();
console.log('robô:', (await robo(env, Object.fromEntries(livro.map(x => [x.symbol, { bid: Number(x.bidPrice), ask: Number(x.askPrice) }])))).join(', ') || 'nada a fazer');
const TIPOS = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', png: 'image/png', webmanifest: 'application/manifest+json' };
const csp = /Content-Security-Policy: (.*)/.exec(await readFile(new URL('web/_headers', aqui), 'utf8'))[1];
createServer(async (q, r) => {
  const url = new URL(q.url, 'http://localhost:8913');
  if (url.pathname.startsWith('/api/')) {
    const corpo = []; for await (const c of q) corpo.push(c);
    const x = await handle(new Request(url, { method: q.method, headers: q.headers, body: q.method === 'POST' ? Buffer.concat(corpo) : undefined }), env);
    r.writeHead(x.status, Object.fromEntries(x.headers)); return r.end(Buffer.from(await x.arrayBuffer()));
  }
  const f = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  if (!/^[\w-]+\.\w+$/.test(f)) { r.writeHead(404); return r.end(); }
  try { const b = await readFile(new URL('web/' + f, aqui)); r.writeHead(200, { 'Content-Type': TIPOS[f.split('.').pop()] || 'text/plain', 'Content-Security-Policy': csp }); r.end(b); }
  catch { r.writeHead(404); r.end(); }
}).listen(8913, '127.0.0.1', () => console.log('http://localhost:8913'));
