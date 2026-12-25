const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ler = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('aviso de apagar definitivamente nao promete preservar os dados', () => {
  const js = ler('painel-app.js');
  assert.ok(!js.includes('não são apagados por essa ação'));
  assert.ok(js.includes('pra sempre, sem volta: os dados no sistema'));
});

test('fim do cadastro nao diz que os dados ainda nao estao separados', () => {
  assert.ok(!ler('cadastro-advogado.html').includes('em construção pela equipe'));
});

test('notas internas e testes ficam fora da publicacao', () => {
  const linhas = ler('.vercelignore').split(/\r?\n/);
  assert.ok(linhas.includes('docs') && linhas.includes('tests'));
});
