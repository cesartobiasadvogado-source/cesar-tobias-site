// Roda com: node tests/conexao-google.test.js
// Conexao com o Google: inicio no nosso dominio e pagina publica do aplicativo (verificacao do Google).
const assert = require('assert');
const fs = require('fs');
const path = require('path');

process.env.DASHBOARD_SECRET = 'segredo-de-teste';
const iniciar = require('../api/oauth-iniciar.js');
const ler = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

let falhas = 0;
const fila = [];
function t(nome, fn) { fila.push({ nome, fn }); }
function res() {
  const r = { codigo: null, corpo: null, cab: {}, status(c) { r.codigo = c; return r; }, send(c) { r.corpo = c; return r; }, setHeader(k, v) { r.cab[k] = v; } };
  return r;
}
function lambdaResponde(status, location, texto) {
  const chamadas = [];
  global.fetch = async (url, opc) => {
    chamadas.push({ url, opc });
    return { status, text: async () => texto || '', headers: { get: (h) => (h === 'location' ? location : 'text/html; charset=utf-8') } };
  };
  return chamadas;
}
const pedido = { method: 'GET', query: { tenant_id: 'ap1', signup_token: 'a&b' }, headers: {} };

t('redireciona para o Google sem mostrar o endereco da AWS', async () => {
  const c = lambdaResponde(302, 'https://accounts.google.com/o/oauth2/v2/auth?x=1');
  const r = res();
  await iniciar(pedido, r);
  assert.strictEqual(r.codigo, 302);
  assert.strictEqual(r.cab.Location, 'https://accounts.google.com/o/oauth2/v2/auth?x=1');
  assert.strictEqual(c[0].opc.redirect, 'manual');
  const p = new URL(c[0].url).searchParams;
  assert.strictEqual(p.get('action'), 'oauth_google_iniciar');
  assert.strictEqual(p.get('signup_token'), 'a&b');
});

t('nunca redireciona para outro endereco', async () => {
  for (const destino of ['https://exemplo.com/', 'https://accounts.google.com.exemplo.com/']) {
    lambdaResponde(302, destino);
    const r = res();
    await iniciar(pedido, r);
    assert.strictEqual(r.codigo, 502);
    assert.strictEqual(r.cab.Location, undefined);
  }
});

t('link expirado mostra a pagina da Lambda', async () => {
  lambdaResponde(200, null, 'Link expirado');
  const r = res();
  await iniciar(pedido, r);
  assert.strictEqual(r.codigo, 200);
  assert.strictEqual(r.corpo, 'Link expirado');
});

t('Lambda fora do ar: mensagem clara', async () => {
  global.fetch = async () => { throw new Error('fora'); };
  const r = res();
  await iniciar(pedido, r);
  assert.strictEqual(r.codigo, 502);
});

t('cadastro usa o nosso dominio e nao cita a AWS', () => {
  const x = ler('cadastro-advogado.html');
  assert(x.includes("'/api/oauth-iniciar?tenant_id='") && !x.includes('lambda-url'));
});

t('pagina do aplicativo: nome, uso do Google, privacidade e termos, sem noindex', () => {
  const x = ler('vero-juridico.html');
  for (const trecho of ['Vero Jurídico', 'id="google"', 'href="/privacidade.html"', 'href="/termos-de-uso.html"']) assert(x.includes(trecho), trecho);
  assert(!/noindex/.test(x));
  assert(ler('sitemap.xml').includes('/vero-juridico.html'));
});

t('cadastro, pagina do aplicativo e privacidade citam as mesmas permissoes', () => {
  for (const f of ['cadastro-advogado.html', 'vero-juridico.html', 'privacidade.html']) {
    for (const nome of ['Google Drive', 'Google Agenda', 'Google Tarefas']) assert(ler(f).includes(nome), f + ': ' + nome);
  }
  assert(!ler('privacidade.html').includes('<strong>Gmail</strong>'));
});

(async () => {
  for (const { nome, fn } of fila) {
    try { await fn(); console.log('ok   ' + nome); }
    catch (e) { falhas++; console.log('FALHOU ' + nome + '\n  ' + (e && e.stack || e)); }
  }
  if (falhas) { console.log(falhas + ' falha(s)'); process.exit(1); }
  console.log('todos passaram');
})();
