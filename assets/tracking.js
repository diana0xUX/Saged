// Saged.club — consent + Meta Pixel, one file for every page (2026-12-05).
// Rule (CLAUDE.md, EU law): the Pixel loads ONLY after the visitor presses "Allow".
// Pages with their own <div id="consent"> keep it (text is replaced with the honest wording);
// pages without one get a banner injected here, in the page's language.
// After consent: PageView, ViewContent on offer pages, Contact on every WhatsApp/Telegram/e-mail click.
(function () {
  if (window.__sagedTracking) return;
  window.__sagedTracking = true;

  var PIXEL_ID = '1533639615120579';
  var KEY = 'saged_consent_v1';
  var lang = (document.documentElement.lang || 'ru').slice(0, 2).toLowerCase();
  if (lang === 'ua') lang = 'uk';

  var TEXT = {
    ru: { msg: 'Можно включить cookies Meta (Facebook и Instagram)? Так мы узнаем, какая реклама работает, и сможем показывать вам наши объявления. Без вашего согласия ничего не включаем.', yes: 'Разрешить', no: 'Не сейчас', more: 'Подробнее', href: '/cookies.html' },
    uk: { msg: 'Дозволите увімкнути cookies Meta (Facebook та Instagram)? Так ми дізнаємося, яка реклама працює, і зможемо показувати вам наші оголошення. Без вашої згоди нічого не вмикаємо.', yes: 'Дозволити', no: 'Не зараз', more: 'Детальніше', href: '/ua/cookies.html' },
    en: { msg: 'May we turn on Meta cookies (Facebook and Instagram)? They tell us which ads work and let us show you our ads later. Nothing is switched on without your consent.', yes: 'Allow', no: 'Not now', more: 'Details', href: '/en/cookies.html' },
    es: { msg: '¿Podemos activar las cookies de Meta (Facebook e Instagram)? Nos dicen qué anuncios funcionan y nos permiten mostrarte nuestros anuncios. Sin tu consentimiento no activamos nada.', yes: 'Permitir', no: 'Ahora no', more: 'Más información', href: '/es/cookies.html' },
  }[lang] || null;
  TEXT = TEXT || {
    msg: 'Можно включить cookies Meta (Facebook и Instagram)? Так мы узнаем, какая реклама работает, и сможем показывать вам наши объявления. Без вашего согласия ничего не включаем.',
    yes: 'Разрешить', no: 'Не сейчас', more: 'Подробнее', href: '/cookies.html' };

  var VIEW_CONTENT = {
    '/studio': 'studio-adult', '/ua/studio': 'studio-adult', '/en/studio': 'studio-adult', '/uk/studio': 'studio-adult',
    '/kids': 'studio-kids', '/ua/kids': 'studio-kids', '/en/kids': 'studio-kids', '/uk/kids': 'studio-kids',
    '/coworking': 'coworking', '/ua/coworking': 'coworking', '/en/coworking': 'coworking', '/uk/coworking': 'coworking',
    '/events': 'events', '/ua/events': 'events', '/en/events': 'events', '/uk/events': 'events',
    '/en': 'home-en', '/es': 'home-es', '': 'home', '/index.html': 'home', '/uk': 'home-uk', '/ua': 'home-uk',
    '/gifts': 'gift-certificate', '/ua/gifts': 'gift-certificate-uk',
    '/gifts/handpan': 'gift-certificate-handpan', '/ua/gifts/handpan': 'gift-certificate-handpan-uk',
    '/handpan': 'handpan-school', '/en/handpan': 'handpan-school', '/ua/handpan': 'handpan-school',
    '/tile-painting': 'tile-painting-landing', '/razom': 'razom-landing',
    '/meditation': 'meditation', '/space': 'space', '/about.html': 'about',
  };

  function loadPixel() {
    if (window.fbq && window.fbq.__saged) return;
    if (!window.fbq) {
      !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?
      n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;
      n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;
      t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,
      document,'script','https://connect.facebook.net/en_US/fbevents.js');
    }
    window.fbq.__saged = true;
    window.fbq('init', PIXEL_ID);
    window.fbq('track', 'PageView');
    var path = location.pathname.replace(/\/$/, '');
    var vc = VIEW_CONTENT[path];
    if (vc) window.fbq('track', 'ViewContent', { content_name: vc });
  }

  function consent() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function setConsent(v) {
    try { localStorage.setItem(KEY, v); } catch (e) {}
    if (banner) banner.hidden = true;
    if (v === 'accepted') loadPixel();
  }

  // ---- banner ----
  var banner = document.getElementById('consent');
  if (!banner) {
    var css = document.createElement('style');
    css.textContent =
      '#consent.sg-consent{position:fixed;bottom:16px;left:50%;transform:translateX(-50%);width:calc(100% - 32px);max-width:440px;' +
      'background:#2A2520;color:#F9F4ED;padding:18px 20px;border-radius:12px;font:400 14px/1.5 Inter,system-ui,sans-serif;z-index:9999;box-shadow:0 10px 30px rgba(0,0,0,.18)}' +
      '#consent.sg-consent p{margin:0 0 14px}#consent.sg-consent a{color:inherit}' +
      '#consent.sg-consent .sg-b{display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap}' +
      '#consent.sg-consent button{font:inherit;cursor:pointer;border-radius:999px;padding:9px 16px;border:1px solid currentColor;background:transparent;color:inherit;min-height:40px}' +
      '#consent.sg-consent .sg-yes{background:#F9F4ED;color:#2A2520;border-color:#F9F4ED;font-weight:600}';
    document.head.appendChild(css);
    banner = document.createElement('div');
    banner.id = 'consent';
    banner.className = 'sg-consent';
    banner.hidden = true;
    banner.setAttribute('role', 'dialog');
    banner.innerHTML = '<p></p><div class="sg-b"><button type="button" id="consent-decline"></button><button type="button" class="sg-yes" id="consent-accept"></button></div>';
    document.body.appendChild(banner);
  }
  var p = banner.querySelector('p');
  if (p) {
    p.textContent = TEXT.msg + ' ';
    var a = document.createElement('a'); a.href = TEXT.href; a.textContent = TEXT.more; p.appendChild(a);
  }
  var yes = document.getElementById('consent-accept'), no = document.getElementById('consent-decline');
  if (yes) { yes.textContent = TEXT.yes; yes.addEventListener('click', function () { setConsent('accepted'); }); }
  if (no) { no.textContent = TEXT.no; no.addEventListener('click', function () { setConsent('declined'); }); }

  var c = consent();
  if (!c) banner.hidden = false;
  if (c === 'accepted') loadPixel();

  // ---- signals (only sent if the Pixel is on) ----
  document.addEventListener('click', function (e) {
    var link = e.target.closest && e.target.closest('a[href]');
    if (!link || !window.fbq) return;
    var h = link.getAttribute('href') || '';
    if (/wa\.me\/|api\.whatsapp\.com|t\.me\/|^mailto:/.test(h)) window.fbq('track', 'Contact', { content_name: location.pathname });
    else if (/book\.stripe\.com|buy\.stripe\.com/.test(h)) window.fbq('track', 'InitiateCheckout', { content_name: location.pathname, currency: 'EUR' });
  }, true);
})();
