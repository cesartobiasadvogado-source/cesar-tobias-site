// Roda com: node tests/noticias.test.js
// Aba Noticias: a rota (api/noticias.js) exige sessao valida, so manda SQL fixo com parametros e filtra link; a tela
// (noticias-ui.js) escapa tudo, salva no navegador e so mostra "Levar para Conteudo" a quem tem marketing.
const assert = require('assert'); const fs = require('fs'); const path = require('path'); const vm = require('vm');
const { test } = require('node:test');
process.env.DASHBOARD_SECRET = 'segredo-de-teste';
process.env.JURIS_LEITURA_URL = 'postgresql://leitor_juris:senha@ep-teste-123-pooler.c-2.us-east-2.aws.neon.tech/jurisprudencia?sslmode=require';
const raiz = path.join(__dirname, '..');
const handler = require('../api/noticias.js');
const { limparCache, lerPedido, montar } = handler._interno;

const LINHA = { id: '1', titulo: 'STF decide', resumo: 'r', link: 'https://conjur.com.br/a', fonte: 'conjur', fontes: 'conjur,ibdp',
  areas: 'previdenciario', prioridade: '3', motivo: 'STF', tem_hora: 't', publicado_em: '2026-12-22T10:06' };
function res() { const r = { status(c) { r.codigo = c; return r; }, json(c) { r.corpo = c; return r; } }; return r; }
function simular(o) {
  o = Object.assign({ sessao: 200, corpoSessao: { ok: true }, linhas: [LINHA], neon: 200 }, o);
  const c = { lambda: [], neon: [] };
  global.fetch = async (url, opc) => {
    if (String(url).includes('lambda-url')) { c.lambda.push({ url, opc }); return { status: o.sessao, json: async () => o.corpoSessao }; }
    const corpo = JSON.parse(opc.body); c.neon.push({ url, opc, corpo });
    const linhas = /FROM noticia_fonte/.test(corpo.query) ? [] : o.linhas;
    const fields = Object.keys(LINHA).map((name) => ({ name }));
    return { ok: o.neon === 200, status: o.neon, json: async () => ({ fields, rows: linhas.map((l) => fields.map((f) => l[f.name])) }) };
  };
  return c;
}
async function pedir(query, extra) {
  const r = res();
  await handler(Object.assign({ method: 'GET', query: query || {}, headers: { authorization: 'Bearer tok' } }, extra), r);
  return r;
}

test('sem token, metodo errado e sessao recusada nao chegam ao banco', async () => {
  limparCache();
  let c = simular();
  assert.strictEqual((await pedir({}, { headers: {} })).codigo, 401);
  assert.strictEqual((await pedir({}, { method: 'POST' })).codigo, 405);
  assert.strictEqual(c.lambda.length + c.neon.length, 0);
  for (const [sessao, corpoSessao, esperado] of [[401, { erro: 'x' }, 401], [200, {}, 401], [200, { ok: 'true' }, 401], [500, {}, 502]]) {
    c = simular({ sessao, corpoSessao });
    assert.strictEqual((await pedir()).codigo, esperado);
    assert.strictEqual(c.neon.length, 0);
  }
});

test('a sessao e conferida por painel_sessao_valida, com o segredo fora da URL', async () => {
  limparCache();
  const c = simular();
  assert.strictEqual((await pedir()).codigo, 200);
  assert(c.lambda[0].url.includes('action=painel_sessao_valida&token=tok') && !c.lambda[0].url.includes('segredo'));
  assert.strictEqual(c.lambda[0].opc.headers['X-Dashboard-Secret'], 'segredo-de-teste');
  await pedir();
  assert.strictEqual(c.lambda.length, 1, 'reaproveita a conferencia por 5 minutos');
});

test('o que o usuario digita so vai como parametro, e filtro desconhecido e ignorado', async () => {
  const mal = "x'; DROP TABLE noticia; --";
  const c = simular();
  await pedir({ q: mal, area: mal, fonte: 'constructor', periodo: '9999', pagina: '-3' });
  assert.strictEqual(c.neon.length, 2, 'pesquisa nao busca destaques');
  c.neon.forEach((n) => assert(!n.corpo.query.includes('DROP') && /^SELECT /.test(n.corpo.query)));
  assert.deepStrictEqual(c.neon[0].corpo.params, [null, mal, null, '90', '0']);
  assert.deepStrictEqual(lerPedido({ area: 'trabalhista', fonte: 'tst', periodo: '7', pagina: '3' }), { area: 'trabalhista', q: null, fonte: 'tst', dias: 7, pagina: 3 });
});

test('abertura traz destaques; paginacao diz se ha mais', async () => {
  const c = simular({ linhas: Array.from({ length: 21 }, (_, i) => Object.assign({}, LINHA, { id: String(i) })) });
  const r = (await pedir({ area: 'previdenciario' })).corpo;
  assert.strictEqual(c.neon.length, 3);
  assert(r.tem_mais && r.resultados.length === 20 && r.destaques.length);
  const p2 = (await pedir({ area: 'previdenciario', pagina: '2' })).corpo;
  assert.strictEqual(p2.destaques.length, 0);
});

