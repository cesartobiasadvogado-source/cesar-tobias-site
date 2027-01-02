// Roda com: node tests/jurisprudencia-conferir.test.js
// Conferir as citacoes de uma peca (jurisprudencia-conferir.js + acao=conferir em api/jurisprudencia.js):
// achar as citacoes no texto (CNJ, REsp/RE/ADI, sumula, tema, OJ, IRDR), ler relator/orgao/data/ementa transcrita,
// mandar ao servidor so os identificadores, buscar no banco pelo numero e classificar cada citacao.
const assert = require('assert');

process.env.DASHBOARD_SECRET = 'segredo-de-teste';
process.env.JURIS_LEITURA_URL = 'postgresql://leitor_juris:senha@ep-teste-123-pooler.c-2.us-east-2.aws.neon.tech/jurisprudencia?sslmode=require';
delete process.env.DATAJUD_API_KEY;
const Peca = require('../jurisprudencia-peca.js');
const C = require('../jurisprudencia-conferir.js');
const handler = require('../api/jurisprudencia.js');
const interno = handler._interno;

const fila = [];
function t(nome, fn) { fila.push({ nome, fn }); }

const PECA = [
  'EXCELENTÍSSIMO SENHOR JUIZ DE DIREITO DO JUIZADO ESPECIAL CÍVEL DE MACAPÁ/AP',
  '',
  'Processo nº 6000001-00.2026.8.03.0001',
  '',
  'FULANA DE TAL, brasileira, aposentada, já qualificada nos autos, vem apresentar RÉPLICA.',
  '',
  'DO DIREITO',
  '',
  'A responsabilidade é objetiva, nos termos da Súmula 479 do STJ e do Tema 1124 do STJ. Ver também a Súmula Vinculante 13 e a OJ 394 da SBDI-1 do TST.',
  '',
  '"PROCESSUAL CIVIL E CONSUMIDOR. AGRAVO INTERNO. EMPRÉSTIMO CONSIGNADO. CONTRATAÇÃO ELETRÔNICA FRAUDULENTA. O recurso especial se origina em ação declaratória de inexistência de débito relativa a empréstimo consignado com contratação eletrônica impugnada por fraude."',
  '',
  '(STJ, AgInt no AREsp 3.278.042/AP, Rel. Ministro Humberto Martins, Terceira Turma, julgado em 24/11/2026, DJe 26/11/2026).',
  '',
  'Também no AgInt no REsp 2.274.394/RS, Rel. Min. Nancy Andrighi, Primeira Turma, julgado em 24/11/2026, o STJ reconheceu o dever de indenizar.',
  '',
  'E ainda: TJAP, Apelação Cível nº 6012345-67.2025.8.03.0001, Câmara Única, Rel. Des. João Lages, julgado em 10 de outubro de 2025.',
  '',
  'O STF, no RE 567.985/MT, fixou critérios. No mesmo sentido, a Súmula 80 da TNU e o RR-1234-56.2019.5.08.0001 do TST.',
  '',
  'DOS PEDIDOS',
].join('\n');

function citacoes() { return C.acharCitacoes(Peca.paragrafosDoTexto(PECA)); }
function por(lista, rotulo) { const c = lista.find((x) => x.rotulo.indexOf(rotulo) !== -1); assert.ok(c, 'sem ' + rotulo + ' em ' + lista.map((x) => x.rotulo).join(' | ')); return c; }

