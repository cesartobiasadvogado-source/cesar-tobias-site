// Roda com: node tests/jurisprudencia.test.js
// Proxy da pesquisa de jurisprudencia (api/jurisprudencia.js): exige sessao valida conferida no Lambda,
// so manda SQL fixo com parametros ao Neon (usuario so de leitura), filtra tribunal/tipo por lista,
// limpa HTML da tese e nao deixa link estranho chegar na tela. E a tela (jurisprudencia-ui.js) escapa tudo.
const assert = require('assert');
const vm = require('vm');
const fs = require('fs');
const path = require('path');

process.env.DASHBOARD_SECRET = 'segredo-de-teste';
process.env.JURIS_LEITURA_URL = 'postgresql://leitor_juris:senha@ep-teste-123-pooler.c-2.us-east-2.aws.neon.tech/jurisprudencia?sslmode=require';
const handler = require('../api/jurisprudencia.js');
const interno = handler._interno;

const fila = [];
function t(nome, fn) { fila.push({ nome, fn }); }
function res() {
  const r = { codigo: null, corpo: null, status(c) { r.codigo = c; return r; }, json(c) { r.corpo = c; return r; } };
  return r;
}
function req(query, extra) {
  return Object.assign({ method: 'GET', query: query || {}, headers: { authorization: 'Bearer tok123' } }, extra || {});
}
const LINHA = {
  id: '10587', tribunal: 'STJ', especie: 'SUM', numero: '676', questao: null,
  tese: '<p>Em razão da Lei n. 13.964/2019, não é mais possível &#147;de ofício&#148;.</p><br>',
  situacao: 'Vigente', orgao_julgador: null, data_julgamento: null, atualizado_em: null,
  url_fonte: 'https://pangeabnp.pdpj.jus.br/pesquisa/?nr=676&orgao=STJ&tipo=SUM',
  extras: JSON.stringify({ atualizacao_bnp: '01/04/2025', processos: [{ processo: 'REsp 1', link: 'javascript:alert(1)' }, { processo: 'REsp 2', link: 'https://processo.stj.jus.br/x' }] }),
  total: '1',
};
function falsoFetch(opcoes) {
  const o = Object.assign({ sessao: 400, sessaoCorpo: { erro: 'Envie um arquivo.' }, linhas: [LINHA], neonStatus: 200 }, opcoes || {});
  const chamadas = { lambda: [], neon: [] };
  global.fetch = async (url, opc) => {
    if (url.indexOf('lambda-url') !== -1) {
      chamadas.lambda.push({ url, opc });
      return { status: o.sessao, json: async () => o.sessaoCorpo };
    }
    chamadas.neon.push({ url, opc, corpo: JSON.parse(opc.body) });
    const fields = o.linhas.length ? Object.keys(o.linhas[0]).map((name) => ({ name })) : [{ name: 'id' }];
    return { ok: o.neonStatus === 200, status: o.neonStatus, json: async () => ({ fields, rows: o.linhas.map((l) => fields.map((f) => l[f.name])) }) };
  };
  return chamadas;
}

t('sem token: 401 e nao chama nem o Lambda nem o banco', async () => {
  interno.limparCache();
  const c = falsoFetch();
  const r = res();
  await handler(req({ q: 'x' }, { headers: {} }), r);
  assert.strictEqual(r.codigo, 401);
  assert.strictEqual(c.lambda.length + c.neon.length, 0);
});

t('sessao recusada pelo Lambda: 401 e o banco nao e consultado', async () => {
  interno.limparCache();
  const c = falsoFetch({ sessao: 401, sessaoCorpo: { erro: 'sessao_invalida' } });
  const r = res();
  await handler(req({ q: 'juros' }), r);
  assert.strictEqual(r.codigo, 401);
  assert.strictEqual(c.lambda.length, 1);
  assert(c.lambda[0].url.includes('action=painel_processo_administrativo_analisar&token=tok123'), c.lambda[0].url);
  assert(!c.lambda[0].url.includes('secret'), 'o segredo nunca vai na URL');
  assert.strictEqual(c.lambda[0].opc.headers['X-Dashboard-Secret'], 'segredo-de-teste');
  assert.strictEqual(c.lambda[0].opc.method, 'POST');
  assert.strictEqual(c.lambda[0].opc.body, '{}', 'corpo vazio: a rota para antes de ler Drive, banco ou IA');
  assert.strictEqual(c.neon.length, 0);
});

t('so 400 "Envie um arquivo." vale como login: 403 (sem permissao), 500, 200 ou outra mensagem recusam', async () => {
  for (const [status, corpo] of [[403, { erro: 'sem_permissao' }], [500, { erro: 'x' }], [200, { ok: true }], [400, { erro: 'Formato não suportado' }]]) {
    interno.limparCache();
    const c = falsoFetch({ sessao: status, sessaoCorpo: corpo });
    const r = res();
    await handler(req({ q: 'juros' }), r);
    assert.strictEqual(r.codigo, 401, status + ' ' + JSON.stringify(corpo));
    assert.strictEqual(c.neon.length, 0);
  }
});

t('resposta do Lambda sem JSON tambem recusa', async () => {
  interno.limparCache();
  const c = falsoFetch({ sessaoCorpo: null });
  const r = res();
  await handler(req({ q: 'juros' }), r);
  assert.strictEqual(r.codigo, 401);
  assert.strictEqual(c.neon.length, 0);
});

t('pesquisa por palavras: SQL fixo, termo como parametro, endereco e cabecalhos do Neon', async () => {
  interno.limparCache();
  const c = falsoFetch();
  const r = res();
  await handler(req({ q: "juros'; DROP TABLE precedente; --", tribunal: 'STJ', especie: 'XYZ', pagina: '3' }), r);
  assert.strictEqual(r.codigo, 200, JSON.stringify(r.corpo));
  const n = c.neon[0];
  assert.strictEqual(n.url, 'https://api.c-2.us-east-2.aws.neon.tech/sql');
  assert.strictEqual(n.opc.headers['Neon-Connection-String'], process.env.JURIS_LEITURA_URL);
  assert(!n.corpo.query.includes('DROP'), 'o termo nunca entra no texto do SQL');
  assert.deepStrictEqual(n.corpo.params, ["juros'; DROP TABLE precedente; --", 'STJ', '20', '40']);
  assert(n.corpo.query.includes("websearch_to_tsquery('portuguese', public.f_unaccent($1))"));
  assert(!n.corpo.query.includes('p.especie ='), 'tipo fora da lista e ignorado');
  assert(/^SELECT /.test(n.corpo.query));
});

t('"Súmula 676" pesquisa pelo numero e pelo tipo, sem busca de texto', async () => {
  interno.limparCache();
  const c = falsoFetch();
  const r = res();
  await handler(req({ q: 'Súmula 676' }), r);
  assert.strictEqual(r.codigo, 200);
  assert.deepStrictEqual(c.neon[0].corpo.params, ['676', 'SUM', '20', '0']);
  assert(!c.neon[0].corpo.query.includes('tsquery'));
  assert(!/ORDER BY\s+0/.test(c.neon[0].corpo.query));
});

t('resultado: tese sem HTML, link do BNP, so links https dos processos, rotulos legiveis', async () => {
  interno.limparCache();
  falsoFetch();
  const r = res();
  await handler(req({ q: '676' }), r);
  const p = r.corpo.resultados[0];
  assert.strictEqual(r.corpo.total, 1);
  assert.strictEqual(p.tese, 'Em razão da Lei n. 13.964/2019, não é mais possível “de ofício”.');
  assert.strictEqual(p.especie_nome, 'Súmula');
  assert.strictEqual(p.link, LINHA.url_fonte);
  assert.strictEqual(p.atualizado_em, '01/04/2025');
  assert.deepStrictEqual(p.processos.map((x) => x.link), [null, 'https://processo.stj.jus.br/x']);
});

t('processo CNJ de 20 digitos formatado; leading case primeiro; orgao do STJ por extenso', async () => {
  assert.strictEqual(interno.formatarProcesso('00011717120255080000'), '0001171-71.2025.5.08.0000');
  assert.strictEqual(interno.formatarProcesso('REsp 2252171'), 'REsp 2252171');
  const p = interno.montarPrecedente(Object.assign({}, LINHA, { tribunal: 'STJ', especie: 'RR', orgao_julgador: 'S2',
    extras: JSON.stringify({ processos: [{ processo: 'REsp 1', leading_case: 'N' }, { processo: 'REsp 2', leading_case: 'S', relator: 'R' }] }) }));
  assert.strictEqual(p.orgao_julgador, 'Segunda Seção');
  assert.deepStrictEqual(p.processos.map((x) => [x.numero, x.paradigma]), [['REsp 2', true], ['REsp 1', false]]);
});

t('linha do STJ (dados abertos) ganha o link da pesquisa do BNP; TRF01 aparece como TRF1', async () => {
  const p = interno.montarPrecedente(Object.assign({}, LINHA, { tribunal: 'STJ', especie: 'RR', numero: '1474', url_fonte: 'https://dadosabertos.web.stj.jus.br/dataset/precedentes-qualificados', extras: '{}' }));
  assert.strictEqual(p.link, 'https://pangeabnp.pdpj.jus.br/pesquisa/?nr=1474&orgao=STJ&tipo=RR');
  const q = interno.montarPrecedente(Object.assign({}, LINHA, { tribunal: 'TRF01', tese: 'não informado', extras: 'quebrado{' }));
  assert.strictEqual(q.tribunal, 'TRF1');
  assert.strictEqual(q.tese, '');
});

t('sessao fica guardada por alguns minutos: segunda pesquisa nao chama o Lambda de novo', async () => {
  interno.limparCache();
  const c = falsoFetch();
  await handler(req({ q: 'a' }), res());
  await handler(req({ q: 'b' }), res());
  assert.strictEqual(c.lambda.length, 1);
  assert.strictEqual(c.neon.length, 2);
});

t('opcoes: totais por tribunal e tipo, na ordem da tela', async () => {
  interno.limparCache();
  falsoFetch({ linhas: [
    { tribunal: 'STJ', especie: 'RR', n: '10', ultima_coleta: '2026-12-04T17:49:32Z' },
    { tribunal: 'STF', especie: 'RR', n: '5', ultima_coleta: '2026-12-04T17:49:32Z' },
    { tribunal: 'TRF01', especie: 'IRDR', n: '2', ultima_coleta: '2026-12-04T17:49:32Z' },
  ] });
  const r = res();
  await handler(req({ acao: 'opcoes' }), r);
  assert.strictEqual(r.codigo, 200);
  assert.strictEqual(r.corpo.total, 17);
  assert.deepStrictEqual(r.corpo.tribunais.map((x) => x.nome), ['STF', 'STJ', 'TRF1']);
  assert.deepStrictEqual(r.corpo.especies.map((x) => [x.codigo, x.total]), [['RR', 15], ['IRDR', 2]]);
});

t('banco fora do ar: 502 com mensagem simples; sem JURIS_LEITURA_URL: 503; POST: 405', async () => {
  interno.limparCache();
  falsoFetch({ neonStatus: 500 });
  let r = res();
  await handler(req({ q: 'x' }), r);
  assert.strictEqual(r.codigo, 502);
  const url = process.env.JURIS_LEITURA_URL;
  delete process.env.JURIS_LEITURA_URL;
  r = res();
  await handler(req({ q: 'x' }), r);
  assert.strictEqual(r.codigo, 503);
  process.env.JURIS_LEITURA_URL = url;
  r = res();
  await handler(req({ q: 'x' }, { method: 'POST' }), r);
  assert.strictEqual(r.codigo, 405);
});

