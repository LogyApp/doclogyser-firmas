/**
 * Botón flotante "+ Ticket" compartido entre módulos (Dynamic_Tickets).
 * Cada página lo activa una vez cargado el DOM:
 *
 *   initBotonTicket({
 *     usuarioId: CONFIG.usuario,         // único parámetro obligatorio
 *     moduloErp: 'facturacion',          // opcional — prefijo de ruta del módulo ERP anfitrión
 *     obtenerSeccion: miFuncion,         // opcional — ver abajo (o usar la alternativa estática `seccion: 'Recibos'`)
 *     moduloDefecto: 'Servicios',        // opcional — red de seguridad si no hay match en BD o falla la consulta
 *     opsPorRegional: CONFIG.opsPorRegional,
 *     regionalesFiltro: CONFIG.regionalesFiltro,
 *     obtenerContexto: miFuncion,        // opcional — ver abajo
 *     recibosRecientesUrl: '/facturacion/api/tickets/recibos-recientes' // opcional
 *   });
 *
 * moduloErp, si se provee, se usa para resolver dinámicamente el módulo
 * preseleccionado contra Config_motivo_tickets (columnas ModuloERP/Seccion,
 * filas con Motivo = NULL) vía GET /tickets/api/modulo-defecto — así el
 * default puede administrarse desde BD sin tocar código. La búsqueda intenta
 * primero un match exacto (ModuloERP, Seccion) y luego cae al genérico por
 * ModuloERP solo. obtenerSeccion(), si se provee, se llama cada vez que se
 * abre el modal y debe devolver la Sección actualmente visible usando el
 * MISMO valor que ya usa ese módulo en su tabla Maestro_Menu_X (p.ej.
 * 'Actas' en Inventario, 'Evaluación SST' en SST) — así no hay que inventar
 * un vocabulario nuevo. Si la página no es una SPA por pestañas, se puede
 * usar en su lugar el valor estático `seccion`. Si no hay match en BD (o
 * falla la consulta), se usa moduloDefecto; si tampoco se declaró, el
 * Módulo queda libre para que el usuario lo escoja manualmente.
 *
 * obtenerContexto(), si se provee, se llama cada vez que se abre el modal y
 * debe devolver null (sin registro abierto) o:
 *   { idRecibo, consecutivo, operacion, descripcionPrefill }
 * — idRecibo/consecutivo/operacion fijan y bloquean esos campos mientras el
 * Módulo elegido sea "Servicios"; descripcionPrefill (opcional) precarga la
 * Descripción. Fuera de "Servicios" el contexto se ignora.
 *
 * recibosRecientesUrl es específico del dominio de Servicios (Dynamic_Recibos
 * vive en Facturación); el widget solo lo usa cuando el Módulo activo es
 * "Servicios" y no hay contexto. Si no se provee, el selector manual de
 * recibos queda deshabilitado con un aviso.
 */