t('acha as citacoes e ignora o numero do proprio processo no cabecalho', () => {
  const l = citacoes();
  assert.ok(!l.some((c) => c.numero === '6000001-00.2026.8.03.0001'), 'numero do proprio processo virou citacao');
  const rot = l.map((c) => c.rotulo);
  ['Súmula 479 do STJ', 'Tema 1124 do STJ', 'Súmula Vinculante 13', 'OJ 394', 'AgInt no AREsp 3.278.042', 'AgInt no REsp 2.274.394',
    'TJAP, 6012345-67.2025.8.03.0001', 'RE 567.985', 'Súmula 80 da TNU', 'TST, RR 0001234-56.2019.5.08.0001'].forEach((r) => {
    assert.ok(rot.some((x) => x.indexOf(r) !== -1), r + ' nao achado em ' + rot.join(' | '));
  });
  assert.strictEqual(por(l, 'Tema 1124').especie, 'RR');
  assert.strictEqual(por(l, 'Súmula Vinculante').especie, 'SV');
  assert.strictEqual(por(l, 'OJ 394').especie, 'OJ-SDI1');
  assert.strictEqual(por(l, 'RE 567.985').tribunal, 'STF');
  assert.strictEqual(por(l, 'RR 0001234').tribunal, 'TST');
});

t('le relator, orgao, datas (sem confundir pedaco de numero com data) e a ementa transcrita no paragrafo de cima', () => {
  const l = citacoes();
  const a = por(l, 'AgInt no AREsp');
  assert.strictEqual(a.relator, 'Humberto Martins');
  assert.strictEqual(a.orgao, 'Terceira Turma');
  assert.deepStrictEqual(a.datas, [{ data: '2026-11-24', tipo: 'julgamento' }, { data: '2026-11-26', tipo: 'publicacao' }]);
  assert.ok(/^PROCESSUAL CIVIL E CONSUMIDOR/.test(a.transcricao), a.transcricao);
  const tj = por(l, '6012345-67');
  assert.strictEqual(tj.relator, 'João Lages');
  assert.strictEqual(tj.orgao, 'Câmara Única');
  assert.deepStrictEqual(tj.datas, [{ data: '2025-10-10', tipo: 'julgamento' }]);
  assert.strictEqual(por(l, 'AgInt no REsp').relator, 'Nancy Andrighi');
});

t('para o servidor vao so identificadores, sem texto da peca', () => {
  const p = C.pedidoDoServidor(citacoes());
  p.forEach((c) => {
    Object.keys(c).forEach((k) => assert.ok(['id', 'tipo', 'numero', 'tribunal', 'especie', 'classe'].indexOf(k) !== -1, 'campo ' + k));
  });
  assert.ok(!JSON.stringify(p).match(/FULANA|Humberto|PROCESSUAL|indenizar/i));
});

t('comparacoes: relator, orgao, cobertura da ementa transcrita', () => {
  assert.strictEqual(C.mesmoRelator('Min. Nancy Andrighi', 'NANCY ANDRIGHI'), true);
  assert.strictEqual(C.mesmoRelator('Ministro Humberto Martins', 'SÉRGIO KUKINA'), false);
  assert.strictEqual(C.mesmoRelator('Juiz Reginaldo Andrade', 'Juiz Reginaldo Andrade'), true);
  assert.strictEqual(C.chaveOrgao('Segunda Turma'), C.chaveOrgao('2ª Turma'));
  assert.strictEqual(C.chaveOrgao('SEGUNDA TURMA'), C.chaveOrgao('2ª Turma'));
  assert.ok(C.cobertura('dano moral desconto indevido benefício previdenciário aposentado idoso instituição financeira fraude', 'Fraude de instituição financeira: desconto indevido em benefício previdenciário de aposentado idoso gera dano moral.') > 0.9);
  assert.ok(C.cobertura('cartão de crédito consignado venda casada seguro de vida nulidade cobrança restituição simples', 'Empréstimo consignado. Consumidor idoso. Retenção integral do crédito.') < 0.3);
  assert.strictEqual(C.cobertura('curto demais', 'qualquer'), null);
});

