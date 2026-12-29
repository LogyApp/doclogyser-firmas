(() => {
  'use strict';

  const tabUrl = new URLSearchParams(window.location.search).get('tab');
  const estado = {
    bootstrap: null,
    conversacionId: null,
    enviando: false,
    tab: tabUrl === 'consumo' ? 'consumo' : (tabUrl === 'fichas' ? 'fichas' : 'asistente'),
    fichasCache: [],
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
    if (modulos.includes('nomina')) {
      lista.push('¿Cómo funciona el proceso de retiro de un trabajador en Nómina?');
      lista.push('Dame el resumen de asistencia de hoy por operación.');
    }
    return lista;
  }

  function renderVacio() {
    const modulos = (estado.bootstrap && estado.bootstrap.modulosActivos) || ['home'];
    const chips = sugerenciasPorModulos(modulos)
      .map((q) => `<button type="button" class="chip" data-q="${esc(q)}">${esc(q)}</button>`)
      .join('');

    const nombreLia = (estado.bootstrap && estado.bootstrap.config && estado.bootstrap.config.nombreAsistente) || 'LIA';
    $('chat-scroll').innerHTML = `
      <div class="empty-state">
        <img src="/img/ia/lia-checklist.png" alt="${esc(nombreLia)}" style="width:74px;height:74px;object-fit:contain;margin-bottom:8px;filter:drop-shadow(0 3px 6px rgba(15,23,42,.15))">
        <h2>Hola, soy ${esc(nombreLia)}. ¿En qué te ayudo hoy?</h2>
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

  function aplicarAparienciaPerfil(perfil) {
    const color = perfil && perfil.colorPanel ? perfil.colorPanel : '';
    const sidebar = document.querySelector('.sidebar');
    if (sidebar) sidebar.style.background = color || '';
    const btnOlvidar = $('btn-olvidar-perfil');
    if (btnOlvidar) {
      const tieneAlgo = Boolean(
        perfil && (perfil.colorPanel || perfil.trato === 'tu' || perfil.nivelDetalle !== 'equilibrado' || perfil.operacionesFrecuentes || perfil.notasPreferencia)
      );
      btnOlvidar.style.display = tieneAlgo ? 'inline-block' : 'none';
    }
  }

  function renderTarjetasPropuestas(propuestas) {
    if (!Array.isArray(propuestas) || !propuestas.length) return '';
    return `<div class="ia-propuestas" style="margin-top:10px;display:flex;flex-direction:column;gap:8px">${
      propuestas.map((p) => `
        <div class="ia-prop-card" data-prop-id="${p.id}" style="padding:10px 12px;border-radius:9px;border:1.5px solid var(--border);background:var(--bg-elevated)">
          <div style="font-weight:700;font-size:.86rem;margin-bottom:4px">📋 ${esc(p.titulo)}</div>
          <div style="font-size:.82rem;color:var(--text-muted);margin-bottom:8px">${esc(p.resumen)}</div>
          <div class="ia-prop-actions" style="display:flex;gap:8px;align-items:center">
            <button type="button" class="btn-enviar" data-prop-confirm="${p.id}" style="height:32px;padding:0 14px;font-size:.8rem">Confirmar</button>
            <button type="button" class="select-modelo" data-prop-cancel="${p.id}" style="height:32px;font-size:.8rem;cursor:pointer">Cancelar</button>
          </div>
        </div>`).join('')
    }</div>`;
  }

  function enlazarBotonesPropuestas(contenedor) {
    contenedor.querySelectorAll('[data-prop-confirm]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.propConfirm;
        const card = btn.closest('.ia-prop-card');
        const actions = card.querySelector('.ia-prop-actions');
        actions.innerHTML = '<span style="font-size:.8rem;color:var(--text-muted)">Ejecutando…</span>';
        try {
          const r = await fetch(`/ia/api/propuestas/${encodeURIComponent(id)}/confirmar`, { method: 'POST' });
          const data = await r.json();
          actions.innerHTML = data.ok
            ? `<span style="display:inline-flex;align-items:center;gap:8px;font-size:.82rem;font-weight:700;color:#15803d"><img src="/img/ia/lia-celebrando.png" alt="LIA" style="width:32px;height:32px;object-fit:contain">✓ ${esc(data.mensaje || 'Confirmado')}</span>`
            : `<span style="font-size:.82rem;font-weight:600;color:#b91c1c">✕ ${esc(data.error || 'No se pudo confirmar')}</span>`;
        } catch (_) {
          actions.innerHTML = '<span style="font-size:.82rem;color:#b91c1c">Error de conexión.</span>';
        }
      });
    });
    contenedor.querySelectorAll('[data-prop-cancel]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.propCancel;
        const card = btn.closest('.ia-prop-card');
        const actions = card.querySelector('.ia-prop-actions');
        await fetch(`/ia/api/propuestas/${encodeURIComponent(id)}/cancelar`, { method: 'POST' }).catch(() => {});
        actions.innerHTML = '<span style="font-size:.8rem;color:var(--text-muted)">✕ Propuesta cancelada</span>';
      });
    });
  }

  function agregarBurbuja({ emisor, contenido, herramientasUsadas = [], accionesNavegacion = [], propuestas = [], modelo = '', latenciaMs = 0, esError = false }) {
    const cont = $('chat-scroll');
    const vacio = cont.querySelector('.empty-state');
    if (vacio) vacio.remove();

    const div = document.createElement('div');
    div.className = 'msg ' + (esError ? 'error' : (emisor === 'USUARIO' ? 'usuario' : 'asistente'));

    let navHtml = '';
    if (!esError && emisor === 'ASISTENTE' && Array.isArray(accionesNavegacion) && accionesNavegacion.length) {
      navHtml = `<div style="margin-top:10px;display:flex;flex-wrap:wrap;gap:8px">${
        accionesNavegacion.map((a) =>
          `<a href="${esc(a.url)}" style="display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:8px;background:var(--primary);color:#fff;text-decoration:none;font-size:.82rem;font-weight:600">Abrir ${esc(a.modulo)} › ${esc(a.etiqueta)} ↗</a>`
        ).join('')
      }</div>`;
    }

    const propHtml = !esError && emisor === 'ASISTENTE' ? renderTarjetasPropuestas(propuestas) : '';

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

    div.innerHTML = `<div>${formatearContenido(contenido)}</div>${propHtml}${navHtml}${metaHtml}`;
    if (propHtml) enlazarBotonesPropuestas(div);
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

  const ajustarAlturaMensaje = () => {
    const el = $('input-mensaje');
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  };

  async function enviarMensaje() {
    if (estado.enviando) return;
    const input = $('input-mensaje');
    const mensaje = input.value.trim();
    if (!mensaje) return;

    estado.enviando = true;
    $('btn-enviar').disabled = true;
    input.value = '';
    ajustarAlturaMensaje();

    agregarBurbuja({ emisor: 'USUARIO', contenido: mensaje });
    const nombreLia = (estado.bootstrap && estado.bootstrap.config && estado.bootstrap.config.nombreAsistente) || 'LIA';
    const cont = $('chat-scroll');
    const pensando = document.createElement('div');
    pensando.className = 'msg asistente';
    pensando.innerHTML = `<div style="display:flex;align-items:center;gap:10px"><img src="/img/ia/lia-pensando.png" alt="${esc(nombreLia)}" style="width:38px;height:38px;object-fit:contain"><span class="ia-stream-status" style="font-weight:600;color:var(--primary)">${esc(nombreLia)} está consultando el ERP…</span></div>`;
    cont.appendChild(pensando);
    cont.scrollTop = cont.scrollHeight;

    try {
      const usarModeloAvanzado = $('select-modelo').value === 'pro';
      const r = await fetch('/ia/api/chat-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mensaje,
          conversacionId: estado.conversacionId,
          moduloContexto: 'ia',
          usarModeloAvanzado,
        }),
      });

      if (!r.ok || !r.body) {
        const errData = await r.json().catch(() => ({}));
        pensando.remove();
        agregarBurbuja({ emisor: 'ASISTENTE', contenido: errData.error || 'Error en la consulta.', esError: true });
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
            const st = pensando.querySelector('.ia-stream-status');
            if (st) st.textContent = ev.mensaje || `${nombreLia} está consultando…`;
          } else if (ev.tipo === 'delta' && ev.texto) {
            textoAcum += ev.texto;
            pensando.innerHTML = `<div>${formatearContenido(textoAcum)}</div>`;
            cont.scrollTop = cont.scrollHeight;
          } else if (ev.tipo === 'error') {
            pensando.remove();
            const detalle = ev.detalleTecnico ? `\n\nDetalle técnico: ${ev.detalleTecnico}` : '';
            agregarBurbuja({ emisor: 'ASISTENTE', contenido: `${ev.error || 'Error en la consulta.'}${detalle}`, esError: true });
            return;
          } else if (ev.tipo === 'fin') {
            eventoFinal = ev;
          }
        }
      }

      if (eventoFinal) {
        pensando.remove();
        estado.conversacionId = eventoFinal.conversacionId;
        agregarBurbuja({
          emisor: 'ASISTENTE',
          contenido: eventoFinal.respuesta || textoAcum,
          herramientasUsadas: eventoFinal.herramientasUsadas || [],
          accionesNavegacion: eventoFinal.accionesNavegacion || [],
          propuestas: eventoFinal.propuestas || [],
          modelo: eventoFinal.modelo || '',
          latenciaMs: eventoFinal.latenciaMs || 0,
        });
        if (eventoFinal.cambiosUI && eventoFinal.cambiosUI.perfilActualizado) {
          aplicarAparienciaPerfil(eventoFinal.cambiosUI.perfilActualizado);
        }
        if (estado.bootstrap && estado.bootstrap.config) {
          estado.bootstrap.config.consultasHoy = Number(estado.bootstrap.config.consultasHoy || 0) + 1;
          actualizarQuotaUI();
        }
        await refrescarConversaciones();
      } else if (!textoAcum) {
        pensando.remove();
        agregarBurbuja({ emisor: 'ASISTENTE', contenido: 'No se recibió respuesta del servidor.', esError: true });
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

  async function cargarFichas() {
    const est = $('filtro-ficha-estado').value;
    const url = est ? `/ia/api/fichas?estado=${encodeURIComponent(est)}` : '/ia/api/fichas';
    const r = await fetch(url);
    const data = await r.json();
    if (!data.ok) {
      $('lista-fichas').innerHTML = `<p style="color:#991b1b">${esc(data.error || 'Sin acceso')}</p>`;
      return;
    }
    estado.fichasCache = data.fichas || [];
    if (!estado.fichasCache.length) {
      $('lista-fichas').innerHTML = '<p style="color:var(--text-muted);font-size:.85rem">No hay fichas en este filtro.</p>';
      return;
    }
    $('lista-fichas').innerHTML = `<table><thead><tr><th>Módulo</th><th>Título / Clave</th><th>Tipo</th><th>Estado</th><th>Versión</th><th>Acciones</th></tr></thead><tbody>${
      estado.fichasCache.map((f) => `
        <tr>
          <td><strong>${esc(f.modulo)}</strong></td>
          <td><div>${esc(f.titulo)}</div><div style="font-size:.75rem;color:var(--text-muted)">${esc(f.clave)}${f.ruta ? ' · ' + esc(f.ruta) : ''}</div></td>
          <td>${esc(f.tipo)}</td>
          <td>${esc(f.estado)}</td>
          <td>v${f.version}</td>
          <td style="white-space:nowrap">
            <button type="button" class="select-modelo" style="height:28px;font-size:.76rem;cursor:pointer" data-edit-ficha="${f.id}">Editar</button>
            ${f.estado !== 'aprobada' ? `<button type="button" class="select-modelo" style="height:28px;font-size:.76rem;cursor:pointer" data-est-ficha="${f.id}" data-est="aprobada">Aprobar</button>` : ''}
            ${f.estado !== 'retirada' ? `<button type="button" class="select-modelo" style="height:28px;font-size:.76rem;cursor:pointer" data-est-ficha="${f.id}" data-est="retirada">Retirar</button>` : ''}
          </td>
        </tr>`).join('')
    }</tbody></table>`;

    $('lista-fichas').querySelectorAll('[data-edit-ficha]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const f = estado.fichasCache.find((x) => Number(x.id) === Number(btn.dataset.editFicha));
        if (!f) return;
        $('ficha-id').value = f.id;
        $('ficha-clave').value = f.clave || '';
        $('ficha-modulo').value = f.modulo || '';
        $('ficha-seccion').value = f.seccion || '';
        $('ficha-ruta').value = f.ruta || '';
        $('ficha-tipo').value = f.tipo || 'proceso';
        $('ficha-titulo').value = f.titulo || '';
        $('ficha-contenido').value = f.contenido || '';
        $('ficha-aprobar').checked = f.estado === 'aprobada';
        $('form-ficha-titulo').textContent = `Editar ficha: ${f.titulo}`;
        $('form-ficha-card').style.display = 'block';
      });
    });

    $('lista-fichas').querySelectorAll('[data-est-ficha]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await fetch(`/ia/api/fichas/${btn.dataset.estFicha}/estado`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ estado: btn.dataset.est }),
        });
        cargarFichas();
      });
    });
  }

  function cambiarTab(tab) {
    estado.tab = tab;
    $('tab-asistente').classList.toggle('active', tab === 'asistente');
    $('tab-fichas').classList.toggle('active', tab === 'fichas');
    $('tab-consumo').classList.toggle('active', tab === 'consumo');
    $('panel-asistente').classList.toggle('active', tab === 'asistente');
    $('panel-fichas').classList.toggle('active', tab === 'fichas');
    $('panel-consumo').classList.toggle('active', tab === 'consumo');
    if (tab === 'consumo') cargarConsumo();
    if (tab === 'fichas') cargarFichas();
  }

  async function init() {
    const r = await fetch('/ia/api/bootstrap');
    const data = await r.json();
    if (!data.ok) {
      $('chat-scroll').innerHTML = `<div class="empty-state"><h2>Acceso restringido</h2><p>${esc(data.error || 'No autorizado.')}</p></div>`;
      return;
    }
    estado.bootstrap = data;

    const nombreLia = (data.config && data.config.nombreAsistente) ? data.config.nombreAsistente : 'LIA';
    document.title = `${nombreLia} — LOG&SER`;
    const brandTitle = $('brand-title-ia');
    if (brandTitle) brandTitle.innerHTML = `✦ ${esc(nombreLia)} <span class="brand-badge">Gemini</span>`;
    const topbarTitle = $('topbar-title');
    if (topbarTitle) topbarTitle.textContent = `${nombreLia} · Asistente IA de LOG&SER`;

    $('usr-nombre').textContent = data.usuario.nombre || data.usuario.id;
    $('usr-alcance').textContent = `Rol: ${data.usuario.rol}${data.usuario.regional ? ' · ' + data.usuario.regional : ''}`;
    actualizarQuotaUI();
    aplicarAparienciaPerfil(data.perfil);

    const nombresMod = {
      home: 'Home',
      facturacion: 'Facturación',
      inventario: 'Inventario',
      talenthub: 'TalentHub',
      nomina: 'Nómina',
      sst: 'SST',
      clouddocs: 'Cloud Docs',
      contabilidad: 'Contabilidad',
    };
    $('modulos-pills').innerHTML = (data.modulosActivos || [])
      .map((m) => `<span class="pill-mod">${esc(nombresMod[m] || m)}</span>`)
      .join('');

    if (data.permisos && data.permisos.puedeModeloAvanzado) {
      $('select-modelo').style.display = 'inline-block';
    }
    if (data.permisos && data.permisos.puedeGestionarFichas) {
      $('tab-fichas').style.display = 'inline-block';
    }
    if (data.permisos && data.permisos.puedeVerConsumo) {
      $('tab-consumo').style.display = 'inline-block';
    }

    renderConversaciones();
    renderVacio();

    const convUrl = Number(new URLSearchParams(window.location.search).get('conv'));
    if (convUrl > 0) {
      cargarConversacion(convUrl);
    } else if (estado.tab === 'consumo' && data.permisos && data.permisos.puedeVerConsumo) {
      cambiarTab('consumo');
    } else if (estado.tab === 'fichas' && data.permisos && data.permisos.puedeGestionarFichas) {
      cambiarTab('fichas');
    }
  }

  $('btn-nueva').addEventListener('click', () => {
    estado.conversacionId = null;
    cambiarTab('asistente');
    renderConversaciones();
    renderVacio();
    $('input-mensaje').focus();
  });

  $('btn-olvidar-perfil').addEventListener('click', async () => {
    const r = await fetch('/ia/api/perfil', { method: 'DELETE' });
    const data = await r.json();
    if (data.ok) aplicarAparienciaPerfil(data.perfil);
  });

  $('tab-asistente').addEventListener('click', () => cambiarTab('asistente'));
  $('tab-fichas').addEventListener('click', () => cambiarTab('fichas'));
  $('tab-consumo').addEventListener('click', () => cambiarTab('consumo'));
  $('btn-refrescar-consumo').addEventListener('click', () => cargarConsumo());
  $('filtro-ficha-estado').addEventListener('change', () => cargarFichas());
  $('btn-indexar-rag').addEventListener('click', async () => {
    const btn = $('btn-indexar-rag');
    btn.disabled = true;
    const orig = btn.textContent;
    btn.textContent = 'Indexando PDFs…';
    try {
      const r = await fetch('/ia/api/documentos/indexar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forzar: false }),
      });
      const data = await r.json();
      if (!data.ok) alert(data.error || 'No se pudieron indexar los PDFs.');
      else {
        const resumen = (data.reporte || []).map((x) => `${x.clave}: ${x.estado}${x.bloques ? ` (${x.bloques} bloques)` : ''}`).join('\n');
        alert(`Indexación RAG completada:\n${resumen}`);
      }
    } catch (_) {
      alert('Error de conexión al indexar los PDFs.');
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  });

  $('btn-nueva-ficha').addEventListener('click', () => {
    $('form-ficha').reset();
    $('ficha-id').value = '';
    $('ficha-aprobar').checked = true;
    $('form-ficha-titulo').textContent = 'Nueva ficha';
    $('form-ficha-card').style.display = 'block';
  });
  $('btn-cancelar-ficha').addEventListener('click', () => {
    $('form-ficha-card').style.display = 'none';
  });
  $('form-ficha').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('ficha-id').value;
    const payload = {
      clave: $('ficha-clave').value.trim(),
      modulo: $('ficha-modulo').value.trim(),
      seccion: $('ficha-seccion').value.trim() || null,
      ruta: $('ficha-ruta').value.trim() || null,
      tipo: $('ficha-tipo').value,
      titulo: $('ficha-titulo').value.trim(),
      contenido: $('ficha-contenido').value.trim(),
      aprobar: $('ficha-aprobar').checked,
    };
    const r = await fetch(id ? `/ia/api/fichas/${id}` : '/ia/api/fichas', {
      method: id ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const res = await r.json();
    if (!res.ok) {
      alert(res.error || 'No se pudo guardar la ficha.');
      return;
    }
    $('form-ficha-card').style.display = 'none';
    cargarFichas();
  });

  $('form-chat').addEventListener('submit', (e) => {
    e.preventDefault();
    enviarMensaje();
  });

  $('input-mensaje').addEventListener('input', ajustarAlturaMensaje);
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
