const crypto = require('crypto');
const pool = require('./db');
const docSst = require('./docSstPortal');
const { storage } = require('./storage');
const { obtenerDocsFirmaParaOperacion, ID_OTROSI_ACOSO, obtenerDocOtrosiAcoso } = require('./docsSeleccion');

const BUCKET_EMPLEADOS = process.env.BUCKET_PDFS || 'talenthub_central';
const BUCKET_ASPIRANTES = process.env.BUCKET_ASPIRANTES || 'hojas_vida_logyser';
const SST = {
  CPC: { tipo: 19, tabla: 'Dynamic_pruebaconsumo', id: 'idprueba', fecha: 'fecha_registro', proceso: 'pruebaconsumo' },
  ARO: { tipo: 7, tabla: 'Dynamic_aro', id: 'id_aro', fecha: 'fecha_creacion', proceso: 'ARO', version: true },
  EVIN: { tipo: 29, tabla: 'Dynamic_evin', id: 'id_evin', fecha: 'fecha_creacion', proceso: 'EVIN', version: true },
  INGE: { tipo: 32, tabla: 'Dynamic_inge', id: 'id_inge', fecha: 'fecha_creacion', proceso: 'INGE', version: true },
  CSST: { tipo: 72, tabla: 'Dynamic_compromisosst', id: 'idcsst', fecha: 'fecha_registro', proceso: 'compromisosst', compromiso: true },
  PESV: { tipo: 96, tabla: 'Dynamic_pesv', id: 'id_pesv', fecha: 'fecha_creacion', proceso: 'PESV', version: true },
};
const norm = (v) => String(v == null ? '' : v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
const nombreLimpio = (v) => String(v || '').split(' ** ').slice(1).join(' ** ').trim() || String(v || '').trim();
const fecha = (v) => { const m = String(v || '').match(/^(\d{4}-\d{2}-\d{2})/); return m ? m[1] : ''; };
const cache = new Map();
const erroresBucket = new Map();
const CACHE_MS = 5 * 60 * 1000;

async function activos(acceso) {
  if (!acceso.sinFiltro && !(acceso.operacionesFiltro || []).length) return [];
  const params = acceso.sinFiltro ? [] : acceso.operacionesFiltro;
  const filtro = acceso.sinFiltro ? '' : ` AND v.\`Operación\` IN (${params.map(() => '?').join(',')})`;
  const [filas] = await pool.execute(
    `SELECT v.\`Identificación\` AS identificacion, v.Trabajador AS trabajador, v.Cargo AS cargo,
            v.\`Operación\` AS operacion, v.Regional AS regional,
            DATE_FORMAT(v.\`Fecha de Ingreso\`, '%Y-%m-%d') AS fechaIngreso
       FROM \`Maestro_Vinculación\` v
      WHERE UPPER(TRIM(v.Estado)) = 'ACTIVO'${filtro}
        AND v.\`Id Vinculación\` = (SELECT v2.\`Id Vinculación\` FROM \`Maestro_Vinculación\` v2
          WHERE v2.\`Identificación\` = v.\`Identificación\` ORDER BY v2.\`Fecha de Ingreso\` DESC, v2.\`Id Vinculación\` DESC LIMIT 1)
      ORDER BY v.\`Operación\`, v.Trabajador`, params
  );
  const unicos = new Map();
  for (const f of filas) {
    const id = String(f.identificacion || '').trim();
    if (id && !unicos.has(id)) unicos.set(id, { ...f, identificacion: id, trabajador: nombreLimpio(f.trabajador), cargo: f.cargo || '', operacion: f.operacion || '', regional: f.regional || '', fechaIngreso: f.fechaIngreso || '' });
  }
  return [...unicos.values()];
}

// Documentos que no cuentan en cobertura o que aplican solo a cargos operativos (Config_Parametros CloudDocs / RenovacionDocs).
const CONCEPTO_EXCLUIDOS = 'Documentos SST que no cuentan en cobertura';
const EXCLUIDOS_DEFECTO = 'CPC';
const CONCEPTO_EXCLUIDOS_SEL = 'Documentos de Selección que no cuentan en cobertura';
const EXCLUIDOS_SEL_DEFECTO = 'MF';
const CONCEPTO_SOLO_OPERATIVOS = 'Documentos de Selección solo para cargos operativos';
const SOLO_OPERATIVOS_DEFECTO = 'SEOP';
const CONCEPTO_LIMITE_OTROSI = 'Fecha límite de ingreso para exigir Otrosí Acoso Sexual y VBG';
const LIMITE_OTROSI_DEFECTO = '2026-12-29';
const mayor = (...fechas) => fechas.filter(Boolean).sort().pop() || '';

// Fecha de corte de cada documento: lo firmado antes de esa fecha es "Diseño anterior".
// - Piso fijo en Config_Parametros (por documento o global), que solo cambia si alguien lo edita.
// - fecha_version de Maestro_Plantillas: el editor de Formatos la pone al publicar una versión nueva.
// Se toma la mayor de las dos. ultima_actualizacion solo se usa si no hay ninguna de las dos: cambia con
// cualquier edición de la fila (una tilde, una clasificación) y dejaría a todo el personal desactualizado.
async function leerConfig() {
  const [config] = await pool.execute(
    "SELECT Concepto, Parametro FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'RenovacionDocs'"
  );
  const [plantillas] = await pool.execute(
    `SELECT nombre_proceso, id_config_doc, version, DATE_FORMAT(ultima_actualizacion, '%Y-%m-%d') AS actualizacion,
            DATE_FORMAT(fecha_version, '%Y-%m-%d') AS fecha_version FROM Maestro_Plantillas WHERE activo = 1`
  );
  const porNombre = new Map(), porId = new Map();
  for (const p of plantillas) {
    const nombre = norm(p.nombre_proceso), id = Number(p.id_config_doc);
    if (!porNombre.has(nombre) || Number(p.version) > Number(porNombre.get(nombre).version)) porNombre.set(nombre, p);
    if (id) {
      const anterior = porId.get(id) || {};
      porId.set(id, { fecha_version: mayor(anterior.fecha_version, p.fecha_version), actualizacion: mayor(anterior.actualizacion, p.actualizacion) });
    }
  }
  const esCorte = (c) => norm(c) === norm('Fecha inicio del diseño vigente') || norm(c).startsWith(norm('Fecha inicio del diseño vigente - '));
  const overrides = new Map(config.filter((f) => esCorte(f.Concepto) && fecha(f.Parametro)).map((f) => [norm(f.Concepto), fecha(f.Parametro)]));
  const global = overrides.get(norm('Fecha inicio del diseño vigente'));
  const filaExcluidos = config.find((f) => norm(f.Concepto) === norm(CONCEPTO_EXCLUIDOS));
  const excluidos = new Set(String(filaExcluidos ? filaExcluidos.Parametro || '' : EXCLUIDOS_DEFECTO).split(',').map((x) => x.trim().toUpperCase()).filter(Boolean));
  const filaExcluidosSel = config.find((f) => norm(f.Concepto) === norm(CONCEPTO_EXCLUIDOS_SEL));
  const excluidosSel = new Set(String(filaExcluidosSel ? filaExcluidosSel.Parametro || '' : EXCLUIDOS_SEL_DEFECTO).split(',').map((x) => x.trim().toUpperCase()).filter(Boolean));
  const filaSoloOp = config.find((f) => norm(f.Concepto) === norm(CONCEPTO_SOLO_OPERATIVOS));
  const soloOperativos = new Set(String(filaSoloOp ? filaSoloOp.Parametro || '' : SOLO_OPERATIVOS_DEFECTO).split(',').map((x) => x.trim().toUpperCase()).filter(Boolean));
  const filaLimiteOtrosi = config.find((f) => norm(f.Concepto) === norm(CONCEPTO_LIMITE_OTROSI));
  const limiteOtrosi = fecha(filaLimiteOtrosi ? filaLimiteOtrosi.Parametro : LIMITE_OTROSI_DEFECTO);
  const [cargosRows] = await pool.execute('SELECT Cargo, `Grupo Nomina` AS grupo FROM Config_Cargo_Laboral');
  const cargosOperativos = new Set(cargosRows.filter((r) => norm(r.grupo) === 'operativo').map((r) => norm(r.Cargo)).filter(Boolean));
  const corte = (doc) => {
    const piso = overrides.get(norm(`Fecha inicio del diseño vigente - ${doc.prefijo || doc.clave}`)) || global;
    const p = (doc.origen === 'Selección' && Number(doc.tipo) === 33 ? porId.get(33) : null) || porNombre.get(norm(doc.proceso || doc.prefijo));
    const version = p && p.fecha_version;
    if (piso || version) return mayor(piso, version);
    return (p && p.actualizacion) || '';
  };
  return { corte, excluidos, excluidosSel, soloOperativos, cargosOperativos, limiteOtrosi };
}

function lotes(ids) { const out = []; for (let i = 0; i < ids.length; i += 300) out.push(ids.slice(i, i + 300)); return out; }

function guardar(mapa, ident, clave, fila) {
  const id = String(ident || '').trim();
  if (!id) return;
  if (!mapa.has(id)) mapa.set(id, new Map());
  const anterior = mapa.get(id).get(clave);
  const orden = (f) => String(f.fecha_firma || f.fecha || '');
  const prioridad = (f) => f.desactualizado == null ? 0 : Number(f.desactualizado) === 1 ? -1 : 1;
  if (!anterior || prioridad(fila) > prioridad(anterior) || (prioridad(fila) === prioridad(anterior) && orden(fila) > orden(anterior))) mapa.get(id).set(clave, fila);
}

async function evidencias(trabajadores, documentos) {
  const ids = trabajadores.map((t) => t.identificacion);
  const seleccion = documentos.filter((d) => d.origen === 'Selección');
  const sst = documentos.filter((d) => d.origen === 'SST');
  const tipos = [...new Set(documentos.map((d) => d.tipo))];
  const digitales = new Map(), anteriores = new Map(), pendientes = new Map();
  for (const lote of lotes(ids)) {
    if (seleccion.length) {
      const [filas] = await pool.query(
        `SELECT a.identificacion, d.id_config_doc, d.gcs_path, d.estado, d.fuente, d.hash_firma,
                DATE_FORMAT(d.fecha_firma, '%Y-%m-%d %H:%i:%s') AS fecha_firma
           FROM Dynamic_hv_documentos d JOIN Dynamic_hv_aspirante a ON a.id_aspirante = d.id_aspirante
          WHERE a.identificacion IN (?) AND d.id_config_doc IN (?) AND d.gcs_path IS NOT NULL
            AND d.estado IN ('Firmado', 'Aprobado') AND (d.fuente = 'Sistema' OR d.fecha_firma IS NOT NULL)
          ORDER BY d.fecha_firma DESC, d.fecha_actualizacion DESC`,
        [lote, [...new Set(seleccion.map((d) => d.tipo))]]
      );
      filas.forEach((f) => guardar(digitales, f.identificacion, `Seleccion:${f.id_config_doc}`, { ...f, ruta: f.gcs_path, bucket: BUCKET_ASPIRANTES, hash: f.hash_firma }));
    }
    if (tipos.length) {
      const [legados] = await pool.query(
        `SELECT Identificación AS identificacion, TipoDocumento AS tipo, Doc AS ruta,
                CASE WHEN COALESCE(Validación, '') = 'DESACTUALIZADO' THEN 1 ELSE 0 END AS desactualizado,
                DATE_FORMAT(FechaRegistro, '%Y-%m-%d') AS fecha
           FROM Maestro_docTrabajador WHERE Identificación IN (?) AND TipoDocumento IN (?) AND Doc IS NOT NULL
           ORDER BY CASE WHEN COALESCE(Validación, '') = 'DESACTUALIZADO' THEN 1 ELSE 0 END, FechaRegistro DESC`,
        [lote, tipos]
      );
      legados.forEach((f) => guardar(anteriores, f.identificacion, String(f.tipo), { ...f, bucket: BUCKET_EMPLEADOS }));
    }
    const [ren] = await pool.query(
      "SELECT identificacion, origen, documento FROM Dynamic_renovacion_docs_detalle WHERE estado = 'Pendiente' AND identificacion IN (?)",
      [lote]
    );
    ren.forEach((f) => {
      if (!pendientes.has(String(f.identificacion))) pendientes.set(String(f.identificacion), new Set());
      pendientes.get(String(f.identificacion)).add(`${f.origen}:${f.documento}`);
    });
    await Promise.all(sst.map(async (doc) => {
      const clave = doc.clave.replace('SST:', '');
      const t = SST[clave];
      const ident = t.compromiso ? 'identificaciontrabajador' : 'identificacion';
      const firma = t.compromiso ? 'fecha_firma_trabajador' : 'fecha_firma';
      const [filas] = await pool.query(
        `SELECT ${ident} AS identificacion, ${t.id} AS id, url_doc, DATE_FORMAT(${firma}, '%Y-%m-%d %H:%i:%s') AS fecha_firma
           FROM ${t.tabla} WHERE ${ident} IN (?) AND (${firma} IS NOT NULL OR url_doc IS NOT NULL)
           ORDER BY COALESCE(${firma}, ${t.fecha}) DESC, ${t.id} DESC`,
        [lote]
      );
      filas.forEach((f) => guardar(digitales, f.identificacion, doc.clave, { ...f, ruta: f.url_doc, bucket: BUCKET_EMPLEADOS }));
    }));
  }
  return { digitales, anteriores, pendientes };
}

function archivo(valor, bucketDefecto, identificacion) {
  if (!valor) return null;
  let bucket = bucketDefecto, ruta = String(valor).trim();
  if (/^https?:\/\//i.test(ruta)) {
    let u;
    try { u = new URL(ruta); } catch (e) { return null; }
    if (u.hostname !== 'storage.googleapis.com') return null;
    const partes = u.pathname.split('/').filter(Boolean);
    try { bucket = decodeURIComponent(partes.shift() || ''); ruta = partes.map(decodeURIComponent).join('/'); } catch (e) { return null; }
  } else if (ruta.startsWith('gs://')) {
    const partes = ruta.slice(5).split('/');
    bucket = partes.shift(); ruta = partes.join('/');
  } else {
    ruta = ruta.replace(/^\/+/, '');
    if (identificacion && !ruta.startsWith(`${identificacion}/`) && !ruta.includes('/')) ruta = `${identificacion}/${ruta}`;
  }
  if (![BUCKET_EMPLEADOS, BUCKET_ASPIRANTES].includes(bucket) || !ruta) return null;
  return { bucket, ruta };
}

async function verificar(fila, identificacion) {
  const archivos = [];
  const principal = archivo(fila.ruta, fila.bucket, identificacion);
  if (principal) archivos.push(principal);
  if (fila.legado && fila.bucket === BUCKET_ASPIRANTES) {
    const copia = archivo(fila.legado.ruta, BUCKET_EMPLEADOS, identificacion);
    if (copia && !archivos.some((a) => a.bucket === copia.bucket && a.ruta === copia.ruta)) archivos.push(copia);
  }
  for (const a of archivos) {
    const llave = `${a.bucket}/${a.ruta}`;
    if (erroresBucket.has(a.bucket) && erroresBucket.get(a.bucket) > Date.now()) return { existe: false, error: true };
    const guardado = cache.get(llave);
    if (guardado && guardado.expira > Date.now()) { if (guardado.existe) return guardado; continue; }
    try {
      const file = storage.bucket(a.bucket).file(a.ruta);
      const [meta] = await file.getMetadata();
      let existe = true;
      if (fila.hash && fila.fecha_firma && meta.updated) {
        const firma = new Date(`${fila.fecha_firma.replace(' ', 'T')}-05:00`).getTime();
        if (new Date(meta.updated).getTime() > firma + 5 * 60 * 1000) {
          const [contenido] = await file.download();
          existe = crypto.createHash('sha256').update(contenido).digest('hex') === String(fila.hash).toLowerCase();
        }
      }
      const dato = { existe, fecha: fecha(meta.timeCreated || meta.updated), expiracion: Date.now() + CACHE_MS };
      if (existe) { cache.set(llave, { ...dato, expira: dato.expiracion }); return dato; }
      cache.set(llave, { existe: false, expira: Date.now() + CACHE_MS });
    } catch (err) {
      if (Number(err.code) === 404) { cache.set(llave, { existe: false, expira: Date.now() + CACHE_MS }); continue; }
      if (!erroresBucket.has(a.bucket) || erroresBucket.get(a.bucket) <= Date.now()) console.error('[cobertura] No se pudo verificar archivo en bucket:', llave, err.message);
      if ([401, 403].includes(Number(err.code))) erroresBucket.set(a.bucket, Date.now() + 60 * 1000);
      return { existe: false, error: true };
    }
  }
  return { existe: false };
}

async function paralelo(items, fn, limite = 15) {
  const resultados = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limite, items.length) }, async () => {
    while (i < items.length) { const n = i++; resultados[n] = await fn(items[n]); }
  }));
  return resultados;
}

