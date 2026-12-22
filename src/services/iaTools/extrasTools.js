'use strict';

// ── Herramientas del Bloque D: Preferencias, Apariencia y Propuestas Confirmables ──

const pool = require('../db');
const { computarAccesoNomina } = require('../accesoNomina');
const {
  guardarPerfilUsuario,
  olvidarPerfilUsuario,
  crearPropuesta,
  NOVEDADES_CON_SOPORTE,
} = require('../iaBloqueD');

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;

function crearHerramientasExtras({
  accesoIA,
  conversacionId = null,
  habilitarPerfilApariencia = true,
  permitirAccionesAsistidas = false,
  accesoNomina = null,
  propuestasCreadas = [],
  cambiosUI = {},
}) {
  const tools = [];

  if (habilitarPerfilApariencia) {
    tools.push({
      modulo: 'preferencias',
      declaration: {
        name: 'actualizar_preferencias_ia',
        description:
          'Guarda o borra las preferencias de comunicación del usuario actual (trato "usted" o "tu", nivel de detalle "breve"/"equilibrado"/"detallado", operaciones frecuentes o notas). Úsala solo cuando el usuario pida cambiar cómo le respondes o recordar/olvidar sus preferencias.',
        parameters: {
          type: 'OBJECT',
          properties: {
            trato: { type: 'STRING', description: 'Opcional: "usted" o "tu".' },
            nivelDetalle: { type: 'STRING', description: 'Opcional: "breve", "equilibrado" o "detallado".' },
            operacionesFrecuentes: { type: 'STRING', description: 'Opcional: operaciones que suele consultar.' },
            notasPreferencia: { type: 'STRING', description: 'Opcional: nota corta de preferencia.' },
            olvidarTodo: { type: 'BOOLEAN', description: 'Si es true, borra el perfil guardado del usuario.' },
          },
        },
      },
      async execute(args = {}) {
        if (args.olvidarTodo === true) {
          const r = await olvidarPerfilUsuario(accesoIA.usuarioId);
          cambiosUI.perfilActualizado = r.perfil;
          return { ok: true, mensaje: 'Se borraron tus preferencias guardadas.' };
        }
        const r = await guardarPerfilUsuario(accesoIA.usuarioId, {
          trato: args.trato,
          nivelDetalle: args.nivelDetalle,
          operacionesFrecuentes: args.operacionesFrecuentes,
          notasPreferencia: args.notasPreferencia,
        });
        if (r.ok) cambiosUI.perfilActualizado = r.perfil;
        return r;
      },
    });

    tools.push({
      modulo: 'apariencia',
      declaration: {
        name: 'cambiar_apariencia_ia',
        description:
          'Cambia el color principal del panel y widget del Asistente IA únicamente para el usuario actual. Úsala cuando el usuario pida cambiar el color del chat (ej. verde, azul oscuro, vinotinto, o volver al color corporativo).',
        parameters: {
          type: 'OBJECT',
          properties: {
            colorHex: {
              type: 'STRING',
              description: 'Color en formato #RRGGBB (ej. "#166534", "#0F766E", "#7C2D12") o "corporativo" para restaurar el azul #1B2A5E.',
            },
          },
          required: ['colorHex'],
        },
      },
      async execute(args = {}) {
        const valor = String(args.colorHex || '').trim();
        const r = await guardarPerfilUsuario(accesoIA.usuarioId, {
          colorPanel: valor.toLowerCase() === 'corporativo' ? '' : valor,
        });
        if (!r.ok) return r;
        cambiosUI.colorPanel = r.perfil.colorPanel;
        cambiosUI.perfilActualizado = r.perfil;
        return {
          ok: true,
          colorPanel: r.perfil.colorPanel || '#1B2A5E (corporativo)',
          mensaje: 'Color del panel actualizado para tu usuario.',
        };
      },
    });
  }

  if (permitirAccionesAsistidas && accesoNomina) {
    tools.push({
      modulo: 'acciones',
      declaration: {
        name: 'proponer_registro_asistencia',
        description:
          'PREPARA (sin ejecutar) una tarjeta de confirmación para registrar asistencia o novedad simple (Asistencia, Descanso, Ausentismo, Día de Familia) de un trabajador activo. NUNCA guarda en BD hasta que el usuario pulse Confirmar en la tarjeta. No usar para novedades que exigen soporte adjunto (Incapacidad, Vacaciones, Licencias).',
        parameters: {
          type: 'OBJECT',
          properties: {
            identificacionONombre: { type: 'STRING', description: 'Cédula exacta o nombre completo/parcial del trabajador activo.' },
            fecha: { type: 'STRING', description: 'Fecha YYYY-MM-DD del registro.' },
            novedad: { type: 'STRING', description: 'Nombre exacto de la novedad (ej. "Asistencia", "Descanso", "Ausentismo").' },
            horaLlegada: { type: 'STRING', description: 'Opcional: hora de llegada HH:MM (ej. "07:00") cuando es Asistencia.' },
            observaciones: { type: 'STRING', description: 'Opcional: observación corta.' },
          },
          required: ['identificacionONombre', 'fecha', 'novedad'],
        },
      },
      async execute(args = {}) {
        const acceso =
          (await computarAccesoNomina(accesoIA.usuarioId, 'Activo')) ||
          (await computarAccesoNomina(accesoIA.usuarioId));
        if (!acceso) return { error: 'Sin permiso en Nómina para proponer registros de asistencia.' };

        const fecha = String(args.fecha || '').trim();
        const novedad = String(args.novedad || '').trim();
        const busca = String(args.identificacionONombre || '').trim();

        if (!FECHA_RE.test(fecha)) return { error: 'La fecha debe tener formato YYYY-MM-DD.' };
        if (NOVEDADES_CON_SOPORTE.some((p) => novedad.toLowerCase().includes(p))) {
          return {
            error: `La novedad "${novedad}" exige soporte documental adjunto; debe registrarse directamente en la pantalla de Asistencia.`,
          };
        }

        // Validar novedad en catálogo
        const [novRows] = await pool.execute(
          'SELECT Novedad FROM Config_Asistencia WHERE LOWER(Novedad) = LOWER(?) LIMIT 1',
          [novedad]
        );
        if (!novRows.length) {
          return { error: `La novedad "${novedad}" no existe en Config_Asistencia.` };
        }

        // Ubicar trabajador activo dentro del alcance del usuario
        const where = ["Estado = 'Activo'"];
        const params = [];
        if (!acceso.sinFiltro) {
          const ops = acceso.operacionesFiltro || [];
          if (!ops.length) return { error: 'No tienes operaciones asignadas en Nómina.' };
          where.push(`\`Operación\` IN (${ops.map(() => '?').join(',')})`);
          params.push(...ops);
        }
        where.push('(CAST(`Identificación` AS CHAR) = ? OR LOWER(Trabajador) LIKE LOWER(?))');
        params.push(busca, `%${busca}%`);

        const [trabs] = await pool.execute(
          `SELECT \`Identificación\` AS cedula, Trabajador, \`Operación\` AS operacion, Cargo
           FROM Maestro_Vinculación
           WHERE ${where.join(' AND ')}
           LIMIT 5`,
          params
        );
        if (!trabs.length) {
          return { error: `No encontré un trabajador activo que coincida con "${busca}" dentro de tu alcance.` };
        }
        if (trabs.length > 1) {
          return {
            error: `Hay ${trabs.length} trabajadores que coinciden con "${busca}". Pide al usuario la cédula o el nombre completo exacto.`,
          };
        }

        const t = trabs[0];
        const nombreLimpio = String(t.Trabajador || '').replace(/^\s*\d{5,15}\s*\*\*\s*/, '').trim();
        const hora = args.horaLlegada ? String(args.horaLlegada).trim() : null;
        const obs = args.observaciones ? String(args.observaciones).trim() : '';

        const resumen = [
          `Trabajador: ${nombreLimpio}`,
          `Operación: ${t.operacion}`,
          `Fecha: ${fecha}`,
          `Novedad: ${novRows[0].Novedad}`,
          hora ? `Hora llegada: ${hora}` : null,
          obs ? `Observaciones: ${obs}` : null,
        ].filter(Boolean).join(' · ');

        const propuesta = await crearPropuesta({
          usuarioId: accesoIA.usuarioId,
          rol: accesoIA.rol,
          conversacionId,
          tipo: 'registrar_asistencia',
          titulo: `Registrar ${novRows[0].Novedad} (${fecha})`,
          resumen,
          payload: {
            identificacion: String(t.cedula),
            fecha,
            novedad: novRows[0].Novedad,
            horaLlegada: hora,
            observaciones: obs,
          },
        });

        propuestasCreadas.push(propuesta);
        return {
          ok: true,
          propuestaId: propuesta.id,
          estado: 'PENDIENTE',
          nota: 'Tarjeta preparada. Dile al usuario en 1 o 2 frases que revise la tarjeta y pulse Confirmar para ejecutarla.',
        };
      },
    });
  }

  if (permitirAccionesAsistidas) {
    tools.push({
      modulo: 'acciones',
      declaration: {
        name: 'proponer_ticket_soporte',
        description:
          'PREPARA (sin ejecutar) una tarjeta de confirmación para crear un ticket de soporte en Dynamic_Tickets. NUNCA crea el ticket hasta que el usuario pulse Confirmar en la tarjeta.',
        parameters: {
          type: 'OBJECT',
          properties: {
            modulo: { type: 'STRING', description: 'Módulo del ticket (ej. "Servicios", "Asistencia", "Inventario", "Nómina", "TalentHub", "SST", "Plataforma").' },
            motivo: { type: 'STRING', description: 'Motivo breve del ticket.' },
            operacion: { type: 'STRING', description: 'Opcional: operación relacionada (por defecto la del usuario).' },
            descripcion: { type: 'STRING', description: 'Descripción clara del problema o solicitud.' },
          },
          required: ['modulo', 'descripcion'],
        },
      },
      async execute(args = {}) {
        const modulo = String(args.modulo || '').trim();
        const motivo = String(args.motivo || 'Soporte general').trim();
        const operacion = String(args.operacion || accesoIA.operacion || 'General').trim();
        const descripcion = String(args.descripcion || '').trim();
        if (!modulo || !descripcion) {
          return { error: 'Se requiere módulo y descripción para proponer un ticket.' };
        }
        const resumen = `Módulo: ${modulo} · Motivo: ${motivo} · Operación: ${operacion} · Descripción: ${descripcion.slice(0, 220)}`;
        const propuesta = await crearPropuesta({
          usuarioId: accesoIA.usuarioId,
          rol: accesoIA.rol,
          conversacionId,
          tipo: 'crear_ticket',
          titulo: `Crear Ticket (${modulo})`,
          resumen,
          payload: { modulo, motivo, operacion, descripcion },
        });
        propuestasCreadas.push(propuesta);
        return {
          ok: true,
          propuestaId: propuesta.id,
          estado: 'PENDIENTE',
          nota: 'Tarjeta de ticket preparada. Indica al usuario que revise los datos y pulse Confirmar.',
        };
      },
    });
  }

  return tools;
}

module.exports = { crearHerramientasExtras };
