const pool = require('./db');
const { normalizarSeccionSst } = require('./accesoSst');
const { correoUsuarioPorId, enviarRecordatorioSst } = require('./email');
const { asegurarAspiranteParaTrabajador } = require('./clouddocsFirmas');

const TIPOS = {
  ARO: { seccion: 'ARO', nombre: 'Análisis de Riesgo por Oficio', tabla: 'Dynamic_aro', id: 'id_aro', fecha: 'fecha_creacion' },
  EVIN: { seccion: 'EVIN', nombre: 'Evaluación de Inducción Corporativa', tabla: 'Dynamic_evin', id: 'id_evin', fecha: 'fecha_creacion' },
  INGE: { seccion: 'INGE', nombre: 'Compromiso de Inducción General', tabla: 'Dynamic_inge', id: 'id_inge', fecha: 'fecha_creacion' },
  PESV: { seccion: 'PESV', nombre: 'Declaración Plan Estratégico de Seguridad Vial', tabla: 'Dynamic_pesv', id: 'id_pesv', fecha: 'fecha_creacion' },
  CPC: { seccion: 'Prueba de Consumo', nombre: 'Prueba de Consumo', tabla: 'Dynamic_pruebaconsumo', id: 'idprueba', fecha: 'fecha_registro' },
  CSST: { seccion: 'Compromiso SST', nombre: 'Compromiso SST', tabla: 'Dynamic_compromisosst', id: 'idcsst', fecha: 'fecha_registro', compromiso: true },
};
const CONCEPTOS = {
  habilitado: 'Habilitar notificaciones de correo en recordatorios de SST',
  roles: 'Roles que pueden enviar recordatorios masivos de SST',
  dias: 'Días mínimos entre recordatorios de SST',
  maximo: 'Máximo de trabajadores por envío de recordatorios SST',
  forzar: 'Roles que pueden reenviar recordatorios SST antes del plazo',
};
const DEFECTOS = { habilitado: '1', roles: 'AdmSst, AnaSst, AuxSst, LiderSst, Sistema, AuxiliarRSst', dias: '7', maximo: '100', forzar: 'Sistema' };
const norm = (v) => String(v == null ? '' : v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
const lista = (v) => String(v || '').split(',').map((x) => norm(x)).filter(Boolean);
const enLista = (v, rol) => !!norm(rol) && lista(v).includes(norm(rol));
const activo = (v) => ['1', 'si', 'true', 'activo', 'habilitado'].includes(norm(v));
const entero = (v, defecto, max) => String(v == null ? '' : v).trim() !== '' && Number.isInteger(Number(v)) && Number(v) >= 0 ? Math.min(Number(v), max) : defecto;
const correoValido = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || '').trim());
const identificacion = (v) => String(v == null ? '' : v).trim();

async function configuracion(rol) {
  const [filas] = await pool.execute('SELECT Concepto, Parametro FROM Config_Parametros WHERE Modulo = ? AND Seccion = ?', ['sst', 'Recordatorios']);
  const valores = { ...DEFECTOS };
  for (const [clave, concepto] of Object.entries(CONCEPTOS)) {
    const fila = filas.find((f) => norm(f.Concepto) === norm(concepto));
    if (fila) valores[clave] = String(fila.Parametro == null ? '' : fila.Parametro);
  }
  return {
    habilitado: activo(valores.habilitado), puede: enLista(valores.roles, rol),
    dias: entero(valores.dias, 7, 365), maximo: Math.max(1, entero(valores.maximo, 100, 500)),
    puedeForzar: enLista(valores.forzar, rol),
  };
}

function alcance(acceso, seccion) {
  const clave = Object.keys(acceso.alcancePorSeccion || {}).find((k) => normalizarSeccionSst(k) === normalizarSeccionSst(seccion));
  return clave ? acceso.alcancePorSeccion[clave] : null;
}

function tiposPermitidos(acceso) {
  return Object.entries(TIPOS).filter(([, t]) => (acceso.secciones || []).some((s) => normalizarSeccionSst(s) === normalizarSeccionSst(t.seccion)));
}

function seleccionarTipos(acceso, tipos) {
  const permitidos = tiposPermitidos(acceso);
  if (!tipos || !tipos.length) return permitidos;
  return permitidos.filter(([clave]) => tipos.includes(clave));
}

