// Roda com: node tests/jurisprudencia-salvas-fluxo.test.js
// Fluxo da tela com um DOM simulado: salvar, trocar de pesquisa, clicar na salva e conferir o pedido ao servidor.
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
let href = 'https://painel.exemplo/painel-jurisprudencia.html';
const ctx = { window: { location: { get search() { return new URL(href).search; }, get href() { return href; } }, history: { replaceState: (a, b, u) => { href = u; } }, confirm: () => true },
  document: {}, URL, URLSearchParams, Event: function (t) { this.type = t; }, setTimeout, console,
  sessionStorage: { getItem: () => 'tok' }, localStorage: { getItem: (k) => guardado[k] || null, setItem: (k, v) => { guardado[k] = v; } },
  fetch: async (u) => { const q = new URL(u, 'https://x').searchParams; pedidos.push(Object.fromEntries(q)); return { ok: true, status: 200, json: async () => (q.get('acao') === 'opcoes' ? { total: 1 } : q.get('acao') === 'contagem' ? { total: 0 } : { base: 'acordaos', total: 0, resultados: [], pagina: 1, por_pagina: 10 }) }; } };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(dir, 'jurisprudencia-ui.js'), 'utf8'), ctx);
const ui = ctx.window.JurisprudenciaUI;
(async () => {
  ui.montar(raiz);
  await new Promise((r) => setTimeout(r, 10));
  // pesquisa: TJAP, "dano moral", provido, periodo
  els['juris-q'].value = 'dano moral'; els['juris-resultado'].value = 'provido'; els['juris-de'].value = '2026-01-01';
  ui._interno.estado.base = 'tjap';
  els['juris-form'].requestSubmit();
  await new Promise((r) => setTimeout(r, 10));
  const salvas = els['juris-salvas'];
  assert.ok(/Salvar esta pesquisa/.test(salvas.innerHTML), salvas.innerHTML);
  const alvoFalso = (sel) => ({ closest: (s) => (s === sel ? { getAttribute: () => null } : null) });
  salvas._disparar('click', { target: alvoFalso('.juris-salvar-abrir') });
  assert.ok(/juris-salvar-nome/.test(salvas.innerHTML) && /dano moral \(acórdãos do TJAP\)/.test(salvas.innerHTML), salvas.innerHTML);
  els['juris-salvar-nome'] = { value: 'Dano moral TJAP provido' };
  salvas._disparar('submit', { preventDefault() {}, target: { closest: (s) => (s === '#juris-salvar-form' ? {} : null) } });
  assert.ok(/Pesquisa salva como/.test(salvas.innerHTML) && /Pesquisa já salva/.test(salvas.innerHTML), salvas.innerHTML);
  const id = JSON.parse(guardado.juris_pesquisas_salvas)[0].id;
  // outra pesquisa
  els['juris-q'].value = 'juros'; els['juris-resultado'].value = ''; els['juris-de'].value = '';
  ui._interno.estado.base = 'acordaos';
  els['juris-form'].requestSubmit();
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(/Salvar esta pesquisa/.test(salvas.innerHTML));
  // clique na salva
  pedidos.length = 0;
  salvas._disparar('click', { target: { closest: (s) => (s === '.juris-salva-abrir' ? { getAttribute: () => id } : null) } });
  await new Promise((r) => setTimeout(r, 10));
  const busca = pedidos.find((p) => p.base === 'acordaos');
  assert.ok(busca, JSON.stringify(pedidos));
  assert.deepStrictEqual([busca.tribunal, busca.q, busca.resultado, busca.de], ['TJAP', 'dano moral', 'provido', '2026-01-01']);
  assert.strictEqual(els['juris-q'].value, 'dano moral');
  assert.ok(/juris-salva-atual/.test(salvas.innerHTML) && href.indexOf('base=tjap') !== -1, href);
  // apagar
  salvas._disparar('click', { target: { closest: (s) => (s === '.juris-salva-apagar' ? { getAttribute: () => id } : null) } });
  assert.ok(/apagada/.test(salvas.innerHTML) && JSON.parse(guardado.juris_pesquisas_salvas).length === 0);
  console.log('fluxo ok');
})().catch((e) => { console.log(e); process.exit(1); });
