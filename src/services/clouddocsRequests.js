const { transporter, encabezadoLogo, LOGO_HEADER_ATTACHMENT, COLOR_ENCABEZADO_AZUL } = require('./email');
const configGeneral = require('./configClouddocsGeneral');
const auditoria = require('./auditoria');

// Texto escrito por usuarios (justificación, observaciones, nombres) se escapa antes de ir al correo.
function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const EMAIL_FROM = process.env.EMAIL_FROM || 'noreply@logyser.com';

function buildDocInfoFallback(tipoRegistro, idDocumento) {
  return {
    tipo: tipoRegistro,
    prefijo: 'N/A',
    documento: `Documento ID: ${idDocumento}`,
    trabajador: 'N/A',
    identificacion: 'N/A',
  };
}

async function obtenerCorreoUsuario(pool, usuarioId) {
  const [uRows] = await pool.execute(
    'SELECT Email, Nombre FROM Maestro_Usuarios WHERE ID = ?',
    [usuarioId]
  );

  return {
    email: uRows.length ? uRows[0].Email : null,
    nombre: uRows.length ? uRows[0].Nombre : usuarioId,
  };
}

// Auditoría de cambios de documentos de trabajadores (módulo Cloud Docs)
const metaDocTrabajador = (id, seccion, motivo = null) => ({
  modulo: 'CloudDocs', seccion, tabla: 'Maestro_docTrabajador', llave: 'id', registroId: id,
  referencia: (f) => f && f['Identificación'], motivo,
});

