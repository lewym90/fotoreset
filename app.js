/* Foto Reset – etap 1: test połączenia apka ↔ skróty. Wszystko lokalnie w telefonie. */
(function () {
  'use strict';

  const VERSION = '0.1.0';
  const SC_EXPORT = 'Foto Reset Paczka';
  const SC_RUN = 'Foto Reset Wykonaj';
  const OD_DEFAULT = '2000-01-01T00:00:00';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

  const MONTHS = ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'];
  const MONTHS_GEN = ['sty', 'lut', 'mar', 'kwi', 'maj', 'cze', 'lip', 'sie', 'wrz', 'paź', 'lis', 'gru'];

  const state = {
    batch: null,        // { od, items: [{i,d,w,h,date,url}] }
    selected: new Set() // indeksy i
  };

  /* ---------- Pamięć lokalna (tylko w telefonie) ---------- */
  const store = {
    get(k, def) { try { const v = localStorage.getItem('fr.' + k); return v == null ? def : JSON.parse(v); } catch { return def; } },
    set(k, v) { try { localStorage.setItem('fr.' + k, JSON.stringify(v)); } catch { /* brak miejsca – bez znaczenia */ } }
  };

  /* ---------- Widoki ---------- */
  function go(name) {
    $$('.view').forEach(v => v.classList.toggle('is-active', v.id === 'view-' + name));
    window.scrollTo(0, 0);
    $('#dock').classList.toggle('show', name === 'batch' && !!state.batch);
  }
  document.addEventListener('click', e => {
    const t = e.target.closest('[data-go]');
    if (t) go(t.dataset.go);
  });

  /* ---------- Toast + loader ---------- */
  let toastTimer;
  function toast(msg, ms = 3200) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }
  function loader(on, text) {
    $('#loader').hidden = !on;
    if (text) $('#loader-text').textContent = text;
  }

  /* ---------- Uruchamianie skrótów ---------- */
  function runShortcut(name, payload) {
    const url = 'shortcuts://run-shortcut?name=' + encodeURIComponent(name) +
      '&input=text&text=' + encodeURIComponent(JSON.stringify(payload));
    window.location.href = url;
  }

  $('#btn-export').addEventListener('click', () => {
    store.set('od', OD_DEFAULT);
    toast('Otwieram Skróty… Po powiadomieniu wróć tutaj.', 4200);
    setTimeout(() => runShortcut(SC_EXPORT, { od: OD_DEFAULT }), 350);
  });

  /* ---------- Nazwy plików z paczki ---------- */
  // Oczekiwany wzór: [indeks]_[yyyyMMdd-HHmmss]_[szer]x[wys](.jpg)
  function parseName(full) {
    const base = full.split('/').pop().replace(/\.(jpe?g|heic|png)$/i, '');
    const m = base.match(/^\s*(\d+)\s*_\s*(\d{8}-\d{6})\s*_(.*)$/);
    if (!m) return null;
    const i = parseInt(m[1], 10);
    const d = m[2];
    const dims = m[3].split(/x/i);
    const num = s => { const n = parseInt(String(s || '').replace(/\D/g, ''), 10); return Number.isFinite(n) ? n : 0; };
    const w = num(dims[0]), h = num(dims[1]);
    const date = new Date(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8), +d.slice(9, 11), +d.slice(11, 13), +d.slice(13, 15));
    if (isNaN(date)) return null;
    return { i, d, w, h, date };
  }

  function fmtDate(dt, withTime) {
    const s = dt.getDate() + ' ' + MONTHS_GEN[dt.getMonth()] + ' ' + dt.getFullYear();
    if (!withTime) return s;
    return s + ', ' + String(dt.getHours()).padStart(2, '0') + ':' + String(dt.getMinutes()).padStart(2, '0');
  }

  /* ---------- Wczytywanie paczki ---------- */
  $('#file-zip').addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    loader(true, 'Otwieram paczkę…');
    $('#aperture').classList.add('busy');
    const t0 = performance.now();
    try {
      const entries = await window.FRZip.readZip(file);
      const items = [];
      const bad = [];
      for (const en of entries) {
        const meta = parseName(en.name);
        if (!meta) { bad.push(en.name); continue; }
        meta.url = URL.createObjectURL(new Blob([en.data], { type: 'image/jpeg' }));
        items.push(meta);
      }
      items.sort((a, b) => a.i - b.i);
      if (state.batch) state.batch.items.forEach(it => URL.revokeObjectURL(it.url));
      state.batch = { od: store.get('od', OD_DEFAULT), items, bad, total: entries.length, ms: performance.now() - t0, fileSize: file.size };
      state.selected.clear();
      renderBatch();
      go('batch');
    } catch (err) {
      toast(err.message || 'Nie udało się otworzyć paczki.', 5000);
    } finally {
      loader(false);
      $('#aperture').classList.remove('busy');
    }
  });

  /* ---------- Siatka ---------- */
  function renderBatch() {
    const b = state.batch;
    const items = b.items;
    const sub = $('#batch-sub');
    if (items.length) {
      sub.textContent = items.length + ' zdjęć · ' + fmtDate(items[0].date) + ' – ' + fmtDate(items[items.length - 1].date);
    } else {
      sub.textContent = 'brak zdjęć';
    }

    // diagnostyka – pokazuje dokładnie, co przyszło ze skrótu
    const diag = $('#diag');
    const lines = [];
    const seq = items.every((it, k) => k === 0 || it.i === items[k - 1].i + 1);
    const sorted = items.every((it, k) => k === 0 || it.date >= items[k - 1].date);
    const firstIdx = items.length ? items[0].i : null;
    if (b.bad.length) {
      lines.push('<b>Uwaga:</b> ' + b.bad.length + ' z ' + b.total + ' plików ma nazwę w innym formacie niż oczekiwany. Przykład: <code>' + esc(b.bad[0]) + '</code>. Sprawdź akcję „Ustaw nazwę” w skrócie Paczka.');
    }
    if (items.length && (!seq || firstIdx !== 1)) {
      lines.push('<b>Uwaga:</b> numeracja zdjęć nie idzie po kolei od 1. Sprawdź, czy w nazwie jest zmienna „Indeks powtórzenia”.');
    }
    if (items.length && !sorted) {
      lines.push('<b>Uwaga:</b> zdjęcia nie są ułożone od najstarszego. Sprawdź sortowanie w „Znajdź zdjęcia”.');
    }
    if (items.length && items.some(it => !it.w || !it.h)) {
      lines.push('<b>Uwaga:</b> część zdjęć nie ma wymiarów w nazwie. Sprawdź zmienne Szer i Wys.');
    }
    if (lines.length) {
      diag.className = 'diag';
      diag.innerHTML = lines.join('<br><br>');
    } else if (items.length) {
      diag.className = 'diag ok';
      diag.innerHTML = '<b>Paczka poprawna.</b> ' + items.length + ' zdjęć, ' + (b.fileSize / 1048576).toFixed(1).replace('.', ',') + ' MB, otwarta w ' + (b.ms / 1000).toFixed(1).replace('.', ',') + ' s.';
    }
    diag.hidden = !(lines.length || items.length);

    // miesiące
    const grid = $('#grid');
    grid.textContent = '';
    let curKey = null, tiles = null, countEl = null, monthCount = 0;
    const frag = document.createDocumentFragment();
    for (const it of items) {
      const key = it.date.getFullYear() + '-' + it.date.getMonth();
      if (key !== curKey) {
        if (countEl) countEl.textContent = monthCount + ' zdj.';
        curKey = key; monthCount = 0;
        const head = document.createElement('div');
        head.className = 'month';
        head.innerHTML = '<h4>' + MONTHS[it.date.getMonth()] + ' ' + it.date.getFullYear() + '</h4><span></span>';
        countEl = head.querySelector('span');
        tiles = document.createElement('div');
        tiles.className = 'tiles';
        frag.append(head, tiles);
      }
      monthCount++;
      const tile = document.createElement('div');
      tile.className = 'tile';
      tile.dataset.i = it.i;
      tile.setAttribute('role', 'button');
      tile.setAttribute('aria-label', 'Zdjęcie ' + it.i + ', ' + fmtDate(it.date, true));
      const img = new Image();
      img.decoding = 'async';
      img.loading = 'lazy';
      img.alt = '';
      img.addEventListener('load', () => img.classList.add('in'), { once: true });
      img.src = it.url;
      const idx = document.createElement('span');
      idx.className = 'idx';
      idx.textContent = it.i;
      const chk = document.createElement('span');
      chk.className = 'chk';
      chk.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
      tile.append(img, idx, chk);
      tiles.append(tile);
    }
    if (countEl) countEl.textContent = monthCount + ' zdj.';
    grid.append(frag);
    updateDock();
  }

  $('#grid').addEventListener('click', e => {
    const tile = e.target.closest('.tile');
    if (!tile) return;
    const i = +tile.dataset.i;
    if (state.selected.has(i)) state.selected.delete(i);
    else state.selected.add(i);
    tile.classList.toggle('sel', state.selected.has(i));
    updateDock();
  });

  function plural(n) {
    if (n === 1) return 'zaznaczone';
    const d = n % 10, dd = n % 100;
    return (d >= 2 && d <= 4 && !(dd >= 12 && dd <= 14)) ? 'zaznaczone' : 'zaznaczonych';
  }

  function updateDock() {
    const n = state.selected.size;
    $('#sel-count').textContent = n;
    $('#sel-label').textContent = plural(n);
    $('#btn-check').disabled = n === 0;
    $('#dock').classList.toggle('show', !!state.batch && $('#view-batch').classList.contains('is-active'));
  }

  $('#btn-check').addEventListener('click', () => {
    const b = state.batch;
    if (!b || !state.selected.size) return;
    const lista = b.items
      .filter(it => state.selected.has(it.i))
      .map(it => ({ i: it.i, d: it.d }));
    toast('Skrót pokaże ' + lista.length + ' ' + (lista.length === 1 ? 'zdjęcie' : 'zdjęć') + '. Porównaj je z zaznaczonymi.', 4200);
    setTimeout(() => runShortcut(SC_RUN, { od: b.od, lista }), 350);
  });

  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /* ---------- Złoty pył w tle ---------- */
  (function dust() {
    const cv = $('#dust');
    const ctx = cv.getContext('2d');
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let W, H, dpr, parts = [], raf = null;
    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = cv.clientWidth; H = cv.clientHeight;
      cv.width = W * dpr; cv.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    function spawn(initial) {
      return {
        x: Math.random() * W,
        y: initial ? Math.random() * H : H + 10,
        r: Math.random() * 1.3 + 0.3,
        vy: -(Math.random() * 0.18 + 0.04),
        vx: (Math.random() - 0.5) * 0.08,
        a: Math.random() * 0.55 + 0.15,
        tw: Math.random() * Math.PI * 2,
        ts: Math.random() * 0.02 + 0.006
      };
    }
    function frame() {
      ctx.clearRect(0, 0, W, H);
      for (const p of parts) {
        p.x += p.vx; p.y += p.vy; p.tw += p.ts;
        if (p.y < -10) Object.assign(p, spawn(false));
        const a = p.a * (0.55 + 0.45 * Math.sin(p.tw));
        ctx.beginPath();
        ctx.fillStyle = 'rgba(232,192,104,' + a.toFixed(3) + ')';
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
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
      if (document.hidden) { cancelAnimationFrame(raf); raf = null; }
      else if (!raf) frame();
    });
  })();

  /* ---------- Start ---------- */
  $('#ver').textContent = VERSION;
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
