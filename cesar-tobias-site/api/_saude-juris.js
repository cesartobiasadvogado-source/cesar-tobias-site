// Saude de cada base de jurisprudencia: quando foi a ultima coleta, se ela deu certo e se o julgado mais novo esta
// velho demais. A tela mostra o aviso na propria aba Jurisprudencia (nada vai por WhatsApp ou Telegram).
// Le so a tabela coleta_execucao de cada banco (poucas centenas de linhas) e a data mais nova que a base ja tem.
// O texto do erro gravado pelo coletor nunca vai para a tela: so a categoria (falta de espaco, site recusou, outro).

// Por base: fontes gravadas em coleta_execucao, de quantos em quantos dias a coleta roda (com folga), quantos dias o
// julgado mais novo pode ter (descontado o recesso forense) e o limite de espaco em que o coletor para sozinho.
// maxJulgadoDias null = sem esse aviso (precedentes mudam devagar; carga unica nao tem coleta nova).
const CONFIG = {
  precedentes: { nome: 'Precedentes, súmulas e OJs', fontes: ['bnp', 'stj_dados_abertos'], maxSemColetaDias: 9, maxJulgadoDias: null, limiteMb: 800 },
  acordaos: { nome: 'Acórdãos do STJ', fontes: ['stj_acordaos'], maxSemColetaDias: 9, maxJulgadoDias: 75, limiteMb: 800 },
  acordaos_tjap: { nome: 'Acórdãos do TJAP', fontes: ['tjap_djen_acordaos'], maxSemColetaDias: 4, maxJulgadoDias: 10, limiteMb: 800 },
  acordaos_tnu: { nome: 'Acórdãos da TNU', fontes: ['tnu_eproc_acordaos'], maxSemColetaDias: 9, maxJulgadoDias: 90, limiteMb: 800 },
  acordaos_trt8: { nome: 'Acórdãos do TRT8', fontes: ['trt8_acordaos'], maxSemColetaDias: 9, maxJulgadoDias: 45, limiteMb: 800 },
  acordaos_trf1: { nome: 'Acórdãos do TRF1', fontes: ['trf1_djen_acordaos_prev', 'trf1_djen_acordaos'], maxSemColetaDias: 3, maxJulgadoDias: 10, limiteMb: 800 },
  sentencas_tjap: { nome: 'Sentenças do TJAP', fontes: ['sentencas_1grau_djen'], maxSemColetaDias: 3, maxJulgadoDias: 10, limiteMb: 900 },
  sentencas_trt8: { nome: 'Sentenças das varas do trabalho', fontes: ['sentencas_1grau_djen'], maxSemColetaDias: 3, maxJulgadoDias: 10, limiteMb: 900 },
  sentencas_trf1: { nome: 'Sentenças da Justiça Federal no Amapá', fontes: ['sentencas_1grau_djen'], maxSemColetaDias: 3, maxJulgadoDias: 10, limiteMb: 900 },
  // Turmas Recursais PA/AP: carga unica do arquivo do CJF (parado em jul/2025); a tela ja explica, sem aviso.
};
// Coleta que comecou e nao terminou depois disso e tratada como travada (as mais longas levam ~15 minutos).
const HORAS_TRAVADA = 3;
// Aviso de espaco quando faltar menos que isso para o limite.
const FOLGA_MB = 60;
const DIA_MS = 24 * 60 * 60 * 1000;