const ACORD = (o) => Object.assign({ tribunal: 'STJ', id_fonte: '1', classe: 'AgInt no AREsp', numero_processo: '3278042', numero_registro: '202602131157', orgao_julgador: 'TERCEIRA TURMA',
  relator: 'HUMBERTO MARTINS', data_julgamento: '2026-11-24', data_publicacao: '2026-11-26',
  ementa: 'PROCESSUAL CIVIL E CONSUMIDOR. AGRAVO INTERNO. AGRAVO EM RECURSO ESPECIAL. AÇÃO DECLARATÓRIA DE INEXISTÊNCIA DE DÉBITO. EMPRÉSTIMO CONSIGNADO. CONTRATAÇÃO ELETRÔNICA FRAUDULENTA. 1. O recurso especial se origina em ação declaratória de inexistência de débito relativa a empréstimo consignado com contratação eletrônica impugnada por fraude.',
  tese_juridica: null, tema: null, informacoes_complementares: null, url_inteiro_teor: null, resultado: 'nao_provido' }, o);
const PREC = (o) => Object.assign({ id: '1', tribunal: 'STJ', especie: 'SUM', numero: '479', questao: null, tese: 'As instituições financeiras respondem objetivamente.', situacao: 'Vigente',
  orgao_julgador: null, data_julgamento: null, atualizado_em: null, url_fonte: null, extras: null }, o);

function res() {
  const r = { codigo: null, corpo: null, status(c) { r.codigo = c; return r; }, json(c) { r.corpo = c; return r; } };
  return r;
}
function falsoBanco(resposta) {
  const chamadas = { neon: [] };
  global.fetch = async (url, opc) => {
    if (url.indexOf('lambda-url') !== -1) return { status: 400, json: async () => ({ erro: 'Envie um arquivo.' }) };
    const corpo = JSON.parse(opc.body);
    chamadas.neon.push(corpo);
    const linhas = resposta(corpo);
    const campos = linhas.length ? Object.keys(linhas[0]) : ['id'];
    return { ok: true, status: 200, json: async () => ({ fields: campos.map((n) => ({ name: n })), rows: linhas.map((l) => campos.map((c) => l[c])) }) };
  };
  return chamadas;
}
function bancoDoTeste(q) {
  const sql = q.query;
  if (/FROM acordao a WHERE a.tribunal = 'STJ'/.test(sql)) return [ACORD({}), ACORD({ id_fonte: '2', classe: 'AgInt no REsp', numero_processo: '2274394', relator: 'SÉRGIO KUKINA', orgao_julgador: 'PRIMEIRA TURMA' })];
  if (/FROM acordao a WHERE a.tribunal = ANY/.test(sql)) return [];
  if (/jsonb_array_elements/.test(sql)) return [PREC({ id: '9', tribunal: 'STF', especie: 'RG', numero: '27', tese: 'Renda per capita.', situacao: 'Há repercussão geral', extras: '{"processos":[{"processo":"567985"}]}', proc: '567985' })];
  if (/FROM precedente p WHERE/.test(sql)) return [PREC({}), PREC({ id: '2', especie: 'RR', numero: '1124', tese: 'Interesse de agir.' }), PREC({ id: '3', tribunal: 'STF', especie: 'SV', numero: '13', situacao: 'Cancelada' })];
  return [];
}

t('acao=conferir: so POST; exige sessao; corpo invalido da 400', async () => {
  interno.limparCache();
  falsoBanco(() => []);
  let r = res();
  await handler({ method: 'GET', query: { acao: 'conferir' }, headers: {}, body: {} }, r);
  assert.strictEqual(r.codigo, 401);
  r = res();
  await handler({ method: 'POST', query: { acao: 'conferir' }, headers: {}, body: {} }, r);
  assert.strictEqual(r.codigo, 401);
  r = res();
  await handler({ method: 'POST', query: { acao: 'conferir' }, headers: { authorization: 'Bearer tok' }, body: 'x' }, r);
  assert.strictEqual(r.codigo, 400);
});

