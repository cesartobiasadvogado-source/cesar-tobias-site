// Roda com: node tests/jurisprudencia-sinonimos.test.js
// Sinonimos juridicos, singular/plural e segunda tentativa da pesquisa de jurisprudencia (api/_busca-juris.js e o uso
// em api/jurisprudencia.js, api/mcp.js e jurisprudencia-ui.js). Nada toca banco de verdade: o fetch e falso.
const assert = require('assert');
const vm = require('vm');
const fs = require('fs');
const path = require('path');

process.env.DASHBOARD_SECRET = 'segredo-de-teste';
process.env.JURIS_LEITURA_URL = 'postgresql://leitor_juris:senha@ep-teste-123-pooler.c-2.us-east-2.aws.neon.tech/jurisprudencia?sslmode=require';
const busca = require('../api/_busca-juris.js');
const { pesquisa } = require('../api/jurisprudencia.js');
const mcp = require('../api/mcp.js')._interno;

const fila = [];
function t(nome, fn) { fila.push({ nome, fn }); }

// Banco falso: cada pedido passa por "responder(query, params)", que devolve as linhas.
function falsoBanco(responder) {
  const chamadas = [];
  global.fetch = async (url, opc) => {
    const corpo = JSON.parse(opc.body);
    chamadas.push(corpo);
    const linhas = responder(corpo.query, corpo.params) || [];
    const campos = linhas.length ? Object.keys(linhas[0]) : ['id'];
    return { ok: true, status: 200, json: async () => ({ fields: campos.map((n) => ({ name: n })), rows: linhas.map((l) => campos.map((c) => l[c])) }) };
  };
  return chamadas;
}
const PREC = (id, achadas) => ({ id: String(id), tribunal: 'STF', especie: 'RG', numero: String(id), questao: null, tese: 'Tese ' + id,
  situacao: 'Trânsito em julgado', orgao_julgador: null, data_julgamento: null, atualizado_em: null,
  url_fonte: 'https://pangeabnp.pdpj.jus.br/pesquisa/?nr=27&orgao=STF&tipo=RG', extras: null, total: '3', achadas: String(achadas) });
const ACORD = (id) => ({ tribunal: 'STJ', id_fonte: id, classe: 'REsp', numero_processo: '1', numero_registro: '202300000001',
  orgao_julgador: 'PRIMEIRA TURMA', relator: 'X', data_julgamento: '2026-10-01', data_publicacao: null, ementa: 'BENEFÍCIO ASSISTENCIAL.',
  tese_juridica: null, tema: null, informacoes_complementares: null, url_inteiro_teor: null, resultado: null, total: '2' });

t('plural: as duas formas de cada palavra (o radical do Postgres muda com o plural sem acento)', () => {
  assert.deepStrictEqual(busca.formas('empréstimo'), ['empréstimo', 'empréstimos']);
  assert.deepStrictEqual(busca.formas('empréstimos'), ['empréstimos', 'empréstimo']);
  assert.deepStrictEqual(busca.formas('cartões'), ['cartões', 'cartão']);
  assert.deepStrictEqual(busca.formas('moral'), ['moral', 'morais']);
  assert.deepStrictEqual(busca.formas('valores'), ['valores', 'valor', 'valore']);
  // sigla em maiusculas e palavra singular que termina em s ficam como estao
  assert.deepStrictEqual(busca.formas('LOAS'), ['LOAS']);
  assert.deepStrictEqual(busca.formas('ônus'), ['ônus']);
  assert.deepStrictEqual(busca.formas('país'), ['país']);
  assert.deepStrictEqual(busca.formas('per'), ['per']);
});