t('tela: cartao escapa o texto e so poe href vindo do servidor ja conferido', async () => {
  const ctx = { window: {}, sessionStorage: { getItem: () => '' } };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'jurisprudencia-ui.js'), 'utf8'), ctx);
  const ui = ctx.window.JurisprudenciaUI._interno;
  const html = ui.cartao({ id: 1, tribunal: 'STJ', especie_nome: 'Súmula', numero: '1', tese: '<img src=x onerror=alert(1)>', questao: '', situacao: '<b>x</b>', link: 'https://pangeabnp.pdpj.jus.br/pesquisa/?nr=1&orgao=STJ&tipo=SUM', processos: [{ numero: '<i>p</i>', link: null }] });
  assert(!html.includes('<img'), html);
  assert(!html.includes('<b>'), html);
  assert(!html.includes('<i>'), html);
  assert(html.includes('&lt;img'));
  assert.strictEqual(ui.fmtData('2026-12-03'), '03/12/2026');
  assert.strictEqual(ui.fmtData('03/12/2026'), '03/12/2026');
  const stj = { tribunal: 'STJ', especie_nome: 'Recurso repetitivo', numero: '1474', tese: 'linha 1\nlinha 2', situacao: 'Afetado',
    orgao_julgador: 'Segunda Seção', data_julgamento: '2026-02-01', atualizado_em: '2026-12-03', link: 'https://pangeabnp.pdpj.jus.br/pesquisa/?nr=1474&orgao=STJ&tipo=RR',
    processos: [{ numero: 'REsp 2252171', relator: 'FULANO DE TAL', paradigma: true }, { numero: 'REsp 1', paradigma: false }] };
  assert.strictEqual(ui.textoParaCopiar(stj, '04/12/2026'),
    'STJ, Recurso repetitivo nº 1474, processo paradigma REsp 2252171, rel. FULANO DE TAL, Segunda Seção, julgado em 01/02/2026. ' +
    'Tese: "linha 1 linha 2". Situação: Afetado (atualizado em 03/12/2026). ' +
    'Disponível em: https://pangeabnp.pdpj.jus.br/pesquisa/?nr=1474&orgao=STJ&tipo=RR. Acesso em: 04/12/2026.');
  // sem dados opcionais: nao inventa nada
  assert.strictEqual(ui.textoParaCopiar({ tribunal: 'STJ', especie_nome: 'Súmula', numero: '676', tese: 'T', situacao: '', processos: [], link: 'https://x' }, '04/12/2026'),
    'STJ, Súmula nº 676. Tese: "T". Disponível em: https://x. Acesso em: 04/12/2026.');
});

const ACORDAO = {
  tribunal: 'STJ', id_fonte: '1478791', classe: 'AgInt no AREsp', numero_processo: '2252171', numero_registro: '202302959651',
  orgao_julgador: 'TERCEIRA TURMA', relator: 'NANCY ANDRIGHI', data_julgamento: '2026-09-02', data_publicacao: '2026-10-01',
  ementa: 'CONSUMIDOR. EMPRÉSTIMO <b>CONSIGNADO</b>.', tese_juridica: null, tema: null, informacoes_complementares: null, total: '1',
};

t('acordaos: SQL fixo na tabela acordao, termo como parametro, mais recentes primeiro, link do STJ pelo registro', async () => {
  interno.limparCache();
  const c = falsoFetch({ linhas: [ACORDAO] });
  const r = res();
  await handler(req({ base: 'acordaos', q: 'consignado; DROP TABLE x', orgao: 'TERCEIRA TURMA' }), r);
  assert.strictEqual(r.codigo, 200, JSON.stringify(r.corpo));
  const { query, params } = c.neon[0].corpo;
  assert(/FROM acordao a WHERE a\.tribunal = \$1/.test(query), query);
  // Cada palavra vira parametro (com a outra forma, singular ou plural): nada do termo entra no texto do SQL.
  assert(query.includes("public.acordao_busca(a.ementa, a.tese_juridica, a.informacoes_complementares) @@ ((plainto_tsquery("), query);
  assert(query.includes("plainto_tsquery('portuguese', public.f_unaccent($2))"), query);
  assert(query.includes('a.data_julgamento AS d') && query.includes('ORDER BY d DESC'), query);
  assert(!query.includes('DROP'));
  assert.deepStrictEqual(params, ['STJ', 'consignado', 'consignados', 'DROP', 'TABLE', 'x', 'TERCEIRA TURMA', '20', '0']);
  const a = r.corpo.resultados[0];
  assert.strictEqual(r.corpo.base, 'acordaos');
  assert.strictEqual(a.ementa, 'CONSUMIDOR. EMPRÉSTIMO CONSIGNADO.');
  assert.strictEqual(a.orgao_julgador, 'Terceira Turma');
  // inteiro teor pelo registro e pela data do DJe (02/01/2027); a pesquisa pelo registro fica como segundo link
  assert.strictEqual(a.link, 'https://scon.stj.jus.br/SCON/GetInteiroTeorDoAcordao?num_registro=202302959651&dt_publicacao=01/10/2026');
  assert.strictEqual(a.link_nome, 'Abrir inteiro teor no STJ');
  assert.strictEqual(a.link_pesquisa, 'https://scon.stj.jus.br/SCON/pesquisar.jsp?b=ACOR&livre=202302959651&O=JT');
  // sem a data de publicacao: so a pesquisa, com o nome antigo
  const semData = interno.montarAcordao({ tribunal: 'STJ', id_fonte: '1', numero_registro: '202302959651', data_publicacao: null, ementa: 'x' });
  assert.strictEqual(semData.link, 'https://scon.stj.jus.br/SCON/pesquisar.jsp?b=ACOR&livre=202302959651&O=JT');
  assert.strictEqual(semData.link_nome, 'Abrir no STJ');
  assert.strictEqual(semData.link_pesquisa, null);
});

t('acordaos: orgao fora da lista e ignorado; numero de processo e Tema pesquisam pelo campo certo', async () => {
  interno.limparCache();
  let c = falsoFetch({ linhas: [ACORDAO] });
  await handler(req({ base: 'acordaos', q: 'REsp 2.252.171', orgao: "x' OR 1=1" }), res());
  let { query, params } = c.neon[0].corpo;
  assert(query.includes('(a.numero_processo = $2 OR a.numero_registro = $2)'), query);
  assert(!query.includes('orgao_julgador ='), query);
  assert.strictEqual(params[1], '2252171');
  c = falsoFetch({ linhas: [ACORDAO] });
  await handler(req({ base: 'acordaos', q: 'Tema 1234' }), res());
  ({ query, params } = c.neon[0].corpo);
  assert(query.includes('a.tema = $2'), query);
  assert.strictEqual(params[1], '1234');
});

t('opcoes: se a tabela de acordaos falhar, os precedentes continuam funcionando', async () => {
  interno.limparCache();
  let n = 0;
  global.fetch = async (url, opc) => {
    if (url.indexOf('lambda-url') !== -1) return { status: 400, json: async () => ({ erro: 'Envie um arquivo.' }) };
    n++;
    if (n === 1) return { ok: true, status: 200, json: async () => ({ fields: [{ name: 'tribunal' }, { name: 'especie' }, { name: 'n' }, { name: 'ultima_coleta' }], rows: [['STJ', 'SUM', '676', null]] }) };
    return { ok: false, status: 500, json: async () => ({}) };
  };
  const r = res();
  await handler(req({ acao: 'opcoes' }), r);
  assert.strictEqual(r.codigo, 200);
  assert.strictEqual(r.corpo.total, 676);
  assert.strictEqual(r.corpo.acordaos, null);
});

t('tela: cartao de acordao escapa o texto; citacao so com dados da fonte; atalhos oficiais codificam o termo', async () => {
  const ctx = { window: {}, document: {}, sessionStorage: { getItem: () => '' } };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'jurisprudencia-ui.js'), 'utf8'), ctx);
  const ui = ctx.window.JurisprudenciaUI._interno;
  const a = { id: 'STJ:1', tribunal: 'STJ', classe: 'AgInt no AREsp', numero: '2252171', orgao_julgador: 'Terceira Turma',
    relator: 'NANCY ANDRIGHI', data_julgamento: '2026-09-02', data_publicacao: '2026-10-01', ementa: 'A <img src=x onerror=1>\nB',
    tese: '', informacoes_complementares: '', link: 'https://scon.stj.jus.br/SCON/pesquisar.jsp?b=ACOR&livre=202302959651&O=JT' };
  const html = ui.cartaoAcordao(a);
  assert(html.includes('&lt;img'), html);
  assert(html.includes('Abrir no STJ'));
  assert.strictEqual(ui.citacaoAcordao(a, '06/12/2026'),
    'STJ, AgInt no AREsp 2252171, Rel. Min. NANCY ANDRIGHI, Terceira Turma, julgado em 02/09/2026, publicado em 01/10/2026. ' +
    'Ementa: "A <img src=x onerror=1> B". Disponível em: https://scon.stj.jus.br/SCON/pesquisar.jsp?b=ACOR&livre=202302959651&O=JT. Acesso em: 06/12/2026.');
  const sites = ui.SITES_OFICIAIS;
  assert.strictEqual(sites[0].url('dano moral & "x"'), 'https://scon.stj.jus.br/SCON/pesquisar.jsp?b=ACOR&livre=dano%20moral%20%26%20%22x%22&O=JT');
  assert(sites.every((s) => /^https:\/\//.test(s.url('x'))));
});


const ACORDAO_TJAP = {
  tribunal: 'TJAP', id_fonte: '6000001-00.2026.8.03.0001:abc', classe: 'Apelação Cível', numero_processo: '6000001-00.2026.8.03.0001',
  numero_registro: null, orgao_julgador: 'Câmara Única', relator: 'Desembargador Fulano de Tal', data_julgamento: null,
  data_publicacao: '2026-12-04', ementa: 'CONSUMIDOR. CONSIGNADO NÃO CONTRATADO.', tese_juridica: null, tema: null,
  informacoes_complementares: null, url_inteiro_teor: 'https://comunicaapi.pje.jus.br/api/v1/comunicacao/abc/certidao', total: '1',
};

t('TJAP: base de acordaos do TJAP, orgao da lista do TJAP, mais recentes pela publicacao, link do inteiro teor', async () => {
  interno.limparCache();
  const c = falsoFetch({ linhas: [ACORDAO_TJAP] });
  const r = res();
  await handler(req({ base: 'acordaos', tribunal: 'TJAP', q: 'consignado', orgao: 'Câmara Única' }), r);
  assert.strictEqual(r.codigo, 200, JSON.stringify(r.corpo));
  const { query, params } = c.neon[0].corpo;
  assert(query.includes('a.url_inteiro_teor'), query);
  assert(query.includes('a.data_publicacao AS d') && query.includes('ORDER BY d DESC'), query);
  assert.deepStrictEqual(params.slice(0, 4), ['TJAP', 'consignado', 'consignados', 'Câmara Única']);
  const a = r.corpo.resultados[0];
  assert.strictEqual(r.corpo.tribunal, 'TJAP');
  assert.strictEqual(a.orgao_julgador, 'Câmara Única');
  assert.strictEqual(a.link, ACORDAO_TJAP.url_inteiro_teor);
  assert.strictEqual(a.link_nome, 'Abrir inteiro teor');
  assert.strictEqual(a.fonte_data, 'DJEN');
});