const SQL_COLETA =
  'SELECT ' +
  '(SELECT inicio FROM coleta_execucao WHERE fonte = ANY($1::text[]) ORDER BY inicio DESC LIMIT 1) AS ultima_inicio, ' +
  '(SELECT fim FROM coleta_execucao WHERE fonte = ANY($1::text[]) ORDER BY inicio DESC LIMIT 1) AS ultima_fim, ' +
  '(SELECT left(erro, 300) FROM coleta_execucao WHERE fonte = ANY($1::text[]) ORDER BY inicio DESC LIMIT 1) AS ultima_erro, ' +
  '(SELECT max(fim) FROM coleta_execucao WHERE fonte = ANY($1::text[]) AND erro IS NULL) AS ultimo_ok, ' +
  '(SELECT max(fim) FROM coleta_execucao WHERE fonte = ANY($1::text[]) AND erro IS NULL AND registros_novos > 0) AS ultimo_novo, ' +
  "(SELECT detalhes->>'banco_mb' FROM coleta_execucao WHERE fonte = ANY($1::text[]) AND detalhes ? 'banco_mb' ORDER BY inicio DESC LIMIT 1) AS banco_mb";

// "2026-12-27 12:48:45.46+00" (texto cru do Neon) ou ISO -> Date; qualquer outra coisa -> null.
function lerInstante(v) {
  if (!v) return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
  let s = String(v).trim().replace(' ', 'T');
  s = s.replace(/([+-]\d{2})$/, '$1:00').replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}
// "2026-12-18" -> Date em UTC; outra coisa -> null.
function lerDia(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || ''));
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
}
// Datas na tela: horario de Belem (o escritorio de Macapa), em dd/mm/aaaa.
function fmtDia(d) {
  return d.toLocaleDateString('pt-BR', { timeZone: 'America/Belem', day: '2-digit', month: '2-digit', year: 'numeric' });
}
function fmtDiaUtc(d) {
  return d.toLocaleDateString('pt-BR', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' });
}
function fmtHora(d) {
  return d.toLocaleTimeString('pt-BR', { timeZone: 'America/Belem', hour: '2-digit', minute: '2-digit' });
}

// Dias entre o julgado mais novo e hoje, sem contar o recesso forense (20/12 a 06/01), em que os tribunais quase nao
// publicam: sem esse desconto, toda base daria aviso no comeco de janeiro.
function diasSemRecesso(dia, agora) {
  const hoje = Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth(), agora.getUTCDate());
  const inicio = dia.getTime();
  if (hoje <= inicio) return 0;
  let dias = Math.round((hoje - inicio) / DIA_MS);
  for (let ano = dia.getUTCFullYear(); ano <= agora.getUTCFullYear(); ano++) {
    const r1 = Math.max(Date.UTC(ano, 11, 20), inicio + DIA_MS);
    const r2 = Math.min(Date.UTC(ano + 1, 0, 6), hoje);
    if (r2 >= r1) dias -= Math.round((r2 - r1) / DIA_MS) + 1;
  }
  return Math.max(dias, 0);
}

function plural(n, um, varios) { return n + ' ' + (n === 1 ? um : varios); }

