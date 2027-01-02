/* Aba "Jurimetria": como cada vara e cada juiz do Amapa decide, a partir das sentencas do 1o grau guardadas no banco
   proprio das sentencas (TJAP, Justica Federal e Justica do Trabalho no Amapa, desde jan/2026). Fala so com
   /api/jurisprudencia?acao=jurimetria (token da sessao no cabecalho, mesmo padrao da aba Jurisprudencia). As taxas sao
   estimativas: o resultado de cada sentenca e lido por regra de texto e o tema e procurado no texto inteiro. Com menos
   de 20 sentencas de merito, a taxa nao aparece (amostra pequena). "Ver sentenças" abre a aba Jurisprudencia ja
   filtrada (mesma base, tema, vara, juiz e periodo). */
(function () {
  'use strict';

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function token() { try { return sessionStorage.getItem('painel_token') || ''; } catch (e) { return ''; } }
  // Mesma renovacao de sessao do painel (painel-app.js): sessao de 8 h vencida com a aba aberta renova e repete UMA vez.
  function comSessao(chamar) { var p = window.PainelSessao; return p && p.comSessaoRenovada ? p.comSessaoRenovada(chamar) : chamar(); }
  function apiGet(params) {
    var qs = Object.keys(params).filter(function (k) { return params[k] !== '' && params[k] != null; })
      .map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]); }).join('&');
    return comSessao(function () { return fetch('/api/jurisprudencia?' + qs, { cache: 'no-store', headers: { 'Authorization': 'Bearer ' + token() } }); })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) {
          if (!r.ok) { var e = new Error((d && d.erro) || ('Erro ' + r.status)); e.status = r.status; throw e; }
          return d;
        });
      });
  }
  function fmtNumero(n) { try { return Number(n || 0).toLocaleString('pt-BR'); } catch (e) { return String(n); } }
  var MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  function fmtMes(m) { var p = /^(\d{4})-(\d{2})$/.exec(String(m || '')); return p ? MESES[parseInt(p[2], 10) - 1] + '/' + p[1].slice(2) : String(m || ''); }
  function dataOk(v) { return /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : ''; }
  function pctTexto(v) { return v == null ? '' : v + '%'; }
  // Dias -> texto curto: "45 dias", "7 meses", "1 ano e 3 meses".
  function fmtTempo(dias) {
    if (dias == null || !isFinite(dias)) return '';
    if (dias < 60) return Math.round(dias) + ' dias';
    var meses = Math.round(dias / 30.44);
    if (meses < 12) return meses + ' meses';
    var anos = Math.floor(meses / 12);
    var resto = meses % 12;
    return anos + (anos === 1 ? ' ano' : ' anos') + (resto ? ' e ' + resto + (resto === 1 ? ' mês' : ' meses') : '');
  }
  function tempoCelula(t) { return t && t.n ? '<span title="Metade das sentenças saiu em até este tempo (' + fmtNumero(t.n) + ' com data de entrada)">' + esc(fmtTempo(t.mediana)) + '</span>' : '—'; }

  // Base de sentencas da aba Jurisprudencia para cada tribunal (o "Ver sentenças" abre a pesquisa ja filtrada).
  var BASE_SENTENCAS = { TJAPS: 'sent_tjap', TRT8S: 'sent_trt8', TRF1S: 'sent_trf1' };
  var NOMES_RESULTADO = [
    ['procedente', 'Procedente'], ['parcialmente_procedente', 'Parcialmente procedente'], ['improcedente', 'Improcedente'],
    ['homologado', 'Acordo, desistência (homologação)'], ['extinto', 'Extinto sem mérito ou por outro motivo'], ['nao_identificado', 'Não identificado'],
  ];
  var MAX_COMPARAR = 3;
  var CHAVE_TRIBUNAL = 'jurimetria_tribunal';

  var estado = { tribunal: '', q: '', de: '', ate: '', orgao: '', assunto: '', tipo: '', dados: null, comparar: [], carregando: false, pedido: 0 };
  var raiz = null;

  function htmlBase() {
    return '' +
      '<div class="jm">' +
        '<div class="panel jm-filtros">' +
          '<form id="jm-form" autocomplete="off">' +
            '<div class="jm-campos">' +
              '<label class="jm-campo-rotulo">Onde<select id="jm-tribunal" class="jm-select"></select></label>' +
              '<label class="jm-campo-rotulo jm-campo-tema">Tema (palavras no texto da sentença)' +
                '<input id="jm-q" type="search" class="juris-campo" maxlength="200" placeholder="Ex.: benefício assistencial, consignado, horas extras"></label>' +
              '<label class="jm-campo-rotulo">Tipo<select id="jm-tipo" class="jm-select">' +
                '<option value="">Sentenças (fase de conhecimento)</option><option value="criminal">Criminal</option>' +
                '<option value="execucao">Execução e cumprimento de sentença</option><option value="todos">Todos (sem recursos)</option></select></label>' +
              '<label class="jm-campo-rotulo" id="jm-assunto-rotulo" hidden>Assunto (CNJ)<select id="jm-assunto" class="jm-select"></select></label>' +
              '<label class="jm-campo-rotulo">De<input id="jm-de" type="date" class="jm-data"></label>' +
              '<label class="jm-campo-rotulo">Até<input id="jm-ate" type="date" class="jm-data"></label>' +
              '<button type="submit" class="juris-botao jm-calcular">Calcular</button>' +
            '</div>' +
            '<div id="jm-vara-escolhida" class="jm-vara-escolhida" hidden></div>' +
          '</form>' +
          '<p class="jm-nota">Estimativa feita com as sentenças de 1º grau do Amapá publicadas no DJEN desde jan/2026. ' +
            'O resultado de cada sentença é lido por regra de texto, e o tema é procurado no texto inteiro (a palavra pode estar só citada). ' +
            'Procedência = procedentes e parcialmente procedentes entre as sentenças de mérito. Com menos de 20 sentenças de mérito, a taxa não aparece. ' +
            'A ordem das listas puxa quem tem poucos casos em direção à média do recorte, para amostra pequena não virar “melhor vara” só por sorte; a taxa mostrada continua sendo a bruta, com margem e número de casos. ' +
            'Tempo até a sentença e assunto vêm do DataJud do CNJ (data de entrada do processo e assunto cadastrado pelo tribunal). ' +
            'Quando o tribunal mandou ao CNJ o julgamento da mesma sentença, vale o resultado do CNJ. Decisões de turma recursal e do 2º grau ficam de fora.</p>' +
        '</div>' +
        '<div id="jm-resultado" aria-live="polite"></div>' +
        '<div id="jm-calibracao"></div>' +
      '</div>';
  }

  // ---------- Pecas da tela ----------
  // Barra da taxa: o trecho claro e a margem de 95% (quanto o numero pode variar so pelo tamanho da amostra).
  function barraTaxa(m) {
    if (m.pct == null) {
      return '<span class="jm-poucos" title="Menos de 20 sentenças de mérito">poucos casos (' + fmtNumero(m.merito) + ')</span>';
    }
    var ic = m.ic || [m.pct, m.pct];
    var rotulo = 'Procedência ' + m.pct + '% (margem de ' + ic[0] + '% a ' + ic[1] + '%), ' + fmtNumero(m.ganho) + ' de ' + fmtNumero(m.merito) + ' sentenças de mérito';
    return '<span class="jm-taxa" title="' + esc(rotulo) + '">' +
      '<span class="jm-barra" role="img" aria-label="' + esc(rotulo) + '">' +
        '<span class="jm-barra-ic" style="left:' + ic[0] + '%;width:' + Math.max(1, ic[1] - ic[0]) + '%"></span>' +
        '<span class="jm-barra-valor" style="width:' + m.pct + '%"></span>' +
      '</span>' +
      '<strong class="jm-pct">' + m.pct + '%</strong>' +
    '</span>';
  }

  // Endereco da aba Jurisprudencia ja filtrada (mesmos nomes de parametro que ela le do endereco).
  function linkSentencas(extra) {
    var d = estado.dados || {};
    var p = [['base', BASE_SENTENCAS[d.tribunal] || 'sent_tjap']];
    if (d.q) p.push(['q', d.q]);
    var orgao = (extra && extra.orgao) || d.orgao;
    if (orgao) p.push(['orgao', orgao]);
    if (extra && extra.relator) p.push(['relator', extra.relator]);
    if (extra && extra.resultado) p.push(['resultado', extra.resultado]);
    if (d.de) p.push(['de', d.de]);
    if (d.ate) p.push(['ate', d.ate]);
    return 'painel-jurisprudencia.html?' + p.map(function (kv) { return encodeURIComponent(kv[0]) + '=' + encodeURIComponent(kv[1]); }).join('&') + '#sec-jurisprudencia';
  }

  function htmlResumo(d) {
    var r = d.resumo;
    var taxa = r.pct == null
      ? '<div class="jm-numero">—</div><div class="jm-sub">Poucas sentenças de mérito (' + fmtNumero(r.merito) + ') para calcular.</div>'
      : '<div class="jm-numero">' + r.pct + '%</div>' +
        '<div class="jm-sub">' + fmtNumero(r.ganho) + ' de ' + fmtNumero(r.merito) + ' sentenças de mérito · margem de ' + r.ic[0] + '% a ' + r.ic[1] + '%</div>';
    var cardTempo = '';
    if (d.datajud) {
      var t = d.tempo;
      cardTempo = '<div class="panel jm-card"><div class="jm-card-rotulo">Tempo até a sentença</div>' +
        (t && t.n
          ? '<div class="jm-numero">' + esc(fmtTempo(t.mediana)) + '</div><div class="jm-sub">Metade saiu em até esse tempo. A do meio, entre ' +
            esc(fmtTempo(t.p25)) + ' e ' + esc(fmtTempo(t.p75)) + ' (' + fmtNumero(t.n) + ' sentenças com data de entrada).</div>'
          : '<div class="jm-numero">—</div><div class="jm-sub">Sem a data de entrada destes processos no CNJ ainda.</div>') +
        '</div>';
    }
    return '<div class="jm-resumo' + (cardTempo ? ' jm-com-tempo' : '') + '">' +
      '<div class="panel jm-card jm-card-destaque"><div class="jm-card-rotulo">Procedência (total ou parcial)</div>' + taxa + '</div>' + cardTempo +
      '<div class="panel jm-card"><div class="jm-card-rotulo">Sentenças encontradas</div><div class="jm-numero">' + fmtNumero(r.total) + '</div>' +
        '<div class="jm-sub">' + (d.periodo ? 'de ' + fmtMes(d.periodo.de) + ' a ' + fmtMes(d.periodo.ate) : '') + '</div></div>' +
      '<div class="panel jm-card"><div class="jm-card-rotulo">Acordo ou desistência</div><div class="jm-numero">' + pctTexto(r.pct_acordo) + '</div>' +
        '<div class="jm-sub">' + fmtNumero(r.homologado) + ' homologações</div></div>' +
      '<div class="panel jm-card"><div class="jm-card-rotulo">Extintas sem mérito</div><div class="jm-numero">' + pctTexto(r.pct_extinto) + '</div>' +
        '<div class="jm-sub">' + fmtNumero(r.extinto) + ' sentenças</div></div>' +
    '</div>';
  }

  function htmlComoTerminaram(d) {
    var r = d.resumo;
    var max = 1;
    NOMES_RESULTADO.forEach(function (x) { if (r[x[0]] > max) max = r[x[0]]; });
    var linhas = NOMES_RESULTADO.map(function (x) {
      var n = r[x[0]] || 0;
      var pct = r.total ? Math.round((100 * n) / r.total) : 0;
      return '<li class="jm-dist-linha">' +
        '<a class="jm-dist-nome" href="' + esc(linkSentencas({ resultado: x[0] })) + '">' + esc(x[1]) + '</a>' +
        '<span class="jm-dist-barra" aria-hidden="true"><span style="width:' + Math.round((100 * n) / max) + '%"></span></span>' +
        '<span class="jm-dist-n">' + fmtNumero(n) + ' <span class="jm-dist-pct">(' + pct + '%)</span></span>' +
      '</li>';
    }).join('');
    var conf = d.tempo && d.tempo.pct_confere != null
      ? '<p class="jm-rodape">Conferência com o CNJ: o resultado lido no texto bate com o andamento que o tribunal mandou ao CNJ em ' +
        d.tempo.pct_confere + '% de ' + fmtNumero(d.tempo.conferidas) + ' sentenças de mérito que têm os dois.</p>'
      : '';
    var corrigidas = d.tempo && d.tempo.corrigidas
      ? '<p class="jm-rodape">' + fmtNumero(d.tempo.corrigidas) + ' sentenças tiveram o resultado corrigido pelo julgamento registrado no CNJ.</p>'
      : '';
    conf += corrigidas;
    return '<div class="panel jm-bloco"><h3 class="jm-titulo">Como terminaram</h3><ul class="jm-dist">' + linhas + '</ul>' +
      '<p class="jm-rodape">Clique num resultado para ler as sentenças.</p>' + conf + '</div>';
  }

  function linhaRanking(m, i, tipo) {
    var nome;
    var link;
    var marcar = '';
    if (tipo === 'vara') {
      var marcado = estado.comparar.indexOf(m.nome) !== -1;
      var cheio = !marcado && estado.comparar.length >= MAX_COMPARAR;
      marcar = '<td class="jm-col-marcar"><input type="checkbox" data-comparar="' + i + '"' + (marcado ? ' checked' : '') + (cheio ? ' disabled' : '') +
        ' aria-label="Comparar ' + esc(m.nome) + '"></td>';
      nome = estado.dados.orgao ? esc(m.nome) : '<button type="button" class="jm-link" data-vara="' + i + '" title="Ver só esta vara: juízes e meses">' + esc(m.nome) + '</button>';
      link = linkSentencas({ orgao: m.nome });
    } else {
      nome = esc(m.nome) + '<span class="jm-varas">' + esc(m.varas.join(' · ')) + (m.outras_varas ? ' · e mais ' + m.outras_varas : '') + '</span>';
      link = linkSentencas({ relator: m.codigo });
    }
    return '<tr>' + marcar +
      '<th scope="row" class="jm-col-nome">' + nome + '</th>' +
      '<td class="jm-col-taxa">' + barraTaxa(m) + '</td>' +
      '<td class="jm-num">' + fmtNumero(m.merito) + '</td>' +
      '<td class="jm-num">' + fmtNumero(m.total) + '</td>' +
      '<td class="jm-num">' + pctTexto(m.pct_acordo) + '</td>' +
      '<td class="jm-num">' + pctTexto(m.pct_extinto) + '</td>' +
      (estado.dados.datajud ? '<td class="jm-num">' + tempoCelula(m.tempo) + '</td>' : '') +
      '<td><a class="jm-ver" href="' + esc(link) + '">Ver sentenças</a></td>' +
    '</tr>';
  }

  function tabelaRanking(lista, tipo) {
    return '<div class="jm-tabela-rolagem"><table class="jm-tabela">' +
      '<thead><tr>' + (tipo === 'vara' ? '<th scope="col" class="jm-col-marcar"><span class="jm-so-leitor">Comparar</span></th>' : '') +
        '<th scope="col">' + (tipo === 'vara' ? 'Vara' : 'Juiz(a)') + '</th>' +
        '<th scope="col">Procedência</th><th scope="col" class="jm-num">Mérito</th><th scope="col" class="jm-num">Total</th>' +
        '<th scope="col" class="jm-num">Acordo</th><th scope="col" class="jm-num">Extinto</th>' +
        (estado.dados && estado.dados.datajud ? '<th scope="col" class="jm-num" title="Metade das sentenças saiu em até este tempo, contado da entrada do processo">Tempo</th>' : '') +
        '<th scope="col"><span class="jm-so-leitor">Sentenças</span></th>' +
      '</tr></thead><tbody>' + lista.map(function (m, i) { return linhaRanking(m, i, tipo); }).join('') + '</tbody></table></div>';
  }

  function htmlVaras(d) {
    if (!d.por_vara.length) return '';
    var titulo = d.orgao ? 'A vara escolhida' : 'Por vara';
    var dica = d.orgao ? '' : '<p class="jm-rodape">Marque até 3 varas para comparar lado a lado. Clique no nome da vara para ver os juízes e os meses só dela.</p>';
    return '<div class="panel jm-bloco"><h3 class="jm-titulo">' + titulo + '</h3>' + tabelaRanking(d.por_vara, 'vara') + dica + '</div>';
  }

  function htmlJuizes(d) {
    var semJuiz = d.sem_juiz ? '<p class="jm-rodape">' + fmtNumero(d.sem_juiz) + ' sentenças sem o nome do juiz reconhecido ficam fora desta lista.</p>' : '';
    if (!d.por_juiz.length) {
      return '<div class="panel jm-bloco"><h3 class="jm-titulo">Por juiz(a)</h3><p class="jm-vazio">O nome do juiz não foi reconhecido nestas sentenças, então não dá para separar por juiz ainda.</p>' + semJuiz + '</div>';
    }
    return '<div class="panel jm-bloco"><h3 class="jm-titulo">Por juiz(a)' + (d.orgao ? ' nesta vara' : '') + '</h3>' + tabelaRanking(d.por_juiz, 'juiz') + semJuiz + '</div>';
  }

  // Colunas por mes (procedencia do mes). Mes com menos de 20 de merito fica sem coluna, com o numero de casos embaixo.
  function htmlMeses(d) {
    if (d.por_mes.length < 2) return '';
    var colunas = d.por_mes.map(function (m) {
      var rotulo = fmtMes(m.mes) + ': ' + (m.pct == null ? 'poucos casos (' + fmtNumero(m.merito) + ' de mérito)' : m.pct + '% de procedência, ' + fmtNumero(m.merito) + ' sentenças de mérito');
      return '<div class="jm-mes" title="' + esc(rotulo) + '">' +
        '<span class="jm-mes-valor">' + (m.pct == null ? '–' : m.pct + '%') + '</span>' +
        '<span class="jm-mes-area"><span class="jm-mes-coluna' + (m.pct == null ? ' jm-mes-vazia' : '') + '" style="height:' + (m.pct == null ? 0 : Math.max(2, m.pct)) + '%"></span></span>' +
        '<span class="jm-mes-nome">' + esc(fmtMes(m.mes)) + '</span>' +
        '<span class="jm-mes-n">' + fmtNumero(m.merito) + '</span>' +
      '</div>';
    }).join('');
    return '<div class="panel jm-bloco"><h3 class="jm-titulo">Procedência mês a mês</h3>' +
      '<div class="jm-meses" role="img" aria-label="Procedência por mês">' + colunas + '</div>' +
      '<p class="jm-rodape">Embaixo de cada mês, o número de sentenças de mérito. Mês com menos de 20 fica sem coluna.</p></div>';
  }

  function htmlComparar(d) {
    var escolhidas = estado.comparar.map(function (nome) { return d.por_vara.filter(function (v) { return v.nome === nome; })[0]; }).filter(Boolean);
    if (escolhidas.length < 2) return '';
    var linhas = [
      ['Procedência', function (v) { return v.pct == null ? 'poucos casos' : v.pct + '% <span class="jm-ic-texto">(' + v.ic[0] + '–' + v.ic[1] + '%)</span>'; }],
      ['Só procedente (total)', function (v) { return v.pct_procedente == null ? '—' : v.pct_procedente + '%'; }],
      ['Sentenças de mérito', function (v) { return fmtNumero(v.merito); }],
      ['Sentenças no total', function (v) { return fmtNumero(v.total); }],
      ['Acordo ou desistência', function (v) { return pctTexto(v.pct_acordo); }],
      ['Extintas sem mérito', function (v) { return pctTexto(v.pct_extinto); }],
    ];
    if (d.datajud) linhas.push(['Tempo até a sentença (metade em até)', function (v) { return tempoCelula(v.tempo); }]);
    return '<div class="panel jm-bloco jm-comparar"><h3 class="jm-titulo">Comparação</h3><div class="jm-tabela-rolagem"><table class="jm-tabela">' +
      '<thead><tr><th scope="col"><span class="jm-so-leitor">Medida</span></th>' + escolhidas.map(function (v) { return '<th scope="col">' + esc(v.nome) + '</th>'; }).join('') + '</tr></thead>' +
      '<tbody>' + linhas.map(function (l) {
        return '<tr><th scope="row">' + l[0] + '</th>' + escolhidas.map(function (v) { return '<td>' + l[1](v) + '</td>'; }).join('') + '</tr>';
      }).join('') + '</tbody></table></div>' +
      '<button type="button" class="juris-limpar" id="jm-limpar-comparar">Limpar comparação</button></div>';
  }

  function mostrar() {
    var alvo = raiz.querySelector('#jm-resultado');
    var d = estado.dados;
    if (!d) return;
    if (!d.tribunal) { alvo.innerHTML = '<div class="panel jm-bloco"><p class="jm-vazio">As sentenças ainda não estão ligadas nesta conta.</p></div>'; return; }
    if (!d.resumo.total) {
      alvo.innerHTML = '<div class="panel jm-bloco"><p class="jm-vazio">Nenhuma sentença encontrada com esse tema e período. Tente outras palavras ou um período maior.</p></div>';
      return;
    }
    alvo.innerHTML = htmlResumo(d) + htmlComparar(d) + htmlVaras(d) + htmlJuizes(d) + htmlMeses(d) + htmlComoTerminaram(d);
  }

  // ---------- Calibracao do Termometro do Processo: taxa mostrada na ficha x o que aconteceu (so do escritorio) ----------
  var FASES_CALIBRACAO = [
    ['antes_sentenca', 'Antes da sentença', 'Taxa mostrada: procedência do autor. Aconteceu: sentença procedente ou parcialmente procedente.'],
    ['sentenca', 'Depois da sentença', 'Taxa mostrada: sentença mantida sem corte. Aconteceu: o recurso não mudou nada.'],
  ];
  function htmlCalibracao(c) {
    if (!c || !c.fases) return '';
    var corpo = '';
    if (!c.total_registros) {
      corpo = '<p class="jm-vazio">Ainda não há registros. Eles começam quando uma ficha de processo mostra o Termômetro.</p>';
    } else {
      corpo = FASES_CALIBRACAO.map(function (f) {
        var x = c.fases[f[0]];
        if (!x || !x.registros) return '';
        var linhas = (x.faixas || []).filter(function (l) { return l.n; }).map(function (l) {
          return '<tr><td class="cartao-titulo">' + esc(l.faixa) + '</td>' +
            '<td class="jm-num" data-rotulo="Registros">' + fmtNumero(l.n) + '</td>' +
            '<td class="jm-num" data-rotulo="Média mostrada">' + l.taxa_media + '%</td>' +
            '<td class="jm-num" data-rotulo="Aconteceu">' + l.taxa_real + '%</td></tr>';
        }).join('');
        return '<h4 class="jm-cal-fase">' + f[1] + '</h4>' +
          '<p class="jm-rodape">' + fmtNumero(x.registros) + ' registro(s): ' + fmtNumero(x.fechados) + ' com resultado, ' + fmtNumero(x.pendentes) + ' aguardando. ' + f[2] + '</p>' +
          (linhas ? '<table class="jm-tabela tabela-cartoes"><thead><tr><th scope="col">Faixa mostrada</th><th scope="col" class="jm-num">Registros</th>' +
            '<th scope="col" class="jm-num">Média mostrada</th><th scope="col" class="jm-num">Aconteceu</th></tr></thead><tbody>' + linhas + '</tbody></table>' : '');
      }).join('');
    }
    return '<div class="panel jm-bloco jm-cal"><h3 class="jm-titulo">Termômetro do Processo: mostrado x acontecido</h3>' + corpo +
      '<p class="jm-rodape">Só os processos do seu escritório. Com poucos resultados a comparação não prova nada: ela amadurece em meses.</p></div>';
  }
  function carregarCalibracao() {
    var alvo = raiz.querySelector('#jm-calibracao');
    if (!alvo) return;
    comSessao(function () { return fetch('/api/painel?acao=termometro_calibracao', { cache: 'no-store', headers: { 'Authorization': 'Bearer ' + token() } }); })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (c) { alvo.innerHTML = htmlCalibracao(c); })
      .catch(function () { alvo.innerHTML = ''; });
  }

  function mostrarVaraEscolhida() {
    var caixa = raiz.querySelector('#jm-vara-escolhida');
    if (!estado.orgao) { caixa.hidden = true; caixa.innerHTML = ''; return; }
    caixa.hidden = false;
    caixa.innerHTML = 'Só a vara: <strong>' + esc(estado.orgao) + '</strong> <button type="button" class="juris-limpar" id="jm-todas-varas">Voltar para todas as varas</button>';
  }

  // Assuntos do CNJ que aparecem nas sentencas do filtro atual. So com os dados do DataJud.
  function preencherAssuntos(d) {
    var rotulo = raiz.querySelector('#jm-assunto-rotulo');
    var sel = raiz.querySelector('#jm-assunto');
    var lista = (d && d.datajud && d.assuntos) || [];
    if (!lista.length) { rotulo.hidden = true; sel.innerHTML = ''; return; }
    rotulo.hidden = false;
    var atual = estado.assunto;
    var temAtual = !atual || lista.some(function (a) { return String(a.codigo) === String(atual); });
    sel.innerHTML = '<option value="">Todos</option>' +
      (temAtual ? '' : '<option value="' + esc(atual) + '" selected>Assunto ' + esc(atual) + '</option>') +
      lista.map(function (a) {
        return '<option value="' + esc(a.codigo) + '"' + (String(a.codigo) === String(atual) ? ' selected' : '') + '>' +
          esc(a.nome) + ' (' + fmtNumero(a.total) + ')</option>';
      }).join('');
    sel.value = atual || '';
  }

  function preencherTribunais(disponiveis) {
    var sel = raiz.querySelector('#jm-tribunal');
    sel.innerHTML = (disponiveis || []).map(function (t) {
      return '<option value="' + esc(t.codigo) + '"' + (t.codigo === estado.tribunal ? ' selected' : '') + '>' + esc(t.nome) + '</option>';
    }).join('');
  }

  // Guarda a analise no endereco (recarregar ou mandar o link abre a mesma analise).
  function guardarNoEndereco() {
    try {
      var url = new URL(window.location.href);
      ['tribunal', 'q', 'de', 'ate', 'orgao', 'assunto', 'tipo'].forEach(function (k) { if (estado[k]) url.searchParams.set(k, estado[k]); else url.searchParams.delete(k); });
      window.history.replaceState(null, '', url.toString());
    } catch (e) { /* navegador antigo: so nao guarda */ }
  }
  function lerEndereco() {
    var p;
    try { p = new URLSearchParams(window.location.search || ''); } catch (e) { return; }
    estado.tribunal = /^[A-Z0-9]{2,8}$/.test(p.get('tribunal') || '') ? p.get('tribunal') : '';
    estado.q = (p.get('q') || '').slice(0, 200);
    estado.de = dataOk(p.get('de'));
    estado.ate = dataOk(p.get('ate'));
    estado.orgao = (p.get('orgao') || '').slice(0, 120);
    estado.assunto = /^\d{1,6}$/.test(p.get('assunto') || '') ? p.get('assunto') : '';
    estado.tipo = /^(criminal|execucao|todos)$/.test(p.get('tipo') || '') ? p.get('tipo') : '';
  }

  function calcular() {
    var alvo = raiz.querySelector('#jm-resultado');
    var pedido = ++estado.pedido;
    alvo.innerHTML = '<div class="panel jm-bloco"><p class="jm-vazio">Calculando…</p></div>';
    guardarNoEndereco();
    mostrarVaraEscolhida();
    return apiGet({ acao: 'jurimetria', tribunal: estado.tribunal, q: estado.q, de: estado.de, ate: estado.ate, orgao: estado.orgao, assunto: estado.assunto, tipo: estado.tipo })
      .then(function (d) {
        if (pedido !== estado.pedido) return;
        // Tribunal pedido nao esta ligado (ou nenhum foi escolhido): usa o primeiro disponivel.
        if (!d.tribunal && d.disponiveis && d.disponiveis.length && estado.tribunal !== d.disponiveis[0].codigo) {
          estado.tribunal = d.disponiveis[0].codigo;
          preencherTribunais(d.disponiveis);
          return calcular();
        }
        estado.dados = d;
        // Sem os dados do CNJ o servidor ignora o assunto: a tela tambem esquece.
        if (!d.datajud || d.assunto == null) estado.assunto = '';
        preencherTribunais(d.disponiveis);
        preencherAssuntos(d);
        var nomes = (d.por_vara || []).map(function (v) { return v.nome; });
        estado.comparar = estado.comparar.filter(function (n) { return nomes.indexOf(n) !== -1; });
        mostrar();
      })
      .catch(function (e) {
        if (pedido !== estado.pedido) return;
        alvo.innerHTML = '<div class="panel jm-bloco"><p class="jm-vazio">' + esc(e.message || 'Não foi possível calcular agora. Tente de novo.') + '</p></div>';
      });
  }

  function ligar() {
    raiz.querySelector('#jm-form').addEventListener('submit', function (ev) {
      ev.preventDefault();
      estado.tribunal = raiz.querySelector('#jm-tribunal').value || estado.tribunal;
      estado.q = String(raiz.querySelector('#jm-q').value || '').trim().slice(0, 200);
      estado.de = dataOk(raiz.querySelector('#jm-de').value);
      estado.ate = dataOk(raiz.querySelector('#jm-ate').value);
      var tipo = raiz.querySelector('#jm-tipo').value;
      estado.tipo = /^(criminal|execucao|todos)$/.test(tipo || '') ? tipo : '';
      var assunto = raiz.querySelector('#jm-assunto').value;
      estado.assunto = /^\d{1,6}$/.test(assunto || '') ? assunto : '';
      try { localStorage.setItem(CHAVE_TRIBUNAL, estado.tribunal); } catch (e) { /* sem localStorage */ }
      calcular();
    });
    raiz.querySelector('#jm-tribunal').addEventListener('change', function (ev) {
      // Cada tribunal tem as suas varas: trocar de tribunal volta para todas e limpa a comparacao.
      estado.tribunal = ev.target.value;
      estado.orgao = '';
      estado.assunto = '';
      raiz.querySelector('#jm-assunto').value = '';
      estado.comparar = [];
      raiz.querySelector('#jm-form').requestSubmit();
    });
    raiz.querySelector('#jm-assunto').addEventListener('change', function () { raiz.querySelector('#jm-form').requestSubmit(); });
    raiz.querySelector('#jm-tipo').addEventListener('change', function () { estado.comparar = []; raiz.querySelector('#jm-form').requestSubmit(); });
    raiz.addEventListener('click', function (ev) {
      var alvo = ev.target;
      var vara = alvo.closest && alvo.closest('[data-vara]');
      if (vara && estado.dados) {
        var v = estado.dados.por_vara[parseInt(vara.getAttribute('data-vara'), 10)];
        if (v) { estado.orgao = v.nome; estado.comparar = []; calcular(); }
        return;
      }
      if (alvo.id === 'jm-todas-varas') { estado.orgao = ''; calcular(); return; }
      if (alvo.id === 'jm-limpar-comparar') { estado.comparar = []; mostrar(); }
    });
    raiz.addEventListener('change', function (ev) {
      var caixa = ev.target;
      if (!caixa.getAttribute || caixa.getAttribute('data-comparar') == null || !estado.dados) return;
      var v = estado.dados.por_vara[parseInt(caixa.getAttribute('data-comparar'), 10)];
      if (!v) return;
      var i = estado.comparar.indexOf(v.nome);
      if (caixa.checked && i === -1 && estado.comparar.length < MAX_COMPARAR) estado.comparar.push(v.nome);
      if (!caixa.checked && i !== -1) estado.comparar.splice(i, 1);
      mostrar();
    });
  }

  function montar(elemento) {
    if (!elemento) return;
    raiz = elemento;
    raiz.innerHTML = htmlBase();
    lerEndereco();
    if (!estado.tribunal) { try { estado.tribunal = localStorage.getItem(CHAVE_TRIBUNAL) || ''; } catch (e) { estado.tribunal = ''; } }
    raiz.querySelector('#jm-q').value = estado.q;
    raiz.querySelector('#jm-de').value = estado.de;
    raiz.querySelector('#jm-ate').value = estado.ate;
    raiz.querySelector('#jm-tipo').value = estado.tipo;
    ligar();
    calcular();
    carregarCalibracao();
  }

  window.JurimetriaUI = { montar: montar, _interno: { estado: estado, fmtTempo: fmtTempo, barraTaxa: barraTaxa, linkSentencas: linkSentencas, fmtMes: fmtMes, mostrar: mostrar, htmlCalibracao: htmlCalibracao, _raiz: function (r) { raiz = r; } } };
})();
