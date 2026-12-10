/* ═══════════════════════════════════════════════════════════════════════════
 * TalentHub › Logyser Educativo (Administrador de Capacitaciones y Cursos)
 * - Control de acceso por Área: CoorSelección, Directorth, Calidad y Sistema ven todo;
 *   los demás roles solo ven y gestionan los cursos de su área (Config_Parametros).
 * - Constructor modular estilo Google Suite (Videos YouTube/Drive + MP4 propio por chunks,
 *   Presentaciones Slides/Canva, PDFs subidos a GCS, Lecturas y Evaluaciones).
 * - Certificado PDF desde Maestro_Plantillas con vista previa en vivo.
 * ═══════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  const API = '/talenthub/api/educativo';
  const CHUNK_THRESHOLD = 18 * 1024 * 1024; // > 18 MB sube en fragmentos de 8 MB
  const CHUNK_SIZE = 8 * 1024 * 1024;

  const TIPOS_LECCION = {
    VIDEO_URL: { ico: '🎬', label: 'Video (YouTube / Drive / Vimeo)' },
    VIDEO_ARCHIVO: { ico: '📹', label: 'Video Propio (MP4 / WebM)' },
    PRESENTACION: { ico: '📊', label: 'Presentación (Slides / Canva)' },
    PDF: { ico: '📄', label: 'Documento PDF' },
    LECTURA: { ico: '📝', label: 'Lectura / Contenido' },
    ENLACE: { ico: '🔗', label: 'Enlace Externo' },
  };

  const st = {
    iniciado: false,
    subtab: 'cursos', // 'cursos' | 'seguimiento'
    vista: 'lista',   // 'lista' | 'editor'
    editorStep: 1,    // 1 | 2 | 3 | 4
    catalogos: null,
    cursos: [],
    seguimiento: null,
    filtros: { q: '', area: 'todas', categoria: 'todas', estado: 'todos' },
    filtrosSeg: { q: '', area: 'todas', cursoId: '', estado: 'todos', regional: 'todas' },
    draft: null,
    guardando: false,
    busqCargos: '',
    busqOps: '',
    busqManual: '',
    resManual: [],
    audAbierta: false,
    audCargando: false,
    audLista: [],
    audBusq: '',
    timerBuscar: null,
    notifModal: null, // { cursoId, cargando, enviando, alcance, nota, preview, error }
    notifTimer: null,
  };

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const norm = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  const limpiarNombre = (v) => {
    const s = String(v || '').trim();
    const partes = s.split(' ** ');
    return (partes.length > 1 ? partes[1] : s).trim();
  };
  const fechaCorta = (iso) => {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
  };
  const usuarioActual = () => {
    const cfg = (typeof window !== 'undefined' && window.CONFIG) || (typeof CONFIG !== 'undefined' ? CONFIG : null);
    if (cfg && (cfg.usuarioId || cfg.usuario)) return cfg.usuarioId || cfg.usuario;
    return new URLSearchParams(window.location.search).get('usuario') || '';
  };

  function toast(msg, tipo = 'info') {
    if (typeof showToast === 'function') {
      showToast(msg, tipo);
    } else {
      alert(msg);
    }
  }

  async function apiFetch(ruta, opts = {}) {
    const sep = ruta.includes('?') ? '&' : '?';
    const url = `${API}${ruta}${sep}usuario=${encodeURIComponent(usuarioActual())}`;
    const res = await fetch(url, opts);
    if (opts.raw) return res;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
    return data;
  }

  // Subida inteligente: <= 18 MB en una sola petición; > 18 MB en fragmentos de 8 MB
  async function subirArchivoInteligente(file, cursoId, onProgress) {
    const maxMB = st.catalogos?.tamanoMaxArchivoMB || 100;
    if (file.size > maxMB * 1024 * 1024) {
      throw new Error(`El archivo pesa ${(file.size / 1048576).toFixed(1)} MB y el máximo permitido es ${maxMB} MB.`);
    }

    if (file.size <= CHUNK_THRESHOLD) {
      if (onProgress) onProgress(30);
      const fd = new FormData();
      fd.append('archivo', file);
      if (cursoId) fd.append('cursoId', String(cursoId));
      const data = await apiFetch('/archivo', { method: 'POST', body: fd });
      if (onProgress) onProgress(100);
      return data;
    }

    const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
    const uploadId = `u_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    let resultado = null;
    for (let i = 0; i < totalChunks; i++) {
      const start = i * CHUNK_SIZE;
      const end = Math.min(file.size, start + CHUNK_SIZE);
      const blob = file.slice(start, end);
      const fd = new FormData();
      fd.append('chunk', blob, file.name);
      fd.append('uploadId', uploadId);
      fd.append('chunkIndex', String(i));
      fd.append('totalChunks', String(totalChunks));
      fd.append('totalSize', String(file.size));
      fd.append('fileName', file.name);
      fd.append('contentType', file.type || 'video/mp4');
      if (cursoId) fd.append('cursoId', String(cursoId));
      resultado = await apiFetch('/archivo-chunk', { method: 'POST', body: fd });
      if (onProgress) onProgress(Math.round(((i + 1) / totalChunks) * 100));
    }
    return resultado;
  }

  // ── Inicialización ────────────────────────────────────────────────────────
  async function inicializar() {
    const cont = $('tabContentLogyserEducativo');
    if (!cont) return;
    if (!st.iniciado) {
      cont.innerHTML = `<div class="edu-wrap" id="edu-admin-root"><div class="edu-empty">⏳ Cargando Logyser Educativo...</div></div>`;
      try {
        st.catalogos = await apiFetch('/catalogos');
        st.iniciado = true;
      } catch (err) {
        cont.innerHTML = `<div class="edu-empty" style="color:var(--danger);">⚠️ ${esc(err.message)}</div>`;
        return;
      }
    }
    await cargarCursos();
    render();
  }

  async function cargarCursos() {
    const qs = new URLSearchParams();
    if (st.filtros.area && st.filtros.area !== 'todas') qs.set('area', st.filtros.area);
    if (st.filtros.categoria && st.filtros.categoria !== 'todas') qs.set('categoria', st.filtros.categoria);
    if (st.filtros.estado && st.filtros.estado !== 'todos') qs.set('estado', st.filtros.estado);
    if (st.filtros.q) qs.set('q', st.filtros.q);
    const data = await apiFetch(`/cursos${qs.toString() ? '?' + qs.toString() : ''}`);
    st.cursos = data.cursos || [];
  }

  async function cargarSeguimiento() {
    const qs = new URLSearchParams();
    if (st.filtrosSeg.area && st.filtrosSeg.area !== 'todas') qs.set('area', st.filtrosSeg.area);
    if (st.filtrosSeg.cursoId) qs.set('cursoId', st.filtrosSeg.cursoId);
    if (st.filtrosSeg.estado && st.filtrosSeg.estado !== 'todos') qs.set('estado', st.filtrosSeg.estado);
    if (st.filtrosSeg.regional && st.filtrosSeg.regional !== 'todas') qs.set('regional', st.filtrosSeg.regional);
    if (st.filtrosSeg.q) qs.set('q', st.filtrosSeg.q);
    st.seguimiento = await apiFetch(`/seguimiento${qs.toString() ? '?' + qs.toString() : ''}`);
  }

  // ── Render Principal ──────────────────────────────────────────────────────
  function render() {
    const root = $('edu-admin-root');
    if (!root || !st.catalogos) return;

    const esSuper = st.catalogos.esSuperAdmin;
    const areaBadge = esSuper
      ? `<span class="edu-area-pill" title="Tu rol tiene acceso a todas las áreas">👑 Acceso Total (Todas las áreas)</span>`
      : `<span class="edu-area-pill" title="Gestionas únicamente los cursos de tu área">🏷️ Área: ${esc(st.catalogos.areaAsignada)}</span>`;

    const subtabsHtml = `
      <div class="edu-subtabs">
        <button type="button" class="edu-subtab-btn ${st.subtab === 'cursos' ? 'active' : ''}" onclick="eduAdminSubtab('cursos')">
          <span>📚 Cursos y Capacitaciones</span>
          <span class="edu-subtab-badge">${st.cursos.length}</span>
        </button>
        <button type="button" class="edu-subtab-btn ${st.subtab === 'seguimiento' ? 'active' : ''}" onclick="eduAdminSubtab('seguimiento')">
          <span>📊 Seguimiento y Certificados</span>
        </button>
        ${areaBadge}
      </div>`;

    let cuerpo = '';
    if (st.subtab === 'seguimiento') {
      cuerpo = renderSeguimiento();
    } else if (st.vista === 'editor' && st.draft) {
      cuerpo = renderEditor();
    } else {
      cuerpo = renderCatalogo();
    }

    root.innerHTML = subtabsHtml + cuerpo + renderModalNotificar();
  }

  // ── Vista 1: Catálogo de Cursos ───────────────────────────────────────────
  function renderCatalogo() {
    const esSuper = st.catalogos.esSuperAdmin;
    const publicados = st.cursos.filter((c) => c.estado === 'PUBLICADO').length;
    const borradores = st.cursos.filter((c) => c.estado === 'BORRADOR').length;
    const totalInsc = st.cursos.reduce((s, c) => s + (Number(c.total_inscritos) || 0), 0);
    const totalCert = st.cursos.reduce((s, c) => s + (Number(c.total_certificados) || 0), 0);

    const kpis = `
      <div class="edu-kpi-grid">
        <div class="edu-kpi-card">
          <div><div class="edu-kpi-label">Cursos Publicados</div><div class="edu-kpi-val">${publicados}</div></div>
          <div class="edu-kpi-ico ok">🎓</div>
        </div>
        <div class="edu-kpi-card">
          <div><div class="edu-kpi-label">En Borrador</div><div class="edu-kpi-val">${borradores}</div></div>
          <div class="edu-kpi-ico warn">✏️</div>
        </div>
        <div class="edu-kpi-card">
          <div><div class="edu-kpi-label">Colaboradores Inscritos</div><div class="edu-kpi-val">${totalInsc}</div></div>
          <div class="edu-kpi-ico info">👥</div>
        </div>
        <div class="edu-kpi-card">
          <div><div class="edu-kpi-label">Certificados Emitidos</div><div class="edu-kpi-val">${totalCert}</div></div>
          <div class="edu-kpi-ico">🏅</div>
        </div>
      </div>`;

    const toolbar = `
      <div class="edu-toolbar">
        <input type="search" id="edu-f-q" placeholder="🔍 Buscar curso por título, código o descripción..." value="${esc(st.filtros.q)}" oninput="eduAdminFiltro('q', this.value)">
        ${esSuper ? `
          <select onchange="eduAdminFiltro('area', this.value)">
            <option value="todas">Todas las áreas</option>
            ${st.catalogos.areasDisponibles.map((a) => `<option value="${esc(a)}" ${st.filtros.area === a ? 'selected' : ''}>${esc(a)}</option>`).join('')}
          </select>` : ''}
        <select onchange="eduAdminFiltro('categoria', this.value)">
          <option value="todas">Todas las categorías</option>
          ${st.catalogos.categorias.map((cat) => `<option value="${esc(cat)}" ${st.filtros.categoria === cat ? 'selected' : ''}>${esc(cat)}</option>`).join('')}
        </select>
        <select onchange="eduAdminFiltro('estado', this.value)">
          <option value="todos" ${st.filtros.estado === 'todos' ? 'selected' : ''}>Todos los estados</option>
          <option value="PUBLICADO" ${st.filtros.estado === 'PUBLICADO' ? 'selected' : ''}>Publicados</option>
          <option value="BORRADOR" ${st.filtros.estado === 'BORRADOR' ? 'selected' : ''}>Borradores</option>
          <option value="ARCHIVADO" ${st.filtros.estado === 'ARCHIVADO' ? 'selected' : ''}>Archivados</option>
        </select>
        <button type="button" class="edu-btn edu-btn-primary" onclick="eduAdminNuevoCurso()">＋ Nuevo Curso</button>
      </div>`;

    if (!st.cursos.length) {
      return kpis + toolbar + `
        <div class="edu-empty">
          <div style="font-size:2.4rem; margin-bottom:10px;">🎓</div>
          <h3 style="color:var(--text); margin-bottom:6px;">Aún no hay cursos en esta vista</h3>
          <p style="font-size:0.86rem; margin-bottom:16px;">Crea el primer curso, inducción o capacitación con presentaciones, videos, PDFs, evaluación y certificado automático.</p>
          <button type="button" class="edu-btn edu-btn-primary" onclick="eduAdminNuevoCurso()">＋ Crear primer curso</button>
        </div>`;
    }

    const cards = st.cursos.map((c) => {
      const estBadge = c.estado === 'PUBLICADO'
        ? '<span class="edu-badge edu-badge-pub">● Publicado</span>'
        : c.estado === 'BORRADOR'
          ? '<span class="edu-badge edu-badge-borr">● Borrador</span>'
          : '<span class="edu-badge edu-badge-arch">● Archivado</span>';
      const coverStyle = c.portada_url ? `background-image:url('${esc(c.portada_url)}')` : '';
      const pct = c.total_inscritos > 0 ? Math.round((c.total_completados * 100) / c.total_inscritos) : 0;
      const alcanceTxt = c.alcance_tipo === 'TODOS' ? 'Todos'
        : c.alcance_tipo === 'MANUAL' ? 'Asignación manual' : 'Segmentado';

      return `
        <div class="edu-course-card">
          <div class="edu-course-cover" style="${coverStyle}">
            <div class="edu-cover-top">
              <span class="edu-badge edu-badge-cat">${esc(c.categoria)}</span>
              ${estBadge}
            </div>
            <div class="edu-cover-bottom">
              <span class="edu-badge edu-badge-area">🏷️ ${esc(c.area_propietaria)}</span>
              ${c.obligatorio ? '<span class="edu-badge edu-badge-oblig">Obligatorio</span>' : ''}
            </div>
          </div>
          <div class="edu-course-body">
            <div style="font-size:0.72rem; font-weight:700; color:var(--text-muted);">${esc(c.codigo)} · ${alcanceTxt}${c.fecha_programacion ? ` · 📅 Prog: ${fechaCorta(c.fecha_programacion)}` : ''}</div>
            <div class="edu-course-title">${esc(c.titulo)}</div>
            <div class="edu-course-desc">${esc(c.descripcion || 'Sin descripción registrada.')}</div>
            <div class="edu-course-meta">
              <span>📦 ${c.total_modulos} mód.</span>
              <span>📖 ${c.total_lecciones} lec.</span>
              <span>⏱️ ${c.duracion_minutos || Math.max(1, Math.round((Number(c.duracion_horas) || 1) * 60))} min</span>
              ${c.requiere_evaluacion ? `<span>📝 Quiz (${c.total_preguntas})</span>` : ''}
              ${c.emite_certificado ? (c.formato_documento === 'EVALUACION' ? '<span>📋 Evaluación PDF</span>' : '<span>🏅 Certificado</span>') : ''}
            </div>
            <div class="edu-progress-wrap">
              <div class="edu-progress-head">
                <span>${c.total_completados} / ${c.total_inscritos} completados</span>
                <span>${pct}%</span>
              </div>
              <div class="edu-progress-track"><div class="edu-progress-fill ${pct === 100 && c.total_inscritos > 0 ? 'done' : ''}" style="width:${pct}%"></div></div>
            </div>
            <div class="edu-course-actions">
              <button type="button" class="edu-btn edu-btn-navy edu-btn-sm" style="flex:1;" onclick="eduAdminEditarCurso(${c.id})">✏️ Editar</button>
              ${c.estado === 'PUBLICADO' ? `<button type="button" class="edu-btn edu-btn-success edu-btn-sm" onclick="eduAdminAbrirNotificar(${c.id})" title="Enviar aviso por correo a los colaboradores">📧 Notificar</button>` : ''}
              <button type="button" class="edu-btn edu-btn-ghost edu-btn-sm" onclick="eduAdminTogglePublicar(${c.id}, '${c.estado}')" title="${c.estado === 'PUBLICADO' ? 'Pasar a borrador' : 'Publicar para empleados'}">
                ${c.estado === 'PUBLICADO' ? '⏸️ Pausar' : '🚀 Publicar'}
              </button>
              <button type="button" class="edu-btn edu-btn-ghost edu-btn-sm" onclick="eduAdminVerSegCurso(${c.id})" title="Ver seguimiento">📊</button>
              <button type="button" class="edu-btn edu-btn-ghost edu-btn-sm" onclick="eduAdminDuplicarCurso(${c.id})" title="Duplicar">📋</button>
              <button type="button" class="edu-btn edu-btn-danger edu-btn-sm" onclick="eduAdminEliminarCurso(${c.id}, '${esc(c.titulo)}')" title="Eliminar">🗑️</button>
            </div>
          </div>
        </div>`;
    }).join('');

    return kpis + toolbar + `<div class="edu-courses-grid">${cards}</div>`;
  }

  // ── Vista 2: Constructor de Curso (Google Suite Style) ────────────────────
  function crearBorradorVacio() {
    const u = st.catalogos.usuario || {};
    return {
      id: null,
      titulo: '',
      descripcion: '',
      categoria: 'Capacitación',
      area_propietaria: st.catalogos.areaAsignada || 'Talento Humano',
      portada_url: '',
      duracion_horas: 1,
      duracion_minutos: 60,
      obligatorio: true,
      requiere_evaluacion: true,
      nota_minima: 80,
      intentos_maximos: 3,
      emite_certificado: true,
      formato_documento: 'CERTIFICADO',
      alcance_tipo: 'SEGMENTADO',
      alcance_filtro: { cargos: [], operaciones: [], regionales: [], gruposNomina: [] },
      vigencia_dias: '',
      fecha_programacion: '',
      generar_registro_participacion: false,
      registrosParticipacion: [],
      responsable_usuario_id: u.id || usuarioActual(),
      responsable_nombre: limpiarNombre(u.nombre || usuarioActual()),
      responsable_cargo: u.cargo || '',
      estado: 'BORRADOR',
      modulos: [
        {
          id: null,
          titulo: 'Módulo 1: Introducción',
          descripcion: '',
          lecciones: [],
        },
      ],
      preguntas: [],
      manualIdentificaciones: [],
      asignadosManuales: [],
    };
  }

  function renderEditor() {
    const d = st.draft;
    const totalLecciones = d.modulos.reduce((s, m) => s + m.lecciones.length, 0);

    return `
      <div class="edu-builder">
        <div class="edu-builder-hd">
          <div>
            <div style="font-size:0.78rem; opacity:0.8;">${d.id ? `Editando curso #${d.id} (${esc(d.codigo || '')})` : 'Nuevo curso en Logyser Educativo'}</div>
            <div style="font-size:1.18rem; font-weight:800;">${esc(d.titulo || 'Sin título todavía')}</div>
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button type="button" class="edu-btn edu-btn-ghost edu-btn-sm" onclick="eduAdminVolverLista()">← Volver</button>
            ${d.id && d.estado === 'PUBLICADO' ? `<button type="button" class="edu-btn edu-btn-success edu-btn-sm" onclick="eduAdminAbrirNotificar(${d.id})">📧 Notificar por correo</button>` : ''}
            <button type="button" class="edu-btn edu-btn-ghost edu-btn-sm" onclick="eduAdminGuardar('BORRADOR')" ${st.guardando ? 'disabled' : ''}>💾 Guardar Borrador</button>
            <button type="button" class="edu-btn edu-btn-primary edu-btn-sm" onclick="eduAdminGuardar('PUBLICADO')" ${st.guardando ? 'disabled' : ''}>🚀 Guardar y Publicar</button>
          </div>
        </div>

        <div class="edu-builder-steps">
          <button type="button" class="edu-step-tab ${st.editorStep === 1 ? 'active' : ''}" onclick="eduAdminStep(1)">1. Información y Público</button>
          <button type="button" class="edu-step-tab ${st.editorStep === 2 ? 'active' : ''}" onclick="eduAdminStep(2)">2. Contenido y Materiales (${totalLecciones})</button>
          <button type="button" class="edu-step-tab ${st.editorStep === 3 ? 'active' : ''}" onclick="eduAdminStep(3)">3. Evaluación (${d.preguntas.length})</button>
          <button type="button" class="edu-step-tab ${st.editorStep === 4 ? 'active' : ''}" onclick="eduAdminStep(4)">4. Documento / Certificado</button>
        </div>

        <div class="edu-builder-body">
          ${st.editorStep === 1 ? renderStepInfo(d) : ''}
          ${st.editorStep === 2 ? renderStepContenido(d) : ''}
          ${st.editorStep === 3 ? renderStepEvaluacion(d) : ''}
          ${st.editorStep === 4 ? renderStepCertificado(d) : ''}
        </div>
      </div>`;
  }

  // ── Facetas interactivas 4 vías (Grupo Nómina ↔ Regionales ↔ Cargos ↔ Operaciones) ──
  function calcularFacetasAudiencia(d) {
    const matriz = st.catalogos?.audienciaMatriz || [];
    const f = d?.alcance_filtro || { gruposNomina: [], regionales: [], cargos: [], operaciones: [] };
    const normSet = (arr) => new Set((arr || []).map(norm));

    const sGrupo = normSet(f.gruposNomina);
    const sReg = normSet(f.regionales);
    const sCargo = normSet(f.cargos);
    const sOp = normSet(f.operaciones);

    const coincide = (row, omitir) => {
      if (omitir !== 'gruposNomina' && sGrupo.size && !sGrupo.has(norm(row.grupoNomina))) return false;
      if (omitir !== 'regionales' && sReg.size && !sReg.has(norm(row.regional))) return false;
      if (omitir !== 'cargos' && sCargo.size && !sCargo.has(norm(row.cargo))) return false;
      if (omitir !== 'operaciones' && sOp.size && !sOp.has(norm(row.operacion))) return false;
      return true;
    };

    const agrupar = (clave, campoRow, listaFallback) => {
      const mapa = new Map();
      matriz.forEach((row) => {
        if (!coincide(row, clave)) return;
        const v = String(row[campoRow] || '').trim();
        if (!v) return;
        const k = norm(v);
        const prev = mapa.get(k);
        if (prev) prev.total += row.total;
        else mapa.set(k, { valor: v, total: row.total });
      });
      // Asegurar que lo que el usuario ya seleccionó siga visible aunque tenga 0
      (f[clave] || []).forEach((sel) => {
        const k = norm(sel);
        if (!mapa.has(k)) mapa.set(k, { valor: sel, total: 0 });
      });
      if (!matriz.length && Array.isArray(listaFallback)) {
        listaFallback.forEach((v) => {
          const val = typeof v === 'string' ? v : v.operacion;
          if (val && !mapa.has(norm(val))) mapa.set(norm(val), { valor: val, total: 0 });
        });
      }
      return [...mapa.values()].sort((a, b) => a.valor.localeCompare(b.valor, 'es'));
    };

    const totalCoinciden = matriz.reduce((acc, row) => (coincide(row, null) ? acc + row.total : acc), 0);

    return {
      totalCoinciden,
      gruposNomina: agrupar('gruposNomina', 'grupoNomina', st.catalogos?.gruposNomina),
      regionales: agrupar('regionales', 'regional', st.catalogos?.regionales),
      cargos: agrupar('cargos', 'cargo', st.catalogos?.cargos),
      operaciones: agrupar('operaciones', 'operacion', st.catalogos?.operaciones),
    };
  }

  function htmlPillsCargos(d) {
    const fac = calcularFacetasAudiencia(d);
    const lista = fac.cargos
      .filter((x) => !st.busqCargos || norm(x.valor).includes(norm(st.busqCargos)))
      .slice(0, 100);
    if (!lista.length) return '<span class="edu-help">No hay cargos activos que coincidan con los filtros actuales.</span>';
    const selNorm = new Set((d.alcance_filtro.cargos || []).map(norm));
    return lista.map((x) => `<span class="edu-pick-pill ${selNorm.has(norm(x.valor)) ? 'selected' : ''}" onclick="eduToggleFiltro('cargos', '${esc(x.valor)}')">${esc(x.valor)} <span style="opacity:0.75;">(${x.total})</span></span>`).join('');
  }

  function htmlPillsOps(d) {
    const fac = calcularFacetasAudiencia(d);
    const lista = fac.operaciones
      .filter((x) => !st.busqOps || norm(x.valor).includes(norm(st.busqOps)))
      .slice(0, 100);
    if (!lista.length) return '<span class="edu-help">No hay operaciones activas que coincidan con los filtros actuales.</span>';
    const selNorm = new Set((d.alcance_filtro.operaciones || []).map(norm));
    return lista.map((x) => `<span class="edu-pick-pill ${selNorm.has(norm(x.valor)) ? 'selected' : ''}" onclick="eduToggleFiltro('operaciones', '${esc(x.valor)}')">${esc(x.valor)} <span style="opacity:0.75;">(${x.total})</span></span>`).join('');
  }

  function htmlFilasAudienciaPreview() {
    const q = norm(st.audBusq || '');
    const filtrados = (st.audLista || []).filter((p) => !q || norm(`${p.identificacion} ${p.nombre} ${p.cargo} ${p.operacion} ${p.regional}`).includes(q));
    if (!filtrados.length) {
      return '<tr><td colspan="5" style="text-align:center; padding:18px; color:var(--text-muted);">No hay colaboradores que coincidan con esta búsqueda.</td></tr>';
    }
    return filtrados.slice(0, 300).map((p) => `
      <tr>
        <td style="font-family:monospace; font-weight:600;">${esc(p.identificacion)}</td>
        <td><strong>${esc(p.nombre)}</strong></td>
        <td>${esc(p.cargo || '—')}</td>
        <td>${esc(p.operacion || '—')}</td>
        <td>${esc(p.regional || '—')}</td>
      </tr>`).join('') + (filtrados.length > 300 ? `<tr><td colspan="5" style="text-align:center; padding:10px; font-size:0.78rem; color:var(--text-muted);">Mostrando los primeros 300 de ${filtrados.length} colaboradores. Usa el buscador para filtrar.</td></tr>` : '');
  }

  function htmlResultadosManual() {
    if (!st.resManual.length) {
      return st.busqManual && String(st.busqManual).trim().length >= 2
        ? '<div class="edu-help" style="margin-top:6px;">No se encontraron colaboradores activos con esa búsqueda.</div>'
        : '';
    }
    return `
      <div class="edu-multiselect-box" style="margin-top:8px;">
        ${st.resManual.map((t) => `<span class="edu-pick-pill" onclick="eduAgregarManual('${esc(t.identificacion)}', '${esc(t.nombre)}', '${esc(t.cargo)}')">＋ ${esc(t.identificacion)} · ${esc(t.nombre)} (${esc(t.cargo)})</span>`).join('')}
      </div>`;
  }

  function renderBloqueAudienciaPlegable(d, totalEstimado) {
    return `
      <div style="margin-top:14px; border:1px solid var(--border); border-radius:12px; background:var(--bg); overflow:hidden;">
        <div onclick="eduToggleAudienciaPreview()" style="display:flex; justify-content:space-between; align-items:center; gap:10px; padding:11px 14px; cursor:pointer; background:var(--card-bg); user-select:none;">
          <div style="display:flex; align-items:center; gap:8px; font-size:0.86rem; font-weight:700; color:var(--text);">
            <span>${st.audAbierta ? '▾' : '▸'}</span>
            <span>👥 Revisar colaboradores incluidos</span>
            <span class="edu-badge edu-badge-cat" style="background:var(--accent-soft); color:var(--accent);">${totalEstimado} activo${totalEstimado === 1 ? '' : 's'}</span>
          </div>
          <span style="font-size:0.78rem; font-weight:600; color:var(--accent);">${st.audAbierta ? 'Ocultar lista' : 'Ver listado'}</span>
        </div>
        ${st.audAbierta ? `
          <div style="padding:12px 14px; border-top:1px solid var(--border);">
            ${st.audCargando ? '<div class="edu-help" style="padding:14px; text-align:center;">⏳ Cargando listado de colaboradores...</div>' : `
              <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
                <input type="search" value="${esc(st.audBusq)}" oninput="eduFiltrarAudienciaPreview(this.value)" placeholder="🔍 Buscar por cédula, nombre, cargo, operación o regional..." style="flex:1; min-width:220px; padding:7px 11px; border-radius:8px; border:1px solid var(--border); background:var(--card-bg); color:var(--text); font-size:0.82rem;">
                <span class="edu-help">Total en lista: <strong>${st.audLista.length}</strong></span>
              </div>
              <div class="edu-table-wrap" style="max-height:280px; overflow-y:auto;">
                <table class="edu-table">
                  <thead>
                    <tr>
                      <th>Cédula</th>
                      <th>Colaborador</th>
                      <th>Cargo</th>
                      <th>Operación</th>
                      <th>Regional</th>
                    </tr>
                  </thead>
                  <tbody id="edu-aud-tbody">${htmlFilasAudienciaPreview()}</tbody>
                </table>
              </div>
            `}
          </div>
        ` : ''}
      </div>`;
  }

  function renderBloqueGenerarParticipacion(d, fac) {
    if (!['SEGMENTADO', 'MANUAL'].includes(d.alcance_tipo)) return '';
    const esSst = norm(d.area_propietaria) === 'sst';
    const destinoTxt = esSst ? 'SST › Participación' : 'TalentHub › Registro de participación';
    const destinoQuien = esSst
      ? 'el personal de SST de cada operación'
      : 'los Coordinadores y Auxiliares administrativos de cada operación';

    // Calcular operaciones que coinciden actualmente (1 registro por Operación)
    const opsPreview = [];
    if (d.alcance_tipo === 'SEGMENTADO') {
      const f = d.alcance_filtro || {};
      const sG = new Set((f.gruposNomina || []).map(norm));
      const sR = new Set((f.regionales || []).map(norm));
      const sC = new Set((f.cargos || []).map(norm));
      const sO = new Set((f.operaciones || []).map(norm));
      const mapa = new Map();
      (st.catalogos?.audienciaMatriz || []).forEach((row) => {
        if (sG.size && !sG.has(norm(row.grupoNomina))) return;
        if (sR.size && !sR.has(norm(row.regional))) return;
        if (sC.size && !sC.has(norm(row.cargo))) return;
        if (sO.size && !sO.has(norm(row.operacion))) return;
        const op = String(row.operacion || '').trim();
        if (!op) return;
        const k = norm(op);
        const prev = mapa.get(k);
        if (prev) prev.total += row.total;
        else mapa.set(k, { operacion: op, total: row.total });
      });
      opsPreview.push(...[...mapa.values()].sort((a, b) => a.operacion.localeCompare(b.operacion, 'es')));
    } else if (d.alcance_tipo === 'MANUAL') {
      const mapa = new Map();
      (d.asignadosManuales || []).forEach((a) => {
        const op = String(a.operacion || '').trim() || 'Sin Operación';
        const k = norm(op);
        const prev = mapa.get(k);
        if (prev) prev.total += 1;
        else mapa.set(k, { operacion: op, total: 1 });
      });
      opsPreview.push(...[...mapa.values()].sort((a, b) => a.operacion.localeCompare(b.operacion, 'es')));
    }

    const regs = Array.isArray(d.registrosParticipacion) ? d.registrosParticipacion : [];
    const historialHtml = regs.length ? `
      <div style="margin-top:10px; border-top:1px dashed var(--border); padding-top:10px;">
        <div style="font-size:0.78rem; font-weight:700; margin-bottom:6px;">📋 Registros de participación ya generados para este curso (${regs.length}):</div>
        <div style="display:flex; flex-wrap:wrap; gap:6px;">
          ${regs.map((r) => {
            const bg = r.estado === 'COMPLETADO' ? '#dcfce7' : r.estado === 'PENDIENTE' ? '#dbeafe' : '#fef3c7';
            const fg = r.estado === 'COMPLETADO' ? '#166534' : r.estado === 'PENDIENTE' ? '#1d4ed8' : '#92400e';
            const lbl = r.estado === 'COMPLETADO' ? '✓ PDF' : r.estado === 'PENDIENTE' ? '⏳ Pendiente' : '📝 Borrador';
            return `<span style="display:inline-flex; align-items:center; gap:5px; padding:4px 9px; border-radius:8px; font-size:0.74rem; font-weight:700; background:${bg}; color:${fg};" title="${esc(r.moduloLabel)} · Responsable: ${esc(r.responsable)}">
              ${esc(r.operacion)} (${r.total_firmados}/${r.total_asistentes}) · ${lbl}
              ${r.url_doc ? `<a href="${esc(r.url_doc)}" target="_blank" rel="noopener" style="color:inherit; text-decoration:underline;">PDF↗</a>` : ''}
            </span>`;
          }).join('')}
        </div>
      </div>` : '';

    return `
      <div style="margin-top:14px; padding:13px 15px; border-radius:12px; border:1px solid ${d.generar_registro_participacion ? 'var(--accent)' : 'var(--border)'}; background:${d.generar_registro_participacion ? 'rgba(37,99,235,0.05)' : 'var(--bg)'};">
        <label style="display:inline-flex; align-items:center; gap:9px; cursor:pointer; font-size:0.86rem; font-weight:700; color:var(--text);">
          <input type="checkbox" ${d.generar_registro_participacion ? 'checked' : ''} onchange="eduDraftSet('generar_registro_participacion', this.checked, true)" style="width:auto;">
          <span>📋 Generar registro de participación (agrupado por Operación)</span>
        </label>
        ${d.generar_registro_participacion ? `
          <div style="margin-top:9px; font-size:0.8rem; color:var(--text); line-height:1.5;">
            <div>• <strong>Destino automático:</strong> se creará en <strong>${destinoTxt}</strong> (porque el Área Propietaria es <strong>${esc(d.area_propietaria || '—')}</strong>).</div>
            <div>• <strong>Registros a generar al publicar:</strong> <strong>${opsPreview.length} registro${opsPreview.length === 1 ? '' : 's'} en Borrador</strong> (1 por cada Operación, así haya 1 sola persona), para que ${destinoQuien} informen al personal y recojan firmas.</div>
            <div>• <strong>Reglas del registro:</strong> los participantes vienen fijos desde este curso (en la operación solo podrán <strong>quitar</strong> a quienes no asistieron o se retiraron, no adicionar nuevas personas) y <strong>no requiere evaluación de eficacia</strong>.</div>
            ${opsPreview.length ? `
              <div style="margin-top:7px; display:flex; flex-wrap:wrap; gap:5px;">
                ${opsPreview.slice(0, 18).map((o) => `<span style="padding:2px 8px; border-radius:999px; font-size:0.73rem; background:var(--card-bg); border:1px solid var(--border);">${esc(o.operacion)} (${o.total})</span>`).join('')}
                ${opsPreview.length > 18 ? `<span class="edu-help" style="align-self:center;">+ ${opsPreview.length - 18} operaciones más</span>` : ''}
              </div>` : ''}
          </div>
        ` : `<div class="edu-help" style="margin-top:4px;">Si la activas, al publicar el curso se creará un borrador de registro de participación por cada Operación en <strong>${destinoTxt}</strong> con el personal asignado.</div>`}
        ${historialHtml}
      </div>`;
  }

  function renderStepInfo(d) {
    const cat = st.catalogos;
    const fac = calcularFacetasAudiencia(d);
    const f = d.alcance_filtro;
    const selG = new Set((f.gruposNomina || []).map(norm));
    const selR = new Set((f.regionales || []).map(norm));
    const hayFiltrosSeg = (f.gruposNomina.length + f.regionales.length + f.cargos.length + f.operaciones.length) > 0;
    const totalTodos = (cat.audienciaMatriz || []).reduce((s, r) => s + r.total, 0);
    const durMin = d.duracion_minutos || Math.max(1, Math.round((Number(d.duracion_horas) || 1) * 60));

    return `
      <div class="edu-form-grid">
        <div class="edu-field full">
          <label>Título del curso / capacitación *</label>
          <input type="text" value="${esc(d.titulo)}" oninput="eduDraftSet('titulo', this.value)" placeholder="Ej: Inducción Corporativa LOG&SER 2026">
        </div>
        <div class="edu-field">
          <label>Categoría</label>
          <select onchange="eduDraftSet('categoria', this.value)">
            ${cat.categorias.map((c) => `<option value="${esc(c)}" ${d.categoria === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
          </select>
        </div>
        <div class="edu-field">
          <label>Área Propietaria</label>
          <select onchange="eduDraftSet('area_propietaria', this.value, true)" ${cat.esSuperAdmin ? '' : 'disabled'}>
            ${cat.areasDisponibles.map((a) => `<option value="${esc(a)}" ${norm(d.area_propietaria) === norm(a) ? 'selected' : ''}>${esc(a)}</option>`).join('')}
          </select>
          ${!cat.esSuperAdmin ? '<span class="edu-help">Asignada automáticamente según tu rol.</span>' : ''}
        </div>
        <div class="edu-field">
          <label>Duración estimada (minutos)</label>
          <input type="number" min="1" max="30000" step="1" value="${esc(durMin)}" oninput="eduDraftSet('duracion_minutos', this.value)" placeholder="Ej: 45">
        </div>
        <div class="edu-field">
          <label>Vigencia / Renovación (días, opcional)</label>
          <input type="number" min="0" value="${esc(d.vigencia_dias || '')}" oninput="eduDraftSet('vigencia_dias', this.value)" placeholder="Ej: 365 (vacío = sin vencimiento)">
        </div>
        <div class="edu-field">
          <label>Fecha de programación (opcional, máx. ${cat.diasMaxProgramacion || 15} días)</label>
          <input type="date" min="${esc(cat.fechaHoy || '')}" max="${esc(cat.fechaMaxProgramacion || '')}" value="${esc(d.fecha_programacion || '')}" onchange="eduDraftSet('fecha_programacion', this.value)">
          <span class="edu-help">Vacío = disponible de inmediato al publicar. Si escoges una fecha, se habilitará en esa fecha (máx. ${fechaCorta(cat.fechaMaxProgramacion)}).</span>
        </div>
        <div class="edu-field full">
          <label>Descripción / Objetivo de aprendizaje</label>
          <textarea rows="3" oninput="eduDraftSet('descripcion', this.value)" placeholder="Explica brevemente qué aprenderá el colaborador en este curso...">${esc(d.descripcion || '')}</textarea>
        </div>
        <div class="edu-field full">
          <label>Imagen de portada (opcional)</label>
          <div class="edu-upload-bar">
            <input type="url" style="flex:1; min-width:200px;" value="${esc(d.portada_url || '')}" oninput="eduDraftSet('portada_url', this.value)" placeholder="Pega una URL de imagen o sube una desde tu PC...">
            <label class="edu-btn edu-btn-ghost edu-btn-sm" style="margin:0;">
              🖼️ Subir portada
              <input type="file" accept="image/*" style="display:none;" onchange="eduSubirPortada(this)">
            </label>
          </div>
        </div>
        <div class="edu-field full">
          <label style="display:inline-flex; align-items:center; gap:8px; cursor:pointer;">
            <input type="checkbox" ${d.obligatorio ? 'checked' : ''} onchange="eduDraftSet('obligatorio', this.checked)" style="width:auto;">
            <span>Marcar como formación <strong>Obligatoria</strong> (aparecerá destacada al trabajador)</span>
          </label>
        </div>
      </div>

      <hr style="border:0; border-top:1px solid var(--border); margin:20px 0;">

      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
        <h3 style="font-size:0.98rem; margin:0;">🎯 Público Objetivo (¿Quiénes verán este curso en el portal de empleado?)</h3>
        ${d.alcance_tipo === 'SEGMENTADO' && hayFiltrosSeg ? `<button type="button" class="edu-btn edu-btn-ghost edu-btn-sm" onclick="eduLimpiarSegmentacion()">↺ Limpiar filtros</button>` : ''}
      </div>
      <div class="edu-chips">
        <button type="button" class="edu-chip ${d.alcance_tipo === 'TODOS' ? 'active' : ''}" onclick="eduCambiarAlcance('TODOS')">🌐 Todos los colaboradores activos</button>
        <button type="button" class="edu-chip ${d.alcance_tipo === 'SEGMENTADO' ? 'active' : ''}" onclick="eduCambiarAlcance('SEGMENTADO')">🎛️ Segmentar por Cargo / Operación / Regional</button>
        <button type="button" class="edu-chip ${d.alcance_tipo === 'MANUAL' ? 'active' : ''}" onclick="eduCambiarAlcance('MANUAL')">👤 Solo colaboradores asignados manualmente</button>
      </div>

      ${d.alcance_tipo === 'TODOS' ? renderBloqueAudienciaPlegable(d, totalTodos) : ''}

      ${d.alcance_tipo === 'SEGMENTADO' ? `
        <div class="edu-form-grid" style="margin-top:12px;">
          <div class="edu-field">
            <label>Grupo Nómina (${f.gruposNomina.length} selec.)</label>
            <div class="edu-multiselect-box">
              ${fac.gruposNomina.map((x) => `<span class="edu-pick-pill ${selG.has(norm(x.valor)) ? 'selected' : ''}" onclick="eduToggleFiltro('gruposNomina', '${esc(x.valor)}')">${esc(x.valor)} <span style="opacity:0.75;">(${x.total})</span></span>`).join('') || '<span class="edu-help">Sin coincidencias</span>'}
            </div>
          </div>
          <div class="edu-field">
            <label>Regionales (${f.regionales.length} selec.)</label>
            <div class="edu-multiselect-box">
              ${fac.regionales.map((x) => `<span class="edu-pick-pill ${selR.has(norm(x.valor)) ? 'selected' : ''}" onclick="eduToggleFiltro('regionales', '${esc(x.valor)}')">${esc(x.valor)} <span style="opacity:0.75;">(${x.total})</span></span>`).join('') || '<span class="edu-help">Sin coincidencias</span>'}
            </div>
          </div>
          <div class="edu-field">
            <label>Cargos (${f.cargos.length} selec.)</label>
            <input type="text" value="${esc(st.busqCargos)}" oninput="eduBusqFiltro('cargos', this.value)" placeholder="Filtrar cargos...">
            <div class="edu-multiselect-box" id="edu-cargos-box">
              ${htmlPillsCargos(d)}
            </div>
          </div>
          <div class="edu-field">
            <label>Operaciones (${f.operaciones.length} selec.)</label>
            <input type="text" value="${esc(st.busqOps)}" oninput="eduBusqFiltro('ops', this.value)" placeholder="Filtrar operaciones...">
            <div class="edu-multiselect-box" id="edu-ops-box">
              ${htmlPillsOps(d)}
            </div>
          </div>
        </div>
        <div class="edu-help" style="margin-top:8px;">Los 4 bloques se ajustan de forma interactiva: al escoger cualquier Cargo, Regional, Operación o Grupo Nómina, los demás bloques muestran únicamente las combinaciones donde hay personal activo.</div>
        ${renderBloqueAudienciaPlegable(d, fac.totalCoinciden)}
        ${renderBloqueGenerarParticipacion(d, fac)}
      ` : ''}

      ${d.alcance_tipo === 'MANUAL' ? `
        <div style="margin-top:12px;">
          <div class="edu-field">
            <label>Buscar y agregar colaboradores activos (por cédula o nombre)</label>
            <input type="text" id="edu-input-buscar-manual" value="${esc(st.busqManual)}" oninput="eduBuscarManual(this.value)" placeholder="Escribe al menos 2 letras o números de cédula..." autocomplete="off">
          </div>
          <div id="edu-manual-results">${htmlResultadosManual()}</div>
          <div style="margin-top:10px; font-size:0.82rem; font-weight:700;">Colaboradores asignados (${(d.asignadosManuales || []).length}):</div>
          <div class="edu-chips" style="margin-top:6px;">
            ${(d.asignadosManuales || []).map((a) => `
              <span class="edu-chip active">
                ${esc(a.identificacion)} · ${esc(a.trabajador_nombre || a.identificacion)}
                <span style="cursor:pointer; margin-left:4px;" onclick="eduQuitarManual('${esc(a.identificacion)}')">✕</span>
              </span>`).join('') || '<span class="edu-help">Aún no hay colaboradores asignados manualmente.</span>'}
          </div>
        </div>
        ${renderBloqueGenerarParticipacion(d, fac)}
      ` : ''}

      <div style="display:flex; justify-content:flex-end; margin-top:20px;">
        <button type="button" class="edu-btn edu-btn-navy" onclick="eduAdminStep(2)">Siguiente: Contenido y Materiales →</button>
      </div>`;
  }

  function renderStepContenido(d) {
    const modulosHtml = d.modulos.map((m, mi) => `
      <div class="edu-mod-card">
        <div class="edu-mod-hd">
          <span class="edu-mod-num">${mi + 1}</span>
          <input type="text" class="edu-mod-title-input" value="${esc(m.titulo)}" oninput="eduModSet(${mi}, 'titulo', this.value)" placeholder="Nombre del módulo...">
          <div style="display:flex; gap:5px;">
            <button type="button" class="edu-btn edu-btn-ghost edu-btn-sm" onclick="eduModMover(${mi}, -1)" ${mi === 0 ? 'disabled' : ''}>↑</button>
            <button type="button" class="edu-btn edu-btn-ghost edu-btn-sm" onclick="eduModMover(${mi}, 1)" ${mi === d.modulos.length - 1 ? 'disabled' : ''}>↓</button>
            <button type="button" class="edu-btn edu-btn-danger edu-btn-sm" onclick="eduModEliminar(${mi})" title="Eliminar módulo">🗑️</button>
          </div>
        </div>
        <div class="edu-mod-lessons">
          ${m.lecciones.map((l, li) => renderLeccionEditor(mi, li, l, m.lecciones.length)).join('') || '<div class="edu-help">Este módulo aún no tiene lecciones. Usa los botones de abajo para agregar videos, presentaciones, PDFs o lecturas.</div>'}
          <div class="edu-type-picker">
            <span style="font-size:0.78rem; font-weight:700; color:var(--text-muted); align-self:center;">＋ Agregar material:</span>
            ${Object.entries(TIPOS_LECCION).map(([k, info]) => `
              <button type="button" class="edu-type-btn" onclick="eduLecAgregar(${mi}, '${k}')">${info.ico} ${info.label}</button>`).join('')}
          </div>
        </div>
      </div>
    `).join('');

    return `
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
        <div>
          <h3 style="font-size:1rem; margin:0;">📦 Estructura del Curso (Módulos y Materiales)</h3>
          <div class="edu-help">Organiza tus videos (YouTube/Drive o MP4 propio hasta ${st.catalogos.tamanoMaxArchivoMB} MB), presentaciones de Google Slides/Canva, PDFs y lecturas.</div>
        </div>
        <button type="button" class="edu-btn edu-btn-navy edu-btn-sm" onclick="eduModAgregar()">＋ Nuevo Módulo</button>
      </div>
      ${modulosHtml}
      <div style="display:flex; justify-content:space-between; margin-top:20px;">
        <button type="button" class="edu-btn edu-btn-ghost" onclick="eduAdminStep(1)">← Anterior</button>
        <button type="button" class="edu-btn edu-btn-navy" onclick="eduAdminStep(3)">Siguiente: Evaluación →</button>
      </div>`;
  }

  function renderLeccionEditor(mi, li, l, total) {
    const info = TIPOS_LECCION[l.tipo] || TIPOS_LECCION.LECTURA;
    const upId = `edu-up-${mi}-${li}`;

    let campoContenido = '';
    if (l.tipo === 'VIDEO_URL') {
      campoContenido = `
        <div class="edu-field full">
          <label>Enlace del video (YouTube, Vimeo o Google Drive)</label>
          <input type="url" value="${esc(l.contenido_url || '')}" oninput="eduLecSet(${mi}, ${li}, 'contenido_url', this.value)" placeholder="https://www.youtube.com/watch?v=... o https://drive.google.com/file/d/.../view">
          <span class="edu-help">Se convertirá automáticamente en reproductor embebido para el colaborador.</span>
        </div>`;
    } else if (l.tipo === 'VIDEO_ARCHIVO') {
      campoContenido = `
        <div class="edu-field full">
          <label>Video propio (.mp4 / .webm) alojado en Logyser Cloud</label>
          <div class="edu-upload-bar">
            <input type="url" style="flex:1; min-width:200px;" value="${esc(l.contenido_url || '')}" oninput="eduLecSet(${mi}, ${li}, 'contenido_url', this.value)" placeholder="Sube un archivo MP4/WebM (recomendado 720p, máx ${st.catalogos.tamanoMaxArchivoMB} MB)">
            <label class="edu-btn edu-btn-primary edu-btn-sm" style="margin:0;">
              📹 Subir Video
              <input type="file" accept="video/mp4,video/webm,video/ogg" style="display:none;" onchange="eduSubirMaterial(${mi}, ${li}, this, '${upId}')">
            </label>
          </div>
          <div id="${upId}" style="display:none;"><div class="edu-upload-progress"><div style="width:0%"></div></div><span class="edu-help">Subiendo...</span></div>
          ${l.archivo_nombre ? `<span class="edu-help">✅ Archivo actual: <strong>${esc(l.archivo_nombre)}</strong></span>` : ''}
        </div>`;
    } else if (l.tipo === 'PRESENTACION') {
      campoContenido = `
        <div class="edu-field full">
          <label>Presentación (PowerPoint .ppt/.pptx, Google Slides, Canva o PDF de diapositivas)</label>
          <div class="edu-upload-bar">
            <input type="url" style="flex:1; min-width:200px;" value="${esc(l.contenido_url || '')}" oninput="eduLecSet(${mi}, ${li}, 'contenido_url', this.value)" placeholder="Sube un archivo PowerPoint (.ppt/.pptx) o PDF, o pega enlace de Google Slides / Canva">
            <label class="edu-btn edu-btn-primary edu-btn-sm" style="margin:0;">
              📊 Subir PPT / PDF
              <input type="file" accept=".ppt,.pptx,.pdf,application/pdf,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation" style="display:none;" onchange="eduSubirMaterial(${mi}, ${li}, this, '${upId}')">
            </label>
          </div>
          <div id="${upId}" style="display:none;"><div class="edu-upload-progress"><div style="width:0%"></div></div><span class="edu-help">Subiendo...</span></div>
          ${l.archivo_nombre ? `<span class="edu-help">✅ Archivo actual: <strong>${esc(l.archivo_nombre)}</strong></span>` : ''}
          <span class="edu-help">Soporta archivos PowerPoint (.ppt / .pptx) con visor interactivo automático, archivos PDF y enlaces compartidos de Google Slides o Canva.</span>
        </div>`;
    } else if (l.tipo === 'PDF') {
      campoContenido = `
        <div class="edu-field full">
          <label>Documento PDF (subida directa o enlace Google Drive)</label>
          <div class="edu-upload-bar">
            <input type="url" style="flex:1; min-width:200px;" value="${esc(l.contenido_url || '')}" oninput="eduLecSet(${mi}, ${li}, 'contenido_url', this.value)" placeholder="Sube un PDF desde tu PC o pega un enlace...">
            <label class="edu-btn edu-btn-primary edu-btn-sm" style="margin:0;">
              📄 Subir PDF
              <input type="file" accept="application/pdf" style="display:none;" onchange="eduSubirMaterial(${mi}, ${li}, this, '${upId}')">
            </label>
          </div>
          <div id="${upId}" style="display:none;"><div class="edu-upload-progress"><div style="width:0%"></div></div><span class="edu-help">Subiendo...</span></div>
          ${l.archivo_nombre ? `<span class="edu-help">✅ Archivo actual: <strong>${esc(l.archivo_nombre)}</strong></span>` : ''}
        </div>`;
    } else if (l.tipo === 'ENLACE') {
      campoContenido = `
        <div class="edu-field full">
          <label>URL del recurso externo</label>
          <input type="url" value="${esc(l.contenido_url || '')}" oninput="eduLecSet(${mi}, ${li}, 'contenido_url', this.value)" placeholder="https://...">
        </div>`;
    } else {
      campoContenido = `
        <div class="edu-field full">
          <label>Contenido de lectura didáctica</label>
          <textarea rows="4" oninput="eduLecSet(${mi}, ${li}, 'contenido_html', this.value)" placeholder="Escribe aquí el contenido formativo, políticas, pasos clave o instrucciones...">${esc(l.contenido_html || '')}</textarea>
        </div>`;
    }

    return `
      <div class="edu-lec-editor">
        <div class="edu-lec-editor-hd">
          <span class="edu-badge edu-badge-cat">${info.ico} ${info.label}</span>
          <input type="text" style="flex:1; min-width:180px; padding:6px 10px; border-radius:8px; border:1px solid var(--border); background:var(--bg); color:var(--text); font-weight:700; font-size:0.86rem;" value="${esc(l.titulo)}" oninput="eduLecSet(${mi}, ${li}, 'titulo', this.value)" placeholder="Título de la lección">
          <input type="number" min="1" max="300" style="width:78px; padding:6px 8px; border-radius:8px; border:1px solid var(--border); background:var(--bg); color:var(--text); font-size:0.82rem;" value="${esc(l.duracion_minutos)}" oninput="eduLecSet(${mi}, ${li}, 'duracion_minutos', this.value)" title="Duración estimada en minutos">
          <span style="font-size:0.75rem; color:var(--text-muted);">min</span>
          <button type="button" class="edu-btn edu-btn-ghost edu-btn-sm" onclick="eduLecMover(${mi}, ${li}, -1)" ${li === 0 ? 'disabled' : ''}>↑</button>
          <button type="button" class="edu-btn edu-btn-ghost edu-btn-sm" onclick="eduLecMover(${mi}, ${li}, 1)" ${li === total - 1 ? 'disabled' : ''}>↓</button>
          <button type="button" class="edu-btn edu-btn-danger edu-btn-sm" onclick="eduLecEliminar(${mi}, ${li})">✕</button>
        </div>
        <div class="edu-form-grid">${campoContenido}</div>
      </div>`;
  }

  function renderStepEvaluacion(d) {
    const exigeEvalPorFormato = !!(d.emite_certificado && d.formato_documento === 'EVALUACION');
    return `
      <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:12px; margin-bottom:16px;">
        <label style="display:inline-flex; align-items:center; gap:8px; cursor:${exigeEvalPorFormato ? 'not-allowed' : 'pointer'}; font-weight:700;">
          <input type="checkbox" ${d.requiere_evaluacion ? 'checked' : ''} ${exigeEvalPorFormato ? 'disabled' : ''} onchange="eduDraftSet('requiere_evaluacion', this.checked, true)" style="width:auto;">
          <span>Requiere aprobar evaluación final para completar el curso y emitir el documento</span>
        </label>
        ${d.requiere_evaluacion ? `<button type="button" class="edu-btn edu-btn-navy edu-btn-sm" onclick="eduPregAgregar()">＋ Agregar Pregunta</button>` : ''}
      </div>
      ${exigeEvalPorFormato ? `
        <div class="edu-modal-alert ok" style="margin-bottom:14px;">
          📋 Este curso usa el formato <strong>Documento de Evaluación de Capacitación</strong> (Paso 4), por lo que la evaluación es obligatoria y requiere al menos <strong>1 pregunta</strong> para publicar.
        </div>` : ''}

      ${d.requiere_evaluacion ? `
        <div class="edu-form-grid" style="margin-bottom:18px;">
          <div class="edu-field">
            <label>Nota mínima aprobatoria (%)</label>
            <input type="number" min="10" max="100" value="${esc(d.nota_minima)}" oninput="eduDraftSet('nota_minima', this.value)">
          </div>
          <div class="edu-field">
            <label>Intentos máximos (0 = ilimitados)</label>
            <input type="number" min="0" max="20" value="${esc(d.intentos_maximos)}" oninput="eduDraftSet('intentos_maximos', this.value)">
          </div>
        </div>

        ${d.preguntas.map((p, pi) => `
          <div class="edu-quiz-q">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:8px;">
              <strong>Pregunta ${pi + 1}</strong>
              <button type="button" class="edu-btn edu-btn-danger edu-btn-sm" onclick="eduPregEliminar(${pi})">🗑️ Quitar</button>
            </div>
            <div class="edu-field" style="margin-bottom:10px;">
              <input type="text" value="${esc(p.enunciado)}" oninput="eduPregSet(${pi}, 'enunciado', this.value)" placeholder="Escribe el enunciado de la pregunta...">
            </div>
            <div style="font-size:0.78rem; color:var(--text-muted); margin-bottom:6px;">Opciones (marca con el círculo la respuesta correcta):</div>
            ${p.opciones.map((opt, oi) => `
              <div style="display:flex; align-items:center; gap:8px; margin-bottom:6px;">
                <input type="radio" name="edu_correct_${pi}" ${Number(p.respuesta_correcta) === oi ? 'checked' : ''} onchange="eduPregSet(${pi}, 'respuesta_correcta', ${oi})" style="width:auto;" title="Marcar como respuesta correcta">
                <input type="text" value="${esc(opt)}" oninput="eduPregOptSet(${pi}, ${oi}, this.value)" placeholder="Opción ${oi + 1}" style="flex:1; padding:7px 10px; border-radius:8px; border:1px solid var(--border); background:var(--card-bg); color:var(--text);">
                ${p.opciones.length > 2 ? `<button type="button" class="edu-btn edu-btn-ghost edu-btn-sm" onclick="eduPregOptEliminar(${pi}, ${oi})">✕</button>` : ''}
              </div>
            `).join('')}
            <div style="display:flex; gap:8px; margin-top:8px; flex-wrap:wrap; align-items:center;">
              ${p.opciones.length < 5 ? `<button type="button" class="edu-btn edu-btn-ghost edu-btn-sm" onclick="eduPregOptAgregar(${pi})">＋ Agregar opción</button>` : ''}
              <input type="text" value="${esc(p.retroalimentacion || '')}" oninput="eduPregSet(${pi}, 'retroalimentacion', this.value)" placeholder="Retroalimentación opcional al responder..." style="flex:1; min-width:220px; padding:7px 10px; border-radius:8px; border:1px solid var(--border); background:var(--card-bg); color:var(--text); font-size:0.82rem;">
            </div>
          </div>
        `).join('') || '<div class="edu-empty" style="padding:28px;">No hay preguntas aún. Haz clic en <strong>＋ Agregar Pregunta</strong>.</div>'}
      ` : '<div class="edu-empty" style="padding:28px;">Sin evaluación: el curso se completará automáticamente cuando el trabajador marque en verde todas las lecciones.</div>'}

      <div style="display:flex; justify-content:space-between; margin-top:20px;">
        <button type="button" class="edu-btn edu-btn-ghost" onclick="eduAdminStep(2)">← Anterior</button>
        <button type="button" class="edu-btn edu-btn-navy" onclick="eduAdminStep(4)">Siguiente: Documento / Certificado →</button>
      </div>`;
  }

  function renderStepCertificado(d) {
    const nombreResp = limpiarNombre(d.responsable_nombre || '');
    const formato = String(d.formato_documento || 'CERTIFICADO').toUpperCase() === 'EVALUACION'
      ? 'EVALUACION'
      : 'CERTIFICADO';
    const esEval = formato === 'EVALUACION';
    const esSst = norm(d.area_propietaria) === 'sst';
    const pregValidas = (d.preguntas || []).filter((p) => {
      const en = String(p.enunciado || '').trim();
      const ops = Array.isArray(p.opciones) ? p.opciones.map((o) => String(o || '').trim()).filter(Boolean) : [];
      return en && ops.length >= 2;
    }).length;

    return `
      <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:12px; margin-bottom:16px;">
        <label style="display:inline-flex; align-items:center; gap:8px; cursor:pointer; font-weight:700;">
          <input type="checkbox" ${d.emite_certificado ? 'checked' : ''} onchange="eduDraftSet('emite_certificado', this.checked, true)" style="width:auto;">
          <span>Emitir documento PDF oficial al aprobar y guardarlo en el expediente del trabajador</span>
        </label>
        ${d.emite_certificado ? `<button type="button" class="edu-btn edu-btn-navy edu-btn-sm" onclick="eduPreviewCertificado()">${esEval ? '📋 Previsualizar Evaluación PDF' : '🏅 Previsualizar Certificado PDF'}</button>` : ''}
      </div>

      ${d.emite_certificado ? `
        <div style="font-size:0.82rem; font-weight:700; color:var(--text); margin-bottom:8px;">Selecciona el diseño del documento a emitir (elige una sola opción):</div>
        <div class="edu-format-grid">
          <button type="button" class="edu-format-card ${!esEval ? 'active' : ''}" onclick="eduSeleccionarFormatoDoc('CERTIFICADO')">
            <div class="edu-format-card-top">
              <span class="edu-format-card-title">🏅 Certificado Corporativo</span>
              <span class="edu-format-card-check">✓</span>
            </div>
            <div class="edu-format-card-desc">
              Diploma horizontal institucional por defecto. Incluye nombre del colaborador, duración, calificación (si aplica) y firmas del Director de Talento Humano y el Responsable del curso.
            </div>
            <div class="edu-format-tags">
              <span class="edu-format-tag">Horizontal A4</span>
              <span class="edu-format-tag">Emisión inmediata</span>
            </div>
          </button>

          <button type="button" class="edu-format-card ${esEval ? 'active' : ''}" onclick="eduSeleccionarFormatoDoc('EVALUACION')">
            <div class="edu-format-card-top">
              <span class="edu-format-card-title">📋 Documento de Evaluación de Capacitación</span>
              <span class="edu-format-card-check">✓</span>
            </div>
            <div class="edu-format-card-desc">
              Formato vertical estilo Capacitación SST. Muestra todas las preguntas, la respuesta marcada, la respuesta correcta, el puntaje y la firma digital del colaborador al aprobar.
            </div>
            <div class="edu-format-tags">
              <span class="edu-format-tag">Vertical A4</span>
              <span class="edu-format-tag">Requiere evaluación (≥ 1 preg.)</span>
              <span class="edu-format-tag">Firma del trabajador</span>
            </div>
          </button>
        </div>

        ${esEval ? `
          <div class="edu-cert-banner" style="text-align:left; margin-bottom:16px;">
            <div style="font-weight:800; color:var(--primary); margin-bottom:4px;">📋 Detalles del Documento de Evaluación</div>
            <div style="font-size:0.84rem; color:var(--text); line-height:1.5;">
              • <strong>Encabezado y declaración dinámicos:</strong> se generará como <strong>${esSst ? 'EVALUACIÓN DE CAPACITACIÓN SST' : `EVALUACIÓN DE CAPACITACIÓN · Área ${esc(d.area_propietaria || 'Talento Humano')}`}</strong>.<br>
              • <strong>Solo al aprobar:</strong> el PDF se emite únicamente cuando el trabajador supera la nota mínima (${esc(d.nota_minima)}%).<br>
              • <strong>Firma del colaborador:</strong> al aprobar, el colaborador confirma su firma registrada con un clic (o la dibuja si aún no tiene) y se genera el PDF oficial en su expediente.
            </div>
          </div>
          ${pregValidas === 0 ? `
            <div class="edu-modal-alert warn" style="margin-bottom:16px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
              <span>⚠️ Este formato requiere <strong>al menos 1 pregunta válida</strong> en la evaluación para poder publicar el curso.</span>
              <button type="button" class="edu-btn edu-btn-primary edu-btn-sm" onclick="eduAdminStep(3)">📝 Ir al Paso 3: Evaluación</button>
            </div>` : ''}
        ` : `
          <div class="edu-cert-banner" style="text-align:left; margin-bottom:16px;">
            <div style="font-weight:800; color:var(--primary); margin-bottom:4px;">🏛️ Respaldo de firmas en el certificado</div>
            <div style="font-size:0.84rem; color:var(--text);">
              Cada certificado emitido lleva automáticamente la <strong>firma digital registrada del Director de Talento Humano</strong> junto con los datos y firma registrada (si existe) del <strong>Responsable del curso</strong>.
            </div>
          </div>
        `}

        <div class="edu-form-grid">
          <div class="edu-field">
            <label>Nombre del responsable del curso</label>
            <input type="text" value="${esc(nombreResp)}" readonly disabled style="opacity:0.85; cursor:not-allowed;">
            <span class="edu-help">Se toma automáticamente del usuario responsable (no editable).</span>
          </div>
          <div class="edu-field">
            <label>Cargo del responsable</label>
            <input type="text" value="${esc(d.responsable_cargo || '')}" oninput="eduDraftSet('responsable_cargo', this.value)" placeholder="Ej: Coordinador de Calidad / Líder SST">
          </div>
        </div>
      ` : ''}

      <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:10px; margin-top:24px; padding-top:16px; border-top:1px solid var(--border);">
        <button type="button" class="edu-btn edu-btn-ghost" onclick="eduAdminStep(3)">← Anterior</button>
        <div style="display:flex; gap:10px;">
          <button type="button" class="edu-btn edu-btn-ghost" onclick="eduAdminGuardar('BORRADOR')" ${st.guardando ? 'disabled' : ''}>💾 Guardar como Borrador</button>
          <button type="button" class="edu-btn edu-btn-success" onclick="eduAdminGuardar('PUBLICADO')" ${st.guardando ? 'disabled' : ''}>🚀 Guardar y Publicar Curso</button>
        </div>
      </div>`;
  }

  // ── Vista 3: Seguimiento y Certificados ───────────────────────────────────
  function renderSeguimiento() {
    const seg = st.seguimiento || { kpis: { total: 0, completados: 0, enProgreso: 0, pendientes: 0, certificados: 0, cumplimientoPct: 0 }, filas: [] };
    const k = seg.kpis;
    const esSuper = st.catalogos.esSuperAdmin;

    const kpis = `
      <div class="edu-kpi-grid">
        <div class="edu-kpi-card">
          <div><div class="edu-kpi-label">Cumplimiento Global</div><div class="edu-kpi-val">${k.cumplimientoPct}%</div></div>
          <div class="edu-kpi-ico ok">📈</div>
        </div>
        <div class="edu-kpi-card">
          <div><div class="edu-kpi-label">Completados</div><div class="edu-kpi-val">${k.completados}</div></div>
          <div class="edu-kpi-ico ok">✅</div>
        </div>
        <div class="edu-kpi-card">
          <div><div class="edu-kpi-label">En Progreso</div><div class="edu-kpi-val">${k.enProgreso}</div></div>
          <div class="edu-kpi-ico info">⏳</div>
        </div>
        <div class="edu-kpi-card">
          <div><div class="edu-kpi-label">Certificados Emitidos</div><div class="edu-kpi-val">${k.certificados}</div></div>
          <div class="edu-kpi-ico">🏅</div>
        </div>
      </div>`;

    const toolbar = `
      <div class="edu-toolbar">
        <input type="search" placeholder="🔍 Buscar por cédula, nombre o curso..." value="${esc(st.filtrosSeg.q)}" oninput="eduSegFiltro('q', this.value)">
        ${esSuper ? `
          <select onchange="eduSegFiltro('area', this.value)">
            <option value="todas">Todas las áreas</option>
            ${st.catalogos.areasDisponibles.map((a) => `<option value="${esc(a)}" ${st.filtrosSeg.area === a ? 'selected' : ''}>${esc(a)}</option>`).join('')}
          </select>` : ''}
        <select onchange="eduSegFiltro('cursoId', this.value)">
          <option value="">Todos los cursos</option>
          ${st.cursos.map((c) => `<option value="${c.id}" ${String(st.filtrosSeg.cursoId) === String(c.id) ? 'selected' : ''}>${esc(c.titulo)}</option>`).join('')}
        </select>
        <select onchange="eduSegFiltro('estado', this.value)">
          <option value="todos" ${st.filtrosSeg.estado === 'todos' ? 'selected' : ''}>Todos los estados</option>
          <option value="COMPLETADO" ${st.filtrosSeg.estado === 'COMPLETADO' ? 'selected' : ''}>Completados</option>
          <option value="EN_PROGRESO" ${st.filtrosSeg.estado === 'EN_PROGRESO' ? 'selected' : ''}>En progreso</option>
          <option value="PENDIENTE" ${st.filtrosSeg.estado === 'PENDIENTE' ? 'selected' : ''}>Pendientes</option>
          <option value="REPROBADO" ${st.filtrosSeg.estado === 'REPROBADO' ? 'selected' : ''}>Reprobados</option>
        </select>
        <button type="button" class="edu-btn edu-btn-success edu-btn-sm" onclick="eduSegExcel()">📥 Descargar Excel</button>
      </div>`;

    if (!seg.filas.length) {
      return kpis + toolbar + `<div class="edu-empty">Aún no hay colaboradores registrados en seguimiento con estos filtros.</div>`;
    }

    const rowsHtml = seg.filas.map((f) => {
      const estColor = f.estado === 'COMPLETADO' ? '#16a34a' : f.estado === 'EN_PROGRESO' ? '#2563eb' : f.estado === 'REPROBADO' ? '#dc2626' : '#d97706';
      return `
        <tr>
          <td><strong>${esc(f.trabajador_nombre || f.identificacion)}</strong><div style="font-size:0.75rem; color:var(--text-muted);">C.C. ${esc(f.identificacion)} · ${esc(f.cargo || '—')}</div></td>
          <td>${esc(f.operacion || '—')}<div style="font-size:0.74rem; color:var(--text-muted);">${esc(f.regional || '')}</div></td>
          <td><strong>${esc(f.curso_titulo)}</strong><div style="font-size:0.74rem; color:var(--text-muted);">${esc(f.area_propietaria)} · ${esc(f.curso_categoria)}</div></td>
          <td><span style="font-weight:700; color:${estColor};">● ${esc(f.estado)}</span></td>
          <td style="min-width:110px;">
            <div style="font-size:0.75rem; font-weight:700; margin-bottom:3px;">${f.progreso_pct}% (${f.lecciones_completadas}/${f.total_lecciones})</div>
            <div class="edu-progress-track"><div class="edu-progress-fill ${f.estado === 'COMPLETADO' ? 'done' : ''}" style="width:${f.progreso_pct}%"></div></div>
          </td>
          <td>${f.mejor_puntaje !== null && f.mejor_puntaje !== undefined ? `<strong>${Math.round(Number(f.mejor_puntaje))}%</strong>` : '—'}</td>
          <td>${f.certificado_url ? `<a href="${esc(f.certificado_url)}" target="_blank" rel="noopener" class="edu-btn edu-btn-success edu-btn-sm">🏅 PDF</a>` : '<span style="color:var(--text-muted);">—</span>'}</td>
        </tr>`;
    }).join('');

    return kpis + toolbar + `
      <div class="edu-table-wrap">
        <table class="edu-table">
          <thead>
            <tr>
              <th>Colaborador</th>
              <th>Operación / Regional</th>
              <th>Curso / Área</th>
              <th>Estado</th>
              <th>Avance</th>
              <th>Nota</th>
              <th>Certificado</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>`;
  }

  // ── Acciones Globales expuestas a window ──────────────────────────────────
  window.inicializarLogyserEducativo = inicializar;

  window.eduAdminSubtab = async (tab) => {
    st.subtab = tab;
    if (tab === 'seguimiento') {
      await cargarSeguimiento().catch((e) => toast(e.message, 'error'));
    } else {
      await cargarCursos().catch((e) => toast(e.message, 'error'));
    }
    render();
  };

  window.eduAdminFiltro = (campo, valor) => {
    st.filtros[campo] = valor;
    clearTimeout(st.timerBuscar);
    st.timerBuscar = setTimeout(async () => {
      await cargarCursos().catch((e) => toast(e.message, 'error'));
      render();
    }, campo === 'q' ? 250 : 0);
  };

  window.eduSegFiltro = (campo, valor) => {
    st.filtrosSeg[campo] = valor;
    clearTimeout(st.timerBuscar);
    st.timerBuscar = setTimeout(async () => {
      await cargarSeguimiento().catch((e) => toast(e.message, 'error'));
      render();
    }, campo === 'q' ? 250 : 0);
  };

  window.eduSegExcel = () => {
    const qs = new URLSearchParams({ usuario: usuarioActual() });
    if (st.filtrosSeg.area && st.filtrosSeg.area !== 'todas') qs.set('area', st.filtrosSeg.area);
    if (st.filtrosSeg.cursoId) qs.set('cursoId', st.filtrosSeg.cursoId);
    if (st.filtrosSeg.estado && st.filtrosSeg.estado !== 'todos') qs.set('estado', st.filtrosSeg.estado);
    if (st.filtrosSeg.q) qs.set('q', st.filtrosSeg.q);
    window.open(`${API}/seguimiento/excel?${qs.toString()}`, '_blank');
  };

  window.eduAdminVerSegCurso = async (cursoId) => {
    st.filtrosSeg.cursoId = String(cursoId);
    st.subtab = 'seguimiento';
    await cargarSeguimiento().catch((e) => toast(e.message, 'error'));
    render();
  };

  window.eduAdminNuevoCurso = () => {
    st.draft = crearBorradorVacio();
    st.vista = 'editor';
    st.editorStep = 1;
    st.audAbierta = false;
    st.audLista = [];
    st.audBusq = '';
    render();
  };

  window.eduAdminEditarCurso = async (id) => {
    try {
      const data = await apiFetch(`/cursos/${id}`);
      const c = data.curso;
      c.responsable_nombre = limpiarNombre(c.responsable_nombre || '');
      c.manualIdentificaciones = (c.asignadosManuales || []).map((a) => a.identificacion);
      st.draft = c;
      st.vista = 'editor';
      st.editorStep = 1;
      st.audAbierta = false;
      st.audLista = [];
      st.audBusq = '';
      render();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  window.eduAdminVolverLista = async () => {
    st.vista = 'lista';
    st.draft = null;
    await cargarCursos().catch(() => {});
    render();
  };

  function validarPasoActualAntesDeAvanzar(destino) {
    const d = st.draft;
    if (!d || destino <= st.editorStep) return true;

    // Validar Paso 1 si sale del paso 1
    if (st.editorStep === 1) {
      if (d.fecha_programacion && st.catalogos?.fechaMaxProgramacion && d.fecha_programacion > st.catalogos.fechaMaxProgramacion) {
        toast(`La fecha de programación no puede ser mayor a ${st.catalogos.diasMaxProgramacion || 15} días desde hoy.`, 'error');
        return false;
      }
      if (d.alcance_tipo === 'MANUAL' && !(d.asignadosManuales && d.asignadosManuales.length > 0)) {
        toast('Debes seleccionar al menos un colaborador en la asignación manual antes de continuar.', 'error');
        return false;
      }
    }

    // Validar Paso 2 (al menos 1 lección agregada obligatoria) al avanzar al paso 3 o 4
    if (destino >= 3) {
      const totalLec = (d.modulos || []).reduce((s, m) => s + (m.lecciones ? m.lecciones.length : 0), 0);
      if (totalLec === 0) {
        toast('Debes agregar al menos una lección o material en Contenido antes de continuar.', 'error');
        st.editorStep = 2;
        render();
        return false;
      }
    }
    return true;
  }

  window.eduAdminStep = (n) => {
    if (!validarPasoActualAntesDeAvanzar(n)) return;
    st.editorStep = n;
    render();
  };

  window.eduDraftSet = (campo, valor, rerender = false) => {
    if (!st.draft) return;
    st.draft[campo] = valor;
    if (rerender) render();
  };

  window.eduSeleccionarFormatoDoc = (formato) => {
    if (!st.draft) return;
    const fmt = String(formato || '').toUpperCase() === 'EVALUACION' ? 'EVALUACION' : 'CERTIFICADO';
    st.draft.formato_documento = fmt;
    if (fmt === 'EVALUACION') {
      st.draft.requiere_evaluacion = true;
    }
    render();
  };

  async function cargarAudienciaPreview() {
    if (!st.draft) return;
    st.audCargando = true;
    render();
    try {
      const data = await apiFetch('/audiencia-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          alcance_tipo: st.draft.alcance_tipo,
          alcance_filtro: st.draft.alcance_filtro,
          manualIdentificaciones: st.draft.manualIdentificaciones || [],
        }),
      });
      st.audLista = data.colaboradores || [];
    } catch (err) {
      toast(err.message, 'error');
      st.audLista = [];
    } finally {
      st.audCargando = false;
      render();
    }
  }

  window.eduToggleAudienciaPreview = () => {
    st.audAbierta = !st.audAbierta;
    if (st.audAbierta) {
      cargarAudienciaPreview();
    } else {
      render();
    }
  };

  window.eduFiltrarAudienciaPreview = (q) => {
    st.audBusq = q;
    const tbody = $('edu-aud-tbody');
    if (tbody) tbody.innerHTML = htmlFilasAudienciaPreview();
  };

  window.eduCambiarAlcance = (tipo) => {
    if (!st.draft) return;
    st.draft.alcance_tipo = tipo;
    if (tipo === 'TODOS') st.draft.generar_registro_participacion = false;
    st.audLista = [];
    if (st.audAbierta && tipo !== 'MANUAL') {
      cargarAudienciaPreview();
    } else {
      render();
    }
  };

  window.eduLimpiarSegmentacion = () => {
    if (!st.draft) return;
    st.draft.alcance_filtro = { gruposNomina: [], regionales: [], cargos: [], operaciones: [] };
    st.busqCargos = '';
    st.busqOps = '';
    if (st.audAbierta) cargarAudienciaPreview();
    else render();
  };

  window.eduToggleFiltro = (clave, val) => {
    const arr = st.draft.alcance_filtro[clave];
    const idx = arr.findIndex((x) => norm(x) === norm(val));
    if (idx >= 0) arr.splice(idx, 1);
    else arr.push(val);

    // Mantener consistencia interactiva entre los 4 bloques: si un filtro seleccionado
    // en otro bloque ya no tiene coincidencias con la nueva combinación, se limpia.
    const fac = calcularFacetasAudiencia(st.draft);
    ['gruposNomina', 'regionales', 'cargos', 'operaciones'].forEach((k) => {
      if (k === clave) return;
      const validos = new Set((fac[k] || []).filter((x) => x.total > 0).map((x) => norm(x.valor)));
      if (validos.size > 0) {
        st.draft.alcance_filtro[k] = st.draft.alcance_filtro[k].filter((x) => validos.has(norm(x)));
      }
    });

    if (st.audAbierta) cargarAudienciaPreview();
    else render();
  };

  window.eduBusqFiltro = (tipo, val) => {
    if (tipo === 'cargos') {
      st.busqCargos = val;
      const box = $('edu-cargos-box');
      if (box) box.innerHTML = htmlPillsCargos(st.draft);
    }
    if (tipo === 'ops') {
      st.busqOps = val;
      const box = $('edu-ops-box');
      if (box) box.innerHTML = htmlPillsOps(st.draft);
    }
  };

  window.eduBuscarManual = (q) => {
    st.busqManual = q;
    clearTimeout(st.timerBuscar);
    const box = $('edu-manual-results');
    if (String(q || '').trim().length < 2) {
      st.resManual = [];
      if (box) box.innerHTML = '';
      return;
    }
    if (box) box.innerHTML = '<div class="edu-help" style="margin-top:6px;">⏳ Buscando colaboradores...</div>';
    st.timerBuscar = setTimeout(async () => {
      try {
        const data = await apiFetch(`/trabajadores?q=${encodeURIComponent(q)}`);
        st.resManual = data.trabajadores || [];
        const boxActual = $('edu-manual-results');
        if (boxActual) boxActual.innerHTML = htmlResultadosManual();
      } catch { /* noop */ }
    }, 260);
  };

  window.eduAgregarManual = (ident, nombre, cargo) => {
    st.draft.asignadosManuales = st.draft.asignadosManuales || [];
    if (!st.draft.asignadosManuales.some((a) => a.identificacion === ident)) {
      st.draft.asignadosManuales.push({ identificacion: ident, trabajador_nombre: nombre, cargo });
    }
    st.draft.manualIdentificaciones = st.draft.asignadosManuales.map((a) => a.identificacion);
    render();
  };

  window.eduQuitarManual = (ident) => {
    st.draft.asignadosManuales = (st.draft.asignadosManuales || []).filter((a) => a.identificacion !== ident);
    st.draft.manualIdentificaciones = st.draft.asignadosManuales.map((a) => a.identificacion);
    render();
  };

  // Módulos y lecciones
  window.eduModAgregar = () => {
    st.draft.modulos.push({ id: null, titulo: `Módulo ${st.draft.modulos.length + 1}`, descripcion: '', lecciones: [] });
    render();
  };
  window.eduModSet = (mi, k, v) => { st.draft.modulos[mi][k] = v; };
  window.eduModMover = (mi, dir) => {
    const arr = st.draft.modulos;
    const ni = mi + dir;
    if (ni < 0 || ni >= arr.length) return;
    [arr[mi], arr[ni]] = [arr[ni], arr[mi]];
    render();
  };
  window.eduModEliminar = (mi) => {
    if (!confirm('¿Eliminar este módulo y todas sus lecciones?')) return;
    st.draft.modulos.splice(mi, 1);
    render();
  };

  window.eduLecAgregar = (mi, tipo) => {
    const info = TIPOS_LECCION[tipo] || TIPOS_LECCION.LECTURA;
    st.draft.modulos[mi].lecciones.push({
      id: null,
      titulo: `Nueva lección (${info.label.split(' ')[0]})`,
      tipo,
      contenido_url: '',
      contenido_html: '',
      archivo_nombre: '',
      duracion_minutos: tipo.startsWith('VIDEO') ? 10 : 5,
      obligatoria: true,
    });
    render();
  };
  window.eduLecSet = (mi, li, k, v) => { st.draft.modulos[mi].lecciones[li][k] = v; };
  window.eduLecMover = (mi, li, dir) => {
    const arr = st.draft.modulos[mi].lecciones;
    const ni = li + dir;
    if (ni < 0 || ni >= arr.length) return;
    [arr[li], arr[ni]] = [arr[ni], arr[li]];
    render();
  };
  window.eduLecEliminar = (mi, li) => {
    st.draft.modulos[mi].lecciones.splice(li, 1);
    render();
  };

  // Subida de portada y materiales (con barra de progreso real)
  window.eduSubirPortada = async (input) => {
    const file = input.files && input.files[0];
    if (!file) return;
    try {
      toast('Subiendo portada...', 'info');
      const data = await subirArchivoInteligente(file, st.draft.id);
      st.draft.portada_url = data.url;
      toast('Portada subida correctamente', 'success');
      render();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      input.value = '';
    }
  };

  window.eduSubirMaterial = async (mi, li, input, progId) => {
    const file = input.files && input.files[0];
    if (!file) return;
    const box = $(progId);
    if (box) {
      box.style.display = 'block';
      box.querySelector('.edu-help').textContent = `Subiendo ${file.name} (0%)...`;
    }
    try {
      const data = await subirArchivoInteligente(file, st.draft.id, (pct) => {
        if (box) {
          box.querySelector('.edu-upload-progress > div').style.width = `${pct}%`;
          box.querySelector('.edu-help').textContent = `Subiendo ${file.name} (${pct}%)...`;
        }
      });
      st.draft.modulos[mi].lecciones[li].contenido_url = data.url;
      st.draft.modulos[mi].lecciones[li].archivo_nombre = data.nombre || file.name;
      toast(`Archivo "${file.name}" cargado con éxito`, 'success');
      render();
    } catch (err) {
      toast(err.message, 'error');
      if (box) box.style.display = 'none';
    } finally {
      input.value = '';
    }
  };

  // Preguntas (Quiz)
  window.eduPregAgregar = () => {
    st.draft.preguntas.push({ enunciado: '', opciones: ['', '', ''], respuesta_correcta: 0, retroalimentacion: '' });
    render();
  };
  window.eduPregEliminar = (pi) => { st.draft.preguntas.splice(pi, 1); render(); };
  window.eduPregSet = (pi, k, v) => { st.draft.preguntas[pi][k] = v; };
  window.eduPregOptSet = (pi, oi, v) => { st.draft.preguntas[pi].opciones[oi] = v; };
  window.eduPregOptAgregar = (pi) => { st.draft.preguntas[pi].opciones.push(''); render(); };
  window.eduPregOptEliminar = (pi, oi) => {
    const p = st.draft.preguntas[pi];
    p.opciones.splice(oi, 1);
    if (p.respuesta_correcta >= p.opciones.length) p.respuesta_correcta = 0;
    render();
  };

  // Guardar, publicar, duplicar, eliminar, vista previa certificado
  window.eduAdminGuardar = async (estadoDestino) => {
    if (!st.draft || st.guardando) return;
    if (!String(st.draft.titulo || '').trim()) {
      toast('Escribe el título del curso antes de guardar.', 'error');
      st.editorStep = 1;
      render();
      return;
    }
    if (st.draft.fecha_programacion && st.catalogos?.fechaMaxProgramacion && st.draft.fecha_programacion > st.catalogos.fechaMaxProgramacion) {
      toast(`La fecha de programación no puede superar ${st.catalogos.diasMaxProgramacion || 15} días a partir de hoy.`, 'error');
      st.editorStep = 1;
      render();
      return;
    }
    if (st.draft.alcance_tipo === 'MANUAL' && !(st.draft.asignadosManuales && st.draft.asignadosManuales.length > 0)) {
      toast('Debes seleccionar al menos un colaborador cuando el público objetivo es manual.', 'error');
      st.editorStep = 1;
      render();
      return;
    }
    if (estadoDestino === 'PUBLICADO') {
      const totalLec = st.draft.modulos.reduce((s, m) => s + m.lecciones.length, 0);
      if (totalLec === 0) {
        toast('Agrega al menos una lección o material antes de publicar.', 'error');
        st.editorStep = 2;
        render();
        return;
      }
      const pregValidas = (st.draft.preguntas || []).filter((p) => {
        const en = String(p.enunciado || '').trim();
        const ops = Array.isArray(p.opciones) ? p.opciones.map((o) => String(o || '').trim()).filter(Boolean) : [];
        return en && ops.length >= 2;
      });
      if (st.draft.emite_certificado && st.draft.formato_documento === 'EVALUACION') {
        st.draft.requiere_evaluacion = true;
        if (pregValidas.length === 0) {
          toast('El formato "Documento de Evaluación de Capacitación" requiere al menos una pregunta válida (enunciado y 2 opciones).', 'error');
          st.editorStep = 3;
          render();
          return;
        }
      } else if (st.draft.requiere_evaluacion && pregValidas.length === 0) {
        toast('Activaste evaluación obligatoria pero no hay preguntas válidas. Agrega preguntas o desactiva la evaluación.', 'error');
        st.editorStep = 3;
        render();
        return;
      }
    }

    st.guardando = true;
    render();
    try {
      const payload = { ...st.draft, estado: estadoDestino || st.draft.estado };
      const esEdicion = !!payload.id;
      const data = await apiFetch(esEdicion ? `/cursos/${payload.id}` : '/cursos', {
        method: esEdicion ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      st.draft = data.curso;
      const pg = data.curso && data.curso.participacionGenerada;
      let msgOk = estadoDestino === 'PUBLICADO' ? '¡Curso guardado y publicado para colaboradores!' : 'Borrador guardado correctamente.';
      if (pg && Array.isArray(pg.creados) && pg.creados.length > 0) {
        const destLbl = pg.moduloDestino === 'sst' ? 'SST › Participación' : 'TalentHub › Registro de participación';
        msgOk += ` Se crearon ${pg.creados.length} borrador(es) en ${destLbl}.`;
      }
      toast(msgOk, 'success');
      await cargarCursos();
      st.vista = 'lista';
      st.draft = null;
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      st.guardando = false;
      render();
    }
  };

  window.eduAdminTogglePublicar = async (id, estadoActual) => {
    const nuevo = estadoActual === 'PUBLICADO' ? 'BORRADOR' : 'PUBLICADO';
    try {
      const res = await apiFetch(`/cursos/${id}/estado`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ estado: nuevo }),
      });
      const pg = res && res.participacionGenerada;
      let msg = nuevo === 'PUBLICADO' ? 'Curso publicado' : 'Curso pausado (en borrador)';
      if (pg && Array.isArray(pg.creados) && pg.creados.length > 0) {
        const destLbl = pg.moduloDestino === 'sst' ? 'SST › Participación' : 'TalentHub › Registro de participación';
        msg += ` · Se crearon ${pg.creados.length} borrador(es) en ${destLbl}.`;
      }
      toast(msg, 'success');
      await cargarCursos();
      render();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  window.eduAdminDuplicarCurso = async (id) => {
    try {
      await apiFetch(`/cursos/${id}/duplicar`, { method: 'POST' });
      toast('Curso duplicado como borrador', 'success');
      await cargarCursos();
      render();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  window.eduAdminEliminarCurso = async (id, titulo) => {
    if (!confirm(`¿Seguro deseas eliminar el curso "${titulo}"? Se borrará su temario e inscripciones asociadas.`)) return;
    try {
      await apiFetch(`/cursos/${id}`, { method: 'DELETE' });
      toast('Curso eliminado', 'success');
      await cargarCursos();
      render();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  // ── Modal de Notificación por Correo (Lotes BCC) ──────────────────────────
  function renderModalNotificar() {
    const m = st.notifModal;
    if (!m) return '';
    const p = m.preview;

    let bodyHtml = '';
    if (m.cargando && !p) {
      bodyHtml = `<div class="edu-empty" style="padding:28px;">⏳ Calculando destinatarios y cupo disponible...</div>`;
    } else if (m.error && !p) {
      bodyHtml = `<div class="edu-modal-alert danger">❌ ${esc(m.error)}</div>`;
    } else if (p) {
      const tiempoTxt = p.duracionEstimadaSeg >= 60
        ? `~${Math.ceil(p.duracionEstimadaSeg / 60)} min`
        : `~${Math.max(1, p.duracionEstimadaSeg)} seg`;
      const histHtml = (p.historial && p.historial.length) ? `
        <div>
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
            <strong style="font-size:0.82rem;">📋 Últimos envíos de este curso</strong>
            <button type="button" class="edu-btn edu-btn-ghost edu-btn-sm" onclick="eduNotifRefrescar()">↻ Actualizar</button>
          </div>
          <div class="edu-table-wrap" style="max-height:175px; overflow-y:auto;">
            <table class="edu-table" style="font-size:0.78rem;">
              <thead>
                <tr><th>Fecha</th><th>Estado</th><th>Correos</th><th>Lotes</th><th>Enviado por</th></tr>
              </thead>
              <tbody>
                ${p.historial.map((h) => {
                  const col = h.estado === 'COMPLETADO' ? '#16a34a' : h.estado === 'ENVIANDO' ? '#2563eb' : h.estado === 'PARCIAL' ? '#d97706' : '#dc2626';
                  return `
                    <tr>
                      <td>${esc(h.fecha_inicio)}</td>
                      <td><strong style="color:${col};">● ${esc(h.estado)}</strong></td>
                      <td>${h.destinatarios_enviados} / ${h.total_con_correo}</td>
                      <td>${h.lotes_enviados} / ${h.total_lotes}${h.lotes_fallidos ? ` (${h.lotes_fallidos} err)` : ''}</td>
                      <td>${esc(h.enviado_por)}</td>
                    </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>` : '';

      bodyHtml = `
        <div>
          <div style="font-size:0.78rem; color:var(--text-muted); margin-bottom:6px;">¿A quiénes deseas notificar?</div>
          <div class="edu-chips">
            <button type="button" class="edu-chip ${m.alcance === 'PENDIENTES' ? 'active' : ''}" onclick="eduNotifCambiarAlcance('PENDIENTES')" ${m.cargando || m.enviando ? 'disabled' : ''}>
              ⏳ Solo pendientes (${Math.max(0, p.totalAudienciaCompleta - p.yaCompletaron)})
            </button>
            <button type="button" class="edu-chip ${m.alcance === 'TODOS_OBJETIVO' ? 'active' : ''}" onclick="eduNotifCambiarAlcance('TODOS_OBJETIVO')" ${m.cargando || m.enviando ? 'disabled' : ''}>
              👥 Todo el público objetivo (${p.totalAudienciaCompleta})
            </button>
          </div>
        </div>

        <div class="edu-modal-stats">
          <div class="edu-modal-stat">
            <div class="edu-modal-stat-lbl">Correos a notificar</div>
            <div class="edu-modal-stat-val" style="color:var(--accent);">${p.totalConCorreo}</div>
            <div class="edu-help">${p.totalSinCorreo ? `${p.totalSinCorreo} sin correo registrado` : 'Todos tienen correo válido'}</div>
          </div>
          <div class="edu-modal-stat">
            <div class="edu-modal-stat-lbl">Envío en lotes BCC</div>
            <div class="edu-modal-stat-val">${p.totalLotes} ${p.totalLotes === 1 ? 'lote' : 'lotes'}</div>
            <div class="edu-help">De ${p.tamanoLote} correos · ${tiempoTxt} en 2° plano</div>
          </div>
          <div class="edu-modal-stat">
            <div class="edu-modal-stat-lbl">Cupo diario hoy</div>
            <div class="edu-modal-stat-val">${p.cupoDisponible}</div>
            <div class="edu-help">Usados: ${p.usadosHoy} / ${p.limiteDiario}</div>
          </div>
        </div>

        <div class="edu-modal-alert ok">
          🔗 El correo incluirá el botón de ingreso directo a <strong>${esc(p.urlPortalEmpleado.replace(/^https?:\/\//, ''))}</strong> para que cada colaborador ingrese con su cédula en la pestaña <strong>Capacitaciones</strong>. Al terminar recibirás <strong>1 único correo constancia</strong> con el resumen del envío.
        </div>

        ${p.fechaProgramacionFutura ? `
          <div class="edu-modal-alert warn">
            ⚠️ Este curso está programado para habilitarse el <strong>${fechaCorta(p.curso.fecha_programacion)}</strong>. Si notificas hoy, el correo indicará esa fecha de disponibilidad.
          </div>` : ''}

        ${p.motivoBloqueo ? `
          <div class="edu-modal-alert ${p.enviandoActualmente ? 'warn' : 'danger'}">
            ${p.enviandoActualmente ? '⏳' : '🚫'} ${esc(p.motivoBloqueo)}
          </div>` : ''}

        ${p.puedeEnviar ? `
          <div class="edu-field">
            <label>Nota adicional del responsable (opcional, aparece destacada en el correo)</label>
            <textarea rows="2" maxlength="500" placeholder="Ej: Plazo máximo de realización hasta el viernes a las 6:00 p.m." oninput="eduNotifSetNota(this.value)">${esc(m.nota || '')}</textarea>
          </div>` : ''}

        ${histHtml}
      `;
    }

    return `
      <div class="edu-modal-backdrop" onclick="if(event.target===this) eduNotifCerrar()">
        <div class="edu-modal-card" role="dialog" aria-modal="true">
          <div class="edu-modal-hd">
            <div>
              <div style="font-size:0.75rem; opacity:0.85;">📧 Notificar por correo electrónico (Lotes BCC)</div>
              <div style="font-size:1.05rem; font-weight:800; margin-top:2px;">${esc(p?.curso?.titulo || 'Cargando curso...')}</div>
            </div>
            <button type="button" class="edu-btn edu-btn-ghost edu-btn-sm" style="background:rgba(255,255,255,0.14); color:#fff; border-color:rgba(255,255,255,0.25);" onclick="eduNotifCerrar()">✕</button>
          </div>
          <div class="edu-modal-body">${bodyHtml}</div>
          <div class="edu-modal-ft">
            <button type="button" class="edu-btn edu-btn-ghost edu-btn-sm" onclick="eduNotifCerrar()">Cerrar</button>
            ${p && p.puedeEnviar ? `
              <button type="button" class="edu-btn edu-btn-success edu-btn-sm" onclick="eduNotifEnviarAhora()" ${m.enviando || m.cargando ? 'disabled' : ''}>
                ${m.enviando ? '⏳ Iniciando envío...' : `📧 Enviar a ${p.totalConCorreo} colaborador${p.totalConCorreo === 1 ? '' : 'es'}`}
              </button>` : ''}
          </div>
        </div>
      </div>`;
  }

  function detenerPollingNotif() {
    if (st.notifTimer) {
      clearInterval(st.notifTimer);
      st.notifTimer = null;
    }
  }

  async function cargarPreviewNotif(cursoId, alcance, silencioso = false) {
    if (!st.notifModal) return;
    if (!silencioso) {
      st.notifModal.cargando = true;
      st.notifModal.error = null;
      render();
    }
    try {
      const data = await apiFetch(`/cursos/${cursoId}/notificar-preview?alcance=${encodeURIComponent(alcance)}`);
      if (!st.notifModal || st.notifModal.cursoId !== cursoId) return;
      st.notifModal.preview = data.preview;
      st.notifModal.cargando = false;
      st.notifModal.error = null;
      if (data.preview.enviandoActualmente) {
        if (!st.notifTimer) {
          st.notifTimer = setInterval(() => {
            if (st.notifModal) cargarPreviewNotif(st.notifModal.cursoId, st.notifModal.alcance, true);
            else detenerPollingNotif();
          }, 4000);
        }
      } else {
        detenerPollingNotif();
      }
      render();
    } catch (err) {
      if (!st.notifModal) return;
      st.notifModal.cargando = false;
      st.notifModal.error = err.message;
      detenerPollingNotif();
      render();
    }
  }

  window.eduAdminAbrirNotificar = async (cursoId) => {
    detenerPollingNotif();
    st.notifModal = {
      cursoId,
      cargando: true,
      enviando: false,
      alcance: 'PENDIENTES',
      nota: '',
      preview: null,
      error: null,
    };
    render();
    await cargarPreviewNotif(cursoId, 'PENDIENTES');
  };

  window.eduNotifCambiarAlcance = async (alcance) => {
    if (!st.notifModal) return;
    st.notifModal.alcance = alcance;
    await cargarPreviewNotif(st.notifModal.cursoId, alcance);
  };

  window.eduNotifSetNota = (valor) => {
    if (st.notifModal) st.notifModal.nota = valor;
  };

  window.eduNotifRefrescar = async () => {
    if (!st.notifModal) return;
    await cargarPreviewNotif(st.notifModal.cursoId, st.notifModal.alcance);
  };

  window.eduNotifCerrar = () => {
    detenerPollingNotif();
    st.notifModal = null;
    render();
  };

  window.eduNotifEnviarAhora = async () => {
    const m = st.notifModal;
    if (!m || !m.preview || !m.preview.puedeEnviar || m.enviando) return;
    const n = m.preview.totalConCorreo;
    const lotes = m.preview.totalLotes;
    if (!confirm(`¿Confirmas enviar el aviso por correo a ${n} colaborador(es) en ${lotes} lote(s) BCC para el curso "${m.preview.curso.titulo}"?`)) return;

    m.enviando = true;
    render();
    try {
      const res = await apiFetch(`/cursos/${m.cursoId}/notificar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          alcanceEnvio: m.alcance,
          notaAdicional: m.nota || '',
        }),
      });
      toast(`Envío iniciado en segundo plano: ${res.totalConCorreo} correos en ${res.totalLotes} lote(s) BCC.`, 'success');
      m.enviando = false;
      m.nota = '';
      await cargarPreviewNotif(m.cursoId, m.alcance);
    } catch (err) {
      m.enviando = false;
      toast(err.message, 'error');
      render();
    }
  };

  window.eduPreviewCertificado = async () => {
    try {
      const esEval = st.draft && st.draft.formato_documento === 'EVALUACION';
      toast(esEval ? 'Generando vista previa del Documento de Evaluación PDF...' : 'Generando vista previa del Certificado PDF...', 'info');
      const res = await apiFetch('/cursos/preview-certificado', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(st.draft),
        raw: true,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Error generando vista previa');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank');
    } catch (err) {
      toast(err.message, 'error');
    }
  };
})();
