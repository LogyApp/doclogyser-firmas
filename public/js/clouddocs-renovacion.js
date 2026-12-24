/**
 * Cloud-Docs › Renovación de documentos.
 * Se escogen documentos de Selección y SST y los trabajadores activos (por Regional, Operación y Cargo); el
 * servidor deja cada documento pendiente en el portal del trabajador, que lo firma desde su enlace. Al firmar,
 * el documento anterior queda en la carpeta con Validación DESACTUALIZADO. Servidor: src/routes/clouddocsRenovacion.js.
 * Usa de la página: CONFIG, openModal, closeModal, showToast, showLoader, hideLoader.
 */
let rnLista = [];          // renovaciones
let rnOpciones = null;     // { documentos: { seleccion, sst }, opsPorRegional, tieneFirma, maxTrabajadores }
let rnCandidatos = [];     // trabajadores de la regional / operación escogida
let rnMarcados = new Set(); // identificaciones marcadas en la lista de candidatos
let rnAgregados = new Map(); // identificacion → trabajador agregado a la renovación
let rnDetalle = null;      // { renovacion, trabajadores }
let rnVista = 'lista';

const rnUrl = (ruta, params = {}) => `/cloud-docs/api/renovacion${ruta}?${new URLSearchParams({ usuario: CONFIG.usuarioId, ...params })}`;
const rnEsc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rnNorm = (v) => String(v == null ? '' : v).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const rnCoincideTrabajador = (t, q) => q.split(/\s+/).every((parte) => rnNorm(`${t.trabajador} ${t.identificacion}`).includes(parte));
const rnTrabajadoresCoincidentes = (r, q) => q ? (r.trabajadoresBusqueda || []).filter((t) => rnCoincideTrabajador(t, q)) : [];

async function rnFetch(url, opciones) {
  const r = await fetch(url, opciones);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || 'No se pudo completar la solicitud.'), { data });
  return data;
}

// ── Listado ──────────────────────────────────────────────────────────────────────────────────────
async function rnCargarLista() {
  rnVolverLista();
  const tbody = document.getElementById('rn-tbody');
  if (!CargaSuave.tieneDatos(tbody)) tbody.innerHTML = '<tr><td colspan="5">Cargando...</td></tr>';
  return CargaSuave.tabla('rn-tbody', async () => {
    try {
      rnLista = await rnFetch(rnUrl(''));
      rnPintarLista();
    } catch (e) {
      tbody.innerHTML = `<tr><td colspan="5" style="color:var(--danger);">${rnEsc(e.message)}</td></tr>`;
    }
  }, 'Cargando…');
}

