(() => {
  'use strict';

  const estado = {
    bootstrap: null,
    conversacionId: null,
    enviando: false,
    tab: new URLSearchParams(window.location.search).get('tab') === 'consumo' ? 'consumo' : 'asistente',
  };

  const $ = (id) => document.getElementById(id);

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function formatearContenido(texto) {
    // Formato ligero y seguro (negritas y saltos de línea, escapando HTML primero)
    return esc(texto)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code style="background:var(--bg-elevated);padding:1px 5px;border-radius:4px;font-size:.86em">$1</code>');
  }

  function sugerenciasPorModulos(modulos) {
    const lista = [
      '¿Cuál es mi rol y qué módulos/alcance tengo habilitados en el Asistente IA?',
      'Resume las políticas corporativas y valores de LOG&SER.',
    ];
    if (modulos.includes('facturacion')) {
      lista.push('Dame un resumen de servicios facturados de los últimos 30 días por operación.');
    }
    if (modulos.includes('inventario')) {
      lista.push('¿Cuál es el resumen de stock y valor de inventario por regional y categoría?');
      lista.push('¿Hay transferencias de inventario pendientes por recibir?');
    }
    if (modulos.includes('talenthub')) {
      lista.push('¿Cuántos trabajadores activos hay actualmente por regional?');
      lista.push('Muéstrame las requisiciones de personal más recientes.');
    }
    return lista;
  }

  function renderVacio() {
    const modulos = (estado.bootstrap && estado.bootstrap.modulosActivos) || ['home'];
    const chips = sugerenciasPorModulos(modulos)
      .map((q) => `<button type="button" class="chip" data-q="${esc(q)}">${esc(q)}</button>`)
      .join('');

    $('chat-scroll').innerHTML = `
      <div class="empty-state">
        <h2>¿En qué te puedo ayudar hoy?</h2>
        <p>Solo consulto información real de los módulos y alcance territorial autorizados para tu rol.</p>
        <div class="chips">${chips}</div>
      </div>`;

    $('chat-scroll').querySelectorAll('.chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('input-mensaje').value = btn.dataset.q || '';
        enviarMensaje();
      });
    });
  }

  function agregarBurbuja({ emisor, contenido, herramientasUsadas = [], modelo = '', latenciaMs = 0, esError = false }) {
    const cont = $('chat-scroll');
    const vacio = cont.querySelector('.empty-state');
    if (vacio) vacio.remove();

    const div = document.createElement('div');
    div.className = 'msg ' + (esError ? 'error' : (emisor === 'USUARIO' ? 'usuario' : 'asistente'));

    let metaHtml = '';
    if (!esError && emisor === 'ASISTENTE') {
      const tags = (herramientasUsadas || [])
        .map((h) => `<span class="tool-tag">${esc(h.modulo)}: ${esc(h.nombre)}</span>`)
        .join('');
      const info = [modelo, latenciaMs ? `${(latenciaMs / 1000).toFixed(1)}s` : ''].filter(Boolean).join(' · ');
      if (tags || info) {
        metaHtml = `<div class="msg-meta">${tags}${info ? `<span style="margin-left:auto">${esc(info)}</span>` : ''}</div>`;
      }
    }

    div.innerHTML = `<div>${formatearContenido(contenido)}</div>${metaHtml}`;
    cont.appendChild(div);
    cont.scrollTop = cont.scrollHeight;
    return div;
  }

  function renderConversaciones() {
    const lista = (estado.bootstrap && estado.bootstrap.conversaciones) || [];
    const el = $('lista-conversaciones');
    if (!lista.length) {
      el.innerHTML = '<div style="padding:8px 10px;font-size:.8rem;color:rgba(255,255,255,.5)">Sin conversaciones aún</div>';
      return;
    }
    el.innerHTML = lista.map((c) => `
      <div class="conv-item ${Number(c.id) === Number(estado.conversacionId) ? 'active' : ''}" data-id="${c.id}">
        <span class="conv-titulo" title="${esc(c.titulo)}">${esc(c.titulo)}</span>
        <button type="button" class="conv-del" data-del="${c.id}" title="Archivar">✕</button>
      </div>`).join('');

    el.querySelectorAll('.conv-item').forEach((item) => {
      item.addEventListener('click', (e) => {
        if (e.target && e.target.dataset && e.target.dataset.del) return;
        cargarConversacion(Number(item.dataset.id));
      });
    });

    el.querySelectorAll('.conv-del').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = Number(btn.dataset.del);
        await fetch(`/ia/api/conversaciones/${id}`, { method: 'DELETE' });
        if (Number(estado.conversacionId) === id) {
          estado.conversacionId = null;
          renderVacio();
        }
        await refrescarConversaciones();
      });
    });
  }

  async function refrescarConversaciones() {
    const r = await fetch('/ia/api/conversaciones');
    const data = await r.json();
    if (data.ok && estado.bootstrap) {
      estado.bootstrap.conversaciones = data.conversaciones || [];
      renderConversaciones();
    }
  }

  async function cargarConversacion(id) {
    estado.conversacionId = id;
    cambiarTab('asistente');
    renderConversaciones();
    $('chat-scroll').innerHTML = '<div class="empty-state"><p>Cargando conversación…</p></div>';
    try {
      const r = await fetch(`/ia/api/conversaciones/${id}`);
      const data = await r.json();
      if (!data.ok) {
        renderVacio();
        return;
      }
      $('chat-scroll').innerHTML = '';
      (data.mensajes || []).forEach((m) => {
        agregarBurbuja({
          emisor: m.emisor,
          contenido: m.contenido,
          herramientasUsadas: m.herramientasUsadas || [],
          modelo: m.modelo || '',
          latenciaMs: m.latenciaMs || 0,
        });
      });
    } catch (err) {
      agregarBurbuja({ emisor: 'ASISTENTE', contenido: 'No se pudo cargar la conversación.', esError: true });
    }
  }

  async function enviarMensaje() {
    if (estado.enviando) return;
    const input = $('input-mensaje');
    const mensaje = input.value.trim();
    if (!mensaje) return;

    estado.enviando = true;
    $('btn-enviar').disabled = true;
    input.value = '';

    agregarBurbuja({ emisor: 'USUARIO', contenido: mensaje });
    const pensando = agregarBurbuja({ emisor: 'ASISTENTE', contenido: 'Consultando ERP con Gemini…' });

    try {
      const usarModeloAvanzado = $('select-modelo').value === 'pro';
      const r = await fetch('/ia/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mensaje,
          conversacionId: estado.conversacionId,
          moduloContexto: 'ia',
          usarModeloAvanzado,
        }),
      });
      const data = await r.json();
      pensando.remove();

      if (!data.ok) {
        const detalle = data.detalleTecnico ? `\n\nDetalle técnico: ${data.detalleTecnico}` : '';
        agregarBurbuja({ emisor: 'ASISTENTE', contenido: `${data.error || 'Error en la consulta.'}${detalle}`, esError: true });
      } else {
        estado.conversacionId = data.conversacionId;
        agregarBurbuja({
          emisor: 'ASISTENTE',
          contenido: data.respuesta,
          herramientasUsadas: data.herramientasUsadas || [],
          modelo: data.modelo || '',
          latenciaMs: data.latenciaMs || 0,
        });
        if (estado.bootstrap && estado.bootstrap.config) {
          estado.bootstrap.config.consultasHoy = Number(estado.bootstrap.config.consultasHoy || 0) + 1;
          actualizarQuotaUI();
        }
        await refrescarConversaciones();
      }
    } catch (err) {
      pensando.remove();
      agregarBurbuja({ emisor: 'ASISTENTE', contenido: 'Error de conexión con el servidor.', esError: true });
    } finally {
      estado.enviando = false;
      $('btn-enviar').disabled = false;
      input.focus();
    }
  }

  function actualizarQuotaUI() {
    const cfg = estado.bootstrap && estado.bootstrap.config;
    if (!cfg) return;
    const lim = cfg.limiteDiarioUsuario > 0 ? `/ ${cfg.limiteDiarioUsuario}` : '(sin límite)';
    $('usr-quota').textContent = `Consultas hoy: ${cfg.consultasHoy} ${lim}`;
  }

  async function cargarConsumo() {
    const mes = $('filtro-mes').value;
    const url = mes ? `/ia/api/consumo?mes=${encodeURIComponent(mes)}` : '/ia/api/consumo';
    const r = await fetch(url);
    const data = await r.json();
    if (!data.ok) {
      $('consumo-kpis').innerHTML = `<div class="kpi">${esc(data.error || 'Sin acceso')}</div>`;
      return;
    }
    if (!$('filtro-mes').value && data.mes) $('filtro-mes').value = data.mes;

    const t = data.totales || {};
    $('consumo-kpis').innerHTML = `
      <div class="kpi"><div class="kpi-lbl">Consultas exitosas</div><div class="kpi-val">${t.exitosas || 0}</div></div>
      <div class="kpi"><div class="kpi-lbl">Errores / Cuota</div><div class="kpi-val">${(t.errores || 0) + (t.cuotasExcedidas || 0)}</div></div>
      <div class="kpi"><div class="kpi-lbl">Tokens totales</div><div class="kpi-val">${((t.tokensEntrada || 0) + (t.tokensSalida || 0)).toLocaleString('es-CO')}</div></div>
      <div class="kpi"><div class="kpi-lbl">Costo est. / Presup.</div><div class="kpi-val">$${Number(t.costoUsd || 0).toFixed(4)} / $${Number(data.presupuestoMensualUsd || 0).toFixed(0)}</div></div>
      <div class="kpi"><div class="kpi-lbl">Latencia promedio</div><div class="kpi-val">${t.latenciaPromedioMs || 0} ms</div></div>`;

    $('consumo-por-rol').innerHTML = (data.porRol || []).length
      ? `<table><thead><tr><th>Rol</th><th>Consultas</th><th>Tokens</th><th>Costo USD</th></tr></thead><tbody>${
          data.porRol.map((x) => `<tr><td>${esc(x.rol)}</td><td>${x.consultas}</td><td>${Number(x.tokensTotales || 0).toLocaleString('es-CO')}</td><td>$${Number(x.costoUsd || 0).toFixed(5)}</td></tr>`).join('')
        }</tbody></table>`
      : '<p style="color:var(--text-muted);font-size:.85rem">Sin registros en este mes.</p>';

    $('consumo-ultimos').innerHTML = (data.ultimos || []).length
      ? `<table><thead><tr><th>Fecha</th><th>Usuario</th><th>Rol</th><th>Modelo</th><th>Herramientas</th><th>Tokens</th><th>Estado</th></tr></thead><tbody>${
          data.ultimos.map((u) => {
            const tools = (u.herramientasInvocadas || []).map((h) => h.nombre).join(', ') || '—';
            return `<tr><td>${esc(u.fecha)}</td><td>${esc(u.usuarioNombre)}</td><td>${esc(u.rol)}</td><td>${esc(u.modelo || '—')}</td><td>${esc(tools)}</td><td>${Number(u.tokensEntrada || 0) + Number(u.tokensSalida || 0)}</td><td>${esc(u.estado)}</td></tr>`;
          }).join('')
        }</tbody></table>`
      : '<p style="color:var(--text-muted);font-size:.85rem">Sin eventos registrados.</p>';
  }

  function cambiarTab(tab) {
    estado.tab = tab;
    $('tab-asistente').classList.toggle('active', tab === 'asistente');
    $('tab-consumo').classList.toggle('active', tab === 'consumo');
    $('panel-asistente').classList.toggle('active', tab === 'asistente');
    $('panel-consumo').classList.toggle('active', tab === 'consumo');
    if (tab === 'consumo') cargarConsumo();
  }

  async function init() {
    const r = await fetch('/ia/api/bootstrap');
    const data = await r.json();
    if (!data.ok) {
      $('chat-scroll').innerHTML = `<div class="empty-state"><h2>Acceso restringido</h2><p>${esc(data.error || 'No autorizado.')}</p></div>`;
      return;
    }
    estado.bootstrap = data;

    $('usr-nombre').textContent = data.usuario.nombre || data.usuario.id;
    $('usr-alcance').textContent = `Rol: ${data.usuario.rol}${data.usuario.regional ? ' · ' + data.usuario.regional : ''}`;
    actualizarQuotaUI();

    const nombresMod = { home: 'Home', facturacion: 'Facturación', inventario: 'Inventario', talenthub: 'TalentHub' };
    $('modulos-pills').innerHTML = (data.modulosActivos || [])
      .map((m) => `<span class="pill-mod">${esc(nombresMod[m] || m)}</span>`)
      .join('');

    if (data.permisos && data.permisos.puedeModeloAvanzado) {
      $('select-modelo').style.display = 'inline-block';
    }
    if (data.permisos && data.permisos.puedeVerConsumo) {
      $('tab-consumo').style.display = 'inline-block';
    }

    renderConversaciones();
    renderVacio();

    if (estado.tab === 'consumo' && data.permisos && data.permisos.puedeVerConsumo) {
      cambiarTab('consumo');
    }
  }

  $('btn-nueva').addEventListener('click', () => {
    estado.conversacionId = null;
    cambiarTab('asistente');
    renderConversaciones();
    renderVacio();
    $('input-mensaje').focus();
  });

  $('tab-asistente').addEventListener('click', () => cambiarTab('asistente'));
  $('tab-consumo').addEventListener('click', () => cambiarTab('consumo'));
  $('btn-refrescar-consumo').addEventListener('click', () => cargarConsumo());

  $('form-chat').addEventListener('submit', (e) => {
    e.preventDefault();
    enviarMensaje();
  });

  $('input-mensaje').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      enviarMensaje();
    }
  });

  init().catch((err) => {
    console.error('[ia-chat]', err);
    $('chat-scroll').innerHTML = '<div class="empty-state"><h2>Error cargando el Asistente IA</h2></div>';
  });
})();
