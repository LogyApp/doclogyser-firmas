// ── Cloud-Docs › Renovación de documentos ────────────────────────────────────────────────────────
// Volver a firmar documentos que el trabajador activo ya tiene (por ejemplo para una auditoría):
//   · Selección: "3. Documentos para Firmas" de Config_Doc_Trabajador (Acta, Tratamiento de datos, …).
//   · SST: Prueba de Consumo, ARO, EVIN, INGE, Compromiso SST y PESV (los de docSstPortal).
// Una renovación tiene una fila por trabajador y documento (Dynamic_renovacion_docs_detalle). El trabajador
// firma desde un enlace propio (/seleccion/portal/:id_aspirante?renovacion=:id), sin soporte ni hoja de vida.
// El portal general de Cloud-Docs › Trabajadores sigue disponible con ?portal=general:
//   · Selección: mientras haya una renovación pendiente, el portal y la firma única muestran el documento
//     para firmar aunque ya esté firmado o aprobado (pendientesSeleccion / pendienteSeleccion). Al firmar, el
//     PDF va con un nombre nuevo (sufijoArchivo) para no pisar el anterior, el anterior queda DESACTUALIZADO
//     y el nuevo entra a Maestro_docTrabajador (antesDeSincronizarSeleccion / despuesDeFirmarSeleccion).
//   · SST: se crea un registro nuevo en la tabla SST (o se usa uno pendiente), que pasa a ser el último del
//     portal. Al firmarse, conciliar() marca el documento anterior DESACTUALIZADO y la fila como Firmada.
//     EVIN e INGE borran su documento anterior al registrar el nuevo: antes de borrar llaman a
//     antesDeRegistrarSst() para que el anterior quede DESACTUALIZADO (y su borrado lo salta).
// El documento anterior nunca se borra: queda en Maestro_docTrabajador con Validación = 'DESACTUALIZADO'.
// Tablas: migraciones/2026-12-07_clouddocs_renovacion_documentos.sql. Rutas: routes/clouddocsRenovacion.js.
const crypto = require('crypto');
const pool = require('./db');
const docSst = require('./docSstPortal');
const configGeneral = require('./configClouddocsGeneral');
const { obtenerDocsSeleccion, obtenerDocsFirmaParaOperacion, ID_OTROSI_ACOSO, obtenerDocOtrosiAcoso } = require('./docsSeleccion');

const CONCEPTO_LIMITE_OTROSI = 'Fecha límite de ingreso para exigir Otrosí Acoso Sexual y VBG';
const LIMITE_OTROSI_DEFECTO = '2026-12-29';

async function fechaLimiteIngresoOtrosi() {
  let limite = LIMITE_OTROSI_DEFECTO;
  try {
    const [[r]] = await pool.execute(
      "SELECT Parametro FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'RenovacionDocs' AND Concepto = ? LIMIT 1",
      [CONCEPTO_LIMITE_OTROSI]
    );
    if (r) limite = String(r.Parametro || '').trim();
  } catch (e) {
    console.error('[renovacionDocs] No se pudo leer fecha límite Otrosí:', e.message);
  }
  const m = limite.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : '';
}

function aplicaOtrosiAcoso(fechaIngreso, limite) {
  if (!limite) return true;
  const f = String(fechaIngreso || '').match(/^(\d{4}-\d{2}-\d{2})/);
  if (!f) return true;
  return f[1] <= limite;
}

const SECCION_MENU = 'RenovacionDocs';
const MAX_TRABAJADORES = 500; // Valor por defecto; el real viene de configClouddocsGeneral.maxTrabajadoresRenovacion()
const DESACTUALIZADO = 'DESACTUALIZADO';

// Documentos SST: TipoDocumento en Maestro_docTrabajador y su tabla
const SST = {
  CPC: { tipo: 19, tabla: 'Dynamic_pruebaconsumo', id: 'idprueba', fecha: 'fecha_registro', firmo: 'url_doc IS NOT NULL', fechaFirma: 'fecha_firma' },
  ARO: { tipo: 7, tabla: 'Dynamic_aro', id: 'id_aro', fecha: 'fecha_creacion', firmo: 'url_doc IS NOT NULL', fechaFirma: 'fecha_firma' },
  EVIN: { tipo: 29, tabla: 'Dynamic_evin', id: 'id_evin', fecha: 'fecha_creacion', firmo: 'url_doc IS NOT NULL', fechaFirma: 'fecha_firma' },
  INGE: { tipo: 32, tabla: 'Dynamic_inge', id: 'id_inge', fecha: 'fecha_creacion', firmo: 'url_doc IS NOT NULL', fechaFirma: 'fecha_firma' },
  // Compromiso SST: para el trabajador queda firmado apenas firma; el PDF sale cuando firma el responsable
  CSST: { tipo: 72, tabla: 'Dynamic_compromisosst', id: 'idcsst', fecha: 'fecha_registro', firmo: '(url_doc IS NOT NULL OR firma_trabajador IS NOT NULL)', fechaFirma: 'fecha_firma_trabajador' },
  PESV: { tipo: 96, tabla: 'Dynamic_pesv', id: 'id_pesv', fecha: 'fecha_creacion', firmo: 'url_doc IS NOT NULL', fechaFirma: 'fecha_firma' },
};

function normalizar(v) {
  return String(v == null ? '' : v).normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
}

// Maestro_Vinculación.Trabajador viene como "cédula ** NOMBRE": queda solo el nombre
function nombreLimpio(trabajador) {
  const t = String(trabajador || '');
  const i = t.indexOf(' ** ');
  return (i >= 0 ? t.slice(i + 4) : t).trim();
}