function rnPintarLista() {
  const q = rnNorm(document.getElementById('rn-buscar').value);
  const filas = rnLista.map((r) => ({ r, coincidencias: rnTrabajadoresCoincidentes(r, q) }))
    .filter(({ r, coincidencias }) => !q || rnNorm(`${r.nombre} ${r.usuarioNombre}`).includes(q) || coincidencias.length);
  const badge = document.getElementById('cd-tab-badge');
  if (badge && activeTab === 'renovacion' && rnVista === 'lista') badge.textContent = `${filas.length} Registros`;
  const tbody = document.getElementById('rn-tbody');
  if (!filas.length) {
    tbody.innerHTML = `<tr><td colspan="5" style="color:var(--text-muted);">${rnLista.length ? 'Ninguna renovación coincide con la búsqueda.' : 'Aún no hay renovaciones. Use "➕ Nueva renovación" para crear la primera.'}</td></tr>`;
    return;
  }
  tbody.innerHTML = filas.map(({ r, coincidencias }) => {
    const pct = r.documentos ? Math.round((r.firmados / r.documentos) * 100) : 0;
    const docs = [r.docs_seleccion ? `${r.docs_seleccion.split(',').length} de Selección` : '', r.docs_sst ? r.docs_sst.split(',').join(', ') : ''].filter(Boolean).join(' · ');
    const coincidentes = coincidencias.length ? `<span class="rn-sub">${coincidencias.slice(0, 3).map((t) => rnEsc(`${t.trabajador || 'Sin nombre'} · CC ${t.identificacion}`)).join('<br>')}${coincidencias.length > 3 ? `<br>+${coincidencias.length - 3} más (ver detalle)` : ''}</span>` : '';
    return `<tr tabindex="0" onclick="rnAbrirDetalle('${rnEsc(r.id_renovacion)}')" onkeydown="if(event.key==='Enter')rnAbrirDetalle('${rnEsc(r.id_renovacion)}')">
      <td><strong>${rnEsc(r.nombre)}</strong><span class="rn-sub">${rnEsc(r.fecha_creacion)}</span></td>
      <td>${rnEsc(docs)}<span class="rn-sub">${r.documentos} por firmar en total</span></td>
      <td>${r.trabajadores}<span class="rn-sub">${r.trabajadores_pendientes ? `${r.trabajadores_pendientes} con pendientes` : 'Todos completos'}</span>${coincidentes}</td>
      <td><div class="rn-barra" title="${pct}%"><span style="width:${pct}%"></span></div><span class="rn-sub">${r.firmados} de ${r.documentos} firmados (${pct}%)</span></td>
      <td>${rnEsc(r.usuarioNombre)}</td>
    </tr>`;
  }).join('');
}

function rnVolverLista() {
  rnMostrarVista('lista');
  rnDetalle = null;
}

function rnMostrarVista(vista) {
  rnVista = vista;
  document.getElementById('rn-vista-lista').style.display = '';
  document.getElementById('rn-vista-detalle').style.display = 'none';
  document.getElementById('rn-vista-cobertura').style.display = vista === 'cobertura' ? '' : 'none';
  if (vista === 'cobertura') document.getElementById('rn-vista-lista').style.display = 'none';
  document.getElementById('rn-nav-lista').classList.toggle('active', vista === 'lista');
  document.getElementById('rn-nav-cobertura').classList.toggle('active', vista === 'cobertura');
  if (vista === 'cobertura' && typeof window.abrirCoberturaRenovacion === 'function') window.abrirCoberturaRenovacion();
}

// ── Detalle ──────────────────────────────────────────────────────────────────────────────────────
async function rnAbrirDetalle(id) {
  const r = rnLista.find((item) => item.id_renovacion === id);
  const q = document.getElementById('rn-buscar').value.trim();
  const coincide = r && rnTrabajadoresCoincidentes(r, rnNorm(q)).length > 0;
  document.getElementById('rn-det-buscar').value = coincide ? q : '';
  document.getElementById('rn-det-estado').value = coincide ? '' : 'pendiente';
  document.getElementById('rn-vista-lista').style.display = 'none';
  document.getElementById('rn-vista-detalle').style.display = '';
  document.getElementById('rn-det-titulo').textContent = 'Cargando...';
  document.getElementById('rn-det-sub').textContent = '';
  document.getElementById('rn-det-tbody').innerHTML = '';
  document.getElementById('rn-btn-eliminar').style.display = 'none';
  try {
    rnDetalle = await rnFetch(rnUrl(`/${encodeURIComponent(id)}`));
    document.getElementById('rn-btn-eliminar').style.display = rnDetalle.puedeEliminar ? '' : 'none';
    rnPintarDetalle();
  } catch (e) {
    document.getElementById('rn-det-titulo').textContent = e.message;
  }
}