t('acao=conferir: valida o pedido (numero, especie, tribunal) e descarta o resto', () => {
  const v = interno.citacoesDoPedido({ citacoes: [
    { id: 'c1', tipo: 'cnj', numero: '6012345-67.2025.8.03.0001', tribunal: 'TJAP' },
    { id: 'c2', tipo: 'classe', numero: '3278042', classe: 'AgInt no AREsp', tribunal: 'STJ' },
    { id: 'c3', tipo: 'precedente', numero: '479', especie: 'SUM', tribunal: 'STJ' },
    { id: 'c4', tipo: 'precedente', numero: '1', especie: 'DROP TABLE', tribunal: 'STJ' },
    { id: "c5'; --", tipo: 'cnj', numero: '6012345-67.2025.8.03.0001' },
    { id: 'c6', tipo: 'classe', numero: '1', classe: 'REsp', tribunal: 'TJAP' },
  ] });
  assert.deepStrictEqual(v.map((c) => c.id), ['c1', 'c2', 'c3']);
  assert.strictEqual(v[1].base, 'AREsp');
});

t('acao=conferir: busca pelo numero e classifica cada citacao da peca', async () => {
  interno.limparCache();
  const ch = falsoBanco(bancoDoTeste);
  const lista = citacoes();
  const r = res();
  await handler({ method: 'POST', query: { acao: 'conferir' }, headers: { authorization: 'Bearer tok' }, body: { citacoes: C.pedidoDoServidor(lista) } }, r);
  assert.strictEqual(r.codigo, 200, JSON.stringify(r.corpo));
  assert.ok(ch.neon.length <= 8, ch.neon.length + ' consultas'); // 5 da busca + periodo das bases citadas (TJAP, STJ) e contagem da TNU
  const sit = {};
  lista.forEach((c) => { sit[c.rotulo] = C.avaliar(c, r.corpo.resultados[c.id]); });
  const de = (rot) => { const k = Object.keys(sit).find((x) => x.indexOf(rot) !== -1); return sit[k]; };
  // so o numero bate (a peca nao transcreve a tese): nao e "Confirmada" (02/01/2027)
  assert.strictEqual(de('Súmula 479').situacao, 'confira');
  assert.ok(/Só o número foi conferido/.test(de('Súmula 479').motivos[0]));
  assert.strictEqual(de('Tema 1124').situacao, 'confira');
  assert.strictEqual(de('AgInt no AREsp').situacao, 'confirmada');
  assert.deepStrictEqual(de('AgInt no AREsp').conferidos, ['classe', 'relator', 'órgão', 'data', 'ementa']);
  assert.strictEqual(de('AgInt no REsp').situacao, 'divergente');
  assert.ok(/Relator diferente/.test(de('AgInt no REsp').motivos[0]));
  assert.strictEqual(de('Súmula Vinculante 13').situacao, 'divergente'); // cancelada
  assert.strictEqual(de('6012345-67').situacao, 'nao_encontrada');
  assert.strictEqual(de('RE 567.985').situacao, 'confira'); // achado como paradigma do Tema 27
  assert.strictEqual(de('OJ 394').situacao, 'nao_encontrada'); // o banco tem todas as OJs
  assert.strictEqual(de('Súmula 80 da TNU').situacao, 'nao_encontrada'); // o banco tem todas as súmulas da TNU desde 28/12/2026
  assert.strictEqual(de('RR 0001234').situacao, 'fora');
});

