// Roda com: node tests/jurisprudencia-pastas.test.js
// Pastas de jurisprudencia do escritorio (02/01/2027): proxy so passa operacao e campos conhecidos; a tela salva os
// marcados na pasta escolhida, mostra, copia e tira; tudo escapado.
const assert = require('assert'); const vm = require('vm'); const fs = require('fs'); const path = require('path');

(async () => {
  // ---- proxy (api/painel.js)
  process.env.DASHBOARD_SECRET = process.env.DASHBOARD_SECRET || 'teste';
  const painel = require('../api/painel.js');
  const chamadas = [];
  const fetchReal = globalThis.fetch;
  globalThis.fetch = (url, o) => { chamadas.push({ url: String(url), corpo: JSON.parse(o.body) }); return Promise.resolve({ status: 200, json: () => Promise.resolve({ ok: 1 }) }); };
  const chamar = async (body, method = 'POST') => {
    const res = { cab: {}, setHeader(k, v) { this.cab[k] = v; }, status(c) { this.codigo = c; return this; }, json(d) { this.dados = d; } };
    await painel({ method, headers: { authorization: 'Bearer SESSAO' }, query: { acao: 'juris_pastas' }, body, socket: {} }, res);
    return res;
  };
  try {
    assert.strictEqual((await chamar({ op: 'listar' }, 'GET')).codigo, 400);
    assert.strictEqual((await chamar({ op: 'apagar_tudo' })).codigo, 400);
    assert.strictEqual(chamadas.length, 0);
    const r = await chamar({ op: 'adicionar', pasta_id: 3, julgado_id: 'STJ:1', dados: { tribunal: 'STJ' }, tenant_id: 'outro', nome: 'n'.repeat(200) });
    assert.strictEqual(r.cab['Cache-Control'], 'no-store');
    assert(chamadas[0].url.includes('action=painel_juris_pastas') && chamadas[0].url.includes('token=SESSAO'));
    assert.deepStrictEqual(Object.keys(chamadas[0].corpo).sort(), ['dados', 'julgado_id', 'nome', 'op', 'pasta_id']);
    assert.strictEqual(chamadas[0].corpo.nome.length, 61);
    await chamar({ op: 'apagar', pasta_id: '3' });
    assert.deepStrictEqual(chamadas[1].corpo, { op: 'apagar' }, 'pasta_id tem de ser numero');
    assert.strictEqual((await chamar({ op: 'adicionar', pasta_id: 1, julgado_id: 'STJ:1', dados: { ementa: 'x'.repeat(50000) } })).codigo, 413);
  } finally { globalThis.fetch = fetchReal; }

  // ---- tela (jurisprudencia-pastas.js)
  const pedidos = [];
  let pastas = [{ id: 7, nome: 'Consumidor', itens: [] }];
  const fetchFalso = async (url, o) => {
    const c = JSON.parse(o.body);
    pedidos.push(c);
    if (c.op === 'adicionar') { pastas[0].itens.unshift({ julgado_id: c.julgado_id, dados: c.dados }); return { ok: true, status: 200, json: async () => ({ ok: true }) }; }
    if (c.op === 'remover') { pastas[0].itens = pastas[0].itens.filter((x) => x.julgado_id !== c.julgado_id); }
    return { ok: true, status: 200, json: async () => ({ pastas }) };
  };
  const ctx = { window: {}, sessionStorage: { getItem: () => 'tok' }, fetch: fetchFalso, setTimeout, console, Promise };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'jurisprudencia-pastas.js'), 'utf8'), ctx);
  const P = ctx.JurisprudenciaPastas;
  const ouvintes = {};
  const alvo = { innerHTML: '', addEventListener: (t, f) => { ouvintes[t] = f; }, querySelector: () => null };
  await P.montar(alvo, { titulo: (m) => m.item.tribunal + ' ' + m.item.numero, citacao: (m) => 'CIT ' + m.item.numero });
  assert.ok(/Consumidor \(0\)/.test(alvo.innerHTML), alvo.innerHTML);
  assert.ok(/juris-pasta-destino/.test(P.htmlSalvarNaPasta()));
  const marcados = [
    { tipo: 'a', item: { id: 'STJ:123', tribunal: 'STJ', classe: 'REsp', numero: '123', ementa: 'Ementa <b>x</b>', link: 'https://scon.stj.jus.br/x', extra: { a: 1 } } },
    { tipo: 'p', item: { id: 10587, tribunal: 'STJ', especie_nome: 'Súmula', numero: '479', tese: 'Fraude', processos: [{ numero: 'REsp 1' }] } },
  ];
  const aviso = await P.salvarMarcados(7, marcados);
  assert.strictEqual(aviso, '2 julgados salvos na pasta “Consumidor”.');
  const adicoes = pedidos.filter((c) => c.op === 'adicionar');
  assert.deepStrictEqual(adicoes.map((c) => c.julgado_id), ['STJ:123', 'PREC:10587']);
  assert.strictEqual(adicoes[0].dados.tipo, 'acordao');
  assert.ok(!('extra' in adicoes[0].dados), 'so campos simples');
  assert.strictEqual(adicoes[1].dados.tipo, 'precedente');
  assert.strictEqual(adicoes[1].dados.processos.length, 1);
  assert.ok(/Consumidor: 2 julgados/.test(alvo.innerHTML), 'pasta abre depois de salvar');
  assert.ok(/Ementa &lt;b&gt;x&lt;\/b&gt;/.test(alvo.innerHTML) && !/<b>x/.test(alvo.innerHTML), 'escapado');
  // tirar da pasta
  ouvintes.click({ target: { closest: (s) => (s === '.juris-pasta-tirar' ? { getAttribute: () => 'STJ:123' } : null) } });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepStrictEqual(pedidos[pedidos.length - 2], { op: 'remover', pasta_id: 7, julgado_id: 'STJ:123' });
  assert.ok(/Consumidor: 1 julgado/.test(alvo.innerHTML), alvo.innerHTML.slice(0, 300));
  // sem a rota no ar: aviso, sem quebrar a aba
  const ctx2 = { window: {}, sessionStorage: { getItem: () => 'tok' }, fetch: async () => ({ ok: false, status: 400, json: async () => ({ erro: 'Acao desconhecida' }) }), setTimeout, console, Promise };
  ctx2.window = ctx2;
  vm.createContext(ctx2);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'jurisprudencia-pastas.js'), 'utf8'), ctx2);
  const alvo2 = { innerHTML: '', addEventListener() {}, querySelector: () => null };
  await ctx2.JurisprudenciaPastas.montar(alvo2, {});
  assert.ok(/não carregaram/.test(alvo2.innerHTML));
  assert.strictEqual(ctx2.JurisprudenciaPastas.htmlSalvarNaPasta(), '');
  console.log('pastas ok');
})().catch((e) => { console.error(e); process.exit(1); });
