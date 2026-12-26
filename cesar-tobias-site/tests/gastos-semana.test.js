// Roda com: node tests/gastos-semana.test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const ler = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r/g, '');
const js = ler('painel-app.js');
const semanas = js.slice(js.indexOf('  function _gastosSemana('), js.indexOf('  function _gastosMesDeslocado('));
const totais = js.slice(js.indexOf('  var MESES_GASTO'), js.indexOf('  function renderGastos(d)'));
const { s, r, h } = new Function('cardValorCss', 'fmtMoeda', 'esc', '_gastoPad', totais + semanas + '; return { s: _gastosSemana, r: gastosSemanaRotulo, h: gastosTotaisSemanaHtml };')(
  (o) => '[' + o.rotulo + '=' + o.valor + ']', (x) => x.toFixed(2), String, (n) => String(n).padStart(2, '0'));
assert.strictEqual(s('2026-12-27', 0), '2026-12-21'); assert.strictEqual(s('2026-12-21', 0), '2026-12-21');
assert.strictEqual(s('2026-12-21', 1), '2026-12-28'); assert.strictEqual(s('2026-12-28', 1), '2027-01-04'); assert.strictEqual(s('2026-03-02', -1), '2026-02-23');
assert.strictEqual(r('2026-12-21', '2026-12-27'), '21 a 27 de dezembro'); assert.strictEqual(r('2026-12-28', '2027-01-03'), '28 de dezembro a 3 de janeiro');
const d = { semana: '2020-01-06', total: 150, semana_anterior: 100, total_escritorio: 50 };
assert(h(d, true).includes('Gastos da semana<br>50% a mais que na semana anterior=150.00') && h(d, true).includes('Pessoal + escritório=200.00') && !h(d, false).includes('Pessoal'));
assert(h({ ...d, total: 100 }, false).includes('Igual à semana anterior'));
const atual = h({ ...d, semana: s() }, true);
assert(atual.includes('Gastos desta semana=150.00') && !atual.includes('%'), 'semana em andamento nao se compara com semana inteira');
assert(ler('api/painel.js').includes("['natureza', 'mes', 'periodo', 'semana']"), 'o servidor do site precisa repassar a semana');
console.log('todos passaram');
