// Pesquisa de jurisprudencia do painel: precedentes qualificados (STF, STJ, TST, TNU, TRF1, TRT8, TJAP) e,
// com base=acordaos, acordaos do STJ (dados abertos, ultimos 12 meses), do TJAP (DJEN), da TNU (eproc do CJF), do TRT8
// (pesquisa de jurisprudencia do PJe do TRT8), do TRF1 (DJEN) e das Turmas Recursais PA/AP (arquivo aberto do CJF); e
// as sentencas do 1o grau do Amapa (TJAPS, TRT8S, TRF1S). Cada tribunal pode morar num banco proprio (urlDoTribunal).
// Os dados ficam num banco Neon proprio ("VERO Jurisprudencia"), separado do banco da VERO, e sao lidos
// aqui mesmo, pela Vercel, com um usuario SO DE LEITURA (variavel JURIS_LEITURA_URL). O Lambda so e
// chamado para conferir a sessao do painel (ver sessaoValida): nenhum dado passa por ele e o banco da
// VERO nao e tocado.
// Conversa com o Neon pelo mesmo protocolo HTTP do driver oficial @neondatabase/serverless (POST
// https://api.<regiao>/sql com o cabecalho Neon-Connection-String), sem dependencia nova no projeto.

const buscaJuris = require('./_busca-juris.js');
const saudeJuris = require('./_saude-juris.js');
const corretorJuris = require('./_corretor-juris.js');

const BASE_LAMBDA = 'https://63quf5pqd4t5hgjuvi67r3juzq0mawnb.lambda-url.us-east-1.on.aws/';
const POR_PAGINA = 20;
const MAX_PAGINA = 50;
const MAX_TERMO = 200;
const VALIDADE_SESSAO_MS = 5 * 60 * 1000;
// Ordenar por relevancia nos acordaos recalcula o vetor de busca de cada acordao encontrado (o indice e de
// expressao, sem coluna gravada): ~0,3 ms por acordao. Para nao pesar no banco gratis, a relevancia e calculada
// entre os LIMITE_RELEVANCIA mais recentes que batem com a pesquisa, e a tela avisa quando ha mais que isso.
const LIMITE_RELEVANCIA = 2000;
const ORDENS = ['relevancia', 'recentes', 'antigos'];

// "2026-03-01" -> "2026-03-01"; qualquer outra coisa -> null (o banco so recebe data valida).
function dataValida(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '').trim());
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] && +m[1] >= 1900 && +m[1] <= 2100 ? m[0] : null;
}
// Periodo pedido: aceita so um dos lados; se vier invertido (de depois de ate), destroca.
function periodo(query) {
  let de = dataValida(query.de);
  let ate = dataValida(query.ate);
  if (de && ate && de > ate) { const t = de; de = ate; ate = t; }
  return { de, ate };
}
function ordemPedida(query) { return ORDENS.indexOf(String(query.ordem || '')) !== -1 ? String(query.ordem) : null; }

// Relator: a tela manda a chave do nome (maiusculas, sem acento). O banco grava cada tribunal de um jeito:
// STJ "NANCY ANDRIGHI", TJAP "Desembargadora Stella Ramos", TNU "FULANO (para o acórdão: BELTRANO)".
// No caso da TNU, o filtro pega tanto o relator sorteado quanto o relator para o acordao.
function chaveRelator(v) {
  return String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
}
// "FULANO (para o acórdão: BELTRANO)" -> ["FULANO", "BELTRANO"]
function relatoresDoTexto(v) {
  const t = String(v || '').trim();
  const m = /^(.*?)\s*\(\s*para o ac[oó]rd[aã]o\s*:\s*(.+?)\s*\)\s*$/i.exec(t);
  return (m ? [m[1], m[2]] : [t]).map((n) => n.trim()).filter(Boolean);
}
// Mesmo ministro gravado de dois jeitos nos dados abertos do STJ.
const APELIDOS_RELATOR = { 'ROGERIO SCHIETTI CRUZ': 'ROGERIO SCHIETTI' };
function chaveRelatorUnica(v) { const c = chaveRelator(v); return APELIDOS_RELATOR[c] || c; }
function relatorPedido(v) {
  const c = chaveRelatorUnica(v);
  return /^[A-Z][A-Z .'()-]{2,119}$/.test(c) ? c : null;
}

// Rotulos que o advogado ve. Codigos do banco = codigos do BNP (TRF01/TRT08 com zero).
const TRIBUNAIS = { STF: 'STF', STJ: 'STJ', TST: 'TST', TNU: 'TNU', TRF01: 'TRF1', TRT08: 'TRT8', TJAP: 'TJAP' };
const ESPECIES = {
  RG: 'Repercussão geral', RR: 'Recurso repetitivo', IRR: 'Recurso repetitivo (TST)', SUM: 'Súmula',
  SV: 'Súmula vinculante', IRDR: 'IRDR', IAC: 'IAC', PUIL: 'PUIL', CT: 'Controvérsia', SIRDR: 'Suspensão em IRDR',
  ADI: 'ADI', ADC: 'ADC', ADO: 'ADO', ADPF: 'ADPF',
  // Verbetes do TST (livro oficial de Sumulas, OJs e PNs)
  'OJ-TP': 'OJ do Tribunal Pleno/Órgão Especial', 'OJ-SDI1': 'OJ da SBDI-I', 'OJ-SDI1T': 'OJ transitória da SBDI-I',
  'OJ-SDI2': 'OJ da SBDI-II', 'OJ-SDC': 'OJ da SDC', PN: 'Precedente normativo',
  QO: 'Questão de ordem',
};
// Especies que sao verbetes (sumula, OJ, PN do TST): o "questao" guarda o titulo do verbete e a "tese", o texto.
const PAGINA_LIVRO_TST = 'https://www.tst.jus.br/livro-de-sumulas-ojs-e-pns';
function ehLivroTst(p) {
  return p.tribunal === 'TST' && typeof p.url_fonte === 'string' && p.url_fonte.indexOf('tst.jus.br/livro-de-sumulas') !== -1;
}

// Orgaos julgadores do STJ vem em sigla nos dados abertos.
const ORGAOS = { 'STJ:S1': 'Primeira Seção', 'STJ:S2': 'Segunda Seção', 'STJ:S3': 'Terceira Seção', 'STJ:CE': 'Corte Especial' };

// 20 digitos = numeracao unica do CNJ (NNNNNNN-DD.AAAA.J.TR.OOOO); o resto fica como veio (ex.: "REsp 2252171").
function formatarProcesso(v) {
  const t = String(v == null ? '' : v).trim().slice(0, 60);
  const m = /^(\d{7})(\d{2})(\d{4})(\d)(\d{2})(\d{4})$/.exec(t);
  return m ? m[1] + '-' + m[2] + '.' + m[3] + '.' + m[4] + '.' + m[5] + '.' + m[6] : t;
}

const sessoesValidas = new Map(); // token -> validade (ms); so vive enquanto a funcao estiver "quente"

function obterToken(req) {
  const auth = (req.headers && req.headers['authorization']) || '';
  return auth.indexOf('Bearer ') === 0 ? auth.slice(7).trim() : '';
}

// Conferencia do login SEM precisar publicar nada novo no Lambda: usa a rota que o painel ja tem para a tela de
// Processo Administrativo ("analisar documento"). Ela confere o segredo do proxy, a sessao e a permissao "processos"
// (a mesma que libera esta aba no menu) ANTES de qualquer outra coisa; com o corpo vazio, para logo em seguida com
// 400 "Envie um arquivo." sem ler Drive, banco ou IA. Entao: 400 com essa mensagem = sessao valida e com permissao;
// qualquer outra resposta (401, 403, 500, outra mensagem) = recusa. Se um dia a rota mudar, a pesquisa recusa
// (falha fechada), nunca libera. Quando a acao painel_sessao_valida estiver publicada no Lambda, trocar por ela.
const MENSAGEM_SESSAO_OK = 'Envie um arquivo.';
async function sessaoValida(token) {
  const agora = Date.now();
  const validade = sessoesValidas.get(token);
  if (validade && validade > agora) return true;
  const resposta = await fetch(
    BASE_LAMBDA + '?action=painel_processo_administrativo_analisar&token=' + encodeURIComponent(token),
    // segredo no cabecalho, nunca na URL
    { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dashboard-Secret': process.env.DASHBOARD_SECRET || '' }, body: '{}' }
  );
  const dados = await resposta.json().catch(() => ({}));
  const ok = resposta.status === 400 && !!dados && dados.erro === MENSAGEM_SESSAO_OK;
  if (!ok) { sessoesValidas.delete(token); return false; }
  if (sessoesValidas.size > 500) sessoesValidas.clear();
  sessoesValidas.set(token, agora + VALIDADE_SESSAO_MS);
  return true;
}

// Mesmo endereco que o driver oficial monta: troca o primeiro pedaco do host por "api.".
function enderecoSql(urlConexao) {
  const host = new URL(urlConexao).hostname;
  return 'https://' + host.replace(/^[^.]+\./, 'api.') + '/sql';
}

// Banco de cada tribunal. Um tribunal pode morar num banco Neon proprio (o plano gratis da 1 GB por projeto): basta a
// variavel JURIS_LEITURA_URL_<TRIBUNAL> (ex.: JURIS_LEITURA_URL_TRT8, criada em 12/2026 para o acervo do TRT8 desde 2014).
// Sem a variavel, o tribunal fica no banco principal (JURIS_LEITURA_URL). Precedentes e sessoes ficam sempre no principal.
// Bases que moram no banco proprio de outro tribunal: as Turmas Recursais PA/AP (carga unica do CJF, dez/2026) ficam
// no banco do TRF1, entao usam JURIS_LEITURA_URL_TRF1 (sem variavel nova na Vercel). As sentencas da Justica Federal
// no Amapa (TRF1S) ficam no banco das sentencas, com as do TJAP: usam JURIS_LEITURA_URL_TJAPS.
const BANCO_DE_OUTRO = { TRPAAP: 'TRF1', TRF1S: 'TJAPS' };
function urlDoTribunal(tribunal) {
  const t = String(tribunal || '');
  const ok = /^[A-Z0-9]{2,8}$/.test(t);
  const extra = ok ? process.env['JURIS_LEITURA_URL_' + t] || (BANCO_DE_OUTRO[t] ? process.env['JURIS_LEITURA_URL_' + BANCO_DE_OUTRO[t]] : null) : null;
  return extra || process.env.JURIS_LEITURA_URL;
}
// [tribunais] -> [{ url, tribunais }]: um grupo por banco, na ordem em que os tribunais aparecem.
function gruposPorBanco(tribunais) {
  const grupos = [];
  tribunais.forEach((t) => {
    const url = urlDoTribunal(t);
    let g = grupos.find((x) => x.url === url);
    if (!g) { g = { url, tribunais: [] }; grupos.push(g); }
    g.tribunais.push(t);
  });
  return grupos;
}

async function consultar(sql, params, url) {
  const urlConexao = url || process.env.JURIS_LEITURA_URL;
  const resposta = await fetch(enderecoSql(urlConexao), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Neon-Connection-String': urlConexao,
      'Neon-Raw-Text-Output': 'true',
      'Neon-Array-Mode': 'true',
    },
    body: JSON.stringify({ query: sql, params: params || [] }),
  });
  const dados = await resposta.json().catch(() => null);
  if (!resposta.ok || !dados || !Array.isArray(dados.rows) || !Array.isArray(dados.fields)) {
    const e = new Error('consulta_falhou');
    e.status = resposta.status;
    throw e;
  }
  return dados.rows.map((linha) => {
    const obj = {};
    dados.fields.forEach((f, i) => { obj[f.name] = linha[i]; });
    return obj;
  });
}

// A mesma consulta em cada banco (cada um com os seus tribunais), em paralelo; as linhas voltam juntas.
async function consultarPorBanco(tribunais, consultaDoGrupo) {
  const partes = await Promise.all(gruposPorBanco(tribunais).map(consultaDoGrupo));
  return [].concat(...partes);
}

// A tese de algumas sumulas vem com HTML do site do tribunal; aqui vira texto puro (a tela escapa de novo).
function textoPuro(v) {
  if (v == null) return '';
  return String(v)
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/\s*p\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&#(\d{1,6});/g, (_, n) => {
      const cp = parseInt(n, 10);
      const win1252 = { 145: '\u2018', 146: '\u2019', 147: '\u201C', 148: '\u201D', 150: '\u2013', 151: '\u2014' };
      if (win1252[cp]) return win1252[cp];
      return cp > 31 && cp < 0x10FFFF ? String.fromCodePoint(cp) : '';
    })
    .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Algumas linhas do BNP trazem "não informado" no lugar da tese: para a tela, isso e "sem tese".
function semConteudo(t) {
  return /^(n[aã]o informad[oa]|-|null)\.?$/i.test(t) ? '' : t;
}

