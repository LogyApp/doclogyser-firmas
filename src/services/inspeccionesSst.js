// SST › Inspecciones por formato (SST-F-07 Ambiental, y luego Botiquín, Extintores, Escaleras, ...).
// Un solo motor de lista de chequeo Cumple / No cumple / No aplica:
//   · Maestro_Inspecciones_Formato: un formato por fila (sección de Maestro_Menu, firmas, plantilla).
//   · Maestro_Plantillas (nombre_proceso = columna plantilla, p. ej. INSP_AMBIENTAL): diseño del PDF y código,
//     versión y fecha del formato. Sin esa fila se usa src/templates/inspeccion_sst.html y los datos del formato.
//   · Maestro_Inspecciones_Item: las preguntas de cada formato.
//   · Dynamic_Inspecciones_SST: cada inspección (con copia de las preguntas tal como se respondieron).
// Ver la subpestaña: Maestro_Menu sst / <seccion_menu del formato>. Registrar y eliminar: Config_Parametros
// sst / Inspecciones (configSst.js, clave 'insp'). El PDF queda como documento de empresa (Maestro_docEmpresa, tipo 82
// "Inspecciones SST", el mismo que usa SST al subirlas en Cloud Docs), como hace ATS con el 98.
// Firmas: el coordinador (usuario de la operación o un nombre escrito) firma al guardar o después, desde el detalle,
// y el PDF se regenera en la misma ruta del bucket. Si quien registra tiene rol de coordinador, una sola firma.
// Dos tipos de lista (Maestro_Inspecciones_Formato.tipo_lista):
//   · 'chequeo' (Ambiental): cada pregunta se califica Cumple / No cumple / No aplica.
//   · 'elementos' (Botiquín): cada elemento lleva además cantidad requerida (Item.unidad), cantidad encontrada y,
//     si Item.pide_vencimiento, fecha de vencimiento. Un elemento vencido no puede quedar como Cumple.
//   · 'extintores' (SST-F-09): una tabla de equipos que varía por operación (tipo, agente, capacidad, ubicación, recarga
//     y próxima recarga). Los Item son las condiciones que se revisan a cada uno; Item.opciones dice cómo se califican
//     ('BM' Bueno / Malo, 'SN' Sí / No). Un extintor con una condición mala o con la recarga vencida queda No cumple y
//     pide su acción, responsable y fechas. El formulario trae los extintores de la última inspección de la operación.
//   · 'epp' (SST-F-013): una lista de trabajadores de la operación (Maestro_Vinculación) y, para cada uno, los
//     elementos de protección que le aplican (los Item, agrupados por parte del cuerpo en Item.grupo). Cada elemento
//     se califica con su estado (Bueno / Regular / Malo) y su uso (Lo usa / Cambiar por deterioro / No lo lleva puesto).
//     Malo, Cambiar por deterioro y No lo lleva puesto son hallazgos. El formulario trae, para cada cargo, los elementos
//     de la última inspección de ese cargo (primero en la misma operación).
// pide_tipo (Planeada / No planeada), pide_ubicacion y pide_responsable_area dicen qué datos generales pide cada formato;
// etiqueta_ubicacion, etiqueta_responsable_area, etiqueta_plan y etiqueta_observaciones, cómo se llaman en ese formato (vacías: los nombres de siempre).
// Migraciones: 2026-12-28_sst_inspecciones_formatos.sql, 2026-12-28_sst_inspecciones_plantilla_docempresa.sql,
// 2026-12-28_sst_inspecciones_firma_coordinador.sql, 2026-12-29_sst_inspecciones_botiquin.sql y
// 2026-12-30_sst_inspecciones_riesgo_mecanico.sql.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const pool = require('./db');
const { normalizar } = require('./maestroMenu');
const { generarPDFDesdeHTML } = require('./renderer');
const { LOGO_BASE64 } = require('./assets');
const { subirFirma, subirArchivoInspeccionSst, obtenerUrlFirmaReciente } = require('./storage');
const { claveFirmaUsuario, urlFirmaRegistrada } = require('./firmaUsuario');
const { obtenerPlantilla, formatoDePlantilla, aplicarFormatoPlantilla, reemplazarVariables, firmaConFecha } = require('./plantilla');
const { obtenerTipoDocumentoConfig, registrarDocGeneral } = require('./documentRegistry');

const PLANTILLA_RESPALDO = {
  chequeo: path.join(__dirname, '../templates/inspeccion_sst.html'),
  elementos: path.join(__dirname, '../templates/inspeccion_sst_elementos.html'),
  extintores: path.join(__dirname, '../templates/inspeccion_sst_extintores.html'),
};
const TIPOS_LISTA = ['chequeo', 'elementos', 'extintores', 'epp'];
// Cómo se califica una condición de un equipo (Item.opciones) y cuál es la respuesta buena
const OPCIONES_CONDICION = {
  BM: { valores: ['B', 'M'], bueno: 'B', texto: { B: 'Bueno', M: 'Malo' } },
  SN: { valores: ['S', 'N'], bueno: 'S', texto: { S: 'Sí', N: 'No' } },
};
const MAX_EQUIPOS = 80;
const MAX_TRABAJADORES = 60;
// Inspección de EPP: estado del elemento y uso por parte del trabajador (como las columnas del Excel SST-F-013)
const EPP_ESTADOS = { B: 'Bueno', R: 'Regular', M: 'Malo' };
const EPP_USOS = { C: 'Lo usa', CD: 'Cambiar por deterioro', NP: 'No lo lleva puesto' };
// Plantillas de respaldo propias de un formato (por nombre de plantilla), cuando no sigue el diseño de su tipo de lista
const PLANTILLA_RESPALDO_PROPIA = {
  INSP_RIESGO_MECANICO: path.join(__dirname, '../templates/inspeccion_sst_secciones.html'),
  INSP_ORDEN_ASEO: path.join(__dirname, '../templates/inspeccion_sst_orden_aseo.html'),
  INSP_EPP: path.join(__dirname, '../templates/inspeccion_sst_epp.html'),
  INSP_INSTALACIONES: path.join(__dirname, '../templates/inspeccion_sst_instalaciones.html'),
};

const SECCION_CONFIG = 'Inspecciones';
const P = {
  NOMBRE: 'Nombre de la pestaña Inspecciones',
  MAX_FOTOS: 'Máximo de fotos de evidencia por inspección SST',
  ROLES_COORD: 'Roles que se sugieren como coordinador en las inspecciones SST',
  TIPO_DOC: 'Tipo de documento de empresa de las inspecciones SST',
  EXT_TIPOS: 'Tipos de extintor sugeridos en la inspección SST',
  EXT_AGENTES: 'Agentes extintores sugeridos en la inspección SST',
  EXT_CAPACIDADES: 'Capacidades de extintor sugeridas en la inspección SST',
};
const DEFAULTS = {
  [P.NOMBRE]: 'Inspecciones',
  [P.MAX_FOTOS]: '4',
  [P.ROLES_COORD]: 'Coordinador, CoordinadorR',
  [P.TIPO_DOC]: '82',
  [P.EXT_TIPOS]: 'Portátil, Satélite (rodante)',
  [P.EXT_AGENTES]: 'Multipropósito ABC (polvo químico seco), CO2, Agua a presión, Agente limpio (Solkaflam), Tipo K',
  [P.EXT_CAPACIDADES]: '5 lb, 10 lb, 15 lb, 20 lb, 30 lb, 150 lb, 2,5 gal',
};
const lista = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);
const TIPOS = ['Planeada', 'No planeada'];
const ETIQUETAS = { ubicacion: 'Ubicación', responsable: 'Responsable del área', plan: 'Plan de acción', observaciones: 'Observaciones generales' };
const RESULTADOS = ['C', 'NC', 'NA'];
const TEXTO_RESULTADO = { C: 'Cumple', NC: 'No cumple', NA: 'No aplica' };
// Escala Bueno / Regular / Malo (Formato.escala = 'BRM', p. ej. instalaciones físicas). Regular y Malo son hallazgos:
// piden valoración del riesgo (A, B, C), anomalía, fecha proyectada y responsable del cierre; la fecha de cierre es opcional.
const ESCALA_BRM = {
  B: { resultado: 'C', texto: 'Bueno' }, R: { resultado: 'NC', texto: 'Regular' },
  M: { resultado: 'NC', texto: 'Malo' }, NA: { resultado: 'NA', texto: 'No aplica' },
};
const VALORACIONES = ['A', 'B', 'C'];

