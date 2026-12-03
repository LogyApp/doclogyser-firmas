// Auditoría de cambios — piezas compartidas de pantalla (Auditoria_Cambios).
// La usan la página /auditoria y el botón "🕘 Historial" de cada módulo.
//
// Uso del botón en un módulo:
//   <script src="/js/auditoria-historial.js"></script>
//   AuditoriaUI.prepararBoton(document.getElementById('btn-historial'), {
//     usuario, modulo: 'facturacion', obtener: () => ({ tabla: 'Dynamic_Recibos', registroId, titulo })
//   });
// El botón solo se muestra si el rol tiene permiso para ver ese módulo; el servidor vuelve a validarlo.
(function () {
  'use strict';

  const ACCION = {
    CREAR: { texto: 'Creó', color: 'var(--success, #16a34a)' },
    EDITAR: { texto: 'Editó', color: 'var(--info, #2563eb)' },
    ELIMINAR: { texto: 'Eliminó', color: 'var(--danger, #dc2626)' },
  };

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function valor(v) {
    return v == null || v === '' ? '<span class="aud-vacio">(vacío)</span>' : esc(v);
  }

  function estilos() {
    if (document.getElementById('aud-estilos')) return;
    const css = `
      .aud-evento { border: 1px solid var(--border, #e2e8f0); border-radius: 10px; padding: 12px 14px; margin-bottom: 10px; background: var(--card-bg, #fff); }
      .aud-cab { display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: center; font-size: .85rem; margin-bottom: 8px; }
      .aud-accion { font-weight: 700; padding: 2px 9px; border-radius: 999px; font-size: .74rem; color: #fff; }
      .aud-quien { font-weight: 700; color: var(--text, #1e293b); }
      .aud-meta { color: var(--text-muted, #64748b); font-size: .8rem; }
      .aud-motivo { font-size: .82rem; color: var(--text-muted, #64748b); margin: -2px 0 8px; font-style: italic; }
      .aud-tabla { width: 100%; border-collapse: collapse; font-size: .82rem; table-layout: fixed; }
      .aud-tabla th { text-align: left; color: var(--text-muted, #64748b); font-weight: 600; padding: 4px 6px; border-bottom: 1px solid var(--border, #e2e8f0); }
      .aud-tabla td { padding: 5px 6px; border-bottom: 1px solid var(--border, #e2e8f0); vertical-align: top; word-break: break-word; color: var(--text, #1e293b); }
      .aud-tabla td.aud-antes { color: var(--danger-dark, #b91c1c); }
      .aud-tabla td.aud-despues { color: var(--success-dark, #15803d); }
      .aud-tabla th:first-child, .aud-tabla td:first-child { width: 34%; font-weight: 600; word-break: normal; overflow-wrap: break-word; hyphens: auto; }
      .aud-vacio { color: var(--text-muted, #94a3b8); font-style: italic; }
      .aud-mas { background: none; border: none; color: var(--accent, #F55400); font: inherit; font-size: .8rem; font-weight: 600; cursor: pointer; padding: 4px 0; }
      .aud-overlay { position: fixed; inset: 0; background: var(--overlay, rgba(15,23,42,.55)); z-index: 10000; display: flex; align-items: center; justify-content: center; padding: 16px; }
      .aud-modal { background: var(--bg, #f8fafc); color: var(--text, #1e293b); width: min(820px, 100%); max-height: 90vh; border-radius: 14px; display: flex; flex-direction: column; box-shadow: 0 20px 50px rgba(0,0,0,.25); font-family: inherit; }
      .aud-modal-hd { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 14px 18px; border-bottom: 1px solid var(--border, #e2e8f0); }
      .aud-modal-hd h3 { font-size: 1.05rem; margin: 0; }
      .aud-modal-bd { padding: 14px 18px; overflow-y: auto; }
      .aud-cerrar { background: none; border: none; font-size: 1.4rem; line-height: 1; cursor: pointer; color: var(--text-muted, #64748b); }
      .aud-estado { text-align: center; color: var(--text-muted, #64748b); padding: 24px 8px; font-size: .9rem; }
    `;
    const st = document.createElement('style');
    st.id = 'aud-estilos';
    st.textContent = css;
    document.head.appendChild(st);
  }

  const MAX_CAMPOS_VISIBLES = 8;

  // HTML de un evento: quién, cuándo, qué acción y la tabla Campo / Antes / Después
  function renderEvento(r, { mostrarModulo = false, mostrarTabla = false } = {}) {
    estilos();
    const a = ACCION[r.accion] || { texto: r.accion, color: 'var(--text-muted)' };
    const campos = Object.entries(r.cambios || {});
    const filas = campos.map(([campo, c], i) => `
      <tr${i >= MAX_CAMPOS_VISIBLES ? ' class="aud-oculta" style="display:none"' : ''}>
        <td>${esc(campo)}</td>
        <td class="aud-antes">${valor(c && c.antes)}</td>
        <td class="aud-despues">${valor(c && c.despues)}</td>
      </tr>`).join('');
    const extra = campos.length > MAX_CAMPOS_VISIBLES
      ? `<button type="button" class="aud-mas" onclick="this.closest('.aud-evento').querySelectorAll('.aud-oculta').forEach(f=>f.style.display='');this.remove()">Ver los ${campos.length} campos</button>`
      : '';
    const donde = [mostrarModulo ? r.moduloNombre : '', r.seccion, mostrarTabla ? '' : (r.referencia ? `Ref. ${r.referencia}` : '')]
      .filter(Boolean).map(esc).join(' · ');
    const origen = r.origen && r.origen !== 'APP' ? ` · ${esc(r.origen)}` : '';
    return `
      <div class="aud-evento">
        <div class="aud-cab">
          <span class="aud-accion" style="background:${a.color}">${esc(a.texto)}</span>
          <span class="aud-quien">${esc(r.usuarioNombre)}</span>
          <span class="aud-meta">${esc(r.rol || '')}</span>
          <span class="aud-meta">${esc(r.fecha)}${origen}</span>
          ${donde ? `<span class="aud-meta">${donde}</span>` : ''}
        </div>
        ${r.motivo ? `<div class="aud-motivo">${esc(r.motivo)}</div>` : ''}
        ${campos.length ? `<table class="aud-tabla"><thead><tr><th>Campo</th><th>Antes</th><th>Después</th></tr></thead><tbody>${filas}</tbody></table>${extra}` : ''}
      </div>`;
  }

  async function permisos(usuario) {
    const r = await fetch(`/auditoria/api/permisos?usuario=${encodeURIComponent(usuario)}`);
    if (!r.ok) return { modulos: [], exportar: false };
    return r.json();
  }

  const cachePermisos = {};
  function permisosCache(usuario) {
    if (!cachePermisos[usuario]) cachePermisos[usuario] = permisos(usuario).catch(() => ({ modulos: [] }));
    return cachePermisos[usuario];
  }

  function cerrarModal() {
    const o = document.getElementById('aud-overlay');
    if (o) o.remove();
    document.removeEventListener('keydown', escCerrar);
  }
  function escCerrar(e) { if (e.key === 'Escape') cerrarModal(); }

  // Modal con la línea de tiempo de un registro
  // Por registro ({ tabla, registroId }) o por referencia ({ referencia, modulo }: ej. todo lo de un trabajador)
  async function abrirHistorial({ usuario, tabla, registroId, referencia, modulo, titulo }) {
    estilos();
    cerrarModal();
    const o = document.createElement('div');
    o.id = 'aud-overlay';
    o.className = 'aud-overlay';
    o.innerHTML = `
      <div class="aud-modal" role="dialog" aria-modal="true" aria-label="Historial de cambios">
        <div class="aud-modal-hd"><h3>🕘 Historial de cambios${titulo ? ` — ${esc(titulo)}` : ''}</h3>
          <button type="button" class="aud-cerrar" aria-label="Cerrar">×</button></div>
        <div class="aud-modal-bd"><div class="aud-estado">Cargando…</div></div>
      </div>`;
    o.addEventListener('click', (e) => { if (e.target === o) cerrarModal(); });
    o.querySelector('.aud-cerrar').addEventListener('click', cerrarModal);
    document.addEventListener('keydown', escCerrar);
    document.body.appendChild(o);
    const cuerpo = o.querySelector('.aud-modal-bd');
    try {
      const url = referencia
        ? `/auditoria/api/historial-referencia/${encodeURIComponent(referencia)}?usuario=${encodeURIComponent(usuario)}${modulo ? `&modulo=${encodeURIComponent(modulo)}` : ''}`
        : `/auditoria/api/historial/${encodeURIComponent(tabla)}/${encodeURIComponent(registroId)}?usuario=${encodeURIComponent(usuario)}`;
      const r = await fetch(url);
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'No se pudo cargar el historial.');
      cuerpo.innerHTML = data.registros.length
        ? data.registros.map((x) => renderEvento(x, { mostrarTabla: !!referencia })).join('')
        : '<div class="aud-estado">Todavía no hay cambios registrados para este registro.<br><small>La auditoría registra los cambios desde el 2 de diciembre de 2026.</small></div>';
    } catch (err) {
      cuerpo.innerHTML = `<div class="aud-estado">${esc(err.message)}</div>`;
    }
  }

  // Muestra el botón solo si el rol ve el módulo; al hacer clic abre el historial del registro actual
  async function prepararBoton(boton, { usuario, modulo, obtener }) {
    if (!boton || !usuario) return;
    boton.style.display = 'none';
    const p = await permisosCache(usuario);
    if (!(p.modulos || []).some((m) => m.id === modulo)) return;
    boton.style.display = 'inline-flex';
    boton.addEventListener('click', () => {
      const d = obtener && obtener();
      if (d && (d.registroId || d.referencia)) abrirHistorial({ usuario, ...d });
    });
  }

  window.AuditoriaUI = { renderEvento, abrirHistorial, prepararBoton, permisos, esc };
})();
