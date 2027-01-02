// Roda com: node tests/jurisprudencia-saude.test.js
// Aviso de base parada (02/01/2027): coleta que falhou, travou ou nao roda, julgado mais novo velho demais (sem contar
// o recesso de 20/12 a 06/01) e banco perto do limite. O texto cru do erro nunca vai para a tela.
const assert = require('assert'); const vm = require('vm'); const fs = require('fs'); const path = require('path');
const saude = require('../api/_saude-juris.js');
const { CONFIG, avaliar, preencher, diasSemRecesso, lerInstante } = saude;

const AGORA = new Date('2027-01-02T03:00:00Z');

// Texto cru do Neon ("+00" sem minutos) vira data
assert.strictEqual(lerInstante('2026-12-27 12:48:45.46+00').toISOString(), '2026-12-27T12:48:45.460Z');
assert.strictEqual(lerInstante('lixo'), null);

// Recesso: 18/12/2026 -> 02/01/2027 sao 15 dias corridos, 14 deles no recesso
assert.strictEqual(diasSemRecesso(new Date(Date.UTC(2026, 11, 18)), AGORA), 1);
assert.strictEqual(diasSemRecesso(new Date(Date.UTC(2026, 8, 17)), new Date('2026-12-01T12:00:00Z')), 75);
assert.strictEqual(diasSemRecesso(new Date(Date.UTC(2026, 8, 17)), AGORA), 107 - 14);

// Tudo certo: sem aviso (TJAP parado so pelo recesso)
let s = avaliar(CONFIG.acordaos_tjap, { ultima_inicio: '2027-01-02 01:35:50+00', ultima_fim: '2027-01-02 01:47:49+00', ultimo_ok: '2027-01-02 01:47:49+00', banco_mb: '463' }, '2026-12-18', AGORA);
assert.deepStrictEqual(s.avisos, []);
assert.strictEqual(s.julgado_mais_novo, '2026-12-18');

// TNU: ultima coleta recusada pelo site (HTTP 500); o texto cru (HTML, endereco) nao aparece
s = avaliar(CONFIG.acordaos_tnu, { ultima_inicio: '2026-12-27 07:30:01+00', ultima_fim: '2026-12-27 07:30:04+00',
  ultima_erro: 'AcessoRecusado: HTTP 500 em https://eproctnu-jur.cjf.jus.br/robots.txt (resposta: <!DOCTYPE HTML', ultimo_ok: '2026-12-20 07:30:38+00' }, '2026-12-17', AGORA);
assert.strictEqual(s.avisos.length, 1, JSON.stringify(s.avisos));
assert.ok(/27\/12\/2026, falhou porque o site do tribunal recusou o acesso \(erro 500\)/.test(s.avisos[0]), s.avisos[0]);
assert.ok(/última que deu certo foi em 20\/12\/2026/.test(s.avisos[0]));
assert.ok(!/https?:|DOCTYPE|robots/.test(s.avisos.join(' ')), 'erro cru fora da tela');

// TRT8: coleta em dia, mas o julgado mais novo e de 17/09/2026
s = avaliar(CONFIG.acordaos_trt8, { ultima_inicio: '2026-12-27 08:00:34+00', ultima_fim: '2026-12-27 08:00:47+00', ultimo_ok: '2026-12-27 08:00:47+00', banco_mb: '198' }, '2026-09-17', AGORA);
assert.strictEqual(s.avisos.length, 1);
assert.ok(/julgado mais novo da base é de 17\/09\/2026, há 93 dias/.test(s.avisos[0]), s.avisos[0]);

// STJ parado por espaco: um aviso so (sem repetir o de espaco)
s = avaliar(CONFIG.acordaos, { ultima_inicio: '2027-01-01 12:00:00+00', ultima_fim: '2027-01-01 12:05:00+00',
  ultima_erro: 'LimiteDeEspaco: banco com 801 MB, acima do limite de 800 MB; ...', ultimo_ok: '2026-12-27 12:48:45+00', banco_mb: '801' }, '2026-11-26', AGORA);
assert.strictEqual(s.avisos.length, 1, JSON.stringify(s.avisos));
assert.ok(/parou sozinha em 01\/01\/2027 .*801 MB de 800 MB/.test(s.avisos[0]), s.avisos[0]);

// Banco perto do limite, sem erro
s = avaliar(CONFIG.acordaos, { ultima_inicio: '2027-01-01 12:00:00+00', ultima_fim: '2027-01-01 12:05:00+00', ultimo_ok: '2027-01-01 12:05:00+00', banco_mb: '760' }, '2026-11-26', AGORA);
assert.deepStrictEqual(s.avisos, ['O banco está com 760 MB. A coleta para sozinha ao chegar em 800 MB.']);

// Coleta travada (comecou ha mais de 3 horas e nao terminou); em andamento ha pouco = sem aviso
s = avaliar(CONFIG.acordaos_trf1, { ultima_inicio: '2027-01-01 11:00:00+00', ultima_fim: null, ultimo_ok: '2026-12-31 11:12:00+00' }, '2026-12-24', AGORA);
assert.ok(/começou em 01\/01\/2027 às 08:00 e não terminou/.test(s.avisos[0]), s.avisos[0]);
s = avaliar(CONFIG.acordaos_trf1, { ultima_inicio: '2027-01-02 02:30:00+00', ultima_fim: null, ultimo_ok: '2027-01-01 11:12:00+00' }, '2026-12-24', AGORA);
assert.deepStrictEqual(s.avisos, []);

