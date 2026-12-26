// Roda com: node tests/conteudo-painel.test.js
// Painel de Conteúdo (marketing): garante a ligação entre as pontas que, se uma sair do ar, a página
// quebra em silêncio -- nome da ação no proxy da Vercel, item no menu de TODAS as páginas, mapa de
// permissão no painel-app.js, o título da página e o checkbox de permissão do cadastro de usuário.
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const raiz = path.join(__dirname, '..');
const ler = (f) => fs.readFileSync(path.join(raiz, f), 'utf8').replace(/\r\n/g, '\n');
const proxy = ler('api/painel.js');
const app = ler('painel-app.js');

let falhas = 0;
function t(nome, fn) { try { fn(); console.log('ok  ' + nome); } catch (e) { falhas++; console.log('FALHA ' + nome + ': ' + e.message); } }

const ACOES = ['conteudo_listar', 'conteudo_criar', 'conteudo_atualizar', 'conteudo_excluir', 'conteudo_gerar_roteiro'];

t('o proxy repassa as 5 ações de conteúdo ao Lambda com o mesmo nome', () => {
  ACOES.forEach((a) => {
    assert(proxy.includes("'" + a + "'") || proxy.includes(a + ':'), 'proxy sem a ação ' + a);
  });
  assert(proxy.includes("'?action=conteudo_listar'"), 'listar nao repassa action=conteudo_listar');
});

t('o proxy só aceita POST para criar/atualizar/excluir e repassa status, limite e ordem na listagem', () => {
  const bloco = proxy.slice(proxy.indexOf("var acoesConteudoPost"), proxy.indexOf("acao === 'compromisso_listar'"));
  assert(bloco.includes("req.method !== 'POST'"), 'sem a trava de metodo');
  assert(/\['status', 'limite', 'ordem'\]/.test(proxy), 'filtros da listagem nao sao repassados');
});

