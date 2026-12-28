/* Aba "Jurisprudência": busca de julgados a partir da peça.
   O advogado escolhe a peça (.docx) ou cola o texto; a leitura e a separação das teses acontecem AQUI no navegador
   (a peça não sai do computador). Para cada tese, só as palavras de busca (sem nomes, CPF ou números) vão para
   /api/jurisprudencia?acao=peca, que devolve de 3 a 5 julgados do banco "VERO Jurisprudência".
   Duas partes: VeroPeca (funções puras, testadas no Node em tests/jurisprudencia-peca.test.js) e a tela
   (window.JurisprudenciaPeca.montar), que usa as citações e o destaque de jurisprudencia-ui.js.

   Pontos de troca para depois (sem custo hoje):
   - Separar as teses com IA: separarTeses() é por títulos. Para usar uma IA, mande a ela SÓ textoParaIA(tese)
     (já sem nomes, CPF, processo etc.) e troque o resultado aqui; o resto da tela continua igual.
   - Busca por sentido: escolhida no servidor (variável JURIS_PECA_BUSCA em api/jurisprudencia.js). */
(function (raizGlobal) {
  'use strict';

  // ---------------------------------------------------------------- texto e palavras
  function normalizar(w) { return String(w || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
  // Mesmo "radical" da tela de pesquisa: "danos morais" ~ "dano moral", "indenizações" ~ "indenização".
  function radical(w) {
    var r = normalizar(w);
    if (r.length > 5 && /(oes|aes|aos)$/.test(r)) r = r.slice(0, -3) + 'ao';
    else if (r.length > 4 && /ais$/.test(r)) r = r.slice(0, -3) + 'al';
    else if (r.length > 4 && /eis$/.test(r)) r = r.slice(0, -3) + 'el';
    else if (r.length > 5 && /(res|zes|ses)$/.test(r)) r = r.slice(0, -2);
    else if (r.length > 3 && /s$/.test(r)) r = r.slice(0, -1);
    if (r.length >= 5 && /[ao]$/.test(r)) r = r.slice(0, -1);
    return r;
  }
  var PALAVRA = /[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ'-]*/g;
  function palavras(t) { return String(t || '').match(PALAVRA) || []; }

  // Palavras que não ajudam a achar julgado: gramática, fórmulas de peça e nomes das partes no processo.
  var GRAMATICA = {};
  var VAZIAS = {};
  ('a o e as os de da do das dos em no na nos nas num numa por para pra com sem que ou se um uma uns umas ao aos ' +
    'pela pelo pelas pelos este esta estes estas esse essa esses essas isso isto aquele aquela aquilo neste nesta ' +
    'nesse nessa naquele naquela deste desta desse dessa daquele daquela dele dela deles delas seu sua seus suas ' +
    'meu minha nosso nossa lhe lhes ele ela eles elas qual quais quanto quando onde como porque pois porquanto ' +
    'mas porem contudo todavia entretanto assim ainda tambem ja mais menos muito muita muitos muitas pouco ' +
    'sobre entre ate apos ante perante desde contra sob tal tais todo toda todos todas cada outro outra outros ' +
    'outras mesmo mesma mesmos mesmas qualquer quaisquer nao sim nem so apenas bem tanto tao ser sendo sido sera ' +
    'serao seria seriam foi foram era eram estar esta estao estava estavam ter tem tendo tinha tinham teve tiveram ' +
    'haver ha havia houve fazer faz feito feita deve devem devera deveria pode podem podera poderia vez vezes')
    .split(/\s+/).forEach(function (w) { if (w) GRAMATICA[w] = true; });
  // Formulas de peca: valem so para as palavras do corpo (no titulo, "data", "valor", "pedido" podem ser a tese).
  ('conforme segundo consoante acima abaixo seguinte seguintes referido referida presente presentes caso casos ' +
    'forma modo sentido razao termos termo fim fins inclusive somente sempre nunca logo portanto dessarte destarte ' +
    'excelencia vossa excelentissimo excelentissima senhor senhora doutor doutora meritissimo nobre julgador juizo ' +
    'juiz juiza autor autora autores autoras requerente requerentes requerido requerida requeridos requeridas reu ' +
    're reus parte partes promovente promovido promovida demandante demandada demandado reclamante reclamada ' +
    'reclamado recorrente recorrida recorrido apelante apelado apelada agravante agravado agravada embargante ' +
    'embargado impetrante impetrado exequente executado executada cliente acao demanda processo processos autos ' +
    'peticao inicial pedido pedidos fato fatos direito direitos documento documentos anexo anexos fls folha folhas ' +
    'pagina paginas item itens art arts artigo artigos inciso incisos paragrafo caput alinea lei leis decreto ' +
    'codigo vide cf cpc cc clt cdc stf stj tst tnu trf trt tjap pje doc docs id nº n numero dia dias mes meses ano ' +
    'anos data valor valores real reais quantia montante maneira questao ponto pontos tema demais aqui ali ' +
    'requer requerer requerimento pede pleiteia pleitear postula postular busca buscar sera seja sejam fosse ' +
    'tratar trata trata-se tratando havendo considerando considerar visto vista bem como dito dita supra retro ' +
    'deferimento deferir conceder concessao julgar julgamento procedente procedencia improcedente total parcial')
    .split(/\s+/).forEach(function (w) { if (w) VAZIAS[w] = true; });
  Object.keys(GRAMATICA).forEach(function (w) { VAZIAS[w] = true; });
  function vazia(w) { return VAZIAS[normalizar(w)] === true; }
  function gramatical(w) { return GRAMATICA[normalizar(w)] === true; }

  // ---------------------------------------------------------------- leitura do .docx (zip) no navegador
  var LIMITE_ARQUIVO = 15 * 1024 * 1024;

  function inflarRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') return Promise.reject(new Error('Este navegador não abre .docx. Atualize o navegador ou cole o texto da peça.'));
    var fluxo = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(fluxo).arrayBuffer().then(function (b) { return new Uint8Array(b); });
  }
  function textoUtf8(bytes) { return new TextDecoder('utf-8').decode(bytes); }

  // Devolve o conteúdo (Uint8Array) de um arquivo de dentro do zip, ou null se não existir.
  function lerDoZip(buffer, nome) {
    var u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var fimCentral = -1;
    for (var i = u8.length - 22; i >= 0 && i >= u8.length - 65557; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { fimCentral = i; break; }
    }
    if (fimCentral < 0) return Promise.reject(new Error('O arquivo não parece um .docx. Salve a peça como .docx no Word ou cole o texto.'));
    var quantos = dv.getUint16(fimCentral + 10, true);
    var p = dv.getUint32(fimCentral + 16, true);
    for (var n = 0; n < quantos && p + 46 <= u8.length; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      var metodo = dv.getUint16(p + 10, true);
      var tamanho = dv.getUint32(p + 20, true);
      var tamNome = dv.getUint16(p + 28, true);
      var tamExtra = dv.getUint16(p + 30, true);
      var tamComent = dv.getUint16(p + 32, true);
      var local = dv.getUint32(p + 42, true);
      var nomeItem = textoUtf8(u8.subarray(p + 46, p + 46 + tamNome));
      p += 46 + tamNome + tamExtra + tamComent;
      if (nomeItem !== nome) continue;
      if (dv.getUint32(local, true) !== 0x04034b50) return Promise.reject(new Error('Arquivo .docx danificado.'));
      var inicio = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
      var dados = u8.subarray(inicio, inicio + tamanho);
      if (metodo === 0) return Promise.resolve(dados);
      if (metodo === 8) return inflarRaw(dados);
      return Promise.reject(new Error('Compressão do .docx não suportada. Cole o texto da peça.'));
    }
    return Promise.resolve(null);
  }

  function desfazerXml(t) {
    return String(t).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
      .replace(/&#x([0-9a-f]+);/gi, function (m, h) { return String.fromCodePoint(parseInt(h, 16)); })
      .replace(/&#(\d+);/g, function (m, d) { return String.fromCodePoint(parseInt(d, 10)); })
      .replace(/&amp;/g, '&');
  }

  // Estilos de título: pelo nome em styles.xml ("heading 1" mesmo no Word em português; "Título 1" nos modelos).
  function estilosDeTitulo(stylesXml) {
    var ids = {};
    String(stylesXml || '').replace(/<w:style\b[^>]*w:styleId="([^"]+)"[^>]*>([\s\S]*?)<\/w:style>/g, function (m, id, corpo) {
      var nome = /<w:name w:val="([^"]+)"/.exec(corpo);
      if (/^(heading|t[ií]tulo|title|subtitle|subt[ií]tulo)\b/i.test(nome ? nome[1] : '') || /^(heading|ttulo|titulo|title)/i.test(id)) ids[id] = true;
      return m;
    });
    return ids;
  }

  function negritoLigado(rPr) {
    var m = /<w:b(?:\s+w:val="([^"]*)")?\s*\/>/.exec(rPr || '');
    return !!m && !/^(0|false|off)$/i.test(m[1] || '');
  }

  // document.xml -> [{ texto, estiloTitulo, negrito, numerado }]
  function paragrafosDoXml(docXml, idsTitulo) {
    var saida = [];
    var reP = /<w:p\b[^>]*?(?:\/>|>([\s\S]*?)<\/w:p>)/g;
    var m;
    while ((m = reP.exec(docXml))) {
      var corpo = m[1] || '';
      var pPr = (/<w:pPr>([\s\S]*?)<\/w:pPr>/.exec(corpo) || [])[1] || '';
      var estilo = (/<w:pStyle w:val="([^"]+)"/.exec(pPr) || [])[1] || '';
      var texto = '';
      var runsComTexto = 0;
      var runsNegrito = 0;
      var negritoParagrafo = negritoLigado((/<w:rPr>([\s\S]*?)<\/w:rPr>/.exec(pPr) || [])[1]);
      corpo.replace(/<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g, function (mr, run) {
        var t = '';
        run.replace(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\/>|<w:cr\/>/g, function (mt, txt) {
          t += txt != null ? desfazerXml(txt) : ' ';
          return mt;
        });
        if (t.trim()) {
          runsComTexto++;
          var rPr = (/<w:rPr>([\s\S]*?)<\/w:rPr>/.exec(run) || [])[1] || '';
          if (negritoLigado(rPr)) runsNegrito++;
        }
        texto += t;
        return mr;
      });
      texto = texto.replace(/\s+/g, ' ').trim();
      if (!texto) continue;
      saida.push({
        texto: texto,
        estiloTitulo: !!(estilo && idsTitulo[estilo]),
        negrito: runsComTexto > 0 && (runsNegrito === runsComTexto || negritoParagrafo),
        numerado: /<w:numPr>/.test(pPr),
      });
    }
    return saida;
  }

  // ArrayBuffer do .docx -> Promise de parágrafos
  function lerDocx(buffer) {
    var tamanho = buffer && (buffer.byteLength || 0);
    if (!tamanho) return Promise.reject(new Error('Arquivo vazio.'));
    if (tamanho > LIMITE_ARQUIVO) return Promise.reject(new Error('Arquivo maior que 15 MB. Cole o texto da peça.'));
    return lerDoZip(buffer, 'word/document.xml').then(function (doc) {
      if (!doc) throw new Error('O arquivo não parece um .docx. Salve a peça como .docx no Word ou cole o texto.');
      return lerDoZip(buffer, 'word/styles.xml').catch(function () { return null; }).then(function (estilos) {
        return paragrafosDoXml(textoUtf8(doc), estilosDeTitulo(estilos ? textoUtf8(estilos) : ''));
      });
    });
  }

  // Notas de modelo entre colchetes, em MAIÚSCULAS ("[ESTADO CIVIL]", "[CASO A AUTORA TENHA 60 ANOS...]"): saem.
  function semNotasDeModelo(t) {
    return String(t || '').replace(/\[([^\]]{1,400})\]/g, function (m, dentro) { return quaseTudoMaiusculo(dentro) ? ' ' : m; });
  }
  var CONECTIVO_FINAL = /\b(d[aeo]s?|e|em|n[ao]s?|a|o|as|os|ao|aos|para|por|pel[ao]s?|com|sem|que|sobre|entre|ou)$/i;
  // Texto colado (inclusive de PDF) -> parágrafos. Junta as linhas quebradas pelo PDF, tira número de página e as
  // linhas repetidas em toda página (cabeçalho/rodapé). Sem estilo: título é reconhecido por MAIÚSCULAS ou numeração.
  function paragrafosDoTexto(texto) {
    var linhas = semNotasDeModelo(texto).split(/\r?\n/).map(function (l) { return l.replace(/\s+/g, ' ').trim(); });
    var vezes = {};
    linhas.forEach(function (l) { if (l.length > 10) vezes[l] = (vezes[l] || 0) + 1; });
    var saida = [];
    var anterior = null;
    linhas.forEach(function (l) {
      if (!l) { anterior = null; return; }
      if (/^(page|p[aá]gina|p[aá]g\.?)\s*\d+(\s*(of|de|\/)\s*\d+)?$/i.test(l) || vezes[l] >= 3) return;
      var junta = anterior && !/[.:;!?"”)]$/.test(anterior.texto) && anterior.texto.length > 40 &&
        (/^[a-zà-öø-ÿ(]/.test(l) || CONECTIVO_FINAL.test(anterior.texto) || /,$/.test(anterior.texto));
      if (junta) { anterior.texto += ' ' + l; return; }
      anterior = { texto: l, estiloTitulo: false, negrito: false, numerado: false };
      saida.push(anterior);
    });
    return saida;
  }

  // ---------------------------------------------------------------- títulos e teses
  var NUMERACAO = /^\s*(?:\d{1,2}(?:\.\d{1,2}){0,3}[.)\-–]?|[IVXLC]{1,6}\s*[.)\-–]|[a-z]\))\s+/;
  function semNumeracao(t) { return String(t || '').replace(NUMERACAO, '').replace(/^[\s.\-–—:]+|[\s.\-–—:]+$/g, '').trim(); }
  function quaseTudoMaiusculo(t) {
    var letras = String(t).replace(/[^A-Za-zÀ-ÖØ-öø-ÿ]/g, '');
    if (letras.length < 4) return false;
    var maiusc = letras.replace(/[^A-ZÀ-ÖØ-Þ]/g, '').length;
    return maiusc / letras.length >= 0.85;
  }
  function ehTitulo(p) {
    var t = p.texto;
    if (t.length < 3 || t.length > 160) return false;
    if (/[.;,]$/.test(t) && !quaseTudoMaiusculo(t)) return false; // frase comum terminada em ponto
    if (p.estiloTitulo) return true;
    if (quaseTudoMaiusculo(t) && t.length <= 140 && palavras(t).length >= 2) return true;
    if (p.negrito && t.length <= 140 && palavras(t).length <= 18) return true;
    if (NUMERACAO.test(t) && t.length <= 160 && /^\s*\S+\s+(d[oa]s?|de)\b/i.test(t)) return true; // "2.1 Da repetição..."
    return false;
  }

  // Tipo de cada título: o que é tese e o que é parte fixa da peça.
  function tipoTitulo(titulo) {
    var n = normalizar(semNumeracao(titulo));
    if (/^(excelentissim|exmo|ao juizo|ao excelentissim|ilustrissim|egregi)/.test(n)) return 'cabecalho';
    if (/\b(dos fatos|do fato|sintese|sinopse|breve relato|resumo|relatorio|historico|da narrativa)\b/.test(n) && n.length < 60) return 'fatos';
    if (/\b(dos pedidos|do pedido|dos requerimentos|do requerimento|requer|valor da causa|das provas|da prova|conclusao|termos em que|nestes termos|pede deferimento|dos documentos|rol de)\b/.test(n) && n.length < 70) return 'fim';
    if (/^(d[oa]s? )?(direito|fundamentos?( juridicos?)?|fundamentacao( juridica)?|merito|razoes( recursais| do recurso)?|(questoes )?preliminar(es)?( e (das )?questoes processuais)?)$/.test(n)) return 'divisao';
    return 'tese';
  }
  // Teses que raramente pedem jurisprudência: vêm desmarcadas (o advogado marca se quiser).
  function teseSecundaria(titulo) {
    return /gratuidade|justica gratuita|assistencia judiciaria|prioridade|tramitacao|tempestividade|preparo|cabimento|audiencia|juizo 100|qualificacao|enderec|intimac|notificac|distribuic|segredo de justica/.test(normalizar(titulo));
  }

  // Parágrafos -> [{ titulo, texto, marcada }]. Até 12 teses. Se a peça tem "Dos fatos", "Do direito" ou
  // "Das preliminares", o que vem antes do primeiro deles (endereçamento, nome da ação, avisos) não é tese.
  function separarTeses(paragrafos) {
    var blocos = [];
    var atual = null;
    var parado = false;
    var lista = paragrafos || [];
    var comeco = 0;
    for (var k = 0; k < lista.length; k++) {
      if (ehTitulo(lista[k]) && /^(fatos|divisao)$/.test(tipoTitulo(lista[k].texto))) { comeco = k; break; }
    }
    lista.slice(comeco).forEach(function (p) {
      if (ehTitulo(p)) {
        var tipo = tipoTitulo(p.texto);
        if (tipo === 'fim') { parado = true; atual = null; return; }
        // depois dos pedidos (assinatura, anexos), só um novo "Do direito"/"Dos fatos" volta a contar
        if (parado && tipo !== 'divisao' && tipo !== 'fatos') { atual = null; return; }
        parado = false;
        atual = { titulo: semNumeracao(p.texto), tipo: tipo, partes: [] };
        blocos.push(atual);
        return;
      }
      if (atual && !parado) atual.partes.push(p.texto);
    });
    var teses = [];
    blocos.forEach(function (b) {
      var texto = b.partes.join('\n');
      if (b.tipo === 'tese' && (texto.length >= 80 || b.titulo.length >= 15)) teses.push({ titulo: b.titulo, texto: texto });
    });
    if (!teses.length) {
      // Sem subtítulos: usa a divisão "Do direito"/"Do mérito" inteira, se houver texto.
      blocos.forEach(function (b) {
        var texto = b.partes.join('\n');
        if (b.tipo === 'divisao' && texto.length >= 300) teses.push({ titulo: b.titulo, texto: texto });
      });
    }
    return teses.slice(0, 12).map(function (t) {
      return { titulo: t.titulo.slice(0, 160), texto: t.texto.slice(0, 20000), marcada: !teseSecundaria(t.titulo) };
    });
  }

  // ---------------------------------------------------------------- dados pessoais
  // Nomes das partes: sequências em MAIÚSCULAS (ou Iniciais Maiúsculas) seguidas da qualificação ("brasileira",
  // "portador", "inscrito no CPF"...). Só os primeiros parágrafos (onde fica a qualificação).
  var CONECTIVOS_NOME = { de: 1, da: 1, do: 1, das: 1, dos: 1, e: 1 };
  var MARCA_QUALIFICACAO = /^[\s,]*(?:\(?[^,)]{0,30}\)?[\s,]+)?(brasileir|portador|inscrit|nascid|solteir|casad|viuv|divorciad|separad|uniao estavel|aposentad|pensionista|menor|neste ato|representad|domiciliad|residente|do lar|servidor|autonom|agricultor|lavrador|estudante|desempregad|empresari|comerciant|professor|motorista|operador|auxiliar|tecnic|assistente|portadora|cpf|rg\b)/;
  function detectarNomes(paragrafos, minusculas) {
    var nomes = {};
    var comum = minusculas || {};
    (paragrafos || []).slice(0, 25).forEach(function (p) {
      var t = p.texto;
      var re = /((?:[A-ZÀ-ÖØ-Þ][A-Za-zÀ-ÖØ-öø-ÿ'-]+|d[aeo]s?|e)(?:\s+(?:[A-ZÀ-ÖØ-Þ][A-Za-zÀ-ÖØ-öø-ÿ'-]+|d[aeo]s?|DA|DE|DO|DAS|DOS|E)){1,7})/g;
      var m;
      while ((m = re.exec(t))) {
        var nome = m[1].trim();
        var partes = nome.split(/\s+/).filter(function (w) { return !CONECTIVOS_NOME[w.toLowerCase()]; });
        if (partes.length < 2) continue;
        var depois = normalizar(t.slice(m.index + m[0].length, m.index + m[0].length + 60));
        if (!MARCA_QUALIFICACAO.test(depois)) continue;
        // palavra que a peça também usa em minúscula ("civil", "estado") não é nome
        partes.forEach(function (w) { if (w.length >= 3 && !vazia(w) && !comum[normalizar(w)]) nomes[normalizar(w)] = true; });
      }
    });
    return nomes;
  }

  // Tira CPF, CNPJ, RG, processo, NB, OAB, e-mail, telefone, CEP e os nomes detectados.
  function anonimizar(texto, nomes) {
    var t = String(texto || '')
      .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[E-MAIL]')
      .replace(/\b\d{7}-?\d{2}\.?\d{4}\.?\d\.?\d{2}\.?\d{4}\b/g, '[PROCESSO]')
      .replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, '[CNPJ]')
      .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '[CPF]')
      .replace(/\b(?:NB|benef[ií]cio(?: n[ºo°.]*)?)\s*:?\s*\d{3}\.?\d{3}\.?\d{3}-?\d\b/gi, '[NB]')
      .replace(/\bOAB\s*\/?\s*[A-Z]{2}\s*(?:n[ºo°.]*\s*)?\d[\d.]*\b/gi, '[OAB]')
      .replace(/\bRG\s*(?:n[ºo°.]*\s*)?[\d.\-xX]{5,}\b/gi, '[RG]')
      .replace(/\b\d{5}-\d{3}\b/g, '[CEP]')
      .replace(/(?:\(\d{2}\)\s?|\b\d{2}\s)?\b9?\d{4}-\d{4}\b/g, '[TELEFONE]')
      .replace(/\b\d{6,}\b/g, '[NÚMERO]');
    var lista = Object.keys(nomes || {});
    if (lista.length) {
      t = t.replace(PALAVRA, function (w) { return nomes[normalizar(w)] ? '[NOME]' : w; });
    }
    return t;
  }

  // ---------------------------------------------------------------- palavras de busca
  // Palavras que aparecem escritas em minúscula em algum lugar da peça (nome próprio quase nunca aparece assim).
  function vocabularioMinusculo(paragrafos) {
    var v = {};
    (paragrafos || []).forEach(function (p) {
      // e-mail e site ficam de fora: "maria@..." não faz de "maria" uma palavra comum
      var t = String(p.texto).replace(/\S+@\S+|\b(?:https?:\/\/|www\.)\S+|\b\S+\.(?:com|br|net|org|adv|jus|gov)(?:\.\S+)?\b/gi, ' ');
      palavras(t).forEach(function (w) { if (/^[a-zà-öø-ÿ]/.test(w)) v[normalizar(w)] = true; });
    });
    return v;
  }

  var SIGLAS_DE_LEI = /^(art|arts|artigo|artigos|cpc|cf|crfb|cc|clt|cdc|ctn|lei|inciso|paragrafo|caput|n|no)$/;
  // Tese -> "dano moral desconto indevido benefício" (até 5 palavras, as do título primeiro).
  function palavrasDaTese(tese, contexto) {
    var ctx = contexto || {};
    var minusc = ctx.minusculas || {};
    var nomes = ctx.nomes || {};
    var escolhidas = [];
    var radicais = {};
    function aceitar(w, doTitulo) {
      var n = normalizar(w);
      if (n.length < 3 || (doTitulo ? gramatical(w) : vazia(w)) || nomes[n] || /\d/.test(n)) return false;
      var r = radical(w);
      if (radicais[r]) return false;
      radicais[r] = true;
      escolhidas.push(w.toLowerCase());
      return true;
    }
    var titulo = semNumeracao(tese.titulo).replace(/^(?:d[oa]s?|de|n[oa]s?)\s+/i, '');
    var tituloMaiusculo = quaseTudoMaiusculo(titulo);
    palavras(titulo).forEach(function (w) {
      if (escolhidas.length >= 5 || SIGLAS_DE_LEI.test(normalizar(w))) return;
      // palavra do título: vale se aparece em minúscula na peça (ou se o título já veio em minúscula); sigla
      // ("IRPF", "SELIC", "BPC") vale num título escrito normal, onde dá para distinguir sigla de nome
      var sigla = !tituloMaiusculo && /^[A-ZÀ-Þ]{2,6}$/.test(w);
      if (/^[a-zà-öø-ÿ]/.test(w) || minusc[normalizar(w)] || sigla) aceitar(w, true);
    });
    // corpo: as mais frequentes escritas em minúscula, para completar 4 (5 se o título trouxe só 1)
    var alvo = escolhidas.length <= 1 ? 4 : Math.max(4, escolhidas.length);
    var freq = {};
    var forma = {};
    palavras(tese.texto).forEach(function (w) {
      if (!/^[a-zà-öø-ÿ]/.test(w) || w.length < 4 || vazia(w)) return;
      var r = radical(w);
      freq[r] = (freq[r] || 0) + 1;
      if (!forma[r]) forma[r] = w;
    });
    Object.keys(freq).filter(function (r) { return freq[r] >= 2; })
      .sort(function (a, b) { return freq[b] - freq[a] || a.localeCompare(b); })
      .forEach(function (r) { if (escolhidas.length < Math.min(alvo, 5)) aceitar(forma[r]); });
    return anonimizar(escolhidas.join(' '), nomes).replace(/\[[^\]]+\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
  }

  // ---------------------------------------------------------------- área do direito
  var AREAS = {
    civel: { nome: 'Cível / consumidor (TJAP e STJ)' },
    trabalhista: { nome: 'Trabalhista (TRT8 e súmulas/OJs do TST)' },
    previdenciario: { nome: 'Previdenciário, tributário federal e JEF (TNU, Turmas Recursais PA/AP, TRF1 e STJ)' },
  };
  function detectarArea(paragrafos) {
    var t = normalizar((paragrafos || []).map(function (p) { return p.texto; }).join('\n'));
    function conta(re, peso) { var m = t.match(re); return m ? m.length * peso : 0; }
    var pontos = {
      trabalhista: conta(/\breclamad[ao]s?\b|\breclamantes?\b/g, 3) + conta(/\bclt\b|consolidacao das leis do trabalho|justica do trabalho|vara do trabalho|\btrt\b|verbas rescisorias|horas extras|vinculo empregaticio|empregad[oa]r?\b/g, 2),
      previdenciario: conta(/em face d[oa] (inss|instituto nacional do seguro social)|juizado especial federal|justica federal|vara federal/g, 5) +
        conta(/fazenda nacional|receita federal|imposto de renda|\birpf\b|\brgps\b|beneficio assistencial|\bbpc\b|\bloas\b|aposentadoria|auxilio[- ]doenca|auxilio por incapacidade|salario[- ]maternidade|pensao por morte|qualidade de segurad|carencia/g, 2),
      civel: conta(/codigo de defesa do consumidor|\bcdc\b|instituicao financeira|\bbanco\b|consignado|relacao de consumo|juizado especial civel|dano moral/g, 2),
    };
    var melhor = 'civel';
    if (pontos.trabalhista > pontos[melhor]) melhor = 'trabalhista';
    if (pontos.previdenciario > pontos[melhor]) melhor = 'previdenciario';
    return melhor;
  }

  // Tudo o que a tela precisa a partir dos parágrafos.
  function analisarPeca(paragrafos) {
    paragrafos = (paragrafos || []).map(function (p) { return Object.assign({}, p, { texto: semNotasDeModelo(p.texto).replace(/\s+/g, ' ').trim() }); })
      .filter(function (p) { return p.texto; });
    var minusculas = vocabularioMinusculo(paragrafos);
    var contexto = { minusculas: minusculas, nomes: detectarNomes(paragrafos, minusculas) };
    var teses = separarTeses(paragrafos).map(function (t) {
      return { titulo: anonimizar(t.titulo, contexto.nomes), texto: t.texto, marcada: t.marcada, termos: palavrasDaTese(t, contexto) };
    });
    return { area: detectarArea(paragrafos), teses: teses, nomes: contexto.nomes, total_paragrafos: (paragrafos || []).length };
  }

  // Ponto de troca da IA: o único texto da tese que poderia sair do computador.
  function textoParaIA(tese, nomes) { return anonimizar(tese.titulo + '\n' + tese.texto, nomes); }

  // ---------------------------------------------------------------- por que o julgado serve
  function textoDoJulgado(item) {
    var j = item.julgado || {};
    return [j.titulo, j.tese, j.questao, j.ementa].filter(Boolean).join(' ');
  }
  function listaComE(l) { return l.length <= 1 ? (l[0] || '') : l.slice(0, -1).join(', ') + ' e ' + l[l.length - 1]; }
  function porqueServe(item, termos, area) {
    var j = item.julgado || {};
    var texto = {};
    palavras(textoDoJulgado(item)).forEach(function (w) { texto[radical(w)] = true; });
    var achadas = [];
    palavras(termos).forEach(function (w) {
      if (vazia(w) || w.length < 3) return;
      if (texto[radical(w)] && achadas.indexOf(w.toLowerCase()) === -1) achadas.push(w.toLowerCase());
    });
    var partes = [];
    if (item.tipo === 'precedente') {
      partes.push(j.verbete ? 'Verbete do ' + j.tribunal + ' sobre o tema' : 'Precedente qualificado do ' + j.tribunal + (j.tese ? ' com tese firmada' : ' (ainda sem tese firmada)'));
    } else {
      var local = { civel: 'TJAP', trabalhista: 'TRT8', previdenciario: 'TNU' }[area];
      var nomeTrib = j.tribunal === 'TRPAAP' ? 'da Turma Recursal PA/AP' : 'do ' + j.tribunal;
      partes.push(j.tribunal === local ? 'Acórdão ' + nomeTrib + ', o tribunal da sua causa' : 'Acórdão ' + nomeTrib);
      if (j.resultado && j.resultado !== 'nao_identificado') partes.push('resultado estimado: ' + String(j.resultado_nome || '').toLowerCase());
    }
    if (achadas.length) partes.push('trata de ' + listaComE(achadas));
    var frase = partes.join('; ') + '.';
    if (item.ampliada) frase += ' Achado com menos palavras: confira se é a mesma tese.';
    return frase.charAt(0).toUpperCase() + frase.slice(1);
  }

  var VeroPeca = {
    lerDocx: lerDocx, lerDoZip: lerDoZip, paragrafosDoXml: paragrafosDoXml, estilosDeTitulo: estilosDeTitulo,
    paragrafosDoTexto: paragrafosDoTexto, ehTitulo: ehTitulo, tipoTitulo: tipoTitulo, separarTeses: separarTeses,
    detectarNomes: detectarNomes, anonimizar: anonimizar, palavrasDaTese: palavrasDaTese, vocabularioMinusculo: vocabularioMinusculo,
    detectarArea: detectarArea, analisarPeca: analisarPeca, textoParaIA: textoParaIA, porqueServe: porqueServe,
    radical: radical, normalizar: normalizar, AREAS: AREAS,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = VeroPeca;
  if (!raizGlobal || !raizGlobal.document) return;
  raizGlobal.VeroPeca = VeroPeca;

  // ================================================================ tela
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function token() { try { return sessionStorage.getItem('painel_token') || ''; } catch (e) { return ''; } }
  function ui() { return (raizGlobal.JurisprudenciaUI && raizGlobal.JurisprudenciaUI._interno) || {}; }
  function apiTese(area, tese) {
    var p = raizGlobal.PainelSessao;
    var chamar = function () {
      return fetch('/api/jurisprudencia?acao=peca', {
        method: 'POST', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token() },
        body: JSON.stringify({ area: area, termos: tese.termos }),
      });
    };
    // Mesma renovacao de sessao do painel (painel-app.js); a busca so le, entao repetir uma vez nao duplica nada.
    return (p && p.comSessaoRenovada ? p.comSessaoRenovada(chamar) : chamar()).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) { var e = new Error((d && d.erro) || ('Erro ' + r.status)); e.status = r.status; throw e; }
        return d;
      });
    });
  }

  var estado = { area: 'civel', teses: [], nomes: {}, resultados: [], buscando: false, aviso: '' };
  var alvo = null;

  function htmlInicio() {
    return '' +
      '<details class="panel juris-peca" id="juris-peca-caixa">' +
        '<summary class="juris-peca-resumo">Buscar jurisprudência pela peça (.docx)</summary>' +
        '<p class="juris-info">Escolha a peça: eu separo as teses e busco de 3 a 5 julgados do banco para cada uma. ' +
          'A peça é lida aqui no seu computador; para a pesquisa vão só as palavras de cada tese, sem nomes, CPF ou números.</p>' +
        '<div class="juris-peca-entrada">' +
          '<label class="juris-botao juris-peca-arquivo">Escolher a peça (.docx)<input type="file" id="juris-peca-arquivo" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" hidden></label>' +
          '<button type="button" class="juris-limpar" id="juris-peca-colar-abrir">Colar o texto</button>' +
        '</div>' +
        '<div id="juris-peca-colar" hidden>' +
          '<textarea id="juris-peca-texto" class="juris-campo juris-peca-texto" rows="8" placeholder="Cole aqui o texto da peça (com os títulos das teses)."></textarea>' +
          '<button type="button" class="juris-botao juris-peca-ler-texto" id="juris-peca-ler-texto">Separar as teses</button>' +
        '</div>' +
        '<p class="juris-info" id="juris-peca-aviso" aria-live="polite"></p>' +
        '<div id="juris-peca-teses"></div>' +
        '<div id="juris-peca-resultados" aria-live="polite"></div>' +
      '</details>';
  }

  function aviso(t) { var a = alvo.querySelector('#juris-peca-aviso'); if (a) a.textContent = t || ''; }

  function mostrarTeses() {
    var caixa = alvo.querySelector('#juris-peca-teses');
    if (!estado.teses.length) {
      caixa.innerHTML = '<p class="juris-info">Não achei títulos de teses na peça. Escreva as teses abaixo (uma por linha de busca).</p>' + htmlListaTeses();
      return;
    }
    caixa.innerHTML = htmlListaTeses();
  }
  function htmlListaTeses() {
    return '' +
      '<div class="juris-peca-area"><label>Área <select id="juris-peca-area">' +
        Object.keys(AREAS).map(function (k) { return '<option value="' + k + '"' + (k === estado.area ? ' selected' : '') + '>' + esc(AREAS[k].nome) + '</option>'; }).join('') +
      '</select></label></div>' +
      '<p class="juris-bloco-rotulo">Confira as teses e as palavras de busca</p>' +
      '<ol class="juris-peca-lista">' +
        estado.teses.map(function (t, i) {
          return '<li class="juris-peca-tese">' +
            '<label class="juris-check"><input type="checkbox" class="juris-peca-marca" data-i="' + i + '"' + (t.marcada ? ' checked' : '') + '> Buscar</label>' +
            '<input type="text" class="juris-campo juris-peca-titulo" data-i="' + i + '" maxlength="160" value="' + esc(t.titulo) + '" aria-label="Título da tese ' + (i + 1) + '">' +
            '<input type="text" class="juris-campo juris-peca-termos" data-i="' + i + '" maxlength="200" value="' + esc(t.termos) + '" aria-label="Palavras de busca da tese ' + (i + 1) + '" placeholder="Palavras de busca">' +
          '</li>';
        }).join('') +
      '</ol>' +
      '<div class="juris-peca-entrada">' +
        '<button type="button" class="juris-limpar" id="juris-peca-mais">+ Adicionar tese</button>' +
        '<button type="button" class="juris-botao" id="juris-peca-buscar">Buscar julgados das teses marcadas</button>' +
      '</div>';
  }

  function lerCamposTeses() {
    Array.prototype.forEach.call(alvo.querySelectorAll('.juris-peca-tese'), function (li) {
      var i = parseInt(li.querySelector('.juris-peca-marca').getAttribute('data-i'), 10);
      var t = estado.teses[i];
      if (!t) return;
      t.marcada = li.querySelector('.juris-peca-marca').checked;
      t.titulo = li.querySelector('.juris-peca-titulo').value.trim();
      // o que o advogado digitar também passa pela limpeza de dados pessoais
      t.termos = anonimizar(li.querySelector('.juris-peca-termos').value, estado.nomes).replace(/\[[^\]]+\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
    });
    var sel = alvo.querySelector('#juris-peca-area');
    if (sel && AREAS[sel.value]) estado.area = sel.value;
  }

  function cortar(t, max) {
    var s = String(t || '').trim();
    return s.length > max ? s.slice(0, max).replace(/\s+\S*$/, '') + '…' : s;
  }
  function cartaoItem(item, termos, ti, ji) {
    var j = item.julgado || {};
    var u = ui();
    var hl = u.destacar ? u.destacar : esc;
    var titulo = item.tipo === 'precedente'
      ? esc(j.tribunal) + ' · ' + esc(j.especie_nome) + ' nº ' + esc(j.numero)
      : esc(j.sigla || j.tribunal) + ' · ' + esc(((j.classe || '') + ' ' + (j.numero || '')).trim());
    var texto = item.tipo === 'precedente' ? (j.tese || j.questao || '') : (j.ementa || '');
    var rotulo = item.tipo === 'precedente' ? (j.verbete ? 'Texto' : (j.tese ? 'Tese' : 'Questão em discussão')) : 'Ementa';
    var curto = cortar(texto, 600);
    var meta = [];
    if (j.orgao_julgador) meta.push(esc(j.orgao_julgador));
    if (j.relator) meta.push('Rel. ' + esc(j.relator));
    var data = j.data_julgamento || j.data_publicacao;
    if (data && u.fmtData) meta.push(esc(u.fmtData(data)));
    if (item.tipo === 'precedente' && j.situacao) meta.push(esc(j.situacao));
    return '' +
      '<article class="juris-peca-item">' +
        '<h4 class="juris-item-titulo">' + titulo + '</h4>' +
        '<p class="juris-peca-porque"><strong>Por que serve:</strong> ' + esc(porqueServe(item, termos, estado.area)) + '</p>' +
        (texto ? '<div class="juris-bloco"><span class="juris-bloco-rotulo">' + rotulo + '</span><p>' + hl(curto) + '</p>' +
          (curto.length < String(texto).trim().length ? '<details><summary>Ver inteira</summary><p>' + hl(texto) + '</p></details>' : '') + '</div>' : '') +
        (meta.length ? '<p class="juris-meta">' + meta.join(' · ') + '</p>' : '') +
        '<div class="juris-acoes">' +
          (j.link ? '<a class="juris-link" href="' + esc(j.link) + '" target="_blank" rel="noopener noreferrer">' + esc(j.link_nome || 'Abrir na fonte') + '</a>' : '') +
          (texto ? '<button type="button" class="juris-copiar juris-peca-copiar" data-t="' + ti + '" data-j="' + ji + '">Copiar citação</button>' : '') +
        '</div>' +
      '</article>';
  }
  function citacao(item) {
    var u = ui();
    if (item.tipo === 'precedente') return u.textoParaCopiar ? u.textoParaCopiar(item.julgado) : '';
    return u.citacaoAcordao ? u.citacaoAcordao(item.julgado) : '';
  }

  function mostrarResultados() {
    var caixa = alvo.querySelector('#juris-peca-resultados');
    var u = ui();
    caixa.innerHTML = estado.resultados.map(function (r, ti) {
      var cab = '<p class="juris-bloco-rotulo">Tese: ' + esc(r.titulo || '(sem título)') + '</p>' +
        '<p class="juris-meta">Palavras usadas: ' + esc(r.termos) + '</p>';
      if (r.carregando) return '<section class="juris-peca-bloco">' + cab + '<p class="juris-info">Buscando…</p></section>';
      if (r.erro) return '<section class="juris-peca-bloco">' + cab + '<p class="juris-info">' + esc(r.erro) + '</p></section>';
      var itens = r.itens || [];
      if (u.definirDestaque) u.definirDestaque(r.termos);
      var corpo = itens.length
        ? itens.map(function (it, ji) { return cartaoItem(it, r.termos, ti, ji); }).join('')
        : '<p class="juris-peca-lacuna">Não achei julgado no banco para esta tese. Tente outras palavras ou a pesquisa oficial dos tribunais, logo abaixo da pesquisa.</p>';
      var semPrecedente = itens.length && !itens.some(function (it) { return it.tipo === 'precedente'; })
        ? '<p class="juris-info">Nenhum precedente qualificado (tema, súmula, IRDR) no banco para esta tese.</p>' : '';
      var copiarTodas = itens.length > 1 ? '<button type="button" class="juris-limpar juris-peca-copiar-tese" data-t="' + ti + '">Copiar as ' + itens.length + ' citações desta tese</button>' : '';
      return '<section class="juris-peca-bloco">' + cab + semPrecedente + corpo + copiarTodas + '</section>';
    }).join('');
    if (u.definirDestaque) u.definirDestaque('');
  }

  function buscarTodas() {
    if (estado.buscando) return;
    lerCamposTeses();
    var fila = estado.teses.filter(function (t) { return t.marcada && t.termos; });
    if (!fila.length) { aviso('Marque ao menos uma tese com palavras de busca.'); return; }
    aviso('');
    estado.buscando = true;
    estado.resultados = fila.map(function (t) { return { titulo: t.titulo, termos: t.termos, carregando: true }; });
    mostrarResultados();
    // uma tese por vez: cada pedido é curto e os resultados vão aparecendo
    var i = 0;
    function proxima() {
      if (i >= fila.length) { estado.buscando = false; return; }
      var r = estado.resultados[i];
      var t = fila[i];
      i++;
      apiTese(estado.area, t).then(function (d) {
        r.carregando = false;
        r.itens = d.itens || [];
        if (d.termos) r.termos = d.termos;
      }).catch(function (e) {
        r.carregando = false;
        r.erro = e.status === 401 ? 'Sua sessão expirou. Entre de novo no painel.' : (e.message || 'Não foi possível buscar agora.');
      }).then(function () { mostrarResultados(); proxima(); });
    }
    proxima();
  }

  function copiar(botao, texto) {
    var rotulo = botao.textContent;
    var ok = function () { botao.textContent = 'Copiado'; setTimeout(function () { botao.textContent = rotulo; }, 2000); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(texto).then(ok, function () { window.prompt('Copie o texto:', texto); });
    else window.prompt('Copie o texto:', texto);
  }

  function carregarParagrafos(paragrafos) {
    var a = analisarPeca(paragrafos);
    estado.area = a.area;
    estado.teses = a.teses;
    estado.nomes = a.nomes;
    estado.resultados = [];
    mostrarTeses();
    mostrarResultados();
    aviso(a.teses.length ? a.teses.length + (a.teses.length === 1 ? ' tese encontrada.' : ' teses encontradas.') + ' Confira os títulos e as palavras antes de buscar.' : '');
  }

  function ligar() {
    alvo.querySelector('#juris-peca-arquivo').addEventListener('change', function () {
      var arq = this.files && this.files[0];
      this.value = '';
      if (!arq) return;
      if (!/\.docx$/i.test(arq.name)) { aviso('Escolha um arquivo .docx (no Word: Salvar como > Documento do Word). Para PDF, cole o texto.'); return; }
      aviso('Lendo a peça…');
      arq.arrayBuffer().then(lerDocx).then(carregarParagrafos).catch(function (e) { aviso(e.message || 'Não foi possível ler a peça.'); });
    });
    alvo.querySelector('#juris-peca-colar-abrir').addEventListener('click', function () {
      var c = alvo.querySelector('#juris-peca-colar');
      c.hidden = !c.hidden;
      if (!c.hidden) alvo.querySelector('#juris-peca-texto').focus();
    });
    alvo.querySelector('#juris-peca-ler-texto').addEventListener('click', function () {
      var t = alvo.querySelector('#juris-peca-texto').value;
      if (!t.trim()) { aviso('Cole o texto da peça primeiro.'); return; }
      carregarParagrafos(paragrafosDoTexto(t));
    });
    alvo.querySelector('#juris-peca-teses').addEventListener('click', function (ev) {
      if (ev.target.closest('#juris-peca-mais')) {
        lerCamposTeses();
        estado.teses.push({ titulo: '', texto: '', marcada: true, termos: '' });
        mostrarTeses();
        var campos = alvo.querySelectorAll('.juris-peca-titulo');
        if (campos.length) campos[campos.length - 1].focus();
        return;
      }
      if (ev.target.closest('#juris-peca-buscar')) buscarTodas();
    });
    alvo.querySelector('#juris-peca-resultados').addEventListener('click', function (ev) {
      var b = ev.target.closest('.juris-peca-copiar');
      if (b) {
        var r = estado.resultados[parseInt(b.getAttribute('data-t'), 10)];
        var it = r && r.itens && r.itens[parseInt(b.getAttribute('data-j'), 10)];
        if (it) copiar(b, citacao(it));
        return;
      }
      var bt = ev.target.closest('.juris-peca-copiar-tese');
      if (bt) {
        var rt = estado.resultados[parseInt(bt.getAttribute('data-t'), 10)];
        if (rt && rt.itens) copiar(bt, rt.itens.map(citacao).filter(Boolean).join('\n\n'));
      }
    });
  }

  function montar(elemento) {
    if (!elemento) return;
    alvo = elemento;
    alvo.innerHTML = htmlInicio();
    ligar();
  }

  raizGlobal.JurisprudenciaPeca = { montar: montar, _interno: { estado: estado, carregarParagrafos: carregarParagrafos, mostrarResultados: mostrarResultados, cartaoItem: cartaoItem, lerCamposTeses: lerCamposTeses } };
})(typeof window !== 'undefined' ? window : null);
