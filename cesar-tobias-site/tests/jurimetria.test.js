// Roda com: node tests/jurimetria.test.js
// Aba Jurimetria: calculo no servidor (api/jurisprudencia.js, acao=jurimetria) e tela (jurimetria-ui.js, DOM simulado).
const assert = require('assert'); const vm = require('vm'); const fs = require('fs'); const path = require('path');
const dir = path.join(__dirname, '..');

process.env.DASHBOARD_SECRET = 'x';
process.env.JURIS_LEITURA_URL = 'postgres://u:p@ep-principal.us-east-2.aws.neon.tech/db';
process.env.JURIS_LEITURA_URL_TJAPS = 'postgres://u:p@ep-sentencas.us-east-2.aws.neon.tech/db';
delete process.env.JURIS_LEITURA_URL_TRT8S;

const CAMPOS = ['sem_mes', 'orgao', 'juiz', 'mes', 'resultado', 'n'];
let linhasBanco = [];
const pedidosBanco = [];
let datajudOk = false;
let linhasTempo = [];
let linhasAssuntos = [];
function resposta(campos, linhas) {
  return { ok: true, status: 200, json: async () => ({ fields: campos.map((name) => ({ name })), rows: linhas.map((l) => campos.map((c) => l[c])) }) };
}
global.fetch = async (url, opcoes) => {
  const corpo = JSON.parse(opcoes.body);
  pedidosBanco.push({ url, conexao: opcoes.headers['Neon-Connection-String'], query: corpo.query, params: corpo.params });
  if (/to_regclass/.test(corpo.query)) return resposta(['ok'], [{ ok: datajudOk ? 't' : 'f' }]);
  if (/percentile_cont/.test(corpo.query)) return resposta(['g_orgao', 'g_juiz', 'orgao', 'juiz', 'n_tempo', 'mediana', 'p25', 'p75', 'n_datajud', 'n', 'n_conf', 'n_iguais', 'n_corrigidas'], linhasTempo);
  if (/assunto_codigo AS codigo/.test(corpo.query)) return resposta(['codigo', 'nome', 'n'], linhasAssuntos);
  return resposta(CAMPOS, linhasBanco);
};
const principais = () => pedidosBanco.filter((p) => /GROUPING SETS \(\(f\.orgao, f\.juiz, f\.resultado\)/.test(p.query));
const api = require(path.join(dir, 'api', 'jurisprudencia.js'))._interno;

function vara(orgao, juiz, resultado, n) { return { sem_mes: '1', orgao, juiz, mes: null, resultado, n: String(n) }; }
function mes(m, resultado, n) { return { sem_mes: '0', orgao: null, juiz: null, mes: m, resultado, n: String(n) }; }

(async () => {
  // --- servidor ---
  assert.strictEqual(api.juizValido('Titular da'), null);
  assert.strictEqual(api.juizValido('Substituto Intimado'), null);
  assert.strictEqual(api.juizValido('José e'), null);
  assert.strictEqual(api.juizValido('Pje. Fernando Eduardo Hack'), 'Fernando Eduardo Hack');
  assert.strictEqual(api.juizValido('Alex Lamy de Gouvêa'), 'Alex Lamy de Gouvêa');
  assert.deepStrictEqual(api.intervaloWilson(70, 100), [60, 78]);
  assert.strictEqual(api.intervaloWilson(0, 0), null);

  // Tribunal sem banco ligado: so devolve os disponiveis, sem consultar.
  const semBanco = await api.jurimetria({ tribunal: 'TRT8S' });
  assert.strictEqual(semBanco.tribunal, null);
  assert.deepStrictEqual(semBanco.disponiveis.map((d) => d.codigo), ['TJAPS', 'TRF1S'], 'TRF1S mora no banco do TJAPS');
  assert.strictEqual(pedidosBanco.length, 0);

  linhasBanco = [
    vara('5ª JEF', 'Alex Lamy de Gouvêa', 'procedente', 60), vara('5ª JEF', 'ALEX LAMY DE GOUVEA', 'parcialmente_procedente', 10),
    vara('5ª JEF', 'Alex Lamy de Gouvea', 'improcedente', 30), vara('5ª JEF', 'Titular da', 'improcedente', 5),
    vara('3ª JEF', 'Fernando Eduardo Hack', 'procedente', 9), vara('3ª JEF', 'Fernando Eduardo Hack', 'improcedente', 6),
    vara('3ª JEF', 'Fernando Eduardo Hack', 'homologado', 4), vara('3ª JEF', null, 'extinto', 1),
    mes('2026-01', 'procedente', 40), mes('2026-01', 'improcedente', 20), mes('2026-02', 'procedente', 39),
    mes('2026-02', 'parcialmente_procedente', 10), mes('2026-02', 'improcedente', 21), mes('2026-02', 'homologado', 4), mes('2026-02', 'extinto', 1),
  ];
  const d = await api.jurimetria({ tribunal: 'TRF1S', q: 'benefício assistencial', de: '2026-01-01', ate: 'xx' });
  const sql = principais()[0];
  assert.strictEqual(d.datajud, false, 'sem a tabela do DataJud');
  assert.ok(!/processo_datajud/.test(sql.query), 'sem a tabela, sem juntar');
  assert.strictEqual(d.tipo, 'conhecimento');
  assert.strictEqual(d.tipos.length, 4);
  assert.strictEqual(d.tempo, null);
  assert.ok(/ep-sentencas/.test(sql.conexao), 'TRF1S le o banco das sentencas');
  assert.ok(/GROUPING SETS/.test(sql.query) && /a\.tribunal = \$1/.test(sql.query) && sql.params[0] === 'TRF1S');
  assert.ok(/acordao_busca/.test(sql.query) && sql.params.indexOf('benefício') !== -1, 'tema pela mesma busca da aba (com sinonimos)');
  assert.ok(sql.params.indexOf('2026-01-01') !== -1 && !/data_publicacao <=/.test(sql.query), 'data invalida e ignorada');

  assert.strictEqual(d.resumo.total, 135);
  assert.strictEqual(d.resumo.merito, 130);
  assert.strictEqual(d.resumo.ganho, 89);
  assert.strictEqual(d.resumo.pct, 68);
  assert.deepStrictEqual(d.periodo, { de: '2026-01', ate: '2026-02' });
  const v5 = d.por_vara.find((v) => v.nome === '5ª JEF');
  assert.strictEqual(v5.merito, 105);
  assert.strictEqual(v5.pct, 67);
  const v3 = d.por_vara.find((v) => v.nome === '3ª JEF');
  assert.strictEqual(v3.pct, null, '15 de merito: poucos casos, sem taxa');
  assert.strictEqual(d.por_vara[0].nome, '5ª JEF', 'com taxa vem antes de poucos casos');
  // As tres grafias do mesmo juiz viram uma linha; "Titular da" e o nulo vao para sem_juiz.
  const alex = d.por_juiz.find((j) => /Alex/.test(j.nome));
  assert.strictEqual(alex.total, 100);
  assert.strictEqual(alex.codigo, 'ALEX LAMY DE GOUVEA');
  assert.deepStrictEqual(alex.varas, ['5ª JEF']);
  assert.strictEqual(d.por_juiz.length, 2);
  assert.strictEqual(d.sem_juiz, 6);
  assert.strictEqual(d.por_mes.length, 2);
  assert.strictEqual(d.por_mes[1].pct, 70);

  // Mesmo pedido de novo: vem do cache, sem ir ao banco.
  await api.jurimetria({ tribunal: 'TRF1S', q: 'benefício assistencial', de: '2026-01-01' });
  assert.strictEqual(principais().length, 1);
  api.limparJurimetria();

  // --- 2a etapa: com a tabela do DataJud, tempo ate a sentenca, assunto do CNJ e conferencia do resultado ---
  datajudOk = true;
  api.limparDatajud();
  linhasTempo = [
    { g_orgao: '1', g_juiz: '1', orgao: null, juiz: null, n_tempo: '120', mediana: '210.5', p25: '120', p75: '400', n_datajud: '128', n: '135', n_conf: '100', n_iguais: '93', n_corrigidas: '12' },
    { g_orgao: '0', g_juiz: '1', orgao: '5ª JEF', juiz: null, n_tempo: '95', mediana: '180', p25: '100', p75: '300', n_datajud: '98', n: '100', n_conf: '0', n_iguais: '0' },
    { g_orgao: '1', g_juiz: '0', orgao: null, juiz: 'Alex Lamy de Gouvêa', n_tempo: '55', mediana: '175', p25: '90', p75: '280', n_datajud: '60', n: '60', n_conf: '0', n_iguais: '0' },
    { g_orgao: '1', g_juiz: '0', orgao: null, juiz: 'ALEX LAMY DE GOUVEA', n_tempo: '9', mediana: '500', p25: '1', p75: '900', n_datajud: '9', n: '10', n_conf: '0', n_iguais: '0' },
  ];
  linhasAssuntos = [{ codigo: '11946', nome: 'Benefício Assistencial (Art. 203,V CF/88)', n: '90' }, { codigo: '6114', nome: 'Aposentadoria por Incapacidade Permanente', n: '12' }];
  const antes = pedidosBanco.length;
  const d2 = await api.jurimetria({ tribunal: 'TRF1S', q: 'benefício assistencial', assunto: '11946' });
  const novos = pedidosBanco.slice(antes);
  const principal2 = novos.find((p) => /GROUPING SETS \(\(f\.orgao, f\.juiz, f\.resultado\)/.test(p.query));
  assert.ok(/processo_datajud d2/.test(principal2.query) && principal2.params.indexOf(11946) !== -1, 'filtro de assunto do CNJ');
  const pedAssuntos = novos.find((p) => /assunto_codigo AS codigo/.test(p.query));
  assert.ok(pedAssuntos.params.indexOf(11946) === -1, 'a lista de assuntos nao usa o proprio filtro de assunto');
  assert.strictEqual(d2.datajud, true);
  assert.strictEqual(d2.assunto, 11946);
  assert.deepStrictEqual(d2.tempo, { n: 120, mediana: 211, p25: 120, p75: 400, com_datajud: 128, total: 135, conferidas: 100, pct_confere: 93, corrigidas: 12 });
  // Com o DataJud, o resultado da sentenca usa o julgamento mandado ao CNJ quando e da mesma sentenca.
  assert.ok(/LEFT JOIN processo_datajud d/.test(principal2.query) && /d\.julgamento_data BETWEEN a\.data_publicacao - 20/.test(principal2.query), 'resultado do CNJ');
  assert.ok(principal2.params.indexOf('conhecimento') !== -1 && /THEN 'recurso'/.test(principal2.query), 'tipo padrao: conhecimento, sem recursos');
  assert.strictEqual(d2.tipo, 'conhecimento');
  assert.strictEqual(d2.assuntos[0].codigo, 11946);
  assert.strictEqual(d2.por_vara.find((v) => v.nome === '5ª JEF').tempo.mediana, 180);
  assert.strictEqual(d2.por_juiz.find((j) => /Alex/.test(j.nome)).tempo.mediana, 175, 'grafia com mais medidas');
  // Assunto invalido e ignorado; sem a tabela, o assunto tambem e ignorado.
  const d3 = await api.jurimetria({ tribunal: 'TRF1S', assunto: '1; drop', tipo: 'todos' });
  assert.strictEqual(d3.assunto, null);
  assert.strictEqual(d3.tipo, 'todos');
  assert.ok(/<> 'recurso'/.test(principais().slice(-1)[0].query), 'todos = tudo menos recurso');
  const d5 = await api.jurimetria({ tribunal: 'TRF1S', tipo: 'xx' });
  assert.strictEqual(d5.tipo, 'conhecimento', 'tipo invalido volta ao padrao');
  datajudOk = false;
  api.limparDatajud();
  api.limparJurimetria();
  const d4 = await api.jurimetria({ tribunal: 'TRF1S', assunto: '11946' });
  assert.strictEqual(d4.assunto, null);
  assert.strictEqual(d4.datajud, false);
  api.limparJurimetria();

  // --- tela ---
  function el(id) {
    const ouvintes = {};
    return { id, value: '', checked: false, hidden: false, innerHTML: '', textContent: '', disabled: false,
      addEventListener: (t, f) => { (ouvintes[t] = ouvintes[t] || []).push(f); }, _disparar: (t, ev) => (ouvintes[t] || []).forEach((f) => f(ev)),
      requestSubmit() { this._disparar('submit', { preventDefault() {} }); } };
  }
  const els = {};
  const ouvintesRaiz = {};
  const raiz = { set innerHTML(h) { (h.match(/id="([^"]+)"/g) || []).forEach((m) => { const id = m.slice(4, -1); els[id] = el(id); }); },
    querySelector: (s) => els[s.replace('#', '')] || null, addEventListener: (t, f) => { (ouvintesRaiz[t] = ouvintesRaiz[t] || []).push(f); } };
  const pedidosTela = [];
  let respostaTela = null;
  let href = 'https://painel.exemplo/painel-jurimetria.html?tribunal=TRF1S&q=bpc';
  const ctx = { window: { location: { get search() { return new URL(href).search; }, get href() { return href; } }, history: { replaceState: (a, b, u) => { href = u; } } },
    URL, URLSearchParams, setTimeout, console, sessionStorage: { getItem: () => 'tok' }, localStorage: { getItem: () => null, setItem() {} },
    fetch: async (u) => { const q = new URL(u, 'https://x').searchParams; pedidosTela.push(Object.fromEntries(q)); return { ok: true, status: 200, json: async () => respostaTela || d }; } };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(dir, 'jurimetria-ui.js'), 'utf8'), ctx);
  const ui = ctx.window.JurimetriaUI;
  const calib = ui._interno.htmlCalibracao({ total_registros: 3, fases: { antes_sentenca: { registros: 3, fechados: 2, pendentes: 1,
    faixas: [{ faixa: '60–70%', n: 2, taxa_media: 65, taxa_real: 50 }, { faixa: '0–50%', n: 0 }] }, sentenca: { registros: 0 } } });
  assert.ok(/65%/.test(calib) && /50%/.test(calib) && !calib.includes('0–50%') && !calib.includes('Depois da sentença'));
  assert.ok(/Ainda não há registros/.test(ui._interno.htmlCalibracao({ total_registros: 0, fases: {} })));
  assert.strictEqual(ui._interno.htmlCalibracao({}), '');
  ui.montar(raiz);
  await new Promise((r) => setTimeout(r, 10));
  assert.strictEqual(pedidosTela[0].acao, 'jurimetria');
  assert.strictEqual(pedidosTela[0].tribunal, 'TRF1S');
  assert.strictEqual(pedidosTela[0].q, 'bpc', 'le a analise do endereco');
  let html = els['jm-resultado'].innerHTML;
  assert.ok(/68%/.test(html) && /89 de 130 sentenças de mérito/.test(html), 'card de procedencia com a amostra');
  assert.ok(/poucos casos \(15\)/.test(html), 'vara com menos de 20 de merito nao mostra taxa');
  assert.ok(/Alex Lamy de Gouvêa/.test(html) && /6 sentenças sem o nome do juiz/.test(html));
  // "Ver sentenças" abre a aba Jurisprudencia filtrada (base das sentencas da Justica Federal, tema, vara, periodo).
  const link = /href="(painel-jurisprudencia\.html\?base=sent_trf1[^"]*orgao=5%C2%AA%20JEF[^"]*)"/.exec(html);
  assert.ok(link, 'link da vara para a aba Jurisprudencia');
  assert.ok(/q=benef%C3%ADcio%20assistencial/.test(link[1]) && /de=2026-01-01/.test(link[1]) && /#sec-jurisprudencia$/.test(link[1].replace(/&amp;/g, '&')));
  assert.ok(/relator=ALEX%20LAMY%20DE%20GOUVEA/.test(html), 'link do juiz usa a chave do filtro de juiz');
  assert.ok(!/<script/i.test(html));
  // Comparar: marcar duas varas mostra a tabela lado a lado.
  const mudar = (i, marcado) => ouvintesRaiz.change.forEach((f) => f({ target: { checked: marcado, getAttribute: (a) => (a === 'data-comparar' ? String(i) : null) } }));
  mudar(0, true);
  assert.ok(!/Comparação/.test(els['jm-resultado'].innerHTML), 'uma vara so nao compara');
  mudar(1, true);
  html = els['jm-resultado'].innerHTML;
  assert.ok(/Comparação/.test(html) && /Só procedente/.test(html));
  // Clicar no nome da vara refaz a conta so com ela.
  ouvintesRaiz.click.forEach((f) => f({ target: { id: '', closest: (s) => (s === '[data-vara]' ? { getAttribute: () => '0' } : null) } }));
  await new Promise((r) => setTimeout(r, 10));
  assert.strictEqual(pedidosTela[pedidosTela.length - 1].orgao, '5ª JEF');
  assert.ok(/orgao=5%C2%AA\+JEF|orgao=5%C2%AA%20JEF/.test(href), 'vara escolhida vai para o endereco');
  assert.strictEqual(ui._interno.fmtMes('2026-02'), 'fev/26');
  assert.ok(!els['jm-resultado'].innerHTML.includes('Tempo até a sentença'), 'sem DataJud, sem card de tempo');
  assert.strictEqual(els['jm-assunto-rotulo'].hidden, true, 'sem DataJud, sem filtro de assunto');
  // Com os dados do DataJud: card de tempo, coluna Tempo, filtro de assunto e conferencia.
  assert.strictEqual(ui._interno.fmtTempo(45), '45 dias');
  assert.strictEqual(ui._interno.fmtTempo(211), '7 meses');
  assert.strictEqual(ui._interno.fmtTempo(400), '1 ano e 1 mês');
  respostaTela = Object.assign({}, d2, { orgao: null });
  els['jm-assunto'].value = '11946';
  els['jm-form'].requestSubmit();
  await new Promise((r) => setTimeout(r, 10));
  assert.strictEqual(pedidosTela[pedidosTela.length - 1].assunto, '11946', 'assunto vai no pedido');
  html = els['jm-resultado'].innerHTML;
  assert.ok(/Tempo até a sentença/.test(html) && /7 meses/.test(html) && /entre 4 meses e 1 ano e 1 mês/.test(html), 'card de tempo');
  assert.ok(/>Tempo<\/th>/.test(html) && /6 meses/.test(html), 'coluna de tempo por vara (180 dias)');
  assert.ok(/93% de 100 sentenças de mérito/.test(html), 'conferencia com o CNJ');
  assert.strictEqual(els['jm-assunto-rotulo'].hidden, false);
  assert.ok(/Benefício Assistencial \(Art\. 203,V CF\/88\) \(90\)/.test(els['jm-assunto'].innerHTML));
  assert.ok(/assunto=11946/.test(href), 'assunto vai para o endereco');
  // Tipo de processo: vai no pedido e no endereco; padrao (conhecimento) nao aparece no endereco.
  assert.ok(!/tipo=/.test(href));
  els['jm-tipo'].value = 'criminal';
  els['jm-form'].requestSubmit();
  await new Promise((r) => setTimeout(r, 10));
  assert.strictEqual(pedidosTela[pedidosTela.length - 1].tipo, 'criminal');
  assert.ok(/tipo=criminal/.test(href));
  assert.ok(/12 sentenças tiveram o resultado corrigido/.test(els['jm-resultado'].innerHTML));

  // Ranking com encolhimento: 15/20 (75% bruto) nao passa na frente de 140/200 (70%) com media de 60%.
  const lista = [
    { nome: 'Pequena', ganho: 15, merito: 20, total: 20, pct: 75 },
    { nome: 'Grande', ganho: 140, merito: 200, total: 200, pct: 70 },
    { nome: 'Poucos', ganho: 3, merito: 5, total: 5, pct: null },
  ];
  api.ordenarRanking(lista, 0.6);
  assert.strictEqual(lista[0].nome, 'Grande', 'amostra grande passa na frente da pequena sortuda');
  assert.strictEqual(lista.find((x) => x.nome === 'Pequena').pct_ajustado, 64);
  assert.strictEqual(lista[2].pct_ajustado, null);
  assert.ok(d.por_vara[0].pct_ajustado != null, 'ranking da jurimetria traz a taxa ajustada');

  // Pagina e menu.
  const pagina = fs.readFileSync(path.join(dir, 'painel-jurimetria.html'), 'utf8');
  assert.ok(/PAGINA_ATUAL = "jurimetria"/.test(pagina) && /jurimetria-ui\.js\?v=/.test(pagina) && /jurimetria\.css\?v=/.test(pagina));
  const app = fs.readFileSync(path.join(dir, 'painel-app.js'), 'utf8');
  assert.ok(/jurimetria: htmlJurimetria/.test(app) && /jurimetria: 'processos'/.test(app) && /JurimetriaUI\.montar/.test(app));
  console.log('jurimetria ok');
})().catch((e) => { console.log(e); process.exit(1); });
