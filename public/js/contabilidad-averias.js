/* Contabilidad › Informe de averías
 * Listado abierto (todos los que tienen la pestaña ven los informes de todas las operaciones; los borradores
 * solo los ve quien los creó), formulario en ventana (/informe-averias/form) y detalle con el PDF.
 * API: src/routes/informeAverias.js. Usa del index de Contabilidad: PESTANAS_CONTA (pestaña 'averias'),
 * clases .modal-overlay/.modal-card, .data-table, .filters-card y registrarModalBack() (modal-back.js).
 */
(function () {
  'use strict';

  const API = '/informe-averias';
  const st = { iniciado: false, averias: [], permisos: {}, orden: { col: 'fecha', dir: 'desc' } };
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const norm = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  const usuarioActual = () => (window.CONFIG && window.CONFIG.usuarioId) || new URLSearchParams(location.search).get('usuario') || '';
  const api = (ruta, opciones = {}) => fetch(`${API}${ruta}${ruta.includes('?') ? '&' : '?'}usuario=${encodeURIComponent(usuarioActual())}`, {
    ...opciones, headers: opciones.body ? { 'Content-Type': 'application/json' } : undefined,
  }).then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Error de conexión'); return d; });
  const pesos = (n) => '$ ' + (Number(n) || 0).toLocaleString('es-CO', { maximumFractionDigits: 0 });
  const fechaHora = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(iso || '')); return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : '—'; };
  const ESTADOS = { Borrador: 'ave-b-borrador', Registrado: 'ave-b-registrado', Anulado: 'ave-b-anulado', Pendiente: 'ave-b-pendiente', Completado: 'ave-b-registrado' };
  const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  const AÑO_INICIO = 2026; // primer año con informes de averías
  // Íconos (SVG de trazo, toman el color del botón)
  const svg = (d) => `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICONOS = {
    autorizacion: svg('<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><path d="M9 15l2 2 4-4"/>'),
    whatsapp: svg('<path d="M3 21l1.7-5A8.5 8.5 0 1 1 8 19.3z"/><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1.2-1.4-2-1-1 .8a4 4 0 0 1-2.1-2.1l.8-1-1-2z"/>'),
    correo: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>'),
    soporte: svg('<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><path d="M8 13h8M8 17h5"/>'),
    disciplinario: svg('<path d="M12 3v18M5 21h14"/><path d="M4 8h16"/><path d="M6 8l-3 6a3 3 0 0 0 6 0zM18 8l-3 6a3 3 0 0 0 6 0z"/>'),
  };

  function estilos() {
    if ($('ave-estilos')) return;
    document.head.insertAdjacentHTML('beforeend', `<style id="ave-estilos">
      .ave-badge { display:inline-block; padding:3px 10px; border-radius:999px; font-size:.72rem; font-weight:700; }
      .ave-b-borrador { background:var(--bg-elevated); color:var(--text-muted); border:1px dashed var(--border); }
      .ave-b-registrado { background:rgba(22,163,74,.12); color:#16a34a; }
      .ave-b-anulado { background:rgba(220,38,38,.12); color:#dc2626; }
      .ave-btn-descarga { background:var(--success, #16a34a); color:#fff; border:1px solid var(--success, #16a34a); padding:7px 10px; border-radius:6px; cursor:pointer; display:inline-flex; align-items:center; box-shadow:0 2px 6px rgba(0,0,0,.15); }
      .ave-btn-descarga:hover { filter:brightness(1.08); }
      .ave-b-pendiente { background:rgba(234,179,8,.16); color:#b45309; }
      .ave-ico { display:inline-flex; align-items:center; justify-content:center; width:30px; height:30px; border-radius:8px; border:0; cursor:pointer; text-decoration:none; transition:transform .1s, filter .1s; }
      .ave-ico:hover { transform:translateY(-1px); filter:brightness(.95); }
      .ave-ico:disabled { opacity:.45; cursor:wait; transform:none; }
      .ave-ico.azul { background:rgba(27,42,94,.12); color:#1B2A5E; }
      .ave-ico.verde { background:rgba(37,211,102,.16); color:#128C7E; }
      .ave-ico.celeste { background:rgba(14,165,233,.14); color:#0369a1; }
      .ave-ico.naranja { background:rgba(249,115,22,.14); color:#c2410c; }
      .ave-ico.morado { background:rgba(124,58,237,.14); color:#6d28d9; }
      [data-theme="oscuro"] .ave-ico.azul { color:#93c5fd; }
      .ave-sub { display:block; font-size:.74rem; color:var(--text-muted); }
      .ave-acc { display:flex; flex-wrap:wrap; gap:6px; margin-top:6px; }
      .ave-acc-btn { text-decoration:none; display:inline-block; font-size:.72rem; padding:3px 8px; border-radius:6px; border:1px solid var(--border); background:var(--bg-elevated); color:var(--text); cursor:pointer; }
      .ave-acc-btn:hover { border-color:#1B2A5E; }
      .ave-acc-btn:disabled { opacity:.5; cursor:wait; }
      .ave-aviso { margin-top:8px; font-size:.82rem; padding:8px 12px; border-radius:8px; background:rgba(234,179,8,.12); color:var(--text); }
      .ave-aviso.ok { background:rgba(22,163,74,.12); }
      .ave-iframe { width:100%; flex:1; border:0; min-height:70vh; background:#f0f0f0; }
      .ave-det { display:flex; flex-direction:column; gap:14px; }
      .ave-sec h4 { font-size:.72rem; text-transform:uppercase; letter-spacing:.8px; color:var(--text-muted); margin:0 0 6px; border-bottom:1px solid var(--border); padding-bottom:4px; }
      .ave-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(180px, 1fr)); gap:8px 16px; font-size:.86rem; }
      .ave-grid label { display:block; font-size:.7rem; color:var(--text-muted); font-weight:700; text-transform:uppercase; }
      .ave-texto { white-space:pre-line; font-size:.86rem; line-height:1.5; background:var(--bg-elevated); border-radius:8px; padding:10px 12px; }
      .ave-fotos { display:grid; grid-template-columns:repeat(auto-fill, minmax(100px, 1fr)); gap:8px; }
      .ave-fotos a { display:block; aspect-ratio:1; border-radius:6px; overflow:hidden; border:1px solid var(--border); }
      .ave-fotos img { width:100%; height:100%; object-fit:cover; }
      .ave-prod { width:100%; border-collapse:collapse; font-size:.84rem; }
      .ave-prod th { text-align:left; font-size:.7rem; color:var(--text-muted); text-transform:uppercase; padding:4px 8px; border-bottom:1px solid var(--border); }
      .ave-prod td { padding:5px 8px; border-bottom:1px solid var(--border); }
      .ave-prod .num { text-align:right; white-space:nowrap; }
      #tablaAverias tbody tr { cursor:pointer; }
    </style>`);
  }

  function montar() {
    estilos();
    $('vistaAverias').innerHTML = `
      <section class="mini-stat-container">
        <div class="mini-stat-card"><span class="mini-stat-icon">🧯</span><div class="mini-stat-info"><span class="lbl">Informes</span><span class="val" id="aveKpiN">0</span></div></div>
        <div class="mini-stat-card"><span class="mini-stat-icon">💸</span><div class="mini-stat-info"><span class="lbl">Costo total</span><span class="val" id="aveKpiCosto">$ 0</span></div></div>
        <div class="mini-stat-card"><span class="mini-stat-icon">↩️</span><div class="mini-stat-info"><span class="lbl">Valor recuperado</span><span class="val" id="aveKpiRec">$ 0</span></div></div>
      </section>
      <section class="filters-card">
        <div class="filter-row">
          <div class="filter-group" style="flex:2; min-width:200px;"><label for="aveBuscar">Buscar</label><input type="search" class="filter-control" id="aveBuscar" placeholder="🔍 Radicado, producto, lugar o quien registra..." oninput="aveRender()"></div>
          <div class="filter-group"><label for="aveOperacion">Operación</label><select class="filter-control" id="aveOperacion" onchange="aveRender()"><option value="">Todas</option></select></div>
          <div class="filter-group sm"><label for="aveEstado">Estado</label><select class="filter-control" id="aveEstado" onchange="aveRender()"><option value="">Todos</option><option>Pendiente</option><option>Completado</option><option>Borrador</option><option>Anulado</option></select></div>
          <div class="filter-group sm"><label for="aveAnio">Año</label><select class="filter-control" id="aveAnio" onchange="aveCargar()"></select></div>
          <div class="filter-group sm"><label for="aveMes">Mes</label><select class="filter-control" id="aveMes" onchange="aveCargar()"><option value="">Todos</option>${MESES.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('')}</select></div>
        </div>
      </section>
      <div class="caja-acciones">
        <span id="aveContador" style="margin-right:auto; font-size:.82rem; color:var(--text-muted);"></span>
        <button type="button" class="ave-btn-descarga" id="aveBtnExcel" onclick="aveExcel()" title="Descargar en Excel los informes del periodo, operación y estado escogidos" aria-label="Descargar informes de averías en Excel">
          <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
        </button>
        <button type="button" class="btn-action primary" id="aveBtnNuevo" onclick="aveNuevo()" style="display:none;">＋ Nuevo informe</button>
      </div>
      <section class="table-card">
        <div class="table-container">
          <table class="data-table" id="tablaAverias">
            <thead><tr>
              <th data-col="proceso" style="width:130px;">Estado</th>
              <th data-col="radicado" style="width:110px;">Radicado</th>
              <th data-col="fecha" style="width:130px;">Registro</th>
              <th data-col="operacion" style="width:190px;">Operación</th>
              <th data-col="fechaEvento" style="width:130px;">Evento</th>
              <th data-col="productos" style="width:260px;">Productos</th>
              <th data-col="costoTotal" style="width:120px;">Costo total</th>
              <th data-col="trabajadores" style="width:100px;">Trabajadores</th>
              <th data-col="registra" style="width:190px;">Registró</th>
            </tr></thead>
            <tbody id="aveBody"><tr><td colspan="9" style="text-align:center; padding:24px; color:var(--text-muted);">Cargando informes...</td></tr></tbody>
          </table>
        </div>
      </section>

      <div class="modal-overlay" id="aveFormOverlay">
        <div class="modal-card lg" style="max-width:880px; height:94vh; max-height:94vh;">
          <div class="modal-header"><span id="aveFormTitulo">Nuevo informe de averías</span><button type="button" class="modal-close-btn" onclick="aveCerrarForm()">&times;</button></div>
          <iframe class="ave-iframe" id="aveIframe" src="about:blank" title="Formulario de informe de averías"></iframe>
        </div>
      </div>
      <div class="modal-overlay" id="aveDetOverlay">
        <div class="modal-card lg" style="max-width:860px;">
          <div class="modal-header"><span id="aveDetTitulo">Informe de averías</span><button type="button" class="modal-close-btn" onclick="aveCerrarDetalle()">&times;</button></div>
          <div class="modal-body"><div class="ave-det" id="aveDetBody"></div></div>
          <div class="modal-footer" id="aveDetPie"></div>
        </div>
      </div>`;
    // Año: del actual hacia atrás, por defecto el actual
    const añoActual = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric' }).format(new Date()));
    const años = [];
    for (let y = añoActual; y >= Math.min(AÑO_INICIO, añoActual); y--) años.push(y);
    $('aveAnio').innerHTML = años.map(y => `<option value="${y}">${y}</option>`).join('');
    document.querySelectorAll('#tablaAverias thead th[data-col]').forEach(th => th.addEventListener('click', () => {
      const col = th.dataset.col;
      st.orden = st.orden.col === col ? { col, dir: st.orden.dir === 'asc' ? 'desc' : 'asc' } : { col, dir: ['fecha', 'fechaEvento', 'radicado', 'costoTotal', 'trabajadores'].includes(col) ? 'desc' : 'asc' };
      render();
    }));
    window.addEventListener('message', (e) => {
      if (e.origin !== location.origin || !e.data || e.data.tipo !== 'informeAverias') return;
      cargar();
    });
  }

  function periodo() {
    const año = Number($('aveAnio').value), mes = Number($('aveMes').value);
    const dos = (n) => String(n).padStart(2, '0');
    return {
      desde: mes ? `${año}-${dos(mes)}-01` : `${año}-01-01`,
      hasta: mes ? `${año}-${dos(mes)}-${dos(new Date(año, mes, 0).getDate())}` : `${año}-12-31`,
    };
  }

  // Carga suave (componente común): atenúa la tabla actual con "Cargando…" mientras llegan los datos
  function cargar(...args) {
    return window.CargaSuave ? CargaSuave.tabla('aveBody', () => _cargar(...args), 'Cargando averías…') : _cargar(...args);
  }
  async function _cargar() {
    // Periodo por fecha de registro: el año escogido y, si hay, el mes
    const { desde, hasta } = periodo();
    try {
      const d = await api(`/api/averias?desde=${encodeURIComponent(desde)}&hasta=${encodeURIComponent(hasta)}`);
      st.averias = d.averias || [];
      st.permisos = d.permisos || {};
    } catch (e) {
      $('aveBody').innerHTML = `<tr><td colspan="9" style="text-align:center; padding:24px; color:#dc2626;">${esc(e.message)}</td></tr>`;
      return;
    }
    $('aveBtnNuevo').style.display = st.permisos.puedeRegistrar ? '' : 'none';
    const sel = $('aveOperacion');
    const actual = sel.value;
    const ops = [...new Set(st.averias.map(a => a.operacion).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
    sel.innerHTML = '<option value="">Todas</option>' + ops.map(o => `<option ${o === actual ? 'selected' : ''}>${esc(o)}</option>`).join('');
    render();
  }

  function render() {
    const q = norm($('aveBuscar').value);
    const op = $('aveOperacion').value;
    const estado = $('aveEstado').value;
    const lista = st.averias.filter(a => (!op || a.operacion === op) && (!estado || a.proceso === estado)
      && (!q || norm(`${a.radicado} ${a.productos} ${a.lugar} ${a.registra} ${a.coordinador} ${a.operacion}`).includes(q)));
    const { col, dir } = st.orden;
    const valor = (a) => col === 'fecha' ? (a.fechaRegistro || a.fechaCreacion) : a[col];
    lista.sort((x, y) => {
      const vx = valor(x), vy = valor(y);
      const r = typeof vx === 'number' ? vx - vy : String(vx || '').localeCompare(String(vy || ''), 'es');
      return dir === 'asc' ? r : -r;
    });
    document.querySelectorAll('#tablaAverias thead th[data-col]').forEach(th => {
      th.classList.toggle('sort-asc', th.dataset.col === col && dir === 'asc');
      th.classList.toggle('sort-desc', th.dataset.col === col && dir === 'desc');
    });
    const registrados = lista.filter(a => a.estado === 'Registrado');
    $('aveKpiN').textContent = registrados.length;
    $('aveKpiCosto').textContent = pesos(registrados.reduce((s, a) => s + a.costoTotal, 0));
    $('aveKpiRec').textContent = pesos(registrados.reduce((s, a) => s + a.valorRecuperado, 0));
    $('aveContador').textContent = `${lista.length} informe${lista.length === 1 ? '' : 's'}`;
    $('aveBody').innerHTML = lista.length ? lista.map(a => `
      <tr onclick="aveAbrir('${esc(a.id)}')">
        <td><span class="ave-badge ${ESTADOS[a.proceso] || ''}">${esc(a.proceso)}</span>${a.proceso === 'Pendiente' && a.sinFirma ? `<span class="ave-sub">${a.sinFirma === 1 ? 'Falta 1 firma' : `Faltan ${a.sinFirma} firmas`}</span>` : a.proceso === 'Completado' && a.descuentos ? `<span class="ave-sub">${a.descuentos === 1 ? 'Descuento firmado' : 'Descuentos firmados'}</span>` : ''}</td>
        <td style="font-family:monospace; font-weight:700;">${esc(a.radicado)}</td>
        <td>${fechaHora(a.fechaRegistro || a.fechaCreacion)}</td>
        <td title="${esc(a.operacion)}">${esc(a.operacion) || '—'}<span class="ave-sub">${esc(a.regional)}</span></td>
        <td>${fechaHora(a.fechaEvento)}</td>
        <td title="${esc(a.productos)}">${esc(a.productos) || '—'}<span class="ave-sub">${esc(a.lugar)}</span></td>
        <td style="text-align:right; font-weight:700;">${pesos(a.costoTotal)}</td>
        <td style="text-align:center;">${a.trabajadores || '—'}</td>
        <td title="${esc(a.registra)}">${esc(a.registra)}<span class="ave-sub">${esc(a.cargoRegistra)}</span></td>
      </tr>`).join('') : `<tr><td colspan="9" style="text-align:center; padding:24px; color:var(--text-muted);">${st.averias.length ? 'No hay informes con estos filtros.' : 'Aún no hay informes de averías.'}</td></tr>`;
  }

  // ── Formulario ───────────────────────────────────────────────────────────
  function abrirForm(id) {
    $('aveFormTitulo').textContent = id ? 'Continuar informe de averías (borrador)' : 'Nuevo informe de averías';
    $('aveIframe').src = `${API}/form?usuario=${encodeURIComponent(usuarioActual())}${id ? '&id=' + encodeURIComponent(id) : ''}`;
    const ov = $('aveFormOverlay');
    ov.classList.add('active');
    if (typeof registrarModalBack === 'function') ov._backEntry = registrarModalBack(() => cerrarForm());
  }
  function cerrarForm() {
    const ov = $('aveFormOverlay');
    ov.classList.remove('active');
    if (typeof cerrarModalBack === 'function' && ov._backEntry) { cerrarModalBack(ov._backEntry); ov._backEntry = null; }
    $('aveIframe').src = 'about:blank';
    cargar();
  }

  // ── Detalle ──────────────────────────────────────────────────────────────
  async function abrir(id, recarga) {
    const fila = st.averias.find(a => a.id === id);
    if (fila && fila.estado === 'Borrador' && fila.propio) { abrirForm(id); return; }
    const ov = $('aveDetOverlay');
    $('aveDetTitulo').textContent = `Informe de averías ${fila ? fila.radicado : ''}`;
    $('aveDetBody').innerHTML = '<div style="color:var(--text-muted)">Cargando…</div>';
    $('aveDetPie').innerHTML = '';
    ov.classList.add('active');
    if (!recarga && typeof registrarModalBack === 'function') ov._backEntry = registrarModalBack(() => cerrarDetalle());
    try {
      const d = await api(`/api/averia/${encodeURIComponent(id)}`);
      $('aveDetTitulo').textContent = `Informe de averías ${d.radicado}`;
      $('aveDetBody').innerHTML = `
        <div class="ave-sec"><h4>Evento</h4><div class="ave-grid">
          <div><label>Estado</label>${(() => { const pr = d.estado === 'Registrado' ? (d.avisoEnviado ? 'Completado' : 'Pendiente') : d.estado; return `<span class="ave-badge ${ESTADOS[pr] || ''}">${esc(pr)}</span>`; })()}</div>
          <div><label>Operación</label>${esc(d.operacion)} <span class="ave-sub">${esc(d.regional)}</span></div>
          <div><label>Coordinador</label>${esc(d.coordinador) || '—'}</div>
          <div><label>Fecha y hora del evento</label>${fechaHora(d.fechaEvento)}</div>
          <div><label>Lugar</label>${esc(d.lugar) || '—'}</div>
          <div><label>Registró</label>${esc(d.registra)} <span class="ave-sub">${esc(d.cargoRegistra)} · ${fechaHora(d.fechaRegistro)}</span></div>
        </div></div>
        ${d.motivoAnulacion ? `<div class="ave-sec"><h4>Anulación</h4><div class="ave-texto" style="border-left:4px solid #dc2626">${esc(d.motivoAnulacion)}<span class="ave-sub" style="margin-top:4px">${esc(d.anuladoPor)}${d.fechaAnulacion ? ' · ' + fechaHora(d.fechaAnulacion) : ''}</span></div></div>` : ''}
        <div class="ave-sec"><h4>Productos</h4>
          <table class="ave-prod"><thead><tr><th>Producto</th><th class="num">Cantidad</th><th class="num">Valor unitario</th><th class="num">Total</th></tr></thead>
          <tbody>${d.productos.map(p => `<tr><td>${esc(p.producto)}</td><td class="num">${(p.cantidad || 0).toLocaleString('es-CO')}</td><td class="num">${pesos(p.valorUnitario)}</td><td class="num">${pesos(p.total)}</td></tr>`).join('')}
          <tr><td colspan="3"><strong>Costo total</strong></td><td class="num"><strong>${pesos(d.costoTotal)}</strong></td></tr></tbody></table>
        </div>
        <div class="ave-sec"><h4>Descripción del evento</h4><div class="ave-texto">${esc(d.descripcion) || '—'}</div></div>
        <div class="ave-sec"><h4>Análisis de causas</h4><div class="ave-texto">${esc(d.analisisCausas) || '—'}</div></div>
        <div class="ave-sec"><h4>Evidencias</h4>
          <div class="ave-fotos">${d.evidencias.map(f => f.esPdf
            ? `<a href="${esc(f.url)}" target="_blank" rel="noopener" style="display:flex;flex-direction:column;align-items:center;justify-content:center;text-decoration:none;color:var(--text);font-size:.72rem;padding:6px;text-align:center;word-break:break-all"><span style="font-size:1.8rem">📄</span>${esc(f.nombre || 'PDF')}</a>`
            : `<a href="${esc(f.url)}" target="_blank" rel="noopener"><img src="${esc(f.url)}" alt="Evidencia" loading="lazy"></a>`).join('') || '<span class="ave-sub">Sin evidencias</span>'}</div>
          ${d.factura ? `<div style="margin-top:8px">📄 Factura del cliente: <a href="${esc(d.factura.url)}" target="_blank" rel="noopener">${esc(d.factura.nombre)}</a></div>` : ''}
          ${d.comentariosFotos ? `<div class="ave-texto" style="margin-top:8px">${esc(d.comentariosFotos)}</div>` : ''}
        </div>
        <div class="ave-sec"><h4>Plan de acción</h4><div class="ave-texto">${esc(d.planAccion) || '—'}</div></div>
        ${d.trabajadores.length ? `<div class="ave-sec"><h4>Trabajadores implicados</h4>${d.verDetalle ? `
          <table class="ave-prod"><thead><tr><th>Trabajador</th><th class="num">Valor a descontar</th><th class="num">Cuotas</th><th>Autorización</th><th>Disciplinario</th></tr></thead>
          <tbody>${d.trabajadores.map(t => `<tr>
            <td>${esc(t.nombre)}<span class="ave-sub">${esc(t.identificacion)} · ${esc(t.cargo)}</span></td>
            <td class="num">${t.valor != null ? pesos(t.valor) : '—'}</td>
            <td class="num">${t.cuotas || '—'}</td>
            <td>${t.estadoDescuento ? `${t.urlDescuento ? `<a href="${esc(t.urlDescuento)}" target="_blank" rel="noopener">${esc(t.estadoDescuento)}</a>` : esc(t.estadoDescuento)}<span class="ave-sub">Específica</span>${accionesDescuento(d, t)}` : '<span class="ave-sub">Sin descuento</span>'}</td>
            <td>${celdaDisciplinario(t)}</td>
          </tr>`).join('')}
          <tr><td><strong>Valor recuperado</strong></td><td class="num"><strong>${pesos(d.valorRecuperado)}</strong></td><td colspan="3"></td></tr></tbody></table>
          ${estadoAviso(d)}`
          : `<div class="ave-grid">${d.trabajadores.map(t => `<div>${esc(t.nombre)}<span class="ave-sub">${esc(t.identificacion)} · ${esc(t.cargo)}</span></div>`).join('')}</div>`}</div>` : ''}`;
      $('aveDetPie').innerHTML = `${d.puedeEliminar ? `<button type="button" class="btn-action secondary" style="color:#dc2626;margin-right:auto" onclick="aveEliminar('${esc(d.id)}', '${esc(d.estado === 'Borrador' ? 'BORRADOR' : d.radicado)}', this)">🗑 Eliminar</button>` : ''}${d.puedeAnular ? `<button type="button" class="btn-action secondary" style="color:#b45309" onclick="aveAnular('${esc(d.id)}', '${esc(d.radicado)}', this)">⊘ Anular</button>` : ''}${d.urlDoc ? `<a class="btn-action primary" href="${esc(d.urlDoc)}" target="_blank" rel="noopener">Ver PDF</a>` : ''}<button type="button" class="btn-action secondary" onclick="aveCerrarDetalle()">Cerrar</button>`;
    } catch (e) {
      $('aveDetBody').innerHTML = `<div style="color:#dc2626">${esc(e.message)}</div>`;
    }
  }
  // Estado del aviso final por correo (sale cuando todas las autorizaciones están firmadas o con soporte por correo)
  function estadoAviso(d) {
    if (d.estado !== 'Registrado') return '';
    if (d.avisoEnviado) return `<div class="ave-aviso ok">✉️ Aviso del informe enviado el ${fechaHora(d.avisoEnviado)}, con el PDF del informe y de las autorizaciones.</div>`;
    const pendientes = d.trabajadores.filter(t => t.estadoDescuento === 'Pendiente de firma').length;
    return `<div class="ave-aviso">⏳ El aviso por correo del informe se enviará cuando ${pendientes === 1 ? 'la autorización pendiente quede firmada' : `las ${pendientes} autorizaciones pendientes queden firmadas`} o con soporte por correo electrónico.</div>`;
  }

  // Informe disciplinario creado desde la avería (se gestiona en Nómina › Informes Disciplinarios)
  function celdaDisciplinario(t) {
    const dis = t.disciplinario;
    if (!dis) return '<span class="ave-sub">No</span>';
    if (!dis.radicado) return `<span class="ave-sub">${esc(dis.estado)}</span>`;
    const ico = dis.url ? `<a class="ave-ico morado" href="${esc(dis.url)}" target="_blank" rel="noopener" title="Ver informe disciplinario N.° ${esc(dis.radicado)}">${ICONOS.disciplinario}</a>` : '';
    return `<div style="display:flex;align-items:center;gap:6px">${ico}<span style="font-size:.78rem">N.° ${esc(dis.radicado)}<span class="ave-sub">${esc(dis.estado)}</span></span></div>`;
  }

  // Enlace a Nómina › Autorizaciones de Descuento, filtrado por el trabajador y con su autorización abierta
  const urlGestionDescuento = (t) => `/nomina?tab=descuentonomina&trabajador=${encodeURIComponent(t.identificacion)}&item=${encodeURIComponent(t.idDescuento)}`;

  function accionesDescuento(d, t) {
    if (!t.idDescuento) return '';
    const irErp = `<a class="ave-ico azul" href="${esc(urlGestionDescuento(t))}" target="_blank" rel="noopener" title="Gestionar en Nómina › Autorizaciones de Descuento">${ICONOS.autorizacion}</a>`;
    if (!d.puedeGestionar || t.estadoDescuento !== 'Pendiente de firma') return `<div class="ave-acc">${irErp}</div>`;
    const args = `'${esc(d.id)}','${esc(t.idDescuento)}'`;
    return `<div class="ave-acc">
      ${irErp}
      <button type="button" class="ave-ico verde" onclick="aveDescWhatsapp(${args}, this)" title="Enviar el enlace de firma por WhatsApp">${ICONOS.whatsapp}</button>
      <button type="button" class="ave-ico celeste" onclick="aveDescReenviar(${args}, this)" title="Reenviar el correo con el enlace de firma">${ICONOS.correo}</button>
      <button type="button" class="ave-ico naranja" onclick="aveDescNoFirma(${args}, this)" title="Generar la autorización con soporte por correo electrónico (sin firma)">${ICONOS.soporte}</button>
    </div>`;
  }

  async function accionDescuento(btn, fn) {
    const botones = btn.closest('.ave-acc').querySelectorAll('button');
    botones.forEach(b => { b.disabled = true; });
    try { await fn(); }
    catch (e) { alert(e.message); }
    finally { botones.forEach(b => { b.disabled = false; }); }
  }

  window.aveDescWhatsapp = function (id, idDesc, btn) {
    // La ventana se abre antes de la consulta para que el navegador no la bloquee
    const w = window.open('', '_blank');
    accionDescuento(btn, async () => {
      try {
        const r = await api(`/api/averia/${encodeURIComponent(id)}/descuento/${encodeURIComponent(idDesc)}/whatsapp`, { method: 'POST', body: '{}' });
        if (r.sinCelular) {
          if (w) w.close();
          prompt('El trabajador no tiene un celular válido en Segmentación. Copie el enlace de firma y envíelo por otro medio:', r.urlFirma);
          return;
        }
        if (w) w.location.href = r.whatsapp; else location.href = r.whatsapp;
      } catch (e) { if (w) w.close(); throw e; }
    });
  };

  window.aveDescReenviar = function (id, idDesc, btn) {
    accionDescuento(btn, async () => {
      const r = await api(`/api/averia/${encodeURIComponent(id)}/descuento/${encodeURIComponent(idDesc)}/reenviar`, { method: 'POST', body: '{}' });
      alert(r.alTrabajador ? 'Correo reenviado al trabajador (con copia a los responsables).' : 'El trabajador no tiene correo en Segmentación: se envió solo a la copia (responsables).');
    });
  };

  window.aveDescNoFirma = function (id, idDesc, btn) {
    const anotacion = prompt('Se generará la autorización SIN firma del trabajador, soportada por correo electrónico. Esto cierra la autorización y, si no quedan otras pendientes, envía el aviso del informe.\n\nAnotación del documento:', 'El trabajador no firma,\nse soporta por correo electrónico');
    if (anotacion === null) return;
    if (!anotacion.trim()) { alert('La anotación es obligatoria.'); return; }
    accionDescuento(btn, async () => {
      await api(`/api/averia/${encodeURIComponent(id)}/descuento/${encodeURIComponent(idDesc)}/no-firma`, { method: 'POST', body: JSON.stringify({ anotacion }) });
      await abrirRecargar(id);
    });
  };

  // Recarga el detalle abierto (sin volver a registrar el botón atrás)
  async function abrirRecargar(id) {
    const ov = $('aveDetOverlay');
    const entrada = ov._backEntry;
    ov._backEntry = null;
    await abrir(id, true);
    if (!ov._backEntry) ov._backEntry = entrada;
  }

  // ── Anular (Calidad) y eliminar (Sistema) ──────────────────────────────────
  window.aveAnular = async function (id, rad, btn) {
    const motivo = prompt(`Anular el informe ${rad}.\n\nQueda visible como Anulado; sus autorizaciones de descuento quedan con validación ERROR (las pendientes ya no se pueden firmar) y sus informes disciplinarios quedan anulados.\n\nMotivo de la anulación:`);
    if (motivo === null) return;
    if (motivo.trim().length < 5) { alert('Escriba un motivo de al menos 5 caracteres.'); return; }
    btn.disabled = true;
    try {
      const r = await api(`/api/averia/${encodeURIComponent(id)}/anular`, { method: 'POST', body: JSON.stringify({ motivo: motivo.trim() }) });
      alert(`Informe ${rad} anulado.${r.descuentos ? ` ${r.descuentos} autorización(es) de descuento marcadas.` : ''}${r.disciplinarios ? ` ${r.disciplinarios} disciplinario(s) anulados.` : ''}`);
      await cargar();
      await abrirRecargar(id);
    } catch (e) { alert(e.message); btn.disabled = false; }
  };

  window.aveEliminar = async function (id, rad, btn) {
    const conf = prompt(`ELIMINAR DEFINITIVAMENTE el informe ${rad}: se borran sus productos, evidencias, trabajadores, autorizaciones de descuento, informes disciplinarios, documentos en Cloud Docs y archivos. No se puede deshacer (queda en la Auditoría de cambios).\n\nPara confirmar escriba ${rad}:`);
    if (conf === null) return;
    if (conf.trim().toUpperCase() !== rad.toUpperCase()) { alert('El texto no coincide. No se eliminó nada.'); return; }
    const motivo = prompt('Motivo de la eliminación (queda en la auditoría):') || '';
    btn.disabled = true;
    try {
      const r = await api(`/api/averia/${encodeURIComponent(id)}/eliminar`, { method: 'POST', body: JSON.stringify({ confirmacion: conf.trim(), motivo }) });
      alert(`Informe ${rad} eliminado (${r.descuentos} autorización(es), ${r.disciplinarios} disciplinario(s), ${r.archivos} archivo(s)).`);
      cerrarDetalle();
      cargar();
    } catch (e) { alert(e.message); btn.disabled = false; }
  };

  // ── Exportar a Excel con el periodo, la operación y el estado escogidos ──
  window.aveExcel = function () {
    const { desde, hasta } = periodo();
    const qs = new URLSearchParams({ desde, hasta, operacion: $('aveOperacion').value, estado: $('aveEstado').value, usuario: usuarioActual() });
    window.open(`${API}/api/averias/excel?${qs.toString()}`, '_blank');
  };

  function cerrarDetalle() {
    const ov = $('aveDetOverlay');
    ov.classList.remove('active');
    if (typeof cerrarModalBack === 'function' && ov._backEntry) { cerrarModalBack(ov._backEntry); ov._backEntry = null; }
  }

  // ── Entrada desde el coordinador de pestañas ─────────────────────────────
  window.inicializarAveriasSiAplica = function () {
    if (!st.iniciado) { st.iniciado = true; montar(); }
    cargar();
  };
  window.aveCargar = cargar;
  window.aveRender = render;
  window.aveNuevo = () => abrirForm(null);
  window.aveCerrarForm = cerrarForm;
  window.aveAbrir = abrir;
  window.aveCerrarDetalle = cerrarDetalle;
})();
