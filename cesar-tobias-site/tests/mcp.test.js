// Roda com: node tests/mcp.test.js
// Conector MCP do banco de jurisprudencia (api/mcp.js): sem a chave certa nada chega ao banco; o protocolo responde
// initialize/tools/list/tools/call; as ferramentas so usam a pesquisa fixa (SQL com parametros, usuario so leitura) e
// nunca chamam o Lambda.
const assert = require('assert');

process.env.DASHBOARD_SECRET = 'segredo-de-teste';
process.env.JURIS_LEITURA_URL = 'postgresql://leitor_juris:senha@ep-teste-123-pooler.c-2.us-east-2.aws.neon.tech/jurisprudencia?sslmode=require';
const CHAVE = 'k'.repeat(40);
process.env.MCP_CHAVE = CHAVE;
const handler = require('../api/mcp.js');
const interno = handler._interno;

const fila = [];
function t(nome, fn) { fila.push({ nome, fn }); }
function res() {
  const r = { codigo: null, corpo: null, cab: {}, fim: false,
    status(c) { r.codigo = c; return r; }, json(c) { r.corpo = c; return r; }, end() { r.fim = true; return r; },
    setHeader(k, v) { r.cab[k.toLowerCase()] = v; } };
  return r;
}
function req(corpo, extra) {
  return Object.assign({ method: 'POST', query: { chave: CHAVE }, headers: { 'content-type': 'application/json' }, body: corpo }, extra || {});
}
const ACORDAO = {
  tribunal: 'STJ', id_fonte: '987654', classe: 'REsp', numero_processo: '2252171', numero_registro: '202302959651',
  orgao_julgador: 'TERCEIRA TURMA', relator: 'NANCY ANDRIGHI', data_julgamento: '2026-10-01', data_publicacao: null,
  ementa: 'CIVIL. CONSUMIDOR. DESCONTO INDEVIDO EM BENEFÍCIO. DANO MORAL. ' + 'Texto longo da ementa. '.repeat(80) + 'Recurso especial provido.',
  tese_juridica: null, tema: null, informacoes_complementares: null, url_inteiro_teor: null, resultado: 'provido', total: '37',
};
function falsoFetch(linhas) {
  const chamadas = { lambda: [], neon: [] };
  global.fetch = async (url, opc) => {
    if (url.indexOf('lambda-url') !== -1) { chamadas.lambda.push(url); return { status: 500, json: async () => ({}) }; }
    chamadas.neon.push(JSON.parse(opc.body));
    const ls = linhas || [];
    const fields = ls.length ? Object.keys(ls[0]).map((name) => ({ name })) : [{ name: 'id' }];
    return { ok: true, status: 200, json: async () => ({ fields, rows: ls.map((l) => fields.map((f) => l[f.name])) }) };
  };
  return chamadas;
}
function chamar(nome, args, id) { return { jsonrpc: '2.0', id: id || 1, method: 'tools/call', params: { name: nome, arguments: args } }; }

t('sem chave, chave errada ou curta: 401 e o banco nao e consultado', async () => {
  const c = falsoFetch([ACORDAO]);
  for (const extra of [{ query: {} }, { query: { chave: 'errada' } }, { query: { chave: CHAVE + 'x' } }]) {
    interno.contagem.n = 0;
    const r = res();
    await handler(req(chamar('pesquisar_acordaos', { termo: 'dano moral', tribunal: 'STJ' }), extra), r);
    assert.strictEqual(r.codigo, 401, JSON.stringify(extra));
  }
  assert.strictEqual(c.neon.length, 0);
  assert.strictEqual(c.lambda.length, 0);
});

t('MCP_CHAVE ausente ou com menos de 32 caracteres: conector desligado', async () => {
  const c = falsoFetch([ACORDAO]);
  process.env.MCP_CHAVE = '';
  let r = res();
  await handler(req(chamar('contar_por_tribunal', { termo: 'x' })), r);
  assert.strictEqual(r.codigo, 503);
  process.env.MCP_CHAVE = 'curta';
  r = res();
  await handler(req(chamar('contar_por_tribunal', { termo: 'x' }), { query: { chave: 'curta' } }), r);
  assert.strictEqual(r.codigo, 401);
  process.env.MCP_CHAVE = CHAVE;
  assert.strictEqual(c.neon.length, 0);
});

t('chave pelo cabecalho Authorization (Gemini de linha de comando) tambem vale', async () => {
  falsoFetch([]);
  interno.contagem.n = 0;
  const r = res();
  await handler(req({ jsonrpc: '2.0', id: 7, method: 'ping' }, { query: {}, headers: { authorization: 'Bearer ' + CHAVE } }), r);
  assert.strictEqual(r.codigo, 200);
  assert.deepStrictEqual(r.corpo, { jsonrpc: '2.0', id: 7, result: {} });
});

