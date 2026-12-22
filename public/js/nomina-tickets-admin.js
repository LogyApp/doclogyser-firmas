/**
 * Subpestaña "Solicitudes Administrativos" en Nómina > Asistencia y Novedades.
 * Permite a los roles en Config_Parametros (nomina / Asistencia / Roles_Gestionar_Tickets_Administrativos)
 * ver tickets de Asistencia y Biometrico que relacionan personal con cargo administrativo
 * (Cargos_Excluidos_Asistencia), ajustar sus registros en estado Yellow (editar, crear o eliminar)
 * vinculados obligatoriamente al ticketId, y cerrar el ticket (Resuelto / Rechazado) disparando
 * la notificación y encuesta estándar de Tickets.
 */

const _taState = {
  iniciado: false,
  tickets: [],
  conteos: { enProceso: 0, resuelto: 0, rechazado: 0, total: 0 },
  estado: 'En Proceso',
  modulo: '',
  buscar: '',
  ticketActivo: null, // objeto devuelto por GET /api/asistencia/tickets-admin/:ticket
  editandoId: null,
  creandoAsistencia: false
};

function taEsc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function taUsuario() {
  if (typeof getUsuarioAsistencia === 'function') return getUsuarioAsistencia();
  try {
    return new URLSearchParams(window.location.search).get('usuario') || '';
  } catch (_) {
    return '';
  }
}

function taNotificar(msg, tipo = 'ok') {
  if (typeof mostrarToast === 'function') {
    mostrarToast(msg, tipo === 'error' ? 'error' : 'success');
    return;
  }
  const el = document.getElementById('taMensajeEstado');
  if (el) {
    el.style.display = 'block';
    el.style.background = tipo === 'error' ? 'rgba(239,68,68,.12)' : 'rgba(16,185,129,.12)';
    el.style.color = tipo === 'error' ? '#dc2626' : '#059669';
    el.style.border = `1px solid ${tipo === 'error' ? 'rgba(239,68,68,.35)' : 'rgba(16,185,129,.35)'}`;
    el.textContent = msg;
    setTimeout(() => { if (el.textContent === msg) el.style.display = 'none'; }, 5000);
  } else {
    alert(msg);
  }
}

function taActualizarBadge(enProceso) {
  const badge = document.getElementById('asisBadgeTicketsAdmin');
  if (!badge) return;
  const n = Number(enProceso) || 0;
  badge.textContent = String(n);
  badge.style.display = n > 0 ? 'inline-flex' : 'none';
}

async function taInicializarBotonSubpestana() {
  const cfg = typeof obtenerConfigAsistencia === 'function' ? obtenerConfigAsistencia() : (window.CONFIG?.tabs?.asistencia || {});
  const btn = document.getElementById('asisSubBtnTicketsAdmin');
  if (!btn) return;
  if (!cfg || !cfg.puedeGestionarTicketsAdmin) {
    btn.style.display = 'none';
    return;
  }
  btn.style.display = 'inline-flex';
  // Precarga ligera del contador de tickets En Proceso para mostrar el globito
  try {
    const u = encodeURIComponent(taUsuario());
    const r = await fetch(`/nomina/api/asistencia/tickets-admin?usuario=${u}&estado=En%20Proceso`);
    const d = await r.json();
    if (d && d.ok && d.conteos) {
      _taState.conteos = d.conteos;
      taActualizarBadge(d.conteos.enProceso);
    }
  } catch (_) { /* silencioso */ }
}

function iniciarTicketsAdminAsistencia(opciones = {}) {
  _taState.iniciado = true;
  if (opciones && opciones.ticket) {
    cargarTicketsAdmin().then(() => taAbrirTicket(opciones.ticket));
  } else {
    cargarTicketsAdmin();
  }
}

