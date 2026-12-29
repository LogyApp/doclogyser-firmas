require('dotenv').config();
const path = require('path');
const express = require('express');

// Red de seguridad: la app corre ~10 tareas en segundo plano (setInterval) para
// notificaciones (documentos por vencer, confirmaciones, etc.). Sin estos manejadores,
// un error no controlado en CUALQUIERA de esas tareas (o en cualquier otro lugar del
// proceso) tumba el servidor completo — afectando a todos los usuarios conectados en
// ese momento, no solo la tarea que falló. Con esto, el error queda registrado en los
// logs pero el servidor sigue funcionando para todos los demás.
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException] Error no controlado (el servidor sigue activo):', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection] Promesa rechazada sin manejar (el servidor sigue activo):', reason);
});

const reportesRoutes                 = require('./src/routes/reportes');
const adminRoutes                    = require('./src/routes/admin');
const firmaRoutes                    = require('./src/routes/firma');
const formtrasladoRoutes             = require('./src/routes/formtraslado');
const informesDisciplinariosRoutes   = require('./src/routes/informesDisciplinarios');
const informeAveriasRoutes          = require('./src/routes/informeAverias');
const formretiroRoutes               = require('./src/routes/formretiro');
const gestionarretiroRoutes          = require('./src/routes/gestionarretiro');
const nominaRoutes                   = require('./src/routes/nomina');
const produccionRoutes               = require('./src/routes/produccion');
const quincenaExcelRoutes            = require('./src/routes/quincenaExcel');
const configuracionRoutes            = require('./src/routes/configuracion');
const firmarenunciaRoutes            = require('./src/routes/firmarenuncia');
const firmarcertificadoretiroRoutes  = require('./src/routes/firmarcertificadoretiro');
const firmarexamenegresoRoutes       = require('./src/routes/firmarexamenegreso');
const firmarcesantiasRoutes          = require('./src/routes/firmarcesantias');
const autorizarcesantiasRoutes       = require('./src/routes/autorizarcesantias');
const formcesantiasRoutes            = require('./src/routes/formcesantias');
const empleadoRoutes                 = require('./src/routes/empleado');
const pazysalvoRoutes                = require('./src/routes/pazysalvo');
const pazysalvoareaRoutes            = require('./src/routes/pazysalvoarea');
const evaluacionretiroRoutes         = require('./src/routes/evaluacionretiro');
const solicitudesRoutes              = require('./src/routes/solicitudes');
const actasRoutes                    = require('./src/routes/actas');
const participacionRoutes            = require('./src/routes/participacion');
const pruebaconsumoRoutes            = require('./src/routes/pruebaconsumo');
const aroRoutes                      = require('./src/routes/aro');
const pesvRoutes                     = require('./src/routes/pesv');
const evinRoutes                     = require('./src/routes/evin');
const ingeRoutes                     = require('./src/routes/inge');
const docInicialRoutes               = require('./src/routes/docinicial');
const compromisosstRoutes            = require('./src/routes/compromisosst');
const evaluacionsstRoutes            = require('./src/routes/evaluacionsst');
const movilidadyriesgoRoutes         = require('./src/routes/movilidadyriesgo');
const documentClassifierRoutes       = require('./src/routes/documentClassifier');
const capacitacionsstRoutes          = require('./src/routes/capacitacionsst');
const actualizardatosRoutes          = require('./src/routes/actualizardatos');
const dotacionleyRoutes              = require('./src/routes/dotacionley');
const seleccionRoutes               = require('./src/routes/seleccion');
const inventarioRoutes               = require('./src/routes/inventario');
const cajaoperativaRoutes            = require('./src/routes/cajaoperativa');
const talenthubRoutes                = require('./src/routes/talenthub');
const integridadRoutes               = require('./src/routes/integridad');
const biometricoRoutes               = require('./src/routes/biometrico');
const logysignRoutes                 = require('./src/routes/logysign');
const registrologysignRoutes         = require('./src/routes/registrologysign');
const clouddocsRoutes                = require('./src/routes/clouddocs');
const formclouddocsRoutes            = require('./src/routes/formclouddocs');
const bloqueodatosRoutes             = require('./src/routes/bloqueodatos');
const formvalidarcapRoutes           = require('./src/routes/formvalidarcap');
const descuentonominaRoutes          = require('./src/routes/descuentonomina');
const sstRoutes                      = require('./src/routes/sst');
const inspeccionesSstRoutes          = require('./src/routes/inspeccionesSst');
const atsRoutes                      = require('./src/routes/ats');
const directoriocorporativoRoutes    = require('./src/routes/directoriocorporativo');
const perfilRoutes                    = require('./src/routes/perfil');
const casosmedicosRoutes             = require('./src/routes/casosmedicos');
const facturacionRoutes               = require('./src/routes/facturacion');
const contabilidadRoutes              = require('./src/routes/contabilidad');
const reciboPublicoRoutes             = require('./src/routes/reciboPublico');
const ticketsRoutes                   = require('./src/routes/tickets');
const auditoriaRoutes                 = require('./src/routes/auditoria');
const webContenidoRoutes              = require('./src/routes/webcontenido');
const authRoutes                      = require('./src/routes/auth');
const homeRoutes                      = require('./src/routes/home');
const iaRoutes                        = require('./src/routes/ia');
const { cargarSesionOpcional, bloquearEscrituraSiSoloLectura } = require('./src/middleware/sesion');

