'use strict';

(() => {
  const esc = (v) =>
    String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const VISTAS = {
    inicio: 'Inicio',
    identidad: 'Misión, Visión y Valores',
    politicas: 'Políticas',
    procesos: 'Mapa de Procesos',
    tickets: 'Mis Tickets',
  };

  let state = {
    usuario: null,
    permisos: { puedePublicarNovedades: false, puedeVerTickets: true },
    modulos: [],
    identidad: null,
    politicas: [],
    mapaProcesos: null,
    novedades: [],
    directorioResumen: null,
    ticketsData: null,
    politicaActiva: 'calidad',
    procesoActivo: 'gestion-operaciones',
  };

  // ── Navegación entre vistas y sincronización de ?vista= ──
  function activarVista(vista, actualizarUrl = true) {
    const valida = VISTAS[vista] ? vista : 'inicio';
    document.querySelectorAll('.view-panel').forEach((p) => p.classList.toggle('active', p.id === `vista-${valida}`));
    document.querySelectorAll('#homeNav .nav-item[data-vista]').forEach((b) => {
      b.classList.toggle('active', b.dataset.vista === valida);
    });
    const mobileTitle = document.getElementById('mobileHeaderTitle');
    if (mobileTitle) mobileTitle.textContent = VISTAS[valida];
    cerrarSidebarMovil();

    if (actualizarUrl) {
      const url = new URL(window.location.href);
      if (valida === 'inicio') url.searchParams.delete('vista');
      else url.searchParams.set('vista', valida);
      window.history.replaceState({}, '', url.pathname + url.search);
    }
  }

  function cerrarSidebarMovil() {
    document.getElementById('sidebar')?.classList.remove('open');
    document.getElementById('mobileBackdrop')?.classList.remove('open');
  }

  document.getElementById('btnMobileMenu')?.addEventListener('click', () => {
    document.getElementById('sidebar')?.classList.toggle('open');
    document.getElementById('mobileBackdrop')?.classList.toggle('open');
  });
  document.getElementById('mobileBackdrop')?.addEventListener('click', cerrarSidebarMovil);

  document.querySelectorAll('#homeNav .nav-item[data-vista]').forEach((btn) => {
    btn.addEventListener('click', () => activarVista(btn.dataset.vista));
  });
  document.addEventListener('click', (e) => {
    const go = e.target.closest('[data-ir-vista]');
    if (go) activarVista(go.dataset.irVista);
    const closeBtn = e.target.closest('[data-close-modal]');
    if (closeBtn) document.getElementById(closeBtn.dataset.closeModal)?.classList.remove('open');
  });
  document.querySelectorAll('.home-modal-overlay').forEach((ov) => {
    ov.addEventListener('click', (e) => { if (e.target === ov) ov.classList.remove('open'); });
  });

  // ── Utilidades de formato ──
  function fechaCorta(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
    return d.toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  function claseCategoria(cat) {
    const c = String(cat || '').toLowerCase();
    if (c === 'comunicado') return 'badge-comunicado';
    if (c === 'evento') return 'badge-evento';
    if (c === 'importante') return 'badge-importante';
    return 'badge-novedad';
  }

  function urlConUsuario(url) {
    if (!url || !state.usuario) return url || '#';
    if (url.startsWith('/home')) return url;
    const sep = url.includes('?') ? '&' : '?';
    return `${url}${sep}usuario=${encodeURIComponent(state.usuario.id)}`;
  }

  // ── Render: Hero + Módulos ──
  function renderHeroYModulos() {
    const u = state.usuario;
    const hora = new Date().getHours();
    const saludo = hora < 12 ? 'Buenos días' : hora < 19 ? 'Buenas tardes' : 'Buenas noches';
    const primerNombre = String(u.nombre || u.id).split(' ')[0];
    document.getElementById('heroSaludo').textContent = `${saludo}, ${primerNombre}`;

    const partes = [];
    if (u.cargo) partes.push(`<span>${esc(u.cargo)}</span>`);
    if (u.rol) partes.push(`<span>Rol: <b>${esc(u.rol)}</b></span>`);
    if (u.operacion) partes.push(`<span>Operación: <b>${esc(u.operacion)}</b></span>`);
    document.getElementById('heroMeta').innerHTML = partes.join(' · ') || esc(u.id);

    // Enlaces al Directorio (compatibles mientras Fase 3 migra Directorio)
    const dirUrl = urlConUsuario('/directorio-corporativo');
    ['linkDirectorioNav', 'btnIrDirectorioHero', 'btnDirAreas', 'btnTicketsPanelCompleto'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.href = dirUrl;
    });
    const orgEl = document.getElementById('btnDirOrg');
    if (orgEl) orgEl.href = `${dirUrl}#org`;

    if (state.permisos.puedePublicarNovedades) {
      document.getElementById('btnPublicarNovedadHero').style.display = 'inline-flex';
      document.getElementById('btnPublicarNovedadCard').style.display = 'inline-flex';
    }

    const grid = document.getElementById('modulosGrid');
    const modulos = (state.modulos || []).filter((m) => m.items && m.items.length);
    if (!modulos.length) {
      grid.innerHTML = '<div style="color:var(--text-muted);font-size:.86rem">No hay módulos adicionales asignados a tu rol.</div>';
    } else {
      grid.innerHTML = modulos
        .map((m) => {
          const destino = urlConUsuario(m.items[0].url);
          return `<a class="module-tile" href="${esc(destino)}">
            <span class="module-tile-icon">${esc(m.icono || '📁')}</span>
            <span class="module-tile-name">${esc(m.nombre)}</span>
            <span class="module-tile-count">${m.items.length} ${m.items.length === 1 ? 'sección' : 'secciones'}</span>
          </a>`;
        })
        .join('');
    }

    if (state.identidad && state.identidad.mision) {
      document.getElementById('resumenMisionInicio').textContent = state.identidad.mision.texto;
    }

    if (state.directorioResumen) {
      document.getElementById('kpiColabs').textContent = state.directorioResumen.totalColaboradores ?? '—';
      document.getElementById('kpiRegionales').textContent = state.directorioResumen.totalRegionales ?? '—';
      document.getElementById('kpiAreas').textContent = state.directorioResumen.totalAreas ?? '—';
    }
  }

  // ── Render: Novedades y Noticias ──
  function renderNovedades() {
    const cont = document.getElementById('novedadesList');
    const lista = state.novedades || [];
    if (!lista.length) {
      cont.innerHTML = '<div style="color:var(--text-muted);font-size:.86rem;padding:10px 0">Aún no hay novedades publicadas.</div>';
      return;
    }

    cont.innerHTML = lista
      .map((n) => {
        const accionesAdmin = state.permisos.puedePublicarNovedades
          ? `<button type="button" class="btn btn-outline btn-sm" data-edit-nov="${n.id}">Editar</button>
             <button type="button" class="btn btn-danger-soft btn-sm" data-del-nov="${n.id}">Archivar</button>`
          : '';
        return `<article class="news-card ${n.fijada ? 'fijada' : ''}">
          <div class="news-meta">
            <span class="badge ${claseCategoria(n.categoria)}">${esc(n.categoria)}</span>
            ${n.fijada ? '<span class="badge badge-comunicado">Fijada</span>' : ''}
            <span>${esc(fechaCorta(n.creadoEn))}</span>
            <span>· ${esc(n.autorNombre)}</span>
          </div>
          <h3 class="news-title">${esc(n.titulo)}</h3>
          <p class="news-summary">${esc(n.resumen)}</p>
          <div class="news-footer">
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              ${n.contenido ? `<button type="button" class="btn btn-outline btn-sm" data-ver-nov="${n.id}">Leer completo</button>` : ''}
              ${n.enlaceUrl ? `<a class="btn btn-outline btn-sm" href="${esc(n.enlaceUrl)}" ${/^https?:/i.test(n.enlaceUrl) ? 'target="_blank" rel="noopener"' : ''}>${esc(n.enlaceTexto || 'Abrir enlace')} →</a>` : ''}
            </div>
            <div style="display:flex;gap:6px">${accionesAdmin}</div>
          </div>
        </article>`;
      })
      .join('');

    cont.querySelectorAll('[data-ver-nov]').forEach((b) => {
      b.addEventListener('click', () => abrirVerNovedad(Number(b.dataset.verNov)));
    });
    cont.querySelectorAll('[data-edit-nov]').forEach((b) => {
      b.addEventListener('click', () => abrirFormNovedad(Number(b.dataset.editNov)));
    });
    cont.querySelectorAll('[data-del-nov]').forEach((b) => {
      b.addEventListener('click', () => archivarNovedad(Number(b.dataset.delNov)));
    });
  }

  function abrirVerNovedad(id) {
    const n = state.novedades.find((x) => x.id === id);
    if (!n) return;
    document.getElementById('verNovTitulo').textContent = n.titulo;
    document.getElementById('verNovBody').innerHTML = `
      <div class="news-meta" style="margin-bottom:12px">
        <span class="badge ${claseCategoria(n.categoria)}">${esc(n.categoria)}</span>
        <span>${esc(fechaCorta(n.creadoEn))}</span>
        <span>· Publicado por ${esc(n.autorNombre)}</span>
      </div>
      <p style="font-weight:600;margin-bottom:12px;font-size:.94rem">${esc(n.resumen)}</p>
      <div style="white-space:pre-line;font-size:.9rem;color:var(--text-muted);line-height:1.6">${esc(n.contenido || '')}</div>
    `;
    document.getElementById('verNovFoot').innerHTML = n.enlaceUrl
      ? `<a class="btn btn-accent btn-sm" href="${esc(n.enlaceUrl)}" ${/^https?:/i.test(n.enlaceUrl) ? 'target="_blank" rel="noopener"' : ''}>${esc(n.enlaceTexto || 'Abrir enlace')}</a>`
      : '';
    document.getElementById('modalVerNovedad').classList.add('open');
  }

  function abrirFormNovedad(id = null) {
    const n = id ? state.novedades.find((x) => x.id === id) : null;
    document.getElementById('formNovTitulo').textContent = n ? 'Editar novedad' : 'Nueva novedad corporativa';
    document.getElementById('btnGuardarNovedad').textContent = n ? 'Guardar cambios' : 'Publicar';
    document.getElementById('novId').value = n ? String(n.id) : '';
    document.getElementById('novTitulo').value = n ? n.titulo : '';
    document.getElementById('novCategoria').value = n ? n.categoria : 'Comunicado';
    document.getElementById('novFijada').checked = Boolean(n && n.fijada);
    document.getElementById('novResumen').value = n ? n.resumen : '';
    document.getElementById('novContenido').value = n ? n.contenido : '';
    document.getElementById('novEnlaceUrl').value = n ? n.enlaceUrl : '';
    document.getElementById('novEnlaceTexto').value = n ? n.enlaceTexto : '';
    document.getElementById('novFormError').style.display = 'none';
    document.getElementById('modalFormNovedad').classList.add('open');
  }

  ['btnPublicarNovedadHero', 'btnPublicarNovedadCard'].forEach((id) => {
    document.getElementById(id)?.addEventListener('click', () => abrirFormNovedad(null));
  });

  document.getElementById('formNovedad')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('novFormError');
    const btn = document.getElementById('btnGuardarNovedad');
    errEl.style.display = 'none';
    btn.disabled = true;

    const id = document.getElementById('novId').value.trim();
    const payload = {
      titulo: document.getElementById('novTitulo').value.trim(),
      categoria: document.getElementById('novCategoria').value,
      fijada: document.getElementById('novFijada').checked,
      resumen: document.getElementById('novResumen').value.trim(),
      contenido: document.getElementById('novContenido').value.trim(),
      enlaceUrl: document.getElementById('novEnlaceUrl').value.trim(),
      enlaceTexto: document.getElementById('novEnlaceTexto').value.trim(),
    };

    try {
      const resp = await fetch(id ? `/home/api/novedades/${encodeURIComponent(id)}` : '/home/api/novedades', {
        method: id ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) {
        errEl.textContent = data.error || 'No se pudo guardar la novedad.';
        errEl.style.display = 'block';
        return;
      }
      state.novedades = data.novedades || state.novedades;
      renderNovedades();
      document.getElementById('modalFormNovedad').classList.remove('open');
    } catch {
      errEl.textContent = 'Error de conexión al guardar.';
      errEl.style.display = 'block';
    } finally {
      btn.disabled = false;
    }
  });

  async function archivarNovedad(id) {
    if (!window.confirm('¿Archivar esta novedad para que deje de mostrarse en el Home?')) return;
    const resp = await fetch(`/home/api/novedades/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { 'Accept': 'application/json' },
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && data.ok) {
      state.novedades = data.novedades || [];
      renderNovedades();
    }
  }

  // ── Render: Identidad (Misión, Visión, Valores) ──
  function renderIdentidad() {
    const id = state.identidad;
    if (!id) return;

    document.getElementById('mvGrid').innerHTML = `
      <article class="mv-card">
        <div class="mv-head">
          <h3 class="mv-title">${esc(id.mision.titulo)}</h3>
          <span class="mv-meta">${esc(id.mision.version)} · ${esc(id.mision.fechaEmision)}</span>
        </div>
        <p class="mv-text">${esc(id.mision.texto)}</p>
        <div class="mv-pills">${id.mision.pilares.map((p) => `<span class="mv-pill">${esc(p)}</span>`).join('')}</div>
      </article>
      <article class="mv-card vision">
        <div class="mv-head">
          <h3 class="mv-title">${esc(id.vision.titulo)}</h3>
          <span class="mv-meta">${esc(id.vision.version)} · ${esc(id.vision.fechaEmision)}</span>
        </div>
        <p class="mv-text">${esc(id.vision.texto)}</p>
        <div class="mv-pills">${id.vision.pilares.map((p) => `<span class="mv-pill">${esc(p)}</span>`).join('')}</div>
      </article>
    `;

    const grid = document.getElementById('valoresGrid');
    grid.innerHTML = id.valores
      .map((v, idx) => `
        <button type="button" class="valor-card ${idx === 0 ? 'expanded' : ''}" data-valor-id="${esc(v.id)}">
          <div class="valor-top">
            <span class="valor-name">${esc(v.nombre)}</span>
            <span style="font-size:.74rem;color:var(--text-muted)">Ver práctica ▾</span>
          </div>
          <div class="valor-lema">${esc(v.lema)}</div>
          <div class="valor-desc">${esc(v.descripcion)}</div>
          <div class="valor-practica"><b>En el día a día:</b> ${esc(v.practicaDiaria)}</div>
        </button>
      `)
      .join('');

    grid.querySelectorAll('.valor-card').forEach((card) => {
      card.addEventListener('click', () => card.classList.toggle('expanded'));
    });
  }

  // ── Render: Políticas interactivas ──
  function renderPoliticas() {
    const lista = state.politicas || [];
    if (!lista.length) return;

    const tabs = document.getElementById('policyTabs');
    tabs.innerHTML = lista
      .map((p) => `
        <button type="button" class="policy-tab ${p.id === state.politicaActiva ? 'active' : ''}" data-policy-id="${esc(p.id)}">
          <span>${esc(p.titulo)}</span>
          <small>${esc(p.codigo)} · ${esc(p.version)} (${esc(p.fecha)})</small>
        </button>
      `)
      .join('');

    tabs.querySelectorAll('.policy-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.politicaActiva = btn.dataset.policyId;
        renderPoliticas();
      });
    });

    const p = lista.find((x) => x.id === state.politicaActiva) || lista[0];
    const liderazgoHtml = p.liderazgo
      ? `<div style="margin-top:18px;padding:16px;border-radius:12px;background:var(--bg);border:1px solid var(--border)">
          <div class="card-label" style="margin-bottom:6px">${esc(p.liderazgo.titulo)}</div>
          <p style="font-size:.86rem;color:var(--text-muted);margin-bottom:10px">${esc(p.liderazgo.intro)}</p>
          <ul class="policy-list">${p.liderazgo.puntos.map((pt) => `<li>${esc(pt)}</li>`).join('')}</ul>
        </div>`
      : '';

    document.getElementById('policyViewer').innerHTML = `
      <div class="policy-doc-head">
        <div>
          <span class="policy-code-badge">${esc(p.codigo)} · ${esc(p.version)} · ${esc(p.fecha)}</span>
          <h3 style="font-family:'Outfit',sans-serif;font-size:1.3rem;margin-top:8px">${esc(p.titulo)}</h3>
          <p style="font-size:.88rem;color:var(--text-muted);margin-top:4px;max-width:780px">${esc(p.introduccion)}</p>
        </div>
        <button type="button" class="btn btn-outline btn-sm" id="btnVerControlCambios">Control de cambios y aprobación</button>
      </div>

      <div class="policy-two-col">
        <div>
          <div class="card-label">Nuestros compromisos</div>
          <ul class="policy-list">${p.compromisos.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>
        </div>
        <div>
          <div class="card-label">Objetivos de la política</div>
          <div class="obj-grid">
            ${p.objetivos.map((o) => `<div class="obj-item"><strong>${esc(o.titulo)}</strong><p>${esc(o.detalle)}</p></div>`).join('')}
          </div>
        </div>
      </div>

      ${liderazgoHtml}

      <div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border);font-size:.82rem;color:var(--text-muted)">
        <b>Alcance:</b> ${esc(p.alcance)}
      </div>
    `;

    document.getElementById('btnVerControlCambios')?.addEventListener('click', () => {
      document.getElementById('ccTitulo').textContent = `${p.titulo} (${p.codigo} ${p.version})`;
      document.getElementById('ccBody').innerHTML = `
        <div style="font-size:.86rem;margin-bottom:16px;display:flex;flex-direction:column;gap:4px">
          <div><b>Elaboró:</b> ${esc(p.aprobacion.elaboro)}</div>
          <div><b>Revisó:</b> ${esc(p.aprobacion.reviso)}</div>
          <div><b>Aprobó:</b> ${esc(p.aprobacion.aprobo)}</div>
        </div>
        <div class="card-label">Historial de versiones</div>
        <div style="display:flex;flex-direction:column;gap:8px">
          ${p.controlCambios
            .map((c) => `<div style="padding:10px 12px;border-radius:9px;background:var(--bg);border:1px solid var(--border);font-size:.84rem">
              <b>Versión ${esc(c.version)}</b> · <span style="color:var(--text-muted)">${esc(c.fecha)}</span>
              <div style="margin-top:3px">${esc(c.descripcion)}</div>
            </div>`)
            .join('')}
        </div>
      `;
      document.getElementById('modalControlCambios').classList.add('open');
    });
  }

  // ── Render: Mapa de Procesos interactivo (GE-D-006 V02) ──
  function renderMapaProcesos() {
    const mapa = state.mapaProcesos;
    if (!mapa) return;

    document.getElementById('mapaMetaSub').textContent =
      `${mapa.codigo} · ${mapa.version} (${mapa.actualizacion}) — Haz clic en cada proceso para explorar su rol y módulos.`;

    const todos = [];
    mapa.niveles.forEach((n) => n.procesos.forEach((pr) => todos.push({ ...pr, nivelTitulo: n.titulo })));

    document.getElementById('processDiagram').innerHTML = `
      <div class="process-side entrada">
        <span>${esc(mapa.entrada.titulo)}</span>
        <small>${esc(mapa.entrada.descripcion)}</small>
      </div>
      <div class="process-lanes">
        ${mapa.niveles
          .map((nivel) => `
            <div class="process-lane ${esc(nivel.id)}">
              <div class="lane-head">
                <span class="lane-title">${esc(nivel.titulo)}</span>
                <span class="lane-sub">${esc(nivel.subtitulo)}</span>
              </div>
              <div class="process-nodes">
                ${nivel.procesos
                  .map((pr) => `
                    <button type="button" class="process-node ${pr.id === state.procesoActivo ? 'selected' : ''}" data-proc-id="${esc(pr.id)}">
                      <span>${esc(pr.nombre)}</span>
                      <small>${pr.modulos.length} ${pr.modulos.length === 1 ? 'módulo' : 'módulos'}</small>
                    </button>
                  `)
                  .join('')}
              </div>
            </div>
          `)
          .join('')}
      </div>
      <div class="process-side salida">
        <span>${esc(mapa.salida.titulo)}</span>
        <small>${esc(mapa.salida.descripcion)}</small>
      </div>
    `;

    document.querySelectorAll('#processDiagram .process-node').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.procesoActivo = btn.dataset.procId;
        renderMapaProcesos();
      });
    });

    const activo = todos.find((x) => x.id === state.procesoActivo) || todos[0];
    document.getElementById('processInspector').innerHTML = `
      <div class="process-inspector">
        <div>
          <div class="card-label">${esc(activo.nivelTitulo)}</div>
          <h3 style="font-family:'Outfit',sans-serif;font-size:1.25rem;margin-bottom:8px">${esc(activo.nombre)}</h3>
          <p style="font-size:.9rem;color:var(--text-muted);line-height:1.58">${esc(activo.descripcion)}</p>
        </div>
        <div>
          <div class="card-label">Entregables clave</div>
          <div class="mv-pills" style="margin-bottom:14px">
            ${activo.entregables.map((e) => `<span class="mv-pill">${esc(e)}</span>`).join('')}
          </div>
          <div class="card-label">Módulos en LogyApp</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${activo.modulos.map((m) => `<a class="btn btn-outline btn-sm" href="${esc(urlConUsuario(m.ruta))}">${esc(m.nombre)} →</a>`).join('')}
          </div>
        </div>
      </div>
    `;
  }

  // ── Render: Mis Tickets ──
  async function cargarTickets() {
    if (!state.usuario) return;
    try {
      const resp = await fetch(`/tickets/api/mis-tickets?usuario=${encodeURIComponent(state.usuario.id)}`);
      if (!resp.ok) throw new Error('No disponible');
      const data = await resp.json();
      state.ticketsData = data;

      const porEstado = data.porEstado || {};
      const abiertos = (porEstado['Pendiente'] || 0) + (porEstado['En proceso'] || 0) + (porEstado['Abierto'] || 0);
      document.getElementById('kpiTkTotal').textContent = data.total ?? 0;
      document.getElementById('kpiTkAbiertos').textContent = abiertos;
      document.getElementById('kpiTkCalificar').textContent = data.porCalificar ?? 0;

      const mini = document.getElementById('ticketsMiniList');
      const lista = data.tickets || [];
      if (!lista.length) {
        mini.innerHTML = '<div style="font-size:.82rem;color:var(--text-muted)">No tienes tickets registrados en esta quincena.</div>';
      } else {
        mini.innerHTML = lista.slice(0, 4).map((t) => `
          <div class="ticket-mini-item">
            <div style="min-width:0">
              <div class="ticket-mini-title">${esc(t.modulo || 'Ticket')} · ${esc(t.motivo || t.novedad || 'Novedad')}</div>
              <div class="ticket-mini-sub">${esc(fechaCorta(t.fechaRegistro))} · ${esc(t.operacion || '')}</div>
            </div>
            <span class="badge badge-comunicado">${esc(t.estado || 'Registrado')}</span>
          </div>
        `).join('');
      }

      const full = document.getElementById('ticketsFullContainer');
      if (data.quincena) {
        document.getElementById('ticketsSub').textContent =
          `Quincena actual (${data.quincena.desde} al ${data.quincena.hasta}) · ${data.total} registrados, ${data.porCalificar || 0} por calificar.`;
      }
      if (!lista.length) {
        full.innerHTML = '<div style="color:var(--text-muted);font-size:.9rem">No tienes tickets en esta quincena.</div>';
      } else {
        full.innerHTML = `<div class="ticket-mini-list" style="margin:0">${lista.map((t) => `
          <div class="ticket-mini-item" style="padding:12px 14px">
            <div style="min-width:0">
              <div class="ticket-mini-title">#${esc(t.id)} · ${esc(t.modulo || '')} — ${esc(t.motivo || 'Sin motivo')}</div>
              <div class="ticket-mini-sub">${esc(fechaCorta(t.fechaRegistro))} · ${esc(t.operacion || '')} ${t.descripcion ? `· ${esc(String(t.descripcion).slice(0, 90))}` : ''}</div>
            </div>
            <span class="badge ${t.porCalificar ? 'badge-importante' : 'badge-comunicado'}">${esc(t.porCalificar ? 'Por calificar' : (t.estado || 'Registrado'))}</span>
          </div>
        `).join('')}</div>`;
      }
    } catch {
      document.getElementById('ticketsMiniList').innerHTML = '<div style="font-size:.82rem;color:var(--text-muted)">Resumen de tickets no disponible en este momento.</div>';
      document.getElementById('ticketsFullContainer').innerHTML = '<div style="font-size:.88rem;color:var(--text-muted)">No se pudieron cargar tus tickets.</div>';
    }
  }

  // ── Arranque principal ──
  async function init() {
    const vistaInicial = new URLSearchParams(window.location.search).get('vista') || 'inicio';
    activarVista(vistaInicial, false);

    try {
      const resp = await fetch('/home/api/bootstrap', { headers: { 'Accept': 'application/json' } });
      if (resp.status === 401) {
        window.location.assign('/login?next=' + encodeURIComponent(window.location.pathname + window.location.search));
        return;
      }
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || 'Error cargando Home');

      state = { ...state, ...data };
      window.APP_CONFIG = { ...(window.APP_CONFIG || {}), usuarioId: state.usuario.id };

      renderHeroYModulos();
      renderNovedades();
      renderIdentidad();
      renderPoliticas();
      renderMapaProcesos();
      cargarTickets();
    } catch (err) {
      document.getElementById('heroMeta').textContent = 'Error cargando el portal: ' + err.message;
    }
  }

  init();
})();
