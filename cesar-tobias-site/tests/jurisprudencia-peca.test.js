// Roda com: node tests/jurisprudencia-peca.test.js
// Busca de jurisprudencia a partir da peca: leitura do .docx no navegador (jurisprudencia-peca.js), separacao das
// teses pelos titulos, palavras de busca sem nomes/CPF/numeros, area da causa; e o servidor (acao=peca em
// api/jurisprudencia.js): uma tese por pedido, so palavras limpas, tribunais da area, busca ampliada quando acha pouco.
const assert = require('assert');
const zlib = require('zlib');

process.env.DASHBOARD_SECRET = 'segredo-de-teste';
process.env.JURIS_LEITURA_URL = 'postgresql://leitor_juris:senha@ep-teste-123-pooler.c-2.us-east-2.aws.neon.tech/jurisprudencia?sslmode=require';
const Peca = require('../jurisprudencia-peca.js');
const handler = require('../api/jurisprudencia.js');
const interno = handler._interno;

const fila = [];
function t(nome, fn) { fila.push({ nome, fn }); }

// ---------- .docx de teste (zip montado aqui, com deflate) ----------
function zip(arquivos) {
  const locais = [];
  const centrais = [];
  let pos = 0;
  Object.keys(arquivos).forEach((nome) => {
    const dados = Buffer.from(arquivos[nome], 'utf8');
    const comp = zlib.deflateRawSync(dados);
    const crc = zlib.crc32(dados);
    const n = Buffer.from(nome, 'utf8');
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(0, 6); l.writeUInt16LE(8, 8);
    l.writeUInt32LE(crc, 14); l.writeUInt32LE(comp.length, 18); l.writeUInt32LE(dados.length, 22); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(dados.length, 24); c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(pos, 42);
    locais.push(l, n, comp);
    centrais.push(c, n);
    pos += l.length + n.length + comp.length;
  });
  const central = Buffer.concat(centrais);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(Object.keys(arquivos).length, 8); fim.writeUInt16LE(Object.keys(arquivos).length, 10);
  fim.writeUInt32LE(central.length, 12); fim.writeUInt32LE(pos, 16);
  const b = Buffer.concat(locais.concat([central, fim]));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
}
function p(texto, o) {
  o = o || {};
  const pPr = (o.estilo ? '<w:pStyle w:val="' + o.estilo + '"/>' : '') + (o.numerado ? '<w:numPr><w:ilvl w:val="0"/></w:numPr>' : '');
  const rPr = o.negrito ? '<w:rPr><w:b/></w:rPr>' : '';
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return '<w:p>' + (pPr ? '<w:pPr>' + pPr + '</w:pPr>' : '') + '<w:r>' + rPr + '<w:t xml:space="preserve">' + esc(texto) + '</w:t></w:r></w:p>';
}
const CORPO = [
  p('EXCELENTÍSSIMO SENHOR DOUTOR JUIZ DE DIREITO DO JUIZADO ESPECIAL CÍVEL DE MACAPÁ/AP', { negrito: true }),
  p('MARIA APARECIDA DOS SANTOS, brasileira, aposentada, inscrita no CPF sob o nº 123.456.789-00, residente na Rua X, CEP 68900-000, telefone (96) 99123-4567, e-mail maria@exemplo.com, vem propor AÇÃO DECLARATÓRIA em face do BANCO EXEMPLO S.A.'),
  p('DOS FATOS', { estilo: 'Ttulo1' }),
  p('A autora Maria percebeu descontos no seu benefício previdenciário referentes a empréstimo consignado que jamais contratou. Os descontos indevidos somam valores relevantes.'),
  p('DO DIREITO', { estilo: 'Ttulo1' }),
  p('1. Da inexistência do contrato de empréstimo consignado', { estilo: 'Ttulo2' }),
  p('O banco não apresentou contrato assinado. Sem contrato, o empréstimo consignado é inexistente e os descontos são indevidos. A inexistência do contrato impõe a declaração de inexistência do débito.'),
  p('2. Da repetição do indébito em dobro', { negrito: true }),
  p('A cobrança indevida autoriza a repetição do indébito em dobro, nos termos do art. 42 do CDC, pois a cobrança dos descontos foi contrária à boa-fé objetiva. A repetição em dobro independe de má-fé.'),
  p('3. DO DANO MORAL'),
  p('Os descontos indevidos no benefício de natureza alimentar geram dano moral, pois a aposentada ficou privada de parte da renda. O dano moral decorre do desconto indevido em verba alimentar.'),
  p('4. Da gratuidade da justiça', { negrito: true }),
  p('A autora é pobre na forma da lei e requer a gratuidade da justiça, por não poder arcar com as custas do processo sem prejuízo do sustento.'),
  p('DOS PEDIDOS', { estilo: 'Ttulo1' }),
  p('Ante o exposto, requer a procedência dos pedidos para declarar a inexistência do contrato e condenar o banco.'),
  p('Nestes termos, pede deferimento. Fulano de Tal, OAB/AP 1234'),
].join('');
const DOCUMENTO = '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="x"><w:body>' + CORPO + '</w:body></w:document>';
const ESTILOS = '<w:styles><w:style w:type="paragraph" w:styleId="Ttulo1"><w:name w:val="heading 1"/></w:style>' +
  '<w:style w:type="paragraph" w:styleId="Ttulo2"><w:name w:val="heading 2"/></w:style><w:style w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>';
