/* Facturación › Tarifas
 * Administra Maestro_Tarifas: el Valor Unitario que se propone al registrar un servicio.
 * Cómo se aplica una tarifa (services/tarifasServicio.js): por Actividad (que ya es de una operación) y
 * Unidad, o por Vehículo si la Unidad es CUPO; primero la del Proveedor, luego la de la Transportadora y
 * por último la general. valor_nomina lo administra Nómina (Producción · Valor fijo Nómina).
 * Ver la pestaña: Maestro_Menu facturacion / Tarifas. Agregar, editar y eliminar: Config_Parametros
 * facturacion / Tarifas. API: /facturacion/api/tarifas. Usa del index de Facturación: CONFIG, esc().
 */
(function () {
  'use strict';

  const API = '/facturacion/api/tarifas';
  const TIPOS = [
    { k: 'GENERAL', l: 'General', ayuda: 'Para cualquier servicio de la actividad.' },
    { k: 'TRANSPORTADORA', l: 'Transportadora', ayuda: 'Solo para los servicios de esa transportadora (gana sobre la general).' },
    { k: 'PROVEEDOR', l: 'Proveedor', ayuda: 'Solo para los servicios de ese proveedor (gana sobre la de transportadora y la general).' },
  ];

  const st = {
    iniciado: false, tarifas: [], permisos: { editar: false, eliminar: false }, opciones: null,
    orden: { col: 'operacion', dir: 'asc' }, seleccion: new Set(), editando: null, tipo: 'GENERAL', tercero: { id: '', texto: '' }, timerBuscar: null,
  };

  const $ = (id) => document.getElementById(id);
  const e = (v) => (typeof esc === 'function' ? esc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const norm = (v) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
  const pesos = (n) => (n == null ? '—' : '$ ' + Number(n).toLocaleString('es-CO', { maximumFractionDigits: 3 }));
  const usuario = () => encodeURIComponent(CONFIG.usuario);

  async function api(ruta, opciones = {}) {
    const sep = ruta.includes('?') ? '&' : '?';
    const res = await fetch(`${API}${ruta}${sep}usuario=${usuario()}`, {
      ...opciones, headers: { 'Content-Type': 'application/json', ...(opciones.headers || {}) },
    });
    let datos = {};
    try { datos = await res.json(); } catch (_) { /* sin cuerpo */ }
    if (!res.ok || datos.ok === false) throw new Error(datos.error || 'No se pudo completar la solicitud.');
    return datos;
  }

  // ── Estructura ───────────────────────────────────────────────────────────
  function montar() {
    $('tab-content-tarifas').innerHTML = `
      <style>
        .tar-alerta { display:inline-flex; align-items:center; justify-content:center; width:22px; height:22px; border-radius:50%; background:var(--warning-soft); color:var(--warning-dark); font-size:0.78rem; font-weight:800; cursor:help; }
        .tar-chip { display:inline-block; padding:2px 8px; border-radius:10px; font-size:0.7rem; font-weight:800; letter-spacing:0.3px; border:1px solid var(--border); background:var(--bg-elevated); color:var(--text); white-space:nowrap; }
        .tar-chip.TRANSPORTADORA { background:var(--info-soft); color:var(--info-dark); border-color:var(--info); }
        .tar-chip.PROVEEDOR { background:var(--accent-soft); color:var(--accent-dark); border-color:var(--accent); }
        #tabla-tarifas tbody tr { cursor:pointer; }
        .tar-sub { font-size:0.72rem; color:var(--text-muted); }
        .tar-resultados { position:absolute; left:0; right:0; top:100%; z-index:5; background:var(--card-bg); border:1px solid var(--border); border-radius:8px; box-shadow:var(--shadow-md); max-height:220px; overflow:auto; }
        .tar-resultados div { padding:8px 12px; cursor:pointer; font-size:0.86rem; }
        .tar-resultados div:hover { background:var(--bg-elevated); }
        .tar-aviso { background:var(--warning-soft); color:var(--warning-dark); border:1px solid var(--warning); border-radius:8px; padding:8px 12px; font-size:0.8rem; margin-bottom:12px; }
        .tar-aviso ul { margin:4px 0 0 18px; padding:0; }
      </style>

      <div class="page-hd">
        <div>
          <div class="page-title">Facturación · Tarifas</div>
          <div class="page-sub">Valor Unitario que se propone al registrar un servicio, por actividad y unidad (o vehículo si la unidad es CUPO)</div>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" class="btn-primary" id="tar-btn-nueva" onclick="tarAbrir()" style="display:none;">➕ Nueva Tarifa</button>
        </div>
      </div>

      <div class="card" style="padding: 12px 14px; font-size: 0.82rem; color: var(--text-muted); line-height: 1.5;">
        Al registrar un servicio se busca la tarifa de su <strong>Actividad</strong> y <strong>Unidad</strong> (con la unidad CUPO, la del <strong>Vehículo</strong>):
        primero la del <strong>Proveedor</strong> del servicio, luego la de la <strong>Transportadora</strong> y por último la <strong>General</strong>.
        Cambiar o eliminar una tarifa no modifica los servicios ya registrados.
      </div>

      <!-- Filtros plegables; la búsqueda queda siempre a la vista (igual que Clientes) -->
      <div class="card" style="margin-bottom: 16px;">
        <div class="filtros-toggle" id="tarFiltrosToggle" onclick="toggleFiltrosCat('tar')">
          <span class="filtros-toggle-left">Filtros <span class="filtros-badge" id="tarFiltrosBadge">0</span></span>
          <input type="search" class="filtros-busqueda" id="tar-f-q" placeholder="&#128269; Buscar: Cedi Funza, CARGUE, TONELADA, EL RECREO..."
            title="Buscar por Operación, Regional, Actividad (nombre o ID), Unidad, Vehículo, Transportadora, Proveedor, Observaciones o Usuario"
            aria-label="Buscar tarifas" oninput="tarPintar()" onclick="event.stopPropagation()" onkeydown="event.stopPropagation()">
          <span class="filtros-chevron" id="tarFiltrosChevron">▸</span>
        </div>
        <div class="filtros-body" id="tarFiltrosBody" style="display: none;">
          <div class="filtros-grid" style="grid-template-columns: repeat(auto-fit, minmax(185px, 1fr));">
            <div class="filtro-field"><label>Regional</label><select id="tar-f-regional" onchange="tarPintar()"></select></div>
            <div class="filtro-field"><label>Operación</label><select id="tar-f-operacion" onchange="tarPintar()"></select></div>
            <div class="filtro-field"><label>Unidad</label><select id="tar-f-unidad" onchange="tarPintar()"></select></div>
            <div class="filtro-field"><label>Tipo de cobro</label><select id="tar-f-tipo" onchange="tarPintar()"></select></div>
            <div class="filtro-field"><label>Alertas</label><select id="tar-f-alertas" onchange="tarPintar()"><option value="">Todas</option><option value="con">Solo con alertas</option><option value="sin">Sin alertas</option></select></div>
          </div>
          <div style="display:flex; justify-content:flex-end; margin-top:14px; gap:8px;">
            <button type="button" class="btn-reset" onclick="tarLimpiar()">↺ Limpiar filtros</button>
          </div>
        </div>
      </div>

      <div style="font-size:0.8rem; color:var(--text-muted); margin: -6px 0 10px;" id="tar-total"></div>

      <!-- Barra de selección: eliminar de forma masiva las tarifas marcadas -->
      <div id="tar-barra-seleccion" class="serv-barra-seleccion" style="display: none;">
        <span id="tar-sel-conteo"></span>
        <div style="display: flex; gap: 8px; flex-wrap: wrap;">
          <button type="button" class="btn-reset" style="margin-top: 0;" onclick="tarLimpiarSeleccion()">Quitar selección</button>
          <button type="button" class="btn-primary" id="tar-btn-eliminar-masivo" onclick="tarEliminarSeleccionadas()" style="background: var(--danger); border-color: var(--danger);">🗑️ Eliminar seleccionadas</button>
        </div>
      </div>

      <div class="table-container">
        <table class="data-table" id="tabla-tarifas">
          <thead><tr></tr></thead>
          <tbody id="tabla-tarifas-body"><tr><td colspan="13" style="text-align:center; color:var(--text-muted); padding:24px;">Cargando tarifas...</td></tr></tbody>
        </table>
      </div>

      <div class="modal-overlay" id="modal-tarifa-overlay">
        <div class="modal-card" style="max-width: 600px;">
          <div class="modal-header">
            <span id="tar-titulo">➕ Nueva Tarifa</span>
            <button type="button" class="modal-close-btn" onclick="tarCerrar()">&times;</button>
          </div>
          <div class="modal-body">
            <div id="tar-alertas-form"></div>
            <div style="display:grid; grid-template-columns: 1fr 1fr; gap:12px;">
              <div class="form-group"><label>Operación *</label><select id="tar-operacion" onchange="tarCambioOperacion()"></select></div>
              <div class="form-group"><label>Actividad *</label><select id="tar-actividad"></select></div>
            </div>
            <div style="display:grid; grid-template-columns: 1fr 1fr; gap:12px;">
              <div class="form-group"><label>Unidad *</label><select id="tar-unidad" onchange="tarCambioUnidad()"></select></div>
              <div class="form-group" id="tar-vehiculo-wrap" style="display:none;"><label>Vehículo *</label><select id="tar-vehiculo"></select></div>
            </div>
            <div class="form-group">
              <label>Tipo de cobro *</label>
              <div class="btn-grupo">${TIPOS.map(t => `<button type="button" class="btn-grupo-opt" id="tar-tipo-${t.k}" onclick="tarTipo('${t.k}')">${t.l}</button>`).join('')}</div>
              <small id="tar-tipo-ayuda" style="color:var(--text-muted); font-size:0.76rem;"></small>
            </div>
            <div class="form-group" id="tar-tercero-wrap" style="display:none; position:relative;">
              <label id="tar-tercero-label">Transportadora *</label>
              <input type="text" id="tar-tercero" autocomplete="off" placeholder="Escriba para buscar..." oninput="tarBuscarTercero()" onfocus="tarBuscarTercero()">
              <div class="tar-resultados" id="tar-tercero-resultados" style="display:none;"></div>
            </div>
            <div style="display:grid; grid-template-columns: 1fr 1fr; gap:12px;">
              <div class="form-group"><label>Valor ($) *</label><input type="number" id="tar-valor" min="0" step="any" placeholder="Ej: 1568"></div>
              <div class="form-group"><label>Valor nómina</label><input type="text" id="tar-valor-nomina" disabled title="Lo administra Nómina en Producción · Valor fijo Nómina"><small style="color:var(--text-muted); font-size:0.72rem;">Lo administra Nómina (Producción · Valor fijo Nómina).</small></div>
            </div>
            <div class="form-group"><label>Observaciones</label><input type="text" id="tar-observaciones" maxlength="50" placeholder="Opcional (máx. 50 caracteres)"></div>
            <small id="tar-info" style="color:var(--text-muted); font-size:0.76rem; display:block;"></small>
          </div>
          <div class="modal-footer" style="justify-content:space-between;">
            <button type="button" class="btn-reset" id="tar-btn-eliminar" style="margin-top:0; color:var(--danger-dark); border-color:var(--danger); display:none;" onclick="tarEliminar()">🗑️ Eliminar</button>
            <div style="display:flex; gap:8px; margin-left:auto;">
              <button type="button" class="btn-reset" style="margin-top:0" onclick="tarCerrar()">Cancelar</button>
              <button type="button" class="btn-primary" id="tar-btn-guardar" onclick="tarGuardar()">Guardar</button>
            </div>
          </div>
        </div>
      </div>`;
    document.addEventListener('click', (ev) => {
      const wrap = $('tar-tercero-wrap');
      if (wrap && !wrap.contains(ev.target)) $('tar-tercero-resultados').style.display = 'none';
    });
  }

  // ── Datos ────────────────────────────────────────────────────────────────
  async function cargar() {
    try {
      const d = await api('');
      st.tarifas = d.tarifas || [];
      st.permisos = d.permisos || st.permisos;
    } catch (err) {
      $('tabla-tarifas-body').innerHTML = `<tr><td colspan="13" style="text-align:center; color:var(--danger-dark); padding:24px;">${e(err.message)}</td></tr>`;
      return;
    }
    $('tar-btn-nueva').style.display = st.permisos.editar ? '' : 'none';
    // Las tarifas que ya no existen salen de la selección
    const ids = new Set(st.tarifas.map(t => t.id));
    [...st.seleccion].forEach(id => { if (!ids.has(id)) st.seleccion.delete(id); });
    pintarEncabezado();
    pintar();
  }

  async function opciones() {
    if (!st.opciones) st.opciones = await api('/opciones');
    return st.opciones;
  }

  const FILTROS = [
    ['tar-f-regional', 'regional', 'Todas las regionales'],
    ['tar-f-operacion', 'operacion', 'Todas las operaciones'],
    ['tar-f-unidad', 'unidad', 'Todas las unidades'],
    ['tar-f-tipo', 'tipoAplicado', 'Todos los tipos'],
  ];
  const COLUMNAS = [
    ['alertas', '⚠', 64], ['operacion', 'Operación', 170], ['actividad', 'Actividad', 190], ['unidad', 'Unidad', 110],
    ['vehiculo', 'Vehículo', 120], ['tipoAplicado', 'Tipo de cobro', 140], ['tercero', 'Transportadora / Proveedor', 220],
    ['valor', 'Valor', 120], ['valorNomina', 'Valor nómina', 120], ['observaciones', 'Observaciones', 170],
    ['usuario', 'Usuario', 150], ['fechaRegistro', 'Fecha', 140],
  ];
  const NUMERICAS = ['valor', 'valorNomina', 'alertas'];
  const tercero = (t) => t.proveedor || t.proveedorId || t.transportadora || t.transportadoraId || '';

  // Encabezado: casilla (si puede eliminar) + columnas ordenables y con ancho ajustable
  function pintarEncabezado() {
    const tabla = $('tabla-tarifas');
    const fila = tabla.querySelector('thead tr');
    fila.innerHTML = (st.permisos.eliminar
      ? '<th class="col-sel"><input type="checkbox" id="tar-sel-todas" onclick="event.stopPropagation()" onchange="tarSeleccionarTodas(this.checked)" title="Seleccionar todas las que se ven" aria-label="Seleccionar todas"></th>'
      : '')
      + COLUMNAS.map(([k, l, w]) => `<th style="width:${w}px;${NUMERICAS.includes(k) ? ' text-align:right;' : ''}" data-sort="${k}" ${k === 'alertas' ? 'title="Alertas"' : ''}>${l}<span class="sort-indicator" data-tar-col="${k}"></span></th>`).join('');
    fila.querySelectorAll('th[data-sort]').forEach(th => th.addEventListener('click', () => ordenar(th.dataset.sort)));
    if (typeof makeTableResizable === 'function') makeTableResizable(tabla);
  }

  function filtrar(excepto) {
    const q = norm($('tar-f-q').value);
    const alertas = $('tar-f-alertas').value;
    return st.tarifas.filter(t => {
      for (const [id, k] of FILTROS) {
        if (id === excepto) continue;
        const v = $(id).value;
        if (v && (t[k] || '(Vacío)') !== v) return false;
      }
      if (alertas === 'con' && !t.alertas.length) return false;
      if (alertas === 'sin' && t.alertas.length) return false;
      if (q && !norm([t.operacion, t.regional, t.actividad, t.actividadId, t.unidad, t.vehiculo, tercero(t), t.observaciones, t.usuario].join(' ')).includes(q)) return false;
      return true;
    });
  }

  function pintarOpciones() {
    FILTROS.forEach(([id, k, todos]) => {
      const sel = $(id);
      const actual = sel.value;
      const conteo = {};
      filtrar(id).forEach(t => { const v = t[k] || '(Vacío)'; conteo[v] = (conteo[v] || 0) + 1; });
      const claves = Object.keys(conteo).sort((a, b) => a.localeCompare(b, 'es'));
      if (actual && !claves.includes(actual)) claves.push(actual);
      sel.innerHTML = `<option value="">${todos}</option>` + claves.map(c => `<option value="${e(c)}" ${c === actual ? 'selected' : ''}>${e(c)} (${conteo[c] || 0})</option>`).join('');
    });
    const activos = [...FILTROS.map(([id]) => id), 'tar-f-alertas'].filter(id => $(id).value).length;
    const badge = $('tarFiltrosBadge');
    badge.textContent = activos;
    badge.style.display = activos ? 'inline-flex' : 'none';
  }

  function pintar() {
    pintarOpciones();
    const filas = filtrar();
    const { col, dir } = st.orden;
    const signo = dir === 'asc' ? 1 : -1;
    const valor = (t) => (col === 'tercero' ? tercero(t) : col === 'alertas' ? t.alertas.length : t[col]);
    filas.sort((a, b) => {
      const x = valor(a), y = valor(b);
      if (typeof x === 'number' || typeof y === 'number') return ((x ?? -Infinity) - (y ?? -Infinity)) * signo;
      return String(x || '').localeCompare(String(y || ''), 'es') * signo
        || String(a.actividad).localeCompare(String(b.actividad), 'es') || String(a.unidad).localeCompare(String(b.unidad), 'es');
    });
    document.querySelectorAll('[data-tar-col]').forEach(s => { s.textContent = s.dataset.tarCol === col ? (dir === 'asc' ? ' ▲' : ' ▼') : ''; });
    const conAlertas = st.tarifas.filter(t => t.alertas.length).length;
    $('tar-total').innerHTML = `${filas.length.toLocaleString('es-CO')} de ${st.tarifas.length.toLocaleString('es-CO')} tarifas`
      + (conAlertas ? ` · <a href="#" onclick="event.preventDefault(); document.getElementById('tar-f-alertas').value='con'; tarPintar();" style="color:var(--warning-dark); font-weight:700;">⚠ ${conAlertas} con alertas</a>` : '');
    const colspan = COLUMNAS.length + (st.permisos.eliminar ? 1 : 0);
    if (!filas.length) {
      $('tabla-tarifas-body').innerHTML = `<tr><td colspan="${colspan}" style="text-align:center; color:var(--text-muted); padding:24px;">${st.tarifas.length ? 'Ninguna tarifa coincide con los filtros.' : 'Aún no hay tarifas registradas.'}</td></tr>`;
      pintarBarraSeleccion();
      return;
    }
    $('tabla-tarifas-body').innerHTML = filas.map(t => `
      <tr onclick="tarAbrir(${e(JSON.stringify(t.id))})" title="${st.permisos.editar ? 'Clic para editar' : 'Clic para ver'}">
        ${st.permisos.eliminar ? `<td class="col-sel" onclick="event.stopPropagation()"><input type="checkbox" class="tar-sel" value="${e(t.id)}" ${st.seleccion.has(t.id) ? 'checked' : ''} onchange="tarToggleSeleccion(this)" aria-label="Seleccionar tarifa"></td>` : ''}
        <td style="text-align:center; overflow:visible; text-overflow:clip;">${t.alertas.length ? `<span class="tar-alerta" title="${e(t.alertas.join('\n'))}">${t.alertas.length}</span>` : ''}</td>
        <td><strong>${e(t.operacion)}</strong><div class="tar-sub">${e(t.regional)}</div></td>
        <td>${e(t.actividad || '—')}<div class="tar-sub">ID ${e(t.actividadId || '—')}</div></td>
        <td>${e(t.unidad)}</td>
        <td>${e(t.vehiculo || '')}</td>
        <td><span class="tar-chip ${e(t.tipoAplicado)}">${e(t.tipoAplicado)}</span></td>
        <td>${e(tercero(t))}</td>
        <td style="text-align:right; font-weight:700; font-variant-numeric:tabular-nums;">${pesos(t.valor)}</td>
        <td style="text-align:right; font-variant-numeric:tabular-nums;">${t.valorNomina ? pesos(t.valorNomina) : '<span class="tar-sub">—</span>'}</td>
        <td>${e(t.observaciones)}</td>
        <td>${e(t.usuario)}</td>
        <td>${e(t.fechaRegistro)}</td>
      </tr>`).join('');
    pintarBarraSeleccion();
  }

  function ordenar(col) {
    st.orden = st.orden.col === col ? { col, dir: st.orden.dir === 'asc' ? 'desc' : 'asc' } : { col, dir: ['valor', 'valorNomina', 'fechaRegistro', 'alertas'].includes(col) ? 'desc' : 'asc' };
    pintar();
  }

  // ── Selección para eliminar varias ───────────────────────────────────────
  function pintarBarraSeleccion() {
    const n = st.seleccion.size;
    $('tar-barra-seleccion').style.display = n ? 'flex' : 'none';
    $('tar-sel-conteo').textContent = n === 1 ? '1 tarifa seleccionada' : `${n.toLocaleString('es-CO')} tarifas seleccionadas`;
    const todas = $('tar-sel-todas');
    if (todas) {
      const casillas = [...document.querySelectorAll('#tabla-tarifas-body input.tar-sel')];
      const marcadas = casillas.filter(c => c.checked).length;
      todas.checked = casillas.length > 0 && marcadas === casillas.length;
      todas.indeterminate = marcadas > 0 && marcadas < casillas.length;
    }
  }

  async function eliminarSeleccionadas() {
    const ids = [...st.seleccion];
    if (!ids.length) return;
    const elegidas = st.tarifas.filter(t => st.seleccion.has(t.id));
    const ejemplo = elegidas.slice(0, 5).map(t => `• ${t.operacion} · ${t.actividad || 'ID ' + t.actividadId} · ${t.unidad}${t.vehiculo ? ' ' + t.vehiculo : ''} · ${pesos(t.valor)}`).join('\n');
    const resto = elegidas.length > 5 ? `\n… y ${elegidas.length - 5} más` : '';
    if (!confirm(`¿Eliminar ${ids.length === 1 ? 'esta tarifa' : `estas ${ids.length} tarifas`}?\n\n${ejemplo}${resto}\n\nLos servicios ya registrados conservan su Valor Unitario.`)) return;
    const btn = $('tar-btn-eliminar-masivo');
    btn.disabled = true;
    btn.textContent = 'Eliminando...';
    try {
      const d = await api('/eliminar-masivo', { method: 'POST', body: JSON.stringify({ ids }) });
      st.seleccion.clear();
      await cargar();
      alert(`${d.eliminadas === 1 ? 'Se eliminó 1 tarifa' : `Se eliminaron ${d.eliminadas} tarifas`}.`);
    } catch (err) {
      alert(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = '🗑️ Eliminar seleccionadas';
    }
  }

  // ── Formulario ───────────────────────────────────────────────────────────
  function opcionesOperacion(actual) {
    const grupos = st.opciones.opsPorRegional || {};
    let html = '<option value="">Seleccione...</option>';
    let encontrada = !actual;
    Object.keys(grupos).sort().forEach(reg => {
      html += `<optgroup label="${e(reg)}">${grupos[reg].map(o => { if (o === actual) encontrada = true; return `<option value="${e(o)}">${e(o)}</option>`; }).join('')}</optgroup>`;
    });
    if (!encontrada) html += `<option value="${e(actual)}">${e(actual)} (inactiva)</option>`;
    return html;
  }

  function pintarActividades(actualId) {
    const op = $('tar-operacion').value;
    const acts = st.opciones.actividades.filter(a => a.operacion === op);
    let html = '<option value="">' + (op ? 'Seleccione...' : 'Escoja primero la operación') + '</option>'
      + acts.map(a => `<option value="${e(a.id)}">${e(a.actividad)} · ID ${e(a.id)}</option>`).join('');
    if (actualId && !acts.some(a => a.id === String(actualId))) html += `<option value="${e(actualId)}">ID ${e(actualId)} (no es de esta operación)</option>`;
    $('tar-actividad').innerHTML = html;
    $('tar-actividad').value = actualId && acts.some(a => a.id === String(actualId)) ? String(actualId) : '';
  }

  function setTipo(tipo) {
    st.tipo = TIPOS.some(t => t.k === tipo) ? tipo : 'GENERAL';
    TIPOS.forEach(t => $(`tar-tipo-${t.k}`).classList.toggle('sel', t.k === st.tipo));
    $('tar-tipo-ayuda').textContent = TIPOS.find(t => t.k === st.tipo).ayuda;
    const conTercero = st.tipo !== 'GENERAL';
    $('tar-tercero-wrap').style.display = conTercero ? '' : 'none';
    $('tar-tercero-label').textContent = st.tipo === 'PROVEEDOR' ? 'Proveedor *' : 'Transportadora *';
  }

  async function abrir(id) {
    let o;
    try { o = await opciones(); } catch (err) { alert(err.message); return; }
    st.editando = id ? st.tarifas.find(t => t.id === id) || null : null;
    if (!st.editando && !st.permisos.editar) return;
    const t = st.editando || {};
    const soloVer = !st.permisos.editar;
    $('tar-titulo').textContent = st.editando ? `${soloVer ? '👁️ Tarifa' : '✏️ Editar Tarifa'} — ${t.operacion}` : '➕ Nueva Tarifa';
    $('tar-operacion').innerHTML = opcionesOperacion(t.operacion || '');
    $('tar-operacion').value = t.operacion || '';
    pintarActividades(t.actividadId || '');
    $('tar-unidad').innerHTML = '<option value="">Seleccione...</option>' + o.unidades.map(u => `<option value="${e(u)}">${e(u)}</option>`).join('')
      + (t.unidad && !o.unidades.includes(t.unidad) ? `<option value="${e(t.unidad)}">${e(t.unidad)} (no existe)</option>` : '');
    $('tar-unidad').value = t.unidad || '';
    $('tar-vehiculo').innerHTML = '<option value="">Seleccione...</option>' + o.vehiculos.map(v => `<option value="${e(v)}">${e(v)}</option>`).join('')
      + (t.vehiculo && !o.vehiculos.includes(t.vehiculo) ? `<option value="${e(t.vehiculo)}">${e(t.vehiculo)} (no existe)</option>` : '');
    $('tar-vehiculo').value = t.vehiculo || '';
    cambioUnidad();
    setTipo(st.editando ? t.tipoAplicado : 'GENERAL');
    st.tercero = st.editando
      ? (t.tipoAplicado === 'PROVEEDOR' ? { id: t.proveedorId, texto: t.proveedor || t.proveedorId } : { id: t.transportadoraId, texto: t.transportadora || t.transportadoraId })
      : { id: '', texto: '' };
    $('tar-tercero').value = st.tercero.texto || '';
    $('tar-valor').value = t.valor ?? '';
    $('tar-valor-nomina').value = t.valorNomina ? pesos(t.valorNomina) : '—';
    $('tar-observaciones').value = t.observaciones || '';
    $('tar-info').textContent = st.editando && t.usuario ? `Última modificación: ${t.usuario}${t.fechaRegistro ? ' · registrada el ' + t.fechaRegistro : ''}` : '';
    $('tar-alertas-form').innerHTML = t.alertas && t.alertas.length
      ? `<div class="tar-aviso"><strong>⚠ Revise esta tarifa:</strong><ul>${t.alertas.map(a => `<li>${e(a)}</li>`).join('')}</ul></div>` : '';
    document.querySelectorAll('#modal-tarifa-overlay .modal-body input:not(#tar-valor-nomina), #modal-tarifa-overlay .modal-body select, #modal-tarifa-overlay .btn-grupo-opt')
      .forEach(el => { el.disabled = soloVer; });
    $('tar-btn-guardar').style.display = soloVer ? 'none' : '';
    $('tar-btn-eliminar').style.display = st.editando && st.permisos.eliminar ? '' : 'none';
    const overlay = $('modal-tarifa-overlay');
    overlay.classList.add('open');
    if (typeof registrarModalBack === 'function') overlay._backEntry = registrarModalBack(() => cerrar());
  }

  function cerrar() {
    const overlay = $('modal-tarifa-overlay');
    if (!overlay.classList.contains('open')) return;
    overlay.classList.remove('open');
    if (typeof cerrarModalBack === 'function') cerrarModalBack(overlay._backEntry);
    overlay._backEntry = null;
  }

  function cambioUnidad() {
    const cupo = $('tar-unidad').value.toUpperCase() === 'CUPO';
    $('tar-vehiculo-wrap').style.display = cupo ? '' : 'none';
  }

  function buscarTercero() {
    const q = $('tar-tercero').value.trim();
    if (st.tercero.texto !== $('tar-tercero').value) st.tercero = { id: '', texto: '' }; // escribió otra cosa
    clearTimeout(st.timerBuscar);
    st.timerBuscar = setTimeout(async () => {
      const cont = $('tar-tercero-resultados');
      try {
        const d = await api(`/buscar?catalogo=${st.tipo === 'PROVEEDOR' ? 'proveedor' : 'transportadora'}&q=${encodeURIComponent(q)}`);
        const ops = d.opciones || [];
        cont.innerHTML = ops.length
          ? ops.map(o => `<div data-id="${e(o.valor)}" data-texto="${e(o.texto)}">${e(o.texto)} <span class="tar-sub">· ${e(o.valor)}</span></div>`).join('')
          : '<div class="tar-sub" style="cursor:default;">Sin resultados.</div>';
        cont.querySelectorAll('div[data-id]').forEach(div => div.addEventListener('click', () => {
          st.tercero = { id: div.dataset.id, texto: div.dataset.texto };
          $('tar-tercero').value = div.dataset.texto;
          cont.style.display = 'none';
        }));
        cont.style.display = '';
      } catch (err) {
        cont.innerHTML = `<div class="tar-sub" style="cursor:default; color:var(--danger-dark);">${e(err.message)}</div>`;
        cont.style.display = '';
      }
    }, 250);
  }

  async function guardar() {
    const cuerpo = {
      operacion: $('tar-operacion').value,
      actividadId: $('tar-actividad').value,
      unidad: $('tar-unidad').value,
      vehiculo: $('tar-vehiculo').value,
      tipoCobro: st.tipo,
      transportadoraId: st.tipo === 'TRANSPORTADORA' ? st.tercero.id : '',
      proveedorId: st.tipo === 'PROVEEDOR' ? st.tercero.id : '',
      valor: $('tar-valor').value,
      observaciones: $('tar-observaciones').value,
    };
    if (!cuerpo.operacion || !cuerpo.actividadId || !cuerpo.unidad) return alert('Escoja la Operación, la Actividad y la Unidad.');
    if (cuerpo.unidad.toUpperCase() === 'CUPO' && !cuerpo.vehiculo) return alert('Con la unidad CUPO escoja el Vehículo.');
    if (st.tipo !== 'GENERAL' && !st.tercero.id) return alert(`Busque y escoja ${st.tipo === 'PROVEEDOR' ? 'el Proveedor' : 'la Transportadora'} de la lista.`);
    if (!(Number(cuerpo.valor) > 0)) return alert('El Valor debe ser mayor a 0.');
    const btn = $('tar-btn-guardar');
    btn.disabled = true;
    btn.textContent = 'Guardando...';
    try {
      await api(st.editando ? `/${encodeURIComponent(st.editando.id)}` : '', { method: st.editando ? 'PUT' : 'POST', body: JSON.stringify(cuerpo) });
      cerrar();
      await cargar();
    } catch (err) {
      alert(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Guardar';
    }
  }

  async function eliminar() {
    const t = st.editando;
    if (!t) return;
    const detalle = `${t.operacion} · ${t.actividad || 'ID ' + t.actividadId} · ${t.unidad}${t.vehiculo ? ' ' + t.vehiculo : ''} · ${pesos(t.valor)}`;
    if (!confirm(`¿Eliminar esta tarifa?\n\n${detalle}\n\nLos servicios ya registrados conservan su Valor Unitario.`)) return;
    try {
      await api(`/${encodeURIComponent(t.id)}`, { method: 'DELETE' });
      cerrar();
      await cargar();
    } catch (err) {
      alert(err.message);
    }
  }

  // ── Acciones ─────────────────────────────────────────────────────────────
  window.tarPintar = pintar;
  window.tarLimpiar = () => { FILTROS.forEach(([id]) => { $(id).value = ''; }); $('tar-f-alertas').value = ''; $('tar-f-q').value = ''; pintar(); };
  window.tarToggleSeleccion = (chk) => { if (chk.checked) st.seleccion.add(chk.value); else st.seleccion.delete(chk.value); pintarBarraSeleccion(); };
  window.tarSeleccionarTodas = (marcar) => {
    document.querySelectorAll('#tabla-tarifas-body input.tar-sel').forEach(chk => { chk.checked = marcar; if (marcar) st.seleccion.add(chk.value); else st.seleccion.delete(chk.value); });
    pintarBarraSeleccion();
  };
  window.tarLimpiarSeleccion = () => { st.seleccion.clear(); document.querySelectorAll('#tabla-tarifas-body input.tar-sel').forEach(c => { c.checked = false; }); pintarBarraSeleccion(); };
  window.tarEliminarSeleccionadas = eliminarSeleccionadas;
  window.tarAbrir = abrir;
  window.tarCerrar = cerrar;
  window.tarGuardar = guardar;
  window.tarEliminar = eliminar;
  window.tarTipo = (tipo) => { if (tipo !== st.tipo) { st.tercero = { id: '', texto: '' }; $('tar-tercero').value = ''; } setTipo(tipo); };
  window.tarCambioOperacion = () => pintarActividades('');
  window.tarCambioUnidad = cambioUnidad;
  window.tarBuscarTercero = buscarTercero;

  window.inicializarTarifasFacturacion = function () {
    if (!st.iniciado) { montar(); st.iniciado = true; }
    return cargar();
  };
})();