function rnPintarDetalle() {
  if (!rnDetalle) return;
  const { renovacion, trabajadores } = rnDetalle;
  const total = trabajadores.reduce((s, t) => s + t.total, 0);
  const firmados = trabajadores.reduce((s, t) => s + t.firmados, 0);
  document.getElementById('rn-det-titulo').textContent = renovacion.nombre;
  document.getElementById('rn-det-sub').textContent = `Creada el ${renovacion.fecha_creacion} · ${trabajadores.length} trabajadores · ${firmados} de ${total} documentos firmados`;
  const q = rnNorm(document.getElementById('rn-det-buscar').value);
  const estado = document.getElementById('rn-det-estado').value;
  const filas = trabajadores.filter((t) => {
    if (estado === 'pendiente' && t.firmados >= t.total) return false;
    if (estado === 'completo' && t.firmados < t.total) return false;
    return !q || rnCoincideTrabajador(t, q) || rnNorm(`${t.trabajador} ${t.identificacion} ${t.operacion} ${t.cargo}`).includes(q);
  });
  const tbody = document.getElementById('rn-det-tbody');
  if (!filas.length) {
    tbody.innerHTML = `<tr><td colspan="5" style="color:var(--text-muted);">${estado === 'pendiente' ? 'Nadie tiene documentos pendientes.' : 'Ningún trabajador coincide.'}</td></tr>`;
    return;
  }
  tbody.innerHTML = filas.map((t) => {
    const chips = t.docs.map((d) => {
      const clase = d.estado === 'Firmado' ? 'firmado' : d.estado === 'Quitado' ? 'quitado' : 'pendiente';
      const icono = d.estado === 'Firmado' ? '✓' : d.estado === 'Quitado' ? '' : '⏳';
      const titulo = d.estado === 'Firmado' ? `Firmado ${d.fechaFirma || ''}` : d.estado === 'Quitado' ? 'Quitado de la renovación' : 'Pendiente de firma';
      const quitar = d.estado === 'Pendiente' ? `<button type="button" title="Quitar este documento de la renovación" onclick="event.stopPropagation(); rnQuitarDocumento(${d.id}, '${rnEsc(d.nombre).replace(/'/g, '&#39;')}')">×</button>` : '';
      return `<span class="rn-chip ${clase}" title="${rnEsc(titulo)}">${icono} ${rnEsc(d.nombre)}${quitar}</span>`;
    }).join('');
    const pct = t.total ? Math.round((t.firmados / t.total) * 100) : 0;
    const completo = t.total && t.firmados >= t.total;
    const tel = rnTelefonoWhatsapp(t.telefono);
    return `<tr style="cursor:default;">
      <td><strong>${rnEsc(t.trabajador)}</strong><span class="rn-sub">CC ${rnEsc(t.identificacion)} · ${rnEsc(t.cargo)}</span></td>
      <td>${rnEsc(t.operacion)}<span class="rn-sub">${rnEsc(t.regional)}</span></td>
      <td style="white-space:normal;">${chips}</td>
      <td><div class="rn-barra"><span style="width:${pct}%"></span></div><span class="rn-sub">${t.firmados} de ${t.total}</span></td>
      <td>
        <div class="rn-acciones">
          <button type="button" class="rn-btn" title="Copiar el enlace del portal" onclick="rnCopiarEnlace('${rnEsc(t.identificacion)}')">🔗 <span>Copiar</span></button>
          <button type="button" class="rn-btn whatsapp" ${tel && !completo ? '' : 'disabled'} title="${tel ? 'Abrir WhatsApp con el mensaje listo' : 'Sin celular registrado'}" onclick="rnWhatsapp('${rnEsc(t.identificacion)}')">💬 <span>WhatsApp</span></button>
          <button type="button" class="rn-btn" ${t.correo && !completo ? '' : 'disabled'} title="${t.correo ? rnEsc(t.correo) : 'Sin correo registrado'}" onclick="rnCorreo('${rnEsc(t.identificacion)}')">📧 <span>Correo</span></button>
        </div>
        <span class="rn-sub">${rnEsc(t.telefono || 'Sin celular')}${t.correo ? ' · ' + rnEsc(t.correo) : ' · Sin correo'}
          <button type="button" class="rn-editar-contacto" title="Editar celular y correo" onclick="rnEditarContacto('${rnEsc(t.identificacion)}')">✏️ Editar</button></span>
      </td>
    </tr>`;
  }).join('');
}