const DOCX = zip({ '[Content_Types].xml': '<Types/>', 'word/document.xml': DOCUMENTO, 'word/styles.xml': ESTILOS });

t('le o .docx (zip com deflate) e reconhece titulos por estilo, negrito, MAIUSCULAS e numeracao', async () => {
  const paragrafos = await Peca.lerDocx(DOCX);
  assert.strictEqual(paragrafos.length, 16);
  assert.ok(paragrafos[2].estiloTitulo);
  assert.ok(paragrafos[7].negrito);
  assert.ok(Peca.ehTitulo(paragrafos[9])); // "3. DO DANO MORAL" sem estilo nem negrito
  assert.ok(!Peca.ehTitulo(paragrafos[3]));
  assert.strictEqual(paragrafos[1].texto.indexOf('MARIA APARECIDA'), 0);
});

t('separa as teses do DIREITO e deixa fatos, pedidos e cabecalho de fora; gratuidade vem desmarcada', async () => {
  const a = Peca.analisarPeca(await Peca.lerDocx(DOCX));
  assert.deepStrictEqual(a.teses.map((x) => x.titulo), [
    'Da inexistência do contrato de empréstimo consignado', 'Da repetição do indébito em dobro', 'DO DANO MORAL', 'Da gratuidade da justiça',
  ]);
  assert.deepStrictEqual(a.teses.map((x) => x.marcada), [true, true, true, false]);
  assert.strictEqual(a.area, 'civel');
});

t('palavras de busca: titulo primeiro, completa com o corpo, sem nomes, CPF ou numeros', async () => {
  const a = Peca.analisarPeca(await Peca.lerDocx(DOCX));
  const termos = a.teses.map((x) => x.termos);
  assert.ok(/^repetição indébito dobro/.test(termos[1]), termos[1]);
  assert.ok(/^dano moral/.test(termos[2]), termos[2]);
  assert.ok(/inexistência contrato empréstimo consignado/.test(termos[0]), termos[0]);
  const tudo = termos.join(' ');
  ['maria', 'aparecida', 'santos', '123', 'exemplo'].forEach((w) => assert.ok(tudo.toLowerCase().indexOf(w) === -1, 'vazou: ' + w));
  termos.forEach((x) => assert.ok(x.split(' ').length <= 5));
  assert.ok(a.nomes.maria && a.nomes.aparecida && a.nomes.santos);
});

t('anonimizar: tira CPF, CNPJ, processo, telefone, e-mail, CEP, OAB, NB e os nomes detectados', () => {
  const s = Peca.anonimizar('Maria, CPF 123.456.789-00, CNPJ 12.345.678/0001-90, proc. 6000001-00.2026.8.03.0001, ' +
    'tel. (96) 99123-4567, maria@x.com.br, CEP 68900-000, OAB/AP 6228, NB 123.456.789-0, conta 12345678', { maria: true });
  ['123.456', '12.345.678', '6000001', '99123', 'maria@', '68900', '6228', '12345678', 'Maria'].forEach((w) => assert.ok(s.indexOf(w) === -1, 'sobrou ' + w + ' em ' + s));
  assert.ok(/\[NOME\]/.test(s) && /\[CPF\]/.test(s) && /\[PROCESSO\]/.test(s));
  const ia = Peca.textoParaIA({ titulo: 'Do dano moral', texto: 'A autora Maria teve descontos.' }, { maria: true });
  assert.ok(ia.indexOf('Maria') === -1);
});

