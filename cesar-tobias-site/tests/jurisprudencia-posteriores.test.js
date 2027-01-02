// Roda com: node tests/jurisprudencia-posteriores.test.js
// Decisao posterior no mesmo processo (02/01/2027): liga pelo CNJ (ou registro no STJ) o julgado a decisoes publicadas
// depois, no banco certo de cada tribunal; a tela avisa e manda conferir; a pesquisa nunca falha por causa do aviso.
const assert = require('assert'); const vm = require('vm'); const fs = require('fs'); const path = require('path');
process.env.JURIS_LEITURA_URL = 'postgresql://l:s@ep-principal.neon.tech/j';
process.env.JURIS_LEITURA_URL_TRF1 = 'postgresql://l:s@ep-trf1.neon.tech/j';
process.env.JURIS_LEITURA_URL_TRT8 = 'postgresql://l:s@ep-trt8.neon.tech/j';
process.env.JURIS_LEITURA_URL_TJAPS = 'postgresql://l:s@ep-sent.neon.tech/j';
const juris = require('../api/jurisprudencia.js');
const { anexarPosteriores, comPosteriores, chaveDoProcesso, montarAcordao } = juris._interno;

let chamadas = [];
function banco(linhasPorHost) {
  chamadas = [];
  global.fetch = async (url, opc) => {
    const host = /@([^/]+)/.exec(opc.headers['Neon-Connection-String'])[1];
    const corpo = JSON.parse(opc.body);
    chamadas.push({ host, corpo });
    if (linhasPorHost === 'erro') return { ok: false, status: 500, json: async () => ({}) };
    const linhas = (linhasPorHost[host] || []).filter((l) => corpo.params.some((p) => Array.isArray(p) && (p.indexOf(l.numero_processo) !== -1 || p.indexOf(l.numero_registro) !== -1)));
    const campos = ['tribunal', 'id_fonte', 'classe', 'numero_processo', 'numero_registro', 'orgao_julgador', 'data_julgamento', 'data_publicacao', 'url_inteiro_teor', 'resultado'];
    return { ok: true, status: 200, json: async () => ({ fields: campos.map((n) => ({ name: n })), rows: linhas.map((l) => campos.map((c) => (l[c] === undefined ? null : l[c]))) }) };
  };
}
const A = (o) => montarAcordao(Object.assign({ tribunal: 'TJAP', id_fonte: '1', classe: 'Apelação Cível', numero_processo: '6002468-73.2025.8.03.0008', data_publicacao: '2026-09-11', ementa: 'x', resultado: 'provido', url_inteiro_teor: 'https://comunicaapi.pje.jus.br/x' }, o));

