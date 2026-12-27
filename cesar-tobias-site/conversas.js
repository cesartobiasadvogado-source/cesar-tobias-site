/* Conversas da equipe (chat interno): pagina painel-conversas.html, icone com contador no topo e aba "Conversa" da ficha do
   processo. Fala so com /api/painel?acao=chat. Regras:
   - a consulta repetida ('marcador') leva so um passe de 10 minutos e devolve so um numero; as mensagens so sao buscadas
     quando ele muda. O ritmo esta em `intervalo`: aba escondida ou 10 minutos sem uso = nenhuma consulta;
   - arquivos vao e vem direto do armazenamento por links de poucos minutos; fotos abertas vivem so na memoria da pagina;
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
  // Quem ja leu a mensagem e se todos que precisavam leram. Quem entrou depois dela nao conta.
  function quemLeu(m, leituras) {
    var alvo = leituras.filter(function (l) { return !l.desde || Date.parse(m.criada_em) >= Date.parse(l.desde); });
    var contam = alvo.filter(function (l) { return l.conta; });
    return { leram: alvo.filter(function (l) { return l.lida_ate >= m.id; }), faltam: contam.filter(function (l) { return l.lida_ate < m.id; }),
      todos: contam.length > 0 && contam.every(function (l) { return l.lida_ate >= m.id; }) };
  }
  // Tipo do arquivo pela extensao, como em chat_arquivos.py (quem decide e o servidor).
  var TIPOS = { imagem: 'jpg jpeg png webp gif', audio: 'm4a mp3 aac ogg opus wav webm', documento: 'pdf doc docx odt rtf txt xls xlsx ods csv ppt pptx odp p7s zip heic tif tiff' };
  var MAX_ARQUIVO = 25 * 1024 * 1024;
  function extensao(nome) { var m = /\.([^.]+)$/.exec(nome || ''); return m ? m[1].toLowerCase() : ''; }
  function classeDe(nome) { return Object.keys(TIPOS).filter(function (c) { return extensao(nome) && TIPOS[c].split(' ').indexOf(extensao(nome)) !== -1; })[0] || null; }
  function tamanhoTexto(n) { return n < 1024 ? n + ' bytes' : n < 1024 * 1024 ? Math.round(n / 1024) + ' KB' : (n / 1024 / 1024).toFixed(1).replace('.', ',') + ' MB'; }
  function minutos(s) { s = Math.max(0, Math.floor(s || 0)); return Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2); }
  // Quanto a foto ocupa na conversa: cabe em 260 x 320, sem distorcer, e nunca fica pequena demais para tocar.
  function medidaFoto(l, a) { if (!(l > 0 && a > 0)) { l = 4; a = 3; } var k = Math.min(260 / l, 320 / a); return { largura: Math.max(90, Math.round(l * k)), proporcao: Math.max(l, 1) + ' / ' + Math.min(Math.max(a, 1), l * 3.5) }; }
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

  var REACOES = ['👍', '❤️', '😂', '😮', '😢', '🙏', '👏', '✅'];      // as mesmas de chat.py
  var EMOJIS = ('😀 😃 😄 😁 😅 😂 🙂 😉 😊 😍 😘 😎 🤔 🤝 🙃 😐 😴 😮 😢 😭 😤 😡 🥳 😇 👍 👎 👌 ✌️ 🤞 👏 🙌 🙏 💪 👋 👀 👉 ❤️ 💙 💚 🔥 ⭐ 🎉 🎂 ☕ ✅ ❌ ⚠️ ❗ ❓ ' +
    '⏰ 📅 📌 📎 📝 📄 📁 📞 💬 📧 💰 ⚖️ 🏛️ 🚗 🏠').split(' ');

  var SVG = {
    clipe: '<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M728-326q0 103-72.18 174.5-72.17 71.5-175 71.5Q378-80 305.5-151.5T233-326v-380q0-72.5 51.5-123.25T408-880q72 0 123.5 50.75T583-706v360q0 42-30 72t-72.5 30q-42.5 0-72.5-29.67-30-29.68-30-72.33v-370h60v370q0 17 12.5 29.5t30.64 12.5q18.14 0 30-12.5T523-346v-360q0-48-33.5-81t-81.71-33q-48.21 0-81.5 33.06T293-706v380q0 78 54.97 132T481-140q77.92 0 132.46-54Q668-248 668-326v-390h60v390Z"></path></svg>',
    microfone: '<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M408-453.92q-29-30.91-29-75.08v-251q0-41.67 29.44-70.83Q437.88-880 479.94-880t71.56 29.17Q581-821.67 581-780v251q0 44.17-29 75.08Q523-423 480-423t-72-30.92ZM480-651Zm-30 531v-136q-106-11-178-89t-72-184h60q0 91 64.29 153t155.5 62q91.21 0 155.71-62Q700-438 700-529h60q0 106-72 184t-178 89v136h-60Zm59.5-376.5Q521-510 521-529v-251q0-17-11.79-28.5T480-820q-17.42 0-29.21 11.5T439-780v251q0 19 11.5 32.5T480-483q18 0 29.5-13.5Z"></path></svg>',
    lixeira: '<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M261-120q-24.75 0-42.37-17.63Q201-155.25 201-180v-570h-41v-60h188v-30h264v30h188v60h-41v570q0 24-18 42t-42 18H261Zm438-630H261v570h438v-570ZM367-266h60v-399h-60v399Zm166 0h60v-399h-60v399ZM261-750v570-570Z"></path></svg>',
    tocar: '<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M320-203v-560l440 280-440 280Zm60-280Zm0 171 269-171-269-171v342Z"></path></svg>',
    pausar: '<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M525-200v-560h235v560H525Zm-325 0v-560h235v560H200Zm385-60h115v-440H585v440Zm-325 0h115v-440H260v440Zm0-440v440-440Zm325 0v440-440Z"></path></svg>',
    encaminhar: '<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="m644-288-43-43 193-193-193-193 43-43 236 236-236 236ZM81-200v-156q0-85 56.5-141.5T279-554h305L421-717l43-43 236 236-236 236-43-43 163-163H279q-60 0-99 39t-39 99v156H81Z"></path></svg>',
    rosto: '<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M626-533q23 0 38.5-15.5T680-587q0-23-15.5-38.5T626-641q-23 0-38.5 15.5T572-587q0 23 15.5 38.5T626-533Zm-292 0q23 0 38.5-15.5T388-587q0-23-15.5-38.5T334-641q-23 0-38.5 15.5T280-587q0 23 15.5 38.5T334-533Zm267.5 236.5Q657-332 682-393H278q26 61 81 96.5T480-261q66 0 121.5-35.5ZM324-111.5Q251-143 197-197t-85.5-127Q80-397 80-480t31.5-156Q143-709 197-763t127-85.5Q397-880 480-880t156 31.5Q709-817 763-763t85.5 127Q880-563 880-480t-31.5 156Q817-251 763-197t-127 85.5Q563-80 480-80t-156-31.5ZM480-480Zm241 241q99-99 99-241t-99-241q-99-99-241-99t-241 99q-99 99-99 241t99 241q99 99 241 99t241-99Z"></path></svg>',
    fixada: '<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="m634-448 86 77v60H510v241l-30 30-30-30v-241H240v-60l80-77v-332h-50v-60h414v60h-50v332Zm-313 77h312l-59-55v-354H380v354l-59 55Zm156 0Z"></path></svg>',
    silenciada: '<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M160-200v-60h80v-304q0-33 8.25-65T273-690l45 45q-9 19-13.5 39.46T300-564v304h319L75-805l42-42 726 727-42 42-122-122H160Zm560-129-60-60v-175q0-75-52.5-127.5T480-744q-35.14 0-67.57 13Q380-718 356-693l-46-45q23-23 50.5-38t59.5-22v-22q0-25 17.5-42.5T480-880q25 0 42.5 17.5T540-820v22q81 17 130.5 83.5T720-564v235Zm-260-91Zm20 340q-33 0-56.5-23.5T400-160h160q0 33-23.5 56.5T480-80Zm28-461Z"></path></svg>',
    enviada: '<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M378-246 154-470l43-43 181 181 384-384 43 43-427 427Z"></path></svg>',
    lida: '<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M294-242 70-466l43-43 181 181 43 43-43 43Zm170 0L240-466l43-43 181 181 384-384 43 43-427 427Zm0-170-43-43 257-257 43 43-257 257Z"></path></svg>',
    voltar: '<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="m274-450 248 248-42 42-320-320 320-320 42 42-248 248h526v60H274Z"></path></svg>',
    enviar: '<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M120-160v-640l760 320-760 320Zm60-93 544-227-544-230v168l242 62-242 60v167Zm0 0v-457 457Z"></path></svg>',
    mais: '<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M479.86-160Q460-160 446-174.14t-14-34Q432-228 446.14-242t34-14Q500-256 514-241.86t14 34Q528-188 513.86-174t-34 14Zm0-272Q460-432 446-446.14t-14-34Q432-500 446.14-514t34-14Q500-528 514-513.86t14 34Q528-460 513.86-446t-34 14Zm0-272Q460-704 446-718.14t-14-34Q432-772 446.14-786t34-14Q500-800 514-785.86t14 34Q528-732 513.86-718t-34 14Z"></path></svg>',
    geral: '<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M38-160v-94q0-35 18-63.5t50-42.5q73-32 131.5-46T358-420q62 0 120 14t131 46q32 14 50.5 42.5T678-254v94H38Zm700 0v-94q0-63-32-103.5T622-423q69 8 130 23.5t99 35.5q33 19 52 47t19 63v94H738ZM250-523q-42-42-42-108t42-108q42-42 108-42t108 42q42 42 42 108t-42 108q-42 42-108 42t-108-42Zm426 0q-42 42-108 42-11 0-24.5-1.5T519-488q24-25 36.5-61.5T568-631q0-45-12.5-79.5T519-774q11-3 24.5-5t24.5-2q66 0 108 42t42 108q0 66-42 108ZM98-220h520v-34q0-16-9.5-31T585-306q-72-32-121-43t-106-11q-57 0-106.5 11T130-306q-14 6-23 21t-9 31v34Zm324.5-346.5Q448-592 448-631t-25.5-64.5Q397-721 358-721t-64.5 25.5Q268-670 268-631t25.5 64.5Q319-541 358-541t64.5-25.5ZM358-220Zm0-411Z"></path></svg>',
    grupo: '<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M0-240v-53q0-38.57 41.5-62.78Q83-380 150.38-380q12.16 0 23.39.5t22.23 2.15q-8 17.35-12 35.17-4 17.81-4 37.18v65H0Zm240 0v-65q0-32 17.5-58.5T307-410q32-20 76.5-30t96.5-10q53 0 97.5 10t76.5 30q32 20 49 46.5t17 58.5v65H240Zm540 0v-65q0-19.86-3.5-37.43T765-377.27q11-1.73 22.17-2.23 11.17-.5 22.83-.5 67.5 0 108.75 23.77T960-293v53H780Zm-480-60h360v-6q0-37-50.5-60.5T480-390q-79 0-129.5 23.5T300-305v5ZM149.57-410q-28.57 0-49.07-20.56Q80-451.13 80-480q0-29 20.56-49.5Q121.13-550 150-550q29 0 49.5 20.5t20.5 49.93q0 28.57-20.5 49.07T149.57-410Zm660 0q-28.57 0-49.07-20.56Q740-451.13 740-480q0-29 20.56-49.5Q781.13-550 810-550q29 0 49.5 20.5t20.5 49.93q0 28.57-20.5 49.07T809.57-410ZM480-480q-50 0-85-35t-35-85q0-51 35-85.5t85-34.5q51 0 85.5 34.5T600-600q0 50-34.5 85T480-480Zm.35-60Q506-540 523-557.35t17-43Q540-626 522.85-643t-42.5-17q-25.35 0-42.85 17.15t-17.5 42.5q0 25.35 17.35 42.85t43 17.5ZM480-300Zm0-300Z"></path></svg>',
    processo: '<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M140-160q-24 0-42-18.5T80-220v-520q0-23 18-41.5t42-18.5h281l60 60h339q23 0 41.5 18.5T880-680v460q0 23-18.5 41.5T820-160H140Zm0-60h680v-460H456l-60-60H140v520Zm0 0v-520 520Z"></path></svg>',
    cadeado: '<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M220-80q-24.75 0-42.37-17.63Q160-115.25 160-140v-434q0-24.75 17.63-42.38Q195.25-634 220-634h70v-96q0-78.85 55.61-134.42Q401.21-920 480.11-920q78.89 0 134.39 55.58Q670-808.85 670-730v96h70q24.75 0 42.38 17.62Q800-598.75 800-574v434q0 24.75-17.62 42.37Q764.75-80 740-80H220Zm0-60h520v-434H220v434Zm314.5-162.03Q557-324.06 557-355q0-30-22.67-54.5t-54.5-24.5q-31.83 0-54.33 24.5t-22.5 55q0 30.5 22.67 52.5t54.5 22q31.83 0 54.33-22.03ZM350-634h260v-96q0-54.17-37.88-92.08-37.88-37.92-92-37.92T388-822.08q-38 37.91-38 92.08v96ZM220-140v-434 434Z"></path></svg>'
  };

  var CHAVE = 'painel_chat';                    // sessionStorage: passe, numero e contadores. Nunca texto nem nomes.
  var est = null, ligado = false, canal = null;

  function novoEstado(opcoes) {
    return { op: opcoes, disponivel: null, passe: '', validoAte: 0, marcador: null, contadores: {}, silenciadas: [], ultimoUso: Date.now(), ultimaNovidade: 0,
      conferidoEm: 0, falhas: 0, timer: null, emCurso: false, dados: null, pagina: null, conversa: null, rascunhos: {}, pendentes: {}, fotos: {} };
  }
  function pedir(corpo) {
    return est.op.post(corpo).then(function (r) {
      // os links dos arquivos vencem: guarda ate quando valem, no relogio deste aparelho
      (r.mensagens || []).concat(r.mensagem || [], r.arquivo && r.arquivo.nome ? { arquivo: r.arquivo } : []).forEach(function (m) { if (m.arquivo) m.arquivo.ate = Date.now() + (m.arquivo.validade - 60) * 1000; });
      return r;
    });
  }

  function mensagemDeErro(e, padrao) { return e.status >= 400 && e.status < 500 && / /.test(e.message) ? e.message : e.message === 'conversa_encerrada' ? 'Esta conversa ficou só para leitura.' : padrao; }
  function fechada(tipo) { return tipo === 'direta' ? 'Esta conversa é só entre vocês dois' : tipo === 'grupo' ? 'Esta conversa é só de quem está no grupo' : ''; }
  // Linha do sistema no grupo ("adicionou Beto"): o servidor guarda sem o autor, que entra aqui.
  function textoEvento(m, texto) { return (m.minha ? 'Você' : m.autor) + ' ' + texto; }

  // ---------------------------------------------------------------- contador e disponibilidade

  // conversa silenciada mostra o numero na lista, mas nao soma no icone
  function silenciada(id) { return est.silenciadas.indexOf(+id) !== -1; }
  function totalNaoLidas(todas) { return Object.keys(est.contadores).reduce(function (t, k) { return t + (!todas && silenciada(k) ? 0 : est.contadores[k]); }, 0); }
  function guardar() {
    try {
      sessionStorage.setItem(CHAVE, JSON.stringify({ quem: est.op.quem, disponivel: est.disponivel, passe: est.passe, validoAte: est.validoAte,
        marcador: est.marcador, contadores: est.contadores, silenciadas: est.silenciadas, em: Date.now() }));
    } catch (e) { /* sem armazenamento: so consulta de novo na proxima pagina */ }
  }
  function recuperar() {
    try {
      var g = JSON.parse(sessionStorage.getItem(CHAVE) || 'null');
      if (!g || g.quem !== est.op.quem) return;
      if (g.disponivel === false && Date.now() - g.em > 30 * 60000) return;      // o escritorio pode ter ganhado o segundo usuario
      ['disponivel', 'passe', 'validoAte', 'marcador', 'contadores', 'silenciadas'].forEach(function (c) { if (g[c] !== undefined) est[c] = g[c]; });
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
  function definirContadores(r, avisarAbas) {
    est.contadores = Object.assign({}, r.contadores);
    est.silenciadas = r.silenciadas || [];
    // resposta que saiu antes de eu marcar como lida: o que esta aberto na tela ja foi lido
    if (conversaVisivel() && est.conversa.tudoLido()) delete est.contadores[est.conversa.id];
    guardar();
    pintar();
    if (est.pagina) est.pagina.pintarLista();
    if (avisarAbas && canal) canal.postMessage({ quem: est.op.quem, contadores: est.contadores, silenciadas: est.silenciadas });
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
    if (e.marcador !== null && !totalNaoLidas(true)) corpo.marcador = e.marcador;
    return pedir(corpo).then(function (r) {
      if (e !== est) return;
      e.disponivel = r.disponivel === true;
      if (!e.disponivel) { e.passe = ''; e.contadores = {}; guardar(); pintar(); if (e.pagina) e.pagina.indisponivel(); return; }
      var mudou = e.marcador !== null && r.marcador !== e.marcador;
      e.passe = r.passe;
      e.validoAte = Date.now() + r.validade * 1000;
      if (r.contadores) definirContadores(r);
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
    else if (!contadoresProntos) tarefas.push(pedir({ op: 'entrar' }).then(function (r) { if (e === est && r.contadores) definirContadores(r); }));
    if (conversaVisivel()) tarefas.push(e.conversa.buscarNovas());
    return Promise.all(tarefas).then(function () { if (e === est) { e.marcador = numero; guardar(); } });
  }
  // Depois de enviar, editar ou apagar: se so eu mudei algo, nao ha o que buscar.
  function mudeiAlgo(r) {
    est.ultimaNovidade = Date.now();
    soEuMudei(r);
    agendar();
  }
  function soEuMudei(r) {
    if (r.marcador && est.marcador !== null && r.marcador === est.marcador + 1) { est.marcador = r.marcador; guardar(); }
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
    window.addEventListener('beforeunload', function (ev) { if (enviandoArquivo()) { ev.preventDefault(); ev.returnValue = ''; } });
    window.addEventListener('hashchange', function () { if (est && est.pagina) est.pagina.seguirEndereco(); });
    if (window.visualViewport) ['resize', 'scroll'].forEach(function (t) { window.visualViewport.addEventListener(t, ajustarTeclado); });
    if (window.BroadcastChannel) {
      canal = new BroadcastChannel('vero-conversas');
      canal.onmessage = function (ev) { if (est && ev.data && ev.data.quem === est.op.quem) definirContadores(ev.data); };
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

  // iPhone: quando o teclado fecha, o topo e a barra de baixo podem ficar com a area de toque deslocada ate a pagina
  // rolar. A lista e curta e nao rola sozinha: um passo de 1 ponto, que volta em seguida, poe tudo no lugar.
  function realinharTela() {
    [0, 350, 800].forEach(function (ms) {
      setTimeout(function () {
        var html = document.documentElement;
        if (!window.matchMedia('(max-width: 1024px)').matches || !document.getElementById('sec-conversas')) return;
        if (html.classList.contains('conversa-tela-cheia') || /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) return;
        var y = window.scrollY;
        window.scrollTo({ top: y > 0 ? y - 1 : 1, behavior: 'instant' });
        window.scrollTo({ top: y, behavior: 'instant' });
      }, ms);
    });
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
    return pedir({ op: 'conversas' }).then(function (d) { if (e !== est) return d; e.dados = d; definirContadores(d, true); return d; });
  }
  function pessoas() { return (est.dados && est.dados.pessoas) || []; }

  // ---------------------------------------------------------------- arquivos

  function linkVale(m) { return !!m.arquivo.url && Date.now() < m.arquivo.ate; }
  function links(m) {
    if (linkVale(m)) return Promise.resolve(m.arquivo);
    return pedir({ op: 'arquivo', mensagem_id: m.id }).then(function (r) { if (!r.arquivo.url) throw new Error('sem link'); return Object.assign(m.arquivo, r.arquivo); });
  }
  // Foto (ou audio, para baixar) na memoria da pagina: some ao sair do painel e quando a mensagem e apagada. qual: 'mini_url' ou 'url'
  function trazer(m, qual) {
    var minhaVez = est, c = est.fotos[m.id] = est.fotos[m.id] || {};
    if (!c[qual]) {
      c[qual] = links(m).then(function (a) { return fetch(a[qual] || a.url, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' }); })
        .then(function (r) { if (!r.ok) throw new Error('falha'); return r.blob(); })
        .then(function (b) { if (est !== minhaVez || est.fotos[m.id] !== c) throw new Error('fechada'); return (c[qual + '_pronta'] = URL.createObjectURL(b)); });
      c[qual].catch(function () { c[qual] = null; });
    }
    return c[qual];
  }
  function soltar(e, id) {
    var c = e.fotos[id];
    if (!c) return;
    delete e.fotos[id];
    ['mini_url_pronta', 'url_pronta'].forEach(function (q) { if (c[q]) URL.revokeObjectURL(c[q]); });
  }
  function salvar(url, nome) { var a = document.createElement('a'); a.href = url; a.download = nome; document.body.appendChild(a); a.click(); a.remove(); }

  // Um audio por vez. O desenho da conversa e refeito a todo momento, entao o som vive fora dele.
  var som = null, velocidade = 1;
  function pararSom() { if (!som) return; var s = som; som = null; s.audio.pause(); s.audio.removeAttribute('src'); pintarSom(s); }
  function totalSom(s) { return isFinite(s.audio.duration) && s.audio.duration > 0 ? s.audio.duration : s.duracao; }
  function pintarSom(s) {
    var caixa = document.querySelector('.conv-audio[data-audio="' + s.id + '"]');
    if (!caixa) return;
    var ativo = som === s, tocando = ativo && !s.audio.paused, b = caixa.querySelector('.conv-tocar'), barra = caixa.querySelector('input');
    if (b.getAttribute('data-tocando') !== String(tocando)) { b.innerHTML = tocando ? SVG.pausar : SVG.tocar; b.setAttribute('data-tocando', tocando); b.setAttribute('aria-label', tocando ? 'Pausar' : 'Ouvir áudio'); }
    barra.max = totalSom(s) || 1;
    if (!s.arrastando) barra.value = ativo ? s.audio.currentTime : 0;
    caixa.querySelector('.conv-audio-tempo').textContent = minutos(ativo && (tocando || s.audio.currentTime) ? s.audio.currentTime : totalSom(s));
  }
  function tocar(m, aoFalhar) {
    if (som && som.id === m.id) { if (som.audio.paused) som.audio.play().catch(function () {}); else som.audio.pause(); return; }
    pararSom();
    var a = new Audio(), s = som = { id: m.id, audio: a, duracao: m.arquivo.duracao || 0 }, valia = linkVale(m);
    ['timeupdate', 'play', 'pause', 'durationchange', 'ended'].forEach(function (t) { a.addEventListener(t, function () { if (som !== s) return; if (t === 'ended') a.currentTime = 0; pintarSom(s); }); });
    function comecar() { if (som !== s) return; a.src = m.arquivo.url; a.defaultPlaybackRate = a.playbackRate = velocidade; return a.play(); }
    // com o link em dia, toca dentro do proprio toque: o iPhone recusa som que comeca depois
    (valia ? comecar() : links(m).then(comecar)).catch(function (e) {
      if (som !== s) return;
      pararSom();
      if (e.name !== 'AbortError') aoFalhar(e.name === 'NotAllowedError' ? 'Toque de novo para ouvir.' : e.name === 'NotSupportedError' ? 'Este aparelho não conseguiu tocar o áudio. Use a opção Baixar.' : 'Não foi possível tocar o áudio. Tente de novo.');
    });
  }

  function abrirFoto(m) {
    var fundo = document.createElement('div'), focoAntes = document.activeElement, pronta = est.fotos[m.id] && est.fotos[m.id].mini_url_pronta;
    fundo.className = 'conv-visor';
    fundo.setAttribute('role', 'dialog'); fundo.setAttribute('aria-modal', 'true'); fundo.setAttribute('aria-label', 'Foto');
    fundo.innerHTML = '<div class="conv-visor-topo"><button type="button" class="conv-visor-baixar" disabled>Baixar</button><button type="button" class="conv-visor-fechar" aria-label="Fechar">✕</button></div>' +
      '<div class="conv-visor-area"><img alt="' + esc(m.arquivo.nome) + '"' + (pronta ? ' src="' + pronta + '"' : '') + '><p class="hidden" role="alert">Não foi possível abrir a foto. Feche e tente de novo.</p></div>';
    var img = fundo.querySelector('img'), baixar = fundo.querySelector('.conv-visor-baixar');
    function fechar() { document.removeEventListener('keydown', tecla, true); fundo.remove(); if (focoAntes && focoAntes.isConnected) focoAntes.focus({ preventScroll: true }); }
    function tecla(ev) {
      if (ev.key === 'Escape') { ev.stopPropagation(); fechar(); }
      else if (ev.key === 'Tab') { ev.preventDefault(); (document.activeElement === baixar || baixar.disabled ? fundo.querySelector('.conv-visor-fechar') : baixar).focus(); }
    }
    document.addEventListener('keydown', tecla, true);
    fundo.querySelector('.conv-visor-fechar').addEventListener('click', fechar);
    fundo.querySelector('.conv-visor-area').addEventListener('click', function (ev) { if (ev.target === img) fundo.classList.toggle('grande'); else fechar(); });
    document.body.appendChild(fundo);
    fundo.querySelector('.conv-visor-fechar').focus();
    trazer(m, 'url').then(function (u) { img.src = u; baixar.disabled = false; baixar.addEventListener('click', function () { salvar(u, m.arquivo.nome); }); })
      .catch(function () { fundo.querySelector('p').classList.remove('hidden'); });
  }

  // ---- antes de enviar
  function desenhar(b, lado, qualidade) {
    var k = Math.min(1, lado / Math.max(b.width, b.height)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(b.width * k)); c.height = Math.max(1, Math.round(b.height * k));
    var x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.drawImage(b, 0, 0, c.width, c.height);
    return new Promise(function (ok, nao) { c.toBlob(function (f) { if (f) ok({ blob: f, largura: c.width, altura: c.height }); else nao(new Error('falha')); }, 'image/jpeg', qualidade); });
  }
  // A foto vai em JPEG de ate 2560 pontos: menor e sem o local onde foi tirada, que a camera grava no arquivo.
  function prepararFoto(arq) {
    return createImageBitmap(arq, { imageOrientation: 'from-image' }).then(function (b) {
      return Promise.all([desenhar(b, 2560, .88), desenhar(b, 640, .72)]).then(function (r) {
        b.close();
        var animada = extensao(arq.name) === 'gif';
        return { classe: 'imagem', blob: animada ? arq : r[0].blob, mini: r[1].blob.size <= 300 * 1024 ? r[1].blob : null, nome: animada ? arq.name : (arq.name || 'foto').replace(/\.[^.]*$/, '') + '.jpg', largura: r[0].largura, altura: r[0].altura };
      });
    });
  }
  function duracaoDoAudio(arq) {
    return new Promise(function (ok) {
      var a = new Audio(), u = URL.createObjectURL(arq);
      function fim() { clearTimeout(t); URL.revokeObjectURL(u); ok(isFinite(a.duration) && a.duration > 0 ? Math.max(1, Math.round(a.duration)) : 0); }
      var t = setTimeout(fim, 3000);
      a.preload = 'metadata'; a.onloadedmetadata = a.onerror = fim; a.src = u;
    });
  }
  function prepararArquivo(arq) {
    var classe = classeDe(arq.name) || (/^image\//.test(arq.type) ? 'imagem' : null), foto = classe === 'imagem' || extensao(arq.name) === 'heic';
    function conferir(x) {
      if (!x.blob.size) throw new Error('O arquivo está vazio.');
      if (x.blob.size > MAX_ARQUIVO) throw new Error('Passa de 25 MB.');
      return x;
    }
    if (!classe) return Promise.reject(new Error(/^video\//.test(arq.type) ? 'Vídeo ainda não é aceito.' : 'Este tipo de arquivo não é aceito.'));
    if (foto) return prepararFoto(arq).catch(function () { if (classe === 'documento') return { classe: classe, blob: arq, nome: arq.name }; throw new Error('Não foi possível ler esta foto.'); }).then(conferir);
    if (classe === 'audio') return duracaoDoAudio(arq).then(function (d) { return conferir({ classe: classe, blob: arq, nome: arq.name, duracao: d }); });
    return Promise.resolve().then(function () { return conferir({ classe: classe, blob: arq, nome: arq.name }); });
  }
  function dadosDoArquivo(a, envio) {
    var d = { nome: a.nome, tamanho: a.blob.size };
    if (a.mini) d.tamanho_mini = a.mini.size;
    ['duracao', 'largura', 'altura'].forEach(function (c) { if (a[c]) d[c] = a[c]; });
    if (envio) d.envio = envio;
    return d;
  }
  // Direto para o armazenamento, com o formulario que o servidor assinou para este tamanho exato.
  function depositar(p, formulario, blob, aoAndar) {
    return new Promise(function (ok, nao) {
      var x = p.xhr = new XMLHttpRequest(), f = new FormData();
      Object.keys(formulario.campos).forEach(function (c) { f.append(c, formulario.campos[c]); });
      f.append('file', blob, 'arquivo');
      x.open('POST', formulario.url);
      x.upload.onprogress = function (ev) { if (aoAndar && ev.lengthComputable) aoAndar(ev.loaded / ev.total); };
      x.onload = function () { p.xhr = null; if (x.status >= 200 && x.status < 300) ok(); else nao(new Error('falha')); };
      x.onerror = x.onabort = function () { p.xhr = null; nao(new Error('falha')); };
      x.send(f);
    });
  }
  function enviandoArquivo() {
    return !!est && Object.keys(est.pendentes).some(function (k) { return est.pendentes[k].some(function (p) { return p.arquivo && !p.falhou; }); });
  }
  // Gravacao em formato que toca em qualquer aparelho, quando este sabe gravar nele.
  function formatoDeGravacao() {
    if (!window.MediaRecorder || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return null;
    return ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].filter(function (t) { return MediaRecorder.isTypeSupported(t); })[0] || null;
  }
  var MAX_GRAVACAO = 10 * 60;

  // ---------------------------------------------------------------- uma conversa aberta (na pagina ou na ficha)

  // o: { id, mensagem (abrir nela), aoVoltar (so na pagina), aoMudar (atualiza a lista) }
  function criarConversa(raiz, o) {
    var minhaVez = est, id = o.id, info = null, msgs = [], versao = 0, temAnteriores = false, editando = null, menuAberto = null;
    var buscando = null, buscarDeNovo = false, marcadaAte = 0, morta = false, opcoesMencao = [], escolhida = 0, fila = Promise.resolve(), filaArquivos = Promise.resolve(), gravacao = null, vigia = null, janelaGrupo = null;
    var respondendo = null, leituras = [], janela = false, destaque = null, ajustes = { fixada: false, silenciada: false };      // janela = trecho antigo, ha mensagens depois dele
    var pendentes = est.pendentes[id] = est.pendentes[id] || [];
    raiz.innerHTML =
      '<div class="conv">' +
        '<header class="conv-topo">' +
          (o.aoVoltar ? '<button type="button" class="conv-voltar" aria-label="Voltar para as conversas">' + SVG.voltar + '</button>' : '') +
          '<div class="conv-titulo-caixa"><h2 class="conv-titulo" tabindex="-1">&nbsp;</h2><p class="conv-sub"></p></div>' +
          '<div class="conv-acoes conv-opcoes"><button type="button" class="conv-mais conv-opcoes-botao" aria-haspopup="true" aria-expanded="false" aria-label="Opções da conversa">' + SVG.mais + '</button><div class="conv-menu hidden"></div></div>' +
        '</header>' +
        '<p class="conv-sigilo hidden">' + SVG.cadeado + '<span></span></p>' +
        '<div class="conv-rolagem" tabindex="0" role="log" aria-label="Mensagens"><div class="conv-lista"><p class="conv-vazio">Carregando…</p></div></div>' +
        '<button type="button" class="conv-novas hidden">Novas mensagens ↓</button>' +
        '<div class="conv-rodape">' +
          '<p class="conv-erro hidden" role="alert"></p>' +
          '<p class="conv-encerrada hidden"></p>' +
          '<form class="conv-form">' +
            '<div class="conv-editando hidden"><span></span><button type="button" class="conv-cancelar">Cancelar</button></div>' +
            '<ul class="conv-sugestoes hidden" role="listbox" aria-label="Mencionar"></ul>' +
            '<div class="conv-emojis hidden" role="group" aria-label="Emojis">' + EMOJIS.map(function (e) { return '<button type="button">' + e + '</button>'; }).join('') + '</div>' +
            '<div class="conv-gravando hidden"><button type="button" class="conv-descartar" aria-label="Descartar gravação">' + SVG.lixeira + '</button><span class="conv-gravando-ponto" aria-hidden="true"></span><span class="conv-gravando-tempo" role="timer">0:00</span><button type="button" class="conv-enviar conv-mandar-audio" aria-label="Enviar áudio">' + SVG.enviar + '</button></div>' +
            '<div class="conv-linha"><div class="conv-acoes conv-anexos hidden"><button type="button" class="conv-emoji-botao conv-anexar" aria-haspopup="true" aria-expanded="false" aria-label="Anexar">' + SVG.clipe + '</button><div class="conv-menu hidden">' +
              '<button type="button" data-anexo="fotos">Fotos</button><button type="button" data-anexo="camera" class="conv-so-toque">Tirar foto</button><button type="button" data-anexo="documento">Documento ou áudio</button></div>' +
              '<input type="file" class="hidden" data-entrada="fotos" accept="image/*" multiple tabindex="-1" aria-hidden="true"><input type="file" class="hidden" data-entrada="camera" accept="image/*" capture="environment" tabindex="-1" aria-hidden="true">' +
              '<input type="file" class="hidden" data-entrada="documento" multiple tabindex="-1" aria-hidden="true" accept="' + Object.keys(TIPOS).map(function (c) { return '.' + TIPOS[c].split(' ').join(',.'); }).join(',') + '"></div>' +
            '<button type="button" class="conv-emoji-botao conv-rostos" aria-label="Emojis" aria-expanded="false">' + SVG.rosto + '</button><textarea rows="1" maxlength="4000" aria-label="Mensagem" placeholder="Escreva uma mensagem"></textarea>' +
            '<button type="submit" class="conv-enviar conv-enviar-texto" aria-label="Enviar">' + SVG.enviar + '</button><button type="button" class="conv-enviar conv-gravar hidden" aria-label="Gravar áudio">' + SVG.microfone + '</button></div>' +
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
    function irAoFim() { rolagem.scrollTop = rolagem.scrollHeight; botaoNovas(false); }
    function botaoNovas(ver) { var b = el('conv-novas'); b.textContent = janela ? 'Ir para as mais recentes ↓' : 'Novas mensagens ↓'; b.classList.toggle('hidden', !ver && !janela); }
    function erro(texto) { var p = el('conv-erro'); p.textContent = texto || ''; p.classList.toggle('hidden', !texto); }
    function podemLer() { return info && info.tipo === 'grupo' ? info.participantes.filter(function (p) { return p.id !== euId(); }) : pessoas().filter(function (p) { return p.id !== est.dados.eu && (!info || info.tipo === 'geral' || (info.tipo === 'processo' ? p.processos : p.id === info.membro_id)); }); }

    function pintarTopo() {
      el('conv-titulo').textContent = info.titulo;
      var sub = el('conv-sub');
      if (info.tipo === 'processo') {
        sub.innerHTML = (info.cliente && info.cliente !== info.titulo ? esc(info.cliente) + ' · ' : '') + 'Quem tem acesso a Processos lê esta conversa' +
          (o.aoVoltar ? ' · <a href="painel-processos.html?processo=' + encodeURIComponent(info.processo_id) + '#sec-processos">Abrir ficha</a>' : '');
      } else if (info.tipo === 'grupo') sub.innerHTML = '<button type="button" class="conv-dados">' + info.participantes.length + (info.participantes.length === 1 ? ' pessoa' : ' pessoas') + ' · Dados do grupo</button>';
      else sub.textContent = info.tipo === 'geral' ? 'Todo o escritório lê esta conversa' : 'Conversa direta';
      el('conv-sigilo').classList.toggle('hidden', info.tipo !== 'direta' && info.tipo !== 'grupo');
      el('conv-sigilo').querySelector('span').textContent = info.tipo === 'grupo' ? 'No Vero, só quem está no grupo lê esta conversa. O administrador do escritório não tem acesso se não participar.' : 'No Vero, só você e ' + info.titulo + ' leem esta conversa. O administrador não tem acesso a ela pelo sistema.';
      el('conv-encerrada').textContent = info.encerrada ? info.titulo + ' não faz mais parte do escritório. A conversa ficou só para leitura.' : '';
      el('conv-encerrada').classList.toggle('hidden', !info.encerrada);
      form.classList.toggle('hidden', !!info.encerrada);
      ajustarBotoes();
    }
    // com o campo vazio, o botao de enviar vira microfone
    function ajustarBotoes() {
      var pode = !!(info && info.arquivos), gravar = pode && !editando && !campo.value.trim() && !!formatoDeGravacao();
      el('conv-anexos').classList.toggle('hidden', !pode || !!editando);
      el('conv-gravar').classList.toggle('hidden', !gravar);
      el('conv-enviar-texto').classList.toggle('hidden', gravar);
    }

    // fixar e silenciar: a lista e quem sabe; conversa que ainda nao esta nela guarda aqui
    function naLista() { return est.dados && est.dados.conversas.filter(function (c) { return c.id === id; })[0] || ajustes; }
    function abrirOpcoes(abrir) {
      var c = naLista(), menu = el('conv-opcoes').querySelector('.conv-menu');
      menu.classList.toggle('hidden', !abrir);
      el('conv-opcoes-botao').setAttribute('aria-expanded', String(!!abrir));
      menu.innerHTML = !abrir ? '' : '<button type="button" data-ajuste="fixada">' + (c.fixada ? 'Desafixar conversa' : 'Fixar no topo') + '</button>' +
        '<button type="button" data-ajuste="silenciada">' + (c.silenciada ? 'Voltar a notificar' : 'Silenciar') + '</button>' +
        (c.silenciada ? '' : '<p>Silenciada, só avisa quando mencionarem você.</p>') +
        (info && info.tipo === 'grupo' ? '<button type="button" data-grupo="dados">Dados do grupo</button><button type="button" data-grupo="sair">Sair do grupo</button>' : '');
    }
    function ajustar(qual) {
      var c = naLista(), corpo = { op: 'ajustar', conversa_id: id };
      corpo[qual] = !c[qual];
      abrirOpcoes(false);
      pedir(corpo).then(function (r) {
        if (est !== minhaVez) return;
        c[qual] = corpo[qual];
        definirContadores(r, true);
        if (est.pagina) return est.pagina.carregarLista().catch(function () {});
      }).catch(function () { if (vivo()) erro('Não foi possível mudar agora. Tente de novo.'); });
    }

    // ---- grupo: quem pode o que quem decide e o servidor; aqui so se esconde o que ele recusaria
    function administro() { return info.participantes.some(function (p) { return p.id === euId() && p.admin; }); }
    function receberGrupo(r) {
      if (!r.participantes || r.titulo === info.titulo && JSON.stringify(r.participantes) === JSON.stringify(info.participantes)) return;
      info.titulo = r.titulo; info.participantes = r.participantes;
      pintarTopo();
      if (janelaGrupo) janelaGrupo.pintar();
    }
    function mudarGrupo(corpo) {
      return pedir(Object.assign({ op: 'mudar_grupo', conversa_id: id }, corpo)).then(function (r) {
        if (est !== minhaVez) return;
        mudeiAlgo(r);
        if (est.pagina) est.pagina.carregarLista().catch(function () {});
        if (corpo.acao === 'sair') { definirContadores(r, true); delete est.rascunhos[id]; return; }
        if (!vivo() || !info) return;
        receberGrupo(r);
        buscarNovas().catch(function () {});      // a linha "adicionou Fulano"
      });
    }
    function sairDoGrupo() {
      if (janelaGrupo) janelaGrupo.fechar();
      var so = info.participantes.length === 1;
      est.op.confirmar(so ? 'Só você está neste grupo. Ao sair, o grupo, as mensagens e os arquivos dele são apagados.' : 'Você deixa de ver este grupo e as mensagens dele. Para voltar, alguém que administra o grupo precisa adicionar você, e você só vê o que vier depois disso.',
        { titulo: 'Sair do grupo', textoOk: so ? 'Sair e apagar' : 'Sair do grupo' }).then(function (sim) {
        if (!sim) return;
        return mudarGrupo({ acao: 'sair' }).then(function () { if (vivo() && o.aoVoltar) o.aoVoltar(); });
      }).catch(function (e) { if (vivo()) erro(mensagemDeErro(e, 'Não foi possível sair agora. Tente de novo.')); });
    }
    function dadosDoGrupo() {
      if (!info || info.tipo !== 'grupo' || janelaGrupo) return;
      var j = abrirJanela('Dados do grupo', '<p class="conv-erro hidden" role="alert"></p>' +
        '<form class="conv-nome-grupo"><label for="conv-nome-grupo">Nome do grupo</label><div><input id="conv-nome-grupo" maxlength="60" autocomplete="off" required><button type="submit" class="btn-conexao-secundario">Salvar</button></div></form>' +
        '<h3></h3><ul class="conv-pessoas"></ul><div class="conv-tarefa-acoes"><button type="button" class="btn-conexao-secundario" data-g="sair">Sair do grupo</button><button type="button" class="btn-conexao" data-g="adicionar">Adicionar pessoas</button></div>', function () { janelaGrupo = null; });
      var nome = j.el.querySelector('input'), aviso = j.el.querySelector('.conv-erro'), pedidos = Promise.resolve();
      function pintarJanela() {
        var mando = administro();
        if (document.activeElement !== nome) nome.value = info.titulo;
        j.el.querySelector('form').classList.toggle('hidden', !mando);
        j.el.querySelector('.modal-drill-titulo').textContent = mando ? 'Dados do grupo' : info.titulo;
        j.el.querySelector('[data-g="adicionar"]').classList.toggle('hidden', !mando || !foraDoGrupo().length);
        j.el.querySelector('h3').textContent = info.participantes.length + (info.participantes.length === 1 ? ' pessoa' : ' pessoas');
        j.el.querySelector('ul').innerHTML = info.participantes.map(function (p) {
          var eu = p.id === euId();
          return '<li><span class="conversas-avatar" aria-hidden="true">' + esc(iniciais(p.nome)) + '</span><span class="conv-pessoa">' + esc(p.nome) + (eu ? ' (você)' : '') + (p.admin ? '<small>Administra o grupo</small>' : '') + '</span>' +
            (mando && !eu ? '<span class="conv-pessoa-acoes"><button type="button" data-g="administrador" data-membro="' + p.id + '" aria-label="' + (p.admin ? 'Tirar ' + esc(p.nome) + ' da administração' : 'Tornar ' + esc(p.nome) + ' administrador') + '">' + (p.admin ? 'Tirar da administração' : 'Tornar administrador') + '</button>' +
              '<button type="button" data-g="remover" data-membro="' + p.id + '" aria-label="Remover ' + esc(p.nome) + '">Remover</button></span>' : '') + '</li>';
        }).join('');
      }
      function fazer(corpo) {
        // um de cada vez: um toque durante outro pedido espera a vez, em vez de se perder
        pedidos = pedidos.then(function () { aviso.classList.add('hidden'); return mudarGrupo(corpo); }).catch(function (e) { aviso.textContent = mensagemDeErro(e, 'Não foi possível mudar o grupo agora. Tente de novo.'); aviso.classList.remove('hidden'); });
      }
      j.el.querySelector('form').addEventListener('submit', function (ev) {
        ev.preventDefault();
        var novo = nome.value.trim();
        if (novo && novo !== info.titulo) { nome.blur(); fazer({ acao: 'renomear', nome: novo }); }
      });
      j.el.addEventListener('click', function (ev) {
        var b = ev.target.closest('[data-g]');
        if (!b) return;
        var acao = b.getAttribute('data-g'), quem = info.participantes.filter(function (p) { return p.id === +b.getAttribute('data-membro'); })[0];
        if (acao === 'sair') return sairDoGrupo();
        if (acao === 'adicionar') return adicionarPessoas();
        if (!quem) return;
        if (acao === 'administrador') return fazer({ acao: acao, membro_id: quem.id, valor: !quem.admin });
        j.fechar();                                 // a confirmacao abre no lugar da janela, e ela volta em seguida
        est.op.confirmar(quem.nome + ' deixa de ver o grupo e as mensagens dele.', { titulo: 'Remover do grupo', textoOk: 'Remover' }).then(function (sim) {
          return sim && mudarGrupo({ acao: 'remover', membro_id: quem.id });
        }).then(function () { if (vivo()) dadosDoGrupo(); }).catch(function (e) { if (vivo()) erro(mensagemDeErro(e, 'Não foi possível remover agora. Tente de novo.')); });
      });
      janelaGrupo = { pintar: pintarJanela, fechar: j.fechar };
      pintarJanela();
    }
    function foraDoGrupo() { return pessoas().filter(function (p) { return !info.participantes.some(function (x) { return x.id === p.id; }); }); }
    function adicionarPessoas() {
      var fora = foraDoGrupo();
      janelaGrupo.fechar();
      escolherPessoas({ titulo: 'Adicionar pessoas', aviso: 'Quem entrar agora só vê as mensagens a partir da entrada.', pessoas: fora, botao: 'Adicionar',
        enviar: function (ids) { return mudarGrupo({ acao: 'adicionar', pessoas: ids }); } });
    }

    function acoesDe(m) {
      var a = [];
      if (m.apagada) return a;
      if (!info.encerrada) a.push(['responder', 'Responder']);
      var semTexto = m.arquivo && !m.arquivo.legenda;
      a.push(['encaminhar', 'Encaminhar']);
      if (!semTexto) a.push(['copiar', 'Copiar']);
      if (m.arquivo && m.arquivo.classe !== 'documento') a.push(['baixar', 'Baixar']);
      if (m.minha && info.tipo !== 'direta') a.push(['leram', 'Quem leu']);
      if (m.minha && m.alteravel_ate && Date.now() < Date.parse(m.alteravel_ate)) {
        if (!info.encerrada && !semTexto) a.push(['editar', 'Editar']);
        a.push(['apagar', 'Apagar']);
      }
      if (est.dados && est.dados.pode_criar_tarefa && !m.tarefa_id) a.push(['tarefa', 'Criar tarefa']);
      return a;
    }
    function htmlCitacao(r) {
      if (!r) return '';
      var texto = r.id === null ? 'Mensagem anterior à sua entrada' : r.apagada ? 'Mensagem apagada' : r.trecho;
      var dentro = (r.id === null ? '' : '<b>' + esc(r.minha ? 'Você' : r.autor) + '</b>') + '<span>' + esc(texto) + '</span>';
      return r.id === null || r.apagada ? '<div class="conv-citacao">' + dentro + '</div>' : '<button type="button" class="conv-citacao" data-citada="' + r.id + '" aria-label="Ir para a mensagem respondida">' + dentro + '</button>';
    }
    function htmlReacoes(m) {
      var grupos = {};
      (m.reacoes || []).forEach(function (r) { (grupos[r.emoji] = grupos[r.emoji] || []).push(r); });
      var chaves = Object.keys(grupos);
      return !chaves.length ? '' : '<div class="conv-reacoes">' + chaves.map(function (e) {
        var minha = grupos[e].some(function (r) { return r.membro_id === euId(); }), nomes = grupos[e].map(function (r) { return r.nome; }).join(', ');
        return '<button type="button" class="' + (minha ? 'minha' : '') + '" data-emoji="' + esc(e) + '" aria-pressed="' + minha + '" title="' + esc(nomes) + '" aria-label="' + esc(e + ' ' + nomes) + '"' + (info.encerrada ? ' disabled' : '') + '>' + esc(e) + (grupos[e].length > 1 ? ' ' + grupos[e].length : '') + '</button>';
      }).join('') + '</div>';
    }
    function euId() { return est.dados ? est.dados.eu : null; }
    function htmlTracos(m) {
      if (!m.minha || m.apagada) return '';
      var lida = quemLeu(m, leituras).todos;
      return '<span class="conv-tracos' + (lida ? ' lida' : '') + '" role="img" aria-label="' + (lida ? 'Lida' : 'Enviada') + '">' + (lida ? SVG.lida : SVG.enviada) + '</span>';
    }
    function htmlDocumento(nome, tamanho, url, id) {
      return '<a class="conv-doc"' + (url ? ' href="' + esc(url) + '" target="_blank" rel="noopener noreferrer"' : '') + (id ? ' data-doc="' + id + '"' : '') + '><span class="conv-doc-tipo" aria-hidden="true">' + esc(extensao(nome).toUpperCase().slice(0, 4)) + '</span>' +
        '<span class="conv-doc-corpo"><b>' + esc(nome) + '</b><small>' + tamanhoTexto(tamanho) + '</small></span></a>';
    }
    function htmlFoto(l, a, src, atributos) {
      var t = medidaFoto(l, a);
      return '<button type="button" class="conv-foto" style="width:' + t.largura + 'px;aspect-ratio:' + t.proporcao + '" ' + atributos + '>' + (src ? '<img src="' + src + '" alt="">' : '') + '</button>';
    }
    function htmlArquivo(m) {
      var a = m.arquivo;
      if (!a) return '';
      if (a.classe === 'imagem') return htmlFoto(a.largura, a.altura, est.fotos[m.id] && est.fotos[m.id].mini_url_pronta, 'data-foto="' + m.id + '" aria-label="Abrir foto"');
      if (a.classe === 'documento') return htmlDocumento(a.nome, a.tamanho, a.url, m.id);
      return (/^Áudio \d/.test(a.nome) ? '' : '<div class="conv-audio-nome">' + esc(a.nome) + '</div>') + '<div class="conv-audio" data-audio="' + m.id + '"><button type="button" class="conv-tocar" data-acao="tocar" data-tocando="false" aria-label="Ouvir áudio">' + SVG.tocar + '</button>' +
        '<input type="range" min="0" max="' + (a.duracao || 1) + '" step="0.1" value="0" aria-label="Posição do áudio"><span class="conv-audio-tempo">' + minutos(a.duracao) + '</span><button type="button" class="conv-velocidade" data-acao="velocidade" aria-label="Velocidade">' + String(velocidade).replace('.', ',') + 'x</button></div>';
    }
    // so busca a foto quando ela chega perto da area visivel
    function vigiarFotos() {
      if (vigia) vigia.disconnect();
      vigia = new IntersectionObserver(function (vistas) {
        vistas.forEach(function (v) {
          if (!v.isIntersecting) return;
          vigia.unobserve(v.target);
          var id = +v.target.getAttribute('data-foto'), m = msgs.filter(function (x) { return x.id === id; })[0];
          if (m && m.arquivo) trazer(m, 'mini_url').then(function (u) {
            var b = lista.querySelector('[data-foto="' + id + '"]');
            if (b && !b.firstChild) b.innerHTML = '<img src="' + u + '" alt="">';
          }).catch(function () { var b = lista.querySelector('[data-foto="' + id + '"]'); if (b && !b.firstChild) b.textContent = 'Toque para abrir'; });
        });
      }, { root: rolagem, rootMargin: '300px' });
      lista.querySelectorAll('[data-foto]:empty').forEach(function (b) { vigia.observe(b); });
      if (som) pintarSom(som);
    }
    function htmlPendente(p) {
      var a = p.arquivo;
      return (!a ? '' : a.classe === 'imagem' ? htmlFoto(a.largura, a.altura, a.local, 'disabled') : a.classe === 'documento' ? htmlDocumento(a.nome, a.blob.size) : '<div class="conv-texto">🎤 Áudio (' + minutos(a.duracao) + ')</div>') +
        (p.texto ? '<div class="conv-texto">' + textoHtml(p.texto, []) + '</div>' : '');
    }
    function andamento(p) { return p.arquivo && !p.envio ? 'Enviando… ' + Math.floor((p.feito || 0) * 100) + '%' : 'Enviando…'; }
    function htmlMensagem(m, comNome) {
      var acoes = acoesDe(m), nomes = pessoas().filter(function (p) { return (m.mencoes || []).indexOf(p.id) !== -1; }).map(function (p) { return p.nome; });
      var tarefa = !m.tarefa_id ? '' : est.dados && est.dados.pode_criar_tarefa ? '<a class="conv-tarefa" href="painel-tarefas.html#sec-tarefas">Tarefa criada</a>' : '<span class="conv-tarefa">Tarefa criada</span>';
      return '<div class="conv-msg' + (m.minha ? ' minha' : '') + (m.apagada ? ' apagada' : '') + (destaque === m.id ? ' destaque' : '') + '" data-id="' + m.id + '">' +
        '<div class="conv-balao">' + (comNome ? '<div class="conv-autor">' + esc(m.autor) + '</div>' : '') +
        (m.encaminhada ? '<div class="conv-encaminhada">' + SVG.encaminhar + 'Encaminhada</div>' : '') + htmlCitacao(m.resposta) +
        htmlArquivo(m) + (m.arquivo && !m.arquivo.legenda ? '' : '<div class="conv-texto">' + (m.apagada ? 'Mensagem apagada' : textoHtml(m.texto, nomes)) + '</div>') +
        '<div class="conv-meta">' + tarefa + (m.editada && !m.apagada ? '<span>editada</span>' : '') + '<time datetime="' + esc(m.criada_em) + '">' + hora(m.criada_em) + '</time>' + htmlTracos(m) + '</div>' + htmlReacoes(m) + '</div>' +
        (acoes.length ? '<div class="conv-acoes"><button type="button" class="conv-mais" aria-haspopup="true" aria-expanded="' + (menuAberto === m.id) + '" aria-label="Opções da mensagem">' + SVG.mais + '</button>' +
          (menuAberto === m.id ? '<div class="conv-menu">' + (info.encerrada ? '' : '<div class="conv-reagir" role="group" aria-label="Reagir">' + REACOES.map(function (e) { return '<button type="button" data-emoji="' + e + '" aria-label="Reagir com ' + e + '">' + e + '</button>'; }).join('') + '</div>') + acoes.map(function (a) { return '<button type="button" data-acao="' + a[0] + '">' + a[1] + '</button>'; }).join('') + '</div>' : '') + '</div>' : '') +
      '</div>';
    }
    function pintarMensagens() {
      if (!info) return;
      var html = temAnteriores ? '<button type="button" class="conv-anteriores">Carregar mensagens anteriores</button>' : '', diaAtual = '', autor = null;
      msgs.forEach(function (m) {
        var d = dia(m.criada_em);
        if (d !== diaAtual) { html += '<div class="conv-dia"><span>' + esc(rotuloDia(m.criada_em)) + '</span></div>'; diaAtual = d; autor = null; }
        if (m.evento) { html += '<div class="conv-dia conv-evento">' + esc(textoEvento(m, m.texto)) + '</div>'; autor = null; return; }
        html += htmlMensagem(m, !m.minha && info.tipo !== 'direta' && m.autor_id !== autor);
        autor = m.autor_id;
      });
      pendentes.forEach(function (p) {
        html += '<div class="conv-msg minha pendente" data-pedido="' + p.pedido + '"><div class="conv-balao">' + htmlCitacao(p.resposta) + htmlPendente(p) +
          '<div class="conv-meta">' + (p.falhou ? '<span class="conv-falhou">' + esc(p.falhou) + '</span><button type="button" data-acao="reenviar">Tentar de novo</button><button type="button" data-acao="descartar">Descartar</button>' : '<span class="conv-andamento">' + andamento(p) + '</span>' + (p.arquivo && !p.envio ? '<button type="button" data-acao="descartar">Cancelar</button>' : '')) + '</div></div></div>';
      });
      if (janela) html += '<button type="button" class="conv-anteriores conv-seguintes">Carregar mensagens seguintes</button>';
      if (!msgs.length && !pendentes.length) html += '<p class="conv-vazio">Nenhuma mensagem por aqui ainda.</p>';
      lista.innerHTML = html;
      posicionarMenu();
      vigiarFotos();
    }
    // o menu abre para o lado e para cima quando nao cabe na area das mensagens
    function posicionarMenu() {
      var menu = lista.querySelector('.conv-menu');
      if (!menu) return;
      menu.style.maxHeight = rolagem.clientHeight - 8 + 'px';
      var area = rolagem.getBoundingClientRect(), botao = menu.parentNode.getBoundingClientRect();
      if (botao.right - menu.offsetWidth < area.left) { menu.style.left = '0'; menu.style.right = 'auto'; }
      if (botao.left + menu.offsetWidth > area.right) { menu.style.left = 'auto'; menu.style.right = '0'; }
      if (botao.bottom + menu.offsetHeight > area.bottom) {
        if (botao.top - menu.offsetHeight > area.top) { menu.style.top = 'auto'; menu.style.bottom = '100%'; }
        else menu.style.top = Math.max(area.top, area.bottom - menu.offsetHeight - 4) - botao.top + 'px';
      }
    }
    function repintar(seguirFim) { var fim = seguirFim || !janela && noFim(); pintarMensagens(); if (fim) irAoFim(); return fim; }

    function juntar(novas) {
      var porId = {};
      msgs.forEach(function (m) { porId[m.id] = m; });
      novas.forEach(function (n) { if (n.apagada) { soltar(est, n.id); if (som && som.id === n.id) pararSom(); } });
      // o trecho citado acompanha a original: editada muda, apagada some
      novas.forEach(function (n) { msgs.concat(novas).forEach(function (m) { if (m.resposta && m.resposta.id === n.id) { m.resposta.apagada = n.apagada; m.resposta.trecho = n.apagada ? null : n.texto.slice(0, 160); } }); });
      var ultima = janela && msgs.length ? msgs[msgs.length - 1].id : Infinity;
      novas.forEach(function (m) { if (porId[m.id] ? m.versao >= porId[m.id].versao : m.id <= ultima && !(temAnteriores && msgs.length && m.id < msgs[0].id)) porId[m.id] = m; });
      msgs = Object.keys(porId).map(function (k) { return porId[k]; }).sort(function (a, b) { return a.id - b.id; });
    }
    function semAcesso(e) {
      if (e.status !== 404 && e.status !== 403) return false;
      if (janelaGrupo) janelaGrupo.fechar();
      msgs = []; info = null; pendentes.length = 0; delete est.rascunhos[id];
      lista.innerHTML = '<p class="conv-vazio">Esta conversa não existe ou você não tem mais acesso a ela.</p>';
      el('conv-titulo').textContent = 'Conversa';
      el('conv-sub').textContent = '';
      el('conv-sigilo').classList.add('hidden');
      form.classList.add('hidden');
      return true;
    }
    // alvo: abrir no trecho em volta de uma mensagem (busca ou citacao); sem ele, nas mais recentes
    function carregar(alvo) {
      return pedir(alvo ? { op: 'mensagens', conversa_id: id, em_torno: alvo } : { op: 'mensagens', conversa_id: id }).then(function (r) {
        if (!vivo()) return;
        info = r; msgs = r.mensagens; versao = r.versao; leituras = r.leituras || []; temAnteriores = r.tem_anteriores; janela = r.tem_posteriores === true; destaque = alvo || null;
        pintarTopo();
        repintar(!alvo);
        if (alvo) mostrar(alvo);
        botaoNovas(false);
        marcarLida();
      }).catch(function (e) {
        if (!vivo()) return;
        if (alvo && e.status === 404) { if (info) erro('Essa mensagem não está mais disponível.'); else return carregar(); return; }
        if (semAcesso(e)) return;
        if (info) return erro('Não foi possível carregar as mensagens. Tente de novo.');
        lista.innerHTML = '<p class="conv-vazio">Não foi possível carregar a conversa. <button type="button" class="conv-recarregar">Tentar de novo</button></p>';
      });
    }
    function mostrar(alvo) {
      var linha = lista.querySelector('.conv-msg[data-id="' + alvo + '"]');
      if (linha) rolagem.scrollTop += linha.getBoundingClientRect().top - rolagem.getBoundingClientRect().top - (rolagem.clientHeight - linha.offsetHeight) / 2;      // so a area das mensagens, nao a pagina
    }
    function irPara(alvo) {
      erro('');
      if (!msgs.some(function (m) { return m.id === alvo; })) return carregar(alvo);
      destaque = alvo;
      repintar();
      mostrar(alvo);
    }
    // Tudo que foi enviado, editado ou apagado depois da ultima versao vista.
    function buscarNovas() {
      if (!info) return carregar();
      if (janela) return Promise.resolve();      // vendo um trecho antigo: `versao` fica parada e as novidades vem ao chegar no fim
      if (buscando) { buscarDeNovo = true; return buscando; }
      function pagina() {
        return pedir({ op: 'mensagens', conversa_id: id, desde_versao: versao }).then(function (r) {
          if (!vivo() || !info) return;
          var ultima = msgs.length ? msgs[msgs.length - 1].id : 0;
          var alheias = r.mensagens.some(function (m) { return m.id > ultima && !m.minha; });
          juntar(r.mensagens);
          versao = r.versao;
          var antes = JSON.stringify(leituras);
          leituras = r.leituras || [];
          receberGrupo(r);
          if (r.encerrada !== info.encerrada) { info.encerrada = r.encerrada; pintarTopo(); }
          if (alheias) est.ultimaNovidade = Date.now();
          if ((r.mensagens.length || JSON.stringify(leituras) !== antes) && !repintar() && alheias) botaoNovas(true);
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
    function carregarSeguintes(botao) {
      botao.disabled = true;
      pedir({ op: 'mensagens', conversa_id: id, depois_de: msgs[msgs.length - 1].id }).then(function (r) {
        if (!vivo() || !janela) return;
        var topo = rolagem.scrollTop;
        janela = false;                           // libera juntar() a receber ids maiores
        juntar(r.mensagens);
        janela = r.tem_posteriores;
        pintarMensagens();
        rolagem.scrollTop = topo;
        botaoNovas(false);
        if (!janela) return buscarNovas();        // o que mudou enquanto o trecho antigo estava aberto
      }).catch(function (e) { if (vivo() && !semAcesso(e)) botao.disabled = false; });
    }
    function marcarLida() {
      if (janela || !info || !msgs.length || document.hidden || !visivel()) return;
      var ultima = msgs[msgs.length - 1].id;
      limparNotificacoes(id);
      if (ultima <= marcadaAte || !(est.contadores[id] || info.tipo === 'processo')) return;
      marcadaAte = ultima;
      pedir({ op: 'lida', conversa_id: id, ate: ultima }).then(function (r) { if (est !== minhaVez) return; soEuMudei(r); if (vivo()) definirContadores(r, true); }).catch(function () { marcadaAte = 0; });
    }

    // ---- escrever
    function ajustarCampo() {
      campo.style.height = 'auto';
      campo.style.height = Math.min(campo.scrollHeight + 2, 150) + 'px';
      var c = el('conv-contagem'), sobra = 4000 - campo.value.length;
      c.classList.toggle('hidden', sobra > 300);
      c.textContent = sobra + (sobra === 1 ? ' caractere restante' : ' caracteres restantes');
      ajustarBotoes();
    }
    function faixa(texto) { el('conv-editando').querySelector('span').textContent = texto || ''; el('conv-editando').classList.toggle('hidden', !texto); }
    function limparEdicao() { if (editando) campo.value = est.rascunhos[id] || ''; editando = null; respondendo = null; faixa(''); ajustarCampo(); }
    function responder(m) {
      limparEdicao();
      respondendo = m;
      faixa('Respondendo a ' + (m.minha ? 'você' : m.autor) + ': ' + m.texto.replace(/\s+/g, ' ').slice(0, 120));
      campo.focus();
    }
    function reagir(m, emoji) {
      var minha = (m.reacoes || []).filter(function (r) { return r.membro_id === euId(); })[0];
      pedir({ op: 'reagir', mensagem_id: m.id, emoji: minha && minha.emoji === emoji ? '' : emoji }).then(function (r) {
        if (!vivo()) return;
        juntar([r.mensagem]); repintar(); mudeiAlgo(r);
      }).catch(function (e) { if (vivo()) erro(mensagemDeErro(e, 'Não foi possível reagir agora. Tente de novo.')); });
    }
    // a pessoa saiu e voltou a esta conversa enquanto a mensagem ainda ia
    function reaberta() { return est === minhaVez && est.conversa && est.conversa !== api && est.conversa.id === id; }
    function falhou(p, texto) {
      if (p.cancelado) return;
      p.falhou = texto;
      if (vivo()) repintar(); else if (reaberta()) est.conversa.repintar();
    }
    // arquivos sobem um de cada vez, sem segurar as mensagens de texto
    function subir(p) {
      if (p.cancelado || est !== minhaVez) throw new Error('cancelado');
      p.feito = 0;
      return pedir({ op: 'preparar_arquivo', conversa_id: id, arquivo: dadosDoArquivo(p.arquivo) }).then(function (r) {
        if (p.cancelado || est !== minhaVez) throw new Error('cancelado');
        return depositar(p, r.arquivo, p.arquivo.blob, function (parte) {
          p.feito = Math.min(parte, .99);
          var aviso = document.querySelector('.conv-msg[data-pedido="' + p.pedido + '"] .conv-andamento');
          if (aviso) aviso.textContent = andamento(p);
        }).then(function () { if (r.miniatura) return depositar(p, r.miniatura, p.arquivo.mini); }).then(function () { p.envio = r.envio; });
      });
    }
    function despachar(p) {
      p.falhou = '';
      repintar(true);
      if (!p.arquivo || p.envio) return mandar(p);
      filaArquivos = filaArquivos.then(function () { return subir(p); }).then(function () { if (!p.cancelado && est === minhaVez) mandar(p); }, function (e) { falhou(p, mensagemDeErro(e, 'Não enviado.')); });
    }
    function mandar(p) {
      // um de cada vez, na ordem em que foram escritas; o mesmo pedido_id impede duplicar no reenvio
      fila = fila.then(function () {
        var corpo = { op: 'enviar', conversa_id: id, texto: p.texto, mencoes: p.mencoes, pedido_id: p.pedido };
        if (p.resposta) corpo.responde_a = p.resposta.id;
        if (p.arquivo) corpo.arquivo = dadosDoArquivo(p.arquivo, p.envio);
        return pedir(corpo);
      }).then(function (r) {
        pendentes.splice(pendentes.indexOf(p), 1);
        if (p.arquivo && p.arquivo.local) {
          if (est === minhaVez && !est.fotos[r.mensagem.id]) est.fotos[r.mensagem.id] = { mini_url: Promise.resolve(p.arquivo.local), mini_url_pronta: p.arquivo.local };      // a foto ja esta aqui
          else URL.revokeObjectURL(p.arquivo.local);
        }
        if (est !== minhaVez) return;
        avisarEquipe(r.mensagem.id);
        mudeiAlgo(r);
        if (!morta && janela) carregar();
        else if (!morta) { juntar([r.mensagem]); repintar(true); } else if (reaberta()) est.conversa.buscarNovas().catch(function () {});
        if (o.aoMudar) o.aoMudar(id, r.mensagem);
      }).catch(function (e) {
        if (e.message === 'arquivo_nao_chegou') p.envio = null;      // tentar de novo sobe o arquivo outra vez
        falhou(p, mensagemDeErro(e, 'Não enviada.'));
      });
    }
    function enviar() {
      var texto = campo.value.trim();
      if (!texto || !info) return;
      fecharSugestoes();
      erro('');
      var mencoes = mencoesDoTexto(texto, podemLer());
      if (editando) {
        var alvo = editando, botao = el('conv-enviar-texto');
        botao.disabled = true;
        pedir({ op: 'editar', mensagem_id: alvo, texto: texto, mencoes: mencoes }).then(function (r) {
          if (!vivo()) return;
          juntar([r.mensagem]); limparEdicao(); repintar(); mudeiAlgo(r);
          if (o.aoMudar) o.aoMudar(id, r.mensagem);
        }).catch(function (e) { if (vivo()) erro(mensagemDeErro(e, 'Não foi possível salvar a edição. Tente de novo.')); }).then(function () { botao.disabled = false; });
        return;
      }
      var p = { pedido: novoPedido(), texto: texto, mencoes: mencoes, falhou: '',
        resposta: respondendo && citacaoLocal(respondendo) };
      respondendo = null;
      faixa('');
      pendentes.push(p);
      campo.value = '';
      delete est.rascunhos[id];
      ajustarCampo();
      despachar(p);
    }

    // ---- anexar e gravar
    function abrirAnexos(abrir) { var c = el('conv-anexos'); c.querySelector('.conv-menu').classList.toggle('hidden', !abrir); el('conv-anexar').setAttribute('aria-expanded', String(!!abrir)); }
    function enviarArquivos(itens, texto) {
      itens.forEach(function (a, i) {
        if (a.classe === 'imagem') a.local = URL.createObjectURL(a.mini || a.blob);
        var p = { pedido: novoPedido(), texto: i ? '' : texto, mencoes: i ? [] : mencoesDoTexto(texto, podemLer()), falhou: '', arquivo: a, resposta: i ? null : respondendo && citacaoLocal(respondendo) };
        pendentes.push(p);
        despachar(p);
      });
      respondendo = null;
      faixa('');
    }
    function citacaoLocal(m) { return { id: m.id, autor: m.autor, minha: m.minha, trecho: m.texto.slice(0, 160), apagada: false }; }
    // mostra o que vai ser enviado, com lugar para a legenda; nada sai do aparelho antes do Enviar
    function escolher(arquivos) {
      arquivos = Array.prototype.slice.call(arquivos);
      if (!arquivos.length || !info || !info.arquivos || info.encerrada) return;
      erro('');
      var prontos = [], j = abrirJanela(arquivos.length > 1 ? 'Enviar arquivos' : 'Enviar arquivo', '<ul class="conv-previa"><li>Preparando…</li></ul>' + (arquivos.length > 10 ? '<p class="aviso-tenant">Vão os 10 primeiros.</p>' : '') +
        '<form><textarea rows="2" maxlength="4000" aria-label="Legenda" placeholder="Legenda (opcional)"></textarea><div class="conv-tarefa-acoes"><button type="submit" class="btn-conexao" disabled>Enviar</button></div></form>');
      var previa = j.el.querySelector('.conv-previa'), botao = j.el.querySelector('.btn-conexao'), legenda = j.el.querySelector('textarea');
      arquivos.slice(0, 10).reduce(function (antes, arq) {
        return antes.then(function () { return prepararArquivo(arq); }).then(function (a) { prontos.push(a); return a; }, function (e) { return { nome: arq.name, erro: / /.test(e.message) ? e.message : 'Não foi possível ler este arquivo.' }; }).then(function (a) {
          if (!prontos.length && !previa.querySelector('[data-item]')) previa.innerHTML = '';
          if (previa.firstChild && !previa.firstChild.hasAttribute('data-item')) previa.innerHTML = '';
          var li = document.createElement('li'), u = a.classe === 'imagem' && URL.createObjectURL(a.mini || a.blob);
          li.setAttribute('data-item', '');
          li.innerHTML = (u ? '<img alt="" src="' + u + '">' : '<span class="conv-doc-tipo" aria-hidden="true">' + esc(extensao(a.nome).toUpperCase().slice(0, 4)) + '</span>') + '<span class="conv-doc-corpo"><b>' + esc(a.nome) + '</b><small' + (a.erro ? ' class="conv-falhou"' : '') + '>' + esc(a.erro || tamanhoTexto(a.blob.size)) + '</small></span>';
          if (u) li.firstChild.onload = function () { URL.revokeObjectURL(u); };
          previa.appendChild(li);
        });
      }, Promise.resolve()).then(function () {
        botao.disabled = !prontos.length;
        if (prontos.length > 1) botao.textContent = 'Enviar ' + prontos.length;
        if (window.matchMedia('(pointer: fine)').matches && legenda.isConnected) legenda.focus();
      });
      legenda.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && window.matchMedia('(pointer: fine)').matches) { ev.preventDefault(); if (!botao.disabled) botao.click(); } });
      j.el.querySelector('form').addEventListener('submit', function (ev) {
        ev.preventDefault();
        var texto = legenda.value.trim();
        j.fechar();
        if (vivo() && info && prontos.length) enviarArquivos(prontos, texto);
      });
    }
    function pintarGravacao() {
      el('conv-gravando').classList.toggle('hidden', !gravacao);
      el('conv-linha').classList.toggle('hidden', !!gravacao);
      if (gravacao) el('conv-gravando-tempo').textContent = minutos((Date.now() - gravacao.inicio) / 1000) + (gravacao.cheia ? ' (limite de 10 minutos)' : '');
    }
    function gravar() {
      if (gravacao) return;
      erro('');
      pararSom();
      var formato = formatoDeGravacao(), botao = el('conv-gravar');
      botao.disabled = true;
      navigator.mediaDevices.getUserMedia({ audio: true }).then(function (fluxo) {
        botao.disabled = false;
        if (!vivo() || !info || gravacao) { fluxo.getTracks().forEach(function (t) { t.stop(); }); return; }
        var g = { fluxo: fluxo, pedacos: [], inicio: Date.now(), rec: new MediaRecorder(fluxo, { mimeType: formato, audioBitsPerSecond: 48000 }) };
        g.rec.addEventListener('dataavailable', function (ev) { if (ev.data && ev.data.size) g.pedacos.push(ev.data); });
        g.rec.start(1000);
        gravacao = g;
        g.timer = setInterval(function () {
          if ((Date.now() - g.inicio) / 1000 >= MAX_GRAVACAO && !g.cheia) { g.cheia = MAX_GRAVACAO; g.rec.stop(); clearInterval(g.timer); }
          registrarUso();
          if (vivo()) pintarGravacao();
        }, 500);
        pintarGravacao();
        el('conv-mandar-audio').focus();
      }).catch(function (e) {
        botao.disabled = false;
        if (vivo()) erro(e.name === 'NotAllowedError' ? 'O microfone está bloqueado. Libere nas permissões do navegador para gravar.' : e.name === 'NotFoundError' ? 'Nenhum microfone encontrado neste aparelho.' : 'Não foi possível gravar agora. Tente de novo.');
      });
    }
    function pararGravacao(enviarDepois) {
      var g = gravacao;
      if (!g) return;
      gravacao = null;
      clearInterval(g.timer);
      var segundos = g.cheia || (Date.now() - g.inicio) / 1000;
      function fim() {
        g.fluxo.getTracks().forEach(function (t) { t.stop(); });
        if (!enviarDepois || !vivo() || !info) return;
        var tipo = (g.rec.mimeType || 'audio/webm').split(';')[0], blob = new Blob(g.pedacos, { type: tipo });
        if (segundos < 1 || !blob.size) return erro('Gravação muito curta.');
        enviarArquivos([{ classe: 'audio', blob: blob, nome: 'Áudio ' + dia(Date.now()).replace(/\//g, '-') + ' ' + hora(Date.now()).replace(':', 'h') + '.' + (/mp4/.test(tipo) ? 'm4a' : /ogg/.test(tipo) ? 'ogg' : 'webm'), duracao: Math.round(segundos) }], '');
      }
      if (g.rec.state === 'inactive') fim(); else { g.rec.addEventListener('stop', fim, { once: true }); g.rec.stop(); }
      if (!morta) { pintarGravacao(); }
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
      if (ev.key === 'Escape' && (editando || respondendo)) { limparEdicao(); return; }
      // com teclado de verdade, Enter envia e Shift+Enter pula linha; no toque, Enter pula linha e o botao envia
      if (ev.key === 'Enter' && !ev.shiftKey && window.matchMedia('(pointer: fine)').matches) { ev.preventDefault(); enviar(); }
    });
    form.addEventListener('submit', function (ev) { ev.preventDefault(); enviar(); });
    el('conv-gravar').addEventListener('click', gravar);
    el('conv-descartar').addEventListener('click', function () { pararGravacao(false); campo.focus(); });
    el('conv-mandar-audio').addEventListener('click', function () { pararGravacao(true); });
    el('conv-anexos').addEventListener('click', function (ev) {
      var b = ev.target.closest('button'), qual = b && b.getAttribute('data-anexo');
      if (!b) return;
      var abrir = !qual && b.getAttribute('aria-expanded') !== 'true';
      api.fecharMenu();
      abrirAnexos(abrir);
      if (qual) el('conv-anexos').querySelector('[data-entrada="' + qual + '"]').click();
    });
    el('conv-anexos').addEventListener('change', function (ev) { escolher(ev.target.files); ev.target.value = ''; });
    el('conv-anexos').addEventListener('keydown', function (ev) { if (ev.key === 'Escape') { abrirAnexos(false); el('conv-anexar').focus(); } });
    // no computador: colar um print ou arrastar o arquivo para a conversa. Texto copiado do Word traz uma imagem junto: vale o texto
    campo.addEventListener('paste', function (ev) {
      var d = ev.clipboardData;
      if (!d || !d.files.length || d.types.indexOf('text/plain') !== -1 || editando || !info || !info.arquivos) return;
      ev.preventDefault();
      escolher(d.files);
    });
    raiz.firstChild.addEventListener('dragover', function (ev) { if (ev.dataTransfer && ev.dataTransfer.types.indexOf('Files') !== -1) ev.preventDefault(); });
    raiz.firstChild.addEventListener('drop', function (ev) { if (ev.dataTransfer && ev.dataTransfer.files.length) { ev.preventDefault(); if (!editando) escolher(ev.dataTransfer.files); } });
    lista.addEventListener('input', function (ev) {
      var caixa = ev.target.closest('.conv-audio');
      if (!caixa) return;
      if (som && som.id === +caixa.getAttribute('data-audio')) { som.audio.currentTime = +ev.target.value; pintarSom(som); } else ev.target.value = 0;
    });
    el('conv-enviar-texto').addEventListener('mousedown', function (ev) { ev.preventDefault(); });      // nao fecha o teclado do celular
    el('conv-sugestoes').addEventListener('mousedown', function (ev) { ev.preventDefault(); var li = ev.target.closest('[data-mencao]'); if (li) mencionar(+li.getAttribute('data-mencao')); });
    el('conv-cancelar').addEventListener('click', limparEdicao);
    el('conv-novas').addEventListener('click', function () { if (janela) carregar(); else irAoFim(); });
    rolagem.addEventListener('scroll', function () { if (noFim()) botaoNovas(false); }, { passive: true });
    el('conv-opcoes').addEventListener('click', function (ev) {
      var b = ev.target.closest('button');
      if (!b) return;
      if (b.hasAttribute('data-grupo')) { abrirOpcoes(false); return b.getAttribute('data-grupo') === 'sair' ? sairDoGrupo() : dadosDoGrupo(); }
      if (b.hasAttribute('data-ajuste')) return ajustar(b.getAttribute('data-ajuste'));
      var abrir = b.getAttribute('aria-expanded') !== 'true';
      api.fecharMenu();
      abrirOpcoes(abrir);
    });
    el('conv-opcoes').addEventListener('keydown', function (ev) { if (ev.key === 'Escape') { abrirOpcoes(false); el('conv-opcoes-botao').focus(); } });
    function abrirEmojis(abrir) { el('conv-emojis').classList.toggle('hidden', !abrir); el('conv-rostos').setAttribute('aria-expanded', String(!!abrir)); }
    el('conv-rostos').addEventListener('click', function () { abrirEmojis(el('conv-emojis').classList.contains('hidden')); });
    el('conv-emojis').addEventListener('click', function (ev) {
      var b = ev.target.closest('button');
      if (!b || campo.value.length + b.textContent.length > 4000) return;
      var antes = campo.value.slice(0, campo.selectionStart) + b.textContent;
      campo.value = antes + campo.value.slice(campo.selectionEnd);
      campo.setSelectionRange(antes.length, antes.length);
      aoDigitar();
    });
    form.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && !el('conv-emojis').classList.contains('hidden')) { ev.stopPropagation(); abrirEmojis(false); campo.focus(); } }, true);
    el('conv-sub').addEventListener('click', function (ev) { if (ev.target.closest('.conv-dados')) dadosDoGrupo(); });
    if (o.aoVoltar) el('conv-voltar').addEventListener('click', o.aoVoltar);

    lista.addEventListener('click', function (ev) {
      var b = ev.target.closest('button'), doc = ev.target.closest('[data-doc]');
      if (doc) {
        var d = msgs.filter(function (x) { return x.id === +doc.getAttribute('data-doc'); })[0];
        if (!d || linkVale(d)) return;
        // link vencido: a aba abre agora, dentro do toque, e recebe o endereco novo em seguida
        ev.preventDefault();
        var aba = window.open('', '_blank');
        if (aba) aba.opener = null;
        links(d).then(function (a) { doc.href = a.url; if (aba) aba.location.replace(a.url); else erro('Toque de novo para abrir o documento.'); }).catch(function () { if (aba) aba.close(); if (vivo()) erro('Não foi possível abrir o documento. Tente de novo.'); });
        return;
      }
      if (!b) return;
      if (b.classList.contains('conv-seguintes')) return carregarSeguintes(b);
      if (b.classList.contains('conv-anteriores')) return carregarAnteriores(b);
      if (b.classList.contains('conv-recarregar')) return carregar();
      var linha = b.closest('.conv-msg'), acao = b.getAttribute('data-acao');
      var p = pendentes.filter(function (x) { return x.pedido === linha.getAttribute('data-pedido'); })[0];
      if (p) { if (acao === 'reenviar') despachar(p); else if (acao === 'descartar') {
        p.cancelado = true;
        if (p.xhr) p.xhr.abort();
        if (p.arquivo && p.arquivo.local) URL.revokeObjectURL(p.arquivo.local);
        pendentes.splice(pendentes.indexOf(p), 1);
        repintar();
      } return; }
      var m = msgs.filter(function (x) { return x.id === +linha.getAttribute('data-id'); })[0];
      if (!m) return;
      if (b.hasAttribute('data-foto')) return abrirFoto(m);
      if (acao === 'tocar') return tocar(m, function (t) { if (vivo()) erro(t); });
      if (acao === 'velocidade') {
        velocidade = velocidade === 1 ? 1.5 : velocidade === 1.5 ? 2 : 1;
        if (som) som.audio.playbackRate = velocidade;
        lista.querySelectorAll('.conv-velocidade').forEach(function (v) { v.textContent = String(velocidade).replace('.', ',') + 'x'; });
        return;
      }
      if (b.hasAttribute('data-citada')) return irPara(+b.getAttribute('data-citada'));
      if (b.classList.contains('conv-mais')) {
        abrirOpcoes(false);
        menuAberto = menuAberto === m.id ? null : m.id;
        repintar();
        var menu = lista.querySelector('.conv-menu');
        if (menu) menu.querySelector('button').focus({ preventScroll: true });
        return;
      }
      menuAberto = null;
      repintar();
      if (b.hasAttribute('data-emoji')) return reagir(m, b.getAttribute('data-emoji'));
      if (acao === 'responder') responder(m);
      else if (acao === 'encaminhar') abrirEncaminhar(m, info);
      else if (acao === 'copiar') navigator.clipboard.writeText(m.texto).catch(function () { if (vivo()) erro('Não foi possível copiar.'); });
      else if (acao === 'baixar') trazer(m, 'url').then(function (u) { salvar(u, m.arquivo.nome); }).catch(function () { if (vivo()) erro('Não foi possível baixar. Tente de novo.'); });
      else if (acao === 'leram') abrirQuemLeu(quemLeu(m, leituras));
      else if (acao === 'editar') {
        limparEdicao();
        editando = m.id;
        faixa('Editando a mensagem');
        campo.value = m.texto;
        ajustarCampo();
        campo.focus();
      } else if (acao === 'apagar') {
        est.op.confirmar('Apagar esta mensagem para todos?', { titulo: 'Apagar mensagem', textoOk: 'Apagar' }).then(function (sim) {
          if (!sim) return;
          return pedir({ op: 'apagar', mensagem_id: m.id }).then(function (r) {
            if (!vivo()) return;
            if (editando === m.id || respondendo && respondendo.id === m.id) limparEdicao();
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
      id: id, visivel: visivel, buscarNovas: buscarNovas, irPara: irPara, marcarLida: marcarLida,
      tudoLido: function () { return !janela && marcadaAte > 0 && msgs.length > 0 && marcadaAte >= msgs[msgs.length - 1].id; },
      manterNoFim: function () { if (document.activeElement === campo) irAoFim(); },
      fecharMenu: function () { abrirOpcoes(false); abrirAnexos(false); if (menuAberto !== null) { menuAberto = null; repintar(); } },
      repintar: function () { if (info) repintar(); },
      focarTitulo: function () { el('conv-titulo').focus({ preventScroll: true }); },
      destruir: function () { morta = true; if (janelaGrupo) janelaGrupo.fechar(); pararGravacao(false); pararSom(); if (vigia) vigia.disconnect(); raiz.innerHTML = ''; }
    };
    ajustarCampo();
    carregar(o.mensagem);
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

  // ---------------------------------------------------------------- encaminhar e quem leu

  function abrirJanela(titulo, conteudo, aoFechar) {
    var overlay = document.createElement('div'), focoAntes = document.activeElement;
    overlay.className = 'modal-overlay';
    overlay.innerHTML = '<div class="modal-drill-caixa conv-janela" role="dialog" aria-modal="true" aria-labelledby="conv-janela-titulo"><div class="modal-drill-cabecalho"><span class="modal-drill-titulo" id="conv-janela-titulo">' +
      esc(titulo) + '</span><button type="button" class="modal-drill-fechar" aria-label="Fechar">✕</button></div><div class="conv-janela-corpo">' + conteudo + '</div></div>';
    function fechar() { document.removeEventListener('keydown', noEsc); overlay.remove(); if (aoFechar) aoFechar(); if (focoAntes && focoAntes.isConnected) focoAntes.focus(); }
    function noEsc(ev) { if (ev.key === 'Escape') fechar(); }
    document.addEventListener('keydown', noEsc);
    overlay.querySelector('.modal-drill-fechar').addEventListener('click', fechar);
    overlay.addEventListener('mousedown', function (ev) { if (ev.target === overlay) fechar(); });
    document.body.appendChild(overlay);
    overlay.querySelector('.modal-drill-fechar').focus();
    return { el: overlay, fechar: fechar };
  }
  function abrirQuemLeu(l) {
    function lista(titulo, quem) { return quem.length ? '<h3>' + titulo + '</h3><ul>' + quem.map(function (p) { return '<li>' + esc(p.nome) + '</li>'; }).join('') + '</ul>' : ''; }
    abrirJanela('Quem leu', lista('Leram', l.leram) + lista('Ainda não leram', l.faltam) || '<p>Ninguém leu ainda.</p>');
  }
  // Marcar pessoas em uma lista: criar grupo (com nome) e adicionar a um grupo. o.enviar(ids, nome) devolve a promessa.
  function escolherPessoas(o) {
    var j = abrirJanela(o.titulo, '<p class="aviso-tenant">' + esc(o.aviso) + '</p><p class="conv-erro hidden" role="alert"></p><form class="conv-nome-grupo">' +
      (o.nome ? '<label for="conv-nome-novo">Nome do grupo</label><input id="conv-nome-novo" maxlength="60" autocomplete="off">' : '') + '<h3>Pessoas</h3><div class="conv-destinos">' +
      o.pessoas.map(function (p) { return '<label><input type="checkbox" value="' + p.id + '"><span>' + esc(p.nome) + '</span></label>'; }).join('') +
      '</div><div class="conv-tarefa-acoes"><button type="submit" class="btn-conexao" disabled>' + o.botao + '</button></div></form>');
    var form = j.el.querySelector('form'), nome = form.querySelector('#conv-nome-novo'), botao = form.querySelector('.btn-conexao'), aviso = j.el.querySelector('.conv-erro'), indo = false;
    function ids() { return Array.prototype.map.call(form.querySelectorAll('input:checked'), function (c) { return +c.value; }); }
    function conferir() { botao.disabled = indo || !ids().length || !!nome && !nome.value.trim(); }
    form.addEventListener('input', conferir);
    form.addEventListener('change', conferir);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (indo || botao.disabled) return;
      indo = true;
      conferir();
      aviso.classList.add('hidden');
      o.enviar(ids(), nome && nome.value.trim()).then(j.fechar).catch(function (e) {
        indo = false;
        conferir();
        aviso.textContent = mensagemDeErro(e, 'Não deu certo agora. Tente de novo.');
        aviso.classList.remove('hidden');
      });
    });
    if (nome) nome.focus();
  }
  var MAX_DESTINOS = 5;
  function abrirEncaminhar(m, info) {
    var minhaVez = est;
    (est.dados ? Promise.resolve() : carregarDados()).then(function () {
      if (est !== minhaVez) return;
      var d = est.dados, comConversa = {}, pedidos = {};
      d.conversas.forEach(function (c) { if (c.membro_id) comConversa[c.membro_id] = true; });
      var destinos = d.conversas.filter(function (c) { return !c.encerrada; }).map(function (c) { return { conversa: c.id, nome: c.tipo === 'processo' && c.cliente ? c.cliente : c.titulo, extra: c.tipo === 'grupo' ? 'Grupo' : c.tipo === 'processo' ? 'Processo' + (c.cliente && c.titulo !== c.cliente ? ' ' + c.titulo : '') : '' }; })
        .concat(d.pessoas.filter(function (p) { return p.id !== d.eu && !comConversa[p.id]; }).map(function (p) { return { pessoa: p.id, nome: p.nome, extra: '' }; }));
      var j = abrirJanela('Encaminhar', '<p class="aviso-tenant">' + (fechada(info.tipo) ? fechada(info.tipo) + '. Quem receber vai ler esta mensagem, com a marca “Encaminhada”.' : 'A mensagem vai com a marca “Encaminhada”, sem dizer de qual conversa veio.') + '</p>' +
        '<p class="conv-erro hidden" role="alert"></p><form><div class="conv-destinos">' + destinos.map(function (x, i) {
          return '<label><input type="checkbox" value="' + i + '"><span>' + esc(x.nome) + (x.extra ? '<small>' + esc(x.extra) + '</small>' : '') + '</span></label>';
        }).join('') + '</div><div class="conv-tarefa-acoes"><button type="submit" class="btn-conexao" disabled>Encaminhar</button></div></form>');
      var form = j.el.querySelector('form'), botao = form.querySelector('.btn-conexao'), aviso = j.el.querySelector('.conv-erro');
      function marcados() { return Array.prototype.slice.call(form.querySelectorAll('input:checked')); }
      form.addEventListener('change', function () {
        var n = marcados().length;
        form.querySelectorAll('input').forEach(function (c) { c.disabled = !c.checked && n >= MAX_DESTINOS; });
        botao.disabled = !n;
        botao.textContent = n > 1 ? 'Encaminhar para ' + n : 'Encaminhar';
      });
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var escolhidos = marcados(), ultimo = null;
        botao.disabled = true;
        aviso.classList.add('hidden');
        // um destino por vez; o que ja foi sai da lista, para "tentar de novo" nao repetir
        escolhidos.reduce(function (antes, caixa) {
          return antes.then(function () {
            var x = destinos[+caixa.value];
            pedidos[caixa.value] = pedidos[caixa.value] || novoPedido();
            return (x.conversa ? Promise.resolve({ conversa_id: x.conversa }) : pedir({ op: 'abrir_direta', membro_id: x.pessoa })).then(function (r) {
              x.conversa = r.conversa_id;
              return pedir({ op: 'enviar', conversa_id: x.conversa, encaminhar_de: m.id, pedido_id: pedidos[caixa.value] });
            }).then(function (r) {
              if (est !== minhaVez) return;
              avisarEquipe(r.mensagem.id);
              mudeiAlgo(r);
              ultimo = x.conversa;
              caixa.checked = false;
              caixa.closest('label').classList.add('hidden');
            });
          });
        }, Promise.resolve()).then(function () {
          j.fechar();
          if (est !== minhaVez) return;
          if (est.pagina) est.pagina.carregarLista().catch(function () {});
          if (est.pagina && escolhidos.length === 1 && !(est.conversa && est.conversa.id === ultimo)) location.hash = '#conversa-' + ultimo;
          else if (est.conversa) est.conversa.buscarNovas().catch(function () {});
        }).catch(function (e) {
          botao.disabled = false;
          aviso.textContent = e.status === 409 && /apagada/.test(e.message) ? 'A mensagem foi apagada.' : e.status === 404 ? 'Esta mensagem ou conversa não está mais disponível.' : 'Não foi possível encaminhar para todos. Tente de novo.';
          aviso.classList.remove('hidden');
        });
      });
    }).catch(function () { est && est.op.avisar('Não foi possível abrir a lista de conversas. Tente de novo.'); });
  }

  // ---------------------------------------------------------------- criar tarefa a partir da mensagem

  function abrirTarefa(m, info, aoCriar) {
    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      '<div class="modal-drill-caixa conv-tarefa-caixa" role="dialog" aria-modal="true" aria-labelledby="conv-tarefa-titulo-janela">' +
        '<div class="modal-drill-cabecalho"><span class="modal-drill-titulo" id="conv-tarefa-titulo-janela">Criar tarefa</span><button type="button" class="modal-drill-fechar" aria-label="Fechar">✕</button></div>' +
        '<form class="conv-tarefa-form">' +
          '<p class="aviso-tenant">' + (fechada(info.tipo) ? fechada(info.tipo) + ', mas a tarefa não: ela aparece ' : 'A tarefa aparece ') +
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
        '<div class="conversas-lista" aria-label="Lista de conversas"><div class="conversas-cabeca"><h1 class="conversas-titulo">Conversas</h1><button type="button" class="conversas-novo-grupo">Novo grupo</button></div><div class="conversas-busca"><input type="search" maxlength="100" placeholder="Buscar nas conversas" aria-label="Buscar conversa ou mensagem"></div><div class="conversas-itens"><p class="conv-vazio">Carregando…</p></div></div>' +
        '<div class="conversas-lado"><p class="conv-vazio conversas-escolha">Escolha uma conversa ao lado.</p></div>' +
      '</div>';
    var caixa = raiz.firstChild, itens = raiz.querySelector('.conversas-itens'), lado = raiz.querySelector('.conversas-lado'), veioDaLista = false, eu = est;
    var campoBusca = raiz.querySelector('input'), busca = { termo: '', achadas: null, timer: null, falhou: false }, abrirEm = null;
    var rolagemLista = 0;
    function idDoEndereco() { var m = /^#conversa-(\d+)$/.exec(location.hash); return m ? +m[1] : null; }

    function item(c) {
      var n = est.contadores[c.id] || 0, u = c.ultima;
      var nome = c.tipo === 'processo' && c.cliente ? c.cliente : c.titulo;
      var trecho = !u ? 'Nenhuma mensagem ainda' : u.apagada ? 'Mensagem apagada' : u.evento ? textoEvento(u, u.trecho) : (u.minha ? 'Você: ' : c.tipo === 'direta' ? '' : u.autor + ': ') + u.trecho;
      return '<li><a class="conversas-item' + (est.conversa && est.conversa.id === c.id ? ' ativo' : '') + (n ? ' tem-nova' : '') + '" href="#conversa-' + c.id + '"' + (est.conversa && est.conversa.id === c.id ? ' aria-current="true"' : '') + '>' +
        '<span class="conversas-avatar">' + (c.tipo === 'direta' ? esc(iniciais(nome)) : SVG[c.tipo]) + '</span>' +
        '<span class="conversas-corpo"><span class="conversas-nome">' + esc(nome) + '</span>' + (c.tipo === 'processo' && c.titulo !== nome ? '<span class="conversas-numero">' + esc(c.titulo) + '</span>' : '') +
        '<span class="conversas-trecho">' + esc(trecho) + '</span></span>' +
        '<span class="conversas-fim">' + (c.fixada || c.silenciada ? '<span class="conversas-marcas">' + (c.fixada ? '<span role="img" aria-label="Fixada">' + SVG.fixada + '</span>' : '') + (c.silenciada ? '<span role="img" aria-label="Silenciada">' + SVG.silenciada + '</span>' : '') + '</span>' : '') + (u ? '<time>' + (dia(u.criada_em) === dia(Date.now()) ? hora(u.criada_em) : dia(u.criada_em).slice(0, 5)) + '</time>' : '') +
        (n ? '<span class="conversas-selo' + (c.silenciada ? ' quieto' : '') + '" aria-label="' + n + (n === 1 ? ' não lida' : ' não lidas') + '">' + (n > 99 ? '99+' : n) + '</span>' : '') + '</span></a></li>';
    }
    // resultado da busca: so vive na memoria desta pagina
    function htmlBusca(d) {
      if (busca.termo.length < 2) return '';
      var nomes = {};
      d.conversas.forEach(function (c) { nomes[c.id] = c.tipo === 'processo' && c.cliente ? c.cliente : c.titulo; });
      return '<h2 class="conversas-grupo">Mensagens</h2>' + (busca.falhou ? '<p class="conv-vazio">Não foi possível buscar agora. Tente de novo.</p>' : !busca.achadas ? '<p class="conv-vazio">Buscando…</p>' :
        !busca.achadas.mensagens.length ? '<p class="conv-vazio">Nenhuma mensagem encontrada.</p>' : '<ul>' + busca.achadas.mensagens.map(function (m) {
          return '<li><a class="conversas-item conversas-achada" href="#conversa-' + m.conversa_id + '" data-mensagem="' + m.id + '"><span class="conversas-corpo"><span class="conversas-nome">' + esc(nomes[m.conversa_id] || 'Conversa') + '</span>' +
            '<span class="conversas-trecho">' + esc((m.minha ? 'Você' : m.autor) + ': ' + m.trecho) + '</span></span><span class="conversas-fim"><time>' + dia(m.criada_em).slice(0, 5) + '</time></span></a></li>';
        }).join('') + '</ul>' + (busca.achadas.mais ? '<p class="conv-vazio">Mostrando as 50 mais recentes. Escreva mais para achar as outras.</p>' : ''));
    }
    function buscar() {
      var termo = busca.termo;
      busca.falhou = false;
      pagina.pintarLista();
      pedir({ op: 'buscar', termo: termo }).then(function (r) { if (eu === est && busca.termo === termo) { busca.achadas = r; pagina.pintarLista(); } })
        .catch(function () { if (eu === est && busca.termo === termo) { busca.falhou = true; pagina.pintarLista(); } });
    }
    campoBusca.addEventListener('input', function () {
      var termo = campoBusca.value.trim().replace(/\s+/g, ' ');
      if (termo === busca.termo) return;
      clearTimeout(busca.timer);
      busca.termo = termo; busca.achadas = null; busca.falhou = false;
      if (termo.length >= 2) busca.timer = setTimeout(buscar, 600);       // espera a pessoa parar de digitar: cada busca vai ao banco
      pagina.pintarLista();
    });
    var pagina = {
      pintarLista: function () {
        var d = est.dados;
        if (!d) return;
        var comConversa = {};
        d.conversas.forEach(function (c) { if (c.membro_id) comConversa[c.membro_id] = true; });
        var livres = d.pessoas.filter(function (p) { return p.id !== d.eu && !comConversa[p.id]; });
        var t = semAcento(busca.termo), combina = function (s) { return !t || semAcento(s).indexOf(t) !== -1; };
        var achadas = d.conversas.filter(function (c) { return combina(c.titulo + ' ' + (c.cliente || '')); });
        livres = livres.filter(function (p) { return combina(p.nome); });
        itens.innerHTML = (achadas.length ? '<ul>' + achadas.map(item).join('') + '</ul>' : t && !livres.length ? '<p class="conv-vazio">Nenhuma conversa com esse nome.</p>' : '') +
          (livres.length ? '<h2 class="conversas-grupo">Começar conversa direta</h2><ul>' + livres.map(function (p) {
            return '<li><button type="button" class="conversas-item" data-pessoa="' + p.id + '"><span class="conversas-avatar">' + esc(iniciais(p.nome)) + '</span><span class="conversas-corpo"><span class="conversas-nome">' + esc(p.nome) + '</span></span></button></li>';
          }).join('') + '</ul>' : '') + htmlBusca(d);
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
        var estava = caixa.classList.contains('tem-conversa');
        if (id && !estava) rolagemLista = window.scrollY;
        if (!id && lado.contains(document.activeElement)) document.activeElement.blur();      // fecha o teclado antes de a conversa sumir
        caixa.classList.toggle('tem-conversa', !!id);
        document.documentElement.classList.toggle('conversa-tela-cheia', !!id);
        if (!id && estava) window.scrollTo({ top: rolagemLista, behavior: 'instant' });      // no celular a lista tinha saido da tela
        if (!id) { fecharConversa(); lado.innerHTML = '<p class="conv-vazio conversas-escolha">Escolha uma conversa ao lado.</p>'; realinharTela(); }
        else if (!est.conversa || est.conversa.id !== id) {
          abrirConversa(lado, { id: id, mensagem: abrirEm, aoVoltar: function () { if (veioDaLista) history.back(); else location.hash = ''; veioDaLista = false; }, aoMudar: aoMudar }).focarTitulo();
        } else if (abrirEm) est.conversa.irPara(abrirEm);
        abrirEm = null;
        pagina.pintarLista();
      }
    };
    // minha propria mensagem: atualiza a lista aqui mesmo, sem ir ao servidor
    function aoMudar(id, m) {
      var d = est.dados, c = d && d.conversas.filter(function (x) { return x.id === id; })[0];
      if (!c) { pagina.carregarLista().catch(function () {}); return; }
      if (c.ultima && m.id < c.ultima.id) return;
      c.ultima = { id: m.id, trecho: m.apagada ? null : m.texto.slice(0, 120), apagada: m.apagada, autor: m.autor, minha: true, criada_em: m.criada_em };
      d.conversas.sort(function (a, b) { return !!b.fixada - !!a.fixada || (a.fixada ? 0 : (b.tipo === 'geral') - (a.tipo === 'geral') || (b.ultima ? b.ultima.id : 0) - (a.ultima ? a.ultima.id : 0)); });
      pagina.pintarLista();
    }
    caixa.addEventListener('focusout', realinharTela);
    raiz.querySelector('.conversas-novo-grupo').addEventListener('click', function () {
      var d = est.dados, pedido = novoPedido();      // o mesmo pedido em "tentar de novo" nao cria dois grupos
      if (!d) return;
      escolherPessoas({ titulo: 'Novo grupo', nome: true, botao: 'Criar grupo', pessoas: d.pessoas.filter(function (p) { return p.id !== d.eu; }),
        aviso: 'Só quem estiver no grupo lê as mensagens. O administrador do escritório não tem acesso se não participar. Você administra o grupo.',
        enviar: function (ids, nome) {
          return pedir({ op: 'criar_grupo', nome: nome, pessoas: ids, pedido_id: pedido }).then(function (r) {
            if (eu !== est) return;
            mudeiAlgo(r);
            pagina.carregarLista().catch(function () {});
            veioDaLista = !idDoEndereco();
            location.hash = '#conversa-' + r.conversa_id;
          });
        } });
    });
    itens.addEventListener('click', function (ev) {
      var a = ev.target.closest('a');
      if (a) {
        veioDaLista = !idDoEndereco();
        abrirEm = +a.getAttribute('data-mensagem') || null;
        if (abrirEm && a.getAttribute('href') === location.hash) { ev.preventDefault(); pagina.seguirEndereco(); }      // ja aberta: o endereco nao muda
        return;
      }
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
      Object.keys(est.pendentes).forEach(function (k) { est.pendentes[k].forEach(function (p) { p.cancelado = true; if (p.xhr) p.xhr.abort(); if (p.arquivo && p.arquivo.local) URL.revokeObjectURL(p.arquivo.local); }); });
      Object.keys(est.fotos).forEach(function (k) { soltar(est, k); });
      document.querySelectorAll('.conv-visor, .modal-overlay:has(.conv-janela)').forEach(function (el) { el.remove(); });
      limparNotificacoes();
      document.querySelectorAll('#conversas-raiz, #procficha-conversa').forEach(function (el) { el.innerHTML = ''; });
      document.documentElement.classList.remove('conversa-tela-cheia');
      est.disponivel = false; est.contadores = {};
      pintar();
      est = null;
    }
  };
})();
