/*
 * Carga suave (componente común del ERP). Estilos: /css/carga-suave.css.
 *
 *   CargaSuave.mostrar(contenedor, 'Cargando…')   atenúa lo que ya se ve y pone el aviso encima
 *   CargaSuave.mostrar(contenedor, '', { aviso: false })   solo atenúa (búsqueda al escribir)
 *   CargaSuave.ocultar(contenedor)                 quita el aviso y hace aparecer lo nuevo (0,2 s)
 *   CargaSuave.ocultar(contenedor, { fundido: false })      sin fundido (búsqueda al escribir)
 *   await CargaSuave.envolver(contenedor, () => cargarDatos(), 'Cargando…')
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

  window.CargaSuave = { mostrar, ocultar, envolver };
})();