t('sinonimos: casam sem acento, sem palavra vazia e no plural; a expressao mais longa ganha', () => {
  const p = busca.planoDaBusca('Benefício de Prestação Continuada deficiência');
  assert.strictEqual(p.unidades.length, 2);
  assert.deepStrictEqual(p.unidades[0].sinonimos, ['benefício assistencial', 'amparo assistencial', 'amparo social', 'LOAS', 'BPC']);
  assert.strictEqual(busca.planoDaBusca('cartões de ponto').unidades[0].rotulo, 'cartão de ponto');
  assert.ok(busca.planoDaBusca('exoneracao dos alimentos').unidades[0].sinonimos.indexOf('cancelamento de pensão alimentícia') !== -1);
  assert.strictEqual(busca.planoDaBusca('loas').unidades[0].sinonimos.indexOf('LOAS'), -1, 'nao repete o que foi digitado');
  // o mesmo grupo duas vezes vira uma unidade so
  assert.strictEqual(busca.planoDaBusca('BPC LOAS idoso').unidades.length, 2);
  assert.deepStrictEqual(busca.sinonimosUsados(busca.planoDaBusca('moléstia grave')), [{ digitado: 'moléstia grave', tambem: ['doença grave'] }]);
});

t('sintaxe do websearch (aspas, OR, -palavra) fica como antes, sem sinonimos nem 2a tentativa', () => {
  ['"dano moral" banco', 'consignado OR cartão', 'consignado -cartão'].forEach((q) => {
    const p = busca.planoDaBusca(q);
    assert.strictEqual(p.websearch, true, q);
    assert.deepStrictEqual(busca.niveis(p), []);
    const params = [];
    assert.strictEqual(busca.sqlTsquery(q, params), "websearch_to_tsquery('portuguese', public.f_unaccent($1))");
    assert.deepStrictEqual(params, [q]);
  });
});

t('niveis da 2a tentativa: de n-1 para baixo, nunca menos da metade nem menos de 2', () => {
  assert.deepStrictEqual(busca.niveis(busca.planoDaBusca('isenção imposto de renda moléstia grave aposentado')), [3, 2]);
  assert.deepStrictEqual(busca.niveis(busca.planoDaBusca('desconto indevido benefício previdenciário empréstimo consignado dano moral')), [5, 4, 3]);
  assert.deepStrictEqual(busca.niveis(busca.planoDaBusca('exoneração alimentos')), []);
  assert.deepStrictEqual(busca.niveis(busca.planoDaBusca('juros')), []);
});

t('SQL: so parametros (nada do termo no texto), cada forma uma vez, "pelo menos k" por combinacao', () => {
  const params = [];
  const sql = busca.sqlTsquery("horas extras'; DROP TABLE acordao; ponto", params, 2);
  assert.ok(!/DROP|acordao;/.test(sql));
  assert.ok(params.indexOf('DROP') !== -1);
  assert.strictEqual(new Set(params.map((p) => p.toLowerCase())).size, params.length, 'forma repetida reaproveita o parametro');
  assert.ok(!/SELECT/.test(sql), 'sem subconsulta');
  assert.ok(/\) \|\| \(/.test(sql), sql.slice(0, 80));
});

t('precedentes: poucos com todas as palavras completa com uma a menos, todas primeiro e marcadas', async () => {
  const ch = falsoBanco((q) => {
    if (/ AS m, count\(\*\) AS n /.test(q)) return [{ tribunal: 'STJ', m: '5', n: '2' }, { tribunal: 'STF', m: '4', n: '1' }, { tribunal: 'STJ', m: '3', n: '9' }];
    return [PREC(640, 5), PREC(369, 5), PREC(27, 4)];
  });
  const r = await pesquisa.buscar({ q: 'benefício de prestação continuada deficiência renda per capita', vigentes: '1' });
  assert.deepStrictEqual(r.ampliada, { exigidas: 4, de: 5, com_todas: 2 });
  const lista = ch[1].query;
  assert.ok(lista.indexOf('ORDER BY achadas DESC, ts_rank_cd(p.busca, bq.q) DESC') !== -1, lista);
  assert.ok(lista.indexOf("coalesce(p.situacao, '') !~* '^cancelad'") !== -1);
  assert.deepStrictEqual(r.resultados.map((p) => p.todas_as_palavras), [true, true, false]);
  assert.strictEqual(r.sinonimos[0].digitado, 'benefício de prestação continuada');
});

