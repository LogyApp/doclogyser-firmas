const express = require('express');
const fs      = require('fs');
const path    = require('path');
const multer  = require('multer');
const pool    = require('../services/db');
const auditoria = require('../services/auditoria');
const { computarAccesoNomina } = require('../services/accesoNomina');
const { seccionesDelRol, accesoSeccion } = require('../services/maestroMenu');
const { obtenerPermisosProduccion } = require('../services/configProduccion');
const { guardarEmpleadoFirma, asegurarFirmaPngActual } = require('../services/firmaSyncService');
const { obtenerFirmaBase64Reciente, subirFirma, subirArchivoCloudDocs } = require('../services/storage');
const {
  obtenerCatalogoNovedades,
  obtenerParametrosAsistencia,
  verificarBloqueoNomina,
  obtenerAreasOperacion,
  buscarTrabajadoresSegmentacion,
  buscarTrabajadoresVinculacion,
  registrarAsistenciaDiaria,
  registrarNovedadPorRango,
  registrarNovedadDia,
  editarRegistroAsistencia, editarAreaRelleno, validarAdjuntosNovedad,
  eliminarRegistroAsistencia,
  eliminarRegistrosAsistenciaLote,
  listarAsistencias,
  obtenerMetricasAsistencia,
  obtenerQuincenaFecha,
} = require('../services/asistenciaService');
const RegistroRapido = require('../services/registroRapidoAsistencia');
const TicketsAsisAdmin = require('../services/ticketsAsistenciaAdminService');
const { agruparOperacionesPorRegional } = require('../services/accesoInventario');
const { obtenerCondicionesRetiro, obtenerCondicionRetiro, puedeGenerarDocumentosRetiro, docTerminacionRequerido, MOTIVO_NO_TOMO_CARGO } = require('../services/configRetiro');
const { notificarRetiro, notificarTomoCargoConfirmado } = require('../services/email');
const { obtenerPermisosActivos } = require('../services/configActivos');
const { marcarNotificado } = require('../services/retiroNotifier');
const { calcularPermisosVinculacion } = require('../services/permisosVinculacion');
const { obtenerPermisosTraslados, rangoFechaTraslado } = require('../services/configTraslados');
const { hoyBogota } = require('../services/trasladoVinculacion');
const { programarRellenoVinculacion, sincronizarRelleno } = require('../services/rellenoAsistencia');
const { obtenerControlQuincena } = require('../services/controlQuincena');
const { generarXlsx, encabezadoCsv, filaCsv, nombreArchivo } = require('../services/exportarReporte');
const { obtenerIndicadoresOperaciones, obtenerEvolucionMensual } = require('../services/reportesNominaService');
const {
  buscarTrabajadorCesantias,
  buscarColaboradoresCesantias,
  obtenerFondosCesantias,
  obtenerCiudadYCiudadesPorOperacion,
  obtenerFirmaPreviaTrabajador,
  obtenerMotivosCesantias,
  listarSolicitudesCesantias,
  crearSolicitudCesantias,
  obtenerDetalleCesantia,
  actualizarEstadoCesantia,
  quitarDocumentoCesantia,
  agregarDocumentoCesantia,
  tramitarSolicitudCesantias,
  eliminarSolicitudCesantias,
  obtenerPermisosUsuarioCesantias,
  registrarFirmaTrabajador,
  generarYGuardarPDFCesantias,
  recordarJuridicaCesantia,
} = require('../services/cesantiasService');

function fechaHoraBogota() {
  const b = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Bogota' }));
  const p = n => String(n).padStart(2, '0');
  return `${b.getFullYear()}-${p(b.getMonth() + 1)}-${p(b.getDate())} ${p(b.getHours())}:${p(b.getMinutes())}:${p(b.getSeconds())}`;
}

const router = express.Router();
const { requerirSesion } = require('../middleware/sesion');
router.use(requerirSesion());
const NOMINA_HTML = path.join(__dirname, '../views/nomina/index.html');
const uploadFotoPerfil = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const ROLES_BIOMETRICO_FALLBACK = ['Nomina', 'Sistema', 'Control', 'Juridica', 'AdmSst', 'LiderSst', 'Asistencial'];

function paginaError(mensaje) {
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Error</title><style>*{box-sizing:border-box}body{font-family:'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif;display:flex;justify-content:center;align-items:center;min-height:100vh;margin:0;background:#f0f0f0}div{background:#fff;padding:2rem;border-radius:8px;text-align:center;box-shadow:0 2px 10px rgba(0,0,0,.15);max-width:400px;width:90%}h2{color:#e74c3c;margin-top:0}p{color:#666;margin:0}</style><link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet"></head><body><div><h2>Error</h2><p>${mensaje}</p></div></body></html>`;
}

// Filtro de búsqueda libre por Trabajador/Regional/Operación (insensible a
// mayúsculas y tildes vía COLLATE utf8mb4_0900_ai_ci) o Identificación (numérica).
function filtroBusqueda(busqueda) {
  if (!busqueda) return null;
  const like = `%${busqueda}%`;
  return {
    cond: `(
      v.\`Trabajador\` COLLATE utf8mb4_0900_ai_ci LIKE ? OR
      v.\`Regional\` COLLATE utf8mb4_0900_ai_ci LIKE ? OR
      v.\`Operación\` COLLATE utf8mb4_0900_ai_ci LIKE ? OR
      v.\`Identificación\` LIKE ? OR
      v.\`Id Vinculación\` COLLATE utf8mb4_0900_ai_ci LIKE ?
    )`,
    params: [like, like, like, like, like],
  };
}

function esOperacionAdministracion(operacion) {
  return String(operacion || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase() === 'administracion';
}

// Subpesta\u00f1a Biom\u00e9trico \u203a Direcciones y Coordenadas: roles de la Secci\u00f3n 'Biometrico_Coordenadas'
// en Maestro_Menu (migraciones/2026-11-18_nomina_menu_biometrico_coordenadas.sql). Si esa secci\u00f3n
// a\u00fan no existe en la tabla, regla anterior: acceso a Biom\u00e9trico y Operaci\u00f3n Administraci\u00f3n.
const SECCION_COORDENADAS = 'Biometrico_Coordenadas';
async function puedeGestionarCoordenadas(usuarioId) {
  const acceso = await computarAccesoNomina(usuarioId, SECCION_COORDENADAS);
  if (acceso) return acceso;
  const [filas] = await pool.execute('SELECT 1 FROM Maestro_Menu WHERE Modulo = ? AND Seccion = ? LIMIT 1', ['nomina', SECCION_COORDENADAS]);
  if (filas.length) return null;
  const accesoBio = await computarAccesoNomina(usuarioId, 'Biometrico');
  return accesoBio && esOperacionAdministracion(accesoBio.operacion) ? accesoBio : null;
}

function normalizarNombreColumna(nombre) {
  return String(nombre || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function citarIdentificador(nombre) {
  return `\`${String(nombre).replace(/`/g, '``')}\``;
}

function resumenAcceso(acceso) {
  if (!acceso) return null;
  return {
    sinFiltro:        acceso.sinFiltro,
    regionalesFiltro: Object.keys(acceso.opsPorRegional).sort(),
    opsPorRegional:   acceso.opsPorRegional,
  };
}

// Regionales/Operaciones para el botón "+ Ticket": une las de todas las pestañas de
// Nómina a las que el usuario tiene acceso (Maestro_Menu). Los accesos de respaldo
// por rol (Biométrico / Cesantías) son sin filtro y no traen operaciones: en ese caso
// se usan todas las operaciones activas, igual que un acceso nacional.
async function opsPorRegionalTicket(accesos) {
  const union = {};
  let sinFiltroSinOps = false;
  accesos.filter(Boolean).forEach(acceso => {
    if (!acceso.opsPorRegional) {
      if (acceso.sinFiltro) sinFiltroSinOps = true;
      return;
    }
    Object.entries(acceso.opsPorRegional).forEach(([reg, ops]) => {
      if (!union[reg]) union[reg] = new Set();
      ops.forEach(op => union[reg].add(op));
    });
  });

  if (sinFiltroSinOps) {
    const [rows] = await pool.execute(
      "SELECT OPERACIÓN, REGIONAL FROM Maestro_Operaciones WHERE REGIONAL != 'INACTIVO' ORDER BY REGIONAL, OPERACIÓN"
    );
    return agruparOperacionesPorRegional(rows);
  }

  const resultado = {};
  Object.keys(union).sort().forEach(reg => { resultado[reg] = Array.from(union[reg]).sort(); });
  return resultado;
}

async function obtenerPerfilNomina(usuarioId) {
  if (!usuarioId) return { error: 'Parámetro usuario requerido', status: 400 };

  const [usuarios] = await pool.execute(
    'SELECT ID, Nombre, Rol, Colaborador FROM Maestro_Usuarios WHERE ID = ? LIMIT 1',
    [usuarioId]
  );
  if (!usuarios.length) return { error: 'Usuario no registrado', status: 403 };

  const user = usuarios[0];
  const menu = await seccionesDelRol('nomina', user.Rol); // Maestro_Menu
  if (!menu.length && !ROLES_BIOMETRICO_FALLBACK.includes(user.Rol)) {
    return { error: 'Usuario no autorizado para Nómina', status: 403 };
  }
  if (!user.Colaborador) return { perfil: null, user };

  const [segmentos] = await pool.execute(
    `SELECT DISTINCT \`Identificación\` AS identificacion
     FROM \`Maestro_Segmentación\`
     WHERE TRIM(Trabajador) = TRIM(?) AND \`Identificación\` IS NOT NULL`,
    [user.Colaborador]
  );
  const identificaciones = [...new Set(segmentos.map(row => String(row.identificacion).trim()).filter(Boolean))];
  if (identificaciones.length > 1) {
    return { error: 'El usuario está relacionado con más de una identificación; contacte a Nómina.', status: 409 };
  }
  if (!identificaciones.length) return { perfil: null, user };

  const [perfiles] = await pool.execute(
    `SELECT Identificacion AS identificacion, nombre, cargo, regional, operacion,
            area, direccion, email, celular, foto_url, firma_url
     FROM Maestro_firma_corporativa
     WHERE Identificacion = ?
     LIMIT 1`,
    [identificaciones[0]]
  );
  return { perfil: perfiles[0] || null, user };
}

router.get('/api/perfil', async (req, res) => {
  try {
    const resultado = await obtenerPerfilNomina(req.query.usuario);
    if (resultado.error) return res.status(resultado.status).json({ error: resultado.error });
    if (!resultado.perfil) return res.status(404).json({ error: 'No se encontró un perfil corporativo relacionado con este usuario.' });
    if (resultado.perfil) resultado.perfil.firma_url = await asegurarFirmaPngActual(resultado.perfil);
    let firmaDigital = null;
    try {
      firmaDigital = await obtenerFirmaBase64Reciente(resultado.perfil.identificacion);
    } catch (err) {
      console.warn('[nomina] No se pudo leer la firma digital reciente:', err.message);
    }
    res.json({ ok: true, perfil: resultado.perfil, firmaDigital });
  } catch (err) {
    console.error('[nomina] GET /api/perfil', err);
    res.status(500).json({ error: 'No se pudo cargar el perfil.' });
  }
});

router.post('/api/perfil', (req, res, next) => {
  uploadFotoPerfil.single('foto')(req, res, err => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'La foto no puede superar 10 MB.' : 'No se pudo recibir la foto.' });
    next();
  });
}, async (req, res) => {
  try {
    const resultado = await obtenerPerfilNomina(req.body.usuario);
    if (resultado.error) return res.status(resultado.status).json({ error: resultado.error });
    if (!resultado.perfil) return res.status(404).json({ error: 'No se encontró un perfil corporativo relacionado con este usuario.' });

    if (req.file && !['image/png', 'image/jpeg', 'image/webp'].includes(req.file.mimetype)) {
      return res.status(400).json({ error: 'La foto debe ser PNG, JPG o WEBP.' });
    }

    const actual = resultado.perfil;
    const nombre = String(req.body.nombre || '').trim();
    if (!nombre) return res.status(400).json({ error: 'El nombre es obligatorio.' });

    const campos = {
      nombre: [nombre, 100],
      cargo: [String(req.body.cargo || '').trim(), 100],
      direccion: [String(req.body.direccion || '').trim(), 255],
      email: [String(req.body.email || '').trim(), 100],
      celular: [String(req.body.celular || '').trim(), 20],
    };
    if (!campos.cargo[0] || !campos.email[0] || !campos.celular[0]) {
      return res.status(400).json({ error: 'Cargo, correo electrónico y celular son obligatorios para generar la firma.' });
    }
    const campoLargo = Object.entries(campos).find(([, [valor, max]]) => valor.length > max);
    if (campoLargo) return res.status(400).json({ error: `${campoLargo[0]} supera el máximo de ${campoLargo[1][1]} caracteres.` });

    let firmaDigital = null;
    if (req.body.firmaDigital) {
      const match = String(req.body.firmaDigital).match(/^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/);
      if (!match) return res.status(400).json({ error: 'La firma digital dibujada no tiene un formato PNG válido.' });
      const firmaBuffer = Buffer.from(match[1], 'base64');
      if (!firmaBuffer.length || firmaBuffer.length > 5 * 1024 * 1024 || firmaBuffer.toString('hex', 0, 8) !== '89504e470d0a1a0a') {
        return res.status(400).json({ error: 'La firma digital debe ser un PNG válido de máximo 5 MB.' });
      }
      await subirFirma(actual.identificacion, firmaBuffer);
      firmaDigital = req.body.firmaDigital;
    } else {
      try {
        firmaDigital = await obtenerFirmaBase64Reciente(actual.identificacion);
      } catch (err) {
        console.warn('[nomina] No se pudo conservar la firma digital reciente:', err.message);
      }
    }

    const guardado = await guardarEmpleadoFirma({
      identificacion: actual.identificacion,
      nombre: campos.nombre[0],
      cargo: campos.cargo[0],
      regional: actual.regional,
      operacion: actual.operacion,
      area: actual.area,
      direccion: campos.direccion[0],
      email: campos.email[0],
      celular: campos.celular[0],
      foto_url: actual.foto_url,
      usuario: resultado.user.ID,
    }, req.file, true, resultado.user.ID);

    res.json({ ok: true, perfil: {
      ...actual,
      ...Object.fromEntries(Object.entries(campos).map(([k, [v]]) => [k, v])),
      foto_url: guardado.foto_url,
      firma_url: guardado.firma_url || actual.firma_url,
      firma_generada: Boolean(guardado.firma_url),
    }, firmaDigital });
  } catch (err) {
    console.error('[nomina] POST /api/perfil', err);
    res.status(500).json({ error: err.code === 'EMPLEADO_RETIRADO' ? err.message : 'No se pudieron guardar los cambios del perfil.' });
  }
});

// Permisos de acciones de Traslados (Validar/Revisar/Anular/No Firma, plantilla,
// vista previa): Config_Parametros, Seccion 'Traslados' — ver configTraslados.js.
// Quién ve la pestaña lo define Maestro_Menu vía computarAccesoNomina.

