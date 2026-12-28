// Roda com: node tests/exito.test.js
// Chance de exito na ficha do processo: calculo no servidor (api/_exito.js, acao=exito) e quadro (exito-ui.js).
const assert = require('assert'); const vm = require('vm'); const fs = require('fs'); const path = require('path');
const dir = path.join(__dirname, '..');

process.env.DASHBOARD_SECRET = 'x';
process.env.JURIS_LEITURA_URL = 'postgres://u:p@ep-principal.us-east-2.aws.neon.tech/db';
const exito = require(path.join(dir, 'api', '_exito.js'));

const SENTENCA = 'PODER JUDICIÁRIO JUSTIÇA DO TRABALHO 8ª VARA DO TRABALHO DE MACAPÁ ATOrd 0000001-11.2026.5.08.0207 ' +
  'RECLAMANTE: MARIA DE SOUZA LIMA RECLAMADO: LOJA EXEMPLO COMERCIO S.A. INTIMAÇÃO Fica V. Sa. intimado ... ' +
  'cujo dispositivo consta a seguir: a autora narra assédio moral pela gerente ... III. DISPOSITIVO ANTE O EXPOSTO, JULGAR PROCEDENTES, ' +
  'EM PARTE, OS PEDIDOS PARA DECLARAR A RESCISÃO INDIRETA DO CONTRATO DE TRABALHO E CONDENAR A RECLAMADA: - Comissões; ' +
  '- 22 horas extras e reflexos; - Danos morais - R$ 20.000,00. IMPROCEDENTES OS DEMAIS PEDIDOS. ' + 'NADA MAIS. '.repeat(30);

