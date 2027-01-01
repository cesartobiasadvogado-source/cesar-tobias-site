// Roda com: node tests/prazo-desfazer.test.js
// Prazo marcado como cumprido sem querer: botao Desfazer na lista unificada, no detalhe
// e na ficha do processo, reabrindo so aquele prazo (cumprido:false, sem escopo de serie).
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const fonte = fs.readFileSync(path.join(__dirname, '..', 'painel-app.js'), 'utf8').replace(/\r\n/g, '\n');

let falhas = 0;
function t(nome, fn) { try { fn(); console.log('ok  ' + nome); } catch (e) { falhas++; console.log('FALHA ' + nome + ': ' + e.message); } }
async function ta(nome, fn) { try { await fn(); console.log('ok  ' + nome); } catch (e) { falhas++; console.log('FALHA ' + nome + ': ' + e.message); } }

function contar(trecho) { return fonte.split(trecho).length - 1; }

t('botao Desfazer aparece na lista unificada e no detalhe do prazo cumprido', () => {
  assert.strictEqual(contar('data-pz-desfazer="'), 2); // item da lista + detalhe
  assert(fonte.includes("acao = '<button type=\"button\" class=\"pz-btn\" data-pz-desfazer=\"'"));
  assert(fonte.includes("(pz.cumprido ? '<button type=\"button\" class=\"pz-btn\" data-pz-desfazer=\"'"));
});

t('botao Desfazer aparece na ficha do processo quando o prazo esta cumprido', () => {
  assert.strictEqual(contar('data-prazo-desfazer="'), 1);
  assert(fonte.includes('Desfazer (reabrir prazo)'));
});

t('os cliques dos dois lugares chamam reabrirPrazo e recarregam a lista', () => {
  assert(fonte.includes("container.querySelectorAll('[data-pz-desfazer]')"));
  assert(fonte.includes('reabrirPrazo(pz, btn, carregar)'));
  assert(fonte.includes("listaEl.querySelectorAll('[data-prazo-desfazer]')"));
  assert(fonte.includes('reabrirPrazo(pz, btn, carregarPrazosFicha)'));
});

t('reabrir pede confirmacao simples e avisa do Google Tasks em prazo automatico', () => {
  assert(fonte.includes('Reabrir este prazo? Ele volta a aparecer como pendente.'));
  assert(fonte.includes('Google Tasks'));
  assert(fonte.includes("titulo: 'Reabrir prazo'"));
});

// Extrai a funcao real do painel e roda com confirmacao/API simuladas.
function carregarReabrirPrazo(confirmou, chamadas) {
  const ini = fonte.indexOf('function reabrirPrazo(pz, btn, aoTerminar)');
  assert(ini >= 0, 'reabrirPrazo nao encontrada');
  const fim = fonte.indexOf('\n  // Substitui o alert()', ini);
  const trecho = fonte.slice(ini, fim);
  const confirmarModal = (msg, opcoes) => { chamadas.confirmacao = { msg, opcoes }; return Promise.resolve(confirmou); };
  const apiPostJson = (url, corpo) => { chamadas.api.push({ url, corpo }); return Promise.resolve({}); };
  const mostrarAviso = (msg) => { chamadas.aviso = msg; };
  return eval(trecho + '; reabrirPrazo');
}

(async () => {
  await ta('cumprido -> desfazer -> pendente: chama prazo_atualizar com cumprido:false, so este prazo', async () => {
    const chamadas = { api: [] };
    const reabrirPrazo = carregarReabrirPrazo(true, chamadas);
    const pz = { id: 42, titulo: 'Defesa admnistrativa - Marcia Andrade', cumprido: true, serie_id: 7, origem: 'manual' };
    let recarregou = false;
    reabrirPrazo(pz, { disabled: false }, () => { recarregou = true; });
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(chamadas.api.length, 1);
    assert.strictEqual(chamadas.api[0].url, '/api/painel?acao=prazo_atualizar');
    assert.deepStrictEqual(chamadas.api[0].corpo, { id: 42, cumprido: false }); // sem escopo: nao mexe na serie
    assert.strictEqual(recarregou, true);
    assert(!chamadas.confirmacao.msg.includes('Google Tasks')); // manual: sem aviso extra
  });

  await ta('prazo automatico avisa que a tarefa do Google Tasks nao reabre sozinha', async () => {
    const chamadas = { api: [] };
    const reabrirPrazo = carregarReabrirPrazo(true, chamadas);
    reabrirPrazo({ id: 9, cumprido: true, origem: 'djen' }, null, () => {});
    await new Promise((r) => setTimeout(r, 10));
    assert(chamadas.confirmacao.msg.includes('Google Tasks'));
    assert.deepStrictEqual(chamadas.api[0].corpo, { id: 9, cumprido: false });
  });

  await ta('cancelar a confirmacao nao chama a API', async () => {
    const chamadas = { api: [] };
    const reabrirPrazo = carregarReabrirPrazo(false, chamadas);
    reabrirPrazo({ id: 42, cumprido: true, origem: 'manual' }, null, () => { throw new Error('nao devia recarregar'); });
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(chamadas.api.length, 0);
  });

  if (falhas) { console.log('\n' + falhas + ' falha(s)'); process.exit(1); }
  console.log('\ntudo ok');
})();