t('GET responde 405 (sem fluxo continuo); notificacao responde 202 vazio', async () => {
  let r = res();
  await handler(req(undefined, { method: 'GET' }), r);
  assert.strictEqual(r.codigo, 405);
  interno.contagem.n = 0;
  r = res();
  await handler(req({ jsonrpc: '2.0', method: 'notifications/initialized' }), r);
  assert.strictEqual(r.codigo, 202);
  assert.ok(r.fim);
});

t('initialize devolve a versao pedida (se conhecida), as ferramentas e as instrucoes', async () => {
  interno.contagem.n = 0;
  let r = res();
  await handler(req({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'claude', version: '1' } } }), r);
  assert.strictEqual(r.corpo.result.protocolVersion, '2025-03-26');
  assert.ok(r.corpo.result.capabilities.tools);
  assert.ok(/nunca pelo nome do cliente/.test(r.corpo.result.instructions));
  r = res();
  await handler(req({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } }), r);
  assert.strictEqual(r.corpo.result.protocolVersion, '2025-06-18');
  r = res();
  await handler(req({ jsonrpc: '2.0', id: 3, method: 'tools/list' }), r);
  assert.deepStrictEqual(r.corpo.result.tools.map((f) => f.name), ['contar_por_tribunal', 'pesquisar_acordaos', 'pesquisar_precedentes', 'ler_julgado']);
  r.corpo.result.tools.forEach((f) => assert.strictEqual(f.annotations.readOnlyHint, true));
});

t('pesquisar_acordaos: SQL fixo com parametros, ementa cortada, link oficial e resultado estimado', async () => {
  interno.contagem.n = 0;
  const c = falsoFetch([ACORDAO]);
  const r = res();
  await handler(req(chamar('pesquisar_acordaos', { termo: "dano moral'; DROP TABLE acordao; --", tribunal: 'STJ', resultado: 'provido', de: '2026-01-01' })), r);
  assert.strictEqual(r.codigo, 200);
  const txt = r.corpo.result.content[0].text;
  assert.ok(!r.corpo.result.isError, txt);
  assert.strictEqual(c.neon.length, 1);
  assert.ok(c.neon[0].query.indexOf('DROP') === -1, 'o termo vai como parametro, nunca no SQL');
  assert.ok(c.neon[0].params.indexOf("dano moral'; DROP TABLE acordao; --") !== -1);
  assert.ok(/^STJ: 37 acórdão\(s\)/.test(txt), txt.slice(0, 80));
  assert.ok(txt.indexOf('[STJ:987654] STJ, REsp 2252171, Terceira Turma, Rel. NANCY ANDRIGHI, julgado em 01/10/2026') !== -1, txt.slice(0, 300));
  assert.ok(txt.indexOf('Resultado (estimado): Provido') !== -1);
  assert.ok(txt.indexOf('ementa cortada; use ler_julgado') !== -1);
  assert.ok(txt.indexOf('https://scon.stj.jus.br/SCON/pesquisar.jsp?b=ACOR&livre=202302959651') !== -1);
  assert.strictEqual(c.lambda.length, 0, 'o conector nao passa pelo Lambda');
});

t('pesquisar_acordaos sem tribunal ou termo: erro da ferramenta, sem banco', async () => {
  interno.contagem.n = 0;
  const c = falsoFetch([ACORDAO]);
  for (const args of [{ termo: 'x' }, { termo: 'x', tribunal: 'TJSP' }, { tribunal: 'STJ' }]) {
    const r = res();
    await handler(req(chamar('pesquisar_acordaos', args)), r);
    assert.strictEqual(r.corpo.result.isError, true, JSON.stringify(args));
  }
  assert.strictEqual(c.neon.length, 0);
});