(async () => {
  // --- funcoes puras ---
  assert.strictEqual(exito.numeroCnj('0000001-11.2026.5.08.0207'), '0000001-11.2026.5.08.0207');
  assert.strictEqual(exito.numeroCnj('00000011120265080207'), '0000001-11.2026.5.08.0207');
  assert.strictEqual(exito.numeroCnj('123'), null);
  assert.strictEqual(exito.justicaDo('0000001-11.2026.5.08.0207').nome, 'TRT8');
  assert.strictEqual(exito.justicaDo('6000001-00.2026.8.03.0001').nome, 'TJAP');
  assert.strictEqual(exito.justicaDo('1000001-00.2026.4.01.3100').nome, 'TRF1');
  assert.strictEqual(exito.justicaDo('1000001-00.2026.8.26.0100'), null);

  // Temas do dispositivo: dano moral vira "por assedio" quando a sentenca fala em assedio moral; ordem de prioridade.
  assert.deepStrictEqual(exito.temasDaSentenca(SENTENCA).map((t) => t.chave), ['rescisao_indireta', 'assedio_moral', 'comissoes', 'horas_extras']);
  assert.deepStrictEqual(exito.temasDaSentenca(SENTENCA.replace('assédio moral', 'cobrança')).map((t) => t.chave), ['rescisao_indireta', 'dano_moral', 'comissoes', 'horas_extras']);

  // Partes do cabecalho (TRT8, TJAP, Justica Federal); nome com "Re..." no meio nao corta.
  assert.deepStrictEqual(exito.partesDaSentenca(SENTENCA), { ativo: 'MARIA DE SOUZA LIMA', passivo: 'LOJA EXEMPLO COMERCIO S.A' });
  assert.deepStrictEqual(exito.partesDaSentenca('Classe processual: X (436) Autor: ANA REGINA COSTA Réu: BANCO X S/A SENTENÇA'), { ativo: 'ANA REGINA COSTA', passivo: 'BANCO X S/A' });
  assert.deepStrictEqual(exito.partesDaSentenca('CLASSE: PROCEDIMENTO COMUM (7) POLO ATIVO: JOSE MOREIRA REPRESENTANTES POLO ATIVO: ADV - AP1 POLO PASSIVO: INSTITUTO NACIONAL DO SEGURO SOCIAL - INSS S E N T E N Ç A'),
    { ativo: 'JOSE MOREIRA', passivo: 'INSTITUTO NACIONAL DO SEGURO SOCIAL - INSS' });

  // Quem recorreu (modelo novo de ementa).
  assert.strictEqual(exito.recorrenteDaEmenta('RECURSO ORDINÁRIO. I. CASO EM EXAME 1. Recurso ordinário interposto pela parte reclamada contra sentença'), 'reu');
  assert.strictEqual(exito.recorrenteDaEmenta('Recurso ordinário interposto pelo empregado, insistindo na rescisão'), 'autor');
  assert.strictEqual(exito.recorrenteDaEmenta('Recursos ordinários interpostos pelas partes contra sentença'), null);
  assert.strictEqual(exito.recorrenteDaEmenta('EMBARGOS DE DECLARAÇÃO opostos pela reclamada'), null);

  // Taxas: abaixo de 20 recursos, sem porcentagem.
  const t = exito.taxasRecurso({ nao_provido: 95, nao_conhecido: 11, parcialmente_provido: 42, provido: 12, sem: 9 });
  assert.strictEqual(t.n, 160); assert.strictEqual(t.pct_mantida, 66); assert.strictEqual(t.pct_de_pe, 93); assert.strictEqual(t.pct_reforma, 34);
  assert.ok(t.ic_de_pe[0] < 93 && t.ic_de_pe[1] > 93);
  assert.strictEqual(exito.taxasRecurso({ nao_provido: 5, nao_conhecido: 0, parcialmente_provido: 2, provido: 1, sem: 0 }).pct_de_pe, null);

  // --- chanceDeExito com banco simulado ---
  const pedidos = [];
  function servico(respostas) {
    exito.limparCache();
    return exito.criar({
      urlDoTribunal: (t) => 'url-' + t,
      tipoSql: '(TIPO)',
      consultar: async (sql, params, url) => {
        pedidos.push({ sql, params, url });
        if (/WITH ids AS/.test(sql)) return respostas.segundo || [];
        if (/mesma_vara/.test(sql)) return respostas.primeiro || [];
        if (/left\(a\.ementa, 1500\) AS cabecalho/.test(sql)) return respostas.acordao && params[0] === 'TRT8' ? respostas.acordao : [];
        return respostas.sentenca || [];
      },
    });
  }

  // Sentenca publicada, sem acordao: recursos da re nos temas da sentenca, por tema e por turma.
  pedidos.length = 0;
  let r = await servico({
    sentenca: [{ orgao_julgador: '8ª Vara do Trabalho de Macapá', relator: 'Juíza X', data_publicacao: '2026-10-23', resultado: 'procedente', ementa: SENTENCA }],
    segundo: [
      { tema: 'rescisao_indireta', turma: '1ª Turma', resultado: 'nao_provido', n: '60' },
      { tema: 'rescisao_indireta', turma: '2ª Turma', resultado: 'nao_provido', n: '46' },
      { tema: 'rescisao_indireta', turma: '1ª Turma', resultado: 'parcialmente_provido', n: '42' },
      { tema: 'rescisao_indireta', turma: '2ª Turma', resultado: 'provido', n: '12' },
      { tema: 'rescisao_indireta', turma: '1ª Turma', resultado: 'sem', n: '9' },
      { tema: 'comissoes', turma: '1ª Turma', resultado: 'nao_provido', n: '3' },
    ],
  }).chanceDeExito({ numero: '0000001-11.2026.5.08.0207', orgao: '8ª Vara do Trabalho de Macapá' });
  assert.strictEqual(r.fase, 'sentenca');
  assert.strictEqual(r.sentenca.partes.ativo, 'MARIA DE SOUZA LIMA');
  assert.strictEqual(r.segundo_grau.recorrente, 'reu');
  assert.strictEqual(r.segundo_grau.principal.chave, 'rescisao_indireta');
  assert.strictEqual(r.segundo_grau.temas[0].n, 160);
  assert.strictEqual(r.segundo_grau.temas[0].pct_de_pe, 93);
  assert.strictEqual(r.segundo_grau.temas[0].sem_resultado, 9);
  assert.strictEqual(r.segundo_grau.temas.find((x) => x.chave === 'comissoes').pct_mantida, null);
  assert.deepStrictEqual(r.segundo_grau.por_turma.map((x) => [x.turma, x.n]), [['1ª Turma', 102], ['2ª Turma', 58]]);
  const sqlSegundo = pedidos.find((p) => /WITH ids AS/.test(p.sql));
  assert.strictEqual(sqlSegundo.url, 'url-TRT8');
  assert.strictEqual(sqlSegundo.params[sqlSegundo.params.length - 1], 'reu');
  assert.ok(sqlSegundo.params.indexOf('rescisao & indireta') !== -1);
  // Nada do texto da sentenca vai para o SQL; so tsquery fixas da lista de temas.
  assert.ok(!sqlSegundo.sql.includes('MARIA'));
  // Cache: a segunda chamada nao consulta o banco.
  const antes = pedidos.length;
  await exito.criar({ urlDoTribunal: () => 'x', tipoSql: '(TIPO)', consultar: async () => { throw new Error('nao devia consultar'); } })
    .chanceDeExito({ numero: '0000001-11.2026.5.08.0207', orgao: '8ª Vara do Trabalho de Macapá' });
  assert.strictEqual(pedidos.length, antes);

  // Improcedente: o autor e quem recorre.
  r = await servico({
    sentenca: [{ orgao_julgador: 'V', relator: 'J', data_publicacao: '2026-10-23', resultado: 'improcedente', ementa: SENTENCA }],
    segundo: [],
  }).chanceDeExito({ numero: '0000001-11.2026.5.08.0207' });
  assert.strictEqual(r.segundo_grau.recorrente, 'autor');

  // Acordao no banco: vale o acordao (sem estatistica de 2o grau).
  r = await servico({
    sentenca: [{ orgao_julgador: 'V', relator: 'J', data_publicacao: '2026-10-23', resultado: 'procedente', ementa: SENTENCA }],
    acordao: [{ tribunal: 'TRT8', id_fonte: 'x', orgao_julgador: '3ª Turma', relator: 'R', data_publicacao: '2027-03-10', resultado: 'nao_provido', cabecalho: 'Recurso ordinário interposto pela reclamada contra sentença' }],
  }).chanceDeExito({ numero: '0000001-11.2026.5.08.0207' });
  assert.strictEqual(r.fase, 'acordao');
  assert.strictEqual(r.acordao.recorrente, 'reu');
  assert.strictEqual(r.segundo_grau, undefined);

  // Antes da sentenca: taxa da vara (mesma grafia sem acento) e do tribunal.
  pedidos.length = 0;
  r = await servico({
    primeiro: [
      { mesma_vara: 't', resultado: 'procedente', n: '30' }, { mesma_vara: 't', resultado: 'improcedente', n: '10' },
      { mesma_vara: 'f', resultado: 'parcialmente_procedente', n: '50' }, { mesma_vara: 'f', resultado: 'improcedente', n: '50' },
      { mesma_vara: 'f', resultado: 'extinto', n: '9' },
    ],
  }).chanceDeExito({ numero: '6000001-00.2026.8.03.0001', orgao: '1ª Vara Cível de Macapá' });
  assert.strictEqual(r.fase, 'antes_sentenca');
  assert.strictEqual(r.tribunal, 'TJAP');
  assert.strictEqual(r.primeiro_grau.vara.pct, 75);
  assert.strictEqual(r.primeiro_grau.tribunal.pct, 57);
  assert.strictEqual(r.primeiro_grau.tribunal.total, 149);
  const sqlPrimeiro = pedidos.find((p) => /mesma_vara/.test(p.sql));
  assert.strictEqual(sqlPrimeiro.url, 'url-TJAPS');
  assert.strictEqual(sqlPrimeiro.params[1], '1a vara civel de macapa');

  // Civel (TJAP) e federal: temas e quem recorreu.
  const SENT_JEC = 'PODER JUDICIÁRIO DO ESTADO DO AMAPÁ 3º JUIZADO ESPECIAL CÍVEL DE MACAPÁ Classe: PROCEDIMENTO DO JUIZADO ESPECIAL CÍVEL ' +
    'Autor: ANA COSTA Réu: BANCO EXEMPLO S.A. SENTENÇA Trata-se de ação por negativação indevida do nome da autora. ' +
    'Ante o exposto, JULGO PROCEDENTES os pedidos para declarar inexistente o débito e condenar o réu em danos morais de R$ 5.000,00.';
  assert.deepStrictEqual(exito.temasDaSentenca(SENT_JEC, 'civel').map((x) => x.chave), ['negativacao', 'dano_moral']);
  assert.deepStrictEqual(exito.temasDaSentenca('Benefício assistencial ao deficiente (LOAS). Ante o exposto, JULGO IMPROCEDENTE o pedido de benefício assistencial.', 'federal').map((x) => x.chave), ['bpc']);
  assert.strictEqual(exito.recorrenteDaEmenta('Recurso inominado interposto pelo Banco X S.A. contra sentença', 'civel'), 'reu');
  assert.strictEqual(exito.recorrenteDaEmenta('Apelação cível interposta contra sentença que julgou improcedentes os pedidos', 'civel'), 'autor');
  assert.strictEqual(exito.recorrenteDaEmenta('Recurso interposto pelo INSS contra sentença que concedeu o benefício', 'federal'), 'reu');
  assert.strictEqual(exito.recorrenteDaEmenta('Recurso interposto pela parte autora contra sentença', 'federal'), 'autor');
  assert.deepStrictEqual(exito.partesDaSentenca('POLO ATIVO: R. C. G. C TUTOR: MARIA X POLO PASSIVO: INSTITUTO NACIONAL DO SEGURO SOCIAL - INSS S E N T E N Ç A'),
    { ativo: 'R. C. G. C', passivo: 'INSTITUTO NACIONAL DO SEGURO SOCIAL - INSS' });

  // Juizado do TJAP: rota da Turma Recursal; uma so turma, sem tabela por orgao.
  pedidos.length = 0;
  r = await servico({
    sentenca: [{ orgao_julgador: '3º Juizado Especial Cível de Macapá', classe: 'PROCEDIMENTO DO JUIZADO ESPECIAL CÍVEL', relator: 'J', data_publicacao: '2026-12-01', resultado: 'procedente', ementa: SENT_JEC }],
    segundo: [
      { tema: 'negativacao', turma: 'Turma Recursal', resultado: 'nao_provido', n: '57' },
      { tema: 'negativacao', turma: 'Turma Recursal', resultado: 'parcialmente_provido', n: '16' },
      { tema: 'negativacao', turma: 'Turma Recursal', resultado: 'provido', n: '2' },
    ],
  }).chanceDeExito({ numero: '6000001-00.2026.8.03.0001' });
  assert.strictEqual(r.area, 'civel');
  assert.strictEqual(r.segundo_grau.orgao, 'Turma Recursal do TJAP');
  assert.strictEqual(r.segundo_grau.desde, null);
  assert.strictEqual(r.segundo_grau.principal.chave, 'negativacao');
  assert.strictEqual(r.segundo_grau.temas[0].pct_mantida, 76);
  assert.strictEqual(r.segundo_grau.por_turma.length, 0);
  let sqlCivel = pedidos.find((p) => /WITH ids AS/.test(p.sql));
  assert.strictEqual(sqlCivel.url, 'url-TJAP');
  assert.ok(/Recurso Inominado Cível/.test(sqlCivel.sql));

  // Vara comum do TJAP: apelacao na Camara Unica (sem a Turma Recursal).
  pedidos.length = 0;
  await servico({
    sentenca: [{ orgao_julgador: '4ª Vara Cível de Macapá', classe: 'PROCEDIMENTO COMUM CÍVEL', relator: 'J', data_publicacao: '2026-12-01', resultado: 'procedente', ementa: SENT_JEC }],
  }).chanceDeExito({ numero: '6000002-00.2026.8.03.0001' });
  sqlCivel = pedidos.find((p) => /WITH ids AS/.test(p.sql));
  assert.ok(/Apelação Cível/.test(sqlCivel.sql) && /<> 'Turma Recursal'/.test(sqlCivel.sql));

  // JEF: Turmas Recursais PA/AP; vara federal: TRF1.
  pedidos.length = 0;
  const SENT_JEF = 'JUIZADO ESPECIAL FEDERAL POLO ATIVO: JOSE X POLO PASSIVO: INSTITUTO NACIONAL DO SEGURO SOCIAL - INSS S E N T E N Ç A Pedido de benefício assistencial (LOAS). JULGO IMPROCEDENTE o pedido de benefício assistencial.';
  r = await servico({
    sentenca: [{ orgao_julgador: '5ª Vara Federal de Juizado Especial Cível da SJAP', classe: 'PROCEDIMENTO DO JUIZADO ESPECIAL CÍVEL', relator: 'J', data_publicacao: '2026-12-01', resultado: 'improcedente', ementa: SENT_JEF }],
  }).chanceDeExito({ numero: '1000001-00.2026.4.01.3100' });
  assert.strictEqual(r.segundo_grau.recorrente, 'autor');
  assert.strictEqual(pedidos.find((p) => /WITH ids AS/.test(p.sql)).url, 'url-TRPAAP');
  pedidos.length = 0;
  await servico({
    sentenca: [{ orgao_julgador: '2ª Vara Federal Cível da SJAP', classe: 'PROCEDIMENTO COMUM CÍVEL', relator: 'J', data_publicacao: '2026-12-01', resultado: 'improcedente', ementa: SENT_JEF }],
  }).chanceDeExito({ numero: '1000002-00.2026.4.01.3100' });
  assert.strictEqual(pedidos.find((p) => /WITH ids AS/.test(p.sql)).url, 'url-TRF1');

  // Sentenca sem tema conhecido: avisa em vez de calcular.
  r = await servico({
    sentenca: [{ orgao_julgador: '1ª Vara Cível', classe: 'PROCEDIMENTO COMUM CÍVEL', relator: 'J', data_publicacao: '2026-12-01', resultado: 'procedente', ementa: 'Usucapião. JULGO PROCEDENTE o pedido.' }],
  }).chanceDeExito({ numero: '6000003-00.2026.8.03.0001' });
  assert.ok(!r.segundo_grau);
  assert.strictEqual(r.sem_temas, true);

  // Numero fora do TRT8, TJAP e TRF1, e numero invalido.
  assert.strictEqual((await servico({}).chanceDeExito({ numero: '1000001-00.2026.8.26.0100' })).motivo, 'tribunal');
  assert.strictEqual((await servico({}).chanceDeExito({ numero: 'abc' })).motivo, 'numero');

  // --- acao=exito no handler (sessao conferida, depois o calculo) ---
  const handler = require(path.join(dir, 'api', 'jurisprudencia.js'));
  const chamadas = [];
  global.fetch = async (url, opcoes) => {
    chamadas.push(url);
    if (/lambda-url/.test(url)) return { ok: false, status: 400, json: async () => ({ erro: 'Envie um arquivo.' }) };
    return { ok: true, status: 200, json: async () => ({ fields: [], rows: [] }) };
  };
  let status = 0; let corpo = null;
  const res = { status(s) { status = s; return this; }, json(c) { corpo = c; return this; } };
  await handler({ method: 'GET', query: { acao: 'exito', numero: '1000001-00.2026.8.26.0100' }, headers: { authorization: 'Bearer abc' } }, res);
  assert.strictEqual(status, 200);
  assert.strictEqual(corpo.motivo, 'tribunal');
  await handler({ method: 'GET', query: { acao: 'exito', numero: '1000001-00.2026.8.26.0100' }, headers: {} }, res);
  assert.strictEqual(status, 401);

  // --- quadro (exito-ui.js) ---
  const ctx = { window: {}, console, sessionStorage: { getItem: () => 't' }, fetch: async () => ({}) };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(dir, 'exito-ui.js'), 'utf8'), ctx);
  const ui = ctx.window.ExitoUI._interno;
  const partes = { ativo: 'MARIA DE SOUZA LIMA', passivo: 'LOJA EXEMPLO COMERCIO S.A' };
  assert.strictEqual(ui.ladoDoCliente('Maria de Souza Lima', partes), 'ativo');
  assert.strictEqual(ui.ladoDoCliente('Loja Exemplo Comércio', partes), 'passivo');
  assert.strictEqual(ui.ladoDoCliente('Maria', partes), null);
  assert.strictEqual(ui.ladoDoCliente('João Pereira', partes), null);

  const dados = await servico({
    sentenca: [{ orgao_julgador: '8ª Vara do Trabalho de Macapá', relator: 'J', data_publicacao: '2026-10-23', resultado: 'procedente', ementa: SENTENCA }],
    segundo: [
      { tema: 'rescisao_indireta', turma: '1ª Turma', resultado: 'nao_provido', n: '106' },
      { tema: 'rescisao_indireta', turma: '1ª Turma', resultado: 'parcialmente_provido', n: '42' },
      { tema: 'rescisao_indireta', turma: '1ª Turma', resultado: 'provido', n: '12' },
    ],
  }).chanceDeExito({ numero: '0000001-11.2026.5.08.0207' });
  let html = ui.montarQuadro(JSON.parse(JSON.stringify(dados)), { cliente_nome: 'Maria de Souza Lima', orgao_julgador: '1ª Turma' });
  assert.ok(html.includes('Chance de manter a sentença'));
  assert.ok(html.includes('93%'));
  assert.ok(html.includes('seu cliente é o autor'));
  assert.ok(html.includes('deste processo'));
  assert.ok(html.includes('não previsão'));
  html = ui.montarQuadro(JSON.parse(JSON.stringify(dados)), { cliente_nome: 'Loja Exemplo Comércio', orgao_julgador: '' });
  assert.ok(html.includes('Chance de reformar a sentença'));
  assert.ok(html.includes('34%'));
  // Juizado do TJAP: o texto fala da Turma Recursal, sem "reclamante" e sem ano de corte.
  const dadosJec = await servico({
    sentenca: [{ orgao_julgador: '3º Juizado Especial Cível de Macapá', classe: 'PROCEDIMENTO DO JUIZADO ESPECIAL CÍVEL', relator: 'J', data_publicacao: '2026-12-01', resultado: 'procedente', ementa: SENT_JEC }],
    segundo: [
      { tema: 'negativacao', turma: 'Turma Recursal', resultado: 'nao_provido', n: '57' },
      { tema: 'negativacao', turma: 'Turma Recursal', resultado: 'parcialmente_provido', n: '16' },
      { tema: 'negativacao', turma: 'Turma Recursal', resultado: 'provido', n: '2' },
    ],
  }).chanceDeExito({ numero: '6000009-00.2026.8.03.0001' });
  html = ui.montarQuadro(JSON.parse(JSON.stringify(dadosJec)), { cliente_nome: 'Ana Costa' });
  assert.ok(html.includes('julgados por Turma Recursal do TJAP, no tema'));
  assert.ok(!html.includes('reclamante') && !html.includes('desde'));
  assert.ok(html.includes('Chance de manter a sentença'));
  assert.ok(!html.includes('por órgão julgador:'));
  html = ui.montarQuadro({ suportado: false, motivo: 'tribunal' }, {});
  assert.ok(html.includes('TRT8, do TJAP'));
  // Nome com tag nao vira HTML.
  const perigoso = JSON.parse(JSON.stringify(dados)); perigoso.sentenca.vara = '<img src=x onerror=alert(1)>';
  assert.ok(!ui.montarQuadro(perigoso, { cliente_nome: 'x' }).includes('<img'));

  // A ficha tem o lugar do quadro e chama o montar; a pagina de processos carrega o script e o css.
  const app = fs.readFileSync(path.join(dir, 'painel-app.js'), 'utf8');
  assert.ok(app.includes('id="procficha-exito"'));
  assert.ok(app.includes("window.ExitoUI.montar(document.getElementById('procficha-exito'), processo)"));
  const pagina = fs.readFileSync(path.join(dir, 'painel-processos.html'), 'utf8');
  assert.ok(/<script src="exito-ui\.js\?v=\d{8}-\d+"><\/script>/.test(pagina));
  assert.ok(/<link rel="stylesheet" href="exito\.css\?v=\d{8}-\d+">/.test(pagina));

  console.log('exito: ok');
})().catch((e) => { console.error(e); process.exit(1); });
