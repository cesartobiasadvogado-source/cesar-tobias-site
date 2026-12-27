// Como as palavras digitadas viram a pesquisa no banco de jurisprudencia (dez/2026).
// Tres coisas que o websearch_to_tsquery sozinho nao faz:
// 1. Sinonimos juridicos: "benefício de prestação continuada" tambem procura "benefício assistencial", "LOAS" e
//    "BPC"; "cartão de ponto" tambem "registro de jornada" etc. (lista SINONIMOS abaixo; acrescentar e so editar).
// 2. Singular e plural: o radical do portugues muda com o plural nas palavras sem acento ("emprestimo" -> 'emprestim',
//    "emprestimos" -> 'emprest'), entao "empréstimos" nao achava "empréstimo". Cada palavra procura as duas formas.
// 3. Segunda tentativa: quando nada tem todas as palavras, a busca aceita os julgados que tem quase todas (uma a
//    menos, depois duas a menos...), nunca menos da metade nem menos de 2, e a tela avisa.
// Quem digita a sintaxe de pesquisa (aspas, OR, -palavra) continua com o websearch_to_tsquery puro, como antes:
// o advogado pediu exatamente aquilo.
// Nada aqui toca o banco: so monta o texto SQL (com parametros) que o api/jurisprudencia.js manda.

// Grupos de expressoes equivalentes. Basta uma delas aparecer na pesquisa para o grupo inteiro valer como
// "uma ou outra". Cada expressao e comparada sem acento, sem palavras vazias ("de", "da") e sem plural.
// Cuidado ao acrescentar: so o que e equivalente de verdade (palavra larga demais traz julgado fora do tema).
const SINONIMOS = [
  // Previdenciario e assistencial
  ['benefício de prestação continuada', 'benefício assistencial', 'amparo assistencial', 'amparo social', 'LOAS', 'BPC'],
  ['pessoa com deficiência', 'portador de deficiência', 'pessoa portadora de deficiência'],
  ['miserabilidade', 'hipossuficiência econômica', 'vulnerabilidade socioeconômica'],
  ['auxílio-doença', 'auxílio doença', 'auxílio por incapacidade temporária'],
  ['aposentadoria por invalidez', 'aposentadoria por incapacidade permanente'],
  ['salário-maternidade', 'salário maternidade'],
  ['INSS', 'Instituto Nacional do Seguro Social'],
  ['aposentado', 'aposentada', 'aposentadoria', 'inativo', 'proventos'],
  // Tributario
  ['moléstia grave', 'doença grave'],
  ['IRPF', 'IRRF', 'imposto de renda'],
  ['repetição de indébito', 'repetição do indébito', 'restituição em dobro', 'devolução em dobro'],
  // Consumidor e bancario
  ['empréstimo consignado', 'crédito consignado', 'consignação em folha', 'desconto em folha'],
  ['RMC', 'reserva de margem consignável', 'cartão de crédito consignado'],
  ['dano moral', 'dano extrapatrimonial'],
  ['CDC', 'código de defesa do consumidor'],
  ['negativação', 'inscrição indevida', 'cadastro de inadimplentes', 'órgãos de proteção ao crédito'],
  ['plano de saúde', 'operadora de plano de saúde', 'seguro saúde'],
  ['CCB', 'cédula de crédito bancário'],
  // Familia
  ['exoneração de alimentos', 'exoneração da pensão alimentícia', 'exoneração de pensão', 'cancelamento de pensão alimentícia',
    'cancelamento dos alimentos'],
  // Trabalhista
  ['cartão de ponto', 'registro de jornada', 'controle de jornada', 'controle de ponto', 'folha de ponto',
    'controle de frequência', 'registro de horário'],
  ['horas extras', 'horas extraordinárias', 'sobrejornada', 'labor extraordinário'],
  ['vínculo empregatício', 'vínculo de emprego', 'relação de emprego'],
  ['CTPS', 'carteira de trabalho'],
  ['FGTS', 'fundo de garantia'],
  // Administrativo e processo
  ['TAF', 'teste de aptidão física', 'teste físico', 'exame de aptidão física'],
  ['tutela de urgência', 'tutela antecipada', 'antecipação de tutela'],
];

