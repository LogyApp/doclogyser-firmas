// Contabilidad › Informe de averías: parámetros (Config_Parametros contabilidad / Informe de Averías),
// acceso (Maestro_Menu contabilidad / Informe_Averias), coordinador de la operación, PDF con la plantilla
// 'informe_averias' (Maestro_Plantillas, OP-R-006), documento general AVERIA en Maestro_docEmpresa y aviso por correo.
// Rutas: src/routes/informeAverias.js. Pestaña: public/js/contabilidad-averias.js. Plan: fases 1 a 4.
const { v4: uuidv4 } = require('uuid');
const pool = require('./db');
const { computarAccesoContabilidad } = require('./accesoContabilidad');
const { obtenerPlantilla, reemplazarVariables, firmaConFecha } = require('./plantilla');
const { generarPDF } = require('./renderer');
const { LOGO_BASE64 } = require('./assets');
const { subirPDFInformeAverias, descargarArchivoDocumentosPorUrl } = require('./storage');
const { resolverResponsablesRetiro } = require('./configRetiro');
const { vigenciaEnlaceMs } = require('./configClouddocsDescuentos');
const crypto = require('crypto');

const MODULO = 'contabilidad';
const SECCION = 'Informe de Averías';
const SECCION_MENU = 'Informe_Averias';
const PREFIJO_DOC = 'AVERIA';

const P = {
  HABILITAR:       'Habilitar notificaciones de correo en Informe de Averías',
  PARA:            'Notificación informe de averías - Para:',
  COPIA:           'Notificación informe de averías - Copia:',
  MAX_FOTOS:       'Máximo de fotos por informe de averías',
  MAX_MB:          'Tamaño máximo de archivo en informe de averías (MB)',
  MAX_CUOTAS:      'Máximo de cuotas por descuento de avería',
  ROLES_ANULAR:    'Roles que pueden anular informes de averías',
  ROLES_ELIMINAR:  'Roles que pueden eliminar informes de averías',
  COPIA_DESCUENTO: 'Notificación descuento por avería - Copia:',
  TIPO_FALTA:      'Tipo de falta del disciplinario por avería',
  FORMA_CONOCIMIENTO: 'Forma de conocimiento del disciplinario por avería',
};

// Valores cuando la fila no existe en Config_Parametros
const DEFAULTS = {
  [P.HABILITAR]:      '1',
  [P.PARA]:           'Calidad',
  [P.COPIA]:          'Auxiliar, AuxiliarR, Coordinador, CoordinadorR, admin@logyser.com',
  [P.MAX_FOTOS]:      '12',
  [P.MAX_MB]:         '15',
  [P.MAX_CUOTAS]:     '3',
  [P.ROLES_ANULAR]:   'Calidad',
  [P.ROLES_ELIMINAR]: 'Sistema',
  [P.COPIA_DESCUENTO]: 'Auxiliar, AuxiliarR, Coordinador, CoordinadorR',
  [P.TIPO_FALTA]:     'AVERÍAS GENERADAS',
  [P.FORMA_CONOCIMIENTO]: 'Mediante informe de averías - Correo de notificación del sistema',
};

// Roles que, si registran, aparecen como coordinador de la operación
const ROLES_COORDINADOR_PROPIO = ['Coordinador', 'CoordinadorR', 'subgerente'];

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

function normalizar(v) {
  return String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
}

async function obtenerParametros() {
  try {
    const [rows] = await pool.execute(
      'SELECT `Concepto`, `Parametro` FROM `Config_Parametros` WHERE `Modulo` = ? AND `Seccion` = ?',
      [MODULO, SECCION]
    );
    const mapa = {};
    rows.forEach(r => { mapa[String(r.Concepto || '').trim()] = r.Parametro == null ? '' : String(r.Parametro); });
    return mapa;
  } catch (err) {
    console.error('[informeAverias] No se pudieron leer los parámetros, se usan los valores por defecto:', err.message);
    return {};
  }
}

function valor(params, concepto) {
  return Object.prototype.hasOwnProperty.call(params || {}, concepto) ? params[concepto] : DEFAULTS[concepto];
}

function lista(params, concepto) {
  return String(valor(params, concepto) || '').split(',').map(s => s.trim()).filter(Boolean);
}

function enLista(params, concepto, buscado) {
  const b = normalizar(buscado);
  return !!b && lista(params, concepto).some(x => normalizar(x) === b);
}

function numero(params, concepto, porDefecto) {
  const n = parseInt(valor(params, concepto), 10);
  return n > 0 ? n : porDefecto;
}

function nombreSinCedula(trabajador) {
  const t = String(trabajador || '');
  return (t.includes('**') ? t.slice(t.indexOf('**') + 2) : t).trim();
}

