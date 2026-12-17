const pool = require('./db');
const {
  transporter, EMAIL_FROM, FOOTER, encabezadoLogo, LOGO_HEADER_ATTACHMENT, COLOR_ENCABEZADO_AZUL, botonEnlaceApp,
} = require('./email');
const fmt = require('./formatosPlantillas');

// ── Correos del control documental de Formatos ──────────────────────────────
// Interruptor: Config_Parametros CloudDocs / Formatos "Habilitar notificaciones de correo en Formatos".
// Destinatarios por Rol (Email de Maestro_Usuarios); quien ejecuta la acción va en copia.
//   enviado  → Roles que revisan formatos
//   revisado → Roles que aprueban formatos (copia: quien elaboró)
//   aprobado → quien elaboró y quien revisó
//   devuelto → quien elaboró (y quien revisó, si se devolvió en la aprobación)

function esc(t) {
  return String(t == null ? '' : t)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function emailValido(e) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || '').trim());
}

async function correosPorRoles(roles) {
  if (!roles || !roles.length) return [];
  const [rows] = await pool.execute("SELECT Rol, Email FROM Maestro_Usuarios WHERE Email IS NOT NULL AND Email <> ''");
  return rows.filter((r) => fmt.contiene(roles.join(','), r.Rol)).map((r) => String(r.Email).trim());
}

async function correoDeUsuario(id) {
  if (!id) return null;
  const [rows] = await pool.execute('SELECT Email FROM Maestro_Usuarios WHERE ID = ?', [id]);
  return rows.length && emailValido(rows[0].Email) ? String(rows[0].Email).trim() : null;
}

function unicos(lista, quitar = []) {
  const fuera = new Set(quitar.filter(Boolean).map((e) => e.toLowerCase()));
  const vistos = new Set();
  return lista.filter((e) => {
    if (!emailValido(e)) return false;
    const k = e.toLowerCase();
    if (vistos.has(k) || fuera.has(k)) return false;
    vistos.add(k);
    return true;
  });
}

const TEXTOS = {
  enviado: {
    asunto: 'Cambio de formato para revisar',
    titulo: 'Hay un cambio de formato para revisar',
    intro: 'Se envió un cambio a un formato. Revísalo y pásalo a aprobación o devuélvelo con el motivo.',
  },
  revisado: {
    asunto: 'Cambio de formato para aprobar',
    titulo: 'Hay un cambio de formato para aprobar',
    intro: 'Un cambio de formato ya fue revisado. Al aprobarlo queda vigente en los documentos que se generan.',
  },
  aprobado: {
    asunto: 'Cambio de formato aprobado',
    titulo: 'El cambio del formato fue aprobado',
    intro: 'El cambio ya está vigente: los documentos nuevos se generan con esta versión.',
  },
  devuelto: {
    asunto: 'Cambio de formato devuelto',
    titulo: 'El cambio del formato fue devuelto',
    intro: 'El cambio no se aplicó. Revisa el motivo y, si corresponde, elabora el cambio de nuevo.',
  },
};

function fila(etiqueta, valor) {
  if (valor == null || valor === '') return '';
  return `<tr><td style="padding:6px 10px;color:#64748b;font-size:13px;white-space:nowrap;vertical-align:top">${esc(etiqueta)}</td>
    <td style="padding:6px 10px;color:#0f172a;font-size:13px">${valor}</td></tr>`;
}

