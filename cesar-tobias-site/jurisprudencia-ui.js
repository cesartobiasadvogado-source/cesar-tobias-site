/* Aba "Jurisprudência": pesquisa nos precedentes qualificados (STF, STJ, TST, TNU, TRF1, TRT8, TJAP)
   guardados no banco proprio da jurisprudencia. Fala so com /api/jurisprudencia (token da sessao no
   cabecalho, mesmo padrao do painel-app.js). */
(function () {
  'use strict';

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function token() { try { return sessionStorage.getItem('painel_token') || ''; } catch (e) { return ''; } }
  function apiGet(params) {
    var qs = Object.keys(params).filter(function (k) { return params[k] !== '' && params[k] != null; })
      .map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]); }).join('&');
    return fetch('/api/jurisprudencia' + (qs ? '?' + qs : ''), { cache: 'no-store', headers: { 'Authorization': 'Bearer ' + token() } })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) {
          if (!r.ok) { var e = new Error((d && d.erro) || ('Erro ' + r.status)); e.status = r.status; throw e; }
          return d;
        });
      });
  }
  // aceita "2026-12-03", "2026-12-04T17:49:32Z" e "03/12/2026"
  function fmtData(v) {
    if (!v) return '';
    var s = String(v);
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(s)) return s;
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (!m) return '';
    if (s.length > 10) {
      var d = new Date(s);
      if (!isNaN(d.getTime())) {
        try { return d.toLocaleDateString('pt-BR', { timeZone: 'America/Belem' }); } catch (e) { /* segue */ }
      }
    }
    return m[3] + '/' + m[2] + '/' + m[1];
  }
  function fmtNumero(n) { try { return Number(n).toLocaleString('pt-BR'); } catch (e) { return String(n); } }
  function paragrafos(t) { return esc(t).replace(/\n+/g, '<br>'); }

  var estado = { q: '', tribunal: '', especie: '', com_tese: '', pagina: 1, ultimo: null };
  var raiz = null;

  function htmlBase() {
    return '' +
      '<div class="juris">' +
        '<div class="panel juris-busca">' +
          '<form id="juris-form" autocomplete="off">' +
            '<label class="juris-rotulo" for="juris-q">O que você procura?</label>' +
            '<div class="juris-linha">' +
              '<input id="juris-q" class="juris-campo" type="search" maxlength="200" placeholder="Ex.: adicional de periculosidade, juros capitalizados, Tema 1474, Súmula 676">' +
              '<button type="submit" class="juris-botao">Pesquisar</button>' +
            '</div>' +
            '<div class="juris-filtros">' +
              '<label>Tribunal <select id="juris-tribunal"><option value="">Todos</option></select></label>' +
              '<label>Tipo <select id="juris-especie"><option value="">Todos</option></select></label>' +
              '<label class="juris-check"><input type="checkbox" id="juris-com-tese"> Só com tese firmada</label>' +
            '</div>' +
          '</form>' +
          '<p class="juris-info" id="juris-info">Carregando a base…</p>' +
        '</div>' +
        '<div id="juris-resultados" aria-live="polite"></div>' +
      '</div>';
  }

  function preencherOpcoes(dados) {
    var selT = raiz.querySelector('#juris-tribunal');
    var selE = raiz.querySelector('#juris-especie');
    (dados.tribunais || []).forEach(function (t) {
      selT.insertAdjacentHTML('beforeend', '<option value="' + esc(t.codigo) + '">' + esc(t.nome) + ' (' + fmtNumero(t.total) + ')</option>');
    });
    (dados.especies || []).forEach(function (e) {
      selE.insertAdjacentHTML('beforeend', '<option value="' + esc(e.codigo) + '">' + esc(e.nome) + ' (' + fmtNumero(e.total) + ')</option>');
    });
    selT.value = estado.tribunal; selE.value = estado.especie;
    var info = fmtNumero(dados.total || 0) + ' precedentes qualificados';
    if (dados.ultima_coleta) info += ' · base atualizada em ' + fmtData(dados.ultima_coleta);
    info += '. Fonte: Banco Nacional de Precedentes (CNJ) e dados abertos do STJ.';
    raiz.querySelector('#juris-info').textContent = info;
  }

  function cartao(p) {
    var titulo = esc(p.tribunal) + ' · ' + esc(p.especie_nome) + ' nº ' + esc(p.numero);
    var meta = [];
    if (p.orgao_julgador) meta.push('Órgão julgador: ' + esc(p.orgao_julgador));
    if (p.data_julgamento) meta.push('Julgamento: ' + esc(fmtData(p.data_julgamento)));
    if (p.data_afetacao) meta.push('Afetação: ' + esc(fmtData(p.data_afetacao)));
    if (p.atualizado_em) meta.push('Atualizado em ' + esc(fmtData(p.atualizado_em)));
    var corpo = '';
    if (p.tese) corpo += '<div class="juris-bloco"><span class="juris-bloco-rotulo">Tese</span><p>' + paragrafos(p.tese) + '</p></div>';
    if (p.questao) {
      if (p.tese) corpo += '<details class="juris-bloco"><summary>Questão submetida a julgamento</summary><p>' + paragrafos(p.questao) + '</p></details>';
      else corpo += '<div class="juris-bloco"><span class="juris-bloco-rotulo">Questão em discussão (ainda sem tese)</span><p>' + paragrafos(p.questao) + '</p></div>';
    }
    if (!corpo) corpo = '<p class="juris-vazio-texto">Sem texto de tese ou questão nesta fonte. Abra no tribunal para ler.</p>';
    var processos = (p.processos || []).map(function (pr) {
      var nome = esc(pr.numero) + (pr.relator ? ' (rel. ' + esc(pr.relator) + ')' : '');
      return pr.link ? '<a href="' + esc(pr.link) + '" target="_blank" rel="noopener noreferrer">' + nome + '</a>' : nome;
    });
    return '' +
      '<article class="panel juris-item">' +
        '<header class="juris-item-topo">' +
          '<h3 class="juris-item-titulo">' + titulo + '</h3>' +
          (p.situacao ? '<span class="juris-situacao">' + esc(p.situacao) + '</span>' : '') +
        '</header>' +
        corpo +
        (meta.length ? '<p class="juris-meta">' + meta.join(' · ') + '</p>' : '') +
        (processos.length ? '<p class="juris-meta">Processos paradigma: ' + processos.join(', ') + '</p>' : '') +
        '<div class="juris-acoes">' +
          '<a class="juris-link" href="' + esc(p.link) + '" target="_blank" rel="noopener noreferrer">Abrir no Banco Nacional de Precedentes</a>' +
          (p.tese ? '<button type="button" class="juris-copiar" data-id="' + esc(p.id) + '" title="Copia tribunal, número, processo paradigma, tese, situação e link">Copiar citação</button>' : '') +
        '</div>' +
      '</article>';
  }

  function hojeBelem() {
    try { return new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Belem' }); } catch (e) { return fmtData(new Date().toISOString().slice(0, 10)); }
  }
  // Citacao para a peca: so com os dados que a fonte traz (nada inventado). Ex.:
  // STJ, Recurso repetitivo nº 1474, processo paradigma REsp 2252171, rel. X, Segunda Seção, julgado em 01/02/2026.
  // Tese: "...". Situação: Afetado (atualizado em 03/12/2026). Disponível em: <link>. Acesso em: 04/12/2026.
  function textoParaCopiar(p, hoje) {
    var cab = p.tribunal + ', ' + p.especie_nome + ' nº ' + p.numero;
    var pr = (p.processos || [])[0];
    if (pr) cab += ', ' + (pr.paradigma || (p.processos || []).length === 1 ? 'processo paradigma ' : 'processo ') + pr.numero + (pr.relator ? ', rel. ' + pr.relator : '');
    if (p.orgao_julgador) cab += ', ' + p.orgao_julgador;
    if (p.data_julgamento) cab += ', julgado em ' + fmtData(p.data_julgamento);
    var partes = [cab + '.', 'Tese: "' + String(p.tese || '').replace(/\s*\n+\s*/g, ' ') + '".'];
    if (p.situacao) partes.push('Situação: ' + p.situacao.replace(/\s*\n+\s*/g, ' ').replace(/\.$/, '') + (p.atualizado_em ? ' (atualizado em ' + fmtData(p.atualizado_em) + ')' : '') + '.');
    if (p.link) partes.push('Disponível em: ' + p.link + '. Acesso em: ' + (hoje || hojeBelem()) + '.');
    return partes.join(' ');
  }

  function mostrarResultados(dados) {
    var alvo = raiz.querySelector('#juris-resultados');
    estado.ultimo = dados;
    if (!dados.total) {
      alvo.innerHTML = '<div class="empty-state"><div class="msg">Nenhum precedente encontrado. Tente outras palavras ou tire os filtros.</div></div>';
      return;
    }
    var ini = (dados.pagina - 1) * dados.por_pagina + 1;
    var fim = ini + dados.resultados.length - 1;
    var paginas = Math.ceil(dados.total / dados.por_pagina);
    var nav = '<div class="juris-paginas">' +
      '<button type="button" class="juris-pag" data-pag="' + (dados.pagina - 1) + '"' + (dados.pagina <= 1 ? ' disabled' : '') + '>Anterior</button>' +
      '<span>Página ' + dados.pagina + ' de ' + Math.min(paginas, 50) + '</span>' +
      '<button type="button" class="juris-pag" data-pag="' + (dados.pagina + 1) + '"' + (dados.pagina >= Math.min(paginas, 50) ? ' disabled' : '') + '>Próxima</button>' +
    '</div>';
    alvo.innerHTML =
      '<p class="juris-contagem">' + fmtNumero(dados.total) + (dados.total === 1 ? ' precedente encontrado' : ' precedentes encontrados') +
        (dados.total > dados.por_pagina ? ' · mostrando ' + ini + ' a ' + fim : '') + '</p>' +
      dados.resultados.map(cartao).join('') +
      (paginas > 1 ? nav : '');
  }

  function pesquisar(pagina) {
    estado.pagina = pagina || 1;
    var alvo = raiz.querySelector('#juris-resultados');
    if (!estado.q && !estado.tribunal && !estado.especie) {
      alvo.innerHTML = '<div class="empty-state"><div class="msg">Digite um assunto ou o número do precedente e clique em Pesquisar.</div></div>';
      return;
    }
    alvo.innerHTML = '<div class="empty-state"><div class="msg">Pesquisando…</div></div>';
    try {
      var url = new URL(window.location.href);
      ['q', 'tribunal', 'especie', 'com_tese'].forEach(function (k) { if (estado[k]) url.searchParams.set(k, estado[k]); else url.searchParams.delete(k); });
      if (estado.pagina > 1) url.searchParams.set('pagina', estado.pagina); else url.searchParams.delete('pagina');
      window.history.replaceState(null, '', url.toString());
    } catch (e) { /* navegador antigo: so nao guarda a pesquisa no endereco */ }
    apiGet({ q: estado.q, tribunal: estado.tribunal, especie: estado.especie, com_tese: estado.com_tese, pagina: estado.pagina })
      .then(mostrarResultados)
      .catch(function (e) {
        alvo.innerHTML = '<div class="empty-state"><div class="msg">' + esc(e.message || 'Não foi possível pesquisar agora.') + '</div></div>';
      });
  }

  function ligar() {
    var form = raiz.querySelector('#juris-form');
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      estado.q = raiz.querySelector('#juris-q').value.trim();
      estado.tribunal = raiz.querySelector('#juris-tribunal').value;
      estado.especie = raiz.querySelector('#juris-especie').value;
      estado.com_tese = raiz.querySelector('#juris-com-tese').checked ? '1' : '';
      pesquisar(1);
    });
    ['#juris-tribunal', '#juris-especie', '#juris-com-tese'].forEach(function (sel) {
      raiz.querySelector(sel).addEventListener('change', function () { form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit')); });
    });
    raiz.querySelector('#juris-resultados').addEventListener('click', function (ev) {
      var pag = ev.target.closest('.juris-pag');
      if (pag && !pag.disabled) { pesquisar(parseInt(pag.getAttribute('data-pag'), 10)); raiz.scrollIntoView({ behavior: 'smooth' }); return; }
      var copiar = ev.target.closest('.juris-copiar');
      if (copiar && estado.ultimo) {
        var id = copiar.getAttribute('data-id');
        var p = estado.ultimo.resultados.filter(function (r) { return String(r.id) === id; })[0];
        if (!p) return;
        var texto = textoParaCopiar(p);
        var ok = function () { copiar.textContent = 'Copiado'; setTimeout(function () { copiar.textContent = 'Copiar citação'; }, 2000); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(texto).then(ok, function () { window.prompt('Copie o texto:', texto); });
        else window.prompt('Copie o texto:', texto);
      }
    });
  }

  function montar(elemento) {
    if (!elemento) return;
    raiz = elemento;
    raiz.innerHTML = htmlBase();
    try {
      var p = new URLSearchParams(window.location.search);
      estado.q = (p.get('q') || '').slice(0, 200);
      estado.tribunal = p.get('tribunal') || '';
      estado.especie = p.get('especie') || '';
      estado.com_tese = p.get('com_tese') === '1' ? '1' : '';
      estado.pagina = parseInt(p.get('pagina'), 10) || 1;
    } catch (e) { /* sem parametros */ }
    raiz.querySelector('#juris-q').value = estado.q;
    raiz.querySelector('#juris-com-tese').checked = estado.com_tese === '1';
    ligar();
    apiGet({ acao: 'opcoes' }).then(preencherOpcoes).catch(function (e) {
      raiz.querySelector('#juris-info').textContent = e.message || 'Não foi possível carregar a base agora.';
    });
    pesquisar(estado.pagina);
    raiz.querySelector('#juris-q').focus();
  }

  window.JurisprudenciaUI = { montar: montar, _interno: { fmtData: fmtData, textoParaCopiar: textoParaCopiar, cartao: cartao } };
})();
