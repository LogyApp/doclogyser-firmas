/*
 * Carga suave (componente común del ERP). Estilos: /css/carga-suave.css.
 *
 *   CargaSuave.mostrar(contenedor, 'Cargando…')   atenúa lo que ya se ve y pone el aviso encima
 *   CargaSuave.mostrar(contenedor, '', { aviso: false })   solo atenúa (búsqueda al escribir)
 *   CargaSuave.ocultar(contenedor)                 quita el aviso y hace aparecer lo nuevo (0,2 s)
 *   CargaSuave.ocultar(contenedor, { fundido: false })      sin fundido (búsqueda al escribir)
 *   await CargaSuave.envolver(contenedor, () => cargarDatos(), 'Cargando…')
 *   CargaSuave.tabla('idTablaOTbody', () => cargarDatos(), 'Cargando…')
 *       Igual que envolver, pero recibe el id de la tabla (o de su <tbody>) y busca solo el
 *       bloque que la envuelve. Si la carga viene de escribir en un buscador, solo atenúa.
 *   CargaSuave.tieneDatos(tbody)   true si la tabla ya muestra filas de datos (no un aviso de 1 celda)
 *
 * `contenedor` es un elemento o su id. Debe ser un bloque que envuelve el contenido (un div),
 * no un <tbody>. Si se llama varias veces seguidas, solo la última llamada a ocultar() lo quita.
 * Las acciones que guardan (eliminar, aprobar, generar PDF…) siguen con su pantalla de carga completa.
 */
(function () {
  function el(c) { return typeof c === 'string' ? document.getElementById(c) : c; }

  function asegurarAviso(cont) {
    let aviso = Array.prototype.find.call(cont.children, (h) => h.classList && h.classList.contains('cs-aviso'));
    if (!aviso) {
      aviso = document.createElement('div');
      aviso.className = 'cs-aviso';
      aviso.setAttribute('role', 'status');
      aviso.setAttribute('aria-live', 'polite');
      aviso.innerHTML = '<span class="cs-spinner"></span><span class="cs-aviso-texto"></span>';
      cont.insertBefore(aviso, cont.firstChild);
    }
    return aviso;
  }

  function mostrar(contenedor, mensaje, opciones) {
    const cont = el(contenedor);
    if (!cont) return;
    const conAviso = !(opciones && opciones.aviso === false);
    const aviso = asegurarAviso(cont);
    aviso.querySelector('.cs-aviso-texto').textContent = mensaje || 'Cargando…';
    cont.dataset.csPendientes = String((parseInt(cont.dataset.csPendientes || '0', 10) || 0) + 1);
    cont.classList.remove('cs-aparece');
    cont.classList.add('cs-cargando');
    cont.classList.toggle('cs-con-aviso', conAviso);
    cont.setAttribute('aria-busy', 'true');
  }

  function ocultar(contenedor, opciones) {
    const cont = el(contenedor);
    if (!cont) return;
    const pendientes = Math.max(0, (parseInt(cont.dataset.csPendientes || '0', 10) || 0) - 1);
    cont.dataset.csPendientes = String(pendientes);
    if (pendientes > 0) return; // todavía hay otra carga en curso en este contenedor
    cont.classList.remove('cs-cargando', 'cs-con-aviso');
    cont.removeAttribute('aria-busy');
    if (!(opciones && opciones.fundido === false)) {
      cont.classList.remove('cs-aparece');
      void cont.offsetWidth; // reinicia la animación
      cont.classList.add('cs-aparece');
    }
  }

  async function envolver(contenedor, tarea, mensaje, opciones) {
    mostrar(contenedor, mensaje, opciones);
    try {
      return await tarea();
    } finally {
      ocultar(contenedor, opciones && opciones.aviso === false ? { fundido: false } : undefined);
    }
  }

  // Bloque que envuelve una tabla: el más cercano con data-carga-suave o con una clase de
  // contenedor de tabla conocida; si no hay, el padre directo de la <table>.
  const SELECTOR_CONTENEDOR = '[data-carga-suave], .table-container, .table-card, .table-wrapper, .table-responsive, .req-table-wrapper, .socio-subtable-wrap, .inc-table-container';
  function contenedorDe(idOElemento) {
    const e = el(idOElemento);
    if (!e) return null;
    const tabla = e.tagName === 'TABLE' ? e : e.closest('table');
    const base = tabla || e;
    return base.closest(SELECTOR_CONTENEDOR) || (tabla ? tabla.parentElement : e);
  }

  function escribiendo() {
    const a = document.activeElement;
    return !!a && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && !/^(checkbox|radio|button|submit|date|month|file)$/i.test(a.type)));
  }

  function tabla(idOElemento, tarea, mensaje) {
    const cont = contenedorDe(idOElemento);
    if (!cont) return tarea();
    return envolver(cont, tarea, mensaje || 'Cargando…', escribiendo() ? { aviso: false } : undefined);
  }

  function tieneDatos(tbody) {
    const t = el(tbody);
    return !!t && t.rows && t.rows.length > 0 && t.rows[0].cells.length > 1;
  }

  window.CargaSuave = { mostrar, ocultar, envolver, tabla, tieneDatos, contenedorDe };
})();
