/* Facturación › Resumen
 * Valor de los servicios por Operación y Día, separado en Efectivo, Transferencia y Crédito, con el
 * interruptor Subtotal / Total de Servicios y Recibos. Filtros: año, quincena (con flechas) y regional
 * (consultan de nuevo), y operación y día (sobre lo cargado; día solo con quincena escogida);
 * la búsqueda filtra por operación. Alcance por rol: Maestro_Menu facturacion / Resumen (columna Acceso).
 * Interruptores "Por Área" y "Por Bodega" (apagados por defecto): solo aparecen si el usuario ve alguna
 * operación configurada (CONFIG.resumenDesglose, de Config_Parametros) y agregan esa columna.
 * API: /facturacion/api/resumen. Usa del index de Facturación: CONFIG, esc(), formatMiles(),
 * facNombreQuincena(), facQuincenaDeHoy(), makeTableResizable().
 */
(function () {
  'use strict';

  const COL_AREA = { k: 'area', l: 'Área', ancho: 120 };
  const COL_BODEGA = { k: 'bodega', l: 'Bodega', ancho: 120 };
  const COLUMNAS_FIJAS = [
    { k: 'dia', l: 'Día', ancho: 140 },
    { k: 'efectivo', l: 'Efectivo', ancho: 140, num: true },
    { k: 'transferencia', l: 'Transferencia', ancho: 140, num: true },
    { k: 'credito', l: 'Crédito', ancho: 140, num: true },
    { k: 'total', l: 'Total', ancho: 150, num: true },
  ];
  const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

  const st = {
    iniciado: false, cargado: false, filas: [], modo: 'total', orden: { col: 'dia', dir: 'desc' }, timer: null, carga: 0,
    porArea: false, porBodega: false,
  };

  const stLooker = {
    iniciado: false,
    cargando: false,
    reportes: [],
    categoriaActiva: 'todos',
    regionales: [],
    timer: null,
  };

  const SUBTABS_RESUMEN = ['diario', 'reportes', 'indicadores'];
  function subTabsResumenPermitidas() {
    const permitidas = [];
    if (CONFIG.tabs?.resumen_diario) permitidas.push('diario');
    if (CONFIG.tabs?.resumen_reportes) permitidas.push('reportes');
    if (CONFIG.tabs?.resumen_indicadores) permitidas.push('indicadores');
    if (!permitidas.length && CONFIG.tabs?.resumen) {
      permitidas.push('diario', 'reportes');
    }
    return permitidas;
  }

  const CATEGORIAS_LOOKER = [
    { id: 'todos', nombre: 'Todos', badgeClass: 'cat-otros' },
    { id: 'exitos', nombre: 'Éxitos', badgeClass: 'cat-exitos' },
    { id: 'pepsico', nombre: 'Pepsico', badgeClass: 'cat-pepsico' },
    { id: 'd1', nombre: 'D1', badgeClass: 'cat-d1' },
    { id: 'italcol', nombre: 'Italcol', badgeClass: 'cat-italcol' },
    { id: 'otros', nombre: 'Otros', badgeClass: 'cat-otros' },
  ];

  function clasificarCategoriaLooker(nombre) {
    const n = norm(nombre);
    if (n.includes('cedi') || n.includes('exito')) return 'exitos';
    if (n.includes('pepsico') || n.includes('pepsi')) return 'pepsico';
    if (n.includes('d1')) return 'd1';
    if (n.includes('italcol')) return 'italcol';
    return 'otros';
  }

  function infoCategoriaLooker(catId) {
    return CATEGORIAS_LOOKER.find(c => c.id === catId) || { id: catId, nombre: catId, badgeClass: 'cat-otros' };
  }

  const $ = (id) => document.getElementById(id);
  const norm = (v) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
  const pesos = (n) => '$ ' + formatMiles(Math.round(Number(n) || 0));
  const opsDesglose = (tipo) => (CONFIG.resumenDesglose && CONFIG.resumenDesglose[tipo]) || [];

  // Columnas visibles: Operación, [Área], [Bodega], Día y los valores
  function columnas() {
    return [{ k: 'operacion', l: 'Operación', ancho: 220 }]
      .concat(st.porArea ? [COL_AREA] : [], st.porBodega ? [COL_BODEGA] : [], COLUMNAS_FIJAS);
  }

  function nombreDia(iso) {
    const f = new Date(`${iso}T12:00:00`);
    if (isNaN(f)) return iso || '—';
    return `${DIAS[f.getDay()]} ${String(f.getDate()).padStart(2, '0')}/${String(f.getMonth() + 1).padStart(2, '0')}/${f.getFullYear()}`;
  }

  // Valores de la fila según el interruptor (subtotal = sin IVA ni retenciones; total = con ellos)
  function valores(f) {
    const v = f[st.modo] || {};
    return { efectivo: v.efectivo || 0, transferencia: v.transferencia || 0, credito: v.credito || 0,
      total: (v.efectivo || 0) + (v.transferencia || 0) + (v.credito || 0) };
  }

  // Interruptor pequeño "Por Área" / "Por Bodega" (solo si hay operaciones configuradas a la vista)
  function interruptorDesglose(tipo, etiqueta) {
    const ops = opsDesglose(tipo);
    if (!ops.length) return '';
    return `
      <label title="Separa por ${etiqueta.toLowerCase()} en: ${esc(ops.join(', '))}" style="display: flex; align-items: center; gap: 8px; background: var(--accent-soft); padding: 4px 14px; border-radius: 20px; border: 1px solid var(--border); cursor: pointer; margin: 0;">
        <span style="font-size: 0.8rem; font-weight: 600; color: var(--text-muted);">Por ${etiqueta}</span>
        <span class="switch" style="position: relative; display: inline-block; width: 38px; height: 20px; margin: 0;">
          <input type="checkbox" id="res-chk-${tipo}" onchange="resDesglose('${tipo}', this.checked)">
          <span class="slider round"></span>
        </span>
      </label>`;
  }

  function montar() {
    const regionales = (CONFIG.tabs?.resumen?.regionalesFiltro || []);
    const hoy = facQuincenaDeHoy();
    const anios = [];
    for (let a = Number(hoy.anio); a >= 2025; a--) anios.push(a);

    $('tab-content-resumen').innerHTML = `
      <!-- Barra de Subpestañas Resumen -->
      <div class="resumen-subtabs" id="resumen-subtabs-bar">
        <button type="button" class="resumen-subtab-btn active" id="subtab-btn-res-diario" onclick="switchSubTabResumen('diario')">
          <span>📊 Facturación Diaria</span>
        </button>
        <button type="button" class="resumen-subtab-btn" id="subtab-btn-res-reportes" onclick="switchSubTabResumen('reportes')">
          <span>📈 Reportes Looker</span>
          <span class="resumen-subtab-count" id="subtab-count-res-reportes">...</span>
        </button>
        <button type="button" class="resumen-subtab-btn" id="subtab-btn-res-indicadores" onclick="switchSubTabResumen('indicadores')">
          <span>🚚 Indicadores</span>
        </button>
      </div>

      <!-- ══════════════════════════════════════════════════════════
           SUBPESTAÑA 1: FACTURACIÓN DIARIA
      ══════════════════════════════════════════════════════════ -->
      <div id="subtab-content-res-diario">
        <div class="page-hd">
          <div>
            <div class="page-title">Facturación · Resumen</div>
            <div class="page-sub">Valor de los servicios por operación y día, en efectivo, transferencia y crédito</div>
          </div>
          <div class="fq-acciones" style="display: flex; gap: 10px; align-items: center; flex-wrap: wrap;">
            <div class="fq-nav">
              <button type="button" onclick="resCambiarQuincena(-1)" aria-label="Quincena anterior">‹</button>
              <span id="res-quincena-txt" class="fq-txt">—</span>
              <button type="button" id="res-quincena-sig" onclick="resCambiarQuincena(1)" aria-label="Quincena siguiente">›</button>
            </div>
            ${interruptorDesglose('area', 'Área')}
            ${interruptorDesglose('bodega', 'Bodega')}
            <div style="display: flex; align-items: center; gap: 8px; background: var(--accent-soft); padding: 4px 14px; border-radius: 20px; border: 1px solid var(--border);">
              <span id="res-lbl-subtotal" style="font-size: 0.8rem; font-weight: 500; color: var(--text-muted); cursor: pointer;" onclick="resModo(false)">Subtotal</span>
              <label class="switch" style="position: relative; display: inline-block; width: 38px; height: 20px; margin: 0;">
                <input type="checkbox" id="res-chk-total" onchange="resModo(this.checked)" checked>
                <span class="slider round"></span>
              </label>
              <span id="res-lbl-total" style="font-size: 0.8rem; font-weight: 700; color: var(--accent); cursor: pointer;" onclick="resModo(true)">Total</span>
            </div>
          </div>
        </div>

        <div class="card" style="margin-bottom: 16px;">
          <div class="filtros-toggle" onclick="resToggleFiltros()">
            <span class="filtros-toggle-left">Filtros <span class="filtros-badge" id="res-filtros-badge">0</span></span>
            <input type="search" class="filtros-busqueda" id="res-filtro-q" placeholder="&#128269; Buscar operación..." aria-label="Buscar operación" oninput="resBuscar()" onclick="event.stopPropagation()" onkeydown="event.stopPropagation()">
            <span class="filtros-chevron" id="res-filtros-chevron">▸</span>
          </div>
          <div class="filtros-body" id="res-filtros-body" style="display: none;">
            <div class="filtros-grid" style="grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));">
              <div class="filtro-field">
                <label>Año</label>
                <select id="res-filtro-anio" onchange="resCambioAnio()">
                  ${anios.map(a => `<option value="${a}" ${String(a) === hoy.anio ? 'selected' : ''}>${a}</option>`).join('')}
                  <option value="todos">Todos los años</option>
                </select>
              </div>
              <div class="filtro-field filtro-field-quincena-highlight">
                <label>Quincena</label>
                <select id="res-filtro-quincena" onchange="resCargar()"></select>
              </div>
              <div class="filtro-field" ${regionales.length > 1 ? '' : 'style="display:none;"'}>
                <label>Regional</label>
                <select id="res-filtro-regional" onchange="resCargar()">
                  <option value="">Todas las regionales</option>
                  ${regionales.map(r => `<option value="${esc(r)}">${esc(r)}</option>`).join('')}
                </select>
              </div>
              <div class="filtro-field">
                <label>Operación</label>
                <select id="res-filtro-operacion" onchange="resFiltrar()"><option value="">Todas las operaciones</option></select>
              </div>
              <div class="filtro-field" id="res-campo-dia" style="display:none;">
                <label>Día</label>
                <select id="res-filtro-dia" onchange="resFiltrar()"><option value="">Todos los días</option></select>
              </div>
            </div>
            <div style="display: flex; justify-content: flex-end; margin-top: 14px; gap: 8px;">
              <button type="button" class="btn-reset" onclick="resLimpiar()">↺ Limpiar filtros</button>
            </div>
          </div>
        </div>

        <div class="table-container">
          <table class="data-table" id="tabla-resumen">
            <thead></thead>
            <tbody id="res-body"></tbody>
            <tfoot id="res-foot"></tfoot>
          </table>
        </div>
      </div>

      <!-- ══════════════════════════════════════════════════════════
           SUBPESTAÑA 2: REPORTES LOOKER
      ══════════════════════════════════════════════════════════ -->
      <div id="subtab-content-res-reportes" style="display: none;">
        <div class="page-hd" style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px;">
          <div>
            <div class="page-title">Facturación · Reportes Looker</div>
            <div class="page-sub">Acceso centralizado a reportes operacionales de Looker Studio / Data Studio</div>
          </div>
          <div style="display: flex; gap: 10px; align-items: center; flex-wrap: wrap;">
            <span id="looker-badge-total" style="background: var(--accent-soft); color: var(--accent); font-weight: 700; padding: 6px 14px; border-radius: 20px; font-size: 0.82rem; border: 1px solid var(--border);">0 reportes</span>
            <button type="button" class="btn-reset" onclick="resCargarReportesLooker(true)" title="Recargar reportes" style="display: inline-flex; align-items: center; gap: 6px;">
              <span>🔄</span> Actualizar
            </button>
          </div>
        </div>

        <div class="card" style="margin-bottom: 18px; padding: 16px;">
          <div style="display: flex; flex-direction: column; gap: 14px;">
            <div style="display: flex; gap: 12px; flex-wrap: wrap; align-items: center;">
              <div style="flex: 1; min-width: 240px; position: relative;">
                <input type="search" class="filtros-busqueda" id="looker-filtro-q" placeholder="&#128269; Buscar por operación o regional..." aria-label="Buscar operación" oninput="resLookerBuscar()" style="width: 100%; border-radius: 8px; padding: 8px 12px 8px 36px; border: 1px solid var(--border); background: var(--card-bg); color: var(--text);">
                <span style="position: absolute; left: 12px; top: 50%; transform: translateY(-50%); pointer-events: none; opacity: 0.5;">&#128269;</span>
              </div>
              <div id="looker-regional-wrapper" style="min-width: 200px; display: none;">
                <select id="looker-filtro-regional" onchange="resLookerFiltrar()" style="width: 100%; padding: 8px 12px; border-radius: 8px; border: 1px solid var(--border); background: var(--card-bg); color: var(--text); font-size: 0.85rem;">
                  <option value="">Todas las regionales</option>
                </select>
              </div>
            </div>
            <div style="display: flex; flex-direction: column; gap: 8px;">
              <span style="font-size: 0.76rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; color: var(--text-muted);">Filtrar por categoría:</span>
              <div id="looker-categorias-chips" style="display: flex; flex-wrap: wrap; gap: 8px;"></div>
            </div>
          </div>
        </div>

        <div id="looker-loading" style="display: none; text-align: center; padding: 48px; color: var(--text-muted);">
          <div style="font-size: 1.5rem; margin-bottom: 8px;">⏳</div>
          <div>Cargando reportes de Looker Studio...</div>
        </div>

        <div id="looker-grid" class="looker-grid"></div>

        <div id="looker-empty" style="display: none; text-align: center; padding: 60px 20px; color: var(--text-muted); background: var(--card-bg); border: 1px dashed var(--border); border-radius: 12px; margin-top: 10px;">
          <div style="font-size: 2.2rem; margin-bottom: 12px; opacity: 0.6;">🔍</div>
          <div style="font-size: 1.05rem; font-weight: 700; color: var(--text); margin-bottom: 6px;">No se encontraron reportes</div>
          <div style="font-size: 0.85rem;">Intenta con otros términos de búsqueda o cambia la categoría seleccionada</div>
        </div>
      </div>

      <!-- SUBPESTAÑA 3: INDICADORES (lógica en /js/facturacion-indicadores.js) -->
      <div id="subtab-content-res-indicadores" style="display: none;"></div>`;

    pintarQuincenas(hoy.nombre);
    pintarEncabezado();
    // Precargar reportes Looker en segundo plano para actualizar el contador
    if (subTabsResumenPermitidas().includes('reportes')) {
      cargarReportesLooker(false);
    }
  }

  // Encabezado según las columnas visibles: orden al hacer clic y ancho ajustable
  function pintarEncabezado() {
    const tabla = $('tabla-resumen');
    tabla.querySelector('thead').innerHTML = `<tr>
      ${columnas().map(c => `<th style="width:${c.ancho}px; ${c.num ? 'text-align:right;' : ''}" data-sort="${c.k}">${c.l}<span id="resSort-${c.k}" class="sort-indicator"></span></th>`).join('')}
    </tr>`;
    tabla.querySelectorAll('thead th[data-sort]').forEach(th => {
      th.style.cursor = 'pointer';
      th.addEventListener('click', (ev) => {
        if (ev.target.classList.contains('th-resize')) return;
        const col = th.dataset.sort;
        const numerica = COLUMNAS_FIJAS.find(c => c.k === col)?.num;
        st.orden = st.orden.col === col
          ? { col, dir: st.orden.dir === 'asc' ? 'desc' : 'asc' }
          : { col, dir: numerica || col === 'dia' ? 'desc' : 'asc' };
        pintar();
      });
    });
    makeTableResizable(tabla);
  }

  function mensaje(texto, color = 'var(--text-muted)') {
    $('res-body').innerHTML = `<tr><td colspan="${columnas().length}" style="text-align:center; padding:24px; color:${color};">${texto}</td></tr>`;
    $('res-foot').innerHTML = '';
  }

  // Quincenas del año escogido (hasta la actual si es el año en curso)
  function pintarQuincenas(seleccion) {
    const sel = $('res-filtro-quincena');
    const anio = $('res-filtro-anio').value;
    const hoy = facQuincenaDeHoy();
    const limite = anio === hoy.anio ? hoy.mes * 10 + hoy.q : 999;
    const opciones = [];
    for (let m = 1; m <= 12; m++) for (let q = 1; q <= 2; q++) if (m * 10 + q <= limite) opciones.push(facNombreQuincena(m, q));
    const actual = seleccion !== undefined ? seleccion : sel.value;
    sel.innerHTML = '<option value="">Todas las quincenas</option>' + opciones.reverse()
      .map(n => `<option value="${esc(n)}" ${n === actual ? 'selected' : ''}>${esc(n)}</option>`).join('');
  }

  function pintarNavQuincena() {
    const nombre = $('res-filtro-quincena').value;
    const anio = $('res-filtro-anio').value;
    const hoy = facQuincenaDeHoy();
    $('res-quincena-txt').textContent = nombre ? (anio !== hoy.anio && anio !== 'todos' ? `${nombre} · ${anio}` : nombre) : 'Todas las quincenas';
    $('res-quincena-sig').disabled = !!nombre && nombre === hoy.nombre && anio === hoy.anio;
  }

  function pintarBadge() {
    const badge = ['res-filtro-regional', 'res-filtro-quincena', 'res-filtro-operacion', 'res-filtro-dia'].filter(id => $(id).value).length
      + ($('res-filtro-anio').value !== facQuincenaDeHoy().anio ? 1 : 0);
    $('res-filtros-badge').textContent = badge;
  }

  // Opciones de Operación y Día según lo cargado (se conserva lo escogido). Día solo con quincena escogida.
  function pintarOpcionesFiltro() {
    const llenar = (id, valoresLista, todos, texto = (v) => v) => {
      const sel = $(id);
      const actual = sel.value;
      const lista = [...new Set(valoresLista.concat(actual ? [actual] : []))];
      sel.innerHTML = `<option value="">${todos}</option>` + lista
        .map(v => `<option value="${esc(v)}" ${v === actual ? 'selected' : ''}>${esc(texto(v))}</option>`).join('');
    };
    llenar('res-filtro-operacion', st.filas.map(f => f.operacion).filter(Boolean).sort((a, b) => a.localeCompare(b, 'es')), 'Todas las operaciones');
    const conQuincena = !!$('res-filtro-quincena').value;
    $('res-campo-dia').style.display = conQuincena ? '' : 'none';
    if (!conQuincena) $('res-filtro-dia').value = '';
    llenar('res-filtro-dia', conQuincena ? st.filas.map(f => f.dia).filter(Boolean).sort() : [], 'Todos los días', nombreDia);
  }

  // Carga suave (componente común): atenúa la tabla actual con "Cargando…" mientras llegan los datos
  function cargar(...args) {
    return window.CargaSuave ? CargaSuave.tabla('res-body', () => _cargar(...args), 'Cargando resumen…') : _cargar(...args);
  }
  async function _cargar() {
    pintarNavQuincena();
    // Otra quincena: el día escogido ya no aplica
    if (st.quincenaCargada !== `${$('res-filtro-anio').value}|${$('res-filtro-quincena').value}`) $('res-filtro-dia').value = '';
    st.quincenaCargada = `${$('res-filtro-anio').value}|${$('res-filtro-quincena').value}`;
    const params = new URLSearchParams({
      usuario: CONFIG.usuario,
      anio: $('res-filtro-anio').value,
      quincena: $('res-filtro-quincena').value || 'todas',
      regional: $('res-filtro-regional').value || 'todas',
    });
    if (st.porArea) params.set('area', '1');
    if (st.porBodega) params.set('bodega', '1');
    const carga = ++st.carga;
    if (!(window.CargaSuave && CargaSuave.tieneDatos($('res-body')))) mensaje('Cargando resumen...');
    try {
      const resp = await fetch(`/facturacion/api/resumen?${params}`);
      const data = await resp.json();
      if (carga !== st.carga) return; // llegó otra consulta más reciente
      if (!resp.ok) throw new Error(data.error || 'No se pudo cargar el resumen');
      st.filas = data.filas || [];
      st.cargado = true;
    } catch (err) {
      if (carga !== st.carga) return;
      st.filas = [];
      pintarOpcionesFiltro();
      pintarBadge();
      mensaje(esc(err.message), 'var(--danger)');
      return;
    }
    pintarOpcionesFiltro();
    pintar();
  }

  function pintar() {
    pintarBadge();
    const q = norm($('res-filtro-q').value);
    const operacion = $('res-filtro-operacion').value;
    const dia = $('res-filtro-dia').value;
    const lista = st.filas
      .filter(f => (!operacion || f.operacion === operacion) && (!dia || f.dia === dia))
      .filter(f => !q || norm(`${f.operacion} ${f.area || ''} ${f.bodega || ''}`).includes(q))
      .map(f => ({ ...f, ...valores(f) }));
    const cols = columnas();
    if (!cols.some(c => c.k === st.orden.col)) st.orden = { col: 'dia', dir: 'desc' };
    const { col, dir } = st.orden;
    lista.sort((a, b) => {
      let r = typeof a[col] === 'number' ? a[col] - b[col] : String(a[col] || '').localeCompare(String(b[col] || ''), 'es');
      if (!r) r = col === 'dia' ? a.operacion.localeCompare(b.operacion, 'es') : String(b.dia).localeCompare(String(a.dia));
      if (!r) r = `${a.area || ''} ${a.bodega || ''}`.localeCompare(`${b.area || ''} ${b.bodega || ''}`, 'es');
      return dir === 'asc' ? r : -r;
    });
    cols.forEach(c => {
      const ind = $(`resSort-${c.k}`);
      if (ind) ind.textContent = c.k === col ? (dir === 'asc' ? ' ▲' : ' ▼') : '';
      ind?.closest('th')?.classList.toggle('sorted', c.k === col);
    });
    if (!lista.length) {
      mensaje('No hay servicios en efectivo, transferencia o crédito con estos filtros.');
      return;
    }
    const celda = (v, extra = '') => `<td style="text-align:right; ${extra}">${v ? pesos(v) : '<span style="color:var(--text-muted);">—</span>'}</td>`;
    const texto = (v) => `<td>${v ? esc(v) : '<span style="color:var(--text-muted);">—</span>'}</td>`;
    $('res-body').innerHTML = lista.map(f => `
      <tr>
        <td style="font-weight:600;">${esc(f.operacion) || '—'}<div style="font-size:0.72rem; color:var(--text-muted);">${esc(f.regional)} · ${f.servicios} servicio${f.servicios === 1 ? '' : 's'}</div></td>
        ${st.porArea ? texto(f.area) : ''}${st.porBodega ? texto(f.bodega) : ''}
        <td>${nombreDia(f.dia)}</td>
        ${celda(f.efectivo)}${celda(f.transferencia)}${celda(f.credito)}
        ${celda(f.total, 'font-weight:800; color:var(--accent);')}
      </tr>`).join('');
    const suma = (k) => lista.reduce((s, f) => s + f[k], 0);
    const servicios = lista.reduce((s, f) => s + f.servicios, 0);
    $('res-foot').innerHTML = `
      <tr style="background:var(--bg-elevated); font-weight:800;">
        <td>TOTAL <span style="font-size:0.72rem; color:var(--text-muted); font-weight:600;">· ${lista.length} fila${lista.length === 1 ? '' : 's'} · ${formatMiles(servicios)} servicios</span></td>
        ${'<td></td>'.repeat(cols.length - 5)}
        ${celda(suma('efectivo'), 'font-weight:800;')}${celda(suma('transferencia'), 'font-weight:800;')}${celda(suma('credito'), 'font-weight:800;')}
        ${celda(suma('total'), 'font-weight:800; color:var(--accent);')}
      </tr>`;
  }

  // ── Funciones globales (onclick) ─────────────────────────────────────────
  window.resToggleFiltros = () => {
    const body = $('res-filtros-body');
    const abrir = body.style.display !== 'block';
    body.style.display = abrir ? 'block' : 'none';
    $('res-filtros-chevron').style.transform = abrir ? 'rotate(90deg)' : 'rotate(0deg)';
  };
  window.resBuscar = () => { clearTimeout(st.timer); st.timer = setTimeout(pintar, 200); };
  window.resCargar = cargar;
  window.resCambioAnio = () => { pintarQuincenas(''); cargar(); };
  window.resModo = (total) => {
    st.modo = total ? 'total' : 'subtotal';
    $('res-chk-total').checked = !!total;
    $('res-lbl-total').style.cssText += total ? ';font-weight:700;color:var(--accent);' : ';font-weight:500;color:var(--text-muted);';
    $('res-lbl-subtotal').style.cssText += total ? ';font-weight:500;color:var(--text-muted);' : ';font-weight:700;color:var(--accent);';
    pintar();
  };
  // "Por Área" / "Por Bodega": agrega la columna y vuelve a consultar con ese desglose
  window.resDesglose = (tipo, activo) => {
    if (tipo === 'area') st.porArea = !!activo;
    if (tipo === 'bodega') st.porBodega = !!activo;
    pintarEncabezado();
    cargar();
  };
  window.resFiltrar = pintar;
  window.resLimpiar = () => {
    $('res-filtro-q').value = '';
    $('res-filtro-regional').value = '';
    $('res-filtro-operacion').value = '';
    $('res-filtro-dia').value = '';
    $('res-filtro-anio').value = facQuincenaDeHoy().anio;
    pintarQuincenas(facQuincenaDeHoy().nombre);
    cargar();
  };
  window.resCambiarQuincena = (delta) => {
    const hoy = facQuincenaDeHoy();
    const selQ = $('res-filtro-quincena');
    const selAnio = $('res-filtro-anio');
    const m = /^(\d{1,2})\.\s.*Q([12])$/.exec(selQ.value || '');
    let anio = m && /^\d{4}$/.test(selAnio.value) ? Number(selAnio.value) : Number(hoy.anio);
    let mes = m ? Number(m[1]) : hoy.mes;
    let q = m ? Number(m[2]) : hoy.q;
    if (m) {
      q += delta;
      if (q > 2) { q = 1; mes += 1; }
      if (q < 1) { q = 2; mes -= 1; }
      if (mes > 12) { mes = 1; anio += 1; }
      if (mes < 1) { mes = 12; anio -= 1; }
    }
    if (anio * 1000 + mes * 10 + q > Number(hoy.anio) * 1000 + hoy.mes * 10 + hoy.q) return;
    if (![...selAnio.options].some(o => o.value === String(anio))) selAnio.insertAdjacentHTML('afterbegin', `<option value="${anio}">${anio}</option>`);
    selAnio.value = String(anio);
    pintarQuincenas(facNombreQuincena(mes, q));
    cargar();
  };

  // ── Subpestañas Resumen (Facturación Diaria / Reportes Looker / Indicadores) ────────────────
  function switchSubTabResumen(subtab) {
    const permitidas = subTabsResumenPermitidas();
    if (!permitidas.includes(subtab)) subtab = permitidas[0] || 'diario';
    if (typeof activeSubTabResumen !== 'undefined') activeSubTabResumen = subtab;

    SUBTABS_RESUMEN.forEach(s => {
      const btn = $('subtab-btn-res-' + s);
      if (btn) {
        btn.classList.toggle('active', s === subtab);
        btn.style.display = permitidas.includes(s) ? 'inline-flex' : 'none';
      }
      const panel = $('subtab-content-res-' + s);
      if (panel) panel.style.display = s === subtab ? 'block' : 'none';
    });

    const url = new URL(window.location);
    if (url.searchParams.get('tab') === 'resumen') {
      url.searchParams.set('subtab', subtab);
      if (window.history && window.history.replaceState) {
        window.history.replaceState(null, '', url);
      }
    }

    if (subtab === 'diario') {
      if (!st.cargado) cargar();
    } else if (subtab === 'reportes') {
      if (!stLooker.iniciado) cargarReportesLooker();
    } else if (subtab === 'indicadores') {
      if (typeof window.inicializarIndicadoresFacturacion === 'function') window.inicializarIndicadoresFacturacion();
    }
  }
  window.switchSubTabResumen = switchSubTabResumen;

  // ── Reportes Looker Studio ───────────────────────────────────────────────────
  async function cargarReportesLooker(forzar = false) {
    if (stLooker.cargando) return;
    if (stLooker.iniciado && !forzar) return;
    stLooker.cargando = true;
    const loading = $('looker-loading');
    const grid = $('looker-grid');
    const empty = $('looker-empty');
    if (loading) loading.style.display = 'block';
    if (grid) grid.style.display = 'none';
    if (empty) empty.style.display = 'none';

    try {
      const usuario = encodeURIComponent(CONFIG.usuario || '');
      const res = await fetch(`/facturacion/api/resumen/reportes?usuario=${usuario}`);
      if (!res.ok) throw new Error('Error al consultar reportes: ' + res.status);
      const data = await res.json();
      stLooker.reportes = (data.reportes || []).map(r => ({
        operacion: r.operacion || '',
        regional: r.regional || 'SIN REGIONAL',
        url: r.url || '',
        categoria: clasificarCategoriaLooker(r.operacion || '')
      }));
      stLooker.regionales = data.regionales || [];
      stLooker.iniciado = true;

      // Actualizar contadores
      const total = stLooker.reportes.length;
      const countEl = $('subtab-count-res-reportes');
      if (countEl) countEl.textContent = total;
      const badgeTotal = $('looker-badge-total');
      if (badgeTotal) badgeTotal.textContent = `${total} reporte${total === 1 ? '' : 's'}`;

      // Configurar selector de regionales si hay más de una regional
      const selReg = $('looker-filtro-regional');
      const wrapperReg = $('looker-regional-wrapper');
      if (selReg && wrapperReg) {
        const regsUnicas = Array.from(new Set(stLooker.reportes.map(r => r.regional).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'es'));
        if (regsUnicas.length > 1) {
          wrapperReg.style.display = 'block';
          const regPrev = selReg.value;
          selReg.innerHTML = '<option value="">Todas las regionales</option>' +
            regsUnicas.map(rg => `<option value="${esc(rg)}">${esc(rg)}</option>`).join('');
          if (regPrev && regsUnicas.includes(regPrev)) selReg.value = regPrev;
        } else {
          wrapperReg.style.display = 'none';
        }
      }

      pintarCategoriasLooker();
      pintarReportesLooker();
    } catch (err) {
      console.error('[facturacion-resumen] Error cargando reportes Looker:', err);
      if (grid) {
        grid.style.display = 'block';
        grid.innerHTML = `<div style="grid-column: 1/-1; text-align: center; padding: 40px; color: var(--danger);">No se pudieron cargar los reportes. Intenta de nuevo.</div>`;
      }
    } finally {
      stLooker.cargando = false;
      if (loading) loading.style.display = 'none';
    }
  }

  function pintarCategoriasLooker() {
    const cont = $('looker-categorias-chips');
    if (!cont) return;
    cont.innerHTML = '';

    CATEGORIAS_LOOKER.forEach(cat => {
      const count = cat.id === 'todos'
        ? stLooker.reportes.length
        : stLooker.reportes.filter(r => r.categoria === cat.id).length;
      if (count === 0 && cat.id !== 'todos') return;

      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `looker-chip ${stLooker.categoriaActiva === cat.id ? 'active' : ''}`;
      chip.innerHTML = `<span>${esc(cat.nombre)}</span> <span class="badge-count">${count}</span>`;
      chip.onclick = () => {
        stLooker.categoriaActiva = cat.id;
        pintarCategoriasLooker();
        pintarReportesLooker();
      };
      cont.appendChild(chip);
    });
  }

  function pintarReportesLooker() {
    const grid = $('looker-grid');
    const empty = $('looker-empty');
    if (!grid) return;

    const q = norm($('looker-filtro-q')?.value || '');
    const reg = ($('looker-filtro-regional')?.value || '').trim();

    let list = stLooker.reportes;
    if (stLooker.categoriaActiva !== 'todos') {
      list = list.filter(r => r.categoria === stLooker.categoriaActiva);
    }
    if (reg) {
      list = list.filter(r => r.regional === reg);
    }
    if (q) {
      list = list.filter(r => norm(r.operacion).includes(q) || norm(r.regional).includes(q));
    }

    if (!list.length) {
      grid.style.display = 'none';
      if (empty) empty.style.display = 'block';
      return;
    }

    if (empty) empty.style.display = 'none';
    grid.style.display = 'grid';

    grid.innerHTML = list.map(r => {
      const cat = infoCategoriaLooker(r.categoria);
      return `
        <div class="looker-card" onclick="abrirReporteLooker('${esc(r.url)}', '${esc(r.operacion)}')">
          <div>
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px;">
              <span class="looker-badge-cat ${cat.badgeClass}">${esc(cat.nombre)}</span>
              <span class="looker-badge-regional">${esc(r.regional)}</span>
            </div>
            <div class="looker-title">${esc(r.operacion)}</div>
          </div>
          <div style="margin-top: 6px;">
            <button type="button" class="looker-btn" onclick="event.stopPropagation(); abrirReporteLooker('${esc(r.url)}', '${esc(r.operacion)}')">
              <span>Abrir Reporte</span>
              <span style="font-size: 1rem; line-height: 1;">↗</span>
            </button>
          </div>
        </div>`;
    }).join('');
  }

  window.abrirReporteLooker = (url, nombre) => {
    if (!url) return;
    window.open(url, '_blank', 'noopener,noreferrer');
  };
  window.resLookerBuscar = () => {
    clearTimeout(stLooker.timer);
    stLooker.timer = setTimeout(pintarReportesLooker, 200);
  };
  window.resLookerFiltrar = pintarReportesLooker;
  window.resCargarReportesLooker = cargarReportesLooker;

  window.inicializarResumenFacturacion = function (subtabDeseada) {
    if (!st.iniciado) {
      montar();
      st.iniciado = true;
    }
    const permitidas = subTabsResumenPermitidas();
    const urlSub = new URLSearchParams(window.location.search).get('subtab');
    const deseada = subtabDeseada || urlSub;
    const sub = permitidas.includes(deseada) ? deseada : (permitidas[0] || 'diario');
    switchSubTabResumen(sub);
  };
})();
