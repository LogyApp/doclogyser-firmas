// SST › Inspecciones por formato (/inspeccionessst): Ambiental (SST-F-07) y los siguientes formatos de lista de chequeo.
// Ver una subpestaña: Maestro_Menu sst / <seccion_menu del formato> (Acceso 1 todo, 2 su regional, 3 sus operaciones).
// Registrar y eliminar: Config_Parametros sst / Inspecciones (configSst.js, clave 'insp').
// La inspección la registra SST en el equipo (celular o PC): responde la lista, el coordinador firma en la pantalla
// y quien registra firma con su firma registrada o una nueva. Si el coordinador no firma al guardar, firma después
// desde el detalle (él con su sesión, o SST en su equipo) y el PDF se regenera. Si quien registra es coordinador
// (rol de 'Roles que se sugieren como coordinador...'), la inspección lleva una sola firma. Se genera el PDF (plantilla de Maestro_Plantillas) en
// talenthub_central/inspecciones_sst/ y queda como documento de empresa (Maestro_docEmpresa, tipo 82 Inspecciones SST).
// Enlace público (como ATS): /inspeccionessst/firmar?token=<UUID> para que el coordinador firme desde el celular;
// se copia o se envía por WhatsApp desde el detalle y deja de servir cuando firma.
// Inspecciones de Vehículos sigue en src/routes/sst.js (Dynamic_Inspecciones_Vehiculo).
const express = require('express');
const path = require('path');
const { limitarPorIp } = require('../middleware/seguridad');
const auditoria = require('../services/auditoria');
const { computarAccesoSst } = require('../services/accesoSst');
const { rolPuedeSst } = require('../services/configSst');
const { urlFirmaRegistrada } = require('../services/firmaUsuario');
const insp = require('../services/inspeccionesSst');
const { requerirSesionApiSalvo } = require('../middleware/sesion');

const router = express.Router();
// Todo exige sesión salvo la página y la API del enlace de firma (token UUID aleatorio)
router.use(requerirSesionApiSalvo(['/firmar', '/api/firma-enlace/:token', '/api/firma-enlace/:token/firma']));
const FIRMAR_HTML = path.join(__dirname, '../views/inspeccionessst/firmar.html');

// ── Enlace público de firma del coordinador ──────────────────────────────────
router.get('/firmar', limitarPorIp('insp-firma-pagina', 60, 15 * 60 * 1000), (req, res) => res.sendFile(FIRMAR_HTML));

router.get('/api/firma-enlace/:token', limitarPorIp('insp-firma-info', 60, 15 * 60 * 1000), async (req, res) => {
  try {
    const r = await insp.obtenerPorToken(req.params.token);
    if (!r) return res.status(404).json({ error: 'Este enlace ya no está disponible: la inspección ya fue firmada o el enlace no es válido.' });
    res.json({ inspeccion: await insp.resumenPublico(r) });
  } catch (err) {
    responderError(res, err, 'GET firma-enlace', 'No se pudo cargar la inspección.');
  }
});

router.post('/api/firma-enlace/:token/firma', limitarPorIp('insp-firma-guardar', 20, 15 * 60 * 1000), async (req, res) => {
  try {
    const r = await insp.obtenerPorToken(req.params.token);
    if (!r) return res.status(404).json({ error: 'Este enlace ya no está disponible: la inspección ya fue firmada o el enlace no es válido.' });
    const { registro, pdfOk } = await insp.firmarPorEnlace(r, (req.body || {}).firmaBase64);
    res.json({ ok: true, pdfOk, pdfUrl: registro.pdf_url || '' });
  } catch (err) {
    responderError(res, err, 'POST firma-enlace', 'No se pudo guardar la firma.');
  }
});

// Acceso del usuario a la subpestaña del formato (null si no la ve o el formato no existe)
async function accesoFormato(req) {
  const formato = await insp.obtenerFormato(req.params.formato);
  if (!formato) return { formato: null, acceso: null };
  const acceso = await computarAccesoSst(req.sesion.id, formato.seccion_menu);
  return { formato, acceso };
}

function responderError(res, err, contexto, mensaje) {
  if (err && err.status) return res.status(err.status).json({ error: err.message });
  console.error(`[inspeccionesSst] ${contexto}:`, err);
  return res.status(500).json({ error: mensaje });
}