function linkSeguro(v) {
  return typeof v === 'string' && /^https:\/\/[^\s"'<>]+$/i.test(v) ? v : null;
}

function linkDoPrecedente(p) {
  if (ehLivroTst(p)) return PAGINA_LIVRO_TST;
  // As linhas que vieram do BNP ja guardam a pagina do precedente; as do STJ (dados abertos) guardam
  // so o conjunto de dados, entao o link aponta para a mesma pesquisa do BNP.
  const url = linkSeguro(p.url_fonte);
  if (url && url.indexOf('pangeabnp.pdpj.jus.br') !== -1) return url;
  return 'https://pangeabnp.pdpj.jus.br/pesquisa/?nr=' + encodeURIComponent(p.numero) +
    '&orgao=' + encodeURIComponent(p.tribunal) + '&tipo=' + encodeURIComponent(p.especie);
}

function montarPrecedente(p) {
  let extras = {};
  try { extras = p.extras ? JSON.parse(p.extras) : {}; } catch (e) { extras = {}; }
  // Processo paradigma: o "leading case" (marcado pelo STJ) vem primeiro; numero CNJ de 20 digitos vai formatado.
  const lista = Array.isArray(extras.processos) ? extras.processos.slice() : [];
  lista.sort((a, b) => (b && b.leading_case === 'S' ? 1 : 0) - (a && a.leading_case === 'S' ? 1 : 0));
  const processos = lista.slice(0, 5).map((pr) => ({
    numero: formatarProcesso(pr && pr.processo),
    link: linkSeguro(pr && pr.link),
    relator: pr && pr.relator ? String(pr.relator).slice(0, 80) : null,
    paradigma: !!(pr && pr.leading_case === 'S'),
  })).filter((pr) => pr.numero);
  const livroTst = ehLivroTst(p);
  return {
    id: p.id,
    tribunal: TRIBUNAIS[p.tribunal] || p.tribunal,
    especie: p.especie,
    especie_nome: ESPECIES[p.especie] || p.especie,
    numero: p.numero,
    verbete: livroTst,
    titulo: livroTst ? textoPuro(p.questao) : '',
    historico: livroTst && typeof extras.historico === 'string' ? textoPuro(extras.historico).slice(0, 6000) : '',
    nota: livroTst && typeof extras.cabecalho === 'string' ? textoPuro(extras.cabecalho).slice(0, 600) : '',
    reafirmado_em_irr: livroTst && typeof extras.reafirmado_em_irr === 'string' ? textoPuro(extras.reafirmado_em_irr).slice(0, 4000) : '',
    link_nome: livroTst ? 'Abrir o livro de súmulas, OJs e PNs do TST' : 'Abrir no Banco Nacional de Precedentes',
    questao: livroTst ? '' : textoPuro(p.questao),
    tese: semConteudo(textoPuro(p.tese)),
    situacao: textoPuro(p.situacao),
    orgao_julgador: ORGAOS[p.tribunal + ':' + p.orgao_julgador] || p.orgao_julgador || null,
    data_julgamento: p.data_julgamento || null,
    data_afetacao: typeof extras.data_afetacao === 'string' ? extras.data_afetacao.slice(0, 10) : null,
    atualizado_em: p.atualizado_em || (typeof extras.atualizacao_bnp === 'string' ? extras.atualizacao_bnp.slice(0, 10) : null),
    link: linkDoPrecedente(p),
    processos,
  };
}

// "1474", "tema 1474", "súmula 676", "IRDR 26": pesquisa pelo numero do precedente (e pela especie, se veio escrita).
// "OJ 394" vale para qualquer OJ do TST (SBDI-I, SBDI-II, SDC...); "PN 120" e precedente normativo.
const ESPECIE_POR_PALAVRA = { sumula: 'SUM', sv: 'SV', irdr: 'IRDR', iac: 'IAC', irr: 'IRR', puil: 'PUIL', rg: 'RG', rr: 'RR', adi: 'ADI', adc: 'ADC', ado: 'ADO', adpf: 'ADPF', oj: 'OJ*', pn: 'PN' };
function numeroPesquisado(termo) {
  const m = /^\s*(tema|s[uú]mula(?:\s+vinculante)?|sv|irdr|iac|irr|puil|rg|rr|adi|adc|ado|adpf|oj|pn)?\s*(?:n[ºo°.]*)?\s*(\d{1,6})\s*$/i.exec(termo);
  if (!m) return null;
  let palavra = (m[1] || '').toLowerCase().replace('ú', 'u');
  if (/^sumula\s+vinculante$/.test(palavra)) palavra = 'sv';
  return { numero: String(parseInt(m[2], 10)), especie: ESPECIE_POR_PALAVRA[palavra] || null };
}

// Plano da pesquisa por palavras (sinonimos, singular/plural: api/_busca-juris.js), ou null quando o termo e um
// numero (tema, sumula, processo) ou esta vazio. exata=1 (uso interno da busca pela peca, que tem as suas siglas e
// a sua propria reducao de palavras) fica com a pesquisa de antes: websearch puro, sem sinonimos e sem 2a tentativa.
function planoDoTermo(termo, numerico, query) {
  if (!termo || numerico) return null;
  return query && query.exata === '1' ? { websearch: true } : buscaJuris.planoDaBusca(termo);
}
function podeAmpliar(query, plano) {
  return !!plano && !plano.websearch && query.exata !== '1' && buscaJuris.niveis(plano).length > 0;
}
// O que vai junto da resposta para a tela e o conector: os sinonimos usados, as palavras a destacar e, se a
// pesquisa foi ampliada, quantas palavras (unidades) foram exigidas de quantas.
function infoDaBusca(plano, ampliada) {
  return {
    sinonimos: buscaJuris.sinonimosUsados(plano),
    destacar: buscaJuris.palavrasParaDestacar(plano),
    ampliada: ampliada || null,
  };
}

// Condicoes da pesquisa nos precedentes (a lista e a contagem da busca unica usam exatamente as mesmas).
// semFiltroTribunal: na busca unica, o tribunal e o tipo nao valem (a contagem ja vem separada por tribunal).
// nivel: na segunda tentativa, quantas unidades da pesquisa o precedente precisa ter (null = todas).
function condicoesPrecedentes(query, params, semFiltroTribunal, nivel) {
  const termo = String(query.q || '').trim().slice(0, MAX_TERMO);
  const tribunal = !semFiltroTribunal && Object.prototype.hasOwnProperty.call(TRIBUNAIS, query.tribunal) ? query.tribunal : null;
  let especie = !semFiltroTribunal && Object.prototype.hasOwnProperty.call(ESPECIES, query.especie) ? query.especie : null;
  const comTese = query.com_tese === '1';
  const soVigentes = query.vigentes === '1';
  const pedidoNumero = termo ? numeroPesquisado(termo) : null;
  const numero = pedidoNumero ? pedidoNumero.numero : null;
  if (pedidoNumero && pedidoNumero.especie && !especie) especie = pedidoNumero.especie;

  const condicoes = [];
  let rank = '';
  let consulta = '';
  let achadas = '';
  const plano = planoDoTermo(termo, !!numero, query);
  if (numero) {
    params.push(numero);
    condicoes.push('p.numero = $' + params.length);
  } else if (plano && plano.websearch) {
    params.push(termo);
    consulta = ", websearch_to_tsquery('portuguese', public.f_unaccent($" + params.length + ')) q';
    condicoes.push('p.busca @@ q');
    rank = 'ts_rank_cd(p.busca, q)';
  } else if (plano) {
    // bq: as unidades da pesquisa (u1...un) e a pesquisa em si (q: todas, ou pelo menos "nivel" delas).
    consulta = ', ' + buscaJuris.sqlUnidadesNoFrom(plano, params, nivel) + ' bq';
    condicoes.push('p.busca @@ bq.q');
    rank = 'ts_rank_cd(p.busca, bq.q)';
    achadas = buscaJuris.sqlAchadas(plano, 'p.busca', 'bq');
  }
  if (tribunal) { params.push(tribunal); condicoes.push('p.tribunal = $' + params.length); }
  if (especie === 'OJ*') condicoes.push("p.especie LIKE 'OJ-%'");
  else if (especie) { params.push(especie); condicoes.push('p.especie = $' + params.length); }
  if (comTese) condicoes.push("coalesce(p.tese, '') <> ''");
  if (soVigentes) condicoes.push("coalesce(p.situacao, '') !~* '^cancelad'");
  return { condicoes, consulta, rank, achadas, plano };
}

// Segunda tentativa nos precedentes. A tabela e pequena e o vetor e gravado, entao uma consulta so diz, por
// tribunal, quantos precedentes tem cada quantidade de unidades da pesquisa (do minimo da ultima tentativa ate
// todas). Com POUCOS_PRECEDENTES ou mais com todas as palavras, fica como esta. Com alguns, mas menos que isso,
// completa com os que tem uma palavra a menos. Com nenhum, desce um nivel por vez (uma palavra a menos) ate juntar
// POUCOS_PRECEDENTES ou chegar ao minimo. Os que tem todas (ou mais palavras) aparecem primeiro.
// Conferido em 27/12/2026: o BPC por extenso passou a trazer o STF Tema 27 e o STJ Tema 185; a isencao de IR com
// "aposentado", a Sumula 598 e o Tema 1037; "horas extras cartao de ponto", a Sumula 338 do TST.
// A decisao ignora o filtro de tribunal e de tipo: assim o numero da busca unica bate com a lista de cada tribunal.
// Devolve { nivel (null = todas), n, comTodas, porTribunal: { STJ: total no nivel escolhido } }.
const POUCOS_PRECEDENTES = 5;
async function decidirPrecedentes(query, plano) {
  const lista = buscaJuris.niveis(plano);
  const n = plano.unidades.length;
  const minimo = lista[lista.length - 1];
  const params = [];
  const c = condicoesPrecedentes(query, params, true, minimo);
  const linhas = await consultar(
    'SELECT p.tribunal, ' + c.achadas + ' AS m, count(*) AS n FROM precedente p' + c.consulta +
    ' WHERE ' + c.condicoes.join(' AND ') + ' GROUP BY 1, 2', params);
  const ate = (k) => linhas.filter((l) => parseInt(l.m, 10) >= k).reduce((s, l) => s + (parseInt(l.n, 10) || 0), 0);
  const comTodas = ate(n);
  let nivel = null;
  if (comTodas < POUCOS_PRECEDENTES) {
    for (const k of lista) {
      if (ate(k) > comTodas) nivel = k;
      // Se ja ha algum com todas as palavras, completa so com os de uma palavra a menos (mais que isso e ruido).
      if (ate(k) >= POUCOS_PRECEDENTES || comTodas > 0) break;
    }
  }
  const porTribunal = {};
  linhas.forEach((l) => {
    if (parseInt(l.m, 10) >= (nivel || n)) porTribunal[l.tribunal] = (porTribunal[l.tribunal] || 0) + (parseInt(l.n, 10) || 0);
  });
  return { nivel, n, comTodas, porTribunal };
}

async function buscar(query) {
  // Precedentes: relevancia (padrao), ou pela data (julgamento quando a fonte traz; senao, a ultima atualizacao).
  const ordem = ordemPedida(query) || 'relevancia';
  let pagina = parseInt(query.pagina, 10);
  if (!isFinite(pagina) || pagina < 1) pagina = 1;
  if (pagina > MAX_PAGINA) pagina = MAX_PAGINA;

  const termo = String(query.q || '').trim().slice(0, MAX_TERMO);
  const plano = planoDoTermo(termo, !!(termo && numeroPesquisado(termo)), query);
  let decisao = null;
  if (podeAmpliar(query, plano)) decisao = await decidirPrecedentes(query, plano);
  const nivel = decisao ? decisao.nivel : null;

  const params = [];
  const { condicoes, consulta, rank, achadas } = condicoesPrecedentes(query, params, false, nivel);
  params.push(String(POR_PAGINA));
  const limite = '$' + params.length;
  params.push(String((pagina - 1) * POR_PAGINA));
  const deslocamento = '$' + params.length;

  const sql =
    'SELECT p.id, p.tribunal, p.especie, p.numero, p.questao, p.tese, p.situacao, p.orgao_julgador, ' +
    'p.data_julgamento, p.atualizado_em, p.url_fonte, p.extras, count(*) OVER () AS total' +
    (nivel ? ', ' + achadas + ' AS achadas' : '') + ' ' +
    'FROM precedente p' + consulta +
    (condicoes.length ? ' WHERE ' + condicoes.join(' AND ') : '') +
    // Na segunda tentativa, os que tem todas as palavras primeiro, depois os que tem uma a menos, e assim por diante.
    ' ORDER BY ' + (nivel ? 'achadas DESC, ' : '') + (ordem === 'recentes' ? 'coalesce(p.data_julgamento, p.atualizado_em) DESC NULLS LAST, ' :
      ordem === 'antigos' ? 'coalesce(p.data_julgamento, p.atualizado_em) ASC NULLS LAST, ' :
      (rank ? rank + ' DESC, ' : '') + '(p.tese IS NOT NULL AND p.tese <> \'\') DESC, ') +
    'p.atualizado_em DESC NULLS LAST, p.id DESC' +
    ' LIMIT ' + limite + ' OFFSET ' + deslocamento;

  const linhas = await consultar(sql, params);
  const total = linhas.length ? parseInt(linhas[0].total, 10) : 0;
  const n = plano && !plano.websearch ? plano.unidades.length : 0;
  const resultados = linhas.map((l) => {
    const p = montarPrecedente(l);
    if (nivel) p.todas_as_palavras = parseInt(l.achadas, 10) >= n;
    return p;
  });
  const ampliada = nivel ? { exigidas: nivel, de: n, com_todas: decisao.comTodas } : null;
  return Object.assign({ total, pagina, por_pagina: POR_PAGINA, ordem, resultados }, plano ? infoDaBusca(plano, ampliada) : {});
}

// ---------- Acordaos (base=acordaos): STJ (ultimos 12 meses), TJAP (DJEN, desde mar/2025), TNU (desde 2017), TRT8 (desde 2014),
// TRF1 (2o grau, DJEN, desde mai/2026) e TR PA/AP (CJF, ate jul/2025). Numeros conferidos no banco em 02/01/2027. ----------
// TJAP: acordaos do 2o grau e das Turmas Recursais publicados no Diario de Justica Eletronico Nacional (CNJ).
// TNU: acordaos da Turma Nacional de Uniformizacao, da pesquisa de jurisprudencia da TNU (eproc do CJF).
// O banco guarda ementa e o link do inteiro teor (url_inteiro_teor); a data e a da publicacao no DJEN.
// TRT8: acordaos da pesquisa publica de jurisprudencia do PJe do TRT8 (Para e Amapa). A fonte traz ementa, processo,
// orgao, relator e a "data de assinatura" (gravada em data_publicacao; nao traz a da sessao), sem link do inteiro teor:
// o botao abre a consulta publica do processo no PJe do TRT8, onde o acordao fica.
// TRF1: no banco proprio (JURIS_LEITURA_URL_TRF1), todos os acordaos do 2o grau que o DJEN publica com a ementa (em
// 02/01/2027: 96.327, de 04/05/2026 a 24/12/2026); sem o banco proprio, o recorte antigo (so previdenciario, 6 meses).
// Ementa + link; a data e a da disponibilizacao no DJEN (coletor acordaos_trf1.py).
// TRPAAP: Turmas Recursais dos JEFs do Para e do Amapa, carga unica do arquivo aberto do CJF (jurisprudencia_jef1,
// baixado em 26/12/2026; acordaos_tr_cjf.py), de 2002 a jul/2025. Ementa, a "decisao" da Turma (em
// informacoes_complementares) e a data do julgamento; o botao abre o acordao na pesquisa do CJF pelo id do documento
// (o link de inteiro teor do arquivo e so a pagina geral do PJe e nao e usado).
const TRIBUNAIS_ACORDAO = ['STJ', 'TJAP', 'TNU', 'TRT8', 'TRF1', 'TRPAAP'];
const SIGLA_ACORDAO = { TRPAAP: 'TR PA/AP', TJAPS: 'TJAP', TRT8S: 'TRT8', TRF1S: 'TRF1' };
// Pagina do acordao na pesquisa do CJF: o id do documento e o mesmo do arquivo aberto (64 letras e numeros), conferido
// pela Claude do Chrome em 27/12/2026 em dois processos (Compartilhar > Copiar link abre direto o acordao).
const CJF_DOCUMENTO = 'https://jurisprudencia.cjf.jus.br/?documento=';
function linkAcordaoCjf(id) { return /^[0-9a-f]{64}$/.test(String(id || '')) ? CJF_DOCUMENTO + id : null; }
const ORGAOS_TRPAAP = ['1ª Turma Recursal PA/AP', '2ª Turma Recursal PA/AP', '1ª Turma Recursal PA', '1ª Turma Recursal AP'];
// Sentencas do 1o grau do Amapa (banco proprio, coletor sentencas_1grau.py, desde jan/2026): TJAPS = comarcas e juizados
// do TJAP; TRT8S = varas do trabalho do TRT8 no Amapa; TRF1S = varas federais e JEFs da SJAP. Mesma tabela acordao: orgao_julgador = vara, relator = juiz,
// ementa = texto da sentenca, resultado gravado pelo coletor. So aparecem com JURIS_LEITURA_URL_TJAPS / _TRT8S.
// Ficam fora da busca unica (todas as bases): sentenca nao e precedente; a base serve para ver como cada vara decide.
const SENTENCAS = ['TJAPS', 'TRT8S', 'TRF1S'];
function ehSentenca(tribunal) { return SENTENCAS.indexOf(tribunal) !== -1; }
function sentencasLigadas(tribunal) {
  return Boolean(process.env['JURIS_LEITURA_URL_' + tribunal] || (BANCO_DE_OUTRO[tribunal] && process.env['JURIS_LEITURA_URL_' + BANCO_DE_OUTRO[tribunal]]));
}
function tribunaisComSentencas() { return TRIBUNAIS_ACORDAO.concat(SENTENCAS.filter(sentencasLigadas)); }
const ORGAOS_TJAP = ['Câmara Única', 'Turma Recursal', 'Secção Única', 'Tribunal Pleno'];
const ORGAOS_TRF1 = ['1ª Turma', '2ª Turma', '3ª Turma', '4ª Turma', '5ª Turma', '6ª Turma', '7ª Turma', '8ª Turma',
  '9ª Turma', '10ª Turma', '11ª Turma', '12ª Turma', '13ª Turma', '1ª Seção', '2ª Seção', '3ª Seção', '4ª Seção', 'Corte Especial'];
const ORGAOS_TRT8 = ['1ª Turma', '2ª Turma', '3ª Turma', '4ª Turma', 'Seção Especializada I', 'Seção Especializada II', 'Pleno'];
// Bases em que a data guardada e a da publicacao/assinatura (a fonte nao traz a da sessao).
const DATA_PUBLICACAO = ['TJAP', 'TRT8', 'TRF1'];
function colunaDataDe(tribunal) { return DATA_PUBLICACAO.indexOf(tribunal) !== -1 || ehSentenca(tribunal) ? 'a.data_publicacao' : 'a.data_julgamento'; }
const CONSULTA_PROCESSO_TRT8 = 'https://pje.trt8.jus.br/consultaprocessual/detalhe-processo/';
const ORGAOS_ACORDAO = [
  'CORTE ESPECIAL', 'PRIMEIRA SEÇÃO', 'SEGUNDA SEÇÃO', 'TERCEIRA SEÇÃO',
  'PRIMEIRA TURMA', 'SEGUNDA TURMA', 'TERCEIRA TURMA', 'QUARTA TURMA', 'QUINTA TURMA', 'SEXTA TURMA',
];
// O que cada orgao julga, para o advogado escolher sem decorar a divisao do STJ.
const AREA_ORGAO = {
  'PRIMEIRA SEÇÃO': 'direito público', 'PRIMEIRA TURMA': 'direito público', 'SEGUNDA TURMA': 'direito público',
  'SEGUNDA SEÇÃO': 'direito privado', 'TERCEIRA TURMA': 'direito privado', 'QUARTA TURMA': 'direito privado',
  'TERCEIRA SEÇÃO': 'direito penal', 'QUINTA TURMA': 'direito penal', 'SEXTA TURMA': 'direito penal',
  'CORTE ESPECIAL': 'divergências entre as Seções',
};
const BUSCA_ACORDAO = 'public.acordao_busca(a.ementa, a.tese_juridica, a.informacoes_complementares)';
// Resultado do julgamento: coluna gerada pelo proprio banco (jurisprudencia/sql/007 no repositorio do Lambda), lida
// por regra de texto no fim da ementa (STJ, TJAP) ou na "Decisao" (TNU). E estimativa: a tela avisa para conferir no
// inteiro teor. NULL no banco = nao identificado (ementa cortada, sobrestamento, anulacao, dois resultados).
const RESULTADOS = {
  provido: 'Provido', parcialmente_provido: 'Parcialmente provido', nao_provido: 'Não provido',
  nao_conhecido: 'Não conhecido',
  // Sentencas do 1o grau (lidas pelo coletor no dispositivo; tambem estimativa)
  procedente: 'Procedente', parcialmente_procedente: 'Parcialmente procedente', improcedente: 'Improcedente',
  extinto: 'Extinto sem mérito ou por outro motivo', homologado: 'Homologação (acordo, desistência)',
  nao_identificado: 'Não identificado',
};
function resultadoPedido(v) { return Object.prototype.hasOwnProperty.call(RESULTADOS, String(v || '')) ? String(v) : null; }

function nomeOrgao(o) {
  return String(o || '').toLowerCase().replace(/(^|\s)(\S)/g, (m, e, l) => e + l.toUpperCase())
    .replace(/\bSeção\b/i, 'Seção');
}

// Pagina do STJ com os acordaos do processo (pesquisa oficial pelo numero de registro; conferido em 06/12/2026).
// STJ: com o numero de registro (12 digitos) e a data de publicacao no DJe, o proprio SCON abre a integra do acordao
// (GetInteiroTeorDoAcordao, o link "Inteiro teor" da pesquisa do STJ; conferido em 02/01/2027). Sem a data, fica a
// pesquisa pelo registro. Algumas classes (ex.: proposta de revisao) o STJ nao publica como acordao: por isso o cartao
// tambem leva o link da pesquisa.
function linkPesquisaStj(registro) {
  const r = String(registro || '').replace(/\D/g, '');
  return r ? 'https://scon.stj.jus.br/SCON/pesquisar.jsp?b=ACOR&livre=' + r + '&O=JT' : null;
}
function linkAcordaoStj(registro, dataPublicacao) {
  const r = String(registro || '').replace(/\D/g, '');
  const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dataPublicacao || ''));
  if (/^\d{12}$/.test(r) && d) return 'https://scon.stj.jus.br/SCON/GetInteiroTeorDoAcordao?num_registro=' + r + '&dt_publicacao=' + d[3] + '/' + d[2] + '/' + d[1];
  return linkPesquisaStj(r);
}

// "6000001-00.2026.8.03.0001" (com ou sem pontuacao): numero unico do CNJ, como o TJAP grava.
function processoCnj(termo) {
  const d = String(termo || '').replace(/\D/g, '');
  if (!/^\s*[\d.\-\s]+\s*$/.test(String(termo || '')) || d.length !== 20) return null;
  return d.slice(0, 7) + '-' + d.slice(7, 9) + '.' + d.slice(9, 13) + '.' + d.slice(13, 14) + '.' + d.slice(14, 16) + '.' + d.slice(16);
}