function filtrosSql(t, acceso, identificaciones, operacion) {
  const a = alcance(acceso, t.seccion);
  if (!a) return null;
  const op = t.compromiso ? 'v.`Operación`' : "COALESCE(NULLIF(v.`Operación`, ''), NULLIF(t.operacion, ''))";
  const condiciones = [t.compromiso ? 't.firma_trabajador IS NULL' : 't.url_doc IS NULL', 't.' + (t.compromiso ? 'identificaciontrabajador' : 'identificacion') + " IS NOT NULL"];
  const params = [];
  if (!a.sinFiltro) {
    if (!(a.operacionesFiltro || []).length) return null;
    condiciones.push(`${op} IN (${a.operacionesFiltro.map(() => '?').join(',')})`);
    params.push(...a.operacionesFiltro);
  }
  if (operacion) { condiciones.push(`${op} = ?`); params.push(operacion); }
  if (identificaciones && identificaciones.length) {
    condiciones.push(`t.${t.compromiso ? 'identificaciontrabajador' : 'identificacion'} IN (${identificaciones.map(() => '?').join(',')})`);
    params.push(...identificaciones);
  }
  if (!acceso.puedeRetirados) condiciones.push("(v.Estado IS NULL OR UPPER(TRIM(v.Estado)) <> 'RETIRADO')");
  return { condiciones, params, op };
}

async function pendientes(acceso, { tipos = [], identificaciones = [], operacion = '' } = {}, db = pool) {
  const consultas = [];
  const params = [];
  for (const [clave, t] of seleccionarTipos(acceso, tipos)) {
    const f = filtrosSql(t, acceso, identificaciones, operacion);
    if (!f) continue;
    const cedula = `t.${t.compromiso ? 'identificaciontrabajador' : 'identificacion'}`;
    const nombre = 't.nombre_trabajador';
    const cargo = t.compromiso ? 't.cargo_trabajador' : 't.cargo';
    consultas.push(`SELECT ? AS clave, ${cedula} AS identificacion, ${nombre} AS trabajador, ${cargo} AS cargo,
      ${f.op} AS operacion, t.${t.id} AS id, t.id_aspirante AS id_aspirante, a.id_aspirante AS portal_aspirante,
      COALESCE(NULLIF(seg.Email, ''), NULLIF(a.correo_electronico, '')) AS correo, seg.\`Identificación\` AS tiene_segmentacion,
      EXISTS(SELECT 1 FROM Dynamic_renovacion_docs_detalle d WHERE d.identificacion = ${cedula} AND d.origen = 'SST' AND d.documento = ? AND d.id_registro_sst = t.${t.id} AND d.estado <> 'Quitado') AS renovacion
      FROM ${t.tabla} t
      LEFT JOIN \`Maestro_Vinculación\` v ON v.\`Id Vinculación\` = (SELECT v2.\`Id Vinculación\` FROM \`Maestro_Vinculación\` v2 WHERE v2.\`Identificación\` = ${cedula} ORDER BY v2.\`Fecha de Ingreso\` DESC LIMIT 1)
      LEFT JOIN \`Maestro_Segmentación\` seg ON seg.\`Identificación\` = ${cedula}
      LEFT JOIN Dynamic_hv_aspirante a ON a.id_aspirante = (SELECT a2.id_aspirante FROM Dynamic_hv_aspirante a2 WHERE a2.identificacion = ${cedula} ORDER BY a2.fecha_actualizacion DESC, a2.id_aspirante LIMIT 1)
      WHERE ${f.condiciones.join(' AND ')}`);
    params.push(clave, clave, ...f.params);
  }
  if (!consultas.length) return [];
  const [filas] = await db.execute(consultas.join(' UNION ALL '), params);
  return filas;
}

function nombreLimpio(v) { const s = String(v || ''); return (s.includes(' ** ') ? s.split(' ** ').slice(1).join(' ** ') : s).trim(); }

