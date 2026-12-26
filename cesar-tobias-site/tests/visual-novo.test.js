const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

// Roda o script do <head> de cada pagina do painel com um localStorage simulado.
const raiz = path.join(__dirname, '..');
const paginas = fs.readdirSync(raiz).filter(f => /^painel.*\.html$/.test(f));
assert(paginas.length >= 26);

function abrir(pagina, guardado) {
  const html = fs.readFileSync(path.join(raiz, pagina), 'utf8');
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).find(t => t.includes('painel_tema'));
  const dados = { ...guardado };
  const atributos = {};
  const estilos = {};
  const armazenamento = alvo => ({
    getItem: c => (c in alvo ? alvo[c] : null),
    setItem: (c, v) => { alvo[c] = String(v); },
    removeItem: c => { delete alvo[c]; },
  });
  vm.runInNewContext(script, {
    localStorage: armazenamento(dados),
    sessionStorage: armazenamento({}),
    document: { documentElement: { setAttribute: (c, v) => { atributos[c] = v; }, style: { setProperty: (c, v) => { estilos[c] = v; } } } },
  });
  return { dados, tema: atributos['data-theme'], estilos };
}

for (const pagina of paginas) {
  // primeira abertura com o visual novo: escuro e cores do design, mesmo com preferencia antiga guardada
  const antiga = abrir(pagina, { painel_tema: 'light', painel_cor_accent: '#aa3300', painel_cor_fundo: '#003300', painel_cor_pagina: '#ffffff', painel_sidebar_recolhida: '1' });
  assert.strictEqual(antiga.tema, 'dark', pagina);
  assert.deepStrictEqual(antiga.estilos, {}, pagina);
  assert.strictEqual(antiga.dados.painel_sidebar_recolhida, '1', pagina + ': outras preferencias ficam');

  // depois disso, a escolha da pessoa vale
  const depois = abrir(pagina, { ...antiga.dados, painel_tema: 'light', painel_cor_accent: '#aa3300' });
  assert.strictEqual(depois.tema, 'light', pagina);
  assert.strictEqual(depois.estilos['--accent'], '#aa3300', pagina);
  assert.strictEqual(abrir(pagina, { ...antiga.dados, painel_tema: 'system' }).tema, undefined, pagina);
}
console.log('visual novo: ok');
