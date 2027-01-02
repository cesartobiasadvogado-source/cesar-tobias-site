/* Quadro "Chance de êxito" na ficha do processo (aba Visão geral). Fala so com /api/jurisprudencia?acao=exito,
   mandando o numero CNJ e a vara da ficha (nunca o nome do cliente). O servidor devolve a fase do processo no banco de
   jurisprudencia e as taxas historicas de casos parecidos; aqui so se decide de que lado o cliente esta (comparando o
   nome do cliente da ficha com as partes da sentenca) e como mostrar. O servidor guarda o resultado por ate 12h,
   entao a sentenca ou o acordao novos podem demorar ate 12h para mudar o quadro. E estatistica, nao previsao. */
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

  // Lado do cliente: o que o escritorio marcou na ficha vale; sem marcacao, compara o nome com as partes da sentenca.
  function ladoEfetivo(d, processo) {
    if (processo.polo_cliente === 'autor') return 'ativo';
    if (processo.polo_cliente === 'reu') return 'passivo';
    return d && d.sentenca ? ladoDoCliente(processo.cliente_nome, d.sentenca.partes) : null;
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
    // Tres faixas, sem contar o parcial dos dois lados: sem corte / corte parcial / reforma total.
    // O destaque e a faixa inteira favoravel ao cliente (sem corte para quem defende, reforma total para quem recorre).
    if (pr.pct_mantida == null) {
      cards = '<p class="ex-vazio">' + poucos(pr.n, d.min_casos) + '</p>';
    } else {
      cards = '<div class="ex-cards">' +
        cartao('Sentença sem nenhum corte', pr.pct_mantida, pr.ic_mantida, fmtNumero(pr.mantida) + ' de ' + fmtNumero(pr.n) + ' recursos parecidos' + faixa(pr.ic_mantida), clienteRecorre === false) +
        cartao('Corte parcial', pr.pct_parcial, pr.ic_parcial, fmtNumero(pr.parcial) + ' de ' + fmtNumero(pr.n) + ' — a sentença fica de pé, mas reduzida' + faixa(pr.ic_parcial), false) +
        cartao('Reforma total', pr.pct_reforma != null && pr.n ? Math.round(100 * pr.reformada / pr.n) : null, null, fmtNumero(pr.reformada) + ' de ' + fmtNumero(pr.n), clienteRecorre === true) +
      '</div>' +
      '<p class="ex-nota">' + (clienteRecorre === true
        ? 'Seu cliente é quem recorre: reforma total é o ganho inteiro; corte parcial ganha só parte.'
        : clienteRecorre === false
          ? 'Seu cliente defende a sentença: sem corte é o ganho inteiro; corte parcial perde parte do valor.'
          : 'Não deu para saber de que lado o cliente está: leia as três faixas sem somar o corte parcial aos dois lados.') + '</p>';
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
        '<td class="ex-num">' + (t.pct_mantida == null ? '—' : t.pct_mantida + '%') + '</td>' +
        '<td class="ex-num">' + (t.n ? Math.round(100 * t.parcial / t.n) + '%' : '—') + '</td>' +
        '<td class="ex-num">' + (t.n ? Math.round(100 * t.reformada / t.n) + '%' : '—') + '</td></tr>';
    }).join('');
    return '<p class="ex-texto">Recursos ' + esc(quemRecorre) + ' julgados por ' + esc(sg.orgao || ('Turmas do ' + d.tribunal)) +
      (sg.desde ? ' desde ' + esc(fmtData(sg.desde).slice(-4)) : '') +
      ', no tema principal da sentença: <strong>' + esc(pr.nome) + '</strong>.</p>' + cards +
      (sg.nota ? '<p class="ex-nota">' + esc(sg.nota) + '</p>' : '') +
      '<details class="ex-detalhe"><summary>Por tema da sentença' + (linhasTurmas ? ' e por órgão julgador' : '') + '</summary>' +
        '<div class="ex-rolagem"><table class="ex-tabela"><thead><tr><th>Tema</th><th class="ex-num">Recursos</th><th class="ex-num">Sem corte</th><th class="ex-num">Corte parcial</th><th class="ex-num">Reforma total</th></tr></thead><tbody>' + linhasTemas + '</tbody></table></div>' +
        (linhasTurmas ? '<p class="ex-texto" style="margin-top:12px;">' + esc(pr.nome) + ', por órgão julgador:</p>' +
          '<div class="ex-rolagem"><table class="ex-tabela"><thead><tr><th>Órgão</th><th class="ex-num">Recursos</th><th class="ex-num">Sem corte</th><th class="ex-num">Corte parcial</th><th class="ex-num">Reforma total</th></tr></thead><tbody>' + linhasTurmas + '</tbody></table></div>' : '') +
      '</details>';
  }

  function detalheSentenca(x) {
    if (!x || x.pct == null) return '';
    return 'procedente total ' + x.pct_total + '% · parcial ' + x.pct_parcial + '% · improcedente ' + x.pct_improcedente + '%';
  }
  function cartaoProcedencia(rotulo, x, destaque, lado) {
    if (!x) return '';
    // Cliente reu: o numero grande e o favoravel a ele (improcedencia), com a margem espelhada.
    var reu = lado === 'passivo' && x.pct != null;
    var numero = reu ? x.pct_improcedente : x.pct;
    var ic = reu && x.ic ? [100 - x.ic[1], 100 - x.ic[0]] : x.ic;
    var sub = x.pct == null
      ? 'Só ' + fmtNumero(x.merito) + ' sentença(s) de mérito: poucos casos, sem taxa.'
      : (reu ? '<strong>Improcedência</strong> (favorável ao seu cliente) em ' : 'em ') + fmtNumero(x.merito) + ' sentenças de mérito' + faixa(ic) + '<br>' + detalheSentenca(x);
    return cartao(rotulo, numero, ic, sub, destaque);
  }
  function quadroPrimeiroGrau(d, lado) {
    var pg = d.primeiro_grau;
    var tema = pg.tema;
    var temaVara = tema && tema.vara && tema.vara.pct != null;
    var temaTribunal = tema && tema.tribunal && tema.tribunal.pct != null;
    var html = '<p class="ex-texto">O processo ainda não tem sentença no banco. ';
    if (tema && (temaVara || temaTribunal)) {
      // Com tema e amostra suficiente, o destaque e o recorte do tema; o geral vai como contexto, sem destaque.
      html += (lado === 'passivo' ? 'Improcedência (seu cliente é o réu)' : 'Procedência <strong>do autor</strong>') + ' em casos de <strong>' + esc(tema.nome) + '</strong> (' + esc(pg.periodo) + ', fase de conhecimento):</p>' +
        '<div class="ex-cards">' +
        cartaoProcedencia('Nesta vara, neste tema', tema.vara, !!temaVara, lado) +
        cartaoProcedencia('No ' + d.tribunal + ', neste tema', tema.tribunal, !temaVara && !!temaTribunal, lado) +
        '</div>' +
        '<p class="ex-nota">Contexto geral da vara (todos os temas, sem cara de chance deste caso): ' +
        (pg.vara && pg.vara.pct != null ? 'procedência do autor de ' + pg.vara.pct + '% em ' + fmtNumero(pg.vara.merito) + ' sentenças de mérito nesta vara; ' : '') +
        'no ' + esc(d.tribunal) + ', ' + (pg.tribunal.pct == null ? 'poucos casos' : pg.tribunal.pct + '% em ' + fmtNumero(pg.tribunal.merito) + ' sentenças de mérito') + '.</p>';
    } else {
      // Sem tema (ou poucos casos do tema): so contexto da vara, sem numero grande de "chance".
      html += 'Sem recorte pelo tema deste caso' + (tema ? ' (' + esc(tema.nome) + ': poucos casos na base)' : '') +
        ', o que dá para mostrar é só o contexto geral — não é a chance deste processo:</p>' +
        '<div class="ex-cards">' +
        cartaoProcedencia((lado === 'passivo' ? 'Nesta vara' : 'Procedência do autor nesta vara') + ' (todos os temas)', pg.vara, false, lado) +
        cartaoProcedencia((lado === 'passivo' ? 'No ' : 'Procedência do autor no ') + d.tribunal + ' (todos os temas)', pg.tribunal, false, lado) +
        '</div>';
    }
    html += '<p class="ex-nota">' + (lado === 'passivo'
        ? 'Número grande: sentenças em que o autor perdeu tudo. A parcial, que concede parte do pedido, não entra nele. '
        : lado === 'ativo' ? 'Seu cliente é o autor: a procedência inclui a parcial, que concede só parte do pedido. '
          : 'Procedência é taxa do autor: se o seu cliente é o réu, leia ao contrário (improcedência é o resultado favorável a ele; parcial concede parte do pedido). ') +
      'O banco de sentenças começa em jan/2026: sentença anterior a isso não aparece aqui.' +
      (pg.cnj && pg.cnj.corrigidas ? ' ' + fmtNumero(pg.cnj.corrigidas) + ' sentença(s) tiveram o resultado corrigido pelo julgamento registrado no CNJ.' : '') +
      '</p>';
    return html;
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

  // Atalho para a aba Jurimetria ja filtrada pela vara. So com o nome da vara como esta no banco de sentencas (o filtro e exato).
  var BASE_SENTENCAS = { TJAP: 'TJAPS', TRT8: 'TRT8S', TRF1: 'TRF1S' };
  function linkDaVara(d) {
    var vara = (d.sentenca && d.sentenca.vara) || (d.primeiro_grau && d.primeiro_grau.vara_no_banco);
    if (!vara || !BASE_SENTENCAS[d.tribunal]) return '';
    return '<a class="ex-vara" href="painel-jurimetria.html?tribunal=' + BASE_SENTENCAS[d.tribunal] + '&amp;orgao=' + encodeURIComponent(vara) + '#sec-jurimetria">Ver como essa vara julga →</a>';
  }

  function montarQuadro(d, processo) {
    if (!d || !d.suportado) {
      return '<p class="ex-vazio">' + (d && d.motivo === 'tribunal'
        ? 'Por enquanto o Termômetro do Processo cobre processos do TRT8, do TJAP e da Justiça Federal da 1ª Região.'
        : 'Preencha o número completo do processo (formato CNJ) para o Termômetro do Processo calcular a chance.') + '</p>';
    }
    d._orgao = processo.orgao_julgador || '';
    var lado = ladoEfetivo(d, processo);
    var corpo = '';
    if (d.sentenca) corpo += quadroSentenca(d, lado);
    if (d.fase === 'acordao') corpo += quadroAcordao(d, lado);
    else if (d.fase === 'sentenca') {
      corpo += d.segundo_grau ? quadroSegundoGrau(d, lado)
        : '<p class="ex-nota">' + (d.sem_temas
          ? 'Não achei na sentença um dos temas que o quadro conhece, então não há taxa para o recurso.'
          : 'A sentença não traz procedência nem improcedência no texto (ou é parcial sem lado claro): sem taxa para o recurso.') + '</p>';
    } else if (d.fase === 'antes_sentenca') corpo += quadroPrimeiroGrau(d, lado);
    return corpo + linkDaVara(d) +
      '<p class="ex-nota">Taxa histórica de casos parecidos no banco de jurisprudência da VERO, não previsão deste processo. Uso interno. ' +
      'O resultado de cada julgado é lido no texto (estimativa) e o banco do 2º grau só tem acórdãos com ementa. ' +
      'O resultado fica guardado por até 12 horas: sentença ou acórdão novos podem demorar até 12h para mudar o quadro.</p>';
  }

  // ---------- Lado do cliente e registro da taxa mostrada (calibracao, aba Jurimetria) ----------
  function apiPost(acao, corpo) {
    return comSessao(function () {
      return fetch('/api/painel?acao=' + acao, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token() }, body: JSON.stringify(corpo) });
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) throw new Error((d && d.erro) || ('Erro ' + r.status));
        return d;
      });
    });
  }

  var RESULTADOS_SENTENCA = { procedente: 1, parcialmente_procedente: 1, improcedente: 1 };
  var RESULTADOS_ACORDAO = { provido: 1, parcialmente_provido: 1, nao_provido: 1, nao_conhecido: 1 };

  // O que mandar para a calibracao, ou null. So numero interno do processo, fase, recorte, tema e taxas: nunca nome nem CNJ.
  // Antes da sentenca a taxa guardada e SEMPRE a procedencia do autor (e o que o servidor confere com o desfecho), e so
  // quando ha numero em destaque (tema com amostra). Na fase de sentenca e a de sentenca mantida sem corte.
  function registroDe(d, processo) {
    if (!d || !d.suportado || !processo || !processo.id) return null;
    var reg = { processo_id: processo.id, fase: d.fase, versao_calculo: 'exito-v1' };
    var lado = ladoEfetivo(d, processo);
    if (lado) reg.polo_cliente = lado === 'ativo' ? 'autor' : 'reu';
    if (d.sentenca && RESULTADOS_SENTENCA[d.sentenca.resultado]) reg.desfecho_sentenca = d.sentenca.resultado;
    if (d.acordao && RESULTADOS_ACORDAO[d.acordao.resultado]) reg.desfecho_acordao = d.acordao.resultado;
    if (d.fase === 'antes_sentenca') {
      var tema = d.primeiro_grau && d.primeiro_grau.tema;
      var recorte = tema && tema.vara && tema.vara.pct != null ? 'vara' : tema && tema.tribunal && tema.tribunal.pct != null ? 'tribunal' : null;
      if (!recorte) return null;
      var x = tema[recorte];
      reg.recorte = recorte; reg.tema = tema.nome; reg.n = x.merito; reg.taxa_prevista = x.pct;
      reg.taxa_total = x.pct_total; reg.taxa_parcial = x.pct_parcial; reg.taxa_improcedente = x.pct_improcedente;
      return reg;
    }
    if (d.fase === 'sentenca') {
      var pr = d.segundo_grau && d.segundo_grau.temas && d.segundo_grau.temas[0];
      if (pr && pr.pct_mantida != null) {
        reg.recorte = 'recurso'; reg.tema = pr.nome; reg.n = pr.n; reg.taxa_prevista = pr.pct_mantida; reg.taxa_parcial = pr.pct_parcial;
      }
      return reg.taxa_prevista != null || reg.desfecho_sentenca ? reg : null;
    }
    return d.fase === 'acordao' && (reg.desfecho_acordao || reg.desfecho_sentenca) ? reg : null;
  }

  function htmlPolo(processo) {
    var atual = processo.polo_cliente || '';
    function op(v, t) { return '<option value="' + v + '"' + (atual === v ? ' selected' : '') + '>' + t + '</option>'; }
    return '<div class="ex-polo"><label class="ex-polo-rotulo">Seu cliente é' +
      '<select class="ex-polo-sel">' + op('', 'Não informado') + op('autor', 'Autor (quem pede)') + op('reu', 'Réu (quem se defende)') + '</select></label>' +
      '<span class="ex-polo-msg" aria-live="polite"></span></div>';
  }

  function montar(el, processo) {
    if (!el || !processo) return;
    el.innerHTML = (processo.id ? htmlPolo(processo) : '') + '<div class="ex-corpo"></div>';
    var corpo = el.querySelector('.ex-corpo');
    var dados = null;
    var sel = processo.id ? el.querySelector('.ex-polo-sel') : null;
    if (sel) {
      var msg = el.querySelector('.ex-polo-msg');
      sel.addEventListener('change', function () {
        var novo = sel.value;
        var antes = processo.polo_cliente || '';
        sel.disabled = true;
        msg.textContent = 'Salvando…';
        apiPost('processo_manual_polo_atualizar', { id: processo.id, polo_cliente: novo })
          .then(function () {
            processo.polo_cliente = novo || null;
            msg.textContent = 'Salvo.';
            if (dados) corpo.innerHTML = montarQuadro(dados, processo);
          })
          .catch(function () { sel.value = antes; msg.textContent = 'Não foi possível salvar agora.'; })
          .then(function () { sel.disabled = false; });
      });
    }
    if (!processo.numero_cnj) { corpo.innerHTML = montarQuadro(null, processo); return; }
    corpo.innerHTML = '<p class="ex-vazio">Calculando a partir do banco de jurisprudência…</p>';
    var assunto = ((processo.datajud_meta && processo.datajud_meta.assuntos) || []).join('; ') +
      (processo.classe_processual ? '; ' + processo.classe_processual : '') +
      (processo.area_direito ? '; ' + processo.area_direito : '');
    apiGet({ acao: 'exito', numero: processo.numero_cnj, orgao: processo.orgao_julgador || '', assunto: assunto })
      .then(function (d) {
        dados = d;
        corpo.innerHTML = montarQuadro(d, processo);
        // Registro em segundo plano: falhar aqui nao muda nada na tela.
        var reg = registroDe(d, processo);
        if (reg) apiPost('termometro_registrar', reg).catch(function () {});
      })
      .catch(function (e) {
        corpo.innerHTML = '<p class="ex-vazio">' + (e && e.status === 503 ? 'A pesquisa de jurisprudência ainda não foi ligada.' : 'Não foi possível calcular agora. Abra a ficha de novo em alguns minutos.') + '</p>';
      });
  }

  window.ExitoUI = { montar: montar, _interno: { ladoDoCliente: ladoDoCliente, montarQuadro: montarQuadro, registroDe: registroDe } };
})();