// "PUIL - Pedido de Uniformização de Interpretação de Lei (Turma)" -> "PUIL": a TNU grava a sigla e o nome da classe.
function classeCurta(classe) {
  const m = /^\s*([A-Za-zÀ-ú]{2,10}(?:\s+[A-Za-zÀ-ú]{2,10}){0,2})\s+-\s+\S/.exec(String(classe || ''));
  return m ? m[1] : String(classe || '');
}

// Consulta publica do processo no PJe do TRT8 (2o grau, onde fica o acordao). So numero CNJ da Justica do Trabalho da 8a Regiao.
function linkProcessoTrt8(numero) {
  const n = processoCnj(numero);
  return n && /\.5\.08\.\d{4}$/.test(n) ? CONSULTA_PROCESSO_TRT8 + n + '/2' : null;
}

// Ementa do TRT8: tira o rotulo "Ementa:" do comeco e o "I." solto no fim (inicio do relatorio que a fonte corta).
function ementaTrt8(t) {
  return String(t || '').replace(/^\s*ementa\s*:\s*/i, '').replace(/\s*\n\s*I\.\s*$/, '').trim();
}

function montarAcordao(a) {
  const tjap = a.tribunal === 'TJAP';
  const tnu = a.tribunal === 'TNU';
  const trt8 = a.tribunal === 'TRT8';
  const trf1 = a.tribunal === 'TRF1';
  const sentenca = ehSentenca(a.tribunal);
  const trpaap = a.tribunal === 'TRPAAP';
  const teor = tjap || tnu || trf1 || sentenca;
  const stj = a.tribunal === 'STJ';
  const stjTeor = stj && /GetInteiroTeorDoAcordao/.test(linkAcordaoStj(a.numero_registro, a.data_publicacao) || '');
  const ementa = textoPuro(a.ementa);
  return {
    id: a.tribunal + ':' + a.id_fonte,
    tribunal: a.tribunal,
    sigla: SIGLA_ACORDAO[a.tribunal] || a.tribunal,
    classe: tnu ? classeCurta(a.classe) : (a.classe || ''),
    numero: a.numero_processo || '',
    registro: a.numero_registro || '',
    orgao_julgador: a.orgao_julgador ? (teor || trt8 || trpaap ? a.orgao_julgador : nomeOrgao(a.orgao_julgador)) : null,
    relator: a.relator ? (trpaap ? nomeLegivel(a.relator) : a.relator) : null,
    data_julgamento: a.data_julgamento || null,
    data_publicacao: a.data_publicacao || null,
    ementa: trt8 ? ementaTrt8(ementa) : ementa,
    tese: semConteudo(textoPuro(a.tese_juridica)),
    tema: a.tema || null,
    informacoes_complementares: textoPuro(a.informacoes_complementares),
    link: trpaap ? linkAcordaoCjf(a.id_fonte) : teor ? linkSeguro(a.url_inteiro_teor) : trt8 ? linkProcessoTrt8(a.numero_processo) : linkAcordaoStj(a.numero_registro, a.data_publicacao),
    link_nome: trpaap ? 'Abrir inteiro teor no CJF' : sentenca ? 'Abrir a sentença' : teor ? 'Abrir inteiro teor' : trt8 ? 'Abrir o processo no PJe do TRT8' : stjTeor ? 'Abrir inteiro teor no STJ' : 'Abrir no STJ',
    link_pesquisa: stj && stjTeor ? linkPesquisaStj(a.numero_registro) : null,
    fonte_data: tjap || trf1 || sentenca ? 'DJEN' : null,
    sentenca,
    // Na pesquisa do TRT8 a data e a da assinatura do acordao (a tela deles chama assim).
    data_assinatura: trt8,
    resultado: resultadoPedido(a.resultado) || 'nao_identificado',
    resultado_nome: RESULTADOS[resultadoPedido(a.resultado) || 'nao_identificado'],
  };
}

// "REsp 2.252.171", "2252171", "202302959651": pesquisa pelo numero do processo ou do registro.
function processoPesquisado(termo) {
  const m = /^\s*(?:[A-Za-zÀ-ú]{1,6}(?:\s+(?:no|na|nos|nas|em)?\s*[A-Za-zÀ-ú]{1,6})*)?\s*([\d][\d.\/-]{0,20})\s*$/.exec(termo);
  if (!m) return null;
  const n = m[1].replace(/\D/g, '');
  return n.length >= 1 && n.length <= 15 ? n : null;
}

// Condicoes da pesquisa nos acordaos de um tribunal (a lista e a contagem da busca unica usam exatamente as mesmas).
// Na busca unica (semOrgaoRelator), orgao e relator nao valem: cada tribunal tem os seus.
// nivel: na segunda tentativa, quantas unidades da pesquisa o acordao precisa ter (null = todas).
function condicoesAcordaos(query, tribunal, params, semOrgaoRelator, nivel) {
  const termo = String(query.q || '').trim().slice(0, MAX_TERMO);
  // A TNU e um orgao so: nao tem filtro de orgao julgador.
  const listaOrgaos = tribunal === 'TJAP' ? ORGAOS_TJAP : tribunal === 'TRT8' ? ORGAOS_TRT8 : tribunal === 'TRF1' ? ORGAOS_TRF1 :
    tribunal === 'TRPAAP' ? ORGAOS_TRPAAP : tribunal === 'TNU' ? [] : ORGAOS_ACORDAO;
  // Nas sentencas a vara vem da lista que o proprio banco devolve (opcoes); aqui so se limita o tamanho.
  const orgaoLivre = ehSentenca(tribunal) && /^[^\u0000-\u001f]{3,120}$/.test(String(query.orgao || '')) ? String(query.orgao) : null;
  const orgao = semOrgaoRelator ? null : orgaoLivre || (listaOrgaos.indexOf(String(query.orgao || '')) !== -1 ? String(query.orgao) : null);
  const tema = tribunal === 'STJ' ? /^\s*tema\s*(?:n[ºo°.]*)?\s*(\d{1,6})\s*$/i.exec(termo) : null;
  const cnj = tribunal !== 'STJ' ? processoCnj(termo) : null;
  const numero = termo && !tema && tribunal === 'STJ' ? processoPesquisado(termo) : null;

  params.push(tribunal);
  const condicoes = ['a.tribunal = $' + params.length];
  let indiceTermo = 0;
  let tsquery = '';
  let plano = null;
  if (cnj) {
    params.push(cnj);
    condicoes.push('a.numero_processo = $' + params.length);
  } else if (tema) {
    params.push(String(parseInt(tema[1], 10)));
    condicoes.push('a.tema = $' + params.length);
  } else if (numero) {
    params.push(numero);
    condicoes.push('(a.numero_processo = $' + params.length + ' OR a.numero_registro = $' + params.length + ')');
  } else if (termo) {
    plano = planoDoTermo(termo, false, query);
    tsquery = buscaJuris.sqlTsquery(termo, params, nivel, plano);
    indiceTermo = params.length;
    condicoes.push(BUSCA_ACORDAO + ' @@ ' + tsquery);
  }
  if (orgao) { params.push(orgao); condicoes.push('a.orgao_julgador = $' + params.length); }
  // Data de cada base: STJ e TNU, a do julgamento; TJAP, a da publicacao no DJEN; TRT8, a da assinatura (as duas
  // fontes nao trazem a da sessao).
  const colunaData = colunaDataDe(tribunal);
  const { de, ate } = periodo(query);
  if (de) { params.push(de); condicoes.push(colunaData + ' >= $' + params.length + '::date'); }
  if (ate) { params.push(ate); condicoes.push(colunaData + ' <= $' + params.length + '::date'); }
  const relator = semOrgaoRelator ? null : relatorPedido(query.relator);
  if (relator) {
    const nomes = [relator].concat(Object.keys(APELIDOS_RELATOR).filter((k) => APELIDOS_RELATOR[k] === relator));
    const ou = [];
    nomes.forEach((n) => {
      params.push(n);
      const k = '$' + params.length;
      // nome exato, relator sorteado "NOME (para o acordao: ...)" ou relator para o acordao "(... : NOME)"
      ou.push('r.chave = ' + k, "r.chave LIKE " + k + " || ' (%'", "r.chave LIKE '%: ' || " + k + " || ')'");
    });
    condicoes.push('EXISTS (SELECT 1 FROM (SELECT upper(public.f_unaccent(a.relator)) AS chave) r WHERE ' + ou.join(' OR ') + ')');
  }
  // Resultado do julgamento (indice em tribunal + resultado). Na busca unica nao vale, como orgao e relator.
  const resultado = semOrgaoRelator ? null : resultadoPedido(query.resultado);
  if (resultado === 'nao_identificado') condicoes.push('a.resultado IS NULL');
  else if (resultado) { params.push(resultado); condicoes.push('a.resultado = $' + params.length); }
  return { condicoes, indiceTermo, tsquery, plano, colunaData, de, ate, relator, resultado };
}

// Segunda tentativa nos acordaos: so quando a pesquisa nao acha nada com todas as palavras. Conta, em cada nivel
// (todas, uma palavra a menos, duas...), quantos acordaos ha, com as mesmas condicoes da busca unica (sem orgao,
// relator e resultado), para o numero da contagem bater com a lista. Uma ida ao banco. count(*) e nao EXISTS de
// proposito: com EXISTS o Postgres preferiu ler a tabela em ordem esperando achar logo um, e numa base sem nenhum
// (TRT8) estourou o tempo; a contagem usa o indice de busca (milissegundos, conferido em 27/12/2026).
// Devolve { nivel, total } (o nivel mais alto com algum acordao) ou null.
async function decidirAcordaos(query, tribunal, plano) {
  const lista = buscaJuris.niveis(plano);
  if (!lista.length) return null;
  const params = [];
  const n = plano.unidades.length;
  const partes = [n].concat(lista).map((k) => {
    const c = condicoesAcordaos(query, tribunal, params, true, k === n ? null : k);
    return 'SELECT ' + k + ' AS nivel, count(*) AS n FROM acordao a WHERE ' + c.condicoes.join(' AND ');
  });
  const linhas = await consultar(partes.join(' UNION ALL '), params, urlDoTribunal(tribunal));
  const com = linhas.map((l) => ({ nivel: parseInt(l.nivel, 10), n: parseInt(l.n, 10) || 0 })).filter((l) => l.n > 0)
    .sort((x, y) => y.nivel - x.nivel);
  // Com todas as palavras ha acordaos (so nao com os filtros de orgao, relator ou resultado): nao amplia.
  if (!com.length || com[0].nivel === n) return null;
  return { nivel: com[0].nivel, total: com[0].n };
}

const COLUNAS_ACORDAO =
  'a.tribunal, a.id_fonte, a.classe, a.numero_processo, a.numero_registro, a.orgao_julgador, a.relator, ' +
  'a.data_julgamento, a.data_publicacao, a.ementa, a.tese_juridica, a.tema, a.informacoes_complementares, a.url_inteiro_teor, a.resultado';

async function buscarAcordaos(query) {
  const tribunal = tribunaisComSentencas().indexOf(String(query.tribunal || '')) !== -1 ? String(query.tribunal) : 'STJ';
  const r = await listarAcordaos(query, tribunal, null);
  if (r.total || !podeAmpliar(query, r.plano)) return r.resposta;
  // A busca unica nao usa orgao, relator e resultado; a lista usa. Se com eles nao achou nada, nao amplia: o numero
  // da busca unica ja disse que ha acordaos com todas as palavras (so nao com esses filtros).
  const decisao = await decidirAcordaos(query, tribunal, r.plano);
  if (!decisao) return r.resposta;
  const r2 = await listarAcordaos(query, tribunal, decisao.nivel);
  return Object.assign(r2.resposta, { ampliada: { exigidas: decisao.nivel, de: r.plano.unidades.length, com_todas: 0 } });
}

async function listarAcordaos(query, tribunal, nivel) {
  let pagina = parseInt(query.pagina, 10);
  if (!isFinite(pagina) || pagina < 1) pagina = 1;
  if (pagina > MAX_PAGINA) pagina = MAX_PAGINA;
  const params = [];
  const { condicoes, indiceTermo, tsquery, plano, colunaData, de, ate, relator, resultado } = condicoesAcordaos(query, tribunal, params, false, nivel);
  const termoTexto = indiceTermo > 0;
  let ordem = ordemPedida(query) || 'recentes';
  if (ordem === 'relevancia' && !termoTexto) ordem = 'recentes'; // sem palavras nao ha o que pesar
  params.push(String(POR_PAGINA));
  const limite = '$' + params.length;
  params.push(String((pagina - 1) * POR_PAGINA));
  const deslocamento = '$' + params.length;

  // A contagem e a ordenacao correm so sobre a chave e a data (linhas estreitas: nao derrama em disco quando a
  // pesquisa acha dezenas de milhares); a ementa so e lida para as linhas da pagina.
  const colunas = COLUNAS_ACORDAO;
  const sentido = ordem === 'antigos' ? ' ASC NULLS LAST' : ' DESC NULLS LAST';
  const desempate = ordem === 'antigos' ? ' ASC' : ' DESC';
  const filtrados = 'SELECT a.tribunal, a.id_fonte, ' + colunaData + ' AS d, count(*) OVER () AS total FROM acordao a WHERE ' +
    condicoes.join(' AND ') + ' ORDER BY d' + sentido + ', a.id_fonte' + desempate;
  let sql;
  if (ordem === 'relevancia') {
    // Os LIMITE_RELEVANCIA mais recentes que batem (o total continua sendo o de todos), pesados pela relevancia.
    sql =
      'WITH m AS (' + filtrados + ' LIMIT ' + LIMITE_RELEVANCIA + ') SELECT ' + colunas + ', m.total FROM m ' +
      'JOIN acordao a ON a.tribunal = m.tribunal AND a.id_fonte = m.id_fonte' +
      ' ORDER BY ts_rank_cd(' + BUSCA_ACORDAO + ', ' + tsquery + ') DESC, ' +
      'm.d DESC NULLS LAST, m.id_fonte DESC LIMIT ' + limite + ' OFFSET ' + deslocamento;
  } else {
    sql =
      'WITH m AS (' + filtrados + ' LIMIT ' + limite + ' OFFSET ' + deslocamento + ') SELECT ' + colunas + ', m.total FROM m ' +
      'JOIN acordao a ON a.tribunal = m.tribunal AND a.id_fonte = m.id_fonte ORDER BY m.d' + sentido + ', m.id_fonte' + desempate;
  }

  const linhas = await consultar(sql, params, urlDoTribunal(tribunal));
  const total = linhas.length ? parseInt(linhas[0].total, 10) : 0;
  const resposta = Object.assign({
    base: 'acordaos', tribunal, total, pagina, por_pagina: POR_PAGINA, ordem, de, ate, relator, resultado,
    relevancia_parcial: ordem === 'relevancia' && total > LIMITE_RELEVANCIA, limite_relevancia: LIMITE_RELEVANCIA,
    resultados: linhas.map(montarAcordao),
  }, plano && !plano.websearch ? infoDaBusca(plano, null) : {});
  return { total, plano: plano && !plano.websearch ? plano : null, resposta };
}

