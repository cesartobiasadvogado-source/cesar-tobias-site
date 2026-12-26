// Recebe as notificacoes do Vero no celular. De proposito NAO intercepta paginas nem guarda nada: sem 'fetch' e sem cache,
// nenhum dado de cliente fica no aparelho e o painel continua sempre na versao publicada.
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });

self.addEventListener('push', function (e) {
  var aviso = {};
  try { aviso = e.data.json(); } catch (erro) { /* sempre mostra algo: o iPhone cancela quem recebe e nao mostra */ }
  e.waitUntil(tocar(aviso).then(function (toca) {
    var opcoes = { body: aviso.texto || 'Há novidades no Vero.', icon: '/icone-app-192.png', lang: 'pt-BR',
      tag: aviso.tag || 'vero', renotify: toca, data: { url: aviso.url, em: Date.now() } };
    if (!toca) opcoes.silent = true;
    return self.registration.showNotification(aviso.titulo || 'Vero Jurídico', opcoes);
  }));
});

// So mensagem de conversa pode chegar sem som: com a pagina Conversas na tela, ou outra da mesma conversa ha menos de 1 minuto.
function tocar(aviso) {
  if (!/^conversa-/.test(aviso.tag || '')) return Promise.resolve(true);
  return Promise.all([self.clients.matchAll({ type: 'window', includeUncontrolled: true }), self.registration.getNotifications({ tag: aviso.tag })]).then(function (r) {
    return !r[0].some(function (j) { return j.visibilityState === 'visible' && new URL(j.url).pathname === '/painel-conversas.html'; }) &&
      !r[1].some(function (n) { return Date.now() - ((n.data || {}).em || 0) < 60000; });
  }).catch(function () { return true; });
}

self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var destino = String((e.notification.data || {}).url || '');
  if (!/^\/painel[a-z0-9-]*\.html(#conversa-\d+)?$/.test(destino)) destino = '/painel-inicio.html';
  var pagina = destino.split('#')[0], conversa = destino.slice(pagina.length);
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (janelas) {
    // ja aberto nessa tela: so traz para a frente. Nunca troca a pagina de uma janela aberta (poderia perder algo digitado).
    var aberta = janelas.find(function (j) { return new URL(j.url).pathname === pagina; });
    if (aberta && conversa) aberta.postMessage({ conversa: conversa });
    return aberta ? aberta.focus() : self.clients.openWindow(destino);
  }));
});