test('destaques: baixa nunca entra, 7 dias, e a ordem combinada', () => {
  const s = handler._interno.SQL_DESTAQUES;
  assert(s.includes('n.prioridade >= 2') && s.includes('days => 7') && s.endsWith('LIMIT 5'));
  const ordem = ['prioridade DESC', 'cardinality(n.fontes) DESC', '::date DESC', 'n.regional DESC', 'n.publicado_em DESC'].map((x) => s.indexOf(x));
  assert(ordem.every((x, i) => x > 0 && (!i || x > ordem[i - 1])));
});

test('link estranho some e falha do banco nao vaza detalhe', async () => {
  for (const link of ['javascript:alert(1)', 'http://x.com', 'https://x.com/"onclick=1']) assert.strictEqual(montar(Object.assign({}, LINHA, { link })).link, null);
  assert.deepStrictEqual(montar(LINHA).fontes, ['ConJur', 'IBDP']);
  simular({ neon: 400 });
  const r = await pedir();
  assert.strictEqual(r.codigo, 502);
  assert(!JSON.stringify(r.corpo).includes('leitor_juris'));
});

// ---------- tela ----------
function tela() {
  const guardado = {};
  const ctx = { window: {}, URLSearchParams, console, localStorage: { getItem: (k) => guardado[k] || null, setItem: (k, v) => { guardado[k] = v; } } };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(raiz, 'noticias-ui.js'), 'utf8'), ctx);
  return { ui: ctx.window.NoticiasUI._interno, guardado };
}
const N = montar(LINHA);

test('a tela escapa o texto, abre em outra aba e recusa link que nao e https', () => {
  const { ui } = tela();
  const h = ui.htmlNoticia(Object.assign({}, N, { titulo: '<img src=x onerror=1>', resumo: '"><script>', motivo: '<b>' }));
  assert(!/<img|<script|<b>/.test(h) && h.includes('target="_blank" rel="noopener noreferrer"'));
  assert(h.includes('Saiu em 2 fontes'));
  assert.strictEqual(ui.htmlNoticia(Object.assign({}, N, { link: 'javascript:alert(1)' })), '');
});

test('etiqueta so na prioridade alta', () => {
  const { ui } = tela();
  assert(ui.htmlNoticia(N).includes('chip warn">STF'));
  assert(!ui.htmlNoticia(Object.assign({}, N, { prioridade: 2 })).includes('chip warn'));
});

test('Levar para Conteudo so para marketing, com fonte e link no roteiro', () => {
  const { ui } = tela();
  assert(!ui.htmlNoticia(N).includes('nt-levar'));
  ui.opcoes({ conteudo: {} });
  assert(ui.htmlNoticia(N).includes('nt-levar'));
  const i = ui.ideiaDaNoticia(Object.assign({}, N, { titulo: 'a'.repeat(300) }));
  assert(i.titulo.length === 200 && i.status === 'ideia' && i.roteiro.includes('Fonte: ConJur (22/12/2026)\nhttps://conjur.com.br/a'));
});

// Conteudo de mentira: uma lista no "servidor" e os cartoes sem DOM.
function comConteudo(lista, extra) {
  const t = tela(), srv = { lista, perguntas: 0, resposta: true, completa: true, fora: false };
  t.ui.opcoes({ conteudo: Object.assign({
    listar: async () => { if (srv.fora) throw new Error('fora do ar'); return { conteudos: srv.lista.map((c) => Object.assign({}, c)), completa: srv.completa }; },
    criar: async (i) => { srv.lista.push(Object.assign({ id: 7 }, i)); return { ok: true, id: 7 }; },
    excluir: async (id) => { srv.lista = srv.lista.filter((c) => c.id !== id); return { ok: true }; },
    confirmar: async () => { srv.perguntas++; return srv.resposta; },
  }, extra) }, { querySelectorAll: () => [], querySelector: () => t.aviso });
  t.aviso = {};
  return Object.assign(t, { srv, levada: () => t.ui.htmlNoticia(N).includes('Já está em Conteúdo'), desfaz: () => t.ui.htmlNoticia(N).includes('nt-desfazer') });
}

test('levar e desfazer: a ideia some de Conteudo e o botao volta', async () => {
  const t = comConteudo([]);
  await t.ui.conferirConteudo();
  await t.ui.levar(N);
  assert(t.levada() && t.desfaz() && t.srv.lista.length === 1);
  await t.ui.desfazer(N);
  assert(!t.levada() && t.srv.lista.length === 0 && t.srv.perguntas === 0);
  assert(t.ui.htmlNoticia(N).includes('Levar para Conteúdo'));
});

test('excluir em Conteudo devolve o botao, inclusive para marca antiga sem numero', async () => {
  const t = comConteudo([]);
  await t.ui.levar(N);
  t.srv.lista = [];
  await t.ui.conferirConteudo();
  assert(!t.levada());
  t.guardado.noticias_levadas = JSON.stringify([N.link]);
  await t.ui.conferirConteudo();
  assert(!t.levada() && t.guardado.noticias_levadas === '[]');
});