// Acceso a la pestaña con las operaciones del usuario, su cargo y sus permisos. null = sin acceso.
async function accesoAverias(usuarioId) {
  const a = await computarAccesoContabilidad(usuarioId, SECCION_MENU);
  if (!a) return null;
  const [[u]] = await pool.execute('SELECT Cargo, Email, Colaborador FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [a.usuarioId]);
  const params = await obtenerParametros();
  const operaciones = [];
  Object.entries(a.opsPorRegional || {}).forEach(([regional, ops]) => {
    (ops || []).forEach(op => operaciones.push({ operacion: op, regional }));
  });
  operaciones.sort((x, y) => x.operacion.localeCompare(y.operacion, 'es'));
  return {
    ...a,
    cargo: (u && u.Cargo) || '',
    email: (u && u.Email) || '',
    colaborador: (u && u.Colaborador) || '',
    operaciones,
    maxFotos: numero(params, P.MAX_FOTOS, 12),
    maxMB: Math.min(numero(params, P.MAX_MB, 15), 50),
    maxCuotas: numero(params, P.MAX_CUOTAS, 3),
    puedeAnular: enLista(params, P.ROLES_ANULAR, a.rol),
    puedeEliminar: enLista(params, P.ROLES_ELIMINAR, a.rol),
  };
}

function operacionPermitida(acceso, operacion) {
  return acceso.operaciones.find(o => normalizar(o.operacion) === normalizar(operacion)) || null;
}

// Nombre del colaborador de un usuario: Maestro_Segmentación.Trabajador buscando por Maestro_Usuarios.Colaborador
async function nombreColaborador(colaborador, nombreUsuario) {
  const c = String(colaborador || '').trim();
  if (c) {
    const [[s]] = await pool.execute('SELECT Trabajador FROM `Maestro_Segmentación` WHERE Trabajador = ? LIMIT 1', [c]);
    if (s && s.Trabajador) return nombreSinCedula(s.Trabajador);
    const cedula = c.split('**')[0].replace(/\D/g, '');
    if (cedula) {
      const [[s2]] = await pool.execute('SELECT Trabajador FROM `Maestro_Segmentación` WHERE `Identificación` = ? LIMIT 1', [cedula]);
      if (s2 && s2.Trabajador) return nombreSinCedula(s2.Trabajador);
    }
    return nombreSinCedula(c);
  }
  return String(nombreUsuario || '').trim();
}

// Coordinador de la operación:
// 1) quien registra si es Coordinador, CoordinadorR o subgerente;
// 2) el Coordinador de la operación escogida (si hay varios, el primero);
// 3) el CoordinadorR de la regional de esa operación; 4) vacío (se escribe a mano).
async function resolverCoordinador(acceso, operacion) {
  if (ROLES_COORDINADOR_PROPIO.some(r => normalizar(r) === normalizar(acceso.rol))) {
    return { nombre: await nombreColaborador(acceso.colaborador, acceso.usuarioNombre), origen: 'propio' };
  }
  if (!operacion) return { nombre: '', origen: '' };
  const [coord] = await pool.execute(
    "SELECT Nombre, Colaborador FROM Maestro_Usuarios WHERE Rol = 'Coordinador' AND `Operación` = ? ORDER BY Nombre LIMIT 1",
    [operacion]
  );
  if (coord.length) return { nombre: await nombreColaborador(coord[0].Colaborador, coord[0].Nombre), origen: 'operacion' };
  const [[op]] = await pool.execute('SELECT REGIONAL FROM Maestro_Operaciones WHERE `OPERACIÓN` = ? LIMIT 1', [operacion]);
  const regional = op && op.REGIONAL;
  if (regional) {
    const [coordR] = await pool.execute(
      "SELECT Nombre, Colaborador FROM Maestro_Usuarios WHERE Rol = 'CoordinadorR' AND Regional = ? ORDER BY Nombre LIMIT 1",
      [regional]
    );
    if (coordR.length) return { nombre: await nombreColaborador(coordR[0].Colaborador, coordR[0].Nombre), origen: 'regional' };
  }
  return { nombre: '', origen: '' };
}

function radicado(consecutivo) {
  return `AV-${String(consecutivo || 0).padStart(6, '0')}`;
}

function esc(v) {
  return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function pesos(v) {
  const n = Number(v) || 0;
  return `$ ${n.toLocaleString('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

function cantidadTexto(v) {
  return (Number(v) || 0).toLocaleString('es-CO', { maximumFractionDigits: 2 });
}

// 'AAAA-MM-DD HH:MM:SS' o Date → partes en hora de Bogotá
function partesFecha(v) {
  if (!v) return null;
  let d = v;
  if (!(v instanceof Date)) {
    const s = String(v).replace(' ', 'T');
    d = new Date(/[zZ]|[+-]\d{2}:\d{2}$/.test(s) ? s : `${s}-05:00`);
  }
  if (isNaN(d)) return null;
  const p = {};
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).forEach(x => { p[x.type] = x.value; });
  return p;
}

function fechaHoraTexto(v) {
  const p = partesFecha(v);
  return p ? `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}` : '—';
}

function fechaHoraIso(v) {
  const p = partesFecha(v);
  return p ? `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}` : '';
}

function esPdf(ev) {
  return /pdf/i.test(String(ev.tipo || '')) || /\.pdf($|\?)/i.test(String(ev.url || ''));
}

function tablaProductos(productos) {
  if (!productos.length) return '<div class="obs-box">Sin productos</div>';
  const total = productos.reduce((s, x) => s + (Number(x.total) || 0), 0);
  return `<table class="tabla">
      <thead><tr><th>Producto</th><th class="num">Cantidad</th><th class="num">Valor unitario</th><th class="num">Total</th></tr></thead>
      <tbody>${productos.map(x => `<tr><td>${esc(x.producto)}</td><td class="num">${cantidadTexto(x.cantidad)}</td><td class="num">${pesos(x.valor_unitario)}</td><td class="num">${pesos(x.total)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="3">Costo total</td><td class="num">${pesos(total)}</td></tr></tfoot>
    </table>`;
}

// Arma el PDF del informe y lo sube como documento general. av: fila de Dynamic_Averias.
async function generarPdfAveria(av) {
  const plantilla = await obtenerPlantilla('informe_averias');
  const [productos] = await pool.execute('SELECT producto, cantidad, valor_unitario, total FROM Dynamic_Averias_Productos WHERE id_averia = ? ORDER BY id', [av.id_averia]);
  const [evidencias] = await pool.execute('SELECT url, tipo, nombre FROM Dynamic_Averias_Evidencias WHERE id_averia = ? ORDER BY id', [av.id_averia]);
  // Las fotos van en la cuadrícula; los PDF de evidencia y la factura del cliente, como enlaces
  const fotos = evidencias.filter(ev => !esPdf(ev));
  const pdfs = evidencias.filter(esPdf);

  let seccionEvidencias = '';
  if (evidencias.length || av.url_factura || String(av.comentarios_fotos || '').trim()) {
    const filas = [];
    for (let i = 0; i < fotos.length; i += 3) {
      const celdas = fotos.slice(i, i + 3).map(ev => `<td><div class="evidencia"><img src="${esc(ev.url)}" alt="Evidencia"></div></td>`);
      while (celdas.length < 3) celdas.push('<td></td>');
      filas.push(`<tr>${celdas.join('')}</tr>`);
    }
    const enlaces = pdfs.map(ev => `<li>Evidencia en PDF: <a href="${esc(ev.url)}">${esc(ev.nombre || 'archivo PDF')}</a></li>`);
    if (av.url_factura) enlaces.push(`<li>Factura del cliente: <a href="${esc(av.url_factura)}">${esc(av.nombre_factura || 'ver factura')}</a></li>`);
    seccionEvidencias = `
  <section class="section-block">
    <div class="section-title">Evidencias</div>
    ${filas.length ? `<table class="evidencias-grid">${filas.join('')}</table>` : ''}
    ${enlaces.length ? `<ul style="margin:8px 0 0 16px; font-size:8.8pt">${enlaces.join('')}</ul>` : ''}
    ${String(av.comentarios_fotos || '').trim() ? `<div class="obs-box" style="margin-top:10px"><strong>Comentarios de las evidencias:</strong>\n${esc(av.comentarios_fotos)}</div>` : ''}
  </section>`;
  }

  const firma = av.url_firma
    ? firmaConFecha(`<img src="${esc(av.url_firma)}" class="sig-img" alt="Firma">`, av.fecha_firma)
    : '<span class="firma-nota">Sin firma</span>';

  const datos = {
    logo_src: LOGO_BASE64,
    radicado: radicado(av.consecutivo),
    fecha_registro: fechaHoraTexto(av.fecha_registro || av.fecha_firma),
    operacion: esc([av.operacion, av.regional ? `(${av.regional})` : ''].filter(Boolean).join(' ')) || '—',
    coordinador: esc(av.coordinador) || '—',
    fecha_evento: fechaHoraTexto(av.fecha_hora_evento),
    lugar_evento: esc(av.lugar_evento) || '—',
    costo_total: pesos(av.costo_total),
    tabla_productos: tablaProductos(productos),
    descripcion: esc(av.descripcion) || '—',
    analisis_causas: esc(av.analisis_causas) || '—',
    plan_accion: esc(av.plan_accion) || '—',
    seccion_evidencias: seccionEvidencias,
    seccion_trabajadores: await seccionTrabajadoresPdf(av.id_averia),
    nombre_registra: esc(av.nombre_registra) || '—',
    cargo_registra: esc(av.cargo_registra) || '',
    firma_registra_html: firma,
  };
  const pdf = await generarPDF(reemplazarVariables(plantilla.contenido_html, datos));
  return subirPDFInformeAverias(radicado(av.consecutivo), pdf);
}

// Trabajadores implicados en el PDF, con el valor a descontar, las cuotas y el valor recuperado
async function seccionTrabajadoresPdf(idAveria) {
  const [rows] = await pool.execute('SELECT identificacion, nombre, cargo, valor_descuento, cuotas FROM Dynamic_Averias_Trabajadores WHERE id_averia = ? ORDER BY id', [idAveria]);
  if (!rows.length) return '';
  const total = rows.reduce((s, t) => s + (Number(t.valor_descuento) || 0), 0);
  return `
  <section class="section-block">
    <div class="section-title">Trabajadores implicados</div>
    <table class="tabla">
      <thead><tr><th>Trabajador</th><th>Identificación</th><th>Cargo</th><th class="num">Valor a descontar</th><th class="num">Cuotas</th></tr></thead>
      <tbody>${rows.map(t => `<tr><td>${esc(t.nombre)}</td><td>${esc(t.identificacion)}</td><td>${esc(t.cargo) || '—'}</td><td class="num">${t.valor_descuento == null ? '—' : pesos(t.valor_descuento)}</td><td class="num">${t.cuotas || '—'}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="3">Valor recuperado</td><td class="num">${pesos(total)}</td><td></td></tr></tfoot>
    </table>
    <p class="nota-legal" style="margin-top:6px">Cada descuento se aplica solo con la autorización firmada por el trabajador (o con su soporte por correo electrónico).</p>
  </section>`;
}

// Documento general AVERIA en Maestro_docEmpresa (lo muestra Cloud Docs). Si ya estaba, actualiza la URL.
async function registrarDocumentoEmpresa(av, urlDoc) {
  const [[cfg]] = await pool.execute('SELECT Id FROM Config_Doc_Trabajador WHERE Prefijo = ? ORDER BY Id LIMIT 1', [PREFIJO_DOC]);
  if (!cfg) { console.warn('[informeAverias] No existe Config_Doc_Trabajador AVERIA: ejecute la migración.'); return; }
  const rad = radicado(av.consecutivo);
  const [upd] = await pool.execute(
    'UPDATE Maestro_docEmpresa SET Url = ? WHERE Prefijo = ? AND Observaciones LIKE ?',
    [urlDoc, PREFIJO_DOC, `Informe de averías ${rad}%`]
  );
  if (upd.affectedRows) return;
  const p = partesFecha(av.fecha_registro) || partesFecha(new Date());
  const [productos] = await pool.execute('SELECT producto FROM Dynamic_Averias_Productos WHERE id_averia = ? ORDER BY id', [av.id_averia]);
  const obs = `Informe de averías ${rad} · ${productos.map(x => x.producto).join(', ')}`.slice(0, 512);
  await pool.execute(
    `INSERT INTO Maestro_docEmpresa (id, Validación, Regional, Operación, TipoDocumento, Prefijo, Observaciones, Mes, Año, Usuario, Url)
     VALUES (?, 'PEND', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [uuidv4(), av.regional || null, av.operacion || null, String(cfg.Id), PREFIJO_DOC, obs,
      MESES[Number(p.month) - 1], p.year, String(av.nombre_registra || av.usuario || '').slice(0, 50), urlDoc]
  );
}

// ── Trabajadores implicados y descuentos (fase 2) ───────────────────────────

// Trabajadores activos de la operación (Maestro_Vinculación), con su Anticipada firmada si la tienen
async function trabajadoresOperacion(operacion) {
  if (!operacion) return [];
  const [rows] = await pool.execute(
    `SELECT \`Identificación\` AS identificacion, Trabajador, Cargo
       FROM \`Maestro_Vinculación\`
      WHERE Estado = 'Activo' AND \`Operación\` = ?
      ORDER BY Trabajador`,
    [operacion]
  );
  const vistos = new Set();
  const lista = [];
  rows.forEach(r => {
    const id = String(r.identificacion);
    if (vistos.has(id)) return;
    vistos.add(id);
    lista.push({ identificacion: id, nombre: nombreSinCedula(r.Trabajador), cargo: r.Cargo || '' });
  });
  const ant = await anticipadasFirmadas(lista.map(t => t.identificacion));
  lista.forEach(t => { t.anticipada = ant[t.identificacion] ? ant[t.identificacion].fechaIso : ''; });
  return lista;
}

// { identificacion: { idDescuento, fecha, fechaIso } } de la Anticipada firmada más reciente de cada uno
async function anticipadasFirmadas(identificaciones) {
  const ids = [...new Set((identificaciones || []).map(String).filter(Boolean))];
  if (!ids.length) return {};
  const mapa = {};
  for (let i = 0; i < ids.length; i += 500) {
    const lote = ids.slice(i, i + 500);
    const [rows] = await pool.execute(
      `SELECT id_descuento, identificacion, fecha FROM Dynamic_descuentonomina
        WHERE tipo_descuento = 'Anticipada' AND url_doc IS NOT NULL AND url_doc <> ''
          AND firma_trabajador IS NOT NULL AND firma_trabajador <> ''
          AND identificacion IN (${lote.map(() => '?').join(',')})
        ORDER BY fecha DESC`,
      lote
    );
    rows.forEach(r => {
      const id = String(r.identificacion);
      if (mapa[id]) return;
      const f = r.fecha instanceof Date ? r.fecha : new Date(r.fecha);
      const iso = isNaN(f) ? '' : `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}`;
      mapa[id] = { idDescuento: r.id_descuento, fecha: r.fecha, fechaIso: iso };
    });
  }
  return mapa;
}

function fechaLargaIso(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${Number(m[3])} de ${MESES[Number(m[2]) - 1].toLowerCase()} de ${m[1]}` : '';
}

// Copia del correo de firma del descuento: roles de 'Notificación descuento por avería - Copia:' resueltos por la
// operación del informe (Auxiliar/Coordinador) o su regional (AuxiliarR/CoordinadorR), correos sueltos y quien registra.
async function copiaDescuento(av, emailRegistrador) {
  const entradas = lista(await obtenerParametros(), P.COPIA_DESCUENTO);
  const correos = entradas.filter(x => x.includes('@'));
  const roles = entradas.filter(x => !x.includes('@'));
  if (roles.length && av.operacion) correos.push(...(await resolverResponsablesRetiro(av.operacion, roles)).map(r => r.Email));
  if (emailRegistrador) correos.push(emailRegistrador);
  return unicosCorreos(correos);
}

// Al enviar el informe: una autorización Específica por cada trabajador con valor a descontar, enlazada a la
// avería (y a su Anticipada firmada si la tiene), y el correo de firma con copia a auxiliar, coordinador y quien registra.
async function crearDescuentosAveria(av, acceso, baseUrl, enviarCorreo) {
  const [trab] = await pool.execute(
    'SELECT * FROM Dynamic_Averias_Trabajadores WHERE id_averia = ? AND valor_descuento > 0 AND id_descuento IS NULL ORDER BY id',
    [av.id_averia]
  );
  if (!trab.length) return { creados: 0, correos: 0 };
  const rad = radicado(av.consecutivo);
  const [productos] = await pool.execute('SELECT producto FROM Dynamic_Averias_Productos WHERE id_averia = ? ORDER BY id', [av.id_averia]);
  const p = partesFecha(av.fecha_hora_evento);
  const motivo = `Avería ${rad}: ${productos.map(x => x.producto).join(', ')}${p ? `, ${p.day}/${p.month}/${p.year}` : ''}`.slice(0, 500);
  const [[op]] = await pool.execute('SELECT `C.C.` AS ciudad FROM Maestro_Operaciones WHERE `OPERACIÓN` = ? LIMIT 1', [av.operacion]);
  const ciudad = (op && op.ciudad) || '';
  const ant = await anticipadasFirmadas(trab.map(t => t.identificacion));
  const vigencia = await vigenciaEnlaceMs();
  const copia = enviarCorreo ? await copiaDescuento(av, acceso.email) : [];
  const { notificarDescuentoAveria } = require('./email');
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
  let creados = 0, correos = 0;
  for (const t of trab) {
    const a = ant[String(t.identificacion)] || null;
    const idDescuento = uuidv4();
    const token = crypto.randomBytes(32).toString('hex');
    const valor = pesos(t.valor_descuento);
    const cuotas = String(t.cuotas || 1);
    await pool.execute(
      `INSERT INTO Dynamic_descuentonomina
         (id_descuento, fecha, identificacion, nombre_trabajador, cargo, ciudad, tipo_descuento, cuotas, valor, motivo, observaciones,
          token_firma, token_expira, usuario, id_averia, id_descuento_anticipada)
       VALUES (?, ?, ?, ?, ?, ?, 'Específica', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [idDescuento, hoy, String(t.identificacion), t.nombre || '', t.cargo || '', ciudad, cuotas, valor, motivo,
        `Informe de averías ${rad}`, token, new Date(Date.now() + vigencia), acceso.usuarioId, av.id_averia, a ? a.idDescuento : null]
    );
    await pool.execute('UPDATE Dynamic_Averias_Trabajadores SET id_descuento = ?, tenia_anticipada = ? WHERE id = ?', [idDescuento, a ? 1 : 0, t.id]);
    creados += 1;
    if (!enviarCorreo) continue;
    try {
      const [[seg]] = await pool.execute('SELECT Email FROM `Maestro_Segmentación` WHERE `Identificación` = ? LIMIT 1', [t.identificacion]);
      const ok = await notificarDescuentoAveria({
        email: seg && seg.Email ? String(seg.Email).trim() : '', copia, nombreTrabajador: t.nombre, cargo: t.cargo, operacion: av.operacion,
        radicado: rad, valor, cuotas, motivo, conAnticipada: !!a, fechaAnticipada: a ? fechaLargaIso(a.fechaIso) : '',
        urlFirma: `${baseUrl}/descuentonomina/firmar?item=${idDescuento}&token=${token}`, horasEnlace: Math.round(vigencia / 3600000),
      });
      if (ok) correos += 1;
    } catch (errCorreo) {
      console.error('[informeAverias] No se pudo enviar el correo del descuento', idDescuento, errCorreo.message);
    }
  }
  return { creados, correos };
}

// Fecha y hora actuales de Bogotá como 'AAAA-MM-DD HH:MM:SS'
function ahoraBogotaTexto() {
  const p = {};
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date()).forEach((x) => { p[x.type] = x.value; });
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

// Al enviar el informe: por cada implicado con "Disciplinario" marcado se crea su informe en
// Nómina › Informes Disciplinarios ya registrado (estado Recibido), firmado con la firma del informe de averías,
// con los textos y las fotos del informe (los PDF y la factura van como enlaces en los comentarios),
// su PDF y documento 43 (PDIS) en Maestro_docTrabajador, y el correo a Jurídica de ese módulo.
async function crearDisciplinariosAveria(av, acceso) {
  const idis = require('./informesDisciplinarios');
  const { notificarInformeDisciplinario } = require('./email');
  const [trab] = await pool.execute(
    'SELECT * FROM Dynamic_Averias_Trabajadores WHERE id_averia = ? AND aplica_disciplinario = 1 AND id_informe_disciplinario IS NULL ORDER BY id',
    [av.id_averia]
  );
  if (!trab.length) return { creados: 0, errores: 0 };
  const params = await obtenerParametros();
  const rad = radicado(av.consecutivo);
  const [evid] = await pool.execute('SELECT url, tipo, nombre FROM Dynamic_Averias_Evidencias WHERE id_averia = ? ORDER BY id', [av.id_averia]);
  const fotos = evid.filter(e => !esPdf(e));
  const documentos = evid.filter(e => esPdf(e)).map(e => `- ${e.nombre || 'Documento PDF'}: ${e.url}`);
  if (av.url_factura) documentos.push(`- Factura del cliente (${av.nombre_factura || 'PDF'}): ${av.url_factura}`);
  if (av.url_doc) documentos.push(`- Informe de averías ${rad} (PDF): ${av.url_doc}`);
  const comentarios = [
    String(av.comentarios_fotos || '').trim(),
    documentos.length ? `Documentos del informe de averías ${rad}:\n${documentos.join('\n')}` : '',
  ].filter(Boolean).join('\n\n') || null;
  const fechaHechos = fechaHoraIso(av.fecha_hora_evento).slice(0, 10) || null;
  const ahora = ahoraBogotaTexto();
  const dest = await idis.destinatariosNuevoInforme(acceso.email);
  let creados = 0, errores = 0;

  for (const t of trab) {
    try {
      const [[v]] = await pool.execute(
        `SELECT \`Id Vinculación\` AS idVinculacion, Cargo, \`Operación\` AS operacion, Regional, \`Fecha de Ingreso\` AS fechaIngreso
           FROM \`Maestro_Vinculación\` WHERE \`Identificación\` = ? AND Estado = 'Activo' ORDER BY \`Fecha de Ingreso\` DESC LIMIT 1`,
        [t.identificacion]
      );
      const cargo = (v && v.Cargo) || t.cargo || null;
      const idInforme = uuidv4();
      await pool.execute(
        `INSERT INTO Dynamic_Informe_Disciplinario
           (id_informe, estado, usuario, nombre_reporta, cargo_reporta, fecha_informe, identificacion, id_vinculacion, nombre_trabajador,
            cargo_trabajador, operacion, regional, fecha_ingreso, funciones, fecha_hechos, tipo_falta, descripcion_hechos, accion_inmediata,
            consecuencias, comentarios_fotos, forma_conocimiento, url_firma, fecha_firma, fecha_registro, id_averia)
         VALUES (?, 'Recibido', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [idInforme, av.usuario, av.nombre_registra || acceso.usuarioNombre, av.cargo_registra || acceso.cargo || null, ahora.slice(0, 10),
          t.identificacion, v ? v.idVinculacion : null, t.nombre || null, cargo, (v && v.operacion) || av.operacion, (v && v.Regional) || av.regional,
          v ? v.fechaIngreso : null, JSON.stringify(await idis.funcionesDelCargo(cargo)), fechaHechos, valor(params, P.TIPO_FALTA) || 'AVERÍAS GENERADAS',
          `Informe de averías ${rad}.\n${av.descripcion || ''}`.trim(), av.plan_accion || null, av.analisis_causas || null, comentarios,
          valor(params, P.FORMA_CONOCIMIENTO) || null, av.url_firma, av.fecha_firma || ahora, ahora, av.id_averia]
      );
      await pool.execute('UPDATE Dynamic_Averias_Trabajadores SET id_informe_disciplinario = ? WHERE id = ?', [idInforme, t.id]);
      for (const f of fotos) {
        await pool.execute('INSERT INTO Dynamic_Informe_Disciplinario_Evidencias (id_informe, url, fecha) VALUES (?, ?, ?)', [idInforme, f.url, ahora]);
      }
      creados += 1;

      const [[inf]] = await pool.execute('SELECT * FROM Dynamic_Informe_Disciplinario WHERE id_informe = ? LIMIT 1', [idInforme]);
      let urlDoc = null;
      try {
        urlDoc = await idis.generarPdfInforme(inf);
        await pool.execute('UPDATE Dynamic_Informe_Disciplinario SET url_doc = ? WHERE id_informe = ?', [urlDoc, idInforme]);
        await idis.registrarDocumentoTrabajador(inf, urlDoc, null);
      } catch (errPdf) {
        console.error('[informeAverias] No se pudo generar el PDF del disciplinario', idInforme, errPdf.message);
      }
      if (dest.habilitado) {
        try {
          await notificarInformeDisciplinario({
            para: dest.para, copia: dest.copia, radicado: idis.radicado(idInforme),
            trabajador: inf.nombre_trabajador, identificacion: inf.identificacion, cargo: inf.cargo_trabajador,
            operacion: inf.operacion, tipoFalta: idis.textoFalta(inf), fechaHechos: idis.fechaLarga(inf.fecha_hechos),
            reporta: inf.nombre_reporta, cargoReporta: inf.cargo_reporta, descripcion: inf.descripcion_hechos, urlDoc,
          });
        } catch (errCorreo) {
          console.error('[informeAverias] No se pudo enviar el correo del disciplinario', idInforme, errCorreo.message);
        }
      }
    } catch (err) {
      errores += 1;
      console.error('[informeAverias] No se pudo crear el disciplinario de', t.identificacion, err.message);
    }
  }
  return { creados, errores };
}

// ── Anular (roles de 'Roles que pueden anular informes de averías') ─────────
// El informe queda Anulado y visible. Sus autorizaciones de descuento quedan con Validación = 'ERROR' en
// Maestro_docTrabajador y la observación de la anulación; las que no estaban firmadas pierden el enlace de firma.
// Sus informes disciplinarios quedan marcados como anulados (Nómina los muestra como Anulado).
async function anularAveria(av, motivo, acceso, ctx) {
  const auditoria = require('./auditoria');
  const rad = radicado(av.consecutivo);
  const ahora = ahoraBogotaTexto();
  const nota = `Anulada: informe de averías ${rad} — ${motivo}`.slice(0, 500);
  const [desc] = await pool.execute('SELECT id_descuento, identificacion, url_doc FROM Dynamic_descuentonomina WHERE id_averia = ?', [av.id_averia]);
  const [dis] = await pool.execute('SELECT id_informe, url_doc FROM Dynamic_Informe_Disciplinario WHERE id_averia = ?', [av.id_averia]);
  const meta = { modulo: 'contabilidad', seccion: SECCION_MENU, referencia: rad, motivo: motivo.slice(0, 255) };

  await auditoria.conTransaccion(async (conn) => {
    const [upd] = await auditoria.editarFilaEn(conn, ctx, { ...meta, tabla: 'Dynamic_Averias', llave: 'id_averia', registroId: av.id_averia }, (c) => c.execute(
      `UPDATE Dynamic_Averias SET estado = 'Anulado', motivo_anulacion = ?, anulado_por = ?, fecha_anulacion = ?
        WHERE id_averia = ? AND estado = 'Registrado'`,
      [motivo.slice(0, 500), String(acceso.usuarioNombre || acceso.usuarioId).slice(0, 100), ahora, av.id_averia]
    ));
    if (!upd.affectedRows) throw Object.assign(new Error('El informe ya no está registrado.'), { status: 409 });

    for (const d of desc) {
      await auditoria.editarFilaEn(conn, ctx, { ...meta, tabla: 'Dynamic_descuentonomina', llave: 'id_descuento', registroId: d.id_descuento }, (c) => c.execute(
        `UPDATE Dynamic_descuentonomina SET token_firma = NULL, token_expira = NULL,
                observaciones = LEFT(CONCAT_WS(' | ', NULLIF(observaciones, ''), ?), 1000)
          WHERE id_descuento = ?`,
        [nota, d.id_descuento]
      ));
      if (d.url_doc) {
        const [docs] = await conn.execute("SELECT id FROM Maestro_docTrabajador WHERE `Identificación` = ? AND Prefijo = 'DCTO' AND Doc = ?", [d.identificacion, d.url_doc]);
        for (const doc of docs) {
          await auditoria.editarFilaEn(conn, ctx, { ...meta, tabla: 'Maestro_docTrabajador', llave: 'id', registroId: doc.id }, (c) => c.execute(
            "UPDATE Maestro_docTrabajador SET `Validación` = 'ERROR', Observaciones = LEFT(?, 512) WHERE id = ?", [nota, doc.id]
          ));
        }
      }
    }
    for (const i of dis) {
      await auditoria.editarFilaEn(conn, ctx, { ...meta, tabla: 'Dynamic_Informe_Disciplinario', llave: 'id_informe', registroId: i.id_informe }, (c) => c.execute(
        'UPDATE Dynamic_Informe_Disciplinario SET anulado = 1, motivo_anulacion = ?, anulado_por = ?, fecha_anulacion = ? WHERE id_informe = ?',
        [nota, String(acceso.usuarioId).slice(0, 50), ahora, i.id_informe]
      ));
      await conn.execute(
        "INSERT INTO Dynamic_Informe_Disciplinario_Seguimiento (id_informe, fecha, usuario, tipo, nota) VALUES (?, ?, ?, 'Anulación', ?)",
        [i.id_informe, ahora, String(acceso.usuarioId).slice(0, 50), nota]
      );
    }
    // El documento general del informe en Cloud Docs queda marcado
    await conn.execute("UPDATE Maestro_docEmpresa SET `Validación` = 'ERROR', Observaciones = LEFT(CONCAT(?, ' | ', COALESCE(Observaciones, '')), 512) WHERE Prefijo = ? AND Url = ?",
      [`ANULADO: ${motivo}`, PREFIJO_DOC, av.url_doc || '-']);
  });
  return { descuentos: desc.length, disciplinarios: dis.length };
}

// ── Eliminar (roles de 'Roles que pueden eliminar informes de averías') ─────
// Borra el informe con productos, evidencias, trabajadores, autorizaciones de descuento, informes disciplinarios
// (con sus evidencias y seguimiento), sus filas en Maestro_docEmpresa y Maestro_docTrabajador y sus archivos del
// bucket. Cada fila borrada queda completa en la Auditoría de cambios.
async function eliminarAveria(av, motivo, ctx) {
  const auditoria = require('./auditoria');
  const { eliminarArchivoBucket } = require('./storage');
  const rad = av.estado === 'Borrador' ? 'Borrador' : radicado(av.consecutivo);
  const [evid] = await pool.execute('SELECT url FROM Dynamic_Averias_Evidencias WHERE id_averia = ?', [av.id_averia]);
  const [desc] = await pool.execute('SELECT * FROM Dynamic_descuentonomina WHERE id_averia = ?', [av.id_averia]);
  const [dis] = await pool.execute('SELECT * FROM Dynamic_Informe_Disciplinario WHERE id_averia = ?', [av.id_averia]);
  const meta = { modulo: 'contabilidad', seccion: SECCION_MENU, referencia: rad, motivo: `Eliminación del informe de averías ${rad}: ${motivo}`.slice(0, 255) };
  const borrarFilas = async (conn, tabla, llave, where, params) => {
    const [rows] = await conn.query(`SELECT * FROM \`${tabla}\` WHERE ${where} FOR UPDATE`, params);
    if (!rows.length) return;
    await conn.query(`DELETE FROM \`${tabla}\` WHERE ${where}`, params);
    for (const r of rows) {
      await auditoria.registrar(conn, ctx, { ...meta, tabla, registroId: String(r[llave]), accion: 'ELIMINAR', cambios: auditoria.filaComoCambios(r, 'antes') });
    }
  };

  await auditoria.conTransaccion(async (conn) => {
    for (const d of desc) {
      if (d.url_doc) await borrarFilas(conn, 'Maestro_docTrabajador', 'id', "`Identificación` = ? AND Prefijo = 'DCTO' AND Doc = ?", [d.identificacion, d.url_doc]);
    }
    await borrarFilas(conn, 'Dynamic_descuentonomina', 'id_descuento', 'id_averia = ?', [av.id_averia]);
    for (const i of dis) {
      if (i.url_doc) await borrarFilas(conn, 'Maestro_docTrabajador', 'id', "`Identificación` = ? AND Prefijo = 'PDIS' AND Doc = ?", [i.identificacion, i.url_doc]);
      await borrarFilas(conn, 'Dynamic_Informe_Disciplinario_Evidencias', 'id_evidencia', 'id_informe = ?', [i.id_informe]);
      await borrarFilas(conn, 'Dynamic_Informe_Disciplinario_Seguimiento', 'id_seguimiento', 'id_informe = ?', [i.id_informe]);
    }
    await borrarFilas(conn, 'Dynamic_Informe_Disciplinario', 'id_informe', 'id_averia = ?', [av.id_averia]);
    if (av.url_doc) await borrarFilas(conn, 'Maestro_docEmpresa', 'id', 'Prefijo = ? AND Url = ?', [PREFIJO_DOC, av.url_doc]);
    await borrarFilas(conn, 'Dynamic_Averias_Productos', 'id', 'id_averia = ?', [av.id_averia]);
    await borrarFilas(conn, 'Dynamic_Averias_Evidencias', 'id', 'id_averia = ?', [av.id_averia]);
    await borrarFilas(conn, 'Dynamic_Averias_Trabajadores', 'id', 'id_averia = ?', [av.id_averia]);
    await borrarFilas(conn, 'Dynamic_Averias', 'id_averia', 'id_averia = ?', [av.id_averia]);
  });

  // Archivos del bucket (después de borrar las filas; si alguno falla queda en el log). Las firmas no se borran:
  // son la firma registrada del usuario y se usan en otros documentos.
  const archivos = [av.url_doc, av.url_factura, ...evid.map(e => e.url), ...desc.map(d => d.url_doc), ...dis.map(i => i.url_doc)].filter(Boolean);
  let borrados = 0;
  for (const url of [...new Set(archivos)]) { if (await eliminarArchivoBucket(url)) borrados += 1; }
  return { descuentos: desc.length, disciplinarios: dis.length, archivos: borrados };
}

// Aviso final del informe: se envía cuando ya no quedan autorizaciones de descuento pendientes (firmadas o
// cerradas con soporte por correo), con el PDF del informe y los PDF de las autorizaciones adjuntos.
// Se llama al enviar el informe, cuando el trabajador firma y cuando se genera el soporte por correo.
// Devuelve 'enviado', 'pendiente' (faltan firmas), 'ya-enviado', 'sin-destinatarios' o 'desactivado'.
async function revisarAvisoAveria(idAveria) {
  const [[av]] = await pool.execute('SELECT * FROM Dynamic_Averias WHERE id_averia = ? LIMIT 1', [idAveria]);
  if (!av || av.estado !== 'Registrado') return 'no-aplica';
  if (av.fecha_aviso) return 'ya-enviado';
  const [desc] = await pool.execute(
    `SELECT t.nombre, t.identificacion, t.valor_descuento, t.cuotas, d.url_doc, d.firma_trabajador
       FROM Dynamic_Averias_Trabajadores t
       JOIN Dynamic_descuentonomina d ON d.id_descuento = t.id_descuento
      WHERE t.id_averia = ? ORDER BY t.id`,
    [idAveria]
  );
  if (desc.some(d => !d.url_doc)) return 'pendiente';

  // Se reserva el envío para que dos firmas casi simultáneas no manden el aviso dos veces
  const [reserva] = await pool.execute('UPDATE Dynamic_Averias SET fecha_aviso = NOW() WHERE id_averia = ? AND fecha_aviso IS NULL', [idAveria]);
  if (!reserva.affectedRows) return 'ya-enviado';
  try {
    const [[u]] = await pool.execute('SELECT Email FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [av.usuario]);
    const dest = await destinatariosAviso(av.operacion, u && u.Email);
    if (!dest.habilitado) return 'desactivado';
    if (!dest.para.length && !dest.copia.length) return 'sin-destinatarios';
    const rad = radicado(av.consecutivo);
    const adjuntos = [];
    const adjuntar = async (url, filename) => {
      if (!url) return;
      try { adjuntos.push({ filename, content: await descargarArchivoDocumentosPorUrl(url), contentType: 'application/pdf' }); }
      catch (e) { console.warn('[informeAverias] No se pudo adjuntar', filename, e.message); }
    };
    await adjuntar(av.url_doc, `Informe de averias ${rad}.pdf`);
    for (const d of desc) await adjuntar(d.url_doc, `Autorizacion descuento ${d.identificacion}.pdf`);
    const [productos] = await pool.execute('SELECT producto, cantidad, valor_unitario, total FROM Dynamic_Averias_Productos WHERE id_averia = ? ORDER BY id', [idAveria]);
    const { notificarInformeAverias } = require('./email');
    await notificarInformeAverias({
      para: dest.para, copia: dest.copia, radicado: rad, operacion: av.operacion, coordinador: av.coordinador,
      fechaEvento: fechaHoraTexto(av.fecha_hora_evento), lugar: av.lugar_evento,
      productos: productos.map(p => ({ producto: p.producto, cantidad: Number(p.cantidad).toLocaleString('es-CO'), valorUnitario: pesos(p.valor_unitario), total: pesos(p.total) })),
      costoTotal: pesos(av.costo_total), valorRecuperado: pesos(av.valor_recuperado), descripcion: av.descripcion,
      registra: av.nombre_registra, cargoRegistra: av.cargo_registra, urlDoc: av.url_doc, urlFactura: av.url_factura || null,
      descuentos: desc.map(d => ({
        trabajador: d.nombre, valor: pesos(d.valor_descuento), cuotas: d.cuotas,
        estado: String(d.firma_trabajador || '').startsWith('NO_FIRMA_SOPORTE_EMAIL:') ? 'Soporte por correo electrónico' : 'Firmada por el trabajador',
        urlDoc: d.url_doc,
      })),
      adjuntos,
    });
    return 'enviado';
  } catch (err) {
    await pool.execute('UPDATE Dynamic_Averias SET fecha_aviso = NULL WHERE id_averia = ?', [idAveria]).catch(() => {});
    throw err;
  }
}

function unicosCorreos(arr) {
  return [...new Map(arr.map(c => String(c || '').trim()).filter(Boolean).map(c => [c.toLowerCase(), c])).values()];
}

// Para / Copia del aviso: roles → Email de Maestro_Usuarios. Auxiliar/Coordinador por la operación del informe,
// AuxiliarR/CoordinadorR por su regional (resolverResponsablesRetiro). Se aceptan correos. Quien registra va en copia.
async function destinatariosAviso(operacion, emailRegistrador) {
  const params = await obtenerParametros();
  if (!['1', 'true', 'si', 'yes'].includes(normalizar(valor(params, P.HABILITAR)))) return { habilitado: false, para: [], copia: [] };
  const resolver = async (entradas) => {
    const correos = entradas.filter(x => x.includes('@'));
    const roles = entradas.filter(x => !x.includes('@'));
    const porOperacion = roles.filter(r => ['auxiliar', 'auxinv', 'coordinador', 'auxiliarr', 'auxiliarrsst', 'coordinadorr'].includes(normalizar(r)));
    const generales = roles.filter(r => !porOperacion.includes(r));
    if (porOperacion.length && operacion) {
      const resp = await resolverResponsablesRetiro(operacion, porOperacion);
      correos.push(...resp.map(r => r.Email));
    }
    if (generales.length) {
      const [rows] = await pool.execute(
        `SELECT Email FROM Maestro_Usuarios WHERE Rol IN (${generales.map(() => '?').join(',')}) AND Email IS NOT NULL AND Email <> ''`,
        generales
      );
      correos.push(...rows.map(r => r.Email));
    }
    return unicosCorreos(correos);
  };
  const para = await resolver(lista(params, P.PARA));
  const enPara = new Set(para.map(c => c.toLowerCase()));
  const copia = unicosCorreos((await resolver(lista(params, P.COPIA))).concat(emailRegistrador ? [emailRegistrador] : []))
    .filter(c => !enPara.has(c.toLowerCase()));
  return { habilitado: true, para, copia };
}

module.exports = {
  PARAMETROS_INFORME_AVERIAS: P,
  SECCION_MENU,
  PREFIJO_DOC,
  accesoAverias,
  operacionPermitida,
  resolverCoordinador,
  radicado,
  pesos,
  fechaHoraTexto,
  fechaHoraIso,
  nombreSinCedula,
  normalizar,
  esPdf,
  generarPdfAveria,
  registrarDocumentoEmpresa,
  destinatariosAviso,
  trabajadoresOperacion,
  anticipadasFirmadas,
  crearDescuentosAveria,
  revisarAvisoAveria,
  crearDisciplinariosAveria,
  anularAveria,
  eliminarAveria,
  copiaDescuento,
  fechaLargaIso,
  correosHabilitados: async () => ['1', 'true', 'si', 'yes'].includes(normalizar(valor(await obtenerParametros(), P.HABILITAR))),
};