// Palavras vazias do dicionario 'portuguese' do Postgres (sem acento): o banco nao as indexa, entao nao contam como
// palavra da pesquisa (nem na segunda tentativa, nem para casar os sinonimos).
const VAZIAS = new Set(('a ao aos aquela aquelas aquele aqueles aquilo as ate com como da das de dela delas dele deles depois do dos e ' +
  'ela elas ele eles em entre era eram essa essas esse esses esta estas este estes eu foi for ha isso isto ja lhe lhes mais mas me ' +
  'mesmo meu meus minha minhas muito na nao nas nem no nos nossa nossas nosso nossos num numa o os ou para pela pelas pelo pelos por ' +
  'qual quando que quem se sem seu seus so sua suas tambem te tem teu teus tu tua tuas um uma voce voces vos').split(' '));

const MAX_PALAVRAS = 12;      // palavras da pesquisa que entram (o campo ja limita a 200 caracteres)
const MAX_COMBINACOES = 70;   // limite de "combinacoes de k palavras" de cada nivel da segunda tentativa

function semAcento(w) { return String(w || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }

// Tira pontuacao das pontas ("moral," -> "moral"); hifen e barra no meio ficam ("auxílio-doença", "1/4").
function palavrasDe(texto) {
  return String(texto || '').split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter(Boolean);
}
function vazia(w) { return VAZIAS.has(semAcento(w)); }

// "empréstimos" -> ["empréstimo"]; "valores" -> ["valor", "valore"]; "ações" -> ["ação"]; null se nao parece plural.
function singulares(w) {
  const l = String(w).toLowerCase();
  if (l.length < 4 || /\d/.test(l)) return null;
  if (/[õã]es$/.test(l)) return [l.slice(0, -3) + 'ão'];
  if (/oes$/.test(l)) return [l.slice(0, -3) + 'ao'];
  if (l.length >= 5 && /ais$/.test(l)) return [l.slice(0, -3) + 'al'];
  if (l.length >= 6 && /[eé]is$/.test(l)) return [l.slice(0, -3) + 'el'];
  if (l.length >= 5 && /[rz]es$/.test(l)) return [l.slice(0, -2), l.slice(0, -1)];
  if (/ns$/.test(l)) return [l.slice(0, -2) + 'm'];
  if (/[aeo]s$/.test(l)) return [l.slice(0, -1)];
  return null;
}
// "empréstimo" -> ["empréstimos"]; "ação" -> ["ações"]; "moral" -> ["morais"]; "valor" -> ["valores"].
function plurais(w) {
  const l = String(w).toLowerCase();
  if (l.length < 4 || /\d/.test(l)) return [];
  if (/ão$/.test(l)) return [l.slice(0, -2) + 'ões'];
  if (/al$/.test(l)) return [l.slice(0, -2) + 'ais'];
  if (/el$/.test(l)) return [l.slice(0, -2) + 'eis'];
  if (/[rz]$/.test(l)) return [l + 'es'];
  if (/m$/.test(l)) return [l.slice(0, -1) + 'ns'];
  if (/[aeiouáéíóúâêô]$/.test(l)) return [l + 's'];
  return [];
}
// A palavra e a outra forma (singular ou plural), sem repetir.
// Sigla em maiusculas ("LOAS", "INSS") fica como esta: "LOA" seria outra coisa.
function formas(w) {
  const sigla = /^[A-Z]{2,6}$/.test(String(w));
  const outras = sigla ? [] : (singulares(w) || plurais(w));
  const vistas = {};
  return [w].concat(outras).filter((f) => { const k = semAcento(f); if (vistas[k]) return false; vistas[k] = true; return true; });
}
// Chave para comparar a pesquisa com o dicionario: sem acento e no singular.
function chave(w) { const s = singulares(w); return semAcento(s ? s[0] : w); }

// Cada expressao do dicionario: as palavras (sem as vazias) e as chaves delas.
const GRUPOS = SINONIMOS.map((grupo) => grupo.map((exp) => {
  const palavras = palavrasDe(exp).filter((w) => !vazia(w));
  return { texto: exp, palavras, chaves: palavras.map(chave) };
}));

// Uma "unidade" da pesquisa e o que precisa aparecer no julgado: uma palavra (em qualquer das formas) ou um grupo de
// sinonimos (qualquer das expressoes, cada palavra dela em qualquer das formas).
// Formato: { alternativas: [ [ [formas da 1a palavra], [formas da 2a] ], ... ], rotulo, sinonimos? }
function unidadePalavra(w) { return { rotulo: w, alternativas: [[formas(w)]] }; }
function unidadeGrupo(grupo, digitado) {
  return {
    rotulo: digitado.texto,
    sinonimos: grupo.filter((e) => e !== digitado).map((e) => e.texto),
    alternativas: grupo.map((e) => e.palavras.map(formas)),
  };
}

// Pesquisa com a sintaxe do websearch (aspas, OR, -palavra): fica como o advogado escreveu.
function temSintaxe(termo) {
  return /["“”]/.test(termo) || /(^|\s)-\S/.test(termo) || /(^|\s)or(\s|$)/i.test(termo);
}

// O plano da pesquisa: { websearch: true } (sintaxe, ou nenhuma palavra util) ou { unidades: [...] }.
function planoDaBusca(termo) {
  const t = String(termo || '').trim();
  if (!t || temSintaxe(t)) return { websearch: true };
  const palavras = palavrasDe(t).filter((w) => !vazia(w)).slice(0, MAX_PALAVRAS);
  if (!palavras.length) return { websearch: true };
  const chaves = palavras.map(chave);
  const unidades = [];
  const usados = {};
  let i = 0;
  while (i < palavras.length) {
    // A expressao mais longa do dicionario que comeca aqui.
    let melhor = null;
    GRUPOS.forEach((grupo, g) => {
      grupo.forEach((e) => {
        const n = e.chaves.length;
        if (!n || (melhor && melhor.n >= n) || i + n > chaves.length) return;
        for (let k = 0; k < n; k++) if (e.chaves[k] !== chaves[i + k]) return;
        melhor = { g, n, e };
      });
    });
    if (melhor && !usados[melhor.g]) {
      usados[melhor.g] = true;
      unidades.push(unidadeGrupo(GRUPOS[melhor.g], melhor.e));
      i += melhor.n;
    } else if (melhor) {
      i += melhor.n; // o mesmo grupo duas vezes ("BPC LOAS"): ja esta na pesquisa
    } else {
      unidades.push(unidadePalavra(palavras[i]));
      i += 1;
    }
  }
  return { unidades };
}

// Niveis da segunda tentativa: quantas unidades exigir, de n-1 para baixo, nunca menos da metade nem menos de 2.
function combinacoes(n, k) { let r = 1; for (let i = 1; i <= k; i++) r = r * (n - k + i) / i; return Math.round(r); }
function niveis(plano) {
  if (!plano || plano.websearch) return [];
  const n = plano.unidades.length;
  const lista = [];
  for (let k = n - 1; k >= Math.max(2, Math.ceil(n / 2)); k--) {
    if (combinacoes(n, k) > MAX_COMBINACOES) break;
    lista.push(k);
  }
  return lista;
}

function subconjuntos(n, k) {
  const saida = [];
  const atual = [];
  (function rec(inicio) {
    if (atual.length === k) { saida.push(atual.slice()); return; }
    for (let i = inicio; i <= n - (k - atual.length); i++) { atual.push(i); rec(i + 1); atual.pop(); }
  })(0);
  return saida;
}

// Cada unidade da pesquisa vira uma expressao tsquery (OU entre os sinonimos e as formas; E entre as palavras de
// uma expressao). Cada forma de palavra vira um parametro ($n), repetido se a mesma forma aparecer de novo.
function sqlDasUnidades(plano, params) {
  const indices = {};
  const param = (f) => {
    const k = semAcento(f);
    if (!indices[k]) { params.push(f); indices[k] = params.length; }
    return "plainto_tsquery('portuguese', public.f_unaccent($" + indices[k] + '))';
  };
  return plano.unidades.map((u) => ou(u.alternativas.map((alt) => e(alt.map((fs) => ou(fs.map(param)))))));
}
function ou(lista) { return lista.length === 1 ? lista[0] : '(' + lista.join(' || ') + ')'; }
function e(lista) { return lista.length === 1 ? lista[0] : '(' + lista.join(' && ') + ')'; }
// "Pelo menos k das n unidades", com as unidades pelo nome (u1, u2...): OU de todas as combinacoes de k delas.
function combinado(n, k, prefixo) {
  const nomes = Array.from({ length: n }, (x, i) => (prefixo || '') + 'u' + (i + 1));
  if (!k || k >= n) return e(nomes);
  return subconjuntos(n, k).map((c) => e(c.map((i) => nomes[i]))).join(' || ');
}
// Subconsulta com as unidades calculadas uma vez: SELECT e1 AS u1, e2 AS u2...
function sqlNomeadas(unidades) {
  return '(SELECT ' + unidades.map((x, i) => x + ' AS u' + (i + 1)).join(', ') + ')';
}

// Expressao SQL (tsquery) da pesquisa, para usar com @@. exigidas = null: todas as unidades; senao, pelo menos
// "exigidas" delas (OU das combinacoes, com as unidades escritas de novo em cada uma).
// Fica "solta" (sem subconsulta) de proposito: assim o planejador do Postgres calcula a pesquisa ao planejar e estima
// quantos acordaos ela acha. Dentro de uma subconsulta ele nao estima, e numa base grande (TRT8, 97 mil) chegou a
// ler a tabela inteira recalculando o texto de cada acordao, ate estourar o tempo (conferido em 27/12/2026).
function sqlTsquery(termo, params, exigidas, plano) {
  const p = plano || planoDaBusca(termo);
  if (p.websearch) {
    params.push(String(termo || ''));
    return "websearch_to_tsquery('portuguese', public.f_unaccent($" + params.length + '))';
  }
  const unidades = sqlDasUnidades(p, params);
  const n = unidades.length;
  if (n === 1 || !exigidas || exigidas >= n) return e(unidades);
  return '(' + subconjuntos(n, exigidas).map((c) => e(c.map((i) => unidades[i]))).join(' || ') + ')';
}

// Para os precedentes (vetor gravado na tabela, conferir cada unidade e barato): uma linha com as unidades (u1...un)
// e a pesquisa "pelo menos k" (q), para usar no FROM. sqlAchadas conta quantas unidades cada julgado tem.
function sqlUnidadesNoFrom(plano, params, exigidas) {
  const unidades = sqlDasUnidades(plano, params);
  return '(SELECT u.*, ' + combinado(unidades.length, exigidas, 'u.') + ' AS q FROM ' + sqlNomeadas(unidades) + ' u)';
}
// Unidade vazia (palavra que o banco nao indexa) conta como achada, como no E do tsquery.
function sqlAchadas(plano, vetor, alias) {
  return '(' + plano.unidades.map((x, i) => '(numnode(' + alias + '.u' + (i + 1) + ') = 0 OR ' + vetor + ' @@ ' + alias + '.u' + (i + 1) + ')::int').join(' + ') + ')';
}

// Para a tela e o conector: os sinonimos usados ("benefício de prestação continuada: benefício assistencial, LOAS...").
function sinonimosUsados(plano) {
  if (!plano || plano.websearch) return [];
  return plano.unidades.filter((u) => u.sinonimos).map((u) => ({ digitado: u.rotulo, tambem: u.sinonimos }));
}
// Palavras extras para a tela destacar nos julgados (as dos sinonimos e as outras formas).
function palavrasParaDestacar(plano) {
  if (!plano || plano.websearch) return [];
  const lista = [];
  plano.unidades.forEach((u) => u.alternativas.forEach((alt) => alt.forEach((fs) => fs.forEach((f) => lista.push(f)))));
  const vistas = {};
  return lista.filter((f) => { const k = semAcento(f); if (vistas[k]) return false; vistas[k] = true; return true; }).slice(0, 60);
}

module.exports = { planoDaBusca, sqlTsquery, sqlUnidadesNoFrom, sqlAchadas, niveis, sinonimosUsados, palavrasParaDestacar, singulares, plurais, formas, chave, SINONIMOS };
