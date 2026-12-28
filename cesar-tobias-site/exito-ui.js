/* Quadro "Chance de êxito" na ficha do processo (aba Visão geral). Fala so com /api/jurisprudencia?acao=exito,
   mandando o numero CNJ e a vara da ficha (nunca o nome do cliente). O servidor devolve a fase do processo no banco de
   jurisprudencia e as taxas historicas de casos parecidos; aqui so se decide de que lado o cliente esta (comparando o
   nome do cliente da ficha com as partes da sentenca) e como mostrar. Toda vez que a ficha abre o numero e refeito,
   entao ele muda sozinho quando a sentenca ou o acordao chegam ao banco. E estatistica, nao previsao do caso. */
(function () {
  'use strict';

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function token() { try { return sessionStorage.getItem('painel_token') || ''; } catch (e) { return ''; } }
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
  function fmtData(v) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || '')); return m ? m[3] + '/' + m[2] + '/' + m[1] : ''; }
  function normal(t) { return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim(); }
  var LIGACOES = { de: 1, da: 1, do: 1, dos: 1, das: 1, e: 1 };

  // De que lado o cliente esta: 'ativo', 'passivo' ou null (nao deu para saber). Basta o nome do cliente bater com o
  // comeco de uma das partes (pelo menos 2 palavras do nome do cliente, sem "de/da/dos").
  function ladoDoCliente(cliente, partes) {
    var palavras = normal(cliente).split(' ').filter(function (w) { return w.length >= 2 && !LIGACOES[w]; });
    if (palavras.length < 2 || !partes) return null;
    function bate(nome) {
      var n = ' ' + normal(nome) + ' ';
      var achadas = palavras.filter(function (w) { return n.indexOf(' ' + w + ' ') !== -1; }).length;
      return achadas >= Math.min(palavras.length, 3) || (palavras.length >= 2 && achadas >= 2 && achadas === palavras.length);
    }
    var a = partes.ativo && bate(partes.ativo);
    var p = partes.passivo && bate(partes.passivo);
    if (a && !p) return 'ativo';
    if (p && !a) return 'passivo';
    return null;
  }

  function faixa(ic) { return ic ? ' <span class="ex-ic" title="Margem de 95%: quanto o número pode variar só pelo tamanho da amostra">(' + ic[0] + ' a ' + ic[1] + '%)</span>' : ''; }
  function cartao(rotulo, pct, ic, sub, destaque) {
    return '<div class="ex-card' + (destaque ? ' ex-card-destaque' : '') + '">' +
      '<div class="ex-card-rotulo">' + esc(rotulo) + '</div>' +
      '<div class="ex-numero">' + (pct == null ? '—' : pct + '%') + '</div>' +
      '<div class="ex-sub">' + sub + '</div>' +
    '</div>';
  }
  function poucos(n, min) { return 'Só ' + fmtNumero(n) + ' recurso(s) parecido(s): menos de ' + min + ', sem taxa.'; }

  // Recurso de quem esta no banco (recorrente = 'reu' ou 'autor') x lado do cliente -> o que mostrar.
  function quadroSegundoGrau(d, lado) {
    var sg = d.segundo_grau;
    var recorrenteLado = sg.recorrente === 'reu' ? 'passivo' : 'ativo';
    var clienteRecorre = lado ? lado === recorrenteLado : null;
    var pr = sg.temas[0];
    var trabalho = d.area === 'trabalho';
    var quemRecorre = sg.recorrente === 'reu' ? (trabalho ? 'da parte ré (reclamada)' : 'da parte ré') : (trabalho ? 'da parte autora (reclamante)' : 'da parte autora');
    var cards;
    if (pr.pct_mantida == null) {
      cards = '<p class="ex-vazio">' + poucos(pr.n, d.min_casos) + '</p>';
    } else if (clienteRecorre) {
      cards = '<div class="ex-cards">' +
        cartao('Chance de reformar a sentença', pr.pct_reforma, pr.ic_reforma, 'no todo ou em parte, em ' + fmtNumero(pr.n) + ' recursos parecidos' + faixa(pr.ic_reforma), true) +
        cartao('Reforma total', Math.round(100 * pr.reformada / pr.n), null, fmtNumero(pr.reformada) + ' de ' + fmtNumero(pr.n), false) +
      '</div>';
    } else {
      cards = '<div class="ex-cards">' +
        cartao(clienteRecorre === false ? 'Chance de manter a sentença' : 'Sentença de pé no 2º grau', pr.pct_de_pe, pr.ic_de_pe, 'no todo ou em parte, em ' + fmtNumero(pr.n) + ' recursos parecidos' + faixa(pr.ic_de_pe), true) +
        cartao('Sem nenhum corte', pr.pct_mantida, pr.ic_mantida, 'recurso não provido ou não conhecido' + faixa(pr.ic_mantida), false) +
      '</div>';
    }
    var linhasTemas = sg.temas.map(function (t) {
      return '<tr><th scope="row">' + esc(t.nome) + '</th>' +
        '<td class="ex-num">' + fmtNumero(t.n) + '</td>' +
        '<td class="ex-num">' + (t.pct_mantida == null ? '—' : t.pct_mantida + '%') + '</td>' +
        '<td class="ex-num">' + (t.n ? Math.round(100 * t.parcial / t.n) + '%' : '—') + '</td>' +
        '<td class="ex-num">' + (t.n ? Math.round(100 * t.reformada / t.n) + '%' : '—') + '</td></tr>';
    }).join('');
    var turmaFicha = normal(d._orgao || '');
    var linhasTurmas = (sg.por_turma || []).map(function (t) {
      var sua = turmaFicha && turmaFicha.indexOf(normal(t.turma)) !== -1;
      return '<tr' + (sua ? ' class="ex-sua"' : '') + '><th scope="row">' + esc(t.turma) + (sua ? ' <span class="chip neutral">deste processo</span>' : '') + '</th>' +
        '<td class="ex-num">' + fmtNumero(t.n) + '</td>' +
        '<td class="ex-num">' + (t.pct_de_pe == null ? '—' : t.pct_de_pe + '%') + '</td>' +
        '<td class="ex-num">' + (t.pct_mantida == null ? '—' : t.pct_mantida + '%') + '</td></tr>';
    }).join('');
    return '<p class="ex-texto">Recursos ' + esc(quemRecorre) + ' julgados por ' + esc(sg.orgao || ('Turmas do ' + d.tribunal)) +
      (sg.desde ? ' desde ' + esc(fmtData(sg.desde).slice(-4)) : '') +
      ', no tema principal da sentença: <strong>' + esc(pr.nome) + '</strong>.</p>' + cards +
      (sg.nota ? '<p class="ex-nota">' + esc(sg.nota) + '</p>' : '') +
      '<details class="ex-detalhe"><summary>Por tema da sentença' + (linhasTurmas ? ' e por órgão julgador' : '') + '</summary>' +
        '<div class="ex-rolagem"><table class="ex-tabela"><thead><tr><th>Tema</th><th class="ex-num">Recursos</th><th class="ex-num">Sem corte</th><th class="ex-num">Corte parcial</th><th class="ex-num">Reforma total</th></tr></thead><tbody>' + linhasTemas + '</tbody></table></div>' +
        (linhasTurmas ? '<p class="ex-texto" style="margin-top:12px;">' + esc(pr.nome) + ', por órgão julgador:</p>' +
          '<div class="ex-rolagem"><table class="ex-tabela"><thead><tr><th>Órgão</th><th class="ex-num">Recursos</th><th class="ex-num">De pé</th><th class="ex-num">Sem corte</th></tr></thead><tbody>' + linhasTurmas + '</tbody></table></div>' : '') +
      '</details>';
  }

  function quadroPrimeiroGrau(d) {
    var pg = d.primeiro_grau;
    var v = pg.vara;
    var t = pg.tribunal;
    var cards = '<div class="ex-cards">' +
      (v ? cartao('Procedência nesta vara', v.pct, v.ic, v.pct == null ? poucos(v.merito, d.min_casos).replace('recurso(s) parecido(s)', 'sentença(s) de mérito') : 'total ou parcial, em ' + fmtNumero(v.merito) + ' sentenças de mérito' + faixa(v.ic), true) : '') +
      cartao('Procedência no ' + d.tribunal, t.pct, t.ic, 'total ou parcial, em ' + fmtNumero(t.merito) + ' sentenças de mérito' + faixa(t.ic), !v) +
    '</div>';
    return '<p class="ex-texto">O processo ainda não tem sentença no banco. Taxa de procedência das sentenças de mérito (' + esc(pg.periodo) + ', fase de conhecimento)' +
      (v ? '' : '. A vara da ficha não bateu com as do banco; confira o campo "Órgão julgador / Vara" em Dados do processo') + '.</p>' + cards +
      '<p class="ex-nota">O banco de sentenças começa em jan/2026: se a sentença saiu antes disso, ela não aparece aqui.</p>';
  }

  function quadroSentenca(d, lado) {
    var s = d.sentenca;
    var ladoTxt = lado === 'ativo' ? ' (seu cliente é o autor)' : lado === 'passivo' ? ' (seu cliente é o réu)' : '';
    return '<p class="ex-texto"><strong>Sentença:</strong> ' + esc(s.resultado_nome) + (s.data ? ', publicada em ' + esc(fmtData(s.data)) : '') +
      (s.vara ? ' (' + esc(s.vara) + ')' : '') + esc(ladoTxt) + '.</p>';
  }

  function quadroAcordao(d, lado) {
    var a = d.acordao;
    var quem = a.recorrente === 'reu' ? 'da parte ré' : a.recorrente === 'autor' ? 'da parte autora' : '';
    var bom = null;
    if (lado && a.recorrente && a.resultado) {
      var clienteRecorreu = (a.recorrente === 'reu') === (lado === 'passivo');
      var provido = a.resultado === 'provido' || a.resultado === 'parcialmente_provido';
      bom = clienteRecorreu ? provido : !provido;
    }
    return '<p class="ex-texto"><strong>O 2º grau já julgou:</strong> ' + esc(a.resultado_nome) + (quem ? ' (recurso ' + esc(quem) + ')' : '') +
      (a.orgao ? ', ' + esc(a.orgao) : '') + (a.data ? ', em ' + esc(fmtData(a.data)) : '') + '.' +
      (bom === true ? ' <span class="chip good">favorável ao seu cliente</span>' : bom === false ? ' <span class="chip warn">desfavorável ao seu cliente</span>' : '') + '</p>' +
      '<p class="ex-nota">Daqui em diante (recurso ao tribunal superior) o banco ainda não tem estatística.</p>';
  }

  function montarQuadro(d, processo) {
    if (!d || !d.suportado) {
      return '<p class="ex-vazio">' + (d && d.motivo === 'tribunal'
        ? 'Por enquanto a chance de êxito cobre processos do TRT8, do TJAP e da Justiça Federal da 1ª Região.'
        : 'Preencha o número completo do processo (formato CNJ) para calcular a chance de êxito.') + '</p>';
    }
    d._orgao = processo.orgao_julgador || '';
    var lado = d.sentenca ? ladoDoCliente(processo.cliente_nome, d.sentenca.partes) : null;
    var corpo = '';
    if (d.sentenca) corpo += quadroSentenca(d, lado);
    if (d.fase === 'acordao') corpo += quadroAcordao(d, lado);
    else if (d.fase === 'sentenca') {
      corpo += d.segundo_grau ? quadroSegundoGrau(d, lado)
        : '<p class="ex-nota">' + (d.sem_temas
          ? 'Não achei na sentença um dos temas que o quadro conhece, então não há taxa para o recurso.'
          : 'A sentença não traz procedência nem improcedência no texto (ou é parcial sem lado claro): sem taxa para o recurso.') + '</p>';
    } else if (d.fase === 'antes_sentenca') corpo += quadroPrimeiroGrau(d);
    return corpo +
      '<p class="ex-nota">Taxa histórica de casos parecidos no banco de jurisprudência da VERO, não previsão deste processo. Uso interno. ' +
      'O resultado de cada julgado é lido no texto (estimativa) e o banco do 2º grau só tem acórdãos com ementa. ' +
      'Recalculado a cada vez que a ficha abre: muda sozinho quando a sentença ou o acórdão chegam ao banco.</p>';
  }

  function montar(el, processo) {
    if (!el || !processo) return;
    if (!processo.numero_cnj) { el.innerHTML = montarQuadro(null, processo); return; }
    el.innerHTML = '<p class="ex-vazio">Calculando a partir do banco de jurisprudência…</p>';
    apiGet({ acao: 'exito', numero: processo.numero_cnj, orgao: processo.orgao_julgador || '' })
      .then(function (d) { el.innerHTML = montarQuadro(d, processo); })
      .catch(function (e) {
        el.innerHTML = '<p class="ex-vazio">' + (e && e.status === 503 ? 'A pesquisa de jurisprudência ainda não foi ligada.' : 'Não foi possível calcular agora. Abra a ficha de novo em alguns minutos.') + '</p>';
      });
  }

  window.ExitoUI = { montar: montar, _interno: { ladoDoCliente: ladoDoCliente, montarQuadro: montarQuadro } };
})();