const app = express();

// Cloud Run termina el HTTPS en su balanceador y reenvía al contenedor por HTTP
// plano, marcando el protocolo original en X-Forwarded-Proto. Sin esto,
// req.protocol siempre da 'http', y las URLs absolutas construidas con él
// (ej. el enlace a "Generar documentos de retiro") quedan como http:// —
// lo que el navegador bloquea como "Mixed Content" al abrirlas en un iframe
// dentro de una página https.
app.set('trust proxy', 1);
app.disable('x-powered-by');

// Seguridad (fase 5): cabeceras para todas las respuestas y errores claros de carga de archivos.
const { cabecerasSeguridad, manejarErroresSubida } = require('./src/middleware/seguridad');
app.use(cabecerasSeguridad);

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Archivos estáticos propios (ej. CSS de Selección compilado localmente, en vez de
// depender del script en vivo de cdn.tailwindcss.com — ver public/css/README.md).
app.use(express.static(path.join(__dirname, 'public')));

// Protección global de modo "Ver como usuario" (Solo lectura): bloquea escrituras
// cuando el administrador está probando vistas en modo Solo lectura.
app.use(bloquearEscrituraSiSoloLectura);

// Autenticación con sesión firmada (Fase 1): /login, /logout, /cambiar-clave, /recuperar-clave, /restablecer-clave, /auth/*
app.use('/', authRoutes);

// Entrada raíz del ERP: sin sesión → /login?next=/home; con sesión → /home
app.get('/', cargarSesionOpcional, (req, res) => {
  if (!req.sesion) return res.redirect(302, '/login?next=%2Fhome');
  if (req.sesion.debeCambiarClave) return res.redirect(302, '/cambiar-clave?next=%2Fhome');
  return res.redirect(302, '/home');
});

// Home Corporativo (Fase 2): 100% con sesión firmada
app.use('/home', homeRoutes);
// Agente IA Gemini por roles (100% con sesión firmada + Maestro_Menu Modulo='ia')
app.use('/ia', iaRoutes);

app.use('/reportes', reportesRoutes);
app.use('/admin', adminRoutes);
app.use('/doclogyser', firmaRoutes);
app.use('/formtraslado', formtrasladoRoutes);
app.use('/informes-disciplinarios', informesDisciplinariosRoutes);
app.use('/informe-averias', informeAveriasRoutes);
app.use('/formretiro', formretiroRoutes);
app.use('/gestionar-retiro', gestionarretiroRoutes);
app.use('/nomina', nominaRoutes);
app.use('/produccion', produccionRoutes);
app.use('/quincena-excel', quincenaExcelRoutes);
app.use('/configuracion', configuracionRoutes);
app.use('/firmar-renuncia', firmarenunciaRoutes);
app.use('/firmar-certificado-retiro', firmarcertificadoretiroRoutes);
app.use('/firmar-examen-egreso', firmarexamenegresoRoutes);
app.use('/firmar-cesantias', firmarcesantiasRoutes);
app.use('/autorizar-cesantias', autorizarcesantiasRoutes);
app.use('/empleado/formcesantias', formcesantiasRoutes);
app.use('/formcesantias', formcesantiasRoutes);
app.use('/empleado', empleadoRoutes);
app.use('/firmar-pazysalvo', pazysalvoRoutes);
app.use('/pazysalvo-area', pazysalvoareaRoutes);
app.use('/evaluacion-retiro', evaluacionretiroRoutes);
app.use('/solicitudes', solicitudesRoutes);
app.use('/formsolicitud', solicitudesRoutes);
app.use('/actas', actasRoutes);
app.use('/participacion', participacionRoutes);
app.use('/formparticipacion', participacionRoutes);
app.use('/pruebaconsumo', pruebaconsumoRoutes);
app.use('/formpruebaconsumo', pruebaconsumoRoutes);
app.use('/aro', aroRoutes);
app.use('/pesv', pesvRoutes);
app.use('/evin', evinRoutes);
app.use('/inge', ingeRoutes);
app.use('/docinicial', docInicialRoutes);
app.use('/compromisosst', compromisosstRoutes);
app.use('/formcompromisosst', compromisosstRoutes);
app.use('/evaluacionsst', evaluacionsstRoutes);
app.use('/formevaluacionsst', evaluacionsstRoutes);
app.use('/movilidadyriesgo', movilidadyriesgoRoutes);
app.use('/formmovilidadyriesgo', movilidadyriesgoRoutes);
app.use('/document-classifier', documentClassifierRoutes);
app.use('/capacitacionsst', capacitacionsstRoutes);
app.use('/formcapacitacionsst', capacitacionsstRoutes);
app.use('/admin/capacitacionsst', capacitacionsstRoutes);
app.use('/actualizardatos', actualizardatosRoutes);
app.use('/dotacionley', dotacionleyRoutes);
app.use('/seleccion', seleccionRoutes);
app.use('/inventario', inventarioRoutes);
app.use('/cajaoperativa', cajaoperativaRoutes);
app.use('/reembolso', cajaoperativaRoutes);
app.use('/talenthub', talenthubRoutes);
app.use('/integridad-id', integridadRoutes);
app.use('/biometrico', biometricoRoutes);
app.use('/logysign', logysignRoutes);
app.use('/registrologysign', registrologysignRoutes);
app.use('/registroslogysign', registrologysignRoutes);
app.use('/nomina/descuento-nomina', descuentonominaRoutes);
// La pestaña Autorizaciones de Descuento pasó de Cloud Docs a Nómina (2026-12-18):
// los enlaces viejos se redirigen a Nómina conservando el trabajador y la autorización.
app.get('/cloud-docs/descuento-nomina', (req, res) => {
  const destino = new URLSearchParams({ tab: 'descuentonomina' });
  ['trabajador', 'item'].forEach(k => { if (req.query[k]) destino.set(k, String(req.query[k])); });
  res.redirect(302, `/nomina?${destino.toString()}`);
});
app.use('/cloud-docs', clouddocsRoutes);
app.use('/formcloud-docs', formclouddocsRoutes);
app.use('/bloqueodatos', bloqueodatosRoutes);
app.use('/formbloqueodatos', bloqueodatosRoutes);
app.use('/formvalidarcap', formvalidarcapRoutes);
app.use('/descuentonomina', descuentonominaRoutes);
app.use('/sst', sstRoutes);
app.use('/inspeccionessst', inspeccionesSstRoutes);
app.use('/ats', atsRoutes);
app.use('/formats', atsRoutes);
app.use('/casosmedicos', casosmedicosRoutes);
app.use('/facturacion', facturacionRoutes);
app.use('/contabilidad', contabilidadRoutes);
// Auditoría de cambios de todo el ERP (Auditoria_Cambios); cada rol ve sus módulos (Config_Parametros configuracion / Auditoria)
app.use('/auditoria', auditoriaRoutes);
// Información pública de logyser.com (Config_Parametros Modulo = 'web'): solo GET /web-logyser/publico.js,
// que lee la web. Se edita en Configuración > Parámetros.
app.use('/web-logyser', webContenidoRoutes);
// Vistas públicas de recibo/servicio (reemplazan al servicio aparte recibo-recaudo):
// BASE_URL/recibo/:idRecibo, BASE_URL/consecutivo/:nro, BASE_URL/servicio/:idServicio
app.use('/', reciboPublicoRoutes);
// Backend compartido del botón "+ Ticket" (public/js/ticket-boton.js), reusado
// por cualquier módulo que lo incluya — ver src/routes/tickets.js.
app.use('/tickets', ticketsRoutes);
app.use('/directorio-corporativo', directoriocorporativoRoutes);
app.use('/perfil', perfilRoutes);
if (process.env.NODE_ENV !== 'production') {
  const devRoutes = require('./src/routes/dev');
  app.use('/dev', devRoutes);
}

// Archivos rechazados por tamaño, cantidad o tipo: respuesta clara en vez de error 500.
app.use(manejarErroresSubida);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  if (process.env.NODE_ENV !== 'production') {
    console.error(`Servidor en http://localhost:${PORT}`);
  }
});

