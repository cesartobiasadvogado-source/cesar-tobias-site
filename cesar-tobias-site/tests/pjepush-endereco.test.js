// Roda com: node tests/pjepush-endereco.test.js
// Testa o card "Movimentacoes do PJe Push" (endereco de encaminhamento) contra um DOM falso minimo.
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const fonte = fs.readFileSync(path.join(__dirname, '..', 'painel-app.js'), 'utf8');
const ini = fonte.indexOf('// PJEPUSH-ENDERECO:inicio');
const fim = fonte.indexOf('// PJEPUSH-ENDERECO:fim');
assert(ini > 0 && fim > ini, 'marcadores nao encontrados');
const codigo = fonte.slice(ini, fim);

function el(id) {
  return {
    id, children: [], value: '', placeholder: '', handlers: {}, _texto: '',
    get textContent() { return this._texto; },
    set textContent(v) { this._texto = String(v); if (v === '') this.children = []; },
    appendChild(c) { this.children.push(c); return c; },
    addEventListener(ev, fn) { this.handlers[ev] = fn; },
    select() { this.selecionado = true; },
  };
}
function montar(resposta, ids = ['conexao-pjepush-endereco', 'conexao-pjepush-aviso', 'conexao-pjepush-passos', 'btn-conexao-pjepush-copiar']) {
  const elementos = {};
  ids.forEach(i => { elementos[i] = el(i); });
  const doc = { getElementById: i => elementos[i] || null, createElement: () => el('li') };
  const chamadas = [];
  const apiGetJson = url => { chamadas.push(url); return resposta instanceof Error ? Promise.reject(resposta) : Promise.resolve(resposta); };
  const copiados = [];
  const navigator = { clipboard: { writeText: t => { copiados.push(t); return Promise.resolve(); } } };
  const ouvirSeExiste = (id, ev, fn) => { const e = elementos[id]; if (e) e.addEventListener(ev, fn); };
  const api = new Function('document', 'apiGetJson', 'navigator', 'ouvirSeExiste',
    codigo + '; return { carregarPjePushEndereco };')(doc, apiGetJson, navigator, ouvirSeExiste);
  return { api, elementos, chamadas, copiados };
}
const flush = () => new Promise(r => setImmediate(r));
const pendentes = [];
const t = (n, f) => pendentes.push([n, f]);

t('mostra o endereco e os passos quando configurado', async () => {
  const c = montar({ configurado: true, endereco: 'avisos+0123456789abcdef@gmail.com' });
  await flush(); await flush();
  assert(c.chamadas[0].includes('acao=pje_push_endereco'));
  assert.strictEqual(c.elementos['conexao-pjepush-endereco'].value, 'avisos+0123456789abcdef@gmail.com');
  assert.strictEqual(c.elementos['conexao-pjepush-passos'].children.length, 4);
  assert.strictEqual(c.elementos['conexao-pjepush-aviso'].textContent, '');
});
t('nao configurado: avisa e nao mostra endereco', async () => {
  const c = montar({ configurado: false, endereco: '' });
  await flush(); await flush();
  assert.strictEqual(c.elementos['conexao-pjepush-endereco'].value, '');
  assert(c.elementos['conexao-pjepush-aviso'].textContent.length > 0);
  assert.strictEqual(c.elementos['conexao-pjepush-passos'].children.length, 0);
});
t('erro de rede: aviso amigavel, sem quebrar', async () => {
  const c = montar(new Error('502'));
  await flush(); await flush();
  assert(c.elementos['conexao-pjepush-aviso'].textContent.includes('Não foi possível'));
});
t('botao copiar usa a area de transferencia', async () => {
  const c = montar({ configurado: true, endereco: 'a+0123456789abcdef@gmail.com' });
  await flush(); await flush();
  await c.elementos['btn-conexao-pjepush-copiar'].handlers.click();
  await flush();
  assert.deepStrictEqual(c.copiados, ['a+0123456789abcdef@gmail.com']);
});
t('sem os elementos na tela (conta do Cesar): nao faz nada nem chama a API', async () => {
  const c = montar({ configurado: true, endereco: 'x' }, []);
  await flush();
  assert.strictEqual(c.chamadas.length, 0);
});

(async () => {
  let falhas = 0;
  for (const [nome, fn] of pendentes) {
    try { await fn(); console.log('ok  ' + nome); } catch (e) { falhas++; console.log('FALHA ' + nome + ': ' + e.message); }
  }
  if (falhas) { console.log(falhas + ' falha(s)'); process.exit(1); }
  console.log('todos os testes passaram');
})();
