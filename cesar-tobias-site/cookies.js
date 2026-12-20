// Aviso de cookies das paginas publicas (LGPD). O Google Analytics so carrega depois que o visitante clica
// em "Aceitar". Sem escolha, ou com "Recusar", nenhum script do Google Analytics e baixado.
// A escolha fica no navegador (localStorage 'vero_cookies' = 'aceito' | 'recusado').
// Para mostrar o aviso de novo: window.veroCookies.reabrir().
(function () {
  var ID_GA = 'G-H7EPGJV7SS';
  var CHAVE = 'vero_cookies';

  // gtag sempre existe, para chamadas de evento das paginas nao quebrarem; sem aceite, so enchem a fila local.
  window.dataLayer = window.dataLayer || [];
  window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };

  function lerEscolha() {
    try { return window.localStorage.getItem(CHAVE); } catch (e) { return null; }
  }
  function gravarEscolha(valor) {
    try { window.localStorage.setItem(CHAVE, valor); } catch (e) { /* navegador sem armazenamento: vale so nesta visita */ }
  }

  var carregado = false;
  function carregarAnalytics() {
    if (carregado) return;
    carregado = true;
    var s = document.createElement('script');
    s.async = true;
    s.src = 'https://www.googletagmanager.com/gtag/js?id=' + ID_GA;
    document.head.appendChild(s);
    window.gtag('js', new Date());
    window.gtag('config', ID_GA);
  }

  function fecharAviso() {
    var aviso = document.getElementById('vero-cookies');
    if (aviso) aviso.parentNode.removeChild(aviso);
  }

  function mostrarAviso() {
    if (document.getElementById('vero-cookies')) return;
    var aviso = document.createElement('div');
    aviso.id = 'vero-cookies';
    aviso.setAttribute('role', 'dialog');
    aviso.setAttribute('aria-label', 'Aviso de cookies');
    aviso.style.cssText = 'position:fixed;left:16px;right:16px;bottom:16px;z-index:9999;max-width:640px;margin:0 auto;' +
      'background:#16213e;color:#fff;border-radius:12px;padding:16px 18px;font:14px/1.5 -apple-system,BlinkMacSystemFont,' +
      '"Segoe UI",Arial,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.25);display:flex;flex-wrap:wrap;gap:12px;align-items:center;';
    aviso.innerHTML =
      '<span style="flex:1 1 260px;">Usamos cookies do Google Analytics para medir visitas de forma agregada. ' +
      'Você escolhe. <a href="/privacidade.html" style="color:#9db8ff;">Política de privacidade</a></span>' +
      '<span style="display:flex;gap:8px;">' +
      '<button type="button" id="vero-cookies-recusar" style="background:transparent;color:#fff;border:1px solid #fff;' +
      'border-radius:8px;padding:8px 14px;cursor:pointer;font:inherit;">Recusar</button>' +
      '<button type="button" id="vero-cookies-aceitar" style="background:#fff;color:#16213e;border:0;' +
      'border-radius:8px;padding:8px 14px;cursor:pointer;font:inherit;font-weight:600;">Aceitar</button>' +
      '</span>';
    document.body.appendChild(aviso);
    document.getElementById('vero-cookies-aceitar').onclick = function () {
      gravarEscolha('aceito'); fecharAviso(); carregarAnalytics();
    };
    document.getElementById('vero-cookies-recusar').onclick = function () {
      gravarEscolha('recusado'); fecharAviso();
    };
  }

  function iniciar() {
    var escolha = lerEscolha();
    if (escolha === 'aceito') carregarAnalytics();
    else if (escolha !== 'recusado') mostrarAviso();
  }

  window.veroCookies = { reabrir: mostrarAviso, _iniciar: iniciar, _CHAVE: CHAVE };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();
