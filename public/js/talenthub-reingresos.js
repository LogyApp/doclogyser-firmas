/* Talent Hub › Reingresos
 * Aspirantes que ya trabajaron en Logyser y que Selección envió a Jurídica ("Enviar a Jurídica para
 * aprobación" en el Admin del aspirante). Jurídica los marca Apto (pasan a la Sociodemográfica como
 * contratados) o No apto (quedan bloqueados en Admin). Quien envió puede anular; Sistema puede reabrir un No apto.
 * Ver la pestaña: Maestro_Menu talenthub / Reingresos. Reglas: Config_Parametros talenthub / Reingresos.
 * API: /talenthub/api/reingresos. Usa del index de Talent Hub: CONFIG, esc(), showToast(), switchTab().
 */
(function () {
  'use strict';

  const API = '/talenthub/api/reingresos';
  const st = { iniciado: false, filtro: 'pendientes', datos: [], permisos: {}, hoy: '', q: '', actual: null };

  const $ = (id) => document.getElementById(id);
  const e = (v) => (typeof esc === 'function' ? esc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const toast = (m, t) => (typeof showToast === 'function' ? showToast(m, t) : alert(m));
  const usuarioId = () => (window.CONFIG || CONFIG).usuarioId;
  const qs = () => `usuario=${encodeURIComponent(usuarioId())}`;
  const norm = (v) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
  const fecha = (v) => { const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : '—'; };
  const fechaHora = (v) => {
    if (!v) return '—';
    const d = new Date(v);
    if (isNaN(d)) return fecha(v);
    return d.toLocaleString('es-CO', { timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  };

  const ESTADOS = {
    PENDIENTE: { txt: 'Pendiente', bg: 'var(--warning-soft)', fg: 'var(--warning-dark)', bd: 'var(--warning)' },
    PROCESANDO: { txt: 'Procesando', bg: 'var(--info-soft)', fg: 'var(--info-dark)', bd: 'var(--info)' },
    APTO: { txt: 'Apto', bg: 'var(--success-soft)', fg: 'var(--success-dark)', bd: 'var(--success)' },
    'NO APTO': { txt: 'No apto', bg: '#fdf2f4', fg: '#7f1d1d', bd: '#7f1d1d' },
    ANULADO: { txt: 'Anulado', bg: 'var(--bg-elevated)', fg: 'var(--text-muted)', bd: 'var(--border)' },
    REABIERTO: { txt: 'No apto (reabierto)', bg: 'var(--bg-elevated)', fg: 'var(--text-muted)', bd: 'var(--border)' },
  };
  const badgeEstado = (est) => {
    const x = ESTADOS[est] || ESTADOS.ANULADO;
    return `<span style="display:inline-block;padding:2px 9px;border-radius:999px;font-size:0.72rem;font-weight:700;background:${x.bg};color:${x.fg};border:1px solid ${x.bd};white-space:nowrap">${e(x.txt)}</span>`;
  };

  async function api(ruta, opciones = {}) {
    const sep = ruta.includes('?') ? '&' : '?';
    const res = await fetch(`${API}${ruta}${sep}${qs()}`, opciones);
    let datos = {};
    try { datos = await res.json(); } catch (_) { /* vacío */ }
    if (!res.ok || datos.ok === false) throw new Error(datos.error || 'No se pudo completar la solicitud.');
    return datos;
  }

  // ── Conteo de pendientes: insignia del menú y aviso en Aspirantes ────────
  async function actualizarConteoReingresos() {
    try {
      const { pendientes } = await api('/pendientes');
      const badge = $('nav-badge-reingresos');
      if (badge) { badge.textContent = pendientes; badge.style.display = pendientes ? '' : 'none'; }
      pintarAvisoAspirantes(pendientes);
    } catch (_) { /* sin acceso o sin migración: no se muestra */ }
  }

  function pintarAvisoAspirantes(n) {
    const tab = $('tabContentAspirantes');
    if (!tab) return;
    let aviso = $('avisoReingresosAsp');
    if (!n) { if (aviso) aviso.remove(); return; }
    if (!aviso) {
      aviso = document.createElement('div');
      aviso.id = 'avisoReingresosAsp';
      aviso.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px;padding:10px 14px;border-radius:10px;background:var(--warning-soft);border:1px solid var(--warning);color:var(--warning-dark);font-size:0.85rem;';
      tab.insertBefore(aviso, tab.firstChild);
    }
    aviso.innerHTML = `<span>⚖️ <b>${n}</b> ${n === 1 ? 'reingreso espera' : 'reingresos esperan'} el aval de Jurídica.</span>
      <button type="button" class="btn btn-outline" style="padding:4px 12px;font-size:0.8rem" onclick="switchTab('Reingresos')">Ver Reingresos</button>`;
  }

  // ── Estructura ───────────────────────────────────────────────────────────
  function montar() {
    const cont = $('tabContentReingresos');
    cont.innerHTML = `
      <style>
        .reing-toolbar { display:flex; flex-wrap:wrap; gap:10px; align-items:center; justify-content:space-between; margin-bottom:12px; }
        .reing-seg { display:inline-flex; border:1px solid var(--border); border-radius:10px; overflow:hidden; }
        .reing-seg button { border:0; background:var(--bg-card, transparent); color:var(--text); padding:7px 14px; font-weight:600; cursor:pointer; font-size:0.85rem; }
        .reing-seg button.activo { background:var(--accent); color:var(--accent-contrast, #fff); }
        .reing-tabla { width:100%; border-collapse:collapse; font-size:0.84rem; }
        .reing-tabla th { text-align:left; padding:9px 10px; font-size:0.72rem; text-transform:uppercase; letter-spacing:.04em; color:var(--text-muted); border-bottom:1px solid var(--border); white-space:nowrap; }
        .reing-tabla td { padding:9px 10px; border-bottom:1px solid var(--border); vertical-align:top; color:var(--text); }
        .reing-tabla tr.reing-pend td { background: color-mix(in srgb, var(--warning-soft) 45%, transparent); }
        .reing-sub { font-size:0.74rem; color:var(--text-muted); margin-top:2px; }
        .reing-acc { display:flex; flex-wrap:wrap; gap:6px; }
        .reing-acc button, .reing-acc a { font-size:0.75rem; padding:4px 10px; border-radius:8px; cursor:pointer; text-decoration:none; border:1px solid var(--border); background:var(--bg-card, transparent); color:var(--text); font-weight:600; white-space:nowrap; }
        .reing-acc .reing-btn-decidir { background:var(--accent); color:var(--accent-contrast, #fff); border-color:var(--accent); }
        .reing-modal-fondo { position:fixed; inset:0; background:rgba(15,23,42,.7); display:flex; align-items:center; justify-content:center; z-index:9999; padding:16px; }
        .reing-modal { background:var(--bg-card, #fff); color:var(--text); border-radius:16px; width:100%; max-width:560px; max-height:92vh; overflow:auto; padding:20px 22px; box-shadow:0 20px 50px rgba(0,0,0,.35); }
        .reing-modal h3 { margin:0 0 4px; font-size:1.1rem; }
        .reing-datos { display:grid; grid-template-columns: 150px 1fr; gap:4px 10px; font-size:0.84rem; margin:12px 0; padding:10px 12px; border-radius:10px; background:var(--bg-elevated); }
        .reing-datos b { color:var(--text-muted); font-weight:600; }
        .reing-opciones { display:flex; gap:10px; margin:10px 0; }
        .reing-opcion { flex:1; border:2px solid var(--border); border-radius:12px; padding:10px; cursor:pointer; text-align:center; font-weight:700; }
        .reing-opcion input { display:none; }
        .reing-opcion.sel-apto { border-color: var(--success); background: var(--success-soft); color: var(--success-dark); }
        .reing-opcion.sel-noapto { border-color: #7f1d1d; background: #fdf2f4; color: #7f1d1d; }
        .reing-campo { margin:10px 0; }
        .reing-campo label { display:block; font-size:0.78rem; font-weight:600; color:var(--text-muted); margin-bottom:4px; }
        .reing-campo input, .reing-campo textarea { width:100%; box-sizing:border-box; padding:8px 10px; border-radius:8px; border:1px solid var(--border); background:var(--bg-input, var(--bg-card, #fff)); color:var(--text); font:inherit; }
        .reing-nota { font-size:0.76rem; color:var(--text-muted); margin-top:3px; }
        .reing-modal-pie { display:flex; justify-content:flex-end; gap:10px; margin-top:14px; }
      </style>
      <div class="card">
        <div class="reing-toolbar">
          <div class="reing-seg">
            <button type="button" data-f="pendientes" onclick="reingFiltro('pendientes')">Pendientes</button>
            <button type="button" data-f="todos" onclick="reingFiltro('todos')">Todos</button>
          </div>
          <input type="search" id="reingQ" placeholder="🔍 Buscar por cédula, nombre, operación, cargo o responsable..." oninput="reingBuscar(this.value)"
                 style="flex:1;min-width:220px;max-width:460px;padding:8px 12px;border-radius:10px;border:1px solid var(--border);background:var(--bg-input, transparent);color:var(--text)">
          <span id="reingConteo" style="font-size:0.82rem;color:var(--text-muted)"></span>
        </div>
        <div class="req-table-wrapper" style="overflow:auto;">
          <table class="reing-tabla">
            <thead><tr>
              <th>Identificación</th><th>Nombre</th><th>Operación</th><th>Cargo</th><th>Responsable selección</th>
              <th>Fecha ingreso</th><th>Ingreso anterior</th><th>Estado</th><th>Acciones</th>
            </tr></thead>
            <tbody id="reingCuerpo"><tr><td colspan="9" style="text-align:center;padding:24px;color:var(--text-muted)">Cargando...</td></tr></tbody>
          </table>
        </div>
      </div>`;
  }

  function pintarFiltro() {
    document.querySelectorAll('#tabContentReingresos .reing-seg button').forEach(b => b.classList.toggle('activo', b.dataset.f === st.filtro));
  }

  // Carga suave (componente común): atenúa la tabla actual con "Cargando…" mientras llegan los datos
  function cargar(...args) {
    return typeof window.cargaSuaveTabla === 'function'
      ? window.cargaSuaveTabla('reingCuerpo', () => _cargar(...args), 'Cargando reingresos…')
      : _cargar(...args);
  }
  async function _cargar() {
    pintarFiltro();
    const cuerpo = $('reingCuerpo');
    try {
      const r = await api(`?estado=${st.filtro}`);
      st.datos = r.datos || [];
      st.permisos = r.permisos || {};
      st.hoy = r.hoy || '';
      pintar();
      actualizarConteoReingresos();
    } catch (err) {
      cuerpo.innerHTML = `<tr><td colspan="9" style="text-align:center;padding:24px;color:var(--danger)">${e(err.message)}</td></tr>`;
    }
  }

  function textoAnterior(a) {
    if (!a) return '<span class="reing-sub">Sin datos</span>';
    const hasta = a.fechaRetiro ? fecha(a.fechaRetiro) : (norm(a.estado) === 'activo' ? 'sigue activo' : '—');
    return `${e(a.cargo || '—')}<div class="reing-sub">${e(a.operacion || '—')} · ${fecha(a.fechaIngreso)} a ${e(hasta)}</div>
      ${a.motivoRetiro ? `<div class="reing-sub">Retiro: <b>${e(a.motivoRetiro)}</b>${a.origenRetiro ? ` (${e(a.origenRetiro)})` : ''}</div>` : ''}`;
  }

  function pintar() {
    const q = norm(st.q);
    const filas = st.datos.filter(d => !q || norm([d.identificacion, d.nombre, d.operacion, d.cargo, d.responsable].join(' ')).includes(q));
    $('reingConteo').textContent = `${filas.length} ${filas.length === 1 ? 'registro' : 'registros'}`;
    const cuerpo = $('reingCuerpo');
    if (!filas.length) {
      cuerpo.innerHTML = `<tr><td colspan="9" style="text-align:center;padding:24px;color:var(--text-muted)">${st.filtro === 'pendientes' ? 'No hay reingresos pendientes de aval.' : 'No hay registros.'}</td></tr>`;
      return;
    }
    cuerpo.innerHTML = filas.map(d => {
      const vencida = d.estado === 'PENDIENTE' && d.fechaIngreso && st.hoy && d.fechaIngreso < st.hoy;
      const detalleEstado = [
        d.decididoPor ? `${e(d.decididoPor)} · ${e(fechaHora(d.fechaDecision))}` : '',
        d.observaciones ? `“${e(d.observaciones.length > 140 ? d.observaciones.slice(0, 140) + '…' : d.observaciones)}”` : '',
        d.motivoCierre ? `Motivo: ${e(d.motivoCierre)}` : '',
        d.fechaIngresoOriginal ? `Fecha cambiada: ${fecha(d.fechaIngresoOriginal)} → ${fecha(d.fechaIngreso)}` : '',
      ].filter(Boolean).map(t => `<div class="reing-sub">${t}</div>`).join('');
      const acciones = [
        d.estado === 'PENDIENTE' && st.permisos.puedeAprobar ? `<button type="button" class="reing-btn-decidir" onclick="reingAbrir(${d.id})">Apto / No apto</button>` : '',
        d.puedeAnular ? `<button type="button" onclick="reingAnular(${d.id})">Anular</button>` : '',
        d.estado === 'NO APTO' && st.permisos.puedeReabrir ? `<button type="button" onclick="reingReabrir(${d.id})">Reabrir</button>` : '',
        d.documentoUrl ? `<a href="${e(d.documentoUrl)}" target="_blank">Documento</a>` : '',
        `<a href="/seleccion/admin/${encodeURIComponent(d.idAspirante)}?${qs()}" target="_blank" title="Panel Admin del aspirante: documentos e historial de procesos">Admin</a>`,
      ].filter(Boolean).join('');
      return `<tr class="${d.estado === 'PENDIENTE' ? 'reing-pend' : ''}">
        <td style="font-family:'JetBrains Mono',monospace;white-space:nowrap">${e(d.identificacion)}</td>
        <td><b>${e(d.nombre || '—')}</b>${d.esCambioCargo ? '<div class="reing-sub">Cambio de cargo (seguía activo)</div>' : ''}</td>
        <td>${e(d.operacion || '—')}<div class="reing-sub">${e(d.regional || '')}</div></td>
        <td>${e(d.cargo || '—')}</td>
        <td>${e(d.responsable || '—')}<div class="reing-sub">Enviado ${e(fechaHora(d.fechaSolicitud))}</div></td>
        <td style="white-space:nowrap">${fecha(d.fechaIngreso)}${vencida ? '<div class="reing-sub" style="color:var(--danger)">⚠ Ya pasó</div>' : ''}</td>
        <td>${textoAnterior(d.anterior)}</td>
        <td>${badgeEstado(d.estado)}${detalleEstado}</td>
        <td><div class="reing-acc">${acciones}</div></td>
      </tr>`;
    }).join('');
  }

  // ── Decisión ─────────────────────────────────────────────────────────────
  function abrir(id) {
    const d = st.datos.find(x => x.id === id);
    if (!d) return;
    st.actual = d;
    const vencida = d.fechaIngreso && st.hoy && d.fechaIngreso < st.hoy;
    const fondo = document.createElement('div');
    fondo.className = 'reing-modal-fondo';
    fondo.id = 'reingModal';
    fondo.innerHTML = `
      <div class="reing-modal" role="dialog" aria-modal="true">
        <h3>⚖️ Aval de reingreso</h3>
        <div class="reing-sub">Al marcarlo <b>Apto</b> pasa de una vez a la Sociodemográfica como contratado con estos datos.</div>
        <div class="reing-datos">
          <b>Aspirante</b><span>${e(d.nombre)} · ${e(d.identificacion)}</span>
          <b>Cargo</b><span>${e(d.cargo || '—')}</span>
          <b>Operación</b><span>${e(d.operacion || '—')} ${d.regional ? '· ' + e(d.regional) : ''}</span>
          <b>Responsable</b><span>${e(d.responsable || '—')}</span>
          <b>Ingreso anterior</b><span>${textoAnterior(d.anterior)}</span>
        </div>
        <div class="reing-opciones">
          <label class="reing-opcion" id="reingOpApto"><input type="radio" name="reingDecision" value="apto"> ✓ Apto</label>
          <label class="reing-opcion" id="reingOpNoApto"><input type="radio" name="reingDecision" value="no_apto"> ⛔ No apto</label>
        </div>
        <div class="reing-campo" id="reingCampoFecha" style="display:none">
          <label for="reingFecha">Fecha de ingreso</label>
          <input type="date" id="reingFecha" value="${e(d.fechaIngreso || '')}" min="${e(st.hoy)}">
          <div class="reing-nota" ${vencida ? 'style="color:var(--danger)"' : ''}>${vencida ? `⚠ La fecha enviada por Selección (${fecha(d.fechaIngreso)}) ya pasó: indique la nueva fecha de ingreso.` : 'La que indicó Selección; puede cambiarla si hace falta.'}</div>
        </div>
        <div class="reing-campo">
          <label for="reingObs">Observaciones <span id="reingObsReq" style="display:none;color:var(--danger)">(obligatorias para No apto)</span></label>
          <textarea id="reingObs" rows="3" maxlength="4000" placeholder="Aclaraciones de Jurídica..."></textarea>
        </div>
        <div class="reing-campo">
          <label for="reingArchivo">Documento adjunto (opcional, PDF o imagen)</label>
          <input type="file" id="reingArchivo" accept="application/pdf,image/*">
          <div class="reing-nota">Queda en la carpeta del aspirante como OTROS; si es Apto pasa también a los documentos del trabajador.</div>
        </div>
        <div class="reing-modal-pie">
          <button type="button" class="btn btn-outline" onclick="reingCerrar()">Cancelar</button>
          <button type="button" class="btn btn-primary" id="reingGuardar" onclick="reingGuardar()" disabled>Guardar decisión</button>
        </div>
      </div>`;
    document.body.appendChild(fondo);
    fondo.addEventListener('click', ev => { if (ev.target === fondo) cerrar(); });
    fondo.querySelectorAll('input[name="reingDecision"]').forEach(r => r.addEventListener('change', actualizarModal));
  }

  function decisionActual() {
    const r = document.querySelector('input[name="reingDecision"]:checked');
    return r ? r.value : '';
  }

  function actualizarModal() {
    const dec = decisionActual();
    $('reingOpApto').className = 'reing-opcion' + (dec === 'apto' ? ' sel-apto' : '');
    $('reingOpNoApto').className = 'reing-opcion' + (dec === 'no_apto' ? ' sel-noapto' : '');
    $('reingCampoFecha').style.display = dec === 'apto' ? '' : 'none';
    $('reingObsReq').style.display = dec === 'no_apto' ? '' : 'none';
    $('reingGuardar').disabled = !dec;
  }

  function cerrar() {
    const m = $('reingModal');
    if (m) m.remove();
    st.actual = null;
  }

  async function guardar() {
    const d = st.actual;
    if (!d) return;
    const dec = decisionActual();
    const obs = $('reingObs').value.trim();
    const fechaIng = $('reingFecha').value;
    if (dec === 'no_apto' && !obs) { toast('Escriba las observaciones de por qué no es apto.', 'error'); return; }
    if (dec === 'apto') {
      if (!fechaIng) { toast('Indique la fecha de ingreso.', 'error'); return; }
      if (st.hoy && fechaIng < st.hoy) { toast('La fecha de ingreso ya pasó: indique una fecha de hoy en adelante.', 'error'); return; }
    }
    const pregunta = dec === 'apto'
      ? `¿Confirma que ${d.nombre} es APTO?\n\nPasará de inmediato a la Sociodemográfica como contratado con fecha de ingreso ${fecha(fechaIng)}.`
      : `¿Confirma que ${d.nombre} NO ES APTO?\n\nEl aspirante quedará bloqueado y no pasará a la Sociodemográfica.`;
    if (!confirm(pregunta)) return;
    const fd = new FormData();
    fd.append('decision', dec);
    fd.append('observaciones', obs);
    if (dec === 'apto') fd.append('fecha_ingreso', fechaIng);
    const archivo = $('reingArchivo').files[0];
    if (archivo) fd.append('archivo', archivo);
    const btn = $('reingGuardar');
    btn.disabled = true; btn.textContent = 'Guardando...';
    try {
      const r = await api(`/${d.id}/decidir`, { method: 'POST', body: fd });
      cerrar();
      toast(r.mensaje || 'Decisión guardada.', 'success');
      cargar();
    } catch (err) {
      toast(err.message, 'error');
      btn.disabled = false; btn.textContent = 'Guardar decisión';
    }
  }

  async function accion(id, ruta, pregunta, exito) {
    const motivo = prompt(pregunta);
    if (motivo === null) return;
    if (!motivo.trim()) { toast('Escriba el motivo.', 'error'); return; }
    try {
      await api(`/${id}/${ruta}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ motivo }) });
      toast(exito, 'success');
      cargar();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  // ── API pública para el index ────────────────────────────────────────────
  window.inicializarReingresos = function () {
    if (!st.iniciado) { montar(); st.iniciado = true; }
    cargar();
  };
  window.recargarReingresos = cargar;
  window.actualizarConteoReingresos = actualizarConteoReingresos;
  window.reingFiltro = (f) => { st.filtro = f; cargar(); };
  window.reingBuscar = (v) => { st.q = v; pintar(); };
  window.reingAbrir = abrir;
  window.reingCerrar = cerrar;
  window.reingGuardar = guardar;
  window.reingAnular = (id) => accion(id, 'anular', '¿Por qué se anula la solicitud? (por ejemplo: el aspirante desistió)', 'Solicitud anulada.');
  window.reingReabrir = (id) => accion(id, 'reabrir', '¿Por qué se reabre el aspirante marcado No apto?', 'Aspirante reabierto: vuelve a En proceso.');
})();