async function cargarTicketsAdmin() {
  const cont = document.getElementById('taListaContenido');
  if (cont) cont.innerHTML = '<div style="padding:24px;text-align:center;color:var(--muted,var(--text-muted))">Cargando solicitudes de personal administrativo...</div>';

  const estSel = document.getElementById('taFiltroEstado');
  const modSel = document.getElementById('taFiltroModulo');
  const busInp = document.getElementById('taFiltroBuscar');
  if (estSel) _taState.estado = estSel.value;
  if (modSel) _taState.modulo = modSel.value;
  if (busInp) _taState.buscar = busInp.value.trim();

  try {
    const qs = new URLSearchParams({
      usuario: taUsuario(),
      estado: _taState.estado,
      modulo: _taState.modulo,
      buscar: _taState.buscar
    });
    const res = await fetch(`/nomina/api/asistencia/tickets-admin?${qs.toString()}`);
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'No se pudieron cargar las solicitudes.');
    }
    _taState.tickets = data.tickets || [];
    _taState.conteos = data.conteos || { enProceso: 0, resuelto: 0, rechazado: 0, total: 0 };
    taActualizarBadge(_taState.conteos.enProceso);
    taRenderConteos();
    taRenderLista();
  } catch (err) {
    if (cont) cont.innerHTML = `<div style="padding:18px;color:#dc2626">${taEsc(err.message)}</div>`;
  }
}

function taRenderConteos() {
  const el = document.getElementById('taResumenConteos');
  if (!el) return;
  const c = _taState.conteos;
  el.innerHTML = `
    <span style="padding:4px 10px;border-radius:999px;background:rgba(245,158,11,.15);color:#b45309;font-weight:600;font-size:.8rem">En Proceso: ${c.enProceso}</span>
    <span style="padding:4px 10px;border-radius:999px;background:rgba(16,185,129,.14);color:#047857;font-weight:600;font-size:.8rem">Resueltos: ${c.resuelto}</span>
    <span style="padding:4px 10px;border-radius:999px;background:rgba(239,68,68,.12);color:#b91c1c;font-weight:600;font-size:.8rem">Rechazados: ${c.rechazado}</span>
  `;
}

function taBadgeEstado(estado) {
  const e = String(estado || '').trim();
  const low = e.toLowerCase();
  if (low === 'en proceso' || low === 'pendiente') {
    return `<span style="padding:2px 8px;border-radius:999px;font-size:.75rem;font-weight:600;background:rgba(245,158,11,.16);color:#b45309">${taEsc(e)}</span>`;
  }
  if (low === 'resuelto') {
    return `<span style="padding:2px 8px;border-radius:999px;font-size:.75rem;font-weight:600;background:rgba(16,185,129,.15);color:#047857">${taEsc(e)}</span>`;
  }
  return `<span style="padding:2px 8px;border-radius:999px;font-size:.75rem;font-weight:600;background:rgba(239,68,68,.14);color:#b91c1c">${taEsc(e || '—')}</span>`;
}

