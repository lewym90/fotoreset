/* Foto Reset – sprzątanie galerii. Wszystko liczone i trzymane wyłącznie w tym telefonie. */
(function () {
  'use strict';

  const VERSION = '0.2.0';
  const SC_EXPORT = 'Foto Reset Paczka';
  const SC_RUN = 'Foto Reset Wykonaj';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const MONTHS = ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'];
  const MON = ['sty', 'lut', 'mar', 'kwi', 'maj', 'cze', 'lip', 'sie', 'wrz', 'paź', 'lis', 'gru'];

  const CATS = {
    screens: { name: 'Screeny', desc: 'Zrzuty ekranu', hint: 'Wszystkie zaznaczone. Odznacz te, które chcesz zachować. Przytrzymaj zdjęcie, żeby je powiększyć.' },
    series: { name: 'Serie i duplikaty', desc: 'Najlepsze z serii zostaje', hint: 'Z każdej serii zostaje najostrzejsze zdjęcie (złota ramka). Pozostałe są zaznaczone do usunięcia. Stuknij, żeby zmienić.' },
    failed: { name: 'Nieudane', desc: 'Rozmazane, ciemne, przypadkowe', hint: 'Zdjęcia nieostre, za ciemne albo zrobione przypadkiem. Odznacz te, które chcesz zachować.' },
    all: { name: 'Wszystkie zdjęcia', desc: 'Przejrzyj i wybierz sam', hint: 'Nic nie jest zaznaczone. Stuknij zdjęcia, które chcesz usunąć.' }
  };

  // Rozdzielczości zrzutów ekranu iPhone'ów (pion)
  const SCREEN_DIMS = new Set(['640x1136', '750x1334', '1080x1920', '1242x2208', '1125x2436', '828x1792', '1242x2688', '1080x2340', '1170x2532', '1284x2778', '1179x2556', '1290x2796', '1206x2622', '1320x2868', '1260x2736']);

  const state = {
    items: [],          // {i,d,w,h,date,blob,url,hash:[a,b],sharp,bright,cat,group,best}
    selected: new Set(),
    loadedAt: null,
    view: 'home',
    cat: null,
    pending: null       // lista wysłana do skrótu, czeka na potwierdzenie
  };

  /* ================= IndexedDB (tylko w telefonie) ================= */
  const DB = {
    db: null,
    open() {
      if (this.db) return Promise.resolve(this.db);
      return new Promise((res, rej) => {
        const r = indexedDB.open('fotoreset', 1);
        r.onupgradeneeded = () => {
          const db = r.result;
          db.createObjectStore('items', { keyPath: 'd_i' });
          db.createObjectStore('meta');
        };
        r.onsuccess = () => { this.db = r.result; res(this.db); };
        r.onerror = () => rej(r.error);
      });
    },
    async tx(stores, mode, fn) {
      const db = await this.open();
      return new Promise((res, rej) => {
        const t = db.transaction(stores, mode);
        let out;
        t.oncomplete = () => res(out);
        t.onerror = () => rej(t.error);
        t.onabort = () => rej(t.error);
        out = fn(t);
      });
    },
    async saveAll(items, meta) {
      await this.tx(['items', 'meta'], 'readwrite', t => {
        t.objectStore('items').clear();
        for (const it of items) t.objectStore('items').put(pack(it));
        t.objectStore('meta').put(meta, 'meta');
      });
    },
    async replaceItems(items, meta) { return this.saveAll(items, meta); },
    async loadAll() {
      const db = await this.open();
      const get = (store, key) => new Promise((res, rej) => {
        const t = db.transaction(store, 'readonly');
        const r = key === undefined ? t.objectStore(store).getAll() : t.objectStore(store).get(key);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const [items, meta] = await Promise.all([get('items'), get('meta', 'meta')]);
      return { items: items || [], meta: meta || null };
    }
  };
  function pack(it) {
    return { d_i: it.d + '_' + String(it.i).padStart(6, '0'), i: it.i, d: it.d, w: it.w, h: it.h, blob: it.blob, hash: it.hash, sharp: it.sharp, bright: it.bright, cat: it.cat, group: it.group, best: it.best };
  }

  /* ================= Pomocnicze ================= */
  let toastTimer;
  function toast(msg, ms = 3400) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }
  function loader(on, text, frac) {
    $('#loader').hidden = !on;
    if (text != null) $('#loader-text').textContent = text;
    $('#loader-bar').style.width = (frac == null ? 0 : Math.round(frac * 100)) + '%';
    $('#loader').classList.toggle('has-bar', frac != null);
  }
  const nf = n => n.toLocaleString('pl-PL');
  function pl(n, one, few, many) {
    if (n === 1) return one;
    const d = n % 10, dd = n % 100;
    return (d >= 2 && d <= 4 && !(dd >= 12 && dd <= 14)) ? few : many;
  }
  const photosWord = n => pl(n, 'zdjęcie', 'zdjęcia', 'zdjęć');
  function fmtDate(dt, time) {
    let s = dt.getDate() + ' ' + MON[dt.getMonth()] + ' ' + dt.getFullYear();
    if (time) s += ', ' + String(dt.getHours()).padStart(2, '0') + ':' + String(dt.getMinutes()).padStart(2, '0');
    return s;
  }
  function parseD(d) {
    return new Date(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8), +d.slice(9, 11), +d.slice(11, 13), +d.slice(13, 15));
  }
  const nextFrame = () => new Promise(r => setTimeout(r, 0));

  /* ================= Skróty ================= */
  function runShortcut(name, payload) {
    let url = 'shortcuts://run-shortcut?name=' + encodeURIComponent(name);
    if (payload) url += '&input=text&text=' + encodeURIComponent(JSON.stringify(payload));
    window.location.href = url;
  }

  function startExport() {
    toast('Otwieram Skróty. Telefon na ładowarkę, ekran nie może zgasnąć.', 5200);
    setTimeout(() => runShortcut(SC_EXPORT), 400);
  }
  $('#btn-export').addEventListener('click', startExport);
  $('#btn-reload').addEventListener('click', () => {
    ask('Wczytać galerię od nowa?', 'Skrót zbierze aktualne zdjęcia, a apka przeanalizuje je jeszcze raz. Twoje dotychczasowe zaznaczenia przepadną.', 'Wczytaj', 'Anuluj')
      .then(ok => { if (ok) startExport(); });
  });

  /* ================= Wczytywanie pliku ================= */
  function parseName(full) {
    const base = full.split('/').pop().replace(/\.(jpe?g|heic|png)$/i, '');
    const m = base.match(/^\s*(\d+)\s*_\s*(\d{8}-\d{6})\s*_(.*)$/);
    if (!m) return null;
    const dims = m[3].split(/x/i);
    const num = s => { const n = parseInt(String(s || '').replace(/\D/g, ''), 10); return Number.isFinite(n) ? n : 0; };
    const it = { i: parseInt(m[1], 10), d: m[2], w: num(dims[0]), h: num(dims[1]) };
    it.date = parseD(it.d);
    return isNaN(it.date) ? null : it;
  }

  $('#file-zip').addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    loader(true, 'Otwieram plik galerii…');
    try {
      const entries = await window.FRZip.readZip(file);
      const items = [], bad = [];
      for (const en of entries) {
        const it = parseName(en.name);
        if (!it) { bad.push(en.name); continue; }
        it.blob = new Blob([en.data], { type: 'image/jpeg' });
        items.push(it);
      }
      if (!items.length) {
        loader(false);
        ask('Plik nie pasuje', bad.length ? 'Nazwy zdjęć w pliku mają inny format, np. „' + bad[0] + '”. Sprawdź akcję „Ustaw nazwę” w skrócie Foto Reset Paczka.' : 'W pliku nie ma zdjęć.', 'OK');
        return;
      }
      items.sort((a, b) => a.i - b.i);
      await analyzeAll(items);
      classify(items);
      loader(true, 'Zapisuję w telefonie…', 1);
      const meta = { loadedAt: Date.now(), count: items.length, bad: bad.length };
      await DB.saveAll(items, meta);
      setItems(items, meta, true);
      loader(false);
      toast('Gotowe. Przeanalizowano ' + nf(items.length) + ' ' + photosWord(items.length) + '.', 4000);
      if (bad.length) toast(bad.length + ' plików pominięto (nieznany format nazwy).', 5000);
    } catch (err) {
      loader(false);
      ask('Nie udało się', (err && err.message) || 'Nie udało się otworzyć pliku galerii.', 'OK');
    }
  });

  /* ================= Analiza (w telefonie) ================= */
  const cvHash = document.createElement('canvas'); cvHash.width = 9; cvHash.height = 8;
  const cxHash = cvHash.getContext('2d', { willReadFrequently: true });
  const cvQ = document.createElement('canvas');
  const cxQ = cvQ.getContext('2d', { willReadFrequently: true });

  async function decode(blob) {
    if (window.createImageBitmap) return createImageBitmap(blob);
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = rej;
      img.src = URL.createObjectURL(blob);
    });
  }

  function measure(bmp) {
    // dHash 64 bity
    cxHash.drawImage(bmp, 0, 0, 9, 8);
    const hp = cxHash.getImageData(0, 0, 9, 8).data;
    let a = 0, b = 0;
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const p = (y * 9 + x) * 4, q = p + 4;
        const l = hp[p] * 0.299 + hp[p + 1] * 0.587 + hp[p + 2] * 0.114;
        const r = hp[q] * 0.299 + hp[q + 1] * 0.587 + hp[q + 2] * 0.114;
        const bit = l > r ? 1 : 0;
        const k = y * 8 + x;
        if (k < 32) a = (a | (bit << k)) >>> 0; else b = (b | (bit << (k - 32))) >>> 0;
      }
    }
    // ostrość (wariancja Laplasjanu) i jasność na 128 px
    const W = 128, H = Math.max(8, Math.round(128 * (bmp.height / bmp.width)));
    if (cvQ.width !== W || cvQ.height !== H) { cvQ.width = W; cvQ.height = H; }
    cxQ.drawImage(bmp, 0, 0, W, H);
    const px = cxQ.getImageData(0, 0, W, H).data;
    const g = new Float32Array(W * H);
    let sum = 0;
    for (let k = 0, j = 0; k < g.length; k++, j += 4) { const v = px[j] * 0.299 + px[j + 1] * 0.587 + px[j + 2] * 0.114; g[k] = v; sum += v; }
    let ls = 0, ls2 = 0, n = 0;
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        const k = y * W + x;
        const lap = 4 * g[k] - g[k - 1] - g[k + 1] - g[k - W] - g[k + W];
        ls += lap; ls2 += lap * lap; n++;
      }
    }
    const mean = ls / n;
    return { hash: [a, b], sharp: Math.round(ls2 / n - mean * mean), bright: Math.round(sum / g.length) };
  }

  async function analyzeAll(items) {
    const t0 = performance.now();
    for (let k = 0; k < items.length; k++) {
      const it = items[k];
      try {
        const bmp = await decode(it.blob);
        Object.assign(it, measure(bmp));
        if (bmp.close) bmp.close();
      } catch {
        it.hash = [0, 0]; it.sharp = 9999; it.bright = 128; // nie ruszamy zdjęć, których nie dało się odczytać
      }
      if (k % 25 === 0) {
        const el = (performance.now() - t0) / 1000;
        const left = k > 50 ? Math.round(el / (k + 1) * (items.length - k - 1)) : null;
        loader(true, 'Analizuję ' + nf(k + 1) + ' z ' + nf(items.length) + (left != null ? ' · zostało ok. ' + (left > 60 ? Math.ceil(left / 60) + ' min' : left + ' s') : ''), (k + 1) / items.length);
        await nextFrame();
      }
    }
  }

  function popcnt(x) { x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; }
  const ham = (p, q) => popcnt((p[0] ^ q[0]) >>> 0) + popcnt((p[1] ^ q[1]) >>> 0);

  function isScreen(it) {
    return SCREEN_DIMS.has(it.w + 'x' + it.h) || SCREEN_DIMS.has(it.h + 'x' + it.w);
  }
  function isFailed(it) {
    if (it.bright < 22) return true;                 // prawie czarne
    if (it.bright < 55 && it.sharp < 40) return true; // ciemne i bez szczegółów (kieszeń, stół)
    if (it.sharp < 18) return true;                  // mocno rozmazane
    return false;
  }

  function classify(items) {
    for (const it of items) { it.cat = null; it.group = null; it.best = false; }
    // 1. screeny
    for (const it of items) if (isScreen(it)) it.cat = 'screens';
    // 2. serie: zdjęcia zrobione blisko w czasie i podobne
    let gid = 0;
    const photos = items.filter(it => !it.cat);
    let cur = null;
    for (let k = 0; k < photos.length; k++) {
      const it = photos[k], prev = photos[k - 1];
      const near = prev && (it.date - prev.date) <= 180000 && ham(it.hash, prev.hash) <= 12 && !(it.hash[0] === 0 && it.hash[1] === 0);
      if (near) {
        if (!cur) { cur = ++gid; prev.group = cur; }
        it.group = cur;
      } else cur = null;
    }
    // 3. dokładne duplikaty w dowolnym czasie (ten sam obraz zapisany kilka razy)
    const byHash = new Map();
    for (const it of photos) {
      if (it.hash[0] === 0 && it.hash[1] === 0) continue;
      const key = it.hash[0] + ':' + it.hash[1] + ':' + (it.w / it.h).toFixed(2);
      const first = byHash.get(key);
      if (!first) { byHash.set(key, it); continue; }
      if (first.group && it.group) continue;
      const g = first.group || it.group || ++gid;
      first.group = g; it.group = g;
    }
    // najlepsze w grupie = najostrzejsze (przy remisie jaśniejsze)
    const groups = new Map();
    for (const it of photos) if (it.group) { if (!groups.has(it.group)) groups.set(it.group, []); groups.get(it.group).push(it); }
    for (const list of groups.values()) {
      if (list.length < 2) { list[0].group = null; continue; }
      let best = list[0];
      for (const it of list) if (it.sharp > best.sharp || (it.sharp === best.sharp && it.bright > best.bright)) best = it;
      for (const it of list) { it.cat = 'series'; it.best = it === best; }
    }
    // 4. nieudane (spośród reszty)
    for (const it of items) if (!it.cat && isFailed(it)) it.cat = 'failed';
  }

  /* ================= Stan i zaznaczenia ================= */
  function setItems(items, meta, fresh) {
    for (const it of state.items) if (it.url) URL.revokeObjectURL(it.url);
    for (const it of items) { if (!it.date) it.date = parseD(it.d); it.url = null; }
    state.items = items;
    state.loadedAt = meta ? meta.loadedAt : null;
    state.selected = new Set();
    if (fresh || !loadSel()) state.selected = proposals(items);
    saveSel();
    renderHome();
  }
  const key = it => it.d + '_' + it.i;
  const isProposed = it => it.cat === 'screens' || it.cat === 'failed' || (it.cat === 'series' && !it.best);
  // propozycje do usunięcia, bez zdjęć, które wcześniej świadomie zostawiłeś
  function proposals(items) {
    let kept;
    try { kept = new Set(JSON.parse(localStorage.getItem('fr.kept') || '[]')); } catch { kept = new Set(); }
    return new Set(items.filter(it => isProposed(it) && !kept.has(it.d)).map(key));
  }
  function saveSel() { try { localStorage.setItem('fr.sel', JSON.stringify([...state.selected])); } catch { } }
  function loadSel() {
    try {
      const raw = localStorage.getItem('fr.sel');
      if (!raw) return false;
      const valid = new Set(state.items.map(key));
      state.selected = new Set(JSON.parse(raw).filter(k => valid.has(k)));
      return true;
    } catch { return false; }
  }
  function urlOf(it) { if (!it.url) it.url = URL.createObjectURL(it.blob); return it.url; }

  /* ================= Ekran główny ================= */
  function renderHome() {
    const has = state.items.length > 0;
    $('#empty').hidden = has;
    $('#dash').hidden = !has;
    $('#hero').classList.toggle('compact', has);
    if (!has) { updateDock(); return; }

    $('#sum-count').textContent = nf(state.items.length);
    $('#sum-sub').textContent = photosWord(state.items.length) + ' · wczytane ' + (state.loadedAt ? fmtDate(new Date(state.loadedAt), true) : '');

    const box = $('#cats');
    box.textContent = '';
    for (const id of ['screens', 'series', 'failed', 'all']) {
      const list = id === 'all' ? state.items : state.items.filter(it => it.cat === id);
      const sel = list.filter(it => state.selected.has(key(it))).length;
      const card = document.createElement('button');
      card.className = 'cat' + (list.length ? '' : ' is-empty');
      card.dataset.cat = id;
      const mosaic = document.createElement('div');
      mosaic.className = 'mosaic';
      const sample = (id === 'series' ? list.filter(it => !it.best) : list).slice(-4).reverse();
      for (let k = 0; k < 4; k++) {
        const cell = document.createElement('div');
        if (sample[k]) { const im = new Image(); im.decoding = 'async'; im.alt = ''; im.src = urlOf(sample[k]); cell.append(im); }
        mosaic.append(cell);
      }
      const txt = document.createElement('div');
      txt.className = 'cat-txt';
      const c = CATS[id];
      let line;
      if (id === 'all') line = 'zaznaczonych łącznie: ' + nf(state.selected.size);
      else if (!list.length) line = 'nic nie znaleziono';
      else line = nf(sel) + ' z ' + nf(list.length) + ' do usunięcia';
      txt.innerHTML = '<span class="cat-name"></span><span class="cat-desc"></span><span class="cat-line"></span>';
      txt.querySelector('.cat-name').textContent = c.name;
      txt.querySelector('.cat-desc').textContent = c.desc;
      txt.querySelector('.cat-line').textContent = line;
      const num = document.createElement('div');
      num.className = 'cat-num';
      num.textContent = id === 'all' ? '' : nf(list.length);
      card.append(mosaic, txt, num);
      box.append(card);
    }
    updateDock();
  }

  $('#cats').addEventListener('click', e => {
    const c = e.target.closest('.cat');
    if (!c || c.classList.contains('is-empty')) return;
    openCat(c.dataset.cat);
  });

  /* ================= Widok kategorii ================= */
  function go(name) {
    state.view = name;
    $$('.view').forEach(v => v.classList.toggle('is-active', v.id === 'view-' + name));
    window.scrollTo(0, 0);
    if (name === 'home') renderHome();
    updateDock();
  }
  document.addEventListener('click', e => {
    const t = e.target.closest('[data-go]');
    if (t) go(t.dataset.go);
  });

  function catList(id) { return id === 'all' ? state.items : state.items.filter(it => it.cat === id); }

  function openCat(id) {
    state.cat = id;
    const c = CATS[id];
    $('#cat-title').textContent = c.name;
    $('#cat-hint').textContent = c.hint;
    const grid = $('#cat-grid');
    grid.textContent = '';
    const list = catList(id);
    const frag = document.createDocumentFragment();

    if (id === 'series') {
      const groups = new Map();
      for (const it of list) { if (!groups.has(it.group)) groups.set(it.group, []); groups.get(it.group).push(it); }
      const arr = [...groups.values()].reverse();
      for (const g of arr) {
        const head = document.createElement('div');
        head.className = 'month';
        head.innerHTML = '<h4></h4><span></span>';
        head.querySelector('h4').textContent = fmtDate(g[0].date, true);
        head.querySelector('span').textContent = g.length + ' ' + photosWord(g.length);
        const tiles = document.createElement('div');
        tiles.className = 'tiles';
        for (const it of g) tiles.append(tile(it));
        frag.append(head, tiles);
      }
    } else {
      // najnowsze na górze, grupowane po miesiącach
      let curKey = null, tiles = null;
      for (let k = list.length - 1; k >= 0; k--) {
        const it = list[k];
        const mk = it.date.getFullYear() + '-' + it.date.getMonth();
        if (mk !== curKey) {
          curKey = mk;
          const head = document.createElement('div');
          head.className = 'month';
          head.innerHTML = '<h4></h4>';
          head.querySelector('h4').textContent = MONTHS[it.date.getMonth()] + ' ' + it.date.getFullYear();
          tiles = document.createElement('div');
          tiles.className = 'tiles';
          frag.append(head, tiles);
        }
        tiles.append(tile(it));
      }
    }
    grid.append(frag);
    lazyLoad();
    updateCatSub();
    go('cat');
  }

  function tile(it) {
    const t = document.createElement('div');
    t.className = 'tile' + (state.selected.has(key(it)) ? ' sel' : '') + (it.best ? ' best' : '');
    t.dataset.k = key(it);
    const img = document.createElement('img');
    img.alt = '';
    img.decoding = 'async';
    t.append(img);
    if (it.best) { const b = document.createElement('span'); b.className = 'keep'; b.textContent = 'Najlepsze'; t.append(b); }
    const chk = document.createElement('span');
    chk.className = 'chk';
    chk.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    t.append(chk);
    return t;
  }

  // ładowanie miniatur dopiero gdy są blisko ekranu (tysiące zdjęć bez zamulania)
  let io;
  function lazyLoad() {
    if (io) io.disconnect();
    const byKey = new Map(state.items.map(it => [key(it), it]));
    io = new IntersectionObserver(entries => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        const t = en.target;
        const it = byKey.get(t.dataset.k);
        const img = t.querySelector('img');
        if (it && !img.src) {
          img.addEventListener('load', () => img.classList.add('in'), { once: true });
          img.src = urlOf(it);
        }
        io.unobserve(t);
      }
    }, { rootMargin: '900px 0px' });
    $$('#cat-grid .tile').forEach(t => io.observe(t));
  }

  function updateCatSub() {
    const list = catList(state.cat);
    const sel = list.filter(it => state.selected.has(key(it))).length;
    $('#cat-sub').textContent = nf(list.length) + ' ' + photosWord(list.length) + ' · ' + nf(sel) + ' do usunięcia';
  }

  // stuknięcie = zaznacz/odznacz, przytrzymanie = powiększenie
  let pressTimer = null, pressed = null, longFired = false, startXY = null;
  const grid = $('#cat-grid');
  grid.addEventListener('pointerdown', e => {
    const t = e.target.closest('.tile');
    if (!t) return;
    pressed = t; longFired = false; startXY = [e.clientX, e.clientY];
    pressTimer = setTimeout(() => { longFired = true; openViewer(t.dataset.k); }, 420);
  });
  grid.addEventListener('pointermove', e => {
    if (!startXY) return;
    if (Math.abs(e.clientX - startXY[0]) > 10 || Math.abs(e.clientY - startXY[1]) > 10) { clearTimeout(pressTimer); pressed = null; }
  });
  const cancelPress = () => { clearTimeout(pressTimer); };
  grid.addEventListener('pointerup', cancelPress);
  grid.addEventListener('pointercancel', () => { clearTimeout(pressTimer); pressed = null; });
  grid.addEventListener('contextmenu', e => e.preventDefault());
  grid.addEventListener('click', e => {
    const t = e.target.closest('.tile');
    if (!t || longFired || t !== pressed) { longFired = false; return; }
    const k = t.dataset.k;
    if (state.selected.has(k)) state.selected.delete(k); else state.selected.add(k);
    t.classList.toggle('sel', state.selected.has(k));
    saveSel();
    updateCatSub();
    updateDock();
  });

  $('#btn-toggle-all').addEventListener('click', () => {
    const list = catList(state.cat).filter(it => state.cat !== 'series' || !it.best);
    const allSel = list.every(it => state.selected.has(key(it)));
    for (const it of list) { if (allSel) state.selected.delete(key(it)); else state.selected.add(key(it)); }
    $$('#cat-grid .tile').forEach(t => t.classList.toggle('sel', state.selected.has(t.dataset.k)));
    saveSel(); updateCatSub(); updateDock();
    toast(allSel ? 'Odznaczono wszystkie' : 'Zaznaczono wszystkie', 1800);
  });

  /* ================= Podgląd ================= */
  function openViewer(k) {
    const it = state.items.find(x => key(x) === k);
    if (!it) return;
    $('#viewer-img').src = urlOf(it);
    $('#viewer-meta').textContent = fmtDate(it.date, true) + (state.selected.has(k) ? ' · do usunięcia' : ' · zostaje');
    $('#viewer').hidden = false;
  }
  $('#viewer').addEventListener('click', () => { $('#viewer').hidden = true; });

  /* ================= Pasek usuwania ================= */
  function updateDock() {
    const n = state.selected.size;
    $('#sel-count').textContent = nf(n);
    $('#sel-label').textContent = 'do usunięcia';
    $('#btn-delete').disabled = n === 0;
    const show = state.items.length > 0 && (state.view === 'home' || state.view === 'cat');
    $('#dock').classList.toggle('show', show);
    document.body.classList.toggle('has-dock', show);
  }

  $('#btn-delete').addEventListener('click', async () => {
    const chosen = state.items.filter(it => state.selected.has(key(it)));
    if (!chosen.length) return;
    const ok = await ask('Usunąć ' + nf(chosen.length) + ' ' + photosWord(chosen.length) + '?',
      'Otworzą się Skróty, a iOS poprosi o jedno potwierdzenie. Zdjęcia znikną z galerii i z iCloud. Przez 30 dni będą jeszcze w albumie „Ostatnio usunięte”.', 'Usuń', 'Anuluj');
    if (!ok) return;
    state.pending = chosen.map(key);
    try { localStorage.setItem('fr.pending', JSON.stringify(state.pending)); } catch { }
    runShortcut(SC_RUN, { lista: chosen.map(it => ({ i: it.i, d: it.d })) });
  });

  // po powrocie ze Skrótów pytamy, czy iOS faktycznie usunął
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    let pending = state.pending;
    if (!pending) { try { pending = JSON.parse(localStorage.getItem('fr.pending') || 'null'); } catch { } }
    if (!pending || !pending.length) return;
    setTimeout(async () => {
      const ok = await ask('Zdjęcia usunięte?', 'Stuknij „Tak”, jeśli potwierdziłeś usuwanie w iOS. Jeśli skrót coś zgłosił albo anulowałeś, stuknij „Nie”.', 'Tak, usunięte', 'Nie');
      state.pending = null;
      localStorage.removeItem('fr.pending');
      if (ok) await applyDeleted(new Set(pending));
    }, 350);
  });

  async function applyDeleted(gone) {
    // Pozostałe zdjęcia przesuwają się w kolejności – przeliczamy numery tak, jak zobaczy je skrót.
    const removedIdx = state.items.filter(it => gone.has(key(it))).map(it => it.i).sort((a, b) => a - b);
    const left = state.items.filter(it => !gone.has(key(it)));
    let p = 0;
    for (const it of left) {
      while (p < removedIdx.length && removedIdx[p] < it.i) p++;
      it.i = it.i - p;
    }
    for (const it of state.items) if (gone.has(key(it)) && it.url) URL.revokeObjectURL(it.url);
    classify(left);
    const meta = { loadedAt: state.loadedAt, count: left.length };
    await DB.replaceItems(left, meta);
    state.items = left;
    state.selected = proposals(left);
    saveSel();
    go('home');
    toast('Usunięto ' + nf(gone.size) + ' ' + photosWord(gone.size) + '. Opróżnij jeszcze „Ostatnio usunięte” w Zdjęciach.', 6000);
  }

  // zapamiętujemy zdjęcia, które użytkownik świadomie odznaczył w kategoriach
  function rememberKept() {
    const kept = new Set(JSON.parse(localStorage.getItem('fr.kept') || '[]'));
    for (const it of state.items) {
      if (isProposed(it) && !state.selected.has(key(it))) kept.add(it.d);
    }
    try { localStorage.setItem('fr.kept', JSON.stringify([...kept])); } catch { }
  }
  $('#btn-delete').addEventListener('click', rememberKept, true);

  /* ================= Okno pytania ================= */
  function ask(title, text, yes, no) {
    return new Promise(res => {
      $('#sheet-title').textContent = title;
      $('#sheet-text').textContent = text;
      $('#sheet-yes span').textContent = yes || 'Tak';
      const noBtn = $('#sheet-no');
      noBtn.textContent = no || '';
      noBtn.hidden = !no;
      $('#sheet').hidden = false;
      const done = v => { $('#sheet').hidden = true; $('#sheet-yes').onclick = null; noBtn.onclick = null; res(v); };
      $('#sheet-yes').onclick = () => done(true);
      noBtn.onclick = () => done(false);
    });
  }

  /* ================= Złoty pył w tle ================= */
  (function dust() {
    const cv = $('#dust');
    const ctx = cv.getContext('2d');
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let W, H, parts = [], raf = null;
    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = cv.clientWidth; H = cv.clientHeight;
      cv.width = W * dpr; cv.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    function spawn(initial) {
      return { x: Math.random() * W, y: initial ? Math.random() * H : H + 10, r: Math.random() * 1.3 + 0.3, vy: -(Math.random() * 0.18 + 0.04), vx: (Math.random() - 0.5) * 0.08, a: Math.random() * 0.55 + 0.15, tw: Math.random() * 6.28, ts: Math.random() * 0.02 + 0.006 };
    }
    function frame() {
      ctx.clearRect(0, 0, W, H);
      for (const p of parts) {
        p.x += p.vx; p.y += p.vy; p.tw += p.ts;
        if (p.y < -10) Object.assign(p, spawn(false));
        ctx.beginPath();
        ctx.fillStyle = 'rgba(232,192,104,' + (p.a * (0.55 + 0.45 * Math.sin(p.tw))).toFixed(3) + ')';
        ctx.arc(p.x, p.y, p.r, 0, 6.2832);
        ctx.fill();
      }
      raf = requestAnimationFrame(frame);
    }
    resize();
    parts = Array.from({ length: Math.round(Math.min(70, W * H / 9000)) }, () => spawn(true));
    window.addEventListener('resize', resize);
    if (reduce) { frame(); cancelAnimationFrame(raf); return; }
    frame();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { cancelAnimationFrame(raf); raf = null; } else if (!raf) frame();
    });
  })();

  /* ================= Start ================= */
  $('#ver').textContent = VERSION;
  (async () => {
    try {
      const { items, meta } = await DB.loadAll();
      if (items.length) {
        items.sort((a, b) => a.i - b.i);
        setItems(items, meta, false);
      } else renderHome();
    } catch { renderHome(); }
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => { });
  })();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
})();
