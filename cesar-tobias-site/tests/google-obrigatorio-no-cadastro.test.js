// Roda com: node tests/google-obrigatorio-no-cadastro.test.js
// "Pular Google" saiu do cadastro: sem Google nao ha onde guardar o login (ele fica no Drive do advogado).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const cadastro = fs.readFileSync(path.join(__dirname, '..', 'cadastro-advogado.html'), 'utf8');

let falhas = 0;
function t(nome, fn) { try { fn(); console.log('ok   ' + nome); } catch (e) { falhas++; console.log('FALHOU ' + nome + '\n  ' + e.message); } }

t('o passo do Google nao tem mais o botao de pular', () => {
  assert(!cadastro.includes('btn-p2-pular'));
  assert(!cadastro.includes('Pular por enquanto'));
  assert(cadastro.includes('A conexão com o Google é obrigatória'));
});

t('o botao de verificar continua e so avanca quando o Google esta conectado', () => {
  assert(cadastro.includes('btn-verificar-google'));
  assert(/r\.ok && r\.dados\.google_conectado[\s\S]{0,400}setTimeout\(avancar/.test(cadastro));
});

t('cadastro antigo salvo no navegador volta ao passo do Google se a Lambda disser google_nao_conectado', () => {
  assert(cadastro.includes("r.dados.erro === 'google_nao_conectado'"));
  assert(/google_nao_conectado[\s\S]{0,200}estado\.passo = 2; salvarEstado\(\); render\(\)/.test(cadastro));
});

if (falhas) { console.log(falhas + ' falha(s)'); process.exit(1); }
console.log('todos passaram');