t('texto colado: titulos em MAIUSCULAS e numerados; sem titulos, nenhuma tese (a tela pede para escrever)', () => {
  const par = Peca.paragrafosDoTexto('DOS FATOS\nO reclamante trabalhou como motociclista.\nDO ADICIONAL DE PERICULOSIDADE\n' +
    'O reclamante usava motocicleta durante toda a jornada, fazendo jus ao adicional de periculosidade previsto na CLT, art. 193.\n' +
    'DOS PEDIDOS\nPagamento do adicional.');
  const a = Peca.analisarPeca(par);
  assert.deepStrictEqual(a.teses.map((x) => x.titulo), ['DO ADICIONAL DE PERICULOSIDADE']);
  assert.strictEqual(a.area, 'trabalhista');
  assert.ok(/^adicional periculosidade/.test(a.teses[0].termos), a.teses[0].termos);
  assert.strictEqual(Peca.analisarPeca(Peca.paragrafosDoTexto('Um texto sem titulo nenhum. Outra frase.')).teses.length, 0);
});

t('area previdenciaria pela parte e pelo juizo; arquivo que nao e .docx da erro claro', async () => {
  const par = Peca.paragrafosDoTexto('EXCELENTÍSSIMO JUIZ DO JUIZADO ESPECIAL FEDERAL\nFulano vem propor ação em face do INSS para concessão de benefício assistencial (BPC/LOAS).');
  assert.strictEqual(Peca.detectarArea(par), 'previdenciario');
  await assert.rejects(Peca.lerDocx(new TextEncoder().encode('isto nao e zip').buffer), /não parece um \.docx/);
});

t('por que serve: precedente, tribunal da causa, resultado e palavras achadas; avisa busca ampliada', () => {
  const a = Peca.porqueServe({ tipo: 'acordao', julgado: { tribunal: 'TJAP', ementa: 'Danos morais por desconto indevido em benefício.', resultado: 'provido', resultado_nome: 'Provido' } }, 'dano moral desconto indevido', 'civel');
  assert.strictEqual(a, 'Acórdão do TJAP, o tribunal da sua causa; resultado estimado: provido; trata de dano, moral, desconto e indevido.');
  const p2 = Peca.porqueServe({ tipo: 'precedente', ampliada: true, julgado: { tribunal: 'STJ', tese: 'A repetição em dobro independe de má-fé.' } }, 'repetição indébito dobro', 'civel');
  assert.ok(/^Precedente qualificado do STJ com tese firmada; trata de repetição e dobro\. Achado com menos palavras/.test(p2), p2);
});

// ---------- servidor ----------
function res() {
  const r = { codigo: null, corpo: null, status(c) { r.codigo = c; return r; }, json(c) { r.corpo = c; return r; } };
  return r;
}
const PREC = (id, tribunal) => ({ id: String(id), tribunal, especie: 'RR', numero: String(id), questao: 'q', tese: 'Tese sobre dano moral.', situacao: 'Trânsito em julgado', orgao_julgador: 'S2', data_julgamento: null, atualizado_em: null, url_fonte: null, extras: null, total: '9' });
const ACORD = (id, tribunal) => ({ tribunal, id_fonte: String(id), classe: 'Apelação', numero_processo: '6000001-00.2026.8.03.0001', numero_registro: '', orgao_julgador: 'Câmara Única', relator: 'X', data_julgamento: null, data_publicacao: '2026-10-01', ementa: 'Dano moral. Desconto indevido.', tese_juridica: null, tema: null, informacoes_complementares: null, url_inteiro_teor: 'https://comunica.pje.jus.br/x', resultado: 'provido', total: '3' });
function falsoBanco(resposta) {
  const chamadas = { lambda: 0, neon: [] };
  global.fetch = async (url, opc) => {
    if (url.indexOf('lambda-url') !== -1) { chamadas.lambda++; return { status: 400, json: async () => ({ erro: 'Envie um arquivo.' }) }; }
    const corpo = JSON.parse(opc.body);
    chamadas.neon.push(corpo);
    const linhas = resposta(corpo);
    const campos = linhas.length ? Object.keys(linhas[0]) : ['id'];
    return { ok: true, status: 200, json: async () => ({ fields: campos.map((n) => ({ name: n })), rows: linhas.map((l) => campos.map((c) => l[c])) }) };
  };
  return chamadas;
}

