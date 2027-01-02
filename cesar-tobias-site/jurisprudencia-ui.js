/* Aba "Jurisprudência": pesquisa nos precedentes qualificados (STF, STJ, TST, TNU, TRF1, TRT8, TJAP) e nos
   acordaos do STJ (12 meses), do TJAP, da TNU e do TRT8, guardados no banco proprio da jurisprudencia; e atalhos para a pesquisa oficial
   de cada tribunal (abre no navegador do advogado, sem robo). Fala so com /api/jurisprudencia (token da sessao no
   cabecalho, mesmo padrao do painel-app.js). */
(function () {
  'use strict';

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function token() { try { return sessionStorage.getItem('painel_token') || ''; } catch (e) { return ''; } }
  // Mesma renovacao de sessao do painel (painel-app.js): sessao de 8 h vencida com a aba aberta renova e repete UMA vez.
  function comSessao(chamar) { var p = window.PainelSessao; return p && p.comSessaoRenovada ? p.comSessaoRenovada(chamar) : chamar(); }
  function apiGet(params) {
    var qs = Object.keys(params).filter(function (k) { return params[k] !== '' && params[k] != null; })
      .map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]); }).join('&');
    return comSessao(function () { return fetch('/api/jurisprudencia' + (qs ? '?' + qs : ''), { cache: 'no-store', headers: { 'Authorization': 'Bearer ' + token() } }); })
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

  // ---------- Destaque das palavras pesquisadas (feito aqui no navegador: nao custa nada ao banco) ----------
  // Compara o "radical" de cada palavra do texto com o das palavras pesquisadas, sem acento e sem maiuscula,
  // para que "dano moral" destaque tambem "danos morais" e "indenização" destaque "indenizações".
  var PALAVRAS_VAZIAS = ('a o e as os de da do das dos em no na nos nas por para com sem que ou se um uma ao aos ' +
    'pela pelo pelas pelos or and not tema sumula').split(' ');
  function normalizar(w) { return String(w || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
  function radical(w) {
    var r = normalizar(w);
    if (r.length > 5 && /(oes|aes|aos)$/.test(r)) r = r.slice(0, -3) + 'ao';
    else if (r.length > 4 && /ais$/.test(r)) r = r.slice(0, -3) + 'al';
    else if (r.length > 4 && /eis$/.test(r)) r = r.slice(0, -3) + 'el';
    else if (r.length > 5 && /(res|zes|ses)$/.test(r)) r = r.slice(0, -2);
    else if (r.length > 3 && /s$/.test(r)) r = r.slice(0, -1);
    if (r.length >= 5 && /[ao]$/.test(r)) r = r.slice(0, -1);
    return r;
  }
  var PALAVRA = /[0-9A-Za-zÀ-ÖØ-öø-ÿ]+/g;
  // Palavras da pesquisa que valem destaque: fora as excluidas com "-" e as muito curtas ou vazias.
  function termosParaDestacar(q) {
    var termos = {};
    String(q || '').replace(/(^|\s)-("[^"]*"|\S+)/g, ' ').replace(PALAVRA, function (w) {
      var n = normalizar(w);
      if (n.length >= 3 && /[a-z]/.test(n) && PALAVRAS_VAZIAS.indexOf(n) === -1) termos[radical(n)] = true;
      return w;
    });
    return termos;
  }
  var termosAtuais = {};
  // O servidor devolve tambem as palavras dos sinonimos e as outras formas (singular/plural) que a pesquisa usou:
  // destacar essas tambem mostra por que o julgado apareceu.
  function somarDestaques(lista) {
    (lista || []).slice(0, 60).forEach(function (w) {
      String(w || '').replace(PALAVRA, function (p) {
        var n = normalizar(p);
        if (n.length >= 3 && /[a-z]/.test(n) && PALAVRAS_VAZIAS.indexOf(n) === -1) termosAtuais[radical(n)] = true;
        return p;
      });
    });
  }
  function destacar(t) {
    var s = String(t == null ? '' : t);
    var algum = false;
    for (var k in termosAtuais) { if (Object.prototype.hasOwnProperty.call(termosAtuais, k)) { algum = true; break; } }
    if (!algum) return paragrafos(s);
    var saida = '';
    var ultimo = 0;
    var m;
    PALAVRA.lastIndex = 0;
    while ((m = PALAVRA.exec(s))) {
      saida += esc(s.slice(ultimo, m.index));
      saida += termosAtuais[radical(m[0])] === true ? '<mark class="juris-destaque">' + esc(m[0]) + '</mark>' : esc(m[0]);
      ultimo = PALAVRA.lastIndex;
    }
    saida += esc(s.slice(ultimo));
    return saida.replace(/\n+/g, '<br>');
  }

  var estado = { base: 'todas', tribs: '', q: '', tribunal: '', especie: '', com_tese: '', vigentes: '1', orgao: '', relator: '', resultado: '', de: '', ate: '', ordem: '', pagina: 1, ultimo: null, opcoes: null, contagem: null, contagemChave: '', marcados: [], listaAberta: false };
  var NOMES_ORDEM = { relevancia: 'Mais relevantes', recentes: 'Mais recentes', antigos: 'Mais antigos' };
  // Sem escolha do advogado: precedentes por relevancia; acordaos dos mais recentes aos mais antigos.
  function ordemPadrao() { return ehAcordaos() ? 'recentes' : 'relevancia'; }
  function ordemEscolhida() { return estado.ordem || ordemPadrao(); }

  // Pesquisa oficial de cada tribunal. Onde o site aceita o termo no endereco (conferido em 06/12/2026), o
  // botao ja abre a pesquisa feita; nos outros, abre a pagina de pesquisa e o termo vai para a area de
  // transferencia, para colar.
  var SITES_OFICIAIS = [
    { nome: 'STJ', titulo: 'Jurisprudência do STJ', url: function (q) { return 'https://scon.stj.jus.br/SCON/pesquisar.jsp?b=ACOR&livre=' + encodeURIComponent(q) + '&O=JT'; } },
    { nome: 'STF', titulo: 'Jurisprudência do STF', url: function (q) { return 'https://jurisprudencia.stf.jus.br/pages/search?base=acordaos&queryString=' + encodeURIComponent(q); } },
    { nome: 'TST', titulo: 'Pesquisa de jurisprudência do TST', url: function () { return 'https://www.tst.jus.br/pesquisa-de-jurisprudencia'; }, colar: true },
    { nome: 'TRT8', titulo: 'Sistema de jurisprudência do TRT8', url: function () { return 'https://pje.trt8.jus.br/jurisprudencia/'; }, colar: true },
    { nome: 'TNU e TRF1', titulo: 'Jurisprudência unificada da Justiça Federal (CJF)', url: function () { return 'https://jurisprudencia.cjf.jus.br/'; }, colar: true },
    { nome: 'TJAP', titulo: 'Banco de decisões e sentenças do TJAP', url: function () { return 'https://bancosentencas.tjap.jus.br/'; }, colar: true },
  ];
  // Onde pesquisar: caixinhas por tribunal, em grupos. Com mais de um tribunal marcado, a pesquisa mostra a contagem
  // de cada um (busca geral filtrada) e o clique abre a lista; com um so, abre direto a lista dele.
  // prec = codigo do tribunal nos precedentes; ac = base de acordaos na tela; sent = sentencas do 1o grau no Amapa.
  var TRIBUNAIS_TELA = [
    { codigo: 'STF', nome: 'STF', grupo: 'sup', prec: 'STF' },
    { codigo: 'STJ', nome: 'STJ', grupo: 'sup', prec: 'STJ', ac: 'acordaos' },
    { codigo: 'TST', nome: 'TST', grupo: 'sup', prec: 'TST' },
    { codigo: 'TRF1', nome: 'TRF1', grupo: 'seg', prec: 'TRF01', ac: 'trf1', sent: 'sent_trf1', nomeSent: 'Justiça Federal' },
    { codigo: 'TRT8', nome: 'TRT8', grupo: 'seg', prec: 'TRT08', ac: 'trt8', sent: 'sent_trt8', nomeSent: 'Varas do trabalho' },
    { codigo: 'TJAP', nome: 'TJAP', grupo: 'seg', prec: 'TJAP', ac: 'tjap', sent: 'sent_tjap', nomeSent: 'TJAP' },
    { codigo: 'TNU', nome: 'TNU', grupo: 'uni', prec: 'TNU', ac: 'tnu' },
    { codigo: 'TRPAAP', nome: 'Turmas Recursais JEF PA/AP', grupo: 'uni', ac: 'trpaap' },
  ];
  var GRUPOS_TELA = [
    { chave: 'sup', nome: 'Tribunais superiores', dica: 'No STF e no TST, os temas, súmulas e OJs; no STJ, também os acórdãos.' },
    { chave: 'seg', nome: 'Tribunais de 2º grau' },
    { chave: 'uni', nome: 'Uniformização e Turmas Recursais' },
  ];
  var CODIGOS_TRIB = TRIBUNAIS_TELA.map(function (t) { return t.codigo; });
  function tribunalTela(codigo) {
    for (var i = 0; i < TRIBUNAIS_TELA.length; i++) if (TRIBUNAIS_TELA[i].codigo === codigo) return TRIBUNAIS_TELA[i];
    return null;
  }
  // Tribunais marcados nas caixinhas. A busca comeca livre (nenhum marcado = pesquisa em tudo); o advogado marca
  // quantos quiser para restringir. Guardado em ordem fixa, para o endereco e as pesquisas salvas.
  function caixinhasMarcadas() {
    var l = String(estado.tribs || '').split(',');
    return CODIGOS_TRIB.filter(function (c) { return l.indexOf(c) >= 0; });
  }
  // Onde a pesquisa procura: os marcados, ou todos quando nenhum esta marcado.
  function tribsMarcados() {
    var l = caixinhasMarcadas();
    return l.length ? l : CODIGOS_TRIB.slice();
  }
  function definirMarcados(lista) {
    estado.tribs = CODIGOS_TRIB.filter(function (c) { return (lista || []).indexOf(c) >= 0; }).join(',');
  }
  function todosMarcados() { return tribsMarcados().length === CODIGOS_TRIB.length; }
  // Base que um tribunal sozinho abre: os acordaos dele; sem acordaos (STF, TST), os precedentes dele.
  function baseDoTribunalSozinho(t) { return t.ac || ''; }
  // As sentencas de um ramo so entram na tela quando o servidor manda as opcoes delas (banco ligado e com sentencas).
  function temSentencas(base) {
    var d = estado.opcoes;
    if (!d || !base) return false;
    if (base === 'sent_tjap') return !!d.sentencas_tjap;
    if (base === 'sent_trt8') return !!d.sentencas_trt8;
    if (base === 'sent_trf1') return !!(d.sentencas_trf1 && d.sentencas_trf1.total);
    return false;
  }
  var raiz = null;

  function htmlBase() {
    return '' +
      '<div class="juris">' +
        '<div class="panel juris-busca">' +
          '<form id="juris-form" autocomplete="off">' +
            '<label class="juris-rotulo" for="juris-q">O que você procura?</label>' +
            '<div class="juris-linha">' +
              '<input id="juris-q" class="juris-campo" type="search" maxlength="200" placeholder="Ex.: adicional de periculosidade, juros capitalizados, Tema 1474, Súmula 331, OJ 394">' +
              '<button type="submit" class="juris-botao">Pesquisar</button>' +
            '</div>' +
            // Onde pesquisar: tribunais em caixinhas, por grupo; a caixinha no nome do grupo marca ou desmarca o grupo inteiro
            // (fica "meio marcada" quando so parte dele esta marcada). As sentencas do 1o grau
            // (fora da busca geral, porque nao sao precedente) ficam numa linha propria e abrem a lista direto.
            '<div class="juris-onde">' +
              '<div class="juris-onde-topo"><span class="juris-onde-rotulo" id="juris-onde-rotulo">Onde pesquisar: em todos os tribunais (marque para escolher)</span>' +
                '<button type="button" class="juris-marcar-tribs" id="juris-marcar-todos" hidden>Limpar e pesquisar em todos</button></div>' +
              GRUPOS_TELA.map(function (g) {
                return '<div class="juris-grupo" role="group" aria-labelledby="juris-grupo-' + g.chave + '">' +
                  '<label class="juris-grupo-nome juris-grupo-caixa" id="juris-grupo-' + g.chave + '"' + (g.dica ? ' title="' + esc(g.dica) + '"' : '') + '>' +
                    '<input type="checkbox" name="juris-grupo" value="' + g.chave + '"> ' + g.nome + '</label>' +
                  '<div class="juris-bases">' +
                    TRIBUNAIS_TELA.filter(function (t) { return t.grupo === g.chave; }).map(function (t) {
                      return '<label class="juris-opcao"><input type="checkbox" name="juris-trib" value="' + t.codigo + '"><span>' + esc(t.nome) + '</span></label>';
                    }).join('') +
                  '</div></div>';
              }).join('') +
              '<div class="juris-grupo" id="juris-grupo-sent" role="group" aria-labelledby="juris-grupo-sent-nome" hidden>' +
                '<span class="juris-grupo-nome" id="juris-grupo-sent-nome" title="Sentença não é precedente: fica fora da busca geral e abre a lista direto.">Sentenças do 1º grau (AP)</span>' +
                '<div class="juris-bases">' +
                  TRIBUNAIS_TELA.filter(function (t) { return t.sent; }).map(function (t) {
                    return '<button type="button" class="juris-sent" id="juris-sent-' + t.sent + '" data-base="' + t.sent + '" aria-pressed="false" hidden>' + esc(t.nomeSent) + '</button>';
                  }).join('') +
                '</div></div>' +
            '</div>' +
            '<p class="juris-info juris-info-base" id="juris-info">Carregando a base…</p>' +
            '<div class="juris-saude" id="juris-saude" role="status" hidden></div>' +
            '<div class="juris-filtros" id="juris-filtros-precedentes">' +
              '<label>Tribunal <select id="juris-tribunal"><option value="">Todos</option></select></label>' +
              '<label>Tipo <select id="juris-especie"><option value="">Todos</option></select></label>' +
              '<label class="juris-check"><input type="checkbox" id="juris-com-tese"> Só com tese firmada</label>' +
              '<label class="juris-check"><input type="checkbox" id="juris-vigentes"> Esconder cancelados</label>' +
            '</div>' +
            '<div class="juris-filtros" id="juris-filtros-acordaos" hidden>' +
              '<label id="juris-orgao-rotulo"><span id="juris-orgao-nome">Órgão julgador</span> <select id="juris-orgao"><option value="">Todos</option></select></label>' +
              '<label id="juris-relator-rotulo" hidden><span id="juris-relator-nome">Relator</span> <select id="juris-relator"><option value="">Todos</option></select></label>' +
              '<label id="juris-resultado-rotulo" title="Lido por programa no fim da ementa (na TNU, na decisão): confira no inteiro teor">Resultado <select id="juris-resultado"><option value="">Todos</option></select></label>' +
            '</div>' +
            '<div class="juris-filtros" id="juris-filtros-periodo" hidden>' +
              '<span id="juris-periodo-nome">Julgados</span>' +
              '<label>de <input type="date" id="juris-de" min="1900-01-01" max="2100-12-31"></label>' +
              '<label>até <input type="date" id="juris-ate" min="1900-01-01" max="2100-12-31"></label>' +
              '<button type="button" class="juris-limpar" id="juris-limpar-periodo" hidden>Limpar período</button>' +
            '</div>' +
            '<div class="juris-filtros" id="juris-filtros-ordem">' +
              '<label>Ordem <select id="juris-ordem">' +
                '<option value="relevancia">Mais relevantes</option><option value="recentes">Mais recentes</option><option value="antigos">Mais antigos</option>' +
              '</select></label>' +
            '</div>' +
            '<details class="juris-como"><summary>Como a pesquisa funciona nesta base</summary><p class="juris-info" id="juris-aviso-filtros"></p></details>' +
            '<details class="juris-legenda" id="juris-legenda-resultado" hidden>' +
              '<summary>O que significam as etiquetas Provido, Não provido...?</summary>' +
              '<p>A etiqueta diz o que o tribunal decidiu sobre o <strong>recurso</strong>, e não quem ganhou a causa. Veja na ementa quem recorreu: se o recurso foi do INSS e saiu “Provido”, quem ganhou foi o INSS.</p>' +
              '<ul>' +
                '<li><span class="juris-situacao juris-resultado juris-resultado-provido">Provido</span> o recurso foi aceito, e a decisão anterior mudou a favor de quem recorreu.</li>' +
                '<li><span class="juris-situacao juris-resultado juris-resultado-parcialmente_provido">Parcialmente provido</span> o recurso foi aceito só em parte.</li>' +
                '<li><span class="juris-situacao juris-resultado juris-resultado-nao_provido">Não provido</span> o recurso foi rejeitado, e a decisão anterior ficou como estava.</li>' +
                '<li><span class="juris-situacao juris-resultado juris-resultado-nao_conhecido">Não conhecido</span> o tribunal nem analisou o pedido do recurso, porque faltou um requisito (prazo, cabimento, preparo...).</li>' +
                '<li><strong>Sem etiqueta</strong>: o programa não conseguiu ler o resultado (ementa cortada, sentença anulada, mais de um resultado). No filtro, aparece como “Não identificado”.</li>' +
              '</ul>' +
              '<p>A etiqueta é lida por programa no fim da ementa (na TNU, na decisão). É uma estimativa: confira no inteiro teor antes de citar.</p>' +
            '</details>' +
          '</form>' +
          '<div class="juris-salvas" id="juris-salvas"></div>' +
          '<div class="juris-pastas" id="juris-pastas"></div>' +
        '</div>' +
        '<div id="juris-peca"></div>' +
        '<div id="juris-conferir"></div>' +
        '<div id="juris-todas" aria-live="polite"></div>' +
        '<div id="juris-resultados" aria-live="polite"></div>' +
        '<div id="juris-selecao" class="panel juris-selecao" aria-live="polite" hidden></div>' +
        '<div id="juris-oficiais"></div>' +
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
    estado.opcoes = dados;
    // TRF1: enquanto mora no banco principal, só o previdenciário de 6 meses; no banco próprio, o 2º grau inteiro.
    if (trf1Completo()) {
      BASES_ACORDAOS.trf1.nome = 'acórdãos do TRF1';
      NOME_ACORDAOS.TRF1 = 'TRF1';
    }
    // Sentencas: a linha "Acórdãos / Sentenças" so aparece quando o banco delas esta ligado.
    mostrarEscolhaBase();
    preencherOrgaos();
    atualizarAvisoFiltros();
    atualizarInfo();
  }

  // Bases de acordaos: valor do botao na tela -> tribunal no banco e chave das opcoes que o servidor manda.
  var BASES_ACORDAOS = {
    acordaos: { tribunal: 'STJ', opcoes: 'acordaos', nome: 'acórdãos do STJ' },
    tjap: { tribunal: 'TJAP', opcoes: 'acordaos_tjap', nome: 'acórdãos do TJAP' },
    tnu: { tribunal: 'TNU', opcoes: 'acordaos_tnu', nome: 'acórdãos da TNU' },
    trt8: { tribunal: 'TRT8', opcoes: 'acordaos_trt8', nome: 'acórdãos do TRT8' },
    trf1: { tribunal: 'TRF1', opcoes: 'acordaos_trf1', nome: 'acórdãos previdenciários do TRF1' },
    trpaap: { tribunal: 'TRPAAP', opcoes: 'acordaos_trpaap', nome: 'acórdãos das Turmas Recursais PA/AP' },
    // Sentencas do 1o grau do Amapa (banco proprio; so aparecem quando o servidor manda as opcoes delas)
    sent_tjap: { tribunal: 'TJAPS', opcoes: 'sentencas_tjap', nome: 'sentenças do TJAP (1º grau)' },
    sent_trt8: { tribunal: 'TRT8S', opcoes: 'sentencas_trt8', nome: 'sentenças das varas do trabalho do Amapá' },
    sent_trf1: { tribunal: 'TRF1S', opcoes: 'sentencas_trf1', nome: 'sentenças da Justiça Federal no Amapá' },
  };
  function ehSentencas() { return estado.base === 'sent_tjap' || estado.base === 'sent_trt8' || estado.base === 'sent_trf1'; }
  // Na tela, as sentencas levam o nome do tribunal (TJAPS e TRT8S sao so os codigos do banco).
  var TRIBUNAL_NA_TELA = { TJAPS: 'TJAP', TRT8S: 'TRT8', TRF1S: 'TRF1' };
  function nomeTribunal(t) { return TRIBUNAL_NA_TELA[t] || t; }
  function trt8Completo() { return !!(estado.opcoes && estado.opcoes.acordaos_trt8 && estado.opcoes.acordaos_trt8.completo); }
  function trf1Completo() { return !!(estado.opcoes && estado.opcoes.acordaos_trf1 && estado.opcoes.acordaos_trf1.completo); }
  function ehAcordaos() { return Object.prototype.hasOwnProperty.call(BASES_ACORDAOS, estado.base); }
  function ehTodas() { return estado.base === 'todas'; }

  // Os orgaos julgadores mudam com a base: Turmas e Secoes do STJ, ou Camara Unica e Turma Recursal do TJAP.
  function preencherOrgaos() {
    var selO = raiz.querySelector('#juris-orgao');
    selO.innerHTML = '<option value="">Todos</option>';
    var base = baseAcordaosAtual();
    ((base && base.orgaos) || []).forEach(function (o) {
      selO.insertAdjacentHTML('beforeend', '<option value="' + esc(o.codigo) + '">' + esc(o.nome) + (o.area ? ' – ' + esc(o.area) : '') + ' (' + fmtNumero(o.total) + ')</option>');
    });
    selO.value = estado.orgao;
    if (selO.value !== estado.orgao) estado.orgao = '';
    preencherRelatores();
    preencherResultados();
  }

  // Resultado do julgamento (provido, nao provido...): os mesmos codigos em todas as bases; o numero e o da base escolhida.
  var NOMES_RESULTADO = { provido: 'Provido', parcialmente_provido: 'Parcialmente provido', nao_provido: 'Não provido', nao_conhecido: 'Não conhecido', nao_identificado: 'Não identificado' };
  // Dica de cada etiqueta (passar o mouse): o resultado e do recurso, nao de quem ganhou a causa.
  var DICA_RESULTADO = {
    provido: 'Recurso aceito: a decisão anterior mudou a favor de quem recorreu (veja na ementa quem recorreu).',
    parcialmente_provido: 'Recurso aceito só em parte (veja na ementa quem recorreu).',
    nao_provido: 'Recurso rejeitado: a decisão anterior ficou como estava (veja na ementa quem recorreu).',
    nao_conhecido: 'O tribunal nem analisou o pedido do recurso, por falta de um requisito.',
  };
  var NOMES_RESULTADO_SENTENCA = { procedente: 'Procedente', parcialmente_procedente: 'Parcialmente procedente', improcedente: 'Improcedente',
    extinto: 'Extinto sem mérito ou por outro motivo', homologado: 'Homologação (acordo, desistência)', nao_identificado: 'Não identificado' };
  function preencherResultados() {
    var selR = raiz.querySelector('#juris-resultado');
    var base = baseAcordaosAtual();
    var lista = (base && base.resultados && base.resultados.length) ? base.resultados
      : (function (nomes) { return Object.keys(nomes).map(function (c) { return { codigo: c, nome: nomes[c] }; }); })(ehSentencas() ? NOMES_RESULTADO_SENTENCA : NOMES_RESULTADO);
    selR.innerHTML = '<option value="">Todos</option>';
    lista.forEach(function (r) {
      selR.insertAdjacentHTML('beforeend', '<option value="' + esc(r.codigo) + '">' + esc(r.nome) + (r.total != null ? ' (' + fmtNumero(r.total) + ')' : '') + '</option>');
    });
    selR.value = estado.resultado;
    if (selR.value !== estado.resultado) estado.resultado = '';
  }

  function baseAcordaosAtual() {
    var dados = estado.opcoes;
    if (!dados) return null;
    return dados[(BASES_ACORDAOS[estado.base] || BASES_ACORDAOS.acordaos).opcoes];
  }

  // Relatores da base escolhida, em ordem alfabetica; o valor e a chave que a pesquisa usa.
  function preencherRelatores() {
    var selR = raiz.querySelector('#juris-relator');
    var base = baseAcordaosAtual();
    var lista = (base && base.relatores) || [];
    selR.innerHTML = '<option value="">Todos</option>';
    lista.forEach(function (r) {
      selR.insertAdjacentHTML('beforeend', '<option value="' + esc(r.codigo) + '">' + esc(r.nome) + ' (' + fmtNumero(r.total) + ')</option>');
    });
    raiz.querySelector('#juris-relator-rotulo').hidden = !lista.length;
    if (!lista.length) return; // sem a lista (ainda carregando), o relator vindo do endereco continua valendo
    selR.value = estado.relator;
    if (selR.value !== estado.relator) estado.relator = '';
  }

  function mmaaaa(v) { var m = /^(\d{4})-(\d{2})/.exec(String(v || '')); return m ? m[2] + '/' + m[1] : ''; }

  // O que os filtros querem dizer em cada base (a data que conta e de onde vem o relator).
  function atualizarAvisoFiltros() {
    var alvo = raiz.querySelector('#juris-aviso-filtros');
    var base = baseAcordaosAtual();
    var aviso = '';
    if (ehTodas()) {
      aviso = 'A pesquisa procura em todas as bases ao mesmo tempo e mostra quantos julgados cada uma tem; clique numa delas para ver os julgados. ' +
        'O período vale para os acórdãos (STJ, TNU e Turmas Recursais PA/AP pela data do julgamento; TJAP e TRF1 pela publicação no DJEN; TRT8 pela assinatura do acórdão). Órgão julgador, relator e tipo ficam dentro de cada base.';
    } else if (!ehAcordaos()) {
      aviso = 'Período e relator ficam nas bases de acórdãos: nos precedentes, a fonte quase nunca informa a data do julgamento e o relator. "Mais recentes" usa a data do julgamento quando existe e, se não, a da última atualização.';
    } else if (estado.base === 'tjap') {
      aviso = 'No TJAP, o período conta pela data de publicação no DJEN (a fonte não traz a data da sessão).';
      if (base && base.relator_desde) aviso += ' O DJEN só informa o relator desde ' + mmaaaa(base.relator_desde) + ': ao escolher um relator, os acórdãos anteriores ficam de fora.';
    } else if (estado.base === 'trf1') {
      aviso = 'No TRF1, o período conta pela data de publicação no DJEN (a fonte não traz a data da sessão). ' +
        (trf1Completo() ? 'Só o 2º grau: o diário passou a trazer a ementa entre abril e junho de 2026, conforme o gabinete.' : 'Só entram acórdãos previdenciários do 2º grau dos últimos 6 meses.');
    } else if (estado.base === 'trpaap') {
      aviso = 'Nas Turmas Recursais PA/AP, o período conta pela data do julgamento. A base é o arquivo aberto do CJF, que vai só até jul/2025.';
    } else if (ehSentencas()) {
      aviso = 'Nas sentenças, o período conta pela data de publicação no DJEN. O juiz é lido da assinatura e nem sempre é reconhecido. ' +
        'Sentença não é precedente: use esta base para ver como cada vara e cada juiz costuma decidir.';
    } else if (estado.base === 'trt8') {
      aviso = 'No TRT8, o período conta pela data de assinatura do acórdão (a fonte não traz a data da sessão).';
    } else if (estado.base === 'tnu') {
      aviso = 'Na TNU, o período conta pela data do julgamento, e o filtro de relator inclui os acórdãos em que ele foi o relator para o acórdão.';
    } else {
      aviso = 'No STJ, o período conta pela data do julgamento.';
    }
    var legenda = raiz.querySelector('#juris-legenda-resultado');
    if (legenda) legenda.hidden = !ehAcordaos() || ehSentencas();
    if (ehSentencas()) {
      aviso += ' O resultado (procedente, improcedente...) é lido por programa no dispositivo: é uma estimativa, confira na sentença.';
    } else if (ehAcordaos()) {
      aviso += ' O resultado (provido, não provido...) é lido por programa no fim da ementa' + (estado.base === 'tnu' ? ' e na decisão' : '') +
        ': é uma estimativa, confira no inteiro teor antes de citar.';
    }
    alvo.textContent = aviso;
  }

  // Aviso de base parada (o servidor manda os textos em saude.avisos): na base aberta, os avisos dela; na busca em
  // todas, os de cada base pesquisada, com o nome dela na frente.
  var NOME_SAUDE = { precedentes: 'Precedentes, súmulas e OJs', acordaos: 'Acórdãos do STJ', acordaos_tjap: 'Acórdãos do TJAP',
    acordaos_tnu: 'Acórdãos da TNU', acordaos_trt8: 'Acórdãos do TRT8', acordaos_trf1: 'Acórdãos do TRF1',
    sentencas_tjap: 'Sentenças do TJAP', sentencas_trt8: 'Sentenças das varas do trabalho', sentencas_trf1: 'Sentenças da Justiça Federal' };
  function avisosDaTela() {
    var d = estado.opcoes;
    if (!d) return [];
    var lista = [];
    function somar(chave, comNome) {
      var base = chave === 'precedentes' ? d : d[chave];
      var av = (base && base.saude && base.saude.avisos) || [];
      av.forEach(function (t) { lista.push({ base: comNome ? NOME_SAUDE[chave] : '', texto: t }); });
    }
    if (ehTodas()) {
      var marc = tribsMarcados();
      if (marc.some(function (c) { return tribunalTela(c).prec; })) somar('precedentes', true);
      marc.forEach(function (c) {
        var t = tribunalTela(c);
        if (t.ac && BASES_ACORDAOS[t.ac] && NOME_SAUDE[BASES_ACORDAOS[t.ac].opcoes]) somar(BASES_ACORDAOS[t.ac].opcoes, true);
      });
    } else if (ehAcordaos()) {
      if (NOME_SAUDE[BASES_ACORDAOS[estado.base].opcoes]) somar(BASES_ACORDAOS[estado.base].opcoes, false);
    } else {
      somar('precedentes', false);
    }
    return lista;
  }
  function mostrarSaude() {
    var caixa = raiz && raiz.querySelector('#juris-saude');
    if (!caixa) return;
    var lista = avisosDaTela();
    if (!lista.length) { caixa.hidden = true; caixa.innerHTML = ''; return; }
    var titulo = ehTodas() ? 'Atenção: ' + (lista.length === 1 ? 'uma base pode estar desatualizada.' : 'algumas bases podem estar desatualizadas.')
      : 'Atenção: esta base pode estar desatualizada.';
    caixa.innerHTML = '<p class="juris-saude-titulo">' + esc(titulo) + '</p><ul>' + lista.map(function (a) {
      return '<li>' + (a.base ? '<strong>' + esc(a.base) + ':</strong> ' : '') + esc(a.texto) + '</li>';
    }).join('') + '</ul>';
    caixa.hidden = false;
  }

  function atualizarInfo() {
    atualizarInfoTexto();
    mostrarSaude();
  }

  function atualizarInfoTexto() {
    var dados = estado.opcoes;
    var alvo = raiz.querySelector('#juris-info');
    if (!dados) return;
    var info;
    if (ehTodas() && !todosMarcados()) {
      alvo.textContent = 'Pesquisa ao mesmo tempo em ' + tribsMarcados().map(function (c) { return tribunalTela(c).nome; }).join(', ') +
        ' (precedentes, súmulas e acórdãos que cada um tem no banco). Marque um tribunal só para abrir a lista dele direto.';
      return;
    }
    if (ehTodas()) {
      var nAc = ['acordaos', 'acordaos_tjap', 'acordaos_tnu', 'acordaos_trt8', 'acordaos_trf1', 'acordaos_trpaap'].reduce(function (s, k) { return s + ((dados[k] && dados[k].total) || 0); }, 0);
      info = 'Pesquisa ao mesmo tempo em ' + fmtNumero(dados.total || 0) + ' precedentes, súmulas e OJs e em ' + fmtNumero(nAc) +
        ' acórdãos do STJ, do TJAP (2º grau e Turmas Recursais), da TNU, do TRT8, do TRF1' + (trf1Completo() ? '' : ' (previdenciário)') +
        ' e das Turmas Recursais do JEF PA/AP. As sentenças do 1º grau ficam fora: use a linha "Sentenças do 1º grau (AP)".';
      alvo.textContent = info;
      return;
    }
    if (estado.base === 'trpaap') {
      var tr = dados.acordaos_trpaap;
      if (!tr || !tr.total) { alvo.textContent = 'Os acórdãos das Turmas Recursais PA/AP ainda estão sendo carregados.'; return; }
      info = fmtNumero(tr.total) + ' acórdãos das Turmas Recursais dos Juizados Especiais Federais do Pará e do Amapá';
      if (tr.de && tr.ate) info += ' julgados de ' + fmtData(tr.de) + ' a ' + fmtData(tr.ate);
      info += '. Fonte: arquivo de dados abertos do CJF (carga única de dez/2026; o CJF parou de atualizar em jul/2025, e quase tudo é de 2017 a 2024). ' +
        'Guardamos a ementa e a decisão da Turma; o acórdão abre no site do CJF em "Abrir inteiro teor no CJF".';
      alvo.textContent = info;
      return;
    }
    if (ehSentencas()) {
      var sb = baseAcordaosAtual();
      var nomeS = BASES_ACORDAOS[estado.base].nome;
      if (!sb || !sb.total) { alvo.textContent = 'As ' + nomeS + ' ainda estão sendo carregadas.'; return; }
      info = fmtNumero(sb.total) + ' ' + nomeS;
      if (sb.de && sb.ate) info += ' publicadas de ' + fmtData(sb.de) + ' a ' + fmtData(sb.ate);
      if (sb.ultima_coleta) info += ' · última coleta em ' + fmtData(sb.ultima_coleta);
      info += '. Fonte: Diário de Justiça Eletrônico Nacional (CNJ). Só entram as sentenças que o diário publica com o texto; as que saem só como aviso ficam de fora.';
      alvo.textContent = info;
      return;
    }
    if (estado.base === 'trf1') {
      var f1 = dados.acordaos_trf1;
      if (!f1 || !f1.total) { alvo.textContent = 'Os acórdãos do TRF1 ainda estão sendo carregados.'; return; }
      info = fmtNumero(f1.total) + (trf1Completo() ? ' acórdãos do TRF1' : ' acórdãos previdenciários do TRF1');
      if (f1.de && f1.ate) info += ' publicados de ' + fmtData(f1.de) + ' a ' + fmtData(f1.ate);
      if (f1.ultima_coleta) info += ' · última coleta em ' + fmtData(f1.ultima_coleta);
      info += '. Fonte: Diário de Justiça Eletrônico Nacional (CNJ). ' + (trf1Completo() ? 'Só o 2º grau, desde que o diário passou a trazer a ementa (abr-jun/2026).' : 'Só o 2º grau, últimos 6 meses.') + ' Guardamos a ementa; o inteiro teor abre em "Abrir inteiro teor".';
      alvo.textContent = info;
      return;
    }
    if (estado.base === 'trt8') {
      var r8 = dados.acordaos_trt8;
      if (!r8 || !r8.total) { alvo.textContent = 'Os acórdãos do TRT8 ainda estão sendo carregados.'; return; }
      info = fmtNumero(r8.total) + ' acórdãos do TRT8';
      if (r8.de && r8.ate) info += ' assinados de ' + fmtData(r8.de) + ' a ' + fmtData(r8.ate);
      if (r8.ultima_coleta) info += ' · última coleta em ' + fmtData(r8.ultima_coleta);
      info += '. Fonte: pesquisa de jurisprudência do PJe do TRT8, que publica os acórdãos com atraso (em dez/2026, nada depois de 17/09/2026). Guardamos a ementa; o acórdão inteiro fica no processo, em "Abrir o processo no PJe do TRT8".';
    } else if (estado.base === 'tnu') {
      var u = dados.acordaos_tnu;
      if (!u || !u.total) { alvo.textContent = 'Os acórdãos da TNU ainda estão sendo carregados.'; return; }
      info = fmtNumero(u.total) + ' acórdãos da TNU';
      if (u.de && u.ate) info += ' julgados de ' + fmtData(u.de) + ' a ' + fmtData(u.ate);
      if (u.ultima_coleta) info += ' · última coleta em ' + fmtData(u.ultima_coleta);
      info += '. Fonte: pesquisa de jurisprudência da TNU (CJF). Guardamos a ementa; o inteiro teor abre em "Abrir inteiro teor".';
    } else if (estado.base === 'tjap') {
      var j = dados.acordaos_tjap;
      if (!j || !j.total) { alvo.textContent = 'Os acórdãos do TJAP ainda estão sendo carregados.'; return; }
      info = fmtNumero(j.total) + ' acórdãos do TJAP';
      if (j.de && j.ate) info += ' publicados de ' + fmtData(j.de) + ' a ' + fmtData(j.ate);
      if (j.ultima_coleta) info += ' · última coleta em ' + fmtData(j.ultima_coleta);
      info += '. Fonte: Diário de Justiça Eletrônico Nacional (CNJ). Guardamos a ementa; o inteiro teor abre em "Abrir inteiro teor".';
    } else if (estado.base === 'acordaos') {
      var a = dados.acordaos;
      if (!a || !a.total) { alvo.textContent = 'Os acórdãos do STJ ainda estão sendo carregados.'; return; }
      info = fmtNumero(a.total) + ' acórdãos do STJ';
      if (a.de && a.ate) info += ' julgados de ' + fmtData(a.de) + ' a ' + fmtData(a.ate);
      if (a.ultima_coleta) info += ' · última coleta em ' + fmtData(a.ultima_coleta);
      info += '. Fonte: dados abertos do STJ (espelhos de acórdãos). Guardamos a ementa; o inteiro teor abre no site do STJ em "Abrir inteiro teor no STJ".';
    } else {
      info = fmtNumero(dados.total || 0) + ' precedentes, súmulas e OJs';
      if (dados.ultima_coleta) info += ' · última coleta em ' + fmtData(dados.ultima_coleta);
      info += '. Fonte: Banco Nacional de Precedentes (CNJ), dados abertos do STJ e livro de súmulas, OJs e PNs do TST.';
    }
    alvo.textContent = info;
  }

  function mostrarBase() {
    raiz.querySelector('#juris-filtros-precedentes').hidden = ehAcordaos() || ehTodas();
    raiz.querySelector('#juris-filtros-acordaos').hidden = !ehAcordaos();
    raiz.querySelector('#juris-filtros-periodo').hidden = !ehAcordaos() && !ehTodas();
    // A ordem vale para a lista de cada base; a busca unica so conta.
    raiz.querySelector('#juris-filtros-ordem').hidden = ehTodas();
    // A TNU e um orgao so: sem filtro de orgao julgador.
    raiz.querySelector('#juris-orgao-rotulo').hidden = estado.base === 'tnu';
    raiz.querySelector('#juris-orgao-nome').textContent = ehSentencas() ? 'Vara' : 'Órgão julgador';
    raiz.querySelector('#juris-relator-nome').textContent = ehSentencas() ? 'Juiz' : 'Relator';
    raiz.querySelector('#juris-periodo-nome').textContent = ehSentencas() ? 'Publicadas no DJEN' : estado.base === 'tjap' || estado.base === 'trf1' ? 'Publicados no DJEN' : estado.base === 'trt8' ? 'Assinados' : ehTodas() ? 'Acórdãos do período' : 'Julgados';
    raiz.querySelector('#juris-ordem').value = ordemEscolhida();
    raiz.querySelector('#juris-resultado').value = estado.resultado;
    raiz.querySelector('#juris-de').value = estado.de;
    raiz.querySelector('#juris-ate').value = estado.ate;
    raiz.querySelector('#juris-limpar-periodo').hidden = !estado.de && !estado.ate;
    atualizarAvisoFiltros();
    if (estado.opcoes) preencherOrgaos();
    mostrarEscolhaBase();
    atualizarInfo();
  }

  // Caixinhas dos tribunais marcados e botoes das sentencas (o da base aberta fica pressionado).
  function mostrarEscolhaBase() {
    var marc = caixinhasMarcadas();
    Array.prototype.forEach.call(raiz.querySelectorAll('input[name="juris-trib"]'), function (r) { r.checked = marc.indexOf(r.value) >= 0; });
    var algum = false;
    TRIBUNAIS_TELA.forEach(function (t) {
      if (!t.sent) return;
      var b = raiz.querySelector('#juris-sent-' + t.sent);
      if (!b) return;
      var tem = temSentencas(t.sent) || estado.base === t.sent;
      b.hidden = !tem;
      if (tem) algum = true;
      b.setAttribute('aria-pressed', estado.base === t.sent ? 'true' : 'false');
    });
    raiz.querySelector('#juris-grupo-sent').hidden = !algum;
    raiz.querySelector('#juris-marcar-todos').hidden = !marc.length;
    raiz.querySelector('#juris-onde-rotulo').textContent = marc.length
      ? 'Onde pesquisar: ' + (marc.length === 1 ? '1 tribunal marcado' : marc.length + ' tribunais marcados')
      : 'Onde pesquisar: em todos os tribunais (marque para escolher)';
    Array.prototype.forEach.call(raiz.querySelectorAll('input[name="juris-grupo"]'), function (c) {
      var doGrupo = TRIBUNAIS_TELA.filter(function (t) { return t.grupo === c.value; }).map(function (t) { return t.codigo; });
      var n = doGrupo.filter(function (x) { return marc.indexOf(x) >= 0; }).length;
      c.checked = n === doGrupo.length;
      c.indeterminate = n > 0 && n < doGrupo.length;
    });
  }

  // Sentenca: o comeco do texto aparece; o resto abre em "Ler a sentença inteira" (sentenca tem paginas).
  var INICIO_SENTENCA = 700;
  function corpoSentenca(texto) {
    var t = String(texto || '');
    if (t.length <= INICIO_SENTENCA + 200) return '<div class="juris-bloco"><span class="juris-bloco-rotulo">Sentença</span><p>' + destacar(t) + '</p></div>';
    var corte = t.lastIndexOf(' ', INICIO_SENTENCA);
    if (corte < 200) corte = INICIO_SENTENCA;
    return '<div class="juris-bloco"><span class="juris-bloco-rotulo">Sentença</span><p>' + destacar(t.slice(0, corte)) + '…</p>' +
      '<details><summary>Ler a sentença inteira</summary><p>' + destacar(t) + '</p></details></div>';
  }

  // Decisao do mesmo processo publicada depois (embargos, agravo, TNU, acordao sobre a sentenca): pode ter mudado este julgado.
  function avisoPosteriores(a) {
    var lista = a.posteriores || [];
    if (!lista.length) return '';
    var itens = lista.map(function (d) {
      var partes = [esc(d.sigla || nomeTribunal(d.tribunal)) + (d.classe ? ' · ' + esc(d.classe) : '')];
      if (d.data) partes.push('publicada em ' + esc(fmtData(d.data)));
      if (d.resultado && d.resultado !== 'nao_identificado') partes.push('resultado estimado: ' + esc(d.resultado_nome || NOMES_RESULTADO[d.resultado] || ''));
      return '<li>' + partes.join(', ') + (d.link ? ' · <a href="' + esc(d.link) + '" target="_blank" rel="noopener noreferrer">' + esc(d.link_nome || 'Abrir') + '</a>' : '') + '</li>';
    }).join('');
    var mais = (a.posteriores_total || 0) > lista.length ? '<p class="juris-posterior-mais">Há mais ' + (a.posteriores_total - lista.length) + ' antes destas, no mesmo processo.</p>' : '';
    return '<div class="juris-posterior" role="note"><p><strong>' + (a.sentenca ? 'Há decisão de recurso neste processo depois desta sentença.' : 'Há decisão posterior no mesmo processo.') +
      '</strong> Ela pode ter mudado este julgado: confira antes de citar.</p><ul>' + itens + '</ul>' + mais + '</div>';
  }

  function cartaoAcordao(a) {
    var titulo = esc(a.sigla || nomeTribunal(a.tribunal)) + ' · ' + esc((a.classe + ' ' + a.numero).trim());
    var meta = [];
    if (a.orgao_julgador) meta.push(esc(a.orgao_julgador));
    if (a.relator) meta.push((a.sentenca ? 'Juiz(a) ' : a.tribunal === 'STJ' ? 'Rel. Min. ' : 'Rel. ') + esc(a.relator));
    if (a.data_julgamento) meta.push('Julgado em ' + esc(fmtData(a.data_julgamento)));
    if (a.data_publicacao) meta.push((a.data_assinatura ? 'Assinado ' : 'Publicado ' + (a.fonte_data ? 'no ' + esc(a.fonte_data) + ' ' : '')) + 'em ' + esc(fmtData(a.data_publicacao)));
    var corpo = '';
    if (a.tese) corpo += '<div class="juris-bloco"><span class="juris-bloco-rotulo">Tese' + (a.tema ? ' (Tema ' + esc(a.tema) + ')' : '') + '</span><p>' + destacar(a.tese) + '</p></div>';
    if (a.ementa) corpo += a.sentenca ? corpoSentenca(a.ementa) : '<div class="juris-bloco"><span class="juris-bloco-rotulo">Ementa</span><p>' + destacar(a.ementa) + '</p></div>';
    if (a.informacoes_complementares) corpo += '<details class="juris-bloco"><summary>' + (a.tribunal === 'TRPAAP' ? 'Decisão da Turma' : 'Informações complementares') + '</summary><p>' + destacar(a.informacoes_complementares) + '</p></details>';
    if (!corpo) corpo = '<p class="juris-vazio-texto">Sem ementa nesta fonte. Abra a fonte para ler.</p>';
    return '' +
      '<article class="panel juris-item">' +
        '<header class="juris-item-topo"><h3 class="juris-item-titulo">' + titulo + '</h3>' +
          (a.resultado && a.resultado !== 'nao_identificado'
            ? '<span class="juris-situacao juris-resultado juris-resultado-' + esc(a.resultado) + '" title="' + esc(a.sentenca ? 'Lido por programa no dispositivo: confira na sentença.' : (DICA_RESULTADO[a.resultado] || '') + ' Lido por programa na ementa: confira no inteiro teor.') + '">' + esc(a.resultado_nome || NOMES_RESULTADO[a.resultado] || NOMES_RESULTADO_SENTENCA[a.resultado] || '') + '</span>'
            : '') +
        '</header>' +
        corpo +
        (meta.length ? '<p class="juris-meta">' + meta.join(' · ') + '</p>' : '') +
        avisoPosteriores(a) +
        '<div class="juris-acoes">' +
          (a.link ? '<a class="juris-link" href="' + esc(a.link) + '" target="_blank" rel="noopener noreferrer">' + esc(a.link_nome || 'Abrir no STJ') + '</a>' : '') +
          (a.link_pesquisa ? '<a class="juris-link juris-link-secundario" href="' + esc(a.link_pesquisa) + '" target="_blank" rel="noopener noreferrer" title="Se o inteiro teor não abrir, a pesquisa do STJ mostra o acórdão pelo número de registro">Pesquisar no STJ</a>' : '') +
          (a.ementa ? '<button type="button" class="juris-copiar" data-id="' + esc(a.id) + '" title="' + (a.sentenca ? 'Copia tribunal, processo, vara, juiz, data, texto e link' : 'Copia tribunal, processo, relator, órgão, datas, ementa e link') + '">Copiar citação</button>' + caixaMarcar('a', a.id) : '') +
        '</div>' +
      '</article>';
  }

  // STJ, AgInt no AREsp 123, Rel. Min. X, Terceira Turma, julgado em 01/09/2026, publicado em 05/09/2026.
  // Ementa: "...". Disponível em: <link>. Acesso em: 06/12/2026.
  function citacaoAcordao(a, hoje) {
    var cab = (a.sigla || nomeTribunal(a.tribunal)) + (a.sentenca ? ', sentença, ' : ', ') + (a.classe + ' ' + a.numero).trim();
    if (a.relator) cab += (a.sentenca ? ', Juiz(a) ' : a.tribunal === 'STJ' ? ', Rel. Min. ' : ', Rel. ') + a.relator;
    if (a.orgao_julgador) cab += ', ' + a.orgao_julgador;
    if (a.data_julgamento) cab += ', julgado em ' + fmtData(a.data_julgamento);
    if (a.data_publicacao) cab += (a.data_assinatura ? ', assinado ' : ', publicado ' + (a.fonte_data ? 'no ' + a.fonte_data + ' ' : '')) + 'em ' + fmtData(a.data_publicacao);
    var partes = [cab + '.', (a.sentenca ? 'Sentença: "' : 'Ementa: "') + String(a.ementa || '').replace(/\s*\n+\s*/g, ' ') + '".'];
    if (a.link) partes.push('Disponível em: ' + a.link + '. Acesso em: ' + (hoje || hojeBelem()) + '.');
    return partes.join(' ');
  }

  function mostrarOficiais() {
    var alvo = raiz.querySelector('#juris-oficiais');
    var q = estado.q;
    if (!q) { alvo.innerHTML = ''; return; }
    alvo.innerHTML = '<div class="panel juris-oficiais">' +
      '<p class="juris-bloco-rotulo">Pesquisar “' + esc(q) + '” nos sites oficiais</p>' +
      '<div class="juris-oficiais-lista">' +
      SITES_OFICIAIS.map(function (s, i) {
        return '<a class="juris-oficial" data-site="' + i + '" href="' + esc(s.url(q)) + '" target="_blank" rel="noopener noreferrer" title="' + esc(s.titulo) + (s.colar ? ': abre a página de pesquisa e copia o termo para você colar' : '') + '">' + esc(s.nome) + '</a>';
      }).join('') +
      '</div>' +
      '<p class="juris-info" id="juris-oficiais-aviso">STJ e STF já abrem com a pesquisa feita. Nos demais, o termo é copiado: é só colar (Ctrl+V) na pesquisa do site.</p>' +
    '</div>';
  }

  // Na busca ampliada, o precedente que nao tem todas as palavras da pesquisa leva um aviso no topo do cartao.
  function seloParcial(p) {
    return p && p.todas_as_palavras === false
      ? '<span class="juris-situacao juris-parcial" title="Não tem todas as palavras da pesquisa: confira se trata da sua tese">Parte das palavras</span>' : '';
  }
  // Aviso acima da lista: sinonimos usados e, se a pesquisa foi ampliada, quantas palavras foram exigidas.
  function avisoDaBusca(dados, acordaos) {
    var partes = [];
    var cor = dados.corrigido;
    if (cor && cor.de && cor.para) partes.push('Nada apareceu para “' + cor.de + '”. Mostrando os resultados para “' + cor.para + '”, que parece ser o que você quis escrever.');
    var a = dados.ampliada;
    if (a) {
      var tipo = acordaos ? 'acórdão' : 'precedente';
      partes.push(a.com_todas
        ? 'Só ' + fmtNumero(a.com_todas) + (a.com_todas === 1 ? ' ' + tipo + ' tem' : ' ' + tipo + 's têm') + ' todas as palavras da pesquisa e ' +
          (a.com_todas === 1 ? 'aparece' : 'aparecem') + ' primeiro. Os demais têm ' + a.exigidas + ' das ' + a.de + ' partes da pesquisa: confira se tratam da sua tese.'
        : 'Nenhum ' + tipo + ' tinha todas as palavras da pesquisa. Mostrando os que têm pelo menos ' + a.exigidas + ' das ' + a.de +
          ' partes dela: confira se tratam da sua tese.');
    }
    var sin = dados.sinonimos || [];
    if (sin.length) {
      partes.push('Também procurei por: ' + sin.map(function (x) { return '“' + x.digitado + '” = ' + x.tambem.map(function (t) { return '“' + t + '”'; }).join(', '); }).join('; ') + '.');
    }
    return partes.length ? '<div class="juris-aviso-busca' + (a ? ' juris-aviso-ampliada' : '') + '">' + partes.map(function (t) { return '<p>' + esc(t) + '</p>'; }).join('') + '</div>' : '';
  }

  function cartao(p) {
    var titulo = esc(p.tribunal) + ' · ' + esc(p.especie_nome) + ' nº ' + esc(p.numero);
    if (p.verbete) return cartaoVerbete(p, titulo);
    var meta = [];
    if (p.orgao_julgador) meta.push('Órgão julgador: ' + esc(p.orgao_julgador));
    if (p.data_julgamento) meta.push('Julgamento: ' + esc(fmtData(p.data_julgamento)));
    if (p.data_afetacao) meta.push('Afetação: ' + esc(fmtData(p.data_afetacao)));
    if (p.atualizado_em) meta.push('Atualizado em ' + esc(fmtData(p.atualizado_em)));
    var corpo = '';
    if (p.tese) corpo += '<div class="juris-bloco"><span class="juris-bloco-rotulo">Tese</span><p>' + destacar(p.tese) + '</p></div>';
    if (p.questao) {
      if (p.tese) corpo += '<details class="juris-bloco"><summary>Questão submetida a julgamento</summary><p>' + destacar(p.questao) + '</p></details>';
      else corpo += '<div class="juris-bloco"><span class="juris-bloco-rotulo">Questão em discussão (ainda sem tese)</span><p>' + destacar(p.questao) + '</p></div>';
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
          seloParcial(p) +
        '</header>' +
        corpo +
        (meta.length ? '<p class="juris-meta">' + meta.join(' · ') + '</p>' : '') +
        (processos.length ? '<p class="juris-meta">Processos paradigma: ' + processos.join(', ') + '</p>' : '') +
        '<div class="juris-acoes">' +
          '<a class="juris-link" href="' + esc(p.link) + '" target="_blank" rel="noopener noreferrer">Abrir no Banco Nacional de Precedentes</a>' +
          (p.tese ? '<button type="button" class="juris-copiar" data-id="' + esc(p.id) + '" title="Copia tribunal, número, processo paradigma, tese, situação e link">Copiar citação</button>' + caixaMarcar('p', p.id) : '') +
        '</div>' +
      '</article>';
  }

  // Sumula, OJ ou PN do TST: titulo do verbete, texto, historico de redacoes e link para o livro oficial.
  function cartaoVerbete(p, titulo) {
    var corpo = '';
    if (p.titulo) corpo += '<p class="juris-verbete-titulo">' + destacar(p.titulo) + '</p>';
    if (p.tese) corpo += '<div class="juris-bloco"><span class="juris-bloco-rotulo">Texto</span><p>' + destacar(p.tese) + '</p></div>';
    else corpo += '<p class="juris-vazio-texto">O livro do TST não repete o texto deste verbete. Veja o histórico ou abra o livro.</p>';
    if (p.nota) corpo += '<p class="juris-meta">No livro do TST: ' + esc(p.nota) + '</p>';
    if (p.reafirmado_em_irr) corpo += '<details class="juris-bloco"><summary>Reafirmado em recurso repetitivo (IRR)</summary><p>' + paragrafos(p.reafirmado_em_irr) + '</p></details>';
    if (p.historico) corpo += '<details class="juris-bloco"><summary>Histórico de redações</summary><p>' + paragrafos(p.historico) + '</p></details>';
    var meta = [];
    if (p.orgao_julgador) meta.push('Órgão: ' + esc(p.orgao_julgador));
    if (p.atualizado_em) meta.push('Último ato em ' + esc(fmtData(p.atualizado_em)));
    return '' +
      '<article class="panel juris-item">' +
        '<header class="juris-item-topo">' +
          '<h3 class="juris-item-titulo">' + titulo + '</h3>' +
          (p.situacao ? '<span class="juris-situacao">' + esc(p.situacao) + '</span>' : '') +
          seloParcial(p) +
        '</header>' +
        corpo +
        (meta.length ? '<p class="juris-meta">' + meta.join(' · ') + '</p>' : '') +
        '<div class="juris-acoes">' +
          '<a class="juris-link" href="' + esc(p.link) + '" target="_blank" rel="noopener noreferrer">' + esc(p.link_nome || 'Abrir na fonte') + '</a>' +
          (p.tese ? '<button type="button" class="juris-copiar" data-id="' + esc(p.id) + '" title="Copia tribunal, número, título, texto, situação e link">Copiar citação</button>' + caixaMarcar('p', p.id) : '') +
        '</div>' +
      '</article>';
  }

  // Selecao de varios julgados para copiar as citacoes juntas. Vale entre paginas e bases (cada item guarda
  // os dados que a citacao usa) e dura enquanto a aba do navegador estiver aberta (sessionStorage).
  var MAX_MARCADOS = 50;
  var CHAVE_MARCADOS = 'juris_marcados';
  function lerMarcados() {
    try {
      var l = JSON.parse(sessionStorage.getItem(CHAVE_MARCADOS) || '[]');
      return Array.isArray(l) ? l.filter(function (m) { return m && (m.tipo === 'a' || m.tipo === 'p') && m.item && m.item.id != null; }).slice(0, MAX_MARCADOS) : [];
    } catch (e) { return []; }
  }
  function gravarMarcados() {
    try { sessionStorage.setItem(CHAVE_MARCADOS, JSON.stringify(estado.marcados)); } catch (e) { /* sem armazenamento: vale so nesta pagina */ }
  }
  function chaveMarcado(tipo, id) { return tipo + ':' + String(id); }
  function posicaoMarcado(chave) {
    for (var i = 0; i < estado.marcados.length; i++) if (estado.marcados[i].chave === chave) return i;
    return -1;
  }
  function caixaMarcar(tipo, id) {
    var chave = chaveMarcado(tipo, id);
    return '<label class="juris-check juris-marcar" title="Marque vários julgados e copie todas as citações de uma vez">' +
      '<input type="checkbox" class="juris-marca" data-chave="' + esc(chave) + '"' + (posicaoMarcado(chave) !== -1 ? ' checked' : '') + '> Marcar</label>';
  }
  function tituloMarcado(m) {
    var i = m.item;
    if (m.tipo === 'a') return i.tribunal + ' · ' + (String(i.classe || '') + ' ' + String(i.numero || '')).trim();
    return i.tribunal + ' · ' + i.especie_nome + ' nº ' + i.numero;
  }
  function citacaoMarcado(m, hoje) { return m.tipo === 'a' ? citacaoAcordao(m.item, hoje) : textoParaCopiar(m.item, hoje); }
  // Na ordem em que foram marcados, uma citacao por paragrafo (linha em branco entre elas).
  function textoMarcados(lista, hoje) {
    var h = hoje || hojeBelem();
    return lista.map(function (m) { return citacaoMarcado(m, h); }).join('\n\n');
  }
  // Devolve false quando o limite foi atingido.
  function marcar(tipo, item) {
    var chave = chaveMarcado(tipo, item.id);
    if (posicaoMarcado(chave) !== -1) return true;
    if (estado.marcados.length >= MAX_MARCADOS) return false;
    estado.marcados.push({ chave: chave, tipo: tipo, item: item });
    return true;
  }
  function desmarcar(chave) {
    var i = posicaoMarcado(chave);
    if (i !== -1) estado.marcados.splice(i, 1);
  }
  function mostrarSelecao(aviso) {
    if (!raiz) return;
    var alvo = raiz.querySelector('#juris-selecao');
    var n = estado.marcados.length;
    if (!n) { alvo.hidden = true; alvo.innerHTML = ''; return; }
    alvo.hidden = false;
    alvo.innerHTML = '' +
      '<div class="juris-selecao-linha">' +
        '<span class="juris-selecao-conta">' + n + (n === 1 ? ' julgado marcado' : ' julgados marcados') + '</span>' +
        '<button type="button" class="juris-botao juris-copiar-marcados">' + (n === 1 ? 'Copiar a citação' : 'Copiar as ' + n + ' citações') + '</button>' +
        '<button type="button" class="juris-limpar juris-desmarcar-todos">Desmarcar todos</button>' +
        (window.JurisprudenciaPastas ? window.JurisprudenciaPastas.htmlSalvarNaPasta() : '') +
      '</div>' +
      (aviso ? '<p class="juris-info juris-selecao-aviso">' + esc(aviso) + '</p>' : '') +
      '<details class="juris-selecao-lista"' + (estado.listaAberta ? ' open' : '') + '><summary>Ver os marcados</summary><ol>' +
        estado.marcados.map(function (m) {
          return '<li><span>' + esc(tituloMarcado(m)) + '</span> <button type="button" class="juris-tirar" data-chave="' + esc(m.chave) + '" title="Tirar da seleção">Tirar</button></li>';
        }).join('') +
      '</ol></details>';
  }
  function atualizarCaixas() {
    Array.prototype.forEach.call(raiz.querySelectorAll('.juris-marca'), function (c) { c.checked = posicaoMarcado(c.getAttribute('data-chave')) !== -1; });
  }

  function hojeBelem() {
    try { return new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Belem' }); } catch (e) { return fmtData(new Date().toISOString().slice(0, 10)); }
  }
  // Citacao para a peca: so com os dados que a fonte traz (nada inventado). Ex.:
  // STJ, Recurso repetitivo nº 1474, processo paradigma REsp 2252171, rel. X, Segunda Seção, julgado em 01/02/2026.
  // Tese: "...". Situação: Afetado (atualizado em 03/12/2026). Disponível em: <link>. Acesso em: 04/12/2026.
  function textoParaCopiar(p, hoje) {
    if (p.verbete) return textoVerbeteParaCopiar(p, hoje);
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

  // Ex.: TST, Súmula nº 331 (CONTRATO DE PRESTAÇÃO DE SERVIÇOS. LEGALIDADE). Texto: "...". Situação: Vigente com
  // itens cancelados (último ato em 02/07/2025). Disponível em: <livro>. Acesso em: 06/12/2026.
  function textoVerbeteParaCopiar(p, hoje) {
    var cab = p.tribunal + ', ' + p.especie_nome + ' nº ' + p.numero + (p.titulo ? ' (' + p.titulo.replace(/\.$/, '') + ')' : '');
    var partes = [cab + '.', 'Texto: "' + String(p.tese || '').replace(/\s*\n+\s*/g, ' ') + '".'];
    if (p.situacao) partes.push('Situação: ' + p.situacao + (p.atualizado_em ? ' (último ato em ' + fmtData(p.atualizado_em) + ')' : '') + '.');
    if (p.link) partes.push('Disponível em: ' + p.link + '. Acesso em: ' + (hoje || hojeBelem()) + '.');
    return partes.join(' ');
  }

  // ", dos mais recentes aos mais antigos" etc., com o aviso quando a relevancia nao pode valer.
  function textoOrdem(dados) {
    var ordem = dados.ordem || ordemPadrao();
    var t = ordem === 'antigos' ? ', dos mais antigos aos mais recentes'
      : ordem === 'recentes' ? ', dos mais recentes aos mais antigos'
      : ', dos mais relevantes para a pesquisa aos menos relevantes';
    if (ordem === 'relevancia' && dados.relevancia_parcial) {
      t += ' (a relevância vale entre os ' + fmtNumero(dados.limite_relevancia) + ' mais recentes; use o período ou outro filtro para afinar)';
    }
    if (ordemEscolhida() === 'relevancia' && ordem !== 'relevancia') t += ' (para ordenar por relevância, pesquise por palavras)';
    return t;
  }

  function mostrarResultados(dados) {
    termosAtuais = termosParaDestacar(estado.q);
    somarDestaques(dados.destacar);
    var alvo = raiz.querySelector('#juris-resultados');
    estado.ultimo = dados;
    var acordaos = dados.base === 'acordaos';
    mostrarOficiais();
    if (!dados.total) {
      alvo.innerHTML = '<div class="empty-state"><div class="msg">' + (ehSentencas() ? 'Nenhuma sentença encontrada.' : acordaos ? 'Nenhum acórdão encontrado.' : 'Nenhum precedente encontrado.') +
        ' Tente outras palavras, tire os filtros ou use os sites oficiais abaixo.</div></div>';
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
    alvo.innerHTML = avisoDaBusca(dados, acordaos) +
      '<p class="juris-contagem">' + fmtNumero(dados.total) +
        (ehSentencas() ? (dados.total === 1 ? ' sentença encontrada' : ' sentenças encontradas')
          : acordaos ? (dados.total === 1 ? ' acórdão encontrado' : ' acórdãos encontrados')
                  : (dados.total === 1 ? ' precedente encontrado' : ' precedentes encontrados')) +
        (dados.total > 1 ? textoOrdem(dados) : '') +
        (dados.total > dados.por_pagina ? ' · mostrando ' + ini + ' a ' + fim : '') +
        ' <button type="button" class="juris-limpar juris-marcar-pagina" title="Marca todos os julgados desta página que têm citação">Marcar todos desta página</button></p>' +
      dados.resultados.map(acordaos ? cartaoAcordao : cartao).join('') +
      (paginas > 1 ? nav : '');
  }

  function pesquisar(pagina) {
    estado.pagina = pagina || 1;
    var alvo = raiz.querySelector('#juris-resultados');
    mostrarOficiais();
    guardarNoEndereco();
    mostrarSalvas();
    atualizarContagem();
    var meu = ++pedidoBusca;
    if (ehTodas()) {
      estado.ultimo = null;
      alvo.innerHTML = estado.q ? '' : '<div class="empty-state"><div class="msg">Digite um assunto ou um número (tema, súmula, processo) e clique em Pesquisar: a pesquisa procura em todas as bases ao mesmo tempo.</div></div>';
      return;
    }
    var semFiltro = ehAcordaos() ? (!estado.orgao && !estado.relator && !estado.resultado && !estado.de && !estado.ate) : (!estado.tribunal && !estado.especie);
    if (!estado.q && semFiltro) {
      alvo.innerHTML = '<div class="empty-state"><div class="msg">' + (ehAcordaos()
        ? 'Digite um assunto ou o número do processo e clique em Pesquisar.'
        : 'Digite um assunto ou o número do precedente e clique em Pesquisar.') + '</div></div>';
      return;
    }
    alvo.innerHTML = '<div class="empty-state"><div class="msg">Pesquisando…</div></div>';
    var pedido = ehAcordaos()
      ? { base: 'acordaos', tribunal: BASES_ACORDAOS[estado.base].tribunal, q: estado.q, orgao: estado.base === 'tnu' ? '' : estado.orgao,
          relator: estado.relator, resultado: estado.resultado, de: estado.de, ate: estado.ate, ordem: estado.ordem, pagina: estado.pagina }
      : { q: estado.q, tribunal: estado.tribunal, especie: estado.especie, com_tese: estado.com_tese, vigentes: estado.vigentes, ordem: estado.ordem, pagina: estado.pagina };
    apiGet(pedido)
      .then(function (dados) { if (meu === pedidoBusca) mostrarResultados(dados); })
      .catch(function (e) {
        if (meu !== pedidoBusca) return;
        alvo.innerHTML = '<div class="empty-state"><div class="msg">' + esc(e.message || 'Não foi possível pesquisar agora.') + '</div></div>';
      });
  }

  // A pesquisa atual (palavras, base e filtros, sem a pagina) no mesmo formato do endereco. Sem "base" = todas
  // as bases; cancelados ficam escondidos por padrao e so entram quando o advogado pede para ve-los.
  var CAMPOS_PESQUISA = ['q', 'tribs', 'tribunal', 'especie', 'com_tese', 'orgao', 'relator', 'resultado', 'de', 'ate', 'ordem'];
  function paramsDaPesquisa() {
    var lista = [];
    if (!ehTodas()) lista.push(['base', estado.base || 'precedentes']);
    CAMPOS_PESQUISA.forEach(function (k) { if (estado[k]) lista.push([k, estado[k]]); });
    if (estado.vigentes !== '1') lista.push(['cancelados', '1']);
    return lista.map(function (kv) { return encodeURIComponent(kv[0]) + '=' + encodeURIComponent(kv[1]); }).join('&');
  }

  // Guarda a pesquisa no endereco (recarregar ou mandar o link abre a mesma pesquisa).
  function guardarNoEndereco() {
    try {
      var url = new URL(window.location.href);
      // So mexe nos campos da pesquisa: outro parametro que estiver no endereco fica como esta.
      CAMPOS_PESQUISA.concat(['base', 'cancelados', 'pagina']).forEach(function (k) { url.searchParams.delete(k); });
      new URLSearchParams(paramsDaPesquisa()).forEach(function (v, k) { url.searchParams.set(k, v); });
      if (estado.pagina > 1 && !ehTodas()) url.searchParams.set('pagina', estado.pagina);
      window.history.replaceState(null, '', url.toString());
    } catch (e) { /* navegador antigo: so nao guarda a pesquisa no endereco */ }
  }

  // Le uma pesquisa no formato do endereco (o proprio endereco ou uma pesquisa salva). Tudo que nao for
  // reconhecido fica no padrao: o servidor confere de novo cada filtro.
  function aplicarParametros(texto) {
    var p;
    try { p = new URLSearchParams(texto || ''); } catch (e) { return; }
    estado.q = (p.get('q') || '').slice(0, 200);
    // Tribunais marcados (sem "tribs" = todos): so os codigos conhecidos.
    definirMarcados(String(p.get('tribs') || '').split(','));
    estado.tribunal = (p.get('tribunal') || '').slice(0, 20);
    estado.especie = (p.get('especie') || '').slice(0, 20);
    estado.com_tese = p.get('com_tese') === '1' ? '1' : '';
    estado.vigentes = p.get('cancelados') === '1' ? '' : '1';
    // Sem "base" = todas as bases; "precedentes" = so os precedentes obrigatorios.
    var b = p.get('base');
    estado.base = Object.prototype.hasOwnProperty.call(BASES_ACORDAOS, b) ? b : b === 'precedentes' ? '' : 'todas';
    // Varas do 1o grau tem nomes longos ("Juizado Especial Cível e Criminal Adjunto à Vara Federal da SSJ de ..."): ate 120.
    estado.orgao = (p.get('orgao') || '').slice(0, 120);
    estado.relator = (p.get('relator') || '').slice(0, 120);
    estado.resultado = Object.prototype.hasOwnProperty.call(NOMES_RESULTADO, p.get('resultado')) ? p.get('resultado') : '';
    estado.de = dataOk(p.get('de'));
    estado.ate = dataOk(p.get('ate'));
    estado.ordem = Object.prototype.hasOwnProperty.call(NOMES_ORDEM, p.get('ordem')) ? p.get('ordem') : '';
    estado.pagina = Math.min(Math.max(parseInt(p.get('pagina'), 10) || 1, 1), 50);
  }

  // ---------- Pesquisas salvas: o advogado guarda a pesquisa (palavras, base e filtros) e repete com um clique ----------
  // Ficam neste navegador (localStorage): nao mexem no banco. Outro computador ou o celular tem a sua propria lista.
  var MAX_SALVAS = 30;
  var CHAVE_SALVAS = 'juris_pesquisas_salvas';
  var salvando = false;   // o campo do nome esta aberto
  var avisoSalvas = '';
  function lerSalvas() {
    try {
      var l = JSON.parse(localStorage.getItem(CHAVE_SALVAS) || '[]');
      if (!Array.isArray(l)) return [];
      return l.filter(function (s) { return s && typeof s.id === 'string' && typeof s.nome === 'string' && typeof s.params === 'string'; })
        .map(function (s) { return { id: s.id.slice(0, 40), nome: s.nome.slice(0, 80), params: s.params.slice(0, 1200), criada: typeof s.criada === 'string' ? s.criada.slice(0, 30) : '' }; })
        .slice(0, MAX_SALVAS);
    } catch (e) { return []; }
  }
  function gravarSalvas(lista) {
    try { localStorage.setItem(CHAVE_SALVAS, JSON.stringify(lista)); return true; } catch (e) { return false; }
  }
  function nomeDaBase(base) {
    return base === 'todas' ? (estado.tribs ? 'tribunais marcados' : 'todas as bases') : BASES_ACORDAOS[base] ? BASES_ACORDAOS[base].nome : 'precedentes';
  }
  // Resumo legivel de uma pesquisa: "dano moral · acórdãos do TJAP · Turma Recursal · Provido · de 01/01/2026".
  function resumoPesquisa(params) {
    var guardado = {};
    CAMPOS_PESQUISA.concat(['base', 'vigentes', 'pagina']).forEach(function (k) { guardado[k] = estado[k]; });
    aplicarParametros(params);
    var partes = [estado.q ? '“' + estado.q + '”' : 'sem palavras', nomeDaBase(estado.base)];
    if (estado.tribs) partes.push('só ' + tribsMarcados().map(function (c) { return tribunalTela(c).nome; }).join(', '));
    if (estado.tribunal) partes.push('tribunal ' + estado.tribunal);
    if (estado.especie) partes.push('tipo ' + estado.especie);
    if (estado.com_tese) partes.push('só com tese');
    if (estado.vigentes !== '1') partes.push('com cancelados');
    if (estado.orgao) partes.push('órgão ' + estado.orgao);
    if (estado.relator) partes.push('relator ' + estado.relator);
    if (estado.resultado) partes.push(NOMES_RESULTADO[estado.resultado]);
    if (estado.de) partes.push('de ' + fmtData(estado.de));
    if (estado.ate) partes.push('até ' + fmtData(estado.ate));
    if (estado.ordem) partes.push(NOMES_ORDEM[estado.ordem].toLowerCase());
    Object.keys(guardado).forEach(function (k) { estado[k] = guardado[k]; });
    return partes.join(' · ');
  }
  // Nome sugerido: as palavras pesquisadas e, fora de "todas as bases", a base.
  function nomeSugerido() {
    var n = estado.q || 'Pesquisa sem palavras';
    if (!ehTodas()) n += ' (' + nomeDaBase(estado.base) + ')';
    return n.slice(0, 80);
  }
  function temPesquisa() {
    return !!(estado.q || estado.tribunal || estado.especie || estado.orgao || estado.relator || estado.resultado || estado.de || estado.ate);
  }
  // Devolve { ok, aviso }.
  function salvarPesquisa(nome) {
    var params = paramsDaPesquisa();
    if (!temPesquisa()) return { ok: false, aviso: 'Faça uma pesquisa antes de salvar.' };
    var lista = lerSalvas();
    var igual = lista.filter(function (s) { return s.params === params; })[0];
    if (igual) return { ok: false, aviso: 'Esta pesquisa já está salva como “' + igual.nome + '”.' };
    if (lista.length >= MAX_SALVAS) return { ok: false, aviso: 'Limite de ' + MAX_SALVAS + ' pesquisas salvas: apague alguma para salvar outra.' };
    var limpo = String(nome || '').replace(/\s+/g, ' ').trim().slice(0, 80) || nomeSugerido();
    var id = 's' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
    lista.unshift({ id: id, nome: limpo, params: params, criada: new Date().toISOString() });
    if (!gravarSalvas(lista)) return { ok: false, aviso: 'Este navegador não deixou guardar a pesquisa (armazenamento cheio ou bloqueado).' };
    return { ok: true, aviso: 'Pesquisa salva como “' + limpo + '”.' };
  }
  function apagarSalva(id) {
    gravarSalvas(lerSalvas().filter(function (s) { return s.id !== id; }));
  }
  function mostrarSalvas() {
    if (!raiz) return;
    var alvo = raiz.querySelector('#juris-salvas');
    if (!alvo) return;
    var lista = lerSalvas();
    var atual = paramsDaPesquisa();
    var jaSalva = lista.some(function (s) { return s.params === atual; });
    var html = '<div class="juris-salvas-topo">' +
      '<span class="juris-bloco-rotulo">Pesquisas salvas' + (lista.length ? ' (' + lista.length + ')' : '') + '</span>' +
      (salvando ? '' : '<button type="button" class="juris-limpar juris-salvar-abrir"' + (temPesquisa() && !jaSalva ? '' : ' disabled') +
        ' title="' + (jaSalva ? 'Esta pesquisa já está salva' : 'Guarda as palavras, a base e os filtros desta pesquisa') + '">' + (jaSalva ? 'Pesquisa já salva' : 'Salvar esta pesquisa') + '</button>') +
    '</div>';
    if (salvando) {
      html += '<form class="juris-salvar-form" id="juris-salvar-form">' +
        '<label class="juris-salvar-rotulo" for="juris-salvar-nome">Nome da pesquisa</label>' +
        '<input id="juris-salvar-nome" class="juris-campo juris-salvar-nome" type="text" maxlength="80" value="' + esc(nomeSugerido()) + '">' +
        '<button type="submit" class="juris-botao">Salvar</button>' +
        '<button type="button" class="juris-limpar juris-salvar-cancelar">Cancelar</button>' +
        '<p class="juris-info juris-salvar-resumo">' + esc(resumoPesquisa(atual)) + '</p>' +
      '</form>';
    }
    if (lista.length) {
      html += '<ul class="juris-salvas-lista">' + lista.map(function (s) {
        return '<li class="juris-salva' + (s.params === atual ? ' juris-salva-atual' : '') + '">' +
          '<button type="button" class="juris-salva-abrir" data-id="' + esc(s.id) + '" title="' + esc(resumoPesquisa(s.params)) + '">' + esc(s.nome) + '</button>' +
          '<button type="button" class="juris-salva-apagar" data-id="' + esc(s.id) + '" aria-label="Apagar a pesquisa salva ' + esc(s.nome) + '" title="Apagar esta pesquisa salva">×</button>' +
        '</li>';
      }).join('') + '</ul>';
    } else if (!salvando) {
      html += '<p class="juris-info juris-salvas-vazio">Faça uma pesquisa e clique em “Salvar esta pesquisa” para repeti-la depois com um clique. Fica guardada neste navegador.</p>';
    }
    if (avisoSalvas) html += '<p class="juris-info juris-salvas-aviso" role="status">' + esc(avisoSalvas) + '</p>';
    alvo.innerHTML = html;
  }
  // Clique numa pesquisa salva: volta a base e os filtros guardados e pesquisa de novo (os dados sao os de hoje).
  function abrirSalva(id) {
    var s = lerSalvas().filter(function (x) { return x.id === id; })[0];
    if (!s) { avisoSalvas = 'Esta pesquisa não está mais salva.'; mostrarSalvas(); return; }
    aplicarParametros(s.params);
    estado.pagina = 1;
    salvando = false;
    avisoSalvas = '';
    sincronizarCampos();
    mostrarBase();
    pesquisar(1);
  }
  // Leva o estado para os campos do formulario (os da base e do periodo ficam com mostrarBase).
  function sincronizarCampos() {
    raiz.querySelector('#juris-q').value = estado.q;
    raiz.querySelector('#juris-com-tese').checked = estado.com_tese === '1';
    raiz.querySelector('#juris-vigentes').checked = estado.vigentes === '1';
    var selT = raiz.querySelector('#juris-tribunal');
    var selE = raiz.querySelector('#juris-especie');
    selT.value = estado.tribunal;
    selE.value = estado.especie;
    // Com a lista ja carregada, tribunal ou tipo que nao existe mais volta para "Todos".
    if (estado.opcoes) { estado.tribunal = selT.value; estado.especie = selE.value; }
  }

  // ---------- Busca unica: quantos julgados a pesquisa acha em cada base ----------
  // A contagem fica no topo em todas as bases, para o advogado pular de um tribunal a outro com um clique.
  // So vai ao banco quando as palavras, o periodo ou os filtros que mudam a contagem mudam.
  var pedidoContagem = 0;
  var pedidoBusca = 0; // so a resposta da ultima pesquisa aparece (troca rapida de base)
  function chaveContagem() { return [estado.q, estado.de, estado.ate, estado.vigentes, estado.com_tese].join('|'); }
  function atualizarContagem() {
    var alvo = raiz.querySelector('#juris-todas');
    if (!estado.q) { alvo.innerHTML = ''; estado.contagem = null; estado.contagemChave = ''; return; }
    var chave = chaveContagem();
    if (estado.contagem && estado.contagemChave === chave) { mostrarContagem(estado.contagem); return; }
    var meu = ++pedidoContagem;
    if (ehTodas()) alvo.innerHTML = '<div class="empty-state"><div class="msg">Pesquisando em todas as bases…</div></div>';
    apiGet({ acao: 'contagem', q: estado.q, de: estado.de, ate: estado.ate, vigentes: estado.vigentes, com_tese: estado.com_tese })
      .then(function (dados) {
        if (meu !== pedidoContagem) return;
        estado.contagem = dados; estado.contagemChave = chave;
        mostrarContagem(dados);
      })
      .catch(function (e) {
        if (meu !== pedidoContagem) return;
        alvo.innerHTML = ehTodas() ? '<div class="empty-state"><div class="msg">' + esc(e.message || 'Não foi possível pesquisar agora.') + '</div></div>' : '';
      });
  }

  // ampliada: a base nao tinha nada (ou quase nada) com todas as palavras; o numero leva um * e a explicacao vai no rodape.
  function botaoBase(base, tribunal, rotulo, total, ampliada) {
    var atual = !ehTodas() && estado.base === base && (base !== '' || (estado.tribunal || '') === (tribunal || ''));
    return '<button type="button" class="juris-base-chip' + (atual ? ' juris-base-atual' : '') + (ampliada ? ' juris-base-ampliada' : '') + '" data-base="' + esc(base) + '"' +
      (tribunal ? ' data-tribunal="' + esc(tribunal) + '"' : '') + (total ? '' : ' disabled') + (atual ? ' aria-current="true"' : '') +
      (ampliada ? ' title="Busca ampliada: sem julgados com todas as palavras, conta os que têm quase todas"' : '') + '>' +
      esc(rotulo) + ' <strong>' + fmtNumero(total) + (ampliada ? '*' : '') + '</strong></button>';
  }
  var BASE_DO_TRIBUNAL = { STJ: 'acordaos', TJAP: 'tjap', TNU: 'tnu', TRT8: 'trt8', TRF1: 'trf1', TRPAAP: 'trpaap' };
  var NOME_ACORDAOS = { STJ: 'STJ', TJAP: 'TJAP', TNU: 'TNU', TRT8: 'TRT8', TRF1: 'TRF1 (previdenciário)', TRPAAP: 'Turmas Recursais PA/AP' };
  function mostrarContagem(dados) {
    var alvo = raiz.querySelector('#juris-todas');
    var periodo = (dados.de || dados.ate) ? ' (acórdãos ' + (dados.de && dados.ate ? 'de ' + fmtData(dados.de) + ' a ' + fmtData(dados.ate) : dados.de ? 'desde ' + fmtData(dados.de) : 'até ' + fmtData(dados.ate)) + ')' : '';
    var prec = dados.precedentes || { total: 0, tribunais: [] };
    var precAmpliada = !!prec.ampliada;
    // So os tribunais marcados nas caixinhas (o servidor conta todos; o filtro e na tela).
    var marc = tribsMarcados().map(tribunalTela);
    var codPrec = marc.map(function (t) { return t.prec; }).filter(Boolean);
    var tribsPrec = (prec.tribunais || []).filter(function (t) { return codPrec.indexOf(t.codigo) >= 0; });
    var acordaos = (dados.acordaos || []).filter(function (a) { return BASE_DO_TRIBUNAL[a.tribunal] && tribsMarcados().indexOf(a.tribunal) >= 0; });
    var totalPrec = todosMarcados() ? (prec.total || 0) : tribsPrec.reduce(function (s, t) { return s + (t.total || 0); }, 0);
    var total = todosMarcados() ? (dados.total || 0) : totalPrec + acordaos.reduce(function (s, a) { return s + (a.total || 0); }, 0);
    dados = Object.assign({}, dados, { total: total });
    var linhaPrec = (todosMarcados() ? botaoBase('', '', 'Todos', prec.total, precAmpliada) : '') +
      tribsPrec.map(function (t) { return botaoBase('', t.codigo, t.nome, t.total, precAmpliada); }).join('');
    if (!linhaPrec && codPrec.length) linhaPrec = '<span class="juris-info">nenhum</span>';
    var linhaAc = acordaos.map(function (a) { return botaoBase(BASE_DO_TRIBUNAL[a.tribunal], '', NOME_ACORDAOS[a.tribunal], a.total, !!a.ampliada); }).join('');
    var algumaAmpliada = (precAmpliada && tribsPrec.length) || acordaos.some(function (a) { return a.ampliada && a.total; });
    var sin = dados.sinonimos || [];
    var cor = dados.corrigido;
    var notas = (cor && cor.de && cor.para ? 'Nada apareceu para “' + cor.de + '”: estes são os resultados para “' + cor.para + '”, que parece ser o que você quis escrever. ' : '') +
      (algumaAmpliada ? '* Busca ampliada: nessas bases nenhum julgado (ou quase nenhum, nos precedentes) tinha todas as palavras; o número conta também os que têm quase todas. ' : '') +
      (sin.length ? 'Também procurei por: ' + sin.map(function (x) { return '“' + x.digitado + '” = ' + x.tambem.map(function (t) { return '“' + t + '”'; }).join(', '); }).join('; ') + '.' : '');
    var rodape = !dados.total
      ? 'Nada encontrado ' + (todosMarcados() ? 'em nenhuma base' : 'nos tribunais marcados') + '. Tente outras palavras, tire o período ou use os sites oficiais abaixo.'
      : ehTodas() ? 'Clique numa base para ver os julgados.'
      : 'Os números de cada base não contam os filtros de órgão julgador, relator, resultado e tipo.';
    alvo.innerHTML = '<div class="panel juris-todas">' +
      '<p class="juris-bloco-rotulo">' + fmtNumero(dados.total || 0) + (dados.total === 1 ? ' resultado' : ' resultados') + ' para “' + esc(dados.q || estado.q) + '” ' +
        esc(todosMarcados() ? 'em todas as bases' : 'em ' + marc.map(function (t) { return t.nome; }).join(', ')) + esc(periodo) + '</p>' +
      (codPrec.length ? '<div class="juris-todas-linha"><span class="juris-todas-nome">Precedentes obrigatórios e súmulas</span>' + linhaPrec + '</div>' : '') +
      (linhaAc ? '<div class="juris-todas-linha"><span class="juris-todas-nome">Acórdãos</span>' + linhaAc + '</div>' : '') +
      '<p class="juris-info">' + esc(rodape) + '</p>' +
      (notas ? '<p class="juris-info">' + esc(notas) + '</p>' : '') +
    '</div>';
  }

  // Clique numa contagem: abre aquela base com a mesma pesquisa (e, nos precedentes, so o tribunal clicado).
  function irParaBase(base, tribunal) {
    estado.base = base;
    estado.orgao = '';
    estado.relator = ''; // cada tribunal tem os seus relatores
    if (base === '') {
      estado.tribunal = tribunal || '';
      estado.especie = '';
      raiz.querySelector('#juris-tribunal').value = estado.tribunal;
      raiz.querySelector('#juris-especie').value = '';
    }
    mostrarBase();
    var form = raiz.querySelector('#juris-form');
    form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit'));
  }

  // Datas do periodo: so AAAA-MM-DD validas; invertidas, destroca (o servidor confere de novo).
  function dataOk(v) { return /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : ''; }
  function lerPeriodo() {
    var de = dataOk(raiz.querySelector('#juris-de').value);
    var ate = dataOk(raiz.querySelector('#juris-ate').value);
    if (de && ate && de > ate) { var t = de; de = ate; ate = t; raiz.querySelector('#juris-de').value = de; raiz.querySelector('#juris-ate').value = ate; }
    estado.de = de; estado.ate = ate;
  }

  function ligar() {
    var form = raiz.querySelector('#juris-form');
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      estado.q = raiz.querySelector('#juris-q').value.trim();
      estado.tribunal = raiz.querySelector('#juris-tribunal').value;
      estado.especie = raiz.querySelector('#juris-especie').value;
      estado.com_tese = raiz.querySelector('#juris-com-tese').checked ? '1' : '';
      estado.vigentes = raiz.querySelector('#juris-vigentes').checked ? '1' : '';
      estado.orgao = raiz.querySelector('#juris-orgao').value;
      if (estado.opcoes) estado.relator = raiz.querySelector('#juris-relator').value;
      estado.resultado = raiz.querySelector('#juris-resultado').value;
      lerPeriodo();
      raiz.querySelector('#juris-limpar-periodo').hidden = !estado.de && !estado.ate;
      pesquisar(1);
    });
    function trocarBase(base) {
      if (base === estado.base) return;
      estado.base = base;
      estado.orgao = '';
      estado.relator = ''; // cada tribunal tem os seus relatores
      mostrarBase();
      form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit'));
    }
    // Caixinhas: um tribunal so abre a lista dele; mais de um volta para a contagem (busca geral) so com os marcados.
    function aplicarMarcados(lista) {
      definirMarcados(lista);
      var marc = caixinhasMarcadas();
      if (marc.length === 1) {
        var t = tribunalTela(marc[0]);
        var base = baseDoTribunalSozinho(t);
        estado.tribunal = base === '' ? t.prec : '';
        estado.especie = '';
        var selT = raiz.querySelector('#juris-tribunal');
        if (selT) selT.value = estado.tribunal;
        estado.base = 'x'; // forca a troca mesmo se a base ja era essa
        trocarBase(base);
      } else {
        estado.tribunal = '';
        estado.base = 'x';
        trocarBase('todas');
      }
    }
    Array.prototype.forEach.call(raiz.querySelectorAll('input[name="juris-trib"]'), function (r) {
      r.addEventListener('change', function () {
        var lista = [];
        Array.prototype.forEach.call(raiz.querySelectorAll('input[name="juris-trib"]'), function (x) { if (x.checked) lista.push(x.value); });
        aplicarMarcados(lista); // nenhum marcado = volta a pesquisar em todos
      });
    });
    raiz.querySelector('#juris-marcar-todos').addEventListener('click', function () { aplicarMarcados([]); });
    // Caixinha do grupo: marcada = soma o grupo inteiro aos marcados; desmarcada = tira o grupo (sem nenhum, volta a todos).
    Array.prototype.forEach.call(raiz.querySelectorAll('input[name="juris-grupo"]'), function (c) {
      c.addEventListener('change', function () {
        var doGrupo = TRIBUNAIS_TELA.filter(function (t) { return t.grupo === c.value; }).map(function (t) { return t.codigo; });
        var marc = caixinhasMarcadas();
        aplicarMarcados(c.checked ? marc.concat(doGrupo) : marc.filter(function (x) { return doGrupo.indexOf(x) < 0; }));
      });
    });
    Array.prototype.forEach.call(raiz.querySelectorAll('.juris-sent'), function (b) {
      b.addEventListener('click', function () { trocarBase(b.getAttribute('data-base')); });
    });
    raiz.querySelector('#juris-oficiais').addEventListener('click', function (ev) {
      var a = ev.target.closest('.juris-oficial');
      if (!a) return;
      var site = SITES_OFICIAIS[parseInt(a.getAttribute('data-site'), 10)];
      if (site && site.colar && estado.q && navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(estado.q).catch(function () { /* sem area de transferencia: o site abre mesmo assim */ });
      }
    });
    raiz.querySelector('#juris-todas').addEventListener('click', function (ev) {
      var b = ev.target.closest('.juris-base-chip');
      if (!b || b.disabled) return;
      irParaBase(b.getAttribute('data-base') || '', b.getAttribute('data-tribunal') || '');
      raiz.querySelector('#juris-resultados').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    // A ordem escolhida pelo advogado vale para todas as bases, ate ele trocar de novo.
    raiz.querySelector('#juris-ordem').addEventListener('change', function () {
      estado.ordem = NOMES_ORDEM[this.value] ? this.value : '';
    });
    raiz.querySelector('#juris-limpar-periodo').addEventListener('click', function () {
      raiz.querySelector('#juris-de').value = '';
      raiz.querySelector('#juris-ate').value = '';
      form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit'));
    });
    ['#juris-tribunal', '#juris-especie', '#juris-com-tese', '#juris-vigentes', '#juris-orgao', '#juris-relator', '#juris-resultado', '#juris-ordem', '#juris-de', '#juris-ate'].forEach(function (sel) {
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
        var texto = estado.ultimo.base === 'acordaos' ? citacaoAcordao(p) : textoParaCopiar(p);
        var ok = function () { copiar.textContent = 'Copiado'; setTimeout(function () { copiar.textContent = 'Copiar citação'; }, 2000); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(texto).then(ok, function () { window.prompt('Copie o texto:', texto); });
        else window.prompt('Copie o texto:', texto);
        return;
      }
      var todos = ev.target.closest('.juris-marcar-pagina');
      if (todos && estado.ultimo) {
        var tipo = estado.ultimo.base === 'acordaos' ? 'a' : 'p';
        var cheio = false;
        estado.ultimo.resultados.forEach(function (r) {
          if (!(tipo === 'a' ? r.ementa : r.tese)) return;
          if (!marcar(tipo, r)) cheio = true;
        });
        gravarMarcados();
        atualizarCaixas();
        mostrarSelecao(cheio ? 'Limite de ' + MAX_MARCADOS + ' julgados marcados: copie ou tire alguns para marcar outros.' : '');
      }
    });
    raiz.querySelector('#juris-resultados').addEventListener('change', function (ev) {
      var caixa = ev.target.closest('.juris-marca');
      if (!caixa || !estado.ultimo) return;
      var chave = caixa.getAttribute('data-chave');
      var aviso = '';
      if (caixa.checked) {
        var tipo = chave.charAt(0);
        var id = chave.slice(2);
        var item = estado.ultimo.resultados.filter(function (r) { return String(r.id) === id; })[0];
        if (!item || !marcar(tipo, item)) {
          caixa.checked = false;
          if (item) aviso = 'Limite de ' + MAX_MARCADOS + ' julgados marcados: copie ou tire alguns para marcar outros.';
        }
      } else {
        desmarcar(chave);
      }
      gravarMarcados();
      mostrarSelecao(aviso);
    });
    var salvas = raiz.querySelector('#juris-salvas');
    salvas.addEventListener('click', function (ev) {
      if (ev.target.closest('.juris-salvar-abrir')) {
        salvando = true; avisoSalvas = '';
        mostrarSalvas();
        var campo = raiz.querySelector('#juris-salvar-nome');
        if (campo) { campo.focus(); campo.select(); }
        return;
      }
      if (ev.target.closest('.juris-salvar-cancelar')) { salvando = false; avisoSalvas = ''; mostrarSalvas(); return; }
      var abrir = ev.target.closest('.juris-salva-abrir');
      if (abrir) { abrirSalva(abrir.getAttribute('data-id')); return; }
      var apagar = ev.target.closest('.juris-salva-apagar');
      if (apagar) {
        var id = apagar.getAttribute('data-id');
        var s = lerSalvas().filter(function (x) { return x.id === id; })[0];
        if (s && window.confirm('Apagar a pesquisa salva “' + s.nome + '”?')) {
          apagarSalva(id);
          avisoSalvas = 'Pesquisa “' + s.nome + '” apagada.';
          mostrarSalvas();
        }
      }
    });
    salvas.addEventListener('submit', function (ev) {
      if (!ev.target.closest('#juris-salvar-form')) return;
      ev.preventDefault();
      var r = salvarPesquisa(raiz.querySelector('#juris-salvar-nome').value);
      if (r.ok || !temPesquisa()) salvando = false;
      avisoSalvas = r.aviso;
      mostrarSalvas();
    });
    salvas.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && salvando) { salvando = false; avisoSalvas = ''; mostrarSalvas(); }
    });

    var selecao = raiz.querySelector('#juris-selecao');
    selecao.addEventListener('toggle', function (ev) {
      if (ev.target.classList && ev.target.classList.contains('juris-selecao-lista')) estado.listaAberta = ev.target.open;
    }, true);
    selecao.addEventListener('click', function (ev) {
      var tirar = ev.target.closest('.juris-tirar');
      if (tirar) {
        desmarcar(tirar.getAttribute('data-chave'));
        gravarMarcados();
        atualizarCaixas();
        mostrarSelecao();
        return;
      }
      if (ev.target.closest('.juris-desmarcar-todos')) {
        estado.marcados = [];
        estado.listaAberta = false;
        gravarMarcados();
        atualizarCaixas();
        mostrarSelecao();
        return;
      }
      var naPasta = ev.target.closest('.juris-salvar-na-pasta');
      if (naPasta && window.JurisprudenciaPastas && estado.marcados.length) {
        var destino = selecao.querySelector('.juris-pasta-destino');
        naPasta.disabled = true;
        naPasta.textContent = 'Salvando…';
        window.JurisprudenciaPastas.salvarMarcados(parseInt(destino && destino.value, 10), estado.marcados.slice())
          .then(function (aviso) { mostrarSelecao(aviso); }, function () { mostrarSelecao('Não foi possível salvar na pasta agora.'); });
        return;
      }
      var copiarTodos = ev.target.closest('.juris-copiar-marcados');
      if (copiarTodos && estado.marcados.length) {
        var texto = textoMarcados(estado.marcados);
        var rotulo = copiarTodos.textContent;
        var ok = function () { copiarTodos.textContent = 'Copiado: é só colar na peça'; setTimeout(function () { copiarTodos.textContent = rotulo; }, 2500); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(texto).then(ok, function () { window.prompt('Copie o texto:', texto); });
        else window.prompt('Copie o texto:', texto);
      }
    });
  }

  function montar(elemento) {
    if (!elemento) return;
    raiz = elemento;
    raiz.innerHTML = htmlBase();
    try { aplicarParametros(window.location.search); } catch (e) { /* sem parametros */ }
    estado.marcados = lerMarcados();
    raiz.querySelector('#juris-q').value = estado.q;
    raiz.querySelector('#juris-com-tese').checked = estado.com_tese === '1';
    raiz.querySelector('#juris-vigentes').checked = estado.vigentes === '1';
    ligar();
    // Busca pela peca (jurisprudencia-peca.js): painel proprio, logo abaixo da pesquisa.
    if (window.JurisprudenciaPeca) window.JurisprudenciaPeca.montar(raiz.querySelector('#juris-peca'));
    // Conferir as citacoes de uma peca antes de protocolar (jurisprudencia-conferir.js).
    if (window.JurisprudenciaConferir) window.JurisprudenciaConferir.montar(raiz.querySelector('#juris-conferir'));
    // Pastas do escritorio (jurisprudencia-pastas.js): guardam os marcados por area, na conta do escritorio.
    if (window.JurisprudenciaPastas) {
      var prontas = window.JurisprudenciaPastas.montar(raiz.querySelector('#juris-pastas'), { citacao: citacaoMarcado, titulo: tituloMarcado });
      if (prontas && prontas.then) prontas.then(function () { mostrarSelecao(); });
    }
    mostrarBase();
    mostrarSelecao();
    apiGet({ acao: 'opcoes' }).then(preencherOpcoes).catch(function (e) {
      raiz.querySelector('#juris-info').textContent = e.message || 'Não foi possível carregar a base agora.';
    });
    pesquisar(estado.pagina);
    raiz.querySelector('#juris-q').focus();
  }

  window.JurisprudenciaUI = { montar: montar, _interno: { termosParaDestacar: termosParaDestacar, radical: radical, destacar: destacar, definirDestaque: function (q, extras) { termosAtuais = termosParaDestacar(q); somarDestaques(extras); }, avisoDaBusca: avisoDaBusca, fmtData: fmtData, textoParaCopiar: textoParaCopiar, cartao: cartao, cartaoAcordao: cartaoAcordao, citacaoAcordao: citacaoAcordao, textoMarcados: textoMarcados, marcar: marcar, desmarcar: desmarcar, lerMarcados: lerMarcados, caixaMarcar: caixaMarcar, MAX_MARCADOS: MAX_MARCADOS, mostrarContagem: mostrarContagem, paramsDaPesquisa: paramsDaPesquisa, aplicarParametros: aplicarParametros, salvarPesquisa: salvarPesquisa, lerSalvas: lerSalvas, apagarSalva: apagarSalva, resumoPesquisa: resumoPesquisa, mostrarSalvas: mostrarSalvas, MAX_SALVAS: MAX_SALVAS, estado: estado, _raiz: function (r) { raiz = r; }, avisosDaTela: avisosDaTela, mostrarSaude: mostrarSaude, SITES_OFICIAIS: SITES_OFICIAIS } };
})();
