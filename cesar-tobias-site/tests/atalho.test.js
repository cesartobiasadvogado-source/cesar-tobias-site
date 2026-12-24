// Roda com: node tests/atalho.test.js
// Atalho do iPhone: a rota so aceita tres acoes, com a chave no cabecalho; a tela da chave nao guarda a chave.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
process.env.DASHBOARD_SECRET = 'segredo-de-teste';
const rota = require('../api/atalho.js');
const painel = require('../api/painel.js');
const CHAVE = 'vja_X19jZXNhcl9f.' + 'a'.repeat(43);
const fonte = fs.readFileSync(path.join(__dirname, '..', 'painel-app.js'), 'utf8').replace(/\r\n/g, '\n');

let chamadas, falhas = 0;
global.fetch = async (url, opcoes) => { chamadas.push({ url, opcoes }); return { status: 200, json: async () => ({ ok: true, mensagem: 'ok' }) }; };
async function chamar(handler, req) {
  chamadas = [];
  const r = { cab: {} };
  const res = { setHeader: (k, v) => { r.cab[k] = v; }, status(s) { r.status = s; return this; }, json(d) { r.corpo = d; return this; } };
  await handler(Object.assign({ method: 'GET', headers: {}, query: {} }, req), res);
  return r;
}
async function t(nome, fn) { try { await fn(); console.log('ok  ' + nome); } catch (e) { falhas++; console.log('FALHA ' + nome + ': ' + e.message); } }

(async () => {
  await t('lancar: repassa a chave no cabecalho, nunca na URL, e so os campos conhecidos', async () => {
    const r = await chamar(rota, { method: 'POST', query: { acao: 'lancar' }, headers: { 'x-atalho-chave': CHAVE },
      body: { pedido_id: 'p1234567', valor: '45,90', descricao: 'Almoço', natureza: 'escritorio', usuario: 'ana', cartao: { $: 1 } } });
    assert.strictEqual(r.status, 200);
    const c = chamadas[0];
    assert(c.url.endsWith('?action=atalho_lancar') && !c.url.includes('vja_'));
    assert.strictEqual(c.opcoes.headers['X-Atalho-Chave'], CHAVE);
    assert.strictEqual(c.opcoes.headers['X-Dashboard-Secret'], 'segredo-de-teste');
    assert.deepStrictEqual(JSON.parse(c.opcoes.body), { pedido_id: 'p1234567', valor: '45,90', descricao: 'Almoço' });
    assert.strictEqual(r.cab['Cache-Control'], 'no-store');
  });
  await t('chave ausente, incompleta ou na URL e recusada sem chamar o servidor', async () => {
    for (const req of [{ query: { acao: 'total' } }, { query: { acao: 'total' }, headers: { 'x-atalho-chave': 'vja_curta' } },
      { query: { acao: 'total' }, headers: { authorization: 'Bearer ' + CHAVE } },
      { query: { acao: 'total', chave: CHAVE } }, { query: { acao: 'total', token: 'x' }, headers: { 'x-atalho-chave': CHAVE } }]) {
      const r = await chamar(rota, req);
      assert([400, 401].includes(r.status) && r.corpo.ok === false && r.corpo.mensagem && chamadas.length === 0, JSON.stringify(req));
    }
  });
  await t('a recusa diz o que chegou, sem repetir a chave, e espacos colados sao ignorados', async () => {
    const pedir = (k) => chamar(rota, { query: { acao: 'total' }, headers: k === null ? {} : { 'x-atalho-chave': k } });
    assert((await pedir(null)).corpo.mensagem.includes('não chegou'));
    assert((await pedir('Chave')).corpo.mensagem.includes('outro texto, com 5'));
    const r = await pedir(CHAVE + 'bb');
    assert(r.status === 401 && r.corpo.mensagem.includes('vieram 45') && !r.corpo.mensagem.includes('aaa') && chamadas.length === 0);
    assert.strictEqual((await pedir(CHAVE.slice(0, 20) + '\n ' + CHAVE.slice(20) + '\u00ad')).status, 200);
    assert.strictEqual(chamadas[0].opcoes.headers['X-Atalho-Chave'], CHAVE);
  });
  await t('nenhuma outra acao passa por esta rota', async () => {
    for (const acao of ['gasto_listar', 'gasto_excluir', 'processo_manual_listar', 'atalho_chave_criar', 'dados', '', 'constructor', '__proto__']) {
      const r = await chamar(rota, { method: 'POST', query: { acao }, headers: { 'x-atalho-chave': CHAVE }, body: {} });
      assert(r.status === 404 && chamadas.length === 0, acao);
    }
  });
  await t('metodo errado e recusado', async () => {
    assert.strictEqual((await chamar(rota, { method: 'GET', query: { acao: 'lancar' }, headers: { 'x-atalho-chave': CHAVE } })).status, 405);
    assert.strictEqual((await chamar(rota, { method: 'POST', query: { acao: 'cartoes' }, headers: { 'x-atalho-chave': CHAVE } })).status, 405);
  });
  await t('servidor fora do ar devolve mensagem legivel', async () => {
    const f = global.fetch; global.fetch = async () => { throw new Error('x'); };
    const r = await chamar(rota, { query: { acao: 'total' }, headers: { 'x-atalho-chave': CHAVE } });
    global.fetch = f;
    assert(r.status === 502 && r.corpo.mensagem.includes('Confira no painel'));
  });
  await t('a rota do painel nao aceita a chave do Atalho no lugar da sessao', async () => {
    const r = await chamar(painel, { query: { acao: 'gasto_listar' }, headers: { 'x-atalho-chave': CHAVE } });
    assert(r.status === 401 && chamadas.length === 0);
  });
  await t('gestao da chave passa pelo painel com sessao', async () => {
    for (const [acao, method] of [['atalho_chave_listar', 'GET'], ['atalho_chave_criar', 'POST'], ['atalho_chave_revogar', 'POST']]) {
      assert.strictEqual((await chamar(painel, { method, query: { acao } })).status, 401);
      assert.strictEqual((await chamar(painel, { method, query: { acao }, headers: { authorization: 'Bearer sessao' }, body: { id: 1 } })).status, 200);
      assert(chamadas[0].url.includes('action=' + acao));
    }
  });
  await t('a tela mostra a chave uma vez e nao a guarda no navegador', () => {
    const bloco = fonte.slice(fonte.indexOf('// ATALHO-IPHONE:inicio'), fonte.indexOf('// ATALHO-IPHONE:fim'));
    assert(bloco.length > 500 && !/(sessionStorage|localStorage)\./.test(bloco) && !bloco.includes('console.'));
    assert(bloco.includes("getElementById('atalho-nova').innerHTML = '';") && bloco.includes('esc(d.chave)') && bloco.includes('esc(c.nome)'));
    assert(fonte.includes("(pessoal ? '<button type=\"button\" class=\"btn-conexao-secundario\" id=\"gastos-btn-atalho\">"));
  });
  if (falhas) { console.log('\n' + falhas + ' falha(s)'); process.exit(1); }
  console.log('\ntodos passaram');
})();
