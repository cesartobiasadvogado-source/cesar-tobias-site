// Roda com: node tests/aceite-termos-e-cookies.test.js
// Aceite dos termos no cadastro (proxy e tela) e aviso de cookies que so carrega o Google Analytics apos o aceite.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

process.env.DASHBOARD_SECRET = 'segredo-de-teste';
const painel = require('../api/painel.js');
const raiz = path.join(__dirname, '..');
const ler = (f) => fs.readFileSync(path.join(raiz, f), 'utf8');
const cadastro = ler('cadastro-advogado.html');
const termos = ler('termos-de-uso.html');
const cookiesJs = ler('cookies.js');

let falhas = 0;
const fila = [];
function t(nome, fn) { fila.push({ nome, fn }); }
function res() {
  const r = { codigo: null, corpo: null, status(c) { r.codigo = c; return r; }, json(c) { r.corpo = c; return r; } };
  return r;
}

t('criar_tenant repassa o aceite e a versao dos termos para a Lambda', async () => {
  const chamadas = [];
  global.fetch = async (url, opc) => { chamadas.push({ url, opc }); return { status: 200, json: async () => ({ ok: true }) }; };
  await painel({ method: 'POST', query: { acao: 'criar_tenant' }, headers: {}, socket: {},
    body: { nome_advogado: 'Ana', oab_numero: '1', oab_uf: 'AP', codigo_convite: 'X', aceite_termos: true, termos_versao: '2026-12-20' } }, res());
  const corpo = JSON.parse(chamadas[0].opc.body);
  assert.strictEqual(corpo.aceite_termos, true);
  assert.strictEqual(corpo.termos_versao, '2026-12-20');
});

t('aceite que nao e exatamente true vira false no proxy', async () => {
  const chamadas = [];
  global.fetch = async (url, opc) => { chamadas.push({ url, opc }); return { status: 200, json: async () => ({ ok: true }) }; };
  await painel({ method: 'POST', query: { acao: 'criar_tenant' }, headers: {}, socket: {},
    body: { nome_advogado: 'Ana', oab_numero: '1', oab_uf: 'AP', codigo_convite: 'X', aceite_termos: 'true' } }, res());
  assert.strictEqual(JSON.parse(chamadas[0].opc.body).aceite_termos, false);
});

t('tela de cadastro tem a caixa de aceite, bloqueia sem ela e manda a versao', () => {
  assert(cadastro.includes('id="in-aceite-termos"'));
  assert(cadastro.includes('href="/termos-de-uso.html"'));
  assert(cadastro.includes('leia e aceite os termos de uso'));
  assert(/aceite_termos: aceitouTermos, termos_versao: VERSAO_TERMOS/.test(cadastro));
});

t('a versao da tela, da pagina dos termos e da Lambda e a mesma', () => {
  const versaoTela = cadastro.match(/var VERSAO_TERMOS = '([^']+)'/)[1];
  assert(termos.includes('versao dos termos: ' + versaoTela));
  const lambda = path.join(raiz, '..', '..', 'cesar-tobias-lambda', 'tenants.py');
  if (fs.existsSync(lambda)) {
    assert(fs.readFileSync(lambda, 'utf8').includes("VERSAO_TERMOS = '" + versaoTela + "'"), 'versao diferente da Lambda');
  }
});

t('pagina dos termos tem o anexo do acordo de tratamento', () => {
  assert(termos.includes('id="acordo-de-tratamento"'));
  assert(termos.includes('Cláusula 12. Foro.'));
});

t('nenhuma pagina carrega o Google Analytics direto', () => {
  for (const f of fs.readdirSync(raiz).filter((n) => n.endsWith('.html'))) {
    assert(!ler(f).includes('googletagmanager.com/gtag/js'), f + ' ainda carrega o GA sem consentimento');
  }
  for (const f of ['index.html', 'landing.html', 'cadastro-advogado.html', 'privacidade.html', 'salario-maternidade.html']) {
    assert(ler(f).includes('<script src="/cookies.js" defer></script>'), f + ' sem o aviso de cookies');
  }
});

function ambienteCookies(escolha) {
  const adicionados = [];
  const store = escolha ? { vero_cookies: escolha } : {};
  const elementos = {};
  const documento = {
    readyState: 'complete',
    head: { appendChild: (el) => adicionados.push(el) },
    body: { appendChild: (el) => { elementos[el.id] = el; adicionados.push(el); } },
    createElement: () => ({ style: {}, setAttribute() {}, parentNode: { removeChild: (el) => { delete elementos[el.id]; } } }),
    getElementById: (id) => elementos[id] || (elementos['vero-cookies'] && id.startsWith('vero-cookies-') ? (elementos[id] = { }) : null),
    addEventListener() {},
  };
  const janela = { localStorage: { getItem: (k) => store[k] || null, setItem: (k, v) => { store[k] = v; } } };
  const ctx = { window: janela, document: documento };
  janela.document = documento;
  vm.runInNewContext(cookiesJs, ctx);
  return { adicionados, store, elementos, janela };
}

t('sem escolha: mostra o aviso e nao baixa o GA', () => {
  const a = ambienteCookies(null);
  assert(a.elementos['vero-cookies'], 'aviso nao apareceu');
  assert(!a.adicionados.some((el) => String(el.src || '').includes('googletagmanager')));
  a.elementos['vero-cookies-aceitar'].onclick();
  assert.strictEqual(a.store.vero_cookies, 'aceito');
  assert(a.adicionados.some((el) => String(el.src || '').includes('googletagmanager')), 'GA nao carregou apos aceitar');
});

t('recusado: sem aviso e sem GA; aceito: GA sem aviso', () => {
  const r = ambienteCookies('recusado');
  assert(!r.elementos['vero-cookies']);
  assert(!r.adicionados.some((el) => String(el.src || '').includes('googletagmanager')));
  const a = ambienteCookies('aceito');
  assert(!a.elementos['vero-cookies']);
  assert(a.adicionados.some((el) => String(el.src || '').includes('googletagmanager')));
});

t('recusar grava a escolha e nao baixa o GA', () => {
  const a = ambienteCookies(null);
  a.elementos['vero-cookies-recusar'].onclick();
  assert.strictEqual(a.store.vero_cookies, 'recusado');
  assert(!a.adicionados.some((el) => String(el.src || '').includes('googletagmanager')));
});

(async () => {
  for (const { nome, fn } of fila) {
    try { await fn(); console.log('ok  ' + nome); } catch (e) { falhas++; console.log('FALHOU ' + nome + '\n   ' + e.message); }
  }
  if (falhas) { console.log(falhas + ' falha(s)'); process.exit(1); }
})();
