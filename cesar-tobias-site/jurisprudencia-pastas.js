/* Pastas de jurisprudencia do escritorio (aba Jurisprudencia).
   O advogado marca julgados na lista e salva numa pasta por area ("Consumidor", "Previdenciario"...). As pastas ficam
   na conta do escritorio (banco da VERO, pela Lambda: acao juris_pastas do /api/painel) e valem em qualquer aparelho.
   Cada julgado guardado leva uma copia dos dados para mostrar e citar, porque os julgados moram em outro banco.
   Sem as pastas no ar (Lambda ainda sem a rota), o painel so avisa e o resto da aba continua igual. */
(function () {
  'use strict';

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function token() { try { return sessionStorage.getItem('painel_token') || ''; } catch (e) { return ''; } }
  function comSessao(chamar) { var p = window.PainelSessao; return p && p.comSessaoRenovada ? p.comSessaoRenovada(chamar) : chamar(); }
  function api(corpo) {
    return comSessao(function () {
      return fetch('/api/painel?acao=juris_pastas', {
        method: 'POST', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token() },
        body: JSON.stringify(corpo),
      });
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) { var e = new Error((d && d.erro) || ('Erro ' + r.status)); e.status = r.status; throw e; }
        return d;
      });
    });
  }

  var estado = { pastas: null, aberta: null, aviso: '', erro: '', criando: false, renomeando: false };
  var alvo = null;
  var ajuda = null; // { citacao(m), titulo(m) } vindos da tela principal

  // Julgado marcado na lista -> o que vai para a pasta. tipo a = acordao ("STJ:123"), p = precedente ("PREC:10587").
  function julgadoId(m) { return m.tipo === 'a' ? String(m.item.id) : 'PREC:' + String(m.item.id); }
  function paraGuardar(m) {
    var d = {};
    Object.keys(m.item || {}).forEach(function (k) {
      var v = m.item[k];
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') d[k] = v;
    });
    if (Array.isArray(m.item.processos)) d.processos = m.item.processos.slice(0, 10);
    d.tipo = m.tipo === 'a' ? 'acordao' : 'precedente';
    return d;
  }
  function deGuardado(it) {
    var d = it.dados || {};
    return { tipo: d.tipo === 'acordao' ? 'a' : 'p', item: d, julgado_id: it.julgado_id };
  }
  function pasta(id) { return (estado.pastas || []).filter(function (p) { return p.id === id; })[0] || null; }

  function carregar() {
    return api({ op: 'listar' }).then(function (d) {
      estado.pastas = Array.isArray(d.pastas) ? d.pastas : [];
      estado.erro = '';
      if (estado.aberta && !pasta(estado.aberta)) estado.aberta = null;
      mostrar();
    }).catch(function (e) {
      estado.pastas = null;
      estado.erro = e.status === 403 ? 'Seu usuário não tem acesso às pastas.' : 'As pastas não carregaram agora. Tente abrir a aba de novo.';
      mostrar();
    });
  }

  function htmlItem(it) {
    var m = deGuardado(it);
    var d = m.item;
    var titulo = ajuda && ajuda.titulo ? ajuda.titulo(m) : (d.tribunal + ' ' + (d.numero || ''));
    var texto = String(d.ementa || d.tese || '').replace(/\s+/g, ' ');
    if (texto.length > 320) texto = texto.slice(0, 320).replace(/\s+\S*$/, '') + '…';
    return '<li class="juris-pasta-item">' +
      '<p class="juris-pasta-item-titulo">' + esc(titulo) + '</p>' +
      (texto ? '<p class="juris-pasta-item-texto">' + esc(texto) + '</p>' : '') +
      '<div class="juris-acoes">' +
        (d.link && /^https:\/\//.test(d.link) ? '<a class="juris-link" href="' + esc(d.link) + '" target="_blank" rel="noopener noreferrer">' + esc(d.link_nome || 'Abrir na fonte') + '</a>' : '') +
        '<button type="button" class="juris-copiar juris-pasta-copiar" data-julgado="' + esc(it.julgado_id) + '">Copiar citação</button>' +
        '<button type="button" class="juris-limpar juris-pasta-tirar" data-julgado="' + esc(it.julgado_id) + '">Tirar da pasta</button>' +
      '</div></li>';
  }

  function mostrar() {
    if (!alvo) return;
    var html = '<div class="juris-pastas-topo"><span class="juris-bloco-rotulo">Pastas do escritório</span>' +
      (estado.pastas ? '<button type="button" class="juris-marcar-tribs juris-pasta-nova">Nova pasta</button>' : '') + '</div>';
    if (estado.erro) html += '<p class="juris-info">' + esc(estado.erro) + '</p>';
    else if (!estado.pastas) html += '<p class="juris-info">Carregando as pastas…</p>';
    else {
      if (estado.criando) {
        html += '<form class="juris-pasta-form" id="juris-pasta-criar"><input class="juris-campo" id="juris-pasta-nome" maxlength="60" placeholder="Nome da pasta (ex.: Consumidor bancário)" autocomplete="off">' +
          '<button type="submit" class="juris-botao">Criar</button> <button type="button" class="juris-limpar juris-pasta-cancelar">Cancelar</button></form>';
      }
      if (!estado.pastas.length) {
        html += '<p class="juris-info">Crie uma pasta por área e guarde nela os julgados que você marcar na lista. As pastas ficam na conta do escritório e valem em qualquer aparelho.</p>';
      } else {
        html += '<div class="juris-pastas-lista">' + estado.pastas.map(function (p) {
          return '<button type="button" class="juris-opcao juris-pasta-abrir' + (estado.aberta === p.id ? ' juris-pasta-ativa' : '') + '" data-pasta="' + p.id + '" aria-pressed="' + (estado.aberta === p.id) + '">' +
            esc(p.nome) + ' (' + (p.itens || []).length + ')</button>';
        }).join('') + '</div>';
      }
      var p = estado.aberta ? pasta(estado.aberta) : null;
      if (p) {
        var itens = p.itens || [];
        html += '<div class="juris-pasta-aberta">' +
          (estado.renomeando
            ? '<form class="juris-pasta-form" id="juris-pasta-renomear"><input class="juris-campo" id="juris-pasta-novo-nome" maxlength="60" value="' + esc(p.nome) + '" autocomplete="off">' +
              '<button type="submit" class="juris-botao">Salvar nome</button> <button type="button" class="juris-limpar juris-pasta-cancelar">Cancelar</button></form>'
            : '<div class="juris-selecao-linha"><span class="juris-selecao-conta">' + esc(p.nome) + ': ' + itens.length + (itens.length === 1 ? ' julgado' : ' julgados') + '</span>' +
              (itens.length ? '<button type="button" class="juris-botao juris-pasta-copiar-todas">' + (itens.length === 1 ? 'Copiar a citação' : 'Copiar as ' + itens.length + ' citações') + '</button>' : '') +
              '<button type="button" class="juris-limpar juris-pasta-renomear-abrir">Renomear</button>' +
              '<button type="button" class="juris-limpar juris-pasta-apagar">Apagar pasta</button>' +
              '<button type="button" class="juris-limpar juris-pasta-fechar">Fechar</button></div>') +
          (itens.length ? '<ol class="juris-pasta-itens">' + itens.map(htmlItem).join('') + '</ol>'
            : '<p class="juris-info">Pasta vazia. Marque julgados na lista de resultados e use “Salvar na pasta”.</p>') +
          '</div>';
      }
    }
    if (estado.aviso) html += '<p class="juris-info juris-pastas-aviso" role="status">' + esc(estado.aviso) + '</p>';
    alvo.innerHTML = html;
  }

  function copiar(botao, texto) {
    var rotulo = botao.textContent;
    var ok = function () { botao.textContent = 'Copiado: é só colar na peça'; setTimeout(function () { botao.textContent = rotulo; }, 2500); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(texto).then(ok, function () { window.prompt('Copie o texto:', texto); });
    else window.prompt('Copie o texto:', texto);
  }
  function hoje() { try { return new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Belem' }); } catch (e) { return ''; } }
  function citacao(it) { var m = deGuardado(it); return ajuda && ajuda.citacao ? ajuda.citacao(m, hoje()) : ''; }
  function falhou(e) { estado.aviso = e.message || 'Não foi possível salvar agora.'; mostrar(); }

  function ligar() {
    alvo.addEventListener('click', function (ev) {
      var t = ev.target;
      if (t.closest('.juris-pasta-nova')) { estado.criando = true; estado.aviso = ''; mostrar(); var c = alvo.querySelector('#juris-pasta-nome'); if (c) c.focus(); return; }
      if (t.closest('.juris-pasta-cancelar')) { estado.criando = false; estado.renomeando = false; mostrar(); return; }
      var abrir = t.closest('.juris-pasta-abrir');
      if (abrir) { var id = parseInt(abrir.getAttribute('data-pasta'), 10); estado.aberta = estado.aberta === id ? null : id; estado.renomeando = false; estado.aviso = ''; mostrar(); return; }
      if (t.closest('.juris-pasta-fechar')) { estado.aberta = null; mostrar(); return; }
      if (t.closest('.juris-pasta-renomear-abrir')) { estado.renomeando = true; mostrar(); var r = alvo.querySelector('#juris-pasta-novo-nome'); if (r) { r.focus(); r.select(); } return; }
      var p = estado.aberta ? pasta(estado.aberta) : null;
      if (!p) return;
      if (t.closest('.juris-pasta-apagar')) {
        if (!window.confirm('Apagar a pasta “' + p.nome + '” e os ' + (p.itens || []).length + ' julgados guardados nela? Os julgados continuam no banco de pesquisa.')) return;
        api({ op: 'apagar', pasta_id: p.id }).then(function () { estado.aberta = null; estado.aviso = 'Pasta “' + p.nome + '” apagada.'; return carregar(); }).catch(falhou);
        return;
      }
      var copiarUm = t.closest('.juris-pasta-copiar');
      if (copiarUm) {
        var it = (p.itens || []).filter(function (x) { return x.julgado_id === copiarUm.getAttribute('data-julgado'); })[0];
        if (it) copiar(copiarUm, citacao(it));
        return;
      }
      var todas = t.closest('.juris-pasta-copiar-todas');
      if (todas) { copiar(todas, (p.itens || []).map(citacao).join('\n\n')); return; }
      var tirar = t.closest('.juris-pasta-tirar');
      if (tirar) {
        api({ op: 'remover', pasta_id: p.id, julgado_id: tirar.getAttribute('data-julgado') }).then(function () { estado.aviso = ''; return carregar(); }).catch(falhou);
      }
    });
    alvo.addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (ev.target.closest('#juris-pasta-criar')) {
        var nome = alvo.querySelector('#juris-pasta-nome').value.trim();
        if (!nome) return;
        api({ op: 'criar', nome: nome }).then(function (d) {
          estado.criando = false;
          estado.aberta = d && d.pasta ? d.pasta.id : estado.aberta;
          estado.aviso = 'Pasta “' + nome + '” criada. Marque julgados na lista e use “Salvar na pasta”.';
          return carregar();
        }).catch(falhou);
        return;
      }
      if (ev.target.closest('#juris-pasta-renomear')) {
        var p = pasta(estado.aberta);
        var novo = alvo.querySelector('#juris-pasta-novo-nome').value.trim();
        if (!p || !novo) return;
        api({ op: 'renomear', pasta_id: p.id, nome: novo }).then(function () { estado.renomeando = false; estado.aviso = ''; return carregar(); }).catch(falhou);
      }
    });
  }

  // Para a barra dos marcados (jurisprudencia-ui.js): escolher a pasta e salvar.
  function htmlSalvarNaPasta() {
    if (!estado.pastas) return '';
    if (!estado.pastas.length) return '<span class="juris-info">Crie uma pasta em “Pastas do escritório” para guardar os marcados.</span>';
    return '<label class="juris-pasta-escolha">Pasta: <select class="juris-pasta-destino">' +
      estado.pastas.map(function (p) { return '<option value="' + p.id + '"' + (estado.aberta === p.id ? ' selected' : '') + '>' + esc(p.nome) + '</option>'; }).join('') +
      '</select></label><button type="button" class="juris-botao juris-salvar-na-pasta">Salvar na pasta</button>';
  }
  // Salva os marcados, um por um (a Lambda confere cada julgado). Devolve uma promessa com o aviso para a barra.
  function salvarMarcados(pastaId, marcados) {
    var p = pasta(pastaId);
    if (!p || !marcados.length) return Promise.resolve('');
    var feitos = 0;
    var erro = null;
    return marcados.reduce(function (cadeia, m) {
      return cadeia.then(function () {
        if (erro) return null;
        return api({ op: 'adicionar', pasta_id: p.id, julgado_id: julgadoId(m), dados: paraGuardar(m) })
          .then(function () { feitos += 1; }).catch(function (e) { erro = e; });
      });
    }, Promise.resolve()).then(function () {
      estado.aberta = p.id;
      return carregar().then(function () {
        var txt = feitos + (feitos === 1 ? ' julgado salvo' : ' julgados salvos') + ' na pasta “' + p.nome + '”.';
        return erro ? txt + ' ' + (erro.message || 'Os demais não foram salvos.') : txt;
      });
    });
  }

  function montar(elemento, funcoes) {
    if (!elemento) return;
    alvo = elemento;
    ajuda = funcoes || null;
    mostrar();
    ligar();
    return carregar();
  }

  window.JurisprudenciaPastas = {
    montar: montar, htmlSalvarNaPasta: htmlSalvarNaPasta, salvarMarcados: salvarMarcados,
    _interno: { estado: estado, julgadoId: julgadoId, paraGuardar: paraGuardar, deGuardado: deGuardado, mostrar: mostrar, api: api },
  };
})();
