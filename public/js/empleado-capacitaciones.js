/* ═══════════════════════════════════════════════════════════════════════════
 * Mi Portal (/empleado) › Capacitaciones (Experiencia interactiva estilo Udemy)
 * - Catálogo de cursos, inducciones y capacitaciones asignadas al colaborador.
 * - Reproductor interactivo de videos (propios MP4 y YouTube/Vimeo/Drive),
 *   presentaciones (Google Slides/Canva/PDF), PDFs y lecturas.
 * - Cada lección completada pasa automáticamente a VERDE en el temario lateral.
 * - Evaluación final interactiva y emisión instantánea del Certificado PDF.
 * ═══════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  const API = '/empleado/api/capacitaciones';

  const TIPOS_ICO = {
    VIDEO_URL: '🎬',
    VIDEO_ARCHIVO: '📹',
    PRESENTACION: '📊',
    PDF: '📄',
    LECTURA: '📝',
    ENLACE: '🔗',
  };

  const st = {
    iniciado: false,
    vista: 'catalogo', // 'catalogo' | 'player'
    filtro: 'todos',   // 'todos' | 'pendientes' | 'progreso' | 'completados' | 'certificados'
    busqueda: '',
    resumen: null,
    cursos: [],
    actual: null,       // detalle del curso activo en el reproductor
    modoStage: 'leccion', // 'leccion' | 'evaluacion' | 'firma' | 'certificado'
    mobileVista: 'contenido', // 'contenido' | 'temario' (solo afecta <= 980px)
    leccionActivaId: null,
    respuestasQuiz: {},
    resultadoQuiz: null,
    guardando: false,
    firma: {
      cargando: false,
      enviando: false,
      tieneRegistrada: false,
      base64Registrada: null,
      modoDibujar: false,
      hayTrazo: false,
    },
  };

  const esDocEval = (curso) => String(curso?.formato_documento || 'CERTIFICADO').toUpperCase() === 'EVALUACION';

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const norm = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

  function getIdVinculacion() {
    if (window.CONFIG && window.CONFIG.idVinculacion) return window.CONFIG.idVinculacion;
    if (window.CONFIG && window.CONFIG.colaborador && window.CONFIG.colaborador.idVinculacion) {
      return window.CONFIG.colaborador.idVinculacion;
    }
    return new URLSearchParams(window.location.search).get('idvinculacion') || '';
  }

  function toast(msg, tipo = 'info') {
    if (typeof showToast === 'function') showToast(msg, tipo);
    else alert(msg);
  }

  async function apiFetch(ruta, opts = {}) {
    const idv = getIdVinculacion();
    const sep = ruta.includes('?') ? '&' : '?';
    const res = await fetch(`${API}${ruta}${sep}idvinculacion=${encodeURIComponent(idv)}`, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
    return data;
  }

  // ── Conversor inteligente de URLs (YouTube, Vimeo, Drive, Slides, Canva) ──
  function resolverUrlEmbebida(tipo, rawUrl) {
    const url = String(rawUrl || '').trim();
    if (!url) return { modo: 'vacio', url: '' };

    // Video nativo MP4 / WebM / OGG
    if (tipo === 'VIDEO_ARCHIVO' || /\.(mp4|webm|ogg)(\?|$)/i.test(url)) {
      return { modo: 'video_html5', url };
    }

    // YouTube (watch, youtu.be, shorts, embed)
    const ytMatch = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
    if (ytMatch) {
      return { modo: 'iframe_16x9', url: `https://www.youtube.com/embed/${ytMatch[1]}?rel=0&modestbranding=1` };
    }

    // Vimeo
    const vmMatch = url.match(/vimeo\.com\/(?:video\/)?(\d+)/);
    if (vmMatch) {
      return { modo: 'iframe_16x9', url: `https://player.vimeo.com/video/${vmMatch[1]}` };
    }

    // Google Slides
    const gsMatch = url.match(/docs\.google\.com\/presentation\/d\/([A-Za-z0-9_-]+)/);
    if (gsMatch) {
      return { modo: 'iframe_16x9', url: `https://docs.google.com/presentation/d/${gsMatch[1]}/embed?start=false&loop=false&delayms=5000` };
    }

    // Google Drive file
    const gdMatch = url.match(/drive\.google\.com\/(?:file\/d\/|open\?id=)([A-Za-z0-9_-]+)/);
    if (gdMatch) {
      return {
        modo: tipo === 'PDF' ? 'pdf' : 'iframe_16x9',
        url: `https://drive.google.com/file/d/${gdMatch[1]}/preview`,
      };
    }

    // Canva
    if (url.includes('canva.com/design/')) {
      const embedUrl = url.includes('?embed') ? url : (url.includes('?') ? `${url}&embed` : `${url}?embed`);
      return { modo: 'iframe_16x9', url: embedUrl };
    }

    // PowerPoint (.ppt / .pptx / .ppsx) mediante visor embebido de Office Online
    if (/\.(pptx?|ppsx?)(\?|$)/i.test(url)) {
      return {
        modo: 'ppt_embed',
        url: `https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(url)}`,
        rawUrl: url,
      };
    }

    // PDF directo
    if (tipo === 'PDF' || /\.pdf(\?|$)/i.test(url)) {
      return { modo: 'pdf', url };
    }

    if (tipo === 'PRESENTACION' || tipo === 'VIDEO_URL') {
      return { modo: 'iframe_16x9', url };
    }

    return { modo: 'enlace', url };
  }

  function listaPlanaLecciones(detalle) {
    const arr = [];
    (detalle?.modulos || []).forEach((m, mi) => {
      (m.lecciones || []).forEach((l) => arr.push({ ...l, moduloTitulo: m.titulo, moduloNumero: mi + 1 }));
    });
    return arr;
  }

  function scrollPlayerTop() {
    requestAnimationFrame(() => {
      const el = $('emp-edu-player-top') || $('emp-capacitaciones-root');
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  }

  // ── Carga inicial ─────────────────────────────────────────────────────────
  async function inicializar() {
    const root = $('emp-capacitaciones-root');
    if (!root) return;
    root.innerHTML = `<div class="edu-empty">⏳ Cargando tus capacitaciones y cursos...</div>`;
    try {
      await cargarCatalogo();
      st.iniciado = true;
      render();
    } catch (err) {
      root.innerHTML = `<div class="edu-empty" style="color:var(--danger);">⚠️ ${esc(err.message)}</div>`;
    }
  }

  async function cargarCatalogo() {
    const data = await apiFetch('/cursos');
    st.resumen = data.resumen || { total: 0, pendientes: 0, enProgreso: 0, completados: 0, certificados: 0 };
    st.cursos = data.cursos || [];
    actualizarBadgeHome();
  }

  function actualizarBadgeHome() {
    const r = st.resumen;
    if (!r) return;
    const pendientesTotal = (r.pendientes || 0) + (r.enProgreso || 0);
    const navBadge = $('nav-cap-badge');
    if (navBadge) {
      navBadge.textContent = pendientesTotal;
      navBadge.style.display = pendientesTotal > 0 ? 'inline-flex' : 'none';
    }
    const homeCardBadge = $('home-cap-count');
    if (homeCardBadge) {
      homeCardBadge.textContent = pendientesTotal > 0
        ? `${pendientesTotal} pendiente${pendientesTotal === 1 ? '' : 's'} · ${r.certificados || 0} cert.`
        : `${r.completados || 0} completado${r.completados === 1 ? '' : 's'}`;
    }
  }

  // ── Render Principal ──────────────────────────────────────────────────────
  function render() {
    const root = $('emp-capacitaciones-root');
    if (!root) return;
    if (st.vista === 'player' && st.actual) {
      root.innerHTML = renderPlayer();
      if (st.modoStage === 'firma' && !st.firma.cargando && (st.firma.modoDibujar || !st.firma.tieneRegistrada)) {
        requestAnimationFrame(initCanvasFirma);
      }
    } else {
      root.innerHTML = renderCatalogo();
    }
  }

  // ── Vista 1: Catálogo del Colaborador ─────────────────────────────────────
  function renderCatalogo() {
    const r = st.resumen || { total: 0, pendientes: 0, enProgreso: 0, completados: 0, certificados: 0 };

    const kpis = `
      <div class="edu-kpi-grid">
        <div class="edu-kpi-card">
          <div><div class="edu-kpi-label">Pendientes</div><div class="edu-kpi-val">${r.pendientes}</div></div>
          <div class="edu-kpi-ico warn">📌</div>
        </div>
        <div class="edu-kpi-card">
          <div><div class="edu-kpi-label">En Progreso</div><div class="edu-kpi-val">${r.enProgreso}</div></div>
          <div class="edu-kpi-ico info">▶️</div>
        </div>
        <div class="edu-kpi-card">
          <div><div class="edu-kpi-label">Completados</div><div class="edu-kpi-val">${r.completados}</div></div>
          <div class="edu-kpi-ico ok">✅</div>
        </div>
        <div class="edu-kpi-card">
          <div><div class="edu-kpi-label">Mis Certificados</div><div class="edu-kpi-val">${r.certificados}</div></div>
          <div class="edu-kpi-ico">🏅</div>
        </div>
      </div>`;

    const chips = `
      <div class="edu-chips">
        <button type="button" class="edu-chip ${st.filtro === 'todos' ? 'active' : ''}" onclick="empCapFiltro('todos')">Todos <span class="cnt">${r.total}</span></button>
        <button type="button" class="edu-chip ${st.filtro === 'pendientes' ? 'active' : ''}" onclick="empCapFiltro('pendientes')">Pendientes <span class="cnt">${r.pendientes}</span></button>
        <button type="button" class="edu-chip ${st.filtro === 'progreso' ? 'active' : ''}" onclick="empCapFiltro('progreso')">En Progreso <span class="cnt">${r.enProgreso}</span></button>
        <button type="button" class="edu-chip ${st.filtro === 'completados' ? 'active' : ''}" onclick="empCapFiltro('completados')">Completados <span class="cnt">${r.completados}</span></button>
        <button type="button" class="edu-chip ${st.filtro === 'certificados' ? 'active' : ''}" onclick="empCapFiltro('certificados')">🏅 Mis Certificados <span class="cnt">${r.certificados}</span></button>
      </div>`;

    const toolbar = `
      <div class="edu-toolbar">
        <input type="search" placeholder="🔍 Buscar capacitación, inducción o área..." value="${esc(st.busqueda)}" oninput="empCapBuscar(this.value)">
        <button type="button" class="edu-btn edu-btn-ghost edu-btn-sm" onclick="empCapRecargar()">🔄 Actualizar</button>
      </div>`;

    let lista = st.cursos.slice();
    if (st.filtro === 'pendientes') lista = lista.filter((c) => c.inscripcion.estado === 'PENDIENTE' || c.inscripcion.estado === 'REPROBADO');
    else if (st.filtro === 'progreso') lista = lista.filter((c) => c.inscripcion.estado === 'EN_PROGRESO');
    else if (st.filtro === 'completados') lista = lista.filter((c) => c.inscripcion.estado === 'COMPLETADO');
    else if (st.filtro === 'certificados') lista = lista.filter((c) => !!c.inscripcion.certificado_url);

    if (st.busqueda) {
      const q = norm(st.busqueda);
      lista = lista.filter((c) => norm(`${c.titulo} ${c.categoria} ${c.area_propietaria} ${c.descripcion}`).includes(q));
    }

    if (!lista.length) {
      return kpis + chips + toolbar + `
        <div class="edu-empty">
          <div style="font-size:2.4rem; margin-bottom:10px;">🎓</div>
          <h3 style="color:var(--text); margin-bottom:6px;">No hay cursos en esta vista</h3>
          <p style="font-size:0.86rem;">Cuando las áreas publiquen inducciones o capacitaciones para tu cargo u operación aparecerán aquí.</p>
        </div>`;
    }

    const cards = lista.map((c) => {
      const insc = c.inscripcion;
      const done = insc.estado === 'COMPLETADO';
      const faltaFirma = !!insc.pendiente_firma_documento;
      const docEval = esDocEval(c);
      const coverStyle = c.portada_url ? `background-image:url('${esc(c.portada_url)}')` : '';
      const estPill = done
        ? '<span class="edu-badge edu-badge-pub">✓ Completado</span>'
        : faltaFirma
          ? '<span class="edu-badge" style="background:#d97706; color:#fff;">✍️ Falta firmar</span>'
          : insc.estado === 'EN_PROGRESO'
            ? '<span class="edu-badge" style="background:#2563eb; color:#fff;">▶ En progreso</span>'
            : '<span class="edu-badge edu-badge-borr">Pendiente</span>';

      const ctaLabel = done
        ? 'Repasar curso'
        : faltaFirma
          ? '✍️ Firmar y generar PDF'
          : insc.estado === 'EN_PROGRESO'
            ? 'Continuar curso →'
            : '▶ Comenzar curso';

      return `
        <div class="edu-course-card">
          <div class="edu-course-cover" style="${coverStyle}">
            <div class="edu-cover-top">
              <span class="edu-badge edu-badge-cat">${esc(c.categoria)}</span>
              ${estPill}
            </div>
            <div class="edu-cover-bottom">
              <span class="edu-badge edu-badge-area">🏷️ ${esc(c.area_propietaria)}</span>
              ${c.obligatorio ? '<span class="edu-badge edu-badge-oblig">Obligatorio</span>' : ''}
            </div>
          </div>
          <div class="edu-course-body">
            <div class="edu-course-title">${esc(c.titulo)}</div>
            <div class="edu-course-desc">${esc(c.descripcion || 'Formación corporativa Logyser Educativo.')}</div>
            <div class="edu-course-meta">
              <span>📖 ${c.total_lecciones} lecciones</span>
              <span>⏱️ ${c.duracion_minutos || Math.max(1, Math.round((Number(c.duracion_horas) || 1) * 60))} min</span>
              ${c.requiere_evaluacion ? '<span>📝 Evaluación</span>' : ''}
              ${c.emite_certificado ? (docEval ? '<span>📋 Evaluación PDF</span>' : '<span>🏅 Certificado</span>') : ''}
            </div>
            <div class="edu-progress-wrap">
              <div class="edu-progress-head">
                <span>${insc.lecciones_completadas} / ${c.total_lecciones} completadas</span>
                <span style="${done ? 'color:#16a34a;' : ''}">${insc.progreso_pct}%</span>
              </div>
              <div class="edu-progress-track">
                <div class="edu-progress-fill ${done ? 'done' : ''}" style="width:${insc.progreso_pct}%"></div>
              </div>
            </div>
            <div class="edu-course-actions">
              <button type="button" class="edu-btn ${done ? 'edu-btn-ghost' : 'edu-btn-primary'} edu-btn-sm" style="flex:1;" onclick="empCapAbrirCurso(${c.id})">${ctaLabel}</button>
              ${insc.certificado_url ? `<a href="${esc(insc.certificado_url)}" target="_blank" rel="noopener" class="edu-btn edu-btn-success edu-btn-sm">${docEval ? '📋 Evaluación PDF' : '🏅 Certificado'}</a>` : ''}
            </div>
          </div>
        </div>`;
    }).join('');

    return kpis + chips + toolbar + `<div class="edu-courses-grid">${cards}</div>`;
  }

  // ── Vista 2: Reproductor Estilo Udemy ─────────────────────────────────────
  function renderPlayer() {
    const d = st.actual;
    const curso = d.curso;
    const insc = d.inscripcion;
    const planas = listaPlanaLecciones(d);
    const doneAll = insc.estado === 'COMPLETADO';
    const docEval = esDocEval(curso);

    let stageHtml = '';
    if (st.modoStage === 'evaluacion') {
      stageHtml = renderStageEvaluacion(d);
    } else if (st.modoStage === 'firma') {
      stageHtml = renderStageFirma(d);
    } else if (st.modoStage === 'certificado') {
      stageHtml = renderStageCertificado(d);
    } else {
      const idx = Math.max(0, planas.findIndex((l) => l.id === st.leccionActivaId));
      const lec = planas[idx] || null;
      stageHtml = renderStageLeccion(d, lec, idx, planas);
    }

    // Sidebar Temario (Udemy) con checks VERDES
    const curriculumHtml = `
      <aside class="edu-curriculum">
        <div class="edu-curriculum-hd">
          <div style="font-size:0.86rem; font-weight:800; color:var(--text); margin-bottom:6px;">📚 Contenido del Curso</div>
          <div class="edu-progress-head">
            <span>${insc.lecciones_completadas} de ${insc.total_lecciones} lecciones</span>
            <span style="color:${doneAll ? '#16a34a' : 'var(--accent)'};">${insc.progreso_pct}%</span>
          </div>
          <div class="edu-progress-track">
            <div class="edu-progress-fill ${doneAll || insc.progreso_pct === 100 ? 'done' : ''}" style="width:${insc.progreso_pct}%"></div>
          </div>
        </div>
        <div class="edu-curriculum-list">
          ${d.modulos.map((m, mi) => {
            const compMod = m.lecciones.filter((l) => l.completada).length;
            return `
              <div class="edu-cur-mod-hd">
                <span>${mi + 1}. ${esc(m.titulo)}</span>
                <span style="font-size:0.74rem; color:${compMod === m.lecciones.length && m.lecciones.length ? '#16a34a' : 'var(--text-muted)'};">${compMod}/${m.lecciones.length}</span>
              </div>
              ${m.lecciones.map((l) => {
                const isAct = st.modoStage === 'leccion' && st.leccionActivaId === l.id;
                const cls = `edu-lesson-row ${l.completada ? 'is-done' : ''} ${isAct ? 'is-active' : ''}`;
                return `
                  <div class="${cls}" onclick="empCapIrLeccion(${l.id})">
                    <span class="edu-lesson-check">✓</span>
                    <div style="flex:1; min-width:0;">
                      <div style="font-size:0.84rem; font-weight:${isAct ? '700' : '600'}; color:var(--text); line-height:1.3;">${esc(l.titulo)}</div>
                      <div class="edu-lesson-meta">${TIPOS_ICO[l.tipo] || '📖'} ${l.duracion_minutos} min ${l.completada ? '· <strong style="color:#16a34a;">Completada</strong>' : ''}</div>
                    </div>
                  </div>`;
              }).join('')}
            `;
          }).join('')}

          ${curso.requiere_evaluacion ? `
            <div class="edu-cur-mod-hd"><span>📝 Evaluación Final</span></div>
            <div class="edu-lesson-row ${insc.aprobado ? 'is-done' : ''} ${st.modoStage === 'evaluacion' ? 'is-active' : ''} ${!insc.puede_evaluar ? 'is-locked' : ''}" onclick="empCapIrEvaluacion()">
              <span class="edu-lesson-check">${insc.aprobado ? '✓' : ''}</span>
              <div style="flex:1;">
                <div style="font-size:0.84rem; font-weight:700; color:var(--text);">${insc.puede_evaluar ? 'Presentar Evaluación' : '🔒 Evaluación (completa las lecciones)'}</div>
                <div class="edu-lesson-meta">Mínimo ${curso.nota_minima}% · ${insc.mejor_puntaje !== null ? `Mejor nota: ${Math.round(insc.mejor_puntaje)}%` : `${d.evaluacion.length} preguntas`}</div>
              </div>
            </div>` : ''}

          ${curso.emite_certificado ? `
            <div class="edu-cur-mod-hd"><span>${docEval ? '📋 Documento de Evaluación' : '🏅 Certificado'}</span></div>
            ${insc.pendiente_firma_documento ? `
              <div class="edu-lesson-row ${st.modoStage === 'firma' ? 'is-active' : ''}" onclick="empCapIrFirma()">
                <span class="edu-lesson-check">✍</span>
                <div style="flex:1;">
                  <div style="font-size:0.84rem; font-weight:700; color:#b45309;">✍️ Confirmar firma y generar PDF</div>
                  <div class="edu-lesson-meta">Último paso para emitir tu documento</div>
                </div>
              </div>` : `
              <div class="edu-lesson-row ${insc.certificado_url ? 'is-done' : 'is-locked'} ${st.modoStage === 'certificado' ? 'is-active' : ''}" onclick="empCapIrCertificado()">
                <span class="edu-lesson-check">${insc.certificado_url ? '✓' : ''}</span>
                <div style="flex:1;">
                  <div style="font-size:0.84rem; font-weight:700; color:var(--text);">${insc.certificado_url ? (docEval ? 'Descargar Documento PDF' : 'Descargar Certificado PDF') : (docEval ? '🔒 Documento al aprobar y firmar' : '🔒 Certificado al finalizar')}</div>
                  <div class="edu-lesson-meta">${insc.certificado_url ? `Código: ${esc(insc.codigo_certificado)}` : (docEval ? 'Se genera al aprobar y firmar' : 'Se genera automáticamente')}</div>
                </div>
              </div>`}
          ` : ''}
        </div>
      </aside>`;

    const idxActivo = Math.max(0, planas.findIndex((l) => l.id === st.leccionActivaId));
    const mobContenidoLbl = st.modoStage === 'evaluacion'
      ? '📝 Evaluación'
      : st.modoStage === 'firma'
        ? '✍️ Firmar PDF'
        : st.modoStage === 'certificado'
          ? (docEval ? '📋 Documento' : '🏅 Certificado')
          : `📖 Lección ${planas.length ? `${idxActivo + 1}/${planas.length}` : ''}`;

    return `
      <div id="emp-edu-player-top"></div>
      <div class="edu-mobile-switcher">
        <button type="button" class="edu-mob-tab ${st.mobileVista === 'contenido' ? 'active' : ''}" onclick="empCapMobileVista('contenido')">
          ${mobContenidoLbl}
        </button>
        <button type="button" class="edu-mob-tab ${st.mobileVista === 'temario' ? 'active' : ''}" onclick="empCapMobileVista('temario')">
          📚 Temario (${insc.progreso_pct}%)
        </button>
      </div>
      <div class="edu-player-shell ${st.mobileVista === 'temario' ? 'mob-temario' : 'mob-contenido'}">
        <div class="edu-player-main">
          <div class="edu-player-topbar">
            <div style="display:flex; align-items:center; gap:10px; min-width:0;">
              <button type="button" class="edu-btn edu-btn-ghost edu-btn-sm" onclick="empCapVolverCatalogo()">← Mis cursos</button>
              <div style="min-width:0;">
                <div style="font-size:0.74rem; opacity:0.82;">${esc(curso.categoria)} · ${esc(curso.area_propietaria)}</div>
                <div style="font-size:1rem; font-weight:800; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${esc(curso.titulo)}</div>
              </div>
            </div>
            ${insc.certificado_url ? `<a href="${esc(insc.certificado_url)}" target="_blank" rel="noopener" class="edu-btn edu-btn-success edu-btn-sm">${docEval ? '📋 Evaluación PDF' : '🏅 Certificado PDF'}</a>` : ''}
          </div>
          ${stageHtml}
        </div>
        ${curriculumHtml}
      </div>`;
  }

  function renderStageLeccion(d, lec, idx, planas) {
    if (!lec) {
      return `<div class="edu-player-stage"><div class="edu-empty">Este curso aún no tiene materiales publicados.</div></div>`;
    }
    const prevLec = idx > 0 ? planas[idx - 1] : null;
    const nextLec = idx < planas.length - 1 ? planas[idx + 1] : null;
    const media = resolverUrlEmbebida(lec.tipo, lec.contenido_url);

    let contenidoHtml = '';
    if (lec.tipo === 'LECTURA') {
      const texto = esc(lec.contenido_html || 'Sin contenido de lectura.').replace(/\n/g, '<br>');
      contenidoHtml = `<div class="edu-reading-box">${texto}</div>`;
    } else if (media.modo === 'video_html5') {
      contenidoHtml = `
        <div class="edu-media-16x9">
          <video id="emp-edu-video" controls playsinline controlsList="nodownload" src="${esc(media.url)}" onended="empCapVideoTermino(${lec.id})">
            Tu navegador no soporta reproducción de video HTML5.
          </video>
        </div>`;
    } else if (media.modo === 'iframe_16x9') {
      contenidoHtml = `
        <div class="edu-media-16x9">
          <iframe src="${esc(media.url)}" allowfullscreen allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"></iframe>
        </div>
        <div style="margin-top:8px; text-align:right;">
          <a href="${esc(lec.contenido_url)}" target="_blank" rel="noopener" class="edu-btn edu-btn-ghost edu-btn-sm">Abrir en pantalla completa ↗</a>
        </div>`;
    } else if (media.modo === 'ppt_embed') {
      contenidoHtml = `
        <div class="edu-media-16x9">
          <iframe src="${esc(media.url)}" allowfullscreen></iframe>
        </div>
        <div style="margin-top:10px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
          <span class="edu-help">Usa las flechas del visor para avanzar por las diapositivas o ábrelo directamente:</span>
          <a href="${esc(media.rawUrl)}" target="_blank" rel="noopener" class="edu-btn edu-btn-navy edu-btn-sm">📊 Abrir / Descargar PowerPoint ↗</a>
        </div>`;
    } else if (media.modo === 'pdf') {
      contenidoHtml = `
        <iframe class="edu-pdf-frame" src="${esc(media.url)}"></iframe>
        <div style="margin-top:10px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
          <span class="edu-help">¿En celular no ves el documento embebido? Ábrelo directamente:</span>
          <a href="${esc(lec.contenido_url)}" target="_blank" rel="noopener" class="edu-btn edu-btn-navy edu-btn-sm">📄 Abrir PDF completo ↗</a>
        </div>`;
    } else if (media.modo === 'enlace') {
      contenidoHtml = `
        <div class="edu-empty" style="padding:36px;">
          <div style="font-size:2.2rem; margin-bottom:10px;">🔗</div>
          <h3 style="color:var(--text); margin-bottom:8px;">Material complementario externo</h3>
          <p style="font-size:0.86rem; margin-bottom:16px;">Abre el recurso en una pestaña nueva para revisarlo y luego marca la lección como completada.</p>
          <a href="${esc(media.url)}" target="_blank" rel="noopener" class="edu-btn edu-btn-navy">Abrir recurso ↗</a>
        </div>`;
    } else {
      contenidoHtml = `<div class="edu-empty">Esta lección no tiene archivo o enlace configurado todavía.</div>`;
    }

    const textoAvance = lec.completada
      ? (nextLec ? 'Siguiente lección →' : (d.curso.requiere_evaluacion ? 'Ir a la Evaluación →' : '✓ Lección completada'))
      : (nextLec ? '✓ Marcar completada y continuar →' : (d.curso.requiere_evaluacion ? '✓ Completar e ir a Evaluación →' : '✓ Completar curso y generar certificado'));

    return `
      <div class="edu-player-stage edu-stage-enter">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:14px;">
          <div>
            <div style="font-size:0.76rem; font-weight:700; color:var(--accent); text-transform:uppercase;">Módulo ${lec.moduloNumero || 1}: ${esc(lec.moduloTitulo)} · Lección ${idx + 1} de ${planas.length}</div>
            <h2 style="font-size:1.22rem; font-weight:800; color:var(--text); margin:2px 0 0;">${TIPOS_ICO[lec.tipo] || '📖'} ${esc(lec.titulo)}</h2>
          </div>
          ${lec.completada ? '<span class="edu-badge edu-badge-pub" style="padding:5px 12px; font-size:0.76rem;">✓ Completada</span>' : ''}
        </div>
        ${contenidoHtml}
      </div>
      <div class="edu-player-footer">
        <button type="button" class="edu-btn edu-btn-ghost" ${prevLec ? `onclick="empCapIrLeccion(${prevLec.id})"` : 'disabled'}>← Anterior</button>
        <button type="button" class="edu-btn ${lec.completada ? 'edu-btn-navy' : 'edu-btn-success'}" onclick="empCapCompletarYAvanzar(${lec.id}, ${nextLec ? nextLec.id : 'null'})" ${st.guardando ? 'disabled' : ''}>
          ${st.guardando ? '⏳ Guardando...' : textoAvance}
        </button>
      </div>`;
  }

  function renderStageEvaluacion(d) {
    const curso = d.curso;
    const insc = d.inscripcion;
    const res = st.resultadoQuiz;

    let bannerRes = '';
    if (res) {
      if (res.aprobado) {
        const ctaAprobado = (res.requiereFirmaDocumento || insc.pendiente_firma_documento) && !insc.certificado_url
          ? `<button type="button" class="edu-btn edu-btn-primary" onclick="empCapIrFirma()">✍️ Confirmar mi firma y generar Documento PDF →</button>`
          : (res.certificado && res.certificado.certificadoUrl
            ? `<a href="${esc(res.certificado.certificadoUrl)}" target="_blank" rel="noopener" class="edu-btn edu-btn-success">${esDocEval(curso) ? '📋 Descargar Documento de Evaluación PDF' : '🏅 Descargar Certificado Oficial PDF'}</a>`
            : '');
        bannerRes = `
          <div class="edu-cert-banner" style="margin-bottom:18px;">
            <div style="font-size:2.2rem;">🎉</div>
            <h3 style="color:#15803d; margin:4px 0;">¡Felicitaciones! Aprobaste con ${res.puntaje}%</h3>
            <p style="font-size:0.88rem; margin-bottom:14px;">Acertaste ${res.aciertos} de ${res.totalPreguntas} preguntas (mínimo ${res.notaMinima}%).</p>
            ${ctaAprobado}
          </div>`;
      } else {
        const rest = res.intentosRestantes === null ? 'Tienes intentos ilimitados.' : `Te quedan ${res.intentosRestantes} intento(s).`;
        bannerRes = `
          <div style="background:rgba(220,38,38,0.08); border:1.5px solid #dc2626; border-radius:12px; padding:16px; margin-bottom:18px;">
            <strong style="color:#dc2626;">Obtuviste ${res.puntaje}% (${res.aciertos}/${res.totalPreguntas}).</strong>
            <div style="font-size:0.86rem; margin-top:4px;">La nota mínima para aprobar es <strong>${res.notaMinima}%</strong>. ${rest}</div>
            ${(res.intentosRestantes === null || res.intentosRestantes > 0)
              ? `<button type="button" class="edu-btn edu-btn-primary edu-btn-sm" style="margin-top:10px;" onclick="empCapReintentarQuiz()">🔄 Intentar nuevamente</button>`
              : ''}
          </div>`;
      }
    }

    const preguntasHtml = d.evaluacion.map((p, idx) => {
      const det = res ? res.detalle.find((x) => x.preguntaId === p.id) : null;
      return `
        <div class="edu-quiz-q">
          <div style="font-weight:700; color:var(--text); margin-bottom:6px;">${idx + 1}. ${esc(p.enunciado)}</div>
          ${p.opciones.map((opt, oi) => {
            const sel = String(st.respuestasQuiz[p.id]) === String(oi);
            let extra = sel ? 'selected' : '';
            if (det && sel) extra = det.correcta ? 'res-ok' : 'res-bad';
            return `
              <label class="edu-quiz-opt ${extra}">
                <input type="radio" name="emp_q_${p.id}" value="${oi}" ${sel ? 'checked' : ''} ${res ? 'disabled' : ''} onchange="empCapElegirResp(${p.id}, ${oi})" style="width:auto;">
                <span>${esc(opt)}</span>
              </label>`;
          }).join('')}
          ${det ? `<div style="margin-top:8px; font-size:0.82rem; font-weight:700; color:${det.correcta ? '#16a34a' : '#dc2626'};">${det.correcta ? '✅ Respuesta correcta' : '❌ Respuesta incorrecta'}${det.retroalimentacion ? ` — ${esc(det.retroalimentacion)}` : ''}</div>` : ''}
        </div>`;
    }).join('');

    const sinIntentos = curso.intentos_maximos > 0 && insc.intentos_usados >= curso.intentos_maximos && !insc.aprobado;

    return `
      <div class="edu-player-stage">
        <div style="margin-bottom:14px;">
          <h2 style="font-size:1.22rem; font-weight:800; color:var(--text); margin:0 0 4px;">📝 Evaluación Final — ${esc(curso.titulo)}</h2>
          <div class="edu-help">Nota mínima aprobatoria: <strong>${curso.nota_minima}%</strong> · Intentos usados: <strong>${insc.intentos_usados}${curso.intentos_maximos > 0 ? ` / ${curso.intentos_maximos}` : ' (ilimitados)'}</strong></div>
        </div>
        ${bannerRes}
        ${preguntasHtml}
      </div>
      <div class="edu-player-footer">
        <button type="button" class="edu-btn edu-btn-ghost" onclick="empCapVolverCatalogo()">← Volver a cursos</button>
        ${!res && !sinIntentos ? `
          <button type="button" class="edu-btn edu-btn-primary" onclick="empCapEnviarQuiz()" ${st.guardando ? 'disabled' : ''}>
            ${st.guardando ? '⏳ Calificando...' : '✓ Enviar Evaluación'}
          </button>` : ''}
      </div>`;
  }

  function renderStageFirma(d) {
    const insc = d.inscripcion;
    const f = st.firma;
    const notaTxt = insc.mejor_puntaje != null ? `${Math.round(insc.mejor_puntaje)}%` : '';

    let cuerpoFirma = '';
    if (f.cargando) {
      cuerpoFirma = `<div style="padding:26px; color:var(--text-muted);">⏳ Consultando tu firma registrada...</div>`;
    } else if (f.tieneRegistrada && !f.modoDibujar) {
      cuerpoFirma = `
        <p style="font-size:0.86rem; color:var(--text-muted); margin-bottom:6px;">
          Encontramos tu firma digital registrada en LOG&amp;SER. Puedes aceptarla con un clic para generar tu documento inmediatamente:
        </p>
        <div class="edu-sig-preview-box">
          <img src="${esc(f.base64Registrada)}" alt="Firma registrada">
        </div>
        <div style="display:flex; justify-content:center; gap:10px; flex-wrap:wrap; margin-top:16px;">
          <button type="button" class="edu-btn edu-btn-success" onclick="empCapConfirmarFirma(true)" ${f.enviando ? 'disabled' : ''}>
            ${f.enviando ? '⏳ Generando documento PDF...' : '✓ Aceptar mi firma registrada y generar PDF'}
          </button>
          <button type="button" class="edu-btn edu-btn-ghost edu-btn-sm" onclick="empCapToggleDibujarFirma(true)" ${f.enviando ? 'disabled' : ''}>
            ✏️ Dibujar una firma nueva
          </button>
        </div>`;
    } else {
      cuerpoFirma = `
        <p style="font-size:0.86rem; color:var(--text-muted); margin-bottom:6px;">
          ${f.tieneRegistrada
            ? 'Traza tu nueva firma dentro del recuadro usando tu dedo o el mouse:'
            : 'Aún no tienes una firma registrada. Dibuja tu firma dentro del recuadro usando tu dedo o el mouse para generar el documento:'}
        </p>
        <div class="edu-sig-canvas-wrap">
          <canvas id="emp-edu-sig-canvas" class="edu-sig-canvas"></canvas>
        </div>
        <div style="display:flex; justify-content:center; gap:10px; flex-wrap:wrap; margin-top:14px;">
          <button type="button" class="edu-btn edu-btn-ghost edu-btn-sm" onclick="empCapLimpiarCanvasFirma()" ${f.enviando ? 'disabled' : ''}>🧹 Limpiar</button>
          ${f.tieneRegistrada ? `<button type="button" class="edu-btn edu-btn-ghost edu-btn-sm" onclick="empCapToggleDibujarFirma(false)" ${f.enviando ? 'disabled' : ''}>← Usar firma registrada</button>` : ''}
          <button type="button" class="edu-btn edu-btn-success" onclick="empCapConfirmarFirma(false)" ${f.enviando ? 'disabled' : ''}>
            ${f.enviando ? '⏳ Guardando firma y generando PDF...' : '✓ Confirmar firma y generar PDF'}
          </button>
        </div>`;
    }

    return `
      <div class="edu-player-stage edu-stage-enter">
        <div class="edu-sig-card">
          <div style="font-size:2.4rem; margin-bottom:6px;">✍️</div>
          <h2 style="color:var(--primary); margin:0 0 8px; font-size:1.18rem;">Confirma tu firma para emitir el documento</h2>
          <p style="font-size:0.88rem; color:var(--text); margin:0 auto 14px;">
            ¡Felicitaciones! Aprobaste <strong>${esc(d.curso.titulo)}</strong>${notaTxt ? ` con <strong>${notaTxt}</strong>` : ''}. Este paso estampa tu firma digital (Ley 527 de 1999) en tu <strong>Documento de Evaluación de Capacitación</strong> y lo guarda en tu expediente.
          </p>
          ${cuerpoFirma}
        </div>
      </div>`;
  }

  function initCanvasFirma() {
    const canvas = $('emp-edu-sig-canvas');
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(260, Math.floor(rect.width || 440));
    const h = 180;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    st.firma.hayTrazo = false;

    let dibujando = false;
    const punto = (ev) => {
      const r = canvas.getBoundingClientRect();
      return { x: ev.clientX - r.left, y: ev.clientY - r.top };
    };
    const iniciar = (ev) => {
      ev.preventDefault();
      if (canvas.setPointerCapture && ev.pointerId != null) {
        try { canvas.setPointerCapture(ev.pointerId); } catch {}
      }
      dibujando = true;
      const p = punto(ev);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x + 0.1, p.y + 0.1);
      ctx.stroke();
      st.firma.hayTrazo = true;
    };
    const mover = (ev) => {
      if (!dibujando) return;
      ev.preventDefault();
      const p = punto(ev);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      st.firma.hayTrazo = true;
    };
    const terminar = (ev) => {
      if (!dibujando) return;
      ev.preventDefault();
      dibujando = false;
    };

    canvas.addEventListener('pointerdown', iniciar);
    canvas.addEventListener('pointermove', mover);
    canvas.addEventListener('pointerup', terminar);
    canvas.addEventListener('pointercancel', terminar);
  }

  function renderStageCertificado(d) {
    const insc = d.inscripcion;
    const docEval = esDocEval(d.curso);
    return `
      <div class="edu-player-stage">
        <div class="edu-cert-banner" style="padding:36px 24px;">
          <div style="font-size:3rem; margin-bottom:8px;">${docEval ? '📋' : '🏅'}</div>
          <h2 style="color:#000b59; margin:0 0 8px;">${docEval ? '¡Documento de Evaluación Emitido con Éxito!' : '¡Certificado Emitido con Éxito!'}</h2>
          <p style="font-size:0.92rem; color:var(--text); max-width:520px; margin:0 auto 12px;">
            Has completado satisfactoriamente <strong>${esc(d.curso.titulo)}</strong>. Tu ${docEval ? 'documento de evaluación firmado' : 'certificado oficial'} ya quedó guardado automáticamente en tu expediente digital.
          </p>
          <div style="font-family:monospace; font-size:0.86rem; font-weight:700; color:#000b59; background:rgba(0,11,89,0.08); display:inline-block; padding:4px 12px; border-radius:6px; margin-bottom:18px;">
            Código: ${esc(insc.codigo_certificado || '')}
          </div>
          <div style="display:flex; justify-content:center; gap:10px; flex-wrap:wrap;">
            <a href="${esc(insc.certificado_url)}" target="_blank" rel="noopener" class="edu-btn edu-btn-success">${docEval ? '📋 Abrir / Descargar Documento PDF' : '📄 Abrir / Descargar Certificado PDF'}</a>
            <button type="button" class="edu-btn edu-btn-ghost" onclick="empCapVolverCatalogo()">Volver a Mis Capacitaciones</button>
          </div>
        </div>
      </div>`;
  }

  // ── Acciones Globales expuestas a window ──────────────────────────────────
  window.inicializarEmpleadoCapacitaciones = inicializar;

  window.empCapFiltro = (f) => { st.filtro = f; render(); };
  window.empCapBuscar = (q) => { st.busqueda = q; render(); };
  window.empCapRecargar = async () => {
    try { await cargarCatalogo(); render(); toast('Capacitaciones actualizadas', 'success'); }
    catch (e) { toast(e.message, 'error'); }
  };

  async function cargarFirmaPreviaCurso(cursoId) {
    st.firma.cargando = true;
    st.firma.enviando = false;
    st.firma.hayTrazo = false;
    render();
    try {
      const data = await apiFetch(`/cursos/${cursoId}/firma-previa`);
      if (data.yaEmitido && data.certificado && data.certificado.certificadoUrl && st.actual) {
        st.actual.inscripcion.codigo_certificado = data.certificado.codigoCertificado;
        st.actual.inscripcion.certificado_url = data.certificado.certificadoUrl;
        st.actual.inscripcion.pendiente_firma_documento = false;
        st.actual.inscripcion.estado = 'COMPLETADO';
        st.modoStage = 'certificado';
      } else {
        st.firma.tieneRegistrada = !!data.tieneFirmaRegistrada;
        st.firma.base64Registrada = data.firmaRegistradaBase64 || null;
        st.firma.modoDibujar = !data.tieneFirmaRegistrada;
      }
    } catch (err) {
      toast(err.message, 'error');
      st.firma.tieneRegistrada = false;
      st.firma.base64Registrada = null;
      st.firma.modoDibujar = true;
    } finally {
      st.firma.cargando = false;
      render();
    }
  }

  window.empCapAbrirCurso = async (cursoId) => {
    const root = $('emp-capacitaciones-root');
    if (root) root.innerHTML = `<div class="edu-empty">⏳ Abriendo curso...</div>`;
    try {
      const data = await apiFetch(`/cursos/${cursoId}`);
      st.actual = data;
      st.vista = 'player';
      st.mobileVista = 'contenido';
      st.respuestasQuiz = {};
      st.resultadoQuiz = null;
      st.firma = {
        cargando: false,
        enviando: false,
        tieneRegistrada: false,
        base64Registrada: null,
        modoDibujar: false,
        hayTrazo: false,
      };

      const planas = listaPlanaLecciones(data);
      const primeraPendiente = planas.find((l) => !l.completada);
      if (data.inscripcion.pendiente_firma_documento) {
        st.modoStage = 'firma';
        st.leccionActivaId = planas[0]?.id || null;
        render();
        await cargarFirmaPreviaCurso(data.curso.id);
        return;
      } else if (primeraPendiente) {
        st.modoStage = 'leccion';
        st.leccionActivaId = primeraPendiente.id;
      } else if (data.curso.requiere_evaluacion && !data.inscripcion.aprobado) {
        st.modoStage = 'evaluacion';
        st.leccionActivaId = planas[0]?.id || null;
      } else if (planas.length) {
        st.modoStage = 'leccion';
        st.leccionActivaId = planas[0].id;
      }
      render();
    } catch (err) {
      toast(err.message, 'error');
      st.vista = 'catalogo';
      render();
    }
  };

  window.empCapVolverCatalogo = async () => {
    st.vista = 'catalogo';
    st.actual = null;
    await cargarCatalogo().catch(() => {});
    render();
  };

  window.empCapMobileVista = (vista) => {
    st.mobileVista = vista === 'temario' ? 'temario' : 'contenido';
    render();
    scrollPlayerTop();
  };

  window.empCapIrLeccion = (leccionId) => {
    st.modoStage = 'leccion';
    st.leccionActivaId = leccionId;
    st.mobileVista = 'contenido';
    render();
    scrollPlayerTop();
  };

  window.empCapIrEvaluacion = () => {
    if (!st.actual?.inscripcion?.puede_evaluar) {
      toast('Completa todas las lecciones obligatorias (en verde) antes de presentar la evaluación.', 'info');
      return;
    }
    st.modoStage = 'evaluacion';
    st.mobileVista = 'contenido';
    render();
    scrollPlayerTop();
  };

  window.empCapIrFirma = async () => {
    if (!st.actual?.inscripcion?.aprobado) {
      toast('Primero debes aprobar la evaluación.', 'info');
      return;
    }
    if (st.actual.inscripcion.certificado_url) {
      st.modoStage = 'certificado';
      st.mobileVista = 'contenido';
      render();
      scrollPlayerTop();
      return;
    }
    st.modoStage = 'firma';
    st.mobileVista = 'contenido';
    if (st.firma.tieneRegistrada && st.firma.base64Registrada) {
      render();
      scrollPlayerTop();
      return;
    }
    await cargarFirmaPreviaCurso(st.actual.curso.id);
    scrollPlayerTop();
  };

  window.empCapToggleDibujarFirma = (dibujar) => {
    st.firma.modoDibujar = !!dibujar;
    st.firma.hayTrazo = false;
    render();
  };

  window.empCapLimpiarCanvasFirma = () => {
    const canvas = $('emp-edu-sig-canvas');
    if (canvas) {
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    st.firma.hayTrazo = false;
  };

  window.empCapConfirmarFirma = async (aceptarExistente) => {
    if (!st.actual || st.firma.enviando) return;
    let firmaBase64 = null;
    if (!aceptarExistente) {
      if (!st.firma.hayTrazo) {
        toast('Por favor dibuja tu firma dentro del recuadro antes de continuar.', 'error');
        return;
      }
      const canvas = $('emp-edu-sig-canvas');
      if (!canvas) {
        toast('No se encontró el recuadro de firma.', 'error');
        return;
      }
      firmaBase64 = canvas.toDataURL('image/png');
    }

    st.firma.enviando = true;
    render();
    try {
      const res = await apiFetch(`/cursos/${st.actual.curso.id}/firmar-documento`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aceptarExistente: !!aceptarExistente, firmaBase64 }),
      });
      if (res.certificado && res.certificado.certificadoUrl) {
        st.actual.inscripcion.codigo_certificado = res.certificado.codigoCertificado;
        st.actual.inscripcion.certificado_url = res.certificado.certificadoUrl;
        st.actual.inscripcion.pendiente_firma_documento = false;
        st.actual.inscripcion.estado = 'COMPLETADO';
        st.modoStage = 'certificado';
        toast('🎉 ¡Firma confirmada! Tu Documento de Evaluación PDF ya quedó guardado en tu expediente.', 'success');
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      st.firma.enviando = false;
      render();
      scrollPlayerTop();
    }
  };

  window.empCapIrCertificado = () => {
    if (st.actual?.inscripcion?.pendiente_firma_documento) {
      window.empCapIrFirma();
      return;
    }
    if (!st.actual?.inscripcion?.certificado_url) {
      toast('Completa el curso para desbloquear tu documento.', 'info');
      return;
    }
    st.modoStage = 'certificado';
    st.mobileVista = 'contenido';
    render();
    scrollPlayerTop();
  };

  window.empCapVideoTermino = (leccionId) => {
    toast('¡Terminaste de ver el video! Haz clic en "Marcar completada y continuar".', 'success');
  };

  window.empCapCompletarYAvanzar = async (leccionId, nextLeccionId) => {
    if (!st.actual || st.guardando) return;
    const planas = listaPlanaLecciones(st.actual);
    const lec = planas.find((l) => l.id === leccionId);

    // Si ya estaba completada, solo navegar al siguiente paso
    if (lec && lec.completada) {
      if (nextLeccionId) {
        st.leccionActivaId = nextLeccionId;
        st.modoStage = 'leccion';
      } else if (st.actual.curso.requiere_evaluacion) {
        st.modoStage = 'evaluacion';
      } else if (st.actual.inscripcion.certificado_url) {
        st.modoStage = 'certificado';
      }
      st.mobileVista = 'contenido';
      render();
      scrollPlayerTop();
      return;
    }

    st.guardando = true;
    render();
    try {
      const videoEl = $('emp-edu-video');
      const segundosVistos = videoEl ? Math.round(videoEl.currentTime || 0) : 0;
      const res = await apiFetch(`/cursos/${st.actual.curso.id}/lecciones/${leccionId}/completar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ segundosVistos }),
      });

      // Actualizar estado local en verde de inmediato
      st.actual.modulos.forEach((m) => {
        m.lecciones.forEach((l) => {
          if (l.id === leccionId) l.completada = true;
        });
      });
      st.actual.inscripcion.lecciones_completadas = res.leccionesCompletadas;
      st.actual.inscripcion.total_lecciones = res.totalLecciones;
      st.actual.inscripcion.progreso_pct = res.progresoPct;
      st.actual.inscripcion.estado = res.estado;
      st.actual.inscripcion.aprobado = res.aprobado;
      st.actual.inscripcion.puede_evaluar = res.puedeEvaluar;
      if (res.certificado && res.certificado.certificadoUrl) {
        st.actual.inscripcion.codigo_certificado = res.certificado.codigoCertificado;
        st.actual.inscripcion.certificado_url = res.certificado.certificadoUrl;
      }

      if (res.recienCompletado && res.certificado && res.certificado.certificadoUrl) {
        toast('🎉 ¡Curso completado! Tu certificado PDF ya fue emitido.', 'success');
        st.modoStage = 'certificado';
      } else if (nextLeccionId) {
        toast('✓ Lección completada', 'success');
        st.leccionActivaId = nextLeccionId;
        st.modoStage = 'leccion';
      } else if (st.actual.curso.requiere_evaluacion && res.puedeEvaluar) {
        toast('✓ ¡Todas las lecciones listas! Ya puedes presentar la evaluación final.', 'success');
        st.modoStage = 'evaluacion';
      } else {
        toast('✓ Lección completada', 'success');
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      st.guardando = false;
      st.mobileVista = 'contenido';
      render();
      scrollPlayerTop();
    }
  };

  window.empCapElegirResp = (preguntaId, opcionIdx) => {
    st.respuestasQuiz[preguntaId] = opcionIdx;
  };

  window.empCapReintentarQuiz = () => {
    st.respuestasQuiz = {};
    st.resultadoQuiz = null;
    render();
  };

  window.empCapEnviarQuiz = async () => {
    if (!st.actual || st.guardando) return;
    const faltan = st.actual.evaluacion.filter((p) => st.respuestasQuiz[p.id] === undefined);
    if (faltan.length) {
      toast(`Responde todas las preguntas antes de enviar (faltan ${faltan.length}).`, 'error');
      return;
    }
    st.guardando = true;
    render();
    try {
      const res = await apiFetch(`/cursos/${st.actual.curso.id}/evaluacion`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ respuestas: st.respuestasQuiz }),
      });
      st.resultadoQuiz = res;
      st.actual.inscripcion.intentos_usados = res.intentosUsados;
      st.actual.inscripcion.mejor_puntaje = Math.max(Number(st.actual.inscripcion.mejor_puntaje) || 0, res.puntaje);
      st.actual.inscripcion.estado = res.estadoCurso;
      st.actual.inscripcion.aprobado = st.actual.inscripcion.aprobado || res.aprobado;
      if (res.requiereFirmaDocumento) {
        st.actual.inscripcion.pendiente_firma_documento = true;
        st.firma.tieneRegistrada = !!res.tieneFirmaRegistrada;
        st.firma.base64Registrada = res.firmaRegistradaBase64 || null;
        st.firma.modoDibujar = !res.tieneFirmaRegistrada;
        toast(`🎉 ¡Aprobaste con ${res.puntaje}%! Confirma tu firma para generar tu Documento de Evaluación PDF.`, 'success');
      } else if (res.certificado && res.certificado.certificadoUrl) {
        st.actual.inscripcion.codigo_certificado = res.certificado.codigoCertificado;
        st.actual.inscripcion.certificado_url = res.certificado.certificadoUrl;
        st.actual.inscripcion.pendiente_firma_documento = false;
        toast('🎉 ¡Aprobaste! Certificado oficial generado y guardado en tu expediente.', 'success');
      } else if (res.aprobado) {
        toast(`🎉 ¡Aprobaste con ${res.puntaje}%!`, 'success');
      } else {
        toast(`Obtuviste ${res.puntaje}% (mínimo ${res.notaMinima}%). Puedes volver a intentarlo.`, 'error');
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      st.guardando = false;
      st.mobileVista = 'contenido';
      render();
      scrollPlayerTop();
    }
  };
})();
