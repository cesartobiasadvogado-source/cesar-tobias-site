// Chance de exito do processo, pela estatistica do banco de jurisprudencia (acao=exito em api/jurisprudencia.js).
// Nao preve o caso: mostra a taxa historica de casos parecidos, na fase em que o processo esta hoje. Cada vez que a
// ficha abre, o calculo e refeito com o que o banco tem naquele momento; como os coletores trazem sentencas (todo dia)
// e acordaos (toda semana), o numero muda sozinho quando o processo anda (sentenca publicada, acordao julgado).
//   - antes da sentenca: taxa de procedencia da vara (fase de conhecimento, ultimos 2 anos) e do tribunal inteiro;
//   - sentenca publicada (e o 2o grau ainda nao julgou): no TRT8, como as Turmas julgaram recursos parecidos (mesma
//     parte recorrendo, mesmos temas da sentenca), desde 2023 (modelo de ementa que diz quem recorreu);
//   - acordao no banco: o resultado do proprio acordao.
// Nada e gravado. O nome do cliente nunca chega aqui: o servidor devolve as partes da sentenca (publicada no DJEN) e a
// tela decide de que lado o cliente esta.
// O prefixo "_" impede a Vercel de publicar este arquivo como rota.

// Segmento J.TR do numero CNJ -> bases do banco de jurisprudencia.
const JUSTICAS = {
  '5.08': { nome: 'TRT8', sentencas: 'TRT8S', acordaos: ['TRT8'], segundo_grau: true },
  '8.03': { nome: 'TJAP', sentencas: 'TJAPS', acordaos: ['TJAP'], segundo_grau: false },
  '4.01': { nome: 'TRF1', sentencas: 'TRF1S', acordaos: ['TRF1', 'TRPAAP'], segundo_grau: false },
};
const MIN_CASOS = 20;
const DESDE_2O_GRAU = '2023-01-01';
const MAX_TEMAS = 5;
const CACHE_MS = 12 * 60 * 60 * 1000;
const cache = new Map();

function numeroCnj(v) {
  const d = String(v || '').replace(/\D/g, '');
  if (d.length !== 20) return null;
  return d.slice(0, 7) + '-' + d.slice(7, 9) + '.' + d.slice(9, 13) + '.' + d.slice(13, 14) + '.' + d.slice(14, 16) + '.' + d.slice(16);
}
function justicaDo(numero) { return numero ? JUSTICAS[numero.slice(16, 20)] || null : null; }

