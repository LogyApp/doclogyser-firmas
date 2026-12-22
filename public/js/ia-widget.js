/**
 * Widget flotante "✦ Asistente IA" compartido entre módulos del ERP.
 * - Solo se muestra si el usuario tiene permiso en Maestro_Menu (Modulo='ia', Seccion='Asistente')
 *   y el agente está habilitado en Config_Parametros.
 * - Convive con el botón "+ Ticket" ubicándose encima en la esquina inferior derecha.
 * - Auto-inicializa si el <script> incluye `data-modulo="..."`, o vía window.initWidgetIA({ moduloErp }).
 */
(() => {
  'use strict';

  let inicializado = false;
  let bootstrapData = null;
  let conversacionId = null;
  let enviando = false;
  let moduloErp = 'home';

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function formatear(texto) {
    return esc(texto)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code style="background:var(--bg-elevated,var(--bg-elevated));padding:1px 4px;border-radius:4px;font-size:.86em">$1</code>');
  }

  function inyectarEstilos() {
    if (document.getElementById('ia-widget-styles')) return;
    const style = document.createElement('style');
    style.id = 'ia-widget-styles';
    style.textContent = `
      .iaw-fab {
        position: fixed;
        right: 24px;
        bottom: 84px;
        z-index: 950;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 11px 16px;
        border-radius: 999px;
        border: 1px solid rgba(255,255,255,.18);
        background: var(--primary, #1B2A5E);
        color: #fff;
        font-family: var(--font-base, 'Inter', sans-serif);
        font-size: 13.5px;
        font-weight: 700;
        cursor: pointer;
        box-shadow: 0 8px 24px rgba(15, 23, 42, .24);
        transition: transform .16s ease, box-shadow .16s ease;
      }
      .iaw-fab:hover { transform: translateY(-2px); box-shadow: 0 10px 28px rgba(15, 23, 42, .3); }
      .iaw-panel {
        position: fixed;
        right: 24px;
        bottom: 140px;
        width: min(410px, calc(100vw - 32px));
        height: min(560px, calc(100vh - 170px));
        z-index: 960;
        background: var(--card-bg, #ffffff);
        color: var(--text, #0f172a);
        border: 1px solid var(--border, #e2e8f0);
        border-radius: 14px;
        box-shadow: 0 18px 46px rgba(15, 23, 42, .26);
        display: none;
        flex-direction: column;
        overflow: hidden;
        font-family: var(--font-base, 'Inter', sans-serif);
      }
      .iaw-panel.open { display: flex; }
      .iaw-hd {
        background: var(--primary, #1B2A5E);
        color: #fff;
        padding: 12px 14px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .iaw-hd-title { font-size: 14px; font-weight: 700; display: flex; align-items: center; gap: 6px; }
      .iaw-hd-actions { display: flex; align-items: center; gap: 6px; }
      .iaw-hd-btn {
        border: 1px solid rgba(255,255,255,.22);
        background: rgba(255,255,255,.1);
        color: #fff;
        border-radius: 6px;
        padding: 4px 8px;
        font: inherit;
        font-size: 11.5px;
        font-weight: 600;
        cursor: pointer;
        text-decoration: none;
      }
      .iaw-hd-btn:hover { background: rgba(255,255,255,.2); }
      .iaw-body {
        flex: 1;
        overflow-y: auto;
        padding: 12px;
        display: flex;
        flex-direction: column;
        gap: 10px;
        background: var(--bg, #f8fafc);
      }
      .iaw-msg {
        max-width: 92%;
        padding: 9px 12px;
        border-radius: 10px;
        font-size: 13px;
        line-height: 1.45;
        white-space: pre-wrap;
        word-break: break-word;
      }
      .iaw-msg.usr {
        align-self: flex-end;
        background: var(--primary, #1B2A5E);
        color: #fff;
        border-bottom-right-radius: 3px;
      }
      .iaw-msg.bot {
        align-self: flex-start;
        background: var(--card-bg, #fff);
        border: 1px solid var(--border, #e2e8f0);
        border-bottom-left-radius: 3px;
      }
      .iaw-msg.err {
        align-self: flex-start;
        background: #fef2f2;
        color: #991b1b;
        border: 1px solid #fecaca;
      }
      .iaw-meta {
        margin-top: 6px;
        padding-top: 5px;
        border-top: 1px solid var(--border, #e2e8f0);
        font-size: 10.5px;
        color: var(--text-muted, #64748b);
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
      }
      .iaw-tag {
        padding: 1px 6px;
        border-radius: 5px;
        background: var(--bg-elevated, #f1f5f9);
        border: 1px solid var(--border, #e2e8f0);
      }
      .iaw-ft {
        padding: 10px;
        border-top: 1px solid var(--border, #e2e8f0);
        background: var(--card-bg, #fff);
        display: flex;
        gap: 8px;
        align-items: flex-end;
      }
      .iaw-input {
        flex: 1;
        min-height: 40px;
        max-height: 156px;
        line-height: 1.45;
        overflow-y: auto;
        resize: none;
        padding: 8px 10px;
        border-radius: 8px;
        border: 1.5px solid var(--border, #cbd5e1);
        background: var(--bg, #f8fafc);
        color: var(--text, #0f172a);
        font: inherit;
        font-size: 13px;
      }
      .iaw-input:focus { outline: none; border-color: var(--accent, #2563eb); }
      .iaw-send {
        height: 38px;
        padding: 0 14px;
        border-radius: 8px;
        border: none;
        background: var(--accent, #1B2A5E);
        color: var(--accent-contrast, #fff);
        font: inherit;
        font-size: 13px;
        font-weight: 700;
        cursor: pointer;
      }
      .iaw-send:disabled { opacity: .55; cursor: not-allowed; }
      @media (max-width: 640px) {
        .iaw-fab { right: 14px; bottom: 78px; padding: 10px 14px; font-size: 12.5px; }
        .iaw-panel { right: 12px; bottom: 130px; width: calc(100vw - 24px); height: min(500px, calc(100vh - 150px)); }
      }
    `;
    document.head.appendChild(style);
  }

  function agregarMensaje(bodyEl, { tipo, texto, herramientas = [], accionesNavegacion = [], propuestas = [], modelo = '' }) {
    const div = document.createElement('div');
    div.className = 'iaw-msg ' + tipo;
    let propHtml = '';
    if (tipo === 'bot' && Array.isArray(propuestas) && propuestas.length) {
      propHtml = `<div style="margin-top:8px;display:flex;flex-direction:column;gap:6px">${
        propuestas.map((p) => `
          <div class="iaw-prop-card" data-prop-id="${p.id}" style="padding:8px 10px;border-radius:8px;border:1px solid var(--border,var(--border-strong));background:var(--bg,var(--bg))">
            <div style="font-weight:700;font-size:12px;margin-bottom:3px">📋 ${esc(p.titulo)}</div>
            <div style="font-size:11.5px;color:var(--text-muted,var(--text-muted));margin-bottom:6px">${esc(p.resumen)}</div>
            <div class="iaw-prop-actions" style="display:flex;gap:6px">
              <button type="button" data-prop-confirm="${p.id}" style="padding:4px 10px;border:none;border-radius:6px;background:var(--primary,#1B2A5E);color:#fff;font:inherit;font-size:11.5px;font-weight:700;cursor:pointer">Confirmar</button>
              <button type="button" data-prop-cancel="${p.id}" style="padding:4px 10px;border:1px solid var(--border,var(--border-strong));border-radius:6px;background:var(--card-bg,#fff);color:var(--text,var(--text));font:inherit;font-size:11.5px;cursor:pointer">Cancelar</button>
            </div>
          </div>`).join('')
      }</div>`;
    }
    let nav = '';
    if (tipo === 'bot' && Array.isArray(accionesNavegacion) && accionesNavegacion.length) {
      nav = `<div style="margin-top:8px;display:flex;flex-wrap:wrap;gap:6px">${
        accionesNavegacion.map((a) =>
          `<a href="${esc(a.url)}" class="iaw-nav-link" style="display:inline-flex;align-items:center;gap:4px;padding:5px 10px;border-radius:7px;background:var(--primary,#1B2A5E);color:#fff;text-decoration:none;font-size:11.5px;font-weight:600">Abrir ${esc(a.modulo)} › ${esc(a.etiqueta)} ↗</a>`
        ).join('')
      }</div>`;
    }
    let meta = '';
    if (tipo === 'bot' && (herramientas.length || modelo)) {
      const tags = herramientas.map((h) => `<span class="iaw-tag">${esc(h.modulo)}: ${esc(h.nombre)}</span>`).join('');
      meta = `<div class="iaw-meta">${tags}${modelo ? `<span style="margin-left:auto">${esc(modelo)}</span>` : ''}</div>`;
    }
    div.innerHTML = `<div>${formatear(texto)}</div>${propHtml}${nav}${meta}`;
    if (propHtml) {
      div.querySelectorAll('[data-prop-confirm]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const actions = btn.closest('.iaw-prop-card').querySelector('.iaw-prop-actions');
          actions.innerHTML = '<span style="font-size:11px">Ejecutando…</span>';
          try {
            const r = await fetch(`/ia/api/propuestas/${encodeURIComponent(btn.dataset.propConfirm)}/confirmar`, { method: 'POST' });
            const d = await r.json();
            actions.innerHTML = d.ok
              ? `<span style="font-size:11.5px;font-weight:700;color:#15803d">✓ ${esc(d.mensaje || 'Confirmado')}</span>`
              : `<span style="font-size:11.5px;color:#b91c1c">✕ ${esc(d.error || 'Error')}</span>`;
          } catch (_) {
            actions.innerHTML = '<span style="font-size:11.5px;color:#b91c1c">Error de conexión</span>';
          }
        });
      });
      div.querySelectorAll('[data-prop-cancel]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const actions = btn.closest('.iaw-prop-card').querySelector('.iaw-prop-actions');
          await fetch(`/ia/api/propuestas/${encodeURIComponent(btn.dataset.propCancel)}/cancelar`, { method: 'POST' }).catch(() => {});
          actions.innerHTML = '<span style="font-size:11px;color:var(--text-muted,var(--text-muted))">✕ Cancelada</span>';
        });
      });
    }
    bodyEl.appendChild(div);
    bodyEl.scrollTop = bodyEl.scrollHeight;
    return div;
  }

  function renderWidget() {
    inyectarEstilos();

    const fab = document.createElement('button');
    fab.type = 'button';
    fab.className = 'iaw-fab';
    fab.id = 'ia-widget-fab';
    fab.innerHTML = '<span>✦</span><span>Asistente IA</span>';

    const panel = document.createElement('section');
    panel.className = 'iaw-panel';
    panel.id = 'ia-widget-panel';
    panel.innerHTML = `
      <header class="iaw-hd">
        <div class="iaw-hd-title">✦ Asistente IA <span style="font-size:11px;opacity:.75">(${esc(bootstrapData.usuario.rol)})</span></div>
        <div class="iaw-hd-actions">
          <button type="button" class="iaw-hd-btn" id="iaw-nueva" title="Nueva conversación">Nueva</button>
          <a href="/ia" class="iaw-hd-btn" title="Abrir vista completa">Abrir ↗</a>
          <button type="button" class="iaw-hd-btn" id="iaw-cerrar" title="Cerrar">✕</button>
        </div>
      </header>
      <div class="iaw-body" id="iaw-body"></div>
      <form class="iaw-ft" id="iaw-form">
        <textarea class="iaw-input" id="iaw-input" rows="1" placeholder="Consulta datos reales de tus módulos…"></textarea>
        <button type="submit" class="iaw-send" id="iaw-send">Enviar</button>
      </form>`;

    document.body.appendChild(fab);
    document.body.appendChild(panel);

    const aplicarColorPanel = (color) => {
      fab.style.background = color || '';
      const hd = panel.querySelector('.iaw-hd');
      if (hd) hd.style.background = color || '';
    };
    if (bootstrapData.perfil && bootstrapData.perfil.colorPanel) {
      aplicarColorPanel(bootstrapData.perfil.colorPanel);
    }

    const bodyEl = panel.querySelector('#iaw-body');
    const inputEl = panel.querySelector('#iaw-input');
    const sendBtn = panel.querySelector('#iaw-send');
    const abrirLink = panel.querySelector('a[href="/ia"]');

    const claveConv = `logyser-ia-widget-conv-${bootstrapData.usuario.id}`;
    const claveOpen = `logyser-ia-widget-open-${bootstrapData.usuario.id}`;

    const actualizarEnlaceAbrir = () => {
      if (!abrirLink) return;
      abrirLink.href = conversacionId ? `/ia?conv=${encodeURIComponent(conversacionId)}` : '/ia';
    };

    const guardarEstadoWidget = ({ abierto } = {}) => {
      try {
        if (conversacionId) sessionStorage.setItem(claveConv, String(conversacionId));
        else sessionStorage.removeItem(claveConv);
        if (abierto !== undefined) sessionStorage.setItem(claveOpen, abierto ? '1' : '0');
      } catch (_) {}
      actualizarEnlaceAbrir();
    };

    const ajustarAlturaInput = () => {
      inputEl.style.height = 'auto';
      inputEl.style.height = `${Math.min(inputEl.scrollHeight, 156)}px`;
    };
    inputEl.addEventListener('input', ajustarAlturaInput);

    const bienvenida = () => {
      bodyEl.innerHTML = '';
      agregarMensaje(bodyEl, {
        tipo: 'bot',
        texto: `Hola ${bootstrapData.usuario.nombre.split(' ')[0]}. Puedo consultar en tiempo real tus módulos autorizados: ${(bootstrapData.modulosActivos || []).join(', ')}. ¿Qué necesitas revisar?`,
      });
    };

    const restaurarConversacionGuardada = async () => {
      let guardada = null;
      let estabaAbierto = false;
      try {
        guardada = sessionStorage.getItem(claveConv);
        estabaAbierto = sessionStorage.getItem(claveOpen) === '1';
      } catch (_) {}

      if (guardada && Number(guardada) > 0) {
        try {
          const r = await fetch(`/ia/api/conversaciones/${encodeURIComponent(guardada)}`);
          const data = await r.json();
          if (data.ok && Array.isArray(data.mensajes) && data.mensajes.length) {
            conversacionId = Number(guardada);
            actualizarEnlaceAbrir();
            bodyEl.innerHTML = '';
            data.mensajes.forEach((m) => {
              agregarMensaje(bodyEl, {
                tipo: m.emisor === 'USUARIO' ? 'usr' : 'bot',
                texto: m.contenido,
                herramientas: m.herramientasUsadas || [],
                modelo: m.modelo || '',
              });
            });
            if (estabaAbierto) panel.classList.add('open');
            return;
          }
        } catch (_) {}
      }
      bienvenida();
      if (estabaAbierto) panel.classList.add('open');
    };
    restaurarConversacionGuardada();

    bodyEl.addEventListener('click', (e) => {
      if (e.target && e.target.closest && e.target.closest('.iaw-nav-link')) {
        guardarEstadoWidget({ abierto: true });
      }
    });

    fab.addEventListener('click', () => {
      const abierto = panel.classList.toggle('open');
      guardarEstadoWidget({ abierto });
      if (abierto) inputEl.focus();
    });

    panel.querySelector('#iaw-cerrar').addEventListener('click', () => {
      panel.classList.remove('open');
      guardarEstadoWidget({ abierto: false });
    });

    panel.querySelector('#iaw-nueva').addEventListener('click', () => {
      conversacionId = null;
      guardarEstadoWidget({ abierto: true });
      bienvenida();
      inputEl.focus();
    });

    async function enviar() {
      if (enviando) return;
      const mensaje = inputEl.value.trim();
      if (!mensaje) return;

      enviando = true;
      sendBtn.disabled = true;
      inputEl.value = '';
      ajustarAlturaInput();

      agregarMensaje(bodyEl, { tipo: 'usr', texto: mensaje });
      const pensando = agregarMensaje(bodyEl, { tipo: 'bot', texto: 'Consultando ERP con Gemini…' });

      try {
        const r = await fetch('/ia/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mensaje,
            conversacionId,
            moduloContexto: moduloErp,
            rutaActual: `${window.location.pathname}${window.location.search}`,
          }),
        });
        const data = await r.json();
        pensando.remove();
        if (!data.ok) {
          agregarMensaje(bodyEl, { tipo: 'err', texto: data.error || 'No se pudo procesar la consulta.' });
        } else {
          conversacionId = data.conversacionId;
          guardarEstadoWidget({ abierto: true });
          agregarMensaje(bodyEl, {
            tipo: 'bot',
            texto: data.respuesta,
            herramientas: data.herramientasUsadas || [],
            accionesNavegacion: data.accionesNavegacion || [],
            propuestas: data.propuestas || [],
            modelo: data.modelo || '',
          });
          if (data.cambiosUI && data.cambiosUI.perfilActualizado) {
            aplicarColorPanel(data.cambiosUI.perfilActualizado.colorPanel);
          }
        }
      } catch (err) {
        pensando.remove();
        agregarMensaje(bodyEl, { tipo: 'err', texto: 'Error de conexión con el servidor.' });
      } finally {
        enviando = false;
        sendBtn.disabled = false;
        inputEl.focus();
      }
    }

    panel.querySelector('#iaw-form').addEventListener('submit', (e) => {
      e.preventDefault();
      enviar();
    });

    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        enviar();
      }
    });
  }

  async function initWidgetIA(opciones = {}) {
    if (inicializado) return;
    inicializado = true;
    if (opciones.moduloErp) moduloErp = String(opciones.moduloErp);

    try {
      const r = await fetch('/ia/api/bootstrap');
      if (!r.ok) return; // 401/403: el rol no tiene acceso al piloto, no muestra nada
      const data = await r.json();
      if (!data.ok || !data.config || !data.config.habilitado || !data.permisos?.puedeUsarAsistente) return;
      bootstrapData = data;
      renderWidget();
    } catch (_) {
      // Silencioso si el servicio no está disponible
    }
  }

  window.initWidgetIA = initWidgetIA;

  const scriptActual = document.currentScript;
  const modAttr = scriptActual && scriptActual.dataset ? scriptActual.dataset.modulo : null;
  if (modAttr) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => initWidgetIA({ moduloErp: modAttr }));
    } else {
      initWidgetIA({ moduloErp: modAttr });
    }
  }
})();
