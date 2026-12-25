// Roda com: node tests/fuso-agenda.test.js
// Hora da agenda e das audiencias: a mesma audiencia aparece na mesma hora com o servidor na versao anterior ou na nova,
// com o registro antigo ou o convertido, e em qualquer fuso do aparelho.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { execFileSync } = require('child_process');

// o fuso do processo faz o papel do fuso do aparelho: o arquivo se roda de novo em cada um
if (!process.env.FUSO_DO_APARELHO) {
  for (const tz of ['UTC', 'America/Belem', 'America/Manaus', 'Europe/Lisbon', 'Asia/Tokyo']) {
    execFileSync(process.execPath, [__filename], { env: Object.assign({}, process.env, { TZ: tz, FUSO_DO_APARELHO: tz }), stdio: 'inherit' });
  }
  console.log('\ntudo ok');
  process.exit(0);
}

const fonte = fs.readFileSync(path.join(__dirname, '..', 'painel-app.js'), 'utf8').replace(/\r\n/g, '\n');
const bloco = fonte.slice(fonte.indexOf('// FUSO:inicio'), fonte.indexOf('// FUSO:fim'));
assert(bloco.length > 500, 'marcadores FUSO nao encontrados em painel-app.js');
const criar = () => new Function(bloco + '; return { _compromissoLocal, _agoraNoEscritorio, _definirFusoEscritorio, fmtDataHora, fuso: () => _fusoAtual };')();

let falhas = 0;
function t(nome, fn) { try { fn(); console.log('ok  [' + process.env.FUSO_DO_APARELHO + '] ' + nome); } catch (e) { falhas++; console.log('FALHA ' + nome + ': ' + e.message); } }
const quando = (c) => { const x = criar()._compromissoLocal(c); return [x.data_inicio.slice(0, 10), x.hora, x.hora_fim, x.dia_inteiro]; };

t('audiencia das 9h: servidor anterior, servidor novo e UTC puro dao 09:00', () => {
  const certo = ['2027-01-20', '09:00', '10:00', false];
  // servidor anterior: str() do Python, com espaco e rotulo +00:00 (era isto que deixava a tela sem hora)
  assert.deepStrictEqual(quando({ data_inicio: '2027-01-20 09:00:00+00:00', data_fim: '2027-01-20 10:00:00+00:00' }), certo);
  assert.deepStrictEqual(quando({ data_inicio: '2027-01-20T09:00:00-03:00', data_fim: '2027-01-20T10:00:00-03:00', fuso: 'America/Belem', dia_inteiro: false }), certo);
  assert.deepStrictEqual(quando({ data_inicio: '2027-01-20T12:00:00Z', data_fim: '2027-01-20T13:00:00Z', fuso: 'America/Belem', dia_inteiro: false }), certo);
});

t('compromisso das 22h30 nao muda de dia', () => {
  assert.deepStrictEqual(quando({ data_inicio: '2027-01-20 22:30:00+00:00', data_fim: null }), ['2027-01-20', '22:30', '', false]);
  assert.deepStrictEqual(quando({ data_inicio: '2027-01-21T01:30:00+00:00', data_fim: null, fuso: 'America/Belem', dia_inteiro: false }), ['2027-01-20', '22:30', '', false]);
});

t('dia inteiro fica sem hora (editar nao transforma em evento de meia-noite)', () => {
  assert.deepStrictEqual(quando({ data_inicio: '2027-01-20 00:00:00+00:00', data_fim: '2027-01-20 23:59:59+00:00' }), ['2027-01-20', '', '', true]);
  assert.deepStrictEqual(quando({ data_inicio: '2027-01-20T00:00:00-03:00', data_fim: '2027-01-20T23:59:59-03:00', fuso: 'America/Belem', dia_inteiro: true }), ['2027-01-20', '', '', true]);
});

t('o fuso do compromisso vale mais que o do escritorio', () => {
  const api = criar();
  api._definirFusoEscritorio('America/Manaus');
  assert.strictEqual(api._compromissoLocal({ data_inicio: '2027-01-20T09:00:00-03:00', fuso: 'America/Belem', dia_inteiro: false }).hora, '09:00');
});

t('"Gerado em" sai na hora do escritorio, com o servidor novo e com o anterior (UTC sem rotulo)', () => {
  const api = criar();
  ['2026-12-25T02:27:40+00:00', '2026-12-25 02:27:40+00:00', '2026-12-25T02:27:40.123456'].forEach(v => {
    const r = api.fmtDataHora(v);
    assert(r.includes('24 de dezembro de 2026') && r.includes('23:27'), v + ' -> ' + r);
  });
  assert.strictEqual(api.fmtDataHora(null), '');
});

t('"Hoje" e "Agora" usam o relogio do escritorio', () => {
  const d = criar()._agoraNoEscritorio(new Date('2026-12-25T02:05:00Z'));
  assert.deepStrictEqual([d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()], [2026, 12, 24, 23, 5]);
});

t('fuso ausente ou desconhecido cai em Belem', () => {
  const api = criar();
  [undefined, '', 'Marte/Base'].forEach(f => { api._definirFusoEscritorio(f); assert.strictEqual(api.fuso(), 'America/Belem'); });
  api._definirFusoEscritorio('America/Manaus');
  assert.strictEqual(api.fuso(), 'America/Manaus');
});

t('sino e agenda passam pela mesma leitura, e o formulario de edicao recebe a hora', () => {
  assert.strictEqual(fonte.split('.map(_compromissoLocal)').length - 1, 2);
  assert(fonte.includes("getElementById('ag-form-hora').value = compromissoExistente ? compromissoExistente.hora : ''"));
});

if (falhas) { console.log('\n' + falhas + ' falha(s)'); process.exit(1); }