// Interruptor de tareas en segundo plano.
// En producción no se define y todas las tareas corren como siempre.
// En las revisiones de prueba de Cloud Run (ver cloudbuild-preview.yaml) se define
// DISABLE_BACKGROUND_JOBS=true: comparten la base de datos de producción, y sin este
// interruptor enviarían correos duplicados o procesarían registros dos veces.
const tareasDesactivadas = ['true', '1', 'yes', 'si', 'sí']
  .includes(String(process.env.DISABLE_BACKGROUND_JOBS || '').trim().toLowerCase());

if (tareasDesactivadas) {
  console.warn('[tareas] DISABLE_BACKGROUND_JOBS activo: no se inician las tareas en segundo plano (revisión de prueba).');
} else {
  // La notificación de nuevo ingreso ya no es una tarea periódica: se envía al
  // finalizar la contratación en Selección (ver src/services/notificacionIngreso.js).

  // Traslados con fecha futura: cambia la Operación del trabajador en Activos el día del traslado
  const { aplicarTrasladosPendientes } = require('./src/services/trasladoVinculacion');
  aplicarTrasladosPendientes(); // al arrancar
  setInterval(aplicarTrasladosPendientes, 60 * 60 * 1000); // cada hora

  // Retiros confirmados por Jurídica con fecha futura: pasan a Retirado el día del retiro
  const { aplicarRetirosProgramados } = require('./src/services/retiroJuridica');
  const { notificarRetiro } = require('./src/services/email');
  const aplicarYNotificarRetiros = async () => {
    const aplicados = await aplicarRetirosProgramados();
    for (const r of aplicados) {
      notificarRetiro({
        trabajador: r.Trabajador, identificacion: String(r.identificacion), cargo: r.Cargo,
        operacion: r.operacion, fechaIngreso: r.fechaIngreso, fechaRetiro: r.fechaRetiro,
        motivoRetiro: r.motivo, registradoPor: `${r.confirmadoPor || 'Jurídica'} (Jurídica)`,
        origenJuridica: true, aplicadoProgramado: true,
      }).catch(e => console.error('[retiroJuridica email]', e.message));
    }
  };
  aplicarYNotificarRetiros(); // al arrancar
  setInterval(aplicarYNotificarRetiros, 60 * 60 * 1000); // cada hora

  // TalentHub › Reingresos: recordatorio a Jurídica de solicitudes pendientes
  // ('Días para recordar reingresos pendientes' en Config_Parametros talenthub / Reingresos)
  const { verificarRecordatoriosReingreso } = require('./src/services/reingresosJuridica');
  setInterval(verificarRecordatoriosReingreso, 60 * 60 * 1000); // cada hora

  // Generador automático de CT cuando el token expira sin firma del trabajador
  const { verificarCTExpirados } = require('./src/services/ctExpiryNotifier');
  verificarCTExpirados(); // verificación inicial al arrancar
  setInterval(verificarCTExpirados, 5 * 60 * 1000); // cada 5 minutos

  // Generador automático de AR cuando el token expira sin firma del trabajador
  const { verificarARExpirados } = require('./src/services/arExpiryNotifier');
  verificarARExpirados(); // verificación inicial al arrancar
  setInterval(verificarARExpirados, 5 * 60 * 1000); // cada 5 minutos

  // Generador automático de EMOE cuando el token expira sin firma del trabajador
  const { verificarEMOEExpirados } = require('./src/services/emoeExpiryNotifier');
  verificarEMOEExpirados(); // verificación inicial al arrancar
  setInterval(verificarEMOEExpirados, 5 * 60 * 1000); // cada 5 minutos

  // Generador automático de CRS cuando el token expira sin firma del trabajador
  const { verificarCRSExpirados } = require('./src/services/crsExpiryNotifier');
  verificarCRSExpirados(); // verificación inicial al arrancar
  setInterval(verificarCRSExpirados, 5 * 60 * 1000); // cada 5 minutos

  // Generador automático de PZ cuando el token expira sin firmas completas
  const { verificarPZExpirados } = require('./src/services/pzExpiryNotifier');
  verificarPZExpirados(); // verificación inicial al arrancar
  setInterval(verificarPZExpirados, 10 * 60 * 1000); // cada 10 minutos

  // Generador automático de CPC (Prueba Consumo) desactivado: el documento debe permanecer en Sin firmar (pendiente)
  // const { verificarCPCExpirados } = require('./src/services/cpcExpiryNotifier');
  // verificarCPCExpirados();
  // setInterval(verificarCPCExpirados, 5 * 60 * 1000);

  // Generador automático de EVSST (Evaluación SST) desactivado desde 2026-11-24: la pestaña se retiró
  // (el proceso quedó cubierto por EVIN) y ya no se crean evaluaciones nuevas
  // const { verificarEVSSTExpirados } = require('./src/services/evsstExpiryNotifier');
  // verificarEVSSTExpirados();
  // setInterval(verificarEVSSTExpirados, 5 * 60 * 1000);

  // Actualizador diario automático de Forma de Pago y reportador de pendientes (a las 7:35 AM Colombia)
  const { iniciarProgramadorFormaPago } = require('./src/services/formaPagoUpdater');
  iniciarProgramadorFormaPago();

  // Borrado diario de recibos sin servicios creados antes de hoy (2:00 AM Colombia; Config_Parametros facturacion / Recibos)
  const { iniciarProgramadorRecibosVacios } = require('./src/services/recibosVaciosCleaner');
  iniciarProgramadorRecibosVacios();

  // Depuración nocturna del maestro de placas (21:00 hora de Colombia). Reemplaza el evento de MySQL
  // evt_depurar_pl1_servicios, que fallaba todas las noches por el índice único uq_placa_nit.
  const { iniciarProgramadorDepuracionPlacas } = require('./src/services/placasDepuracion');
  iniciarProgramadorDepuracionPlacas();

  // Auditoría de cambios: archiva en Cloud Storage y borra de la tabla lo que tenga más de 12 meses (día 1, 03:00)
  const { iniciarProgramadorRetencionAuditoria, iniciarArchivoLogueosLegado } = require('./src/services/auditoriaOperacion');
  iniciarProgramadorRetencionAuditoria();
  // Una sola vez: sube a Cloud Storage las bitácoras viejas (Dynamic_Logueo_*_Hist) antes de borrarlas
  iniciarArchivoLogueosLegado();

  // Resumen diario de Casos Médicos en alerta (7:25 AM Colombia; Config_Parametros sst / Casos Medicos)
  const { iniciarProgramadorAlertasCasos } = require('./src/services/casosMedicosAlertas');
  iniciarProgramadorAlertasCasos();

  // Reporte diario de ingresos sin confirmar "Tomó Cargo" (a las 7:30 AM Colombia)
  const { iniciarProgramadorTomoCargo } = require('./src/services/tomoCargoNotifier');
  iniciarProgramadorTomoCargo();

  // Reporte diario de consignaciones atrasadas (7:40 AM Colombia; Config_Parametros contabilidad / Consignaciones)
  const { iniciarProgramadorConsignacionesAtrasadas } = require('./src/services/consignacionesAtrasadasNotifier');
  iniciarProgramadorConsignacionesAtrasadas();

  // Relleno automático de asistencia (Nuevo / Retirado / Traslado) cada hora sobre la quincena actual y la
  // anterior; solo si Config_Parametros nomina / Asistencia / Relleno_Automatico_Periodico = SI
  const { iniciarProgramadorRelleno } = require('./src/services/rellenoAsistencia');
  iniciarProgramadorRelleno();

  // Programador de envíos de correos de Logysign en la fecha/hora seleccionada
  const { iniciarProgramadorEnvios } = require('./src/services/logysignScheduler');
  iniciarProgramadorEnvios();

  // Generador automático de solicitudes iniciales de Dotación y EPP en BORRADOR para nuevos ingresos
  const { verificarSolicitudesNuevosIngresos } = require('./src/services/solicitudesAutoIngresoService');
  verificarSolicitudesNuevosIngresos(); // verificación inicial al arrancar
  setInterval(verificarSolicitudesNuevosIngresos, 2 * 60 * 1000); // cada 2 minutos

  // Recordatorio de confirmación de inventario el día de inicio de la ventana (7:50 AM Colombia, una sola
  // vez entre instancias y servicios; Config_Parametros inventario / Inventario)
  const { iniciarProgramadorRecordatorioInventario } = require('./src/services/recordatorioInventario');
  iniciarProgramadorRecordatorioInventario();

  // Generador automático de actas de entrega cuando expira el plazo de 48 horas sin firma del trabajador
  const { verificarActasExpiradas } = require('./src/services/actasExpiryNotifier');
  verificarActasExpiradas(); // verificación inicial al arrancar
  setInterval(verificarActasExpiradas, 5 * 60 * 1000); // cada 5 minutos

  // Agente IA: archiva conversaciones inactivas según Config_Parametros (ia / General / Días de retención)
  const { archivarConversacionesAntiguas } = require('./src/services/iaAgentService');
  setInterval(archivarConversacionesAntiguas, 24 * 60 * 60 * 1000); // cada 24 horas
}