// ── Editar celular y correo (POST /cloud-docs/api/trabajador/:id/actualizar-contacto → Maestro_Segmentación) ──
let rnContactoId = null;
function rnEditarContacto(identificacion) {
  const t = rnTrabajador(identificacion);
  if (!t) return;
  rnContactoId = identificacion;
  document.getElementById('rn-contacto-nombre').textContent = `${t.trabajador} · CC ${t.identificacion}`;
  document.getElementById('rn-contacto-telefono').value = t.telefono || '';
  document.getElementById('rn-contacto-correo').value = t.correo || '';
  document.getElementById('rn-contacto-error').textContent = '';
  openModal('modal-renovacion-contacto');
}

async function rnGuardarContacto() {
  const t = rnTrabajador(rnContactoId);
  if (!t) return;
  const telefono = document.getElementById('rn-contacto-telefono').value.replace(/\D/g, '');
  const correo = document.getElementById('rn-contacto-correo').value.trim();
  const error = document.getElementById('rn-contacto-error');
  if (telefono && !/^\d{7,15}$/.test(telefono)) { error.textContent = 'El celular debe tener entre 7 y 15 dígitos.'; return; }
  if (correo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) { error.textContent = 'El correo no tiene un formato válido.'; return; }
  const btn = document.getElementById('rn-contacto-guardar');
  btn.disabled = true; btn.textContent = 'Guardando...';
  try {
    await rnFetch(`/cloud-docs/api/trabajador/${encodeURIComponent(t.identificacion)}/actualizar-contacto`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usuario: CONFIG.usuarioId, telefono, correo }),
    });
    t.telefono = telefono;
    t.correo = correo;
    closeModal('modal-renovacion-contacto');
    rnPintarDetalle();
    showToast('Contacto actualizado');
  } catch (e) {
    error.textContent = e.message;
  } finally {
    btn.disabled = false; btn.textContent = 'Guardar';
  }
}

const rnTrabajador = (identificacion) => (rnDetalle ? rnDetalle.trabajadores.find((t) => t.identificacion === identificacion) : null);

// Celular para wa.me: los de 10 dígitos de Colombia (3xx…) llevan el 57 adelante
function rnTelefonoWhatsapp(telefono) {
  const d = String(telefono || '').replace(/\D/g, '');
  if (d.length === 10 && d.startsWith('3')) return `57${d}`;
  if (d.length === 12 && d.startsWith('57')) return d;
  return d.length >= 10 ? d : '';
}

function rnMensaje(t) {
  const nombre = String(t.trabajador || '').split(/\s+/)[0] || '';
  const pendientes = t.docs.filter((d) => d.estado === 'Pendiente').map((d) => `• ${d.nombre}`).join('\n');
  return `Hola ${nombre}, te saludamos de LOGYSER.\n\nNecesitamos que firmes la actualización de estos documentos:\n${pendientes}\n\nIngresa con este enlace y firma tus documentos en un solo recorrido; si tienes SST habilitados, podrás continuar con ellos:\n${t.portalUrl}\n\n¡Gracias!`;
}

async function rnCopiarEnlace(identificacion) {
  const t = rnTrabajador(identificacion);
  if (!t) return;
  try {
    await navigator.clipboard.writeText(t.portalUrl);
  } catch (e) {
    const ta = document.createElement('textarea');
    ta.value = t.portalUrl; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (e2) { /* sin portapapeles */ }
    ta.remove();
  }
  showToast(`Enlace de ${t.trabajador} copiado`);
}

function rnWhatsapp(identificacion) {
  const t = rnTrabajador(identificacion);
  const tel = t && rnTelefonoWhatsapp(t.telefono);
  if (!tel) return showToast('El trabajador no tiene celular registrado', 'error');
  window.open(`https://wa.me/${tel}?text=${encodeURIComponent(rnMensaje(t))}`, '_blank', 'noopener');
}

