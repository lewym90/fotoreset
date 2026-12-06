/* Foto Reset – czytnik ZIP działający w całości w telefonie (bez bibliotek, bez sieci). */
(function () {
  'use strict';

  const SIG_EOCD = 0x06054b50;
  const SIG_CEN = 0x02014b50;
  const SIG_LOC = 0x04034b50;

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('Ta wersja iOS nie umie rozpakować paczki. Zaktualizuj system.');
    }
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  function findEOCD(view) {
    const min = Math.max(0, view.byteLength - 65557);
    for (let i = view.byteLength - 22; i >= min; i--) {
      if (view.getUint32(i, true) === SIG_EOCD) return i;
    }
    return -1;
  }

  /** Zwraca listę { name, data: Uint8Array } dla plików w archiwum. */
  async function readZip(file) {
    const buf = await file.arrayBuffer();
    const view = new DataView(buf);
    const eocd = findEOCD(view);
    if (eocd < 0) throw new Error('To nie jest prawidłowy plik ZIP.');

    let count = view.getUint16(eocd + 10, true);
    let cdOffset = view.getUint32(eocd + 16, true);

    // ZIP64 (bardzo duże paczki)
    if (cdOffset === 0xffffffff || count === 0xffff) {
      const locPos = eocd - 20;
      if (locPos >= 0 && view.getUint32(locPos, true) === 0x07064b50) {
        const z64 = Number(view.getBigUint64(locPos + 8, true));
        count = Number(view.getBigUint64(z64 + 32, true));
        cdOffset = Number(view.getBigUint64(z64 + 48, true));
      }
    }

    const dec = new TextDecoder('utf-8');
    const out = [];
    let p = cdOffset;
    for (let n = 0; n < count; n++) {
      if (view.getUint32(p, true) !== SIG_CEN) throw new Error('Uszkodzony katalog w ZIP.');
      const flags = view.getUint16(p + 8, true);
      const method = view.getUint16(p + 10, true);
      let csize = view.getUint32(p + 20, true);
      let usize = view.getUint32(p + 24, true);
      const nlen = view.getUint16(p + 28, true);
      const elen = view.getUint16(p + 30, true);
      const clen = view.getUint16(p + 32, true);
      let loc = view.getUint32(p + 42, true);
      const nameBytes = new Uint8Array(buf, p + 46, nlen);
      const name = (flags & 0x800) ? dec.decode(nameBytes) : dec.decode(nameBytes);

      // rozszerzenie ZIP64 w polu extra
      if (csize === 0xffffffff || usize === 0xffffffff || loc === 0xffffffff) {
        let e = p + 46 + nlen;
        const end = e + elen;
        while (e < end) {
          const id = view.getUint16(e, true);
          const sz = view.getUint16(e + 2, true);
          if (id === 0x0001) {
            let q = e + 4;
            if (usize === 0xffffffff) { usize = Number(view.getBigUint64(q, true)); q += 8; }
            if (csize === 0xffffffff) { csize = Number(view.getBigUint64(q, true)); q += 8; }
            if (loc === 0xffffffff) { loc = Number(view.getBigUint64(q, true)); }
          }
          e += 4 + sz;
        }
      }
      p += 46 + nlen + elen + clen;

      if (name.endsWith('/') || name.includes('__MACOSX') || /(^|\/)\./.test(name)) continue;
      if (view.getUint32(loc, true) !== SIG_LOC) throw new Error('Uszkodzony plik w ZIP: ' + name);
      const lnl = view.getUint16(loc + 26, true);
      const lel = view.getUint16(loc + 28, true);
      const start = loc + 30 + lnl + lel;
      const raw = new Uint8Array(buf, start, csize);

      let data;
      if (method === 0) data = raw;
      else if (method === 8) data = await inflateRaw(raw);
      else throw new Error('Nieobsługiwana kompresja w pliku ' + name);
      out.push({ name, data });
    }
    return out;
  }

  window.FRZip = { readZip };
})();