function taRenderLista() {
  const cont = document.getElementById('taListaContenido');
  if (!cont) return;
  const rows = _taState.tickets;
  if (!rows.length) {
    cont.innerHTML = '<div style="padding:28px;text-align:center;color:var(--muted,var(--text-muted))">No hay tickets de personal administrativo con los filtros seleccionados.</div>';
    return;
  }

  const activoId = _taState.ticketActivo?.ticket?.ticket || '';
  cont.innerHTML = `
    <div style="overflow-x:auto">
      <table style="width:100%;border-collapse:collapse;font-size:.86rem">
        <thead>
          <tr style="text-align:left;border-bottom:2px solid var(--border,var(--border));color:var(--muted,var(--text-muted));font-size:.78rem;text-transform:uppercase">
            <th style="padding:10px 8px">Ticket</th>
            <th style="padding:10px 8px">Fecha</th>
            <th style="padding:10px 8px">Módulo</th>
            <th style="padding:10px 8px">Operación</th>
            <th style="padding:10px 8px">Personal Administrativo</th>
            <th style="padding:10px 8px">Motivo / Solicitud</th>
            <th style="padding:10px 8px">Estado</th>
            <th style="padding:10px 8px;text-align:right">Acción</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(t => {
            const trabsHtml = (t.trabajadoresAdmin || []).map(w =>
              `<div style="margin-bottom:2px"><strong>${taEsc(w.nombre)}</strong> <span style="color:var(--muted,var(--text-muted));font-size:.78rem">(${taEsc(w.identificacion)} · ${taEsc(w.cargo)})</span></div>`
            ).join('');
            const descShort = (t.descripcion || '').length > 90 ? t.descripcion.slice(0, 90) + '…' : (t.descripcion || '');
            const isSel = t.ticket === activoId;
            const abierto = String(t.estado || '').toLowerCase() === 'en proceso';
            return `
              <tr style="border-bottom:1px solid var(--border,var(--border));${isSel ? 'background:rgba(37,99,235,.06);' : ''}">
                <td style="padding:10px 8px;font-weight:700;white-space:nowrap">#${taEsc(t.ticket)}</td>
                <td style="padding:10px 8px;white-space:nowrap;font-size:.8rem;color:var(--muted,var(--text-muted))">${taEsc(t.fechaRegistro)}</td>
                <td style="padding:10px 8px;white-space:nowrap">${taEsc(t.modulo)}</td>
                <td style="padding:10px 8px">${taEsc(t.operacion || '—')}</td>
                <td style="padding:10px 8px">${trabsHtml}</td>
                <td style="padding:10px 8px;max-width:300px">
                  <div style="font-weight:600">${taEsc(t.motivo || '—')}</div>
                  <div style="font-size:.79rem;color:var(--muted,var(--text-muted));margin-top:2px">${taEsc(descShort)}</div>
                </td>
                <td style="padding:10px 8px;white-space:nowrap">${taBadgeEstado(t.estado)}</td>
                <td style="padding:10px 8px;text-align:right;white-space:nowrap">
                  <button type="button" class="${abierto ? 'btn-guardar-ficha' : 'btn-reset'}" style="padding:5px 12px;font-size:.8rem" onclick="taAbrirTicket('${taEsc(t.ticket)}')">
                    ${abierto ? 'Gestionar' : 'Ver'}
                  </button>
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;
}

async function taAbrirTicket(ticketId, desde = '', hasta = '') {
  const card = document.getElementById('taDetalleCard');
  if (card) {
    card.style.display = 'block';
    card.innerHTML = '<div style="padding:24px;text-align:center;color:var(--muted,var(--text-muted))">Cargando detalle del ticket y asistencias...</div>';
    card.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  _taState.editandoId = null;
  _taState.creandoAsistencia = false;

  try {
    const qs = new URLSearchParams({ usuario: taUsuario() });
    if (desde) qs.set('desde', desde);
    if (hasta) qs.set('hasta', hasta);
    const res = await fetch(`/nomina/api/asistencia/tickets-admin/${encodeURIComponent(ticketId)}?${qs.toString()}`);
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || 'No se pudo cargar el ticket.');
    _taState.ticketActivo = data;
    taRenderLista();
    taRenderDetalle();
  } catch (err) {
    if (card) card.innerHTML = `<div style="padding:18px;color:#dc2626">${taEsc(err.message)}</div>`;
  }
}

function taCerrarDetalle() {
  _taState.ticketActivo = null;
  _taState.editandoId = null;
  _taState.creandoAsistencia = false;
  const card = document.getElementById('taDetalleCard');
  if (card) card.style.display = 'none';
  taRenderLista();
}

function taRecargarDetalleFechas() {
  if (!_taState.ticketActivo) return;
  const d = document.getElementById('taDetDesde')?.value || '';
  const h = document.getElementById('taDetHasta')?.value || '';
  taAbrirTicket(_taState.ticketActivo.ticket.ticket, d, h);
}