async function rnEnviarCorreos(identificaciones) {
  const etiqueta = identificaciones ? 'Enviando correo...' : 'Enviando correos a los pendientes...';
  showLoader(etiqueta);
  try {
    const r = await rnFetch(rnUrl(`/${encodeURIComponent(rnDetalle.renovacion.id_renovacion)}/correo`), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(identificaciones ? { identificaciones } : {}),
    });
    const fallos = r.fallidos || [];
    if (fallos.length) {
      alert(`Correos enviados: ${r.enviados}\nNo enviados: ${fallos.length}\n\n${fallos.slice(0, 15).map((f) => `• ${f.trabajador}: ${f.motivo}`).join('\n')}${fallos.length > 15 ? `\n… y ${fallos.length - 15} más` : ''}`);
    } else {
      showToast(`Correo${r.enviados === 1 ? '' : 's'} enviado${r.enviados === 1 ? '' : 's'}: ${r.enviados}`);
    }
  } catch (e) {
    showToast(e.message, 'error');
  } finally {
    hideLoader();
  }
}
function rnCorreo(identificacion) { rnEnviarCorreos([identificacion]); }
function rnCorreoPendientes() {
  if (!rnDetalle) return;
  const n = rnDetalle.trabajadores.filter((t) => t.firmados < t.total).length;
  if (!n) return showToast('Nadie tiene documentos pendientes');
  if (!confirm(`¿Enviar el correo con el enlace del portal a los ${n} trabajadores con documentos pendientes? (Los que no tienen correo se omiten.)`)) return;
  rnEnviarCorreos(null);
}

async function rnQuitarDocumento(idDetalle, nombre) {
  if (!confirm(`¿Quitar "${nombre}" de esta renovación? Dejará de aparecer para firmar en el portal del trabajador.`)) return;
  try {
    await rnFetch(rnUrl(`/detalle/${idDetalle}`), { method: 'DELETE' });
    showToast('Documento quitado');
    await rnAbrirDetalle(rnDetalle.renovacion.id_renovacion);
  } catch (e) {
    showToast(e.message, 'error');
  }
}

// Eliminar la renovación completa (Config_Parametros CloudDocs / RenovacionDocs; sin fila, Sistema)
async function rnEliminarRenovacion() {
  if (!rnDetalle) return;
  const { renovacion, trabajadores } = rnDetalle;
  const docs = trabajadores.flatMap((t) => t.docs);
  const pendientes = docs.filter((d) => d.estado === 'Pendiente').length;
  const firmados = docs.filter((d) => d.estado === 'Firmado').length;
  const msg = `¿Eliminar la renovación "${renovacion.nombre}"?\n\n`
    + `• ${pendientes} documentos pendientes dejarán de aparecer en el portal de los trabajadores.\n`
    + `• ${firmados} documentos ya firmados se conservan en la carpeta de cada trabajador.\n\n`
    + 'Se borra el registro de seguimiento de la renovación (queda en Auditoría). Esta acción no se puede deshacer.';
  if (!confirm(msg)) return;
  showLoader('Eliminando renovación...');
  try {
    const r = await rnFetch(rnUrl(`/${encodeURIComponent(renovacion.id_renovacion)}`), { method: 'DELETE' });
    showToast(`Renovación eliminada: ${r.quitados} pendientes quitados, ${r.firmados} firmados conservados`);
    await rnCargarLista();
  } catch (e) {
    showToast(e.message, 'error');
  } finally {
    hideLoader();
  }
}

function rnDescargarExcel() {
  if (!rnDetalle) return;
  window.location.href = rnUrl(`/${encodeURIComponent(rnDetalle.renovacion.id_renovacion)}/excel`);
}

// ── Nueva renovación ─────────────────────────────────────────────────────────────────────────────
async function rnAbrirNueva() {
  try {
    await rnAbrirNuevaInterno();
  } catch (e) {
    console.error('[Renovación] No se pudo abrir la nueva renovación:', e);
    try { hideLoader(); } catch (e2) { /* sin loader */ }
    alert(`No se pudo abrir la nueva renovación: ${e.message}`);
  }
}