// ---------- Busca unica (acao=contagem): quantos resultados a pesquisa acha em cada base ----------
// Uma ida a cada banco (UNION ALL), com as mesmas condicoes que cada base usa ao listar, para o numero da contagem
// bater com o que o advogado ve ao clicar. Medido em 09/12/2026: "dano moral" 6 ms; "recurso" (93 mil acordaos) ~85 ms.
// Sem palavras nao ha contagem (seria contar o banco inteiro a cada abertura da tela).
async function contarTodas(query) {
  const termo = String(query.q || '').trim().slice(0, MAX_TERMO);
  const { de, ate } = periodo(query);
  const vazio = {
    base: 'todas', q: termo, de, ate, total: 0,
    precedentes: { total: 0, tribunais: [] },
    acordaos: TRIBUNAIS_ACORDAO.map((t) => ({ tribunal: t, total: 0 })),
  };
  if (!termo) return vazio;
  // Segunda tentativa nos precedentes: a propria decisao ja traz a contagem por tribunal (ver decidirPrecedentes).
  const planoPrec = planoDoTermo(termo, !!numeroPesquisado(termo), query);
  const decisaoPrec = podeAmpliar(query, planoPrec) ? decidirPrecedentes(query, planoPrec) : null;
  const planoAc = planoDoTermo(termo, false, query);
  // Uma consulta (UNION ALL) por banco: o principal leva os precedentes e os tribunais que moram nele; cada banco
  // proprio de tribunal (JURIS_LEITURA_URL_<TRIBUNAL>) leva os seus. Os bancos respondem em paralelo.
  const grupos = gruposPorBanco(TRIBUNAIS_ACORDAO);
  const principal = process.env.JURIS_LEITURA_URL;
  if (!grupos.some((g) => g.url === principal)) grupos.unshift({ url: principal, tribunais: [] });
  const consultas = grupos.map((g) => {
    const params = [];
    const partes = [];
    if (g.url === principal && !decisaoPrec) {
      const p = condicoesPrecedentes(query, params, true);
      partes.push("SELECT 'precedente' AS base, p.tribunal, count(*) AS n FROM precedente p" + p.consulta +
        (p.condicoes.length ? ' WHERE ' + p.condicoes.join(' AND ') : '') + ' GROUP BY p.tribunal');
    }
    // Tribunais em que a pesquisa e por palavras: uma consulta so, agrupada, para o banco usar o indice de busca.
    // (Separada por tribunal, o banco escolheu ler a TNU inteira recalculando o texto: "recurso" levou 1,8 s.)
    // Tribunais em que o termo e um numero (tema do STJ, processo): a mesma condicao da lista daquele tribunal.
    const porPalavras = g.tribunais.filter((t) => condicoesAcordaos(query, t, [], true).indiceTermo > 0);
    g.tribunais.filter((t) => porPalavras.indexOf(t) === -1).forEach((t) => {
      const c = condicoesAcordaos(query, t, params, true);
      partes.push("SELECT 'acordao' AS base, a.tribunal, count(*) AS n FROM acordao a WHERE " + c.condicoes.join(' AND ') + ' GROUP BY a.tribunal');
    });
    if (porPalavras.length) {
      params.push('{' + porPalavras.join(',') + '}');
      const cond = ['a.tribunal = ANY($' + params.length + '::text[])'];
      cond.push(BUSCA_ACORDAO + ' @@ ' + buscaJuris.sqlTsquery(termo, params, null, planoAc));
      // Mesma data de cada base que a lista usa: TJAP pela publicacao no DJEN, TRT8 pela assinatura; STJ e TNU pelo julgamento.
      const data = "(CASE WHEN a.tribunal IN ('" + DATA_PUBLICACAO.join("', '") + "') THEN a.data_publicacao ELSE a.data_julgamento END)";
      if (de) { params.push(de); cond.push(data + ' >= $' + params.length + '::date'); }
      if (ate) { params.push(ate); cond.push(data + ' <= $' + params.length + '::date'); }
      partes.push("SELECT 'acordao' AS base, a.tribunal, count(*) AS n FROM acordao a WHERE " + cond.join(' AND ') + ' GROUP BY a.tribunal');
    }
    return partes.length ? consultar(partes.join(' UNION ALL '), params, g.url) : Promise.resolve([]);
  });
  const [decPrec, ...partes] = await Promise.all([decisaoPrec].concat(consultas));
  const linhas = [].concat(...partes);
  const porTribunal = decPrec ? Object.assign({}, decPrec.porTribunal) : {};
  const acordaos = {};
  linhas.forEach((l) => {
    const n = parseInt(l.n, 10) || 0;
    if (l.base === 'precedente') porTribunal[l.tribunal] = (porTribunal[l.tribunal] || 0) + n;
    else if (l.base === 'acordao') acordaos[l.tribunal] = (acordaos[l.tribunal] || 0) + n;
  });
  // Segunda tentativa nos acordaos: cada tribunal que nao achou nada com todas as palavras procura o seu nivel
  // (igual a lista daquele tribunal faz), em paralelo.
  const ampliadas = {};
  if (!planoAc.websearch && query.exata !== '1' && buscaJuris.niveis(planoAc).length) {
    const zerados = TRIBUNAIS_ACORDAO.filter((t) => !acordaos[t] && condicoesAcordaos(query, t, [], true).indiceTermo > 0);
    await Promise.all(zerados.map(async (t) => {
      const d = await decidirAcordaos(query, t, planoAc);
      if (d) { acordaos[t] = d.total; ampliadas[t] = { exigidas: d.nivel, de: planoAc.unidades.length, com_todas: 0 }; }
    }));
  }
  // Tribunais na ordem do painel (STF, STJ, TST...), so os que acharam algo.
  const tribunais = Object.keys(TRIBUNAIS).filter((c) => porTribunal[c]).map((c) => ({ codigo: c, nome: TRIBUNAIS[c], total: porTribunal[c] }));
  const totalPrecedentes = tribunais.reduce((s, x) => s + x.total, 0);
  const listaAcordaos = TRIBUNAIS_ACORDAO.map((t) => (ampliadas[t]
    ? { tribunal: t, total: acordaos[t] || 0, ampliada: ampliadas[t] } : { tribunal: t, total: acordaos[t] || 0 }));
  const precedentes = { total: totalPrecedentes, tribunais };
  if (decPrec && decPrec.nivel) precedentes.ampliada = { exigidas: decPrec.nivel, de: decPrec.n, com_todas: decPrec.comTodas };
  return Object.assign({
    base: 'todas', q: termo, de, ate,
    total: totalPrecedentes + listaAcordaos.reduce((s, x) => s + x.total, 0),
    precedentes,
    acordaos: listaAcordaos,
  }, planoAc.websearch ? {} : infoDaBusca(planoAc, null));
}

async function opcoesAcordaos() {
  const linhas = await consultar(
    "SELECT orgao_julgador, count(*) AS n, min(data_julgamento) AS de, max(data_julgamento) AS ate, " +
    "(SELECT max(fim) FROM coleta_execucao WHERE erro IS NULL AND fonte = 'stj_acordaos') AS ultima_coleta " +
    "FROM acordao WHERE tribunal = 'STJ' GROUP BY orgao_julgador", [], urlDoTribunal('STJ')
  );
  let total = 0;
  let de = null;
  let ate = null;
  const porOrgao = {};
  linhas.forEach((l) => {
    const n = parseInt(l.n, 10) || 0;
    total += n;
    porOrgao[l.orgao_julgador] = n;
    if (l.de && (!de || l.de < de)) de = l.de;
    if (l.ate && (!ate || l.ate > ate)) ate = l.ate;
  });
  return {
    total, de, ate,
    ultima_coleta: linhas.length ? linhas[0].ultima_coleta : null,
    orgaos: ORGAOS_ACORDAO.filter((o) => porOrgao[o]).map((o) => ({ codigo: o, nome: nomeOrgao(o), area: AREA_ORGAO[o], total: porOrgao[o] })),
  };
}

async function opcoesAcordaosTjap() {
  const linhas = await consultar(
    "SELECT coalesce(orgao_julgador, '') AS orgao_julgador, count(*) AS n, min(data_publicacao) AS de, max(data_publicacao) AS ate, " +
    "(SELECT max(fim) FROM coleta_execucao WHERE erro IS NULL AND fonte = 'tjap_djen_acordaos') AS ultima_coleta " +
    "FROM acordao WHERE tribunal = 'TJAP' GROUP BY 1", [], urlDoTribunal('TJAP')
  );
  let total = 0;
  let de = null;
  let ate = null;
  const porOrgao = {};
  linhas.forEach((l) => {
    const n = parseInt(l.n, 10) || 0;
    total += n;
    porOrgao[l.orgao_julgador] = n;
    if (l.de && (!de || l.de < de)) de = l.de;
    if (l.ate && (!ate || l.ate > ate)) ate = l.ate;
  });
  return {
    total, de, ate,
    ultima_coleta: linhas.length ? linhas[0].ultima_coleta : null,
    orgaos: ORGAOS_TJAP.filter((o) => porOrgao[o]).map((o) => ({ codigo: o, nome: o, total: porOrgao[o] })),
  };
}

