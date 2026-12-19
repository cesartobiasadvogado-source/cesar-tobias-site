// Roda com: node tests/dois-fatores-e-aprovacao.test.js
// Segundo fator (codigo do celular) e aprovacao manual de escritorio novo: proxy da Vercel e telas.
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

t('login repassa o codigo do aplicativo e devolve o pedido de codigo como veio da Lambda', async () => {
  const c = falsoFetch(401, { erro: 'codigo_2fa_necessario', precisa_codigo: true });
  const r = res();
  await painel({ method: 'POST', query: { acao: 'login' }, headers: {}, body: { usuario: 'ana', senha: 's', codigo: '123456' }, socket: {} }, r);
  assert.strictEqual(JSON.parse(c[0].opc.body).codigo, '123456');
  assert.strictEqual(r.codigo, 401);
  assert.strictEqual(r.corpo.precisa_codigo, true);
});

t('login de escritorio repassa o codigo', async () => {
  const c = falsoFetch(200, { ok: true, token: 'x:y' });
  await painel({ method: 'POST', query: { acao: 'login_tenant' }, headers: {}, body: { tenant_id: 'ap1', usuario: 'a', senha: 's', codigo: '654321' }, socket: {} }, res());
  assert.strictEqual(JSON.parse(c[0].opc.body).codigo, '654321');
});

t('seguranca_2fa: so POST, com o token da sessao e so op e codigo no corpo', async () => {
  const c = falsoFetch(200, { ativo: false });
  const r = res();
  await painel({ method: 'POST', query: { acao: 'seguranca_2fa' }, headers: { authorization: 'Bearer tok' }, body: { op: 'confirmar', codigo: '111111', lixo: 'x' }, socket: {} }, r);
  assert(c[0].url.includes('action=painel_2fa&token=tok'));
  assert(!c[0].url.includes('secret'));
  assert.deepStrictEqual(JSON.parse(c[0].opc.body), { op: 'confirmar', codigo: '111111' });
  const c2 = falsoFetch(200, {});
  const r2 = res();
  await painel({ method: 'GET', query: { acao: 'seguranca_2fa' }, headers: { authorization: 'Bearer tok' }, socket: {} }, r2);
  assert.strictEqual(r2.codigo, 405);
  assert.strictEqual(c2.length, 0);
});

t('admin desliga o 2FA de outro usuario por POST', async () => {
  const c = falsoFetch(200, { ok: true });
  await painel({ method: 'POST', query: { acao: 'usuarios_resetar_2fa' }, headers: { authorization: 'Bearer tok' }, body: { login: 'bia' }, socket: {} }, res());
  assert(c[0].url.includes('action=painel_admin&op=resetar_2fa&token=tok') && c[0].url.includes('&login=bia'));
  const r = res();
  falsoFetch(200, {});
  await painel({ method: 'GET', query: { acao: 'usuarios_resetar_2fa' }, headers: { authorization: 'Bearer tok' }, socket: {} }, r);
  assert.strictEqual(r.codigo, 405);
});

t('tela de login: pede o codigo e mostra as mensagens de aprovacao e suspensao', () => {
  assert(app.includes("function campoCodigo2fa()"));
  assert(app.includes("corpoLogin.codigo = campoCodigo ? campoCodigo.value.trim() : '';"));
  assert(app.includes("resultado.corpo.precisa_codigo"));
  assert(app.includes("'aguardando_aprovacao'") && app.includes("'escritorio_suspenso'"));
  assert(app.includes("input.autocomplete = 'one-time-code';"));
});

t('configuracoes: aba Seguranca com ativar, confirmar e desligar', () => {
  assert(app.includes('data-aba-config="seguranca"') && app.includes('id="config-painel-seguranca"'));
  ["chamar2fa('iniciar')", "chamar2fa('confirmar'", "chamar2fa('desativar'", "chamar2fa('status')"].forEach((x) => assert(app.includes(x), x));
  assert(app.includes("location.hash === '#seguranca'"));
});

t('escritorios: aguardando aprovacao tem chip e botao Aprovar com lembrete do CNA', () => {
  assert(app.includes("aguardando_aprovacao: '<span class=\"chip warn\">Aguardando aprovação</span>'"));
  assert(app.includes('data-status-alvo="ativo">Aprovar</button>'));
  assert(app.includes('Cadastro Nacional dos Advogados (CNA)'));
});

t('cadastro: aguardando aprovacao conta como cadastro concluido e avisa a pessoa', () => {
  assert(cadastro.includes("rLogin.dados.erro === 'aguardando_aprovacao'"));
  assert(cadastro.includes('Vamos conferir seus dados na OAB e liberar o acesso.'));
});

(async () => {
  for (const { nome, fn } of fila) {
    try { await fn(); console.log('ok   ' + nome); }
    catch (e) { falhas++; console.log('FALHOU ' + nome + '\n  ' + (e && e.stack || e)); }
  }
  if (falhas) { console.log(falhas + ' falha(s)'); process.exit(1); }
  console.log('todos passaram');
})();
