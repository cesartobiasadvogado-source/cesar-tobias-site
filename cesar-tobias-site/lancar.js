// Tela "Lancar gasto" (lancar.html): abre pelo icone da Tela de Inicio e lanca gasto PESSOAL com a chave do Atalho.
// A chave fica num cookie HttpOnly gravado por api/atalho.js: este arquivo nao consegue le-la e nao a guarda.
(function () {
  var CATEGORIAS = ['Moradia', 'Alimentação', 'Saúde', 'Transporte', 'Lazer', 'Educação', 'Vestuário', 'Outros'];
  var FORMAS = ['Pix', 'Débito', 'Dinheiro', 'Cartão de crédito', 'Boleto', 'Outro'];
  var MAX_PARCELAS = 60;
  var parcelas = 1, pedido = '', enviando = false;
  function el(id) { return document.getElementById(id); }

  function mostrar(tela) {
    ['abrindo', 'tela-chave', 'tela-gasto', 'tela-pronto'].forEach(function (id) { el(id).hidden = id !== tela; });
  }
  function avisar(texto, tipo) {
    var a = el('aviso');
    a.className = 'aviso' + (tipo ? ' ' + tipo : '');
    a.textContent = String(texto || '').replace(/R\$ /g, 'R$\u00a0');
    a.hidden = !texto;
    if (texto) window.scrollTo(0, 0);
  }
  function chamar(acao, metodo, corpo, chave) {
    var cab = { 'X-Lancar': '1' };
    if (corpo) cab['Content-Type'] = 'application/json';
    if (chave) cab['X-Atalho-Chave'] = chave;
    var controle = new AbortController();
    var prazo = setTimeout(function () { controle.abort(); }, 25000);
    return fetch('/api/atalho?acao=' + acao, { method: metodo, headers: cab, body: corpo ? JSON.stringify(corpo) : undefined,
      credentials: 'same-origin', cache: 'no-store', signal: controle.signal })
      .then(function (r) { return r.json().then(function (d) { return { status: r.status, dados: d || {} }; }); })
      .finally(function () { clearTimeout(prazo); });
  }

  // O MESMO numero de pedido acompanha o formulario ate o servidor confirmar: tocar de novo depois de uma queda de
  // rede nunca lanca duas vezes. So muda depois de um lancamento confirmado.
  function novoPedido() {
    var n = new Uint32Array(4);
    crypto.getRandomValues(n);
    pedido = 'tela-' + Array.prototype.map.call(n, function (x) { return x.toString(36); }).join('-');
  }
  function opcoes(caixa, nome, itens) {
    el(caixa).textContent = '';
    itens.forEach(function (texto) {
      var rotulo = document.createElement('label'), radio = document.createElement('input'), span = document.createElement('span');
      rotulo.className = 'op'; radio.type = 'radio'; radio.name = nome; radio.value = texto; span.textContent = texto;
      rotulo.appendChild(radio); rotulo.appendChild(span); el(caixa).appendChild(rotulo);
    });
  }
  function escolhido(nome) { var r = document.querySelector('input[name="' + nome + '"]:checked'); return r ? r.value : ''; }
  function mudarParcelas(n) { parcelas = Math.min(MAX_PARCELAS, Math.max(1, n)); el('parcelas').textContent = parcelas + 'x'; el('menos').disabled = parcelas === 1; el('mais').disabled = parcelas === MAX_PARCELAS; }
  function atualizarCredito() { el('credito').hidden = escolhido('forma') !== 'Cartão de crédito'; }

  function limpar() {
    el('valor').value = ''; el('descricao').value = '';
    document.querySelectorAll('input[type=radio]').forEach(function (r) { r.checked = false; });
    document.querySelector('input[name="forma"]').checked = true;      // Pix, como no painel
    var cartoes = document.querySelectorAll('input[name="cartao"]');
    if (cartoes.length === 1) cartoes[0].checked = true;
    mudarParcelas(1); atualizarCredito(); novoPedido();
  }
  function pedirChave(texto) { avisar(texto || ''); el('chave').value = ''; mostrar('tela-chave'); }

  function receberCartoes(d) {
    var nomes = d.cartoes || [];
    opcoes('cartoes', 'cartao', nomes);
    el('sem-cartao').hidden = nomes.length > 0;
    el('sem-cartao').textContent = nomes.length ? '' : (d.mensagem || 'Nenhum cartão ativo. Cadastre no painel.');
    if (nomes.length === 1) document.querySelector('input[name="cartao"]').checked = true;
  }
  function abrir() {
    return chamar('cartoes', 'GET').then(function (r) {
      if (r.status === 401) { pedirChave(/^Cole/.test(r.dados.mensagem || '') ? '' : r.dados.mensagem); return; }
      if (r.status !== 200) avisar(r.dados.mensagem || 'Não foi possível abrir agora.');
      receberCartoes(r.dados); limpar(); mostrar('tela-gasto');
    }).catch(function () {
      receberCartoes({ mensagem: 'Sem internet: a lista de cartões não carregou. Feche e abra de novo.' });
      limpar(); mostrar('tela-gasto'); avisar('Sem conexão agora. Confira a internet antes de lançar.', 'atencao');
    });
  }

  el('tela-chave').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var chave = el('chave').value.replace(/\s/g, '');
    if (!chave) { avisar('Cole a sua chave.'); return; }
    if (!/^[\x21-\x7e]+$/.test(chave)) { avisar('Isso não parece a chave. Ela começa com vja_.'); return; }
    el('ligar').disabled = true; avisar('');
    chamar('autorizar', 'POST', {}, chave).then(function (r) {
      if (r.status !== 200) { avisar(r.dados.mensagem || 'Não foi possível ligar este aparelho.'); return; }
      el('chave').value = '';
      return abrir().then(function () { if (!el('tela-gasto').hidden) avisar('Aparelho ligado. Pode lançar.', 'bom'); });
    }).catch(function () { avisar('Sem conexão. Tente de novo.'); }).then(function () { el('ligar').disabled = false; });
  });
  el('colar').addEventListener('click', function () {
    var manual = function () { avisar('Toque no campo da chave, segure e escolha Colar.', 'atencao'); el('chave').focus(); };
    if (!navigator.clipboard || !navigator.clipboard.readText) { manual(); return; }
    navigator.clipboard.readText().then(function (t) { el('chave').value = t.trim(); avisar(''); }).catch(manual);
  });

  el('tela-gasto').addEventListener('change', atualizarCredito);
  el('tela-gasto').addEventListener('input', function () { if (!enviando) avisar(''); });
  el('menos').addEventListener('click', function () { mudarParcelas(parcelas - 1); });
  el('mais').addEventListener('click', function () { mudarParcelas(parcelas + 1); });
  el('descricao').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); this.blur(); } });

  el('tela-gasto').addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (enviando) return;
    var corpo = { pedido_id: pedido, valor: el('valor').value.trim(), descricao: el('descricao').value.trim(), categoria: escolhido('categoria'), forma_pagamento: escolhido('forma') };
    var falta = !corpo.valor ? 'Digite o valor.' : !corpo.descricao ? 'Escreva a descrição.' : !corpo.categoria ? 'Escolha a categoria.' : '';
    if (!falta && corpo.forma_pagamento === 'Cartão de crédito') {
      corpo.cartao = escolhido('cartao'); corpo.parcelas = String(parcelas);
      if (!corpo.cartao) falta = 'Escolha o cartão.';
    }
    if (falta) { avisar(falta); return; }
    enviando = true; el('lancar').disabled = true; el('lancar').textContent = 'Lançando…'; avisar('');
    chamar('lancar', 'POST', corpo).then(function (r) {
      if (r.status === 401) { pedirChave(r.dados.mensagem); return; }
      if (r.status !== 200) { avisar(r.dados.mensagem || 'Não foi possível lançar agora.'); return; }
      var repetido = r.dados.lancado === false;
      avisar(r.dados.mensagem, repetido ? 'atencao' : 'bom');
      // gasto igual ha menos de 2 minutos: nada foi gravado, o formulario continua para mudar a descricao
      if (repetido && r.dados.total_mes === null) return;
      limpar(); mostrar('tela-pronto');
    }).catch(function () {
      avisar('A resposta não chegou. Toque em Lançar de novo: se já entrou, não será lançado duas vezes.', 'atencao');
    }).then(function () { enviando = false; el('lancar').disabled = false; el('lancar').textContent = 'Lançar'; });
  });
  el('outro').addEventListener('click', function () { avisar(''); mostrar('tela-gasto'); el('valor').focus(); });
  el('esquecer').addEventListener('click', function () {
    if (!window.confirm('Desligar este aparelho? Para lançar de novo, será preciso colar a chave.')) return;
    chamar('esquecer', 'POST').then(function () { pedirChave(); avisar('Aparelho desligado. Se o perdeu ou vai passar adiante, revogue a chave no painel.', 'atencao'); })
      .catch(function () { avisar('Sem conexão. Tente de novo.'); });
  });

  opcoes('categorias', 'categoria', CATEGORIAS);
  opcoes('formas', 'forma', FORMAS);
  abrir();
})();