t('toda ação que o painel-app.js chama existe no proxy', () => {
  // o nome pode estar direto na URL (acao=conteudo_listar) ou numa variável (acao = 'conteudo_criar')
  const usadas = new Set([...app.matchAll(/\bconteudo_[a-z_]+\b(?=[&'"])/g)].map((m) => m[0]));
  [...usadas].forEach((a) => assert(ACOES.includes(a), 'acao desconhecida no front: ' + a));
  ACOES.forEach((a) => assert(usadas.has(a), 'o front nunca chama ' + a));
});

// (o titulo da pagina fica no <title> do html, conferido no teste seguinte: o mapa de titulos da
// antiga barra do celular saiu quando o topo virou um so em todos os tamanhos)
t('a página está registrada: conteúdo, permissão "marketing" e wire', () => {
  assert(/conteudo: htmlConteudo/.test(app), 'mapa de conteudo');
  assert(/conteudo: 'marketing'/.test(app), 'mapa de permissao');
  assert(app.includes("PAGINA_ATUAL === 'conteudo') { wireConteudo(); }"), 'wire da pagina');
  assert(app.includes("perms.indexOf('marketing') === -1 ? ''"), 'a secao nao e travada pela permissao');
});

t('"Virar roteiro" abre a janela das falas e só muda a etapa ao salvar', () => {
  assert(app.includes("if (acao === 'para_gravar') abrirRoteiroConteudo(c, carregar);"), 'o botao nao abre a janela');
  const janela = app.slice(app.indexOf('function _garantirModalRoteiro'), app.indexOf('function abrirRoteiroConteudo'));
  const gerar = janela.slice(janela.indexOf('function gerar()'), janela.indexOf('function salvar('));
  assert(!gerar.includes('conteudo_atualizar') && !gerar.includes("'para_gravar'"), 'gerar nao pode gravar nada');
  assert(janela.includes("'<li>' + esc(x) + '</li>'") && janela.includes("el('ideia').textContent = c.titulo"), 'texto do servidor sem esc()');
  assert(janela.includes('precisa_texto') && janela.includes('_alertasOabLegenda'), 'falta colar o texto ou o alerta da OAB');
  const f = new Function(app.slice(app.indexOf('function _roteiroComFonte'), app.indexOf('function _garantirModalRoteiro')) + 'return _roteiroComFonte;')();
  assert.strictEqual(f(' Oi. ', 'Notícia: X\nhttps://a.b/c'), 'Oi.\n\n---\nNotícia: X\nhttps://a.b/c');
  assert.strictEqual(f('Oi.', ''), 'Oi.');
});

t('painel-conteudo.html existe e declara PAGINA_ATUAL = "conteudo"', () => {
  const html = ler('painel-conteudo.html');
  assert(html.includes('<script>var PAGINA_ATUAL = "conteudo";</script>'));
  assert(html.includes('<title>Vero Jurídico — Conteúdo</title>'));
});

t('TODAS as páginas do painel têm o item "Conteúdo" no menu, ligado à permissão "marketing"', () => {
  const paginas = fs.readdirSync(raiz).filter((f) => /^painel(-[a-z-]+)?\.html$/.test(f));
  assert(paginas.length >= 20, 'poucas paginas: ' + paginas.length);
  const sem = paginas.filter((f) => {
    const h = ler(f);
    return !h.includes('data-secao="marketing" href="painel-conteudo.html#sec-conteudo"') ||
      !h.includes('<div class="nav-label" data-secao-grupo="marketing">Marketing</div>');
  });
  assert.deepStrictEqual(sem, [], 'sem o item no menu: ' + sem.join(', '));
});

t('as páginas apontam todas para a mesma versão de cache do JS e do CSS', () => {
  const paginas = fs.readdirSync(raiz).filter((f) => /^painel(-[a-z-]+)?\.html$/.test(f));
  const versoes = new Set();
  paginas.forEach((f) => {
    const h = ler(f);
    [...h.matchAll(/painel-app\.js\?v=([\w-]+)/g), ...h.matchAll(/painel\.css\?v=([\w-]+)/g)].forEach((m) => versoes.add(m[1]));
  });
  assert.strictEqual(versoes.size, 1, 'versoes de cache diferentes entre paginas: ' + [...versoes].join(', '));
});

t('o cadastro de usuário oferece a permissão "marketing"', () => {
  assert(app.includes('data-permissao="marketing"'));
});

t('o texto vindo do servidor passa por esc() nos cartões (sem injeção de HTML)', () => {
  const ini = app.indexOf('function _htmlCartaoConteudo');
  const bloco = app.slice(ini, app.indexOf('function _htmlGrupoConteudo'));
  ['c.titulo', 'c.roteiro', 'c.observacao'].forEach((campo) => {
    const re = new RegExp('esc\\(' + campo.replace('.', '\\.') + '\\)');
    assert(re.test(bloco), campo + ' entra no HTML sem esc()');
  });
});

t('fluxo do conteúdo: Ideias → Para gravar → Em edição → Agenda de postagem → Concluídos, nessa ordem', () => {
  const abas = [...app.matchAll(/data-conteudo-aba=\"(\w+)\">([^<]+) <span/g)].map((m) => m[1] + ':' + m[2]);
  assert.deepStrictEqual(abas, ['ideias:Ideias', 'para_gravar:Para gravar', 'edicao:Em edição', 'agenda:Agenda de postagem', 'concluidos:Concluídos']);
  assert(!app.includes('data-conteudo-aba="meu_dia"'), 'a aba Meu dia nao faz parte do fluxo pedido');
  assert((app.match(/conteudo-fluxo-seta/g) || []).length >= 4, 'faltam as setas entre as etapas');
});

t('cada conteúdo cai na etapa certa: gravado sem vídeo editado = Em edição; com vídeo editado = Agenda (aprovar)', () => {
  const f = app.slice(app.indexOf('function _temVideoEditadoConteudo'), app.indexOf('function _chipEtapaConteudo'));
  assert(f.includes("c.status === 'ideia') return 'ideias'") && f.includes("'para_gravar') return 'para_gravar'"));
  assert(f.includes("_temVideoEditadoConteudo(c) ? 'agenda' : 'edicao'"), 'gravado nao decide entre Em edicao e Agenda');
  assert(f.includes("c.status === 'agendado') return 'agenda'") && f.includes("return 'concluidos'"));
  assert(app.includes("'Aprovar agendamento'") && app.includes("'Desfazer: não gravei'") && app.includes("'Gravar amanhã'"));
  assert(app.includes("edicao: 'gravado', agenda: 'agendado'"), '+ Novo conteudo nao abre na etapa em que a pessoa esta');
  assert(app.includes("gravado: ['neutral', 'Em edição']") && app.includes("postado: ['good', 'Concluído']"), 'nomes das etapas');
});

t('carrossel "Seus vídeos em cena": usa esc() no texto do servidor e respeita movimento reduzido', () => {
  const ini = app.indexOf('function _htmlCarrosselConteudo');
  const bloco = app.slice(ini, app.indexOf('function wireConteudo'));
  assert(/esc\(c\.titulo\)/.test(bloco), 'titulo sem esc()');
  assert(bloco.includes('Seus vídeos em cena'));
  const css = ler('painel.css');
  assert(css.includes('prefers-reduced-motion') && css.includes('.conteudo-cena-faixa.corre:hover'), 'sem pausa no hover/movimento reduzido');
});

t('arquivos por rede e sugestão: texto com esc(), link só https e aprovar vira agendado sem mexer em outros campos', () => {
  const ini = app.indexOf('function _linkSeguroConteudo');
  const bloco = app.slice(ini, app.indexOf('function _htmlGrupoConteudo'));
  ['a.video', 'a.capa', 'nome', 'c.sugestao_data'].forEach((x) => assert(bloco.includes('esc(') && bloco.includes(x), 'falta ' + x));
  assert(/\^https:/.test(bloco), 'link sem trava de https');
  assert(bloco.includes('esc(url)'), 'href sem esc()');
  assert(bloco.includes('noopener noreferrer'), 'link externo sem noopener');
  const aprovar = app.slice(app.indexOf("acao === 'aprovar_sugestao'"), app.indexOf("acao === 'aprovar_sugestao'") + 700);
  assert(aprovar.includes("status: 'agendado'") && aprovar.includes('data_postagem: c.sugestao_data'), 'aprovar nao agenda com a sugestao');
  assert(aprovar.includes("sugestao_data: ''") && aprovar.includes("sugestao_hora: ''"), 'aprovar nao limpa a sugestao');
});

t('pré-visualização: miniatura só JPEG base64, player só com id do Drive e iframe preso ao domínio do Drive', () => {
  const ini = app.indexOf('function _idDriveConteudo');
  const bloco = app.slice(ini, app.indexOf('// Sugestao de dia/hora'));
  assert(bloco.includes('drive\\.google\\.com'), 'o player aceita link que nao e do Drive');
  assert(bloco.includes('data:image\\/jpeg;base64'), 'a miniatura nao e restrita a JPEG base64');
  assert(bloco.includes("'https://drive.google.com/file/d/' + encodeURIComponent(idDrive) + '/preview'"), 'src do player nao e fixo no Drive');
  assert(/sandbox="[^"]*"/.test(bloco) && !/sandbox="[^"]*allow-top-navigation/.test(bloco), 'iframe sem sandbox ou com navegacao do topo');
  assert(bloco.includes("src = 'about:blank'"), 'fechar nao esvazia o iframe (o som continuaria tocando)');
  assert(bloco.includes('esc(mini)') && bloco.includes('esc(nomeRede)'), 'miniatura/rede sem esc()');
  assert(app.includes("acao === 'assistir'"), 'o botao Assistir nao tem acao');
});

t('edição do conteúdo: campo do link do Drive só com vídeo, exige https e só reenvia arquivos se o link mudou', () => {
  const salvar = app.slice(app.indexOf("var campoLink = document.getElementById('conteudo-form-link-video')"), app.indexOf("var acao = 'conteudo_criar'"));
  assert(salvar.includes('https:'), 'link sem trava de https');
  assert(salvar.includes('linkNovo !== _linkAtualConteudo(emEdicao)'), 'reenvia arquivos mesmo sem mudar o link');
  assert(salvar.includes('delete arquivosNovos[r].link_video'), 'nao da pra limpar o link');
  assert(app.includes("getElementById('conteudo-form-bloco-link').style.display = temVideo"), 'o campo aparece mesmo sem video');
});

t('escolhas de edição por vídeo: só opções que a rotina já faz, só confirma com clique, texto com esc()', () => {
  const ini = app.indexOf('function _resumoEdicaoConteudo');
  const bloco = app.slice(ini, app.indexOf('// Sugestao de dia/hora'));
  assert(bloco.includes('data-edicao-campo="cortar_pausas"') && bloco.includes('data-edicao-campo="legenda"'), 'faltam as opcoes');
  ['zoom', 'tirar_erros', 'musica', 'marca'].forEach((x) => assert(!bloco.includes('data-edicao-campo="' + x + '"'), 'o painel oferece "' + x + '" que a rotina ainda nao faz'));
  assert(bloco.includes('esc(edicao.video_encontrado)') && bloco.includes('esc(_resumoEdicaoConteudo(edicao))'), 'texto sem esc()');
  assert(bloco.includes("c.status !== 'gravado' || temEditado"), 'o bloco aparece fora de gravado/ja editado');
  const acao = app.slice(app.indexOf("acao === 'salvar_edicao'"), app.indexOf("acao === 'assistir'"));
  assert(acao.includes('edicaoNova.confirmado = true') && acao.includes('edicaoNova.confirmado = false'), 'confirmar/alterar');
  assert(!/status:/.test(acao), 'a escolha de edicao nao pode mexer no status');
});

t('"Seus vídeos em cena": capas dos vídeos a postar (etapa Agenda), só imagem JPEG segura, corre só se não couber', () => {
  const ini = app.indexOf('function _videosEmCenaConteudo');
  const bloco = app.slice(ini, app.indexOf('function wireConteudo'));
  assert(bloco.includes("_etapaConteudo(c) === 'agenda'"), 'a faixa nao mostra so os videos da Agenda');
  assert(bloco.includes('_miniaturaSeguraConteudo('), 'a capa nao passa pela validacao de JPEG base64');
  assert(bloco.includes('esc(capa)') && bloco.includes('esc(c.titulo)') && bloco.includes('esc(dica)'), 'texto/imagem do servidor sem esc()');
  assert(bloco.includes('faixa.scrollWidth <= janela.clientWidth'), 'a faixa corre mesmo quando cabe na tela');
  assert(bloco.includes("_idDriveConteudo(arquivos[rede].link_video)"), 'o clique nao depende de um link do Drive valido');
  assert(app.includes("closest('[data-cena-id]')") && app.includes('abrirPlayerConteudo(c.titulo, _idDriveConteudo(link))'), 'clique na capa nao abre o player');
});

t('legenda do post: texto com esc(), mensagem só no limite, salva só legenda/revisada/programar e link só do Metricool', () => {
  const ini = app.indexOf('var LIMITE_LEGENDA_CONTEUDO');
  const bloco = app.slice(ini, app.indexOf('// Sugestao de dia/hora'));
  assert(bloco.includes('esc(legenda)') && bloco.includes('esc(met.erro') && bloco.includes('esc(quando)') && bloco.includes('esc(redes)'), 'texto sem esc()');
  assert(bloco.includes('app\\.metricool\\.com') && bloco.includes('rel="noopener noreferrer"'), 'link do Metricool sem trava de dominio');
  assert(bloco.includes("_etapaConteudo(c) !== 'agenda'"), 'o bloco aparece fora da Agenda');
  assert(bloco.includes('maxlength="'), 'sem limite de caracteres na legenda');
  const salvar = app.slice(app.indexOf("acao === 'salvar_publicacao'"), app.indexOf("acao === 'enviar_metricool'"));
  assert(salvar.includes('{ legenda: legendaNova, revisada: revisadaNova, programar: programarNova }'), 'o salvar manda mais campos do que deveria');
  assert(!/metricool\s*:/.test(salvar), 'salvar nao pode mandar o estado do Metricool (e da rotina)');
  assert(!/status:|data_postagem|arquivos:/.test(salvar), 'salvar legenda nao pode mexer em status/data/arquivos');
  assert(app.includes("publicacao: { metricool: {} }"), 'Tentar de novo nao limpa so o estado do Metricool');
  assert(app.includes("facebook: 'Facebook'"), 'Facebook nao e uma rede do cartao');
});

t('pontos de atenção da OAB: detecta promessa, autopromoção, valores e captação, e deixa passar texto informativo', () => {
  const ini = app.indexOf('var TERMOS_OAB_CONTEUDO');
  const codigo = app.slice(ini, app.indexOf('function _htmlAlertasOab'));
  const alertas = new Function(codigo + '; return _alertasOabLegenda;')();
  const tem = (txt) => alertas(txt);
  assert(tem('Garantimos o seu resultado').includes('promessa ou garantia de resultado'));
  assert(tem('Você vai receber 100% do valor').includes('promessa ou garantia de resultado'));
  assert(tem('O melhor advogado da região').includes('autopromoção ou comparação'));
  assert(tem('Consulta grátis e desconto especial').includes('valores, promoção ou gratuidade'));
  assert(tem('Honorários a partir de R$ 500').includes('valores, promoção ou gratuidade'));
  assert(tem('Contrate agora, chame no WhatsApp').includes('captação direta de clientes'));
  assert.deepStrictEqual(tem('Você sabia que o prazo para contestar começa na citação? Salve este vídeo para consultar depois.'), []);
  assert.deepStrictEqual(tem(''), []);
  assert.deepStrictEqual(alertas('GARANTIMOS garantimos'), ['promessa ou garantia de resultado']);   // sem repetir
});

t('botão "Enviar ao Metricool agora": confirma legenda+programar, aprova só a sugestão e nunca mexe no estado do Metricool', () => {
  const html = app.slice(app.indexOf('function _htmlPublicacaoConteudo'), app.indexOf('// Sugestao de dia/hora'));
  assert(html.includes('data-conteudo-acao="enviar_metricool"') && html.includes('Enviar ao Metricool agora'), 'botao nao esta no cartao');
  assert(html.indexOf('enviar_metricool') > html.indexOf('(travada'), 'o botao deve sumir quando o post ja esta no Metricool (travada)');
  const env = app.slice(app.indexOf("acao === 'enviar_metricool'"), app.indexOf("acao === 'refazer_programacao'"));
  assert(env.includes('revisada: true, programar: true'), 'o clique nao confirma revisao+programar');
  assert(env.includes("if (!legendaEnv)"), 'permite enviar sem legenda');
  assert(env.includes('LIMITE_LEGENDA_CONTEUDO'), 'sem limite de legenda no envio');
  assert(!/metricool\s*:/.test(env), 'o botao nao pode escrever o estado do Metricool (e do vigia)');
  assert(!/arquivos\s*:|redes\s*:/.test(env), 'o botao nao pode mexer em arquivos/redes');
  assert(env.includes("c.status !== 'agendado'") && env.includes("corpoEnv.status = 'agendado'"), 'nao aprova o agendamento junto');
  assert(env.includes('Defina o dia e a hora'), 'sem aviso quando falta dia/hora');
});

t('"Editar vídeo agora": pede à fila, mostra barra real (etapa/%), nunca inventa % e o polling só mexe na barra', () => {
  const html = app.slice(app.indexOf('var LIMITE_FILA_MS'), app.indexOf('// ---- Publicacao nas redes'));
  assert(html.includes('data-conteudo-acao="editar_agora"') && html.includes('Editar vídeo agora'), 'sem botao Editar video agora');
  assert(html.includes('salvar_edicao_agora') && html.includes('Confirmar e editar agora'), 'sem confirmar+editar agora');
  assert(html.includes("andamento.estado === 'fila' || andamento.estado === 'rodando'"), 'durante a edicao o cartao nao troca os botoes pela barra');
  assert(html.includes('role="progressbar"') && html.includes('aria-valuenow'), 'barra sem acessibilidade');
  assert(html.includes('esc(etapa)') && html.includes('esc(andamento.erro'), 'texto do andamento/erro sem esc()');
  const acao = app.slice(app.indexOf("acao === 'editar_agora'"), app.indexOf("acao === 'salvar_edicao' || acao"));
  assert(acao.includes("estado: 'fila'") && acao.includes('confirmado = true'), 'o clique nao confirma e entra na fila');
  assert(!/arquivos\s*:|publicacao\s*:|status\s*:/.test(acao.replace("estado: 'fila'", '')), 'o botao mexe em mais do que a edicao');
  assert(app.includes("delete edicaoNova.andamento"), 'erro antigo nao sai quando a pessoa altera a escolha');
  // a barra: porcentagem so quando e numero; sem numero = animada (indeterminada), nunca "0%" falso
  const mini = new Function(app.slice(app.indexOf('var LIMITE_FILA_MS'), app.indexOf('function _htmlAndamentoConteudo')).replace('var LIMITE_FILA_MS', 'var LIMITE_FILA_MS') +
    '; return _textoAndamentoConteudo;')();
  const agora = Date.now();
  assert(mini({ estado: 'rodando', pct: 42, inicio: new Date(agora - 120000).toISOString(), em: new Date(agora - 5000).toISOString() }).startsWith('42% · há 2 min'));
  assert(!mini({ estado: 'rodando', pct: null, inicio: new Date(agora).toISOString(), em: new Date(agora).toISOString() }).includes('%'), 'inventou porcentagem');
  assert(mini({ estado: 'fila', pct: 0, em: new Date(agora - 4 * 60000).toISOString() }).includes('ainda não respondeu'), 'sem aviso de vigia desligado');
  assert(mini({ estado: 'rodando', pct: 50, inicio: new Date(agora - 60 * 60000).toISOString(), em: new Date(agora - 30 * 60000).toISOString() }).includes('travado'), 'sem aviso de edicao parada');
  const iniPoll = app.indexOf('function atualizarBarra');
  const poll = app.slice(iniPoll, app.indexOf('function carregar() {', iniPoll));
  assert(poll.includes('textContent') && !poll.includes('innerHTML'), 'o acompanhamento redesenha a lista e apaga o que a pessoa digita');
  assert(poll.includes('if (terminou) carregar()'), 'ao terminar nao recarrega o cartao');
});

t('"Pedir ajuste": só em vídeo editado ainda não aprovado, pede à fila sem mexer no resto, com voz e desfazer', () => {
  const ini = app.indexOf('function _htmlAjusteConteudo');
  const html = app.slice(ini, app.indexOf('// ---- Publicacao nas redes'));
  assert(html.includes("c.status !== 'gravado' || !_temVideoEditadoConteudo(c)"), 'o ajuste aparece fora do momento certo');
  assert(html.includes("data-conteudo-acao=\"pedir_ajuste\"") && html.includes('data-conteudo-acao="falar_ajuste"') && html.includes('data-conteudo-acao="desfazer_ajuste"'), 'faltam botoes');
  assert(html.includes('esc(edicao.pedido_ajuste') && html.includes('esc(a.resumo') && html.includes('esc(andamento.erro'), 'texto sem esc()');
  assert(html.includes('_htmlAndamentoConteudo(c, andamento)'), 'sem barra durante o ajuste');
  assert(html.includes('maxlength="'), 'pedido sem limite');
  const iniAcao = app.indexOf("if (acao === 'pedir_ajuste' || acao === 'desfazer_ajuste')");
  const acao = app.slice(iniAcao, app.indexOf("if (acao === 'para_gravar')", iniAcao));
  assert(acao.includes("estado: 'fila'") && acao.includes('edAjuste.pedido_ajuste') && acao.includes('edAjuste.desfazer_ajuste = true'), 'o clique nao entra na fila');
  assert(acao.includes('Escreva (ou fale)') && acao.includes('.trim()'), 'aceita pedido vazio');
  assert(!/arquivos\s*:|publicacao\s*:|status\s*:|ajustes\s*[:=]/.test(acao.replace("estado: 'fila'", '')), 'o clique mexe em mais do que o pedido (a lista de ajustes e do vigia)');
  // enquanto o video e refeito, nao da para aprovar nem enviar ao Metricool
  assert(app.includes('var refazendo = editado && _andamentoAtivoConteudo(c)') && app.includes('&& !refazendo) botoes += botao(\'aprovar_sugestao\''), 'aprova durante o ajuste');
  assert(app.includes("_etapaConteudo(c) !== 'agenda' || _andamentoAtivoConteudo(c)) return ''"), 'envia ao Metricool durante o ajuste');
  // voz: so o reconhecimento do navegador, em portugues, e o texto cai na caixa (nao envia sozinho)
  const voz = app.slice(app.indexOf('function falarAjuste'), app.indexOf("listaEl.addEventListener('click'", app.indexOf('function falarAjuste')));
  assert(voz.includes("r.lang = 'pt-BR'") && voz.includes('campo.value') && !voz.includes('apiPostJson'), 'a voz envia sozinha ou nao e pt-BR');
});

if (falhas) { console.log('\n' + falhas + ' falha(s)'); process.exit(1); }
console.log('\ntodos passaram');