async function configuracion() {
  const valores = { ...DEFAULTS };
  try {
    const [rows] = await pool.execute(
      'SELECT Concepto, Parametro FROM Config_Parametros WHERE Modulo = ? AND Seccion = ?',
      ['sst', SECCION_CONFIG]
    );
    rows.forEach((r) => {
      const k = Object.keys(DEFAULTS).find((c) => normalizar(c) === normalizar(r.Concepto));
      if (k) valores[k] = String(r.Parametro == null ? '' : r.Parametro).trim();
    });
  } catch (err) {
    console.error('[inspeccionesSst] No se pudieron leer los parámetros, se usan los valores por defecto:', err.message);
  }
  const maxFotos = Number(valores[P.MAX_FOTOS]);
  return {
    nombre: valores[P.NOMBRE] || DEFAULTS[P.NOMBRE],
    maxFotos: Number.isFinite(maxFotos) ? Math.max(0, Math.min(10, Math.round(maxFotos))) : 4,
    rolesCoordinador: valores[P.ROLES_COORD].split(',').map((s) => s.trim()).filter(Boolean),
    tipoDocumento: valores[P.TIPO_DOC] || '', // vacío: el PDF no se registra como documento de empresa
    // Sugerencias del formulario de extintores (se puede escribir otro valor)
    opcionesExtintor: { tipos: lista(valores[P.EXT_TIPOS]), agentes: lista(valores[P.EXT_AGENTES]), capacidades: lista(valores[P.EXT_CAPACIDADES]) },
  };
}

// ¿El rol es de coordinador? (lista 'Roles que se sugieren como coordinador...'). Si un coordinador registra la
// inspección, firma una sola vez: como coordinador.
function esRolCoordinador(rol, cfg) {
  return (cfg.rolesCoordinador || []).some((r) => normalizar(r) === normalizar(rol));
}

// Nombre para mostrar de un usuario: el de su Colaborador (sin cédula) o, si no tiene, su Nombre
function nombreDeUsuario(u) {
  if (!u) return '';
  const partes = String(u.Colaborador || '').split(' ** ');
  return String((partes.length > 1 ? partes[1] : '') || u.Nombre || u.ID || '').trim();
}

// Código, versión y fecha del formato: los de su plantilla en Maestro_Plantillas (los que maneja el control
// documental); si la plantilla no existe o no los tiene, los de Maestro_Inspecciones_Formato.
async function conDatosDePlantilla(f) {
  const plt = f.plantilla ? await formatoDePlantilla(f.plantilla) : { codigo: '', version: '', fecha: '' };
  const fechaPropia = f.fecha_version ? fechaCorta(f.fecha_version) : '';
  return {
    ...f, codigo: plt.codigo || f.codigo, version: plt.version || f.version, fechaFormato: plt.fecha || fechaPropia,
    tipo_lista: TIPOS_LISTA.includes(f.tipo_lista) ? f.tipo_lista : 'chequeo',
    pide_tipo: f.pide_tipo == null ? 1 : Number(f.pide_tipo),
    pide_ubicacion: Number(f.pide_ubicacion || 0),
    pide_responsable_area: Number(f.pide_responsable_area || 0),
    escala: String(f.escala || '').toUpperCase() === 'BRM' ? 'BRM' : 'CNC',
    etiquetas: {
      ubicacion: String(f.etiqueta_ubicacion || '').trim() || ETIQUETAS.ubicacion,
      responsable: String(f.etiqueta_responsable_area || '').trim() || ETIQUETAS.responsable,
      plan: String(f.etiqueta_plan || '').trim() || ETIQUETAS.plan,
      observaciones: String(f.etiqueta_observaciones || '').trim() || ETIQUETAS.observaciones,
    },
  };
}

// Formatos en prueba: la variable de entorno INSPECCIONES_EN_PRUEBA (claves separadas por coma, p. ej. extintores)
// muestra formatos inactivos solo en ese servidor. Sirve para probar en el PC un formato que en producción sigue apagado
// hasta que su código esté desplegado. En Cloud Run no se define.
function clavesEnPrueba() {
  return String(process.env.INSPECCIONES_EN_PRUEBA || '').split(',').map((x) => x.trim()).filter(Boolean);
}
function filtroActivo() {
  const claves = clavesEnPrueba();
  return { sql: claves.length ? `(activo = 1 OR clave IN (${claves.map(() => '?').join(',')}))` : 'activo = 1', params: claves };
}

// Formatos activos (sin preguntas). Si la tabla aún no existe, lista vacía: la pestaña muestra solo Vehículos.
async function listarFormatos() {
  try {
    const act = filtroActivo();
    const [rows] = await pool.execute(`SELECT * FROM Maestro_Inspecciones_Formato WHERE ${act.sql} ORDER BY orden, codigo`, act.params);
    return Promise.all(rows.map(conDatosDePlantilla));
  } catch (err) {
    if (err.code !== 'ER_NO_SUCH_TABLE') console.error('[inspeccionesSst] listarFormatos:', err.message);
    return [];
  }
}

// Formatos que el usuario puede ver (su rol tiene la sección en Maestro_Menu)
async function formatosVisibles(acceso) {
  const secciones = (acceso && acceso.secciones) || [];
  const formatos = await listarFormatos();
  return formatos
    .filter((f) => secciones.some((s) => normalizar(s) === normalizar(f.seccion_menu)))
    .map((f) => ({ clave: f.clave, codigo: f.codigo, nombre: f.nombre, version: f.version, seccion: f.seccion_menu }));
}

async function obtenerFormato(clave) {
  const act = filtroActivo();
  const [[fila]] = await pool.execute(`SELECT * FROM Maestro_Inspecciones_Formato WHERE clave = ? AND ${act.sql} LIMIT 1`, [String(clave || ''), ...act.params]);
  if (!fila) return null;
  const f = await conDatosDePlantilla(fila);
  const [items] = await pool.execute(
    'SELECT * FROM Maestro_Inspecciones_Item WHERE formato = ? AND activo = 1 ORDER BY orden',
    [f.clave]
  );
  return {
    ...f,
    items: items.map((it) => ({
      orden: it.orden, grupo: it.grupo, texto: it.texto,
      unidad: it.unidad || '', pideVencimiento: !!Number(it.pide_vencimiento || 0),
      opciones: OPCIONES_CONDICION[it.opciones] ? it.opciones : 'BM',
    })),
  };
}

function enAlcance(acceso, operacion) {
  return acceso.sinFiltro || (acceso.operacionesFiltro || []).includes(operacion);
}

function parseJson(v, defecto) {
  try { return v ? JSON.parse(v) : defecto; } catch (_) { return defecto; }
}

function ahoraBogota() {
  const p = {};
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date()).forEach((x) => { p[x.type] = x.value; });
  return { fecha: `${p.year}-${p.month}-${p.day}`, fechaHora: `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}` };
}

function fechaIso(v) {
  if (!v) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
}

function radicado(id) {
  return String(id || '').replace(/-/g, '').slice(0, 8).toUpperCase();
}

function resumenFila(r, usuarioId) {
  return {
    id: r.id,
    radicado: radicado(r.id),
    formato: r.formato,
    codigoFormato: r.codigo_formato,
    tipo: r.tipo_inspeccion,
    fecha: fechaIso(r.fecha_inspeccion),
    ubicacion: r.ubicacion || '',
    responsableArea: r.responsable_area || '',
    regional: r.regional || '',
    operacion: r.operacion || '',
    inspector: r.inspector_nombre || r.inspector_usuario,
    coordinador: r.coordinador_nombre || '',
    inspectorEsCoordinador: !!Number(r.inspector_es_coordinador),
    firmaCoordinadorPendiente: !Number(r.inspector_es_coordinador) && !r.firma_coordinador_url,
    totalC: r.total_c,
    totalNc: r.total_nc,
    totalNa: r.total_na,
    cumplimiento: r.cumplimiento,
    pdfUrl: r.pdf_url || '',
    propio: String(r.inspector_usuario) === String(usuarioId),
    fechaRegistro: r.fecha_registro,
  };
}

// Inspecciones de un formato dentro del alcance (Regional / Operación) del usuario en esa sección
async function listar(acceso, clave) {
  const [rows] = await pool.execute(
    `SELECT id, formato, codigo_formato, tipo_inspeccion, fecha_inspeccion, regional, operacion, inspector_usuario,
            ubicacion, responsable_area, inspector_nombre, inspector_es_coordinador, coordinador_nombre, firma_coordinador_url, total_c, total_nc, total_na, cumplimiento, pdf_url, fecha_registro
       FROM Dynamic_Inspecciones_SST WHERE formato = ? ORDER BY fecha_inspeccion DESC, fecha_registro DESC LIMIT 5000`,
    [clave]
  );
  return rows.filter((r) => enAlcance(acceso, r.operacion)).map((r) => resumenFila(r, acceso.usuarioId));
}

async function obtener(id) {
  const [[r]] = await pool.execute('SELECT * FROM Dynamic_Inspecciones_SST WHERE id = ? LIMIT 1', [String(id || '')]);
  return r || null;
}

function detalle(r, usuarioId) {
  return {
    ...resumenFila(r, usuarioId),
    versionFormato: r.version_formato,
    inspectorCargo: r.inspector_cargo || '',
    firmaInspectorUrl: r.firma_inspector_url || '',
    firmaCoordinadorUrl: r.firma_coordinador_url || '',
    fechaFirmaCoordinador: r.fecha_firma_coordinador || null,
    coordinadorUsuario: r.coordinador_usuario || '',
    esElCoordinador: !!r.coordinador_usuario && String(r.coordinador_usuario) === String(usuarioId),
    respuestas: parseJson(r.respuestas_json, []),
    observaciones: r.observaciones || '',
    planAccion: r.plan_accion || '',
    fotos: parseJson(r.fotos_json, []),
  };
}

