// O segredo da Lambda vai no cabecalho (api/_lambda.js), nunca na URL: este 'fetch' local acrescenta o cabecalho
// so quando o destino e a Lambda.
const fetch = require('./_lambda').fetchLambda;

// Somente filtros de leitura conhecidos atravessam o proxy. Tenant/permissoes continuam na sessao.
function urlComFiltrosListagem(url, query, campos) {
  campos.forEach(function (campo) {
    if (query && Object.prototype.hasOwnProperty.call(query, campo)) {
      url += '&' + campo + '=' + encodeURIComponent(String(query[campo]));
    }
  });
  return url;
}

function obterIp(req) {
  const encaminhado = req.headers['x-forwarded-for'];
  if (encaminhado) return encaminhado.split(',')[0].trim();
  return (req.socket && req.socket.remoteAddress) || 'desconhecido';
}

function obterToken(req) {
  const auth = req.headers['authorization'] || '';
  if (auth.indexOf('Bearer ') === 0) return auth.slice(7).trim();
  return (req.query && req.query.token) || '';
}

// Credencial do aparelho ("Manter conectado"): so este proxy le o cookie. SameSite=Strict e caminho restrito a esta rota.
const COOKIE_APARELHO = 'vj_aparelho';
const DIAS_APARELHO = 30;

function cookieAparelho(valor, segundos) {
  return COOKIE_APARELHO + '=' + encodeURIComponent(valor) + '; Path=/api/painel; Max-Age=' + segundos + '; HttpOnly; Secure; SameSite=Strict';
}

function lerCookieAparelho(req) {
  const parte = String((req.headers && req.headers.cookie) || '').split(';').map(function (p) { return p.trim(); })
    .find(function (p) { return p.indexOf(COOKIE_APARELHO + '=') === 0; });
  if (!parte) return '';
  try { return decodeURIComponent(parte.slice(COOKIE_APARELHO.length + 1)); } catch (e) { return ''; }
}

// Login que deu certo: a credencial vai para o cookie e NUNCA para o corpo da resposta. Sem "manter", limpa a anterior.
function responderLogin(res, status, dados) {
  const credencial = dados && dados.credencial_aparelho;
  if (dados) delete dados.credencial_aparelho;
  if (status === 200 && dados && dados.token) {
    res.setHeader('Set-Cookie', credencial ? cookieAparelho(credencial, DIAS_APARELHO * 86400) : cookieAparelho('', 0));
    dados.aparelho_conectado = !!credencial;
  }
  res.status(status).json(dados);
}