t('precedentes: com 5 ou mais com todas as palavras nao amplia; nenhum com todas desce ate juntar 5', async () => {
  let ch = falsoBanco((q) => (/ AS m, count/.test(q) ? [{ tribunal: 'STJ', m: '3', n: '6' }] : [PREC(1, 3)]));
  let r = await pesquisa.buscar({ q: 'isenção imposto de renda moléstia grave', vigentes: '1' });
  assert.strictEqual(r.ampliada, null);
  assert.ok(ch[1].query.indexOf('achadas') === -1, 'sem ampliar nao calcula as unidades achadas');
  ch = falsoBanco((q) => (/ AS m, count/.test(q) ? [{ tribunal: 'STJ', m: '5', n: '2' }, { tribunal: 'STJ', m: '4', n: '3' }, { tribunal: 'STJ', m: '3', n: '40' }] : [PREC(1, 5)]));
  r = await pesquisa.buscar({ q: 'desconto indevido benefício previdenciário empréstimo consignado dano moral', vigentes: '1' });
  assert.deepStrictEqual(r.ampliada, { exigidas: 4, de: 6, com_todas: 0 });
  // busca pela peca (exata=1): pesquisa de antes, uma consulta so
  ch = falsoBanco(() => [PREC(1, 5)]);
  r = await pesquisa.buscar({ q: 'desconto indevido benefício previdenciário', exata: '1' });
  assert.strictEqual(ch.length, 1);
  assert.ok(ch[0].query.indexOf("websearch_to_tsquery('portuguese', public.f_unaccent($1))") !== -1);
});

