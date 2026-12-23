(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (v) => String(v == null ? '' : v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  const api = '/sst/api/recordatorios-pendientes';
  const st = { lista: [], tipos: [], cfg: {}, seleccion: new Set(), cargando: false, enviando: false, seq: 0, ticket: null };
  const forzar = () => !!($('sr-forzar') && $('sr-forzar').checked);
  const disponible = (t) => t.tieneCorreo && (!t.reciente || forzar());

  async function pedir(url, opciones) {
    const r = await fetch(url, opciones);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'No se pudo completar la solicitud.');
    return d;
  }

  function cargarOpciones() {
    const tipo = $('sr-tipo');
    const op = $('sr-operacion');
    const actualTipo = tipo.value, actualOp = op.value;
    tipo.innerHTML = '<option value="">Todos los documentos</option>' + st.tipos.map((t) => `<option value="${esc(t.clave)}">${esc(t.nombre)}</option>`).join('');
    const operaciones = [...new Set(st.lista.map((t) => t.operacion).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
    op.innerHTML = '<option value="">Todas las operaciones</option>' + operaciones.map((o) => `<option value="${esc(o)}">${esc(o)}</option>`).join('');
    if (st.tipos.some((t) => t.clave === actualTipo)) tipo.value = actualTipo;
    if (operaciones.includes(actualOp)) op.value = actualOp;
  }

  function filtrados() {
    const q = norm($('sr-buscar').value);
    const op = $('sr-operacion').value;
    const tipo = $('sr-tipo').value;
    return st.lista.filter((t) => (!op || t.operacion === op) && (!tipo || t.documentos.some((d) => d.clave === tipo))
      && (!q || norm(`${t.trabajador} ${t.identificacion}`).includes(q)));
  }

  function pintar() {
    const lista = filtrados();
    const visibles = lista.filter(disponible);
    const todos = $('sr-todos');
    todos.checked = !!visibles.length && visibles.every((t) => st.seleccion.has(t.identificacion));
    todos.indeterminate = !todos.checked && visibles.some((t) => st.seleccion.has(t.identificacion));
    todos.disabled = st.enviando || !visibles.length;
    const tbody = $('sr-tbody');
    tbody.innerHTML = lista.length ? lista.map((t) => {
      const puede = disponible(t);
      const estado = !t.tieneCorreo ? 'Sin correo registrado' : t.reciente ? `Recordatorio reciente (${t.ultimoEnvio})` : 'Listo para enviar';
      const docs = [...t.documentos.map((d) => d.nombre), ...(t.seleccion || [])].filter(Boolean);
      return `<tr><td><input type="checkbox" data-id="${esc(t.identificacion)}" aria-label="Seleccionar ${esc(t.trabajador)}" ${st.seleccion.has(t.identificacion) ? 'checked' : ''} ${!puede || st.enviando ? 'disabled' : ''}></td>
        <td><strong>${esc(t.trabajador || t.identificacion)}</strong><span class="sr-docs">CC ${esc(t.identificacion)} · ${esc(t.cargo)}</span></td>
        <td>${esc(t.operacion)}<span class="sr-docs">${esc(docs.join(' · '))}</span></td><td><span class="sr-estado ${!t.tieneCorreo ? 'sr-error' : ''}">${esc(estado)}</span></td></tr>`;
    }).join('') : `<tr><td colspan="4">${st.cargando ? 'Cargando…' : 'No hay trabajadores pendientes con estos filtros.'}</td></tr>`;
    const n = st.seleccion.size;
    $('sr-resumen').textContent = `${lista.length} trabajador(es) con pendientes · ${visibles.length} con correo y disponibles · ${n} seleccionado(s)${st.cfg.maximo ? ` · Máximo ${st.cfg.maximo}` : ''}`;
    $('sr-enviar').disabled = st.enviando || !n || !st.cfg.habilitado;
    $('sr-enviar').textContent = st.enviando ? 'Enviando…' : `Enviar recordatorios (${n})`;
    $('sr-cerrar').disabled = st.enviando;
    $('sr-cancelar').disabled = st.enviando;
  }

  async function cargar() {
    const seq = ++st.seq;
    st.cargando = true;
    if (!st.lista.length) pintar();
    try {
      await CargaSuave.tabla('sr-tbody', async () => {
        const d = await pedir(api);
        if (seq !== st.seq) return;
        st.lista = d.trabajadores || []; st.tipos = d.tipos || []; st.cfg = d;
        cargarOpciones();
        $('sr-forzar-wrap').hidden = !d.puedeForzar;
        $('sr-nota').textContent = `Un correo por trabajador. ${d.dias ? `No se repite antes de ${d.dias} día(s), salvo autorización.` : 'No hay intervalo mínimo.'} Usted queda en copia.`;
      }, 'Cargando pendientes…');
    } catch (e) {
      if (seq === st.seq) showToast(e.message, 'error');
    } finally {
      if (seq === st.seq) { st.cargando = false; pintar(); }
    }
  }

  function abrir() {
    if (st.ticket) return;
    st.seleccion.clear();
    $('sr-resultado').hidden = true;
    if ($('sr-forzar')) $('sr-forzar').checked = false;
    $('sr-modal').style.display = 'flex';
    if (window.registrarModalBack) st.ticket = window.registrarModalBack(cerrar);
    cargar();
  }

  function cerrar() {
    if (st.enviando) return;
    $('sr-modal').style.display = 'none';
    if (window.cerrarModalBack) window.cerrarModalBack(st.ticket);
    st.ticket = null;
  }

  function marcar(id, marcado) {
    if (marcado) {
      if (st.seleccion.size >= st.cfg.maximo && !st.seleccion.has(id)) { showToast(`Máximo ${st.cfg.maximo} trabajadores por envío.`, 'error'); pintar(); return; }
      st.seleccion.add(id);
    } else st.seleccion.delete(id);
    pintar();
  }

  function marcarTodos() {
    if (!$('sr-todos').checked) { filtrados().forEach((t) => st.seleccion.delete(t.identificacion)); pintar(); return; }
    for (const t of filtrados().filter(disponible)) {
      if (st.seleccion.size >= st.cfg.maximo && !st.seleccion.has(t.identificacion)) { showToast(`Se seleccionaron como máximo ${st.cfg.maximo} trabajadores.`, 'info'); break; }
      st.seleccion.add(t.identificacion);
    }
    pintar();
  }

  async function enviar() {
    const ids = [...st.seleccion];
    if (!ids.length || st.enviando) return;
    if (!confirm(`¿Enviar un recordatorio a ${ids.length} trabajador(es)? Cada uno recibirá un solo correo con sus documentos pendientes.${forzar() ? ' Se permitirá reenviar antes del plazo.' : ''}`)) return;
    st.enviando = true; pintar();
    try {
      const d = await pedir(`${api}/enviar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identificaciones: ids, forzar: forzar() }) });
      const detalles = [...(d.omitidos || []).map((x) => `${x.trabajador || x.identificacion}: ${x.motivo}`), ...(d.fallidos || []).map((x) => `${x.trabajador || x.identificacion}: ${x.motivo}`)];
      $('sr-resultado').hidden = false;
      $('sr-resultado').innerHTML = `<strong>${d.enviados} enviado(s) · ${(d.omitidos || []).length} omitido(s) · ${(d.fallidos || []).length} fallo(s)</strong>${detalles.length ? `<ul>${detalles.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`;
      st.seleccion.clear();
      if ($('sr-forzar')) $('sr-forzar').checked = false;
      await cargar();
    } catch (e) { showToast(e.message, 'error'); }
    finally { st.enviando = false; pintar(); }
  }

  const inicial = typeof CONFIG !== 'undefined' && CONFIG.recordatoriosSst;
  if (inicial && inicial.puede) {
    $('sst-btn-recordatorios').hidden = false;
    $('sst-btn-recordatorios').disabled = !inicial.habilitado;
    if (!inicial.habilitado) $('sst-btn-recordatorios').title = 'Los recordatorios de correo están deshabilitados';
  }
  $('sst-btn-recordatorios').addEventListener('click', abrir);
  $('sr-cerrar').addEventListener('click', cerrar);
  $('sr-cancelar').addEventListener('click', cerrar);
  $('sr-modal').addEventListener('click', (e) => { if (e.target === $('sr-modal')) cerrar(); });
  ['sr-buscar', 'sr-tipo', 'sr-operacion'].forEach((id) => $(id).addEventListener(id === 'sr-buscar' ? 'input' : 'change', pintar));
  $('sr-todos').addEventListener('change', marcarTodos);
  $('sr-tbody').addEventListener('change', (e) => { if (e.target.matches('input[data-id]')) marcar(e.target.dataset.id, e.target.checked); });
  $('sr-forzar').addEventListener('change', () => {
    for (const t of st.lista) if (!disponible(t)) st.seleccion.delete(t.identificacion);
    pintar();
  });
  $('sr-enviar').addEventListener('click', enviar);
})();
