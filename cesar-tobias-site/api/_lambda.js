// Chamada do site (funcoes da Vercel) para a Lambda com o segredo no CABECALHO X-Dashboard-Secret, nunca na URL.
// A URL de uma requisicao costuma ficar gravada em logs de acesso e proxies; o cabecalho, nao.
// O prefixo "_" impede a Vercel de publicar este arquivo como rota.
// So acrescenta o cabecalho quando o destino e a Lambda: qualquer outro endereco segue sem o segredo.
const BASE_LAMBDA = 'https://63quf5pqd4t5hgjuvi67r3juzq0mawnb.lambda-url.us-east-1.on.aws/';

function comSegredo(url, opcoes) {
  const destino = String(url || '');
  const opc = Object.assign({}, opcoes || {});
  if (destino.indexOf(BASE_LAMBDA) !== 0) return opc;
  const cabecalhos = Object.assign({}, opc.headers || {});
  cabecalhos['X-Dashboard-Secret'] = process.env.DASHBOARD_SECRET || '';
  opc.headers = cabecalhos;
  return opc;
}

// Usa o fetch global no momento da chamada (os testes trocam global.fetch).
function fetchLambda(url, opcoes) {
  return globalThis.fetch(url, comSegredo(url, opcoes));
}

module.exports = { BASE_LAMBDA, comSegredo, fetchLambda };
