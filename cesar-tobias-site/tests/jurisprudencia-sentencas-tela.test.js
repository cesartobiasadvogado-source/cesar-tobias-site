// Roda com: node tests/jurisprudencia-sentencas-tela.test.js
// Base das sentencas do 1o grau na tela (DOM simulado): a linha das sentencas aparece so com as opcoes, pede TJAPS, chama a vara de Vara e o
// juiz de Juiz, e o cartao mostra o comeco da sentenca com o resto em "Ler a sentença inteira".
const assert = require('assert'); const vm = require('vm'); const fs = require('fs'); const path = require('path');
const dir = path.join(__dirname, '..');
function el(id) {
  const ouvintes = {};
  return { id, value: '', checked: false, hidden: false, innerHTML: '', textContent: '', disabled: false,
    addEventListener: (t, f) => { (ouvintes[t] = ouvintes[t] || []).push(f); }, _disparar: (t, ev) => (ouvintes[t] || []).forEach((f) => f(ev)),
    insertAdjacentHTML() {}, focus() {}, setAttribute(k, v) { this['attr_' + k] = String(v); }, select() {}, scrollIntoView() {}, requestSubmit() { this._disparar('submit', { preventDefault() {}, target: { closest: () => null } }); } };
}
const els = {};
const raiz = { set innerHTML(h) { (h.match(/id="([^"]+)"/g) || []).forEach((m) => { const id = m.slice(4, -1); els[id] = el(id); }); },
  querySelector: (s) => els[s.replace('#', '')] || null, querySelectorAll: () => [], scrollIntoView() {} };
const guardado = {};
const pedidos = [];
let href = 'https://painel.exemplo/painel-jurisprudencia.html?base=tjap';
const ctx = { window: { location: { get search() { return new URL(href).search; }, get href() { return href; } }, history: { replaceState: (a, b, u) => { href = u; } }, confirm: () => true },
  document: {}, URL, URLSearchParams, Event: function (t) { this.type = t; }, setTimeout, console,
  sessionStorage: { getItem: () => 'tok' }, localStorage: { getItem: (k) => guardado[k] || null, setItem: (k, v) => { guardado[k] = v; } },
  fetch: async (u) => { const q = new URL(u, 'https://x').searchParams; pedidos.push(Object.fromEntries(q)); return { ok: true, status: 200, json: async () => (q.get('acao') === 'opcoes' ? OPCOES : q.get('acao') === 'contagem' ? { total: 0 } : RESPOSTA) }; } };
const TEXTO = 'SENTENÇA ' + 'fundamentação '.repeat(120) + ' JULGO PROCEDENTE o pedido.';
const OPCOES = { total: 1, sentencas_tjap: { total: 3, de: '2026-01-02', ate: '2026-12-09', sentencas: true,
  orgaos: [{ codigo: '3ª Vara Cível de Macapá', nome: '3ª Vara Cível de Macapá', total: 3 }],
  resultados: [{ codigo: 'procedente', nome: 'Procedente', total: 2 }], relatores: [{ codigo: 'MARIA DA SILVA', nome: 'Maria da Silva', total: 3 }] } };
const RESPOSTA = { base: 'acordaos', tribunal: 'TJAPS', total: 1, pagina: 1, por_pagina: 10, resultados: [{
  id: 'TJAPS:1:a', tribunal: 'TJAPS', classe: 'Procedimento Comum Cível', numero: '0001234-56.2026.8.03.0001', orgao_julgador: '3ª Vara Cível de Macapá',
  relator: 'Maria da Silva', data_publicacao: '2026-12-09', ementa: TEXTO, link: 'https://pje.tjap.jus.br/x', link_nome: 'Abrir a sentença',
  fonte_data: 'DJEN', sentenca: true, resultado: 'procedente', resultado_nome: 'Procedente' }] };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(dir, 'jurisprudencia-ui.js'), 'utf8'), ctx);
const ui = ctx.window.JurisprudenciaUI;
(async () => {
  ui.montar(raiz);
  await new Promise((r) => setTimeout(r, 10));
  // Linha "Sentenças do 1º grau (AP)": aparece com as opcoes; so o botao das sentencas que existem.
  assert.strictEqual(els['juris-grupo-sent'].hidden, false, 'com as opcoes, a linha das sentencas aparece');
  assert.strictEqual(els['juris-sent-sent_tjap'].hidden, false, 'botao das sentencas do TJAP aparece');
  assert.strictEqual(els['juris-sent-sent_trt8'].hidden, true, 'sem as opcoes do trabalho, o botao fica escondido');
  ui._interno.estado.base = 'sent_tjap';
  els['juris-q'].value = 'consignado';
  els['juris-form'].requestSubmit();
  await new Promise((r) => setTimeout(r, 10));
  const busca = pedidos.find((p) => p.base === 'acordaos');
  assert.ok(busca && busca.tribunal === 'TJAPS', JSON.stringify(pedidos));
  const html = els['juris-resultados'].innerHTML;
  assert.ok(/1 sentença encontrada/.test(html), html.slice(0, 400));
  assert.ok(/TJAP · Procedimento Comum Cível/.test(html), 'mostra TJAP, nao TJAPS');
  assert.ok(/Ler a sentença inteira/.test(html) && /Juiz\(a\) Maria da Silva/.test(html) && />Procedente</.test(html));
  assert.ok(/Abrir a sentença/.test(html));
  console.log('sentencas ok');
})().catch((e) => { console.log(e); process.exit(1); });
