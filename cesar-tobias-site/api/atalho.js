// Rota do Atalho do iPhone e da tela lancar.html (gasto pessoal e, com chave que permite, baixas). Aceita SO as acoes abaixo.
// A chave vem no cabecalho X-Atalho-Chave (Atalho) ou no cookie HttpOnly gravado por "autorizar" (tela). O cookie
// nao e legivel por JavaScript, so viaja para /api/atalho e so em pedido feito pelo proprio site (SameSite=Strict
// mais o cabecalho X-Lancar, que outro site nao consegue enviar).
// Nao usa a sessao do painel e nao repassa mais nada: qualquer outra acao, ou parametro na URL, e recusado aqui.
// Toda resposta traz "mensagem", que e o que o Atalho mostra na tela.
const { BASE_LAMBDA, fetchLambda } = require('./_lambda');

const ACOES = {
  lancar: { action: 'atalho_lancar', metodo: 'POST' },
  cartoes: { action: 'atalho_cartoes', metodo: 'GET' },
  total: { action: 'atalho_total', metodo: 'GET' },
  // confere a chave no servidor e, se valer, grava o cookie deste aparelho
  autorizar: { action: 'atalho_total', metodo: 'POST', metodoLambda: 'GET', soTela: true },
};
// baixas de pagamento: so pela tela, e o servidor ainda exige uma chave com essa permissao
ACOES.baixas = { action: 'atalho_baixas', metodo: 'GET', soTela: true, usaCookie: true };
ACOES.baixar = { action: 'atalho_baixar', metodo: 'POST', soTela: true, usaCookie: true, campos: ['pedido_id', 'tipo', 'id', 'valor', 'saldo_visto', 'data'] };
ACOES.desfazer = { action: 'atalho_desfazer', metodo: 'POST', soTela: true, usaCookie: true, campos: ['baixa_id'] };
const CAMPOS = ['pedido_id', 'valor', 'descricao', 'categoria', 'forma_pagamento', 'cartao', 'parcelas'];

const COOKIE = 'vj_atalho';
function cookie(valor, segundos) {
  return COOKIE + '=' + valor + '; Path=/api/atalho; Max-Age=' + segundos + '; HttpOnly; Secure; SameSite=Strict';
}
function chaveDoCookie(req) {
  const m = new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]*)').exec(String((req.headers || {}).cookie || ''));
  return m ? m[1] : '';
}

function responder(res, status, mensagem) {
  res.status(status).json({ ok: false, mensagem: mensagem });
}

// Diz o que ha de errado com o FORMATO da chave, sem nunca repetir o que chegou.
function defeitoDaChave(chave) {
  if (!chave) return 'A chave não chegou. Refaça o cabeçalho: à esquerda X-Atalho-Chave, à direita a sua chave.';
  if (chave.indexOf('vja_') !== 0) return 'No lugar da chave chegou outro texto, com ' + chave.length + ' caracteres. A chave começa com vja_.';
  if (/^vja_[A-Za-z0-9_-]{1,120}\.[A-Za-z0-9_-]{43}$/.test(chave)) return '';
  const depoisDoPonto = chave.split('.').slice(1).join('.').length;
  return 'A chave chegou errada: depois do ponto vieram ' + depoisDoPonto + ' caracteres e deveriam ser 43. Copie de novo pelo botão Copiar chave.';
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!process.env.DASHBOARD_SECRET) return responder(res, 500, 'Configuração ausente no servidor.');

  const query = req.query || {};
  const nomeAcao = String(query.acao || '');
  const daTela = String((req.headers || {})['x-lancar'] || '') === '1';
  if (nomeAcao === 'esquecer' && req.method === 'POST' && daTela) {
    res.setHeader('Set-Cookie', cookie('', 0));
    return res.status(200).json({ ok: true, mensagem: 'Este aparelho foi desligado.' });
  }
  const acao = Object.prototype.hasOwnProperty.call(ACOES, nomeAcao) ? ACOES[nomeAcao] : null;
  if (!acao || (acao.soTela && !daTela)) return responder(res, 404, 'Ação não disponível para o Atalho.');
  if (Object.keys(query).some(function (k) { return k !== 'acao'; })) {
    return responder(res, 400, 'A chave e os dados não podem ir no endereço. A chave vai no cabeçalho X-Atalho-Chave.');
  }
  if (req.method !== acao.metodo) return responder(res, 405, 'Método errado: use ' + acao.metodo + '.');

  // Espacos, quebras de linha e caracteres invisiveis colados junto com a chave sao ignorados.
  const chave = String((req.headers || {})['x-atalho-chave'] || (daTela && (!acao.soTela || acao.usaCookie) ? chaveDoCookie(req) : ''))
    .replace(/[\s\u00ad\u200b-\u200f\ufeff]/g, '');
  if (!chave && daTela) return responder(res, 401, 'Cole a sua chave para ligar este aparelho.');
  const defeito = defeitoDaChave(chave);
  if (defeito) return responder(res, 401, defeito);

  const metodo = acao.metodoLambda || acao.metodo;
  const opcoes = { method: metodo, headers: { 'X-Atalho-Chave': chave } };
  if (metodo === 'POST') {
    const corpo = (req.body && typeof req.body === 'object') ? req.body : {};
    const limpo = {};
    (acao.campos || CAMPOS).forEach(function (c) {
      if (typeof corpo[c] === 'string') limpo[c] = corpo[c].slice(0, 300);
      else if (typeof corpo[c] === 'number') limpo[c] = corpo[c];
    });
    opcoes.headers['Content-Type'] = 'application/json';
    opcoes.body = JSON.stringify(limpo);
  }
  try {
    const resposta = await fetchLambda(BASE_LAMBDA + '?action=' + acao.action, opcoes);
    const dados = await resposta.json();
    if (nomeAcao === 'autorizar' && resposta.status === 200) res.setHeader('Set-Cookie', cookie(chave, 400 * 24 * 3600));
    res.status(resposta.status).json(dados);
  } catch (e) {
    responder(res, 502, 'Sem resposta do servidor. Confira no painel antes de lançar de novo.');
  }
};
