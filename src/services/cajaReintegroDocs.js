'use strict';

// ── Generación de documentos PDF y correo de Reintegros de Caja Operativa ────
// Formatos en Maestro_Plantillas (código CM01) y Config_Doc_Trabajador (área CONTABILIDAD, tipo_doc = 'General'):
//   - reintegro_caja_f1 (REINCAJ): Formato 1 cuando hay al menos un gasto de Transporte donde firma un trabajador.
//   - reintegro_caja_f2 (REINCAJ): Formato 2 cuando NO hay gastos de Transporte con firma de trabajador.
//   - planilla_refrigerios_transportes (PLANRT): Planilla horizontal con las firmas de trabajadores.
// Cada gasto con factura/soporte lleva enlace clicable directo en el PDF (firmado con HMAC),
// y el correo incluye los PDFs adjuntos + enlace a la vista con todos los documentos y soportes.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const pool = require('./db');
const { obtenerPlantilla, reemplazarVariables } = require('./plantilla');
const { generarPDF } = require('./renderer');
const { LOGO_BASE64 } = require('./assets');
const { storage } = require('./storage');
const { registrarDocGeneral } = require('./documentRegistry');
const { resolverResponsablesRetiro } = require('./configRetiro');
const {
  transporter,
  EMAIL_FROM,
  encabezadoLogo,
  LOGO_HEADER_ATTACHMENT,
  COLOR_ENCABEZADO_AZUL,
} = require('./email');

const BUCKET_PDFS = process.env.BUCKET_PDFS || 'talenthub_central';
const SQL_GASTO_CUENTA = "g.valida_operacion = 'Confirmado' AND g.valida_contable <> 'No aplica'";

const P_CONFIG = {
  HABILITAR: 'Habilitar notificaciones de correo en Reintegros de Caja',
  PARA: 'Notificación reintegro de caja - Para:',
  COPIA: 'Notificación reintegro de caja - Copia:',
};

const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

const pesos = (n) => {
  const v = Math.round(Number(n) || 0);
  return (v < 0 ? '- $ ' : '$ ') + Math.abs(v).toLocaleString('es-CO');
};

const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

function fechaCorta(v) {
  if (!v) return '—';
  const d = v instanceof Date ? v : new Date(v);
  if (isNaN(d)) return String(v).slice(0, 10);
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(d).map((x) => [x.type, x.value])
  );
  return `${p.day}/${p.month}/${p.year}`;
}

