// Roda com: node tests/gastos-totais.test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const js = fs.readFileSync(path.join(__dirname, '..', 'painel-app.js'), 'utf8').replace(/\r/g, '');
const bloco = js.slice(js.indexOf('var MESES_GASTO'), js.indexOf('function renderGastos(d)'));
const { v, h } = new Function('cardValorCss', 'fmtMoeda', 'esc', bloco + '; return { v: gastosVariacao, h: gastosTotaisHtml };')((o) => '[' + o.rotulo + '=' + o.valor + ']', (x) => x.toFixed(2), String);
assert.strictEqual(v(112, 100, 'novembro'), '12% a mais que em novembro'); assert.strictEqual(v(50, 100, 'novembro'), '50% a menos que em novembro');
assert.strictEqual(v(100, 100, 'maio'), 'Igual a maio'); assert.strictEqual(v(100, 0, 'maio'), ''); assert.strictEqual(v(0, 100, 'maio'), '');
const d = { mes: '2026-01', total: 10, comprometido_futuro: 5, total_escritorio: 0.2, comparacao: { mes_anterior: 20, ano: 10, media: 10, meses: 1 } };
assert(h(d, true).includes('50% a menos que em dezembro') && h(d, true).includes('Pessoal + escritório=10.20') && !h(d, false).includes('Pessoal'));
assert(h({ mes: '2026-05', total: 1, comprometido_futuro: 0 }, true).includes('Gastos de maio=1.00'), 'servidor antigo ou falha: so os dois totais de antes');
console.log('todos passaram');
