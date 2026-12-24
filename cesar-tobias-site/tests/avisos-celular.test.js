// Roda com: node tests/avisos-celular.test.js
// Notificacoes: cifra conferida com o exemplo oficial (RFC 8291, apendice A), rota fechada por segredo e proxy do painel.
const assert = require('assert'), crypto = require('crypto');
process.env.DASHBOARD_SECRET = 'segredo-de-teste';
const avisos = require('../api/avisos-celular.js'), painel = require('../api/painel.js');
const par = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }), jwk = par.privateKey.export({ format: 'jwk' });
const PUBLICA = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64url');
const comChaves = () => { process.env.VAPID_PUBLICA = PUBLICA; process.env.VAPID_PRIVADA = jwk.d; };
const semChaves = () => { delete process.env.VAPID_PUBLICA; delete process.env.VAPID_PRIVADA; };
const celular = crypto.createECDH('prime256v1'); celular.generateKeys();
const INSC = { endpoint: 'https://fcm.googleapis.com/send/1', p256dh: celular.getPublicKey('base64url'), auth: crypto.randomBytes(16).toString('base64url') };
let chamadas, status = 201, falhas = 0;
global.fetch = async (url, o) => { chamadas.push({ url: String(url), o }); if (status === 'cai') throw new Error('x'); return { status, json: async () => ({ ok: true }) }; };
async function chamar(rota, req) {
  chamadas = []; const r = {};
  await rota({ method: 'POST', query: {}, ...req }, { setHeader() {}, status(s) { r.status = s; return this; }, json(d) { r.corpo = d; return this; } }); return r;
}
const enviar = (corpo, segredo) => chamar(avisos, { headers: { 'x-dashboard-secret': segredo === undefined ? 'segredo-de-teste' : segredo }, body: corpo });
const pedir = (corpo) => chamar(painel, { headers: { authorization: 'Bearer tk' }, query: { acao: 'notificacoes' }, body: corpo });
const AVISO = { titulo: 'Oi', texto: 'ação', url: '/painel-inicio.html', tag: 't', validade: 300 };
async function t(n, fn) { try { await fn(); console.log('ok  ' + n); } catch (e) { falhas++; console.log('FALHA ' + n + ': ' + e.message); } }
(async () => {
  await t('cifra igual ao exemplo oficial da RFC 8291', async () => {
    const c = avisos.cifrar('When I grow up, I want to be a watermelon', 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg',
      { privada: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', sal: 'DGv6ra1nlYgDCS1FRnbzlw' });
    assert.strictEqual(c.toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
  });
  await t('sem o segredo certo nada e enviado', async () => {
    comChaves();
    for (const s of ['', 'errado', null]) assert((await enviar({ aviso: AVISO, inscricoes: [INSC] }, s)).status === 401 && chamadas.length === 0);
  });
  await t('sem as chaves na Vercel: 503 na rota e recurso escondido no painel', async () => {
    semChaves();
    assert((await enviar({ aviso: AVISO, inscricoes: [INSC] })).status === 503 && chamadas.length === 0);
    assert.deepStrictEqual((await pedir({ op: 'status' })).corpo, { disponivel: false }); assert(chamadas.length === 0); comChaves();
  });
  await t('envio: assinatura VAPID confere, prazo de validade e sem segredo para fora', async () => {
    const r = await enviar({ aviso: AVISO, inscricoes: [INSC] }); assert.deepStrictEqual(r.corpo, { resultados: [201] });
    const h = chamadas[0].o.headers, [, tk, k] = /^vapid t=(.+), k=(.+)$/.exec(h.Authorization), p = tk.split('.');
    assert(crypto.verify('sha256', Buffer.from(p[0] + '.' + p[1]), { key: par.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(p[2], 'base64url')) && k === PUBLICA);
    const c = JSON.parse(Buffer.from(p[1], 'base64url')), falta = c.exp - Date.now() / 1000;
    assert(c.aud === 'https://fcm.googleapis.com' && falta > 0 && falta <= 86400 && c.sub.startsWith('https://') && h.TTL === '300');
    assert(!JSON.stringify(chamadas[0].o.headers).includes('segredo-de-teste') && !chamadas[0].o.body.includes('Oi'));
  });
  await t('endereco fora da lista nunca e chamado; falha de um nao atrapalha os outros', async () => {
    const ruins = ['https://evil.com/x', 'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.com/', 'https://notpush.apple.com/x', 'https://127.0.0.1/', 'x', undefined].map((endpoint) => ({ ...INSC, endpoint }));
    const r = await enviar({ aviso: AVISO, inscricoes: [...ruins, null, { ...INSC, p256dh: 'x' }, INSC] });
    assert.deepStrictEqual(r.corpo.resultados, [400, 400, 400, 400, 400, 400, 400, 400, 400, 201]); assert(chamadas.length === 1);
    status = 'cai'; assert.deepStrictEqual((await enviar({ aviso: AVISO, inscricoes: [INSC] })).corpo, { resultados: [0] }); status = 201;
  });
  await t('painel: exige sessao, so operacoes conhecidas, e a chave privada nunca sai', async () => {
    status = 200;
    assert((await chamar(painel, { headers: {}, query: { acao: 'notificacoes' }, body: { op: 'status' } })).status === 401);
    assert((await pedir({ op: 'rodada' })).status === 400 && chamadas.length === 0);
    const r = await pedir({ op: 'ligar', ...INSC, resumo: false, prazo_aberto: true, compromissos: false, financeiro: true, falhas: false, noite: true, usuario: 'outro', tenant_id: 'ap2' });
    assert(r.corpo.disponivel === true && r.corpo.chave_publica === PUBLICA && !JSON.stringify(r.corpo).includes(jwk.d));
    assert.deepStrictEqual(JSON.parse(chamadas[0].o.body), { op: 'ligar', ...INSC, resumo: false, prazo_aberto: true, compromissos: false, financeiro: true, falhas: false });
  });
  process.exit(falhas ? 1 : 0);
})();