t('TJAP: numero CNJ pesquisa o processo; orgao do STJ e tribunal estranho nao passam; link nao https vira nulo', async () => {
  interno.limparCache();
  let c = falsoFetch({ linhas: [Object.assign({}, ACORDAO_TJAP, { url_inteiro_teor: 'javascript:alert(1)' })] });
  let r = res();
  await handler(req({ base: 'acordaos', tribunal: 'TJAP', q: '60000010020268030001', orgao: 'TERCEIRA TURMA' }), r);
  let { query, params } = c.neon[0].corpo;
  assert(query.includes('a.numero_processo = $2'), query);
  assert(!query.includes('orgao_julgador ='), query);
  assert.strictEqual(params[1], '6000001-00.2026.8.03.0001');
  assert.strictEqual(r.corpo.resultados[0].link, null);
  c = falsoFetch({ linhas: [ACORDAO] });
  await handler(req({ base: 'acordaos', tribunal: "TJAP' OR 1=1", q: 'x' }), res());
  ({ params } = c.neon[0].corpo);
  assert.strictEqual(params[0], 'STJ');
  assert.strictEqual(interno.processoCnj('6000001-00.2026.8.03.0001'), '6000001-00.2026.8.03.0001');
  assert.strictEqual(interno.processoCnj('dano moral 2026'), null);
});

t('TJAP tela: botao "Abrir inteiro teor" e citacao com relator e data do DJEN', async () => {
  const ctx = { window: {}, document: {}, sessionStorage: { getItem: () => '' } };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'jurisprudencia-ui.js'), 'utf8'), ctx);
  const ui = ctx.window.JurisprudenciaUI._interno;
  const a = { id: 'TJAP:1', tribunal: 'TJAP', classe: 'Apelação Cível', numero: '6000001-00.2026.8.03.0001', orgao_julgador: 'Câmara Única',
    relator: 'Desembargador Fulano de Tal', data_julgamento: null, data_publicacao: '2026-12-04', ementa: 'CONSUMIDOR. X.',
    tese: '', informacoes_complementares: '', link: 'https://exemplo.jus.br/doc', link_nome: 'Abrir inteiro teor', fonte_data: 'DJEN' };
  const html = ui.cartaoAcordao(a);
  assert(html.includes('Abrir inteiro teor'), html);
  assert(html.includes('Rel. Desembargador Fulano de Tal'), html);
  assert(html.includes('Publicado no DJEN em 04/12/2026'), html);
  assert.strictEqual(ui.citacaoAcordao(a, '08/12/2026'),
    'TJAP, Apelação Cível 6000001-00.2026.8.03.0001, Rel. Desembargador Fulano de Tal, Câmara Única, publicado no DJEN em 04/12/2026. ' +
    'Ementa: "CONSUMIDOR. X.". Disponível em: https://exemplo.jus.br/doc. Acesso em: 08/12/2026.');
});

const ACORDAO_TNU = {
  tribunal: 'TNU', id_fonte: '5025142-11.2020.4.04.7100:2026-11-24:abc', classe: 'PUIL - Pedido de Uniformização de Interpretação de Lei (Turma)',
  numero_processo: '5025142-11.2020.4.04.7100', numero_registro: null, orgao_julgador: 'Turma Nacional de Uniformização (origem: RS)',
  relator: 'IVANIR CESAR IRENO JUNIOR', data_julgamento: '2026-11-24', data_publicacao: '2026-11-25',
  ementa: 'DIREITO PREVIDENCIÁRIO. PEDIDO DE UNIFORMIZAÇÃO.', tese_juridica: null, tema: null,
  informacoes_complementares: 'Decisão: A Turma Nacional de Uniformização decidiu, por unanimidade, NÃO ADMITIR.',
  url_inteiro_teor: 'https://eproctnu-jur.cjf.jus.br/eproc/externo_controlador.php?acao=jurisprudencia@jurisprudencia/download_inteiro_teor&id_jurisprudencia=1',
  total: '1',
};

t('TNU: base de acordaos da TNU, sem filtro de orgao, mais recentes pelo julgamento, classe em sigla e link do inteiro teor', async () => {
  interno.limparCache();
  const c = falsoFetch({ linhas: [ACORDAO_TNU] });
  const r = res();
  await handler(req({ base: 'acordaos', tribunal: 'TNU', q: 'auxílio-acidente', orgao: 'Câmara Única' }), r);
  assert.strictEqual(r.codigo, 200, JSON.stringify(r.corpo));
  const { query, params } = c.neon[0].corpo;
  assert(query.includes('a.data_julgamento AS d') && query.includes('ORDER BY d DESC'), query);
  assert(!query.includes('orgao_julgador ='), query);
  assert.deepStrictEqual(params.slice(0, 2), ['TNU', 'auxílio-acidente']);
  const a = r.corpo.resultados[0];
  assert.strictEqual(r.corpo.tribunal, 'TNU');
  assert.strictEqual(a.classe, 'PUIL');
  assert.strictEqual(a.orgao_julgador, 'Turma Nacional de Uniformização (origem: RS)');
  assert.strictEqual(a.link, ACORDAO_TNU.url_inteiro_teor);
  assert.strictEqual(a.link_nome, 'Abrir inteiro teor');
  assert.strictEqual(a.fonte_data, null);
  assert(a.informacoes_complementares.startsWith('Decisão:'));
});

t('TNU: numero CNJ pesquisa o processo; classe sem sigla fica como veio', async () => {
  interno.limparCache();
  const c = falsoFetch({ linhas: [ACORDAO_TNU] });
  await handler(req({ base: 'acordaos', tribunal: 'TNU', q: '5025142-11.2020.4.04.7100' }), res());
  const { query, params } = c.neon[0].corpo;
  assert(query.includes('a.numero_processo = $2'), query);
  assert.strictEqual(params[1], '5025142-11.2020.4.04.7100');
  assert.strictEqual(interno.classeCurta('PEDILEF - Pedido de Uniformização'), 'PEDILEF');
  assert.strictEqual(interno.classeCurta('Agravo'), 'Agravo');
  assert.strictEqual(interno.classeCurta(null), '');
});

t('TNU opcoes: total, periodo e ultima coleta da TNU', async () => {
  interno.limparCache();
  let n = 0;
  global.fetch = async (url, opc) => {
    if (url.indexOf('lambda-url') !== -1) return { status: 400, json: async () => ({ erro: 'Envie um arquivo.' }) };
    n++;
    const q = JSON.parse(opc.body).query;
    if (q.includes("tribunal = 'TNU'")) {
      return { ok: true, status: 200, json: async () => ({ fields: [{ name: 'n' }, { name: 'de' }, { name: 'ate' }, { name: 'ultima_coleta' }], rows: [['12553', '2017-08-30', '2026-11-24', '2026-12-09T05:14:00Z']] }) };
    }
    if (n === 1) return { ok: true, status: 200, json: async () => ({ fields: [{ name: 'tribunal' }, { name: 'especie' }, { name: 'n' }, { name: 'ultima_coleta' }], rows: [['STJ', 'SUM', '676', null]] }) };
    return { ok: false, status: 500, json: async () => ({}) };
  };
  const r = res();
  await handler(req({ acao: 'opcoes' }), r);
  assert.strictEqual(r.codigo, 200);
  assert.strictEqual(r.corpo.acordaos_tnu.total, 12553);
  assert.strictEqual(r.corpo.acordaos_tnu.de, '2017-08-30');
  assert.strictEqual(r.corpo.acordaos_tnu.ultima_coleta, '2026-12-09T05:14:00Z');
  assert.strictEqual(r.corpo.acordaos_tjap, null);
});

t('TNU tela: botao "Abrir inteiro teor" e citacao com relator, julgamento e publicacao', async () => {
  const ctx = { window: {}, document: {}, sessionStorage: { getItem: () => '' } };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'jurisprudencia-ui.js'), 'utf8'), ctx);
  const ui = ctx.window.JurisprudenciaUI._interno;
  const a = { id: 'TNU:1', tribunal: 'TNU', classe: 'PUIL', numero: '5025142-11.2020.4.04.7100',
    orgao_julgador: 'Turma Nacional de Uniformização (origem: RS)', relator: 'IVANIR CESAR IRENO JUNIOR',
    data_julgamento: '2026-11-24', data_publicacao: '2026-11-25', ementa: 'DIREITO PREVIDENCIÁRIO. X.',
    tese: '', informacoes_complementares: 'Decisão: NÃO ADMITIR.', link: 'https://eproctnu-jur.cjf.jus.br/doc', link_nome: 'Abrir inteiro teor', fonte_data: null };
  const html = ui.cartaoAcordao(a);
  assert(html.includes('Abrir inteiro teor'), html);
  assert(html.includes('TNU · PUIL 5025142-11.2020.4.04.7100'), html);
  assert(html.includes('Rel. IVANIR CESAR IRENO JUNIOR'), html);
  assert.strictEqual(ui.citacaoAcordao(a, '09/12/2026'),
    'TNU, PUIL 5025142-11.2020.4.04.7100, Rel. IVANIR CESAR IRENO JUNIOR, Turma Nacional de Uniformização (origem: RS), ' +
    'julgado em 24/11/2026, publicado em 25/11/2026. Ementa: "DIREITO PREVIDENCIÁRIO. X.". ' +
    'Disponível em: https://eproctnu-jur.cjf.jus.br/doc. Acesso em: 09/12/2026.');
});

t('TRT8 tela: base trt8 no endereco, data de assinatura no cartao e na citacao, link do processo', async () => {
  const ctx = { window: {}, document: {}, sessionStorage: { getItem: () => '' }, URLSearchParams };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'jurisprudencia-ui.js'), 'utf8'), ctx);
  const ui = ctx.window.JurisprudenciaUI._interno;
  const a = { id: 'TRT8:pje2_1', tribunal: 'TRT8', classe: '', numero: '0000720-14.2024.5.08.0119', orgao_julgador: '3ª Turma',
    relator: 'ANTONIO OLDEMAR COELHO DOS SANTOS', data_julgamento: null, data_publicacao: '2025-06-27', data_assinatura: true,
    ementa: 'RECURSO ORDINÁRIO. X.', tese: '', informacoes_complementares: '', fonte_data: null,
    link: 'https://pje.trt8.jus.br/consultaprocessual/detalhe-processo/0000720-14.2024.5.08.0119/2', link_nome: 'Abrir o processo no PJe do TRT8' };
  const html = ui.cartaoAcordao(a);
  assert(html.includes('TRT8 · 0000720-14.2024.5.08.0119'), html);
  assert(html.includes('Assinado em 27/06/2025') && !html.includes('Publicado'), html);
  assert(html.includes('Abrir o processo no PJe do TRT8'), html);
  assert.strictEqual(ui.citacaoAcordao(a, '11/12/2026'),
    'TRT8, 0000720-14.2024.5.08.0119, Rel. ANTONIO OLDEMAR COELHO DOS SANTOS, 3ª Turma, assinado em 27/06/2025. ' +
    'Ementa: "RECURSO ORDINÁRIO. X.". Disponível em: https://pje.trt8.jus.br/consultaprocessual/detalhe-processo/0000720-14.2024.5.08.0119/2. Acesso em: 11/12/2026.');
  ui.aplicarParametros('base=trt8&q=horas%20extras&orgao=1%C2%AA%20Turma');
  assert.strictEqual(ui.estado.base, 'trt8');
  assert.strictEqual(ui.paramsDaPesquisa(), 'base=trt8&q=horas%20extras&orgao=1%C2%AA%20Turma');
  assert(ui.resumoPesquisa('base=trt8&q=x').includes('acórdãos do TRT8'));
});