function taRenderDetalle() {
  const card = document.getElementById('taDetalleCard');
  const det = _taState.ticketActivo;
  if (!card || !det) return;

  const t = det.ticket;
  const abierto = !!det.ticketAbierto;
  const puedeTodos = !!det.puedeEditarTodosEstados;
  const trabs = det.trabajadoresAdmin || [];
  const regs = det.registros || [];

  const evLink = t.evidencia && /^https?:\/\//i.test(t.evidencia)
    ? `<a href="${taEsc(t.evidencia)}" target="_blank" rel="noopener" style="color:#2563eb;font-weight:600;text-decoration:underline">Ver evidencia adjunta</a>`
    : (t.evidencia ? `<span style="font-size:.82rem;color:var(--muted,var(--text-muted))">${taEsc(t.evidencia)}</span>` : '<span style="color:var(--muted,var(--text-muted))">Sin evidencia</span>');

  card.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;border-bottom:1px solid var(--border,var(--border));padding-bottom:12px;margin-bottom:14px">
      <div>
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <h3 style="margin:0;font-size:1.05rem">Ticket #${taEsc(t.ticket)}</h3>
          ${taBadgeEstado(t.estado)}
          <span style="font-size:.8rem;color:var(--muted,var(--text-muted))">Módulo: <strong>${taEsc(t.modulo)}</strong> · ${taEsc(t.fechaRegistro)}</span>
        </div>
        <div style="margin-top:6px;font-size:.85rem;color:var(--muted,var(--text-muted))">
          Solicitante: <strong>${taEsc(t.solicitante || '—')}</strong> · Operación: <strong>${taEsc(t.operacion || '—')}</strong> · Motivo: <strong>${taEsc(t.motivo || '—')}</strong>
        </div>
      </div>
      <button type="button" class="btn-reset" onclick="taCerrarDetalle()" style="padding:5px 12px">Cerrar panel ✕</button>
    </div>

    <div style="background:var(--bg-soft,rgba(148,163,184,.08));border:1px solid var(--border,var(--border));border-radius:10px;padding:12px 14px;margin-bottom:14px">
      <div style="font-size:.78rem;text-transform:uppercase;color:var(--muted,var(--text-muted));font-weight:700;margin-bottom:4px">Descripción de la solicitud</div>
      <div style="white-space:pre-wrap;font-size:.88rem;line-height:1.45">${taEsc(t.descripcion || '—')}</div>
      <div style="margin-top:8px;font-size:.83rem"><strong>Evidencia:</strong> ${evLink}</div>
      ${t.observaciones ? `<div style="margin-top:8px;padding-top:8px;border-top:1px dashed var(--border,var(--border-strong));font-size:.84rem"><strong>Respuesta registrada:</strong> ${taEsc(t.observaciones)}</div>` : ''}
    </div>

    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <span style="font-weight:700;font-size:.9rem">Registros de Asistencia (${regs.length})</span>
        <input type="date" id="taDetDesde" value="${taEsc(det.desde)}" style="padding:5px 8px;border:1px solid var(--border,var(--border-strong));border-radius:6px;font-size:.82rem">
        <span style="font-size:.82rem;color:var(--muted,var(--text-muted))">a</span>
        <input type="date" id="taDetHasta" value="${taEsc(det.hasta)}" style="padding:5px 8px;border:1px solid var(--border,var(--border-strong));border-radius:6px;font-size:.82rem">
        <button type="button" class="btn-reset" onclick="taRecargarDetalleFechas()" style="padding:5px 10px;font-size:.8rem">Consultar rango</button>
      </div>
      ${abierto ? `
        <button type="button" class="btn-guardar-ficha" style="padding:6px 12px;font-size:.82rem" onclick="taToggleCrearAsistencia()">
          ${_taState.creandoAsistencia ? 'Cancelar registro nuevo' : '+ Registrar Asistencia faltante'}
        </button>
      ` : '<span style="font-size:.8rem;color:var(--muted,var(--text-muted))">Ticket cerrado — solo lectura</span>'}
    </div>

    ${_taState.creandoAsistencia && abierto ? taRenderFormCrear(det) : ''}

    <div style="overflow-x:auto;margin-bottom:16px">
      <table style="width:100%;border-collapse:collapse;font-size:.84rem">
        <thead>
          <tr style="text-align:left;border-bottom:2px solid var(--border,var(--border));color:var(--muted,var(--text-muted));font-size:.76rem;text-transform:uppercase">
            <th style="padding:8px 6px">Día</th>
            <th style="padding:8px 6px">Colaborador</th>
            <th style="padding:8px 6px">Operación</th>
            <th style="padding:8px 6px">Novedad</th>
            <th style="padding:8px 6px">Entrada</th>
            <th style="padding:8px 6px">Salida</th>
            <th style="padding:8px 6px">Estado</th>
            <th style="padding:8px 6px">Observaciones</th>
            <th style="padding:8px 6px;text-align:right">Acciones</th>
          </tr>
        </thead>
        <tbody>
          ${!regs.length ? '<tr><td colspan="9" style="padding:18px;text-align:center;color:var(--muted,var(--text-muted))">No hay registros en este rango de fechas.</td></tr>' : regs.map(r => {
            const esGreen = String(r.estado || '').toLowerCase() === 'green';
            const editable = abierto && (!esGreen || puedeTodos);
            if (_taState.editandoId === r.idAsistencia && editable) {
              return taRenderFilaEdicion(r, det);
            }
            return `
              <tr style="border-bottom:1px solid var(--border,var(--border))">
                <td style="padding:8px 6px;white-space:nowrap;font-weight:600">${taEsc(r.dia)}</td>
                <td style="padding:8px 6px">${taEsc(r.trabajador || r.cedula)}</td>
                <td style="padding:8px 6px">${taEsc(r.operacion || '—')}</td>
                <td style="padding:8px 6px;font-weight:600">${taEsc(r.novedad || '—')}</td>
                <td style="padding:8px 6px;white-space:nowrap">${taEsc(r.horaEntrada || '—')}</td>
                <td style="padding:8px 6px;white-space:nowrap">${taEsc(r.horaSalida || '—')}</td>
                <td style="padding:8px 6px;white-space:nowrap">
                  ${esGreen
                    ? '<span style="padding:2px 7px;border-radius:999px;font-size:.73rem;font-weight:600;background:rgba(16,185,129,.15);color:#047857">Green (Bloqueado)</span>'
                    : `<span style="padding:2px 7px;border-radius:999px;font-size:.73rem;font-weight:600;background:rgba(245,158,11,.15);color:#b45309">${taEsc(r.estado || 'Yellow')}</span>`}
                </td>
                <td style="padding:8px 6px;max-width:240px;font-size:.8rem;color:var(--muted,var(--text-muted))">${taEsc(r.observaciones || '—')}</td>
                <td style="padding:8px 6px;text-align:right;white-space:nowrap">
                  ${editable ? `
                    <button type="button" class="btn-reset" style="padding:3px 9px;font-size:.78rem;margin-right:4px" onclick="taIniciarEdicion('${taEsc(r.idAsistencia)}')">Editar</button>
                    <button type="button" class="btn-reset" style="padding:3px 9px;font-size:.78rem;color:#dc2626;border-color:rgba(220,38,38,.35)" onclick="taEliminarRegistro('${taEsc(r.idAsistencia)}','${taEsc(r.dia)}')">Eliminar</button>
                  ` : `<span style="font-size:.76rem;color:var(--muted,var(--text-muted))">${esGreen ? 'Solo Nómina' : 'Solo lectura'}</span>`}
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>

    ${abierto ? `
      <div style="border-top:1px solid var(--border,var(--border));padding-top:14px">
        <div style="font-weight:700;font-size:.88rem;margin-bottom:6px">Cerrar ticket #${taEsc(t.ticket)} (envía aviso y encuesta al solicitante)</div>
        <textarea id="taObsCierre" rows="2" placeholder="Escribe la respuesta para quien creó el ticket (obligatorio)..." style="width:100%;padding:8px 10px;border:1px solid var(--border,var(--border-strong));border-radius:8px;font-size:.86rem;resize:vertical"></textarea>
        <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px;flex-wrap:wrap">
          <button type="button" class="btn-reset" style="color:#dc2626;border-color:rgba(220,38,38,.4);padding:7px 14px" onclick="taCerrarTicket('Rechazado')">Rechazar ticket</button>
          <button type="button" class="btn-guardar-ficha" style="padding:7px 16px" onclick="taCerrarTicket('Resuelto')">Marcar Resuelto</button>
        </div>
      </div>
    ` : ''}
  `;
}

function taRenderFormCrear(det) {
  const trabs = det.trabajadoresAdmin || [];
  const firstOp = trabs[0]?.operacion || det.ticket.operacion || '';
  const areas = (det.areasPorOperacion && det.areasPorOperacion[firstOp]) || [];
  const hoy = det.hasta || new Date().toISOString().slice(0, 10);

  return `
    <div style="background:rgba(37,99,235,.05);border:1px solid rgba(37,99,235,.25);border-radius:10px;padding:12px 14px;margin-bottom:14px">
      <div style="font-weight:700;font-size:.86rem;margin-bottom:10px;color:#1d4ed8">Registrar Asistencia faltante (vinculada a Ticket #${taEsc(det.ticket.ticket)})</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px">
        <div>
          <label style="display:block;font-size:.76rem;font-weight:600;margin-bottom:3px">Colaborador</label>
          <select id="taNewTrab" onchange="taActualizarAreasCrear()" style="width:100%;padding:6px 8px;border:1px solid var(--border,var(--border-strong));border-radius:6px;font-size:.83rem">
            ${trabs.map(w => `<option value="${taEsc(w.identificacion)}" data-op="${taEsc(w.operacion)}">${taEsc(w.nombre)} (${taEsc(w.identificacion)})</option>`).join('')}
          </select>
        </div>
        <div>
          <label style="display:block;font-size:.76rem;font-weight:600;margin-bottom:3px">Día</label>
          <input type="date" id="taNewDia" value="${taEsc(hoy)}" style="width:100%;padding:6px 8px;border:1px solid var(--border,var(--border-strong));border-radius:6px;font-size:.83rem">
        </div>
        <div>
          <label style="display:block;font-size:.76rem;font-weight:600;margin-bottom:3px">Área</label>
          <select id="taNewArea" style="width:100%;padding:6px 8px;border:1px solid var(--border,var(--border-strong));border-radius:6px;font-size:.83rem">
            <option value="">(Sin área / por defecto)</option>
            ${areas.map(a => `<option value="${taEsc(a.id)}">${taEsc(a.area)}</option>`).join('')}
          </select>
        </div>
        <div>
          <label style="display:block;font-size:.76rem;font-weight:600;margin-bottom:3px">Hora Entrada</label>
          <input type="time" id="taNewEntrada" value="08:00" style="width:100%;padding:6px 8px;border:1px solid var(--border,var(--border-strong));border-radius:6px;font-size:.83rem">
        </div>
        <div>
          <label style="display:block;font-size:.76rem;font-weight:600;margin-bottom:3px">Hora Salida</label>
          <input type="time" id="taNewSalida" value="17:00" style="width:100%;padding:6px 8px;border:1px solid var(--border,var(--border-strong));border-radius:6px;font-size:.83rem">
        </div>
      </div>
      <div style="margin-top:8px">
        <label style="display:block;font-size:.76rem;font-weight:600;margin-bottom:3px">Observación (se agregará [Ticket #${taEsc(det.ticket.ticket)}] automáticamente)</label>
        <input type="text" id="taNewObs" placeholder="Motivo del ajuste..." style="width:100%;padding:6px 8px;border:1px solid var(--border,var(--border-strong));border-radius:6px;font-size:.83rem">
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:10px">
        <button type="button" class="btn-reset" onclick="taToggleCrearAsistencia()" style="padding:5px 12px;font-size:.8rem">Cancelar</button>
        <button type="button" class="btn-guardar-ficha" onclick="taGuardarNuevaAsistencia()" style="padding:5px 14px;font-size:.8rem">Guardar Asistencia</button>
      </div>
    </div>
  `;
}

function taActualizarAreasCrear() {
  const det = _taState.ticketActivo;
  const selTrab = document.getElementById('taNewTrab');
  const selArea = document.getElementById('taNewArea');
  if (!det || !selTrab || !selArea) return;
  const op = selTrab.options[selTrab.selectedIndex]?.getAttribute('data-op') || det.ticket.operacion || '';
  const areas = (det.areasPorOperacion && det.areasPorOperacion[op]) || [];
  selArea.innerHTML = '<option value="">(Sin área / por defecto)</option>' +
    areas.map(a => `<option value="${taEsc(a.id)}">${taEsc(a.area)}</option>`).join('');
}

function taToggleCrearAsistencia() {
  _taState.creandoAsistencia = !_taState.creandoAsistencia;
  taRenderDetalle();
}

async function taGuardarNuevaAsistencia() {
  const det = _taState.ticketActivo;
  if (!det) return;
  const selTrab = document.getElementById('taNewTrab');
  const cedula = selTrab?.value;
  const operacion = selTrab?.options[selTrab.selectedIndex]?.getAttribute('data-op') || det.ticket.operacion;
  const dia = document.getElementById('taNewDia')?.value;
  const area = document.getElementById('taNewArea')?.value || null;
  const horaEntrada = document.getElementById('taNewEntrada')?.value || null;
  const horaSalida = document.getElementById('taNewSalida')?.value || null;
  const observaciones = document.getElementById('taNewObs')?.value || '';

  if (!cedula || !dia) {
    taNotificar('Selecciona colaborador y día.', 'error');
    return;
  }

  try {
    const res = await fetch(`/nomina/api/asistencia/diaria?usuario=${encodeURIComponent(taUsuario())}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        operacion,
        area,
        novedad: 'Asistencia',
        prefijoNovedad: 'SI',
        dia,
        horaEntrada,
        horaSalida,
        trabajadoresIds: [cedula],
        observaciones,
        ticketId: det.ticket.ticket
      })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || 'No se pudo registrar la asistencia.');
    taNotificar('Asistencia registrada con trazabilidad del ticket.', 'ok');
    _taState.creandoAsistencia = false;
    taRecargarDetalleFechas();
  } catch (err) {
    taNotificar(err.message, 'error');
  }
}

function taRenderFilaEdicion(r, det) {
  const cat = det.catalogoNovedades || [];
  const opts = cat.map(c =>
    `<option value="${taEsc(c.novedad)}" ${c.novedad === r.novedad ? 'selected' : ''}>${taEsc(c.novedad)}</option>`
  ).join('');
  return `
    <tr style="background:rgba(37,99,235,.06);border-bottom:2px solid #2563eb">
      <td style="padding:8px 6px;font-weight:700;white-space:nowrap">${taEsc(r.dia)}</td>
      <td style="padding:8px 6px">${taEsc(r.trabajador || r.cedula)}</td>
      <td style="padding:8px 6px">${taEsc(r.operacion || '—')}</td>
      <td style="padding:8px 6px">
        <select id="taEditNovedad" style="padding:4px 6px;border:1px solid var(--border,var(--border-strong));border-radius:6px;font-size:.8rem;max-width:160px">${opts}</select>
      </td>
      <td style="padding:8px 6px">
        <input type="time" id="taEditEntrada" value="${taEsc(r.horaEntrada || '')}" style="padding:4px 6px;border:1px solid var(--border,var(--border-strong));border-radius:6px;font-size:.8rem">
      </td>
      <td style="padding:8px 6px">
        <input type="time" id="taEditSalida" value="${taEsc(r.horaSalida || '')}" style="padding:4px 6px;border:1px solid var(--border,var(--border-strong));border-radius:6px;font-size:.8rem">
      </td>
      <td style="padding:8px 6px;font-size:.76rem">${taEsc(r.estado)}</td>
      <td style="padding:8px 6px">
        <input type="text" id="taEditObs" value="${taEsc(r.observaciones || '')}" placeholder="Observación..." style="width:100%;min-width:140px;padding:4px 6px;border:1px solid var(--border,var(--border-strong));border-radius:6px;font-size:.8rem">
      </td>
      <td style="padding:8px 6px;text-align:right;white-space:nowrap">
        <button type="button" class="btn-guardar-ficha" style="padding:4px 10px;font-size:.78rem;margin-right:4px" onclick="taGuardarEdicion('${taEsc(r.idAsistencia)}')">Guardar</button>
        <button type="button" class="btn-reset" style="padding:4px 8px;font-size:.78rem" onclick="taCancelarEdicion()">Cancelar</button>
      </td>
    </tr>
  `;
}

function taIniciarEdicion(idAsistencia) {
  _taState.editandoId = idAsistencia;
  taRenderDetalle();
}

function taCancelarEdicion() {
  _taState.editandoId = null;
  taRenderDetalle();
}

async function taGuardarEdicion(idAsistencia) {
  const det = _taState.ticketActivo;
  if (!det) return;
  const novedad = document.getElementById('taEditNovedad')?.value;
  const horaEntrada = document.getElementById('taEditEntrada')?.value || null;
  const horaSalida = document.getElementById('taEditSalida')?.value || null;
  const observaciones = document.getElementById('taEditObs')?.value || '';

  try {
    const res = await fetch(`/nomina/api/asistencia/${encodeURIComponent(idAsistencia)}?usuario=${encodeURIComponent(taUsuario())}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        novedad,
        horaEntrada,
        horaSalida,
        observaciones,
        ticketId: det.ticket.ticket
      })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || 'No se pudo actualizar el registro.');
    taNotificar('Registro actualizado con trazabilidad del ticket.', 'ok');
    _taState.editandoId = null;
    taRecargarDetalleFechas();
  } catch (err) {
    taNotificar(err.message, 'error');
  }
}

async function taEliminarRegistro(idAsistencia, dia) {
  const det = _taState.ticketActivo;
  if (!det) return;
  if (!confirm(`¿Eliminar este registro del ${dia} vinculado al ticket #${det.ticket.ticket}?`)) return;

  try {
    const qs = new URLSearchParams({ usuario: taUsuario(), ticketId: det.ticket.ticket });
    const res = await fetch(`/nomina/api/asistencia/${encodeURIComponent(idAsistencia)}?${qs.toString()}`, {
      method: 'DELETE'
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || 'No se pudo eliminar el registro.');
    taNotificar('Registro eliminado correctamente.', 'ok');
    taRecargarDetalleFechas();
  } catch (err) {
    taNotificar(err.message, 'error');
  }
}

async function taCerrarTicket(estado) {
  const det = _taState.ticketActivo;
  if (!det) return;
  const obs = (document.getElementById('taObsCierre')?.value || '').trim();
  if (!obs) {
    taNotificar('Escribe la respuesta / observación de cierre antes de continuar.', 'error');
    return;
  }
  const verbo = estado === 'Resuelto' ? 'marcar como RESUELTO' : 'RECHAZAR';
  if (!confirm(`¿Deseas ${verbo} el ticket #${det.ticket.ticket}? Se enviará el correo y encuesta de cierre al solicitante.`)) return;

  try {
    const res = await fetch(`/nomina/api/asistencia/tickets-admin/${encodeURIComponent(det.ticket.ticket)}/cerrar?usuario=${encodeURIComponent(taUsuario())}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ estado, observaciones: obs })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || 'No se pudo cerrar el ticket.');
    taNotificar(`Ticket #${det.ticket.ticket} marcado como ${estado}.`, 'ok');
    _taState.ticketActivo = null;
    const card = document.getElementById('taDetalleCard');
    if (card) card.style.display = 'none';
    cargarTicketsAdmin();
  } catch (err) {
    taNotificar(err.message, 'error');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  taInicializarBotonSubpestana();
  try {
    const p = new URLSearchParams(window.location.search);
    if (p.get('tab') === 'asistencia' && p.get('subtab') === 'ticketsAdmin') {
      const cfg = typeof obtenerConfigAsistencia === 'function' ? obtenerConfigAsistencia() : (window.CONFIG?.tabs?.asistencia || {});
      if (cfg && cfg.puedeGestionarTicketsAdmin && typeof switchAsisSubVista === 'function') {
        switchAsisSubVista('ticketsAdmin', { ticket: p.get('ticket') || '' });
      }
    }
  } catch (_) {}
});