// ── GET / ────────────────────────────────────────────────────────────────
router.get('/', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).send(paginaError('Parámetro ?usuario requerido'));

    // Cada pestaña (Retiro/Activo/Bloqueo_datos) tiene su propio Acceso en Maestro_Menu.
    // Secuencial (no Promise.all) para no abrir varias conexiones nuevas a la vez
    // contra Cloud SQL en la carga inicial de la página.
    const accesoRetiro = await computarAccesoNomina(usuario, 'Retiro');
    const accesoActivo = await computarAccesoNomina(usuario, 'Activo');
    const permisosActivos = accesoActivo ? await obtenerPermisosActivos(accesoActivo.rol) : null;
    const accesoBloqueo = await computarAccesoNomina(usuario, 'Bloqueo_datos');
    let accesoBiometrico = await computarAccesoNomina(usuario, 'Biometrico');
    // Sección 'Biometrico_Coordenadas' en Maestro_Menu (ver puedeGestionarCoordenadas)
    const puedeEditarCoordenadas = !!accesoBiometrico && !!(await puedeGestionarCoordenadas(usuario));

    // Respaldo de roles autorizados para biométrico si no está configurado en DB
    if (!accesoBiometrico) {
      const [uRows] = await pool.execute('SELECT Rol FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [usuario]);
      if (uRows.length && ['Nomina', 'Sistema', 'Control', 'Juridica', 'AdmSst', 'LiderSst', 'Asistencial'].includes(uRows[0].Rol)) {
        accesoBiometrico = { sinFiltro: true, rol: uRows[0].Rol };
      }
    }

    const accesoTraslados = await computarAccesoNomina(usuario, 'Traslados');
    const permisosTraslados = accesoTraslados ? await obtenerPermisosTraslados(accesoTraslados.rol) : null;
    let accesoCesantias = await computarAccesoNomina(usuario, 'Cesantias');
    if (!accesoCesantias) {
      const [uRows] = await pool.execute('SELECT Rol FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [usuario]);
      if (uRows.length && ['Nomina', 'Sistema', 'Control', 'Juridica', 'AdmSst', 'LiderSst', 'Asistencial', 'Contratación'].includes(uRows[0].Rol)) {
        accesoCesantias = { sinFiltro: true, rol: uRows[0].Rol };
      }
    }

    // Producción (destajo): pestaña y subpestañas por Maestro_Menu; acciones por Config_Parametros
    const accesoProduccion = await computarAccesoNomina(usuario, 'Produccion');
    const accesoProdAreas = await computarAccesoNomina(usuario, 'Produccion_Areas');
    const accesoProdTarifas = await computarAccesoNomina(usuario, 'Produccion_Tarifas');
    const accesoProd = accesoProduccion || accesoProdAreas || accesoProdTarifas;

    // Asistencia y Novedades: permisos vía Maestro_Menu (Modulo 'nomina', Seccion 'Asistencia')
    const accesoAsistencia = await computarAccesoNomina(usuario, 'Asistencia');
    // Quincena Excel: quincena que trae el Excel de nómina por operación (Maestro_Visual_Excel)
    const accesoQuincenaExcel = await computarAccesoNomina(usuario, 'Quincena_Excel');
    const paramsAsistencia = accesoAsistencia ? await obtenerParametrosAsistencia() : null;
    // Informes Disciplinarios (public/js/nomina-informes-disciplinarios.js, API en src/routes/informesDisciplinarios.js)
    const accesoInformes = await computarAccesoNomina(usuario, 'InformesDisciplinarios');
    const accesoDescuentoNomina = await computarAccesoNomina(usuario, 'DescuentoNomina');
    // Reportes e Indicadores de Operaciones (Rotación, Oportunidad de aviso, Deserción temprana)
    const accesoReportes = await computarAccesoNomina(usuario, 'Reportes');

    if (!accesoRetiro && !accesoActivo && !accesoBloqueo && !accesoBiometrico && !accesoTraslados && !accesoCesantias && !accesoProd && !accesoAsistencia && !accesoQuincenaExcel && !accesoInformes && !accesoReportes) {
      return res.status(403).send(paginaError('Usuario no autorizado'));
    }

    const base = accesoRetiro || accesoActivo || accesoBloqueo || accesoBiometrico || accesoTraslados || accesoCesantias || accesoProd || accesoAsistencia || accesoQuincenaExcel || accesoInformes || accesoReportes;
    const puedeGenerarDocs = await puedeGenerarDocumentosRetiro(base.rol, base.regional);
    const isSstOnly = ['AdmSst', 'LiderSst'].includes(base.rol);

    let permisosCesantias = {
      puedeValidar: false,
      puedeAprobar: false,
      puedeRechazar: false,
      puedeAnular: false,
      puedeEliminar: false,
      puedeTramitar: false,
      puedeDevolver: false,
      puedeCorregirDevueltos: false,
      maxSoporteMB: 15,
      operacionesSinValidacion: ['administracion'],
    };
    if (accesoCesantias) {
      try {
        permisosCesantias = await obtenerPermisosUsuarioCesantias(base.rol);
      } catch (ePerm) {
        console.warn('[nomina GET /] Error obteniendo permisos de cesantías:', ePerm.message);
      }
    }

    const opsTicket = await opsPorRegionalTicket([
      accesoRetiro, accesoActivo, accesoBloqueo, accesoBiometrico, accesoTraslados, accesoCesantias, accesoProd, accesoAsistencia, accesoQuincenaExcel
    ]);

    // Botón "Sociodemografica" en la Ficha y en la ventana de Retiro: solo para roles con la
    // Sección Sociodemografica del módulo talenthub en Maestro_Menu.
    const puedeVerSociodemografica = Boolean(await accesoSeccion('talenthub', base.rol, 'Sociodemografica').catch(() => null));

    const template = fs.readFileSync(NOMINA_HTML, 'utf8');
    const config = JSON.stringify({
      usuario,
      usuarioNombre: base.usuarioNombre,
      rol:           base.rol,
      puedeGenerarDocs,
      puedeVerSociodemografica,
      isSstOnly,
      ticket: {
        opsPorRegional:   opsTicket,
        regionalesFiltro: Object.keys(opsTicket),
      },
      tabs: {
        retiro: resumenAcceso(accesoRetiro),
        activo: accesoActivo ? { ...resumenAcceso(accesoActivo), ...permisosActivos } : null,
        bloqueo: resumenAcceso(accesoBloqueo),
        biometrico: accesoBiometrico ? { sinFiltro: accesoBiometrico.sinFiltro, isSstOnly, puedeEditarCoordenadas } : null,
        incapacidades: Boolean(accesoBiometrico),
        traslados: accesoTraslados ? {
          puedeValidar:         permisosTraslados.puedeValidar,
          puedeEditarPlantilla: permisosTraslados.puedeEditarPlantilla,
          puedePrevisualizar:   permisosTraslados.puedePrevisualizar,
          puedeRegenerar:       permisosTraslados.puedeRegenerar,
          puedeEditar:          permisosTraslados.puedeEditar,
          horasEnlace:          permisosTraslados.horasEnlace,
          anotacionNoFirma:     permisosTraslados.anotacionNoFirma,
          rangoFecha:           rangoFechaTraslado(permisosTraslados.params, hoyBogota(), accesoTraslados.rol),
          sinFiltro:            accesoTraslados.sinFiltro,
          operacionesFiltro:    accesoTraslados.operacionesFiltro,
          opsPorRegional:       accesoTraslados.opsPorRegional,
        } : null,
        cesantias: accesoCesantias ? {
          sinFiltro:                accesoCesantias.sinFiltro,
          rol:                      base.rol,
          puedeValidar:             permisosCesantias.puedeValidar,
          puedeAprobar:             permisosCesantias.puedeAprobar,
          puedeRechazar:            permisosCesantias.puedeRechazar,
          puedeAnular:              permisosCesantias.puedeAnular,
          puedeEliminar:            permisosCesantias.puedeEliminar,
          puedeTramitar:            permisosCesantias.puedeTramitar,
          puedeDevolver:            permisosCesantias.puedeDevolver,
          puedeCorregirDevueltos:   permisosCesantias.puedeCorregirDevueltos,
          maxSoporteMB:             permisosCesantias.maxSoporteMB,
          operacionesSinValidacion: permisosCesantias.operacionesSinValidacion || [],
          operacionesFiltro:        accesoCesantias.operacionesFiltro || [],
          opsPorRegional:           accesoCesantias.opsPorRegional || {},
        } : null,
        produccion: accesoProd ? {
          registros: Boolean(accesoProduccion),
          areas: Boolean(accesoProdAreas),
          tarifas: Boolean(accesoProdTarifas),
          opsPorRegional: accesoProd.opsPorRegional || {},
          ...(await obtenerPermisosProduccion(base.rol)),
        } : null,
        quincenaexcel: accesoQuincenaExcel ? { sinFiltro: accesoQuincenaExcel.sinFiltro } : null,
        informesdisciplinarios: accesoInformes ? { habilitado: true } : null,
        descuentonomina: accesoDescuentoNomina ? { habilitado: true } : null,
        reportes: (accesoReportes || accesoRetiro || accesoActivo) ? { sinFiltro: !!(accesoReportes?.sinFiltro || accesoRetiro?.sinFiltro || accesoActivo?.sinFiltro) } : null,
        asistencia: accesoAsistencia ? {
          sinFiltro: accesoAsistencia.sinFiltro,
          operacionesFiltro: accesoAsistencia.operacionesFiltro || [],
          opsPorRegional: accesoAsistencia.opsPorRegional || {},
          todasOpsPorRegional: await (async () => {
            const [tOps] = await pool.execute("SELECT OPERACIÓN, REGIONAL FROM Maestro_Operaciones WHERE REGIONAL != 'INACTIVO' ORDER BY REGIONAL, OPERACIÓN");
            return agruparOperacionesPorRegional(tOps);
          })(),
          regionalesFiltro: Object.keys(accesoAsistencia.opsPorRegional || {}).sort((a, b) => a.localeCompare(b, 'es')),
          regional: accesoAsistencia.regional || '',
          operacion: accesoAsistencia.operacion || '',
          seccionAcceso: accesoAsistencia.seccionAcceso || {},
          rol: accesoAsistencia.rol || base.rol,
          quincenaActual: await obtenerQuincenaFecha(new Date().toLocaleDateString('en-CA')),
          puedeEditarTodosEstados: paramsAsistencia?.rolesEditarEliminarTodosEstados?.map(r => r.toLowerCase().trim()).includes(((accesoAsistencia.rol || base.rol) || '').toLowerCase().trim()) || false,
          puedeEditarYellow: paramsAsistencia?.rolesEditarEliminarYellow?.map(r => r.toLowerCase().trim()).includes(((accesoAsistencia.rol || base.rol) || '').toLowerCase().trim()) || false,
          puedeEditarHorarioTodosEstados: (paramsAsistencia?.rolesEditarHorarioTodosEstados || paramsAsistencia?.rolesEditarEliminarTodosEstados || ['Sistema', 'Nomina']).map(r => r.toLowerCase().trim()).includes(((accesoAsistencia.rol || base.rol) || '').toLowerCase().trim()) || false,
          puedeEditarHorarioYellow: (paramsAsistencia?.rolesEditarHorarioYellow || paramsAsistencia?.rolesEditarEliminarYellow || ['Auxiliar', 'AuxInv', 'AuxiliarR', 'AuxiliarRSst', 'Coordinador', 'CoordinadorR', 'subgerente']).map(r => r.toLowerCase().trim()).includes(((accesoAsistencia.rol || base.rol) || '').toLowerCase().trim()) || false,
          puedeRegistrarRetirados: paramsAsistencia?.rolesRegistrarRetirados?.map(r => r.toLowerCase().trim()).includes(((accesoAsistencia.rol || base.rol) || '').toLowerCase().trim()) || false,
          puedeRegistrarDiasFuturos: paramsAsistencia?.rolesRegistrarDiasFuturos?.map(r => r.toLowerCase().trim()).includes(((accesoAsistencia.rol || base.rol) || '').toLowerCase().trim()) || false,
          puedeVerNovedadesSistema: paramsAsistencia?.rolesVerNovedadesSistema?.map(r => r.toLowerCase().trim()).includes(((accesoAsistencia.rol || base.rol) || '').toLowerCase().trim()) || false,
          puedeExcluirCargos: paramsAsistencia?.rolesExencionCargosAsistencia?.map(r => r.toLowerCase().trim()).includes(((accesoAsistencia.rol || base.rol) || '').toLowerCase().trim()) || false,
          puedeApoyoCualquierOperacion: paramsAsistencia?.rolesApoyoCualquierOperacion?.map(r => r.toLowerCase().trim()).includes(((accesoAsistencia.rol || base.rol) || '').toLowerCase().trim()) || false,
          puedeRegistroRapido: (paramsAsistencia?.rolesRegistroRapido || ['Sistema']).map(r => r.toLowerCase().trim()).includes(((accesoAsistencia.rol || base.rol) || '').toLowerCase().trim()),
          puedeGestionarTicketsAdmin: TicketsAsisAdmin.puedeGestionarTicketsAdmin(accesoAsistencia.rol || base.rol, paramsAsistencia || {}),
          ...(paramsAsistencia || {}),
        } : null,
      },
    }).replace(/<\/script>/gi, '<\\/script>');

    res.send(template.replace('__CONFIG__', config).replace(/__USER__/g, encodeURIComponent(usuario)));
  } catch (err) {
    console.error('[nomina GET /]', err);
    res.status(500).send(paginaError('Error interno del servidor'));
  }
});

