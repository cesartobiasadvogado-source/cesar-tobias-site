// Rota do Atalho do iPhone (gasto pessoal). Aceita SO tres acoes e SO a chave no cabecalho X-Atalho-Chave.
// Nao usa a sessao do painel e nao repassa mais nada: qualquer outra acao, ou parametro na URL, e recusado aqui.
// Toda resposta traz "mensagem", que e o que o Atalho mostra na tela.
const { BASE_LAMBDA, fetchLambda } = require('./_lambda');

const ACOES = {
  lancar: { action: 'atalho_lancar', metodo: 'POST' },
  cartoes: { action: 'atalho_cartoes', metodo: 'GET' },
  total: { action: 'atalho_total', metodo: 'GET' },
};
const CAMPOS = ['pedido_id', 'valor', 'descricao', 'categoria', 'forma_pagamento', 'cartao', 'parcelas'];

function responder(res, status, mensagem) {
  res.status(status).json({ ok: false, mensagem: mensagem });
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!process.env.DASHBOARD_SECRET) return responder(res, 500, 'Configuração ausente no servidor.');

  const query = req.query || {};
  const nomeAcao = String(query.acao || '');
  const acao = Object.prototype.hasOwnProperty.call(ACOES, nomeAcao) ? ACOES[nomeAcao] : null;
  if (!acao) return responder(res, 404, 'Ação não disponível para o Atalho.');
  if (Object.keys(query).some(function (k) { return k !== 'acao'; })) {
    return responder(res, 400, 'A chave e os dados não podem ir no endereço. A chave vai no cabeçalho X-Atalho-Chave.');
  }
  if (req.method !== acao.metodo) return responder(res, 405, 'Método errado: use ' + acao.metodo + '.');

  const chave = String((req.headers || {})['x-atalho-chave'] || '').trim();
  if (!/^vja_[A-Za-z0-9_-]{1,120}\.[A-Za-z0-9_-]{43}$/.test(chave)) {
    return responder(res, 401, 'Chave ausente ou incompleta. Confira o cabeçalho X-Atalho-Chave.');
  }

  const opcoes = { method: acao.metodo, headers: { 'X-Atalho-Chave': chave } };
  if (acao.metodo === 'POST') {
    const corpo = (req.body && typeof req.body === 'object') ? req.body : {};
    const limpo = {};
    CAMPOS.forEach(function (c) {
      if (typeof corpo[c] === 'string') limpo[c] = corpo[c].slice(0, 300);
      else if (typeof corpo[c] === 'number') limpo[c] = corpo[c];
    });
    opcoes.headers['Content-Type'] = 'application/json';
    opcoes.body = JSON.stringify(limpo);
  }
  try {
    const resposta = await fetchLambda(BASE_LAMBDA + '?action=' + acao.action, opcoes);
    const dados = await resposta.json();
    res.status(resposta.status).json(dados);
  } catch (e) {
    responder(res, 502, 'Sem resposta do servidor. Confira no painel antes de lançar de novo.');
  }
};
