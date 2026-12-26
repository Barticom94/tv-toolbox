// The screens. store.js decides what each app can do; this file draws it, moves the focus and talks to Java (window.TV).
// Every page but About and the Tools readouts is one Shelf: tiles along the bottom, and the one you are on filling the stage.
// Amber is only ever what OK acts on now; the white ring marks the tile it belongs to. Strict CSP: no inline style or handlers; catalogue text only goes in through textContent.
// Runs on the old WebViews of Fire OS 6 too: no flex gap, no optional chaining, nothing newer than ES2018.
(function () {
  const $ = id => document.getElementById(id);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const FAILED = 'Install failed', CANCELLED = 'Cancelled', NO_SPACE = 'Not enough space on this TV', MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const HOUSE = '#143A5C';                          // the toolbox's own colour: its tiles, Tools, About, and an app with none

  let device = {}, answer = null, list = null, toolsOn = false, tab = 'apps', focused = null, shown = false, closeDialog = null;
  let parked = null;                                // the open tab, held there because its page had nothing to focus yet
  let swap = null;                                  // {id, resumed}: a Swap waiting for the uninstall screen to close
  let pendingSetup = false;                         // Start ran without install permission: queue the apps once it is given (one "not allowed" dialog, not four)
  let cantOpen = {};                                // step key → "Can't open …" for a settings step, until the next resume
  let lastStates = {}, setupOpened = false;         // the setup page's focus rule: step states at the last draw, and "just opened"
  const queue = new Store.Queue(), progress = {}, notes = {}, keyFor = {};

  // "Keep it" is remembered per app id. Storage can be missing or full: then it lasts until the app closes.
  let keptIds = [];
  try { const v = JSON.parse(localStorage.getItem('keep')); if (Array.isArray(v)) keptIds = v; } catch (e) { /* none saved */ }
  function keep(id) {
    if (!keptIds.includes(id)) keptIds.push(id);
    try { localStorage.setItem('keep', JSON.stringify(keptIds)); } catch (e) { /* kept for this run only */ }
  }
  // Once every setup step is done its tile stops appearing, so a relative who later removes an app isn't nagged.
  let setupDone = false;
  try { setupDone = localStorage.getItem('setupDone') === '1'; } catch (e) { /* not saved */ }

  function readDevice() {
    try { device = JSON.parse(TV.device()) || {}; } catch (e) { device = {}; }
  }

  const when = ms => {
    const d = new Date(ms), p = n => String(n).padStart(2, '0');
    return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${p(d.getHours())}:${p(d.getMinutes())}`;
  };

  // ---- pictures ----

  // One set of line drawings on a 24 grid, one weight.
  const GLYPHS = {
    update: 'M12 20V5M5.5 11.5 12 5l6.5 6.5', allow: 'M7 11V8a5 5 0 0 1 9.6-2M5 11h14v9H5zM12 14.5v2', home: 'M4 11.5 12 5l8 6.5M6.5 10v9.5h11V10',
    fast: 'M13 3 5.5 13.5H12L11 21l7.5-10.5H12z', none: 'M4 8l8-4 8 4v8.5l-8 4-8-4zM4 8l8 4 8-4M12 12v8.5', done: 'M4.5 12.5 10 18 19.5 7', offline: 'M4 4l16 16M8.5 15.5a5 5 0 0 1 6-.8M5 12a10 10 0 0 1 4.2-2.5M13.6 9.1A10 10 0 0 1 19 12M12 19h.01',
    health: 'M3 12.5h4L9.5 6l5 12.5 2.5-6h4', memory: 'M7 7h10v10H7zM10 3.5V7M14 3.5V7M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5',
    network: 'M3.5 10a12 12 0 0 1 17 0M6.5 13.3a7.8 7.8 0 0 1 11 0M9.5 16.5a3.6 3.6 0 0 1 5 0M12 19.5h.01', tidy: 'M12 3.5v8M7 6.8a7.5 7.5 0 1 0 10 0', usb: 'M12 7.5V12l3 2M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z',
  };
  function glyph(name) {
    const ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('class', 'glyph');
    p.setAttribute('d', GLYPHS[name]);
    s.appendChild(p);
    return s;
  }

  /** An app's icon, or its first letter when it has none or the picture won't load. */
  function iconEl(e) {
    const letter = el('span', 'icon letter', (Array.from(String(e.name || '?').trim())[0] || '?').toUpperCase());
    if (typeof e.icon !== 'string' || !e.icon) return letter;
    const img = el('img', 'icon');
    img.alt = '';
    img.addEventListener('error', () => img.replaceWith(letter));
    img.src = e.icon;
    return img;
  }
  const picture = it => it.glyph ? glyph(it.glyph) : iconEl(it);
  const colourOf = e => /^#[0-9a-f]{6}$/i.test(e.color) ? e.color : HOUSE;

  const BY_HAND = 'Open the TV\'s Settings yourself';   // the first step, when the button can't
  const UNFIT = "Won't work on this TV";

  // The room: two full-screen layers, the new colour faded in over the old (opacity only, so a slow stick keeps up).
  let lit = 0;
  function room(colour, plain) {                    // plain: no wheel behind a page of lists
    $('room').classList.toggle('plain', !!plain);
    const layers = $('room').children;
    if (layers[lit].dataset.colour === colour) return;
    lit = 1 - lit;
    layers[lit].dataset.colour = colour;
    layers[lit].style.backgroundColor = colour;
    layers[lit].classList.add('on');
    layers[1 - lit].classList.remove('on');
  }

  // ---- installs: one at a time through the queue; TV.install is only ever called while the queue is idle ----

  function entryOf(id) {
    const c = list && list.cards.find(x => x.id === id);
    if (c) return c.entry;
    return list && list.selfUpdate && list.selfUpdate.id === id ? list.selfUpdate : null;
  }

  function install(ids) {
    const busy = queue.busy;
    ids.forEach(id => { delete notes[id]; queue.add(id); });
    if (busy) TV.nudge(); else pump();              // busy: a confirm screen left with Home comes back
    render();
  }

  function pump() {
    for (let id; (id = queue.next('toolbox')) !== null;) {   // the toolbox updates itself last, so it never cuts other installs short
      const e = entryOf(id), abi = e && Store.pickFile(e, device);
      if (abi) { progress[id] = 0; TV.install(id, abi); return; }
      queue.done(id);                               // gone from the catalogue since it was queued
      notes[id] = FAILED;
    }
  }

  const queued = id => queue.running === id || queue.waiting.includes(id);

  /** What a tile says and does right now: an install in progress or its outcome, else its own look. pct: the bar, null for none. */
  function statusOf(it) {
    const id = it.id, look = it.look || {};
    if (id && queue.running === id) return { act: true, busy: true, text: progress[id] >= 100 ? 'Installing' : (progress[id] || 0) + '%', word: 'Installing', pct: progress[id] || 0 };
    if (id && queue.waiting.includes(id)) return { act: true, busy: true, text: 'Waiting', pct: 0 };
    const m = id && notes[id];
    if (m === CANCELLED) return { act: look.act, text: look.text, detail: CANCELLED + '.' };
    if (m === NO_SPACE) return { act: true, text: 'Free up space', detail: m + '.', word: 'Failed', instead: () => { delete notes[id]; TV.openStorage(); render(); } };
    if (m) return { act: true, text: 'Try again', detail: /[.!]$/.test(m) ? m : m + '.', word: 'Failed' };
    return look;
  }

  /** A yes/no question; focus starts on No and goes back where it was. Back closes it without either. */
  function ask(text, yes, fn, no, noFn, sub) {
    const back = focused && focused.dataset.key;
    const close = () => { $('dialog').hidden = true; closeDialog = null; restore(back); };
    $('dialog-text').textContent = text;
    $('dialog-sub').textContent = sub || '';
    $('dialog-sub').hidden = !sub;
    $('dialog-yes').textContent = yes;
    $('dialog-no').textContent = no || 'Cancel';
    $('dialog-yes').onclick = () => { close(); fn(); };
    $('dialog-no').onclick = () => { close(); if (noFn) noFn(); };
    closeDialog = close;
    $('dialog').hidden = false;
    focus($('dialog-no'));
  }

  function act(c, what) {
    if (what === 'install') install([c.id]);
    else if (what === 'open') TV.open(c.entry.package);
    else if (what === 'swap') ask(`Replace ${c.entry.name} with our copy?`, 'Replace', () => {
      swap = { id: c.id, resumed: false };
      TV.uninstall(c.entry.package);
    }, 'Keep mine', () => { keep(c.id); render(); }, 'Its settings and sign-ins will be lost.');
  }

  function button(text, key, card, fn) {
    const b = el('button', 'pill f', text);
    b.dataset.key = key;
    if (card) b.dataset.card = card;
    b.onclick = e => { e.stopPropagation(); fn(); };
    return b;
  }

  // ---- the shelf ----
  // An item: { key, id (its queue id), name, blurb or steps, icon / glyph / art (several icons), color, look, ok, extra: [{key, text, fn}] }.
  // look: { act (falsy: OK does nothing), text (the button), detail (shown instead of the blurb), word (under the tile) }.

  function press(b) { b.classList.remove('press'); void b.offsetWidth; b.classList.add('press'); }

  class Shelf {
    constructor(root) {
      this.root = root;
      this.items = [];
      this.sel = null;                              // the key on the stage; stays when the focus is up on the tabs or buttons
      this.tiles = {};
      this.stage = el('div', 'stage');
      this.rail = el('div', 'rail');
      const s = el('div', 'shelf');
      s.append(this.rail);
      root.append(this.stage, s);
      root.shelf = this;
    }

    item(key) { return this.items.find(i => i.key === key); }

    /** The tiles to show. Tiles are kept by key, so a redraw never restarts an animation; the selection falls to its neighbour. */
    set(items) {
      const at = Math.max(0, this.items.findIndex(i => i.key === this.sel));
      this.items = items;
      if (!this.item(this.sel)) this.sel = items.length ? items[Math.min(at, items.length - 1)].key : null;
      Object.keys(this.tiles).forEach(k => { if (!this.item(k)) { this.tiles[k].remove(); delete this.tiles[k]; } });
      items.forEach((it, i) => {
        const t = this.tiles[it.key] || (this.tiles[it.key] = this.tile(it));
        if (this.rail.children[i] !== t) this.rail.insertBefore(t, this.rail.children[i] || null);
        this.paint(it);
      });
      this.show(false);
    }

    tile(it) {
      const t = el('button', 'tile f'), face = el('span', 'face'), track = el('span', 'track');
      track.append(el('span', 'fill'));
      face.append(picture(it), track);
      face.style.backgroundColor = it.color || HOUSE;
      t.append(face, el('span', 'name', it.name), el('span', 'word'));
      t.dataset.key = it.key;
      t.onclick = () => { focus(t); this.go(it.key); };
      return t;
    }

    /** OK on an item: its button gives a little, then it acts. */
    go(key) {
      const it = this.item(key), s = it && statusOf(it), run = s && s.act && (s.instead || it.ok);
      if (!run) return;
      run();
      if (this.sel === key && this.primary) press(this.primary);   // after: acting can redraw the button
    }

    paint(it) {
      const t = this.tiles[it.key], s = statusOf(it), w = s.word != null ? s.word : s.text === 'Open' ? 'Installed' : s.text === 'Install' ? 'Not installed' : s.text;
      t.querySelector('.name').textContent = it.name;
      t.querySelector('.word').textContent = w || '';
      t.classList.toggle('busy', !!s.busy);
      t.classList.toggle('todo', s.text === 'Update' || w === 'Failed');
      t.classList.toggle('sel', it.key === this.sel);
      if (s.busy) t.querySelector('.fill').style.transform = `scaleX(${s.pct / 100})`;   // CSSOM, which the CSP allows
    }

    /** Java's progress: repaint only what moves. */
    tick(id) {
      this.items.filter(i => i.id === id).forEach(i => { this.paint(i); if (i.key === this.sel) this.button(i); });
    }

    select(key) {
      if (key === this.sel || !this.item(key)) return;
      this.sel = key;
      Object.keys(this.tiles).forEach(k => this.tiles[k].classList.toggle('sel', k === key));
      this.show(true);
    }

    /** The selected item on the stage. moved: the remote chose it, so the words slide in. */
    show(moved) {
      const it = this.item(this.sel), had = focused && this.stage.contains(focused) ? focused.dataset.key : null;
      this.stage.textContent = '';
      if (!it) return;
      const s = statusOf(it), text = el('div', 'text'), acts = el('div', 'bar'), n = it.name.length;
      text.append(el('h2', n > 18 ? 'long' : n > 12 ? 'mid' : null, it.name));
      if (it.steps) {
        const ol = el('ol');
        (s.detail ? [s.detail].concat(it.steps) : it.steps).forEach(x => ol.append(el('li', null, x)));
        text.append(ol);
      } else text.append(el('p', 'blurb', s.detail || it.blurb || ''));
      this.primary = null;
      if (s.text) {
        const extra = it.extra || [];
        this.primary = button('', it.key + ':ok', null, () => { this.go(it.key); });
        this.primary.classList.add('main');
        if (!extra.length) this.primary.classList.remove('f');   // nothing beside it to choose from: OK on the tile is enough
        this.primary.append(el('span', 'fill'), el('span', 'ok'), el('span', 'label'));
        acts.append(this.primary);
        extra.forEach(x => acts.append(button(x.text, x.key, null, x.fn)));
        this.button(it);
      }
      text.append(acts);
      const art = el('div', it.art && it.art.length > 1 ? 'art many' : 'art');
      (it.art && it.art.length ? it.art : [it]).slice(0, 4).forEach(a => art.append(picture(a)));
      this.stage.append(text, art);
      if (moved) text.classList.add('in');
      if (!this.root.hidden) room(it.color || HOUSE);
      this.scroll();
      if (had) { const b = Array.from(this.stage.querySelectorAll('.f')).find(e => e.dataset.key === had); focus(b || this.tiles[this.sel]); }
    }

    button(it) {
      const b = this.primary, s = statusOf(it);
      if (!b) return;
      b.querySelector('.label').textContent = s.text;
      b.classList.toggle('busy', !!s.busy);
      b.classList.toggle('none', !s.act);
      if (s.busy) b.querySelector('.fill').style.transform = `scaleX(${s.pct / 100})`;
    }

    /** Slides the rail so the selected tile is whole on screen with its neighbour showing. */
    scroll() {
      const t = this.tiles[this.sel], view = this.rail.parentNode.clientWidth;
      if (!t || !view) return;
      const w = t.offsetWidth, step = this.rail.children[1] ? this.rail.children[1].offsetLeft - this.rail.children[0].offsetLeft : w;
      const last = this.rail.lastChild, pad = this.rail.children[0].offsetLeft, max = Math.max(0, last.offsetLeft + w + pad - view);
      let x = this.x || 0;
      if (t.offsetLeft - step < x) x = t.offsetLeft - step - pad;
      if (t.offsetLeft + w + step > x + view) x = t.offsetLeft + w + step - view + pad;
      this.x = Math.min(max, Math.max(0, x));
      this.rail.style.transform = `translateX(${-this.x}px)`;
    }
  }

  // ---- what is on the shelves ----

  const and = names => names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0] || '';
  const appLook = e => ({ name: e.name, icon: e.icon, color: colourOf(e) });

  function appItem(c) {
    const kept = c.state === 'foreign' && keptIds.includes(c.id);
    const look = kept ? (c.installed.launch ? { act: 'open', text: 'Open' } : { act: null, text: 'Installed' })
      : c.state === 'update' ? { act: c.act, text: c.text, word: toolsOn ? c.detail : null }   // version numbers mean something on Adam's TV only
      : { act: c.act, text: c.text, detail: c.detail && c.detail + '.', word: { foreign: 'Different copy', unsupported: 'Not for this TV' }[c.state] };
    return Object.assign(appLook(c.entry), { key: c.id, id: c.id, blurb: c.entry.blurb, look, ok: () => act(c, look.act),
      extra: c.old.length ? [{ key: c.id + ':old', text: 'Remove old ' + c.entry.name, fn: () => c.old.forEach(p => TV.uninstall(p)) }] : [] });
  }

  /** "Allow installs", first on the shelf until it is done. */
  function allowItem(where) {
    const fire = !!device.fireTv, about = !fire && device.devOptions === false;   // Google TV hides the switch until then
    return { key: where + ':allow', name: 'Allow installs', glyph: 'allow',
      steps: fire ? ['My Fire TV › About: press the device name 7 times', 'My Fire TV › Developer options › Install unknown apps', 'Turn on TV Toolbox']
        : about ? ['System › About', 'Press Android TV OS build 7 times', 'Come back here'] : cantOpen.allow ? ['Apps › Security and restrictions › Unknown sources', 'Turn on TV Toolbox'] : ['Turn on TV Toolbox'],
      look: { act: 'settings', text: 'Open Settings', word: 'Do this first', detail: cantOpen.allow },
      ok: () => { if (!(about ? TV.openAbout() : TV.openInstallSettings())) { cantOpen.allow = BY_HAND; render(); } } };
  }

  function appItems(setup, left) {
    const cards = list.cards, ups = cards.filter(c => c.state === 'update' && !c.group).map(c => c.entry), self = list.selfUpdate;
    const all = ups.concat(self || []).filter(e => !queued(e.id)), out = [];
    if (device.canInstall === false) out.push(allowItem('apps'));
    if (left > 0 && !setupDone) out.push({ key: 'setup', name: 'Set up this TV', icon: 'toolbox.svg', art: setup.steps.filter(s => s.state === 'todo' && s.card).map(s => appLook(s.card.entry)),
      blurb: setup.left.apps ? 'Install ' + setup.blurb : setup.blurb, look: { act: 'start', text: 'Start', word: Store.leftText(setup.left) }, ok: () => startSetup(setup) });
    if (all.length > 1 && !queue.busy) out.push({ key: 'updates', name: `${all.length} updates`, glyph: 'update', art: all.map(appLook), blurb: and(all.map(e => e.name)) + '.',
      look: { act: 'install', text: 'Update all', word: '' }, ok: () => { const first = all[0].id; install(all.map(e => e.id)); restore(first); } });
    if (self && (!ups.length || queued(self.id) || notes[self.id])) out.push({ key: self.id, id: self.id, name: self.name, icon: 'toolbox.svg', blurb: 'A new version is ready.',
      look: { act: 'install', text: 'Update' }, ok: () => install([self.id]) });
    return out.concat(cards.map(appItem));
  }

  /** A step on the setup shelf. App steps run through the queue by app id; Home and animations are never queued. */
  function stepItem(s, pc) {
    const todo = s.state === 'todo', key = s.key;
    if (s.kind === 'app') {
      const c = s.card;
      return Object.assign(appLook(c.entry), { key, id: c.id, blurb: c.entry.blurb, ok: () => install([c.id]),
        look: todo ? { act: 'install', text: 'Install' } : { text: s.state === 'done' ? 'Installed' : UNFIT, word: s.state === 'done' ? null : 'Not for this TV' } });
    }
    const over = s.state === 'skipped' ? { text: UNFIT, word: 'Not for this TV' } : { text: 'Done' };
    const opener = (open, text) => () => { if (!open()) { cantOpen[key] = text; render(); } };
    if (s.kind === 'animations') return { key, name: 'Faster menus', glyph: 'fast',
      steps: todo ? (device.devOptions === false ? ['System › About', 'Press Android TV OS build 7 times', 'Come back here'] : ['Find the three settings ending in “animation scale”', 'Set each one to 0.5x']) : null,
      look: todo ? { act: 'open', text: 'Open Settings', detail: cantOpen[key], word: s.detail && /left/.test(s.detail) ? s.detail : 'To do' } : over,
      ok: opener(() => device.devOptions === false ? TV.openAbout() : TV.openDeveloperOptions(), BY_HAND) };
    const home = { key, name: 'Home screen', glyph: 'home', color: colourOf(pc.entry) };
    if (todo) return Object.assign(home, { steps: ['Turn on General › Override current launcher', 'Allow Projectivy in Accessibility'],
      look: { act: 'open', text: 'Open Projectivy', detail: cantOpen[key], word: 'To do' }, ok: opener(() => TV.openProjectivySettings(), 'Open Projectivy and its settings yourself') });
    if (s.state === 'reinstall') return Object.assign(home, { blurb: "This copy of Projectivy can't be the home screen.", look: { act: 'swap', text: 'Reinstall', word: 'To do' },
      ok: () => ask('Reinstall Projectivy?', 'Reinstall', () => { swap = { id: pc.id, resumed: false }; TV.uninstall(Store.PROJECTIVY); },   // then onCatalog installs the store's copy
        null, null, 'Its settings will be lost.') });
    return Object.assign(home, s.state === 'waiting' ? { blurb: 'Install Projectivy first.', look: { word: 'Waiting' } } : { look: over });
  }

  function setupItems(setup) {
    const proj = setup.steps.find(s => s.kind === 'app' && s.card.entry.package === Store.PROJECTIVY), out = [];
    if (device.canInstall === false) out.push(allowItem('setup'));
    else if (!setup.left.apps && !setup.left.settings) out.push({ key: 'setup:done', name: 'All set', glyph: 'done', blurb: 'This TV is ready.', look: { act: 'apps', text: 'See the apps', word: '' }, ok: () => app.key('back') });
    return out.concat(setup.steps.map(s => stepItem(s, proj && proj.card)));
  }

  const setupIds = setup => setup.steps.filter(s => s.kind === 'app' && s.state === 'todo' && !queued(s.card.id)).map(s => s.card.id);

  /** Start: open the page and queue every app still to install. Without install permission only the first goes now; the rest
   *  (and the first again, if it was cancelled) queue once installs are allowed. */
  function startSetup(setup) {
    app.showTab('setup');
    const ids = setupIds(setup);
    pendingSetup = device.canInstall === false;
    install(pendingSetup ? ids.slice(0, 1) : ids);
  }

  /** Where the setup page's focus goes after a redraw: it stays, unless the page just opened or the step it is on just finished.
   *  Then: "Allow installs" on opening, else the first step whose OK does something now (settings steps only once no setup app
   *  is queued, so focus follows the installs), else the running install, else the first tile. Tabs are left alone. */
  function setupFocus(setup) {
    const now = setup.steps.find(s => s.key === setupShelf.sel), was = lastStates;
    lastStates = {};
    setup.steps.forEach(s => { lastStates[s.key] = s.state; });
    const turned = now && was[now.key] && was[now.key] !== now.state && (now.state === 'done' || now.state === 'skipped');
    const opened = setupOpened;
    setupOpened = false;
    if (focused && focused.classList.contains('tab')) return;
    if (!opened && !turned) { if (!document.contains(focused)) restore(setupShelf.sel); return; }
    if (opened && setupShelf.item('setup:allow')) { restore('setup:allow'); return; }
    const busy = setup.steps.some(s => s.kind === 'app' && queued(s.card.id));
    const live = s => s.kind === 'app' ? s.state === 'todo' && !queued(s.card.id) : !busy && (s.state === 'todo' || s.state === 'reinstall');
    const t = setup.steps.find(live) || setup.steps.find(s => s.kind === 'app' && s.card.id === queue.running);
    restore(t ? t.key : setupShelf.items[0] && setupShelf.items[0].key);
  }

  const appShelf = new Shelf($('apps')), setupShelf = new Shelf($('setup')), toolShelf = new Shelf($('tools-home'));

  function render() {
    const first = !!list && !shown;                 // the first list in: the focus starts on the first tile
    shown = shown || !!list;
    const setup = Store.setupSteps(list, device), left = setup.left.apps + setup.left.settings, offline = list && list.offline && list.savedAt;
    if (setup.steps.length && !left && !setupDone) {
      setupDone = true;
      try { localStorage.setItem('setupDone', '1'); } catch (e) { /* remembered for this run only */ }
    }
    $('offline').hidden = !offline;
    $('offline').textContent = offline ? `Offline, list from ${when(list.savedAt)}` : '';
    $('apps').classList.toggle('loading', !list);
    if (list && !list.cards.length) {
      const lost = list.offline && !list.savedAt;
      appShelf.set([{ key: 'none', name: lost ? "Can't connect" : 'No apps yet', glyph: lost ? 'offline' : 'none', blurb: lost ? "Check this TV's internet." : '',
        look: { act: 'again', text: 'Try again', word: '' }, ok: () => TV.loadCatalog() }]);
    } else if (list) appShelf.set(appItems(setup, left));
    if (tab === 'setup') setupShelf.set(setupItems(setup));
    if (!$('dialog').hidden) return;
    if (tab === 'setup') setupFocus(setup);
    else if (tab === 'apps' && list && (first || !focused || !document.contains(focused) || focused === parked)) restore(first ? appShelf.items[0].key : null);
  }

  // ---- focus: the nearest focusable in the pressed direction, by position on screen ----

  function focusables() {
    const scope = $('dialog').hidden ? document : $('dialog');
    return Array.from(scope.querySelectorAll('.f')).filter(e => e.getClientRects().length);
  }

  function focus(e) {
    if (focused) focused.classList.remove('focus');
    focused = e || null;
    if (e !== parked) parked = null;
    if (!e) return;
    e.classList.add('focus');
    const page = e.closest('.page'), row = e.closest('.row');
    document.body.classList.toggle('choosing', !e.classList.contains('tile') && !e.classList.contains('main'));   // one amber thing at a time
    if (!page) return;
    keyFor[page.id] = e.dataset.key;                // where each page's focus goes back to
    const stack = e.closest('.stack');
    if (e.classList.contains('tile')) { stack.shelf.select(e.dataset.key); return; }
    if (stack) return;                              // a button on the stage: nothing scrolls
    if (focusables().find(x => page.contains(x)) === e) page.scrollTop = 0;   // the first one: show what is above it too
    else (row || e).scrollIntoView({ block: 'nearest' });
  }

  /** Focus by key, else the shelf's own tile, else the first thing on the page, else the open tab (parked until there is). */
  function restore(key) {
    const all = focusables(), pick = (key && all.find(e => e.dataset.key === key)) || all.find(e => e.classList.contains('sel'))
      || all.find(e => !e.classList.contains('tab'));
    focus(pick || document.querySelector('.tab.on') || all[0]);
    parked = pick ? null : focused;
  }

  /** From the open tab into its page: where the focus last was there, else its first stop. False when it has none (About). */
  function enter() {
    const inPage = focusables().filter(e => $(tab).contains(e));
    if (inPage.length) focus(inPage.find(e => e.dataset.key === keyFor[tab]) || inPage.find(e => e.classList.contains('sel')) || inPage[0]);
    return inPage.length > 0;
  }

  // The rail, a row, a bar or the dialog moves as one box: up/down go box to box, left/right step through what is in it.
  const GROUP = '.rail, .row, .bar, #dialog .box';
  const boxOf = e => e.closest(GROUP) || e;

  function move(dir) {
    const all = focusables();
    if (!all.includes(focused)) { if (all.length) restore(); else scroll(dir); return; }
    const from = boxOf(focused), across = dir === 'left' || dir === 'right', onTab = focused.classList.contains('tab');
    if (onTab && dir === 'down') { if (!enter()) scroll(dir); return; }   // down from the header goes into the page, not to whatever sits below the tab
    if (across) {                                   // DOM order inside the box, so wrapped buttons and off-screen tiles stay reachable
      const mates = all.filter(e => boxOf(e) === from), i = mates.indexOf(focused) + (dir === 'right' ? 1 : -1);
      if (i >= 0 && i < mates.length) { focus(mates[i]); return; }
      if (from.classList.contains('rail')) return;
    }
    const a = from.getBoundingClientRect();
    let best = null, score = Infinity;
    for (const e of all) {
      const box = boxOf(e);
      if (box === from || (across && e.classList.contains('tab') !== onTab)) continue;   // left/right never cross between header and page
      const b = box.getBoundingClientRect();
      const gap = { right: b.left - a.right, left: a.left - b.right, down: b.top - a.bottom, up: a.top - b.bottom }[dir];
      if (gap < -8) continue;                       // not that way (a little slack)
      const off = across ? Math.max(0, b.top - a.bottom, a.top - b.bottom) : Math.max(0, b.left - a.right, a.left - b.right);
      const s = (off > 0 ? 1e5 : 0) + Math.max(gap, 0) + off;   // in line first, then nearest
      if (s < score || (s === score && dir === 'left')) { score = s; best = e; }   // up/down land on the row, left on its last button
    }
    if (best && best.classList.contains('tile')) best = best.closest('.stack').querySelector('.sel') || best;   // back to the tile on the stage
    if (dir === 'up' && best && best.classList.contains('tab')) best = document.querySelector('.tab.on') || best;   // up into the header: the open tab
    if (best) focus(best); else scroll(dir);
  }

  /** Nothing more that way: long text (About) scrolls instead. */
  function scroll(dir) {
    const p = $(tab);
    if (p && (dir === 'up' || dir === 'down')) p.scrollTop += (dir === 'down' ? 0.4 : -0.4) * p.clientHeight;
  }

  // ---- what Java calls ----

  const app = window.app = {
    /** Remote keys. Returns true when Back was used here; otherwise Java closes the app. */
    key(cmd) {
      if (cmd === 'back') {
        if (closeDialog) { closeDialog(); return true; }
        if (tab === 'tools' && ToolsUI.back()) return true;
        if (tab !== 'apps') {
          app.showTab('apps');
          restore(keyFor.apps);
          return true;
        }
        return false;
      }
      if (cmd === 'ok') { if (focusables().includes(focused)) {
        const key = focused.dataset.key;
        focused.click();
        if (focused && focused.dataset.key === key && /\b(pill|row)\b/.test(focused.className)) press(focused);   // after: acting can redraw it
      } }
      else move(cmd);
      return false;
    },

    /** Shows one page: apps, setup (no tab of its own: Apps stays lit), tools (toolsui.js fills it) or about. */
    showTab(name) {
      const page = $(name);
      if (!page || !page.classList.contains('page')) return;
      tab = name;
      document.querySelectorAll('.page').forEach(p => { p.hidden = p.id !== name; });
      document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.dataset.tab === (name === 'setup' ? 'apps' : name)));
      if (name === 'setup') { setupOpened = true; render(); }
      if (name === 'apps') appShelf.show(false);
      if (name === 'about') {
        $('about-name').textContent = 'TV Toolbox ' + (device.version || '');
        $('about-tools').hidden = toolsOn || !device.healthFile;   // only a TV with health.json ever asks for ADB
        page.scrollTop = 0;
        room(HOUSE, true);
      }
      if (name === 'tools') ToolsUI.show();
      if (!focusables().includes(focused)) restore(keyFor[name]);
    },

    onResume() {
      readDevice();                                 // canInstall changes after a trip to Settings
      cantOpen = {};
      if (swap) swap.resumed = true;
      TV.loadCatalog();
    },

    onCatalog(a) {
      answer = a;
      list = Store.buildList(answer, device, toolsOn);
      if (swap && swap.resumed) {                   // back from the uninstall screen: install the store's copy if the other one went
        const id = swap.id, c = list.cards.find(x => x.id === id);
        swap = null;
        if (c && c.state === 'install') { install([id]); return; }
      }
      if (pendingSetup && device.canInstall !== false && tab === 'setup') {   // what is still to install now, not what was then
        pendingSetup = false;
        install(setupIds(Store.setupSteps(list, device)));
        return;
      }
      render();
    },

    onProgress(id, pct) {
      progress[id] = pct;
      appShelf.tick(id);
      if (tab === 'setup') setupShelf.tick(id);
    },

    onInstalled(id, ok, message) {
      queue.done(id);
      delete progress[id];
      if (!ok) notes[id] = message || FAILED;
      pump();
      render();
      TV.loadCatalog();                             // the app's state changed
    },

    onTools(on) {
      toolsOn = !!on;
      document.querySelectorAll('.tab').forEach(t => { if (t.dataset.tab === 'tools') t.hidden = !toolsOn; });
      if (!toolsOn && tab === 'tools') app.showTab('apps');
      if (answer) { list = Store.buildList(answer, device, toolsOn); render(); }
    },

    onResult(name, r) { ToolsUI.onResult(name, r); },
    onHealthRow(row) { ToolsUI.onHealthRow(row); },
  };

  ToolsUI.init({ el, button, ask, device: () => device,
    /** An app's name: the store's, else Android's, else its package name. */
    label(pkg) {
      const c = list && list.cards.find(x => x.entry.package === pkg);
      return c ? c.entry.name : pkg === 'system' ? 'Android' : TV.label(pkg) || pkg;
    },
    /** The Tools shelf. Focus goes to `key`, or stays. */
    shelf(items, key) {
      $('tools-home').hidden = false;
      $('tools-view').hidden = true;
      toolShelf.set(items);
      if (tab === 'tools' && $('dialog').hidden && (key !== undefined || !focusables().includes(focused) || (parked && focused === parked))) restore(key);
    },
    /** A tool's own screen. Focus goes to `key` (null: the first thing there), or back by key when the redraw took it away. */
    draw(nodes, key) {
      const root = $('tools-view'), had = focused && root.contains(focused) ? focused.dataset.key : null;
      $('tools-home').hidden = true;
      root.hidden = false;
      root.textContent = '';
      root.append(...nodes);
      if (tab === 'tools') room(HOUSE, true);
      if (tab === 'tools' && $('dialog').hidden && (key !== undefined || !focusables().includes(focused) || (parked && focused === parked))) restore(key !== undefined ? key : had);
    } });

  // Desktop previews: the keyboard stands in for the remote. On the TV, Java takes these keys before the page sees them.
  document.addEventListener('keydown', e => {
    const cmd = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'ok', Escape: 'back' }[e.key];
    if (cmd) { e.preventDefault(); app.key(cmd); }
  });

  function start() {
    readDevice();
    room(HOUSE);
    document.querySelectorAll('.tab').forEach(t => {
      t.dataset.key = 'tab:' + t.dataset.tab;
      t.onclick = () => { app.showTab(t.dataset.tab); enter(); };   // OK on a tab opens it and steps in (About has nothing to step to: focus stays)
    });
    render();
    TV.loadCatalog();
  }

  if (window.TV) start();
  else if (location.search.includes('fake')) {      // a desktop preview: tools/fake_tv.js stands in for Java (it isn't in the APK)
    const s = document.createElement('script');
    s.src = '../../tools/fake_tv.js';
    s.onload = start;
    document.head.appendChild(s);
  }
})();
