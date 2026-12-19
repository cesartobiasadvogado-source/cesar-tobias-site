// Roda com: node tests/convite-de-escritorio.test.js
// Convite de uso unico (amarrado a OAB): proxy da Vercel, tela de cadastro e tela do dono.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

process.env.DASHBOARD_SECRET = 'segredo-de-teste';
const painel = require('../api/painel.js');
const raiz = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(raiz, 'painel-app.js'), 'utf8');
const cadastro = fs.readFileSync(path.join(raiz, 'cadastro-advogado.html'), 'utf8');

let falhas = 0;
const fila = [];
function t(nome, fn) { fila.push({ nome, fn }); }
function res() {
  const r = { codigo: null, corpo: null, status(c) { r.codigo = c; return r; }, json(c) { r.corpo = c; return r; } };
  return r;
}
function falsoFetch(status, corpo) {
  const chamadas = [];
  global.fetch = async (url, opc) => { chamadas.push({ url, opc: opc || {} }); return { status, json: async () => corpo }; };
  return chamadas;
}

t('criar_tenant repassa o codigo de convite para a Lambda', async () => {
  const c = falsoFetch(200, { ok: true, tenant_id: 'ap6228', signup_token: 'x' });
  const r = res();
  await painel({ method: 'POST', query: { acao: 'criar_tenant' }, headers: {}, socket: {},
    body: { nome_advogado: 'Ana', oab_numero: '6228', oab_uf: 'AP', nome_escritorio: 'E', codigo_convite: 'ABCD-1234-ABCD' } }, r);
  assert.strictEqual(JSON.parse(c[0].opc.body).codigo_convite, 'ABCD-1234-ABCD');
  assert(c[0].url.includes('action=criar_tenant'));
});

t('plataforma_convite_criar exige sessao, so aceita POST e repassa a OAB', async () => {
  falsoFetch(200, {});
  let r = res();
  await painel({ method: 'POST', query: { acao: 'plataforma_convite_criar' }, headers: {}, body: { oab_numero: '1', oab_uf: 'AP' }, socket: {} }, r);
  assert.strictEqual(r.codigo, 401);
  r = res();
  await painel({ method: 'GET', query: { acao: 'plataforma_convite_criar' }, headers: { authorization: 'Bearer tok' }, socket: {} }, r);
  assert.strictEqual(r.codigo, 405);
  const c = falsoFetch(200, { ok: true, codigo_convite: 'AAAA-BBBB-CCCC' });
  r = res();
  await painel({ method: 'POST', query: { acao: 'plataforma_convite_criar' }, headers: { authorization: 'Bearer tok' }, body: { oab_numero: '6228', oab_uf: 'AP' }, socket: {} }, r);
  assert.strictEqual(r.codigo, 200);
  assert(c[0].url.includes('action=plataforma_convite_criar'));
  assert.deepStrictEqual(JSON.parse(c[0].opc.body), { oab_numero: '6228', oab_uf: 'AP' });
});

t('cadastro: campo do codigo so aparece na criacao, e o codigo nao fica guardado no navegador', () => {
  assert(cadastro.includes('id="in-convite"'));
  assert(cadastro.includes('codigo_convite: codigoConvite'));
  assert(!/estado\.dadosPasso1 = \{[^}]*codigoConvite/.test(cadastro));
  assert(cadastro.includes('Informe o código de convite.'));
});

t('painel do dono: gerar convite, chip e lembrete de que o codigo so aparece uma vez', () => {
  assert(app.includes("/api/painel?acao=plataforma_convite_criar"));
  assert(app.includes('id="convite-gerar-btn"'));
  assert(app.includes("convidado: '<span class=\"chip neutral\">Convite enviado</span>'"));
  assert(app.includes('ele não aparece de novo'));
  assert(app.includes('ligarGerarConvite();'));
});

(async () => {
  for (const { nome, fn } of fila) {
    try { await fn(); console.log('ok   ' + nome); }
    catch (e) { falhas++; console.log('FALHOU ' + nome + '\n  ' + (e && e.stack || e)); }
  }
  if (falhas) { console.log(falhas + ' falha(s)'); process.exit(1); }
  console.log('todos passaram');
})();
