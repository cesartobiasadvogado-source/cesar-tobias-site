// Roda com: node tests/jurisprudencia-digitacao.test.js
// Erro de digitacao (02/01/2027): palavra que nao existe nas ementas e trocada pela mais frequente a 1 ou 2 letras;
// so entra quando a pesquisa nao acha nada ou so acha pela busca ampliada. Numeros, siglas e sintaxe ficam como estao.
const assert = require('assert'); const vm = require('vm'); const fs = require('fs'); const path = require('path');
process.env.DASHBOARD_SECRET = 'segredo-de-teste';
process.env.JURIS_LEITURA_URL = 'postgresql://leitor:senha@ep-teste-1-pooler.c-2.us-east-2.aws.neon.tech/j?sslmode=require';
const handler = require('../api/jurisprudencia.js');
const C = require('../api/_corretor-juris.js');
const I = handler._interno;

assert.strictEqual(C.corrigir('periculosidae'), 'periculosidade');
assert.strictEqual(C.corrigir('dano morall'), 'dano moral');
assert.strictEqual(C.corrigir('emprestimo consginado'), 'emprestimo consignado'); // letras trocadas
assert.strictEqual(C.corrigir('aposentdoria por invalidez'), 'aposentadoria por invalidez');
assert.strictEqual(C.corrigir('responsabilidade civil objetiva'), null, 'nada a corrigir');
assert.strictEqual(C.corrigir('indenização por danos morais'), null, 'acento e plural nao sao erro');
assert.strictEqual(C.corrigir('INSS auxílio-doença'), null, 'sigla fica');
assert.strictEqual(C.corrigir('Tema 1474'), null);
assert.strictEqual(C.corrigir('"dano morall"'), null, 'aspas: o advogado quis exato');
assert.strictEqual(C.corrigir('xyzwq'), null, 'sem palavra parecida');
assert.strictEqual(C.distancia('consginado', 'consignado', 2), 1);

(async () => {
  // comCorrecao: zero resultado -> refaz com a palavra certa e avisa
  const vistos = [];
  const falsa = async (q) => { vistos.push(q.q); return q.q === 'dano moral' ? { total: 30, resultados: [] } : { total: 0, resultados: [] }; };
  let r = await I.comCorrecao({ q: 'dano morall' }, falsa);
  assert.deepStrictEqual(vistos, ['dano morall', 'dano moral']);
  assert.strictEqual(r.total, 30);
  assert.deepStrictEqual(r.corrigido, { de: 'dano morall', para: 'dano moral' });
  // achou de primeira (sem ampliar): nao mexe
  vistos.length = 0;
  r = await I.comCorrecao({ q: 'dano morall' }, async (q) => { vistos.push(q.q); return { total: 3 }; });
  assert.deepStrictEqual(vistos, ['dano morall']);
  assert.ok(!r.corrigido);
  // achou so pela busca ampliada: fica com a corrigida se ela achar sem ampliar
  r = await I.comCorrecao({ q: 'dano morall' }, async (q) => (q.q === 'dano moral' ? { total: 30 } : { total: 900, ampliada: { exigidas: 1, de: 2 } }));
  assert.strictEqual(r.total, 30);
  assert.ok(r.corrigido);
  // a corrigida tambem so achou ampliando: fica a original
  r = await I.comCorrecao({ q: 'dano morall' }, async () => ({ total: 900, ampliada: { exigidas: 1, de: 2 } }));
  assert.strictEqual(r.total, 900);
  assert.ok(!r.corrigido);
  // contagem geral: ampliada dentro dos acordaos tambem conta
  assert.ok(I.foiAmpliada({ total: 5, acordaos: [{ tribunal: 'STJ', total: 5, ampliada: { exigidas: 1 } }] }));
  // exata=1 (busca pela peca): nunca corrige
  vistos.length = 0;
  await I.comCorrecao({ q: 'dano morall', exata: '1' }, falsa);
  assert.deepStrictEqual(vistos, ['dano morall']);

  // Tela: aviso da troca, escapado
  const ctx = { window: { location: { search: '', href: 'https://x/painel-jurisprudencia.html' }, history: { replaceState() {} } }, document: {}, URL, URLSearchParams, setTimeout, console,
    sessionStorage: { getItem: () => '' }, localStorage: { getItem: () => null, setItem() {} } };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'jurisprudencia-ui.js'), 'utf8'), ctx);
  const ui = ctx.window.JurisprudenciaUI._interno;
  const html = ui.avisoDaBusca({ corrigido: { de: 'dano morall<b>', para: 'dano moral' } }, true);
  assert.ok(/Nada apareceu para “dano morall&lt;b&gt;”\. Mostrando os resultados para “dano moral”/.test(html), html);
  const alvo = { innerHTML: '' };
  ui._raiz({ querySelector: (s) => (s === '#juris-todas' ? alvo : null) });
  ui.aplicarParametros('q=dano+morall');
  ui.mostrarContagem({ q: 'dano moral', total: 5, corrigido: { de: 'dano morall', para: 'dano moral' }, precedentes: { total: 5, tribunais: [{ codigo: 'STJ', nome: 'STJ', total: 5 }] }, acordaos: [] });
  assert.ok(/Nada apareceu para “dano morall”/.test(alvo.innerHTML), alvo.innerHTML);
  console.log('digitacao ok');
})().catch((e) => { console.error(e); process.exit(1); });