module.exports = async (req, res) => {
  const segredoLambda = process.env.DASHBOARD_SECRET;
  if (!segredoLambda) {
    res.status(500).json({ erro: 'Configuracao ausente no servidor.' });
    return;
  }

  const base = 'https://63quf5pqd4t5hgjuvi67r3juzq0mawnb.lambda-url.us-east-1.on.aws/';
  const segredoQS = ''; // o segredo vai no cabecalho X-Dashboard-Secret (ver o fetch no topo do arquivo)
  const ip = obterIp(req);
  const acao = (req.query && req.query.acao) || 'dados';
  const corpo = (req.body && typeof req.body === 'object') ? req.body : {};

  if (acao === 'login') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    const usuario = corpo.usuario || '';
    const senha = corpo.senha || '';

    try {
      // Usuario e senha no corpo do POST, nunca na URL.
      const resposta = await fetch(base + '?action=painel_login' + segredoQS, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usuario: usuario, senha: senha, ip: ip, codigo: String(corpo.codigo || ''), manter: corpo.manter === true, aparelho: String(corpo.aparelho || '').slice(0, 60) })
      });
      const dados = await resposta.json();
      responderLogin(res, resposta.status, dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao autenticar.' });
    }
    return;
  }

  if (acao === 'criar_tenant') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    try {
      const resposta = await fetch(base + '?action=criar_tenant' + segredoQS, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nome_advogado: corpo.nome_advogado, oab_numero: corpo.oab_numero,
          oab_uf: corpo.oab_uf, nome_escritorio: corpo.nome_escritorio,
          cpf: corpo.cpf, rg: corpo.rg, cidade_escritorio: corpo.cidade_escritorio,
          codigo_convite: corpo.codigo_convite,
          aceite_versao: corpo.aceite_versao, ip: ip,
        })
      });
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao criar cadastro.' });
    }
    return;
  }

  if (acao === 'tenant_status') {
    const tenantIdStatus = (req.query && req.query.tenant_id) || '';
    // signup_token obrigatorio na Lambda -- o tenant_id (OAB) sozinho e informacao publica.
    const signupTokenStatus = (req.query && req.query.signup_token) || '';
    try {
      const resposta = await fetch(
        base + '?action=tenant_status&tenant_id=' + encodeURIComponent(tenantIdStatus) +
        '&signup_token=' + encodeURIComponent(signupTokenStatus) + segredoQS
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao checar o status do cadastro.' });
    }
    return;
  }

  if (acao === 'whatsapp_status') {
    // Exige sessao autenticada (painel ja logado) -- usa o token da sessao (Authorization:
    // Bearer), nunca tenant_id cru (a OAB do advogado e informacao publica, ver correcao de
    // seguranca no handle_whatsapp_conectar_status da Lambda).
    const tokenSessaoWa = obterToken(req);
    if (!tokenSessaoWa) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    try {
      const resposta = await fetch(
        base + '?action=whatsapp_conectar_status&token=' + encodeURIComponent(tokenSessaoWa) + segredoQS
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao checar o WhatsApp.' });
    }
    return;
  }

  if (acao === 'whatsapp_estado' || acao === 'whatsapp_qr' || acao === 'pje_push_endereco' || acao === 'whatsapp_aviso_teste') {
    // Mesma sessao do painel (Authorization: Bearer) -- vale pra conta classica e pra escritorio novo;
    // quem decide se pode (administrador) e a Lambda.
    const tokenSessaoWaConexao = obterToken(req);
    if (!tokenSessaoWaConexao) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    try {
      const resposta = await fetch(
        base + '?action=' + acao + '&token=' + encodeURIComponent(tokenSessaoWaConexao) + segredoQS
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao checar o WhatsApp.' });
    }
    return;
  }

  if (acao === 'asaas_conectar') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    // Exige sessao autenticada -- ver correcao de seguranca no handle_asaas_conectar da Lambda:
    // antes, tenant_id sozinho bastava, e como e a OAB do advogado (informacao publica),
    // qualquer pessoa conseguiria trocar a chave Asaas de qualquer escritorio.
    const tokenSessaoAsaas = obterToken(req);
    if (!tokenSessaoAsaas) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    try {
      const resposta = await fetch(base + '?action=asaas_conectar' + segredoQS, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: tokenSessaoAsaas, api_key: corpo.api_key })
      });
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao conectar a Asaas.' });
    }
    return;
  }

  if (acao === 'upload_logo_tenant') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    // Mesma correcao de seguranca: exige sessao autenticada, nao aceita mais tenant_id cru.
    const tokenSessaoLogo = obterToken(req);
    if (!tokenSessaoLogo) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    try {
      const resposta = await fetch(base + '?action=upload_logo_tenant' + segredoQS, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: tokenSessaoLogo, logo_base64: corpo.logo_base64 })
      });
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao enviar o papel timbrado.' });
    }
    return;
  }

  if (acao === 'atualizar_tenant') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    try {
      const resposta = await fetch(base + '?action=atualizar_tenant' + segredoQS, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenant_id: corpo.tenant_id, signup_token: corpo.signup_token,
          nome_advogado: corpo.nome_advogado, nome_escritorio: corpo.nome_escritorio,
          cpf: corpo.cpf, rg: corpo.rg, cidade_escritorio: corpo.cidade_escritorio,
        })
      });
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao atualizar seus dados.' });
    }
    return;
  }

  if (acao === 'criar_usuario_tenant') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    try {
      const resposta = await fetch(base + '?action=painel_criar_usuario_tenant' + segredoQS, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenant_id: corpo.tenant_id, signup_token: corpo.signup_token,
          nome: corpo.nome, usuario: corpo.usuario, senha: corpo.senha,
        })
      });
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao criar seu login.' });
    }
    return;
  }

  // Senha nova com o codigo de uso unico que a pagina de reconexao do Google entrega (nova-senha.html): sem sessao.
  if (acao === 'nova_senha') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    try {
      const resposta = await fetch(base + '?action=painel_nova_senha&ip=' + encodeURIComponent(ip) + segredoQS, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenant_id: String(corpo.tenant_id || ''), codigo: String(corpo.codigo || ''), op: String(corpo.op || 'consultar'), usuario: String(corpo.usuario || ''), senha: String(corpo.senha || '') })
      });
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao definir a senha.' });
    }
    return;
  }

  if (acao === 'login_tenant') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    try {
      const resposta = await fetch(base + '?action=painel_login_tenant&ip=' + encodeURIComponent(ip) + segredoQS, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenant_id: corpo.tenant_id, usuario: corpo.usuario, senha: corpo.senha, codigo: String(corpo.codigo || ''), manter: corpo.manter === true, aparelho: String(corpo.aparelho || '').slice(0, 60) })
      });
      const dados = await resposta.json();
      responderLogin(res, resposta.status, dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao entrar.' });
    }
    return;
  }

  // Antes da exigencia de token: quem reabre o app ainda nao tem sessao, so o cookie do aparelho.
  if (acao === 'sessao_retomar' || acao === 'sessao_sair') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    const credencial = lerCookieAparelho(req);
    const saindo = acao === 'sessao_sair';
    if (!saindo && !credencial) {
      res.status(401).json({ erro: 'aparelho_invalido' });
      return;
    }
    if (saindo) res.setHeader('Set-Cookie', cookieAparelho('', 0));
    try {
      const tokenSair = saindo ? obterToken(req) : '';
      const resposta = await fetch(base + '?action=painel_aparelhos' + (tokenSair ? '&token=' + encodeURIComponent(tokenSair) : ''), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: saindo ? 'sair' : 'retomar', credencial: credencial })
      });
      const dados = await resposta.json();
      if (!saindo && resposta.status === 200) res.setHeader('Set-Cookie', cookieAparelho(credencial, DIAS_APARELHO * 86400));
      if (!saindo && resposta.status === 401) res.setHeader('Set-Cookie', cookieAparelho('', 0));
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao.' });
    }
    return;
  }

  const tokenSessao = obterToken(req);
  if (!tokenSessao) {
    res.status(401).json({ erro: 'Sessao ausente.' });
    return;
  }

  // Aparelhos conectados do proprio usuario logado.
  if (acao === 'aparelhos') {
    if (req.method !== 'POST' || ['listar', 'encerrar', 'encerrar_outros'].indexOf(corpo.op) === -1) {
      res.status(400).json({ erro: 'Operacao invalida.' });
      return;
    }
    try {
      const resposta = await fetch(base + '?action=painel_aparelhos&token=' + encodeURIComponent(tokenSessao), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: corpo.op, id: String(corpo.id || '') })
      });
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao consultar os aparelhos.' });
    }
    return;
  }

  // Notificacoes no celular: so para o proprio aparelho da sessao. Sem as chaves VAPID na Vercel, a tela esconde o recurso.
  if (acao === 'notificacoes') {
    if (req.method !== 'POST' || ['status', 'ligar', 'desligar', 'preferencias', 'teste'].indexOf(corpo.op) === -1) {
      res.status(400).json({ erro: 'Operacao invalida.' });
      return;
    }
    if (!process.env.VAPID_PUBLICA || !process.env.VAPID_PRIVADA) {
      res.status(200).json({ disponivel: false });
      return;
    }
    const envio = { op: corpo.op };
    ['endpoint', 'p256dh', 'auth'].forEach(function (c) { if (typeof corpo[c] === 'string') envio[c] = corpo[c].slice(0, 1000); });
    ['resumo', 'movimentacoes', 'audiencias', 'prazo_aberto', 'compromissos', 'financeiro', 'falhas', 'detalhes', 'conversas', 'conversas_texto'].forEach(function (c) { if (typeof corpo[c] === 'boolean') envio[c] = corpo[c]; });
    try {
      const resposta = await fetch(base + '?action=painel_notificacoes&token=' + encodeURIComponent(tokenSessao), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(envio)
      });
      const dados = await resposta.json();
      if (resposta.status === 200) { dados.disponivel = true; dados.chave_publica = process.env.VAPID_PUBLICA; }
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao consultar as notificacoes.' });
    }
    return;
  }

  // Conversas da equipe. So passam a operacao e os campos conhecidos, sempre no corpo. O texto nao e registrado aqui.
  // 'marcador' (a consulta repetida) leva so o passe: a sessao nem segue para a Lambda.
  if (acao === 'chat') {
    const OPERACOES_CHAT = ['marcador', 'entrar', 'conversas', 'mensagens', 'abrir_direta', 'abrir_processo', 'enviar', 'editar', 'apagar', 'lida', 'criar_tarefa', 'avisar', 'buscar', 'reagir', 'ajustar', 'preparar_arquivo', 'arquivo', 'criar_grupo', 'mudar_grupo'];
    if (req.method !== 'POST' || OPERACOES_CHAT.indexOf(corpo.op) === -1) {
      res.status(400).json({ erro: 'Operacao invalida.' });
      return;
    }
    const envioChat = { op: corpo.op };
    if (corpo.op === 'marcador') envioChat.passe = String(corpo.passe || '').slice(0, 1000);
    else {
      ['conversa_id', 'mensagem_id', 'membro_id', 'processo_id', 'antes_de', 'depois_de', 'em_torno', 'desde_versao', 'ate', 'marcador', 'responde_a', 'encaminhar_de'].forEach(function (c) {
        if (Number.isSafeInteger(corpo[c]) && corpo[c] >= 0) envioChat[c] = corpo[c];
      });
      // um caractere alem do limite, para a Lambda recusar em vez de salvar cortado
      Object.entries({ texto: 4001, termo: 101, nome: 201, acao: 20, emoji: 9, titulo: 301, pedido_id: 65, responsavel: 200, prioridade: 20, vencimento: 20 }).forEach(function (par) {
        if (typeof corpo[par[0]] === 'string') envioChat[par[0]] = corpo[par[0]].slice(0, par[1]);
      });
      ['fixada', 'silenciada', 'valor'].forEach(function (c) { if (typeof corpo[c] === 'boolean') envioChat[c] = corpo[c]; });
      // o arquivo em si nunca passa por aqui: vai do aparelho direto para o armazenamento, com um link assinado pela Lambda
      if (corpo.arquivo && typeof corpo.arquivo === 'object') {
        envioChat.arquivo = {};
        ['nome', 'envio'].forEach(function (c) { if (typeof corpo.arquivo[c] === 'string') envioChat.arquivo[c] = corpo.arquivo[c].slice(0, 300); });
        ['tamanho', 'tamanho_mini', 'duracao', 'largura', 'altura'].forEach(function (c) { if (Number.isSafeInteger(corpo.arquivo[c])) envioChat.arquivo[c] = corpo.arquivo[c]; });
      }
      if (Array.isArray(corpo.mencoes)) envioChat.mencoes = corpo.mencoes.filter(Number.isSafeInteger).slice(0, 20);
      if (Array.isArray(corpo.pessoas)) envioChat.pessoas = corpo.pessoas.slice(0, 201);      // id estranho: a Lambda recusa o pedido inteiro
    }
    res.setHeader('Cache-Control', 'no-store');
    try {
      const resposta = await fetch(base + '?action=painel_chat' + (corpo.op === 'marcador' ? '' : '&token=' + encodeURIComponent(tokenSessao)), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(envioChat)
      });
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao abrir as conversas.' });
    }
    return;
  }

  // Pastas de jurisprudencia do escritorio. So passam a operacao e os campos conhecidos; a Lambda confere tudo de novo.
  if (acao === 'juris_pastas') {
    const OPERACOES_PASTAS = ['listar', 'criar', 'renomear', 'apagar', 'adicionar', 'remover'];
    if (req.method !== 'POST' || OPERACOES_PASTAS.indexOf(corpo.op) === -1) {
      res.status(400).json({ erro: 'Operacao invalida.' });
      return;
    }
    const envioPastas = { op: corpo.op };
    if (Number.isSafeInteger(corpo.pasta_id) && corpo.pasta_id > 0) envioPastas.pasta_id = corpo.pasta_id;
    // um caractere alem do limite, para a Lambda recusar em vez de salvar cortado
    if (typeof corpo.nome === 'string') envioPastas.nome = corpo.nome.slice(0, 61);
    if (typeof corpo.julgado_id === 'string') envioPastas.julgado_id = corpo.julgado_id.slice(0, 101);
    if (corpo.dados && typeof corpo.dados === 'object' && !Array.isArray(corpo.dados)) {
      if (JSON.stringify(corpo.dados).length > 40000) { res.status(413).json({ erro: 'Julgado grande demais para a pasta.' }); return; }
      envioPastas.dados = corpo.dados;
    }
    res.setHeader('Cache-Control', 'no-store');
    try {
      const resposta = await fetch(base + '?action=painel_juris_pastas&token=' + encodeURIComponent(tokenSessao), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(envioPastas)
      });
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao abrir as pastas.' });
    }
    return;
  }

  // Troca da propria senha (usuario logado).
  if (acao === 'trocar_senha') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    try {
      const resposta = await fetch(base + '?action=painel_trocar_senha&token=' + encodeURIComponent(tokenSessao) + segredoQS, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ senha_atual: String(corpo.senha_atual || ''), senha_nova: String(corpo.senha_nova || '') })
      });
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao.' });
    }
    return;
  }

  // Administrador define senha nova para outro usuario: a senha vai no corpo, nunca na URL.
  if (acao === 'usuarios_redefinir_senha') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    try {
      const resposta = await fetch(base + '?action=painel_admin&token=' + encodeURIComponent(tokenSessao) + segredoQS, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'redefinir_senha', login: String(corpo.login || ''), senha: String(corpo.senha || '') })
      });
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao gerenciar usuarios.' });
    }
    return;
  }

  // Verificacao em duas etapas do proprio usuario logado: status, iniciar, confirmar, desativar.
  if (acao === 'seguranca_2fa') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    try {
      const resposta = await fetch(base + '?action=painel_2fa&token=' + encodeURIComponent(tokenSessao) + segredoQS, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: String(corpo.op || 'status'), codigo: String(corpo.codigo || '') })
      });
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao.' });
    }
    return;
  }

  if (acao === 'usuarios_listar' || acao === 'usuarios_criar' || acao === 'usuarios_remover' || acao === 'usuarios_resetar_2fa') {
    const op = acao === 'usuarios_listar' ? 'listar' : acao === 'usuarios_criar' ? 'criar' : acao === 'usuarios_resetar_2fa' ? 'resetar_2fa' : 'remover';
    if (op !== 'listar' && req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    let url = base + '?action=painel_admin&op=' + op + '&token=' + encodeURIComponent(tokenSessao) + segredoQS;
    let opcoes;

    if (op === 'criar') {
      // Dados do novo usuario (inclusive a senha) no corpo do POST, nunca na URL.
      opcoes = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          op: op,
          nome: corpo.nome || '',
          login: corpo.login || '',
          senha: corpo.senha || '',
          admin: String(corpo.admin || 'false'),
          permissoes: corpo.permissoes || ''
        })
      };
    }
    if (op === 'remover' || op === 'resetar_2fa') {
      url += '&login=' + encodeURIComponent(corpo.login || '');
    }

    try {
      const resposta = await fetch(url, opcoes);
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao gerenciar usuarios.' });
    }
    return;
  }

  if (acao === 'executar') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    var url2 = base + '?action=painel_acao&token=' + encodeURIComponent(tokenSessao) + segredoQS;
    var camposPermitidos = ['tipo', 'nome', 'tipo_servico', 'descricao', 'endereco', 'etapa', 'origem', 'midia', 'campanha', 'resposta', 'valor', 'vencimento', 'entrada', 'parcelas', 'data_entrada', 'data_pagamento', 'dia_vencimento', 'percentual_honorarios', 'percentual_recursal', 'campos_extra', 'linha_contrato', 'numero_parcela', 'prazo_dias', 'clausula_honorarios', 'descricao_debito', 'pdf_id', 'email', 'whatsapp', 'valor_total', 'valor_entrada', 'forma_pagamento', 'num_parcelas', 'data_inicio', 'data_primeira_parcela', 'mes', 'percentual_exito', 'valor_recebido_cliente', 'status', 'tipo_contrato', 'processo_numero', 'servico', 'periodicidade', 'id', 'tipo_registro', 'usar_asaas', 'tipo_despesa', 'data_despesa', 'reembolsavel', 'categoria', 'observacoes', 'data_termino', 'telefone', 'ids', 'nomes', 'meses', 'valor_causa', 'valor_ganho_causa', 'valor_estimado_ganho', 'valor_ja_recebido'];
    camposPermitidos.forEach(function (campo) {
      if (corpo[campo]) {
        url2 += '&' + campo + '=' + encodeURIComponent(corpo[campo]);
      }
    });

    try {
      const resposta = await fetch(url2);
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao executar a ação.' });
    }
    return;
  }

  if (acao === 'usuarios_nomes') {
    try {
      const resposta = await fetch(base + '?action=usuarios_nomes&token=' + encodeURIComponent(tokenSessao) + segredoQS);
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao listar os usuarios.' });
    }
    return;
  }

  // Gastos (escritorio/pessoais) e cartoes: o corpo vai INTEIRO pra Lambda (sem lista de campos).
  if (acao === 'gasto_listar' || acao === 'cartao_listar' || acao === 'atalho_chave_listar') {
    var qsGasto = '';
    ['natureza', 'mes', 'periodo'].forEach(function (campo) {
      if (req.query && req.query[campo]) qsGasto += '&' + campo + '=' + encodeURIComponent(req.query[campo]);
    });
    try {
      const resposta = await fetch(base + '?action=' + acao + qsGasto + '&token=' + encodeURIComponent(tokenSessao) + segredoQS);
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao carregar os gastos.' });
    }
    return;
  }

  var acoesGastoPost = {
    gasto_criar: 'Erro de conexao ao salvar o gasto.',
    gasto_atualizar: 'Erro de conexao ao atualizar o gasto.',
    gasto_excluir: 'Erro de conexao ao excluir o gasto.',
    cartao_criar: 'Erro de conexao ao salvar o cartao.',
    cartao_atualizar: 'Erro de conexao ao atualizar o cartao.',
    atalho_chave_criar: 'Erro de conexao ao gerar a chave.',
    atalho_chave_revogar: 'Erro de conexao ao revogar a chave.',
  };
  if (acoesGastoPost[acao]) {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    try {
      const resposta = await fetch(
        base + '?action=' + acao + '&token=' + encodeURIComponent(tokenSessao) + segredoQS,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: acoesGastoPost[acao] });
    }
    return;
  }

  if (acao === 'tarefa_listar') {
    var qsTarefa = '';
    ['responsavel', 'status', 'prioridade', 'vencimento_de', 'vencimento_ate'].forEach(function (campo) {
      if (req.query && req.query[campo]) qsTarefa += '&' + campo + '=' + encodeURIComponent(req.query[campo]);
    });
    try {
      const resposta = await fetch(base + '?action=tarefa_listar' + qsTarefa + '&token=' + encodeURIComponent(tokenSessao) + segredoQS);
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao listar as tarefas.' });
    }
    return;
  }

  var acoesTarefaPost = {
    tarefa_criar: 'Erro de conexao ao salvar a tarefa.',
    tarefa_atualizar: 'Erro de conexao ao atualizar a tarefa.',
    tarefa_excluir: 'Erro de conexao ao excluir a tarefa.',
  };
  if (acoesTarefaPost[acao]) {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    try {
      const resposta = await fetch(
        base + '?action=' + acao + '&token=' + encodeURIComponent(tokenSessao) + segredoQS,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: acoesTarefaPost[acao] });
    }
    return;
  }

  if (acao === 'calculo_listar' || acao === 'calculo_obter' || acao === 'calculo_indices_listar' || acao === 'calculo_vinculos') {
    var qsCalculo = '';
    ['cliente_id', 'processo_id', 'q', 'limite', 'id'].forEach(function (campo) {
      if (req.query && req.query[campo]) qsCalculo += '&' + campo + '=' + encodeURIComponent(req.query[campo]);
    });
    try {
      const resposta = await fetch(base + '?action=' + acao + qsCalculo + '&token=' + encodeURIComponent(tokenSessao) + segredoQS);
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao consultar os calculos.' });
    }
    return;
  }

  var acoesCalculoPost = {
    calculo_salvar: 'Erro de conexao ao salvar o calculo.',
    calculo_excluir: 'Erro de conexao ao excluir o calculo.',
    calculo_indice_salvar: 'Erro de conexao ao salvar o indice.',
  };
  if (acoesCalculoPost[acao]) {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    try {
      const resposta = await fetch(
        base + '?action=' + acao + '&token=' + encodeURIComponent(tokenSessao) + segredoQS,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: acoesCalculoPost[acao] });
    }
    return;
  }

  if (acao === 'conteudo_listar') {
    var qsConteudo = '';
    ['status', 'limite', 'ordem'].forEach(function (campo) {
      if (req.query && req.query[campo]) qsConteudo += '&' + campo + '=' + encodeURIComponent(req.query[campo]);
    });
    try {
      const resposta = await fetch(base + '?action=conteudo_listar' + qsConteudo + '&token=' + encodeURIComponent(tokenSessao) + segredoQS);
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao listar os conteudos.' });
    }
    return;
  }

  var acoesConteudoPost = {
    conteudo_criar: 'Erro de conexao ao salvar o conteudo.',
    conteudo_atualizar: 'Erro de conexao ao atualizar o conteudo.',
    conteudo_excluir: 'Erro de conexao ao excluir o conteudo.',
    conteudo_gerar_roteiro: 'Não foi possível criar as falas agora. A ideia continua guardada.',
  };
  if (acoesConteudoPost[acao]) {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    try {
      const resposta = await fetch(
        base + '?action=' + acao + '&token=' + encodeURIComponent(tokenSessao) + segredoQS,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: acoesConteudoPost[acao] });
    }
    return;
  }

  if (acao === 'compromisso_listar') {
    var qsCompromisso = '';
    ['data_de', 'data_ate', 'tipo', 'responsavel', 'vinculo'].forEach(function (campo) {
      if (req.query && req.query[campo]) qsCompromisso += '&' + campo + '=' + encodeURIComponent(req.query[campo]);
    });
    try {
      const resposta = await fetch(base + '?action=compromisso_listar' + qsCompromisso + '&token=' + encodeURIComponent(tokenSessao) + segredoQS);
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao listar a agenda.' });
    }
    return;
  }

  var acoesCompromissoPost = {
    compromisso_criar: 'Erro de conexao ao salvar o compromisso.',
    compromisso_atualizar: 'Erro de conexao ao atualizar o compromisso.',
    compromisso_excluir: 'Erro de conexao ao excluir o compromisso.',
  };
  if (acoesCompromissoPost[acao]) {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    try {
      const resposta = await fetch(
        base + '?action=' + acao + '&token=' + encodeURIComponent(tokenSessao) + segredoQS,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: acoesCompromissoPost[acao] });
    }
    return;
  }

  if (acao === 'processos') {
    var opProcessos = (req.query && req.query.op) || corpo.op || '';
    if (opProcessos !== 'listar' && req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    var url4 = base + '?action=painel_processos&op=' + encodeURIComponent(opProcessos) + '&token=' + encodeURIComponent(tokenSessao) + segredoQS;
    var camposProcessos = ['processo', 'cliente', 'proxima_audiencia', 'observacoes'];
    var origemProcessos = opProcessos === 'listar' ? (req.query || {}) : corpo;
    camposProcessos.forEach(function (campo) {
      if (origemProcessos[campo] !== undefined) {
        url4 += '&' + campo + '=' + encodeURIComponent(origemProcessos[campo]);
      }
    });

    try {
      const resposta = await fetch(url4);
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao buscar processos.' });
    }
    return;
  }

  if (acao === 'processo_manual_listar') {
    var tokenSessaoProcManual = obterToken(req);
    if (!tokenSessaoProcManual) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    try {
      const resposta = await fetch(
        urlComFiltrosListagem(base + '?action=processo_manual_listar&token=' + encodeURIComponent(tokenSessaoProcManual) + segredoQS, req.query, ['pagina', 'tamanho', 'numero', 'cliente', 'tribunal', 'status', 'palavra', 'id'])
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao listar processos.' });
    }
    return;
  }

  if (acao === 'processo_manual_buscar_oab') {
    var tokenSessaoBuscaOab = obterToken(req);
    if (!tokenSessaoBuscaOab) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    var numeroOabBusca = (req.query && req.query.numero_oab) || '';
    var ufOabBusca = (req.query && req.query.uf_oab) || '';
    try {
      const resposta = await fetch(
        base + '?action=processo_manual_buscar_oab&numero_oab=' + encodeURIComponent(numeroOabBusca) +
        '&uf_oab=' + encodeURIComponent(ufOabBusca) + '&token=' + encodeURIComponent(tokenSessaoBuscaOab) + segredoQS
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao buscar pela OAB.' });
    }
    return;
  }

  if (acao === 'ato_processual_listar') {
    var tokenSessaoAtosListar = obterToken(req);
    if (!tokenSessaoAtosListar) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    var processoIdAtos = (req.query && req.query.processo_id) || '';
    try {
      const resposta = await fetch(
        base + '?action=ato_processual_listar&processo_id=' + encodeURIComponent(processoIdAtos) +
        '&token=' + encodeURIComponent(tokenSessaoAtosListar) + segredoQS
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao listar os atos processuais.' });
    }
    return;
  }

  if (acao === 'ato_processual_criar') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    var tokenSessaoAtosCriar = obterToken(req);
    if (!tokenSessaoAtosCriar) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    try {
      const resposta = await fetch(
        base + '?action=ato_processual_criar&token=' + encodeURIComponent(tokenSessaoAtosCriar) + segredoQS,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao registrar o ato processual.' });
    }
    return;
  }

  if (acao === 'ato_processual_excluir') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    var tokenSessaoAtosExcluir = obterToken(req);
    if (!tokenSessaoAtosExcluir) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    try {
      const resposta = await fetch(
        base + '?action=ato_processual_excluir&token=' + encodeURIComponent(tokenSessaoAtosExcluir) + segredoQS,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao excluir o ato processual.' });
    }
    return;
  }

  if (acao === 'prazo_listar') {
    var tokenSessaoPrazoListar = obterToken(req);
    if (!tokenSessaoPrazoListar) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    var qsPrazo = '';
    ['processo_id', 'status', 'tipo'].forEach(function (campo) {
      if (req.query && req.query[campo]) qsPrazo += '&' + campo + '=' + encodeURIComponent(req.query[campo]);
    });
    try {
      const resposta = await fetch(
        base + '?action=prazo_listar' + qsPrazo + '&token=' + encodeURIComponent(tokenSessaoPrazoListar) + segredoQS
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao listar os prazos.' });
    }
    return;
  }

  // Painel unificado de prazos: historico de um prazo (id) e situacao da captura/calendarios.
  var acoesPrazoGet = {
    prazo_historico: 'Erro de conexao ao carregar o historico do prazo.',
    prazo_painel_status: 'Erro de conexao ao carregar a situacao da captura.',
  };
  if (acoesPrazoGet[acao]) {
    var tokenSessaoPrazoGet = obterToken(req);
    if (!tokenSessaoPrazoGet) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    var qsPrazoGet = (acao === 'prazo_historico' && req.query && req.query.id)
      ? '&id=' + encodeURIComponent(req.query.id) : '';
    try {
      const resposta = await fetch(
        base + '?action=' + acao + qsPrazoGet + '&token=' + encodeURIComponent(tokenSessaoPrazoGet) + segredoQS
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: acoesPrazoGet[acao] });
    }
    return;
  }

  var acoesPrazoPost = {
    prazo_criar: 'Erro de conexao ao salvar o prazo.',
    prazo_atualizar: 'Erro de conexao ao atualizar o prazo.',
    prazo_excluir: 'Erro de conexao ao excluir o prazo.',
    prazo_confirmar: 'Erro de conexao ao confirmar o prazo.',
  };
  if (acoesPrazoPost[acao]) {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    var tokenSessaoPrazoPost = obterToken(req);
    if (!tokenSessaoPrazoPost) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    try {
      const resposta = await fetch(
        base + '?action=' + acao + '&token=' + encodeURIComponent(tokenSessaoPrazoPost) + segredoQS,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: acoesPrazoPost[acao] });
    }
    return;
  }

  if (acao === 'documento_processo_listar') {
    var tokenSessaoDocListar = obterToken(req);
    if (!tokenSessaoDocListar) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    var processoIdDoc = (req.query && req.query.processo_id) || '';
    var triagemIdDoc = (req.query && req.query.triagem_id) || '';
    var qsDocListar = processoIdDoc ? '&processo_id=' + encodeURIComponent(processoIdDoc) : '&triagem_id=' + encodeURIComponent(triagemIdDoc);
    try {
      const resposta = await fetch(
        base + '?action=documento_processo_listar' + qsDocListar +
        '&token=' + encodeURIComponent(tokenSessaoDocListar) + segredoQS
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao listar os documentos.' });
    }
    return;
  }

  if (acao === 'processo_financeiro_resumo') {
    var tokenSessaoFinResumo = obterToken(req);
    if (!tokenSessaoFinResumo) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    var clienteNomeFinResumo = (req.query && req.query.cliente_nome) || '';
    try {
      const resposta = await fetch(
        base + '?action=processo_financeiro_resumo&cliente_nome=' + encodeURIComponent(clienteNomeFinResumo) +
        '&token=' + encodeURIComponent(tokenSessaoFinResumo) + segredoQS
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao carregar o financeiro do processo.' });
    }
    return;
  }

  var acoesDocumentoPost = {
    documento_processo_upload_iniciar: 'Erro de conexao ao iniciar o envio.',
    documento_processo_upload_chunk: 'Erro de conexao ao enviar o pedaco do arquivo.',
    documento_processo_upload_finalizar: 'Erro de conexao ao concluir o envio.',
    documento_processo_excluir: 'Erro de conexao ao excluir o documento.',
  };
  if (acoesDocumentoPost[acao]) {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    var tokenSessaoDoc = obterToken(req);
    if (!tokenSessaoDoc) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    try {
      const resposta = await fetch(
        base + '?action=' + acao + '&token=' + encodeURIComponent(tokenSessaoDoc) + segredoQS,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: acoesDocumentoPost[acao] });
    }
    return;
  }

  if (acao === 'processo_manual_criar') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    var tokenSessaoProcCriar = obterToken(req);
    if (!tokenSessaoProcCriar) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    try {
      const resposta = await fetch(
        base + '?action=processo_manual_criar&token=' + encodeURIComponent(tokenSessaoProcCriar) + segredoQS,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao salvar o processo.' });
    }
    return;
  }

  if (acao === 'processo_manual_atualizar') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    var tokenSessaoProcAtualizar = obterToken(req);
    if (!tokenSessaoProcAtualizar) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    try {
      const resposta = await fetch(
        base + '?action=processo_manual_atualizar&token=' + encodeURIComponent(tokenSessaoProcAtualizar) + segredoQS,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao salvar as alteracoes.' });
    }
    return;
  }

  if (acao === 'processo_manual_status') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    var tokenSessaoProcStatus = obterToken(req);
    if (!tokenSessaoProcStatus) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    try {
      const resposta = await fetch(
        base + '?action=processo_manual_status&token=' + encodeURIComponent(tokenSessaoProcStatus) + segredoQS,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao atualizar o status.' });
    }
    return;
  }

  if (acao === 'processo_manual_polo_atualizar') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    var tokenSessaoPolo = obterToken(req);
    if (!tokenSessaoPolo) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    try {
      const resposta = await fetch(
        base + '?action=processo_manual_polo_atualizar&token=' + encodeURIComponent(tokenSessaoPolo) + segredoQS,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao salvar o lado do cliente.' });
    }
    return;
  }

  if (acao === 'termometro_registrar') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    var tokenSessaoTermometro = obterToken(req);
    if (!tokenSessaoTermometro) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    try {
      const resposta = await fetch(
        base + '?action=termometro_registrar&token=' + encodeURIComponent(tokenSessaoTermometro) + segredoQS,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao registrar o termometro.' });
    }
    return;
  }

  if (acao === 'termometro_calibracao') {
    if (req.method !== 'GET') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    var tokenSessaoCalibracao = obterToken(req);
    if (!tokenSessaoCalibracao) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    try {
      const resposta = await fetch(
        base + '?action=termometro_calibracao&token=' + encodeURIComponent(tokenSessaoCalibracao) + segredoQS
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao carregar a calibracao.' });
    }
    return;
  }

  if (acao === 'processo_datajud_sincronizar') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    var tokenSessaoDatajudSync = obterToken(req);
    if (!tokenSessaoDatajudSync) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    try {
      const resposta = await fetch(
        base + '?action=processo_datajud_sincronizar&token=' + encodeURIComponent(tokenSessaoDatajudSync) + segredoQS,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao sincronizar o processo.' });
    }
    return;
  }

  if (acao === 'cliente_cadastro_listar') {
    var tokenSessaoClienteListar = obterToken(req);
    if (!tokenSessaoClienteListar) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    try {
      const resposta = await fetch(
        urlComFiltrosListagem(base + '?action=cliente_cadastro_listar&token=' + encodeURIComponent(tokenSessaoClienteListar) + segredoQS, req.query, ['pagina', 'tamanho', 'busca', 'tipo'])
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao listar os clientes.' });
    }
    return;
  }

  if (acao === 'cliente_cadastro_obter') {
    var tokenSessaoClienteObter = obterToken(req);
    if (!tokenSessaoClienteObter) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    var idClienteObter = (req.query && req.query.id) || '';
    try {
      const resposta = await fetch(
        base + '?action=cliente_cadastro_obter&id=' + encodeURIComponent(idClienteObter) +
        '&token=' + encodeURIComponent(tokenSessaoClienteObter) + segredoQS
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao carregar o cliente.' });
    }
    return;
  }

  if (acao === 'triagem_listar') {
    var tokenSessaoTriagemListar = obterToken(req);
    if (!tokenSessaoTriagemListar) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    var qsTriagemListar = (req.query && req.query.incluir_arquivadas) ? '&incluir_arquivadas=' + encodeURIComponent(req.query.incluir_arquivadas) : '';
    try {
      const resposta = await fetch(
        base + '?action=triagem_listar' + qsTriagemListar + '&token=' + encodeURIComponent(tokenSessaoTriagemListar) + segredoQS
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao listar as triagens.' });
    }
    return;
  }

  if (acao === 'triagem_obter') {
    var tokenSessaoTriagemObter = obterToken(req);
    if (!tokenSessaoTriagemObter) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    var idTriagemObter = (req.query && req.query.id) || '';
    try {
      const resposta = await fetch(
        base + '?action=triagem_obter&id=' + encodeURIComponent(idTriagemObter) +
        '&token=' + encodeURIComponent(tokenSessaoTriagemObter) + segredoQS
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao carregar a triagem.' });
    }
    return;
  }

  if (acao === 'triagem_prev_listar') {
    var tokenSessaoTriagemPrevListar = obterToken(req);
    if (!tokenSessaoTriagemPrevListar) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    var qsTriagemPrevListar = (req.query && req.query.incluir_arquivadas) ? '&incluir_arquivadas=' + encodeURIComponent(req.query.incluir_arquivadas) : '';
    try {
      const resposta = await fetch(
        base + '?action=triagem_prev_listar' + qsTriagemPrevListar + '&token=' + encodeURIComponent(tokenSessaoTriagemPrevListar) + segredoQS
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao listar as triagens previdenciarias.' });
    }
    return;
  }

  if (acao === 'triagem_prev_obter') {
    var tokenSessaoTriagemPrevObter = obterToken(req);
    if (!tokenSessaoTriagemPrevObter) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    var idTriagemPrevObter = (req.query && req.query.id) || '';
    try {
      const resposta = await fetch(
        base + '?action=triagem_prev_obter&id=' + encodeURIComponent(idTriagemPrevObter) +
        '&token=' + encodeURIComponent(tokenSessaoTriagemPrevObter) + segredoQS
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao carregar a triagem previdenciaria.' });
    }
    return;
  }

  if (acao === 'etiqueta_listar') {
    var tokenSessaoEtiquetaListar = obterToken(req);
    if (!tokenSessaoEtiquetaListar) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    try {
      const resposta = await fetch(
        base + '?action=etiqueta_listar&token=' + encodeURIComponent(tokenSessaoEtiquetaListar) + segredoQS
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao listar as etiquetas.' });
    }
    return;
  }

  if (acao === 'cliente_foto_obter') {
    var tokenSessaoFotoObter = obterToken(req);
    if (!tokenSessaoFotoObter) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    var idClienteFoto = (req.query && req.query.cliente_id) || '';
    try {
      const resposta = await fetch(
        base + '?action=cliente_foto_obter&cliente_id=' + encodeURIComponent(idClienteFoto) +
        '&token=' + encodeURIComponent(tokenSessaoFotoObter) + segredoQS
      );
      if (!resposta.ok) {
        const erroJson = await resposta.json().catch(function () { return { erro: 'Falha ao obter a foto.' }; });
        res.status(resposta.status).json(erroJson);
        return;
      }
      const buffer = Buffer.from(await resposta.arrayBuffer());
      res.setHeader('Content-Type', resposta.headers.get('content-type') || 'image/jpeg');
      res.status(200).send(buffer);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao buscar a foto.' });
    }
    return;
  }

  var acoesConfigGet = {
    escritorio_obter: 'Erro de conexao ao carregar os dados do escritorio.',
    avisos_listar: 'Erro de conexao ao carregar os avisos.',
    auditoria_listar: 'Erro de conexao ao carregar a auditoria.',
    plataforma_tenants_listar: 'Erro de conexao ao carregar os escritorios.',
    modelos_contrato_listar: 'Erro de conexao ao carregar os modelos.',
  };
  if (acoesConfigGet[acao]) {
    var tokenSessaoConfigGet = obterToken(req);
    if (!tokenSessaoConfigGet) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    var qsConfigGet = '';
    if (acao === 'avisos_listar' && req.query && req.query.apenas_ativos) {
      qsConfigGet = '&apenas_ativos=' + encodeURIComponent(req.query.apenas_ativos);
    }
    try {
      const resposta = await fetch(
        base + '?action=' + acao + qsConfigGet + '&token=' + encodeURIComponent(tokenSessaoConfigGet) + segredoQS
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: acoesConfigGet[acao] });
    }
    return;
  }

  var acoesClientePost = {
    cliente_cadastro_criar: 'Erro de conexao ao salvar o cliente.',
    cliente_cadastro_atualizar: 'Erro de conexao ao salvar as alteracoes.',
    cliente_cadastro_excluir: 'Erro de conexao ao excluir o cliente.',
    etiqueta_criar: 'Erro de conexao ao criar a etiqueta.',
    cliente_etiquetas_definir: 'Erro de conexao ao salvar as etiquetas.',
    cliente_foto_salvar: 'Erro de conexao ao enviar a foto.',
    escritorio_salvar: 'Erro de conexao ao salvar os dados do escritorio.',
    aviso_criar: 'Erro de conexao ao publicar o aviso.',
    aviso_atualizar: 'Erro de conexao ao atualizar o aviso.',
    aviso_excluir: 'Erro de conexao ao excluir o aviso.',
    plataforma_tenant_status: 'Erro de conexao ao atualizar o status do escritorio.',
    plataforma_tenant_excluir: 'Erro de conexao ao excluir o escritorio.',
    plataforma_tenant_plano: 'Erro de conexao ao trocar o plano do escritorio.',
    plataforma_convite_criar: 'Erro de conexao ao gerar o convite.',
    triagem_criar: 'Erro de conexao ao criar a triagem.',
    triagem_atualizar: 'Erro de conexao ao salvar as alteracoes da triagem.',
    triagem_status: 'Erro de conexao ao atualizar o status da triagem.',
    triagem_arquivar: 'Erro de conexao ao arquivar a triagem.',
    triagem_duplicar: 'Erro de conexao ao duplicar a triagem.',
    triagem_excluir: 'Erro de conexao ao excluir a triagem.',
    triagem_jornada_salvar: 'Erro de conexao ao salvar a jornada.',
    triagem_insalubridade_salvar: 'Erro de conexao ao salvar a insalubridade.',
    triagem_saude_salvar: 'Erro de conexao ao salvar a saude/seguranca.',
    triagem_assedio_salvar: 'Erro de conexao ao salvar os episodios de assedio.',
    triagem_testemunhas_salvar: 'Erro de conexao ao salvar as testemunhas.',
    triagem_provas_salvar: 'Erro de conexao ao salvar as provas.',
    triagem_converter_processo: 'Erro de conexao ao converter a triagem em processo.',
    triagem_restaurar: 'Erro de conexao ao restaurar a triagem.',
    triagem_prev_criar: 'Erro de conexao ao criar a triagem previdenciaria.',
    triagem_prev_atualizar: 'Erro de conexao ao salvar a triagem previdenciaria.',
    triagem_prev_status: 'Erro de conexao ao atualizar o status da triagem previdenciaria.',
    triagem_prev_arquivar: 'Erro de conexao ao arquivar a triagem previdenciaria.',
    triagem_prev_restaurar: 'Erro de conexao ao restaurar a triagem previdenciaria.',
    triagem_prev_duplicar: 'Erro de conexao ao duplicar a triagem previdenciaria.',
    triagem_prev_excluir: 'Erro de conexao ao excluir a triagem previdenciaria.',
    triagem_prev_vinculos_salvar: 'Erro de conexao ao salvar os vinculos.',
    triagem_prev_pessoas_salvar: 'Erro de conexao ao salvar as pessoas.',
    triagem_prev_provas_salvar: 'Erro de conexao ao salvar as provas.',
    triagem_prev_testemunhas_salvar: 'Erro de conexao ao salvar as testemunhas.',
    triagem_prev_converter_processo: 'Erro de conexao ao converter a triagem previdenciaria em processo.',
    modelos_contrato_enviar: 'Erro de conexao ao enviar o modelo.',
  };
  if (acoesClientePost[acao]) {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    var tokenSessaoClientePost = obterToken(req);
    if (!tokenSessaoClientePost) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    try {
      const resposta = await fetch(
        base + '?action=' + acao + '&token=' + encodeURIComponent(tokenSessaoClientePost) + segredoQS,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: acoesClientePost[acao] });
    }
    return;
  }

  if (acao === 'processo_manual_excluir') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    var tokenSessaoProcExcluir = obterToken(req);
    if (!tokenSessaoProcExcluir) {
      res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' });
      return;
    }
    try {
      const resposta = await fetch(
        base + '?action=processo_manual_excluir&token=' + encodeURIComponent(tokenSessaoProcExcluir) + segredoQS,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao excluir o processo.' });
    }
    return;
  }

  if (acao === 'processos_administrativos') {
    var opProcAdm = (req.query && req.query.op) || corpo.op || '';
    if (opProcAdm !== 'listar' && req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    var urlProcAdm = base + '?action=painel_processos_administrativos&op=' + encodeURIComponent(opProcAdm) +
      '&token=' + encodeURIComponent(tokenSessao) + segredoQS;
    var camposProcAdm = ['id', 'cliente', 'orgao', 'numero_protocolo', 'status', 'prazo', 'proximo_passo', 'observacoes', 'documento_id'];
    var origemProcAdm = opProcAdm === 'listar' ? (req.query || {}) : corpo;
    camposProcAdm.forEach(function (campo) {
      if (origemProcAdm[campo] !== undefined) {
        urlProcAdm += '&' + campo + '=' + encodeURIComponent(origemProcAdm[campo]);
      }
    });

    try {
      const resposta = await fetch(urlProcAdm);
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao buscar processos administrativos.' });
    }
    return;
  }

  if (acao === 'processo_administrativo_anexar') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    var urlAnexar = base + '?action=painel_processo_administrativo_anexar&token=' + encodeURIComponent(tokenSessao) + segredoQS;
    try {
      const resposta = await fetch(urlAnexar, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: corpo.id, nome_arquivo: corpo.nome_arquivo, mimetype: corpo.mimetype, dados_base64: corpo.dados_base64
        })
      });
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao enviar o documento.' });
    }
    return;
  }

  if (acao === 'processo_administrativo_analisar') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    var urlAnalisar = base + '?action=painel_processo_administrativo_analisar&token=' + encodeURIComponent(tokenSessao) + segredoQS;
    try {
      const resposta = await fetch(urlAnalisar, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mimetype: corpo.mimetype, dados_base64: corpo.dados_base64 })
      });
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao analisar o documento.' });
    }
    return;
  }

  if (acao === 'processo_administrativo_documento') {
    const idDocProcAdm = (req.query && req.query.id) || '';
    try {
      const resposta = await fetch(
        base + '?action=painel_processo_administrativo_documento&token=' + encodeURIComponent(tokenSessao) +
        '&id=' + encodeURIComponent(idDocProcAdm) + segredoQS
      );
      if (!resposta.ok) {
        const erroJson = await resposta.json().catch(function () { return { erro: 'Falha ao obter documento.' }; });
        res.status(resposta.status).json(erroJson);
        return;
      }
      const buffer = Buffer.from(await resposta.arrayBuffer());
      res.setHeader('Content-Type', resposta.headers.get('content-type') || 'application/octet-stream');
      const disposicao = resposta.headers.get('content-disposition');
      if (disposicao) res.setHeader('Content-Disposition', disposicao);
      res.status(200).send(buffer);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao buscar documento.' });
    }
    return;
  }

  if (acao === 'clientes') {
    var url5 = base + '?action=painel_clientes&token=' + encodeURIComponent(tokenSessao) + segredoQS;
    try {
      const resposta = await fetch(url5);
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao buscar clientes.' });
    }
    return;
  }

  if (acao === 'modelos_contrato') {
    var url5b = base + '?action=painel_modelos_contrato&token=' + encodeURIComponent(tokenSessao) + segredoQS;
    try {
      const resposta = await fetch(url5b);
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao buscar modelos de contrato.' });
    }
    return;
  }

  if (acao === 'modelo_campos') {
    var nomeModelo = (req.query && req.query.nome) || '';
    var url5c = base + '?action=painel_modelo_campos&nome=' + encodeURIComponent(nomeModelo) +
      '&token=' + encodeURIComponent(tokenSessao) + segredoQS;
    try {
      const resposta = await fetch(url5c);
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao buscar campos do modelo.' });
    }
    return;
  }

  if (acao === 'padrao_operacional') {
    var opPadrao = (req.query && req.query.op) || corpo.op || '';
    if (opPadrao !== 'listar' && req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    var url6 = base + '?action=painel_padrao_operacional&op=' + encodeURIComponent(opPadrao) + '&token=' + encodeURIComponent(tokenSessao) + segredoQS;
    var camposPadrao = ['aba', 'conteudo'];
    var origemPadrao = opPadrao === 'listar' ? (req.query || {}) : corpo;
    camposPadrao.forEach(function (campo) {
      if (origemPadrao[campo] !== undefined) {
        url6 += '&' + campo + '=' + encodeURIComponent(origemPadrao[campo]);
      }
    });

    try {
      const resposta = await fetch(url6);
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao acessar o padrão operacional.' });
    }
    return;
  }

  if (acao === 'audiencias') {
    var opAud = (req.query && req.query.op) || corpo.op || 'listar';
    var opsQueExigemPost = [
      'iniciar_upload_audiencia', 'finalizar_upload_audiencia', 'excluir', 'perguntar', 'atualizar_tags',
      'comparar', 'gerar_email', 'gerar_resumo_alternativo', 'adicionar_nota', 'remover_nota'
    ];
    if (opsQueExigemPost.indexOf(opAud) !== -1 && req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    var urlAud = base + '?action=painel_audiencias&op=' + encodeURIComponent(opAud) +
      '&token=' + encodeURIComponent(tokenSessao) + segredoQS;
    if (opAud === 'detalhe' && req.query && req.query.id) urlAud += '&id=' + encodeURIComponent(req.query.id);
    if (opAud === 'iniciar_upload_audiencia') {
      var camposIniciar = ['cliente', 'nome_arquivo', 'mimetype', 'tamanho_total', 'pasta_compartilhada'];
      camposIniciar.forEach(function (campo) {
        if (corpo[campo] !== undefined) urlAud += '&' + campo + '=' + encodeURIComponent(corpo[campo]);
      });
    }
    if (opAud === 'finalizar_upload_audiencia' && corpo.upload_id) {
      urlAud += '&upload_id=' + encodeURIComponent(corpo.upload_id);
    }
    if (opAud === 'excluir' && corpo.id) {
      urlAud += '&id=' + encodeURIComponent(corpo.id);
    }
    if (opAud === 'buscar' && req.query && req.query.q) {
      urlAud += '&q=' + encodeURIComponent(req.query.q);
    }
    if (opAud === 'perguntar') {
      if (corpo.id) urlAud += '&id=' + encodeURIComponent(corpo.id);
      if (corpo.pergunta) urlAud += '&pergunta=' + encodeURIComponent(corpo.pergunta);
    }
    if (opAud === 'atualizar_tags') {
      if (corpo.id) urlAud += '&id=' + encodeURIComponent(corpo.id);
      var tagsTexto = Array.isArray(corpo.tags) ? corpo.tags.join(',') : (corpo.tags || '');
      urlAud += '&tags=' + encodeURIComponent(tagsTexto);
    }
    if (opAud === 'comparar' && corpo.id) {
      urlAud += '&id=' + encodeURIComponent(corpo.id);
    }
    if (opAud === 'gerar_email' && corpo.id) {
      urlAud += '&id=' + encodeURIComponent(corpo.id);
    }
    if (opAud === 'gerar_resumo_alternativo') {
      if (corpo.id) urlAud += '&id=' + encodeURIComponent(corpo.id);
      if (corpo.template) urlAud += '&template=' + encodeURIComponent(corpo.template);
    }
    if (opAud === 'adicionar_nota') {
      if (corpo.id) urlAud += '&id=' + encodeURIComponent(corpo.id);
      if (corpo.texto) urlAud += '&texto=' + encodeURIComponent(corpo.texto);
      if (corpo.segundo !== undefined) urlAud += '&segundo=' + encodeURIComponent(corpo.segundo);
    }
    if (opAud === 'remover_nota') {
      if (corpo.id) urlAud += '&id=' + encodeURIComponent(corpo.id);
      if (corpo.nota_id) urlAud += '&nota_id=' + encodeURIComponent(corpo.nota_id);
    }
    try {
      const resposta = await fetch(urlAud);
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao buscar audiencias.' });
    }
    return;
  }

  if (acao === 'audiencia_chunk') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    var urlChunk = base + '?action=painel_audiencia_chunk&token=' + encodeURIComponent(tokenSessao) + segredoQS;
    try {
      const resposta = await fetch(urlChunk, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ upload_id: corpo.upload_id, dados_base64: corpo.dados_base64 })
      });
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao enviar o pedaço do áudio.' });
    }
    return;
  }

  if (acao === 'audiencia_pedaco_ao_vivo') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    var urlPedacoAoVivo = base + '?action=painel_audiencia_pedaco_ao_vivo&token=' + encodeURIComponent(tokenSessao) + segredoQS;
    try {
      const resposta = await fetch(urlPedacoAoVivo, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dados_base64: corpo.dados_base64, mimetype: corpo.mimetype, idioma: corpo.idioma })
      });
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao transcrever o pedaço ao vivo.' });
    }
    return;
  }

  if (acao === 'audiencia_finalizar_com_falantes') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    var urlFinalizarFalantes = base + '?action=painel_audiencia_finalizar_com_falantes&token=' + encodeURIComponent(tokenSessao) + segredoQS;
    try {
      const resposta = await fetch(urlFinalizarFalantes, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          upload_id: corpo.upload_id, falantes_timeline: corpo.falantes_timeline, idioma: corpo.idioma,
          capturas: corpo.capturas,
        })
      });
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao finalizar a audiência.' });
    }
    return;
  }

  if (acao === 'audiencia_perguntar_ao_vivo') {
    if (req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    var urlPerguntarAoVivo = base + '?action=painel_audiencia_perguntar_ao_vivo&token=' + encodeURIComponent(tokenSessao) + segredoQS;
    try {
      const resposta = await fetch(urlPerguntarAoVivo, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcricao_parcial: corpo.transcricao_parcial, pergunta: corpo.pergunta })
      });
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao perguntar sobre a audiência.' });
    }
    return;
  }

  if (acao === 'pauta_audiencias') {
    var opPauta = (req.query && req.query.op) || corpo.op || 'listar';
    if (opPauta !== 'listar' && req.method !== 'POST') {
      res.status(405).json({ erro: 'Metodo nao permitido.' });
      return;
    }
    var urlPauta = base + '?action=painel_pauta_audiencias&op=' + encodeURIComponent(opPauta) +
      '&token=' + encodeURIComponent(tokenSessao) + segredoQS;
    var idPauta = (opPauta === 'listar' ? (req.query && req.query.id) : corpo.id) || '';
    if (idPauta) urlPauta += '&id=' + encodeURIComponent(idPauta);
    try {
      const resposta = await fetch(urlPauta);
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao buscar a pauta de audiencias.' });
    }
    return;
  }

  if (acao === 'audiencia_assemblyai_token') {
    try {
      const resposta = await fetch(
        base + '?action=painel_audiencia_assemblyai_token&token=' + encodeURIComponent(tokenSessao) + segredoQS
      );
      const dados = await resposta.json();
      res.status(resposta.status).json(dados);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao obter token de transcrição ao vivo.' });
    }
    return;
  }

  if (acao === 'audiencia_documento') {
    const idDocAud = (req.query && req.query.id) || '';
    try {
      const resposta = await fetch(
        base + '?action=painel_audiencia_documento&token=' + encodeURIComponent(tokenSessao) +
        '&id=' + encodeURIComponent(idDocAud) + segredoQS
      );
      if (!resposta.ok) {
        const erroJson = await resposta.json().catch(function () { return { erro: 'Falha ao obter documento.' }; });
        res.status(resposta.status).json(erroJson);
        return;
      }
      const buffer = Buffer.from(await resposta.arrayBuffer());
      res.setHeader('Content-Type', resposta.headers.get('content-type') || 'application/pdf');
      const disposicao = resposta.headers.get('content-disposition');
      if (disposicao) res.setHeader('Content-Disposition', disposicao);
      res.status(200).send(buffer);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao buscar documento.' });
    }
    return;
  }

  if (acao === 'documento_gerado') {
    const idDocGerado = (req.query && req.query.id) || '';
    try {
      const resposta = await fetch(
        base + '?action=painel_documento_gerado&token=' + encodeURIComponent(tokenSessao) +
        '&id=' + encodeURIComponent(idDocGerado) + segredoQS
      );
      if (!resposta.ok) {
        const erroJson = await resposta.json().catch(function () { return { erro: 'Falha ao obter documento.' }; });
        res.status(resposta.status).json(erroJson);
        return;
      }
      const buffer = Buffer.from(await resposta.arrayBuffer());
      res.setHeader('Content-Type', resposta.headers.get('content-type') || 'application/pdf');
      const disposicao = resposta.headers.get('content-disposition');
      if (disposicao) res.setHeader('Content-Disposition', disposicao);
      res.status(200).send(buffer);
    } catch (e) {
      res.status(502).json({ erro: 'Erro de conexao ao buscar documento.' });
    }
    return;
  }

  const secaoPedida = (req.query && req.query.secao) || '';
  const url = base + '?action=dashboard&token=' + encodeURIComponent(tokenSessao) +
    (secaoPedida ? '&secao=' + encodeURIComponent(secaoPedida) : '') + segredoQS;

  try {
    const resposta = await fetch(url);
    if (!resposta.ok) {
      res.status(resposta.status).json({ erro: 'sessao_invalida' });
      return;
    }
    const dados = await resposta.json();
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(dados);
  } catch (e) {
    res.status(502).json({ erro: 'Erro de conexao ao buscar os dados.' });
  }
};