// Estados del trabajador:
//  completo        → todos sus documentos están vigentes
//  pendiente_firma → lo que le falta ya está en una renovación: solo falta que firme
//  falta_renovar   → le falta al menos un documento que no está en ninguna renovación
function conteo() { return { activos: 0, completos: 0, pendientesFirma: 0, faltaRenovar: 0, sinAplicables: 0, conVigente: 0, antiguos: 0, sinArchivo: 0, erroresArchivo: 0, docsPendientes: 0, docsFaltantes: 0, no: 0, porcentaje: 0 }; }
function sumar(c, t) {
  c.activos++;
  if (t.estado === 'completo') c.completos++;
  else if (t.estado === 'pendiente_firma') c.pendientesFirma++;
  else if (t.estado === 'falta_renovar') c.faltaRenovar++;
  else if (t.estado === 'sin_aplicables') c.sinAplicables++;
  c.docsPendientes += t.pendientes || 0;
  c.docsFaltantes += t.faltan || 0;
  if (t.firmados) c.conVigente++;
  if (t.documentos.some((d) => d.estado === 'Diseño anterior')) c.antiguos++;
  if (t.documentos.some((d) => d.estado === 'Sin archivo')) c.sinArchivo++;
  if (t.documentos.some((d) => d.estado === 'No se pudo verificar')) c.erroresArchivo++;
  c.no = c.activos - c.completos - c.sinAplicables;
  const evaluables = c.activos - c.sinAplicables;
  c.porcentaje = evaluables ? Math.round(c.completos / evaluables * 100) : 0;
}