// Relatores de cada base de acordaos, para o filtro. Chave = nome em maiusculas sem acento (o que a tela manda);
// nome = como o tribunal escreve (o mais frequente); total = acordaos que o filtro acha (na TNU, conta tambem o
// relator para o acordao). sem_relator = acordaos sem relator na fonte (no TJAP, o DJEN nem sempre informa).
function nomeLegivel(n) {
  const t = String(n || '').trim();
  if (t !== t.toUpperCase()) return t;
  const minusculas = ['de', 'da', 'do', 'dos', 'das', 'e'];
  return t.toLowerCase().replace(/(^|[\s(])([^\s(]+)/g, (m, e, p) => e + (minusculas.indexOf(p) !== -1 ? p : p.charAt(0).toUpperCase() + p.slice(1)))
    .replace(/\((Desembargador[a]?) Convocad([oa]) D([oa]) (\w+)\)/i, (m, a, b, c, d) => '(' + a + ' convocad' + b + ' d' + c + ' ' + d.toUpperCase() + ')');
}
function agruparRelatores(linhas) {
  const porTribunal = {};
  const semRelator = {};
  const desde = {};
  linhas.forEach((l) => {
    const n = parseInt(l.n, 10) || 0;
    if (!l.relator) { semRelator[l.tribunal] = (semRelator[l.tribunal] || 0) + n; return; }
    if (l.desde && (!desde[l.tribunal] || l.desde < desde[l.tribunal])) desde[l.tribunal] = l.desde;
    const grupo = porTribunal[l.tribunal] || (porTribunal[l.tribunal] = {});
    relatoresDoTexto(l.relator).forEach((nome) => {
      const chave = chaveRelatorUnica(nome);
      if (!relatorPedido(chave)) return;
      const r = grupo[chave] || (grupo[chave] = { codigo: chave, total: 0, grafias: {} });
      r.total += n;
      r.grafias[nome] = (r.grafias[nome] || 0) + n;
    });
  });
  const relatores = {};
  Object.keys(porTribunal).forEach((t) => {
    relatores[t] = Object.keys(porTribunal[t]).map((c) => {
      const r = porTribunal[t][c];
      const nome = Object.keys(r.grafias).sort((a, b) => r.grafias[b] - r.grafias[a])[0];
      return { codigo: c, nome: nomeLegivel(nome), total: r.total };
    }).sort((a, b) => a.codigo.localeCompare(b.codigo));
  });
  return { relatores, sem_relator: semRelator, relator_desde: desde };
}
async function opcoesRelatores() {
  const linhas = await consultarPorBanco(tribunaisComSentencas(), (lista) => consultar(
    'SELECT tribunal, relator, count(*) AS n, min(coalesce(data_julgamento, data_publicacao)) AS desde ' +
    'FROM acordao WHERE tribunal = ANY($1::text[]) GROUP BY tribunal, relator',
    ['{' + lista.tribunais.join(',') + '}'], lista.url
  ));
  return agruparRelatores(linhas);
}

// Quantos acordaos de cada resultado em cada base, para o filtro (le so o indice de tribunal + resultado).
async function opcoesResultados() {
  const linhas = await consultarPorBanco(tribunaisComSentencas(), (lista) => consultar(
    "SELECT tribunal, coalesce(resultado, 'nao_identificado') AS resultado, count(*) AS n " +
    'FROM acordao WHERE tribunal = ANY($1::text[]) GROUP BY 1, 2',
    ['{' + lista.tribunais.join(',') + '}'], lista.url
  ));
  const porTribunal = {};
  linhas.forEach((l) => {
    if (!resultadoPedido(l.resultado)) return;
    (porTribunal[l.tribunal] || (porTribunal[l.tribunal] = {}))[l.resultado] = parseInt(l.n, 10) || 0;
  });
  const lista = {};
  Object.keys(porTribunal).forEach((t) => {
    lista[t] = Object.keys(RESULTADOS).filter((c) => porTribunal[t][c]).map((c) => ({ codigo: c, nome: RESULTADOS[c], total: porTribunal[t][c] }));
  });
  return lista;
}

async function opcoesAcordaosTrt8() {
  const linhas = await consultar(
    "SELECT coalesce(orgao_julgador, '') AS orgao_julgador, count(*) AS n, min(data_publicacao) AS de, max(data_publicacao) AS ate, " +
    "(SELECT max(fim) FROM coleta_execucao WHERE erro IS NULL AND fonte = 'trt8_acordaos') AS ultima_coleta " +
    "FROM acordao WHERE tribunal = 'TRT8' GROUP BY 1", [], urlDoTribunal('TRT8')
  );
  let total = 0;
  let de = null;
  let ate = null;
  const porOrgao = {};
  linhas.forEach((l) => {
    const n = parseInt(l.n, 10) || 0;
    total += n;
    porOrgao[l.orgao_julgador] = n;
    if (l.de && (!de || l.de < de)) de = l.de;
    if (l.ate && (!ate || l.ate > ate)) ate = l.ate;
  });
  return {
    total, de, ate,
    ultima_coleta: linhas.length ? linhas[0].ultima_coleta : null,
    orgaos: ORGAOS_TRT8.filter((o) => porOrgao[o]).map((o) => ({ codigo: o, nome: o, total: porOrgao[o] })),
    // No banco proprio (JURIS_LEITURA_URL_TRT8) o TRT8 e o acervo inteiro da pesquisa (desde 2014); no principal, desde jan/2025.
    completo: Boolean(process.env.JURIS_LEITURA_URL_TRT8),
  };
}

async function opcoesAcordaosTrf1() {
  const linhas = await consultar(
    "SELECT coalesce(orgao_julgador, '') AS orgao_julgador, count(*) AS n, min(data_publicacao) AS de, max(data_publicacao) AS ate, " +
    "(SELECT max(fim) FROM coleta_execucao WHERE erro IS NULL AND fonte IN ('trf1_djen_acordaos_prev', 'trf1_djen_acordaos')) AS ultima_coleta " +
    "FROM acordao WHERE tribunal = 'TRF1' GROUP BY 1", [], urlDoTribunal('TRF1')
  );
  let total = 0;
  let de = null;
  let ate = null;
  const porOrgao = {};
  linhas.forEach((l) => {
    const n = parseInt(l.n, 10) || 0;
    total += n;
    porOrgao[l.orgao_julgador] = n;
    if (l.de && (!de || l.de < de)) de = l.de;
    if (l.ate && (!ate || l.ate > ate)) ate = l.ate;
  });
  return {
    total, de, ate,
    ultima_coleta: linhas.length ? linhas[0].ultima_coleta : null,
    orgaos: ORGAOS_TRF1.filter((o) => porOrgao[o]).map((o) => ({ codigo: o, nome: o, total: porOrgao[o] })),
    // No banco proprio (JURIS_LEITURA_URL_TRF1) o TRF1 e o 2o grau inteiro; no principal, so o previdenciario de 6 meses.
    completo: Boolean(process.env.JURIS_LEITURA_URL_TRF1),
  };
}

// Sentencas: total, periodo, ultima coleta e as varas com quantas sentencas cada uma tem (lista do proprio banco).
async function opcoesSentencas(tribunal) {
  if (!sentencasLigadas(tribunal)) return null;
  const linhas = await consultar(
    "SELECT coalesce(orgao_julgador, '') AS orgao_julgador, count(*) AS n, min(data_publicacao) AS de, max(data_publicacao) AS ate, " +
    "(SELECT max(fim) FROM coleta_execucao WHERE erro IS NULL AND fonte = 'sentencas_1grau_djen') AS ultima_coleta " +
    'FROM acordao WHERE tribunal = $1 GROUP BY 1', [tribunal], urlDoTribunal(tribunal)
  );
  let total = 0;
  let de = null;
  let ate = null;
  const orgaos = [];
  linhas.forEach((l) => {
    const n = parseInt(l.n, 10) || 0;
    total += n;
    if (l.orgao_julgador) orgaos.push({ codigo: l.orgao_julgador, nome: l.orgao_julgador, total: n });
    if (l.de && (!de || l.de < de)) de = l.de;
    if (l.ate && (!ate || l.ate > ate)) ate = l.ate;
  });
  orgaos.sort((x, y) => x.nome.localeCompare(y.nome, 'pt-BR', { numeric: true }));
  return { total, de, ate, ultima_coleta: linhas.length ? linhas[0].ultima_coleta : null, orgaos, sentencas: true };
}

async function opcoesAcordaosTrpaap() {
  const linhas = await consultar(
    "SELECT coalesce(orgao_julgador, '') AS orgao_julgador, count(*) AS n, min(data_julgamento) AS de, max(data_julgamento) AS ate, " +
    "(SELECT max(fim) FROM coleta_execucao WHERE erro IS NULL AND fonte = 'cjf_jef1_tr_pa_ap') AS ultima_coleta " +
    "FROM acordao WHERE tribunal = 'TRPAAP' GROUP BY 1", [], urlDoTribunal('TRPAAP')
  );
  let total = 0;
  let de = null;
  let ate = null;
  const porOrgao = {};
  linhas.forEach((l) => {
    const n = parseInt(l.n, 10) || 0;
    total += n;
    porOrgao[l.orgao_julgador] = n;
    if (l.de && (!de || l.de < de)) de = l.de;
    if (l.ate && (!ate || l.ate > ate)) ate = l.ate;
  });
  return {
    total, de, ate,
    ultima_coleta: linhas.length ? linhas[0].ultima_coleta : null,
    orgaos: ORGAOS_TRPAAP.filter((o) => porOrgao[o]).map((o) => ({ codigo: o, nome: o, total: porOrgao[o] })),
  };
}

let opcoesEmCache = null;
// Chave das opcoes -> tribunal (para achar o banco de cada base); precedentes ficam no banco principal.
const TRIBUNAL_DA_SAUDE = { precedentes: '', acordaos: 'STJ', acordaos_tjap: 'TJAP', acordaos_tnu: 'TNU', acordaos_trt8: 'TRT8', acordaos_trf1: 'TRF1',
  sentencas_tjap: 'TJAPS', sentencas_trt8: 'TRT8S', sentencas_trf1: 'TRF1S' };
async function opcoesAcordaosTnu() {
  const linhas = await consultar(
    "SELECT count(*) AS n, min(data_julgamento) AS de, max(data_julgamento) AS ate, " +
    "(SELECT max(fim) FROM coleta_execucao WHERE erro IS NULL AND fonte = 'tnu_eproc_acordaos') AS ultima_coleta " +
    "FROM acordao WHERE tribunal = 'TNU'", [], urlDoTribunal('TNU')
  );
  const l = linhas[0] || {};
  return { total: parseInt(l.n, 10) || 0, de: l.de || null, ate: l.ate || null, ultima_coleta: l.ultima_coleta || null, orgaos: [] };
}

async function opcoes() {
  if (opcoesEmCache && opcoesEmCache.validade > Date.now()) return opcoesEmCache.dados;
  const linhas = await consultar(
    'SELECT tribunal, especie, count(*) AS n, (SELECT max(fim) FROM coleta_execucao WHERE erro IS NULL) AS ultima_coleta ' +
    'FROM precedente GROUP BY tribunal, especie ORDER BY tribunal, especie', []
  );
  const tribunais = {};
  const especies = {};
  let total = 0;
  const contagem = {};
  linhas.forEach((l) => {
    const n = parseInt(l.n, 10) || 0;
    total += n;
    tribunais[l.tribunal] = (tribunais[l.tribunal] || 0) + n;
    especies[l.especie] = (especies[l.especie] || 0) + n;
    if (l.tribunal === 'TNU' && (l.especie === 'SUM' || l.especie === 'QO')) (contagem.TNU = contagem.TNU || {})[l.especie] = n;
  });
  const dados = {
    total,
    ultima_coleta: linhas.length ? linhas[0].ultima_coleta : null,
    tribunais: Object.keys(TRIBUNAIS).filter((c) => tribunais[c]).map((c) => ({ codigo: c, nome: TRIBUNAIS[c], total: tribunais[c] })),
    especies: Object.keys(ESPECIES).filter((c) => especies[c]).map((c) => ({ codigo: c, nome: ESPECIES[c], total: especies[c] })),
    contagem_precedentes: contagem,
    acordaos: null,
    acordaos_tjap: null,
    acordaos_tnu: null,
    acordaos_trt8: null,
    acordaos_trf1: null,
    acordaos_trpaap: null,
    sentencas_tjap: null,
    sentencas_trt8: null,
    sentencas_trf1: null,
  };
  try { dados.acordaos = await opcoesAcordaos(); } catch (e) { dados.acordaos = null; }
  try { dados.acordaos_tjap = await opcoesAcordaosTjap(); } catch (e) { dados.acordaos_tjap = null; }
  try { dados.acordaos_tnu = await opcoesAcordaosTnu(); } catch (e) { dados.acordaos_tnu = null; }
  try { dados.acordaos_trt8 = await opcoesAcordaosTrt8(); } catch (e) { dados.acordaos_trt8 = null; }
  try { dados.acordaos_trf1 = await opcoesAcordaosTrf1(); } catch (e) { dados.acordaos_trf1 = null; }
  try { dados.acordaos_trpaap = await opcoesAcordaosTrpaap(); } catch (e) { dados.acordaos_trpaap = null; }
  try { dados.sentencas_tjap = await opcoesSentencas('TJAPS'); } catch (e) { dados.sentencas_tjap = null; }
  try { dados.sentencas_trt8 = await opcoesSentencas('TRT8S'); } catch (e) { dados.sentencas_trt8 = null; }
  try { dados.sentencas_trf1 = await opcoesSentencas('TRF1S'); } catch (e) { dados.sentencas_trf1 = null; }
  try {
    const r = await opcoesRelatores();
    [['STJ', dados.acordaos], ['TJAP', dados.acordaos_tjap], ['TNU', dados.acordaos_tnu], ['TRT8', dados.acordaos_trt8], ['TRF1', dados.acordaos_trf1], ['TRPAAP', dados.acordaos_trpaap],
      ['TJAPS', dados.sentencas_tjap], ['TRT8S', dados.sentencas_trt8], ['TRF1S', dados.sentencas_trf1]].forEach(([t, base]) => {
      if (!base) return;
      base.relatores = r.relatores[t] || [];
      base.sem_relator = r.sem_relator[t] || 0;
      base.relator_desde = r.relator_desde[t] || null;
    });
  } catch (e) { /* sem a lista, a tela so esconde o filtro de relator */ }
  try {
    const r = await opcoesResultados();
    [['STJ', dados.acordaos], ['TJAP', dados.acordaos_tjap], ['TNU', dados.acordaos_tnu], ['TRT8', dados.acordaos_trt8], ['TRF1', dados.acordaos_trf1], ['TRPAAP', dados.acordaos_trpaap],
      ['TJAPS', dados.sentencas_tjap], ['TRT8S', dados.sentencas_trt8], ['TRF1S', dados.sentencas_trf1]].forEach(([t, base]) => {
      if (base) base.resultados = r[t] || [];
    });
  } catch (e) { /* sem a contagem, a tela mostra o filtro sem os numeros */ }
  // Aviso de base parada: coleta que falhou, travou ou nao roda, julgado mais novo velho demais, banco quase cheio.
  try { await saudeJuris.preencher(dados, consultar, (k) => urlDoTribunal(TRIBUNAL_DA_SAUDE[k])); } catch (e) { /* sem aviso */ }
  opcoesEmCache = { dados, validade: Date.now() + 60 * 60 * 1000 };
  return dados;
}

// ---------- Jurimetria (acao=jurimetria): como cada vara e cada juiz decide, nas sentencas do 1o grau ----------
// Le so as sentencas (TJAPS, TRT8S, TRF1S), com um usuario so de leitura. Uma ida ao banco por pedido: GROUPING SETS
// devolve as contagens por vara + juiz + resultado e por mes + resultado; o resto (taxas, rankings) e conta feita aqui.
// O tema e a mesma pesquisa por palavras da aba Jurisprudencia (sinonimos, singular/plural), no texto inteiro da
// sentenca: e aproximado (a palavra pode estar so citada). Medido em 27/12/2026: "dano moral" no TJAP (19,5 mil
// sentencas) ~60 ms; sem tema, o tribunal inteiro (67 mil) le so colunas curtas.
// Procedencia = (procedente + parcialmente procedente) / (procedente + parcial + improcedente): so as de merito.
// Com menos de MIN_CASOS_JURIMETRIA sentencas de merito, a taxa nao e mostrada (amostra pequena demais).
const MIN_CASOS_JURIMETRIA = 20;
const RESULTADOS_JURIMETRIA = ['procedente', 'parcialmente_procedente', 'improcedente', 'homologado', 'extinto', 'nao_identificado'];
const NOMES_SENTENCAS = { TJAPS: 'TJAP (1º grau)', TRF1S: 'Justiça Federal no Amapá (varas e JEFs)', TRT8S: 'Justiça do Trabalho no Amapá' };
const CACHE_JURIMETRIA_MS = 10 * 60 * 1000;
const cacheJurimetria = new Map();

// O coletor as vezes grava como juiz um pedaco do cargo ("Titular da", "Substituto Intimado"): isso nao e nome.
// Nome valido: pelo menos duas palavras de 3 letras ou mais, sem comecar por cargo.
function juizValido(nome) {
  const t = String(nome || '').replace(/^\s*(pje|ap)\.\s*/i, '').replace(/^\s*convocad[oa]\s+/i, '').trim();
  if (!t || /^(titular|substitut|convocad|coordenador|subscritor|assinad|ju[ií]z)/i.test(t)) return null;
  const longas = t.split(/\s+/).filter((w) => w.replace(/[^A-Za-zÀ-ÿ]/g, '').length >= 3);
  return longas.length >= 2 && t.length <= 120 ? t : null;
}

// Intervalo de confianca de 95% (Wilson) para a taxa: diz quanto o numero pode variar so pelo tamanho da amostra.
function intervaloWilson(sucessos, n) {
  if (!n) return null;
  const z = 1.96;
  const p = sucessos / n;
  const den = 1 + (z * z) / n;
  const centro = (p + (z * z) / (2 * n)) / den;
  const margem = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  return [Math.max(0, Math.round((centro - margem) * 100)), Math.min(100, Math.round((centro + margem) * 100))];
}
function contagemVazia() { const c = { total: 0 }; RESULTADOS_JURIMETRIA.forEach((r) => { c[r] = 0; }); return c; }
function somar(c, resultado, n) {
  const r = RESULTADOS_JURIMETRIA.indexOf(resultado) !== -1 ? resultado : 'nao_identificado';
  c[r] += n;
  c.total += n;
}
function metricas(c) {
  const ganho = c.procedente + c.parcialmente_procedente;
  const merito = ganho + c.improcedente;
  const suficiente = merito >= MIN_CASOS_JURIMETRIA;
  return Object.assign({}, c, {
    merito, ganho,
    acordo: c.homologado,
    pct: suficiente ? Math.round((100 * ganho) / merito) : null,
    ic: suficiente ? intervaloWilson(ganho, merito) : null,
    pct_procedente: suficiente ? Math.round((100 * c.procedente) / merito) : null,
    pct_acordo: c.total ? Math.round((100 * c.homologado) / c.total) : null,
    pct_extinto: c.total ? Math.round((100 * c.extinto) / c.total) : null,
  });
}
// Ranking com encolhimento para a media: ordenar pela taxa bruta premia amostra pequena (com 20 casos, a margem
// tem ~40 pontos; entre varas iguais, a "melhor" do ranking mostra ~78% so por sorte). A taxa ajustada puxa cada
// vara/juiz em direcao a media do recorte com forca de FORCA_PRIOR casos ficticios: 15/20 com media de 60% vira
// (15 + 50*0,6) / 70 = 64%, nao 75%. A taxa bruta, o n e a margem continuam na tela; so a ordem usa a ajustada.
const FORCA_PRIOR_RANKING = 50;
function taxaAjustada(m, media) {
  if (m.pct == null || media == null || !m.merito) return null;
  return Math.round((100 * (m.ganho + FORCA_PRIOR_RANKING * media)) / (m.merito + FORCA_PRIOR_RANKING));
}
function ordenarRanking(lista, media) {
  lista.forEach((m) => { m.pct_ajustado = taxaAjustada(m, media); });
  return lista.sort((a, b) => {
    if ((a.pct_ajustado == null) !== (b.pct_ajustado == null)) return a.pct_ajustado == null ? 1 : -1;
    if (a.pct_ajustado != null && a.pct_ajustado !== b.pct_ajustado) return b.pct_ajustado - a.pct_ajustado;
    return b.merito - a.merito || b.total - a.total || String(a.nome).localeCompare(String(b.nome), 'pt-BR');
  });
}

// ---------- Jurimetria, 2a etapa: dados do DataJud do CNJ por processo (tabela processo_datajud) ----------
// Preenchida pela funcao de SP (jurisprudencia/datajud_sentencas.py). Enquanto a tabela nao existe, a aba funciona
// como na 1a etapa (sem tempo e sem assunto). Tempo ate a sentenca = data da publicacao da sentenca no DJEN menos a
// data de ajuizamento no DataJud; fica de fora o que for negativo ou passar de 15 anos (numero trocado/processo antigo).
const DIAS_MAX_TEMPO = 15 * 365;
const tabelaDatajud = new Map();
async function datajudLigado(url) {
  const guardado = tabelaDatajud.get(url || '');
  if (guardado && guardado.validade > Date.now()) return guardado.ok;
  let ok = false;
  try {
    const l = await consultar("SELECT to_regclass('public.processo_datajud') IS NOT NULL AS ok", [], url);
    ok = !!(l[0] && (l[0].ok === true || l[0].ok === 't'));
  } catch (e) { ok = false; }
  tabelaDatajud.set(url || '', { ok, validade: Date.now() + CACHE_JURIMETRIA_MS });
  return ok;
}
function numeroOuNull(v) { const n = parseFloat(v); return isFinite(n) ? n : null; }
function tempoDaLinha(l) {
  const n = parseInt(l.n_tempo, 10) || 0;
  if (!n) return { n: 0, mediana: null, p25: null, p75: null };
  return { n, mediana: Math.round(numeroOuNull(l.mediana)), p25: Math.round(numeroOuNull(l.p25)), p75: Math.round(numeroOuNull(l.p75)) };
}
// Tempo (mediana e quartis) no total, por vara e por juiz, e a conferencia do resultado lido no texto com o andamento
// de julgamento que o tribunal mandou ao CNJ (so sentencas de merito dos dois lados).
async function tempoEConferencia(condicoes, params, url) {
  const linhas = await consultar(
    'SELECT grouping(f.orgao) AS g_orgao, grouping(f.juiz) AS g_juiz, f.orgao, f.juiz, count(f.dias) AS n_tempo, ' +
      'percentile_cont(0.5) WITHIN GROUP (ORDER BY f.dias) AS mediana, ' +
      'percentile_cont(0.25) WITHIN GROUP (ORDER BY f.dias) AS p25, percentile_cont(0.75) WITHIN GROUP (ORDER BY f.dias) AS p75, ' +
      'count(*) FILTER (WHERE f.achado) AS n_datajud, count(*) AS n, ' +
      'count(*) FILTER (WHERE f.ganho_texto IS NOT NULL AND f.ganho_cnj IS NOT NULL) AS n_conf, ' +
      'count(*) FILTER (WHERE f.ganho_texto = f.ganho_cnj) AS n_iguais, ' +
      'count(*) FILTER (WHERE f.corrigido) AS n_corrigidas ' +
    'FROM (' +
      "SELECT coalesce(a.orgao_julgador, '') AS orgao, a.relator AS juiz, d.achado, " +
      'CASE WHEN d.data_ajuizamento IS NOT NULL AND a.data_publicacao >= d.data_ajuizamento ' +
        'AND a.data_publicacao - d.data_ajuizamento <= ' + DIAS_MAX_TEMPO + ' THEN a.data_publicacao - d.data_ajuizamento END AS dias, ' +
      "CASE WHEN a.resultado IN ('procedente', 'parcialmente_procedente') THEN 1 WHEN a.resultado = 'improcedente' THEN 0 END AS ganho_texto, " +
      "CASE WHEN NOT (" + JANELA_CNJ + ") THEN NULL WHEN d.resultado_datajud IN ('procedente', 'parcialmente_procedente') THEN 1 WHEN d.resultado_datajud = 'improcedente' THEN 0 END AS ganho_cnj, " +
      "coalesce(" + JANELA_CNJ + " AND d.resultado_datajud IS DISTINCT FROM a.resultado, false) AS corrigido " +
      'FROM acordao a LEFT JOIN processo_datajud d ON d.numero_processo = a.numero_processo WHERE ' + condicoes.join(' AND ') +
    ') f GROUP BY GROUPING SETS ((), (f.orgao), (f.juiz))',
    params, url
  );
  const out = { resumo: null, varas: {}, juizes: {} };
  linhas.forEach((l) => {
    const tempo = tempoDaLinha(l);
    if (String(l.g_orgao) === '1' && String(l.g_juiz) === '1') {
      const nConf = parseInt(l.n_conf, 10) || 0;
      out.resumo = Object.assign(tempo, {
        com_datajud: parseInt(l.n_datajud, 10) || 0,
        total: parseInt(l.n, 10) || 0,
        conferidas: nConf,
        pct_confere: nConf >= MIN_CASOS_JURIMETRIA ? Math.round((100 * (parseInt(l.n_iguais, 10) || 0)) / nConf) : null,
        corrigidas: parseInt(l.n_corrigidas, 10) || 0,
      });
    } else if (String(l.g_juiz) === '1') {
      out.varas[l.orgao || 'Vara não informada'] = tempo;
    } else {
      out.juizes[l.juiz == null ? '' : l.juiz] = tempo;
    }
  });
  return out;
}
// Assuntos do CNJ que aparecem nas sentencas do filtro atual (sem o filtro de assunto), os mais comuns primeiro.
async function assuntosDatajud(condicoes, params, url) {
  const linhas = await consultar(
    'SELECT d.assunto_codigo AS codigo, max(d.assunto_nome) AS nome, count(*) AS n FROM acordao a ' +
    'JOIN processo_datajud d ON d.numero_processo = a.numero_processo WHERE d.assunto_codigo IS NOT NULL AND ' +
    condicoes.join(' AND ') + ' GROUP BY 1 ORDER BY 3 DESC, 2 LIMIT 60',
    params, url
  );
  return linhas.map((l) => ({ codigo: parseInt(l.codigo, 10), nome: l.nome, total: parseInt(l.n, 10) || 0 }));
}

// Tipo de processo pela classe (analise de 28/12/2026: no TJAP, de 67 mil registros, 10 mil eram decisoes de turma
// recursal e de gabinetes do 2o grau e 18,6 mil eram da fase de execucao, o que inflava "acordo" e "extinto").
// Recurso nunca entra (nao e sentenca de 1o grau). Padrao: so a fase de conhecimento (civel, fazenda, trabalho).
const TIPOS_JURIMETRIA = {
  conhecimento: 'Sentenças (fase de conhecimento)',
  criminal: 'Criminal',
  execucao: 'Execução e cumprimento de sentença',
  todos: 'Todos (sem recursos)',
};
const TIPO_SQL = "(CASE WHEN a.classe ~* '^(recurso|agravo|apela|embargos de declara|remessa|conflito de compet|revis[aã]o criminal|a[cç][aã]o rescis|pedido de efeito suspensivo)' " +
  "OR coalesce(a.orgao_julgador, '') ~* '^gabinete' THEN 'recurso' " +
  "WHEN a.classe ~* '(penal|crim|antit[oó]x|inqu[eé]rito|termo circunstanciado|flagrante|investiga|insanidade|infracional|coisas apreendidas|reabilita|abuso de autoridade)' THEN 'criminal' " +
  "WHEN a.classe ~* '^(cumprimento|execu|liquida|embargos [àa] execu)' THEN 'execucao' ELSE 'conhecimento' END)";
// Resultado: quando o tribunal mandou ao CNJ o julgamento desta mesma sentenca (data do andamento ate 20 dias antes da
// publicacao no DJEN), vale o do CNJ; senao, o lido no texto. Na analise de 28/12/2026, 46% das "extintas" pelo texto
// estavam julgadas no merito segundo o CNJ.
const JANELA_CNJ = "d.resultado_datajud IS NOT NULL AND d.julgamento_data BETWEEN a.data_publicacao - 20 AND a.data_publicacao";
const RESULTADO_COM_CNJ = "(CASE WHEN " + JANELA_CNJ + " THEN d.resultado_datajud ELSE coalesce(a.resultado, 'nao_identificado') END)";

async function jurimetria(query) {
  const disponiveis = SENTENCAS.filter(sentencasLigadas).map((t) => ({ codigo: t, nome: NOMES_SENTENCAS[t] || t }));
  const tribunal = disponiveis.some((d) => d.codigo === query.tribunal) ? String(query.tribunal) : null;
  if (!tribunal) return { tribunal: null, disponiveis, min_casos: MIN_CASOS_JURIMETRIA };
  const termo = String(query.q || '').trim().slice(0, MAX_TERMO);
  const { de, ate } = periodo(query);
  const orgao = /^[^\u0000-\u001f]{3,120}$/.test(String(query.orgao || '')) ? String(query.orgao) : null;
  const assuntoPedido = /^\d{1,6}$/.test(String(query.assunto || '')) ? parseInt(query.assunto, 10) : null;
  const tipo = Object.prototype.hasOwnProperty.call(TIPOS_JURIMETRIA, query.tipo) ? String(query.tipo) : 'conhecimento';
  const chave = JSON.stringify([tribunal, termo, de, ate, orgao, assuntoPedido, tipo]);
  const guardado = cacheJurimetria.get(chave);
  if (guardado && guardado.validade > Date.now()) return guardado.dados;

  const params = [tribunal];
  const condicoes = ['a.tribunal = $1'];
  const plano = termo ? planoDoTermo(termo, false, query) : null;
  if (termo) condicoes.push(BUSCA_ACORDAO + ' @@ ' + buscaJuris.sqlTsquery(termo, params, null, plano));
  if (orgao) { params.push(orgao); condicoes.push('a.orgao_julgador = $' + params.length); }
  if (de) { params.push(de); condicoes.push('a.data_publicacao >= $' + params.length + '::date'); }
  if (ate) { params.push(ate); condicoes.push('a.data_publicacao <= $' + params.length + '::date'); }
  if (tipo === 'todos') condicoes.push(TIPO_SQL + " <> 'recurso'");
  else { params.push(tipo); condicoes.push(TIPO_SQL + ' = $' + params.length); }
  const url = urlDoTribunal(tribunal);
  const comDatajud = await datajudLigado(url);
  // Assunto do CNJ: so com a tabela do DataJud no banco; sem ela o pedido e ignorado (a aba diz que nao ha assunto).
  const assunto = comDatajud ? assuntoPedido : null;
  const condicoesSemAssunto = condicoes.slice();
  const paramsSemAssunto = params.slice();
  if (assunto != null) {
    params.push(assunto);
    condicoes.push('EXISTS (SELECT 1 FROM processo_datajud d2 WHERE d2.numero_processo = a.numero_processo AND d2.assunto_codigo = $' + params.length + ')');
  }
  const extras = comDatajud ? Promise.all([
    tempoEConferencia(condicoes, params, url).catch(() => null),
    assuntosDatajud(condicoesSemAssunto, paramsSemAssunto, url).catch(() => null),
  ]) : Promise.resolve([null, null]);
  const linhas = await consultar(
    'SELECT grouping(f.mes) AS sem_mes, f.orgao, f.juiz, f.mes, f.resultado, count(*) AS n FROM (' +
      "SELECT coalesce(a.orgao_julgador, '') AS orgao, a.relator AS juiz, to_char(a.data_publicacao, 'YYYY-MM') AS mes, " +
      (comDatajud ? RESULTADO_COM_CNJ : "coalesce(a.resultado, 'nao_identificado')") + ' AS resultado FROM acordao a ' +
      (comDatajud ? 'LEFT JOIN processo_datajud d ON d.numero_processo = a.numero_processo ' : '') + 'WHERE ' + condicoes.join(' AND ') +
    ') f GROUP BY GROUPING SETS ((f.orgao, f.juiz, f.resultado), (f.mes, f.resultado))',
    params, url
  );
  const [tempo, assuntos] = await extras;

  const resumo = contagemVazia();
  const varas = {};
  const juizes = {};
  const meses = {};
  const semJuiz = contagemVazia();
  linhas.forEach((l) => {
    const n = parseInt(l.n, 10) || 0;
    if (String(l.sem_mes) === '1') {
      // conjunto (vara, juiz, resultado)
      const nomeVara = l.orgao || 'Vara não informada';
      const v = varas[nomeVara] || (varas[nomeVara] = Object.assign(contagemVazia(), { nome: nomeVara }));
      somar(v, l.resultado, n);
      const nomeJuiz = juizValido(l.juiz);
      if (!nomeJuiz) { somar(semJuiz, l.resultado, n); return; }
      // Mesmo juiz escrito de jeitos diferentes ("Câmara Attiê" / "Camara Attie", com ou sem "de"): uma linha so.
      const k = chaveRelator(nomeJuiz).replace(/\b(DE|DA|DO|DOS|DAS|E)\b/g, ' ').replace(/\s+/g, ' ').trim();
      const j = juizes[k] || (juizes[k] = Object.assign(contagemVazia(), { grafias: {}, varas: {} }));
      somar(j, l.resultado, n);
      j.grafias[nomeJuiz] = (j.grafias[nomeJuiz] || 0) + n;
      (j.cru || (j.cru = {}))[nomeJuiz] = l.juiz;
      j.varas[nomeVara] = (j.varas[nomeVara] || 0) + n;
    } else {
      // conjunto (mes, resultado): soma tambem o resumo (cada sentenca entra uma vez aqui)
      somar(resumo, l.resultado, n);
      if (!l.mes) return;
      const m = meses[l.mes] || (meses[l.mes] = Object.assign(contagemVazia(), { mes: l.mes }));
      somar(m, l.resultado, n);
    }
  });
  const meritoResumo = resumo.procedente + resumo.parcialmente_procedente + resumo.improcedente;
  const mediaRecorte = meritoResumo ? (resumo.procedente + resumo.parcialmente_procedente) / meritoResumo : null;
  const porVara = ordenarRanking(Object.keys(varas).map((k) => Object.assign(metricas(varas[k]), { nome: varas[k].nome },
    tempo ? { tempo: tempo.varas[varas[k].nome] || null } : {})), mediaRecorte);
  const porJuiz = ordenarRanking(Object.keys(juizes).map((k) => {
    const j = juizes[k];
    const nome = Object.keys(j.grafias).sort((a, b) => j.grafias[b] - j.grafias[a])[0];
    const listaVaras = Object.keys(j.varas).sort((a, b) => j.varas[b] - j.varas[a]);
    // codigo = chave do filtro de juiz da aba Jurisprudencia (a grafia mais comum), para o clique abrir as sentencas.
    // Tempo do juiz: a grafia com mais sentencas medidas (a mediana nao se soma entre grafias diferentes).
    let tempoJuiz = null;
    if (tempo) {
      Object.keys(j.grafias).forEach((g) => {
        const t = tempo.juizes[g] || tempo.juizes[j.cru && j.cru[g]];
        if (t && (!tempoJuiz || t.n > tempoJuiz.n)) tempoJuiz = t;
      });
    }
    return Object.assign(metricas(j), { codigo: chaveRelatorUnica(nome), nome: nomeLegivel(nome), varas: listaVaras.slice(0, 3), outras_varas: Math.max(0, listaVaras.length - 3) },
      tempo ? { tempo: tempoJuiz } : {});
  }), mediaRecorte);
  const porMes = Object.keys(meses).sort().map((k) => Object.assign(metricas(meses[k]), { mes: k }));
  const dados = Object.assign({
    tribunal, nome: NOMES_SENTENCAS[tribunal] || tribunal, disponiveis, q: termo, de, ate, orgao,
    min_casos: MIN_CASOS_JURIMETRIA,
    tipo,
    tipos: Object.keys(TIPOS_JURIMETRIA).map((k) => ({ codigo: k, nome: TIPOS_JURIMETRIA[k] })),
    datajud: comDatajud,
    assunto,
    assuntos: assuntos || [],
    tempo: tempo ? tempo.resumo : null,
    periodo: porMes.length ? { de: porMes[0].mes, ate: porMes[porMes.length - 1].mes } : null,
    resumo: metricas(resumo),
    por_vara: porVara,
    por_juiz: porJuiz,
    sem_juiz: semJuiz.total,
    por_mes: porMes,
  }, plano && !plano.websearch ? { sinonimos: buscaJuris.sinonimosUsados(plano) } : {});
  if (cacheJurimetria.size > 200) cacheJurimetria.clear();
  cacheJurimetria.set(chave, { dados, validade: Date.now() + CACHE_JURIMETRIA_MS });
  return dados;
}

// ---------- Chance de exito do processo (acao=exito): ver api/_exito.js ----------
// Criado na primeira chamada (depende de consultar, urlDoTribunal e TIPO_SQL, definidos acima).
const exitoModulo = require('./_exito.js');
let exitoPronto = null;
function exito() {
  if (!exitoPronto) exitoPronto = exitoModulo.criar({ consultar: (sql, params, url) => consultar(sql, params, url), urlDoTribunal, tipoSql: TIPO_SQL });
  return exitoPronto;
}

// ---------- Busca pela peca (acao=peca, POST): julgados para UMA tese de cada vez ----------
// A peca e lida no navegador do advogado (jurisprudencia-peca.js); aqui chegam so a area e as palavras da tese, ja sem
// nomes, CPF e numeros (e de novo limpas abaixo, por garantia). Reaproveita as mesmas pesquisas da aba (buscar e
// buscarAcordaos, por relevancia) nos tribunais da area. Se a tese inteira acha menos de MIN_PECA julgados, tenta de
// novo com as primeiras palavras (marcando "ampliada", para a tela avisar). Devolve no maximo MAX_PECA.
const MIN_PECA = 3;
const MAX_PECA = 5;
const MAX_PRECEDENTES_PECA = 2;
const MAX_TERMOS_PECA = 6;
// Tribunais por area: precedentes (codigos do banco) e acordaos (o primeiro e o tribunal da causa).
const AREAS_PECA = {
  civel: { precedentes: ['STF', 'STJ', 'TJAP'], acordaos: ['TJAP', 'STJ'] },
  trabalhista: { precedentes: ['TST', 'STF', 'TRT08'], acordaos: ['TRT8'] },
  previdenciario: { precedentes: ['STF', 'STJ', 'TNU', 'TRF01'], acordaos: ['TNU', 'TRPAAP', 'TRF1', 'STJ'] },
};
// Limpa o que chega: tira numeros longos (CPF, processo, NB...), e-mail e simbolos da sintaxe de pesquisa que
// mudariam o sentido (o advogado edita palavras, nao operadores). Fica: ate MAX_TERMOS_PECA palavras.
function termosDaPeca(v) {
  const palavras = String(v || '').slice(0, MAX_TERMO)
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, ' ')
    .replace(/\d[\d.\/-]{4,}\d/g, ' ')
    .replace(/[^0-9A-Za-zÀ-ÖØ-öø-ÿ\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^-+|-+$/g, ''))
    .filter((w) => w.length >= 3 && !/^(or|and|not|dos|das|nos|nas|uma|uns|para|por|pelo|pela|com|sem|que|seu|sua|ao|aos)$/i.test(w));
  const vistas = {};
  return palavras.filter((w) => { const k = w.toLowerCase(); if (vistas[k]) return false; vistas[k] = true; return true; }).slice(0, MAX_TERMOS_PECA);
}
// Da tese inteira para menos palavras (minimo 2), por dois caminhos intercalados: as primeiras palavras (as do titulo
// vem primeiro) e tirando a palavra mais comum ("prova", "termo"), para guardar as que distinguem a tese
// ("contemporaneidade", "sintomas"). frequencia[i] = em quantos precedentes a palavra i aparece.
function variantesDaTese(palavras, frequencia) {
  const lista = [palavras];
  const chaves = { [palavras.join(' ')]: true };
  const pomar = (v) => { const k = v.join(' '); if (!chaves[k]) { chaves[k] = true; lista.push(v); } };
  if (palavras.length > 3) pomar(palavras.slice(0, 3));
  if (frequencia) {
    let atual = palavras.map((w, i) => ({ w, n: isFinite(frequencia[i]) ? frequencia[i] : 0 }));
    while (atual.length > 2) {
      let pior = 0;
      atual.forEach((x, k) => { if (x.n > atual[pior].n) pior = k; });
      atual = atual.filter((x, k) => k !== pior);
      pomar(atual.map((x) => x.w));
    }
  }
  else if (palavras.length > 2) pomar(palavras.slice(0, 2)); // sem contagem: as duas primeiras
  return lista;
}
// Em quantos precedentes cada palavra aparece (tabela pequena, indice de texto): diz qual palavra e comum demais.
async function frequenciaDasPalavras(palavras) {
  const linhas = await consultar(
    "SELECT o.n AS ordem, (SELECT count(*) FROM precedente p WHERE p.busca @@ websearch_to_tsquery('portuguese', public.f_unaccent(o.w))) AS total " +
    'FROM unnest($1::text[]) WITH ORDINALITY AS o(w, n)',
    ['{' + palavras.map((w) => '"' + consultaDaTese([w]).replace(/["\\]/g, '') + '"').join(',') + '}']
  );
  const f = palavras.map(() => 0);
  linhas.forEach((l) => { const i = parseInt(l.ordem, 10) - 1; if (i >= 0 && i < f.length) f[i] = parseInt(l.total, 10) || 0; });
  return f;
}
// Siglas que a peca usa e a ementa costuma escrever por extenso: a pesquisa usa a forma por extenso. (Nao da para
// pedir "uma ou outra": no websearch o OU pega so a palavra vizinha e o E das outras palavras se perde.)
const SIGLAS_PECA = {
  irpf: '"imposto de renda"', irrf: '"imposto de renda"', bpc: '"benefício assistencial"', loas: '"benefício assistencial"',
  rmc: '"reserva de margem"', rcc: '"cartão de crédito consignado"', cdc: '"defesa do consumidor"', ctps: '"carteira de trabalho"',
  fgts: '"fundo de garantia"', inss: '"seguro social"', rpv: '"requisição de pequeno valor"', dib: '"data de início do benefício"',
  der: '"data de entrada do requerimento"', ccb: '"cédula de crédito bancário"', iptu: '"imposto predial"', ipva: '"propriedade de veículos"',
};
// [isenção, irpf, proventos] -> 'isenção "imposto de renda" proventos' (E entre as palavras).
function consultaDaTese(palavras) {
  return palavras.map((w) => SIGLAS_PECA[w.toLowerCase()] || w).join(' ');
}
async function buscarTesePorPalavras(palavras, area) {
  const cfg = AREAS_PECA[area] || AREAS_PECA.civel;
  const rotulosPrec = cfg.precedentes.map((c) => TRIBUNAIS[c]);
  const precedentes = [];
  const acordaos = {}; // tribunal -> lista
  const vistos = {};
  let usadas = '';
  let frequencia = null;
  if (palavras.length > 2) { try { frequencia = await frequenciaDasPalavras(palavras); } catch (e) { frequencia = null; } }
  const totalAcordaos = () => cfg.acordaos.reduce((s, t) => s + (acordaos[t] ? acordaos[t].length : 0), 0);
  for (const variante of variantesDaTese(palavras, frequencia)) {
    const q = consultaDaTese(variante);
    const ampliada = !!usadas;
    // Acordaos: so enquanto houver menos de MIN_PECA. Precedentes (tabela pequena, consulta rapida): continua
    // procurando com menos palavras ate achar um, porque um tema ou sumula vale mais que varios acordaos.
    const querAcordaos = totalAcordaos() < MIN_PECA;
    if (!querAcordaos && precedentes.length) break;
    const respostas = await Promise.all([buscar({ q, ordem: 'relevancia', vigentes: '1', exata: '1' })]
      .concat(cfg.acordaos.map((t) => (querAcordaos ? buscarAcordaos({ q, tribunal: t, ordem: 'relevancia', exata: '1' }) : { resultados: [] }))));
    respostas[0].resultados.filter((p) => rotulosPrec.indexOf(p.tribunal) !== -1).forEach((p) => {
      const chave = 'PREC:' + p.id;
      if (vistos[chave] || precedentes.length >= MAX_PRECEDENTES_PECA) return;
      vistos[chave] = true;
      precedentes.push({ tipo: 'precedente', id: chave, ampliada, julgado: p });
    });
    cfg.acordaos.forEach((t, i) => {
      const lista = acordaos[t] || (acordaos[t] = []);
      respostas[i + 1].resultados.forEach((a) => {
        if (vistos[a.id] || lista.length >= MAX_PECA) return;
        vistos[a.id] = true;
        lista.push({ tipo: 'acordao', id: a.id, ampliada, julgado: a });
      });
    });
    if (!usadas) usadas = variante.join(' ');
    if (precedentes.length && precedentes.length + totalAcordaos() >= MIN_PECA) break;
  }
  // Precedentes primeiro; depois os acordaos alternando tribunal da causa e tribunal superior.
  const itens = precedentes.slice();
  for (let rodada = 0; itens.length < MAX_PECA && rodada < MAX_PECA; rodada++) {
    cfg.acordaos.forEach((t) => { if (itens.length < MAX_PECA && acordaos[t][rodada]) itens.push(acordaos[t][rodada]); });
  }
  return { termos: usadas, itens };
}
// Ponto de troca: quando a busca por sentido (embeddings) estiver pronta, registrar aqui "sentido" e ligar com a
// variavel JURIS_PECA_BUSCA=sentido na Vercel. Sem a variavel (ou com valor desconhecido), vale a busca por palavras.
const ESTRATEGIAS_PECA = { palavras: buscarTesePorPalavras };
async function buscarPeca(corpo) {
  const area = Object.prototype.hasOwnProperty.call(AREAS_PECA, corpo && corpo.area) ? corpo.area : 'civel';
  const palavras = termosDaPeca(corpo && corpo.termos);
  if (!palavras.length) return { area, termos: '', itens: [] };
  const estrategia = ESTRATEGIAS_PECA[process.env.JURIS_PECA_BUSCA] || ESTRATEGIAS_PECA.palavras;
  const r = await estrategia(palavras, area);
  return { area, termos: r.termos, itens: r.itens };
}

// ---------- Conferir as citacoes de uma peca (acao=conferir, POST) ----------
// A tela (jurisprudencia-conferir.js) acha as citacoes na peca no navegador e manda SO os identificadores: tipo
// (cnj | classe | precedente), tribunal, especie, numero e classe. Nada do texto da peca chega aqui. Para cada
// citacao volta: os julgados do banco com aquele numero (no maximo MAX_ENCONTRADOS) e a cobertura do banco para
// aquele tribunal (a tela decide entre "nao encontrada" e "fora do banco" com as datas que a peca traz).
// Com DATAJUD_API_KEY na Vercel (opcional), numero CNJ que nao esta no banco e conferido no DataJud do CNJ (so diz
// se o processo existe; o conteudo do julgado nao). Sem a variavel, nada sai para fora.
const MAX_CITACOES = 60;
const MAX_ENCONTRADOS = 5;
const MAX_DATAJUD = 10;
// Tribunais do banco para cada numero CNJ (segmento J.TR do numero).
const BASES_DO_CNJ = { '8.03': ['TJAP', 'TJAPS'], '5.08': ['TRT8', 'TRT8S'], '4.01': ['TRF1', 'TRPAAP', 'TRF1S', 'TNU'] };
const CODIGO_DO_PRECEDENTE = { STF: 'STF', STJ: 'STJ', TST: 'TST', TNU: 'TNU', TJAP: 'TJAP', TRF1: 'TRF01', TRT8: 'TRT08' };
const ESPECIES_TEMA = ['RG', 'RR', 'IRR', 'PUIL'];
const ESPECIES_CONFERIR = ['QO', 'SUM', 'SV', 'RG', 'RR', 'IRR', 'PUIL', 'IRDR', 'IAC', 'PN', 'OJ-SDI1', 'OJ-SDI1T', 'OJ-SDI2', 'OJ-SDC', 'OJ-TP', 'OJ*', 'TEMA'];
const CONTROLE_STF = ['ADI', 'ADC', 'ADO', 'ADPF'];
function umAnoAtras() { return new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10); }
// cobertura: total (o banco tem tudo: um numero que nao esta aqui e suspeito), periodo (so de "desde" ate "ate")
// ou fora (o banco nao cobre).
// Periodo que o banco cobre, lido das proprias bases (de/ate das opcoes, cache de 1 hora) e nao mais escrito a mao.
// desde: o mais tardio entre o primeiro julgado da base e o dia a partir do qual a base esta completa (antes disso ha
// dias faltando, e um numero ausente nao prova nada). ate: o julgado mais novo da base menos MARGEM_COBERTURA_DIAS,
// porque o acordao julgado nos ultimos dias pode ainda nao ter sido publicado ou coletado.
const INICIO_COMPLETO = { TJAP: '2025-03-10', TRT8: '2014-01-01', TRF1: '2026-07-08', TNU: '2017-01-01' };
const MARGEM_COBERTURA_DIAS = 15;
function diaMenos(dia, n) {
  const d = /^\d{4}-\d{2}-\d{2}/.test(String(dia || '')) ? new Date(String(dia).slice(0, 10) + 'T00:00:00Z') : null;
  return d ? new Date(d.getTime() - n * 86400000).toISOString().slice(0, 10) : null;
}
function periodoDaBase(base, inicioCompleto) {
  if (!base || !base.total) return null;
  const de = base.de ? String(base.de).slice(0, 10) : null;
  const desde = [de, inicioCompleto].filter(Boolean).sort().pop() || null;
  return { desde, ate: diaMenos(base.ate, MARGEM_COBERTURA_DIAS), maisNovo: base.ate ? String(base.ate).slice(0, 10) : null };
}
const MESES_CURTOS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
function mesAno(dia) { const m = /^(\d{4})-(\d{2})/.exec(String(dia || '')); return m ? MESES_CURTOS[+m[2] - 1] + '/' + m[1] : ''; }
function diaBr(dia) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dia || '')); return m ? m[3] + '/' + m[2] + '/' + m[1] : ''; }
function trechoPeriodo(p) { return p ? ' de ' + mesAno(p.desde) + (p.maisNovo ? ' a ' + diaBr(p.maisNovo) : '') : ''; }
// cobertura: total (o banco tem tudo: um numero que nao esta aqui e suspeito), periodo (so de "desde" ate "ate")
// ou fora (o banco nao cobre). bases = opcoes() (ou null: sem ela, valem as datas fixas de INICIO_COMPLETO).
function coberturaCnj(digitos, bases) {
  const seg = digitos.charAt(13) + '.' + digitos.slice(14, 16);
  const b = bases || {};
  const comPeriodo = (p, inicio, texto) => (p ? { tipo: 'periodo', desde: p.desde, ate: p.ate, texto } : { tipo: 'periodo', desde: inicio, texto });
  if (seg === '8.03') {
    const p = periodoDaBase(b.acordaos_tjap, INICIO_COMPLETO.TJAP);
    return comPeriodo(p, INICIO_COMPLETO.TJAP, 'O banco tem os acórdãos do TJAP publicados no DJEN' + (p ? trechoPeriodo(p) : ' desde mar/2025') +
      ' (e as sentenças de 2026); julgados mais antigos e decisões monocráticas podem não estar.');
  }
  if (seg === '5.08') {
    const p = periodoDaBase(b.acordaos_trt8, INICIO_COMPLETO.TRT8);
    return comPeriodo(p, INICIO_COMPLETO.TRT8, 'O banco tem os acórdãos do TRT8' + (p ? trechoPeriodo(p) : ' desde 2014') + ' (o TRT8 publica os acórdãos na pesquisa com atraso).');
  }
  if (seg === '4.01') {
    const p = periodoDaBase(b.acordaos_trf1, INICIO_COMPLETO.TRF1);
    const tr = b.acordaos_trpaap && b.acordaos_trpaap.ate ? diaBr(b.acordaos_trpaap.ate) : 'jul/2025';
    return comPeriodo(p, INICIO_COMPLETO.TRF1, 'O banco tem os acórdãos do TRF1 (2º grau)' + (p ? trechoPeriodo(p) : ' desde jul/2026') +
      ', as Turmas Recursais PA/AP até ' + tr + ' e a TNU desde 2017.');
  }
  if (digitos.charAt(13) === '4') {
    const p = periodoDaBase(b.acordaos_tnu, INICIO_COMPLETO.TNU);
    return comPeriodo(p, INICIO_COMPLETO.TNU, 'Deste tribunal o banco só tem os acórdãos da TNU' + (p ? trechoPeriodo(p) : ' (desde 2017)') + ' com o número do processo de origem.');
  }
  return { tipo: 'fora', texto: 'O banco não tem julgados deste tribunal. Confira no site oficial.' };
}
function coberturaStj(bases) {
  const a = bases && bases.acordaos;
  const p = a && a.total && a.de ? { desde: String(a.de).slice(0, 10), ate: diaMenos(a.ate, MARGEM_COBERTURA_DIAS), maisNovo: a.ate ? String(a.ate).slice(0, 10) : null } : null;
  return p ? { tipo: 'periodo', desde: p.desde, ate: p.ate, texto: 'O banco tem os acórdãos do STJ julgados' + trechoPeriodo(p) + ' (dados abertos do STJ, que saem com atraso) e os processos paradigmas dos temas repetitivos.' }
    : { tipo: 'periodo', desde: umAnoAtras(), texto: 'O banco tem os acórdãos do STJ dos últimos 12 meses e os processos paradigmas dos temas repetitivos.' };
}
// So as bases que as citacoes pedem (periodo de cada uma e contagem da TNU), com as opcoes guardadas quando ja existem.
// Mesmo formato das opcoes: { acordaos_tjap: { total, de, ate }, ..., contagem_precedentes: { TNU: { SUM, QO } } }.
const COLUNA_DA_COBERTURA = { acordaos: ['STJ', 'data_julgamento'], acordaos_tjap: ['TJAP', 'data_publicacao'], acordaos_trt8: ['TRT8', 'data_publicacao'],
  acordaos_trf1: ['TRF1', 'data_publicacao'], acordaos_trpaap: ['TRPAAP', 'data_julgamento'], acordaos_tnu: ['TNU', 'data_julgamento'] };