// 'AAAA-MM-DD HH:MM:SS' en hora de Bogotá
function ahoraBogota() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour === '24' ? '00' : p.hour}:${p.minute}:${p.second}`;
}

// Parte del nombre del PDF renovado: el anterior conserva su archivo (ej. ".R20261207153000")
function sufijoArchivo() {
  return `.R${ahoraBogota().replace(/\D/g, '')}`;
}

// ¿El rol entra a la pestaña? (Maestro_Menu clouddocs / RenovacionDocs)
function tieneSeccion(acceso) {
  return !!acceso && (acceso.secciones || []).some((s) => normalizar(s) === normalizar(SECCION_MENU));
}

function enAlcance(acceso, operacion) {
  if (acceso.sinFiltro) return true;
  const op = normalizar(operacion);
  return (acceso.operacionesFiltro || []).some((o) => normalizar(o) === op);
}

// Documentos que se pueden renovar
async function documentosDisponibles() {
  const [{ firmas }, otrosi] = await Promise.all([obtenerDocsSeleccion(), obtenerDocOtrosiAcoso()]);
  const seleccion = firmas.map((d) => ({ id: d.id, nombre: d.etiqueta || d.nombre, prefijo: d.prefijo }));
  if (otrosi && !seleccion.some((d) => d.id === otrosi.id)) {
    seleccion.unshift({ id: otrosi.id, nombre: otrosi.etiqueta || otrosi.nombre, prefijo: otrosi.prefijo });
  }
  return {
    seleccion,
    sst: docSst.DOCS.map((d) => ({ clave: d.clave, nombre: d.nombre })),
  };
}

// Documento vigente del trabajador (el que quedaría DESACTUALIZADO al renovar)
async function documentoVigente(identificacion, tipoDocumento) {
  const [[r]] = await pool.execute(
    `SELECT Doc FROM Maestro_docTrabajador
      WHERE \`Identificación\` = ? AND TipoDocumento = ? AND COALESCE(\`Validación\`, '') NOT IN ('DESACTUALIZADO', 'ERROR')
      ORDER BY FechaRegistro DESC LIMIT 1`,
    [identificacion, String(tipoDocumento)]
  );
  return r ? r.Doc : null;
}

// Marca DESACTUALIZADO los documentos de ese tipo que ya tenía el trabajador al crear la renovación
async function desactualizarAnteriores(identificacion, tipoDocumento, fechaCorte, docNuevo = '') {
  const [r] = await pool.execute(
    `UPDATE Maestro_docTrabajador SET \`Validación\` = ?
      WHERE \`Identificación\` = ? AND TipoDocumento = ? AND FechaRegistro < ?
        AND COALESCE(Doc, '') <> ? AND COALESCE(\`Validación\`, '') <> ?`,
    [DESACTUALIZADO, identificacion, String(tipoDocumento), fechaCorte, docNuevo || '', DESACTUALIZADO]
  );
  return r.affectedRows;
}

