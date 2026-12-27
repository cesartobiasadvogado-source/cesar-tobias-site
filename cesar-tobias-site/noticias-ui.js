/* Aba "Notícias": destaques e lista das notícias do direito, lidas de /api/noticias.
   O clique abre a matéria original. "Salvar" guarda neste navegador (como as pesquisas salvas da Jurisprudência);
   "Levar para Conteúdo" cria uma ideia na aba Conteúdo e só aparece para quem tem a permissão de marketing. Quem diz se a
   notícia já foi levada é a própria lista de Conteúdo: excluir lá libera o botão aqui. O navegador só guarda o número da ideia.
   O texto vem de fora: tudo passa por esc() e o link só entra se for https. */
(function () {
  'use strict';
  var CHAVE_SALVAS = 'noticias_salvas', CHAVE_LEVADAS = 'noticias_levadas', MAX_SALVAS = 200;
  var ABAS = [['previdenciario', 'Previdenciário'], ['trabalhista', 'Trabalhista'], ['todas', 'Todas'], ['salvas', 'Salvas']];
  var NOME_AREA = { previdenciario: 'Previdenciário', trabalhista: 'Trabalhista' };
  var FONTES = [['agenciabrasil', 'Agência Brasil'], ['camara', 'Câmara dos Deputados'], ['cnj', 'CNJ'], ['conjur', 'ConJur'], ['ibdp', 'IBDP'],
    ['inss', 'INSS'], ['previdencia', 'Ministério da Previdência'], ['trabalho', 'Ministério do Trabalho'], ['senado', 'Senado Federal'],
    ['stj', 'STJ'], ['trt8', 'TRT8'], ['tst', 'TST']];
  var opcoes = {}, raiz = null, pedido = 0;
  var estado = { aba: 'previdenciario', q: '', fonte: '', periodo: '90', pagina: 1, itens: [], destaques: [], fontes: [], temMais: false,
    conteudos: null, conteudosCompletos: false, ocupadas: {} }, mudancas = 0;

  function esc(v) {
    return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function linkSeguro(v) { return /^https:\/\/[^\s"'<>\\`]+$/.test(String(v || '')) ? String(v) : null; }
  function pegar(id) { return raiz.querySelector('#' + id); }

  function lerGuardado(chave) {
    try { var v = JSON.parse(localStorage.getItem(chave) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
  }
  function guardar(chave, v) {
    try { localStorage.setItem(chave, JSON.stringify(v)); return true; } catch (e) { return false; }
  }
  function salvas() {
    return lerGuardado(CHAVE_SALVAS).filter(function (n) { return n && typeof n === 'object' && linkSeguro(n.link) && n.titulo; });
  }
  function estaSalva(n) { return salvas().some(function (s) { return s.link === n.link; }); }
  function alternarSalva(n) {
    var lista = salvas(), ficam = lista.filter(function (s) { return s.link !== n.link; });
    var salvou = ficam.length === lista.length;
    if (salvou) {
      if (lista.length >= MAX_SALVAS) return 'Você já tem ' + MAX_SALVAS + ' notícias salvas. Tire alguma para salvar outra.';
      ficam.unshift({ titulo: n.titulo, resumo: n.resumo, link: n.link, fonte: n.fonte, fontes: n.fontes, areas: n.areas,
        prioridade: n.prioridade, motivo: n.motivo, publicado_em: n.publicado_em, tem_hora: n.tem_hora });
    }
    if (!guardar(CHAVE_SALVAS, ficam)) return 'Este navegador não deixou salvar a notícia.';
    return salvou ? 'Notícia salva neste navegador.' : 'Notícia retirada das salvas.';
  }

  // Versões antigas guardavam só o link, sem o número da ideia.
  function levadas() {
    return lerGuardado(CHAVE_LEVADAS).map(function (v) { return typeof v === 'string' ? { link: v } : v; })
      .filter(function (v) { return v && typeof v === 'object' && linkSeguro(v.link); });
  }
  function temLink(c, link) { return String(c.roteiro || '').split(/\s+/).indexOf(link) !== -1; }
  function tituloDaIdeia(n) { return String(n.titulo).slice(0, 200).trim(); }

  // A ideia criada a partir da notícia, ou null. Sem a lista de Conteúdo (ainda carregando ou fora do ar), vale o que o navegador lembra.
  function ideiaLevada(n) {
    var local = levadas().find(function (v) { return v.link === n.link; });
    var lista = estado.conteudos || [];
    return (local && local.id && lista.find(function (c) { return String(c.id) === String(local.id); })) ||
      lista.find(function (c) { return temLink(c, n.link); }) ||
      // "Virar roteiro" troca o texto e pode tirar o link; o título continua
      lista.find(function (c) { return String(c.titulo || '').trim() === tituloDaIdeia(n); }) ||
      (local && !(estado.conteudos && estado.conteudosCompletos) ? { id: local.id || null } : null);
  }

  function lembrarLevada(link, id) {
    guardar(CHAVE_LEVADAS, (id === undefined ? [] : [{ link: link, id: id }])
      .concat(levadas().filter(function (v) { return v.link !== link; })).slice(0, 500));
  }

  function conferirConteudo() {
    if (!opcoes.conteudo) return Promise.resolve();
    var antes = mudancas;
    return opcoes.conteudo.listar().then(function (r) {
      if (antes !== mudancas) return conferirConteudo(); // levou ou desfez no meio: esta lista já está velha
      estado.conteudos = r.conteudos || []; estado.conteudosCompletos = !!r.completa;
      if (r.completa) {
        guardar(CHAVE_LEVADAS, levadas().filter(function (v) {
          return estado.conteudos.some(function (c) { return (v.id && String(c.id) === String(v.id)) || temLink(c, v.link); });
        }));
      }
      marcarTodas();
    });
  }

  // "2026-12-24T10:06" (já no horário de Belém) -> "Hoje, 10h06", "Ontem", "22/12/2026"
  function dataLegivel(v, temHora, agora) {
    var m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(v || ''));
    if (!m) return '';
    var hoje = new Date((agora || Date.now()) - 3 * 3600 * 1000);
    var dias = Math.round((Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth(), hoje.getUTCDate()) - Date.UTC(+m[1], +m[2] - 1, +m[3])) / 86400000);
    var dia = dias === 0 ? 'Hoje' : dias === 1 ? 'Ontem' : m[3] + '/' + m[2] + '/' + m[1];
    return dia + (temHora && dias <= 1 ? ', ' + m[4] + 'h' + m[5] : '');
  }

  function etiqueta(n) { return n.prioridade >= 3 && n.motivo ? '<span class="chip warn">' + esc(n.motivo) + '</span>' : ''; }

  function htmlNoticia(n, destaque) {
    var link = linkSeguro(n.link);
    if (!link) return '';
    var salva = estaSalva(n);
    var areas = (n.areas || []).map(function (a) { return NOME_AREA[a]; }).filter(Boolean).join(' e ') || 'Outras áreas';
    var fontes = (n.fontes || []).length;
    var chips = etiqueta(n) + (fontes > 1 ? '<span class="chip neutral">Saiu em ' + fontes + ' fontes</span>' : '');
    return '<article class="panel nt-item' + (destaque ? ' nt-destaque' : '') + '" data-link="' + esc(link) + '">' +
      (chips ? '<div class="nt-chips">' + chips + '</div>' : '') +
      '<h3 class="nt-titulo"><a href="' + esc(link) + '" target="_blank" rel="noopener noreferrer">' + esc(n.titulo) + '</a></h3>' +
      (n.resumo ? '<p class="nt-resumo">' + esc(n.resumo) + '</p>' : '') +
      '<p class="nt-meta">' + [esc(n.fonte), esc(dataLegivel(n.publicado_em, n.tem_hora)), esc(areas)].filter(Boolean).join(' · ') + '</p>' +
      '<div class="nt-acoes">' +
        '<button type="button" class="nt-botao nt-salvar" aria-pressed="' + (salva ? 'true' : 'false') + '">' + (salva ? 'Salva ✓' : 'Salvar') + '</button>' +
        (opcoes.conteudo ? '<span class="nt-conteudo">' + htmlConteudo(n) + '</span>' : '') +
      '</div></article>';
  }

  function htmlConteudo(n) {
    var ocupada = estado.ocupadas[n.link], ideia = ideiaLevada(n);
    if (ocupada) return '<button type="button" class="nt-botao" disabled>' + esc(ocupada) + '</button>';
    if (!ideia) return '<button type="button" class="nt-botao nt-levar">Levar para Conteúdo</button>';
    // Depois que sai de Ideias (já tem roteiro ou vídeo), só se apaga pela aba Conteúdo.
    return '<button type="button" class="nt-botao" disabled>Já está em Conteúdo</button>' +
      (ideia.id && (!ideia.status || ideia.status === 'ideia') ? '<button type="button" class="nt-botao nt-desfazer" aria-label="Desfazer: tirar de Conteúdo">Desfazer</button>' : '');
  }

  // Só o administrador vê: fontes que falharam na última coleta e coleta parada.
  function htmlSituacao() {
    if (!opcoes.admin || !estado.fontes.length) return '';
    var fora = estado.fontes.filter(function (f) { return f.erro; });
    var parada = estado.fontes.every(function (f) { return f.atrasada; });
    if (!fora.length && !parada) return '';
    var texto = parada ? 'A coleta não roda desde ' + dataLegivel(estado.fontes[0].ultima_tentativa, true).toLowerCase() + '. '
      : '';
    if (fora.length) texto += fora.length === 1 ? 'Uma fonte falhou na última coleta.' : fora.length + ' fontes falharam na última coleta.';
    return '<details class="panel nt-situacao"><summary>' + esc(texto.trim()) + (fora.length ? ' Ver detalhes' : '') + '</summary><ul>' + fora.map(function (f) {
      return '<li><strong>' + esc(f.nome) + '</strong> (' + esc(f.fonte) + '): ' + esc(f.erro) + '. ' +
        (f.falhas_seguidas > 1 ? esc(f.falhas_seguidas) + ' falhas seguidas. ' : '') +
        (f.ultima_ok ? 'Última leitura certa: ' + esc(dataLegivel(f.ultima_ok, true)) + '.' : 'Nunca foi lida com sucesso.') + '</li>';
    }).join('') + '</ul><p class="nt-meta">Este aviso só aparece para o administrador.</p></details>';
  }

  function semAcento(v) { return String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }

  function vazio(texto) { return '<div class="empty-state"><div class="msg">' + esc(texto) + '</div></div>'; }

  function desenhar() {
    var corpo;
    if (estado.aba === 'salvas') {
      var termo = semAcento(estado.q), todas = salvas();
      var itens = todas.filter(function (n) { return !termo || semAcento(n.titulo + ' ' + n.resumo).indexOf(termo) !== -1; });
      corpo = '<p class="nt-meta">Guardadas só neste navegador.</p>' + (itens.length ? itens.map(function (n) { return htmlNoticia(n); }).join('')
        : vazio(todas.length ? 'Nenhuma notícia salva com essas palavras.' : 'Nenhuma notícia salva. Use o botão Salvar em qualquer notícia.'));
    } else {
      corpo = htmlSituacao() +
        (estado.destaques.length ? '<h2 class="nt-secao">Destaques da semana</h2><div class="nt-destaques">' +
          estado.destaques.map(function (n) { return htmlNoticia(n, true); }).join('') + '</div><h2 class="nt-secao">Mais recentes</h2>' : '') +
        (estado.itens.length ? estado.itens.map(function (n) { return htmlNoticia(n); }).join('')
          : vazio(estado.q || estado.fonte || estado.periodo !== '90' ? 'Nenhuma notícia com esses filtros.' : 'Ainda não há notícias nesta área.')) +
        (estado.temMais ? '<button type="button" class="nt-botao nt-mais" id="nt-mais">Mostrar mais notícias</button>' : '');
    }
    pegar('nt-corpo').innerHTML = corpo;
    desenharAbas();
  }

  function desenharAbas() {
    var n = salvas().length;
    pegar('nt-abas').innerHTML = ABAS.map(function (a) {
      return '<button type="button" class="nt-aba" data-aba="' + a[0] + '" aria-pressed="' + (estado.aba === a[0] ? 'true' : 'false') + '">' +
        esc(a[1]) + (a[0] === 'salvas' && n ? ' (' + n + ')' : '') + '</button>';
    }).join('');
    // Nas salvas, só a busca por palavra faz sentido.
    pegar('nt-filtros').hidden = estado.aba === 'salvas';
  }

  function avisar(texto) { pegar('nt-aviso').textContent = texto || ''; }

  function carregar(mais) {
    avisar('');
    if (estado.aba === 'salvas') { pedido++; desenhar(); return Promise.resolve(); }
    var meu = ++pedido, pagina = mais ? estado.pagina + 1 : 1;
    if (mais) { var b = pegar('nt-mais'); if (b) { b.disabled = true; b.textContent = 'Carregando…'; } }
    else { desenharAbas(); pegar('nt-corpo').innerHTML = '<p class="nt-meta" role="status">Carregando notícias…</p>'; }
    var params = new URLSearchParams({ area: estado.aba, periodo: estado.periodo, pagina: String(pagina) });
    if (estado.q) params.set('q', estado.q);
    if (estado.fonte) params.set('fonte', estado.fonte);
    return fetch('/api/noticias?' + params.toString(), { headers: { Authorization: 'Bearer ' + (sessionStorage.getItem('painel_token') || '') } })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) {
          if (!r.ok) throw new Error(d.erro || 'Não foi possível carregar as notícias agora.');
          return d;
        });
      })
      .then(function (d) {
        if (meu !== pedido) return; // o usuário já trocou o filtro
        if (mais) {
          // uma coleta entre as duas páginas empurra a lista: não repete a que já está na tela
          var vistos = {};
          estado.itens.forEach(function (n) { vistos[n.link] = 1; });
          estado.itens = estado.itens.concat((d.resultados || []).filter(function (n) { return !vistos[n.link]; }));
        } else {
          estado.itens = d.resultados || []; estado.destaques = d.destaques || []; estado.fontes = d.fontes || [];
        }
        estado.pagina = pagina; estado.temMais = !!d.tem_mais;
        desenhar();
      })
      .catch(function (e) {
        if (meu !== pedido) return;
        var texto = e && e.name !== 'TypeError' && e.message ? e.message : 'Sem conexão. Confira a internet e tente de novo.';
        if (mais) { desenhar(); avisar(texto); return; }
        pegar('nt-corpo').innerHTML = vazio(texto) + '<button type="button" class="nt-botao nt-mais" id="nt-tentar">Tentar de novo</button>';
      });
  }

  function noticiaDoLink(link) {
    return estado.itens.concat(estado.destaques, salvas()).find(function (n) { return n.link === link; });
  }

  function ideiaDaNoticia(n) {
    var data = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(n.publicado_em || ''));
    // O link vai no roteiro porque é o campo que a aba Conteúdo mostra ao abrir a ideia.
    return { titulo: String(n.titulo).slice(0, 200), status: 'ideia', formato: 'fala_camera',
      roteiro: 'Notícia: ' + n.titulo + '\nFonte: ' + n.fonte + (data ? ' (' + data[3] + '/' + data[2] + '/' + data[1] + ')' : '') + '\n' + n.link };
  }

  function aoClicar(ev) {
    var alvo = ev.target, botao = alvo.closest('button');
    if (!botao) return;
    if (botao.id === 'nt-mais') { carregar(true); return; }
    if (botao.id === 'nt-tentar') { carregar(); return; }
    var aba = botao.getAttribute('data-aba');
    if (aba) { if (aba !== estado.aba) { estado.aba = aba; carregar(); } return; }
    var cartao = botao.closest('.nt-item'), n = cartao && noticiaDoLink(cartao.getAttribute('data-link'));
    if (!n) return;
    if (botao.classList.contains('nt-salvar')) {
      var texto = alternarSalva(n);
      if (estado.aba === 'salvas') desenhar(); else { marcarBotoes(n); desenharAbas(); }
      avisar(texto);
    } else if (botao.classList.contains('nt-levar')) {
      levar(n);
    } else if (botao.classList.contains('nt-desfazer')) {
      desfazer(n);
    }
  }

  function ocupar(n, texto) {
    avisar('');
    if (texto) estado.ocupadas[n.link] = texto; else delete estado.ocupadas[n.link];
    marcarBotoes(n);
  }
  function terminar(n, texto) { ocupar(n, null); avisar(texto); }

  function levar(n) {
    var ideia = ideiaDaNoticia(n);
    mudancas++; ocupar(n, 'Levando…');
    return opcoes.conteudo.criar(ideia).then(function (r) {
      mudancas++;
      var id = (r && r.id) || null;
      lembrarLevada(n.link, id);
      if (estado.conteudos) estado.conteudos.push(Object.assign({ id: id }, ideia));
      terminar(n, 'Ideia criada na aba Conteúdo, com o link da notícia no roteiro.');
    }).catch(function (e) { terminar(n, (e && e.message) || 'Não foi possível levar para Conteúdo agora.'); });
  }

  // Confere a ideia de novo antes de apagar: ela pode ter sido mudada ou excluída em outra aba ou por outra pessoa.
  function desfazer(n) {
    ocupar(n, 'Desfazendo…');
    return conferirConteudo().then(function () {
      var c = ideiaLevada(n);
      if (!c || !c.id) return 'Essa ideia já não estava em Conteúdo.';
      if (c.status !== 'ideia') return 'Essa ideia já avançou em Conteúdo. Para apagar, use Excluir na aba Conteúdo.';
      var original = ideiaDaNoticia(n);
      var mexida = String(c.roteiro || '').trim() !== original.roteiro.trim() || String(c.titulo || '').trim() !== tituloDaIdeia(n) ||
        !!(c.observacao || c.data_gravar || c.data_postagem);
      return Promise.resolve(!mexida || opcoes.conteudo.confirmar('Essa ideia foi alterada em Conteúdo. Se desfizer, ela será excluída com as alterações.')).then(function (ok) {
        if (!ok) return '';
        mudancas++;
        return opcoes.conteudo.excluir(c.id).then(function () {
          mudancas++;
          lembrarLevada(n.link);
          estado.conteudos = estado.conteudos.filter(function (x) { return x !== c; });
          return 'Ideia retirada de Conteúdo.';
        });
      });
    }).then(function (texto) { terminar(n, texto); }, function (e) {
      terminar(n, (e && e.name !== 'TypeError' && e.message) || 'Não foi possível desfazer agora. Tente de novo.');
    });
  }

  // A mesma notícia pode estar nos destaques e na lista: atualiza os dois cartões sem redesenhar nem perder o lugar.
  function marcarBotoes(n) {
    var salva = estaSalva(n);
    raiz.querySelectorAll('.nt-item').forEach(function (c) {
      if (c.getAttribute('data-link') !== n.link) return;
      var s = c.querySelector('.nt-salvar'), l = c.querySelector('.nt-conteudo');
      s.textContent = salva ? 'Salva ✓' : 'Salvar'; s.setAttribute('aria-pressed', salva ? 'true' : 'false');
      if (l) {
        var html = htmlConteudo(n);
        if (l.getAttribute('data-html') !== html) { l.innerHTML = html; l.setAttribute('data-html', html); }
      }
    });
  }
  function marcarTodas() {
    var vistos = {};
    raiz.querySelectorAll('.nt-item').forEach(function (c) {
      var link = c.getAttribute('data-link'), n = !vistos[link] && noticiaDoLink(link);
      vistos[link] = 1;
      if (n) marcarBotoes(n);
    });
  }

  function montar(alvo, opc) {
    raiz = alvo; opcoes = opc || {};
    raiz.innerHTML = '<div class="nt">' +
      '<div class="nt-abas" id="nt-abas" role="group" aria-label="Área das notícias"></div>' +
      '<form class="nt-busca" id="nt-form" role="search">' +
        '<div class="nt-linha"><input type="search" class="nt-campo" id="nt-q" maxlength="200" aria-label="Buscar nas notícias" placeholder="Buscar nas notícias" autocomplete="off">' +
        '<button type="submit" class="nt-buscar">Buscar</button></div>' +
        '<div class="nt-filtros" id="nt-filtros">' +
          '<label>Fonte <select id="nt-fonte"><option value="">Todas</option>' + FONTES.map(function (f) { return '<option value="' + f[0] + '">' + f[1] + '</option>'; }).join('') + '</select></label>' +
          '<label>Período <select id="nt-periodo"><option value="90">Últimos 90 dias</option><option value="30">Últimos 30 dias</option><option value="7">Últimos 7 dias</option><option value="1">Últimas 24 horas</option></select></label>' +
        '</div></form>' +
      '<p class="nt-aviso" id="nt-aviso" role="status" aria-live="polite"></p>' +
      '<div class="nt-corpo" id="nt-corpo"></div></div>';
    raiz.addEventListener('click', aoClicar);
    pegar('nt-form').addEventListener('submit', function (ev) { ev.preventDefault(); estado.q = pegar('nt-q').value.trim(); carregar(); });
    // o X do campo de busca limpa a pesquisa na hora
    pegar('nt-q').addEventListener('input', function () { if (!pegar('nt-q').value && estado.q) { estado.q = ''; carregar(); } });
    pegar('nt-fonte').addEventListener('change', function () { estado.fonte = pegar('nt-fonte').value; carregar(); });
    pegar('nt-periodo').addEventListener('change', function () { estado.periodo = pegar('nt-periodo').value; carregar(); });
    if (opcoes.conteudo) {
      var conferir = function () { conferirConteudo().catch(function () { /* fica valendo o que o navegador lembra */ }); };
      conferir();
      // voltou para esta tela depois de mexer em Conteúdo (outra aba do navegador ou botão Voltar)
      document.addEventListener('visibilitychange', function () { if (!document.hidden) conferir(); });
      window.addEventListener('pageshow', function (ev) { if (ev.persisted) conferir(); });
    }
    return carregar();
  }

  window.NoticiasUI = { montar: montar, _interno: { estado: estado, esc: esc, dataLegivel: dataLegivel, htmlNoticia: htmlNoticia, htmlSituacao: htmlSituacao,
    alternarSalva: alternarSalva, salvas: salvas, ideiaDaNoticia: ideiaDaNoticia,
    levar: levar, desfazer: desfazer, conferirConteudo: conferirConteudo, opcoes: function (o, alvo) { opcoes = o; if (alvo) raiz = alvo; } } };
})();
