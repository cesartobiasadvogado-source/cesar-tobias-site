// Roda com: node tests/app-instalavel.test.js
// App instalavel (manifesto e icones) e "Manter conectado": a credencial do aparelho so existe no cookie HttpOnly.
const fs = require('fs'), path = require('path'), assert = require('assert');
process.env.DASHBOARD_SECRET = 'segredo-de-teste';
const painel = require('../api/painel.js');
const raiz = path.join(__dirname, '..'), ler = (f) => fs.readFileSync(path.join(raiz, f), 'utf8');
const CRED = 'ap1:' + 'a'.repeat(16) + '.' + 'b'.repeat(64);
let chamadas, resposta, falhas = 0;
global.fetch = async (url, opcoes) => { chamadas.push({ url, opcoes, corpo: JSON.parse((opcoes && opcoes.body) || '{}') }); return { status: resposta.status, json: async () => ({ ...resposta.corpo }) }; };
async function chamar(acao, req, status, corpo) {
  chamadas = []; resposta = { status: status || 200, corpo: corpo || { ok: true } }; const r = { cab: {} };
  const res = { setHeader: (k, v) => { r.cab[k] = v; }, status(s) { r.status = s; return this; }, json(d) { r.corpo = d; return this; } };
  await painel({ method: 'POST', headers: {}, body: {}, ...req, query: { acao } }, res); return r;
}
async function t(n, fn) { try { await fn(); console.log('ok  ' + n); } catch (e) { falhas++; console.log('FALHA ' + n + ': ' + e.message); } }
const COM = { headers: { cookie: 'x=1; vj_aparelho=' + encodeURIComponent(CRED) } };
const limpa = (c) => /^vj_aparelho=; /.test(c) && /Max-Age=0;/.test(c);
(async () => {
  for (const acao of ['login', 'login_tenant']) {
    await t(acao + ': credencial vai para cookie seguro e some do corpo', async () => {
      const r = await chamar(acao, { body: { usuario: 'ana', senha: 's', manter: true, aparelho: 'iPhone' } }, 200, { token: 'tk', credencial_aparelho: CRED });
      const c = r.cab['Set-Cookie'];
      ['vj_aparelho=' + encodeURIComponent(CRED), 'Path=/api/painel', 'Max-Age=2592000', 'HttpOnly', 'Secure', 'SameSite=Strict'].forEach((x) => assert(c.includes(x), x));
      assert(!JSON.stringify(r.corpo).includes('b'.repeat(64)) && r.corpo.aparelho_conectado === true && r.corpo.token === 'tk');
      assert(chamadas[0].corpo.manter === true && chamadas[0].corpo.aparelho === 'iPhone');
    });
    await t(acao + ': sem manter (ou com o backend antigo) nao conecta e limpa o cookie anterior', async () => {
      const r = await chamar(acao, { body: { usuario: 'ana', senha: 's', manter: 'true' } }, 200, { token: 'tk' });
      assert(chamadas[0].corpo.manter === false && r.corpo.aparelho_conectado === false && limpa(r.cab['Set-Cookie']));
    });
    await t(acao + ': senha errada nao mexe no cookie', async () => {
      assert(!(await chamar(acao, { body: {} }, 401, { erro: 'x' })).cab['Set-Cookie']);
    });
  }
  await t('retomar usa so o cookie, no corpo e nunca na URL, e renova o prazo', async () => {
    const r = await chamar('sessao_retomar', COM, 200, { ok: true, token: 'novo' });
    assert(r.status === 200 && r.corpo.token === 'novo' && r.cab['Set-Cookie'].includes('Max-Age=2592000'));
    assert(chamadas[0].corpo.op === 'retomar' && chamadas[0].corpo.credencial === CRED && !chamadas[0].url.includes('bbbb'));
  });
  await t('retomar sem cookie nem chama o servidor; por GET e recusado', async () => {
    assert((await chamar('sessao_retomar', { body: { credencial: CRED } })).status === 401 && chamadas.length === 0);
    assert((await chamar('sessao_retomar', { ...COM, method: 'GET' })).status === 405 && chamadas.length === 0);
  });
  await t('retomar recusado limpa o cookie; servidor fora do ar NAO limpa', async () => {
    assert(limpa((await chamar('sessao_retomar', COM, 401)).cab['Set-Cookie']));
    assert(!(await chamar('sessao_retomar', COM, 500)).cab['Set-Cookie']);
  });
  await t('sair limpa o cookie sempre e encerra sessao e aparelho no servidor', async () => {
    const r = await chamar('sessao_sair', { headers: { ...COM.headers, authorization: 'Bearer tk' } }, 500);
    assert(limpa(r.cab['Set-Cookie']) && chamadas[0].corpo.op === 'sair' && chamadas[0].corpo.credencial === CRED && chamadas[0].url.includes('token=tk'));
  });
  await t('aparelhos exige sessao e so aceita as operacoes conhecidas', async () => {
    assert((await chamar('aparelhos', { ...COM, body: { op: 'listar' } })).status === 401);
    const h = { authorization: 'Bearer tk' };
    assert((await chamar('aparelhos', { headers: h, body: { op: 'retomar' } })).status === 400 && chamadas.length === 0);
    assert((await chamar('aparelhos', { headers: h, body: { op: 'encerrar', id: 'z' } })).status === 200 && chamadas[0].corpo.id === 'z');
  });
  await t('manifesto: tela cheia, so o painel, e icones no tamanho declarado', async () => {
    const m = JSON.parse(ler('painel.webmanifest'));
    assert(m.display === 'standalone' && m.scope === '/painel' && m.start_url.startsWith(m.scope));
    m.icons.forEach((i) => { const b = fs.readFileSync(path.join(raiz, i.src)); assert.strictEqual(b.readUInt32BE(16) + 'x' + b.readUInt32BE(20), i.sizes); });
    assert(m.icons.some((i) => i.purpose === 'maskable'));
  });
  await t('todas as paginas do painel tem manifesto, icone, opcao de manter e menu de aparelhos', async () => {
    const paginas = fs.readdirSync(raiz).filter((f) => /^painel.*\.html$/.test(f));
    assert(paginas.length >= 26);
    paginas.forEach((f) => ['/painel.webmanifest', '/icone-app-180.png', 'id="gate-manter"', 'id="hdr-btn-aparelhos"', "localStorage.getItem('painel_manter_conectado')"].forEach((x) => assert(ler(f).includes(x), f + ': ' + x)));
  });
  await t('service worker so recebe notificacao: nao intercepta paginas nem guarda dado de cliente no aparelho', async () => {
    const eventos = [...ler('painel-sw.js').matchAll(/addEventListener\('(\w+)'/g)].map((m) => m[1]).sort();
    assert.deepStrictEqual(eventos, ['activate', 'install', 'notificationclick', 'push']);
    assert(!/caches\b|indexedDB|importScripts/.test(ler('painel-sw.js')));
  });
  process.exit(falhas ? 1 : 0);
})();