// ── Crear ────────────────────────────────────────────────────────────────────────────────────────
// trabajadores: identificaciones. Devuelve { ok, idRenovacion, creados, omitidos: [{ identificacion, trabajador, motivo }] }
async function crear({ nombre, docsSeleccion = [], docsSst = [], identificaciones = [], acceso }) {
  const usuarioId = acceso.usuarioId;
  const titulo = String(nombre || '').trim().slice(0, 150);
  if (!titulo) return { status: 400, error: 'Escriba el nombre o motivo de la renovación (ej. Auditoría cliente X).' };
  const disponibles = await documentosDisponibles();
  const idsSel = [...new Set((docsSeleccion || []).map(Number))].filter((id) => disponibles.seleccion.some((d) => d.id === id));
  const clavesSst = docSst.DOCS.map((d) => d.clave).filter((c) => (docsSst || []).includes(c));
  if (!idsSel.length && !clavesSst.length) return { status: 400, error: 'Escoja al menos un documento.' };
  const cedulas = [...new Set((identificaciones || []).map((x) => String(x).trim()).filter((x) => /^\d+$/.test(x)))];
  if (!cedulas.length) return { status: 400, error: 'Agregue al menos un trabajador.' };
  // Máximo: Config_Parametros CloudDocs / RenovacionDocs (sin la fila, MAX_TRABAJADORES = 500)
  const maxTrab = await configGeneral.maxTrabajadoresRenovacion();
  if (cedulas.length > maxTrab) return { status: 400, error: `Máximo ${maxTrab} trabajadores por renovación.` };
  if (clavesSst.length) {
    const permiso = await docSst.puedeHabilitar(usuarioId);
    if (!permiso.puede) return { status: 403, error: 'Su rol no puede habilitar documentos SST (Config_Parametros sst / General).' };
  }

  const idRenovacion = crypto.randomUUID();
  const fecha = ahoraBogota();
  await pool.execute(
    `INSERT INTO Dynamic_renovacion_docs (id_renovacion, nombre, docs_seleccion, docs_sst, usuario, fecha_creacion)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [idRenovacion, titulo, idsSel.join(',') || null, clavesSst.join(',') || null, String(usuarioId).slice(0, 50), fecha]
  );

  const { asegurarAspiranteParaTrabajador } = require('./clouddocsFirmas');
  const { obtenerManualPublicado } = require('./manualFunciones');
  const aplicablesPorOperacion = new Map();
  const manualPorCargo = new Map();
  // Documentos de Selección que solo aplican a cargos operativos (Config_Cargo_Laboral.Grupo Nomina = 'Operativo')
  let soloOperativos = new Set(['SEOP']);
  const cargosOperativos = new Set();
  if (idsSel.length) {
    try {
      const [[pSoloOp]] = await pool.execute(
        "SELECT Parametro FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'RenovacionDocs' AND Concepto = 'Documentos de Selección solo para cargos operativos' LIMIT 1"
      );
      if (pSoloOp) {
        soloOperativos = new Set(String(pSoloOp.Parametro || '').split(',').map((x) => x.trim().toUpperCase()).filter(Boolean));
      }
      if (soloOperativos.size) {
        const [cRows] = await pool.execute('SELECT Cargo, `Grupo Nomina` AS grupo FROM Config_Cargo_Laboral');
        cRows.filter((r) => normalizar(r.grupo) === 'operativo').forEach((r) => cargosOperativos.add(normalizar(r.Cargo)));
      }
    } catch (e) {
      console.error('[renovacionDocs] No se pudo leer cargos operativos:', e.message);
    }
  }
  const limiteOtrosi = idsSel.includes(ID_OTROSI_ACOSO) ? await fechaLimiteIngresoOtrosi() : '';
  const omitidos = [];
  let creados = 0;
  const trabajadoresConDocs = new Set();

  for (const identificacion of cedulas) {
    const omitir = (trabajador, motivo, documento = null) => omitidos.push({ identificacion, trabajador, documento, motivo });
    const [[v]] = await pool.execute(
      `SELECT \`Id Vinculación\` AS idv, Trabajador, Cargo, \`Operación\` AS operacion, Regional, Estado,
              DATE_FORMAT(\`Fecha de Ingreso\`, '%Y-%m-%d') AS fechaIngreso
         FROM \`Maestro_Vinculación\` WHERE \`Identificación\` = ? ORDER BY \`Fecha de Ingreso\` DESC LIMIT 1`,
      [identificacion]
    );
    const nombreT = v ? nombreLimpio(v.Trabajador) : '';
    if (!v || normalizar(v.Estado) !== 'activo') { omitir(nombreT, 'No es un trabajador activo.'); continue; }
    if (!enAlcance(acceso, v.operacion)) { omitir(nombreT, `La operación ${v.operacion} no está en su alcance.`); continue; }
    // El portal solo deja firmar a trabajadores "contratado": un registro de aspirante en otro estado se corrige en Talent Hub
    const [[asp]] = await pool.execute('SELECT estado_proceso FROM Dynamic_hv_aspirante WHERE identificacion = ? LIMIT 1', [identificacion]);
    if (asp && asp.estado_proceso !== 'contratado') {
      omitir(nombreT, `Su registro en Aspirantes está en "${asp.estado_proceso || 'sin estado'}": páselo a contratado en Talent Hub para poder renovar.`);
      continue;
    }
    let idAspirante;
    try {
      ({ idAspirante } = await asegurarAspiranteParaTrabajador({ identificacion, usuario: usuarioId }));
    } catch (e) {
      omitir(nombreT, e.message);
      continue;
    }
    const [pend] = await pool.execute(
      "SELECT origen, documento FROM Dynamic_renovacion_docs_detalle WHERE identificacion = ? AND estado = 'Pendiente'",
      [identificacion]
    );
    const yaPendiente = (origen, documento) => pend.some((p) => p.origen === origen && p.documento === String(documento));
    const base = {
      idRenovacion, identificacion, idAspirante, idVinculacion: v.idv, trabajador: nombreT, cargo: v.Cargo || '',
      operacion: v.operacion || '', regional: v.Regional || '', fecha, usuario: String(usuarioId).slice(0, 50),
    };

    // Selección
    if (idsSel.length) {
      if (!aplicablesPorOperacion.has(v.operacion)) {
        aplicablesPorOperacion.set(v.operacion, new Set((await obtenerDocsFirmaParaOperacion(v.operacion)).map((d) => d.id)));
      }
      const aplicables = aplicablesPorOperacion.get(v.operacion);
      for (const id of idsSel) {
        const doc = disponibles.seleccion.find((d) => d.id === id);
        if (id === ID_OTROSI_ACOSO) {
          if (!aplicaOtrosiAcoso(v.fechaIngreso, limiteOtrosi)) {
            omitir(nombreT, `Ingresó el ${v.fechaIngreso} (posterior al ${limiteOtrosi}): su contrato ya incluye estas políticas.`, doc.nombre);
            continue;
          }
          const [[yaFirmadoMdt]] = await pool.execute(
            `SELECT 1 FROM Maestro_docTrabajador
              WHERE \`Identificación\` = ? AND TipoDocumento = ?
                AND COALESCE(\`Validación\`, '') NOT IN ('DESACTUALIZADO', 'ERROR')
                AND Doc IS NOT NULL LIMIT 1`,
            [identificacion, String(ID_OTROSI_ACOSO)]
          );
          const [[yaFirmadoHv]] = yaFirmadoMdt ? [[null]] : await pool.execute(
            `SELECT 1 FROM Dynamic_hv_documentos
              WHERE id_aspirante = ? AND id_config_doc = ? AND estado IN ('Firmado', 'Aprobado')
                AND gcs_path IS NOT NULL LIMIT 1`,
            [idAspirante, ID_OTROSI_ACOSO]
          );
          if (yaFirmadoMdt || yaFirmadoHv) {
            omitir(nombreT, 'Ya tiene este Otrosí firmado y vigente en su carpeta.', doc.nombre);
            continue;
          }
        } else if (!aplicables.has(id)) {
          omitir(nombreT, `No aplica a la operación ${v.operacion}.`, doc.nombre);
          continue;
        }
        if (soloOperativos.has(String(doc.prefijo || '').toUpperCase()) && !cargosOperativos.has(normalizar(v.Cargo))) {
          omitir(nombreT, `Solo aplica para cargos operativos (el cargo ${v.Cargo || '(sin cargo)'} es administrativo).`, doc.nombre);
          continue;
        }
        if (doc.prefijo === 'MF') {
          const cargo = v.Cargo || '';
          if (!manualPorCargo.has(cargo)) manualPorCargo.set(cargo, cargo ? !!(await obtenerManualPublicado(cargo).catch(() => null)) : false);
          if (!manualPorCargo.get(cargo)) { omitir(nombreT, `El manual de funciones del cargo ${cargo || '(sin cargo)'} no está publicado.`, doc.nombre); continue; }
        }
        if (yaPendiente('Seleccion', id)) { omitir(nombreT, 'Ya tiene una renovación pendiente de este documento.', doc.nombre); continue; }
        await insertarDetalle({ ...base, origen: 'Seleccion', documento: String(id), tipoDocumento: id, nombreDocumento: doc.nombre,
          idRegistroSst: null, docAnterior: await documentoVigente(identificacion, id) });
        creados++;
        trabajadoresConDocs.add(identificacion);
      }
    }

    // SST: registro nuevo en la tabla de cada documento (o el pendiente que ya tenía)
    if (clavesSst.length) {
      const persona = await docSst.datosPersona(idAspirante);
      for (const clave of clavesSst) {
        const nombreDoc = docSst.DOCS.find((d) => d.clave === clave).nombre;
        if (persona.error) { omitir(nombreT, persona.error, nombreDoc); continue; }
        if (yaPendiente('SST', clave)) { omitir(nombreT, 'Ya tiene una renovación pendiente de este documento.', nombreDoc); continue; }
        if (!(await docSst.aplica(clave, persona.cargo))) { omitir(nombreT, `No aplica para el cargo ${persona.cargo || '(sin cargo)'}.`, nombreDoc); continue; }
        const idRegistro = await registroSstParaRenovar(clave, idAspirante, persona, usuarioId);
        if (!idRegistro) { omitir(nombreT, 'Tiene en SST un registro pendiente más antiguo que su último firmado: fírmelo o elimínelo desde SST.', nombreDoc); continue; }
        await insertarDetalle({ ...base, origen: 'SST', documento: clave, tipoDocumento: SST[clave].tipo, nombreDocumento: nombreDoc,
          idRegistroSst: idRegistro, docAnterior: await documentoVigente(identificacion, SST[clave].tipo) });
        creados++;
        trabajadoresConDocs.add(identificacion);
      }
    }
  }

  if (!creados) {
    await pool.execute('DELETE FROM Dynamic_renovacion_docs WHERE id_renovacion = ?', [idRenovacion]);
    return { ok: false, status: 400, error: 'No se generó ningún documento: revise los motivos.', creados, omitidos };
  }
  await pool.execute('UPDATE Dynamic_renovacion_docs SET total_trabajadores = ?, total_documentos = ? WHERE id_renovacion = ?',
    [trabajadoresConDocs.size, creados, idRenovacion]);
  return { ok: true, idRenovacion, nombre: titulo, creados, trabajadores: trabajadoresConDocs.size, omitidos };
}