// Texto sem acento, minusculo e com um espaco so (o banco faz o mesmo com f_unaccent nas consultas; NFKD troca
// tambem o 'ª' e o 'º' por 'a' e 'o', como o f_unaccent).
function normal(t) {
  return String(t || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

// Temas da Justica do Trabalho, na ordem de prioridade (o primeiro achado e o tema principal do quadro).
// achar: procura no dispositivo da sentenca; busca: tsquery do indice de busca dos acordaos (portugues, sem acento).
const TEMAS_TRABALHO = [
  { chave: 'vinculo', nome: 'Vínculo de emprego', achar: /vinculo (de emprego|empregaticio)/, busca: 'vinculo & (emprego | empregaticio)' },
  { chave: 'rescisao_indireta', nome: 'Rescisão indireta', achar: /rescisao indireta/, busca: 'rescisao & indireta' },
  { chave: 'justa_causa', nome: 'Justa causa', achar: /justa causa/, busca: 'justa & causa' },
  { chave: 'doenca_acidente', nome: 'Doença ocupacional ou acidente', achar: /doenca ocupacional|doenca do trabalho|acidente d[eo] trabalho/, busca: '(doenca & ocupacional) | (acidente & trabalho)' },
  { chave: 'insalubridade', nome: 'Adicional de insalubridade', achar: /insalubridade/, busca: 'insalubridade' },
  { chave: 'periculosidade', nome: 'Adicional de periculosidade', achar: /periculosidade/, busca: 'periculosidade' },
  { chave: 'assedio_moral', nome: 'Dano moral por assédio', achar: null, busca: 'assedio & moral' },
  { chave: 'dano_moral', nome: 'Dano moral', achar: /danos? mora(l|is)|dano extrapatrimonial/, busca: 'dano & moral' },
  { chave: 'estabilidade', nome: 'Estabilidade', achar: /estabilidade|garantia provisoria de emprego/, busca: 'estabilidade' },
  { chave: 'acumulo_funcao', nome: 'Acúmulo ou desvio de função', achar: /acumulo de funco|acumulo de funcao|desvio de funcao/, busca: '(acumulo | desvio) & funcao' },
  { chave: 'equiparacao', nome: 'Equiparação salarial', achar: /equiparacao salarial/, busca: 'equiparacao & salarial' },
  { chave: 'comissoes', nome: 'Comissões', achar: /comisso/, busca: 'comissoes | comissao' },
  { chave: 'horas_extras', nome: 'Horas extras', achar: /horas? extras?|sobrejornada/, busca: 'horas & extras' },
  { chave: 'intervalo', nome: 'Intervalo intrajornada', achar: /intervalo intrajornada/, busca: 'intervalo & intrajornada' },
];

// Dispositivo = o que vem depois da ultima palavra "dispositivo" (ou o fim da sentenca, se ela nao tiver a palavra).
function dispositivo(texto) {
  const t = normal(texto);
  const i = t.lastIndexOf('dispositivo');
  return i !== -1 && t.length - i > 200 ? t.slice(i) : t.slice(-4000);
}
// Temas concedidos/decididos no dispositivo. Dano moral vira "por assedio" quando a sentenca fala em assedio moral.
function temasDaSentenca(texto) {
  const disp = dispositivo(texto);
  const assedio = /assedio moral/.test(normal(texto));
  const achados = [];
  TEMAS_TRABALHO.forEach((t) => {
    if (t.chave === 'assedio_moral') return;
    if (!t.achar.test(disp)) return;
    if (t.chave === 'dano_moral' && assedio) { achados.push(TEMAS_TRABALHO.find((x) => x.chave === 'assedio_moral')); return; }
    achados.push(t);
  });
  // Mantem a ordem de prioridade da lista (assedio fica no lugar dele, antes de dano moral).
  const ordem = TEMAS_TRABALHO.map((t) => t.chave);
  return achados.sort((a, b) => ordem.indexOf(a.chave) - ordem.indexOf(b.chave)).slice(0, MAX_TEMAS);
}

// Partes no cabecalho da sentenca (DJEN): "RECLAMANTE: X RECLAMADO: Y", "AUTOR: ... REU: ...", "POLO ATIVO: ...".
const ROTULO_ATIVO = '(?:reclamante|autora?|requerente|polo ativo|exequente|impetrante|embargante)';
const ROTULO_PASSIVO = '(?:reclamad[oa]s?|reu|re|requerid[oa]|polo passivo|executad[oa]|impetrad[oa]|embargad[oa])';
const FIM_NOME = '(?=\\s+(?:(?:' + ROTULO_ATIVO + '|' + ROTULO_PASSIVO + ')\\s*:|representantes?|advogad|terceir|intima|fica v|s e n t|sentenca|classe\\b|processo\\b|perit|custos legis|fiscal da lei)|$)';
function nomeDepois(cabecalho, rotulo) {
  const m = new RegExp('\\b' + rotulo + '\\s*:\\s*(.{3,160}?)' + FIM_NOME).exec(cabecalho);
  return m ? m[1].replace(/[\s,;.-]+$/, '').toUpperCase() : null;
}
function partesDaSentenca(texto) {
  const cab = normal(String(texto || '').slice(0, 1500));
  return { ativo: nomeDepois(cab, ROTULO_ATIVO), passivo: nomeDepois(cab, ROTULO_PASSIVO) };
}

// Quem recorreu, pela ementa do acordao no modelo novo ("recurso ordinario interposto pela reclamada contra ...").
// null quando os dois recorreram, quando e embargos de declaracao ou quando a ementa nao diz.
const SQL_CABECALHO = "regexp_replace(public.f_unaccent(lower(left(a.ementa, 1500))), '\\s+', ' ', 'g')";
const RE_INTERPOSTO = "interpost[oa]s? (exclusivamente |apenas |somente )?(pel[ao]s? |por )(parte )?";
const RE_REU = RE_INTERPOSTO + '(reclamad|empresa|empregador|re[ ,.]|demandad)';
const RE_AUTOR = RE_INTERPOSTO + '(reclamante|autor|obreir|trabalhador|empregad[ao]s?[ ,.])';
const RE_DESCARTE = 'embargos de declaracao|ambas as partes|recursos ordinarios interpostos (pel|por)';
function sqlRecorrente(h) {
  return "(CASE WHEN " + h + " ~ '" + RE_DESCARTE + "' THEN NULL " +
    "WHEN " + h + " ~ '" + RE_AUTOR + "' THEN (CASE WHEN " + h + " ~ '" + RE_REU + "' THEN NULL ELSE 'autor' END) " +
    "WHEN " + h + " ~ '" + RE_REU + "' THEN 'reu' END)";
}
function recorrenteDaEmenta(ementa) {
  const h = normal(String(ementa || '').slice(0, 1500));
  if (new RegExp(RE_DESCARTE).test(h)) return null;
  const autor = new RegExp(RE_AUTOR).test(h);
  const reu = new RegExp(RE_REU).test(h);
  if (autor) return reu ? null : 'autor';
  return reu ? 'reu' : null;
}

const RESULTADOS_ACORDAO = { provido: 'Recurso provido', parcialmente_provido: 'Recurso parcialmente provido', nao_provido: 'Recurso não provido', nao_conhecido: 'Recurso não conhecido' };
const RESULTADOS_SENTENCA = { procedente: 'Procedente', parcialmente_procedente: 'Parcialmente procedente', improcedente: 'Improcedente', homologado: 'Acordo ou desistência (homologação)', extinto: 'Extinto sem resolução do mérito' };

// Intervalo de 95% (Wilson), em pontos percentuais.
function wilson(s, n) {
  if (!n) return null;
  const z = 1.96; const p = s / n; const den = 1 + (z * z) / n;
  const centro = (p + (z * z) / (2 * n)) / den;
  const margem = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  return [Math.max(0, Math.round((centro - margem) * 100)), Math.min(100, Math.round((centro + margem) * 100))];
}
function pct(a, n) { return n ? Math.round((100 * a) / n) : null; }

// Contagem de recursos -> taxas. "Mantida" = nao provido ou nao conhecido (a sentenca fica como esta);
// "de pe" = mantida ou so parcialmente reformada; "reforma" (recurso do autor) = provido ou parcialmente provido.
function taxasRecurso(c) {
  const n = c.nao_provido + c.nao_conhecido + c.parcialmente_provido + c.provido;
  const mantida = c.nao_provido + c.nao_conhecido;
  const suficiente = n >= MIN_CASOS;
  return {
    n, mantida, parcial: c.parcialmente_provido, reformada: c.provido, sem_resultado: c.sem,
    pct_mantida: suficiente ? pct(mantida, n) : null,
    pct_de_pe: suficiente ? pct(mantida + c.parcialmente_provido, n) : null,
    pct_reforma: suficiente ? pct(c.provido + c.parcialmente_provido, n) : null,
    ic_mantida: suficiente ? wilson(mantida, n) : null,
    ic_de_pe: suficiente ? wilson(mantida + c.parcialmente_provido, n) : null,
    ic_reforma: suficiente ? wilson(c.provido + c.parcialmente_provido, n) : null,
  };
}
function contagemRecurso() { return { nao_provido: 0, nao_conhecido: 0, parcialmente_provido: 0, provido: 0, sem: 0 }; }
function somarRecurso(c, resultado, n) {
  if (Object.prototype.hasOwnProperty.call(c, resultado) && resultado !== 'sem') c[resultado] += n; else c.sem += n;
}

function taxasSentenca(c) {
  const merito = c.procedente + c.parcialmente_procedente + c.improcedente;
  const ganho = c.procedente + c.parcialmente_procedente;
  const suficiente = merito >= MIN_CASOS;
  return { merito, ganho, total: c.total, pct: suficiente ? pct(ganho, merito) : null, ic: suficiente ? wilson(ganho, merito) : null };
}

function criar(deps) {
  const { consultar, urlDoTribunal, tipoSql } = deps;

  async function sentencaDoProcesso(base, numero) {
    const linhas = await consultar(
      'SELECT a.orgao_julgador, a.relator, a.classe, a.data_publicacao, a.resultado, a.ementa FROM acordao a ' +
      'WHERE a.tribunal = $1 AND a.numero_processo = $2 AND ' + tipoSql + " <> 'recurso' ORDER BY a.data_publicacao DESC LIMIT 10",
      [base, numero], urlDoTribunal(base));
    if (!linhas.length) return null;
    // A de merito mais recente; sem ela, a mais recente (homologacao, extincao).
    const escolhida = linhas.find((l) => ['procedente', 'parcialmente_procedente', 'improcedente'].indexOf(l.resultado) !== -1) || linhas[0];
    return escolhida;
  }

  async function acordaoDoProcesso(bases, numero) {
    for (const base of bases) {
      const linhas = await consultar(
        'SELECT a.tribunal, a.id_fonte, a.orgao_julgador, a.relator, a.data_publicacao, a.data_julgamento, a.resultado, left(a.ementa, 1500) AS cabecalho ' +
        'FROM acordao a WHERE a.tribunal = $1 AND a.numero_processo = $2 ORDER BY coalesce(a.data_publicacao, a.data_julgamento) DESC LIMIT 10',
        [base, numero], urlDoTribunal(base));
      if (!linhas.length) continue;
      // Embargos de declaracao repetem o acordao: vale o julgamento do recurso, se estiver no banco.
      const principal = linhas.find((l) => !/embargos de declara/i.test(normal(l.cabecalho).slice(0, 400))) || linhas[0];
      return principal;
    }
    return null;
  }

  // Antes da sentenca: procedencia (procedente + parcial / merito) na vara e no tribunal, fase de conhecimento, 2 anos.
  async function primeiroGrau(base, orgao) {
    const params = [base];
    let mesma = 'false';
    if (orgao) {
      params.push(normal(orgao));
      mesma = "(btrim(regexp_replace(lower(public.f_unaccent(coalesce(a.orgao_julgador, ''))), '\\s+', ' ', 'g')) = $2)";
    }
    const linhas = await consultar(
      'SELECT ' + mesma + " AS mesma_vara, coalesce(a.resultado, 'nao_identificado') AS resultado, count(*) AS n FROM acordao a " +
      'WHERE a.tribunal = $1 AND ' + tipoSql + " = 'conhecimento' AND a.data_publicacao >= (current_date - 730) GROUP BY 1, 2",
      params, urlDoTribunal(base));
    const vazia = () => ({ procedente: 0, parcialmente_procedente: 0, improcedente: 0, total: 0 });
    const vara = vazia(); const todos = vazia();
    linhas.forEach((l) => {
      const n = parseInt(l.n, 10) || 0;
      [todos].concat(String(l.mesma_vara) === 't' || l.mesma_vara === true ? [vara] : []).forEach((c) => {
        if (Object.prototype.hasOwnProperty.call(c, l.resultado)) c[l.resultado] += n;
        c.total += n;
      });
    });
    return { vara: orgao && vara.total ? Object.assign({ nome: orgao }, taxasSentenca(vara)) : null, tribunal: taxasSentenca(todos), periodo: 'últimos 2 anos' };
  }

  // Sentenca publicada (TRT8): recursos da mesma parte, nos temas da sentenca, desde 2023, por tema e por turma.
  async function segundoGrauTrabalho(temas, recorrente) {
    if (!temas.length || !recorrente) return null;
    const params = ['TRT8', DESDE_2O_GRAU];
    const partes = temas.map((t) => {
      params.push(t.busca);
      const p = '$' + params.length;
      return "SELECT '" + t.chave + "' AS tema, a.id_fonte FROM acordao a WHERE a.tribunal = $1 AND a.data_publicacao >= $2::date " +
        "AND public.acordao_busca(a.ementa, a.tese_juridica, a.informacoes_complementares) @@ to_tsquery('portuguese', " + p + ')';
    });
    params.push(recorrente);
    const sql =
      'WITH ids AS (' + partes.join(' UNION ALL ') + '), ' +
      'base AS (SELECT a.id_fonte, a.orgao_julgador, a.resultado, ' + SQL_CABECALHO + ' AS h FROM acordao a ' +
        "WHERE a.tribunal = $1 AND a.id_fonte IN (SELECT id_fonte FROM ids) AND coalesce(a.classe, '') IN ('ROT', 'RORSum', '') AND a.orgao_julgador LIKE '%Turma'), " +
      'p AS (SELECT id_fonte, orgao_julgador, resultado, ' + sqlRecorrente('h') + ' AS recorrente FROM base) ' +
      "SELECT ids.tema, p.orgao_julgador AS turma, coalesce(p.resultado, 'sem') AS resultado, count(*) AS n FROM p JOIN ids USING (id_fonte) " +
      'WHERE p.recorrente = $' + params.length + ' GROUP BY 1, 2, 3';
    const linhas = await consultar(sql, params, urlDoTribunal('TRT8'));
    const porTema = {}; const porTurma = {};
    temas.forEach((t) => { porTema[t.chave] = contagemRecurso(); });
    const principal = temas[0].chave;
    linhas.forEach((l) => {
      const n = parseInt(l.n, 10) || 0;
      if (!porTema[l.tema]) return;
      somarRecurso(porTema[l.tema], l.resultado, n);
      if (l.tema === principal) {
        const tu = porTurma[l.turma] || (porTurma[l.turma] = contagemRecurso());
        somarRecurso(tu, l.resultado, n);
      }
    });
    return {
      recorrente,
      desde: DESDE_2O_GRAU,
      principal: { chave: principal, nome: temas[0].nome },
      temas: temas.map((t) => Object.assign({ chave: t.chave, nome: t.nome }, taxasRecurso(porTema[t.chave]))),
      por_turma: Object.keys(porTurma).sort().map((k) => Object.assign({ turma: k }, taxasRecurso(porTurma[k]))),
    };
  }

  async function chanceDeExito(query) {
    const numero = numeroCnj(query.numero);
    const justica = justicaDo(numero);
    if (!numero) return { suportado: false, motivo: 'numero' };
    if (!justica) return { suportado: false, motivo: 'tribunal', numero };
    const orgao = /^[^\u0000-\u001f]{3,120}$/.test(String(query.orgao || '')) ? String(query.orgao) : null;
    const chave = JSON.stringify([numero, orgao]);
    const guardado = cache.get(chave);
    if (guardado && guardado.validade > Date.now()) return guardado.dados;

    const [sent, acordao] = await Promise.all([
      sentencaDoProcesso(justica.sentencas, numero),
      acordaoDoProcesso(justica.acordaos, numero),
    ]);
    const dados = { suportado: true, numero, tribunal: justica.nome, calculado_em: new Date().toISOString(), min_casos: MIN_CASOS };

    if (sent) {
      const temas = justica.segundo_grau ? temasDaSentenca(sent.ementa) : [];
      dados.sentenca = {
        data: sent.data_publicacao || null,
        vara: sent.orgao_julgador || null,
        juiz: sent.relator || null,
        resultado: sent.resultado || 'nao_identificado',
        resultado_nome: RESULTADOS_SENTENCA[sent.resultado] || 'Resultado não identificado no texto',
        partes: partesDaSentenca(sent.ementa),
        temas: temas.map((t) => ({ chave: t.chave, nome: t.nome })),
      };
    }
    if (acordao) {
      dados.acordao = {
        tribunal: acordao.tribunal,
        data: acordao.data_publicacao || acordao.data_julgamento || null,
        orgao: acordao.orgao_julgador || null,
        relator: acordao.relator || null,
        resultado: acordao.resultado || null,
        resultado_nome: RESULTADOS_ACORDAO[acordao.resultado] || 'Resultado não identificado no texto',
        recorrente: recorrenteDaEmenta(acordao.cabecalho),
      };
    }

    if (acordao) {
      dados.fase = 'acordao';
    } else if (sent) {
      dados.fase = 'sentenca';
      const r = sent.resultado;
      // Quem perdeu e quem costuma recorrer: procedencia (total ou parcial) -> o reu; improcedencia -> o autor.
      const recorrente = r === 'procedente' || r === 'parcialmente_procedente' ? 'reu' : r === 'improcedente' ? 'autor' : null;
      if (justica.segundo_grau && recorrente) {
        const temas = temasDaSentenca(sent.ementa);
        dados.segundo_grau = await segundoGrauTrabalho(temas, recorrente);
      }
    } else {
      dados.fase = 'antes_sentenca';
      dados.primeiro_grau = await primeiroGrau(justica.sentencas, orgao);
    }
    if (cache.size > 300) cache.clear();
    cache.set(chave, { dados, validade: Date.now() + CACHE_MS });
    return dados;
  }

  return { chanceDeExito };
}

module.exports = {
  criar, numeroCnj, justicaDo, temasDaSentenca, partesDaSentenca, recorrenteDaEmenta, taxasRecurso, taxasSentenca, dispositivo,
  MIN_CASOS, limparCache: () => cache.clear(),
};
