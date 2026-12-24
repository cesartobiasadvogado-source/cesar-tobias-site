// Roda com: node tests/janela-formulario.test.js -- janela com formulario nao fecha com clique fora
const fs = require('fs'), path = require('path'), assert = require('assert');
const js = fs.readFileSync(path.join(__dirname, '..', 'painel-app.js'), 'utf8').replace(/\r/g, '');
const bloco = js.slice(js.indexOf('// JANELA-FORMULARIO:inicio'), js.indexOf('// JANELA-FORMULARIO:fim'));
const ouvintes = {};
const campo = { id: 'x', readOnly: false, nextElementSibling: null, getClientRects: () => [1] };
const janela = (campos) => { const o = { classList: { contains: (c) => c === 'modal-overlay' }, querySelectorAll: () => campos, firstElementChild: null, getClientRects: () => [1] }; o.closest = () => o; return o; };
let abertas = [];
new Function('window', 'document', bloco + '; protegerJanelasComFormulario();')({ addEventListener: (t, f, c) => { assert.strictEqual(c, true); ouvintes[t] = f; } }, { querySelectorAll: () => abertas });
const disparar = (tipo, alvo, extra) => { let barrou = false; ouvintes[tipo](Object.assign({ target: alvo, stopImmediatePropagation: () => { barrou = true; }, preventDefault() {} }, extra)); return barrou; };
const form = janela([campo]), aviso = janela([]), busca = janela([{ ...campo, id: 'modal-drill-busca-input' }]);
assert(disparar('click', form), 'formulario fica'); assert(!disparar('click', aviso), 'janela sem campos fecha'); assert(!disparar('click', busca), 'so busca: fecha');
assert(!disparar('keydown', form, { key: 'Escape' }), 'Esc fecha se nada foi mexido');
disparar('input', form); assert(disparar('keydown', form, { key: 'Escape' }), 'Esc nao descarta o que foi digitado');
console.log('todos passaram');
