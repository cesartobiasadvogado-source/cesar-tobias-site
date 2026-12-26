// Aba Noticias do painel: noticias do direito (previdenciario e trabalhista) gravadas pela funcao coletora de Sao Paulo
// no banco "VERO Jurisprudencia" (tabelas noticia e noticia_fonte). So leitura, com o mesmo usuario leitor_juris da
// Jurisprudencia. O Lambda so confere a sessao (painel_sessao_valida: qualquer usuario logado, sem exigir permissao);
// nenhum dado de noticia passa por ele e o banco de clientes nao e tocado.
const { fetchLambda, BASE_LAMBDA } = require('./_lambda.js');
const { consultar, enderecoSql } = require('./jurisprudencia.js')._interno;

const POR_PAGINA = 20;
const MAX_PAGINA = 100;
const MAX_TERMO = 200;
const MAX_DESTAQUES = 5;
const DIAS_DESTAQUE = 7;
const VALIDADE_SESSAO_MS = 5 * 60 * 1000;
const FUSO = "'America/Belem'";
const AREAS = ['previdenciario', 'trabalhista'];
const PERIODOS = { 1: 1, 7: 7, 30: 30, 90: 90 };
const FONTES = {
  stj: 'STJ', tst: 'TST', trt8: 'TRT8', cnj: 'CNJ', inss: 'INSS', previdencia: 'Ministério da Previdência',
  trabalho: 'Ministério do Trabalho', camara: 'Câmara dos Deputados', senado: 'Senado Federal',
  agenciabrasil: 'Agência Brasil', ibdp: 'IBDP', conjur: 'ConJur',
};
const nomeFonte = (f) => (Object.prototype.hasOwnProperty.call(FONTES, f) ? FONTES[f] : String(f || '').toUpperCase());

const sessoesValidas = new Map(); // token -> validade (ms); so vive enquanto a funcao estiver "quente"

function obterToken(req) {
  const auth = (req.headers && req.headers['authorization']) || '';
  return auth.indexOf('Bearer ') === 0 ? auth.slice(7).trim() : '';
}

async function sessaoValida(token) {
  const agora = Date.now();
  if ((sessoesValidas.get(token) || 0) > agora) return true;
  const resposta = await fetchLambda(BASE_LAMBDA + '?action=painel_sessao_valida&token=' + encodeURIComponent(token));
  const dados = await resposta.json().catch(() => null);
  if (resposta.status !== 200 || !dados || dados.ok !== true) {
    sessoesValidas.delete(token);
    if (resposta.status >= 500) throw new Error('sessao_indisponivel');
    return false;
  }
  if (sessoesValidas.size > 500) sessoesValidas.clear();
  sessoesValidas.set(token, agora + VALIDADE_SESSAO_MS);
  return true;
}

const COLUNAS = "n.id, n.titulo, n.resumo, n.link, n.fonte, array_to_string(n.fontes, ',') AS fontes, " +
  "array_to_string(n.areas, ',') AS areas, n.prioridade, n.motivo, n.tem_hora, " +
  'to_char(n.publicado_em AT TIME ZONE ' + FUSO + ", 'YYYY-MM-DD\"T\"HH24:MI') AS publicado_em";

// Mesma ordem de destaques() em jurisprudencia/noticias_regras.py: nivel, numero de fontes, dia, Amapa/TRT8/TRF1, hora.
// Prioridade 1 (baixa) nunca entra: em dia fraco vem menos de 5.
const SQL_DESTAQUES = 'SELECT ' + COLUNAS + ' FROM noticia n WHERE n.prioridade >= 2 ' +
  'AND ($1::text IS NULL OR $1 = ANY(n.areas)) AND n.publicado_em >= now() - make_interval(days => ' + DIAS_DESTAQUE + ') ' +
  'ORDER BY n.prioridade DESC, cardinality(n.fontes) DESC, (n.publicado_em AT TIME ZONE ' + FUSO + ')::date DESC, ' +
  'n.regional DESC, n.publicado_em DESC, n.id DESC LIMIT ' + MAX_DESTAQUES;

const SQL_LISTA = 'SELECT ' + COLUNAS + ' FROM noticia n WHERE ($1::text IS NULL OR $1 = ANY(n.areas)) ' +
  "AND ($2::text IS NULL OR n.busca @@ websearch_to_tsquery('portuguese', public.f_unaccent($2))) " +
  'AND ($3::text IS NULL OR $3 = ANY(n.fontes)) AND n.publicado_em >= now() - make_interval(days => $4::int) ' +
  // uma a mais que a pagina: diz se ha proxima sem contar tudo
  'ORDER BY n.publicado_em DESC, n.id DESC LIMIT ' + (POR_PAGINA + 1) + ' OFFSET $5::int';