// ── GET /api/reportes/indicadores-operaciones ────────────────────────────
// Indicadores de rotación, tiempo de aviso, deserción temprana (<60d) y motivos
router.get('/api/reportes/indicadores-operaciones', async (req, res) => {
  try {
    const { usuario, fechaDesde, fechaHasta } = req.query;
    if (!usuario) return res.status(400).json({ ok: false, error: 'usuario requerido' });

    let acceso = await computarAccesoNomina(usuario, 'Reportes');
    if (!acceso) {
      acceso = (await computarAccesoNomina(usuario, 'Retiro')) || (await computarAccesoNomina(usuario, 'Activo'));
    }
    if (!acceso) return res.status(403).json({ ok: false, error: 'Usuario no autorizado' });

    const hoy = new Date();
    const primerDiaMes = new Date(hoy.getFullYear(), hoy.getMonth(), 1).toLocaleDateString('en-CA');
    const desde = fechaDesde || primerDiaMes;
    const hasta = fechaHasta || hoy.toLocaleDateString('en-CA');

    const data = await obtenerIndicadoresOperaciones({
      fechaDesde: desde,
      fechaHasta: hasta,
      acceso
    });

    res.json({ ok: true, ...data });
  } catch (err) {
    console.error('[nomina/api/reportes/indicadores-operaciones] Error:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ── GET /api/reportes/evolucion-mensual ───────────────────────────────────
// Evolución mensual (1-12) de planta, ingresos, retiros y retiros <60d
router.get('/api/reportes/evolucion-mensual', async (req, res) => {
  try {
    const { usuario, anio, regional, operacion } = req.query;
    if (!usuario) return res.status(400).json({ ok: false, error: 'usuario requerido' });

    let acceso = await computarAccesoNomina(usuario, 'Reportes');
    if (!acceso) {
      acceso = (await computarAccesoNomina(usuario, 'Retiro')) || (await computarAccesoNomina(usuario, 'Activo'));
    }
    if (!acceso) return res.status(403).json({ ok: false, error: 'Usuario no autorizado' });

    const data = await obtenerEvolucionMensual({
      anio: parseInt(anio, 10) || new Date().getFullYear(),
      regional: regional || null,
      operacion: operacion || null,
      acceso
    });

    res.json({ ok: true, ...data });
  } catch (err) {
    console.error('[nomina/api/reportes/evolucion-mensual] Error:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ── GET /api/retiros ─────────────────────────────────────────────────────
router.get('/api/retiros', async (req, res) => {
  try {
    const { usuario, regional, operacion, busqueda } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoNomina(usuario, 'Retiro');
    if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado' });

    const securityConds  = ["v.Estado = 'Retirado'"];
    const securityParams = [];

    if (!acceso.sinFiltro) {
      if (!acceso.operacionesFiltro.length) {
        return res.json({ results: [], counts: { regionales: {}, operaciones: {} } });
      }
      const ph = acceso.operacionesFiltro.map(() => '?').join(',');
      securityConds.push(`v.\`Operación\` IN (${ph})`);
      securityParams.push(...acceso.operacionesFiltro);
    }

    const fReg = regional  ? { cond: 'v.`Regional` = ?',  param: regional }  : null;
    const fOp  = operacion ? { cond: 'v.`Operación` = ?', param: operacion } : null;
    const fBus = filtroBusqueda(busqueda);

    const buildWhere = (filtersList) => {
      const c = [...securityConds];
      const p = [...securityParams];
      filtersList.forEach(f => { if (f) { c.push(f.cond); p.push(...(f.params || [f.param])); } });
      return { where: c.length ? `WHERE ${c.join(' AND ')}` : '', params: p };
    };

    const listFilter = buildWhere([fReg, fOp, fBus]);
    const listQuery = `
      SELECT
        v.\`Id Vinculación\`     AS IdVinculacion,
        v.\`Identificación\`     AS Identificacion,
        v.\`Regional\`           AS Regional,
        v.\`Operación\`          AS Operacion,
        v.\`Trabajador\`         AS Trabajador,
        v.\`Cargo\`              AS Cargo,
        DATE_FORMAT(v.\`Fecha de Ingreso\`, '%Y-%m-%d') AS FechaIngreso,
        DATE_FORMAT(v.\`Fecha de Retiro\`, '%Y-%m-%d') AS FechaRetiro,
        v.\`Motivo del Retiro\`  AS MotivoRetiro,
        v.\`Archivo Vinculación\` AS TipoRenuncia,
        v.ar_ciudad_regional     AS ArCiudadRegional,
        v.\`Fecha Legalización Retiro\` AS FechaLegalizacion,
        v.token_firma_ct         AS TokenFirmaCt,
        v.comunicacion_retiro_en AS ComunicadoEn,
        v.\`Usuario\`            AS Usuario,
        v.\`Fecha Actualización\` AS FechaActualizacion
      FROM \`Maestro_Vinculación\` v
      ${listFilter.where}
      ORDER BY v.\`Fecha de Retiro\` DESC, v.\`Fecha de Ingreso\` DESC, v.\`Id Vinculación\` DESC
      LIMIT 500
    `;

    // Conteos dinámicos por Regional/Operación (excluyendo su propia dimensión del filtro)
    const cReg = buildWhere([fOp, fBus]);
    const cOp  = buildWhere([fReg, fBus]);

    const [[results], [regRows], [opRows]] = await Promise.all([
      pool.execute(listQuery, listFilter.params),
      pool.execute(`SELECT v.\`Regional\` AS Regional, COUNT(*) as total FROM \`Maestro_Vinculación\` v ${cReg.where} GROUP BY v.\`Regional\``, cReg.params),
      pool.execute(`SELECT v.\`Operación\` AS Operacion, COUNT(*) as total FROM \`Maestro_Vinculación\` v ${cOp.where} GROUP BY v.\`Operación\``, cOp.params),
    ]);

    // ¿Ya tiene documentos de firma generados? (misma condición que "firmaConfirmada" en gestionar-retiro)
    const condiciones = await obtenerCondicionesRetiro();
    const ids = results.map(r => r.IdVinculacion);
    const pzConFirma = new Set();
    if (ids.length) {
      const ph = ids.map(() => '?').join(',');
      const [pzRows] = await pool.execute(
        `SELECT id_vinculacion FROM Maestro_pazysalvo WHERE id_vinculacion IN (${ph}) AND firma_responsable_url IS NOT NULL`,
        ids
      );
      pzRows.forEach(r => pzConFirma.add(r.id_vinculacion));
    }

    // "Legalización" replica la lógica de Vista_retiros_pendientes (Maestro_docTrabajador),
    // pero sin la fecha de corte fija de esa vista: un retiro está "legalizado" cuando ya
    // tiene el documento de terminación/renuncia requerido (ninguno si es Renuncia Verbal) +
    // Certificado (57) + Examen de egreso (58) válidos (Validación distinta de 'ERROR'), o
    // cuando existe un "Documento de Retiro" (47) que cierra el caso manualmente.
    const fechaEpisodio = value => value instanceof Date
      ? value.toISOString().slice(0, 10)
      : String(value || '').slice(0, 10);
    const episodios = [...new Map(results.map(r => {
      const fechaIngreso = fechaEpisodio(r.FechaIngreso);
      return [`${String(r.Identificacion)}|${fechaIngreso}`, { identificacion: String(r.Identificacion), fechaIngreso }];
    })).values()].filter(r => r.fechaIngreso);
    const docsMap = new Map(); // Identificación + FechaIngreso -> Set(TipoDocumento)
    if (episodios.length) {
      const condicionesEpisodios = episodios.map(() => '(Identificación = ? AND DATE(Fecha_Ingreso) = ?)').join(' OR ');
      const paramsEpisodios = episodios.flatMap(r => [r.identificacion, r.fechaIngreso]);
      const [docRows] = await pool.execute(
        `SELECT Identificación, DATE_FORMAT(Fecha_Ingreso, '%Y-%m-%d') AS FechaIngreso, TipoDocumento FROM Maestro_docTrabajador
         WHERE (${condicionesEpisodios}) AND TipoDocumento IN ('47','55','75','76','77','57','58','100')
           AND (Validación IS NULL OR Validación <> 'ERROR')`,
        paramsEpisodios
      );
      docRows.forEach(r => {
        const key = `${String(r.Identificación)}|${fechaEpisodio(r.FechaIngreso)}`;
        if (!docsMap.has(key)) docsMap.set(key, new Set());
        docsMap.get(key).add(String(r.TipoDocumento));
      });
    }

    const resultsFinal = results.map(r => {
      const condicion = condiciones[r.MotivoRetiro];
      const terminaProceso = !!condicion?.TerminaProceso;
      const tieneDocsGenerados = !!(terminaProceso || r.ArCiudadRegional || r.TokenFirmaCt || pzConFirma.has(r.IdVinculacion));

      const docsKey = `${String(r.Identificacion)}|${fechaEpisodio(r.FechaIngreso)}`;
      const docsSet = docsMap.get(docsKey) || new Set();
      const tieneDoc47 = docsSet.has('47');
      const requerido = docTerminacionRequerido(r.MotivoRetiro, condicion, r.TipoRenuncia);
      // Documentación enviada sin firma del trabajador: también exige la constancia de comunicación (100)
      const tieneLos3Docs = (requerido === null || docsSet.has(requerido)) && docsSet.has('57') && docsSet.has('58')
        && (!r.ComunicadoEn || docsSet.has('100'));
      const datosRetiroCompletos = !!fechaEpisodio(r.FechaRetiro) && !!String(r.MotivoRetiro || '').trim();
      const mismaFechaIngresoRetiro = fechaEpisodio(r.FechaIngreso)
        && fechaEpisodio(r.FechaRetiro)
        && fechaEpisodio(r.FechaIngreso) === fechaEpisodio(r.FechaRetiro);

      const pendiente = !datosRetiroCompletos || (!terminaProceso && !mismaFechaIngresoRetiro && !tieneDoc47 && !tieneLos3Docs);
      const estadoLegalizacion = !pendiente ? 'legalizado' : (r.FechaLegalizacion ? 'en_proceso' : 'no_iniciado');

      return {
        IdVinculacion:      r.IdVinculacion,
        Identificacion:     r.Identificacion,
        Regional:           r.Regional,
        Operacion:          r.Operacion,
        Trabajador:         r.Trabajador,
        Cargo:              r.Cargo,
        FechaIngreso:       r.FechaIngreso,
        FechaRetiro:        r.FechaRetiro,
        Usuario:            r.Usuario,
        FechaActualizacion: r.FechaActualizacion,
        tieneDocsGenerados,
        estadoLegalizacion,
      };
    });

    const regCounts = {};
    regRows.forEach(r => { if (r.Regional !== null) regCounts[r.Regional] = Number(r.total); });
    const opCounts = {};
    opRows.forEach(r => { if (r.Operacion !== null) opCounts[r.Operacion] = Number(r.total); });

    res.json({
      results: resultsFinal,
      counts: { regionales: regCounts, operaciones: opCounts },
    });
  } catch (err) {
    console.error('[nomina] GET /api/retiros', err);
    res.status(500).json({ error: err.message });
  }
});

// ── Activos: filtros compartidos (tabla y descarga) ────────────────────────
// Seguridad: solo las operaciones que el usuario ve según Maestro_Menu
// (Sección 'Activo'). Filtros: los mismos que aplica en pantalla.
function construirFiltrosActivos(acceso, { regional, operacion, area, busqueda }) {
  const securityConds  = ["v.Estado = 'Activo'"];
  const securityParams = [];
  if (!acceso.sinFiltro) {
    if (!acceso.operacionesFiltro.length) return null; // sin operaciones → sin datos
    const ph = acceso.operacionesFiltro.map(() => '?').join(',');
    securityConds.push(`v.\`Operación\` IN (${ph})`);
    securityParams.push(...acceso.operacionesFiltro);
  }
  const fReg = regional  ? { cond: 'v.`Regional` = ?',  param: regional }  : null;
  const fOp  = operacion ? { cond: 'v.`Operación` = ?', param: operacion } : null;
  let fArea = null;
  if (area === 'sin_area') {
    fArea = { cond: '(v.`Area` IS NULL OR v.`Area` = 0)', params: [] };
  } else if (area) {
    fArea = { cond: 'v.`Area` = ?', param: parseInt(area, 10) || area };
  }
  const fBus = filtroBusqueda(busqueda);
  const buildWhere = (filtersList) => {
    const c = [...securityConds];
    const p = [...securityParams];
    filtersList.forEach(f => { if (f) { c.push(f.cond); p.push(...(f.params || [f.param])); } });
    return { where: c.length ? `WHERE ${c.join(' AND ')}` : '', params: p };
  };
  return { fReg, fOp, fArea, fBus, buildWhere, todos: buildWhere([fReg, fOp, fArea, fBus]) };
}

// Límites del reporte (Config_Parametros, nomina / Activos, Condición 'Filas').
// Sin la fila → valores por defecto.
const LIMITES_REPORTE_ACTIVOS_DEFECTO = { excel: 10000, csv: 100000 };
const CONCEPTO_LIMITE_EXCEL_ACTIVOS = 'Límite de filas reporte Excel - Activos';
const CONCEPTO_LIMITE_CSV_ACTIVOS   = 'Límite de filas reporte CSV - Activos';
// Lee los límites de filas de un reporte de Nómina (Config_Parametros, Modulo 'nomina').
async function obtenerLimitesReporte(seccion, conceptoExcel, conceptoCsv) {
  const limites = { ...LIMITES_REPORTE_ACTIVOS_DEFECTO };
  try {
    const [rows] = await pool.execute(
      "SELECT Concepto, Parametro FROM Config_Parametros WHERE Modulo = 'nomina' AND Seccion = ? AND Concepto IN (?, ?)",
      [seccion, conceptoExcel, conceptoCsv]
    );
    rows.forEach(r => {
      const n = parseInt(r.Parametro, 10);
      if (!(n > 0)) return;
      if (r.Concepto === conceptoExcel) limites.excel = n;
      if (r.Concepto === conceptoCsv) limites.csv = n;
    });
  } catch (err) {
    console.error(`[nomina] No se pudieron leer los límites del reporte de ${seccion}:`, err.message);
  }
  return limites;
}

function obtenerLimitesReporteActivos() {
  return obtenerLimitesReporte('Activos', CONCEPTO_LIMITE_EXCEL_ACTIVOS, CONCEPTO_LIMITE_CSV_ACTIVOS);
}

// Filtro del reporte: alcance del usuario (Maestro_Menu, nomina / Activo)
// + modo 'todo' | 'regional' (regional) | 'operacion' (operacion).
// Devuelve { where, params, etiqueta } o { error } o null (sin operaciones).
function construirFiltroReporteActivos(acceso, query) {
  const modo = String(query.modo || 'todo').toLowerCase();
  const base = construirFiltrosActivos(acceso, {});
  if (!base) return null;
  const conds = [base.todos.where.replace(/^WHERE /, '')];
  const params = [...base.todos.params];
  let etiqueta = 'Todo';
  if (modo === 'regional') {
    const regional = String(query.regional || '').trim();
    if (!regional) return { error: 'Seleccione una regional.' };
    conds.push('v.`Regional` = ?'); params.push(regional);
    etiqueta = regional;
  } else if (modo === 'operacion') {
    const operacion = String(query.operacion || '').trim();
    if (!operacion) return { error: 'Seleccione una operación.' };
    conds.push('v.`Operación` = ?'); params.push(operacion);
    etiqueta = operacion;
  } else if (modo !== 'todo') {
    return { error: 'Opción de reporte inválida.' };
  }
  return { where: `WHERE ${conds.join(' AND ')}`, params, etiqueta: etiqueta.replace(/[^\w\-ÁÉÍÓÚáéíóúÑñ ]+/g, '').trim().replace(/\s+/g, '_') || 'Reporte' };
}

async function contarFilasReporte(filtro) {
  const [[row]] = await pool.execute(`SELECT COUNT(*) AS total FROM \`Maestro_Vinculación\` v ${filtro.where}`, filtro.params);
  return Number(row.total || 0);
}

// Envía un reporte: Excel (en memoria) o CSV (fila por fila, sin cargar todo
// el resultado en memoria; se detiene si el usuario cancela la descarga).
async function enviarReporte(req, res, { formato, sql, params, columnas, hoja, archivo, prepararFila }) {
  const disposicion = `attachment; filename="${encodeURIComponent(archivo)}"; filename*=UTF-8''${encodeURIComponent(archivo)}`;
  if (formato === 'xlsx') {
    const [rows] = await pool.execute(sql, params);
    const buffer = generarXlsx({ hoja, columnas, filas: rows.map(prepararFila) });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', disposicion);
    return res.send(buffer);
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', disposicion);
  res.write(encabezadoCsv(columnas));
  const stream = pool.pool.query(sql, params).stream({ highWaterMark: 500 });
  let cancelado = false;
  req.on('close', () => { if (!res.writableEnded) { cancelado = true; stream.destroy(); } });
  stream.on('data', fila => {
    if (!res.write(filaCsv(columnas, prepararFila(fila)))) {
      stream.pause();
      res.once('drain', () => stream.resume());
    }
  });
  stream.on('end', () => res.end());
  stream.on('error', err => {
    if (!cancelado) console.error(`[nomina] Error generando CSV de ${hoja}:`, err.message);
    res.end();
  });
}

// Columnas del reporte de Activos
const COLUMNAS_REPORTE_ACTIVOS = [
  { titulo: 'Identificación',      campo: 'Identificacion',     tipo: 'numero', ancho: 16 },
  { titulo: 'Trabajador',          campo: 'Trabajador',         tipo: 'texto',  ancho: 38 },
  { titulo: 'Área',                campo: 'Area',               tipo: 'texto',  ancho: 24 },
  { titulo: 'Cargo',               campo: 'Cargo',              tipo: 'texto',  ancho: 32 },
  { titulo: 'Regional',            campo: 'Regional',           tipo: 'texto',  ancho: 16 },
  { titulo: 'Operación',           campo: 'Operacion',          tipo: 'texto',  ancho: 24 },
  { titulo: 'Fecha de Ingreso',    campo: 'FechaIngreso',       tipo: 'fecha',  ancho: 15 },
  { titulo: 'Usuario',             campo: 'Usuario',            tipo: 'texto',  ancho: 24 },
  { titulo: 'Fecha Actualización', campo: 'FechaActualizacion', tipo: 'fechaHora', ancho: 19 },
  { titulo: 'Id Vinculación',      campo: 'IdVinculacion',      tipo: 'texto',  ancho: 38 },
];

const SELECT_REPORTE_ACTIVOS = `
  SELECT
    v.\`Identificación\`      AS Identificacion,
    v.\`Trabajador\`          AS Trabajador,
    ca.AREA                 AS Area,
    v.\`Cargo\`               AS Cargo,
    v.\`Regional\`            AS Regional,
    v.\`Operación\`           AS Operacion,
    v.\`Fecha de Ingreso\`    AS FechaIngreso,
    v.\`Usuario\`             AS Usuario,
    v.\`Fecha Actualización\` AS FechaActualizacion,
    v.\`Id Vinculación\`      AS IdVinculacion
  FROM \`Maestro_Vinculación\` v
  LEFT JOIN \`Config_Area\` ca ON ca.ID = v.\`Area\``;

// "Identificación ** NOMBRE" → "NOMBRE"
function nombreSinIdentificacion(trabajador) {
  const partes = String(trabajador || '').split(' ** ');
  return (partes.length > 1 ? partes[1] : trabajador || '').trim();
}

// ── GET /api/activos ─────────────────────────────────────────────────────
router.get('/api/activos', async (req, res) => {
  try {
    const { usuario, regional, operacion, area, busqueda } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoNomina(usuario, 'Activo');
    if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado' });

    const filtros = construirFiltrosActivos(acceso, { regional, operacion, area, busqueda });
    if (!filtros) {
      return res.json({ results: [], counts: { regionales: {}, operaciones: {}, areas: {} }, total: 0 });
    }
    const { fReg, fOp, fArea, fBus, buildWhere, todos: listFilter } = filtros;

    const listQuery = `
      SELECT
        v.\`Id Vinculación\`     AS IdVinculacion,
        v.\`Identificación\`     AS Identificacion,
        v.\`Regional\`           AS Regional,
        v.\`Operación\`          AS Operacion,
        v.\`Trabajador\`         AS Trabajador,
        v.\`Area\`               AS AreaId,
        ca.AREA                AS Area,
        v.\`Cargo\`              AS Cargo,
        v.\`Fecha de Ingreso\`   AS FechaIngreso,
        v.\`Usuario\`            AS Usuario,
        v.\`Fecha Actualización\` AS FechaActualizacion,
        v.\`Motivo del Retiro\`  AS MotivoRetiro
      FROM \`Maestro_Vinculación\` v
      LEFT JOIN \`Config_Area\` ca ON ca.ID = v.\`Area\`
      ${listFilter.where}
      ORDER BY v.\`Fecha de Ingreso\` DESC
      LIMIT 500
    `;

    const cReg  = buildWhere([fOp, fArea, fBus]);
    const cOp   = buildWhere([fReg, fArea, fBus]);
    const cArea = buildWhere([fReg, fOp, fBus]);

    const queries = [
      pool.execute(listQuery, listFilter.params),
      pool.execute(`SELECT v.\`Regional\` AS Regional, COUNT(*) as total FROM \`Maestro_Vinculación\` v ${cReg.where} GROUP BY v.\`Regional\``, cReg.params),
      pool.execute(`SELECT v.\`Operación\` AS Operacion, COUNT(*) as total FROM \`Maestro_Vinculación\` v ${cOp.where} GROUP BY v.\`Operación\``, cOp.params),
      pool.execute(`SELECT COUNT(*) AS total FROM \`Maestro_Vinculación\` v ${listFilter.where}`, listFilter.params),
      pool.execute("SELECT ID AS id, AREA AS area, `OPERACIÓN` AS operacion, ADMINISTRATIVO AS administrativo FROM Config_Area ORDER BY AREA ASC"),
    ];

    if (operacion) {
      queries.push(
        pool.execute(
          `SELECT v.\`Area\` AS AreaId, COUNT(*) as total
           FROM \`Maestro_Vinculación\` v
           ${cArea.where}
           GROUP BY v.\`Area\``,
          cArea.params
        )
      );
    }

    const [
      [results],
      [regRows],
      [opRows],
      [totRows],
      [areaCatalogoRows],
      areaCountResult
    ] = await Promise.all(queries);

    const regCounts = {};
    regRows.forEach(r => { if (r.Regional !== null) regCounts[r.Regional] = Number(r.total); });
    const opCounts = {};
    opRows.forEach(r => { if (r.Operacion !== null) opCounts[r.Operacion] = Number(r.total); });

    const areaCounts = {};
    if (areaCountResult && areaCountResult[0]) {
      areaCountResult[0].forEach(r => {
        const key = r.AreaId !== null && r.AreaId !== undefined ? String(r.AreaId) : 'sin_area';
        areaCounts[key] = Number(r.total);
      });
    }

    const areasPorOperacion = {};
    areaCatalogoRows.forEach(a => {
      if (!areasPorOperacion[a.operacion]) areasPorOperacion[a.operacion] = [];
      areasPorOperacion[a.operacion].push({ id: a.id, area: a.area, administrativo: a.administrativo });
    });

    res.json({
      results,
      counts: { regionales: regCounts, operaciones: opCounts, areas: areaCounts },
      total: Number(totRows[0].total),
      areasPorOperacion,
    });
  } catch (err) {
    console.error('[nomina] GET /api/activos', err);
    res.status(500).json({ error: err.message });
  }
});

// ── Reporte de Activos (ventana "Descargar reporte") ───────────────────────
// Mismo alcance de operaciones que la pestaña. Modo: todo | regional | operación.
// Excel hasta "Límite de filas reporte Excel - Activos"; CSV (fila por fila)
// hasta "Límite de filas reporte CSV - Activos".

// GET /api/activos/reporte/conteo — cuántas filas tendría y qué formatos se permiten
router.get('/api/activos/reporte/conteo', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoNomina(usuario, 'Activo');
    if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado' });

    const filtro = construirFiltroReporteActivos(acceso, req.query);
    if (filtro && filtro.error) return res.status(400).json({ error: filtro.error });
    const limites = await obtenerLimitesReporteActivos();
    const total = filtro ? await contarFilasReporte(filtro) : 0;
    res.json({
      ok: true,
      total,
      limites,
      permiteExcel: total > 0 && total <= limites.excel,
      permiteCsv:   total > 0 && total <= limites.csv,
    });
  } catch (err) {
    console.error('[nomina] GET /api/activos/reporte/conteo', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/activos/reporte?formato=xlsx|csv — descarga el reporte
router.get('/api/activos/reporte', async (req, res) => {
  try {
    const { usuario } = req.query;
    const formato = String(req.query.formato || '').toLowerCase();
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    if (!['xlsx', 'csv'].includes(formato)) return res.status(400).json({ error: 'Formato inválido. Use Excel o CSV.' });

    const acceso = await computarAccesoNomina(usuario, 'Activo');
    if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado' });

    const filtro = construirFiltroReporteActivos(acceso, req.query);
    if (filtro && filtro.error) return res.status(400).json({ error: filtro.error });
    const limites = await obtenerLimitesReporteActivos();
    const total = filtro ? await contarFilasReporte(filtro) : 0;
    const fmt = n => Number(n).toLocaleString('es-CO');
    if (total === 0) return res.status(400).json({ error: 'No hay trabajadores activos para la opción seleccionada.' });
    if (formato === 'xlsx' && total > limites.excel) {
      return res.status(400).json({ error: `El reporte tiene ${fmt(total)} filas. En Excel se permiten hasta ${fmt(limites.excel)}; descárguelo en CSV.` });
    }
    if (total > limites.csv) {
      return res.status(400).json({ error: `El reporte tiene ${fmt(total)} filas y el máximo permitido es ${fmt(limites.csv)}. Elija una regional u operación.` });
    }

    await enviarReporte(req, res, {
      formato,
      sql: `${SELECT_REPORTE_ACTIVOS} ${filtro.where} ORDER BY v.\`Regional\`, v.\`Operación\`, v.\`Trabajador\``,
      params: filtro.params,
      columnas: COLUMNAS_REPORTE_ACTIVOS,
      hoja: 'Activos',
      archivo: nombreArchivo(`Activos_${filtro.etiqueta}`, formato),
      prepararFila: fila => ({ ...fila, Trabajador: nombreSinIdentificacion(fila.Trabajador) }),
    });
  } catch (err) {
    console.error('[nomina] GET /api/activos/reporte', err);
    if (!res.headersSent) res.status(500).json({ error: err.message });
    else res.end();
  }
});

// ── Reporte de Retiros (ventana "Descargar reporte") ──────────────────────
// Mismo alcance de operaciones que la pestaña Retiros (Maestro_Menu,
// Sección 'Retiro'), según la Fecha de Retiro: por mes, entre fechas o todo.
// Límites: Config_Parametros nomina / Retiros, Condición 'Filas'.
const CONCEPTO_LIMITE_EXCEL_RETIROS = 'Límite de filas reporte Excel - Retiros';
const CONCEPTO_LIMITE_CSV_RETIROS   = 'Límite de filas reporte CSV - Retiros';
const RE_FECHA_YMD_REPORTE = /^\d{4}-\d{2}-\d{2}$/;

function obtenerLimitesReporteRetiros() {
  return obtenerLimitesReporte('Retiros', CONCEPTO_LIMITE_EXCEL_RETIROS, CONCEPTO_LIMITE_CSV_RETIROS);
}

function diaSiguienteYmd(ymd) {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

// modo: 'mes' (mes, anio) | 'rango' (desde, hasta) | 'todo'.
// Devuelve { where, params, etiqueta } o { error } o null (sin operaciones).
function construirFiltroReporteRetiros(acceso, query) {
  const conds = ["v.Estado = 'Retirado'"];
  const params = [];
  if (!acceso.sinFiltro) {
    if (!acceso.operacionesFiltro.length) return null;
    conds.push(`v.\`Operación\` IN (${acceso.operacionesFiltro.map(() => '?').join(',')})`);
    params.push(...acceso.operacionesFiltro);
  }
  const modo = String(query.modo || 'mes').toLowerCase();
  let etiqueta;
  if (modo === 'mes') {
    const mes = parseInt(query.mes, 10);
    const anio = parseInt(query.anio, 10);
    if (!(mes >= 1 && mes <= 12) || !(anio >= 2000 && anio <= 2100)) return { error: 'Seleccione un mes y año válidos.' };
    const mm = String(mes).padStart(2, '0');
    const desde = `${anio}-${mm}-01`;
    const hasta = mes === 12 ? `${anio + 1}-01-01` : `${anio}-${String(mes + 1).padStart(2, '0')}-01`;
    conds.push('v.`Fecha de Retiro` >= ? AND v.`Fecha de Retiro` < ?');
    params.push(desde, hasta);
    etiqueta = `${anio}-${mm}`;
  } else if (modo === 'rango') {
    const desde = String(query.desde || '');
    const hasta = String(query.hasta || '');
    if (!RE_FECHA_YMD_REPORTE.test(desde) || !RE_FECHA_YMD_REPORTE.test(hasta)) return { error: 'Seleccione la fecha inicial y la fecha final.' };
    if (desde > hasta) return { error: 'La fecha inicial no puede ser mayor que la fecha final.' };
    conds.push('v.`Fecha de Retiro` >= ? AND v.`Fecha de Retiro` < ?');
    params.push(desde, diaSiguienteYmd(hasta));
    etiqueta = `${desde}_a_${hasta}`;
  } else if (modo === 'todo') {
    etiqueta = 'Todo';
  } else {
    return { error: 'Opción de reporte inválida.' };
  }
  return { where: `WHERE ${conds.join(' AND ')}`, params, etiqueta };
}

const COLUMNAS_REPORTE_RETIROS = [
  { titulo: 'Identificación',            campo: 'Identificacion',     tipo: 'numero', ancho: 16 },
  { titulo: 'Trabajador',                campo: 'Trabajador',         tipo: 'texto',  ancho: 38 },
  { titulo: 'Cargo',                     campo: 'Cargo',              tipo: 'texto',  ancho: 32 },
  { titulo: 'Regional',                  campo: 'Regional',           tipo: 'texto',  ancho: 16 },
  { titulo: 'Operación',                 campo: 'Operacion',          tipo: 'texto',  ancho: 24 },
  { titulo: 'Fecha de Ingreso',          campo: 'FechaIngreso',       tipo: 'fecha',  ancho: 15 },
  { titulo: 'Fecha de Retiro',           campo: 'FechaRetiro',        tipo: 'fecha',  ancho: 15 },
  { titulo: 'Motivo del Retiro',         campo: 'MotivoRetiro',       tipo: 'texto',  ancho: 30 },
  { titulo: 'Tipo de Renuncia',          campo: 'TipoRenuncia',       tipo: 'texto',  ancho: 24 },
  { titulo: 'Fecha Legalización Retiro', campo: 'FechaLegalizacion',  tipo: 'fecha',  ancho: 17 },
  { titulo: 'Usuario',                   campo: 'Usuario',            tipo: 'texto',  ancho: 24 },
  { titulo: 'Fecha Actualización',       campo: 'FechaActualizacion', tipo: 'fechaHora', ancho: 19 },
  { titulo: 'Id Vinculación',            campo: 'IdVinculacion',      tipo: 'texto',  ancho: 38 },
];

const SELECT_REPORTE_RETIROS = `
  SELECT
    v.\`Identificación\`            AS Identificacion,
    v.\`Trabajador\`                AS Trabajador,
    v.\`Cargo\`                     AS Cargo,
    v.\`Regional\`                  AS Regional,
    v.\`Operación\`                 AS Operacion,
    v.\`Fecha de Ingreso\`          AS FechaIngreso,
    v.\`Fecha de Retiro\`           AS FechaRetiro,
    v.\`Motivo del Retiro\`         AS MotivoRetiro,
    v.\`Archivo Vinculación\`       AS TipoRenuncia,
    v.\`Fecha Legalización Retiro\` AS FechaLegalizacion,
    v.\`Usuario\`                   AS Usuario,
    v.\`Fecha Actualización\`       AS FechaActualizacion,
    v.\`Id Vinculación\`            AS IdVinculacion
  FROM \`Maestro_Vinculación\` v`;

// GET /api/retiros/reporte/conteo — cuántas filas tendría y qué formatos se permiten
router.get('/api/retiros/reporte/conteo', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoNomina(usuario, 'Retiro');
    if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado' });

    const filtro = construirFiltroReporteRetiros(acceso, req.query);
    if (filtro && filtro.error) return res.status(400).json({ error: filtro.error });
    const limites = await obtenerLimitesReporteRetiros();
    const total = filtro ? await contarFilasReporte(filtro) : 0;
    res.json({
      ok: true,
      total,
      limites,
      permiteExcel: total > 0 && total <= limites.excel,
      permiteCsv:   total > 0 && total <= limites.csv,
    });
  } catch (err) {
    console.error('[nomina] GET /api/retiros/reporte/conteo', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/retiros/reporte?formato=xlsx|csv — descarga el reporte
router.get('/api/retiros/reporte', async (req, res) => {
  try {
    const { usuario } = req.query;
    const formato = String(req.query.formato || '').toLowerCase();
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    if (!['xlsx', 'csv'].includes(formato)) return res.status(400).json({ error: 'Formato inválido. Use Excel o CSV.' });

    const acceso = await computarAccesoNomina(usuario, 'Retiro');
    if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado' });

    const filtro = construirFiltroReporteRetiros(acceso, req.query);
    if (filtro && filtro.error) return res.status(400).json({ error: filtro.error });
    const limites = await obtenerLimitesReporteRetiros();
    const total = filtro ? await contarFilasReporte(filtro) : 0;
    const fmt = n => Number(n).toLocaleString('es-CO');
    if (total === 0) return res.status(400).json({ error: 'No hay retiros para el periodo seleccionado.' });
    if (formato === 'xlsx' && total > limites.excel) {
      return res.status(400).json({ error: `El reporte tiene ${fmt(total)} filas. En Excel se permiten hasta ${fmt(limites.excel)}; descárguelo en CSV.` });
    }
    if (total > limites.csv) {
      return res.status(400).json({ error: `El reporte tiene ${fmt(total)} filas y el máximo permitido es ${fmt(limites.csv)}. Elija un periodo más corto.` });
    }

    await enviarReporte(req, res, {
      formato,
      sql: `${SELECT_REPORTE_RETIROS} ${filtro.where} ORDER BY v.\`Fecha de Retiro\` DESC, v.\`Regional\`, v.\`Operación\`, v.\`Trabajador\``,
      params: filtro.params,
      columnas: COLUMNAS_REPORTE_RETIROS,
      hoja: 'Retiros',
      archivo: nombreArchivo(`Retiros_${filtro.etiqueta}`, formato),
      // "Archivo Vinculación" guarda el tipo de renuncia (Escrita/Verbal); en
      // registros antiguos tiene la ruta de un archivo, que no se muestra.
      prepararFila: fila => ({
        ...fila,
        Trabajador: nombreSinIdentificacion(fila.Trabajador),
        TipoRenuncia: /^(escrita|verbal)$/i.test(String(fila.TipoRenuncia || '').trim()) ? String(fila.TipoRenuncia).trim() : '',
      }),
    });
  } catch (err) {
    console.error('[nomina] GET /api/retiros/reporte', err);
    if (!res.headersSent) res.status(500).json({ error: err.message });
    else res.end();
  }
});

// ── POST /api/tomo-cargo ─────────────────────────────────────────────────
// Contratación confirma que un ingreso nuevo sí tomó el cargo. Reutiliza la
// columna `Motivo del Retiro` con el valor centinela 'SI' (ya usado en el
// resto del sistema para distinguir "sin motivo real de retiro").
// Los destinatarios de la notificación se resuelven desde Config_Parametros.
router.post('/api/tomo-cargo', async (req, res) => {
  try {
    const { idVinculacion, usuario } = req.body;
    if (!idVinculacion || !usuario) return res.status(400).json({ ok: false, error: 'Datos incompletos' });

    const [rows] = await pool.execute(
      `SELECT \`Id Vinculación\`, \`Identificación\`, Trabajador, Cargo, \`Operación\`, Regional,
              \`Fecha de Ingreso\`, \`Motivo del Retiro\`
       FROM \`Maestro_Vinculación\`
       WHERE \`Id Vinculación\` = ? LIMIT 1`,
      [idVinculacion]
    );
    if (!rows.length) return res.status(404).json({ ok: false, error: 'Vinculación no encontrada' });
    const vin = rows[0];
    if (vin['Motivo del Retiro'] === 'SI') {
      return res.status(409).json({ ok: false, error: 'Ya se había confirmado que tomó el cargo' });
    }

    // "Puede confirmar toma de cargo" (Config_Parametros nomina / Activos)
    const [uPerm] = await pool.execute('SELECT Rol FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [usuario]);
    const permisos = await obtenerPermisosActivos(uPerm.length ? uPerm[0].Rol : '');
    if (!permisos.puedeConfirmarTomaCargo) {
      return res.status(403).json({ ok: false, error: 'Su rol no tiene permiso para confirmar la toma de cargo' });
    }

    const fechaActualizacion = fechaHoraBogota();
    await auditoria.editarFila(await auditoria.contextoDeUsuario(req, usuario), auditoria.metaVinculacion(idVinculacion, 'Activos (Nómina)', 'Confirmó que tomó el cargo'), (conn) => conn.execute(
      `UPDATE \`Maestro_Vinculación\`
       SET \`Motivo del Retiro\` = 'SI', usuarioactualiza = ?, \`Fecha Actualización\` = ?
       WHERE \`Id Vinculación\` = ?`,
      [usuario, fechaActualizacion, idVinculacion]
    ));
    res.json({ ok: true });

    // Notificación por correo asíncrona (no bloquea la respuesta del endpoint)
    (async () => {
      try {
        let usuarioConfirmador = usuario;
        try {
          const [uRows] = await pool.execute(
            'SELECT Nombre, Rol FROM Maestro_Usuarios WHERE ID = ? LIMIT 1',
            [usuario]
          );
          if (uRows.length && uRows[0].Nombre) {
            usuarioConfirmador = `${uRows[0].Nombre} (${uRows[0].Rol || usuario})`;
          }
        } catch (_) {}

        await notificarTomoCargoConfirmado({
          trabajador: vin.Trabajador,
          identificacion: vin['Identificación'],
          cargo: vin.Cargo,
          operacion: vin['Operación'],
          regional: vin.Regional,
          fechaIngreso: vin['Fecha de Ingreso'],
          fechaConfirmacion: fechaActualizacion,
          usuarioConfirmador,
        });
        console.log(`[nomina] Notificación 'Tomó Cargo' enviada para ${vin['Identificación']} (${vin.Trabajador})`);
      } catch (errEmail) {
        console.error('[nomina] Error enviando correo de confirmación de tomó cargo:', errEmail);
      }
    })();
  } catch (err) {
    console.error('[nomina] POST /api/tomo-cargo', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ── POST /api/no-tomo-cargo ──────────────────────────────────────────────
// Contratación confirma que un ingreso nuevo NO tomó el cargo (mismos roles que "Tomó Cargo").
// Queda Retirado con Motivo "No tomó cargo" y Fecha de Retiro = Fecha de Ingreso; el relleno de
// asistencia pone Retirado desde el mismo día del ingreso (plantillaAsistencia.js) y se envía el
// correo interno de retiro, igual que el formulario de retiro.
// Si la persona ya tiene asistencia o novedades registradas desde su ingreso, primero se devuelven
// para que el usuario confirme (forzar = true).
router.post('/api/no-tomo-cargo', async (req, res) => {
  try {
    const { idVinculacion, usuario, forzar } = req.body;
    if (!idVinculacion || !usuario) return res.status(400).json({ ok: false, error: 'Datos incompletos' });

    const [uRows] = await pool.execute('SELECT Nombre, Rol, Email FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [usuario]);
    const usu = uRows[0] || {};
    const permisos = await obtenerPermisosActivos(usu.Rol || '');
    if (!permisos.puedeConfirmarTomaCargo) {
      return res.status(403).json({ ok: false, error: 'Su rol no tiene permiso para confirmar si tomó el cargo' });
    }

    const [rows] = await pool.execute(
      `SELECT \`Id Vinculación\`, \`Identificación\`, Trabajador, Cargo, \`Operación\`, Estado,
              DATE_FORMAT(\`Fecha de Ingreso\`, '%Y-%m-%d') AS fechaIngreso,
              DATE_FORMAT(\`Fecha de Retiro\`, '%Y-%m-%d') AS fechaRetiro, \`Motivo del Retiro\`
       FROM \`Maestro_Vinculación\`
       WHERE \`Id Vinculación\` = ? LIMIT 1`,
      [idVinculacion]
    );
    if (!rows.length) return res.status(404).json({ ok: false, error: 'Vinculación no encontrada' });
    const vin = rows[0];
    const motivoActual = String(vin['Motivo del Retiro'] || '').trim();
    if (motivoActual === 'SI') return res.status(409).json({ ok: false, error: 'Ya se había confirmado que tomó el cargo' });
    if (vin.Estado !== 'Activo' || motivoActual) {
      return res.status(409).json({ ok: false, error: 'El trabajador ya tiene un retiro registrado' });
    }
    if (!vin.fechaIngreso) return res.status(400).json({ ok: false, error: 'La vinculación no tiene Fecha de Ingreso' });
    if (!(await obtenerCondicionRetiro(MOTIVO_NO_TOMO_CARGO))) {
      return res.status(500).json({ ok: false, error: `El motivo "${MOTIVO_NO_TOMO_CARGO}" no existe en Config_condicion_retiros` });
    }

    // Asistencia o novedades reales desde el ingreso (los rellenos Nuevo / Retirado / Traslado no cuentan)
    if (!forzar) {
      const [reg] = await pool.execute(
        `SELECT DATE_FORMAT(\`Día\`, '%Y-%m-%d') AS dia, Novedad AS novedad, \`Operación\` AS operacion
           FROM Dynamic_Asistencia
          WHERE \`Cédula\` = ? AND \`Día\` >= ?
            AND UPPER(COALESCE(\`Prefijo Novedad\`, '')) NOT IN ('NVO', 'RET', 'TRAS')
          ORDER BY \`Día\` LIMIT 20`,
        [vin['Identificación'], vin.fechaIngreso]
      );
      if (reg.length) return res.status(409).json({ ok: false, requiereConfirmar: true, registros: reg });
    }

    const ahora = fechaHoraBogota();
    await auditoria.editarFila(await auditoria.contextoDeUsuario(req, usuario), auditoria.metaVinculacion(idVinculacion, 'Retiros (Nómina)', 'No tomó el cargo'), (conn) => conn.execute(
      `UPDATE \`Maestro_Vinculación\`
       SET Estado = 'Retirado', \`Motivo del Retiro\` = ?, \`Fecha de Retiro\` = \`Fecha de Ingreso\`,
           Usuario = ?, usuarioactualiza = ?, \`Fecha Actualización\` = ?
       WHERE \`Id Vinculación\` = ? AND Estado = 'Activo'`,
      [MOTIVO_NO_TOMO_CARGO, usuario, usuario, ahora, idVinculacion]
    ));
    programarRellenoVinculacion(idVinculacion, [vin.fechaRetiro].filter(Boolean));
    res.json({ ok: true });

    notificarRetiro({
      trabajador:       vin.Trabajador,
      identificacion:   String(vin['Identificación']),
      cargo:            vin.Cargo,
      operacion:        vin['Operación'],
      fechaIngreso:     vin.fechaIngreso,
      fechaRetiro:      vin.fechaIngreso,
      motivoRetiro:     MOTIVO_NO_TOMO_CARGO,
      registradoPor:    usu.Nombre || usuario,
      emailRegistrador: usu.Email || null,
      rolRegistrador:   usu.Rol || '',
    })
      .then(enviado => enviado && marcarNotificado(idVinculacion))
      .catch(e => console.error('[nomina] correo de retiro (no tomó cargo):', e.message));
  } catch (err) {
    console.error('[nomina] POST /api/no-tomo-cargo', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ── POST /api/confirmar-estado-retirado ───────────────────────────────────
// Cierra el hueco de Antioquia: Nómina puede generar documentos sin marcar
// Estado='Retirado' (solo llena Motivo/Fecha de Retiro). Una vez Nómina
// termina, el Coordinador/Auxiliar responsable confirma aquí el cambio de
// Estado — sin tocar ningún otro campo del proceso.
const ROLES_CONFIRMAN_ESTADO = ['Coordinador', 'CoordinadorR', 'Auxiliar', 'AuxInv', 'AuxiliarR', 'AuxiliarRSst'];
router.post('/api/confirmar-estado-retirado', async (req, res) => {
  try {
    const { idVinculacion, usuario } = req.body;
    if (!idVinculacion || !usuario) return res.status(400).json({ ok: false, error: 'Datos incompletos' });

    const [uRows] = await pool.execute('SELECT Rol, Nombre, Email FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [usuario]);
    if (!uRows.length || !ROLES_CONFIRMAN_ESTADO.includes(uRows[0].Rol)) {
      return res.status(403).json({ ok: false, error: 'Su rol no puede confirmar el estado de retiro' });
    }
    const usuData = uRows[0];

    const [rows] = await pool.execute(
      `SELECT \`Identificación\`, Trabajador, Cargo, \`Operación\`, Regional,
              \`Fecha de Ingreso\`, \`Fecha de Retiro\`, Estado, \`Motivo del Retiro\`
       FROM \`Maestro_Vinculación\` WHERE \`Id Vinculación\` = ? LIMIT 1`,
      [idVinculacion]
    );
    if (!rows.length) return res.status(404).json({ ok: false, error: 'Vinculación no encontrada' });
    const vin = rows[0];
    const motivo = vin['Motivo del Retiro'];
    if (vin.Estado === 'Retirado') return res.json({ ok: true, sinCambios: true });
    if (!motivo || !motivo.trim() || motivo === 'SI') {
      return res.status(400).json({ ok: false, error: 'Este registro aún no tiene un motivo de retiro registrado' });
    }

    await auditoria.editarFila(await auditoria.contextoDeUsuario(req, usuario), auditoria.metaVinculacion(idVinculacion, 'Retiros (Nómina)', 'Se marca como retirado'), (conn) => conn.execute(
      `UPDATE \`Maestro_Vinculación\` SET Estado = 'Retirado', usuarioactualiza = ?, \`Fecha Actualización\` = ? WHERE \`Id Vinculación\` = ?`,
      [usuario, fechaHoraBogota(), idVinculacion]
    ));
    programarRellenoVinculacion(idVinculacion); // Retirado en los días siguientes de la quincena

    // Este es el momento en que Estado realmente pasa a Retirado (caso Antioquia,
    // Nómina ya había generado documentos antes sin marcarlo) — notificación completa.
    notificarRetiro({
      trabajador:     vin.Trabajador,
      identificacion: String(vin['Identificación']),
      cargo:          vin.Cargo,
      operacion:      vin['Operación'],
      fechaIngreso:   vin['Fecha de Ingreso'],
      fechaRetiro:    vin['Fecha de Retiro'],
      motivoRetiro:   motivo,
      registradoPor:    usuData.Nombre || usuario,
      emailRegistrador: usuData.Email || null,
      rolRegistrador:   usuData.Rol,
    })
      .then(enviado => enviado && marcarNotificado(idVinculacion))
      .catch(e => console.error('[confirmar-estado-retirado email]', e.message));

    res.json({ ok: true });
  } catch (err) {
    console.error('[nomina] POST /api/confirmar-estado-retirado', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ── Aviso de edición concurrente (Nomina_Edicion_Activa) ─────────────────
// No es un bloqueo real: solo avisa si alguien más abrió la misma ficha
// hace poco, para no pisar cambios sin darse cuenta.
const MINUTOS_VIGENCIA_EDICION = 10;

async function marcarEdicionYObtenerAviso(idVinculacion, usuario) {
  const [existentes] = await pool.execute(
    `SELECT Usuario, FechaHora, TIMESTAMPDIFF(MINUTE, FechaHora, NOW()) AS minutos
     FROM Nomina_Edicion_Activa WHERE IdVinculacion = ? LIMIT 1`,
    [idVinculacion]
  );
  let aviso = null;
  if (existentes.length && existentes[0].Usuario !== usuario && existentes[0].minutos < MINUTOS_VIGENCIA_EDICION) {
    aviso = { usuario: existentes[0].Usuario, minutos: existentes[0].minutos };
  }
  await pool.execute(
    `INSERT INTO Nomina_Edicion_Activa (IdVinculacion, Usuario, FechaHora) VALUES (?, ?, NOW())
     ON DUPLICATE KEY UPDATE Usuario = VALUES(Usuario), FechaHora = VALUES(FechaHora)`,
    [idVinculacion, usuario]
  );
  return aviso;
}

async function liberarEdicion(idVinculacion, usuario) {
  await pool.execute(
    'DELETE FROM Nomina_Edicion_Activa WHERE IdVinculacion = ? AND Usuario = ?',
    [idVinculacion, usuario]
  );
}

// ── GET /api/vinculacion/:id ──────────────────────────────────────────────
// Datos + permisos por rol para el formulario de edición de la ficha del
// trabajador activo (se abre al hacer clic en un registro de la pestaña Activos).
router.get('/api/vinculacion/:id', async (req, res) => {
  try {
    const { usuario } = req.query;
    const idVinculacion = decodeURIComponent(req.params.id);
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoNomina(usuario, 'Activo');
    if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado' });

    const [rows] = await pool.execute(
      'SELECT * FROM `Maestro_Vinculación` WHERE `Id Vinculación` = ? LIMIT 1',
      [idVinculacion]
    );
    if (!rows.length) return res.status(404).json({ error: 'Vinculación no encontrada' });
    const vin = rows[0];

    if (!acceso.sinFiltro && !acceso.operacionesFiltro.includes(vin['Operación'])) {
      return res.status(403).json({ error: 'No tiene acceso a esta operación' });
    }

    const edicionActiva = await marcarEdicionYObtenerAviso(idVinculacion, usuario);

    const permisos = calcularPermisosVinculacion(acceso.rol, vin['Grupo Nomina']);

    const [areaRows] = await pool.execute(
      "SELECT ID, AREA FROM Config_Area WHERE `OPERACIÓN` = ? AND ADMINISTRATIVO = 'V' ORDER BY AREA",
      [vin['Operación']]
    );

    // Cargo: catálogo completo si el rol tiene Acceso=1 en Maestro_Menu
    // (sección Activo); si no, limitado a los cargos operativos.
    const [cargoRows] = await pool.execute(
      acceso.sinFiltro
        ? 'SELECT DISTINCT Cargo FROM Config_Cargo_Laboral ORDER BY Cargo'
        : "SELECT DISTINCT Cargo FROM Config_Cargo_Laboral WHERE `Grupo Nomina` = 'Operativo' ORDER BY Cargo"
    );

    // Regional/Operación editables: catálogo completo de la empresa (no el
    // alcance del usuario), igual patrón cascada Regional→Operación de SST/Inventario.
    const [opRowsCompleto] = await pool.execute(
      "SELECT DISTINCT OPERACIÓN, REGIONAL FROM Maestro_Operaciones WHERE REGIONAL != 'INACTIVO' ORDER BY REGIONAL, OPERACIÓN"
    );
    const opsPorRegionalCompleto = agruparOperacionesPorRegional(opRowsCompleto);

    res.json({
      ok: true,
      permisos,
      edicionActiva,
      areaOpciones: areaRows.map(r => ({ id: r.ID, nombre: r.AREA })),
      cargoOpciones: cargoRows.map(r => r.Cargo),
      regionalOpciones: {
        regionales:     Object.keys(opsPorRegionalCompleto).sort(),
        opsPorRegional: opsPorRegionalCompleto,
      },
      registro: {
        idVinculacion:     vin['Id Vinculación'],
        identificacion:    vin['Identificación'],
        trabajador:        vin['Trabajador'],
        estado:            vin['Estado'],
        cargo:             vin['Cargo'],
        regional:          vin['Regional'],
        operacion:         vin['Operación'],
        area:              vin['Area'],
        tipoContrato:      vin['Tipo de Contrato'],
        grupoNomina:       vin['Grupo Nomina'],
        productividadDtjo: vin['Productividad - Dtjo'],
        salario:           permisos.salarioVisible ? vin['Salario'] : undefined,
        auxilioTransporte: vin['Auxilio de Transporte'],
        fechaIngreso:      vin['Fecha de Ingreso'],
      },
    });
  } catch (err) {
    console.error('[nomina] GET /api/vinculacion/:id', err);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/vinculacion/:id ─────────────────────────────────────────────
router.post('/api/vinculacion/:id', async (req, res) => {
  try {
    const idVinculacion = decodeURIComponent(req.params.id);
    const { usuario, cargo, regional, operacion, area, tipoContrato, grupoNomina, productividadDtjo, salario, auxilioTransporte, fechaIngreso } = req.body;
    if (!usuario) return res.status(400).json({ ok: false, error: 'usuario requerido' });

    const acceso = await computarAccesoNomina(usuario, 'Activo');
    if (!acceso) return res.status(403).json({ ok: false, error: 'Usuario no autorizado' });

    const [rows] = await pool.execute(
      'SELECT `Operación`, `Grupo Nomina` FROM `Maestro_Vinculación` WHERE `Id Vinculación` = ? LIMIT 1',
      [idVinculacion]
    );
    if (!rows.length) return res.status(404).json({ ok: false, error: 'Vinculación no encontrada' });
    const actual = rows[0];

    if (!acceso.sinFiltro && !acceso.operacionesFiltro.includes(actual['Operación'])) {
      return res.status(403).json({ ok: false, error: 'No tiene acceso a esta operación' });
    }

    // Permisos calculados server-side con el Grupo Nomina actual en BD — nunca se
    // confía en lo que declare el cliente sobre qué campos puede editar.
    const permisos = calcularPermisosVinculacion(acceso.rol, actual['Grupo Nomina']);

    const campos = [];
    const valores = [];
    if (permisos.cargo && cargo !== undefined)               { campos.push('`Cargo` = ?'); valores.push(cargo); }
    if (permisos.regional && regional !== undefined)         { campos.push('`Regional` = ?'); valores.push(regional); }
    if (permisos.operacion && operacion !== undefined)       { campos.push('`Operación` = ?'); valores.push(operacion); }
    if (permisos.area && area !== undefined)                 { campos.push('`Area` = ?'); valores.push(area || null); }
    if (permisos.tipoContrato && tipoContrato !== undefined) { campos.push('`Tipo de Contrato` = ?'); valores.push(tipoContrato); }
    if (permisos.grupoNomina && grupoNomina !== undefined)   { campos.push('`Grupo Nomina` = ?'); valores.push(grupoNomina); }
    if (permisos.productividadDtjo && productividadDtjo !== undefined) { campos.push('`Productividad - Dtjo` = ?'); valores.push(productividadDtjo); }
    if (permisos.salarioEditable && salario !== undefined)   { campos.push('`Salario` = ?'); valores.push(salario || null); }
    if (permisos.auxilioTransporte && auxilioTransporte !== undefined) { campos.push('`Auxilio de Transporte` = ?'); valores.push(auxilioTransporte); }
    if (permisos.fechaIngreso && fechaIngreso !== undefined) { campos.push('`Fecha de Ingreso` = ?'); valores.push(fechaIngreso); }

    if (!campos.length) return res.json({ ok: true, sinCambios: true });

    campos.push('usuarioactualiza = ?', '`Fecha Actualización` = ?');
    valores.push(usuario, fechaHoraBogota(), idVinculacion);

    const [antes] = await pool.execute(
      "SELECT DATE_FORMAT(`Fecha de Ingreso`, '%Y-%m-%d') AS fi FROM `Maestro_Vinculación` WHERE `Id Vinculación` = ? LIMIT 1",
      [idVinculacion]
    );
    await auditoria.editarFila(await auditoria.contextoDeUsuario(req, usuario), auditoria.metaVinculacion(idVinculacion, 'Activos (Nómina)'), (conn) => conn.execute(
      `UPDATE \`Maestro_Vinculación\` SET ${campos.join(', ')} WHERE \`Id Vinculación\` = ?`,
      valores
    ));
    // Fecha de ingreso u operación pueden cambiar: se acomoda el relleno de asistencia (Nuevo/Retirado/Traslado)
    programarRellenoVinculacion(idVinculacion, antes.length ? [antes[0].fi] : []);
    await liberarEdicion(idVinculacion, usuario);
    res.json({ ok: true });
  } catch (err) {
    console.error('[nomina] POST /api/vinculacion/:id', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ── POST /api/vinculacion/:id/liberar ─────────────────────────────────────
// Se llama al cerrar/cancelar la ficha sin guardar, para no dejar el aviso
// de "alguien más lo está editando" activo más de lo necesario.
router.post('/api/vinculacion/:id/liberar', async (req, res) => {
  try {
    const idVinculacion = decodeURIComponent(req.params.id);
    const { usuario } = req.body;
    if (!usuario) return res.status(400).json({ ok: false, error: 'usuario requerido' });
    await liberarEdicion(idVinculacion, usuario);
    res.json({ ok: true });
  } catch (err) {
    console.error('[nomina] POST /api/vinculacion/:id/liberar', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// ── MÓDULO BIOMÉTRICO (Pestaña Nómina) ───────────────────────────────────────
// ══════════════════════════════════════════════════════════════════════════════

function calcularDistanciaMetros(lat1, lon1, lat2, lon2) {
  if (lat1 == null || lon1 == null || lat2 == null || lon2 == null) return null;
  const p1 = parseFloat(lat1), l1 = parseFloat(lon1);
  const p2 = parseFloat(lat2), l2 = parseFloat(lon2);
  if (isNaN(p1) || isNaN(l1) || isNaN(p2) || isNaN(l2)) return null;

  const R = 6371e3; // Radio de la Tierra en metros
  const toRad = deg => (deg * Math.PI) / 180;
  const dLat = toRad(p2 - p1);
  const dLon = toRad(l2 - l1);
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(toRad(p1)) * Math.cos(toRad(p2)) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

const RADIO_EN_SEDE_M = 300;

let _geoOpsCache = null;
let _geoOpsCacheTs = 0;
const GEO_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutos de caché en memoria

async function cargarOperacionesGeo() {
  const now = Date.now();
  if (_geoOpsCache && (now - _geoOpsCacheTs) < GEO_CACHE_TTL_MS) {
    return _geoOpsCache;
  }
  try {
    const [rowsOps] = await pool.execute(
      "SELECT `OPERACIÓN` AS operacion, `OPERACIÓN` AS nombre_punto, LATITUD AS lat, LONGITUD AS lng, 300 AS radio FROM Maestro_Operaciones WHERE REGIONAL != 'INACTIVO' AND LATITUD IS NOT NULL AND LONGITUD IS NOT NULL"
    );
    let rowsPuntos = [];
    try {
      const [resP] = await pool.execute(
        "SELECT operacion, nombre_punto, latitud AS lat, longitud AS lng, COALESCE(radio_metros, 300) AS radio FROM Maestro_Operaciones_Puntos WHERE activo = 1 AND latitud IS NOT NULL AND longitud IS NOT NULL"
      );
      rowsPuntos = resP || [];
    } catch (eP) {
      console.warn('[nomina Geo] Maestro_Operaciones_Puntos no disponible o error:', eP.message);
    }
    _geoOpsCache = [...rowsOps, ...rowsPuntos];
    _geoOpsCacheTs = now;
    return _geoOpsCache;
  } catch (err) {
    console.error('[nomina Geo] Error al cargar operaciones geo:', err);
    return _geoOpsCache || [];
  }
}

// Operación registrada a su radio permitido (o RADIO_EN_SEDE_M) o menos del punto; null si es otro lugar (banco, almacén...).
function operacionEnPunto(lat, lng, ops) {
  if (lat == null || lng == null) return null;
  let mejor = null, mejorDist = Infinity;
  for (const op of ops) {
    const d = calcularDistanciaMetros(lat, lng, op.lat, op.lng);
    const radio = op.radio || RADIO_EN_SEDE_M;
    if (d != null && d <= radio && d < mejorDist) {
      mejorDist = d;
      mejor = op;
    }
  }
  return mejor ? { operacion: mejor.operacion, nombre_punto: mejor.nombre_punto || mejor.operacion, dist: Math.round(mejorDist) } : null;
}

// Null si el trabajador está en su operación asignada (o ella misma es la más cercana).
function operacionMasCercana(r, distAsignadaM, ops, radioAsignado = RADIO_EN_SEDE_M) {
  const vacio = { operacion_cercana: null, operacion_cercana_dist: null, operacion_cercana_punto: null };
  if (distAsignadaM != null && distAsignadaM <= radioAsignado) return vacio;
  if (r.latitud == null || r.longitud == null) return vacio;

  const opAsig = String(r.operacion_asignada || '').trim().toUpperCase();
  let mejor = null, mejorDist = Infinity;
  for (const op of ops) {
    if (String(op.operacion).trim().toUpperCase() === opAsig) continue;
    const d = calcularDistanciaMetros(r.latitud, r.longitud, op.lat, op.lng);
    if (d != null && d < mejorDist) {
      mejorDist = d;
      mejor = op;
    }
  }
  if (!mejor) return vacio;
  return {
    operacion_cercana: mejor.operacion,
    operacion_cercana_punto: mejor.nombre_punto || mejor.operacion,
    operacion_cercana_dist: mejorDist
  };
}

function obtenerCondicionesClasificacionBiometrico(isSstOnly) {
  let whereFirma = "area IN ('sst', 'coordinadores', 'auxiliares_administrativos')";
  let whereVinc = "v.Cargo IN ('AUXILIAR LOGISTICO', 'APRENDIZ')";

  if (isSstOnly) {
    whereFirma = "area = 'sst'";
    whereVinc = "1 = 0";
  }

  return { whereFirma, whereVinc };
}

async function verificarAccesoBiometricoAPI(req, res, next) {
  try {
    const usuarioId = req.query.usuario || req.body?.usuario;
    if (!usuarioId) {
      return res.status(400).json({ error: 'Parámetro usuario requerido' });
    }


    const [uRows] = await pool.execute(
      'SELECT ID, Nombre, Rol, Regional FROM Maestro_Usuarios WHERE ID = ?',
      [usuarioId]
    );

    if (!uRows.length) {
      return res.status(403).json({ error: 'Usuario no registrado' });
    }

    const u = uRows[0];
    const isSstOnly = ['AdmSst', 'LiderSst'].includes(u.Rol);
    const accesoBio = await computarAccesoNomina(usuarioId, 'Biometrico');

    if (!accesoBio && !['Juridica', 'Sistema', 'Control', 'Nomina', 'AdmSst', 'LiderSst', 'Asistencial'].includes(u.Rol)) {
      return res.status(403).json({ error: 'Rol no autorizado para biométrico' });
    }

    req.usuarioInfo = {
      usuarioId: u.ID,
      usuarioNombre: u.Nombre || u.ID,
      rol: u.Rol,
      regional: u.Regional,
      isSstOnly
    };

    next();
  } catch (err) {
    console.error('[nomina Biometrico API] Error en autorización:', err);
    res.status(500).json({ error: 'Error interno en autorización biométrico' });
  }
}

router.get('/api/incapacidades', verificarAccesoBiometricoAPI, async (req, res) => {
  try {
    const acceso = await computarAccesoNomina(req.usuarioInfo.usuarioId, 'Biometrico');
    if (!acceso && !ROLES_BIOMETRICO_FALLBACK.includes(req.usuarioInfo.rol)) {
      return res.status(403).json({ error: 'Usuario no autorizado para ver incapacidades en Nómina' });
    }

    const [columnas] = await pool.query('SHOW COLUMNS FROM Dynamic_Asistencia');
    const encontrarColumna = (...nombres) => {
      const buscados = nombres.map(normalizarNombreColumna);
      return columnas.find(col => buscados.includes(normalizarNombreColumna(col.Field)))?.Field || null;
    };
    const eventoCol = encontrarColumna('Evento', 'Novedad');
    const operacionCol = encontrarColumna('Operación', 'Operacion', 'Origen');
    const regionalCol = encontrarColumna('Regional');
    const fechaCol = encontrarColumna('Día', 'Dia', 'Fecha');
    const trabajadorCol = encontrarColumna('Trabajador', 'Nombre');
    const identificacionCol = encontrarColumna('Cédula', 'Cedula', 'Identificación', 'Identificacion');
    const diagnosticoCol = encontrarColumna('Cod Diagnostico', 'Código Diagnóstico', 'Codigo Diagnostico');
    const urlCol = encontrarColumna('Url Incapacidad');

    if (!eventoCol || !urlCol) {
      return res.status(500).json({ error: 'Dynamic_Asistencia no contiene las columnas de evento y URL de incapacidad requeridas.' });
    }
    if (acceso && !acceso.sinFiltro && (!operacionCol || !acceso.operacionesFiltro.length)) return res.json([]);

    const opExpr = operacionCol ? `da.${citarIdentificador(operacionCol)}` : 'NULL';
    const regionalExpr = regionalCol
      ? `COALESCE(da.${citarIdentificador(regionalCol)}, mo.REGIONAL)`
      : (operacionCol ? 'mo.REGIONAL' : 'NULL');
    const joins = operacionCol ? `LEFT JOIN Maestro_Operaciones mo ON mo.OPERACIÓN = da.${citarIdentificador(operacionCol)}` : '';
    const where = [`da.${citarIdentificador(eventoCol)} LIKE ?`];
    const params = ['%Incapacidad%'];
    if (acceso && !acceso.sinFiltro) {
      where.push(`da.${citarIdentificador(operacionCol)} IN (${acceso.operacionesFiltro.map(() => '?').join(',')})`);
      params.push(...acceso.operacionesFiltro);
    }

    const [rows] = await pool.execute(`
      SELECT DISTINCT
        ${fechaCol ? `da.${citarIdentificador(fechaCol)}` : 'NULL'} AS sst_fecha,
        ${trabajadorCol ? `da.${citarIdentificador(trabajadorCol)}` : 'NULL'} AS sst_trabajador,
        ${identificacionCol ? `da.${citarIdentificador(identificacionCol)}` : 'NULL'} AS sst_identificacion,
        ${regionalExpr} AS sst_regional,
        ${opExpr} AS sst_operacion,
        da.${citarIdentificador(eventoCol)} AS sst_evento,
        ${diagnosticoCol ? `da.${citarIdentificador(diagnosticoCol)}` : 'NULL'} AS sst_cod_diagnostico,
        da.${citarIdentificador(urlCol)} AS sst_url
      FROM Dynamic_Asistencia da
      ${joins}
      WHERE ${where.join(' AND ')}
      ${fechaCol ? `ORDER BY da.${citarIdentificador(fechaCol)} DESC` : ''}
    `, params);
    res.json(rows);
  } catch (err) {
    console.error('[nomina] GET /api/incapacidades:', err);
    res.status(500).json({ error: 'No fue posible cargar las incapacidades.' });
  }
});

// ── Coordenadas de operaciones (Maestro_Operaciones) ─────────────────────────
async function verificarAccesoCoordenadas(req, res, next) {
  try {
    const usuarioId = req.query.usuario || req.body?.usuario;
    if (!usuarioId) return res.status(400).json({ error: 'Parámetro usuario requerido' });
    const acceso = await puedeGestionarCoordenadas(usuarioId);
    if (!acceso) {
      return res.status(403).json({ error: 'No autorizado para gestionar coordenadas de operaciones' });
    }
    req.usuarioInfo = { usuarioId: acceso.usuarioId, usuarioNombre: acceso.usuarioNombre };
    next();
  } catch (err) {
    console.error('[nomina Biometrico API] Error en autorización de coordenadas:', err);
    res.status(500).json({ error: 'Error interno en autorización' });
  }
}

router.get('/api/biometrico/operaciones', verificarAccesoCoordenadas, async (req, res) => {
  try {
    const [rowsOps] = await pool.execute(`
      SELECT 
        NULL AS id,
        REGIONAL AS regional,
        \`OPERACIÓN\` AS operacion,
        'Sede Principal' AS nombre_punto,
        \`CODIGO CO SIESA\` AS codSiesa,
        DIRECCION AS direccion,
        LATITUD AS latitud,
        LONGITUD AS longitud,
        300 AS radio,
        'PRINCIPAL' AS tipo,
        1 AS activo
      FROM Maestro_Operaciones
      WHERE REGIONAL != 'INACTIVO'
      ORDER BY REGIONAL, \`OPERACIÓN\`
    `);

    let rowsPuntos = [];
    try {
      const [resP] = await pool.execute(`
        SELECT 
          p.id AS id,
          COALESCE(op.REGIONAL, 'OTRA') AS regional,
          p.operacion AS operacion,
          p.nombre_punto AS nombre_punto,
          op.\`CODIGO CO SIESA\` AS codSiesa,
          p.direccion AS direccion,
          p.latitud AS latitud,
          p.longitud AS longitud,
          COALESCE(p.radio_metros, 300) AS radio,
          'PUNTO' AS tipo,
          p.activo AS activo
        FROM Maestro_Operaciones_Puntos p
        LEFT JOIN Maestro_Operaciones op ON TRIM(p.operacion) = TRIM(op.\`OPERACIÓN\`)
        WHERE p.activo = 1
        ORDER BY regional, p.operacion, p.nombre_punto
      `);
      rowsPuntos = resP || [];
    } catch (eP) {
      console.warn('[nomina Geo] Maestro_Operaciones_Puntos no disponible o error:', eP.message);
    }

    const unificadas = [...rowsOps, ...rowsPuntos].sort((a, b) => {
      const regComp = String(a.regional || '').localeCompare(String(b.regional || ''), 'es');
      if (regComp !== 0) return regComp;
      const opComp = String(a.operacion || '').localeCompare(String(b.operacion || ''), 'es');
      if (opComp !== 0) return opComp;
      if (a.tipo === 'PRINCIPAL' && b.tipo !== 'PRINCIPAL') return -1;
      if (a.tipo !== 'PRINCIPAL' && b.tipo === 'PRINCIPAL') return 1;
      return String(a.nombre_punto || '').localeCompare(String(b.nombre_punto || ''), 'es');
    });

    res.json({ ok: true, operaciones: unificadas });
  } catch (err) {
    console.error('[nomina Biometrico API] Error en operaciones:', err);
    res.status(500).json({ error: err.message });
  }
});

router.put('/api/biometrico/operaciones', verificarAccesoCoordenadas, async (req, res) => {
  try {
    const { id, tipo, operacion, nombre_punto, direccion, radio } = req.body;
    if (!operacion) return res.status(400).json({ error: 'operacion requerida' });

    const parseCoord = (v, min, max) => {
      if (v === null || v === undefined || String(v).trim() === '') return null;
      const n = Number(String(v).replace(',', '.'));
      return Number.isFinite(n) && n >= min && n <= max ? n : NaN;
    };
    const lat = parseCoord(req.body.latitud, -90, 90);
    const lng = parseCoord(req.body.longitud, -180, 180);
    if (Number.isNaN(lat)) return res.status(400).json({ error: 'Latitud inválida (rango -90 a 90)' });
    if (Number.isNaN(lng)) return res.status(400).json({ error: 'Longitud inválida (rango -180 a 180)' });
    if ((lat === null) !== (lng === null)) return res.status(400).json({ error: 'Latitud y longitud deben diligenciarse juntas' });

    const dir = direccion && String(direccion).trim() ? String(direccion).trim().slice(0, 255) : null;
    const radioM = Number(radio) && Number(radio) > 0 ? Math.min(Math.max(Number(radio), 50), 2000) : 300;

    if (id || tipo === 'PUNTO') {
      const ptoNom = nombre_punto && String(nombre_punto).trim() ? String(nombre_punto).trim().slice(0, 150) : operacion;
      const [result] = await pool.execute(
        'UPDATE Maestro_Operaciones_Puntos SET nombre_punto = ?, direccion = ?, latitud = ?, longitud = ?, radio_metros = ? WHERE id = ?',
        [ptoNom, dir, lat, lng, radioM, id]
      );
      if (!result.affectedRows) return res.status(404).json({ error: 'Punto de operación no encontrado' });
    } else {
      const [result] = await pool.execute(
        'UPDATE Maestro_Operaciones SET DIRECCION = ?, LATITUD = ?, LONGITUD = ? WHERE `OPERACIÓN` = ?',
        [dir, lat, lng, operacion]
      );
      if (!result.affectedRows) return res.status(404).json({ error: 'Operación no encontrada' });
    }

    // Invalidar caché de georreferenciación
    _geoOpsCache = null;
    _geoOpsCacheTs = 0;

    res.json({ ok: true });
  } catch (err) {
    console.error('[nomina Biometrico API] Error al guardar coordenadas:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── Crear nuevo punto satélite de operación ──────────────────────────────────
router.post('/api/biometrico/operaciones/puntos', verificarAccesoCoordenadas, async (req, res) => {
  try {
    const { operacion, nombre_punto, direccion, ciudad, radio } = req.body;
    if (!operacion || !String(operacion).trim()) return res.status(400).json({ error: 'Operación requerida' });
    if (!nombre_punto || !String(nombre_punto).trim()) return res.status(400).json({ error: 'Nombre del punto requerido' });

    const parseCoord = (v, min, max) => {
      if (v === null || v === undefined || String(v).trim() === '') return null;
      const n = Number(String(v).replace(',', '.'));
      return Number.isFinite(n) && n >= min && n <= max ? n : NaN;
    };
    const lat = parseCoord(req.body.latitud, -90, 90);
    const lng = parseCoord(req.body.longitud, -180, 180);
    if (Number.isNaN(lat)) return res.status(400).json({ error: 'Latitud inválida (rango -90 a 90)' });
    if (Number.isNaN(lng)) return res.status(400).json({ error: 'Longitud inválida (rango -180 a 180)' });
    if ((lat === null) !== (lng === null)) return res.status(400).json({ error: 'Latitud y longitud deben diligenciarse juntas' });

    const dir = direccion && String(direccion).trim() ? String(direccion).trim().slice(0, 255) : null;
    const ciu = ciudad && String(ciudad).trim() ? String(ciudad).trim().slice(0, 100) : null;
    const radioM = Number(radio) && Number(radio) > 0 ? Math.min(Math.max(Number(radio), 50), 2000) : 300;

    const [result] = await pool.execute(`
      INSERT INTO Maestro_Operaciones_Puntos
      (operacion, nombre_punto, ciudad, direccion, latitud, longitud, radio_metros, activo, observaciones)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'Creado desde el panel de Nómina')
    `, [String(operacion).trim(), String(nombre_punto).trim(), ciu, dir, lat, lng, radioM]);

    _geoOpsCache = null;
    _geoOpsCacheTs = 0;

    res.json({ ok: true, id: result.insertId });
  } catch (err) {
    console.error('[nomina Biometrico API] Error al crear punto satélite:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── Desactivar punto satélite de operación ───────────────────────────────────
router.delete('/api/biometrico/operaciones/puntos/:id', verificarAccesoCoordenadas, async (req, res) => {
  try {
    const { id } = req.params;
    const [result] = await pool.execute(
      'UPDATE Maestro_Operaciones_Puntos SET activo = 0 WHERE id = ?',
      [id]
    );
    if (!result.affectedRows) return res.status(404).json({ error: 'Punto no encontrado' });

    _geoOpsCache = null;
    _geoOpsCacheTs = 0;

    res.json({ ok: true });
  } catch (err) {
    console.error('[nomina Biometrico API] Error al desactivar punto satélite:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/biometrico/trabajadores ─────────────────────────────────────────
router.get('/api/biometrico/trabajadores', verificarAccesoBiometricoAPI, async (req, res) => {
  try {
    const { isSstOnly } = req.usuarioInfo;
    const { whereFirma, whereVinc } = obtenerCondicionesClasificacionBiometrico(isSstOnly);

    const query = `
      SELECT 
        Identificacion AS identificacion, 
        MAX(Trabajador) AS nombre, 
        MAX(cargo) AS cargo, 
        MAX(operacion) AS operacion, 
        MAX(regional) AS regional, 
        'firma_corporativa' AS origen,
        CASE 
          WHEN MAX(area) = 'sst' THEN 'sst'
          WHEN MAX(area) = 'coordinadores' THEN 'coordinadores'
          WHEN MAX(area) = 'auxiliares_administrativos' THEN 'auxiliares_administrativos'
          ELSE NULL
        END AS clasificacion
      FROM Maestro_firma_corporativa
      WHERE ${whereFirma}
      GROUP BY Identificacion

      UNION ALL

      SELECT 
        v.Identificación AS identificacion, 
        MAX(v.Trabajador) AS nombre, 
        MAX(v.Cargo) AS cargo, 
        MAX(v.\`Operación\`) AS operacion, 
        MAX(v.Regional) AS regional, 
        'vinculacion' AS origen,
        CASE 
          WHEN MAX(v.Cargo) = 'AUXILIAR LOGISTICO' THEN 'auxiliares_logisticos'
          WHEN MAX(v.Cargo) = 'APRENDIZ' THEN 'aprendices'
          ELSE NULL
        END AS clasificacion
      FROM Maestro_Vinculación v
      WHERE ${whereVinc}
        AND v.Identificación IS NOT NULL
        AND v.Identificación NOT IN (
          SELECT Identificacion FROM Maestro_firma_corporativa WHERE Identificacion IS NOT NULL
        )
      GROUP BY v.Identificación
      ORDER BY nombre ASC
    `;

    const [rows] = await pool.execute(query);
    res.json({ ok: true, trabajadores: rows });
  } catch (err) {
    console.error('[nomina Biometrico API] Error en trabajadores:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/biometrico/marcaciones ──────────────────────────────────────────
// Incluye cálculo de distancia a la Operación asignada más reciente de Maestro_Vinculación
router.get('/api/biometrico/marcaciones', verificarAccesoBiometricoAPI, async (req, res) => {
  try {
    const { isSstOnly } = req.usuarioInfo;
    const { whereFirma, whereVinc } = obtenerCondicionesClasificacionBiometrico(isSstOnly);
    
    const { startDate, endDate, search, clasificacion, regional, operacion } = req.query;

    if (!startDate || !endDate) {
      return res.status(400).json({ error: 'Parámetros startDate y endDate requeridos' });
    }

    const startStr = `${startDate} 00:00:00`;
    const endStr = `${endDate} 23:59:59`;

    let filterSql = '';
    const filterParams = [];
    if (search) {
      filterSql += ' AND (m.identificacion LIKE ? OR m.trabajador COLLATE utf8mb4_0900_ai_ci LIKE ?)';
      filterParams.push(`%${search}%`, `%${search}%`);
    }
    const wSubquery = `
      SELECT
        Identificacion AS identificacion,
        CASE
          WHEN MAX(area) = 'sst' THEN 'sst'
          WHEN MAX(area) = 'coordinadores' THEN 'coordinadores'
          WHEN MAX(area) = 'auxiliares_administrativos' THEN 'auxiliares_administrativos'
          ELSE NULL
        END AS clasificacion,
        MAX(cargo) AS cargo,
        MAX(operacion) AS operacion,
        MAX(regional) AS regional
      FROM Maestro_firma_corporativa
      WHERE ${whereFirma}
      GROUP BY Identificacion

      UNION ALL

      SELECT
        v.Identificación AS identificacion,
        CASE
          WHEN MAX(v.Cargo) = 'AUXILIAR LOGISTICO' THEN 'auxiliares_logisticos'
          WHEN MAX(v.Cargo) = 'APRENDIZ' THEN 'aprendices'
          ELSE NULL
        END AS clasificacion,
        MAX(v.Cargo) AS cargo,
        MAX(v.\`Operación\`) AS operacion,
        MAX(v.Regional) AS regional
      FROM Maestro_Vinculación v
      WHERE ${whereVinc}
        AND v.Identificación IS NOT NULL
        AND v.Identificación NOT IN (
          SELECT Identificacion FROM Maestro_firma_corporativa WHERE Identificacion IS NOT NULL
        )
      GROUP BY v.Identificación
    `;

    const vOpSubquery = `
      SELECT mv.Identificación, MAX(mv.\`Operación\`) AS operacion_asignada
      FROM Maestro_Vinculación mv
      INNER JOIN (
        SELECT Identificación, MAX(\`Fecha de Ingreso\`) AS maxFecha
        FROM Maestro_Vinculación
        WHERE Identificación IS NOT NULL
        GROUP BY Identificación
      ) ult ON mv.Identificación = ult.Identificación AND mv.\`Fecha de Ingreso\` = ult.maxFecha
      GROUP BY mv.Identificación
    `;

    const query = `
      SELECT * FROM (
        SELECT
          m.id,
          m.identificacion,
          m.trabajador,
          m.tipo,
          m.score,
          m.latitud,
          m.longitud,
          m.precision_gps,
          m.es_manual,
          m.motivo,
          m.device_fingerprint,
          m.ip,
          m.fecha_hora,
          w.clasificacion,
          w.cargo,
          w.operacion,
          w.regional,
          v_op.operacion_asignada,
          op_asig.REGIONAL AS regional_asignada,
          op_asig.LATITUD AS op_lat,
          op_asig.LONGITUD AS op_lng
        FROM facial_marcaciones m
        INNER JOIN (${wSubquery}) w ON m.identificacion = w.identificacion
        LEFT JOIN (${vOpSubquery}) v_op ON m.identificacion = v_op.Identificación
        LEFT JOIN Maestro_Operaciones op_asig ON TRIM(v_op.operacion_asignada) = TRIM(op_asig.\`OPERACIÓN\`)
        WHERE m.fecha_hora >= ? AND m.fecha_hora <= ?
        ${filterSql}

        UNION ALL

        SELECT
          m.id,
          m.identificacion,
          m.trabajador,
          'SALIDA' AS tipo,
          NULL AS score,
          m.latitud_salida AS latitud,
          m.longitud_salida AS longitud,
          m.precision_gps_salida AS precision_gps,
          m.es_manual_salida AS es_manual,
          m.motivo_salida AS motivo,
          m.device_fingerprint,
          m.ip,
          m.fecha_salida AS fecha_hora,
          w.clasificacion,
          w.cargo,
          w.operacion,
          w.regional,
          v_op.operacion_asignada,
          op_asig.REGIONAL AS regional_asignada,
          op_asig.LATITUD AS op_lat,
          op_asig.LONGITUD AS op_lng
        FROM facial_marcaciones m
        INNER JOIN (${wSubquery}) w ON m.identificacion = w.identificacion
        LEFT JOIN (${vOpSubquery}) v_op ON m.identificacion = v_op.Identificación
        LEFT JOIN Maestro_Operaciones op_asig ON TRIM(v_op.operacion_asignada) = TRIM(op_asig.\`OPERACIÓN\`)
        WHERE m.fecha_hora >= ? AND m.fecha_hora <= ?
          AND m.fecha_salida IS NOT NULL
        ${filterSql}
      ) marcaciones
      ORDER BY fecha_hora DESC
    `;

    const params = [
      startStr, endStr, ...filterParams,
      startStr, endStr, ...filterParams
    ];

    const [rows] = await pool.execute(query, params);
    const enOperacionFiltrada = rows.filter(r => !operacion || r.operacion_asignada === operacion);
    const enRegionalFiltrada = rows.filter(r => !regional || (r.regional_asignada || r.regional) === regional);
    const contarPor = (lista, campo) => lista.reduce((acc, r) => {
      const valor = campo === 'regional' ? (r.regional_asignada || r.regional) : r.operacion_asignada;
      if (valor) acc[valor] = (acc[valor] || 0) + 1;
      return acc;
    }, {});
    const regionales = contarPor(enOperacionFiltrada.filter(r => !clasificacion || r.clasificacion === clasificacion), 'regional');
    const operaciones = contarPor(enRegionalFiltrada.filter(r => !clasificacion || r.clasificacion === clasificacion), 'operacion');
    const trabajadoresPorClasificacion = {};
    rows.filter(r => (!regional || (r.regional_asignada || r.regional) === regional) &&
      (!operacion || r.operacion_asignada === operacion)).forEach(r => {
      if (!trabajadoresPorClasificacion[r.clasificacion]) trabajadoresPorClasificacion[r.clasificacion] = new Set();
      trabajadoresPorClasificacion[r.clasificacion].add(String(r.identificacion));
    });
    const clasificaciones = Object.fromEntries(Object.entries(trabajadoresPorClasificacion).map(([k, ids]) => [k, ids.size]));
    const filasVisibles = rows.filter(r =>
      (!clasificacion || r.clasificacion === clasificacion) &&
      (!regional || (r.regional_asignada || r.regional) === regional) &&
      (!operacion || r.operacion_asignada === operacion)
    );
    const opsGeo = await cargarOperacionesGeo();

    const marcacionesConDistancia = filasVisibles.map(r => {
      const opAsig = String(r.operacion_asignada || '').trim().toUpperCase();
      let distM = null;
      let opLat = r.op_lat;
      let opLng = r.op_lng;
      let opPuntoNombre = null;
      let radioAsignado = RADIO_EN_SEDE_M;

      // Buscar todos los puntos (principales y satélites) de la operación asignada
      const puntosOpAsig = opsGeo.filter(
        op => String(op.operacion).trim().toUpperCase() === opAsig
      );

      if (puntosOpAsig.length > 0 && r.latitud != null && r.longitud != null) {
        let minDist = Infinity;
        let mejorPunto = null;
        for (const p of puntosOpAsig) {
          const d = calcularDistanciaMetros(r.latitud, r.longitud, p.lat, p.lng);
          if (d != null && d < minDist) {
            minDist = d;
            mejorPunto = p;
          }
        }
        if (mejorPunto) {
          distM = minDist;
          opLat = mejorPunto.lat;
          opLng = mejorPunto.lng;
          opPuntoNombre = mejorPunto.nombre_punto;
          radioAsignado = mejorPunto.radio || RADIO_EN_SEDE_M;
        }
      } else {
        distM = calcularDistanciaMetros(r.latitud, r.longitud, r.op_lat, r.op_lng);
      }

      return {
        ...r,
        op_lat: opLat,
        op_lng: opLng,
        op_punto_nombre: opPuntoNombre,
        distancia_metros: distM,
        ...operacionMasCercana(r, distM, opsGeo, radioAsignado),
      };
    });

    res.json({ ok: true, marcaciones: marcacionesConDistancia, counts: { regionales, operaciones, clasificaciones } });
  } catch (err) {
    console.error('[nomina Biometrico API] Error en marcaciones:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/biometrico/movimientos ──────────────────────────────────────────
router.get('/api/biometrico/movimientos', verificarAccesoBiometricoAPI, async (req, res) => {
  try {
    const { isSstOnly } = req.usuarioInfo;
    const { whereFirma, whereVinc } = obtenerCondicionesClasificacionBiometrico(isSstOnly);
    
    const { startDate, endDate, search, clasificacion } = req.query;

    if (!startDate || !endDate) {
      return res.status(400).json({ error: 'Parámetros startDate y endDate requeridos' });
    }

    const startStr = `${startDate} 00:00:00`;
    const endStr = `${endDate} 23:59:59`;

    const params = [startStr, endStr];

    let filterSql = '';
    if (search) {
      filterSql += ' AND (mov.identificacion LIKE ? OR mov.trabajador COLLATE utf8mb4_0900_ai_ci LIKE ?)';
      params.push(`%${search}%`, `%${search}%`);
    }
    if (clasificacion) {
      filterSql += ' AND w.clasificacion = ?';
      params.push(clasificacion);
    }

    const query = `
      SELECT 
        mov.id,
        mov.identificacion,
        mov.trabajador,
        mov.tipo,
        mov.estado,
        mov.lat_inicio,
        mov.lng_inicio,
        mov.lat_destino,
        mov.lng_destino,
        mov.direccion_destino,
        mov.ruta_dist_km,
        mov.ruta_tiempo_min,
        mov.fecha_inicio,
        mov.fecha_fin,
        mov.duracion_min,
        mov.distancia_real_km,
        mov.desvio_max_km,
        mov.velocidad_max_kmh,
        mov.velocidad_prom_kmh,
        mov.total_waypoints,
        mov.llego_destino,
        mov.device_fingerprint,
        mov.ip,
        mov.requiere_regreso,
        mov.tiempo_en_destino_min,
        COALESCE((SELECT wp.lat FROM facial_movimientos_waypoints wp WHERE wp.movimiento_id = mov.id ORDER BY wp.secuencia ASC LIMIT 1), mov.lat_inicio) AS punto_ini_lat,
        COALESCE((SELECT wp.lng FROM facial_movimientos_waypoints wp WHERE wp.movimiento_id = mov.id ORDER BY wp.secuencia ASC LIMIT 1), mov.lng_inicio) AS punto_ini_lng,
        COALESCE((SELECT wp.lat FROM facial_movimientos_waypoints wp WHERE wp.movimiento_id = mov.id ORDER BY wp.secuencia DESC LIMIT 1), mov.lat_destino) AS punto_fin_lat,
        COALESCE((SELECT wp.lng FROM facial_movimientos_waypoints wp WHERE wp.movimiento_id = mov.id ORDER BY wp.secuencia DESC LIMIT 1), mov.lng_destino) AS punto_fin_lng,
        w.clasificacion,
        w.cargo,
        w.operacion,
        w.regional
      FROM facial_movimientos mov
      INNER JOIN (
        SELECT 
          Identificacion AS identificacion, 
          CASE 
            WHEN MAX(area) = 'sst' THEN 'sst'
            WHEN MAX(area) = 'coordinadores' THEN 'coordinadores'
            WHEN MAX(area) = 'auxiliares_administrativos' THEN 'auxiliares_administrativos'
            ELSE NULL
          END AS clasificacion,
          MAX(cargo) AS cargo, 
          MAX(operacion) AS operacion, 
          MAX(regional) AS regional
        FROM Maestro_firma_corporativa
        WHERE ${whereFirma}
        GROUP BY Identificacion
        
        UNION ALL
        
        SELECT 
          v.Identificación AS identificacion, 
          CASE 
            WHEN MAX(v.Cargo) = 'AUXILIAR LOGISTICO' THEN 'auxiliares_logisticos'
            WHEN MAX(v.Cargo) = 'APRENDIZ' THEN 'aprendices'
            ELSE NULL
          END AS clasificacion,
          MAX(v.Cargo) AS cargo, 
          MAX(v.\`Operación\`) AS operacion, 
          MAX(v.Regional) AS regional
        FROM Maestro_Vinculación v
        WHERE ${whereVinc}
          AND v.Identificación IS NOT NULL
          AND v.Identificación NOT IN (
            SELECT Identificacion FROM Maestro_firma_corporativa WHERE Identificacion IS NOT NULL
          )
        GROUP BY v.Identificación
      ) w ON mov.identificacion = w.identificacion
      WHERE mov.fecha_inicio >= ? AND mov.fecha_inicio <= ?
      ${filterSql}
      ORDER BY mov.fecha_inicio DESC
    `;

    const [rows] = await pool.execute(query, params);
    const opsGeo = await cargarOperacionesGeo();
    const movimientos = rows.map(r => ({
      ...r,
      origen: operacionEnPunto(r.punto_ini_lat, r.punto_ini_lng, opsGeo),
      llegada: operacionEnPunto(r.punto_fin_lat, r.punto_fin_lng, opsGeo),
    }));
    res.json({ ok: true, movimientos });
  } catch (err) {
    console.error('[nomina Biometrico API] Error en movimientos:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/biometrico/movimientos/:id/waypoints ────────────────────────────
router.get('/api/biometrico/movimientos/:id/waypoints', verificarAccesoBiometricoAPI, async (req, res) => {
  try {
    const { isSstOnly } = req.usuarioInfo;
    const { whereFirma, whereVinc } = obtenerCondicionesClasificacionBiometrico(isSstOnly);
    const movimientoId = req.params.id;

    const query = `
      SELECT wp.*
      FROM facial_movimientos_waypoints wp
      INNER JOIN facial_movimientos mov ON wp.movimiento_id = mov.id
      INNER JOIN (
        SELECT Identificacion AS identificacion
        FROM Maestro_firma_corporativa
        WHERE ${whereFirma}
        GROUP BY Identificacion
        
        UNION ALL
        
        SELECT v.Identificación AS identificacion
        FROM Maestro_Vinculación v
        WHERE ${whereVinc}
          AND v.Identificación IS NOT NULL
          AND v.Identificación NOT IN (
            SELECT Identificacion FROM Maestro_firma_corporativa WHERE Identificacion IS NOT NULL
          )
        GROUP BY v.Identificación
      ) w ON mov.identificacion = w.identificacion
      WHERE wp.movimiento_id = ?
      ORDER BY wp.secuencia ASC
    `;

    const [rows] = await pool.execute(query, [movimientoId]);
    res.json({ ok: true, waypoints: rows });
  } catch (err) {
    console.error('[nomina Biometrico API] Error en waypoints:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── Reportes de asistencia biométrica ────────────────────────────────────────
const MOTIVO_CIERRE_AUTO = 'Cierre automático del sistema: turno prolongado sin registrar salida.';
const AREAS_REPORTE_ASISTENCIA = ['sst', 'coordinadores', 'auxiliares_administrativos'];
const FECHA_ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

function sumarDiasISO(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function normalizarTexto(s) {
  return String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

// ── GET /api/biometrico/reportes/cierres-automaticos ─────────────────────────
// Turnos cuya salida fue puesta por el sistema a las 23:59:59 porque el trabajador no marcó salida.
router.get('/api/biometrico/reportes/cierres-automaticos', verificarAccesoBiometricoAPI, async (req, res) => {
  try {
    const { isSstOnly } = req.usuarioInfo;
    const { whereFirma, whereVinc } = obtenerCondicionesClasificacionBiometrico(isSstOnly);
    const { startDate, endDate, search, clasificacion } = req.query;

    if (!FECHA_ISO_RE.test(startDate || '') || !FECHA_ISO_RE.test(endDate || '')) {
      return res.status(400).json({ error: 'Parámetros startDate y endDate (YYYY-MM-DD) requeridos' });
    }

    const params = [`${startDate} 00:00:00`, `${endDate} 23:59:59`, MOTIVO_CIERRE_AUTO];
    let filterSql = '';
    if (search) {
      filterSql += ' AND (m.identificacion LIKE ? OR m.trabajador COLLATE utf8mb4_0900_ai_ci LIKE ?)';
      params.push(`%${search}%`, `%${search}%`);
    }
    if (clasificacion) {
      filterSql += ' AND w.clasificacion = ?';
      params.push(clasificacion);
    }

    const query = `
      SELECT
        m.id,
        m.identificacion,
        m.trabajador,
        COALESCE(m.fecha_entrada, m.fecha_hora) AS fecha_entrada,
        m.fecha_salida,
        m.motivo_salida,
        w.clasificacion,
        w.cargo,
        w.operacion,
        w.regional
      FROM facial_marcaciones m
      INNER JOIN (
        SELECT
          Identificacion AS identificacion,
          MAX(area) AS clasificacion,
          MAX(cargo) AS cargo,
          MAX(operacion) AS operacion,
          MAX(regional) AS regional
        FROM Maestro_firma_corporativa
        WHERE ${whereFirma}
        GROUP BY Identificacion

        UNION ALL

        SELECT
          v.Identificación AS identificacion,
          CASE
            WHEN MAX(v.Cargo) = 'AUXILIAR LOGISTICO' THEN 'auxiliares_logisticos'
            WHEN MAX(v.Cargo) = 'APRENDIZ' THEN 'aprendices'
            ELSE NULL
          END AS clasificacion,
          MAX(v.Cargo) AS cargo,
          MAX(v.\`Operación\`) AS operacion,
          MAX(v.Regional) AS regional
        FROM Maestro_Vinculación v
        WHERE ${whereVinc}
          AND v.Identificación IS NOT NULL
          AND v.Identificación NOT IN (
            SELECT Identificacion FROM Maestro_firma_corporativa WHERE Identificacion IS NOT NULL
          )
        GROUP BY v.Identificación
      ) w ON m.identificacion = w.identificacion
      WHERE m.fecha_hora >= ? AND m.fecha_hora <= ?
        AND m.fecha_salida IS NOT NULL
        AND TIME(m.fecha_salida) = '23:59:59'
        AND m.motivo_salida = ?
        ${filterSql}
      ORDER BY m.fecha_hora DESC
    `;

    const [rows] = await pool.execute(query, params);
    res.json({ ok: true, cierres: rows });
  } catch (err) {
    console.error('[nomina Biometrico API] Error en cierres automáticos:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/biometrico/reportes/sin-registro ────────────────────────────────
// Días sin registro en Dynamic_Asistencia (ni asistencia ni novedad) para SST, coordinadores y
// auxiliares administrativos (lista de Maestro_firma_corporativa). Solo cuenta días entre el
// ingreso y el retiro del trabajador (Maestro_Vinculación), anteriores al día de hoy y que no sean
// domingo ni festivo (Maestro_Fechas.Estado = 'Festivo').
router.get('/api/biometrico/reportes/sin-registro', verificarAccesoBiometricoAPI, async (req, res) => {
  try {
    const { isSstOnly } = req.usuarioInfo;
    const { startDate, endDate, search, clasificacion } = req.query;

    if (!FECHA_ISO_RE.test(startDate || '') || !FECHA_ISO_RE.test(endDate || '') || startDate > endDate) {
      return res.status(400).json({ error: 'Rango de fechas inválido' });
    }
    if ((new Date(endDate) - new Date(startDate)) / 86400000 > 92) {
      return res.status(400).json({ error: 'El rango máximo del reporte es de 93 días' });
    }

    const hoy = fechaHoraBogota().slice(0, 10);
    const ultimoDia = endDate < hoy ? endDate : sumarDiasISO(hoy, -1);
    const vacio = { ok: true, dias: [], porTrabajador: [], resumen: { trabajadoresEvaluados: 0, trabajadores: 0, diasSinRegistro: 0, hasta: ultimoDia } };

    let areas = isSstOnly ? ['sst'] : AREAS_REPORTE_ASISTENCIA;
    if (clasificacion) areas = areas.filter(a => a === clasificacion);
    if (!areas.length || ultimoDia < startDate) return res.json(vacio);

    const [workers] = await pool.execute(
      `SELECT Identificacion AS identificacion, MAX(COALESCE(nombre, Trabajador)) AS trabajador,
              MAX(cargo) AS cargo, MAX(operacion) AS operacion, MAX(regional) AS regional, MAX(area) AS clasificacion
       FROM Maestro_firma_corporativa
       WHERE area IN (${areas.map(() => '?').join(',')}) AND Identificacion IS NOT NULL
       GROUP BY Identificacion`,
      areas
    );

    const q = normalizarTexto((search || '').trim());
    const lista = workers.filter(w => !q || normalizarTexto(`${w.identificacion} ${w.trabajador}`).includes(q));
    if (!lista.length) return res.json(vacio);

    const ids = lista.map(w => w.identificacion);
    const ph = ids.map(() => '?').join(',');

    // Vinculación más reciente de cada trabajador (ingreso y retiro acotan los días evaluados)
    const [vincs] = await pool.execute(
      `SELECT v.Identificación AS identificacion, v.Estado AS estado,
              DATE_FORMAT(v.\`Fecha de Ingreso\`, '%Y-%m-%d') AS ingreso,
              DATE_FORMAT(v.\`Fecha de Retiro\`, '%Y-%m-%d') AS retiro
       FROM Maestro_Vinculación v
       WHERE v.Identificación IN (${ph})
       ORDER BY v.\`Fecha de Ingreso\` DESC`,
      ids
    );
    const vincPorId = new Map();
    vincs.forEach(v => { if (!vincPorId.has(v.identificacion)) vincPorId.set(v.identificacion, v); });

    const [reg] = await pool.execute(
      `SELECT DISTINCT \`Cédula\` AS cedula, DATE_FORMAT(\`Día\`, '%Y-%m-%d') AS dia
       FROM Dynamic_Asistencia
       WHERE \`Cédula\` IN (${ph}) AND \`Día\` BETWEEN ? AND ?`,
      [...ids, startDate, ultimoDia]
    );
    const conRegistro = new Set(reg.map(r => `${r.cedula}|${r.dia}`));

    const [fest] = await pool.execute(
      "SELECT DATE_FORMAT(Fecha, '%Y-%m-%d') AS dia FROM Maestro_Fechas WHERE Estado = 'Festivo' AND Fecha BETWEEN ? AND ?",
      [startDate, ultimoDia]
    );
    const festivos = new Set(fest.map(f => f.dia));
    const esNoLaborable = iso => festivos.has(iso) || new Date(`${iso}T00:00:00Z`).getUTCDay() === 0;

    const dias = [];
    const porTrabajador = [];
    for (const w of lista) {
      const v = vincPorId.get(w.identificacion);
      let desde = startDate, hasta = ultimoDia;
      if (v?.ingreso && v.ingreso > desde) desde = v.ingreso;
      if (v?.estado === 'Retirado' && v.retiro && v.retiro < hasta) hasta = v.retiro;

      let evaluados = 0;
      const faltantes = [];
      for (let d = desde; d <= hasta; d = sumarDiasISO(d, 1)) {
        if (esNoLaborable(d)) continue;
        evaluados++;
        if (!conRegistro.has(`${w.identificacion}|${d}`)) faltantes.push(d);
      }
      if (!faltantes.length) continue;

      const base = {
        identificacion: w.identificacion,
        trabajador: w.trabajador,
        cargo: w.cargo,
        operacion: w.operacion,
        regional: w.regional,
        clasificacion: w.clasificacion,
      };
      faltantes.forEach(dia => dias.push({ ...base, dia }));
      porTrabajador.push({ ...base, diasSinRegistro: faltantes.length, diasEvaluados: evaluados, fechas: faltantes });
    }

    res.json({
      ok: true,
      dias,
      porTrabajador,
      resumen: { trabajadoresEvaluados: lista.length, trabajadores: porTrabajador.length, diasSinRegistro: dias.length, hasta: ultimoDia },
    });
  } catch (err) {
    console.error('[nomina Biometrico API] Error en reporte sin registro:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── API Cesantías ──────────────────────────────────────────────────────────
// Techo técnico de multer. El límite real por archivo es "Tamaño máximo de
// soportes (MB)" en Config_Parametros (se valida en crearSolicitudCesantias).
// Cloud Run no acepta peticiones de más de 32 MB en total.
const uploadCesantias = multer({ storage: multer.memoryStorage(), limits: { fileSize: 32 * 1024 * 1024 } });

router.get('/api/cesantias/motivos', async (req, res) => {
  try {
    const motivos = await obtenerMotivosCesantias();
    res.json({ ok: true, motivos });
  } catch (err) {
    console.error('[nomina Cesantias API] Error obteniendo motivos:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/api/cesantias/colaboradores', async (req, res) => {
  try {
    const q = req.query.q || '';
    const lista = await buscarColaboradoresCesantias(q);
    res.json({ ok: true, colaboradores: lista });
  } catch (err) {
    console.error('[nomina Cesantias API] Error buscando colaboradores:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/api/cesantias/fondos', async (req, res) => {
  try {
    const fondos = await obtenerFondosCesantias();
    res.json({ ok: true, fondos });
  } catch (err) {
    console.error('[nomina Cesantias API] Error obteniendo fondos:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/api/cesantias/ciudades-operacion', async (req, res) => {
  try {
    const operacion = req.query.operacion || '';
    const data = await obtenerCiudadYCiudadesPorOperacion(operacion);
    res.json({ ok: true, ...data });
  } catch (err) {
    console.error('[nomina Cesantias API] Error obteniendo ciudades por operación:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/api/cesantias/firma-previa/:identificacion', async (req, res) => {
  try {
    const { identificacion } = req.params;
    const data = await obtenerFirmaPreviaTrabajador(identificacion);
    res.json({ ok: true, ...data });
  } catch (err) {
    console.error('[nomina Cesantias API] Error buscando firma previa:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/api/cesantias/trabajador/:identificacion', async (req, res) => {
  try {
    const { identificacion } = req.params;
    const trabajador = await buscarTrabajadorCesantias(identificacion);
    if (!trabajador) return res.status(404).json({ ok: false, error: 'Trabajador no encontrado' });
    res.json({ ok: true, trabajador });
  } catch (err) {
    console.error('[nomina Cesantias API] Error buscando trabajador:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/api/cesantias', async (req, res) => {
  try {
    const { usuario, regional, operacion, estado, motivo, busqueda, fechaDesde, fechaHasta } = req.query;
    if (!usuario) return res.status(400).json({ ok: false, error: 'Parámetro ?usuario requerido' });

    let acceso = await computarAccesoNomina(usuario, 'Cesantias');
    if (!acceso) {
      const [uRows] = await pool.execute('SELECT Rol FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [usuario]);
      if (uRows.length && ['Nomina', 'Sistema', 'Juridica', 'Contratación', 'Control', 'Asistencial'].includes(uRows[0].Rol)) {
        acceso = { sinFiltro: true, rol: uRows[0].Rol };
      }
    }
    if (!acceso) return res.status(403).json({ ok: false, error: 'No autorizado para ver Cesantías' });

    const data = await listarSolicitudesCesantias({
      regional, operacion, estado, motivo, busqueda, fechaDesde, fechaHasta
    }, acceso);

    res.json({ ok: true, ...data });
  } catch (err) {
    console.error('[nomina Cesantias API] Error listando solicitudes:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/api/cesantias', uploadCesantias.any(), async (req, res) => {
  try {
    const body = req.body;
    const files = req.files || [];

    const resultado = await crearSolicitudCesantias({
      identificacion: body.identificacion,
      usuario: body.usuario,
      celular: body.celular || body.telefono,
      email: body.email,
      ciudad_solicitud: body.ciudad_solicitud,
      fondo_cesantias: body.fondo_cesantias,
      monto_solicitado: body.monto_solicitado,
      motivo_retiro: body.motivo_retiro,
      aplica_conyuge: body.aplica_conyuge === 'true' || body.aplica_conyuge === '1',
      institucion_educativa: body.institucion_educativa,
      programa_academico: body.programa_academico,
      semestre: body.semestre,
      nombre_beneficiario: body.nombre_beneficiario,
      identificacion_beneficiario: body.identificacion_beneficiario,
      usar_firma_previa: body.usar_firma_previa,
      firma_base64: body.firma_base64,
      usar_cedula_previa: body.usar_cedula_previa,
      url_cedula_previa: body.url_cedula_previa,
      raw_doc_cedula_previa: body.raw_doc_cedula_previa,
      labels_map: body.labels_map,
      ip_cliente: req.ip || req.headers['x-forwarded-for'],
    }, files);

    res.json({ ok: true, ...resultado });
  } catch (err) {
    console.error('[nomina Cesantias API] Error creando solicitud:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/api/cesantias/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const detalle = await obtenerDetalleCesantia(id);
    if (!detalle) return res.status(404).json({ ok: false, error: 'Solicitud no encontrada' });
    res.json({ ok: true, data: detalle });
  } catch (err) {
    console.error('[nomina Cesantias API] Error obteniendo detalle:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/api/cesantias/:id/estado', async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario, estado, observaciones } = req.body;
    if (!usuario || !estado) return res.status(400).json({ ok: false, error: 'usuario y estado son requeridos' });

    const [uRows] = await pool.execute('SELECT Rol FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [usuario]);
    if (!uRows.length) return res.status(403).json({ ok: false, error: 'Usuario no válido' });
    const rol = uRows[0].Rol;

    const resEstado = await actualizarEstadoCesantia(id, estado, usuario, observaciones, rol);
    res.json({ ok: true, ...resEstado });
  } catch (err) {
    console.error('[nomina Cesantias API] Error actualizando estado:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Recordatorio por correo a Jurídica de una solicitud Validada sin aprobar ni devolver
router.post('/api/cesantias/:id/recordar-juridica', async (req, res) => {
  try {
    const { usuario } = req.body;
    if (!usuario) return res.status(400).json({ ok: false, error: 'usuario es requerido' });
    const acceso = await computarAccesoNomina(usuario, 'Cesantias');
    if (!acceso) {
      const [uRows] = await pool.execute('SELECT Rol FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [usuario]);
      if (!uRows.length || !['Nomina', 'Sistema', 'Juridica', 'Contratación', 'Control', 'Asistencial'].includes(uRows[0].Rol)) {
        return res.status(403).json({ ok: false, error: 'No autorizado para Cesantías' });
      }
    }
    const r = await recordarJuridicaCesantia(req.params.id, usuario);
    res.json(r);
  } catch (err) {
    console.error('[nomina Cesantias API] Error enviando recordatorio a Jurídica:', err.message);
    res.status(400).json({ ok: false, error: err.message });
  }
});

// Corrección de documentos de una solicitud Devuelta (quitar uno y cargar otro)
router.post('/api/cesantias/:id/documentos', uploadCesantias.single('archivo'), async (req, res) => {
  try {
    const { usuario, tipo, etiqueta } = req.body;
    const [uRows] = await pool.execute('SELECT Rol FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [usuario || '']);
    if (!uRows.length) return res.status(403).json({ ok: false, error: 'Usuario no válido' });
    const r = await agregarDocumentoCesantia(req.params.id, { tipo, etiqueta }, req.file, usuario, uRows[0].Rol);
    res.json(r);
  } catch (err) {
    console.error('[nomina Cesantias API] Error agregando documento:', err.message);
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.delete('/api/cesantias/:id/documentos/:idDoc', async (req, res) => {
  try {
    const usuario = req.query.usuario || '';
    const [uRows] = await pool.execute('SELECT Rol FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [usuario]);
    if (!uRows.length) return res.status(403).json({ ok: false, error: 'Usuario no válido' });
    const r = await quitarDocumentoCesantia(req.params.id, req.params.idDoc, usuario, uRows[0].Rol);
    res.json(r);
  } catch (err) {
    console.error('[nomina Cesantias API] Error quitando documento:', err.message);
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.post('/api/cesantias/:id/tramitar', uploadCesantias.single('comprobante'), async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario, observaciones, medio_pago } = req.body;
    if (!usuario) return res.status(400).json({ ok: false, error: 'Parámetro usuario es requerido' });
    if (!medio_pago) return res.status(400).json({ ok: false, error: 'Debe seleccionar el medio de pago o entrega' });
    if (!req.file) return res.status(400).json({ ok: false, error: 'Debe adjuntar el archivo de comprobante de autorización' });

    const [uRows] = await pool.execute('SELECT Rol FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [usuario]);
    if (!uRows.length) return res.status(403).json({ ok: false, error: 'Usuario no válido' });
    const rol = uRows[0].Rol;

    const resultado = await tramitarSolicitudCesantias({
      idCesantia: id,
      usuario,
      file: req.file,
      observaciones: observaciones || '',
      medio_pago,
      rolUsuario: rol
    });

    res.json({ ok: true, ...resultado });
  } catch (err) {
    console.error('[nomina Cesantias API] Error tramitando solicitud:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.delete('/api/cesantias/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ ok: false, error: 'Parámetro ?usuario requerido' });

    const [uRows] = await pool.execute('SELECT Rol FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [usuario]);
    if (!uRows.length) return res.status(403).json({ ok: false, error: 'Usuario no válido' });
    const rol = uRows[0].Rol;

    const resEliminar = await eliminarSolicitudCesantias(id, usuario, rol);
    res.json(resEliminar);
  } catch (err) {
    console.error('[nomina Cesantias API] Error eliminando solicitud:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/api/cesantias/:id/firma', async (req, res) => {
  try {
    const { id } = req.params;
    const { firma_base64 } = req.body;
    if (!firma_base64) return res.status(400).json({ ok: false, error: 'firma_base64 requerida' });

    const resultado = await registrarFirmaTrabajador(id, firma_base64, req.ip || req.headers['x-forwarded-for']);
    res.json({ ok: true, ...resultado });
  } catch (err) {
    console.error('[nomina Cesantias API] Error registrando firma:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/api/cesantias/:id/generar-pdf', async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario } = req.body;
    const resultado = await generarYGuardarPDFCesantias(id, usuario || 'sistema');
    res.json({ ok: true, ...resultado });
  } catch (err) {
    console.error('[nomina Cesantias API] Error generando PDF:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ── ASISTENCIA Y NOVEDADES API ──────────────────────────────────────────────
const uploadAsistencia = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

async function verificarAccesoAsistenciaAPI(req, res, next) {
  try {
    let usuario = req.query.usuario || (req.body && req.body.usuario) || req.headers['x-usuario'];
    if (typeof usuario === 'string') usuario = usuario.trim();
    if (!usuario) return res.status(401).json({ ok: false, error: 'Usuario no proporcionado' });
    const acceso = await computarAccesoNomina(usuario, 'Asistencia');
    if (!acceso) return res.status(403).json({ ok: false, error: 'No tienes permisos para Asistencia y Novedades' });
    req.accesoAsistencia = acceso;
    req.usuarioId = usuario;
    req.usuarioRol = acceso.rol;
    next();
  } catch (err) {
    console.error('[verificarAccesoAsistenciaAPI]', err);
    res.status(500).json({ ok: false, error: err.message });
  }
}

// ── Control de quincena (controlQuincena.js) ────────────────────────────
// Tablero por operación y día: plantilla de la quincena, pendientes, duplicados y conflictos.
// Con ?operacion= y detalle=1 trae la planilla persona × día.
router.get('/api/asistencia/control', verificarAccesoAsistenciaAPI, async (req, res) => {
  try {
    const { fecha, regional, operacion, detalle } = req.query;
    const datos = await obtenerControlQuincena(req.accesoAsistencia, {
      fecha, regional: regional || '', operacion: operacion || '', detalle: detalle === '1' && !!operacion
    });
    res.json({ ok: true, ...datos });
  } catch (err) {
    console.error('[GET /api/asistencia/control]', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Acomoda Nuevo / Retirado / Traslado de una persona o de toda la plantilla de una operación en la
// quincena (rellenoAsistencia.js). Solo cambia lo que no cuadra con las fechas de vinculación y traslados.
router.post('/api/asistencia/control/acomodar', verificarAccesoAsistenciaAPI, async (req, res) => {
  try {
    const { identificacion, operacion, fecha } = req.body;
    const acceso = req.accesoAsistencia;
    const P = require('../services/plantillaAsistencia');
    const q = P.quincenaDe(P.FECHA_RE.test(fecha || '') ? fecha : P.hoyColombia());
    let ids = [];
    if (operacion) {
      if (!acceso.sinFiltro && !acceso.operacionesFiltro.includes(operacion)) {
        return res.status(403).json({ ok: false, error: 'No tiene acceso a esta operación' });
      }
      const personas = await P.cargarTramos({ desde: q.desde, hasta: q.hasta, operaciones: [operacion] });
      ids = [...personas.keys()].map(Number);
    } else if (identificacion) {
      const personas = await P.cargarTramos({ desde: q.desde, hasta: q.hasta, identificaciones: [Number(identificacion)] });
      const p = personas.get(String(Number(identificacion)));
      if (!p) return res.status(404).json({ ok: false, error: 'La persona no tiene vinculación en esa quincena' });
      if (!acceso.sinFiltro && !p.tramos.some(t => acceso.operacionesFiltro.includes(t.operacion))) {
        return res.status(403).json({ ok: false, error: 'No tiene acceso a la operación de esta persona' });
      }
      ids = [p.identificacion];
    } else {
      return res.status(400).json({ ok: false, error: 'Indique la persona o la operación' });
    }
    const r = await sincronizarRelleno({ desde: q.desde, hasta: q.hasta, identificaciones: ids });
    console.log(`[asistencia/control] ${req.usuarioId} acomodó ${operacion || identificacion} (${q.nombre}): +${r.insertados} / -${r.eliminados}`);
    res.json({ ok: true, insertados: r.insertados, eliminados: r.eliminados, conflictos: r.conflictos.length });
  } catch (err) {
    console.error('[POST /api/asistencia/control/acomodar]', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// 1. Catálogo de novedades
router.get('/api/asistencia/novedades', verificarAccesoAsistenciaAPI, async (req, res) => {
  try {
    const catalogo = await obtenerCatalogoNovedades(req.usuarioRol);
    res.json({ ok: true, ...catalogo });
  } catch (err) {
    console.error('[GET /api/asistencia/novedades]', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// 1b. Áreas por operación (Config_Area donde ADMINISTRATIVO = 'V')
router.get('/api/asistencia/areas', verificarAccesoAsistenciaAPI, async (req, res) => {
  try {
    const { operacion } = req.query;
    if (!operacion) return res.json({ ok: true, areas: [] });
    const areas = await obtenerAreasOperacion(operacion);
    res.json({ ok: true, areas });
  } catch (err) {
    console.error('[GET /api/asistencia/areas]', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// 1c. Catálogo de diagnósticos CIE-10 (Config_Diagnostico)
// TODO: Cuando se retire AppSheet, eliminar la columna 'Diagnostico' de Dynamic_Asistencia
// ya que el dato se resuelve únicamente mediante 'Cod Diagnostico' (JOIN con Config_Diagnostico.Cod).
router.get('/api/asistencia/diagnosticos', verificarAccesoAsistenciaAPI, async (req, res) => {
  try {
    const q = (req.query.q || '').trim().toUpperCase();
    if (!q || q.length < 2) {
      return res.json({ ok: true, diagnosticos: [] });
    }
    const [rows] = await pool.query(
      'SELECT Cod as cod, `Descripción` as descripcion FROM Config_Diagnostico WHERE UPPER(Cod) LIKE ? OR UPPER(`Descripción`) LIKE ? LIMIT 35',
      [`${q}%`, `%${q}%`]
    );
    res.json({ ok: true, diagnosticos: rows });
  } catch (err) {
    console.error('[GET /api/asistencia/diagnosticos]', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// 2. Colaboradores por operación y área (Maestro_Vinculación + Maestro_Segmentación)
router.get('/api/asistencia/trabajadores', verificarAccesoAsistenciaAPI, async (req, res) => {
  try {
    const { operacion, area, q, esApoyo, tipoEvento } = req.query;
    const acceso = req.accesoAsistencia;
    const paramsCfg = await obtenerParametrosAsistencia();
    const rolNorm = (req.usuarioRol || '').toLowerCase().trim();
    const puedeVerRetirados = (paramsCfg.rolesRegistrarRetirados || []).map(r => r.toLowerCase().trim()).includes(rolNorm);
    const puedeExcluirCargos = (paramsCfg.rolesExencionCargosAsistencia || []).map(r => r.toLowerCase().trim()).includes(rolNorm);

    const trabajadores = await buscarTrabajadoresVinculacion({
      operacion: operacion || null,
      area: area || null,
      operacionesPermitidas: acceso.sinFiltro ? [] : acceso.operacionesFiltro,
      q: q || '',
      puedeVerRetirados,
      esApoyo: String(esApoyo || '').toLowerCase() === 'true' || String(esApoyo || '') === '1',
      tipoEvento: tipoEvento || 'Asistencia',
      puedeExcluirCargos,
      cargosExcluidos: paramsCfg.cargosExcluidosAsistencia || []
    });
    res.json({ ok: true, trabajadores });
  } catch (err) {
    console.error('[GET /api/asistencia/trabajadores]', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// 3. Métricas y conteos interactivos para filtros de asistencia
router.get('/api/asistencia/metricas', verificarAccesoAsistenciaAPI, async (req, res) => {
  try {
    const { anio, quincena, dia, regional, operacion, area, novedad, busqueda } = req.query;
    const acceso = req.accesoAsistencia;

    if (operacion && !acceso.sinFiltro && !acceso.operacionesFiltro.includes(operacion)) {
      return res.status(403).json({ ok: false, error: 'No tienes permiso para consultar esta operación' });
    }

    const metricas = await obtenerMetricasAsistencia({
      operacionesPermitidas: acceso.sinFiltro ? [] : acceso.operacionesFiltro,
      anio: anio || '2026',
      quincena: quincena || '',
      dia: dia || '',
      regional: regional || '',
      operacion: operacion || '',
      area: operacion ? (area || '') : '',
      novedad: novedad || '',
      busqueda: busqueda || ''
    });

    res.json({ ok: true, ...metricas });
  } catch (err) {
    console.error('[GET /api/asistencia/metricas]', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// 4. Listar registros de asistencia y novedades
router.get('/api/asistencia/registros', verificarAccesoAsistenciaAPI, async (req, res) => {
  try {
    const { anio, quincena, dia, regional, operacion, area, fechaInicio, fechaFin, novedad, busqueda, ticket, pagina, limite } = req.query;
    const acceso = req.accesoAsistencia;

    // Validación de seguridad de operación
    if (operacion && !acceso.sinFiltro && !acceso.operacionesFiltro.includes(operacion)) {
      return res.status(403).json({ ok: false, error: 'No tienes permiso para consultar esta operación' });
    }

    const data = await listarAsistencias({
      operacionesPermitidas: acceso.sinFiltro ? [] : acceso.operacionesFiltro,
      anio: anio || '',
      quincena: quincena || '',
      dia: dia || '',
      regional: regional || '',
      operacion: operacion || '',
      area: operacion ? (area || '') : '',
      fechaInicio: fechaInicio || '',
      fechaFin: fechaFin || '',
      novedad: novedad || '',
      busqueda: busqueda || '',
      ticket: ticket || '',
      pagina: pagina || 1,
      limite: limite || 50
    });

    res.json({ ok: true, ...data });
  } catch (err) {
    console.error('[GET /api/asistencia/registros]', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// 4. Registro de asistencia diaria (múltiples trabajadores en un día)
router.post('/api/asistencia/diaria', verificarAccesoAsistenciaAPI, async (req, res) => {
  try {
    const {
      operacion, area, novedad, prefijoNovedad, dia,
      horaEntrada, horaSalida, trabajadoresIds,
      apoyoOtraOperacion, operacionApoya, observaciones, ticketId
    } = req.body;

    const acceso = req.accesoAsistencia;
    if (!acceso.sinFiltro && !acceso.operacionesFiltro.includes(operacion)) {
      return res.status(403).json({ ok: false, error: 'No tienes permiso para registrar en esta operación' });
    }

    const resultado = await registrarAsistenciaDiaria({
      operacion,
      area,
      novedad: novedad || 'Asistencia',
      prefijoNovedad: prefijoNovedad || 'SI',
      dia,
      horaEntrada,
      horaSalida,
      trabajadoresIds: Array.isArray(trabajadoresIds) ? trabajadoresIds : JSON.parse(trabajadoresIds || '[]'),
      apoyoOtraOperacion: apoyoOtraOperacion || 'NO',
      operacionApoya: operacionApoya || null,
      observaciones: observaciones || null,
      ticketId: ticketId || null,
      usuario: req.usuarioId,
      rol: req.usuarioRol
    });

    res.json({ ok: true, ...resultado });
  } catch (err) {
    if (!err.validacion) console.error('[POST /api/asistencia/diaria]', err);
    res.status(err.validacion ? 400 : 500).json({ ok: false, error: err.message });
  }
});

// 5. Registro de novedad por rango de fechas (con carga de archivos)
router.post('/api/asistencia/novedad', uploadAsistencia.fields([
  { name: 'soporte', maxCount: 1 },
  { name: 'incapacidad', maxCount: 1 },
  { name: 'historiaClinica', maxCount: 1 }
]), verificarAccesoAsistenciaAPI, async (req, res) => {
  try {
    const {
      trabajadorIdentificacion, operacion, area, novedad, prefijoNovedad,
      diaInicio, diaFin, codDiagnostico, diagnostico, tipoIncapacidad, observaciones,
      operacionApoya, apoyoOtraOperacion
    } = req.body;

    // Adjuntos obligatorios según Config_Asistencia (antes de subir archivos)
    const diasNovedad = diaInicio && diaFin
      ? Math.round((new Date(diaFin + 'T12:00:00Z') - new Date(diaInicio + 'T12:00:00Z')) / 86400000) + 1
      : 1;
    await validarAdjuntosNovedad({
      novedad,
      tipoIncapacidad,
      dias: diasNovedad,
      tieneSoporte: !!(req.files && req.files.soporte && req.files.soporte[0]),
      tieneIncapacidad: !!(req.files && req.files.incapacidad && req.files.incapacidad[0]),
      tieneHistoria: !!(req.files && req.files.historiaClinica && req.files.historiaClinica[0])
    });

    let urlSoporte = null;
    let urlIncapacidad = null;
    let urlHistoriaClinica = null;

    if (req.files) {
      if (req.files.soporte && req.files.soporte[0]) {
        const file = req.files.soporte[0];
        let sopPrefijo = 'SOP';
        try {
          const [docRows] = await pool.query(`
            SELECT cdt.Prefijo 
            FROM Config_Asistencia ca 
            JOIN Config_Doc_Trabajador cdt ON ca.TipoDocumento = cdt.Id 
            WHERE ca.Novedad = ? LIMIT 1
          `, [novedad]);
          if (docRows.length && docRows[0].Prefijo) {
            sopPrefijo = docRows[0].Prefijo;
          }
        } catch (ePref) {
          console.warn('[POST /api/asistencia/novedad] Error consultando prefijo doc soporte:', ePref.message);
        }
        urlSoporte = await subirArchivoCloudDocs(trabajadorIdentificacion, sopPrefijo, file.buffer, file.originalname, file.mimetype);
      }
      if (req.files.incapacidad && req.files.incapacidad[0]) {
        const file = req.files.incapacidad[0];
        let incPrefijo = 'INC';
        if (tipoIncapacidad) {
          try {
            const [caRows] = await pool.query(
              "SELECT `Prefijo Novedad` AS prefijo FROM Config_Asistencia WHERE Novedad = ? AND Evento = 'Incapacidad' LIMIT 1",
              [tipoIncapacidad]
            );
            if (caRows.length && caRows[0].prefijo) {
              incPrefijo = caRows[0].prefijo;
            }
          } catch (eIncPref) {}
        }
        urlIncapacidad = await subirArchivoCloudDocs(trabajadorIdentificacion, incPrefijo, file.buffer, file.originalname, file.mimetype);
      }
      if (req.files.historiaClinica && req.files.historiaClinica[0]) {
        const file = req.files.historiaClinica[0];
        urlHistoriaClinica = await subirArchivoCloudDocs(trabajadorIdentificacion, 'HC', file.buffer, file.originalname, file.mimetype);
      }
    }

    const { trabajadoresIds, dia } = req.body;

    // Verificar si la novedad requiere Fecha Final (es rango) según Config_Asistencia
    const [cfgNov] = await pool.query('SELECT \`Fecha Final\` AS requiereFechaFinal FROM Config_Asistencia WHERE Novedad = ? LIMIT 1', [novedad]);
    const esRango = cfgNov.length && String(cfgNov[0].requiereFechaFinal || '').trim().toUpperCase() === 'SI';

    let resultado;
    if (esRango) {
      resultado = await registrarNovedadPorRango({
        trabajadorIdentificacion,
        operacion,
        area,
        novedad,
        prefijoNovedad,
        diaInicio,
        diaFin: diaFin || diaInicio,
        codDiagnostico,
        diagnostico,
        tipoIncapacidad,
        urlSoporte,
        urlIncapacidad,
        urlHistoriaClinica,
        observaciones,
        usuario: req.usuarioId,
        rol: req.usuarioRol
      });
    } else {
      let idsColab = [];
      if (trabajadoresIds) {
        idsColab = Array.isArray(trabajadoresIds) ? trabajadoresIds : JSON.parse(trabajadoresIds || '[]');
      } else if (trabajadorIdentificacion) {
        idsColab = [trabajadorIdentificacion];
      }

      resultado = await registrarNovedadDia({
        trabajadoresIds: idsColab,
        operacion,
        area,
        novedad,
        prefijoNovedad,
        dia: dia || diaInicio,
        codDiagnostico,
        diagnostico,
        tipoIncapacidad,
        urlSoporte,
        urlIncapacidad,
        urlHistoriaClinica,
        observaciones,
        operacionApoya,
        apoyoOtraOperacion,
        usuario: req.usuarioId,
        rol: req.usuarioRol
      });
    }

    res.json({ ok: true, ...resultado });
  } catch (err) {
    if (!err.validacion) console.error('[POST /api/asistencia/novedad]', err);
    res.status(err.validacion ? 400 : 500).json({ ok: false, error: err.message });
  }
});

// 5b. Registro rápido (registroRapidoAsistencia.js): una cédula + novedad + día/rango con el ticket
// en Observaciones. Solo Roles_Registro_Rapido (Config_Parametros nomina/Asistencia, por defecto Sistema).
async function verificarRegistroRapido(req, res, next) {
  try {
    if (!(await RegistroRapido.puedeRegistroRapido(req.usuarioRol))) {
      return res.status(403).json({ ok: false, error: 'Su rol no tiene permiso para el registro rápido' });
    }
    next();
  } catch (err) {
    console.error('[verificarRegistroRapido]', err);
    res.status(500).json({ ok: false, error: err.message });
  }
}

router.get('/api/asistencia/registro-rapido/catalogo', verificarAccesoAsistenciaAPI, verificarRegistroRapido, async (req, res) => {
  try {
    res.json({ ok: true, novedades: await RegistroRapido.catalogoRegistroRapido(req.usuarioRol) });
  } catch (err) {
    console.error('[GET /api/asistencia/registro-rapido/catalogo]', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/api/asistencia/registro-rapido/ticket', verificarAccesoAsistenciaAPI, verificarRegistroRapido, async (req, res) => {
  try {
    const ticket = await RegistroRapido.buscarTicket(req.query.ticket);
    const puedeResponder = !!ticket && await RegistroRapido.puedeResolverTickets(req.usuarioRol);
    res.json({ ok: true, ticket, puedeResponder });
  } catch (err) {
    console.error('[GET /api/asistencia/registro-rapido/ticket]', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/api/asistencia/registro-rapido/colaborador', verificarAccesoAsistenciaAPI, verificarRegistroRapido, async (req, res) => {
  try {
    // identificaciones: una o varias cédulas separadas por coma
    const { desde } = req.query;
    const P = require('../services/plantillaAsistencia');
    const cedulas = RegistroRapido.parsearCedulas(req.query.identificaciones);
    if (!cedulas.length || !P.FECHA_RE.test(desde || '')) {
      return res.status(400).json({ ok: false, error: 'Cédula o fecha inválida' });
    }
    if (cedulas.length > RegistroRapido.MAX_CEDULAS) {
      return res.status(400).json({ ok: false, error: `Máximo ${RegistroRapido.MAX_CEDULAS} cédulas` });
    }
    const hasta = P.FECHA_RE.test(req.query.hasta || '') && req.query.hasta >= desde ? req.query.hasta : desde;
    if (P.diasEntre(desde, hasta).length > 31) return res.status(400).json({ ok: false, error: 'Máximo 31 días' });
    const colaboradores = [];
    for (const cedula of cedulas) colaboradores.push(await RegistroRapido.resolverColaborador(cedula, desde, hasta));
    res.json({ ok: true, colaboradores });
  } catch (err) {
    console.error('[GET /api/asistencia/registro-rapido/colaborador]', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/api/asistencia/registro-rapido', verificarAccesoAsistenciaAPI, verificarRegistroRapido, async (req, res) => {
  try {
    const { identificaciones, novedad, desde, hasta, horaEntrada, horaSalida, ticket, nota, respuesta } = req.body;
    const resultado = await RegistroRapido.registrarRapido({
      identificaciones, novedad, desde, hasta, horaEntrada, horaSalida, ticket, nota, respuesta,
      baseUrl: process.env.BASE_URL || `${req.protocol}://${req.get('host')}`,
      usuario: req.usuarioId, rol: req.usuarioRol
    });
    res.json({ ok: true, ...resultado });
  } catch (err) {
    if (!err.validacion) console.error('[POST /api/asistencia/registro-rapido]', err);
    res.status(err.validacion ? 400 : 500).json({ ok: false, error: err.message });
  }
});

// 6. Editar registro de asistencia
// Área de un registro de Nuevo / Retirado / Traslado (se permite aunque Nómina haya bloqueado)
router.put('/api/asistencia/:id/area', verificarAccesoAsistenciaAPI, async (req, res) => {
  try {
    const acceso = req.accesoAsistencia;
    const r = await editarAreaRelleno({
      idAsistencia: req.params.id,
      area: req.body.area,
      operacionesPermitidas: acceso.operacionesFiltro,
      sinFiltro: acceso.sinFiltro
    });
    res.json(r);
  } catch (err) {
    if (!err.validacion) console.error('[PUT /api/asistencia/:id/area]', err);
    res.status(err.validacion ? 400 : 500).json({ ok: false, error: err.message });
  }
});

router.put('/api/asistencia/:id', verificarAccesoAsistenciaAPI, async (req, res) => {
  try {
    const idAsistencia = req.params.id;
    const {
      horaEntrada, horaSalida, horaLlegada, novedad, prefijoNovedad, area,
      disponible1, areaApoyo,
      apoyoOtraOperacion, operacionApoya, tipoIncapacidad,
      codDiagnostico, diagnostico, observaciones, ticketId
    } = req.body;
    const acceso = req.accesoAsistencia;

    const resultado = await editarRegistroAsistencia({
      idAsistencia,
      horaEntrada: horaEntrada || horaLlegada,
      horaSalida,
      novedad,
      prefijoNovedad,
      area,
      disponible1: disponible1 !== undefined ? disponible1 : areaApoyo,
      apoyoOtraOperacion,
      operacionApoya,
      tipoIncapacidad,
      codDiagnostico,
      diagnostico,
      observaciones,
      ticketId: ticketId || null,
      usuario: req.usuarioId,
      rol: req.usuarioRol,
      operacionesPermitidas: acceso.operacionesFiltro,
      sinFiltro: acceso.sinFiltro
    });
    res.json(resultado);
  } catch (err) {
    console.error('[PUT /api/asistencia/:id]', err);
    res.status(400).json({ ok: false, error: err.message });
  }
});

// 7. Eliminar registro de asistencia
router.delete('/api/asistencia/:id', verificarAccesoAsistenciaAPI, async (req, res) => {
  try {
    const idAsistencia = req.params.id;
    const acceso = req.accesoAsistencia;

    const resultado = await eliminarRegistroAsistencia({
      ticketId: (req.body && req.body.ticketId) || req.query.ticketId || null,
      idAsistencia,
      usuario: req.usuarioId,
      rol: req.usuarioRol,
      operacionesPermitidas: acceso.operacionesFiltro,
      sinFiltro: acceso.sinFiltro
    });
    res.json(resultado);
  } catch (err) {
    console.error('[DELETE /api/asistencia/:id]', err);
    res.status(400).json({ ok: false, error: err.message });
  }
});

// 8. Eliminar registros de asistencia en lote
router.post('/api/asistencia/eliminar-lote', verificarAccesoAsistenciaAPI, async (req, res) => {
  try {
    const { ids } = req.body;
    const acceso = req.accesoAsistencia;

    const resultado = await eliminarRegistrosAsistenciaLote({
      idsAsistencia: ids,
      usuario: req.usuarioId,
      rol: req.usuarioRol,
      operacionesPermitidas: acceso.operacionesFiltro,
      sinFiltro: acceso.sinFiltro
    });
    res.json(resultado);
  } catch (err) {
    console.error('[POST /api/asistencia/eliminar-lote]', err);
    res.status(400).json({ ok: false, error: err.message });
  }
});

// 9. Subpestaña "Solicitudes Administrativos" (tickets de Asistencia/Biometrico para cargos administrativos)
router.get('/api/asistencia/tickets-admin', verificarAccesoAsistenciaAPI, async (req, res) => {
  try {
    const paramsCfg = await obtenerParametrosAsistencia();
    const acceso = req.accesoAsistencia;
    const resultado = await TicketsAsisAdmin.listarTicketsAdmin({
      estado: req.query.estado !== undefined ? req.query.estado : 'En Proceso',
      modulo: req.query.modulo || '',
      buscar: req.query.buscar || '',
      rol: req.usuarioRol,
      operacionesPermitidas: acceso.operacionesFiltro,
      sinFiltro: acceso.sinFiltro,
      paramsCfg
    });
    res.json(resultado);
  } catch (err) {
    console.error('[GET /api/asistencia/tickets-admin]', err);
    res.status(403).json({ ok: false, error: err.message });
  }
});

router.get('/api/asistencia/tickets-admin/:ticket', verificarAccesoAsistenciaAPI, async (req, res) => {
  try {
    const paramsCfg = await obtenerParametrosAsistencia();
    const acceso = req.accesoAsistencia;
    const resultado = await TicketsAsisAdmin.obtenerDetalleTicketAdmin({
      ticketId: req.params.ticket,
      desde: req.query.desde || '',
      hasta: req.query.hasta || '',
      rol: req.usuarioRol,
      operacionesPermitidas: acceso.operacionesFiltro,
      sinFiltro: acceso.sinFiltro,
      paramsCfg
    });
    res.json(resultado);
  } catch (err) {
    console.error('[GET /api/asistencia/tickets-admin/:ticket]', err);
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.post('/api/asistencia/tickets-admin/:ticket/cerrar', verificarAccesoAsistenciaAPI, async (req, res) => {
  try {
    const paramsCfg = await obtenerParametrosAsistencia();
    const { estado, observaciones } = req.body || {};
    const baseUrl = (process.env.BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
    const resultado = await TicketsAsisAdmin.cerrarTicketAdmin({
      ticketId: req.params.ticket,
      estado,
      observaciones,
      usuario: req.usuarioId,
      rol: req.usuarioRol,
      baseUrl,
      paramsCfg
    });
    res.json(resultado);
  } catch (err) {
    console.error('[POST /api/asistencia/tickets-admin/:ticket/cerrar]', err);
    res.status(400).json({ ok: false, error: err.message });
  }
});

module.exports = router;