async function rnAbrirNuevaInterno() {
  if (!rnOpciones) {
    showLoader('Cargando documentos...');
    try { rnOpciones = await rnFetch(rnUrl('/opciones')); } finally { hideLoader(); }
  }
  document.getElementById('rn-nombre').value = '';
  const casilla = (tipo, valor, texto) => `<label class="rn-check"><input type="checkbox" data-tipo="${tipo}" value="${rnEsc(valor)}" onchange="rnActualizarResumen()"> ${rnEsc(texto)}</label>`;
  document.getElementById('rn-docs-seleccion').innerHTML = rnOpciones.documentos.seleccion.map((d) => casilla('sel', d.id, d.nombre)).join('');
  document.getElementById('rn-docs-sst').innerHTML = rnOpciones.documentos.sst.map((d) => casilla('sst', d.clave, d.nombre)).join('');
  const regSel = document.getElementById('rn-regional');
  const regionales = Object.keys(rnOpciones.opsPorRegional || {}).sort();
  regSel.innerHTML = '<option value="">Seleccione…</option>' + regionales.map((r) => `<option value="${rnEsc(r)}">${rnEsc(r)}</option>`).join('');
  if (regionales.length === 1) regSel.value = regionales[0];
  rnCandidatos = []; rnMarcados = new Set(); rnAgregados = new Map();
  document.getElementById('rn-filtro').value = '';
  rnCambioRegional();
  rnPintarAgregados();
  openModal('modal-renovacion');
}

function rnCambioRegional() {
  const regional = document.getElementById('rn-regional').value;
  const ops = regional ? (rnOpciones.opsPorRegional[regional] || []) : [];
  const opSel = document.getElementById('rn-operacion');
  opSel.innerHTML = '<option value="">Todas</option>' + ops.slice().sort().map((o) => `<option value="${rnEsc(o)}">${rnEsc(o)}</option>`).join('');
  rnCargarTrabajadores();
}

async function rnCargarTrabajadores() {
  const regional = document.getElementById('rn-regional').value;
  const operacion = document.getElementById('rn-operacion').value;
  const wrap = document.getElementById('rn-candidatos-wrap');
  rnMarcados = new Set();
  if (!regional && !operacion) { rnCandidatos = []; wrap.style.display = 'none'; return; }
  wrap.style.display = '';
  document.getElementById('rn-candidatos').innerHTML = '<div style="padding:12px; color:var(--text-muted);">Cargando trabajadores...</div>';
  try {
    const params = {};
    if (regional) params.regional = regional;
    if (operacion) params.operacion = operacion;
    rnCandidatos = await rnFetch(rnUrl('/trabajadores', params));
  } catch (e) {
    rnCandidatos = [];
    document.getElementById('rn-candidatos').innerHTML = `<div style="padding:12px; color:var(--danger);">${rnEsc(e.message)}</div>`;
    return;
  }
  const cargoSel = document.getElementById('rn-cargo');
  const cargoAntes = cargoSel.value;
  const cargos = [...new Set(rnCandidatos.map((t) => t.cargo).filter(Boolean))].sort();
  cargoSel.innerHTML = '<option value="">Todos los cargos</option>' + cargos.map((c) => `<option value="${rnEsc(c)}">${rnEsc(c)}</option>`).join('');
  if (cargos.includes(cargoAntes)) cargoSel.value = cargoAntes;
  rnPintarCandidatos();
}

function rnCandidatosVisibles() {
  const cargo = document.getElementById('rn-cargo').value;
  const q = rnNorm(document.getElementById('rn-filtro').value);
  return rnCandidatos.filter((t) => (!cargo || t.cargo === cargo) && (!q || rnCoincideTrabajador(t, q)));
}

