const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ler = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const tick = () => new Promise((r) => setTimeout(r, 5));

async function proxy(acao, corpo, cabecalhos) {
  process.env.DASHBOARD_SECRET = 'segredo';
  const chamadas = [];
  const real = global.fetch;
  global.fetch = async (url, op) => { chamadas.push({ url: String(url), op }); return { status: 200, json: async () => ({ ok: true }) }; };
  try {
    delete require.cache[require.resolve('../api/painel')];
    delete require.cache[require.resolve('../api/_lambda')];
    const handler = require('../api/painel');
    const saida = {};
    const res = { setHeader() {}, status(s) { saida.status = s; return this; }, json(c) { saida.corpo = c; }, send() {} };
    await handler({ method: 'POST', query: { acao }, body: corpo, headers: cabecalhos || {}, socket: {} }, res);
    return { saida, chamadas };
  } finally {
    global.fetch = real;
  }
}

test('nova senha passa sem sessao, com codigo e senha so no corpo', async () => {
  const { chamadas } = await proxy('nova_senha', { tenant_id: 'ap1', codigo: 'codigo-secreto', op: 'definir', usuario: 'ana', senha: 'senha-nova-1' });
  assert.strictEqual(chamadas.length, 1);
  assert.ok(chamadas[0].url.includes('action=painel_nova_senha'));
  assert.ok(!/codigo-secreto|senha-nova-1/.test(chamadas[0].url));
  assert.ok(chamadas[0].op.body.includes('senha-nova-1'));
});

test('trocar e redefinir senha exigem sessao e nao poem a senha na URL', async () => {
  for (const [acao, corpo] of [['trocar_senha', { senha_atual: 'velha-123', senha_nova: 'nova-12345' }], ['usuarios_redefinir_senha', { login: 'bia', senha: 'nova-12345' }]]) {
    const semSessao = await proxy(acao, corpo);
    assert.strictEqual(semSessao.chamadas.length, 0, acao);
    const { chamadas } = await proxy(acao, corpo, { authorization: 'Bearer ap1:abc', 'x-painel-token': 'ap1:abc' });
    assert.strictEqual(chamadas.length, 1, acao);
    assert.ok(!/velha-123|nova-12345/.test(chamadas[0].url), acao);
    assert.ok(chamadas[0].op.body.includes('nova-12345'), acao);
  }
});

test('o botao de recuperar acesso leva ao Google com o codigo do escritorio', () => {
  const app = ler('painel-app.js');
  const trecho = app.slice(app.indexOf('  // RECUPERAR-ACESSO:inicio'), app.indexOf('  // RECUPERAR-ACESSO:fim'));
  const botao = { style: {}, addEventListener(_, f) { this.clicar = f; } };
  const campo = { value: '', focus() {} };
  const erro = { textContent: '' };
  const janela = { location: {} };
  new Function('document', 'toggleEscritorioParceiro', 'tenantIdInput', 'tenantIdSalvo', 'gateError', 'window', trecho)(
    { createElement: () => botao }, { parentNode: { insertBefore() {} } }, campo, null, erro, janela);
  assert.strictEqual(botao.style.display, 'none');
  botao.clicar();
  assert.ok(erro.textContent && !janela.location.href);
  campo.value = ' AP1 ';
  botao.clicar();
  assert.ok(janela.location.href.endsWith('action=oauth_google_reconectar&tenant_id=ap1'));
});

test('a pagina de nova senha tira o codigo do endereco e so envia senhas iguais', async () => {
  const nos = {};
  const no = () => ({ value: '', textContent: '', hidden: true, disabled: false, filhos: [], appendChild(f) { this.filhos.push(f); }, addEventListener(_, f) { this.enviar = f; } });
  const document = { getElementById: (id) => nos[id] || (nos[id] = no()), createElement: () => ({}) };
  const enderecos = [];
  const window = { location: { hash: '#t=ap1:codigo123', pathname: '/nova-senha.html' }, history: { replaceState: (a, b, u) => enderecos.push(u) } };
  const enviados = [];
  const fetch = async (url, op) => {
    enviados.push(JSON.parse(op.body));
    return { status: 200, json: async () => ({ usuarios: [{ usuario: 'ana', nome: 'Ana' }], usuario: 'ana' }) };
  };
  new Function('document', 'window', 'fetch', ler('nova-senha.js'))(document, window, fetch);
  await tick();
  assert.deepStrictEqual(enderecos, ['/nova-senha.html']);
  assert.strictEqual(nos.form.hidden, false);
  document.getElementById('senha').value = 'senha-nova-1';
  document.getElementById('repetida').value = 'outra';
  nos.form.enviar({ preventDefault() {} });
  assert.strictEqual(enviados.length, 1);
  document.getElementById('repetida').value = 'senha-nova-1';
  document.getElementById('usuario').value = 'ana';
  nos.form.enviar({ preventDefault() {} });
  await tick();
  assert.deepStrictEqual(enviados[1], { tenant_id: 'ap1', codigo: 'codigo123', op: 'definir', usuario: 'ana', senha: 'senha-nova-1' });
});
