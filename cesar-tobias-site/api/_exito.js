// Chance de exito do processo, pela estatistica do banco de jurisprudencia (acao=exito em api/jurisprudencia.js).
// Nao preve o caso: mostra a taxa historica de casos parecidos, na fase em que o processo esta hoje. Cada vez que a
// ficha abre, o calculo e refeito com o que o banco tem naquele momento; como os coletores trazem sentencas (todo dia)
// e acordaos (toda semana), o numero muda sozinho quando o processo anda (sentenca publicada, acordao julgado).
//   - antes da sentenca: se a ficha traz o assunto (DataJud/classe), procedencia do autor nos casos daquele tema na
//     vara e no tribunal; sem tema (ou com poucos casos do tema), a taxa geral da vara/tribunal vai so como contexto,
//     sem destaque e sem cara de chance do caso (e taxa do autor: para o reu, le-se ao contrario);
//   - sentenca publicada (e o 2o grau ainda nao julgou): como o 2o grau julgou recursos parecidos (mesma parte
//     recorrendo, mesmos temas da sentenca). TRT8: Turmas, desde 2023 (modelo de ementa que diz quem recorreu).
//     TJAP: Turma Recursal (recurso inominado, processo de juizado) ou Camara Unica/Pleno (apelacao), desde mar/2025.
//     Justica Federal: Turmas Recursais PA/AP (processo de JEF, ate jul/2025) ou TRF1 (apelacao, desde jul/2026);
//   - acordao no banco: o resultado do proprio acordao.
// Nada e gravado. O nome do cliente nunca chega aqui: o servidor devolve as partes da sentenca (publicada no DJEN) e a
// tela decide de que lado o cliente esta.
// O prefixo "_" impede a Vercel de publicar este arquivo como rota.

// Segmento J.TR do numero CNJ -> bases do banco de jurisprudencia.
// Rotas do recurso: o processo de juizado (classe da sentenca com "juizado") vai a Turma Recursal; o resto, ao tribunal.
// classe: filtro SQL dos acordaos que sao julgamento do recurso contra sentenca (sem agravo, embargos, MS...).
const JUSTICAS = {
  '5.08': {
    nome: 'TRT8', sentencas: 'TRT8S', acordaos: ['TRT8'], area: 'trabalho',
    rotas: { comum: { base: 'TRT8', nome: 'Turmas do TRT8', desde: '2023-01-01', classe: "coalesce(a.classe, '') IN ('ROT', 'RORSum', '') AND a.orgao_julgador LIKE '%Turma'" } },
  },
  '8.03': {
    nome: 'TJAP', sentencas: 'TJAPS', acordaos: ['TJAP'], area: 'civel',
    rotas: {
      juizado: { base: 'TJAP', nome: 'Turma Recursal do TJAP', desde: '2025-03-01', classe: "a.classe = 'Recurso Inominado Cível'" },
      comum: { base: 'TJAP', nome: 'Câmara Única e Pleno do TJAP', desde: '2025-03-01', classe: "a.classe IN ('Apelação Cível', 'Apelação / Remessa Necessária', 'Remessa Necessária Cível') AND coalesce(a.orgao_julgador, '') <> 'Turma Recursal'" },
    },
  },
  '4.01': {
    nome: 'TRF1', sentencas: 'TRF1S', acordaos: ['TRF1', 'TRPAAP'], area: 'federal',
    rotas: {
      juizado: { base: 'TRPAAP', nome: 'Turmas Recursais PA/AP', desde: null, nota: 'A base das Turmas Recursais PA/AP vai só até julho de 2025 (o CJF parou de publicar depois disso).', classe: "a.classe ~* '^recurso contra senten'" },
      comum: { base: 'TRF1', nome: 'Turmas do TRF1', desde: null, classe: "a.classe ~* '^(apela|remessa)'" },
    },
  },
};
const MIN_CASOS = 20;
const MAX_TEMAS = 5;
const CACHE_MS = 12 * 60 * 60 * 1000;
const cache = new Map();

function numeroCnj(v) {
  const d = String(v || '').replace(/\D/g, '');
  if (d.length !== 20) return null;
  return d.slice(0, 7) + '-' + d.slice(7, 9) + '.' + d.slice(9, 13) + '.' + d.slice(13, 14) + '.' + d.slice(14, 16) + '.' + d.slice(16);
}
function justicaDo(numero) { return numero ? JUSTICAS[numero.slice(16, 20)] || null : null; }