test('sem a lista, ou com ela cortada, vale o que o navegador lembra', async () => {
  const t = comConteudo([]);
  t.guardado.noticias_levadas = JSON.stringify([N.link]);
  t.srv.fora = true;
  await assert.rejects(t.ui.conferirConteudo());
  assert(t.levada() && !t.desfaz());
  t.srv.fora = false; t.srv.completa = false;
  await t.ui.conferirConteudo();
  assert(t.levada());
});

test('ideia alterada pede confirmacao; a que ja avancou nao se apaga por aqui', async () => {
  const t = comConteudo([]);
  await t.ui.levar(N);
  t.srv.lista[0].observacao = 'gravar na sexta'; t.srv.resposta = false;
  await t.ui.desfazer(N);
  assert(t.srv.perguntas === 1 && t.srv.lista.length === 1 && t.levada());
  t.srv.lista[0].status = 'para_gravar'; t.srv.lista[0].roteiro = 'falas novas, sem link';
  await t.ui.desfazer(N);
  assert(t.srv.lista.length === 1 && t.levada() && !t.desfaz() && /avançou/.test(t.aviso.textContent));
});

test('falha ao excluir mantem a ideia; link parecido nao conta como levada', async () => {
  const t = comConteudo([], { excluir: async () => { throw new Error('caiu'); } });
  await t.ui.levar(N);
  await t.ui.desfazer(N);
  assert(t.levada() && t.desfaz() && t.aviso.textContent === 'caiu');
  const o = comConteudo([{ id: 1, titulo: 'outra', status: 'ideia', roteiro: N.link + 'bc' }]);
  await o.ui.conferirConteudo();
  assert(!o.levada());
});

test('salvar e tirar das salvas; dado estragado no navegador nao quebra', () => {
  const { ui, guardado } = tela();
  assert(/salva neste navegador/.test(ui.alternarSalva(N)) && ui.salvas().length === 1);
  assert(ui.htmlNoticia(N).includes('Salva ✓'));
  assert(/retirada/.test(ui.alternarSalva(N)) && ui.salvas().length === 0);
  guardado.noticias_salvas = '{quebrado';
  assert.strictEqual(ui.salvas().length, 0);
  guardado.noticias_salvas = JSON.stringify([null, { titulo: 'x', link: 'javascript:1' }]);
  assert.strictEqual(ui.salvas().length, 0);
});

test('datas no horario de Belem', () => {
  const { ui } = tela();
  const agora = Date.parse('2026-12-26T01:00:00Z'); // 22h do dia 25 em Belem
  assert.strictEqual(ui.dataLegivel('2026-12-25T10:06', true, agora), 'Hoje, 10h06');
  assert.strictEqual(ui.dataLegivel('2026-12-24T12:00', false, agora), 'Ontem');
  assert.strictEqual(ui.dataLegivel('2026-12-22T10:06', true, agora), '22/12/2026');
  assert.strictEqual(ui.dataLegivel('lixo', true, agora), '');
});

test('fontes com falha: so o administrador ve', () => {
  const { ui } = tela();
  ui.estado.fontes = [{ fonte: 'stj', nome: 'STJ', erro: 'HTTP 503 <x>', falhas_seguidas: 2, ultima_ok: null }, { fonte: 'tst', nome: 'TST', erro: null }];
  assert.strictEqual(ui.htmlSituacao(), '');
  ui.opcoes({ admin: true });
  const h = ui.htmlSituacao();
  assert(h.includes('Uma fonte falhou') && h.includes('HTTP 503 &lt;x&gt;') && !h.includes('TST'));
  ui.estado.fontes = [{ fonte: 'tst', nome: 'TST', erro: null }];
  assert.strictEqual(ui.htmlSituacao(), '');
});

test('menu: Noticias logo abaixo de Jurisprudencia (e da Jurimetria) em todas as paginas, sem exigir permissao', () => {
  const paginas = fs.readdirSync(raiz).filter((f) => /^painel.*\.html$/.test(f));
  assert.strictEqual(paginas.length, 29);
  paginas.forEach((f) => {
    const h = fs.readFileSync(path.join(raiz, f), 'utf8');
    assert(/Jurisprudência\s*<\/a>\s*<a class="nav-item" data-secao="processos" href="painel-jurimetria\.html#sec-jurimetria">[\s\S]*?Jurimetria\s*<\/a>\s*<a class="nav-item" href="painel-noticias\.html#sec-noticias">/.test(h), f);
  });
  const app = fs.readFileSync(path.join(raiz, 'painel-app.js'), 'utf8');
  const mapa = app.slice(app.indexOf('var MAPA_PERMISSAO_POR_PAGINA'), app.indexOf('var permissaoNecessaria'));
  assert(!mapa.includes('noticias') && app.includes("perms.indexOf('marketing') === -1 ? null"));
});
