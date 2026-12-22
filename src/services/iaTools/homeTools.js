'use strict';

const homeService = require('../homeService');

function crearHerramientasHome({ accesoIA, contextoModulos }) {
  return [
    {
      modulo: 'home',
      declaration: {
        name: 'usuario_mi_alcance',
        description:
          'Devuelve el perfil, rol, regional, operación y módulos/secciones que el usuario actual tiene autorizados en el Asistente IA.',
        parameters: {
          type: 'OBJECT',
          properties: {},
        },
      },
      async execute() {
        return {
          usuario: accesoIA.usuarioNombre,
          rol: accesoIA.rol,
          cargo: accesoIA.cargo || null,
          regional: accesoIA.regional || null,
          operacion: accesoIA.operacion || null,
          modulosHabilitadosEnIA: contextoModulos.modulosActivos,
          detalleAlcance: {
            facturacion: contextoModulos.facturacion
              ? {
                  secciones: contextoModulos.facturacion.secciones,
                  alcance: contextoModulos.facturacion.sinFiltro ? 'Nacional' : 'Restringido por regional/operación',
                  totalOperaciones: contextoModulos.facturacion.operacionesFiltro.length,
                }
              : null,
            inventario: contextoModulos.inventario
              ? {
                  secciones: contextoModulos.inventario.secciones,
                  alcance: contextoModulos.inventario.sinFiltro ? 'Nacional' : 'Restringido por regional/operación',
                  totalOperaciones: contextoModulos.inventario.operacionesFiltro.length,
                  categoriasRestringidas: contextoModulos.inventario.filtroCategorias || null,
                }
              : null,
            talenthub: contextoModulos.talenthub
              ? {
                  secciones: contextoModulos.talenthub.secciones,
                  alcance: contextoModulos.talenthub.sinFiltro ? 'Nacional' : 'Restringido por regional/operación',
                  totalOperaciones: contextoModulos.talenthub.operacionesFiltro.length,
                }
              : null,
          },
        };
      },
    },
    {
      modulo: 'home',
      declaration: {
        name: 'home_consultar_politicas_identidad',
        description:
          'Consulta la identidad corporativa de LOG&SER S.A.S. (misión, visión, valores), políticas corporativas, mapa de procesos y documentos normativos publicados en el Home.',
        parameters: {
          type: 'OBJECT',
          properties: {
            tema: {
              type: 'STRING',
              description: 'Opcional: palabra clave para filtrar políticas o documentos (ej. calidad, seguridad, valores, mision).',
            },
          },
        },
      },
      async execute(args = {}) {
        const corp = homeService.obtenerContenidoCorporativo();
        const tema = String(args.tema || '').trim().toLowerCase();
        if (!tema) {
          return {
            identidad: corp.identidad,
            politicas: corp.politicas,
            mapaProcesos: corp.mapaProcesos,
            documentosNormativos: corp.documentosNormativos,
          };
        }
        const filtrar = (arr) =>
          Array.isArray(arr)
            ? arr.filter((item) => JSON.stringify(item).toLowerCase().includes(tema))
            : arr;
        return {
          temaBuscado: tema,
          identidad: corp.identidad,
          politicas: filtrar(corp.politicas),
          mapaProcesos: filtrar(corp.mapaProcesos),
          documentosNormativos: filtrar(corp.documentosNormativos),
        };
      },
    },
    {
      modulo: 'home',
      declaration: {
        name: 'home_consultar_novedades',
        description:
          'Consulta los comunicados, novedades y eventos corporativos activos del Home visibles para el rol del usuario actual.',
        parameters: {
          type: 'OBJECT',
          properties: {
            limite: {
              type: 'INTEGER',
              description: 'Cantidad máxima de novedades a devolver (por defecto 10, máx 20).',
            },
          },
        },
      },
      async execute(args = {}) {
        const lim = Math.min(20, Math.max(1, Number(args.limite) || 10));
        const novedades = await homeService.listarNovedades({ rol: accesoIA.rol });
        return {
          totalVisibles: novedades.length,
          novedades: novedades.slice(0, lim).map((n) => ({
            id: n.id,
            titulo: n.titulo,
            categoria: n.categoria,
            resumen: n.resumen,
            fijada: n.fijada,
            autor: n.autorNombre,
            fecha: n.creadoEn,
            enlaceUrl: n.enlaceUrl || null,
          })),
        };
      },
    },
  ];
}

module.exports = { crearHerramientasHome };
