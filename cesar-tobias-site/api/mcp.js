// Conector da Claude (e da Gemini de linha de comando) para o banco de jurisprudencia do escritorio.
// Fala o protocolo MCP ("Model Context Protocol") por HTTP, no modo sem sessao: cada pedido e um POST com
// JSON-RPC e a resposta volta em JSON, sem fluxo continuo (GET responde 405, como o protocolo permite).
//
// O que fica exposto: SO a pesquisa que a aba Jurisprudencia do painel ja faz (precedentes qualificados, acordaos do
// STJ/TJAP/TNU/TRT8, contagem por tribunal e leitura de um julgado pelo id). Nada de SQL livre: as ferramentas chamam
// as mesmas funcoes de api/jurisprudencia.js, com o mesmo usuario SO DE LEITURA do banco "VERO Jurisprudencia"
// (JURIS_LEITURA_URL). O banco da VERO, o Lambda e a AWS nao sao tocados; o banco de jurisprudencia nao tem dado de
// cliente.
//
// Acesso: chave secreta na variavel MCP_CHAVE da Vercel (minimo 32 caracteres). A Claude manda a chave no endereco
// (https://.../api/mcp?chave=...), porque o conector personalizado da Claude nao aceita cabecalho fixo; a Gemini de
// linha de comando pode mandar no cabecalho "Authorization: Bearer <chave>". Sem MCP_CHAVE configurada, o conector
// fica desligado (falha fechada). Para cortar o acesso, basta trocar ou apagar a MCP_CHAVE na Vercel.

const crypto = require('crypto');
const { pesquisa } = require('./jurisprudencia.js');

const VERSOES_PROTOCOLO = ['2025-06-18', '2025-03-26', '2024-11-05'];
const NOME_SERVIDOR = 'vero-jurisprudencia';
const VERSAO_SERVIDOR = '1.0.0';
const MAX_EMENTA_LISTA = 900; // na lista, a ementa vai cortada (a integra vem em ler_julgado)
const LIMITE_POR_MINUTO = 60; // por instancia da funcao: segura um robo descontrolado sem atrapalhar o uso normal

// TRF1 no banco proprio (JURIS_LEITURA_URL_TRF1): 2o grau inteiro; no principal: so o previdenciario de 6 meses.
const RECORTE_TRF1 = process.env.JURIS_LEITURA_URL_TRF1
  ? '2º grau, desde que o DJEN passou a trazer a ementa, abr-jun/2026'
  : 'só previdenciário do 2º grau, últimos 6 meses';
const RECORTE_TRT8 = process.env.JURIS_LEITURA_URL_TRT8 ? 'desde 2014' : 'desde jan/2025';
const INSTRUCOES =
  'Banco de jurisprudência do escritório César Tobias (Macapá/AP). Use para achar precedentes e acórdãos que ' +
  'sustentem uma tese ao escrever peças. Pesquise pela TESE ou pelo tema jurídico, nunca pelo nome do cliente ou ' +
  'por dados do caso. Bases: precedentes qualificados (STF, STJ, TST, TNU, TRF1, TRT8, TJAP; súmulas, OJs e PNs do ' +
  'TST); acórdãos do STJ (últimos 12 meses), TJAP (desde mar/2025, inclui Turmas Recursais), TNU (desde 2017), ' +
  'TRT8 (' + RECORTE_TRT8 + '), TRF1 (' + RECORTE_TRF1 + ') e TRPAAP (Turmas Recursais dos JEFs do Pará e do Amapá, ' +
  'carga única do CJF, até jul/2025, quase tudo de 2017 a 2024; o link abre o acórdão no site do CJF). Fluxo sugerido: contar_por_tribunal para ver onde há resultado; pesquisar_acordaos ou ' +
  'pesquisar_precedentes no tribunal que interessa; ler_julgado para a ementa inteira antes de citar. Só cite o que ' +
  'veio do banco, com o link da fonte. O campo "resultado" é estimativa por regra de texto: confira no inteiro teor. ' +
  'A pesquisa já procura sinônimos jurídicos (ex.: BPC = benefício assistencial = LOAS) e singular/plural. Quando ' +
  'nada tem todas as palavras, ela aceita os que têm quase todas e avisa ("busca ampliada"): confira se cada ' +
  'julgado trata mesmo da tese antes de citar.';