t('acao=peca: so POST com acao=peca; exige sessao; corpo invalido da 400', async () => {
  interno.limparCache();
  falsoBanco(() => []);
  let r = res();
  await handler({ method: 'POST', query: {}, headers: { authorization: 'Bearer tok' }, body: {} }, r);
  assert.strictEqual(r.codigo, 405);
  r = res();
  await handler({ method: 'POST', query: { acao: 'peca' }, headers: {}, body: { termos: 'dano moral' } }, r);
  assert.strictEqual(r.codigo, 401);
  r = res();
  await handler({ method: 'POST', query: { acao: 'peca' }, headers: { authorization: 'Bearer tok' }, body: 'nao e json' }, r);
  assert.strictEqual(r.codigo, 400);
});

t('acao=peca: palavras limpas, tribunais da area civel, precedentes primeiro e acordaos alternados, no maximo 5', async () => {
  interno.limparCache();
  const ch = falsoBanco((c) => {
    if (/unnest/.test(c.query)) return [1, 2, 3, 4, 5].map((n) => ({ ordem: String(n), total: '10' }));
    if (/FROM precedente/.test(c.query)) return [PREC(1, 'STJ'), PREC(2, 'TST'), PREC(3, 'STF'), PREC(4, 'STJ')];
    const trib = c.params[0];
    return [1, 2, 3, 4].map((i) => ACORD(trib + i, trib));
  });
  const r = res();
  await handler({ method: 'POST', query: { acao: 'peca' }, headers: { authorization: 'Bearer tok' },
    body: { area: 'civel', termos: 'dano moral CPF 123.456.789-00 desconto OR "indevido"' } }, r);
  assert.strictEqual(r.codigo, 200, JSON.stringify(r.corpo));
  assert.strictEqual(r.corpo.termos, 'dano moral CPF desconto indevido');
  assert.deepStrictEqual(r.corpo.itens.map((i) => i.id), ['PREC:1', 'PREC:3', 'TJAP:TJAP1', 'STJ:STJ1', 'TJAP:TJAP2']);
  assert.ok(r.corpo.itens.every((i) => !i.ampliada));
  // contagem das palavras + 1 consulta de precedentes + 1 por tribunal da area; nenhum numero vai ao banco
  assert.strictEqual(ch.neon.length, 4);
  assert.deepStrictEqual(ch.neon[0].params, ['{"dano","moral","CPF","desconto","indevido"}']);
  assert.ok(ch.neon.every((c) => JSON.stringify(c.params).indexOf('123') === -1));
  assert.deepStrictEqual(ch.neon.filter((c) => /FROM acordao/.test(c.query)).map((c) => c.params[0]).sort(), ['STJ', 'TJAP']);
});

t('acao=peca: achou pouco com todas as palavras, tira a palavra mais comum e marca como ampliada; area trabalhista usa TRT8', async () => {
  interno.limparCache();
  const ch = falsoBanco((c) => {
    // "jornada" e a palavra mais comum: e a primeira a sair
    if (/unnest/.test(c.query)) return [{ ordem: '1', total: '50' }, { ordem: '2', total: '8' }, { ordem: '3', total: '3' }, { ordem: '4', total: '400' }];
    if (/FROM precedente/.test(c.query)) return [];
    const q = c.params[1];
    if (q === 'adicional periculosidade motociclista jornada') return [ACORD('a', 'TRT8')];
    assert.strictEqual(q, 'adicional periculosidade motociclista');
    return [ACORD('a', 'TRT8'), ACORD('b', 'TRT8'), ACORD('c', 'TRT8')];
  });
  const r = res();
  await handler({ method: 'POST', query: { acao: 'peca' }, headers: { authorization: 'Bearer tok' },
    body: { area: 'trabalhista', termos: 'adicional periculosidade motociclista jornada' } }, r);
  assert.strictEqual(r.codigo, 200);
  assert.strictEqual(r.corpo.termos, 'adicional periculosidade motociclista jornada');
  assert.deepStrictEqual(r.corpo.itens.map((i) => [i.id, i.ampliada]), [['TRT8:a', false], ['TRT8:b', true], ['TRT8:c', true]]);
  assert.ok(ch.neon.filter((c) => /FROM acordao/.test(c.query)).every((c) => c.params[0] === 'TRT8'));
});