function rnPintarCandidatos() {
  const lista = rnCandidatosVisibles();
  const cont = document.getElementById('rn-candidatos');
  document.getElementById('rn-todos').checked = lista.length > 0 && lista.every((t) => rnMarcados.has(t.identificacion) || rnAgregados.has(t.identificacion));
  if (!lista.length) { cont.innerHTML = '<div style="padding:12px; color:var(--text-muted);">No hay trabajadores activos con estos filtros.</div>'; rnActualizarBotonAgregar(); return; }
  cont.innerHTML = lista.map((t) => {
    const ya = rnAgregados.has(t.identificacion);
    return `<label class="rn-check" style="${ya ? 'opacity:.55;' : ''}">
      <input type="checkbox" ${ya || rnMarcados.has(t.identificacion) ? 'checked' : ''} ${ya ? 'disabled' : ''} onchange="rnMarcar('${rnEsc(t.identificacion)}', this.checked)">
      <span>${rnEsc(t.trabajador)}<span class="rn-sub">CC ${rnEsc(t.identificacion)} · ${rnEsc(t.cargo)} · ${rnEsc(t.operacion)}${ya ? ' · ya agregado' : ''}</span></span>
    </label>`;
  }).join('');
  rnActualizarBotonAgregar();
}

function rnMarcar(identificacion, marcado) {
  if (marcado) rnMarcados.add(identificacion); else rnMarcados.delete(identificacion);
  rnActualizarBotonAgregar();
}
function rnMarcarTodos(marcado) {
  rnCandidatosVisibles().forEach((t) => { if (!rnAgregados.has(t.identificacion)) { if (marcado) rnMarcados.add(t.identificacion); else rnMarcados.delete(t.identificacion); } });
  rnPintarCandidatos();
}
function rnActualizarBotonAgregar() {
  const n = [...rnMarcados].filter((id) => !rnAgregados.has(id)).length;
  const btn = document.getElementById('rn-btn-agregar');
  btn.textContent = n ? `Agregar seleccionados (${n})` : 'Agregar seleccionados';
  btn.disabled = !n;
}

function rnAgregarMarcados() {
  const max = (rnOpciones && rnOpciones.maxTrabajadores) || 500;
  for (const id of rnMarcados) {
    if (rnAgregados.size >= max) { showToast(`Máximo ${max} trabajadores por renovación`, 'error'); break; }
    const t = rnCandidatos.find((x) => x.identificacion === id);
    if (t) rnAgregados.set(id, t);
  }
  rnMarcados = new Set();
  rnPintarCandidatos();
  rnPintarAgregados();
}

function rnQuitarAgregado(identificacion) {
  rnAgregados.delete(identificacion);
  rnPintarCandidatos();
  rnPintarAgregados();
}
function rnQuitarTodos() {
  if (rnAgregados.size && !confirm(`¿Quitar los ${rnAgregados.size} trabajadores agregados?`)) return;
  rnAgregados = new Map();
  rnPintarCandidatos();
  rnPintarAgregados();
}

function rnPintarAgregados() {
  document.getElementById('rn-agregados-titulo').textContent = `Trabajadores agregados (${rnAgregados.size})`;
  const cont = document.getElementById('rn-agregados');
  if (!rnAgregados.size) {
    cont.innerHTML = '<div style="padding:12px; color:var(--text-muted); font-size:.84rem;">Escoja la regional u operación, marque los trabajadores y presione "Agregar seleccionados".</div>';
  } else {
    cont.innerHTML = [...rnAgregados.values()].map((t) => `<div class="rn-check" style="justify-content:space-between; cursor:default;">
      <span>${rnEsc(t.trabajador)}<span class="rn-sub">CC ${rnEsc(t.identificacion)} · ${rnEsc(t.cargo)} · ${rnEsc(t.operacion)}</span></span>
      <button type="button" class="rn-btn" title="Quitar" onclick="rnQuitarAgregado('${rnEsc(t.identificacion)}')">✕</button>
    </div>`).join('');
  }
  rnActualizarResumen();
}