// Usuarios que se sugieren como coordinador: rol de la lista y misma operación (o misma regional si el rol termina en R).
// Devuelve [{ id, nombre }] (ID de Maestro_Usuarios), como Informes Disciplinarios toma el nombre de quien reporta.
async function coordinadoresSugeridos(operacion) {
  const cfg = await configuracion();
  if (!cfg.rolesCoordinador.length || !operacion) return [];
  const [[op]] = await pool.execute('SELECT REGIONAL FROM Maestro_Operaciones WHERE OPERACIÓN = ? LIMIT 1', [operacion]);
  const regional = op ? op.REGIONAL : '';
  const ph = cfg.rolesCoordinador.map(() => '?').join(',');
  const [rows] = await pool.execute(
    `SELECT ID, Nombre, Colaborador, Rol, Regional, \`Operación\` AS operacion FROM Maestro_Usuarios WHERE Rol IN (${ph})`,
    cfg.rolesCoordinador
  );
  return rows
    .filter((u) => (/r$/i.test(u.Rol) ? normalizar(u.Regional) === normalizar(regional) : String(u.operacion || '').split(',').some((o) => normalizar(o) === normalizar(operacion))))
    .map((u) => ({ id: String(u.ID), nombre: nombreDeUsuario(u) }))
    .filter((u) => u.nombre)
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

// ── PDF ──────────────────────────────────────────────────────────────────────
function esc(v) {
  return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function fechaCorta(v) {
  const s = fechaIso(v);
  return s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '';
}

// HTML de la plantilla (Maestro_Plantillas o, si no existe, la de respaldo) con código, versión y fecha ya puestos
async function htmlPlantilla(formato) {
  if (formato.plantilla) {
    try {
      return (await obtenerPlantilla(formato.plantilla)).contenido_html;
    } catch (err) {
      console.warn(`[inspeccionesSst] Sin plantilla ${formato.plantilla} en Maestro_Plantillas; se usa la de respaldo:`, err.message);
    }
  }
  return aplicarFormatoPlantilla(fs.readFileSync(PLANTILLA_RESPALDO_PROPIA[formato.plantilla] || PLANTILLA_RESPALDO[formato.tipo_lista] || PLANTILLA_RESPALDO.chequeo, 'utf8'),
    { codigo: formato.codigo, version: formato.version, fecha: formato.fechaFormato });
}

// Datos que llenan la plantilla. r: fila de Dynamic_Inspecciones_SST.
function datosPdf(formato, r) {
  const respuestas = parseJson(r.respuestas_json, []);
  const fotos = parseJson(r.fotos_json, []);
  const elementos = formato.tipo_lista === 'elementos';
  const et = formato.etiquetas || ETIQUETAS;
  const equipos = formato.tipo_lista === 'extintores' ? datosPdfEquipos(formato, respuestas)
    : formato.tipo_lista === 'epp' ? datosPdfTrabajadores(respuestas) : {};
  let grupoActual = null;
  let numGrupo = 0;
  const filas = respuestas.map((it) => {
    const g = it.grupo || '';
    const nuevo = g && g !== grupoActual && !elementos;
    if (nuevo) numGrupo++;
    // data-n: número de la sección, para las plantillas que numeran los bloques (p. ej. riesgo mecánico)
    const cab = nuevo ? `<tr><td colspan="4" class="grupo" data-n="${numGrupo}">${esc(g)}</td></tr>` : '';
    grupoActual = g;
    if (formato.escala === 'BRM') {
      const cab2 = nuevo ? `<tr><td colspan="12" class="grupo" data-n="${numGrupo}">${esc(g)}</td></tr>` : '';
      const marca = (e) => `<td class="m${it.estado === e ? ` on-${e}` : ''}">${it.estado === e ? 'X' : ''}</td>`;
      const val = (v) => `<td class="m${it.valoracion === v ? ' on-V' : ''}">${it.valoracion === v ? 'X' : ''}</td>`;
      return `${cab2}<tr>
        <td class="desc"><b>${esc(it.orden)}.</b> ${esc(it.texto)}</td>
        ${['B', 'R', 'M', 'NA'].map(marca).join('')}${VALORACIONES.map(val).join('')}
        <td class="obs">${esc(it.observacion || '')}</td>
        <td class="fec">${esc(it.fechaProyectada ? fechaCorta(it.fechaProyectada) : '')}</td>
        <td class="fec">${esc(it.fechaCierre ? fechaCorta(it.fechaCierre) : '')}</td>
        <td class="resp">${esc(it.responsableCierre || '')}</td>
      </tr>`;
    }
    const estado = `<td class="res res-${esc(it.resultado)}">${esc(TEXTO_RESULTADO[it.resultado] || it.resultado)}</td>`;
    if (elementos) {
      return `<tr>
        <td class="num">${esc(it.orden)}</td>
        <td>${esc(it.texto)}</td>
        <td class="uni">${esc(it.unidad || '')}</td>
        <td class="ven">${esc(it.vencimiento ? fechaCorta(it.vencimiento) : (it.pideVencimiento ? '' : 'No aplica'))}</td>
        <td class="can">${it.cantidad == null ? '' : esc(it.cantidad)}</td>
        ${estado}
        <td class="obs">${esc(it.observacion || '')}</td>
      </tr>`;
    }
    return `${cab}<tr>
        <td class="num">${esc(it.orden)}</td>
        <td>${esc(it.texto)}</td>
        ${estado}
        <td class="obs">${esc(it.observacion || '')}</td>
      </tr>`;
  }).join('');
  const firma = (url, fecha) => (url ? firmaConFecha(`<img src="${esc(url)}" alt="Firma">`, fecha) : '<span class="sin">Pendiente de firma</span>');
  const unaFirma = !!Number(r.inspector_es_coordinador); // la hizo el coordinador: solo su firma, a todo el ancho
  return {
    logo_src: LOGO_BASE64,
    titulo: esc(formato.titulo_pdf || formato.nombre),
    marca_planeada: r.tipo_inspeccion === 'Planeada' ? '<b class="x">X</b>' : '',
    marca_no_planeada: r.tipo_inspeccion === 'No planeada' ? '<b class="x">X</b>' : '',
    fecha_inspeccion: esc(fechaCorta(r.fecha_inspeccion)),
    operacion: esc(r.operacion) + (r.regional ? ` · ${esc(r.regional)}` : ''),
    ubicacion: esc(r.ubicacion || ''),
    responsable_area: esc(r.responsable_area || ''),
    etiqueta_ubicacion: esc(et.ubicacion),
    etiqueta_plan: esc(et.plan),
    etiqueta_observaciones: esc(et.observaciones),
    observaciones: esc(r.observaciones || 'Sin observaciones.'),
    titulo_lista: esc((respuestas[0] && respuestas[0].grupo) || 'Elementos para inspeccionar'),
    inspector_nombre: esc(r.inspector_nombre),
    inspector_cargo: esc(r.inspector_cargo || ''),
    filas_items: formato.tipo_lista === 'extintores' || formato.tipo_lista === 'epp' ? equipos.filas : filas,
    etiqueta_responsable: esc(et.responsable || ETIQUETAS.responsable),
    total_trabajadores: formato.tipo_lista === 'epp' ? respuestas.length : 0,
    cabecera_condiciones: equipos.cabecera || '',
    columnas_condiciones: equipos.columnas || 0,
    filas_resumen: equipos.resumen || '',
    total_extintores: Number(r.total_c || 0) + Number(r.total_nc || 0),
    total_c: r.total_c,
    total_nc: r.total_nc,
    total_na: r.total_na,
    cumplimiento: r.cumplimiento,
    seccion_observaciones: r.observaciones ? `<div class="titulo">${esc(et.observaciones)}</div><div class="caja">${esc(r.observaciones)}</div>` : '',
    plan_accion: esc(r.plan_accion || (r.total_nc ? '' : 'Sin hallazgos: no se requiere plan de acción.')),
    seccion_fotos: fotos.length ? `<div class="titulo">Evidencia fotográfica</div>
      <table class="fotos"><tr>${fotos.map((u, i) => `<td><img src="${esc(u)}" alt="Evidencia ${i + 1}"></td>`).join('')}</tr></table>` : '',
    clase_firma_1: unaFirma ? 'oculta' : '',
    clase_firma_2: unaFirma ? 'unica' : '',
    firma_1_html: firma(r.firma_coordinador_url, r.fecha_firma_coordinador),
    rol_firma_1: esc(formato.firma_1 || 'Coordinador'),
    nombre_firma_1: esc(r.coordinador_nombre || ''),
    firma_2_html: firma(r.firma_inspector_url, r.fecha_registro),
    rol_firma_2: esc(unaFirma ? (formato.firma_1 || 'Coordinador') : (formato.firma_2 || 'SST')),
    nombre_firma_2: esc(r.inspector_nombre || '') + (r.inspector_cargo ? ` · ${esc(r.inspector_cargo)}` : ''),
    radicado: radicado(r.id),
  };
}

// EPP: un bloque por trabajador (nombre, cédula y cargo) con sus elementos, la parte del cuerpo, estado, uso y observación
function datosPdfTrabajadores(trabajadores) {
  const filas = trabajadores.map((t) => `<tbody class="trab">
      <tr><td colspan="5" class="trab-hd">${esc(t.orden)}. ${esc(t.nombre)} <span>· C.C. ${esc(t.identificacion)}${t.cargo ? ` · ${esc(t.cargo)}` : ''}</span></td></tr>
      ${(t.elementos || []).map((e) => `<tr>
        <td class="parte">${esc(e.parte)}</td>
        <td>${esc(e.texto)}</td>
        <td class="est est-${esc(e.estado || 'X')}">${esc(e.estadoTexto || '—')}</td>
        <td class="uso uso-${esc(e.uso)}">${esc(e.usoTexto)}</td>
        <td class="obs">${esc(e.observacion || '')}</td>
      </tr>`).join('')}
    </tbody>`).join('');
  return { filas };
}

// Tabla de extintores y su resumen de acciones (tipo_lista 'extintores')
function datosPdfEquipos(formato, equipos) {
  const conds = formato.items || [];
  const textoCond = (it, v) => (OPCIONES_CONDICION[it.opciones] || OPCIONES_CONDICION.BM).texto[v] || '';
  const buena = (it, v) => (OPCIONES_CONDICION[it.opciones] || OPCIONES_CONDICION.BM).bueno === v;
  const cabecera = conds.map((it) => `<th class="cond">${esc(it.texto)}</th>`).join('');
  const filas = equipos.map((e) => `<tr>
      <td class="num">${esc(e.orden)}</td>
      <td>${esc(e.tipo)}</td><td>${esc(e.agente)}</td><td class="cen">${esc(e.capacidad)}</td>
      <td class="cen">${esc(fechaCorta(e.recarga))}</td><td class="cen${e.vencido ? ' mal' : ''}">${esc(fechaCorta(e.proximaRecarga))}</td>
      <td>${esc(e.ubicacion)}</td>
      ${conds.map((it) => { const v = (e.condiciones || {})[it.orden]; return `<td class="cond ${v ? (buena(it, v) ? 'bien' : 'mal') : ''}">${esc(textoCond(it, v))}</td>`; }).join('')}
      <td class="res res-${esc(e.resultado)}">${esc(TEXTO_RESULTADO[e.resultado] || e.resultado)}</td>
    </tr>`).join('');
  const malos = equipos.filter((e) => e.resultado === 'NC');
  const resumen = malos.length ? malos.map((e) => `<tr>
      <td class="num">${esc(e.orden)}</td>
      <td>${esc((e.hallazgos || []).join('; '))}${e.ubicacion ? `<div class="sub">${esc(e.ubicacion)}</div>` : ''}</td>
      <td>${esc(e.accion)}</td><td>${esc(e.responsable)}</td>
      <td class="cen">${esc(fechaCorta(e.fechaInicio))}</td><td class="cen">${esc(fechaCorta(e.fechaFin))}</td>
    </tr>`).join('') : '<tr><td colspan="6" class="cen">Todos los extintores están en buen estado: no se requieren acciones.</td></tr>';
  return { filas, cabecera, columnas: conds.length, resumen };
}

async function htmlPdf(formato, r) {
  const cuerpo = reemplazarVariables(await htmlPlantilla(formato), datosPdf(formato, r));
  return `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"></head><body style="margin:0">${cuerpo}</body></html>`;
}

// Registra (o actualiza) el PDF como documento de empresa, igual que ATS. Si falla, la inspección y su PDF quedan.
async function registrarDocumentoEmpresa(formato, r, pdfUrl) {
  const cfg = await configuracion();
  if (!cfg.tipoDocumento) return r.id_doc_empresa || null;
  const observaciones = `${formato.nombre} · ${r.operacion} · ${fechaCorta(r.fecha_inspeccion)} · ${r.cumplimiento}% cumplimiento`;
  try {
    if (r.id_doc_empresa) {
      await pool.execute('UPDATE Maestro_docEmpresa SET Url = ?, Observaciones = ? WHERE id = ?', [pdfUrl, observaciones, r.id_doc_empresa]);
      return r.id_doc_empresa;
    }
    const tipo = await obtenerTipoDocumentoConfig(pool, cfg.tipoDocumento);
    const fecha = fechaIso(r.fecha_inspeccion);
    return await registrarDocGeneral(pool, {
      tipoDocumentoId: cfg.tipoDocumento,
      prefijo: (tipo && tipo.Prefijo) || 'INSP',
      regional: r.regional || null,
      operacion: r.operacion,
      usuario: r.inspector_nombre || r.inspector_usuario,
      observaciones,
      url: pdfUrl,
      mes: Number(fecha.slice(5, 7)) || null,
      ano: Number(fecha.slice(0, 4)) || null,
    });
  } catch (err) {
    console.error('[inspeccionesSst] No se pudo registrar el documento de empresa de', r.id, err.message);
    return r.id_doc_empresa || null;
  }
}

// Genera el PDF, lo sube, lo registra como documento de empresa y guarda la URL en la inspección
async function generarPdf(r) {
  const formato = await obtenerFormato(r.formato) || {
    nombre: r.codigo_formato, titulo_pdf: r.codigo_formato, codigo: r.codigo_formato, version: r.version_formato, firma_1: 'Coordinador', firma_2: 'SST',
  };
  const pdf = await generarPDFDesdeHTML(await htmlPdf(formato, r));
  const pdfUrl = await subirArchivoInspeccionSst(`${r.formato}/${r.id}.pdf`, Buffer.from(pdf), 'application/pdf');
  const idDoc = await registrarDocumentoEmpresa(formato, r, pdfUrl);
  await pool.execute('UPDATE Dynamic_Inspecciones_SST SET pdf_url = ?, id_doc_empresa = ? WHERE id = ?', [pdfUrl, idDoc, r.id]);
  return pdfUrl;
}

// Al eliminar una inspección, su documento de empresa queda marcado como anulado (como en ATS)
async function anularDocumentoEmpresa(conn, r) {
  if (!r.id_doc_empresa) return;
  await conn.execute(
    "UPDATE Maestro_docEmpresa SET Observaciones = CONCAT(COALESCE(Observaciones, ''), ' [ANULADO / INSPECCIÓN ELIMINADA]') WHERE id = ?",
    [r.id_doc_empresa]
  );
}

// ── Registrar ────────────────────────────────────────────────────────────────
function error(status, mensaje) {
  const e = new Error(mensaje);
  e.status = status;
  return e;
}

function bufferDeDataUrl(dataUrl) {
  const m = String(dataUrl || '').match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,(.+)$/);
  return m ? { tipo: m[1], buffer: Buffer.from(m[2], 'base64') } : null;
}

// Lo que se responde en el formulario (sirve para registrar y para editar): tipo, fecha, ubicación, responsable del
// área, respuestas con sus totales, plan de acción y observaciones. Lanza un error 400 con el primer dato que falta.
function leerContenido(formato, d) {
  let tipo = '';
  if (formato.pide_tipo) {
    tipo = TIPOS.find((t) => normalizar(t) === normalizar(d.tipo));
    if (!tipo) throw error(400, 'Indique si la inspección es planeada o no planeada.');
  }
  const ubicacion = String(d.ubicacion || '').trim().slice(0, 160);
  if (formato.pide_ubicacion && !ubicacion) throw error(400, `Escriba el dato «${formato.etiquetas.ubicacion}».`);
  const responsableArea = formato.pide_responsable_area ? String(d.responsableArea || '').trim().slice(0, 160) : '';
  if (formato.pide_responsable_area && !responsableArea) throw error(400, `Escriba el dato «${formato.etiquetas.responsable}».`);
  const hoy = ahoraBogota();
  const fecha = String(d.fecha || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw error(400, 'Indique la fecha de la inspección.');
  if (fecha > hoy.fecha) throw error(400, 'La fecha de la inspección no puede ser posterior a hoy.');
  if (formato.tipo_lista === 'epp') {
    const tr = leerTrabajadores(formato, d);
    return { tipo, ubicacion, responsableArea, fecha, ...tr, observaciones: String(d.observaciones || '').trim().slice(0, 4000) };
  }
  if (formato.tipo_lista === 'extintores') {
    const eq = leerEquipos(formato, d, fecha);
    return { tipo, ubicacion, responsableArea, fecha, ...eq, observaciones: String(d.observaciones || '').trim().slice(0, 4000) };
  }
  const mapa = new Map((Array.isArray(d.respuestas) ? d.respuestas : []).map((x) => [Number(x && x.orden), x]));
  if (formato.escala === 'BRM') {
    const respuestas = formato.items.map((it) => leerPuntoBrm(it, mapa.get(Number(it.orden)) || {}, fecha));
    return { tipo, ubicacion, responsableArea, fecha, ...totales(respuestas), planAccion: planDeHallazgos(respuestas), observaciones: String(d.observaciones || '').trim().slice(0, 4000) };
  }
  const respuestas = formato.items.map((it) => {
    const x = mapa.get(Number(it.orden)) || {};
    const resultado = String(x.resultado || '').toUpperCase();
    if (!RESULTADOS.includes(resultado)) throw error(400, `Falta responder la pregunta ${it.orden}: «${it.texto}».`);
    const observacion = String(x.observacion || '').trim().slice(0, 500);
    if (resultado === 'NC' && !observacion) throw error(400, `Escriba la observación de la pregunta ${it.orden}, marcada como No cumple.`);
    const fila = { orden: it.orden, grupo: it.grupo || '', texto: it.texto, resultado, observacion };
    if (formato.tipo_lista !== 'elementos') return fila;
    // Elementos (botiquín): cantidad encontrada y fecha de vencimiento
    const nombre = `${it.orden}. «${it.texto}»`;
    let cantidad = null;
    const crudo = x.cantidad;
    if (crudo !== undefined && crudo !== null && String(crudo).trim() !== '') {
      cantidad = Number(crudo);
      if (!Number.isInteger(cantidad) || cantidad < 0 || cantidad > 99999) throw error(400, `La cantidad del elemento ${nombre} no es válida.`);
    }
    if (resultado !== 'NA' && cantidad === null) throw error(400, `Escriba la cantidad encontrada del elemento ${nombre}.`);
    if (resultado === 'C' && cantidad === 0) throw error(400, `El elemento ${nombre} no tiene existencias: márquelo como No cumple.`);
    let vencimiento = '';
    if (it.pideVencimiento) {
      vencimiento = String(x.vencimiento || '').slice(0, 10);
      if (vencimiento && !/^\d{4}-\d{2}-\d{2}$/.test(vencimiento)) throw error(400, `La fecha de vencimiento del elemento ${nombre} no es válida.`);
      if (resultado === 'C' && !vencimiento) throw error(400, `Escriba la fecha de vencimiento del elemento ${nombre}.`);
      if (resultado === 'C' && vencimiento < fecha) throw error(400, `El elemento ${nombre} está vencido: márquelo como No cumple.`);
    }
    return { ...fila, unidad: it.unidad || '', pideVencimiento: !!it.pideVencimiento, cantidad, vencimiento };
  });
  const totalC = respuestas.filter((x) => x.resultado === 'C').length;
  const totalNc = respuestas.filter((x) => x.resultado === 'NC').length;
  const totalNa = respuestas.filter((x) => x.resultado === 'NA').length;
  const cumplimiento = totalC + totalNc ? Math.round((totalC * 100) / (totalC + totalNc)) : 100;

  const planAccion = String(d.planAccion || '').trim().slice(0, 4000);
  if (totalNc && !planAccion) throw error(400, `Hay puntos que no cumplen: escriba «${formato.etiquetas.plan}».`);
  const observaciones = String(d.observaciones || '').trim().slice(0, 4000);
  return { tipo, ubicacion, responsableArea, fecha, respuestas, totalC, totalNc, totalNa, cumplimiento, planAccion, observaciones };
}

function totales(respuestas) {
  const totalC = respuestas.filter((x) => x.resultado === 'C').length;
  const totalNc = respuestas.filter((x) => x.resultado === 'NC').length;
  const totalNa = respuestas.filter((x) => x.resultado === 'NA').length;
  return { respuestas, totalC, totalNc, totalNa, cumplimiento: totalC + totalNc ? Math.round((totalC * 100) / (totalC + totalNc)) : 100 };
}

const fechaValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v);

// Un punto de la escala Bueno / Regular / Malo: x = { orden, estado, valoracion, observacion (anomalía),
// fechaProyectada, fechaCierre, responsableCierre }
function leerPuntoBrm(it, x, fecha) {
  const estado = String(x.estado || '').toUpperCase();
  const def = ESCALA_BRM[estado];
  const nombre = `${it.orden}. «${it.texto}»`;
  if (!def) throw error(400, `Falta calificar el punto ${nombre}.`);
  const fila = { orden: it.orden, grupo: it.grupo || '', texto: it.texto, resultado: def.resultado, estado, estadoTexto: def.texto, observacion: '' };
  if (def.resultado !== 'NC') return fila;
  const valoracion = String(x.valoracion || '').toUpperCase();
  if (!VALORACIONES.includes(valoracion)) throw error(400, `Indique la valoración (A, B o C) del punto ${nombre}, marcado como ${def.texto}.`);
  const observacion = String(x.observacion || '').trim().slice(0, 500);
  if (!observacion) throw error(400, `Describa la anomalía detectada en el punto ${nombre}.`);
  const fechaProyectada = String(x.fechaProyectada || '').slice(0, 10);
  if (!fechaValida(fechaProyectada)) throw error(400, `Indique la fecha proyectada de revisión del punto ${nombre}.`);
  if (fechaProyectada < fecha) throw error(400, `La fecha proyectada del punto ${nombre} no puede ser anterior a la inspección.`);
  const fechaCierre = String(x.fechaCierre || '').slice(0, 10);
  if (fechaCierre && !fechaValida(fechaCierre)) throw error(400, `La fecha de cierre del punto ${nombre} no es válida.`);
  if (fechaCierre && fechaCierre < fecha) throw error(400, `La fecha de cierre del punto ${nombre} no puede ser anterior a la inspección.`);
  const responsableCierre = String(x.responsableCierre || '').trim().slice(0, 160);
  if (!responsableCierre) throw error(400, `Escriba el responsable del cierre del punto ${nombre}.`);
  return { ...fila, valoracion, observacion, fechaProyectada, fechaCierre, responsableCierre };
}

// Plan de acción de la escala B/R/M: una línea por hallazgo, para el detalle, el enlace de firma y la lista
function planDeHallazgos(respuestas) {
  return respuestas.filter((x) => x.resultado === 'NC').map((x) =>
    `${x.orden}. ${x.texto} (${x.estadoTexto}, valoración ${x.valoracion}): ${x.observacion} — Responsable: ${x.responsableCierre} — Revisión: ${fechaCorta(x.fechaProyectada)}${x.fechaCierre ? ` · Cierre: ${fechaCorta(x.fechaCierre)}` : ''}`
  ).join('\n').slice(0, 4000);
}

// Extintores: d.equipos = [{ tipo, agente, capacidad, ubicacion, recarga, proximaRecarga, condiciones: { orden: valor },
// accion, responsable, fechaInicio, fechaFin }]. El estado de cada uno lo calcula el servidor: No cumple si una condición
// es mala o la próxima recarga ya pasó. Se guarda con orden / texto / resultado / observacion, como las demás listas,
// para que el detalle, el enlace de firma y la edición los lean igual.
function leerEquipos(formato, d, fecha) {
  const lista = Array.isArray(d.equipos) ? d.equipos : [];
  if (!lista.length) throw error(400, 'Agregue al menos un extintor.');
  if (lista.length > MAX_EQUIPOS) throw error(400, `Máximo ${MAX_EQUIPOS} extintores por inspección.`);
  const txt = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
  const fechaValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v);
  const respuestas = lista.map((x, i) => {
    const n = i + 1;
    const nombre = `Extintor ${n}`;
    const e = {
      orden: n, grupo: '', tipo: txt(x.tipo, 60), agente: txt(x.agente, 80), capacidad: txt(x.capacidad, 30), ubicacion: txt(x.ubicacion, 120),
      recarga: txt(x.recarga, 10), proximaRecarga: txt(x.proximaRecarga, 10),
    };
    if (!e.tipo) throw error(400, `${nombre}: escriba el tipo de extintor.`);
    if (!e.agente) throw error(400, `${nombre}: escriba la clase de agente extintor.`);
    if (!e.capacidad) throw error(400, `${nombre}: escriba la capacidad.`);
    if (!e.ubicacion) throw error(400, `${nombre}: escriba la ubicación.`);
    if (!fechaValida(e.recarga)) throw error(400, `${nombre}: escriba la fecha de la última recarga.`);
    if (!fechaValida(e.proximaRecarga)) throw error(400, `${nombre}: escriba la fecha de la próxima recarga.`);
    if (e.proximaRecarga < e.recarga) throw error(400, `${nombre}: la próxima recarga no puede ser anterior a la última.`);
    const cond = x.condiciones || {};
    e.condiciones = {};
    const hallazgos = [];
    formato.items.forEach((it) => {
      const op = OPCIONES_CONDICION[it.opciones] || OPCIONES_CONDICION.BM;
      const v = String(cond[it.orden] || '').toUpperCase();
      if (!op.valores.includes(v)) throw error(400, `${nombre}: falta calificar «${it.texto}».`);
      e.condiciones[it.orden] = v;
      if (v !== op.bueno) hallazgos.push(`${it.texto}: ${op.texto[v]}`);
    });
    e.vencido = e.proximaRecarga < fecha;
    if (e.vencido) hallazgos.push(`Recarga vencida el ${fechaCorta(e.proximaRecarga)}`);
    e.hallazgos = hallazgos;
    e.resultado = hallazgos.length ? 'NC' : 'C';
    if (e.resultado === 'NC') {
      e.accion = txt(x.accion, 500);
      e.responsable = txt(x.responsable, 120);
      e.fechaInicio = txt(x.fechaInicio, 10);
      e.fechaFin = txt(x.fechaFin, 10);
      if (!e.accion) throw error(400, `${nombre} tiene hallazgos: escriba la acción a seguir.`);
      if (!e.responsable) throw error(400, `${nombre}: escriba el responsable de la acción.`);
      if (!fechaValida(e.fechaInicio)) throw error(400, `${nombre}: escriba la fecha de iniciación de la acción.`);
      if (!fechaValida(e.fechaFin)) throw error(400, `${nombre}: escriba la fecha de terminación de la acción.`);
      if (e.fechaFin < e.fechaInicio) throw error(400, `${nombre}: la terminación no puede ser anterior a la iniciación.`);
    }
    // Campos comunes para el detalle y el enlace de firma
    e.texto = [`Extintor ${n}`, [e.tipo, e.agente, e.capacidad].filter(Boolean).join(' · '), e.ubicacion].filter(Boolean).join(' — ');
    e.observacion = hallazgos.length ? `${hallazgos.join('; ')}. Acción: ${e.accion} (${e.responsable}, ${fechaCorta(e.fechaInicio)} a ${fechaCorta(e.fechaFin)})` : '';
    return e;
  });
  const totalC = respuestas.filter((x) => x.resultado === 'C').length;
  const totalNc = respuestas.length - totalC;
  const planAccion = respuestas.filter((x) => x.resultado === 'NC')
    .map((x) => `Extintor ${x.orden} (${x.ubicacion}): ${x.accion} — Responsable: ${x.responsable} — ${fechaCorta(x.fechaInicio)} a ${fechaCorta(x.fechaFin)}`).join('\n');
  return { respuestas, totalC, totalNc, totalNa: 0, cumplimiento: Math.round((totalC * 100) / respuestas.length), planAccion };
}