t('acordaos: zero com todas as palavras tenta de novo com o nivel mais alto que tem algum, e avisa', async () => {
  let listas = 0;
  const ch = falsoBanco((q) => {
    if (/ AS nivel, count/.test(q)) return [{ nivel: '5', n: '0' }, { nivel: '4', n: '2' }, { nivel: '3', n: '30' }];
    listas++;
    return listas === 1 ? [] : [ACORD('a'), ACORD('b')];
  });
  const r = await pesquisa.buscarAcordaos({ q: 'benefício de prestação continuada deficiência renda per capita', tribunal: 'STJ', orgao: 'PRIMEIRA TURMA' });
  assert.strictEqual(r.total, 2);
  assert.deepStrictEqual(r.ampliada, { exigidas: 4, de: 5, com_todas: 0 });
  assert.strictEqual(ch.length, 3);
  // a decisao ignora orgao, relator e resultado (igual a busca unica); a lista final usa o orgao
  assert.ok(ch[1].query.indexOf('a.orgao_julgador') === -1, ch[1].query.slice(0, 200));
  assert.ok(ch[2].query.indexOf('a.orgao_julgador = $') !== -1);
  assert.ok(ch[2].query.indexOf(') || (') !== -1);
  assert.ok(!/\(SELECT /.test(ch[2].query.split('WHERE')[1].split('ORDER BY')[0]), 'pesquisa solta, sem subconsulta (o planejador estima)');
  // achou com todas: nao ha segunda ida
  const ch2 = falsoBanco(() => [ACORD('a')]);
  const r2 = await pesquisa.buscarAcordaos({ q: 'benefício de prestação continuada deficiência renda per capita', tribunal: 'STJ' });
  assert.strictEqual(ch2.length, 1);
  assert.strictEqual(r2.ampliada, null);
});

t('busca unica: precedentes pela decisao, acordaos zerados com nivel proprio e contagem marcada', async () => {
  const ch = falsoBanco((q, p) => {
    if (/ AS m, count/.test(q)) return [{ tribunal: 'STF', m: '4', n: '1' }, { tribunal: 'STJ', m: '5', n: '1' }];
    if (/'acordao' AS base/.test(q)) return [{ base: 'acordao', tribunal: 'TNU', n: '17' }];
    if (/ AS nivel, count/.test(q)) return p[0] === 'STJ' ? [{ nivel: '5', n: '0' }, { nivel: '4', n: '7' }, { nivel: '3', n: '40' }] : [{ nivel: '5', n: '0' }, { nivel: '4', n: '0' }, { nivel: '3', n: '0' }];
    return [];
  });
  const r = await pesquisa.contarTodas({ q: 'benefício de prestação continuada deficiência renda per capita', vigentes: '1' });
  assert.strictEqual(r.precedentes.total, 2);
  assert.deepStrictEqual(r.precedentes.ampliada, { exigidas: 4, de: 5, com_todas: 1 });
  const stj = r.acordaos.find((a) => a.tribunal === 'STJ');
  assert.deepStrictEqual(stj, { tribunal: 'STJ', total: 7, ampliada: { exigidas: 4, de: 5, com_todas: 0 } });
  assert.deepStrictEqual(r.acordaos.find((a) => a.tribunal === 'TNU'), { tribunal: 'TNU', total: 17 });
  assert.strictEqual(r.acordaos.find((a) => a.tribunal === 'TJAP').total, 0);
  assert.strictEqual(r.total, 26);
  assert.ok(!ch.some((c) => /'precedente' AS base/.test(c.query)), 'precedentes contados uma vez so (pela decisao)');
});

t('conector: avisa sinonimos e busca ampliada; precedente com parte das palavras e marcado', async () => {
  falsoBanco((q) => {
    if (/ AS m, count/.test(q)) return [{ tribunal: 'STF', m: '4', n: '1' }, { tribunal: 'STJ', m: '5', n: '1' }];
    return [PREC(640, 5), PREC(27, 4)];
  });
  const r = await mcp.chamarFerramenta('pesquisar_precedentes', { termo: 'benefício de prestação continuada deficiência renda per capita' });
  const txt = r.content[0].text;
  assert.ok(txt.indexOf('só 1 com todas as palavras') !== -1, txt.slice(0, 300));
  assert.ok(txt.indexOf('"benefício de prestação continuada" também como "benefício assistencial"') !== -1);
  assert.ok(txt.indexOf('(não tem todas as palavras da pesquisa)') !== -1);
});

t('tela: aviso da busca escapa o texto, diz quantas partes foram exigidas e marca a contagem com *', () => {
  const ctx = { window: {}, document: {}, sessionStorage: { getItem: () => '' } };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'jurisprudencia-ui.js'), 'utf8'), ctx);
  const ui = ctx.window.JurisprudenciaUI._interno;
  const html = ui.avisoDaBusca({ ampliada: { exigidas: 4, de: 5, com_todas: 0 }, sinonimos: [{ digitado: '<b>bpc</b>', tambem: ['LOAS'] }] }, true);
  assert.ok(html.indexOf('Nenhum acórdão tinha todas as palavras') !== -1 && html.indexOf('pelo menos 4 das 5') !== -1, html);
  assert.ok(html.indexOf('&lt;b&gt;') !== -1 && html.indexOf('<b>bpc') === -1);
  assert.strictEqual(ui.avisoDaBusca({}, false), '');
  const card = ui.cartao({ id: 1, tribunal: 'STF', especie_nome: 'Repercussão geral', numero: '27', tese: 't', link: 'https://x', todas_as_palavras: false });
  assert.ok(card.indexOf('Parte das palavras') !== -1);
  // destaque pelas palavras dos sinonimos
  ui.definirDestaque('bpc', ['benefício', 'assistencial']);
  assert.ok(ui.destacar('BENEFÍCIO ASSISTENCIAL ao idoso').indexOf('<mark class="juris-destaque">ASSISTENCIAL</mark>') !== -1);
  const caixa = { innerHTML: '' };
  ui._raiz({ querySelector: (sel) => (sel === '#juris-todas' ? caixa : null) });
  ui.estado.base = 'todas';
  ui.mostrarContagem({ q: 'x', total: 7, precedentes: { total: 0, tribunais: [] },
    acordaos: [{ tribunal: 'STJ', total: 7, ampliada: { exigidas: 2, de: 3, com_todas: 0 } }, { tribunal: 'TJAP', total: 0 }] });
  assert.ok(caixa.innerHTML.indexOf('7*</strong>') !== -1 && caixa.innerHTML.indexOf('* Busca ampliada') !== -1, caixa.innerHTML);
});

(async () => {
  let falhas = 0;
  for (const { nome, fn } of fila) {
    try { await fn(); console.log('ok   ' + nome); } catch (e) { falhas++; console.log('FALHOU ' + nome + '\n  ' + (e && e.stack || e)); }
  }
  if (falhas) { console.log(falhas + ' falha(s)'); process.exit(1); }
  console.log('todos os ' + fila.length + ' testes passaram');
})();
