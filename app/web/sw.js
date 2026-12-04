// Service worker mínimo para o Bigodds se instalar como app no telemóvel.
// Não guarda dados em cache: as apostas e os dados são sempre pedidos à rede (são privados e mudam a cada minuto).
// Exceção: as fotos partilhadas para o Bigodds (Partilhar › Bigodds) ficam um instante na cache até a página as ler.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.method === 'POST' && new URL(e.request.url).pathname === '/partilha') {
    e.respondWith((async () => {
      const fd = await e.request.formData(), c = await caches.open('partilha');
      for (const k of await c.keys()) await c.delete(k);
      const fotos = fd.getAll('fotos');
      for (let i = 0; i < fotos.length; i++) await c.put('/partilha/' + i, new Response(fotos[i], { headers: { 'Content-Type': fotos[i].type || 'image/jpeg' } }));
      return Response.redirect('/?partilha=' + fotos.length, 303);
    })());
    return;
  }
  if (e.request.mode !== 'navigate') return;  // só a página: sem rede, mostra um aviso em vez do dinossauro do Chrome
  e.respondWith(fetch(e.request).catch(() => new Response(
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<body style="background:#F2F5FA;color:#0E1930;font:16px system-ui;margin:0;padding:72px 24px">' +
    '<h2>Sem ligação</h2><p>O Bigodds precisa de internet.</p><button onclick="location.reload()" style="font:600 16px system-ui;padding:12px 18px;border:0;border-radius:12px;background:#0E1930;color:#F2F5FA">Tentar outra vez</button>',
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
});