// EPP: d.trabajadores = [{ identificacion, nombre, cargo, idVinculacion, elementos: [{ orden, estado, uso, observacion }] }].
// El trabajador queda No cumple si algún elemento es hallazgo; los totales y el cumplimiento cuentan elementos.
function leerTrabajadores(formato, d) {
  const lista = Array.isArray(d.trabajadores) ? d.trabajadores : [];
  if (!lista.length) throw error(400, 'Agregue al menos un trabajador.');
  if (lista.length > MAX_TRABAJADORES) throw error(400, `Máximo ${MAX_TRABAJADORES} trabajadores por inspección.`);
  const txt = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
  const items = new Map(formato.items.map((it) => [Number(it.orden), it]));
  const vistos = new Set();
  const respuestas = lista.map((x, i) => {
    const t = { orden: i + 1, grupo: '', identificacion: txt(x.identificacion, 20), nombre: txt(x.nombre, 160), cargo: txt(x.cargo, 120), idVinculacion: txt(x.idVinculacion, 40) };
    const quien = t.nombre || `Trabajador ${i + 1}`;
    if (!t.identificacion || !t.nombre) throw error(400, `Trabajador ${i + 1}: faltan su nombre o su cédula.`);
    if (vistos.has(t.identificacion)) throw error(400, `${quien} está repetido en la inspección.`);
    vistos.add(t.identificacion);
    const els = Array.isArray(x.elementos) ? x.elementos : [];
    if (!els.length) throw error(400, `${quien}: escoja los elementos de protección que le aplican.`);
    const usados = new Set();
    t.elementos = els.map((e) => {
      const it = items.get(Number(e && e.orden));
      if (!it) throw error(400, `${quien}: hay un elemento que no está en el formato.`);
      if (usados.has(it.orden)) throw error(400, `${quien}: el elemento «${it.texto}» está repetido.`);
      usados.add(it.orden);
      const uso = String(e.uso || '').toUpperCase();
      if (!EPP_USOS[uso]) throw error(400, `${quien}, «${it.texto}»: indique si lo usa, si hay que cambiarlo por deterioro o si no lo lleva puesto.`);
      const estado = String(e.estado || '').toUpperCase();
      if (uso !== 'NP' && !EPP_ESTADOS[estado]) throw error(400, `${quien}, «${it.texto}»: indique su estado (Bueno, Regular o Malo).`);
      const hallazgo = estado === 'M' || uso === 'CD' || uso === 'NP';
      const observacion = txt(e.observacion, 300);
      if ((estado === 'M' || uso === 'CD') && !observacion) throw error(400, `${quien}, «${it.texto}»: describa el hallazgo.`);
      return {
        orden: it.orden, parte: it.grupo || '', texto: it.texto,
        estado: uso === 'NP' && !EPP_ESTADOS[estado] ? '' : estado, estadoTexto: EPP_ESTADOS[estado] || '',
        uso, usoTexto: EPP_USOS[uso], observacion, hallazgo,
      };
    }).sort((a, b) => a.orden - b.orden);
    const malos = t.elementos.filter((e) => e.hallazgo);
    t.resultado = malos.length ? 'NC' : 'C';
    t.estadoTexto = malos.length ? 'Con hallazgos' : 'Sin hallazgos';
    // Campos comunes para el detalle, el enlace de firma y la lista
    t.texto = [t.nombre, `C.C. ${t.identificacion}`, t.cargo].filter(Boolean).join(' · ');
    t.observacion = malos.map((e) => `${e.texto}: ${[e.estadoTexto, e.usoTexto].filter(Boolean).join(', ')}${e.observacion ? ` (${e.observacion})` : ''}`).join('; ');
    return t;
  });
  const todos = respuestas.flatMap((t) => t.elementos);
  const totalNc = todos.filter((e) => e.hallazgo).length;
  const totalC = todos.length - totalNc;
  const planAccion = respuestas.flatMap((t) => t.elementos.filter((e) => e.hallazgo).map((e) =>
    `${t.nombre}${t.cargo ? ` (${t.cargo})` : ''}: ${e.texto} — ${[e.estadoTexto, e.usoTexto].filter(Boolean).join(', ')}${e.observacion ? `: ${e.observacion}` : ''}`)).join('\n').slice(0, 4000);
  return { respuestas, totalC, totalNc, totalNa: 0, cumplimiento: todos.length ? Math.round((totalC * 100) / todos.length) : 100, planAccion };
}

