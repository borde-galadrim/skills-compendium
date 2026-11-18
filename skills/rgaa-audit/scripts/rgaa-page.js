// Passe runtime RGAA dans la page — rgaa-audit
//
// Pour un navigateur piloté qui porte la session de l'utilisateur (Claude in
// Chrome en priorité). Reprend les mesures de rgaa-runtime.mjs, avec les
// mêmes clés de sortie, sans quitter l'onglet : la page authentifiée reste
// mesurable. Aucune dépendance.
//
// Usage (capacité « Évaluer du JavaScript ») :
//   1. Évaluer ce fichier tel quel, en entier, précédé de `await ` (le
//      fichier renvoie une promesse ; sans `await`, l'outil affiche `{}`).
//      Il installe `window.__rgaa` et renvoie `measure()` : title, contrast,
//      uiContrast, consent, hoverRules, textSpacing, noCss, motion, zoom200,
//      reflow320, orientation. Durée : 15 à 25 s. Le résultat est aussi
//      gardé dans `window.__rgaa.last` : le relire par clé si la réponse est
//      tronquée ou masquée.
//      Après les mesures de contraste, `measure()` ferme le bandeau de
//      consentement en cliquant « Refuser » s'il le trouve (clé `consent`),
//      pour qu'il ne fausse pas zoom, reflow et captures.
//      `measure({ consent: false })` désactive ce clic.
//   2. Clavier : `__rgaa.startFocusLog()`, puis appuyer N fois sur Tab
//      (N = `tabbableCount` renvoyé + 5), puis N fois sur Shift+Tab, puis
//      `__rgaa.readFocusLog()` → clé `keyboard`.
//   3. Ensemble de pages : `await __rgaa.compare(['/rh', '/annonces'])`
//      → clé `consistency`.
//   4. Captures de preuve : `await __rgaa.frame(320, 256)` ou
//      `__rgaa.noCss({ keep: true })` laisse l'état affiché ; capturer, puis
//      `__rgaa.reset()`.
//   5. Optionnel : `await __rgaa.axe()` (charge axe-core 4.10.2 depuis un
//      CDN dans la page ; échoue si la CSP l'interdit).
//
// Les sorties ne contiennent ni date ni chaîne de requête : certains outils
// navigateur masquent une réponse qui ressemble à un cookie ou à une URL
// avec paramètres.
//
// Correspondance clé → critère : references/runtime-browser.md.
(async () => {
  const MAX = 40;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clip = (s, n = 60) => (s || '').replace(/\s+/g, ' ').trim().slice(0, n);

  // ---------- couleurs ----------
  const parse = (str) => { const m = (str || '').match(/[\d.]+/g); return m ? m.map(Number) : [0, 0, 0, 0]; };
  const lum = ([r, g, b]) => {
    const c = [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const blend = (fg, bg) => { const a = fg[3] ?? 1; return [0, 1, 2].map((i) => fg[i] * a + bg[i] * (1 - a)); };
  const ratio = (x, y) => { const a = lum(x) + 0.05, b = lum(y) + 0.05; return Math.max(a, b) / Math.min(a, b); };
  const bgOf = (el, win = window) => {
    const layers = []; let at = null;
    for (let e = el; e; e = e.parentElement) {
      const s = win.getComputedStyle(e);
      if (s.backgroundImage !== 'none' && !/^linear-gradient\(rgba?\(0, 0, 0, 0\)/.test(s.backgroundImage)) return { image: true };
      const c = parse(s.backgroundColor);
      if ((c[3] ?? 1) > 0) { layers.push(c); if ((c[3] ?? 1) >= 1) { at = e; break; } }
    }
    let bg = [255, 255, 255];
    for (let i = layers.length - 1; i >= 0; i--) bg = blend(layers[i], bg);
    return { rgb: bg, at };
  };
  // Texte posé sur une image en élément (<img> en position absolue, vidéo,
  // canvas) : le fond calculé est faux. Une image compte si elle recouvre le
  // centre du texte et se trouve sous le même fond opaque que lui.
  let mediaRects = null;
  const overMedia = (el, r, at) => {
    mediaRects ||= [...document.querySelectorAll('img, video, canvas, picture, svg image')]
      .map((m) => ({ m, r: m.getBoundingClientRect() }))
      .filter(({ m, r }) => r.width * r.height > 4000 && !m.closest('#__rgaa-frame') && getComputedStyle(m).visibility !== 'hidden');
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    return mediaRects.some(({ m, r: mr }) => !el.contains(m) && !m.contains(el) && (!at || at.contains(m)) && cx >= mr.left && cx <= mr.right && cy >= mr.top && cy <= mr.bottom);
  };

  // ---------- sélecteurs ----------
  const desc = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.classList?.length ? '.' + [...e.classList].slice(0, 2).join('.') : '');
  const path = (e) => {
    const p = [];
    for (; e && e.nodeType === 1; e = e.parentElement) {
      if (e === document.body) { p.unshift('body'); break; }
      if (e.id) { p.unshift('#' + CSS.escape(e.id)); break; }
      p.unshift(e.tagName.toLowerCase() + ':nth-child(' + ([...e.parentElement.children].indexOf(e) + 1) + ')');
    }
    return p.join(' > ');
  };
  const isRendered = (el, win = window) => {
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const s = win.getComputedStyle(e);
      if (s.display === 'none' || s.visibility === 'hidden') return false;
    }
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const TABBABLE = 'a[href], button:not([disabled]), input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"], summary, iframe, audio[controls], video[controls]';
  const tabbables = () => [...document.querySelectorAll(TABBABLE)].filter((e) => e.tabIndex >= 0 && !e.closest('[inert]') && isRendered(e) && !e.closest('#__rgaa-frame'));

  // ---------- 3.2 contraste du texte ----------
  const contrast = () => {
    const fails = []; const onImage = []; let checked = 0;
    mediaRects = null;
    document.querySelectorAll('body *').forEach((el) => {
      if (el.closest('#__rgaa-frame')) return;
      if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) return;
      const s = getComputedStyle(el);
      if (s.visibility === 'hidden' || s.display === 'none' || +s.opacity === 0) return;
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) return;
      checked++;
      const bg = bgOf(el);
      const text = clip(el.innerText, 40);
      if (bg.image) { onImage.push({ el: desc(el), text, via: 'background-image' }); return; }
      if (overMedia(el, r, bg.at)) { onImage.push({ el: desc(el), text, via: 'img/vidéo sous le texte' }); return; }
      const fg = blend(parse(s.color), bg.rgb);
      const rt = ratio(fg, bg.rgb);
      const size = parseFloat(s.fontSize), weight = parseInt(s.fontWeight, 10);
      const large = size >= 24 || (size >= 18.66 && weight >= 700);
      const need = large ? 3 : 4.5;
      if (rt < need) fails.push({ el: desc(el), text, ratio: +rt.toFixed(2), need, fontSize: size, weight, color: s.color, background: `rgb(${bg.rgb.map(Math.round).join(', ')})`, disabled: !!el.closest('[disabled], [aria-disabled="true"]') });
    });
    return { checked, failureCount: fails.length, failures: fails.slice(0, MAX), onBackgroundImage: { count: onImage.length, items: onImage.slice(0, 20) } };
  };

  // ---------- 3.3 contraste des composants ----------
  const uiContrast = () => {
    const parentBg = (el) => { const b = bgOf(el.parentElement || el); return b.image ? null : b.rgb; };
    const fields = [];
    document.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]), select, textarea').forEach((f) => {
      if (!isRendered(f)) return;
      const s = getComputedStyle(f); const bg = parentBg(f); if (!bg) return;
      const own = parse(s.backgroundColor);
      const border = parseFloat(s.borderBottomWidth) > 0 ? ratio(blend(parse(s.borderBottomColor), bg), bg) : 0;
      const fill = (own[3] ?? 1) > 0.9 ? ratio(own, bg) : 0;
      if (Math.max(border, fill) < 3) fields.push({ el: desc(f) + (f.name ? `[name=${f.name}]` : ''), borderRatio: +border.toFixed(2), fillRatio: +fill.toFixed(2) });
    });
    // Contrôles sans texte visible dont seule l'icône porte l'information
    const icons = [];
    document.querySelectorAll('a[href], button, [role="button"], [role="link"]').forEach((c) => {
      if (!isRendered(c) || clip(c.innerText)) return;
      const ico = c.querySelector('svg, img, i, [class*="icon" i]');
      if (!ico || ico.tagName === 'IMG') return;
      const s = getComputedStyle(ico);
      const col = ico.tagName.toLowerCase() === 'svg'
        ? (() => { const sh = ico.querySelector('path, circle, rect, line, polyline, polygon') || ico; const ss = getComputedStyle(sh); return ss.fill && ss.fill !== 'none' ? ss.fill : ss.stroke; })()
        : s.color;
      const bg = bgOf(c); if (bg.image || !/rgb/.test(col || '')) return;
      const rt = ratio(blend(parse(col), bg.rgb), bg.rgb);
      if (rt < 3) icons.push({ el: desc(c), name: clip(c.getAttribute('aria-label') || c.getAttribute('title')), ratio: +rt.toFixed(2), color: col });
    });
    return { count: fields.length, fieldsBelow3: fields.slice(0, 20), iconControlsBelow3: { count: icons.length, items: icons.slice(0, 20) } };
  };

  // ---------- bandeau de consentement ----------
  // Un bandeau ouvert recouvre la page : il fausse zoom, reflow, captures et
  // parcours clavier. Le bandeau fait partie de la page : ses défauts
  // (contraste, nom des boutons) sont relevés avant de le fermer.
  const CMP_BANNERS = '#CybotCookiebotDialog, #onetrust-banner-sdk, #onetrust-consent-sdk, #didomi-host, #didomi-notice, #axeptio_overlay, #tarteaucitronRoot, #cookiefirst-root, .cc-window, #cmpbox, [id*="cookie" i][role="dialog"], [class*="cookie" i][role="dialog"], [aria-label*="cookie" i], [id*="consent" i], [class*="consent-banner" i], [class*="cookie-banner" i]';
  const CMP_REJECT = '#CybotCookiebotDialogBodyButtonDecline, #CybotCookiebotDialogBodyLevelButtonLevelOptinDeclineAll, #onetrust-reject-all-handler, #didomi-notice-disagree-button, .didomi-continue-without-agreeing, #axeptio_btn_dismiss, #tarteaucitronAllDenied2, .tarteaucitronDeny, [data-cookiefirst-action="reject"], .cc-deny, #cmpbntnotxt';
  const REJECT_TEXT = /^(tout refuser|refuser( tout| et fermer)?|continuer sans accepter|je refuse|non merci|reject all|decline( all)?|deny)$/i;
  const consent = async ({ dismiss = true } = {}) => {
    const banners = [...document.querySelectorAll(CMP_BANNERS)].filter((b) => isRendered(b) && !b.closest('#__rgaa-frame'));
    if (!banners.length) return { found: false };
    const out = { found: true, banner: desc(banners[0]), dismissed: false };
    if (!dismiss) return out;
    let btn = [...document.querySelectorAll(CMP_REJECT)].find((b) => isRendered(b));
    if (!btn) btn = banners.flatMap((b) => [...b.querySelectorAll('button, a[href], [role="button"]')]).find((b) => isRendered(b) && REJECT_TEXT.test(clip(b.innerText || b.getAttribute('aria-label'))));
    if (!btn) { out.note = 'aucun bouton « Refuser » reconnu : fermer le bandeau à la main, puis relancer __rgaa.measure()'; return out; }
    out.clicked = clip(btn.innerText || btn.getAttribute('aria-label'), 40);
    btn.click(); await sleep(800);
    out.dismissed = !banners.some((b) => b.isConnected && isRendered(b));
    return out;
  };

  // ---------- 10.13, 10.14, 12.11 règles :hover ----------
  const hoverRules = () => {
    const hover = [], focus = new Set(); let blocked = 0;
    const walk = (rules) => { for (const r of rules) {
      if (r.cssRules && !r.selectorText) { walk(r.cssRules); continue; }
      if (!r.selectorText) continue;
      r.selectorText.split(',').forEach((sel) => {
        sel = sel.trim();
        if (sel.includes(':hover') && /(display|visibility|opacity|transform|max-height|clip|height)\s*:/.test(r.style.cssText) && /:hover\s*[\s>+~]/.test(sel)) hover.push({ sel: sel.slice(0, 120), base: sel.split(':hover')[0].trim() });
        if (/:focus(-within|-visible)?/.test(sel)) focus.add(sel.split(/:focus(-within|-visible)?/)[0].trim());
      });
    } };
    for (const s of document.styleSheets) { try { walk(s.cssRules); } catch { blocked++; } }
    return { revealOnHover: hover.length, withoutFocusEquivalent: hover.filter((h) => !focus.has(h.base)).slice(0, 20), crossOriginSheetsNotRead: blocked, ariaExpanded: document.querySelectorAll('[aria-expanded]').length, tooltips: document.querySelectorAll('[role="tooltip"], [data-tooltip], [data-tippy-content]').length };
  };

  // ---------- 10.4, 10.11, 10.12 débordements ----------
  const overflow = (win = window) => {
    const doc = win.document; const de = doc.documentElement; const vw = de.clientWidth;
    const offenders = [...doc.querySelectorAll('body *')].filter((e) => {
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height) return false;
      if (win.getComputedStyle(e).position === 'fixed' && r.right <= vw + 1) return false;
      for (let p = e.parentElement; p && p !== doc.body; p = p.parentElement) if (/(auto|scroll|hidden|clip)/.test(win.getComputedStyle(p).overflowX)) return false;
      return r.right > vw + 2 || r.left < -2;
    }).filter((e, i, arr) => !arr.some((o) => o !== e && o.contains(e))).slice(0, 15).map((e) => ({ el: desc(e), left: Math.round(e.getBoundingClientRect().left), right: Math.round(e.getBoundingClientRect().right) }));
    const clipped = [...doc.querySelectorAll('body *')].filter((e) => {
      const s = win.getComputedStyle(e);
      if (!/(hidden|clip)/.test(s.overflow + s.overflowY + s.overflowX)) return false;
      if (!e.innerText || !e.innerText.trim()) return false;
      const r = e.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) return false;
      return e.scrollHeight > e.clientHeight + 2 || e.scrollWidth > e.clientWidth + 2;
    }).map((e) => desc(e) + ' « ' + clip(e.innerText, 30) + ' »');
    return { viewportWidth: vw, scrollWidth: de.scrollWidth, horizontalScroll: de.scrollWidth > vw + 1, offenders, clippedCount: clipped.length, clipped: clipped.slice(0, 15) };
  };

  const textSpacing = async () => {
    const before = overflow();
    const st = document.createElement('style'); st.id = 'rgaa-spacing';
    st.textContent = '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }';
    document.head.appendChild(st); await sleep(300);
    const after = overflow();
    st.remove();
    return { clippedBefore: before.clippedCount, clippedAfter: after.clippedCount, newlyClipped: after.clipped.filter((c) => !before.clipped.includes(c)), horizontalScrollAfter: after.horizontalScroll };
  };

  // ---------- 10.2, 10.3 sans feuilles de style ----------
  let restoreCss = null;
  const noCss = ({ keep = false } = {}) => {
    if (restoreCss) restoreCss();
    const before = document.body.innerText.length;
    const sheets = [...document.styleSheets];
    sheets.forEach((s) => { try { s.disabled = true; } catch {} });
    const styled = [...document.querySelectorAll('[style]')].map((e) => [e, e.getAttribute('style')]);
    styled.forEach(([e]) => e.removeAttribute('style'));
    const after = document.body.innerText.length;
    restoreCss = () => { sheets.forEach((s) => { try { s.disabled = false; } catch {} }); styled.forEach(([e, v]) => e.setAttribute('style', v)); restoreCss = null; };
    const out = { textLengthWithCss: before, textLengthWithoutCss: after, sheetsDisabled: sheets.length, kept: keep };
    if (!keep) restoreCss();
    return out;
  };

  // ---------- 13.8 mouvement ----------
  const animations = () => {
    const running = (document.getAnimations ? document.getAnimations() : []).filter((a) => a.playState === 'running');
    const long = running.filter((a) => { const t = a.effect?.getComputedTiming?.(); return t && (t.iterations === Infinity || t.activeDuration > 5000); });
    return { running: running.length, longOrInfinite: long.length, targets: long.slice(0, 10).map((a) => (a.effect?.target ? desc(a.effect.target) : '?')) };
  };
  const carouselSig = () => [...document.querySelectorAll('[class*="swiper-wrapper" i], [class*="carousel" i] [class*="track" i], [class*="slick-track" i], [class*="splide__list" i], [aria-roledescription="carousel"], [aria-roledescription="carrousel"]')].slice(0, 10).map((e) => ({
    el: desc(e),
    sig: getComputedStyle(e).transform + '|' + e.scrollLeft + '|' + [...e.children].findIndex((c) => /swiper-slide-active|slick-active|is-active/.test(c.className)),
    hasPauseControl: !!e.closest('section, div')?.querySelector('button[aria-label*="pause" i], button[aria-label*="arr" i], button[title*="pause" i], [class*="pause" i]'),
  }));
  const motion = async (waitMs = 6000) => {
    const a = animations(); const c1 = carouselSig();
    await sleep(waitMs);
    const c2 = carouselSig();
    return {
      animations: a,
      autoMovingCarousels: c1.filter((c, i) => c2[i] && c2[i].sig !== c.sig).map((c) => ({ el: c.el, hasPauseControl: c.hasPauseControl })),
      videos: [...document.querySelectorAll('video, audio')].map((v) => ({ tag: v.tagName.toLowerCase(), paused: v.paused, muted: v.muted, autoplay: v.autoplay, loop: v.loop, controls: v.controls })),
      reducedMotion: 'non vérifié dans la page (émulation impossible) ; lire @media (prefers-reduced-motion) dans le source',
    };
  };

  // ---------- 10.4, 10.11, 13.9 : la page dans un cadre de taille exacte ----------
  // Le cadre charge la même URL dans la même origine : session et cookies
  // sont conservés. Ses media queries suivent la largeur du cadre, ce qui
  // reproduit exactement la recomposition (640 px = zoom 200 % depuis 1280).
  const frame = async (w, h, { keep = true, src = location.href } = {}) => {
    document.getElementById('__rgaa-frame')?.remove();
    const f = document.createElement('iframe');
    f.id = '__rgaa-frame';
    f.setAttribute('aria-hidden', 'true'); f.tabIndex = -1;
    f.style.cssText = `position:fixed;top:0;left:0;width:${w}px;height:${h}px;border:0;outline:3px solid #d00;z-index:2147483647;background:#fff`;
    const loaded = new Promise((r) => { f.onload = r; setTimeout(r, 15000); });
    f.src = src;
    document.body.appendChild(f);
    await loaded; await sleep(1500);
    let win;
    try { win = f.contentWindow; if (!win.document.body) throw new Error('vide'); } catch (e) {
      f.remove();
      return { error: 'cadre refusé ou inaccessible (X-Frame-Options, CSP frame-ancestors) : utiliser le redimensionnement de fenêtre' };
    }
    const r = { width: w, height: h, url: win.location.pathname, ...overflow(win), textLength: win.document.body.innerText.length };
    if (!keep) f.remove();
    return r;
  };
  const viewportTests = async () => {
    const zoom200 = await frame(640, 400, { keep: false });
    if (zoom200.error) return { zoom200, reflow320: zoom200, orientation: zoom200 };
    zoom200.method = 'cadre 640×400 dans la page (recomposition du zoom 200 % depuis 1280×800)';
    const reflow320 = await frame(320, 256, { keep: false });
    const portrait = await frame(390, 844, { keep: false });
    const landscape = await frame(844, 390, { keep: false });
    return {
      zoom200, reflow320,
      orientation: { portrait: { text: portrait.textLength, overflow: portrait.horizontalScroll }, landscape: { text: landscape.textLength, overflow: landscape.horizontalScroll }, textRatio: +(landscape.textLength / Math.max(1, portrait.textLength)).toFixed(2) },
    };
  };

  // ---------- 7.3, 10.7, 10.8, 12.8, 12.9 : journal du focus ----------
  const STYLE_KEYS = ['outlineStyle', 'outlineWidth', 'outlineColor', 'boxShadow', 'backgroundColor', 'color', 'borderColor', 'borderWidth', 'textDecorationLine', 'transform'];
  const styleOf = (el) => { const s = getComputedStyle(el); return STYLE_KEYS.map((k) => s[k]).join('|'); };
  let log = null;
  const onKey = (e) => { if (e.key === 'Tab' && log) log.dir = e.shiftKey ? 'back' : 'fwd'; };
  const onFocus = (e) => {
    if (!log) return;
    const el = e.target; if (!(el instanceof Element) || el.id === '__rgaa-start') return;
    const r = el.getBoundingClientRect();
    let invisible = false;
    for (let a = el; a && a.nodeType === 1; a = a.parentElement) { const s = getComputedStyle(a); if (s.visibility === 'hidden' || s.display === 'none' || s.opacity === '0') { invisible = true; break; } }
    log.stops.push({
      _el: el, dir: log.dir, path: path(el), tag: el.tagName.toLowerCase(), role: el.getAttribute('role'),
      name: clip(el.getAttribute('aria-label') || el.innerText || el.labels?.[0]?.innerText || el.value || el.getAttribute('title') || el.querySelector?.('img[alt]')?.alt || ''),
      expanded: el.getAttribute('aria-expanded'), disabled: el.getAttribute('aria-disabled'),
      ariaHiddenAncestor: !!el.closest('[aria-hidden="true"]'), inert: !!el.closest('[inert]'), invisible,
      offscreen: r.width * r.height === 0 || r.right + scrollX < 0 || r.bottom + scrollY < 0 || r.left + scrollX > document.documentElement.scrollWidth,
      y: Math.round(r.y + scrollY), focusedStyle: styleOf(el),
    });
  };
  const startFocusLog = () => {
    stopListeners();
    log = { dir: 'fwd', stops: [] };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocus, true);
    window.scrollTo(0, 0);
    // Point de départ : un élément non tabulable en tête de body
    let start = document.getElementById('__rgaa-start');
    if (!start) { start = document.createElement('span'); start.id = '__rgaa-start'; start.tabIndex = -1; document.body.prepend(start); }
    start.focus({ preventScroll: true });
    const n = tabbables().length;
    return { tabbableCount: n, pressTab: n + 5, then: `Shift+Tab ${n + 5} fois, puis __rgaa.readFocusLog()` };
  };
  const stopListeners = () => { document.removeEventListener('keydown', onKey, true); document.removeEventListener('focusin', onFocus, true); };
  const readFocusLog = () => {
    if (!log) return { error: 'appeler startFocusLog() avant les appuis Tab' };
    stopListeners();
    document.activeElement?.blur();
    document.getElementById('__rgaa-start')?.remove();
    const fwd = log.stops.filter((s) => s.dir === 'fwd');
    const back = log.stops.filter((s) => s.dir === 'back');
    const uniq = [...new Set(fwd.map((s) => s.path))];
    // Style hors focus de chaque arrêt, à comparer au style au focus
    const notVisible = uniq.map((p) => fwd.find((s) => s.path === p)).filter((s) => s._el.isConnected && styleOf(s._el) === s.focusedStyle);
    const fwdOrder = [];
    for (const s of fwd) { if (fwdOrder.includes(s.path)) break; fwdOrder.push(s.path); }
    // Shift+Tab : chaque pas a→b doit être le pas b→a de l'aller (le passage
    // par la barre du navigateur relie le premier et le dernier arrêt)
    const idx = new Map(fwdOrder.map((p, i) => [p, i]));
    const last = fwdOrder.length - 1;
    const reverseMismatches = [];
    for (let i = 1; i < back.length; i++) {
      const a = idx.get(back[i - 1].path), b = idx.get(back[i].path);
      if (a === undefined || b === undefined || a === b) continue;
      if (!(b === a - 1 || (a === 0 && b === last))) reverseMismatches.push({ from: back[i - 1].name, to: back[i].name });
    }
    const reverseMatchesForward = back.length > 1 ? reverseMismatches.length === 0 : null;
    const jumps = [];
    fwd.forEach((s, i) => { if (i && s.y < fwd[i - 1].y - 200 && !fwdOrder.slice(0, i).includes(s.path)) jumps.push({ index: i, from: fwd[i - 1].name, to: s.name, dy: s.y - fwd[i - 1].y }); });
    const reached = new Set(fwd.map((s) => s._el));
    const notReached = tabbables().filter((e) => !reached.has(e)).map((e) => ({ el: desc(e), name: clip(e.getAttribute('aria-label') || e.innerText) }));
    // Piège : le focus tourne sur un petit sous-ensemble sans parcourir la page
    const tail = fwd.slice(-20).map((s) => s.path);
    const possibleTrap = fwd.length >= 20 && new Set(tail).size <= 5 && uniq.length < tabbables().length * 0.8 ? [...new Set(tail)] : null;
    // Éléments cliquables non natifs (curseur pointeur) jamais atteints → 7.3
    const clickableNonNative = [...document.querySelectorAll('body *')].filter((e) => {
      if (e.matches('a, button, input, select, textarea, summary, label, option, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], [role="checkbox"], [role="radio"], [role="switch"], [role="slider"]')) return false;
      if (e.closest('a, button, label, [role="button"], [role="link"]')) return false;
      if (!e.hasAttribute('onclick') && (!isRendered(e) || getComputedStyle(e).cursor !== 'pointer')) return false;
      return !e.parentElement || getComputedStyle(e.parentElement).cursor !== 'pointer';
    }).filter((e) => !reached.has(e)).map((e) => ({ el: desc(e), text: clip(e.innerText, 40) }));
    const out = {
      stopCount: uniq.length,
      stops: fwd.slice(0, fwdOrder.length).map((s) => ({ tag: s.tag, role: s.role, name: s.name, expanded: s.expanded, y: s.y })).slice(0, 150),
      focusOnHidden: fwd.filter((s) => s.ariaHiddenAncestor || s.invisible || s.offscreen || s.inert).map((s) => ({ tag: s.tag, name: s.name, ariaHiddenAncestor: s.ariaHiddenAncestor, invisible: s.invisible, offscreen: s.offscreen })),
      focusNotVisible: notVisible.map((s) => ({ tag: s.tag, name: s.name })),
      reverseMatchesForward, reverseMismatches: reverseMismatches.slice(0, 10), backStops: back.length, upwardJumps: jumps.slice(0, 15), possibleTrap,
      notReached: { count: notReached.length, items: notReached.slice(0, 20) },
      clickableNonNativeNotReached: { count: clickableNonNative.length, items: clickableNonNative.slice(0, 20) },
    };
    log = null;
    return out;
  };

  // ---------- 8.6, 11.3, 12.2, 12.4, 12.5 : ensemble de pages ----------
  const navSig = (win = window) => {
    const doc = win.document;
    return {
      url: win.location.pathname, title: doc.title,
      navs: [...doc.querySelectorAll('nav, [role="navigation"], header, [role="banner"]')].map((n) => { const r = n.getBoundingClientRect(); return { tag: n.tagName.toLowerCase(), name: n.getAttribute('aria-label'), x: Math.round(r.x), y: Math.round(r.y + win.scrollY), w: Math.round(r.width), links: [...n.querySelectorAll('a[href]')].slice(0, 30).map((a) => clip(a.getAttribute('aria-label') || a.innerText, 30)) }; }),
      search: !!doc.querySelector('[role="search"], search, input[type="search"]'),
      sitemapLink: [...doc.querySelectorAll('a[href]')].some((a) => /plan du site|sitemap/i.test(a.innerText + a.href)),
      formLabels: [...doc.querySelectorAll('input:not([type=hidden]), select, textarea')].map((f) => ({ type: f.type, name: f.name, label: clip(f.labels?.[0]?.innerText || f.getAttribute('aria-label'), 40) })),
    };
  };
  const compare = async (urls) => {
    const sigs = [navSig()];
    for (const u of urls) {
      const r = await frame(innerWidth, innerHeight, { keep: true, src: new URL(u, location.href).href });
      const f = document.getElementById('__rgaa-frame');
      sigs.push(r.error ? { url: u, error: r.error } : navSig(f.contentWindow));
      f?.remove();
    }
    return sigs;
  };

  // ---------- axe-core (indices) ----------
  const axe = async () => {
    if (!window.axe) {
      await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/axe-core@4.10.2/axe.min.js'; s.onload = res; s.onerror = () => rej(new Error('axe-core non chargé (CSP ou réseau)')); document.head.appendChild(s); });
    }
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] }, resultTypes: ['violations', 'incomplete'] });
    return { version: window.axe.version, violations: r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length, targets: v.nodes.slice(0, 8).map((n) => n.target.join(' ')) })), incomplete: r.incomplete.map((v) => ({ id: v.id, nodes: v.nodes.length })) };
  };

  const reset = () => { if (restoreCss) restoreCss(); document.getElementById('__rgaa-frame')?.remove(); document.getElementById('__rgaa-start')?.remove(); document.getElementById('rgaa-spacing')?.remove(); stopListeners(); log = null; return true; };

  const measure = async ({ consent: closeConsent = true } = {}) => {
    const out = { url: location.origin + location.pathname, source: 'rgaa-page.js (onglet de l’utilisateur)', title: document.title, tabbableCount: tabbables().length, errors: [] };
    const step = async (name, fn) => { try { out[name] = await fn(); } catch (e) { out.errors.push({ step: name, message: clip(String(e.message || e), 200) }); } };
    await step('contrast', contrast);
    await step('uiContrast', uiContrast);
    await step('consent', () => consent({ dismiss: closeConsent }));
    await step('hoverRules', hoverRules);
    await step('textSpacing', textSpacing);
    await step('noCss', () => noCss());
    await step('motion', () => motion());
    try { Object.assign(out, await viewportTests()); } catch (e) { out.errors.push({ step: 'viewport', message: clip(String(e.message || e), 200) }); }
    reset();
    window.__rgaa.last = out;
    return out;
  };

  window.__rgaa = { measure, contrast, uiContrast, consent, hoverRules, overflow, textSpacing, noCss, motion, frame, startFocusLog, readFocusLog, compare, axe, reset };
  return measure();
})();
