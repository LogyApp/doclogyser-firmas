/**
 * Contabilidad › Caja Chica (grupo de subpestañas en la barra lateral)
 * Responsables (cajas: se abre cada una para registrar gastos), Flujo de Caja (todos los gastos, validación y firmas),
 * Reintegros y Proveedores. Usa la API de /cajaoperativa/api; el acceso de cada
 * subpestaña lo decide Maestro_Menu (contabilidad / Caja_Flujo, Caja_Responsables, ...).
 */
(function () {
  'use strict';

  const st = {
    acceso: {},          // por sección: respuesta de /cajaoperativa/api/acceso
    flujo: null, flujoIniciado: false,
    resp: null, respIniciado: false,
    ordenGastos: { col: 'fechamovimiento', dir: 'desc' },
    editando: null,
  };

  function usuario() {
    return new URLSearchParams(window.location.search).get('usuario') || (window.CONFIG && window.CONFIG.usuarioId) || '';
  }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function pesos(n) { return '$ ' + Math.round(Number(n) || 0).toLocaleString('es-CO'); }
  function num(v) { return Number(v) || 0; }
  // "11. Noviembre Q1" + 2026 → número para ordenar cronológicamente
  function clavePeriodo(p) {
    const m = String(p.quincena || '').match(/^(\d+)\.\s.*Q([12])/i);
    return (num(p.año) * 100) + (m ? Number(m[1]) * 2 + Number(m[2]) : 0);
  }

  async function obtenerAcceso(seccion) {
    if (st.acceso[seccion]) return st.acceso[seccion];
    const r = await fetch(`/cajaoperativa/api/acceso?usuario=${encodeURIComponent(usuario())}&seccion=${encodeURIComponent(seccion)}`);
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'No autorizado para Caja Chica.');
    st.acceso[seccion] = d;
    return d;
  }

  // ── Utilidades de tabla: ancho de columnas y orden por encabezado ──
  // El ancho que se le dé a cada columna se recuerda en este navegador.
  function leerAnchos(tabla) {
    try { return JSON.parse(localStorage.getItem('caja-anchos-' + tabla.id) || '{}') || {}; } catch (e) { return {}; }
  }
  function guardarAncho(tabla, clave, w) {
    try { const a = leerAnchos(tabla); a[clave] = w; localStorage.setItem('caja-anchos-' + tabla.id, JSON.stringify(a)); } catch (e) { /* */ }
  }
  function tablaInteractiva(tabla, estadoOrden, alOrdenar) {
    if (!tabla || tabla.dataset.listo) return;
    tabla.dataset.listo = '1';
    const anchos = leerAnchos(tabla);
    tabla.querySelectorAll('thead th').forEach((th, idx) => {
      const clave = th.dataset.sort || ('col' + idx);
      if (anchos[clave]) { th.style.width = anchos[clave] + 'px'; th.style.minWidth = ''; }
      const handle = document.createElement('span');
      handle.className = 'th-resize';
      handle.title = 'Arrastra para cambiar el ancho';
      th.appendChild(handle);
      handle.addEventListener('click', e => e.stopPropagation());
      handle.addEventListener('pointerdown', e => {
        e.preventDefault(); e.stopPropagation();
        const x0 = e.clientX; const w0 = th.offsetWidth;
        handle.classList.add('resizing');
        try { handle.setPointerCapture(e.pointerId); } catch (err) { /* */ }
        const mover = ev => { const w = Math.max(40, w0 + ev.clientX - x0); th.style.width = w + 'px'; };
        const soltar = () => {
          handle.classList.remove('resizing');
          guardarAncho(tabla, clave, th.offsetWidth);
          handle.removeEventListener('pointermove', mover);
          handle.removeEventListener('pointerup', soltar);
          handle.removeEventListener('pointercancel', soltar);
        };
        handle.addEventListener('pointermove', mover);
        handle.addEventListener('pointerup', soltar);
        handle.addEventListener('pointercancel', soltar);
      });
      if (th.dataset.sort) {
        th.addEventListener('click', e => {
          if (e.target.classList.contains('th-resize')) return;
          const col = th.dataset.sort;
          if (estadoOrden.col === col) estadoOrden.dir = estadoOrden.dir === 'asc' ? 'desc' : 'asc';
          else { estadoOrden.col = col; estadoOrden.dir = 'asc'; }
          alOrdenar();
        });
      }
    });
  }
  function marcarOrden(tabla, estadoOrden) {
    tabla.querySelectorAll('thead th[data-sort]').forEach(th => {
      th.classList.remove('sort-asc', 'sort-desc');
      if (th.dataset.sort === estadoOrden.col) th.classList.add(estadoOrden.dir === 'asc' ? 'sort-asc' : 'sort-desc');
    });
  }
  function ordenar(lista, estadoOrden, valor) {
    const s = estadoOrden.dir === 'asc' ? 1 : -1;
    return lista.slice().sort((a, b) => {
      const va = valor(a, estadoOrden.col); const vb = valor(b, estadoOrden.col);
      if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * s;
      return String(va == null ? '' : va).localeCompare(String(vb == null ? '' : vb), 'es', { numeric: true, sensitivity: 'base' }) * s;
    });
  }
  function llenarSelect(id, conteo, valor, textoTodos) {
    const sel = document.getElementById(id);
    const opciones = Object.entries(conteo).sort((a, b) => a[0].localeCompare(b[0], 'es', { numeric: true }));
    if (valor && !conteo[valor]) opciones.unshift([valor, 0]);
    const total = Object.values(conteo).reduce((a, n) => a + n, 0);
    sel.innerHTML = `<option value="">${textoTodos} (${total})</option>` +
      opciones.map(([v, n]) => `<option value="${esc(v)}"${v === valor ? ' selected' : ''}>${esc(v)} (${n})</option>`).join('');
  }
  function contarPor(lista, campo) {
    const c = {};
    lista.forEach(x => { const v = x[campo] || 'Sin dato'; c[v] = (c[v] || 0) + 1; });
    return c;
  }
  function badge(id, n) {
    const b = document.getElementById(id);
    b.textContent = n;
    b.style.display = n ? 'inline-flex' : 'none';
  }

  // ── Buscador con sugerencias: escribe y elige de la lista (flechas + Enter también sirven) ──
  // opciones: buscar(q) → Promise<items>, pintar(item) → html, elegir(item), minimo (letras),
  // nuevo(q) → texto de la opción "＋ Nuevo..." (opcional), alCrear(q).
  function montarSugerencias(input, lista, op) {
    if (!input || !lista || input.dataset.sug) return;
    input.dataset.sug = '1';
    let items = []; let activo = -1; let turno = 0; let espera = null;
    const cerrar = () => { lista.classList.remove('abierta'); activo = -1; };
    const marcar = () => lista.querySelectorAll('.caja-sug-item').forEach((el, i) => el.classList.toggle('activo', i === activo));
    const pintar = (q) => {
      const extra = op.nuevo && q ? `<div class="caja-sug-item nuevo" data-i="nuevo">${esc(op.nuevo(q))}</div>` : '';
      lista.innerHTML = (items.length
        ? items.map((it, i) => `<div class="caja-sug-item" data-i="${i}">${op.pintar(it)}</div>`).join('')
        : `<div class="caja-sug-vacio">Sin resultados para "${esc(q)}".</div>`) + extra;
      lista.classList.add('abierta');
      activo = -1;
    };
    const elegirIdx = (i) => {
      const q = input.value.trim();
      cerrar();
      if (i === 'nuevo') { if (op.alCrear) op.alCrear(q); return; }
      if (items[i]) op.elegir(items[i]);
    };
    const consultar = async () => {
      const q = input.value.trim();
      if (q.length < (op.minimo || 1)) { cerrar(); return; }
      const mio = ++turno;
      try {
        const r = await op.buscar(q);
        if (mio !== turno) return;
        items = r || [];
        pintar(q);
      } catch (e) { if (mio === turno) { lista.innerHTML = `<div class="caja-sug-vacio">${esc(e.message)}</div>`; lista.classList.add('abierta'); } }
    };
    input.addEventListener('input', () => {
      if (op.alEscribir) op.alEscribir();
      clearTimeout(espera);
      espera = setTimeout(consultar, op.demora == null ? 250 : op.demora);
    });
    input.addEventListener('focus', () => { if (input.value.trim().length >= (op.minimo || 1) && !input.readOnly && !input.disabled) consultar(); });
    input.addEventListener('keydown', e => {
      const n = lista.querySelectorAll('.caja-sug-item').length;
      if (!lista.classList.contains('abierta') || !n) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); activo = (activo + 1) % n; marcar(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); activo = (activo - 1 + n) % n; marcar(); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        const el = lista.querySelectorAll('.caja-sug-item')[activo < 0 ? 0 : activo];
        if (el) elegirIdx(el.dataset.i === 'nuevo' ? 'nuevo' : Number(el.dataset.i));
      } else if (e.key === 'Escape') { e.stopPropagation(); cerrar(); }
    });
    lista.addEventListener('mousedown', e => {
      e.preventDefault(); // no perder el foco antes de elegir
      const el = e.target.closest('.caja-sug-item');
      if (el) elegirIdx(el.dataset.i === 'nuevo' ? 'nuevo' : Number(el.dataset.i));
    });
    input.addEventListener('blur', () => setTimeout(cerrar, 120));
  }
  // Trabajadores activos (nombre o cédula) dentro del alcance del usuario
  async function buscarTrabajadoresCaja(q, regional, seccion) {
    const r = await fetch(`/cajaoperativa/api/trabajadores/buscar?usuario=${encodeURIComponent(usuario())}&seccion=${encodeURIComponent(seccion || 'Caja_Flujo')}&regional=${encodeURIComponent(regional || '')}&q=${encodeURIComponent(q)}`);
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'No se pudo buscar.');
    return d;
  }
  function pintarTrabajadorSug(t) {
    return `<strong>${esc(t.trabajador)}</strong><small>C.C. ${esc(t.identificacion)} · ${esc(t.operacion || '')}${t.cargo ? ' · ' + esc(t.cargo) : ''}</small>`;
  }

  window.cajaToggleFiltros = function (pref) {
    const body = document.getElementById(`${pref}FiltrosBody`);
    const abrir = body.style.display === 'none';
    body.style.display = abrir ? 'block' : 'none';
    document.getElementById(`${pref}FiltrosChevron`).style.transform = abrir ? 'rotate(90deg)' : 'rotate(0deg)';
  };
  window.cajaCerrarModal = function (id) { document.getElementById(id).classList.remove('active'); };
  function abrirModal(id) { document.getElementById(id).classList.add('active'); }

  // ═════════════ DATOS COMPARTIDOS: periodos (saldos por quincena) y responsables (cajas) ═════════════
  async function cargarPeriodos() {
    const r = await fetch(`/cajaoperativa/api/periodos?usuario=${encodeURIComponent(usuario())}`);
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'No se pudieron cargar los periodos de caja.');
    st.periodos = d.map(p => ({ ...p, _clave: clavePeriodo(p), periodo: `${p.quincena} ${p.año}` }));
    return st.periodos;
  }
  async function cargarResponsablesDatos() {
    const r = await fetch(`/cajaoperativa/api/responsables?usuario=${encodeURIComponent(usuario())}`);
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'No se pudieron cargar los responsables.');
    st.resp = d;
    return d;
  }
  const clavePQ = p => `${p.quincena}|${p.año}`;
  // "N° 17" con el CO de la operación debajo
  function celdaCaja(x) {
    const n = x.numero_caja == null || x.numero_caja === '' ? '—' : `N° ${esc(x.numero_caja)}`;
    return `<strong>${n}</strong>${x.co_siesa ? `<br><small style="color:var(--text-muted);">CO ${esc(x.co_siesa)}</small>` : ''}`;
  }
  function chipValidacion(v) {
    const t = String(v || 'PENDIENTE');
    const cl = /confirmado/i.test(t) ? 'ok' : /rechaz|no/i.test(t) ? 'no' : 'pend';
    return `<span class="caja-chip ${cl}">${esc(t)}</span>`;
  }
  // Opciones de quincena en orden cronológico inverso: value "12. Diciembre Q2|2026"
  function opcionesQuincena(periodos, actual, textoTodas) {
    const vistos = {};
    periodos.forEach(p => { const k = clavePQ(p); if (!vistos[k]) vistos[k] = { k, txt: `${p.quincena} ${p.año}`, orden: p._clave, n: 0 }; vistos[k].n++; });
    const lista = Object.values(vistos).sort((a, b) => b.orden - a.orden);
    return (textoTodas ? `<option value="">${textoTodas}</option>` : '') +
      lista.map(o => `<option value="${esc(o.k)}"${o.k === actual ? ' selected' : ''}>${esc(o.txt)}</option>`).join('');
  }

  // ═════════════ RESPONSABLES: una fila por caja con los saldos de la quincena elegida ═════════════
  st.fCajas = { quincena: '', regional: '', operacion: '' };
  st.ordenResp = { col: 'numero_caja', dir: 'asc' };
  window.inicializarCajaResponsablesSiAplica = async function () {
    if (st.respIniciado) return;
    st.respIniciado = true;
    tablaInteractiva(document.getElementById('tablaCajaResp'), st.ordenResp, () => window.cajaRenderResponsables());
    tablaInteractiva(document.getElementById('tablaCajaGastos'), st.ordenGastos, () => window.cajaRenderGastos());
    await window.cargarCajaResponsables();
  };
  // Carga suave (componente común): atenúa la tabla actual con "Cargando…" mientras llegan los datos
  window.cargarCajaResponsables = function (...args) {
    return window.CargaSuave ? CargaSuave.tabla('crBody', () => _cargarCajaResponsables(...args), 'Cargando responsables…') : _cargarCajaResponsables(...args);
  };
  async function _cargarCajaResponsables() {
    const body = document.getElementById('crBody');
    try {
      const acc = await obtenerAcceso('Caja_Responsables');
      await obtenerAcceso('Caja_Flujo').catch(() => null);
      document.getElementById('crAcciones').style.display = acc.puedeEditarResponsables ? 'flex' : 'none';
      await Promise.all([cargarPeriodos(), cargarResponsablesDatos()]);
      if (!st.fCajas.quincena && st.periodos.length) {
        const ult = st.periodos.reduce((a, b) => (b._clave > a._clave ? b : a));
        st.fCajas.quincena = clavePQ(ult);
      }
      window.cajaRenderResponsables();
    } catch (e) {
      body.innerHTML = `<tr><td colspan="14" style="text-align:center; padding:30px; color:#ef4444;">${esc(e.message)}</td></tr>`;
    }
  };
  window.cajaCambiarFiltroResp = function (campo, valor) {
    st.fCajas[campo] = valor;
    if (campo === 'regional') st.fCajas.operacion = '';
    window.cajaRenderResponsables();
  };
  window.cajaLimpiarFiltrosResp = function () {
    const q = st.fCajas.quincena;
    st.fCajas = { quincena: q, regional: '', operacion: '' };
    document.getElementById('crBuscar').value = '';
    window.cajaRenderResponsables();
  };
  function filasCajas() {
    const k = st.fCajas.quincena;
    return (st.resp || []).map(r => {
      const p = (st.periodos || []).find(x => x.idresponsable === r.idresponsable && clavePQ(x) === k) || null;
      const base = num(r.base_autorizada);
      const final = p ? num(p.saldo_final) : base;
      return {
        ...r, periodoSel: p,
        saldo_inicial: p ? num(p.saldo_inicial) : 0, reintegros: p ? num(p.reintegros) : 0,
        total_gastos: p ? num(p.total_gastos) : 0, total_confirmado_operacion: p ? num(p.total_confirmado_operacion) : 0,
        total_confirmado_contable: p ? num(p.total_confirmado_contable) : 0, saldo_final: final,
        num_gastos: p ? num(p.num_gastos) : 0,
        uso: base > 0 ? ((base - final) / base) * 100 : 0,
      };
    });
  }
  window.cajaRenderResponsables = function () {
    if (!st.resp || !st.periodos) return;
    const f = st.fCajas;
    document.getElementById('crQuincena').innerHTML = opcionesQuincena(st.periodos, f.quincena, '');
    const todas = filasCajas();
    const pasa = (x, excepto) =>
      (excepto === 'regional' || !f.regional || x.regional === f.regional) &&
      (excepto === 'operacion' || !f.operacion || x.operacionprincipal === f.operacion);
    llenarSelect('crRegional', contarPor(todas.filter(x => pasa(x, 'regional')), 'regional'), f.regional, 'Todas las regionales');
    llenarSelect('crOperacion', contarPor(todas.filter(x => pasa(x, 'operacion')), 'operacionprincipal'), f.operacion, 'Todas las operaciones');
    badge('crFiltrosBadge', [f.regional, f.operacion].filter(Boolean).length);
    const q = document.getElementById('crBuscar').value.trim().toLowerCase();
    let lista = todas.filter(x => pasa(x));
    if (q) {
      lista = lista.filter(x => [x.usuario, x.identificacion, x.regional, x.operacionprincipal, x.banco, x.numerocuenta, x.numero_caja, x.co_siesa]
        .some(v => String(v == null ? '' : v).toLowerCase().includes(q)));
    }
    const suma = c => lista.reduce((a, x) => a + num(x[c]), 0);
    document.getElementById('crKpiTotal').textContent = lista.length.toLocaleString('es-CO');
    document.getElementById('crKpiBase').textContent = pesos(suma('base_autorizada'));
    document.getElementById('crKpiInicial').textContent = pesos(suma('saldo_inicial'));
    document.getElementById('crKpiGastos').textContent = pesos(suma('total_gastos'));
    document.getElementById('crKpiFinal').textContent = pesos(suma('saldo_final'));

    const tabla = document.getElementById('tablaCajaResp');
    marcarOrden(tabla, st.ordenResp);
    const numericas = ['base_autorizada', 'saldo_inicial', 'reintegros', 'total_gastos', 'total_confirmado_operacion', 'total_confirmado_contable', 'saldo_final', 'uso'];
    lista = ordenar(lista, st.ordenResp, (x, col) => (col === 'numero_caja' ? (x.numero_caja == null ? 9999 : num(x.numero_caja))
      : numericas.includes(col) ? num(x[col]) : x[col]));
    st.respVista = lista;
    const body = document.getElementById('crBody');
    if (!lista.length) {
      body.innerHTML = `<tr><td colspan="14" style="text-align:center; padding:30px; color:var(--text-muted);">${st.resp.length ? 'No hay cajas con estos filtros.' : 'Aún no hay responsables de caja registrados.'}</td></tr>`;
      return;
    }
    const editar = Boolean((st.acceso.Caja_Responsables || {}).puedeEditarResponsables);
    body.innerHTML = lista.map((x, i) => {
      const uso = Math.max(0, x.uso);
      const color = uso > 70 ? '#ef4444' : uso >= 60 ? '#f59e0b' : '#16a34a';
      return `
      <tr onclick="cajaAbrirCaja('${esc(x.idresponsable)}')" title="Abrir la caja: gastos de la quincena">
        <td style="text-align:center;" onclick="event.stopPropagation()">${editar ? `<button type="button" class="caja-btn-lapiz" title="Editar responsable" onclick="cajaAbrirResponsable('${esc(x.idresponsable)}')">✏️</button>` : ''}</td>
        <td>${celdaCaja(x)}</td>
        <td><strong>${esc(x.usuario || '-')}</strong><br><small style="color:var(--text-muted);">C.C. ${esc(x.identificacion)}</small></td>
        <td>${esc(x.regional || '-')}</td>
        <td>${esc(x.operacionprincipal || '-')}</td>
        <td>${x.banco ? `<strong>${esc(x.banco)}</strong><br><small style="color:var(--text-muted);">${esc(x.numerocuenta || '')}</small>` : '—'}</td>
        <td style="text-align:right;">${pesos(x.base_autorizada)}</td>
        <td style="text-align:right;">${x.periodoSel ? pesos(x.saldo_inicial) : '—'}</td>
        <td style="text-align:right;">${x.periodoSel ? pesos(x.reintegros) : '—'}</td>
        <td style="text-align:right;">${x.periodoSel ? `${pesos(x.total_gastos)}<br><small style="color:var(--text-muted);">${x.num_gastos} gasto(s)</small>` : '—'}</td>
        <td style="text-align:right;">${x.periodoSel ? pesos(x.total_confirmado_operacion) : '—'}</td>
        <td style="text-align:right;">${x.periodoSel ? pesos(x.total_confirmado_contable) : '—'}</td>
        <td style="text-align:right;"><strong style="color:${num(x.saldo_final) < 0 ? '#ef4444' : 'var(--accent)'};">${x.periodoSel ? pesos(x.saldo_final) : '—'}</strong></td>
        <td><div class="caja-uso"><div class="caja-uso-barra"><div style="width:${Math.min(100, uso)}%; background:${color};"></div></div><span class="caja-uso-num" style="color:${color};">${uso.toFixed(1).replace('.', ',')}%</span></div></td>
      </tr>`;
    }).join('');
  };

  // ═════════════ FLUJO DE CAJA: todos los gastos ═════════════
  st.fGas = { anio: '', quincena: '', regional: '', operacion: '', caja: '', tipo: '', vop: '', vco: '', firma: '' };
  st.ordenFlujo = { col: 'fechamovimiento', dir: 'desc' };
  const selFlujo = new Set();
  function estadoFirma(g) {
    const t = num(g.firmas_total), h = num(g.firmas_hechas);
    return !t ? 'Sin firmas' : h >= t ? 'Firmado' : 'Pendiente de firma';
  }
  window.inicializarCajaFlujoSiAplica = async function () {
    if (st.flujoIniciado) return;
    st.flujoIniciado = true;
    tablaInteractiva(document.getElementById('tablaCajaFlujo'), st.ordenFlujo, () => window.cajaRenderFlujo());
    tablaInteractiva(document.getElementById('tablaCajaGastos'), st.ordenGastos, () => window.cajaRenderGastos());
    const todos = document.getElementById('cfSelTodos');
    todos.addEventListener('click', e => e.stopPropagation());
    todos.addEventListener('change', () => {
      (st.flujoVista || []).forEach(g => { if (todos.checked) selFlujo.add(g.idgasto); else selFlujo.delete(g.idgasto); });
      window.cajaRenderFlujo();
    });
    await window.cargarCajaFlujo();
  };
  // Carga suave (componente común): atenúa la tabla actual con "Cargando…" mientras llegan los datos
  window.cargarCajaFlujo = function (...args) {
    return window.CargaSuave ? CargaSuave.tabla('cfBody', () => _cargarCajaFlujo(...args), 'Cargando gastos…') : _cargarCajaFlujo(...args);
  };
  async function _cargarCajaFlujo() {
    const body = document.getElementById('cfBody');
    try {
      await obtenerAcceso('Caja_Flujo');
      const r = await fetch(`/cajaoperativa/api/gastos?usuario=${encodeURIComponent(usuario())}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'No se pudieron cargar los gastos.');
      st.flujo = d.map(g => ({ ...g, _clave: clavePeriodo(g), _firma: estadoFirma(g) }));
      [...selFlujo].forEach(id => { if (!st.flujo.some(g => g.idgasto === id)) selFlujo.delete(id); });
      if (!st.fGas.anio && !st.fGas.quincena && st.flujo.length) st.fGas.anio = String(st.flujo.reduce((a, b) => (b._clave > a._clave ? b : a)).año);
      window.cajaRenderFlujo();
    } catch (e) {
      body.innerHTML = `<tr><td colspan="13" style="text-align:center; padding:30px; color:#ef4444;">${esc(e.message)}</td></tr>`;
    }
  };
  window.cajaCambiarFiltroFlujo = function (campo, valor) {
    st.fGas[campo] = valor;
    if (campo === 'anio') st.fGas.quincena = '';
    if (campo === 'regional') { st.fGas.operacion = ''; st.fGas.caja = ''; }
    if (campo === 'operacion') st.fGas.caja = '';
    window.cajaRenderFlujo();
  };
  window.cajaLimpiarFiltrosFlujo = function () {
    st.fGas = { anio: '', quincena: '', regional: '', operacion: '', caja: '', tipo: '', vop: '', vco: '', firma: '' };
    document.getElementById('cfBuscar').value = '';
    window.cajaRenderFlujo();
  };
  window.cajaRenderFlujo = function () {
    if (!st.flujo) return;
    const f = st.fGas;
    const cajaDe = g => `${g.numero_caja == null ? '—' : 'N° ' + g.numero_caja} · ${g.responsable || ''}`;
    const pasa = (g, ex) =>
      (ex === 'anio' || !f.anio || String(g.año) === f.anio) &&
      (ex === 'quincena' || !f.quincena || clavePQ(g) === f.quincena) &&
      (ex === 'regional' || !f.regional || g.resp_regional === f.regional) &&
      (ex === 'operacion' || !f.operacion || g.operacionprincipal === f.operacion) &&
      (ex === 'caja' || !f.caja || cajaDe(g) === f.caja) &&
      (ex === 'tipo' || !f.tipo || (g.tipo_gasto || 'Sin dato') === f.tipo) &&
      (ex === 'vop' || !f.vop || estadoVal(g.valida_operacion) === f.vop) &&
      (ex === 'vco' || !f.vco || estadoVal(g.valida_contable) === f.vco) &&
      (ex === 'firma' || !f.firma || g._firma === f.firma);
    const anios = {};
    st.flujo.filter(g => pasa(g, 'anio')).forEach(g => { anios[g.año] = (anios[g.año] || 0) + 1; });
    llenarSelect('cfAnio', anios, f.anio, 'Todos los años');
    document.getElementById('cfQuincena').innerHTML = opcionesQuincena(st.flujo.filter(g => pasa(g, 'quincena')), f.quincena, 'Todas las quincenas');
    llenarSelect('cfRegional', contarPor(st.flujo.filter(g => pasa(g, 'regional')), 'resp_regional'), f.regional, 'Todas las regionales');
    llenarSelect('cfOperacion', contarPor(st.flujo.filter(g => pasa(g, 'operacion')), 'operacionprincipal'), f.operacion, 'Todas las operaciones');
    const cajas = {};
    st.flujo.filter(g => pasa(g, 'caja')).forEach(g => { const k = cajaDe(g); cajas[k] = (cajas[k] || 0) + 1; });
    llenarSelect('cfCaja', cajas, f.caja, 'Todas las cajas');
    llenarSelect('cfTipo', contarPor(st.flujo.filter(g => pasa(g, 'tipo')).map(g => ({ t: g.tipo_gasto || 'Sin dato' })), 't'), f.tipo, 'Todos los tipos');
    llenarSelect('cfVop', contarPor(st.flujo.filter(g => pasa(g, 'vop')).map(g => ({ t: estadoVal(g.valida_operacion) })), 't'), f.vop, 'Todas');
    llenarSelect('cfVco', contarPor(st.flujo.filter(g => pasa(g, 'vco')).map(g => ({ t: estadoVal(g.valida_contable) })), 't'), f.vco, 'Todas');
    llenarSelect('cfFirma', contarPor(st.flujo.filter(g => pasa(g, 'firma')), '_firma'), f.firma, 'Todas');
    badge('cfFiltrosBadge', Object.values(f).filter(Boolean).length);

    const q = document.getElementById('cfBuscar').value.trim().toLowerCase();
    let lista = st.flujo.filter(g => pasa(g));
    if (q) {
      lista = lista.filter(g => [g.tercero, g.numero_identificacion, g.descripcion, g.observaciones, g.responsable, g.resp_identificacion, g.operacion, g.operacionprincipal, g.numero_caja, g.co_siesa, g.tipo_gasto]
        .some(v => String(v == null ? '' : v).toLowerCase().includes(q)));
    }
    const suma = arr => arr.reduce((a, g) => a + num(g.valor), 0);
    document.getElementById('cfKpiNum').textContent = lista.length.toLocaleString('es-CO');
    document.getElementById('cfKpiValor').textContent = pesos(suma(lista));
    document.getElementById('cfKpiOp').textContent = pesos(suma(lista.filter(g => g.valida_operacion === 'Confirmado')));
    document.getElementById('cfKpiCo').textContent = pesos(suma(lista.filter(g => g.valida_contable === 'Confirmado')));
    document.getElementById('cfKpiFirmas').textContent = lista.filter(g => g._firma === 'Pendiente de firma').length.toLocaleString('es-CO');

    const tabla = document.getElementById('tablaCajaFlujo');
    marcarOrden(tabla, st.ordenFlujo);
    lista = ordenar(lista, st.ordenFlujo, (g, col) => (col === 'valor' ? num(g.valor)
      : col === 'numero_caja' ? (g.numero_caja == null ? 9999 : num(g.numero_caja))
      : col === 'fechamovimiento' ? String(aLocal(g.fechamovimiento))
      : col === 'url_soporte' ? (g.url_soporte ? 1 : 0)
      : col === 'valida_operacion' || col === 'valida_contable' ? estadoVal(g[col]) : g[col]));
    st.flujoVista = lista;
    const body = document.getElementById('cfBody');
    if (!lista.length) {
      body.innerHTML = `<tr><td colspan="13" style="text-align:center; padding:30px; color:var(--text-muted);">${st.flujo.length ? 'No hay gastos con estos filtros.' : 'Aún no hay gastos registrados. Se registran al abrir una caja en Responsables.'}</td></tr>`;
    } else {
      body.innerHTML = lista.map(g => {
        const fi = g._firma === 'Firmado' ? `<span class="caja-chip ok">✓ ${num(g.firmas_hechas)}/${num(g.firmas_total)}</span>`
          : g._firma === 'Pendiente de firma' ? `<span class="caja-chip pend">⏳ ${num(g.firmas_hechas)}/${num(g.firmas_total)}</span>` : '<span style="color:var(--text-muted);">—</span>';
        return `
        <tr onclick="cajaAbrirGastoFlujo('${esc(g.idgasto)}')" title="${permisoEdicion(g) === 'NONE' ? 'Ver gasto (confirmado por contabilidad)' : 'Editar gasto'}">
          <td class="col-sel" onclick="event.stopPropagation()"><input type="checkbox" class="chk-sel" ${selFlujo.has(g.idgasto) ? 'checked' : ''} onchange="cajaSeleccionarFlujo('${esc(g.idgasto)}', this.checked)"></td>
          <td>${esc(String(aLocal(g.fechamovimiento)).slice(0, 10))}<br><small style="color:var(--text-muted);">${esc(g.quincena)} ${esc(g.año)}</small></td>
          <td>${celdaCaja(g)}</td>
          <td><strong>${esc(g.responsable || '-')}</strong><br><small style="color:var(--text-muted);">${esc(g.operacion || g.operacionprincipal || '')}</small></td>
          <td>${esc(g.tipo_gasto || '-')}</td>
          <td><strong>${esc(g.tercero || '-')}</strong><br><small style="color:var(--text-muted);">${esc(g.tipo_identificacion || '')} ${esc(g.numero_identificacion || '')}</small></td>
          <td>${esc(g.descripcion || '-')}${g.observaciones ? `<br><small style="color:var(--text-muted);">${esc(g.observaciones)}</small>` : ''}</td>
          <td style="text-align:right;"><strong>${pesos(g.valor)}</strong></td>
          <td>${celdaValidacion(g, 'operacion')}</td>
          <td>${celdaValidacion(g, 'contable')}</td>
          <td style="text-align:center;">${fi}</td>
          <td style="text-align:center;" onclick="event.stopPropagation()">${g.url_soporte ? `<a href="${esc(g.url_soporte)}" target="_blank" rel="noopener">📎 Ver</a>` : '—'}</td>
        </tr>`;
      }).join('');
    }
    actualizarBarraFlujo();
  };
  window.cajaSeleccionarFlujo = function (id, marcado) {
    if (marcado) selFlujo.add(id); else selFlujo.delete(id);
    actualizarBarraFlujo();
  };
  window.cajaLimpiarSeleccionFlujo = function () { selFlujo.clear(); window.cajaRenderFlujo(); };
  function actualizarBarraFlujo() {
    document.getElementById('cfSelConteo').textContent = selFlujo.size;
    document.getElementById('cfBarraMasiva').classList.toggle('visible', selFlujo.size > 0);
    document.getElementById('cfBtnContable').style.display = puedeContable() ? '' : 'none';
    const todos = document.getElementById('cfSelTodos');
    const vis = st.flujoVista || [];
    const marcados = vis.filter(g => selFlujo.has(g.idgasto)).length;
    if (todos) { todos.checked = vis.length > 0 && marcados === vis.length; todos.indeterminate = marcados > 0 && marcados < vis.length; }
  }
  window.cajaValidarMasivoFlujo = async function (area, estado) {
    const ids = [...selFlujo];
    if (!ids.length) return;
    const texto = estado === 'Confirmado' ? `confirmar (${area === 'contable' ? 'contable' : 'operación'})` : 'marcar como "No aplica"';
    if (!confirm(`¿Desea ${texto} ${ids.length} gasto(s)?`)) return;
    try {
      const d = await enviarValidacionGastos(ids, area, estado);
      selFlujo.clear();
      await refrescarTrasCambio();
      if (d.omitidos) alert(`${d.actualizados.length} gasto(s) actualizados · ${d.omitidos} omitido(s) (fuera de su alcance o ya confirmados por contabilidad).`);
    } catch (e) { alert('Error: ' + e.message); }
  };
  // Abre el formulario de un gasto desde la lista general (carga el periodo al que pertenece)
  window.cajaAbrirGastoFlujo = async function (idgasto) {
    const g = (st.flujo || []).find(x => x.idgasto === idgasto);
    if (!g) return;
    try {
      if (!st.periodos) await cargarPeriodos();
      let p = st.periodos.find(x => x.idperiodo === g.idperiodo);
      if (!p) { await cargarPeriodos(); p = st.periodos.find(x => x.idperiodo === g.idperiodo); }
      if (!p) throw new Error('No se encontró el periodo del gasto.');
      st.periodo = p;
      await abrirGasto(g);
    } catch (e) { alert('Error: ' + e.message); }
  };

  // Formulario de responsable (crear / editar; solo acceso 1)
  // CO SIESA de la operación elegida (Maestro_Operaciones)
  window.cajaMostrarCo = async function () {
    if (!st.coMapa) {
      try { const r = await fetch(`/cajaoperativa/api/operaciones-co?usuario=${encodeURIComponent(usuario())}`); st.coMapa = r.ok ? await r.json() : {}; } catch (e) { st.coMapa = {}; }
    }
    const op = String(document.getElementById('crmOperacion').value || '').trim().toLowerCase();
    const coOp = op ? (st.coMapa[op] || '') : '';
    document.getElementById('crmCo').placeholder = coOp ? `Vacío = CO de la operación (${coOp})` : 'Vacío = CO de la operación';
  };
  window.cajaLlenarOperacionesForm = function (valor) {
    const acc = st.acceso.Caja_Responsables || {};
    const reg = document.getElementById('crmRegional').value;
    const ops = (acc.opsPorRegional || {})[reg] || [];
    document.getElementById('crmOperacion').innerHTML = '<option value="">Seleccione operación...</option>' +
      ops.map(o => `<option value="${esc(o)}"${o === valor ? ' selected' : ''}>${esc(o)}</option>`).join('');
    window.cajaMostrarCo();
  };

  window.cajaAbrirResponsable = function (id) {
    const acc = st.acceso.Caja_Responsables || {};
    const x = id == null ? null : (st.resp || []).find(r => r.idresponsable === id) || null;
    st.editando = x ? x.idresponsable : null;
    const editable = Boolean(acc.puedeEditarResponsables);
    document.getElementById('crmTitulo').textContent = x ? (editable ? 'Editar Responsable de Caja' : 'Responsable de Caja') : 'Registrar Responsable de Caja';
    const regs = Object.keys(acc.opsPorRegional || {}).sort();
    if (x && x.regional && !regs.includes(x.regional)) regs.unshift(x.regional);
    document.getElementById('crmRegional').innerHTML = '<option value="">Seleccione regional...</option>' +
      regs.map(r => `<option value="${esc(r)}"${x && r === x.regional ? ' selected' : ''}>${esc(r)}</option>`).join('');
    window.cajaLlenarOperacionesForm(x ? x.operacionprincipal : '');
    if (x && x.operacionprincipal && !document.querySelector(`#crmOperacion option[value="${CSS.escape(x.operacionprincipal)}"]`)) {
      document.getElementById('crmOperacion').insertAdjacentHTML('beforeend', `<option value="${esc(x.operacionprincipal)}" selected>${esc(x.operacionprincipal)}</option>`);
    }
    montarBuscadorResponsable();
    document.getElementById('crmCedula').value = x ? x.identificacion : '';
    document.getElementById('crmNumeroCaja').value = x && x.numero_caja != null ? x.numero_caja : '';
    document.getElementById('crmCo').value = x && x.co_caja != null ? x.co_caja : '';
    window.cajaMostrarCo();
    document.getElementById('crmNombre').textContent = x ? x.usuario || '' : '';
    document.getElementById('crmBanco').value = x ? x.banco || '' : '';
    document.getElementById('crmCuenta').value = x ? x.numerocuenta || '' : '';
    document.getElementById('crmBase').value = x ? Math.round(num(x.base_autorizada)) : '';
    document.getElementById('crmObs').value = x ? x.observaciones || '' : '';
    document.getElementById('crmError').style.display = 'none';
    document.querySelectorAll('#formCajaResponsable input, #formCajaResponsable select, #formCajaResponsable textarea')
      .forEach(el => { el.disabled = !editable; });
    document.getElementById('crmGuardar').style.display = editable ? '' : 'none';
    document.getElementById('crmEliminar').style.display = editable && x ? '' : 'none';
    abrirModal('modalCajaResponsable');
  };

  function montarBuscadorResponsable() {
    montarSugerencias(document.getElementById('crmCedula'), document.getElementById('crmSugCedula'), {
      minimo: 2,
      buscar: q => buscarTrabajadoresCaja(q, '', 'Caja_Responsables'),
      pintar: pintarTrabajadorSug,
      alEscribir: () => { document.getElementById('crmNombre').textContent = ''; },
      elegir: t => {
        document.getElementById('crmCedula').value = t.identificacion;
        document.getElementById('crmNombre').textContent = `✓ ${t.trabajador} · ${t.operacion || ''}`;
        // Prellena regional y operación si están en su alcance y aún no se eligieron
        const reg = document.getElementById('crmRegional');
        if (!reg.value && t.regional && [...reg.options].some(o => o.value === t.regional)) {
          reg.value = t.regional;
          window.cajaLlenarOperacionesForm(t.operacion);
        }
      },
    });
  }
  window.cajaBuscarNombre = async function () {
    const cc = document.getElementById('crmCedula').value.trim();
    const out = document.getElementById('crmNombre');
    if (!cc) { out.textContent = ''; return; }
    if (!/^\d+$/.test(cc)) { out.textContent = 'Elija el trabajador de la lista para tomar su cédula.'; return; }
    try {
      const r = await fetch(`/cajaoperativa/api/trabajador/${encodeURIComponent(cc)}`);
      const d = await r.json();
      out.textContent = r.ok ? `✓ ${String(d.trabajador || '').split(' ** ').pop()} · ${d.operacion || ''}` : 'No se encontró un trabajador activo con esa cédula.';
    } catch (e) { out.textContent = ''; }
  };

  window.cajaGuardarResponsable = async function (e) {
    e.preventDefault();
    const err = document.getElementById('crmError');
    const payload = {
      usuario: usuario(),
      identificacion: document.getElementById('crmCedula').value.trim(),
      regional: document.getElementById('crmRegional').value,
      operacionprincipal: document.getElementById('crmOperacion').value,
      banco: document.getElementById('crmBanco').value.trim(),
      numerocuenta: document.getElementById('crmCuenta').value.trim(),
      base_autorizada: document.getElementById('crmBase').value,
      numero_caja: document.getElementById('crmNumeroCaja').value.trim(),
      co_caja: document.getElementById('crmCo').value.trim(),
      observaciones: document.getElementById('crmObs').value.trim(),
    };
    const btn = document.getElementById('crmGuardar');
    btn.disabled = true;
    try {
      const url = st.editando ? `/cajaoperativa/api/responsables/${encodeURIComponent(st.editando)}` : '/cajaoperativa/api/responsables/crear';
      const r = await fetch(url, { method: st.editando ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'No se pudo guardar.');
      window.cajaCerrarModal('modalCajaResponsable');
      await window.cargarCajaResponsables();
      if (st.flujoIniciado) window.cargarCajaFlujo();
    } catch (ex) {
      err.textContent = ex.message;
      err.style.display = 'block';
    } finally {
      btn.disabled = false;
    }
  };

  window.cajaEliminarResponsable = async function () {
    if (!st.editando) return;
    if (!confirm('¿Eliminar este responsable de caja? Sus periodos y gastos ya registrados se conservan.')) return;
    try {
      const r = await fetch(`/cajaoperativa/api/responsables/${encodeURIComponent(st.editando)}?usuario=${encodeURIComponent(usuario())}`, { method: 'DELETE' });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'No se pudo eliminar.');
      window.cajaCerrarModal('modalCajaResponsable');
      await window.cargarCajaResponsables();
    } catch (ex) {
      alert('Error: ' + ex.message);
    }
  };

  // ═════════════ FASE 2: GASTOS DEL PERIODO (registro, edición y validación) ═════════════
  const seleccionGastos = new Set();
  let gastoActual = null;      // gasto en edición (null = nuevo)
  let proveedores = [];

  function accFlujo() { return st.acceso.Caja_Flujo || {}; }
  function esSistema() { return accFlujo().rol === 'Sistema'; }
  function puedeContable() { return Boolean(accFlujo().puedeValidarContable); }
  // Mismo criterio que el servidor (PUT /api/gastos/:id)
  function permisoEdicion(g) {
    if (!g) return 'ALL';
    if (g.valida_contable === 'Confirmado') return esSistema() ? 'ALL' : 'NONE';
    if (g.valida_operacion === 'Confirmado') return (esSistema() || puedeContable()) ? 'ALL' : 'SUPPORT_ONLY';
    return 'ALL';
  }
  function ahoraLocal() {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
      .formatToParts(new Date()).map(x => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}T${p.hour === '24' ? '00' : p.hour}:${p.minute}`;
  }
  function aLocal(v) {
    if (!v) return '';
    const m = String(v).match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/);
    if (m && !/Z$/.test(String(v))) return `${m[1]}T${m[2]}`;
    const d = new Date(v);
    if (isNaN(d)) return '';
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
      .formatToParts(d).map(x => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}T${p.hour === '24' ? '00' : p.hour}:${p.minute}`;
  }

  function celdaValidacion(g, area) {
    const valor = area === 'operacion' ? g.valida_operacion : g.valida_contable;
    const puede = area === 'contable' ? puedeContable() : (g.valida_contable !== 'Confirmado' || esSistema());
    const botones = puede
      ? `<button type="button" title="Confirmar" onclick="event.stopPropagation(); cajaValidarUno('${g.idgasto}','${area}','Confirmado')">✓</button>` +
        `<button type="button" class="no" title="No aplica" onclick="event.stopPropagation(); cajaValidarUno('${g.idgasto}','${area}','No aplica')">✗</button>`
      : '';
    return `<div class="caja-val">${chipValidacion(valor)}${botones}</div>`;
  }

  // Carga suave (componente común): atenúa la tabla actual con "Cargando…" mientras llegan los datos
  function pintarGastosPeriodo(...args) {
    return window.CargaSuave ? CargaSuave.tabla('cpGastos', () => _pintarGastosPeriodo(...args), 'Cargando gastos…') : _pintarGastosPeriodo(...args);
  }
  async function _pintarGastosPeriodo() {
    const p = st.periodo;
    const body = document.getElementById('cpGastos');
    if (!(window.CargaSuave && CargaSuave.tieneDatos(body))) body.innerHTML = '<tr><td colspan="9" style="text-align:center; padding:20px; color:var(--text-muted);">Cargando gastos...</td></tr>';
    try {
      const r = await fetch(`/cajaoperativa/api/periodos/${encodeURIComponent(p.idperiodo)}/gastos?usuario=${encodeURIComponent(usuario())}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'No se pudieron cargar los gastos.');
      st.gastos = d;
      [...seleccionGastos].forEach(id => { if (!d.some(g => g.idgasto === id)) seleccionGastos.delete(id); });
      window.cajaRenderGastos();
    } catch (e) {
      body.innerHTML = `<tr><td colspan="9" style="text-align:center; padding:20px; color:#ef4444;">${esc(e.message)}</td></tr>`;
    }
  }

  const estadoVal = v => (v ? String(v) : 'PENDIENTE');
  function gastosVisibles() {
    const d = st.gastos || [];
    const q = (document.getElementById('cpBuscar').value || '').trim().toLowerCase();
    const fT = document.getElementById('cpFTipo').value;
    const fO = document.getElementById('cpFOperacion').value;
    const fC = document.getElementById('cpFContable').value;
    return d.filter(g =>
      (!fT || (g.tipo_gasto || 'Sin dato') === fT) &&
      (!fO || estadoVal(g.valida_operacion) === fO) &&
      (!fC || estadoVal(g.valida_contable) === fC) &&
      (!q || [g.tercero, g.numero_identificacion, g.descripcion, g.observaciones, g.tipo_gasto].some(v => String(v || '').toLowerCase().includes(q))));
  }
  function llenarFiltroGastos(id, valores, actual, todos) {
    const conteo = {};
    valores.forEach(v => { conteo[v] = (conteo[v] || 0) + 1; });
    const sel = document.getElementById(id);
    sel.innerHTML = `<option value="">${todos}</option>` + Object.keys(conteo).sort((a, b) => a.localeCompare(b, 'es'))
      .map(v => `<option value="${esc(v)}"${v === actual ? ' selected' : ''}>${esc(v)} (${conteo[v]})</option>`).join('');
    if (actual && !conteo[actual]) sel.value = '';
  }
  window.cajaLimpiarFiltrosGastos = function () {
    ['cpBuscar', 'cpFTipo', 'cpFOperacion', 'cpFContable'].forEach(id => { document.getElementById(id).value = ''; });
    window.cajaRenderGastos();
  };
  window.cajaRenderGastos = function () {
    const body = document.getElementById('cpGastos');
    const todos = st.gastos || [];
    llenarFiltroGastos('cpFTipo', todos.map(g => g.tipo_gasto || 'Sin dato'), document.getElementById('cpFTipo').value, 'Todos los tipos');
    llenarFiltroGastos('cpFOperacion', todos.map(g => estadoVal(g.valida_operacion)), document.getElementById('cpFOperacion').value, 'Val. operación: todas');
    llenarFiltroGastos('cpFContable', todos.map(g => estadoVal(g.valida_contable)), document.getElementById('cpFContable').value, 'Val. contable: todas');
    const tabla = document.getElementById('tablaCajaGastos');
    marcarOrden(tabla, st.ordenGastos);
    const d = ordenar(gastosVisibles(), st.ordenGastos, (g, col) => (col === 'valor' ? num(g.valor)
      : col === 'url_soporte' ? (g.url_soporte ? 1 : 0)
      : col === 'fechamovimiento' ? String(aLocal(g.fechamovimiento))
      : col === 'tercero' ? (g.tercero || g.numero_identificacion || '')
      : col === 'valida_operacion' || col === 'valida_contable' ? estadoVal(g[col]) : g[col]));
    st.gastosVista = d;
    const total = d.reduce((a, g) => a + num(g.valor), 0);
    const op = d.filter(g => g.valida_operacion === 'Confirmado').reduce((a, g) => a + num(g.valor), 0);
    const co = d.filter(g => g.valida_contable === 'Confirmado').reduce((a, g) => a + num(g.valor), 0);
    const filtrado = d.length !== todos.length ? ` de ${todos.length}` : '';
    document.getElementById('cpResumenVal').innerHTML = `${d.length}${filtrado} gasto(s) · ${pesos(total)} · Operación ${pesos(op)} · Contable ${pesos(co)}`;
    {
      if (!todos.length) {
        body.innerHTML = '<tr><td colspan="9" style="text-align:center; padding:20px; color:var(--text-muted);">Este periodo no tiene gastos registrados.</td></tr>';
      } else if (!d.length) {
        body.innerHTML = '<tr><td colspan="9" style="text-align:center; padding:20px; color:var(--text-muted);">No hay gastos con estos filtros.</td></tr>';
      } else {
        body.innerHTML = d.map(g => `
          <tr onclick="cajaAbrirGasto(${todos.indexOf(g)})" title="${permisoEdicion(g) === 'NONE' ? 'Ver gasto (confirmado por contabilidad)' : 'Editar gasto'}">
            <td class="col-sel" onclick="event.stopPropagation()"><input type="checkbox" class="chk-sel" ${seleccionGastos.has(g.idgasto) ? 'checked' : ''} onchange="cajaSeleccionarGasto('${g.idgasto}', this.checked)"></td>
            <td>${esc(String(aLocal(g.fechamovimiento)).slice(0, 10))}</td>
            <td>${esc(g.tipo_gasto || '-')}</td>
            <td title="${esc(g.tercero || g.numero_identificacion || '')}"><strong>${esc(g.tercero || '-')}</strong><br><small style="color:var(--text-muted);">${esc(g.tipo_identificacion || '')} ${esc(g.numero_identificacion || '')}</small></td>
            <td title="${esc(g.descripcion || '')}">${esc(g.descripcion || '-')}${g.observaciones ? `<br><small style="color:var(--text-muted);">${esc(g.observaciones)}</small>` : ''}</td>
            <td style="text-align:right;"><strong>${pesos(g.valor)}</strong></td>
            <td>${celdaValidacion(g, 'operacion')}</td>
            <td>${celdaValidacion(g, 'contable')}</td>
            <td style="text-align:center;" onclick="event.stopPropagation()">${g.url_soporte ? `<a href="${esc(g.url_soporte)}" target="_blank" rel="noopener">📎 Ver</a>` : '—'}</td>
          </tr>`).join('');
      }
      actualizarBarraGastos();
    }
  };

  function pintarKpisPeriodo(p) {
    const kpi = (lbl, val) => `<div class="caja-kpi"><div class="lbl">${lbl}</div><div class="val">${val}</div></div>`;
    document.getElementById('cpKpis').innerHTML =
      kpi('Saldo inicial', pesos(p.saldo_inicial)) + kpi('Reintegros', pesos(p.reintegros)) +
      kpi('Gastos reportados', pesos(p.total_gastos)) + kpi('Saldo final', pesos(p.saldo_final));
  }
  // Abre una caja (responsable): por defecto la quincena elegida en la lista; se puede cambiar de quincena.
  window.cajaAbrirCaja = async function (idresponsable, idperiodo) {
    try {
      if (!st.periodos) await cargarPeriodos();
      await obtenerAcceso('Caja_Flujo');
    } catch (e) { alert('Error: ' + e.message); return; }
    const propios = st.periodos.filter(p => p.idresponsable === idresponsable).sort((a, b) => b._clave - a._clave);
    if (!propios.length) { alert('Esta caja todavía no tiene periodos. Se crean solos al iniciar cada quincena.'); return; }
    const p = (idperiodo && propios.find(x => x.idperiodo === idperiodo))
      || propios.find(x => clavePQ(x) === st.fCajas.quincena) || propios[0];
    st.periodo = p;
    st.gastos = [];
    seleccionGastos.clear();
    ['cpBuscar', 'cpFTipo', 'cpFOperacion', 'cpFContable'].forEach(id => { document.getElementById(id).value = ''; });
    const resp = (st.resp || []).find(r => r.idresponsable === idresponsable) || {};
    const caja = resp.numero_caja != null ? `Caja N° ${resp.numero_caja} — ` : (p.numero_caja != null ? `Caja N° ${p.numero_caja} — ` : '');
    document.getElementById('cpTitulo').textContent = `${caja}${p.usuario || ''} (${p.operacionprincipal || ''})`;
    document.getElementById('cpPeriodoSel').innerHTML = propios.map(x =>
      `<option value="${esc(x.idperiodo)}"${x.idperiodo === p.idperiodo ? ' selected' : ''}>${esc(x.quincena)} ${esc(x.año)}</option>`).join('');
    document.getElementById('cpPeriodoSel').onchange = e => window.cajaAbrirCaja(idresponsable, e.target.value);
    pintarKpisPeriodo(p);
    document.getElementById('cpBtnContable').style.display = puedeContable() ? '' : 'none';
    const todos = document.getElementById('cpSelTodos');
    if (todos && !todos.dataset.listo) {
      todos.dataset.listo = '1';
      todos.addEventListener('click', e => e.stopPropagation());
      todos.addEventListener('change', () => {
        (st.gastosVista || []).forEach(g => { if (todos.checked) seleccionGastos.add(g.idgasto); else seleccionGastos.delete(g.idgasto); });
        window.cajaRenderGastos();
      });
    }
    abrirModal('modalCajaPeriodo');
    await pintarGastosPeriodo();
  };

  // Al cambiar gastos se recargan los saldos, la caja abierta y las dos listas
  async function refrescarTrasCambio() {
    const idp = st.periodo && st.periodo.idperiodo;
    const modalAbierto = document.getElementById('modalCajaPeriodo').classList.contains('active');
    if (modalAbierto) await pintarGastosPeriodo();
    try { await cargarPeriodos(); } catch (e) { /* */ }
    const nuevo = (st.periodos || []).find(x => x.idperiodo === idp);
    if (nuevo) { st.periodo = nuevo; if (modalAbierto) pintarKpisPeriodo(nuevo); }
    if (st.respIniciado) { try { await cargarResponsablesDatos(); } catch (e) { /* */ } window.cajaRenderResponsables(); }
    if (st.flujoIniciado) await window.cargarCajaFlujo();
  }

  window.cajaSeleccionarGasto = function (id, marcado) {
    if (marcado) seleccionGastos.add(id); else seleccionGastos.delete(id);
    actualizarBarraGastos();
  };
  window.cajaLimpiarSeleccionGastos = function () { seleccionGastos.clear(); pintarGastosPeriodo(); };
  function actualizarBarraGastos() {
    document.getElementById('cpSelConteo').textContent = seleccionGastos.size;
    document.getElementById('cpBarraMasiva').classList.toggle('visible', seleccionGastos.size > 0);
    const todos = document.getElementById('cpSelTodos');
    const vis = st.gastosVista || [];
    const marcados = vis.filter(g => seleccionGastos.has(g.idgasto)).length;
    if (todos) { todos.checked = vis.length > 0 && marcados === vis.length; todos.indeterminate = marcados > 0 && marcados < vis.length; }
  }

  async function enviarValidacionGastos(ids, area, estado) {
    const r = await fetch('/cajaoperativa/api/gastos/validar-masivo', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usuario: usuario(), ids, area, estado }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'No se pudo validar.');
    return d;
  }
  window.cajaValidarUno = async function (id, area, estado) {
    try {
      const d = await enviarValidacionGastos([id], area, estado);
      if (!d.actualizados.length) throw new Error('No se pudo cambiar: el gasto está fuera de su alcance o ya fue confirmado por contabilidad.');
      await refrescarTrasCambio();
    } catch (e) { alert('Error: ' + e.message); }
  };
  window.cajaValidarMasivo = async function (area, estado) {
    const ids = [...seleccionGastos];
    if (!ids.length) return;
    const texto = estado === 'Confirmado' ? `confirmar (${area === 'contable' ? 'contable' : 'operación'})` : 'marcar como "No aplica"';
    if (!confirm(`¿Desea ${texto} ${ids.length} gasto(s)?`)) return;
    try {
      const d = await enviarValidacionGastos(ids, area, estado);
      seleccionGastos.clear();
      await refrescarTrasCambio();
      if (d.omitidos) alert(`${d.actualizados.length} gasto(s) actualizados · ${d.omitidos} omitido(s) (fuera de su alcance o ya confirmados por contabilidad).`);
    } catch (e) { alert('Error: ' + e.message); }
  };

  // ── Formulario de gasto ──
  // Tipos en los que el tercero es el trabajador que recibe el dinero y debe firmar
  const esTipoTrabajador = t => t === 'Transporte' || t === 'Alimentación';
  function marcarSeg(id, v) { document.querySelectorAll(`#${id} button`).forEach(b => b.classList.toggle('activo', b.dataset.v === v)); }
  window.cajaTipoGasto = function (tipo) {
    st.tipoGasto = tipo;
    marcarSeg('cgTipo', tipo);
    const tipoId = document.getElementById('cgTipoId');
    document.getElementById('cgBloqueTransporte').style.display = tipo === 'Transporte' ? 'block' : 'none';
    document.getElementById('cgCampoDescripcion').style.display = tipo === 'Transporte' ? 'none' : 'block';
    document.getElementById('cgDescripcion').required = tipo !== 'Transporte';
    if (tipo !== 'Transporte') ['cgPlaca', 'cgOrigen', 'cgDestino'].forEach(id => { document.getElementById(id).required = false; });
    if (tipo === 'Transporte') { tipoId.value = 'CC'; tipoId.disabled = true; window.cajaConceptoTransporte(st.conceptoTransporte || 'Turno Extendido'); }
    else if (tipo === 'Alimentación') { tipoId.value = 'CC'; tipoId.disabled = true; }
    else if (tipo === 'Compra') { tipoId.value = 'NIT'; tipoId.disabled = true; }
    else { tipoId.disabled = false; }
    window.cajaTipoIdentificacion();
  };
  window.cajaConceptoTransporte = function (c) {
    st.conceptoTransporte = c;
    marcarSeg('cgConcepto', c);
    document.getElementById('cgCampoPlaca').style.display = c === 'Domicilio' ? 'block' : 'none';
    document.getElementById('cgCampoTraslado').style.display = c === 'Traslado' ? 'grid' : 'none';
    document.getElementById('cgPlaca').required = c === 'Domicilio';
    document.getElementById('cgOrigen').required = c === 'Traslado';
    document.getElementById('cgDestino').required = c === 'Traslado';
  };
  window.cajaTipoIdentificacion = function () {
    const tipo = st.tipoGasto;
    const tipoId = document.getElementById('cgTipoId').value;
    const esProveedor = tipoId === 'NIT' && tipo === 'Compra';
    const esTrabajador = esTipoTrabajador(tipo);
    document.getElementById('cgCampoProveedor').style.display = esProveedor ? 'block' : 'none';
    document.getElementById('cgCampoTrabajador').style.display = esTrabajador ? 'block' : 'none';
    document.getElementById('cgLblNumId').textContent = tipoId === 'NIT' ? 'NIT *' : 'Cédula *';
    document.getElementById('cgNumId').readOnly = esProveedor || esTrabajador;
    document.getElementById('cgTercero').readOnly = esProveedor || esTrabajador;
  };

  async function cargarProveedores() {
    try {
      const r = await fetch(`/cajaoperativa/api/proveedores?usuario=${encodeURIComponent(usuario())}`);
      proveedores = r.ok ? await r.json() : [];
    } catch (e) { proveedores = []; }
    montarBuscadoresGasto();
    const actual = document.getElementById('cgNumId').value;
    const p = proveedores.find(x => String(x.nit) === String(actual));
    if (p && st.tipoGasto === 'Compra') document.getElementById('cgBuscarProveedor').value = `${p.razon_social} · NIT ${p.nit}`;
  }
  const sinTildes = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  function montarBuscadoresGasto() {
    montarSugerencias(document.getElementById('cgBuscarProveedor'), document.getElementById('cgSugProveedor'), {
      minimo: 1, demora: 0,
      buscar: async q => {
        const palabras = sinTildes(q).split(/\s+/).filter(Boolean);
        return proveedores.filter(p => { const t = sinTildes(`${p.nit} ${p.razon_social}`); return palabras.every(w => t.includes(w)); }).slice(0, 30);
      },
      pintar: p => `<strong>${esc(p.razon_social)}</strong><small>NIT ${esc(p.nit)}</small>`,
      nuevo: q => `＋ Nuevo proveedor "${q}"`,
      alEscribir: () => { document.getElementById('cgNumId').value = ''; document.getElementById('cgTercero').value = ''; },
      elegir: p => {
        document.getElementById('cgBuscarProveedor').value = `${p.razon_social} · NIT ${p.nit}`;
        document.getElementById('cgNumId').value = p.nit;
        document.getElementById('cgTercero').value = p.razon_social;
        document.getElementById('cgNuevoProveedor').style.display = 'none';
      },
      alCrear: q => {
        const esNit = /^[\d.\-\s]+$/.test(q);
        document.getElementById('cgNpNit').value = esNit ? q.replace(/[^\d\-]/g, '') : '';
        document.getElementById('cgNpRazon').value = esNit ? '' : q;
        document.getElementById('cgNuevoProveedor').style.display = 'block';
        document.getElementById(esNit ? 'cgNpRazon' : 'cgNpNit').focus();
      },
    });
    montarSugerencias(document.getElementById('cgTrabajador'), document.getElementById('cgSugTrabajador'), {
      minimo: 2,
      buscar: q => buscarTrabajadoresCaja(q, st.periodo ? st.periodo.regional : '', 'Caja_Flujo'),
      pintar: pintarTrabajadorSug,
      alEscribir: () => { document.getElementById('cgNumId').value = ''; document.getElementById('cgTercero').value = ''; },
      elegir: t => window.cajaElegirTrabajador(t),
    });
    montarSugerencias(document.getElementById('cgColabBuscar'), document.getElementById('cgSugColab'), {
      minimo: 2,
      buscar: q => buscarTrabajadoresCaja(q, st.periodo ? st.periodo.regional : '', 'Caja_Flujo'),
      pintar: pintarTrabajadorSug,
      alEscribir: () => { document.getElementById('cgColabSel').value = ''; document.getElementById('cgColabElegido').textContent = ''; },
      elegir: t => {
        document.getElementById('cgColabBuscar').value = t.trabajador;
        document.getElementById('cgColabSel').value = t.identificacion;
        document.getElementById('cgColabElegido').textContent = `✓ C.C. ${t.identificacion} · ${t.operacion || ''}`;
      },
    });
  }
  window.cajaCrearProveedor = async function () {
    const nit = document.getElementById('cgNpNit').value.trim();
    const razon = document.getElementById('cgNpRazon').value.trim();
    if (!nit || !razon) return alert('NIT y razón social son obligatorios.');
    try {
      const r = await fetch('/cajaoperativa/api/proveedores/crear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: usuario(), nit, razon_social: razon }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'No se pudo crear el proveedor.');
      document.getElementById('cgNuevoProveedor').style.display = 'none';
      await cargarProveedores();
      document.getElementById('cgNumId').value = nit;
      document.getElementById('cgTercero').value = razon;
      document.getElementById('cgBuscarProveedor').value = `${razon} · NIT ${nit}`;
    } catch (e) { alert('Error: ' + e.message); }
  };

  // Antes cargaba la lista de la operación; ahora el trabajador se busca por nombre o cédula
  // en toda la regional del periodo. Solo muestra en el buscador el trabajador ya guardado.
  window.cajaCargarTrabajadores = async function (seleccion) {
    if (seleccion === undefined) return; // cambio de operación: se conserva el trabajador elegido
    const inp = document.getElementById('cgTrabajador');
    const tercero = document.getElementById('cgTercero').value;
    inp.value = seleccion && esTipoTrabajador(st.tipoGasto) ? `${tercero} · C.C. ${seleccion}` : '';
  };
  window.cajaElegirTrabajador = function (t) {
    if (!t) return;
    document.getElementById('cgTrabajador').value = `${t.trabajador} · C.C. ${t.identificacion}`;
    document.getElementById('cgNumId').value = t.identificacion;
    document.getElementById('cgTercero').value = t.trabajador;
    const opSel = document.getElementById('cgOperacion');
    if (t.operacion && [...opSel.options].some(o => o.value === t.operacion)) opSel.value = t.operacion;
  };

  // Zona para adjuntar el soporte (mismo diseño de Facturación y Transferencias)
  function montarZonaSoporte() {
    const zona = document.querySelector('.zona-archivo[data-input="cgSoporte"]');
    if (!zona || zona.dataset.montada) return;
    zona.dataset.montada = '1';
    const input = document.getElementById('cgSoporte');
    const camara = document.getElementById('cgSoporteCamara');
    zona.innerHTML = `
      <div class="zona-archivo-caja" style="border:2px dashed var(--border); border-radius:8px; padding:12px; text-align:center; background:var(--bg-elevated); cursor:pointer;">
        <div class="zona-archivo-placeholder">
          <div style="font-size:0.78rem; color: var(--text-muted); margin-bottom:8px;">Arrastra una foto o PDF aquí o elige una opción</div>
          <div style="display:flex; gap:8px; justify-content:center; flex-wrap:wrap;">
            <button type="button" class="zona-archivo-btn" data-accion="archivo">📎 Elegir archivo</button>
            <button type="button" class="zona-archivo-btn" data-accion="camara">📷 Tomar foto</button>
          </div>
        </div>
        <div class="zona-archivo-preview" style="display:none;"></div>
      </div>`;
    const caja = zona.querySelector('.zona-archivo-caja');
    const asignar = file => {
      if (!file || !(file.type.startsWith('image/') || file.type === 'application/pdf')) return;
      try { const dt = new DataTransfer(); dt.items.add(file); input.files = dt.files; } catch (e) { return; }
      pintarZonaSoporte();
    };
    caja.addEventListener('click', e => {
      if (input.disabled) return;
      const btn = e.target.closest('[data-accion]');
      if (btn && btn.dataset.accion === 'camara') { e.stopPropagation(); camara.value = ''; camara.click(); return; }
      if (btn && btn.dataset.accion === 'quitar') { e.stopPropagation(); input.value = ''; pintarZonaSoporte(); return; }
      input.click();
    });
    input.addEventListener('change', pintarZonaSoporte);
    camara.addEventListener('change', () => { asignar(camara.files && camara.files[0]); camara.value = ''; });
    ['dragenter', 'dragover'].forEach(ev => caja.addEventListener(ev, e => { e.preventDefault(); caja.style.borderColor = 'var(--accent)'; }));
    ['dragleave', 'drop'].forEach(ev => caja.addEventListener(ev, e => { e.preventDefault(); caja.style.borderColor = 'var(--border)'; }));
    caja.addEventListener('drop', e => asignar(e.dataTransfer.files && e.dataTransfer.files[0]));
  }
  function pintarZonaSoporte() {
    const zona = document.querySelector('.zona-archivo[data-input="cgSoporte"]');
    const input = document.getElementById('cgSoporte');
    const ph = zona.querySelector('.zona-archivo-placeholder');
    const pv = zona.querySelector('.zona-archivo-preview');
    if (pv.dataset.url) { URL.revokeObjectURL(pv.dataset.url); delete pv.dataset.url; }
    const f = input.files && input.files[0];
    if (!f) { pv.style.display = 'none'; pv.innerHTML = ''; ph.style.display = 'block'; return; }
    ph.style.display = 'none'; pv.style.display = 'block';
    const quitar = '<button type="button" data-accion="quitar" style="margin-top:6px; font-size:0.74rem; color:#ef4444; background:none; border:none; cursor:pointer; text-decoration:underline; font-weight:600;">Quitar archivo</button>';
    if (f.type.startsWith('image/')) {
      const url = URL.createObjectURL(f); pv.dataset.url = url;
      pv.innerHTML = `<img src="${url}" alt="Vista previa" style="max-width:100%; max-height:150px; border-radius:6px; display:block; margin:0 auto;">${quitar}`;
    } else {
      pv.innerHTML = `<div style="font-size:0.84rem; font-weight:700;">📄 ${esc(f.name)}</div>${quitar}`;
    }
  }
  function leerBase64(file) {
    return new Promise((ok, mal) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.onerror = mal; fr.readAsDataURL(file); });
  }

  window.cajaAbrirGasto = function (i) { return abrirGasto(i == null ? null : st.gastos[i]); };
  async function abrirGasto(g) {
    const p = st.periodo;
    if (!p) return;
    gastoActual = g;
    const permiso = permisoEdicion(g);
    montarZonaSoporte();
    document.getElementById('formCajaGasto').reset();
    document.getElementById('cgNuevoProveedor').style.display = 'none';
    document.getElementById('cgError').style.display = 'none';
    document.getElementById('cgTitulo').textContent = g ? (permiso === 'NONE' ? 'Gasto (confirmado por contabilidad)' : 'Editar gasto') : `Registrar gasto · ${p.usuario || ''}`;
    const aviso = document.getElementById('cgAviso');
    aviso.style.display = permiso === 'ALL' ? 'none' : 'block';
    aviso.textContent = permiso === 'NONE'
      ? 'Este gasto ya fue confirmado por contabilidad: solo el rol Sistema puede modificarlo.'
      : 'El gasto ya fue confirmado por la operación: solo puedes cambiar el soporte.';

    // Operaciones de la regional del periodo
    const acc = accFlujo();
    let ops = (acc.opsPorRegional || {})[p.regional] || [];
    if (acc.sinFiltro && !ops.length) ops = Object.values(acc.opsPorRegional || {}).flat();
    const opSel = g ? (g.operacion || p.operacionprincipal) : p.operacionprincipal;
    if (opSel && !ops.includes(opSel)) ops = [opSel, ...ops];
    document.getElementById('cgOperacion').innerHTML = [...new Set(ops)].map(o => `<option value="${esc(o)}"${o === opSel ? ' selected' : ''}>${esc(o)}</option>`).join('');

    document.getElementById('cgFecha').value = g ? aLocal(g.fechamovimiento) : ahoraLocal();
    st.conceptoTransporte = '';
    window.cajaTipoGasto(g ? g.tipo_gasto || 'Otro' : 'Compra');
    if (g) {
      document.getElementById('cgTipoId').value = g.tipo_identificacion || 'CC';
      window.cajaTipoIdentificacion();
      document.getElementById('cgNumId').value = g.numero_identificacion || '';
      document.getElementById('cgTercero').value = g.tercero || '';
      document.getElementById('cgDescripcion').value = g.descripcion || '';
      document.getElementById('cgValor').value = Math.round(num(g.valor));
      document.getElementById('cgObs').value = g.observaciones || '';
      if (g.tipo_gasto === 'Transporte') {
        const d = String(g.descripcion || '');
        window.cajaConceptoTransporte(d.includes('Domicilio') ? 'Domicilio' : d.includes('Traslado') ? 'Traslado' : 'Turno Extendido');
        const placa = d.match(/Domicilio\s+(\S+)/); if (placa) document.getElementById('cgPlaca').value = placa[1];
        const tr = d.match(/Origen:\s*(.*?)\s*-\s*Destino:\s*(.*)$/); if (tr) { document.getElementById('cgOrigen').value = tr[1]; document.getElementById('cgDestino').value = tr[2]; }
      }
    }
    document.getElementById('cgSoporteActual').innerHTML = g && g.url_soporte ? `Soporte actual: <a href="${esc(g.url_soporte)}" target="_blank" rel="noopener">ver archivo</a> (se reemplaza si adjuntas otro)` : '';
    pintarZonaSoporte();

    // Bloqueos según permiso
    const campos = ['cgFecha', 'cgOperacion', 'cgBuscarProveedor', 'cgTrabajador', 'cgTipoId', 'cgNumId', 'cgTercero', 'cgDescripcion', 'cgValor', 'cgObs', 'cgPlaca', 'cgOrigen', 'cgDestino'];
    campos.forEach(id => { const el = document.getElementById(id); if (el && permiso !== 'ALL') el.disabled = true; else if (el && id !== 'cgTipoId') el.disabled = false; });
    if (permiso === 'ALL') window.cajaTipoGasto(st.tipoGasto); // reaplica el bloqueo del tipo de identificación
    document.querySelectorAll('#cgTipo button, #cgConcepto button').forEach(b => { b.disabled = permiso !== 'ALL'; });
    document.getElementById('cgSoporte').disabled = permiso === 'NONE';
    document.getElementById('cgGuardar').style.display = permiso === 'NONE' ? 'none' : '';

    abrirModal('modalCajaGasto');
    await Promise.all([cargarProveedores(), window.cajaCargarTrabajadores(g ? g.numero_identificacion : '')]);

    // Colaboradores y firmas (solo gastos ya guardados)
    document.getElementById('cgColaboradores').style.display = g ? 'block' : 'none';
    document.getElementById('cgAgregarColab').style.display = 'none';
    document.getElementById('cgBtnAgregarColab').style.display = g && g.tipo_gasto !== 'Transporte' ? '' : 'none';
    if (g) cargarColaboradores();
  };

  window.cajaGuardarGasto = async function (e) {
    e.preventDefault();
    const p = st.periodo;
    const err = document.getElementById('cgError');
    err.style.display = 'none';
    const tipo = st.tipoGasto;
    const tipoId = document.getElementById('cgTipoId').value;
    const numId = document.getElementById('cgNumId').value.trim();
    const tercero = document.getElementById('cgTercero').value.trim();
    const valor = document.getElementById('cgValor').value;
    if (!numId || !tercero || !valor) { err.textContent = 'Ingrese la identificación, el nombre o razón social y el valor.'; err.style.display = 'block'; return; }
    let descripcion = document.getElementById('cgDescripcion').value.trim();
    if (tipo === 'Transporte') {
      const c = st.conceptoTransporte || 'Turno Extendido';
      const placa = document.getElementById('cgPlaca').value.trim().toUpperCase();
      const origen = document.getElementById('cgOrigen').value.trim();
      const destino = document.getElementById('cgDestino').value.trim();
      descripcion = c === 'Domicilio' ? `Transporte Domicilio ${placa}` : c === 'Traslado' ? `Transporte Traslado Origen: ${origen} - Destino: ${destino}` : 'Transporte Turno Extendido';
    }
    const file = document.getElementById('cgSoporte').files[0];
    const btn = document.getElementById('cgGuardar');
    btn.disabled = true;
    btn.textContent = 'Guardando...';
    try {
      const payload = {
        usuario: usuario(), idperiodo: p.idperiodo, regional: p.regional,
        operacion: document.getElementById('cgOperacion').value || p.operacionprincipal,
        fechamovimiento: document.getElementById('cgFecha').value, tipo_gasto: tipo,
        tipo_identificacion: tipoId, numero_identificacion: numId, tercero, descripcion, valor,
        observaciones: document.getElementById('cgObs').value.trim(),
        url_soporte: file ? await leerBase64(file) : (gastoActual ? gastoActual.url_soporte_original || null : null),
      };
      if (gastoActual && !file) delete payload.url_soporte; // conserva el soporte existente
      const url = gastoActual ? `/cajaoperativa/api/gastos/${encodeURIComponent(gastoActual.idgasto)}` : '/cajaoperativa/api/gastos/registrar';
      const r = await fetch(url, { method: gastoActual ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'No se pudo guardar el gasto.');
      window.cajaCerrarModal('modalCajaGasto');
      await refrescarTrasCambio();
    } catch (ex) {
      err.textContent = ex.message;
      err.style.display = 'block';
    } finally {
      btn.disabled = false;
      btn.textContent = 'Guardar gasto';
    }
  };

  // ── Colaboradores y firmas del gasto ──
  // Carga suave (componente común): atenúa la tabla actual con "Cargando…" mientras llegan los datos
  function cargarColaboradores(...args) {
    return window.CargaSuave ? CargaSuave.tabla('cgListaColab', () => _cargarColaboradores(...args), 'Cargando colaboradores…') : _cargarColaboradores(...args);
  }
  async function _cargarColaboradores() {
    const cont = document.getElementById('cgListaColab');
    if (!(window.CargaSuave && CargaSuave.tieneDatos(cont))) cont.innerHTML = '<div class="caja-nota">Cargando colaboradores...</div>';
    try {
      const r = await fetch(`/cajaoperativa/api/gastos/${encodeURIComponent(gastoActual.idgasto)}/colaboradores?usuario=${encodeURIComponent(usuario())}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'No se pudieron cargar los colaboradores.');
      st.colaboradores = d;
      if (!d.length) { cont.innerHTML = '<div class="caja-nota">No hay colaboradores relacionados con este gasto.</div>'; return; }
      cont.innerHTML = d.map((c, i) => `
        <div class="caja-colab">
          <div class="caja-colab-top">
            <div><strong>${esc(c.trabajador_nombre)}</strong><br><small style="color:var(--text-muted);">C.C. ${esc(c.identificacion)} · ${pesos(c.valor)}</small></div>
            ${c.firma ? '<span class="caja-chip ok">✓ Firmado</span>' : '<span class="caja-chip pend">⏳ Pendiente de firma</span>'}
          </div>
          ${c.firma ? '' : `<div class="caja-colab-acc">
            <button type="button" class="btn-action primary" onclick="cajaColabAccion(${i}, 'presencial')">✍️ Firmar aquí</button>
            <button type="button" class="btn-action secondary" onclick="cajaColabAccion(${i}, 'copiar')">🔗 Copiar enlace</button>
            <button type="button" class="btn-action secondary" onclick="cajaColabAccion(${i}, 'whatsapp')">💬 WhatsApp</button>
            <button type="button" class="btn-action secondary" onclick="cajaColabAccion(${i}, 'correo')">✉️ Correo</button>
            ${!(esTipoTrabajador(gastoActual.tipo_gasto) && String(c.identificacion) === String(gastoActual.numero_identificacion)) ? `<button type="button" class="btn-action secondary" style="color:#ef4444;" onclick="cajaColabAccion(${i}, 'eliminar')">🗑️ Quitar</button>` : ''}
          </div>`}
        </div>`).join('');
    } catch (e) {
      cont.innerHTML = `<div class="caja-nota" style="color:#ef4444;">${esc(e.message)}</div>`;
    }
  }
  window.cajaColabAccion = async function (i, accion) {
    const c = st.colaboradores[i];
    const url = `${window.location.origin}/reembolso?idgt=${encodeURIComponent(c.idgasto_trabajador)}`;
    const texto = `Hola ${c.trabajador_nombre}, por favor firma el soporte del egreso por ${pesos(c.valor)} en este enlace: ${url}`;
    if (accion === 'presencial') {
      // El trabajador firma en este mismo equipo (celular o tablet del responsable)
      document.getElementById('cfmTitulo').textContent = `Firma de ${c.trabajador_nombre || 'colaborador'} · ${pesos(c.valor)}`;
      document.getElementById('cfmMarco').src = `/reembolso?idgt=${encodeURIComponent(c.idgasto_trabajador)}&presencial=1`;
      abrirModal('modalCajaFirma');
      return;
    }
    if (accion === 'copiar') {
      try { await navigator.clipboard.writeText(url); alert('Enlace copiado.'); } catch (e) { prompt('Copia el enlace:', url); }
    } else if (accion === 'whatsapp') {
      window.open(`https://api.whatsapp.com/send?phone=${String(c.telefono || '').replace(/[^0-9]/g, '')}&text=${encodeURIComponent(texto)}`, '_blank');
    } else if (accion === 'correo') {
      window.open(`mailto:${c.email || ''}?subject=${encodeURIComponent('Firma de soporte de gasto')}&body=${encodeURIComponent(texto)}`);
    } else if (accion === 'eliminar') {
      if (!confirm('¿Quitar este colaborador del gasto?')) return;
      const r = await fetch(`/cajaoperativa/api/gastos/${encodeURIComponent(gastoActual.idgasto)}/colaboradores/${encodeURIComponent(c.idgasto_trabajador)}?usuario=${encodeURIComponent(usuario())}`, { method: 'DELETE' });
      const d = await r.json();
      if (!r.ok) return alert('Error: ' + (d.error || 'No se pudo quitar.'));
      cargarColaboradores();
    }
  };
  window.cajaCerrarFirma = function () {
    window.cajaCerrarModal('modalCajaFirma');
    document.getElementById('cfmMarco').src = 'about:blank';
    if (gastoActual) cargarColaboradores();
    if (st.flujoIniciado) window.cargarCajaFlujo();
  };
  window.addEventListener('message', e => {
    if (e.origin !== window.location.origin || !e.data || e.data.tipo !== 'caja-firma-ok') return;
    setTimeout(() => window.cajaCerrarFirma(), 1200);
  });
  window.cajaMostrarAgregarColab = function (mostrar) {
    document.getElementById('cgAgregarColab').style.display = mostrar ? 'block' : 'none';
    if (mostrar) {
      ['cgColabValor', 'cgColabObs', 'cgColabBuscar', 'cgColabSel'].forEach(id => { document.getElementById(id).value = ''; });
      document.getElementById('cgColabElegido').textContent = '';
      document.getElementById('cgColabBuscar').focus();
    }
  };
  window.cajaAgregarColab = async function () {
    const identificacion = document.getElementById('cgColabSel').value;
    const valor = document.getElementById('cgColabValor').value;
    if (!identificacion || !valor) return alert('Busque y elija un colaborador de la lista, y escriba el valor.');
    const r = await fetch(`/cajaoperativa/api/gastos/${encodeURIComponent(gastoActual.idgasto)}/colaboradores`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usuario: usuario(), identificacion, valor, observaciones: document.getElementById('cgColabObs').value.trim() }),
    });
    const d = await r.json();
    if (!r.ok) return alert('Error: ' + (d.error || 'No se pudo agregar.'));
    window.cajaMostrarAgregarColab(false);
    cargarColaboradores();
  };

  // ═════════════ REINTEGROS ═════════════
  st.fRein = { estado: '', regional: '', operacion: '' };
  st.ordenRein = { col: 'fecha_solicitud', dir: 'desc' };
  window.inicializarCajaReintegrosSiAplica = async function () {
    if (st.reinIniciado) return;
    st.reinIniciado = true;
    tablaInteractiva(document.getElementById('tablaCajaRein'), st.ordenRein, () => window.cajaRenderReintegros());
    await window.cargarCajaReintegros();
  };
  // Carga suave (componente común): atenúa la tabla actual con "Cargando…" mientras llegan los datos
  window.cargarCajaReintegros = function (...args) {
    return window.CargaSuave ? CargaSuave.tabla('riBody', () => _cargarCajaReintegros(...args), 'Cargando reintegros…') : _cargarCajaReintegros(...args);
  };
  async function _cargarCajaReintegros() {
    const body = document.getElementById('riBody');
    try {
      await obtenerAcceso('Caja_Reintegros');
      const r = await fetch(`/cajaoperativa/api/reintegros?usuario=${encodeURIComponent(usuario())}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'No se pudieron cargar los reintegros.');
      st.rein = d;
      window.cajaRenderReintegros();
    } catch (e) {
      body.innerHTML = `<tr><td colspan="9" style="text-align:center; padding:30px; color:#ef4444;">${esc(e.message)}</td></tr>`;
    }
  };
  window.cajaCambiarFiltroRein = function (campo, valor) {
    st.fRein[campo] = valor;
    if (campo === 'regional') st.fRein.operacion = '';
    window.cajaRenderReintegros();
  };
  window.cajaLimpiarFiltrosRein = function () {
    st.fRein = { estado: '', regional: '', operacion: '' };
    document.getElementById('riBuscar').value = '';
    window.cajaRenderReintegros();
  };
  function fechaHora(v) {
    if (!v) return '—';
    const d = new Date(v);
    return isNaN(d) ? esc(v) : d.toLocaleString('es-CO', { timeZone: 'America/Bogota', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  window.cajaRenderReintegros = function () {
    if (!st.rein) return;
    const f = st.fRein;
    const q = document.getElementById('riBuscar').value.trim().toLowerCase();
    const pasa = (x, ex) => (ex === 'estado' || !f.estado || x.estado === f.estado) &&
      (ex === 'regional' || !f.regional || x.regional === f.regional) &&
      (ex === 'operacion' || !f.operacion || x.operacion === f.operacion);
    llenarSelect('riEstado', contarPor(st.rein.filter(x => pasa(x, 'estado')), 'estado'), f.estado, 'Todos los estados');
    llenarSelect('riRegional', contarPor(st.rein.filter(x => pasa(x, 'regional')), 'regional'), f.regional, 'Todas las regionales');
    llenarSelect('riOperacion', contarPor(st.rein.filter(x => pasa(x, 'operacion')), 'operacion'), f.operacion, 'Todas las operaciones');
    badge('riFiltrosBadge', Object.values(f).filter(Boolean).length);
    let lista = st.rein.filter(x => pasa(x));
    if (q) lista = lista.filter(x => [x.usuariosolicita, x.resp_identificacion, x.regional, x.operacion, x.observaciones_solicitante].some(v => String(v || '').toLowerCase().includes(q)));
    const pend = lista.filter(x => x.estado === 'PENDIENTE');
    const aprob = lista.filter(x => x.estado === 'APROBADO');
    document.getElementById('riKpiPend').textContent = pend.length;
    document.getElementById('riKpiPendVal').textContent = pesos(pend.reduce((a, x) => a + num(x.valor), 0));
    document.getElementById('riKpiAprob').textContent = aprob.length;
    document.getElementById('riKpiAprobVal').textContent = pesos(aprob.reduce((a, x) => a + num(x.valor), 0));
    marcarOrden(document.getElementById('tablaCajaRein'), st.ordenRein);
    lista = ordenar(lista, st.ordenRein, (x, col) => (col === 'valor' ? num(x.valor) : x[col]));
    st.reinVista = lista;
    const puedeAprobar = Boolean((st.acceso.Caja_Reintegros || {}).sinFiltro);
    const body = document.getElementById('riBody');
    if (!lista.length) {
      body.innerHTML = `<tr><td colspan="9" style="text-align:center; padding:30px; color:var(--text-muted);">${st.rein.length ? 'No hay reintegros con estos filtros.' : 'Aún no hay solicitudes de reintegro.'}</td></tr>`;
      return;
    }
    body.innerHTML = lista.map((x, i) => {
      const chip = x.estado === 'APROBADO' ? 'ok' : x.estado === 'PENDIENTE' ? 'pend' : 'no';
      const aprobable = puedeAprobar && x.estado === 'PENDIENTE';
      return `
      <tr ${aprobable ? `onclick="cajaAbrirAprobacion(${i})" title="Aprobar reintegro"` : 'style="cursor:default;"'}>
        <td>${fechaHora(x.fecha_solicitud)}</td>
        <td><strong>${esc(x.usuariosolicita || '-')}</strong><br><small style="color:var(--text-muted);">C.C. ${esc(x.resp_identificacion || '')}</small></td>
        <td>${esc(x.regional || '-')}</td>
        <td>${esc(x.operacion || '-')}</td>
        <td style="text-align:right;"><strong>${pesos(x.valor)}</strong></td>
        <td><span class="caja-chip ${chip}">${esc(x.estado)}</span>${aprobable ? '<br><small style="color:var(--accent); font-weight:700;">Toca para aprobar</small>' : ''}</td>
        <td>${fechaHora(x.fecha_reintegro)}</td>
        <td>${esc(x.usuarioaprueba || '—')}</td>
        <td title="${esc((x.observaciones_solicitante || '') + ' / ' + (x.observaciones_aprobador || ''))}"><small><b>Sol:</b> ${esc(x.observaciones_solicitante || '—')}<br><b>Aprob:</b> ${esc(x.observaciones_aprobador || '—')}</small></td>
      </tr>`;
    }).join('');
  };

  window.cajaAbrirSolicitudReintegro = async function () {
    document.getElementById('rsObs').value = '';
    document.getElementById('rsError').style.display = 'none';
    document.getElementById('rsInfo').style.display = 'none';
    document.getElementById('rsAviso').style.display = 'none';
    const sel = document.getElementById('rsResponsable');
    sel.innerHTML = '<option value="">Cargando responsables...</option>';
    abrirModal('modalCajaSolicitud');
    try {
      const r = await fetch(`/cajaoperativa/api/responsables?usuario=${encodeURIComponent(usuario())}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'No se pudieron cargar los responsables.');
      st.respSolicitud = d;
      sel.innerHTML = '<option value="">Seleccione responsable...</option>' +
        d.map((x, i) => `<option value="${i}">${esc(x.usuario)} (${esc(x.operacionprincipal || '')})</option>`).join('');
      if (d.length === 1) { sel.value = '0'; window.cajaInfoReintegro(); }
    } catch (e) {
      sel.innerHTML = '<option value="">—</option>';
      document.getElementById('rsError').textContent = e.message;
      document.getElementById('rsError').style.display = 'block';
    }
  };
  window.cajaInfoReintegro = function () {
    const i = document.getElementById('rsResponsable').value;
    const info = document.getElementById('rsInfo');
    const aviso = document.getElementById('rsAviso');
    const btn = document.getElementById('rsEnviar');
    if (i === '') { info.style.display = 'none'; aviso.style.display = 'none'; btn.disabled = true; return; }
    const x = st.respSolicitud[Number(i)];
    const uso = num(x.porcentaje_uso);
    const kpi = (lbl, val, color) => `<div class="caja-kpi"><div class="lbl">${lbl}</div><div class="val"${color ? ` style="color:${color}"` : ''}>${val}</div></div>`;
    info.innerHTML = kpi('Base autorizada', pesos(x.base_autorizada)) + kpi('Saldo disponible', pesos(x.saldo)) +
      kpi('Uso', `${uso.toFixed(1).replace('.', ',')}%`, uso > 70 ? '#ef4444' : uso >= 60 ? '#f59e0b' : '#16a34a');
    info.style.display = 'grid';
    const bloqueado = uso < 60;
    aviso.style.display = bloqueado ? 'block' : 'none';
    aviso.textContent = 'El reintegro se puede solicitar cuando el uso de la caja llega al 60% o más.';
    btn.disabled = bloqueado;
  };
  window.cajaEnviarSolicitud = async function () {
    const i = document.getElementById('rsResponsable').value;
    if (i === '') return;
    const x = st.respSolicitud[Number(i)];
    const err = document.getElementById('rsError');
    const btn = document.getElementById('rsEnviar');
    btn.disabled = true;
    try {
      const r = await fetch('/cajaoperativa/api/reintegros/solicitar', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usuario: usuario(), idresponsable: x.idresponsable, observaciones_solicitante: document.getElementById('rsObs').value.trim() }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'No se pudo enviar la solicitud.');
      window.cajaCerrarModal('modalCajaSolicitud');
      await window.cargarCajaReintegros();
    } catch (e) {
      err.textContent = e.message;
      err.style.display = 'block';
    } finally {
      btn.disabled = false;
    }
  };
  window.cajaAbrirAprobacion = function (i) {
    const x = st.reinVista[i];
    st.reinAprobar = x;
    document.getElementById('raResumen').innerHTML = `
      <b>Caja de:</b> ${esc(x.usuariosolicita)} (C.C. ${esc(x.resp_identificacion || '')})<br>
      <b>Ubicación:</b> ${esc(x.regional || '')} — ${esc(x.operacion || '')}<br>
      <b>Base autorizada:</b> ${pesos(x.base_autorizada)}<br>
      <b>Solicitado:</b> ${fechaHora(x.fecha_solicitud)}<br>
      <b>Observaciones:</b> ${esc(x.observaciones_solicitante || '—')}`;
    document.getElementById('raValor').value = Math.round(num(x.valor));
    document.getElementById('raObs').value = '';
    document.getElementById('raError').style.display = 'none';
    abrirModal('modalCajaAprobar');
  };
  window.cajaAprobarReintegro = async function () {
    const x = st.reinAprobar;
    const valor = document.getElementById('raValor').value;
    const err = document.getElementById('raError');
    if (!valor || num(valor) <= 0) { err.textContent = 'Ingrese el valor a reintegrar.'; err.style.display = 'block'; return; }
    const btn = document.getElementById('raAprobar');
    btn.disabled = true;
    try {
      const r = await fetch(`/cajaoperativa/api/reintegros/${encodeURIComponent(x.idreintegro)}/aprobar`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usuario: usuario(), valor, observaciones_aprobador: document.getElementById('raObs').value.trim() }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'No se pudo aprobar.');
      window.cajaCerrarModal('modalCajaAprobar');
      await window.cargarCajaReintegros();
      if (st.flujoIniciado) window.cargarCajaFlujo();
      if (st.respIniciado) window.cargarCajaResponsables();
    } catch (e) {
      err.textContent = e.message;
      err.style.display = 'block';
    } finally {
      btn.disabled = false;
    }
  };


  // ═════════════ FASE 3: PROVEEDORES ═════════════
  st.ordenProv = { col: 'razon_social', dir: 'asc' };
  window.inicializarCajaProveedoresSiAplica = async function () {
    if (st.provIniciado) return;
    st.provIniciado = true;
    tablaInteractiva(document.getElementById('tablaCajaProv'), st.ordenProv, () => window.cajaRenderProveedores());
    await window.cargarCajaProveedores();
  };
  // Carga suave (componente común): atenúa la tabla actual con "Cargando…" mientras llegan los datos
  window.cargarCajaProveedores = function (...args) {
    return window.CargaSuave ? CargaSuave.tabla('pvBody', () => _cargarCajaProveedores(...args), 'Cargando proveedores…') : _cargarCajaProveedores(...args);
  };
  async function _cargarCajaProveedores() {
    const body = document.getElementById('pvBody');
    try {
      await obtenerAcceso('Caja_Proveedores');
      const r = await fetch(`/cajaoperativa/api/proveedores?usuario=${encodeURIComponent(usuario())}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'No se pudieron cargar los proveedores.');
      st.prov = d;
      window.cajaRenderProveedores();
    } catch (e) {
      body.innerHTML = `<tr><td colspan="3" style="text-align:center; padding:30px; color:#ef4444;">${esc(e.message)}</td></tr>`;
    }
  };
  window.cajaRenderProveedores = function () {
    if (!st.prov) return;
    const q = document.getElementById('pvBuscar').value.trim().toLowerCase();
    let lista = st.prov.filter(x => !q || String(x.nit).toLowerCase().includes(q) || String(x.razon_social || '').toLowerCase().includes(q));
    document.getElementById('pvKpiTotal').textContent = lista.length;
    marcarOrden(document.getElementById('tablaCajaProv'), st.ordenProv);
    lista = ordenar(lista, st.ordenProv, (x, col) => x[col]);
    st.provVista = lista;
    const body = document.getElementById('pvBody');
    if (!lista.length) {
      body.innerHTML = `<tr><td colspan="3" style="text-align:center; padding:30px; color:var(--text-muted);">${st.prov.length ? 'No hay proveedores con esa búsqueda.' : 'Aún no hay proveedores registrados.'}</td></tr>`;
      return;
    }
    body.innerHTML = lista.map((x, i) => `
      <tr onclick="cajaAbrirProveedor(${i})" title="Editar proveedor">
        <td><strong>${esc(x.nit)}</strong></td>
        <td>${esc(x.razon_social || '-')}</td>
        <td>${esc(x.usuario || '—')}</td>
      </tr>`).join('');
  };
  window.cajaAbrirProveedor = function (i) {
    const x = i == null ? null : st.provVista[i];
    st.provEditando = x ? String(x.nit) : null;
    document.getElementById('pvmTitulo').textContent = x ? 'Editar proveedor' : 'Nuevo proveedor';
    document.getElementById('pvmNit').value = x ? x.nit : '';
    document.getElementById('pvmRazon').value = x ? x.razon_social || '' : '';
    document.getElementById('pvmNota').style.display = x ? 'block' : 'none';
    document.getElementById('pvmError').style.display = 'none';
    abrirModal('modalCajaProveedor');
  };
  window.cajaGuardarProveedor = async function () {
    const nit = document.getElementById('pvmNit').value.trim();
    const razon = document.getElementById('pvmRazon').value.trim();
    const err = document.getElementById('pvmError');
    if (!nit || !razon) { err.textContent = 'NIT y razón social son obligatorios.'; err.style.display = 'block'; return; }
    const btn = document.getElementById('pvmGuardar');
    btn.disabled = true;
    try {
      const editando = st.provEditando;
      const url = editando ? `/cajaoperativa/api/proveedores/${encodeURIComponent(editando)}` : '/cajaoperativa/api/proveedores/crear';
      const r = await fetch(url, { method: editando ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: usuario(), nit, razon_social: razon }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'No se pudo guardar el proveedor.');
      window.cajaCerrarModal('modalCajaProveedor');
      await window.cargarCajaProveedores();
    } catch (e) {
      err.textContent = e.message;
      err.style.display = 'block';
    } finally {
      btn.disabled = false;
    }
  };

})();