// EPP: por cada cargo, los elementos de su última inspección (primero en la misma operación, luego en cualquiera)
async function eppPorCargo(clave, operacion) {
  const [rows] = await pool.execute(
    `SELECT operacion, respuestas_json FROM Dynamic_Inspecciones_SST WHERE formato = ? ORDER BY fecha_inspeccion DESC, fecha_registro DESC LIMIT 120`,
    [clave]
  );
  const mapa = {};
  const llenar = (soloOp) => rows.forEach((r) => {
    if (soloOp !== (normalizar(r.operacion) === normalizar(operacion))) return;
    parseJson(r.respuestas_json, []).forEach((t) => {
      const k = normalizar(t.cargo);
      if (k && !mapa[k] && Array.isArray(t.elementos) && t.elementos.length) mapa[k] = t.elementos.map((e) => Number(e.orden));
    });
  });
  llenar(true);
  llenar(false);
  return mapa;
}

// EPP: trabajadores activos de la operación (Maestro_Vinculación), para escogerlos como en Registro de participación,
// cada uno con los elementos sugeridos para su cargo (los de la última inspección de ese cargo)
async function trabajadoresConEpp(clave, operacion) {
  const [lista, porCargo] = await Promise.all([trabajadoresOperacion(operacion), eppPorCargo(clave, operacion)]);
  return lista.map((t) => ({ ...t, sugeridos: porCargo[normalizar(t.cargo)] || [] }));
}

