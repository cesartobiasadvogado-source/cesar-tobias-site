// Roda com: node tests/termos-e-aceite.test.js
// Termos de uso, DPA, privacidade atualizada e aceite obrigatorio no cadastro.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

process.env.DASHBOARD_SECRET = 'segredo-de-teste';
const painel = require('../api/painel.js');
const raiz = path.join(__dirname, '..');
const ler = (f) => fs.readFileSync(path.join(raiz, f), 'utf8');
const cadastro = ler('cadastro-advogado.html');

let falhas = 0;
const fila = [];
function t(nome, fn) { fila.push({ nome, fn }); }
function res() {
  const r = { codigo: null, corpo: null, status(c) { r.codigo = c; return r; }, json(c) { r.corpo = c; return r; } };
  return r;
}

t('as tres paginas existem e carregam a mesma versao do cadastro', () => {
  const versao = (cadastro.match(/var VERSAO_TERMOS = '([^']+)'/) || [])[1];
  assert(versao, 'VERSAO_TERMOS ausente no cadastro');
  for (const f of ['termos-de-uso.html', 'dpa.html', 'privacidade.html']) {
    assert(ler(f).includes('Versão ' + versao), f + ' nao traz a versao ' + versao);
  }
});

t('privacidade lista os suboperadores que recebem dados e os dados sensiveis', () => {
  const p = ler('privacidade.html');
  for (const nome of ['Anthropic', 'AssemblyAI', 'Neon', 'Asaas', 'Vercel', 'Amazon Web Services']) assert(p.includes(nome), nome);
  assert(p.includes('dados de saúde'));
  assert(p.includes('art. 33'));
  assert(p.includes('controlador') && p.includes('operador'));
});

t('o DPA lista os mesmos suboperadores e trata incidente, exclusao e transferencia', () => {
  const d = ler('dpa.html');
  for (const nome of ['Anthropic', 'AssemblyAI', 'Neon', 'Asaas', 'Vercel', 'Amazon Web Services', 'Google']) assert(d.includes(nome), nome);
  for (const trecho of ['Incidentes de segurança', 'Devolução e exclusão', 'Transferência internacional', 'Direitos dos titulares']) assert(d.includes(trecho), trecho);
});

t('os termos tratam IA, conferencia de prazos, sigilo, limite de responsabilidade e foro', () => {
  const x = ler('termos-de-uso.html');
  for (const trecho of ['Inteligência artificial e conferência obrigatória', 'exclusiva do advogado', 'Sigilo profissional', 'Limitação de responsabilidade', 'foro da comarca de Macapá']) {
    assert(x.includes(trecho), trecho);
  }
});

t('campo em aberto so existe enquanto a pagina estiver marcada como RASCUNHO', () => {
  for (const f of ['termos-de-uso.html', 'dpa.html', 'privacidade.html']) {
    const x = ler(f);
    assert(!x.includes('class="campo">') || x.includes('<!-- RASCUNHO'), f + ' perdeu a marca de rascunho com campo por preencher');
  }
});

t('cadastro: checkbox obrigatorio so na criacao, com links e envio da versao', () => {
  assert(cadastro.includes('id="in-aceite"'));
  assert(cadastro.includes('/termos-de-uso.html') && cadastro.includes('/privacidade.html') && cadastro.includes('/dpa.html'));
  assert(cadastro.includes('aceite_versao: VERSAO_TERMOS'));
  assert(/!editando && !\(campoAceite && campoAceite\.checked\)/.test(cadastro));
});

t('proxy repassa a versao aceita e o IP para a Lambda registrar', async () => {
  const chamadas = [];
  global.fetch = async (url, opc) => { chamadas.push({ url, opc: opc || {} }); return { status: 200, json: async () => ({ ok: true }) }; };
  const r = res();
  await painel({ method: 'POST', query: { acao: 'criar_tenant' }, headers: { 'x-forwarded-for': '203.0.113.7, 10.0.0.1' }, socket: {},
    body: { nome_advogado: 'Ana', oab_numero: '1', oab_uf: 'AP', codigo_convite: 'X', aceite_versao: '2026-12-20' } }, r);
  const corpo = JSON.parse(chamadas[0].opc.body);
  assert.strictEqual(corpo.aceite_versao, '2026-12-20');
  assert.strictEqual(corpo.ip, '203.0.113.7');
});

t('rodape do site linka privacidade e termos', () => {
  const l = ler('landing.html');
  assert(l.includes('href="privacidade.html"') && l.includes('href="termos-de-uso.html"'));
});

(async () => {
  for (const { nome, fn } of fila) {
    try { await fn(); console.log('ok   ' + nome); }
    catch (e) { falhas++; console.log('FALHOU ' + nome + '\n  ' + (e && e.stack || e)); }
  }
  if (falhas) { console.log(falhas + ' falha(s)'); process.exit(1); }
  console.log('todos passaram');
})();