const VERBETE_TST = {
  id: '20001', tribunal: 'TST', especie: 'OJ-SDI1', numero: '394', questao: 'REPOUSO SEMANAL REMUNERADO. INTEGRAÇÃO DAS HORAS EXTRAS.',
  tese: 'I - A majoração <b>x</b>\nII - O item I será aplicado...', situacao: 'Vigente', orgao_julgador: 'SBDI-I',
  data_julgamento: null, atualizado_em: '2023-03-31', url_fonte: 'https://www.tst.jus.br/livro-de-sumulas-ojs-e-pns',
  extras: JSON.stringify({ cabecalho: '(nova redação ...)', historico: 'Redação original: DEJT 497/2010', reafirmado_em_irr: null }),
  total: '1',
};

t('TST livro: "OJ 394" pesquisa todas as OJs pelo numero; esconder cancelados; verbete com titulo, historico e link do livro', async () => {
  interno.limparCache();
  let c = falsoFetch({ linhas: [VERBETE_TST] });
  let r = res();
  await handler(req({ q: 'OJ 394', vigentes: '1' }), r);
  assert.strictEqual(r.codigo, 200, JSON.stringify(r.corpo));
  const { query, params } = c.neon[0].corpo;
  assert(query.includes("p.especie LIKE 'OJ-%'"), query);
  assert(query.includes("coalesce(p.situacao, '') !~* '^cancelad'"), query);
  assert.deepStrictEqual(params[0], '394');
  const v = r.corpo.resultados[0];
  assert.strictEqual(v.verbete, true);
  assert.strictEqual(v.especie_nome, 'OJ da SBDI-I');
  assert.strictEqual(v.titulo, 'REPOUSO SEMANAL REMUNERADO. INTEGRAÇÃO DAS HORAS EXTRAS.');
  assert.strictEqual(v.questao, '');
  assert.strictEqual(v.historico, 'Redação original: DEJT 497/2010');
  assert.strictEqual(v.nota, '(nova redação ...)');
  assert.strictEqual(v.link, 'https://www.tst.jus.br/livro-de-sumulas-ojs-e-pns');
  assert(!v.tese.includes('<b>'));
  // "PN 120" filtra a especie PN; especie fora da lista (ex.: injecao) e ignorada
  c = falsoFetch({ linhas: [] });
  r = res();
  await handler(req({ q: 'PN 120' }), r);
  assert.deepStrictEqual(c.neon[0].corpo.params.slice(0, 2), ['120', 'PN']);
  c = falsoFetch({ linhas: [] });
  r = res();
  await handler(req({ q: 'x', especie: "OJ*' OR 1=1" }), r);
  assert(!c.neon[0].corpo.query.includes('OR 1=1'));
  assert(!c.neon[0].corpo.query.includes("LIKE 'OJ-%'"));
  // linha do BNP continua com o link do BNP e sem os campos de verbete
  c = falsoFetch({ linhas: [LINHA] });
  r = res();
  await handler(req({ q: 'x' }), r);
  assert.strictEqual(r.corpo.resultados[0].verbete, false);
  assert(r.corpo.resultados[0].link.indexOf('pangeabnp') !== -1);
});

t('tela: cartao de verbete do TST escapa o texto e a citacao traz titulo, texto, situacao e o livro', async () => {
  const ctx = { window: {}, sessionStorage: { getItem: () => '' } };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'jurisprudencia-ui.js'), 'utf8'), ctx);
  const ui = ctx.window.JurisprudenciaUI._interno;
  const v = { id: 7, verbete: true, tribunal: 'TST', especie_nome: 'Súmula', numero: '331', titulo: 'CONTRATO <i>X</i>. LEGALIDADE.',
    tese: 'I - texto <img src=x>\nII - outro', situacao: 'Vigente com itens cancelados', orgao_julgador: 'Tribunal Pleno',
    atualizado_em: '2025-07-02', historico: 'Súmula mantida <script>', nota: '(item I cancelado) <b>', reafirmado_em_irr: '', link: 'https://www.tst.jus.br/livro-de-sumulas-ojs-e-pns',
    link_nome: 'Abrir o livro de súmulas, OJs e PNs do TST', processos: [] };
  const html = ui.cartao(v);
  assert(!html.includes('<img') && !html.includes('<script') && !html.includes('<i>') && !html.includes('<b>'), html);
  assert(html.includes('No livro do TST: (item I cancelado)'), html);
  assert(html.includes('Histórico de redações') && html.includes('Abrir o livro de súmulas'), html);
  assert(!html.includes('Banco Nacional'), html);
  assert.strictEqual(ui.textoParaCopiar(v, '06/12/2026'),
    'TST, Súmula nº 331 (CONTRATO <i>X</i>. LEGALIDADE). Texto: "I - texto <img src=x> II - outro". ' +
    'Situação: Vigente com itens cancelados (último ato em 02/07/2025). ' +
    'Disponível em: https://www.tst.jus.br/livro-de-sumulas-ojs-e-pns. Acesso em: 06/12/2026.');
});

// ---------- Filtros de periodo e relator, ordem e destaque (09/12/2026) ----------
t('filtros: periodo so com data valida, destroca se invertido, e vira parametro (nunca texto no SQL)', async () => {
  interno.limparCache();
  assert.deepStrictEqual(interno.periodo({ de: '2026-05-01', ate: '2025-01-31' }), { de: '2025-01-31', ate: '2026-05-01' });
  assert.strictEqual(interno.dataValida('2026-02-30'), null);
  assert.strictEqual(interno.dataValida("2026-01-01' OR 1=1"), null);
  const c = falsoFetch({ linhas: [ACORDAO] });
  const r = res();
  await handler(req({ base: 'acordaos', tribunal: 'STJ', q: 'juros', de: '2026-06-30', ate: '2026-01-01' }), r);
  assert.strictEqual(r.codigo, 200, JSON.stringify(r.corpo));
  const { query, params } = c.neon[0].corpo;
  assert(query.includes('a.data_julgamento >= $4::date') && query.includes('a.data_julgamento <= $5::date'), query);
  assert.deepStrictEqual(params.slice(0, 5), ['STJ', 'juros', 'juro', '2026-01-01', '2026-06-30']);
  assert.strictEqual(r.corpo.de, '2026-01-01');
});

t('filtros: no TJAP o periodo conta pela publicacao no DJEN; na TNU, pelo julgamento', async () => {
  interno.limparCache();
  let c = falsoFetch({ linhas: [ACORDAO] });
  await handler(req({ base: 'acordaos', tribunal: 'TJAP', de: '2026-08-01' }), res());
  assert(c.neon[0].corpo.query.includes('a.data_publicacao >= $2::date'), c.neon[0].corpo.query);
  c = falsoFetch({ linhas: [ACORDAO] });
  await handler(req({ base: 'acordaos', tribunal: 'TNU', ate: '2020-12-31' }), res());
  assert(c.neon[0].corpo.query.includes('a.data_julgamento <= $2::date'), c.neon[0].corpo.query);
});

t('filtros: relator vira chave sem acento, pega a TNU "para o acordao" e junta os dois nomes do mesmo ministro', async () => {
  interno.limparCache();
  assert.deepStrictEqual(interno.relatoresDoTexto('NAGIBE DE MELO JORGE NETO (para o acórdão: JOÃO CARLOS CABRELON DE OLIVEIRA)'),
    ['NAGIBE DE MELO JORGE NETO', 'JOÃO CARLOS CABRELON DE OLIVEIRA']);
  assert.strictEqual(interno.relatorPedido('Rogério Schietti Cruz'), 'ROGERIO SCHIETTI');
  assert.strictEqual(interno.relatorPedido("X'; DROP TABLE acordao; --"), null);
  assert.strictEqual(interno.relatorPedido('100%'), null);
  const c = falsoFetch({ linhas: [ACORDAO] });
  await handler(req({ base: 'acordaos', tribunal: 'STJ', relator: 'ROGERIO SCHIETTI' }), res());
  const { query, params } = c.neon[0].corpo;
  assert(query.includes('upper(public.f_unaccent(a.relator))'), query);
  assert(query.includes("r.chave LIKE '%: ' || $2 || ')'"), query);
  assert.deepStrictEqual(params.slice(0, 3), ['STJ', 'ROGERIO SCHIETTI', 'ROGERIO SCHIETTI CRUZ']);
  // relator invalido e ignorado, sem erro
  const c2 = falsoFetch({ linhas: [ACORDAO] });
  await handler(req({ base: 'acordaos', tribunal: 'STJ', relator: '%' }), res());
  assert(!c2.neon[0].corpo.query.includes('f_unaccent(a.relator)'), c2.neon[0].corpo.query);
});

t('ordem: acordaos por relevancia so com palavras, entre os 2.000 mais recentes; sem palavras volta para recentes', async () => {
  interno.limparCache();
  let c = falsoFetch({ linhas: [Object.assign({}, ACORDAO, { total: '70829' })] });
  let r = res();
  await handler(req({ base: 'acordaos', tribunal: 'STJ', q: 'recurso especial', ordem: 'relevancia', orgao: 'TERCEIRA TURMA' }), r);
  let q = c.neon[0].corpo.query;
  assert(q.includes('LIMIT 2000') && q.includes('ORDER BY ts_rank_cd(') && q.includes('public.f_unaccent($2))'), q);
  assert.strictEqual(r.corpo.ordem, 'relevancia');
  assert.strictEqual(r.corpo.relevancia_parcial, true);
  c = falsoFetch({ linhas: [ACORDAO] });
  r = res();
  await handler(req({ base: 'acordaos', tribunal: 'TJAP', q: '6000001-00.2026.8.03.0001', ordem: 'relevancia' }), r);
  q = c.neon[0].corpo.query;
  assert(!q.includes('ts_rank_cd') && q.includes('ORDER BY d DESC'), q);
  assert.strictEqual(r.corpo.ordem, 'recentes');
  c = falsoFetch({ linhas: [ACORDAO] });
  await handler(req({ base: 'acordaos', tribunal: 'STJ', q: 'juros', ordem: 'antigos' }), res());
  assert(c.neon[0].corpo.query.includes('ORDER BY d ASC NULLS LAST, a.id_fonte ASC'), c.neon[0].corpo.query);
  c = falsoFetch({ linhas: [ACORDAO] });
  await handler(req({ base: 'acordaos', tribunal: 'STJ', q: 'juros', ordem: 'qualquer; DROP' }), res());
  assert(c.neon[0].corpo.query.includes('ORDER BY d DESC') && !c.neon[0].corpo.query.includes('DROP'), c.neon[0].corpo.query);
});

