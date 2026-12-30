/* SST › Inspecciones › formatos de lista de chequeo (SST-F-07 Ambiental y los siguientes).
 * Un mismo motor para todos los formatos de Maestro_Inspecciones_Formato: cada formato es una subpestaña de
 * Inspecciones (la de Vehículos sigue en el hub). La lista sale del servidor; el formulario se arma con las preguntas
 * del formato (Cumple / No cumple / No aplica). El coordinador (usuario de la operación u otra persona) firma en la
 * pantalla o después, desde el detalle; quien registra firma con su firma registrada o una nueva. Si quien registra es
 * coordinador, la inspección lleva una sola firma. API: src/routes/inspeccionesSst.js (/inspeccionessst/api/:formato/...).
 * Usa del hub de SST: CONFIG, iconoSst(), registrarModalBack() / cerrarModalBack(), showToast(), docInicial, CargaSuave.
 */
(function () {
  'use strict';

  const API = '/inspeccionessst/api';
  const estados = {}; // por clave de formato
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const norm = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  const aviso = (msg, tipo) => (typeof showToast === 'function' ? showToast(msg, tipo || 'info') : alert(msg));

  async function api(ruta, opciones = {}) {
    const r = await fetch(`${API}${ruta}`, {
      ...opciones,
      headers: opciones.body ? { 'Content-Type': 'application/json' } : undefined,
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Error de conexión');
    return d;
  }

  const fechaCorta = (v) => {
    const s = String(v || '').slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '—';
  };
  function hoyBogota() {
    const p = {};
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(new Date()).forEach((x) => { p[x.type] = x.value; });
    return `${p.year}-${p.month}-${p.day}`;
  }
  const TEXTO = { C: 'Cumple', NC: 'No cumple', NA: 'No aplica' };
  // Escala Bueno / Regular / Malo (formato.escala 'BRM', instalaciones físicas): Regular y Malo son hallazgos
  const BRM = {
    B: { r: 'C', texto: 'Bueno', clase: 'on-C' }, R: { r: 'NC', texto: 'Regular', clase: 'on-R' },
    M: { r: 'NC', texto: 'Malo', clase: 'on-NC' }, NA: { r: 'NA', texto: 'No aplica', clase: 'on-NA' },
  };
  // Nombres de los campos en cada formato (p. ej. en riesgo mecánico «Área inspeccionada» y «Acciones requeridas»)
  const ETIQUETAS = { ubicacion: 'Ubicación', responsable: 'Responsable del área', plan: 'Plan de acción', observaciones: 'Observaciones generales' };
  const etiquetas = (f) => ({ ...ETIQUETAS, ...((f && f.etiquetas) || {}) });
  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  const colorCumplimiento = (n) => (n >= 90 ? 'var(--success)' : n >= 70 ? 'var(--warning)' : 'var(--danger)');

  function estilos() {
    if ($('insp-estilos')) return;
    document.head.insertAdjacentHTML('beforeend', `<style id="insp-estilos">
      .insp-modal { max-width:820px; width:96%; max-height:94vh; background:var(--card-bg); border-radius:var(--radius-lg, 12px); box-shadow:var(--shadow-lg); display:flex; flex-direction:column; overflow:hidden; border-top:5px solid var(--accent); }
      .insp-modal-hd { display:flex; justify-content:space-between; align-items:center; gap:10px; padding:14px 18px; border-bottom:1px solid var(--border); font-weight:700; color:var(--text); }
      .insp-modal-hd small { display:block; font-weight:500; color:var(--text-muted); font-size:.78rem; }
      .insp-modal-bd { padding:16px 18px; overflow-y:auto; flex:1; color:var(--text); }
      .insp-modal-ft { padding:12px 18px; border-top:1px solid var(--border); display:flex; gap:10px; justify-content:flex-end; flex-wrap:wrap; align-items:center; }
      .insp-sec { font-size:.8rem; font-weight:700; color:var(--primary); text-transform:uppercase; letter-spacing:.4px; margin:18px 0 8px; padding-bottom:4px; border-bottom:1px solid var(--border); display:flex; justify-content:space-between; align-items:center; gap:8px; }
      [data-theme="dark"] .insp-sec { color:var(--text); }
      .insp-sec-acc { display:flex; align-items:center; gap:8px; flex-wrap:wrap; justify-content:flex-end; }
      .insp-todo-c { min-height:44px; padding:6px 12px; font-size:.78rem; font-weight:700; text-transform:none; letter-spacing:0; color:var(--success-dark, var(--success)); background:var(--success-soft); border:1px solid var(--success); border-radius:var(--radius-sm); cursor:pointer; white-space:nowrap; }
      .insp-todo-c:hover { filter:brightness(.97); }
      .insp-todo-c:focus-visible { outline:none; box-shadow:var(--focus-ring); }
      .insp-sec:first-child { margin-top:0; }
      .insp-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(180px, 1fr)); gap:10px; }
      .insp-grid .form-control, .insp-campo { font-size:16px; min-height:44px; }
      .insp-seg { display:flex; gap:6px; }
      .insp-seg button { flex:1; min-height:44px; border:1px solid var(--border); background:var(--card-bg); color:var(--text); border-radius:var(--radius-sm, 6px); font-weight:600; font-family:inherit; cursor:pointer; }
      .insp-seg button.on { background:var(--primary); border-color:var(--primary); color:#fff; }
      .insp-item { border:1px solid var(--border); border-radius:var(--radius-md, 8px); padding:10px 12px; margin-bottom:8px; background:var(--card-bg); }
      .insp-item.falta { border-color:var(--danger); }
      .insp-item-tx { font-size:.9rem; margin-bottom:8px; line-height:1.4; }
      .insp-item-tx b { color:var(--text-muted); margin-right:4px; }
      .insp-res { display:flex; gap:6px; }
      .insp-res button { flex:1; min-height:44px; border:1px solid var(--border); background:var(--bg-elevated); color:var(--text); border-radius:var(--radius-sm, 6px); font-weight:700; font-family:inherit; cursor:pointer; font-size:.86rem; }
      .insp-res button.on-C { background:var(--success); border-color:var(--success); color:#fff; }
      .insp-res button.on-NC { background:var(--danger); border-color:var(--danger); color:#fff; }
      .insp-res button.on-NA { background:var(--text-muted); border-color:var(--text-muted); color:#fff; }
      .insp-res button.on-R { background:var(--warning); border-color:var(--warning); color:#fff; }
      .insp-brm { display:none; margin-top:8px; padding:10px; border:1px solid var(--border); border-radius:var(--radius-sm, 6px); background:var(--bg-elevated); }
      .insp-brm label { font-size:.76rem; font-weight:600; color:var(--text-muted); display:block; margin-top:6px; }
      .insp-brm .insp-seg button { font-size:.95rem; }
      .insp-brm-val small { display:block; font-size:.74rem; color:var(--text-muted); margin-top:4px; }
      .insp-det-res.R { background:var(--warning-soft); color:var(--warning-dark); }
      .insp-item input { margin-top:8px; width:100%; }
      .insp-item-req { font-size:.8rem; color:var(--text-muted); margin:-4px 0 6px; }
      .insp-item-datos { display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:8px; }
      .insp-item-datos label { font-size:.76rem; font-weight:600; color:var(--text-muted); display:block; }
      .insp-item-datos input { margin-top:2px; }
      .insp-eq { border:1px solid var(--border); border-radius:var(--radius-md, 8px); padding:10px 12px; margin-bottom:10px; background:var(--card-bg); }
      .insp-eq.falta { border-color:var(--danger); }
      .insp-eq.malo { border-left:4px solid var(--danger); }
      .insp-eq.bueno { border-left:4px solid var(--success); }
      .insp-eq-hd { display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:8px; }
      .insp-eq-hd b { font-size:.95rem; color:var(--primary); margin-right:auto; }
      [data-theme="dark"] .insp-eq-hd b { color:var(--text); }
      .insp-eq-quitar { min-height:44px; min-width:44px; border:1px solid var(--border); background:var(--bg-elevated); color:var(--danger); border-radius:var(--radius-sm); cursor:pointer; font-weight:700; }
      .insp-eq-datos { display:grid; grid-template-columns:repeat(auto-fit, minmax(150px, 1fr)); gap:8px; margin-bottom:8px; }
      .insp-eq-datos label, .insp-eq-acc label { font-size:.76rem; font-weight:600; color:var(--text-muted); display:block; }
      .insp-eq-datos .form-control, .insp-eq-acc .form-control { font-size:16px; min-height:44px; margin-top:2px; width:100%; }
      .insp-eq-cond { display:grid; grid-template-columns:repeat(auto-fit, minmax(210px, 1fr)); gap:6px 12px; }
      .insp-eq-cond > div { display:flex; align-items:center; gap:8px; }
      .insp-eq-cond span { flex:1; font-size:.86rem; }
      .insp-eq-cond .insp-res { flex:0 0 150px; }
      .insp-eq-hall { margin-top:8px; padding:8px 10px; border-radius:var(--radius-sm); background:var(--danger-soft); color:var(--danger-dark, var(--danger)); font-size:.84rem; font-weight:600; }
      .insp-eq-acc { display:grid; grid-template-columns:repeat(auto-fit, minmax(150px, 1fr)); gap:8px; margin-top:8px; }
      .insp-eq-acc .ancho { grid-column:1 / -1; }
      /* EPP: escoger trabajadores (como Registro de participación) y una tarjeta por trabajador con sus elementos */
      .insp-epp-filtros { display:grid; grid-template-columns:2fr 1fr; gap:8px; margin-bottom:8px; }
      .insp-epp-filtros .form-control { font-size:16px; min-height:44px; }
      .insp-epp-lista { max-height:260px; overflow-y:auto; border:1px solid var(--border); border-radius:var(--radius-md, 8px); background:var(--card-bg); }
      .insp-epp-op { display:flex; align-items:center; gap:10px; min-height:48px; padding:6px 12px; border-bottom:1px solid var(--border); cursor:pointer; font-size:.9rem; color:var(--text); }
      .insp-epp-op:last-child { border-bottom:0; }
      .insp-epp-op:hover { background:var(--bg-elevated); }
      .insp-epp-op input { width:20px; height:20px; flex:0 0 20px; accent-color:var(--primary); }
      .insp-epp-op small { display:block; color:var(--text-muted); font-size:.78rem; }
      .insp-epp-todos { display:flex; align-items:center; gap:8px; min-height:44px; font-size:.85rem; font-weight:600; color:var(--text); cursor:pointer; }
      .insp-epp-todos input { width:20px; height:20px; accent-color:var(--primary); }
      .insp-epp-cuenta { font-size:.82rem; color:var(--text-muted); margin:6px 0 10px; }
      .insp-epp-el { border-top:1px solid var(--border); padding:8px 0; }
      .insp-epp-el:first-of-type { border-top:0; }
      .insp-epp-el-hd { display:flex; align-items:center; gap:8px; margin-bottom:6px; }
      .insp-epp-el-hd span { flex:1; font-size:.9rem; font-weight:600; color:var(--text); }
      .insp-epp-el-hd small { display:block; font-weight:500; font-size:.76rem; color:var(--text-muted); }
      .insp-epp-el-hd button { min-height:36px; min-width:36px; border:1px solid var(--border); background:var(--bg-elevated); color:var(--text-muted); border-radius:var(--radius-sm); cursor:pointer; }
      .insp-epp-cal { display:grid; grid-template-columns:1fr 1.4fr; gap:8px; }
      .insp-epp-cal label { font-size:.74rem; font-weight:600; color:var(--text-muted); display:block; margin-bottom:2px; }
      .insp-epp-cal .insp-res button { font-size:.78rem; line-height:1.15; padding:4px; white-space:normal; }
      .insp-res button.on-R { background:var(--warning); border-color:var(--warning); color:#fff; }
      .insp-epp-agregar { font-size:16px; min-height:44px; margin-top:8px; }
      .insp-epp-el .form-control, .insp-epp-agregar { width:100%; box-sizing:border-box; }
      .insp-epp-nota { font-size:.78rem; color:var(--text-muted); margin:-4px 0 6px; }
      .insp-epp-copiar-btn { min-height:44px; padding:6px 12px; font-size:.78rem; font-weight:700; color:var(--primary); background:var(--info-soft); border:1px solid var(--primary); border-radius:var(--radius-sm); cursor:pointer; white-space:nowrap; font-family:inherit; }
      [data-theme="dark"] .insp-epp-copiar-btn { color:var(--text); }
      .insp-epp-copiar { margin:8px 0; padding:10px; border:1px solid var(--primary); border-radius:var(--radius-md, 8px); background:var(--bg-elevated); }
      .insp-epp-copiar-tit { font-size:.86rem; font-weight:700; color:var(--text); margin-bottom:4px; }
      .insp-epp-copiar-acc { display:flex; gap:8px; flex-wrap:wrap; margin-top:8px; }
      .insp-epp-copiar-acc .btn { min-height:44px; flex:1; }
      .insp-epp-ya { display:inline-block; margin-left:6px; padding:1px 6px; border-radius:999px; background:var(--warning-soft); color:var(--warning-dark, var(--warning)); font-size:.72rem; font-weight:700; }
      @media (max-width: 600px) { .insp-epp-filtros, .insp-epp-cal { grid-template-columns:1fr; } }
      .insp-det-extra { font-size:.8rem; color:var(--text-muted); margin-top:3px; }
      .insp-progreso { font-size:.8rem; font-weight:600; color:var(--text-muted); text-transform:none; letter-spacing:0; }
      .insp-pad-wrap { border:1px dashed var(--border-strong, var(--border)); border-radius:var(--radius-md, 8px); background:#fff; position:relative; }
      .insp-pad { width:100%; height:150px; display:block; touch-action:none; cursor:crosshair; }
      .insp-pad-acc { display:flex; justify-content:space-between; align-items:center; margin-top:4px; font-size:.78rem; color:var(--text-muted); }
      .insp-firma-reg { max-height:80px; max-width:240px; background:#fff; border:1px solid var(--border); border-radius:6px; padding:4px; }
      .insp-fotos { display:flex; gap:8px; flex-wrap:wrap; margin-top:8px; }
      .insp-fotos div { position:relative; }
      .insp-fotos img { width:90px; height:90px; object-fit:cover; border-radius:6px; border:1px solid var(--border); }
      .insp-fotos button { position:absolute; top:-6px; right:-6px; width:26px; height:26px; border-radius:50%; border:none; background:var(--danger); color:#fff; cursor:pointer; }
      .insp-det-res { display:inline-block; min-width:38px; text-align:center; font-weight:700; border-radius:999px; padding:2px 8px; font-size:.75rem; }
      .insp-det-res.C { background:var(--success-soft); color:var(--success-dark); }
      .insp-det-res.NC { background:var(--danger-soft); color:var(--danger-dark); }
      .insp-det-res.NA { background:var(--bg-elevated); color:var(--text-muted); }
      .insp-det-tabla { width:100%; border-collapse:collapse; font-size:.85rem; }
      .insp-det-tabla td { border-bottom:1px solid var(--border); padding:7px 6px; vertical-align:top; }
      .insp-firmas { display:grid; grid-template-columns:1fr 1fr; gap:12px; }
      .insp-firmas > div { border:1px solid var(--border); border-radius:8px; padding:8px; text-align:center; font-size:.82rem; }
      .insp-firmas img { max-height:70px; max-width:100%; background:#fff; }
      .insp-caja { background:var(--bg-elevated); border:1px solid var(--border); border-radius:8px; padding:8px 10px; white-space:pre-wrap; font-size:.86rem; }
      @media (max-width: 600px) { .insp-firmas { grid-template-columns:1fr; } .insp-modal { width:100%; max-height:100vh; border-radius:0; } }
    </style>`);
  }

  // ── Lista ─────────────────────────────────────────────────────────────────
  const COLUMNAS = [
    { clave: 'fecha', titulo: 'Fecha', ancho: 110, valor: (a) => a.fecha },
    { clave: 'operacion', titulo: 'Operación / Regional', ancho: 200, valor: (a) => `${a.operacion} ${a.regional}` },
    { clave: 'tipo', titulo: 'Tipo', ancho: 110, valor: (a) => a.tipo },
    { clave: 'cumplimiento', titulo: 'Cumplimiento', ancho: 130, valor: (a) => a.cumplimiento },
    { clave: 'nc', titulo: 'No cumple', ancho: 100, valor: (a) => a.totalNc },
    { clave: 'inspector', titulo: 'Inspeccionado por', ancho: 190, valor: (a) => a.inspector },
    { clave: 'coordinador', titulo: 'Coordinador', ancho: 190, valor: (a) => a.coordinador },
  ];
  const PRUEBAS = {
    regional: (a, v) => a.regional === v,
    operacion: (a, v) => a.operacion === v,
    tipo: (a, v) => a.tipo === v,
    hallazgos: (a, v) => (v === 'con' ? a.totalNc > 0 : a.totalNc === 0),
  };

  function montar(clave, titulo) {
    estilos();
    const pane = $(`pane-insp-${clave}`);
    const tabla = `insp-tabla-${clave}`;
    pane.innerHTML = `
      <div class="tab-header">
        <div class="tab-header-left">
          <h1 class="tab-title"><span>📋 ${esc(titulo)}</span><span class="badge badge-info" id="insp-total-${clave}">0 Registros</span><span class="badge badge-danger" id="insp-hallazgos-${clave}" style="font-size:.75rem">0 Con hallazgos</span></h1>
          <p class="tab-subtitle" id="insp-subtitulo-${clave}">Lista de chequeo por operación, con firma del coordinador y de SST</p>
        </div>
        <div class="tab-actions">
          <button class="btn btn-accent" id="insp-btn-nueva-${clave}" style="display:none" onclick="inspSst.nueva('${clave}')"><span>➕</span> Nueva inspección</button>
        </div>
      </div>
      <div class="card-filters">
        <div class="filtros-toggle" onclick="inspSst.toggleFiltros('${clave}')">
          <span class="filtros-toggle-left">Filtros <span class="filtros-badge" id="insp-badge-${clave}">0</span></span>
          <input type="search" class="form-control filtros-busqueda" id="insp-buscar-${clave}" placeholder="🔍 Buscar operación, inspector o coordinador..." aria-label="Buscar" oninput="inspSst.buscar('${clave}')" onclick="event.stopPropagation()" onkeydown="event.stopPropagation()">
          <span class="filtros-chevron" id="insp-chevron-${clave}">▸</span>
        </div>
        <div class="filtros-body" id="insp-filtros-${clave}" style="display:none">
          <div class="filters-grid">
            <div class="form-group"><label class="form-label">Regional</label><select class="form-control" id="insp-f-regional-${clave}" onchange="inspSst.filtro('${clave}')"></select></div>
            <div class="form-group"><label class="form-label">Operación</label><select class="form-control" id="insp-f-operacion-${clave}" onchange="inspSst.filtro('${clave}')"></select></div>
            <div class="form-group"><label class="form-label">Tipo</label><select class="form-control" id="insp-f-tipo-${clave}" onchange="inspSst.filtro('${clave}')"></select></div>
            <div class="form-group"><label class="form-label">Hallazgos</label><select class="form-control" id="insp-f-hallazgos-${clave}" onchange="inspSst.filtro('${clave}')"></select></div>
            <div class="form-group"><button class="btn btn-secondary btn-sm" onclick="inspSst.limpiar('${clave}')" style="height:38px;">Limpiar</button></div>
          </div>
        </div>
      </div>
      <div class="table-card"><div class="table-container" id="insp-cont-${clave}">
        <table class="data-table" id="${tabla}">
          <thead>${docInicial.encabezado(tabla, { columnas: COLUMNAS, orden: { clave: 'fecha', dir: 'desc' }, anchoAcciones: 120, alOrdenar: () => pintar(clave) })}</thead>
          <tbody id="insp-body-${clave}"><tr><td colspan="8" style="text-align:center;padding:24px;color:var(--text-muted)">Cargando inspecciones...</td></tr></tbody>
        </table>
      </div></div>`;
    docInicial.activar(tabla);
  }

  async function cargar(clave) {
    const s = estados[clave];
    const cont = $(`insp-cont-${clave}`);
    const conDatos = s.registros.length > 0;
    if (window.CargaSuave && conDatos) CargaSuave.mostrar(cont, 'Cargando…');
    try {
      const d = await api(`/${encodeURIComponent(clave)}/registros`);
      s.formato = d.formato;
      s.registros = d.registros || [];
      s.permisos = d.permisos || {};
      s.opsPorRegional = d.opsPorRegional || {};
      s.maxFotos = d.maxFotos || 0;
      $(`insp-btn-nueva-${clave}`).style.display = s.permisos.crear ? '' : 'none';
      $(`insp-subtitulo-${clave}`).textContent = `${s.formato.codigo} · Versión ${s.formato.version} · ${({ elementos: 'Revisión de elementos', extintores: 'Revisión de extintores', epp: 'EPP de los trabajadores' })[s.formato.tipoLista] || 'Lista de chequeo'} por operación · Firmas: ${s.formato.firma1 || 'Coordinador'} y ${s.formato.firma2 || 'SST'}`;
      const grupoTipo = $(`insp-f-tipo-${clave}`).closest('.form-group');
      if (grupoTipo) grupoTipo.style.display = s.formato.pideTipo === false ? 'none' : '';
      pintar(clave);
    } catch (e) {
      if (!conDatos) $(`insp-body-${clave}`).innerHTML = `<tr><td colspan="8" style="text-align:center;padding:24px;color:var(--danger)">${esc(e.message)}</td></tr>`;
      else aviso(e.message, 'error');
    } finally {
      if (window.CargaSuave && conDatos) CargaSuave.ocultar(cont);
    }
  }

  function pintar(clave) {
    const s = estados[clave];
    const buscados = s.registros.filter((a) => !s.q || norm(`${a.operacion} ${a.regional} ${a.inspector} ${a.coordinador} ${a.radicado}`).includes(norm(s.q)));
    const sin = docInicial.facetas(buscados, PRUEBAS, s.filtros);
    docInicial.select($(`insp-f-regional-${clave}`), { opciones: docInicial.distintos(s.registros, 'regional'), base: sin('regional'), prueba: PRUEBAS.regional, actual: s.filtros.regional, todos: 'Todas' });
    docInicial.select($(`insp-f-operacion-${clave}`), { opciones: docInicial.distintos(sin('operacion'), 'operacion'), base: sin('operacion'), prueba: PRUEBAS.operacion, actual: s.filtros.operacion, todos: 'Todas' });
    docInicial.select($(`insp-f-tipo-${clave}`), { opciones: [['Planeada', 'Planeada'], ['No planeada', 'No planeada']], base: sin('tipo'), prueba: PRUEBAS.tipo, actual: s.filtros.tipo });
    docInicial.select($(`insp-f-hallazgos-${clave}`), { opciones: [['con', 'Con hallazgos'], ['sin', 'Sin hallazgos']], base: sin('hallazgos'), prueba: PRUEBAS.hallazgos, actual: s.filtros.hallazgos });
    const lista = docInicial.ordenar(`insp-tabla-${clave}`, sin(null));
    $(`insp-total-${clave}`).textContent = `${lista.length} Registro${lista.length === 1 ? '' : 's'}`;
    $(`insp-hallazgos-${clave}`).textContent = `${lista.filter((a) => a.totalNc > 0).length} Con hallazgos`;
    $(`insp-badge-${clave}`).textContent = Object.values(s.filtros).filter(Boolean).length;
    const p = s.permisos;
    $(`insp-body-${clave}`).innerHTML = lista.length ? lista.map((a) => {
      const id = esc(a.id);
      const acciones = iconoSst('ojo', '#0284c7', 'Ver detalle', { onclick: `inspSst.detalle('${clave}', '${id}')` })
        + (a.pdfUrl ? iconoSst('pdf', '#dc2626', 'Abrir PDF', { href: a.pdfUrl }) : '')
        + (p.eliminar ? iconoSst('eliminar', '#b91c1c', 'Eliminar inspección', { onclick: `inspSst.eliminar('${clave}', '${id}')` }) : '');
      return `<tr style="cursor:pointer" onclick="inspSst.detalle('${clave}', '${id}')">
        <td><div class="acc-iconos">${acciones}</div></td>
        <td>${fechaCorta(a.fecha)}<div style="font-size:.75rem;color:var(--text-muted);font-family:var(--font-mono)">${esc(a.radicado)}</div></td>
        <td>${esc(a.operacion)}<div style="font-size:.75rem;color:var(--text-muted)">${esc(a.regional)}</div></td>
        <td>${esc(a.tipo || '—')}</td>
        <td style="text-align:right"><strong style="color:${colorCumplimiento(a.cumplimiento)}">${a.cumplimiento}%</strong><div style="font-size:.72rem;color:var(--text-muted)">${s.formato && s.formato.tipoLista === 'epp' ? `${plural(a.totalC, 'elemento sin hallazgos', 'elementos sin hallazgos')}` : `${plural(a.totalC, 'cumple', 'cumplen')} · ${plural(a.totalNa, 'no aplica', 'no aplican')}`}</div></td>
        <td style="text-align:right">${a.totalNc ? `<span class="badge badge-danger">${a.totalNc}</span>` : '<span class="badge badge-success">0</span>'}</td>
        <td>${esc(a.inspector)}</td>
        <td>${esc(a.coordinador || '—')}${a.inspectorEsCoordinador ? '<div style="font-size:.72rem;color:var(--text-muted)">Hizo la inspección</div>' : (a.firmaCoordinadorPendiente ? '<div><span class="badge badge-warning">Pendiente de firma</span></div>' : '')}</td>
      </tr>`;
    }).join('') : `<tr><td colspan="8" style="text-align:center;padding:24px;color:var(--text-muted)">${s.registros.length ? 'No hay inspecciones con estos filtros.' : 'Aún no se ha registrado ninguna inspección de este formato.'}</td></tr>`;
  }

  // ── Firma en pantalla ─────────────────────────────────────────────────────
  function crearPad(canvas) {
    const ctx = canvas.getContext('2d');
    let dibujando = false;
    let vacio = true;
    let listo = false;
    function ajustar() {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (!w || !h) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#0f172a';
      vacio = true;
      listo = true;
    }
    const punto = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    canvas.addEventListener('pointerdown', (e) => {
      if (!listo) ajustar();
      dibujando = true;
      canvas.setPointerCapture(e.pointerId);
      const p = punto(e);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      e.preventDefault();
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!dibujando) return;
      const p = punto(e);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      vacio = false;
      e.preventDefault();
    });
    const fin = () => { dibujando = false; };
    canvas.addEventListener('pointerup', fin);
    canvas.addEventListener('pointercancel', fin);
    return {
      ajustar,
      limpiar: () => { ajustar(); },
      vacio: () => vacio,
      dataUrl: () => (vacio ? null : canvas.toDataURL('image/png')),
    };
  }

  // Foto reducida (lado mayor 1280 px, JPEG) para no subir archivos pesados desde el celular
  function comprimirFoto(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const escala = Math.min(1, 1280 / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * escala);
        c.height = Math.round(img.height * escala);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.75));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No se pudo leer la foto.')); };
      img.src = url;
    });
  }

  // ── Modal ─────────────────────────────────────────────────────────────────
  function modal() {
    let ov = $('insp-modal');
    if (!ov) {
      document.body.insertAdjacentHTML('beforeend', `
        <div class="modal-overlay" id="insp-modal">
          <div class="insp-modal">
            <div class="insp-modal-hd"><span id="insp-modal-titulo"></span><button type="button" class="modal-close" aria-label="Cerrar" onclick="inspSst.cerrar()">&times;</button></div>
            <div class="insp-modal-bd" id="insp-modal-bd"></div>
            <div class="insp-modal-ft" id="insp-modal-ft"></div>
          </div>
        </div>`);
      ov = $('insp-modal');
    }
    return ov;
  }
  function abrirModal() {
    const ov = modal();
    ov.style.display = 'flex';
    if (typeof registrarModalBack === 'function' && !ov._backEntry) ov._backEntry = registrarModalBack(() => cerrarModal(true));
  }
  function cerrarModal(desdeAtras) {
    const ov = $('insp-modal');
    if (!ov) return;
    if (!desdeAtras && ov.dataset.sinGuardar === '1' && !confirm('¿Cerrar sin guardar la inspección? Se perderán las respuestas.')) return;
    ov.style.display = 'none';
    ov.dataset.sinGuardar = '';
    if (typeof cerrarModalBack === 'function' && ov._backEntry) { const e = ov._backEntry; ov._backEntry = null; if (!desdeAtras) cerrarModalBack(e); }
  }

  // ── Nueva inspección ──────────────────────────────────────────────────────
  let form = null; // estado del formulario abierto

  // reg: inspección guardada para editarla (mientras el coordinador no firme). Sin reg: inspección nueva.
  function nueva(clave, reg) {
    const s = estados[clave];
    if (!s || !s.formato) return;
    const edicion = !!reg;
    modal(); // la ventana se crea la primera vez que se usa
    const f = s.formato;
    const regs = Object.keys(s.opsPorRegional).sort();
    const unaFirma = !edicion && !!s.permisos.esCoordinador; // quien registra es coordinador: firma una sola vez
    form = { clave, editId: edicion ? reg.id : null, tipo: '', respuestas: {}, fotos: [], padCoord: null, padSst: null, firmaRegistrada: null, usarRegistrada: false, unaFirma, coordFirmaAhora: false };
    const elementos = f.tipoLista === 'elementos';
    const brm = f.escala === 'BRM';
    form.estados = {};
    form.valoraciones = {};
    const sinPlan = f.tipoLista === 'extintores' || f.tipoLista === 'epp' || brm; // el plan sale de cada hallazgo
    const et = etiquetas(f);
    const grupos = [];
    f.items.forEach((it) => {
      let g = grupos.find((x) => x.grupo === (it.grupo || ''));
      if (!g) { g = { grupo: it.grupo || '', items: [] }; grupos.push(g); }
      g.items.push(it);
    });
    form.grupos = grupos;
    const bien = brm ? 'Bueno' : 'Cumple';
    const btnTodo = (gi) => `<button type="button" class="insp-todo-c" onclick="inspSst.todoCumple(${gi})" title="Marca como ${bien} las preguntas de esta sección que aún no tienen respuesta">✓ Marcar todo "${bien}"</button>`;
    $('insp-modal-titulo').innerHTML = edicion
      ? `✏️ Editar · ${esc(f.nombre)}<small>${esc(f.codigo)} · Versión ${esc(f.version)} · Radicado ${esc(reg.radicado)}</small>`
      : `➕ ${esc(f.nombre)}<small>${esc(f.codigo)} · Versión ${esc(f.version)}</small>`;
    $('insp-modal-bd').innerHTML = `
      <div class="insp-sec">Datos de la inspección</div>
      <div class="insp-grid">
        ${f.pideTipo === false ? '' : `<div class="form-group"><label class="form-label">Tipo de inspección</label>
          <div class="insp-seg" id="insp-tipo"><button type="button" onclick="inspSst.tipo('Planeada', this)">Planeada</button><button type="button" onclick="inspSst.tipo('No planeada', this)">No planeada</button></div></div>`}
        <div class="form-group"><label class="form-label">Fecha</label><input type="date" class="form-control" id="insp-fecha" value="${hoyBogota()}" max="${hoyBogota()}"></div>
        ${edicion ? `<div class="form-group"><label class="form-label">Regional</label><select class="form-control" id="insp-regional" disabled><option>${esc(reg.regional)}</option></select></div>
        <div class="form-group"><label class="form-label">Operación</label><select class="form-control" id="insp-operacion" disabled><option>${esc(reg.operacion)}</option></select></div>` : `<div class="form-group"><label class="form-label">Regional</label><select class="form-control" id="insp-regional" onchange="inspSst.regional()"><option value="">Seleccione…</option>${regs.map((r) => `<option>${esc(r)}</option>`).join('')}</select></div>
        <div class="form-group"><label class="form-label">Operación</label><select class="form-control" id="insp-operacion" onchange="inspSst.operacion()" disabled><option value="">Seleccione la regional</option></select></div>`}
        ${f.pideUbicacion ? `<div class="form-group"><label class="form-label">${esc(et.ubicacion)}</label><input type="text" class="form-control" id="insp-ubicacion" maxlength="160" placeholder="${et.ubicacion === 'Ubicación' ? 'Dónde está, p. ej. Muelle 2, oficina' : 'P. ej. Muelle 2, zona de cargue'}"></div>` : ''}
        ${f.pideResponsableArea ? `<div class="form-group"><label class="form-label">${esc(et.responsable)}</label><input type="text" class="form-control" id="insp-responsable-area" maxlength="160" placeholder="${et.responsable === 'Responsable del área' ? 'Nombre de quien está a cargo del área' : 'P. ej. Cargue de mercancía'}"></div>` : ''}
      </div>
      ${f.tipoLista === 'extintores' ? htmlBaseEquipos(f) : f.tipoLista === 'epp' ? htmlBaseEpp(f) : grupos.map((g, gi) => `
        ${gi === 0 && grupos.length > 1 ? `<div style="display:flex;justify-content:flex-end;margin:14px 0 -6px"><button type="button" class="insp-todo-c" onclick="inspSst.todoCumple()" title="Marca como ${bien} todas las preguntas que aún no tienen respuesta">✓ Marcar todo "${bien}" en todas las secciones</button></div>` : ''}
        <div class="insp-sec"><span>${esc(g.grupo || 'Elementos para inspeccionar')}</span><span class="insp-sec-acc">${gi === 0 ? '<span class="insp-progreso" id="insp-progreso"></span>' : ''}${btnTodo(gi)}</span></div>
        ${f.instruccion && gi === 0 ? `<p style="font-size:.8rem;color:var(--text-muted);margin:-2px 0 8px">${esc(f.instruccion)}</p>` : ''}
        ${g.items.map((it) => `
          <div class="insp-item" id="insp-item-${it.orden}">
            <div class="insp-item-tx"><b>${it.orden}.</b>${esc(it.texto)}</div>
            ${elementos ? `${it.unidad ? `<div class="insp-item-req">Cantidad requerida: ${esc(it.unidad)}</div>` : ''}
            <div class="insp-item-datos">
              <div><label for="insp-can-${it.orden}">Cantidad encontrada</label><input type="number" inputmode="numeric" min="0" max="99999" step="1" class="form-control insp-campo" id="insp-can-${it.orden}" onchange="inspSst.revisarElemento(${it.orden})"></div>
              ${it.pideVencimiento ? `<div><label for="insp-ven-${it.orden}">Fecha de vencimiento</label><input type="date" class="form-control insp-campo" id="insp-ven-${it.orden}" onchange="inspSst.revisarElemento(${it.orden})"></div>` : '<div><label>Fecha de vencimiento</label><div style="font-size:.85rem;padding-top:12px;color:var(--text-muted)">No aplica</div></div>'}
            </div>` : ''}
            ${brm ? htmlPuntoBrm(it) : `<div class="insp-res">${['C', 'NC', 'NA'].map((r) => `<button type="button" data-r="${r}" onclick="inspSst.responder(${it.orden}, '${r}')">${TEXTO[r]}</button>`).join('')}</div>
            <input type="text" class="form-control insp-campo" id="insp-obs-${it.orden}" maxlength="500" placeholder="Describa el hallazgo de este punto (obligatorio)" style="display:none">`}
          </div>`).join('')}`).join('')}

      <div class="insp-sec">${sinPlan ? esc(et.observaciones) : `${esc(et.plan)} y ${esc(et.observaciones.charAt(0).toLowerCase() + et.observaciones.slice(1))}`}</div>
      <div class="form-group" style="${sinPlan ? 'display:none' : ''}"><label class="form-label">${esc(et.plan)} <span id="insp-plan-req" style="color:var(--danger);display:none">(obligatorio: hay puntos que no cumplen)</span></label><textarea class="form-control insp-campo" id="insp-plan" rows="3" maxlength="4000" placeholder="Qué se va a hacer, quién lo hace y para cuándo"></textarea></div>
      <div class="form-group"><label class="form-label">${esc(et.observaciones)}</label><textarea class="form-control insp-campo" id="insp-observaciones" rows="2" maxlength="4000"></textarea></div>

      ${edicion ? `<div class="insp-sec">Firmas y fotos</div>
      <div class="insp-caja">La operación, las firmas y las fotos no cambian. Al guardar, el PDF se genera de nuevo con los cambios y reemplaza al anterior; el ${esc(f.firma1 || 'coordinador')} firma después sobre la versión corregida (el enlace de WhatsApp sigue sirviendo).</div>` : `${s.maxFotos > 0 ? `
      <div class="insp-sec">Evidencia fotográfica <span class="insp-progreso">opcional · hasta ${s.maxFotos}</span></div>
      <label class="btn btn-secondary btn-sm" style="min-height:44px;display:inline-flex;align-items:center;gap:6px;cursor:pointer">📷 Agregar foto<input type="file" accept="image/*" capture="environment" multiple style="display:none" onchange="inspSst.fotos(this)"></label>
      <div class="insp-fotos" id="insp-fotos"></div>` : ''}

      <div class="insp-sec">${unaFirma ? 'Firma' : 'Firmas'}</div>
      ${unaFirma ? `<p style="font-size:.82rem;color:var(--text-muted);margin:0 0 10px">Usted es ${esc(f.firma1 || 'coordinador')}: la inspección lleva una sola firma, la suya.</p>` : `
      <div class="form-group"><label class="form-label">${esc(f.firma1 || 'Coordinador')}</label>
        <select class="form-control" id="insp-coord-sel" onchange="inspSst.coordinador()" disabled><option value="">Seleccione la operación</option></select>
        <input type="text" class="form-control insp-campo" id="insp-coord" maxlength="160" placeholder="Nombre completo" style="display:none;margin-top:8px"></div>
      <label class="form-label">Firma del ${esc(f.firma1 || 'coordinador')}</label>
      <div class="insp-seg" style="margin-bottom:8px"><button type="button" id="insp-coord-ahora" onclick="inspSst.coordFirma(true)">Firma ahora</button><button type="button" class="on" id="insp-coord-despues" onclick="inspSst.coordFirma(false)">Firma después</button></div>
      <div id="insp-coord-pad" style="display:none">
        <div class="insp-pad-wrap"><canvas class="insp-pad" id="insp-pad-coord"></canvas></div>
        <div class="insp-pad-acc"><span>Firme con el dedo o el mouse</span><button type="button" class="btn btn-secondary btn-sm" onclick="inspSst.limpiarPad('coord')">Limpiar</button></div>
      </div>
      <div id="insp-coord-nota" class="insp-caja">La inspección se guarda con la firma del ${esc(f.firma1 || 'coordinador')} pendiente. Al abrirla de nuevo aparece el espacio para firmar: él con su usuario (puede usar su firma registrada) o aquí, en este equipo; también puede enviarle el enlace por WhatsApp. El PDF se actualiza cuando firme.</div>`}
      <div style="margin-top:14px" id="insp-firma-sst"><span style="font-size:.85rem;color:var(--text-muted)">Cargando su firma…</span></div>`}`;
    $('insp-modal-ft').innerHTML = `
      <button class="btn btn-secondary" onclick="inspSst.cerrar()">Cancelar</button>
      <button class="btn btn-accent" id="insp-btn-guardar" onclick="inspSst.guardar()">${edicion ? 'Guardar cambios' : 'Guardar inspección'}</button>`;
    abrirModal();
    modal().dataset.sinGuardar = '1';
    $('insp-modal-bd').scrollTop = 0;
    if (f.tipoLista === 'extintores') {
      form.equipos = [];
      pintarEquipos();
      $('insp-fecha').addEventListener('change', () => form && pintarEquipos()); // la recarga vencida depende de la fecha
    }
    if (f.tipoLista === 'epp') {
      form.trabajadores = [];
      form.eppLista = null;
      pintarTrabajadores();
    }
    if (edicion) {
      llenarFormulario(reg);
      actualizarProgreso();
      return;
    }
    if (!unaFirma) {
      form.padCoord = crearPad($('insp-pad-coord'));
      requestAnimationFrame(() => form && form.padCoord.ajustar());
    }
    if (regs.length === 1) { $('insp-regional').value = regs[0]; elegirRegional(); }
    actualizarProgreso();
    cargarFirmaSst(clave);
  }

  // Edición: pone en el formulario lo que ya estaba guardado. Si el formato cambió (p. ej. el botiquín pide ahora
  // cantidades), las preguntas nuevas o los datos que faltan quedan vacíos para completarlos.
  function llenarFormulario(reg) {
    const f = estados[form.clave].formato;
    if (reg.fecha) $('insp-fecha').value = reg.fecha; // antes de los extintores: la recarga vencida depende de la fecha
    if (f.tipoLista === 'extintores') {
      form.equipos = (reg.respuestas || []).map((e) => ({
        tipo: e.tipo || '', agente: e.agente || '', capacidad: e.capacidad || '', ubicacion: e.ubicacion || '',
        recarga: e.recarga || '', proximaRecarga: e.proximaRecarga || '', condiciones: { ...(e.condiciones || {}) },
        accion: e.accion || '', responsable: e.responsable || '', fechaInicio: e.fechaInicio || '', fechaFin: e.fechaFin || '',
      }));
      pintarEquipos();
    }
    if (reg.tipo && $('insp-tipo')) {
      const b = Array.from($('insp-tipo').querySelectorAll('button')).find((x) => x.textContent.trim() === reg.tipo);
      if (b) inspSst.tipo(reg.tipo, b);
    }
    if ($('insp-ubicacion')) $('insp-ubicacion').value = reg.ubicacion || '';
    if ($('insp-responsable-area')) $('insp-responsable-area').value = reg.responsableArea || '';
    const porOrden = new Map((reg.respuestas || []).map((x) => [Number(x.orden), x]));
    if (f.tipoLista === 'epp') {
      form.trabajadores = (reg.respuestas || []).map((t) => ({
        identificacion: t.identificacion || '', nombre: t.nombre || '', cargo: t.cargo || '', idVinculacion: t.idVinculacion || '',
        elementos: (t.elementos || []).map((e) => ({ orden: Number(e.orden), estado: e.estado || '', uso: e.uso || '', observacion: e.observacion || '' })),
      }));
      pintarTrabajadores();
      cargarTrabajadoresEpp(reg.operacion);
    }
    if (f.tipoLista !== 'extintores' && f.tipoLista !== 'epp') f.items.forEach((it) => {
      const x = porOrden.get(Number(it.orden));
      if (!x) return;
      if ($(`insp-can-${it.orden}`) && x.cantidad != null) $(`insp-can-${it.orden}`).value = x.cantidad;
      if ($(`insp-ven-${it.orden}`) && x.vencimiento) $(`insp-ven-${it.orden}`).value = x.vencimiento;
      if (f.escala === 'BRM') {
        if (!BRM[x.estado]) return;
        $(`insp-obs-${it.orden}`).value = x.observacion || '';
        $(`insp-fpro-${it.orden}`).value = x.fechaProyectada || '';
        $(`insp-fcie-${it.orden}`).value = x.fechaCierre || '';
        $(`insp-rcie-${it.orden}`).value = x.responsableCierre || '';
        responderBrm(it.orden, x.estado);
        if (x.valoracion) valorar(it.orden, x.valoracion);
        return;
      }
      if (['C', 'NC', 'NA'].includes(x.resultado)) {
        $(`insp-obs-${it.orden}`).value = x.observacion || '';
        responder(it.orden, x.resultado);
      }
    });
    $('insp-plan').value = reg.planAccion || '';
    $('insp-observaciones').value = reg.observaciones || '';
    $('insp-modal-bd').scrollTop = 0;
  }

  async function cargarFirmaSst(clave) {
    let d = {};
    try { d = await api(`/${encodeURIComponent(clave)}/formulario`); } catch (_) { /* sin firma registrada */ }
    if (!form) return;
    form.firmaRegistrada = d.firmaRegistrada || null;
    form.usarRegistrada = !!form.firmaRegistrada;
    const f = estados[clave].formato;
    $('insp-firma-sst').innerHTML = `
      <label class="form-label">${form.unaFirma ? 'Su firma' : `Firma de ${esc(f.firma2 || 'SST')}`} (${esc((typeof CONFIG !== 'undefined' && CONFIG.usuarioNombre) || 'usted')})</label>
      ${form.firmaRegistrada ? `
        <div class="insp-seg" style="margin-bottom:8px"><button type="button" class="on" id="insp-sst-reg" onclick="inspSst.modoFirma(true)">Usar mi firma registrada</button><button type="button" id="insp-sst-nueva" onclick="inspSst.modoFirma(false)">Dibujar una nueva</button></div>
        <div id="insp-sst-prev"><img class="insp-firma-reg" src="${esc(form.firmaRegistrada)}" alt="Firma registrada"></div>` : ''}
      <div id="insp-sst-dibujo" style="${form.firmaRegistrada ? 'display:none' : ''}">
        <div class="insp-pad-wrap"><canvas class="insp-pad" id="insp-pad-sst"></canvas></div>
        <div class="insp-pad-acc"><span>${form.firmaRegistrada ? 'La nueva firma queda como su firma registrada' : 'No tiene firma registrada: dibújela (quedará registrada)'}</span><button type="button" class="btn btn-secondary btn-sm" onclick="inspSst.limpiarPad('sst')">Limpiar</button></div>
      </div>`;
    form.padSst = crearPad($('insp-pad-sst'));
    if (!form.firmaRegistrada) requestAnimationFrame(() => form && form.padSst.ajustar());
  }

  function elegirRegional() {
    const s = estados[form.clave];
    const reg = $('insp-regional').value;
    const ops = (s.opsPorRegional[reg] || []).slice().sort();
    const sel = $('insp-operacion');
    sel.disabled = !reg;
    sel.innerHTML = `<option value="">${reg ? 'Seleccione…' : 'Seleccione la regional'}</option>` + ops.map((o) => `<option>${esc(o)}</option>`).join('');
    if (ops.length === 1) { sel.value = ops[0]; elegirOperacion(); }
  }

  // Coordinadores de la operación (usuarios de LogyApp), como Informes Disciplinarios toma el nombre de quien reporta.
  // Con usuario, el coordinador puede firmar después con su sesión. "Otra persona" permite escribir el nombre.
  async function elegirOperacion() {
    if (estados[form.clave].formato.tipoLista === 'extintores') cargarEquiposAnteriores($('insp-operacion').value);
    if (estados[form.clave].formato.tipoLista === 'epp') cargarTrabajadoresEpp($('insp-operacion').value);
    if (form.unaFirma) return;
    const op = $('insp-operacion').value;
    const sel = $('insp-coord-sel');
    sel.disabled = !op;
    sel.innerHTML = `<option value="">${op ? 'Cargando…' : 'Seleccione la operación'}</option>`;
    elegirCoordinador();
    if (!op) return;
    let lista = [];
    try { lista = (await api(`/${encodeURIComponent(form.clave)}/formulario?operacion=${encodeURIComponent(op)}`)).coordinadores || []; } catch (_) { /* se escribe el nombre */ }
    if (!form || $('insp-operacion').value !== op) return;
    sel.innerHTML = `<option value="">${lista.length ? 'Seleccione…' : 'Sin coordinadores con usuario en esta operación'}</option>`
      + lista.map((c) => `<option value="${esc(c.id)}">${esc(c.nombre)}</option>`).join('')
      + '<option value="__otro">Otra persona (escribir el nombre)</option>';
    if (lista.length === 1) sel.value = lista[0].id;
    elegirCoordinador();
  }

  function elegirCoordinador() {
    const otro = $('insp-coord-sel').value === '__otro';
    const campo = $('insp-coord');
    campo.style.display = otro ? '' : 'none';
    if (otro) campo.focus();
  }

  // Escala B/R/M: botones Bueno / Regular / Malo / No aplica y, en Regular o Malo, los datos del hallazgo
  function htmlPuntoBrm(it) {
    const o = it.orden;
    return `<div class="insp-res">${Object.keys(BRM).map((e) => `<button type="button" data-e="${e}" onclick="inspSst.responderBrm(${o}, '${e}')">${BRM[e].texto}</button>`).join('')}</div>
      <div class="insp-brm" id="insp-brm-${o}">
        <label>Valoración del riesgo</label>
        <div class="insp-brm-val"><div class="insp-seg" id="insp-val-${o}">${['A', 'B', 'C'].map((v) => `<button type="button" data-v="${v}" onclick="inspSst.valorar(${o}, '${v}')">${v}</button>`).join('')}</div>
          <small>A: puede causar incapacidad permanente o la muerte · B: lesión grave con incapacidad temporal · C: lesión o daño menor</small></div>
        <label for="insp-obs-${o}">Anomalía detectada</label>
        <input type="text" class="form-control insp-campo" id="insp-obs-${o}" maxlength="500" placeholder="Qué se encontró (obligatorio)">
        <div class="insp-item-datos" style="margin:0">
          <div><label for="insp-fpro-${o}">Fecha proyectada de revisión</label><input type="date" class="form-control insp-campo" id="insp-fpro-${o}"></div>
          <div><label for="insp-fcie-${o}">Fecha de cierre (si ya se corrigió)</label><input type="date" class="form-control insp-campo" id="insp-fcie-${o}"></div>
        </div>
        <label for="insp-rcie-${o}">Responsable del cierre</label>
        <input type="text" class="form-control insp-campo" id="insp-rcie-${o}" maxlength="160" placeholder="Quién lo corrige (obligatorio)">
      </div>`;
  }

  function responderBrm(orden, e) {
    const def = BRM[e];
    if (!def) return;
    form.estados[orden] = e;
    form.respuestas[orden] = def.r;
    const item = $(`insp-item-${orden}`);
    item.classList.remove('falta');
    item.querySelectorAll('.insp-res button').forEach((b) => { b.className = b.dataset.e === e ? def.clase : ''; });
    const caja = $(`insp-brm-${orden}`);
    caja.style.display = def.r === 'NC' ? 'block' : 'none';
    if (def.r === 'NC' && !$(`insp-fpro-${orden}`).value) $(`insp-fpro-${orden}`).min = $('insp-fecha').value;
    actualizarProgreso();
  }

  function valorar(orden, v) {
    form.valoraciones = form.valoraciones || {};
    form.valoraciones[orden] = v;
    $(`insp-item-${orden}`).classList.remove('falta');
    $(`insp-val-${orden}`).querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
  }

  function responder(orden, r) {
    form.respuestas[orden] = r;
    const item = $(`insp-item-${orden}`);
    item.classList.remove('falta');
    item.querySelectorAll('.insp-res button').forEach((b) => { b.className = b.dataset.r === r ? `on-${r}` : ''; });
    // Como en Vehículos: la observación solo se pide cuando el punto no cumple
    const obs = $(`insp-obs-${orden}`);
    obs.style.display = r === 'NC' ? '' : 'none';
    if (r === 'NC') obs.focus();
    actualizarProgreso();
  }

  function actualizarProgreso() {
    if (estados[form.clave].formato.tipoLista === 'epp') {
      const prog = $('insp-progreso');
      const malos = form.trabajadores.filter((t) => estadoTrabajador(t).malo).length;
      if (prog) prog.textContent = `${plural(form.trabajadores.length, 'trabajador', 'trabajadores')}${malos ? ` · ${malos} con hallazgos` : ''}`;
      return;
    }
    if (estados[form.clave].formato.tipoLista === 'extintores') {
      const prog = $('insp-progreso');
      const malos = form.equipos.filter((e) => estadoEquipo(e).malo).length;
      if (prog) prog.textContent = `${plural(form.equipos.length, 'extintor', 'extintores')}${malos ? ` · ${malos} con hallazgos` : ''}`;
      return;
    }
    const total = estados[form.clave].formato.items.length;
    const resp = Object.keys(form.respuestas).length;
    const prog = $('insp-progreso');
    if (prog) prog.textContent = `${resp} de ${total} respondidas`;
    const hayNc = Object.values(form.respuestas).includes('NC');
    $('insp-plan-req').style.display = hayNc ? '' : 'none';
  }

  async function agregarFotos(input) {
    const max = estados[form.clave].maxFotos;
    const archivos = Array.from(input.files || []);
    input.value = '';
    for (const f of archivos) {
      if (form.fotos.length >= max) { aviso(`Máximo ${max} fotos.`, 'warning'); break; }
      try { form.fotos.push(await comprimirFoto(f)); } catch (e) { aviso(e.message, 'error'); }
    }
    pintarFotos();
  }
  function pintarFotos() {
    $('insp-fotos').innerHTML = form.fotos.map((src, i) => `<div><img src="${src}" alt="Foto ${i + 1}"><button type="button" aria-label="Quitar foto" onclick="inspSst.quitarFoto(${i})">×</button></div>`).join('');
  }

  async function guardar() {
    const s = estados[form.clave];
    const items = s.formato.items;
    const faltan = items.filter((it) => !form.respuestas[it.orden]);
    const ir = (el, msg) => { aviso(msg, 'warning'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
    if (s.formato.pideTipo !== false && !form.tipo) return ir($('insp-tipo'), 'Indique si la inspección es planeada o no planeada.');
    if (!$('insp-fecha').value) return ir($('insp-fecha'), 'Indique la fecha de la inspección.');
    if (!$('insp-operacion').value) return ir($('insp-regional'), 'Seleccione la regional y la operación.');
    const et = etiquetas(s.formato);
    if (s.formato.pideUbicacion && !$('insp-ubicacion').value.trim()) return ir($('insp-ubicacion'), `Escriba el dato «${et.ubicacion}».`);
    if (s.formato.pideResponsableArea && !$('insp-responsable-area').value.trim()) return ir($('insp-responsable-area'), 'Escriba el nombre del responsable del área.');
    const esExt = s.formato.tipoLista === 'extintores';
    const esEpp = s.formato.tipoLista === 'epp';
    if (esExt) {
      const err = validarEquipos();
      if (err) return ir(err.el, err.msg);
    }
    if (esEpp) {
      const err = validarTrabajadores();
      if (err) return ir(err.el, err.msg);
    }
    if (!esExt && !esEpp && faltan.length) {
      faltan.forEach((it) => $(`insp-item-${it.orden}`).classList.add('falta'));
      return ir($(`insp-item-${faltan[0].orden}`), `Faltan ${faltan.length} pregunta${faltan.length === 1 ? '' : 's'} por responder.`);
    }
    if (s.formato.escala === 'BRM') {
      for (const it of items) {
        if (form.respuestas[it.orden] !== 'NC') continue;
        const marcar = (el, msg) => { $(`insp-item-${it.orden}`).classList.add('falta'); return ir(el, `${it.orden}. ${it.texto} (${BRM[form.estados[it.orden]].texto}): ${msg}`); };
        if (!form.valoraciones[it.orden]) return marcar($(`insp-val-${it.orden}`), 'indique la valoración A, B o C.');
        if (!$(`insp-obs-${it.orden}`).value.trim()) return marcar($(`insp-obs-${it.orden}`), 'describa la anomalía detectada.');
        if (!$(`insp-fpro-${it.orden}`).value) return marcar($(`insp-fpro-${it.orden}`), 'indique la fecha proyectada de revisión.');
        if ($(`insp-fpro-${it.orden}`).value < $('insp-fecha').value) return marcar($(`insp-fpro-${it.orden}`), 'la fecha proyectada no puede ser anterior a la inspección.');
        if (!$(`insp-rcie-${it.orden}`).value.trim()) return marcar($(`insp-rcie-${it.orden}`), 'escriba el responsable del cierre.');
      }
    }
    const ncSinObs = items.find((it) => form.respuestas[it.orden] === 'NC' && !$(`insp-obs-${it.orden}`).value.trim());
    if (ncSinObs) { $(`insp-item-${ncSinObs.orden}`).classList.add('falta'); return ir($(`insp-obs-${ncSinObs.orden}`), `Escriba la observación de la pregunta ${ncSinObs.orden} (No cumple).`); }
    if (s.formato.tipoLista === 'elementos') {
      const fechaInsp = $('insp-fecha').value;
      for (const it of items) {
        const r = form.respuestas[it.orden];
        const can = $(`insp-can-${it.orden}`).value.trim();
        const ven = it.pideVencimiento ? $(`insp-ven-${it.orden}`).value : '';
        const marcar = (el, msg) => { $(`insp-item-${it.orden}`).classList.add('falta'); return ir(el, `${it.orden}. ${it.texto}: ${msg}`); };
        if (r !== 'NA' && can === '') return marcar($(`insp-can-${it.orden}`), 'escriba la cantidad encontrada.');
        if (r === 'C' && Number(can) === 0) return marcar($(`insp-can-${it.orden}`), 'no hay existencias, márquelo como No cumple.');
        if (r === 'C' && it.pideVencimiento && !ven) return marcar($(`insp-ven-${it.orden}`), 'escriba la fecha de vencimiento.');
        if (r === 'C' && ven && ven < fechaInsp) return marcar($(`insp-ven-${it.orden}`), 'está vencido, márquelo como No cumple.');
      }
    }
    const hayNc = Object.values(form.respuestas).includes('NC');
    if (hayNc && s.formato.escala !== 'BRM' && !$('insp-plan').value.trim()) return ir($('insp-plan'), `Hay puntos que no cumplen: escriba «${et.plan}».`);
    let coordinadorUsuario = '';
    let coordinadorNombre = '';
    let firmaCoordinador = null;
    if (!form.unaFirma && !form.editId) {
      const cSel = $('insp-coord-sel').value;
      if (cSel === '__otro') {
        coordinadorNombre = $('insp-coord').value.trim();
        if (!coordinadorNombre) return ir($('insp-coord'), `Escriba el nombre del ${s.formato.firma1 || 'coordinador'}.`);
      } else if (cSel) {
        coordinadorUsuario = cSel;
      } else {
        return ir($('insp-coord-sel'), `Escoja el ${s.formato.firma1 || 'coordinador'}.`);
      }
      if (form.coordFirmaAhora) {
        firmaCoordinador = form.padCoord.dataUrl();
        if (!firmaCoordinador) return ir($('insp-pad-coord'), `Falta la firma del ${s.formato.firma1 || 'coordinador'}. Si no está presente, escoja «Firma después».`);
      }
    }
    const firmaSst = form.editId || form.usarRegistrada ? null : (form.padSst && form.padSst.dataUrl());
    if (!form.editId && !form.usarRegistrada && !firmaSst) return ir($('insp-pad-sst'), 'Falta su firma.');

    const datos = {
      tipo: form.tipo,
      fecha: $('insp-fecha').value,
      operacion: $('insp-operacion').value,
      ubicacion: s.formato.pideUbicacion ? $('insp-ubicacion').value.trim() : '',
      responsableArea: s.formato.pideResponsableArea ? $('insp-responsable-area').value.trim() : '',
      equipos: esExt ? form.equipos : undefined,
      trabajadores: esEpp ? form.trabajadores : undefined,
      respuestas: esExt || esEpp ? [] : items.map((it) => {
        const x = { orden: it.orden, resultado: form.respuestas[it.orden], observacion: form.respuestas[it.orden] === 'NC' ? $(`insp-obs-${it.orden}`).value.trim() : '' };
        if (s.formato.escala === 'BRM' && x.resultado === 'NC') {
          Object.assign(x, { valoracion: form.valoraciones[it.orden], fechaProyectada: $(`insp-fpro-${it.orden}`).value,
            fechaCierre: $(`insp-fcie-${it.orden}`).value, responsableCierre: $(`insp-rcie-${it.orden}`).value.trim() });
        }
        if (s.formato.escala === 'BRM') x.estado = form.estados[it.orden];
        if (s.formato.tipoLista === 'elementos') {
          x.cantidad = $(`insp-can-${it.orden}`).value.trim();
          x.vencimiento = it.pideVencimiento ? $(`insp-ven-${it.orden}`).value : '';
        }
        return x;
      }),
      observaciones: $('insp-observaciones').value.trim(),
      planAccion: $('insp-plan').value.trim(),
      coordinadorUsuario,
      coordinadorNombre,
      firmaCoordinador,
      usarFirmaRegistrada: form.usarRegistrada,
      firmaInspector: firmaSst,
      fotos: form.fotos,
    };
    const btn = $('insp-btn-guardar');
    btn.disabled = true;
    btn.textContent = 'Guardando y generando PDF…';
    try {
      const clave = form.clave;
      if (form.editId) {
        const id = form.editId;
        ['coordinadorUsuario', 'coordinadorNombre', 'firmaCoordinador', 'usarFirmaRegistrada', 'firmaInspector', 'fotos', 'operacion'].forEach((k) => delete datos[k]);
        const d = await api(`/${encodeURIComponent(clave)}/registros/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(datos) });
        modal().dataset.sinGuardar = '';
        form = null;
        aviso(d.pdfOk ? 'Cambios guardados y PDF actualizado.' : 'Cambios guardados. El PDF no se pudo actualizar: use «Regenerar PDF».', d.pdfOk ? 'success' : 'warning');
        await cargar(clave);
        return detalle(clave, id);
      }
      const d = await api(`/${encodeURIComponent(clave)}/registros`, { method: 'POST', body: JSON.stringify(datos) });
      modal().dataset.sinGuardar = '';
      cerrarModal();
      form = null;
      const pendiente = d.registro.firmaCoordinadorPendiente ? ` Queda pendiente la firma del ${s.formato.firma1 || 'coordinador'}.` : '';
      aviso(d.registro.pdfUrl ? `Inspección guardada y PDF generado.${pendiente}` : 'Inspección guardada. El PDF no se pudo generar: ábrala y use «Generar PDF».', d.registro.pdfUrl ? 'success' : 'warning');
      await cargar(clave);
    } catch (e) {
      aviso(e.message, 'error');
      btn.disabled = false;
      btn.textContent = form && form.editId ? 'Guardar cambios' : 'Guardar inspección';
    }
  }

  // ── Detalle ───────────────────────────────────────────────────────────────
  async function detalle(clave, id) {
    const s = estados[clave];
    let r;
    try { r = (await api(`/${encodeURIComponent(clave)}/registros/${encodeURIComponent(id)}`)).registro; } catch (e) { return aviso(e.message, 'error'); }
    form = null;
    modal();
    const f = s.formato;
    const et = etiquetas(f);
    const variosGrupos = new Set(r.respuestas.map((x) => x.grupo || '')).size > 1;
    let grupoDet = null;
    $('insp-modal-titulo').innerHTML = `📋 ${esc(f.nombre)} · ${fechaCorta(r.fecha)}<small>${esc(r.codigoFormato)} v${esc(r.versionFormato)} · Radicado ${esc(r.radicado)}</small>`;
    $('insp-modal-bd').innerHTML = `
      <div class="insp-grid" style="font-size:.88rem">
        <div><div class="form-label">Operación</div><strong>${esc(r.operacion)}</strong><div style="color:var(--text-muted);font-size:.78rem">${esc(r.regional)}</div></div>
        ${r.tipo ? `<div><div class="form-label">Tipo</div><strong>${esc(r.tipo)}</strong></div>` : ''}
        ${r.ubicacion ? `<div><div class="form-label">${esc(et.ubicacion)}</div><strong>${esc(r.ubicacion)}</strong></div>` : ''}
        ${r.responsableArea ? `<div><div class="form-label">${esc(et.responsable)}</div><strong>${esc(r.responsableArea)}</strong></div>` : ''}
        <div><div class="form-label">Cumplimiento</div><strong style="color:${colorCumplimiento(r.cumplimiento)}">${r.cumplimiento}%</strong><div style="color:var(--text-muted);font-size:.78rem">${f.tipoLista === 'epp' ? `Elementos sin hallazgos: ${r.totalC} · Con hallazgos: ${r.totalNc}` : f.tipoLista === 'extintores' ? `En buen estado: ${r.totalC} · Con hallazgos: ${r.totalNc}` : `Cumple: ${r.totalC} · No cumple: ${r.totalNc} · No aplica: ${r.totalNa}`}</div></div>
        <div><div class="form-label">Inspeccionado por</div><strong>${esc(r.inspector)}</strong><div style="color:var(--text-muted);font-size:.78rem">${esc(r.inspectorCargo)}</div></div>
      </div>
      <div class="insp-sec">${f.tipoLista === 'elementos' ? 'Elementos' : f.tipoLista === 'extintores' ? 'Extintores' : f.tipoLista === 'epp' ? 'Trabajadores y elementos de protección' : 'Lista de chequeo'}</div>
      <table class="insp-det-tabla no-densidad">${r.respuestas.map((x) => `${(() => {
        // Varias secciones (riesgo mecánico): el nombre de cada una antes de sus preguntas
        if (!variosGrupos || (x.grupo || '') === grupoDet) return '';
        grupoDet = x.grupo || '';
        return `<tr><td colspan="3" style="font-weight:700;color:var(--primary);padding-top:10px">${esc(grupoDet)}</td></tr>`;
      })()}<tr>
        <td style="width:28px;color:var(--text-muted);font-weight:700">${esc(x.orden)}</td>
        <td>${esc(x.texto)}${datosElemento(x)}${x.observacion ? `<div style="font-size:.8rem;color:var(--text-muted);margin-top:3px">💬 ${esc(x.observacion)}</div>` : ''}</td>
        <td style="width:96px;text-align:right"><span class="insp-det-res ${esc(x.estado === 'R' ? 'R' : x.resultado)}">${esc(x.estadoTexto || TEXTO[x.resultado] || x.resultado)}</span></td></tr>`).join('')}</table>
      <div class="insp-sec">${esc(et.plan)}</div><div class="insp-caja">${esc(r.planAccion || 'Sin hallazgos: no se requiere plan de acción.')}</div>
      ${r.observaciones ? `<div class="insp-sec">${esc(et.observaciones)}</div><div class="insp-caja">${esc(r.observaciones)}</div>` : ''}
      ${r.fotos.length ? `<div class="insp-sec">Evidencia fotográfica</div><div class="insp-fotos">${r.fotos.map((u, i) => `<a href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" alt="Evidencia ${i + 1}"></a>`).join('')}</div>` : ''}
      <div class="insp-sec">${r.inspectorEsCoordinador ? 'Firma' : 'Firmas'}</div>
      ${r.inspectorEsCoordinador ? `
      <div class="insp-firmas" style="grid-template-columns:1fr">
        <div>${imgFirma(r.firmaInspectorUrl)}<div style="font-weight:700">${esc(f.firma1 || 'Coordinador')}</div><div>${esc(r.inspector)}${r.inspectorCargo ? ` · ${esc(r.inspectorCargo)}` : ''}</div></div>
      </div>` : `
      <div class="insp-firmas">
        <div>${r.firmaCoordinadorUrl ? imgFirma(r.firmaCoordinadorUrl) : '<div style="padding:16px 0"><span class="badge badge-warning">Pendiente de firma</span></div>'}<div style="font-weight:700">${esc(f.firma1 || 'Coordinador')}</div><div>${esc(r.coordinador)}</div></div>
        <div>${imgFirma(r.firmaInspectorUrl)}<div style="font-weight:700">${esc(f.firma2 || 'SST')}</div><div>${esc(r.inspector)}</div></div>
      </div>
      ${r.tokenFirma ? htmlEnlaceFirma(f, r) : ''}
      ${r.puedeFirmarCoordinador ? htmlFirmarCoordinador(f, r) : ''}`}`;
    const p = s.permisos;
    detalleAbierto = r;
    $('insp-modal-ft').innerHTML = `
      ${r.puedeEditar ? `<button class="btn btn-secondary" onclick="inspSst.editar('${clave}')">✏️ Editar</button>` : ''}
      ${p.eliminar ? `<button class="btn btn-secondary" style="color:var(--danger);margin-right:auto" onclick="inspSst.eliminar('${clave}', '${esc(r.id)}')">Eliminar</button>` : ''}
      ${p.crear ? `<button class="btn btn-secondary" onclick="inspSst.regenerar('${clave}', '${esc(r.id)}', this)">${r.pdfUrl ? 'Regenerar PDF' : 'Generar PDF'}</button>` : ''}
      ${r.pdfUrl ? `<a class="btn btn-accent" href="${esc(r.pdfUrl)}" target="_blank" rel="noopener">Abrir PDF</a>` : ''}
      <button class="btn btn-secondary" onclick="inspSst.cerrar()">Cerrar</button>`;
    abrirModal();
    $('insp-modal-bd').scrollTop = 0;
    if (r.puedeFirmarCoordinador) {
      firmaDet = { clave, id: r.id, pad: crearPad($('insp-pad-det')), firmaRegistrada: r.firmaRegistrada, usarRegistrada: !!r.firmaRegistrada };
      if (!r.firmaRegistrada) requestAnimationFrame(() => firmaDet && firmaDet.pad.ajustar());
    } else {
      firmaDet = null;
    }
  }

  // Elementos (botiquín): cantidad requerida, encontrada y vencimiento
  function datosElemento(x) {
    const p = [];
    if (x.unidad) p.push(`Requerido: ${esc(x.unidad)}`);
    if (x.cantidad != null && x.cantidad !== '') p.push(`Encontrado: ${esc(x.cantidad)}`);
    if (x.vencimiento) p.push(`Vence: ${fechaCorta(x.vencimiento)}`);
    if (x.valoracion) p.push(`Valoración ${esc(x.valoracion)}`);
    if (x.responsableCierre) p.push(`Responsable del cierre: ${esc(x.responsableCierre)}`);
    if (x.fechaProyectada) p.push(`Revisión: ${fechaCorta(x.fechaProyectada)}`);
    if (x.fechaCierre) p.push(`Cierre: ${fechaCorta(x.fechaCierre)}`);
    // EPP: los elementos del trabajador, con su estado y uso (los hallazgos ya salen en la observación)
    if (Array.isArray(x.elementos)) {
      return `<div class="insp-det-extra">${x.elementos.map((e) => `${e.hallazgo ? '⚠ ' : ''}${esc(e.texto)}: ${esc([e.estadoTexto, e.usoTexto].filter(Boolean).join(', '))}`).join('<br>')}</div>`;
    }
    return p.length ? `<div class="insp-det-extra">${p.join(' · ')}</div>` : '';
  }

  // Al escribir cantidad o vencimiento: sin existencias o vencido → No cumple, con la observación sugerida
  function revisarElemento(orden) {
    const it = estados[form.clave].formato.items.find((x) => Number(x.orden) === Number(orden));
    if (!it) return;
    const can = $(`insp-can-${orden}`).value.trim();
    const venEl = $(`insp-ven-${orden}`);
    const ven = venEl ? venEl.value : '';
    const fechaInsp = $('insp-fecha').value;
    let motivo = '';
    if (ven && fechaInsp && ven < fechaInsp) motivo = `Vencido el ${fechaCorta(ven)}`;
    else if (can !== '' && Number(can) === 0) motivo = 'Sin existencias';
    if (!motivo) return;
    const obs = $(`insp-obs-${orden}`);
    if (!obs.value.trim()) obs.value = motivo;
    responder(orden, 'NC');
    aviso(`${orden}. ${it.texto}: ${motivo.toLowerCase()}, queda como No cumple.`, 'warning');
  }

  // ── Extintores (tipo_lista 'extintores'): una tarjeta por equipo ────────────
  const CONDICION = {
    BM: { valores: ['B', 'M'], bueno: 'B', texto: { B: 'Bueno', M: 'Malo' } },
    SN: { valores: ['S', 'N'], bueno: 'S', texto: { S: 'Sí', N: 'No' } },
  };
  const equipoVacio = () => ({ tipo: '', agente: '', capacidad: '', ubicacion: '', recarga: '', proximaRecarga: '', condiciones: {}, accion: '', responsable: '', fechaInicio: '', fechaFin: '' });
  function unAnoDespues(fecha) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha || '');
    return m ? `${Number(m[1]) + 1}-${m[2]}-${m[3] === '29' && m[2] === '02' ? '28' : m[3]}` : '';
  }
  // Mismas reglas del servidor: una condición mala o la recarga vencida dejan el extintor con hallazgos
  function estadoEquipo(e) {
    const f = estados[form.clave].formato;
    const hallazgos = [];
    let faltan = 0;
    f.items.forEach((it) => {
      const op = CONDICION[it.opciones] || CONDICION.BM;
      const v = e.condiciones[it.orden];
      if (!v) faltan++;
      else if (v !== op.bueno) hallazgos.push(`${it.texto}: ${op.texto[v]}`);
    });
    const fechaInsp = $('insp-fecha') ? $('insp-fecha').value : '';
    if (e.proximaRecarga && fechaInsp && e.proximaRecarga < fechaInsp) hallazgos.push(`Recarga vencida el ${fechaCorta(e.proximaRecarga)}`);
    return { hallazgos, faltan, malo: hallazgos.length > 0 };
  }
  function htmlBaseEquipos(f) {
    const o = f.opcionesEquipo || {};
    const dl = (id, xs) => `<datalist id="${id}">${(xs || []).map((x) => `<option value="${esc(x)}">`).join('')}</datalist>`;
    return `
      <div class="insp-sec"><span>Extintores</span><span class="insp-progreso" id="insp-progreso"></span></div>
      ${f.instruccion ? `<p style="font-size:.8rem;color:var(--text-muted);margin:-2px 0 8px">${esc(f.instruccion)}</p>` : ''}
      <div id="insp-eq-aviso" class="insp-caja" style="display:none;margin-bottom:8px"></div>
      <div id="insp-equipos"></div>
      <button type="button" class="btn btn-secondary" style="min-height:44px;width:100%" onclick="inspSst.agregarEquipo()">＋ Agregar extintor</button>
      ${dl('insp-dl-tipos', o.tipos)}${dl('insp-dl-agentes', o.agentes)}${dl('insp-dl-capacidades', o.capacidades)}`;
  }
  function htmlEquipo(e, i) {
    const f = estados[form.clave].formato;
    const st = estadoEquipo(e);
    const campo = (k, label, extra = '') => `<div><label for="insp-eq-${i}-${k}">${label}</label><input class="form-control" id="insp-eq-${i}-${k}" value="${esc(e[k])}" ${extra} oninput="inspSst.eqCampo(${i}, '${k}', this.value)"></div>`;
    const fechaC = (k, label) => `<div><label for="insp-eq-${i}-${k}">${label}</label><input type="date" class="form-control" id="insp-eq-${i}-${k}" value="${esc(e[k])}" onchange="inspSst.eqFecha(${i}, '${k}', this.value)"></div>`;
    const completo = !st.faltan;
    return `<div class="insp-eq ${completo ? (st.malo ? 'malo' : 'bueno') : ''}" id="insp-eq-${i}">
      <div class="insp-eq-hd"><b>Extintor ${i + 1}</b>
        <button type="button" class="insp-todo-c" onclick="inspSst.eqTodoBien(${i})" title="Marca como buenas las condiciones de este extintor que aún no están calificadas">✓ Todo bien</button>
        <button type="button" class="insp-eq-quitar" onclick="inspSst.quitarEquipo(${i})" aria-label="Quitar el extintor ${i + 1}" title="Quitar este extintor">✕</button></div>
      <div class="insp-eq-datos">
        ${campo('tipo', 'Tipo de extintor', 'list="insp-dl-tipos" maxlength="60" placeholder="Portátil"')}
        ${campo('agente', 'Clase de agente extintor', 'list="insp-dl-agentes" maxlength="80" placeholder="Multipropósito ABC"')}
        ${campo('capacidad', 'Capacidad', 'list="insp-dl-capacidades" maxlength="30" placeholder="10 lb"')}
        ${campo('ubicacion', 'Ubicación', 'maxlength="120" placeholder="Muelle 2, junto a la puerta"')}
        ${fechaC('recarga', 'Fecha de recarga')}
        ${fechaC('proximaRecarga', 'Próxima recarga')}
      </div>
      <div class="insp-eq-cond">${f.items.map((it) => {
        const op = CONDICION[it.opciones] || CONDICION.BM;
        const v = e.condiciones[it.orden];
        return `<div><span>${esc(it.texto)}</span><div class="insp-res">${op.valores.map((x) => `<button type="button" class="${v === x ? (x === op.bueno ? 'on-C' : 'on-NC') : ''}" onclick="inspSst.eqCond(${i}, ${it.orden}, '${x}')">${op.texto[x]}</button>`).join('')}</div></div>`;
      }).join('')}</div>
      ${st.malo ? `<div class="insp-eq-hall">⚠ ${esc(st.hallazgos.join(' · '))}</div>
      <div class="insp-eq-acc">
        <div class="ancho"><label for="insp-eq-${i}-accion">Acciones a seguir</label><textarea class="form-control" id="insp-eq-${i}-accion" rows="2" maxlength="500" placeholder="Qué se va a hacer con este extintor" oninput="inspSst.eqCampo(${i}, 'accion', this.value)">${esc(e.accion)}</textarea></div>
        ${campo('responsable', 'Responsable', 'maxlength="120" placeholder="Quién lo hace"')}
        ${fechaC('fechaInicio', 'Fecha de iniciación')}
        ${fechaC('fechaFin', 'Fecha de terminación')}
      </div>` : ''}
    </div>`;
  }
  function pintarEquipos() {
    const cont = $('insp-equipos');
    if (!cont) return;
    if (!form.equipos.length) form.equipos.push(equipoVacio());
    cont.innerHTML = form.equipos.map(htmlEquipo).join('');
    actualizarProgreso();
  }
  function repintarEquipo(i) {
    const el = $(`insp-eq-${i}`);
    if (el) el.outerHTML = htmlEquipo(form.equipos[i], i);
    actualizarProgreso();
  }
  // Al escoger la operación: los extintores de su última inspección (solo sus datos; las condiciones se califican de nuevo)
  async function cargarEquiposAnteriores(op) {
    if (!form || form.editId || !op) return;
    const yaEscritos = form.equipos.some((e) => e.tipo || e.ubicacion || Object.keys(e.condiciones).length);
    let lista = [];
    try { lista = (await api(`/${encodeURIComponent(form.clave)}/formulario?operacion=${encodeURIComponent(op)}`)).equiposAnteriores || []; } catch (_) { /* se escriben a mano */ }
    if (!form || $('insp-operacion').value !== op) return;
    const aviso = $('insp-eq-aviso');
    if (lista.length && (!yaEscritos || confirm(`La última inspección de ${op} tiene ${plural(lista.length, 'extintor', 'extintores')}. ¿Reemplazar los que escribió por esos?`))) {
      form.equipos = lista.map((e) => ({ ...equipoVacio(), ...e, condiciones: {} }));
      aviso.textContent = `Se cargaron ${plural(lista.length, 'extintor', 'extintores')} de la última inspección de ${op}. Revise sus datos y califique las condiciones; agregue o quite los que cambiaron.`;
      aviso.style.display = '';
    } else {
      aviso.style.display = 'none';
    }
    pintarEquipos();
  }
  function validarEquipos() {
    const f = estados[form.clave].formato;
    const fechaInsp = $('insp-fecha').value;
    for (let i = 0; i < form.equipos.length; i++) {
      const e = form.equipos[i];
      const n = `Extintor ${i + 1}`;
      const marca = (k, msg) => { $(`insp-eq-${i}`).classList.add('falta'); return { el: $(`insp-eq-${i}-${k}`) || $(`insp-eq-${i}`), msg: `${n}: ${msg}` }; };
      if (!e.tipo.trim()) return marca('tipo', 'escriba el tipo de extintor.');
      if (!e.agente.trim()) return marca('agente', 'escriba la clase de agente extintor.');
      if (!e.capacidad.trim()) return marca('capacidad', 'escriba la capacidad.');
      if (!e.ubicacion.trim()) return marca('ubicacion', 'escriba la ubicación.');
      if (!e.recarga) return marca('recarga', 'escriba la fecha de recarga.');
      if (!e.proximaRecarga) return marca('proximaRecarga', 'escriba la fecha de la próxima recarga.');
      if (e.proximaRecarga < e.recarga) return marca('proximaRecarga', 'la próxima recarga no puede ser anterior a la recarga.');
      const st = estadoEquipo(e);
      if (st.faltan) return marca('x', `faltan ${plural(st.faltan, 'condición', 'condiciones')} por calificar.`);
      if (st.malo) {
        if (!e.accion.trim()) return marca('accion', 'tiene hallazgos, escriba la acción a seguir.');
        if (!e.responsable.trim()) return marca('responsable', 'escriba el responsable de la acción.');
        if (!e.fechaInicio) return marca('fechaInicio', 'escriba la fecha de iniciación.');
        if (!e.fechaFin) return marca('fechaFin', 'escriba la fecha de terminación.');
        if (e.fechaFin < e.fechaInicio) return marca('fechaFin', 'la terminación no puede ser anterior a la iniciación.');
      }
    }
    return fechaInsp ? null : { el: $('insp-fecha'), msg: 'Indique la fecha de la inspección.' };
  }

  // ── EPP (tipo_lista 'epp'): trabajadores de la operación y una tarjeta por trabajador ─────────────
  const EPP_ESTADOS = { B: 'Bueno', R: 'Regular', M: 'Malo' };
  const EPP_USOS = { C: 'Lo usa', CD: 'Cambiar por deterioro', NP: 'No lo lleva puesto' };
  const sinTilde = (v) => String(v || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const esHallazgoEpp = (e) => e.estado === 'M' || e.uso === 'CD' || e.uso === 'NP';
  // Mismas reglas del servidor: Malo, Cambiar por deterioro y No lo lleva puesto son hallazgos
  function estadoTrabajador(t) {
    let faltan = 0;
    let malos = 0;
    t.elementos.forEach((e) => {
      if (!e.uso || (e.uso !== 'NP' && !e.estado)) faltan++;
      else if (esHallazgoEpp(e)) malos++;
    });
    return { faltan, malos, malo: malos > 0 };
  }
  function htmlBaseEpp(f) {
    return `
      <div class="insp-sec"><span>Trabajadores inspeccionados</span><span class="insp-progreso" id="insp-progreso"></span></div>
      ${f.instruccion ? `<p style="font-size:.8rem;color:var(--text-muted);margin:-2px 0 8px">${esc(f.instruccion)}</p>` : ''}
      <div id="insp-epp-picker"><div class="insp-caja">Seleccione la regional y la operación para ver sus trabajadores activos.</div></div>
      <div id="insp-trabajadores" style="margin-top:10px"></div>`;
  }
  // Trabajadores activos de la operación, con los elementos sugeridos para su cargo
  async function cargarTrabajadoresEpp(op) {
    if (!form || !op) return;
    const cont = $('insp-epp-picker');
    cont.innerHTML = '<div class="insp-caja">Cargando trabajadores…</div>';
    let lista = [];
    try { lista = (await api(`/${encodeURIComponent(form.clave)}/formulario?operacion=${encodeURIComponent(op)}`)).trabajadores || []; } catch (e) { cont.innerHTML = `<div class="insp-caja">${esc(e.message)}</div>`; return; }
    if (!form || ($('insp-operacion') && $('insp-operacion').value && $('insp-operacion').value !== op)) return;
    form.eppLista = lista;
    // Al cambiar de operación se quitan los trabajadores de la anterior
    if (!form.editId) {
      const ids = new Set(lista.map((t) => t.identificacion));
      form.trabajadores = form.trabajadores.filter((t) => ids.has(t.identificacion));
      pintarTrabajadores();
    }
    const cargos = [...new Map(lista.filter((t) => t.cargo).map((t) => [sinTilde(t.cargo), t.cargo])).entries()].sort((a, b) => a[1].localeCompare(b[1], 'es'));
    cont.innerHTML = lista.length ? `
      <div class="insp-epp-filtros">
        <input type="search" class="form-control" id="insp-epp-buscar" placeholder="Buscar trabajador por nombre o cédula" oninput="inspSst.eppFiltrar()">
        <select class="form-control" id="insp-epp-cargo" onchange="inspSst.eppFiltrar()" aria-label="Cargo"><option value="">Todos los cargos</option>${cargos.map(([k, n]) => `<option value="${esc(k)}">${esc(n)}</option>`).join('')}</select>
      </div>
      <label class="insp-epp-todos"><input type="checkbox" id="insp-epp-todos" onchange="inspSst.eppTodos(this.checked)"> Seleccionar todos los que se ven</label>
      <div class="insp-epp-lista" id="insp-epp-lista">${lista.map((t, i) => `
        <label class="insp-epp-op" data-s="${esc(sinTilde(`${t.identificacion} ${t.nombre}`))}" data-c="${esc(sinTilde(t.cargo))}">
          <input type="checkbox" id="insp-epp-chk-${i}" ${form.trabajadores.some((x) => x.identificacion === t.identificacion) ? 'checked' : ''} onchange="inspSst.eppMarcar(${i}, this.checked)">
          <span>${esc(t.nombre)}<small>C.C. ${esc(t.identificacion)} · ${esc(t.cargo || 'Sin cargo')}</small></span>
        </label>`).join('')}</div>
      <div class="insp-epp-cuenta" id="insp-epp-cuenta"></div>` : '<div class="insp-caja">La operación no tiene trabajadores activos.</div>';
    contarEpp();
  }
  function contarEpp() {
    (form.eppLista || []).forEach((t, idx) => {
      const chk = $(`insp-epp-chk-${idx}`);
      if (chk) chk.checked = form.trabajadores.some((x) => x.identificacion === t.identificacion);
    });
    const c = $('insp-epp-cuenta');
    if (c) c.textContent = `Trabajadores agregados: ${form.trabajadores.length}`;
    actualizarProgreso();
  }
  function htmlTrabajador(t, i) {
    const f = estados[form.clave].formato;
    const st = estadoTrabajador(t);
    const usados = new Set(t.elementos.map((e) => e.orden));
    const item = (o) => f.items.find((it) => Number(it.orden) === Number(o)) || { texto: `Elemento ${o}`, grupo: '' };
    const partes = [];
    f.items.forEach((it) => { if (!usados.has(Number(it.orden)) && !partes.includes(it.grupo || '')) partes.push(it.grupo || ''); });
    const seg = (mapa, valor, fn) => `<div class="insp-res">${Object.entries(mapa).map(([k, txt]) => {
      const cls = valor === k ? (k === 'B' || k === 'C' ? 'on-C' : k === 'R' ? 'on-R' : 'on-NC') : '';
      return `<button type="button" class="${cls}" onclick="${fn}('${k}')">${txt}</button>`;
    }).join('')}</div>`;
    const completo = t.elementos.length && !st.faltan;
    return `<div class="insp-eq ${completo ? (st.malo ? 'malo' : 'bueno') : ''}" id="insp-tr-${i}">
      <div class="insp-eq-hd"><b>${i + 1}. ${esc(t.nombre)}<small style="display:block;font-weight:500;font-size:.78rem;color:var(--text-muted)">C.C. ${esc(t.identificacion)} · ${esc(t.cargo || 'Sin cargo')}</small></b>
        ${t.elementos.length ? `<button type="button" class="insp-todo-c" onclick="inspSst.eppTodoBien(${i})" title="Marca Bueno y Lo usa en los elementos de este trabajador que aún no están calificados">✓ Todo bien</button>` : ''}
        ${t.elementos.length && (form.eppLista || []).length > 1 ? `<button type="button" class="insp-epp-copiar-btn" onclick="inspSst.eppCopiarAbrir(${i})" title="Pasa estos mismos elementos, con su estado y uso, a otros trabajadores">⧉ Copiar a otros trabajadores</button>` : ''}
        <button type="button" class="insp-eq-quitar" onclick="inspSst.eppQuitar(${i})" aria-label="Quitar a ${esc(t.nombre)}" title="Quitar este trabajador">✕</button></div>
      ${form.copiando === i ? htmlCopiarEpp(t, i) : ''}
      ${t.sugeridoDe ? `<div class="insp-epp-nota">Elementos de la última inspección del cargo ${esc(t.sugeridoDe)}. Quite o agregue los que cambiaron.</div>` : ''}
      ${t.elementos.length ? '' : '<div class="insp-caja">Agregue los elementos de protección que le aplican a este trabajador.</div>'}
      ${t.elementos.map((e) => {
        const it = item(e.orden);
        const h = esHallazgoEpp(e);
        const pideObs = e.estado === 'M' || e.uso === 'CD';
        return `<div class="insp-epp-el">
          <div class="insp-epp-el-hd"><span>${esc(it.texto)}<small>${esc(it.grupo || '')}</small></span>
            <button type="button" onclick="inspSst.eppQuitarElemento(${i}, ${e.orden})" aria-label="Quitar ${esc(it.texto)}" title="No le aplica: quitar">✕</button></div>
          <div class="insp-epp-cal">
            <div><label>Estado del elemento</label>${seg(EPP_ESTADOS, e.estado, `inspSst.eppEstado.bind(null, ${i}, ${e.orden})`)}</div>
            <div><label>Uso por parte del trabajador</label>${seg(EPP_USOS, e.uso, `inspSst.eppUso.bind(null, ${i}, ${e.orden})`)}</div>
          </div>
          ${h ? `<input type="text" class="form-control insp-campo" style="margin-top:6px;font-size:16px;min-height:44px" id="insp-tr-${i}-obs-${e.orden}" maxlength="300" value="${esc(e.observacion)}" placeholder="${pideObs ? 'Describa el hallazgo (obligatorio)' : 'Observación (opcional)'}" oninput="inspSst.eppObs(${i}, ${e.orden}, this.value)">` : ''}
        </div>`;
      }).join('')}
      ${partes.length ? `<select class="form-control insp-epp-agregar" onchange="inspSst.eppAgregarElemento(${i}, this.value)" aria-label="Agregar elemento de protección">
        <option value="">＋ Agregar elemento de protección…</option>
        <option value="__todos">＋ Agregar todos los elementos (${f.items.length - usados.size})</option>
        ${partes.map((p) => `<optgroup label="${esc(p || 'Elementos')}">${f.items.filter((it) => (it.grupo || '') === p && !usados.has(Number(it.orden))).map((it) => `<option value="${it.orden}">${esc(it.texto)}</option>`).join('')}</optgroup>`).join('')}
      </select>` : ''}
    </div>`;
  }
  // Copiar los elementos de un trabajador (con su estado, uso y observación) a otros de la operación
  function htmlCopiarEpp(t, i) {
    const otros = (form.eppLista || []).filter((x) => x.identificacion !== t.identificacion);
    const cargos = [...new Map(otros.filter((x) => x.cargo).map((x) => [sinTilde(x.cargo), x.cargo])).entries()].sort((a, b) => a[1].localeCompare(b[1], 'es'));
    const yaEstan = new Set(form.trabajadores.map((x) => x.identificacion));
    // Empieza filtrado por el mismo cargo, si hay otros con ese cargo
    const mismo = cargos.some(([k]) => k === sinTilde(t.cargo)) ? sinTilde(t.cargo) : '';
    return `<div class="insp-epp-copiar" id="insp-cp-${i}">
      <div class="insp-epp-copiar-tit">Copiar los ${plural(t.elementos.length, 'elemento', 'elementos')} de ${esc(t.nombre)} a:</div>
      <div class="insp-epp-nota" style="margin:0 0 8px">Quedan con el mismo estado, uso y observación; después puede cambiar lo que sea distinto. A los que ya están en la inspección se les reemplazan sus elementos.</div>
      <div class="insp-epp-filtros">
        <input type="search" class="form-control" id="insp-cp-buscar-${i}" placeholder="Buscar por nombre o cédula" oninput="inspSst.eppCopiarFiltrar(${i})">
        <select class="form-control" id="insp-cp-cargo-${i}" onchange="inspSst.eppCopiarFiltrar(${i})" aria-label="Cargo"><option value="">Todos los cargos</option>${cargos.map(([k, n]) => `<option value="${esc(k)}" ${k === mismo ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
      </div>
      <label class="insp-epp-todos"><input type="checkbox" id="insp-cp-todos-${i}" onchange="inspSst.eppCopiarTodos(${i}, this.checked)"> Seleccionar todos los que se ven</label>
      <div class="insp-epp-lista" id="insp-cp-lista-${i}">${otros.map((x) => `
        <label class="insp-epp-op" data-s="${esc(sinTilde(`${x.identificacion} ${x.nombre}`))}" data-c="${esc(sinTilde(x.cargo))}" ${mismo && sinTilde(x.cargo) !== mismo ? 'style="display:none"' : ''}>
          <input type="checkbox" value="${esc(x.identificacion)}" onchange="inspSst.eppCopiarContar(${i})">
          <span>${esc(x.nombre)}${yaEstan.has(x.identificacion) ? '<span class="insp-epp-ya">Ya agregado</span>' : ''}<small>C.C. ${esc(x.identificacion)} · ${esc(x.cargo || 'Sin cargo')}</small></span>
        </label>`).join('') || '<div style="padding:12px;color:var(--text-muted)">No hay más trabajadores en la operación.</div>'}</div>
      <div class="insp-epp-copiar-acc">
        <button type="button" class="btn btn-secondary" onclick="inspSst.eppCopiarCerrar()">Cancelar</button>
        <button type="button" class="btn btn-accent" id="insp-cp-aplicar-${i}" onclick="inspSst.eppCopiarAplicar(${i})" disabled>Copiar</button>
      </div>
    </div>`;
  }
  function copiarEpp(i, ids) {
    const origen = form.trabajadores[i];
    const copia = () => origen.elementos.map((e) => ({ ...e }));
    let nuevos = 0;
    let reemplazados = 0;
    ids.forEach((id) => {
      const existente = form.trabajadores.find((x) => x.identificacion === id);
      if (existente) { existente.elementos = copia(); existente.sugeridoDe = ''; reemplazados++; return; }
      const x = (form.eppLista || []).find((y) => y.identificacion === id);
      if (!x) return;
      form.trabajadores.push({ identificacion: x.identificacion, nombre: x.nombre, cargo: x.cargo, idVinculacion: x.idVinculacion, sugeridoDe: '', elementos: copia() });
      nuevos++;
    });
    return { nuevos, reemplazados };
  }

  function pintarTrabajadores() {
    const cont = $('insp-trabajadores');
    if (!cont) return;
    cont.innerHTML = form.trabajadores.map(htmlTrabajador).join('');
    contarEpp();
  }
  function repintarTrabajador(i) {
    const el = $(`insp-tr-${i}`);
    if (el) el.outerHTML = htmlTrabajador(form.trabajadores[i], i);
    actualizarProgreso();
  }
  function marcarTrabajadorEpp(idx, marcar) {
    const t = form.eppLista[idx];
    if (!t) return;
    const pos = form.trabajadores.findIndex((x) => x.identificacion === t.identificacion);
    if (marcar && pos < 0) {
      const sugeridos = (t.sugeridos || []).filter((o) => estados[form.clave].formato.items.some((it) => Number(it.orden) === Number(o)));
      form.trabajadores.push({
        identificacion: t.identificacion, nombre: t.nombre, cargo: t.cargo, idVinculacion: t.idVinculacion,
        sugeridoDe: sugeridos.length ? t.cargo : '',
        elementos: sugeridos.map((o) => ({ orden: Number(o), estado: '', uso: '', observacion: '' })),
      });
    } else if (!marcar && pos >= 0) {
      form.trabajadores.splice(pos, 1);
    }
  }
  function validarTrabajadores() {
    const f = estados[form.clave].formato;
    if (!form.trabajadores.length) return { el: $('insp-epp-picker'), msg: 'Agregue al menos un trabajador.' };
    for (let i = 0; i < form.trabajadores.length; i++) {
      const t = form.trabajadores[i];
      const marca = (el, msg) => { $(`insp-tr-${i}`).classList.add('falta'); return { el: el || $(`insp-tr-${i}`), msg: `${t.nombre}: ${msg}` }; };
      if (!t.elementos.length) return marca(null, 'agregue los elementos de protección que le aplican.');
      for (const e of t.elementos) {
        const it = f.items.find((x) => Number(x.orden) === e.orden) || { texto: '' };
        if (!e.uso) return marca(null, `indique el uso de «${it.texto}».`);
        if (e.uso !== 'NP' && !e.estado) return marca(null, `indique el estado de «${it.texto}».`);
        if ((e.estado === 'M' || e.uso === 'CD') && !e.observacion.trim()) return marca($(`insp-tr-${i}-obs-${e.orden}`), `describa el hallazgo de «${it.texto}».`);
      }
    }
    return null;
  }

  function imgFirma(url) {
    return url ? `<img src="${esc(url)}" alt="Firma">` : '<div style="color:var(--text-muted);padding:20px 0">Sin firma</div>';
  }

  // ── Enlace para que el coordinador firme desde su celular (como ATS) ──────
  function urlEnlaceFirma(token) {
    return `${location.origin}/inspeccionessst/firmar?token=${encodeURIComponent(token)}`;
  }

  function htmlEnlaceFirma(f, r) {
    const url = urlEnlaceFirma(r.tokenFirma);
    const msg = encodeURIComponent(`Hola ${r.coordinador}, se requiere su firma en la ${f.nombre} de ${r.operacion} del ${fechaCorta(r.fecha)}. Ingrese a este enlace para revisarla y firmarla: ${url}`);
    let cel = String(r.celularCoordinador || '').replace(/\D/g, '');
    if (cel.length === 10 && cel.startsWith('3')) cel = '57' + cel;
    const wa = cel ? `https://api.whatsapp.com/send?phone=${cel}&text=${msg}` : `https://wa.me/?text=${msg}`;
    return `
      <div class="insp-sec" style="margin-top:16px">Enviar enlace de firma al ${esc((f.firma1 || 'coordinador').toLowerCase())}</div>
      <p style="font-size:.82rem;color:var(--text-muted);margin:0 0 8px">${cel ? '' : 'No se encontró el celular del coordinador: WhatsApp le pedirá escoger el contacto. '}El enlace deja de servir cuando firme.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <a class="btn btn-sm" href="${esc(wa)}" target="_blank" rel="noopener" style="min-height:44px;display:inline-flex;align-items:center;gap:6px;background:#25d366;border-color:#25d366;color:var(--text-inverse, #fff);font-weight:700;text-decoration:none">📲 Enviar por WhatsApp</a>
        <button type="button" class="btn btn-secondary btn-sm" style="min-height:44px" onclick="inspSst.copiarEnlace('${esc(r.tokenFirma)}')">📋 Copiar enlace</button>
      </div>`;
  }

  async function copiarEnlace(token) {
    const url = urlEnlaceFirma(token);
    try {
      await navigator.clipboard.writeText(url);
      aviso('Enlace copiado. Péguelo en el chat del coordinador.', 'success');
    } catch (_) {
      window.prompt('Copie el enlace:', url); // sin permiso de portapapeles (p. ej. http)
    }
  }

  // ── Firma del coordinador después de guardar ──────────────────────────────
  // El coordinador escogido (con su sesión) usa su firma registrada o dibuja una; SST la toma en su equipo.
  let firmaDet = null;
  let detalleAbierto = null; // inspección abierta en el detalle (para editarla)

  function htmlFirmarCoordinador(f, r) {
    const quien = esc(f.firma1 || 'coordinador').toLowerCase();
    const reg = r.firmaRegistrada;
    return `
      <div class="insp-sec" style="margin-top:16px">Firmar como ${quien}</div>
      <p style="font-size:.82rem;color:var(--text-muted);margin:0 0 8px">${r.esElCoordinador
        ? 'Usted es el coordinador de esta inspección. Al firmar, el PDF se actualiza con su firma.'
        : `Pídale a ${esc(r.coordinador)} que firme aquí. Al guardar, el PDF se actualiza con su firma.`}</p>
      ${reg ? `
        <div class="insp-seg" style="margin-bottom:8px"><button type="button" class="on" id="insp-det-reg" onclick="inspSst.modoFirmaDet(true)">Usar mi firma registrada</button><button type="button" id="insp-det-nueva" onclick="inspSst.modoFirmaDet(false)">Dibujar una nueva</button></div>
        <div id="insp-det-prev"><img class="insp-firma-reg" src="${esc(reg)}" alt="Firma registrada"></div>` : ''}
      <div id="insp-det-dibujo" style="${reg ? 'display:none' : ''}">
        <div class="insp-pad-wrap"><canvas class="insp-pad" id="insp-pad-det"></canvas></div>
        <div class="insp-pad-acc"><span>${r.esElCoordinador ? 'La firma que dibuje queda como su firma registrada' : 'Firme con el dedo o el mouse'}</span><button type="button" class="btn btn-secondary btn-sm" onclick="inspSst.limpiarPad('det')">Limpiar</button></div>
      </div>
      <div style="text-align:right;margin-top:10px"><button type="button" class="btn btn-accent" id="insp-btn-firmar" onclick="inspSst.firmarCoordinador()">Guardar firma y actualizar PDF</button></div>`;
  }

  async function firmarCoordinador() {
    if (!firmaDet) return;
    const { clave, id } = firmaDet;
    const firmaBase64 = firmaDet.usarRegistrada ? null : firmaDet.pad.dataUrl();
    if (!firmaDet.usarRegistrada && !firmaBase64) {
      aviso('Falta la firma.', 'warning');
      $('insp-pad-det').scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const btn = $('insp-btn-firmar');
    btn.disabled = true;
    btn.textContent = 'Guardando y actualizando PDF…';
    try {
      const d = await api(`/${encodeURIComponent(clave)}/registros/${encodeURIComponent(id)}/firma-coordinador`, {
        method: 'POST', body: JSON.stringify({ usarFirmaRegistrada: firmaDet.usarRegistrada, firmaBase64 }),
      });
      aviso(d.pdfOk ? 'Firma guardada y PDF actualizado.' : 'Firma guardada. El PDF no se pudo actualizar: use «Regenerar PDF».', d.pdfOk ? 'success' : 'warning');
      await cargar(clave);
      detalle(clave, id);
    } catch (e) {
      aviso(e.message, 'error');
      btn.disabled = false;
      btn.textContent = 'Guardar firma y actualizar PDF';
    }
  }

  async function regenerar(clave, id, btn) {
    btn.disabled = true;
    try {
      const d = await api(`/${encodeURIComponent(clave)}/registros/${encodeURIComponent(id)}/pdf`, { method: 'POST', body: '{}' });
      aviso('PDF generado.', 'success');
      window.open(d.pdfUrl, '_blank', 'noopener');
      await cargar(clave);
      detalle(clave, id);
    } catch (e) {
      aviso(e.message, 'error');
      btn.disabled = false;
    }
  }

  async function eliminar(clave, id) {
    if (!confirm('¿Eliminar esta inspección? Esta acción no se puede deshacer.')) return;
    try {
      await api(`/${encodeURIComponent(clave)}/registros/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const ov = $('insp-modal');
      if (ov && ov.style.display === 'flex') cerrarModal();
      aviso('Inspección eliminada.', 'success');
      cargar(clave);
    } catch (e) {
      aviso(e.message, 'error');
    }
  }

  // ── API para el hub ───────────────────────────────────────────────────────
  window.inspSst = {
    // Lo llama el hub al abrir la subpestaña del formato
    inicializar(clave, titulo) {
      if (!estados[clave]) {
        estados[clave] = { registros: [], formato: null, permisos: {}, opsPorRegional: {}, maxFotos: 0, q: '', timer: null, filtros: { regional: '', operacion: '', tipo: '', hallazgos: '' } };
        montar(clave, titulo);
      }
      return cargar(clave);
    },
    recargar(clave) { return estados[clave] ? cargar(clave) : null; },
    nueva,
    detalle,
    eliminar,
    regenerar,
    cerrar: () => cerrarModal(false),
    toggleFiltros(clave) {
      const b = $(`insp-filtros-${clave}`);
      const abrir = b.style.display !== 'block';
      b.style.display = abrir ? 'block' : 'none';
      $(`insp-chevron-${clave}`).classList.toggle('open', abrir);
    },
    buscar(clave) {
      const s = estados[clave];
      clearTimeout(s.timer);
      s.timer = setTimeout(() => { s.q = $(`insp-buscar-${clave}`).value; pintar(clave); }, 200);
    },
    filtro(clave) {
      const s = estados[clave];
      ['regional', 'operacion', 'tipo', 'hallazgos'].forEach((k) => { s.filtros[k] = $(`insp-f-${k}-${clave}`).value; });
      pintar(clave);
    },
    limpiar(clave) {
      const s = estados[clave];
      Object.keys(s.filtros).forEach((k) => { s.filtros[k] = ''; });
      s.q = '';
      $(`insp-buscar-${clave}`).value = '';
      pintar(clave);
    },
    tipo(valor, btn) {
      form.tipo = valor;
      btn.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === btn));
    },
    regional: elegirRegional,
    operacion: elegirOperacion,
    coordinador: elegirCoordinador,
    coordFirma(ahora) {
      form.coordFirmaAhora = ahora;
      $('insp-coord-ahora').classList.toggle('on', ahora);
      $('insp-coord-despues').classList.toggle('on', !ahora);
      $('insp-coord-pad').style.display = ahora ? '' : 'none';
      $('insp-coord-nota').style.display = ahora ? 'none' : '';
      if (ahora) requestAnimationFrame(() => form.padCoord.ajustar());
    },
    firmarCoordinador,
    copiarEnlace,
    modoFirmaDet(registrada) {
      firmaDet.usarRegistrada = registrada;
      $('insp-det-reg').classList.toggle('on', registrada);
      $('insp-det-nueva').classList.toggle('on', !registrada);
      $('insp-det-prev').style.display = registrada ? '' : 'none';
      $('insp-det-dibujo').style.display = registrada ? 'none' : '';
      if (!registrada) requestAnimationFrame(() => firmaDet.pad.ajustar());
    },
    responder,
    revisarElemento,
    editar(clave) { if (detalleAbierto) nueva(clave, detalleAbierto); },
    agregarEquipo() {
      form.equipos.push(equipoVacio());
      pintarEquipos();
      const i = form.equipos.length - 1;
      $(`insp-eq-${i}`).scrollIntoView({ behavior: 'smooth', block: 'center' });
    },
    quitarEquipo(i) {
      const e = form.equipos[i];
      if ((e.tipo || e.ubicacion || Object.keys(e.condiciones).length) && !confirm(`¿Quitar el extintor ${i + 1}?`)) return;
      form.equipos.splice(i, 1);
      pintarEquipos();
    },
    eqCampo(i, k, v) { form.equipos[i][k] = v; $(`insp-eq-${i}`).classList.remove('falta'); },
    eqFecha(i, k, v) {
      const e = form.equipos[i];
      // Al cambiar la recarga se sugiere la próxima a un año (si estaba vacía o era la sugerida)
      if (k === 'recarga' && (!e.proximaRecarga || e.proximaRecarga === unAnoDespues(e.recarga))) e.proximaRecarga = unAnoDespues(v);
      e[k] = v;
      repintarEquipo(i);
    },
    responderBrm,
    valorar,
    eqCond(i, orden, v) { form.equipos[i].condiciones[orden] = v; repintarEquipo(i); },
    // EPP
    eppFiltrar() {
      const q = sinTilde($('insp-epp-buscar').value);
      const c = $('insp-epp-cargo').value;
      document.querySelectorAll('#insp-epp-lista .insp-epp-op').forEach((el) => {
        el.style.display = el.dataset.s.includes(q) && (!c || el.dataset.c === c) ? '' : 'none';
      });
      $('insp-epp-todos').checked = false;
    },
    eppTodos(marcar) {
      document.querySelectorAll('#insp-epp-lista .insp-epp-op').forEach((el, i) => {
        if (el.style.display === 'none') return;
        const chk = el.querySelector('input');
        if (chk.checked !== marcar) { chk.checked = marcar; marcarTrabajadorEpp(i, marcar); }
      });
      form.copiando = null;
      pintarTrabajadores();
    },
    eppMarcar(i, marcar) { form.copiando = null; marcarTrabajadorEpp(i, marcar); pintarTrabajadores(); },
    eppQuitar(i) {
      const t = form.trabajadores[i];
      if (t.elementos.some((e) => e.uso || e.estado) && !confirm(`¿Quitar a ${t.nombre} de la inspección?`)) return;
      form.trabajadores.splice(i, 1);
      form.copiando = null;
      const idx = (form.eppLista || []).findIndex((x) => x.identificacion === t.identificacion);
      if (idx >= 0 && $(`insp-epp-chk-${idx}`)) $(`insp-epp-chk-${idx}`).checked = false;
      pintarTrabajadores();
    },
    eppEstado(i, orden, v) { const e = form.trabajadores[i].elementos.find((x) => x.orden === orden); e.estado = v; repintarTrabajador(i); },
    eppUso(i, orden, v) { const e = form.trabajadores[i].elementos.find((x) => x.orden === orden); e.uso = v; repintarTrabajador(i); },
    eppObs(i, orden, v) { form.trabajadores[i].elementos.find((x) => x.orden === orden).observacion = v; $(`insp-tr-${i}`).classList.remove('falta'); },
    eppQuitarElemento(i, orden) {
      const t = form.trabajadores[i];
      t.elementos = t.elementos.filter((x) => x.orden !== orden);
      repintarTrabajador(i);
    },
    eppAgregarElemento(i, orden) {
      if (!orden) return;
      const t = form.trabajadores[i];
      const usados = new Set(t.elementos.map((e) => e.orden));
      const nuevos = orden === '__todos' ? estados[form.clave].formato.items.map((it) => Number(it.orden)).filter((o) => !usados.has(o)) : [Number(orden)];
      nuevos.forEach((o) => t.elementos.push({ orden: o, estado: '', uso: '', observacion: '' }));
      t.elementos.sort((a, b) => a.orden - b.orden);
      repintarTrabajador(i);
    },
    eppCopiarAbrir(i) { form.copiando = i; pintarTrabajadores(); const p = $(`insp-cp-${i}`); if (p) p.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); },
    eppCopiarCerrar() { const i = form.copiando; form.copiando = null; if (i != null) repintarTrabajador(i); },
    eppCopiarFiltrar(i) {
      const q = sinTilde($(`insp-cp-buscar-${i}`).value);
      const c = $(`insp-cp-cargo-${i}`).value;
      document.querySelectorAll(`#insp-cp-lista-${i} .insp-epp-op`).forEach((el) => { el.style.display = el.dataset.s.includes(q) && (!c || el.dataset.c === c) ? '' : 'none'; });
      $(`insp-cp-todos-${i}`).checked = false;
    },
    eppCopiarTodos(i, marcar) {
      document.querySelectorAll(`#insp-cp-lista-${i} .insp-epp-op`).forEach((el) => { if (el.style.display !== 'none') el.querySelector('input').checked = marcar; });
      inspSst.eppCopiarContar(i);
    },
    eppCopiarContar(i) {
      const n = document.querySelectorAll(`#insp-cp-lista-${i} input:checked`).length;
      const b = $(`insp-cp-aplicar-${i}`);
      b.disabled = !n;
      b.textContent = n ? `Copiar a ${plural(n, 'trabajador', 'trabajadores')}` : 'Copiar';
    },
    eppCopiarAplicar(i) {
      const ids = [...document.querySelectorAll(`#insp-cp-lista-${i} input:checked`)].map((x) => x.value);
      if (!ids.length) return;
      const conDatos = ids.filter((id) => { const x = form.trabajadores.find((y) => y.identificacion === id); return x && x.elementos.some((e) => e.uso || e.estado); });
      if (conDatos.length && !confirm(`${plural(conDatos.length, 'trabajador ya tiene', 'trabajadores ya tienen')} elementos calificados. ¿Reemplazarlos por los de ${form.trabajadores[i].nombre}?`)) return;
      const r = copiarEpp(i, ids);
      form.copiando = null;
      pintarTrabajadores();
      aviso(`Elementos copiados: ${[r.nuevos ? plural(r.nuevos, 'trabajador agregado', 'trabajadores agregados') : '', r.reemplazados ? plural(r.reemplazados, 'actualizado', 'actualizados') : ''].filter(Boolean).join(' y ')}. Revise y cambie lo que sea distinto.`, 'success');
    },
    eppTodoBien(i) {
      form.trabajadores[i].elementos.forEach((e) => { if (!e.uso && !e.estado) { e.estado = 'B'; e.uso = 'C'; } });
      repintarTrabajador(i);
    },
    eqTodoBien(i) {
      const e = form.equipos[i];
      estados[form.clave].formato.items.forEach((it) => { if (!e.condiciones[it.orden]) e.condiciones[it.orden] = (CONDICION[it.opciones] || CONDICION.BM).bueno; });
      repintarEquipo(i);
    },
    // Como en el ATS: marca Cumple las preguntas sin respuesta de una sección (gi) o de todas. No cambia las ya respondidas
    // (un No cumple marcado se respeta). En listas de elementos, revisarElemento vuelve No cumple lo vencido o sin existencias.
    todoCumple(gi) {
      const items = gi === undefined ? estados[form.clave].formato.items : ((form.grupos[gi] && form.grupos[gi].items) || []);
      const elementos = estados[form.clave].formato.tipoLista === 'elementos';
      let n = 0;
      items.forEach((it) => {
        if (form.respuestas[it.orden]) return;
        if (estados[form.clave].formato.escala === 'BRM') responderBrm(it.orden, 'B');
        else responder(it.orden, 'C');
        if (elementos) revisarElemento(it.orden);
        n++;
      });
      aviso(n ? `${plural(n, 'pregunta marcada', 'preguntas marcadas')} como ${estados[form.clave].formato.escala === 'BRM' ? 'Bueno' : 'Cumple'}.` : 'Esta sección ya estaba respondida.', n ? 'success' : 'info');
    },
    fotos: agregarFotos,
    quitarFoto(i) { form.fotos.splice(i, 1); pintarFotos(); },
    limpiarPad(cual) {
      const pad = cual === 'det' ? firmaDet && firmaDet.pad : (form && (cual === 'coord' ? form.padCoord : form.padSst));
      if (pad) pad.limpiar();
    },
    modoFirma(registrada) {
      form.usarRegistrada = registrada;
      $('insp-sst-reg').classList.toggle('on', registrada);
      $('insp-sst-nueva').classList.toggle('on', !registrada);
      $('insp-sst-prev').style.display = registrada ? '' : 'none';
      $('insp-sst-dibujo').style.display = registrada ? 'none' : '';
      if (!registrada) requestAnimationFrame(() => form.padSst.ajustar());
    },
    guardar,
  };
})();