// Coleta que simplesmente nao roda mais (regra desligada)
s = avaliar(CONFIG.acordaos_trf1, { ultima_inicio: '2026-12-20 11:00:00+00', ultima_fim: '2026-12-20 11:10:00+00', ultimo_ok: '2026-12-20 11:10:00+00' }, '2026-12-19', AGORA);
assert.ok(/não roda há 12 dias: a última foi em 20\/12\/2026/.test(s.avisos[0]), s.avisos[0]);

// Precedentes: sem aviso de julgado velho; base sem nenhuma coleta registrada = sem aviso
assert.deepStrictEqual(avaliar(CONFIG.precedentes, { ultima_inicio: '2026-12-27 12:47:01+00', ultima_fim: '2026-12-27 12:47:02+00', ultimo_ok: '2026-12-27 12:47:02+00' }, null, AGORA).avisos, []);
assert.deepStrictEqual(avaliar(CONFIG.acordaos_tjap, {}, null, AGORA).avisos, []);

// preencher: uma consulta por banco e grupo de fontes; as tres bases de sentencas dividem a mesma
(async () => {
  const chamadas = [];
  const consultar = async (sql, params, url) => { chamadas.push({ params, url }); return [{ ultima_inicio: '2027-01-01 11:00:00+00', ultima_fim: '2027-01-01 11:05:00+00', ultimo_ok: '2027-01-01 11:05:00+00' }]; };
  const urls = { precedentes: 'A', acordaos: 'A', acordaos_tjap: 'A', acordaos_tnu: 'A', acordaos_trt8: 'T8', acordaos_trf1: 'F1', sentencas_tjap: 'S', sentencas_trt8: 'S', sentencas_trf1: 'S' };
  const dados = { total: 1, acordaos: { ate: '2026-11-26' }, acordaos_tjap: { ate: '2026-12-18' }, acordaos_tnu: null, acordaos_trt8: { ate: '2026-09-17' },
    acordaos_trf1: { ate: '2026-12-24' }, acordaos_trpaap: { ate: '2025-07-10' }, sentencas_tjap: { ate: '2026-12-18' }, sentencas_trt8: { ate: '2026-12-30' }, sentencas_trf1: { ate: '2027-01-01' } };
  await preencher(dados, consultar, (k) => urls[k], AGORA);
  assert.strictEqual(chamadas.filter((c) => c.url === 'S').length, 1, 'sentencas: uma consulta');
  assert.ok(chamadas.some((c) => c.params[0] === '{trf1_djen_acordaos_prev,trf1_djen_acordaos}'));
  assert.ok(dados.saude && Array.isArray(dados.saude.avisos), 'precedentes na raiz');
  assert.strictEqual(dados.acordaos_trt8.saude.avisos.length, 1);
  assert.strictEqual(dados.acordaos_tnu, null, 'base ausente continua ausente');
  assert.ok(!dados.acordaos_trpaap.saude, 'carga unica sem aviso');
  // erro de leitura numa base nao derruba as outras
  const dados2 = { total: 1, acordaos: { ate: '2026-11-26' } };
  await preencher(dados2, async (sql, p, url) => { if (url === 'X') throw new Error('sem tabela'); return [{}]; }, (k) => (k === 'acordaos' ? 'X' : 'A'), AGORA);
  assert.ok(!dados2.acordaos.saude && dados2.saude);

  // Tela: na base aberta, os avisos dela; na busca em todas, com o nome da base; tudo escapado
  const ctx = { window: { location: { search: '', href: 'https://x/painel-jurisprudencia.html' }, history: { replaceState() {} } }, document: {}, URL, URLSearchParams, setTimeout, console,
    sessionStorage: { getItem: () => '' }, localStorage: { getItem: () => null, setItem() {} } };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'jurisprudencia-ui.js'), 'utf8'), ctx);
  const ui = ctx.window.JurisprudenciaUI._interno;
  const caixa = { innerHTML: '', hidden: true };
  ui._raiz({ querySelector: (q) => (q === '#juris-saude' ? caixa : null) });
  ui.estado.opcoes = { total: 10, saude: { avisos: [] }, acordaos: { saude: { avisos: [] } },
    acordaos_trt8: { saude: { avisos: ['O julgado mais novo é de 17/09/2026 <b>'] } }, acordaos_tnu: { saude: { avisos: ['A última coleta falhou.'] } } };
  ui.aplicarParametros('q=x');
  ui.estado.base = 'todas';
  ui.mostrarSaude();
  assert.strictEqual(caixa.hidden, false);
  assert.ok(/algumas bases podem estar desatualizadas/.test(caixa.innerHTML), caixa.innerHTML);
  assert.ok(/<strong>Acórdãos do TRT8:<\/strong>/.test(caixa.innerHTML) && /Acórdãos da TNU/.test(caixa.innerHTML));
  assert.ok(/&lt;b&gt;/.test(caixa.innerHTML) && !/<b>/.test(caixa.innerHTML), 'escapado');
  ui.aplicarParametros('q=x&tribs=STJ,TJAP');
  ui.estado.base = 'todas';
  ui.mostrarSaude();
  assert.strictEqual(caixa.hidden, true, 'so as bases marcadas');
  ui.estado.base = 'trt8';
  ui.mostrarSaude();
  assert.ok(/esta base pode estar desatualizada/.test(caixa.innerHTML) && !/<strong>/.test(caixa.innerHTML) && !/TNU/.test(caixa.innerHTML));
  ui.estado.base = 'acordaos';
  ui.mostrarSaude();
  assert.strictEqual(caixa.hidden, true);
  console.log('saude ok');
})().catch((e) => { console.error(e); process.exit(1); });
