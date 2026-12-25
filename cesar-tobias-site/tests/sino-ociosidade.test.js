// Roda com: node tests/sino-ociosidade.test.js
// Sino: a atualizacao automatica (que consulta o banco) so acontece com a aba visivel e o painel em uso.
// Uma aba esquecida aberta nao pode manter o banco (Neon, plano gratuito) acordado a noite inteira.
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const fonte = fs.readFileSync(path.join(__dirname, '..', 'painel-app.js'), 'utf8').replace(/\r\n/g, '\n');
const bloco = fonte.slice(fonte.indexOf('// FUSO:inicio'), fonte.indexOf('// FUSO:fim')) + fonte.slice(fonte.indexOf('// SINO:inicio'), fonte.indexOf('// SINO:fim'));
assert(bloco.length > 100, 'bloco do sino nao encontrado');

let falhas = 0;
async function t(nome, fn) { try { await fn(); console.log('ok  ' + nome); } catch (e) { falhas++; console.log('FALHA ' + nome + ': ' + e.message); } }
const tick = () => new Promise(r => setTimeout(r, 5));
const MIN = 60 * 1000;

// sino novo com relogio, documento e setInterval de mentira; conta quantas vezes o servidor foi consultado
function criar() {
  const relogio = { agora: Date.UTC(2026, 11, 3, 23, 0, 0) };
  const DataFalsa = function () { return new Date(relogio.agora); };
  DataFalsa.now = () => relogio.agora;
  const ouvintes = {};
  const timers = [];
  const lista = { innerHTML: '', addEventListener() {} };
  const badge = { textContent: '', className: '', classList: { add() {}, remove() {} } };
  const doc = {
    hidden: false,
    addEventListener(tipo, fn) { (ouvintes[tipo] = ouvintes[tipo] || []).push(fn); },
    getElementById(id) { return { 'hdr-avisos-lista': lista, 'hdr-avisos-badge': badge, 'hdr-btn-avisos': { addEventListener() {} } }[id] || null; },
  };
  let rodadas = 0;
  const api = new Function('esc', 'fmtDataProcesso', '_fmtISOData', 'localStorage', 'document', 'apiGetJson', 'apiPostJson', 'apiPost',
    'escopoDoPrazo', 'confirmarModal', 'mostrarAviso', 'setInterval', 'Date',
    bloco + '\nreturn { carregar: carregarAvisosHeader, deve: _sinoDeveAtualizarSozinho, ATUALIZAR: SINO_ATUALIZAR_MS, OCIOSO: SINO_OCIOSO_MS };')(
    x => String(x), i => i, d => d.toISOString().slice(0, 10),
    { getItem: () => null, setItem() {} }, doc,
    url => { if (url.indexOf('acao=avisos_listar') !== -1) rodadas++; return Promise.resolve({}); },
    () => Promise.resolve({}), () => Promise.resolve({ ok: true }), () => Promise.resolve({}), () => Promise.resolve(true), () => {},
    (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    DataFalsa);
  return {
    api, doc, relogio, timers,
    rodadas: () => rodadas,
    disparar(tipo) { (ouvintes[tipo] || []).forEach(fn => fn({})); },
    ouvintes,
    // avanca o relogio minuto a minuto, rodando o setInterval como o navegador faria
    async passar(minutos) {
      for (let i = 0; i < minutos; i++) {
        relogio.agora += MIN;
        timers.forEach(x => { if (x.ms === MIN) x.fn(); });
        await tick();
      }
    },
  };
}

(async () => {
  await t('regra pura: aba oculta nunca atualiza; ociosa ha mais de 10 min nao atualiza; senao so depois de 5 min', async () => {
    const { api } = criar();
    const agora = 100 * MIN;
    assert.strictEqual(api.deve(agora, agora, 0, true), false, 'aba oculta');
    assert.strictEqual(api.deve(agora, agora - 11 * MIN, 0, false), false, 'ociosa');
    assert.strictEqual(api.deve(agora, agora - 9 * MIN, agora - 6 * MIN, false), true, 'em uso e dado velho');
    assert.strictEqual(api.deve(agora, agora, agora - 4 * MIN, false), false, 'dado ainda novo');
    assert.strictEqual(api.OCIOSO, 10 * MIN);
    assert.strictEqual(api.ATUALIZAR, 5 * MIN);
  });

  await t('o relogio do sino so confere a cada 1 minuto (nao chama o servidor sozinho)', async () => {
    const s = criar(); s.api.carregar(); await tick();
    assert.strictEqual(s.timers.length, 1);
    assert.strictEqual(s.timers[0].ms, MIN);
    assert.strictEqual(s.rodadas(), 1);
  });

  await t('aba visivel mas ninguem mexe: para de consultar o banco depois de 10 min (noite inteira = so as primeiras)', async () => {
    const s = criar(); s.api.carregar(); await tick();
    await s.passar(4 * 60); // 4 horas sem uso
    // carga inicial + no maximo 2 rodadas (minutos 5 e 10) antes de parar
    assert(s.rodadas() <= 3, 'rodadas: ' + s.rodadas());
    const antes = s.rodadas();
    await s.passar(60);
    assert.strictEqual(s.rodadas(), antes, 'continuou consultando com o painel parado');
  });

  await t('painel em uso: continua atualizando a cada 5 minutos', async () => {
    const s = criar(); s.api.carregar(); await tick();
    for (let i = 0; i < 30; i++) { s.disparar('mousemove'); await s.passar(1); }
    assert(s.rodadas() >= 6 && s.rodadas() <= 7, 'rodadas: ' + s.rodadas());
  });

  await t('depois de ocioso, o primeiro uso traz os dados de novo na hora (uma vez so)', async () => {
    const s = criar(); s.api.carregar(); await tick();
    await s.passar(60);
    const antes = s.rodadas();
    s.disparar('mousemove'); await tick();
    s.disparar('keydown'); await tick();
    s.disparar('mousemove'); await tick();
    assert.strictEqual(s.rodadas(), antes + 1);
  });

  await t('aba oculta nao consulta; ao voltar a ficar visivel atualiza se os dados estao velhos', async () => {
    const s = criar(); s.api.carregar(); await tick();
    s.doc.hidden = true;
    await s.passar(30);
    assert.strictEqual(s.rodadas(), 1);
    s.doc.hidden = false;
    s.disparar('visibilitychange'); await tick();
    assert.strictEqual(s.rodadas(), 2);
  });

  await t('os ouvintes de uso sao registrados uma vez so, mesmo carregando o sino varias vezes', async () => {
    const s = criar(); s.api.carregar(); await tick();
    s.relogio.agora += 2 * MIN; s.api.carregar(); await tick();
    assert.strictEqual(s.ouvintes.mousemove.length, 1);
    assert.strictEqual(s.ouvintes.visibilitychange.length, 1);
    assert.strictEqual(s.timers.length, 1);
  });

  if (falhas) { console.log('\n' + falhas + ' falha(s)'); process.exit(1); }
  console.log('\ntudo ok');
})();