function fechaHoraBogota(v = new Date()) {
  const d = v instanceof Date ? v : new Date(v);
  if (isNaN(d)) return String(v || '');
  return d.toLocaleString('es-CO', {
    timeZone: 'America/Bogota',
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

// ── Tokens HMAC para acceso directo a facturas/soportes desde el PDF y correo ─
function secretoHmac() {
  return String(process.env.JWT_SECRET || process.env.DB_PASSWORD || 'logyser-caja-hmac-secret');
}

function firmarTokenReintegro(clave) {
  return crypto.createHmac('sha256', secretoHmac()).update(`caja-rein:${clave}`).digest('hex').slice(0, 32);
}

function validarTokenReintegro(clave, token) {
  if (!clave || !token) return false;
  const esperado = firmarTokenReintegro(clave);
  const a = Buffer.from(String(token), 'utf8');
  const b = Buffer.from(esperado, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function extraerPathSoporte(urlSoporte) {
  if (!urlSoporte) return null;
  const s = String(urlSoporte).trim();
  const pref = 'https://storage.googleapis.com/logyser-cloud/';
  if (s.startsWith(pref)) return s.slice(pref.length);
  return null;
}

function construirUrlSoporteFirmada(urlSoporte, baseUrl) {
  if (!urlSoporte) return null;
  const relPath = extraerPathSoporte(urlSoporte);
  if (relPath) {
    const rt = firmarTokenReintegro(`sop:${relPath}`);
    return `${baseUrl}/cajaoperativa/api/soportes/ver?path=${encodeURIComponent(relPath)}&rt=${rt}`;
  }
  return urlSoporte;
}

function construirUrlPortalDocumentos(idreintegro, baseUrl) {
  const rt = firmarTokenReintegro(`docs:${idreintegro}`);
  return `${baseUrl}/cajaoperativa/reintegro/${encodeURIComponent(idreintegro)}/documentos?rt=${rt}`;
}

// ── Subida de PDF al bucket de documentos ────────────────────────────────────
async function subirPdfCaja(nombreRelativo, bufferPdf) {
  const file = storage.bucket(BUCKET_PDFS).file(nombreRelativo);
  await file.save(bufferPdf, {
    contentType: 'application/pdf',
    metadata: { cacheControl: 'no-cache, max-age=0' },
  });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombreRelativo}`;
}

// ── Lectura de plantilla (BD con respaldo en migraciones/plantillas) ─────────
async function cargarPlantillaHtml(nombreProceso) {
  try {
    const tpl = await obtenerPlantilla(nombreProceso);
    if (tpl && tpl.contenido_html && tpl.contenido_html.trim()) {
      return { html: tpl.contenido_html, idConfigDoc: tpl.id_config_doc };
    }
  } catch (err) {
    console.warn(`[cajaReintegroDocs] Plantilla ${nombreProceso} no lista en BD, usando archivo local:`, err.message);
  }
  const ruta = path.join(__dirname, `../../migraciones/plantillas/${nombreProceso}.html`);
  const html = fs.readFileSync(ruta, 'utf8')
    .replace(/\{\{\s*codigo_formato\s*\}\}/g, 'CM01')
    .replace(/\{\{\s*version_formato\s*\}\}/g, '01')
    .replace(/\{\{\s*fecha_formato\s*\}\}/g, '23/12/2026');
  return { html, idConfigDoc: null };
}

// ── Carga completa de datos del reintegro ────────────────────────────────────
async function cargarDatosReintegro(idreintegro) {
  const [rRows] = await pool.execute(
    `SELECT r.*, resp.identificacion AS resp_identificacion, resp.regional, resp.operacionprincipal,
            resp.base_autorizada, resp.numero_caja, resp.co_caja, resp.banco, resp.numerocuenta
       FROM Dynamic_gastos_reintegro r
       JOIN Maestro_responsablegastos resp ON resp.idresponsable = r.idresponsable
      WHERE r.idreintegro = ? LIMIT 1`,
    [idreintegro]
  );
  if (!rRows.length) return null;
  const rein = rRows[0];

  // Asignar consecutivo por caja si aún no lo tiene
  if (rein.consecutivo == null) {
    const [[mx]] = await pool.execute(
      'SELECT COALESCE(MAX(consecutivo), 0) AS m FROM Dynamic_gastos_reintegro WHERE idresponsable = ?',
      [rein.idresponsable]
    );
    const sig = Number(mx.m || 0) + 1;
    await pool.execute('UPDATE Dynamic_gastos_reintegro SET consecutivo = ? WHERE idreintegro = ? AND consecutivo IS NULL', [sig, idreintegro]);
    rein.consecutivo = sig;
  }

  // Nombre, cargo y correo del responsable
  const [[vincResp]] = await pool.execute(
    `SELECT Trabajador, Cargo FROM Maestro_Vinculación
      WHERE Identificación = ? ORDER BY (Estado = 'Activo') DESC, \`Fecha de Ingreso\` DESC LIMIT 1`,
    [rein.resp_identificacion]
  );
  const [[segResp]] = await pool.execute(
    'SELECT Email FROM `Maestro_Segmentación` WHERE `Identificación` = ? LIMIT 1',
    [rein.resp_identificacion]
  );
  const rawNombre = (vincResp && vincResp.Trabajador) || rein.usuariosolicita || rein.resp_identificacion;
  const responsableNombre = String(rawNombre).includes(' ** ') ? String(rawNombre).split(' ** ').pop().trim() : String(rawNombre).trim();
  const responsableCargo = (vincResp && vincResp.Cargo) || 'Responsable de Caja Operativa';
  const responsableEmail = (segResp && segResp.Email) ? String(segResp.Email).trim() : '';

  // CO SIESA
  let coSiesa = rein.co_caja ? String(rein.co_caja).trim() : '';
  if (!coSiesa && rein.operacionprincipal) {
    const [[opRow]] = await pool.execute(
      'SELECT `CODIGO CO SIESA` AS co FROM Maestro_Operaciones WHERE LOWER(TRIM(`OPERACIÓN`)) = LOWER(TRIM(?)) LIMIT 1',
      [rein.operacionprincipal]
    );
    if (opRow && opRow.co) coSiesa = String(opRow.co).trim();
  }

  // Gastos válidos del reintegro
  const [gastos] = await pool.execute(
    `SELECT g.*, p.quincena, p.año,
            COALESCE(
              (SELECT razon_social FROM Maestro_proveedorcompra WHERE nit = g.numero_identificacion LIMIT 1),
              (SELECT CASE WHEN Trabajador LIKE '% ** %' THEN SUBSTRING_INDEX(Trabajador, ' ** ', -1) ELSE Trabajador END
                 FROM Maestro_Vinculación WHERE Identificación = g.numero_identificacion
                ORDER BY \`Fecha de Ingreso\` DESC LIMIT 1)
            ) AS tercero
       FROM Dynamic_gastos g
       JOIN Dynamic_gastos_periodo p ON p.idperiodo = g.idperiodo
      WHERE g.idreintegro = ? AND ${SQL_GASTO_CUENTA}
      ORDER BY g.fechamovimiento ASC`,
    [idreintegro]
  );

  // Firmas de trabajadores asociadas a esos gastos (Dynamic_gasto_trabajador)
  let firmas = [];
  if (gastos.length) {
    const ph = gastos.map(() => '?').join(',');
    const [gtRows] = await pool.query(
      `SELECT gt.*,
              (SELECT CASE WHEN Trabajador LIKE '% ** %' THEN SUBSTRING_INDEX(Trabajador, ' ** ', -1) ELSE Trabajador END
                 FROM Maestro_Vinculación WHERE Identificación = gt.identificacion
                ORDER BY \`Fecha de Ingreso\` DESC LIMIT 1) AS trabajador_nombre,
              (SELECT Celular FROM \`Maestro_Segmentación\` WHERE \`Identificación\` = gt.identificacion LIMIT 1) AS telefono
         FROM Dynamic_gasto_trabajador gt
        WHERE gt.idgasto IN (${ph})
        ORDER BY gt.fecha_registro ASC`,
      gastos.map((g) => g.idgasto)
    );
    firmas = gtRows;
  }

  // Saldo actual de la caja y reembolsos pendientes
  const [[totCaja]] = await pool.execute(
    `SELECT
       (SELECT COALESCE(SUM(g.valor), 0) FROM Dynamic_gastos g
          JOIN Dynamic_gastos_periodo p ON p.idperiodo = g.idperiodo
         WHERE p.idresponsable = ? AND ${SQL_GASTO_CUENTA}) AS gastado_total,
       (SELECT COALESCE(SUM(r.valor), 0) FROM Dynamic_gastos_reintegro r
         WHERE r.idresponsable = ? AND r.estado IN ('DEPOSITADO', 'APROBADO')) AS reintegrado_total,
       (SELECT COALESCE(SUM(r.valor), 0) FROM Dynamic_gastos_reintegro r
         WHERE r.idresponsable = ? AND r.estado IN ('CERRADO', 'PENDIENTE', 'VALIDADO') AND r.idreintegro <> ?) AS otros_pendientes`,
    [rein.idresponsable, rein.idresponsable, rein.idresponsable, idreintegro]
  );

  const base = Number(rein.base_autorizada) || 0;
  const totalGastosRein = gastos.reduce((a, g) => a + (Number(g.valor) || 0), 0);
  const otrosPendientes = Number(totCaja.otros_pendientes) || 0;
  const saldoCaja = base - (Number(totCaja.gastado_total) || 0) + (Number(totCaja.reintegrado_total) || 0);

  return {
    rein,
    responsableNombre,
    responsableCargo,
    responsableEmail,
    coSiesa,
    gastos,
    firmas,
    base,
    totalGastosRein,
    otrosPendientes,
    saldoCaja,
  };
}

// ── Generación de los PDFs (Formato 1/2 + Planilla si aplica) ────────────────
async function generarDocumentosReintegro(idreintegro, { baseUrl, usuarioNombre = 'Sistema' } = {}) {
  const datos = await cargarDatosReintegro(idreintegro);
  if (!datos) throw new Error('Reintegro no encontrado.');

  const {
    rein, responsableNombre, coSiesa, gastos, firmas,
    base, totalGastosRein, otrosPendientes, saldoCaja,
  } = datos;

  const basePublica = (baseUrl || process.env.BASE_URL || 'https://digital-logyser-aqckcbqh4q-ue.a.run.app').replace(/\/+$/, '');
  const firmasPorGasto = {};
  firmas.forEach((f) => {
    if (!firmasPorGasto[f.idgasto]) firmasPorGasto[f.idgasto] = [];
    firmasPorGasto[f.idgasto].push(f);
  });

  // Regla de William: si hay al menos un gasto de Transporte donde un trabajador firma → Formato 1; si no → Formato 2
  const hayTransporteConFirma = gastos.some(
    (g) => String(g.tipo_gasto || '').trim().toLowerCase() === 'transporte' && (firmasPorGasto[g.idgasto] || []).length > 0
  );
  const nombrePlantillaRein = hayTransporteConFirma ? 'reintegro_caja_f1' : 'reintegro_caja_f2';
  const formatoUsado = hayTransporteConFirma ? 1 : 2;

  const urlPortal = construirUrlPortalDocumentos(idreintegro, basePublica);
  const cantidadSoportes = gastos.filter((g) => Boolean(g.url_soporte)).length;

  // Filas de gastos con enlace clicable directo a la factura/soporte
  const filasGastos = gastos.length
    ? gastos.map((g) => {
        const val = Number(g.valor) || 0;
        const linkSop = construirUrlSoporteFirmada(g.url_soporte, basePublica);
        const docTipo = g.tipo_identificacion === 'NIT' ? 'NIT' : 'CC';
        const descHtml = linkSop
          ? `<a class="doc-link" href="${esc(linkSop)}" target="_blank">${esc(g.descripcion || g.tipo_gasto || '—')}</a>`
          : esc(g.descripcion || g.tipo_gasto || '—');
        const sopHtml = linkSop
          ? `<a class="sop-badge" href="${esc(linkSop)}" target="_blank">📎 Ver</a>`
          : '<span style="color:#94a3b8;">—</span>';
        const ccOp = esc(g.operacion || rein.operacionprincipal || '—');
        const fMov = fechaCorta(g.fechamovimiento);

        if (hayTransporteConFirma) {
          // Formato 1: Fecha entrega | Doc | Centro costo | NIT/CC | Tercero | Descripción | Fecha servicio | Subtotal | IVA | Total | Factura
          return `<tr>
            <td class="ctr">${fMov}</td>
            <td class="ctr">${esc(docTipo)}</td>
            <td>${ccOp}</td>
            <td>${esc(g.numero_identificacion || '—')}</td>
            <td><strong>${esc(g.tercero || '—')}</strong></td>
            <td>${descHtml}</td>
            <td class="ctr">${fMov}</td>
            <td class="num">${pesos(val)}</td>
            <td class="num">$ 0</td>
            <td class="num"><strong>${pesos(val)}</strong></td>
            <td class="ctr">${sopHtml}</td>
          </tr>`;
        }
        // Formato 2: Fecha | Doc | NIT/CC | Tercero | Descripción | C. Costo | Subtotal | IVA | Total | Factura
        return `<tr>
          <td class="ctr">${fMov}</td>
          <td class="ctr">${esc(docTipo)}</td>
          <td>${esc(g.numero_identificacion || '—')}</td>
          <td><strong>${esc(g.tercero || '—')}</strong></td>
          <td>${descHtml}</td>
          <td>${ccOp}</td>
          <td class="num">${pesos(val)}</td>
          <td class="num">$ 0</td>
          <td class="num"><strong>${pesos(val)}</strong></td>
          <td class="ctr">${sopHtml}</td>
        </tr>`;
      }).join('')
    : `<tr><td colspan="${hayTransporteConFirma ? 11 : 10}" class="ctr" style="padding:14px;color:#64748b;">No hay gastos registrados en este reintegro.</td></tr>`;

  const bloqueObs = rein.observaciones_solicitante
    ? `<div class="obs-box"><strong>Observaciones:</strong> ${esc(rein.observaciones_solicitante)}</div>`
    : '';
  const bloqueSoportes = `<div class="soportes-bar">📂 <strong>Documentos y facturas adjuntas (${cantidadSoportes} soporte(s)):</strong> <a href="${esc(urlPortal)}" target="_blank">Abrir carpeta de soportes del Reembolso Nro. ${esc(rein.consecutivo)}</a></div>`;

  const tplRein = await cargarPlantillaHtml(nombrePlantillaRein);
  const htmlRein = reemplazarVariables(tplRein.html, {
    logo_src: LOGO_BASE64,
    numero_caja: rein.numero_caja != null ? String(rein.numero_caja) : '—',
    operacion: esc(rein.operacionprincipal || '—'),
    regional: esc(rein.regional || '—'),
    consecutivo: String(rein.consecutivo || '1'),
    estado: esc(rein.estado || 'CERRADO'),
    responsable: esc(responsableNombre),
    responsable_cc: esc(rein.resp_identificacion || '—'),
    fecha_reembolso: fechaCorta(new Date()),
    centro_costo: esc(`${rein.operacionprincipal || '—'}${coSiesa ? ' (CO ' + coSiesa + ')' : ''}`),
    valor_base: pesos(base),
    valor_gastos: pesos(totalGastosRein),
    reembolso_pendiente: pesos(otrosPendientes),
    saldo_caja: pesos(saldoCaja),
    num_gastos: String(gastos.length),
    filas_gastos: filasGastos,
    bloque_observaciones: bloqueObs,
    bloque_enlace_soportes: bloqueSoportes,
    fecha_generacion: fechaHoraBogota(),
  });

  const pdfReinBuf = await generarPDF(htmlRein, {
    format: 'A4',
    landscape: true,
    margin: { top: '10mm', bottom: '12mm', left: '10mm', right: '10mm' },
  });
  const urlRein = await subirPdfCaja(`contabilidad/caja-operativa/reintegro_${idreintegro}_f${formatoUsado}.pdf`, pdfReinBuf);

  // Planilla de Refrigerios y Transportes (cuando existen registros con firma de trabajador)
  let pdfPlanillaBuf = null;
  let urlPlanilla = null;
  if (firmas.length > 0) {
    const gastosMap = Object.fromEntries(gastos.map((g) => [g.idgasto, g]));
    let totalPlanilla = 0;
    const filasPlanilla = firmas.map((f) => {
      const g = gastosMap[f.idgasto] || {};
      const val = Number(f.valor) || 0;
      totalPlanilla += val;
      const fEntrega = fechaCorta(g.fechamovimiento || f.fecha_registro);
      const firmaHtml = f.firma
        ? `<img class="firma-img" src="${esc(f.firma)}" alt="Firma">`
        : '<span class="firma-pend">Pendiente</span>';
      return `<tr>
        <td class="ctr">${fEntrega}</td>
        <td><strong>${esc(f.trabajador_nombre || f.identificacion || '—')}</strong></td>
        <td>${esc(f.identificacion || '—')}</td>
        <td class="ctr">${fEntrega}</td>
        <td>${esc(f.descripcion_gasto || g.descripcion || f.tipo_gasto || '—')}</td>
        <td>${esc(f.telefono || '—')}</td>
        <td class="ctr">${firmaHtml}</td>
        <td class="num"><strong>${pesos(val)}</strong></td>
      </tr>`;
    }).join('');

    const tplPlan = await cargarPlantillaHtml('planilla_refrigerios_transportes');
    const htmlPlan = reemplazarVariables(tplPlan.html, {
      logo_src: LOGO_BASE64,
      operacion: esc(rein.operacionprincipal || '—'),
      regional: esc(rein.regional || '—'),
      numero_caja: rein.numero_caja != null ? String(rein.numero_caja) : '—',
      consecutivo: String(rein.consecutivo || '1'),
      responsable: esc(responsableNombre),
      fecha_reembolso: fechaCorta(new Date()),
      filas_planilla: filasPlanilla,
      num_registros: String(firmas.length),
      total_planilla: pesos(totalPlanilla),
      fecha_generacion: fechaHoraBogota(),
    });

    pdfPlanillaBuf = await generarPDF(htmlPlan, {
      format: 'A4',
      landscape: true,
      margin: { top: '10mm', bottom: '12mm', left: '10mm', right: '10mm' },
    });
    urlPlanilla = await subirPdfCaja(`contabilidad/caja-operativa/planilla_rt_${idreintegro}.pdf`, pdfPlanillaBuf);
  }

  // Guardar URLs en Dynamic_gastos_reintegro
  await pool.execute(
    'UPDATE Dynamic_gastos_reintegro SET url_formato_reintegro = ?, url_planilla_transporte = ? WHERE idreintegro = ?',
    [urlRein, urlPlanilla, idreintegro]
  );

  // Registrar en Maestro_docEmpresa (área CONTABILIDAD, nivel empresa = General)
  const ahora = new Date();
  const mes = String(ahora.getMonth() + 1).padStart(2, '0');
  const ano = String(ahora.getFullYear());
  const [[cfgRein]] = await pool.execute("SELECT Id FROM Config_Doc_Trabajador WHERE Prefijo = 'REINCAJ' LIMIT 1");
  const [[cfgPlan]] = await pool.execute("SELECT Id FROM Config_Doc_Trabajador WHERE Prefijo = 'PLANRT' LIMIT 1");

  if (cfgRein) {
    const [ex] = await pool.execute('SELECT id FROM Maestro_docEmpresa WHERE Prefijo = ? AND Url = ? LIMIT 1', ['REINCAJ', urlRein]);
    if (!ex.length) {
      await registrarDocGeneral(pool, {
        tipoDocumentoId: cfgRein.Id,
        prefijo: 'REINCAJ',
        regional: rein.regional || '',
        operacion: rein.operacionprincipal || '',
        usuario: usuarioNombre,
        observaciones: `Reembolso Nro. ${rein.consecutivo} · Caja N° ${rein.numero_caja || '—'} · ${responsableNombre} · ${pesos(totalGastosRein)}`,
        url: urlRein,
        mes,
        ano,
      });
    }
  }
  if (urlPlanilla && cfgPlan) {
    const [ex2] = await pool.execute('SELECT id FROM Maestro_docEmpresa WHERE Prefijo = ? AND Url = ? LIMIT 1', ['PLANRT', urlPlanilla]);
    if (!ex2.length) {
      await registrarDocGeneral(pool, {
        tipoDocumentoId: cfgPlan.Id,
        prefijo: 'PLANRT',
        regional: rein.regional || '',
        operacion: rein.operacionprincipal || '',
        usuario: usuarioNombre,
        observaciones: `Planilla Refrigerios y Transportes · Reembolso Nro. ${rein.consecutivo} · Caja N° ${rein.numero_caja || '—'} · ${firmas.length} registro(s)`,
        url: urlPlanilla,
        mes,
        ano,
      });
    }
  }

  return {
    datos,
    formatoUsado,
    urlRein,
    urlPlanilla,
    urlPortal,
    pdfReinBuf,
    pdfPlanillaBuf,
  };
}

// ── Destinatarios desde Config_Parametros (por Rol, regla AGENTS.md #4) ──────
async function resolverCorreosPorLista(listaRaw, operacion) {
  const items = String(listaRaw || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!items.length) return [];
  const correos = new Set();
  const rolesOp = new Set(['auxiliar', 'auxiliarr', 'coordinador', 'coordinadorr']);
  const rolesOpPedidos = [];
  const rolesGenerales = [];

  for (const it of items) {
    if (it.includes('@')) {
      correos.add(it.toLowerCase());
    } else if (rolesOp.has(norm(it))) {
      rolesOpPedidos.push(it);
    } else {
      rolesGenerales.push(it);
    }
  }

  if (rolesOpPedidos.length && operacion) {
    try {
      const resp = await resolverResponsablesRetiro(operacion, rolesOpPedidos);
      (resp || []).forEach((c) => { if (c && c.includes('@')) correos.add(c.trim().toLowerCase()); });
    } catch (err) {
      console.warn('[cajaReintegroDocs] Error resolviendo responsables de operación:', err.message);
    }
  }

  if (rolesGenerales.length) {
    const [uRows] = await pool.query("SELECT Rol, Email FROM Maestro_Usuarios WHERE Email IS NOT NULL AND TRIM(Email) <> ''");
    const buscados = new Set(rolesGenerales.map(norm));
    uRows.forEach((u) => {
      if (buscados.has(norm(u.Rol))) correos.add(String(u.Email).trim().toLowerCase());
    });
  }

  return [...correos];
}

// ── Envío de correo con PDFs adjuntos + enlace a soportes ────────────────────
async function generarYNotificarReintegro(idreintegro, { baseUrl, acceso } = {}) {
  const resultado = await generarDocumentosReintegro(idreintegro, {
    baseUrl,
    usuarioNombre: (acceso && acceso.usuarioNombre) || 'Sistema',
  });

  // Leer Config_Parametros (contabilidad / Caja Operativa)
  const [pRows] = await pool.execute(
    'SELECT Concepto, Parametro FROM Config_Parametros WHERE Modulo = ? AND Seccion = ?',
    ['contabilidad', 'Caja Operativa']
  );
  const getP = (concepto, def) => {
    const f = pRows.find((r) => norm(r.Concepto) === norm(concepto));
    return f && f.Parametro != null && String(f.Parametro).trim() !== '' ? String(f.Parametro).trim() : def;
  };

  const habilitado = ['1', 'si', 's', 'true', 'yes'].includes(norm(getP(P_CONFIG.HABILITAR, '1')));
  if (!habilitado) {
    return { ...resultado, correoEnviado: false, motivoCorreo: 'Deshabilitado en Config_Parametros' };
  }

  const { datos, formatoUsado, urlPortal, pdfReinBuf, pdfPlanillaBuf } = resultado;
  const { rein, responsableNombre, responsableCargo, responsableEmail, gastos, firmas, base, totalGastosRein, saldoCaja } = datos;

  const para = await resolverCorreosPorLista(getP(P_CONFIG.PARA, 'Contabilidad'), rein.operacionprincipal);
  const copiaSet = new Set(await resolverCorreosPorLista(getP(P_CONFIG.COPIA, 'Auxiliar, AuxiliarR, Coordinador, CoordinadorR'), rein.operacionprincipal));

  // Quien ejecuta la acción y el responsable de caja van en copia
  if (acceso && acceso.usuarioId) {
    const [[uExec]] = await pool.execute('SELECT Email FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [acceso.usuarioId]);
    if (uExec && uExec.Email && uExec.Email.includes('@')) copiaSet.add(uExec.Email.trim().toLowerCase());
  }
  if (responsableEmail && responsableEmail.includes('@')) copiaSet.add(responsableEmail.toLowerCase());
  para.forEach((c) => copiaSet.delete(c));
  const cc = [...copiaSet];

  if (!para.length && !cc.length) {
    return { ...resultado, correoEnviado: false, motivoCorreo: 'Sin destinatarios configurados' };
  }

  const cajaTxt = rein.numero_caja != null ? `Caja N° ${rein.numero_caja}` : 'Caja Operativa';
  const cantSoportes = gastos.filter((g) => Boolean(g.url_soporte)).length;
  const adjuntos = [
    LOGO_HEADER_ATTACHMENT,
    {
      filename: `Reintegro_${rein.consecutivo}_Caja_${rein.numero_caja || 'SN'}_F${formatoUsado}.pdf`,
      content: pdfReinBuf,
      contentType: 'application/pdf',
    },
  ];
  if (pdfPlanillaBuf) {
    adjuntos.push({
      filename: `Planilla_Refrigerios_Transportes_Reintegro_${rein.consecutivo}.pdf`,
      content: pdfPlanillaBuf,
      contentType: 'application/pdf',
    });
  }

  const htmlCorreo = `
    <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">
      ${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="padding:24px;color:#1e293b;">
        <h2 style="margin:0 0 8px;color:#1B2A5E;font-size:18px;">Solicitud de Reintegro — ${esc(cajaTxt)}</h2>
        <p style="margin:0 0 16px;font-size:13.5px;color:#475569;">
          Se ha cerrado el <strong>Reembolso Nro. ${esc(rein.consecutivo)}</strong> de la operación <strong>${esc(rein.operacionprincipal || '—')}</strong> (${esc(rein.regional || '—')}) para revisión y validación de Contabilidad.
        </p>

        <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:18px;border:1px solid #e2e8f0;">
          <tr style="background:#f8fafc;">
            <td style="padding:8px 12px;font-weight:700;color:#64748b;width:42%;border-bottom:1px solid #e2e8f0;">Responsable</td>
            <td style="padding:8px 12px;color:#0f172a;border-bottom:1px solid #e2e8f0;"><strong>${esc(responsableNombre)}</strong><br><span style="color:#64748b;font-size:12px;">${esc(responsableCargo)} · C.C. ${esc(rein.resp_identificacion || '')}</span></td>
          </tr>
          <tr>
            <td style="padding:8px 12px;font-weight:700;color:#64748b;border-bottom:1px solid #e2e8f0;">Gastos relacionados</td>
            <td style="padding:8px 12px;color:#0f172a;border-bottom:1px solid #e2e8f0;">${gastos.length} gasto(s) · ${cantSoportes} factura(s)/soporte(s) adjuntos</td>
          </tr>
          <tr style="background:#f8fafc;">
            <td style="padding:8px 12px;font-weight:700;color:#64748b;border-bottom:1px solid #e2e8f0;">Valor a reintegrar</td>
            <td style="padding:8px 12px;font-weight:800;color:#F55400;font-size:15px;border-bottom:1px solid #e2e8f0;">${pesos(totalGastosRein)}</td>
          </tr>
          <tr>
            <td style="padding:8px 12px;font-weight:700;color:#64748b;">Base / Saldo en caja</td>
            <td style="padding:8px 12px;color:#0f172a;">Base: ${pesos(base)} · Saldo actual: <strong>${pesos(saldoCaja)}</strong></td>
          </tr>
        </table>

        <p style="margin:0 0 14px;font-size:13px;color:#334155;">
          En este correo se adjuntan:<br>
          • <strong>Formato de Reintegro (Formato ${formatoUsado})</strong> — puedes hacer clic directamente sobre cada gasto dentro del PDF para abrir su factura.<br>
          ${pdfPlanillaBuf ? `• <strong>Planilla de Control de Refrigerios y Transportes</strong> (${firmas.length} registro(s) con firmas).` : ''}
        </p>

        <div style="text-align:center;margin:22px 0;">
          <a href="${esc(urlPortal)}" target="_blank"
             style="display:inline-block;background:#F55400;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 24px;border-radius:8px;font-size:13.5px;">
            📂 Ver todos los documentos y facturas adjuntas
          </a>
        </div>

        <p style="margin:0;font-size:11.5px;color:#94a3b8;text-align:center;">
          Notificación generada automáticamente por LogyApp · Contabilidad › Caja Chica.
        </p>
      </div>
    </div>`;

  await transporter.sendMail({
    from: `"LOG&SER Contabilidad" <${EMAIL_FROM}>`,
    to: para.length ? para.join(', ') : cc.join(', '),
    cc: para.length && cc.length ? cc.join(', ') : undefined,
    subject: `Reintegro Caja N° ${rein.numero_caja || '—'} · ${rein.operacionprincipal || ''} · Reembolso #${rein.consecutivo} (${pesos(totalGastosRein)})`,
    html: htmlCorreo,
    attachments: adjuntos,
  });

  return { ...resultado, correoEnviado: true, para, cc };
}

// ── Vista HTML pública con token para ver todos los documentos y facturas ────
function renderVistaDocumentosReintegro(datos, baseUrl) {
  const { rein, responsableNombre, coSiesa, gastos, totalGastosRein, base, saldoCaja } = datos;
  const filas = gastos.map((g, i) => {
    const link = construirUrlSoporteFirmada(g.url_soporte, baseUrl);
    return `<tr>
      <td>${i + 1}</td>
      <td>${fechaCorta(g.fechamovimiento)}</td>
      <td>${esc(g.tipo_gasto || '—')}</td>
      <td><strong>${esc(g.tercero || '—')}</strong><br><small style="color:#64748b;">${esc(g.tipo_identificacion || '')} ${esc(g.numero_identificacion || '')}</small></td>
      <td>${esc(g.descripcion || '—')}</td>
      <td style="text-align:right;font-weight:700;">${pesos(g.valor)}</td>
      <td style="text-align:center;">${link ? `<a class="btn-ver" href="${esc(link)}" target="_blank" rel="noopener">📎 Ver factura</a>` : '<span style="color:#94a3b8;">Sin soporte</span>'}</td>
    </tr>`;
  }).join('');

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Documentos Reintegro #${esc(rein.consecutivo)} — LOG&amp;SER</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: "Segoe UI", system-ui, sans-serif; background: #f1f5f9; color: #0f172a; padding: 20px; }
    .wrap { max-width: 980px; margin: 0 auto; background: #fff; border-radius: 12px; box-shadow: 0 10px 28px rgba(0,0,0,.08); overflow: hidden; border: 1px solid #e2e8f0; }
    .hd { background: #1B2A5E; color: #fff; padding: 18px 24px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; }
    .hd h1 { margin: 0; font-size: 18px; }
    .hd small { color: rgba(255,255,255,.8); font-size: 13px; }
    .body { padding: 20px 24px; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; margin-bottom: 18px; }
    .kpi { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 14px; }
    .kpi .l { font-size: 11px; text-transform: uppercase; color: #64748b; font-weight: 700; }
    .kpi .v { font-size: 16px; font-weight: 800; color: #1B2A5E; margin-top: 2px; }
    .docs { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 18px; }
    .doc-btn { display: inline-flex; align-items: center; gap: 6px; padding: 10px 16px; border-radius: 8px; text-decoration: none; font-weight: 700; font-size: 13px; background: #F55400; color: #fff; }
    .doc-btn.sec { background: #1B2A5E; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th { background: #e6edf7; color: #1B2A5E; text-align: left; padding: 8px 10px; font-size: 11.5px; text-transform: uppercase; }
    td { padding: 8px 10px; border-bottom: 1px solid #f1f5f9; }
    .btn-ver { display: inline-block; padding: 4px 10px; border-radius: 6px; background: #fff7ed; border: 1px solid #fdba74; color: #c2410c; text-decoration: none; font-weight: 700; font-size: 12px; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="hd">
      <div>
        <h1>Reintegro Nro. ${esc(rein.consecutivo)} — Caja N° ${esc(rein.numero_caja != null ? rein.numero_caja : '—')}</h1>
        <small>${esc(rein.operacionprincipal || '')}${coSiesa ? ' · CO ' + esc(coSiesa) : ''} · Responsable: ${esc(responsableNombre)} (${esc(rein.estado)})</small>
      </div>
    </div>
    <div class="body">
      <div class="kpis">
        <div class="kpi"><div class="l">Base autorizada</div><div class="v">${pesos(base)}</div></div>
        <div class="kpi"><div class="l">Gastos del reintegro</div><div class="v" style="color:#F55400;">${pesos(totalGastosRein)}</div></div>
        <div class="kpi"><div class="l">Saldo en caja</div><div class="v">${pesos(saldoCaja)}</div></div>
        <div class="kpi"><div class="l">Registros</div><div class="v">${gastos.length}</div></div>
      </div>
      <div class="docs">
        ${rein.url_formato_reintegro ? `<a class="doc-btn" href="${esc(rein.url_formato_reintegro)}" target="_blank" rel="noopener">📄 Formato de Reintegro (PDF)</a>` : ''}
        ${rein.url_planilla_transporte ? `<a class="doc-btn sec" href="${esc(rein.url_planilla_transporte)}" target="_blank" rel="noopener">📋 Planilla de Refrigerios y Transportes (PDF)</a>` : ''}
      </div>
      <table>
        <thead>
          <tr><th>#</th><th>Fecha</th><th>Tipo</th><th>Tercero</th><th>Descripción</th><th style="text-align:right;">Valor</th><th style="text-align:center;">Soporte</th></tr>
        </thead>
        <tbody>${filas || '<tr><td colspan="7" style="text-align:center;color:#64748b;padding:20px;">Sin gastos registrados.</td></tr>'}</tbody>
      </table>
    </div>
  </div>
</body>
</html>`;
}

module.exports = {
  firmarTokenReintegro,
  validarTokenReintegro,
  construirUrlSoporteFirmada,
  construirUrlPortalDocumentos,
  cargarDatosReintegro,
  generarDocumentosReintegro,
  generarYNotificarReintegro,
  renderVistaDocumentosReintegro,
};
