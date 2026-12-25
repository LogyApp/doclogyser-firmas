/*
 * Tarjetas en el celular (componente común). Ver /css/tabla-tarjetas.css.
 * Uso: <table class="tarjetas-movil"> y cargar este script en el <head>.
 * - Pone data-label en cada celda con el nombre de su columna (del <thead>), y lo actualiza
 *   cada vez que la tabla se vuelve a pintar. Un <th data-label="..."> manda sobre el texto.
 * - Marca como título de la tarjeta la primera celda con datos (o la que tenga .tt-titulo-col
 *   en su <th>).
 * - Marcas por columna en el <th>: tt-ocultar (no sale en la tarjeta), tt-acciones (sale al
 *   final, sin nombre: botones), tt-sel (casilla de selección, en la esquina).
 * - Campos fijos: si la tabla tiene la clase "tt-campos", la tarjeta muestra solo las celdas
 *   <td class="tt-campo" data-label="..."> que la página agrega al final de cada fila (más la
 *   casilla .col-sel y las celdas .tt-siempre). En filas y en computador esas celdas no se ven.
 * - Pone arriba de la tabla el selector Tarjetas / Filas (solo se ve en el celular). La
 *   elección se guarda en el equipo y vale para todas las tablas.
 */
(function () {
  'use strict';
  const CLAVE = 'logyser-vista-movil';
  const root = document.documentElement;

  function leerVista() {
    try { return localStorage.getItem(CLAVE) === 'filas' ? 'filas' : 'tarjetas'; } catch (e) { return 'tarjetas'; }
  }
  root.setAttribute('data-vista-movil', leerVista());

  function textoEncabezado(th) {
    if (th.dataset && th.dataset.label !== undefined) return th.dataset.label;
    const copia = th.cloneNode(true);
    copia.querySelectorAll('.sort-indicator, .th-resize, input, select, button, svg').forEach((n) => n.remove());
    return copia.textContent.replace(/[▲▼↑↓⇅]/g, '').replace(/\s+/g, ' ').trim();
  }

  function etiquetar(tabla) {
    const fila = tabla.tHead && tabla.tHead.rows[tabla.tHead.rows.length - 1];
    if (!fila) return;
    const etiquetas = [];
    const marcas = [];
    let columnaTitulo = -1;
    Array.from(fila.cells).forEach((th) => {
      const span = th.colSpan || 1;
      const texto = textoEncabezado(th);
      const m = {
        ocultar: th.classList.contains('tt-ocultar'),
        acciones: th.classList.contains('tt-acciones'),
        sel: th.classList.contains('tt-sel'),
      };
      if (th.classList.contains('tt-titulo-col') && columnaTitulo < 0) columnaTitulo = etiquetas.length;
      for (let i = 0; i < span; i++) { etiquetas.push(texto); marcas.push(m); }
    });
    const conCampos = tabla.classList.contains('tt-campos');
    Array.from(tabla.tBodies).forEach((tbody) => {
      Array.from(tbody.rows).forEach((tr) => {
        let col = 0;
        let titulo = null;
        Array.from(tr.cells).forEach((td) => {
          if (td.classList.contains('tt-campo')) {
            td.classList.remove('tt-titulo');
            if (conCampos && !titulo) titulo = td;
            return;
          }
          const unaCelda = !(td.hasAttribute('colspan') && td.colSpan > 1);
          const m = (unaCelda && marcas[col]) || {};
          const etiqueta = unaCelda && !m.acciones && !m.sel ? (etiquetas[col] || '') : '';
          if (td.dataset.label !== etiqueta) td.dataset.label = etiqueta;
          td.classList.remove('tt-titulo');
          td.classList.toggle('tt-oculto', !!m.ocultar);
          if (m.acciones) td.classList.add('tt-siempre');
          td.classList.toggle('tt-sel-celda', !!m.sel);
          if (!conCampos && !titulo && !td.classList.contains('col-sel') && !m.ocultar && !m.acciones && !m.sel && unaCelda) {
            if (columnaTitulo >= 0 ? col === columnaTitulo : td.textContent.trim() !== '') titulo = td;
          }
          col += td.colSpan || 1;
        });
        if (titulo) titulo.classList.add('tt-titulo');
      });
    });
  }

  const ICONOS = {
    tarjetas: '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7"></rect><rect x="14" y="3" width="7" height="7"></rect><rect x="14" y="14" width="7" height="7"></rect><rect x="3" y="14" width="7" height="7"></rect></svg>',
    filas: '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="8" y1="6" x2="21" y2="6"></line><line x1="8" y1="12" x2="21" y2="12"></line><line x1="8" y1="18" x2="21" y2="18"></line><line x1="3" y1="6" x2="3.01" y2="6"></line><line x1="3" y1="12" x2="3.01" y2="12"></line><line x1="3" y1="18" x2="3.01" y2="18"></line></svg>',
  };

  function pintarSelectores() {
    const vista = leerVista();
    document.querySelectorAll('.tt-selector button').forEach((b) => {
      const activo = b.dataset.vista === vista;
      b.classList.toggle('activo', activo);
      b.setAttribute('aria-pressed', activo ? 'true' : 'false');
    });
  }

  function cambiarVista(vista) {
    try { localStorage.setItem(CLAVE, vista); } catch (e) {}
    root.setAttribute('data-vista-movil', vista);
    pintarSelectores();
  }

  function ponerSelector(tabla) {
    const caja = tabla.closest('.table-container') || tabla;
    if (caja.previousElementSibling && caja.previousElementSibling.classList.contains('tt-selector')) return;
    const div = document.createElement('div');
    div.className = 'tt-selector';
    div.setAttribute('role', 'group');
    div.setAttribute('aria-label', 'Forma de ver la tabla');
    const botones = `<button type="button" data-vista="tarjetas" title="Ver en tarjetas" aria-label="Ver en tarjetas">${ICONOS.tarjetas}</button>`
      + `<button type="button" data-vista="filas" title="Ver en filas" aria-label="Ver en filas">${ICONOS.filas}</button>`;
    if (tabla.classList.contains('tt-contacto')) {
      div.classList.add('tt-segmentado');
      div.innerHTML = `<span class="tt-texto">Ver como</span><span class="tt-grupo">${botones}</span>`;
    } else {
      div.innerHTML = '<span class="tt-texto">Ver como</span>' + botones;
    }
    div.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-vista]');
      if (b) cambiarVista(b.dataset.vista);
    });
    caja.parentNode.insertBefore(div, caja);
  }

  const registradas = new WeakSet();
  function registrar(tabla) {
    if (!tabla || registradas.has(tabla)) return;
    registradas.add(tabla);
    ponerSelector(tabla);
    etiquetar(tabla);
    let pendiente = false;
    new MutationObserver(() => {
      if (pendiente) return;
      pendiente = true;
      requestAnimationFrame(() => { pendiente = false; etiquetar(tabla); });
    }).observe(tabla, { childList: true, subtree: true });
    pintarSelectores();
  }

  function iniciar() { document.querySelectorAll('table.tarjetas-movil').forEach(registrar); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();

  // Otra pestaña cambió la vista
  window.addEventListener('storage', (e) => {
    if (e.key === CLAVE) { root.setAttribute('data-vista-movil', leerVista()); pintarSelectores(); }
  });

  // ── Menú de acciones (botón ⋯ de las tarjetas) ──
  // TablaTarjetas.abrirMenu(boton, [{ texto, icono, peligro, accion }]): lista flotante junto al
  // botón; se cierra al tocar fuera, al desplazar o con Escape.
  let menuAbierto = null;
  function cerrarMenu() {
    if (!menuAbierto) return;
    menuAbierto.el.remove();
    if (menuAbierto.boton) menuAbierto.boton.setAttribute('aria-expanded', 'false');
    menuAbierto = null;
    document.removeEventListener('pointerdown', alTocarFuera, true);
    window.removeEventListener('scroll', cerrarMenu, true);
    window.removeEventListener('resize', cerrarMenu);
  }
  function alTocarFuera(e) { if (menuAbierto && !menuAbierto.el.contains(e.target) && e.target !== menuAbierto.boton) cerrarMenu(); }
  function abrirMenu(boton, items) {
    const mismo = menuAbierto && menuAbierto.boton === boton;
    cerrarMenu();
    if (mismo || !items || !items.length) return;
    const el = document.createElement('div');
    el.className = 'tt-menu';
    el.setAttribute('role', 'menu');
    items.forEach((it) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tt-menu-item' + (it.peligro ? ' tt-peligro' : '');
      b.setAttribute('role', 'menuitem');
      b.innerHTML = `<span class="tt-menu-icono" aria-hidden="true">${it.icono || ''}</span><span>${it.texto}</span>`;
      b.addEventListener('click', (e) => { e.stopPropagation(); cerrarMenu(); try { it.accion(); } catch (err) { console.error(err); } });
      el.appendChild(b);
    });
    document.body.appendChild(el);
    const r = boton.getBoundingClientRect();
    const ancho = el.offsetWidth, alto = el.offsetHeight;
    let top = r.bottom + 6;
    if (top + alto > window.innerHeight - 8) top = Math.max(8, r.top - alto - 6);
    const left = Math.max(8, Math.min(r.right - ancho, window.innerWidth - ancho - 8));
    el.style.top = top + 'px';
    el.style.left = left + 'px';
    boton.setAttribute('aria-expanded', 'true');
    menuAbierto = { el, boton };
    setTimeout(() => {
      document.addEventListener('pointerdown', alTocarFuera, true);
      window.addEventListener('scroll', cerrarMenu, true);
      window.addEventListener('resize', cerrarMenu);
    }, 0);
    const primero = el.querySelector('button');
    if (primero) primero.focus({ preventScroll: true });
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') cerrarMenu(); });

  // ── Ayudas para la tarjeta tipo contacto (tabla con clases tt-campos tt-contacto) ──
  const ICONO_MENU = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"></circle><circle cx="12" cy="12" r="2"></circle><circle cx="19" cy="12" r="2"></circle></svg>';
  const escapar = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Cuadro con dos iniciales. tono: success | warning | danger | info
  function avatarIniciales(texto, tono) {
    const palabras = String(texto || '').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).filter(Boolean);
    const ini = palabras.length ? (palabras[0][0] + (palabras[1] ? palabras[1][0] : (palabras[0][1] || ''))).toUpperCase() : '—';
    return `<span class="ttc-avatar"${tono ? ` data-tono="${tono}"` : ''}>${escapar(ini)}</span>`;
  }
  // { avatar, linea1, linea2, linea3, linea4, lado, menu }: textos en HTML ya escapado; menu = código JS del
  // botón ⋯ (vacío si no hay acciones). Devuelve la celda <td class="tt-campo tt-contacto-celda">.
  function celdaContacto(o) {
    return `<td class="tt-campo tt-contacto-celda" data-label=""><div class="ttc">${o.avatar || ''}`
      + `<div class="ttc-cuerpo"><div class="ttc-linea1"><strong>${o.linea1 || '—'}</strong></div>`
      + (o.linea2 ? `<div class="ttc-linea2">${o.linea2}</div>` : '')
      + (o.linea3 ? `<div class="ttc-linea2">${o.linea3}</div>` : '')
      + (o.linea4 ? `<div class="ttc-linea2">${o.linea4}</div>` : '')
      + `</div>${o.lado ? `<div class="ttc-lado">${o.lado}</div>` : ''}`
      + (o.menu ? `<button type="button" class="ttc-menu" aria-label="Acciones" aria-haspopup="menu" aria-expanded="false" onclick="event.stopPropagation(); ${o.menu}">${ICONO_MENU}</button>` : '')
      + '</div></td>';
  }

  window.TablaTarjetas = { registrar, etiquetar, cambiarVista, abrirMenu, cerrarMenu, celdaContacto, avatarIniciales, escapar, ICONO_MENU };
})();
