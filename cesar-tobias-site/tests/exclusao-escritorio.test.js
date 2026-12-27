// Roda com: node tests/exclusao-escritorio.test.js
// Textos e confirmacao da exclusao de escritorio (tela Escritorios). Nada aqui chama a rede nem apaga nada: o codigo
// e extraido de painel-app.js entre marcadores e roda contra um DOM falso minimo.
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('assert');

const fonte = fs.readFileSync(path.join(__dirname, '..', 'painel-app.js'), 'utf8');
function trecho(nome) {
  const ini = fonte.indexOf('// ' + nome + ':inicio');
  const fim = fonte.indexOf('// ' + nome + ':fim');
  assert(ini > 0 && fim > ini, 'marcadores ' + nome + ' nao encontrados');
  return fonte.slice(ini, fim);
}
const T = new Function(trecho('EXCLUSAO-ESCRITORIO') +
  '; return { textoExcluirEscritorio, textoApagarEscritorio, textoFalhaApagarEscritorio, _diasDesdeExclusao };')();

const AGORA = Date.parse('2026-12-24T12:00:00Z');
const NOME = 'Escritório Fictício';

test('o aviso diz que contratos, processos e backups sao apagados e que nao ha volta', () => {
  const a = T.textoApagarEscritorio(NOME, '2026-11-01T00:00:00', AGORA);
  assert(a.mensagem.includes(NOME) && /Não dá para desfazer nem restaurar/.test(a.mensagem));
  const [apagado, mantido] = a.secoes;
  assert.strictEqual(apagado.titulo, 'Será apagado');
  const textoApagado = apagado.itens.join(' ');
  for (const item of ['clientes', 'processos', 'prazos', 'contratos', 'financeiro', 'triagens', 'conversas internas', 'auditoria',
    'arquivos enviados nas conversas', 'cópias de segurança', 'Google', 'Asaas', 'WhatsApp', 'cadastro']) {
    assert(textoApagado.includes(item), 'falta em "Será apagado": ' + item);
  }
  assert.strictEqual(mantido.titulo, 'Não será apagado');
  const textoMantido = mantido.itens.join(' ');
  for (const item of ['Drive', 'Asaas', 'histórico e os cálculos de prazos', 'calendário', 'PJe Push', 'registros técnicos']) assert(textoMantido.includes(item), item);
  assert(!/contratos|processos/.test(textoMantido));
});

test('a frase antiga, que dizia o contrario do que a rotina faz, nao volta', () => {
  assert(!fonte.includes('não são apagados por essa ação'));
  assert(!fonte.includes('só o acesso/cadastro'));
});

test('a exclusao reversivel deixa claro que nada e apagado', () => {
  assert(/Nenhum dado é apagado nesta etapa/.test(T.textoExcluirEscritorio(NOME)));
});

test('dias desde a exclusao: data da Lambda e UTC; vazia ou invalida vira null', () => {
  assert.strictEqual(T._diasDesdeExclusao('2026-12-23T12:00:00', AGORA), 1);
  assert.strictEqual(T._diasDesdeExclusao('2026-12-23T12:00:01', AGORA), 0);
  assert.strictEqual(T._diasDesdeExclusao('2026-12-23T12:00:00Z', AGORA), 1);
  assert.strictEqual(T._diasDesdeExclusao('', AGORA), null);
  assert.strictEqual(T._diasDesdeExclusao('ontem', AGORA), null);
});

test('alerta do prazo de 30 dias so aparece dentro do prazo ou sem data', () => {
  const msg = (em) => T.textoApagarEscritorio(NOME, em, AGORA).mensagem;
  assert(/há menos de 1 dia,/.test(msg('2026-12-24T11:00:00')));
  assert(/há 1 dia,/.test(msg('2026-12-23T12:00:00')));
  assert(/há 29 dias,.*só apague a pedido dele/.test(msg('2026-11-25T12:00:00')));
  assert(!/Atenção/.test(msg('2026-11-24T12:00:00')));
  assert(/data da exclusão não está registrada/.test(msg('')));
});