(() => {
  let cfg = null;
  let contexto = null;
  let yaInicializado = false;
  let recibosDisponibles = [];
  let reciboSeleccionado = null;
  let reciboIndiceResaltado = -1;
  // Trabajadores del ticket (módulos que los piden, p. ej. Asistencia)
  let pideTrabajadores = false;
  let trabajadoresOperacion = [];
  const trabajadoresElegidos = new Map(); // identificacion -> { identificacion, nombre, estado }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function normalizarTexto(txt) {
    return String(txt || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  function renderizarOpcionesRecibo(filtro = '') {
    const listaEl = document.getElementById('tkb-recibo-list');
    if (!listaEl) return;
    const filtroNorm = normalizarTexto(filtro);
    const selId = document.getElementById('tkb-recibo-select')?.value || '';

    const filtrados = filtroNorm
      ? recibosDisponibles.filter(r => {
          const consNorm = normalizarTexto(r.consecutivo);
          const idNorm = normalizarTexto(r.idRecibo);
          return consNorm.includes(filtroNorm) || idNorm.includes(filtroNorm);
        })
      : recibosDisponibles;

    reciboIndiceResaltado = -1;

    let html = '';
    if (!filtroNorm) {
      html += `<div class="tkb-combo-item tkb-combo-item-empty" data-id="" data-consecutivo="">— Ninguno (dejar vacío) —</div>`;
    }

    if (filtrados.length === 0) {
      html += `<div class="tkb-combo-no-results">No se encontraron recibos que coincidan</div>`;
    } else {
      html += filtrados.map(r => {
        const texto = r.consecutivo || r.idRecibo;
        const isSel = (r.idRecibo === selId);
        return `<div class="tkb-combo-item ${isSel ? 'tkb-combo-item-selected' : ''}" data-id="${esc(r.idRecibo)}" data-consecutivo="${esc(texto)}">${esc(texto)}</div>`;
      }).join('');
    }

    listaEl.innerHTML = html;

    listaEl.querySelectorAll('.tkb-combo-item').forEach((itemEl) => {
      itemEl.addEventListener('mousedown', (e) => {
        e.preventDefault();
        const id = itemEl.getAttribute('data-id') || '';
        const cons = itemEl.getAttribute('data-consecutivo') || '';
        seleccionarRecibo(id, cons);
      });
    });
  }

  function abrirListaRecibos() {
    const input = document.getElementById('tkb-recibo-input');
    const combo = document.getElementById('tkb-recibo-combobox');
    const listaEl = document.getElementById('tkb-recibo-list');
    if (!input || input.disabled || !recibosDisponibles.length) return;

    renderizarOpcionesRecibo(input.value);
    listaEl.style.display = 'block';
    combo.classList.add('tkb-combo-open');

    const selEl = listaEl.querySelector('.tkb-combo-item-selected');
    if (selEl) {
      selEl.scrollIntoView({ block: 'nearest' });
    }
  }

  function cerrarListaRecibos() {
    const combo = document.getElementById('tkb-recibo-combobox');
    const listaEl = document.getElementById('tkb-recibo-list');
    if (listaEl) listaEl.style.display = 'none';
    if (combo) combo.classList.remove('tkb-combo-open');
    reciboIndiceResaltado = -1;
  }

  function seleccionarRecibo(idRecibo, consecutivo) {
    const input = document.getElementById('tkb-recibo-input');
    const hidden = document.getElementById('tkb-recibo-select');
    const clearBtn = document.getElementById('tkb-recibo-clear');

    if (idRecibo) {
      if (hidden) hidden.value = idRecibo;
      if (input) input.value = consecutivo;
      if (clearBtn) clearBtn.style.display = 'flex';
      reciboSeleccionado = { idRecibo, consecutivo };
    } else {
      if (hidden) hidden.value = '';
      if (input) input.value = '';
      if (clearBtn) clearBtn.style.display = 'none';
      reciboSeleccionado = null;
    }
    cerrarListaRecibos();
  }

  function limpiarRecibo() {
    seleccionarRecibo('', '');
    const input = document.getElementById('tkb-recibo-input');
    if (input && !input.disabled) {
      input.focus();
      abrirListaRecibos();
    }
  }

  function resetearReciboCombobox(mensajePlaceholder = '— Seleccione primero la Operación —') {
    recibosDisponibles = [];
    reciboSeleccionado = null;
    reciboIndiceResaltado = -1;

    const input = document.getElementById('tkb-recibo-input');
    const hidden = document.getElementById('tkb-recibo-select');
    const toggle = document.getElementById('tkb-recibo-toggle');
    const clearBtn = document.getElementById('tkb-recibo-clear');

    if (input) {
      input.value = '';
      input.placeholder = mensajePlaceholder;
      input.disabled = true;
    }
    if (hidden) hidden.value = '';
    if (toggle) toggle.disabled = true;
    if (clearBtn) clearBtn.style.display = 'none';
    cerrarListaRecibos();
  }

  function establecerEstadoCargandoRecibos(mensaje = 'Cargando recibos...') {
    recibosDisponibles = [];
    reciboSeleccionado = null;
    const input = document.getElementById('tkb-recibo-input');
    const hidden = document.getElementById('tkb-recibo-select');
    const toggle = document.getElementById('tkb-recibo-toggle');
    const clearBtn = document.getElementById('tkb-recibo-clear');

    if (input) {
      input.value = '';
      input.placeholder = mensaje;
      input.disabled = true;
    }
    if (hidden) hidden.value = '';
    if (toggle) toggle.disabled = true;
    if (clearBtn) clearBtn.style.display = 'none';
    cerrarListaRecibos();
  }

  function establecerRecibosDisponibles(rows) {
    recibosDisponibles = rows || [];
    reciboSeleccionado = null;

    const input = document.getElementById('tkb-recibo-input');
    const hidden = document.getElementById('tkb-recibo-select');
    const toggle = document.getElementById('tkb-recibo-toggle');
    const clearBtn = document.getElementById('tkb-recibo-clear');

    if (input) {
      input.value = '';
      input.placeholder = 'Escriba para filtrar o elija de la lista...';
      input.disabled = false;
    }
    if (hidden) hidden.value = '';
    if (toggle) toggle.disabled = false;
    if (clearBtn) clearBtn.style.display = 'none';
    cerrarListaRecibos();
  }

  function cargarCSS() {
    if (document.querySelector('link[data-ticket-boton-style]')) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = '/css/ticket-boton.css?v=20261228c';
    link.dataset.ticketBotonStyle = 'true';
    document.head.appendChild(link);
  }

  // ── Estado y helpers de la subpestaña LIA (Asistente IA) ─────────────────
  let liaDisponible = false;
  let liaBootstrap = null;
  let liaNombre = 'LIA';
  let liaConversacionId = null;
  let liaEnviando = false;
  let liaInicializadoPanel = false;

  const ICONO_LIA_SVG = `<svg class="tkb-icon-lia" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M12 2.5L14.3 8.7L20.5 11L14.3 13.3L12 19.5L9.7 13.3L3.5 11L9.7 8.7L12 2.5Z" fill="currentColor"/>
    <path d="M19 3.5L19.9 5.6L22 6.5L19.9 7.4L19 9.5L18.1 7.4L16 6.5L18.1 5.6L19 3.5Z" fill="currentColor" opacity="0.88"/>
    <path d="M5.5 16L6.2 17.6L7.8 18.3L6.2 19L5.5 20.6L4.8 19L3.2 18.3L4.8 17.6L5.5 16Z" fill="currentColor" opacity="0.82"/>
  </svg>`;

  function formatearTextoLia(texto) {
    return esc(texto)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code style="background:#f1f5f9;padding:1px 4px;border-radius:4px;font-size:.86em">$1</code>');
  }

  function claveLiaConv() {
    const uid = liaBootstrap && liaBootstrap.usuario ? liaBootstrap.usuario.id : (cfg && cfg.usuarioId) || 'anon';
    return `logyser-ia-widget-conv-${uid}`;
  }
  function claveLiaOpen() {
    const uid = liaBootstrap && liaBootstrap.usuario ? liaBootstrap.usuario.id : (cfg && cfg.usuarioId) || 'anon';
    return `logyser-ia-widget-open-${uid}`;
  }

  function actualizarEnlaceLiaAbrir() {
    const link = document.getElementById('tkb-lia-abrir');
    if (!link) return;
    link.href = liaConversacionId ? `/ia?conv=${encodeURIComponent(liaConversacionId)}` : '/ia';
  }

  function guardarEstadoLia({ abierto } = {}) {
    try {
      if (liaConversacionId) sessionStorage.setItem(claveLiaConv(), String(liaConversacionId));
      else sessionStorage.removeItem(claveLiaConv());
      if (abierto !== undefined) sessionStorage.setItem(claveLiaOpen(), abierto ? '1' : '0');
    } catch (_) {}
    actualizarEnlaceLiaAbrir();
  }

  function agregarMensajeLia({ tipo, texto, herramientas = [], accionesNavegacion = [], propuestas = [], modelo = '' }) {
    const bodyEl = document.getElementById('tkb-lia-mensajes');
    if (!bodyEl) return null;
    const div = document.createElement('div');
    div.className = 'tkb-lia-msg ' + tipo;

    let propHtml = '';
    if (tipo === 'bot' && Array.isArray(propuestas) && propuestas.length) {
      propHtml = propuestas.map((p) => `
        <div class="tkb-lia-prop-card" data-prop-id="${p.id}">
          <div style="font-weight:700;font-size:.8rem;margin-bottom:3px">📋 ${esc(p.titulo)}</div>
          <div style="font-size:.77rem;color:#64748b">${esc(p.resumen)}</div>
          <div class="tkb-lia-prop-actions">
            <button type="button" class="tkb-lia-prop-ok" data-lia-confirm="${p.id}">Confirmar</button>
            <button type="button" class="tkb-lia-prop-no" data-lia-cancel="${p.id}">Cancelar</button>
          </div>
        </div>`).join('');
    }

    let navHtml = '';
    if (tipo === 'bot' && Array.isArray(accionesNavegacion) && accionesNavegacion.length) {
      navHtml = `<div class="tkb-lia-nav-wrap">${
        accionesNavegacion.map((a) =>
          `<a href="${esc(a.url)}" class="tkb-lia-nav-link">Abrir ${esc(a.modulo)} › ${esc(a.etiqueta)} ↗</a>`
        ).join('')
      }</div>`;
    }

    let metaHtml = '';
    if (tipo === 'bot' && (herramientas.length || modelo)) {
      const tags = herramientas.map((h) => `<span class="tkb-lia-tag">${esc(h.modulo)}: ${esc(h.nombre)}</span>`).join('');
      metaHtml = `<div class="tkb-lia-meta">${tags}${modelo ? `<span style="margin-left:auto">${esc(modelo)}</span>` : ''}</div>`;
    }

    div.innerHTML = `<div>${formatearTextoLia(texto)}</div>${propHtml}${navHtml}${metaHtml}`;

    if (propHtml) {
      div.querySelectorAll('[data-lia-confirm]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const actions = btn.closest('.tkb-lia-prop-card').querySelector('.tkb-lia-prop-actions');
          actions.innerHTML = '<span style="font-size:.76rem;color:#64748b">Ejecutando…</span>';
          try {
            const r = await fetch(`/ia/api/propuestas/${encodeURIComponent(btn.dataset.liaConfirm)}/confirmar`, { method: 'POST' });
            const d = await r.json();
            actions.innerHTML = d.ok
              ? `<span class="tkb-lia-ok-row"><img class="tkb-lia-mascot-sm" src="/img/ia/lia-celebrando.png" alt="${esc(liaNombre)}"><span style="font-size:.78rem;font-weight:700;color:#15803d">✓ ${esc(d.mensaje || 'Confirmado')}</span></span>`
              : `<span style="font-size:.78rem;color:#b91c1c">✕ ${esc(d.error || 'No se pudo confirmar')}</span>`;
          } catch (_) {
            actions.innerHTML = '<span style="font-size:.78rem;color:#b91c1c">Error de conexión</span>';
          }
        });
      });
      div.querySelectorAll('[data-lia-cancel]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const actions = btn.closest('.tkb-lia-prop-card').querySelector('.tkb-lia-prop-actions');
          await fetch(`/ia/api/propuestas/${encodeURIComponent(btn.dataset.liaCancel)}/cancelar`, { method: 'POST' }).catch(() => {});
          actions.innerHTML = '<span style="font-size:.76rem;color:#64748b">✕ Cancelada</span>';
        });
      });
    }

    bodyEl.appendChild(div);
    bodyEl.scrollTop = bodyEl.scrollHeight;
    return div;
  }

  function pintarBienvenidaLia() {
    const bodyEl = document.getElementById('tkb-lia-mensajes');
    if (!bodyEl || !liaBootstrap) return;
    bodyEl.innerHTML = '';
    const primerNombre = String(liaBootstrap.usuario?.nombre || '').split(' ')[0] || 'hola';
    const div = document.createElement('div');
    div.className = 'tkb-lia-msg bot';
    div.innerHTML = `<div class="tkb-lia-welcome-row">
      <img class="tkb-lia-mascot" src="/img/ia/lia-checklist.png" alt="${esc(liaNombre)}">
      <div>Hola <strong>${esc(primerNombre)}</strong>, soy <strong>${esc(liaNombre)}</strong>. Puedo ayudarte con consultas en tiempo real sobre tus módulos autorizados (${esc((liaBootstrap.modulosActivos || []).join(', '))}) o explicarte procesos del ERP. ¿Qué necesitas revisar?</div>
    </div>`;
    bodyEl.appendChild(div);
  }

  function montarPanelLia() {
    if (liaInicializadoPanel) return;
    const panel = document.getElementById('tkb-panel-lia');
    if (!panel) return;
    liaInicializadoPanel = true;
    panel.innerHTML = `
      <div class="tkb-lia-mensajes" id="tkb-lia-mensajes"></div>
      <form class="tkb-lia-composer" id="tkb-lia-form">
        <textarea class="tkb-lia-input" id="tkb-lia-input" rows="1" placeholder="Pregúntale a ${esc(liaNombre)} sobre tus módulos o procesos…"></textarea>
        <button type="submit" class="tkb-lia-send" id="tkb-lia-send">Enviar</button>
      </form>`;

    const inputEl = document.getElementById('tkb-lia-input');
    const ajustarAltura = () => {
      inputEl.style.height = 'auto';
      inputEl.style.height = `${Math.min(inputEl.scrollHeight, 156)}px`;
    };
    inputEl.addEventListener('input', ajustarAltura);

    document.getElementById('tkb-lia-mensajes').addEventListener('click', (e) => {
      if (e.target && e.target.closest && e.target.closest('.tkb-lia-nav-link')) {
        guardarEstadoLia({ abierto: true });
      }
    });

    async function enviarLia() {
      if (liaEnviando) return;
      const mensaje = inputEl.value.trim();
      if (!mensaje) return;

      liaEnviando = true;
      const sendBtn = document.getElementById('tkb-lia-send');
      sendBtn.disabled = true;
      inputEl.value = '';
      ajustarAltura();

      agregarMensajeLia({ tipo: 'usr', texto: mensaje });
      const bodyEl = document.getElementById('tkb-lia-mensajes');
      const burbuja = document.createElement('div');
      burbuja.className = 'tkb-lia-msg bot';
      burbuja.innerHTML = `<div class="tkb-lia-thinking-row"><img class="tkb-lia-mascot-sm" src="/img/ia/lia-pensando.png" alt="${esc(liaNombre)}"><span class="tkb-lia-thinking-txt">${esc(liaNombre)} está consultando el ERP…</span></div>`;
      bodyEl.appendChild(burbuja);
      bodyEl.scrollTop = bodyEl.scrollHeight;

      try {
        const modActual = (cfg && cfg.moduloErp) || (window.location.pathname.split('/').filter(Boolean)[0] || 'home');
        const r = await fetch('/ia/api/chat-stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mensaje,
            conversacionId: liaConversacionId,
            moduloContexto: modActual,
            rutaActual: `${window.location.pathname}${window.location.search}`,
          }),
        });

        if (!r.ok || !r.body) {
          const errJson = await r.json().catch(() => ({}));
          burbuja.remove();
          agregarMensajeLia({ tipo: 'err', texto: errJson.error || 'No se pudo procesar la consulta.' });
          return;
        }

        const reader = r.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';
        let textoAcum = '';
        let eventoFinal = null;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const bloques = buffer.split('\n\n');
          buffer = bloques.pop() || '';
          for (const bloque of bloques) {
            const linea = bloque.split('\n').find((l) => l.startsWith('data: '));
            if (!linea) continue;
            let ev;
            try { ev = JSON.parse(linea.slice(6)); } catch (_) { continue; }
            if (ev.tipo === 'estado' && !textoAcum) {
              const txtEl = burbuja.querySelector('.tkb-lia-thinking-txt');
              if (txtEl) txtEl.textContent = ev.mensaje || `${liaNombre} está consultando…`;
            } else if (ev.tipo === 'delta' && ev.texto) {
              textoAcum += ev.texto;
              burbuja.innerHTML = `<div>${formatearTextoLia(textoAcum)}</div>`;
              bodyEl.scrollTop = bodyEl.scrollHeight;
            } else if (ev.tipo === 'error') {
              burbuja.remove();
              agregarMensajeLia({ tipo: 'err', texto: ev.error || 'No se pudo procesar la consulta.' });
              return;
            } else if (ev.tipo === 'fin') {
              eventoFinal = ev;
            }
          }
        }

        if (eventoFinal) {
          liaConversacionId = eventoFinal.conversacionId;
          guardarEstadoLia({ abierto: true });
          burbuja.remove();
          agregarMensajeLia({
            tipo: 'bot',
            texto: eventoFinal.respuesta || textoAcum,
            herramientas: eventoFinal.herramientasUsadas || [],
            accionesNavegacion: eventoFinal.accionesNavegacion || [],
            propuestas: eventoFinal.propuestas || [],
            modelo: eventoFinal.modelo || '',
          });
        } else if (!textoAcum) {
          burbuja.remove();
          agregarMensajeLia({ tipo: 'err', texto: 'No se recibió respuesta del servidor.' });
        }
      } catch (_) {
        burbuja.remove();
        agregarMensajeLia({ tipo: 'err', texto: 'Error de conexión con el servidor.' });
      } finally {
        liaEnviando = false;
        sendBtn.disabled = false;
        inputEl.focus();
      }
    }

    document.getElementById('tkb-lia-form').addEventListener('submit', (e) => {
      e.preventDefault();
      enviarLia();
    });
    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        enviarLia();
      }
    });
  }

  async function restaurarConversacionLia({ reabrirSiEstabaAbierto = false } = {}) {
    montarPanelLia();
    let guardada = null;
    let estabaAbierto = false;
    try {
      guardada = sessionStorage.getItem(claveLiaConv());
      estabaAbierto = sessionStorage.getItem(claveLiaOpen()) === '1';
    } catch (_) {}

    if (guardada && Number(guardada) > 0) {
      try {
        const r = await fetch(`/ia/api/conversaciones/${encodeURIComponent(guardada)}`);
        const data = await r.json();
        if (data.ok && Array.isArray(data.mensajes) && data.mensajes.length) {
          liaConversacionId = Number(guardada);
          actualizarEnlaceLiaAbrir();
          const bodyEl = document.getElementById('tkb-lia-mensajes');
          if (bodyEl) bodyEl.innerHTML = '';
          data.mensajes.forEach((m) => {
            agregarMensajeLia({
              tipo: m.emisor === 'USUARIO' ? 'usr' : 'bot',
              texto: m.contenido,
              herramientas: m.herramientasUsadas || [],
              modelo: m.modelo || '',
            });
          });
          if (reabrirSiEstabaAbierto && estabaAbierto) {
            abrir(null, 'lia');
          }
          return;
        }
      } catch (_) {}
    }

    pintarBienvenidaLia();
    if (reabrirSiEstabaAbierto && estabaAbierto) {
      abrir(null, 'lia');
    }
  }

  function claveLiaBtnCache() {
    const uid = (cfg && cfg.usuarioId) || 'anon';
    return `logyser-lia-btn-${uid}`;
  }

  function leerCacheBtnLia() {
    try {
      const raw = sessionStorage.getItem(claveLiaBtnCache());
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function guardarCacheBtnLia(valor) {
    try {
      if (valor) sessionStorage.setItem(claveLiaBtnCache(), JSON.stringify(valor));
      else sessionStorage.removeItem(claveLiaBtnCache());
    } catch (_) {}
  }

  function pintarBotonComoLia(nombre) {
    const boton = document.getElementById('tkb-boton');
    if (boton) {
      const iconoEl = boton.querySelector('.tkb-btn-icon');
      const labelEl = boton.querySelector('.tkb-label');
      if (iconoEl) iconoEl.innerHTML = ICONO_LIA_SVG;
      if (labelEl) labelEl.textContent = nombre;
      boton.title = `${nombre} · Asistente IA y Tickets`;
    }
    const tabLia = document.getElementById('tkb-tab-lia');
    if (tabLia) {
      tabLia.innerHTML = `${ICONO_LIA_SVG} <span>${esc(nombre)}</span>`;
      tabLia.style.display = '';
    }
  }

  function pintarBotonComoTicket() {
    const boton = document.getElementById('tkb-boton');
    if (boton) {
      const iconoEl = boton.querySelector('.tkb-btn-icon');
      const labelEl = boton.querySelector('.tkb-label');
      if (iconoEl) iconoEl.textContent = '🎫';
      if (labelEl) labelEl.textContent = 'Ticket';
      boton.title = 'Reportar un ticket';
    }
    const tabLia = document.getElementById('tkb-tab-lia');
    if (tabLia) tabLia.style.display = 'none';
  }

  async function verificarAccesoLia() {
    if (window.location.pathname.startsWith('/ia')) return;
    try {
      const r = await fetch('/ia/api/bootstrap');
      if (!r.ok) {
        liaDisponible = false;
        guardarCacheBtnLia(null);
        pintarBotonComoTicket();
        return;
      }
      const data = await r.json();
      if (!data.ok || !data.config || !data.config.habilitado || !data.permisos?.puedeUsarAsistente) {
        liaDisponible = false;
        guardarCacheBtnLia(null);
        pintarBotonComoTicket();
        return;
      }

      liaDisponible = true;
      liaBootstrap = data;
      liaNombre = String(data.config.nombreAsistente || 'LIA').trim() || 'LIA';
      guardarCacheBtnLia({ ok: true, nombre: liaNombre });
      pintarBotonComoLia(liaNombre);

      await restaurarConversacionLia({ reabrirSiEstabaAbierto: true });
    } catch (_) {
      // Silencioso: ante error de red no sobrescribe el estado previo
    }
  }

  function crearMarkup() {
    if (document.getElementById('tkb-overlay')) return;

    const boton = document.createElement('button');
    boton.type = 'button';
    boton.id = 'tkb-boton';
    boton.className = 'tkb-flotante';
    boton.title = 'Reportar un ticket';
    boton.innerHTML = '<span class="tkb-btn-icon" style="display:inline-flex;align-items:center;font-size:1.1rem;">🎫</span> <span class="tkb-label">Ticket</span>'
      + '<span class="tkb-punto-boton" id="tkb-boton-calificar" title="Tickets por calificar"></span>';
    document.body.appendChild(boton);

    const overlay = document.createElement('div');
    overlay.id = 'tkb-overlay';
    overlay.className = 'tkb-overlay';
    overlay.innerHTML = `
      <div class="tkb-card" id="tkb-card">
        <div class="tkb-header">
          <span id="tkb-header-titulo" style="display:inline-flex;align-items:center;gap:8px;">🎫 Tickets</span>
          <div class="tkb-header-actions">
            <button type="button" class="tkb-lia-hd-btn" id="tkb-lia-nueva" style="display:none;" title="Nueva conversación">Nueva</button>
            <a class="tkb-lia-hd-btn" id="tkb-lia-abrir" href="/ia" style="display:none;" title="Abrir vista completa">Abrir ↗</a>
            <button type="button" class="tkb-close" id="tkb-cerrar-x">&times;</button>
          </div>
        </div>
        <div class="tkb-tabs" role="tablist">
          <button type="button" class="tkb-tab" data-tkb-tab="lia" id="tkb-tab-lia" role="tab" style="display:none;align-items:center;justify-content:center;gap:6px;">✦ LIA</button>
          <button type="button" class="tkb-tab tkb-tab-activa" data-tkb-tab="nuevo" role="tab">＋ Nuevo ticket</button>
          <button type="button" class="tkb-tab" data-tkb-tab="mis" role="tab">📋 Mis tickets <span class="tkb-tab-badge" id="tkb-mis-badge" style="display:none;"></span><span class="tkb-tab-badge tkb-badge-calificar" id="tkb-calificar-badge" style="display:none;" title="Por calificar"></span></button>
        </div>
        <div class="tkb-body">
          <div id="tkb-panel-lia" class="tkb-panel-lia" style="display:none;"></div>
          <div id="tkb-panel-mis" style="display:none;"></div>
          <form id="tkb-form" onsubmit="return false;">
            <div class="tkb-group" id="tkb-recibo-contexto-wrap" style="display:none;">
              <label>Recibo</label>
              <input type="text" id="tkb-recibo-contexto" disabled>
              <small>Tomado del registro que tiene abierto.</small>
            </div>

            <div class="tkb-group">
              <label>Módulo *</label>
              <select id="tkb-modulo"><option value="">Cargando...</option></select>
            </div>

            <div class="tkb-group">
              <label>Regional *</label>
              <select id="tkb-regional"><option value="">— Seleccione Regional —</option></select>
            </div>

            <div class="tkb-group">
              <label>Operación *</label>
              <select id="tkb-operacion"><option value="">— Seleccione primero la Regional —</option></select>
            </div>

            <div class="tkb-group" id="tkb-trab-wrap" style="display:none;">
              <label for="tkb-trab-buscar">Trabajadores (Identificación)</label>
              <div id="tkb-trab-elegidos" class="tkb-trab-elegidos"></div>
              <input type="text" id="tkb-trab-buscar" placeholder="— Seleccione primero la Operación —" autocomplete="off" disabled>
              <div id="tkb-trab-lista" class="tkb-trab-lista" style="display:none;"></div>
              <small>Busque por nombre o identificación y toque cada trabajador para agregarlo.</small>
            </div>

            <div class="tkb-group" id="tkb-recibo-select-wrap" style="display:none;">
              <label for="tkb-recibo-input">Consecutivo Recibo (opcional)</label>
              <div class="tkb-combobox" id="tkb-recibo-combobox">
                <input type="text" id="tkb-recibo-input" placeholder="— Seleccione primero la Operación —" autocomplete="off" disabled>
                <input type="hidden" id="tkb-recibo-select" value="">
                <button type="button" class="tkb-combo-clear" id="tkb-recibo-clear" tabindex="-1" title="Limpiar selección" style="display:none;">&times;</button>
                <button type="button" class="tkb-combo-arrow" id="tkb-recibo-toggle" tabindex="-1" title="Mostrar recibos" disabled>▼</button>
                <div class="tkb-combo-list" id="tkb-recibo-list" style="display:none;"></div>
              </div>
              <small>Solo recibos de los últimos 30 días para la operación escogida. Déjelo vacío si la novedad no es sobre un recibo puntual.</small>
            </div>

            <div class="tkb-group">
              <label>Motivo *</label>
              <div id="tkb-motivo-wrap"><select id="tkb-motivo"><option value="">Seleccione primero el Módulo</option></select></div>
            </div>

            <div class="tkb-group">
              <label>Descripción *</label>
              <textarea id="tkb-descripcion" rows="4" placeholder="Describa la novedad o solicitud..."></textarea>
            </div>

            <div class="tkb-group">
              <label>Teléfono de contacto</label>
              <input type="text" id="tkb-telefono" placeholder="Número de contacto">
            </div>

            <div class="tkb-group" style="margin-bottom:0;">
              <label>Evidencia (opcional)</label>
              <input type="file" id="tkb-evidencia" accept="image/*,application/pdf">
            </div>
          </form>
        </div>
        <div class="tkb-footer" id="tkb-footer-nuevo">
          <button type="button" class="tkb-btn-secundario" id="tkb-cancelar">Cancelar</button>
          <button type="button" class="tkb-btn-primario" id="tkb-guardar">Crear Ticket</button>
        </div>
        <div class="tkb-footer tkb-footer-mis" id="tkb-footer-mis" style="display:none;">
          <a class="tkb-link-historial" id="tkb-link-historial" href="#">Ver tickets de otros periodos →</a>
          <button type="button" class="tkb-btn-secundario" id="tkb-cerrar-mis">Cerrar</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    boton.addEventListener('click', (ev) => {
      if (boton._arrastrado) { boton._arrastrado = false; ev.preventDefault(); return; }
      abrir();
    });
    hacerMovible(boton);
    document.getElementById('tkb-cerrar-x').addEventListener('click', cerrar);
    document.getElementById('tkb-cerrar-mis').addEventListener('click', cerrar);
    document.getElementById('tkb-lia-nueva').addEventListener('click', () => {
      liaConversacionId = null;
      guardarEstadoLia({ abierto: true });
      pintarBienvenidaLia();
      const inp = document.getElementById('tkb-lia-input');
      if (inp) inp.focus();
    });
    overlay.querySelectorAll('[data-tkb-tab]').forEach(b => b.addEventListener('click', () => mostrarPestana(b.dataset.tkbTab)));
    document.getElementById('tkb-panel-mis').addEventListener('click', onClickMis);
    document.getElementById('tkb-cancelar').addEventListener('click', cerrar);
    document.getElementById('tkb-guardar').addEventListener('click', guardar);
    document.getElementById('tkb-modulo').addEventListener('change', onModuloChange);
    document.getElementById('tkb-regional').addEventListener('change', onRegionalChange);
    document.getElementById('tkb-operacion').addEventListener('change', onOperacionChange);
    document.getElementById('tkb-trab-buscar').addEventListener('input', pintarListaTrabajadores);
    document.getElementById('tkb-trab-buscar').addEventListener('focus', pintarListaTrabajadores);
    document.getElementById('tkb-trab-lista').addEventListener('click', (ev) => {
      const item = ev.target.closest('[data-tkb-trab]');
      if (!item) return;
      const t = trabajadoresOperacion.find(x => x.identificacion === item.dataset.tkbTrab);
      if (t) trabajadoresElegidos.set(t.identificacion, t);
      document.getElementById('tkb-trab-buscar').value = '';
      pintarTrabajadoresElegidos();
      pintarListaTrabajadores();
    });
    document.getElementById('tkb-trab-elegidos').addEventListener('click', (ev) => {
      const quitar = ev.target.closest('[data-tkb-quitar-trab]');
      if (!quitar) return;
      trabajadoresElegidos.delete(quitar.dataset.tkbQuitarTrab);
      pintarTrabajadoresElegidos();
      pintarListaTrabajadores();
    });
    document.addEventListener('click', (ev) => {
      if (!ev.target.closest('#tkb-trab-wrap')) {
        const lista = document.getElementById('tkb-trab-lista');
        if (lista) lista.style.display = 'none';
      }
    });

    // Eventos combobox de Recibo
    const inputRecibo = document.getElementById('tkb-recibo-input');
    const toggleRecibo = document.getElementById('tkb-recibo-toggle');
    const clearRecibo = document.getElementById('tkb-recibo-clear');

    inputRecibo.addEventListener('focus', () => {
      if (!inputRecibo.disabled && recibosDisponibles.length) {
        abrirListaRecibos();
      }
    });

    inputRecibo.addEventListener('click', () => {
      if (!inputRecibo.disabled && recibosDisponibles.length) {
        abrirListaRecibos();
      }
    });

    inputRecibo.addEventListener('input', () => {
      if (inputRecibo.disabled) return;
      abrirListaRecibos();
      const val = inputRecibo.value.trim();
      const valNorm = normalizarTexto(val);

      if (!val) {
        document.getElementById('tkb-recibo-select').value = '';
        clearRecibo.style.display = 'none';
        reciboSeleccionado = null;
      } else {
        clearRecibo.style.display = 'flex';
        const matchExacto = recibosDisponibles.find(r => 
          normalizarTexto(r.consecutivo) === valNorm || normalizarTexto(r.idRecibo) === valNorm
        );
        if (matchExacto) {
          document.getElementById('tkb-recibo-select').value = matchExacto.idRecibo;
          reciboSeleccionado = matchExacto;
        } else {
          document.getElementById('tkb-recibo-select').value = '';
        }
      }
    });

    inputRecibo.addEventListener('keydown', (e) => {
      const listaEl = document.getElementById('tkb-recibo-list');
      const items = Array.from(listaEl.querySelectorAll('.tkb-combo-item'));
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (listaEl.style.display === 'none') {
          abrirListaRecibos();
          return;
        }
        if (!items.length) return;
        reciboIndiceResaltado = (reciboIndiceResaltado + 1) % items.length;
        items.forEach((it, idx) => it.classList.toggle('tkb-combo-item-highlight', idx === reciboIndiceResaltado));
        items[reciboIndiceResaltado]?.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (listaEl.style.display === 'none') {
          abrirListaRecibos();
          return;
        }
        if (!items.length) return;
        reciboIndiceResaltado = (reciboIndiceResaltado - 1 + items.length) % items.length;
        items.forEach((it, idx) => it.classList.toggle('tkb-combo-item-highlight', idx === reciboIndiceResaltado));
        items[reciboIndiceResaltado]?.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') {
        if (listaEl.style.display !== 'none' && reciboIndiceResaltado >= 0 && items[reciboIndiceResaltado]) {
          e.preventDefault();
          const itemEl = items[reciboIndiceResaltado];
          const id = itemEl.getAttribute('data-id') || '';
          const cons = itemEl.getAttribute('data-consecutivo') || '';
          seleccionarRecibo(id, cons);
        }
      } else if (e.key === 'Escape') {
        cerrarListaRecibos();
      }
    });

    inputRecibo.addEventListener('blur', () => {
      setTimeout(() => {
        cerrarListaRecibos();
        const hidden = document.getElementById('tkb-recibo-select');
        const val = inputRecibo.value.trim();
        if (!val) {
          seleccionarRecibo('', '');
        } else if (!hidden.value) {
          const valNorm = normalizarTexto(val);
          const match = recibosDisponibles.find(r => 
            normalizarTexto(r.consecutivo) === valNorm || normalizarTexto(r.idRecibo) === valNorm
          );
          if (match) {
            seleccionarRecibo(match.idRecibo, match.consecutivo || match.idRecibo);
          } else if (reciboSeleccionado) {
            inputRecibo.value = reciboSeleccionado.consecutivo || reciboSeleccionado.idRecibo;
            hidden.value = reciboSeleccionado.idRecibo;
          } else {
            seleccionarRecibo('', '');
          }
        }
      }, 180);
    });

    toggleRecibo.addEventListener('click', (e) => {
      e.stopPropagation();
      const listaEl = document.getElementById('tkb-recibo-list');
      if (listaEl.style.display === 'none') {
        inputRecibo.focus();
        abrirListaRecibos();
      } else {
        cerrarListaRecibos();
      }
    });

    clearRecibo.addEventListener('click', (e) => {
      e.stopPropagation();
      limpiarRecibo();
    });

    document.addEventListener('pointerdown', (e) => {
      const combo = document.getElementById('tkb-recibo-combobox');
      if (combo && !combo.contains(e.target)) {
        cerrarListaRecibos();
      }
    });
  }

  // ── Apertura / cierre ──────────────────────────────────────────────────
  // prefill (abrirDesdeUrl): { modulo, regional, operacion, consecutivo } — llena esos campos y deja
  // el formulario listo para el Motivo y la Descripción. Con prefill no se usa el registro abierto.
  async function abrir(prefill = null, tabForzada = null) {
    const tabInicial = tabForzada || (prefill ? 'nuevo' : (liaDisponible ? 'lia' : 'nuevo'));
    mostrarPestana(tabInicial);
    cargarMisTickets(false);
    document.getElementById('tkb-form').reset();
    resetearReciboCombobox('— Seleccione primero la Operación —');

    contexto = prefill ? null : ((typeof cfg.obtenerContexto === 'function') ? (cfg.obtenerContexto() || null) : null);

    document.getElementById('tkb-telefono').value = '';
    document.getElementById('tkb-descripcion').value = contexto?.descripcionPrefill || '';

    // Módulo: cargar catálogo y preseleccionar el default de la página anfitriona
    const selModulo = document.getElementById('tkb-modulo');
    selModulo.innerHTML = '<option value="">Cargando...</option>';
    document.getElementById('tkb-overlay').classList.add('tkb-open');

    if (tabInicial === 'lia') {
      guardarEstadoLia({ abierto: true });
      const inp = document.getElementById('tkb-lia-input');
      if (inp) setTimeout(() => inp.focus(), 60);
    }

    const descripcionEl = document.getElementById('tkb-descripcion');
    if (tabInicial === 'nuevo' && contexto?.descripcionPrefill) {
      descripcionEl.focus();
      descripcionEl.setSelectionRange(descripcionEl.value.length, descripcionEl.value.length);
    }

    // Default dinámico: si la página anfitriona declaró cfg.moduloErp, se
    // consulta Config_motivo_tickets (columnas ModuloERP/Seccion) por un
    // default configurado en BD — primero por (ModuloERP, Seccion) exacto,
    // luego por ModuloERP genérico. Si no hay ninguna fila o falla la
    // consulta, se usa cfg.moduloDefecto (si la página lo declaró); si
    // tampoco hay eso, el Módulo queda totalmente libre para que el usuario
    // escoja (se preselecciona el primero de la lista, sin intención de
    // negocio detrás).
    let moduloPreferido = cfg.moduloDefecto || null;
    if (cfg.moduloErp) {
      try {
        const seccionActual = (typeof cfg.obtenerSeccion === 'function') ? cfg.obtenerSeccion() : (cfg.seccion || null);
        const qs = new URLSearchParams({ moduloErp: cfg.moduloErp });
        if (seccionActual) qs.set('seccion', seccionActual);
        const respDefecto = await fetch(`/tickets/api/modulo-defecto?${qs.toString()}`);
        const dataDefecto = await respDefecto.json();
        if (respDefecto.ok && dataDefecto?.modulo) moduloPreferido = dataDefecto.modulo;
      } catch (e) { /* se mantiene cfg.moduloDefecto (o null) */ }
    }

    try {
      const resp = await fetch('/tickets/api/modulos');
      const modulos = await resp.json();
      const lista = (resp.ok && Array.isArray(modulos) && modulos.length) ? modulos : (moduloPreferido ? [moduloPreferido] : []);
      if (!lista.length) {
        selModulo.innerHTML = '<option value="">— Sin módulos configurados —</option>';
      } else {
        selModulo.innerHTML = lista.map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
        selModulo.value = (moduloPreferido && lista.includes(moduloPreferido)) ? moduloPreferido : lista[0];
      }
    } catch (e) {
      if (moduloPreferido) {
        selModulo.innerHTML = `<option value="${esc(moduloPreferido)}">${esc(moduloPreferido)}</option>`;
        selModulo.value = moduloPreferido;
      } else {
        selModulo.innerHTML = '<option value="">— Sin módulos configurados —</option>';
      }
    }

    if (prefill && prefill.modulo) {
      const op = [...selModulo.options].find((o) => normalizarTexto(o.value) === normalizarTexto(prefill.modulo));
      if (op) selModulo.value = op.value;
    }

    aplicarEstadoSegunModulo();
    const motivosListos = cargarMotivos(selModulo.value);
    revisarModuloTrabajadores();

    if (prefill) await aplicarPrefill(prefill, motivosListos);

    try {
      const resp = await fetch(`/tickets/api/usuario-info?usuario=${encodeURIComponent(cfg.usuarioId)}`);
      const data = await resp.json();
      if (resp.ok) document.getElementById('tkb-telefono').value = data.telefono || '';
    } catch (e) { /* el teléfono es solo una comodidad; si falla, queda vacío y editable */ }
  }

  // Regional, Operación y Consecutivo Recibo que llegan en la dirección. Si solo llega la Operación,
  // la Regional se toma de la operación. El recibo se busca en la operación (aunque sea antiguo).
  async function aplicarPrefill(prefill, motivosListos) {
    const selRegional = document.getElementById('tkb-regional');
    const selOperacion = document.getElementById('tkb-operacion');
    const ops = cfg.opsPorRegional || {};
    const buscar = (lista, valor) => (lista || []).find((x) => normalizarTexto(x) === normalizarTexto(valor));

    let regional = prefill.regional ? buscar(Object.keys(ops), prefill.regional) : '';
    if (!regional && prefill.operacion) {
      regional = Object.keys(ops).find((reg) => buscar(ops[reg], prefill.operacion)) || '';
    }
    if (regional && !selRegional.disabled) {
      selRegional.value = regional;
      const operacion = prefill.operacion ? buscar(ops[regional], prefill.operacion) : '';
      selOperacion.innerHTML = '<option value="">— Seleccione Operación —</option>' +
        (ops[regional] || []).map((op) => `<option value="${esc(op)}">${esc(op)}</option>`).join('');
      if (operacion) selOperacion.value = operacion;
      if (pideTrabajadores) cargarTrabajadoresOperacion();

      const consecutivo = String(prefill.consecutivo || '').trim();
      if (operacion && document.getElementById('tkb-modulo').value === 'Servicios') {
        await refrescarRecibosDisponibles(consecutivo);
        if (consecutivo) {
          const valNorm = normalizarTexto(consecutivo);
          const match = recibosDisponibles.find((r) => normalizarTexto(r.consecutivo) === valNorm || normalizarTexto(r.idRecibo) === valNorm);
          if (match) seleccionarRecibo(match.idRecibo, match.consecutivo || match.idRecibo);
          else alert(`No se encontró el recibo ${consecutivo} en la operación ${operacion}. Escójalo de la lista.`);
        }
      }
    }

    // Listo para escribir: el Motivo (o la Descripción si el Motivo ya tiene valor)
    try { await motivosListos; } catch (e) { /* sin motivos */ }
    const motivo = document.getElementById('tkb-motivo');
    (motivo && !motivo.value ? motivo : document.getElementById('tkb-descripcion')).focus();
  }

  // /modulo?usuario=...&accion=nuevo-ticket&modulo=Servicios&regional=...&operacion=...&consecutivo=...
  // Abre el formulario una sola vez: los parámetros se quitan de la dirección.
  async function abrirDesdeUrl() {
    const url = new URL(window.location);
    const accion = (url.searchParams.get('accion') || '').toLowerCase().trim().replace(/_/g, '-');
    if (accion !== 'nuevo-ticket' && accion !== 'agregar-ticket') return;
    const prefill = {
      modulo: url.searchParams.get('modulo') || cfg.moduloDefecto || '',
      regional: url.searchParams.get('regional') || '',
      operacion: url.searchParams.get('operacion') || '',
      consecutivo: url.searchParams.get('consecutivo') || '',
    };
    ['accion', 'modulo', 'regional', 'operacion', 'consecutivo'].forEach((p) => url.searchParams.delete(p));
    history.replaceState(history.state, '', url);
    await abrir(prefill);
  }

  function cerrar() {
    document.getElementById('tkb-overlay').classList.remove('tkb-open');
    cerrarListaRecibos();
    if (liaDisponible) guardarEstadoLia({ abierto: false });
  }

  // ── Módulo / Regional / Operación ───────────────────────────────────────
  function aplicarEstadoSegunModulo() {
    const modulo = document.getElementById('tkb-modulo').value;
    const esServicios = modulo === 'Servicios';
    const selRegional = document.getElementById('tkb-regional');
    const selOperacion = document.getElementById('tkb-operacion');
    const wrapContexto = document.getElementById('tkb-recibo-contexto-wrap');
    const wrapSelect = document.getElementById('tkb-recibo-select-wrap');

    const hayContexto = esServicios && !!contexto;

    wrapContexto.style.display = hayContexto ? 'block' : 'none';
    wrapSelect.style.display = (esServicios && !hayContexto) ? 'block' : 'none';

    if (hayContexto) {
      document.getElementById('tkb-recibo-contexto').value = contexto.consecutivo || contexto.idRecibo || '';
    }

    selRegional.disabled = false;
    selOperacion.disabled = false;

    if (hayContexto && contexto.operacion) {
      const op = contexto.operacion;
      const regionalDelOp = Object.keys(cfg.opsPorRegional || {}).find((reg) => (cfg.opsPorRegional[reg] || []).includes(op)) || '';
      if (regionalDelOp) {
        selRegional.value = regionalDelOp;
        selOperacion.innerHTML = (cfg.opsPorRegional[regionalDelOp] || [])
          .map((o) => `<option value="${esc(o)}">${esc(o)}</option>`).join('');
        selOperacion.value = op;
      } else {
        selOperacion.innerHTML = `<option value="${esc(op)}">${esc(op)}</option>`;
        selOperacion.value = op;
      }
      selRegional.disabled = true;
      selOperacion.disabled = true;
    } else if (!selRegional.value) {
      // Primera carga sin contexto: dejar los selects listos para elegir
      selRegional.innerHTML = '<option value="">— Seleccione Regional —</option>' +
        (cfg.regionalesFiltro || []).map((r) => `<option value="${esc(r)}">${esc(r)}</option>`).join('');
      selOperacion.innerHTML = '<option value="">— Seleccione primero la Regional —</option>';
    }

    if (esServicios && !hayContexto) {
      refrescarRecibosDisponibles();
    } else {
      resetearReciboCombobox('— Seleccione primero la Operación —');
    }
  }

  function onModuloChange() {
    aplicarEstadoSegunModulo();
    cargarMotivos(document.getElementById('tkb-modulo').value);
    revisarModuloTrabajadores();
  }

  // ── Trabajadores (Identificación) ─────────────────────────────────────────
  async function revisarModuloTrabajadores() {
    const modulo = document.getElementById('tkb-modulo').value;
    pideTrabajadores = false;
    try {
      const r = await fetch(`/tickets/api/modulo-info?modulo=${encodeURIComponent(modulo)}`);
      const d = await r.json();
      pideTrabajadores = Boolean(r.ok && d.pideTrabajadores);
    } catch (e) { pideTrabajadores = false; }
    document.getElementById('tkb-trab-wrap').style.display = pideTrabajadores ? 'block' : 'none';
    if (pideTrabajadores) cargarTrabajadoresOperacion();
  }

  async function cargarTrabajadoresOperacion() {
    const input = document.getElementById('tkb-trab-buscar');
    const operacion = document.getElementById('tkb-operacion').value;
    trabajadoresOperacion = [];
    trabajadoresElegidos.clear();
    pintarTrabajadoresElegidos();
    if (!pideTrabajadores) return;
    if (!operacion) {
      input.disabled = true;
      input.placeholder = '— Seleccione primero la Operación —';
      return;
    }
    input.disabled = true;
    input.placeholder = 'Cargando trabajadores...';
    try {
      const r = await fetch(`/tickets/api/trabajadores?usuario=${encodeURIComponent(cfg.usuarioId)}&operacion=${encodeURIComponent(operacion)}`);
      const d = await r.json();
      trabajadoresOperacion = (r.ok && d.ok && Array.isArray(d.trabajadores)) ? d.trabajadores : [];
      input.disabled = false;
      input.placeholder = trabajadoresOperacion.length ? '🔍 Buscar trabajador por nombre o identificación' : 'Sin trabajadores en esta operación';
    } catch (e) {
      input.placeholder = 'No se pudieron cargar los trabajadores';
    }
  }

  function pintarListaTrabajadores() {
    const lista = document.getElementById('tkb-trab-lista');
    const filtro = normalizarTexto(document.getElementById('tkb-trab-buscar').value);
    const opciones = trabajadoresOperacion
      .filter(t => !trabajadoresElegidos.has(t.identificacion))
      .filter(t => !filtro || normalizarTexto(`${t.identificacion} ${t.nombre}`).includes(filtro));
    // La lista completa de la operación (activos primero, retirados al final) para escoger sin escribir
    if (!trabajadoresOperacion.length) { lista.style.display = 'none'; return; }
    lista.innerHTML = opciones.length
      ? opciones.map(t => {
          const retirado = String(t.estado || '').trim().toLowerCase() === 'retirado';
          return `<div class="tkb-trab-item${retirado ? ' tkb-trab-retirado' : ''}" data-tkb-trab="${esc(t.identificacion)}">
            <span>${esc(t.nombre)}${retirado ? ' <em class="tkb-tag-retirado">RETIRADO</em>' : ''}</span>
            <small>${esc(t.identificacion)}</small>
          </div>`;
        }).join('')
      : '<div class="tkb-trab-vacio">Sin coincidencias</div>';
    lista.style.display = 'block';
  }

  function pintarTrabajadoresElegidos() {
    const cont = document.getElementById('tkb-trab-elegidos');
    cont.innerHTML = [...trabajadoresElegidos.values()].map(t =>
      `<span class="tkb-trab-chip" title="${esc(t.identificacion)}">${esc(t.nombre || t.identificacion)}${String(t.estado || '').toLowerCase() === 'retirado' ? ' · RETIRADO' : ''}
        <button type="button" data-tkb-quitar-trab="${esc(t.identificacion)}" aria-label="Quitar">&times;</button></span>`).join('');
  }

  function onRegionalChange() {
    const reg = document.getElementById('tkb-regional').value;
    const selOp = document.getElementById('tkb-operacion');
    const opciones = (cfg.opsPorRegional && cfg.opsPorRegional[reg]) || [];
    selOp.innerHTML = '<option value="">— Seleccione Operación —</option>' +
      opciones.map((op) => `<option value="${esc(op)}">${esc(op)}</option>`).join('');
    onOperacionChange();
  }

  function onOperacionChange() {
    refrescarRecibosDisponibles();
    if (pideTrabajadores) cargarTrabajadoresOperacion();
  }

  async function refrescarRecibosDisponibles(consecutivoBuscado) {
    const modulo = document.getElementById('tkb-modulo').value;
    if (modulo !== 'Servicios' || contexto) return; // el bloque ni se muestra en ese caso

    const operacion = document.getElementById('tkb-operacion').value;
    if (!operacion) {
      resetearReciboCombobox('— Seleccione primero la Operación —');
      return;
    }
    if (!cfg.recibosRecientesUrl) {
      resetearReciboCombobox('No disponible desde este módulo');
      return;
    }

    establecerEstadoCargandoRecibos('Cargando recibos...');
    try {
      const url = `${cfg.recibosRecientesUrl}?usuario=${encodeURIComponent(cfg.usuarioId)}&operacion=${encodeURIComponent(operacion)}`
        + (consecutivoBuscado ? `&consecutivo=${encodeURIComponent(consecutivoBuscado)}` : '');
      const resp = await fetch(url);
      const rows = await resp.json();
      if (resp.ok && Array.isArray(rows)) {
        if (rows.length) {
          establecerRecibosDisponibles(rows);
        } else {
          resetearReciboCombobox('Sin recibos en los últimos 30 días');
        }
      } else {
        resetearReciboCombobox('No se pudieron cargar los recibos');
      }
    } catch (e) {
      resetearReciboCombobox('Error al cargar recibos');
    }
  }

  // ── Motivo: desplegable si el módulo tiene catálogo, texto libre si no ──
  async function cargarMotivos(modulo) {
    const wrap = document.getElementById('tkb-motivo-wrap');
    wrap.innerHTML = '<select id="tkb-motivo"><option value="">Cargando...</option></select>';
    if (!modulo) return;
    try {
      const resp = await fetch(`/tickets/api/motivos?modulo=${encodeURIComponent(modulo)}`);
      const motivos = await resp.json();
      if (resp.ok && Array.isArray(motivos) && motivos.length) {
        wrap.innerHTML = '<select id="tkb-motivo"><option value="">— Seleccione un motivo —</option>' +
          motivos.map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join('') + '</select>';
      } else {
        wrap.innerHTML = '<input type="text" id="tkb-motivo" placeholder="Este módulo aún no tiene motivos configurados — descríbalo aquí">';
      }
    } catch (e) {
      wrap.innerHTML = '<input type="text" id="tkb-motivo" placeholder="Describa el motivo">';
    }
  }

  // ── Guardar ──────────────────────────────────────────────────────────────
  async function guardar() {
    const modulo = document.getElementById('tkb-modulo').value;
    const operacion = document.getElementById('tkb-operacion').value;
    const motivo = (document.getElementById('tkb-motivo').value || '').trim();
    const descripcion = document.getElementById('tkb-descripcion').value.trim();
    const telefono = document.getElementById('tkb-telefono').value.trim();
    const evidenciaInput = document.getElementById('tkb-evidencia');

    const esServicios = modulo === 'Servicios';
    const idRecibo = (esServicios && contexto) ? contexto.idRecibo : (esServicios ? document.getElementById('tkb-recibo-select').value : '');

    if (!modulo) return alert('Seleccione el Módulo.');
    if (!operacion) return alert('Seleccione la Operación.');
    if (!motivo) return alert('El Motivo es obligatorio.');
    if (!descripcion) return alert('La Descripción es obligatoria.');

    const btn = document.getElementById('tkb-guardar');
    btn.disabled = true;
    btn.textContent = 'Guardando...';

    try {
      const fd = new FormData();
      fd.append('usuario', cfg.usuarioId);
      fd.append('modulo', modulo);
      fd.append('operacion', operacion);
      fd.append('motivo', motivo);
      fd.append('idrecibo', idRecibo || '');
      fd.append('descripcion', descripcion);
      fd.append('telefono', telefono);
      if (pideTrabajadores && trabajadoresElegidos.size) fd.append('identificaciones', [...trabajadoresElegidos.keys()].join(','));
      if (evidenciaInput.files[0]) fd.append('evidencia', evidenciaInput.files[0]);

      const resp = await fetch('/tickets/api/crear', { method: 'POST', body: fd });
      const data = await resp.json();
      if (resp.ok && data.ok) {
        cerrar();
        misTickets = null;
        alert(`Ticket creado correctamente: ${data.ticket}`);
        if (typeof cfg.alCrear === 'function') cfg.alCrear(data.ticket);
      } else {
        alert('Error: ' + (data.error || 'No se pudo crear el ticket.'));
      }
    } catch (e) {
      alert('Error de conexión al crear el ticket.');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Crear Ticket';
    }
  }

  // ── Mis tickets (quincena actual) ─────────────────────────────────────────
  // Tickets que puso el usuario en la quincena actual, de cualquier módulo. Se pueden editar
  // (lápiz) mientras estén En Proceso o Pendiente; en los otros estados solo se ven.
  // Para otros periodos, el enlace lleva a la pestaña Tickets del Directorio corporativo.
  // Los Resueltos o Rechazados pendientes por calificar salen con un punto verde (aunque sean de otra
  // quincena) y se califican de 1 a 5 desde el detalle; el botón flotante muestra cuántos hay.
  let misTickets = null;          // respuesta de /tickets/api/mis-tickets
  let misNota = 0;                // estrellas escogidas en el detalle
  const TEXTOS_NOTA = ['', 'Muy mala', 'Mala', 'Regular', 'Buena', 'Excelente'];
  const FILTRO_CALIFICAR = '__calificar';
  let misFiltroEstado = '';
  let misVista = { tipo: 'lista', ticket: null };

  const COLOR_ESTADO = {
    'en proceso': ['#dbeafe', '#1d4ed8'],
    'pendiente': ['#fef3c7', '#b45309'],
    'resuelto': ['#dcfce7', '#15803d'],
    'rechazado': ['#fee2e2', '#b91c1c']
  };
  function badgeEstado(estado) {
    const [fondo, color] = COLOR_ESTADO[String(estado || '').toLowerCase()] || ['#f1f5f9', '#475569'];
    return `<span class="tkb-estado" style="background:${fondo};color:${color};">${esc(estado || 'Sin estado')}</span>`;
  }

  function mostrarPestana(tab) {
    const overlay = document.getElementById('tkb-overlay');
    const card = document.getElementById('tkb-card');
    const tabReal = (tab === 'lia' && !liaDisponible) ? 'nuevo' : tab;
    overlay.querySelectorAll('[data-tkb-tab]').forEach(b => b.classList.toggle('tkb-tab-activa', b.dataset.tkbTab === tabReal));
    const esLia = tabReal === 'lia';
    const esMis = tabReal === 'mis';
    const esNuevo = tabReal === 'nuevo';

    if (card) card.classList.toggle('tkb-modo-lia', esLia);
    const panelLia = document.getElementById('tkb-panel-lia');
    if (panelLia) panelLia.style.display = esLia ? 'flex' : 'none';
    document.getElementById('tkb-form').style.display = esNuevo ? '' : 'none';
    document.getElementById('tkb-panel-mis').style.display = esMis ? '' : 'none';
    document.getElementById('tkb-footer-nuevo').style.display = esNuevo ? '' : 'none';
    document.getElementById('tkb-footer-mis').style.display = esMis ? '' : 'none';

    const tituloEl = document.getElementById('tkb-header-titulo');
    if (tituloEl) {
      tituloEl.innerHTML = esLia ? `${ICONO_LIA_SVG} <span>${esc(liaNombre)}</span>` : '🎫 Tickets';
    }
    const btnNueva = document.getElementById('tkb-lia-nueva');
    const btnAbrir = document.getElementById('tkb-lia-abrir');
    if (btnNueva) btnNueva.style.display = esLia ? '' : 'none';
    if (btnAbrir) btnAbrir.style.display = esLia ? '' : 'none';

    document.getElementById('tkb-link-historial').href =
      `/directorio-corporativo?usuario=${encodeURIComponent(cfg.usuarioId)}&tab=tickets`;
    if (esLia) {
      montarPanelLia();
      const inp = document.getElementById('tkb-lia-input');
      if (inp) setTimeout(() => inp.focus(), 40);
    }
    if (esMis) {
      misVista = { tipo: 'lista', ticket: null };
      if (misTickets) renderMis(); else cargarMisTickets(true);
    }
  }

  async function cargarMisTickets(pintar) {
    const panel = document.getElementById('tkb-panel-mis');
    if (pintar) panel.innerHTML = '<div class="tkb-vacio">Cargando tus tickets...</div>';
    try {
      const r = await fetch(`/tickets/api/mis-tickets?usuario=${encodeURIComponent(cfg.usuarioId)}`);
      const data = await r.json();
      if (!r.ok || !data.ok) throw new Error(data.error || 'No se pudieron cargar tus tickets.');
      misTickets = data;
      const abiertos = data.tickets.filter(t => ['en proceso', 'pendiente'].includes(String(t.estado || '').toLowerCase())).length;
      const badge = document.getElementById('tkb-mis-badge');
      badge.textContent = abiertos;
      badge.style.display = abiertos ? '' : 'none';
      pintarPendientesCalificar();
      if (pintar || document.getElementById('tkb-panel-mis').style.display !== 'none') renderMis();
    } catch (e) {
      if (pintar) panel.innerHTML = `<div class="tkb-vacio tkb-error">${esc(e.message)}</div>`;
    }
  }

  function pintarPendientesCalificar() {
    const n = misTickets ? misTickets.tickets.filter(t => t.porCalificar).length : 0;
    const badge = document.getElementById('tkb-calificar-badge');
    badge.textContent = n ? `⭐ ${n}` : '';
    badge.style.display = n ? '' : 'none';
    const punto = document.getElementById('tkb-boton-calificar');
    punto.textContent = n;
    punto.classList.toggle('tkb-visible', n > 0);
    const baseTitle = liaDisponible ? `${liaNombre} · Asistente IA y Tickets` : 'Reportar un ticket';
    document.getElementById('tkb-boton').title = n ? `${baseTitle} · ${n} por calificar` : baseTitle;
  }

  const estrellasTexto = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);

  function renderMis() {
    const panel = document.getElementById('tkb-panel-mis');
    if (!misTickets) return;
    if (misVista.tipo === 'detalle') return renderDetalle(misVista.ticket);
    if (misVista.tipo === 'editar') return renderEditar(misVista.ticket);
    const { quincena, tickets, porEstado, total } = misTickets;
    const estados = ['En Proceso', 'Pendiente', 'Resuelto', 'Rechazado'];
    Object.keys(porEstado).forEach(e => { if (!estados.includes(e)) estados.push(e); });
    const chip = (valor, texto, n) => `<button type="button" class="tkb-chip ${misFiltroEstado === valor ? 'tkb-chip-activo' : ''}" data-tkb-filtro="${esc(valor)}"><b>${n}</b> ${esc(texto)}</button>`;
    const nCalificar = tickets.filter(t => t.porCalificar).length;
    if (misFiltroEstado === FILTRO_CALIFICAR && !nCalificar) misFiltroEstado = '';
    const lista = misFiltroEstado === FILTRO_CALIFICAR ? tickets.filter(t => t.porCalificar)
      : misFiltroEstado ? tickets.filter(t => t.estado === misFiltroEstado) : tickets;
    panel.innerHTML = `
      <div class="tkb-quincena">Quincena actual: <b>${esc(quincena.nombre)}</b> <span>(${esc(quincena.desde)} a ${esc(quincena.hasta)})</span></div>
      <div class="tkb-chips">
        ${chip('', 'Total', total)}
        ${estados.map(e => chip(e, e, porEstado[e] || 0)).join('')}
        ${nCalificar ? chip(FILTRO_CALIFICAR, '⭐ Por calificar', nCalificar) : ''}
      </div>
      ${nCalificar ? `<div class="tkb-aviso-calificar"><span class="tkb-punto"></span>Tienes ${nCalificar === 1 ? 'un ticket' : nCalificar + ' tickets'} por calificar. Ábrelo y cuéntanos cómo te atendieron.</div>` : ''}
      ${lista.length ? lista.map(t => `
        <div class="tkb-item${t.porCalificar ? ' tkb-item-por-calificar' : ''}" data-tkb-ver="${esc(t.ticket)}" role="button" tabindex="0">
          <div class="tkb-item-top">
            ${t.porCalificar ? '<span class="tkb-punto" title="Pendiente por calificar"></span>' : ''}
            <span class="tkb-item-id">#${esc(t.ticket)}</span>
            ${badgeEstado(t.estado)}
            ${t.satisfaccion ? `<span class="tkb-estrellas-dadas" title="Tu calificación">${estrellasTexto(Number(t.satisfaccion))}</span>` : ''}
            <span class="tkb-item-fecha">${esc(t.fechaRegistro || '')}</span>
            ${t.puedeEditar ? `<button type="button" class="tkb-lapiz" data-tkb-editar="${esc(t.ticket)}" title="Editar ticket" aria-label="Editar ticket">✏️</button>` : ''}
            ${t.porCalificar ? `<button type="button" class="tkb-btn-calificar" data-tkb-calificar="${esc(t.ticket)}">⭐ Calificar</button>` : ''}
          </div>
          <div class="tkb-item-meta">${esc(t.modulo)} · ${esc(t.operacion || '—')}</div>
          <div class="tkb-item-motivo">${esc(t.motivo || '')}</div>
          <div class="tkb-item-desc">${esc(t.descripcion || '')}</div>
        </div>`).join('') : `<div class="tkb-vacio">${total ? 'No hay tickets con ese estado.' : 'No has puesto tickets en esta quincena.'}</div>`}`;
  }

  function buscarTicket(id) {
    return (misTickets && misTickets.tickets.find(t => t.ticket === id)) || null;
  }

  function renderDetalle(t) {
    const panel = document.getElementById('tkb-panel-mis');
    const fila = (etq, val) => val ? `<div class="tkb-det-fila"><span>${etq}</span><div>${val}</div></div>` : '';
    panel.innerHTML = `
      <div class="tkb-det-acciones">
        <button type="button" class="tkb-volver" data-tkb-volver="1">← Volver</button>
        ${t.puedeEditar ? `<button type="button" class="tkb-btn-secundario" data-tkb-editar="${esc(t.ticket)}">✏️ Editar</button>` : ''}
      </div>
      <div class="tkb-det-titulo">#${esc(t.ticket)} ${badgeEstado(t.estado)}</div>
      ${fila('Fecha', esc(t.fechaRegistro))}
      ${fila('Módulo', esc(t.modulo))}
      ${fila('Operación', esc(t.operacion))}
      ${fila('Recibo', esc(t.idrecibo))}
      ${fila('Motivo', esc(t.motivo))}
      ${fila('Trabajadores', (t.trabajadores || []).map(w => `${esc(w.nombre || '')} (${esc(w.identificacion)})`).join('<br>'))}
      ${fila('Descripción', esc(t.descripcion).replace(/\n/g, '<br>'))}
      ${fila('Teléfono', esc(t.telefono))}
      ${fila('Evidencia', t.evidencia ? `<a href="${esc(t.evidencia)}" target="_blank" rel="noopener">Ver archivo</a>` : '')}
      ${fila('Observaciones', esc(t.observaciones).replace(/\n/g, '<br>'))}
      ${fila('Finalizado', esc(t.fechaFinalizacion))}
      ${t.satisfaccion ? fila('Tu calificación', `<span class="tkb-estrellas-dadas">${estrellasTexto(Number(t.satisfaccion))}</span> ${esc(TEXTOS_NOTA[Number(t.satisfaccion)] || '')}`) : ''}
      ${t.satisfaccion ? fila('Tu comentario', esc(t.sugerencia).replace(/\n/g, '<br>')) : ''}
      ${t.porCalificar ? `
        <div class="tkb-calif" id="tkb-calif">
          <h4>⭐ ¿Cómo te atendieron?</h4>
          <p>Califica de 1 a 5 y, si quieres, déjanos un comentario. Solo se puede calificar una vez.</p>
          <div class="tkb-estrellas" role="radiogroup" aria-label="Calificación de 1 a 5">
            ${[1, 2, 3, 4, 5].map(n => `<button type="button" class="tkb-estrella" data-tkb-estrella="${n}" role="radio" aria-label="${n} de 5">★</button>`).join('')}
          </div>
          <div class="tkb-texto-estrellas" id="tkb-texto-estrellas"></div>
          <textarea id="tkb-calif-sugerencia" maxlength="2000" placeholder="Comentarios (opcional)"></textarea>
          <button type="button" class="tkb-btn-primario" data-tkb-enviar-calif="${esc(t.ticket)}" disabled>Enviar calificación</button>
        </div>` : ''}
      ${t.puedeEditar || t.porCalificar ? '' : '<div class="tkb-nota">Solo se puede editar mientras esté En Proceso o Pendiente.</div>'}`;
    if (t.porCalificar) { misNota = 0; pintarNota(); }
  }

  function pintarNota() {
    document.querySelectorAll('[data-tkb-estrella]').forEach(b => b.classList.toggle('tkb-activa', Number(b.dataset.tkbEstrella) <= misNota));
    const texto = document.getElementById('tkb-texto-estrellas');
    if (texto) texto.textContent = misNota ? `${misNota} de 5 · ${TEXTOS_NOTA[misNota]}` : 'Toca una estrella';
    const enviar = document.querySelector('[data-tkb-enviar-calif]');
    if (enviar) enviar.disabled = !misNota;
  }

  async function enviarCalificacion(id, btn) {
    if (!misNota) return;
    btn.disabled = true;
    btn.textContent = 'Enviando...';
    try {
      const r = await fetch(`/tickets/api/ticket/${encodeURIComponent(id)}/calificar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usuario: cfg.usuarioId, satisfaccion: misNota, sugerencia: document.getElementById('tkb-calif-sugerencia').value })
      });
      const data = await r.json();
      if (!r.ok || !data.ok) throw new Error(data.error || 'No se pudo enviar la calificación.');
      const i = misTickets.tickets.findIndex(t => t.ticket === id);
      if (i >= 0) misTickets.tickets[i] = { ...misTickets.tickets[i], ...data.ticket, porCalificar: false };
      pintarPendientesCalificar();
      misVista = { tipo: 'detalle', ticket: misTickets.tickets[i] || data.ticket };
      renderMis();
    } catch (e) {
      alert(e.message);
      btn.disabled = false;
      btn.textContent = 'Enviar calificación';
    }
  }

  async function renderEditar(t) {
    const panel = document.getElementById('tkb-panel-mis');
    panel.innerHTML = `
      <div class="tkb-det-acciones"><button type="button" class="tkb-volver" data-tkb-volver="1">← Volver</button></div>
      <div class="tkb-det-titulo">Editar ticket #${esc(t.ticket)} ${badgeEstado(t.estado)}</div>
      <div class="tkb-group"><label>Motivo</label><div id="tkb-ed-motivo-wrap"><input type="text" id="tkb-ed-motivo" value="${esc(t.motivo || '')}"></div></div>
      <div class="tkb-group"><label>Descripción *</label><textarea id="tkb-ed-descripcion" rows="4">${esc(t.descripcion || '')}</textarea></div>
      <div class="tkb-group"><label>Teléfono de contacto</label><input type="text" id="tkb-ed-telefono" value="${esc(t.telefono || '')}"></div>
      <div class="tkb-det-acciones" style="justify-content:flex-end;">
        <button type="button" class="tkb-btn-secundario" data-tkb-volver="1">Cancelar</button>
        <button type="button" class="tkb-btn-primario" data-tkb-guardar-edicion="${esc(t.ticket)}">Guardar cambios</button>
      </div>`;
    try {
      const r = await fetch(`/tickets/api/motivos?modulo=${encodeURIComponent(t.modulo)}`);
      const motivos = await r.json();
      if (r.ok && Array.isArray(motivos) && motivos.length && document.getElementById('tkb-ed-motivo-wrap')) {
        const lista = motivos.includes(t.motivo) || !t.motivo ? motivos : [t.motivo, ...motivos];
        document.getElementById('tkb-ed-motivo-wrap').innerHTML = '<select id="tkb-ed-motivo">' +
          lista.map(m => `<option value="${esc(m)}"${m === t.motivo ? ' selected' : ''}>${esc(m)}</option>`).join('') + '</select>';
      }
    } catch (e) { /* queda el campo de texto */ }
  }

  async function guardarEdicion(id, btn) {
    const motivo = (document.getElementById('tkb-ed-motivo').value || '').trim();
    const descripcion = document.getElementById('tkb-ed-descripcion').value.trim();
    const telefono = document.getElementById('tkb-ed-telefono').value.trim();
    if (!descripcion) return alert('La Descripción es obligatoria.');
    btn.disabled = true;
    btn.textContent = 'Guardando...';
    try {
      const r = await fetch(`/tickets/api/ticket/${encodeURIComponent(id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usuario: cfg.usuarioId, motivo, descripcion, telefono })
      });
      const data = await r.json();
      if (!r.ok || !data.ok) throw new Error(data.error || 'No se pudo guardar.');
      const i = misTickets.tickets.findIndex(t => t.ticket === id);
      if (i >= 0) misTickets.tickets[i] = data.ticket;
      misVista = { tipo: 'detalle', ticket: data.ticket };
      renderMis();
    } catch (e) {
      alert(e.message);
      btn.disabled = false;
      btn.textContent = 'Guardar cambios';
    }
  }

  function onClickMis(ev) {
    const estrella = ev.target.closest('[data-tkb-estrella]');
    if (estrella) { misNota = Number(estrella.dataset.tkbEstrella); return pintarNota(); }
    const enviarCalif = ev.target.closest('[data-tkb-enviar-calif]');
    if (enviarCalif) return enviarCalificacion(enviarCalif.dataset.tkbEnviarCalif, enviarCalif);
    const calificar = ev.target.closest('[data-tkb-calificar]');
    if (calificar) {
      ev.stopPropagation();
      const t = buscarTicket(calificar.dataset.tkbCalificar);
      if (t) {
        misVista = { tipo: 'detalle', ticket: t };
        renderMis();
        const caja = document.getElementById('tkb-calif');
        if (caja) caja.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }
    const filtro = ev.target.closest('[data-tkb-filtro]');
    if (filtro) { misFiltroEstado = filtro.dataset.tkbFiltro; return renderMis(); }
    const editar = ev.target.closest('[data-tkb-editar]');
    if (editar) {
      ev.stopPropagation();
      const t = buscarTicket(editar.dataset.tkbEditar);
      if (t) { misVista = { tipo: 'editar', ticket: t }; renderMis(); }
      return;
    }
    const guardarEd = ev.target.closest('[data-tkb-guardar-edicion]');
    if (guardarEd) return guardarEdicion(guardarEd.dataset.tkbGuardarEdicion, guardarEd);
    if (ev.target.closest('[data-tkb-volver]')) {
      misVista = misVista.tipo === 'editar' && misVista.ticket ? { tipo: 'detalle', ticket: buscarTicket(misVista.ticket.ticket) || misVista.ticket } : { tipo: 'lista', ticket: null };
      return renderMis();
    }
    const ver = ev.target.closest('[data-tkb-ver]');
    if (ver) {
      const t = buscarTicket(ver.dataset.tkbVer);
      if (t) { misVista = { tipo: 'detalle', ticket: t }; renderMis(); }
    }
  }

  // ── Botón movible ──
  // Se puede arrastrar con el dedo (o el mouse) para que no tape acciones del formulario.
  // Al soltarlo se pega al borde izquierdo o derecho más cercano. La posición no se guarda:
  // cada vez que se abre la página vuelve a la esquina inferior derecha.
  function hacerMovible(boton) {
    const UMBRAL = 8;   // px que hay que mover para que cuente como arrastre y no como toque
    const MARGEN = 8;
    let inicio = null;

    const limitar = (x, y) => {
      const w = boton.offsetWidth, h = boton.offsetHeight;
      return [
        Math.min(Math.max(MARGEN, x), window.innerWidth - w - MARGEN),
        Math.min(Math.max(MARGEN, y), window.innerHeight - h - MARGEN)
      ];
    };
    const ubicar = (x, y) => {
      const [lx, ly] = limitar(x, y);
      boton.style.left = lx + 'px';
      boton.style.top = ly + 'px';
      boton.style.right = 'auto';
      boton.style.bottom = 'auto';
    };

    boton.addEventListener('pointerdown', (ev) => {
      if (ev.button !== undefined && ev.button !== 0) return;
      const r = boton.getBoundingClientRect();
      inicio = { px: ev.clientX, py: ev.clientY, x: r.left, y: r.top, moviendo: false, id: ev.pointerId };
      // Captura desde el inicio: si el dedo sale rápido del botón, se sigue recibiendo el movimiento
      try { boton.setPointerCapture(ev.pointerId); } catch (e) { /* sin captura */ }
    });
    boton.addEventListener('pointermove', (ev) => {
      if (!inicio || ev.pointerId !== inicio.id) return;
      const dx = ev.clientX - inicio.px, dy = ev.clientY - inicio.py;
      if (!inicio.moviendo) {
        if (Math.hypot(dx, dy) < UMBRAL) return;
        inicio.moviendo = true;
        boton.classList.add('tkb-arrastrando');
      }
      ev.preventDefault();
      ubicar(inicio.x + dx, inicio.y + dy);
    });
    const soltar = (ev) => {
      if (!inicio || (ev && ev.pointerId !== inicio.id)) return;
      if (inicio.moviendo) {
        boton._arrastrado = true;   // el "click" que sigue no abre el formulario
        setTimeout(() => { boton._arrastrado = false; }, 350);
        boton.classList.remove('tkb-arrastrando');
        const r = boton.getBoundingClientRect();
        const alBordeDerecho = r.left + r.width / 2 > window.innerWidth / 2;
        const x = alBordeDerecho ? window.innerWidth - r.width - 16 : 16;
        boton.classList.add('tkb-pegando');
        ubicar(x, r.top);
        setTimeout(() => boton.classList.remove('tkb-pegando'), 250);
      }
      inicio = null;
    };
    boton.addEventListener('pointerup', soltar);
    boton.addEventListener('pointercancel', soltar);

    // Si cambia el tamaño de la pantalla (girar el celular), que no quede por fuera
    window.addEventListener('resize', () => {
      if (!boton.style.left) return;
      const r = boton.getBoundingClientRect();
      ubicar(r.left, r.top);
    });
  }

  // Si el módulo no entrega las operaciones, se consultan las activas para el formulario
  async function cargarOperacionesSiFaltan() {
    if (cfg.opsPorRegional && Object.keys(cfg.opsPorRegional).length) return;
    try {
      const r = await fetch(`/tickets/api/operaciones?usuario=${encodeURIComponent(cfg.usuarioId)}`);
      const data = await r.json();
      if (data && data.ok && data.opsPorRegional) {
        cfg.opsPorRegional = data.opsPorRegional;
        cfg.regionalesFiltro = Object.keys(data.opsPorRegional);
      }
    } catch (e) {
      console.warn('[ticket-boton] No se pudieron cargar las operaciones:', e.message);
    }
  }

  window.initBotonTicket = function initBotonTicket(opciones) {
    if (!opciones || !opciones.usuarioId) {
      console.error('[ticket-boton] initBotonTicket requiere usuarioId.');
      return;
    }
    cfg = {
      opsPorRegional: {},
      regionalesFiltro: [],
      ...opciones
    };
    cargarCSS();
    crearMarkup();
    // Evitar parpadeo "Ticket -> LIA" al navegar entre módulos: si en esta sesión
    // ya se confirmó acceso a LIA, pintar el botón como LIA desde el primer frame
    // mientras verificarAccesoLia() revalida contra el servidor.
    const cacheLia = !window.location.pathname.startsWith('/ia') ? leerCacheBtnLia() : null;
    if (cacheLia && cacheLia.ok) {
      liaNombre = String(cacheLia.nombre || 'LIA').trim() || 'LIA';
      pintarBotonComoLia(liaNombre);
    }
    document.getElementById('tkb-boton').classList.add('tkb-visible');
    yaInicializado = true;
    cargarOperacionesSiFaltan().then(abrirDesdeUrl).catch((e) => console.warn('[ticket-boton] accion=nuevo-ticket:', e.message));
    cargarMisTickets(false);
    verificarAccesoLia();
  };
})();