// Cálculo completo de todos los activos (todas las operaciones). Lo comparten todos los usuarios:
// cada uno recibe solo las operaciones de su alcance (resumir).
async function calcular() {
  const [trabajadores, { corte, excluidos, excluidosSel, soloOperativos, cargosOperativos, limiteOtrosi }, configuraciones, docOtrosiMeta] = await Promise.all([
    activos({ sinFiltro: true }),
    leerConfig(),
    docSst.configuracionesAplicacion(),
    obtenerDocOtrosiAcoso(),
  ]);
  const docOtrosi = docOtrosiMeta && !excluidosSel.has(String(docOtrosiMeta.prefijo || '').toUpperCase())
    ? { clave: `Seleccion:${Number(docOtrosiMeta.id)}`, tipo: Number(docOtrosiMeta.id), nombre: docOtrosiMeta.etiqueta || docOtrosiMeta.nombre, prefijo: docOtrosiMeta.prefijo, proceso: docOtrosiMeta.prefijo, origen: 'Selección' }
    : null;
  const docsSst = docSst.DOCS.filter((d) => !excluidos.has(String(d.clave).toUpperCase()));
  const operaciones = [...new Set(trabajadores.map((t) => t.operacion))];
  const cargos = [...new Set(trabajadores.map((t) => t.cargo))];
  const porOperacion = new Map(await Promise.all(operaciones.map(async (op) => [op, (await obtenerDocsFirmaParaOperacion(op))
    .filter((d) => !excluidosSel.has(String(d.prefijo || '').toUpperCase()))
    .map((d) => ({ clave: `Seleccion:${Number(d.id)}`, tipo: Number(d.id), nombre: d.etiqueta || d.nombre, prefijo: d.prefijo, proceso: d.prefijo, origen: 'Selección' }))])));
  const sst = new Map(await Promise.all(docsSst.map(async (d) => [d.clave, new Set((await Promise.all(cargos.map(async (cargo) => [cargo, await docSst.aplica(d.clave, cargo, configuraciones)]))).filter(([, aplica]) => aplica).map(([cargo]) => cargo))])));
  const docSstDe = (d) => ({ clave: `SST:${d.clave}`, tipo: SST[d.clave].tipo, nombre: d.nombre, prefijo: d.clave, proceso: SST[d.clave].proceso, origen: 'SST' });
  const docsSelDe = (t) => {
    const base = (porOperacion.get(t.operacion) || []).filter((d) => !soloOperativos.has(String(d.prefijo || '').toUpperCase()) || cargosOperativos.has(norm(t.cargo)));
    if (docOtrosi && (!limiteOtrosi || !t.fechaIngreso || t.fechaIngreso <= limiteOtrosi)) {
      return [docOtrosi, ...base];
    }
    return base;
  };
  const docsDe = (t) => [...docsSelDe(t), ...docsSst.filter((d) => (sst.get(d.clave) || new Set()).has(t.cargo)).map(docSstDe)];
  const documentos = [];
  for (const t of trabajadores) for (const d of docsDe(t)) if (!documentos.some((x) => x.clave === d.clave)) documentos.push(d);
  const evidencia = await evidencias(trabajadores, documentos);
  const candidatos = [];
  for (const t of trabajadores) {
    t.documentos = [];
    for (const d of docsDe(t)) {
      const digital = (evidencia.digitales.get(t.identificacion) || new Map()).get(d.clave);
      const legado = (evidencia.anteriores.get(t.identificacion) || new Map()).get(String(d.tipo));
      const pendiente = (evidencia.pendientes.get(t.identificacion) || new Set()).has(d.clave);
      const c = corte(d);
      const doc = { ...d, corte: c, pendiente, estado: 'Sin iniciar', fecha: digital && digital.fecha_firma || '', archivo: digital && digital.ruta || (legado && legado.ruta) || '' };
      const f = fecha(digital && digital.fecha_firma);
      // Si ya está en una renovación, "Pendiente" manda sobre "Diseño anterior": lo que falta es la firma.
      if (digital && digital.ruta && c && (!f || f >= c)) { doc.estado = 'Verificando'; candidatos.push({ doc, digital: { ...digital, legado }, identificacion: t.identificacion }); }
      else if (pendiente) doc.estado = 'Pendiente';
      else if (digital && digital.ruta && !c) doc.estado = 'Sin criterio de diseño';
      else if (digital && digital.ruta && f < c) doc.estado = 'Diseño anterior';
      else if (digital && !digital.ruta && digital.fecha_firma) doc.estado = 'Sin archivo';
      else if (legado) doc.estado = 'Diseño anterior';
      t.documentos.push(doc);
    }
  }
  await paralelo(candidatos, async ({ doc, digital, identificacion }) => {
    const archivo = await verificar(digital, identificacion);
    const noVigente = (estado) => { doc.estado = doc.pendiente ? 'Pendiente' : estado; };
    if (archivo.error) noVigente('No se pudo verificar');
    else if (!archivo.existe) noVigente('Sin archivo');
    else if (!fecha(doc.fecha) && archivo.fecha && archivo.fecha < doc.corte) noVigente('Diseño anterior');
    else doc.estado = 'Vigente';
    if (!doc.fecha && archivo.fecha) doc.fecha = archivo.fecha;
  });
  for (const t of trabajadores) {
    t.firmados = t.documentos.filter((d) => d.estado === 'Vigente').length;
    t.pendientes = t.documentos.filter((d) => d.estado === 'Pendiente').length;
    t.total = t.documentos.length;
    t.faltan = t.total - t.firmados - t.pendientes;
    t.estado = !t.total ? 'sin_aplicables' : t.firmados === t.total ? 'completo' : t.faltan ? 'falta_renovar' : 'pendiente_firma';
  }
  return { trabajadores, calculado: new Date().toISOString() };
}