// Texto sem acento, minusculo e com um espaco so (o banco faz o mesmo com f_unaccent nas consultas; NFKD troca
// tambem o 'ª' e o 'º' por 'a' e 'o', como o f_unaccent).
function normal(t) {
  return String(t || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

// Temas da Justica do Trabalho, na ordem de prioridade (o primeiro achado e o tema principal do quadro).
// achar: procura no dispositivo da sentenca; busca: tsquery do indice de busca dos acordaos (portugues, sem acento).
const TEMAS_TRABALHO = [
  { chave: 'vinculo', nome: 'Vínculo de emprego', achar: /vinculo (de emprego|empregaticio)/, busca: 'vinculo & (emprego | empregaticio)' },
  { chave: 'rescisao_indireta', nome: 'Rescisão indireta', achar: /rescisao indireta/, busca: 'rescisao & indireta' },
  { chave: 'justa_causa', nome: 'Justa causa', achar: /justa causa/, busca: 'justa & causa' },
  { chave: 'doenca_acidente', nome: 'Doença ocupacional ou acidente', achar: /doenca ocupacional|doenca do trabalho|acidente d[eo] trabalho/, busca: '(doenca & ocupacional) | (acidente & trabalho)' },
  { chave: 'insalubridade', nome: 'Adicional de insalubridade', achar: /insalubridade/, busca: 'insalubridade' },
  { chave: 'periculosidade', nome: 'Adicional de periculosidade', achar: /periculosidade/, busca: 'periculosidade' },
  { chave: 'assedio_moral', nome: 'Dano moral por assédio', achar: null, busca: 'assedio & moral' },
  { chave: 'dano_moral', nome: 'Dano moral', achar: /danos? mora(l|is)|dano extrapatrimonial/, busca: 'dano & moral' },
  { chave: 'estabilidade', nome: 'Estabilidade', achar: /estabilidade|garantia provisoria de emprego/, busca: 'estabilidade' },
  { chave: 'acumulo_funcao', nome: 'Acúmulo ou desvio de função', achar: /acumulo de funco|acumulo de funcao|desvio de funcao/, busca: '(acumulo | desvio) & funcao' },
  { chave: 'equiparacao', nome: 'Equiparação salarial', achar: /equiparacao salarial/, busca: 'equiparacao & salarial' },
  { chave: 'comissoes', nome: 'Comissões', achar: /comisso/, busca: 'comissoes | comissao' },
  { chave: 'horas_extras', nome: 'Horas extras', achar: /horas? extras?|sobrejornada/, busca: 'horas & extras' },
  { chave: 'intervalo', nome: 'Intervalo intrajornada', achar: /intervalo intrajornada/, busca: 'intervalo & intrajornada' },
];

// Temas civeis (TJAP) e federais (Justica Federal), tambem na ordem de prioridade (o mais especifico primeiro).
const TEMAS_CIVEIS = [
  { chave: 'consignado', nome: 'Empréstimo ou cartão consignado', achar: /emprestimos? consignados?|cartao de credito consignado|reserva de margem|\brmc\b|\brcc\b/, busca: '(emprestimo & consignado) | (cartao & consignado) | (reserva & margem)' },
  { chave: 'financiamento_veiculo', nome: 'Financiamento de veículo', achar: /financiamento de veiculo|alienacao fiduciaria|busca e apreensao/, busca: '(financiamento & veiculo) | (alienacao & fiduciaria) | (busca & apreensao)' },
  { chave: 'tarifas', nome: 'Tarifas bancárias e seguro prestamista', achar: /tarifa de (avaliacao|registro|cadastro)|seguro prestamista|venda casada/, busca: '(tarifa & (avaliacao | registro | cadastro)) | (seguro & prestamista) | (venda & casada)' },
  { chave: 'revisional', nome: 'Revisão de contrato e juros', achar: /revisional|revisao (de|do) contrato|juros remuneratorios|juros abusivos|capitalizacao de juros/, busca: '((revisao | revisional) & contrato) | (juros & (remuneratorios | abusivos))' },
  { chave: 'negativacao', nome: 'Negativação indevida', achar: /negativacao|inscricao indevida|cadastros? de (inadimplentes|protecao ao credito)|orgaos de protecao ao credito/, busca: 'negativacao | (inscricao & indevida) | (cadastro & inadimplentes) | (protecao & credito)' },
  { chave: 'plano_saude', nome: 'Plano de saúde', achar: /plano de saude|operadora de (plano|saude)/, busca: 'plano & saude' },
  { chave: 'saude_publica', nome: 'Saúde pública (medicamento, tratamento)', achar: /fornecimento de medicamento|fornecimento de tratamento|tratamento fora de domicilio|cirurgia/, busca: '(fornecimento & (medicamento | tratamento)) | (tratamento & fora & domicilio)' },
  { chave: 'energia', nome: 'Energia elétrica', achar: /energia eletrica|fornecimento de energia/, busca: 'energia & eletrica' },
  { chave: 'telefonia', nome: 'Telefonia e internet', achar: /telefonia|servico de internet|linha telefonica/, busca: 'telefonia | (servico & internet)' },
  { chave: 'transporte_aereo', nome: 'Transporte aéreo', achar: /transporte aereo|companhia aerea|cancelamento de voo|atraso de voo|extravio de bagagem/, busca: '(transporte & aereo) | (companhia & aerea) | voo | bagagem' },
  { chave: 'servidor', nome: 'Servidor público', achar: /servidora? publica?o?|progressao funcional|piso salarial|contrato temporario|gratificacao/, busca: '(servidor & publico) | (progressao & funcional) | (piso & salarial) | (contrato & temporario)' },
  { chave: 'seguro', nome: 'Seguro', achar: /dpvat|seguro de vida|indenizacao securitaria/, busca: 'dpvat | (seguro & vida) | (indenizacao & securitaria)' },
  { chave: 'vicio_produto', nome: 'Vício do produto ou serviço', achar: /vicio do produto|vicio do servico|produto defeituoso/, busca: '(vicio & (produto | servico)) | (produto & defeituoso)' },
  { chave: 'repeticao_indebito', nome: 'Repetição do indébito', achar: /repeticao do indebito|restituicao em dobro/, busca: '(repeticao & indebito) | (restituicao & dobro)' },
  { chave: 'dano_moral', nome: 'Dano moral', achar: /danos? mora(l|is)/, busca: 'dano & moral' },
];
const TEMAS_FEDERAIS = [
  { chave: 'bpc', nome: 'BPC/LOAS', achar: /beneficio assistencial|prestacao continuada|\bloas\b|amparo social/, busca: '(beneficio & assistencial) | (prestacao & continuada) | loas' },
  { chave: 'salario_maternidade', nome: 'Salário-maternidade', achar: /salario.maternidade/, busca: 'salario & maternidade' },
  { chave: 'rural', nome: 'Aposentadoria rural / segurado especial', achar: /segurad[oa] especial|(aposentadoria|trabalhador[a]?|atividade) (por idade )?rural/, busca: '(segurado & especial) | (aposentadoria & rural) | (trabalhador & rural)' },
  { chave: 'incapacidade', nome: 'Benefício por incapacidade', achar: /auxilio.doenca|auxilio por incapacidade|aposentadoria por (invalidez|incapacidade)/, busca: '(auxilio & doenca) | (auxilio & incapacidade) | (aposentadoria & (invalidez | incapacidade))' },
  { chave: 'pensao_morte', nome: 'Pensão por morte', achar: /pensao por morte/, busca: 'pensao & morte' },
  { chave: 'aposentadoria_especial', nome: 'Aposentadoria especial / tempo especial', achar: /aposentadoria especial|tempo especial|atividade especial/, busca: '(aposentadoria & especial) | (tempo & especial) | (atividade & especial)' },
  { chave: 'aposentadoria', nome: 'Aposentadoria por idade ou tempo', achar: /aposentadoria (por idade|por tempo de contribuicao|programada)/, busca: '(aposentadoria & idade) | (aposentadoria & tempo & contribuicao)' },
  { chave: 'isencao_ir', nome: 'Isenção de imposto de renda', achar: /isencao (do |de )?imposto de renda|molestia grave|isencao do irpf/, busca: '(isencao & imposto & renda) | (molestia & grave)' },
  { chave: 'fgts', nome: 'FGTS', achar: /\bfgts\b/, busca: 'fgts' },
  { chave: 'servidor', nome: 'Servidor público federal', achar: /servidora? publica?o?/, busca: 'servidor & publico' },
];
const TEMAS_POR_AREA = { trabalho: TEMAS_TRABALHO, civel: TEMAS_CIVEIS, federal: TEMAS_FEDERAIS };

// Dispositivo = o que vem depois da ultima palavra "dispositivo" (ou o fim da sentenca, se ela nao tiver a palavra).
function dispositivo(texto) {
  const t = normal(texto);
  const i = t.lastIndexOf('dispositivo');
  return i !== -1 && t.length - i > 200 ? t.slice(i) : t.slice(-4000);
}
function vezes(re, t) { return (t.match(new RegExp(re.source, 'g')) || []).length; }
// Temas da sentenca. Trabalho: os do dispositivo (dano moral vira "por assedio" quando a sentenca fala em assedio moral).
// Civel e federal: o tema e a natureza da causa, entao vale o que esta no dispositivo ou aparece 2 vezes ou mais no texto.
function temasDaSentenca(texto, area) {
  const lista = TEMAS_POR_AREA[area || 'trabalho'] || TEMAS_TRABALHO;
  const disp = dispositivo(texto);
  const todo = normal(texto);
  const achados = [];
  if (lista === TEMAS_TRABALHO) {
    const assedio = /assedio moral/.test(todo);
    lista.forEach((t) => {
      if (t.chave === 'assedio_moral') return;
      if (!t.achar.test(disp)) return;
      if (t.chave === 'dano_moral' && assedio) { achados.push(lista.find((x) => x.chave === 'assedio_moral')); return; }
      achados.push(t);
    });
  } else {
    lista.forEach((t) => { if (t.achar.test(disp) || vezes(t.achar, todo) >= 2) achados.push(t); });
  }
  // Mantem a ordem de prioridade da lista (assedio fica no lugar dele, antes de dano moral).
  const ordem = lista.map((t) => t.chave);
  return achados.sort((a, b) => ordem.indexOf(a.chave) - ordem.indexOf(b.chave)).slice(0, MAX_TEMAS);
}

// Tema a partir do assunto/classe da ficha (antes da sentenca nao ha texto de sentenca): o primeiro tema da lista
// cuja regra casa com o assunto. Assunto generico ("indenizacao por dano moral") casa; sem casar, null e o quadro
// mostra so o contexto geral da vara, sem destaque.
function temaDoTexto(texto, area) {
  const lista = TEMAS_POR_AREA[area || 'trabalho'] || TEMAS_TRABALHO;
  const t = normal(texto);
  if (!t) return null;
  if (lista === TEMAS_TRABALHO && /assedio moral/.test(t)) return lista.find((x) => x.chave === 'assedio_moral');
  return lista.find((x) => x.achar && x.achar.test(t)) || null;
}

// Partes no cabecalho da sentenca (DJEN): "RECLAMANTE: X RECLAMADO: Y", "AUTOR: ... REU: ...", "POLO ATIVO: ...".
const ROTULO_ATIVO = '(?:reclamante|autora?|requerente|polo ativo|exequente|impetrante|embargante)';
const ROTULO_PASSIVO = '(?:reclamad[oa]s?|reu|re|requerid[oa]|polo passivo|executad[oa]|impetrad[oa]|embargad[oa])';
const FIM_NOME = '(?=\\s+(?:(?:' + ROTULO_ATIVO + '|' + ROTULO_PASSIVO + '|tutora?|curadora?|genitora?|representante legal)\\s*:|representantes?|advogad|terceir|intima|fica v|s e n t|sentenca|classe\\b|processo\\b|perit|custos legis|fiscal da lei)|$)';
function nomeDepois(cabecalho, rotulo) {
  const m = new RegExp('\\b' + rotulo + '\\s*:\\s*(.{3,160}?)' + FIM_NOME).exec(cabecalho);
  return m ? m[1].replace(/[\s,;.-]+$/, '').toUpperCase() : null;
}
function partesDaSentenca(texto) {
  const cab = normal(String(texto || '').slice(0, 1500));
  return { ativo: nomeDepois(cab, ROTULO_ATIVO), passivo: nomeDepois(cab, ROTULO_PASSIVO) };
}

// Quem recorreu, pela ementa do acordao no modelo novo ("recurso ordinario interposto pela reclamada contra ...").
// null quando os dois recorreram, quando e embargos de declaracao ou quando a ementa nao diz.
const SQL_CABECALHO = "regexp_replace(public.f_unaccent(lower(left(a.ementa, 1500))), '\\s+', ' ', 'g')";
const RE_INTERPOSTO = "interpost[oa]s? (exclusivamente |apenas |somente )?(pel[ao]s? |por )(parte )?";
// Civel e federal: tambem "recurso do INSS", "insurge-se a autarquia", "apelacao da parte autora".
const RE_PREFIXO_CIVEL = '((interpost[oa]s?|manejad[oa]s?|apresentad[oa]s?) (exclusivamente |apenas |somente )?(pel[ao]s? |por )(parte |uma? )?|recursos? (inominado |ordinario )?d[ao]s? (parte )?|insurge-se (a |o )?(parte )?|apelacao d[ao]s? (parte )?)';
// "contra a sentenca do 5o Juizado ... que julgou procedentes": sem a parte, a direcao da sentenca diz quem recorreu.
// Procedencia parcial fica de fora (qualquer das partes pode ter recorrido).
const RE_SENTENCA = '(contra|em face d[ae]) (a )?sentenca[^.;]{0,120}? que ';
const REGRAS_RECORRENTE = {
  trabalho: {
    reu: RE_INTERPOSTO + '(reclamad|empresa|empregador|re[ ,.]|demandad)',
    autor: RE_INTERPOSTO + '(reclamante|autor|obreir|trabalhador|empregad[ao]s?[ ,.])',
    descarte: 'embargos de declaracao|ambas as partes|recursos ordinarios interpostos (pel|por)',
  },
  civel: {
    reu: RE_PREFIXO_CIVEL + '(reu|re[ ,.]|requerid|demandad|instituic|banco|empresa|fornecedor|concessionaria|seguradora|operadora|companhia|municipio|estado|ente publico|fazenda|executad)',
    autor: RE_PREFIXO_CIVEL + '(autor|requerente|consumidor|servidor|beneficiari|segurad|exequente|demandante)',
    descarte: 'ambas as partes|recursos (inominados |de apelacao )?interpostos (pel|por) ambas|apelacoes civeis interpostas (pel|por) ambas|interpostos? (pel|por) ambos',
    sentenca_autor: RE_SENTENCA + '(julgou |declarou )?(totalmente )?improcedentes?|(contra|em face d[ae]) (a )?sentenca de improcedencia|' + RE_SENTENCA + '(indeferiu|negou|rejeitou|nao reconheceu)',
    sentenca_reu: RE_SENTENCA + '(julgou (totalmente )?procedentes?|concedeu|reconheceu|condenou|declarou (a )?(inexist|nul|indevid))|(contra|em face d[ae]) (a )?sentenca de procedencia',
  },
  federal: {
    reu: RE_PREFIXO_CIVEL + '(inss|instituto nacional|autarquia|uniao|fazenda|caixa economica|cef |reu|re[ ,.]|requerid|demandad|ente publico)',
    autor: RE_PREFIXO_CIVEL + '(autor|requerente|segurad|servidor|beneficiari|impetrante|demandante)',
    descarte: 'ambas as partes|interpostos? (pel|por) ambos',
    sentenca_autor: RE_SENTENCA + '(julgou |declarou )?(totalmente )?improcedentes?|(contra|em face d[ae]) (a )?sentenca de improcedencia|' + RE_SENTENCA + '(indeferiu|negou|rejeitou|nao reconheceu)',
    sentenca_reu: RE_SENTENCA + '(julgou (totalmente )?procedentes?|concedeu|reconheceu|condenou)|(contra|em face d[ae]) (a )?sentenca de procedencia',
  },
};
function sqlRecorrente(h, area) {
  const r = REGRAS_RECORRENTE[area || 'trabalho'];
  let sql = "(CASE WHEN " + h + " ~ '" + r.descarte + "' THEN NULL " +
    "WHEN " + h + " ~ '" + r.autor + "' THEN (CASE WHEN " + h + " ~ '" + r.reu + "' THEN NULL ELSE 'autor' END) " +
    "WHEN " + h + " ~ '" + r.reu + "' THEN 'reu' ";
  if (r.sentenca_autor) sql += "WHEN " + h + " ~ '" + r.sentenca_autor + "' THEN 'autor' WHEN " + h + " ~ '" + r.sentenca_reu + "' THEN 'reu' ";
  return sql + 'END)';
}
function recorrenteDaEmenta(ementa, area) {
  const r = REGRAS_RECORRENTE[area || 'trabalho'];
  const h = normal(String(ementa || '').slice(0, 1500));
  if (new RegExp(r.descarte).test(h)) return null;
  const autor = new RegExp(r.autor).test(h);
  const reu = new RegExp(r.reu).test(h);
  if (autor) return reu ? null : 'autor';
  if (reu) return 'reu';
  if (r.sentenca_autor && new RegExp(r.sentenca_autor).test(h)) return 'autor';
  if (r.sentenca_reu && new RegExp(r.sentenca_reu).test(h)) return 'reu';
  return null;
}

const RESULTADOS_ACORDAO = { provido: 'Recurso provido', parcialmente_provido: 'Recurso parcialmente provido', nao_provido: 'Recurso não provido', nao_conhecido: 'Recurso não conhecido' };
const RESULTADOS_SENTENCA = { procedente: 'Procedente', parcialmente_procedente: 'Parcialmente procedente', improcedente: 'Improcedente', homologado: 'Acordo ou desistência (homologação)', extinto: 'Extinto sem resolução do mérito' };

// Intervalo de 95% (Wilson), em pontos percentuais.
function wilson(s, n) {
  if (!n) return null;
  const z = 1.96; const p = s / n; const den = 1 + (z * z) / n;
  const centro = (p + (z * z) / (2 * n)) / den;
  const margem = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  return [Math.max(0, Math.round((centro - margem) * 100)), Math.min(100, Math.round((centro + margem) * 100))];
}
function pct(a, n) { return n ? Math.round((100 * a) / n) : null; }

// Contagem de recursos -> taxas. "Mantida" = nao provido ou nao conhecido (a sentenca fica como esta);
// "de pe" = mantida ou so parcialmente reformada; "reforma" (recurso do autor) = provido ou parcialmente provido.
function taxasRecurso(c) {
  const n = c.nao_provido + c.nao_conhecido + c.parcialmente_provido + c.provido;
  const mantida = c.nao_provido + c.nao_conhecido;
  const suficiente = n >= MIN_CASOS;
  return {
    n, mantida, parcial: c.parcialmente_provido, reformada: c.provido, sem_resultado: c.sem,
    pct_mantida: suficiente ? pct(mantida, n) : null,
    pct_de_pe: suficiente ? pct(mantida + c.parcialmente_provido, n) : null,
    pct_reforma: suficiente ? pct(c.provido + c.parcialmente_provido, n) : null,
    pct_parcial: suficiente ? pct(c.parcialmente_provido, n) : null,
    ic_parcial: suficiente ? wilson(c.parcialmente_provido, n) : null,
    ic_mantida: suficiente ? wilson(mantida, n) : null,
    ic_de_pe: suficiente ? wilson(mantida + c.parcialmente_provido, n) : null,
    ic_reforma: suficiente ? wilson(c.provido + c.parcialmente_provido, n) : null,
  };
}
function contagemRecurso() { return { nao_provido: 0, nao_conhecido: 0, parcialmente_provido: 0, provido: 0, sem: 0 }; }
function somarRecurso(c, resultado, n) {
  if (Object.prototype.hasOwnProperty.call(c, resultado) && resultado !== 'sem') c[resultado] += n; else c.sem += n;
}

function taxasSentenca(c) {
  const merito = c.procedente + c.parcialmente_procedente + c.improcedente;
  const ganho = c.procedente + c.parcialmente_procedente;
  const suficiente = merito >= MIN_CASOS;
  return {
    merito, ganho, total: c.total, procedente: c.procedente, parcial: c.parcialmente_procedente, improcedente: c.improcedente,
    pct: suficiente ? pct(ganho, merito) : null, ic: suficiente ? wilson(ganho, merito) : null,
    pct_total: suficiente ? pct(c.procedente, merito) : null,
    pct_parcial: suficiente ? pct(c.parcialmente_procedente, merito) : null,
    pct_improcedente: suficiente ? pct(c.improcedente, merito) : null,
  };
}

function criar(deps) {
  const { consultar, urlDoTribunal, tipoSql } = deps;

  // Resultado corrigido pelo CNJ, igual a jurimetria (api/jurisprudencia.js): quando o tribunal mandou ao CNJ o
  // julgamento desta mesma sentenca (ate 20 dias antes da publicacao no DJEN), vale o do CNJ; senao, o lido no texto.
  // A tabela processo_datajud pode nao existir neste banco: confere uma vez por banco e guarda.
  const JANELA_CNJ = "d.resultado_datajud IS NOT NULL AND d.julgamento_data BETWEEN a.data_publicacao - 20 AND a.data_publicacao";
  const tabelaDatajud = new Map();
  async function datajudLigado(url) {
    const guardado = tabelaDatajud.get(url || '');
    if (guardado && guardado.validade > Date.now()) return guardado.ok;
    let ok = false;
    try {
      const l = await consultar("SELECT to_regclass('public.processo_datajud') IS NOT NULL AS ok", [], url);
      ok = !!(l[0] && (l[0].ok === true || l[0].ok === 't'));
    } catch (e) { ok = false; }
    tabelaDatajud.set(url || '', { ok, validade: Date.now() + CACHE_MS });
    return ok;
  }
  const resultadoSql = (comDatajud) => comDatajud
    ? "(CASE WHEN " + JANELA_CNJ + " THEN d.resultado_datajud ELSE coalesce(a.resultado, 'nao_identificado') END)"
    : "coalesce(a.resultado, 'nao_identificado')";
  const joinDatajud = (comDatajud) => comDatajud ? 'LEFT JOIN processo_datajud d ON d.numero_processo = a.numero_processo ' : '';

  async function sentencaDoProcesso(base, numero) {
    const url = urlDoTribunal(base);
    const comDatajud = await datajudLigado(url);
    const linhas = await consultar(
      'SELECT a.orgao_julgador, a.relator, a.classe, a.data_publicacao, ' + resultadoSql(comDatajud) + ' AS resultado, a.ementa FROM acordao a ' +
      joinDatajud(comDatajud) +
      'WHERE a.tribunal = $1 AND a.numero_processo = $2 AND ' + tipoSql + " <> 'recurso' ORDER BY a.data_publicacao DESC LIMIT 10",
      [base, numero], url);
    if (!linhas.length) return null;
    // A de merito mais recente; sem ela, a mais recente (homologacao, extincao).
    const escolhida = linhas.find((l) => ['procedente', 'parcialmente_procedente', 'improcedente'].indexOf(l.resultado) !== -1) || linhas[0];
    return escolhida;
  }

  async function acordaoDoProcesso(bases, numero) {
    for (const base of bases) {
      const linhas = await consultar(
        'SELECT a.tribunal, a.id_fonte, a.orgao_julgador, a.relator, a.data_publicacao, a.data_julgamento, a.resultado, left(a.ementa, 1500) AS cabecalho ' +
        'FROM acordao a WHERE a.tribunal = $1 AND a.numero_processo = $2 ORDER BY coalesce(a.data_publicacao, a.data_julgamento) DESC LIMIT 10',
        [base, numero], urlDoTribunal(base));
      if (!linhas.length) continue;
      // Embargos de declaracao repetem o acordao: vale o julgamento do recurso, se estiver no banco.
      const principal = linhas.find((l) => !/embargos de declara/i.test(normal(l.cabecalho).slice(0, 400))) || linhas[0];
      return principal;
    }
    return null;
  }

  // Antes da sentenca: procedencia do autor (total e parcial separados) na vara e no tribunal, fase de
  // conhecimento. Com tema (assunto da ficha), o recorte do tema vem junto; a tela so da destaque ao tema com
  // casos suficientes, e o geral fica como contexto da vara. Resultado corrigido pelo CNJ quando ha a tabela.
  async function primeiroGrau(base, orgao, tema) {
    const url = urlDoTribunal(base);
    const comDatajud = await datajudLigado(url);
    const params = [base];
    let mesma = 'false';
    if (orgao) {
      params.push(normal(orgao));
      mesma = "(btrim(regexp_replace(lower(public.f_unaccent(coalesce(a.orgao_julgador, ''))), '\\s+', ' ', 'g')) = $" + params.length + ')';
    }
    let noTema = 'false';
    if (tema) {
      params.push(tema.busca);
      noTema = "(public.acordao_busca(a.ementa, a.tese_juridica, a.informacoes_complementares) @@ to_tsquery('portuguese', $" + params.length + '))';
    }
    const corrigido = comDatajud ? "coalesce(" + JANELA_CNJ + " AND d.resultado_datajud IS DISTINCT FROM a.resultado, false)" : 'false';
    const linhas = await consultar(
      'SELECT ' + mesma + ' AS mesma_vara, ' + noTema + ' AS no_tema, ' + resultadoSql(comDatajud) + ' AS resultado, ' +
      'count(*) AS n, count(*) FILTER (WHERE ' + corrigido + ') AS corrigidas, ' +
      'max(CASE WHEN ' + mesma + ' THEN a.orgao_julgador END) AS nome_vara FROM acordao a ' +
      joinDatajud(comDatajud) +
      'WHERE a.tribunal = $1 AND ' + tipoSql + " = 'conhecimento' AND a.data_publicacao >= (current_date - 730) GROUP BY 1, 2, 3",
      params, url);
    const vazia = () => ({ procedente: 0, parcialmente_procedente: 0, improcedente: 0, total: 0 });
    const geral = { vara: vazia(), tribunal: vazia() };
    const doTema = { vara: vazia(), tribunal: vazia() };
    let corrigidas = 0;
    const verdade = (v) => String(v) === 't' || v === true;
    linhas.forEach((l) => {
      const n = parseInt(l.n, 10) || 0;
      corrigidas += parseInt(l.corrigidas, 10) || 0;
      const destinos = [geral.tribunal];
      if (verdade(l.mesma_vara)) destinos.push(geral.vara);
      if (tema && verdade(l.no_tema)) {
        destinos.push(doTema.tribunal);
        if (verdade(l.mesma_vara)) destinos.push(doTema.vara);
      }
      destinos.forEach((c) => {
        if (Object.prototype.hasOwnProperty.call(c, l.resultado)) c[l.resultado] += n;
        c.total += n;
      });
    });
    const comNome = (c) => orgao && c.total ? Object.assign({ nome: orgao }, taxasSentenca(c)) : null;
    return {
      vara: comNome(geral.vara),
      vara_no_banco: (linhas.find((l) => l.nome_vara) || {}).nome_vara || null,
      tribunal: taxasSentenca(geral.tribunal),
      tema: tema ? { chave: tema.chave, nome: tema.nome, vara: comNome(doTema.vara), tribunal: taxasSentenca(doTema.tribunal) } : null,
      periodo: 'últimos 2 anos; a base de sentenças começa em jan/2026',
      base_desde: '2026-01-01',
      cnj: { ligado: comDatajud, corrigidas },
    };
  }

  // Sentenca publicada: recursos da mesma parte, nos temas da sentenca, na rota do recurso, por tema e por orgao.
  async function segundoGrau(rota, area, temas, recorrente) {
    if (!temas.length || !recorrente) return null;
    const params = [rota.base];
    const desde = rota.desde ? (params.push(rota.desde), ' AND a.data_publicacao >= $2::date') : '';
    const partes = temas.map((t) => {
      params.push(t.busca);
      const p = '$' + params.length;
      return "SELECT '" + t.chave + "' AS tema, a.id_fonte FROM acordao a WHERE a.tribunal = $1" + desde +
        " AND public.acordao_busca(a.ementa, a.tese_juridica, a.informacoes_complementares) @@ to_tsquery('portuguese', " + p + ')';
    });
    params.push(recorrente);
    const sql =
      'WITH ids AS (' + partes.join(' UNION ALL ') + '), ' +
      'base AS (SELECT a.id_fonte, a.orgao_julgador, a.resultado, ' + SQL_CABECALHO + ' AS h FROM acordao a ' +
        'WHERE a.tribunal = $1 AND a.id_fonte IN (SELECT id_fonte FROM ids) AND ' + rota.classe + '), ' +
      'p AS (SELECT id_fonte, orgao_julgador, resultado, ' + sqlRecorrente('h', area) + ' AS recorrente FROM base) ' +
      "SELECT ids.tema, coalesce(p.orgao_julgador, '') AS turma, coalesce(p.resultado, 'sem') AS resultado, count(*) AS n FROM p JOIN ids USING (id_fonte) " +
      'WHERE p.recorrente = $' + params.length + ' GROUP BY 1, 2, 3';
    const linhas = await consultar(sql, params, urlDoTribunal(rota.base));
    const porTema = {}; const porTurma = {};
    temas.forEach((t) => { porTema[t.chave] = contagemRecurso(); });
    linhas.forEach((l) => {
      if (!porTema[l.tema]) return;
      somarRecurso(porTema[l.tema], l.resultado, parseInt(l.n, 10) || 0);
    });
    // Tema principal: o primeiro da lista que tem taxa (20 recursos ou mais); sem nenhum, o primeiro.
    const comTaxa = temas.find((t) => taxasRecurso(porTema[t.chave]).pct_mantida != null);
    const principal = (comTaxa || temas[0]).chave;
    linhas.forEach((l) => {
      if (l.tema !== principal || !l.turma) return;
      const tu = porTurma[l.turma] || (porTurma[l.turma] = contagemRecurso());
      somarRecurso(tu, l.resultado, parseInt(l.n, 10) || 0);
    });
    const lista = temas.map((t) => Object.assign({ chave: t.chave, nome: t.nome }, taxasRecurso(porTema[t.chave])));
    // O principal vai na frente (a tela mostra o primeiro como o numero grande).
    lista.sort((x, y) => (x.chave === principal ? -1 : y.chave === principal ? 1 : 0));
    return {
      recorrente,
      orgao: rota.nome,
      nota: rota.nota || null,
      desde: rota.desde,
      principal: { chave: principal, nome: lista[0].nome },
      temas: lista,
      por_turma: Object.keys(porTurma).length > 1 ? Object.keys(porTurma).sort().map((k) => Object.assign({ turma: k }, taxasRecurso(porTurma[k]))) : [],
    };
  }

  async function chanceDeExito(query) {
    const numero = numeroCnj(query.numero);
    const justica = justicaDo(numero);
    if (!numero) return { suportado: false, motivo: 'numero' };
    if (!justica) return { suportado: false, motivo: 'tribunal', numero };
    const orgao = /^[^\u0000-\u001f]{3,120}$/.test(String(query.orgao || '')) ? String(query.orgao) : null;
    const tema = temaDoTexto(String(query.assunto || '').slice(0, 300), justica.area);
    const chave = JSON.stringify([numero, orgao, tema ? tema.chave : null]);
    const guardado = cache.get(chave);
    if (guardado && guardado.validade > Date.now()) return guardado.dados;

    const [sent, acordao] = await Promise.all([
      sentencaDoProcesso(justica.sentencas, numero),
      acordaoDoProcesso(justica.acordaos, numero),
    ]);
    const dados = { suportado: true, numero, tribunal: justica.nome, area: justica.area, calculado_em: new Date().toISOString(), min_casos: MIN_CASOS };

    if (sent) {
      const temas = temasDaSentenca(sent.ementa, justica.area);
      dados.sentenca = {
        data: sent.data_publicacao || null,
        vara: sent.orgao_julgador || null,
        juiz: sent.relator || null,
        resultado: sent.resultado || 'nao_identificado',
        resultado_nome: RESULTADOS_SENTENCA[sent.resultado] || 'Resultado não identificado no texto',
        partes: partesDaSentenca(sent.ementa),
        temas: temas.map((t) => ({ chave: t.chave, nome: t.nome })),
      };
    }
    if (acordao) {
      dados.acordao = {
        tribunal: acordao.tribunal,
        data: acordao.data_publicacao || acordao.data_julgamento || null,
        orgao: acordao.orgao_julgador || null,
        relator: acordao.relator || null,
        resultado: acordao.resultado || null,
        resultado_nome: RESULTADOS_ACORDAO[acordao.resultado] || 'Resultado não identificado no texto',
        recorrente: recorrenteDaEmenta(acordao.cabecalho, justica.area),
      };
    }

    if (acordao) {
      dados.fase = 'acordao';
    } else if (sent) {
      dados.fase = 'sentenca';
      const r = sent.resultado;
      // Quem perdeu e quem costuma recorrer: procedencia (total ou parcial) -> o reu; improcedencia -> o autor.
      const recorrente = r === 'procedente' || r === 'parcialmente_procedente' ? 'reu' : r === 'improcedente' ? 'autor' : null;
      const rota = justica.rotas[/juizado/i.test(sent.classe || '') && justica.rotas.juizado ? 'juizado' : 'comum'];
      if (recorrente) dados.segundo_grau = await segundoGrau(rota, justica.area, temasDaSentenca(sent.ementa, justica.area), recorrente);
      if (!dados.segundo_grau) dados.sem_temas = !temasDaSentenca(sent.ementa, justica.area).length;
    } else {
      dados.fase = 'antes_sentenca';
      dados.primeiro_grau = await primeiroGrau(justica.sentencas, orgao, tema);
    }
    if (cache.size > 300) cache.clear();
    cache.set(chave, { dados, validade: Date.now() + CACHE_MS });
    return dados;
  }

  return { chanceDeExito };
}

module.exports = {
  criar, numeroCnj, justicaDo, temasDaSentenca, temaDoTexto, sqlRecorrente, partesDaSentenca, recorrenteDaEmenta, taxasRecurso, taxasSentenca, dispositivo,
  MIN_CASOS, limparCache: () => cache.clear(),
};
