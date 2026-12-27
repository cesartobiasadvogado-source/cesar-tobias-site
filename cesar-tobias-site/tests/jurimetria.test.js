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
global.fetch = async (url, opcoes) => {
  const corpo = JSON.parse(opcoes.body);
  pedidosBanco.push({ url, conexao: opcoes.headers['Neon-Connection-String'], query: corpo.query, params: corpo.params });
  return { ok: true, status: 200, json: async () => ({ fields: CAMPOS.map((name) => ({ name })), rows: linhasBanco.map((l) => CAMPOS.map((c) => l[c])) }) };
};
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
  const sql = pedidosBanco[0];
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
  assert.strictEqual(pedidosBanco.length, 1);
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
  let href = 'https://painel.exemplo/painel-jurimetria.html?tribunal=TRF1S&q=bpc';
  const ctx = { window: { location: { get search() { return new URL(href).search; }, get href() { return href; } }, history: { replaceState: (a, b, u) => { href = u; } } },
    URL, URLSearchParams, setTimeout, console, sessionStorage: { getItem: () => 'tok' }, localStorage: { getItem: () => null, setItem() {} },
    fetch: async (u) => { const q = new URL(u, 'https://x').searchParams; pedidosTela.push(Object.fromEntries(q)); return { ok: true, status: 200, json: async () => d }; } };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(dir, 'jurimetria-ui.js'), 'utf8'), ctx);
  const ui = ctx.window.JurimetriaUI;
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

  // Pagina e menu.
  const pagina = fs.readFileSync(path.join(dir, 'painel-jurimetria.html'), 'utf8');
  assert.ok(/PAGINA_ATUAL = "jurimetria"/.test(pagina) && /jurimetria-ui\.js\?v=/.test(pagina) && /jurimetria\.css\?v=/.test(pagina));
  const app = fs.readFileSync(path.join(dir, 'painel-app.js'), 'utf8');
  assert.ok(/jurimetria: htmlJurimetria/.test(app) && /jurimetria: 'processos'/.test(app) && /JurimetriaUI\.montar/.test(app));
  console.log('jurimetria ok');
})().catch((e) => { console.log(e); process.exit(1); });