function agrupar(filas) {
  const grupos = new Map();
  for (const f of filas) {
    const id = identificacion(f.identificacion);
    if (!id) continue;
    if (!grupos.has(id)) grupos.set(id, { identificacion: id, trabajador: nombreLimpio(f.trabajador), cargo: f.cargo || '',
      operacion: f.operacion || '', correo: f.correo || '', tieneSegmentacion: !!f.tiene_segmentacion, portalId: f.portal_aspirante || f.id_aspirante || '',
      documentos: [], registros: [], renovacion: false });
    const g = grupos.get(id);
    if (!g.trabajador && f.trabajador) g.trabajador = nombreLimpio(f.trabajador);
    if (!g.correo && f.correo) g.correo = f.correo;
    if (!g.operacion && f.operacion) g.operacion = f.operacion;
    g.tieneSegmentacion = g.tieneSegmentacion || !!f.tiene_segmentacion;
    g.portalId = g.portalId || f.portal_aspirante || f.id_aspirante || '';
    if (f.renovacion) g.renovacion = true;
    if (!g.documentos.includes(f.clave)) g.documentos.push(f.clave);
    g.registros.push({ clave: f.clave, id: f.id, idAspirante: f.id_aspirante });
  }
  return [...grupos.values()].sort((a, b) => a.trabajador.localeCompare(b.trabajador, 'es'));
}

async function historial(identificaciones) {
  if (!identificaciones.length) return new Map();
  const [filas] = await pool.query(`SELECT identificacion, DATE_FORMAT(fecha_envio, '%Y-%m-%d %H:%i') AS fecha,
    TIMESTAMPDIFF(SECOND, fecha_envio, NOW()) AS segundos FROM Dynamic_sst_recordatorio_control WHERE identificacion IN (?)`, [identificaciones]);
  return new Map(filas.map((f) => [String(f.identificacion), f]));
}

function reciente(fila, cfg) { return !!fila && fila.segundos != null && Number(fila.segundos) < cfg.dias * 86400; }

async function seleccionPendiente(identificaciones, db = pool) {
  if (!identificaciones.length) return new Map();
  const [filas] = await db.query(
    `SELECT d.identificacion, d.nombre_documento, d.id_renovacion FROM Dynamic_renovacion_docs_detalle d
      JOIN Dynamic_renovacion_docs r ON r.id_renovacion = d.id_renovacion
      WHERE d.origen = 'Seleccion' AND d.estado = 'Pendiente' AND d.identificacion IN (?) ORDER BY d.nombre_documento`,
    [identificaciones]
  );
  const resultado = new Map();
  for (const f of filas) {
    const id = String(f.identificacion);
    if (!resultado.has(id)) resultado.set(id, []);
    if (!resultado.get(id).some((d) => d.nombre === f.nombre_documento)) resultado.get(id).push({ nombre: f.nombre_documento, renovacion: f.id_renovacion });
  }
  return resultado;
}

async function listar(acceso, cfg, filtros = {}) {
  const grupos = agrupar(await pendientes(acceso, filtros));
  const ids = grupos.map((g) => g.identificacion);
  const [h, seleccion] = await Promise.all([historial(ids), seleccionPendiente(ids)]);
  return grupos.map((g) => {
    const anterior = h.get(g.identificacion);
    const seleccionDocs = seleccion.get(g.identificacion) || [];
    return { ...g, correo: undefined, registros: undefined, portalId: undefined, tieneSegmentacion: undefined, tieneCorreo: correoValido(g.correo),
      documentos: g.documentos.map((clave) => ({ clave, nombre: TIPOS[clave].nombre })),
      seleccion: seleccionDocs.map((d) => d.nombre), renovacion: g.renovacion || !!seleccionDocs.length,
      ultimoEnvio: anterior ? anterior.fecha : null, reciente: reciente(anterior, cfg),
    };
  });
}

function tiposVisibles(acceso) {
  return tiposPermitidos(acceso).map(([clave, t]) => ({ clave, nombre: t.nombre }));
}

async function asociarPortal(g, db = pool) {
  let portal = g.portalId;
  if (!portal) {
    if (!g.tieneSegmentacion) throw new Error('El trabajador no tiene registro de portal.');
    ({ idAspirante: portal } = await asegurarAspiranteParaTrabajador({ identificacion: g.identificacion, usuario: 'SST', db }));
  }
  for (const r of g.registros) {
    if (r.idAspirante && r.idAspirante !== portal) throw new Error('El trabajador tiene documentos vinculados a otro portal.');
    const t = TIPOS[r.clave];
    if (!r.idAspirante) {
      const pendiente = t.compromiso ? 'firma_trabajador IS NULL' : 'url_doc IS NULL';
      await db.execute(`UPDATE ${t.tabla} SET id_aspirante = ? WHERE ${t.id} = ? AND id_aspirante IS NULL AND ${pendiente}`, [portal, r.id]);
    }
  }
  return portal;
}

