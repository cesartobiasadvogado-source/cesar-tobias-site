// Recebe as notificacoes do Vero no celular. De proposito NAO intercepta paginas nem guarda nada: sem 'fetch' e sem cache,
// nenhum dado de cliente fica no aparelho e o painel continua sempre na versao publicada.
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });

self.addEventListener('push', function (e) {
  var aviso = {};
  try { aviso = e.data.json(); } catch (erro) { /* sempre mostra algo: o iPhone cancela quem recebe e nao mostra */ }
  e.waitUntil(self.registration.showNotification(aviso.titulo || 'Vero Jurídico', {
    body: aviso.texto || 'Há novidades no Vero.', icon: '/icone-app-192.png', lang: 'pt-BR',
    tag: aviso.tag || 'vero', renotify: true, data: { url: aviso.url }
  }));
});

self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var destino = String((e.notification.data || {}).url || '');
  if (!/^\/painel[a-z0-9-]*\.html$/.test(destino)) destino = '/painel-inicio.html';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (janelas) {
    // ja aberto nessa tela: so traz para a frente. Nunca troca a pagina de uma janela aberta (poderia perder algo digitado).
    var aberta = janelas.find(function (j) { return new URL(j.url).pathname === destino; });
    return aberta ? aberta.focus() : self.clients.openWindow(destino);
  }));
});