// Formato (preguntas), registros, permisos y operaciones del alcance
router.get('/api/:formato/registros', async (req, res) => {
  try {
    const { formato, acceso } = await accesoFormato(req);
    if (!formato) return res.status(404).json({ error: 'El formato de inspección no existe.' });
    if (!acceso) return res.status(403).json({ error: `No tiene acceso a ${formato.nombre}.` });
    const [registros, cfg, crear, eliminar] = await Promise.all([
      insp.listar(acceso, formato.clave),
      insp.configuracion(),
      rolPuedeSst(acceso.rol, insp.SECCION_CONFIG, 'crear'),
      rolPuedeSst(acceso.rol, insp.SECCION_CONFIG, 'eliminar'),
    ]);
    res.json({
      formato: {
        clave: formato.clave, codigo: formato.codigo, nombre: formato.nombre, version: formato.version,
        instruccion: formato.instruccion, firma1: formato.firma_1, firma2: formato.firma_2, items: formato.items,
        tipoLista: formato.tipo_lista, pideTipo: !!formato.pide_tipo, pideUbicacion: !!formato.pide_ubicacion,
        pideResponsableArea: !!formato.pide_responsable_area, etiquetas: formato.etiquetas, escala: formato.escala,
        opcionesEquipo: formato.tipo_lista === 'extintores' ? cfg.opcionesExtintor : undefined,
      },
      registros,
      permisos: { crear, eliminar, esSistema: acceso.rol === 'Sistema', esCoordinador: insp.esRolCoordinador(acceso.rol, cfg) },
      opsPorRegional: acceso.opsPorRegional,
      maxFotos: cfg.maxFotos,
    });
  } catch (err) {
    responderError(res, err, 'GET registros', 'No se pudieron cargar las inspecciones.');
  }
});

// Datos para el formulario: firma registrada de quien registra y coordinadores sugeridos de la operación
router.get('/api/:formato/formulario', async (req, res) => {
  try {
    const { formato, acceso } = await accesoFormato(req);
    if (!formato || !acceso) return res.status(403).json({ error: 'No tiene acceso a este formato.' });
    const operacion = String(req.query.operacion || '');
    const enOp = operacion && insp.enAlcance(acceso, operacion);
    const esEpp = enOp && formato.tipo_lista === 'epp';
    // EPP: trabajadores activos de la operación, cada uno con los elementos de la última inspección de su cargo
    const [firmaRegistrada, coordinadores, equiposAnteriores, trabajadores] = await Promise.all([
      urlFirmaRegistrada(acceso.usuarioId),
      enOp ? insp.coordinadoresSugeridos(operacion) : [],
      enOp && formato.tipo_lista === 'extintores' ? insp.equiposAnteriores(formato.clave, operacion) : [],
      esEpp ? insp.trabajadoresConEpp(formato.clave, operacion) : undefined,
    ]);
    res.json({ firmaRegistrada: firmaRegistrada || null, coordinadores, equiposAnteriores, trabajadores });
  } catch (err) {
    responderError(res, err, 'GET formulario', 'No se pudieron cargar los datos del formulario.');
  }
});

router.get('/api/:formato/registros/:id', async (req, res) => {
  try {
    const { formato, acceso } = await accesoFormato(req);
    if (!formato || !acceso) return res.status(403).json({ error: 'No tiene acceso a este formato.' });
    const r = await insp.obtener(req.params.id);
    if (!r || r.formato !== formato.clave || !insp.enAlcance(acceso, r.operacion)) return res.status(404).json({ error: 'No se encontró la inspección.' });
    const puedeRegistrar = await rolPuedeSst(acceso.rol, insp.SECCION_CONFIG, 'crear');
    const registro = insp.detalle(r, acceso.usuarioId);
    registro.puedeFirmarCoordinador = insp.puedeFirmarCoordinador(r, acceso, puedeRegistrar);
    registro.puedeEditar = insp.puedeEditar(r, puedeRegistrar);
    // El coordinador que abre su inspección ve su firma registrada para usarla
    registro.firmaRegistrada = registro.puedeFirmarCoordinador && registro.esElCoordinador
      ? (await urlFirmaRegistrada(acceso.usuarioId)) || null : null;
    // SST: enlace para copiar o enviar por WhatsApp al coordinador (si la firma está pendiente)
    if (puedeRegistrar && registro.firmaCoordinadorPendiente) {
      registro.tokenFirma = await insp.asegurarTokenFirma(r);
      registro.celularCoordinador = await insp.celularCoordinador(r.coordinador_usuario).catch(() => '');
    }
    res.json({ registro });
  } catch (err) {
    responderError(res, err, 'GET detalle', 'No se pudo cargar la inspección.');
  }
});

router.post('/api/:formato/registros', async (req, res) => {
  try {
    const { formato, acceso } = await accesoFormato(req);
    if (!formato || !acceso) return res.status(403).json({ error: 'No tiene acceso a este formato.' });
    if (!(await rolPuedeSst(acceso.rol, insp.SECCION_CONFIG, 'crear'))) return res.status(403).json({ error: 'Su rol no puede registrar inspecciones.' });
    const r = await insp.crear(acceso, formato.clave, req.body || {});
    res.json({ ok: true, registro: insp.detalle(r, acceso.usuarioId) });
  } catch (err) {
    responderError(res, err, 'POST registro', 'No se pudo guardar la inspección.');
  }
});