t('acao=peca: sigla vira a forma por extenso na pesquisa (IRPF -> "imposto de renda")', () => {
  assert.strictEqual(interno.consultaDaTese(['isenção', 'IRPF', 'proventos']), 'isenção "imposto de renda" proventos');
  // tese inteira, as 3 primeiras, e tirando a mais comum ate sobrar o que distingue a tese
  assert.deepStrictEqual(interno.variantesDaTese(['prova', 'oficial', 'contemporaneidade', 'sintomas', 'termo'], [270, 47, 10, 3, 879]).map((v) => v.join(' ')),
    ['prova oficial contemporaneidade sintomas termo', 'prova oficial contemporaneidade', 'prova oficial contemporaneidade sintomas', 'oficial contemporaneidade sintomas', 'contemporaneidade sintomas']);
  assert.deepStrictEqual(interno.variantesDaTese(['a', 'b', 'c']), [['a', 'b', 'c'], ['a', 'b']]);
});

t('acao=peca: com acordaos suficientes e nenhum precedente, segue procurando so precedente com menos palavras', async () => {
  interno.limparCache();
  const ch = falsoBanco((c) => {
    if (/unnest/.test(c.query)) return [{ ordem: '1', total: '270' }, { ordem: '2', total: '47' }, { ordem: '3', total: '10' }, { ordem: '4', total: '3' }];
    if (/FROM precedente/.test(c.query)) return c.params[0] === 'contemporaneidade sintomas' ? [PREC(627, 'STJ')] : [];
    return [ACORD('x' + c.params[0], c.params[0]), ACORD('y' + c.params[0], c.params[0])];
  });
  const r = res();
  await handler({ method: 'POST', query: { acao: 'peca' }, headers: { authorization: 'Bearer tok' },
    body: { area: 'previdenciario', termos: 'prova oficial contemporaneidade sintomas' } }, r);
  assert.strictEqual(r.codigo, 200);
  assert.deepStrictEqual(r.corpo.itens.map((i) => [i.id, i.ampliada]),
    [['PREC:627', true], ['TNU:xTNU', false], ['TRPAAP:xTRPAAP', false], ['TRF1:xTRF1', false], ['STJ:xSTJ', false]]);
  // acordaos so na primeira rodada (TNU, Turmas Recursais PA/AP, TRF1 e STJ: ja eram 8); nas outras, so precedentes
  assert.strictEqual(ch.neon.filter((c) => /FROM acordao/.test(c.query)).length, 4);
});

t('acao=peca: sem palavras validas nao consulta o banco', async () => {
  interno.limparCache();
  const ch = falsoBanco(() => []);
  const r = res();
  await handler({ method: 'POST', query: { acao: 'peca' }, headers: { authorization: 'Bearer tok' }, body: { area: 'xyz', termos: '123.456.789-00 a@b.com' } }, r);
  assert.strictEqual(r.codigo, 200);
  assert.deepStrictEqual(r.corpo, { area: 'civel', termos: '', itens: [] });
  assert.strictEqual(ch.neon.length, 0);
});


