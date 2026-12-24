// Roda com: node tests/escolha.test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const js = fs.readFileSync(path.join(__dirname, '..', 'painel-app.js'), 'utf8').replace(/\r/g, '');
const norm = /function normalizarBusca[\s\S]*?\n  \}/.exec(js)[0], filtro = /function escolhaFiltrar[\s\S]*?\n  \}/.exec(js)[0];
const filtrar = new Function(norm + '\n' + filtro + '; return escolhaFiltrar;')();
const op = ['0000001 — JOÃO MODELO', '0000002 — MARIA JOANA'].map((texto) => ({ texto }));
assert.deepStrictEqual(filtrar(op, 'modelo joao').map((o) => o.texto), [op[0].texto], 'sem acento e em qualquer ordem');
assert.strictEqual(filtrar(op, '  ').length, 2); assert.strictEqual(filtrar(op, 'xyz').length, 0);
['prazo-form-processo', 'prazo-form-tipo', 'prazo-form-responsavel', 'prazo-form-prioridade', 'tarefa-form-responsavel', 'tarefa-form-prioridade', 'tarefa-form-status', 'tarefa-form-processo',
  'ag-form-tipo', 'ag-form-responsavel', 'ag-form-repetir', 'ag-form-processo',
  'ncontrato-processo', 'ncontrato-tipo', 'ncontrato-periodicidade', 'econtrato-status-contrato', 'econtrato-situacao', 'econtrato-periodicidade', 'ndespesa-processo', 'ndespesa-tipo',
  'ncrec-periodicidade', 'ncrec-forma-pagamento', 'ncrec-status', 'gasto-form-forma', 'gasto-form-cartao',
  'procman-tribunal', 'procficha-edit-tribunal', 'procman-status', 'procficha-edit-status', 'cliente-tipo', 'atos-form-origem', 'atos-form-tipo', 'procman-grau', 'procman-risco', 'procman-sigilo', 'procficha-edit-grau', 'procficha-edit-risco', 'procficha-edit-sigilo'].forEach((id) => assert(new RegExp('<select data-escolha="(auto|busca|botoes)"( data-vazio="[^"]+")? id="' + id + '"').test(js), id));
// nenhum <select> novo fica fora do padrao sem querer: os que seguem como caixa sao filtros e acoes que valem na hora
const caixas = js.split('\n').filter((l) => /'[^']*<select/.test(l) && !/data-escolha/.test(l) && !/filtro/.test(l));
assert(caixas.length <= 6, 'select fora do padrao: ' + caixas.map((l) => l.trim().slice(0, 90)).join(' | '));
console.log('todos passaram');
