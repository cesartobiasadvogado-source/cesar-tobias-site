// Inicio do "Conectar com o Google" no nosso proprio dominio. Antes o cadastro abria a URL crua da Lambda
// (*.lambda-url.us-east-1.on.aws): o advogado via um endereco estranho logo antes de autorizar a propria conta.
// A Lambda valida o signup_token e responde 302 para o Google; aqui so repassamos esse redirecionamento.
const fetch = require('./_lambda').fetchLambda;
const { BASE_LAMBDA } = require('./_lambda');

const INICIO_GOOGLE = 'https://accounts.google.com/';

module.exports = async (req, res) => {
  const q = req.query || {};
  const params = new URLSearchParams({
    action: 'oauth_google_iniciar',
    tenant_id: String(q.tenant_id || ''),
    signup_token: String(q.signup_token || ''),
  });
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');

  try {
    const resposta = await fetch(BASE_LAMBDA + '?' + params.toString(), { redirect: 'manual' });
    const destino = resposta.headers.get('location') || '';
    if (resposta.status === 302 && destino.indexOf(INICIO_GOOGLE) === 0) {
      res.setHeader('Location', destino);
      res.status(302).send('');
      return;
    }
    const texto = await resposta.text();
    res.setHeader('Content-Type', resposta.headers.get('content-type') || 'text/html; charset=utf-8');
    res.status(resposta.status === 302 ? 502 : resposta.status).send(texto);
  } catch (e) {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.status(502).send('Não foi possível abrir a conexão com o Google agora. Volte ao cadastro e tente de novo em instantes.');
  }
};