async function insertarDetalle(d) {
  await pool.execute(
    `INSERT INTO Dynamic_renovacion_docs_detalle
       (id_renovacion, identificacion, id_aspirante, id_vinculacion, trabajador, cargo, operacion, regional, origen, documento,
        tipo_documento, nombre_documento, id_registro_sst, doc_anterior, estado, fecha_creacion, usuario)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pendiente', ?, ?)`,
    [d.idRenovacion, d.identificacion, d.idAspirante, d.idVinculacion || null, String(d.trabajador || '').slice(0, 150),
      String(d.cargo || '').slice(0, 100), String(d.operacion || '').slice(0, 60), String(d.regional || '').slice(0, 60),
      d.origen, d.documento, d.tipoDocumento, String(d.nombreDocumento || '').slice(0, 150), d.idRegistroSst,
      d.docAnterior ? String(d.docAnterior).slice(0, 255) : null, d.fecha, d.usuario]
  );
}

// Registro SST que el trabajador firmará: el pendiente que ya tenía en su portal, o uno nuevo. Debe quedar
// como el último de su portal (docSstPortal.registros); si no, devuelve null.
async function registroSstParaRenovar(clave, idAspirante, persona, usuarioId) {
  const m = SST[clave];
  const regs = await docSst.registros(idAspirante);
  const ultimo = regs[clave];
  if (!ultimo || docSst.firmado(ultimo)) await docSst.CREAR[clave](persona, usuarioId);
  const [[pendiente]] = await pool.execute(
    `SELECT ${m.id} AS id FROM ${m.tabla} WHERE id_aspirante = ? AND NOT ${m.firmo} ORDER BY ${m.fecha} DESC LIMIT 1`,
    [idAspirante]
  );
  if (!pendiente) return null;
  const actual = (await docSst.registros(idAspirante))[clave];
  return actual && String(actual[m.id]) === String(pendiente.id) ? String(pendiente.id) : null;
}

// ── Firma de Selección (seleccionFirmas.procesarFirmaDocumento y procesarFirmaPorPartes) ─────────────
async function pendienteSeleccion(identificacion, idConfigDoc) {
  if (!identificacion || !idConfigDoc) return null;
  const [[r]] = await pool.execute(
    `SELECT id, DATE_FORMAT(fecha_creacion, '%Y-%m-%d %H:%i:%s') AS fecha_creacion FROM Dynamic_renovacion_docs_detalle
      WHERE identificacion = ? AND origen = 'Seleccion' AND documento = ? AND estado = 'Pendiente'
      ORDER BY fecha_creacion LIMIT 1`,
    [String(identificacion), String(idConfigDoc)]
  );
  return r || null;
}

// Ids de documentos de Selección con renovación pendiente (portal y firma única)
async function pendientesSeleccion(identificacion) {
  if (!identificacion) return new Set();
  const [rows] = await pool.execute(
    "SELECT DISTINCT documento FROM Dynamic_renovacion_docs_detalle WHERE identificacion = ? AND origen = 'Seleccion' AND estado = 'Pendiente'",
    [String(identificacion)]
  );
  return new Set(rows.map((r) => Number(r.documento)));
}

// Antes de pasar el PDF nuevo a la carpeta: el anterior queda DESACTUALIZADO (y la sincronización inserta el nuevo)
async function antesDeSincronizarSeleccion(identificacion, idConfigDoc) {
  const pend = await pendienteSeleccion(identificacion, idConfigDoc);
  if (!pend) return false;
  await desactualizarAnteriores(String(identificacion), idConfigDoc, pend.fecha_creacion);
  return true;
}

