(function () {
  var msg = document.getElementById('msg');
  var form = document.getElementById('form');
  var partes = (window.location.hash.match(/^#t=([^:]+):(.+)$/) || []);
  var dados = { tenant_id: partes[1] || '', codigo: partes[2] || '' };
  // o codigo nao fica na barra de enderecos nem no historico
  if (window.history.replaceState) window.history.replaceState(null, '', window.location.pathname);
  var INVALIDO = 'Este link não vale mais. Volte à tela de entrada e toque em “Esqueci a senha” de novo.';

  function chamar(extra) {
    var corpo = { tenant_id: dados.tenant_id, codigo: dados.codigo };
    Object.keys(extra).forEach(function (k) { corpo[k] = extra[k]; });
    return fetch('/api/painel?acao=nova_senha', {
      method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo)
    }).then(function (r) { return r.json().then(function (c) { return { status: r.status, corpo: c }; }); });
  }

  if (!dados.codigo) { msg.textContent = INVALIDO; return; }
  chamar({ op: 'consultar' }).then(function (res) {
    if (res.status !== 200) { msg.textContent = res.status === 403 ? INVALIDO : 'Não foi possível abrir agora. Tente pelo link de novo.'; return; }
    var lista = document.getElementById('usuario');
    res.corpo.usuarios.forEach(function (u) {
      var o = document.createElement('option');
      o.value = u.usuario;
      o.textContent = u.nome + ' (' + u.usuario + ')';
      lista.appendChild(o);
    });
    form.hidden = false;
    msg.textContent = '';
  }).catch(function () { msg.textContent = 'Sem conexão. Tente pelo link de novo.'; });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var senha = document.getElementById('senha').value;
    if (senha !== document.getElementById('repetida').value) { msg.textContent = 'As duas senhas estão diferentes.'; return; }
    var botao = document.getElementById('salvar');
    botao.disabled = true;
    msg.textContent = 'Salvando...';
    chamar({ op: 'definir', usuario: document.getElementById('usuario').value, senha: senha }).then(function (res) {
      botao.disabled = false;
      if (res.status !== 200) { msg.textContent = res.status === 403 ? INVALIDO : (res.corpo.erro || 'Não foi possível salvar.'); return; }
      form.hidden = true;
      msg.textContent = 'Senha criada. Entre no painel com o usuário “' + res.corpo.usuario + '” e a senha nova.';
    }).catch(function () { botao.disabled = false; msg.textContent = 'Sem conexão. Tente salvar de novo.'; });
  });
})();