t('cobertura lida do banco: periodo de cada base, margem no julgado mais novo e contagem da TNU', async () => {
  const I = handler._interno;
  // sem o banco, valem as datas fixas
  assert.strictEqual(I.coberturaCnj('60123456720258030001', null).desde, '2025-03-10');
  // com o banco: desde nao volta antes do inicio completo; ate = mais novo menos 15 dias
  const bases = { acordaos_tjap: { total: 10, de: '2025-03-10', ate: '2026-12-18' }, acordaos_trt8: { total: 5, de: '2014-01-02', ate: '2026-09-17' },
    acordaos_trf1: { total: 9, de: '2026-05-13', ate: '2026-12-24' }, acordaos_trpaap: { total: 3, de: '2002-09-04', ate: '2025-07-10' },
    acordaos: { total: 7, de: '2025-12-01', ate: '2026-11-26' }, contagem_precedentes: { TNU: { SUM: 90, QO: 60 } } };
  let c = I.coberturaCnj('00012345620195080001', bases);
  assert.deepStrictEqual([c.tipo, c.desde, c.ate], ['periodo', '2014-01-02', '2026-09-02']);
  assert.ok(/de jan\/2014 a 17\/09\/2026/.test(c.texto), c.texto);
  c = I.coberturaCnj('10000001220264013100', bases);
  assert.strictEqual(c.desde, '2026-07-08', 'TRF1 com dias faltando antes de jul/2026');
  assert.ok(/Turmas Recursais PA\/AP até 10\/07\/2025/.test(c.texto), c.texto);
  assert.deepStrictEqual([I.coberturaStj(bases).desde, I.coberturaStj(bases).ate], ['2025-12-01', '2026-11-11']);
  assert.ok(/as 90 súmulas da TNU/.test(I.coberturaPrecedente('TNU', 'SUM', bases).texto));
  assert.ok(/as 60 questões de ordem/.test(I.coberturaPrecedente('TNU', 'QO', bases).texto));
  // acordao do TRT8 de nov/2026 (depois do mais novo da base): fora do banco, nao "nao encontrada"
  const cit = { tipo: 'cnj', datas: [{ data: '2026-11-20', tipo: 'julgamento' }] };
  assert.strictEqual(C.avaliar(cit, { encontrados: [], cobertura: I.coberturaCnj('00012345620195080001', bases) }).situacao, 'fora');
  assert.strictEqual(C.avaliar({ tipo: 'cnj', datas: [{ data: '2026-06-20', tipo: 'julgamento' }] }, { encontrados: [], cobertura: I.coberturaCnj('00012345620195080001', bases) }).situacao, 'nao_encontrada');
  // o servidor le o periodo das bases citadas (uma consulta por base, nao as opcoes inteiras)
  interno.limparCache();
  const ch = falsoBanco((q) => (/min\(data_publicacao\) AS de/.test(q.query) ? [{ n: '10', de: '2025-03-10', ate: '2026-12-18' }] : []));
  const r = res();
  await handler({ method: 'POST', query: { acao: 'conferir' }, headers: { authorization: 'Bearer tok' }, body: { citacoes: [{ id: 'c1', tipo: 'cnj', numero: '6012345-67.2025.8.03.0001', tribunal: 'TJAP' }] } }, r);
  assert.strictEqual(r.codigo, 200);
  assert.strictEqual(r.corpo.resultados.c1.cobertura.ate, '2026-12-03');
  assert.ok(ch.neon.length <= 3, ch.neon.length + ' consultas');
});

t('questao de ordem da TNU: acha, valida e trata a revogada como divergente', () => {
  const l = C.acharCitacoes(['Nos termos da Questão de Ordem nº 13 da TNU, não se admite o pedido.', 'A questão de ordem levantada pela parte não procede.'].map((texto) => ({ texto })));
  assert.deepStrictEqual(l.map((c) => c.rotulo), ['Questão de Ordem 13 da TNU']);
  const v = handler._interno.citacoesDoPedido({ citacoes: C.pedidoDoServidor(l) });
  assert.strictEqual(v[0].especie, 'QO');
  assert.strictEqual(handler._interno.coberturaPrecedente('TNU', 'QO').tipo, 'total');
  const a = C.avaliar(l[0], { encontrados: [{ tipo: 'precedente', via: 'numero', julgado: { tribunal: 'TNU', especie: 'QO', numero: '13', tese: 'x', situacao: 'Revogada em 22/02/2018' } }], cobertura: { tipo: 'total' } });
  assert.strictEqual(a.situacao, 'divergente');
});

