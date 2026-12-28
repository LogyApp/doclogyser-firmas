/* Facturación › Resumen › Indicadores
 * Servicios y vehículos cargados o descargados, cantidades por unidad, tiempos de atención, franjas
 * horarias, proveedores y auxiliares por servicio (solo cantidades), por quincena, mes o trimestre. El servidor aplica el alcance del rol (Maestro_Menu facturacion / Indicadores), los filtros
 * y las reglas (src/services/indicadoresServicios.js). Clic en una unidad, operación o proveedor = filtrar por él.
 * Compara con el periodo anterior, descarga a Excel y lista los servicios con datos por revisar.
 * API: /facturacion/api/resumen/indicadores (y /revisar, /excel). Usa del index de Facturación: CONFIG, esc(),
 * facNombreQuincena(), facQuincenaDeHoy(). La pestaña la monta /js/facturacion-resumen.js.
 */
(function () {
  'use strict';

  const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  const PRIMER_ANIO = 2024;
  const GRUPOS = [
    { k: 'descargue', l: 'Descargue', color: 'var(--info)' },
    { k: 'cargue', l: 'Cargue', color: 'var(--accent)' },
    { k: 'otras', l: 'Otras actividades', color: 'var(--text-muted)' },
  ];
  const FILTROS = [
    { k: 'regional', l: 'Regional', todos: 'Todas las regionales' },
    { k: 'operacion', l: 'Operación', todos: 'Todas las operaciones' },
    { k: 'actividad', l: 'Actividad' },
    { k: 'unidad', l: 'Unidad', todos: 'Todas las unidades' },
    { k: 'proveedor', l: 'Proveedor', texto: true },
  ];
  const DIAS_SEMANA = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  // Periodos por año de cada opción de "Ver por"
  const POR_ANIO = { quincena: 24, mes: 12, trimestre: 4 };

  const st = {
    iniciado: false, carga: 0, revisar: { motivo: '', pagina: 1, carga: 0 }, data: null, periodo: 'quincena', anio: 0, n: 1,
    filtros: { regional: '', operacion: '', actividad: '', unidad: '', proveedor: '' }, orden: { col: 'servicios', dir: 'desc' },
  };

  const $ = (id) => document.getElementById(id);
  const e = (v) => esc(String(v == null ? '' : v));
  const fmt = (n) => Number(n || 0).toLocaleString('es-CO', { maximumFractionDigits: 2 });
  const entero = (n) => Math.round(Number(n) || 0).toLocaleString('es-CO');
  const plural = (n, uno, varios) => `${entero(n)} ${Number(n) === 1 ? uno : varios}`;
  const titulo = (t) => { const s = String(t || '').toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); };

  function duracion(min) {
    if (min == null) return '—';
    if (min < 60) return `${Math.round(min)} min`;
    const h = Math.floor(min / 60);
    const m = Math.round(min % 60);
    return m ? `${h} h ${m} min` : `${h} h`;
  }
  const pct = (n, d) => (d ? `${Math.round((n / d) * 100)} %` : '—');

  // ── Periodo ──────────────────────────────────────────────────────────────
  function periodoDeHoy(periodo) {
    const h = facQuincenaDeHoy();
    const n = { quincena: (h.mes - 1) * 2 + h.q, mes: h.mes, trimestre: Math.ceil(h.mes / 3) }[periodo];
    return { anio: Number(h.anio), n };
  }
  const posicion = (p) => p.anio * 100 + p.n;
  function nombrePeriodo(periodo, n) {
    if (periodo === 'quincena') return facNombreQuincena(Math.ceil(n / 2), n % 2 ? 1 : 2);
    if (periodo === 'mes') return MESES[n - 1];
    return `${MESES[(n - 1) * 3].slice(0, 3)} a ${MESES[n * 3 - 1].slice(0, 3)}`;
  }

  function fechaCorta(iso) {
    const f = new Date(`${iso}T12:00:00`);
    return `${String(f.getDate()).padStart(2, '0')}/${String(f.getMonth() + 1).padStart(2, '0')}`;
  }
  const nombreDia = (iso) => `${DIAS[new Date(`${iso}T12:00:00`).getDay()]} ${fechaCorta(iso)}`;

  // ── Estructura ───────────────────────────────────────────────────────────
  function montar() {
    $('subtab-content-res-indicadores').innerHTML = `
      <style>
        .ind-kpis { display: flex; flex-wrap: wrap; gap: 12px; margin-bottom: 16px; }
        .ind-kpis > * { flex: 1 1 200px; }
        .ind-kpi, .ind-card { background: var(--card-bg); border: 1px solid var(--border); border-radius: var(--radius-md); box-shadow: var(--shadow-sm); min-width: 0; }
        .ind-kpi { padding: 14px 16px; }
        .ind-kpi .num { font-size: 1.55rem; font-weight: 800; color: var(--text); line-height: 1.1; font-variant-numeric: tabular-nums; }
        .ind-kpi .lbl { font-size: 0.8rem; font-weight: 700; color: var(--text); margin-top: 5px; }
        .ind-kpi .sub, .ind-hint { font-size: 0.76rem; color: var(--text-muted); margin-top: 3px; }
        .ind-card { padding: 16px; margin-bottom: 16px; }
        .ind-card h3 { margin: 0; font-size: 0.95rem; font-weight: 800; color: var(--text); }
        .ind-hint { margin: 3px 0 12px; }
        .ind-cols { display: flex; align-items: flex-end; gap: 6px; height: 220px; overflow-x: auto; }
        .ind-col { flex: 1 0 40px; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; height: 100%; }
        .ind-col .tot { font-size: 0.72rem; font-weight: 700; color: var(--text); margin-bottom: 3px; font-variant-numeric: tabular-nums; }
        .ind-col .pila { width: 70%; max-width: 46px; display: flex; flex-direction: column-reverse; gap: 1px; border-radius: 4px 4px 0 0; overflow: hidden; }
        .ind-col .pila > span { display: block; width: 100%; }
        .ind-col .eje { font-size: 0.7rem; color: var(--text-muted); margin-top: 6px; white-space: nowrap; text-align: center; line-height: 1.25; }
        .ind-col { cursor: pointer; }
        .ind-col.sel .eje { color: var(--text); font-weight: 700; }
        .ind-detalle { min-height: 20px; margin-top: 10px; font-size: 0.82rem; font-weight: 600; color: var(--text); }
        .ind-leyenda { display: flex; flex-wrap: wrap; gap: 14px; font-size: 0.78rem; color: var(--text); margin-bottom: 10px; }
        .ind-leyenda i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 5px; }
        .ind-kpi .comp { font-size: 0.76rem; font-weight: 700; color: var(--text); margin-top: 6px; }
        .ind-motivos { display: flex; flex-wrap: wrap; gap: 8px; }
        .ind-motivo { padding: 7px 12px; border-radius: var(--radius-sm); border: 1px solid var(--border-strong); background: var(--card-bg); color: var(--text); font: inherit; font-size: 0.8rem; font-weight: 600; cursor: pointer; text-align: left; }
        .ind-motivo.sel { border-color: var(--accent); background: var(--accent-soft); }
        .ind-motivo:disabled { color: var(--text-muted); cursor: default; }
        .ind-pag { display: flex; justify-content: flex-end; align-items: center; gap: 10px; margin-top: 12px; font-size: 0.82rem; color: var(--text); }
        #ind-revisar-lista tbody tr { cursor: default; }
        #ind-revisar-lista a { display: inline-block; padding: 6px 0; color: var(--info); font-weight: 700; }
        .ind-dos { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; }
        .ind-barra { display: grid; grid-template-columns: 118px 1fr 104px; gap: 10px; align-items: center; padding: 6px 0; font-size: 0.82rem; color: var(--text); }
        .ind-barra .pista { height: 14px; background: var(--bg-elevated); border-radius: 4px; overflow: hidden; }
        .ind-barra .pista span { display: block; height: 100%; background: var(--info); }
        .ind-barra .val { text-align: right; font-weight: 700; font-variant-numeric: tabular-nums; }
        .ind-lista { margin: 0; display: grid; gap: 0; }
        .ind-lista div { display: flex; justify-content: space-between; gap: 12px; padding: 9px 0; border-bottom: 1px solid var(--border); font-size: 0.84rem; }
        .ind-lista div:last-child { border-bottom: 0; }
        .ind-lista dt { color: var(--text-muted); }
        .ind-lista dd { margin: 0; font-weight: 700; color: var(--text); text-align: right; font-variant-numeric: tabular-nums; }
        .ind-calor-caja { overflow-x: auto; }
        .ind-calor { border-collapse: separate; border-spacing: 2px; width: 100%; font-size: 0.74rem; }
        .ind-calor th { font-weight: 600; color: var(--text-muted); padding: 3px 4px; text-align: center; }
        .ind-calor tbody th { position: sticky; left: 0; background: var(--card-bg); text-align: left; }
        .ind-calor td { min-width: 36px; height: 30px; text-align: center; border-radius: 4px; color: var(--text); font-variant-numeric: tabular-nums; }
        @media (max-width: 1000px) { .ind-dos { grid-template-columns: minmax(0, 1fr); gap: 0; } }
        .ind-aviso { background: var(--warning-soft); border: 1px solid var(--warning); border-radius: var(--radius-sm); color: var(--text); padding: 10px 14px; font-size: 0.82rem; margin-bottom: 16px; }
        .ind-vacio { text-align: center; padding: 28px 12px; color: var(--text-muted); font-size: 0.86rem; }
        #subtab-content-res-indicadores .table-container { max-height: none !important; height: auto; }
        .ind-tabla tbody tr { cursor: pointer; }
        .ind-tabla tbody tr.sel td { background: var(--accent-soft); }
        #subtab-content-res-indicadores .ind-tabla :is(td, th) { white-space: normal; overflow-wrap: break-word; }
        .ind-tabla th.num, .ind-tabla td.num { text-align: right; }
        .ind-tabla th[data-ord] { cursor: pointer; }
        .ind-chips { display: flex; flex-wrap: wrap; gap: 8px; }
        .ind-chip { padding: 5px 12px; border-radius: 14px; font: inherit; font-size: 0.78rem; font-weight: 700; background: var(--accent-soft); color: var(--text); border: 1px solid var(--accent); cursor: pointer; }
        @media (max-width: 767px) {
          .ind-kpis > * { flex: 1 1 40%; }
          #subtab-content-res-indicadores .filtro-field select, #subtab-content-res-indicadores .filtro-field input { font-size: 16px; min-height: 44px; }
          #subtab-content-res-indicadores .fq-nav button, .ind-chip, .ind-motivo, #ind-limpiar, #ind-excel, .ind-pag button { min-height: 44px; min-width: 44px; }
        }
      </style>

      <div class="page-hd">
        <div>
          <div class="page-title">Facturación · Indicadores</div>
          <div class="page-sub">Servicios, cantidades, tiempos, horarios, proveedores y auxiliares</div>
        </div>
        <div class="fq-acciones" style="display: flex; gap: 10px; align-items: center; flex-wrap: wrap;">
          <button type="button" class="btn-reset" id="ind-excel" onclick="indExcel()">⬇ Descargar Excel</button>
          <div class="fq-nav">
            <button type="button" onclick="indMover(-1)" id="ind-ant" aria-label="Periodo anterior">‹</button>
            <span id="ind-periodo-txt" class="fq-txt"></span>
            <button type="button" onclick="indMover(1)" id="ind-sig" aria-label="Periodo siguiente">›</button>
          </div>
        </div>
      </div>

      <div class="card" style="margin-bottom: 16px; padding: 16px;">
        <div class="filtros-grid" style="grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));">
          <div class="filtro-field"><label for="ind-ver">Ver por</label>
            <select id="ind-ver" onchange="indVerPor(this.value)">
              <option value="quincena">Quincena</option><option value="mes">Mes</option><option value="trimestre">Trimestre</option>
            </select></div>
          <div class="filtro-field"><label for="ind-anio">Año</label><select id="ind-anio" onchange="indPeriodo()"></select></div>
          <div class="filtro-field"><label for="ind-n">Periodo</label><select id="ind-n" onchange="indPeriodo()"></select></div>
          ${FILTROS.map((f) => `<div class="filtro-field"><label for="ind-f-${f.k}">${f.l}</label>${f.texto
            ? `<input type="search" id="ind-f-${f.k}" list="ind-l-${f.k}" placeholder="Todos · escribe el nombre" autocomplete="off" onchange="indFiltro('${f.k}', this.value.trim())"><datalist id="ind-l-${f.k}"></datalist>`
            : `<select id="ind-f-${f.k}" onchange="indFiltro('${f.k}', this.value)"></select>`}</div>`).join('')}
        </div>
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 12px;">
          <div class="ind-chips" id="ind-chips"></div>
          <button type="button" class="btn-reset" id="ind-limpiar" onclick="indLimpiar()">↺ Limpiar filtros</button>
        </div>
      </div>

      <div id="ind-tablero">
        <div id="ind-mensaje" class="ind-vacio">Cargando indicadores…</div>
        <div id="ind-datos" style="display: none;">
          <div class="ind-kpis" id="ind-kpis"></div>
          <p class="ind-hint" id="ind-comparacion" style="margin-top: -6px;"></p>
          <div id="ind-aviso"></div>
          <div class="ind-card">
            <h3 id="ind-periodos-tit"></h3>
            <p class="ind-hint">La altura es la cantidad de servicios. Toca una columna para ver su detalle.</p>
            <div class="ind-leyenda" id="ind-leyenda"></div>
            <div class="ind-cols" id="ind-cols"></div>
            <div class="ind-detalle" id="ind-detalle" role="status"></div>
          </div>
          <div class="ind-card">
            <h3>Cantidades por unidad</h3>
            <p class="ind-hint">Cada unidad se suma por separado. Toca una fila para filtrar por ella.</p>
            <div class="table-container"><table class="data-table ind-tabla tarjetas-movil" id="ind-unidades">
              <thead><tr><th class="tt-titulo-col">Unidad</th><th class="num">Cantidad</th><th class="num">Promedio por servicio</th><th class="num">Servicios</th><th class="num">Por revisar</th></tr></thead>
              <tbody></tbody></table></div>
          </div>
          <div class="ind-dos">
            <div class="ind-card">
              <h3>Tiempo de atención</h3>
              <p class="ind-hint" id="ind-tiempos-hint"></p>
              <div id="ind-tiempos"></div>
            </div>
            <div class="ind-card">
              <h3>Auxiliares en el servicio</h3>
              <p class="ind-hint" id="ind-aux-hint"></p>
              <dl class="ind-lista" id="ind-aux"></dl>
            </div>
          </div>
          <div class="ind-card">
            <h3>Franjas horarias</h3>
            <p class="ind-hint" id="ind-franjas-hint"></p>
            <div class="ind-calor-caja"><table class="ind-calor no-densidad" id="ind-franjas"></table></div>
          </div>
          <div class="ind-card">
            <h3>Proveedores más atendidos</h3>
            <p class="ind-hint" id="ind-prov-hint"></p>
            <div class="table-container"><table class="data-table ind-tabla tarjetas-movil" id="ind-proveedores">
              <thead><tr><th class="tt-titulo-col" style="width: 32%;">Proveedor</th><th class="num">Servicios</th><th class="num">Vehículos</th><th style="width: 30%;">Cantidades</th><th class="num">Tiempo típico</th></tr></thead>
              <tbody></tbody></table></div>
          </div>
          <div class="ind-card">
            <h3>Por operación</h3>
            <p class="ind-hint">Toca una fila para filtrar por esa operación, o un encabezado para ordenar.</p>
            <div class="table-container"><table class="data-table ind-tabla tarjetas-movil" id="ind-operaciones"><thead></thead><tbody></tbody></table></div>
          </div>
          <div class="ind-card">
            <h3>Tiempos y auxiliares por operación</h3>
            <p class="ind-hint">Los porcentajes dicen en cuántos servicios está el dato. Si es bajo, no compares esa operación con las demás.</p>
            <div class="table-container"><table class="data-table ind-tabla tarjetas-movil" id="ind-op-tiempos">
              <thead><tr><th class="tt-titulo-col" style="width: 20%;">Operación</th><th class="num">Servicios</th><th class="num">Tiempo típico</th><th class="num">Promedio</th><th class="num">Con tiempo</th><th class="num">Auxiliares por servicio</th><th class="num">Personas</th><th class="num">Con auxiliares</th></tr></thead>
              <tbody></tbody></table></div>
          </div>
          <div class="ind-card" id="ind-revisar">
            <h3>Datos por revisar</h3>
            <p class="ind-hint" id="ind-revisar-hint"></p>
            <div class="ind-motivos" id="ind-motivos"></div>
            <div id="ind-revisar-caja" style="display: none; margin-top: 14px;">
              <div class="table-container"><table class="data-table ind-tabla tarjetas-movil" id="ind-revisar-lista">
                <thead><tr><th class="tt-titulo-col" style="width: 16%;">Operación</th><th style="width: 9%;">Recibo</th><th style="width: 18%;">Horario</th><th style="width: 13%;">Actividad</th><th class="num" style="width: 12%;">Cantidad</th><th style="width: 10%;">Placa</th><th>Registró</th><th class="tt-acciones" style="width: 9%;">Servicio</th></tr></thead>
                <tbody></tbody></table></div>
              <div class="ind-pag" id="ind-revisar-pag"></div>
            </div>
          </div>
        </div>
      </div>`;
    if (window.TablaTarjetas) ['ind-unidades', 'ind-operaciones', 'ind-proveedores', 'ind-op-tiempos', 'ind-revisar-lista'].forEach((id) => TablaTarjetas.registrar($(id)));
    $('ind-operaciones').addEventListener('click', (ev) => {
      const th = ev.target.closest('th[data-ord]');
      if (th) return ordenar(th.dataset.ord);
      const tr = ev.target.closest('tr[data-valor]');
      if (tr) indFiltro('operacion', st.filtros.operacion === tr.dataset.valor ? '' : tr.dataset.valor);
    });
    // Clic en una fila = filtrar; otro clic en la misma quita el filtro
    [['ind-unidades', 'unidad'], ['ind-proveedores', 'proveedor'], ['ind-op-tiempos', 'operacion']].forEach(([id, clave]) => {
      $(id).addEventListener('click', (ev) => {
        const tr = ev.target.closest('tr[data-valor]');
        if (tr) indFiltro(clave, st.filtros[clave] === tr.dataset.valor ? '' : tr.dataset.valor);
      });
    });
    $('ind-cols').addEventListener('click', (ev) => {
      const col = ev.target.closest('.ind-col');
      if (!col) return;
      $('ind-cols').querySelectorAll('.sel').forEach((c) => c.classList.remove('sel'));
      col.classList.add('sel');
      $('ind-detalle').textContent = col.dataset.detalle;
    });
    $('ind-motivos').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-motivo]');
      if (b) verMotivo(b.dataset.motivo);
    });
    $('ind-chips').addEventListener('click', (ev) => {
      const chip = ev.target.closest('[data-filtro]');
      if (chip) indFiltro(chip.dataset.filtro, '');
    });
  }

  function pintarPeriodo() {
    const hoy = periodoDeHoy(st.periodo);
    if (posicion(st) > posicion(hoy)) Object.assign(st, hoy);
    const anios = [];
    for (let a = hoy.anio; a >= PRIMER_ANIO; a--) anios.push(a);
    $('ind-ver').value = st.periodo;
    $('ind-anio').innerHTML = anios.map((a) => `<option value="${a}">${a}</option>`).join('');
    $('ind-anio').value = String(st.anio);
    const hasta = st.anio === hoy.anio ? hoy.n : POR_ANIO[st.periodo];
    let ops = '';
    for (let n = hasta; n >= 1; n--) ops += `<option value="${n}">${e(nombrePeriodo(st.periodo, n))}</option>`;
    $('ind-n').innerHTML = ops;
    $('ind-n').value = String(st.n);
    $('ind-periodo-txt').textContent = `${nombrePeriodo(st.periodo, st.n)} · ${st.anio}`;
    $('ind-sig').disabled = posicion(st) >= posicion(hoy);
    $('ind-ant').disabled = st.anio === PRIMER_ANIO && st.n === 1;
  }

  // ── Datos ────────────────────────────────────────────────────────────────
  const parametros = (extra) => new URLSearchParams({
    usuario: CONFIG.usuario, periodo: st.periodo, anio: st.anio,
    valor: st.periodo === 'quincena' ? nombrePeriodo('quincena', st.n) : st.n, ...st.filtros, ...extra,
  });
  function cargar() {
    pintarPeriodo();
    return window.CargaSuave ? CargaSuave.envolver($('ind-tablero'), _cargar, 'Cargando indicadores…') : _cargar();
  }
  async function _cargar() {
    const carga = ++st.carga;
    try {
      const res = await fetch(`/facturacion/api/resumen/indicadores?${parametros()}`);
      const data = await res.json();
      if (carga !== st.carga) return; // llegó otra consulta más reciente
      if (!res.ok) throw new Error(data.error || 'No se pudieron cargar los indicadores');
      st.data = data;
      pintar();
    } catch (err) {
      if (carga !== st.carga) return;
      $('ind-datos').style.display = 'none';
      $('ind-mensaje').style.display = '';
      $('ind-mensaje').innerHTML = `<span style="color: var(--danger);">${e(err.message)}</span>`;
    }
  }

  // ── Pintar ───────────────────────────────────────────────────────────────
  const textoDefecto = () => (st.data.actividadesDefecto.length ? st.data.actividadesDefecto.map(titulo).join(' y ') : 'Todas las actividades');

  function pintarFiltros() {
    FILTROS.forEach((f) => {
      const lista = st.data.opciones[f.k].slice();
      const actual = st.filtros[f.k];
      if (f.texto) {
        $(`ind-l-${f.k}`).innerHTML = lista.map((o) => `<option value="${e(o.valor)}"></option>`).join('');
        $(`ind-f-${f.k}`).value = actual;
        return;
      }
      if (actual && actual !== 'todas' && !lista.some((o) => o.valor === actual)) lista.push({ valor: actual, n: 0 });
      const fijas = f.k === 'actividad'
        ? `<option value="">${e(textoDefecto())}</option>${st.data.actividadesDefecto.length ? '<option value="todas">Todas las actividades</option>' : ''}`
        : `<option value="">${f.todos}</option>`;
      const sel = $(`ind-f-${f.k}`);
      sel.innerHTML = fijas + lista.map((o) => `<option value="${e(o.valor)}">${e(o.valor)} (${entero(o.n)})</option>`).join('');
      sel.value = actual;
    });
    $('ind-chips').innerHTML = FILTROS.filter((f) => st.filtros[f.k]).map((f) => `
      <button type="button" class="ind-chip" data-filtro="${f.k}" title="Quitar filtro">${f.l}: ${e(st.filtros[f.k] === 'todas' ? 'Todas' : st.filtros[f.k])} ✕</button>`).join('');
  }

  function pintar() {
    pintarFiltros();
    const { total } = st.data;
    $('ind-mensaje').style.display = total.servicios ? 'none' : '';
    $('ind-datos').style.display = total.servicios ? '' : 'none';
    if (!total.servicios) { $('ind-mensaje').textContent = 'No hay servicios en este periodo con estos filtros.'; return; }
    pintarKpis(total);
    pintarAviso(total);
    pintarColumnas();
    pintarUnidades();
    pintarTiempos();
    pintarAuxiliares();
    pintarFranjas();
    pintarProveedores();
    pintarOperaciones();
    pintarOperacionesTiempos();
    pintarRevisar();
  }

  // ── Comparación con el periodo anterior ──────────────────────────────────
  function cambio(actual, anterior, tipo) {
    if (actual == null || anterior == null || (tipo !== 'minutos' && tipo !== 'unidades' && !anterior)) return '';
    const dif = actual - anterior;
    const texto = { minutos: duracion(Math.abs(dif)), unidades: fmt(Math.abs(dif)) }[tipo] || `${fmt(Math.round(Math.abs(dif / anterior) * 1000) / 10)} %`;
    if (Math.abs(dif) < 0.005) return '<div class="comp">Igual que antes</div>';
    return `<div class="comp">${dif > 0 ? '▲' : '▼'} ${texto} ${dif > 0 ? 'más' : 'menos'}</div>`;
  }

  function pintarComparacion() {
    const c = st.data.comparacion;
    const f = (iso) => `${fechaCorta(iso)}/${iso.slice(0, 4)}`;
    $('ind-comparacion').textContent = c
      ? `▲▼ comparan con el periodo anterior: ${f(c.desde)} a ${f(c.hastaDia)}.${c.parcial ? ' Como este periodo va en curso, se toman los mismos días.' : ''}`
      : 'No hay servicios en el periodo anterior para comparar.';
  }

  // ── Datos por revisar ────────────────────────────────────────────────────
  function pintarRevisar() {
    const r = st.data.revisar;
    const { servicios } = st.data.total;
    $('ind-revisar-hint').textContent = r.servicios
      ? `${plural(r.servicios, 'servicio tiene', 'servicios tienen')} algún dato por revisar (${pct(r.servicios, servicios)}). Un servicio puede tener varios motivos. Toca un motivo para ver la lista y abrir cada servicio.`
      : 'Ningún servicio tiene datos por revisar con estos filtros.';
    if (!r.motivos.some((m) => m.clave === st.revisar.motivo && m.servicios)) st.revisar.motivo = '';
    pintarMotivos();
    $('ind-revisar-caja').style.display = 'none';
    if (st.revisar.motivo) cargarRevisar(1);
  }

  function pintarMotivos() {
    $('ind-motivos').innerHTML = st.data.revisar.motivos.map((m) => `
      <button type="button" class="ind-motivo ${st.revisar.motivo === m.clave ? 'sel' : ''}" data-motivo="${m.clave}" aria-pressed="${st.revisar.motivo === m.clave}" ${m.servicios ? '' : 'disabled'}>${e(m.etiqueta)}: <strong>${entero(m.servicios)}</strong></button>`).join('');
  }

  function verMotivo(motivo) {
    const abrir = st.revisar.motivo !== motivo;
    st.revisar.motivo = abrir ? motivo : '';
    st.revisar.carga += 1;
    pintarMotivos();
    if (abrir) cargarRevisar(1);
    else $('ind-revisar-caja').style.display = 'none';
  }

  function cargarRevisar(pagina) {
    const caja = $('ind-revisar-caja');
    caja.style.display = '';
    return window.CargaSuave ? CargaSuave.envolver(caja, () => _cargarRevisar(pagina), 'Cargando servicios…') : _cargarRevisar(pagina);
  }
  // '26/11/2026 12:39 a 14:54'; con la fecha final si terminó otro día
  function horario({ horaInicio, horaFinal }) {
    const partes = (t) => { const [d, h] = String(t || '').split(' '); return d ? { d: d.split('-').reverse().join('/'), h } : null; };
    const [a, b] = [partes(horaInicio), partes(horaFinal)];
    return e(`${a ? `${a.d} ${a.h}` : '—'} a ${!b ? '—' : a && a.d === b.d ? b.h : `${b.d} ${b.h}`}`);
  }
  async function _cargarRevisar(pagina) {
    const carga = ++st.revisar.carga;
    const cuerpo = $('ind-revisar-lista').tBodies[0];
    try {
      const res = await fetch(`/facturacion/api/resumen/indicadores/revisar?${parametros({ motivo: st.revisar.motivo, pagina })}`);
      const d = await res.json();
      if (carga !== st.revisar.carga) return;
      if (!res.ok) throw new Error(d.error || 'No se pudo cargar la lista');
      cuerpo.innerHTML = d.filas.map((f) => `
        <tr><td><strong>${e(f.operacion)}</strong></td><td>${e(f.recibo) || '—'}</td><td>${horario(f)}</td><td>${e(f.actividad)}</td>
          <td class="num">${fmt(f.cantidad)} ${e(f.unidad.toLowerCase())}</td><td>${e(f.placa) || '—'}</td><td>${e(f.usuario) || '—'}</td>
          <td><a href="/facturacion?tab=servicios&idservicio=${encodeURIComponent(f.id)}" target="_blank" rel="noopener">Abrir ↗</a></td></tr>`).join('');
      $('ind-revisar-pag').innerHTML = d.paginas > 1 ? `
        <button type="button" class="btn-reset" onclick="indRevisarPagina(${d.pagina - 1})" ${d.pagina <= 1 ? 'disabled' : ''}>‹ Anterior</button>
        <span>Página ${entero(d.pagina)} de ${entero(d.paginas)}</span>
        <button type="button" class="btn-reset" onclick="indRevisarPagina(${d.pagina + 1})" ${d.pagina >= d.paginas ? 'disabled' : ''}>Siguiente ›</button>` : '';
    } catch (err) {
      if (carga !== st.revisar.carga) return;
      cuerpo.innerHTML = `<tr><td colspan="8" class="ind-vacio" style="color: var(--danger);">${e(err.message)}</td></tr>`;
      $('ind-revisar-pag').innerHTML = '';
    }
  }
  window.indRevisarPagina = (n) => cargarRevisar(n);

  // ── Descarga a Excel ─────────────────────────────────────────────────────
  window.indExcel = async () => {
    const btn = $('ind-excel');
    if (btn.disabled) return;
    const texto = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Generando…';
    try {
      const res = await fetch(`/facturacion/api/resumen/indicadores/excel?${parametros()}`);
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'No se pudo generar el Excel');
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = (/filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '') || [])[1] || 'Indicadores.xlsx';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (err) {
      alert(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = texto;
    }
  };

  function pintarKpis(t) {
    const ant = (st.data.comparacion || {}).valores || {};
    const kpi = (num, lbl, sub, comp = '') => `<div class="ind-kpi"><div class="num">${num}</div><div class="lbl">${lbl}</div><div class="sub">${sub}</div>${comp}</div>`;
    pintarComparacion();
    const parte = (n) => `${Math.round((n / t.servicios) * 100)} % de los servicios`;
    $('ind-kpis').innerHTML = [
      kpi(entero(t.servicios), 'Servicios', `En ${plural(t.operaciones, 'operación', 'operaciones')}`, cambio(t.servicios, ant.servicios)),
      kpi(entero(t.vehiculos), 'Vehículos', t.sinPlaca ? `Sin contar ${plural(t.sinPlaca, 'servicio', 'servicios')} sin placa` : 'Una placa por operación y día', cambio(t.vehiculos, ant.vehiculos)),
      ...GRUPOS.filter((g) => t[g.k]).map((g) => kpi(entero(t[g.k]), g.l, parte(t[g.k]), cambio(t[g.k], ant[g.k]))),
      kpi(duracion(st.data.tiempos.mediana), 'Tiempo típico', st.data.tiempos.conTiempo
        ? `Promedio: ${duracion(st.data.tiempos.promedio)}` : 'Sin horas confiables', cambio(st.data.tiempos.mediana, ant.tiempoTipico, 'minutos')),
      kpi(entero(st.data.proveedores.distintos), 'Proveedores', `Dato en el ${pct(st.data.proveedores.conProveedor, t.servicios)} de los servicios`, cambio(st.data.proveedores.distintos, ant.proveedores)),
      kpi(st.data.auxiliares.porServicio == null ? '—' : fmt(st.data.auxiliares.porServicio), 'Auxiliares por servicio', `Dato en el ${pct(st.data.auxiliares.conAuxiliares, t.servicios)} de los servicios`, cambio(st.data.auxiliares.porServicio, ant.auxiliaresPorServicio, 'unidades')),
    ].join('');
  }

  function pintarTiempos() {
    const t = st.data.tiempos;
    const { servicios } = st.data.total;
    $('ind-tiempos-hint').textContent = `De Hora Inicio a Hora Final, en ${entero(t.conTiempo)} de ${plural(servicios, 'servicio', 'servicios')} (${pct(t.conTiempo, servicios)}). `
      + `No entran los que empiezan a las 00:00 exactas ni los que duran menos de ${fmt(t.minutosMin)} minutos o más de ${duracion(t.minutosMax).replace(/ h$/, ' horas')}.`;
    if (!t.conTiempo) { $('ind-tiempos').innerHTML = '<div class="ind-vacio">No hay horas confiables en este periodo.</div>'; return; }
    const max = Math.max(1, ...t.rangos.map((r) => r.servicios));
    const linea = (nombre, x) => (x.conTiempo ? `<div><dt>${nombre}</dt><dd>${duracion(x.mediana)} · promedio ${duracion(x.promedio)}</dd></div>` : '');
    $('ind-tiempos').innerHTML = t.rangos.map((r) => `
      <div class="ind-barra"><span>${r.rango}</span><div class="pista"><span style="width: ${(r.servicios / max) * 100}%;"></span></div>
        <span class="val">${entero(r.servicios)} · ${pct(r.servicios, t.conTiempo)}</span></div>`).join('')
      + `<dl class="ind-lista" style="margin-top: 8px;">${linea('Descargue, tiempo típico', t.descargue)}${linea('Cargue, tiempo típico', t.cargue)}</dl>
        <p class="ind-hint" style="margin-bottom: 0;">Tiempo típico: la mitad de los servicios dura menos y la otra mitad, más.</p>`;
  }

  function pintarAuxiliares() {
    const a = st.data.auxiliares;
    const { servicios } = st.data.total;
    $('ind-aux-hint').textContent = `Calculado sobre los ${entero(a.conAuxiliares)} servicios que tienen auxiliares registrados (${pct(a.conAuxiliares, servicios)} del total).`;
    const fila = (n, v) => `<div><dt>${n}</dt><dd>${v}</dd></div>`;
    $('ind-aux').innerHTML = a.conAuxiliares ? [
      fila('Auxiliares por servicio, en promedio', fmt(a.porServicio)),
      fila('Personas distintas', entero(a.personas)),
      fila('Participaciones (persona por servicio)', entero(a.participaciones)),
      fila('Servicios sin auxiliares registrados', entero(servicios - a.conAuxiliares)),
    ].join('') : '<div class="ind-vacio">No hay auxiliares registrados en este periodo.</div>';
  }

  function pintarFranjas() {
    const { conHora, dias } = st.data.franjas;
    const porHora = Array.from({ length: 24 }, (_, h) => dias.reduce((s, d) => s + d[h], 0));
    const tabla = $('ind-franjas');
    if (!conHora) {
      $('ind-franjas-hint').textContent = 'Servicios según su Hora Inicio.';
      tabla.innerHTML = '<tbody><tr><td class="ind-vacio">No hay horas confiables en este periodo.</td></tr></tbody>';
      return;
    }
    const pico = porHora.indexOf(Math.max(...porHora));
    $('ind-franjas-hint').textContent = `Hora con más servicios: ${pico}:00 a ${pico + 1}:00, con ${entero(porHora[pico])} (${pct(porHora[pico], conHora)}). `
      + `Se cuentan ${entero(conHora)} servicios con hora real, según su Hora Inicio.`;
    const max = Math.max(1, ...dias.flat());
    const horas = porHora.map((n, h) => h).filter((h) => porHora[h]);
    const visibles = Array.from({ length: horas[horas.length - 1] - horas[0] + 1 }, (_, i) => horas[0] + i);
    tabla.innerHTML = `<thead><tr><th></th>${visibles.map((h) => `<th>${h} h</th>`).join('')}</tr></thead>
      <tbody>${dias.map((d, i) => `<tr><th>${DIAS_SEMANA[i]}</th>${visibles.map((h) => `<td title="${DIAS_SEMANA[i]} ${h}:00 a ${h + 1}:00 · ${plural(d[h], 'servicio', 'servicios')}" style="background: ${d[h]
        ? `color-mix(in srgb, var(--accent) ${Math.round(8 + (d[h] / max) * 52)}%, var(--card-bg))` : 'var(--bg-elevated)'};">${d[h] ? entero(d[h]) : ''}</td>`).join('')}</tr>`).join('')}</tbody>`;
  }

  const textoCantidades = (us) => us.slice(0, 3).map((u) => `${fmt(u.cantidad)} ${e(u.unidad.toLowerCase())}`).join(' · ')
    + (us.length > 3 ? ` · y ${us.length - 3} más` : '');

  function pintarProveedores() {
    const p = st.data.proveedores;
    $('ind-prov-hint').textContent = `${plural(p.distintos, 'proveedor', 'proveedores')} en total${p.distintos > p.lista.length ? `; se muestran los ${p.lista.length} con más servicios` : ''}. `
      + `El ${pct(p.conProveedor, st.data.total.servicios)} de los servicios tiene proveedor. Toca una fila para filtrar por él.`;
    $('ind-proveedores').tBodies[0].innerHTML = p.lista.length ? p.lista.map((f) => `
      <tr data-valor="${e(f.proveedor)}" class="${st.filtros.proveedor === f.proveedor ? 'sel' : ''}">
        <td><strong>${e(f.proveedor)}</strong></td><td class="num"><strong>${entero(f.servicios)}</strong></td><td class="num">${entero(f.vehiculos)}</td>
        <td>${textoCantidades(f.unidades)}</td><td class="num">${duracion(f.mediana)}</td>
      </tr>`).join('') : '<tr><td colspan="5" class="ind-vacio">Ningún servicio tiene proveedor con estos filtros.</td></tr>';
  }

  function pintarOperacionesTiempos() {
    $('ind-op-tiempos').tBodies[0].innerHTML = st.data.operaciones.map((f) => `
      <tr data-valor="${e(f.operacion)}" class="${st.filtros.operacion === f.operacion ? 'sel' : ''}">
        <td><strong>${e(f.operacion)}</strong></td><td class="num">${entero(f.servicios)}</td>
        <td class="num"><strong>${duracion(f.mediana)}</strong></td><td class="num">${duracion(f.promedio)}</td><td class="num">${pct(f.conTiempo, f.servicios)}</td>
        <td class="num"><strong>${f.porServicio == null ? '—' : fmt(f.porServicio)}</strong></td><td class="num">${f.personas ? entero(f.personas) : '—'}</td><td class="num">${pct(f.conAuxiliares, f.servicios)}</td>
      </tr>`).join('');
  }

  function pintarAviso(t) {
    const topes = Object.entries(st.data.maximos).map(([u, n]) => `${u}: ${fmt(n)}`).join(', ');
    $('ind-aviso').innerHTML = t.porRevisar
      ? `<div class="ind-aviso"><strong>${plural(t.porRevisar, 'servicio por revisar', 'servicios por revisar')}.</strong> Su cantidad pasa del tope (${e(topes)}) y no se suma en las cantidades. Sí cuentan como servicios.</div>`
      : '';
  }

  function pintarColumnas() {
    const { periodos, porSemana, total } = st.data;
    $('ind-periodos-tit').textContent = porSemana ? 'Servicios por semana' : 'Servicios por día';
    const grupos = GRUPOS.filter((g) => total[g.k]);
    $('ind-leyenda').innerHTML = grupos.map((g) => `<span><i style="background: ${g.color};"></i>${g.l}</span>`).join('');
    const max = Math.max(1, ...periodos.map((p) => p.servicios));
    $('ind-detalle').textContent = '';
    $('ind-cols').innerHTML = periodos.map((p) => {
      const nombre = porSemana ? `Semana del ${fechaCorta(p.dia)}` : nombreDia(p.dia);
      const detalle = [nombre, plural(p.servicios, 'servicio', 'servicios'), plural(p.vehiculos, 'vehículo', 'vehículos'),
        ...grupos.filter((g) => p[g.k]).map((g) => `${g.l}: ${entero(p[g.k])}`)].join('\n');
      const alto = Math.max(3, Math.round((p.servicios / max) * 160));
      return `<div class="ind-col" title="${e(detalle)}" data-detalle="${e(detalle.replace(/\n/g, ' · '))}">
        <span class="tot">${entero(p.servicios)}</span>
        <div class="pila" style="height: ${alto}px;">${grupos.filter((g) => p[g.k]).map((g) => `<span style="background: ${g.color}; flex: ${p[g.k]} 0 0;"></span>`).join('')}</div>
        <span class="eje">${porSemana ? fechaCorta(p.dia) : nombreDia(p.dia).replace(' ', '<br>')}</span>
      </div>`;
    }).join('');
  }

  const celdaRevisar = (n) => (n ? `<strong style="color: var(--warning-dark);">${entero(n)}</strong>` : '—');

  function pintarUnidades() {
    $('ind-unidades').tBodies[0].innerHTML = st.data.unidades.map((u) => `
      <tr data-valor="${e(u.unidad)}" class="${st.filtros.unidad === u.unidad ? 'sel' : ''}">
        <td><strong>${e(u.unidad)}</strong></td>
        <td class="num"><strong>${fmt(u.cantidad)}</strong></td>
        <td class="num">${u.promedio == null ? '—' : fmt(u.promedio)}</td>
        <td class="num">${entero(u.servicios)}</td>
        <td class="num">${celdaRevisar(u.porRevisar)}</td>
      </tr>`).join('');
    if (window.TablaTarjetas) TablaTarjetas.etiquetar($('ind-unidades'));
  }

  function columnasOperacion() {
    const { total } = st.data;
    return [
      { k: 'operacion', l: 'Operación' }, { k: 'regional', l: 'Regional' },
      { k: 'servicios', l: 'Servicios', num: true }, { k: 'vehiculos', l: 'Vehículos', num: true },
      ...GRUPOS.filter((g) => total[g.k]).map((g) => ({ k: g.k, l: g.l, num: true })),
      { k: 'unidades', l: 'Cantidades', fijo: true }, { k: 'porRevisar', l: 'Por revisar', num: true },
    ];
  }

  const ANCHOS = { operacion: '18%', regional: '14%', unidades: '22%' };
  function pintarOperaciones() {
    const cols = columnasOperacion();
    if (!cols.some((c) => c.k === st.orden.col)) st.orden = { col: 'servicios', dir: 'desc' };
    const { col, dir } = st.orden;
    const signo = dir === 'asc' ? 1 : -1;
    const filas = st.data.operaciones.slice().sort((a, b) => signo * (typeof a[col] === 'number'
      ? a[col] - b[col] : String(a[col]).localeCompare(String(b[col]), 'es')));
    const tabla = $('ind-operaciones');
    tabla.tHead.innerHTML = `<tr>${cols.map((c) => `<th class="${c.num ? 'num' : ''}${c.k === 'operacion' ? ' tt-titulo-col' : ''}" data-label="${c.l}" ${ANCHOS[c.k] ? `style="width: ${ANCHOS[c.k]};"` : ''} ${c.fijo ? '' : `data-ord="${c.k}"`}>${c.l}${c.k === col ? (dir === 'asc' ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr>`;
    tabla.tBodies[0].innerHTML = filas.map((f) => `
      <tr data-valor="${e(f.operacion)}" class="${st.filtros.operacion === f.operacion ? 'sel' : ''}">${cols.map((c) => {
        if (c.k === 'operacion') return `<td><strong>${e(f.operacion)}</strong></td>`;
        if (c.k === 'unidades') return `<td>${textoCantidades(f.unidades)}</td>`;
        if (c.k === 'porRevisar') return `<td class="num">${celdaRevisar(f.porRevisar)}</td>`;
        return c.num ? `<td class="num">${entero(f[c.k])}</td>` : `<td>${e(f[c.k])}</td>`;
      }).join('')}</tr>`).join('');
    if (window.TablaTarjetas) TablaTarjetas.etiquetar(tabla);
  }

  function ordenar(col) {
    st.orden = st.orden.col === col
      ? { col, dir: st.orden.dir === 'asc' ? 'desc' : 'asc' }
      : { col, dir: ['operacion', 'regional'].includes(col) ? 'asc' : 'desc' };
    pintarOperaciones();
  }

  // ── Acciones (onclick / onchange) ────────────────────────────────────────
  function indFiltro(clave, valor) {
    st.filtros[clave] = valor;
    // Otra regional: la operación escogida puede no ser de ella
    if (clave === 'regional') st.filtros.operacion = '';
    cargar();
  }
  window.indFiltro = indFiltro;
  window.indVerPor = (periodo) => { st.periodo = periodo; Object.assign(st, periodoDeHoy(periodo)); cargar(); };
  window.indPeriodo = () => {
    st.anio = Number($('ind-anio').value);
    st.n = Number($('ind-n').value) || 1;
    cargar();
  };
  window.indMover = (delta) => {
    st.n += delta;
    if (st.n < 1) { st.anio -= 1; st.n = POR_ANIO[st.periodo]; }
    if (st.n > POR_ANIO[st.periodo]) { st.anio += 1; st.n = 1; }
    cargar();
  };
  window.indLimpiar = () => { Object.keys(st.filtros).forEach((k) => { st.filtros[k] = ''; }); cargar(); };

  window.inicializarIndicadoresFacturacion = function () {
    if (st.iniciado) return;
    st.iniciado = true;
    Object.assign(st, periodoDeHoy(st.periodo));
    montar();
    cargar();
  };
})();
