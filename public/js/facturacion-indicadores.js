/* Facturación › Resumen › Indicadores
 * Servicios y vehículos cargados o descargados y cantidades por unidad de medida, por quincena, mes o
 * trimestre. El servidor aplica el alcance del rol (Maestro_Menu facturacion / Indicadores), los filtros
 * y las reglas (src/services/indicadoresServicios.js). Clic en una unidad u operación = filtrar por ella.
 * API: /facturacion/api/resumen/indicadores. Usa del index de Facturación: CONFIG, esc(),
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
  ];
  // Periodos por año de cada opción de "Ver por"
  const POR_ANIO = { quincena: 24, mes: 12, trimestre: 4 };

  const st = {
    iniciado: false, carga: 0, data: null, periodo: 'quincena', anio: 0, n: 1,
    filtros: { regional: '', operacion: '', actividad: '', unidad: '' }, orden: { col: 'servicios', dir: 'desc' },
  };

  const $ = (id) => document.getElementById(id);
  const e = (v) => esc(String(v == null ? '' : v));
  const fmt = (n) => Number(n || 0).toLocaleString('es-CO', { maximumFractionDigits: 2 });
  const entero = (n) => Math.round(Number(n) || 0).toLocaleString('es-CO');
  const plural = (n, uno, varios) => `${entero(n)} ${Number(n) === 1 ? uno : varios}`;
  const titulo = (t) => { const s = String(t || '').toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); };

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
        .ind-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-bottom: 16px; }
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
        .ind-aviso { background: var(--warning-soft); border: 1px solid var(--warning); border-radius: var(--radius-sm); color: var(--text); padding: 10px 14px; font-size: 0.82rem; margin-bottom: 16px; }
        .ind-vacio { text-align: center; padding: 28px 12px; color: var(--text-muted); font-size: 0.86rem; }
        #subtab-content-res-indicadores .table-container { max-height: none !important; height: auto; }
        .ind-tabla tbody tr { cursor: pointer; }
        .ind-tabla tbody tr.sel td { background: var(--accent-soft); }
        .ind-tabla th.num, .ind-tabla td.num { text-align: right; }
        .ind-tabla th[data-ord] { cursor: pointer; }
        .ind-chips { display: flex; flex-wrap: wrap; gap: 8px; }
        .ind-chip { padding: 5px 12px; border-radius: 14px; font: inherit; font-size: 0.78rem; font-weight: 700; background: var(--accent-soft); color: var(--text); border: 1px solid var(--accent); cursor: pointer; }
        @media (max-width: 767px) {
          .ind-kpis { grid-template-columns: 1fr 1fr; }
          #subtab-content-res-indicadores .filtro-field select { font-size: 16px; min-height: 44px; }
          #subtab-content-res-indicadores .fq-nav button, .ind-chip, #ind-limpiar { min-height: 44px; min-width: 44px; }
        }
      </style>

      <div class="page-hd">
        <div>
          <div class="page-title">Facturación · Indicadores</div>
          <div class="page-sub">Servicios, vehículos y cantidades cargadas o descargadas</div>
        </div>
        <div class="fq-acciones">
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
          ${FILTROS.map((f) => `<div class="filtro-field"><label for="ind-f-${f.k}">${f.l}</label><select id="ind-f-${f.k}" onchange="indFiltro('${f.k}', this.value)"></select></div>`).join('')}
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
          <div class="ind-card">
            <h3>Por operación</h3>
            <p class="ind-hint">Toca una fila para filtrar por esa operación, o un encabezado para ordenar.</p>
            <div class="table-container"><table class="data-table ind-tabla tarjetas-movil" id="ind-operaciones"><thead></thead><tbody></tbody></table></div>
          </div>
        </div>
      </div>`;
    if (window.TablaTarjetas) ['ind-unidades', 'ind-operaciones'].forEach((id) => TablaTarjetas.registrar($(id)));
    $('ind-operaciones').addEventListener('click', (ev) => {
      const th = ev.target.closest('th[data-ord]');
      if (th) return ordenar(th.dataset.ord);
      const tr = ev.target.closest('tr[data-valor]');
      if (tr) indFiltro('operacion', st.filtros.operacion === tr.dataset.valor ? '' : tr.dataset.valor);
    });
    $('ind-unidades').addEventListener('click', (ev) => {
      const tr = ev.target.closest('tr[data-valor]');
      if (tr) indFiltro('unidad', st.filtros.unidad === tr.dataset.valor ? '' : tr.dataset.valor);
    });
    $('ind-cols').addEventListener('click', (ev) => {
      const col = ev.target.closest('.ind-col');
      if (!col) return;
      $('ind-cols').querySelectorAll('.sel').forEach((c) => c.classList.remove('sel'));
      col.classList.add('sel');
      $('ind-detalle').textContent = col.dataset.detalle;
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
  function cargar() {
    pintarPeriodo();
    return window.CargaSuave ? CargaSuave.envolver($('ind-tablero'), _cargar, 'Cargando indicadores…') : _cargar();
  }
  async function _cargar() {
    const carga = ++st.carga;
    try {
      const params = new URLSearchParams({
        usuario: CONFIG.usuario, periodo: st.periodo, anio: st.anio,
        valor: st.periodo === 'quincena' ? nombrePeriodo('quincena', st.n) : st.n, ...st.filtros,
      });
      const res = await fetch(`/facturacion/api/resumen/indicadores?${params}`);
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
    pintarOperaciones();
  }

  function pintarKpis(t) {
    const kpi = (num, lbl, sub) => `<div class="ind-kpi"><div class="num">${num}</div><div class="lbl">${lbl}</div><div class="sub">${sub}</div></div>`;
    const parte = (n) => `${Math.round((n / t.servicios) * 100)} % de los servicios`;
    $('ind-kpis').innerHTML = [
      kpi(entero(t.servicios), 'Servicios', `En ${plural(t.operaciones, 'operación', 'operaciones')}`),
      kpi(entero(t.vehiculos), 'Vehículos', t.sinPlaca ? `Sin contar ${plural(t.sinPlaca, 'servicio', 'servicios')} sin placa` : 'Una placa por operación y día'),
      ...GRUPOS.filter((g) => t[g.k]).map((g) => kpi(entero(t[g.k]), g.l, parte(t[g.k]))),
    ].join('');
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

  function pintarOperaciones() {
    const cols = columnasOperacion();
    if (!cols.some((c) => c.k === st.orden.col)) st.orden = { col: 'servicios', dir: 'desc' };
    const { col, dir } = st.orden;
    const signo = dir === 'asc' ? 1 : -1;
    const filas = st.data.operaciones.slice().sort((a, b) => signo * (typeof a[col] === 'number'
      ? a[col] - b[col] : String(a[col]).localeCompare(String(b[col]), 'es')));
    const cantidades = (us) => us.slice(0, 3).map((u) => `${fmt(u.cantidad)} ${e(u.unidad.toLowerCase())}`).join(' · ')
      + (us.length > 3 ? ` · y ${us.length - 3} más` : '');
    const tabla = $('ind-operaciones');
    tabla.tHead.innerHTML = `<tr>${cols.map((c) => `<th class="${c.num ? 'num' : ''}${c.k === 'operacion' ? ' tt-titulo-col' : ''}" data-label="${c.l}" ${c.fijo ? '' : `data-ord="${c.k}"`}>${c.l}${c.k === col ? (dir === 'asc' ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr>`;
    tabla.tBodies[0].innerHTML = filas.map((f) => `
      <tr data-valor="${e(f.operacion)}" class="${st.filtros.operacion === f.operacion ? 'sel' : ''}">${cols.map((c) => {
        if (c.k === 'operacion') return `<td><strong>${e(f.operacion)}</strong></td>`;
        if (c.k === 'unidades') return `<td>${cantidades(f.unidades)}</td>`;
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
