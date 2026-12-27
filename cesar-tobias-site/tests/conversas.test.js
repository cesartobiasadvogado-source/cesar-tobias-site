// Roda com: node tests/conversas.test.js
// Conversas da equipe: ritmo das consultas (nao acordar o banco a toa), texto sempre escapado, proxy so com campos
// conhecidos, consulta repetida sem a sessao, e nada de mensagem guardada no navegador.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const raiz = path.join(__dirname, '..');
const ler = n => fs.readFileSync(path.join(raiz, n), 'utf8').replace(/\r\n/g, '\n');
const fonte = ler('conversas.js');
const trecho = n => { const a = fonte.indexOf('// ' + n + ':inicio'), b = fonte.indexOf('// ' + n + ':fim'); assert(a > 0 && b > a, n); return fonte.slice(a, b); };
const { intervalo, RITMO } = new Function(trecho('RITMO') + 'return { intervalo, RITMO };')();
const { esc, textoHtml, mencoesDoTexto, quemLeu, classeDe, tamanhoTexto, minutos, medidaFoto } = new Function(trecho('TEXTO') + 'return { esc, textoHtml, mencoesDoTexto, quemLeu, classeDe, tamanhoTexto, minutos, medidaFoto };')();

let falhas = 0;
async function t(nome, fn) { try { await fn(); console.log('ok  ' + nome); } catch (e) { falhas++; console.log('FALHA ' + nome + ': ' + e.message); } }
const MIN = 60000;

// o arquivo inteiro rodando fora da pagina Conversas, com relogio, temporizador e servidor de mentira
function criar(guardado) {
  const r = { agora: 1000 * MIN, timers: [], consultas: [], ouvintes: {}, guarda: Object.assign({}, guardado), marcador: 7, disponivel: true, status: 200 };
  const DataFalsa = { now: () => r.agora };
  const doc = { hidden: false, addEventListener(tipo, fn) { (r.ouvintes[tipo] = r.ouvintes[tipo] || []).push(fn); }, querySelectorAll: () => [], getElementById: () => null, querySelector: () => null,
    documentElement: { classList: { remove() {} } } };
  const sessao = { getItem: k => (k in r.guarda ? r.guarda[k] : null), setItem(k, v) { r.guarda[k] = v; }, removeItem(k) { delete r.guarda[k]; } };
  const win = { addEventListener() {} };
  let n = 0;
  new Function('window', 'document', 'sessionStorage', 'Date', 'setTimeout', 'clearTimeout', 'fetch', fonte)(win, doc, sessao, DataFalsa,
    (fn, ms) => { r.timers.push({ id: ++n, fn, quando: r.agora + ms }); return n; },
    id => { r.timers = r.timers.filter(x => x.id !== id); },
    (url, o) => { r.consultas.push(JSON.parse(o.body).op); return Promise.resolve({ status: r.status, ok: r.status === 200, json: () => Promise.resolve({ marcador: r.marcador }) }); });
  r.doc = doc;
  r.ui = win.ConversasUI;
  r.iniciar = () => win.ConversasUI.iniciar({ quem: 'esc|ana', post(c) { r.consultas.push(c.op); return Promise.resolve(r.disponivel ? { disponivel: true, passe: 'p', validade: 600, marcador: r.marcador, contadores: {} } : { disponivel: false }); } });
  r.disparar = tipo => (r.ouvintes[tipo] || []).forEach(fn => fn({}));
  r.passar = async ms => {
    const fim = r.agora + ms;
    for (;;) {
      await new Promise(ok => setImmediate(ok));
      const prox = r.timers.sort((a, b) => a.quando - b.quando)[0];
      if (!prox || prox.quando > fim) break;
      r.timers.shift();
      r.agora = Math.max(r.agora, prox.quando);
      prox.fn();
    }
    r.agora = fim;
  };
  return r;
}