async function crearSolicitudAcceso(pool, payload) {
  const { id_documento, justificacion, usuario, tipo_registro } = payload;

  if (!id_documento || !justificacion || !usuario || !tipo_registro) {
    throw new Error('Parámetros incompletos');
  }

  let docInfo = null;

  if (tipo_registro === 'Trabajador') {
    await auditoria.editarFila(await auditoria.contextoDeUsuario(null, usuario), metaDocTrabajador(id_documento, 'Solicitudes', 'Solicitud de acceso'), (conn) => conn.execute(
      `UPDATE Maestro_docTrabajador
       SET Solicitud = 'SI', Justificacion_Solicitud = ?, Usuario_Solicitud = ?, Estado_Solicitud = 'Pendiente',
           Visualizar = IF(Visualizar = 'OK', NULL, Visualizar), Fecha_Autorizacion = NULL
       WHERE id = ?`,
      [justificacion, usuario, id_documento]
    ));

    const [rows] = await pool.execute(
      `SELECT t.Identificación, t.Prefijo, c.Documento, v.Trabajador
       FROM Maestro_docTrabajador t
       LEFT JOIN Config_Doc_Trabajador c ON c.Id = CAST(t.TipoDocumento AS UNSIGNED)
       LEFT JOIN Maestro_Segmentación v ON t.Identificación = v.Identificación
       WHERE t.id = ?`,
      [id_documento]
    );

    if (rows.length) {
      docInfo = {
        tipo: 'Trabajador',
        prefijo: rows[0].Prefijo,
        documento: rows[0].Documento,
        trabajador: rows[0].Trabajador || rows[0].Identificación,
        identificacion: rows[0].Identificación,
      };
    }
  } else {
    await pool.execute(
      `UPDATE Maestro_docEmpresa
       SET Solicitud = 'SI', Justificacion_Solicitud = ?, Usuario_Solicitud = ?, Estado_Solicitud = 'Pendiente',
           Visualizar = IF(Visualizar = 'OK', NULL, Visualizar), Fecha_Autorizacion = NULL
       WHERE id = ?`,
      [justificacion, usuario, id_documento]
    );

    const [rows] = await pool.execute(
      `SELECT e.Prefijo, c.Documento
       FROM Maestro_docEmpresa e
       LEFT JOIN Config_Doc_Trabajador c ON c.Id = CAST(e.TipoDocumento AS UNSIGNED)
       WHERE e.id = ?`,
      [id_documento]
    );

    if (rows.length) {
      docInfo = {
        tipo: 'General / Empresa',
        prefijo: rows[0].Prefijo,
        documento: rows[0].Documento,
        trabajador: 'N/A (Documento General de Empresa)',
        identificacion: 'N/A',
      };
    }
  }

  if (!docInfo) {
    docInfo = buildDocInfoFallback(tipo_registro, id_documento);
  }

  const { email: emailUsuario, nombre: nombreUsuario } = await obtenerCorreoUsuario(pool, usuario);

  // Destinatarios: Config_Parametros CloudDocs / Solicitudes ("Aviso de nueva solicitud de acceso - Para:",
  // por rol). Quien solicita va en copia. Interruptor: "Habilitar notificaciones de correo en Solicitudes".
  const dest = await configGeneral.destinatariosNuevaSolicitud(emailUsuario);
  if (!dest) {
    console.log('[cloud-docs] Avisos de Solicitudes desactivados; no se envía correo de nueva solicitud.');
    return;
  }
  if (!dest.para.length) {
    console.log('[cloud-docs] Sin destinatarios para el aviso de nueva solicitud de acceso.');
    return;
  }

  const asunto = `Nueva Solicitud de Acceso a Documento: ${docInfo.documento}`;

  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #edf2f7;border-radius:8px;overflow:hidden;box-shadow:0 4px 6px rgba(0,0,0,0.05)">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="padding:24px;background:#ffffff">
        <h2 style="color:#1e3c72;margin:0 0 12px;font-size:1.2rem">Solicitud de Acceso a Archivo Digital</h2>
        <p style="color:#333;font-size:1rem;margin-top:0">Se ha registrado una solicitud para visualizar un documento restringido:</p>
        <table style="width:100%;border-collapse:collapse;margin:20px 0;font-size:0.9rem">
          <tr style="background:#f8fafc">
            <td style="padding:10px;border-bottom:1px solid #e2e8f0;font-weight:bold;color:#4a5568;width:35%">Solicitado por:</td>
            <td style="padding:10px;border-bottom:1px solid #e2e8f0;color:#2d3748">${esc(nombreUsuario)} (${esc(usuario)})</td>
          </tr>
          <tr>
            <td style="padding:10px;border-bottom:1px solid #e2e8f0;font-weight:bold;color:#4a5568">Tipo de Documento:</td>
            <td style="padding:10px;border-bottom:1px solid #e2e8f0;color:#2d3748">${esc(docInfo.documento)} (${esc(docInfo.prefijo)})</td>
          </tr>
          <tr style="background:#f8fafc">
            <td style="padding:10px;border-bottom:1px solid #e2e8f0;font-weight:bold;color:#4a5568">Tipo Registro:</td>
            <td style="padding:10px;border-bottom:1px solid #e2e8f0;color:#2d3748">${esc(docInfo.tipo)}</td>
          </tr>
          <tr>
            <td style="padding:10px;border-bottom:1px solid #e2e8f0;font-weight:bold;color:#4a5568">Trabajador:</td>
            <td style="padding:10px;border-bottom:1px solid #e2e8f0;color:#2d3748">${esc(docInfo.trabajador)}</td>
          </tr>
          <tr style="background:#f8fafc">
            <td style="padding:10px;border-bottom:1px solid #e2e8f0;font-weight:bold;color:#4a5568">Identificación:</td>
            <td style="padding:10px;border-bottom:1px solid #e2e8f0;color:#2d3748">${esc(docInfo.identificacion)}</td>
          </tr>
          <tr>
            <td style="padding:10px;border-bottom:1px solid #e2e8f0;font-weight:bold;color:#4a5568;vertical-align:top">Justificación:</td>
            <td style="padding:10px;border-bottom:1px solid #e2e8f0;color:#2d3748;line-height:1.4">${esc(justificacion)}</td>
          </tr>
        </table>
        <p style="color:#718096;font-size:0.8rem;margin-bottom:0">Por favor proceda a gestionar el acceso correspondiente.</p>
      </div>
      <div style="background:#edf2f7;padding:12px;text-align:center;font-size:0.75rem;color:#718096">
        © ${new Date().getFullYear()} LOG&SER S.A.S. — Todos los derechos reservados.
      </div>
    </div>
  `;

  const mailOptions = {
    from: `"LOG&SER Gestión Documental" <${EMAIL_FROM}>`,
    to: dest.para.join(', '),
    cc: dest.copia.length ? dest.copia.join(', ') : undefined,
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  };

  await transporter.sendMail(mailOptions);
}

async function gestionarSolicitudAcceso(pool, payload) {
  const { id_documento, tipo_registro, visualizar, observaciones, estado_solicitud, usuario_gestor } = payload;

  if (!id_documento || !tipo_registro || !estado_solicitud) {
    throw new Error('Parámetros incompletos');
  }

  let requestDetails = null;

  if (tipo_registro === 'Trabajador') {
    const [rows] = await pool.execute(
      `SELECT t.Usuario_Solicitud, t.Prefijo, c.Documento, v.Trabajador
       FROM Maestro_docTrabajador t
       LEFT JOIN Config_Doc_Trabajador c ON c.Id = CAST(t.TipoDocumento AS UNSIGNED)
       LEFT JOIN Maestro_Segmentación v ON t.Identificación = v.Identificación
       WHERE t.id = ?`,
      [id_documento]
    );

    if (rows.length) {
      requestDetails = {
        solicitante: rows[0].Usuario_Solicitud,
        prefijo: rows[0].Prefijo,
        documento: rows[0].Documento,
        detalle: `Trabajador: ${rows[0].Trabajador}`,
      };
    }
  } else {
    const [rows] = await pool.execute(
      `SELECT e.Usuario_Solicitud, e.Prefijo, c.Documento
       FROM Maestro_docEmpresa e
       LEFT JOIN Config_Doc_Trabajador c ON c.Id = CAST(e.TipoDocumento AS UNSIGNED)
       WHERE e.id = ?`,
      [id_documento]
    );

    if (rows.length) {
      requestDetails = {
        solicitante: rows[0].Usuario_Solicitud,
        prefijo: rows[0].Prefijo,
        documento: rows[0].Documento,
        detalle: 'General de Empresa',
      };
    }
  }

  const vizValue = visualizar === 'OK' ? 'OK' : null;

  if (tipo_registro === 'Trabajador') {
    await auditoria.editarFila(await auditoria.contextoDeUsuario(null, usuario_gestor), metaDocTrabajador(id_documento, 'Solicitudes', `Solicitud de acceso: ${estado_solicitud}`), (conn) => conn.execute(
      `UPDATE Maestro_docTrabajador
       SET Visualizar = ?, Observaciones = ?, Estado_Solicitud = ?,
           Fecha_Autorizacion = IF(? = 'OK', NOW(), NULL)
       WHERE id = ?`,
      [vizValue, observaciones || null, estado_solicitud, vizValue, id_documento]
    ));
  } else {
    await pool.execute(
      `UPDATE Maestro_docEmpresa
       SET Visualizar = ?, Observaciones = ?, Estado_Solicitud = ?,
           Fecha_Autorizacion = IF(? = 'OK', NOW(), NULL)
       WHERE id = ?`,
      [vizValue, observaciones || null, estado_solicitud, vizValue, id_documento]
    );
  }

  if (!requestDetails || !requestDetails.solicitante) return;

  const { email: emailUsuario, nombre: nombreUsuario } = await obtenerCorreoUsuario(pool, requestDetails.solicitante);
  if (!emailUsuario) return;

  // Para: quien solicitó. Copia: Config_Parametros CloudDocs / Solicitudes ("Respuesta de solicitud de
  // acceso - Copia:", por rol) y quien gestiona. Interruptor: "Habilitar notificaciones de correo en Solicitudes".
  const { email: emailGestor } = usuario_gestor ? await obtenerCorreoUsuario(pool, usuario_gestor) : { email: null };
  const dest = await configGeneral.destinatariosRespuestaSolicitud(emailUsuario, emailGestor);
  if (!dest || !dest.para.length) {
    if (!dest) console.log('[cloud-docs] Avisos de Solicitudes desactivados; no se envía la respuesta de la solicitud.');
    return;
  }

  const asunto = `Respuesta a tu Solicitud de Acceso: ${requestDetails.documento}`;
  const colorEstado = estado_solicitud === 'Autorizado' ? '#16a34a' : '#dc2626';

  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #edf2f7;border-radius:8px;overflow:hidden;box-shadow:0 4px 6px rgba(0,0,0,0.05)">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="padding:24px;background:#ffffff">
        <h2 style="color:#000b59;margin:0 0 12px;font-size:1.2rem">Resolución de Solicitud de Acceso</h2>
        <p style="color:#333;font-size:1rem;margin-top:0">Hola <strong>${esc(nombreUsuario)}</strong>,</p>
        <p style="color:#333;font-size:1rem">Tu solicitud de acceso para visualizar el siguiente documento restringido ha sido procesada:</p>
        <table style="width:100%;border-collapse:collapse;margin:20px 0;font-size:0.9rem">
          <tr style="background:#f8fafc">
            <td style="padding:10px;border-bottom:1px solid #e2e8f0;font-weight:bold;color:#4a5568;width:35%">Documento:</td>
            <td style="padding:10px;border-bottom:1px solid #e2e8f0;color:#2d3748">${esc(requestDetails.documento)} (${esc(requestDetails.prefijo)})</td>
          </tr>
          <tr>
            <td style="padding:10px;border-bottom:1px solid #e2e8f0;font-weight:bold;color:#4a5568">Detalle:</td>
            <td style="padding:10px;border-bottom:1px solid #e2e8f0;color:#2d3748">${esc(requestDetails.detalle)}</td>
          </tr>
          <tr style="background:#f8fafc">
            <td style="padding:10px;border-bottom:1px solid #e2e8f0;font-weight:bold;color:#4a5568">Estado Solicitud:</td>
            <td style="padding:10px;border-bottom:1px solid #e2e8f0;font-weight:bold;color:${colorEstado}">${esc(estado_solicitud)}</td>
          </tr>
          <tr>
            <td style="padding:10px;border-bottom:1px solid #e2e8f0;font-weight:bold;color:#4a5568;vertical-align:top">Observaciones del Gestor:</td>
            <td style="padding:10px;border-bottom:1px solid #e2e8f0;color:#2d3748;line-height:1.4">${esc(observaciones || 'Sin observaciones adicionales')}</td>
          </tr>
        </table>
        ${estado_solicitud === 'Autorizado'
          ? '<p style="color:#16a34a;font-weight:bold;font-size:0.95rem">Ya puedes ingresar a la plataforma y visualizar el documento ("Ver PDF").</p>'
          : '<p style="color:#dc2626;font-weight:bold;font-size:0.95rem">La solicitud ha sido rechazada/revocada y no tienes acceso de visualización temporal.</p>'
        }
      </div>
      <div style="background:#edf2f7;padding:12px;text-align:center;font-size:0.75rem;color:#718096">
        © ${new Date().getFullYear()} LOG&SER S.A.S. — Todos los derechos reservados.
      </div>
    </div>
  `;

  await transporter.sendMail({
    from: `"LOG&SER Gestión Documental" <${EMAIL_FROM}>`,
    to: dest.para.join(', '),
    cc: dest.copia.length ? dest.copia.join(', ') : undefined,
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

module.exports = {
  crearSolicitudAcceso,
  gestionarSolicitudAcceso,
};