/* Conversas da equipe (chat interno): pagina painel-conversas.html, icone com contador no topo e aba "Conversa" da ficha do
   processo. Fala so com /api/painel?acao=chat. Regras:
   - a consulta repetida ('marcador') leva so um passe de 10 minutos e devolve so um numero; as mensagens so sao buscadas
     quando ele muda. O ritmo esta em `intervalo`: aba escondida ou 10 minutos sem uso = nenhuma consulta;
   - texto de mensagem nunca vai para localStorage/sessionStorage, console ou endereco. Rascunho vive so na memoria da pagina;
   - quem decide o que cada um pode ver e o servidor (chat.py); aqui so se mostra o que ele devolveu. */
(function () {
  'use strict';

  // RITMO:inicio (trecho extraido por tests/conversas.test.js)
  var RITMO = { ABERTA: 5000, PARADA: 30000, OUTRA_TELA: 60000, PARADA_DEPOIS: 2 * 60000, OCIOSO: 10 * 60000, MAXIMO_ERRO: 5 * 60000 };
  // Quanto esperar entre duas consultas ao marcador; 0 = nao consultar.
  function intervalo(e) {
    if (e.oculta || e.agora - e.ultimoUso >= RITMO.OCIOSO) return 0;
    var ms = !e.aberta ? RITMO.OUTRA_TELA : (e.agora - e.ultimaNovidade < RITMO.PARADA_DEPOIS ? RITMO.ABERTA : RITMO.PARADA);
    return e.falhas ? Math.min(Math.max(ms * Math.pow(2, e.falhas), 15000), RITMO.MAXIMO_ERRO) : ms;
  }
  // RITMO:fim

  // TEXTO:inicio
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function semAcento(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
  function regexNomes(nomes) {
    var ordenados = nomes.filter(Boolean).slice().sort(function (a, b) { return b.length - a.length; });
    if (!ordenados.length) return null;
    return new RegExp('@(' + ordenados.map(function (n) { return n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('|') + ')(?![\\p{L}\\p{N}])', 'gu');
  }
  // Ids das pessoas mencionadas com "@Nome" no texto. Nomes iguais: menciona todos eles.
  function mencoesDoTexto(texto, pessoas) {
    var re = regexNomes(pessoas.map(function (p) { return p.nome; })), achados = {};
    if (re) texto.replace(re, function (_, nome) { achados[nome] = true; });
    return pessoas.filter(function (p) { return achados[p.nome]; }).map(function (p) { return p.id; }).slice(0, 20);
  }
  // Texto da mensagem em HTML: tudo escapado; so http(s) vira link; @Nome de quem foi mencionado fica em destaque.
  function textoHtml(texto, nomes) {
    var re = regexNomes(nomes || []);
    function comum(t) {
      if (!re) return esc(t);
      var saida = '', fim = 0;
      t.replace(re, function (achado, _nome, pos) { saida += esc(t.slice(fim, pos)) + '<b class="conv-mencao">' + esc(achado) + '</b>'; fim = pos + achado.length; });
      return saida + esc(t.slice(fim));
    }
    var html = '', ultimo = 0;
    String(texto).replace(/https?:\/\/[^\s<>"']+/gi, function (achado, pos) {
      var url = achado.replace(/[.,;:!?)\]]+$/, '');
      html += comum(texto.slice(ultimo, pos)) + '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(url) + '</a>';
      ultimo = pos + url.length;
    });
    return html + comum(texto.slice(ultimo));
  }
  // TEXTO:fim

  var FUSO = 'America/Belem';
  function formatar(iso, opcoes) { return new Intl.DateTimeFormat('pt-BR', Object.assign({ timeZone: FUSO }, opcoes)).format(new Date(iso)); }
  function hora(iso) { return formatar(iso, { hour: '2-digit', minute: '2-digit' }); }
  function dia(iso) { return formatar(iso, { day: '2-digit', month: '2-digit', year: 'numeric' }); }
  function rotuloDia(iso) {
    var d = dia(iso), agora = Date.now();
    if (d === dia(agora)) return 'Hoje';
    if (d === dia(agora - 86400000)) return 'Ontem';
    return formatar(iso, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  }
  function iniciais(nome) { return String(nome || '').trim().split(/\s+/).slice(0, 2).map(function (p) { return p.charAt(0); }).join('').toUpperCase() || '?'; }
  function novoPedido() {
    var b = new Uint8Array(16);
    crypto.getRandomValues(b);
    return Array.prototype.map.call(b, function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
  }

  var SVG = {
    voltar: '<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="m274-450 248 248-42 42-320-320 320-320 42 42-248 248h526v60H274Z"></path></svg>',
    enviar: '<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M120-160v-640l760 320-760 320Zm60-93 544-227-544-230v168l242 62-242 60v167Zm0 0v-457 457Z"></path></svg>',
    mais: '<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M479.86-160Q460-160 446-174.14t-14-34Q432-228 446.14-242t34-14Q500-256 514-241.86t14 34Q528-188 513.86-174t-34 14Zm0-272Q460-432 446-446.14t-14-34Q432-500 446.14-514t34-14Q500-528 514-513.86t14 34Q528-460 513.86-446t-34 14Zm0-272Q460-704 446-718.14t-14-34Q432-772 446.14-786t34-14Q500-800 514-785.86t14 34Q528-732 513.86-718t-34 14Z"></path></svg>',
    geral: '<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M38-160v-94q0-35 18-63.5t50-42.5q73-32 131.5-46T358-420q62 0 120 14t131 46q32 14 50.5 42.5T678-254v94H38Zm700 0v-94q0-63-32-103.5T622-423q69 8 130 23.5t99 35.5q33 19 52 47t19 63v94H738ZM250-523q-42-42-42-108t42-108q42-42 108-42t108 42q42 42 42 108t-42 108q-42 42-108 42t-108-42Zm426 0q-42 42-108 42-11 0-24.5-1.5T519-488q24-25 36.5-61.5T568-631q0-45-12.5-79.5T519-774q11-3 24.5-5t24.5-2q66 0 108 42t42 108q0 66-42 108ZM98-220h520v-34q0-16-9.5-31T585-306q-72-32-121-43t-106-11q-57 0-106.5 11T130-306q-14 6-23 21t-9 31v34Zm324.5-346.5Q448-592 448-631t-25.5-64.5Q397-721 358-721t-64.5 25.5Q268-670 268-631t25.5 64.5Q319-541 358-541t64.5-25.5ZM358-220Zm0-411Z"></path></svg>',
    processo: '<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M140-160q-24 0-42-18.5T80-220v-520q0-23 18-41.5t42-18.5h281l60 60h339q23 0 41.5 18.5T880-680v460q0 23-18.5 41.5T820-160H140Zm0-60h680v-460H456l-60-60H140v520Zm0 0v-520 520Z"></path></svg>',
    cadeado: '<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M220-80q-24.75 0-42.37-17.63Q160-115.25 160-140v-434q0-24.75 17.63-42.38Q195.25-634 220-634h70v-96q0-78.85 55.61-134.42Q401.21-920 480.11-920q78.89 0 134.39 55.58Q670-808.85 670-730v96h70q24.75 0 42.38 17.62Q800-598.75 800-574v434q0 24.75-17.62 42.37Q764.75-80 740-80H220Zm0-60h520v-434H220v434Zm314.5-162.03Q557-324.06 557-355q0-30-22.67-54.5t-54.5-24.5q-31.83 0-54.33 24.5t-22.5 55q0 30.5 22.67 52.5t54.5 22q31.83 0 54.33-22.03ZM350-634h260v-96q0-54.17-37.88-92.08-37.88-37.92-92-37.92T388-822.08q-38 37.91-38 92.08v96ZM220-140v-434 434Z"></path></svg>'
  };

  var CHAVE = 'painel_chat';                    // sessionStorage: passe, numero e contadores. Nunca texto nem nomes.
  var est = null, ligado = false, canal = null;

  function novoEstado(opcoes) {
    return { op: opcoes, disponivel: null, passe: '', validoAte: 0, marcador: null, contadores: {}, ultimoUso: Date.now(), ultimaNovidade: 0,
      conferidoEm: 0, falhas: 0, timer: null, emCurso: false, dados: null, pagina: null, conversa: null, rascunhos: {}, pendentes: {} };
  }
  function pedir(corpo) { return est.op.post(corpo); }

  // ---------------------------------------------------------------- contador e disponibilidade

  function totalNaoLidas() { return Object.keys(est.contadores).reduce(function (t, k) { return t + est.contadores[k]; }, 0); }
  function guardar() {
    try {
      sessionStorage.setItem(CHAVE, JSON.stringify({ quem: est.op.quem, disponivel: est.disponivel, passe: est.passe, validoAte: est.validoAte,
        marcador: est.marcador, contadores: est.contadores, em: Date.now() }));
    } catch (e) { /* sem armazenamento: so consulta de novo na proxima pagina */ }
  }
  function recuperar() {
    try {
      var g = JSON.parse(sessionStorage.getItem(CHAVE) || 'null');
      if (!g || g.quem !== est.op.quem) return;
      if (g.disponivel === false && Date.now() - g.em > 30 * 60000) return;      // o escritorio pode ter ganhado o segundo usuario
      ['disponivel', 'passe', 'validoAte', 'marcador', 'contadores'].forEach(function (c) { est[c] = g[c]; });
    } catch (e) { /* guardado estragado: comeca do zero */ }
  }
  // Tudo que so existe com o chat (menu, icone, aba da ficha) leva data-conversas e nasce escondido.
  function pintar() {
    if (!est) return;
    document.querySelectorAll('[data-conversas]').forEach(function (el) { el.classList.toggle('hidden', est.disponivel !== true); });
    var n = totalNaoLidas(), selo = document.getElementById('hdr-conversas-badge'), botao = document.getElementById('hdr-btn-conversas');
    if (!selo || !botao) return;
    selo.classList.toggle('hidden', !n);
    selo.textContent = n > 99 ? '99+' : n;
    botao.setAttribute('aria-label', n ? 'Conversas: ' + n + (n === 1 ? ' mensagem não lida' : ' mensagens não lidas') : 'Conversas');
  }
  function definirContadores(c, avisarAbas) {
    est.contadores = Object.assign({}, c);
    // resposta que saiu antes de eu marcar como lida: o que esta aberto na tela ja foi lido
    if (conversaVisivel() && est.conversa.tudoLido()) delete est.contadores[est.conversa.id];
    guardar();
    pintar();
    if (est.pagina) est.pagina.pintarLista();
    if (avisarAbas && canal) canal.postMessage({ quem: est.op.quem, contadores: est.contadores });
    if (est.conversa) est.conversa.marcarLida();
  }

  // ---------------------------------------------------------------- consulta repetida

  function conversaVisivel() { return !!(est.conversa && est.conversa.visivel()); }
  function esperar() {
    return intervalo({ agora: Date.now(), ultimoUso: est.ultimoUso, ultimaNovidade: est.ultimaNovidade, aberta: conversaVisivel(), oculta: document.hidden, falhas: est.falhas });
  }
  function agendar() {
    clearTimeout(est.timer);
    est.timer = null;
    var ms = est.disponivel === false ? 0 : esperar();
    if (ms) est.timer = setTimeout(verificar, Math.max(0, est.conferidoEm + ms - Date.now()));
  }
  function verificar() {
    var e = est;
    if (e.emCurso) return;
    e.timer = null;
    if (!esperar()) return;                      // parou por falta de uso; volta em registrarUso
    e.emCurso = true;
    e.conferidoEm = Date.now();
    (e.passe && e.validoAte - Date.now() > 5000 ? consultarMarcador() : entrar()).then(function () { e.falhas = 0; }, function () { e.falhas++; }).then(function () {
      e.emCurso = false;
      if (e === est) agendar();
    });
  }
  // Sem renovar sessao no 401: aqui ele quer dizer "passe vencido", e entrar() resolve.
  function consultarMarcador() {
    var e = est;
    return fetch('/api/painel?acao=chat', { method: 'POST', cache: 'no-store',
      headers: { 'Authorization': 'Bearer ' + (sessionStorage.getItem('painel_token') || ''), 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'marcador', passe: e.passe }) }).then(function (r) {
      if (e !== est) return;
      if (r.status === 401) { e.passe = ''; return entrar(); }
      if (!r.ok) throw new Error('falha');
      return r.json().then(function (d) { if (e === est && d.marcador !== e.marcador) return buscarNovidades(d.marcador); });
    });
  }
  function entrar() {
    var e = est, corpo = { op: 'entrar' };
    // com mensagens nao lidas, pede os contadores de novo: elas podem ter sido lidas em outro aparelho
    if (e.marcador !== null && !totalNaoLidas()) corpo.marcador = e.marcador;
    return pedir(corpo).then(function (r) {
      if (e !== est) return;
      e.disponivel = r.disponivel === true;
      if (!e.disponivel) { e.passe = ''; e.contadores = {}; guardar(); pintar(); if (e.pagina) e.pagina.indisponivel(); return; }
      var mudou = e.marcador !== null && r.marcador !== e.marcador;
      e.passe = r.passe;
      e.validoAte = Date.now() + r.validade * 1000;
      if (r.contadores) definirContadores(r.contadores);
      if (mudou && (e.pagina || conversaVisivel())) return buscarNovidades(r.marcador, true);
      e.marcador = r.marcador;
      guardar();
      pintar();
    });
  }
  // O numero so e guardado depois que as novidades chegaram: se algo falhar, a proxima consulta tenta de novo.
  function buscarNovidades(numero, contadoresProntos) {
    var e = est, tarefas = [];
    if (e.pagina) tarefas.push(e.pagina.carregarLista());
    else if (!contadoresProntos) tarefas.push(pedir({ op: 'entrar' }).then(function (r) { if (e === est && r.contadores) definirContadores(r.contadores); }));
    if (conversaVisivel()) tarefas.push(e.conversa.buscarNovas());
    return Promise.all(tarefas).then(function () { if (e === est) { e.marcador = numero; guardar(); } });
  }
  // Depois de enviar, editar ou apagar: se so eu mudei algo, nao ha o que buscar.
  function mudeiAlgo(r) {
    est.ultimaNovidade = Date.now();
    if (est.marcador !== null && r.marcador === est.marcador + 1) { est.marcador = r.marcador; guardar(); }
    agendar();
  }
  function registrarUso() {
    if (!est) return;
    est.ultimoUso = Date.now();
    if (!est.timer && !est.emCurso && est.disponivel !== false) agendar();
  }
  function ligarOuvintes() {
    if (ligado) return;
    ligado = true;
    ['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart', 'scroll'].forEach(function (t) { document.addEventListener(t, registrarUso, { passive: true, capture: true }); });
    document.addEventListener('visibilitychange', function () {
      if (!est) return;
      if (document.hidden) { clearTimeout(est.timer); est.timer = null; return; }
      registrarUso();
      if (est.conversa) est.conversa.marcarLida();
    });
    document.addEventListener('click', function (ev) { if (est && est.conversa && !ev.target.closest('.conv-acoes')) est.conversa.fecharMenu(); });
    // toque na notificacao com a pagina Conversas ja aberta: troca so a conversa; o que estava sendo escrito fica guardado
    if (navigator.serviceWorker && navigator.serviceWorker.addEventListener) navigator.serviceWorker.addEventListener('message', function (ev) {
      if (est && est.pagina && ev.data && /^#conversa-\d+$/.test(ev.data.conversa)) location.hash = ev.data.conversa;
    });
    window.addEventListener('hashchange', function () { if (est && est.pagina) est.pagina.seguirEndereco(); });
    if (window.visualViewport) ['resize', 'scroll'].forEach(function (t) { window.visualViewport.addEventListener(t, ajustarTeclado); });
    if (window.BroadcastChannel) {
      canal = new BroadcastChannel('vero-conversas');
      canal.onmessage = function (ev) { if (est && ev.data && ev.data.quem === est.op.quem) definirContadores(ev.data.contadores); };
    }
  }
  // No celular a conversa ocupa a tela toda: acompanha a area que sobra quando o teclado abre.
  function ajustarTeclado() {
    var el = document.querySelector('.conversas-pagina .conversas-lado'), vv = window.visualViewport;
    if (!el || !vv) return;
    el.style.setProperty('--conv-altura', vv.height + 'px');
    el.style.setProperty('--conv-topo', vv.offsetTop + 'px');
    if (est && est.conversa) est.conversa.manterNoFim();
  }

  // ---------------------------------------------------------------- notificacoes no aparelho

  // Pedido a parte, depois de a mensagem estar salva: se falhar, a mensagem ja foi e so a notificacao nao sai.
  function avisarEquipe(mensagemId) {
    fetch('/api/painel?acao=chat', { method: 'POST', cache: 'no-store', keepalive: true,
      headers: { 'Authorization': 'Bearer ' + (sessionStorage.getItem('painel_token') || ''), 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'avisar', mensagem_id: mensagemId }) }).catch(function () {});
  }
  // Conversa lida (ou saida do painel, sem id): tira da tela do aparelho as notificacoes dela.
  function limparNotificacoes(id) {
    if (!navigator.serviceWorker || !navigator.serviceWorker.getRegistration) return;
    navigator.serviceWorker.getRegistration('/painel').then(function (r) { return r && r.getNotifications ? r.getNotifications() : []; })
      .then(function (lista) { lista.forEach(function (n) { if (id ? n.tag === 'conversa-' + id : /^conversa-/.test(n.tag)) n.close(); }); }).catch(function () {});
  }

  // ---------------------------------------------------------------- pessoas e permissoes (junto com a lista)

  function carregarDados() {
    var e = est;
    return pedir({ op: 'conversas' }).then(function (d) { if (e !== est) return d; e.dados = d; definirContadores(d.contadores, true); return d; });
  }
  function pessoas() { return (est.dados && est.dados.pessoas) || []; }

  // ---------------------------------------------------------------- uma conversa aberta (na pagina ou na ficha)

  // o: { id, aoVoltar (so na pagina), aoMudar (atualiza a lista) }
  function criarConversa(raiz, o) {
    var minhaVez = est, id = o.id, info = null, msgs = [], versao = 0, temAnteriores = false, editando = null, menuAberto = null;
    var buscando = null, buscarDeNovo = false, marcadaAte = 0, morta = false, opcoesMencao = [], escolhida = 0, fila = Promise.resolve();
    var pendentes = est.pendentes[id] = est.pendentes[id] || [];
    raiz.innerHTML =
      '<div class="conv">' +
        '<header class="conv-topo">' +
          (o.aoVoltar ? '<button type="button" class="conv-voltar" aria-label="Voltar para as conversas">' + SVG.voltar + '</button>' : '') +
          '<div class="conv-titulo-caixa"><h2 class="conv-titulo" tabindex="-1">&nbsp;</h2><p class="conv-sub"></p></div>' +
        '</header>' +
        '<p class="conv-sigilo hidden">' + SVG.cadeado + '<span></span></p>' +
        '<div class="conv-rolagem" tabindex="0" role="log" aria-label="Mensagens"><div class="conv-lista"><p class="conv-vazio">Carregando…</p></div></div>' +
        '<button type="button" class="conv-novas hidden">Novas mensagens ↓</button>' +
        '<div class="conv-rodape">' +
          '<p class="conv-erro hidden" role="alert"></p>' +
          '<p class="conv-encerrada hidden"></p>' +
          '<form class="conv-form">' +
            '<div class="conv-editando hidden"><span>Editando a mensagem</span><button type="button" class="conv-cancelar">Cancelar</button></div>' +
            '<ul class="conv-sugestoes hidden" role="listbox" aria-label="Mencionar"></ul>' +
            '<div class="conv-linha"><textarea rows="1" maxlength="4000" aria-label="Mensagem" placeholder="Escreva uma mensagem"></textarea>' +
            '<button type="submit" class="conv-enviar" aria-label="Enviar">' + SVG.enviar + '</button></div>' +
            '<p class="conv-contagem hidden"></p>' +
          '</form>' +
        '</div>' +
      '</div>';
    function el(c) { return raiz.querySelector('.' + c); }
    var rolagem = el('conv-rolagem'), lista = el('conv-lista'), campo = raiz.querySelector('textarea'), form = el('conv-form');
    campo.value = est.rascunhos[id] || '';

    function vivo() { return !morta && est === minhaVez; }
    function visivel() { return !morta && raiz.isConnected && raiz.offsetParent !== null || !morta && raiz.isConnected && getComputedStyle(raiz).position === 'fixed'; }
    function noFim() { return rolagem.scrollHeight - rolagem.scrollTop - rolagem.clientHeight < 80; }
    function irAoFim() { rolagem.scrollTop = rolagem.scrollHeight; el('conv-novas').classList.add('hidden'); }
    function erro(texto) { var p = el('conv-erro'); p.textContent = texto || ''; p.classList.toggle('hidden', !texto); }
    function podemLer() { return pessoas().filter(function (p) { return p.id !== est.dados.eu && (!info || info.tipo === 'geral' || (info.tipo === 'processo' ? p.processos : p.id === info.membro_id)); }); }

    function pintarTopo() {
      el('conv-titulo').textContent = info.titulo;
      var sub = el('conv-sub');
      if (info.tipo === 'processo') {
        sub.innerHTML = (info.cliente && info.cliente !== info.titulo ? esc(info.cliente) + ' · ' : '') + 'Quem tem acesso a Processos lê esta conversa' +
          (o.aoVoltar ? ' · <a href="painel-processos.html?processo=' + encodeURIComponent(info.processo_id) + '#sec-processos">Abrir ficha</a>' : '');
      } else sub.textContent = info.tipo === 'geral' ? 'Todo o escritório lê esta conversa' : 'Conversa direta';
      el('conv-sigilo').classList.toggle('hidden', info.tipo !== 'direta');
      el('conv-sigilo').querySelector('span').textContent = 'No Vero, só você e ' + info.titulo + ' leem esta conversa. O administrador não tem acesso a ela pelo sistema.';
      el('conv-encerrada').textContent = info.encerrada ? info.titulo + ' não faz mais parte do escritório. A conversa ficou só para leitura.' : '';
      el('conv-encerrada').classList.toggle('hidden', !info.encerrada);
      form.classList.toggle('hidden', !!info.encerrada);
    }

    function acoesDe(m) {
      var a = [];
      if (m.apagada) return a;
      if (m.minha && m.alteravel_ate && Date.now() < Date.parse(m.alteravel_ate)) {
        if (!info.encerrada) a.push(['editar', 'Editar']);
        a.push(['apagar', 'Apagar']);
      }
      if (est.dados && est.dados.pode_criar_tarefa && !m.tarefa_id) a.push(['tarefa', 'Criar tarefa']);
      return a;
    }
    function htmlMensagem(m, comNome) {
      var acoes = acoesDe(m), nomes = pessoas().filter(function (p) { return (m.mencoes || []).indexOf(p.id) !== -1; }).map(function (p) { return p.nome; });
      var tarefa = !m.tarefa_id ? '' : est.dados && est.dados.pode_criar_tarefa ? '<a class="conv-tarefa" href="painel-tarefas.html#sec-tarefas">Tarefa criada</a>' : '<span class="conv-tarefa">Tarefa criada</span>';
      return '<div class="conv-msg' + (m.minha ? ' minha' : '') + (m.apagada ? ' apagada' : '') + '" data-id="' + m.id + '">' +
        '<div class="conv-balao">' + (comNome ? '<div class="conv-autor">' + esc(m.autor) + '</div>' : '') +
        '<div class="conv-texto">' + (m.apagada ? 'Mensagem apagada' : textoHtml(m.texto, nomes)) + '</div>' +
        '<div class="conv-meta">' + tarefa + (m.editada && !m.apagada ? '<span>editada</span>' : '') + '<time datetime="' + esc(m.criada_em) + '">' + hora(m.criada_em) + '</time></div></div>' +
        (acoes.length ? '<div class="conv-acoes"><button type="button" class="conv-mais" aria-haspopup="true" aria-expanded="' + (menuAberto === m.id) + '" aria-label="Opções da mensagem">' + SVG.mais + '</button>' +
          (menuAberto === m.id ? '<div class="conv-menu">' + acoes.map(function (a) { return '<button type="button" data-acao="' + a[0] + '">' + a[1] + '</button>'; }).join('') + '</div>' : '') + '</div>' : '') +
      '</div>';
    }
    function pintarMensagens() {
      if (!info) return;
      var html = temAnteriores ? '<button type="button" class="conv-anteriores">Carregar mensagens anteriores</button>' : '', diaAtual = '', autor = null;
      msgs.forEach(function (m) {
        var d = dia(m.criada_em);
        if (d !== diaAtual) { html += '<div class="conv-dia"><span>' + esc(rotuloDia(m.criada_em)) + '</span></div>'; diaAtual = d; autor = null; }
        html += htmlMensagem(m, !m.minha && info.tipo !== 'direta' && m.autor_id !== autor);
        autor = m.autor_id;
      });
      pendentes.forEach(function (p) {
        html += '<div class="conv-msg minha pendente" data-pedido="' + p.pedido + '"><div class="conv-balao"><div class="conv-texto">' + textoHtml(p.texto, []) + '</div>' +
          '<div class="conv-meta">' + (p.falhou ? '<span class="conv-falhou">' + esc(p.falhou) + '</span><button type="button" data-acao="reenviar">Tentar de novo</button><button type="button" data-acao="descartar">Descartar</button>' : '<span>Enviando…</span>') + '</div></div></div>';
      });
      if (!msgs.length && !pendentes.length) html += '<p class="conv-vazio">Nenhuma mensagem por aqui ainda.</p>';
      lista.innerHTML = html;
      posicionarMenu();
    }
    // o menu abre para o lado e para cima quando nao cabe na area das mensagens
    function posicionarMenu() {
      var menu = lista.querySelector('.conv-menu');
      if (!menu) return;
      var area = rolagem.getBoundingClientRect(), botao = menu.parentNode.getBoundingClientRect();
      if (botao.right - menu.offsetWidth < area.left) { menu.style.left = '0'; menu.style.right = 'auto'; }
      if (botao.left + menu.offsetWidth > area.right) { menu.style.left = 'auto'; menu.style.right = '0'; }
      if (botao.bottom + menu.offsetHeight > area.bottom && botao.top - menu.offsetHeight > area.top) { menu.style.top = 'auto'; menu.style.bottom = '100%'; }
    }
    function repintar(seguirFim) { var fim = seguirFim || noFim(); pintarMensagens(); if (fim) irAoFim(); return fim; }

    function juntar(novas) {
      var porId = {};
      msgs.forEach(function (m) { porId[m.id] = m; });
      novas.forEach(function (m) { if (porId[m.id] ? m.versao >= porId[m.id].versao : !(temAnteriores && msgs.length && m.id < msgs[0].id)) porId[m.id] = m; });
      msgs = Object.keys(porId).map(function (k) { return porId[k]; }).sort(function (a, b) { return a.id - b.id; });
    }
    function semAcesso(e) {
      if (e.status !== 404 && e.status !== 403) return false;
      msgs = []; info = null; pendentes.length = 0; delete est.rascunhos[id];
      lista.innerHTML = '<p class="conv-vazio">Esta conversa não existe ou você não tem mais acesso a ela.</p>';
      el('conv-titulo').textContent = 'Conversa';
      el('conv-sub').textContent = '';
      el('conv-sigilo').classList.add('hidden');
      form.classList.add('hidden');
      return true;
    }
    function carregar() {
      return pedir({ op: 'mensagens', conversa_id: id }).then(function (r) {
        if (!vivo()) return;
        info = r; msgs = r.mensagens; versao = r.versao; temAnteriores = r.tem_anteriores;
        pintarTopo();
        repintar(true);
        marcarLida();
      }).catch(function (e) {
        if (!vivo() || semAcesso(e)) return;
        lista.innerHTML = '<p class="conv-vazio">Não foi possível carregar a conversa. <button type="button" class="conv-recarregar">Tentar de novo</button></p>';
      });
    }
    // Tudo que foi enviado, editado ou apagado depois da ultima versao vista.
    function buscarNovas() {
      if (!info) return carregar();
      if (buscando) { buscarDeNovo = true; return buscando; }
      function pagina() {
        return pedir({ op: 'mensagens', conversa_id: id, desde_versao: versao }).then(function (r) {
          if (!vivo() || !info) return;
          var ultima = msgs.length ? msgs[msgs.length - 1].id : 0;
          var alheias = r.mensagens.some(function (m) { return m.id > ultima && !m.minha; });
          juntar(r.mensagens);
          versao = r.versao;
          if (r.encerrada !== info.encerrada) { info.encerrada = r.encerrada; pintarTopo(); }
          if (alheias) est.ultimaNovidade = Date.now();
          if (r.mensagens.length && !repintar() && alheias) el('conv-novas').classList.remove('hidden');
          if (r.mais || buscarDeNovo) { buscarDeNovo = false; return pagina(); }
          marcarLida();
        });
      }
      buscando = pagina().then(function () { buscando = null; }, function (e) { buscando = null; if (!vivo() || semAcesso(e)) return; throw e; });
      return buscando;
    }
    function carregarAnteriores(botao) {
      botao.disabled = true;
      pedir({ op: 'mensagens', conversa_id: id, antes_de: msgs[0].id }).then(function (r) {
        if (!vivo()) return;
        var alturaAntes = rolagem.scrollHeight - rolagem.scrollTop;
        temAnteriores = false;                    // libera juntar() a receber ids menores
        juntar(r.mensagens);
        temAnteriores = r.tem_anteriores;
        pintarMensagens();
        rolagem.scrollTop = rolagem.scrollHeight - alturaAntes;
      }).catch(function (e) { if (vivo() && !semAcesso(e)) botao.disabled = false; });
    }
    function marcarLida() {
      if (!info || !msgs.length || document.hidden || !visivel()) return;
      var ultima = msgs[msgs.length - 1].id;
      limparNotificacoes(id);
      if (ultima <= marcadaAte || !(est.contadores[id] || info.tipo === 'processo')) return;
      marcadaAte = ultima;
      pedir({ op: 'lida', conversa_id: id, ate: ultima }).then(function (r) { if (vivo()) definirContadores(r.contadores, true); }).catch(function () { marcadaAte = 0; });
    }

    // ---- escrever
    function ajustarCampo() {
      campo.style.height = 'auto';
      campo.style.height = Math.min(campo.scrollHeight + 2, 150) + 'px';
      var c = el('conv-contagem'), sobra = 4000 - campo.value.length;
      c.classList.toggle('hidden', sobra > 300);
      c.textContent = sobra + (sobra === 1 ? ' caractere restante' : ' caracteres restantes');
    }
    function limparEdicao() { editando = null; el('conv-editando').classList.add('hidden'); campo.value = est.rascunhos[id] || ''; ajustarCampo(); }
    function mensagemDeErro(e, padrao) { return e.status >= 400 && e.status < 500 && / /.test(e.message) ? e.message : e.message === 'conversa_encerrada' ? 'Esta conversa ficou só para leitura.' : padrao; }
    // a pessoa saiu e voltou a esta conversa enquanto a mensagem ainda ia
    function reaberta() { return est === minhaVez && est.conversa && est.conversa !== api && est.conversa.id === id; }
    function despachar(p) {
      p.falhou = '';
      repintar(true);
      // um de cada vez, na ordem em que foram escritas; o mesmo pedido_id impede duplicar no reenvio
      fila = fila.then(function () {
        return pedir({ op: 'enviar', conversa_id: id, texto: p.texto, mencoes: p.mencoes, pedido_id: p.pedido });
      }).then(function (r) {
        pendentes.splice(pendentes.indexOf(p), 1);
        if (est !== minhaVez) return;
        avisarEquipe(r.mensagem.id);
        juntar([r.mensagem]);
        mudeiAlgo(r);
        if (!morta) repintar(true); else if (reaberta()) est.conversa.buscarNovas().catch(function () {});
        if (o.aoMudar) o.aoMudar(id, r.mensagem);
      }).catch(function (e) {
        p.falhou = mensagemDeErro(e, 'Não enviada.');
        if (vivo()) repintar(); else if (reaberta()) est.conversa.repintar();
      });
    }
    function enviar() {
      var texto = campo.value.trim();
      if (!texto || !info) return;
      fecharSugestoes();
      erro('');
      var mencoes = mencoesDoTexto(texto, podemLer());
      if (editando) {
        var alvo = editando, botao = el('conv-enviar');
        botao.disabled = true;
        pedir({ op: 'editar', mensagem_id: alvo, texto: texto, mencoes: mencoes }).then(function (r) {
          if (!vivo()) return;
          juntar([r.mensagem]); limparEdicao(); repintar(); mudeiAlgo(r);
          if (o.aoMudar) o.aoMudar(id, r.mensagem);
        }).catch(function (e) { if (vivo()) erro(mensagemDeErro(e, 'Não foi possível salvar a edição. Tente de novo.')); }).then(function () { botao.disabled = false; });
        return;
      }
      var p = { pedido: novoPedido(), texto: texto, mencoes: mencoes, falhou: '' };
      pendentes.push(p);
      campo.value = '';
      delete est.rascunhos[id];
      ajustarCampo();
      despachar(p);
    }

    // ---- mencao com @
    function trechoMencao() {
      var ate = campo.value.slice(0, campo.selectionStart), m = /(^|[\s(])@([^\s@][^@\n]{0,40}|)$/.exec(ate);
      return m ? { inicio: ate.length - m[2].length - 1, busca: semAcento(m[2]) } : null;
    }
    function fecharSugestoes() { opcoesMencao = []; el('conv-sugestoes').classList.add('hidden'); }
    function pintarSugestoes() {
      var t = trechoMencao();
      opcoesMencao = t && info && est.dados ? podemLer().filter(function (p) { return semAcento(p.nome).indexOf(t.busca) === 0 || semAcento(p.nome).indexOf(' ' + t.busca) !== -1; }).slice(0, 6) : [];
      if (!opcoesMencao.length) return fecharSugestoes();
      escolhida = Math.min(escolhida, opcoesMencao.length - 1);
      el('conv-sugestoes').innerHTML = opcoesMencao.map(function (p, i) { return '<li role="option" aria-selected="' + (i === escolhida) + '" data-mencao="' + i + '">' + esc(p.nome) + '</li>'; }).join('');
      el('conv-sugestoes').classList.remove('hidden');
    }
    function mencionar(i) {
      var t = trechoMencao(), p = opcoesMencao[i];
      if (!t || !p) return;
      var antes = campo.value.slice(0, t.inicio) + '@' + p.nome + ' ';
      campo.value = antes + campo.value.slice(campo.selectionStart);
      campo.setSelectionRange(antes.length, antes.length);
      fecharSugestoes();
      aoDigitar();
      campo.focus();
    }
    function aoDigitar() { if (!editando) est.rascunhos[id] = campo.value; ajustarCampo(); pintarSugestoes(); }

    campo.addEventListener('input', function () { escolhida = 0; aoDigitar(); });
    campo.addEventListener('blur', function () { setTimeout(function () { if (!morta) fecharSugestoes(); }, 200); });
    campo.addEventListener('keydown', function (ev) {
      if (ev.isComposing) return;
      if (opcoesMencao.length) {
        if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); escolhida = (escolhida + (ev.key === 'ArrowDown' ? 1 : opcoesMencao.length - 1)) % opcoesMencao.length; pintarSugestoes(); return; }
        if (ev.key === 'Enter' || ev.key === 'Tab') { ev.preventDefault(); mencionar(escolhida); return; }
        if (ev.key === 'Escape') { ev.stopPropagation(); fecharSugestoes(); return; }
      }
      if (ev.key === 'Escape' && editando) { limparEdicao(); return; }
      // com teclado de verdade, Enter envia e Shift+Enter pula linha; no toque, Enter pula linha e o botao envia
      if (ev.key === 'Enter' && !ev.shiftKey && window.matchMedia('(pointer: fine)').matches) { ev.preventDefault(); enviar(); }
    });
    form.addEventListener('submit', function (ev) { ev.preventDefault(); enviar(); });
    el('conv-enviar').addEventListener('mousedown', function (ev) { ev.preventDefault(); });      // nao fecha o teclado do celular
    el('conv-sugestoes').addEventListener('mousedown', function (ev) { ev.preventDefault(); var li = ev.target.closest('[data-mencao]'); if (li) mencionar(+li.getAttribute('data-mencao')); });
    el('conv-cancelar').addEventListener('click', limparEdicao);
    el('conv-novas').addEventListener('click', irAoFim);
    rolagem.addEventListener('scroll', function () { if (noFim()) el('conv-novas').classList.add('hidden'); }, { passive: true });
    if (o.aoVoltar) el('conv-voltar').addEventListener('click', o.aoVoltar);

    lista.addEventListener('click', function (ev) {
      var b = ev.target.closest('button');
      if (!b) return;
      if (b.classList.contains('conv-anteriores')) return carregarAnteriores(b);
      if (b.classList.contains('conv-recarregar')) return carregar();
      var linha = b.closest('.conv-msg'), acao = b.getAttribute('data-acao');
      var p = pendentes.filter(function (x) { return x.pedido === linha.getAttribute('data-pedido'); })[0];
      if (p) { if (acao === 'reenviar') despachar(p); else { pendentes.splice(pendentes.indexOf(p), 1); repintar(); } return; }
      var m = msgs.filter(function (x) { return x.id === +linha.getAttribute('data-id'); })[0];
      if (!m) return;
      if (b.classList.contains('conv-mais')) {
        menuAberto = menuAberto === m.id ? null : m.id;
        repintar();
        var menu = lista.querySelector('.conv-menu');
        if (menu) { menu.scrollIntoView({ block: 'nearest' }); menu.querySelector('button').focus(); }
        return;
      }
      menuAberto = null;
      repintar();
      if (acao === 'editar') {
        editando = m.id;
        el('conv-editando').classList.remove('hidden');
        campo.value = m.texto;
        ajustarCampo();
        campo.focus();
      } else if (acao === 'apagar') {
        est.op.confirmar('Apagar esta mensagem para todos?', { titulo: 'Apagar mensagem', textoOk: 'Apagar' }).then(function (sim) {
          if (!sim) return;
          return pedir({ op: 'apagar', mensagem_id: m.id }).then(function (r) {
            if (!vivo()) return;
            if (editando === m.id) limparEdicao();
            juntar([r.mensagem]); repintar(); mudeiAlgo(r);
            if (o.aoMudar) o.aoMudar(id, r.mensagem);
          });
        }).catch(function (e) { if (vivo()) erro(mensagemDeErro(e, 'Não foi possível apagar agora. Tente de novo.')); });
      } else if (acao === 'tarefa') {
        abrirTarefa(m, info, function (r) { if (vivo()) { juntar([r.mensagem]); repintar(); mudeiAlgo(r); } });
      }
    });
    lista.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && menuAberto !== null) { ev.stopPropagation(); api.fecharMenu(); } });

    var api = {
      id: id, visivel: visivel, buscarNovas: buscarNovas, marcarLida: marcarLida,
      tudoLido: function () { return marcadaAte > 0 && msgs.length > 0 && marcadaAte >= msgs[msgs.length - 1].id; },
      manterNoFim: function () { if (document.activeElement === campo) irAoFim(); },
      fecharMenu: function () { if (menuAberto !== null) { menuAberto = null; repintar(); } },
      repintar: function () { if (info) repintar(); },
      focarTitulo: function () { el('conv-titulo').focus({ preventScroll: true }); },
      destruir: function () { morta = true; raiz.innerHTML = ''; }
    };
    ajustarCampo();
    carregar();
    return api;
  }
  function abrirConversa(raiz, o) {
    if (est.conversa) est.conversa.destruir();
    est.ultimaNovidade = Date.now();
    est.conversa = criarConversa(raiz, o);
    ajustarTeclado();
    agendar();
    return est.conversa;
  }
  function fecharConversa() { if (est.conversa) est.conversa.destruir(); est.conversa = null; agendar(); }

  // ---------------------------------------------------------------- criar tarefa a partir da mensagem

  function abrirTarefa(m, info, aoCriar) {
    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      '<div class="modal-drill-caixa conv-tarefa-caixa" role="dialog" aria-modal="true" aria-labelledby="conv-tarefa-titulo-janela">' +
        '<div class="modal-drill-cabecalho"><span class="modal-drill-titulo" id="conv-tarefa-titulo-janela">Criar tarefa</span><button type="button" class="modal-drill-fechar" aria-label="Fechar">✕</button></div>' +
        '<form class="conv-tarefa-form">' +
          '<p class="aviso-tenant">' + (info.tipo === 'direta' ? 'Esta conversa é só entre vocês dois, mas a tarefa não: ela aparece ' : 'A tarefa aparece ') +
            'para quem tem acesso à Agenda e, com data, vai para o Google Agenda. Confira o título antes de criar.</p>' +
          '<p class="conv-erro hidden" role="alert"></p>' +
          '<label for="conv-tarefa-titulo">Título</label><textarea id="conv-tarefa-titulo" rows="3" maxlength="300" required></textarea>' +
          '<label for="conv-tarefa-responsavel">Responsável</label><select id="conv-tarefa-responsavel" data-escolha="auto"><option value="">Selecione</option></select>' +
          '<label for="conv-tarefa-prioridade">Prioridade</label><select id="conv-tarefa-prioridade" data-escolha="auto"><option value="baixa">Baixa</option><option value="media" selected>Média</option><option value="alta">Alta</option></select>' +
          '<label for="conv-tarefa-vencimento">Vencimento</label><input type="date" id="conv-tarefa-vencimento">' +
          '<div class="conv-tarefa-acoes"><button type="button" class="btn-conexao-secundario">Cancelar</button><button type="submit" class="btn-conexao">Criar tarefa</button></div>' +
        '</form>' +
      '</div>';
    document.body.appendChild(overlay);
    function campo(n) { return overlay.querySelector('#conv-tarefa-' + n); }
    function fechar() { document.removeEventListener('keydown', noEsc); overlay.remove(); }
    function noEsc(ev) { if (ev.key === 'Escape') fechar(); }
    document.addEventListener('keydown', noEsc);
    overlay.querySelector('.modal-drill-fechar').addEventListener('click', fechar);
    overlay.querySelector('.btn-conexao-secundario').addEventListener('click', fechar);
    campo('titulo').value = m.texto.replace(/\s+/g, ' ').slice(0, 300);
    campo('titulo').focus();
    est.op.usuarios().then(function (d) {
      campo('responsavel').innerHTML = '<option value="">Selecione</option>' + (d.usuarios || []).map(function (u) { return '<option value="' + esc(u.usuario) + '">' + esc(u.nome) + '</option>'; }).join('');
    }).catch(function () { /* da para criar sem responsavel */ });
    overlay.querySelector('form').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var botao = overlay.querySelector('.btn-conexao'), aviso = overlay.querySelector('.conv-erro');
      botao.disabled = true;
      pedir({ op: 'criar_tarefa', mensagem_id: m.id, titulo: campo('titulo').value.trim(), responsavel: campo('responsavel').value, prioridade: campo('prioridade').value, vencimento: campo('vencimento').value })
        .then(function (r) { fechar(); aoCriar(r); })
        .catch(function (e) {
          botao.disabled = false;
          aviso.textContent = e.status === 400 ? e.message : e.status === 403 ? 'Você não tem permissão para criar tarefas.' : 'Não foi possível criar a tarefa. Tente de novo.';
          aviso.classList.remove('hidden');
        });
    });
  }

  // ---------------------------------------------------------------- pagina Conversas

  function montarPagina(raiz) {
    fecharConversa();
    raiz.innerHTML =
      '<div class="conversas-pagina">' +
        '<div class="conversas-lista" aria-label="Lista de conversas"><h1 class="conversas-titulo">Conversas</h1><div class="conversas-itens"><p class="conv-vazio">Carregando…</p></div></div>' +
        '<div class="conversas-lado"><p class="conv-vazio conversas-escolha">Escolha uma conversa ao lado.</p></div>' +
      '</div>';
    var caixa = raiz.firstChild, itens = raiz.querySelector('.conversas-itens'), lado = raiz.querySelector('.conversas-lado'), veioDaLista = false, eu = est;
    function idDoEndereco() { var m = /^#conversa-(\d+)$/.exec(location.hash); return m ? +m[1] : null; }

    function item(c) {
      var n = est.contadores[c.id] || 0, u = c.ultima;
      var nome = c.tipo === 'processo' && c.cliente ? c.cliente : c.titulo;
      var trecho = !u ? 'Nenhuma mensagem ainda' : u.apagada ? 'Mensagem apagada' : (u.minha ? 'Você: ' : c.tipo === 'direta' ? '' : u.autor + ': ') + u.trecho;
      return '<li><a class="conversas-item' + (est.conversa && est.conversa.id === c.id ? ' ativo' : '') + (n ? ' tem-nova' : '') + '" href="#conversa-' + c.id + '"' + (est.conversa && est.conversa.id === c.id ? ' aria-current="true"' : '') + '>' +
        '<span class="conversas-avatar">' + (c.tipo === 'direta' ? esc(iniciais(nome)) : SVG[c.tipo]) + '</span>' +
        '<span class="conversas-corpo"><span class="conversas-nome">' + esc(nome) + '</span>' + (c.tipo === 'processo' && c.titulo !== nome ? '<span class="conversas-numero">' + esc(c.titulo) + '</span>' : '') +
        '<span class="conversas-trecho">' + esc(trecho) + '</span></span>' +
        '<span class="conversas-fim">' + (u ? '<time>' + (dia(u.criada_em) === dia(Date.now()) ? hora(u.criada_em) : dia(u.criada_em).slice(0, 5)) + '</time>' : '') +
        (n ? '<span class="conversas-selo" aria-label="' + n + (n === 1 ? ' não lida' : ' não lidas') + '">' + (n > 99 ? '99+' : n) + '</span>' : '') + '</span></a></li>';
    }
    var pagina = {
      pintarLista: function () {
        var d = est.dados;
        if (!d) return;
        var comConversa = {};
        d.conversas.forEach(function (c) { if (c.membro_id) comConversa[c.membro_id] = true; });
        var livres = d.pessoas.filter(function (p) { return p.id !== d.eu && !comConversa[p.id]; });
        itens.innerHTML = '<ul>' + d.conversas.map(item).join('') + '</ul>' +
          (livres.length ? '<h2 class="conversas-grupo">Começar conversa direta</h2><ul>' + livres.map(function (p) {
            return '<li><button type="button" class="conversas-item" data-pessoa="' + p.id + '"><span class="conversas-avatar">' + esc(iniciais(p.nome)) + '</span><span class="conversas-corpo"><span class="conversas-nome">' + esc(p.nome) + '</span></span></button></li>';
          }).join('') + '</ul>' : '');
      },
      carregarLista: function () {
        return carregarDados().then(function () { if (eu === est && est.conversa) est.conversa.repintar(); }).catch(function (e) {
          if (eu !== est) return;
          if (e.message === 'chat_indisponivel') return pagina.indisponivel();
          if (!est.dados) itens.innerHTML = '<p class="conv-vazio">Não foi possível carregar as conversas. <button type="button" class="conversas-recarregar">Tentar de novo</button></p>';
          throw e;
        });
      },
      indisponivel: function () {
        fecharConversa();
        caixa.classList.remove('tem-conversa');
        document.documentElement.classList.remove('conversa-tela-cheia');
        raiz.innerHTML = '<div class="empty-state"><div class="msg">As conversas aparecem quando o escritório tem mais de um usuário.</div></div>';
      },
      seguirEndereco: function () {
        var id = idDoEndereco();
        if (!caixa.isConnected) return;
        caixa.classList.toggle('tem-conversa', !!id);
        document.documentElement.classList.toggle('conversa-tela-cheia', !!id);
        if (!id) { fecharConversa(); lado.innerHTML = '<p class="conv-vazio conversas-escolha">Escolha uma conversa ao lado.</p>'; }
        else if (!est.conversa || est.conversa.id !== id) {
          abrirConversa(lado, { id: id, aoVoltar: function () { if (veioDaLista) history.back(); else location.hash = ''; veioDaLista = false; }, aoMudar: aoMudar }).focarTitulo();
        }
        pagina.pintarLista();
      }
    };
    // minha propria mensagem: atualiza a lista aqui mesmo, sem ir ao servidor
    function aoMudar(id, m) {
      var d = est.dados, c = d && d.conversas.filter(function (x) { return x.id === id; })[0];
      if (!c) { pagina.carregarLista().catch(function () {}); return; }
      if (c.ultima && m.id < c.ultima.id) return;
      c.ultima = { id: m.id, trecho: m.apagada ? null : m.texto.slice(0, 120), apagada: m.apagada, autor: m.autor, minha: true, criada_em: m.criada_em };
      d.conversas.sort(function (a, b) { return (b.tipo === 'geral') - (a.tipo === 'geral') || (b.ultima ? b.ultima.id : 0) - (a.ultima ? a.ultima.id : 0); });
      pagina.pintarLista();
    }
    itens.addEventListener('click', function (ev) {
      if (ev.target.closest('a')) { veioDaLista = !idDoEndereco(); return; }
      if (ev.target.closest('.conversas-recarregar')) { pagina.carregarLista().catch(function () {}); return; }
      var b = ev.target.closest('[data-pessoa]');
      if (!b) return;
      b.disabled = true;
      pedir({ op: 'abrir_direta', membro_id: +b.getAttribute('data-pessoa') }).then(function (r) { if (eu === est) { veioDaLista = !idDoEndereco(); location.hash = '#conversa-' + r.conversa_id; } })
        .catch(function () { est.op.avisar('Não foi possível abrir a conversa agora. Tente de novo.'); }).then(function () { b.disabled = false; });
    });
    est.pagina = pagina;
    est.dados = null;
    if (est.disponivel === false) return pagina.indisponivel();
    pagina.carregarLista().catch(function () {});
    pagina.seguirEndereco();
  }

  // ---------------------------------------------------------------- aba da ficha do processo

  function montarNoProcesso(raiz, processoId) {
    if (est.conversa && raiz.getAttribute('data-processo') === String(processoId) && est.conversa.visivel()) { est.conversa.buscarNovas().catch(function () {}); return; }
    var eu = est;
    raiz.setAttribute('data-processo', processoId);
    raiz.innerHTML = '<p class="conv-vazio">Carregando…</p>';
    pedir({ op: 'abrir_processo', processo_id: processoId }).then(function (r) {
      if (eu !== est || !raiz.isConnected) return;
      abrirConversa(raiz, { id: r.conversa_id });
      if (!est.dados) carregarDados().then(function () { if (eu === est && est.conversa) est.conversa.repintar(); }).catch(function () { /* sem a lista de pessoas: so nao sugere mencoes */ });
    }).catch(function () {
      if (eu !== est || !raiz.isConnected) return;
      raiz.innerHTML = '<p class="conv-vazio">Não foi possível abrir a conversa deste processo. <button type="button">Tentar de novo</button></p>';
      raiz.querySelector('button').addEventListener('click', function () { montarNoProcesso(raiz, processoId); });
    });
  }

  window.ConversasUI = {
    // Chamado a cada desenho do painel. opcoes: { quem, post(corpo), usuarios(), confirmar(), avisar() }
    iniciar: function (opcoes) {
      if (est && est.op.quem === opcoes.quem) { est.op = opcoes; est.pagina = null; }
      else { if (est) clearTimeout(est.timer); est = novoEstado(opcoes); recuperar(); }
      ligarOuvintes();
      pintar();
      registrarUso();
    },
    disponivel: function () { return !!est && est.disponivel === true; },
    pintar: pintar,
    montarPagina: montarPagina,
    montarNoProcesso: montarNoProcesso,
    // Saida do painel: nada da conversa fica na tela, na memoria nem no navegador.
    encerrar: function () {
      try { sessionStorage.removeItem(CHAVE); } catch (e) { /* nada guardado */ }
      if (!est) return;
      clearTimeout(est.timer);
      if (est.conversa) est.conversa.destruir();
      limparNotificacoes();
      document.querySelectorAll('#conversas-raiz, #procficha-conversa').forEach(function (el) { el.innerHTML = ''; });
      document.documentElement.classList.remove('conversa-tela-cheia');
      est.disponivel = false; est.contadores = {};
      pintar();
      est = null;
    }
  };
})();