async function despuesDeFirmarSeleccion(identificacion, idConfigDoc, gcsPath) {
  await pool.execute(
    `UPDATE Dynamic_renovacion_docs_detalle SET estado = 'Firmado', doc_nuevo = ?, fecha_firma = ?
      WHERE identificacion = ? AND origen = 'Seleccion' AND documento = ? AND estado = 'Pendiente'`,
    [String(gcsPath || '').slice(0, 255) || null, ahoraBogota(), String(identificacion), String(idConfigDoc)]
  );
}

// ── Firma SST ──────────────────────────────────────────────────────────────────────────────────
// EVIN e INGE (registrarDocumentoTrabajador): antes de borrar su documento anterior, si el registro es de una
// renovación el anterior queda DESACTUALIZADO (el borrado salta los DESACTUALIZADO)
async function antesDeRegistrarSst(clave, idRegistro, identificacion) {
  if (!SST[clave] || !idRegistro) return false;
  const [[d]] = await pool.execute(
    `SELECT DATE_FORMAT(fecha_creacion, '%Y-%m-%d %H:%i:%s') AS fecha_creacion FROM Dynamic_renovacion_docs_detalle
      WHERE origen = 'SST' AND documento = ? AND id_registro_sst = ? AND estado <> 'Quitado' AND doc_nuevo IS NULL LIMIT 1`,
    [clave, String(idRegistro)]
  );
  if (!d) return false;
  await desactualizarAnteriores(String(identificacion), SST[clave].tipo, d.fecha_creacion);
  return true;
}

// Revisa las filas pendientes (o SST firmadas sin PDF en la carpeta): marca Firmado y deja el anterior
// DESACTUALIZADO. Se llama al abrir el portal del trabajador y la pestaña Renovación.
// Consulta por lotes (una por tabla SST y una para Selección) en lugar de una por fila: con cientos de
// pendientes, la versión fila por fila hacía lenta la pestaña.
async function conciliar({ idAspirante = null, idRenovacion = null } = {}) {
  const conds = ["(estado = 'Pendiente' OR (estado = 'Firmado' AND origen = 'SST' AND doc_nuevo IS NULL))"];
  const params = [];
  if (idAspirante) { conds.push('id_aspirante = ?'); params.push(idAspirante); }
  if (idRenovacion) { conds.push('id_renovacion = ?'); params.push(idRenovacion); }
  const [filas] = await pool.execute(
    `SELECT id, identificacion, id_aspirante, origen, documento, tipo_documento, id_registro_sst, estado,
            DATE_FORMAT(fecha_creacion, '%Y-%m-%d %H:%i:%s') AS fecha_creacion
       FROM Dynamic_renovacion_docs_detalle WHERE ${conds.join(' AND ')}`,
    params
  );
  if (!filas.length) return 0;
  let cambios = 0;
  const LOTE = 500;
  const enLotes = async (lista, fn) => { for (let i = 0; i < lista.length; i += LOTE) await fn(lista.slice(i, i + LOTE)); };

  // SST: registros de cada tabla por id
  const porClave = new Map();
  filas.filter((f) => f.origen === 'SST' && SST[f.documento] && f.id_registro_sst).forEach((f) => {
    if (!porClave.has(f.documento)) porClave.set(f.documento, []);
    porClave.get(f.documento).push(f);
  });
  for (const [clave, lista] of porClave) {
    const m = SST[clave];
    const registros = new Map();
    try {
      await enLotes([...new Set(lista.map((f) => String(f.id_registro_sst)))], async (ids) => {
        const [rows] = await pool.query(
          `SELECT ${m.id} AS id, url_doc, ${m.firmo} AS firmo, DATE_FORMAT(${m.fechaFirma}, '%Y-%m-%d %H:%i:%s') AS fecha_firma
             FROM ${m.tabla} WHERE ${m.id} IN (?)`,
          [ids]
        );
        rows.forEach((r) => registros.set(String(r.id), r));
      });
    } catch (e) {
      console.error(`[renovacionDocs] conciliar ${clave}:`, e.message);
      continue;
    }
    for (const f of lista) {
      const r = registros.get(String(f.id_registro_sst));
      if (!r || !Number(r.firmo)) continue;
      try {
        if (r.url_doc) await desactualizarAnteriores(f.identificacion, m.tipo, f.fecha_creacion, r.url_doc);
        await pool.execute(
          "UPDATE Dynamic_renovacion_docs_detalle SET estado = 'Firmado', fecha_firma = COALESCE(fecha_firma, ?), doc_nuevo = ? WHERE id = ?",
          [r.fecha_firma || ahoraBogota(), r.url_doc ? String(r.url_doc).slice(0, 255) : null, f.id]
        );
        cambios++;
      } catch (e) {
        console.error(`[renovacionDocs] conciliar fila ${f.id}:`, e.message);
      }
    }
  }

  // Selección firmada por otra vía (la firma marca la fila al momento; esto es solo respaldo)
  const sel = filas.filter((f) => f.origen !== 'SST' && f.estado === 'Pendiente' && f.id_aspirante);
  if (sel.length) {
    const firmas = new Map(); // "idAspirante|idConfigDoc" → { gcs_path, fecha_firma }
    try {
      await enLotes([...new Set(sel.map((f) => f.id_aspirante))], async (ids) => {
        const [rows] = await pool.query(
          `SELECT id_aspirante, id_config_doc, gcs_path, DATE_FORMAT(fecha_firma, '%Y-%m-%d %H:%i:%s') AS fecha_firma
             FROM Dynamic_hv_documentos WHERE id_aspirante IN (?) AND fecha_firma IS NOT NULL`,
          [ids]
        );
        rows.forEach((r) => firmas.set(`${r.id_aspirante}|${r.id_config_doc}`, r));
      });
    } catch (e) {
      console.error('[renovacionDocs] conciliar Selección:', e.message);
    }
    for (const f of sel) {
      const h = firmas.get(`${f.id_aspirante}|${Number(f.documento)}`);
      if (!h || !(h.fecha_firma > f.fecha_creacion)) continue;
      try {
        await pool.execute(
          "UPDATE Dynamic_renovacion_docs_detalle SET estado = 'Firmado', fecha_firma = ?, doc_nuevo = ? WHERE id = ?",
          [h.fecha_firma, String(h.gcs_path || '').slice(0, 255) || null, f.id]
        );
        cambios++;
      } catch (e) {
        console.error(`[renovacionDocs] conciliar fila ${f.id}:`, e.message);
      }
    }
  }
  return cambios;
}