const SQL_FONTES = 'SELECT f.fonte, f.nome, f.erro, f.falhas_seguidas, ' +
  'to_char(f.ultima_tentativa AT TIME ZONE ' + FUSO + ", 'YYYY-MM-DD\"T\"HH24:MI') AS ultima_tentativa, " +
  'to_char(f.ultima_ok AT TIME ZONE ' + FUSO + ", 'YYYY-MM-DD\"T\"HH24:MI') AS ultima_ok, " +
  "(f.ultima_tentativa < now() - interval '26 hours') AS atrasada FROM noticia_fonte f ORDER BY f.nome, f.fonte";

const verdadeiro = (v) => v === true || v === 't' || v === 'true';
const lista = (v) => String(v || '').split(',').filter(Boolean);

function montar(l) {
  return {
    id: String(l.id), titulo: String(l.titulo || ''), resumo: String(l.resumo || ''),
    link: /^https:\/\/[^\s"'<>\\`]+$/.test(String(l.link || '')) ? l.link : null,
    fonte: nomeFonte(l.fonte), fontes: lista(l.fontes).map(nomeFonte),
    areas: lista(l.areas).filter((a) => AREAS.indexOf(a) !== -1),
    prioridade: Number(l.prioridade) || 1, motivo: String(l.motivo || ''),
    publicado_em: l.publicado_em || null, tem_hora: verdadeiro(l.tem_hora),
  };
}

function lerPedido(query) {
  const q = String(query.q || '').replace(/\u0000/g, '').trim().slice(0, MAX_TERMO);
  const fonte = String(query.fonte || '');
  const pagina = parseInt(query.pagina, 10);
  return {
    area: AREAS.indexOf(String(query.area || '')) !== -1 ? String(query.area) : null,
    q: q || null,
    fonte: Object.prototype.hasOwnProperty.call(FONTES, fonte) ? fonte : null,
    dias: Object.prototype.hasOwnProperty.call(PERIODOS, String(query.periodo || '')) ? PERIODOS[query.periodo] : 90,
    pagina: pagina >= 1 && pagina <= MAX_PAGINA ? pagina : 1,
  };
}

async function buscar(query) {
  const p = lerPedido(query);
  const params = [p.area, p.q, p.fonte, String(p.dias), String((p.pagina - 1) * POR_PAGINA)];
  // Destaques e situacao das fontes so na abertura: quem pesquisa ou pagina quer a lista.
  const abertura = p.pagina === 1 && !p.q && !p.fonte && p.dias === 90;
  const [linhas, destaques, fontes] = await Promise.all([
    consultar(SQL_LISTA, params),
    abertura ? consultar(SQL_DESTAQUES, [p.area]) : [],
    p.pagina === 1 ? consultar(SQL_FONTES, []) : [],
  ]);
  return {
    pagina: p.pagina, tem_mais: linhas.length > POR_PAGINA && p.pagina < MAX_PAGINA,
    resultados: linhas.slice(0, POR_PAGINA).map(montar), destaques: destaques.map(montar),
    fontes: fontes.map((f) => ({ fonte: f.fonte, nome: f.nome, erro: f.erro ? String(f.erro).slice(0, 200) : null,
      falhas_seguidas: Number(f.falhas_seguidas) || 0, ultima_tentativa: f.ultima_tentativa, ultima_ok: f.ultima_ok, atrasada: verdadeiro(f.atrasada) })),
  };
}

module.exports = async (req, res) => {
  if (req.method !== 'GET') { res.status(405).json({ erro: 'Metodo nao permitido.' }); return; }
  if (!process.env.DASHBOARD_SECRET) { res.status(500).json({ erro: 'Configuracao ausente no servidor.' }); return; }
  if (!process.env.JURIS_LEITURA_URL) { res.status(503).json({ erro: 'As notícias ainda não foram ligadas.' }); return; }
  const token = obterToken(req);
  if (!token) { res.status(401).json({ erro: 'Sessão ausente. Faça login novamente.' }); return; }
  try {
    if (!(await sessaoValida(token))) { res.status(401).json({ erro: 'Sessão expirada. Faça login novamente.' }); return; }
  } catch (e) {
    res.status(502).json({ erro: 'Erro de conexão ao conferir a sessão.' });
    return;
  }
  try {
    res.status(200).json(await buscar(req.query || {}));
  } catch (e) {
    res.status(502).json({ erro: 'Não foi possível carregar as notícias agora. Tente de novo.' });
  }
};
module.exports._interno = { lerPedido, montar, buscar, SQL_LISTA, SQL_DESTAQUES, SQL_FONTES, enderecoSql, limparCache: () => sessoesValidas.clear() };