async function trabajadoresOperacion(operacion) {
  const [rows] = await pool.execute(
    `SELECT \`Id Vinculación\` AS id_vinculacion, Trabajador, Identificación AS identificacion, Cargo AS cargo
       FROM \`Maestro_Vinculación\` WHERE Estado = 'Activo' AND Operación = ? ORDER BY Trabajador`,
    [operacion]
  );
  return rows.map((t) => {
    const partes = String(t.Trabajador || '').split(' ** ');
    return { idVinculacion: String(t.id_vinculacion), identificacion: String(t.identificacion || ''), nombre: partes[partes.length - 1].trim(), cargo: t.cargo || '' };
  }).filter((t) => t.identificacion && t.nombre);
}

// Extintores de la última inspección de la operación (para no escribirlos otra vez): solo sus datos, sin calificaciones
async function equiposAnteriores(clave, operacion) {
  const [[r]] = await pool.execute(
    'SELECT respuestas_json FROM Dynamic_Inspecciones_SST WHERE formato = ? AND operacion = ? ORDER BY fecha_inspeccion DESC, fecha_registro DESC LIMIT 1',
    [clave, operacion]
  );
  return parseJson(r && r.respuestas_json, []).map((e) => ({
    tipo: e.tipo || '', agente: e.agente || '', capacidad: e.capacidad || '', ubicacion: e.ubicacion || '',
    recarga: e.recarga || '', proximaRecarga: e.proximaRecarga || '',
  }));
}

