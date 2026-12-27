const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const app = fs.readFileSync(path.join(__dirname, '..', 'painel-app.js'), 'utf8').replace(/\r\n/g, '\n');

function trecho(de, ate) {
  const a = app.indexOf(de);
  const b = app.indexOf(ate, a);
  assert.ok(a >= 0 && b > a, de);
  return app.slice(a, b);
}

const regras = trecho('  var AVISO_RECURSO_INDISPONIVEL', '  function renderPainel');
function carregar(token) {
  const sessionStorage = { getItem: () => token };
  return new Function('sessionStorage', regras + 'return { ehOutroEscritorio, linkIndisponivel, PAGINAS_SO_ESCRITORIO_PRINCIPAL };')(sessionStorage);
}

test('so a sessao "escritorio:sessao" e tratada como outro escritorio', () => {
  assert.strictEqual(carregar('ap0000:abc').ehOutroEscritorio(), true);
  assert.strictEqual(carregar('sessaoclassica').ehOutroEscritorio(), false);
  assert.strictEqual(carregar(null).ehOutroEscritorio(), false);
});

test('o menu esconde as telas indisponiveis e mantem as que funcionam', () => {
  const r = carregar('ap0000:abc');
  const menu = fs.readFileSync(path.join(__dirname, '..', 'painel-inicio.html'), 'utf8');
  const links = [...menu.matchAll(/class="nav-item[^"]*"[^>]*href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(links.filter(r.linkIndisponivel).map((l) => l.split('#')).map((p) => p.join('#')).sort(), [
    'painel-audiencias.html#sec-audiencias',
    'painel-automacoes.html#sec-propostas',
    'painel-financeiro-antigo.html#sec-notificacao-extrajudicial',
    'painel-padrao-operacional.html#sec-padrao-operacional',
    'painel-procuracao-contrato.html#sec-contrato',
  ]);
  assert.strictEqual(r.linkIndisponivel('painel-automacoes.html#sec-automacoes'), false);
  assert.strictEqual(r.linkIndisponivel('painel-financeiro-antigo.html#sec-cadastro-cliente'), false);
});

function cartoes(outroEscritorio) {
  const codigo = trecho('    var htmlAutomacoes = ', '    var htmlPadraoOperacional = ');
  const html = new Function('perms', 'outroEscritorio', codigo + 'return htmlAutomacoes;')(['automacoes', 'financeiro'], outroEscritorio);
  assert.strictEqual((html.match(/<div/g) || []).length, (html.match(/<\/div>/g) || []).length);
  return [...html.matchAll(/data-tipo="([^"]+)"/g)].map((m) => m[1]);
}

test('os cartoes de automacao que dariam erro somem so para outro escritorio', () => {
  const todos = cartoes(false);
  const outro = cartoes(true);
  const escondidos = ['resumo_pje', 'gerar_residencia', 'gerar_hipossuficiencia', 'gerar_recibo', 'relatorio_fechamento'];
  escondidos.forEach((t) => assert.ok(todos.includes(t), t));
  assert.deepStrictEqual(outro, todos.filter((t) => !escondidos.includes(t)));
  assert.ok(outro.includes('verificar_pje'));
});
