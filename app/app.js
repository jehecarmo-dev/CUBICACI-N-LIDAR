/* =========================================================================
   Cubicación LIDAR · interfaz
   - Volqueta sencilla: un volco (el registro ES el volco, formato de siempre)
   - Tractomula de doble volco: rec.units = [volco delantero, volco trasero];
     todo lo geométrico (3D, cortes, desglose, estado, aforo) se muestra para
     el volco seleccionado y la cubicación final es la suma de los dos.
   ========================================================================= */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const fmt = (v, d = 2) => (v == null || !isFinite(v)) ? '—' : Number(Math.abs(v) < 0.5 / 10 ** d ? 0 : v).toLocaleString('es-CO', { minimumFractionDigits: d, maximumFractionDigits: d });
  const fpct = p => fmt(p, p % 1 ? 1 : 0);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tick = () => new Promise(r => setTimeout(r, 30));
  const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  const sgnPct = d => (d >= 0 ? '+' : '') + fmt(d, 1) + ' %';
  const U = Registro.units;
  const UNAME = ['Volco 1 · delantero', 'Volco 2 · trasero'];
  // Clase de volqueta → [nombre, módulo de cálculo, descripción]. La articulada es la tractomula de doble volco.
  const CLASES = {
    dobletroque: ['Volqueta doble troque', 'volqueta', 'eje tándem trasero · un volco · un escaneo'],
    cuatromanos: ['Volqueta cuatromanos', 'volqueta', 'dos ejes direccionales y tándem trasero · un volco · un escaneo'],
    articulada: ['Volqueta articulada (tractomula)', 'tractomula', 'cabezote y tráiler con dos volcos · se cubica cada uno y se suma'],
    sencilla: ['Volqueta sencilla', 'volqueta', 'un solo eje trasero · un volco · un escaneo'],
  };
  /** Clase de un registro; los anteriores a esta versión no la tienen */
  const claseKey = (form, tipo) => (form && CLASES[form.clase]) ? form.clase : (tipo === 'tractomula' ? 'articulada' : 'sencilla');
  const claseName = (form, tipo) => (form && CLASES[form.clase]) ? CLASES[form.clase][0] : (tipo === 'tractomula' ? CLASES.articulada[0] : 'Volqueta');
  const MAX_FOTOS = 6;

  /* Estado de la sesión:
     tipo   = 'volqueta' | 'tractomula'
     rec    = registro hidratado que se está viendo (nuevo o abierto desde historial)
     ui     = volco que se está viendo (0 = delantero / único, 1 = trasero)
     slots  = escaneos cargados en esta sesión (permiten recalcular): [{ cloud, capture, label }]
     saved  = el registro actual está guardado sin cambios pendientes */
  const S = { clase: 'dobletroque', tipo: 'volqueta', rec: null, ui: 0, slots: [null, null], saved: false, photos: [], firmas: { conductor: null, inspector: null }, curves: [], hist: [], cfg: null, prev: null, sort: { key: 'fecha', dir: -1 } };
  const isTM = () => S.tipo === 'tractomula';
  const cur = () => { if (!S.rec) return null; const us = U(S.rec); return us[Math.min(S.ui, us.length - 1)]; };
  const total = () => isTM() ? S.rec.fill : cur().fill;      // llenado del vehículo completo
  const need = () => isTM() ? 2 : 1;

  function setStatus(msg, kind) { const s = $('status'); s.textContent = msg; s.className = kind || ''; }
  function opts() {
    return { planeMode: $('optPlane').value, limitTailgate: $('optTail').checked, deadZone: $('optDead').checked, cell: parseFloat($('optCell').value) };
  }

  // ================================================================== configuración
  const CFG_DEF = Object.assign({ org: '', proyecto: '', vigMeses: 12, vigAviso: 30, tolFlex: 3, tolPrev: 2, logo: null,
    fmtTitulo: 'CUBICAJE VOLQUETAS', fmtCodigo: 'CO-CO-1CO406-CNT-PL-022', fmtRev: 'Rev.0', fmtFecha: '27/10/2026', fmtSigla: 'CCSN',
    rutaRespaldo: 'OneDrive - OHLAGROUP\\002 ACCESOS NORTE\\008 CUBICACIÓN DE VOLQUETAS',
    // OneDrive: ID de aplicación (cliente) e inquilino del registro en Microsoft Entra ID; enlace opcional de la carpeta compartida
    msClient: '', msTenant: 'organizations', msLink: '' }, window.CUBICACION_CONFIG || {});
  const FMT_IDS = { fmtTitulo: 'cFmtTitulo', fmtCodigo: 'cFmtCodigo', fmtRev: 'cFmtRev', fmtFecha: 'cFmtFecha', fmtSigla: 'cFmtSigla', rutaRespaldo: 'cRutaResp', msClient: 'cMsClient', msTenant: 'cMsTenant', msLink: 'cMsLink' };
  async function loadCfg() {
    let c = null; try { c = await Registro.setting('config'); } catch (e) { console.error(e); }
    S.cfg = Object.assign({}, CFG_DEF, c || {}); applyCfg();
  }
  function applyCfg() {
    const c = S.cfg;
    $('orgName').textContent = c.org || '';
    const logo = $('logoImg'); logo.style.display = ''; logo.src = c.logo || 'logo-ccsn.png';
    $('cOrg').value = c.org || ''; $('cProyecto').value = c.proyecto || ''; $('cVig').value = c.vigMeses; $('cVigAviso').value = c.vigAviso;
    $('cTolFlex').value = c.tolFlex; $('cTolPrev').value = c.tolPrev; $('cLogoPrev').src = c.logo || 'logo-ccsn.png';
    for (const [k, id] of Object.entries(FMT_IDS)) $(id).value = c[k] || '';
    Nube.config(c); renderNube();
  }
  S.cfg = Object.assign({}, CFG_DEF);
  $('btnConfSave').addEventListener('click', async () => {
    const num = (id, d) => { const v = parseFloat($(id).value); return isFinite(v) && v >= 0 ? v : d; };
    Object.assign(S.cfg, { org: $('cOrg').value.trim(), proyecto: $('cProyecto').value.trim(), vigMeses: num('cVig', 12), vigAviso: num('cVigAviso', 30),
      tolFlex: num('cTolFlex', 3), tolPrev: num('cTolPrev', 2) });
    for (const [k, id] of Object.entries(FMT_IDS)) S.cfg[k] = $(id).value.trim();
    try { await Registro.setting('config', S.cfg); $('confState').textContent = '✓ Configuración guardada'; $('confState').className = 'savestate ok'; }
    catch (e) { alert('No se pudo guardar la configuración: ' + e.message); }
    applyCfg(); if (S.rec) { renderCompare(); renderDetail(); }
  });
  $('cLogo').addEventListener('change', async e => {
    const f = e.target.files && e.target.files[0]; e.target.value = ''; if (!f) return;
    S.cfg.logo = await shrinkImage(f, 400, 'image/png'); $('cLogoPrev').src = S.cfg.logo; $('confState').textContent = 'Pulsa "Guardar configuración" para aplicar el logo'; $('confState').className = 'savestate';
  });
  $('cLogoDel').addEventListener('click', () => { S.cfg.logo = null; $('cLogoPrev').src = 'logo-ccsn.png'; });

  /** Vigencia de una cubicación según su fecha */
  function vigOf(fecha) {
    const m = S.cfg.vigMeses; if (!m || !fecha) return { state: 'none', text: '—' };
    const exp = new Date(String(fecha).slice(0, 10) + 'T12:00:00'); exp.setMonth(exp.getMonth() + m);
    const days = Math.ceil((exp - Date.now()) / 864e5);
    const state = days < 0 ? 'exp' : days <= S.cfg.vigAviso ? 'soon' : 'ok';
    return { state, exp, days, text: state === 'exp' ? 'Vencida' : state === 'soon' ? `Vence en ${days} d` : 'Vigente' };
  }

  // ================================================================== pestañas
  document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => showPage(t.dataset.page)));
  function showPage(id) {
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.page === id));
    document.querySelectorAll('main.page').forEach(p => p.classList.toggle('hidden', p.id !== id));
    if (id === 'pHist') renderHist();
    if (id === 'pNueva' && viewer) { viewer.draw(); if (S.rec && S.shown === S.rec) redraw2D(); }
    window.scrollTo(0, 0);
  }

  // ================================================================== tipo de vehículo
  function setTipo(t) {
    S.tipo = t; const tm = t === 'tractomula', one = $('optDual').value === 'one';
    document.querySelectorAll('.only-tm').forEach(e => e.classList.toggle('hidden', !tm));
    document.querySelector('.guide-tm').classList.toggle('hidden', !tm);
    $('dualMode').classList.toggle('hidden', !tm);
    document.querySelector('.dropz[data-slot="1"]').classList.toggle('hidden', !tm || one);
    $('drops').classList.toggle('two', tm && !one);
    $('dropTitle0').textContent = !tm ? '' : one ? 'Escaneo con los dos volcos' : 'Volco 1 · delantero (junto al cabezote)';
    $('lblPlaca').textContent = tm ? 'Placa del cabezote *' : 'Placa *';
    $('trainBox').classList.toggle('hidden', !tm);
    $('unitTbl').classList.toggle('hidden', !tm);
    $('finalLabel').textContent = tm ? 'Cubicación final · suma de los dos volcos' : 'Cubicación final';
    updateDropStates();
  }
  function setClase(c) {
    S.clase = CLASES[c] ? c : 'sencilla'; $('selClase').value = S.clase; $('claseDesc').textContent = CLASES[S.clase][2];
    setTipo(CLASES[S.clase][1]);
  }
  function clearSession() {
    S.rec = null; S.slots = [null, null]; S.ui = 0; S.saved = false; S.prev = null;
    $('resultCard').classList.add('hidden'); $('condCard').classList.add('hidden');
    $('btnRecalc').disabled = true; $('dupWarn').innerHTML = ''; setStatus('');
    setPhotos([]); setFirmas({}); updateDropStates();
  }
  const okDiscard = msg => !S.rec || S.saved || confirm('Hay una cubicación sin guardar. ' + msg);
  $('selClase').addEventListener('change', () => {
    const c = $('selClase').value, t = CLASES[c][1];
    if (t !== S.tipo) {      // cambia el módulo (un volco ↔ doble volco): se reinicia la cubicación en curso
      if (!okDiscard('¿Cambiar de tipo de volqueta de todas formas?')) { $('selClase').value = S.clase; return; }
      clearSession();
    }
    setClase(c);
    if (S.rec) formChanged();
  });
  $('optDual').addEventListener('change', () => {
    if (!okDiscard('¿Cambiar la forma de carga de todas formas?')) { $('optDual').value = $('optDual').value === 'one' ? 'two' : 'one'; return; }
    clearSession(); setTipo(S.tipo);
  });
  function updateDropStates() {
    document.querySelectorAll('.dropz').forEach(z => {
      const s = S.slots[+z.dataset.slot], el = z.querySelector('.dropstate');
      const one = isTM() && $('optDual').value === 'one' && S.slots[1];
      el.textContent = !s ? '' : one ? `✓ ${s.label} · 2 volcos separados (${(S.slots[0].cloud.count + S.slots[1].cloud.count).toLocaleString('es-CO')} puntos)`
        : `✓ ${s.label} · ${s.cloud.count.toLocaleString('es-CO')} puntos`;
      z.classList.toggle('loaded', !!s);
    });
  }

  // ================================================================== carga del escaneo
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop', e => e.preventDefault());
  // Tableta / celular (Android, iPhone): el navegador no deja elegir carpetas → ZIP o archivos sueltos
  const MOVIL = typeof window.showDirectoryPicker !== 'function' && (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent)));
  document.body.classList.toggle('movil', MOVIL);
  document.querySelectorAll('.dropz').forEach(z => {
    const slot = +z.dataset.slot;
    z.querySelectorAll('input[type=file]').forEach(inp => inp.addEventListener('change', async ev => {
      const files = [...(ev.target.files || [])]; ev.target.value = ''; if (!files.length) return;
      const zip = files.length === 1 && /\.zip$/i.test(files[0].name) ? files[0].name.replace(/\.zip$/i, '') : '';
      const folder = zip || (files[0].webkitRelativePath || '').split('/')[0] || 'escaneo';
      await loadScan(slot, () => Cubicaje.loadFromFiles(files), folder);
    }));
    ['dragenter', 'dragover'].forEach(t => z.addEventListener(t, e => { e.preventDefault(); z.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(t => z.addEventListener(t, () => z.classList.remove('over')));
    // Botón: selector de carpetas moderno (File System Access); si no existe, el <input webkitdirectory>
    z.querySelector('label.dz-carpeta').addEventListener('click', async ev => {
      if (typeof window.showDirectoryPicker !== 'function') return;
      ev.preventDefault();
      let h; try { h = await window.showDirectoryPicker({ id: 'cubicaje-escaneo', mode: 'read' }); } catch (e) { if (e.name !== 'AbortError') setStatus(readError(e), 'err'); return; }
      await loadScan(slot, async () => Cubicaje.loadFromFiles(await handleFiles(h)), h.name);
    });
    z.addEventListener('drop', async e => {
      e.preventDefault();
      const it = e.dataTransfer.items && e.dataTransfer.items[0]; if (!it) return;
      // ambas llamadas deben hacerse ya, dentro del evento; después el navegador invalida el elemento arrastrado
      const entry = it.webkitGetAsEntry && it.webkitGetAsEntry();
      const hp = it.getAsFileSystemHandle ? it.getAsFileSystemHandle().catch(() => null) : Promise.resolve(null);
      // un ZIP o archivos sueltos (capture.json + Cloud.log) arrastrados
      if (entry && !entry.isDirectory) {
        const fs = [...e.dataTransfer.files];
        const zip = fs.length === 1 && /\.zip$/i.test(fs[0].name) ? fs[0].name.replace(/\.zip$/i, '') : 'escaneo';
        await loadScan(slot, () => Cubicaje.loadFromFiles(fs), zip); return;
      }
      await loadScan(slot, async () => {
        // 1) API moderna: funciona al abrir la app con doble clic (file://), donde la antigua falla
        const h = await hp;
        if (h && h.kind === 'directory') return Cubicaje.loadFromFiles(await handleFiles(h));
        if (!entry) throw new Error('Arrastra la carpeta completa del escaneo (no archivos sueltos), o usa "Seleccionar carpeta…".');
        // 2) respaldo: API antigua de entradas
        let files = await dirFiles(entry);
        if (!files.some(f => f.name.toLowerCase() === 'capture.json')) {
          for (const sub of (await readAll(entry)).filter(x => x.isDirectory)) {
            const f2 = await dirFiles(sub);
            if (f2.some(f => f.name.toLowerCase() === 'capture.json')) { files = f2; break; }
          }
        }
        return Cubicaje.loadFromFiles(files);
      }, entry ? entry.name : 'carpeta');
    });
  });
  /** Archivos de una carpeta (FileSystemDirectoryHandle); si capture.json está en una subcarpeta, usa esa */
  async function handleFiles(dir) {
    const list = async d => {
      const files = [], subs = [];
      for await (const [, h] of d.entries()) {
        if (h.kind === 'directory') subs.push(h);
        else { try { files.push(await h.getFile()); } catch (e) { /* archivo ilegible: se omite */ } }
      }
      return { files, subs };
    };
    const has = fs => fs.some(f => f.name.toLowerCase() === 'capture.json');
    const top = await list(dir);
    if (has(top.files)) return top.files;
    for (const sub of top.subs) { const r = await list(sub); if (has(r.files)) return r.files; }
    return top.files;
  }
  function readAll(dir) {
    return new Promise((res, rej) => {
      const rd = dir.createReader(), out = [];
      const step = () => rd.readEntries(b => { if (!b.length) res(out); else { out.push(...b); step(); } }, rej);
      step();
    });
  }
  async function dirFiles(dir) {
    const ents = (await readAll(dir)).filter(x => x.isFile);
    // un archivo ilegible (p. ej. ruta de más de 260 caracteres) no debe impedir leer los demás
    return (await Promise.all(ents.map(en => new Promise(res => en.file(res, () => res(null)))))).filter(Boolean);
  }

  /** Mensaje claro cuando Windows/el navegador no puede leer los archivos del escaneo */
  function readError(e) {
    if (e && (e.name === 'NotFoundError' || e.name === 'NotReadableError' || /could not be found|could not be read/i.test(e.message || '')))
      return 'El navegador no pudo leer los archivos del escaneo. Casi siempre es porque la ruta de la carpeta es demasiado larga para Windows (más de 260 caracteres) ' +
        'o porque OneDrive aún no ha descargado los archivos. Copia la carpeta del escaneo a una ruta corta (por ejemplo C:\\Escaneos) y cárgala desde ahí.';
    if (e && (e.name === 'EncodingError' || /URI supplied to the API was malformed/i.test(e.message || '')))
      return 'El navegador no pudo leer la carpeta arrastrada. Usa el botón "Seleccionar carpeta…" y elige la carpeta del escaneo.';
    return e && e.message || String(e);
  }
  async function loadScan(slot, loader, label) {
    if (!okDiscard('¿Cargar otro escaneo de todas formas?')) return;
    setStatus('Leyendo ' + label + '…', 'busy'); await tick();
    let data;
    try { data = await loader(); } catch (e) { console.error(e); setStatus(readError(e), 'err'); return; }
    const first = !isTM() || $('optDual').value === 'one' || !S.slots.some(Boolean);
    S.rec = null; S.ui = 0; S.splitPending = false;
    if (!isTM()) S.slots = [{ cloud: data.cloud, capture: data.capture, label, src: data.src }, null];
    else if ($('optDual').value === 'one') {
      setStatus('Separando los dos volcos…', 'busy'); await tick();
      try {
        const sp = Cubicaje.splitDual(data.cloud);
        S.slots = sp.parts.map(c => ({ cloud: c, capture: data.capture, label, src: data.src }));
        S.splitPending = true; S.splitGap = sp.gap;
      } catch (e) { console.error(e); S.slots = [null, null]; updateDropStates(); setStatus(e.message, 'err'); return; }
    } else S.slots[slot] = { cloud: data.cloud, capture: data.capture, label, src: data.src };
    if (first) resetForm(data.capture);
    updateDropStates();
    if (S.slots.filter(Boolean).length < need()) {
      $('resultCard').classList.add('hidden'); $('condCard').classList.add('hidden');
      setStatus(`Escaneo del ${UNAME[slot].toLowerCase()} cargado. Falta cargar el del ${UNAME[1 - slot].toLowerCase()}.`); return;
    }
    await analyzeCurrent();
    checkDuplicates();
  }
  // pruebas con servidor local: cubicajeCargarUrl('/ruta/escaneo', 0|1)
  window.cubicajeCargarUrl = async function (url, slot) {
    await loadScan(slot || 0, () => Cubicaje.loadFromUrl(url), url.replace(/\/$/, '').split('/').pop());
    return S.rec && S.rec.summary.volume;
  };

  const sameScans = (rec, slots) => rec && U(rec).length === slots.length && U(rec).every((u, i) => u.scan.id === slots[i].capture.id);
  async function analyzeCurrent() {
    let slots = S.slots.filter(Boolean); if (slots.length < need()) return;
    slots = slots.slice(0, need());
    const t0 = performance.now(), n = slots.reduce((a, s) => a + s.cloud.count, 0);
    try {
      let results = [];
      for (let i = 0; i < slots.length; i++) {
        setStatus(`Calculando ${isTM() ? UNAME[i].toLowerCase() + ' · ' : ''}${slots[i].cloud.count.toLocaleString('es-CO')} puntos…`, 'busy'); await tick();
        results.push(Cubicaje.analyze(slots[i].cloud, opts()));
      }
      if (S.splitPending) {      // un solo escaneo: el volco delantero es el que queda hacia el frente (cabezote)
        if (!Cubicaje.frontFirst(results[0], results[1])) { results.reverse(); slots.reverse(); S.slots = slots.slice(); }
        S.splitPending = false;
      }
      const keep = sameScans(S.rec, slots) ? S.rec : null;
      const pcts = keep ? U(keep).map(u => u.fill ? u.fill.pct : null) : [];
      const units = results.map((r, i) => Registro.buildUnit(r, slots[i].cloud, slots[i].capture));
      results = null;
      const rec = isTM() ? Registro.buildDual(units, readForm()) : Object.assign(Registro.build0(readForm()), units[0]);
      if (keep) { rec.id = keep.id; rec.createdAt = keep.createdAt; }
      U(rec).forEach((u, i) => { if (pcts[i] != null) u.fill = { pct: pcts[i] }; });   // al recalcular se conserva el % asignado
      rec.photos = S.photos.slice(); rec.photo = S.photos[0] || null; rec.firmas = Object.assign({}, S.firmas);
      S.rec = Registro.hydrate(rec);
    } catch (e) { console.error(e); setStatus('Error en el cálculo: ' + e.message, 'err'); return; }
    S.saved = false;
    const rem = U(S.rec).reduce((a, u) => a + u.summary.removedPoints, 0);
    setStatus(`Listo en ${((performance.now() - t0) / 1000).toFixed(1)} s · ${slots.map(s => s.label).filter((v, i, a) => a.indexOf(v) === i).join(' + ')} · ${n.toLocaleString('es-CO')} puntos (${rem.toLocaleString('es-CO')} fuera del volco eliminados).`, '');
    $('btnRecalc').disabled = false;
    showRecord();
  }
  $('btnRecalc').addEventListener('click', () => analyzeCurrent());
  ['optPlane', 'optTail', 'optCell', 'optDead'].forEach(id => $(id).addEventListener('change', () => { if (S.slots.filter(Boolean).length >= need()) analyzeCurrent(); }));

  // ================================================================== control de duplicados y de placa
  const normPlaca = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const fmtDate = s => { if (!s) return '—'; const d = s.length === 10 ? new Date(s + 'T12:00:00') : new Date(s); return d.toLocaleDateString('es-CO'); };
  const tipoOf = h => h.tipo || 'volqueta';
  const scanIdsOf = h => h.scanIds || (h.scan ? [h.scan.id] : []);
  const manualOf = (form, i) => (i ? form.volManual2 : form.volManual) || null;
  const manualTotal = (form, tipo) => tipo === 'tractomula' ? (form.volManual && form.volManual2 ? form.volManual + form.volManual2 : null) : (form.volManual || null);
  const diffCls = d => d == null ? '' : Math.abs(d) <= S.cfg.tolFlex ? 'diff-ok' : 'diff-bad';

  async function checkDuplicates() {
    const box = $('dupWarn'); box.innerHTML = '';
    if (!S.rec) return;
    const ids = U(S.rec).map(u => u.scan.id);
    const same = (await safeList()).filter(h => h.id !== S.rec.id && scanIdsOf(h).some(id => ids.includes(id)));
    if (same.length) {
      const h = same[0];
      box.innerHTML = `<div class="alert warn">⚠ Este escaneo ya fue cubicado el ${fmtDate(h.form.fecha || h.createdAt)} (placa ${esc(h.form.placa)}, cubicación final ${fmt(h.finalVolume ?? h.volume)} m³).
        <button class="small" data-open="${h.id}">Abrir registro guardado</button></div>`;
      box.querySelector('[data-open]').onclick = () => openRecord(h.id);
    }
    updatePlacaInfo();
  }
  async function updatePlacaInfo() {
    const p = normPlaca($('fPlaca').value), box = $('placaInfo'); box.innerHTML = ''; S.prev = null;
    if (p) {
      const prev = (await safeList()).filter(h => normPlaca(h.form.placa) === p && (!S.rec || h.id !== S.rec.id));
      if (!prev.length) box.innerHTML = `<div class="alert ok">Placa ${esc(p)}: primera cubicación registrada.</div>`;
      else {
        const last = prev[0], v = vigOf(last.form.fecha || last.createdAt);
        S.prev = prev.find(h => tipoOf(h) === S.tipo) || null;
        box.innerHTML = `<div class="alert info">La placa <b>${esc(p)}</b> tiene ${prev.length} cubicación(es) previa(s). Última: ${fmtDate(last.form.fecha || last.createdAt)} · ${fmt(last.finalVolume ?? last.volume)} m³ (${fmt(last.fillPct ?? 100, 0)} %) · estado ${esc(last.rating)}${v.state !== 'none' ? ' · ' + v.text.toLowerCase() : ''}.
          <button class="small" data-open="${last.id}">Ver</button></div>`;
        box.querySelector('[data-open]').onclick = () => openRecord(last.id);
      }
    }
    if (S.rec) renderDetail();
  }

  // ================================================================== formulario
  const FIELDS = { placa: 'fPlaca', placaRemolque: 'fPlacaRem', fecha: 'fFecha', empresa: 'fEmpresa', conductor: 'fConductor', cc: 'fCC', inspector: 'fInspector',
    largo: 'fLargo', ancho: 'fAncho', alto: 'fAlto', volManual: 'fVolManual', largo2: 'fLargo2', ancho2: 'fAncho2', alto2: 'fAlto2', volManual2: 'fVolManual2',
    mBM: 'fMBM', mBm: 'fMBm', mAlto: 'fMAlto', mAncho: 'fMAncho', mBM2: 'fMBM2', mBm2: 'fMBm2', mAlto2: 'fMAlto2', mAncho2: 'fMAncho2',
    material: 'fMaterial', densidad: 'fDensidad', cargaMax: 'fCargaMax', obs: 'fObs' };
  const M2 = ['largo2', 'ancho2', 'alto2', 'volManual2', 'mBM2', 'mBm2', 'mAlto2', 'mAncho2'];
  const NUMS = ['largo', 'ancho', 'alto', 'volManual', 'mBM', 'mBm', 'mAlto', 'mAncho', ...M2, 'densidad', 'cargaMax'];
  /** Medición manual de un volco: caja L × A × H, volumen muerto (trapecio) y volumen útil */
  function manualParts(f, i) {
    const s = i ? '2' : '', g = k => f[k + s];
    const caja = g('largo') && g('ancho') && g('alto') ? g('largo') * g('ancho') * g('alto') : null;
    const muerto = g('mBM') && g('mAlto') && g('mAncho') ? (g('mBM') + (g('mBm') || 0)) / 2 * g('mAlto') * g('mAncho') : null;
    return { L: g('largo'), A: g('ancho'), H: g('alto'), BM: g('mBM'), Bm: g('mBm'), mh: g('mAlto'), ma: g('mAncho'), caja, muerto,
      util: f[i ? 'volManual2' : 'volManual'] ?? null };
  }
  // densidades sueltas indicativas (t/m³); se pueden corregir en el campo
  const MATERIALES = [['', null], ['Excavación común (suelta)', 1.5], ['Recebo / subbase granular', 1.8], ['Base granular', 1.9], ['Arena', 1.6],
    ['Grava / triturado', 1.6], ['Mezcla asfáltica (suelta)', 2.1], ['Fresado de pavimento (RAP)', 1.7], ['Escombros / RCD', 1.4],
    ['Concreto demolido', 1.6], ['Tierra negra / descapote', 1.2], ['Otro', null]];
  $('fMaterial').innerHTML = MATERIALES.map(([n]) => `<option value="${esc(n)}">${n ? esc(n) : '— sin especificar —'}</option>`).join('');
  $('fMaterial').addEventListener('change', () => {
    const m = MATERIALES.find(x => x[0] === $('fMaterial').value);
    if (m && m[1]) $('fDensidad').value = m[1]; if (m && !m[0]) $('fDensidad').value = '';
    formChanged();
  });
  function readForm() {
    const f = {}; for (const [k, id] of Object.entries(FIELDS)) f[k] = $(id).value.trim();
    f.placa = f.placa.toUpperCase(); f.placaRemolque = f.placaRemolque.toUpperCase(); f.clase = S.clase;
    NUMS.forEach(k => { const v = parseFloat(f[k]); f[k] = f[k] === '' || !isFinite(v) ? null : v; });
    if (!isTM()) { delete f.placaRemolque; M2.forEach(k => delete f[k]); }
    f.volMuerto = manualParts(f, 0).muerto; if (isTM()) f.volMuerto2 = manualParts(f, 1).muerto;
    return f;
  }
  function writeForm(f) {
    const sel = $('fMaterial');
    if (f.material && ![...sel.options].some(o => o.value === f.material)) sel.add(new Option(f.material, f.material));
    for (const [k, id] of Object.entries(FIELDS)) $(id).value = f[k] ?? '';
    showMuerto();
  }
  function showMuerto() {
    const f = {}; NUMS.forEach(k => { const v = parseFloat(($(FIELDS[k]) || {}).value); f[k] = isFinite(v) ? v : null; });
    [0, 1].forEach(i => { const m = manualParts(f, i).muerto; $(i ? 'fVolMuerto2' : 'fVolMuerto').value = m == null ? '' : m.toFixed(3); });
  }
  function resetForm(capture) {
    const name = (capture && capture.name || '').toUpperCase();
    const keep = { inspector: $('fInspector').value, material: $('fMaterial').value, densidad: $('fDensidad').value };
    writeForm(Object.assign(keep, isTM() ? { placaRemolque: name.replace(/[-_ ][12]$/, '') } : { placa: name }, { fecha: today() }));
    touched = [false, false]; setPhotos([]); setFirmas({});
  }
  let touched = [false, false];     // el usuario escribió el volumen manual (no recalcular L × A × H)
  // volumen útil = L × A × H − volumen muerto (trapecio), salvo que el usuario lo haya escrito a mano
  [['fLargo', 'fAncho', 'fAlto', 'fVolManual', 'fMBM', 'fMBm', 'fMAlto', 'fMAncho'],
   ['fLargo2', 'fAncho2', 'fAlto2', 'fVolManual2', 'fMBM2', 'fMBm2', 'fMAlto2', 'fMAncho2']].forEach((ids, i) => {
    ids.filter((_, j) => j !== 3).forEach(id => $(id).addEventListener('input', () => {
      showMuerto();
      const [l, a, h] = ids.slice(0, 3).map(x => parseFloat($(x).value));
      const m = parseFloat($(i ? 'fVolMuerto2' : 'fVolMuerto').value) || 0;
      if (l && a && h && !touched[i]) $(ids[3]).value = Math.max(0, l * a * h - m).toFixed(2);
      formChanged();
    }));
    $(ids[3]).addEventListener('input', () => { touched[i] = $(ids[3]).value !== ''; });
  });
  Object.values(FIELDS).forEach(id => $(id).addEventListener('input', formChanged));
  $('fPlaca').addEventListener('change', updatePlacaInfo);
  function formChanged() {
    if (!S.rec) return;
    S.rec.form = readForm(); markDirty(); renderCompare(); renderHeader(); renderDetail();
  }
  function markDirty() { S.saved = false; renderSaveState(); }
  function renderSaveState() {
    const el = $('saveState');
    el.textContent = S.saved ? '✓ Guardado en historial' : (S.rec ? 'Sin guardar' : '');
    el.className = 'savestate' + (S.saved ? ' ok' : '');
    $('btnSave').textContent = S.saved ? 'Guardado ✓' : 'Guardar cubicación';
  }

  // fotos (hasta 6; la primera es la principal del reporte)
  // "Tomar foto" abre la cámara de la tableta/celular (capture); "Desde la galería" elige fotos ya tomadas
  ['fCam', 'fFoto'].forEach(id => $(id).addEventListener('change', async e => {
    const files = [...(e.target.files || [])]; e.target.value = '';
    const malas = [];
    for (const f of files) {
      if (S.photos.length >= MAX_FOTOS) { alert(`Máximo ${MAX_FOTOS} fotos por cubicación.`); break; }
      try { S.photos.push(await shrinkImage(f, 1600)); }
      catch (err) { console.error(err); malas.push(f.name || 'foto'); }
    }
    setPhotos(S.photos, true);
    if (malas.length) alert(`No se pudo leer ${malas.length === 1 ? 'la foto' : malas.length + ' fotos'}: ${malas.join(', ')}.` +
      (malas.some(n => /\.hei[cf]$/i.test(n)) ? '\nLas fotos HEIC del iPhone no se pueden leer aquí: en el iPhone ve a Ajustes → Cámara → Formatos → "Más compatible", o envíalas como JPG.' : '\nIntenta con otra foto o tómala de nuevo.'));
  }));
  function setPhotos(list, dirty) {
    S.photos = list;
    $('fotos').innerHTML = list.map((u, i) => `<span class="foto"><img src="${u}" alt="Foto ${i + 1}"><button title="Quitar foto" data-i="${i}">×</button></span>`).join('');
    $('fotos').querySelectorAll('button').forEach(b => b.onclick = () => { S.photos.splice(+b.dataset.i, 1); setPhotos(S.photos, true); });
    // la cámara toma UNA foto por vez: el botón invita a tomar la siguiente
    const cam = $('fCam').parentElement;
    if (cam && cam.firstChild && cam.firstChild.nodeType === 3) cam.firstChild.nodeValue = list.length ? `📷 Tomar otra foto (${list.length}/${MAX_FOTOS})` : '📷 Tomar foto';
    if (S.rec) { S.rec.photos = list.slice(); S.rec.photo = list[0] || null; if (dirty) markDirty(); }
  }
  // ================================================================== firmas en pantalla
  // rec.firmas = { conductor, inspector }: { img (PNG transparente), at (ISO), vol (m³ aceptados), nombre, cc }
  // La firma acepta la cubicación final del momento: si después cambia, deja de valer y se pide firmar de nuevo.
  const FIRMAS = { conductor: 'Conductor', inspector: 'Cubicado por' };
  const fmtDT = iso => new Date(iso).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' });
  function firmaVol() { try { return S.rec ? Math.round(total().volume * 1000) / 1000 : null; } catch (e) { return null; } }
  const firmaVigente = x => !!x && (x.vol == null || firmaVol() == null || Math.abs(x.vol - firmaVol()) < 0.0005);
  function setFirmas(obj, dirty) {
    S.firmas = Object.assign({ conductor: null, inspector: null }, obj || {});
    if (S.rec) { S.rec.firmas = Object.assign({}, S.firmas); if (dirty) markDirty(); }
    renderFirmas();
  }
  function renderFirmas() {
    const names = { conductor: $('fConductor').value.trim(), inspector: $('fInspector').value.trim() };
    $('firmas').innerHTML = Object.entries(FIRMAS).map(([k, lbl]) => {
      const x = S.firmas[k], stale = x && !firmaVigente(x);
      const who = x ? x.nombre : names[k];
      return `<div class="firma${x ? ' ok' : ''}${stale ? ' stale' : ''}">
        <div class="flbl">${lbl}${who ? ': <b>' + esc(who) + '</b>' : ''}</div>
        ${x ? `<img src="${x.img}" alt="Firma · ${esc(lbl)}">
          <div class="fmeta">${stale ? `⚠ Firmó ${fmt(x.vol)} m³ y la cubicación cambió a ${fmt(firmaVol())} m³. Debe firmar de nuevo.`
            : `Firmado ${fmtDT(x.at)}${x.vol != null ? ' · acepta ' + fmt(x.vol) + ' m³' : ''}`}</div>`
          : '<div class="fempty">Sin firma</div>'}
        <div class="row"><button class="${x && !stale ? '' : 'primary'}" data-sign="${k}">✍ ${x ? 'Volver a firmar' : 'Firmar'}</button>${x ? `<button class="danger small" data-unsign="${k}">Quitar</button>` : ''}</div>
      </div>`;
    }).join('');
    $('firmas').querySelectorAll('[data-sign]').forEach(b => b.onclick = () => openSign(b.dataset.sign));
    $('firmas').querySelectorAll('[data-unsign]').forEach(b => b.onclick = () => {
      if (!confirm(`¿Quitar la firma de "${FIRMAS[b.dataset.unsign]}"?`)) return;
      S.firmas[b.dataset.unsign] = null; setFirmas(S.firmas, true);
    });
  }
  ['fConductor', 'fInspector'].forEach(id => $(id).addEventListener('input', () => renderFirmas()));

  // ---- recuadro de firma (pointer events: lápiz, dedo o mouse; el lápiz usa la presión)
  const sigCv = $('sigPad'), sigCtx = sigCv.getContext('2d');
  let sigKey = null, sigLast = null, sigBox = null, sigWho = null;
  function openSign(k) {
    if (!S.rec) { alert('Primero carga el escaneo y asigna el llenado: la firma acepta ese resultado.'); return; }
    const inp = k === 'conductor' ? $('fConductor') : $('fInspector'), name = inp.value.trim();
    if (!name) { alert(`Escribe el nombre ${k === 'conductor' ? 'del conductor' : 'de quien cubica'} antes de firmar.`); inp.focus(); return; }
    const f = readForm(), cc = k === 'conductor' ? f.cc : '';
    sigKey = k; sigWho = { nombre: name, cc };
    $('sigTitle').textContent = `${FIRMAS[k]}: ${name}${cc ? ' · C.C. ' + cc : ''}`;
    $('sigSub').textContent = `Acepta la cubicación final de ${fmt(firmaVol())} m³ · placa ${f.placa || '—'}${isTM() && f.placaRemolque ? ' / ' + f.placaRemolque : ''} · ${fmtDate(f.fecha)}`;
    $('sigModal').classList.remove('hidden'); document.body.classList.add('noscroll');
    sizePad();
  }
  function closeSign() { $('sigModal').classList.add('hidden'); document.body.classList.remove('noscroll'); sigKey = null; sigLast = null; }
  function sizePad() {
    const r = sigCv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    sigCv.width = Math.round(r.width * dpr); sigCv.height = Math.round(r.height * dpr);
    sigCtx.setTransform(dpr, 0, 0, dpr, 0, 0); sigCtx.lineCap = 'round'; sigCtx.lineJoin = 'round';
    sigCtx.strokeStyle = sigCtx.fillStyle = '#0b1f4d';
    sigBox = null; $('sigOk').disabled = true;
  }
  const sigPt = e => {
    const r = sigCv.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, w: e.pointerType === 'pen' && e.pressure > 0 ? 1 + e.pressure * 3.2 : 2.6 };
  };
  function sigGrow(p) {
    const b = sigBox || (sigBox = { x0: p.x, y0: p.y, x1: p.x, y1: p.y });
    b.x0 = Math.min(b.x0, p.x); b.y0 = Math.min(b.y0, p.y); b.x1 = Math.max(b.x1, p.x); b.y1 = Math.max(b.y1, p.y);
    $('sigOk').disabled = false;
  }
  sigCv.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    e.preventDefault(); try { sigCv.setPointerCapture(e.pointerId); } catch (err) { /* sin captura: el trazo sigue igual */ }
    const p = sigLast = sigPt(e);
    sigCtx.beginPath(); sigCtx.arc(p.x, p.y, p.w / 2, 0, Math.PI * 2); sigCtx.fill(); sigGrow(p);
  });
  sigCv.addEventListener('pointermove', e => {
    if (!sigLast) return;
    e.preventDefault();
    const co = e.getCoalescedEvents ? e.getCoalescedEvents() : [];   // puntos intermedios del lápiz (trazo más fino)
    for (const ev of (co.length ? co : [e])) {
      const p = sigPt(ev), q = sigLast;
      sigCtx.lineWidth = (p.w + q.w) / 2; sigCtx.beginPath(); sigCtx.moveTo(q.x, q.y); sigCtx.lineTo(p.x, p.y); sigCtx.stroke();
      sigGrow(p); sigLast = p;
    }
  });
  ['pointerup', 'pointercancel'].forEach(t => sigCv.addEventListener(t, () => { sigLast = null; }));
  $('sigClear').onclick = () => { sigCtx.clearRect(0, 0, sigCv.width, sigCv.height); sigBox = null; $('sigOk').disabled = true; };
  $('sigCancel').onclick = closeSign;
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && sigKey) closeSign(); });
  window.addEventListener('resize', () => { if (sigKey && !sigBox) sizePad(); });   // girar la tablet antes de firmar
  $('sigOk').onclick = () => {
    if (!sigBox || !sigKey) return;
    const dpr = sigCv.width / sigCv.getBoundingClientRect().width, m = 10;
    const x0 = Math.max(0, (sigBox.x0 - m) * dpr), y0 = Math.max(0, (sigBox.y0 - m) * dpr);
    const x1 = Math.min(sigCv.width, (sigBox.x1 + m) * dpr), y1 = Math.min(sigCv.height, (sigBox.y1 + m) * dpr);
    const w = x1 - x0, h = y1 - y0, k = Math.min(1, 700 / w, 240 / h);
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    c.getContext('2d').drawImage(sigCv, x0, y0, w, h, 0, 0, c.width, c.height);
    S.firmas[sigKey] = Object.assign({ img: c.toDataURL('image/png'), at: new Date().toISOString(), vol: firmaVol() }, sigWho);
    setFirmas(S.firmas, true); closeSign();
  };

  function shrinkImage(file, maxSide, type) {
    return new Promise((res, rej) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => {
        const k = Math.min(1, maxSide / Math.max(img.width, img.height));
        const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        res(type ? c.toDataURL(type) : c.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = rej; img.src = url;
    });
  }

  // ================================================================== guardar / abrir
  $('btnSave').addEventListener('click', async () => {
    if (!S.rec) return;
    const f = readForm();
    if (!f.placa) { alert(`Escribe la placa ${isTM() ? 'del cabezote' : 'de la volqueta'} antes de guardar.`); $('fPlaca').focus(); return; }
    // permiso de la carpeta de respaldo: se pide de inmediato (requiere el clic del usuario)
    const folder = await Registro.getFolder();
    const folderOk = folder ? await Registro.folderReady(folder, true).catch(() => false) : false;
    S.rec.form = f; S.rec.tipo = S.tipo; S.rec.photos = S.photos.slice(); S.rec.photo = S.photos[0] || null; S.rec.firmas = Object.assign({}, S.firmas); S.rec.savedAt = new Date().toISOString();
    Registro.aggregate(S.rec);
    try {
      if (viewer) S.rec.thumb = viewer.snapshot(320);   // miniatura con el llenado asignado
      await Registro.save(S.rec);
      S.saved = true; renderSaveState(); refreshCount(); refreshDatalists(); checkDuplicates();
    } catch (e) { console.error(e); alert('No se pudo guardar en el navegador: ' + e.message); return; }
    if (Nube.configurado()) {
      // OneDrive: desde cualquier dispositivo; sin señal queda en cola y se sube al volver internet
      try {
        $('saveState').textContent = 'Preparando informe y escaneo para OneDrive…';
        const rec = S.rec, placa = Registro.placaDir(rec);
        await Nube.encolar(rec.id, placa, await Registro.backupEntries(rec, await respaldoExtras()));
        $('saveState').innerHTML = `✓ Guardado · subiendo a OneDrive <b>${esc(placa)}</b>…`;
        const r = await Nube.procesar();
        $('saveState').innerHTML = r.pendientes === 0 && !r.error && !r.falta
          ? `✓ Guardado en historial y en OneDrive: <b>${esc(placa)}</b>`
          : `✓ Guardado en historial · <b style="color:#b35900">pendiente de subir a OneDrive</b> (${esc(r.falta ? 'falta iniciar sesión con Microsoft' : r.error || 'en cola')}).` +
            (r.falta ? ' <button class="small primary" id="btnNubeLoginNow">Iniciar sesión</button>' : ' Se sube solo cuando haya internet.');
        if ($('btnNubeLoginNow')) $('btnNubeLoginNow').onclick = () => nubeLogin();
      } catch (e) { console.error(e); alert('Se guardó en el historial, pero no se pudo preparar la subida a OneDrive: ' + e.message); renderSaveState(); }
    } else if (folderOk) {
      try {
        $('saveState').textContent = 'Guardando informe y escaneo en la carpeta…';
        await Registro.backupToFolder(folder, S.rec, buildCsv(await safeList()), await respaldoExtras());
        $('saveState').textContent = `✓ Guardado en historial y en "${folder.name}/${Registro.placaDir(S.rec)}"`;
      } catch (e) { console.error(e); alert('Se guardó en el historial, pero no se pudo escribir en la carpeta de respaldo: ' + e.message); renderSaveState(); }
    } else if (esMovil || !Registro.folderSupported()) {
      // tableta / celular: el navegador no escribe en carpetas → ZIP con la carpeta de la placa,
      // enviado a la app de OneDrive con el menú Compartir (o descargado si el teléfono no lo permite)
      try {
        $('saveState').textContent = 'Preparando el respaldo…';
        const z = await Registro.backupZip(S.rec, await respaldoExtras());
        mostrarEnvioOneDrive(z);
      } catch (e) { console.error(e); alert('Se guardó en el historial, pero no se pudo preparar el respaldo: ' + e.message); renderSaveState(); }
    } else {
      $('saveState').innerHTML = '✓ Guardado en historial · <b style="color:#b35900">sin carpeta de respaldo</b> <button class="small primary" id="btnFolderNow">Configurar carpeta ahora</button>';
      $('btnFolderNow').onclick = () => $('btnFolder').click();
    }
  });

  // ---- envío del respaldo a la app de OneDrive (tableta / celular, sin registro en Microsoft)
  const carpeta008 = () => String(S.cfg.rutaRespaldo || 'la carpeta de cubicaciones').replace(/^OneDrive[^\\/]*[\\/]/, '');
  const esAndroid = /Android/i.test(navigator.userAgent);
  // tableta o celular (aunque el navegador diga que admite carpetas, en el teléfono no sirve)
  const esMovil = esAndroid || /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function puedeCompartir(file) {
    try { return !!(navigator.share && navigator.canShare && navigator.canShare({ files: [file] })); } catch (e) { return false; }
  }
  function mostrarEnvioOneDrive(z) {
    const file = new File([z.blob], z.name, { type: 'application/zip' });
    const ruta = esc(carpeta008());
    if (puedeCompartir(file)) {
      $('saveState').innerHTML = `✓ Guardado en historial. <button class="small primary" id="btnEnviarOD">Enviar a OneDrive</button>
        <button class="small" id="btnDescargarOD">Descargar</button>
        <div style="margin-top:4px;font-size:.9em;opacity:.8">En el menú que se abre elige <b>OneDrive</b> → <b>${ruta}</b>.</div>`;
      $('btnEnviarOD').onclick = async () => {
        try {
          await navigator.share({ files: [file], title: z.name });
          $('saveState').innerHTML = `✓ Guardado · respaldo <b>${esc(z.name)}</b> enviado. Revisa en OneDrive que quedó en <b>${ruta}</b>.`;
        } catch (e) {
          if (e && e.name === 'AbortError') return;   // canceló el menú: el botón sigue ahí
          console.error(e); Registro.download(z.blob, z.name);
          $('saveState').innerHTML = `✓ Guardado · no se pudo compartir; se descargó <b>${esc(z.name)}</b>. Súbelo con la app de OneDrive a <b>${ruta}</b>.`;
        }
      };
    } else {
      // Chrome en Android no deja compartir .zip: se descarga y se abre la app de OneDrive para subirlo
      Registro.download(z.blob, z.name);
      $('saveState').innerHTML = `✓ Guardado · respaldo descargado: <b>${esc(z.name)}</b>.` +
        (esAndroid ? ` <button class="small primary" id="btnAbrirOD">Abrir OneDrive</button>` : '') +
        `<div style="margin-top:4px;font-size:.9em;opacity:.8">En OneDrive entra a <b>${ruta}</b> → <b>+</b> → <b>Cargar</b> → <b>Descargas</b> → elige el archivo.</div>`;
      if ($('btnAbrirOD')) $('btnAbrirOD').onclick = () => { location.href = 'intent://#Intent;package=com.microsoft.skydrive;S.browser_fallback_url=' + encodeURIComponent('https://play.google.com/store/apps/details?id=com.microsoft.skydrive') + ';end'; };
    }
    $('btnDescargarOD') && ($('btnDescargarOD').onclick = () => Registro.download(z.blob, z.name));
  }

  async function openRecord(id) {
    if (S.rec && S.rec.id !== id && !okDiscard('¿Abrir el registro de todas formas?')) return;
    const rec = await Registro.get(id); if (!rec) { alert('No se encontró el registro.'); return; }
    S.slots = [null, null]; S.rec = null; setClase(claseKey(rec.form, rec.tipo));
    S.rec = rec; S.ui = 0; S.saved = true;
    writeForm(rec.form); touched = [rec.form.volManual != null, rec.form.volManual2 != null]; setPhotos((rec.photos || []).slice()); setFirmas(rec.firmas);
    const o = U(rec)[0].opts;
    $('optPlane').value = o.planeMode; $('optTail').checked = !!o.limitTailgate; $('optDead').checked = o.deadZone !== false; $('optCell').value = String(o.cell);
    const ps = U(rec).map(u => u.fill ? u.fill.pct : 100);
    $('fillBoth').checked = ps.every(p => Math.abs(p - ps[0]) < 0.05);
    $('btnRecalc').disabled = true; $('dupWarn').innerHTML = '';
    setStatus(`Registro guardado de ${rec.form.placa || rec.scan.name} (escaneo ${U(rec).map(u => u.scan.name).join(' + ')}). Para cambiar el criterio vuelve a cargar la carpeta.`);
    showPage('pNueva');
    showRecord();
    updatePlacaInfo();
  }

  // ================================================================== visores 3D
  let viewer = null;
  try { viewer = new Visor3D($('cv3d')); } catch (e) { console.error(e); }
  if (viewer) viewer.onLabel = pos => {
    const el = $('v3dead');
    if (!pos) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden'); el.style.left = pos[0] + 'px'; el.style.top = pos[1] + 'px';
  };
  const segActive = (seg, btn) => seg.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
  $('segView').querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
    segActive($('segView'), b); if (!viewer) return;
    b.dataset.view === 'home' ? viewer.home() : viewer.preset(b.dataset.view);
  }));
  $('segColor').querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
    segActive($('segColor'), b); if (viewer) { viewer.opt.colorMode = +b.dataset.color; viewer.draw(); }
  }));
  // Visor 3D independiente para golpes y deformaciones (sección Estado del volco)
  let viewerCond = null;
  try {
    viewerCond = new Visor3D($('cvCond3d'));
    Object.assign(viewerCond.opt, { points: true, fill: false, colorMode: 2, size: 2.5 });
    viewerCond.showDead = false;
  } catch (e) { console.error(e); }
  $('segView2').querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
    segActive($('segView2'), b); if (!viewerCond) return;
    b.dataset.view === 'home' ? viewerCond.home() : viewerCond.preset(b.dataset.view);
  }));
  $('vSize2').addEventListener('input', () => { if (viewerCond) { viewerCond.opt.size = +$('vSize2').value; viewerCond.draw(); } });
  ['tPts', 'tFill'].forEach(id => $(id).addEventListener('click', () => {
    $(id).classList.toggle('active'); if (!viewer) return;
    viewer.opt.points = $('tPts').classList.contains('active'); viewer.opt.fill = $('tFill').classList.contains('active'); viewer.draw();
  }));
  ['vSize', 'vAlpha'].forEach(id => $(id).addEventListener('input', () => {
    if (!viewer) return; viewer.opt.size = +$('vSize').value; viewer.opt.fillAlpha = +$('vAlpha').value; viewer.draw();
  }));

  // ================================================================== mostrar registro
  const G = Graficos({ $, fmt, esc, unit: cur, fillFor: p => fillFor(p, S.ui) });
  function redraw2D() { G.drawPlan(); G.drawLong(); G.drawCross(); G.drawDead(); G.drawCondition(); drawTrain(); }

  function showRecord() {
    const rec = S.rec;
    $('resultCard').classList.remove('hidden'); $('condCard').classList.remove('hidden');
    S.curves = U(rec).map(u => Cubicaje.fillCurve(u.calc, 200)); aforoCache = {};
    U(rec).forEach((u, i) => { u.fill = fillFor(u.fill && u.fill.pct != null ? u.fill.pct : 100, i); });
    Registro.aggregate(rec);
    selectUnit(Math.min(S.ui, U(rec).length - 1));
    S.shown = rec;
    renderSaveState(); renderFirmas();
  }
  /** Muestra un volco: 3D, cortes, desglose, detalle, estado y aforo */
  function selectUnit(i) {
    S.ui = i; const u = cur();
    segActive($('segUnit'), $('segUnit').querySelector(`[data-unit="${i}"]`));
    $('unitHead').textContent = isTM() ? UNAME[i] : 'Capacidad y descuentos';
    $('condUnit').textContent = isTM() ? '· ' + UNAME[i] : '';
    $('fillTitle').textContent = 'Porcentaje de llenado asignado' + (isTM() ? ' · ' + UNAME[i].toLowerCase() : '');
    renderHeader(); renderCompare(); renderBreakdown(); renderDetail();
    if (viewer) { viewer.setData(u); segActive($('segView'), $('segView').querySelector('[data-view=home]')); }
    syncFill();
    G.drawPlan(); G.drawLong(); G.drawCross();
    G.renderCondition();
    if (viewerCond) { viewerCond.setData(u); segActive($('segView2'), $('segView2').querySelector('[data-view=home]')); }
    renderAforo();
  }
  $('segUnit').querySelectorAll('button').forEach(b => b.addEventListener('click', () => { if (S.rec && isTM()) selectUnit(+b.dataset.unit); }));

  function renderHeader() {
    const rec = S.rec, f = rec.form, us = U(rec);
    $('plateLine').textContent = (f.placa || rec.scan.name || '—') + (isTM() && f.placaRemolque ? ' / tráiler ' + f.placaRemolque : '') + (f.empresa ? ' · ' + f.empresa : '');
    const names = us.map(u => u.scan.name).filter((v, i, a) => a.indexOf(v) === i).join(' + ');
    $('metaLine').textContent = [claseName(f, S.tipo), f.conductor ? `Conductor: ${f.conductor}${f.cc ? ' (C.C. ' + f.cc + ')' : ''}` : '',
      'Escaneo ' + names + ' · ' + (rec.scan.date ? new Date(rec.scan.date).toLocaleString('es-CO') : ''), rec.scan.location].filter(Boolean).join(' · ');
    renderFinal();
  }
  function renderCompare() {
    const v = cur().summary.volume, m = manualOf(S.rec.form, S.ui);
    const d = m ? (v - m) / m * 100 : null;
    $('cmpBox').innerHTML = `<div class="cmp"><div><span>Capacidad LiDAR</span><b>${fmt(v)}</b></div><div><span>Flexómetro</span><b>${m ? fmt(m) : '—'}</b></div>
      <div><span>Diferencia</span><b class="${diffCls(d)}">${d == null ? '—' : sgnPct(d)}</b></div></div>`;
  }
  function renderBreakdown() {
    const b = cur().summary.breakdown, v = cur().summary.volume;
    const sgn = x => `<span class="${x >= 0 ? 'pos' : 'neg'}">${x >= 0 ? '+' : '−'} ${fmt(Math.abs(x))} m³</span>`;
    const rows = [
      `<tr class="base"><td>Caja rectangular<span class="sub">${fmt(b.boxLength)} × ${fmt(b.boxWidth)} × ${fmt(b.boxHeight)} m</span></td><td>${fmt(b.boxVolume)} m³</td></tr>`,
      `<tr><td>Paredes abombadas<span class="sub">espacio fuera de la línea de medida del borde</span></td><td>${sgn(b.bulge)}</td></tr>`,
      `<tr><td>Esquinas redondeadas<span class="sub">curva piso-paredes y compuerta</span></td><td>${sgn(b.corners)}</td></tr>`,
      `<tr><td>Volumen muerto: cajón del pistón<span class="sub">bloque frontal excluido del llenado</span></td><td>${sgn(b.dead || 0)}</td></tr>`,
      `<tr><td>Curva frontal<span class="sub">transición piso-frente</span></td><td>${sgn(b.front)}</td></tr>`,
      `<tr><td>Irregularidades del piso<span class="sub">abolladuras, refuerzos, residuos</span></td><td>${sgn(b.floor)}</td></tr>`,
    ];
    if (Math.abs(b.other) >= 0.005) rows.push(`<tr><td>Ajuste numérico</td><td>${sgn(b.other)}</td></tr>`);
    rows.push(`<tr class="total"><td>Volumen real (a ras)</td><td>${fmt(v)} m³</td></tr>`);
    $('bdTable').innerHTML = rows.join('');
  }
  /** Avisos de calidad de un volco: valores fuera de lo normal indican un escaneo incompleto */
  function unitWarns(u, i) {
    const s = u.summary, warns = [], out = (v, a, b) => !(v >= a && v <= b), tm = isTM(), tag = tm ? UNAME[i] + ': ' : '';
    if (s.holePct > 5) warns.push(`${tag}el ${fmt(s.holePct, 1)} % del fondo no tiene puntos y fue interpolado. Re-escanea cubriendo todo el piso.`);
    if (s.rimInliers < 0.6 * s.rimSamples) warns.push(`${tag}el borde superior de las paredes no es uniforme o no se escaneó completo; revisa el corte longitudinal.`);
    if (out(s.length, 2.5, tm ? 11 : 9)) warns.push(`${tag}largo interno inusual (${fmt(s.length)} m). Verifica que el escaneo incluya compuerta y frente.`);
    if (out(s.widthMid, 1.7, 2.8)) warns.push(`${tag}ancho interno inusual (${fmt(s.widthMid)} m). Verifica que se escanearon ambas paredes laterales.`);
    if (out(s.depthCenter, 0.5, 2.3)) warns.push(`${tag}profundidad inusual (${fmt(s.depthCenter)} m). Verifica que se vea el borde superior de las paredes.`);
    if (out(s.volume, 4, 40)) warns.push(`${tag}volumen fuera del rango esperado para un volco (${fmt(s.volume)} m³).`);
    if (Math.abs(s.pitchDeg) > 8 || Math.abs(s.rollDeg) > 8) warns.push(`${tag}el vehículo está muy inclinado; ubícalo en terreno más plano.`);
    if (s.removedPoints > 0.25 * s.points) warns.push(`${tag}más del 25 % de los puntos quedó fuera del volco: el escaneo incluye mucho entorno. Escanea solo el interior.`);
    if (!tm && !(s.breakdown.dead < 0)) warns.push('No se detectó cajón del pistón. Si la volqueta lo tiene, verifica que el escaneo cubra bien el frente; si no lo tiene, ignora este aviso.');
    const m = manualOf(S.rec.form, i);
    if (m && Math.abs(s.volume - m) / m * 100 > 2.5 * S.cfg.tolFlex) warns.push(`${tag}la diferencia con el flexómetro supera el ${fmt(2.5 * S.cfg.tolFlex, 0)} %. Revisa las medidas manuales o re-escanea.`);
    return warns;
  }
  function renderDetail() {
    const u = cur(), s = u.summary, o = u.opts, rec = S.rec;
    const kv = [
      ['Largo interno', fmt(s.length) + ' m'], ['Ancho interno (centro)', fmt(s.widthMid) + ' m'],
      ['Profundidad en el centro', fmt(s.depthCenter) + ' m'], ['Profundidad media', fmt(s.meanDepth) + ' m'],
      ['Área útil en planta', fmt(s.area) + ' m²'],
      ['Criterio', (o.planeMode === 'rim' ? 'Paralelo al borde' : 'Horizontal') + (o.limitTailgate ? ' · limitado a compuerta' : '')],
      ['Compuerta vs. borde lateral', s.tailDrop > 0 ? `${fmt(s.tailDrop * 100, 1)} cm más baja` : `${fmt(-s.tailDrop * 100, 1)} cm más alta`],
      ['Inclinación long. / lateral', `${fmt(s.pitchDeg, 1)}° / ${fmt(s.rollDeg, 1)}°`],
      ['Zona sin datos (interpolada)', fmt(s.holePct, 1) + ' %'],
      ['Ajuste del borde', `${s.rimInliers}/${s.rimSamples} · ${fmt(s.rimRms * 1000, 0)} mm`],
      ['Puntos', `${s.points.toLocaleString('es-CO')} (${s.removedPoints.toLocaleString('es-CO')} fuera del volco)`],
    ];
    const warns = U(rec).flatMap(unitWarns);
    // variación de la capacidad a ras frente a la cubicación anterior de la misma placa
    if (S.prev && S.prev.volume) {
      const d = (rec.summary.volume - S.prev.volume) / S.prev.volume * 100;
      kv.push(['Capacidad vs. cubicación anterior', `${sgnPct(d)} (${fmt(S.prev.volume)} m³ el ${fmtDate(S.prev.form.fecha || S.prev.createdAt)})`]);
      if (Math.abs(d) > S.cfg.tolPrev) warns.push(`La capacidad a ras cambió ${sgnPct(d)} frente a la cubicación anterior de esta placa (${fmt(S.prev.volume)} m³). Verifica si el volco fue modificado (realces, reparaciones) o repite el escaneo.`);
    }
    const v = vigOf(rec.form.fecha);
    if (v.state !== 'none') kv.push(['Vigente hasta', v.exp.toLocaleDateString('es-CO')]);
    $('kv').innerHTML = kv.map(([k, x]) => `<div>${k}</div><div>${x}</div>`).join('');
    $('warns').innerHTML = warns.map(w => `<div class="warnbox">${esc(w)}</div>`).join('');
  }

  // ================================================================== simulación de llenado
  // La CUBICACIÓN FINAL = capacidad a ras × % de llenado asignado (por volco; en tractomula se suman).
  // Se guarda en el registro (fill) y es la que va al historial, CSV y reporte.
  let fillRaf = 0, fillPending = 0;
  function fillFor(pct, i) {
    const cv = S.curves[i], u = U(S.rec)[i]; pct = Math.max(0, Math.min(100, pct));
    const volume = pct / 100 * cv.total, height = cv.heightForVolume(volume), toRim = cv.Hc - height;
    // volumen muerto del cajón que queda bajo este nivel → se resta del volumen bruto
    const dead = pct <= 0 ? 0 : Cubicaje.deadAtDrop(u.calc, pct >= 99.95 ? 0 : toRim);
    return { pct, volume, height, toRim, capacity: cv.total, dead, gross: volume + dead };
  }
  function applyFill(pct, src) {
    if (!S.rec || !S.curves.length) return;
    const both = isTM() && $('fillBoth').checked;
    U(S.rec).forEach((u, i) => { if (i === S.ui || both) u.fill = fillFor(pct, i); });
    Registro.aggregate(S.rec);
    syncFill(src); markDirty(); renderFirmas();
  }
  function syncFill(src) {
    const rec = S.rec, F = cur().fill;
    if (src !== 'range') $('fillPct').value = F.pct;
    if (src !== 'pct') $('fillPctNum').value = +F.pct.toFixed(1);
    if (src !== 'm3') $('fillM3').value = F.volume.toFixed(2);
    $('fillInfo').innerHTML = `bruto ${fmt(F.gross)} m³ <b style="color:#c62828">− muerto ${fmt(F.dead)} m³</b> = <b>${fmt(F.volume)} m³</b> · material a ${fmt(F.height)} m · ${F.toRim > 0.005 ? 'faltan ' + fmt(F.toRim * 100, 0) + ' cm al borde' : 'a ras del borde'}`;
    $('v3dead').innerHTML = `Volumen muerto − ${fmt(F.dead)} m³<br><small>cajón del gato bajo el nivel</small>`;
    const full = F.pct >= 99.95, name = (rec.form.placa || rec.scan.name) + (isTM() ? ' · ' + UNAME[S.ui].toLowerCase() : '');
    $('v3label').innerHTML = `${fmt(F.volume)} m³ <span style="font-weight:500;font-size:16px">${full ? 'lleno a ras (100 %)' : `de ${fmt(F.capacity)} m³ (${fpct(F.pct)} %)`}</span>` +
      `<small>${esc(name)} · material a ${fmt(F.height)} m de altura</small>`;
    renderFinal(); markAforo();
    fillPending = full ? 0 : F.toRim;
    if (!fillRaf) fillRaf = requestAnimationFrame(() => { fillRaf = 0; if (viewer && S.rec) viewer.setLevel(fillPending); G.drawDead(); drawTrain(); });
  }
  function renderFinal() {
    const rec = S.rec, u = cur(), F = u.fill, s = u.summary; if (!F) return;
    const T = total() || F;
    $('volBig').innerHTML = fmt(T.volume) + ' <small>m³</small>';
    $('volSub').textContent = isTM()
      ? `${fpct(T.pct)} % de llenado sobre ${fmt(rec.summary.volume)} m³ de capacidad a ras (2 volcos)`
      : `${fpct(F.pct)} % de llenado asignado · material a ${fmt(F.height)} m de altura`;
    if (isTM()) $('unitTbl').innerHTML = '<tr><th></th><th>A ras</th><th>Llenado</th><th>Final</th></tr>' +
      U(rec).map((x, i) => `<tr class="${i === S.ui ? 'sel' : ''}"><td>${UNAME[i]}</td><td>${fmt(x.summary.volume)}</td><td>${fpct(x.fill.pct)} %</td><td><b>${fmt(x.fill.volume)}</b></td></tr>`).join('') +
      `<tr class="tot"><td>Total tráiler</td><td>${fmt(rec.summary.volume)}</td><td>${fpct(T.pct)} %</td><td><b>${fmt(T.volume)} m³</b></td></tr>`;
    $('deadCalc').innerHTML = `
      <div class="deadcalc">
        <div><span>Volumen bruto hasta el nivel</span><b>${fmt(F.gross)} m³</b></div>
        <div class="dm"><span>− Volumen muerto (cajón del gato) bajo el nivel</span><b>− ${fmt(F.dead)} m³</b></div>
        <div class="tot"><span>= ${isTM() ? 'Cubicación del volco' : 'Cubicación final'} (${fpct(F.pct)} %)</span><b>${fmt(F.volume)} m³</b></div>
      </div>`;
    $('capKv').innerHTML = [['Capacidad a ras (100 %)', fmt(s.volume) + ' m³'], ['Volumen muerto total del cajón', fmt(-(s.breakdown.dead || 0)) + ' m³'],
      ['Altura del material (centro)', fmt(F.height) + ' m'], ['Distancia al borde', fmt(F.toRim * 100, 0) + ' cm']]
      .map(([k, v]) => `<div>${k}</div><div>${v}</div>`).join('');
    $('pesoBox').innerHTML = pesoHtml(rec.form, T.volume, rec.summary.volume);
  }
  /** Peso estimado de la carga = cubicación final × densidad suelta del material */
  function pesoInfo(f, vol, cap) {
    if (!f.densidad) return null;
    const t = vol * f.densidad, r = { t, capT: cap * f.densidad };
    if (f.cargaMax) { r.over = t - f.cargaMax; r.maxVol = f.cargaMax / f.densidad; r.maxPct = cap ? 100 * r.maxVol / cap : 0; }
    return r;
  }
  function pesoHtml(f, vol, cap) {
    const p = pesoInfo(f, vol, cap); if (!p) return '';
    let h = `<div class="peso${p.over > 0 ? ' over' : ''}"><div><span>Peso estimado de la carga</span><b>${fmt(p.t, 1)} t</b></div>
      <small>${esc(f.material || 'material')} · ${fmt(f.densidad)} t/m³ suelto · a ras serían ${fmt(p.capT, 1)} t</small>`;
    if (f.cargaMax) h += `<small>${p.over > 0 ? `⚠ Supera la carga máxima (${fmt(f.cargaMax, 1)} t) en ${fmt(p.over, 1)} t.` : `Dentro de la carga máxima (${fmt(f.cargaMax, 1)} t).`}
      La carga máxima equivale a ${fmt(p.maxVol)} m³ (${fmt(Math.min(999, p.maxPct), 0)} % de la capacidad a ras).</small>`;
    return h + '</div>';
  }
  $('fillPct').addEventListener('input', e => applyFill(+e.target.value, 'range'));
  $('fillPctNum').addEventListener('input', e => { const v = parseFloat(e.target.value); if (isFinite(v)) applyFill(v, 'pct'); });
  $('fillM3').addEventListener('input', e => {
    if (!S.rec) return;
    const v = parseFloat(e.target.value); if (!isFinite(v)) return;
    applyFill(v / S.curves[S.ui].total * 100, 'm3');
  });
  $('fillBoth').addEventListener('change', () => { if (S.rec && $('fillBoth').checked) applyFill(cur().fill.pct); });

  // ================================================================== esquema del tráiler (tractomula)
  // Vista lateral esquemática: cabezote (eje direccional + tándem de tracción) a la izquierda y
  // semirremolque con los dos volcos y su tándem trasero. Medidas en metros, x desde el bómper.
  let trainHits = [];
  function drawTrain() {
    if (!S.rec || !isTM()) return;
    const us = U(S.rec), cv = $('cvTrain'), { ctx, w, h } = G.setupCanvas(cv);
    const lens = us.map(u => u.summary.length), deps = us.map(u => u.summary.depthCenter);
    const T0 = 4.55, SEP = 0.4, DECK = 1.5, WR = 0.52;           // inicio del tráiler, separación entre volcos, altura de la plataforma, radio de rueda
    const x1 = T0 + 0.15, x2 = x1 + lens[0] + SEP, TE = x2 + lens[1] + 0.15, maxH = DECK + Math.max(...deps, 1.4);
    const sc = Math.min((w - 30) / (TE + 0.3), (h - 62) / (maxH + 0.1));
    const ox = (w - (TE + 0.3) * sc) / 2, gy = h - 10;
    const X = m => ox + m * sc, Y = m => gy - m * sc;
    const rect = (a, b, c, d, col) => { ctx.fillStyle = col; ctx.fillRect(X(a), Y(d), (c - a) * sc, (d - b) * sc); };
    const rrect = (a, b, c, d, r, col) => { ctx.fillStyle = col; ctx.beginPath(); ctx.roundRect(X(a), Y(d), (c - a) * sc, (d - b) * sc, r); ctx.fill(); };
    const wheel = x => {
      ctx.beginPath(); ctx.arc(X(x), Y(WR), WR * sc, 0, 7); ctx.fillStyle = '#1d242b'; ctx.fill();
      ctx.beginPath(); ctx.arc(X(x), Y(WR), WR * sc * 0.52, 0, 7); ctx.fillStyle = '#c9d1d6'; ctx.fill();
      ctx.beginPath(); ctx.arc(X(x), Y(WR), WR * sc * 0.16, 0, 7); ctx.fillStyle = '#5b6770'; ctx.fill();
    };
    const guard = (xa, xb) => {      // guardabarros sobre un tándem
      ctx.strokeStyle = '#39434d'; ctx.lineWidth = 2; ctx.beginPath();
      ctx.moveTo(X(xa - WR - 0.12), Y(WR + 0.25)); ctx.lineTo(X(xa - WR + 0.05), Y(2 * WR + 0.12)); ctx.lineTo(X(xb + WR - 0.05), Y(2 * WR + 0.12)); ctx.lineTo(X(xb + WR + 0.12), Y(WR + 0.25)); ctx.stroke();
    };
    // suelo
    ctx.strokeStyle = '#c5ccc8'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(X(-0.3), gy + 0.5); ctx.lineTo(X(TE + 0.3), gy + 0.5); ctx.stroke();

    // ---- tráiler: plataforma, cuello sobre la quinta rueda, patas de apoyo y tándem trasero
    const a1 = TE - 2.45, a2 = TE - 1.15;
    rect(T0, DECK - 0.22, TE, DECK, '#39434d');
    rect(TE - 3.6, DECK - 0.5, TE - 0.25, DECK - 0.22, '#4a555f');                      // bastidor de la suspensión
    rect(T0 + 2.75, 0.12, T0 + 2.9, DECK - 0.22, '#6b7781'); rect(T0 + 2.6, 0.05, T0 + 3.05, 0.14, '#6b7781');   // patas
    rect(TE - 0.12, DECK - 0.75, TE, DECK - 0.22, '#c62828');                            // defensa y luces traseras
    guard(a1, a2); wheel(a1); wheel(a2);

    // ---- cabezote: bastidor, capó, cabina, escape, tanque, eje direccional y tándem de tracción
    const CAB = '#f2a900', CABD = '#c98700', d1 = 5.15, d2 = 6.45;
    rect(0.25, 0.72, 7.05, 1.0, '#39434d');                                              // bastidor
    rect(d1 - 0.5, 1.0, d2 + 0.3, DECK - 0.22, '#5b6770');                               // quinta rueda
    rrect(0.05, 0.55, 0.32, 1.05, 2, '#9aa5ad');                                         // bómper
    rrect(0.28, 0.95, 2.35, 2.0, 5, CAB);                                                // capó
    rect(0.28, 1.05, 0.5, 1.9, '#d7dde1');                                               // parrilla
    ctx.strokeStyle = CABD; ctx.lineWidth = 1; for (let k = 1; k <= 3; k++) { ctx.beginPath(); ctx.moveTo(X(0.3), Y(1.05 + k * 0.21)); ctx.lineTo(X(0.5), Y(1.05 + k * 0.21)); ctx.stroke(); }
    rrect(2.25, 0.95, 3.95, 2.85, 6, CAB);                                               // cabina
    rrect(2.25, 2.85, 3.95, 3.0, 3, CABD);                                               // visera / techo
    ctx.fillStyle = '#cfe3f3'; ctx.beginPath();                                          // parabrisas y ventana
    ctx.moveTo(X(2.4), Y(2.05)); ctx.lineTo(X(2.62), Y(2.7)); ctx.lineTo(X(3.55), Y(2.7)); ctx.lineTo(X(3.55), Y(2.05)); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = CABD; ctx.lineWidth = 1.5; ctx.strokeRect(X(2.95), Y(2.0), 0.85 * sc, 0.95 * sc);   // puerta
    rect(3.98, 0.95, 4.14, 3.35, '#aeb8bf'); rect(3.95, 3.3, 4.17, 3.42, '#8894a0');     // escape
    rrect(2.6, 0.5, 3.9, 0.95, 5, '#b9c2c8');                                            // tanque de combustible
    ctx.fillStyle = CABD; ctx.beginPath(); ctx.arc(X(1.25), Y(WR), (WR + 0.16) * sc, Math.PI, 0); ctx.fill();    // guardabarros delantero
    wheel(1.25); guard(d1, d2); wheel(d1); wheel(d2);

    // ---- volcos sobre la plataforma: 1 = delantero (junto a la cabina), 2 = trasero
    trainHits = [];
    [[0, x1], [1, x2]].forEach(([i, x]) => {
      const u = us[i], L = lens[i], D = deps[i], F = u.fill, sel = i === S.ui;
      const fh = Math.max(0, Math.min(1, F.height / D)) * D, px = X(x), pw = L * sc, base = Y(DECK), ph = D * sc, fpx = fh * sc;
      ctx.fillStyle = '#eef1ef'; ctx.fillRect(px, base - ph, pw, ph);
      ctx.fillStyle = F.pct >= 99.95 ? '#7fb0f5' : '#cc8f40'; ctx.fillRect(px, base - fpx, pw, fpx);
      ctx.strokeStyle = 'rgba(57,67,77,.35)'; ctx.lineWidth = 1;                         // nervios del volco
      for (let k = 1; k * 0.8 < L - 0.2; k++) { ctx.beginPath(); ctx.moveTo(px + k * 0.8 * sc, base - ph); ctx.lineTo(px + k * 0.8 * sc, base); ctx.stroke(); }
      ctx.lineWidth = sel ? 3.5 : 2; ctx.strokeStyle = sel ? '#2f9a41' : '#39434d';
      ctx.beginPath(); ctx.moveTo(px, base - ph - 0.18 * sc); ctx.lineTo(px, base); ctx.lineTo(px + pw, base); ctx.lineTo(px + pw, base - ph); ctx.stroke();   // frente más alto hacia la cabina
      ctx.textAlign = 'center';
      ctx.font = '700 12px Segoe UI'; ctx.fillStyle = sel ? '#237a33' : '#1b2420'; ctx.fillText(UNAME[i].toUpperCase(), px + pw / 2, base - ph - 26);
      ctx.font = '12px Segoe UI'; ctx.fillStyle = '#64706a'; ctx.fillText(`a ras ${fmt(u.summary.volume)} m³ · ${fmt(L)} m`, px + pw / 2, base - ph - 11);
      ctx.font = '800 15px Segoe UI'; ctx.fillStyle = fpx > 30 ? '#fff' : '#1b2420';
      ctx.fillText(`${fmt(F.volume)} m³ (${fpct(F.pct)} %)`, px + pw / 2, fpx > 30 ? base - fpx / 2 + 5 : base - fpx - 8);
      trainHits.push({ i, x0: px, x1: px + pw });
    });
    ctx.textAlign = 'left';
  }
  $('cvTrain').addEventListener('click', e => {
    const r = $('cvTrain').getBoundingClientRect(), x = e.clientX - r.left, hit = trainHits.find(t => x >= t.x0 && x <= t.x1);
    if (hit && hit.i !== S.ui) selectUnit(hit.i);
  });
  window.addEventListener('resize', () => { if (S.rec && S.shown === S.rec) drawTrain(); });

  // ================================================================== tabla de aforo
  let aforoCache = {};
  function aforoRows(i, step) {
    const k = i + '|' + step;
    return aforoCache[k] || (aforoCache[k] = Cubicaje.aforo(U(S.rec)[i].calc, step));
  }
  function renderAforo() {
    const rows = aforoRows(S.ui, parseFloat($('aforoStep').value));
    $('aforoTable').innerHTML = `<thead><tr><th class="num">Distancia del borde al material (cm)</th><th class="num">Altura del material (m)</th><th class="num">Volumen (m³)</th><th class="num">% de la capacidad</th></tr></thead><tbody>` +
      rows.map(r => `<tr><td class="num">${fmt(r.toRim * 100, 0)}</td><td class="num">${fmt(r.height)}</td><td class="num"><b>${fmt(r.volume)}</b></td><td class="num">${fmt(r.pct, 1)} %</td></tr>`).join('') + '</tbody>';
    markAforo();
  }
  function markAforo() {
    const trs = $('aforoTable').querySelectorAll('tbody tr'); if (!trs.length || !S.rec) return;
    const k = Math.min(trs.length - 1, Math.max(0, Math.round(cur().fill.toRim / parseFloat($('aforoStep').value))));
    trs.forEach((t, i) => t.classList.toggle('sel', i === k));
  }
  $('aforoStep').addEventListener('change', () => { if (S.rec) renderAforo(); });
  $('btnAforoCsv').addEventListener('click', () => {
    if (!S.rec) return;
    const step = parseFloat($('aforoStep').value), n = v => v.toFixed(3).replace('.', ',');
    const lines = [['placa', 'volco', 'distancia_borde_cm', 'altura_material_m', 'volumen_m3', 'pct_capacidad']];
    U(S.rec).forEach((u, i) => aforoRows(i, step).forEach(r => lines.push([S.rec.form.placa || u.scan.name, isTM() ? i + 1 : 1, (r.toRim * 100).toFixed(0), n(r.height), n(r.volume), r.pct.toFixed(1).replace('.', ',')])));
    Registro.download(new Blob(['﻿' + lines.map(l => l.join(';')).join('\r\n')], { type: 'text/csv' }), `aforo_${normPlaca(S.rec.form.placa) || 'volco'}_${today()}.csv`);
  });

  // ================================================================== historial
  async function safeList() { try { S.hist = await Registro.list(); } catch (e) { console.error(e); S.hist = []; } return S.hist; }
  async function refreshCount() { $('histCount').textContent = (await safeList()).length; }
  async function refreshDatalists() {
    const h = S.hist.length ? S.hist : await safeList();
    const fill = (id, key) => $(id).innerHTML = [...new Set(h.map(x => x.form[key]).filter(Boolean))].sort().map(v => `<option value="${esc(v)}">`).join('');
    fill('lstEmpresas', 'empresa'); fill('lstConductores', 'conductor'); fill('lstInspectores', 'inspector');
  }
  const hDate = h => String(h.form.fecha || h.createdAt).slice(0, 10);
  /** Datos derivados por registro: diferencia con flexómetro, vigencia, variación frente a la anterior y si es la última de su placa */
  function enrich(all) {
    const groups = new Map();
    for (const h of all) { const k = tipoOf(h) + '|' + normPlaca(h.form.placa); (groups.get(k) || groups.set(k, []).get(k)).push(h); }
    const out = new Map();
    for (const g of groups.values()) {
      g.sort((a, b) => hDate(a).localeCompare(hDate(b)) || a.createdAt.localeCompare(b.createdAt));
      g.forEach((h, i) => {
        const m = manualTotal(h.form, tipoOf(h)), p = i ? g[i - 1] : null;
        out.set(h.id, { diff: m ? (h.volume - m) / m * 100 : null, manual: m, vig: vigOf(hDate(h)), last: i === g.length - 1,
          prevDiff: p && p.volume ? (h.volume - p.volume) / p.volume * 100 : null });
      });
    }
    return out;
  }
  async function renderHist() {
    const all = await safeList(), q = $('hSearch').value.trim().toLowerCase(), E = enrich(all);
    const fT = $('hTipo').value, fE = $('hEstado').value, fV = $('hVig').value, fL = $('hLast').checked;
    const rows = all.filter(h => (!q || [h.form.placa, h.form.placaRemolque, h.form.empresa, h.form.conductor, h.form.cc, h.scan.name].some(v => String(v || '').toLowerCase().includes(q)))
      && (!fT || claseKey(h.form, tipoOf(h)) === fT) && (!fE || h.rating === fE) && (!fV || E.get(h.id).vig.state === fV) && (!fL || E.get(h.id).last));
    const val = { tipo: h => claseName(h.form, tipoOf(h)), placa: h => normPlaca(h.form.placa), fecha: h => hDate(h) + h.createdAt, empresa: h => String(h.form.empresa || '').toLowerCase(),
      final: h => h.finalVolume ?? h.volume, cap: h => h.volume, rating: h => ['Bueno', 'Regular', 'Con daños'].indexOf(h.rating), vig: h => E.get(h.id).vig.days ?? 1e9 }[S.sort.key];
    rows.sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * S.sort.dir; });
    document.querySelectorAll('#histTable th[data-sort]').forEach(th => th.dataset.dir = th.dataset.sort === S.sort.key ? (S.sort.dir > 0 ? 'asc' : 'desc') : '');
    // indicadores (sobre todo el historial)
    const lasts = all.filter(h => E.get(h.id).last), nT = lasts.filter(h => tipoOf(h) === 'tractomula').length;
    const diffs = all.map(h => E.get(h.id).diff).filter(d => d != null), avgDiff = diffs.length ? diffs.reduce((a, b) => a + b, 0) / diffs.length : null;
    const exp = lasts.filter(h => E.get(h.id).vig.state === 'exp').length, soon = lasts.filter(h => E.get(h.id).vig.state === 'soon').length;
    $('kpis').innerHTML = [[all.length, 'cubicaciones'], [lasts.length, `volquetas · ${nT} articuladas (tractomula)`],
      [fmt(lasts.reduce((a, h) => a + h.volume, 0), 1) + ' m³', 'capacidad a ras de la flota'],
      [avgDiff == null ? '—' : sgnPct(avgDiff), 'dif. promedio vs flexómetro'], [lasts.filter(h => h.rating === 'Con daños').length, 'vehículos con daños en el volco'],
      [`${exp} / ${soon}`, 'cubicaciones vencidas / por vencer']]
      .map(([b, s]) => `<div><b>${b}</b><span>${s}</span></div>`).join('');
    $('histBody').innerHTML = rows.map(h => {
      const e = E.get(h.id), cls = h.rating === 'Con daños' ? 'daños' : h.rating, tm = tipoOf(h) === 'tractomula';
      const pd = e.prevDiff;
      return `<tr class="${S.rec && S.rec.id === h.id ? 'sel' : ''}">
        <td>${h.thumb ? `<img class="thumb" src="${h.thumb}" alt="">` : ''}</td>
        <td><span class="tipochip ${tm ? 'tm' : ''}">${esc(claseName(h.form, tipoOf(h)).replace('Volqueta ', '').replace(/^./, c => c.toUpperCase()))}</span></td>
        <td><b>${esc(h.form.placa)}</b>${tm && h.form.placaRemolque ? `<small class="sub2">tráiler ${esc(h.form.placaRemolque)}</small>` : ''}</td><td>${fmtDate(h.form.fecha || h.createdAt)}</td><td>${esc(h.form.empresa)}</td>
        <td>${esc(h.form.conductor)}${h.form.cc ? `<small class="sub2">C.C. ${esc(h.form.cc)}</small>` : ''}</td>
        <td class="num"><b>${fmt(h.finalVolume ?? h.volume)}</b>${tm && h.units ? `<small class="sub2">${h.units.map(u => fmt(u.finalVolume)).join(' + ')}</small>` : ''}</td><td class="num">${fmt(h.fillPct ?? 100, 1)} %</td>
        <td class="num">${fmt(h.volume)}</td><td class="num">${e.manual ? fmt(e.manual) : '—'}</td>
        <td class="num ${diffCls(e.diff)}">${e.diff == null ? '—' : sgnPct(e.diff)}</td>
        <td class="num ${pd == null ? '' : Math.abs(pd) <= S.cfg.tolPrev ? 'diff-ok' : 'diff-bad'}">${pd == null ? '—' : sgnPct(pd)}</td>
        <td><span class="chip ${cls}">${esc(h.rating)}</span></td>
        <td>${e.vig.state === 'none' ? '—' : `<span class="vig ${e.vig.state}" title="Vigente hasta ${e.vig.exp.toLocaleDateString('es-CO')}">${e.vig.text}</span>`}</td>
        <td style="white-space:nowrap"><button class="small primary" data-open="${h.id}">Abrir 3D</button> <button class="small" data-dl="${h.id}" title="Descargar archivo .cubicaje">Descargar</button> <button class="small danger" data-del="${h.id}">Eliminar</button></td></tr>`;
    }).join('') || `<tr><td colspan="15" style="color:var(--muted);padding:18px">${all.length ? 'Sin resultados para la búsqueda o los filtros.' : 'Aún no hay cubicaciones guardadas.'}</td></tr>`;
    $('histBody').querySelectorAll('[data-open]').forEach(b => b.onclick = () => openRecord(b.dataset.open));
    $('histBody').querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
      const h = all.find(x => x.id === b.dataset.del);
      if (!confirm(`¿Eliminar definitivamente la cubicación de ${h.form.placa} (${fmtDate(h.form.fecha || h.createdAt)})? No se puede deshacer.`)) return;
      const folder = await Registro.getFolder();
      const folderOk = folder ? await Registro.folderReady(folder, true).catch(() => false) : false;
      await Registro.remove(h.id);
      if (folderOk) {
        try { await Registro.removeFromFolder(folder, h.id); await Registro.backupToFolder(folder, null, buildCsv(await safeList())); } catch (e) { console.error(e); }
      }
      if (S.rec && S.rec.id === h.id) { S.saved = false; renderSaveState(); }
      renderHist(); refreshCount();
    });
    $('histBody').querySelectorAll('[data-dl]').forEach(b => b.onclick = async () => {
      const rec = await Registro.get(b.dataset.dl);
      Registro.download(await Registro.toFileBlob(rec), Registro.fileName(rec));
    });
    $('histCount').textContent = all.length;
    renderBackup();
  }
  ['hSearch', 'hTipo', 'hEstado', 'hVig', 'hLast'].forEach(id => $(id).addEventListener('input', renderHist));
  document.querySelectorAll('#histTable th[data-sort]').forEach(th => th.addEventListener('click', () => {
    S.sort = { key: th.dataset.sort, dir: S.sort.key === th.dataset.sort ? -S.sort.dir : 1 }; renderHist();
  }));
  $('btnCsv').addEventListener('click', async () => {
    const h = await safeList(); if (!h.length) { alert('No hay registros para exportar.'); return; }
    Registro.download(new Blob(['﻿' + buildCsv(h)], { type: 'text/csv' }), `cubicaciones_lidar_${today()}.csv`);
  });
  function buildCsv(h) {
    const head = ['tipo', 'clase', 'placa', 'placa_remolque', 'fecha', 'vigente_hasta', 'empresa', 'conductor', 'cc', 'cubicado_por', 'cubicacion_final_m3', 'llenado_asignado_%', 'altura_material_m',
      'capacidad_a_ras_m3', 'caja_LxAxH_m3', 'volumen_muerto_m3',
      'volco1_a_ras_m3', 'volco1_final_m3', 'volco2_a_ras_m3', 'volco2_final_m3',
      'largo_manual_m', 'ancho_manual_m', 'alto_manual_m', 'volumen_util_manual_m3', 'volumen_muerto_m3', 'largo2_manual_m', 'ancho2_manual_m', 'alto2_manual_m', 'volumen2_util_manual_m3', 'volumen2_muerto_m3', 'dif_%', 'var_vs_anterior_%',
      'largo_lidar_m', 'ancho_lidar_m', 'prof_media_m', 'material', 'densidad_t_m3', 'peso_estimado_t', 'carga_maxima_t',
      'estado', 'golpes', 'area_deformada_%', 'escaneo', 'fecha_escaneo', 'ubicacion', 'lat', 'lon', 'observaciones'];
    const n3 = v => v == null || !isFinite(v) ? '' : Number(v).toFixed(3).replace('.', ',');
    const n1 = v => v == null || !isFinite(v) ? '' : Number(v).toFixed(1).replace('.', ',');
    const E = enrich(h);
    const rows = h.map(e => {
      const f = e.form, x = E.get(e.id), us = e.units || [{ volume: e.volume, finalVolume: e.finalVolume ?? e.volume, scan: e.scan.name }], fin = e.finalVolume ?? e.volume;
      return [tipoOf(e), claseName(f, tipoOf(e)), f.placa, f.placaRemolque, f.fecha, x.vig.exp ? x.vig.exp.toISOString().slice(0, 10) : '', f.empresa, f.conductor, f.cc, f.inspector, n3(fin), n1(e.fillPct ?? 100),
        n3(e.fillHeight), n3(e.volume), n3(e.box), n3(-(e.dead || 0)),
        n3(us[0].volume), n3(us[0].finalVolume), n3(us[1] && us[1].volume), n3(us[1] && us[1].finalVolume),
        n3(f.largo), n3(f.ancho), n3(f.alto), n3(f.volManual), n3(f.volMuerto), n3(f.largo2), n3(f.ancho2), n3(f.alto2), n3(f.volManual2), n3(f.volMuerto2), n1(x.diff), n1(x.prevDiff),
        n3(e.length), n3(e.width), n3(e.depth), f.material, n3(f.densidad), f.densidad ? n3(fin * f.densidad) : '', n3(f.cargaMax),
        e.rating, e.dents, n3(e.condPct), us.map(u => u.scan).filter((v, i, a) => a.indexOf(v) === i).join(' + '), e.scan.date, e.scan.location, e.scan.lat ?? '', e.scan.lon ?? '', f.obs];
    });
    return [head, ...rows].map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
  }

  // ================================================================== respaldo
  async function renderBackup() {
    const box = $('backupState'), h = await Registro.getFolder();
    if (esMovil || !Registro.folderSupported()) {
      box.innerHTML = esMovil
        ? `<div class="alert info">En tableta y celular: al pulsar <b>Guardar</b> se prepara el respaldo de la placa y aparece el botón <b>Enviar a OneDrive</b> (o <b>Abrir OneDrive</b>) para dejarlo en <b>${esc(carpeta008())}</b>.</div>`
        : '<div class="alert warn">Este navegador no permite carpeta de respaldo automática. Usa Edge o Chrome, o descarga cada registro con "Descargar".</div>';
      $('btnFolder').disabled = true; $('btnBackupAll').disabled = true; $('btnImportFolder').disabled = true; return;
    }
    const ruta = S.cfg.rutaRespaldo || '';
    if (!h) {
      box.innerHTML = '<div class="alert warn">⚠ <b>No hay carpeta de respaldo configurada.</b> Los registros solo están en este navegador; si se borran sus datos, se pierden.' +
        (ruta ? `<br>Pulsa <b>Configurar carpeta de respaldo…</b> y elige: <code>${esc(ruta)}</code>` : ' Configura una carpeta (por ejemplo en OneDrive o una carpeta compartida).') + '</div>';
    } else {
      const ok = await Registro.folderReady(h, false).catch(() => false);
      box.innerHTML = (carpetaEsperada(h) ? '' : `<div class="alert warn">⚠ La carpeta elegida es <b>${esc(h.name)}</b>, pero la configurada es <code>${esc(ruta)}</code>. Pulsa "Configurar carpeta de respaldo…" y elige la correcta.</div>`) + (ok
        ? `<div class="alert ok">✓ Carpeta de respaldo: <b>${esc(h.name)}</b>. Cada cubicación guardada se copia automáticamente en <code>${esc(h.name)}/PLACA/</code> (informe, ZIP del escaneo LiDAR y .cubicaje) y se actualiza <code>historial_cubicaciones.csv</code>.</div>`
        : `<div class="alert info">Carpeta de respaldo: <b>${esc(h.name)}</b>. El navegador pedirá confirmar el permiso la próxima vez que guardes.</div>`);
    }
  }
  /** ¿la carpeta elegida es la última parte de la ruta configurada? (sin distinguir mayúsculas ni tildes) */
  function carpetaEsperada(h) {
    const ruta = (S.cfg.rutaRespaldo || '').trim(); if (!ruta || !h) return true;
    const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
    return norm(ruta.split(/[\\/]/).filter(Boolean).pop() || '') === norm(h.name);
  }
  $('btnFolder').addEventListener('click', async () => {
    try {
      const h = await Registro.chooseFolder();
      if (!carpetaEsperada(h)) alert(`Elegiste la carpeta "${h.name}", pero la ruta configurada es:\n${S.cfg.rutaRespaldo}\n\nSi no es la correcta, pulsa de nuevo "Configurar carpeta de respaldo…".`);
      const n = (await safeList()).length;
      if (n && confirm(`Carpeta "${h.name}" configurada. ¿Copiar ahora los ${n} registros existentes a esa carpeta?`)) await backupAll(h);
    } catch (e) { if (e.name !== 'AbortError') alert('No se pudo configurar la carpeta: ' + e.message); }
    renderBackup();
  });
  async function backupAll(h) {
    if (!h) { h = await Registro.getFolder(); if (!h) { alert('Primero configura la carpeta de respaldo.'); return; } }
    if (!await Registro.folderReady(h, true)) { alert('Sin permiso para escribir en la carpeta.'); return; }
    const all = await safeList(), csv = buildCsv(all); let k = 0;
    for (const m of all) {
      $('backupState').innerHTML = `<div class="alert info">Copiando registros… ${++k}/${all.length}</div>`;
      const rec = await Registro.get(m.id); await Registro.backupToFolder(h, rec, k === all.length ? csv : null);
    }
    if (!all.length) await Registro.backupToFolder(h, null, csv).catch(() => { });
    alert(`Respaldo completo: ${all.length} registro(s) en "${h.name}".`);
    renderBackup();
  }
  $('btnBackupAll').addEventListener('click', () => backupAll().catch(e => alert('Error en el respaldo: ' + e.message)));
  $('btnImport').addEventListener('click', () => $('fImport').click());
  $('fImport').addEventListener('change', async e => {
    const files = [...e.target.files]; e.target.value = ''; if (!files.length) return;
    await doImport(files);
  });
  $('btnImportFolder').addEventListener('click', async () => {
    try {
      const h = await Registro.getFolder() || await Registro.chooseFolder();
      if (!await Registro.folderReady(h, true)) return;
      await doImport(await Registro.readFolderFiles(h));
    } catch (e) { if (e.name !== 'AbortError') alert('No se pudo leer la carpeta: ' + e.message); }
  });
  async function doImport(files) {
    $('backupState').innerHTML = `<div class="alert info">Importando ${files.length} archivo(s)…</div>`;
    // respaldos de tableta (PLACA_fecha_respaldo.zip): se importa el .cubicaje y, si hay carpeta, se copian informe y escaneo a la carpeta de la placa
    const zips = files.filter(f => /\.zip$/i.test(f.name)), errores = [];
    files = files.filter(f => !/\.zip$/i.test(f.name));
    const paraCarpeta = [];
    for (const z of zips) {
      try {
        const ix = await Cubicaje.zipIndex(z), cub = ix.entries.filter(e => e.base.endsWith('.cubicaje'));
        if (!cub.length) throw new Error('no es un respaldo de la app (no tiene .cubicaje)');
        for (const c of cub) {
          const id8 = (c.base.match(/_([0-9a-f]{8})\.cubicaje$/i) || [])[1], f = await ix.read(c);
          files.push(f);
          const otros = ix.entries.filter(e => e !== c && id8 && e.base.includes('_' + id8));
          paraCarpeta.push({ f, informe: otros.find(e => e.base.endsWith('_informe.html')), escaneos: otros.filter(e => /_escaneo_LIDAR.*\.zip$/i.test(e.base)), ix });
        }
      } catch (e) { errores.push(z.name + ': ' + e.message); }
    }
    const r = await Registro.importFiles(files); r.errores.push(...errores);
    let copiados = 0;
    if (paraCarpeta.length) {
      const h = await Registro.getFolder();
      if (h && await Registro.folderReady(h, true).catch(() => false)) {
        for (const p of paraCarpeta) {
          try {
            const rec = await Registro.fromFileBlob(p.f);
            const escaneos = []; for (const e of p.escaneos) escaneos.push({ suf: e.base.replace(/^.*_escaneo_LIDAR(.*)\.zip$/i, '$1'), blob: await p.ix.read(e) });
            await Registro.backupToFolder(h, rec, null, { informe: p.informe ? await p.ix.read(p.informe) : null, escaneos });
            copiados++;
          } catch (e) { r.errores.push(p.f.name + ' (carpeta): ' + e.message); }
        }
        await Registro.backupToFolder(h, null, buildCsv(await safeList())).catch(() => { });
      }
    }
    alert(`Importación terminada: ${r.nuevos} nuevo(s), ${r.actualizados} actualizado(s), ${files.length - r.nuevos - r.actualizados - (r.errores.length - errores.length)} ya existían.` +
      (copiados ? `\n${copiados} respaldo(s) de tableta copiados a la carpeta de su placa.` : '') +
      (paraCarpeta.length && !copiados ? '\nConfigura la carpeta de respaldo para copiar también el informe y el escaneo a la carpeta de la placa.' : '') +
      (r.errores.length ? `\n\nErrores:\n${r.errores.join('\n')}` : ''));
    renderHist(); refreshCount(); refreshDatalists(); renderBackup();
  }

  // ================================================================== reporte
  /** Captura de un visor con una configuración temporal (vista, nube, material, color) y la restaura */
  function snapshotWith(v, cfg, maxW) {
    if (!v || !v.nPts) return '';
    const st = JSON.parse(JSON.stringify(v.state)), op = Object.assign({}, v.opt), drop = v.drop, sd = v.showDead;
    try {
      v.bg = cfg.bg || null;
      if (cfg.view) { v.home(); if (cfg.view !== 'home') v.preset(cfg.view); }
      if (cfg.zoom) v.state.dist *= cfg.zoom;      // < 1 acerca la cámara: el modelo llena el cuadro del reporte
      Object.assign(v.opt, cfg.opt || {});
      if (cfg.showDead != null) v.showDead = cfg.showDead;
      if (cfg.drop != null) v._buildFill(cfg.drop);
      return v.snapshot(maxW);
    } finally {
      v.bg = null; Object.assign(v.state, st); v.state.target = st.target.slice(); Object.assign(v.opt, op); v.showDead = sd;
      v._buildFill(drop); v.draw();
    }
  }
  const tr = (k, v) => `<tr><td>${k}</td><td>${v}</td></tr>`;
  const RP_ZOOM = 0.72;         // acercamiento de los modelos 3D en el reporte
  const RP_BG = [1, 1, 1];      // fondo blanco para los modelos 3D del reporte impreso
  /** Secciones del reporte para un volco (deja ese volco seleccionado en pantalla mientras captura) */
  function unitReport(i, f) {
    selectUnit(i);
    const u = cur(), s = u.summary, b = s.breakdown, c = u.condition, F = u.fill, tm = isTM();
    const fullDrop = F.pct >= 99.95 ? 0 : F.toRim;
    // 1) volco solo (nube, color real) · 2) volco con el llenado asignado · 3) golpes y deformaciones
    const imgVolco = snapshotWith(viewer, { bg: RP_BG, zoom: RP_ZOOM, view: 'home', opt: { points: true, fill: false, colorMode: 0, size: 2 } }, 900);
    const imgFill = snapshotWith(viewer, { bg: RP_BG, zoom: RP_ZOOM, view: 'home', opt: { points: true, fill: true, colorMode: 0, fillAlpha: 1 }, drop: fullDrop }, 900);
    const imgGolpes = snapshotWith(viewerCond, { bg: RP_BG, zoom: 0.88, view: 'home', opt: { points: true, fill: false, colorMode: 2, size: 2.5 } }, 900);
    G.drawPlan(); G.drawLong(); G.drawCross(); G.drawDead(); G.drawCondition();
    const png = id => $(id).toDataURL('image/png');
    const D = Visor3D.deadShapeOf(u), m = manualOf(f, i), d = m ? (s.volume - m) / m * 100 : null;
    const af = aforoRows(i, 0.10), half = Math.ceil(af.length / 2);
    const afTbl = rows => `<table class="rp-aforo"><tr><th>Borde → material</th><th>Altura</th><th>Volumen</th><th>%</th></tr>${rows.map(r => `<tr><td>${fmt(r.toRim * 100, 0)} cm</td><td>${fmt(r.height)} m</td><td><b>${fmt(r.volume)} m³</b></td><td>${fmt(r.pct, 0)} %</td></tr>`).join('')}</table>`;
    return `
      ${tm ? `<h2 class="rp-unit rp-break">${UNAME[i]} · ${fmt(F.volume)} m³ <small>(${fpct(F.pct)} % de ${fmt(s.volume)} m³ a ras) · escaneo ${esc(u.scan.name)}</small></h2>` : ''}
      <div class="rp-grid">
        ${tm ? `<div class="rp-box rp-full"><table>
          ${tr('Volumen bruto hasta el nivel asignado', fmt(F.gross) + ' m³')}${tr('<span style="color:#b71c1c">− Volumen muerto (cajón del gato) bajo el nivel</span>', '<span style="color:#b71c1c">− ' + fmt(F.dead) + ' m³</span>')}
          ${tr(`<b>= Cubicación del ${UNAME[i].toLowerCase()}</b>`, '<b>' + fmt(F.volume) + ' m³</b>')}
          ${tr('Altura del material (centro)', fmt(F.height) + ' m · faltan ' + fmt(F.toRim * 100, 0) + ' cm al borde')}
          ${tr('Medición manual (flexómetro)', m ? fmt(m) + ' m³ · diferencia ' + sgnPct(d) : '—')}
          ${tr('Largo / ancho / prof. centro', `${fmt(s.length)} / ${fmt(s.widthMid)} / ${fmt(s.depthCenter)} m`)}</table></div>` : ''}
        <div class="rp-box"><h3>Modelo 3D del volco (nube de puntos LiDAR)</h3>${imgVolco ? `<img class="rp-img" src="${imgVolco}">` : '—'}</div>
        <div class="rp-box"><h3>Modelo 3D con llenado asignado (${fmt(F.pct, 0)} % · ${fmt(F.volume)} m³)</h3>${imgFill ? `<img class="rp-img" src="${imgFill}">` : '—'}</div>
        <div class="rp-box rp-full ${tm ? '' : 'rp-break'}"><h3>Planta: profundidad de llenado (amarillo = poco profundo · rojo = profundo · rayado = volumen muerto)</h3><img class="rp-img rp-w" src="${png('cvPlan')}"></div>
        <div class="rp-box"><h3>Corte longitudinal (centro): compuerta → frente</h3><img class="rp-img rp-w" src="${png('cvLong')}"></div>
        <div class="rp-box"><h3>Corte transversal (mitad del largo)</h3><img class="rp-img rp-w" src="${png('cvCross')}"></div>
        <div class="rp-box rp-full"><h3>Volumen muerto: cajón del gato hidráulico</h3>
          ${D ? `<table style="margin-bottom:6px">${tr('Forma', 'cuña trapezoidal ajustada con la nube de puntos')}
            ${tr('Base / arriba (desde la pared del frente)', `${fmt(D.lFront - D.a)} m / ${fmt(D.lFront - Math.min(D.lFront, D.a + D.b * D.hTop))} m`)}
            ${tr('Alto / ancho', `${fmt(D.hTop)} m / ${fmt(D.w1 - D.w0)} m`)}
            ${tr('Volumen muerto total', fmt(-(b.dead || 0)) + ' m³')}
            ${tr(`<b>Descontado al ${fmt(F.pct, 0)} % de llenado</b>`, '<b>− ' + fmt(F.dead || 0) + ' m³</b>')}</table>` : ''}
          <img class="rp-img rp-w" src="${png('cvDead')}"></div>
        <div class="rp-box"><h3>Caja rectangular vs. volumen real</h3><table>
          ${tr(`Caja rectangular (${fmt(b.boxLength)} × ${fmt(b.boxWidth)} × ${fmt(b.boxHeight)} m)`, fmt(b.boxVolume) + ' m³')}
          ${tr('Paredes abombadas', fmt(b.bulge) + ' m³')}${tr('Esquinas redondeadas', fmt(b.corners) + ' m³')}
          ${tr('Volumen muerto (cajón del pistón)', fmt(b.dead || 0) + ' m³')}${tr('Curva frontal', fmt(b.front) + ' m³')}
          ${tr('Irregularidades del piso', fmt(b.floor) + ' m³')}${tr('<b>Volumen real a ras</b>', '<b>' + fmt(s.volume) + ' m³</b>')}</table></div>
        <div class="rp-box"><h3>Estado del volco: ${esc(c.rating)}</h3><table>
          ${tr('Área deformada (> 1,5 cm)', fmt(c.pctOver, 1) + ' %')}${tr('Deformación máxima', fmt(c.maxAbs * 100, 1) + ' cm')}
          ${tr('Golpes detectados (> 2 cm)', c.totalDents)}</table>
          <img class="rp-img" src="${png('cvCond')}" style="margin-top:6px;background:#fff"></div>
        <div class="rp-box rp-full"><h3>Modelo 3D de golpes y deformaciones (amarillo = leve · rojo = mayor)</h3>${imgGolpes ? `<img class="rp-img" src="${imgGolpes}" style="max-height:330px;object-fit:contain">` : '—'}</div>
        <div class="rp-box rp-full"><h3>Tabla de aforo: distancia libre del borde al material (centro del volco) → volumen neto</h3>
          <div class="rp-two">${afTbl(af.slice(0, half))}${afTbl(af.slice(half))}</div></div>
      </div>`;
  }
  $('btnPrint').addEventListener('click', async () => {
    if (!S.rec || !await buildReport(true)) return;
    setTimeout(() => window.print(), 150);
  });
  /** logo como data URL (para que el informe guardado en la carpeta lo lleve incluido) */
  async function logoData() {
    if (S.cfg.logo) return S.cfg.logo;
    try {
      const r = await fetch('logo-ccsn.png'); if (!r.ok) return null;
      const b = await r.blob(); return await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => res(null); fr.readAsDataURL(b); });
    } catch (e) { return null; }
  }
  /** Arma el reporte en #report. preguntar: avisar si hay firmas que ya no valen (imprimir); devuelve false si el usuario cancela */
  async function buildReport(preguntar) {
    const rec = S.rec, f = readForm(), tm = isTM(), us = U(rec), keep = S.ui;
    rec.form = f; Registro.aggregate(rec);
    // firmas: solo salen las que aceptaron la cubicación final actual
    const firmas = rec.firmas || {}, viejas = Object.keys(FIRMAS).filter(k => firmas[k] && !firmaVigente(firmas[k]));
    if (preguntar && viejas.length && !confirm(`La cubicación cambió después de firmar (${viejas.map(k => FIRMAS[k]).join(', ')}).\n` +
      'Esas firmas NO saldrán en el reporte. ¿Imprimir así?\n\n(Cancelar para volver y firmar de nuevo.)')) return false;
    const sigBlock = (k, txt) => {
      const x = firmas[k], ok = x && firmaVigente(x);
      return `<div class="rp-sig">${ok ? `<img src="${x.img}" alt="">` : '<div class="rp-sigsp"></div>'}<div class="rp-sigl">${txt}</div>` +
        (ok ? `<small>Firmado en tableta ${fmtDT(x.at)} · acepta ${fmt(x.vol)} m³</small>` : '') + '</div>';
    };
    const T = total(), s = rec.summary, v = vigOf(f.fecha), mt = manualTotal(f, S.tipo), d = mt ? (s.volume - mt) / mt * 100 : null, peso = pesoInfo(f, T.volume, s.volume);
    // gráficos 2D: se abren y redibujan aunque la sección "Planta y cortes" esté plegada
    const cuts = document.querySelector('.cuts'), wasOpen = cuts.open; cuts.open = true;
    const parts = us.map((u, i) => unitReport(i, f));
    drawTrain(); const imgTrain = tm ? $('cvTrain').toDataURL('image/png') : '';
    selectUnit(keep); cuts.open = wasOpen;
    const F = us[0].fill, cfg = S.cfg, logo = await logoData() || 'logo-ccsn.png', fotos = rec.photos || [];
    $('report').innerHTML = formatoOficial(f, firmas, logo, tm) + `
      <div class="rp-head"><img src="${logo}" onerror="this.remove()"><div><h1>Reporte de cubicación · ${esc(claseName(f, S.tipo))} · LiDAR</h1>
        <div>${esc([cfg.org, cfg.proyecto].filter(Boolean).join(' · '))}</div></div><div class="rp-date">Fecha: ${fmtDate(f.fecha)}${v.state !== 'none' ? '<br>Vigente hasta: ' + v.exp.toLocaleDateString('es-CO') : ''}<br>Escaneo: ${esc(us.map(u => u.scan.name).filter((x, i, a) => a.indexOf(x) === i).join(' + '))}<br>${rec.scan.date ? new Date(rec.scan.date).toLocaleString('es-CO') : ''}</div></div>
      <div class="rp-grid">
        <div class="rp-col"><div class="rp-box"><h3>Datos del vehículo</h3><table>
          ${tr('Tipo', esc(claseName(f, S.tipo)) + (tm ? ' · tráiler de doble volco' : ''))}
          ${tr(tm ? 'Placa del cabezote' : 'Placa', '<b>' + esc(f.placa) + '</b>')}${tm ? tr('Placa del tráiler', '<b>' + esc(f.placaRemolque) + '</b>') : ''}
          ${tr('Empresa', esc(f.empresa))}${tr('Conductor', esc(f.conductor))}${tr('C.C.', esc(f.cc))}
          ${tr('Cubicado por', esc(f.inspector))}${tr('Ubicación', esc(rec.scan.location))}
          ${peso ? tr('Material', `${esc(f.material || '—')} · ${fmt(f.densidad)} t/m³`) + tr('Peso estimado de la carga', `<b>${fmt(peso.t, 1)} t</b>` + (f.cargaMax ? ` (máx. ${fmt(f.cargaMax, 1)} t${peso.over > 0 ? ' · <span style="color:#b71c1c">excede</span>' : ''})` : '')) : ''}</table></div>
          ${fotos.length ? `<div class="rp-box rp-foto1"><h3>Foto del vehículo</h3><img src="${fotos[0]}"></div>` : ''}</div>
        <div class="rp-box rp-final"><h3>Cubicación final</h3><div class="rp-vol">${fmt(T.volume)} m³</div>
          <div class="rp-sub">${fpct(T.pct)} % de llenado asignado sobre la capacidad a ras${tm ? ' · suma de los dos volcos' : ''}</div>
          <table>${tm
        ? us.map((u, i) => tr(`${UNAME[i]} (${fpct(u.fill.pct)} % de ${fmt(u.summary.volume)} m³)`, fmt(u.fill.volume) + ' m³')).join('') +
          tr('<b>= Cubicación final del tráiler</b>', '<b>' + fmt(T.volume) + ' m³</b>') + tr('Capacidad a ras total (100 %, LiDAR)', fmt(s.volume) + ' m³') +
          tr('Volumen muerto descontado (cajones)', '− ' + fmt(T.dead || 0) + ' m³') +
          tr('Medición manual total (flexómetro)', mt ? fmt(mt) + ' m³' : '—') + tr('Diferencia capacidad LiDAR vs. manual', d == null ? '—' : sgnPct(d))
        : tr('Volumen bruto hasta el nivel asignado', fmt(F.gross ?? F.volume) + ' m³') +
          tr('<span style="color:#b71c1c">− Volumen muerto (cajón del gato) bajo el nivel</span>', '<span style="color:#b71c1c">− ' + fmt(F.dead || 0) + ' m³</span>') +
          tr('<b>= Cubicación final</b>', '<b>' + fmt(F.volume) + ' m³</b>') +
          tr('Capacidad a ras (100 %, LiDAR)', fmt(s.volume) + ' m³') + tr('Llenado asignado', fmt(F.pct, 1) + ' %') +
          tr('Altura del material (centro)', fmt(F.height) + ' m · faltan ' + fmt(F.toRim * 100, 0) + ' cm al borde') +
          tr('Medición manual (flexómetro)', f.volManual ? fmt(f.volManual) + ' m³' + (f.largo ? ` (${fmt(f.largo)} × ${fmt(f.ancho)} × ${fmt(f.alto)} m)` : '') : '—') +
          tr('Diferencia capacidad LiDAR vs. manual', d == null ? '—' : sgnPct(d)) +
          tr('Largo / ancho / prof. centro', `${fmt(s.length)} / ${fmt(s.widthMid)} / ${fmt(s.depthCenter)} m`)}
          ${S.prev && S.prev.volume ? tr('Capacidad vs. cubicación anterior', sgnPct((s.volume - S.prev.volume) / S.prev.volume * 100) + ` (${fmtDate(S.prev.form.fecha || S.prev.createdAt)})`) : ''}</table></div>
        ${tm ? `<div class="rp-box rp-full"><h3>Esquema del tráiler y llenado asignado</h3><img class="rp-img rp-w" src="${imgTrain}"></div>` : ''}
      </div>
      ${parts.join('')}
      <div class="rp-grid" style="margin-top:12px">
        ${fotos.length > 1 ? `<div class="rp-box rp-full"><h3>Más fotos del vehículo</h3><div class="rp-fotos">${fotos.slice(1).map(p => `<img src="${p}">`).join('')}</div></div>` : ''}
        ${f.obs ? `<div class="rp-box rp-full"><h3>Observaciones</h3>${esc(f.obs)}</div>` : ''}
      </div>
      <div class="rp-sign">${sigBlock('inspector', `Cubicado por: ${esc(f.inspector)}`)}${sigBlock('conductor', `Conductor: ${esc(f.conductor)} · C.C. ${esc(f.cc)}`)}</div>`;
    // esperar a que todas las imágenes estén listas antes de abrir la impresión
    // (decode() no sirve aquí: el reporte está oculto en pantalla y nunca resuelve)
    await Promise.all([...$('report').querySelectorAll('img')].map(im => im.complete ? null :
      new Promise(r => { im.onload = im.onerror = r; setTimeout(r, 2000); })));
    return true;
  }

  /** Informe como página HTML independiente (se guarda en la carpeta de la placa; se abre y se imprime igual) */
  async function informeHtml() {
    let css = ''; try { css = await (await fetch('estilos.css')).text(); } catch (e) { }
    css = css.replace(/@media print\s*\{/g, '@media all {');      // los estilos del reporte valen también en pantalla
    const f = S.rec.form, titulo = `Informe de cubicación ${f.placa || ''} ${f.fecha || ''}`.trim();
    return new Blob([`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(titulo)}</title><style>${css}</style>
<style>@media screen { body { background: #e7ebe9; margin: 0; } #report { background: #fff; max-width: 200mm; margin: 14px auto; padding: 12mm; box-shadow: 0 2px 14px rgba(0,0,0,.18); }
.fo { margin-bottom: 18mm; padding-bottom: 10mm; border-bottom: 2px dashed #bbb; }
.imprimir { position: sticky; top: 0; z-index: 5; text-align: center; padding: 8px; background: #2f9a41; }
.imprimir button { font: 600 15px "Segoe UI", sans-serif; padding: 8px 22px; border-radius: 8px; border: 0; cursor: pointer; } }
@media print { .imprimir { display: none; } }</style></head>
<body><div class="imprimir"><button onclick="print()">Imprimir / Guardar PDF</button></div><div id="report">${$('report').innerHTML}</div></body></html>`], { type: 'text/html' });
  }
  /** ZIP del escaneo LiDAR original de cada volco (tal como se cargó) */
  async function escaneosZip() {
    const srcs = []; S.slots.forEach(s => { if (s && s.src && !srcs.some(x => x.src === s.src)) srcs.push(s); });
    const out = [];
    for (const [i, s] of srcs.entries()) {
      const blob = s.src.zip || await Registro.makeZip(s.src.files.map(x => ({ name: (s.label || 'escaneo') + '/' + x.name, blob: x })));
      out.push({ suf: srcs.length > 1 ? '_volco' + (i + 1) : '', blob });
    }
    return out;
  }
  async function respaldoExtras() {
    const keep = S.ui; await buildReport(false); selectUnit(keep);
    return { informe: await informeHtml(), escaneos: await escaneosZip() };
  }
  // pruebas: archivos que se guardarían en la carpeta de la placa
  window.cubicajeRespaldoPrueba = async () => S.rec ? Object.assign({ rec: S.rec }, await respaldoExtras()) : null;

  // ================================================================== formato oficial (primera hoja del reporte)
  // Hoja de "medición manual" con el formato codificado de la empresa, llena con los datos y con esquemas
  // dibujados como a mano alzada sobre la cuadrícula.
  const HW = `font-family:'Segoe Print','Bradley Hand','Comic Sans MS','Dancing Script',cursive`;
  function formatoOficial(f, firmas, logo, tm) {
    const c = S.cfg, partes = (tm ? [0, 1] : [0]).map(i => manualParts(f, i));
    const utilTot = partes.every(p => p.util != null) ? partes.reduce((s, p) => s + p.util, 0) : null;
    const fecha = f.fecha ? f.fecha.split('-').reverse().join('/') : '';
    const placa = tm && f.placaRemolque ? `${f.placa} / ${f.placaRemolque}` : f.placa;
    // el formato es de la medición manual: lleva las firmas hechas en la app (no depende del llenado LiDAR)
    const firma = k => { const x = firmas[k]; return x && x.img ? `<img src="${x.img}" alt="">` : '<span class="fo-fsp">[Firma en documento impreso]</span>'; };
    const obs = f.obs || '';
    return `<div class="fo">
      <table class="fo-head"><tr><td class="fo-logo">${logo ? `<img src="${logo}" alt="" onerror="this.remove()">` : ''}</td>
        <td class="fo-tit">${esc(c.fmtTitulo || 'CUBICAJE VOLQUETAS')}</td>
        <td class="fo-cod">${esc(c.fmtCodigo || '')}<br>${c.fmtRev ? '(' + esc(c.fmtRev) + ')' : ''}<br>${c.fmtFecha ? 'Fecha: ' + esc(c.fmtFecha) : ''}</td></tr></table>
      <div class="fo-datos">
        <div class="fo-l"><span>EMPRESA SUBCONTRATISTA:</span><b style="${HW}">${esc(f.empresa || '')}</b></div>
        <div class="fo-r"><span>FECHA (D/M/A):</span><b style="${HW}">${esc(fecha)}</b></div>
        <div class="fo-l"><span>NOMBRE DE CONDUCTOR:</span><b style="${HW}">${esc(f.conductor || '')}</b></div>
        <div class="fo-r"><span>PLACA:</span><b style="${HW}">${esc(placa || '')}</b></div>
      </div>
      <div class="fo-grid">${esquemaSvg(partes, tm)}</div>
      <div class="fo-vol"><span>VOLUMEN ÚTIL (m3):</span><b style="${HW}">${utilTot != null ? fmt(utilTot) : ''}</b></div>
      <div class="fo-obs"><div class="fo-obst">OBSERVACIONES:</div><div class="fo-lines" style="${HW}">${esc(obs)}</div></div>
      <table class="fo-firmas">
        <tr><th></th><th>Responsable / Medidor ${esc(c.fmtSigla || '')}</th><th>Responsable / Conductor Subcontratista</th></tr>
        <tr><th>Nombre:</th><td style="${HW}">${esc((firmas.inspector && firmas.inspector.nombre) || f.inspector || '')}</td><td style="${HW}">${esc((firmas.conductor && firmas.conductor.nombre) || f.conductor || '')}${f.cc ? ' · C.C. ' + esc(f.cc) : ''}</td></tr>
        <tr class="fo-frow"><th>Firma:</th><td>${firma('inspector')}</td><td>${firma('conductor')}</td></tr>
      </table>
    </div>`;
  }
  /** Esquemas a mano alzada: caja del volco (L × A × H), cajón del pistón (trapecio) y cálculos */
  function esquemaSvg(partes, tm) {
    const W = 760, H = 470, FS = tm ? 14 : 16;
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const j = (a = 1.6) => (rnd() - 0.5) * 2 * a;
    // trazo de lápiz: dos pasadas levemente distintas y curvas
    const ln = (x1, y1, x2, y2, w = 1.7) => {
      let d = ''; for (let p = 0; p < 2; p++) {
        const mx = (x1 + x2) / 2 + j(2.2), my = (y1 + y2) / 2 + j(2.2);
        d += `M${(x1 + j()).toFixed(1)} ${(y1 + j()).toFixed(1)}Q${mx.toFixed(1)} ${my.toFixed(1)} ${(x2 + j()).toFixed(1)} ${(y2 + j()).toFixed(1)}`;
      }
      return `<path d="${d}" fill="none" stroke="#1d2f6f" stroke-width="${w}" stroke-linecap="round" opacity=".9"/>`;
    };
    const tx = (x, y, s, size = 17, anchor = 'start', rot = 0) => `<text x="${x}" y="${y}" font-size="${size}" text-anchor="${anchor}" fill="#1d2f6f" style="${HW}" transform="rotate(${(rot + j(0.8)).toFixed(1)} ${x} ${y})">${esc(s)}</text>`;
    // cota con flechas
    const cota = (x1, y1, x2, y2, label, lx, ly, anchor = 'middle', rot = 0) => {
      const a = Math.atan2(y2 - y1, x2 - x1), h = 7, fl = (x, y, s) => ln(x, y, x + s * h * Math.cos(a - 0.45), y + s * h * Math.sin(a - 0.45), 1.2) + ln(x, y, x + s * h * Math.cos(a + 0.45), y + s * h * Math.sin(a + 0.45), 1.2);
      return ln(x1, y1, x2, y2, 1.2) + fl(x1, y1, 1) + fl(x2, y2, -1) + tx(lx, ly, label, FS, anchor, rot);
    };
    const n = v => v == null ? '?' : fmt(v);
    const parts = partes.map((p, i) => {
      const ox = tm ? i * W / 2 : 0, w = tm ? W / 2 : W, s = [];
      if (tm) s.push(tx(ox + 18, 30, `Volco ${i + 1} · ${i ? 'trasero' : 'delantero'}`, 18));
      if (!p.L && !p.A && !p.H) { s.push(tx(ox + 30, 80, 'Sin medición manual', 16)); return s.join(''); }
      // caja en perspectiva caballera, proporcional pero dentro de límites razonables
      const Lp = tm ? 170 : 240, Hp = Math.max(55, Math.min(tm ? 80 : 130, (p.H && p.L ? p.H / p.L : 0.32) * Lp * 1.25)),
        Dp = Math.max(36, Math.min(80, (p.A && p.L ? p.A / p.L : 0.5) * Lp * 0.45)), dx = Dp * 0.87, dy = Dp * 0.5;
      const x0 = ox + (tm ? 72 : 100), y0 = (tm ? 60 : 50) + dy + Hp;           // esquina inferior izquierda del frente
      const P = { a: [x0, y0], b: [x0 + Lp, y0], c: [x0 + Lp, y0 - Hp], d: [x0, y0 - Hp] };
      const B = k => [P[k][0] + dx, P[k][1] - dy];
      [['a', 'b'], ['b', 'c'], ['c', 'd'], ['d', 'a']].forEach(([u, v]) => s.push(ln(...P[u], ...P[v], 2)));
      s.push(ln(...P.d, ...B('d'), 2), ln(...P.c, ...B('c'), 2), ln(...B('d'), ...B('c'), 2), ln(...P.b, ...B('b'), 2), ln(...B('b'), ...B('c'), 2));
      s.push(`<g opacity=".45">${ln(...P.a, ...B('a'), 1.1)}${ln(...B('a'), ...B('b'), 1.1)}${ln(...B('a'), ...B('d'), 1.1)}</g>`);  // aristas ocultas
      s.push(cota(P.a[0], y0 + 18, P.b[0], y0 + 18, `L = ${n(p.L)} m`, (P.a[0] + P.b[0]) / 2, y0 + 40));
      s.push(cota(x0 - 18, y0, x0 - 18, y0 - Hp, (tm ? 'H=' : 'H = ') + n(p.H), x0 - 24, y0 - Hp / 2 + 5, 'end'));
      s.push(cota(P.b[0] + 14, y0 + 6, B('b')[0] + 14, B('b')[1] + 6, `A = ${n(p.A)} m`, B('b')[0] + 16, B('b')[1] + 26, 'start', -28));
      // cajón del pistón (trapecio) dibujado aparte, con rayado
      const cy = y0 + (tm ? 92 : 110);
      if (p.BM) {
        const tb = tm ? 110 : 150, k = p.Bm && p.BM ? Math.max(0.15, Math.min(1, p.Bm / p.BM)) : 0.5, th = Math.max(34, Math.min(tm ? 48 : 70, (p.mh && p.BM ? p.mh / p.BM : 0.5) * tb));
        const tx0 = x0 + 10, T = [[tx0, cy + th], [tx0 + tb, cy + th], [tx0 + tb, cy + th - th], [tx0 + tb - tb * k, cy]];
        // trapecio rectángulo: base mayor abajo, base menor arriba pegada a la pared del frente
        s.push(ln(...T[0], ...T[1], 1.9), ln(...T[1], ...T[2], 1.9), ln(...T[2], ...T[3], 1.9), ln(...T[3], ...T[0], 1.9));
        for (let q = 1; q < 7; q++) { const t = q / 7, xa = tx0 + tb * t, top = t < 1 - k ? cy + th - th * (t / (1 - k)) : cy; s.push(`<g opacity=".5">${ln(xa, cy + th - 2, Math.min(xa + 14, tx0 + tb), Math.max(top + 4, cy + 2), 1)}</g>`); }
        s.push(cota(T[0][0], cy + th + 16, T[1][0], cy + th + 16, `B = ${n(p.BM)}`, (T[0][0] + T[1][0]) / 2, cy + th + 36));
        s.push(cota(T[3][0], cy - 12, T[2][0], cy - 12, `b = ${n(p.Bm)}`, (T[3][0] + T[2][0]) / 2, cy - 18));
        s.push(cota(tx0 + tb + 14, cy + th, tx0 + tb + 14, cy, `h = ${n(p.mh)}`, tx0 + tb + 31, cy + th / 2 + 5));
        s.push(tx(tx0, cy + th + 60, `ancho a = ${n(p.ma)} m`, 15));
        s.push(tx(tx0 - 2, cy - (tm ? 34 : 40), 'Vol. muerto (cajón pistón)', tm ? 14 : 15));
      }
      // cálculos
      const cx = x0 + Lp + dx + 80, cy0 = 70, L = [];
      if (p.caja != null) L.push(`V caja = L × A × H`, `= ${n(p.L)} × ${n(p.A)} × ${n(p.H)}`, `= ${fmt(p.caja)} m³`);
      if (p.muerto != null) L.push(`V muerto = (B + b)/2 × h × a`, `= (${n(p.BM)} + ${n(p.Bm || 0)})/2 × ${n(p.mh)} × ${n(p.ma)}`, `= ${fmt(p.muerto)} m³`);
      if (p.util != null) L.push(...[].concat(p.caja != null && p.muerto != null && Math.abs(p.caja - p.muerto - p.util) < 0.006
        ? [`V útil = V caja − V muerto`, `= ${fmt(p.caja)} − ${fmt(p.muerto)} = ${fmt(p.util)} m³`] : `V útil = ${fmt(p.util)} m³`));
      if (!tm) L.forEach((t, q) => s.push(tx(cx, cy0 + q * 30 + (q >= 3 ? 14 : 0) + (q >= 6 ? 14 : 0), t, q === L.length - 1 ? 18 : 16)));
      else {
        const c2 = [p.caja != null ? `V caja = ${fmt(p.caja)} m³` : '', p.muerto != null ? `V muerto = ${fmt(p.muerto)} m³` : ''].filter(Boolean).join(' · ');
        if (c2) s.push(tx(ox + 20, H - 82, c2, 15));
        if (p.util != null) s.push(tx(ox + 20, H - 56, `V útil = ${fmt(p.util)} m³`, 17));
      }
      return s.join('');
    });
    const tot = tm && partes.every(p => p.util != null) ? tx(W / 2, H - 16, `V útil total = ${fmt(partes[0].util)} + ${fmt(partes[1].util)} = ${fmt(partes[0].util + partes[1].util)} m³`, 19, 'middle') : '';
    return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid meet">
      <defs><pattern id="foG" width="19" height="19" patternUnits="userSpaceOnUse"><path d="M19 0H0V19" fill="none" stroke="#9aa5ab" stroke-width=".7"/></pattern></defs>
      <rect width="${W}" height="${H}" fill="url(#foG)"/>${tm ? ln(W / 2, 14, W / 2, H - 46, 1) : ''}${parts.join('')}${tot}</svg>`;
  }

  // ================================================================== OneDrive
  async function nubeLogin() {
    if (!Nube.configurado()) { alert('Falta el ID de aplicación de Microsoft en Configuración → OneDrive.'); return; }
    if (S.rec && !S.saved && !confirm('Se abrirá la página de Microsoft para iniciar sesión y la cubicación sin guardar se perderá. ¿Continuar?')) return;
    S.saved = true;   // evita el aviso de "salir de la página"
    Nube.login(await Nube.cuenta());
  }
  async function renderNube(info) {
    const btn = $('nubeBtn'), box = $('nubeState');
    if (!Nube.configurado()) { btn.hidden = true; box.innerHTML = '<div class="alert info">La subida automática a OneDrive no está activada (falta el ID de aplicación en Configuración → OneDrive).</div>'; return; }
    const n = await Nube.pendientes(), con = await Nube.conectado(), cta = await Nube.cuenta();
    btn.hidden = false;
    btn.className = 'nubeBtn' + (!con ? ' err' : n ? ' warn' : ' ok');
    btn.textContent = info && info.subiendo ? `☁ Subiendo ${info.subiendo}…` : !con ? '☁ Iniciar sesión OneDrive' : n ? `☁ ${n} pendiente(s)` : '☁ OneDrive al día';
    box.innerHTML = `<div class="alert ${con ? (n ? 'warn' : 'ok') : 'warn'}">☁ <b>OneDrive</b>: ${con ? 'conectado como <b>' + esc(cta || '') + '</b>' : 'sin iniciar sesión'}` +
      ` · destino <code>${esc(S.cfg.msLink ? 'carpeta compartida (enlace)' : S.cfg.rutaRespaldo)}</code>` +
      (n ? ` · <b>${n} cubicación(es) pendiente(s) de subir</b>` : ' · todo subido') +
      (info && info.error ? `<br>⚠ ${esc(info.error)}` : '') + '</div>' +
      `<div class="row">${con ? '<button id="btnNubeSync" class="primary">Subir pendientes ahora</button><button id="btnNubeOut">Cerrar sesión</button>' : '<button id="btnNubeIn" class="primary">Iniciar sesión con Microsoft</button>'}</div>`;
    if ($('btnNubeIn')) $('btnNubeIn').onclick = nubeLogin;
    if ($('btnNubeOut')) $('btnNubeOut').onclick = async () => { if (confirm('¿Cerrar la sesión de OneDrive en este dispositivo?')) { await Nube.salir(); renderNube(); } };
    if ($('btnNubeSync')) $('btnNubeSync').onclick = () => Nube.procesar();
  }
  Nube.alCambiar(info => renderNube(info));
  $('nubeBtn').addEventListener('click', async () => {
    if (!await Nube.conectado()) return nubeLogin();
    const r = await Nube.procesar();
    if (r.error) alert('OneDrive: ' + r.error); else if (r.falta) nubeLogin();
  });
  $('cMsUri').textContent = Nube.redirectUri();
  $('btnLoginMs').addEventListener('click', () => { $('loginModal').classList.add('hidden'); nubeLogin(); });
  $('btnLoginLuego').addEventListener('click', () => { sessionStorage.setItem('nube-luego', '1'); $('loginModal').classList.add('hidden'); });

  // ================================================================== inicio
  $('fFecha').value = today();
  setClase('dobletroque');
  refreshCount(); refreshDatalists();
  (async () => {
    await loadCfg();
    const v = await Nube.volverDeLogin();
    if (v === true) { setStatus('✓ Sesión de Microsoft iniciada: las cubicaciones se subirán a OneDrive.', 'ok'); renderNube(); }
    else if (v) setStatus('OneDrive: ' + v, 'err');
    if (Nube.configurado()) {
      Nube.procesar();
      // al abrir: pedir el inicio de sesión con el correo institucional (se puede dejar para después, p. ej. sin señal)
      if (!await Nube.conectado() && !sessionStorage.getItem('nube-luego')) {
        $('loginRuta').textContent = S.cfg.msLink ? '008 CUBICACIÓN DE VOLQUETAS' : String(S.cfg.rutaRespaldo || '').replace(/^OneDrive[^\\/]*[\\/]/, '');
        $('loginModal').classList.remove('hidden');
      }
    }
    // aviso inicial si hay registros sin carpeta de respaldo
    const n = (await safeList()).length, h = await Registro.getFolder().catch(() => null);
    if (n && !h && !esMovil && Registro.folderSupported() && !Nube.configurado()) setStatus(`Hay ${n} cubicación(es) guardadas solo en este navegador. Configura una carpeta de respaldo en "Historial y control".`, 'err');
  })();
  window.addEventListener('beforeunload', e => { if (S.rec && !S.saved) { e.preventDefault(); e.returnValue = ''; } });
})();
