// Saged.club — minimal client-side behavior
// 1)+2) Consent banner and Meta Pixel: see assets/tracking.js (loaded from here).
// 3) WhatsApp/Telegram click handlers → fire Contact event (issue #86)
// 4) Carousel + smooth-scroll polish

(function () {
  // Consent banner + Meta Pixel live in /assets/tracking.js (one file for every page).
  if (!window.__sagedTracking) {
    const t = document.createElement('script');
    t.src = '/assets/tracking.js?v=20261205';
    document.body.appendChild(t);
  }

  // Click handlers on warm-channel CTAs → fire Pixel Contact event
  // so DM-led leads are visible to attribution (issue #86).
  // WhatsApp/Telegram clicks → Contact: handled for every link in tracking.js.

  document.querySelectorAll('a[href*="cal.com/"]').forEach(link => {
    link.addEventListener('click', () => {
      if (window.fbq) window.fbq('track', 'InitiateCheckout', { content_name: 'cal-booking', value: 60, currency: 'EUR' });
    });
  });

  document.querySelectorAll('a[href*="lu.ma/"], a[href*="luma.com/"]').forEach(link => {
    link.addEventListener('click', () => {
      if (window.fbq) window.fbq('track', 'Contact', { content_name: 'luma-event-click' });
    });
  });

  // carousel — fade between slides, auto-advance every 6s, pause on hover/focus
  document.querySelectorAll('.carousel').forEach(c => {
    const slides = c.querySelectorAll('.carousel__slide');
    const dots = c.querySelectorAll('.carousel__dots button');
    if (slides.length < 2) return;
    let idx = 0;
    let timer = null;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

    function show(n) {
      slides[idx].classList.remove('is-active');
      if (dots[idx]) { dots[idx].classList.remove('is-active'); dots[idx].setAttribute('aria-selected', 'false'); }
      idx = (n + slides.length) % slides.length;
      slides[idx].classList.add('is-active');
      if (dots[idx]) { dots[idx].classList.add('is-active'); dots[idx].setAttribute('aria-selected', 'true'); }
    }
    function start() { if (!reduced) timer = setInterval(() => show(idx + 1), 6000); }
    function stop() { if (timer) { clearInterval(timer); timer = null; } }

    dots.forEach(d => d.addEventListener('click', () => {
      show(parseInt(d.dataset.slide, 10));
      stop(); start();
    }));
    slides.forEach(s => s.addEventListener('click', () => {
      show(idx + 1);
      stop(); start();
    }));
    c.addEventListener('mouseenter', stop);
    c.addEventListener('mouseleave', start);
    c.addEventListener('focusin', stop);
    c.addEventListener('focusout', start);

    // start only when in view (saves cycles before scroll)
    const io = new IntersectionObserver(entries => {
      entries.forEach(e => e.isIntersecting ? start() : stop());
    });
    io.observe(c);
  });

  // Instagram embed.js injects <iframe> without a title attribute, which
  // fails Lighthouse a11y `frame-title`. Patch any iframe it adds.
  function titleIgFrames() {
    document.querySelectorAll('iframe.instagram-media:not([title])').forEach(f => {
      f.setAttribute('title', 'Instagram post — @saged.club');
    });
  }
  new MutationObserver(titleIgFrames).observe(document.body, { childList: true, subtree: true });
  titleIgFrames();

  // UTM attribution: capture campaign params on landing, persist for the
  // session, append to outbound WhatsApp messages so Diana can match a WA
  // lead back to the ad that produced it.
  function getUtm() {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get('utm_source');
    if (fromUrl) {
      const utm = {
        source: params.get('utm_source') || '',
        medium: params.get('utm_medium') || '',
        campaign: params.get('utm_campaign') || '',
        content: params.get('utm_content') || ''
      };
      try { sessionStorage.setItem('saged_utm', JSON.stringify(utm)); } catch (_) {}
      return utm;
    }
    try { return JSON.parse(sessionStorage.getItem('saged_utm') || 'null'); } catch (_) { return null; }
  }
  function utmSourceLine(lang) {
    const utm = getUtm();
    if (!utm || !utm.source) return '';
    const parts = [utm.source, utm.campaign, utm.content].filter(Boolean).join(' / ');
    const labels = { ru: 'Источник', uk: 'Джерело', en: 'Source' };
    return `\n\n— ${labels[lang] || labels.ru}: ${parts}`;
  }
  // Rewrite static wa.me links to also carry the UTM tail
  (function annotateCalLinks() {
    const utm = getUtm();
    if (!utm || !utm.source) return;
    document.querySelectorAll('a[href*="cal.com/"]').forEach(link => {
      try {
        const url = new URL(link.href);
        if (utm.source) url.searchParams.set('utm_source', utm.source);
        if (utm.medium) url.searchParams.set('utm_medium', utm.medium);
        if (utm.campaign) url.searchParams.set('utm_campaign', utm.campaign);
        if (utm.content) url.searchParams.set('utm_content', utm.content);
        link.href = url.toString();
      } catch (_) {}
    });
  })();

  (function annotateWaLinks() {
    const lang = (document.documentElement.lang || 'ru').slice(0, 2);
    const tail = utmSourceLine(lang);
    if (!tail) return;
    document.querySelectorAll('a[href*="wa.me/"]').forEach(link => {
      try {
        const url = new URL(link.href);
        const text = url.searchParams.get('text') || '';
        url.searchParams.set('text', text + tail);
        link.href = url.toString();
      } catch (_) { /* malformed href — skip */ }
    });
  })();

  // Request forms → open WhatsApp with form data prefilled
  const templates = {
    'parent-kid': {
      ru: (p, c, w) => `Доброго дня! 🪷\n\nИнтересен формат «родитель + ребёнок» по керамике (€50 за пару).\n\nИмя родителя: ${p}\nИмя и возраст ребёнка: ${c}\nКогда удобнее: ${w || '—'}\n\nДобавьте нас в список — напишите, когда соберётся группа :)`,
      uk: (p, c, w) => `Доброго дня! 🪷\n\nЦікавить формат «батьки + дитина» з кераміки (€50 за пару).\n\nІм'я батьків: ${p}\nІм'я та вік дитини: ${c}\nКоли зручніше: ${w || '—'}\n\nДодайте нас у список — напишіть, коли збереться група :)`,
      en: (p, c, w) => `Hi! 🪷\n\nI'm interested in the parent + kid ceramics format (€50 per pair).\n\nParent's name: ${p}\nChild's name and age: ${c}\nPreferred time: ${w || '—'}\n\nAdd us to the list — let me know when a group forms :)`
    }
  };
  const sentLabels = {
    ru: 'Открываем WhatsApp — отправьте сообщение, и мы свяжемся 🙌',
    uk: 'Відкриваємо WhatsApp — надішліть повідомлення, і ми зв\'яжемося 🙌',
    en: 'Opening WhatsApp — send the message and we\'ll get back to you 🙌'
  };
  document.querySelectorAll('form.request-form').forEach(form => {
    form.addEventListener('submit', e => {
      e.preventDefault();
      const lang = form.dataset.lang || 'ru';
      const topic = form.dataset.topic;
      const builder = templates[topic]?.[lang];
      if (!builder) return;
      // FormData is the unambiguous way to read inputs — avoids quirks with
      // form.NAME shorthand (which can collide with reserved props in some envs)
      const data = new FormData(form);
      const p = String(data.get('parent') || '').trim();
      const c = String(data.get('child') || '').trim();
      const w = String(data.get('when') || '').trim();
      const msg = encodeURIComponent(builder(p, c, w) + utmSourceLine(lang));
      const url = `https://wa.me/34605543300?text=${msg}`;
      // Temp <a>.click() preserves the text= param through the wa.me redirect
      // and triggers iOS/Android universal-link to the WhatsApp app properly.
      // window.open(url, '_blank', 'noopener') was opening a stripped popup
      // that dropped the query string on some browsers.
      const link = document.createElement('a');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      link.remove();
      // inline confirmation
      let sent = form.parentElement.querySelector('.request-form__sent');
      if (!sent) {
        sent = document.createElement('p');
        sent.className = 'request-form__sent';
        form.parentElement.insertBefore(sent, form.nextSibling);
      }
      sent.textContent = sentLabels[lang] || sentLabels.ru;
      // fire Contact event if Pixel is loaded
      if (window.fbq) fbq('track', 'Contact', { content_name: 'parent-kid-form' });
    });
  });

  // a11y: when a hash link is clicked, move focus to the target after scroll
  document.querySelectorAll('a[href^="#"]').forEach(link => {
    link.addEventListener('click', e => {
      const id = link.getAttribute('href').slice(1);
      const target = document.getElementById(id);
      if (target) {
        setTimeout(() => target.setAttribute('tabindex', '-1'), 0);
        setTimeout(() => target.focus({ preventScroll: true }), 400);
      }
    });
  });
})();
