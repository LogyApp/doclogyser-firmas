(() => {
  const params = new URLSearchParams(window.location.search);
  let usuario = params.get('usuario') || (window.CONFIG && window.CONFIG.usuarioId) || (window.APP_CONFIG && window.APP_CONFIG.usuarioId) || '';

  const currentModule = window.location.pathname.split('/').filter(Boolean)[0] || '';
  const homeModules = new Set(['home', 'nomina', 'facturacion', 'contabilidad', 'sst', 'talenthub', 'cloud-docs', 'inventario', 'cajaoperativa', 'configuracion', 'auditoria']);
  const NOMBRE_MODULO = { home: 'Home', nomina: 'Nómina', facturacion: 'Facturación', contabilidad: 'Contabilidad', sst: 'SST', talenthub: 'TalentHub', 'cloud-docs': 'Cloud Docs', inventario: 'Inventario', cajaoperativa: 'Caja Operativa', configuracion: 'Configuración', auditoria: 'Auditoría de cambios' };
  const defaultPhoto = 'https://storage.googleapis.com/logyser-recursos-corporativos/firmas-corporativas/fotos-empleados/usuario.png';
  const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const norm = value => String(value == null ? '' : value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  let profile = null;
  let preferenciasUI = { tema: 'sistema', colorAcento: '#F55400', densidad: 'comoda' };
  let recentSignature = null;
  let signatureChanged = false;
  let canvasReady = false;
  const dirtyForms = new WeakSet();

  function controlPerteneceAFiltro(control) {
    return Boolean(control.closest('[class*="filter" i], [id*="filter" i], [class*="search" i], [id*="search" i]'));
  }

  function markFormAsActive(event) {
    const control = event.target;
    if (!(control instanceof Element) || controlPerteneceAFiltro(control)) return;
    const form = control.closest('form');
    if (form) dirtyForms.add(form);
  }
  document.addEventListener('input', markFormAsActive, true);
  document.addEventListener('change', markFormAsActive, true);
  document.addEventListener('focusin', markFormAsActive, true);
  document.addEventListener('reset', event => {
    if (event.target instanceof HTMLFormElement) dirtyForms.delete(event.target);
  }, true);

  function visible(element) {
    if (!element || !element.isConnected) return false;
    const style = getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden' && element.getClientRects().length > 0;
  }

  function formHasChanges(form) {
    return dirtyForms.has(form);
  }

  function processIsActive() {
    const busyLabels = /guardando|procesando|enviando|cargando|generando|subiendo|actualizando|eliminando/i;
    const busyButton = [...document.querySelectorAll('button:disabled')].some(button => busyLabels.test(button.textContent || ''));
    const visibleLoader = [...document.querySelectorAll('.loading-overlay, .loading-screen, #global-loader, #loading-overlay, #loading')].some(visible);
    const activeModal = [...document.querySelectorAll('.modal-overlay.open, .modal-full-overlay.open, .alp-overlay.alp-visible, .modal-overlay[style*="display: flex"], .modal-overlay[style*="display:flex"]')].some(visible);
    return busyButton || visibleLoader || activeModal;
  }

  function confirmarSalidaModulo() {
    const dirty = [...document.forms].some(formHasChanges);
    if (!dirty && !processIsActive()) return true;
    const message = processIsActive()
      ? 'Hay un formulario abierto o un proceso en curso. Si vuelves al inicio, podrías perder los cambios o interrumpirlo. ¿Deseas continuar?'
      : 'Hay cambios sin guardar en un formulario. Si vuelves al inicio, se perderán. ¿Deseas continuar?';
    return window.confirm(message);
  }

  function volverAlInicioModulo() {
    if (!homeModules.has(currentModule) || !confirmarSalidaModulo()) return;
    const destino = new URL(`/${currentModule}`, window.location.origin);
    window.location.assign(destino.toString());
  }

  function activarLogoComoInicio(image) {
    image.style.cursor = 'pointer';
    image.title = `Volver al inicio de ${NOMBRE_MODULO[currentModule] || 'este módulo'}`;
    image.setAttribute('role', 'link');
    image.tabIndex = 0;
    image.setAttribute('aria-label', image.title);
    image.addEventListener('click', volverAlInicioModulo);
    image.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        volverAlInicioModulo();
      }
    });
  }

  // Módulos y pestañas del menú OTROS según el rol del usuario (Maestro_Menu, /perfil/api/menu).
  // Las direcciones ya traen el usuario. No se muestra el módulo en el que está la persona.
  async function cargarMenuOtros() {
    try {
      const qs = usuario ? `?usuario=${encodeURIComponent(usuario)}` : '';
      const response = await fetch(`/perfil/api/menu${qs}`);
      const data = await response.json();
      if (!response.ok || !data.ok) return null;
      const modulo = url => String(url || '').split('?')[0].split('/').filter(Boolean)[0] || '';
      return data.modulos.filter(m => m.items.length && modulo(m.items[0].url) !== currentModule);
    } catch (error) {
      console.warn('[módulos] No se pudo cargar el menú:', error);
      return null;
    }
  }

  function filtrarItemsMenu(modulos, consulta) {
    const palabras = norm(consulta).split(' ').filter(Boolean);
    if (!palabras.length) return [];
    const resultados = [];
    modulos.forEach(m => {
      m.items.forEach(i => {
        const texto = norm(`${m.nombre} ${i.etiqueta}`);
        if (palabras.every(p => texto.includes(p))) {
          resultados.push({ modulo: m.nombre, icono: m.icono, etiqueta: i.etiqueta, url: i.url });
        }
      });
    });
    return resultados;
  }

  function pintarMenuOtros(body, modulos, consulta = '') {
    if (!modulos) { body.innerHTML = '<div class="alp-link">No se pudo cargar el menú.</div>'; return; }
    if (!modulos.length) { body.innerHTML = '<div class="alp-link">No tienes otros módulos asignados.</div>'; return; }
    const q = String(consulta || '').trim();
    if (q) {
      const items = filtrarItemsMenu(modulos, q);
      if (!items.length) {
        body.innerHTML = `<div class="alp-empty">Sin coincidencias para "${esc(q)}".</div>`;
        return;
      }
      body.innerHTML = `<div class="alp-search-list">${items.map((item, idx) => `
        <a class="alp-search-item${idx === 0 ? ' alp-active' : ''}" href="${esc(item.url)}">
          <span class="alp-symbol">${esc(item.icono)}</span>
          <span class="alp-search-meta">
            <span class="alp-search-label">${esc(item.etiqueta)}</span>
            ${item.etiqueta !== item.modulo ? `<span class="alp-search-mod">${esc(item.modulo)}</span>` : ''}
          </span>
        </a>`).join('')}</div>`;
      return;
    }
    body.innerHTML = modulos.map(m => {
      // Un módulo de un solo enlace con su mismo nombre (p. ej. Directorio) va como enlace directo.
      if (m.items.length === 1 && m.items[0].etiqueta === m.nombre) {
        return `<a class="alp-link alp-directorio-link" href="${esc(m.items[0].url)}"><span class="alp-symbol">${esc(m.icono)}</span>${esc(m.nombre)}</a>`;
      }
      return `
          <details class="alp-group">
            <summary><span class="alp-symbol">${esc(m.icono)}</span>${esc(m.nombre)}</summary>
            <div class="alp-links">${m.items.map(i => `<a class="alp-link" href="${esc(i.url)}">${esc(i.etiqueta)}</a>`).join('')}</div>
          </details>`;
    }).join('');
    body.querySelectorAll('.alp-group').forEach(group => group.addEventListener('toggle', () => {
      if (group.open) body.querySelectorAll('.alp-group').forEach(other => { if (other !== group) other.open = false; });
    }));
  }

  function createLauncher(sidebar, brand) {
    const launcher = document.createElement('div');
    launcher.className = 'alp-shell';
    launcher.innerHTML = `
      <button type="button" class="alp-trigger" aria-label="Abrir otros módulos" aria-expanded="false" aria-controls="alp-module-panel" title="Otros módulos">
        <span class="alp-grid" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span>
        <span class="alp-caption" aria-hidden="true">OTROS</span>
      </button>
      <div class="alp-panel" id="alp-module-panel" aria-label="Otros módulos">
        <div class="alp-panel-head">
          <div class="alp-panel-title">Otros módulos</div>
          <div class="alp-search-wrap">
            <input type="search" class="alp-search" placeholder="Buscar módulo o vista…" aria-label="Buscar módulo o vista" autocomplete="off">
            <button type="button" class="alp-search-clear" aria-label="Limpiar búsqueda" title="Limpiar">×</button>
          </div>
        </div>
        <div class="alp-panel-body"></div>
      </div>`;
    const button = launcher.querySelector('.alp-trigger');
    const panel = launcher.querySelector('.alp-panel');
    const searchInput = launcher.querySelector('.alp-search');
    const clearBtn = launcher.querySelector('.alp-search-clear');
    const body = launcher.querySelector('.alp-panel-body');
    let modulosCargados = null;

    function actualizarBusqueda() {
      const q = searchInput.value;
      clearBtn.classList.toggle('alp-visible', q.length > 0);
      if (modulosCargados !== null) pintarMenuOtros(body, modulosCargados, q);
    }

    function moverSeleccion(delta) {
      const items = [...body.querySelectorAll('.alp-search-item')];
      if (!items.length) return;
      const actual = items.findIndex(el => el.classList.contains('alp-active'));
      const siguiente = actual < 0 ? (delta > 0 ? 0 : items.length - 1) : (actual + delta + items.length) % items.length;
      items.forEach((el, idx) => el.classList.toggle('alp-active', idx === siguiente));
      items[siguiente].scrollIntoView({ block: 'nearest' });
    }

    searchInput.addEventListener('input', actualizarBusqueda);
    searchInput.addEventListener('keydown', event => {
      if (event.key === 'ArrowDown') { event.preventDefault(); moverSeleccion(1); }
      else if (event.key === 'ArrowUp') { event.preventDefault(); moverSeleccion(-1); }
      else if (event.key === 'Enter' && searchInput.value.trim()) {
        const activo = body.querySelector('.alp-search-item.alp-active') || body.querySelector('.alp-search-item');
        if (activo) { event.preventDefault(); closeLauncher(); window.location.assign(activo.href); }
      } else if (event.key === 'Escape' && searchInput.value) {
        event.preventDefault();
        event.stopPropagation();
        searchInput.value = '';
        actualizarBusqueda();
      }
    });
    clearBtn.addEventListener('click', event => {
      event.stopPropagation();
      searchInput.value = '';
      actualizarBusqueda();
      searchInput.focus();
    });

    button.addEventListener('click', event => {
      event.stopPropagation();
      const open = !panel.classList.contains('alp-open');
      panel.classList.toggle('alp-open', open);
      button.setAttribute('aria-expanded', String(open));
      if (open) {
        if (window.matchMedia && window.matchMedia('(pointer: fine)').matches) {
          setTimeout(() => searchInput.focus(), 20);
        }
      } else if (searchInput.value) {
        searchInput.value = '';
        actualizarBusqueda();
      }
    });
    cargarMenuOtros().then(modulos => {
      modulosCargados = modulos;
      pintarMenuOtros(body, modulos, searchInput.value);
    });
    panel.addEventListener('click', event => { if (event.target.closest('a')) closeLauncher(); });
    document.addEventListener('click', event => { if (!launcher.contains(event.target)) closeLauncher(); });
    document.addEventListener('keydown', event => { if (event.key === 'Escape') closeLauncher(); });
    function closeLauncher() {
      panel.classList.remove('alp-open');
      button.setAttribute('aria-expanded', 'false');
      if (searchInput.value) { searchInput.value = ''; actualizarBusqueda(); }
    }

    brand.classList.add('alp-brand');
    brand.style.justifyContent = 'space-between';
    brand.appendChild(launcher);

    if (sidebar) {
      const nav = sidebar.querySelector('.nav-list');
      const profileCard = document.createElement('div');
      profileCard.className = 'alp-profile';
      profileCard.innerHTML = `
        <button type="button" class="alp-profile-trigger" aria-label="Abrir perfil y editar firma">
          <img class="alp-avatar" alt="Foto de perfil">
          <span class="alp-profile-meta"><span class="alp-profile-name"></span><span class="alp-profile-caption">Mi perfil corporativo</span></span>
          <span class="alp-profile-chevron" aria-hidden="true">›</span>
        </button>`;
      profileCard.querySelector('button').addEventListener('click', openProfile);
      if (nav) sidebar.insertBefore(profileCard, nav);
      else sidebar.insertBefore(profileCard, launcher.nextSibling);
    }
    return launcher;
  }

  function createProfileModal() {
    const overlay = document.createElement('div');
    overlay.className = 'alp-overlay';
    overlay.innerHTML = `
      <section class="alp-modal" role="dialog" aria-modal="true" aria-labelledby="alp-modal-title">
        <header class="alp-modal-head"><span id="alp-modal-title">Mi perfil corporativo</span><button type="button" aria-label="Cerrar">Cerrar ×</button></header>
        <div class="alp-modal-body">
          <div class="alp-view">
            <div class="alp-view-hero"><img class="alp-photo-large" alt="Foto de perfil"><div class="alp-view-name"></div><div class="alp-view-cargo"></div></div>
            <div class="alp-details">
              <div class="alp-detail"><span class="alp-detail-label">Dirección</span><span class="alp-detail-value" data-profile="direccion"></span></div>
              <div class="alp-detail"><span class="alp-detail-label">Correo</span><span class="alp-detail-value" data-profile="email"></span></div>
              <div class="alp-detail"><span class="alp-detail-label">Celular</span><span class="alp-detail-value" data-profile="celular"></span></div>
            </div>
            <div class="alp-status" role="status"></div>
            <div class="alp-modal-footer">
              <div data-auth-actions style="display:none;gap:8px;margin-right:auto;flex-wrap:wrap">
                <a class="alp-button" data-portal-empleado href="/empleado/desde-erp" style="display:none;text-decoration:none;border-color:var(--accent);color:var(--accent);font-weight:700">Mi Portal Empleado</a>
                <button class="alp-button" type="button" data-ver-como style="display:none;border-color:#1B2A5E;color:#1B2A5E;font-weight:700">Ver como usuario</button>
                <a class="alp-button" href="/cambiar-clave" style="text-decoration:none">Cambiar contraseña</a>
                <button class="alp-button" type="button" data-logout>Cerrar sesión</button>
              </div>
              <button class="alp-button alp-button-primary" type="button" data-edit>Editar perfil y firma</button>
            </div>
          </div>
          <form class="alp-form">
            <div class="alp-field"><label>Nombre completo *</label><input name="nombre" maxlength="100" required></div>
            <div class="alp-field"><label>Cargo *</label><input name="cargo" maxlength="100" required></div>
            <div class="alp-field"><label>Dirección</label><input name="direccion" maxlength="255"></div>
            <div class="alp-field"><label>Correo electrónico *</label><input name="email" type="email" maxlength="100" required></div>
            <div class="alp-field"><label>Celular *</label><input name="celular" maxlength="20" required></div>
            <div class="alp-field"><label>Fotografía de perfil</label><div class="alp-photo-edit"><img class="alp-photo-preview" alt="Previsualización"><input name="foto" type="file" accept="image/png,image/jpeg,image/webp"></div></div>
            <div class="alp-preview" data-sin-trabajador-aviso style="display:none"><small>Esta cuenta no está enlazada a un trabajador: puedes cambiar tus datos y tu foto. La firma PNG y la firma digital para documentos solo están disponibles para cuentas enlazadas a un trabajador.</small></div>
            <section class="alp-section" data-solo-trabajador>
              <div class="alp-section-title">Firma corporativa</div>
              <div class="alp-sign-tabs"><button class="alp-sign-tab alp-active" type="button" data-sign-tab="html">Firma para correo</button><button class="alp-sign-tab" type="button" data-sign-tab="png">Imagen PNG</button></div>
              <div class="alp-preview" data-sign-panel="html"><div data-html-signature></div><div class="alp-actions"><small>Se actualiza con los datos del formulario.</small><button class="alp-button" type="button" data-copy-signature>Copiar firma HTML</button></div></div>
              <div class="alp-preview" data-sign-panel="png" style="display:none"><div data-png-empty>Guarda para generar o actualizar la firma PNG.</div><img class="alp-sign-image" alt="Firma corporativa" style="display:none"><div class="alp-actions" data-png-actions style="display:none"><span>Firma PNG generada</span><a data-png-download download="firma_corporativa.png">Descargar PNG</a></div></div>
            </section>
            <section class="alp-section" data-solo-trabajador>
              <div class="alp-section-title">Firma digital para documentos</div>
              <div class="alp-actions" style="justify-content:flex-start"><img class="alp-sign-image" data-recent-signature alt="Firma digital registrada" style="display:none"><span data-no-recent-signature>No hay firma guardada.</span><button type="button" class="alp-button" data-draw>Crear nueva firma</button></div>
              <div class="alp-canvas-wrap"><canvas class="alp-canvas" aria-label="Dibuja aquí tu firma digital"></canvas><div class="alp-actions"><small>Usa mouse, lápiz o pantalla táctil.</small><button type="button" class="alp-button" data-clear-canvas>Borrar trazo</button></div></div>
            </section>
            <section class="alp-section">
              <div class="alp-section-title">Apariencia</div>
              <div class="alp-field">
                <label>Tema</label>
                <div class="alp-theme-options">
                  <label class="alp-theme-opt"><input type="radio" name="tema" value="claro"><span>Claro</span></label>
                  <label class="alp-theme-opt"><input type="radio" name="tema" value="oscuro"><span>Oscuro</span></label>
                  <label class="alp-theme-opt"><input type="radio" name="tema" value="sistema"><span>Adaptado al sistema</span></label>
                </div>
              </div>
              <div class="alp-field">
                <label>Color de acento</label>
                <div class="alp-accent-picker">
                  <input type="color" name="colorAcento" aria-label="Elegir color de acento">
                  <input type="text" name="colorAcentoHex" maxlength="7" placeholder="#F55400" aria-label="Color de acento en hexadecimal">
                </div>
                <small class="alp-field-hint">Se aplica al instante en todos los módulos; el contraste se ajusta automáticamente si hace falta.</small>
              </div>
              <div class="alp-field">
                <label>Densidad de las tablas</label>
                <div class="alp-theme-options">
                  <label class="alp-theme-opt"><input type="radio" name="densidad" value="comoda"><span>Cómoda</span></label>
                  <label class="alp-theme-opt"><input type="radio" name="densidad" value="compacta"><span>Compacta</span></label>
                </div>
                <small class="alp-field-hint">Compacta muestra más filas en pantalla. En el celular las tablas siempre se ven cómodas.</small>
                <button class="alp-button" type="button" data-reset-appearance style="margin-top:8px">Restablecer apariencia por defecto</button>
              </div>
            </section>
            <div class="alp-error" role="alert"></div>
            <div class="alp-modal-footer"><button class="alp-button" type="button" data-cancel>Cancelar</button><button class="alp-button alp-button-primary" type="submit">Guardar y generar firma</button></div>
          </form>
        </div>
      </section>`;
    document.body.appendChild(overlay);
    const modal = overlay.querySelector('.alp-modal');
    const view = overlay.querySelector('.alp-view');
    const form = overlay.querySelector('.alp-form');
    const close = () => overlay.classList.remove('alp-visible');
    overlay.querySelector('.alp-modal-head button').addEventListener('click', close);
    overlay.addEventListener('click', event => { if (event.target === overlay) close(); });
    overlay.querySelector('[data-edit]').addEventListener('click', () => {
      view.style.display = 'none';
      form.style.display = 'block';
      form.querySelector('[name="nombre"]').value = profile.nombre || '';
      form.querySelector('[name="cargo"]').value = profile.cargo || '';
      form.querySelector('[name="direccion"]').value = profile.direccion || '';
      form.querySelector('[name="email"]').value = profile.email || '';
      form.querySelector('[name="celular"]').value = profile.celular || '';
      form.querySelector('[name="foto"]').value = '';
      form.querySelector('.alp-photo-preview').src = profile.foto_url || defaultPhoto;
      form.querySelector('.alp-error').style.display = 'none';
      paintHtmlSignature();
      paintPng(profile.firma_url);
      paintRecentSignature(recentSignature);
      signatureDirty = false;
      canvasWrap.style.display = 'none';
      selectSignTab('html');
      const temaInput = form.querySelector(`[name="tema"][value="${preferenciasUI.tema}"]`);
      if (temaInput) temaInput.checked = true;
      const densidadInput = form.querySelector(`[name="densidad"][value="${preferenciasUI.densidad === 'compacta' ? 'compacta' : 'comoda'}"]`);
      if (densidadInput) densidadInput.checked = true;
      form.querySelector('[name="colorAcento"]').value = preferenciasUI.colorAcento;
      form.querySelector('[name="colorAcentoHex"]').value = preferenciasUI.colorAcento;
    });

    // Apariencia: auto-guarda y aplica al instante, independiente del botón
    // "Guardar y generar firma" (así una cuenta sin perfil corporativo, como
    // "Sistema", puede cambiar su tema sin la validación de nombre/cargo/etc).
    const colorPicker = form.querySelector('[name="colorAcento"]');
    const colorHexInput = form.querySelector('[name="colorAcentoHex"]');
    function aplicarDesdeForm(temaOverride) {
      const tema = temaOverride || form.querySelector('[name="tema"]:checked')?.value || 'sistema';
      const hex = /^#[0-9A-Fa-f]{6}$/.test(colorHexInput.value) ? colorHexInput.value : colorPicker.value;
      preferenciasUI = { ...preferenciasUI, tema, colorAcento: hex };
      colorPicker.value = hex;
      colorHexInput.value = hex;
      window.aplicarPreferenciasUI(tema, hex);
    }
    form.querySelectorAll('[name="tema"]').forEach(radio => radio.addEventListener('change', () => aplicarDesdeForm()));
    form.querySelectorAll('[name="densidad"]').forEach(radio => radio.addEventListener('change', () => {
      preferenciasUI = { ...preferenciasUI, densidad: radio.value };
      if (typeof window.aplicarDensidadUI === 'function') window.aplicarDensidadUI(radio.value);
    }));
    colorPicker.addEventListener('input', () => { colorHexInput.value = colorPicker.value; aplicarDesdeForm(); });
    colorHexInput.addEventListener('change', () => aplicarDesdeForm());
    form.querySelector('[data-reset-appearance]').addEventListener('click', () => {
      form.querySelector('[name="tema"][value="sistema"]').checked = true;
      colorPicker.value = '#F55400';
      colorHexInput.value = '#F55400';
      aplicarDesdeForm('sistema');
      const comoda = form.querySelector('[name="densidad"][value="comoda"]');
      if (comoda) { comoda.checked = true; preferenciasUI = { ...preferenciasUI, densidad: 'comoda' }; }
      if (typeof window.aplicarDensidadUI === 'function') window.aplicarDensidadUI('comoda');
    });

    const fields = ['nombre', 'cargo', 'direccion', 'email', 'celular'];
    fields.forEach(name => form.querySelector(`[name="${name}"]`).addEventListener('input', paintHtmlSignature));
    form.querySelector('[name="foto"]').addEventListener('change', event => {
      const file = event.target.files?.[0];
      if (!file) return;
      if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
        event.target.value = '';
        return showError('La foto debe ser PNG, JPG o WEBP de máximo 10 MB.');
      }
      const reader = new FileReader();
      reader.onload = e => { form.querySelector('.alp-photo-preview').src = e.target.result; };
      reader.readAsDataURL(file);
    });

    form.querySelectorAll('[data-sign-tab]').forEach(btn => btn.addEventListener('click', () => selectSignTab(btn.dataset.signTab)));
    form.querySelector('[data-copy-signature]').addEventListener('click', copyHtmlSignature);
    form.querySelector('[data-draw]').addEventListener('click', () => { canvasWrap.style.display = 'block'; requestAnimationFrame(resizeCanvas); });
    form.querySelector('[data-clear-canvas]').addEventListener('click', clearCanvas);
    form.addEventListener('submit', saveProfile);
    form.querySelector('[data-cancel]').addEventListener('click', () => { form.style.display = 'none'; view.style.display = 'block'; });
    const authActions = view.querySelector('[data-auth-actions]');
    const logoutBtn = view.querySelector('[data-logout]');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async () => {
        logoutBtn.disabled = true;
        try { await fetch('/auth/logout', { method: 'POST', headers: { 'Accept': 'application/json' } }); }
        finally { window.location.assign('/login'); }
      });
    }
    if (authActions) {
      const btnVerComo = view.querySelector('[data-ver-como]');
      if (btnVerComo) {
        btnVerComo.addEventListener('click', () => {
          close();
          if (typeof window.abrirVerComo === 'function') {
            window.abrirVerComo('erp');
          }
        });
      }
      fetch('/auth/me', { headers: { 'Accept': 'application/json' } })
        .then(r => r.ok ? r.json() : null)
        .then(d => {
          if (d && d.autenticado) {
            authActions.style.display = 'flex';
            const btnEmp = view.querySelector('[data-portal-empleado]');
            if (btnEmp && d.tienePortalEmpleado) btnEmp.style.display = 'inline-flex';
            if (btnVerComo && d.puedeVerComo) btnVerComo.style.display = 'inline-flex';
          }
        })
        .catch(() => {});
    }

    const canvas = form.querySelector('canvas');
    const ctx = canvas.getContext('2d');
    const canvasWrap = form.querySelector('.alp-canvas-wrap');
    let drawing = false, previous = null, signatureDirty = false;
    function resizeCanvas() {
      const box = canvas.getBoundingClientRect();
      if (!box.width) return;
      const ratio = window.devicePixelRatio || 1;
      const image = signatureDirty ? canvas.toDataURL('image/png') : null;
      canvas.width = Math.round(box.width * ratio);
      canvas.height = Math.round(130 * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.strokeStyle = '#000b59'; ctx.lineWidth = 3.5; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      if (image) { const img = new Image(); img.onload = () => ctx.drawImage(img, 0, 0, box.width, 130); img.src = image; }
    }
    function clearCanvas() { ctx.clearRect(0, 0, canvas.width, canvas.height); signatureDirty = false; }
    function position(event) { const rect = canvas.getBoundingClientRect(); return { x: event.clientX - rect.left, y: event.clientY - rect.top }; }
    canvas.addEventListener('pointerdown', event => { if (!canvas.width) resizeCanvas(); drawing = true; previous = position(event); canvas.setPointerCapture(event.pointerId); event.preventDefault(); });
    canvas.addEventListener('pointermove', event => {
      if (!drawing) return;
      const point = position(event); ctx.beginPath(); ctx.moveTo(previous.x, previous.y); ctx.lineTo(point.x, point.y); ctx.stroke();
      previous = point; signatureDirty = true; event.preventDefault();
    });
    const stopDrawing = () => { drawing = false; previous = null; };
    canvas.addEventListener('pointerup', stopDrawing); canvas.addEventListener('pointercancel', stopDrawing); canvas.addEventListener('lostpointercapture', stopDrawing);
    window.addEventListener('resize', () => { if (canvasWrap.style.display !== 'none') resizeCanvas(); });

    function selectSignTab(tab) {
      form.querySelectorAll('[data-sign-tab]').forEach(btn => btn.classList.toggle('alp-active', btn.dataset.signTab === tab));
      form.querySelectorAll('[data-sign-panel]').forEach(panel => panel.style.display = panel.dataset.signPanel === tab ? 'block' : 'none');
    }
    function showError(text) { const el = form.querySelector('.alp-error'); el.textContent = text; el.style.display = 'block'; }
    function paintHtmlSignature() {
      const val = name => form.querySelector(`[name="${name}"]`).value.trim();
      form.querySelector('[data-html-signature]').innerHTML = window.htmlFirmaCorreoLogyser({ nombre: val('nombre'), cargo: val('cargo'), email: val('email'), celular: val('celular'), direccion: val('direccion'), operacion: profile?.operacion });
    }
    function paintPng(url) {
      const panel = form.querySelector('[data-sign-panel="png"]');
      const img = panel.querySelector('img');
      const empty = panel.querySelector('[data-png-empty]'), actions = panel.querySelector('[data-png-actions]'), link = panel.querySelector('[data-png-download]');
      if (!url) { img.style.display = 'none'; actions.style.display = 'none'; empty.style.display = 'block'; return; }
      img.src = `${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}`; img.style.display = 'block';
      link.href = url; actions.style.display = 'flex'; empty.style.display = 'none';
    }
    async function copyHtmlSignature() {
      try { await window.copiarFirmaCorreoLogyser(form.querySelector('[data-html-signature]'), form.querySelector('[data-copy-signature]')); }
      catch { showError('No se pudo copiar automáticamente. Selecciona la firma y cópiala.'); }
    }
    async function saveProfile(event) {
      event.preventDefault();
      const submit = form.querySelector('[type="submit"]');
      const payload = new FormData();
      payload.set('usuario', usuario);
      payload.set('nombre', form.querySelector('[name="nombre"]').value.trim());
      payload.set('cargo', form.querySelector('[name="cargo"]').value.trim());
      payload.set('direccion', form.querySelector('[name="direccion"]').value.trim());
      payload.set('email', form.querySelector('[name="email"]').value.trim());
      payload.set('celular', form.querySelector('[name="celular"]').value.trim());
      payload.set('generarPng', 'true');
      payload.set('tema', preferenciasUI.tema || 'sistema');
      payload.set('colorAcento', preferenciasUI.colorAcento || '#F55400');
      const photoFile = form.querySelector('[name="foto"]').files?.[0];
      if (photoFile) payload.set('foto', photoFile);
      if (signatureDirty) payload.set('firmaDigital', canvas.toDataURL('image/png'));
      submit.disabled = true; submit.textContent = 'Guardando...'; form.querySelector('.alp-error').style.display = 'none';
      try {
        const response = await fetch('/perfil/api', { method: 'POST', body: payload });
        const data = await response.json();
        if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudieron guardar los cambios.');
        profile = data.perfil; recentSignature = data.firmaDigital || recentSignature; signatureDirty = false; renderProfileCard();
        paintPng(profile.firma_url);
        const status = view.querySelector('.alp-status');
        status.textContent = profile.firma_generada ? 'Perfil guardado y firma PNG generada.' : 'Perfil guardado; no se pudo regenerar el PNG corporativo.';
        status.style.display = 'block'; form.style.display = 'none'; view.style.display = 'block';
      } catch (err) { showError(err.message); }
      finally { submit.disabled = false; submit.textContent = 'Guardar y generar firma'; }
    }
    return { overlay, modal, view, form, paintPng, paintHtmlSignature, paintRecentSignature, close };
  }

  function paintRecentSignature(signature) {
    const img = profileModal?.form.querySelector('[data-recent-signature]');
    const empty = profileModal?.form.querySelector('[data-no-recent-signature]');
    if (!img || !empty) return;
    img.src = signature || '';
    img.style.display = signature ? 'block' : 'none';
    empty.style.display = signature ? 'none' : 'inline';
  }

  function renderProfileCard() {
    if (!profile) return;
    const card = document.querySelector('.alp-profile');
    if (card) {
      const name = profile.nombre || usuario;
      card.querySelector('.alp-avatar').src = profile.foto_url || defaultPhoto;
      card.querySelector('.alp-avatar').onerror = event => { event.currentTarget.src = defaultPhoto; };
      card.querySelector('.alp-profile-name').textContent = name;
      card.style.display = 'block';
    }
    const mobileThumb = document.getElementById('mobileProfileThumb');
    if (mobileThumb) {
      mobileThumb.src = profile.foto_url || defaultPhoto;
      mobileThumb.onerror = event => { event.currentTarget.src = defaultPhoto; };
    }
    document.querySelectorAll('.mobile-profile-thumb').forEach(thumb => {
      thumb.src = profile.foto_url || defaultPhoto;
      thumb.onerror = event => { event.currentTarget.src = defaultPhoto; };
    });
    if (profileModal) {
      profileModal.view.querySelector('.alp-photo-large').src = profile.foto_url || defaultPhoto;
      profileModal.view.querySelector('.alp-photo-large').onerror = event => { event.currentTarget.src = defaultPhoto; };
      profileModal.view.querySelector('.alp-view-name').textContent = profile.nombre || usuario;
      profileModal.view.querySelector('.alp-view-cargo').textContent = profile.cargo || 'Cargo no registrado';
      // Cuenta sin trabajador enlazado (p. ej. Sistema): sin firma PNG ni firma digital
      const sinTrabajador = Boolean(profile.sinTrabajador);
      profileModal.form.querySelectorAll('[data-solo-trabajador]').forEach(el => { el.style.display = sinTrabajador ? 'none' : ''; });
      const aviso = profileModal.form.querySelector('[data-sin-trabajador-aviso]');
      if (aviso) aviso.style.display = sinTrabajador ? 'block' : 'none';
      ['direccion', 'email', 'celular'].forEach(key => profileModal.view.querySelector(`[data-profile="${key}"]`).textContent = profile[key] || 'No registrado');
    }
  }

  async function openProfile() {
    if (!profile) return;
    profileModal.view.style.display = 'block'; profileModal.form.style.display = 'none';
    profileModal.view.querySelector('.alp-status').style.display = 'none'; profileModal.overlay.classList.add('alp-visible');
  }

  async function loadProfile() {
    try {
      const qs = usuario ? `?usuario=${encodeURIComponent(usuario)}` : '';
      const response = await fetch(`/perfil/api${qs}`);
      if (!response.ok) return;
      const data = await response.json();
      if (!data.ok || !data.perfil) return;
      profile = data.perfil; recentSignature = data.firmaDigital || null; renderProfileCard();
      if (data.preferenciasUI) preferenciasUI = { densidad: 'comoda', ...preferenciasUI, ...data.preferenciasUI };
      paintRecentSignature(recentSignature);
      profileModal.paintPng(profile.firma_url);
    } catch (error) { console.warn('[módulos] No se pudo cargar el perfil:', error); }
  }

  function init() {
    // Logo del header móvil (.mobile-header, separado del sidebar de escritorio):
    // se activa aparte y sin depender de que exista `brand` más abajo, para que
    // recargue al inicio del módulo igual que el logo de escritorio en los 6 módulos.
    document.querySelectorAll('.mobile-header .mobile-logo-app').forEach(activarLogoComoInicio);

    const sidebar = document.querySelector('.sidebar');
    const brand = sidebar?.querySelector('.sidebar-brand') || document.querySelector('.brand-wrap') || document.querySelector('.brand-lockup-horizontal');
    if (!brand) return;
    brand.querySelectorAll('.brand-logo-app, .brand-logo-company-crop img').forEach(activarLogoComoInicio);
    sidebar?.querySelector('.sidebar-user, .talenthub-profile')?.remove();
    // Widget flotante del Asistente IA (disponible en todos los módulos; solo se pinta
    // si el usuario tiene permiso en Maestro_Menu Modulo='ia').
    if (currentModule && currentModule !== 'ia' && !document.querySelector('script[src*="/js/ia-widget.js"]')) {
      const iaScript = document.createElement('script');
      iaScript.src = '/js/ia-widget.js?v=4';
      iaScript.dataset.modulo = currentModule;
      iaScript.defer = true;
      document.body.appendChild(iaScript);
    }

    if (!document.querySelector('link[data-app-launcher-profile-style]')) {
      const style = document.createElement('link');
      style.rel = 'stylesheet';
      style.href = '/css/app-launcher-profile.css?v=20261224a';
      style.dataset.appLauncherProfileStyle = 'true';
      document.head.appendChild(style);
    }
    createLauncher(sidebar, brand);
    // El modal de perfil (y el thumbnail del header móvil, #mobileProfileThumb/
    // .mobile-profile-thumb) se crean para CUALQUIER página que cargue este
    // script, tenga o no sidebar de escritorio (p. ej. directorio-corporativo,
    // que usa su propio layout sin sidebar pero sí quiere el mismo perfil).
    profileModal = createProfileModal();
    window.abrirPerfilCorporativo = openProfile;
    window.abrirPerfil = openProfile;
    loadProfile();
  }

  let profileModal;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();