(async () => {
  await t('ritmo: 5 s em uso, 30 s sem novidade ha 2 min, 60 s em outra tela, nada oculta ou ociosa', () => {
    const e = o => intervalo(Object.assign({ agora: 100 * MIN, ultimoUso: 100 * MIN, ultimaNovidade: 100 * MIN, aberta: true, oculta: false, falhas: 0 }, o));
    assert.strictEqual(e({}), 5000);
    assert.strictEqual(e({ ultimaNovidade: 98 * MIN }), 30000);
    assert.strictEqual(e({ aberta: false }), 60000);
    assert.strictEqual(e({ oculta: true }), 0);
    assert.strictEqual(e({ ultimoUso: 90 * MIN }), 0);
    assert(e({ falhas: 1 }) >= 15000 && e({ falhas: 30 }) === RITMO.MAXIMO_ERRO);
  });

  await t('painel esquecido aberto: para depois de 10 min e volta quando a pessoa mexe', async () => {
    const r = criar(); r.iniciar();
    await r.passar(60 * MIN);
    assert(r.consultas.length >= 9 && r.consultas.length <= 11, 'consultas: ' + r.consultas.length);
    const antes = r.consultas.length;
    r.disparar('mousemove'); await r.passar(1);
    assert.strictEqual(r.consultas.length, antes + 1);
  });

  await t('sem novidade, so a primeira consulta usa a sessao; o resto e so o marcador', async () => {
    const r = criar(); r.iniciar();
    await r.passar(8 * MIN);
    assert.strictEqual(r.consultas[0], 'entrar');
    assert(r.consultas.slice(1).every(x => x === 'marcador'), r.consultas.join());
  });

  await t('aba escondida nao consulta; ao voltar, consulta', async () => {
    const r = criar(); r.iniciar(); await r.passar(MIN);
    r.doc.hidden = true; r.disparar('visibilitychange');
    const antes = r.consultas.length;
    await r.passar(5 * MIN);
    assert.strictEqual(r.consultas.length, antes);
    r.doc.hidden = false; r.disparar('visibilitychange'); await r.passar(1);
    assert.strictEqual(r.consultas.length, antes + 1);
  });

  await t('escritorio com um so usuario: pergunta uma vez e nao consulta mais, nem ao trocar de pagina', async () => {
    const r = criar(); r.disponivel = false; r.iniciar();
    await r.passar(5 * MIN); r.disparar('mousemove'); await r.passar(MIN);
    assert.deepStrictEqual(r.consultas, ['entrar']);
    const outra = criar(r.guarda); outra.agora = r.agora; outra.iniciar(); await outra.passar(5 * MIN);
    assert.deepStrictEqual(outra.consultas, []);
  });

  await t('servidor com erro: as consultas ficam mais espacadas', async () => {
    const r = criar(); r.iniciar(); await r.passar(1);
    r.status = 500;
    await r.passar(9 * MIN);
    assert(r.consultas.length <= 5, 'consultas: ' + r.consultas.length);
  });

  await t('no navegador ficam so passe, numero e contadores; sair apaga', async () => {
    const r = criar(); r.iniciar(); await r.passar(MIN);
    assert.deepStrictEqual(Object.keys(r.guarda), ['painel_chat']);
    assert.deepStrictEqual(Object.keys(JSON.parse(r.guarda.painel_chat)).sort(), ['contadores', 'disponivel', 'em', 'marcador', 'passe', 'quem', 'silenciadas', 'validoAte']);
    r.ui.encerrar();
    assert.deepStrictEqual(r.guarda, {});
    const antes = r.consultas.length;
    r.disparar('mousemove'); await r.passar(5 * MIN);
    assert.strictEqual(r.consultas.length, antes, 'consultou depois de sair');
    assert(!/localStorage\.|console\./.test(fonte));
  });

  await t('texto: HTML escapado, so http(s) vira link, aspas nao saem do endereco', () => {
    assert.strictEqual(textoHtml('<img src=x onerror=alert(1)>', []), '&lt;img src=x onerror=alert(1)&gt;');
    assert(!/<a/.test(textoHtml('javascript:alert(1) data:text/html,x', [])));
    const h = textoHtml('veja https://drive.google.com/a?x=1&y=2" onclick="z(1).', []);
    assert(h.includes('href="https://drive.google.com/a?x=1&amp;y=2" target="_blank" rel="noopener noreferrer"'), h);
    assert(!/" onclick="z/.test(h), h);
    assert(textoHtml('(https://a.br/b).', []).endsWith('</a>).'));
  });

  await t('mencao: nome inteiro, o mais longo primeiro, homonimos juntos e nome com HTML escapado', () => {
    const p = [{ id: 1, nome: 'Ana' }, { id: 2, nome: 'Ana Paula' }, { id: 3, nome: 'Ana' }, { id: 4, nome: 'Zé (Jr.)' }];
    assert.deepStrictEqual(mencoesDoTexto('oi @Ana Paula', p), [2]);
    assert.deepStrictEqual(mencoesDoTexto('oi @Ana, tudo bem?', p), [1, 3]);
    assert.deepStrictEqual(mencoesDoTexto('@Anabela e ana', p), []);
    assert.deepStrictEqual(mencoesDoTexto('@Zé (Jr.) veja', p), [4]);
    assert(textoHtml('@<b>x', ['<b>x']).includes('<b class="conv-mencao">@&lt;b&gt;x</b>'));
  });

  await t('tracos de lida: so quando todos que contam leram; quem entrou depois nao conta', () => {
    const m = { id: 10, criada_em: '2026-12-26T12:00:00+00:00' }, p = (lida_ate, extra) => Object.assign({ nome: 'x', lida_ate, conta: true, desde: null }, extra);
    assert.strictEqual(quemLeu(m, [p(10), p(12)]).todos, true);
    assert.strictEqual(quemLeu(m, [p(10), p(9)]).todos, false);
    assert.strictEqual(quemLeu(m, []).todos, false);
    assert.strictEqual(quemLeu(m, [p(10), p(0, { desde: '2026-12-26T10:00:00-03:00' })]).todos, true);
    const r = quemLeu(m, [p(10, { conta: false }), p(0, { conta: false }), p(3)]);
    assert.deepStrictEqual([r.leram.length, r.faltam.length, r.todos], [1, 1, false]);
  });

  await t('reacoes da tela cabem no limite do proxy', () => {
    const lista = fonte.match(/var REACOES = \[([^\]]+)\]/)[1].split(',').map(x => x.trim().slice(1, -1));
    assert.strictEqual(lista.length, 8);
    lista.forEach(e => assert(e.length <= 8, e));
  });

  await t('proxy: so POST, operacoes e campos conhecidos; o marcador vai sem a sessao', async () => {
    const chamadas = [], fetchReal = globalThis.fetch;
    process.env.DASHBOARD_SECRET = process.env.DASHBOARD_SECRET || 'teste';
    const painel = require('../api/painel.js');
    globalThis.fetch = (url, o) => { chamadas.push({ url: String(url), corpo: JSON.parse(o.body) }); return Promise.resolve({ status: 200, json: () => Promise.resolve({ ok: 1 }) }); };
    const chamar = async (body, method = 'POST') => {
      const res = { cab: {}, setHeader(k, v) { this.cab[k] = v; }, status(c) { this.codigo = c; return this; }, json(d) { this.dados = d; } };
      await painel({ method, headers: { authorization: 'Bearer SESSAO' }, query: { acao: 'chat' }, body, socket: {} }, res);
      return res;
    };
    try {
      assert.strictEqual((await chamar({ op: 'conversas' }, 'GET')).codigo, 400);
      assert.strictEqual((await chamar({ op: 'apagar_tudo' })).codigo, 400);
      assert.strictEqual(chamadas.length, 0);
      const r = await chamar({ op: 'marcador', passe: 'P', conversa_id: 1 });
      assert.strictEqual(r.cab['Cache-Control'], 'no-store');
      assert(!JSON.stringify(chamadas[0]).includes('SESSAO'));
      assert.deepStrictEqual(chamadas[0].corpo, { op: 'marcador', passe: 'P' });
      await chamar({ op: 'enviar', conversa_id: 3, texto: 'a'.repeat(5000), pedido_id: 'x', mencoes: [1, 'b', 2.5, 4], tenant_id: 'outro', autor_id: 9, membro_id: '5' });
      assert(chamadas[1].url.includes('token=SESSAO') && !chamadas[1].url.includes('aaa'));
      assert.deepStrictEqual(Object.keys(chamadas[1].corpo).sort(), ['conversa_id', 'mencoes', 'op', 'pedido_id', 'texto']);
      assert.strictEqual(chamadas[1].corpo.texto.length, 4001);
      assert.deepStrictEqual(chamadas[1].corpo.mencoes, [1, 4]);
      await chamar({ op: 'ajustar', conversa_id: 3, fixada: true, silenciada: 'sim' });
      assert.deepStrictEqual(chamadas[2].corpo, { op: 'ajustar', conversa_id: 3, fixada: true });
      await chamar({ op: 'buscar', termo: 'b'.repeat(500) });
      assert.strictEqual(chamadas[3].corpo.termo.length, 101);
      assert(!chamadas[3].url.includes('bbb'), 'o termo da busca nao pode ir no endereco');
      await chamar({ op: 'reagir', mensagem_id: 4, emoji: '❤️' });
      assert.deepStrictEqual(chamadas[4].corpo, { op: 'reagir', mensagem_id: 4, emoji: '❤️' });
      await chamar({ op: 'preparar_arquivo', conversa_id: 3, arquivo: { nome: 'n'.repeat(900), tamanho: 5, tamanho_mini: '9', envio: 7, chave: 'arquivos/outro/x', conteudo: 'aaaa' } });
      assert.deepStrictEqual(chamadas[5].corpo.arquivo, { nome: 'n'.repeat(300), tamanho: 5 });
      assert(!chamadas[5].url.includes('nnn'), 'o nome do arquivo nao pode ir no endereco');
      await chamar({ op: 'criar_grupo', nome: 'g'.repeat(500), pessoas: [2, 3], pedido_id: 'p', admin: true, tenant_id: 'outro' });
      assert.deepStrictEqual(chamadas[6].corpo, { op: 'criar_grupo', nome: 'g'.repeat(201), pessoas: [2, 3], pedido_id: 'p' });
      assert(!chamadas[6].url.includes('ggg'), 'o nome do grupo nao pode ir no endereco');
      await chamar({ op: 'mudar_grupo', conversa_id: 3, acao: 'administrador', membro_id: 2, valor: false });
      assert.deepStrictEqual(chamadas[7].corpo, { op: 'mudar_grupo', conversa_id: 3, acao: 'administrador', membro_id: 2, valor: false });
    } finally { globalThis.fetch = fetchReal; }
  });

  await t('grupo: linha do sistema com o autor, escapada e sem menu; nome e pessoas escapados', () => {
    assert(/if \(m\.evento\) \{ html \+= '<div class="conv-dia conv-evento">' \+ esc\(textoEvento\(m, m\.texto\)\)/.test(fonte));
    const textoEvento = new Function(fonte.match(/function textoEvento[^\n]+/)[0] + 'return textoEvento;')();
    assert.deepStrictEqual([textoEvento({ minha: true, autor: 'Ana' }, 'saiu do grupo'), textoEvento({ minha: false, autor: 'Ana' }, 'saiu do grupo')], ['Você saiu do grupo', 'Ana saiu do grupo']);
    const janelas = fonte.slice(fonte.indexOf('function dadosDoGrupo'), fonte.indexOf('function foraDoGrupo')) + fonte.slice(fonte.indexOf('function escolherPessoas'), fonte.indexOf('var MAX_DESTINOS'));
    assert(!/' \+ (p\.nome|info\.titulo|quem\.nome) \+ '/.test(janelas), 'nome sem esc()');
  });

  await t('arquivos: tipo pela extensao, tamanho, tempo e medida da foto', () => {
    assert.deepStrictEqual(['a.PDF', 'b.jpeg', 'c.m4a', 'd.exe', 'e.html', 'f.svg', 'g.mp4', 'pdf', ''].map(classeDe), ['documento', 'imagem', 'audio', null, null, null, null, null, null]);
    assert.deepStrictEqual([500, 2048, 1572864].map(tamanhoTexto), ['500 bytes', '2 KB', '1,5 MB']);
    assert.deepStrictEqual([0, 72.9, 600].map(minutos), ['0:00', '1:12', '10:00']);
    assert.strictEqual(medidaFoto(4000, 3000).largura, 260);
    assert.strictEqual(medidaFoto(300, 2400).largura, 90);
    assert.strictEqual(medidaFoto(undefined, undefined).largura, 260);
  });

  await t('arquivos: nada fica guardado no navegador, e sair do painel solta as fotos', () => {
    assert(!/(local|session)Storage\.setItem\([^)]*(foto|arquivo)/i.test(fonte) && !/caches\.|indexedDB/.test(fonte));
    const sair = fonte.slice(fonte.indexOf('encerrar: function'));
    assert(/soltar\(est, k\)/.test(sair) && /xhr\.abort/.test(sair) && /conv-visor/.test(sair));
  });

  await t('todas as paginas do painel: menu e icone nascem escondidos e os arquivos sao carregados', () => {
    const paginas = fs.readdirSync(raiz).filter(n => /^painel.*\.html$/.test(n) && ler(n).includes('id="hdr-btn-avisos"'));
    assert(paginas.length > 20 && paginas.includes('painel-conversas.html'), paginas.length + ' paginas');
    paginas.forEach(n => {
      const marcas = ler(n).match(/<[^>]*data-conversas[^>]*>/g) || [];
      assert.strictEqual(marcas.length, 2, n + ': ' + marcas.length + ' elementos');
      marcas.forEach(m => assert(/class="[^"]*\bhidden\b/.test(m), n + ': aparece antes da hora'));
      assert(/conversas\.css\?v=/.test(ler(n)) && /conversas\.js\?v=/.test(ler(n)), n + ': falta conversas.js ou .css');
    });
  });

  if (falhas) { console.log('\n' + falhas + ' falha(s)'); process.exit(1); }
  console.log('\ntodos passaram');
})();
