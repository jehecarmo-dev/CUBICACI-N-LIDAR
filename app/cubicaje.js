/* =========================================================================
   Motor de cubicación de volquetas a partir de escaneos SiteScape (iPhone LiDAR)
   - Lee la carpeta exportada (capture.json + Cloud.log)
   - Detecta piso, paredes, borde superior, compuerta y frente
   - Calcula la capacidad a ras (llenado plano, sin colmo)
   - Tractomula de doble volco: separa los dos volcos de un mismo escaneo (splitDual)
   - Tabla de aforo (distancia al borde → volumen)
   ========================================================================= */
(function (global) {
  'use strict';

  // ---------------------------------------------------------------- utilidades
  function percentile(arr, q) {
    if (!arr.length) return NaN;
    const a = Float64Array.from(arr).sort();
    const i = Math.min(a.length - 1, Math.max(0, Math.floor(q * (a.length - 1))));
    return a[i];
  }
  function median(arr) { return percentile(arr, 0.5); }
  function mad(arr, m) { return median(arr.map(v => Math.abs(v - m))); }

  // Generador pseudoaleatorio determinista (resultados reproducibles)
  function rng(seed) {
    let s = seed >>> 0;
    return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }

  // Mínimos cuadrados para z = c0 + c1*x + c2*y  (xs, ys, zs arrays)
  function fitPlane3(xs, ys, zs) {
    let n = xs.length, sx = 0, sy = 0, sz = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0;
    for (let i = 0; i < n; i++) {
      const x = xs[i], y = ys[i], z = zs[i];
      sx += x; sy += y; sz += z; sxx += x * x; syy += y * y; sxy += x * y; sxz += x * z; syz += y * z;
    }
    const A = [[n, sx, sy], [sx, sxx, sxy], [sy, sxy, syy]], b = [sz, sxz, syz];
    return solve3(A, b);
  }
  // Mínimos cuadrados para z = c0 + c1*x
  function fitLine(xs, zs) {
    let n = xs.length, sx = 0, sz = 0, sxx = 0, sxz = 0;
    for (let i = 0; i < n; i++) { sx += xs[i]; sz += zs[i]; sxx += xs[i] * xs[i]; sxz += xs[i] * zs[i]; }
    const d = n * sxx - sx * sx;
    if (Math.abs(d) < 1e-12) return [sz / n, 0];
    const c1 = (n * sxz - sx * sz) / d;
    return [(sz - c1 * sx) / n, c1];
  }
  function solve3(A, b) {
    const m = A.map((r, i) => [...r, b[i]]);
    for (let c = 0; c < 3; c++) {
      let p = c; for (let r = c + 1; r < 3; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
      [m[c], m[p]] = [m[p], m[c]];
      if (Math.abs(m[c][c]) < 1e-12) return [0, 0, 0];
      for (let r = 0; r < 3; r++) if (r !== c) {
        const f = m[r][c] / m[c][c];
        for (let k = c; k < 4; k++) m[r][k] -= f * m[c][k];
      }
    }
    return [m[0][3] / m[0][0], m[1][3] / m[1][1], m[2][3] / m[2][2]];
  }
  // Ajuste robusto de línea z = c0 + c1*x (descarta atípicos iterativamente)
  function robustLine(xs, zs, minTol) {
    let idx = xs.map((_, i) => i), c = [median(zs), 0];
    for (let it = 0; it < 6; it++) {
      c = fitLine(idx.map(i => xs[i]), idx.map(i => zs[i]));
      const res = xs.map((x, i) => zs[i] - (c[0] + c[1] * x));
      const s = Math.max(minTol, 2.5 * 1.4826 * mad(idx.map(i => res[i]), 0));
      const nidx = xs.map((_, i) => i).filter(i => Math.abs(res[i]) <= s);
      if (nidx.length < 3 || nidx.length === idx.length) { if (nidx.length >= 3) idx = nidx; break; }
      idx = nidx;
    }
    return c;
  }

  // ---------------------------------------------------------------- lectura
  /** Lee Cloud.log (formato "floatposition" de SiteScape).
   *  Bloques: [uint64 tamaño][36 bytes encabezado (n en +12)][n*float4 xyzw][n*rgba][n*conf] */
  function readCloudLog(buf) {
    const dv = new DataView(buf), len = buf.byteLength;
    const chunks = []; let total = 0, pos = 1024;
    while (pos + 8 <= len) {
      const size = Number(dv.getBigUint64(pos, true));
      if (size === 0) { pos += 8; continue; }
      const start = pos + 8;
      if (start + size > len) break;
      const n = dv.getUint32(start + 12, true);
      if (36 + 21 * n === size) { chunks.push({ off: start + 36, n }); total += n; }
      pos = start + size;
    }
    const xyz = new Float32Array(total * 3), rgb = new Uint8Array(total * 3);
    let k = 0;
    for (const c of chunks) {
      const f = new Float32Array(buf.slice(c.off, c.off + c.n * 16));
      const col = new Uint8Array(buf, c.off + c.n * 16, c.n * 4);
      for (let i = 0; i < c.n; i++) {
        const x = f[4 * i], y = f[4 * i + 1], z = f[4 * i + 2];
        if ((x === 0 && y === 0 && z === 0) || !isFinite(x) || !isFinite(y) || !isFinite(z)) continue;
        xyz[3 * k] = x; xyz[3 * k + 1] = y; xyz[3 * k + 2] = z;
        rgb[3 * k] = col[4 * i]; rgb[3 * k + 1] = col[4 * i + 1]; rgb[3 * k + 2] = col[4 * i + 2];
        k++;
      }
    }
    if (!k) throw new Error('No se encontraron puntos en el archivo de nube.');
    return { xyz: xyz.subarray(0, 3 * k), rgb: rgb.subarray(0, 3 * k), count: k, blocks: chunks.length };
  }

  // ---------------------------------------------------------------- ZIP (tabletas Android)
  /** Lector mínimo de ZIP (sin dependencias): lee solo el índice y descomprime solo lo que se pide.
   *  Métodos 0 (guardado) y 8 (deflate, con DecompressionStream). Soporta ZIP64. */
  async function zipIndex(file) {
    const ab = async (a, b) => new Uint8Array(await file.slice(a, b).arrayBuffer());
    const u16 = (u, o) => u[o] | (u[o + 1] << 8), u32 = (u, o) => (u[o] | (u[o + 1] << 8) | (u[o + 2] << 16) | (u[o + 3] << 24)) >>> 0;
    const u64 = (u, o) => u32(u, o) + u32(u, o + 4) * 4294967296;
    const tailStart = Math.max(0, file.size - 65558), tail = await ab(tailStart, file.size);
    let e = -1; for (let i = tail.length - 22; i >= 0; i--) if (u32(tail, i) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error('El archivo no es un ZIP válido.');
    let count = u16(tail, e + 10), cdSize = u32(tail, e + 12), cdOff = u32(tail, e + 16);
    if (cdOff === 0xFFFFFFFF || count === 0xFFFF) {             // ZIP64
      const l = e - 20;
      if (l >= 0 && u32(tail, l) === 0x07064b50) {
        const z = await ab(u64(tail, l + 8), u64(tail, l + 8) + 56);
        if (u32(z, 0) === 0x06064b50) { count = u64(z, 32); cdSize = u64(z, 40); cdOff = u64(z, 48); }
      }
    }
    const cd = await ab(cdOff, cdOff + cdSize), dec = new TextDecoder(), out = [];
    for (let p = 0, k = 0; k < count && p + 46 <= cd.length && u32(cd, p) === 0x02014b50; k++) {
      const method = u16(cd, p + 10), nl = u16(cd, p + 28), xl = u16(cd, p + 30), cl = u16(cd, p + 32);
      let csize = u32(cd, p + 20), size = u32(cd, p + 24), loc = u32(cd, p + 42);
      const name = dec.decode(cd.subarray(p + 46, p + 46 + nl)).replace(/\\/g, '/');   // ZIP de Windows: "carpeta\archivo"
      for (let x = p + 46 + nl, xe = x + xl; x + 4 <= xe;) {     // campo extra ZIP64
        const id = u16(cd, x), sz = u16(cd, x + 2); let q = x + 4;
        if (id === 1) {
          if (size === 0xFFFFFFFF) { size = u64(cd, q); q += 8; }
          if (csize === 0xFFFFFFFF) { csize = u64(cd, q); q += 8; }
          if (loc === 0xFFFFFFFF) { loc = u64(cd, q); }
        }
        x += 4 + sz;
      }
      p += 46 + nl + xl + cl;
      if (name.endsWith('/') || /(^|\/)__MACOSX\//.test(name) || /(^|\/)\._/.test(name)) continue;
      out.push({ name, base: name.split('/').pop(), dir: name.slice(0, name.lastIndexOf('/') + 1), method, csize, size, loc });
    }
    const read = async en => {
      const h = await ab(en.loc, en.loc + 30);
      const start = en.loc + 30 + u16(h, 26) + u16(h, 28), blob = file.slice(start, start + en.csize);
      if (en.method === 0) return new File([blob], en.base);
      if (en.method !== 8) throw new Error('El ZIP usa una compresión no compatible (método ' + en.method + ').');
      if (typeof DecompressionStream !== 'function') throw new Error('Este navegador no puede abrir ZIP. Actualiza Chrome.');
      return new File([await new Response(blob.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob()], en.base);
    };
    return { entries: out, read };
  }

  /** Archivos del escaneo dentro de un ZIP: la carpeta que tiene capture.json (aunque esté en una subcarpeta) */
  async function filesFromZip(file) {
    const z = await zipIndex(file);
    const caps = z.entries.filter(en => en.base.toLowerCase() === 'capture.json').sort((a, b) => a.dir.length - b.dir.length);
    if (!caps.length) throw new Error('El ZIP no contiene capture.json. Debe ser la exportación de SiteScape.');
    if (caps.length > 1) throw new Error('El ZIP contiene ' + caps.length + ' escaneos. Carga un ZIP por escaneo.');
    const dir = caps[0].dir, capF = await z.read(caps[0]);
    const capture = JSON.parse(await capF.text());
    const want = [cloudFileName(capture), capture.icon_file_path || 'icon.png'].map(s => (dir + s).toLowerCase());
    const files = [capF];
    for (const en of z.entries) if (want.includes(en.name.toLowerCase())) files.push(await z.read(en));
    return files;
  }

  /** Carga desde una lista de File: carpeta (webkitdirectory / selector), archivos sueltos o un ZIP */
  async function loadFromFiles(fileList) {
    let files = Array.from(fileList), zip = null;
    const isZip = f => /\.zip$/i.test(f.name) || f.type === 'application/zip' || f.type === 'application/x-zip-compressed';
    if (!files.some(f => f.name.toLowerCase() === 'capture.json') && files.some(isZip)) {
      const zips = files.filter(isZip);
      if (zips.length > 1) throw new Error('Elegiste ' + zips.length + ' ZIP. Carga un escaneo a la vez.');
      zip = zips[0]; files = await filesFromZip(zip);
    }
    const rel = f => f.webkitRelativePath || '';
    const byName = name => files.find(f => f.name.toLowerCase() === name.toLowerCase() &&
      rel(f).split('/').length <= 2) || files.find(f => f.name.toLowerCase() === name.toLowerCase());
    const capF = byName('capture.json');
    if (!capF) throw new Error(files.length === 1
      ? 'Solo elegiste "' + files[0].name + '". Elige el ZIP del escaneo, o capture.json y Cloud.log juntos (mantén presionado para elegir varios).'
      : 'No se encontró capture.json. Elige el ZIP exportado de SiteScape, o la carpeta, o los archivos capture.json y Cloud.log.');
    const capture = JSON.parse(await capF.text());
    const cloudName = cloudFileName(capture);
    const cloudF = byName(cloudName);
    if (!cloudF) throw new Error('Falta ' + cloudName + ' (la nube de puntos). Elígelo junto con capture.json, o usa el ZIP del escaneo.');
    const iconF = byName(capture.icon_file_path || 'icon.png');
    // src: archivos originales del escaneo (para guardar el ZIP del LiDAR en la carpeta de respaldo)
    return { capture, cloud: readCloudLog(await cloudF.arrayBuffer()), iconBlob: iconF || null, src: { zip, files: [capF, cloudF, iconF].filter(Boolean) } };
  }

  /** Carga desde URL (servidor local) */
  async function loadFromUrl(base) {
    if (!base.endsWith('/')) base += '/';
    const capture = await (await fetch(base + 'capture.json')).json();
    const buf = await (await fetch(base + encodeURIComponent(cloudFileName(capture)))).arrayBuffer();
    let iconBlob = null;
    try { const r = await fetch(base + (capture.icon_file_path || 'icon.png')); if (r.ok) iconBlob = await r.blob(); } catch (e) { }
    return { capture, cloud: readCloudLog(buf), iconBlob };
  }

  function cloudFileName(capture) {
    const m = (capture.models || []).find(m => m.file_format === 'floatposition');
    return m ? m.file_path : 'Cloud.log';
  }

  // ---------------------------------------------------------------- análisis
  const DEFAULTS = {
    planeMode: 'rim',        // 'rim' = paralelo al borde de las paredes laterales; 'level' = horizontal (gravedad)
    limitTailgate: false,    // limitar el llenado a la altura de la compuerta si es más baja
    cell: 0.02,              // tamaño de celda de integración (m)
    deadZone: true,          // excluir el cajón del pistón (volumen muerto)
  };

  function analyze(cloud, userOpts) {
    const opts = Object.assign({}, DEFAULTS, userOpts || {});
    const { xyz, count } = cloud;
    const R = rng(12345);
    const log = [];

    // --- 1. Piso: RANSAC sobre los puntos más bajos (eje Y = arriba en SiteScape)
    const stride = Math.max(1, Math.floor(count / 400000));
    const ysamp = []; for (let i = 0; i < count; i += stride * 4) ysamp.push(xyz[3 * i + 1]);
    const yLow = percentile(ysamp, 0.005);
    const cand = [];
    for (let i = 0; i < count; i += stride) { const y = xyz[3 * i + 1]; if (y < yLow + 0.45) cand.push(i); }
    let best = null, bestN = -1;
    for (let it = 0; it < 400; it++) {
      const p = [0, 1, 2].map(() => cand[Math.floor(R() * cand.length)]).map(i => [xyz[3 * i], xyz[3 * i + 1], xyz[3 * i + 2]]);
      const u = sub(p[1], p[0]), v = sub(p[2], p[0]);
      let n = cross(u, v); const ln = norm(n); if (ln < 1e-6) continue; n = n.map(c => c / ln);
      if (n[1] < 0) n = n.map(c => -c);
      if (n[1] < 0.9) continue; // piso con inclinación < ~25°
      const d = -dot(n, p[0]); let cnt = 0;
      for (let j = 0; j < cand.length; j += 3) { const i = cand[j]; if (Math.abs(n[0] * xyz[3 * i] + n[1] * xyz[3 * i + 1] + n[2] * xyz[3 * i + 2] + d) < 0.02) cnt++; }
      if (cnt > bestN) { bestN = cnt; best = { n, d }; }
    }
    if (!best) throw new Error('No fue posible detectar el piso de la volqueta.');
    // Refinar: y = a x + b z + c sobre inliers
    let floorC;
    for (let it = 0; it < 3; it++) {
      const xs = [], zs = [], ys = [];
      const tol = it === 0 ? 0.02 : 0.012;
      for (const i of cand) {
        const x = xyz[3 * i], y = xyz[3 * i + 1], z = xyz[3 * i + 2];
        const dist = floorC ? Math.abs(y - (floorC[0] + floorC[1] * x + floorC[2] * z)) * best.n[1]
          : Math.abs(best.n[0] * x + best.n[1] * y + best.n[2] * z + best.d);
        if (dist < tol) { xs.push(x); zs.push(z); ys.push(y); }
      }
      floorC = fitPlane3(xs, zs, ys);
    }
    let nUp = [-floorC[1], 1, -floorC[2]]; const lnU = norm(nUp); nUp = nUp.map(c => c / lnU);

    // --- 2. Marco local: h = altura sobre el piso, (a,b) en el plano del piso
    let e1 = sub([1, 0, 0], nUp.map(c => c * nUp[0])); const l1 = norm(e1); e1 = e1.map(c => c / l1);
    const e2 = cross(nUp, e1);
    // origen: centroide de candidatos de piso proyectado
    let cx = 0, cz = 0; for (const i of cand) { cx += xyz[3 * i]; cz += xyz[3 * i + 2]; } cx /= cand.length; cz /= cand.length;
    const p0 = [cx, floorC[0] + floorC[1] * cx + floorC[2] * cz, cz];
    const A = new Float32Array(count), B = new Float32Array(count), H = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const dx = xyz[3 * i] - p0[0], dy = xyz[3 * i + 1] - p0[1], dz = xyz[3 * i + 2] - p0[2];
      A[i] = dx * e1[0] + dy * e1[1] + dz * e1[2];
      B[i] = dx * e2[0] + dy * e2[1] + dz * e2[2];
      H[i] = dx * nUp[0] + dy * nUp[1] + dz * nUp[2];
    }

    // --- 3. Orientación de las paredes: ángulo que maximiza la nitidez del histograma
    const wallIdx = [];
    const st2 = Math.max(1, Math.floor(count / 250000));
    for (let i = 0; i < count; i += st2) if (H[i] > 0.25 && H[i] < 1.0) wallIdx.push(i);
    function sharp(th) {
      const c = Math.cos(th), s = Math.sin(th), bins = new Map();
      for (const i of wallIdx) { const k = Math.round((A[i] * c + B[i] * s) / 0.01); bins.set(k, (bins.get(k) || 0) + 1); }
      let sc = 0; for (const v of bins.values()) sc += v * v; return sc;
    }
    let bt = 0, bs = -1;
    for (let d = 0; d < 180; d += 1) { const th = d * Math.PI / 180, sc = sharp(th); if (sc > bs) { bs = sc; bt = th; } }
    for (let d = -1; d <= 1.0001; d += 0.1) { const th = bt + d * Math.PI / 180, sc = sharp(th); if (sc > bs) { bs = sc; bt = th; } }
    // Dirección W (ancho) y L (largo)
    let thW = bt;
    const ext = th => {
      const c = Math.cos(th), s = Math.sin(th), v = [];
      for (let i = 0; i < count; i += st2) if (H[i] < 0.15) v.push(A[i] * c + B[i] * s);
      return percentile(v, 0.995) - percentile(v, 0.005);
    };
    if (ext(thW) > ext(thW + Math.PI / 2)) thW += Math.PI / 2; // W debe ser la dimensión corta
    const cW = Math.cos(thW), sW = Math.sin(thW);
    const W = new Float32Array(count), L = new Float32Array(count);
    for (let i = 0; i < count; i++) { W[i] = A[i] * cW + B[i] * sW; L[i] = -A[i] * sW + B[i] * cW; }

    // Extensión del piso
    const fw = [], fl = [];
    for (let i = 0; i < count; i += st2) if (H[i] < 0.12 && H[i] > -0.05) { fw.push(W[i]); fl.push(L[i]); }
    let wMin = percentile(fw, 0.005), wMax = percentile(fw, 0.995);
    let lMin = percentile(fl, 0.005), lMax = percentile(fl, 0.995);
    const wc = (wMin + wMax) / 2, Wf = wMax - wMin;

    // --- 4. Altura de los extremos para identificar frente (más alto) y compuerta
    function endTop(lo, hi) {
      const tops = [];
      for (let wb = wc - 0.35 * Wf; wb < wc + 0.35 * Wf; wb += 0.1) {
        const v = [];
        for (let i = 0; i < count; i += Math.max(1, st2 >> 1)) if (L[i] >= lo && L[i] <= hi && W[i] >= wb && W[i] < wb + 0.1 && H[i] > 0.2) v.push(H[i]);
        if (v.length > 15) tops.push(percentile(v, 0.99));
      }
      return tops.length ? median(tops) : NaN;
    }
    let topLo = endTop(lMin - 0.3, lMin + 0.12), topHi = endTop(lMax - 0.12, lMax + 0.3);
    let flipped = false;
    if (!(topHi >= topLo) && isFinite(topLo)) { // el frente debe quedar en L positivo
      flipped = true;
      for (let i = 0; i < count; i++) { L[i] = -L[i]; W[i] = -W[i]; }
      [lMin, lMax] = [-lMax, -lMin]; [wMin, wMax] = [-wMax, -wMin]; [topLo, topHi] = [topHi, topLo];
    }
    const wcc = (wMin + wMax) / 2;
    const dirW = add(e1.map(c => c * cW), e2.map(c => c * sW)).map(c => flipped ? -c : c);
    const dirL = add(e1.map(c => -c * sW), e2.map(c => c * cW)).map(c => flipped ? -c : c);

    // --- 5. Borde superior de las paredes laterales (muestras por tramos de 10 cm)
    const rimL = [], rimW = [], rimH = [], rimSide = [];
    const binsL = Math.ceil((lMax - lMin) / 0.1);
    const sideTop = [[], []].map(() => Array.from({ length: binsL }, () => []));
    const sideW = [[], []].map(() => Array.from({ length: binsL }, () => []));
    for (let i = 0; i < count; i++) {
      if (H[i] < 0.2) continue;
      const lb = Math.floor((L[i] - lMin) / 0.1); if (lb < 0 || lb >= binsL) continue;
      const w = W[i];
      if (w < wcc - 0.3 * Wf && w > wMin - 0.35) { sideTop[0][lb].push(H[i]); sideW[0][lb].push(w); }
      else if (w > wcc + 0.3 * Wf && w < wMax + 0.35) { sideTop[1][lb].push(H[i]); sideW[1][lb].push(w); }
    }
    for (let s = 0; s < 2; s++) for (let b = 2; b < binsL - 2; b++) {
      const v = sideTop[s][b]; if (v.length < 40) continue;
      const t = percentile(v, 0.995);
      // posición del borde: w de los puntos cerca de la cima
      const ws = sideW[s][b].filter((_, k) => v[k] > t - 0.05);
      rimL.push(lMin + (b + 0.5) * 0.1); rimH.push(t); rimW.push(median(ws)); rimSide.push(s);
    }
    if (rimL.length < 6) throw new Error('No se detectaron suficientes puntos del borde de las paredes laterales.');
    // RANSAC de plano sobre las cimas (excluye el frente más alto y objetos sueltos)
    let rimC = null, rimBest = -1;
    for (let it = 0; it < 500; it++) {
      const ids = [0, 1, 2].map(() => Math.floor(R() * rimL.length));
      if (rimSide[ids[0]] === rimSide[ids[1]] && rimSide[ids[1]] === rimSide[ids[2]]) continue;
      const c = fitPlane3(ids.map(i => rimL[i]), ids.map(i => rimW[i]), ids.map(i => rimH[i]));
      let cnt = 0; for (let i = 0; i < rimL.length; i++) if (Math.abs(rimH[i] - (c[0] + c[1] * rimL[i] + c[2] * rimW[i])) < 0.025) cnt++;
      if (cnt > rimBest) { rimBest = cnt; rimC = c; }
    }
    let rimIn = [];
    for (let it = 0; it < 3; it++) {
      rimIn = rimL.map((_, i) => i).filter(i => Math.abs(rimH[i] - (rimC[0] + rimC[1] * rimL[i] + rimC[2] * rimW[i])) < 0.025);
      rimC = fitPlane3(rimIn.map(i => rimL[i]), rimIn.map(i => rimW[i]), rimIn.map(i => rimH[i]));
    }
    const rimAt = (l, w) => rimC[0] + rimC[1] * l + rimC[2] * w;

    // Mundo: altura absoluta (Y) de un punto local
    const worldY = (w, l, h) => p0[1] + w * dirW[1] + l * dirL[1] + h * nUp[1];

    // --- 6. Compuerta (extremo bajo) vs. plano del borde
    const tailTop = topLo;
    const tailDrop = isFinite(tailTop) ? rimAt(lMin, wcc) - tailTop : 0; // >0 => compuerta más baja

    // --- 7. Superficie de llenado plano
    let offset = 0, levelY = null;
    if (opts.planeMode === 'rim') {
      if (opts.limitTailgate && tailDrop > 0.01) offset = tailDrop;
    } else {
      // horizontal: nivel del punto más bajo del borde (y la compuerta si aplica)
      const ys = rimIn.map(i => worldY(rimW[i], rimL[i], rimH[i]));
      levelY = percentile(ys, 0.03);
      if (opts.limitTailgate && isFinite(tailTop)) levelY = Math.min(levelY, worldY(wcc, lMin, tailTop));
    }
    const fillAt = opts.planeMode === 'rim'
      ? (l, w) => rimAt(l, w) - offset
      : (l, w) => (levelY - p0[1] - w * dirW[1] - l * dirL[1]) / nUp[1];

    // --- 8. Contorno interior: posición más externa de las caras internas de las paredes
    //        entre 15 cm sobre el piso y el nivel de llenado (cubre paredes curvas/abombadas)
    const sideBinsW = [[], []], sideBinsL = [[], []];
    const lIn0 = lMin + 0.25, lIn1 = lMax - 0.25;
    const sb = Array.from({ length: binsL }, () => [[], []]);
    const tb = [], fb = []; const nWb = Math.ceil(Wf / 0.1);
    for (let k = 0; k < nWb; k++) { tb.push([]); fb.push([]); }
    const sbTop = Array.from({ length: binsL }, () => [[], []]); // caras a 3–15 cm bajo el borde
    for (let i = 0; i < count; i++) {
      const l = L[i], w = W[i], h = H[i];
      const dh = fillAt(l, w) - h;
      if (dh >= 0.03 && dh <= 0.15 && l > lIn0 && l < lIn1) {
        const lb = Math.floor((l - lMin) / 0.1);
        if (w < wcc - 0.3 * Wf && w > wMin - 0.35) sbTop[lb][0].push(w);
        else if (w > wcc + 0.3 * Wf && w < wMax + 0.35) sbTop[lb][1].push(w);
      }
      if (h < 0.15 || dh < 0.03) continue;
      if (l > lIn0 && l < lIn1) {
        const lb = Math.floor((l - lMin) / 0.1);
        if (w < wcc - 0.3 * Wf && w > wMin - 0.35) sb[lb][0].push(w);
        else if (w > wcc + 0.3 * Wf && w < wMax + 0.35) sb[lb][1].push(w);
      }
      if (Math.abs(w - wcc) < 0.35 * Wf) {
        const wb = Math.floor((w - wMin) / 0.1);
        if (wb >= 0 && wb < nWb) {
          if (l < lMin + 0.35 && l > lMin - 0.4) tb[wb].push(l);
          else if (l > lMax - 0.35 && l < lMax + 0.6) fb[wb].push(l);
        }
      }
    }
    for (let b = 0; b < binsL; b++) for (let s = 0; s < 2; s++) if (sb[b][s].length > 20) {
      sideBinsL[s].push(lMin + (b + 0.5) * 0.1);
      sideBinsW[s].push(percentile(sb[b][s], s === 0 ? 0.03 : 0.97));
    }
    if (sideBinsL[0].length < 5 || sideBinsL[1].length < 5) throw new Error('No se detectaron las caras internas de las paredes laterales.');
    const leftLine = robustLine(sideBinsL[0], sideBinsW[0], 0.02);
    const rightLine = robustLine(sideBinsL[1], sideBinsW[1], 0.02);
    const tailVals = tb.filter(v => v.length > 15).map(v => percentile(v, 0.03));
    const frontVals = fb.filter(v => v.length > 15).map(v => percentile(v, 0.97));
    const lTail = tailVals.length ? median(tailVals) : lMin;
    const lFront = frontVals.length ? median(frontVals) : lMax;
    const wLeft = l => leftLine[0] + leftLine[1] * l, wRight = l => rightLine[0] + rightLine[1] * l;
    // Ancho en el borde (lo que se mide con flexómetro de pared a pared arriba)
    const topLines = [0, 1].map(s => {
      const ls = [], ws = [];
      for (let b = 0; b < binsL; b++) if (sbTop[b][s].length > 20) { ls.push(lMin + (b + 0.5) * 0.1); ws.push(median(sbTop[b][s])); }
      return ls.length >= 5 ? robustLine(ls, ws, 0.02) : (s === 0 ? leftLine : rightLine);
    });
    // el ancho en el borde nunca puede superar el contorno interior
    const wLeftTop = l => Math.max(wLeft(l), topLines[0][0] + topLines[0][1] * l);
    const wRightTop = l => Math.min(wRight(l), topLines[1][0] + topLines[1][1] * l);

    // --- 9. Integración: campo de alturas del fondo (piso/paredes) en celdas
    const cs = opts.cell;
    const gw0 = Math.min(wLeft(lTail), wLeft(lFront)) - cs, gw1 = Math.max(wRight(lTail), wRight(lFront)) + cs;
    const gl0 = lTail - cs, gl1 = lFront + cs;
    const NW = Math.ceil((gw1 - gw0) / cs), NL = Math.ceil((gl1 - gl0) / cs), NC = NW * NL;
    const cnt = new Uint32Array(NC + 1);
    const cellOf = new Int32Array(count).fill(-1);
    for (let i = 0; i < count; i++) {
      const iw = Math.floor((W[i] - gw0) / cs), il = Math.floor((L[i] - gl0) / cs);
      if (iw < 0 || iw >= NW || il < 0 || il >= NL) continue;
      if (H[i] > fillAt(L[i], W[i]) + 0.02) continue;
      const c = il * NW + iw; cellOf[i] = c; cnt[c + 1]++;
    }
    for (let c = 0; c < NC; c++) cnt[c + 1] += cnt[c];
    const hs = new Float32Array(cnt[NC]), fillPos = cnt.slice(0, NC);
    for (let i = 0; i < count; i++) { const c = cellOf[i]; if (c >= 0) hs[fillPos[c]++] = H[i]; }
    const bottom = new Float32Array(NC).fill(NaN), mask = new Uint8Array(NC), top = new Float32Array(NC), fillTop = new Float32Array(NC);
    let maskN = 0, holeN = 0, overhangN = 0;
    for (let il = 0; il < NL; il++) for (let iw = 0; iw < NW; iw++) {
      const c = il * NW + iw, l = gl0 + (il + 0.5) * cs, w = gw0 + (iw + 0.5) * cs;
      top[c] = fillTop[c] = fillAt(l, w);
      if (l < lTail || l > lFront || w < wLeft(l) || w > wRight(l)) continue;
      mask[c] = 1; maskN++;
      const a = cnt[c], b = cnt[c + 1];
      if (b - a < 3) { holeN++; continue; }
      const v = hs.subarray(a, b).sort();
      // Fondo = la capa DENSA más baja (≥ 15 % de los puntos en 3 cm). Así se ignoran puntos
      // sueltos espurios bajo el piso (reflejos del LiDAR). Si no hay capa densa (columna
      // bajo una pared vertical), se usa el grupo más bajo a partir del percentil 3.
      const need = Math.max(4, Math.ceil(0.15 * v.length));
      let e = -1;
      for (let s = 0, j = 0; s + need <= v.length; s++) {
        if (j < s) j = s;
        while (j < v.length && v[j] <= v[s] + 0.03) j++;
        if (j - s >= need) { bottom[c] = v[s + ((j - s) >> 1)]; e = j; break; }
      }
      if (e < 0) {
        const v0 = v[Math.floor(0.03 * (v.length - 1))];
        e = 0; while (e < v.length && v[e] <= v0 + 0.05) e++;
        bottom[c] = v[Math.floor((e - 1) / 2)];
      }
      // Pared que sobresale por encima (abombamiento): hueco vacío ≥ 8 cm y luego una
      // superficie con al menos 3 puntos → el espacio útil termina en esa superficie
      for (let k = e; k < v.length - 3; k++) {
        if (v[k + 1] - v[k] >= 0.08 && v[k + 1] > bottom[c] + 0.05 && v[k + 3] - v[k + 1] < 0.03) {
          if (v[k + 1] < top[c]) { top[c] = v[k + 1]; overhangN++; }
          break;
        }
      }
    }
    // Rellenar huecos sin datos por difusión desde vecinos
    let pending = [];
    for (let c = 0; c < NC; c++) if (mask[c] && isNaN(bottom[c])) pending.push(c);
    const filled = new Uint8Array(NC);
    for (let guard = 0; pending.length && guard < 500; guard++) {
      const next = [], upd = [];
      for (const c of pending) {
        const il = Math.floor(c / NW), iw = c % NW; let s = 0, n = 0;
        for (const [dl, dw] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
          const jl = il + dl, jw = iw + dw; if (jl < 0 || jl >= NL || jw < 0 || jw >= NW) continue;
          const d = jl * NW + jw; if (mask[d] && !isNaN(bottom[d])) { s += bottom[d]; n++; }
        }
        if (n) upd.push([c, s / n]); else next.push(c);
      }
      if (!upd.length) break;
      for (const [c, v] of upd) { bottom[c] = v; filled[c] = 1; }
      pending = next;
    }
    for (const c of pending) { bottom[c] = 0; filled[c] = 1; }

    // --- 9b. Volumen muerto: cajón del pistón en el frente.
    //  Se detecta como un bloque elevado sobre el piso, lejos de las paredes laterales, en el
    //  último tramo hacia la cabina. Se excluye TODO el bloque (desde donde empieza hasta la
    //  pared del frente y en todo su ancho), incluidos los huecos detrás de él.
    const dead = new Uint8Array(NC); let deadRect = null;
    if (opts.deadZone !== false) {
      const Hc0 = fillAt((lTail + lFront) / 2, wcc);
      const cand = new Uint8Array(NC);
      for (let il = 0; il < NL; il++) for (let iw = 0; iw < NW; iw++) {
        const c = il * NW + iw; if (!mask[c]) continue;
        const l = gl0 + (il + 0.5) * cs, w = gw0 + (iw + 0.5) * cs;
        // núcleo del cajón: elevado > 30 cm, fuera de la curva del frente y de las esquinas laterales
        if (l < lFront - 1.3 || lFront - l < 0.2 || Math.min(w - wLeft(l), wRight(l) - w) < 0.3) continue;
        if (bottom[c] > 0.30) cand[c] = 1;
      }
      const seen = new Uint8Array(NC); let bb = null;
      for (let c0 = 0; c0 < NC; c0++) {
        if (!cand[c0] || seen[c0]) continue;
        const stack = [c0]; seen[c0] = 1; const comp = [];
        while (stack.length) {
          const c = stack.pop(); comp.push(c);
          const il = Math.floor(c / NW), iw = c % NW;
          for (const [dl, dw] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const jl = il + dl, jw = iw + dw; if (jl < 0 || jl >= NL || jw < 0 || jw >= NW) continue;
            const d = jl * NW + jw; if (cand[d] && !seen[d]) { seen[d] = 1; stack.push(d); }
          }
        }
        let maxB = 0, l0 = 1e9, l1 = -1e9, w0 = 1e9, w1 = -1e9;
        for (const c of comp) {
          const il = Math.floor(c / NW), iw = c % NW, l = gl0 + (il + 0.5) * cs, w = gw0 + (iw + 0.5) * cs;
          maxB = Math.max(maxB, bottom[c]); l0 = Math.min(l0, l); l1 = Math.max(l1, l); w0 = Math.min(w0, w); w1 = Math.max(w1, w);
        }
        if (comp.length * cs * cs < 0.015 || maxB < 0.45 * Hc0 || l1 < lFront - 0.7) continue;
        bb = bb ? { l0: Math.min(bb.l0, l0), l1: Math.max(bb.l1, l1), w0: Math.min(bb.w0, w0), w1: Math.max(bb.w1, w1) } : { l0, l1, w0, w1 };
      }
      if (bb && bb.w1 - bb.w0 < 1.2) {
        // Forma real del cajón con TODOS los puntos de la nube: cuña/trapecio extruido.
        //  - ancho: entre las dos placas laterales del cajón
        //  - cara inclinada: posición l de la cara en cada franja de altura → recta l = a + b·h
        const wcH = (bb.w0 + bb.w1) / 2, half = (bb.w1 - bb.w0) / 2 + 0.15, Hf = fillAt(lFront, wcH);
        const ws = [];
        for (let i = 0; i < count; i++) {
          const h = H[i], df = lFront - L[i];
          if (h < 0.3 || h > Hf - 0.08 || df < 0.15 || df > 1.0 || Math.abs(W[i] - wcH) > half) continue;
          ws.push(W[i]);
        }
        let shape = null;
        if (ws.length > 200) {
          const w0 = percentile(ws, 0.02) - 0.01, w1 = percentile(ws, 0.98) + 0.01;
          const BAND = 0.05, nb = Math.ceil(Hf / BAND), faces = Array.from({ length: nb }, () => []);
          for (let i = 0; i < count; i++) {
            const h = H[i], w = W[i], df = lFront - L[i];
            if (h < 0.08 || h >= Hf || w < w0 + 0.04 || w > w1 - 0.04 || df < 0.02 || df > 1.3) continue;
            faces[Math.floor(h / BAND)].push(L[i]);
          }
          const hs = [], ls = [];
          faces.forEach((v, k) => { if (v.length >= 15) { hs.push((k + 0.5) * BAND); ls.push(percentile(v, 0.03)); } });
          if (hs.length >= 6) {
            const [a, b] = robustLine(hs, ls, 0.02);
            const lTop = a + b * Hf;
            if (b > -0.2 && b < 1.5 && a > lFront - 1.4 && a < lFront - 0.05 && lTop <= lFront + 0.05 && w1 - w0 > 0.1 && w1 - w0 < 1.2)
              shape = { w0, w1, a, b, lFront, hTop: Hf, fitted: true };
          }
        }
        // respaldo: bloque rectangular desde el pie de la rampa
        if (!shape) shape = { w0: bb.w0 - 0.04, w1: bb.w1 + 0.04, a: bb.l0 - 0.08, b: 0, lFront, hTop: Hf, fitted: false };
        // Tapa del cajón: muchos cajones terminan por debajo del borde del volco y el material los
        // cubre. Se busca la superficie horizontal superior (la tapa) con los puntos que quedan DETRÁS
        // de la cara inclinada y lejos de las placas laterales y de la pared del frente. Si la tapa
        // cubre la mayor parte de esa huella y está bajo el borde, el volumen muerto se limita ahí.
        shape.hRim = Hf;
        {
          const C2 = 0.04, DF0 = 0.12, wi0 = shape.w0 + 0.05, wi1 = shape.w1 - 0.05;
          const nw = Math.max(1, Math.ceil((wi1 - wi0) / C2)), nl = Math.ceil(1.4 / C2);
          const mx = new Float32Array(nl * nw).fill(-1), cn = new Uint16Array(nl * nw);
          for (let i = 0; i < count; i++) {
            const h = H[i], w = W[i], df = lFront - L[i];
            if (h < 0.25 || h > Hf + 0.05 || w < wi0 || w >= wi1 || df < DF0 || df >= 1.4) continue;
            if (L[i] < shape.a + shape.b * h + 0.06) continue;            // delante de la cara inclinada: no es la tapa
            const k = Math.floor(df / C2) * nw + Math.min(nw - 1, Math.floor((w - wi0) / C2));
            if (h > mx[k]) mx[k] = h; if (cn[k] < 65535) cn[k]++;
          }
          const tops = []; for (let k = 0; k < mx.length; k++) if (cn[k] >= 3) tops.push(mx[k]);
          if (tops.length >= 6) {
            const t90 = percentile(tops, 0.9), lid = tops.filter(v => v > t90 - 0.06);
            const hCap = median(lid);
            // celdas que debería ocupar la tapa a esa altura (desde la cara inclinada hasta cerca del frente)
            const lenTop = lFront - DF0 - (shape.a + shape.b * hCap + 0.06), expect = Math.max(1, lenTop / C2) * nw;
            if (hCap > 0.3 && hCap < Hf - 0.05 && lenTop > 0.08 && lid.length >= 0.5 * expect) { shape.hTop = hCap + 0.01; shape.capped = true; }
          }
        }
        // Fin de la cara inclinada: si la cara del cajón deja de tener puntos bastante antes del borde
        // (y todavía lejos de la pared del frente), el cajón termina ahí aunque su tapa no se vea en el
        // escaneo (queda tapada por el propio cajón). Por encima de esa altura el espacio es útil.
        if (shape.fitted && !shape.capped) {
          const onFace = [];
          for (let i = 0; i < count; i++) {
            const h = H[i], w = W[i], df = lFront - L[i];
            if (h < 0.3 || h > Hf + 0.05 || w < shape.w0 + 0.04 || w > shape.w1 - 0.04 || df < 0.15) continue;
            if (Math.abs(L[i] - (shape.a + shape.b * h)) < 0.05) onFace.push(h);
          }
          if (onFace.length >= 200) {
            const hFace = percentile(onFace, 0.98), dfTop = lFront - (shape.a + shape.b * hFace);
            if (hFace > 0.3 && hFace < Hf - 0.08 && dfTop > 0.2) { shape.hTop = hFace + 0.02; shape.capped = true; shape.faceEnd = true; }
          }
        }
        deadRect = shape;
        // altura del volumen muerto en cada celda: bajo la cara inclinada, hasta la pared del frente
        for (let il = 0; il < NL; il++) for (let iw = 0; iw < NW; iw++) {
          const c = il * NW + iw; if (!mask[c]) continue;
          const l = gl0 + (il + 0.5) * cs, w = gw0 + (iw + 0.5) * cs;
          if (w < shape.w0 || w > shape.w1 || l < shape.a) continue;
          const hd = shape.b > 0.01 ? (l - shape.a) / shape.b : Infinity;
          if (hd <= 0) continue;
          dead[c] = 1;
          // el material se apoya sobre la cara inclinada y, si el cajón tiene tapa bajo el borde, sobre la tapa
          bottom[c] = Math.max(Math.min(bottom[c], top[c]), Math.min(hd, shape.hTop, top[c]));
        }
      }
    }

    let vol = 0, area = 0, depthSum = 0;
    const depth = new Float32Array(NC).fill(NaN);
    // Desglose frente a una caja rectangular (piso plano, ancho medido en el borde)
    const A2 = cs * cs, FRONT_ZONE = 1.0, EDGE_ZONE = 0.30;
    const bd = { box: 0, boxArea: 0, bulge: 0, overhang: 0, corners: 0, front: 0, floor: 0, dead: 0 };
    for (let il = 0; il < NL; il++) for (let iw = 0; iw < NW; iw++) {
      const c = il * NW + iw; if (!mask[c]) continue;
      const l = gl0 + (il + 0.5) * cs, w = gw0 + (iw + 0.5) * cs;
      const fTop = fillAt(l, w);
      const inBox = w >= wLeftTop(l) && w <= wRightTop(l);
      if (inBox) { bd.box += fTop * A2; bd.boxArea += A2; } else bd.bulge += fTop * A2;
      const d = Math.max(0, top[c] - bottom[c]); depth[c] = d;
      vol += d * A2; area += A2; depthSum += d;
      bd.overhang += (fTop - top[c]) * A2;
      const raise = Math.min(bottom[c], top[c]) * A2; // volumen ocupado por el fondo sobre el piso
      const dSide = Math.min(w - wLeft(l), wRight(l) - w);
      if (dead[c]) bd.dead += raise;
      else if (dSide < EDGE_ZONE || l - lTail < EDGE_ZONE) bd.corners += raise;
      else if (lFront - l < FRONT_ZONE) bd.front += raise;
      else bd.floor += raise;
    }
    const boxLen = lFront - lTail, boxW = bd.boxArea / boxLen, boxH = bd.box / bd.boxArea;
    const explained = bd.box + bd.bulge - bd.overhang - bd.corners - bd.front - bd.floor - bd.dead;
    const breakdown = {
      boxVolume: bd.box, boxLength: boxLen, boxWidth: boxW, boxHeight: boxH,
      bulge: bd.bulge - bd.overhang,       // + paredes abombadas (neto)
      corners: -bd.corners,                // − esquinas redondeadas (piso-paredes y compuerta)
      dead: -bd.dead,                      // − volumen muerto: cajón del pistón
      front: -bd.front,                    // − curva frontal (resto del frente)
      floor: -bd.floor,                    // ± irregularidades del piso
      other: vol - explained,              // ajuste numérico
    };

    // --- 10. Dimensiones equivalentes y diagnóstico
    const lMid = (lTail + lFront) / 2;
    const length = lFront - lTail;
    const widthMid = wRight(lMid) - wLeft(lMid);
    const widthAvg = (wRight(lTail) - wLeft(lTail) + wRight(lFront) - wLeft(lFront)) / 2;
    const meanDepth = vol / area;
    const deg = r => r * 180 / Math.PI;
    const pitch = deg(Math.asin(dirL[1]));   // + = frente más alto que la compuerta
    const roll = deg(Math.asin(dirW[1]));
    const rimResid = rimIn.map(i => Math.abs(rimH[i] - rimAt(rimL[i], rimW[i])));

    return {
      volume: vol, breakdown, area, length, widthMid, widthAvg, meanDepth,
      depthCenter: fillAt(lMid, wcc),
      tailDrop, tailTop, frontTop: topHi,
      rimHeightTail: rimAt(lTail, (wLeft(lTail) + wRight(lTail)) / 2),
      rimHeightFront: rimAt(lFront, (wLeft(lFront) + wRight(lFront)) / 2),
      pitchDeg: pitch, rollDeg: roll,
      holePct: 100 * holeN / Math.max(1, maskN),
      overhangPct: 100 * overhangN / Math.max(1, maskN),
      rimInliers: rimIn.length, rimSamples: rimL.length, rimRms: Math.sqrt(rimResid.reduce((s, v) => s + v * v, 0) / Math.max(1, rimResid.length)),
      opts, points: count,
      // para visualización
      grid: { NW, NL, cs, gw0, gl0, depth, mask, filled, bottom, top, fillTop, dead },
      geom: { lTail, lFront, leftLine, rightLine, wcc, lMin, lMax, wMin, wMax, rimC, offset, levelY, deadRect,
        frontTop: topHi, tailTop },
      rim: { L: rimL, W: rimW, H: rimH, inliers: rimIn },
      local: { W, L, H },
      // marco local → mundo: punto = p0 + w·dirW + l·dirL + h·nUp
      frame: { p0, dirW, dirL, nUp },
      fillAt, wLeft, wRight,
    };
  }

  // ---------------------------------------------------------------- tractomula: dos volcos en un escaneo
  /** Separa una nube que contiene DOS volcos en línea (tráiler de doble volco) en dos nubes.
   *  1. Piso aproximado (RANSAC) y orientación de las paredes.
   *  2. Perfil de densidad del piso a lo largo del tráiler, medido en dos franjas cercanas a las
   *     paredes laterales (así el cajón del pistón, que va al centro, no se confunde con la separación).
   *  3. La separación es el tramo más largo sin piso en la zona media (pared + espacio + pared).
   *  Devuelve { parts: [nubeA, nubeB], cut, gap } (sin ordenar: usar frontFirst tras analizar). */
  function splitDual(cloud) {
    const { xyz, rgb, count } = cloud, R = rng(777);
    const stride = Math.max(1, Math.floor(count / 250000));
    const ysamp = []; for (let i = 0; i < count; i += stride * 4) ysamp.push(xyz[3 * i + 1]);
    const yLow = percentile(ysamp, 0.005);
    const cand = [];
    for (let i = 0; i < count; i += stride) if (xyz[3 * i + 1] < yLow + 0.6) cand.push(i);
    let best = null, bestN = -1;
    for (let it = 0; it < 300; it++) {
      const p = [0, 1, 2].map(() => cand[Math.floor(R() * cand.length)]).map(i => [xyz[3 * i], xyz[3 * i + 1], xyz[3 * i + 2]]);
      let n = cross(sub(p[1], p[0]), sub(p[2], p[0])); const ln = norm(n); if (ln < 1e-6) continue; n = n.map(c => c / ln);
      if (n[1] < 0) n = n.map(c => -c);
      if (n[1] < 0.9) continue;
      const d = -dot(n, p[0]); let cnt = 0;
      for (let j = 0; j < cand.length; j += 3) { const i = cand[j]; if (Math.abs(n[0] * xyz[3 * i] + n[1] * xyz[3 * i + 1] + n[2] * xyz[3 * i + 2] + d) < 0.03) cnt++; }
      if (cnt > bestN) { bestN = cnt; best = { n, d }; }
    }
    if (!best) throw new Error('No fue posible detectar el piso de los volcos.');
    const nUp = best.n;
    let e1 = sub([1, 0, 0], nUp.map(c => c * nUp[0])); const l1 = norm(e1); e1 = e1.map(c => c / l1);
    const e2 = cross(nUp, e1);
    const hOf = i => nUp[0] * xyz[3 * i] + nUp[1] * xyz[3 * i + 1] + nUp[2] * xyz[3 * i + 2] + best.d;
    const aOf = i => e1[0] * xyz[3 * i] + e1[1] * xyz[3 * i + 1] + e1[2] * xyz[3 * i + 2];
    const bOf = i => e2[0] * xyz[3 * i] + e2[1] * xyz[3 * i + 1] + e2[2] * xyz[3 * i + 2];
    // orientación (misma técnica que analyze): nitidez del histograma de las paredes
    const wa = [], wb = [], fa = [], fb = [];
    for (let i = 0; i < count; i += stride) {
      const h = hOf(i);
      if (h > 0.25 && h < 1.0) { wa.push(aOf(i)); wb.push(bOf(i)); }
      else if (h > -0.10 && h < 0.20) { fa.push(aOf(i)); fb.push(bOf(i)); }
    }
    const sharp = th => {
      const c = Math.cos(th), s = Math.sin(th), bins = new Map();
      for (let k = 0; k < wa.length; k++) { const q = Math.round((wa[k] * c + wb[k] * s) / 0.01); bins.set(q, (bins.get(q) || 0) + 1); }
      let sc = 0; for (const v of bins.values()) sc += v * v; return sc;
    };
    let bt = 0, bs = -1;
    for (let d = 0; d < 180; d += 1) { const th = d * Math.PI / 180, sc = sharp(th); if (sc > bs) { bs = sc; bt = th; } }
    for (let d = -1; d <= 1.0001; d += 0.1) { const th = bt + d * Math.PI / 180, sc = sharp(th); if (sc > bs) { bs = sc; bt = th; } }
    const ext = th => { const c = Math.cos(th), s = Math.sin(th), v = fa.map((a, k) => a * c + fb[k] * s); return percentile(v, 0.995) - percentile(v, 0.005); };
    let thW = bt; if (ext(thW) > ext(thW + Math.PI / 2)) thW += Math.PI / 2;
    const cW = Math.cos(thW), sW = Math.sin(thW);
    const fw = fa.map((a, k) => a * cW + fb[k] * sW), fl = fa.map((a, k) => -a * sW + fb[k] * cW);
    const wMin = percentile(fw, 0.005), wMax = percentile(fw, 0.995), lMin = percentile(fl, 0.005), lMax = percentile(fl, 0.995);
    const Wf = wMax - wMin, len = lMax - lMin, BIN = 0.05, nb = Math.max(1, Math.ceil(len / BIN));
    if (len < 4) throw new Error(`El escaneo solo mide ${len.toFixed(1)} m de largo: no parece contener dos volcos. Carga un escaneo por cada volco.`);
    const cnt = new Float64Array(nb);
    for (let k = 0; k < fw.length; k++) {
      const t = (fw[k] - wMin) / Wf;
      if (!((t > 0.12 && t < 0.35) || (t > 0.65 && t < 0.88))) continue;
      const b = Math.floor((fl[k] - lMin) / BIN); if (b >= 0 && b < nb) cnt[b]++;
    }
    const med = median(Array.from(cnt).filter(v => v > 0));
    let run = null, cur = -1;
    for (let b = 0; b <= nb; b++) {
      const low = b < nb && cnt[b] < 0.12 * med;
      if (low && cur < 0) cur = b;
      if (!low && cur >= 0) {
        const c = (cur + b) / 2 / nb, n = b - cur;
        // la separación debe quedar en la zona media (cada volco ≥ 25 % del largo)
        if (c > 0.25 && c < 0.75 && n >= 2 && (!run || n > run.n || (n === run.n && Math.abs(c - 0.5) < Math.abs(run.c - 0.5)))) run = { b0: cur, b1: b, n, c };
        cur = -1;
      }
    }
    if (!run) throw new Error('No se encontró la separación entre los dos volcos en este escaneo. Carga un escaneo por cada volco.');
    const cut = lMin + (run.b0 + run.b1) / 2 * BIN;
    const side = new Uint8Array(count); let nA = 0;
    for (let i = 0; i < count; i++) { if (-aOf(i) * sW + bOf(i) * cW < cut) { side[i] = 1; nA++; } }
    const mk = (flag, n) => {
      const x = new Float32Array(n * 3), c = new Uint8Array(n * 3); let k = 0;
      for (let i = 0; i < count; i++) if (side[i] === flag) {
        x[3 * k] = xyz[3 * i]; x[3 * k + 1] = xyz[3 * i + 1]; x[3 * k + 2] = xyz[3 * i + 2];
        c[3 * k] = rgb[3 * i]; c[3 * k + 1] = rgb[3 * i + 1]; c[3 * k + 2] = rgb[3 * i + 2]; k++;
      }
      return { xyz: x, rgb: c, count: n, blocks: cloud.blocks };
    };
    return { parts: [mk(1, nA), mk(0, count - nA)], cut, gap: run.n * BIN, length: len };
  }
  /** true si el volco A queda adelante del B (más cerca de la cabina). El frente de cada volco
   *  (pared alta / cajón del pistón) apunta hacia el cabezote. */
  function frontFirst(rA, rB) {
    const ctr = r => { const f = r.frame, G = r.geom, l = (G.lTail + G.lFront) / 2; return f.p0.map((v, k) => v + G.wcc * f.dirW[k] + l * f.dirL[k]); };
    const d = sub(ctr(rA), ctr(rB)), dir = add(rA.frame.dirL, rB.frame.dirL);
    return dot(d, dir) >= 0;
  }

  /** Tabla de aforo: volumen neto según la distancia libre desde el borde hasta el material.
   *  calc = { grid, depthCenter, volume }. */
  function aforo(calc, step) {
    step = step || 0.05;
    const Hc = calc.depthCenter, rows = [];
    for (let k = 0; k * step < Hc - 1e-6; k++) {
      const toRim = k * step, v = k === 0 ? calc.volume : volumeAtDrop(calc, toRim);
      rows.push({ toRim, height: Hc - toRim, volume: v, pct: calc.volume > 0 ? 100 * v / calc.volume : 0 });
    }
    return rows;
  }

  // ---------------------------------------------------------------- simulación de llenado
  // El material se nivela en un plano paralelo al nivel a ras, bajado 'drop' metros.
  // Superficie en cada celda = min(techo útil, nivelRas − drop).
  function surfaceAt(g, c, drop) { return Math.min(g.top[c], g.fillTop[c] - drop); }
  function volumeAtDrop(r, drop) {
    const g = r.grid, A2 = g.cs * g.cs; let v = 0;
    for (let c = 0; c < g.mask.length; c++) if (g.mask[c]) { const d = surfaceAt(g, c, drop) - g.bottom[c]; if (d > 0) v += d * A2; }
    return v;
  }
  /** Volumen muerto (cajón del gato) que queda POR DEBAJO del nivel de llenado bajado 'drop' m.
   *  Es el volumen que se descuenta al llenar hasta ese nivel. */
  function deadAtDrop(r, drop) {
    const g = r.grid, A2 = g.cs * g.cs; let v = 0;
    if (!g.dead) return 0;
    for (let c = 0; c < g.dead.length; c++) if (g.dead[c]) {
      const s = g.fillTop[c] - drop;                       // nivel del material en la celda
      const h = g.mask[c] ? g.bottom[c] : g.fillTop[c];    // altura ocupada por el cajón (registros antiguos: columna completa)
      const d = Math.min(h, s); if (d > 0) v += d * A2;
    }
    return v;
  }
  /** Curva altura del material (en el centro, desde el piso) → volumen */
  function fillCurve(r, steps) {
    steps = steps || 200;
    const Hc = r.depthCenter, hs = [], vs = [];
    for (let k = 0; k <= steps; k++) { const h = Hc * k / steps; hs.push(h); vs.push(volumeAtDrop(r, Hc - h)); }
    vs[steps] = r.volume;
    return {
      h: hs, v: vs, total: r.volume, Hc,
      heightForVolume(target) {
        if (target <= 0) return 0; if (target >= vs[steps]) return Hc;
        let k = 1; while (k < steps && vs[k] < target) k++;
        const f = (target - vs[k - 1]) / Math.max(1e-9, vs[k] - vs[k - 1]);
        return hs[k - 1] + f * (hs[k] - hs[k - 1]);
      },
    };
  }

  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function norm(a) { return Math.hypot(a[0], a[1], a[2]); }

  global.Cubicaje = { readCloudLog, loadFromFiles, loadFromUrl, filesFromZip, zipIndex, analyze, volumeAtDrop, deadAtDrop, fillCurve, surfaceAt, splitDual, frontFirst, aforo, DEFAULTS };
})(window);
