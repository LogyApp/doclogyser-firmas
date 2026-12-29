'use strict';

const {
  buscarFichas,
  pantallasDesdeMenu,
  validarDestinoNavegacion,
} = require('../iaConocimiento');
const { buscarFragmentosDocumentos } = require('../iaRag');

function crearHerramientasConocimiento({ contextoModulos, habilitarNavegacion = true, habilitarRag = true, accionesNavegacion = [] }) {
  const modulosPermitidos = contextoModulos.modulosVisiblesFichas || ['general', 'home'];
  const tools = [
    {
      modulo: 'conocimiento',
      declaration: {
        name: 'buscar_fichas_conocimiento',
        description:
          'Busca en la base de conocimiento aprobada del ERP (IA_Fichas) guías de pantallas, procesos paso a paso, estados, mensajes de error y reglas de los módulos que el usuario puede ver.',
        parameters: {
          type: 'OBJECT',
          properties: {
            consulta: {
              type: 'STRING',
              description: 'Palabras clave del proceso, pantalla o error a buscar (ej. "proceso de retiro", "legalizacion", "asistencia", "facturacion").',
            },
          },
          required: ['consulta'],
        },
      },
      async execute(args = {}) {
        const consulta = String(args.consulta || '').trim();
        if (!consulta) return { fichas: [] };
        const fichas = await buscarFichas(consulta, modulosPermitidos, 4);
        return {
          totalEncontradas: fichas.length,
          fichas,
        };
      },
    },
  ];

  if (habilitarRag) {
    tools.push({
      modulo: 'normativa',
      declaration: {
        name: 'buscar_documentos_normativos',
        description:
          'Busca en los reglamentos, manuales y políticas corporativas oficiales de LOG&SER indexados desde Cloud Storage (Reglamento Interno de Trabajo RIT 2026, Manual de Convivencia MCL 2026 y Políticas Corporativas). Úsala cuando pregunten por normas laborales internas, faltas, horarios, convivencia, derechos, deberes o políticas. Cita siempre el documento y aclara que es orientación informativa (no asesoría legal).',
        parameters: {
          type: 'OBJECT',
          properties: {
            consulta: {
              type: 'STRING',
              description: 'Palabras clave del tema normativo a consultar (ej. "llegadas tarde", "faltas graves", "comite convivencia", "horario", "permisos").',
            },
          },
          required: ['consulta'],
        },
      },
      async execute(args = {}) {
        const consulta = String(args.consulta || '').trim();
        if (!consulta) return { fragmentos: [] };
        const fragmentos = await buscarFragmentosDocumentos(consulta, 5);
        return {
          totalEncontrados: fragmentos.length,
          fragmentos,
        };
      },
    });
  }

  const pantallas = habilitarNavegacion ? pantallasDesdeMenu(contextoModulos.menuUsuario) : [];
  if (habilitarNavegacion && pantallas.length) {
    tools.push({
      modulo: 'navegacion',
      declaration: {
        name: 'abrir_pantalla_erp',
        description:
          'Prepara un acceso directo validado para abrir una pantalla o pestaña exacta del ERP autorizada para el rol del usuario. Usa únicamente URLs de PANTALLAS DISPONIBLES del contexto.',
        parameters: {
          type: 'OBJECT',
          properties: {
            url: {
              type: 'STRING',
              description: 'URL interna exacta de la pantalla (ej. "/nomina?tab=retiros", "/facturacion?tab=servicios").',
            },
          },
          required: ['url'],
        },
      },
      async execute(args = {}) {
        const destino = validarDestinoNavegacion(args.url, pantallas);
        if (!destino) {
          return {
            ok: false,
            error: 'La pantalla solicitada no está disponible para el rol del usuario en Maestro_Menu.',
          };
        }
        if (!accionesNavegacion.some((a) => a.url === destino.url)) {
          accionesNavegacion.push(destino);
        }
        return {
          ok: true,
          pantalla: destino,
          nota: 'Se mostrará un botón directo al usuario para abrir esta pantalla.',
        };
      },
    });
  }

  return tools;
}

module.exports = { crearHerramientasConocimiento };
