'use strict';

(() => {
  const esc = (v) =>
    String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let state = {
    usuario: null,
    permisos: { puedePublicarNovedades: false, puedeVerTickets: true },
    rolesDisponibles: [],
    modulos: [],
    identidad: null,
    politicas: [],
    mapaProcesos: null,
    novedades: [],
    directorioResumen: null,
    politicaActiva: 'calidad',
    procesoActivo: 'gestion-operaciones',
  };
  let irAVista = () => {};
  let quitarAdjuntoActual = false;

  function fechaCorta(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
    return d.toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  function claseCategoria(cat) {
    const c = String(cat || '').toLowerCase();
    if (c === 'comunicado') return 'home-badge-comunicado';
    if (c === 'evento') return 'home-badge-evento';
    if (c === 'importante') return 'home-badge-importante';
    return 'home-badge-novedad';
  }

  function urlModulo(url) {
    if (!url) return '#';
    if (url.startsWith('/directorio-corporativo')) return '/home?tab=departamentos';
    return url;
  }

  function renderHeroYModulos() {
    const u = state.usuario;
    if (!u) return;
    const hora = new Date().getHours();
    const saludo = hora < 12 ? 'Buenos días' : hora < 19 ? 'Buenas tardes' : 'Buenas noches';
    const primerNombre = String(u.nombre || u.id).split(' ')[0];
    document.getElementById('heroSaludo').textContent = `${saludo}, ${primerNombre}`;

    // Avatar circular con foto corporativa (o iniciales)
    const avatarEl = document.getElementById('heroAvatar');
    if (avatarEl) {
      const partesNom = String(u.nombre || u.id || 'L').trim().split(/\s+/).filter(Boolean);
      const iniciales = partesNom.length >= 2
        ? (partesNom[0][0] + partesNom[1][0]).toUpperCase()
        : (partesNom[0] || 'L').slice(0, 2).toUpperCase();
      const tieneFoto = Boolean(u.foto && typeof u.foto === 'string' && !u.foto.includes('/usuario.png'));
      avatarEl.innerHTML = tieneFoto
        ? `<img src="${esc(u.foto)}" alt="Foto de perfil" onerror="this.parentElement.innerHTML='<span class=\\'home-hero-avatar-initials\\'>${esc(iniciales)}</span>'">`
        : `<span class="home-hero-avatar-initials">${esc(iniciales)}</span>`;
    }

    const partes = [];
    if (u.cargo) partes.push(`<span class="home-meta-pill">${esc(u.cargo)}</span>`);
    if (u.rol) partes.push(`<span class="home-meta-pill">Rol: <b>${esc(u.rol)}</b></span>`);
    if (u.operacion) partes.push(`<span class="home-meta-pill">Operación: <b>${esc(u.operacion)}</b></span>`);
    document.getElementById('heroMeta').innerHTML = partes.join('') || `<span class="home-meta-pill">${esc(u.id)}</span>`;

    if (state.permisos.puedePublicarNovedades) {
      const b1 = document.getElementById('btnPublicarNovedadHero');
      const b2 = document.getElementById('btnPublicarNovedadCard');
      if (b1) b1.style.display = 'inline-flex';
      if (b2) b2.style.display = 'inline-flex';
    }

    // Bloque de módulos estilo íconos circulares compactos (Android)
    const dock = document.getElementById('modulosDock');
    const modulos = (state.modulos || []).filter((m) => {
      const mod = String(m.modulo || '').toLowerCase();
      return m.items && m.items.length && mod !== 'directorio' && mod !== 'home';
    });
    if (!modulos.length) {
      dock.innerHTML = '<div style="color:var(--text-muted);font-size:.84rem">No hay módulos adicionales asignados a tu rol.</div>';
    } else {
      dock.innerHTML = modulos
        .map((m) => {
          const destino = urlModulo(m.items[0].url);
          return `<a class="app-circle-item" href="${esc(destino)}" title="${esc(m.nombre)}">
            <span class="app-circle-icon" aria-hidden="true">${esc(m.icono || '📁')}</span>
            <span class="app-circle-label">${esc(m.nombre)}</span>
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

  function renderNovedades() {
    const cont = document.getElementById('novedadesList');
    const lista = state.novedades || [];
    if (!lista.length) {
      cont.innerHTML = '<div style="color:var(--text-muted);font-size:.85rem;padding:8px 0">Aún no hay novedades publicadas para tu rol.</div>';
      return;
    }

    cont.innerHTML = lista
      .map((n) => {
        const accionesAdmin = state.permisos.puedePublicarNovedades
          ? `<button type="button" class="home-btn home-btn-outline home-btn-sm" data-edit-nov="${n.id}">Editar</button>
             <button type="button" class="home-btn home-btn-danger home-btn-sm" data-del-nov="${n.id}">Archivar</button>`
          : '';
        const badgeRoles =
          state.permisos.puedePublicarNovedades && n.rolesVisibles && n.rolesVisibles !== 'Todos'
            ? `<span class="home-badge home-badge-neutral" title="Visible solo para: ${esc(n.rolesVisibles)}">👁️ ${esc(n.rolesVisibles)}</span>`
            : '';
        const imagenHtml =
          n.adjuntoUrl && n.esImagen
            ? `<div class="home-news-img-wrap" data-ver-nov="${n.id}">
                 <img class="home-news-img" src="${esc(n.adjuntoUrl)}" alt="${esc(n.titulo)}" loading="lazy">
               </div>`
            : '';
        const archivoBtn =
          n.adjuntoUrl && !n.esImagen
            ? `<a class="home-btn home-btn-outline home-btn-sm" href="${esc(n.adjuntoUrl)}" target="_blank" rel="noopener" download="${esc(n.adjuntoNombre || 'archivo')}">📎 ${esc(n.adjuntoNombre || 'Descargar archivo')}</a>`
            : '';

        return `<article class="home-news-card ${n.fijada ? 'fijada' : ''}">
          <div class="home-news-meta">
            <span class="home-badge ${claseCategoria(n.categoria)}">${esc(n.categoria)}</span>
            ${n.fijada ? '<span class="home-badge home-badge-neutral">Fijada</span>' : ''}
            ${badgeRoles}
            <span>${esc(fechaCorta(n.creadoEn))}</span>
            <span>· ${esc(n.autorNombre)}</span>
          </div>
          <h3 class="home-news-title">${esc(n.titulo)}</h3>
          ${n.resumen ? `<p class="home-news-summary">${esc(n.resumen)}</p>` : ''}
          ${imagenHtml}
          <div class="home-news-foot">
            <div style="display:flex;gap:7px;flex-wrap:wrap">
              ${n.contenido || (n.adjuntoUrl && n.esImagen) ? `<button type="button" class="home-btn home-btn-outline home-btn-sm" data-ver-nov="${n.id}">${n.contenido ? 'Leer completo' : 'Ampliar imagen'}</button>` : ''}
              ${archivoBtn}
              ${n.enlaceUrl ? `<a class="home-btn home-btn-outline home-btn-sm" href="${esc(n.enlaceUrl)}" ${/^https?:/i.test(n.enlaceUrl) ? 'target="_blank" rel="noopener"' : ''}>${esc(n.enlaceTexto || 'Abrir enlace')} →</a>` : ''}
            </div>
            <div style="display:flex;gap:6px">${accionesAdmin}</div>
          </div>
        </article>`;
      })
      .join('');

    cont.querySelectorAll('[data-ver-nov]').forEach((b) => b.addEventListener('click', () => abrirVerNovedad(Number(b.dataset.verNov))));
    cont.querySelectorAll('[data-edit-nov]').forEach((b) => b.addEventListener('click', () => abrirFormNovedad(Number(b.dataset.editNov))));
    cont.querySelectorAll('[data-del-nov]').forEach((b) => b.addEventListener('click', () => archivarNovedad(Number(b.dataset.delNov))));
  }

  function abrirVerNovedad(id) {
    const n = state.novedades.find((x) => x.id === id);
    if (!n) return;
    document.getElementById('verNovTitulo').textContent = n.titulo;
    const imgHtml = n.adjuntoUrl && n.esImagen
      ? `<a href="${esc(n.adjuntoUrl)}" target="_blank" rel="noopener" style="display:block;margin-bottom:14px">
           <img src="${esc(n.adjuntoUrl)}" alt="${esc(n.titulo)}" style="width:100%;max-height:520px;object-fit:contain;border-radius:10px;border:1px solid var(--border);background:var(--bg-elevated)">
         </a>`
      : '';
    document.getElementById('verNovBody').innerHTML = `
      <div class="home-news-meta" style="margin-bottom:12px">
        <span class="home-badge ${claseCategoria(n.categoria)}">${esc(n.categoria)}</span>
        <span>${esc(fechaCorta(n.creadoEn))}</span>
        <span>· Publicado por ${esc(n.autorNombre)}</span>
      </div>
      ${n.resumen ? `<p style="font-weight:600;margin-bottom:12px;font-size:.92rem">${esc(n.resumen)}</p>` : ''}
      ${imgHtml}
      ${n.contenido ? `<div style="white-space:pre-line;font-size:.88rem;color:var(--text-muted);line-height:1.6">${esc(n.contenido)}</div>` : ''}
    `;
    const footBtns = [];
    if (n.adjuntoUrl) {
      footBtns.push(`<a class="home-btn home-btn-outline home-btn-sm" href="${esc(n.adjuntoUrl)}" target="_blank" rel="noopener" download="${esc(n.adjuntoNombre || 'adjunto')}">📎 Descargar ${esc(n.adjuntoNombre || 'adjunto')}</a>`);
    }
    if (n.enlaceUrl) {
      footBtns.push(`<a class="home-btn home-btn-accent home-btn-sm" href="${esc(n.enlaceUrl)}" ${/^https?:/i.test(n.enlaceUrl) ? 'target="_blank" rel="noopener"' : ''}>${esc(n.enlaceTexto || 'Abrir enlace')}</a>`);
    }
    document.getElementById('verNovFoot').innerHTML = footBtns.join('');
    document.getElementById('modalVerNovedad').classList.add('open');
  }

  function renderSelectorRoles(rolesSeleccionadosRaw = 'Todos') {
    const chkTodos = document.getElementById('novRolesTodos');
    const wrap = document.getElementById('novRolesWrap');
    const cont = document.getElementById('novRolesLista');
    if (!chkTodos || !wrap || !cont) return;

    const esTodos = !rolesSeleccionadosRaw || String(rolesSeleccionadosRaw).trim().toLowerCase() === 'todos';
    const selSet = new Set(
      esTodos
        ? []
        : String(rolesSeleccionadosRaw)
            .split(',')
            .map((r) => r.trim().toLowerCase())
            .filter(Boolean)
    );

    chkTodos.checked = esTodos;
    wrap.style.display = esTodos ? 'none' : 'block';

    cont.innerHTML = (state.rolesDisponibles || [])
      .map((rol) => {
        const checked = selSet.has(rol.toLowerCase());
        return `<label class="home-role-chip ${checked ? 'checked' : ''}">
          <input type="checkbox" name="novRolItem" value="${esc(rol)}" ${checked ? 'checked' : ''}>
          <span>${esc(rol)}</span>
        </label>`;
      })
      .join('');

    cont.querySelectorAll('input[name="novRolItem"]').forEach((inp) => {
      inp.addEventListener('change', () => inp.closest('.home-role-chip')?.classList.toggle('checked', inp.checked));
    });
  }

  function abrirFormNovedad(id = null) {
    const n = id ? state.novedades.find((x) => x.id === id) : null;
    quitarAdjuntoActual = false;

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

    const fileInput = document.getElementById('novAdjunto');
    if (fileInput) fileInput.value = '';
    const actualWrap = document.getElementById('novAdjuntoActual');
    const actualNom = document.getElementById('novAdjuntoActualNombre');
    const previewImg = document.getElementById('novAdjuntoPreview');
    if (n && n.adjuntoUrl) {
      actualNom.textContent = `📎 Adjunto actual: ${n.adjuntoNombre || 'archivo'}`;
      actualWrap.style.display = 'flex';
      if (n.esImagen) {
        previewImg.src = n.adjuntoUrl;
        previewImg.style.display = 'block';
      } else {
        previewImg.style.display = 'none';
      }
    } else {
      actualWrap.style.display = 'none';
      previewImg.style.display = 'none';
    }

    renderSelectorRoles(n ? n.rolesVisibles : 'Todos');
    document.getElementById('novFormError').style.display = 'none';
    document.getElementById('modalFormNovedad').classList.add('open');
  }

  async function archivarNovedad(id) {
    if (!window.confirm('¿Archivar esta novedad para que deje de mostrarse en el Home?')) return;
    const resp = await fetch(`/home/api/novedades/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { Accept: 'application/json' } });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && data.ok) {
      state.novedades = data.novedades || [];
      renderNovedades();
    }
  }

  function renderIdentidad() {
    const id = state.identidad;
    if (!id) return;

    document.getElementById('mvGrid').innerHTML = `
      <article class="home-mv-card">
        <div class="home-mv-head">
          <h3 class="home-mv-title">${esc(id.mision.titulo)}</h3>
          <span class="home-mv-meta">${esc(id.mision.version)} · ${esc(id.mision.fechaEmision)}</span>
        </div>
        <p class="home-mv-text">${esc(id.mision.texto)}</p>
        <div class="home-pills">${id.mision.pilares.map((p) => `<span class="home-pill">${esc(p)}</span>`).join('')}</div>
      </article>
      <article class="home-mv-card vision">
        <div class="home-mv-head">
          <h3 class="home-mv-title">${esc(id.vision.titulo)}</h3>
          <span class="home-mv-meta">${esc(id.vision.version)} · ${esc(id.vision.fechaEmision)}</span>
        </div>
        <p class="home-mv-text">${esc(id.vision.texto)}</p>
        <div class="home-pills">${id.vision.pilares.map((p) => `<span class="home-pill">${esc(p)}</span>`).join('')}</div>
      </article>
    `;

    const grid = document.getElementById('valoresGrid');
    grid.innerHTML = id.valores
      .map((v, idx) => `
        <button type="button" class="home-valor-card ${idx === 0 ? 'expanded' : ''}" data-valor-id="${esc(v.id)}">
          <div class="home-valor-top">
            <span class="home-valor-name">${esc(v.nombre)}</span>
            <span style="font-size:.72rem;color:var(--text-muted)">Práctica diaria ▾</span>
          </div>
          <div class="home-valor-lema">${esc(v.lema)}</div>
          <div class="home-valor-desc">${esc(v.descripcion)}</div>
          <div class="home-valor-practica"><b>En el día a día:</b> ${esc(v.practicaDiaria)}</div>
        </button>
      `)
      .join('');

    grid.querySelectorAll('.home-valor-card').forEach((card) => {
      card.addEventListener('click', () => card.classList.toggle('expanded'));
    });
  }

  function renderPoliticas() {
    const lista = state.politicas || [];
    if (!lista.length) return;

    const tabs = document.getElementById('policyTabs');
    tabs.innerHTML = lista
      .map((p) => `
        <button type="button" class="home-policy-tab ${p.id === state.politicaActiva ? 'active' : ''}" data-policy-id="${esc(p.id)}">
          <span>${esc(p.titulo)}</span>
          <small>${esc(p.codigo)} · ${esc(p.version)} (${esc(p.fecha)})</small>
        </button>
      `)
      .join('');

    tabs.querySelectorAll('.home-policy-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.politicaActiva = btn.dataset.policyId;
        renderPoliticas();
      });
    });

    const p = lista.find((x) => x.id === state.politicaActiva) || lista[0];
    const liderazgoHtml = p.liderazgo
      ? `<div style="margin-top:16px;padding:14px 16px;border-radius:11px;background:var(--bg);border:1px solid var(--border)">
          <div class="home-card-label" style="margin-bottom:6px">${esc(p.liderazgo.titulo)}</div>
          <p style="font-size:.84rem;color:var(--text-muted);margin-bottom:10px">${esc(p.liderazgo.intro)}</p>
          <ul class="home-policy-list">${p.liderazgo.puntos.map((pt) => `<li>${esc(pt)}</li>`).join('')}</ul>
        </div>`
      : '';

    document.getElementById('policyViewer').innerHTML = `
      <div class="home-policy-head">
        <div>
          <span class="home-policy-code">${esc(p.codigo)} · ${esc(p.version)} · ${esc(p.fecha)}</span>
          <h3 style="font-family: var(--font-base, 'Inter', sans-serif);font-size:1.22rem;margin-top:8px">${esc(p.titulo)}</h3>
          <p style="font-size:.86rem;color:var(--text-muted);margin-top:4px;max-width:780px">${esc(p.introduccion)}</p>
        </div>
        <button type="button" class="home-btn home-btn-outline home-btn-sm" id="btnVerControlCambios">Control de cambios</button>
      </div>

      <div class="home-policy-cols">
        <div>
          <div class="home-card-label">Nuestros compromisos</div>
          <ul class="home-policy-list">${p.compromisos.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>
        </div>
        <div>
          <div class="home-card-label">Objetivos de la política</div>
          <div class="home-obj-grid">
            ${p.objetivos.map((o) => `<div class="home-obj-item"><strong>${esc(o.titulo)}</strong><p>${esc(o.detalle)}</p></div>`).join('')}
          </div>
        </div>
      </div>

      ${liderazgoHtml}

      <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border);font-size:.8rem;color:var(--text-muted)">
        <b>Alcance:</b> ${esc(p.alcance)}
      </div>
    `;

    document.getElementById('btnVerControlCambios')?.addEventListener('click', () => {
      document.getElementById('ccTitulo').textContent = `${p.titulo} (${p.codigo} ${p.version})`;
      document.getElementById('ccBody').innerHTML = `
        <div style="font-size:.84rem;margin-bottom:14px;display:flex;flex-direction:column;gap:4px">
          <div><b>Elaboró:</b> ${esc(p.aprobacion.elaboro)}</div>
          <div><b>Revisó:</b> ${esc(p.aprobacion.reviso)}</div>
          <div><b>Aprobó:</b> ${esc(p.aprobacion.aprobo)}</div>
        </div>
        <div class="home-card-label">Historial de versiones</div>
        <div style="display:flex;flex-direction:column;gap:8px">
          ${p.controlCambios
            .map((c) => `<div style="padding:10px 12px;border-radius:9px;background:var(--bg);border:1px solid var(--border);font-size:.82rem">
              <b>Versión ${esc(c.version)}</b> · <span style="color:var(--text-muted)">${esc(c.fecha)}</span>
              <div style="margin-top:3px">${esc(c.descripcion)}</div>
            </div>`)
            .join('')}
        </div>
      `;
      document.getElementById('modalControlCambios').classList.add('open');
    });
  }

  function renderMapaProcesos() {
    const mapa = state.mapaProcesos;
    if (!mapa) return;

    const sub = document.getElementById('mapaMetaSub');
    if (sub) sub.textContent = `${mapa.codigo} · ${mapa.version} (${mapa.actualizacion}) — Haz clic en cada proceso para ver su alcance y módulos.`;

    const todos = [];
    mapa.niveles.forEach((n) => n.procesos.forEach((pr) => todos.push({ ...pr, nivelTitulo: n.titulo })));

    document.getElementById('processDiagram').innerHTML = `
      <div class="home-proc-side entrada">
        <span>${esc(mapa.entrada.titulo)}</span>
        <small>${esc(mapa.entrada.descripcion)}</small>
      </div>
      <div class="home-proc-lanes">
        ${mapa.niveles
          .map((nivel) => `
            <div class="home-proc-lane ${esc(nivel.id)}">
              <div class="home-lane-head">
                <span class="home-lane-title">${esc(nivel.titulo)}</span>
                <span class="home-lane-sub">${esc(nivel.subtitulo)}</span>
              </div>
              <div class="home-proc-nodes">
                ${nivel.procesos
                  .map((pr) => `
                    <button type="button" class="home-proc-node ${pr.id === state.procesoActivo ? 'selected' : ''}" data-proc-id="${esc(pr.id)}">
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
      <div class="home-proc-side salida">
        <span>${esc(mapa.salida.titulo)}</span>
        <small>${esc(mapa.salida.descripcion)}</small>
      </div>
    `;

    document.querySelectorAll('#processDiagram .home-proc-node').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.procesoActivo = btn.dataset.procId;
        renderMapaProcesos();
      });
    });

    const activo = todos.find((x) => x.id === state.procesoActivo) || todos[0];
    document.getElementById('processInspector').innerHTML = `
      <div class="home-proc-inspector">
        <div>
          <div class="home-card-label">${esc(activo.nivelTitulo)}</div>
          <h3 style="font-family: var(--font-base, 'Inter', sans-serif);font-size:1.2rem;margin-bottom:8px">${esc(activo.nombre)}</h3>
          <p style="font-size:.88rem;color:var(--text-muted);line-height:1.56">${esc(activo.descripcion)}</p>
        </div>
        <div>
          <div class="home-card-label">Entregables clave</div>
          <div class="home-pills" style="margin-bottom:14px">
            ${activo.entregables.map((e) => `<span class="home-pill">${esc(e)}</span>`).join('')}
          </div>
          <div class="home-card-label">Módulos en LogyApp</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${activo.modulos.map((m) => {
              if (m.ruta === '/home?vista=tickets' || m.ruta === '/home?tab=tickets') {
                return `<button type="button" class="home-btn home-btn-outline home-btn-sm" data-ir-tab="tickets">${esc(m.nombre)} →</button>`;
              }
              return `<a class="home-btn home-btn-outline home-btn-sm" href="${esc(urlModulo(m.ruta))}">${esc(m.nombre)} →</a>`;
            }).join('')}
          </div>
        </div>
      </div>
    `;
  }

  async function cargarResumenTicketsInicio() {
    if (!state.usuario) return;
    try {
      const resp = await fetch(`/tickets/api/mis-tickets?usuario=${encodeURIComponent(state.usuario.id)}`);
      if (!resp.ok) throw new Error('No disponible');
      const data = await resp.json();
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
          <div class="home-tk-mini" data-ir-tab="tickets">
            <div style="min-width:0">
              <div class="home-tk-mini-title">${esc(t.modulo || 'Ticket')} · ${esc(t.motivo || 'Novedad')}</div>
              <div class="home-tk-mini-sub">${esc(fechaCorta(t.fechaRegistro))} · ${esc(t.operacion || '')}</div>
            </div>
            <span class="home-badge ${t.porCalificar ? 'home-badge-importante' : 'home-badge-neutral'}">${esc(t.porCalificar ? 'Por calificar' : (t.estado || 'Registrado'))}</span>
          </div>
        `).join('');
      }
    } catch {
      const mini = document.getElementById('ticketsMiniList');
      if (mini) mini.innerHTML = '<div style="font-size:.82rem;color:var(--text-muted)">Resumen de tickets no disponible.</div>';
    }
  }

  function enlazarEventosGlobales() {
    ['btnPublicarNovedadHero', 'btnPublicarNovedadCard'].forEach((id) => {
      document.getElementById(id)?.addEventListener('click', () => abrirFormNovedad(null));
    });

    document.getElementById('novRolesTodos')?.addEventListener('change', (e) => {
      document.getElementById('novRolesWrap').style.display = e.target.checked ? 'none' : 'block';
    });

    document.getElementById('btnQuitarAdjunto')?.addEventListener('click', () => {
      quitarAdjuntoActual = true;
      document.getElementById('novAdjuntoActual').style.display = 'none';
      document.getElementById('novAdjuntoPreview').style.display = 'none';
    });

    document.getElementById('novAdjunto')?.addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      const preview = document.getElementById('novAdjuntoPreview');
      if (!f) { preview.style.display = 'none'; return; }
      if (f.type && f.type.startsWith('image/')) {
        const reader = new FileReader();
        reader.onload = (ev) => { preview.src = ev.target.result; preview.style.display = 'block'; };
        reader.readAsDataURL(f);
      } else {
        preview.style.display = 'none';
      }
    });

    document.addEventListener('click', (e) => {
      const ir = e.target.closest('[data-ir-tab]');
      if (ir) irAVista(ir.dataset.irTab);
      const closeBtn = e.target.closest('[data-close-home-modal]');
      if (closeBtn) document.getElementById(closeBtn.dataset.closeHomeModal)?.classList.remove('open');
    });

    document.querySelectorAll('.home-modal-overlay').forEach((ov) => {
      ov.addEventListener('click', (e) => { if (e.target === ov) ov.classList.remove('open'); });
    });

    document.getElementById('formNovedad')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('novFormError');
      const btn = document.getElementById('btnGuardarNovedad');
      errEl.style.display = 'none';
      btn.disabled = true;

      const id = document.getElementById('novId').value.trim();
      const chkTodos = document.getElementById('novRolesTodos');
      let rolesVisibles = 'Todos';
      if (chkTodos && !chkTodos.checked) {
        const marcados = [...document.querySelectorAll('#novRolesLista input[name="novRolItem"]:checked')].map((i) => i.value);
        rolesVisibles = marcados.length ? marcados.join(', ') : 'Todos';
      }

      const fd = new FormData();
      fd.set('titulo', document.getElementById('novTitulo').value.trim());
      fd.set('categoria', document.getElementById('novCategoria').value);
      fd.set('fijada', document.getElementById('novFijada').checked ? '1' : '0');
      fd.set('resumen', document.getElementById('novResumen').value.trim());
      fd.set('contenido', document.getElementById('novContenido').value.trim());
      fd.set('enlaceUrl', document.getElementById('novEnlaceUrl').value.trim());
      fd.set('enlaceTexto', document.getElementById('novEnlaceTexto').value.trim());
      fd.set('rolesVisibles', rolesVisibles);
      if (quitarAdjuntoActual) fd.set('quitarAdjunto', '1');

      const fileInput = document.getElementById('novAdjunto');
      if (fileInput && fileInput.files && fileInput.files[0]) {
        fd.set('adjunto', fileInput.files[0]);
      }

      try {
        const resp = await fetch(id ? `/home/api/novedades/${encodeURIComponent(id)}` : '/home/api/novedades', {
          method: id ? 'PUT' : 'POST',
          headers: { Accept: 'application/json' },
          body: fd,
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
  }

  let inicializado = false;
  window.initHomePortal = function (bootstrapData, opciones = {}) {
    state = { ...state, ...bootstrapData };
    if (typeof opciones.cambiarVista === 'function') irAVista = opciones.cambiarVista;
    if (!inicializado) {
      enlazarEventosGlobales();
      inicializado = true;
    }
    renderHeroYModulos();
    renderNovedades();
    renderIdentidad();
    renderPoliticas();
    renderMapaProcesos();
    cargarResumenTicketsInicio();
  };
})();