t('ordem: precedentes por relevancia (padrao), mais recentes ou mais antigos pela data', async () => {
  interno.limparCache();
  let c = falsoFetch();
  await handler(req({ q: 'juros' }), res());
  assert(c.neon[0].corpo.query.includes('ORDER BY ts_rank_cd(p.busca, bq.q) DESC'), c.neon[0].corpo.query);
  c = falsoFetch();
  const r = res();
  await handler(req({ q: 'juros', ordem: 'recentes' }), r);
  assert(c.neon[0].corpo.query.includes('ORDER BY coalesce(p.data_julgamento, p.atualizado_em) DESC NULLS LAST'), c.neon[0].corpo.query);
  assert.strictEqual(r.corpo.ordem, 'recentes');
  c = falsoFetch();
  await handler(req({ q: 'juros', ordem: 'antigos' }), res());
  assert(c.neon[0].corpo.query.includes('coalesce(p.data_julgamento, p.atualizado_em) ASC NULLS LAST'), c.neon[0].corpo.query);
});

t('opcoes: relatores por tribunal, com contagem, nome legivel e desde quando a fonte informa', async () => {
  const r = interno.agruparRelatores([
    { tribunal: 'STJ', relator: 'ROGERIO SCHIETTI', n: '10', desde: '2025-11-01' },
    { tribunal: 'STJ', relator: 'ROGERIO SCHIETTI CRUZ', n: '5', desde: '2025-12-01' },
    { tribunal: 'TNU', relator: 'ANDRE DIAS FERNANDES', n: '3', desde: '2026-08-14' },
    { tribunal: 'TNU', relator: 'ANDRÉ DIAS FERNANDES', n: '51', desde: '2026-09-30' },
    { tribunal: 'TNU', relator: 'NAGIBE DE MELO JORGE NETO (para o acórdão: ANDRE DIAS FERNANDES)', n: '1', desde: '2026-08-06' },
    { tribunal: 'TJAP', relator: null, n: '9168', desde: '2025-03-10' },
    { tribunal: 'TJAP', relator: 'Desembargadora Stella Ramos', n: '553', desde: '2026-08-03' },
  ]);
  assert.deepStrictEqual(r.relatores.STJ, [{ codigo: 'ROGERIO SCHIETTI', nome: 'Rogerio Schietti', total: 15 }]);
  assert.deepStrictEqual(r.relatores.TNU, [
    { codigo: 'ANDRE DIAS FERNANDES', nome: 'André Dias Fernandes', total: 55 },
    { codigo: 'NAGIBE DE MELO JORGE NETO', nome: 'Nagibe de Melo Jorge Neto', total: 1 },
  ]);
  assert.strictEqual(r.relatores.TJAP[0].nome, 'Desembargadora Stella Ramos');
  assert.strictEqual(r.sem_relator.TJAP, 9168);
  assert.strictEqual(r.relator_desde.TJAP, '2026-08-03');
});

t('tela: destaca as palavras pesquisadas (plural, acento, maiuscula), ignora as excluidas e escapa o resto', async () => {
  const ctx = { window: {}, document: {}, sessionStorage: { getItem: () => '' } };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'jurisprudencia-ui.js'), 'utf8'), ctx);
  const ui = ctx.window.JurisprudenciaUI._interno;
  ui.definirDestaque('dano moral -estético indenização "juros capitalizados" de');
  const html = ui.destacar('DANOS MORAIS. Indenizações <img src=x>. Juro capitalizado; mora; dano estético de dez.\nFim');
  assert.strictEqual(html,
    '<mark class="juris-destaque">DANOS</mark> <mark class="juris-destaque">MORAIS</mark>. ' +
    '<mark class="juris-destaque">Indenizações</mark> &lt;img src=x&gt;. <mark class="juris-destaque">Juro</mark> ' +
    '<mark class="juris-destaque">capitalizado</mark>; mora; <mark class="juris-destaque">dano</mark> estético de dez.<br>Fim');
  ui.definirDestaque('Tema 1474');
  assert.strictEqual(ui.destacar('Tema 1474 <b>'), 'Tema 1474 &lt;b&gt;');
});

t('busca unica: uma ida ao banco, mesmas condicoes de cada base, contagem por tribunal', async () => {
  interno.limparCache();
  const linhas = [
    { base: 'precedente', tribunal: 'STJ', n: '36' }, { base: 'precedente', tribunal: 'STF', n: '5' },
    { base: 'precedente', tribunal: 'TRT08', n: '1' }, { base: 'acordao', tribunal: 'STJ', n: '2230' },
    { base: 'acordao', tribunal: 'TJAP', n: '1651' },
  ];
  const c = falsoFetch({ linhas });
  const r = res();
  await handler(req({ acao: 'contagem', q: 'dano moral', vigentes: '1', de: '2026-12-31', ate: '2026-01-01', tribunal: 'STF', especie: 'SUM', orgao: 'TERCEIRA TURMA', relator: 'NANCY ANDRIGHI' }), r);
  assert.strictEqual(r.codigo, 200);
  assert.strictEqual(c.neon.length, 1);
  const { query, params } = c.neon[0].corpo;
  // duas partes: precedentes + acordaos dos quatro tribunais numa consulta agrupada (o banco usa o indice de busca)
  assert.strictEqual(query.split(' UNION ALL ').length, 2);
  assert.ok(params.indexOf('{STJ,TJAP,TNU,TRT8,TRF1,TRPAAP}') !== -1);
  assert.ok(query.indexOf("!~* '^cancelad'") !== -1, 'cancelados fora, como na lista');
  // tribunal/tipo dos precedentes, orgao e relator dos acordaos nao entram na contagem
  assert.ok(params.indexOf('SUM') === -1 && params.indexOf('TERCEIRA TURMA') === -1 && params.indexOf('NANCY ANDRIGHI') === -1);
  assert.ok(query.indexOf('a.orgao_julgador =') === -1 && query.indexOf('r.chave') === -1);
  // periodo destrocado e aplicado com a data de cada base (TJAP = publicacao no DJEN; TRT8 = assinatura)
  assert.ok(query.indexOf("(CASE WHEN a.tribunal IN ('TJAP', 'TRT8', 'TRF1') THEN a.data_publicacao ELSE a.data_julgamento END) >=") !== -1);
  assert.ok(params.indexOf('2026-01-01') !== -1 && params.indexOf('2026-12-31') !== -1);
  assert.ok(query.indexOf('dano moral') === -1, 'o termo vai como parametro, nunca no SQL');
  const d = r.corpo;
  assert.strictEqual(d.base, 'todas');
  assert.strictEqual(d.de, '2026-01-01');
  assert.strictEqual(d.precedentes.total, 42);
  assert.deepStrictEqual(d.precedentes.tribunais.map((x) => x.nome + ':' + x.total), ['STF:5', 'STJ:36', 'TRT8:1']);
  assert.deepStrictEqual(d.acordaos.map((x) => x.tribunal + ':' + x.total), ['STJ:2230', 'TJAP:1651', 'TNU:0', 'TRT8:0', 'TRF1:0', 'TRPAAP:0']);
  assert.strictEqual(d.total, 42 + 2230 + 1651);
});

t('busca unica: numero de tema vai para o numero do precedente e o tema do STJ; numero CNJ para TJAP, TNU e TRT8 (igual a lista de cada base)', async () => {
  interno.limparCache();
  let c = falsoFetch({ linhas: [] });
  let r = res();
  await handler(req({ acao: 'contagem', q: 'Tema 1474' }), r);
  let q = c.neon[0].corpo.query;
  assert.ok(q.indexOf('p.numero =') !== -1 && q.indexOf('a.tema =') !== -1);
  assert.ok(c.neon[0].corpo.params.indexOf('{TJAP,TNU,TRT8,TRF1,TRPAAP}') !== -1, 'TJAP, TNU, TRT8, TRF1 e TR PA/AP seguem por palavras, juntos');
  interno.limparCache();
  c = falsoFetch({ linhas: [] });
  r = res();
  await handler(req({ acao: 'contagem', q: '6000001-00.2026.8.03.0001' }), r);
  q = c.neon[0].corpo.query;
  assert.strictEqual(q.split('a.numero_processo = ').length - 1, 5, 'TJAP, TNU, TRT8, TRF1 e TR PA/AP pelo CNJ (no STJ, como na lista, vira pesquisa por palavras)');
  assert.ok(c.neon[0].corpo.params.indexOf('6000001-00.2026.8.03.0001') !== -1);
});

t('TRT8: lista pela data de assinatura, filtro de turma por lista, link da consulta do processo e ementa limpa', async () => {
  interno.limparCache();
  const linha = {
    tribunal: 'TRT8', id_fonte: 'pje2_21112999', classe: null, numero_processo: '0000720-14.2024.5.08.0119', numero_registro: null,
    orgao_julgador: '3ª Turma', relator: 'ANTONIO OLDEMAR COELHO DOS SANTOS', data_julgamento: null, data_publicacao: '2025-06-27',
    ementa: 'Ementa: RECURSO ORDINÁRIO. REPOUSO SEMANAL. Recurso improvido.\nI.', tese_juridica: null, tema: null,
    informacoes_complementares: 'DIREITO DO TRABALHO [864]', url_inteiro_teor: 'https://outro.site/x', resultado: 'nao_provido', total: '1',
  };
  const c = falsoFetch({ linhas: [linha] });
  const r = res();
  await handler(req({ base: 'acordaos', tribunal: 'TRT8', q: 'repouso', orgao: '3ª Turma', de: '2025-01-01' }), r);
  assert.strictEqual(r.codigo, 200);
  const { query, params } = c.neon[0].corpo;
  assert.ok(params.indexOf('TRT8') !== -1 && params.indexOf('3ª Turma') !== -1);
  assert.ok(query.indexOf('a.data_publicacao >= ') !== -1, 'periodo pela data de assinatura (gravada em data_publicacao)');
  assert.ok(query.indexOf('a.data_publicacao AS d') !== -1, 'ordem pela data de assinatura');
  const a = r.corpo.resultados[0];
  assert.strictEqual(r.corpo.tribunal, 'TRT8');
  assert.strictEqual(a.link, 'https://pje.trt8.jus.br/consultaprocessual/detalhe-processo/0000720-14.2024.5.08.0119/2', 'nunca o url gravado: o link e montado pelo numero');
  assert.strictEqual(a.link_nome, 'Abrir o processo no PJe do TRT8');
  assert.strictEqual(a.ementa, 'RECURSO ORDINÁRIO. REPOUSO SEMANAL. Recurso improvido.');
  assert.strictEqual(a.data_assinatura, true);
  assert.strictEqual(a.orgao_julgador, '3ª Turma');
  assert.strictEqual(a.resultado, 'nao_provido');
  // orgao fora da lista do TRT8 (ex.: turma do STJ) nao entra
  const c2 = falsoFetch({ linhas: [] });
  await handler(req({ base: 'acordaos', tribunal: 'TRT8', q: 'x', orgao: 'TERCEIRA TURMA' }), res());
  assert.ok(c2.neon[0].corpo.params.indexOf('TERCEIRA TURMA') === -1);
  // numero CNJ: pesquisa pelo processo
  const c3 = falsoFetch({ linhas: [] });
  await handler(req({ base: 'acordaos', tribunal: 'TRT8', q: '00007201420245080119' }), res());
  assert.ok(c3.neon[0].corpo.params.indexOf('0000720-14.2024.5.08.0119') !== -1);
  // link so para processo da 8a Regiao da Justica do Trabalho
  assert.strictEqual(interno.linkProcessoTrt8('6000001-00.2026.8.03.0001'), null);
  assert.strictEqual(interno.linkProcessoTrt8('0000720-14.2024.5.08.0119"><script>'), null);
});