// Editar mientras el coordinador no firme (nunca si la registró un coordinador). Regenera el PDF en la misma ruta.
router.put('/api/:formato/registros/:id', async (req, res) => {
  try {
    const { formato, acceso } = await accesoFormato(req);
    if (!formato || !acceso) return res.status(403).json({ error: 'No tiene acceso a este formato.' });
    if (!(await rolPuedeSst(acceso.rol, insp.SECCION_CONFIG, 'crear'))) return res.status(403).json({ error: 'Su rol no puede editar inspecciones.' });
    const r = await insp.obtener(req.params.id);
    if (!r || r.formato !== formato.clave || !insp.enAlcance(acceso, r.operacion)) return res.status(404).json({ error: 'No se encontró la inspección.' });
    const ctx = auditoria.contexto(req, acceso);
    const { registro, pdfOk } = await insp.editar(r, req.body || {}, (actualizar) => auditoria.editarFila(ctx, {
      modulo: 'sst', seccion: formato.seccion_menu, tabla: 'Dynamic_Inspecciones_SST', llave: 'id', registroId: r.id,
      referencia: (f) => f && `${f.codigo_formato} ${f.operacion} ${String(f.fecha_inspeccion || '').slice(0, 10)}`,
    }, actualizar));
    res.json({ ok: true, pdfOk, registro: insp.detalle(registro, acceso.usuarioId) });
  } catch (err) {
    responderError(res, err, 'PUT registro', 'No se pudo guardar la edición de la inspección.');
  }
});

// Firma del coordinador después de guardar: la registra el coordinador (su sesión) o SST con él presente.
// Regenera el PDF y reemplaza el del bucket.
router.post('/api/:formato/registros/:id/firma-coordinador', async (req, res) => {
  try {
    const { formato, acceso } = await accesoFormato(req);
    if (!formato || !acceso) return res.status(403).json({ error: 'No tiene acceso a este formato.' });
    const r = await insp.obtener(req.params.id);
    if (!r || r.formato !== formato.clave || !insp.enAlcance(acceso, r.operacion)) return res.status(404).json({ error: 'No se encontró la inspección.' });
    const puedeRegistrar = await rolPuedeSst(acceso.rol, insp.SECCION_CONFIG, 'crear');
    const { registro, pdfOk } = await insp.firmarCoordinador(acceso, r, req.body || {}, puedeRegistrar);
    res.json({ ok: true, pdfOk, registro: insp.detalle(registro, acceso.usuarioId) });
  } catch (err) {
    responderError(res, err, 'POST firma coordinador', 'No se pudo guardar la firma del coordinador.');
  }
});

// Vuelve a generar el PDF (por si falló al guardar)
router.post('/api/:formato/registros/:id/pdf', async (req, res) => {
  try {
    const { formato, acceso } = await accesoFormato(req);
    if (!formato || !acceso) return res.status(403).json({ error: 'No tiene acceso a este formato.' });
    if (!(await rolPuedeSst(acceso.rol, insp.SECCION_CONFIG, 'crear'))) return res.status(403).json({ error: 'Su rol no puede regenerar el PDF.' });
    const r = await insp.obtener(req.params.id);
    if (!r || r.formato !== formato.clave || !insp.enAlcance(acceso, r.operacion)) return res.status(404).json({ error: 'No se encontró la inspección.' });
    res.json({ ok: true, pdfUrl: await insp.regenerarPdf(r) });
  } catch (err) {
    responderError(res, err, 'POST pdf', 'No se pudo generar el PDF.');
  }
});

router.delete('/api/:formato/registros/:id', async (req, res) => {
  try {
    const { formato, acceso } = await accesoFormato(req);
    if (!formato || !acceso) return res.status(403).json({ error: 'No tiene acceso a este formato.' });
    if (!(await rolPuedeSst(acceso.rol, insp.SECCION_CONFIG, 'eliminar'))) return res.status(403).json({ error: 'Su rol no puede eliminar inspecciones.' });
    const r = await insp.obtener(req.params.id);
    if (!r || r.formato !== formato.clave || !insp.enAlcance(acceso, r.operacion)) return res.status(404).json({ error: 'No se encontró la inspección.' });
    await auditoria.eliminarFila(auditoria.contexto(req, acceso), {
      modulo: 'sst', seccion: formato.seccion_menu, tabla: 'Dynamic_Inspecciones_SST', llave: 'id', registroId: r.id,
      referencia: (f) => f && `${f.codigo_formato} ${f.operacion} ${String(f.fecha_inspeccion || '').slice(0, 10)}`,
    }, async (conn) => {
      await insp.anularDocumentoEmpresa(conn, r); // el documento en Cloud Docs queda marcado como anulado, como en ATS
      return conn.execute('DELETE FROM Dynamic_Inspecciones_SST WHERE id = ?', [r.id]);
    });
    res.json({ ok: true });
  } catch (err) {
    responderError(res, err, 'DELETE registro', 'No se pudo eliminar la inspección.');
  }
});

module.exports = router;
