/* Cahier d'écriture au stylet (Apple Pencil, S Pen, souris, doigt).
   - pression -> épaisseur du trait, courbes lissées par les milieux
   - main posée ignorée dès qu'un stylet a été détecté
   - trois calques : lignes (косая линейка), encre, prédiction (avance du trait)
   Utilisation : const pad = new Pad(element, { onChange(strokes) {}, onStatus(texte, niveau) {} }) */
(function () {
  const INK = { blue: '--ink-blue', black: '--ink-black', red: '--ink-red' };
  let penSeen = false;              // partagé par tous les cahiers de la page

  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, p: (a.p + b.p) / 2 });

  class Pad {
    constructor(el, opts = {}) {
      this.el = el;
      this.opts = opts;
      this.state = { tool: 'pen', color: 'blue', size: 3, guides: 'oblique', xh: 38, penOnly: penSeen };
      Object.assign(this.state, opts.state || {});
      this.strokes = [];
      this.actions = [];
      this.cur = null;
      this.active = null;
      el.classList.add('pad');
      this.g = this._canvas(true); this.i = this._canvas(false); this.pr = this._canvas(true);
      this.gx = this.g.getContext('2d');
      this.ix = this.i.getContext('2d', { desynchronized: true });
      this.px = this.pr.getContext('2d', { desynchronized: true });
      this._bind();
      this.ro = new ResizeObserver(() => this.resize());
      this.ro.observe(el);
      this.resize();
    }

    _canvas(passive) {
      const c = document.createElement('canvas');
      if (passive) c.className = 'passive';
      this.el.appendChild(c);
      return c;
    }
    css(name) { return getComputedStyle(this.el).getPropertyValue(name).trim(); }
    color(k) { return this.css(INK[k] || INK.blue); }

    resize() {
      const r = this.el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      this.W = r.width; this.H = r.height;
      this.dpr = Math.min(window.devicePixelRatio || 1, 3);
      for (const c of [this.g, this.i, this.pr]) { c.width = Math.round(this.W * this.dpr); c.height = Math.round(this.H * this.dpr); }
      for (const x of [this.gx, this.ix, this.px]) x.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.drawGuides(); this.redraw();
    }

    // ----- lignes -----
    _h(y, color, w) { const g = this.gx; g.strokeStyle = color; g.lineWidth = w; g.beginPath(); g.moveTo(0, y); g.lineTo(this.W, y); g.stroke(); }
    drawGuides() {
      const g = this.gx, W = this.W, H = this.H, xh = this.state.xh, top = 24;
      g.clearRect(0, 0, W, H);
      if (this.state.guides === 'blanc') return;
      if (this.state.guides === 'lignes') {
        for (let y = top + xh * 1.6; y < H - 6; y += xh * 2.2) this._h(y, this.css('--rule'), 1);
        return;
      }
      const dx = H / Math.tan(65 * Math.PI / 180);
      g.strokeStyle = this.css('--slant'); g.lineWidth = 1; g.beginPath();
      for (let x = -dx; x < W; x += xh * 1.5) { g.moveTo(x, H); g.lineTo(x + dx, 0); }
      g.stroke();
      const soft = this.css('--rule-soft'), main = this.css('--rule');
      for (let y = top; y + xh * 2.4 < H - 4; y += xh * 3.1) {
        this._h(y, soft, 1); this._h(y + xh * 0.7, main, 1); this._h(y + xh * 1.7, main, 1.4); this._h(y + xh * 2.4, soft, 1);
      }
    }

    // ----- encre -----
    width(st, p) { return st.erase ? st.size * 7 : st.size * (st.pen ? 0.35 + 1.3 * p : 1); }
    style(x, st) {
      x.globalCompositeOperation = st.erase ? 'destination-out' : 'source-over';
      x.strokeStyle = x.fillStyle = st.erase ? '#000' : this.color(st.color);
      x.lineCap = 'round'; x.lineJoin = 'round';
    }
    step(x, st, n) {
      const P = st.points;
      if (n === 1) {
        const b = mid(P[0], P[1]);
        x.lineWidth = this.width(st, P[0].p); x.beginPath(); x.moveTo(P[0].x, P[0].y); x.lineTo(b.x, b.y); x.stroke();
      } else if (n > 1) {
        const a = mid(P[n - 2], P[n - 1]), b = mid(P[n - 1], P[n]);
        x.lineWidth = this.width(st, P[n - 1].p); x.beginPath(); x.moveTo(a.x, a.y);
        x.quadraticCurveTo(P[n - 1].x, P[n - 1].y, b.x, b.y); x.stroke();
      }
    }
    end(x, st) {
      const P = st.points, n = P.length - 1;
      if (n < 0) return;
      if (n === 0) { x.beginPath(); x.arc(P[0].x, P[0].y, this.width(st, P[0].p) / 2, 0, Math.PI * 2); x.fill(); return; }
      const a = mid(P[n - 1], P[n]);
      x.lineWidth = this.width(st, P[n].p); x.beginPath(); x.moveTo(a.x, a.y); x.lineTo(P[n].x, P[n].y); x.stroke();
    }
    render(x, st) {
      this.style(x, st);
      for (let k = 1; k < st.points.length; k++) this.step(x, st, k);
      this.end(x, st);
      x.globalCompositeOperation = 'source-over';
    }
    redraw() {
      if (!this.W) return;
      this.ix.clearRect(0, 0, this.W, this.H);
      for (const st of this.strokes) this.render(this.ix, st);
    }

    _add(ev) {
      const P = this.cur.points, last = P[P.length - 1];
      let p = 0.5;
      if (this.cur.pen) p = ev.pressure > 0 ? ev.pressure : (last ? last.p : 0.3);
      const pt = { x: Math.round((ev.clientX - this.rect.left) * 10) / 10, y: Math.round((ev.clientY - this.rect.top) * 10) / 10, p: Math.round(p * 100) / 100 };
      if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 0.6) { last.p = pt.p; return; }
      P.push(pt);
      if (P.length >= 2) { this.style(this.ix, this.cur); this.step(this.ix, this.cur, P.length - 1); }
    }
    _predict(e) {
      const x = this.px;
      x.clearRect(0, 0, this.W, this.H);
      const st = this.cur;
      if (!st || st.erase || st.points.length < 2) return;
      const P = st.points, last = P[P.length - 1], a = mid(P[P.length - 2], last);
      x.strokeStyle = this.color(st.color); x.lineCap = 'round'; x.lineJoin = 'round'; x.lineWidth = this.width(st, last.p);
      x.beginPath(); x.moveTo(a.x, a.y); x.lineTo(last.x, last.y);
      if (e && e.getPredictedEvents) for (const pe of e.getPredictedEvents()) x.lineTo(pe.clientX - this.rect.left, pe.clientY - this.rect.top);
      x.stroke();
    }
    _status(e, note) {
      if (!this.opts.onStatus || this._q) { this._last = { e, note }; return; }
      this._last = { e, note };
      this._q = requestAnimationFrame(() => {
        this._q = null;
        const { e: ev, note: n } = this._last;
        if (n) return this.opts.onStatus(n, 0);
        if (ev.pointerType === 'pen') {
          let t = 'Stylet · pression ' + Math.round((ev.pressure || 0) * 100) + ' %';
          if (typeof ev.altitudeAngle === 'number') t += ' · inclinaison ' + Math.round(90 - ev.altitudeAngle * 180 / Math.PI) + '°';
          this.opts.onStatus(t, ev.pressure || 0);
        } else this.opts.onStatus(ev.pointerType === 'touch' ? 'Doigt' : 'Souris', 0);
      });
    }

    _bind() {
      const c = this.i;
      c.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'pen' && !penSeen) { penSeen = true; this.state.penOnly = true; this.opts.onPenOnly && this.opts.onPenOnly(true); }
        if (e.pointerType === 'pen') this.state.penOnly = this.state.penOnly || penSeen;
        if (this.state.penOnly && e.pointerType === 'touch') { this._status(e, 'Doigt ignoré (main posée)'); return; }
        if (this.active !== null) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        this.rect = this.el.getBoundingClientRect();
        this.active = e.pointerId;
        try { c.setPointerCapture(e.pointerId); } catch (_) {}
        this.cur = { points: [], color: this.state.color, size: this.state.size, erase: this.state.tool === 'eraser', pen: e.pointerType === 'pen' };
        this._add(e);
        this._status(e);
      });
      c.addEventListener('pointermove', (e) => {
        if (e.pointerId !== this.active || !this.cur) return;
        const list = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
        for (const ev of (list.length ? list : [e])) this._add(ev);
        this._predict(e);
        this._status(e);
      });
      const finish = (e) => {
        if (e.pointerId !== this.active || !this.cur) return;
        this.style(this.ix, this.cur); this.end(this.ix, this.cur);
        this.ix.globalCompositeOperation = 'source-over';
        this.px.clearRect(0, 0, this.W, this.H);
        this.strokes.push(this.cur); this.actions.push({ type: 'stroke' });
        this.cur = null; this.active = null;
        this._changed();
      };
      c.addEventListener('pointerup', finish);
      c.addEventListener('pointercancel', finish);
      const stop = (e) => e.preventDefault();
      this.el.addEventListener('touchstart', stop, { passive: false });
      this.el.addEventListener('touchmove', stop, { passive: false });
      this.el.addEventListener('contextmenu', stop);
    }
    _changed() { this.opts.onChange && this.opts.onChange(this.strokes); }

    // ----- commandes -----
    set(key, value) {
      this.state[key] = value;
      if (key === 'guides' || key === 'xh') this.drawGuides();
    }
    undo() {
      const a = this.actions.pop();
      if (!a) return;
      if (a.type === 'stroke') this.strokes.pop(); else this.strokes = a.saved;
      this.redraw(); this._changed();
    }
    clear() {
      if (!this.strokes.length) return;
      this.actions.push({ type: 'clear', saved: this.strokes });
      this.strokes = []; this.redraw(); this._changed();
    }
    load(strokes) { this.strokes = Array.isArray(strokes) ? strokes : []; this.actions = []; this.redraw(); }
    get canUndo() { return this.actions.length > 0; }
    destroy() { this.ro.disconnect(); this.el.innerHTML = ''; }
  }

  // Barre d'outils standard reliée à un cahier
  Pad.toolbar = function (pad, opts = {}) {
    const bar = document.createElement('div');
    bar.className = 'pad-tools';
    bar.innerHTML = `
      <div class="grp" role="group" aria-label="Outil">
        <button class="btn small" type="button" data-tool="pen" aria-pressed="true">Stylo</button>
        <button class="btn small" type="button" data-tool="eraser" aria-pressed="false">Gomme</button>
      </div>
      <div class="grp" role="group" aria-label="Couleur d'encre">
        <button class="swatch" type="button" data-color="blue" aria-pressed="true" aria-label="Bleu" style="background:var(--ink-blue)"></button>
        <button class="swatch" type="button" data-color="black" aria-pressed="false" aria-label="Noir" style="background:var(--ink-black)"></button>
        <button class="swatch" type="button" data-color="red" aria-pressed="false" aria-label="Rouge" style="background:var(--ink-red)"></button>
      </div>
      <label class="grp"><span class="lbl">Épaisseur</span><input type="range" min="1" max="8" step="0.5" value="${pad.state.size}" data-k="size"></label>
      <label class="grp"><span class="lbl">Lignes</span><select data-k="guides">
        <option value="oblique">Lignes obliques</option><option value="lignes">Lignes simples</option><option value="blanc">Page blanche</option></select></label>
      <label class="grp"><span class="lbl">Hauteur</span><input type="range" min="22" max="70" step="2" value="${pad.state.xh}" data-k="xh"></label>
      <label class="grp"><input type="checkbox" data-k="penOnly" ${pad.state.penOnly ? 'checked' : ''}> <span class="lbl">Ignorer les doigts</span></label>
      <button class="btn small" type="button" data-act="undo">Annuler</button>
      <button class="btn small" type="button" data-act="clear">Tout effacer</button>
      ${opts.status === false ? '' : '<span class="pen-status" aria-live="polite">Pose le stylet sur les lignes</span>'}`;
    bar.querySelector('select').value = pad.state.guides;
    const tools = bar.querySelectorAll('[data-tool]'), sw = bar.querySelectorAll('[data-color]');
    const setTool = (t) => { pad.set('tool', t); tools.forEach((b) => b.setAttribute('aria-pressed', b.dataset.tool === t)); };
    tools.forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
    sw.forEach((b) => b.addEventListener('click', () => {
      pad.set('color', b.dataset.color); setTool('pen');
      sw.forEach((o) => o.setAttribute('aria-pressed', o === b));
    }));
    bar.querySelectorAll('[data-k]').forEach((inp) => inp.addEventListener(inp.type === 'checkbox' ? 'change' : 'input', () => {
      const k = inp.dataset.k;
      pad.set(k, inp.type === 'checkbox' ? inp.checked : (inp.type === 'range' ? +inp.value : inp.value));
    }));
    bar.querySelector('[data-act=undo]').addEventListener('click', () => pad.undo());
    bar.querySelector('[data-act=clear]').addEventListener('click', () => pad.clear());
    const status = bar.querySelector('.pen-status');
    if (status) pad.opts.onStatus = (t) => { status.textContent = t; };
    pad.opts.onPenOnly = () => { const cb = bar.querySelector('[data-k=penOnly]'); if (cb) cb.checked = true; };
    return bar;
  };

  window.Pad = Pad;
})();
