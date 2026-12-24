// Roda com: node tests/segredo-e-senha-fora-da-url.test.js
// Nenhum proxy do site manda o segredo da Lambda ou uma senha na URL: o segredo vai no cabecalho
// X-Dashboard-Secret e a senha vai no corpo do POST. Outros destinos nunca recebem o segredo.
const assert = require('assert');

process.env.DASHBOARD_SECRET = 'segredo-de-teste';
const lambda = require('../api/_lambda.js');
const painel = require('../api/painel.js');
const portal = require('../api/portal.js');
const oauth = require('../api/oauth-callback.js');

let falhas = 0;
const fila = [];
function t(nome, fn) { fila.push({ nome, fn }); }
function res() {
  const r = { codigo: null, corpo: null, cab: {},
    status(c) { r.codigo = c; return r; }, json(c) { r.corpo = c; return r; },
    send(c) { r.corpo = c; return r; }, setHeader(k, v) { r.cab[k] = v; } };
  return r;
}
function falsoFetch(status, corpo) {
  const chamadas = [];
  global.fetch = async (url, opc) => {
    chamadas.push({ url, opc: opc || {} });
    return { status: status || 200, json: async () => (corpo || { ok: true }), text: async () => 'ok', headers: { get: () => 'text/html' } };
  };
  return chamadas;
}
function semSegredoNaUrl(c) {
  for (const ch of c) {
    assert(!/secret=/i.test(ch.url), 'segredo na URL: ' + ch.url);
    assert(!/senha=/i.test(ch.url), 'senha na URL: ' + ch.url);
    assert.strictEqual(ch.opc.headers && ch.opc.headers['X-Dashboard-Secret'], 'segredo-de-teste', ch.url);
  }
}

t('cabecalho so vai para a Lambda', () => {
  assert.strictEqual(lambda.comSegredo('https://exemplo.com/x', {}).headers, undefined);
  assert.strictEqual(lambda.comSegredo(lambda.BASE_LAMBDA + '?a=1', {}).headers['X-Dashboard-Secret'], 'segredo-de-teste');
  const opc = { headers: { 'Content-Type': 'application/json' } };
  const nova = lambda.comSegredo(lambda.BASE_LAMBDA, opc);
  assert.strictEqual(nova.headers['Content-Type'], 'application/json');
  assert.strictEqual(opc.headers['X-Dashboard-Secret'], undefined, 'nao altera o objeto de quem chamou');
});

t('login: usuario e senha no corpo do POST', async () => {
  const c = falsoFetch(200, { ok: true, token: 'x' });
  const r = res();
  await painel({ method: 'POST', query: { acao: 'login' }, headers: {}, body: { usuario: 'ana', senha: 'S3nha&=' }, socket: { remoteAddress: '1.2.3.4' } }, r);
  assert.strictEqual(r.codigo, 200);
  assert.strictEqual(c.length, 1);
  semSegredoNaUrl(c);
  assert(c[0].url.includes('action=painel_login'));
  assert.strictEqual(c[0].opc.method, 'POST');
  assert.deepStrictEqual(JSON.parse(c[0].opc.body), { usuario: 'ana', senha: 'S3nha&=', ip: '1.2.3.4', codigo: '', manter: false, aparelho: '' });
});

t('criar usuario: senha no corpo do POST', async () => {
  const c = falsoFetch(200, { ok: true });
  const r = res();
  await painel({ method: 'POST', query: { acao: 'usuarios_criar' }, headers: { authorization: 'Bearer tok' },
    body: { nome: 'Bia', login: 'bia', senha: 'segredo1', admin: true, permissoes: 'financeiro' }, socket: {} }, r);
  assert.strictEqual(c.length, 1);
  semSegredoNaUrl(c);
  assert.strictEqual(c[0].opc.method, 'POST');
  const corpo = JSON.parse(c[0].opc.body);
  assert.strictEqual(corpo.senha, 'segredo1');
  assert.strictEqual(corpo.op, 'criar');
  assert.strictEqual(corpo.admin, 'true');
});

t('listar usuarios e dados do painel: segredo so no cabecalho', async () => {
  const c = falsoFetch(200, {});
  await painel({ method: 'GET', query: { acao: 'usuarios_listar' }, headers: { authorization: 'Bearer tok' }, socket: {} }, res());
  await painel({ method: 'GET', query: { acao: 'dados' }, headers: { authorization: 'Bearer tok' }, socket: {} }, res());
  assert(c.length >= 2);
  semSegredoNaUrl(c);
});

t('portal e callback do Google: segredo so no cabecalho', async () => {
  const c = falsoFetch(200, {});
  await portal({ method: 'POST', query: { acao: 'solicitar_codigo' }, headers: {}, body: { telefone: '96999999999' } }, res());
  await oauth({ method: 'GET', query: { code: 'abc', state: 'x:y' }, headers: {} }, res());
  assert.strictEqual(c.length, 2);
  semSegredoNaUrl(c);
});

(async () => {
  for (const { nome, fn } of fila) {
    try { await fn(); console.log('ok   ' + nome); }
    catch (e) { falhas++; console.log('FALHOU ' + nome + '\n  ' + (e && e.stack || e)); }
  }
  if (falhas) { console.log(falhas + ' falha(s)'); process.exit(1); }
  console.log('todos passaram');
})();