test('falha parcial: mostra o que falhou e avisa que restaurar nao traz o banco de volta', () => {
  const passos = [['google', false], ['asaas', false], ['whatsapp', true], ['banco', true], ['arquivos do chat', false], ['backups', false], ['cadastro', false]]
    .map(([passo, ok]) => ({ passo, ok, detalhe: 'AccessDenied' }));
  const m = T.textoFalhaApagarEscritorio({ status: 502, message: 'x', dados: { passos } });
  assert(m.includes('Falhou: acesso ao Google, chave do Asaas, arquivos das conversas internas, cópias de segurança.'), m);
  assert(m.includes('Já concluído: conexão do WhatsApp, dados do banco.'), m);
  assert(m.includes('"Restaurar" não os traz de volta'), m);
  assert(!m.includes('AccessDenied'));
});

test('falha no banco nao diz que os dados foram apagados; falha so no cadastro e nomeada', () => {
  const m = T.textoFalhaApagarEscritorio({ status: 502, dados: { passos: [{ passo: 'banco', ok: false }, { passo: 'cadastro', ok: false }] } });
  assert(m.includes('Falhou: dados do banco.') && !m.includes('já foram apagados'), m);
  const c = T.textoFalhaApagarEscritorio({ status: 502, dados: { passos: [{ passo: 'banco', ok: true }, { passo: 'cadastro', ok: false }] } });
  assert(c.includes('Falhou: cadastro.'), c);
});

test('recusa do servidor (4xx) mostra o motivo; queda de conexao nao afirma que nada foi apagado', () => {
  assert.strictEqual(T.textoFalhaApagarEscritorio({ status: 400, message: 'confirmacao nao bate', dados: {} }), 'confirmacao nao bate');
  for (const e of [{ status: 502, message: 'Erro de conexao', dados: {} }, new Error('Failed to fetch')]) {
    assert(/pode já ter sido apagada/.test(T.textoFalhaApagarEscritorio(e)));
  }
});

// ---------- janela de confirmacao ----------
function montarDom() {
  const porId = {};
  function el() {
    const classes = new Set();
    return {
      children: [], handlers: {}, value: '', checked: false, disabled: false, _t: '',
      get textContent() { return this._t; }, set textContent(v) { this._t = String(v); this.children = []; },
      classList: {
        add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c),
        toggle: (c, f) => (f ? classes.add(c) : classes.delete(c)),
      },
      set innerHTML(h) { for (const m of h.matchAll(/id="([\w-]+)"/g)) porId[m[1]] = el(); },
      set id(v) { porId[v] = this; },
      appendChild(c) { this.children.push(c); },
      addEventListener(ev, fn) { this.handlers[ev] = fn; },
      removeEventListener(ev, fn) { if (this.handlers[ev] === fn) delete this.handlers[ev]; },
      focus() {},
    };
  }
  const doc = Object.assign(el(), { getElementById: (i) => porId[i] || null, createElement: () => el(), body: el() });
  const confirmar = new Function('document', trecho('CONFIRMAR-DIGITANDO') + '; return confirmarDigitando;')(doc);
  return { confirmar, $: (i) => porId['confirm-digitando-' + i] };
}

test('so libera o botao com o nome exato E a caixa marcada', async () => {
  const { confirmar, $ } = montarDom();
  const a = T.textoApagarEscritorio(NOME, '', AGORA);
  const p = confirmar(a.mensagem, NOME, { secoes: a.secoes, ciencia: a.ciencia });
  const digitar = (v) => { $('input').value = v; $('input').handlers.input(); };
  const marcar = (v) => { $('ciencia').checked = v; $('ciencia').handlers.change(); };
  assert.strictEqual($('secoes').children.length, 4);
  assert.strictEqual($('ok').disabled, true);
  digitar(NOME); assert.strictEqual($('ok').disabled, true);
  marcar(true); assert.strictEqual($('ok').disabled, false);
  digitar(NOME.toLowerCase()); assert.strictEqual($('ok').disabled, true);
  digitar(NOME); marcar(false); assert.strictEqual($('ok').disabled, true);
  marcar(true); $('ok').handlers.click();
  assert.strictEqual(await p, true);
});

test('reabrir a janela zera nome e caixa, e cancelar devolve false', async () => {
  const { confirmar, $ } = montarDom();
  const p1 = confirmar('m', NOME, { ciencia: 'c' });
  $('input').value = NOME; $('ciencia').checked = true;
  $('cancelar').handlers.click();
  assert.strictEqual(await p1, false);
  const p2 = confirmar('m', NOME, { ciencia: 'c' });
  assert($('input').value === '' && $('ciencia').checked === false && $('ok').disabled === true);
  $('cancelar').handlers.click();
  await p2;
});
