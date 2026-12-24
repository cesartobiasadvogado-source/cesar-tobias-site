// Roda com: node tests/lancar.test.js
// Tela lancar.html: o cookie da chave e seguro, so vale nesta rota e so em pedido da propria tela.
const fs = require('fs'), path = require('path'), assert = require('assert');
process.env.DASHBOARD_SECRET = 'segredo-de-teste';
const rota = require('../api/atalho.js'), painel = require('../api/painel.js');
const ler = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const CHAVE = 'vja_X19jZXNhcl9f.' + 'a'.repeat(43);
let chamadas, status = 200, falhas = 0;
global.fetch = async (url, opcoes) => { chamadas.push({ url, opcoes }); return { status, json: async () => ({ ok: status === 200, mensagem: 'm' }) }; };
async function chamar(h, req) {
  chamadas = []; const r = { cab: {} };
  const res = { setHeader: (k, v) => { r.cab[k] = v; }, status(s) { r.status = s; return this; }, json(d) { r.corpo = d; return this; } };
  await h(Object.assign({ method: 'GET', headers: {}, query: {} }, req), res); return r;
}
async function t(n, fn) { try { await fn(); console.log('ok  ' + n); } catch (e) { falhas++; console.log('FALHA ' + n + ': ' + e.message); } }
const TELA = { 'x-lancar': '1' }, COM_COOKIE = { 'x-lancar': '1', cookie: 'a=1; vj_atalho=' + CHAVE + '; b=2' };
(async () => {
  await t('autorizar confere a chave e grava cookie HttpOnly, Secure, Strict e restrito a rota', async () => {
    const r = await chamar(rota, { method: 'POST', query: { acao: 'autorizar' }, headers: { ...TELA, 'x-atalho-chave': CHAVE }, body: {} });
    assert(r.status === 200 && chamadas[0].url.endsWith('?action=atalho_total') && chamadas[0].opcoes.method === 'GET' && !chamadas[0].opcoes.body);
    const c = r.cab['Set-Cookie'];
    ['vj_atalho=' + CHAVE, 'Path=/api/atalho', 'HttpOnly', 'Secure', 'SameSite=Strict'].forEach((x) => assert(c.includes(x), x));
    assert(!JSON.stringify(r.corpo).includes('vja_'));
  });
  await t('chave recusada pelo servidor nao grava cookie', async () => {
    status = 401; const r = await chamar(rota, { method: 'POST', query: { acao: 'autorizar' }, headers: { ...TELA, 'x-atalho-chave': CHAVE } }); status = 200;
    assert(r.status === 401 && !r.cab['Set-Cookie']);
  });
  await t('autorizar nao aceita a chave que ja esta no cookie, nem pedido sem a marca da tela', async () => {
    assert.strictEqual((await chamar(rota, { method: 'POST', query: { acao: 'autorizar' }, headers: COM_COOKIE })).status, 401);
    assert.strictEqual((await chamar(rota, { method: 'POST', query: { acao: 'autorizar' }, headers: { 'x-atalho-chave': CHAVE } })).status, 404);
  });
  await t('o cookie lanca pela tela, mas nao sem a marca (pedido forjado por outro site)', async () => {
    const pedido = { method: 'POST', query: { acao: 'lancar' }, body: { valor: '1' } };
    assert.strictEqual((await chamar(rota, { ...pedido, headers: COM_COOKIE })).status, 200);
    assert.strictEqual(chamadas[0].opcoes.headers['X-Atalho-Chave'], CHAVE);
    const r = await chamar(rota, { ...pedido, headers: { cookie: COM_COOKIE.cookie } });
    assert(r.status === 401 && chamadas.length === 0);
  });
  await t('o cookie nao abre o painel', async () => {
    assert.strictEqual((await chamar(painel, { query: { acao: 'gasto_listar' }, headers: COM_COOKIE })).status, 401);
  });
  await t('baixas: so pela tela, com o cookie, e so os campos previstos', async () => {
    let r = await chamar(rota, { query: { acao: 'baixas' }, headers: COM_COOKIE });
    assert(r.status === 200 && chamadas[0].url.endsWith('?action=atalho_baixas') && !r.cab['Set-Cookie']);
    r = await chamar(rota, { method: 'POST', query: { acao: 'baixar' }, headers: COM_COOKIE, body: { pedido_id: 'p', tipo: 'pagar', id: 3, valor: '1', saldo_visto: 1, data: 'd', status: 'x', tenant_id: 'y' } });
    assert.deepStrictEqual(Object.keys(JSON.parse(chamadas[0].opcoes.body)), ['pedido_id', 'tipo', 'id', 'valor', 'saldo_visto', 'data']);
    r = await chamar(rota, { method: 'POST', query: { acao: 'desfazer' }, headers: COM_COOKIE, body: { baixa_id: 9, id: 1 } });
    assert.deepStrictEqual(JSON.parse(chamadas[0].opcoes.body), { baixa_id: 9 });
    for (const acao of ['baixas', 'baixar', 'desfazer']) {
      const pedido = { method: acao === 'baixas' ? 'GET' : 'POST', query: { acao } };
      assert.strictEqual((await chamar(rota, { ...pedido, headers: { cookie: COM_COOKIE.cookie } })).status, 404);
      assert.strictEqual((await chamar(rota, { ...pedido, headers: { 'x-atalho-chave': CHAVE } })).status, 404);
      assert.strictEqual((await chamar(rota, { ...pedido, headers: TELA })).status, 401);
    }
  });
  await t('desligar apaga o cookie', async () => {
    const r = await chamar(rota, { method: 'POST', query: { acao: 'esquecer' }, headers: TELA });
    assert(r.status === 200 && r.cab['Set-Cookie'].includes('Max-Age=0'));
    assert.strictEqual((await chamar(rota, { method: 'POST', query: { acao: 'esquecer' } })).status, 404);
  });
  await t('a pagina nao guarda a chave, nao monta HTML com dado recebido e nao carrega nada de fora', () => {
    const js = ler('lancar.js'), html = ler('lancar.html');
    assert(!/localStorage|sessionStorage|document\.cookie|innerHTML|console\./.test(js));
    assert(!/https?:\/\//.test(html) && html.includes("default-src 'none'") && html.includes('noindex'));
    ['Moradia', 'Alimentação', 'Saúde', 'Transporte', 'Lazer', 'Educação', 'Vestuário', 'Outros', 'Pix', 'Débito', 'Dinheiro', 'Cartão de crédito', 'Boleto', 'Outro'].forEach((x) => assert(js.includes("'" + x + "'"), x));
  });
  if (falhas) process.exit(1); console.log('\ntodos passaram');
})();