t('TRF1: acordaos previdenciarios pela data do DJEN, filtro de turma, link do inteiro teor e processo CNJ', async () => {
  interno.limparCache();
  const linha = {
    tribunal: 'TRF1', id_fonte: '1000000-00.2024.4.01.3900:abc', classe: 'Apelação Cível', numero_processo: '1000000-00.2024.4.01.3900',
    numero_registro: null, orgao_julgador: '1ª Turma', relator: 'Desembargador Federal Fulano', data_julgamento: null,
    data_publicacao: '2026-12-04', ementa: 'PREVIDENCIÁRIO. BENEFÍCIO ASSISTENCIAL. Apelação desprovida.', tese_juridica: null, tema: null,
    informacoes_complementares: null, url_inteiro_teor: 'https://pje2g.trf1.jus.br/consultapublica/x', resultado: 'nao_provido', total: '1',
  };
  const c = falsoFetch({ linhas: [linha] });
  const r = res();
  await handler(req({ base: 'acordaos', tribunal: 'TRF1', q: 'miserabilidade', orgao: '1ª Turma', de: '2026-07-01' }), r);
  assert.strictEqual(r.codigo, 200);
  const { query, params } = c.neon[0].corpo;
  assert.ok(params.indexOf('TRF1') !== -1 && params.indexOf('1ª Turma') !== -1);
  assert.ok(query.indexOf('a.data_publicacao >= ') !== -1, 'periodo pela publicacao no DJEN');
  const a = r.corpo.resultados[0];
  assert.strictEqual(r.corpo.tribunal, 'TRF1');
  assert.strictEqual(a.link, 'https://pje2g.trf1.jus.br/consultapublica/x');
  assert.strictEqual(a.link_nome, 'Abrir inteiro teor');
  assert.strictEqual(a.fonte_data, 'DJEN');
  const c2 = falsoFetch({ linhas: [] });
  await handler(req({ base: 'acordaos', tribunal: 'TRF1', q: '10000000020244013900' }), res());
  assert.ok(c2.neon[0].corpo.params.indexOf('1000000-00.2024.4.01.3900') !== -1);
});

t('TRT8: opcoes trazem a base com turmas, relatores e resultados', async () => {
  interno.limparCache();
  global.fetch = async (url, opc) => {
    if (url.indexOf('lambda-url') !== -1) return { status: 400, json: async () => ({ erro: 'Envie um arquivo.' }) };
    const { query } = JSON.parse(opc.body);
    let rows = [];
    let fields = [];
    if (query.indexOf("tribunal = 'TRT8' GROUP BY 1") !== -1) {
      fields = ['orgao_julgador', 'n', 'de', 'ate', 'ultima_coleta'];
      rows = [['1ª Turma', '6815', '2025-01-06', '2026-09-17', '2026-12-11'], ['Vara do Trabalho', '9', '2025-02-01', '2025-03-01', '2026-12-11']];
    } else if (query.indexOf('GROUP BY tribunal, relator') !== -1) {
      fields = ['tribunal', 'relator', 'n', 'desde'];
      rows = [['TRT8', 'SELMA LUCIA LOPES LEAO', '1874', '2025-01-06']];
    } else if (query.indexOf('coalesce(resultado') !== -1) {
      fields = ['tribunal', 'resultado', 'n'];
      rows = [['TRT8', 'nao_provido', '10800'], ['TRT8', 'nao_identificado', '2695']];
    } else if (query.indexOf('FROM precedente GROUP BY') !== -1) {
      fields = ['tribunal', 'especie', 'n', 'ultima_coleta'];
      rows = [['TST', 'SUM', '1', null]];
    }
    return { ok: true, status: 200, json: async () => ({ fields: fields.map((name) => ({ name })), rows }) };
  };
  const r = res();
  await handler(req({ acao: 'opcoes' }), r);
  const b = r.corpo.acordaos_trt8;
  assert.strictEqual(b.total, 6824);
  assert.deepStrictEqual(b.orgaos.map((o) => o.codigo), ['1ª Turma'], 'so os orgaos da lista viram filtro');
  assert.strictEqual(b.de, '2025-01-06');
  assert.deepStrictEqual(b.relatores.map((x) => x.nome), ['Selma Lucia Lopes Leao']);
  assert.deepStrictEqual(b.resultados.map((x) => x.codigo + ':' + x.total), ['nao_provido:10800', 'nao_identificado:2695']);
});

t('busca unica: sem palavras nao consulta o banco', async () => {
  interno.limparCache();
  const c = falsoFetch({ linhas: [] });
  const r = res();
  await handler(req({ acao: 'contagem', q: '   ', de: '2026-01-01' }), r);
  assert.strictEqual(r.codigo, 200);
  assert.strictEqual(c.neon.length, 0);
  assert.strictEqual(r.corpo.total, 0);
});

t('tela: contagem da busca unica escapa o termo, desliga base sem resultado e marca a base aberta', async () => {
  const ctx = { window: {}, document: {}, sessionStorage: { getItem: () => '' } };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'jurisprudencia-ui.js'), 'utf8'), ctx);
  const ui = ctx.window.JurisprudenciaUI._interno;
  const caixa = { innerHTML: '' };
  const raizFalsa = { querySelector: (sel) => (sel === '#juris-todas' ? caixa : null) };
  const dados = { q: '<b>x</b>', total: 3, de: '2026-01-01', ate: null,
    precedentes: { total: 3, tribunais: [{ codigo: 'TRT08', nome: 'TRT8', total: 3 }] },
    acordaos: [{ tribunal: 'STJ', total: 0 }, { tribunal: 'TJAP', total: 0 }, { tribunal: 'TNU', total: 0 }] };
  ui._raiz(raizFalsa);
  ui.estado.base = '';
  ui.estado.tribunal = 'TRT08';
  ui.mostrarContagem(dados);
  assert.ok(caixa.innerHTML.indexOf('&lt;b&gt;x&lt;/b&gt;') !== -1 && caixa.innerHTML.indexOf('<b>x') === -1);
  assert.ok(/data-base="tjap" disabled/.test(caixa.innerHTML), 'base sem resultado fica desligada');
  assert.ok(/juris-base-atual" data-base="" data-tribunal="TRT08"/.test(caixa.innerHTML), 'tribunal aberto fica marcado');
  assert.ok(caixa.innerHTML.indexOf('acórdãos desde 01/01/2026') !== -1);
});

t('resultado: filtro vira parametro (nunca texto no SQL); "nao identificado" busca resultado vazio; valor estranho e ignorado', async () => {
  interno.limparCache();
  let c = falsoFetch({ linhas: [Object.assign({}, ACORDAO_TJAP, { resultado: 'parcialmente_provido' })] });
  let r = res();
  await handler(req({ base: 'acordaos', tribunal: 'TJAP', q: 'consignado', resultado: 'parcialmente_provido' }), r);
  assert.strictEqual(r.codigo, 200, JSON.stringify(r.corpo));
  let corpo = c.neon[0].corpo;
  assert.ok(/a\.resultado = \$\d+/.test(corpo.query), corpo.query);
  assert.ok(corpo.params.indexOf('parcialmente_provido') !== -1);
  assert.ok(corpo.query.indexOf('parcialmente_provido') === -1, 'o valor nao entra no texto do SQL');
  assert.strictEqual(r.corpo.resultado, 'parcialmente_provido');
  assert.strictEqual(r.corpo.resultados[0].resultado, 'parcialmente_provido');
  assert.strictEqual(r.corpo.resultados[0].resultado_nome, 'Parcialmente provido');

  c = falsoFetch({ linhas: [ACORDAO_TJAP] });
  r = res();
  await handler(req({ base: 'acordaos', tribunal: 'STJ', q: 'juros', resultado: 'nao_identificado' }), r);
  assert.ok(c.neon[0].corpo.query.indexOf('a.resultado IS NULL') !== -1);
  assert.strictEqual(r.corpo.resultados[0].resultado, 'nao_identificado', 'sem resultado no banco = nao identificado');

  c = falsoFetch({ linhas: [ACORDAO_TJAP] });
  r = res();
  await handler(req({ base: 'acordaos', tribunal: 'TNU', q: 'juros', resultado: "provido' OR 1=1 --" }), r);
  assert.strictEqual(r.codigo, 200);
  assert.ok(!/a\.resultado (=|IS NULL)/.test(c.neon[0].corpo.query), 'valor fora da lista nao vira filtro');
  assert.strictEqual(r.corpo.resultado, null);
});

t('resultado: busca unica nao filtra por resultado (como orgao e relator)', async () => {
  interno.limparCache();
  const c = falsoFetch({ linhas: [{ base: 'acordao', tribunal: 'STJ', n: '5' }] });
  const r = res();
  await handler(req({ acao: 'contagem', q: 'juros', resultado: 'provido' }), r);
  assert.strictEqual(r.codigo, 200);
  assert.ok(!/a\.resultado (=|IS NULL)/.test(c.neon[0].corpo.query));
});

t('tela: cartao de acordao mostra o resultado estimado; nao identificado nao aparece; codigo estranho e escapado', async () => {
  const ctx = { window: {}, document: {}, sessionStorage: { getItem: () => '' } };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'jurisprudencia-ui.js'), 'utf8'), ctx);
  const ui = ctx.window.JurisprudenciaUI._interno;
  const base = { id: 'TNU:1', tribunal: 'TNU', classe: 'PUIL', numero: '1', ementa: 'X', tese: '', informacoes_complementares: '', link: null };
  const html = ui.cartaoAcordao(Object.assign({}, base, { resultado: 'nao_provido', resultado_nome: 'Não provido' }));
  assert.ok(html.indexOf('juris-resultado-nao_provido') !== -1 && html.indexOf('Não provido') !== -1, html);
  assert.ok(html.indexOf('confira no inteiro teor') !== -1);
  const semResultado = ui.cartaoAcordao(Object.assign({}, base, { resultado: 'nao_identificado', resultado_nome: 'Não identificado' }));
  assert.ok(semResultado.indexOf('juris-resultado') === -1);
  const estranho = ui.cartaoAcordao(Object.assign({}, base, { resultado: '"><img>', resultado_nome: '<b>' }));
  assert.ok(estranho.indexOf('<img>') === -1 && estranho.indexOf('<b>') === -1, estranho);
  assert.ok(ui.citacaoAcordao(Object.assign({}, base, { resultado: 'provido' }), '09/12/2026').indexOf('rovido') === -1, 'a citacao nao leva a estimativa');
});

t('resultado: so aceita os codigos da lista (nem herdados do objeto)', async () => {
  assert.ok(interno.resultadoPedido('nao_conhecido') === 'nao_conhecido' && interno.resultadoPedido('x') === null && interno.resultadoPedido('toString') === null);
});