function resumir(trabajadores) {
  const resumen = conteo(), porOp = new Map();
  for (const t of trabajadores) {
    sumar(resumen, t);
    const op = t.operacion || 'Sin operación';
    if (!porOp.has(op)) porOp.set(op, { operacion: op, regional: t.regional, ...conteo() });
    sumar(porOp.get(op), t);
  }
  return { resumen, operaciones: [...porOp.values()].sort((a, b) => a.operacion.localeCompare(b.operacion, 'es')), trabajadores };
}

// El cálculo tarda (cientos de trabajadores y archivos en el bucket): se guarda unos minutos y, si
// varias personas lo piden a la vez, todas esperan el mismo cálculo. "Actualizar" (forzar) lo repite.
const VIGENCIA_CALCULO_MS = 10 * 60 * 1000;
let calculo = null; // { promesa, listo, hora }
function datosGlobales(forzar = false) {
  if (calculo && (!calculo.listo || (!forzar && Date.now() - calculo.hora < VIGENCIA_CALCULO_MS))) return calculo.promesa;
  const actual = { listo: false, hora: Date.now() };
  actual.promesa = calcular().then((d) => { actual.listo = true; actual.hora = Date.now(); return d; },
    (err) => { if (calculo === actual) calculo = null; throw err; });
  calculo = actual;
  return actual.promesa;
}
function limpiarCache() { calculo = null; cache.clear(); erroresBucket.clear(); }

async function cobertura(acceso, { forzar = false } = {}) {
  if (!acceso.sinFiltro && !(acceso.operacionesFiltro || []).length) return { ...resumir([]), calculado: null };
  const datos = await datosGlobales(forzar);
  const ops = acceso.sinFiltro ? null : new Set(acceso.operacionesFiltro.map(norm));
  const lista = ops ? datos.trabajadores.filter((t) => ops.has(norm(t.operacion))) : datos.trabajadores;
  return { ...resumir(lista), calculado: datos.calculado };
}

module.exports = { activos, cobertura, conteo, sumar, archivo, verificar, limpiarCache };
