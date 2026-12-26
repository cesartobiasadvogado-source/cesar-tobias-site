// Roda com: node tests/gastos-ultimos-dias.test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const ler = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r/g, '');
const js = ler('painel-app.js');
const bloco = js.slice(js.indexOf('  var MESES_GASTO'), js.indexOf('  function renderGastos(d)'));
const h = new Function('cardValorCss', 'fmtMoeda', 'esc', 'fmtDataCurta', bloco + '; return gastosTotaisDiasHtml;')((o) => '[' + o.rotulo + '=' + o.valor + ']', (x) => x.toFixed(2), String, String);
const d = { dias: 15, inicio: '2026-12-11', total: 150, anterior: 100, total_escritorio: 50 };
assert(h(d, true).includes('Últimos 15 dias<br>50% a mais que nos 15 dias anteriores=150.00') && h(d, true).includes('Pessoal + escritório=200.00') && !h(d, false).includes('Pessoal'));
assert(h({ ...d, total: 100 }, false).includes('Igual aos 15 dias anteriores'));
assert(ler('api/painel.js').includes("['natureza', 'mes', 'periodo']"), 'o servidor do site precisa repassar o periodo');
assert(!/listar_semana|gastosSemana|periodo=semana/.test(js + ler('lancar.js')), 'a visao da semana saiu');
console.log('todos passaram');
