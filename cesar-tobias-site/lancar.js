// Tela lancar.html: abre pelo icone da Tela de Inicio, lanca gasto PESSOAL e, se a chave permitir, da baixa em contas.
// A chave fica num cookie HttpOnly gravado por api/atalho.js: este arquivo nao consegue le-la e nao a guarda.
(function () {
  var CATEGORIAS = ['Moradia', 'Alimentação', 'Saúde', 'Transporte', 'Lazer', 'Educação', 'Vestuário', 'Outros'];
  var FORMAS = ['Pix', 'Débito', 'Dinheiro', 'Cartão de crédito', 'Boleto', 'Outro'];
  var MAX_PARCELAS = 60;
  var GRUPOS = { vencidas: 'Vencidas', hoje: 'Vencem hoje', proximas: 'Próximos 30 dias', sem_data: 'Sem data' };
  var periodo = 0;      // 0 = mes; 7, 15 ou 30 = ultimos dias
  var parcelas = 1, pedido = '', enviando = false;
  var podeBaixar = false, dados = null, totais = null, tipo = 'receber', atual = null, pedidoBaixa = '', leitura = 0;
  function el(id) { return document.getElementById(id); }

  function mostrar(tela) {
    ['abrindo', 'tela-chave', 'tela-gasto', 'tela-pronto', 'tela-sem-baixa', 'tela-baixas', 'tela-baixa'].forEach(function (id) { el(id).hidden = id !== tela; });
    var fora = tela === 'abrindo' || tela === 'tela-chave', gasto = tela === 'tela-gasto' || tela === 'tela-pronto';
    el('resumo').hidden = !gasto || !totais;
    el('titulo').hidden = !fora; el('abas').hidden = fora;
    el('aba-gasto').setAttribute('aria-pressed', String(gasto)); el('aba-baixas').setAttribute('aria-pressed', String(!gasto));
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
  function sortear() {
    var n = new Uint32Array(4);
    crypto.getRandomValues(n);
    return 'tela-' + Array.prototype.map.call(n, function (x) { return x.toString(36); }).join('-');
  }
  function novoPedido() { pedido = sortear(); }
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
    document.querySelectorAll('#tela-gasto input[type=radio]').forEach(function (r) { r.checked = false; });
    document.querySelector('input[name="forma"]').checked = true;      // Pix, como no painel
    var cartoes = document.querySelectorAll('input[name="cartao"]');
    if (cartoes.length === 1) cartoes[0].checked = true;
    mudarParcelas(1); atualizarCredito(); novoPedido();
  }
  function pedirChave(texto, trocando) { avisar(texto || ''); el('chave').value = ''; el('manter').hidden = !trocando; mostrar('tela-chave'); }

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
      podeBaixar = r.dados.pode_baixar === true; dados = null; contarVencidas();
      guardarTotais(r.dados.resumo); receberCartoes(r.dados); limpar(); mostrar('tela-gasto');
      if (podeBaixar) lerBaixas().catch(function () {});      // so para mostrar quantas venceram, ao lado de "Baixas"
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
      return abrir().then(function () { if (!el('tela-gasto').hidden) avisar(podeBaixar ? 'Aparelho ligado. Pode lançar gastos e dar baixas.' : 'Aparelho ligado. Pode lançar.', 'bom'); });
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
      if (r.dados.resumo) guardarTotais(r.dados.resumo);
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

  // ------------------------------------------------------------------ baixas
  function dinheiro(v) { return Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function dia(iso) { var p = String(iso || '').split('-'); return p[2] + '/' + p[1] + '/' + p[0].slice(2); }
  function novo(tag, classe, texto) { var n = document.createElement(tag); if (classe) n.className = classe; if (texto) n.textContent = texto; return n; }
  function botao(texto, nome, aoTocar) { var b = novo('button', '', texto); b.type = 'button'; b.setAttribute('aria-label', nome); b.addEventListener('click', aoTocar); return b; }

  // totais do gasto pessoal, no topo da aba Gasto; sem eles (falha na soma) a tela segue igual, so sem o quadro
  function guardarTotais(t) {
    totais = t && typeof t.total === 'number' ? t : null;
    if (totais) desenharTotais();
  }
  function desenharTotais() {
    var quadro = el('resumo'), t = totais, p = (t.periodos || []).filter(function (x) { return x.dias === periodo; })[0];
    var antes = quadro.querySelector('details'), aberto = !!antes && antes.open, botoes = novo('div', 'periodos'), lista = novo('dl'), mais;
    function linha(nome, valor) { lista.appendChild(novo('dt', '', nome)); lista.appendChild(novo('dd', '', 'R$\u00a0' + dinheiro(valor))); }
    quadro.textContent = '';
    if (t.periodos) {
      [[0, 'Mês'], [30, '30 dias'], [15, '15 dias'], [7, '7 dias']].forEach(function (o) {
        var b = botao(o[1], o[0] ? 'Últimos ' + o[1] : 'Este mês', function () {
          periodo = o[0]; desenharTotais(); quadro.querySelector('[aria-pressed=true]').focus();
        });
        b.setAttribute('aria-pressed', String(o[0] === (p ? periodo : 0))); botoes.appendChild(b);
      });
      quadro.appendChild(botoes);
    }
    quadro.appendChild(novo('small', '', p ? 'Últimos ' + p.dias + ' dias, pelo dia da compra' : 'Seus gastos de ' + t.mes));
    quadro.appendChild(novo('b', '', 'R$\u00a0' + dinheiro((p || t).total)));
    ((p || t).categorias || []).forEach(function (c) { linha(c.categoria, c.total); });
    if (!p) {
      if (t.total_anterior > 0) linha('Em ' + t.mes_anterior, t.total_anterior);
      if (t.ano > t.total) linha('No ano, até agora', t.ano);
      if (t.futuro > 0) linha('Parcelas dos próximos meses', t.futuro);
    }
    if (!lista.childNodes.length) return;
    mais = novo('details'); mais.open = aberto; mais.appendChild(novo('summary', '', 'Ver por categoria')); mais.appendChild(lista);
    quadro.appendChild(mais);
  }

  function contarVencidas() {
    var n = 0;
    ['receber', 'pagar'].forEach(function (t) { ((dados && dados[t].grupos) || []).forEach(function (g) { if (g.chave === 'vencidas') n += g.itens.length; }); });
    el('vencidas').textContent = n; el('vencidas').hidden = !n;
    el('aba-baixas').setAttribute('aria-label', n ? 'Baixas, ' + n + (n === 1 ? ' vencida' : ' vencidas') : 'Baixas');
  }
  function guardar(b) { leitura++; dados = b; contarVencidas(); }
  function lerBaixas() {
    var minha = ++leitura;
    return chamar('baixas', 'GET').then(function (r) {
      // uma baixa confirmada enquanto esta leitura viajava ja trouxe uma lista mais nova
      if (r.status === 200 && r.dados.baixas && minha === leitura) guardar(r.dados.baixas);
      return r;
    });
  }
  function dadosDoItem(i, comPrazo) {
    var d = novo('div'), prazo = '';
    d.appendChild(novo('strong', '', i.titulo));
    if (i.detalhe) d.appendChild(novo('small', '', i.detalhe));
    if (comPrazo && i.vencimento) prazo = i.dias_vencida ? 'Venceu ' + dia(i.vencimento) + ', há ' + i.dias_vencida + (i.dias_vencida === 1 ? ' dia' : ' dias') : 'Vence ' + dia(i.vencimento);
    if (prazo) d.appendChild(novo('small', i.dias_vencida ? 'atraso' : '', prazo));
    if (i.pago > 0) d.appendChild(novo('small', '', 'Já ' + (tipo === 'receber' ? 'recebido' : 'pago') + ': R$\u00a0' + dinheiro(i.pago)));
    d.appendChild(novo('b', '', 'R$\u00a0' + dinheiro(i.saldo)));
    return d;
  }
  function desenhar() {
    var lista = el('lista'), lado = dados[tipo], verbo = tipo === 'receber' ? 'Recebi' : 'Paguei';
    lista.textContent = '';
    ['receber', 'pagar'].forEach(function (t) { el('ver-' + t).setAttribute('aria-pressed', String(t === tipo)); });
    if (!lado.grupos.length) lista.appendChild(novo('p', '', tipo === 'receber' ? 'Nada a receber nos próximos 30 dias.' : 'Nada a pagar nos próximos 30 dias.'));
    lado.grupos.forEach(function (g) {
      var titulo = novo('div', 'grupo ' + g.chave);
      titulo.appendChild(novo('span', '', GRUPOS[g.chave])); titulo.appendChild(novo('span', '', 'R$\u00a0' + dinheiro(g.total)));
      lista.appendChild(titulo);
      g.itens.forEach(function (i) {
        var linha = novo('div', 'item');
        linha.appendChild(dadosDoItem(i, true)); linha.appendChild(botao(verbo, verbo + ': ' + i.titulo + ', ' + dinheiro(i.saldo) + ' reais', function () { abrirBaixa(i); }));
        lista.appendChild(linha);
      });
    });
    if (lado.depois) lista.appendChild(novo('p', '', 'Mais ' + lado.depois + (lado.depois === 1 ? ' vence' : ' vencem') + ' depois de 30 dias. Para adiantar, use o painel.'));
    var feitas = (dados.ultimas || []).filter(function (u) { return u.tipo === tipo; });
    if (feitas.length) lista.appendChild(novo('div', 'grupo', 'Últimas baixas'));
    feitas.forEach(function (u) {
      var linha = novo('div', 'item'), d = novo('div');
      d.appendChild(novo('strong', '', u.descricao)); d.appendChild(novo('small', '', 'R$\u00a0' + dinheiro(u.valor) + ' em ' + dia(u.data)));
      linha.appendChild(d); linha.appendChild(botao('Desfazer', 'Desfazer a baixa de ' + u.descricao, function () { desfazer(u, this); }));
      lista.appendChild(linha);
    });
  }
  function abrirBaixas() {
    avisar('');
    if (!podeBaixar) { mostrar('tela-sem-baixa'); return; }
    if (dados) desenhar(); else { el('lista').textContent = ''; el('lista').appendChild(novo('p', '', 'Carregando…')); }
    mostrar('tela-baixas');
    lerBaixas().then(function (r) {
      if (r.status === 401) { pedirChave(r.dados.mensagem); return; }
      if (el('tela-baixas').hidden) return;
      if (r.status !== 200) avisar(r.dados.mensagem || 'Não foi possível carregar agora.');
      if (dados) desenhar(); else el('lista').textContent = '';
    }).catch(function () { if (!el('tela-baixas').hidden) { if (!dados) el('lista').textContent = ''; avisar('Sem conexão. Toque em Baixas para tentar de novo.', 'atencao'); } });
  }
  function abrirBaixa(i) {
    atual = i; pedidoBaixa = sortear(); avisar('');
    el('baixa-dados').textContent = ''; el('baixa-dados').appendChild(dadosDoItem(i, true));
    el('baixa-rotulo').textContent = tipo === 'receber' ? 'Valor recebido' : 'Valor pago';
    el('baixa-valor').value = dinheiro(i.saldo);
    el('baixa-quando').hidden = tipo !== 'receber';
    el('baixa-data').value = dados.hoje; el('baixa-data').max = dados.hoje;
    el('confirmar').textContent = tipo === 'receber' ? 'Confirmar recebimento' : 'Confirmar pagamento';
    mostrar('tela-baixa'); window.scrollTo(0, 0);
  }
  // resposta do servidor a uma baixa ou a um desfazer
  function concluir(r) {
    if (r.status === 401) { pedirChave(r.dados.mensagem); return; }
    if (r.status !== 200) { avisar(r.dados.mensagem || 'Não foi possível agora.'); return; }
    if (r.dados.baixas) { guardar(r.dados.baixas); desenhar(); mostrar('tela-baixas'); } else { dados = null; abrirBaixas(); }
    avisar(r.dados.mensagem, r.dados.ok ? 'bom' : 'atencao');
  }
  function desfazer(u, b) {
    if (enviando || !window.confirm('Desfazer a baixa de R$ ' + dinheiro(u.valor) + ', ' + u.descricao + '? A conta volta a ficar em aberto.')) return;
    enviando = true; b.disabled = true; avisar('');
    chamar('desfazer', 'POST', { baixa_id: u.id }).then(concluir)
      .catch(function () { avisar('A resposta não chegou. Toque em Desfazer de novo.', 'atencao'); })
      .then(function () { enviando = false; b.disabled = false; });
  }
  el('tela-baixa').addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (enviando || !atual) return;
    var corpo = { pedido_id: pedidoBaixa, tipo: tipo, id: atual.id, valor: el('baixa-valor').value.trim(), saldo_visto: atual.saldo };
    if (!corpo.valor) { avisar('Digite o valor.'); return; }
    if (tipo === 'receber') { corpo.data = el('baixa-data').value; if (!corpo.data) { avisar('Escolha a data.'); return; } }
    var texto = el('confirmar').textContent;
    enviando = true; el('confirmar').disabled = true; el('voltar').disabled = true; el('confirmar').textContent = 'Salvando…'; avisar('');
    chamar('baixar', 'POST', corpo).then(concluir)
      .catch(function () { avisar('A resposta não chegou. Toque em confirmar de novo: se já entrou, não soma duas vezes.', 'atencao'); })
      .then(function () { enviando = false; el('confirmar').disabled = false; el('voltar').disabled = false; el('confirmar').textContent = texto; });
  });
  el('tela-baixa').addEventListener('input', function () { if (!enviando) avisar(''); });
  el('voltar').addEventListener('click', abrirBaixas);
  el('aba-baixas').addEventListener('click', function () { if (!enviando) abrirBaixas(); });
  el('aba-gasto').addEventListener('click', function () { if (enviando) return; avisar(''); mostrar('tela-gasto'); });
  ['receber', 'pagar'].forEach(function (t) { el('ver-' + t).addEventListener('click', function () { if (enviando || !dados) return; tipo = t; avisar(''); desenhar(); }); });
  el('trocar').addEventListener('click', function () { pedirChave('', true); });
  el('manter').addEventListener('click', function () { avisar(''); mostrar('tela-gasto'); });

  opcoes('categorias', 'categoria', CATEGORIAS);
  opcoes('formas', 'forma', FORMAS);
  abrir();
})();
