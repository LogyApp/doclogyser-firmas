/*
 * Modo "Ver como usuario" (ERP + Mi Portal Colaborador).
 * Se carga automáticamente desde theme.js en todas las vistas autenticadas.
 * - Si el usuario actual no tiene permiso (Config_Parametros), no pinta nada.
 * - Si hay una sesión de prueba activa, pinta un banner fijo superior con el usuario
 *   simulado, el modo (Solo lectura / Interactivo), botón para alternar modo,
 *   cambiar usuario y volver a la cuenta original.
 * - Expone window.abrirVerComo(tipoInicial) para el menú de perfil y accesos rápidos.
 */
(function () {
  if (window.__logyserVerComoInit) return;
  window.__logyserVerComoInit = true;

  const rutaActual = window.location.pathname || '/';
  if (['/login', '/logout', '/cambiar-clave', '/recuperar-clave', '/restablecer-clave'].includes(rutaActual)) {
    return;
  }

  const esPortalEmpleado = rutaActual === '/empleado' || rutaActual.startsWith('/empleado/');
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

  let estadoGlobal = null;
  let modalEl = null;
  let tipoTab = esPortalEmpleado ? 'empleado' : 'erp';
  let soloLecturaSel = true;
  let buscarTimer = null;

  function inyectarEstilos() {
    if (document.getElementById('vc-styles')) return;
    const style = document.createElement('style');
    style.id = 'vc-styles';
    style.textContent = `
      .vc-banner {
        position: fixed; top: 0; left: 0; right: 0; z-index: 99999;
        display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
        padding: 7px 14px; font-family: var(--font-base, Inter, system-ui, sans-serif);
        font-size: 13px; line-height: 1.3; color: #fff;
        background: #1B2A5E; border-bottom: 3px solid #F59E0B;
        box-shadow: 0 3px 12px rgba(0, 0, 0, .25);
      }
      .vc-banner.vc-interactivo { border-bottom-color: #EF4444; background: #2A1215; }
      .vc-banner-info { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
      .vc-badge {
        display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px; border-radius: 999px;
        font-weight: 700; font-size: 11px; letter-spacing: .3px; text-transform: uppercase;
        background: #F59E0B; color: #111827; white-space: nowrap;
      }
      .vc-banner.vc-interactivo .vc-badge { background: #EF4444; color: #fff; }
      .vc-who { font-weight: 600; color: #fff; }
      .vc-meta { color: rgba(255, 255, 255, .78); font-size: 12px; }
      .vc-banner-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
      .vc-btn {
        appearance: none; border: 1px solid rgba(255, 255, 255, .28); background: rgba(255, 255, 255, .1);
        color: #fff; padding: 4px 10px; border-radius: 6px; font-size: 12px; font-weight: 600;
        cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; gap: 5px;
        transition: background .15s ease, border-color .15s ease;
      }
      .vc-btn:hover { background: rgba(255, 255, 255, .2); border-color: rgba(255, 255, 255, .5); }
      .vc-btn:disabled { opacity: .6; cursor: wait; }
      .vc-btn-salir { background: #F55400; border-color: #F55400; color: #fff; }
      .vc-btn-salir:hover { background: #d94800; border-color: #d94800; }

      body.vc-con-banner { padding-top: var(--vc-banner-h, 44px) !important; }
      body.vc-con-banner .sidebar { top: var(--vc-banner-h, 44px) !important; height: calc(100vh - var(--vc-banner-h, 44px)) !important; }
      body.vc-con-banner .mobile-header { top: var(--vc-banner-h, 44px) !important; }

      .vc-fab {
        position: fixed; bottom: 16px; left: 16px; z-index: 99990;
        display: inline-flex; align-items: center; gap: 6px;
        padding: 8px 13px; border-radius: 999px; border: 1px solid rgba(27, 42, 94, .2);
        background: #1B2A5E; color: #fff; font-family: var(--font-base, Inter, system-ui, sans-serif);
        font-size: 12px; font-weight: 700; cursor: pointer;
        box-shadow: 0 4px 14px rgba(0, 0, 0, .22); transition: transform .15s ease, background .15s ease;
      }
      .vc-fab:hover { background: #F55400; transform: translateY(-1px); }

      .vc-overlay {
        position: fixed; inset: 0; z-index: 100000; background: rgba(15, 23, 42, .62);
        display: none; align-items: center; justify-content: center; padding: 16px;
        font-family: var(--font-base, Inter, system-ui, sans-serif);
      }
      .vc-overlay.vc-open { display: flex; }
      .vc-modal {
        width: 100%; max-width: 600px; max-height: 88vh; display: flex; flex-direction: column;
        background: var(--card-bg, #ffffff); color: var(--text, #111827);
        border: 1px solid var(--border, #e5e7eb); border-radius: 14px;
        box-shadow: 0 24px 50px rgba(0, 0, 0, .28); overflow: hidden;
      }
      .vc-modal-hd {
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
        padding: 14px 18px; background: #1B2A5E; color: #fff;
      }
      .vc-modal-hd h3 { margin: 0; font-size: 15px; font-weight: 700; display: flex; align-items: center; gap: 8px; }
      .vc-modal-close {
        background: rgba(255, 255, 255, .14); border: none; color: #fff; border-radius: 6px;
        padding: 4px 10px; font-size: 13px; font-weight: 600; cursor: pointer;
      }
      .vc-modal-close:hover { background: rgba(255, 255, 255, .26); }
      .vc-modal-body { padding: 16px 18px; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; }

      .vc-tabs { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
      .vc-tab {
        padding: 9px 12px; border-radius: 8px; border: 1px solid var(--border, #d1d5db);
        background: var(--bg, #f9fafb); color: var(--text, #374151); font-weight: 600; font-size: 13px;
        cursor: pointer; transition: all .15s ease;
      }
      .vc-tab.vc-active { background: #1B2A5E; border-color: #1B2A5E; color: #fff; }

      .vc-modo-box {
        display: grid; grid-template-columns: 1fr 1fr; gap: 8px;
        padding: 8px; border-radius: 10px; background: var(--bg, #f3f4f6); border: 1px solid var(--border, #e5e7eb);
      }
      .vc-modo-opt {
        display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; border-radius: 8px;
        border: 1.5px solid transparent; cursor: pointer; background: var(--card-bg, #fff);
        transition: border-color .15s ease;
      }
      .vc-modo-opt input { display: none; }
      .vc-modo-opt strong { font-size: 12.5px; color: var(--text, #111827); }
      .vc-modo-opt small { font-size: 11px; color: var(--text-muted, #6b7280); line-height: 1.3; }
      .vc-modo-opt.vc-sel-ro { border-color: #F59E0B; box-shadow: 0 0 0 2px rgba(245, 158, 11, .18); }
      .vc-modo-opt.vc-sel-rw { border-color: #EF4444; box-shadow: 0 0 0 2px rgba(239, 68, 68, .18); }

      .vc-search {
        width: 100%; padding: 10px 12px; border-radius: 8px; border: 1px solid var(--border, #d1d5db);
        background: var(--card-bg, #fff); color: var(--text, #111827); font-size: 13.5px; outline: none;
      }
      .vc-search:focus { border-color: var(--accent, #F55400); box-shadow: 0 0 0 3px rgba(245, 84, 0, .14); }

      .vc-list {
        display: flex; flex-direction: column; gap: 6px; min-height: 180px; max-height: 310px; overflow-y: auto;
      }
      .vc-item {
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
        padding: 10px 12px; border-radius: 8px; border: 1px solid var(--border, #e5e7eb);
        background: var(--card-bg, #fff); transition: border-color .15s ease, background .15s ease;
      }
      .vc-item:hover { border-color: var(--accent, #F55400); background: var(--bg, #f9fafb); }
      .vc-item-info { min-width: 0; }
      .vc-item-name { font-weight: 700; font-size: 13.5px; color: var(--text, #111827); }
      .vc-item-sub { font-size: 11.5px; color: var(--text-muted, #6b7280); margin-top: 2px; }
      .vc-item-btn {
        flex-shrink: 0; padding: 6px 12px; border-radius: 7px; border: none;
        background: var(--accent, #F55400); color: #fff; font-weight: 700; font-size: 12px; cursor: pointer;
      }
      .vc-item-btn:hover { opacity: .9; }
      .vc-item-btn:disabled { opacity: .55; cursor: wait; }
      .vc-empty { text-align: center; padding: 28px 12px; color: var(--text-muted, #6b7280); font-size: 13px; }
      .vc-error { color: #dc2626; font-size: 12.5px; font-weight: 600; display: none; }

      @media (max-width: 640px) {
        .vc-modo-box { grid-template-columns: 1fr; }
        .vc-banner { font-size: 12px; padding: 6px 10px; }
      }
    `;
    document.head.appendChild(style);
  }

  function actualizarAlturaBanner(banner) {
    if (!banner) return;
    const h = Math.ceil(banner.getBoundingClientRect().height);
    document.documentElement.style.setProperty('--vc-banner-h', `${h}px`);
  }

  function pintarBanner(tipo, info) {
    inyectarEstilos();
    const existente = document.getElementById('vc-banner');
    if (existente) existente.remove();

    const obj = info.objetivo || {};
    const soloLectura = Boolean(info.soloLectura);
    const banner = document.createElement('div');
    banner.id = 'vc-banner';
    banner.className = `vc-banner${soloLectura ? '' : ' vc-interactivo'}`;

    const detalles = tipo === 'empleado'
      ? [obj.cargo, obj.operacion, obj.identificacion ? `CC ${obj.identificacion}` : ''].filter(Boolean).join(' · ')
      : [obj.rol, obj.operacion, obj.regional].filter((x) => x && x !== '—').join(' · ');

    const etiquetaTipo = tipo === 'empleado' ? 'Portal Colaborador' : 'ERP';

    banner.innerHTML = `
      <div class="vc-banner-info">
        <span class="vc-badge">${soloLectura ? '🔒 Solo lectura' : '⚡ Interactivo'}</span>
        <span class="vc-who">Viendo como (${etiquetaTipo}): ${esc(obj.nombre || obj.id || '')}</span>
        ${detalles ? `<span class="vc-meta">(${esc(detalles)})</span>` : ''}
      </div>
      <div class="vc-banner-actions">
        ${tipo === 'erp' && rutaActual !== '/home' ? '<a class="vc-btn" href="/home">Inicio</a>' : ''}
        <button type="button" class="vc-btn" data-vc-toggle-modo>
          ${soloLectura ? 'Pasar a Interactivo' : 'Volver a Solo lectura'}
        </button>
        <button type="button" class="vc-btn" data-vc-cambiar>Cambiar usuario</button>
        <button type="button" class="vc-btn vc-btn-salir" data-vc-salir>Volver a mi cuenta</button>
      </div>
    `;

    document.body.prepend(banner);
    document.body.classList.add('vc-con-banner');
    actualizarAlturaBanner(banner);
    window.addEventListener('resize', () => actualizarAlturaBanner(banner));

    banner.querySelector('[data-vc-toggle-modo]').addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      const nuevoSoloLectura = !soloLectura;
      if (!nuevoSoloLectura) {
        const ok = window.confirm(
          'Vas a cambiar a modo INTERACTIVO.\n\nLas acciones que ejecutes (guardar, aprobar, enviar correos) afectarán datos reales en producción.\n\n¿Deseas continuar?'
        );
        if (!ok) return;
      }
      btn.disabled = true;
      try {
        const r = await fetch('/auth/ver-como/modo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
          body: JSON.stringify({ tipo, soloLectura: nuevoSoloLectura }),
        });
        const d = await r.json();
        if (!r.ok || !d.ok) throw new Error(d.error || 'No se pudo cambiar el modo.');
        info.soloLectura = nuevoSoloLectura;
        pintarBanner(tipo, info);
      } catch (err) {
        alert(err.message);
        btn.disabled = false;
      }
    });

    banner.querySelector('[data-vc-cambiar]').addEventListener('click', () => {
      abrirModal(tipo);
    });

    banner.querySelector('[data-vc-salir]').addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Saliendo...';
      try {
        const r = await fetch('/auth/ver-como/salir', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        });
        const d = await r.json();
        if (tipo === 'erp' && !esPortalEmpleado) {
          window.location.reload();
        } else {
          window.location.assign((d && d.redirectTo) || '/home');
        }
      } catch {
        window.location.assign('/home');
      }
    });
  }

  function pintarFabSiNecesario() {
    if (document.getElementById('vc-fab')) return;
    // En módulos que no tienen el modal estándar de app-launcher-profile (Nómina y Portal Colaborador),
    // mostramos un botón flotante discreto para abrir "Ver como" en 1 clic.
    const requiereFab = esPortalEmpleado || rutaActual === '/nomina' || rutaActual.startsWith('/nomina/');
    if (!requiereFab) return;

    inyectarEstilos();
    const fab = document.createElement('button');
    fab.id = 'vc-fab';
    fab.type = 'button';
    fab.className = 'vc-fab';
    fab.title = 'Probar vistas y permisos como otro usuario o colaborador';
    fab.innerHTML = '👁️ Ver como…';
    fab.addEventListener('click', () => abrirModal(esPortalEmpleado ? 'empleado' : 'erp'));
    document.body.appendChild(fab);
  }

  function crearModal() {
    if (modalEl) return modalEl;
    inyectarEstilos();
    const overlay = document.createElement('div');
    overlay.className = 'vc-overlay';
    overlay.innerHTML = `
      <div class="vc-modal" role="dialog" aria-modal="true" aria-labelledby="vc-title">
        <div class="vc-modal-hd">
          <h3 id="vc-title">👁️ Ver como usuario (Modo prueba)</h3>
          <button type="button" class="vc-modal-close" data-vc-close>Cerrar ×</button>
        </div>
        <div class="vc-modal-body">
          <div class="vc-tabs">
            <button type="button" class="vc-tab" data-vc-tab="erp">🏢 Usuarios ERP</button>
            <button type="button" class="vc-tab" data-vc-tab="empleado">👤 Mi Portal Colaborador</button>
          </div>
          <div class="vc-modo-box">
            <label class="vc-modo-opt vc-sel-ro" data-vc-modo-card="ro">
              <input type="radio" name="vc-modo" value="ro" checked>
              <strong>🔒 Solo lectura (recomendado)</strong>
              <small>Permite ver vistas, menús y filtros. Bloquea guardados y envíos.</small>
            </label>
            <label class="vc-modo-opt" data-vc-modo-card="rw">
              <input type="radio" name="vc-modo" value="rw">
              <strong>⚡ Interactivo</strong>
              <small>Permite ejecutar acciones reales en la base de datos.</small>
            </label>
          </div>
          <input type="search" class="vc-search" data-vc-search placeholder="Buscar por nombre, cédula, rol, cargo u operación...">
          <div class="vc-error" data-vc-error></div>
          <div class="vc-list" data-vc-list>
            <div class="vc-empty">Cargando...</div>
          </div>
        </div>
      </div>
    `;

    const cerrar = () => overlay.classList.remove('vc-open');
    overlay.addEventListener('click', (e) => { if (e.target === overlay) cerrar(); });
    overlay.querySelector('[data-vc-close]').addEventListener('click', cerrar);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && overlay.classList.contains('vc-open')) cerrar(); });

    overlay.querySelectorAll('[data-vc-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        tipoTab = btn.dataset.vcTab;
        actualizarTabsYModo();
        cargarLista(overlay.querySelector('[data-vc-search]').value);
      });
    });

    overlay.querySelectorAll('input[name="vc-modo"]').forEach((radio) => {
      radio.addEventListener('change', () => {
        soloLecturaSel = radio.value === 'ro';
        actualizarTabsYModo();
      });
    });

    const input = overlay.querySelector('[data-vc-search]');
    input.addEventListener('input', () => {
      clearTimeout(buscarTimer);
      buscarTimer = setTimeout(() => cargarLista(input.value), 220);
    });

    document.body.appendChild(overlay);
    modalEl = overlay;
    return overlay;
  }

  function actualizarTabsYModo() {
    if (!modalEl) return;
    modalEl.querySelectorAll('[data-vc-tab]').forEach((b) => {
      b.classList.toggle('vc-active', b.dataset.vcTab === tipoTab);
    });
    const cardRo = modalEl.querySelector('[data-vc-modo-card="ro"]');
    const cardRw = modalEl.querySelector('[data-vc-modo-card="rw"]');
    cardRo.classList.toggle('vc-sel-ro', soloLecturaSel);
    cardRw.classList.toggle('vc-sel-rw', !soloLecturaSel);
    cardRo.querySelector('input').checked = soloLecturaSel;
    cardRw.querySelector('input').checked = !soloLecturaSel;
    const search = modalEl.querySelector('[data-vc-search]');
    search.placeholder = tipoTab === 'empleado'
      ? 'Buscar colaborador activo por nombre, cédula, cargo u operación...'
      : 'Buscar usuario ERP por nombre, ID, rol, cargo u operación...';
  }

  async function cargarLista(q) {
    if (!modalEl) return;
    const listEl = modalEl.querySelector('[data-vc-list]');
    const errEl = modalEl.querySelector('[data-vc-error]');
    errEl.style.display = 'none';
    listEl.innerHTML = '<div class="vc-empty">Buscando...</div>';
    try {
      const url = `/auth/ver-como/buscar?tipo=${encodeURIComponent(tipoTab)}&q=${encodeURIComponent(q || '')}`;
      const r = await fetch(url, { headers: { 'Accept': 'application/json' } });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || 'No se pudo consultar la lista.');
      if (!d.items || !d.items.length) {
        listEl.innerHTML = '<div class="vc-empty">No se encontraron coincidencias.</div>';
        return;
      }
      listEl.innerHTML = d.items.map((item) => {
        const idObj = tipoTab === 'empleado' ? item.identificacion : item.id;
        const meta = tipoTab === 'empleado'
          ? [item.cargo, item.operacion, item.regional, `CC ${item.identificacion}`].filter((x) => x && x !== '—').join(' · ')
          : [item.rol, item.cargo, item.operacion, item.regional, item.identificacion ? `CC ${item.identificacion}` : item.id].filter((x) => x && x !== '—').join(' · ');
        return `
          <div class="vc-item">
            <div class="vc-item-info">
              <div class="vc-item-name">${esc(item.nombre)}</div>
              <div class="vc-item-sub">${esc(meta)}</div>
            </div>
            <button type="button" class="vc-item-btn" data-vc-elegir="${esc(idObj)}">Probar →</button>
          </div>
        `;
      }).join('');

      listEl.querySelectorAll('[data-vc-elegir]').forEach((btn) => {
        btn.addEventListener('click', () => iniciarVerComo(btn.dataset.vcElegir, btn));
      });
    } catch (err) {
      listEl.innerHTML = '';
      errEl.textContent = err.message;
      errEl.style.display = 'block';
    }
  }

  async function iniciarVerComo(id, btn) {
    const errEl = modalEl.querySelector('[data-vc-error]');
    errEl.style.display = 'none';
    if (!soloLecturaSel) {
      const ok = window.confirm(
        'Vas a ingresar en modo INTERACTIVO.\n\nLas acciones que ejecutes afectarán datos reales en producción.\n\n¿Deseas continuar?'
      );
      if (!ok) return;
    }
    btn.disabled = true;
    btn.textContent = 'Entrando...';
    try {
      const r = await fetch('/auth/ver-como/iniciar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ tipo: tipoTab, id, soloLectura: soloLecturaSel }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || 'No se pudo iniciar la prueba.');
      if (tipoTab === 'empleado') {
        window.location.assign('/empleado');
      } else if (esPortalEmpleado) {
        window.location.assign('/home');
      } else {
        window.location.reload();
      }
    } catch (err) {
      errEl.textContent = err.message;
      errEl.style.display = 'block';
      btn.disabled = false;
      btn.textContent = 'Probar →';
    }
  }

  function abrirModal(tipoInicial) {
    if (tipoInicial === 'erp' || tipoInicial === 'empleado') {
      tipoTab = tipoInicial;
    } else {
      tipoTab = esPortalEmpleado ? 'empleado' : 'erp';
    }
    soloLecturaSel = true;
    const overlay = crearModal();
    actualizarTabsYModo();
    overlay.classList.add('vc-open');
    const search = overlay.querySelector('[data-vc-search]');
    search.value = '';
    cargarLista('');
    setTimeout(() => search.focus(), 40);
  }

  window.abrirVerComo = abrirModal;

  async function init() {
    try {
      const r = await fetch('/auth/ver-como/estado', { headers: { 'Accept': 'application/json' } });
      if (!r.ok) return;
      const data = await r.json();
      if (!data || !data.ok || !data.puedeVerComo) return;
      estadoGlobal = data;

      const activoAqui = esPortalEmpleado
        ? (data.empleado && data.empleado.activa ? { tipo: 'empleado', info: data.empleado } : null)
        : (data.erp && data.erp.activa ? { tipo: 'erp', info: data.erp } : null);

      if (activoAqui) {
        pintarBanner(activoAqui.tipo, activoAqui.info);
      } else {
        pintarFabSiNecesario();
      }
    } catch {
      // Silencioso si no hay sesión o red
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
