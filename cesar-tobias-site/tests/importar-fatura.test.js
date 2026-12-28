// Roda com: node tests/importar-fatura.test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const js = fs.readFileSync(path.join(__dirname, '..', 'painel-app.js'), 'utf8').replace(/\r/g, '');
const corte = (a, b) => js.slice(js.indexOf(a), js.indexOf(b));
const { ler, chave, marcar } = new Function(corte('  // GASTOS:inicio', '  // GASTOS:fim') + corte('  // FATURA:inicio', '  // FATURA:fim') +
  '; return { ler: _faturaLerLinhas, chave: _faturaChave, marcar: _faturaMarcarExistentes };')();
const ok = ler('22/11/2026;Mercado;1.120,50;3;Alimentação;Pessoal\n\n28/11/2026; ZapSign ;39,90;1;Software;escritório');
assert.strictEqual(ok.length, 2);
assert.deepStrictEqual([ok[0].data, ok[0].valor, ok[0].parcelas, ok[0].natureza, ok[1].descricao, ok[1].natureza], ['2026-11-22', 1120.5, 3, 'pessoal', 'ZapSign', 'escritorio']);
for (const l of ['31/11/2026;x;1;1;y;pessoal', '22/13/2026;x;1;1;y;pessoal', '22/11/26;x;1;1;y;pessoal', '22/11/2026;;1;1;y;pessoal', '22/11/2026;x;0;1;y;pessoal', '22/11/2026;x;1;61;y;pessoal', '22/11/2026;x;1;0;y;pessoal', '22/11/2026;x;1;1;y;outro', '22/11/2026;x;1;1;y'])
  assert(ler(l)[0].erro, l);
const uber = ler('17/12/2026;Uber;3,18;1;T;pessoal\n17/12/2026;Uber;3,18;1;T;pessoal\n17/12/2026;Uber;3,18;1;T;escritorio');
assert.deepStrictEqual(marcar(uber, [chave('pessoal', '2026-12-17', 'uber', 3.18)]).map((i) => i.existe), [true, false, false]);
console.log('todos passaram');