t('selecao: varias citacoes na ordem marcada, uma por paragrafo; limite, repeticao e sessao adulterada', async () => {
  const guardado = { v: JSON.stringify([{ tipo: 'a', item: { id: 'STJ:1' } }, { tipo: 'x', item: { id: 2 } }, null, { tipo: 'p' }]) };
  const ctx = { window: {}, sessionStorage: { getItem: () => guardado.v } };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'jurisprudencia-ui.js'), 'utf8'), ctx);
  const ui = ctx.window.JurisprudenciaUI._interno;
  assert.strictEqual(ui.lerMarcados().length, 1, 'so entra item com tipo conhecido e id');
  guardado.v = '{quebrado';
  assert.strictEqual(ui.lerMarcados().length, 0);
  ui.estado.marcados = [];
  const a = { id: 'STJ:9', tribunal: 'STJ', classe: 'REsp', numero: '9', ementa: 'Ementa A', link: 'https://scon.stj.jus.br/a' };
  const p = { id: '7', tribunal: 'STF', especie_nome: 'Tema', numero: '1', tese: 'Tese B', link: 'https://x/b', processos: [] };
  assert.ok(ui.marcar('p', p) && ui.marcar('a', a) && ui.marcar('a', a));
  assert.strictEqual(ui.estado.marcados.length, 2, 'marcar de novo nao repete');
  const texto = ui.textoMarcados(ui.estado.marcados, '09/12/2026');
  assert.strictEqual(texto, ui.textoParaCopiar(p, '09/12/2026') + '\n\n' + ui.citacaoAcordao(a, '09/12/2026'));
  ui.desmarcar('p:7');
  assert.strictEqual(ui.estado.marcados.length, 1);
  for (let i = 0; i < 60; i++) ui.marcar('a', Object.assign({}, a, { id: 'STJ:x' + i }));
  assert.strictEqual(ui.estado.marcados.length, ui.MAX_MARCADOS);
  assert.strictEqual(ui.marcar('a', Object.assign({}, a, { id: 'STJ:outro' })), false);
  const caixa = ui.caixaMarcar('a', 'TJAP:"><img src=x onerror=1>');
  assert.ok(caixa.indexOf('<img') === -1 && caixa.indexOf('&quot;&gt;&lt;img') !== -1, 'id escapado na caixa');
  assert.ok(ui.caixaMarcar('a', 'STJ:9').indexOf(' checked') !== -1 && ui.caixaMarcar('a', 'STJ:nao').indexOf(' checked') === -1);
});

t('pesquisas salvas: guarda base e filtros, repete igual, nao duplica, limite e armazenamento adulterado', async () => {
  const guardado = {};
  const localStorage = { getItem: (k) => (k in guardado ? guardado[k] : null), setItem: (k, v) => { guardado[k] = String(v); } };
  const ctx = { window: {}, document: {}, sessionStorage: { getItem: () => '' }, localStorage, URLSearchParams };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'jurisprudencia-ui.js'), 'utf8'), ctx);
  const ui = ctx.window.JurisprudenciaUI._interno;
  const e = ui.estado;
  // sem pesquisa nao salva
  assert.strictEqual(ui.salvarPesquisa('x').ok, false);
  Object.assign(e, { base: 'tjap', q: 'dano moral', orgao: 'TR', relator: 'FULANO', resultado: 'provido', de: '2026-01-01', ate: '2026-06-30', ordem: 'antigos', vigentes: '1', pagina: 3 });
  const params = ui.paramsDaPesquisa();
  assert.ok(params.indexOf('pagina') === -1, 'a pagina nao entra na pesquisa salva');
  const r = ui.salvarPesquisa('  Dano moral   TR  ');
  assert.ok(r.ok, r.aviso);
  assert.strictEqual(ui.lerSalvas()[0].nome, 'Dano moral TR');
  assert.strictEqual(ui.salvarPesquisa('de novo').ok, false, 'a mesma pesquisa nao entra duas vezes');
  // outra pesquisa e depois volta a salva: tudo igual
  Object.assign(e, { base: 'todas', q: 'outra', orgao: '', relator: '', resultado: '', de: '', ate: '', ordem: '' });
  ui.aplicarParametros(ui.lerSalvas()[0].params);
  assert.deepStrictEqual([e.base, e.q, e.orgao, e.relator, e.resultado, e.de, e.ate, e.ordem, e.vigentes],
    ['tjap', 'dano moral', 'TR', 'FULANO', 'provido', '2026-01-01', '2026-06-30', 'antigos', '1']);
  assert.strictEqual(ui.paramsDaPesquisa(), params);
  // resumo nao mexe no estado atual
  Object.assign(e, { base: '', q: 'Súmula 331', tribunal: 'TST', vigentes: '' });
  const antes = ui.paramsDaPesquisa();
  const resumo = ui.resumoPesquisa(params);
  assert.ok(resumo.indexOf('dano moral') !== -1 && resumo.indexOf('TJAP') !== -1 && resumo.indexOf('Provido') !== -1, resumo);
  assert.strictEqual(ui.paramsDaPesquisa(), antes);
  assert.ok(antes.indexOf('base=precedentes') !== -1 && antes.indexOf('cancelados=1') !== -1, antes);
  // valores estranhos na pesquisa salva voltam ao padrao
  ui.aplicarParametros('base=xyz&resultado=toString&ordem=__proto__&de=2026-99&pagina=999');
  assert.deepStrictEqual([e.base, e.resultado, e.ordem, e.de, e.pagina], ['todas', '', '', '', 50]);
  // apagar
  ui.apagarSalva(ui.lerSalvas()[0].id);
  assert.strictEqual(ui.lerSalvas().length, 0);
  // limite
  for (let i = 0; i < ui.MAX_SALVAS; i++) { Object.assign(e, { base: 'acordaos', q: 'tema ' + i }); assert.ok(ui.salvarPesquisa('').ok); }
  Object.assign(e, { q: 'uma a mais' });
  assert.strictEqual(ui.salvarPesquisa('').ok, false);
  assert.strictEqual(ui.lerSalvas().length, ui.MAX_SALVAS);
  assert.strictEqual(ui.lerSalvas()[0].nome, 'tema ' + (ui.MAX_SALVAS - 1) + ' (acórdãos do STJ)', 'nome sugerido e a mais nova primeiro');
  // armazenamento adulterado
  guardado.juris_pesquisas_salvas = JSON.stringify([{ id: 1, nome: 'x', params: '' }, null, { id: 'a', nome: '<img src=x onerror=1>', params: 'q=x' }]);
  assert.strictEqual(ui.lerSalvas().length, 1);
  guardado.juris_pesquisas_salvas = '{quebrado';
  assert.strictEqual(ui.lerSalvas().length, 0);
});

t('pesquisas salvas: nome escapado na tela', async () => {
  const guardado = { juris_pesquisas_salvas: JSON.stringify([{ id: 'a"><b>', nome: '<img src=x onerror=1>', params: 'q=%3Cscript%3E' }]) };
  const localStorage = { getItem: (k) => guardado[k] || null, setItem: (k, v) => { guardado[k] = v; } };
  const alvo = { innerHTML: '' };
  const ctx = { window: {}, document: {}, sessionStorage: { getItem: () => '' }, localStorage, URLSearchParams };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'jurisprudencia-ui.js'), 'utf8'), ctx);
  const ui = ctx.window.JurisprudenciaUI._interno;
  ui._raiz({ querySelector: (s) => (s === '#juris-salvas' ? alvo : null) });
  ui.mostrarSalvas();
  assert.ok(alvo.innerHTML.indexOf('<img') === -1 && alvo.innerHTML.indexOf('<b>') === -1 && alvo.innerHTML.indexOf('<script') === -1, alvo.innerHTML);
  assert.ok(alvo.innerHTML.indexOf('&lt;img src=x onerror=1&gt;') !== -1);
});

t('banco proprio do TRF1 (junto com o do TRT8): uma consulta por banco na contagem; opcoes dizem que o TRF1 e completo', async () => {
  const URL_TRT8 = 'postgresql://leitor_juris:senha@ep-trt8-9-pooler.c-3.us-east-2.aws.neon.tech/jurisprudencia?sslmode=require';
  const URL_TRF1 = 'postgresql://leitor_juris:senha@ep-trf1-1-pooler.c-3.us-east-2.aws.neon.tech/jurisprudencia?sslmode=require';
  const banco = (n) => n.opc.headers['Neon-Connection-String'];
  interno.limparCache();
  let c = falsoFetch({ sessao: 400 });
  let r = res();
  await handler(req({ acao: 'opcoes' }), r);
  assert.strictEqual(r.corpo.acordaos_trf1.completo, false, 'sem a variavel, o TRF1 continua so previdenciario');
  process.env.JURIS_LEITURA_URL_TRT8 = URL_TRT8;
  process.env.JURIS_LEITURA_URL_TRF1 = URL_TRF1;
  try {
    interno.limparCache();
    c = falsoFetch({ sessao: 400 });
    r = res();
    await handler(req({ acao: 'contagem', q: 'aposentadoria rural' }), r);
    assert.strictEqual(r.codigo, 200, JSON.stringify(r.corpo));
    assert.strictEqual(c.neon.length, 3);
    const doTrf1 = c.neon.find((n) => banco(n) === URL_TRF1);
    assert(doTrf1 && doTrf1.corpo.params.indexOf('{TRF1,TRPAAP}') !== -1, 'as Turmas Recursais PA/AP moram no banco do TRF1: ' + JSON.stringify(doTrf1 && doTrf1.corpo.params));
    assert(!doTrf1.corpo.query.includes('FROM precedente'));

    interno.limparCache();
    c = falsoFetch({ sessao: 400 });
    r = res();
    await handler(req({ base: 'acordaos', tribunal: 'TRF1', q: 'aposentadoria' }), r);
    assert.strictEqual(banco(c.neon[0]), URL_TRF1);

    interno.limparCache();
    c = falsoFetch({ sessao: 400 });
    r = res();
    await handler(req({ acao: 'opcoes' }), r);
    assert.strictEqual(r.corpo.acordaos_trf1.completo, true);
    const daOpcaoTrf1 = c.neon.find((n) => n.corpo.query.includes("tribunal = 'TRF1' GROUP BY 1"));
    assert.strictEqual(banco(daOpcaoTrf1), URL_TRF1);
    assert(daOpcaoTrf1.corpo.query.includes("'trf1_djen_acordaos'"));
  } finally {
    delete process.env.JURIS_LEITURA_URL_TRT8;
    delete process.env.JURIS_LEITURA_URL_TRF1;
    interno.limparCache();
  }
});

