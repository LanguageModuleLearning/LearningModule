/* Application de cours de langues (leçons interactives, audio, exercices, écriture, Anki).
   La logique est ici (src/). Tout ce qui dépend d'une langue vient de ressources_langues/ :
     ressources_langues/index.json            -> langues disponibles
     ressources_langues/<langue>/course.json  -> réglages de la langue (voix, police, alphabet...), leçons, fichiers hors ligne
     ressources_langues/<langue>/lecons/...   -> contenu des leçons, avec audio/, anki/, pdf/, style.css
   La progression reste sur l'appareil (localStorage), séparée par langue. */
(() => {
  'use strict';
  const RESOURCES = '../ressources_langues/';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const view = $('#view');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ------------------------------------------------------------------ stockage (préfixé par la langue)
  let prefix = 'lm:';
  const S = {
    get(k, d) { try { const v = localStorage.getItem(prefix + k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(prefix + k, JSON.stringify(v)); return true; } catch (_) { toast("Impossible d'enregistrer : la mémoire de l'appareil est pleine."); return false; } },
  };
  const G = {   // réglages communs à toutes les langues
    get(k, d) { try { const v = localStorage.getItem('lm:' + k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem('lm:' + k, JSON.stringify(v)); } catch (_) { /* rien */ } },
  };

  let toastTimer = null;
  function toast(msg, ms = 3800) {
    const t = $('#toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms);
  }

  // ------------------------------------------------------------------ données
  let DATA = null;          // course.json de la langue choisie
  let LANGS = [];           // langues disponibles
  const resolve = (p) => new URL(p, DATA.base).href;   // chemin relatif au dossier de la langue -> URL

  async function data() {
    if (DATA) return DATA;
    const ri = await fetch(RESOURCES + 'index.json');
    if (!ri.ok) throw new Error('ressources_langues/index.json introuvable');
    LANGS = (await ri.json()).languages || [];
    if (!LANGS.length) throw new Error('aucune langue dans ressources_langues');
    const lang = LANGS.find((x) => x.id === G.get('lang', '')) || LANGS[0];
    const base = new URL(RESOURCES + lang.path, location.href).href;
    const rc = await fetch(base + 'course.json');
    if (!rc.ok) throw new Error(lang.path + 'course.json introuvable');
    DATA = await rc.json();
    DATA.base = base;
    prefix = 'lm:' + DATA.id + ':';
    applyLanguage(DATA);
    return DATA;
  }

  function addStylesheet(id, href) {
    let link = document.getElementById(id);
    if (!link) { link = document.createElement('link'); link.rel = 'stylesheet'; link.id = id; document.head.appendChild(link); }
    if (link.href !== href) link.href = href;
  }

  // Applique ce qui dépend de la langue : style des leçons, police cursive, voix, titre, copie hors ligne.
  function applyLanguage(c) {
    if (c.style) addStylesheet('lang-style', resolve(c.style));
    if (c.script_font && c.script_font.css) {
      addStylesheet('lang-font', c.script_font.css);
      document.documentElement.style.setProperty('--font-script', `"${c.script_font.family}", "Snell Roundhand", "Apple Chancery", cursive`);
    }
    $('#brand').textContent = c.title;
    $('#logo').textContent = c.logo || c.name.slice(0, 1);
    TTS.configure(c.speech || {});
    cacheCourseOffline(c);
  }
  const hashFor = (l) => (l.id === 'J0' ? 'intro' : 'jour-' + l.day);
  const dayLabel = (l) => (l.id === 'J0' ? 'Mode d’emploi' : 'Jour ' + l.day);

  function progress(l) {
    const corr = S.get('corr:' + l.id, {});
    const chk = S.get('chk:' + l.id, []);
    const nEx = Object.values(corr).filter(Boolean).length;
    const nChk = chk.filter(Boolean).length;
    const total = (l.exercises || 0) + (l.checks || 0);
    return { nEx, nChk, total, ratio: total ? Math.min(1, (nEx + nChk) / total) : 0, done: !!S.get('done:' + l.id, false) };
  }

  // ------------------------------------------------------------------ voix (synthèse vocale de l'appareil)
  const TTS = {
    voice: null, ready: false, cfg: { lang: 'fr-FR', rate: 0.9 },
    configure(cfg) {
      this.cfg = Object.assign({ lang: 'fr-FR', rate: 0.9, preferred_voices: [] }, cfg);
      this.warned = false;
      if (!('speechSynthesis' in window)) return;
      const code = this.cfg.lang.slice(0, 2).toLowerCase();
      const prefer = new RegExp((this.cfg.preferred_voices || []).join('|') || '^$', 'i');
      const pick = () => {
        const vs = speechSynthesis.getVoices();
        const mine = vs.filter((v) => v.lang.toLowerCase().startsWith(code));
        this.voice = mine.find((v) => /premium|enhanced|améliorée/i.test(v.name)) || mine.find((v) => prefer.test(v.name)) || mine[0] || null;
        this.ready = vs.length > 0;
      };
      pick();
      speechSynthesis.onvoiceschanged = pick;
    },
    speak(text) {
      if (!('speechSynthesis' in window)) { toast('La lecture à voix haute n’est pas disponible sur ce navigateur.'); return; }
      const t = String(text).replace(/́/g, '').replace(/[\u{1F300}-\u{1FAFF}☀-➿]/gu, '').trim();
      if (!t) return;
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(t);
      u.lang = this.cfg.lang; u.rate = this.cfg.rate;
      if (this.voice) u.voice = this.voice;
      else if (this.ready && !this.warned) {
        this.warned = true;
        toast(this.cfg.missing_voice_help || 'Aucune voix installée pour cette langue sur l’appareil.', 6500);
      }
      speechSynthesis.speak(u);
    },
    stop() { if ('speechSynthesis' in window) speechSynthesis.cancel(); },
  };

  const ICON = {
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>',
    speaker: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05A4.5 4.5 0 0 0 16.5 12zM14 3.23v2.06a7 7 0 0 1 0 13.42v2.06A9 9 0 0 0 14 3.23z"/></svg>',
  };

  function sayButton(text, small) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'say' + (small ? ' sm' : '');
    b.setAttribute('aria-label', 'Écouter : ' + text.replace(/́/g, ''));
    b.innerHTML = ICON.speaker;
    b.addEventListener('click', (e) => { e.stopPropagation(); TTS.speak(text); });
    return b;
  }

  // ------------------------------------------------------------------ lecteur audio
  const players = new Set();
  const fmt = (t) => (isFinite(t) ? Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0') : '–');

  function createPlayer(src, label, hint) {
    const el = document.createElement('div');
    el.className = 'player';
    el.id = 'player-' + src.replace(/\W/g, '-');
    el.innerHTML = `<button class="play" type="button" aria-label="Lire">${ICON.play}</button>
      <div class="meta-a"><div class="lbl">🎧 ${esc(label)}${hint ? ` <small>· ${esc(hint)}</small>` : ''}</div>
      <input type="range" min="0" max="1000" value="0" aria-label="Position dans l’audio">
      <div class="time">0:00 / –</div></div>
      <div class="ctl"><button class="btn small" type="button" data-back aria-label="Reculer de 5 secondes">−5 s</button>
      <button class="btn small" type="button" data-rate aria-label="Vitesse de lecture">1×</button></div>`;
    const audio = new Audio();
    audio.preload = 'none';
    const btn = $('.play', el), range = $('input', el), time = $('.time', el), rateBtn = $('[data-rate]', el);
    const rates = [1, 0.85, 0.7];
    let ri = 0, loading = null, seeking = false;

    // Le fichier est chargé en entier puis lu depuis la mémoire : marche hors ligne et avec un serveur simple.
    const load = () => loading || (loading = (async () => {
      try {
        const r = await fetch(src);
        if (!r.ok) throw new Error(r.status);
        audio.src = URL.createObjectURL(await r.blob());
      } catch (_) { audio.src = src; }
    })());

    btn.addEventListener('click', async () => {
      if (!audio.paused) { audio.pause(); return; }
      for (const p of players) if (p !== audio) p.pause();
      TTS.stop();
      await load();
      audio.playbackRate = rates[ri];
      audio.play().catch(() => toast('Lecture impossible. Touche encore le bouton ▶.'));
    });
    audio.addEventListener('play', () => { btn.innerHTML = ICON.pause; btn.setAttribute('aria-label', 'Pause'); });
    audio.addEventListener('pause', () => { btn.innerHTML = ICON.play; btn.setAttribute('aria-label', 'Lire'); });
    const tick = () => {
      if (!seeking && audio.duration) range.value = Math.round(audio.currentTime / audio.duration * 1000);
      time.textContent = fmt(audio.currentTime) + ' / ' + fmt(audio.duration);
    };
    audio.addEventListener('timeupdate', tick);
    audio.addEventListener('loadedmetadata', tick);
    range.addEventListener('input', () => { seeking = true; });
    range.addEventListener('change', async () => {
      await load();
      const go = () => { if (audio.duration) audio.currentTime = range.value / 1000 * audio.duration; seeking = false; tick(); };
      if (audio.readyState >= 1) go(); else audio.addEventListener('loadedmetadata', go, { once: true });
    });
    $('[data-back]', el).addEventListener('click', () => { audio.currentTime = Math.max(0, audio.currentTime - 5); });
    rateBtn.addEventListener('click', () => {
      ri = (ri + 1) % rates.length;
      audio.playbackRate = rates[ri];
      rateBtn.textContent = String(rates[ri]).replace('.', ',') + '×';
    });
    players.add(audio);
    return el;
  }

  // ------------------------------------------------------------------ vérification des réponses
  function normAns(s) {
    let t = String(s || '').normalize('NFD')
      .replace(/[̀́]/g, '')                 // accents toniques
      .replace(/([a-zA-Z])[̀-ͯ]+/g, '$1')   // é -> e (réponses en français)
      .normalize('NFC').toLowerCase();
    for (const [a, b] of (DATA && DATA.equivalents) || []) t = t.split(a).join(b);   // ex. ё = е en russe
    return t.replace(/[.,!?;:«»"“”—–\-()…'’/]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  const LATIN_ONLY = /^[\p{Script=Latin}\p{N}\p{P}\p{Zs}]+$/u;
  function matches(value, expected) {
    const u = normAns(value);
    if (!u) return false;
    const options = [expected];
    // réponse en français avec plusieurs sens (« cosmos, espace ») : un seul suffit
    if (LATIN_ONLY.test(expected)) options.push(...expected.split(/,| ou /));
    return options.some((o) => normAns(o) === u);
  }

  // ------------------------------------------------------------------ hors ligne
  const secure = location.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const swReady = ('serviceWorker' in navigator && secure)
    ? navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).catch((e) => { console.warn('Service worker non installé', e); return null; })
    : Promise.resolve(null);
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (e) => {
      const m = e.data || {};
      if (m.type !== 'course-cached' || m.failed) return;
      if (G.get('offline:' + m.id, '') !== m.version) {
        G.set('offline:' + m.id, m.version);
        toast('Le cours est disponible hors ligne.');
      }
    });
  }
  function cacheCourseOffline(c) {
    swReady.then((reg) => {
      if (!reg || !reg.active) return;
      reg.active.postMessage({ type: 'cache-course', id: c.id, version: c.version, files: (c.offline || []).map(resolve) });
    });
  }

  // ------------------------------------------------------------------ accueil
  async function renderHome() {
    const d = await data();
    const days = d.lessons;
    const next = days.find((l) => l.id !== 'J0' && !progress(l).done) || days[days.length - 1];
    const doneCount = days.filter((l) => l.id !== 'J0' && progress(l).done).length;
    const total = days.filter((l) => l.id !== 'J0').length;
    const picker = LANGS.length > 1
      ? `<label class="lang-pick"><span>Langue</span><select id="lang-select">${LANGS.map((x) => `<option value="${esc(x.id)}"${x.id === d.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>`
      : '';
    view.innerHTML = `<div class="wrap">
      <section class="hero">
        ${picker}
        <h1>${esc(d.title)}</h1>
        ${d.native ? `<div class="ru">${esc(d.native)}</div>` : ''}
        <div class="w">${esc(d.week ? d.week.title : '')}${d.tagline ? ' · ' + esc(d.tagline) : ''}</div>
        <div class="row">
          <a class="btn red" href="#${hashFor(next)}">${doneCount ? 'Continuer' : 'Commencer'} : ${esc(dayLabel(next))}</a>
          ${d.lessons.some((l) => l.id === 'J0') ? '<a class="btn" href="#intro">Mode d’emploi</a>' : ''}
          <span class="stat">${doneCount} / ${total} jours terminés</span>
        </div>
      </section>
      <h2 class="section-title">Les leçons</h2>
      <div class="days">${days.filter((l) => l.id !== 'J0').map((l) => {
        const p = progress(l);
        return `<a class="day-card${p.done ? ' done' : ''}" href="#${hashFor(l)}">
          <div class="day-badge"><small>JOUR</small><span>${l.day}</span></div>
          <h3>${esc(l.title)}</h3>
          <div class="ru-t">${esc(l.ru)}</div>
          <div><div class="progress"><span class="bar"><i style="width:${Math.round(p.ratio * 100)}%"></i></span>
            ${p.done ? '<span class="chip ok">Terminé ✓</span>' : `${p.nEx}/${l.exercises} exercices corrigés`}</div></div>
        </a>`;
      }).join('')}</div>
      <h2 class="section-title">Outils</h2>
      <div class="tools">
        <a class="tool" href="#ecriture"><span class="ico">✍️</span><div><b>Cahier d’écriture</b><span>Écrire les mots du cours au stylet, en cursive</span></div></a>
        <a class="tool" href="#anki"><span class="ico">🗂️</span><div><b>Paquets Anki</b><span>Télécharger les cartes de révision et les importer</span></div></a>
      </div>
    </div>`;
    const sel = $('#lang-select', view);
    if (sel) sel.addEventListener('change', () => { G.set('lang', sel.value); DATA = null; route(); });
  }

  // ------------------------------------------------------------------ leçon
  let currentLesson = null;

  async function renderLesson(l) {
    if (!l) return renderHome();
    view.innerHTML = '<div class="wrap"><p class="loading">Chargement de la leçon…</p></div>';
    const r = await fetch(resolve(l.file));
    if (!r.ok) throw new Error(l.file);
    const html = await r.text();
    const d = await data();
    const i = d.lessons.indexOf(l);
    const prev = d.lessons[i - 1], next = d.lessons[i + 1];
    view.innerHTML = `<div class="wrap"><div class="lesson-tools"></div><article class="lesson">${html}</article>
      ${l.id === 'J0' ? '' : `<div class="done-box"><div><b>Leçon terminée ?</b><div class="note">Coche-la quand tu as fait les exercices et le bilan.</div></div>
        <button class="btn" type="button" data-done aria-pressed="false">Marquer comme terminée</button></div>`}
      <nav class="lesson-nav" aria-label="Leçons">
        ${prev ? `<a class="btn" href="#${hashFor(prev)}">← ${esc(dayLabel(prev))}</a>` : '<span></span>'}
        ${next ? `<a class="btn primary" href="#${hashFor(next)}">${esc(dayLabel(next))} →</a>` : '<a class="btn primary" href="#accueil">Retour aux leçons</a>'}
      </nav></div>`;
    const root = $('.lesson', view);
    // les liens des leçons (audio/, anki/, images...) sont relatifs au dossier de la langue
    $$('[href], [src]', root).forEach((el) => {
      for (const attr of ['href', 'src']) {
        const v = el.getAttribute(attr);
        if (v && !/^([a-z]+:|#|\/)/i.test(v)) el.setAttribute(attr, resolve(v));
      }
    });
    enhance(l, root);

    const tools = $('.lesson-tools', view);
    if (l.vocab.length) {
      const w = document.createElement('button');
      w.type = 'button'; w.className = 'btn small'; w.innerHTML = '<span class="i">✍️</span> Écrire les mots du jour';
      w.addEventListener('click', () => { S.set('write:day', l.id); location.hash = 'ecriture'; });
      tools.appendChild(w);
    }
    if (l.pdf) {
      const a = document.createElement('a');
      a.className = 'btn small'; a.href = resolve(l.pdf); a.target = '_blank'; a.rel = 'noopener';
      a.innerHTML = '<span class="i">📄</span> Version PDF';
      tools.appendChild(a);
    }

    const doneBtn = $('[data-done]', view);
    if (doneBtn) {
      const paint = () => {
        const on = !!S.get('done:' + l.id, false);
        doneBtn.setAttribute('aria-pressed', on);
        doneBtn.textContent = on ? 'Terminée ✓' : 'Marquer comme terminée';
      };
      doneBtn.addEventListener('click', () => { S.set('done:' + l.id, !S.get('done:' + l.id, false)); paint(); });
      paint();
    }
    currentLesson = l.id;
    const y = S.get('scroll:' + l.id, 0);
    requestAnimationFrame(() => window.scrollTo(0, y || 0));
  }

  function enhance(l, root) {
    // tableaux défilants sur petit écran
    $$('table', root).forEach((t) => {
      if (t.parentElement.classList.contains('table-wrap')) return;
      const w = document.createElement('div'); w.className = 'table-wrap';
      t.replaceWith(w); w.appendChild(t);
    });

    // --- audio : un lecteur sous chaque section 🎧, des raccourcis dans l'encadré « Programme »
    const placed = {};
    for (const a of l.audio) {
      const h2 = $$('h2', root).find((h) => { const tag = $('.tag', h); return tag && tag.textContent.includes('🎧') && tag.textContent.includes(a.kind); });
      const src = resolve(a.src);
      const p = createPlayer(src, a.label, a.kind === 'vocabulaire' ? 'chaque mot deux fois, avec une pause pour répéter' : 'écoute, puis lis en même temps (shadowing)');
      if (h2) h2.after(p); else ($('.meta .box:last-child', root) || root).appendChild(p);
      placed[src] = p;
    }
    $$('a[data-audio]', root).forEach((a) => {
      const p = placed[a.getAttribute('href')];
      if (!p) return;
      a.addEventListener('click', (e) => { e.preventDefault(); p.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
    });

    // --- vocabulaire : bouton 🔊 par mot
    $$('table.vocab tr.v td.ru', root).forEach((td) => {
      const word = td.textContent.trim();
      td.prepend(sayButton(word, true), ' ');
    });
    // conjugaisons et tableaux de règles : toucher pour entendre
    $$('table.grid td.ru', root).forEach((td) => {
      if (td.closest('.ex-block')) return;
      td.style.cursor = 'pointer';
      td.addEventListener('click', () => TTS.speak(td.textContent));
    });
    // alphabet et syllabes
    $$('.letter', root).forEach((c) => {
      c.setAttribute('role', 'button'); c.tabIndex = 0;
      const L = $('.L', c)?.childNodes[0]?.textContent.trim() || '';
      const ex = ($('.ex', c)?.textContent || '').split(':')[0].trim();
      const go = () => TTS.speak((L ? L.toLowerCase() + '. ' : '') + ex);
      c.addEventListener('click', go);
      c.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    });
    $$('.syl span', root).forEach((s) => s.addEventListener('click', () => TTS.speak(s.textContent)));

    // --- lecture : 🔊 par ligne + traduction à afficher
    const corrs = $$('.correction .corr', root);
    const trad = corrs.find((c) => /^traduction de la lecture/i.test(($('.h', c)?.textContent || '').trim()));
    $$('.reading', root).forEach((rd) => {
      $$('p.ru', rd).forEach((p) => {
        const c = p.cloneNode(true);
        $$('.who', c).forEach((w) => w.remove());
        const text = c.textContent.trim();
        if (!text) return;
        const line = document.createElement('span');
        line.className = 'line';
        while (p.firstChild) line.appendChild(p.firstChild);
        p.append(sayButton(text, true), line);
      });
      if (trad) {
        const row = document.createElement('div'); row.className = 'row';
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'btn small'; b.textContent = 'Afficher la traduction';
        const box = document.createElement('div'); box.className = 'translation'; box.hidden = true;
        box.appendChild(trad.cloneNode(true)).removeAttribute('id');
        b.addEventListener('click', () => { box.hidden = !box.hidden; b.textContent = box.hidden ? 'Afficher la traduction' : 'Masquer la traduction'; });
        row.appendChild(b);
        rd.after(row, box);
      }
    });

    // --- exercices
    const answers = S.get('ans:' + l.id, {});
    const corrDone = S.get('corr:' + l.id, {});
    $$('.ex-block', root).forEach((ex) => {
      const id = ex.dataset.ex;
      const saved = answers[id] || [];
      const inputs = [];
      const save = () => { answers[id] = inputs.map((i) => i.value); S.set('ans:' + l.id, answers); };
      const unmark = (inp) => { inp.classList.remove('ok', 'check'); if (inp._tag) { inp._tag.remove(); inp._tag = null; } };
      $$('.blank', ex).forEach((b, k) => {
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'ans ' + [...b.classList].filter((c) => c !== 'blank').join(' ');
        inp.autocomplete = 'off'; inp.spellcheck = false;
        inp.setAttribute('autocapitalize', 'off'); inp.setAttribute('autocorrect', 'off');
        inp.setAttribute('aria-label', 'Réponse ' + (k + 1));
        if (b.dataset.a) inp.dataset.a = b.dataset.a;
        inp.value = saved[k] || '';
        inp.addEventListener('input', () => { unmark(inp); save(); });
        b.replaceWith(inp);
        inputs.push(inp);
      });

      const corr = ex.dataset.corr ? root.querySelector('#' + ex.dataset.corr) : null;
      const bar = document.createElement('div'); bar.className = 'ex-bar';
      const penKey = 'pad:' + l.id + ':' + id;
      const pen = document.createElement('button');
      pen.type = 'button'; pen.className = 'btn small';
      const paintPen = () => { pen.innerHTML = '<span class="i">✍️</span> Écrire au stylet' + ((S.get(penKey, []) || []).length ? '<span class="ink-dot" title="Brouillon enregistré"></span>' : ''); };
      paintPen();
      pen.addEventListener('click', () => openPad(l, ex, penKey, paintPen));
      bar.appendChild(pen);

      let box = null;
      const score = document.createElement('span'); score.className = 'score';
      if (corr) {
        const check = document.createElement('button');
        check.type = 'button'; check.className = 'btn small primary'; check.textContent = 'Corriger';
        check.addEventListener('click', () => {
          if (box && !box.hidden) { box.hidden = true; inputs.forEach(unmark); score.textContent = ''; check.textContent = 'Corriger'; return; }
          let ok = 0, n = 0;
          inputs.forEach((inp) => {
            unmark(inp);
            if (!inp.dataset.a) return;
            n++;
            const tag = document.createElement('span');
            if (matches(inp.value, inp.dataset.a)) { ok++; inp.classList.add('ok'); tag.className = 'expect ok'; tag.textContent = '✓'; }
            else { inp.classList.add('check'); tag.className = 'expect check'; tag.textContent = inp.dataset.a; }
            inp.after(tag); inp._tag = tag;
          });
          if (!box) {
            box = document.createElement('div'); box.className = 'ex-corr';
            box.innerHTML = corr.innerHTML;
            ex.appendChild(box);
          }
          box.hidden = false;
          score.textContent = n ? `${ok} / ${n} identiques à la correction` : 'Compare avec la correction';
          check.textContent = 'Masquer la correction';
          corrDone[id] = true; S.set('corr:' + l.id, corrDone);
        });
        bar.appendChild(check);
      }
      if (inputs.length) {
        const reset = document.createElement('button');
        reset.type = 'button'; reset.className = 'btn small ghost'; reset.textContent = 'Effacer mes réponses';
        reset.addEventListener('click', () => { inputs.forEach((i) => { i.value = ''; unmark(i); }); save(); score.textContent = ''; });
        bar.appendChild(reset);
      }
      bar.appendChild(score);
      ex.appendChild(bar);
    });

    // --- correction complète repliée en fin de leçon
    const correction = $('.correction', root);
    if (correction) {
      const det = document.createElement('details');
      det.className = 'all-corr';
      det.innerHTML = '<summary>✅ Toute la correction du jour</summary>';
      correction.replaceWith(det);
      det.appendChild(correction);
    }

    // --- bilan : cases à cocher
    const chk = S.get('chk:' + l.id, []);
    let ci = 0;
    $$('.memo', root).forEach((m) => {
      const walker = document.createTreeWalker(m, NodeFilter.SHOW_TEXT);
      const nodes = [];
      while (walker.nextNode()) if (walker.currentNode.nodeValue.includes('☐')) nodes.push(walker.currentNode);
      nodes.forEach((node) => {
        const frag = document.createDocumentFragment();
        node.nodeValue.split('☐').forEach((part, k) => {
          if (k > 0) {
            const idx = ci++;
            const lab = document.createElement('label'); lab.className = 'chk';
            const cb = document.createElement('input');
            cb.type = 'checkbox'; cb.checked = !!chk[idx]; cb.setAttribute('aria-label', 'Je sais');
            cb.addEventListener('change', () => { chk[idx] = cb.checked; S.set('chk:' + l.id, chk); });
            lab.appendChild(cb); frag.appendChild(lab);
          }
          if (part) frag.appendChild(document.createTextNode(part));
        });
        node.replaceWith(frag);
      });
    });

    // --- Anki : vrais boutons de téléchargement
    $$('.anki', root).forEach((box) => {
      const links = $$('a[download]', box);
      if (links.length) {
        const row = document.createElement('div'); row.className = 'anki-actions';
        links.forEach((a) => {
          const b = document.createElement('a');
          b.className = 'btn small primary'; b.href = a.getAttribute('href'); b.setAttribute('download', '');
          b.innerHTML = '<span class="i">⬇️</span> ' + esc(a.getAttribute('href').split('/').pop());
          row.appendChild(b);
        });
        const how = document.createElement('a');
        how.className = 'btn small'; how.href = '#anki'; how.textContent = 'Comment l’importer ?';
        row.appendChild(how);
        (box.lastElementChild || box).appendChild(row);
      }
    });
  }

  // ------------------------------------------------------------------ fenêtre d'écriture d'un exercice
  function openPad(l, ex, key, onClose) {
    const ov = document.createElement('div');
    ov.className = 'pad-overlay';
    ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true');
    const num = ($('.num', ex)?.textContent || 'Exercice').trim();
    ov.innerHTML = `<div class="head"><h2>✍️ ${esc(dayLabel(l))} · ${esc(num)}</h2><button class="btn small primary close" type="button">Fermer</button></div>
      <div class="statement lesson"></div><div class="padarea"></div>`;
    const st = ex.cloneNode(true);
    $$('.ex-bar, .ex-corr, .expect', st).forEach((e) => e.remove());
    $$('input.ans', st).forEach((inp) => {
      const s = document.createElement('span');
      s.className = 'blank';
      if (inp.value) { s.textContent = inp.value; s.style.color = 'var(--navy)'; s.style.fontWeight = '600'; }
      inp.replaceWith(s);
    });
    $('.statement', ov).appendChild(st);
    document.body.appendChild(ov);
    document.body.style.overflow = 'hidden';
    const area = $('.padarea', ov);
    const pad = new Pad(area, { state: { xh: 34 }, onChange: (strokes) => S.set(key, strokes) });
    pad.load(S.get(key, []));
    $('.head', ov).appendChild(Pad.toolbar(pad, { status: false }));
    const close = () => { pad.destroy(); ov.remove(); document.body.style.overflow = ''; document.removeEventListener('keydown', onKey); onClose && onClose(); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    $('.close', ov).addEventListener('click', close);
  }

  // ------------------------------------------------------------------ cahier d'écriture
  let writePad = null;
  async function renderWrite() {
    const d = await data();
    // séries propres à la langue (ex. l'alphabet), puis le vocabulaire de chaque leçon
    const extra = (d.writing_sets || []).map((s) => ({ id: s.id, label: s.label, vocab: s.items, speak: s.speak !== false }));
    const sets = [...extra, ...d.lessons.filter((l) => l.vocab.length).map((l) => ({ id: l.id, label: 'Jour ' + l.day, vocab: l.vocab, speak: true }))];
    let set = sets.find((s) => s.id === S.get('write:day', '')) || sets[extra.length] || sets[0];
    let idx = 0;
    view.innerHTML = `<div class="wrap write-page">
      <h1 class="section-title" style="margin-top:4px">Cahier d’écriture</h1>
      <p class="note">Recopie le modèle en cursive sur les lignes du cahier. Pose la main sur l’écran sans crainte : seul le stylet écrit.</p>
      <div class="day-pick" role="group" aria-label="Mots à écrire">${sets.map((s) => `<button class="btn small" type="button" data-set="${s.id}">${esc(s.label)}</button>`).join('')}</div>
      <div class="word-card">
        <span class="emo"></span>
        <div class="grow"><span class="script"></span><span><span class="print"></span> <span class="ph note"></span></span><span class="fr"></span></div>
        <span class="say-slot"></span>
        <div class="row"><button class="btn small" type="button" data-prev>← Précédent</button><span class="note count"></span><button class="btn small primary" type="button" data-next>Mot suivant →</button></div>
      </div>
      <div class="pad" id="write-pad"></div>
    </div>`;
    const card = $('.word-card', view);
    writePad = new Pad($('#write-pad', view), {});
    card.after($('#write-pad', view));
    $('#write-pad', view).after(Pad.toolbar(writePad));

    const show = () => {
      const w = set.vocab[idx];
      $('.emo', card).textContent = w.emo || '';
      $('.script', card).textContent = w.ru.replace(/́/g, '');
      $('.print', card).textContent = w.ru;
      $('.ph', card).textContent = w.ph || '';
      $('.fr', card).textContent = w.fr;
      $('.count', card).textContent = `${idx + 1} / ${set.vocab.length}`;
      const slot = $('.say-slot', card); slot.innerHTML = '';
      if (set.speak) slot.appendChild(sayButton(w.ru));
      $$('[data-set]', view).forEach((b) => b.setAttribute('aria-pressed', b.dataset.set === set.id));
    };
    const go = (delta) => { idx = (idx + delta + set.vocab.length) % set.vocab.length; writePad.clear(); show(); };
    $('[data-next]', card).addEventListener('click', () => go(1));
    $('[data-prev]', card).addEventListener('click', () => go(-1));
    $$('[data-set]', view).forEach((b) => b.addEventListener('click', () => {
      set = sets.find((s) => s.id === b.dataset.set); idx = 0; S.set('write:day', set.id); writePad.clear(); show();
    }));
    show();
  }

  // ------------------------------------------------------------------ Anki
  async function renderAnki() {
    const d = await data();
    const days = d.lessons.filter((l) => l.anki.length);
    view.innerHTML = `<div class="wrap">
      <h1 class="section-title" style="margin-top:4px">Paquets Anki</h1>
      <p class="note">Anki te fait réviser chaque carte juste avant que tu l’oublies. 10 minutes par jour suffisent. Chaque mot donne deux cartes : ${esc(d.name.toLowerCase())} → français, puis image + français → ${esc(d.name.toLowerCase())}.</p>
      <div class="deck-list">
        ${d.decks && d.decks.week ? `<div class="deck big"><span class="emo" style="font-size:30px">🗂️</span><div class="grow"><b>${esc(d.week ? d.week.title : 'Tout le cours')}</b><div class="muted">Tous les jours dans un seul paquet, rangés par jour</div></div>
          <a class="btn primary" href="${esc(resolve(d.decks.week))}" download><span class="i">⬇️</span> ${esc(d.decks.week.split('/').pop())}</a></div>` : ''}
        ${days.map((l) => `<div class="deck"><div class="grow"><b>Jour ${l.day} · ${esc(l.title)}</b><div class="muted">${l.vocab.length} mots + cartes de grammaire</div></div>
          ${l.anki.map((a) => `<a class="btn" href="${esc(resolve(a))}" download><span class="i">⬇️</span> ${esc(a.split('/').pop())}</a>`).join('')}</div>`).join('')}
      </div>
      <div class="steps">
        <h3 style="color:var(--red)">Importer sur iPad ou iPhone</h3>
        <ol>
          <li><b>Avec AnkiMobile</b> (appli payante de l’App Store) : touche « Télécharger », puis ouvre le fichier <code>.apkg</code> depuis l’appli Fichiers ou depuis la liste des téléchargements de Safari. Il s’ouvre dans AnkiMobile.</li>
          <li><b>Gratuitement</b> : installe Anki sur ton ordinateur (<a href="https://apps.ankiweb.net" target="_blank" rel="noopener">apps.ankiweb.net</a>), fais <b>Fichier › Importer</b>, puis synchronise avec un compte AnkiWeb gratuit. Sur l’iPad, révise ensuite sur <a href="https://ankiweb.net" target="_blank" rel="noopener">ankiweb.net</a> dans Safari.</li>
          <li><b>Sur Android</b> : AnkiDroid est gratuit et ouvre directement les fichiers <code>.apkg</code>.</li>
        </ol>
        <p class="note">Les paquets sont gardés dans l’appli : tu peux les télécharger même hors ligne.</p>
      </div>
    </div>`;
  }

  // ------------------------------------------------------------------ navigation
  async function route() {
    for (const a of players) a.pause();
    players.clear();
    TTS.stop();
    if (currentLesson) { S.set('scroll:' + currentLesson, Math.round(window.scrollY)); currentLesson = null; }
    if (writePad) { writePad.destroy(); writePad = null; }
    const h = decodeURIComponent(location.hash.slice(1)) || 'accueil';
    const lessonMatch = h.match(/^jour-(\d+)$/);
    const tab = lessonMatch || h === 'intro' ? 'accueil' : h;
    $$('.tabs a').forEach((a) => (a.dataset.tab === tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
    try {
      const d = await data();
      if (lessonMatch) await renderLesson(d.lessons.find((l) => l.day === +lessonMatch[1]));
      else if (h === 'intro') await renderLesson(d.lessons.find((l) => l.id === 'J0'));
      else {
        await ({ ecriture: renderWrite, anki: renderAnki }[h] || renderHome)();
        window.scrollTo(0, 0);
      }
    } catch (e) {
      console.error(e);
      view.innerHTML = `<div class="wrap"><p class="loading">Impossible de charger cette page (${esc(e.message)}). Vérifie que le serveur tourne, puis recharge.</p></div>`;
    }
    document.title = (lessonMatch ? 'Jour ' + lessonMatch[1] + ' · ' : '') + (DATA ? DATA.title : 'Cours de langues');
  }
  window.addEventListener('hashchange', route);
  window.addEventListener('pagehide', () => { if (currentLesson) S.set('scroll:' + currentLesson, Math.round(window.scrollY)); });
  route();
})();
