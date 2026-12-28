// Roda com: node tests/jurisprudencia-tribunais-tela.test.js
// Caixinhas de tribunais (28/12/2026): os marcados vao para o endereco ("tribs"), a contagem da busca geral mostra so
// eles (total refeito na tela) e, com todos marcados, nada muda.
const assert = require('assert'); const vm = require('vm'); const fs = require('fs'); const path = require('path');
const ctx = { window: { location: { search: '', href: 'https://x/painel-jurisprudencia.html' }, history: { replaceState() {} } }, document: {}, URL, URLSearchParams, setTimeout, console,
  sessionStorage: { getItem: () => '' }, localStorage: { getItem: () => null, setItem() {} } };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'jurisprudencia-ui.js'), 'utf8'), ctx);
const ui = ctx.window.JurisprudenciaUI._interno;
const alvo = { innerHTML: '' };
ui._raiz({ querySelector: (s) => (s === '#juris-todas' ? alvo : null) });
const CONTAGEM = { q: 'dano moral', total: 1111,
  precedentes: { total: 111, tribunais: [{ codigo: 'STF', nome: 'STF', total: 10 }, { codigo: 'STJ', nome: 'STJ', total: 100 }, { codigo: 'TJAP', nome: 'TJAP', total: 1 }] },
  acordaos: [{ tribunal: 'STJ', total: 500 }, { tribunal: 'TJAP', total: 300 }, { tribunal: 'TRT8', total: 200 }] };

// endereco: so codigos conhecidos, em ordem fixa
ui.aplicarParametros('q=dano+moral&tribs=TJAP,XYZ,STF');
assert.strictEqual(ui.estado.tribs, 'STF,TJAP');
assert.ok(/tribs=STF%2CTJAP/.test(ui.paramsDaPesquisa()), ui.paramsDaPesquisa());
assert.ok(/só STF, TJAP/.test(ui.resumoPesquisa('q=x&tribs=STF,TJAP')));
ui.mostrarContagem(CONTAGEM);
assert.ok(/311 resultados/.test(alvo.innerHTML), 'total = precedentes STF 10 + TJAP 1 + acordaos TJAP 300: ' + alvo.innerHTML.slice(0, 200));
assert.ok(/em STF, TJAP/.test(alvo.innerHTML));
assert.ok(!/data-base="acordaos"/.test(alvo.innerHTML), 'STJ desmarcado nao aparece');
assert.ok(!/data-base="trt8"/.test(alvo.innerHTML), 'TRT8 desmarcado nao aparece');
assert.ok(/data-base="tjap"/.test(alvo.innerHTML) && /data-tribunal="STF"/.test(alvo.innerHTML));
assert.ok(!/>Todos </.test(alvo.innerHTML), 'sem "Todos" nos precedentes quando ha filtro');

// todos marcados: igual a busca geral de antes
ui.aplicarParametros('q=dano+moral');
assert.strictEqual(ui.estado.tribs, '');
assert.ok(!/tribs=/.test(ui.paramsDaPesquisa()));
ui.mostrarContagem(CONTAGEM);
assert.ok(/1\.111 resultados/.test(alvo.innerHTML) && /em todas as bases/.test(alvo.innerHTML) && /data-base="trt8"/.test(alvo.innerHTML));
// todos marcados a mao: continua sendo tudo (mesma contagem), mas as caixinhas ficam marcadas
ui.aplicarParametros('q=dano+moral&tribs=STF,STJ,TST,TRF1,TRT8,TJAP,TNU,TRPAAP');
assert.strictEqual(ui.estado.tribs.split(',').length, 8);
ui.mostrarContagem(CONTAGEM);
assert.ok(/1\.111 resultados/.test(alvo.innerHTML) && /em todas as bases/.test(alvo.innerHTML));
console.log('tribunais ok');