// accion = { evento, idCambio }; acceso = quien ejecutó la acción (accesoFormatos)
async function notificarCambio(acceso, accion) {
  if (!accion || !acceso || !acceso.notificar) return;
  const textos = TEXTOS[accion.evento];
  if (!textos) return;
  try {
    const [rows] = await pool.execute(
      `SELECT v.*, p.contenido_html AS html_plantilla, p.id_config_doc, p.codigo_formato AS codigo_actual,
              p.version_formato AS version_actual, d.Documento AS documento
         FROM Formatos_Versiones v
         JOIN Maestro_Plantillas p ON p.id_plantilla = v.id_plantilla
         LEFT JOIN Config_Doc_Trabajador d ON d.Id = p.id_config_doc
        WHERE v.id = ?`,
      [accion.idCambio]
    );
    if (!rows.length) return;
    const c = rows[0];
    const nombre = fmt.nombreFormato({ ...c, contenido_html: c.html_plantilla }, await fmt.usosPorDocumento()).nombre;

    const actor = await correoDeUsuario(acceso.usuarioId);
    const elaborador = await correoDeUsuario(c.elaboro_usuario);
    const revisor = await correoDeUsuario(c.reviso_usuario);
    let para = [];
    let copia = [actor];
    if (accion.evento === 'enviado') para = await correosPorRoles(acceso.rolesRevisar);
    else if (accion.evento === 'revisado') { para = await correosPorRoles(acceso.rolesAprobar); copia.push(elaborador); }
    else if (accion.evento === 'aprobado') para = [elaborador, revisor];
    else if (accion.evento === 'devuelto') para = c.rechazo_etapa === 'Aprobación' ? [elaborador, revisor] : [elaborador];
    para = unicos(para);
    copia = unicos(copia, para);
    if (!para.length) {
      console.warn(`[formatos] Cambio #${c.id} (${accion.evento}): no hay destinatarios con correo.`);
      return;
    }

    const detalle = String(c.detalle_cambios || '').split('\n').filter(Boolean).slice(0, 12)
      .map((l) => `<li style="margin:2px 0">${esc(l)}</li>`).join('');
    const html = `
    <div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden">
      ${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="padding:22px 24px">
        <h2 style="margin:0 0 8px;font-size:18px;color:${COLOR_ENCABEZADO_AZUL}">${esc(textos.titulo)}</h2>
        <p style="margin:0 0 14px;font-size:13.5px;color:#334155">${esc(textos.intro)}</p>
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;width:100%;background:#f8fafc;border-radius:8px">
          ${fila('Formato', `<b>${esc(nombre)}</b>`)}
          ${fila('Código', esc(c.codigo_actual || ''))}
          ${fila('Versión', esc(c.version_formato || c.version_actual || ''))}
          ${fila('Cambio', `#${c.id}`)}
          ${fila('Qué cambia', esc(c.descripcion_cambio || ''))}
          ${fila('Elaboró', esc(c.elaboro_nombre || ''))}
          ${fila('Revisó', esc(c.reviso_nombre || ''))}
          ${fila('Observación de revisión', esc(c.reviso_observacion || ''))}
          ${fila('Aprobó', esc(c.aprobo_nombre || ''))}
          ${fila('Observación de aprobación', esc(c.aprobo_observacion || ''))}
          ${accion.evento === 'devuelto' ? fila('Devuelto por', esc(c.rechazo_nombre || '')) : ''}
          ${accion.evento === 'devuelto' ? fila('Motivo', esc(c.rechazo_motivo || '')) : ''}
        </table>
        ${detalle ? `<p style="margin:14px 0 4px;font-size:12.5px;color:#64748b">Detalle:</p><ul style="margin:0;padding-left:18px;font-size:12.5px;color:#334155">${detalle}</ul>` : ''}
        ${botonEnlaceApp(`/cloud-docs?tab=formatos&formato=${c.id_plantilla}`, 'Ir a Cloud Docs · Formatos')}
      </div>
      ${FOOTER}
    </div>`;

    await transporter.sendMail({
      from: EMAIL_FROM,
      to: para.join(', '),
      cc: copia.length ? copia.join(', ') : undefined,
      subject: `${textos.asunto}: ${nombre}${c.codigo_actual ? ` (${c.codigo_actual})` : ''}`,
      html,
      attachments: [LOGO_HEADER_ATTACHMENT],
    });
  } catch (err) {
    console.error(`[formatos] No se pudo enviar el correo del cambio #${accion.idCambio}:`, err.message);
  }
}

module.exports = { notificarCambio };
