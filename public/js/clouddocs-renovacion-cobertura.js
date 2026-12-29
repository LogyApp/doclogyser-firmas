(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (v) => String(v == null ? '' : v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  // completo: todo vigente · pendiente_firma: lo que falta ya está en una renovación · falta_renovar: hay que incluirlo en una
  const estado = { completo: 'Sí · Completo', pendiente_firma: 'No · Pendiente de firma', falta_renovar: 'No · Falta renovar', sin_aplicables: 'Sin documentos aplicables' };
  const st = { datos: null, seq: 0, cargando: false };
  const url = (refrescar) => `/cloud-docs/api/renovacion/cobertura?${new URLSearchParams({ usuario: CONFIG.usuarioId, ...(refrescar ? { refrescar: '1' } : {}) })}`;
  async function pedir(refrescar) {
    const r = await fetch(url(refrescar));
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'No se pudo cargar la cobertura.');
    return d;
  }

  function opciones(sel, lista, defecto, actual) {
    sel.innerHTML = `<option value="">${esc(defecto)}</option>` + lista.map((x) => `<option value="${esc(x.id)}">${esc(x.nombre)}</option>`).join('');
    if (lista.some((x) => x.id === actual)) sel.value = actual;
  }

  async function cargar(refrescar) {
    const seq = ++st.seq;
    st.cargando = true;
    if (!st.datos) pintar();
    try {
      await CargaSuave.tabla('rn-cob-tbody', async () => {
        const d = await pedir(refrescar === true);
        if (seq !== st.seq) return;
        st.datos = d;
        const op = $('rn-cob-operacion');
        opciones(op, d.operaciones.map((o) => ({ id: o.operacion, nombre: o.operacion })), 'Todas las operaciones', op.value);
        pintar();
      }, refrescar === true ? 'Recalculando cobertura…' : 'Cargando cobertura…');
    } catch (e) {
      if (seq === st.seq) { st.datos = null; $('rn-cob-error').textContent = e.message; $('rn-cob-error').hidden = false; }
    } finally {
      if (seq === st.seq) { st.cargando = false; pintar(); }
    }
  }

  const tiene = (t, est) => t.documentos.some((d) => d.estado === est);
  function filtrados() {
    const op = $('rn-cob-operacion').value;
    const est = $('rn-cob-estado').value;
    const q = norm($('rn-cob-buscar').value);
    return (st.datos ? st.datos.trabajadores : []).filter((t) => (!op || t.operacion === op || (!t.operacion && op === 'Sin operación'))
      && (!est || (est === 'no' ? !['completo', 'sin_aplicables'].includes(t.estado)
        : est === 'antiguo' ? tiene(t, 'Diseño anterior')
        : est === 'sin_archivo' ? tiene(t, 'Sin archivo')
        : est === 'error_archivo' ? tiene(t, 'No se pudo verificar') : t.estado === est))
      && (!q || norm(`${t.trabajador} ${t.identificacion}`).includes(q)));
  }

  function resumen(r) {
    const items = [['Activos', r.activos], ['Sí · Completos', r.completos], ['No · Pendiente de firma', r.pendientesFirma || 0],
      ['No · Falta renovar', r.faltaRenovar || 0], ['Documentos pendientes de firma', r.docsPendientes || 0],
      ['Documentos por renovar', r.docsFaltantes || 0], ['Con diseño anterior', r.antiguos || 0], ['Sin archivo', r.sinArchivo || 0],
      ['Sin documentos aplicables', r.sinAplicables], ['Cobertura', `${r.porcentaje}%`]];
    if (r.erroresArchivo) items.push(['No se pudo verificar el archivo', r.erroresArchivo]);
    return items.map(([n, v]) => `<div><strong>${v}</strong><span>${n}</span></div>`).join('');
  }

  function horaCalculo(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return `Calculado a las ${d.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Bogota' })}. Se recalcula cada 10 minutos o con «Actualizar cobertura».`;
  }

  function pintar() {
    const d = st.datos;
    $('rn-cob-resumen').innerHTML = d ? resumen(d.resumen) : '';
    const hora = $('rn-cob-hora');
    if (hora) hora.textContent = d ? horaCalculo(d.calculado) : '';
    const op = $('rn-cob-operacion').value;
    // Se muestran todas las operaciones; la escogida (filtro o clic en la fila) queda resaltada
    const operaciones = d ? d.operaciones : [];
    $('rn-cob-ops').innerHTML = operaciones.length ? operaciones.map((o) => `<tr class="rn-cob-op${o.operacion === op ? ' activa' : ''}" data-op="${esc(o.operacion)}" tabindex="0" role="button" aria-pressed="${o.operacion === op}" title="Ver los trabajadores de ${esc(o.operacion)}"><td><strong>${esc(o.operacion)}</strong><span class="rn-sub">${esc(o.regional)}</span></td>
      <td>${o.activos}</td><td>${o.completos}</td><td>${o.pendientesFirma || 0}</td><td>${o.faltaRenovar || 0}</td><td>${o.sinAplicables}</td><td>${o.porcentaje}%</td></tr>`).join('')
      : `<tr><td colspan="7">${st.cargando ? 'Cargando…' : 'No hay operaciones con trabajadores activos en su alcance.'}</td></tr>`;
    const lista = filtrados();
    $('rn-cob-tbody').innerHTML = lista.length ? lista.map((t) => `<tr class="rn-cob-trab" data-id="${esc(t.identificacion)}" data-nombre="${esc(t.trabajador)}" tabindex="0" role="button" title="Ver documentos de ${esc(t.trabajador)}"><td><strong>${esc(t.trabajador)}</strong><span class="rn-sub">CC ${esc(t.identificacion)} · ${esc(t.cargo)}</span></td>
      <td>${esc(t.operacion || 'Sin operación')}<span class="rn-sub">${esc(t.regional)}</span></td>
      <td style="white-space:nowrap;">${esc(t.fechaIngreso || '—')}</td>
      <td><span class="rn-cob-estado ${t.estado}">${esc(estado[t.estado] || t.estado)}</span><span class="rn-sub">${t.firmados} de ${t.total} vigentes${t.pendientes ? ` · ${t.pendientes} por firmar` : ''}${t.faltan ? ` · ${t.faltan} por renovar` : ''}</span></td>
      <td><div class="rn-cob-docs">${t.documentos.map((doc) => {
        const clase = doc.estado === 'Vigente' ? 'firmado' : doc.estado === 'Pendiente' ? 'pendiente' : 'faltante';
        const texto = doc.estado === 'Pendiente' ? 'Pendiente de firma' : doc.estado;
        return `<span class="${clase}" title="${esc(doc.corte ? `Diseño vigente desde ${doc.corte}` : 'Sin fecha de diseño configurada')}">${esc(doc.nombre)} · ${esc(texto)}</span>`;
      }).join('')}</div></td></tr>`).join('')
      : `<tr><td colspan="5">${st.cargando ? 'Cargando…' : d ? 'Ningún trabajador coincide con los filtros.' : 'No se pudo cargar la cobertura.'}</td></tr>`;
    const badge = $('cd-tab-badge');
    if (badge && document.getElementById('rn-vista-cobertura').style.display !== 'none') badge.textContent = d ? `${lista.length} Trabajadores` : 'Cobertura';
  }

  async function abrir() {
    $('rn-cob-error').hidden = true;
    try {
      await cargar();
    } catch (e) { $('rn-cob-error').textContent = e.message; $('rn-cob-error').hidden = false; }
  }

  // Clic (o Enter) en una operación del resumen: filtra la tabla de trabajadores; otro clic en la misma quita el filtro
  function escogerOperacion(fila) {
    if (!fila || !fila.dataset || fila.dataset.op == null) return;
    const sel = $('rn-cob-operacion');
    sel.value = sel.value === fila.dataset.op ? '' : fila.dataset.op;
    pintar();
    const tabla = $('rn-cob-tbody');
    if (sel.value && tabla && tabla.scrollIntoView) tabla.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  const filaDe = (e) => e.target && e.target.closest ? e.target.closest('tr[data-op]') : null;
  $('rn-cob-ops').addEventListener('click', (e) => escogerOperacion(filaDe(e)));
  $('rn-cob-ops').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); escogerOperacion(filaDe(e)); } });
  // Clic (o Enter) en un trabajador: abre la ventana emergente de documentos del trabajador de Cloud-Docs
  function abrirDocsTrabajador(fila) {
    if (!fila || !fila.dataset || !fila.dataset.id) return;
    if (typeof window.openWorkerModal === 'function') {
      window.openWorkerModal(fila.dataset.id, fila.dataset.nombre || '', null, 'Activo');
    }
  }
  const trabDe = (e) => e.target && e.target.closest ? e.target.closest('tr[data-id]') : null;
  $('rn-cob-tbody').addEventListener('click', (e) => abrirDocsTrabajador(trabDe(e)));
  $('rn-cob-tbody').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrirDocsTrabajador(trabDe(e)); } });
  ['rn-cob-operacion', 'rn-cob-estado'].forEach((id) => $(id).addEventListener('change', pintar));
  $('rn-cob-buscar').addEventListener('input', pintar);
  $('rn-cob-refrescar').addEventListener('click', () => { $('rn-cob-error').hidden = true; cargar(true); });
  window.abrirCoberturaRenovacion = abrir;
})();