t('Turmas Recursais PA/AP: moram no banco do TRF1, data do julgamento, turma por lista, sigla, relator legivel e sem link', async () => {
  const URL_TRF1 = 'postgresql://leitor_juris:senha@ep-trf1-1-pooler.c-3.us-east-2.aws.neon.tech/jurisprudencia?sslmode=require';
  const banco = (n) => n.opc.headers['Neon-Connection-String'];
  assert.strictEqual(interno.urlDoTribunal('TRPAAP'), process.env.JURIS_LEITURA_URL, 'sem o banco do TRF1, fica no principal');
  process.env.JURIS_LEITURA_URL_TRF1 = URL_TRF1;
  try {
    assert.strictEqual(interno.urlDoTribunal('TRPAAP'), URL_TRF1);
    interno.limparCache();
    const linha = {
      tribunal: 'TRPAAP', id_fonte: 'e200cf413d4ea662dde90838aae6f2ef70fd97f8f5a2449977845a20016ce835',
      classe: 'RECURSO CONTRA SENTENÇA DO JUIZADO CÍVEL', numero_processo: '0007019-14.2009.4.01.3901', numero_registro: null,
      orgao_julgador: '2ª Turma Recursal PA/AP', relator: 'JOSÉ AIRTON DE AGUIAR PORTELA', data_julgamento: '2018-04-25',
      data_publicacao: '2018-04-25', ementa: 'PREVIDENCIÁRIO. ADICIONAL DE 25%. RECURSO PROVIDO.', tese_juridica: null, tema: null,
      informacoes_complementares: 'A Turma, por unanimidade, DEU PROVIMENTO.', url_inteiro_teor: 'https://pje2g.trf1.jus.br/x',
      resultado: 'provido', total: '1',
    };
    const c = falsoFetch({ sessao: 400, linhas: [linha] });
    const r = res();
    await handler(req({ base: 'acordaos', tribunal: 'TRPAAP', q: 'adicional', orgao: '2ª Turma Recursal PA/AP', de: '2018-01-01' }), r);
    assert.strictEqual(r.codigo, 200, JSON.stringify(r.corpo));
    assert.strictEqual(banco(c.neon[0]), URL_TRF1);
    const { query, params } = c.neon[0].corpo;
    assert.ok(params.indexOf('TRPAAP') !== -1 && params.indexOf('2ª Turma Recursal PA/AP') !== -1);
    assert.ok(query.indexOf('a.data_julgamento >=') !== -1, 'periodo pela data do julgamento');
    const a = r.corpo.resultados[0];
    assert.strictEqual(a.sigla, 'TR PA/AP');
    assert.strictEqual(a.id, 'TRPAAP:' + linha.id_fonte);
    assert.strictEqual(a.relator, 'José Airton de Aguiar Portela');
    assert.strictEqual(a.link, 'https://jurisprudencia.cjf.jus.br/?documento=' + linha.id_fonte, 'abre o acordao no CJF pelo id, nao a pagina geral do PJe');
    assert.strictEqual(a.link_nome, 'Abrir inteiro teor no CJF');
    assert.strictEqual(interno.montarAcordao(Object.assign({}, linha, { id_fonte: 'x" onclick=1' })).link, null, 'id estranho nao vira link');

    interno.limparCache();
    const c2 = falsoFetch({ sessao: 400, linhas: [] });
    await handler(req({ base: 'acordaos', tribunal: 'TRPAAP', q: 'x', orgao: 'TERCEIRA TURMA' }), res());
    assert.ok(c2.neon[0].corpo.params.indexOf('TERCEIRA TURMA') === -1, 'orgao fora da lista e ignorado');

    interno.limparCache();
    const c3 = falsoFetch({ sessao: 400 });
    const r3 = res();
    await handler(req({ acao: 'opcoes' }), r3);
    const daOpcao = c3.neon.find((n) => n.corpo.query.includes("tribunal = 'TRPAAP' GROUP BY 1"));
    assert.strictEqual(banco(daOpcao), URL_TRF1);
    assert.ok('acordaos_trpaap' in r3.corpo);
  } finally {
    delete process.env.JURIS_LEITURA_URL_TRF1;
    interno.limparCache();
  }
});

t('banco proprio do TRT8: lista, contagem, opcoes e leitura do TRT8 vao para JURIS_LEITURA_URL_TRT8; o resto fica no principal', async () => {
  const URL_TRT8 = 'postgresql://leitor_juris:senha@ep-trt8-9-pooler.c-3.us-east-2.aws.neon.tech/jurisprudencia?sslmode=require';
  process.env.JURIS_LEITURA_URL_TRT8 = URL_TRT8;
  try {
    const banco = (n) => n.opc.headers['Neon-Connection-String'];
    interno.limparCache();
    let c = falsoFetch({ sessao: 400 });
    let r = res();
    await handler(req({ base: 'acordaos', tribunal: 'TRT8', q: 'horas extras' }), r);
    assert.strictEqual(r.codigo, 200, JSON.stringify(r.corpo));
    assert.strictEqual(c.neon.length, 1);
    assert.strictEqual(banco(c.neon[0]), URL_TRT8);
    assert.strictEqual(c.neon[0].url, 'https://api.c-3.us-east-2.aws.neon.tech/sql');

    interno.limparCache();
    c = falsoFetch({ sessao: 400 });
    r = res();
    await handler(req({ base: 'acordaos', tribunal: 'STJ', q: 'juros' }), r);
    assert.strictEqual(banco(c.neon[0]), process.env.JURIS_LEITURA_URL);

    // busca unica: uma consulta por banco; precedentes so no principal; TRT8 so no banco dele
    interno.limparCache();
    c = falsoFetch({ sessao: 400, linhas: [{ base: 'acordao', tribunal: 'TRT8', n: '7' }] });
    r = res();
    await handler(req({ acao: 'contagem', q: 'dano moral' }), r);
    assert.strictEqual(r.codigo, 200, JSON.stringify(r.corpo));
    assert.strictEqual(c.neon.length, 2);
    const doTrt8 = c.neon.find((n) => banco(n) === URL_TRT8);
    const doPrincipal = c.neon.find((n) => banco(n) === process.env.JURIS_LEITURA_URL);
    assert(doTrt8 && doPrincipal);
    assert(!doTrt8.corpo.query.includes('FROM precedente'), 'precedentes nao vao ao banco do TRT8');
    assert(doPrincipal.corpo.query.includes('FROM precedente'));
    assert(doTrt8.corpo.params.indexOf('{TRT8}') !== -1, JSON.stringify(doTrt8.corpo.params));
    assert(!doPrincipal.corpo.params.some((p) => String(p).includes('TRT8')), 'o principal nao conta o TRT8');

    // leitura de um julgado
    const lerJulgado = handler.pesquisa.lerJulgado;
    c = falsoFetch({ sessao: 400 });
    await lerJulgado('TRT8:abc123');
    assert.strictEqual(banco(c.neon[0]), URL_TRT8);
    await lerJulgado('STJ:1');
    assert.strictEqual(banco(c.neon[1]), process.env.JURIS_LEITURA_URL);

    // opcoes: o TRT8 no banco proprio vem marcado como completo (a tela mostra "desde 2014")
    interno.limparCache();
    c = falsoFetch({ sessao: 400, linhas: [{ orgao_julgador: '1ª Turma', n: '5', de: '2014-01-14', ate: '2026-09-17', ultima_coleta: null }] });
    r = res();
    await handler(req({ acao: 'opcoes' }), r);
    assert.strictEqual(r.corpo.acordaos_trt8.completo, true, JSON.stringify(r.corpo.acordaos_trt8));
    assert(c.neon.some((n) => banco(n) === URL_TRT8 && n.corpo.query.includes("tribunal = 'TRT8'")));
    // variavel com nome estranho nao e lida
    assert.strictEqual(interno.urlDoTribunal('TRT8; x'), process.env.JURIS_LEITURA_URL);
  } finally {
    delete process.env.JURIS_LEITURA_URL_TRT8;
    interno.limparCache();
  }
});


t('sentencas do 1o grau: so com JURIS_LEITURA_URL_TJAPS; vara livre, data da publicacao, fora da busca unica', async () => {
  const banco = (n) => n.opc.headers['Neon-Connection-String'];
  // sem a variavel, o tribunal TJAPS nao e aceito (cai no STJ) e as opcoes nao mostram a base
  interno.limparCache();
  let c = falsoFetch({ sessao: 400 });
  let r = res();
  await handler(req({ base: 'acordaos', tribunal: 'TJAPS', q: 'consignado' }), r);
  assert.strictEqual(r.corpo.tribunal, 'STJ');
  interno.limparCache();
  c = falsoFetch({ sessao: 400 });
  r = res();
  await handler(req({ acao: 'opcoes' }), r);
  assert.strictEqual(r.corpo.sentencas_tjap, null);

  const URL_S = 'postgresql://leitor_sentencas:senha@ep-sent-1-pooler.c-3.us-east-2.aws.neon.tech/neondb?sslmode=require';
  process.env.JURIS_LEITURA_URL_TJAPS = URL_S;
  try {
    interno.limparCache();
    c = falsoFetch({ sessao: 400, linhas: [{ tribunal: 'TJAPS', id_fonte: '0001:ab', orgao_julgador: '3ª Vara Cível de Macapá',
      relator: 'Maria da Silva', data_publicacao: '2026-12-09', ementa: 'SENTENÇA ... JULGO PROCEDENTE',
      url_inteiro_teor: 'https://pje.tjap.jus.br/x', resultado: 'procedente', total: '1' }] });
    r = res();
    await handler(req({ base: 'acordaos', tribunal: 'TJAPS', q: 'consignado', orgao: '3ª Vara Cível de Macapá', resultado: 'procedente' }), r);
    assert.strictEqual(r.codigo, 200, JSON.stringify(r.corpo));
    assert.strictEqual(r.corpo.tribunal, 'TJAPS');
    assert.strictEqual(banco(c.neon[0]), URL_S);
    assert(c.neon[0].corpo.params.indexOf('3ª Vara Cível de Macapá') !== -1, 'vara vai como parametro');
    assert(c.neon[0].corpo.params.indexOf('procedente') !== -1);
    assert(c.neon[0].corpo.query.includes('a.data_publicacao'));
    const s0 = r.corpo.resultados[0];
    assert.strictEqual(s0.sentenca, true);
    assert.strictEqual(s0.link_nome, 'Abrir a sentença');
    assert.strictEqual(s0.resultado_nome, 'Procedente');

    // busca unica nao conta sentencas
    interno.limparCache();
    c = falsoFetch({ sessao: 400 });
    r = res();
    await handler(req({ acao: 'contagem', q: 'dano moral' }), r);
    assert(!c.neon.some((n) => banco(n) === URL_S), 'busca unica nao vai ao banco das sentencas');

    // opcoes: varas do proprio banco
    interno.limparCache();
    c = falsoFetch({ sessao: 400, linhas: [{ orgao_julgador: '3ª Vara Cível de Macapá', n: '9', de: '2026-01-02', ate: '2026-12-09', ultima_coleta: null }] });
    r = res();
    await handler(req({ acao: 'opcoes' }), r);
    assert.strictEqual(r.corpo.sentencas_tjap.sentencas, true, JSON.stringify(r.corpo.sentencas_tjap));
    assert.strictEqual(r.corpo.sentencas_tjap.orgaos[0].codigo, '3ª Vara Cível de Macapá');
    assert(c.neon.some((n) => banco(n) === URL_S && n.corpo.query.includes('sentencas_1grau_djen')));

    // leitura de uma sentenca pelo conector
    c = falsoFetch({ sessao: 400 });
    await handler.pesquisa.lerJulgado('TJAPS:0001:ab');
    assert.strictEqual(banco(c.neon[0]), URL_S);

    // Justica Federal no Amapa (TRF1S): mesmo banco das sentencas, sem variavel propria
    interno.limparCache();
    c = falsoFetch({ sessao: 400, linhas: [] });
    r = res();
    await handler(req({ base: 'acordaos', tribunal: 'TRF1S', q: 'aposentadoria' }), r);
    assert.strictEqual(r.corpo.tribunal, 'TRF1S', JSON.stringify(r.corpo));
    assert.strictEqual(banco(c.neon[0]), URL_S);
  } finally {
    delete process.env.JURIS_LEITURA_URL_TJAPS;
    interno.limparCache();
  }
});

(async () => {
  let falhas = 0;
  for (const { nome, fn } of fila) {
    try { await fn(); console.log('ok   ' + nome); } catch (e) { falhas++; console.log('FALHOU ' + nome + '\n  ' + (e && e.stack || e)); }
  }
  if (falhas) { console.log(falhas + ' falha(s)'); process.exit(1); }
  console.log('todos os ' + fila.length + ' testes passaram');
})();