// ── Consultas de la pestaña ─────────────────────────────────────────────────────────────────────
function filtroAlcance(acceso, alias = '') {
  if (acceso.sinFiltro) return { sql: '', params: [] };
  const ops = acceso.operacionesFiltro || [];
  if (!ops.length) return { sql: ' AND 1 = 0', params: [] };
  return { sql: ` AND ${alias}operacion IN (${ops.map(() => '?').join(',')})`, params: ops };
}

function modoRenovacion(valor) {
  return typeof valor === 'string' && (valor === '1' || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(valor)) ? valor : '';
}

function urlPortalRenovacion(idAspirante, idRenovacion, baseUrl = '', usuario = '') {
  const params = new URLSearchParams({ renovacion: idRenovacion });
  if (usuario) params.set('usuario', usuario);
  const relativa = `/seleccion/portal/${encodeURIComponent(idAspirante)}?${params}`;
  return baseUrl ? `${baseUrl.replace(/\/$/, '')}${relativa}` : relativa;
}

async function tieneRenovacion(idAspirante) {
  const [[fila]] = await pool.execute(
    "SELECT 1 FROM Dynamic_renovacion_docs_detalle WHERE id_aspirante = ? AND estado <> 'Quitado' LIMIT 1", [idAspirante]
  );
  return !!fila;
}

async function documentosPortal(idAspirante, idRenovacion) {
  if (!idAspirante || !modoRenovacion(idRenovacion)) return [];
  const params = [idAspirante];
  const filtro = idRenovacion === '1' ? '' : ' AND d.id_renovacion = ?';
  if (filtro) params.push(idRenovacion);
  const [filas] = await pool.execute(
    `SELECT d.id_renovacion, r.nombre AS renovacion_nombre, d.origen, d.documento, d.nombre_documento, d.estado,
            d.id_registro_sst, DATE_FORMAT(d.fecha_firma, '%Y-%m-%d %H:%i') AS fecha_firma
       FROM Dynamic_renovacion_docs_detalle d JOIN Dynamic_renovacion_docs r ON r.id_renovacion = d.id_renovacion
      WHERE d.id_aspirante = ? AND d.estado <> 'Quitado'${filtro}
      ORDER BY r.fecha_creacion DESC, d.id`,
    params
  );
  if (idRenovacion !== '1') return filas;
  const conPendientes = new Set(filas.filter((f) => f.estado === 'Pendiente').map((f) => f.id_renovacion));
  if (conPendientes.size) return filas.filter((f) => conPendientes.has(f.id_renovacion));
  return filas.length ? filas.filter((f) => f.id_renovacion === filas[0].id_renovacion) : [];
}

async function documentosSstPortal(idAspirante, filas, req) {
  const renovados = filas.filter((f) => f.origen === 'SST');
  const habilitados = await docSst.enlacesPortal(idAspirante, req, true);
  const resultado = [];
  for (const f of renovados) {
    const def = docSst.DOCS.find((d) => d.clave === f.documento);
    if (!def) continue;
    const habilitado = habilitados.find((d) => d.clave === f.documento);
    const enlace = f.estado === 'Pendiente' ? await docSst.enlaceRenovacion(req, f.documento, f.id_registro_sst, idAspirante) : '';
    resultado.push({ ...def, nombre: f.nombre_documento || def.nombre, firmado: f.estado === 'Firmado',
      fechaFirma: f.fecha_firma, enlace, renovacion: true, disponible: !!enlace || f.estado === 'Firmado', habilitado: !!habilitado });
  }
  for (const d of habilitados) {
    if (!d.firmado && !resultado.some((r) => r.clave === d.clave)) resultado.push({ ...d, disponible: !!d.enlace });
  }
  return resultado;
}

function urlSiguienteRenovacion(idAspirante, renovacion, usuario = '') {
  const params = new URLSearchParams({ renovacion });
  if (usuario) params.set('usuario', usuario);
  return `/seleccion/portal/${encodeURIComponent(idAspirante)}/renovacion-siguiente?${params}`;
}