/* datos: { tipo, fecha, regional, operacion, respuestas: [{ orden, resultado, observacion }], observaciones, planAccion,
   coordinadorUsuario (ID de Maestro_Usuarios) | coordinadorNombre (si no tiene usuario), firmaCoordinador (dataURL,
   opcional: si no firma ahora, firma después desde el detalle), firmaInspector (dataURL) | usarFirmaRegistrada,
   fotos: [dataURL] }. Si quien registra es coordinador, no se pide coordinador: una sola firma, la suya. */
async function crear(acceso, clave, datos) {
  const formato = await obtenerFormato(clave);
  if (!formato) throw error(404, 'El formato de inspección no existe o está inactivo.');
  if (!formato.items.length) throw error(400, 'El formato no tiene preguntas configuradas.');
  const d = datos || {};

  const { tipo, ubicacion, responsableArea, fecha, respuestas, totalC, totalNc, totalNa, cumplimiento, planAccion, observaciones } = leerContenido(formato, d);
  const hoy = ahoraBogota();
  const operacion = String(d.operacion || '').trim();
  if (!operacion) throw error(400, 'Seleccione la operación inspeccionada.');
  if (!enAlcance(acceso, operacion)) throw error(403, 'La operación seleccionada está fuera de su alcance.');
  const [[op]] = await pool.execute('SELECT REGIONAL FROM Maestro_Operaciones WHERE OPERACIÓN = ? LIMIT 1', [operacion]);
  if (!op) throw error(400, 'La operación seleccionada no existe.');

  const cfg = await configuracion();
  const fotos = (Array.isArray(d.fotos) ? d.fotos : []).slice(0, cfg.maxFotos).map(bufferDeDataUrl).filter(Boolean);

  // Datos de quien registra (firma como SST)
  const [[u]] = await pool.execute('SELECT ID, Nombre, Colaborador, Cargo FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [acceso.usuarioId]);
  const nombreColaborador = u && u.Colaborador ? String(u.Colaborador).split(' ** ')[1] : '';
  const inspectorNombre = ((nombreColaborador || (u && u.Nombre) || acceso.usuarioNombre || acceso.usuarioId) + '').trim();
  const inspectorCargo = (u && u.Cargo) || '';
  const inspectorEsCoordinador = esRolCoordinador(acceso.rol, cfg);

  // Coordinador: quien registra (si es coordinador), uno de los sugeridos de la operación o un nombre escrito
  let coordinadorUsuario = null;
  let coordinadorNombre = '';
  if (inspectorEsCoordinador) {
    coordinadorUsuario = String(acceso.usuarioId);
    coordinadorNombre = inspectorNombre;
  } else if (d.coordinadorUsuario) {
    const c = (await coordinadoresSugeridos(operacion)).find((x) => x.id === String(d.coordinadorUsuario));
    if (!c) throw error(400, 'El coordinador escogido no pertenece a la operación inspeccionada.');
    coordinadorUsuario = c.id;
    coordinadorNombre = c.nombre;
  } else {
    coordinadorNombre = String(d.coordinadorNombre || '').trim().slice(0, 160);
  }
  if (!coordinadorNombre) throw error(400, 'Escoja el coordinador que acompaña la inspección.');

  const id = crypto.randomUUID();
  const claveFirma = await claveFirmaUsuario(acceso.usuarioId);
  let firmaInspectorUrl = null;
  const firmaNueva = bufferDeDataUrl(d.firmaInspector);
  if (firmaNueva) {
    firmaInspectorUrl = await subirFirma(claveFirma, firmaNueva.buffer); // queda como su firma registrada
  } else if (d.usarFirmaRegistrada) {
    firmaInspectorUrl = await obtenerUrlFirmaReciente(claveFirma).catch(() => null);
  }
  if (!firmaInspectorUrl) throw error(400, 'Falta su firma: dibújela o use su firma registrada.');

  let firmaCoordinadorUrl = null;
  const firmaCoord = inspectorEsCoordinador ? null : bufferDeDataUrl(d.firmaCoordinador);
  if (firmaCoord) {
    firmaCoordinadorUrl = await subirArchivoInspeccionSst(`${clave}/${id}_firma_coordinador.png`, firmaCoord.buffer, 'image/png');
  }

  const fotosUrls = [];
  for (let i = 0; i < fotos.length; i++) {
    const ext = fotos[i].tipo === 'image/png' ? 'png' : 'jpg';
    fotosUrls.push(await subirArchivoInspeccionSst(`${clave}/${id}_evidencia_${i + 1}.${ext}`, fotos[i].buffer, fotos[i].tipo));
  }

  await pool.execute(
    `INSERT INTO Dynamic_Inspecciones_SST
      (id, formato, codigo_formato, version_formato, tipo_inspeccion, fecha_inspeccion, regional, operacion, ubicacion, responsable_area,
       inspector_usuario, inspector_nombre, inspector_cargo, inspector_es_coordinador, firma_inspector_url,
       coordinador_nombre, coordinador_usuario, firma_coordinador_url, fecha_firma_coordinador, token_firma_coordinador,
       respuestas_json, total_c, total_nc, total_na, cumplimiento, observaciones, plan_accion, fotos_json, fecha_registro)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, formato.clave, formato.codigo, formato.version, tipo, fecha, op.REGIONAL || null, operacion, ubicacion || null, responsableArea || null,
      String(acceso.usuarioId), inspectorNombre, inspectorCargo || null, inspectorEsCoordinador ? 1 : 0, firmaInspectorUrl,
      coordinadorNombre, coordinadorUsuario, firmaCoordinadorUrl, firmaCoordinadorUrl ? hoy.fechaHora : null,
      inspectorEsCoordinador || firmaCoordinadorUrl ? null : crypto.randomUUID(), // enlace de firma (WhatsApp)
      JSON.stringify(respuestas), totalC, totalNc, totalNa, cumplimiento, observaciones || null, planAccion || null,
      fotosUrls.length ? JSON.stringify(fotosUrls) : null, hoy.fechaHora]
  );

  try {
    await generarPdf(await obtener(id));
  } catch (err) {
    // La inspección queda guardada; el PDF se puede generar de nuevo desde el detalle
    console.error('[inspeccionesSst] No se pudo generar el PDF de', id, err);
  }
  return obtener(id);
}

async function regenerarPdf(r) {
  return generarPdf(r);
}

// ── Editar ───────────────────────────────────────────────────────────────────
// Se puede editar mientras el coordinador no haya firmado, y nunca si la registró un coordinador (una sola firma:
// queda cerrada al guardar). La edita quien puede registrar inspecciones (SST) dentro de su alcance.
function puedeEditar(r, puedeRegistrar) {
  return !!r && !!puedeRegistrar && !Number(r.inspector_es_coordinador) && !r.firma_coordinador_url;
}

// Cambia las respuestas, datos generales, plan y observaciones (no la operación, las firmas ni las fotos) con las
// preguntas vigentes del formato, y regenera el PDF en la misma ruta del bucket. auditar(actualizar) envuelve el
// UPDATE para dejar constancia de lo que cambió (auditoria.editarFila en la ruta).
async function editar(r, datos, auditar) {
  if (Number(r.inspector_es_coordinador)) throw error(409, 'Esta inspección la registró el coordinador: no se puede editar después de guardada.');
  if (r.firma_coordinador_url) throw error(409, 'El coordinador ya firmó esta inspección: no se puede editar.');
  const formato = await obtenerFormato(r.formato);
  if (!formato) throw error(404, 'El formato de inspección no existe o está inactivo.');
  const c = leerContenido(formato, datos || {});
  const actualizar = async (conn) => {
    const [upd] = await conn.execute(
      `UPDATE Dynamic_Inspecciones_SST
          SET codigo_formato = ?, version_formato = ?, tipo_inspeccion = ?, fecha_inspeccion = ?, ubicacion = ?, responsable_area = ?,
              respuestas_json = ?, total_c = ?, total_nc = ?, total_na = ?, cumplimiento = ?, observaciones = ?, plan_accion = ?
        WHERE id = ? AND firma_coordinador_url IS NULL AND inspector_es_coordinador = 0`,
      [formato.codigo, formato.version, c.tipo, c.fecha, c.ubicacion || null, c.responsableArea || null,
        JSON.stringify(c.respuestas), c.totalC, c.totalNc, c.totalNa, c.cumplimiento, c.observaciones || null, c.planAccion || null, r.id]
    );
    if (!upd.affectedRows) throw error(409, 'El coordinador acaba de firmar esta inspección: ya no se puede editar.');
  };
  await (auditar ? auditar(actualizar) : actualizar(pool));
  let pdfOk = true;
  try {
    await generarPdf(await obtener(r.id));
  } catch (err) {
    pdfOk = false; // los cambios quedan; el PDF se puede regenerar desde el detalle
    console.error('[inspeccionesSst] No se pudo regenerar el PDF tras editar', r.id, err);
  }
  return { registro: await obtener(r.id), pdfOk };
}

// ¿Quién puede firmar como coordinador una inspección guardada sin su firma?
//   · el coordinador escogido, con su sesión: su firma registrada o una nueva (queda registrada), como en Informes
//     Disciplinarios;
//   · quien puede registrar inspecciones (SST), en su equipo con el coordinador presente: firma dibujada.
function puedeFirmarCoordinador(r, acceso, puedeRegistrar) {
  if (!r || Number(r.inspector_es_coordinador) || r.firma_coordinador_url) return false;
  const esElCoordinador = !!r.coordinador_usuario && String(r.coordinador_usuario) === String(acceso.usuarioId);
  return esElCoordinador || !!puedeRegistrar;
}

// Firma del coordinador después de guardar. Regenera el PDF (reemplaza el del bucket, misma ruta) y actualiza el
// documento de empresa. datos: { firmaBase64 (dataURL) | usarFirmaRegistrada }
async function firmarCoordinador(acceso, r, datos, puedeRegistrar) {
  if (Number(r.inspector_es_coordinador)) throw error(409, 'Esta inspección la hizo el coordinador: lleva una sola firma.');
  if (r.firma_coordinador_url) throw error(409, 'El coordinador ya firmó esta inspección.');
  if (!puedeFirmarCoordinador(r, acceso, puedeRegistrar)) throw error(403, 'Solo el coordinador de la inspección o SST pueden registrar esta firma.');
  const esElCoordinador = !!r.coordinador_usuario && String(r.coordinador_usuario) === String(acceso.usuarioId);
  const d = datos || {};
  const dibujo = bufferDeDataUrl(d.firmaBase64);
  let url = null;
  if (esElCoordinador) {
    if (dibujo) url = await subirFirma(await claveFirmaUsuario(acceso.usuarioId), dibujo.buffer); // queda como su firma registrada
    else if (d.usarFirmaRegistrada) url = await urlFirmaRegistrada(acceso.usuarioId);
    if (!url) throw error(400, 'Falta la firma: dibújela o use su firma registrada.');
  } else {
    if (!dibujo) throw error(400, 'Falta la firma del coordinador.');
    url = await subirArchivoInspeccionSst(`${r.formato}/${r.id}_firma_coordinador.png`, dibujo.buffer, 'image/png');
  }
  return guardarFirmaCoordinador(r, url);
}

// Guarda la firma (y anula el enlace de firma) y regenera el PDF en la misma ruta del bucket
async function guardarFirmaCoordinador(r, url) {
  const [upd] = await pool.execute(
    `UPDATE Dynamic_Inspecciones_SST SET firma_coordinador_url = ?, fecha_firma_coordinador = ?, token_firma_coordinador = NULL
      WHERE id = ? AND firma_coordinador_url IS NULL`,
    [url, ahoraBogota().fechaHora, r.id]
  );
  if (!upd.affectedRows) throw error(409, 'El coordinador ya firmó esta inspección.');
  let pdfOk = true;
  try {
    await generarPdf(await obtener(r.id));
  } catch (err) {
    pdfOk = false; // la firma queda; el PDF se puede regenerar desde el detalle
    console.error('[inspeccionesSst] No se pudo regenerar el PDF tras la firma del coordinador de', r.id, err);
  }
  return { registro: await obtener(r.id), pdfOk };
}

// ── Enlace de firma del coordinador (público, con token UUID; como ATS) ────────
// Token del enlace de una inspección con firma pendiente (lo crea si falta)
async function asegurarTokenFirma(r) {
  if (!r || Number(r.inspector_es_coordinador) || r.firma_coordinador_url) return null;
  if (r.token_firma_coordinador) return r.token_firma_coordinador;
  const token = crypto.randomUUID();
  await pool.execute(
    'UPDATE Dynamic_Inspecciones_SST SET token_firma_coordinador = ? WHERE id = ? AND token_firma_coordinador IS NULL AND firma_coordinador_url IS NULL',
    [token, r.id]
  );
  const [[f]] = await pool.execute('SELECT token_firma_coordinador FROM Dynamic_Inspecciones_SST WHERE id = ?', [r.id]);
  return (f && f.token_firma_coordinador) || null;
}

// Celular del coordinador para WhatsApp: Telefono de Maestro_Usuarios o Celular de su Colaborador (Maestro_Segmentación)
async function celularCoordinador(usuarioId) {
  if (!usuarioId) return '';
  const [[u]] = await pool.execute('SELECT Telefono, Colaborador FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [usuarioId]);
  if (!u) return '';
  if (u.Colaborador) {
    const [[seg]] = await pool.execute('SELECT Celular FROM `Maestro_Segmentación` WHERE Trabajador = ? LIMIT 1', [u.Colaborador]);
    if (seg && seg.Celular) return String(seg.Celular).trim();
  }
  return String(u.Telefono || '').trim();
}

async function obtenerPorToken(token) {
  const t = String(token || '').trim();
  if (!/^[0-9a-f-]{36}$/i.test(t)) return null;
  const [[r]] = await pool.execute('SELECT * FROM Dynamic_Inspecciones_SST WHERE token_firma_coordinador = ? LIMIT 1', [t]);
  return r || null;
}

// Lo que ve el coordinador al abrir el enlace (sin datos de otros registros)
async function resumenPublico(r) {
  const formato = await obtenerFormato(r.formato);
  return {
    formato: formato ? formato.nombre : r.codigo_formato,
    codigoFormato: r.codigo_formato,
    versionFormato: r.version_formato,
    rolFirma: (formato && formato.firma_1) || 'Coordinador',
    radicado: radicado(r.id),
    tipo: r.tipo_inspeccion,
    fecha: fechaIso(r.fecha_inspeccion),
    operacion: r.operacion,
    regional: r.regional || '',
    inspector: r.inspector_nombre,
    coordinador: r.coordinador_nombre,
    cumplimiento: r.cumplimiento,
    totalC: r.total_c,
    totalNc: r.total_nc,
    totalNa: r.total_na,
    ubicacion: r.ubicacion || '',
    responsableArea: r.responsable_area || '',
    etiquetas: (formato && formato.etiquetas) || ETIQUETAS,
    respuestas: parseJson(r.respuestas_json, []).map((x) => ({
      orden: x.orden, grupo: x.grupo || '', texto: x.texto, resultado: x.resultado, observacion: x.observacion || '',
      unidad: x.unidad || '', cantidad: x.cantidad == null ? null : x.cantidad, vencimiento: x.vencimiento || '',
      estadoTexto: x.estadoTexto || '',
      elementos: Array.isArray(x.elementos) ? x.elementos.map((e) => ({ texto: e.texto, parte: e.parte, estadoTexto: e.estadoTexto, usoTexto: e.usoTexto, observacion: e.observacion || '', hallazgo: !!e.hallazgo })) : undefined,
    })),
    planAccion: r.plan_accion || '',
    observaciones: r.observaciones || '',
    pdfUrl: r.pdf_url || '',
  };
}

// Firma por el enlace: solo firma dibujada (no hay sesión para usar una firma registrada)
async function firmarPorEnlace(r, firmaBase64) {
  if (Number(r.inspector_es_coordinador) || r.firma_coordinador_url) throw error(409, 'Esta inspección ya fue firmada.');
  const dibujo = bufferDeDataUrl(firmaBase64);
  if (!dibujo) throw error(400, 'Falta la firma.');
  const url = await subirArchivoInspeccionSst(`${r.formato}/${r.id}_firma_coordinador.png`, dibujo.buffer, 'image/png');
  return guardarFirmaCoordinador(r, url);
}

module.exports = {
  SECCION_CONFIG,
  configuracion,
  listarFormatos,
  formatosVisibles,
  obtenerFormato,
  enAlcance,
  listar,
  obtener,
  detalle,
  coordinadoresSugeridos,
  crear,
  regenerarPdf,
  puedeEditar,
  editar,
  equiposAnteriores,
  eppPorCargo,
  trabajadoresOperacion,
  trabajadoresConEpp,
  esRolCoordinador,
  puedeFirmarCoordinador,
  firmarCoordinador,
  asegurarTokenFirma,
  celularCoordinador,
  obtenerPorToken,
  resumenPublico,
  firmarPorEnlace,
  anularDocumentoEmpresa,
  radicado,
  htmlPdf,
  leerContenido,
};