async function basesDaCobertura(citacoes) {
  if (opcoesEmCache && opcoesEmCache.validade > Date.now()) return opcoesEmCache.dados;
  const chaves = {};
  let tnu = false;
  citacoes.forEach((c) => {
    if (c.tipo === 'cnj' && c.tribunal !== 'TST') {
      const seg = c.digitos.charAt(13) + '.' + c.digitos.slice(14, 16);
      if (seg === '8.03') chaves.acordaos_tjap = true;
      else if (seg === '5.08') chaves.acordaos_trt8 = true;
      else if (seg === '4.01') { chaves.acordaos_trf1 = true; chaves.acordaos_trpaap = true; }
      else if (c.digitos.charAt(13) === '4') chaves.acordaos_tnu = true;
    } else if (c.tipo === 'classe' && c.tribunal === 'STJ') chaves.acordaos = true;
    else if (c.tipo === 'precedente' && c.tribunal === 'TNU' && (c.especie === 'SUM' || c.especie === 'QO')) tnu = true;
  });
  const bases = {};
  const tarefas = Object.keys(chaves).map((k) => {
    const [tribunal, coluna] = COLUNA_DA_COBERTURA[k];
    return consultar('SELECT count(*) AS n, min(' + coluna + ') AS de, max(' + coluna + ') AS ate FROM acordao WHERE tribunal = $1', [tribunal], urlDoTribunal(tribunal))
      .then((l) => { const x = l[0] || {}; bases[k] = { total: parseInt(x.n, 10) || 0, de: x.de || null, ate: x.ate || null }; })
      .catch(() => { /* sem a base, vale a data fixa */ });
  });
  if (tnu) {
    tarefas.push(consultar("SELECT especie, count(*) AS n FROM precedente WHERE tribunal = 'TNU' AND especie IN ('SUM', 'QO') GROUP BY 1", [])
      .then((l) => { const t = {}; l.forEach((x) => { t[x.especie] = parseInt(x.n, 10) || 0; }); bases.contagem_precedentes = { TNU: t }; })
      .catch(() => {}));
  }
  await Promise.all(tarefas);
  return bases;
}
// Quantas sumulas e questoes de ordem da TNU o banco tem (contagem das opcoes; sem ela, a lista conferida em 28/12/2026).
function coberturaPrecedente(tribunal, especie, bases) {
  const cont = (bases && bases.contagem_precedentes && bases.contagem_precedentes.TNU) || {};
  if (especie === 'SUM' && ['TJAP', 'TRF1', 'TRT8'].indexOf(tribunal) !== -1) return { tipo: 'fora', texto: 'O banco não tem as súmulas do ' + tribunal + '. Confira no site oficial.' };
  if (especie === 'QO') return tribunal === 'TNU' ? { tipo: 'total', texto: 'O banco tem as ' + (cont.QO || 59) + ' questões de ordem da TNU (lista oficial do CJF). Se a citada tem número maior, ela pode ser nova: confira no site oficial.' } : { tipo: 'fora', texto: 'O banco só tem as questões de ordem da TNU. Confira no site oficial.' };
  if (especie === 'SUM' && tribunal === 'TNU') return { tipo: 'total', texto: 'O banco tem as ' + (cont.SUM || 89) + ' súmulas da TNU (lista oficial do CJF). Se a súmula citada tem número maior, ela pode ser nova: confira no site oficial.' };
  if (tribunal && !CODIGO_DO_PRECEDENTE[tribunal]) return { tipo: 'fora', texto: 'O banco não tem os precedentes deste tribunal. Confira no site oficial.' };
  return { tipo: 'total', texto: 'O banco tem ' + (especie === 'SUM' || especie === 'SV' ? 'as súmulas' : 'os temas e precedentes qualificados') + ' deste tribunal (Banco Nacional de Precedentes e dados abertos dos tribunais), mas pode faltar algum: confira no site oficial.' };
}
function textoCurto(v, max) { return String(v || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max); }
// Corpo do pedido -> citacoes validadas (o que nao for reconhecido fica de fora).
function citacoesDoPedido(corpo) {
  const lista = Array.isArray(corpo && corpo.citacoes) ? corpo.citacoes.slice(0, MAX_CITACOES) : [];
  const saida = [];
  lista.forEach((c) => {
    if (!c || typeof c !== 'object') return;
    const id = textoCurto(c.id, 20);
    if (!/^[A-Za-z0-9_-]{1,20}$/.test(id)) return;
    const tribunal = textoCurto(c.tribunal, 8).toUpperCase();
    if (tribunal && !/^[A-Z0-9]{2,8}$/.test(tribunal)) return;
    if (c.tipo === 'cnj') {
      const d = String(c.numero || '').replace(/\D/g, '');
      if (d.length === 20) saida.push({ id, tipo: 'cnj', digitos: d, numero: processoCnj(d), tribunal });
    } else if (c.tipo === 'classe') {
      const n = String(c.numero || '').replace(/\D/g, '');
      const classe = textoCurto(c.classe, 40);
      if (/^\d{1,8}$/.test(n) && /^[A-Za-z ]{2,40}$/.test(classe) && (tribunal === 'STJ' || tribunal === 'STF')) {
        saida.push({ id, tipo: 'classe', numero: String(parseInt(n, 10)), classe, base: classe.split(' ').filter((w) => !/^(AgR|ED|AgInt)$/.test(w) || classe.split(' ').length === 1).pop(), tribunal });
      }
    } else if (c.tipo === 'precedente') {
      const n = String(c.numero || '').replace(/\D/g, '');
      const especie = textoCurto(c.especie, 10).toUpperCase();
      if (/^\d{1,6}$/.test(n) && ESPECIES_CONFERIR.indexOf(especie) !== -1) saida.push({ id, tipo: 'precedente', numero: String(parseInt(n, 10)), especie, tribunal });
    }
  });
  return saida;
}
// Precedentes que tem um destes numeros de processo como paradigma (extras.processos), por digitos.
async function precedentesPorParadigma(digitos) {
  if (!digitos.length) return [];
  return consultar(
    'SELECT p.id, p.tribunal, p.especie, p.numero, p.questao, p.tese, p.situacao, p.orgao_julgador, p.data_julgamento, ' +
    "p.atualizado_em, p.url_fonte, p.extras, regexp_replace(pr->>'processo', '\\D', '', 'g') AS proc FROM precedente p " +
    "CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(p.extras->'processos') = 'array' THEN p.extras->'processos' ELSE '[]'::jsonb END) pr " +
    "WHERE regexp_replace(pr->>'processo', '\\D', '', 'g') = ANY($1::text[]) LIMIT 200", ['{' + digitos.join(',') + '}']);
}
const ALIAS_DATAJUD = { TJDFT: 'tjdft' };
function aliasDatajud(digitos) {
  const j = digitos.charAt(13);
  const tr = digitos.slice(14, 16);
  const ufs = { '01': 'ac', '02': 'al', '03': 'ap', '04': 'am', '05': 'ba', '06': 'ce', '07': 'dft', '08': 'es', '09': 'go', '10': 'ma', '11': 'mt',
    '12': 'ms', '13': 'mg', '14': 'pa', '15': 'pb', '16': 'pr', '17': 'pe', '18': 'pi', '19': 'rj', '20': 'rn', '21': 'rs', '22': 'ro', '23': 'rr',
    '24': 'sc', '25': 'se', '26': 'sp', '27': 'to' };
  if (j === '8' && ufs[tr]) return 'tj' + ufs[tr];
  if (j === '5') return tr === '00' ? 'tst' : 'trt' + parseInt(tr, 10);
  if (j === '4' && /^0[1-6]$/.test(tr)) return 'trf' + parseInt(tr, 10);
  if (j === '3') return 'stj';
  return null;
}
async function existeNoDatajud(digitos) {
  const chave = String(process.env.DATAJUD_API_KEY || '').trim();
  const alias = aliasDatajud(digitos);
  if (!chave || !alias) return null;
  try {
    const r = await fetch('https://api-publica.datajud.cnj.jus.br/api_publica_' + (ALIAS_DATAJUD[alias.toUpperCase()] || alias) + '/_search', {
      method: 'POST',
      headers: { 'Authorization': /^apikey /i.test(chave) ? chave : 'APIKey ' + chave, 'Content-Type': 'application/json' },
      body: JSON.stringify({ size: 1, query: { match: { numeroProcesso: digitos } }, _source: ['classe', 'orgaoJulgador', 'tribunal'] }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null;
    const d = await r.json();
    const hits = (d && d.hits && d.hits.hits) || [];
    const fonte = hits.length ? hits[0]._source || {} : null;
    return {
      existe: hits.length > 0,
      tribunal: fonte && fonte.tribunal ? textoCurto(fonte.tribunal, 10) : alias.toUpperCase(),
      classe: fonte && fonte.classe && fonte.classe.nome ? textoCurto(fonte.classe.nome, 80) : null,
      orgao: fonte && fonte.orgaoJulgador && fonte.orgaoJulgador.nome ? textoCurto(fonte.orgaoJulgador.nome, 120) : null,
    };
  } catch (e) {
    return null;
  }
}
async function conferirCitacoes(corpo) {
  const citacoes = citacoesDoPedido(corpo);
  const resultados = {};
  citacoes.forEach((c) => { resultados[c.id] = { encontrados: [], cobertura: null }; });
  const ligados = tribunaisComSentencas();
  const tarefas = [];
  // Periodo coberto e contagens vem das proprias bases (mesmas opcoes da tela, guardadas por 1 hora).
  let bases = null;
  try { bases = citacoes.length ? await basesDaCobertura(citacoes) : null; } catch (e) { bases = null; }

  // 1) Numeros CNJ: uma consulta por banco, com todos os numeros e tribunais daquele banco.
  const cnjs = citacoes.filter((c) => c.tipo === 'cnj');
  cnjs.forEach((c) => { resultados[c.id].cobertura = c.tribunal === 'TST' ? { tipo: 'fora', texto: 'O banco não tem os acórdãos do TST (só súmulas, OJs e temas). Confira no site do TST.' } : coberturaCnj(c.digitos, bases); });
  const tribunaisCnj = {};
  cnjs.forEach((c) => {
    if (c.tribunal === 'TST') return;
    (BASES_DO_CNJ[c.digitos.charAt(13) + '.' + c.digitos.slice(14, 16)] || (c.digitos.charAt(13) === '4' ? ['TNU'] : []))
      .filter((t) => ligados.indexOf(t) !== -1).forEach((t) => { (tribunaisCnj[t] = tribunaisCnj[t] || {})[c.numero] = true; });
  });
  const tribs = Object.keys(tribunaisCnj);
  if (tribs.length) {
    tarefas.push(consultarPorBanco(tribs, (g) => {
      const numeros = {};
      g.tribunais.forEach((t) => Object.keys(tribunaisCnj[t]).forEach((n) => { numeros[n] = true; }));
      return consultar('SELECT ' + COLUNAS_ACORDAO + ' FROM acordao a WHERE a.tribunal = ANY($1::text[]) AND a.numero_processo = ANY($2::text[]) LIMIT 200',
        ['{' + g.tribunais.join(',') + '}', '{' + Object.keys(numeros).join(',') + '}'], g.url);
    }).then((linhas) => {
      linhas.forEach((l) => {
        const a = montarAcordao(l);
        cnjs.forEach((c) => {
          if (c.numero === l.numero_processo && resultados[c.id].encontrados.length < MAX_ENCONTRADOS) resultados[c.id].encontrados.push({ tipo: 'acordao', via: 'numero', julgado: a });
        });
      });
    }));
  }

  // 2) Classe + numero dos superiores: STJ (acordaos dos ultimos 12 meses) e STF (acoes de controle).
  const classes = citacoes.filter((c) => c.tipo === 'classe');
  classes.forEach((c) => {
    resultados[c.id].cobertura = c.tribunal === 'STJ'
      ? coberturaStj(bases)
      : CONTROLE_STF.indexOf(c.base) !== -1
        ? { tipo: 'total', texto: 'O banco tem as ações de controle de constitucionalidade do STF (ADI, ADC, ADO, ADPF) e não achou este número.' }
        : { tipo: 'fora', texto: 'Do STF o banco tem só os temas de repercussão geral (com o processo paradigma), as súmulas e as ações de controle. Confira no site do STF.' };
  });
  const doStj = classes.filter((c) => c.tribunal === 'STJ');
  if (doStj.length) {
    tarefas.push(consultar('SELECT ' + COLUNAS_ACORDAO + " FROM acordao a WHERE a.tribunal = 'STJ' AND a.numero_processo = ANY($1::text[]) LIMIT 200",
      ['{' + doStj.map((c) => c.numero).join(',') + '}'], urlDoTribunal('STJ')).then((linhas) => {
      linhas.forEach((l) => {
        const a = montarAcordao(l);
        doStj.forEach((c) => {
          if (c.numero === l.numero_processo && resultados[c.id].encontrados.length < MAX_ENCONTRADOS) resultados[c.id].encontrados.push({ tipo: 'acordao', via: 'numero', julgado: a });
        });
      });
    }));
  }

  // 3) Precedentes pelo numero (sumula, tema, OJ, PN, IRDR, IAC) e acoes de controle do STF.
  const precs = citacoes.filter((c) => c.tipo === 'precedente');
  precs.forEach((c) => { resultados[c.id].cobertura = coberturaPrecedente(c.tribunal, c.especie, bases); });
  const doStf = classes.filter((c) => c.tribunal === 'STF' && CONTROLE_STF.indexOf(c.base) !== -1);
  if (precs.length || doStf.length) {
    const params = [];
    const ou = [];
    const condicao = (tribunal, especies, numero) => {
      const partes = [];
      params.push(numero); partes.push('p.numero = $' + params.length);
      if (tribunal) { params.push(tribunal); partes.push('p.tribunal = $' + params.length); }
      if (especies.length === 1 && especies[0] === 'OJ*') partes.push("p.especie LIKE 'OJ-%'");
      else if (especies.length) { params.push('{' + especies.join(',') + '}'); partes.push('p.especie = ANY($' + params.length + '::text[])'); }
      ou.push('(' + partes.join(' AND ') + ')');
    };
    precs.forEach((c) => {
      const codigo = c.tribunal ? CODIGO_DO_PRECEDENTE[c.tribunal] : null;
      if (c.tribunal && !codigo) return;
      condicao(codigo, c.especie === 'TEMA' ? ESPECIES_TEMA : [c.especie], c.numero);
    });
    doStf.forEach((c) => condicao('STF', [c.base], c.numero));
    if (ou.length) {
      tarefas.push(consultar('SELECT p.id, p.tribunal, p.especie, p.numero, p.questao, p.tese, p.situacao, p.orgao_julgador, ' +
        'p.data_julgamento, p.atualizado_em, p.url_fonte, p.extras FROM precedente p WHERE ' + ou.join(' OR ') + ' LIMIT 300', params).then((linhas) => {
        linhas.forEach((l) => {
          const p = montarPrecedente(l);
          precs.forEach((c) => {
            const codigo = c.tribunal ? CODIGO_DO_PRECEDENTE[c.tribunal] : null;
            const especieOk = c.especie === 'TEMA' ? ESPECIES_TEMA.indexOf(l.especie) !== -1 : c.especie === 'OJ*' ? /^OJ-/.test(l.especie) : c.especie === l.especie;
            if (l.numero === c.numero && especieOk && (!codigo || codigo === l.tribunal) && resultados[c.id].encontrados.length < MAX_ENCONTRADOS) {
              resultados[c.id].encontrados.push({ tipo: 'precedente', via: 'numero', julgado: p });
            }
          });
          doStf.forEach((c) => {
            if (l.tribunal === 'STF' && l.especie === c.base && l.numero === c.numero) resultados[c.id].encontrados.push({ tipo: 'precedente', via: 'numero', julgado: p });
          });
        });
      }));
    }
  }

  // 4) Processo paradigma de tema (STF RE/ARE, STJ REsp, CNJ da TNU/IRDR): conta como achado do numero.
  const paraParadigma = cnjs.map((c) => ({ c, d: c.digitos })).concat(classes.map((c) => ({ c, d: c.numero })));
  if (paraParadigma.length) {
    tarefas.push(precedentesPorParadigma(Array.from(new Set(paraParadigma.map((x) => x.d)))).then((linhas) => {
      linhas.forEach((l) => {
        const p = montarPrecedente(l);
        paraParadigma.forEach((x) => {
          const tribunalOk = x.c.tipo !== 'classe' || (x.c.tribunal === 'STF' ? l.tribunal === 'STF' : l.tribunal === 'STJ');
          if (l.proc === x.d && tribunalOk && resultados[x.c.id].encontrados.length < MAX_ENCONTRADOS) resultados[x.c.id].encontrados.push({ tipo: 'precedente', via: 'paradigma', julgado: p });
        });
      });
    }));
  }

  await Promise.all(tarefas);

  // 5) DataJud (opcional): numero CNJ que o banco nao tem.
  const semAchado = cnjs.filter((c) => !resultados[c.id].encontrados.some((e) => e.via === 'numero')).slice(0, MAX_DATAJUD);
  if (process.env.DATAJUD_API_KEY && semAchado.length) {
    const respostas = await Promise.all(semAchado.map((c) => existeNoDatajud(c.digitos)));
    semAchado.forEach((c, i) => { if (respostas[i]) resultados[c.id].datajud = respostas[i]; });
  }
  return { resultados, datajud_ligado: !!process.env.DATAJUD_API_KEY };
}

// Erro de digitacao: quando a pesquisa nao acha nada, ou so acha pela busca ampliada (faltou alguma palavra), e alguma
// palavra nao existe nas ementas do banco, refaz com a palavra corrigida. Fica com a corrigida se ela achar julgados e,
// quando a original ja tinha achado pela busca ampliada, se achar sem precisar ampliar. A tela avisa da troca.
function foiAmpliada(r) {
  return !!(r && (r.ampliada || (r.precedentes && r.precedentes.ampliada) || (Array.isArray(r.acordaos) && r.acordaos.some((x) => x && x.ampliada))));
}
async function comCorrecao(query, pesquisar) {
  const r = await pesquisar(query);
  if (!r || query.exata === '1' || !query.q || (r.total && !foiAmpliada(r))) return r;
  const novo = corretorJuris.corrigir(String(query.q).trim().slice(0, MAX_TERMO));
  if (!novo) return r;
  const r2 = await pesquisar(Object.assign({}, query, { q: novo }));
  if (!r2 || !r2.total || (r.total && foiAmpliada(r2))) return r;
  return Object.assign(r2, { corrigido: { de: String(query.q).trim().slice(0, MAX_TERMO), para: novo } });
}

const handler = async (req, res) => {
  const query = req.query || {};
  const ehPeca = req.method === 'POST' && query.acao === 'peca';
  const ehConferir = req.method === 'POST' && query.acao === 'conferir';
  if (req.method !== 'GET' && !ehPeca && !ehConferir) { res.status(405).json({ erro: 'Metodo nao permitido.' }); return; }
  if (!process.env.DASHBOARD_SECRET) { res.status(500).json({ erro: 'Configuracao ausente no servidor.' }); return; }
  if (!process.env.JURIS_LEITURA_URL) { res.status(503).json({ erro: 'A pesquisa de jurisprudência ainda não foi ligada.' }); return; }

  const token = obterToken(req);
  if (!token) { res.status(401).json({ erro: 'Sessao ausente. Faca login novamente.' }); return; }
  try {
    if (!(await sessaoValida(token))) { res.status(401).json({ erro: 'Sessao expirada. Faca login novamente.' }); return; }
  } catch (e) {
    res.status(502).json({ erro: 'Erro de conexao ao conferir a sessao.' });
    return;
  }

  try {
    if (ehPeca || ehConferir) {
      let corpo = req.body;
      if (typeof corpo === 'string') { try { corpo = JSON.parse(corpo); } catch (e) { corpo = null; } }
      if (!corpo || typeof corpo !== 'object') { res.status(400).json({ erro: 'Pedido inválido.' }); return; }
      res.status(200).json(ehConferir ? await conferirCitacoes(corpo) : await buscarPeca(corpo));
      return;
    }
    if (query.acao === 'opcoes') { res.status(200).json(await opcoes()); return; }
    if (query.acao === 'contagem') { res.status(200).json(await comCorrecao(query, contarTodas)); return; }
    if (query.acao === 'jurimetria') { res.status(200).json(await jurimetria(query)); return; }
    if (query.acao === 'exito') { res.status(200).json(await exito().chanceDeExito(query)); return; }
    res.status(200).json(query.base === 'acordaos' ? await comPosteriores(await comCorrecao(query, buscarAcordaos)) : await comCorrecao(query, buscar));
  } catch (e) {
    res.status(502).json({ erro: 'Não foi possível consultar a jurisprudência agora. Tente de novo.' });
  }
};

// ---------- Decisao posterior no mesmo processo (02/01/2027) ----------
// Um acordao ou sentenca pode ter sido mudado depois (embargos, agravo, recurso a TNU, apelacao da sentenca). Para os
// resultados da pagina, procura no banco decisoes do MESMO processo publicadas DEPOIS: pelo numero CNJ (TJAP, TRT8,
// TRF1, TR PA/AP, TNU e sentencas) ou, no STJ, pelo numero de registro. So o que esta no banco: STJ e TST nao guardam o
// numero CNJ de origem, entao um acordao do TJAP reformado no STJ nao aparece. A tela avisa e manda conferir.
const DESTINOS_POSTERIORES = {
  TJAPS: ['TJAP'], TRT8S: ['TRT8'], TRF1S: ['TRF1', 'TRPAAP', 'TNU'],
  TJAP: ['TJAP'], TRT8: ['TRT8'], TRF1: ['TRF1'], TRPAAP: ['TRPAAP', 'TNU'], TNU: ['TNU'], STJ: ['STJ'],
};
const MAX_POSTERIORES = 3;
const COLUNAS_POSTERIOR = 'a.tribunal, a.id_fonte, a.classe, a.numero_processo, a.numero_registro, a.orgao_julgador, ' +
  'a.data_julgamento, a.data_publicacao, a.url_inteiro_teor, a.resultado';

function dataDaDecisao(a) { return String(a.data_publicacao || a.data_julgamento || '').slice(0, 10); }
function chaveDoProcesso(tribunal, numero, registro) {
  if (tribunal === 'STJ') return /^\d{12}$/.test(String(registro || '')) ? 'STJ|' + registro : null;
  return /^\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}$/.test(String(numero || '')) ? 'CNJ|' + numero : null;
}

async function anexarPosteriores(itens) {
  const lista = (itens || []).filter((i) => i && DESTINOS_POSTERIORES[i.tribunal] && chaveDoProcesso(i.tribunal, i.numero, i.registro));
  if (!lista.length) return itens;
  const ligadas = tribunaisComSentencas();
  const destinos = [];
  lista.forEach((i) => DESTINOS_POSTERIORES[i.tribunal].forEach((t) => { if (ligadas.indexOf(t) !== -1 && destinos.indexOf(t) === -1) destinos.push(t); }));
  const numeros = [...new Set(lista.filter((i) => i.tribunal !== 'STJ').map((i) => i.numero))];
  const registros = [...new Set(lista.filter((i) => i.tribunal === 'STJ').map((i) => i.registro))];
  const linhas = await consultarPorBanco(destinos, (g) => {
    const cnj = g.tribunais.filter((t) => t !== 'STJ');
    const partes = [];
    const params = [];
    if (cnj.length && numeros.length) {
      params.push(cnj, numeros);
      partes.push('SELECT ' + COLUNAS_POSTERIOR + ' FROM acordao a WHERE a.tribunal = ANY($1::text[]) AND a.numero_processo = ANY($2::text[])');
    }
    if (g.tribunais.indexOf('STJ') !== -1 && registros.length) {
      params.push(registros);
      partes.push('SELECT ' + COLUNAS_POSTERIOR + " FROM acordao a WHERE a.tribunal = 'STJ' AND a.numero_registro = ANY($" + params.length + '::text[])');
    }
    if (!partes.length) return Promise.resolve([]);
    return consultar('SELECT * FROM (' + partes.map((x) => '(' + x + ')').join(' UNION ALL ') + ') p LIMIT 400', params, g.url);
  });
  const porChave = new Map();
  linhas.forEach((l) => {
    const k = chaveDoProcesso(l.tribunal, l.numero_processo, l.numero_registro);
    if (!k) return;
    if (!porChave.has(k)) porChave.set(k, []);
    porChave.get(k).push(l);
  });
  lista.forEach((i) => {
    const k = chaveDoProcesso(i.tribunal, i.numero, i.registro);
    const data = dataDaDecisao(i);
    const alvos = DESTINOS_POSTERIORES[i.tribunal];
    if (!data) return;
    const vistos = new Set();
    const depois = (porChave.get(k) || [])
      .filter((l) => alvos.indexOf(l.tribunal) !== -1 && l.tribunal + ':' + l.id_fonte !== i.id && dataDaDecisao(l) > data)
      .sort((x, y) => (dataDaDecisao(x) < dataDaDecisao(y) ? -1 : dataDaDecisao(x) > dataDaDecisao(y) ? 1 : 0))
      .map(montarAcordao)
      .filter((m) => { const c = m.tribunal + '|' + m.classe + '|' + dataDaDecisao(m); if (vistos.has(c)) return false; vistos.add(c); return true; });
    if (!depois.length) return;
    i.posteriores = depois.slice(-MAX_POSTERIORES).map((m) => ({
      id: m.id, tribunal: m.tribunal, sigla: m.sigla, classe: m.classe, orgao_julgador: m.orgao_julgador,
      data: dataDaDecisao(m), resultado: m.resultado, resultado_nome: m.resultado_nome, link: m.link, link_nome: m.link_nome,
    }));
    i.posteriores_total = depois.length;
  });
  return itens;
}

// A pagina da pesquisa nunca falha por causa do aviso: sem resposta do banco, segue sem ele.
async function comPosteriores(resposta) {
  if (!resposta || !Array.isArray(resposta.resultados) || !resposta.resultados.length) return resposta;
  try { await anexarPosteriores(resposta.resultados); } catch (e) { resposta.posteriores_indisponivel = true; }
  return resposta;
}

// Um julgado inteiro pelo id que a pesquisa devolve: acordao "STJ:123" (tribunal + id da fonte) ou precedente "PREC:10587".
// Usado pelo conector da Claude (api/mcp.js) para ler a ementa completa depois de achar o julgado na lista.
async function lerJulgado(id) {
  const s = String(id || '').trim();
  const a = /^(STJ|TJAPS|TRT8S|TRF1S|TJAP|TNU|TRT8|TRF1|TRPAAP):([A-Za-z0-9._\/:-]{1,80})$/.exec(s);
  if (a) {
    const linhas = await consultar('SELECT ' + COLUNAS_ACORDAO + ' FROM acordao a WHERE a.tribunal = $1 AND a.id_fonte = $2 LIMIT 1', [a[1], a[2]], urlDoTribunal(a[1]));
    if (!linhas.length) return null;
    const julgado = montarAcordao(linhas[0]);
    try { await anexarPosteriores([julgado]); } catch (e) { /* o julgado vale sem o aviso */ }
    return { tipo: 'acordao', julgado };
  }
  const p = /^PREC:(\d{1,15})$/i.exec(s);
  if (p) {
    const linhas = await consultar(
      'SELECT p.id, p.tribunal, p.especie, p.numero, p.questao, p.tese, p.situacao, p.orgao_julgador, ' +
      'p.data_julgamento, p.atualizado_em, p.url_fonte, p.extras FROM precedente p WHERE p.id = $1 LIMIT 1', [p[1]]);
    return linhas.length ? { tipo: 'precedente', julgado: montarPrecedente(linhas[0]) } : null;
  }
  return null;
}

module.exports = handler;
// Pesquisa sem a conferencia da sessao do painel: so para quem ja conferiu o acesso de outro jeito (api/mcp.js, pela chave).
module.exports.pesquisa = { buscar, buscarAcordaos, contarTodas, lerJulgado, TRIBUNAIS, ESPECIES, TRIBUNAIS_ACORDAO, RESULTADOS, ORGAOS_TJAP, ORGAOS_TRT8, ORGAOS_TRF1, ORGAOS_TRPAAP, ORGAOS_ACORDAO };
module.exports._interno = { anexarPosteriores, comPosteriores, chaveDoProcesso, DESTINOS_POSTERIORES, saudeJuris, corretorJuris, comCorrecao, foiAmpliada, TRIBUNAL_DA_SAUDE, opcoes, conferirCitacoes, citacoesDoPedido, coberturaCnj, coberturaPrecedente, coberturaStj, periodoDaBase, aliasDatajud, jurimetria, juizValido, limparDatajud: () => tabelaDatajud.clear(), intervaloWilson, metricas, ordenarRanking, taxaAjustada, MIN_CASOS_JURIMETRIA, limparJurimetria: () => cacheJurimetria.clear(), consultar, urlDoTribunal, gruposPorBanco, buscarPeca, termosDaPeca, variantesDaTese, consultaDaTese, frequenciaDasPalavras, AREAS_PECA, resultadoPedido, RESULTADOS, contarTodas, dataValida, periodo, chaveRelator, relatoresDoTexto, relatorPedido, agruparRelatores, nomeLegivel, formatarProcesso, textoPuro, numeroPesquisado, enderecoSql, montarPrecedente, montarAcordao, processoPesquisado, processoCnj, classeCurta, linkAcordaoStj, linkPesquisaStj, linkProcessoTrt8, ementaTrt8, limparCache: () => { sessoesValidas.clear(); opcoesEmCache = null; } };