// Codigos que a pessoa (ou a Claude) escreve -> codigos do banco dos precedentes (BNP usa TRF01/TRT08).
const CODIGO_PRECEDENTE = { STF: 'STF', STJ: 'STJ', TST: 'TST', TNU: 'TNU', TRF1: 'TRF01', TRF01: 'TRF01', TRT8: 'TRT08', TRT08: 'TRT08', TJAP: 'TJAP' };

const PROPRIEDADE_TERMO = {
  type: 'string',
  description: 'Palavras da tese ou do tema (ex.: "dano moral desconto indevido benefício"). Aceita aspas para ' +
    'frase exata, OR e -palavra. Também aceita número de processo, de tema ("tema 1474") ou de súmula ("súmula 297").',
};
const PROPRIEDADE_DATA = (o) => ({ type: 'string', description: 'Data ' + o + ' no formato AAAA-MM-DD (opcional).' });

const FERRAMENTAS = [
  {
    name: 'contar_por_tribunal',
    title: 'Contar resultados por tribunal',
    description: 'Mostra quantos precedentes e acórdãos a pesquisa acha em cada tribunal, para escolher onde ' +
      'pesquisar. Não traz os julgados: use depois pesquisar_acordaos ou pesquisar_precedentes.',
    inputSchema: {
      type: 'object',
      properties: { termo: PROPRIEDADE_TERMO, de: PROPRIEDADE_DATA('inicial'), ate: PROPRIEDADE_DATA('final') },
      required: ['termo'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'pesquisar_acordaos',
    title: 'Pesquisar acórdãos',
    description: 'Lista acórdãos de um tribunal (20 por página), com ementa resumida, órgão, relator, data, resultado ' +
      'estimado e link. STJ: últimos 12 meses. TJAP: desde mar/2025, data da publicação no DJEN; inclui Turmas ' +
      'Recursais do JEC. TNU: desde 2017. TRT8: ' + RECORTE_TRT8 + ', data de assinatura. TRF1: ' + RECORTE_TRF1 + ', data da publicação no DJEN. ' +
      'TRPAAP: Turmas Recursais dos JEFs do Pará e do Amapá, até jul/2025, data do julgamento, link para o acórdão no CJF.',
    inputSchema: {
      type: 'object',
      properties: {
        termo: PROPRIEDADE_TERMO,
        tribunal: { type: 'string', enum: pesquisa.TRIBUNAIS_ACORDAO, description: 'Tribunal dos acórdãos.' },
        orgao: {
          type: 'string',
          enum: [].concat(pesquisa.ORGAOS_ACORDAO, pesquisa.ORGAOS_TJAP, pesquisa.ORGAOS_TRT8,
            pesquisa.ORGAOS_TRF1.filter((o) => pesquisa.ORGAOS_TRT8.indexOf(o) === -1), pesquisa.ORGAOS_TRPAAP),
          description: 'Órgão julgador (opcional). STJ: seções e turmas; TJAP: "Câmara Única", "Turma Recursal"...; ' +
            'TRT8: turmas e seções; TRPAAP: "1ª Turma Recursal PA/AP", "2ª Turma Recursal PA/AP". Não vale para a TNU.',
        },
        relator: { type: 'string', description: 'Nome do relator (opcional), como aparece nos julgados.' },
        resultado: {
          type: 'string',
          enum: Object.keys(pesquisa.RESULTADOS),
          description: 'Resultado do julgamento (opcional; estimativa por regra de texto).',
        },
        de: PROPRIEDADE_DATA('inicial'),
        ate: PROPRIEDADE_DATA('final'),
        ordem: { type: 'string', enum: ['relevancia', 'recentes', 'antigos'], description: 'Padrão: relevancia quando há palavras.' },
        pagina: { type: 'integer', minimum: 1, maximum: 50, description: 'Página (20 por página). Padrão 1.' },
      },
      required: ['termo', 'tribunal'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'pesquisar_precedentes',
    title: 'Pesquisar precedentes qualificados',
    description: 'Lista precedentes qualificados (repercussão geral, repetitivos, IRDR, IAC, súmulas, súmulas ' +
      'vinculantes, OJs e PNs do TST etc.), 20 por página, com a tese e o link oficial.',
    inputSchema: {
      type: 'object',
      properties: {
        termo: PROPRIEDADE_TERMO,
        tribunal: { type: 'string', enum: ['STF', 'STJ', 'TST', 'TNU', 'TRF1', 'TRT8', 'TJAP'], description: 'Tribunal (opcional).' },
        especie: { type: 'string', enum: Object.keys(pesquisa.ESPECIES), description: 'Tipo de precedente (opcional).' },
        so_vigentes: { type: 'boolean', description: 'Esconder os cancelados. Padrão: sim.' },
        so_com_tese: { type: 'boolean', description: 'Só os que já têm tese firmada. Padrão: não.' },
        ordem: { type: 'string', enum: ['relevancia', 'recentes', 'antigos'], description: 'Padrão: relevancia.' },
        pagina: { type: 'integer', minimum: 1, maximum: 50, description: 'Página (20 por página). Padrão 1.' },
      },
      required: ['termo'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'ler_julgado',
    title: 'Ler um julgado inteiro',
    description: 'Traz a ementa (ou a tese) completa de um julgado pelo id que a pesquisa devolveu ' +
      '(ex.: "STJ:123456", "TJAP:abc", "PREC:10587"), com os dados para citar e o link da fonte.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Id do julgado, exatamente como veio na pesquisa.' } },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
];

// ---------- acesso ----------
function chaveRecebida(req) {
  const auth = (req.headers && req.headers['authorization']) || '';
  if (auth.indexOf('Bearer ') === 0) return auth.slice(7).trim();
  const q = req.query || {};
  return typeof q.chave === 'string' ? q.chave : '';
}
function chaveConfere(recebida) {
  const certa = process.env.MCP_CHAVE || '';
  if (certa.length < 32 || !recebida) return false;
  const a = crypto.createHash('sha256').update(String(recebida)).digest();
  const b = crypto.createHash('sha256').update(certa).digest();
  return crypto.timingSafeEqual(a, b);
}

const contagem = { minuto: 0, n: 0 };
function dentroDoLimite() {
  const minuto = Math.floor(Date.now() / 60000);
  if (contagem.minuto !== minuto) { contagem.minuto = minuto; contagem.n = 0; }
  contagem.n += 1;
  return contagem.n <= LIMITE_POR_MINUTO;
}

// ---------- texto que volta para a Claude ----------
function cortar(t, max) {
  const s = String(t || '').trim();
  return s.length > max ? s.slice(0, max).replace(/\s+\S*$/, '') + ' […] (ementa cortada; use ler_julgado para a íntegra)' : s;
}
function dataBr(d) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || ''));
  return m ? m[3] + '/' + m[2] + '/' + m[1] : '';
}
function linhasAcordao(a, completo) {
  const data = a.data_julgamento ? 'julgado em ' + dataBr(a.data_julgamento)
    : a.data_publicacao ? (a.data_assinatura ? 'assinado em ' : 'publicado em ') + dataBr(a.data_publicacao) + (a.fonte_data ? ' (' + a.fonte_data + ')' : '') : '';
  const cab = [a.sigla || a.tribunal, [a.classe, a.numero].filter(Boolean).join(' '), a.orgao_julgador, a.relator ? 'Rel. ' + a.relator : '', data]
    .filter(Boolean).join(', ');
  const l = ['[' + a.id + '] ' + cab];
  l.push('Resultado (estimado): ' + a.resultado_nome);
  if (a.tema) l.push('Tema: ' + a.tema);
  if (a.tese) l.push('Tese: ' + (completo ? a.tese : cortar(a.tese, 400)));
  l.push('Ementa: ' + (completo ? a.ementa : cortar(a.ementa, MAX_EMENTA_LISTA)));
  if (completo && a.informacoes_complementares) l.push('Informações complementares: ' + a.informacoes_complementares);
  if (a.link) l.push(a.link_nome + ': ' + a.link);
  if (a.posteriores && a.posteriores.length) {
    l.push('ATENÇÃO: há decisão posterior no mesmo processo (pode ter mudado este julgado; confira antes de citar):');
    a.posteriores.forEach((d) => l.push('- [' + d.id + '] ' + [d.sigla, d.classe, d.data ? 'publicada em ' + dataBr(d.data) : '', 'resultado (estimado): ' + d.resultado_nome].filter(Boolean).join(', ')));
  }
  return l.join('\n');
}
function linhasPrecedente(p, completo) {
  const cab = [p.tribunal, p.especie_nome + (p.numero ? ' ' + p.numero : ''), p.situacao, p.orgao_julgador,
    p.data_julgamento ? 'julgado em ' + dataBr(p.data_julgamento) : ''].filter(Boolean).join(', ');
  const l = ['[PREC:' + p.id + '] ' + cab + (p.todas_as_palavras === false ? ' (não tem todas as palavras da pesquisa)' : '')];
  if (p.titulo) l.push('Título: ' + p.titulo);
  if (p.questao) l.push('Questão: ' + (completo ? p.questao : cortar(p.questao, 500)));
  l.push('Tese: ' + (p.tese ? (completo ? p.tese : cortar(p.tese, MAX_EMENTA_LISTA)) : '(ainda sem tese firmada)'));
  if (completo && p.historico) l.push('Histórico: ' + p.historico);
  if (completo && p.processos && p.processos.length) {
    l.push('Processos: ' + p.processos.map((pr) => pr.numero + (pr.paradigma ? ' (paradigma)' : '') + (pr.link ? ' ' + pr.link : '')).join('; '));
  }
  if (p.link) l.push(p.link_nome + ': ' + p.link);
  return l.join('\n');
}

function texto(t) { return { content: [{ type: 'text', text: t }] }; }

// Avisos da pesquisa: os sinonimos usados e, se foi ampliada, quantas palavras foram exigidas.
function linhaSinonimos(r) {
  const s = (r && r.sinonimos) || [];
  return s.length ? '\nSinônimos incluídos: ' + s.map((x) => '"' + x.digitado + '" também como ' + x.tambem.map((t) => '"' + t + '"').join(', ')).join('; ') + '.' : '';
}
function textoAmpliada(a) {
  if (!a) return '';
  return a.com_todas
    ? ' (só ' + a.com_todas + ' com todas as palavras; os demais têm ' + a.exigidas + ' das ' + a.de + ' partes da pesquisa, e vêm depois)'
    : ' (busca ampliada: nenhum tinha todas as palavras; estes têm pelo menos ' + a.exigidas + ' das ' + a.de + ' partes da pesquisa)';
}
function erroFerramenta(t) { return { content: [{ type: 'text', text: t }], isError: true }; }

function termoDe(args) { return String((args && args.termo) || '').trim(); }
function datas(args, q) {
  if (args.de) q.de = String(args.de);
  if (args.ate) q.ate = String(args.ate);
  return q;
}

async function chamarFerramenta(nome, args) {
  args = args && typeof args === 'object' ? args : {};
  if (nome === 'contar_por_tribunal') {
    const termo = termoDe(args);
    if (!termo) return erroFerramenta('Informe o termo da pesquisa.');
    const r = await pesquisa.contarTodas(datas(args, { q: termo }));
    const prec = r.precedentes.tribunais.map((x) => x.nome + ' ' + x.total).join(', ') || 'nenhum';
    const ac = r.acordaos.map((x) => x.tribunal + ' ' + x.total + (x.ampliada ? '*' : '')).join(', ');
    const amp = r.acordaos.filter((x) => x.ampliada);
    return texto('Pesquisa: "' + r.q + '"' + (r.de || r.ate ? ' (período ' + (r.de || '…') + ' a ' + (r.ate || '…') + ')' : '') + '\n' +
      'Precedentes qualificados (' + r.precedentes.total + '): ' + prec + textoAmpliada(r.precedentes.ampliada) + '\n' +
      'Acórdãos: ' + ac +
      (amp.length ? '\n* busca ampliada nesse tribunal: nenhum acórdão tinha todas as palavras; o número conta os que têm quase todas.' : '') +
      linhaSinonimos(r));
  }
  if (nome === 'pesquisar_acordaos') {
    const termo = termoDe(args);
    if (!termo) return erroFerramenta('Informe o termo da pesquisa.');
    if (pesquisa.TRIBUNAIS_ACORDAO.indexOf(String(args.tribunal || '')) === -1) {
      return erroFerramenta('Informe o tribunal: ' + pesquisa.TRIBUNAIS_ACORDAO.join(', ') + '.');
    }
    const q = datas(args, { q: termo, tribunal: String(args.tribunal), ordem: String(args.ordem || 'relevancia'), pagina: String(args.pagina || 1) });
    if (args.orgao) q.orgao = String(args.orgao);
    if (args.relator) q.relator = String(args.relator);
    if (args.resultado) q.resultado = String(args.resultado);
    const r = await pesquisa.buscarAcordaos(q);
    const paginas = Math.max(1, Math.ceil(r.total / r.por_pagina));
    const topo = r.tribunal + ': ' + r.total + ' acórdão(s) para "' + termo + '"' +
      ' (página ' + r.pagina + ' de ' + paginas + ', ordem: ' + r.ordem + ')' +
      (r.relevancia_parcial ? '. Relevância calculada entre os ' + r.limite_relevancia + ' mais recentes.' : '') +
      textoAmpliada(r.ampliada) + linhaSinonimos(r);
    if (!r.resultados.length) return texto(topo + '\nNenhum acórdão nesta página.');
    return texto(topo + '\n\n' + r.resultados.map((a) => linhasAcordao(a, false)).join('\n\n'));
  }
  if (nome === 'pesquisar_precedentes') {
    const termo = termoDe(args);
    if (!termo) return erroFerramenta('Informe o termo da pesquisa.');
    const q = { q: termo, ordem: String(args.ordem || 'relevancia'), pagina: String(args.pagina || 1) };
    if (args.tribunal) {
      const c = CODIGO_PRECEDENTE[String(args.tribunal).toUpperCase()];
      if (!c) return erroFerramenta('Tribunal inválido para precedentes.');
      q.tribunal = c;
    }
    if (args.especie) q.especie = String(args.especie);
    if (args.so_vigentes !== false) q.vigentes = '1';
    if (args.so_com_tese === true) q.com_tese = '1';
    const r = await pesquisa.buscar(q);
    const paginas = Math.max(1, Math.ceil(r.total / r.por_pagina));
    const topo = 'Precedentes qualificados: ' + r.total + ' para "' + termo + '" (página ' + r.pagina + ' de ' + paginas + ')' +
      textoAmpliada(r.ampliada) + linhaSinonimos(r);
    if (!r.resultados.length) return texto(topo + '\nNenhum precedente nesta página.');
    return texto(topo + '\n\n' + r.resultados.map((p) => linhasPrecedente(p, false)).join('\n\n'));
  }
  if (nome === 'ler_julgado') {
    const r = await pesquisa.lerJulgado(args.id);
    if (!r) return erroFerramenta('Julgado não encontrado. Use o id exatamente como veio na pesquisa (ex.: "STJ:123", "PREC:10587").');
    return texto(r.tipo === 'acordao' ? linhasAcordao(r.julgado, true) : linhasPrecedente(r.julgado, true));
  }
  return null;
}

// ---------- JSON-RPC ----------
function resposta(id, result) { return { jsonrpc: '2.0', id, result }; }
function falha(id, code, message) { return { jsonrpc: '2.0', id: id === undefined ? null : id, error: { code, message } }; }

async function tratarMensagem(m) {
  if (!m || typeof m !== 'object' || m.jsonrpc !== '2.0' || typeof m.method !== 'string') {
    return falha(m && m.id, -32600, 'Pedido inválido.');
  }
  const ehNotificacao = !Object.prototype.hasOwnProperty.call(m, 'id');
  if (ehNotificacao) return null; // notifications/initialized, cancelled... nada a responder
  const params = m.params && typeof m.params === 'object' ? m.params : {};
  switch (m.method) {
    case 'initialize': {
      const pedida = String(params.protocolVersion || '');
      return resposta(m.id, {
        protocolVersion: VERSOES_PROTOCOLO.indexOf(pedida) !== -1 ? pedida : VERSOES_PROTOCOLO[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: NOME_SERVIDOR, title: 'Jurisprudência VERO', version: VERSAO_SERVIDOR },
        instructions: INSTRUCOES,
      });
    }
    case 'ping':
      return resposta(m.id, {});
    case 'tools/list':
      return resposta(m.id, { tools: FERRAMENTAS });
    case 'tools/call': {
      if (!FERRAMENTAS.some((f) => f.name === params.name)) return falha(m.id, -32602, 'Ferramenta desconhecida: ' + String(params.name || ''));
      try {
        return resposta(m.id, await chamarFerramenta(params.name, params.arguments));
      } catch (e) {
        return resposta(m.id, erroFerramenta('Não foi possível consultar o banco de jurisprudência agora. Tente de novo em instantes.'));
      }
    }
    case 'resources/list':
      return resposta(m.id, { resources: [] });
    case 'prompts/list':
      return resposta(m.id, { prompts: [] });
    default:
      return falha(m.id, -32601, 'Método não suportado: ' + m.method);
  }
}

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json(falha(null, -32000, 'Use POST.'));
    return;
  }
  if (!process.env.MCP_CHAVE || !process.env.JURIS_LEITURA_URL) {
    res.status(503).json(falha(null, -32000, 'Conector desligado.'));
    return;
  }
  if (!chaveConfere(chaveRecebida(req))) {
    res.status(401).json(falha(null, -32001, 'Chave ausente ou inválida.'));
    return;
  }
  if (!dentroDoLimite()) {
    res.status(429).json(falha(null, -32000, 'Muitos pedidos. Aguarde um minuto.'));
    return;
  }
  let corpo = req.body;
  if (typeof corpo === 'string') { try { corpo = JSON.parse(corpo); } catch (e) { corpo = undefined; } }
  if (corpo === undefined || corpo === null) { res.status(400).json(falha(null, -32700, 'JSON inválido.')); return; }

  if (Array.isArray(corpo)) {
    if (!corpo.length || corpo.length > 10) { res.status(400).json(falha(null, -32600, 'Lote inválido.')); return; }
    const saidas = (await Promise.all(corpo.map(tratarMensagem))).filter(Boolean);
    if (!saidas.length) { res.status(202).end(); return; }
    res.status(200).json(saidas);
    return;
  }
  const saida = await tratarMensagem(corpo);
  if (!saida) { res.status(202).end(); return; }
  res.status(200).json(saida);
}

module.exports = handler;
module.exports._interno = { chaveConfere, chaveRecebida, chamarFerramenta, tratarMensagem, linhasAcordao, linhasPrecedente, FERRAMENTAS, LIMITE_POR_MINUTO, contagem };