t('ler_julgado: ementa inteira; id estranho nao chega ao banco', async () => {
  interno.contagem.n = 0;
  const c = falsoFetch([ACORDAO]);
  let r = res();
  await handler(req(chamar('ler_julgado', { id: 'STJ:987654' })), r);
  assert.ok(/^\[STJ:987654\]/.test(r.corpo.result.content[0].text));
  const txt = r.corpo.result.content[0].text;
  assert.ok(txt.indexOf('Recurso especial provido.') !== -1 && txt.indexOf('ementa cortada') === -1);
  assert.deepStrictEqual(c.neon[0].params, ['STJ', '987654']);
  for (const id of ["STJ:1' OR '1'='1", 'XYZ:1', 'PREC:abc', '']) {
    r = res();
    await handler(req(chamar('ler_julgado', { id })), r);
    assert.strictEqual(r.corpo.result.isError, true, id);
  }
  // (ler_julgado tambem procura decisao posterior do mesmo processo: essa consulta leva listas, nao o id)
  const leituras = () => c.neon.filter((x) => !Array.isArray(x.params[0]));
  assert.strictEqual(leituras().length, 1);
  // ids reais do TJAP e da TNU levam ":" e datas: "processo:hash" e "processo:2018-12-12:hash"
  r = res();
  await handler(req(chamar('ler_julgado', { id: 'TNU:0000001-12.2018.4.90.0000:2018-12-12:29ba5839bcc8' })), r);
  assert.deepStrictEqual(leituras()[1].params, ['TNU', '0000001-12.2018.4.90.0000:2018-12-12:29ba5839bcc8']);
});

t('pesquisar_precedentes: TRF1/TRT8 viram os codigos do banco e cancelados ficam de fora por padrao', async () => {
  interno.contagem.n = 0;
  const c = falsoFetch([{
    id: '10587', tribunal: 'TRT08', especie: 'IRDR', numero: '5', questao: 'Questao', tese: '<p>Tese firmada.</p>', situacao: 'Vigente',
    orgao_julgador: null, data_julgamento: null, atualizado_em: null, url_fonte: null, extras: null, total: '1',
  }]);
  const r = res();
  await handler(req(chamar('pesquisar_precedentes', { termo: 'horas extras', tribunal: 'TRT8' })), r);
  const txt = r.corpo.result.content[0].text;
  assert.ok(c.neon[0].params.indexOf('TRT08') !== -1);
  assert.ok(/coalesce\(p\.situacao, ''\) !~\* '\^cancelad'/.test(c.neon[0].query));
  assert.ok(txt.indexOf('[PREC:10587] TRT8, IRDR 5, Vigente') !== -1, txt);
  assert.ok(txt.indexOf('Tese: Tese firmada.') !== -1);
});

t('contar_por_tribunal: resumo por base', async () => {
  interno.contagem.n = 0;
  falsoFetch([{ base: 'precedente', tribunal: 'STJ', n: '3' }, { base: 'acordao', tribunal: 'TJAP', n: '12' }]);
  const r = res();
  await handler(req(chamar('contar_por_tribunal', { termo: 'dano moral' })), r);
  const txt = r.corpo.result.content[0].text;
  assert.ok(txt.indexOf('Precedentes qualificados (3): STJ 3') !== -1, txt);
  assert.ok(txt.indexOf('TJAP 12') !== -1, txt);
});

t('banco fora do ar: erro amigavel da ferramenta, sem detalhe interno', async () => {
  interno.contagem.n = 0;
  global.fetch = async () => ({ ok: false, status: 500, json: async () => ({ message: 'senha xyz invalida' }) });
  const r = res();
  await handler(req(chamar('contar_por_tribunal', { termo: 'x' })), r);
  assert.strictEqual(r.corpo.result.isError, true);
  assert.ok(r.corpo.result.content[0].text.indexOf('xyz') === -1);
});

t('ferramenta ou metodo desconhecido: erro JSON-RPC', async () => {
  interno.contagem.n = 0;
  let r = res();
  await handler(req(chamar('executar_sql', { sql: 'select 1' })), r);
  assert.strictEqual(r.corpo.error.code, -32602);
  r = res();
  await handler(req({ jsonrpc: '2.0', id: 9, method: 'resources/read', params: {} }), r);
  assert.strictEqual(r.corpo.error.code, -32601);
});

t('limite por minuto: depois de 60 pedidos, 429', async () => {
  falsoFetch([]);
  interno.contagem.n = 0;
  let ultimo;
  for (let i = 0; i < interno.LIMITE_POR_MINUTO + 1; i++) {
    ultimo = res();
    await handler(req({ jsonrpc: '2.0', id: i, method: 'ping' }), ultimo);
  }
  assert.strictEqual(ultimo.codigo, 429);
  interno.contagem.n = 0;
});

(async () => {
  let falhas = 0;
  for (const { nome, fn } of fila) {
    try { await fn(); console.log('ok   ' + nome); } catch (e) { falhas++; console.log('FALHOU ' + nome + '\n  ' + (e && e.stack || e)); }
  }
  if (falhas) { console.log(falhas + ' falha(s)'); process.exit(1); }
  console.log('todos os ' + fila.length + ' testes passaram');
})();
