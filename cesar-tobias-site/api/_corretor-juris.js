// Correcao de erro de digitacao na pesquisa de jurisprudencia. So entra quando a pesquisa nao achou nada: cada
// palavra que nao existe nas ementas do banco (vocabulario em api/_vocabulario-juris.js) e trocada pela palavra mais
// frequente que fica a uma ou duas letras de distancia (uma para palavras de ate 7 letras, duas para as maiores).
// Nada muda no banco: o vocabulario e um arquivo do site.
const buscaJuris = require('./_busca-juris.js');

let vocabulario = null; // palavra sem acento -> posicao (0 = a mais frequente)
let porTamanho = null;  // tamanho -> [palavras]
function carregar() {
  if (vocabulario) return;
  vocabulario = new Map();
  porTamanho = new Map();
  require('./_vocabulario-juris.js').split(' ').forEach((w, i) => {
    if (!w || vocabulario.has(w)) return;
    vocabulario.set(w, i);
    const l = porTamanho.get(w.length) || [];
    l.push(w);
    porTamanho.set(w.length, l);
  });
}

function semAcento(w) { return String(w || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }

// Palavra que o banco conhece (ela ou a outra forma, singular ou plural).
function conhecida(w) {
  carregar();
  return buscaJuris.formas(w).some((f) => vocabulario.has(semAcento(f)));
}

// Distancia de edicao com troca de letras vizinhas (Damerau), parando cedo quando passa do limite.
function distancia(a, b, limite) {
  if (Math.abs(a.length - b.length) > limite) return limite + 1;
  let anterior2 = null;
  let anterior = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const atual = [i];
    let menor = i;
    for (let j = 1; j <= b.length; j++) {
      const custo = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(anterior[j] + 1, atual[j - 1] + 1, anterior[j - 1] + custo);
      if (anterior2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, anterior2[j - 2] + 1);
      atual.push(v);
      if (v < menor) menor = v;
    }
    if (menor > limite) return limite + 1;
    anterior2 = anterior;
    anterior = atual;
  }
  return anterior[b.length];
}

// Melhor palavra do vocabulario para uma palavra desconhecida, ou null.
function sugestao(w) {
  carregar();
  const s = semAcento(w);
  if (s.length < 4 || !/^[a-z]+$/.test(s)) return null;
  const limite = s.length <= 7 ? 1 : 2;
  let melhor = null;
  for (let t = s.length - limite; t <= s.length + limite; t++) {
    (porTamanho.get(t) || []).forEach((c) => {
      if (c[0] !== s[0] && s.length < 6) return; // palavra curta: a primeira letra quase nunca e o erro
      const d = distancia(s, c, limite);
      if (d > limite) return;
      const pos = vocabulario.get(c);
      if (!melhor || d < melhor.d || (d === melhor.d && pos < melhor.pos)) melhor = { palavra: c, d, pos };
    });
  }
  return melhor ? melhor.palavra : null;
}

// Pesquisa corrigida, ou null quando nao ha o que corrigir. So palavras soltas: sintaxe (aspas, OR, -palavra),
// numeros e siglas ficam como estao.
function corrigir(termo) {
  const t = String(termo || '').trim();
  if (!t || /["“”]/.test(t) || /(^|\s)-\S/.test(t) || /(^|\s)or(\s|$)/i.test(t)) return null;
  let mudou = false;
  const saida = t.split(/(\s+)/).map((pedaco) => {
    if (/^\s+$/.test(pedaco) || !pedaco) return pedaco;
    const m = /^([^\p{L}\p{N}]*)([\p{L}]+)([^\p{L}\p{N}]*)$/u.exec(pedaco);
    if (!m) return pedaco;
    const w = m[2];
    if (/^[A-Z]{2,6}$/.test(w) || semAcento(w).length < 4 || conhecida(w)) return pedaco;
    const s = sugestao(w);
    if (!s || s === semAcento(w)) return pedaco;
    mudou = true;
    return m[1] + s + m[3];
  }).join('');
  return mudou ? saida : null;
}

module.exports = { corrigir, sugestao, conhecida, distancia };