async function listar(acceso) {
  const f = filtroAlcance(acceso, 'd.');
  const [rows] = await pool.execute(
    `SELECT r.id_renovacion, r.nombre, r.docs_seleccion, r.docs_sst, r.usuario,
            DATE_FORMAT(r.fecha_creacion, '%Y-%m-%d %H:%i') AS fecha_creacion,
            COUNT(DISTINCT d.identificacion) AS trabajadores,
            SUM(d.estado <> 'Quitado') AS documentos,
            SUM(d.estado = 'Firmado') AS firmados,
            COUNT(DISTINCT CASE WHEN d.estado = 'Pendiente' THEN d.identificacion END) AS trabajadores_pendientes
       FROM Dynamic_renovacion_docs r
       JOIN Dynamic_renovacion_docs_detalle d ON d.id_renovacion = r.id_renovacion
      WHERE 1 = 1${f.sql}
      GROUP BY r.id_renovacion, r.nombre, r.docs_seleccion, r.docs_sst, r.usuario, r.fecha_creacion
      ORDER BY r.fecha_creacion DESC`,
    f.params
  );
  const trabajadoresPorRenovacion = new Map();
  if (rows.length) {
    const [trabajadores] = await pool.execute(
      `SELECT DISTINCT d.id_renovacion, d.identificacion, d.trabajador
         FROM Dynamic_renovacion_docs_detalle d
         JOIN Dynamic_renovacion_docs r ON r.id_renovacion = d.id_renovacion
        WHERE 1 = 1${f.sql}
        ORDER BY d.trabajador, d.identificacion`,
      f.params
    );
    for (const t of trabajadores) {
      if (!trabajadoresPorRenovacion.has(t.id_renovacion)) trabajadoresPorRenovacion.set(t.id_renovacion, []);
      trabajadoresPorRenovacion.get(t.id_renovacion).push({ identificacion: String(t.identificacion), trabajador: t.trabajador || '' });
    }
  }
  const [usuarios] = await pool.query('SELECT ID, Nombre FROM Maestro_Usuarios');
  const nombreUsuario = new Map(usuarios.map((u) => [String(u.ID), u.Nombre]));
  return rows.map((r) => ({
    ...r,
    usuarioNombre: nombreUsuario.get(String(r.usuario)) || r.usuario,
    trabajadoresBusqueda: trabajadoresPorRenovacion.get(r.id_renovacion) || [],
    documentos: Number(r.documentos) || 0, firmados: Number(r.firmados) || 0,
    trabajadores: Number(r.trabajadores) || 0, trabajadores_pendientes: Number(r.trabajadores_pendientes) || 0,
  }));
}

// Detalle: un elemento por trabajador con sus documentos, enlace del portal y contacto
async function detalle(idRenovacion, acceso, baseUrl = '') {
  await conciliar({ idRenovacion });
  const [[r]] = await pool.execute(
    `SELECT id_renovacion, nombre, usuario, DATE_FORMAT(fecha_creacion, '%Y-%m-%d %H:%i') AS fecha_creacion
       FROM Dynamic_renovacion_docs WHERE id_renovacion = ?`,
    [idRenovacion]
  );
  if (!r) return null;
  const f = filtroAlcance(acceso);
  const [filas] = await pool.execute(
    `SELECT id, identificacion, id_aspirante, trabajador, cargo, operacion, regional, origen, documento, nombre_documento,
            estado, doc_anterior, doc_nuevo, DATE_FORMAT(fecha_firma, '%Y-%m-%d %H:%i') AS fecha_firma
       FROM Dynamic_renovacion_docs_detalle WHERE id_renovacion = ?${f.sql}
      ORDER BY trabajador, origen DESC, nombre_documento`,
    [idRenovacion, ...f.params]
  );
  // Contacto: el de Maestro_Segmentación (donde se edita); si está vacío, el del registro de aspirante
  const ids = [...new Set(filas.map((x) => x.id_aspirante).filter(Boolean))];
  const contactos = new Map();
  if (ids.length) {
    const [asp] = await pool.query(
      `SELECT id_aspirante, telefono, correo_electronico FROM Dynamic_hv_aspirante WHERE id_aspirante IN (${ids.map(() => '?').join(',')})`, ids
    );
    asp.forEach((a) => contactos.set(a.id_aspirante, a));
  }
  const cedulas = [...new Set(filas.map((x) => String(x.identificacion)).filter(Boolean))];
  const segmentacion = new Map();
  if (cedulas.length) {
    const [seg] = await pool.query('SELECT `Identificación` AS identificacion, Celular, Email FROM `Maestro_Segmentación` WHERE `Identificación` IN (?)', [cedulas]);
    seg.forEach((s) => segmentacion.set(String(s.identificacion), s));
  }
  const porTrabajador = new Map();
  for (const x of filas) {
    if (!porTrabajador.has(x.identificacion)) {
      const c = contactos.get(x.id_aspirante) || {};
      const s = segmentacion.get(String(x.identificacion)) || {};
      const rel = urlPortalRenovacion(x.id_aspirante, idRenovacion);
      porTrabajador.set(x.identificacion, {
        identificacion: x.identificacion, trabajador: x.trabajador, cargo: x.cargo, operacion: x.operacion, regional: x.regional,
        idAspirante: x.id_aspirante, portalUrl: baseUrl ? `${baseUrl.replace(/\/$/, '')}${rel}` : rel,
        telefono: String(s.Celular || c.telefono || '').trim(), correo: String(s.Email || c.correo_electronico || '').trim(), docs: [],
      });
    }
    porTrabajador.get(x.identificacion).docs.push({
      id: x.id, origen: x.origen, documento: x.documento, nombre: x.nombre_documento, estado: x.estado,
      fechaFirma: x.fecha_firma, docAnterior: x.doc_anterior, docNuevo: x.doc_nuevo,
    });
  }
  const trabajadores = [...porTrabajador.values()].map((t) => {
    const vigentes = t.docs.filter((d) => d.estado !== 'Quitado');
    return { ...t, total: vigentes.length, firmados: vigentes.filter((d) => d.estado === 'Firmado').length };
  });
  return { renovacion: r, trabajadores };
}

