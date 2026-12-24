// Roda com: node tests/caixa-selecao.test.js
// Nenhuma caixa de selecao do painel volta ao visual padrao do navegador, nem as criadas sem classe.
const fs = require('fs'), path = require('path'), assert = require('assert');
const css = fs.readFileSync(path.join(__dirname, '..', 'painel.css'), 'utf8');
const regra = /\nselect:not\(\[multiple\]\) \{([^}]*)\}/.exec(css.replace(/\r/g, ''));
assert(regra && /appearance: none/.test(regra[1]) && /background-image: url\([^)]*svg[\s\S]*!important/.test(regra[1]) && /border-radius: 10px !important/.test(regra[1]));
console.log('ok');