async function enviar(acceso, cfg, { identificaciones = [], forzar = false, baseUrl = '' } = {}) {
  if (!cfg.habilitado) return { status: 403, error: 'Los recordatorios de correo de SST están deshabilitados.' };
  const ids = [...new Set(identificaciones.map(identificacion).filter(Boolean))];
  if (!ids.length) return { status: 400, error: 'Seleccione al menos un trabajador.' };
  if (ids.length > cfg.maximo) return { status: 400, error: `Seleccione como máximo ${cfg.maximo} trabajadores por envío.` };
  const grupos = agrupar(await pendientes(acceso, { identificaciones: ids }));
  const porId = new Map(grupos.map((g) => [g.identificacion, g]));
  const copia = await correoUsuarioPorId(acceso.usuarioId);
  const resultado = { enviados: 0, omitidos: [], fallidos: [] };
  for (const id of ids) {
    const g = porId.get(id);
    if (!g) { resultado.omitidos.push({ identificacion: id, motivo: 'Sin pendientes en su alcance o ya firmó.' }); continue; }
    try {
      const estado = await pool.withTransaction(async (conn) => {
        await conn.execute('INSERT INTO Dynamic_sst_recordatorio_control (identificacion) VALUES (?) ON DUPLICATE KEY UPDATE identificacion = VALUES(identificacion)', [id]);
        const [[control]] = await conn.execute('SELECT fecha_envio, TIMESTAMPDIFF(SECOND, fecha_envio, NOW()) AS segundos FROM Dynamic_sst_recordatorio_control WHERE identificacion = ? FOR UPDATE', [id]);
        if (reciente(control, cfg) && !(forzar && cfg.puedeForzar)) return { omitido: 'Ya recibió un recordatorio recientemente.' };
        const actual = agrupar(await pendientes(acceso, { identificaciones: [id] }, conn)).find((x) => x.identificacion === id);
        if (!actual) return { omitido: 'Ya no tiene documentos pendientes en su alcance.' };
        if (!correoValido(actual.correo)) return { omitido: 'Sin correo registrado.' };
        const seleccion = (await seleccionPendiente([id], conn)).get(id) || [];
        const portal = await asociarPortal(actual, conn);
        const params = new URLSearchParams({ renovacion: '1' });
        const url = `${String(baseUrl || '').replace(/\/$/, '')}/seleccion/portal/${encodeURIComponent(portal)}?${params}`;
        const nombres = [...new Set([...actual.documentos.map((c) => TIPOS[c].nombre), ...seleccion.map((d) => d.nombre).filter(Boolean)])];
        await enviarRecordatorioSst({ correo: actual.correo.trim(), nombre: actual.trabajador || id, documentos: nombres, url, copia: copia ? [copia] : [] });
        await conn.execute('UPDATE Dynamic_sst_recordatorio_control SET fecha_envio = NOW(), usuario = ? WHERE identificacion = ?', [acceso.usuarioId, id]);
        await conn.execute("INSERT INTO Dynamic_sst_recordatorios (identificacion, usuario, estado, documentos) VALUES (?, ?, 'enviado', ?)",
          [id, acceso.usuarioId, JSON.stringify(nombres)]);
        return { enviado: true };
      });
      if (estado.enviado) resultado.enviados++;
      if (estado.omitido) resultado.omitidos.push({ identificacion: id, trabajador: g.trabajador, motivo: estado.omitido });
    } catch (err) {
      console.error('[SST recordatorios] No se pudo enviar a', id, err.message);
      resultado.fallidos.push({ identificacion: id, trabajador: g.trabajador, motivo: 'No se pudo enviar el correo. Intente de nuevo.' });
      try {
        await pool.execute("INSERT INTO Dynamic_sst_recordatorios (identificacion, usuario, estado, motivo) VALUES (?, ?, 'error', ?)",
          [id, acceso.usuarioId, 'No se pudo enviar el correo.']);
      } catch (e) { console.error('[SST recordatorios] No se pudo registrar el fallo:', e.message); }
    }
  }
  return resultado;
}

module.exports = { TIPOS, CONCEPTOS, DEFECTOS, configuracion, tiposVisibles, listar, enviar, reciente };