// Quitar un documento pendiente (error al crear): deja de mostrarse en el portal. El registro SST creado por la
// renovación se borra si sigue sin firmar; uno que SST ya tenía solo sale del portal (como "Deshabilitar").
async function quitar(idDetalle, acceso) {
  const [[d]] = await pool.execute(
    `SELECT id, identificacion, id_aspirante, operacion, origen, documento, id_registro_sst, estado,
            DATE_FORMAT(fecha_creacion, '%Y-%m-%d %H:%i:%s') AS fecha_creacion
       FROM Dynamic_renovacion_docs_detalle WHERE id = ?`,
    [idDetalle]
  );
  if (!d) return { status: 404, error: 'Documento no encontrado.' };
  if (!enAlcance(acceso, d.operacion)) return { status: 403, error: 'El trabajador no está en su alcance.' };
  if (d.estado !== 'Pendiente') return { status: 400, error: 'Solo se pueden quitar documentos pendientes.' };
  if (d.origen === 'SST' && d.id_registro_sst) {
    const m = SST[d.documento];
    const [[reg]] = await pool.execute(`SELECT ${m.firmo} AS firmo, ${m.fecha} >= ? AS propio FROM ${m.tabla} WHERE ${m.id} = ?`, [d.fecha_creacion, d.id_registro_sst]);
    if (reg && Number(reg.firmo)) {
      await conciliar({ idAspirante: d.id_aspirante });
      return { status: 400, error: 'El trabajador ya lo firmó.' };
    }
    if (reg) {
      const sql = Number(reg.propio) === 1
        ? `DELETE FROM ${m.tabla} WHERE ${m.id} = ? AND NOT ${m.firmo}`
        : `UPDATE ${m.tabla} SET id_aspirante = NULL WHERE ${m.id} = ? AND NOT ${m.firmo}`;
      await pool.execute(sql, [d.id_registro_sst]);
    }
  }
  await pool.execute("UPDATE Dynamic_renovacion_docs_detalle SET estado = 'Quitado' WHERE id = ? AND estado = 'Pendiente'", [d.id]);
  return { ok: true };
}

// Eliminar una renovación completa (Config_Parametros CloudDocs / RenovacionDocs / "Roles que pueden eliminar
// renovaciones"; sin fila, Sistema). Los documentos pendientes se quitan igual que con "Quitar" (sale del portal y
// se borra el registro SST que creó la renovación si sigue sin firmar). Los documentos ya firmados se conservan
// en la carpeta del trabajador: solo se borra el registro de seguimiento de la renovación.
async function eliminarRenovacion(idRenovacion, acceso, ctx) {
  const auditoria = require('./auditoria');
  const [[r]] = await pool.execute('SELECT id_renovacion, nombre FROM Dynamic_renovacion_docs WHERE id_renovacion = ?', [idRenovacion]);
  if (!r) return { status: 404, error: 'Renovación no encontrada.' };
  await conciliar({ idRenovacion });
  const [pendientes] = await pool.execute(
    "SELECT id FROM Dynamic_renovacion_docs_detalle WHERE id_renovacion = ? AND estado = 'Pendiente'",
    [idRenovacion]
  );
  const errores = [];
  for (const p of pendientes) {
    const q = await quitar(p.id, { ...acceso, sinFiltro: true });
    if (q.status && q.status !== 400) errores.push(q.error);
  }
  const [[cuenta]] = await pool.execute(
    "SELECT SUM(estado = 'Firmado') AS firmados, COUNT(*) AS total FROM Dynamic_renovacion_docs_detalle WHERE id_renovacion = ?",
    [idRenovacion]
  );
  await auditoria.conTransaccion(async (conn) => {
    await auditoria.eliminarFilaEn(conn, ctx, {
      modulo: 'CloudDocs', seccion: SECCION_MENU, tabla: 'Dynamic_renovacion_docs', llave: 'id_renovacion', registroId: idRenovacion,
      referencia: r.nombre, motivo: `Renovación eliminada (${Number(cuenta.firmados) || 0} documentos firmados se conservan en la carpeta)`,
    }, async (c) => {
      await c.execute('DELETE FROM Dynamic_renovacion_docs_detalle WHERE id_renovacion = ?', [idRenovacion]);
      await c.execute('DELETE FROM Dynamic_renovacion_docs WHERE id_renovacion = ?', [idRenovacion]);
    }, { hijos: [{ tabla: 'Dynamic_renovacion_docs_detalle', llave: 'id', llavePadre: 'id_renovacion',
      referencia: (f) => `${f.trabajador || f.identificacion} · ${f.nombre_documento || f.documento} (${f.estado})` }] });
  });
  return { ok: true, nombre: r.nombre, quitados: pendientes.length, firmados: Number(cuenta.firmados) || 0, filas: Number(cuenta.total) || 0, errores };
}

// Trabajadores activos para agregar (Regional, Operación y Cargo dentro del alcance del usuario)
async function trabajadoresActivos(acceso, { regional = '', operacion = '' } = {}) {
  const conds = ["Estado = 'Activo'"];
  const params = [];
  if (!acceso.sinFiltro) {
    if (!(acceso.operacionesFiltro || []).length) return [];
    conds.push(`\`Operación\` IN (${acceso.operacionesFiltro.map(() => '?').join(',')})`);
    params.push(...acceso.operacionesFiltro);
  }
  if (regional) { conds.push('Regional = ?'); params.push(regional); }
  if (operacion) { conds.push('`Operación` = ?'); params.push(operacion); }
  const [rows] = await pool.execute(
    `SELECT \`Identificación\` AS identificacion, Trabajador AS trabajador, Cargo AS cargo, \`Operación\` AS operacion, Regional AS regional
       FROM \`Maestro_Vinculación\` WHERE ${conds.join(' AND ')} ORDER BY \`Operación\`, Trabajador`,
    params
  );
  // Una fila por trabajador (la vinculación activa más reciente)
  const vistos = new Set();
  return rows.filter((r) => { const k = String(r.identificacion); if (vistos.has(k)) return false; vistos.add(k); return true; })
    .map((r) => ({ ...r, identificacion: String(r.identificacion), trabajador: nombreLimpio(r.trabajador) }));
}

module.exports = {
  SECCION_MENU, SST, MAX_TRABAJADORES, ID_OTROSI_ACOSO, fechaLimiteIngresoOtrosi, aplicaOtrosiAcoso,
  tieneSeccion, enAlcance, documentosDisponibles, crear, listar, detalle, quitar, conciliar, trabajadoresActivos, eliminarRenovacion,
  sufijoArchivo, pendienteSeleccion, pendientesSeleccion, antesDeSincronizarSeleccion, despuesDeFirmarSeleccion,
  antesDeRegistrarSst, modoRenovacion, urlPortalRenovacion, urlSiguienteRenovacion, tieneRenovacion, documentosPortal, documentosSstPortal,
};