function rnDocsMarcados() {
  const marcados = [...document.querySelectorAll('#modal-renovacion input[data-tipo]:checked')];
  return {
    docsSeleccion: marcados.filter((i) => i.dataset.tipo === 'sel').map((i) => Number(i.value)),
    docsSst: marcados.filter((i) => i.dataset.tipo === 'sst').map((i) => i.value),
  };
}

function rnActualizarResumen() {
  const { docsSeleccion, docsSst } = rnDocsMarcados();
  const nDocs = docsSeleccion.length + docsSst.length;
  document.getElementById('rn-aviso-firma').style.display =
    rnOpciones && !rnOpciones.tieneFirma && docsSst.some((c) => ['EVIN', 'INGE', 'CSST'].includes(c)) ? '' : 'none';
  document.getElementById('rn-resumen').textContent = nDocs && rnAgregados.size
    ? `${nDocs} documento${nDocs === 1 ? '' : 's'} × ${rnAgregados.size} trabajador${rnAgregados.size === 1 ? '' : 'es'} (los que no apliquen se omiten y se avisa)`
    : 'Escoja los documentos y agregue los trabajadores.';
}

async function rnCrear() {
  const nombre = document.getElementById('rn-nombre').value.trim();
  const { docsSeleccion, docsSst } = rnDocsMarcados();
  if (!nombre) return showToast('Escriba el nombre o motivo de la renovación', 'error');
  if (!docsSeleccion.length && !docsSst.length) return showToast('Escoja al menos un documento', 'error');
  if (!rnAgregados.size) return showToast('Agregue al menos un trabajador', 'error');
  const n = docsSeleccion.length + docsSst.length;
  if (!confirm(`Se dejarán ${n} documento(s) por firmar a ${rnAgregados.size} trabajador(es). El documento que ya tienen se conserva y queda DESACTUALIZADO cuando firmen el nuevo. ¿Crear la renovación?`)) return;
  const btn = document.getElementById('rn-btn-crear');
  btn.disabled = true;
  showLoader(`Creando la renovación para ${rnAgregados.size} trabajador(es)...`);
  try {
    const r = await rnFetch(rnUrl(''), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nombre, docsSeleccion, docsSst, identificaciones: [...rnAgregados.keys()] }),
    });
    closeModal('modal-renovacion');
    rnMostrarResultado(r);
    rnOpciones = null;
    await rnCargarLista();
    if (r.idRenovacion) rnAbrirDetalle(r.idRenovacion);
  } catch (e) {
    if (e.data && e.data.omitidos && e.data.omitidos.length) rnMostrarResultado(e.data);
    else showToast(e.message, 'error');
  } finally {
    btn.disabled = false;
    hideLoader();
  }
}

function rnMostrarResultado(r) {
  const omitidos = r.omitidos || [];
  const cabecera = r.ok
    ? `<p style="margin:0 0 12px;">✅ Se dejaron <strong>${r.creados}</strong> documento(s) por firmar a <strong>${r.trabajadores}</strong> trabajador(es). Ahora envíeles el enlace de su portal por WhatsApp o correo desde la lista.</p>`
    : `<p style="margin:0 0 12px; color:var(--danger);">${rnEsc(r.error || 'No se generó ningún documento.')}</p>`;
  const tabla = omitidos.length ? `
    <p style="margin:0 0 6px; font-weight:700;">Omitidos (${omitidos.length})</p>
    <div class="rn-lista" style="max-height:320px;">
      ${omitidos.map((o) => `<div class="rn-check" style="cursor:default; display:block;">
        <strong>${rnEsc(o.trabajador || o.identificacion)}</strong>${o.documento ? ` — ${rnEsc(o.documento)}` : ''}
        <span class="rn-sub">CC ${rnEsc(o.identificacion)} · ${rnEsc(o.motivo)}</span>
      </div>`).join('')}
    </div>` : '';
  document.getElementById('rn-resultado-cuerpo').innerHTML = cabecera + tabla;
  openModal('modal-renovacion-resultado');
}