// Avisos de uma base. coleta = linha do SQL_COLETA; maisNovo = "AAAA-MM-DD" do julgado mais novo (ou null).
// Devolve { julgado_mais_novo, ultima_coleta, avisos: [texto] }.
function avaliar(cfg, coleta, maisNovo, agora) {
  agora = agora || new Date();
  const c = coleta || {};
  const avisos = [];
  const ultimaInicio = lerInstante(c.ultima_inicio);
  const ultimaFim = lerInstante(c.ultima_fim);
  const ultimoOk = lerInstante(c.ultimo_ok);
  const erro = c.ultima_erro ? String(c.ultima_erro) : '';
  const mb = c.banco_mb != null && c.banco_mb !== '' ? Math.round(Number(c.banco_mb)) : null;
  const desdeOk = ultimoOk ? ' A última que deu certo foi em ' + fmtDia(ultimoOk) + '.' : ' Nenhuma coleta deu certo até agora.';
  let avisoDeColeta = false;

  if (erro && ultimaInicio) {
    avisoDeColeta = true;
    const quando = fmtDia(ultimaFim || ultimaInicio);
    if (/LimiteDeEspaco/.test(erro)) {
      avisos.push('A coleta parou sozinha em ' + quando + ' porque o banco chegou ao limite de espaço do plano grátis' +
        (mb ? ' (' + mb + ' MB de ' + cfg.limiteMb + ' MB)' : '') + '. Nada novo entra até liberar espaço.');
    } else {
      const http = /AcessoRecusado:\s*HTTP\s*(\d{3})/.exec(erro);
      avisos.push('A última coleta, em ' + quando + ', falhou' +
        (http ? ' porque o site do tribunal recusou o acesso (erro ' + http[1] + ')' : /AcessoRecusado/.test(erro) ? ' porque o site do tribunal recusou o acesso' : '') +
        '.' + desdeOk);
    }
  } else if (ultimaInicio && !ultimaFim && agora - ultimaInicio > HORAS_TRAVADA * 60 * 60 * 1000) {
    avisoDeColeta = true;
    avisos.push('A última coleta começou em ' + fmtDia(ultimaInicio) + ' às ' + fmtHora(ultimaInicio) + ' e não terminou.' + desdeOk);
  }
  if (!avisoDeColeta) {
    if (!ultimoOk) {
      if (ultimaInicio) avisos.push('Nenhuma coleta desta base terminou até agora.');
    } else {
      const dias = Math.floor((agora - ultimoOk) / DIA_MS);
      if (dias > cfg.maxSemColetaDias) avisos.push('A coleta não roda há ' + plural(dias, 'dia', 'dias') + ': a última foi em ' + fmtDia(ultimoOk) + '.');
    }
  }
  const dia = lerDia(maisNovo);
  if (dia && cfg.maxJulgadoDias) {
    const idade = diasSemRecesso(dia, agora);
    if (idade > cfg.maxJulgadoDias) {
      avisos.push('O julgado mais novo da base é de ' + fmtDiaUtc(dia) + ', há ' + plural(idade, 'dia', 'dias') +
        ' (sem contar o recesso). Pode ser atraso do próprio tribunal: confira no site oficial antes de concluir que não há decisão mais nova.');
    }
  }
  if (mb && !/LimiteDeEspaco/.test(erro) && mb >= cfg.limiteMb - FOLGA_MB) {
    avisos.push('O banco está com ' + mb + ' MB. A coleta para sozinha ao chegar em ' + cfg.limiteMb + ' MB.');
  }
  return {
    julgado_mais_novo: dia ? String(maisNovo).slice(0, 10) : null,
    ultima_coleta: ultimoOk ? ultimoOk.toISOString() : null,
    ultimo_novo: lerInstante(c.ultimo_novo) ? lerInstante(c.ultimo_novo).toISOString() : null,
    avisos,
  };
}

// Preenche base.saude em cada base das opcoes. consultar(sql, params, url) e urlDe(chave) vem do api/jurisprudencia.js.
// Bases no mesmo banco com as mesmas fontes (as tres de sentencas) fazem uma consulta so. Erro de leitura = sem aviso.
async function preencher(dados, consultar, urlDe, agora) {
  const cache = new Map();
  const chaves = Object.keys(CONFIG).filter((k) => (k === 'precedentes' ? true : dados[k]));
  await Promise.all(chaves.map(async (k) => {
    const cfg = CONFIG[k];
    const url = urlDe(k);
    const id = url + '|' + cfg.fontes.join(',');
    if (!cache.has(id)) cache.set(id, consultar(SQL_COLETA, ['{' + cfg.fontes.join(',') + '}'], url).then((l) => l[0] || {}));
    try {
      const coleta = await cache.get(id);
      const base = k === 'precedentes' ? dados : dados[k];
      const s = avaliar(cfg, coleta, k === 'precedentes' ? null : base.ate, agora);
      if (k === 'precedentes') dados.saude = s; else base.saude = s;
    } catch (e) { /* sem a tabela, a base so fica sem aviso */ }
  }));
  return dados;
}

module.exports = { CONFIG, SQL_COLETA, avaliar, preencher, diasSemRecesso, lerInstante };
