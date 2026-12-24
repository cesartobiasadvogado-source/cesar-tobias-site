// Envia notificacoes (Web Push) para os celulares. So a Lambda chama, com o mesmo X-Dashboard-Secret das outras rotas.
// Fica aqui porque a cifra exigida (RFC 8291/8188) e a assinatura VAPID (RFC 8292) ja vem prontas no crypto do Node.
// Variaveis na Vercel: VAPID_PUBLICA e VAPID_PRIVADA (base64url). Sem elas a rota responde 503 e a tela esconde o recurso.
const crypto = require('crypto');

const HOSTS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)$/;
const CONTATO = 'https://www.cesartobias.adv.br';
const MAX_INSCRICOES = 500;

const b64u = (dado) => Buffer.from(dado).toString('base64url');
const hmac = (chave, dado) => crypto.createHmac('sha256', chave).update(dado).digest();

// So servicos de push conhecidos: esta funcao faz uma chamada para o endereco recebido.
function destinoValido(endpoint) {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port && !u.username && HOSTS.test(u.hostname);
  } catch (e) { return false; }
}

// RFC 8291. `fixos` existe so para conferir com o exemplo oficial nos testes.
function cifrar(texto, p256dh, auth, fixos) {
  const publicaDoCelular = Buffer.from(p256dh, 'base64url');
  const ecdh = crypto.createECDH('prime256v1');
  if (fixos) ecdh.setPrivateKey(Buffer.from(fixos.privada, 'base64url')); else ecdh.generateKeys();
  const minhaPublica = ecdh.getPublicKey();
  const sal = fixos ? Buffer.from(fixos.sal, 'base64url') : crypto.randomBytes(16);
  const segredo = hmac(Buffer.from(auth, 'base64url'), ecdh.computeSecret(publicaDoCelular));
  const ikm = hmac(segredo, Buffer.concat([Buffer.from('WebPush: info\0'), publicaDoCelular, minhaPublica, Buffer.from([1])]));
  const prk = hmac(sal, ikm);
  const chave = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const cifra = crypto.createCipheriv('aes-128-gcm', chave, nonce);
  const conteudo = Buffer.concat([cifra.update(Buffer.concat([Buffer.from(texto), Buffer.from([2])])), cifra.final(), cifra.getAuthTag()]);
  const cabecalho = Buffer.alloc(21);
  sal.copy(cabecalho);
  cabecalho.writeUInt32BE(4096, 16);
  cabecalho[20] = minhaPublica.length;
  return Buffer.concat([cabecalho, minhaPublica, conteudo]);
}

function assinarVapid(origem, publica, privada) {
  const ponto = Buffer.from(publica, 'base64url');
  const chave = crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: privada, x: b64u(ponto.subarray(1, 33)), y: b64u(ponto.subarray(33, 65)) } });
  const dados = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' })) + '.' +
    b64u(JSON.stringify({ aud: origem, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: CONTATO }));
  return 'vapid t=' + dados + '.' + b64u(crypto.sign('sha256', Buffer.from(dados), { key: chave, dsaEncoding: 'ieee-p1363' })) + ', k=' + publica;
}

function segredoConfere(recebido) {
  const certo = process.env.DASHBOARD_SECRET || '';
  const resumo = (v) => crypto.createHash('sha256').update(String(v || '')).digest();
  return !!certo && crypto.timingSafeEqual(resumo(recebido), resumo(certo));
}

// Devolve o status HTTP do servico de push, 0 se nao respondeu, 400 se a inscricao nao serve.
async function enviarUm(inscricao, texto, validade, chaves) {
  if (!inscricao || !destinoValido(inscricao.endpoint)) return 400;
  let corpo;
  try { corpo = cifrar(texto, inscricao.p256dh, inscricao.auth); } catch (e) { return 400; }
  try {
    const r = await globalThis.fetch(inscricao.endpoint, {
      method: 'POST', body: corpo, redirect: 'manual', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'aes128gcm', TTL: String(validade), Urgency: 'high',
        Authorization: assinarVapid(new URL(inscricao.endpoint).origin, chaves.publica, chaves.privada) }
    });
    return r.status;
  } catch (e) { return 0; }
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!segredoConfere(req.headers && req.headers['x-dashboard-secret'])) { res.status(401).json({ erro: 'nao_autorizado' }); return; }
  if (req.method !== 'POST') { res.status(405).json({ erro: 'Metodo nao permitido.' }); return; }
  const chaves = { publica: process.env.VAPID_PUBLICA, privada: process.env.VAPID_PRIVADA };
  if (!chaves.publica || !chaves.privada) { res.status(503).json({ erro: 'notificacoes_nao_configuradas' }); return; }
  const corpo = (req.body && typeof req.body === 'object') ? req.body : {};
  const aviso = corpo.aviso || {};
  if (!Array.isArray(corpo.inscricoes) || corpo.inscricoes.length > MAX_INSCRICOES || !aviso.titulo) { res.status(400).json({ erro: 'Dados invalidos.' }); return; }
  const texto = JSON.stringify({ titulo: String(aviso.titulo).slice(0, 80), texto: String(aviso.texto || '').slice(0, 400), url: String(aviso.url || ''), tag: String(aviso.tag || '').slice(0, 40) });
  const validade = Math.min(Math.max(parseInt(aviso.validade, 10) || 43200, 60), 86400);
  res.status(200).json({ resultados: await Promise.all(corpo.inscricoes.map((i) => enviarUm(i, texto, validade, chaves))) });
};
module.exports.cifrar = cifrar;
module.exports.destinoValido = destinoValido;
