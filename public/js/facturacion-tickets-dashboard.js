/* Facturación › Tickets › Dashboard
 * Resumen visual por mes de los tickets del módulo Servicios: estados, tiempos de respuesta,
 * calificaciones, motivos, regionales y operaciones. Alcance por rol: Maestro_Menu facturacion / Tickets
 * (las mismas operaciones de la tabla de Tickets).
 * El servidor trae los tickets agrupados (mes, regional, operación, motivo, estado, calificación) para el
 * rango de meses escogido; los demás filtros se cruzan aquí. Clic en una barra o fila = filtrar por ella.
 * API: /facturacion/api/tickets/dashboard. Usa del index de Facturación: CONFIG, esc().
 */
(function () {
  'use strict';

  const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  const MESES_LARGOS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  const ESTADOS = [
    { k: 'Resuelto', color: 'var(--success)' },
    { k: 'Rechazado', color: 'var(--danger)' },
    { k: 'En Proceso', color: 'var(--info)' },
  ];
  const CALIFICACIONES = [
    { k: '5 estrellas', color: 'var(--success)' },
    { k: '4 estrellas', color: '#84cc16' },
    { k: '3 estrellas', color: 'var(--warning)' },
    { k: '2 estrellas', color: '#f97316' },
    { k: '1 estrella', color: 'var(--danger)' },
    { k: 'Por calificar', color: 'var(--info)' },
    { k: 'Sin calificación', color: 'var(--border-strong)' },
  ];
  const FILTROS = [
    { id: 'tkd-regional', k: 'regional', l: 'Regional', todos: 'Todas las regionales' },
    { id: 'tkd-operacion', k: 'operacion', l: 'Operación', todos: 'Todas las operaciones' },
    { id: 'tkd-motivo', k: 'motivo', l: 'Motivo', todos: 'Todos los motivos' },
    { id: 'tkd-estado', k: 'estado', l: 'Estado', todos: 'Todos los estados' },
  ];

  const st = { iniciado: false, cargando: 0, grupos: [], desde: '', hasta: '', primerMes: null, ordenOp: { col: 'n', dir: 'desc' } };

  const $ = (id) => document.getElementById(id);
  const e = (v) => (typeof esc === 'function' ? esc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const fmt = (n) => Number(n || 0).toLocaleString('es-CO');
  const pct = (n, d) => (d ? Math.round((n / d) * 100) : null);
  const mesCorto = (m) => { const [y, mm] = m.split('-'); return `${MESES[Number(mm) - 1]} ${y.slice(2)}`; };
  const mesLargo = (m) => { const [y, mm] = m.split('-'); return `${MESES_LARGOS[Number(mm) - 1]} ${y}`; };
  const js = (v) => e(JSON.stringify(String(v)));

  function duracion(minutos) {
    if (minutos == null) return '—';
    const h = minutos / 60;
    if (h < 1) return `${Math.round(minutos)} min`;
    if (h < 48) return `${h.toFixed(h < 10 ? 1 : 0).replace('.', ',')} h`;
    return `${(h / 24).toFixed(1).replace('.', ',')} días`;
  }

  function mesesEntre(desde, hasta) {
    const lista = [];
    let [y, m] = desde.split('-').map(Number);
    const [hy, hm] = hasta.split('-').map(Number);
    while (y < hy || (y === hy && m <= hm)) {
      lista.push(`${y}-${String(m).padStart(2, '0')}`);
      m++; if (m > 12) { m = 1; y++; }
    }
    return lista;
  }

  // ── Estructura ───────────────────────────────────────────────────────────
  function montar() {
    const cont = $('subtab-content-tk-dashboard');
    cont.innerHTML = `
      <style>
        .tkd-grid { display: grid; gap: 16px; margin-bottom: 16px; }
        .tkd-grid.dos { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
        @media (max-width: 1000px) { .tkd-grid.dos { grid-template-columns: 1fr; } }
        .tkd-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; margin-bottom: 16px; }
        .tkd-kpi { background: var(--card-bg); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 14px 16px; box-shadow: var(--shadow-sm); }
        .tkd-kpi .num { font-size: 1.55rem; font-weight: 800; color: var(--text); line-height: 1.1; font-variant-numeric: tabular-nums; }
        .tkd-kpi .lbl { font-size: 0.74rem; font-weight: 700; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.4px; margin-top: 4px; }
        .tkd-kpi .sub { font-size: 0.74rem; color: var(--text-muted); margin-top: 3px; }
        .tkd-card { background: var(--card-bg); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 16px; box-shadow: var(--shadow-sm); min-width: 0; }
        .tkd-card h3 { margin: 0 0 4px; font-size: 0.92rem; font-weight: 800; color: var(--text); display: flex; align-items: center; gap: 6px; }
        .tkd-hint { font-size: 0.74rem; color: var(--text-muted); margin: 0 0 12px; }
        .tkd-cols { display: flex; align-items: flex-end; gap: 6px; height: 220px; padding: 18px 2px 0; overflow-x: auto; }
        .tkd-col { flex: 1 0 42px; display: flex; flex-direction: column; align-items: center; height: 100%; justify-content: flex-end; cursor: default; }
        .tkd-col .tot { font-size: 0.72rem; font-weight: 800; color: var(--text); margin-bottom: 3px; font-variant-numeric: tabular-nums; }
        .tkd-col .pila { width: 70%; max-width: 46px; display: flex; flex-direction: column-reverse; border-radius: 5px 5px 0 0; overflow: hidden; }
        .tkd-col .pila > span { display: block; width: 100%; }
        .tkd-col .pila > span + span { border-bottom: 1px solid var(--card-bg); }
        .tkd-col .eje { font-size: 0.7rem; color: var(--text-muted); margin-top: 6px; white-space: nowrap; }
        .tkd-col .est { font-size: 0.68rem; color: var(--warning-dark); height: 14px; white-space: nowrap; }
        .tkd-leyenda { display: flex; flex-wrap: wrap; gap: 12px; font-size: 0.75rem; color: var(--text-muted); margin-top: 10px; }
        .tkd-leyenda i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 5px; vertical-align: -1px; }
        .tkd-bar { display: grid; grid-template-columns: minmax(110px, 38%) 1fr 74px; gap: 10px; align-items: center; padding: 5px 4px; font-size: 0.8rem; border-radius: 6px; }
        .tkd-bar.clic { cursor: pointer; }
        .tkd-bar.clic:hover { background: var(--bg-elevated); }
        .tkd-bar.sel { background: var(--accent-soft); }
        .tkd-bar .lbl { font-weight: 600; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .tkd-bar .pista { height: 12px; background: var(--bg-elevated); border-radius: 6px; overflow: hidden; border: 1px solid var(--border); }
        .tkd-bar .pista > span { display: block; height: 100%; border-radius: 6px; }
        .tkd-bar .val { text-align: right; font-weight: 800; font-size: 0.78rem; color: var(--text); font-variant-numeric: tabular-nums; white-space: nowrap; }
        .tkd-bar .val small { font-weight: 600; color: var(--text-muted); }
        .tkd-vacio { font-size: 0.82rem; color: var(--text-muted); padding: 18px 0; text-align: center; }
        .tkd-tabla-wrap { overflow: auto; max-height: 420px; border: 1px solid var(--border); border-radius: 8px; }
        .tkd-tabla { width: 100%; border-collapse: collapse; font-size: 0.8rem; }
        .tkd-tabla th { position: sticky; top: 0; background: var(--bg-elevated); color: var(--text-muted); font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.3px; text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--border); white-space: nowrap; z-index: 1; }
        .tkd-tabla th.ord { cursor: pointer; }
        .tkd-tabla td { padding: 7px 10px; border-bottom: 1px solid var(--border); color: var(--text); white-space: nowrap; }
        .tkd-tabla td.num, .tkd-tabla th.num { text-align: right; font-variant-numeric: tabular-nums; }
        .tkd-tabla tbody tr.clic { cursor: pointer; }
        .tkd-tabla tbody tr.clic:hover td { background: var(--bg-elevated); }
        .tkd-tabla tbody tr.sel td { background: var(--accent-soft); }
        .tkd-calor td.c { text-align: center; font-weight: 700; font-variant-numeric: tabular-nums; min-width: 52px; }
        .tkd-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
        .tkd-chip { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 12px; font-size: 0.75rem; font-weight: 700; background: var(--accent-soft); color: var(--accent-dark); border: 1px solid var(--accent); cursor: pointer; font-family: inherit; }
        .tkd-estrella { color: #f59e0b; }
      </style>

      <div class="card" style="margin-bottom: 16px; padding: 16px;">
        <div class="filtros-grid" style="grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));">
          <div class="filtro-field"><label>Desde (mes)</label><select id="tkd-desde" onchange="tkdCambiarRango()"></select></div>
          <div class="filtro-field"><label>Hasta (mes)</label><select id="tkd-hasta" onchange="tkdCambiarRango()"></select></div>
          ${FILTROS.map(f => `<div class="filtro-field"><label>${f.l}</label><select id="${f.id}" onchange="tkdPintar()"><option value="">${f.todos}</option></select></div>`).join('')}
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
          <div class="tkd-chips" id="tkd-chips"></div>
          <button type="button" class="btn-reset" style="margin-top:10px;" onclick="tkdLimpiar()">↺ Limpiar filtros</button>
        </div>
      </div>

      <div class="tkd-kpis" id="tkd-kpis"></div>

      <div class="tkd-card" style="margin-bottom:16px;">
        <h3>📅 Tickets por mes</h3>
        <p class="tkd-hint">Cantidad de tickets registrados cada mes por estado. Debajo, la calificación promedio del mes.</p>
        <div class="tkd-cols" id="tkd-meses"></div>
        <div class="tkd-leyenda">${ESTADOS.map(s => `<span><i style="background:${s.color}"></i>${s.k}</span>`).join('')}<span><span class="tkd-estrella">★</span> Calificación promedio</span></div>
      </div>

      <div class="tkd-grid dos">
        <div class="tkd-card">
          <h3>🏷️ Motivos</h3>
          <p class="tkd-hint">Clic en un motivo para filtrar por él.</p>
          <div id="tkd-motivos"></div>
        </div>
        <div class="tkd-card">
          <h3>⭐ Calificaciones</h3>
          <p class="tkd-hint" id="tkd-calif-hint">Cómo calificaron los solicitantes la respuesta de sus tickets.</p>
          <div id="tkd-calificaciones"></div>
        </div>
      </div>

      <div class="tkd-grid dos">
        <div class="tkd-card">
          <h3>🗺️ Por regional</h3>
          <p class="tkd-hint">Clic en una regional para filtrar por ella.</p>
          <div id="tkd-regionales"></div>
        </div>
        <div class="tkd-card">
          <h3>🔥 Motivos por mes</h3>
          <p class="tkd-hint">Tickets de cada motivo en cada mes; más oscuro = más tickets.</p>
          <div class="tkd-tabla-wrap" style="max-height:330px;"><table class="tkd-tabla tkd-calor" id="tkd-calor"></table></div>
        </div>
      </div>

      <div class="tkd-card" style="margin-bottom:16px;">
        <h3>🏢 Por operación</h3>
        <p class="tkd-hint">Clic en una fila para filtrar por esa operación; clic en un encabezado para ordenar.</p>
        <div class="tkd-tabla-wrap"><table class="tkd-tabla" id="tkd-operaciones"></table></div>
      </div>`;
  }

  // ── Datos ────────────────────────────────────────────────────────────────
  function llenarMeses() {
    const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);
    const inicio = st.primerMes && st.primerMes < st.desde ? st.primerMes : (st.primerMes || st.desde);
    const meses = mesesEntre(inicio < st.desde ? inicio : st.desde, hoy > st.hasta ? hoy : st.hasta).reverse();
    const opciones = meses.map(m => `<option value="${m}">${mesLargo(m)}</option>`).join('');
    $('tkd-desde').innerHTML = opciones;
    $('tkd-hasta').innerHTML = opciones;
    $('tkd-desde').value = st.desde;
    $('tkd-hasta').value = st.hasta;
  }

  // Carga suave (componente común): atenúa el tablero actual con "Cargando…" mientras llegan los datos
  function cargar(...args) {
    const cont = $('tkd-kpis') && $('tkd-kpis').parentElement;
    return window.CargaSuave && cont ? CargaSuave.envolver(cont, () => _cargar(...args), 'Cargando tickets…') : _cargar(...args);
  }
  async function _cargar(desde, hasta) {
    const carga = ++st.cargando;
    if (!$('tkd-kpis').querySelector('.tkd-kpi, [class*="kpi-"]') ) $('tkd-kpis').innerHTML = '<div class="tkd-vacio" style="grid-column:1/-1;">Cargando tickets...</div>';
    try {
      const params = new URLSearchParams({ usuario: CONFIG.usuario });
      if (desde) params.set('desde', desde);
      if (hasta) params.set('hasta', hasta);
      const res = await fetch(`/facturacion/api/tickets/dashboard?${params}`);
      const data = await res.json();
      if (carga !== st.cargando) return;
      if (!res.ok) throw new Error(data.error || 'No se pudo cargar el dashboard.');
      st.grupos = data.grupos || [];
      st.desde = data.desde;
      st.hasta = data.hasta;
      st.primerMes = data.primerMes;
      llenarMeses();
      pintar();
    } catch (err) {
      if (carga !== st.cargando) return;
      $('tkd-kpis').innerHTML = `<div class="tkd-vacio" style="grid-column:1/-1; color:var(--danger);">${e(err.message)}</div>`;
    }
  }

  const valorFiltro = (id) => ($(id)?.value || '');

  // Grupos que cumplen los filtros (menos el indicado, para contar las opciones de ese filtro)
  function filtrar(excepto) {
    const activos = FILTROS.filter(f => f.k !== excepto && valorFiltro(f.id)).map(f => [f.k, valorFiltro(f.id)]);
    return st.grupos.filter(g => activos.every(([k, v]) => g[k] === v));
  }

  function sumar(grupos, clave) {
    const mapa = new Map();
    grupos.forEach(g => {
      const k = clave(g);
      if (!mapa.has(k)) mapa.set(k, { k, n: 0, estrellas: 0, calificadas: 0, minutos: 0, conRespuesta: 0, porCalificar: 0, estados: {}, motivos: {}, regional: g.regional });
      const a = mapa.get(k);
      a.n += g.n; a.estrellas += g.estrellas; a.calificadas += g.calificadas; a.minutos += g.minutos; a.conRespuesta += g.conRespuesta;
      if (g.calificacion === 'Por calificar') a.porCalificar += g.n;
      a.estados[g.estado] = (a.estados[g.estado] || 0) + g.n;
      a.motivos[g.motivo] = (a.motivos[g.motivo] || 0) + g.n;
    });
    return mapa;
  }

  const promedio = (a) => (a.calificadas ? a.estrellas / a.calificadas : null);
  const estrellasTxt = (a) => (promedio(a) == null ? '—' : `<span class="tkd-estrella">★</span> ${promedio(a).toFixed(1).replace('.', ',')}`);

  function pintarOpciones() {
    FILTROS.forEach(f => {
      const sel = $(f.id);
      const actual = sel.value;
      const conteo = {};
      filtrar(f.k).forEach(g => { conteo[g[f.k]] = (conteo[g[f.k]] || 0) + g.n; });
      const claves = Object.keys(conteo).sort((a, b) => a.localeCompare(b, 'es'));
      if (actual && !claves.includes(actual)) claves.push(actual);
      sel.innerHTML = `<option value="">${f.todos}</option>` + claves
        .map(k => `<option value="${e(k)}" ${k === actual ? 'selected' : ''}>${e(k)} (${fmt(conteo[k] || 0)})</option>`).join('');
    });
    $('tkd-chips').innerHTML = FILTROS.filter(f => valorFiltro(f.id))
      .map(f => `<button type="button" class="tkd-chip" onclick="tkdFiltrar('${f.k}', '')" title="Quitar filtro">${e(f.l)}: ${e(valorFiltro(f.id))} ✕</button>`).join('');
  }

  // ── Pintar ───────────────────────────────────────────────────────────────
  function pintar() {
    pintarOpciones();
    const grupos = filtrar();
    const total = sumar(grupos, () => 'total').get('total') || { n: 0, estrellas: 0, calificadas: 0, minutos: 0, conRespuesta: 0, porCalificar: 0, estados: {}, motivos: {} };
    pintarKpis(total);
    pintarMeses(grupos);
    pintarBarras('tkd-motivos', [...sumar(grupos, g => g.motivo).values()].sort((a, b) => b.n - a.n), total.n, 'motivo', () => 'var(--accent)');
    pintarCalificaciones(grupos, total);
    pintarBarras('tkd-regionales', [...sumar(grupos, g => g.regional).values()].sort((a, b) => b.n - a.n), total.n, 'regional', () => 'var(--primary-light, var(--accent))');
    pintarCalor(grupos);
    pintarOperaciones(grupos);
  }

  function pintarKpis(t) {
    const resueltos = t.estados['Resuelto'] || 0;
    const rechazados = t.estados['Rechazado'] || 0;
    const enProceso = t.estados['En Proceso'] || 0;
    const prom = promedio(t);
    const participacion = pct(t.calificadas, t.calificadas + t.porCalificar);
    const kpi = (num, lbl, sub, color) => `<div class="tkd-kpi"${color ? ` style="border-top:3px solid ${color};"` : ''}><div class="num">${num}</div><div class="lbl">${lbl}</div><div class="sub">${sub}</div></div>`;
    const rango = st.desde === st.hasta ? mesLargo(st.desde) : `${mesLargo(st.desde)} a ${mesLargo(st.hasta)}`;
    $('tkd-kpis').innerHTML = [
      kpi(fmt(t.n), 'Tickets', e(rango), 'var(--accent)'),
      kpi(fmt(resueltos), 'Resueltos', t.n ? `${pct(resueltos, t.n)}% del total` : '—', 'var(--success)'),
      kpi(fmt(rechazados), 'Rechazados', t.n ? `${pct(rechazados, t.n)}% del total` : '—', 'var(--danger)'),
      kpi(fmt(enProceso), 'En proceso', 'Sin respuesta todavía', 'var(--info)'),
      kpi(duracion(t.conRespuesta ? t.minutos / t.conRespuesta : null), 'Tiempo de respuesta', 'Promedio desde el registro hasta la respuesta', 'var(--warning)'),
      kpi(prom == null ? '—' : `<span class="tkd-estrella">★</span> ${prom.toFixed(1).replace('.', ',')}`, 'Calificación promedio',
        `${fmt(t.calificadas)} calificados${participacion == null ? '' : ` · ${participacion}% de los que se podían calificar`}`, '#f59e0b'),
    ].join('');
  }

  function pintarMeses(grupos) {
    const porMes = sumar(grupos, g => g.mes);
    const meses = mesesEntre(st.desde, st.hasta);
    const max = Math.max(1, ...meses.map(m => (porMes.get(m) || { n: 0 }).n));
    $('tkd-meses').innerHTML = meses.map(m => {
      const a = porMes.get(m) || { n: 0, estados: {}, estrellas: 0, calificadas: 0 };
      const otros = a.n - ESTADOS.reduce((s, x) => s + (a.estados[x.k] || 0), 0);
      const tramos = [...ESTADOS.map(x => [x, a.estados[x.k] || 0]), [{ k: 'Otro', color: 'var(--border-strong)' }, otros]].filter(([, n]) => n > 0);
      const detalle = [mesLargo(m), `${fmt(a.n)} tickets`, ...tramos.map(([x, n]) => `${x.k}: ${fmt(n)}`),
        promedio(a) == null ? '' : `Calificación: ${promedio(a).toFixed(1)} (${a.calificadas})`].filter(Boolean).join('\n');
      const alto = a.n ? Math.max(3, Math.round((a.n / max) * 150)) : 0; // px; la columna mide 220
      return `<div class="tkd-col" title="${e(detalle)}">
        <span class="tot">${a.n ? fmt(a.n) : ''}</span>
        <div class="pila" style="height:${alto}px;">${tramos.map(([x, n]) => `<span style="background:${x.color}; height:${(n / a.n) * 100}%;"></span>`).join('')}</div>
        <span class="eje">${mesCorto(m)}</span>
        <span class="est">${promedio(a) == null ? '' : `★ ${promedio(a).toFixed(1).replace('.', ',')}`}</span>
      </div>`;
    }).join('');
  }

  function pintarBarras(id, items, total, filtro, color) {
    const actual = filtro ? valorFiltro(FILTROS.find(f => f.k === filtro).id) : '';
    const max = Math.max(1, ...items.map(a => a.n));
    $(id).innerHTML = items.length ? items.map(a => `
      <div class="tkd-bar ${filtro ? 'clic' : ''} ${actual === a.k ? 'sel' : ''}" ${filtro ? `onclick="tkdFiltrar('${filtro}', ${js(a.k)})"` : ''} title="${e(a.k)}: ${fmt(a.n)} tickets">
        <span class="lbl">${e(a.k)}</span>
        <div class="pista"><span style="width:${(a.n / max) * 100}%; background:${color(a)};"></span></div>
        <span class="val">${fmt(a.n)} <small>${pct(a.n, total)}%</small></span>
      </div>`).join('') : '<div class="tkd-vacio">Sin tickets con estos filtros.</div>';
  }

  function pintarCalificaciones(grupos, total) {
    const porCalif = sumar(grupos, g => g.calificacion);
    const items = CALIFICACIONES.map(c => ({ ...(porCalif.get(c.k) || { n: 0 }), k: c.k, color: c.color })).filter(a => a.n > 0);
    pintarBarras('tkd-calificaciones', items, total.n, null, a => a.color);
    $('tkd-calif-hint').textContent = total.calificadas
      ? `Cómo calificaron los solicitantes la respuesta. "Por calificar": cerrados con encuesta enviada y sin respuesta; "Sin calificación": abiertos o cerrados antes de existir la encuesta.`
      : 'Todavía no hay tickets calificados con estos filtros.';
  }

  function pintarCalor(grupos) {
    const meses = mesesEntre(st.desde, st.hasta);
    const motivos = [...sumar(grupos, g => g.motivo).values()].sort((a, b) => b.n - a.n).map(a => a.k);
    const celda = new Map();
    grupos.forEach(g => { const k = `${g.motivo}|${g.mes}`; celda.set(k, (celda.get(k) || 0) + g.n); });
    const max = Math.max(1, ...celda.values());
    if (!motivos.length) { $('tkd-calor').innerHTML = '<tbody><tr><td class="tkd-vacio">Sin tickets con estos filtros.</td></tr></tbody>'; return; }
    $('tkd-calor').innerHTML = `
      <thead><tr><th>Motivo</th>${meses.map(m => `<th class="num">${mesCorto(m)}</th>`).join('')}</tr></thead>
      <tbody>${motivos.map(mo => `<tr><td title="${e(mo)}" style="max-width:180px; overflow:hidden; text-overflow:ellipsis;">${e(mo)}</td>${meses.map(m => {
        const n = celda.get(`${mo}|${m}`) || 0;
        const a = n ? 0.12 + (n / max) * 0.78 : 0;
        return `<td class="c" style="${n ? `background: color-mix(in srgb, var(--accent) ${Math.round(a * 100)}%, transparent); color:${a > 0.55 ? 'var(--text-inverse)' : 'var(--text)'};` : 'color:var(--text-muted);'}">${n || '·'}</td>`;
      }).join('')}</tr>`).join('')}</tbody>`;
  }

  const COLS_OP = [
    { k: 'k', l: 'Operación' },
    { k: 'regional', l: 'Regional' },
    { k: 'n', l: 'Tickets', num: true },
    { k: 'resueltos', l: 'Resueltos', num: true },
    { k: 'rechazados', l: 'Rechazados', num: true },
    { k: 'enProceso', l: 'En proceso', num: true },
    { k: 'respuesta', l: 'Resp. promedio', num: true },
    { k: 'calificacion', l: 'Calificación', num: true },
    { k: 'motivoTop', l: 'Motivo más frecuente' },
  ];

  function pintarOperaciones(grupos) {
    const actual = valorFiltro('tkd-operacion');
    const filas = [...sumar(grupos, g => g.operacion).values()].map(a => {
      const [motivoTop, motivoN] = Object.entries(a.motivos).sort((x, y) => y[1] - x[1])[0] || ['—', 0];
      return {
        ...a,
        resueltos: a.estados['Resuelto'] || 0,
        rechazados: a.estados['Rechazado'] || 0,
        enProceso: a.estados['En Proceso'] || 0,
        respuesta: a.conRespuesta ? a.minutos / a.conRespuesta : null,
        calificacion: promedio(a),
        motivoTop, motivoN,
      };
    });
    const { col, dir } = st.ordenOp;
    const signo = dir === 'asc' ? 1 : -1;
    filas.sort((x, y) => {
      const a = x[col], b = y[col];
      if (a == null && b == null) return 0;
      if (a == null) return 1;
      if (b == null) return -1;
      return (typeof a === 'number' ? a - b : String(a).localeCompare(String(b), 'es')) * signo;
    });
    const flecha = (k) => (k === col ? (dir === 'asc' ? ' ▲' : ' ▼') : '');
    $('tkd-operaciones').innerHTML = `
      <thead><tr>${COLS_OP.map(c => `<th class="ord ${c.num ? 'num' : ''}" onclick="tkdOrdenarOp('${c.k}')">${c.l}${flecha(c.k)}</th>`).join('')}</tr></thead>
      <tbody>${filas.length ? filas.map(f => `
        <tr class="clic ${actual === f.k ? 'sel' : ''}" onclick="tkdFiltrar('operacion', ${js(f.k)})">
          <td><strong>${e(f.k)}</strong></td>
          <td>${e(f.regional || '')}</td>
          <td class="num"><strong>${fmt(f.n)}</strong></td>
          <td class="num">${fmt(f.resueltos)}</td>
          <td class="num">${fmt(f.rechazados)} <span style="color:var(--text-muted); font-size:0.72rem;">${pct(f.rechazados, f.n)}%</span></td>
          <td class="num">${f.enProceso ? `<strong style="color:var(--info-dark);">${fmt(f.enProceso)}</strong>` : '0'}</td>
          <td class="num">${duracion(f.respuesta)}</td>
          <td class="num">${f.calificacion == null ? '—' : `${estrellasTxt(f)} <span style="color:var(--text-muted); font-size:0.72rem;">(${f.calificadas})</span>`}</td>
          <td>${e(f.motivoTop)} <span style="color:var(--text-muted); font-size:0.72rem;">(${fmt(f.motivoN)})</span></td>
        </tr>`).join('') : `<tr><td colspan="${COLS_OP.length}" class="tkd-vacio">Sin tickets con estos filtros.</td></tr>`}</tbody>`;
  }

  // ── Acciones ─────────────────────────────────────────────────────────────
  window.tkdPintar = pintar;
  window.tkdCambiarRango = () => cargar($('tkd-desde').value, $('tkd-hasta').value);
  window.tkdFiltrar = (clave, valor) => {
    const f = FILTROS.find(x => x.k === clave);
    if (!f) return;
    const sel = $(f.id);
    sel.value = sel.value === valor ? '' : valor; // otro clic en lo mismo quita el filtro
    pintar();
  };
  window.tkdLimpiar = () => { FILTROS.forEach(f => { $(f.id).value = ''; }); pintar(); };
  window.tkdOrdenarOp = (col) => {
    st.ordenOp = st.ordenOp.col === col ? { col, dir: st.ordenOp.dir === 'asc' ? 'desc' : 'asc' } : { col, dir: ['k', 'regional', 'motivoTop'].includes(col) ? 'asc' : 'desc' };
    pintar();
  };

  window.inicializarDashboardTickets = function () {
    if (!st.iniciado) {
      montar();
      st.iniciado = true;
      cargar();
    }
  };
})();
