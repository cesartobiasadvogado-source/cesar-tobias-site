/* Aba "Jurisprudência": conferir as citações de uma peça antes de protocolar.
   O advogado escolhe a peça (.docx) ou cola o texto. Tudo acontece AQUI no navegador: achar as citações
   (número CNJ, REsp/AREsp/RE/ADI..., súmula, tema, OJ, IRDR), ler o que a peça diz de cada uma (relator, órgão,
   data, ementa transcrita) e comparar com o banco. Para o servidor (/api/jurisprudencia?acao=conferir) vão SÓ os
   identificadores (tribunal, espécie, número, classe), nunca o texto da peça.
   Resultado de cada citação: confirmada, confira (diferença leve), divergente, não encontrada no banco, fora do banco.
   Duas partes: VeroConferir (funções puras, testadas no Node em tests/jurisprudencia-conferir.test.js) e a tela
   (window.JurisprudenciaConferir.montar). Usa a leitura do .docx de jurisprudencia-peca.js (VeroPeca). */
(function (raizGlobal) {
  'use strict';

  var Peca = raizGlobal && raizGlobal.VeroPeca ? raizGlobal.VeroPeca
    : (typeof require === 'function' ? require('./jurisprudencia-peca.js') : null);

  function normalizar(w) { return String(w || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
  function soDigitos(v) { return String(v || '').replace(/\D/g, ''); }

  // ---------------------------------------------------------------- tribunal pelo número CNJ (J.TR)
  var UF_TJ = { '01': 'AC', '02': 'AL', '03': 'AP', '04': 'AM', '05': 'BA', '06': 'CE', '07': 'DFT', '08': 'ES', '09': 'GO', '10': 'MA',
    '11': 'MT', '12': 'MS', '13': 'MG', '14': 'PA', '15': 'PB', '16': 'PR', '17': 'PE', '18': 'PI', '19': 'RJ', '20': 'RN', '21': 'RS',
    '22': 'RO', '23': 'RR', '24': 'SC', '25': 'SE', '26': 'SP', '27': 'TO' };
  function tribunalDoCnj(cnj) {
    var d = soDigitos(cnj);
    if (d.length !== 20) return '';
    var j = d.charAt(13);
    var tr = d.slice(14, 16);
    if (j === '8') return UF_TJ[tr] ? 'TJ' + UF_TJ[tr] : '';
    if (j === '5') return tr === '00' ? 'TST' : 'TRT' + parseInt(tr, 10);
    if (j === '4') return tr === '90' ? 'TNU' : 'TRF' + parseInt(tr, 10);
    if (j === '3') return 'STJ';
    if (j === '1') return 'STF';
    if (j === '6') return tr === '00' ? 'TSE' : 'TRE';
    if (j === '9') return 'TJM';
    if (j === '7') return 'STM';
    return '';
  }
  function formatarCnj(d) {
    d = soDigitos(d);
    return d.slice(0, 7) + '-' + d.slice(7, 9) + '.' + d.slice(9, 13) + '.' + d.slice(13, 14) + '.' + d.slice(14, 16) + '.' + d.slice(16);
  }

  // ---------------------------------------------------------------- padrões das citações
  // Número CNJ (o TST escreve sem os zeros da frente: RR-1234-56.2019.5.08.0001).
  var RE_CNJ = /(?:^|[^\d])(\d{1,7})-(\d{2})\.(\d{4})\.(\d)\.(\d{2})\.(\d{4})(?!\d)|(?:^|[^\d.])(\d{20})(?!\d)/g;
  // Classes dos tribunais superiores (maiúsculas e minúsculas como os tribunais escrevem).
  var PREFIXO = '(?:(?:AgInt|AgRg|EDcl|EDv|AgR|ED|EREsp|EAREsp)\\s+(?:no|na|nos|nas|em)\\s+)*';
  var CLASSES = 'REsp|AREsp|EREsp|EAREsp|RMS|RHC|HC|MS|CC|Rcl|AR|Pet|SLS|SS|RE|ARE|AI|ADI|ADC|ADO|ADPF|AgInt|AgRg|EDcl';
  var RE_CLASSE = new RegExp('(?:^|[^A-Za-zÀ-ÿ])(' + PREFIXO + '(?:' + CLASSES + '))\\s*(?:n[º°o.]*\\s*|nº\\s*)?(\\d{1,3}(?:\\.\\d{3}){1,2}|\\d{1,7})(?:\\s*\\/\\s*[A-Z]{2}\\b)?(?:\\s+(AgR|ED|AgInt))?(?![\\d.]*\\d)', 'g');
  var DO_STF = /^(RE|ARE|AI|ADI|ADC|ADO|ADPF)$/;
  var DO_STJ = /^(REsp|AREsp|EREsp|EAREsp|RMS|CC|SLS)$/;

  // Nomes dos tribunais como aparecem nas peças.
  var NOMES_TRIBUNAL = [
    [/\bSTF\b|supremo tribunal federal|pret[óo]rio excelso|\bsupremo\b/i, 'STF'],
    [/\bSTJ\b|superior tribunal de justi[çc]a|\bcorte cidad[ãa]/i, 'STJ'],
    [/\bTST\b|tribunal superior do trabalho/i, 'TST'],
    [/\bTNU\b|turma nacional de uniformiza[çc][ãa]o/i, 'TNU'],
    [/\bTJAP\b|TJ[\/-]?AP\b|tribunal de justi[çc]a do (?:estado do )?amap[áa]/i, 'TJAP'],
    [/\bTRF[- ]?1\b|TRF[- ]?01\b|tribunal regional federal da 1[ªa]/i, 'TRF1'],
    [/\bTRT[- ]?8\b|TRT[- ]?08\b|tribunal regional do trabalho da 8[ªa]/i, 'TRT8'],
  ];
  // O tribunal escrito primeiro no trecho (no "antes", o último: o mais perto da citação).
  function tribunalNoTexto(t, ultimo) {
    var achado = '';
    var pos = ultimo ? -1 : Infinity;
    NOMES_TRIBUNAL.forEach(function (par) {
      var re = new RegExp(par[0].source, 'gi');
      var m;
      while ((m = re.exec(t))) {
        if (ultimo ? m.index > pos : m.index < pos) { pos = m.index; achado = par[1]; }
        if (!ultimo) break;
      }
    });
    return achado;
  }
  // O tribunal escrito mais perto da posição (o da frente vale mais: "Súmula 479 do STJ").
  function tribunalPerto(texto, ini, fim) {
    var depois = texto.slice(fim, fim + 45);
    var t = tribunalNoTexto(depois.split(/[;)]|\.\s/)[0]);
    if (t) return t;
    return tribunalNoTexto(texto.slice(Math.max(0, ini - 45), ini), true);
  }

  function doTrib(t) { return t ? (t === 'TNU' ? ' da ' : ' do ') + t : ''; }
  var ESPECIE_TEMA = { STF: 'RG', STJ: 'RR', TST: 'IRR', TNU: 'PUIL' };
  var RE_SUMULA = /\b(s[úu]mula|enunciado)(\s+vinculante)?\s*(?:n[º°o.]*\s*)?(\d{1,4})\b(?:\s*\/\s*(STF|STJ|TST|TNU))?/gi;
  var RE_TEMA = /\btema\s*(?:(repetitivo|de\s+repercuss[ãa]o\s+geral|da\s+repercuss[ãa]o\s+geral|n[º°o.]*)\s*)*(?:n[º°o.]*\s*)?(\d{1,2}\.\d{3}|\d{1,5})\b(?:\s*\/\s*(STF|STJ|TST|TNU))?/gi;
  var RE_OJ = /\b(?:OJ|orienta[çc][ãa]o\s+jurisprudencial)\s*(?:n[º°o.]*\s*)?(\d{1,4})\b(?:\s*(?:,|da|do|-)?\s*(SBDI-?\s?1\s*transit[óo]ria|SDI-?\s?1\s*transit[óo]ria|SBDI-?\s?(?:1|I)\b|SDI-?\s?(?:1|I)\b|SBDI-?\s?(?:2|II)\b|SDI-?\s?(?:2|II)\b|SDC\b|tribunal\s+pleno))?/gi;
  var RE_PN = /\b(?:PN|precedente\s+normativo)\s*(?:n[º°o.]*\s*)?(\d{1,4})\b/gi;
  var RE_QO = /\bquest[ãa]o\s+de\s+ordem\s*(?:n[º°o.]*\s*)?(\d{1,3})\b/gi;
  var RE_IRDR = /\b(IRDR|IAC)\s*(?:n[º°o.]*\s*|tema\s*)?(\d{1,4})\b/gi;

  function especieOj(t) {
    var n = normalizar(t || '').replace(/\s+/g, '');
    if (!n) return 'OJ*';
    if (/transit/.test(n)) return 'OJ-SDI1T';
    if (/sdc/.test(n)) return 'OJ-SDC';
    if (/pleno/.test(n)) return 'OJ-TP';
    if (/(2|ii)$/.test(n)) return 'OJ-SDI2';
    return 'OJ-SDI1';
  }

  // ---------------------------------------------------------------- o que a peça diz da citação
  var MESES = { janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6, julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12 };
  function dataIso(d, m, a) {
    d = parseInt(d, 10); m = parseInt(m, 10); a = parseInt(a, 10);
    if (a < 100) a += a > 50 ? 1900 : 2000;
    if (!(d >= 1 && d <= 31 && m >= 1 && m <= 12 && a >= 1950 && a <= 2100)) return '';
    return a + '-' + (m < 10 ? '0' : '') + m + '-' + (d < 10 ? '0' : '') + d;
  }
  // Datas do trecho: [{ data: 'AAAA-MM-DD', tipo: 'julgamento' | 'publicacao' | '' }]
  function datasDoTrecho(t) {
    var saida = [];
    var re = /(\d{1,2})[\/.](\d{1,2})[\/.](\d{4}|\d{2})\b|(\d{1,2})º?\s+de\s+([a-zç]+)\s+de\s+(\d{4})/gi;
    var m;
    while ((m = re.exec(t))) {
      // pedaço de número de processo ("17.2026.8.03.0001", "3.278.042") não é data
      if (m[1] && (/[\d.\-]/.test(t.charAt(m.index - 1)) || /^[.\-]?\d/.test(t.slice(m.index + m[0].length, m.index + m[0].length + 2)))) continue;
      var iso = m[1] ? dataIso(m[1], m[2], m[3]) : (MESES[normalizar(m[5])] ? dataIso(m[4], MESES[normalizar(m[5])], m[6]) : '');
      if (!iso) continue;
      var antes = normalizar(t.slice(Math.max(0, m.index - 28), m.index));
      var tipo = /(dje|dj|djen|publicad[oa]|public\.|publ\.|disponibilizad)[^,;]*$/.test(antes) ? 'publicacao'
        : /(julgad[oa]|julgamento|j\.|sessao|data do julg)[^,;]*$/.test(antes) ? 'julgamento' : '';
      saida.push({ data: iso, tipo: tipo });
    }
    return saida;
  }
  var RE_RELATOR = /\brel(?:ator(?:a)?)?\.?(?:\s*p\/\s*(?:o\s+)?ac[óo]rd[ãa]o)?\s*:?\s*(?:(?:o|a)\s+)?(?:(?:excelent[íi]ssim[oa]\s+)?(?:min(?:istr[oa])?|des(?:embargador(?:a)?)?|ju[íi]z(?:a)?|dr[a]?)\.?\s+(?:federal\s+|convocad[oa]\s+|do\s+trabalho\s+)*)?([A-ZÀ-Þ][A-Za-zÀ-ÿ'´`-]*(?:\s+(?:d[aeo]s?|e|[A-ZÀ-Þ][A-Za-zÀ-ÿ'´`-]*\.?)){0,6})/i;
  function relatorDoTrecho(t) {
    var m = RE_RELATOR.exec(t);
    if (!m) return '';
    // o nome para na primeira palavra que não é nome (Turma, julgado, DJe...)
    var partes = m[1].split(/\s+/);
    var nome = [];
    for (var i = 0; i < partes.length; i++) {
      var p = partes[i].replace(/[.,;]$/, '');
      if (/^(turma|se[çc][ãa]o|c[âa]mara|julgad|dje|dj|data|corte|pleno|tribunal|primeira|segunda|terceira|quarta|quinta|sexta|j)$/i.test(normalizar(p))) break;
      nome.push(p);
    }
    while (nome.length && /^(d[aeo]s?|e)$/i.test(nome[nome.length - 1])) nome.pop();
    return nome.join(' ');
  }
  var ORDINAIS = { primeira: 1, segunda: 2, terceira: 3, quarta: 4, quinta: 5, sexta: 6, setima: 7, oitava: 8, nona: 9, decima: 10 };
  var RE_ORGAO = /\b((?:primeira|segunda|terceira|quarta|quinta|sexta|s[ée]tima|oitava|nona|d[ée]cima|\d{1,2}\s*[ªa])\s+(?:turma|se[çc][ãa]o|c[âa]mara)(?:\s+(?:c[íi]vel|criminal|recursal|especializada|de\s+direito\s+(?:p[úu]blico|privado)))?|corte\s+especial|c[âa]mara\s+[úu]nica|turma\s+recursal|tribunal\s+pleno|se[çc][ãa]o\s+[úu]nica|turma\s+nacional\s+de\s+uniformiza[çc][ãa]o)\b/i;
  function orgaoDoTrecho(t) { var m = RE_ORGAO.exec(t); return m ? m[1].replace(/\s+/g, ' ') : ''; }
  // "Segunda Turma" ~ "2ª Turma" ~ "SEGUNDA TURMA"
  function chaveOrgao(o) {
    var n = normalizar(o).replace(/[ªº]/g, '').replace(/\s+/g, ' ').trim();
    n = n.replace(/^(\d{1,2})\s*a?\s+/, '$1 ');
    Object.keys(ORDINAIS).forEach(function (k) { n = n.replace(new RegExp('^' + k + '\\b'), String(ORDINAIS[k])); });
    n = n.replace(/\bsecao\b/, 'secao').replace(/\bseccao\b/, 'secao');
    return n.replace(/\b(civel|criminal)\b/g, '').replace(/\s+/g, ' ').trim();
  }

  // ---------------------------------------------------------------- transcrição da ementa
  // Ementa transcrita: texto entre aspas no parágrafo da citação, ou o(s) parágrafo(s) de citação logo antes
  // (ementa em recuo seguida de "(STJ, REsp...)") ou logo depois ("..., cuja ementa é a seguinte:").
  function pareceEmenta(t) {
    var s = String(t || '').trim();
    if (s.length < 60) return false;
    var cab = s.slice(0, 120);
    var letras = cab.replace(/[^A-Za-zÀ-ÿ]/g, '');
    var maiusc = letras.replace(/[^A-ZÀ-Þ]/g, '').length;
    return /^["“'«]/.test(s) || /^ementa\b/i.test(s) || (letras.length > 20 && maiusc / letras.length > 0.6) ||
      /^[A-ZÀ-Þ][A-ZÀ-Þ ,]{6,}[.\-–]/.test(s);
  }
  function semAspas(t) { return String(t || '').replace(/^\s*["“'«]+|["”'»]+\s*$/g, '').trim(); }
  function transcricaoDe(paragrafos, i, posIni, posFim) {
    var p = paragrafos[i].texto;
    var aspas = /["“]([^"”]{60,})["”]/g;
    var m;
    var achada = '';
    var distancia = Infinity;
    while ((m = aspas.exec(p))) {
      // aspas que não englobam a própria citação; vale a mais perto dela ("Súmula 598: '...'. Súmula 627: '...'")
      // citação dentro das aspas ("Súmula 598/STJ: É desnecessária..."): o texto citado é o que vem depois dela
      if (m.index < posIni && m.index + m[0].length > posFim) {
        var resto = p.slice(posFim, m.index + m[0].length - 1).replace(/^[\s:.,)\-–—]+/, '');
        if (resto.length >= 40) return resto;
        continue;
      }
      var d = m.index >= posFim ? m.index - posFim : m.index + m[0].length <= posIni ? posIni - (m.index + m[0].length) + 1 : -1;
      if (d >= 0 && d < distancia) { distancia = d; achada = m[1]; }
    }
    if (achada) return achada;
    var antes = p.slice(0, posIni).replace(/[\s(–—-]+$/, '');
    // a citação está no começo do parágrafo (ou ele é só a referência): a ementa vem no parágrafo de cima
    if (antes.length < 25 && i > 0) {
      var junta = [];
      for (var k = i - 1; k >= 0 && k >= i - 3; k--) {
        var q = paragrafos[k].texto;
        if (!pareceEmenta(q) && !(junta.length && q.length > 60 && !/[:]$/.test(q))) break;
        if (!pareceEmenta(q) && junta.length) break;
        junta.unshift(q);
        if (/^["“]|^ementa\b/i.test(q.trim())) break;
      }
      if (junta.length) return semAspas(junta.join(' '));
    }
    // ", cuja ementa transcrevo:" -> o parágrafo de baixo
    if (/:\s*$/.test(p) && i + 1 < paragrafos.length && pareceEmenta(paragrafos[i + 1].texto)) return semAspas(paragrafos[i + 1].texto);
    return '';
  }

  // ---------------------------------------------------------------- achar as citações
  var PISTA_JULGADO = /\b(rel\.|relator|julgad|dje|dj\b|turma|c[âa]mara|se[çc][ãa]o|tribunal|ac[óo]rd[ãa]o|ementa|precedente|jurisprud|apela[çc][ãa]o|recurso|agravo|embargos|mandado|habeas|puil|irdr|stj|stf|tst|tnu|tj[a-z]{2}|trf|trt)/i;
  // Fim da frase depois da citação: ")." ou ";" ou ponto seguido de maiúscula que não seja abreviatura
  // ("Rel. Min. Nancy", "Des. João", "nº 12", "j. 10/10/2025" não terminam a frase).
  var ABREVIATURAS = /(?:^|[\s(,])(rel|min|des|dr|dra|exmo|exma|sr|sra|n|no|nº|j|ap|ac|art|arts|fls|p|pag|publ|julg|proc|resp|aresp|agint|agrg|edcl|ag|ed|re|are|ai|cf|cpc|cc|cdc|stj|stf|tst|tjap|trf|trt|tnu)\.$/i;
  function fimDaFrase(p, de, max) {
    for (var k = de; k < p.length && k < de + max; k++) {
      var ch = p.charAt(k);
      if (ch === ';' || ch === '\n') return k;
      if (ch === ')' && /^\)\s*[.;,]?\s*(?:$|[A-ZÀ-Þ"“])/.test(p.slice(k, k + 4))) return k + 1;
      if (ch === '.' && /^\.\s+[A-ZÀ-Þ]/.test(p.slice(k, k + 3)) && !ABREVIATURAS.test(p.slice(Math.max(0, k - 8), k + 1))) return k + 1;
    }
    return Math.min(p.length, de + max);
  }
  function trechoEm(p, ini, fim) {
    var f = fimDaFrase(p, fim, 320);
    var abre = p.lastIndexOf('(', ini);
    var i0 = abre !== -1 && abre > ini - 60 ? abre : Math.max(0, ini - 40);
    return p.slice(i0, f);
  }

  // paragrafos: [{ texto }] (VeroPeca.lerDocx / paragrafosDoTexto) -> [citação]
  // citação: { id, tipo: 'cnj'|'classe'|'precedente', rotulo, tribunal, numero, classe, especie, paragrafo, trecho,
  //            relator, orgao, datas, transcricao }
  function acharCitacoes(paragrafos) {
    var lista = [];
    var vistos = {};
    (paragrafos || []).forEach(function (par, i) {
      var p = String(par.texto || '');
      var ocupados = [];
      function livre(a, b) { return !ocupados.some(function (o) { return a < o[1] && b > o[0]; }); }
      function nova(c, ini, fim) {
        ocupados.push([ini, fim]);
        var trecho = trechoEm(p, ini, fim);
        c.paragrafo = i;
        c.trecho = trecho;
        c.relator = relatorDoTrecho(trecho);
        c.orgao = orgaoDoTrecho(trecho);
        c.datas = datasDoTrecho(trecho);
        c.transcricao = transcricaoDe(paragrafos, i, ini, fim);
        c.frase = p.length > 700 ? p.slice(Math.max(0, ini - 300), fim + 300) : p;
        var chave = c.tipo + '|' + (c.tribunal || '') + '|' + (c.especie || c.classe || '') + '|' + c.numero;
        c.chave = chave;
        c.id = 'c' + (lista.length + 1);
        c.repetida = !!vistos[chave];
        vistos[chave] = true;
        lista.push(c);
      }
      var m;
      RE_CNJ.lastIndex = 0;
      while ((m = RE_CNJ.exec(p))) {
        var bruto = m[7] ? m[7] : ('0000000' + m[1]).slice(-7) + m[2] + m[3] + m[4] + m[5] + m[6];
        var ini = m.index + m[0].indexOf(m[7] || m[1]);
        var fim = ini + (m[7] || (m[0].slice(m[0].indexOf(m[1])))).length;
        var trib = tribunalDoCnj(bruto);
        if (!trib) continue;
        var antes = p.slice(Math.max(0, ini - 25), ini);
        var envolta = p.slice(Math.max(0, ini - 160), Math.min(p.length, fim + 220));
        // o número do próprio processo (cabeçalho "Processo nº", "autos nº") não é citação de julgado
        if (i < 4 && !PISTA_JULGADO.test(p.slice(fim, fim + 220))) { ocupados.push([ini, fim]); continue; }
        if (/\b(autos|processo\s+de\s+origem|feito)\s*(?:n[º°o.]*)?\s*$/i.test(antes) && !/\b(rel\.|relator|julgad|dje)/i.test(envolta)) { ocupados.push([ini, fim]); continue; }
        if (!PISTA_JULGADO.test(envolta)) { ocupados.push([ini, fim]); continue; }
        var classeTst = /\b(?:Ag-|E-|ED-|E-ED-)*(?:AIRR|RR|RRAg|ARR|RO|ROT|AP|AIRO)\s*[-–]\s*$/.exec(antes);
        if (classeTst && /^(RR|AIRR|RRAg|ARR)/.test(classeTst[0].replace(/^(?:Ag-|E-|ED-|E-ED-)+/, '').trim()) && bruto.charAt(13) === '5') trib = 'TST';
        // PUIL da TNU vem com o número do processo de origem (4.02, 4.03...): o rótulo diz TNU
        if (bruto.charAt(13) === '4' && /\bTNU\b|turma nacional/i.test(envolta)) trib = 'TNU';
        var cnj = formatarCnj(bruto);
        nova({ tipo: 'cnj', tribunal: trib, numero: cnj, rotulo: trib + ', ' + (classeTst ? classeTst[0].replace(/\s*[-–]\s*$/, '') + ' ' : '') + cnj }, ini, fim);
      }
      RE_CLASSE.lastIndex = 0;
      while ((m = RE_CLASSE.exec(p))) {
        var classe = m[1].replace(/\s+/g, ' ');
        var numero = soDigitos(m[2]);
        var iniC = m.index + m[0].indexOf(m[1]);
        var fimC = m.index + m[0].length;
        if (!livre(iniC, fimC) || !numero) continue;
        var base = classe.split(' ').pop();
        var tribC = DO_STF.test(base) ? 'STF' : DO_STJ.test(base) ? 'STJ' : '';
        var perto = tribunalPerto(p, iniC, fimC) || tribunalNoTexto(trechoEm(p, iniC, fimC));
        if (!tribC) tribC = perto === 'STF' ? 'STF' : perto === 'STJ' ? 'STJ' : '';
        if (/^(AgInt|AgRg|EDcl)$/.test(classe) && !tribC) tribC = 'STJ';
        if (!tribC) continue; // HC, MS, Rcl... sem dizer o tribunal: pode ser de qualquer um
        if (m[3]) classe += ' ' + m[3];
        nova({ tipo: 'classe', tribunal: tribC, classe: classe, numero: numero, rotulo: classe + ' ' + m[2] }, iniC, fimC);
      }
      RE_SUMULA.lastIndex = 0;
      while ((m = RE_SUMULA.exec(p))) {
        if (!livre(m.index, m.index + m[0].length)) continue;
        var vinc = !!m[2];
        var tribS = vinc ? 'STF' : (m[4] || tribunalPerto(p, m.index, m.index + m[0].length) || '').toUpperCase();
        nova({ tipo: 'precedente', tribunal: tribS, especie: vinc ? 'SV' : 'SUM', numero: String(parseInt(m[3], 10)),
          rotulo: (vinc ? 'Súmula Vinculante ' : 'Súmula ') + parseInt(m[3], 10) + (!vinc ? doTrib(tribS) : '') }, m.index, m.index + m[0].length);
      }
      RE_TEMA.lastIndex = 0;
      while ((m = RE_TEMA.exec(p))) {
        if (!livre(m.index, m.index + m[0].length)) continue;
        var qual = normalizar(m[1] || '');
        var tribT = (m[3] || '').toUpperCase() || (/repercuss/.test(qual) ? 'STF' : '') || tribunalPerto(p, m.index, m.index + m[0].length) || (/repetitivo/.test(qual) ? 'STJ' : '');
        if (tribT && !ESPECIE_TEMA[tribT]) tribT = '';
        nova({ tipo: 'precedente', tribunal: tribT, especie: tribT ? ESPECIE_TEMA[tribT] : 'TEMA', numero: String(parseInt(m[2].replace('.', ''), 10)),
          rotulo: 'Tema ' + m[2] + doTrib(tribT) }, m.index, m.index + m[0].length);
      }
      RE_OJ.lastIndex = 0;
      while ((m = RE_OJ.exec(p))) {
        if (!livre(m.index, m.index + m[0].length)) continue;
        nova({ tipo: 'precedente', tribunal: 'TST', especie: especieOj(m[2]), numero: String(parseInt(m[1], 10)),
          rotulo: 'OJ ' + parseInt(m[1], 10) + (m[2] ? ' da ' + m[2].toUpperCase().replace(/\s+/g, ' ') : '') + ' do TST' }, m.index, m.index + m[0].length);
      }
      RE_PN.lastIndex = 0;
      while ((m = RE_PN.exec(p))) {
        if (!livre(m.index, m.index + m[0].length)) continue;
        if (/^PN$/.test(m[0].slice(0, 2)) && !/\btst\b|normativo/i.test(p.slice(Math.max(0, m.index - 60), m.index + 60))) continue;
        nova({ tipo: 'precedente', tribunal: 'TST', especie: 'PN', numero: String(parseInt(m[1], 10)), rotulo: 'Precedente Normativo ' + parseInt(m[1], 10) + ' do TST' }, m.index, m.index + m[0].length);
      }
      RE_QO.lastIndex = 0;
      while ((m = RE_QO.exec(p))) {
        if (!livre(m.index, m.index + m[0].length)) continue;
        // Questao de ordem so a da TNU tem numeracao propria citada em pecas dos JEFs.
        if (!/\btnu\b|turma\s+nacional/i.test(p.slice(Math.max(0, m.index - 80), m.index + m[0].length + 80))) continue;
        nova({ tipo: 'precedente', tribunal: 'TNU', especie: 'QO', numero: String(parseInt(m[1], 10)), rotulo: 'Questão de Ordem ' + parseInt(m[1], 10) + ' da TNU' }, m.index, m.index + m[0].length);
      }
      RE_IRDR.lastIndex = 0;
      while ((m = RE_IRDR.exec(p))) {
        if (!livre(m.index, m.index + m[0].length)) continue;
        var tribI = tribunalPerto(p, m.index, m.index + m[0].length);
        nova({ tipo: 'precedente', tribunal: tribI, especie: m[1].toUpperCase(), numero: String(parseInt(m[2], 10)),
          rotulo: m[1].toUpperCase() + ' ' + parseInt(m[2], 10) + doTrib(tribI) }, m.index, m.index + m[0].length);
      }
    });
    // A mesma citação repetida na peça: a primeira fica com o que as outras trazem (relator, data, ementa transcrita)
    var primeira = {};
    lista.forEach(function (c) {
      var p = primeira[c.chave];
      if (!p) { primeira[c.chave] = c; c.vezes = 1; return; }
      p.vezes++;
      ['relator', 'orgao', 'transcricao'].forEach(function (k) { if (!p[k] && c[k]) p[k] = c[k]; });
      if (!p.datas.length && c.datas.length) p.datas = c.datas;
    });
    return lista;
  }

  // Só o que vai ao servidor: nada de texto da peça.
  function pedidoDoServidor(citacoes) {
    var vistos = {};
    var saida = [];
    citacoes.forEach(function (c) {
      if (vistos[c.chave]) return;
      vistos[c.chave] = true;
      var item = { id: c.id, tipo: c.tipo, numero: c.numero, tribunal: c.tribunal || '' };
      if (c.especie) item.especie = c.especie;
      if (c.classe) item.classe = c.classe;
      saida.push(item);
    });
    return saida.slice(0, 60);
  }

  // ---------------------------------------------------------------- comparar com o banco
  var VAZIAS = {};
  ('para pela pelo pelas pelos como mais sobre entre quando onde porque pois cada esta este essa esse isso aquele ' +
    'ainda apenas sendo seria pode podem deve devem tendo tambem desde contra apos ante perante assim mesmo outra ' +
    'outro outros outras quais qual sera serao foram seus suas dele dela nao sim')
    .split(/\s+/).forEach(function (w) { VAZIAS[w] = true; });
  function radical(w) { return Peca && Peca.radical ? Peca.radical(w) : normalizar(w); }
  function conjuntoDePalavras(t) {
    var s = {};
    (String(t || '').match(/[A-Za-zÀ-ÖØ-öø-ÿ]{4,}/g) || []).forEach(function (w) {
      if (!VAZIAS[normalizar(w)]) s[radical(w)] = true;
    });
    return s;
  }
  // Quanto da transcrição aparece no texto do banco (0 a 1), por palavras (radical), sem contar as repetidas.
  function cobertura(transcricao, textoBanco) {
    var t = Object.keys(conjuntoDePalavras(transcricao));
    if (t.length < 8) return null;
    var b = conjuntoDePalavras(textoBanco);
    var achadas = t.filter(function (w) { return b[w]; }).length;
    return achadas / t.length;
  }
  var TITULOS_NOME = /^(min|ministro|ministra|des|desembargador|desembargadora|juiz|juiza|federal|convocado|convocada|dr|dra|relator|relatora)$/;
  function partesDoNome(n) {
    return normalizar(n).replace(/\(.*?\)/g, ' ').split(/[^a-z]+/).filter(function (w) { return w.length >= 3 && !/^(das|dos|del)$/.test(w) && !TITULOS_NOME.test(w); });
  }
  // "Min. Nancy Andrighi" ~ "NANCY ANDRIGHI"; "Herman Benjamin" ~ "HERMAN BENJAMIN"
  function mesmoRelator(daPeca, doBanco) {
    // "LILIAN TOURINHO (para o acórdão: NEIAN MILHOMEM CRUZ)": vale qualquer um dos dois nomes
    var dentro = /\(([^)]*)\)/.exec(String(doBanco || ''));
    if (dentro && /:/.test(dentro[1]) && mesmoRelator(daPeca, dentro[1].split(':').pop())) return true;
    var a = partesDoNome(daPeca);
    var b = partesDoNome(doBanco);
    if (!a.length || !b.length) return null;
    var comuns = a.filter(function (w) { return b.indexOf(w) !== -1; }).length;
    return comuns >= Math.min(2, a.length) || (comuns >= 1 && a[a.length - 1] === b[b.length - 1]);
  }
  function diasEntre(x, y) { return Math.abs((Date.parse(x) - Date.parse(y)) / 86400000); }
  function chaveClasse(c) { return normalizar(c).replace(/\s+/g, ' ').replace(/\bnos?\b|\bnas?\b|\bem\b/g, 'no').trim(); }
  function fmtData(iso) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? m[3] + '/' + m[2] + '/' + m[1] : ''; }

  function textoDoJulgado(e) {
    var j = e.julgado || {};
    return [j.titulo, j.ementa, j.tese, j.questao, j.informacoes_complementares].filter(Boolean).join(' ');
  }

  // Escolhe, entre os julgados do mesmo número, o que mais bate com a peça (classe, data, relator).
  function melhorEncontrado(c, encontrados) {
    var melhor = null;
    var nota = -1;
    encontrados.forEach(function (e) {
      var j = e.julgado || {};
      var n = 0;
      if (c.classe && j.classe && chaveClasse(j.classe) === chaveClasse(c.classe)) n += 4;
      if (c.relator && j.relator && mesmoRelator(c.relator, j.relator)) n += 2;
      (c.datas || []).forEach(function (d) {
        if ((j.data_julgamento && d.data === String(j.data_julgamento).slice(0, 10)) || (j.data_publicacao && d.data === String(j.data_publicacao).slice(0, 10))) n += 3;
      });
      if (e.tipo === 'precedente' && e.via === 'numero') n += 1;
      if (n > nota) { nota = n; melhor = e; }
    });
    return melhor;
  }

  // c: citação; r: resposta do servidor para ela ({ encontrados, cobertura, datajud }).
  // -> { situacao: 'confirmada'|'confira'|'divergente'|'nao_encontrada'|'fora', motivos: [], julgado, outros, semelhanca }
  function avaliar(c, r) {
    r = r || {};
    var encontrados = r.encontrados || [];
    if (!encontrados.length) {
      var dj = r.datajud;
      var cob = r.cobertura || {};
      // "não encontrada" só quando o banco deveria ter: cobertura total, ou a data da peça cai no período coberto
      var coberto = cob.tipo === 'total' || (cob.tipo === 'periodo' && (c.datas || []).some(function (d) {
        return (!cob.desde || d.data >= cob.desde) && (!cob.ate || d.data <= cob.ate);
      }));
      var motivos = [];
      if (cob.texto) motivos.push(cob.texto);
      if (cob.tipo === 'periodo' && !coberto) motivos.push((c.datas || []).length ? 'A data citada na peça fica fora desse período.' : 'A peça não traz a data do julgado, então não dá para saber se ele deveria estar no banco.');
      if (dj && dj.existe) coberto = false;
      if (coberto) motivos.unshift(cob.tipo === 'total' ? 'Este número não está no banco. Pode ser citação inventada ou número errado.'
        : 'A data citada cai no período que o banco cobre e o número não está aqui. Pode ser citação inventada, número errado ou decisão monocrática.');
      if (dj && dj.existe) motivos.push('O processo existe no ' + (dj.tribunal || c.tribunal) + ' (DataJud' + (dj.classe ? ', ' + dj.classe : '') + '), mas o conteúdo do julgado não foi conferido.');
      else if (dj && dj.existe === false) motivos.push('O DataJud do CNJ não achou este número no ' + (dj.tribunal || c.tribunal) + '.');
      return { situacao: coberto || (dj && dj.existe === false) ? 'nao_encontrada' : 'fora', motivos: motivos, julgado: null, outros: 0 };
    }
    var e = melhorEncontrado(c, encontrados);
    var j = e.julgado || {};
    var graves = [];
    var leves = [];
    var conferidos = [];
    if (e.via === 'paradigma') leves.push('O número está no banco como processo paradigma do ' + (j.tribunal || '') + ' ' + (j.especie_nome || 'precedente') + ' ' + (j.numero || '') + '; o acórdão em si não está no banco.');
    if (c.tipo === 'precedente' && !c.tribunal && encontrados.length > 1) leves.push('A peça não diz de qual tribunal é; há ' + encontrados.length + ' com este número no banco. Mostrando o mais provável.');
    if (c.tipo === 'precedente' && /cancelad|superad|revogad|cancelamento/i.test(j.situacao || '')) graves.push('Situação no banco: ' + j.situacao + '.');
    if (c.classe && j.classe && e.tipo === 'acordao') {
      var mesmaClasse = encontrados.some(function (x) { return x.julgado && x.julgado.classe && chaveClasse(x.julgado.classe) === chaveClasse(c.classe); });
      if (!mesmaClasse) leves.push('Classe diferente: a peça diz ' + c.classe + '; no banco, ' + encontrados.map(function (x) { return x.julgado.classe; }).filter(Boolean).join(', ') + '.');
      else conferidos.push('classe');
    }
    if (c.relator) {
      if (!j.relator && e.tipo === 'acordao') leves.push('O banco não traz o relator deste tribunal; relator não conferido.');
      else if (j.relator) {
        var mr = mesmoRelator(c.relator, j.relator);
        if (mr === false) graves.push('Relator diferente: a peça diz ' + c.relator + '; no banco, ' + j.relator + '.');
        else if (mr) conferidos.push('relator');
      }
    }
    if (c.orgao && j.orgao_julgador) {
      var a = chaveOrgao(c.orgao);
      var b = chaveOrgao(j.orgao_julgador);
      if (a && b && b.indexOf(a) === -1 && a.indexOf(b) === -1) leves.push('Órgão diferente: a peça diz ' + c.orgao + '; no banco, ' + j.orgao_julgador + '.');
      else conferidos.push('órgão');
    }
    var datasBanco = [j.data_julgamento, j.data_publicacao].filter(Boolean).map(function (d) { return String(d).slice(0, 10); });
    if ((c.datas || []).length && datasBanco.length && e.tipo === 'acordao') {
      var bate = c.datas.some(function (d) {
        return datasBanco.some(function (x) { return d.data === x || (d.tipo !== 'julgamento' && diasEntre(d.data, x) <= 3); });
      });
      if (bate) conferidos.push('data');
      else leves.push('Data diferente: a peça diz ' + c.datas.map(function (d) { return fmtData(d.data); }).join(', ') + '; no banco, ' +
        (j.data_julgamento ? 'julgamento ' + fmtData(j.data_julgamento) : '') + (j.data_julgamento && j.data_publicacao ? ', ' : '') +
        (j.data_publicacao ? 'publicação ' + fmtData(j.data_publicacao) : '') + '.');
    }
    var sem = c.transcricao ? cobertura(c.transcricao, textoDoJulgado(e)) : null;
    var verbete = /^(SUM|SV|PN|OJ-)/.test(j.especie || '');
    if (sem != null && e.tipo === 'precedente' && sem < 0.75) {
      // Do precedente o banco tem só a questão e a tese; a peça costuma transcrever a ementa do julgado paradigma,
      // que é mais longa. Vale também o contrário: quanto da tese aparece no texto transcrito.
      var inversa = cobertura(textoDoJulgado(e), c.transcricao);
      if (inversa != null && inversa >= 0.6) { conferidos.push('tese'); sem = null; }
      else if (!verbete) {
        // tema: o banco não tem a ementa do paradigma, então a diferença não prova nada
        leves.push('O texto transcrito não está no banco, que guarda só a questão e a tese do tema (' + Math.round(sem * 100) + '% das palavras em comum). Confira a ementa no site oficial.');
        sem = null;
      }
    }
    if (sem != null) {
      var pct = Math.round(sem * 100);
      if (sem < 0.5) graves.push('A ementa transcrita na peça não bate com a do banco (' + pct + '% das palavras em comum). Pode ter sido inventada ou ser de outro julgado.');
      else if (sem < 0.75) leves.push('A ementa transcrita bate só em parte com a do banco (' + pct + '% das palavras em comum).');
      else conferidos.push('ementa');
    }
    // "Confirmada" só quando algum conteúdo foi comparado (relator, data, ementa ou tese). Se só o número bate, pode
    // ser número certo com tese, relator ou resultado inventados: fica em "Confira".
    var conteudo = conferidos.some(function (x) { return x === 'relator' || x === 'data' || x === 'ementa' || x === 'tese'; });
    if (!graves.length && !conteudo) {
      leves.push(e.tipo === 'precedente'
        ? 'Só o número foi conferido: a peça não transcreve a tese, então o conteúdo não foi comparado com o banco. Confira o que a peça diz antes de citar.'
        : 'Só o número foi conferido: a peça não traz relator, data nem ementa para comparar com o banco. Confira o conteúdo antes de citar.');
    }
    var situacao = graves.length ? 'divergente' : leves.length ? 'confira' : 'confirmada';
    return { situacao: situacao, motivos: graves.concat(leves), conferidos: conferidos, julgado: e, outros: encontrados.length - 1, semelhanca: sem };
  }

  var SITUACOES = {
    confirmada: { nome: 'Confirmada', explica: 'Está no banco e o conteúdo que a peça traz (relator, data, ementa ou tese) bate.' },
    confira: { nome: 'Confira', explica: 'Está no banco, mas há diferença leve, dado que o banco não tem ou só o número pôde ser conferido.' },
    divergente: { nome: 'Divergente', explica: 'Está no banco, mas relator, ementa ou situação não batem com a peça.' },
    nao_encontrada: { nome: 'Não encontrada', explica: 'O banco cobre este tribunal e não achou o número. Confira antes de usar.' },
    fora: { nome: 'Fora do banco', explica: 'O banco não cobre este tribunal ou período. Confira no site oficial.' },
  };
  function resumo(avaliacoes) {
    var r = { confirmada: 0, confira: 0, divergente: 0, nao_encontrada: 0, fora: 0 };
    avaliacoes.forEach(function (a) { r[a.situacao] = (r[a.situacao] || 0) + 1; });
    return r;
  }

  var VeroConferir = {
    acharCitacoes: acharCitacoes, pedidoDoServidor: pedidoDoServidor, avaliar: avaliar, resumo: resumo, cobertura: cobertura,
    mesmoRelator: mesmoRelator, chaveOrgao: chaveOrgao, relatorDoTrecho: relatorDoTrecho, datasDoTrecho: datasDoTrecho,
    orgaoDoTrecho: orgaoDoTrecho, tribunalDoCnj: tribunalDoCnj, transcricaoDe: transcricaoDe, SITUACOES: SITUACOES,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = VeroConferir;
  if (!raizGlobal || !raizGlobal.document) return;
  raizGlobal.VeroConferir = VeroConferir;

  // ================================================================ tela
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]; }); }
  function token() { try { return sessionStorage.getItem('painel_token') || ''; } catch (e) { return ''; } }
  function apiConferir(citacoes) {
    var p = raizGlobal.PainelSessao;
    var chamar = function () {
      return fetch('/api/jurisprudencia?acao=conferir', {
        method: 'POST', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token() },
        body: JSON.stringify({ citacoes: citacoes }),
      });
    };
    return (p && p.comSessaoRenovada ? p.comSessaoRenovada(chamar) : chamar()).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) { var e = new Error((d && d.erro) || ('Erro ' + r.status)); e.status = r.status; throw e; }
        return d;
      });
    });
  }

  var estado = { citacoes: [], avaliacoes: [], conferindo: false, filtro: '' };
  var alvo = null;

  function htmlInicio() {
    return '' +
      '<details class="panel juris-peca juris-conferir" id="juris-conferir-caixa">' +
        '<summary class="juris-peca-resumo">Conferir as citações de uma peça (.docx)</summary>' +
        '<p class="juris-info">Antes de protocolar: escolha a peça e eu confiro cada julgado citado no banco da VERO ' +
          '(número, relator, órgão, data e a ementa transcrita). A peça é lida aqui no seu computador; para o banco vão só os números citados.</p>' +
        '<div class="juris-peca-entrada">' +
          '<label class="juris-botao juris-peca-arquivo">Escolher a peça (.docx)<input type="file" id="juris-conferir-arquivo" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" hidden></label>' +
          '<button type="button" class="juris-limpar" id="juris-conferir-colar-abrir">Colar o texto</button>' +
        '</div>' +
        '<div id="juris-conferir-colar" hidden>' +
          '<textarea id="juris-conferir-texto" class="juris-campo juris-peca-texto" rows="8" placeholder="Cole aqui o texto da peça."></textarea>' +
          '<button type="button" class="juris-botao juris-peca-ler-texto" id="juris-conferir-ler-texto">Conferir as citações</button>' +
        '</div>' +
        '<p class="juris-info" id="juris-conferir-aviso" aria-live="polite"></p>' +
        '<div id="juris-conferir-resultado" aria-live="polite"></div>' +
      '</details>';
  }
  function aviso(t) { var a = alvo.querySelector('#juris-conferir-aviso'); if (a) a.textContent = t || ''; }

  function cortar(t, max) { var s = String(t || '').trim(); return s.length > max ? s.slice(0, max).replace(/\s+\S*$/, '') + '…' : s; }

  function cartao(c, a) {
    var s = SITUACOES[a.situacao];
    var e = a.julgado;
    var j = e ? e.julgado || {} : {};
    var titulo = e ? (e.tipo === 'precedente'
      ? esc(j.tribunal) + ' · ' + esc(j.especie_nome || j.especie) + ' nº ' + esc(j.numero)
      : esc(j.sigla || j.tribunal) + ' · ' + esc(((j.classe || '') + ' ' + (j.numero || '')).trim())) : '';
    var textoBanco = e ? (e.tipo === 'precedente' ? (j.tese || j.titulo || j.questao || '') : (j.ementa || '')) : '';
    var meta = [];
    if (j.orgao_julgador) meta.push(esc(j.orgao_julgador));
    if (j.relator) meta.push('Rel. ' + esc(j.relator));
    if (j.data_julgamento) meta.push('julg. ' + esc(fmtData(j.data_julgamento)));
    if (j.data_publicacao) meta.push('publ. ' + esc(fmtData(j.data_publicacao)));
    if (e && e.tipo === 'precedente' && j.situacao) meta.push(esc(j.situacao));
    var daPeca = [];
    if (c.relator) daPeca.push('Rel. ' + esc(c.relator));
    if (c.orgao) daPeca.push(esc(c.orgao));
    (c.datas || []).forEach(function (d) { daPeca.push((d.tipo === 'publicacao' ? 'publ. ' : d.tipo === 'julgamento' ? 'julg. ' : '') + esc(fmtData(d.data))); });
    return '' +
      '<article class="juris-conferir-item juris-conferir-' + a.situacao + '">' +
        '<div class="juris-conferir-topo"><span class="juris-conferir-selo juris-conferir-selo-' + a.situacao + '">' + esc(s.nome) + '</span>' +
          '<h4 class="juris-item-titulo">' + esc(c.rotulo) + '</h4></div>' +
        (a.motivos.length ? '<ul class="juris-conferir-motivos">' + a.motivos.map(function (m) { return '<li>' + esc(m) + '</li>'; }).join('') + '</ul>'
          : '<p class="juris-conferir-motivos">' + esc(s.explica) + (a.conferidos && a.conferidos.length ? ' Conferido: ' + esc(a.conferidos.join(', ')) + '.' : '') + '</p>') +
        '<div class="juris-conferir-lado">' +
          '<div class="juris-bloco"><span class="juris-bloco-rotulo">Na peça</span>' +
            (daPeca.length ? '<p class="juris-meta">' + daPeca.join(' · ') + '</p>' : '') +
            '<p>' + esc(cortar(c.transcricao || c.frase, 700)) + '</p></div>' +
          (e ? '<div class="juris-bloco"><span class="juris-bloco-rotulo">No banco: ' + titulo + '</span>' +
            (meta.length ? '<p class="juris-meta">' + meta.join(' · ') + '</p>' : '') +
            (textoBanco ? '<p>' + esc(cortar(textoBanco, 700)) + '</p>' + (textoBanco.length > 700 ? '<details><summary>Ver inteira</summary><p>' + esc(textoBanco) + '</p></details>' : '') : '') +
            (a.outros > 0 ? '<p class="juris-meta">Há mais ' + a.outros + ' julgado(s) com este número no banco.</p>' : '') +
            (j.link ? '<a class="juris-link" href="' + esc(j.link) + '" target="_blank" rel="noopener noreferrer">' + esc(j.link_nome || 'Abrir na fonte') + '</a>' : '') +
          '</div>' : '') +
        '</div>' +
      '</article>';
  }

  function mostrar() {
    var caixa = alvo.querySelector('#juris-conferir-resultado');
    if (!estado.citacoes.length) { caixa.innerHTML = ''; return; }
    if (estado.conferindo) { caixa.innerHTML = '<p class="juris-info">Conferindo ' + estado.citacoes.length + ' citações no banco…</p>'; return; }
    var r = resumo(estado.avaliacoes);
    var chips = Object.keys(SITUACOES).filter(function (k) { return r[k]; }).map(function (k) {
      return '<button type="button" class="juris-conferir-filtro juris-conferir-selo juris-conferir-selo-' + k + (estado.filtro === k ? ' ativo' : '') + '" data-f="' + k + '">' +
        esc(SITUACOES[k].nome) + ': ' + r[k] + '</button>';
    }).join(' ');
    var ordem = ['divergente', 'nao_encontrada', 'confira', 'fora', 'confirmada'];
    var itens = estado.citacoes.map(function (c, i) { return { c: c, a: estado.avaliacoes[i] }; })
      .filter(function (x) { return x.a && !x.c.repetida && (!estado.filtro || x.a.situacao === estado.filtro); })
      .sort(function (x, y) { return ordem.indexOf(x.a.situacao) - ordem.indexOf(y.a.situacao); });
    caixa.innerHTML =
      '<div class="juris-conferir-resumo"><p class="juris-bloco-rotulo">' + estado.citacoes.filter(function (c) { return !c.repetida; }).length + ' citações na peça</p>' + chips +
        (estado.filtro ? ' <button type="button" class="juris-limpar juris-conferir-filtro" data-f="">Ver todas</button>' : '') + '</div>' +
      itens.map(function (x) { return cartao(x.c, x.a); }).join('') +
      '<p class="juris-info">A conferência compara números e palavras; ela não lê o inteiro teor. Abra a fonte de cada julgado antes de protocolar.</p>';
  }

  function conferir(paragrafos) {
    estado.citacoes = acharCitacoes(paragrafos);
    estado.avaliacoes = [];
    estado.filtro = '';
    if (!estado.citacoes.length) {
      aviso('Não achei citação de julgado na peça (número de processo, REsp, súmula, tema, OJ). Se há citações, confira se o número está completo.');
      mostrar();
      return;
    }
    aviso('');
    estado.conferindo = true;
    mostrar();
    apiConferir(pedidoDoServidor(estado.citacoes)).then(function (d) {
      var res = (d && d.resultados) || {};
      var porChave = {};
      estado.citacoes.forEach(function (c) { if (!c.repetida) porChave[c.chave] = c.id; });
      estado.avaliacoes = estado.citacoes.map(function (c) { return avaliar(c, res[porChave[c.chave]]); });
    }).catch(function (e) {
      aviso(e.status === 401 ? 'Sua sessão expirou. Entre de novo no painel.' : (e.message || 'Não foi possível conferir agora.'));
      estado.citacoes = [];
    }).then(function () { estado.conferindo = false; mostrar(); });
  }

  function ligar() {
    alvo.querySelector('#juris-conferir-arquivo').addEventListener('change', function () {
      var arq = this.files && this.files[0];
      this.value = '';
      if (!arq) return;
      if (!/\.docx$/i.test(arq.name)) { aviso('Escolha um arquivo .docx (no Word: Salvar como > Documento do Word). Para PDF, cole o texto.'); return; }
      aviso('Lendo a peça…');
      arq.arrayBuffer().then(Peca.lerDocx).then(conferir).catch(function (e) { aviso(e.message || 'Não foi possível ler a peça.'); });
    });
    alvo.querySelector('#juris-conferir-colar-abrir').addEventListener('click', function () {
      var c = alvo.querySelector('#juris-conferir-colar');
      c.hidden = !c.hidden;
      if (!c.hidden) alvo.querySelector('#juris-conferir-texto').focus();
    });
    alvo.querySelector('#juris-conferir-ler-texto').addEventListener('click', function () {
      var t = alvo.querySelector('#juris-conferir-texto').value;
      if (!t.trim()) { aviso('Cole o texto da peça primeiro.'); return; }
      conferir(Peca.paragrafosDoTexto(t));
    });
    alvo.querySelector('#juris-conferir-resultado').addEventListener('click', function (ev) {
      var b = ev.target.closest('.juris-conferir-filtro');
      if (!b) return;
      var f = b.getAttribute('data-f') || '';
      estado.filtro = estado.filtro === f ? '' : f;
      mostrar();
    });
  }

  function montar(elemento) {
    if (!elemento || !Peca) return;
    alvo = elemento;
    alvo.innerHTML = htmlInicio();
    ligar();
  }

  raizGlobal.JurisprudenciaConferir = { montar: montar, _interno: { estado: estado, conferir: conferir, mostrar: mostrar } };
})(typeof window !== 'undefined' ? window : null);