(async () => {
  assert.strictEqual(chaveDoProcesso('TJAP', '6002468-73.2025.8.03.0008'), 'CNJ|6002468-73.2025.8.03.0008');
  assert.strictEqual(chaveDoProcesso('TJAP', '123'), null);
  assert.strictEqual(chaveDoProcesso('STJ', '2243851', '202502442021'), 'STJ|202502442021');

  // TJAP: embargos publicados depois aparecem; a propria decisao e as anteriores nao
  banco({ 'ep-principal.neon.tech': [
    { tribunal: 'TJAP', id_fonte: '1', classe: 'Apelação Cível', numero_processo: '6002468-73.2025.8.03.0008', data_publicacao: '2026-09-11', resultado: 'provido' },
    { tribunal: 'TJAP', id_fonte: '0', classe: 'Agravo', numero_processo: '6002468-73.2025.8.03.0008', data_publicacao: '2026-05-01', resultado: 'provido' },
    { tribunal: 'TJAP', id_fonte: '2', classe: 'Embargos de Declaração Cível', numero_processo: '6002468-73.2025.8.03.0008', data_publicacao: '2026-12-04', resultado: 'nao_provido', url_inteiro_teor: 'https://comunicaapi.pje.jus.br/y' },
  ] });
  const itens = [A({}), A({ id_fonte: '9', numero_processo: '0000000-00.2025.8.03.0001' })];
  await anexarPosteriores(itens);
  assert.strictEqual(itens[0].posteriores.length, 1);
  assert.strictEqual(itens[0].posteriores[0].id, 'TJAP:2');
  assert.strictEqual(itens[0].posteriores[0].data, '2026-12-04');
  assert.strictEqual(itens[0].posteriores[0].link, 'https://comunicaapi.pje.jus.br/y');
  assert.ok(!itens[1].posteriores);
  assert.strictEqual(chamadas.length, 1, 'uma ida ao banco');
  assert.ok(/numero_processo = ANY/.test(chamadas[0].corpo.query) && !/ementa/.test(chamadas[0].corpo.query), 'sem ler a ementa');

  // Turma Recursal (banco do TRF1) -> TNU (banco principal); sentenca do TJAP -> acordao do TJAP; STJ pelo registro
  banco({
    'ep-principal.neon.tech': [
      { tribunal: 'TNU', id_fonte: 't1', classe: 'PEDILEF', numero_processo: '1000015-60.2024.4.01.3907', data_publicacao: '2025-03-10', resultado: 'provido' },
      { tribunal: 'TJAP', id_fonte: 'a1', classe: 'Recurso Inominado Cível', numero_processo: '6048156-79.2026.8.03.0001', data_publicacao: '2026-08-01', resultado: 'parcialmente_provido' },
      { tribunal: 'STJ', id_fonte: 's2', classe: 'EDcl no REsp', numero_processo: '2243851', numero_registro: '202502442021', data_julgamento: '2026-08-31', data_publicacao: '2026-09-03', resultado: 'nao_provido' },
    ],
  });
  const tr = montarAcordao({ tribunal: 'TRPAAP', id_fonte: 'a'.repeat(64), classe: 'Recurso Inominado', numero_processo: '1000015-60.2024.4.01.3907', data_publicacao: '2024-11-01', ementa: 'x' });
  const sent = montarAcordao({ tribunal: 'TJAPS', id_fonte: 'x1', classe: 'Procedimento do Juizado', numero_processo: '6048156-79.2026.8.03.0001', data_publicacao: '2026-03-01', ementa: 'x', resultado: 'procedente' });
  const stj = montarAcordao({ tribunal: 'STJ', id_fonte: 's1', classe: 'REsp', numero_processo: '2243851', numero_registro: '202502442021', data_julgamento: '2026-05-11', data_publicacao: '2026-05-14', ementa: 'x' });
  await anexarPosteriores([tr, sent, stj]);
  assert.deepStrictEqual(tr.posteriores.map((d) => d.id), ['TNU:t1']);
  assert.deepStrictEqual(sent.posteriores.map((d) => d.id), ['TJAP:a1']);
  assert.deepStrictEqual(stj.posteriores.map((d) => d.id), ['STJ:s2']);
  assert.deepStrictEqual([...new Set(chamadas.map((c) => c.host))].sort(), ['ep-principal.neon.tech', 'ep-trf1.neon.tech'], 'TNU, TJAP e STJ no principal; TR PA/AP no do TRF1');

  // Banco fora do ar: a pesquisa segue sem o aviso
  banco('erro');
  const resp = await comPosteriores({ resultados: [A({})] });
  assert.strictEqual(resp.posteriores_indisponivel, true);
  assert.ok(!resp.resultados[0].posteriores);

  // Tela: aviso escapado, com data e link; nada quando nao ha
  const fonte = fs.readFileSync(path.join(__dirname, '..', 'jurisprudencia-ui.js'), 'utf8');
  const inicio = fonte.indexOf('  function avisoPosteriores');
  const fim = fonte.indexOf('  function cartaoAcordao');
  const f = new Function('esc', 'fmtData', 'nomeTribunal', 'NOMES_RESULTADO', fonte.slice(inicio, fim) + 'return avisoPosteriores;')(
    (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'), (d) => d.split('-').reverse().join('/'), (t) => t, {});
  assert.strictEqual(f({}), '');
  const h = f({ posteriores: [{ sigla: 'TJAP', classe: '<b>ED</b>', data: '2026-12-04', resultado: 'nao_provido', resultado_nome: 'Não provido', link: 'https://x/y' }], posteriores_total: 2 });
  assert.ok(/Há decisão posterior no mesmo processo/.test(h) && /04\/12\/2026/.test(h) && /Não provido/.test(h) && /https:\/\/x\/y/.test(h), h);
  assert.ok(/&lt;b&gt;ED/.test(h) && !/<b>ED/.test(h));
  assert.ok(/Há mais 1 antes destas/.test(h));
  assert.ok(/depois desta sentença/.test(f({ sentenca: true, posteriores: [{ sigla: 'TJAP', data: '2026-08-01' }] })));
  console.log('posteriores ok');
})().catch((e) => { console.error(e); process.exit(1); });