// ---------- tela (DOM simulado): teses na tela, pedido ao servidor, cartao com "por que serve", citacao ----------
t('tela: separa as teses do texto colado, busca uma tese por pedido e mostra o julgado escapado com a citacao', async () => {
  const vm = require('vm');
  const fs = require('fs');
  const path = require('path');
  const els = {};
  function el(id) {
    const ouvintes = {};
    let html = '';
    const e = {
      id, value: '', checked: false, hidden: false, textContent: '', files: null,
      get innerHTML() { return html; },
      set innerHTML(h) { html = h; (h.match(/id="([^"]+)"/g) || []).forEach((m) => { const i = m.slice(4, -1); if (!els[i]) els[i] = el(i); }); },
      addEventListener: (tipo, f) => { (ouvintes[tipo] = ouvintes[tipo] || []).push(f); },
      _disparar: (tipo, ev) => (ouvintes[tipo] || []).forEach((f) => f(ev)),
      querySelector: (s) => els[s.replace('#', '')] || null, querySelectorAll: () => [], focus() {}, insertAdjacentHTML() {}, scrollIntoView() {},
    };
    return e;
  }
  const pedidos = [];
  const copiado = [];
  const ctx = {
    window: { location: { search: '' }, prompt() {} }, document: {}, navigator: { clipboard: { writeText: async (x) => { copiado.push(x); } } },
    sessionStorage: { getItem: () => 'tok' }, setTimeout, console, URL,
    fetch: async (u, o) => {
      pedidos.push({ u, o });
      return { ok: true, status: 200, json: async () => ({ area: 'civel', termos: 'dano moral descontos', itens: [
        { tipo: 'acordao', id: 'TJAP:1', ampliada: false, julgado: { id: 'TJAP:1', tribunal: 'TJAP', classe: 'Recurso Inominado', numero: '6000001-00.2026.8.03.0001',
          orgao_julgador: 'Turma Recursal', relator: 'Fulano', data_publicacao: '2026-10-01', fonte_data: 'DJEN', ementa: 'Dano moral por descontos <img src=x onerror=alert(1)>.',
          resultado: 'provido', resultado_nome: 'Provido', link: 'https://comunica.pje.jus.br/x', link_nome: 'Abrir inteiro teor' } },
      ] }) };
    },
  };
  ctx.window.document = ctx.document;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'jurisprudencia-peca.js'), 'utf8'), ctx);
  // citacoes e destaque vem da tela principal
  ctx.window.JurisprudenciaUI = { _interno: { destacar: (s) => String(s).replace(/</g, '&lt;'), definirDestaque() {}, fmtData: (d) => d,
    citacaoAcordao: (a) => a.tribunal + ', ' + a.numero + '. Disponível em: ' + a.link + '.', textoParaCopiar: () => '' } };
  const alvo = el('juris-peca');
  ctx.window.JurisprudenciaPeca.montar(alvo);
  ctx.window.JurisprudenciaPeca._interno.carregarParagrafos(ctx.window.VeroPeca.paragrafosDoTexto(
    'DO DANO MORAL\nOs descontos indevidos no benefício geram dano moral. Os descontos atingem verba alimentar e o dano moral é presumido.\nDOS PEDIDOS\nCondenação.'));
  assert.ok(/DO DANO MORAL/.test(els['juris-peca-teses'].innerHTML));
  assert.ok(/1 tese encontrada/.test(els['juris-peca-aviso'].textContent));
  els['juris-peca-teses']._disparar('click', { target: { closest: (s) => (s === '#juris-peca-buscar' ? {} : null) } });
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(pedidos.length, 1);
  assert.strictEqual(pedidos[0].u, '/api/jurisprudencia?acao=peca');
  assert.strictEqual(pedidos[0].o.method, 'POST');
  assert.strictEqual(pedidos[0].o.headers.Authorization, 'Bearer tok');
  const corpo = JSON.parse(pedidos[0].o.body);
  assert.deepStrictEqual(Object.keys(corpo).sort(), ['area', 'termos']); // so area e palavras saem do navegador
  assert.ok(/^dano moral/.test(corpo.termos));
  const html = els['juris-peca-resultados'].innerHTML;
  assert.ok(html.indexOf('<img') === -1, 'ementa nao escapada');
  assert.ok(/Por que serve:<\/strong> Acórdão do TJAP, o tribunal da sua causa; resultado estimado: provido; trata de dano, moral e descontos\./.test(html), html);
  assert.ok(/Nenhum precedente qualificado/.test(html));
  els['juris-peca-resultados']._disparar('click', { target: { closest: (s) => (s === '.juris-peca-copiar' ? { textContent: 'Copiar citação', getAttribute: (a) => (a === 'data-t' ? '0' : '0') } : null) } });
  await new Promise((r) => setTimeout(r, 5));
  assert.strictEqual(copiado[0], 'TJAP, 6000001-00.2026.8.03.0001. Disponível em: https://comunica.pje.jus.br/x.');
});

(async () => {
  let falhas = 0;
  for (const { nome, fn } of fila) {
    try { await fn(); console.log('ok   ' + nome); } catch (e) { falhas++; console.log('FALHA ' + nome + '\n  ' + (e && e.stack || e)); }
  }
  if (falhas) { console.log(falhas + ' teste(s) falharam'); process.exit(1); }
  console.log('todos os ' + fila.length + ' testes passaram');
})();