t('avaliar: data fora do periodo coberto vira "fora do banco"; ementa transcrita que nao bate vira divergente', () => {
  const c = { tipo: 'classe', tribunal: 'STJ', classe: 'REsp', numero: '1999999', datas: [{ data: '2019-03-12', tipo: 'julgamento' }] };
  const a = C.avaliar(c, { encontrados: [], cobertura: { tipo: 'periodo', desde: '2025-12-28', texto: 'O banco tem 12 meses.' } });
  assert.strictEqual(a.situacao, 'fora');
  const c2 = Object.assign({}, c, { datas: [{ data: '2026-06-01', tipo: 'julgamento' }] });
  assert.strictEqual(C.avaliar(c2, { encontrados: [], cobertura: { tipo: 'periodo', desde: '2025-12-28' } }).situacao, 'nao_encontrada');
  const c3 = { tipo: 'cnj', tribunal: 'TJAP', numero: 'x', datas: [], transcricao: 'RECURSO INOMINADO. CARTÃO DE CRÉDITO CONSIGNADO. VENDA CASADA DE SEGURO DE VIDA. AUSÊNCIA DE CONTRATO ASSINADO. NULIDADE DA COBRANÇA. RESTITUIÇÃO SIMPLES.' };
  const a3 = C.avaliar(c3, { encontrados: [{ tipo: 'acordao', via: 'numero', julgado: { tribunal: 'TJAP', ementa: 'DIREITO DO CONSUMIDOR. EMPRÉSTIMO CONSIGNADO. CONSUMIDOR IDOSO. RETENÇÃO INTEGRAL DO CRÉDITO. DANOS MORAIS CONFIGURADOS.' } }] });
  assert.strictEqual(a3.situacao, 'divergente');
  assert.ok(/não bate/.test(a3.motivos.join(' ')));
});

t('acao=conferir: com DATAJUD_API_KEY, numero CNJ fora do banco e conferido no DataJud (so existencia)', async () => {
  interno.limparCache();
  process.env.DATAJUD_API_KEY = 'chave-teste';
  const pedidos = [];
  const antigo = falsoBanco(() => []);
  const fetchBanco = global.fetch;
  global.fetch = async (url, opc) => {
    if (url.indexOf('datajud') !== -1) { pedidos.push({ url, corpo: JSON.parse(opc.body), auth: opc.headers.Authorization }); return { ok: true, json: async () => ({ hits: { hits: [] } }) }; }
    return fetchBanco(url, opc);
  };
  const r = res();
  await handler({ method: 'POST', query: { acao: 'conferir' }, headers: { authorization: 'Bearer tok' },
    body: { citacoes: [{ id: 'c1', tipo: 'cnj', numero: '1001234-56.2023.8.26.0100', tribunal: 'TJSP' }] } }, r);
  delete process.env.DATAJUD_API_KEY;
  assert.ok(antigo);
  assert.strictEqual(pedidos.length, 1);
  assert.ok(/api_publica_tjsp\/_search$/.test(pedidos[0].url));
  assert.strictEqual(pedidos[0].auth, 'APIKey chave-teste');
  assert.strictEqual(pedidos[0].corpo.query.match.numeroProcesso, '10012345620238260100');
  assert.deepStrictEqual(r.corpo.resultados.c1.datajud.existe, false);
  const a = C.avaliar({ tipo: 'cnj', tribunal: 'TJSP', numero: 'x', datas: [] }, r.corpo.resultados.c1);
  assert.strictEqual(a.situacao, 'nao_encontrada');
});

