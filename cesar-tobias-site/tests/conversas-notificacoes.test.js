// Roda com: node tests/conversas-notificacoes.test.js
// Notificacao de mensagem nova: o que o aparelho mostra, quando toca, para onde o toque leva e quando ela some.
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const ler = n => fs.readFileSync(path.join(__dirname, '..', n), 'utf8').replace(/\r\n/g, '\n');
let falhas = 0;
async function t(nome, fn) { try { await fn(); console.log('ok  ' + nome); } catch (e) { falhas++; console.log('FALHA ' + nome + ': ' + e.message); } }

function aparelho(janelas, naTela) {
  const a = { ouvintes: {}, mostradas: [], abertas: [], naTela: naTela || [] };
  const self = { addEventListener: (n, fn) => { a.ouvintes[n] = fn; }, skipWaiting() {},
    registration: { showNotification: (titulo, o) => { a.mostradas.push(Object.assign({ titulo }, o)); return Promise.resolve(); }, getNotifications: f => Promise.resolve(a.naTela.filter(n => n.tag === f.tag)) },
    clients: { claim() {}, matchAll: () => Promise.resolve(janelas || []), openWindow: u => { a.abertas.push(u); return Promise.resolve(); } } };
  vm.runInNewContext(ler('painel-sw.js'), { self, URL, Date, Promise, String });
  a.rodar = async (nome, ev) => { let p; a.ouvintes[nome](Object.assign({ waitUntil: x => { p = x; } }, ev)); await p; };
  a.push = aviso => a.rodar('push', { data: { json: () => aviso } });
  a.tocar = url => a.rodar('notificationclick', { notification: { close() {}, data: { url } } });
  return a;
}
const janela = (caminho, visivel) => ({ url: 'https://site.br' + caminho, visibilityState: visivel ? 'visible' : 'hidden', recebeu: [], focada: 0,
  postMessage(m) { this.recebeu.push(m); }, focus() { this.focada++; return Promise.resolve(); } });
const AVISO = { titulo: 'Nova mensagem de Beto', texto: 'Toque para ver no Vero.', url: '/painel-conversas.html#conversa-7', tag: 'conversa-7' };

(async () => {
  await t('aparelho parado: mostra e toca', async () => {
    const a = aparelho([janela('/painel-prazos.html', true), janela('/painel-conversas.html', false)]);
    await a.push(AVISO);
    assert.strictEqual(a.mostradas.length, 1);
    assert(a.mostradas[0].renotify && !a.mostradas[0].silent && a.mostradas[0].titulo === AVISO.titulo && a.mostradas[0].body === AVISO.texto);
  });
  await t('Conversas na tela, ou outra mensagem da mesma conversa ha menos de 1 minuto: mostra sem tocar', async () => {
    const a = aparelho([janela('/painel-conversas.html', true)]);
    await a.push(AVISO);
    const b = aparelho([], [{ tag: 'conversa-7', data: { em: Date.now() - 5000 } }]);
    await b.push(AVISO);
    const c = aparelho([], [{ tag: 'conversa-7', data: { em: Date.now() - 90000 } }, { tag: 'conversa-8', data: { em: Date.now() } }]);
    await c.push(AVISO);
    assert.deepStrictEqual([a, b, c].map(x => [x.mostradas.length, !!x.mostradas[0].silent]), [[1, true], [1, true], [1, false]]);
  });
  await t('os outros avisos continuam tocando sempre', async () => {
    const a = aparelho([janela('/painel-conversas.html', true)], [{ tag: 'prazo-aberto', data: { em: Date.now() } }]);
    await a.push({ titulo: 'Prazo', texto: 'x', url: '/painel-prazos.html', tag: 'prazo-aberto' });
    assert(a.mostradas[0].renotify && !a.mostradas[0].silent);
  });
  await t('toque: abre a conversa; com a pagina aberta, so avisa qual conversa e traz para a frente', async () => {
    const a = aparelho([janela('/painel-prazos.html', true)]);
    await a.tocar(AVISO.url);
    assert.deepStrictEqual(a.abertas, ['/painel-conversas.html#conversa-7']);
    const j = janela('/painel-conversas.html', false), b = aparelho([j]);
    await b.tocar(AVISO.url);
    assert(b.abertas.length === 0 && j.focada === 1 && j.recebeu.length === 1 && j.recebeu[0].conversa === '#conversa-7');
  });
  await t('toque: endereco estranho vai para o inicio', async () => {
    for (const u of ['https://evil.com/', '/painel-conversas.html#x', '/painel-conversas.html#conversa-7<b>', '//evil.com', '/api/painel']) {
      const a = aparelho(); await a.tocar(u); assert.deepStrictEqual(a.abertas, ['/painel-inicio.html'], u);
    }
  });
  await t('tela: aviso pedido so com o numero da mensagem, depois do envio; proxy aceita a operacao e as opcoes', () => {
    const c = ler('conversas.js'), p = ler('api/painel.js'), app = ler('painel-app.js');
    assert(/body: JSON\.stringify\(\{ op: 'avisar', mensagem_id: mensagemId \}\)/.test(c) && /keepalive: true/.test(c));
    assert.strictEqual(c.split('avisarEquipe(').length, 4, 'so mensagem nova avisa: enviar e encaminhar');
    assert(/OPERACOES_CHAT = \[[^\]]*'avisar'/.test(p) && /'conversas', 'conversas_texto'\]/.test(p));
    assert(/\['conversas', /.test(app) && /\['conversas_texto', /.test(app));
  });
  await t('ler a conversa tira so a notificacao dela; sair tira todas as de conversa', async () => {
    const c = ler('conversas.js'), i = c.indexOf('  function limparNotificacoes('), corpo = c.slice(i, c.indexOf('\n  }\n', i) + 4);
    const fechadas = [], n = tag => ({ tag, close() { fechadas.push(tag); } });
    const limpar = new Function('navigator', corpo + 'return limparNotificacoes;')({ serviceWorker: { getRegistration: () => Promise.resolve({ getNotifications: () => Promise.resolve([n('conversa-7'), n('conversa-71'), n('resumo')]) }) } });
    limpar(7); await new Promise(r => setTimeout(r, 5));
    assert.deepStrictEqual(fechadas.splice(0), ['conversa-7']);
    limpar(); await new Promise(r => setTimeout(r, 5));
    assert.deepStrictEqual(fechadas, ['conversa-7', 'conversa-71']);
  });
  if (falhas) { console.log('\n' + falhas + ' falha(s)'); process.exit(1); }
  console.log('\ntodos passaram');
})();