t('tela: le o texto colado, manda so identificadores e mostra cada citacao com selo, motivo e ementa escapada', async () => {
  const vm = require('vm');
  const fs = require('fs');
  const path = require('path');
  const els = {};
  function el(id) {
    const ouvintes = {};
    let html = '';
    return {
      id, value: '', hidden: true, textContent: '', files: null,
      get innerHTML() { return html; },
      set innerHTML(h) { html = h; (h.match(/id="([^"]+)"/g) || []).forEach((m) => { const i = m.slice(4, -1); if (!els[i]) els[i] = el(i); }); },
      addEventListener: (tipo, f) => { (ouvintes[tipo] = ouvintes[tipo] || []).push(f); },
      _disparar: (tipo, ev) => (ouvintes[tipo] || []).forEach((f) => f(ev)),
      querySelector: (s) => els[s.replace('#', '')] || null, focus() {},
    };
  }
  const pedidos = [];
  const ctx = {
    window: { location: { search: '' } }, document: {}, sessionStorage: { getItem: () => 'tok' }, setTimeout, console, URL, TextDecoder,
    fetch: async (u, o) => {
      pedidos.push({ u, o });
      const ids = JSON.parse(o.body).citacoes;
      const res = {};
      ids.forEach((c) => { res[c.id] = { encontrados: [], cobertura: { tipo: 'total', texto: 'O banco tem as súmulas.' } }; });
      const resp = ids.find((c) => c.especie === 'SUM');
      res[resp.id] = { encontrados: [{ tipo: 'precedente', via: 'numero', julgado: { tribunal: 'STJ', especie: 'SUM', especie_nome: 'Súmula', numero: '479', tese: 'Fraude <img src=x onerror=alert(1)> bancária.', situacao: 'Vigente', link: 'https://pangeabnp.pdpj.jus.br/x' } }], cobertura: { tipo: 'total' } };
      return { ok: true, status: 200, json: async () => ({ resultados: res }) };
    },
  };
  ctx.window.document = ctx.document;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'jurisprudencia-peca.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'jurisprudencia-conferir.js'), 'utf8'), ctx);
  const alvo = el('juris-conferir');
  ctx.window.JurisprudenciaConferir.montar(alvo);
  assert.ok(/Conferir as citações de uma peça/.test(alvo.innerHTML));
  els['juris-conferir-texto'].value = 'DO DIREITO\nNos termos da Súmula 479 do STJ e da Súmula 999 do STJ, a responsabilidade é objetiva.';
  els['juris-conferir-ler-texto']._disparar('click', {});
  await new Promise((r) => setTimeout(r, 10));
  assert.strictEqual(pedidos.length, 1);
  assert.strictEqual(pedidos[0].u, '/api/jurisprudencia?acao=conferir');
  assert.ok(!/responsabilidade|objetiva/.test(pedidos[0].o.body), 'texto da peca foi ao servidor');
  const html = els['juris-conferir-resultado'].innerHTML;
  assert.ok(html.indexOf('<img') === -1, 'tese nao escapada');
  assert.ok(/Confira: 1/.test(html) && /Não encontrada: 1/.test(html) && !/Confirmada: 1/.test(html), html);
  assert.ok(/Só o número foi conferido/.test(html), 'sumula citada sem a tese fica em Confira');
  assert.ok(html.indexOf('Súmula 999') < html.indexOf('Súmula 479'), 'nao encontrada deve vir antes da confira');
  els['juris-conferir-resultado']._disparar('click', { target: { closest: (sel) => (sel === '.juris-conferir-filtro' ? { getAttribute: () => 'confira' } : null) } });
  const filtrado = els['juris-conferir-resultado'].innerHTML; assert.ok(/Ver todas/.test(filtrado) && filtrado.split('<article').length === 2 && !/titulo">Súmula 999/.test(filtrado), filtrado);
});

(async () => {
  let falhas = 0;
  for (const { nome, fn } of fila) {
    try { await fn(); console.log('ok   ' + nome); } catch (e) { falhas++; console.log('FALHA ' + nome + '\n  ' + (e && e.stack || e)); }
  }
  if (falhas) { console.log(falhas + ' teste(s) falharam'); process.exit(1); }
  console.log('todos os ' + fila.length + ' testes passaram');
})();
