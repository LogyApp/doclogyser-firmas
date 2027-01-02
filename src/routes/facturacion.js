const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const pool = require('../services/db');
const { computarAccesoFacturacion } = require('../services/accesoFacturacion');
const { obtenerConfigServiciosMasivo, puedeDepurarMaestros, puedeGestionarMaestros, puedeEditarRetenciones, puedeEliminarClientes, obtenerTopeValorBaseServicio, obtenerPermisosRecibos, obtenerNitsRetencionObligatoria, obtenerAreaUsuarioServicio, obtenerAreasUsuarioServicio, obtenerOpsFiltroBodega, buscarAuxiliaresOperacion, obtenerOpsDesgloseResumen, normalizarTexto, obtenerTextosWhatsAppPendiente, puedeAgregarImpuestos } = require('../services/configFacturacion');
const { subirFotoServicio } = require('../services/storage');
const { obtenerTipoDocumentoConfig } = require('../services/documentRegistry');
const { servicioYaAnulado } = require('../../public/js/servicio-anulacion');

const uploadServicio = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

// Solo estos roles pueden crear/editar/bloquear Clientes Crédito (otros roles con acceso a la
// sección 'Clientes_credito' solo pueden consultar vía GET /api/clientes-credito).
// Quién gestiona Clientes Crédito: Config_Parametros facturacion / Clientes_credito
const { puedeGestionarClientesCredito } = require('../services/configBloqueo');
const configServicios = require('../services/configServicios');
const periodoServicios = require('../services/periodoServicios');
const { buscarTarifa } = require('../services/tarifasServicio');
const { avisarFotoTransferenciaPendiente } = require('../services/avisoFotoTransferencia');
const { prepararCalificacionTicket, SQL_POR_CALIFICAR, SQL_ETIQUETA_CALIFICACION, ordenarFacetaCalificacion } = require('../services/calificacionTickets');
const columnasServicios = require('../services/columnasServicios');
const columnasRecibos = require('../services/columnasRecibos');
const vistaTablaUsuario = require('../services/vistaTablaUsuario');
const facturacionOffline = require('../services/facturacionOffline');
const auditoria = require('../services/auditoria');
const confirmacionRecibo = require('../services/confirmacionRecibo');
const placasDepuracion = require('../services/placasDepuracion');
const { limpiarPlaca, placaValida, MENSAJE_PLACA } = require('../services/formatoPlaca');
const indicadoresServicios = require('../services/indicadoresServicios');
const { armarLibro } = require('../services/indicadoresExcel');
// Celda de la carga masiva que corresponde a cada campo de Config_Servicios (bodyKey)
const CELDA_MASIVO_POR_CAMPO = {
  area: 'area', actividad: 'actividad', vehiculo: 'vehiculo', unidad: 'unidad', remolque: 'remolque',
  manifiesto: 'manifiesto', origen: 'origen', destino: 'destino', cantidad: 'cantidad',
  valorUnitario: 'valorUnitario', observaciones: 'observaciones', muelle: 'muelle',
};

const router = express.Router();
const { requerirSesion } = require('../middleware/sesion');
router.use(requerirSesion());
const FACTURACION_HTML = path.join(__dirname, '../views/facturacion/index.html');

// Replica AppSheet UNIQUEID("PackedUUID"): 16 bytes aleatorios en base64 URL-safe sin
// padding = 22 caracteres. Los datos reales de Dynamic_Recibos/Dynamic_Servicios ya usan
// este formato (ej. "AR3xh4Jk21BiEDqwS5Opa1"), así que los IDs nuevos deben seguir el mismo patrón.
function generarPackedUUID() {
  return crypto.randomBytes(16).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Maestro_Transportadora / Maestro_Proveedor / Maestro_Placas usan IDs de 8 caracteres hex
// (ej. "0001a736"), distinto del PackedUUID de 22 caracteres de Recibos/Servicios.
function generarId8Hex() {
  return crypto.randomBytes(4).toString('hex');
}

// Hora actual en Bogotá como string 'YYYY-MM-DD HH:MM:SS', sin depender del huso horario
// del proceso de Node (el servidor puede correr en cualquier TZ).
function formatearAhoraBogota() {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  });
  const parts = fmt.formatToParts(new Date());
  const get = (t) => parts.find(p => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`;
}

// Convierte el valor de un <input type="datetime-local"> ("YYYY-MM-DDTHH:MM[:SS]") al
// formato MySQL "YYYY-MM-DD HH:MM:SS". El valor ya representa hora de Bogotá (lo captura
// el navegador del usuario), así que no se hace ninguna conversión de huso horario.
function datetimeLocalToMySQL(value) {
  if (!value) return null;
  const normalized = String(value).replace('T', ' ');
  return normalized.length === 16 ? `${normalized}:00` : normalized;
}

// Aritmética de fechas "ingenua" (sin zona horaria) usando Date.UTC solo como motor de
// cálculo — es la forma correcta y profesional de sumar/restar horas sin los problemas de
// comparación de solo-hora que tenía la fórmula original de AppSheet, y maneja de forma
// natural los servicios que cruzan la medianoche siempre que Hora Inicio/Hora Final traigan
// la fecha correcta (si Hora Final es al día siguiente, su fecha ya lo refleja).
function mysqlDateTimeToMs(str) {
  const [datePart, timePart] = String(str).split(' ');
  const [y, mo, d] = datePart.split('-').map(Number);
  const [h, mi, s] = (timePart || '00:00:00').split(':').map(Number);
  return Date.UTC(y, mo - 1, d, h, mi, s || 0);
}

function msToMysqlDateTime(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

function mysqlTimeToMs(timeStr) {
  const [h, m, s] = String(timeStr).split(':').map(Number);
  return ((h * 60 + m) * 60 + (s || 0)) * 1000;
}

function msToHHMMSS(ms) {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

function paginaError(mensaje) {
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Error</title><style>body{font-family:'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif;display:flex;justify-content:center;align-items:center;min-height:100vh;margin:0;background:#f0f2f5;}div{background:#fff;padding:2rem;border-radius:8px;box-shadow:0 4px 12px rgba(0,0,0,0.1);max-width:400px;text-align:center;}h2{color:#e53e3e;margin-top:0;}</style><link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet"></head><body><div><h2>Error</h2><p>${mensaje}</p></div></body></html>`;
}

function resumenAcceso(acceso) {
  if (!acceso) return null;
  return {
    sinFiltro:        acceso.sinFiltro,
    regionalesFiltro: Object.keys(acceso.opsPorRegional).sort(),
    opsPorRegional:   acceso.opsPorRegional,
  };
}

// Operaciones de la lista que están dentro del alcance del usuario en la pestaña Resumen
function opsVisiblesResumen(operaciones, acceso) {
  if (!acceso) return [];
  if (acceso.sinFiltro) return operaciones;
  return operaciones.filter(op => (acceso.operacionesFiltro || []).some(o => normalizarTexto(o) === normalizarTexto(op)));
}

// ── GET / (Cargar Interfaz de Facturación) ───────────────────────────────
router.get('/', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).send(paginaError('Parámetro ?usuario requerido'));

    // Acceso a cada Sección (Maestro_Menu facturacion), calculado en paralelo.
    // Subpestañas de la pestaña Clientes: Clientes, Clientes_credito, Proveedor, Transportadora, Placas.
    const [
      accesoServicios, accesoRecibos, accesoBloqueo, accesoClientes, accesoTickets,
      accesoMaestroClientes, accesoProveedor, accesoTransportadora, accesoPlacas, accesoAjustes, accesoResumen, accesoReportes, accesoImpuestos,
      accesoTarifas, accesoIndicadores
    ] = await Promise.all([
      'Servicios', 'Recibos', 'Bloqueo_datos', 'Clientes_credito', 'Tickets',
      'Clientes', 'Proveedor', 'Transportadora', 'Placas', 'Ajustes_Servicios', 'Resumen', 'Reportes', 'Impuestos',
      'Tarifas', 'Indicadores'
    ].map(seccion => computarAccesoFacturacion(usuario, seccion)));
    const accesoPestanaClientes = accesoMaestroClientes || accesoClientes || accesoProveedor
      || accesoTransportadora || accesoPlacas;
    const accesoPestanaResumen = accesoResumen || accesoReportes || accesoIndicadores;

    if (!accesoServicios && !accesoRecibos && !accesoBloqueo && !accesoPestanaClientes && !accesoPestanaResumen && !accesoImpuestos) {
      return res.status(403).send(paginaError('Usuario no autorizado para el módulo de Facturación'));
    }

    const base = accesoServicios || accesoRecibos || accesoBloqueo || accesoPestanaClientes || accesoPestanaResumen || accesoImpuestos;
    const template = fs.readFileSync(FACTURACION_HTML, 'utf8');

    // Quincena actual de hoy
    const leerQuincenaActual = async () => {
      try {
        const [fechaHoy] = await pool.query('SELECT Quincena FROM Maestro_Fechas WHERE Fecha = CURDATE() LIMIT 1');
        return (fechaHoy.length && fechaHoy[0].Quincena) ? fechaHoy[0].Quincena : '';
      } catch (eFecha) {
        console.error('[facturacion] Error obteniendo quincena actual:', eFecha.message);
        return '';
      }
    };

    // Parámetros de Config_Parametros y quincena actual, leídos en paralelo
    const [
      cfgServiciosMasivo, quincenaActual, permisosRecibos, topeValorBaseServicio,
      puedeGestionarCredito, puedeDepurar, puedeGestionar, puedeEditarRet, puedeEliminarCli, ajustesServicios,
      opsFiltroBodega, opsDesgloseResumen, textosWhatsAppPendiente
    ] = await Promise.all([
      obtenerConfigServiciosMasivo(base.rol),
      leerQuincenaActual(),
      obtenerPermisosRecibos(base.rol),
      obtenerTopeValorBaseServicio(),
      puedeGestionarClientesCredito(base.rol),
      puedeDepurarMaestros(base.rol),
      puedeGestionarMaestros(base.rol),
      puedeEditarRetenciones(base.rol),
      puedeEliminarClientes(base.rol),
      accesoAjustes ? configServicios.permisosAjustesServicios(base.rol) : null,
      obtenerOpsFiltroBodega(),
      accesoResumen ? obtenerOpsDesgloseResumen() : null,
      obtenerTextosWhatsAppPendiente()
    ]);

    const config = JSON.stringify({
      usuario,
      usuarioNombre: base.usuarioNombre,
      rol: base.rol,
      regional: base.regional,
      sinFiltro: base.sinFiltro,
      operacion: base.operacion,
      regionalesFiltro: Object.keys(base.opsPorRegional).sort(),
      opsPorRegional: base.opsPorRegional,
      quincenaActual,
      serviciosMasivo: cfgServiciosMasivo,
      permisosRecibos,
      // Filtro de confirmación de datos del cliente en Recibos (roles que validan correcciones)
      puedeFiltrarConfirmacion: await confirmacionRecibo.puedeValidar(base.rol).catch(() => false),
      // Área del usuario con que se prellena el servicio en ciertas operaciones (Config_Parametros)
      areasUsuarioServicio: await obtenerAreasUsuarioServicio(base.usuarioId || usuario),
      // Porcentajes de Config_Impuestos para los valores informativos de los formularios
      impuestos: await getImpuestos().then(({ iva, reteFuente, reteIva, reteIcaMap }) => ({ iva, reteFuente, reteIva, reteIcaMap })).catch(() => null),
      topeValorBaseServicio,
      // Operaciones donde la pestaña Servicios habilita el filtro Bodega (Config_Parametros)
      opsFiltroBodega,
      // Texto adicional del WhatsApp del recibo pendiente por operación (Config_Parametros facturacion / WhatsApp)
      textosWhatsAppPendiente,
      puedeGestionarClientesCredito: puedeGestionarCredito,
      clientesMaestros: {
        puedeDepurar,
        puedeGestionar,
        puedeEditarRetenciones: puedeEditarRet,
        puedeEliminarClientes: puedeEliminarCli
      }, // Config_Parametros (facturacion / Clientes)
      tabs: {
        servicios: resumenAcceso(accesoServicios),
        recibos: resumenAcceso(accesoRecibos || accesoServicios),
        bloqueo: resumenAcceso(accesoBloqueo),
        clientes_credito: resumenAcceso(accesoClientes),
        tickets: resumenAcceso(accesoTickets),
        clientes: resumenAcceso(accesoMaestroClientes),
        proveedores: resumenAcceso(accesoProveedor),
        transportadoras: resumenAcceso(accesoTransportadora),
        placas: resumenAcceso(accesoPlacas),
        ajustes: resumenAcceso(accesoAjustes),
        resumen: resumenAcceso(accesoPestanaResumen),
        resumen_diario: resumenAcceso(accesoResumen),
        resumen_reportes: resumenAcceso(accesoReportes || accesoResumen),
        resumen_indicadores: resumenAcceso(accesoIndicadores), // Maestro_Menu facturacion / Indicadores
        impuestos: resumenAcceso(accesoImpuestos),
        tarifas: resumenAcceso(accesoTarifas), // Maestro_Menu facturacion / Tarifas
      },
      permisosImpuestos: {
        puedeAgregar: await puedeAgregarImpuestos(base.rol),
      },
      // Pestaña Resumen: operaciones (de las que ve el usuario) con los interruptores "Por Área" y "Por Bodega"
      resumenDesglose: opsDesgloseResumen ? {
        area: opsVisiblesResumen(opsDesgloseResumen.area, accesoResumen),
        bodega: opsVisiblesResumen(opsDesgloseResumen.bodega, accesoResumen),
      } : null,
      // Pestaña Ajustes Servicios (Config_Servicios): permisos de Config_Parametros
      ajustesServicios,
      camposServicios: configServicios.CAMPOS,
      // Registro sin conexión de Recibos y Servicios (Config_Parametros facturacion / Offline)
      offline: await facturacionOffline.configPantalla().catch(() => ({ habilitado: false })),
      // Filtro de color Azul (servicios prellenados por el cliente): solo si alguna operación
      // del usuario está habilitada para el enlace público (Config_Parametros facturacion / Cliente)
      mostrarFiltroAzul: await mostrarFiltroAzulPara(accesoServicios || accesoRecibos).catch(() => false),
    }).replace(/<\/script>/gi, '<\\/script>');

    res.send(template.replace('__CONFIG__', config));
  } catch (err) {
    console.error('[facturacion GET /]', err);
    res.status(500).send(paginaError('Error interno del servidor'));
  }
});

// ── GET /api/bloqueos ─────────────────────────────────────────────────────
// En Facturación solo se muestran los registros donde Datos = 'Servicios'
router.get('/api/bloqueos', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoFacturacion(usuario, 'Bloqueo_datos');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [colDesde] = await pool.query("SHOW COLUMNS FROM Bloqueo_Nomina LIKE 'Desde'");
    const [rows] = await pool.execute(`
      SELECT b.ID AS id, b.Operación AS operacion, b.Quincena AS quincena,
             ${colDesde.length ? "DATE_FORMAT(b.Desde, '%Y-%m-%d %H:%i')" : 'NULL'} AS desde,
             DATE_FORMAT(b.Hasta, '%Y-%m-%d %H:%i') AS hasta,
             b.Año AS anio, b.Datos AS datos, b.Forma_Pago AS formaPago, b.Condición AS condicion,
             b.Usuario AS usuario, DATE_FORMAT(b.Fecha_Registro, '%Y-%m-%d %H:%i:%s') AS fechaRegistro, b.Modulo AS modulo,
             COALESCE(b.Regional, o.REGIONAL) AS regional
      FROM Bloqueo_Nomina b
      LEFT JOIN Maestro_Operaciones o ON b.Operación = o.OPERACIÓN
      WHERE b.Datos = 'Servicios'
      ORDER BY b.Fecha_Registro DESC
    `);
    res.json(rows);
  } catch (err) {
    console.error('[facturacion] GET /api/bloqueos:', err);
    res.status(500).json([]);
  }
});

// ── GET /api/clientes-credito ─────────────────────────────────────────────
router.get('/api/clientes-credito', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoFacturacion(usuario, 'Clientes_credito');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [[rows], [counts]] = await Promise.all([
      pool.execute(
        "SELECT ID as id, Bloqueo as bloqueo, `Cliente a Facturar` as clienteAFacturar, Nit as nit, Nombre as nombre, Usuario as usuario, Fecha_Registro as fechaRegistro FROM Maestro_Clientes_Credito ORDER BY `Cliente a Facturar` ASC"
      ),
      // Conteo de servicios: los recibos CREDITO se identifican por "Cliente a Facturar" (varios
      // clientes crédito comparten Nit, p. ej. las PEPSICO, y los recibos crédito casi no llevan Nit)
      pool.query(`
        SELECT r.\`Cliente a Facturar\` AS clienteAFacturar, COUNT(*) AS cnt
        FROM Dynamic_Servicios s
        JOIN Dynamic_Recibos r ON r.IdRecibo = s.IdRecibo
        WHERE r.\`Cliente a Facturar\` IS NOT NULL AND r.\`Cliente a Facturar\` <> ''
        GROUP BY r.\`Cliente a Facturar\`
      `)
    ]);
    const claveCliente = v => normalizarTexto(v);
    const countMap = new Map();
    counts.forEach(c => {
      const k = claveCliente(c.clienteAFacturar);
      countMap.set(k, (countMap.get(k) || 0) + (Number(c.cnt) || 0));
    });
    res.json(rows.map(r => ({ ...r, totalServicios: countMap.get(claveCliente(r.clienteAFacturar)) || 0 })));
  } catch (err) {
    console.error('[facturacion] GET /api/clientes-credito:', err);
    res.status(500).json([]);
  }
});

// ── GET /api/clientes-credito/:id/servicios (servicios de recibos con ese Cliente a Facturar) ──
router.get('/api/clientes-credito/:id/servicios', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = (await computarAccesoFacturacion(usuario, 'Clientes_credito')) || (await accesoMaestrosClientes(usuario));
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [cc] = await pool.query('SELECT `Cliente a Facturar` AS clienteAFacturar FROM Maestro_Clientes_Credito WHERE ID = ?', [req.params.id]);
    if (!cc.length || !String(cc[0].clienteAFacturar || '').trim()) return res.json([]);

    const [rows] = await pool.query(`
      SELECT
        s.IdServicio AS idServicio,
        s.IdRecibo AS idRecibo,
        r.\`Consecutivo Recibo\` AS consecutivoRecibo,
        DATE_FORMAT(s.\`Hora Inicio\`, '%Y-%m-%d %H:%i') AS fechaServicio,
        r.\`Operación\` AS operacion,
        ar.AREA AS area,
        ca.Actividad AS actividad,
        mp.Placa AS placa,
        s.Vehiculo AS vehiculo,
        s.Cantidad AS cantidad,
        s.Unidad AS unidad,
        s.\`Valor Unitario\` AS valorUnitario,
        ROUND(COALESCE(s.Cantidad, 0) * COALESCE(s.\`Valor Unitario\`, 0)) AS subtotal,
        COALESCE(r.\`Cliente a Facturar\`, mc.\`Razón social\`) AS cliente,
        r.Nit AS nit,
        s.\`Forma De Pago\` AS formaDePago,
        s.Estado AS estado,
        s.Usuario AS usuario,
        DATE_FORMAT(s.Fecha, '%Y-%m-%d %H:%i:%s') AS fechaRegistro
      FROM Dynamic_Recibos r
      JOIN Dynamic_Servicios s ON s.IdRecibo = r.IdRecibo
      LEFT JOIN Config_Area ar ON s.Area = ar.ID
      LEFT JOIN Config_Actividad ca ON s.Actividad = ca.ID
      LEFT JOIN Maestro_Placas mp ON s.PL1 = mp.ID
      LEFT JOIN Maestro_Clientes mc ON r.Nit = mc.\`Código\`
      WHERE r.\`Cliente a Facturar\` = ?
      ORDER BY s.\`Hora Inicio\` DESC, s.IdServicio DESC
      LIMIT 500
    `, [cc[0].clienteAFacturar]);
    res.json(rows);
  } catch (err) {
    console.error('[facturacion] GET /api/clientes-credito/:id/servicios:', err);
    res.status(500).json([]);
  }
});

// ── POST /api/clientes-credito (Agregar Cliente Crédito) ───────────────────
router.post('/api/clientes-credito', async (req, res) => {
  try {
    const { usuario } = req.query;
    const { clienteAFacturar, nit, nombre, bloqueo } = req.body;

    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Clientes_credito');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    if (!(await puedeGestionarClientesCredito(acceso.rol))) {
      return res.status(403).json({ error: 'Su rol no tiene permiso para agregar clientes crédito' });
    }

    if (!clienteAFacturar || !clienteAFacturar.trim()) {
      return res.status(400).json({ error: 'El Cliente a Facturar es obligatorio.' });
    }

    const clienteUpper = clienteAFacturar.trim().toUpperCase();
    const nitVal = nit ? parseInt(nit) : null;
    const nombreVal = (nombre || '').trim() || null;
    const bloqueoVal = (bloqueo === 0 || bloqueo === '0') ? 0 : 1;
    const newId = crypto.randomUUID().slice(0, 8);
    const usuarioVal = acceso.usuarioNombre || usuario;

    await pool.execute(
      'INSERT INTO Maestro_Clientes_Credito (ID, Bloqueo, `Cliente a Facturar`, Nit, Nombre, Usuario, Fecha_Registro) VALUES (?, ?, ?, ?, ?, ?, NOW())',
      [newId, bloqueoVal, clienteUpper, nitVal, nombreVal, usuarioVal]
    );

    res.json({ ok: true, id: newId, clienteAFacturar: clienteUpper, nit: nitVal, nombre: nombreVal, bloqueo: bloqueoVal, usuario: usuarioVal });
  } catch (err) {
    console.error('[facturacion] POST /api/clientes-credito:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/clientes-credito/toggle (Alternar Bloqueo 1/0) ───────────────
router.post('/api/clientes-credito/toggle', async (req, res) => {
  try {
    const { usuario } = req.query;
    const { id, nuevoEstado } = req.body;

    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Clientes_credito');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    if (!(await puedeGestionarClientesCredito(acceso.rol))) {
      return res.status(403).json({ error: 'Su rol no tiene permiso para modificar el bloqueo' });
    }

    if (!id) return res.status(400).json({ error: 'ID es obligatorio' });

    let val = 1;
    if (typeof nuevoEstado !== 'undefined') {
      val = nuevoEstado ? 1 : 0;
      await pool.execute('UPDATE Maestro_Clientes_Credito SET Bloqueo = ? WHERE ID = ?', [val, id]);
    } else {
      await pool.execute('UPDATE Maestro_Clientes_Credito SET Bloqueo = IF(Bloqueo = 1, 0, 1) WHERE ID = ?', [id]);
      const [r] = await pool.execute('SELECT Bloqueo FROM Maestro_Clientes_Credito WHERE ID = ? LIMIT 1', [id]);
      val = r.length ? r[0].Bloqueo : 1;
    }

    res.json({ ok: true, id, bloqueo: val });
  } catch (err) {
    console.error('[facturacion] POST /api/clientes-credito/toggle:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/buscar-cliente (Buscar Nit en Maestro_Clientes) ───────────────
router.get('/api/buscar-cliente', async (req, res) => {
  try {
    const nit = req.query.nit || req.query.q;
    if (!nit) return res.status(400).json({ error: 'Parámetro nit requerido' });

    const cleanNit = parseInt(String(nit).replace(/[^0-9]/g, ''));
    if (isNaN(cleanNit)) return res.json({ encontrado: false });

    const [rows] = await pool.execute(
      `SELECT \`Código\` as codigo, \`Razón social\` as razonSocial, Telefono as telefono,
              \`Correo F.E.\` as correoFE, \`Desc. condicion de pago\` as condicionPago,
              RTSERVIC as rtservic, RTIVA as rtiva, RTICA as rtica
       FROM Maestro_Clientes WHERE \`Código\` = ? LIMIT 1`,
      [cleanNit]
    );

    if (rows.length && rows[0].razonSocial) {
      return res.json({
        encontrado: true,
        codigo: rows[0].codigo,
        razonSocial: rows[0].razonSocial.trim(),
        telefono: rows[0].telefono || '',
        correoFE: rows[0].correoFE || '',
        condicionPago: rows[0].condicionPago || '',
        rtservic: rows[0].rtservic || '',
        rtiva: rows[0].rtiva || '',
        rtica: rows[0].rtica || ''
      });
    }

    res.json({ encontrado: false });
  } catch (err) {
    console.error('[facturacion] GET /api/buscar-cliente:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/clientes-credito/info ─────────────────────────────────────────
router.get('/api/clientes-credito/info', async (req, res) => {
  try {
    const [rows] = await pool.execute(
      'SELECT ID as id, Bloqueo as bloqueo, `Cliente a Facturar` as clienteAFacturar, Nit as nit, Nombre as nombre FROM Maestro_Clientes_Credito ORDER BY `Cliente a Facturar` ASC'
    );
    const ones = rows.filter(r => r.bloqueo === 1).map(r => r.clienteAFacturar);
    const zeros = rows.filter(r => r.bloqueo === 0).map(r => r.clienteAFacturar);

    let infoText = '';
    if (ones.length > zeros.length) {
      infoText = zeros.length > 0 
        ? `Todos menos: ${zeros.join(', ')}`
        : 'Todos los clientes de crédito configurados';
    } else {
      infoText = ones.length > 0
        ? `Se bloquearán los clientes: ${ones.join(', ')}`
        : 'Ningún cliente preseleccionado para bloqueo';
    }

    res.json({
      total: rows.length,
      onesCount: ones.length,
      zerosCount: zeros.length,
      totalHabilitados: ones.length,
      totalExcluidos: zeros.length,
      ones,
      zeros,
      infoText,
      resumenTexto: infoText,
      clients: rows
    });
  } catch (err) {
    console.error('[facturacion] GET /api/clientes-credito/info:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── PUT & POST /api/clientes-credito/actualizar (Editar Cliente Crédito) ────
async function handleActualizarCliente(req, res) {
  try {
    const { usuario } = req.query;
    const id = req.params.id || req.body.id;
    const { clienteAFacturar, nit, nombre, bloqueo } = req.body;

    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Clientes_credito');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    if (!(await puedeGestionarClientesCredito(acceso.rol))) {
      return res.status(403).json({ error: 'Su rol no tiene permiso para editar clientes crédito' });
    }

    if (!id) return res.status(400).json({ error: 'ID es obligatorio' });
    if (!clienteAFacturar || !clienteAFacturar.trim()) {
      return res.status(400).json({ error: 'El Cliente a Facturar es obligatorio.' });
    }

    const clienteUpper = clienteAFacturar.trim().toUpperCase();
    const nitVal = nit ? parseInt(nit) : null;
    const nombreVal = (nombre || '').trim() || null;
    const bloqueoVal = (bloqueo === 0 || bloqueo === '0') ? 0 : 1;
    const usuarioVal = acceso.usuarioNombre || usuario;

    await pool.execute(
      'UPDATE Maestro_Clientes_Credito SET `Cliente a Facturar` = ?, Nit = ?, Nombre = ?, Bloqueo = ?, Usuario = ? WHERE ID = ?',
      [clienteUpper, nitVal, nombreVal, bloqueoVal, usuarioVal, id]
    );

    res.json({ ok: true, id, clienteAFacturar: clienteUpper, nit: nitVal, nombre: nombreVal, bloqueo: bloqueoVal, usuario: usuarioVal });
  } catch (err) {
    console.error('[facturacion] UPDATE cliente-credito:', err);
    res.status(500).json({ error: err.message });
  }
}
router.put('/api/clientes-credito/:id', handleActualizarCliente);
router.post('/api/clientes-credito/actualizar', handleActualizarCliente);

// ── DELETE & POST /api/clientes-credito/eliminar (Eliminar Cliente Crédito) ─
async function handleEliminarCliente(req, res) {
  try {
    const { usuario } = req.query;
    const id = req.params.id || req.body.id;

    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Clientes_credito');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    if (!(await puedeGestionarClientesCredito(acceso.rol))) {
      return res.status(403).json({ error: 'Su rol no tiene permiso para eliminar clientes crédito' });
    }

    if (!id) return res.status(400).json({ error: 'ID es obligatorio' });

    const [result] = await pool.execute('DELETE FROM Maestro_Clientes_Credito WHERE ID = ?', [id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Cliente no encontrado' });
    }

    res.json({ ok: true, id });
  } catch (err) {
    console.error('[facturacion] DELETE cliente-credito:', err);
    res.status(500).json({ error: err.message });
  }
}
router.delete('/api/clientes-credito/:id', handleEliminarCliente);
router.post('/api/clientes-credito/eliminar', handleEliminarCliente);

// ── GET /api/maestro-clientes (Listado completo de Maestro_Clientes) ───────
router.get('/api/maestro-clientes', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await accesoMaestrosClientes(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [[rows], [counts]] = await Promise.all([pool.query(`
      SELECT
        \`Solicitar Actualización\` AS solicitarActualizacion,
        \`Código\` AS codigo,
        \`Razón social\` AS razonSocial,
        \`RTICA\` AS rtica,
        \`RTIVA\` AS rtiva,
        \`RTSERVIC\` AS rtservic,
        DATE_FORMAT(\`Fecha última venta\`, '%Y-%m-%d') AS fechaUltimaVenta,
        \`Depto/Estado\` AS deptoEstado,
        \`Ciudad\` AS ciudad,
        \`Dirección 1\` AS direccion1,
        \`Telefono\` AS telefono,
        \`Desc. condicion de pago\` AS condicionPago,
        \`Correo F.E.\` AS correoFE,
        \`Buscar Cliente\` AS buscarCliente,
        \`Usuario\` AS usuario,
        DATE_FORMAT(\`Fecha Registro\`, '%Y-%m-%d %H:%i:%s') AS fechaRegistro,
        \`Documento\` AS documento,
        \`Observaciones\` AS observaciones
      FROM Maestro_Clientes
      ORDER BY \`Fecha Registro\` DESC, \`Razón social\` ASC
    `),
      // Conteo de servicios por cliente: Nit del recibo (Dynamic_Recibos) al que pertenece cada servicio
      pool.query(`
        SELECT r.Nit AS nit, COUNT(*) AS cnt
        FROM Dynamic_Servicios s
        JOIN Dynamic_Recibos r ON r.IdRecibo = s.IdRecibo
        WHERE r.Nit IS NOT NULL
        GROUP BY r.Nit
      `)
    ]);
    const countMap = new Map(counts.map(c => [String(c.nit), Number(c.cnt) || 0]));
    res.json(rows.map(r => ({ ...r, totalServicios: countMap.get(String(r.codigo)) || 0 })));
  } catch (err) {
    console.error('[facturacion] GET /api/maestro-clientes:', err);
    res.status(500).json([]);
  }
});

// ── GET /api/maestro-clientes/:codigo/servicios (servicios de recibos con Nit = ese cliente) ──
router.get('/api/maestro-clientes/:codigo/servicios', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    if (!(await accesoMaestrosClientes(usuario))) return res.status(403).json({ error: 'No autorizado' });

    const [rows] = await pool.query(`
      SELECT
        s.IdServicio AS idServicio,
        s.IdRecibo AS idRecibo,
        r.\`Consecutivo Recibo\` AS consecutivoRecibo,
        DATE_FORMAT(s.\`Hora Inicio\`, '%Y-%m-%d %H:%i') AS fechaServicio,
        r.\`Operación\` AS operacion,
        ar.AREA AS area,
        ca.Actividad AS actividad,
        mp.Placa AS placa,
        s.Vehiculo AS vehiculo,
        s.Cantidad AS cantidad,
        s.Unidad AS unidad,
        s.\`Valor Unitario\` AS valorUnitario,
        ROUND(COALESCE(s.Cantidad, 0) * COALESCE(s.\`Valor Unitario\`, 0)) AS subtotal,
        COALESCE(r.\`Cliente a Facturar\`, mc.\`Razón social\`) AS cliente,
        r.Nit AS nit,
        s.\`Forma De Pago\` AS formaDePago,
        s.Estado AS estado,
        s.Usuario AS usuario,
        DATE_FORMAT(s.Fecha, '%Y-%m-%d %H:%i:%s') AS fechaRegistro
      FROM Dynamic_Recibos r
      JOIN Dynamic_Servicios s ON s.IdRecibo = r.IdRecibo
      LEFT JOIN Config_Area ar ON s.Area = ar.ID
      LEFT JOIN Config_Actividad ca ON s.Actividad = ca.ID
      LEFT JOIN Maestro_Placas mp ON s.PL1 = mp.ID
      LEFT JOIN Maestro_Clientes mc ON r.Nit = mc.\`Código\`
      WHERE r.Nit = ?
      ORDER BY s.\`Hora Inicio\` DESC, s.IdServicio DESC
      LIMIT 500
    `, [req.params.codigo]);
    res.json(rows);
  } catch (err) {
    console.error('[facturacion] GET /api/maestro-clientes/:codigo/servicios:', err);
    res.status(500).json([]);
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// ── Eliminar cliente y Corregir Nit (Config_Parametros facturacion / Clientes) ──
// Dynamic_Recibos.Nit tiene FK a Maestro_Clientes.Código con ON DELETE SET NULL: antes de
// borrar un cliente se pasa su Nit al reemplazo para que ningún recibo quede sin Nit.
// Maestro_Placas tiene UNIQUE (Placa, Nit): si la placa ya existe con el Nit destino, se
// unifica (sus servicios pasan a esa placa con PL1 y la placa repetida se borra).
// ══════════════════════════════════════════════════════════════════════════════
const NIT_CONSUMIDOR_FINAL = 222222222222;
const MAX_INT_CLIENTES_CREDITO = 2147483647; // Maestro_Clientes_Credito.Nit es INT

function parseNitCliente(valor) {
  const texto = String(valor == null ? '' : valor).trim();
  if (!/^\d{1,15}$/.test(texto)) return null;
  const n = Number(texto);
  return n > 0 ? n : null;
}

async function accesoEliminarClientes(usuario) {
  const acceso = await accesoMaestrosClientes(usuario);
  if (!acceso) return null;
  return (await puedeEliminarClientes(acceso.rol)) ? acceso : null;
}

async function impactoNitCliente(conn, nit) {
  const [[[r]], [[s]], [[p]], [[cp]], [credito]] = await Promise.all([
    conn.query('SELECT COUNT(*) AS n FROM Dynamic_Recibos WHERE Nit = ?', [nit]),
    conn.query('SELECT COUNT(*) AS n FROM Dynamic_Recibos r JOIN Dynamic_Servicios s ON s.IdRecibo = r.IdRecibo WHERE r.Nit = ?', [nit]),
    conn.query('SELECT COUNT(*) AS n FROM Maestro_Placas WHERE Nit = ?', [nit]),
    conn.query('SELECT COUNT(*) AS n FROM Dynamic_Recibos WHERE `Cliente por Placa` = ?', [String(nit)]),
    conn.query('SELECT ID AS id, `Cliente a Facturar` AS clienteAFacturar FROM Maestro_Clientes_Credito WHERE Nit = ?', [nit]),
  ]);
  return {
    recibos: Number(r.n) || 0,
    servicios: Number(s.n) || 0,
    placas: Number(p.n) || 0,
    clientePorPlaca: Number(cp.n) || 0,
    clientesCredito: credito,
  };
}

// Pasa recibos, "Cliente por Placa" y placas del Nit viejo al nuevo (el cliente nuevo ya existe).
async function moverNitCliente(conn, viejo, nuevo) {
  const [choques] = await conn.query(
    `SELECT v.ID AS idViejo, n.ID AS idNuevo, v.Placa AS placa
       FROM Maestro_Placas v
       JOIN Maestro_Placas n ON n.Placa = v.Placa AND n.Nit = ?
      WHERE v.Nit = ?`,
    [nuevo, viejo]
  );
  let serviciosPlaca = 0;
  for (const c of choques) {
    const [u] = await conn.query('UPDATE Dynamic_Servicios SET PL1 = ? WHERE PL1 = ?', [c.idNuevo, c.idViejo]);
    serviciosPlaca += u.affectedRows;
    await conn.query('DELETE FROM Maestro_Placas WHERE ID = ?', [c.idViejo]);
  }
  const [up] = await conn.query('UPDATE Maestro_Placas SET Nit = ? WHERE Nit = ?', [nuevo, viejo]);
  const [ur] = await conn.query('UPDATE Dynamic_Recibos SET Nit = ? WHERE Nit = ?', [nuevo, viejo]);
  const [ucp] = await conn.query('UPDATE Dynamic_Recibos SET `Cliente por Placa` = ? WHERE `Cliente por Placa` = ?', [String(nuevo), String(viejo)]);
  return {
    recibos: ur.affectedRows,
    clientePorPlaca: ucp.affectedRows,
    placas: up.affectedRows,
    placasUnificadas: choques.map(c => c.placa),
    serviciosPlaca,
  };
}

// ── GET /api/maestro-clientes/:codigo/impacto (qué cambia al eliminar o corregir) ──
router.get('/api/maestro-clientes/:codigo/impacto', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    if (!(await accesoEliminarClientes(usuario))) return res.status(403).json({ error: 'No autorizado para eliminar o corregir clientes.' });
    const codigo = parseNitCliente(req.params.codigo);
    if (!codigo) return res.status(400).json({ error: 'Código no válido.' });

    const [cli] = await pool.query('SELECT `Código` AS codigo, `Razón social` AS razonSocial FROM Maestro_Clientes WHERE `Código` = ?', [codigo]);
    if (!cli.length) return res.status(404).json({ error: 'El cliente no existe.' });
    res.json({ cliente: cli[0], ...(await impactoNitCliente(pool, codigo)) });
  } catch (err) {
    console.error('[facturacion] GET /api/maestro-clientes/:codigo/impacto:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/maestro-clientes/:codigo/eliminar { reemplazo } ──
// Sin recibos ni placas se borra directo; si tiene, exige el Nit de reemplazo (Consumidor Final u otro).
router.post('/api/maestro-clientes/:codigo/eliminar', async (req, res) => {
  const { usuario } = req.query;
  if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
  const acceso = await accesoEliminarClientes(usuario).catch(() => null);
  if (!acceso) return res.status(403).json({ error: 'No autorizado para eliminar clientes.' });
  const codigo = parseNitCliente(req.params.codigo);
  if (!codigo) return res.status(400).json({ error: 'Código no válido.' });
  if (codigo === NIT_CONSUMIDOR_FINAL) return res.status(400).json({ error: 'El cliente Consumidor Final no se puede eliminar.' });
  const reemplazo = req.body.reemplazo == null || req.body.reemplazo === '' ? null : parseNitCliente(req.body.reemplazo);
  if (req.body.reemplazo && !reemplazo) return res.status(400).json({ error: 'El Nit de reemplazo no es válido.' });
  if (reemplazo === codigo) return res.status(400).json({ error: 'El cliente de reemplazo debe ser distinto al que se elimina.' });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [cli] = await conn.query('SELECT * FROM Maestro_Clientes WHERE `Código` = ? FOR UPDATE', [codigo]);
    if (!cli.length) { await conn.rollback(); return res.status(404).json({ error: 'El cliente ya no existe.' }); }

    const impacto = await impactoNitCliente(conn, codigo);
    if (impacto.clientesCredito.length) {
      await conn.rollback();
      return res.status(409).json({
        error: `El cliente está asignado en Clientes Crédito (${impacto.clientesCredito.map(c => c.clienteAFacturar).join(', ')}). Cambie primero el Nit allí.`,
      });
    }

    const requiereReemplazo = impacto.recibos > 0 || impacto.placas > 0 || impacto.clientePorPlaca > 0;
    let movido = null;
    let clienteReemplazo = null;
    if (requiereReemplazo) {
      if (!reemplazo) {
        await conn.rollback();
        return res.status(409).json({ error: 'El cliente tiene recibos o placas relacionados: escoja con qué cliente reemplazarlo.', impacto });
      }
      const [rep] = await conn.query('SELECT `Código` AS codigo, `Razón social` AS razonSocial FROM Maestro_Clientes WHERE `Código` = ? FOR UPDATE', [reemplazo]);
      if (!rep.length) { await conn.rollback(); return res.status(400).json({ error: `El cliente de reemplazo ${reemplazo} no existe en Maestro_Clientes.` }); }
      clienteReemplazo = rep[0];
      movido = await moverNitCliente(conn, codigo, reemplazo);
    }

    await conn.query('DELETE FROM Maestro_Clientes WHERE `Código` = ?', [codigo]);
    await conn.commit();

    const resumen = {
      accion: 'eliminar',
      cliente: { codigo, razonSocial: cli[0]['Razón social'] },
      reemplazo: clienteReemplazo,
      serviciosAfectados: requiereReemplazo ? impacto.servicios : 0,
      ...(movido || { recibos: 0, clientePorPlaca: 0, placas: 0, placasUnificadas: [], serviciosPlaca: 0 }),
    };
    console.log(`[facturacion] Cliente eliminado por ${acceso.usuarioId || usuario}:`, JSON.stringify({ ...resumen, registro: cli[0] }));
    res.json({ ok: true, resumen });
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error('[facturacion] POST /api/maestro-clientes/:codigo/eliminar:', err);
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// ── POST /api/maestro-clientes/:codigo/corregir-nit { nuevoNit } ──
// Crea el cliente con el Nit correcto (copia de todos sus datos), pasa recibos, placas y clientes
// crédito a ese Nit y borra el registro con el Nit errado. El Nit nuevo no debe existir.
router.post('/api/maestro-clientes/:codigo/corregir-nit', async (req, res) => {
  const { usuario } = req.query;
  if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
  const acceso = await accesoEliminarClientes(usuario).catch(() => null);
  if (!acceso) return res.status(403).json({ error: 'No autorizado para corregir el Nit de clientes.' });
  const codigo = parseNitCliente(req.params.codigo);
  if (!codigo) return res.status(400).json({ error: 'Código no válido.' });
  if (codigo === NIT_CONSUMIDOR_FINAL) return res.status(400).json({ error: 'El Nit de Consumidor Final no se puede corregir.' });
  const nuevo = parseNitCliente(req.body.nuevoNit);
  if (!nuevo) return res.status(400).json({ error: 'El Nit correcto debe tener solo números (máximo 15 dígitos).' });
  if (nuevo === codigo) return res.status(400).json({ error: 'El Nit correcto es igual al actual.' });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [cli] = await conn.query('SELECT * FROM Maestro_Clientes WHERE `Código` = ? FOR UPDATE', [codigo]);
    if (!cli.length) { await conn.rollback(); return res.status(404).json({ error: 'El cliente ya no existe.' }); }
    const [existe] = await conn.query('SELECT `Código` AS codigo, `Razón social` AS razonSocial FROM Maestro_Clientes WHERE `Código` = ? FOR UPDATE', [nuevo]);
    if (existe.length) {
      await conn.rollback();
      return res.status(409).json({
        error: `Ya existe el cliente ${nuevo} - ${existe[0].razonSocial || ''}. Para pasar los recibos a ese cliente use "Eliminar Cliente" y escójalo como reemplazo.`,
      });
    }

    const impacto = await impactoNitCliente(conn, codigo);
    if (impacto.clientesCredito.length && nuevo > MAX_INT_CLIENTES_CREDITO) {
      await conn.rollback();
      return res.status(400).json({ error: `El cliente está en Clientes Crédito y allí el Nit admite máximo ${MAX_INT_CLIENTES_CREDITO}.` });
    }

    // Copia del cliente con el Nit correcto (todas las columnas; Buscar Cliente = "Nit ** Razón social")
    const [cols] = await conn.query('SHOW COLUMNS FROM Maestro_Clientes');
    const nombres = cols.map(c => c.Field);
    const valores = nombres.map(n => {
      if (n === 'Código') return '?';
      if (n === 'Buscar Cliente') return "CONCAT(?, ' ** ', COALESCE(`Razón social`, ''))";
      return `\`${n}\``;
    });
    await conn.query(
      `INSERT INTO Maestro_Clientes (${nombres.map(n => `\`${n}\``).join(', ')})
       SELECT ${valores.join(', ')} FROM Maestro_Clientes WHERE \`Código\` = ?`,
      [nuevo, String(nuevo), codigo]
    );

    const movido = await moverNitCliente(conn, codigo, nuevo);
    const [uc] = await conn.query('UPDATE Maestro_Clientes_Credito SET Nit = ? WHERE Nit = ?', [nuevo, codigo]);
    await conn.query('DELETE FROM Maestro_Clientes WHERE `Código` = ?', [codigo]);
    await conn.commit();

    const resumen = {
      accion: 'corregir',
      cliente: { codigo, razonSocial: cli[0]['Razón social'] },
      nuevoNit: nuevo,
      serviciosAfectados: impacto.servicios,
      clientesCredito: uc.affectedRows,
      ...movido,
    };
    console.log(`[facturacion] Nit de cliente corregido por ${acceso.usuarioId || usuario}:`, JSON.stringify(resumen));
    res.json({ ok: true, resumen });
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error('[facturacion] POST /api/maestro-clientes/:codigo/corregir-nit:', err);
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// ── GET /api/maestro-clientes/contexto-operacion (Ubicación por Operación del usuario) ──
router.get('/api/maestro-clientes/contexto-operacion', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await accesoMaestrosClientes(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const userOp = String(acceso.operacion || '').split(',')[0].trim();
    let opZona = null, opCC = null, opDir = userOp;

    if (userOp) {
      const [rows] = await pool.execute(
        'SELECT `OPERACIÓN` as operacion, REGIONAL as regional, ZONA as zona, `C.C.` as cc, DIRECCION as direccion FROM Maestro_Operaciones WHERE `OPERACIÓN` = ? LIMIT 1',
        [userOp]
      );
      if (rows.length) {
        opZona = rows[0].zona || rows[0].regional || null;
        opCC = rows[0].cc || null;
        opDir = rows[0].operacion || rows[0].direccion || userOp;
      }
    }

    res.json({
      operacion: userOp,
      deptoEstado: opZona,
      ciudad: opCC,
      direccion1: opDir,
      puedeEditarRetenciones: await puedeEditarRetenciones(acceso.rol)
    });
  } catch (err) {
    console.error('[facturacion] GET /api/maestro-clientes/contexto-operacion:', err);
    res.status(500).json({ error: err.message });
  }
});

// Sube el Rut del cliente a Clientes_Images/ del bucket central y devuelve la ruta guardada
// en Maestro_Clientes.Documento. Si falla, el error lleva la ruta en err.nombreArchivo.
async function subirDocumentoCliente(codigo, archivo, ahoraBogota) {
  const ext = path.extname(archivo.originalname) || '.pdf';
  const timestamp = ahoraBogota.replace(/[^0-9]/g, '').slice(8, 14) || Date.now().toString().slice(-6);
  const nombreArchivo = `Clientes_Images/${codigo}.Documento.${timestamp}${ext}`;
  try {
    const { storage } = require('../services/storage');
    const BUCKET_NAME = process.env.GCS_BUCKET_NAME || 'talenthub_central';
    await storage.bucket(BUCKET_NAME).file(nombreArchivo).save(archivo.buffer, {
      contentType: archivo.mimetype || 'application/octet-stream'
    });
    return nombreArchivo;
  } catch (err) {
    err.nombreArchivo = nombreArchivo;
    throw err;
  }
}

// ── POST /api/maestro-clientes (Agregar Cliente) ───────────────────────────
router.post('/api/maestro-clientes', uploadServicio.single('documento'), async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await accesoMaestrosClientes(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    if (!(await puedeGestionarMaestros(acceso.rol))) {
      return res.status(403).json({ error: 'No autorizado para crear clientes.' });
    }

    const codigoRaw = String(req.body.codigo || '').replace(/[^0-9]/g, '');
    const codigo = Number(codigoRaw);
    if (!codigo || codigo <= 0) {
      return res.status(400).json({ error: 'El Código (NIT) es obligatorio y debe ser numérico mayor a 0.' });
    }

    const [existe] = await pool.execute('SELECT `Código` FROM Maestro_Clientes WHERE `Código` = ? LIMIT 1', [codigo]);
    if (existe.length) {
      return res.status(400).json({ error: `Ya existe un cliente con el código ${codigo}.` });
    }

    const razonSocial = String(req.body.razonSocial || '').trim().toUpperCase();
    if (!razonSocial) return res.status(400).json({ error: 'La Razón Social es obligatoria.' });

    const telefono = String(req.body.telefono || '').trim();
    if (!telefono) return res.status(400).json({ error: 'El Teléfono es obligatorio.' });

    const correoFE = String(req.body.correoFE || '').trim();
    if (!correoFE) return res.status(400).json({ error: 'El Correo F.E. es obligatorio.' });

    const observaciones = req.body.observaciones ? String(req.body.observaciones).trim() : null;

    // Retenciones: solo si tiene permiso Facturación o Sistema
    const puedeRet = await puedeEditarRetenciones(acceso.rol);
    const rtica = (puedeRet && req.body.rtica) ? String(req.body.rtica).trim() : null;
    const rtiva = (puedeRet && req.body.rtiva) ? String(req.body.rtiva).trim() : null;
    const rtservic = (puedeRet && req.body.rtservic) ? String(req.body.rtservic).trim() : null;

    // Ubicación por Operación del usuario
    const userOp = String(acceso.operacion || '').split(',')[0].trim();
    let deptoEstado = null, ciudad = null, direccion1 = userOp || '';
    if (userOp) {
      const [opRows] = await pool.execute(
        'SELECT ZONA, `C.C.`, `OPERACIÓN`, DIRECCION FROM Maestro_Operaciones WHERE `OPERACIÓN` = ? LIMIT 1',
        [userOp]
      );
      if (opRows.length) {
        deptoEstado = opRows[0].ZONA || null;
        ciudad = opRows[0]['C.C.'] || null;
        direccion1 = opRows[0]['OPERACIÓN'] || opRows[0].DIRECCION || userOp;
      }
    }
    if (req.body.deptoEstado) deptoEstado = String(req.body.deptoEstado).trim();
    if (req.body.ciudad) ciudad = String(req.body.ciudad).trim();
    if (req.body.direccion1) direccion1 = String(req.body.direccion1).trim();

    const buscarCliente = `${codigo} ** ${razonSocial}`;
    const usuarioVal = acceso.usuarioNombre || usuario;
    const ahoraBogota = formatearAhoraBogota();

    // Documento opcional (Rut Cliente) subido a talenthub_central
    let documentoPath = null;
    if (req.file && req.file.buffer) {
      try {
        documentoPath = await subirDocumentoCliente(codigo, req.file, ahoraBogota);
      } catch (storageErr) {
        console.warn('[facturacion] Error guardando archivo de Rut Cliente en storage:', storageErr.message);
        documentoPath = storageErr.nombreArchivo || null;
      }
    }

    await pool.execute(
      `INSERT INTO Maestro_Clientes (
        \`Solicitar Actualización\`, \`Código\`, \`Raz\u00f3n social\`,
        \`RTICA\`, \`RTIVA\`, \`RTSERVIC\`,
        \`Fecha última venta\`, \`Depto/Estado\`, \`Ciudad\`, \`Dirección 1\`,
        \`Telefono\`, \`Desc. condicion de pago\`, \`Correo F.E.\`,
        \`Buscar Cliente\`, \`Usuario\`, \`Fecha Registro\`, \`Documento\`, \`Observaciones\`
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        'NUEVO', codigo, razonSocial,
        rtica, rtiva, rtservic,
        null, deptoEstado, ciudad, direccion1,
        telefono, 'CONTADO', correoFE,
        buscarCliente, usuarioVal, ahoraBogota, documentoPath, observaciones
      ]
    );

    res.json({
      ok: true,
      codigo,
      razonSocial,
      telefono,
      correoFE,
      deptoEstado,
      ciudad,
      direccion1,
      buscarCliente,
      documento: documentoPath,
      usuario: usuarioVal,
      fechaRegistro: ahoraBogota
    });
  } catch (err) {
    console.error('[facturacion] POST /api/maestro-clientes:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── PUT/POST /api/maestro-clientes/:codigo (Editar Cliente) ─────────────────
async function handleActualizarCliente(req, res) {
  try {
    const { usuario } = req.query;
    const codigo = Number(req.params.codigo || req.body.codigo);
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await accesoMaestrosClientes(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    if (!codigo) return res.status(400).json({ error: 'Código de cliente obligatorio' });

    if (!(await puedeGestionarMaestros(acceso.rol))) {
      return res.status(403).json({ error: 'No autorizado para editar clientes.' });
    }

    const razonSocial = String(req.body.razonSocial || '').trim().toUpperCase();
    if (!razonSocial) return res.status(400).json({ error: 'La Razón Social es obligatoria.' });
    const telefono = String(req.body.telefono || '').trim();
    if (!telefono) return res.status(400).json({ error: 'El Teléfono es obligatorio.' });
    const correoFE = String(req.body.correoFE || '').trim();
    if (!correoFE) return res.status(400).json({ error: 'El Correo F.E. es obligatorio.' });

    const puedeRet = await puedeEditarRetenciones(acceso.rol);
    const buscarCliente = `${codigo} ** ${razonSocial}`;
    const textoONull = (v) => (v ? String(v).trim() : null) || null;
    const observaciones = req.body.observaciones !== undefined ? textoONull(req.body.observaciones) : null;

    const sets = ['`Raz\u00f3n social` = ?', '`Telefono` = ?', '`Correo F.E.` = ?', '`Buscar Cliente` = ?', '`Observaciones` = ?'];
    const params = [razonSocial, telefono, correoFE, buscarCliente, observaciones];
    // Ubicación: solo si el formulario la envía (se conserva la actual si no viene)
    [['deptoEstado', '`Depto/Estado`'], ['ciudad', '`Ciudad`'], ['direccion1', '`Dirección 1`']].forEach(([k, col]) => {
      if (req.body[k] !== undefined) { sets.push(`${col} = ?`); params.push(textoONull(req.body[k])); }
    });
    // Retenciones: solo 'Roles que pueden editar retenciones de Clientes' (Config_Parametros facturacion / Clientes)
    if (puedeRet) {
      [['rtica', '`RTICA`'], ['rtiva', '`RTIVA`'], ['rtservic', '`RTSERVIC`']].forEach(([k, col]) => {
        if (req.body[k] !== undefined) { sets.push(`${col} = ?`); params.push(textoONull(req.body[k])); }
      });
    }
    // Rut Cliente opcional: reemplaza el documento actual
    let documentoPath = null;
    if (req.file && req.file.buffer) {
      try {
        documentoPath = await subirDocumentoCliente(codigo, req.file, formatearAhoraBogota());
      } catch (storageErr) {
        console.error('[facturacion] Error guardando archivo de Rut Cliente en storage:', storageErr.message);
        return res.status(500).json({ error: 'No se pudo subir el documento del cliente.' });
      }
      sets.push('`Documento` = ?');
      params.push(documentoPath);
    }

    params.push(codigo);
    await pool.execute(`UPDATE Maestro_Clientes SET ${sets.join(', ')} WHERE \`Código\` = ?`, params);

    res.json({ ok: true, codigo, razonSocial, telefono, correoFE, buscarCliente, documento: documentoPath });
  } catch (err) {
    console.error('[facturacion] UPDATE maestro-clientes:', err);
    res.status(500).json({ error: err.message });
  }
}
router.put('/api/maestro-clientes/:codigo', uploadServicio.single('documento'), handleActualizarCliente);
router.post('/api/maestro-clientes/actualizar', uploadServicio.single('documento'), handleActualizarCliente);

// ── GET /api/maestro-transportadoras (Listado de Maestro_Transportadora) ───
router.get('/api/maestro-transportadoras', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await accesoMaestrosClientes(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [[rows], [counts]] = await Promise.all([
      pool.query(`
        SELECT
          ID AS id,
          Transportadora AS transportadora,
          Usuario AS usuario,
          DATE_FORMAT(\`Fecha Ingreso\`, '%Y-%m-%d %H:%i:%s') AS fechaIngreso
        FROM Maestro_Transportadora
        ORDER BY \`Fecha Ingreso\` DESC, Transportadora ASC
      `),
      pool.query(`
        SELECT Transportadora AS id, COUNT(*) AS cnt
        FROM Dynamic_Servicios
        WHERE Transportadora IS NOT NULL AND Transportadora != ''
        GROUP BY Transportadora
      `)
    ]);

    const countMap = new Map(counts.map(c => [String(c.id), Number(c.cnt) || 0]));
    res.json(rows.map(r => ({
      ...r,
      totalServicios: countMap.get(String(r.id)) || 0
    })));
  } catch (err) {
    console.error('[facturacion] GET /api/maestro-transportadoras:', err);
    res.status(500).json([]);
  }
});

// ── PUT/POST /api/maestro-transportadoras/:id (Editar Transportadora) ──────
async function handleActualizarTransportadora(req, res) {
  try {
    const { usuario } = req.query;
    const id = req.params.id || req.body.id;
    const { transportadora } = req.body;

    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await accesoMaestrosClientes(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    if (!(await puedeGestionarMaestros(acceso.rol))) {
      return res.status(403).json({ error: 'No autorizado para editar transportadoras.' });
    }

    if (!id) return res.status(400).json({ error: 'ID es obligatorio' });
    const nuevoNombre = String(transportadora || '').trim();
    if (!nuevoNombre) return res.status(400).json({ error: 'El nombre de la transportadora es obligatorio' });

    const [result] = await pool.execute(
      'UPDATE Maestro_Transportadora SET Transportadora = ? WHERE ID = ?',
      [nuevoNombre, id]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Transportadora no encontrada' });
    }

    res.json({ ok: true, id, transportadora: nuevoNombre });
  } catch (err) {
    console.error('[facturacion] UPDATE maestro-transportadoras:', err);
    res.status(500).json({ error: err.message });
  }
}
router.put('/api/maestro-transportadoras/:id', handleActualizarTransportadora);
router.post('/api/maestro-transportadoras/actualizar', handleActualizarTransportadora);

// ── POST /api/maestro-transportadoras/unificar-duplicados ──────────────────
router.post('/api/maestro-transportadoras/unificar-duplicados', async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await accesoMaestrosClientes(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    let grupos = Array.isArray(req.body.grupos) ? req.body.grupos : [];
    if (!grupos.length && req.body.idConservar && Array.isArray(req.body.idsEliminar)) {
      grupos = [{ idConservar: req.body.idConservar, idsEliminar: req.body.idsEliminar }];
    }
    if (!grupos.length) {
      return res.status(400).json({ error: 'No se recibieron grupos de duplicados para unificar' });
    }

    await conn.beginTransaction();
    let serviciosReasignados = 0;
    let registrosEliminados = 0;
    let gruposProcesados = 0;

    for (const g of grupos) {
      const idConservar = String(g.idConservar || '').trim();
      const idsEliminar = (Array.isArray(g.idsEliminar) ? g.idsEliminar : [])
        .map(x => String(x || '').trim())
        .filter(x => x && x !== idConservar);

      if (!idConservar || !idsEliminar.length) continue;

      const [existe] = await conn.query('SELECT ID FROM Maestro_Transportadora WHERE ID = ? LIMIT 1', [idConservar]);
      if (!existe.length) continue;

      const [updResult] = await conn.query(
        'UPDATE Dynamic_Servicios SET Transportadora = ? WHERE Transportadora IN (?)',
        [idConservar, idsEliminar]
      );
      serviciosReasignados += (updResult.affectedRows || 0);

      const [delResult] = await conn.query(
        'DELETE FROM Maestro_Transportadora WHERE ID IN (?) AND ID != ?',
        [idsEliminar, idConservar]
      );
      registrosEliminados += (delResult.affectedRows || 0);
      gruposProcesados++;
    }

    await conn.commit();
    res.json({ ok: true, gruposProcesados, serviciosReasignados, registrosEliminados });
  } catch (err) {
    await conn.rollback();
    console.error('[facturacion] POST /api/maestro-transportadoras/unificar-duplicados:', err);
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// ── POST /api/maestro-transportadoras/convertir-mayusculas (depurar maestros, Config_Parametros) ──
router.post('/api/maestro-transportadoras/convertir-mayusculas', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await accesoMaestrosClientes(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    if (!(await puedeDepurarMaestros(acceso.rol))) {
      return res.status(403).json({ error: 'Tu rol no tiene permiso para esta acción provisional' });
    }

    const [result] = await pool.query(
      'UPDATE Maestro_Transportadora SET Transportadora = UPPER(TRIM(Transportadora)) WHERE Transportadora IS NOT NULL'
    );
    res.json({ ok: true, actualizados: result.changedRows ?? result.affectedRows ?? 0 });
  } catch (err) {
    console.error('[facturacion] POST /api/maestro-transportadoras/convertir-mayusculas:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/maestro-transportadoras/eliminar-masivo (depurar maestros, Config_Parametros) ────────
router.post('/api/maestro-transportadoras/eliminar-masivo', async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await accesoMaestrosClientes(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    if (!(await puedeDepurarMaestros(acceso.rol))) {
      return res.status(403).json({ error: 'Tu rol no tiene permiso para eliminar transportadoras' });
    }

    const ids = (Array.isArray(req.body.ids) ? req.body.ids : [req.body.id])
      .map(x => String(x || '').trim())
      .filter(Boolean);

    if (!ids.length) return res.status(400).json({ error: 'No se recibieron IDs para eliminar' });

    await conn.beginTransaction();

    // 1. Dejar en blanco la columna Transportadora en Dynamic_Servicios (evita error del trigger logueo_servicios_update por Dato NOT NULL)
    const [upd] = await conn.query(
      'UPDATE Dynamic_Servicios SET Transportadora = "" WHERE Transportadora IN (?)',
      [ids]
    );

    // 2. Eliminar de Maestro_Transportadora
    const [del] = await conn.query(
      'DELETE FROM Maestro_Transportadora WHERE ID IN (?)',
      [ids]
    );

    await conn.commit();
    res.json({
      ok: true,
      eliminados: del.affectedRows || 0,
      serviciosDesvinculados: upd.affectedRows || 0
    });
  } catch (err) {
    await conn.rollback();
    console.error('[facturacion] POST /api/maestro-transportadoras/eliminar-masivo:', err);
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// ── POST /api/maestro-transportadoras/eliminar-reemplazar (depurar maestros, Config_Parametros) ────
router.post('/api/maestro-transportadoras/eliminar-reemplazar', async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await accesoMaestrosClientes(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    if (!(await puedeDepurarMaestros(acceso.rol))) {
      return res.status(403).json({ error: 'Tu rol no tiene permiso para eliminar transportadoras' });
    }

    const idReemplazo = String(req.body.idReemplazo || '').trim();
    if (!idReemplazo) return res.status(400).json({ error: 'Se requiere el ID de reemplazo' });

    const idsEliminar = (Array.isArray(req.body.idsEliminar) ? req.body.idsEliminar : [req.body.idEliminar])
      .map(x => String(x || '').trim())
      .filter(x => x && x !== idReemplazo);

    if (!idsEliminar.length) return res.status(400).json({ error: 'No se recibieron IDs para eliminar' });

    const [destinoExiste] = await pool.query('SELECT ID, Transportadora FROM Maestro_Transportadora WHERE ID = ? LIMIT 1', [idReemplazo]);
    if (!destinoExiste.length) return res.status(400).json({ error: 'El registro de reemplazo no existe' });

    await conn.beginTransaction();

    // 1. Reasignar en Dynamic_Servicios al nuevo ID
    const [upd] = await conn.query(
      'UPDATE Dynamic_Servicios SET Transportadora = ? WHERE Transportadora IN (?)',
      [idReemplazo, idsEliminar]
    );

    // 2. Eliminar los registros sobrantes de Maestro_Transportadora
    const [del] = await conn.query(
      'DELETE FROM Maestro_Transportadora WHERE ID IN (?) AND ID != ?',
      [idsEliminar, idReemplazo]
    );

    await conn.commit();
    res.json({
      ok: true,
      eliminados: del.affectedRows || 0,
      idReemplazo,
      nombreReemplazo: destinoExiste[0].Transportadora,
      serviciosReasignados: upd.affectedRows || 0
    });
  } catch (err) {
    await conn.rollback();
    console.error('[facturacion] POST /api/maestro-transportadoras/eliminar-reemplazar:', err);
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// ── GET /api/maestro-transportadoras/analisis-textos-servicios (depurar maestros, Config_Parametros)
router.get('/api/maestro-transportadoras/analisis-textos-servicios', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await accesoMaestrosClientes(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    if (!(await puedeDepurarMaestros(acceso.rol))) {
      return res.status(403).json({ error: 'Tu rol no tiene permiso para consultar este análisis' });
    }

    const [orphans] = await pool.query(`
      SELECT ds.Transportadora AS texto, COUNT(*) AS cnt
      FROM Dynamic_Servicios ds
      LEFT JOIN Maestro_Transportadora mtId ON ds.Transportadora = mtId.ID
      WHERE mtId.ID IS NULL AND ds.Transportadora IS NOT NULL AND ds.Transportadora != ''
      GROUP BY ds.Transportadora
      ORDER BY cnt DESC
    `);

    const [allMt] = await pool.query('SELECT ID, Transportadora FROM Maestro_Transportadora');
    const nameMap = new Map();
    const idMap = new Map();
    allMt.forEach(m => {
      nameMap.set(String(m.Transportadora || '').trim().toUpperCase(), m);
      idMap.set(String(m.ID || '').trim().toLowerCase(), m);
    });

    const conCoincidencia = [];
    const sinCoincidencia = [];
    let filasAfectadas = 0;

    orphans.forEach(o => {
      const raw = String(o.texto || '');
      const clean = raw.replace(/[\r\n\t]/g, '').trim();
      const match = nameMap.get(clean.toUpperCase()) || idMap.get(clean.toLowerCase());

      if (match) {
        conCoincidencia.push({
          textoOriginal: raw,
          idDestino: match.ID,
          nombreDestino: match.Transportadora,
          filas: o.cnt
        });
        filasAfectadas += o.cnt;
      } else {
        sinCoincidencia.push({
          textoOriginal: raw,
          filas: o.cnt
        });
      }
    });

    res.json({
      totalHuerfanos: orphans.length,
      coincidenciasCount: conCoincidencia.length,
      sinCoincidenciasCount: sinCoincidencia.length,
      filasAfectadas,
      muestrasCoincidencia: conCoincidencia.slice(0, 50),
      muestrasSinCoincidencia: sinCoincidencia.slice(0, 50)
    });
  } catch (err) {
    console.error('[facturacion] GET /api/maestro-transportadoras/analisis-textos-servicios:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/maestro-transportadoras/ejecutar-normalizacion-textos (depurar maestros, Config_Parametros)
router.post('/api/maestro-transportadoras/ejecutar-normalizacion-textos', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await accesoMaestrosClientes(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    if (!(await puedeDepurarMaestros(acceso.rol))) {
      return res.status(403).json({ error: 'Tu rol no tiene permiso para normalizar textos' });
    }

    const [orphans] = await pool.query(`
      SELECT ds.Transportadora AS texto
      FROM Dynamic_Servicios ds
      LEFT JOIN Maestro_Transportadora mtId ON ds.Transportadora = mtId.ID
      WHERE mtId.ID IS NULL AND ds.Transportadora IS NOT NULL AND ds.Transportadora != ''
      GROUP BY ds.Transportadora
    `);

    const [allMt] = await pool.query('SELECT ID, Transportadora FROM Maestro_Transportadora');
    const nameMap = new Map();
    const idMap = new Map();
    allMt.forEach(m => {
      nameMap.set(String(m.Transportadora || '').trim().toUpperCase(), m.ID);
      idMap.set(String(m.ID || '').trim().toLowerCase(), m.ID);
    });

    const pares = [];
    orphans.forEach(o => {
      const raw = String(o.texto || '');
      const clean = raw.replace(/[\r\n\t]/g, '').trim();
      const destId = nameMap.get(clean.toUpperCase()) || idMap.get(clean.toLowerCase());
      if (destId && destId !== raw) {
        pares.push({ textoOriginal: raw, idDestino: destId });
      }
    });

    let filasActualizadas = 0;
    for (let i = 0; i < pares.length; i += 50) {
      const chunk = pares.slice(i, i + 50);
      const results = await Promise.all(
        chunk.map(p => pool.query(
          'UPDATE Dynamic_Servicios SET Transportadora = ? WHERE Transportadora = ?',
          [p.idDestino, p.textoOriginal]
        ))
      );
      results.forEach(([r]) => {
        filasActualizadas += (r.affectedRows || 0);
      });
    }

    res.json({
      ok: true,
      valoresNormalizados: pares.length,
      filasActualizadas
    });
  } catch (err) {
    console.error('[facturacion] POST /api/maestro-transportadoras/ejecutar-normalizacion-textos:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/maestro-transportadoras/:id/servicios ─────────────────────────
router.get('/api/maestro-transportadoras/:id/servicios', async (req, res) => {
  try {
    const { usuario } = req.query;
    const { id } = req.params;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await accesoMaestrosClientes(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [rows] = await pool.query(`
      SELECT
        s.IdServicio AS idServicio,
        s.IdRecibo AS idRecibo,
        r.\`Consecutivo Recibo\` AS consecutivoRecibo,
        DATE_FORMAT(s.\`Hora Inicio\`, '%Y-%m-%d %H:%i') AS fechaServicio,
        r.\`Operación\` AS operacion,
        ar.AREA AS area,
        ca.Actividad AS actividad,
        mp.Placa AS placa,
        s.Vehiculo AS vehiculo,
        s.Cantidad AS cantidad,
        s.Unidad AS unidad,
        s.\`Valor Unitario\` AS valorUnitario,
        ROUND(COALESCE(s.Cantidad, 0) * COALESCE(s.\`Valor Unitario\`, 0)) AS subtotal,
        COALESCE(r.\`Cliente a Facturar\`, mc.\`Razón social\`) AS cliente,
        r.Nit AS nit,
        s.\`Forma De Pago\` AS formaDePago,
        s.Estado AS estado,
        s.Usuario AS usuario,
        DATE_FORMAT(s.Fecha, '%Y-%m-%d %H:%i:%s') AS fechaRegistro
      FROM Dynamic_Servicios s
      LEFT JOIN Dynamic_Recibos r ON s.IdRecibo = r.IdRecibo
      LEFT JOIN Config_Area ar ON s.Area = ar.ID
      LEFT JOIN Config_Actividad ca ON s.Actividad = ca.ID
      LEFT JOIN Maestro_Placas mp ON s.PL1 = mp.ID
      LEFT JOIN Maestro_Clientes mc ON r.Nit = mc.\`Código\`
      WHERE s.Transportadora = ?
      ORDER BY s.\`Hora Inicio\` DESC, s.IdServicio DESC
      LIMIT 500
    `, [id]);

    res.json(rows);
  } catch (err) {
    console.error('[facturacion] GET /api/maestro-transportadoras/:id/servicios:', err);
    res.status(500).json([]);
  }
});

// ── GET /api/maestro-proveedores (Listado de Maestro_Proveedor) ────────────
router.get('/api/maestro-proveedores', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await accesoMaestrosClientes(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [[rows], [counts]] = await Promise.all([
      pool.query(`
        SELECT
          ID AS id,
          Proveedor AS proveedor,
          Usuario AS usuario,
          DATE_FORMAT(\`Fecha Ingreso\`, '%Y-%m-%d %H:%i:%s') AS fechaIngreso
        FROM Maestro_Proveedor
        ORDER BY \`Fecha Ingreso\` DESC, Proveedor ASC
      `),
      pool.query(`
        SELECT Proveedor AS id, COUNT(*) AS cnt
        FROM Dynamic_Servicios
        WHERE Proveedor IS NOT NULL AND Proveedor != ''
        GROUP BY Proveedor
      `)
    ]);

    const countMap = new Map(counts.map(c => [String(c.id), Number(c.cnt) || 0]));
    res.json(rows.map(r => ({
      ...r,
      totalServicios: countMap.get(String(r.id)) || 0
    })));
  } catch (err) {
    console.error('[facturacion] GET /api/maestro-proveedores:', err);
    res.status(500).json([]);
  }
});

// ── PUT/POST /api/maestro-proveedores/:id (Editar Proveedor) ───────────────
async function handleActualizarProveedor(req, res) {
  try {
    const { usuario } = req.query;
    const id = req.params.id || req.body.id;
    const { proveedor } = req.body;

    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await accesoMaestrosClientes(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    if (!(await puedeGestionarMaestros(acceso.rol))) {
      return res.status(403).json({ error: 'No autorizado para editar proveedores.' });
    }

    if (!id) return res.status(400).json({ error: 'ID es obligatorio' });
    const nuevoNombre = String(proveedor || '').trim();
    if (!nuevoNombre) return res.status(400).json({ error: 'El nombre del proveedor es obligatorio' });

    const [result] = await pool.execute(
      'UPDATE Maestro_Proveedor SET Proveedor = ? WHERE ID = ?',
      [nuevoNombre, id]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Proveedor no encontrado' });
    }

    res.json({ ok: true, id, proveedor: nuevoNombre });
  } catch (err) {
    console.error('[facturacion] UPDATE maestro-proveedores:', err);
    res.status(500).json({ error: err.message });
  }
}
router.put('/api/maestro-proveedores/:id', handleActualizarProveedor);
router.post('/api/maestro-proveedores/actualizar', handleActualizarProveedor);

// ── POST /api/maestro-proveedores/unificar-duplicados ──────────────────────
router.post('/api/maestro-proveedores/unificar-duplicados', async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await accesoMaestrosClientes(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    let grupos = Array.isArray(req.body.grupos) ? req.body.grupos : [];
    if (!grupos.length && req.body.idConservar && Array.isArray(req.body.idsEliminar)) {
      grupos = [{ idConservar: req.body.idConservar, idsEliminar: req.body.idsEliminar }];
    }
    if (!grupos.length) {
      return res.status(400).json({ error: 'No se recibieron grupos de duplicados para unificar' });
    }

    await conn.beginTransaction();
    let serviciosReasignados = 0;
    let registrosEliminados = 0;
    let gruposProcesados = 0;

    for (const g of grupos) {
      const idConservar = String(g.idConservar || '').trim();
      const idsEliminar = (Array.isArray(g.idsEliminar) ? g.idsEliminar : [])
        .map(x => String(x || '').trim())
        .filter(x => x && x !== idConservar);

      if (!idConservar || !idsEliminar.length) continue;

      const [existe] = await conn.query('SELECT ID FROM Maestro_Proveedor WHERE ID = ? LIMIT 1', [idConservar]);
      if (!existe.length) continue;

      const [updResult] = await conn.query(
        'UPDATE Dynamic_Servicios SET Proveedor = ? WHERE Proveedor IN (?)',
        [idConservar, idsEliminar]
      );
      serviciosReasignados += (updResult.affectedRows || 0);

      const [delResult] = await conn.query(
        'DELETE FROM Maestro_Proveedor WHERE ID IN (?) AND ID != ?',
        [idsEliminar, idConservar]
      );
      registrosEliminados += (delResult.affectedRows || 0);
      gruposProcesados++;
    }

    await conn.commit();
    res.json({ ok: true, gruposProcesados, serviciosReasignados, registrosEliminados });
  } catch (err) {
    await conn.rollback();
    console.error('[facturacion] POST /api/maestro-proveedores/unificar-duplicados:', err);
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// ── POST /api/maestro-proveedores/convertir-mayusculas (depurar maestros, Config_Parametros) ──────
router.post('/api/maestro-proveedores/convertir-mayusculas', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await accesoMaestrosClientes(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    if (!(await puedeDepurarMaestros(acceso.rol))) {
      return res.status(403).json({ error: 'Tu rol no tiene permiso para esta acción provisional' });
    }

    const [result] = await pool.query(
      'UPDATE Maestro_Proveedor SET Proveedor = UPPER(TRIM(Proveedor)) WHERE Proveedor IS NOT NULL'
    );
    res.json({ ok: true, actualizados: result.changedRows ?? result.affectedRows ?? 0 });
  } catch (err) {
    console.error('[facturacion] POST /api/maestro-proveedores/convertir-mayusculas:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/maestro-proveedores/eliminar-masivo (depurar maestros, Config_Parametros) ───────────
router.post('/api/maestro-proveedores/eliminar-masivo', async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await accesoMaestrosClientes(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    if (!(await puedeDepurarMaestros(acceso.rol))) {
      return res.status(403).json({ error: 'Tu rol no tiene permiso para eliminar proveedores' });
    }

    const ids = (Array.isArray(req.body.ids) ? req.body.ids : [req.body.id])
      .map(x => String(x || '').trim())
      .filter(Boolean);

    if (!ids.length) return res.status(400).json({ error: 'No se recibieron IDs para eliminar' });

    await conn.beginTransaction();

    // 1. Dejar en blanco la columna Proveedor en Dynamic_Servicios
    const [upd] = await conn.query(
      'UPDATE Dynamic_Servicios SET Proveedor = "" WHERE Proveedor IN (?)',
      [ids]
    );

    // 2. Eliminar de Maestro_Proveedor
    const [del] = await conn.query(
      'DELETE FROM Maestro_Proveedor WHERE ID IN (?)',
      [ids]
    );

    await conn.commit();
    res.json({
      ok: true,
      eliminados: del.affectedRows || 0,
      serviciosDesvinculados: upd.affectedRows || 0
    });
  } catch (err) {
    await conn.rollback();
    console.error('[facturacion] POST /api/maestro-proveedores/eliminar-masivo:', err);
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// ── POST /api/maestro-proveedores/eliminar-reemplazar (depurar maestros, Config_Parametros) ───────
router.post('/api/maestro-proveedores/eliminar-reemplazar', async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await accesoMaestrosClientes(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    if (!(await puedeDepurarMaestros(acceso.rol))) {
      return res.status(403).json({ error: 'Tu rol no tiene permiso para eliminar proveedores' });
    }

    const idReemplazo = String(req.body.idReemplazo || '').trim();
    if (!idReemplazo) return res.status(400).json({ error: 'Se requiere el ID de reemplazo' });

    const idsEliminar = (Array.isArray(req.body.idsEliminar) ? req.body.idsEliminar : [req.body.idEliminar])
      .map(x => String(x || '').trim())
      .filter(x => x && x !== idReemplazo);

    if (!idsEliminar.length) return res.status(400).json({ error: 'No se recibieron IDs para eliminar' });

    const [destinoExiste] = await pool.query('SELECT ID, Proveedor FROM Maestro_Proveedor WHERE ID = ? LIMIT 1', [idReemplazo]);
    if (!destinoExiste.length) return res.status(400).json({ error: 'El registro de reemplazo no existe' });

    await conn.beginTransaction();

    // 1. Reasignar en Dynamic_Servicios al nuevo ID
    const [upd] = await conn.query(
      'UPDATE Dynamic_Servicios SET Proveedor = ? WHERE Proveedor IN (?)',
      [idReemplazo, idsEliminar]
    );

    // 2. Eliminar los registros sobrantes de Maestro_Proveedor
    const [del] = await conn.query(
      'DELETE FROM Maestro_Proveedor WHERE ID IN (?) AND ID != ?',
      [idsEliminar, idReemplazo]
    );

    await conn.commit();
    res.json({
      ok: true,
      eliminados: del.affectedRows || 0,
      idReemplazo,
      nombreReemplazo: destinoExiste[0].Proveedor,
      serviciosReasignados: upd.affectedRows || 0
    });
  } catch (err) {
    await conn.rollback();
    console.error('[facturacion] POST /api/maestro-proveedores/eliminar-reemplazar:', err);
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// ── GET /api/maestro-proveedores/analisis-textos-servicios (depurar maestros, Config_Parametros) ──
router.get('/api/maestro-proveedores/analisis-textos-servicios', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await accesoMaestrosClientes(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    if (!(await puedeDepurarMaestros(acceso.rol))) {
      return res.status(403).json({ error: 'Tu rol no tiene permiso para consultar este análisis' });
    }

    const [orphans] = await pool.query(`
      SELECT ds.Proveedor AS texto, COUNT(*) AS cnt
      FROM Dynamic_Servicios ds
      LEFT JOIN Maestro_Proveedor mpId ON ds.Proveedor = mpId.ID
      WHERE mpId.ID IS NULL AND ds.Proveedor IS NOT NULL AND ds.Proveedor != ''
      GROUP BY ds.Proveedor
      ORDER BY cnt DESC
    `);

    const [allMp] = await pool.query('SELECT ID, Proveedor FROM Maestro_Proveedor');
    const nameMap = new Map();
    const idMap = new Map();
    allMp.forEach(m => {
      nameMap.set(String(m.Proveedor || '').trim().toUpperCase(), m);
      idMap.set(String(m.ID || '').trim().toLowerCase(), m);
    });

    const conCoincidencia = [];
    const sinCoincidencia = [];
    let filasAfectadas = 0;

    orphans.forEach(o => {
      const raw = String(o.texto || '');
      const clean = raw.replace(/[\r\n\t]/g, '').trim();
      const match = nameMap.get(clean.toUpperCase()) || idMap.get(clean.toLowerCase());

      if (match) {
        conCoincidencia.push({
          textoOriginal: raw,
          idDestino: match.ID,
          nombreDestino: match.Proveedor,
          filas: o.cnt
        });
        filasAfectadas += o.cnt;
      } else {
        sinCoincidencia.push({
          textoOriginal: raw,
          filas: o.cnt
        });
      }
    });

    res.json({
      totalHuerfanos: orphans.length,
      coincidenciasCount: conCoincidencia.length,
      sinCoincidenciasCount: sinCoincidencia.length,
      filasAfectadas,
      muestrasCoincidencia: conCoincidencia.slice(0, 50),
      muestrasSinCoincidencia: sinCoincidencia.slice(0, 50)
    });
  } catch (err) {
    console.error('[facturacion] GET /api/maestro-proveedores/analisis-textos-servicios:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/maestro-proveedores/ejecutar-normalizacion-textos (depurar maestros, Config_Parametros)
router.post('/api/maestro-proveedores/ejecutar-normalizacion-textos', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await accesoMaestrosClientes(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    if (!(await puedeDepurarMaestros(acceso.rol))) {
      return res.status(403).json({ error: 'Tu rol no tiene permiso para normalizar textos' });
    }

    const [orphans] = await pool.query(`
      SELECT ds.Proveedor AS texto
      FROM Dynamic_Servicios ds
      LEFT JOIN Maestro_Proveedor mpId ON ds.Proveedor = mpId.ID
      WHERE mpId.ID IS NULL AND ds.Proveedor IS NOT NULL AND ds.Proveedor != ''
      GROUP BY ds.Proveedor
    `);

    const [allMp] = await pool.query('SELECT ID, Proveedor FROM Maestro_Proveedor');
    const nameMap = new Map();
    const idMap = new Map();
    allMp.forEach(m => {
      nameMap.set(String(m.Proveedor || '').trim().toUpperCase(), m.ID);
      idMap.set(String(m.ID || '').trim().toLowerCase(), m.ID);
    });

    const pares = [];
    orphans.forEach(o => {
      const raw = String(o.texto || '');
      const clean = raw.replace(/[\r\n\t]/g, '').trim();
      const destId = nameMap.get(clean.toUpperCase()) || idMap.get(clean.toLowerCase());
      if (destId && destId !== raw) {
        pares.push({ textoOriginal: raw, idDestino: destId });
      }
    });

    let filasActualizadas = 0;
    for (let i = 0; i < pares.length; i += 50) {
      const chunk = pares.slice(i, i + 50);
      const results = await Promise.all(
        chunk.map(p => pool.query(
          'UPDATE Dynamic_Servicios SET Proveedor = ? WHERE Proveedor = ?',
          [p.idDestino, p.textoOriginal]
        ))
      );
      results.forEach(([r]) => {
        filasActualizadas += (r.affectedRows || 0);
      });
    }

    res.json({
      ok: true,
      valoresNormalizados: pares.length,
      filasActualizadas
    });
  } catch (err) {
    console.error('[facturacion] POST /api/maestro-proveedores/ejecutar-normalizacion-textos:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/maestro-proveedores/:id/servicios ─────────────────────────────
router.get('/api/maestro-proveedores/:id/servicios', async (req, res) => {
  try {
    const { usuario } = req.query;
    const { id } = req.params;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await accesoMaestrosClientes(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [rows] = await pool.query(`
      SELECT
        s.IdServicio AS idServicio,
        s.IdRecibo AS idRecibo,
        r.\`Consecutivo Recibo\` AS consecutivoRecibo,
        DATE_FORMAT(s.\`Hora Inicio\`, '%Y-%m-%d %H:%i') AS fechaServicio,
        r.\`Operación\` AS operacion,
        ar.AREA AS area,
        ca.Actividad AS actividad,
        mp.Placa AS placa,
        s.Vehiculo AS vehiculo,
        s.Cantidad AS cantidad,
        s.Unidad AS unidad,
        s.\`Valor Unitario\` AS valorUnitario,
        ROUND(COALESCE(s.Cantidad, 0) * COALESCE(s.\`Valor Unitario\`, 0)) AS subtotal,
        COALESCE(r.\`Cliente a Facturar\`, mc.\`Razón social\`) AS cliente,
        r.Nit AS nit,
        s.\`Forma De Pago\` AS formaDePago,
        s.Estado AS estado,
        s.Usuario AS usuario,
        DATE_FORMAT(s.Fecha, '%Y-%m-%d %H:%i:%s') AS fechaRegistro
      FROM Dynamic_Servicios s
      LEFT JOIN Dynamic_Recibos r ON s.IdRecibo = r.IdRecibo
      LEFT JOIN Config_Area ar ON s.Area = ar.ID
      LEFT JOIN Config_Actividad ca ON s.Actividad = ca.ID
      LEFT JOIN Maestro_Placas mp ON s.PL1 = mp.ID
      LEFT JOIN Maestro_Clientes mc ON r.Nit = mc.\`Código\`
      WHERE s.Proveedor = ?
      ORDER BY s.\`Hora Inicio\` DESC, s.IdServicio DESC
      LIMIT 500
    `, [id]);

    res.json(rows);
  } catch (err) {
    console.error('[facturacion] GET /api/maestro-proveedores/:id/servicios:', err);
    res.status(500).json([]);
  }
});

// ── GET /api/maestro-placas (Listado de Maestro_Placas) ────────────────────
// ── Acceso a la pestaña Clientes (mismo criterio de los listados de maestros) ──
async function accesoMaestrosClientes(usuario) {
  return (await computarAccesoFacturacion(usuario, 'Clientes'))
    || (await computarAccesoFacturacion(usuario, 'Clientes_credito'))
    || (await computarAccesoFacturacion(usuario, 'Transportadora'))
    || (await computarAccesoFacturacion(usuario, 'Proveedor'))
    || (await computarAccesoFacturacion(usuario, 'Placas'))
    || (await computarAccesoFacturacion(usuario, 'Servicios'))
    || (await computarAccesoFacturacion(usuario, 'Recibos'));
}

// Texto de un maestro sin espacios repetidos y en mayúsculas (como lo guarda el botón Agregar).
function normalizarNombreMaestro(valor) {
  return String(valor || '').trim().replace(/\s+/g, ' ').toUpperCase();
}

// ── POST /api/maestro-transportadoras y /api/maestro-proveedores (Agregar) ──
// Solo se escribe el nombre: no se permite duplicado (sin distinguir mayúsculas ni espacios),
// el ID es un UUID y Usuario/Fecha Ingreso se llenan con el usuario actual y la hora de Bogotá.
async function crearRegistroMaestro(req, res, { tabla, columna, etiqueta }) {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await accesoMaestrosClientes(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    if (!(await puedeGestionarMaestros(acceso.rol))) {
      return res.status(403).json({ error: `No autorizado para agregar ${etiqueta}.` });
    }

    const nombre = normalizarNombreMaestro(req.body.nombre);
    if (!nombre) return res.status(400).json({ error: `El nombre de ${etiqueta} es obligatorio.` });

    const [dup] = await pool.query(
      `SELECT ID AS id, \`${columna}\` AS nombre FROM ${tabla}
       WHERE REGEXP_REPLACE(UPPER(TRIM(\`${columna}\`)), '[[:space:]]+', ' ') = ? LIMIT 1`,
      [nombre]
    );
    if (dup.length) {
      return res.status(409).json({ error: `Ya existe ${etiqueta} "${dup[0].nombre}" (ID: ${dup[0].id}).`, existente: dup[0] });
    }

    const id = crypto.randomUUID();
    await pool.execute(
      `INSERT INTO ${tabla} (ID, \`${columna}\`, Usuario, \`Fecha Ingreso\`) VALUES (?, ?, ?, ?)`,
      [id, nombre, acceso.usuarioId || usuario, formatearAhoraBogota()]
    );
    res.json({ ok: true, id, nombre });
  } catch (err) {
    console.error(`[facturacion] POST crear ${tabla}:`, err);
    res.status(500).json({ error: err.message });
  }
}
router.post('/api/maestro-transportadoras', (req, res) =>
  crearRegistroMaestro(req, res, { tabla: 'Maestro_Transportadora', columna: 'Transportadora', etiqueta: 'la transportadora' }));
router.post('/api/maestro-proveedores', (req, res) =>
  crearRegistroMaestro(req, res, { tabla: 'Maestro_Proveedor', columna: 'Proveedor', etiqueta: 'el proveedor' }));

// ══════════════════════════════════════════════════════════════════════════════
// ── SUBPESTAÑA PLACAS (Maestro_Placas; Dynamic_Servicios.PL1 guarda el ID) ────
// ══════════════════════════════════════════════════════════════════════════════

// Clave de duplicado: misma Placa (sin mayúsculas ni espacios) y mismo Nit; si no hay Nit,
// el mismo Cliente Crédito (placas de crédito antiguas sin Nit).
function claveDuplicadoPlaca(p) {
  const placa = String(p.placa || '').trim().toUpperCase();
  const nit = p.nit == null || p.nit === '' ? `CC:${String(p.clienteCredito || '').trim().toUpperCase()}` : String(p.nit);
  return `${placa}|${nit}`;
}

// ── GET /api/maestro-placas (Listado con cliente y conteo de servicios) ─────
router.get('/api/maestro-placas', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await accesoMaestrosClientes(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [[rows], [counts]] = await Promise.all([
      pool.query(`
        SELECT
          mp.ID AS id,
          mp.Placa AS placa,
          mp.\`Tipo Cliente\` AS tipoCliente,
          mp.\`Cliente Credito\` AS clienteCredito,
          mp.Nit AS nit,
          mc.\`Razón social\` AS razonSocial,
          mp.Usuario AS usuario,
          DATE_FORMAT(mp.\`Fecha Registro\`, '%Y-%m-%d %H:%i:%s') AS fechaRegistro,
          mp.tipo_vehiculo AS tipoVehiculo,
          mp.empleado AS empleado
        FROM Maestro_Placas mp
        LEFT JOIN Maestro_Clientes mc ON mc.\`Código\` = mp.Nit
        ORDER BY mp.\`Fecha Registro\` DESC, mp.Placa ASC
      `),
      pool.query(`
        SELECT PL1 AS id, COUNT(*) AS cnt
        FROM Dynamic_Servicios
        WHERE PL1 IS NOT NULL AND PL1 != ''
        GROUP BY PL1
      `)
    ]);

    const countMap = new Map(counts.map(c => [String(c.id), Number(c.cnt) || 0]));
    res.json(rows.map(r => ({
      ...r,
      // Columna CLIENTE: "Código - Razón social" de Maestro_Clientes según el Nit de la placa
      cliente: r.nit == null ? '' : `${r.nit} - ${r.razonSocial ? String(r.razonSocial).trim() : '(no está en Maestro_Clientes)'}`,
      totalServicios: countMap.get(String(r.id)) || 0
    })));
  } catch (err) {
    console.error('[facturacion] GET /api/maestro-placas:', err);
    res.status(500).json([]);
  }
});

// ── GET /api/maestro-placas/clientes-credito (opciones del formulario Agregar) ─
router.get('/api/maestro-placas/clientes-credito', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    if (!(await accesoMaestrosClientes(usuario))) return res.status(403).json({ error: 'No autorizado' });

    const [rows] = await pool.query(
      'SELECT `Cliente a Facturar` AS clienteAFacturar, Nit AS nit, Nombre AS nombre, Bloqueo AS bloqueo FROM Maestro_Clientes_Credito ORDER BY `Cliente a Facturar`'
    );
    res.json(rows);
  } catch (err) {
    console.error('[facturacion] GET /api/maestro-placas/clientes-credito:', err);
    res.status(500).json([]);
  }
});

// ── GET /api/maestro-placas/buscar-clientes?q= (Código o Razón social de Maestro_Clientes;
// la columna distingue mayúsculas, por eso se compara en mayúscula) ─
router.get('/api/maestro-placas/buscar-clientes', async (req, res) => {
  try {
    const { usuario, q } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    if (!(await accesoMaestrosClientes(usuario))) return res.status(403).json({ error: 'No autorizado' });

    const texto = String(q || '').trim();
    if (texto.length < 2) return res.json([]);
    const qLike = `%${texto}%`;
    const [rows] = await pool.execute(
      `SELECT \`Código\` AS codigo, \`Razón social\` AS razonSocial
       FROM Maestro_Clientes
       WHERE UPPER(\`Razón social\`) LIKE UPPER(?) OR CAST(\`Código\` AS CHAR) LIKE ?
       ORDER BY \`Razón social\` ASC
       LIMIT 20`,
      [qLike, qLike]
    );
    res.json(rows);
  } catch (err) {
    console.error('[facturacion] GET /api/maestro-placas/buscar-clientes:', err);
    res.status(500).json([]);
  }
});

// ── POST /api/maestro-placas (Agregar) ───────────────────────────────────────
// body: { placa, tipoCliente: 'CONTADO'|'CREDITO', clienteCredito, nit }
// CREDITO exige Cliente Crédito y el Nit se toma de Maestro_Clientes_Credito; CONTADO usa el Nit
// opcional escogido de Maestro_Clientes. tipo_vehiculo y empleado quedan en NULL.
router.post('/api/maestro-placas', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await accesoMaestrosClientes(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const placa = limpiarPlaca(req.body.placa);
    const tipoCliente = String(req.body.tipoCliente || '').trim().toUpperCase();
    if (!placa) return res.status(400).json({ error: 'La Placa es obligatoria.' });
    if (!placaValida(placa)) return res.status(400).json({ error: MENSAJE_PLACA });
    if (!['CONTADO', 'CREDITO'].includes(tipoCliente)) return res.status(400).json({ error: 'Escoge el Tipo Cliente: CONTADO o CREDITO.' });

    let clienteCredito = null;
    let nit = null;
    if (tipoCliente === 'CREDITO') {
      const cc = String(req.body.clienteCredito || '').trim();
      if (!cc) return res.status(400).json({ error: 'Para CREDITO el Cliente Crédito es obligatorio.' });
      const [ccRows] = await pool.execute(
        'SELECT `Cliente a Facturar` AS clienteAFacturar, Nit AS nit FROM Maestro_Clientes_Credito WHERE `Cliente a Facturar` = ? LIMIT 1',
        [cc]
      );
      if (!ccRows.length) return res.status(400).json({ error: `El Cliente Crédito "${cc}" no existe en Maestro_Clientes_Credito.` });
      clienteCredito = ccRows[0].clienteAFacturar;
      nit = ccRows[0].nit == null ? null : Number(ccRows[0].nit);
    } else if (req.body.nit !== undefined && req.body.nit !== null && String(req.body.nit).trim() !== '') {
      const nitNum = Number(String(req.body.nit).replace(/[^0-9]/g, ''));
      if (!nitNum) return res.status(400).json({ error: 'El Nit no es válido.' });
      const [mc] = await pool.execute('SELECT `Código` FROM Maestro_Clientes WHERE `Código` = ? LIMIT 1', [nitNum]);
      if (!mc.length) return res.status(400).json({ error: `El Nit ${nitNum} no existe en Maestro_Clientes.` });
      nit = placasDepuracion.nitParaPlaca(nitNum); // consumidor final no identifica la placa: queda sin NIT
    }

    const [dup] = await pool.query(
      'SELECT ID AS id, Placa AS placa FROM Maestro_Placas WHERE UPPER(TRIM(Placa)) = ? AND Nit <=> ? AND (? IS NOT NULL OR `Cliente Credito` <=> ?) LIMIT 1',
      [placa, nit, nit, clienteCredito]
    );
    if (dup.length) {
      return res.status(409).json({ error: `Ya existe la placa ${dup[0].placa} con ese cliente (ID: ${dup[0].id}).`, existente: dup[0] });
    }

    const id = crypto.randomUUID();
    await pool.execute(
      'INSERT INTO Maestro_Placas (ID, Placa, `Tipo Cliente`, `Cliente Credito`, Nit, Usuario, `Fecha Registro`, tipo_vehiculo, empleado) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL)',
      [id, placa, tipoCliente, clienteCredito, nit, acceso.usuarioId || usuario, formatearAhoraBogota()]
    );
    res.json({ ok: true, id, placa, tipoCliente, clienteCredito, nit });
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Ya existe esa placa con ese Nit.' });
    console.error('[facturacion] POST /api/maestro-placas:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── PUT/POST /api/maestro-placas/:id (Editar Placa) ─────────────────────────
async function handleActualizarPlaca(req, res) {
  try {
    const { usuario } = req.query;
    const id = req.params.id || req.body.id;
    const { placa, tipoCliente } = req.body;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await accesoMaestrosClientes(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    if (!id) return res.status(400).json({ error: 'ID es obligatorio' });

    if (!(await puedeGestionarMaestros(acceso.rol))) {
      return res.status(403).json({ error: 'No autorizado para editar placas.' });
    }

    const placaVal = limpiarPlaca(placa);
    if (!placaVal) return res.status(400).json({ error: 'La placa es obligatoria.' });
    if (!placaValida(placaVal)) return res.status(400).json({ error: MENSAJE_PLACA });

    const tipoClienteVal = String(tipoCliente || '').trim().toUpperCase();
    if (!['CONTADO', 'CREDITO'].includes(tipoClienteVal)) {
      return res.status(400).json({ error: 'Tipo Cliente debe ser CONTADO o CREDITO.' });
    }

    let clienteCredito = null;
    let nit = null;

    if (tipoClienteVal === 'CREDITO') {
      const cc = String(req.body.clienteCredito || '').trim();
      if (!cc) return res.status(400).json({ error: 'Para CREDITO el Cliente Crédito es obligatorio.' });
      const [ccRows] = await pool.execute(
        'SELECT `Cliente a Facturar` AS clienteAFacturar, Nit AS nit FROM Maestro_Clientes_Credito WHERE `Cliente a Facturar` = ? LIMIT 1',
        [cc]
      );
      if (!ccRows.length) return res.status(400).json({ error: `El Cliente Crédito "${cc}" no existe en Maestro_Clientes_Credito.` });
      clienteCredito = ccRows[0].clienteAFacturar;
      nit = ccRows[0].nit == null ? null : Number(ccRows[0].nit);
    } else if (req.body.nit !== undefined && req.body.nit !== null && String(req.body.nit).trim() !== '') {
      const nitNum = Number(String(req.body.nit).replace(/[^0-9]/g, ''));
      if (nitNum) {
        const [mc] = await pool.execute('SELECT `Código` FROM Maestro_Clientes WHERE `Código` = ? LIMIT 1', [nitNum]);
        if (mc.length) nit = placasDepuracion.nitParaPlaca(nitNum); // consumidor final: sin NIT
      }
    }

    const [result] = await pool.execute(
      'UPDATE Maestro_Placas SET Placa = ?, `Tipo Cliente` = ?, `Cliente Credito` = ?, Nit = ? WHERE ID = ?',
      [placaVal, tipoClienteVal, clienteCredito, nit, id]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Placa no encontrada' });
    }

    res.json({ ok: true, id, placa: placaVal, tipoCliente: tipoClienteVal, clienteCredito, nit });
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Ya existe esa placa con ese Nit: use "Eliminar y reemplazar" para pasar sus servicios a la placa correcta.' });
    console.error('[facturacion] UPDATE maestro-placas:', err);
    res.status(500).json({ error: err.message });
  }
}
router.put('/api/maestro-placas/:id', handleActualizarPlaca);
router.post('/api/maestro-placas/actualizar', handleActualizarPlaca);

// Acceso + permiso de depurar maestros (Config_Parametros, facturacion / Clientes); si no, responde.
async function exigirDepuradorMaestros(req, res) {
  const { usuario } = req.query;
  if (!usuario) { res.status(400).json({ error: 'usuario requerido' }); return null; }
  const acceso = await accesoMaestrosClientes(usuario);
  if (!acceso) { res.status(403).json({ error: 'No autorizado' }); return null; }
  if (!(await puedeDepurarMaestros(acceso.rol))) {
    res.status(403).json({ error: 'Tu rol no tiene permiso para depurar los maestros de Clientes.' });
    return null;
  }
  return acceso;
}

// ── POST /api/maestro-placas/convertir-mayusculas (provisional) ──────────────
// La columna Placa distingue mayúsculas y (Placa, Nit) es único: solo se convierten las placas
// cuya versión en mayúscula no choca con otra; las que chocan son duplicados por unificar.
router.post('/api/maestro-placas/convertir-mayusculas', async (req, res) => {
  try {
    if (!(await exigirDepuradorMaestros(req, res))) return;

    const [rows] = await pool.query('SELECT ID AS id, Placa AS placa, Nit AS nit, `Cliente Credito` AS clienteCredito FROM Maestro_Placas WHERE Placa IS NOT NULL');
    const porClave = new Map();
    rows.forEach(r => {
      const k = claveDuplicadoPlaca(r);
      if (!porClave.has(k)) porClave.set(k, []);
      porClave.get(k).push(r);
    });

    const ids = [];
    let omitidas = 0;
    for (const grupo of porClave.values()) {
      const pendientes = grupo.filter(r => r.placa !== String(r.placa).trim().toUpperCase());
      if (!pendientes.length) continue;
      if (grupo.length > 1) { omitidas += pendientes.length; continue; } // duplicado: unificar primero
      ids.push(pendientes[0].id);
    }

    let actualizados = 0;
    for (let i = 0; i < ids.length; i += 1000) {
      const [r] = await pool.query('UPDATE Maestro_Placas SET Placa = UPPER(TRIM(Placa)) WHERE ID IN (?)', [ids.slice(i, i + 1000)]);
      actualizados += r.changedRows ?? r.affectedRows ?? 0;
    }
    res.json({ ok: true, actualizados, omitidasPorDuplicado: omitidas });
  } catch (err) {
    console.error('[facturacion] POST /api/maestro-placas/convertir-mayusculas:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/maestro-placas/unificar-duplicados ────────────────────────────
// body: { grupos: [{ idConservar, idsEliminar }] }. Los servicios (PL1) de los eliminados pasan
// al conservado, que queda con la placa en mayúscula. Solo une placas con la misma clave.
router.post('/api/maestro-placas/unificar-duplicados', async (req, res) => {
  const conn = await pool.getConnection();
  try {
    if (!(await exigirDepuradorMaestros(req, res))) return;
    const grupos = Array.isArray(req.body.grupos) ? req.body.grupos : [];
    if (!grupos.length) return res.status(400).json({ error: 'No se recibieron grupos de duplicados para unificar' });

    await conn.beginTransaction();
    let serviciosReasignados = 0, registrosEliminados = 0, gruposProcesados = 0, gruposOmitidos = 0;

    for (const g of grupos) {
      const idConservar = String(g.idConservar || '').trim();
      const idsEliminar = (Array.isArray(g.idsEliminar) ? g.idsEliminar : [])
        .map(x => String(x || '').trim()).filter(x => x && x !== idConservar);
      if (!idConservar || !idsEliminar.length) continue;

      const [filas] = await conn.query(
        'SELECT ID AS id, Placa AS placa, Nit AS nit, `Cliente Credito` AS clienteCredito FROM Maestro_Placas WHERE ID IN (?)',
        [[idConservar, ...idsEliminar]]
      );
      const conservar = filas.find(f => f.id === idConservar);
      const clave = conservar && claveDuplicadoPlaca(conservar);
      const validos = filas.filter(f => f.id !== idConservar && claveDuplicadoPlaca(f) === clave).map(f => f.id);
      if (!conservar || !validos.length) { gruposOmitidos++; continue; }

      const [upd] = await conn.query('UPDATE Dynamic_Servicios SET PL1 = ? WHERE PL1 IN (?)', [idConservar, validos]);
      const [del] = await conn.query('DELETE FROM Maestro_Placas WHERE ID IN (?)', [validos]);
      await conn.query('UPDATE Maestro_Placas SET Placa = UPPER(TRIM(Placa)) WHERE ID = ?', [idConservar]);
      serviciosReasignados += upd.affectedRows || 0;
      registrosEliminados += del.affectedRows || 0;
      gruposProcesados++;
    }

    await conn.commit();
    res.json({ ok: true, gruposProcesados, gruposOmitidos, serviciosReasignados, registrosEliminados });
  } catch (err) {
    await conn.rollback();
    console.error('[facturacion] POST /api/maestro-placas/unificar-duplicados:', err);
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// ── POST /api/maestro-placas/eliminar-masivo ────────────────────────────────
// Los servicios asociados quedan con PL1 vacío ('' y no NULL: el trigger de auditoría de
// Dynamic_Servicios no acepta NULL) y luego se borra la placa.
router.post('/api/maestro-placas/eliminar-masivo', async (req, res) => {
  const conn = await pool.getConnection();
  try {
    if (!(await exigirDepuradorMaestros(req, res))) return;
    const ids = (Array.isArray(req.body.ids) ? req.body.ids : [req.body.id]).map(x => String(x || '').trim()).filter(Boolean);
    if (!ids.length) return res.status(400).json({ error: 'No se recibieron IDs para eliminar' });

    await conn.beginTransaction();
    const [upd] = await conn.query("UPDATE Dynamic_Servicios SET PL1 = '' WHERE PL1 IN (?)", [ids]);
    const [del] = await conn.query('DELETE FROM Maestro_Placas WHERE ID IN (?)', [ids]);
    await conn.commit();
    res.json({ ok: true, eliminados: del.affectedRows || 0, serviciosDesvinculados: upd.affectedRows || 0 });
  } catch (err) {
    await conn.rollback();
    console.error('[facturacion] POST /api/maestro-placas/eliminar-masivo:', err);
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// ── POST /api/maestro-placas/eliminar-reemplazar ────────────────────────────
// body: { idReemplazo, idsEliminar }: los servicios pasan a otra placa (Placa + Nit) y se borran.
router.post('/api/maestro-placas/eliminar-reemplazar', async (req, res) => {
  const conn = await pool.getConnection();
  try {
    if (!(await exigirDepuradorMaestros(req, res))) return;
    const idReemplazo = String(req.body.idReemplazo || '').trim();
    if (!idReemplazo) return res.status(400).json({ error: 'Se requiere la placa de reemplazo' });
    const idsEliminar = (Array.isArray(req.body.idsEliminar) ? req.body.idsEliminar : [req.body.idEliminar])
      .map(x => String(x || '').trim()).filter(x => x && x !== idReemplazo);
    if (!idsEliminar.length) return res.status(400).json({ error: 'No se recibieron IDs para eliminar' });

    const [destino] = await pool.query('SELECT ID, Placa, Nit FROM Maestro_Placas WHERE ID = ? LIMIT 1', [idReemplazo]);
    if (!destino.length) return res.status(400).json({ error: 'La placa de reemplazo no existe' });

    await conn.beginTransaction();
    const [upd] = await conn.query('UPDATE Dynamic_Servicios SET PL1 = ? WHERE PL1 IN (?)', [idReemplazo, idsEliminar]);
    const [del] = await conn.query('DELETE FROM Maestro_Placas WHERE ID IN (?) AND ID != ?', [idsEliminar, idReemplazo]);
    await conn.commit();
    res.json({
      ok: true,
      eliminados: del.affectedRows || 0,
      idReemplazo,
      nombreReemplazo: `${destino[0].Placa}${destino[0].Nit ? ' · ' + destino[0].Nit : ''}`,
      serviciosReasignados: upd.affectedRows || 0
    });
  } catch (err) {
    await conn.rollback();
    console.error('[facturacion] POST /api/maestro-placas/eliminar-reemplazar:', err);
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// ── GET /api/maestro-placas/:id/servicios (servicios con PL1 = esa placa) ────
router.get('/api/maestro-placas/:id/servicios', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    if (!(await accesoMaestrosClientes(usuario))) return res.status(403).json({ error: 'No autorizado' });

    const [rows] = await pool.query(`
      SELECT
        s.IdServicio AS idServicio,
        s.IdRecibo AS idRecibo,
        r.\`Consecutivo Recibo\` AS consecutivoRecibo,
        DATE_FORMAT(s.\`Hora Inicio\`, '%Y-%m-%d %H:%i') AS fechaServicio,
        r.\`Operación\` AS operacion,
        ar.AREA AS area,
        ca.Actividad AS actividad,
        mp.Placa AS placa,
        s.Vehiculo AS vehiculo,
        s.Cantidad AS cantidad,
        s.Unidad AS unidad,
        s.\`Valor Unitario\` AS valorUnitario,
        ROUND(COALESCE(s.Cantidad, 0) * COALESCE(s.\`Valor Unitario\`, 0)) AS subtotal,
        COALESCE(r.\`Cliente a Facturar\`, mc.\`Razón social\`) AS cliente,
        r.Nit AS nit,
        s.\`Forma De Pago\` AS formaDePago,
        s.Estado AS estado,
        s.Usuario AS usuario,
        DATE_FORMAT(s.Fecha, '%Y-%m-%d %H:%i:%s') AS fechaRegistro
      FROM Dynamic_Servicios s
      LEFT JOIN Dynamic_Recibos r ON s.IdRecibo = r.IdRecibo
      LEFT JOIN Config_Area ar ON s.Area = ar.ID
      LEFT JOIN Config_Actividad ca ON s.Actividad = ca.ID
      LEFT JOIN Maestro_Placas mp ON s.PL1 = mp.ID
      LEFT JOIN Maestro_Clientes mc ON r.Nit = mc.\`Código\`
      WHERE s.PL1 = ?
      ORDER BY s.\`Hora Inicio\` DESC, s.IdServicio DESC
      LIMIT 500
    `, [req.params.id]);
    res.json(rows);
  } catch (err) {
    console.error('[facturacion] GET /api/maestro-placas/:id/servicios:', err);
    res.status(500).json([]);
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// ── SECCIÓN SERVICIOS (Dynamic_Servicios) ────────────────────────────────────
// ══════════════════════════════════════════════════════════════════════════════

let cachedImpuestos = null;
let lastImpuestosFetch = 0;

async function getImpuestos() {
  const now = Date.now();
  if (cachedImpuestos && (now - lastImpuestosFetch < 300000)) {
    return cachedImpuestos;
  }
  const [rows] = await pool.query('SELECT Concepto, `Operación`, `Valor Base`, Porcentaje FROM Config_Impuestos');
  const iva = rows.find(r => r.Concepto === 'IVA')?.Porcentaje || 0.19;
  const reteFuente = rows.find(r => r.Concepto === 'ReteFuente')?.Porcentaje || 0.04;
  const reteIva = rows.find(r => r.Concepto === 'ReteIVA')?.Porcentaje || 0.15;
  const reteFuenteValorBase = Number(rows.find(r => r.Concepto === 'ReteFuente')?.['Valor Base']) || 0;
  const reteIvaValorBase = Number(rows.find(r => r.Concepto === 'ReteIVA')?.['Valor Base']) || 0;
  const reteIcaMap = {};
  const reteIcaValorBaseMap = {};
  rows.filter(r => r.Concepto === 'ReteICA' && r.Operación).forEach(r => {
    const key = r.Operación.trim().toLowerCase();
    reteIcaMap[key] = Number(r.Porcentaje);
    reteIcaValorBaseMap[key] = Number(r['Valor Base']) || 0;
  });
  const nitsRetencion = await obtenerNitsRetencionObligatoria();
  cachedImpuestos = {
    nitsRetencion,
    iva, reteFuente, reteIva,
    reteFuenteValorBase, reteIvaValorBase,
    reteIcaMap, reteIcaValorBaseMap,
    raw: rows
  };
  lastImpuestosFetch = now;
  return cachedImpuestos;
}

function anioActualBogota() {
  return parseInt(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric' }).format(new Date()), 10);
}

// ── Filtros de fecha que aprovechan los índices ──────────────────────────────
// Filtrar con `mf.Quincena = ?` (a través de Maestro_Fechas) o `MONTH(col) = ?` obliga a
// MySQL a recorrer todo el año. Aquí la quincena y el mes se convierten en rangos de
// fecha (col >= inicio AND col < fin), que usan los índices de Hora Inicio / Fecha.
// Los días de cada quincena salen de Maestro_Fechas (cache de 10 minutos).
const cacheRangosQuincena = new Map();
const TTL_RANGOS_QUINCENA = 10 * 60 * 1000;

async function rangosQuincena(quincena, anioNum) {
  const clave = `${quincena}|${anioNum || '*'}`;
  const enCache = cacheRangosQuincena.get(clave);
  if (enCache && Date.now() - enCache.t < TTL_RANGOS_QUINCENA) return enCache.rangos;

  const params = [quincena];
  let filtroAnio = '';
  if (anioNum) {
    filtroAnio = 'AND Fecha >= ? AND Fecha < ?';
    params.push(`${anioNum}-01-01`, `${anioNum + 1}-01-01`);
  }
  const [rows] = await pool.query(
    `SELECT DATE_FORMAT(MIN(Fecha), '%Y-%m-%d') AS inicio,
            DATE_FORMAT(DATE_ADD(MAX(Fecha), INTERVAL 1 DAY), '%Y-%m-%d') AS fin
       FROM Maestro_Fechas
      WHERE Quincena = ? ${filtroAnio}
      GROUP BY YEAR(Fecha)
      ORDER BY inicio`,
    params
  );
  const rangos = rows.map(r => ({ inicio: r.inicio, fin: r.fin }));
  cacheRangosQuincena.set(clave, { t: Date.now(), rangos });
  return rangos;
}

// Devuelve la condición SQL para los rangos y agrega sus valores a `params`.
function sqlRangosFecha(col, rangos, params) {
  if (!rangos || !rangos.length) return '1 = 0';
  const partes = rangos.map(r => {
    params.push(`${r.inicio} 00:00:00`, `${r.fin} 00:00:00`);
    return `(${col} >= ? AND ${col} < ?)`;
  });
  return partes.length === 1 ? partes[0] : `(${partes.join(' OR ')})`;
}

// Mes: con año fijo se usa el rango del mes; con "todos los años" se mantiene MONTH().
function sqlFiltroMes(col, mes, anioNum, params) {
  const m = parseInt(mes, 10);
  if (anioNum && m >= 1 && m <= 12) {
    const fin = m === 12 ? `${anioNum + 1}-01-01` : `${anioNum}-${String(m + 1).padStart(2, '0')}-01`;
    params.push(`${anioNum}-${String(m).padStart(2, '0')}-01 00:00:00`, `${fin} 00:00:00`);
    return `(${col} >= ? AND ${col} < ?)`;
  }
  params.push(m);
  return `MONTH(${col}) = ?`;
}

// Día (YYYY-MM-DD) como rango de fecha; null si no viene o no es una fecha válida.
function sqlFiltroDia(col, dia, params) {
  if (!dia || !/^\d{4}-\d{2}-\d{2}$/.test(String(dia))) return null;
  const siguiente = new Date(`${dia}T00:00:00Z`);
  if (isNaN(siguiente)) return null;
  siguiente.setUTCDate(siguiente.getUTCDate() + 1);
  params.push(`${dia} 00:00:00`, `${siguiente.toISOString().slice(0, 10)} 00:00:00`);
  return `(${col} >= ? AND ${col} < ?)`;
}

// Filtro de color (círculos Verde / Amarillo / Rojo / Azul de Servicios y Recibos); null = Todos.
// Azul ("Blue") = servicio prellenado por el cliente en /facturacion/cliente, pendiente de completar.
function estadoColor(v) {
  return ['Green', 'Yellow', 'Red', 'Blue'].find((e) => e.toLowerCase() === String(v || '').trim().toLowerCase()) || null;
}

// Color agregado de los servicios de un recibo. Dynamic_Servicios.Validacion (columna generada)
// vale Green=1, Yellow=2, resto=0; el Azul se cuenta como 3 para que predomine en el recibo.
// Filtro de confirmación de datos del cliente (solo roles que validan correcciones, Config_Parametros
// facturacion / Confirmación de datos): confirmado, sin_confirmar o pendiente (corrección por validar).
const SQL_ULTIMA_CONFIRMACION = (campo) =>
  `(SELECT c.${campo} FROM Dynamic_Recibos_Confirmacion c WHERE c.IdRecibo = dr.IdRecibo ORDER BY c.id DESC LIMIT 1)`;
async function sqlFiltroConfirmacion(valor, acceso) {
  if (!valor || !acceso || !(await confirmacionRecibo.puedeValidar(acceso.rol))) return null;
  if (valor === 'confirmado') return `dr.Modalidad = 'RECAUDO' AND ${SQL_ULTIMA_CONFIRMACION('tipo')} = 'Confirmado'`;
  if (valor === 'pendiente') return `dr.Modalidad = 'RECAUDO' AND ${SQL_ULTIMA_CONFIRMACION('estado_correccion')} = 'Pendiente'`;
  if (valor === 'sin_confirmar') return "dr.Modalidad = 'RECAUDO' AND NOT EXISTS (SELECT 1 FROM Dynamic_Recibos_Confirmacion c WHERE c.IdRecibo = dr.IdRecibo)";
  return null;
}

const SQL_VALIDACION_RECIBO = "IF(Estado = 'Blue', 3, Validacion)";
function estadoDeValidacion(maxVal) {
  const v = maxVal == null ? null : Number(maxVal);
  return v === 3 ? 'Blue' : v === 2 ? 'Yellow' : v === 1 ? 'Green' : 'Red';
}

// Servicio: su columna Estado.
function sqlEstadoServicio(estado, params) {
  const e = estadoColor(estado);
  if (!e) return null;
  params.push(e);
  return 's.Estado = ?';
}

// Recibo: el mismo color que muestra la tabla (máxima Validacion de sus servicios:
// 3 = Azul (predomina), 2 = Amarillo, 1 = Verde, sin servicios u otro valor = Rojo).
function sqlEstadoRecibo(estado) {
  const e = estadoColor(estado);
  if (!e) return null;
  const maxVal = "(SELECT MAX(IF(ds_e.Estado = 'Blue', 3, ds_e.Validacion)) FROM Dynamic_Servicios ds_e WHERE ds_e.IdRecibo = dr.IdRecibo)";
  if (e === 'Blue') return `${maxVal} = 3`;
  if (e === 'Green') return `${maxVal} = 1`;
  if (e === 'Yellow') return `${maxVal} = 2`;
  return `COALESCE(${maxVal}, 0) NOT IN (1, 2, 3)`;
}

// NITs con retención obligatoria de Fuente/IVA sin importar el Subtotal ni el flag del cliente
// (regla heredada de la fórmula AppSheet). Config_Parametros facturacion / Recibos
// 'NITs con retención obligatoria de Fuente e IVA'; se carga con los impuestos.
const NITS_RETENCION_OBLIGATORIA = [860350940, 890204199];

// Replica las fórmulas AppSheet de Retefuente/ReteIVA/ReteICA de Dynamic_Recibos.
// clienteFlags = { RTSERVIC, RTIVA, RTICA } (columnas de Maestro_Clientes para ese Nit).
function sugerirRetenciones({ nit, operacion, subtotal }, clienteFlags, impuestos) {
  const nitNum = nit ? Number(nit) : null;
  const esObligatorio = nitNum && (impuestos.nitsRetencion || NITS_RETENCION_OBLIGATORIA).includes(nitNum);
  const sub = Number(subtotal) || 0;
  const flags = clienteFlags || {};

  const retefuente = (esObligatorio || (flags.RTSERVIC === 'V' && sub > impuestos.reteFuenteValorBase)) ? 'V' : '';
  const reteiva = (esObligatorio || (flags.RTIVA === 'V' && sub > impuestos.reteIvaValorBase)) ? 'V' : '';

  const opKey = String(operacion || '').trim().toLowerCase();
  const tieneReteIcaOperacion = Object.prototype.hasOwnProperty.call(impuestos.reteIcaMap, opKey);
  let reteica = '';
  if (tieneReteIcaOperacion) {
    const valorBaseIca = impuestos.reteIcaValorBaseMap[opKey] || 0;
    reteica = (flags.RTICA === 'V' && sub > valorBaseIca) ? 'V' : '';
  }

  return { retefuente, reteiva, reteica };
}

// Las mismas cuentas de calcularTotalesServicio en SQL, sobre Dynamic_Servicios s + Dynamic_Recibos r:
// vBaseSql = subtotal (Cantidad × Valor Unitario) y totalPagoSql = subtotal + IVA − retenciones.
function sqlValoresServicio(impuestos) {
  const ivaTax = impuestos.iva || 0.19;
  const reteFuenteTax = impuestos.reteFuente || 0.04;
  const reteIvaTax = impuestos.reteIva || 0.15;
  let reteIcaCaseSql = 'CASE ';
  for (const [op, p] of Object.entries(impuestos.reteIcaMap || {})) {
    reteIcaCaseSql += `WHEN LOWER(TRIM(r.\`Operación\`)) = ${pool.escape(op)} THEN ${Number(p)} `;
  }
  reteIcaCaseSql += 'ELSE 0 END';

  const vBaseSql = '(COALESCE(s.Cantidad, 0) * COALESCE(s.`Valor Unitario`, 0))';
  const ivaSql = `(${vBaseSql} * ${ivaTax})`;
  const reteFuenteSql = `(CASE WHEN r.Retefuente = 'V' THEN ${vBaseSql} * ${reteFuenteTax} ELSE 0 END)`;
  const reteIvaSql = `(CASE WHEN r.ReteIVA = 'V' THEN ${ivaSql} * ${reteIvaTax} ELSE 0 END)`;
  const reteIcaSql = `(CASE WHEN r.ReteICA = 'V' THEN ${vBaseSql} * (${reteIcaCaseSql}) ELSE 0 END)`;
  const totalPagoSql = `(${vBaseSql} + ${ivaSql} - ${reteFuenteSql} - ${reteIvaSql} - ${reteIcaSql})`;
  return { vBaseSql, totalPagoSql };
}

function calcularTotalesServicio(row, impuestos) {
  const cantidad = Number(row.cantidad) || 0;
  const valorUnitario = Number(row.valorUnitario) || 0;
  const valorBase = Math.round(cantidad * valorUnitario);

  const iva = Math.round(valorBase * (impuestos.iva || 0.19));

  const aplicaReteFuente = String(row.retefuente || '').trim().toUpperCase() === 'V';
  const valorReteFuente = aplicaReteFuente ? Math.round(valorBase * (impuestos.reteFuente || 0.04)) : 0;

  const aplicaReteIVA = String(row.reteIVA || '').trim().toUpperCase() === 'V';
  const valorReteIVA = aplicaReteIVA ? Math.round(iva * (impuestos.reteIva || 0.15)) : 0;

  const aplicaReteICA = String(row.reteICA || '').trim().toUpperCase() === 'V';
  let icaPorcentaje = 0;
  if (aplicaReteICA && row.operacion) {
    const opKey = String(row.operacion).trim().toLowerCase();
    icaPorcentaje = impuestos.reteIcaMap[opKey] || 0;
  }
  const valorReteICA = aplicaReteICA ? Math.round(valorBase * icaPorcentaje) : 0;

  const totalPago = valorBase + iva - valorReteFuente - valorReteIVA - valorReteICA;

  return {
    valorBase,
    iva,
    valorReteFuente,
    valorReteIVA,
    valorReteICA,
    totalPago,
    aplicaReteFuente,
    aplicaReteIVA,
    aplicaReteICA,
    porcentajes: {
      iva: impuestos.iva,
      reteFuente: impuestos.reteFuente,
      reteIva: impuestos.reteIva,
      reteIca: icaPorcentaje
    }
  };
}

// Filtros Área (nombre de Config_Area: varias operaciones pueden tener la misma) y Bodega
// (Etapa del servicio, solo en las operaciones de 'Operaciones con filtro Bodega en Servicios').
function sqlFiltroArea(area, params) {
  if (!area || area === 'todas') return null;
  params.push(area);
  return 's.Area IN (SELECT ID FROM Config_Area WHERE AREA = ?)';
}

function operacionConBodega(operacion, opsFiltroBodega) {
  const op = normalizarTexto(operacion);
  return !!op && opsFiltroBodega.some(o => normalizarTexto(o) === op);
}

function sqlFiltroBodega(bodega, operacion, opsFiltroBodega, params) {
  if (!bodega || !operacionConBodega(operacion, opsFiltroBodega)) return null;
  params.push(bodega);
  return 's.Etapa = ?';
}

// ── Vista personal de las tablas de Servicios y Recibos (Maestro_Preferencias_Tabla) ─────
// Todos los que entran a la pestaña pueden armar la suya; cada uno solo ve y cambia la propia.
// pestanas: con acceso a cualquiera de ellas se puede usar la vista (igual que /api/servicios y /api/recibos).
const VISTAS_TABLA = {
  // Recibos también lee la vista de Servicios: la tabla de servicios del detalle del recibo usa las mismas columnas
  servicios: { columnas: columnasServicios, pestanas: ['Servicios', 'Recibos'] },
  recibos: { columnas: columnasRecibos, pestanas: ['Recibos', 'Servicios'] }
};

async function usuarioVistaTabla(req, res) {
  const { usuario } = req.query;
  const def = VISTAS_TABLA[req.params.vista];
  if (!def) { res.status(404).json({ error: 'Vista no existe' }); return null; }
  if (!usuario) { res.status(400).json({ error: 'usuario requerido' }); return null; }
  for (const p of def.pestanas) {
    if (await computarAccesoFacturacion(usuario, p)) return { usuario, def };
  }
  res.status(403).json({ error: 'No autorizado' });
  return null;
}

router.get('/api/vista/:vista', async (req, res) => {
  try {
    const v = await usuarioVistaTabla(req, res);
    if (!v) return;
    const columnas = await vistaTablaUsuario.obtener(v.usuario, v.def.columnas.VISTA, v.def.columnas.CATALOGO);
    res.json({ catalogo: v.def.columnas.catalogoPublico(), columnas });
  } catch (err) {
    console.error('[GET /api/vista]', err);
    res.status(500).json({ error: 'No se pudo cargar la vista' });
  }
});

router.put('/api/vista/:vista', async (req, res) => {
  try {
    const v = await usuarioVistaTabla(req, res);
    if (!v) return;
    const columnas = await vistaTablaUsuario.guardar(v.usuario, v.def.columnas.VISTA, req.body && req.body.columnas, v.def.columnas.CATALOGO);
    res.json({ ok: true, columnas });
  } catch (err) {
    if (/al menos una columna/.test(err.message)) return res.status(400).json({ error: err.message });
    console.error('[PUT /api/vista]', err);
    res.status(500).json({ error: 'No se pudo guardar la vista' });
  }
});

router.delete('/api/vista/:vista', async (req, res) => {
  try {
    const v = await usuarioVistaTabla(req, res);
    if (!v) return;
    await vistaTablaUsuario.restaurar(v.usuario, v.def.columnas.VISTA);
    res.json({ ok: true });
  } catch (err) {
    console.error('[DELETE /api/vista]', err);
    res.status(500).json({ error: 'No se pudo restaurar la vista' });
  }
});

// ── GET /api/servicios ────────────────────────────────────────────────────────
router.get('/api/servicios', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    // idRecibo: servicios de un recibo (tabla del detalle del recibo); ahí también sirve el acceso a Recibos
    const idReciboFiltro = String(req.query.idRecibo || '').trim();
    const acceso = await computarAccesoFacturacion(usuario, 'Servicios')
                || (idReciboFiltro ? await computarAccesoFacturacion(usuario, 'Recibos') : null);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const {
      formaDePago,
      anio,
      mes,
      quincena,
      dia,
      regional,
      operacion,
      area,
      bodega,
      usuarioServicio,
      clienteAFacturar,
      q,
      sortCol,
      sortDir,
      limit = 500,
      offset = 0
    } = req.query;

    const whereClauses = [];
    const params = [];

    // Scope por rol
    if (!acceso.sinFiltro) {
      if (!acceso.operacionesFiltro || !acceso.operacionesFiltro.length) {
        return res.json({ total: 0, rows: [] });
      }
      whereClauses.push(`r.\`Operación\` IN (${acceso.operacionesFiltro.map(() => '?').join(',')})`);
      params.push(...acceso.operacionesFiltro);
    }

    if (idReciboFiltro) {
      whereClauses.push('s.IdRecibo = ?');
      params.push(idReciboFiltro);
    }

    // Año (por defecto el año actual si no se especifica; con idRecibo, todos)
    const anioFiltro = anio || (idReciboFiltro ? 'todos' : String(anioActualBogota()));
    let anioNum = null;
    if (anioFiltro !== 'todos') {
      anioNum = parseInt(anioFiltro, 10) || anioActualBogota();
      whereClauses.push('s.`Hora Inicio` >= ? AND s.`Hora Inicio` <= ?');
      params.push(`${anioNum}-01-01 00:00:00`, `${anioNum}-12-31 23:59:59`);
    }

    // Forma de Pago
    if (typeof formaDePago !== 'undefined' && formaDePago !== '' && formaDePago !== 'todas') {
      whereClauses.push('s.`Forma De Pago` = ?');
      params.push(parseInt(formaDePago, 10));
    }

    // Color (Estado)
    const filtroEstado = sqlEstadoServicio(req.query.estado, params);
    if (filtroEstado) whereClauses.push(filtroEstado);

    // Mes
    if (mes && mes !== 'todos') {
      whereClauses.push(sqlFiltroMes('s.`Hora Inicio`', mes, anioNum, params));
    }

    // Quincena (como rango de fechas para usar el índice de Hora Inicio)
    if (quincena && quincena !== 'todas') {
      whereClauses.push(sqlRangosFecha('s.`Hora Inicio`', await rangosQuincena(quincena, anioNum), params));
    }

    // Día (se escoge dentro de la quincena)
    const filtroDia = sqlFiltroDia('s.`Hora Inicio`', dia, params);
    if (filtroDia) whereClauses.push(filtroDia);

    // Regional
    if (regional && regional !== 'todas') {
      whereClauses.push('mo.REGIONAL = ?');
      params.push(regional);
    }

    // Operación
    if (operacion && operacion !== 'todas') {
      whereClauses.push('r.`Operación` = ?');
      params.push(operacion);
    }

    // Área y Bodega
    const filtroArea = sqlFiltroArea(area, params);
    if (filtroArea) whereClauses.push(filtroArea);
    const filtroBodega = sqlFiltroBodega(bodega, operacion, await obtenerOpsFiltroBodega(), params);
    if (filtroBodega) whereClauses.push(filtroBodega);

    // Usuario
    if (usuarioServicio && usuarioServicio !== 'todos') {
      whereClauses.push('s.Usuario = ?');
      params.push(usuarioServicio);
    }

    // Cliente a Facturar
    if (clienteAFacturar && clienteAFacturar !== 'todos') {
      whereClauses.push('r.`Cliente a Facturar` = ?');
      params.push(clienteAFacturar);
    }

    // Búsqueda libre
    if (q && q.trim()) {
      const qLike = `%${q.trim()}%`;
      whereClauses.push(`(
        s.IdServicio LIKE ? 
        OR s.IdRecibo LIKE ? 
        OR r.\`Consecutivo Recibo\` LIKE ?
        OR mp.Placa LIKE ? 
        OR r.Placa LIKE ? 
        OR mt.Transportadora LIKE ? 
        OR s.Proveedor LIKE ? 
        OR r.\`Cliente a Facturar\` LIKE ? 
        OR CAST(r.Nit AS CHAR) LIKE ?
        OR mc.\`Razón social\` LIKE ?
        OR s.Auxiliares LIKE ?
        OR s.Origen LIKE ?
        OR s.Destino LIKE ?
      )`);
      for (let i = 0; i < 13; i++) params.push(qLike);
    }

    const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';

    // Ordenamiento y columnas adicionales según la vista personal del usuario (columnasServicios.js)
    const impuestos = await getImpuestos();
    const orderCol = columnasServicios.ordenSql(sortCol, impuestos, v => pool.escape(v)) || 's.Fecha';
    const extras = columnasServicios.extrasConsulta(String(req.query.cols || '').split(','), sortCol);
    const orderDir = (String(sortDir || '').toUpperCase() === 'ASC') ? 'ASC' : 'DESC';
    const limitNum = Math.min(Math.max(parseInt(limit, 10) || 500, 1), 1000);
    const offsetNum = Math.max(parseInt(offset, 10) || 0, 0);

    const querySql = `
      SELECT 
        s.IdServicio as idServicio,
        s.IdRecibo as idRecibo,
        s.Estado as estado,
        s.\`Hora Inicio\` as fechaServicio,
        r.\`Consecutivo Recibo\` as consecutivoRecibo,
        s.Cantidad as cantidad,
        s.\`Valor Unitario\` as valorUnitario,
        ca.Actividad as actividad,
        s.Unidad as unidad,
        mp.Placa as placa,
        s.Vehiculo as vehiculo,
        r.\`Cliente a Facturar\` as clienteAFacturar,
        mt.Transportadora as transportadora,
        COALESCE(mpr.Proveedor, s.Proveedor) as proveedor,
        s.Usuario as usuario,
        s.Fecha as fechaRegistro,
        mf.Quincena as quincena,
        r.Retefuente as retefuente,
        r.ReteIVA as reteIVA,
        r.ReteICA as reteICA,
        r.\`Operación\` as operacion,
        s.\`Forma De Pago\` as formaDePago${extras.select.map(x => ',\n        ' + x).join('')}
      FROM Dynamic_Servicios s
      LEFT JOIN Dynamic_Recibos r ON s.IdRecibo = r.IdRecibo
      LEFT JOIN Config_Actividad ca ON s.Actividad = ca.ID
      LEFT JOIN Maestro_Placas mp ON s.PL1 = mp.ID
      LEFT JOIN Maestro_Transportadora mt ON s.Transportadora = mt.ID
      LEFT JOIN Maestro_Proveedor mpr ON s.Proveedor = mpr.ID
      LEFT JOIN Maestro_Fechas mf ON mf.Fecha = DATE(s.\`Hora Inicio\`)
      LEFT JOIN Maestro_Operaciones mo ON r.\`Operación\` = mo.OPERACIÓN
      LEFT JOIN Maestro_Clientes mc ON r.Nit = mc.\`Código\`
      ${extras.joins.join('\n      ')}
      ${whereSql}
      ORDER BY ${orderCol} ${orderDir}, s.IdServicio DESC
      LIMIT ? OFFSET ?
    `;

    const [rows] = await pool.query(querySql, [...params, limitNum, offsetNum]);

    const data = rows.map(r => {
      const calc = calcularTotalesServicio(r, impuestos);
      return {
        ...r,
        ...calc
      };
    });

    res.json({
      total: data.length,
      limit: limitNum,
      offset: offsetNum,
      rows: data
    });
  } catch (err) {
    console.error('[facturacion] GET /api/servicios:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/resumen (pestaña Resumen) ──────────────────────────────────────
// Valor de los servicios por Operación y Día, separado en Efectivo (1), Transferencia (2) y Crédito (3),
// en subtotal y total (las mismas cuentas de Servicios y Recibos). Alcance: Maestro_Menu facturacion /
// Resumen (Acceso 1 todo, 2 su regional, 3 sus operaciones). Filtros: año, quincena y regional.
// area=1 / bodega=1 separan además por Área (Config_Area) o Bodega (Etapa), solo en las operaciones
// configuradas (obtenerOpsDesgloseResumen); las demás siguen por operación y día.
router.get('/api/resumen', async (req, res) => {
  try {
    const { usuario, anio, quincena, regional } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Resumen');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const where = ['s.`Forma De Pago` IN (1, 2, 3)'];
    const params = [];
    if (!acceso.sinFiltro) {
      if (!acceso.operacionesFiltro || !acceso.operacionesFiltro.length) return res.json({ filas: [] });
      where.push(`r.\`Operación\` IN (${acceso.operacionesFiltro.map(() => '?').join(',')})`);
      params.push(...acceso.operacionesFiltro);
    }
    let anioNum = null;
    if (anio !== 'todos') {
      anioNum = parseInt(anio, 10) || anioActualBogota();
      where.push('s.`Hora Inicio` >= ? AND s.`Hora Inicio` < ?');
      params.push(`${anioNum}-01-01 00:00:00`, `${anioNum + 1}-01-01 00:00:00`);
    }
    if (quincena && quincena !== 'todas') {
      where.push(sqlRangosFecha('s.`Hora Inicio`', await rangosQuincena(quincena, anioNum), params));
    }
    if (regional && regional !== 'todas') {
      where.push('mo.REGIONAL = ?');
      params.push(regional);
    }

    // Desglose por Área / Bodega: solo si lo piden y hay operaciones configuradas
    const desglose = (req.query.area === '1' || req.query.bodega === '1') ? await obtenerOpsDesgloseResumen() : null;
    const porArea = req.query.area === '1' && desglose.area.length > 0;
    const porBodega = req.query.bodega === '1' && desglose.bodega.length > 0;
    const enLista = (ops, op) => ops.some(o => normalizarTexto(o) === normalizarTexto(op));

    const { vBaseSql, totalPagoSql } = sqlValoresServicio(await getImpuestos());
    const [rows] = await pool.query(`
      SELECT r.\`Operación\` AS operacion, COALESCE(mo.REGIONAL, 'SIN REGIONAL') AS regional,
             DATE_FORMAT(s.\`Hora Inicio\`, '%Y-%m-%d') AS dia, s.\`Forma De Pago\` AS formaDePago,
             ${porArea ? 'ar.AREA' : 'NULL'} AS area, ${porBodega ? 's.Etapa' : 'NULL'} AS bodega,
             COUNT(*) AS servicios, ROUND(SUM(${vBaseSql})) AS subtotal, ROUND(SUM(${totalPagoSql})) AS total
        FROM Dynamic_Servicios s
        JOIN Dynamic_Recibos r ON s.IdRecibo = r.IdRecibo
        LEFT JOIN Maestro_Operaciones mo ON r.\`Operación\` = mo.OPERACIÓN
        ${porArea ? 'LEFT JOIN Config_Area ar ON s.Area = ar.ID' : ''}
       WHERE ${where.join(' AND ')}
       GROUP BY r.\`Operación\`, mo.REGIONAL, dia, s.\`Forma De Pago\`${porArea ? ', ar.AREA' : ''}${porBodega ? ', s.Etapa' : ''}
    `, params);

    // Una fila por Operación + Día (+ Área / Bodega en las operaciones configuradas) con las tres formas de pago
    const filas = new Map();
    const CLAVE_FP = { 1: 'efectivo', 2: 'transferencia', 3: 'credito' };
    rows.forEach(r => {
      const area = porArea && enLista(desglose.area, r.operacion) ? (r.area || 'SIN ÁREA') : '';
      const bodega = porBodega && enLista(desglose.bodega, r.operacion) ? (String(r.bodega || '').trim() || 'SIN BODEGA') : '';
      const clave = `${r.operacion}|${r.dia}|${area}|${bodega}`;
      if (!filas.has(clave)) {
        filas.set(clave, {
          operacion: r.operacion || '', regional: r.regional, dia: r.dia, area, bodega, servicios: 0,
          subtotal: { efectivo: 0, transferencia: 0, credito: 0 }, total: { efectivo: 0, transferencia: 0, credito: 0 },
        });
      }
      const f = filas.get(clave);
      const fp = CLAVE_FP[Number(r.formaDePago)];
      f.servicios += Number(r.servicios) || 0;
      f.subtotal[fp] += Number(r.subtotal) || 0;
      f.total[fp] += Number(r.total) || 0;
    });
    res.json({ filas: [...filas.values()] });
  } catch (err) {
    console.error('[facturacion] GET /api/resumen:', err);
    res.status(500).json({ error: 'No se pudo cargar el resumen' });
  }
});

// ── GET /api/resumen/indicadores (subpestaña Indicadores) ───────────────────────
// Servicios, vehículos, cantidades, tiempos, franjas, proveedores y auxiliares (reglas en src/services/indicadoresServicios.js).
// Alcance por rol: Maestro_Menu facturacion / Indicadores (1 todo, 2 su regional, 3 sus operaciones).
// periodo: 'quincena' (valor = nombre de Maestro_Fechas), 'mes' (1-12) o 'trimestre' (1-4), con anio.
// Filtros: regional, operacion, actividad ('' = las de por defecto, 'todas'), unidad y proveedor.
// Las tres rutas (tablero, lista por revisar y Excel) usan el mismo acceso, periodo y filtros.
async function rangoIndicadores(periodo, anio, valor) {
  if (periodo === 'mes' || periodo === 'trimestre') return indicadoresServicios.rangoMeses(periodo, anio, valor);
  return valor ? (await rangosQuincena(String(valor), anio))[0] || null : null;
}

// Devuelve null si ya respondió con un error
async function contextoIndicadores(req, res) {
  const { usuario, periodo, valor } = req.query;
  if (!usuario) { res.status(400).json({ error: 'usuario requerido' }); return null; }
  const acceso = await computarAccesoFacturacion(usuario, 'Indicadores');
  if (!acceso) { res.status(403).json({ error: 'No autorizado' }); return null; }
  const anio = parseInt(req.query.anio, 10) || anioActualBogota();
  const rango = await rangoIndicadores(periodo, anio, valor);
  if (!rango) { res.status(400).json({ error: 'Periodo no válido' }); return null; }
  const [config, filas] = await Promise.all([
    indicadoresServicios.obtenerConfigIndicadores(),
    indicadoresServicios.leerServicios(rango),
  ]);
  const texto = (v) => (typeof v === 'string' ? v.trim() : '');
  const filtros = Object.fromEntries(['regional', 'operacion', 'actividad', 'unidad', 'proveedor'].map((k) => [k, texto(req.query[k])]));
  return { acceso, periodo, anio, valor, rango, config, filas, filtros, porSemana: periodo === 'trimestre' };
}

// Mismas cifras del periodo anterior; null si no hay servicios con qué comparar
async function compararIndicadores({ acceso, periodo, anio, valor, rango, config, filtros }) {
  const previo = indicadoresServicios.periodoAnterior(periodo, anio, valor);
  const rangoPrevio = previo && await rangoIndicadores(periodo, previo.anio, previo.valor);
  if (!rangoPrevio) return null;
  const hoy = formatearAhoraBogota().slice(0, 10);
  const corte = indicadoresServicios.recortarAnterior(rango, rangoPrevio, hoy);
  const filas = (await indicadoresServicios.leerServicios(rangoPrevio)).filter((f) => f.dia < corte.fin);
  const datos = indicadoresServicios.calcularIndicadores(filas, acceso, filtros, config);
  if (!datos.total.servicios) return null;
  return {
    desde: corte.inicio, hastaDia: indicadoresServicios.sumarDias(corte.fin, -1), parcial: corte.parcial,
    valores: indicadoresServicios.valoresComparables(datos),
  };
}

router.get('/api/resumen/indicadores', async (req, res) => {
  try {
    const ctx = await contextoIndicadores(req, res);
    if (!ctx) return;
    const { acceso, rango, config, filas, filtros, porSemana } = ctx;
    const comparacion = await compararIndicadores(ctx);
    res.json({
      ...indicadoresServicios.calcularIndicadores(filas, acceso, filtros, config, { porSemana }),
      comparacion, desde: rango.inicio, hasta: rango.fin,
    });
  } catch (err) {
    console.error('[facturacion] GET /api/resumen/indicadores:', err);
    res.status(500).json({ error: 'No se pudieron cargar los indicadores' });
  }
});

// ── GET /api/resumen/indicadores/revisar ("Datos por revisar") ──────────────────
// motivo: clave de motivosRevision(); pagina desde 1, de 50 en 50, del más reciente al más antiguo.
const REVISAR_POR_PAGINA = 50;
const etiquetasRevision = (datos) => Object.fromEntries(datos.revisar.motivos.map((m) => [m.clave, m.etiqueta]));
const ordenRevision = (a, b) => b.dia.localeCompare(a.dia) || a.operacion.localeCompare(b.operacion, 'es') || String(a.id).localeCompare(String(b.id));

router.get('/api/resumen/indicadores/revisar', async (req, res) => {
  try {
    const ctx = await contextoIndicadores(req, res);
    if (!ctx) return;
    const datos = indicadoresServicios.calcularIndicadores(ctx.filas, ctx.acceso, ctx.filtros, ctx.config, { conLista: true });
    const lista = datos.lista.filter((f) => !req.query.motivo || f.motivos.includes(req.query.motivo)).sort(ordenRevision);
    const paginas = Math.max(1, Math.ceil(lista.length / REVISAR_POR_PAGINA));
    const pagina = Math.min(paginas, Math.max(1, parseInt(req.query.pagina, 10) || 1));
    const parte = lista.slice((pagina - 1) * REVISAR_POR_PAGINA, pagina * REVISAR_POR_PAGINA);
    res.json({ total: lista.length, pagina, paginas, filas: await indicadoresServicios.detalleRevisar(parte, etiquetasRevision(datos)) });
  } catch (err) {
    console.error('[facturacion] GET /api/resumen/indicadores/revisar:', err);
    res.status(500).json({ error: 'No se pudo cargar la lista por revisar' });
  }
});

// ── GET /api/resumen/indicadores/excel (descarga con los filtros de la pantalla) ─
const LIMITE_REVISAR_EXCEL = 5000;
router.get('/api/resumen/indicadores/excel', async (req, res) => {
  try {
    const ctx = await contextoIndicadores(req, res);
    if (!ctx) return;
    const { acceso, rango, config, filas, filtros, porSemana } = ctx;
    const comparacion = await compararIndicadores(ctx);
    const datos = indicadoresServicios.calcularIndicadores(filas, acceso, filtros, config, { porSemana, todosProveedores: true, conLista: true });
    const lista = datos.lista.sort(ordenRevision);
    const hastaDia = indicadoresServicios.sumarDias(rango.fin, -1);
    const libro = armarLibro({
      datos, filtros, rango, hastaDia, comparacion, limiteRevisar: LIMITE_REVISAR_EXCEL,
      revisar: { total: lista.length, filas: await indicadoresServicios.detalleRevisar(lista.slice(0, LIMITE_REVISAR_EXCEL), etiquetasRevision(datos)) },
    });
    const buffer = await libro.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Indicadores_${rango.inicio}_a_${hastaDia}.xlsx"`);
    res.send(Buffer.from(buffer));
  } catch (err) {
    console.error('[facturacion] GET /api/resumen/indicadores/excel:', err);
    res.status(500).json({ error: 'No se pudo generar el Excel' });
  }
});

// ── GET /api/resumen/reportes (subpestaña Reportes Looker) ──────────────────────
// Reportes de Looker Studio / Data Studio configurados en Maestro_Operaciones.Data_Studio.
// Alcance por rol: Maestro_Menu facturacion / Reportes (o Resumen):
// Acceso 1: todas las operaciones activas con Data_Studio.
// Acceso 2: operaciones de su regional.
// Acceso 3: operaciones asignadas a su usuario/dispositivo.
router.get('/api/resumen/reportes', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = (await computarAccesoFacturacion(usuario, 'Reportes'))
      || (await computarAccesoFacturacion(usuario, 'Resumen'));
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const where = [
      'Data_Studio IS NOT NULL',
      "TRIM(Data_Studio) != ''",
      "(REGIONAL IS NULL OR REGIONAL != 'INACTIVO')"
    ];
    const params = [];

    if (!acceso.sinFiltro) {
      if (!acceso.operacionesFiltro || !acceso.operacionesFiltro.length) {
        return res.json({ reportes: [], regionales: [], sinFiltro: false });
      }
      where.push(`\`OPERACIÓN\` IN (${acceso.operacionesFiltro.map(() => '?').join(',')})`);
      params.push(...acceso.operacionesFiltro);
    }

    const [rows] = await pool.query(`
      SELECT \`OPERACIÓN\` AS operacion,
             COALESCE(REGIONAL, 'SIN REGIONAL') AS regional,
             Data_Studio AS url
        FROM Maestro_Operaciones
       WHERE ${where.join(' AND ')}
       ORDER BY \`OPERACIÓN\` ASC
    `, params);

    res.json({
      reportes: rows,
      regionales: Object.keys(acceso.opsPorRegional || {}).sort(),
      sinFiltro: acceso.sinFiltro,
    });
  } catch (err) {
    console.error('[facturacion] GET /api/resumen/reportes:', err);
    res.status(500).json({ error: 'No se pudieron cargar los reportes' });
  }
});

// ── GET /api/servicios/metricas ───────────────────────────────────────────────
router.get('/api/servicios/metricas', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoFacturacion(usuario, 'Servicios');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const {
      formaDePago,
      anio,
      regional,
      operacion,
      area,
      bodega,
      mes,
      quincena,
      dia,
      usuarioServicio,
      clienteAFacturar,
      q
    } = req.query;

    const commonWhere = [];
    const commonParams = [];

    if (!acceso.sinFiltro) {
      if (!acceso.operacionesFiltro || !acceso.operacionesFiltro.length) {
        return res.json({ formasDePago: [], regionalesOps: [], fechas: [], clientes: [], usuarios: [], areas: [], bodegas: [] });
      }
      commonWhere.push(`r.\`Operación\` IN (${acceso.operacionesFiltro.map(() => '?').join(',')})`);
      commonParams.push(...acceso.operacionesFiltro);
    }

    // Año (por defecto el año actual si no se especifica)
    const anioFiltro = anio || String(anioActualBogota());
    let anioNum = null;
    if (anioFiltro !== 'todos') {
      anioNum = parseInt(anioFiltro, 10) || anioActualBogota();
      commonWhere.push('s.`Hora Inicio` >= ? AND s.`Hora Inicio` <= ?');
      commonParams.push(`${anioNum}-01-01 00:00:00`, `${anioNum}-12-31 23:59:59`);
    }

    if (regional && regional !== 'todas') {
      commonWhere.push('mo.REGIONAL = ?');
      commonParams.push(regional);
    }
    if (operacion && operacion !== 'todas') {
      commonWhere.push('r.`Operación` = ?');
      commonParams.push(operacion);
    }
    const filtroArea = sqlFiltroArea(area, commonParams);
    if (filtroArea) commonWhere.push(filtroArea);
    const opsFiltroBodega = await obtenerOpsFiltroBodega();
    const filtroBodega = sqlFiltroBodega(bodega, operacion, opsFiltroBodega, commonParams);
    if (filtroBodega) commonWhere.push(filtroBodega);
    if (mes && mes !== 'todos') {
      commonWhere.push(sqlFiltroMes('s.`Hora Inicio`', mes, anioNum, commonParams));
    }
    // Quincena: se convierte en rangos de fecha (se aplica a todas las agrupaciones menos Meses/Quincenas)
    const rangosQ = (quincena && quincena !== 'todas') ? await rangosQuincena(quincena, anioNum) : null;
    if (usuarioServicio && usuarioServicio !== 'todos') {
      commonWhere.push('s.Usuario = ?');
      commonParams.push(usuarioServicio);
    }
    if (clienteAFacturar && clienteAFacturar !== 'todos') {
      commonWhere.push('r.`Cliente a Facturar` = ?');
      commonParams.push(clienteAFacturar);
    }
    if (q && q.trim()) {
      const qLike = `%${q.trim()}%`;
      commonWhere.push(`(
        s.IdServicio LIKE ? 
        OR s.IdRecibo LIKE ? 
        OR r.\`Consecutivo Recibo\` LIKE ?
        OR s.Proveedor LIKE ? 
        OR r.\`Cliente a Facturar\` LIKE ?
        OR CAST(r.Nit AS CHAR) LIKE ?
        OR s.Auxiliares LIKE ?
        OR s.Origen LIKE ?
        OR s.Destino LIKE ?
      )`);
      for (let i = 0; i < 9; i++) commonParams.push(qLike);
    }
    // Color (Estado): aplica a todas las agrupaciones
    const filtroEstado = sqlEstadoServicio(req.query.estado, commonParams);
    if (filtroEstado) commonWhere.push(filtroEstado);

    const { vBaseSql, totalPagoSql } = sqlValoresServicio(await getImpuestos());

    // 1. Agrupación Forma De Pago (no filtra por formaDePago pero sí por quincena si existe)
    const fpWhere = [...commonWhere];
    const fpParams = [...commonParams];
    if (rangosQ) {
      fpWhere.push(sqlRangosFecha('s.`Hora Inicio`', rangosQ, fpParams));
    }
    const diaFp = sqlFiltroDia('s.`Hora Inicio`', dia, fpParams);
    if (diaFp) fpWhere.push(diaFp);
    const whereSqlFP = fpWhere.length ? `WHERE ${fpWhere.join(' AND ')}` : '';
    const q_fpRows = pool.query(`
      SELECT 
        s.\`Forma De Pago\` as formaDePago,
        COUNT(*) as totalCount,
        ROUND(SUM(${vBaseSql})) as sumValorBase,
        ROUND(SUM(${totalPagoSql})) as sumTotalPago
      FROM Dynamic_Servicios s
      LEFT JOIN Dynamic_Recibos r ON s.IdRecibo = r.IdRecibo
      LEFT JOIN Maestro_Operaciones mo ON r.\`Operación\` = mo.OPERACIÓN
      ${whereSqlFP}
      GROUP BY s.\`Forma De Pago\`
    `, fpParams);

    // 2. Agrupaciones para los demás filtros (SÍ incluye formaDePago y quincena)
    const dropdownWhere = [...commonWhere];
    const dropdownParams = [...commonParams];
    if (rangosQ) {
      dropdownWhere.push(sqlRangosFecha('s.`Hora Inicio`', rangosQ, dropdownParams));
    }
    const diaDropdown = sqlFiltroDia('s.`Hora Inicio`', dia, dropdownParams);
    if (diaDropdown) dropdownWhere.push(diaDropdown);
    if (typeof formaDePago !== 'undefined' && formaDePago !== '' && formaDePago !== 'todas') {
      dropdownWhere.push('s.`Forma De Pago` = ?');
      dropdownParams.push(parseInt(formaDePago, 10));
    }
    const whereSqlDropdowns = dropdownWhere.length ? `WHERE ${dropdownWhere.join(' AND ')}` : '';

    // Agrupación Regionales & Operaciones
    const q_opsRows = pool.query(`
      SELECT 
        COALESCE(mo.REGIONAL, 'SIN REGIONAL') as regional,
        r.\`Operación\` as operacion,
        COUNT(*) as totalCount,
        ROUND(SUM(${vBaseSql})) as sumValorBase,
        ROUND(SUM(${totalPagoSql})) as sumTotalPago
      FROM Dynamic_Servicios s
      LEFT JOIN Dynamic_Recibos r ON s.IdRecibo = r.IdRecibo
      LEFT JOIN Maestro_Operaciones mo ON r.\`Operación\` = mo.OPERACIÓN
      ${whereSqlDropdowns}
      GROUP BY mo.REGIONAL, r.\`Operación\`
    `, dropdownParams);

    // Agrupación Meses & Quincenas (NO debe filtrar por mf.Quincena para mostrar todas las quincenas)
    const fechasWhere = [...commonWhere];
    const fechasParams = [...commonParams];
    if (typeof formaDePago !== 'undefined' && formaDePago !== '' && formaDePago !== 'todas') {
      fechasWhere.push('s.`Forma De Pago` = ?');
      fechasParams.push(parseInt(formaDePago, 10));
    }
    const whereSqlFechas = fechasWhere.length ? `WHERE ${fechasWhere.join(' AND ')}` : '';

    // Se agrupa primero por día (pocas filas) y luego se cruza con Maestro_Fechas: evita una
    // búsqueda en Maestro_Fechas por cada servicio del año.
    const q_fechasRows = pool.query(`
      SELECT
        MONTH(t.dia) as mes,
        mf.Quincena as quincena,
        CAST(SUM(t.totalCount) AS UNSIGNED) as totalCount,
        ROUND(SUM(t.sumValorBase)) as sumValorBase,
        ROUND(SUM(t.sumTotalPago)) as sumTotalPago
      FROM (
        SELECT
          DATE(s.\`Hora Inicio\`) as dia,
          COUNT(*) as totalCount,
          SUM(${vBaseSql}) as sumValorBase,
          SUM(${totalPagoSql}) as sumTotalPago
        FROM Dynamic_Servicios s
        LEFT JOIN Dynamic_Recibos r ON s.IdRecibo = r.IdRecibo
        LEFT JOIN Maestro_Operaciones mo ON r.\`Operación\` = mo.OPERACIÓN
        ${whereSqlFechas}
        GROUP BY DATE(s.\`Hora Inicio\`)
      ) t
      LEFT JOIN Maestro_Fechas mf ON mf.Fecha = t.dia
      GROUP BY MONTH(t.dia), mf.Quincena
    `, fechasParams);

    // Días de la quincena escogida (filtro Día): todos los filtros menos el propio Día
    const diasWhere = [...fechasWhere];
    const diasParams = [...fechasParams];
    if (rangosQ) diasWhere.push(sqlRangosFecha('s.`Hora Inicio`', rangosQ, diasParams));
    const q_diasRows = rangosQ ? pool.query(`
      SELECT DATE_FORMAT(t.dia, '%Y-%m-%d') as dia, t.totalCount, ROUND(t.sumValorBase) as sumValorBase, ROUND(t.sumTotalPago) as sumTotalPago
      FROM (
        SELECT
          DATE(s.\`Hora Inicio\`) as dia,
          COUNT(*) as totalCount,
          SUM(${vBaseSql}) as sumValorBase,
          SUM(${totalPagoSql}) as sumTotalPago
        FROM Dynamic_Servicios s
        LEFT JOIN Dynamic_Recibos r ON s.IdRecibo = r.IdRecibo
        LEFT JOIN Maestro_Operaciones mo ON r.\`Operación\` = mo.OPERACIÓN
        WHERE ${diasWhere.join(' AND ')}
        GROUP BY DATE(s.\`Hora Inicio\`)
      ) t
      ORDER BY t.dia
    `, diasParams) : Promise.resolve([[]]);

    // Clientes a Facturar (orden ascendente)
    const q_cliRows = pool.query(`
      SELECT 
        r.\`Cliente a Facturar\` as cliente,
        COUNT(*) as totalCount,
        ROUND(SUM(${vBaseSql})) as sumValorBase,
        ROUND(SUM(${totalPagoSql})) as sumTotalPago
      FROM Dynamic_Servicios s
      LEFT JOIN Dynamic_Recibos r ON s.IdRecibo = r.IdRecibo
      LEFT JOIN Maestro_Operaciones mo ON r.\`Operación\` = mo.OPERACIÓN
      ${whereSqlDropdowns} AND r.\`Cliente a Facturar\` IS NOT NULL AND r.\`Cliente a Facturar\` != ''
      GROUP BY r.\`Cliente a Facturar\`
      ORDER BY r.\`Cliente a Facturar\` ASC
    `, dropdownParams);

    // Usuarios
    const q_userRows = pool.query(`
      SELECT 
        s.Usuario as usuario,
        COUNT(*) as totalCount,
        ROUND(SUM(${vBaseSql})) as sumValorBase,
        ROUND(SUM(${totalPagoSql})) as sumTotalPago
      FROM Dynamic_Servicios s
      LEFT JOIN Dynamic_Recibos r ON s.IdRecibo = r.IdRecibo
      LEFT JOIN Maestro_Operaciones mo ON r.\`Operación\` = mo.OPERACIÓN
      ${whereSqlDropdowns} AND s.Usuario IS NOT NULL AND s.Usuario != ''
      GROUP BY s.Usuario
      ORDER BY totalCount DESC
      LIMIT 100
    `, dropdownParams);

    // Áreas (nombre de Config_Area)
    const q_areaRows = pool.query(`
      SELECT
        ar.AREA as area,
        COUNT(*) as totalCount,
        ROUND(SUM(${vBaseSql})) as sumValorBase,
        ROUND(SUM(${totalPagoSql})) as sumTotalPago
      FROM Dynamic_Servicios s
      LEFT JOIN Dynamic_Recibos r ON s.IdRecibo = r.IdRecibo
      LEFT JOIN Maestro_Operaciones mo ON r.\`Operación\` = mo.OPERACIÓN
      JOIN Config_Area ar ON s.Area = ar.ID
      ${whereSqlDropdowns} AND ar.AREA IS NOT NULL AND ar.AREA != ''
      GROUP BY ar.AREA
      ORDER BY ar.AREA ASC
    `, dropdownParams);

    // Bodegas (valores únicos de Etapa): solo con una operación de 'Operaciones con filtro Bodega en Servicios'
    const q_bodegaRows = operacionConBodega(operacion, opsFiltroBodega) ? pool.query(`
      SELECT
        s.Etapa as bodega,
        COUNT(*) as totalCount,
        ROUND(SUM(${vBaseSql})) as sumValorBase,
        ROUND(SUM(${totalPagoSql})) as sumTotalPago
      FROM Dynamic_Servicios s
      LEFT JOIN Dynamic_Recibos r ON s.IdRecibo = r.IdRecibo
      LEFT JOIN Maestro_Operaciones mo ON r.\`Operación\` = mo.OPERACIÓN
      ${whereSqlDropdowns} AND s.Etapa IS NOT NULL AND s.Etapa != ''
      GROUP BY s.Etapa
      ORDER BY s.Etapa ASC
    `, dropdownParams) : Promise.resolve([[]]);

    // Las agrupaciones se consultan en paralelo
    const [[fpRows], [opsRows], [fechasRows], [cliRows], [userRows], [diasRows], [areaRows], [bodegaRows]] = await Promise.all([
      q_fpRows, q_opsRows, q_fechasRows, q_cliRows, q_userRows, q_diasRows, q_areaRows, q_bodegaRows
    ]);

    res.json({
      formasDePago: fpRows,
      regionalesOps: opsRows,
      fechas: fechasRows,
      dias: diasRows,
      clientes: cliRows,
      usuarios: userRows,
      areas: areaRows,
      bodegas: bodegaRows
    });
  } catch (err) {
    console.error('[facturacion] GET /api/servicios/metricas:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// ── CARGA MASIVA DE SERVICIOS (Editor de Grid — Reemplazo de Plano Servicios V7)
// ══════════════════════════════════════════════════════════════════════════════

function normalizarClaveCatalogo(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
}

function limpiarValorPlano(val) {
  if (val === null || val === undefined) return '';
  const s = String(val).trim();
  if (s === '' || s === '0' || s.toUpperCase() === 'NULL') return '';
  return s;
}

function parseNumeroPlano(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) && val !== 0 ? val : null;
  let s = String(val).replace(/\$/g, '').replace(/\s+/g, '').trim();
  if (!s || s === '0') return null;
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma > -1 && lastDot > -1) {
    if (lastComma > lastDot) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (lastComma > -1) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (lastDot > -1) {
    const parts = s.split('.');
    if (parts.length > 2) {
      s = parts.join('');
    }
  }
  const num = parseFloat(s);
  if (!Number.isFinite(num) || num === 0) return null;
  return Math.round(num * 1000) / 1000;
}

// Convierte una fecha ("YYYY-MM-DD", "DD/MM/YYYY", "DD-MM-YYYY", con o sin hora) a "YYYY-MM-DD HH:MM:SS"
function parseFechaHoraPlano(rawValue, fallbackDateStr = null) {
  const s = limpiarValorPlano(rawValue);
  if (!s) return null;

  // Caso solo hora ("08:30", "8:30:00", "14:00") combinada con la fecha base
  const onlyTimeMatch = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([ap]\.?\s*m\.?))?$/i);
  if (onlyTimeMatch && fallbackDateStr) {
    const baseDate = fallbackDateStr.split(' ')[0];
    let hh = parseInt(onlyTimeMatch[1], 10);
    const mm = parseInt(onlyTimeMatch[2], 10);
    const ss = parseInt(onlyTimeMatch[3] || '0', 10);
    const ampm = (onlyTimeMatch[4] || '').toLowerCase().replace(/\./g, '').trim();
    if (ampm === 'pm' && hh < 12) hh += 12;
    if (ampm === 'am' && hh === 12) hh = 0;
    const pad = n => String(n).padStart(2, '0');
    return `${baseDate} ${pad(hh)}:${pad(mm)}:${pad(ss)}`;
  }

  // Reemplazar T de datetime-local
  const norm = s.replace('T', ' ').trim();

  // Formato YYYY-MM-DD [HH:MM[:SS]]
  const isoMatch = norm.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([ap]\.?\s*m\.?))?)?$/i);
  if (isoMatch) {
    const y = isoMatch[1];
    const mo = String(isoMatch[2]).padStart(2, '0');
    const d = String(isoMatch[3]).padStart(2, '0');
    let hh = parseInt(isoMatch[4] || '0', 10);
    const mm = String(isoMatch[5] || '00').padStart(2, '0');
    const ss = String(isoMatch[6] || '00').padStart(2, '0');
    const ampm = (isoMatch[7] || '').toLowerCase().replace(/\./g, '').trim();
    if (ampm === 'pm' && hh < 12) hh += 12;
    if (ampm === 'am' && hh === 12) hh = 0;
    return `${y}-${mo}-${d} ${String(hh).padStart(2, '0')}:${mm}:${ss}`;
  }

  // Formato DD/MM/YYYY o DD-MM-YYYY [HH:MM[:SS]]
  const dmyMatch = norm.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([ap]\.?\s*m\.?))?)?$/i);
  if (dmyMatch) {
    const d = String(dmyMatch[1]).padStart(2, '0');
    const mo = String(dmyMatch[2]).padStart(2, '0');
    const y = dmyMatch[3];
    let hh = parseInt(dmyMatch[4] || '0', 10);
    const mm = String(dmyMatch[5] || '00').padStart(2, '0');
    const ss = String(dmyMatch[6] || '00').padStart(2, '0');
    const ampm = (dmyMatch[7] || '').toLowerCase().replace(/\./g, '').trim();
    if (ampm === 'pm' && hh < 12) hh += 12;
    if (ampm === 'am' && hh === 12) hh = 0;
    return `${y}-${mo}-${d} ${String(hh).padStart(2, '0')}:${mm}:${ss}`;
  }

  return null;
}

// Caché en memoria (TTL 5 min) de los catálogos pequeños para Carga Masiva
// (Operaciones, Áreas, Actividades, Vehículos, Unidades, Duraciones, Clientes Crédito).
// Maestro_Transportadora (~10.800 filas), Maestro_Proveedor (~7.300) y Maestro_Placas (~57.000)
// NO se descargan completos al navegador para no bloquear la UI; se validan por lote con índice.
let cachedMasivoLookupsBase = null;
let lastMasivoLookupsFetch = 0;

async function getMasivoLookupsBase() {
  const now = Date.now();
  if (cachedMasivoLookupsBase && (now - lastMasivoLookupsFetch < 300000)) {
    return cachedMasivoLookupsBase;
  }
  const [
    [opRows],
    [areaRows],
    [actRows],
    [vehRows],
    [uniRows],
    [durRows],
    [cliCredRows],
    [transpInitRows],
    [provInitRows],
    [placasInitRows]
  ] = await Promise.all([
    pool.query(
      "SELECT `OPERACIÓN` as operacion, REGIONAL as regional, ZONA as zona, `C.C.` as cc, `CODIGO CO SIESA` as codigoSiesa FROM Maestro_Operaciones WHERE REGIONAL != 'INACTIVO' ORDER BY `OPERACIÓN` ASC"
    ),
    pool.query(
      "SELECT ID as id, AREA as area, `OPERACIÓN` as operacion, OPERATIVO as operativo, ADMINISTRATIVO as administrativo FROM Config_Area ORDER BY `OPERACIÓN` ASC, AREA ASC"
    ),
    pool.query(
      "SELECT ID as id, Actividad as actividad, `Operación` as operacion, Unidad_Defecto as unidadDefecto FROM Config_Actividad ORDER BY `Operación` ASC, Actividad ASC"
    ),
    pool.query('SELECT Vehiculo as vehiculo FROM Config_Vehiculo ORDER BY Vehiculo ASC'),
    pool.query('SELECT Unidad as unidad FROM Config_Unidad ORDER BY Unidad ASC'),
    pool.query('SELECT `Duración` as duracion, CAST(Tiempo AS CHAR) as tiempo FROM `Config_Duración` ORDER BY Tiempo ASC'),
    pool.query('SELECT ID as id, Bloqueo as bloqueo, `Cliente a Facturar` as clienteAFacturar, Nit as nit, Nombre as nombre FROM Maestro_Clientes_Credito ORDER BY `Cliente a Facturar` ASC'),
    pool.query("SELECT ID as id, Transportadora as transportadora FROM Maestro_Transportadora WHERE Transportadora IS NOT NULL AND Transportadora <> '' ORDER BY Transportadora ASC LIMIT 50"),
    pool.query("SELECT ID as id, Proveedor as proveedor FROM Maestro_Proveedor WHERE Proveedor IS NOT NULL AND Proveedor <> '' ORDER BY Proveedor ASC LIMIT 50"),
    pool.query("SELECT ID as id, Placa as placa, `Tipo Cliente` as tipoCliente, `Cliente Credito` as clienteCredito, Nit as nit FROM Maestro_Placas WHERE Placa IS NOT NULL AND Placa <> '' ORDER BY `Fecha Registro` DESC LIMIT 50")
  ]);

  cachedMasivoLookupsBase = {
    opRows,
    areaRows,
    actRows,
    vehiculos: vehRows.map(r => r.vehiculo).filter(Boolean),
    unidades: uniRows.map(r => r.unidad).filter(Boolean),
    durRows,
    cliCredRows,
    transportadorasIniciales: transpInitRows,
    proveedoresIniciales: provInitRows,
    placasIniciales: placasInitRows
  };
  lastMasivoLookupsFetch = now;
  return cachedMasivoLookupsBase;
}

// Obtiene los Recibos que están en Amarillo o Pendiente (es decir, donde aún no todos sus
// servicios están en Verde: tienen al menos 1 servicio en Yellow/Red/NULL o tienen 0 servicios).
async function obtenerRecibosPendientesMasivo(acceso) {
  const [rNoVerdes, rSinServ] = await Promise.all([
    pool.query("SELECT DISTINCT IdRecibo FROM Dynamic_Servicios WHERE Estado IN ('Yellow', 'Red', 'Blue') OR Estado IS NULL").then(([r]) => r),
    pool.query("SELECT dr.IdRecibo FROM Dynamic_Recibos dr LEFT JOIN Dynamic_Servicios ds ON ds.IdRecibo = dr.IdRecibo WHERE ds.IdServicio IS NULL AND dr.`Consecutivo Recibo` IS NOT NULL").then(([r]) => r)
  ]);

  const setNoVerdes = new Set(rNoVerdes.map(x => x.IdRecibo).filter(Boolean));
  const setSinServ = new Set(rSinServ.map(x => x.IdRecibo).filter(Boolean));
  const ids = [...new Set([...setNoVerdes, ...setSinServ])];
  if (!ids.length) return [];

  const whereParts = ["IdRecibo IN (?)", "`Consecutivo Recibo` IS NOT NULL", "`Consecutivo Recibo` <> ''"];
  const params = [ids];

  if (!acceso.sinFiltro) {
    const ops = acceso.operacionesFiltro || [];
    if (!ops.length) return [];
    whereParts.push("`Operación` IN (?)");
    params.push(ops);
  }

  const [rows] = await pool.query(
    `SELECT IdRecibo as idRecibo, \`Consecutivo Recibo\` as consecutivo,
            \`Operación\` as operacion, Modalidad as modalidad,
            \`Cliente a Facturar\` as clienteAFacturar, Nit as nit,
            Telefono as telefono, Email as email
     FROM Dynamic_Recibos
     WHERE ${whereParts.join(' AND ')}
     ORDER BY Fecha DESC`,
    params
  );

  return rows.map(r => ({
    idRecibo: r.idRecibo,
    consecutivo: String(r.consecutivo || '').trim(),
    operacion: r.operacion || '',
    modalidad: (r.modalidad || '').toUpperCase(),
    clienteAFacturar: r.clienteAFacturar || '',
    nit: r.nit || null,
    telefono: r.telefono != null ? String(r.telefono).trim() : '',
    email: r.email ? String(r.email).trim() : '',
    estado: setSinServ.has(r.idRecibo) ? 'Red' : 'Yellow',
    todosEnVerde: false
  }));
}

// ── Auxiliares de la carga masiva ─────────────────────────────────────────────
// Trabajadores activos (Maestro_Segmentación) de las operaciones dadas:
// Map(operación normalizada -> [Trabajador, ...]). Trabajador = "Cédula ** NOMBRES".
async function auxiliaresActivosPorOperacion(operaciones) {
  const ops = [...new Set((operaciones || []).map(o => String(o || '').trim()).filter(Boolean))];
  const mapa = new Map();
  if (!ops.length) return mapa;
  const [rows] = await pool.query(
    "SELECT DISTINCT `Operación` AS operacion, Trabajador AS trabajador FROM `Maestro_Segmentación` WHERE Estado = 'Activo' AND `Operación` IN (?) AND Trabajador IS NOT NULL",
    [ops]
  );
  rows.forEach(r => {
    const k = normalizarClaveCatalogo(r.operacion);
    if (!mapa.has(k)) mapa.set(k, []);
    mapa.get(k).push(String(r.trabajador).trim());
  });
  return mapa;
}

// Celda Auxiliares separada por comas: cada valor puede ser el Trabajador completo
// ("1090505155 ** JUAN PEREZ") o solo la cédula. Devuelve { lista, noEncontrados }.
function resolverAuxiliaresCelda(texto, trabajadoresOp) {
  const valores = String(texto || '').split(',').map(v => v.trim()).filter(Boolean);
  const porNombre = new Map();
  const porCedula = new Map();
  (trabajadoresOp || []).forEach(t => {
    porNombre.set(normalizarClaveCatalogo(t), t);
    const ced = String(t.split('**')[0] || '').replace(/[^0-9]/g, '');
    if (ced) porCedula.set(ced, t);
  });
  const lista = [];
  const noEncontrados = [];
  valores.forEach(v => {
    const soloDigitos = /^[\d.\s]+$/.test(v) ? v.replace(/[^0-9]/g, '') : '';
    const t = porNombre.get(normalizarClaveCatalogo(v)) || (soloDigitos ? porCedula.get(soloDigitos) : null);
    if (!t) noEncontrados.push(v);
    else if (!lista.includes(t)) lista.push(t);
  });
  return { lista, noEncontrados };
}

// ── GET /api/servicios/masivo-lookups ─────────────────────────────────────────
router.get('/api/servicios/masivo-lookups', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoFacturacion(usuario, 'Servicios')
                || await computarAccesoFacturacion(usuario, 'Recibos');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const cfg = await obtenerConfigServiciosMasivo(acceso.rol);
    if (!cfg.puedeCargaMasiva) {
      return res.status(403).json({ error: 'Su rol no tiene permiso para usar la Carga Masiva de Servicios.' });
    }

    const [base, impuestos, recibosPendientes] = await Promise.all([
      getMasivoLookupsBase(),
      getImpuestos(),
      obtenerRecibosPendientesMasivo(acceso)
    ]);

    const operacionesPermitidas = acceso.sinFiltro
      ? base.opRows
      : base.opRows.filter(r => (acceso.operacionesFiltro || []).includes(r.operacion));

    res.json({
      usuarioRegistro: acceso.usuarioId || usuario,
      limites: cfg.limites,
      operaciones: operacionesPermitidas,
      areas: base.areaRows,
      actividades: base.actRows,
      vehiculos: base.vehiculos,
      unidades: base.unidades,
      duraciones: base.durRows,
      clientesCredito: base.cliCredRows,
      transportadorasIniciales: base.transportadorasIniciales || [],
      proveedoresIniciales: base.proveedoresIniciales || [],
      placasIniciales: base.placasIniciales || [],
      recibosPendientes,
      impuestos: {
        iva: impuestos.iva,
        reteFuente: impuestos.reteFuente,
        reteIva: impuestos.reteIva,
        reteFuenteValorBase: impuestos.reteFuenteValorBase,
        reteIvaValorBase: impuestos.reteIvaValorBase,
        reteIcaMap: impuestos.reteIcaMap,
        reteIcaValorBaseMap: impuestos.reteIcaValorBaseMap
      }
    });
  } catch (err) {
    console.error('[facturacion] GET /api/servicios/masivo-lookups:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/servicios/masivo-validar-lote ───────────────────────────────────
// Resuelve en lote (usando los índices de cada tabla) NITs (Maestro_Clientes),
// Placas (Maestro_Placas), Consecutivos Recibo (Dynamic_Recibos + estado de servicios),
// Transportadoras (Maestro_Transportadora) y Proveedores (Maestro_Proveedor).
router.post('/api/servicios/masivo-validar-lote', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoFacturacion(usuario, 'Servicios')
                || await computarAccesoFacturacion(usuario, 'Recibos');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const cfg = await obtenerConfigServiciosMasivo(acceso.rol);
    if (!cfg.puedeCargaMasiva) {
      return res.status(403).json({ error: 'Su rol no tiene permiso para usar la Carga Masiva de Servicios.' });
    }

    const body = req.body || {};
    const rawNits = Array.isArray(body.nits) ? body.nits : [];
    const rawPlacas = Array.isArray(body.placas) ? body.placas : [];
    const rawConsecutivos = Array.isArray(body.consecutivos) ? body.consecutivos : [];
    const rawTransportadoras = Array.isArray(body.transportadoras) ? body.transportadoras : [];
    const rawProveedores = Array.isArray(body.proveedores) ? body.proveedores : [];

    const nitsLimpios = [...new Set(
      rawNits
        .map(n => parseInt(String(n || '').replace(/[^0-9]/g, ''), 10))
        .filter(n => Number.isFinite(n) && n > 0)
    )].slice(0, 500);

    const placasLimpias = [...new Set(
      rawPlacas
        .map(p => limpiarPlaca(p))
        .filter(Boolean)
    )].slice(0, 500);

    const consecutivosLimpios = [...new Set(
      rawConsecutivos
        .map(c => String(c || '').trim())
        .filter(Boolean)
    )].slice(0, 500);

    const transportadorasLimpias = [...new Set(
      rawTransportadoras
        .map(t => String(t || '').trim())
        .filter(Boolean)
    )].slice(0, 500);

    const proveedoresLimpios = [...new Set(
      rawProveedores
        .map(p => String(p || '').trim().toUpperCase())
        .filter(Boolean)
    )].slice(0, 500);

    // Operaciones de las filas con Auxiliares: se devuelven sus trabajadores activos
    const opsAuxiliares = (Array.isArray(body.auxiliaresOperaciones) ? body.auxiliaresOperaciones : [])
      .map(o => String(o || '').trim())
      .filter(o => o && (acceso.sinFiltro || (acceso.operacionesFiltro || []).includes(o)))
      .slice(0, 100);
    const auxMapa = await auxiliaresActivosPorOperacion(opsAuxiliares);
    const auxiliaresPorOperacion = {};
    opsAuxiliares.forEach(o => { auxiliaresPorOperacion[o] = auxMapa.get(normalizarClaveCatalogo(o)) || []; });

    const [clientesRows, placasRows, recibosRows, transpRows, provRows] = await Promise.all([
      nitsLimpios.length
        ? pool.query(
            `SELECT \`Código\` as codigo, \`Razón social\` as razonSocial, Telefono as telefono,
                    \`Correo F.E.\` as correoFE, RTSERVIC as rtservic, RTIVA as rtiva, RTICA as rtica
             FROM Maestro_Clientes
             WHERE \`Código\` IN (?)`,
            [nitsLimpios]
          ).then(([r]) => r)
        : Promise.resolve([]),
      placasLimpias.length
        ? pool.query(
            `SELECT ID as id, Placa as placa, \`Tipo Cliente\` as tipoCliente,
                    \`Cliente Credito\` as clienteCredito, Nit as nit
             FROM Maestro_Placas
             WHERE Placa IN (?)`,
            [placasLimpias]
          ).then(([r]) => r)
        : Promise.resolve([]),
      consecutivosLimpios.length
        ? pool.query(
            `SELECT dr.IdRecibo as idRecibo, dr.\`Consecutivo Recibo\` as consecutivo,
                    dr.\`Operación\` as operacion, dr.\`Cliente a Facturar\` as clienteAFacturar,
                    dr.Modalidad as modalidad, dr.Nit as nit, dr.Telefono as telefono, dr.Email as email,
                    COUNT(ds.IdServicio) as totalServicios,
                    SUM(CASE WHEN ds.Estado = 'Green' THEN 1 ELSE 0 END) as serviciosVerdes,
                    SUM(CASE WHEN ds.Estado IN ('Yellow', 'Blue') THEN 1 ELSE 0 END) as serviciosAmarillos,
                    SUM(CASE WHEN ds.Estado = 'Blue' THEN 1 ELSE 0 END) as serviciosAzules
             FROM Dynamic_Recibos dr
             LEFT JOIN Dynamic_Servicios ds ON ds.IdRecibo = dr.IdRecibo
             WHERE dr.\`Consecutivo Recibo\` IN (?)
             GROUP BY dr.IdRecibo`,
            [consecutivosLimpios]
          ).then(([r]) => r)
        : Promise.resolve([]),
      transportadorasLimpias.length
        ? pool.query(
            `SELECT ID as id, Transportadora as transportadora
             FROM Maestro_Transportadora
             WHERE Transportadora IN (?)`,
            [transportadorasLimpias]
          ).then(([r]) => r)
        : Promise.resolve([]),
      proveedoresLimpios.length
        ? pool.query(
            `SELECT ID as id, Proveedor as proveedor
             FROM Maestro_Proveedor
             WHERE Proveedor IN (?)`,
            [proveedoresLimpios]
          ).then(([r]) => r)
        : Promise.resolve([])
    ]);

    const clientesPorNit = {};
    clientesRows.forEach(c => {
      clientesPorNit[String(c.codigo)] = {
        codigo: c.codigo,
        razonSocial: (c.razonSocial || '').trim(),
        telefono: c.telefono ? String(c.telefono).trim() : '',
        correoFE: (c.correoFE || '').trim(),
        rtservic: c.rtservic || '',
        rtiva: c.rtiva || '',
        rtica: c.rtica || ''
      };
    });

    const placasPorNombre = {};
    placasRows.forEach(p => {
      const key = String(p.placa || '').trim().toUpperCase();
      if (key && !placasPorNombre[key]) {
        placasPorNombre[key] = {
          id: p.id,
          placa: key,
          tipoCliente: p.tipoCliente || '',
          clienteCredito: p.clienteCredito || '',
          nit: p.nit || null
        };
      }
    });

    const recibosPorConsecutivo = {};
    recibosRows.forEach(r => {
      const key = String(r.consecutivo || '').trim();
      if (key && !recibosPorConsecutivo[key]) {
        const verdesS = Number(r.serviciosVerdes) || 0;
        const amarillosS = Number(r.serviciosAmarillos) || 0;
        // Recibo en verde: ningún servicio en amarillo y alguno en verde (los rojos/anulados no cuentan).
        // Bloquea agregar servicios solo en RECAUDO: un recibo de CREDITO admite más aunque esté en verde
        const todosEnVerde = verdesS > 0 && amarillosS === 0 && (r.modalidad || '').toUpperCase() !== 'CREDITO';
        recibosPorConsecutivo[key] = {
          idRecibo: r.idRecibo,
          consecutivo: key,
          operacion: r.operacion || '',
          clienteAFacturar: r.clienteAFacturar || '',
          modalidad: (r.modalidad || '').toUpperCase(),
          nit: r.nit || null,
          telefono: r.telefono != null ? String(r.telefono).trim() : '',
          email: r.email ? String(r.email).trim() : '',
          estado: todosEnVerde ? 'Green' : (Number(r.serviciosAzules) > 0 ? 'Blue' : (amarillosS > 0 ? 'Yellow' : 'Red')),
          todosEnVerde
        };
      }
    });

    const transportadorasPorNombre = {};
    transpRows.forEach(t => {
      const key = normalizarClaveCatalogo(t.transportadora);
      if (key && !transportadorasPorNombre[key]) {
        transportadorasPorNombre[key] = {
          id: t.id,
          transportadora: String(t.transportadora || '').trim()
        };
      }
    });

    const proveedoresPorNombre = {};
    provRows.forEach(p => {
      const key = normalizarClaveCatalogo(p.proveedor);
      if (key && !proveedoresPorNombre[key]) {
        proveedoresPorNombre[key] = {
          id: p.id,
          proveedor: String(p.proveedor || '').trim().toUpperCase()
        };
      }
    });

    res.json({
      clientesPorNit,
      placasPorNombre,
      recibosPorConsecutivo,
      transportadorasPorNombre,
      proveedoresPorNombre,
      auxiliaresPorOperacion
    });
  } catch (err) {
    console.error('[facturacion] POST /api/servicios/masivo-validar-lote:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/servicios/guardar-masivo ────────────────────────────────────────
// Ejecuta en una única transacción MySQL el flujo completo de los 5 planos:
// 1) Maestro_Transportadora -> 2) Maestro_Proveedor -> 3) Maestro_Placas
// -> 4) Dynamic_Recibos -> 5) Dynamic_Servicios.
router.post('/api/servicios/guardar-masivo', async (req, res) => {
  let conn = null;
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoFacturacion(usuario, 'Servicios')
                || await computarAccesoFacturacion(usuario, 'Recibos');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const cfg = await obtenerConfigServiciosMasivo(acceso.rol);
    if (!cfg.puedeCargaMasiva) {
      return res.status(403).json({ error: 'Su rol no tiene permiso para usar la Carga Masiva de Servicios.' });
    }
    const topeValorBase = await obtenerTopeValorBaseServicio();

    const filasRaw = Array.isArray(req.body && req.body.filas) ? req.body.filas : [];
    const filasActivas = filasRaw.filter(f => {
      if (!f || typeof f !== 'object') return false;
      return Boolean(
        limpiarValorPlano(f.reciboNuevo) ||
        limpiarValorPlano(f.consecutivoRecibo) ||
        limpiarValorPlano(f.operacion) ||
        limpiarValorPlano(f.actividad) ||
        limpiarValorPlano(f.placa) ||
        limpiarValorPlano(f.cantidad) ||
        limpiarValorPlano(f.valorUnitario)
      );
    });

    if (!filasActivas.length) {
      return res.status(400).json({ error: 'No hay filas con datos para importar.' });
    }

    if (filasActivas.length > cfg.limites.servicios) {
      return res.status(400).json({
        error: `La carga tiene ${filasActivas.length} servicios y supera el límite máximo permitido (${cfg.limites.servicios}).`
      });
    }

    const [base, impuestos] = await Promise.all([
      getMasivoLookupsBase(),
      getImpuestos()
    ]);
    const { opRows, areaRows, actRows, durRows, cliCredRows } = base;

    const opMap = new Map();
    opRows.forEach(r => {
      opMap.set(normalizarClaveCatalogo(r.operacion), {
        operacion: r.operacion,
        zona: r.zona ? String(r.zona).trim() : null,
        cc: r.cc ? String(r.cc).trim() : null,
        codigoSiesa: r.codigoSiesa != null ? String(r.codigoSiesa).trim() : ''
      });
    });

    const cliCredMap = new Map();
    cliCredRows.forEach(r => {
      cliCredMap.set(normalizarClaveCatalogo(r.clienteAFacturar), {
        clienteAFacturar: r.clienteAFacturar,
        nit: r.nit ? parseInt(r.nit, 10) : null
      });
    });

    const duracionPorTiempo = new Map();
    durRows.forEach(r => {
      if (r.tiempo) {
        const t = String(r.tiempo).trim();
        duracionPorTiempo.set(t, r.duracion);
        if (t.length === 8 && t.startsWith('0')) {
          duracionPorTiempo.set(t.slice(1), r.duracion);
        }
      }
    });

    // Recolectar solo los valores usados en este lote para consultarlos por índice
    const nitsParaBuscar = new Set();
    const placasParaBuscar = new Set();
    const transpParaBuscar = new Set();
    const provParaBuscar = new Set();
    const consecutivosParaBuscar = new Set();

    filasActivas.forEach(f => {
      const nitStr = limpiarValorPlano(f.nit).replace(/[^0-9]/g, '');
      if (nitStr) {
        const n = parseInt(nitStr, 10);
        if (Number.isFinite(n) && n > 0) nitsParaBuscar.add(n);
      }
      const pl = limpiarPlaca(limpiarValorPlano(f.placa));
      if (pl) placasParaBuscar.add(pl);
      const tr = limpiarValorPlano(f.transportadora);
      if (tr) transpParaBuscar.add(tr);
      const pr = limpiarValorPlano(f.proveedor).toUpperCase();
      if (pr) provParaBuscar.add(pr);
      const cons = limpiarValorPlano(f.consecutivoRecibo);
      if (cons) consecutivosParaBuscar.add(cons);
    });

    const [clientesRows, placasExistRows, transpRows, provRows, recibosExistRows] = await Promise.all([
      nitsParaBuscar.size
        ? pool.query(
            'SELECT `Código` as codigo, `Razón social` as razonSocial, Telefono as telefono, `Correo F.E.` as correoFE, RTSERVIC as rtservic, RTIVA as rtiva, RTICA as rtica FROM Maestro_Clientes WHERE `Código` IN (?)',
            [[...nitsParaBuscar]]
          ).then(([r]) => r)
        : Promise.resolve([]),
      placasParaBuscar.size
        ? pool.query(
            'SELECT ID as id, Placa as placa FROM Maestro_Placas WHERE Placa IN (?)',
            [[...placasParaBuscar]]
          ).then(([r]) => r)
        : Promise.resolve([]),
      transpParaBuscar.size
        ? pool.query(
            'SELECT ID as id, Transportadora as transportadora FROM Maestro_Transportadora WHERE Transportadora IN (?)',
            [[...transpParaBuscar]]
          ).then(([r]) => r)
        : Promise.resolve([]),
      provParaBuscar.size
        ? pool.query(
            'SELECT ID as id, Proveedor as proveedor FROM Maestro_Proveedor WHERE Proveedor IN (?)',
            [[...provParaBuscar]]
          ).then(([r]) => r)
        : Promise.resolve([]),
      consecutivosParaBuscar.size
        ? pool.query(
            `SELECT dr.IdRecibo as idRecibo, dr.\`Consecutivo Recibo\` as consecutivo,
                    dr.\`Operación\` as operacion, dr.\`Cliente a Facturar\` as clienteAFacturar,
                    dr.Modalidad as modalidad, dr.Nit as nit,
                    COUNT(ds.IdServicio) as totalServicios,
                    SUM(CASE WHEN ds.Estado = 'Green' THEN 1 ELSE 0 END) as serviciosVerdes,
                    SUM(CASE WHEN ds.Estado IN ('Yellow', 'Blue') THEN 1 ELSE 0 END) as serviciosAmarillos,
                    SUM(CASE WHEN ds.Estado = 'Blue' THEN 1 ELSE 0 END) as serviciosAzules
             FROM Dynamic_Recibos dr
             LEFT JOIN Dynamic_Servicios ds ON ds.IdRecibo = dr.IdRecibo
             WHERE dr.\`Consecutivo Recibo\` IN (?)
             GROUP BY dr.IdRecibo`,
            [[...consecutivosParaBuscar]]
          ).then(([r]) => r)
        : Promise.resolve([])
    ]);

    const transpMap = new Map();
    transpRows.forEach(r => {
      const k = normalizarClaveCatalogo(r.transportadora);
      if (k && !transpMap.has(k)) transpMap.set(k, { id: r.id, transportadora: r.transportadora.trim() });
    });

    const provMap = new Map();
    provRows.forEach(r => {
      const k = normalizarClaveCatalogo(r.proveedor);
      if (k && !provMap.has(k)) provMap.set(k, { id: r.id, proveedor: r.proveedor.trim().toUpperCase() });
    });

    const clientesMap = new Map();
    clientesRows.forEach(c => {
      clientesMap.set(Number(c.codigo), {
        codigo: Number(c.codigo),
        razonSocial: (c.razonSocial || '').trim(),
        telefono: c.telefono != null && String(c.telefono).trim() !== '0' ? String(c.telefono).trim() : '',
        correoFE: (c.correoFE || '').trim(),
        RTSERVIC: c.rtservic || '',
        RTIVA: c.rtiva || '',
        RTICA: c.rtica || ''
      });
    });

    // Si algún recibo existente trae Nit y no estaba en nitsParaBuscar, cargar también sus flags de Maestro_Clientes
    const nitsExtraRecibos = recibosExistRows
      .map(r => r.nit ? Number(r.nit) : null)
      .filter(n => n && !clientesMap.has(n));
    if (nitsExtraRecibos.length > 0) {
      const [extraCliRows] = await pool.query(
        'SELECT `Código` as codigo, `Razón social` as razonSocial, Telefono as telefono, `Correo F.E.` as correoFE, RTSERVIC as rtservic, RTIVA as rtiva, RTICA as rtica FROM Maestro_Clientes WHERE `Código` IN (?)',
        [[...new Set(nitsExtraRecibos)]]
      );
      extraCliRows.forEach(c => {
        clientesMap.set(Number(c.codigo), {
          codigo: Number(c.codigo),
          razonSocial: (c.razonSocial || '').trim(),
          telefono: c.telefono != null && String(c.telefono).trim() !== '0' ? String(c.telefono).trim() : '',
          correoFE: (c.correoFE || '').trim(),
          RTSERVIC: c.rtservic || '',
          RTIVA: c.rtiva || '',
          RTICA: c.rtica || ''
        });
      });
    }

    const placasMap = new Map();
    placasExistRows.forEach(p => {
      const k = String(p.placa || '').trim().toUpperCase();
      if (k && !placasMap.has(k)) placasMap.set(k, { id: p.id, placa: k });
    });

    const recibosExistentesMap = new Map();
    recibosExistRows.forEach(r => {
      const k = String(r.consecutivo || '').trim();
      if (k && !recibosExistentesMap.has(k)) {
        const verdesS = Number(r.serviciosVerdes) || 0;
        const amarillosS = Number(r.serviciosAmarillos) || 0;
        recibosExistentesMap.set(k, {
          idRecibo: r.idRecibo,
          consecutivo: k,
          operacion: r.operacion || '',
          clienteAFacturar: r.clienteAFacturar || '',
          modalidad: (r.modalidad || '').toUpperCase(),
          nit: r.nit || null,
          // Recibo en verde: ningún servicio en amarillo y alguno en verde (los rojos/anulados no cuentan).
          // Solo RECAUDO: un recibo de CREDITO admite más servicios aunque esté en verde
          todosEnVerde: verdesS > 0 && amarillosS === 0 && (r.modalidad || '').toUpperCase() !== 'CREDITO'
        });
      }
    });

    const usuarioVal = acceso.usuarioId || usuario;
    const ahoraBogota = formatearAhoraBogota();

    // Trabajadores activos de las operaciones con Auxiliares en la carga
    const auxiliaresActivos = await auxiliaresActivosPorOperacion(
      filasActivas.filter(f => limpiarValorPlano(f.auxiliares)).map(f => {
        const op = opMap.get(normalizarClaveCatalogo(limpiarValorPlano(f.operacion)));
        return op ? op.operacion : '';
      })
    );

    // Procesar y validar fila por fila
    const datosProcesados = [];
    const ajustesPorOperacion = new Map(); // Config_Servicios resuelto por Operación + Modalidad
    for (let idx = 0; idx < filasActivas.length; idx++) {
      const f = filasActivas[idx];
      const numFila = idx + 1;

      const consecutivoReciboRaw = limpiarValorPlano(f.consecutivoRecibo);
      const reciboNuevoRaw = consecutivoReciboRaw ? '' : limpiarValorPlano(f.reciboNuevo);
      const opRaw = limpiarValorPlano(f.operacion);

      if (!consecutivoReciboRaw && !reciboNuevoRaw) {
        return res.status(400).json({
          error: `Fila ${numFila}: Debe indicar el "N° Recibo Nuevo" (1, 2, 3...) o seleccionar un "Consecutivo Recibo" existente.`
        });
      }
      if (!opRaw) {
        return res.status(400).json({
          error: `Fila ${numFila}: La columna "Operación" es obligatoria en todas las filas.`
        });
      }

      const opInfo = opMap.get(normalizarClaveCatalogo(opRaw));
      if (!opInfo) {
        return res.status(400).json({
          error: `Fila ${numFila}: La Operación "${opRaw}" no existe o está inactiva en Maestro_Operaciones.`
        });
      }
      if (!acceso.sinFiltro && !(acceso.operacionesFiltro || []).includes(opInfo.operacion)) {
        return res.status(403).json({
          error: `Fila ${numFila}: No tiene permiso para cargar servicios en la Operación "${opInfo.operacion}".`
        });
      }

      // Forma de Pago: 1, 2 (Contado/Recaudo) o 3 (Crédito)
      const fpRaw = limpiarValorPlano(f.formaDePago);
      const formaDePago = fpRaw ? parseInt(fpRaw, 10) : null;
      if (!formaDePago || ![1, 2, 3].includes(formaDePago)) {
        return res.status(400).json({
          error: `Fila ${numFila}: Forma de Pago inválida ("${fpRaw}"). Debe ser 1 (Efectivo), 2 (Transferencia) o 3 (Crédito).`
        });
      }

      let reciboNuevoGrupo = null;
      let reciboExistenteInfo = null;

      if (consecutivoReciboRaw) {
        reciboExistenteInfo = recibosExistentesMap.get(consecutivoReciboRaw);
        if (!reciboExistenteInfo) {
          return res.status(400).json({
            error: `Fila ${numFila}: El Consecutivo Recibo "${consecutivoReciboRaw}" no existe en la base de datos.`
          });
        }
        if (reciboExistenteInfo.todosEnVerde) {
          return res.status(400).json({
            error: `Fila ${numFila}: El Consecutivo Recibo "${consecutivoReciboRaw}" ya tiene todos sus servicios en Verde (completado) y no admite nuevos servicios.`
          });
        }
        if (normalizarClaveCatalogo(reciboExistenteInfo.operacion) !== normalizarClaveCatalogo(opInfo.operacion)) {
          return res.status(400).json({
            error: `Fila ${numFila}: El Consecutivo Recibo "${consecutivoReciboRaw}" pertenece a la operación "${reciboExistenteInfo.operacion}", no a "${opInfo.operacion}".`
          });
        }
        // Regla: si el recibo es RECAUDO, Forma de Pago solo puede ser 1 o 2; si es CREDITO, solo 3
        if (reciboExistenteInfo.modalidad === 'RECAUDO' && ![1, 2].includes(formaDePago)) {
          return res.status(400).json({
            error: `Fila ${numFila}: El Consecutivo Recibo "${consecutivoReciboRaw}" es RECAUDO; los servicios solo pueden tener Forma de Pago 1 (Efectivo) o 2 (Transferencia).`
          });
        }
        if (reciboExistenteInfo.modalidad === 'CREDITO' && formaDePago !== 3) {
          return res.status(400).json({
            error: `Fila ${numFila}: El Consecutivo Recibo "${consecutivoReciboRaw}" es CREDITO; los servicios solo pueden tener Forma de Pago 3 (Crédito).`
          });
        }
      } else {
        const numGrupo = parseInt(reciboNuevoRaw, 10);
        if (!Number.isFinite(numGrupo) || numGrupo <= 0 || String(numGrupo) !== reciboNuevoRaw.replace(/^0+/, '')) {
          return res.status(400).json({
            error: `Fila ${numFila}: "N° Recibo Nuevo" debe ser un número entero positivo (1, 2, 3...). Valor recibido: "${reciboNuevoRaw}".`
          });
        }
        reciboNuevoGrupo = String(numGrupo);
      }

      // Ajustes de la operación (Config_Servicios): las celdas vacías toman el valor por defecto
      const modalidadFila = formaDePago === 3 ? 'CREDITO' : 'RECAUDO';
      const clienteFila = formaDePago === 3
        ? (limpiarValorPlano(f.clienteAFacturar) || (reciboExistenteInfo && reciboExistenteInfo.clienteAFacturar) || '') : '';
      const claveAjustes = `${opInfo.operacion}|${modalidadFila}|${clienteFila.toUpperCase()}`;
      if (!ajustesPorOperacion.has(claveAjustes)) {
        ajustesPorOperacion.set(claveAjustes, await configServicios.resolverConfig({
          seccion: 'Servicio', operacion: opInfo.operacion, modalidad: modalidadFila, rol: acceso.rol,
          contexto: { clienteAFacturar: clienteFila }
        }));
      }
      const ajustesFila = ajustesPorOperacion.get(claveAjustes);
      if (reciboNuevoGrupo) {
        const claveRecibo = `Recibo|${opInfo.operacion}`;
        if (!ajustesPorOperacion.has(claveRecibo)) {
          ajustesPorOperacion.set(claveRecibo, await configServicios.resolverConfig({ seccion: 'Recibo', operacion: opInfo.operacion, modalidad: '', rol: acceso.rol }));
        }
        const errorModalidad = await configServicios.aplicarConfig({
          seccion: 'Recibo', operacion: opInfo.operacion, modalidad: modalidadFila, rol: acceso.rol, body: { modalidad: modalidadFila },
          crear: false, config: ajustesPorOperacion.get(claveRecibo), soloPresentes: true, prefijo: `Fila ${numFila}: `
        });
        if (errorModalidad) return res.status(400).json({ error: errorModalidad });
      }
      const unidadVaciaEnCarga = !limpiarValorPlano(f.unidad); // la unidad de la Actividad gana sobre el ajuste general
      // Área del usuario en las operaciones configuradas (Config_Parametros) si la celda viene vacía
      if (!limpiarValorPlano(f.area)) {
        const claveArea = `AreaUsuario|${opInfo.operacion}`;
        if (!ajustesPorOperacion.has(claveArea)) {
          ajustesPorOperacion.set(claveArea, (await obtenerAreaUsuarioServicio(acceso.usuarioId || usuario, opInfo.operacion)).area);
        }
        if (ajustesPorOperacion.get(claveArea)) f.area = ajustesPorOperacion.get(claveArea);
      }
      Object.values(ajustesFila).forEach((c) => {
        const celda = CELDA_MASIVO_POR_CAMPO[c.bodyKey];
        if (celda && c.defecto && !limpiarValorPlano(f[celda])) f[celda] = c.defecto;
      });

      // Fecha base
      const fechaParsed = parseFechaHoraPlano(f.fecha);
      const fechaSoloDia = (fechaParsed ? fechaParsed : ahoraBogota).split(' ')[0];
      const fechaBaseMedianoche = `${fechaSoloDia} 00:00:00`;

      // Hora Inicio y Hora Final: se diligencian como solo Hora; internamente el sistema les agrega la Fecha de la fila.
      // Si vienen vacías, por defecto se asigna 12:00 a.m. (00:00:00) a 1:00 a.m. (01:00:00) -> 1 Hora
      const horaInicioInput = limpiarValorPlano(f.horaInicio);
      const horaFinalInput = limpiarValorPlano(f.horaFinal);
      let horaInicioMysql = fechaBaseMedianoche;
      let horaFinalMysql = null;

      if (horaInicioInput) {
        const parsedInicio = parseFechaHoraPlano(horaInicioInput, fechaBaseMedianoche);
        if (!parsedInicio) {
          return res.status(400).json({
            error: `Fila ${numFila}: Formato inválido en Hora Inicio ("${horaInicioInput}").`
          });
        }
        horaInicioMysql = `${fechaSoloDia} ${parsedInicio.split(' ')[1] || '00:00:00'}`;

        if (horaFinalInput) {
          const parsedFinal = parseFechaHoraPlano(horaFinalInput, fechaBaseMedianoche);
          if (!parsedFinal) {
            return res.status(400).json({
              error: `Fila ${numFila}: Formato inválido en Hora Final ("${horaFinalInput}").`
            });
          }
          const finalConFechaFila = `${fechaSoloDia} ${parsedFinal.split(' ')[1] || '00:00:00'}`;
          let inicioMs = mysqlDateTimeToMs(horaInicioMysql);
          let finalMs = mysqlDateTimeToMs(finalConFechaFila);
          if (finalMs < inicioMs) {
            finalMs += 24 * 3600 * 1000;
          }
          horaFinalMysql = msToMysqlDateTime(finalMs);
        } else {
          horaFinalMysql = msToMysqlDateTime(mysqlDateTimeToMs(horaInicioMysql) + 3600 * 1000);
        }
      } else {
        horaInicioMysql = fechaBaseMedianoche;
        if (horaFinalInput) {
          const parsedFinal = parseFechaHoraPlano(horaFinalInput, fechaBaseMedianoche);
          if (!parsedFinal) {
            return res.status(400).json({
              error: `Fila ${numFila}: Formato inválido en Hora Final ("${horaFinalInput}").`
            });
          }
          const finalConFechaFila = `${fechaSoloDia} ${parsedFinal.split(' ')[1] || '00:00:00'}`;
          let inicioMs = mysqlDateTimeToMs(horaInicioMysql);
          let finalMs = mysqlDateTimeToMs(finalConFechaFila);
          if (finalMs < inicioMs) {
            finalMs += 24 * 3600 * 1000;
          }
          horaFinalMysql = msToMysqlDateTime(finalMs);
        } else {
          horaFinalMysql = `${fechaSoloDia} 01:00:00`;
        }
      }

      const diffMs = Math.max(0, mysqlDateTimeToMs(horaFinalMysql) - mysqlDateTimeToMs(horaInicioMysql));
      const totalHora = msToHHMMSS(diffMs);
      const duracion = duracionPorTiempo.get(totalHora) || (totalHora === '01:00:00' ? '1 Hora' : 'Otro');

      // Area (E): filtrar Config_Area por OPERACIÓN y OPERATIVO = 'V'.
      // Si hay 1 sola área operativa para esa Operación se prellena automáticamente; si hay más de 1 es obligatorio escogerla.
      const areaInput = limpiarValorPlano(f.area);
      const areasOperativasDeOp = areaRows.filter(
        a => normalizarClaveCatalogo(a.operacion) === normalizarClaveCatalogo(opInfo.operacion) &&
             String(a.operativo || '').toUpperCase() === 'V'
      );
      let areaMatch = null;
      if (!areaInput) {
        if (areasOperativasDeOp.length === 1) {
          areaMatch = areasOperativasDeOp[0];
        } else if (areasOperativasDeOp.length > 1) {
          return res.status(400).json({
            error: `Fila ${numFila}: La Operación "${opInfo.operacion}" tiene ${areasOperativasDeOp.length} áreas operativas disponibles; es obligatorio seleccionar el Área.`
          });
        } else {
          const todasDeOp = areaRows.filter(a => normalizarClaveCatalogo(a.operacion) === normalizarClaveCatalogo(opInfo.operacion));
          if (todasDeOp.length === 1) areaMatch = todasDeOp[0];
        }
      } else {
        areaMatch = areasOperativasDeOp.find(a =>
          normalizarClaveCatalogo(a.area) === normalizarClaveCatalogo(areaInput) ||
          String(a.id) === areaInput
        );
        if (!areaMatch) {
          const todasDeOp = areaRows.filter(a => normalizarClaveCatalogo(a.operacion) === normalizarClaveCatalogo(opInfo.operacion));
          areaMatch = todasDeOp.find(a =>
            normalizarClaveCatalogo(a.area) === normalizarClaveCatalogo(areaInput) ||
            String(a.id) === areaInput
          );
        }
      }
      if (!areaMatch) {
        return res.status(400).json({
          error: `Fila ${numFila}: El Área "${areaInput || '(Vacía)'}" no es válida para la Operación "${opInfo.operacion}".`
        });
      }

      // Actividad (J)
      const actInput = limpiarValorPlano(f.actividad);
      if (!actInput) {
        return res.status(400).json({
          error: `Fila ${numFila}: La Actividad es obligatoria.`
        });
      }
      const actsDeOp = actRows.filter(a => normalizarClaveCatalogo(a.operacion) === normalizarClaveCatalogo(opInfo.operacion));
      const actMatch = actsDeOp.find(a =>
        normalizarClaveCatalogo(a.actividad) === normalizarClaveCatalogo(actInput) ||
        String(a.id) === actInput
      );
      if (!actMatch) {
        return res.status(400).json({
          error: `Fila ${numFila}: La Actividad "${actInput}" no existe para la Operación "${opInfo.operacion}".`
        });
      }

      // Cliente a Facturar y NIT
      let clienteFactInput = limpiarValorPlano(f.clienteAFacturar).toUpperCase();
      if (!clienteFactInput && reciboExistenteInfo && reciboExistenteInfo.clienteAFacturar) {
        clienteFactInput = reciboExistenteInfo.clienteAFacturar.toUpperCase();
      }
      let clienteAFacturarReal = '';
      if (formaDePago === 3) {
        if (!clienteFactInput) {
          return res.status(400).json({
            error: `Fila ${numFila}: "Cliente a Facturar" es obligatorio cuando Forma de Pago es 3 (Crédito).`
          });
        }
        const ccMatch = cliCredMap.get(normalizarClaveCatalogo(clienteFactInput));
        clienteAFacturarReal = ccMatch ? ccMatch.clienteAFacturar : clienteFactInput;
      }

      const nitCleanStr = limpiarValorPlano(f.nit).replace(/[^0-9]/g, '');
      const nitNum = nitCleanStr ? parseInt(nitCleanStr, 10) : (reciboExistenteInfo ? reciboExistenteInfo.nit : null);
      const clienteInfo = (nitNum && clientesMap.get(nitNum)) || null;

      const nombresInput = limpiarValorPlano(f.nombres);
      const telInput = limpiarValorPlano(f.telefono);
      const emailInput = limpiarValorPlano(f.email);

      let clienteNuevoPendiente = false;
      let clienteModificado = false;
      let nombresResuelto = '';
      let telefonoResuelto = '';
      let emailResuelto = '';

      if (formaDePago !== 3 && nitCleanStr && nitNum) {
        if (!clienteInfo) {
          // NIT no existe en Maestro_Clientes -> es obligatorio Nombres, Teléfono y Email
          if (!nombresInput || !telInput || !emailInput) {
            return res.status(400).json({
              error: `Fila ${numFila}: El NIT "${nitNum}" no existe en Maestro_Clientes. Es obligatorio diligenciar Nombres (Cliente), Teléfono y Email para registrarlo.`
            });
          }
          clienteNuevoPendiente = true;
          nombresResuelto = nombresInput;
          telefonoResuelto = telInput;
          emailResuelto = emailInput;
        } else {
          nombresResuelto = nombresInput || clienteInfo.razonSocial || '';
          telefonoResuelto = telInput || clienteInfo.telefono || '';
          emailResuelto = emailInput || clienteInfo.correoFE || '';

          const cambioNom = Boolean(nombresInput && normalizarClaveCatalogo(nombresInput) !== normalizarClaveCatalogo(clienteInfo.razonSocial));
          const cambioTel = Boolean(telInput && telInput !== String(clienteInfo.telefono || '').trim());
          const cambioEmail = Boolean(emailInput && emailInput.toLowerCase() !== String(clienteInfo.correoFE || '').trim().toLowerCase());
          if (cambioNom || cambioTel || cambioEmail) {
            clienteModificado = true;
          }
        }
      } else {
        nombresResuelto = nombresInput || (clienteInfo ? clienteInfo.razonSocial : '') || '';
        telefonoResuelto = telInput || (clienteInfo ? clienteInfo.telefono : '') || '';
        emailResuelto = emailInput || (clienteInfo ? clienteInfo.correoFE : '') || '';
      }

      let idNit = null;
      if (formaDePago === 3) {
        const ccMatch = cliCredMap.get(normalizarClaveCatalogo(clienteAFacturarReal));
        idNit = (ccMatch && ccMatch.nit) ? ccMatch.nit : null;
      } else {
        idNit = clienteInfo ? clienteInfo.codigo : (nitNum || null);
      }

      const origen = limpiarValorPlano(f.origen) || null;
      const destino = limpiarValorPlano(f.destino) || null;
      const observacionesManual = limpiarValorPlano(f.observaciones) || null;

      // Auxiliares: trabajadores activos de la Operación de la fila, separados por coma
      let auxiliaresTexto = null;
      const auxInput = limpiarValorPlano(f.auxiliares);
      if (auxInput) {
        const { lista, noEncontrados } = resolverAuxiliaresCelda(auxInput, auxiliaresActivos.get(normalizarClaveCatalogo(opInfo.operacion)));
        if (noEncontrados.length) {
          return res.status(400).json({
            error: `Fila ${numFila}: Auxiliares no activos en la Operación "${opInfo.operacion}": ${noEncontrados.join(', ')}.`
          });
        }
        auxiliaresTexto = lista.join(', ') || null;
      }

      const transportadoraTexto = limpiarValorPlano(f.transportadora);
      const proveedorTexto = limpiarValorPlano(f.proveedor).toUpperCase();
      const placaTexto = limpiarPlaca(limpiarValorPlano(f.placa));
      if (limpiarValorPlano(f.placa) && !placaValida(placaTexto)) {
        return res.status(400).json({ error: `Fila ${numFila}: ${MENSAJE_PLACA} Valor recibido: "${limpiarValorPlano(f.placa)}".` });
      }

      const cantidad = parseNumeroPlano(f.cantidad);
      let valorUnitario = parseNumeroPlano(f.valorUnitario);
      if (valorUnitario === null) {
        // Valor Unitario según Maestro_Tarifas (si no hay tarifa queda vacío)
        const transpFila = transportadoraTexto ? transpMap.get(normalizarClaveCatalogo(transportadoraTexto)) : null;
        const provFila = proveedorTexto ? provMap.get(normalizarClaveCatalogo(proveedorTexto)) : null;
        const tarifa = await buscarTarifa({
          actividad: actMatch.id, unidad: limpiarValorPlano(f.unidad), vehiculo: limpiarValorPlano(f.vehiculo),
          transportadora: transpFila ? transpFila.id : '', proveedores: provFila ? [provFila.id] : [],
        });
        if (tarifa) valorUnitario = tarifa.valor;
      }
      const errorCantidadValor = errorCantidadValorServicio(cantidad, valorUnitario);
      if (errorCantidadValor) return res.status(400).json({ error: `Fila ${numFila}: ${errorCantidadValor}` });
      if (cantidad !== null && valorUnitario !== null && (cantidad * valorUnitario) > topeValorBase) {
        return res.status(400).json({
          error: `Fila ${numFila}: El Valor Base (Cantidad x Valor Unitario) supera el tope de $${topeValorBase.toLocaleString('es-CO')}.`
        });
      }

      // Unidad por defecto de la Actividad (Config_Actividad.Unidad_Defecto) si la celda venía vacía
      if (unidadVaciaEnCarga && actMatch.unidadDefecto) f.unidad = actMatch.unidadDefecto;

      // Ajustes de la operación: obligatorios y datos habilitados (solo las columnas de la carga)
      const camposFila = {
        area: String(areaMatch.id), actividad: String(actMatch.id), duracion,
        transportadora: transportadoraTexto, proveedor: proveedorTexto, pl1: placaTexto,
        vehiculo: limpiarValorPlano(f.vehiculo), unidad: limpiarValorPlano(f.unidad), remolque: limpiarValorPlano(f.remolque),
        manifiesto: limpiarValorPlano(f.manifiesto), origen: origen || '', destino: destino || '',
        cantidad: cantidad === null ? '' : String(cantidad), valorUnitario: valorUnitario === null ? '' : String(valorUnitario),
        observaciones: observacionesManual || '',
        muelle: limpiarValorPlano(f.muelle),
      };
      const errorAjustes = await configServicios.aplicarConfig({
        seccion: 'Servicio', operacion: opInfo.operacion, modalidad: modalidadFila, rol: acceso.rol,
        body: camposFila, crear: false, config: ajustesFila, soloPresentes: true, prefijo: `Fila ${numFila}: `
      });
      if (errorAjustes) return res.status(400).json({ error: errorAjustes });

      datosProcesados.push({
        numFila,
        reciboNuevoGrupo,
        consecutivoReciboExistente: consecutivoReciboRaw || null,
        idReciboExistente: reciboExistenteInfo ? reciboExistenteInfo.idRecibo : null,
        operacion: opInfo.operacion,
        opZona: opInfo.zona || null,
        opCC: opInfo.cc || null,
        fechaDia: fechaSoloDia,
        fechaMysql: fechaBaseMedianoche,
        formaDePago,
        origen,
        destino,
        transportadoraTexto,
        proveedorTexto,
        clienteAFacturar: formaDePago === 3 ? clienteAFacturarReal : null,
        vehiculo: limpiarValorPlano(f.vehiculo) || null,
        placaTexto,
        actividadId: Number(actMatch.id),
        manifiesto: limpiarValorPlano(f.manifiesto) || null,
        muelle: limpiarValorPlano(f.muelle) || null,
        remolque: limpiarValorPlano(f.remolque) || null,
        unidad: limpiarValorPlano(f.unidad) || null,
        cantidad,
        valorUnitario,
        horaInicioMysql,
        horaFinalMysql,
        duracion,
        totalHora,
        areaId: Number(areaMatch.id),
        observaciones: observacionesManual,
        auxiliares: auxiliaresTexto,
        nitInput: nitNum,
        idNit,
        nombres: nombresResuelto || null,
        telefono: telefonoResuelto || null,
        email: emailResuelto || null,
        clienteNuevoPendiente,
        clienteModificado
      });
    }

    // Validar consistencia de las filas agrupadas bajo un mismo N° Recibo Nuevo
    const gruposReciboNuevoMap = new Map(); // grupoStr -> [filas]
    for (const d of datosProcesados) {
      if (!d.reciboNuevoGrupo) continue;
      if (!gruposReciboNuevoMap.has(d.reciboNuevoGrupo)) {
        gruposReciboNuevoMap.set(d.reciboNuevoGrupo, []);
      }
      gruposReciboNuevoMap.get(d.reciboNuevoGrupo).push(d);
    }

    for (const [grupo, filasGrupo] of gruposReciboNuevoMap.entries()) {
      const primera = filasGrupo[0];
      const modalidadPrimera = primera.formaDePago === 3 ? 'CREDITO' : 'RECAUDO';
      for (let i = 1; i < filasGrupo.length; i++) {
        const actual = filasGrupo[i];
        const modalidadActual = actual.formaDePago === 3 ? 'CREDITO' : 'RECAUDO';
        if (normalizarClaveCatalogo(actual.operacion) !== normalizarClaveCatalogo(primera.operacion)) {
          return res.status(400).json({
            error: `El Recibo Nuevo #${grupo} tiene servicios con distinta Operación (Fila ${primera.numFila}: "${primera.operacion}" vs Fila ${actual.numFila}: "${actual.operacion}"). Todos los servicios de un mismo recibo deben pertenecer a la misma Operación.`
          });
        }
        if (modalidadActual !== modalidadPrimera) {
          return res.status(400).json({
            error: `El Recibo Nuevo #${grupo} mezcla servicios de modalidad ${modalidadPrimera} (Fila ${primera.numFila}) y ${modalidadActual} (Fila ${actual.numFila}). Si el recibo es RECAUDO los servicios solo pueden ser 1 o 2; si es CREDITO solo pueden ser 3.`
          });
        }
        if (modalidadPrimera === 'CREDITO' && normalizarClaveCatalogo(actual.clienteAFacturar) !== normalizarClaveCatalogo(primera.clienteAFacturar)) {
          return res.status(400).json({
            error: `El Recibo Nuevo #${grupo} tiene distintos Clientes a Facturar (Fila ${primera.numFila}: "${primera.clienteAFacturar}" vs Fila ${actual.numFila}: "${actual.clienteAFacturar}").`
          });
        }
      }
      // Un recibo RECAUDO nuevo se crea siempre con cliente (Nit), igual que en el formulario
      if (modalidadPrimera === 'RECAUDO' && !filasGrupo.some(x => x.idNit)) {
        return res.status(400).json({
          error: `El Recibo Nuevo #${grupo} es RECAUDO y ninguna de sus filas (desde la Fila ${primera.numFila}) tiene Nit. El Nit del cliente es obligatorio para crear recibos RECAUDO.`
        });
      }
    }

    // Periodo (periodoServicios.js): una sola quincena por recibo (existente o nuevo) y bloqueos de
    // Facturación, igual que en el formulario
    const puedePeriodoBloqueado = (await obtenerPermisosRecibos(acceso.rol)).registrarEnPeriodoBloqueado;
    const quincenaPorRecibo = new Map(); // recibo existente o N° Recibo Nuevo -> quincena de referencia
    const regionalPorOperacion = new Map();
    for (const d of datosProcesados) {
      const prefijo = `Fila ${d.numFila}: `;
      const claveRecibo = d.idReciboExistente ? `E|${d.idReciboExistente}` : `N|${d.reciboNuevoGrupo}`;
      if (!quincenaPorRecibo.has(claveRecibo)) {
        quincenaPorRecibo.set(claveRecibo, d.idReciboExistente ? await periodoServicios.quincenaDeRecibo(d.idReciboExistente) : null);
      }
      const referencia = quincenaPorRecibo.get(claveRecibo);
      if (referencia) {
        const errorQuincena = await periodoServicios.errorQuincena(d.horaInicioMysql, referencia, prefijo);
        if (errorQuincena) return res.status(400).json({ error: errorQuincena });
      } else {
        quincenaPorRecibo.set(claveRecibo, await periodoServicios.quincenaDeFecha(d.horaInicioMysql));
      }
      if (!puedePeriodoBloqueado) {
        if (!regionalPorOperacion.has(d.operacion)) regionalPorOperacion.set(d.operacion, await obtenerRegionalDeOperacion(d.operacion));
        const errorBloqueo = await periodoServicios.errorBloqueo({
          fecha: d.horaInicioMysql, operacion: d.operacion, regional: regionalPorOperacion.get(d.operacion),
          formaDePago: d.formaDePago, clienteAFacturar: d.clienteAFacturar,
        }, prefijo);
        if (errorBloqueo) return res.status(400).json({ error: errorBloqueo });
      }
    }

    // ── 3.1 Plano Transportadora (nuevas transportadoras que no están en Maestro_Transportadora)
    const nuevasTransportadorasNombres = [];
    const seenTransp = new Set();
    datosProcesados.forEach(d => {
      if (!d.transportadoraTexto) return;
      const key = normalizarClaveCatalogo(d.transportadoraTexto);
      if (!transpMap.has(key) && !seenTransp.has(key)) {
        seenTransp.add(key);
        nuevasTransportadorasNombres.push(d.transportadoraTexto);
      }
    });
    nuevasTransportadorasNombres.sort((a, b) => a.localeCompare(b, 'es'));

    if (nuevasTransportadorasNombres.length > cfg.limites.transportadoras) {
      return res.status(400).json({
        error: `Se detectaron ${nuevasTransportadorasNombres.length} transportadoras nuevas (máximo permitido: ${cfg.limites.transportadoras}).`
      });
    }

    const planoTransportadoras = nuevasTransportadorasNombres.map(nombre => {
      const id = generarId8Hex();
      transpMap.set(normalizarClaveCatalogo(nombre), { id, transportadora: nombre });
      return { id, transportadora: nombre, usuario: usuarioVal, fechaIngreso: ahoraBogota };
    });

    // ── 3.2 Plano Proveedor (nuevos proveedores en MAYÚSCULAS que no están en Maestro_Proveedor)
    const nuevosProveedoresNombres = [];
    const seenProv = new Set();
    datosProcesados.forEach(d => {
      if (!d.proveedorTexto) return;
      const key = normalizarClaveCatalogo(d.proveedorTexto);
      if (!provMap.has(key) && !seenProv.has(key)) {
        seenProv.add(key);
        nuevosProveedoresNombres.push(d.proveedorTexto);
      }
    });
    nuevosProveedoresNombres.sort((a, b) => a.localeCompare(b, 'es'));

    if (nuevosProveedoresNombres.length > cfg.limites.proveedores) {
      return res.status(400).json({
        error: `Se detectaron ${nuevosProveedoresNombres.length} proveedores nuevos (máximo permitido: ${cfg.limites.proveedores}).`
      });
    }

    const planoProveedores = nuevosProveedoresNombres.map(nombreUpper => {
      const id = generarId8Hex();
      provMap.set(normalizarClaveCatalogo(nombreUpper), { id, proveedor: nombreUpper });
      return { id, proveedor: nombreUpper, usuario: usuarioVal, fechaIngreso: ahoraBogota };
    });

    // ── 3.3 Plano Placas (placas nuevas que no están en Maestro_Placas)
    const nuevasPlacasCodigos = [];
    const seenPlacas = new Set();
    datosProcesados.forEach(d => {
      if (!d.placaTexto) return;
      const key = d.placaTexto.toUpperCase();
      if (!placasMap.has(key) && !seenPlacas.has(key)) {
        seenPlacas.add(key);
        nuevasPlacasCodigos.push(key);
      }
    });
    nuevasPlacasCodigos.sort((a, b) => a.localeCompare(b, 'es'));

    if (nuevasPlacasCodigos.length > cfg.limites.placas) {
      return res.status(400).json({
        error: `Se detectaron ${nuevasPlacasCodigos.length} placas nuevas (máximo permitido: ${cfg.limites.placas}).`
      });
    }

    const planoPlacas = nuevasPlacasCodigos.map(placaKey => {
      const primeraFila = datosProcesados.find(d => d.placaTexto === placaKey);
      const fp = primeraFila ? primeraFila.formaDePago : null;
      const tipoCliente = (fp === 1 || fp === 2) ? 'CONTADO' : (fp === 3 ? 'CREDITO' : null);
      const clienteCredito = (tipoCliente === 'CREDITO' && primeraFila) ? (primeraFila.clienteAFacturar || null) : null;
      const nitCandidato = primeraFila ? primeraFila.idNit : null;
      const nitFinal = placasDepuracion.nitParaPlaca(nitCandidato);
      const id = generarId8Hex();
      placasMap.set(placaKey, { id, placa: placaKey });
      return {
        id,
        placa: placaKey,
        tipoCliente,
        clienteCredito,
        nit: nitFinal,
        usuario: usuarioVal,
        fechaRegistro: ahoraBogota
      };
    });

    // ── 3.3b Plano Clientes Nuevos y Clientes Actualizados (Maestro_Clientes)
    const planoClientesNuevos = [];
    const seenClientesNuevos = new Set();
    const planoClientesActualizar = [];
    const seenClientesActualizar = new Set();

    datosProcesados.forEach(d => {
      if (d.formaDePago === 3 || !d.nitInput) return;
      const nitKey = Number(d.nitInput);
      if (d.clienteNuevoPendiente && !seenClientesNuevos.has(nitKey)) {
        seenClientesNuevos.add(nitKey);
        const razonSocial = d.nombres || '';
        const buscarCliente = `${nitKey} ** ${razonSocial}`;
        planoClientesNuevos.push({
          solicitarActualizacion: 'NUEVO',
          codigo: nitKey,
          razonSocial,
          rtica: null,
          rtiva: null,
          rtservic: null,
          fechaUltimaVenta: d.fechaDia,
          deptoEstado: d.opZona || null,
          ciudad: d.opCC || null,
          direccion1: d.operacion,
          telefono: d.telefono || null,
          condicionPago: 'CONTADO',
          correoFE: d.email || null,
          buscarCliente,
          usuario: usuarioVal,
          fechaRegistro: ahoraBogota,
          documento: null,
          observaciones: 'Registrado por plano de servicios'
        });
        clientesMap.set(nitKey, {
          codigo: nitKey,
          razonSocial,
          telefono: d.telefono || '',
          correoFE: d.email || '',
          RTSERVIC: '',
          RTIVA: '',
          RTICA: ''
        });
      } else if (d.clienteModificado && !seenClientesActualizar.has(nitKey)) {
        seenClientesActualizar.add(nitKey);
        const razonSocial = d.nombres || '';
        const buscarCliente = `${nitKey} ** ${razonSocial}`;
        planoClientesActualizar.push({
          codigo: nitKey,
          razonSocial,
          telefono: d.telefono || null,
          correoFE: d.email || null,
          buscarCliente
        });
      }
    });

    // ── 3.4 Plano Recibos (1 fila por cada N° Recibo Nuevo distinto)
    const gruposOrdenados = [...gruposReciboNuevoMap.keys()].sort((a, b) => Number(a) - Number(b));
    if (gruposOrdenados.length > cfg.limites.recibos) {
      return res.status(400).json({
        error: `Se generaron ${gruposOrdenados.length} recibos nuevos (máximo permitido: ${cfg.limites.recibos}).`
      });
    }

    const mapaGrupoReciboId = new Map(); // grupoStr -> idRecibo
    const planoRecibos = gruposOrdenados.map(grupo => {
      const filasGrupo = gruposReciboNuevoMap.get(grupo);
      const primeraFila = filasGrupo[0];
      const idRecibo = generarPackedUUID();
      mapaGrupoReciboId.set(grupo, idRecibo);

      const esCredito = primeraFila.formaDePago === 3;
      const filaConNit = filasGrupo.find(x => x.idNit) || primeraFila;
      const nitRecibo = esCredito ? null : (filaConNit.idNit ? Number(filaConNit.idNit) : null);
      const telNum = filaConNit.telefono ? parseInt(String(filaConNit.telefono).replace(/[^0-9]/g, ''), 10) : null;

      const subtotalGrupo = filasGrupo.reduce((acc, fila) => {
        const c = Number(fila.cantidad) || 0;
        const v = Number(fila.valorUnitario) || 0;
        return acc + Math.round(c * v);
      }, 0);

      // Calcular Retefuente, ReteIVA y ReteICA automáticamente según Maestro_Clientes y Config_Impuestos
      const clienteFlags = (nitRecibo && clientesMap.get(nitRecibo)) || {};
      const retencionesSugeridas = esCredito
        ? { retefuente: null, reteiva: null, reteica: null }
        : sugerirRetenciones(
            { nit: nitRecibo, operacion: primeraFila.operacion, subtotal: subtotalGrupo },
            clienteFlags,
            impuestos
          );

      return {
        grupo,
        idRecibo,
        consecutivoRecibo: null, // Se asigna automáticamente por el trigger bi_dynamic_recibos_autoconsec
        operacion: primeraFila.operacion,
        usuario: usuarioVal,
        fecha: ahoraBogota,
        clienteAFacturar: esCredito ? (primeraFila.clienteAFacturar || null) : null,
        categoria: null,
        clientePorPlaca: null,
        placa: primeraFila.placaTexto || null,
        nit: Number.isFinite(nitRecibo) ? nitRecibo : null,
        telefono: Number.isFinite(telNum) && telNum > 0 ? telNum : null,
        email: filaConNit.email || null,
        retefuente: retencionesSugeridas.retefuente === 'V' ? 'V' : null,
        reteiva: retencionesSugeridas.reteiva === 'V' ? 'V' : null,
        reteica: retencionesSugeridas.reteica === 'V' ? 'V' : null,
        modalidad: esCredito ? 'CREDITO' : 'RECAUDO',
        observaciones: primeraFila.observaciones || null
      };
    });

    // ── Ejecutar inserción transaccional en orden:
    // 1) Transportadora -> 2) Proveedor -> 3) Placas -> 4) Recibos -> 5) Servicios
    conn = await pool.getConnection();
    await conn.beginTransaction();

    for (const t of planoTransportadoras) {
      await conn.execute(
        'INSERT INTO Maestro_Transportadora (ID, Transportadora, Usuario, `Fecha Ingreso`) VALUES (?, ?, ?, ?)',
        [t.id, t.transportadora, t.usuario, t.fechaIngreso]
      );
    }

    for (const p of planoProveedores) {
      await conn.execute(
        'INSERT INTO Maestro_Proveedor (ID, Proveedor, Usuario, `Fecha Ingreso`) VALUES (?, ?, ?, ?)',
        [p.id, p.proveedor, p.usuario, p.fechaIngreso]
      );
    }

    for (const pl of planoPlacas) {
      await conn.execute(
        'INSERT INTO Maestro_Placas (ID, Placa, `Tipo Cliente`, `Cliente Credito`, Nit, Usuario, `Fecha Registro`) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [pl.id, pl.placa, pl.tipoCliente, pl.clienteCredito, pl.nit, pl.usuario, pl.fechaRegistro]
      );
    }

    for (const cNuevo of planoClientesNuevos) {
      await conn.execute(
        `INSERT INTO Maestro_Clientes (
          \`Solicitar Actualización\`, \`Código\`, \`Razón social\`,
          \`RTICA\`, \`RTIVA\`, \`RTSERVIC\`,
          \`Fecha última venta\`, \`Depto/Estado\`, \`Ciudad\`, \`Dirección 1\`,
          \`Telefono\`, \`Desc. condicion de pago\`, \`Correo F.E.\`,
          \`Buscar Cliente\`, \`Usuario\`, \`Fecha Registro\`, \`Documento\`, \`Observaciones\`
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          cNuevo.solicitarActualizacion, cNuevo.codigo, cNuevo.razonSocial,
          cNuevo.rtica, cNuevo.rtiva, cNuevo.rtservic,
          cNuevo.fechaUltimaVenta, cNuevo.deptoEstado, cNuevo.ciudad, cNuevo.direccion1,
          cNuevo.telefono, cNuevo.condicionPago, cNuevo.correoFE,
          cNuevo.buscarCliente, cNuevo.usuario, cNuevo.fechaRegistro, cNuevo.documento, cNuevo.observaciones
        ]
      );
    }

    for (const cUpd of planoClientesActualizar) {
      await conn.execute(
        `UPDATE Maestro_Clientes
         SET \`Razón social\` = ?,
             \`Telefono\` = ?,
             \`Correo F.E.\` = ?,
             \`Buscar Cliente\` = ?
         WHERE \`Código\` = ?`,
        [cUpd.razonSocial, cUpd.telefono, cUpd.correoFE, cUpd.buscarCliente, cUpd.codigo]
      );
    }

    for (const rec of planoRecibos) {
      await conn.execute(
        `INSERT INTO Dynamic_Recibos (
          \`IdRecibo\`, \`Consecutivo Recibo\`, \`Operación\`, \`Usuario\`,
          \`Fecha\`, \`Cliente a Facturar\`, \`Categoria\`, \`Cliente por Placa\`,
          \`Placa\`, \`Nit\`, \`Telefono\`, \`Email\`,
          \`Retefuente\`, \`ReteIVA\`, \`ReteICA\`,
          \`Modalidad\`, \`Observaciones\`
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          rec.idRecibo, rec.consecutivoRecibo, rec.operacion, rec.usuario,
          rec.fecha, rec.clienteAFacturar, rec.categoria, rec.clientePorPlaca,
          rec.placa, rec.nit, rec.telefono, rec.email,
          rec.retefuente, rec.reteiva, rec.reteica,
          rec.modalidad, rec.observaciones
        ]
      );
    }

    // Consultar los Consecutivos asignados por el trigger bi_dynamic_recibos_autoconsec a los recibos nuevos
    const mapaIdReciboAConsecutivo = new Map();
    if (planoRecibos.length > 0) {
      const idsNuevos = planoRecibos.map(r => r.idRecibo);
      const [consAsignados] = await conn.query(
        'SELECT IdRecibo as idRecibo, `Consecutivo Recibo` as consecutivo FROM Dynamic_Recibos WHERE IdRecibo IN (?)',
        [idsNuevos]
      );
      consAsignados.forEach(c => {
        if (c.consecutivo) mapaIdReciboAConsecutivo.set(c.idRecibo, String(c.consecutivo).trim());
      });
    }

    // ── 3.5 Plano Servicios (1 fila por cada fila de Datos)
    const planoServicios = datosProcesados.map(d => {
      const idServicio = generarPackedUUID();
      const idRecibo = d.idReciboExistente || mapaGrupoReciboId.get(d.reciboNuevoGrupo);
      const esFormaPago1 = Number(d.formaDePago) === 1;
      const estado = esFormaPago1 ? 'Green' : 'Yellow';
      const edicion = esFormaPago1 ? 'Completado' : 'Pendiente';
      const transpObj = d.transportadoraTexto ? transpMap.get(normalizarClaveCatalogo(d.transportadoraTexto)) : null;
      const provObj = d.proveedorTexto ? provMap.get(normalizarClaveCatalogo(d.proveedorTexto)) : null;
      const placaObj = d.placaTexto ? placasMap.get(d.placaTexto.toUpperCase()) : null;

      return {
        idServicio,
        idRecibo,
        estado,
        usuario: usuarioVal,
        area: d.areaId,
        fecha: ahoraBogota,
        transportadora: transpObj ? transpObj.id : null,
        proveedor: provObj ? provObj.id : null,
        proveedorTexto: d.proveedorTexto || null,
        actividad: d.actividadId,
        vehiculo: d.vehiculo || null,
        remolque: d.remolque || null,
        pl1: placaObj ? placaObj.id : null,
        unidad: d.unidad || null,
        cantidad: d.cantidad,
        valorUnitario: d.valorUnitario,
        origen: d.origen || null,
        destino: d.destino || null,
        manifiesto: d.manifiesto || null,
        fotoDocumento: null,
        etapa: null,
        muelle: d.muelle || null,
        horaInicio: d.horaInicioMysql,
        horaFinal: d.horaFinalMysql,
        duracion: d.duracion || 'Otro',
        totalHora: d.totalHora,
        grupoDtjo: d.horaInicioMysql ? 'GRUPAL' : null,
        auxiliares: d.auxiliares || null,
        notas: 'Registro cargado mediante Plano Grid',
        fotoEvidencia: null,
        formaDePago: d.formaDePago,
        fotoTransferencia: null,
        fechaTransferencia: null,
        observaciones: d.observaciones || null,
        telefono: d.telefono || null,
        firmaRecibido: null,
        edicion
      };
    });

    for (let i = 0; i < planoServicios.length; i++) {
      const s = planoServicios[i];
      await conn.execute(
        `INSERT INTO Dynamic_Servicios (
          \`IdServicio\`, \`IdRecibo\`, \`Estado\`, \`Usuario\`, \`Area\`, \`Fecha\`,
          \`Transportadora\`, \`Proveedor\`, \`Proveedor Texto\`, \`Actividad\`,
          \`Vehiculo\`, \`Remolque\`, \`PL1\`, \`Unidad\`, \`Cantidad\`, \`Valor Unitario\`,
          \`Origen\`, \`Destino\`, \`Manifiesto\`, \`Foto Documento\`, \`Etapa\`, \`Muelle\`,
          \`Hora Inicio\`, \`Hora Final\`, \`Duración\`, \`Total Hora\`, \`Grupo Dtjo\`,
          \`Auxiliares\`, \`Notas\`, \`Foto Evidencia\`, \`Forma De Pago\`,
          \`Foto Transferencia\`, \`Fecha Transferencia\`, \`Observaciones\`,
          \`Telefono\`, \`Firma_Recibido\`, \`Edición\`
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          s.idServicio, s.idRecibo, s.estado, s.usuario, s.area, s.fecha,
          s.transportadora, s.proveedor, s.proveedorTexto, s.actividad,
          s.vehiculo, s.remolque, s.pl1, s.unidad, s.cantidad, s.valorUnitario,
          s.origen, s.destino, s.manifiesto, s.fotoDocumento, s.etapa, s.muelle,
          s.horaInicio, s.horaFinal, s.duracion, s.totalHora, s.grupoDtjo,
          s.auxiliares, s.notas, s.fotoEvidencia, s.formaDePago,
          s.fotoTransferencia, s.fechaTransferencia, s.observaciones,
          s.telefono, s.firmaRecibido, s.edicion
        ]
      );
    }

    // Si se agregaron servicios a Recibos Existentes de modalidad RECAUDO, recalcular sus retenciones
    // según el nuevo subtotal acumulado y el NIT (existente o suministrado en el grid) con Config_Impuestos.
    const idsRecibosExistUsados = [...new Set(datosProcesados.map(d => d.idReciboExistente).filter(Boolean))];
    for (const idRecExist of idsRecibosExistUsados) {
      const filasDeRecExist = datosProcesados.filter(d => d.idReciboExistente === idRecExist);
      const primeraFilaRec = filasDeRecExist[0];
      if (!primeraFilaRec || primeraFilaRec.formaDePago === 3) continue; // Solo RECAUDO

      const [subRows] = await conn.execute(
        'SELECT SUM(COALESCE(Cantidad, 0) * COALESCE(`Valor Unitario`, 0)) as subtotal FROM Dynamic_Servicios WHERE IdRecibo = ?',
        [idRecExist]
      );
      const subtotalTotalRec = Number(subRows[0] && subRows[0].subtotal) || 0;
      const filaConNit = filasDeRecExist.find(x => x.idNit) || primeraFilaRec;
      const nitEfectivo = filaConNit.idNit ? Number(filaConNit.idNit) : null;

      if (nitEfectivo) {
        const clienteFlags = clientesMap.get(nitEfectivo) || {};
        const retSug = sugerirRetenciones(
          { nit: nitEfectivo, operacion: primeraFilaRec.operacion, subtotal: subtotalTotalRec },
          clienteFlags,
          impuestos
        );
        const telNum = filaConNit.telefono ? parseInt(String(filaConNit.telefono).replace(/[^0-9]/g, ''), 10) : null;
        await conn.execute(
          `UPDATE Dynamic_Recibos
           SET Nit = COALESCE(Nit, ?),
               Telefono = COALESCE(Telefono, ?),
               Email = COALESCE(Email, ?),
               Retefuente = ?,
               ReteIVA = ?,
               ReteICA = ?
           WHERE IdRecibo = ?`,
          [
            nitEfectivo,
            Number.isFinite(telNum) && telNum > 0 ? telNum : null,
            filaConNit.email || null,
            retSug.retefuente === 'V' ? 'V' : null,
            retSug.reteiva === 'V' ? 'V' : null,
            retSug.reteica === 'V' ? 'V' : null,
            idRecExist
          ]
        );
      }
    }

    await conn.commit();
    conn.release();
    conn = null;

    if (planoTransportadoras.length || planoProveedores.length || planoPlacas.length) {
      cachedMasivoLookupsBase = null;
    }

    const recibosExistentesUsadosSet = new Set(
      datosProcesados.map(d => d.consecutivoReciboExistente).filter(Boolean)
    );

    res.json({
      ok: true,
      resumen: {
        transportadorasCreadas: planoTransportadoras.length,
        proveedoresCreados: planoProveedores.length,
        placasCreadas: planoPlacas.length,
        clientesCreados: planoClientesNuevos.length,
        clientesActualizados: planoClientesActualizar.length,
        recibosCreados: planoRecibos.length,
        consecutivosCreados: [...mapaIdReciboAConsecutivo.values()],
        recibosExistentesUsados: recibosExistentesUsadosSet.size,
        serviciosCreados: planoServicios.length
      }
    });
  } catch (err) {
    if (conn) {
      try { await conn.rollback(); } catch (_) {}
      try { conn.release(); } catch (_) {}
    }
    console.error('[facturacion] POST /api/servicios/guardar-masivo:', err);
    res.status(500).json({ error: `Error al guardar el lote: ${err.message}` });
  }
});

// ── GET /api/servicios/:idServicio ───────────────────────────────────────────
router.get('/api/servicios/:idServicio', async (req, res) => {
  try {
    const { usuario } = req.query;
    const { idServicio } = req.params;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    if (!idServicio) return res.status(400).json({ error: 'idServicio requerido' });

    const acceso = await computarAccesoFacturacion(usuario, 'Servicios');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [rows] = await pool.query(`
      SELECT 
        s.*,
        r.\`Consecutivo Recibo\` as consecutivoRecibo,
        r.\`Operación\` as operacion,
        r.\`Cliente a Facturar\` as clienteAFacturar,
        r.Categoria as reciboCategoria,
        r.\`Cliente por Placa\` as clientePorPlaca,
        r.Placa as reciboPlaca,
        r.Nit as nit,
        r.Telefono as reciboTelefono,
        r.Email as email,
        r.Retefuente as retefuente,
        r.ReteIVA as reteIVA,
        r.ReteICA as reteICA,
        r.Modalidad as modalidad,
        r.Observaciones as reciboObservaciones,
        ca.Actividad as actividadNombre,
        mp.Placa as placaNombre,
        mt.Transportadora as transportadoraNombre,
        mf.Quincena as quincenaNombre,
        mo.REGIONAL as regionalNombre,
        mc.\`Razón social\` as razonSocial,
        (SELECT GROUP_CONCAT(mprov.Proveedor ORDER BY FIND_IN_SET(mprov.ID, REPLACE(s.Proveedor, ' ', '')) SEPARATOR ', ')
         FROM Maestro_Proveedor mprov WHERE FIND_IN_SET(mprov.ID, REPLACE(s.Proveedor, ' ', ''))) as proveedorNombres
      FROM Dynamic_Servicios s
      LEFT JOIN Dynamic_Recibos r ON s.IdRecibo = r.IdRecibo
      LEFT JOIN Config_Actividad ca ON s.Actividad = ca.ID
      LEFT JOIN Maestro_Placas mp ON s.PL1 = mp.ID
      LEFT JOIN Maestro_Transportadora mt ON s.Transportadora = mt.ID
      LEFT JOIN Maestro_Fechas mf ON mf.Fecha = DATE(s.\`Hora Inicio\`)
      LEFT JOIN Maestro_Operaciones mo ON r.\`Operación\` = mo.OPERACIÓN
      LEFT JOIN Maestro_Clientes mc ON r.Nit = mc.\`Código\`
      WHERE s.IdServicio = ?
      LIMIT 1
    `, [idServicio]);

    if (!rows.length) {
      return res.status(404).json({ error: 'Servicio no encontrado' });
    }

    const row = rows[0];

    if (!acceso.sinFiltro && acceso.operacionesFiltro && !acceso.operacionesFiltro.includes(row.operacion)) {
      return res.status(403).json({ error: 'No autorizado para ver este servicio' });
    }

    const impuestos = await getImpuestos();
    const calculos = calcularTotalesServicio({
      cantidad: row.Cantidad,
      valorUnitario: row['Valor Unitario'],
      retefuente: row.retefuente,
      reteIVA: row.reteIVA,
      reteICA: row.reteICA,
      operacion: row.operacion
    }, impuestos);

    res.json({
      idServicio: row.IdServicio,
      ...row,
      ...calculos
    });
  } catch (err) {
    console.error('[facturacion] GET /api/servicios/:idServicio:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// ── SECCIÓN RECIBOS (Dynamic_Recibos / vista_recibos_appsheet) ────────────────
// ══════════════════════════════════════════════════════════════════════════════

// ── GET /api/recibos ─────────────────────────────────────────────────────────
// Búsqueda de la pestaña Recibos en los servicios del recibo: el recibo aparece si algún servicio
// coincide en IdServicio, placa, remolque, transportadora, manifiesto, origen o destino (placa y
// transportadora se buscan primero en su maestro, que es pequeño). Cada ? recibe el mismo texto.
// Notas/Observaciones/Auxiliares no se incluyen: triplican el tiempo de la consulta.
const SQL_BUSQUEDA_SERVICIOS_RECIBO = `EXISTS (
          SELECT 1 FROM Dynamic_Servicios sb
           WHERE sb.IdRecibo = dr.IdRecibo AND (
             sb.IdServicio LIKE ?
             OR sb.PL1 IN (SELECT ID FROM Maestro_Placas WHERE Placa LIKE ?)
             OR sb.Remolque LIKE ?
             OR sb.Transportadora IN (SELECT ID FROM Maestro_Transportadora WHERE Transportadora LIKE ?)
             OR sb.Manifiesto LIKE ? OR sb.Origen LIKE ? OR sb.Destino LIKE ?
           ))`;
const PARAMS_BUSQUEDA_SERVICIOS_RECIBO = 7;

router.get('/api/recibos', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoFacturacion(usuario, 'Recibos') 
                || await computarAccesoFacturacion(usuario, 'Servicios');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const {
      desde,
      hasta,
      modalidad,
      anio,
      mes,
      quincena,
      dia,
      regional,
      operacion,
      usuarioRecibo,
      clienteAFacturar,
      confirmacion,
      q,
      sortCol,
      sortDir,
      limit = 500,
      offset = 0
    } = req.query;

    const whereClauses = [];
    const params = [];

    // Scope por rol
    if (!acceso.sinFiltro) {
      if (!acceso.operacionesFiltro || !acceso.operacionesFiltro.length) {
        return res.json({ total: 0, rows: [] });
      }
      whereClauses.push(`dr.\`Operación\` IN (${acceso.operacionesFiltro.map(() => '?').join(',')})`);
      params.push(...acceso.operacionesFiltro);
    }

    // Modalidad ('RECAUDO', 'CREDITO')
    if (modalidad && modalidad !== 'todas') {
      whereClauses.push('dr.Modalidad = ?');
      params.push(modalidad);
    }

    // Color (Estado del recibo)
    const filtroEstado = sqlEstadoRecibo(req.query.estado);
    if (filtroEstado) whereClauses.push(filtroEstado);

    // Filtros de fecha Desde y Hasta (sobre dr.`Fecha Servicio` = servicio más reciente del recibo)
    if (desde) {
      whereClauses.push('dr.`Fecha Servicio` >= ?');
      params.push(desde.length <= 10 ? `${desde} 00:00:00` : desde);
    }
    if (hasta) {
      whereClauses.push('dr.`Fecha Servicio` <= ?');
      params.push(hasta.length <= 10 ? `${hasta} 23:59:59` : hasta);
    }

    // Año (por defecto el año actual si no se especifica y no hay filtro desde/hasta)
    const anioFiltro = (typeof anio === 'undefined' || anio === null || anio === '') ? (desde || hasta ? 'todos' : String(anioActualBogota())) : anio;
    let anioNum = null;
    if (anioFiltro !== 'todos') {
      anioNum = parseInt(anioFiltro, 10) || anioActualBogota();
      whereClauses.push('dr.`Fecha Servicio` >= ? AND dr.`Fecha Servicio` <= ?');
      params.push(`${anioNum}-01-01 00:00:00`, `${anioNum}-12-31 23:59:59`);
    }

    // Mes
    if (mes && mes !== 'todos') {
      whereClauses.push(sqlFiltroMes('dr.`Fecha Servicio`', mes, anioNum, params));
    }

    // Quincena (como rango de fechas para usar el índice de Fecha)
    if (quincena && quincena !== 'todas') {
      whereClauses.push(sqlRangosFecha('dr.`Fecha Servicio`', await rangosQuincena(quincena, anioNum), params));
    }

    // Día (se escoge dentro de la quincena)
    const filtroDia = sqlFiltroDia('dr.`Fecha Servicio`', dia, params);
    if (filtroDia) whereClauses.push(filtroDia);

    // Regional
    if (regional && regional !== 'todas') {
      whereClauses.push('mo.REGIONAL = ?');
      params.push(regional);
    }

    // Operación
    if (operacion && operacion !== 'todas') {
      whereClauses.push('dr.`Operación` = ?');
      params.push(operacion);
    }

    // Usuario
    if (usuarioRecibo && usuarioRecibo !== 'todos') {
      whereClauses.push('dr.Usuario = ?');
      params.push(usuarioRecibo);
    }

    // Confirmación de datos del cliente (solo Facturación)
    const filtroConf = await sqlFiltroConfirmacion(confirmacion, acceso);
    if (filtroConf) whereClauses.push(filtroConf);

    // Cliente a Facturar
    if (clienteAFacturar && clienteAFacturar !== 'todos') {
      whereClauses.push('dr.`Cliente a Facturar` = ?');
      params.push(clienteAFacturar);
    }

    // Búsqueda libre: datos del recibo o de cualquiera de sus servicios (placa, transportadora…)
    if (q && q.trim()) {
      const qLike = `%${q.trim()}%`;
      whereClauses.push(`(
        dr.IdRecibo LIKE ?
        OR dr.\`Consecutivo Recibo\` LIKE ?
        OR dr.Placa LIKE ?
        OR dr.\`Cliente a Facturar\` LIKE ?
        OR CAST(dr.Nit AS CHAR) LIKE ?
        OR mc.\`Razón social\` LIKE ?
        OR dr.Usuario LIKE ?
        OR ${SQL_BUSQUEDA_SERVICIOS_RECIBO}
      )`);
      for (let i = 0; i < 7 + PARAMS_BUSQUEDA_SERVICIOS_RECIBO; i++) params.push(qLike);
    }

    const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';

    // Ordenamiento según la columna del encabezado (columnasRecibos.js)
    const orderCol = columnasRecibos.ordenSql(sortCol, await getImpuestos(), v => pool.escape(v)) || 'dr.Fecha';
    const orderDir = (String(sortDir || '').toUpperCase() === 'ASC') ? 'ASC' : 'DESC';
    const limitNum = Math.min(Math.max(parseInt(limit, 10) || 500, 1), 1000);
    const offsetNum = Math.max(parseInt(offset, 10) || 0, 0);

    const queryRecibos = `
      SELECT 
        dr.IdRecibo,
        dr.\`Consecutivo Recibo\` as consecutivo_recibo,
        dr.\`Operación\` as operacion,
        dr.Fecha as fecha_registro,
        dr.\`Cliente a Facturar\` as cliente_credito,
        dr.Categoria as categoria_id,
        dr.Nit as nit,
        dr.Telefono as telefono,
        dr.Email as email,
        dr.Usuario as usuario,
        dr.Modalidad as modalidad,
        dr.Placa as recibo_placa,
        dr.Retefuente as retefuente_flag,
        dr.ReteIVA as reteiva_flag,
        dr.ReteICA as reteica_flag,
        mo.REGIONAL as regional,
        mc.\`Razón social\` as nombres,
        ccs.Categoria as categoria,
        mf.Quincena as quincena_nombre
      FROM Dynamic_Recibos dr
      LEFT JOIN Maestro_Operaciones mo ON mo.OPERACIÓN = dr.\`Operación\`
      LEFT JOIN Maestro_Clientes mc ON mc.\`Código\` = dr.Nit
      LEFT JOIN Config_Categoria_Serv ccs ON ccs.Id = dr.Categoria
      LEFT JOIN Maestro_Fechas mf ON mf.Fecha = DATE(dr.\`Fecha Servicio\`)
      ${whereSql}
      ORDER BY ${orderCol} ${orderDir}, dr.IdRecibo DESC
      LIMIT ? OFFSET ?
    `;

    const [recibos] = await pool.query(queryRecibos, [...params, limitNum, offsetNum]);

    if (!recibos.length) {
      return res.json({ total: 0, limit: limitNum, offset: offsetNum, rows: [] });
    }

    const idRecibos = recibos.map(r => r.IdRecibo);

    // Agregación de servicios para estos recibos
    const [aggRows] = await pool.query(`
      SELECT 
        ds.IdRecibo,
        MIN(ds.\`Hora Inicio\`) as fecha_servicio,
        MAX(ds.\`Hora Inicio\`) as max_hora,
        COUNT(*) as n_servicios,
        SUM(COALESCE(ds.Cantidad, 0) * COALESCE(ds.\`Valor Unitario\`, 0)) as subtotal,
        MAX(IF(ds.Estado = 'Blue', 3, ds.Validacion)) as max_validacion,
        SUBSTRING_INDEX(GROUP_CONCAT(ds.PL1 ORDER BY ds.\`Hora Inicio\` DESC, ds.IdServicio DESC SEPARATOR '|||'), '|||', 1) as PL1_latest,
        SUBSTRING_INDEX(GROUP_CONCAT(ds.Transportadora ORDER BY ds.\`Hora Inicio\` DESC, ds.IdServicio DESC SEPARATOR '|||'), '|||', 1) as transportadora_latest,
        SUBSTRING_INDEX(GROUP_CONCAT(ds.Proveedor ORDER BY ds.\`Hora Inicio\` DESC, ds.IdServicio DESC SEPARATOR '|||'), '|||', 1) as proveedor_latest,
        SUBSTRING_INDEX(GROUP_CONCAT(ds.Area ORDER BY ds.\`Hora Inicio\` DESC, ds.IdServicio DESC SEPARATOR '|||'), '|||', 1) as area_latest
      FROM Dynamic_Servicios ds
      WHERE ds.IdRecibo IN (?)
      GROUP BY ds.IdRecibo
    `, [idRecibos]);

    const areaIds = [...new Set(aggRows.map(a => a.area_latest).filter(Boolean))];
    const transpIds = [...new Set(aggRows.map(a => a.transportadora_latest).filter(Boolean))];
    const provIds = [...new Set(aggRows.map(a => a.proveedor_latest).filter(Boolean))];
    const placaIds = [...new Set(aggRows.map(a => a.PL1_latest).filter(Boolean))];

    // Nombres de área, transportadora, proveedor y placa: cuatro consultas en paralelo
    const sinFilas = Promise.resolve([[]]);
    const [[areas], [transps], [provs], [placas], impuestos] = await Promise.all([
      areaIds.length > 0 ? pool.query('SELECT ID, AREA FROM Config_Area WHERE ID IN (?)', [areaIds]) : sinFilas,
      transpIds.length > 0 ? pool.query('SELECT ID, Transportadora FROM Maestro_Transportadora WHERE ID IN (?)', [transpIds]) : sinFilas,
      provIds.length > 0 ? pool.query('SELECT ID, Proveedor FROM Maestro_Proveedor WHERE ID IN (?)', [provIds]) : sinFilas,
      placaIds.length > 0 ? pool.query('SELECT ID, Placa FROM Maestro_Placas WHERE ID IN (?)', [placaIds]) : sinFilas,
      getImpuestos()
    ]);

    // Confirmación de datos del cliente (recibos RECAUDO): la última de cada recibo
    const idsRecaudo = recibos.filter(r => String(r.modalidad || '').toUpperCase() === 'RECAUDO').map(r => r.IdRecibo);
    const confMap = {};
    if (idsRecaudo.length) {
      const [confRows] = await pool.query(
        `SELECT c.IdRecibo, c.tipo, c.estado_correccion FROM Dynamic_Recibos_Confirmacion c
          JOIN (SELECT IdRecibo, MAX(id) AS id FROM Dynamic_Recibos_Confirmacion WHERE IdRecibo IN (?) GROUP BY IdRecibo) u ON u.id = c.id`,
        [idsRecaudo]
      );
      confRows.forEach(c => { confMap[c.IdRecibo] = confirmacionRecibo.estadoCorto({ tipo: c.tipo, estadoCorreccion: c.estado_correccion }); });
    }

    const areaMap = Object.fromEntries(areas.map(a => [a.ID, a.AREA]));
    const transpMap = Object.fromEntries(transps.map(t => [t.ID, t.Transportadora]));
    const provMap = Object.fromEntries(provs.map(p => [p.ID, p.Proveedor]));
    const placaMap = Object.fromEntries(placas.map(p => [p.ID, p.Placa]));
    const aggMap = Object.fromEntries(aggRows.map(a => [a.IdRecibo, a]));

    const meses = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];

    const data = recibos.map(dr => {
      const agg = aggMap[dr.IdRecibo] || {};
      const estado = estadoDeValidacion(agg.max_validacion);
      const subtotal = Math.round(Number(agg.subtotal || 0));
      const iva = Math.round(subtotal * (impuestos.iva || 0.19));
      const retefuente = dr.retefuente_flag === 'V' ? Math.round(subtotal * (impuestos.reteFuente || 0.04)) : 0;
      const reteiva = dr.reteiva_flag === 'V' ? Math.round(iva * (impuestos.reteIva || 0.15)) : 0;
      const opKey = String(dr.operacion || '').trim().toLowerCase();
      const icaRate = impuestos.reteIcaMap[opKey] || 0;
      const reteica = dr.reteica_flag === 'V' ? Math.round(subtotal * icaRate) : 0;
      const total = subtotal + iva - retefuente - reteiva - reteica;

      const maxHora = agg.max_hora ? new Date(agg.max_hora) : new Date(dr.fecha_registro);
      const monthNum = maxHora.getMonth() + 1;
      const day = maxHora.getDate();
      const quincena = dr.quincena_nombre || `${monthNum}. ${meses[monthNum - 1]} ${day > 15 ? 'Q2' : 'Q1'}`;

      return {
        estado,
        mes: `${monthNum}. ${meses[monthNum - 1]}`,
        quincena,
        dia: String(day).padStart(2, '0'),
        fecha_servicio: agg.fecha_servicio || dr.fecha_registro,
        regional: dr.regional || '',
        operacion: dr.operacion || '',
        idrecibo: dr.IdRecibo,
        consecutivo_recibo: dr.consecutivo_recibo || '',
        confirmacion: String(dr.modalidad || '').toUpperCase() === 'RECAUDO' ? (confMap[dr.IdRecibo] || 'Sin confirmar') : '',
        n_servicios: Number(agg.n_servicios || 0),
        modalidad: dr.modalidad || '',
        area: areaMap[agg.area_latest] || agg.area_latest || '',
        transportadora: transpMap[agg.transportadora_latest] || agg.transportadora_latest || '',
        proveedor: provMap[agg.proveedor_latest] || agg.proveedor_latest || '',
        placa: placaMap[agg.PL1_latest] || dr.recibo_placa || '',
        subtotal,
        iva,
        retefuente,
        reteiva,
        reteica,
        total,
        cliente_credito: dr.cliente_credito || '',
        categoria: dr.categoria || '',
        nit: dr.nit || '',
        nombres: dr.nombres || '',
        telefono: dr.telefono || '',
        email: dr.email || '',
        usuario: dr.usuario || '',
        fecha_registro: dr.fecha_registro
      };
    });

    res.json({
      total: data.length,
      limit: limitNum,
      offset: offsetNum,
      rows: data
    });
  } catch (err) {
    console.error('[facturacion] GET /api/recibos:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/recibos/metricas ────────────────────────────────────────────────
router.get('/api/recibos/metricas', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoFacturacion(usuario, 'Recibos') 
                || await computarAccesoFacturacion(usuario, 'Servicios');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const {
      desde,
      hasta,
      modalidad,
      anio,
      regional,
      operacion,
      mes,
      quincena,
      dia,
      usuarioRecibo,
      clienteAFacturar,
      confirmacion,
      q
    } = req.query;

    const commonWhere = [];
    const commonParams = [];

    if (!acceso.sinFiltro) {
      if (!acceso.operacionesFiltro || !acceso.operacionesFiltro.length) {
        return res.json({ modalidades: [], regionalesOps: [], fechas: [], clientes: [], usuarios: [] });
      }
      commonWhere.push(`dr.\`Operación\` IN (${acceso.operacionesFiltro.map(() => '?').join(',')})`);
      commonParams.push(...acceso.operacionesFiltro);
    }

    if (desde) {
      commonWhere.push('dr.`Fecha Servicio` >= ?');
      commonParams.push(desde.length <= 10 ? `${desde} 00:00:00` : desde);
    }
    if (hasta) {
      commonWhere.push('dr.`Fecha Servicio` <= ?');
      commonParams.push(hasta.length <= 10 ? `${hasta} 23:59:59` : hasta);
    }

    const anioFiltro = (typeof anio === 'undefined' || anio === null || anio === '') ? (desde || hasta ? 'todos' : String(anioActualBogota())) : anio;
    let anioNum = null;
    if (anioFiltro !== 'todos') {
      anioNum = parseInt(anioFiltro, 10) || anioActualBogota();
      commonWhere.push('dr.`Fecha Servicio` >= ? AND dr.`Fecha Servicio` <= ?');
      commonParams.push(`${anioNum}-01-01 00:00:00`, `${anioNum}-12-31 23:59:59`);
    }

    if (regional && regional !== 'todas') {
      commonWhere.push('mo.REGIONAL = ?');
      commonParams.push(regional);
    }
    if (operacion && operacion !== 'todas') {
      commonWhere.push('dr.`Operación` = ?');
      commonParams.push(operacion);
    }
    if (mes && mes !== 'todos') {
      commonWhere.push(sqlFiltroMes('dr.`Fecha Servicio`', mes, anioNum, commonParams));
    }
    // Quincena: se convierte en rangos de fecha (se aplica a todas las agrupaciones menos Meses/Quincenas)
    const rangosQ = (quincena && quincena !== 'todas') ? await rangosQuincena(quincena, anioNum) : null;
    if (usuarioRecibo && usuarioRecibo !== 'todos') {
      commonWhere.push('dr.Usuario = ?');
      commonParams.push(usuarioRecibo);
    }
    const filtroConfMet = await sqlFiltroConfirmacion(confirmacion, acceso);
    if (filtroConfMet) commonWhere.push(filtroConfMet);
    if (clienteAFacturar && clienteAFacturar !== 'todos') {
      commonWhere.push('dr.`Cliente a Facturar` = ?');
      commonParams.push(clienteAFacturar);
    }
    // Color (Estado del recibo): aplica a todas las agrupaciones
    const filtroEstado = sqlEstadoRecibo(req.query.estado);
    if (filtroEstado) commonWhere.push(filtroEstado);

    if (q && q.trim()) {
      const qLike = `%${q.trim()}%`;
      const qCond = `(
        dr.IdRecibo LIKE ? 
        OR dr.\`Consecutivo Recibo\` LIKE ? 
        OR dr.Placa LIKE ? 
        OR dr.\`Cliente a Facturar\` LIKE ? 
        OR CAST(dr.Nit AS CHAR) LIKE ?
        OR ${SQL_BUSQUEDA_SERVICIOS_RECIBO}
      )`;
      const qParams = Array(5 + PARAMS_BUSQUEDA_SERVICIOS_RECIBO).fill(qLike);
      // Pre-resolver IdRecibo UNA sola vez para no repetir el LIKE + EXISTS en las 6 consultas
      const preWhere = [...commonWhere, qCond];
      const preParams = [...commonParams, ...qParams];
      const [matchRows] = await pool.query(
        `SELECT dr.IdRecibo
         FROM Dynamic_Recibos dr
         LEFT JOIN Maestro_Operaciones mo ON dr.\`Operación\` = mo.OPERACIÓN
         WHERE ${preWhere.join(' AND ')}
         LIMIT 2001`,
        preParams
      );
      if (!matchRows.length) {
        return res.json({ modalidades: [], regionalesOps: [], fechas: [], dias: [], clientes: [], usuarios: [] });
      }
      if (matchRows.length <= 2000) {
        const ids = matchRows.map(r => r.IdRecibo);
        commonWhere.push(`dr.IdRecibo IN (${ids.map(() => '?').join(',')})`);
        commonParams.push(...ids);
      } else {
        commonWhere.push(qCond);
        commonParams.push(...qParams);
      }
    }

    const impuestos = await getImpuestos();
    const ivaTax = impuestos.iva || 0.19;
    const reteFuenteTax = impuestos.reteFuente || 0.04;
    const reteIvaTax = impuestos.reteIva || 0.15;
    let reteIcaCaseSql = 'CASE ';
    for (const [op, p] of Object.entries(impuestos.reteIcaMap || {})) {
      reteIcaCaseSql += `WHEN LOWER(TRIM(dr.\`Operación\`)) = ${pool.escape(op)} THEN ${Number(p)} `;
    }
    reteIcaCaseSql += 'ELSE 0 END';

    const subtotalExpr = '(COALESCE(ds.Cantidad, 0) * COALESCE(ds.`Valor Unitario`, 0))';
    const ivaExpr = `(${subtotalExpr} * ${ivaTax})`;
    const rfExpr = `(CASE WHEN dr.Retefuente = 'V' THEN ${subtotalExpr} * ${reteFuenteTax} ELSE 0 END)`;
    const riExpr = `(CASE WHEN dr.ReteIVA = 'V' THEN ${ivaExpr} * ${reteIvaTax} ELSE 0 END)`;
    const rcExpr = `(CASE WHEN dr.ReteICA = 'V' THEN ${subtotalExpr} * (${reteIcaCaseSql}) ELSE 0 END)`;
    const totalExpr = `(${subtotalExpr} + ${ivaExpr} - ${rfExpr} - ${riExpr} - ${rcExpr})`;

    // 1. Agrupación por Modalidad (incluye quincena si existe)
    const modWhere = [...commonWhere];
    const modParams = [...commonParams];
    if (rangosQ) {
      modWhere.push(sqlRangosFecha('dr.`Fecha Servicio`', rangosQ, modParams));
    }
    const diaMod = sqlFiltroDia('dr.`Fecha Servicio`', dia, modParams);
    if (diaMod) modWhere.push(diaMod);
    const whereSqlMod = modWhere.length ? `WHERE ${modWhere.join(' AND ')}` : '';
    const q_modRows = pool.query(`
      SELECT 
        COALESCE(dr.Modalidad, 'SIN MODALIDAD') as modalidad,
        COUNT(DISTINCT dr.IdRecibo) as totalCount,
        ROUND(SUM(${subtotalExpr})) as sumSubtotal,
        ROUND(SUM(${totalExpr})) as sumTotal
      FROM Dynamic_Recibos dr
      LEFT JOIN Dynamic_Servicios ds ON ds.IdRecibo = dr.IdRecibo
      LEFT JOIN Maestro_Operaciones mo ON dr.\`Operación\` = mo.OPERACIÓN
      ${whereSqlMod}
      GROUP BY dr.Modalidad
    `, modParams);

    // 2. Agrupaciones para desplegables (incluye quincena y modalidad)
    const dropdownWhere = [...commonWhere];
    const dropdownParams = [...commonParams];
    if (rangosQ) {
      dropdownWhere.push(sqlRangosFecha('dr.`Fecha Servicio`', rangosQ, dropdownParams));
    }
    const diaDropdown = sqlFiltroDia('dr.`Fecha Servicio`', dia, dropdownParams);
    if (diaDropdown) dropdownWhere.push(diaDropdown);
    if (modalidad && modalidad !== 'todas') {
      dropdownWhere.push('dr.Modalidad = ?');
      dropdownParams.push(modalidad);
    }
    const whereSqlDropdowns = dropdownWhere.length ? `WHERE ${dropdownWhere.join(' AND ')}` : '';

    const q_opsRows = pool.query(`
      SELECT 
        COALESCE(mo.REGIONAL, 'SIN REGIONAL') as regional,
        dr.\`Operación\` as operacion,
        COUNT(DISTINCT dr.IdRecibo) as totalCount,
        ROUND(SUM(${subtotalExpr})) as sumSubtotal,
        ROUND(SUM(${totalExpr})) as sumTotal
      FROM Dynamic_Recibos dr
      LEFT JOIN Dynamic_Servicios ds ON ds.IdRecibo = dr.IdRecibo
      LEFT JOIN Maestro_Operaciones mo ON dr.\`Operación\` = mo.OPERACIÓN
      ${whereSqlDropdowns}
      GROUP BY mo.REGIONAL, dr.\`Operación\`
    `, dropdownParams);

    // Agrupación Meses & Quincenas (NO debe filtrar por mf.Quincena para mostrar todas las quincenas)
    const fechasWhere = [...commonWhere];
    const fechasParams = [...commonParams];
    if (modalidad && modalidad !== 'todas') {
      fechasWhere.push('dr.Modalidad = ?');
      fechasParams.push(modalidad);
    }
    const whereSqlFechas = fechasWhere.length ? `WHERE ${fechasWhere.join(' AND ')}` : '';

    // Se agrupa primero por día y luego se cruza con Maestro_Fechas. Cada recibo tiene una
    // sola Fecha, así que sumar los conteos por día da el mismo total de recibos distintos.
    const q_fechasRows = pool.query(`
      SELECT
        MONTH(t.dia) as mes,
        mf.Quincena as quincena,
        CAST(SUM(t.totalCount) AS UNSIGNED) as totalCount,
        ROUND(SUM(t.sumSubtotal)) as sumSubtotal,
        ROUND(SUM(t.sumTotal)) as sumTotal
      FROM (
        SELECT
          DATE(dr.\`Fecha Servicio\`) as dia,
          COUNT(DISTINCT dr.IdRecibo) as totalCount,
          SUM(${subtotalExpr}) as sumSubtotal,
          SUM(${totalExpr}) as sumTotal
        FROM Dynamic_Recibos dr
        LEFT JOIN Dynamic_Servicios ds ON ds.IdRecibo = dr.IdRecibo
        LEFT JOIN Maestro_Operaciones mo ON dr.\`Operación\` = mo.OPERACIÓN
        ${whereSqlFechas}
        GROUP BY DATE(dr.\`Fecha Servicio\`)
      ) t
      LEFT JOIN Maestro_Fechas mf ON mf.Fecha = t.dia
      GROUP BY MONTH(t.dia), mf.Quincena
    `, fechasParams);

    // Días de la quincena escogida (filtro Día): todos los filtros menos el propio Día
    const diasWhere = [...fechasWhere];
    const diasParams = [...fechasParams];
    if (rangosQ) diasWhere.push(sqlRangosFecha('dr.`Fecha Servicio`', rangosQ, diasParams));
    const q_diasRows = rangosQ ? pool.query(`
      SELECT DATE_FORMAT(t.dia, '%Y-%m-%d') as dia, t.totalCount, ROUND(t.sumSubtotal) as sumSubtotal, ROUND(t.sumTotal) as sumTotal
      FROM (
        SELECT
          DATE(dr.\`Fecha Servicio\`) as dia,
          COUNT(DISTINCT dr.IdRecibo) as totalCount,
          SUM(${subtotalExpr}) as sumSubtotal,
          SUM(${totalExpr}) as sumTotal
        FROM Dynamic_Recibos dr
        LEFT JOIN Dynamic_Servicios ds ON ds.IdRecibo = dr.IdRecibo
        LEFT JOIN Maestro_Operaciones mo ON dr.\`Operación\` = mo.OPERACIÓN
        WHERE ${diasWhere.join(' AND ')}
        GROUP BY DATE(dr.\`Fecha Servicio\`)
      ) t
      ORDER BY t.dia
    `, diasParams) : Promise.resolve([[]]);

    const q_cliRows = pool.query(`
      SELECT 
        dr.\`Cliente a Facturar\` as cliente,
        COUNT(DISTINCT dr.IdRecibo) as totalCount,
        ROUND(SUM(${subtotalExpr})) as sumSubtotal,
        ROUND(SUM(${totalExpr})) as sumTotal
      FROM Dynamic_Recibos dr
      LEFT JOIN Dynamic_Servicios ds ON ds.IdRecibo = dr.IdRecibo
      LEFT JOIN Maestro_Operaciones mo ON dr.\`Operación\` = mo.OPERACIÓN
      ${whereSqlDropdowns} AND dr.\`Cliente a Facturar\` IS NOT NULL AND dr.\`Cliente a Facturar\` != ''
      GROUP BY dr.\`Cliente a Facturar\`
      ORDER BY dr.\`Cliente a Facturar\` ASC
    `, dropdownParams);

    const q_userRows = pool.query(`
      SELECT 
        dr.Usuario as usuario,
        COUNT(DISTINCT dr.IdRecibo) as totalCount,
        ROUND(SUM(${subtotalExpr})) as sumSubtotal,
        ROUND(SUM(${totalExpr})) as sumTotal
      FROM Dynamic_Recibos dr
      LEFT JOIN Dynamic_Servicios ds ON ds.IdRecibo = dr.IdRecibo
      LEFT JOIN Maestro_Operaciones mo ON dr.\`Operación\` = mo.OPERACIÓN
      ${whereSqlDropdowns} AND dr.Usuario IS NOT NULL AND dr.Usuario != ''
      GROUP BY dr.Usuario
      ORDER BY totalCount DESC
      LIMIT 100
    `, dropdownParams);

    // Las cinco agrupaciones se consultan en paralelo
    const [[modRows], [opsRows], [fechasRows], [cliRows], [userRows], [diasRows]] = await Promise.all([
      q_modRows, q_opsRows, q_fechasRows, q_cliRows, q_userRows, q_diasRows
    ]);

    res.json({
      modalidades: modRows,
      regionalesOps: opsRows,
      fechas: fechasRows,
      dias: diasRows,
      clientes: cliRows,
      usuarios: userRows
    });
  } catch (err) {
    console.error('[facturacion] GET /api/recibos/metricas:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/recibos/sugerir-retenciones (Retefuente/ReteIVA/ReteICA sugeridos) ──
// IMPORTANTE: debe ir antes de GET /api/recibos/:idRecibo, si no Express la
// interpreta como idRecibo="sugerir-retenciones".
router.get('/api/recibos/sugerir-retenciones', async (req, res) => {
  try {
    const { usuario, nit, operacion, subtotal } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoFacturacion(usuario, 'Recibos')
                || await computarAccesoFacturacion(usuario, 'Servicios');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    let clienteFlags = {};
    if (nit) {
      const [rows] = await pool.execute(
        'SELECT RTSERVIC as rtservic, RTIVA as rtiva, RTICA as rtica FROM Maestro_Clientes WHERE `Código` = ? LIMIT 1',
        [parseInt(nit, 10)]
      );
      if (rows.length) {
        clienteFlags = { RTSERVIC: rows[0].rtservic, RTIVA: rows[0].rtiva, RTICA: rows[0].rtica };
      }
    }

    const impuestos = await getImpuestos();
    const sugerencia = sugerirRetenciones(
      { nit: nit ? parseInt(nit, 10) : null, operacion, subtotal: subtotal || 0 },
      clienteFlags,
      impuestos
    );
    res.json(sugerencia);
  } catch (err) {
    console.error('[facturacion] GET /api/recibos/sugerir-retenciones:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/recibos/:idRecibo ───────────────────────────────────────────────
// ── Confirmación de datos del cliente (enlace público del recibo RECAUDO) ─────────
// GET: evidencia de la última confirmación o corrección. POST aplicar / rechazar: Facturación valida la
// corrección (roles de Config_Parametros facturacion / Confirmación de datos).
async function reciboParaConfirmacion(req, res) {
  const acceso = await computarAccesoFacturacion(req.query.usuario, 'Recibos');
  if (!acceso) { res.status(403).json({ error: 'No autorizado' }); return null; }
  const [rows] = await pool.query(
    `SELECT dr.IdRecibo, dr.\`Consecutivo Recibo\` AS consecutivo, dr.\`Operación\` AS operacion, dr.Modalidad, dr.Nit, dr.Telefono, dr.Email
       FROM Dynamic_Recibos dr WHERE dr.IdRecibo = ? LIMIT 1`, [req.params.idRecibo]
  );
  if (!rows.length) { res.status(404).json({ error: 'Recibo no encontrado' }); return null; }
  const recibo = rows[0];
  if (!acceso.sinFiltro && !(acceso.operacionesFiltro || []).some(o => normalizarTexto(o) === normalizarTexto(recibo.operacion))) {
    res.status(403).json({ error: 'No autorizado para este recibo' }); return null;
  }
  return { acceso, recibo };
}

router.get('/api/recibos/:idRecibo/confirmacion', async (req, res) => {
  try {
    const x = await reciboParaConfirmacion(req, res);
    if (!x) return;
    const { acceso, recibo } = x;
    const aplica = await confirmacionRecibo.aplicaRecibo({ Modalidad: recibo.Modalidad, 'Operación': recibo.operacion });
    const ultima = await confirmacionRecibo.ultima(recibo.IdRecibo);
    let clienteCorregido = null;
    if (ultima && ultima.datosCorregidos && ultima.datosCorregidos.nit) {
      const [cli] = await pool.execute('SELECT `Razón social` AS razonSocial FROM Maestro_Clientes WHERE `Código` = ? LIMIT 1', [Number(ultima.datosCorregidos.nit)]);
      clienteCorregido = { existe: !!cli.length, razonSocial: cli.length ? cli[0].razonSocial : '' };
    }
    res.json({
      aplica, modalidad: recibo.Modalidad, estado: recibo.Modalidad === 'RECAUDO' ? confirmacionRecibo.estadoCorto(ultima) : '',
      ultima, clienteCorregido, puedeValidar: await confirmacionRecibo.puedeValidar(acceso.rol),
      actual: { nit: recibo.Nit != null ? String(recibo.Nit) : '', telefono: recibo.Telefono || '', correo: recibo.Email || '' },
    });
  } catch (err) {
    console.error('[facturacion] GET /api/recibos/:idRecibo/confirmacion:', err);
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/recibos/:idRecibo/confirmacion/:accion(aplicar|rechazar)', async (req, res) => {
  try {
    const x = await reciboParaConfirmacion(req, res);
    if (!x) return;
    const { acceso, recibo } = x;
    if (!(await confirmacionRecibo.puedeValidar(acceso.rol))) return res.status(403).json({ error: 'Su rol no puede validar correcciones de datos.' });
    const ultima = await confirmacionRecibo.ultima(recibo.IdRecibo);
    if (!ultima || ultima.tipo !== 'Corregido' || ultima.estadoCorreccion !== 'Pendiente') {
      return res.status(409).json({ error: 'Este recibo no tiene una corrección pendiente.' });
    }
    const ctx = auditoria.contexto(req, acceso);
    const usuarioVal = String(acceso.usuarioId || req.query.usuario).slice(0, 50);
    const ahora = formatearAhoraBogota();
    const meta = { modulo: 'facturacion', seccion: 'Recibos', referencia: recibo.consecutivo || recibo.IdRecibo };

    if (req.params.accion === 'rechazar') {
      const nota = String((req.body && req.body.nota) || '').trim().slice(0, 500);
      if (nota.length < 3) return res.status(400).json({ error: 'Escriba el motivo del rechazo.' });
      await auditoria.editarFila(ctx, { ...meta, tabla: 'Dynamic_Recibos_Confirmacion', llave: 'id', registroId: ultima.id, motivo: 'Corrección de datos rechazada' },
        (conn) => conn.execute(
          "UPDATE Dynamic_Recibos_Confirmacion SET estado_correccion = 'Rechazada', revisado_por = ?, fecha_revision = ?, nota_revision = ? WHERE id = ? AND estado_correccion = 'Pendiente'",
          [usuarioVal, ahora, nota, ultima.id]
        ));
      return res.json({ ok: true });
    }

    // Aplicar: Nit (crea el cliente si no existe), correo y teléfono al recibo; razón social al cliente si se pide
    const d = ultima.datosCorregidos || {};
    const nit = Number(d.nit);
    if (!Number.isFinite(nit) || nit <= 0) return res.status(400).json({ error: 'El Nit corregido no es válido.' });
    const [cli] = await pool.execute('SELECT `Razón social` AS razonSocial FROM Maestro_Clientes WHERE `Código` = ? LIMIT 1', [nit]);
    let clienteCreado = false;
    if (!cli.length) {
      const ubicacion = await ubicacionClienteDeOperacion(recibo.operacion);
      await pool.execute(
        `INSERT INTO Maestro_Clientes (
          \`Solicitar Actualización\`, \`Código\`, \`Razón social\`, \`RTICA\`, \`RTIVA\`, \`RTSERVIC\`,
          \`Fecha última venta\`, \`Depto/Estado\`, \`Ciudad\`, \`Dirección 1\`, \`Telefono\`, \`Desc. condicion de pago\`,
          \`Correo F.E.\`, \`Buscar Cliente\`, \`Usuario\`, \`Fecha Registro\`, \`Observaciones\`
        ) VALUES ('NUEVO', ?, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?, 'CONTADO', ?, ?, ?, ?, ?)`,
        [nit, d.nombre, ahora.slice(0, 10), ubicacion.deptoEstado || null, ubicacion.ciudad || null, ubicacion.direccion1 || null,
          d.telefono, d.correo, `${nit} ** ${d.nombre}`, usuarioVal, ahora,
          `Creado desde la corrección de datos del recibo ${recibo.consecutivo || recibo.IdRecibo}`]
      );
      await auditoria.registrarCreacionEn(pool, ctx, { ...meta, tabla: 'Maestro_Clientes', llave: 'Código', registroId: nit, motivo: 'Cliente creado desde la corrección de datos del recibo' });
      clienteCreado = true;
    } else if (req.body && req.body.actualizarRazon && normalizarTexto(cli[0].razonSocial) !== normalizarTexto(d.nombre)) {
      await auditoria.editarFila(ctx, { ...meta, tabla: 'Maestro_Clientes', llave: 'Código', registroId: nit, motivo: 'Razón social corregida por el cliente en el recibo' },
        (conn) => conn.execute('UPDATE Maestro_Clientes SET `Razón social` = ?, `Buscar Cliente` = ? WHERE `Código` = ?', [d.nombre, `${nit} ** ${d.nombre}`, nit]));
    }

    await auditoria.editarFila(ctx, { ...meta, tabla: 'Dynamic_Recibos', llave: 'IdRecibo', registroId: recibo.IdRecibo, motivo: 'Corrección de datos del cliente aplicada' },
      (conn) => conn.execute('UPDATE Dynamic_Recibos SET Nit = ?, Email = ?, Telefono = ? WHERE IdRecibo = ?', [nit, d.correo, d.telefono, recibo.IdRecibo]));
    await recalcularRetencionesRecibo(recibo.IdRecibo);
    await auditoria.editarFila(ctx, { ...meta, tabla: 'Dynamic_Recibos_Confirmacion', llave: 'id', registroId: ultima.id, motivo: 'Corrección de datos aplicada' },
      (conn) => conn.execute(
        "UPDATE Dynamic_Recibos_Confirmacion SET estado_correccion = 'Aplicada', revisado_por = ?, fecha_revision = ? WHERE id = ? AND estado_correccion = 'Pendiente'",
        [usuarioVal, ahora, ultima.id]
      ));
    res.json({ ok: true, clienteCreado });
  } catch (err) {
    console.error('[facturacion] POST /api/recibos/:idRecibo/confirmacion:', err);
    res.status(500).json({ error: err.message });
  }
});

router.get('/api/recibos/:idRecibo', async (req, res) => {
  try {
    const { usuario } = req.query;
    const { idRecibo } = req.params;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    if (!idRecibo) return res.status(400).json({ error: 'idRecibo requerido' });

    const acceso = await computarAccesoFacturacion(usuario, 'Recibos') 
                || await computarAccesoFacturacion(usuario, 'Servicios');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [reciboRows] = await pool.query(`
      SELECT
        dr.*,
        mo.REGIONAL as regionalNombre,
        mc.\`Razón social\` as razonSocial,
        mc.\`Buscar Cliente\` as buscarCliente,
        ccs.Categoria as categoriaNombre
      FROM Dynamic_Recibos dr
      LEFT JOIN Maestro_Operaciones mo ON mo.OPERACIÓN = dr.\`Operación\`
      LEFT JOIN Maestro_Clientes mc ON mc.\`Código\` = dr.Nit
      LEFT JOIN Config_Categoria_Serv ccs ON ccs.Id = dr.Categoria
      WHERE dr.IdRecibo = ?
      LIMIT 1
    `, [idRecibo]);

    if (!reciboRows.length) {
      return res.status(404).json({ error: 'Recibo no encontrado' });
    }

    const recibo = reciboRows[0];

    if (!acceso.sinFiltro && acceso.operacionesFiltro && !acceso.operacionesFiltro.includes(recibo['Operación'])) {
      return res.status(403).json({ error: 'No autorizado para ver este recibo' });
    }

    const [servicios] = await pool.query(`
      SELECT
        s.*,
        ca.Actividad as actividadNombre,
        ar.AREA as areaNombre,
        mp.Placa as placaNombre,
        mt.Transportadora as transportadoraNombre,
        (SELECT GROUP_CONCAT(mprov.Proveedor ORDER BY FIND_IN_SET(mprov.ID, REPLACE(s.Proveedor, ' ', '')) SEPARATOR ', ')
         FROM Maestro_Proveedor mprov WHERE FIND_IN_SET(mprov.ID, REPLACE(s.Proveedor, ' ', ''))) as proveedorNombres
      FROM Dynamic_Servicios s
      LEFT JOIN Config_Actividad ca ON s.Actividad = ca.ID
      LEFT JOIN Config_Area ar ON s.Area = ar.ID
      LEFT JOIN Maestro_Placas mp ON s.PL1 = mp.ID
      LEFT JOIN Maestro_Transportadora mt ON s.Transportadora = mt.ID
      WHERE s.IdRecibo = ?
      ORDER BY s.\`Hora Inicio\` ASC, s.IdServicio ASC
    `, [idRecibo]);

    const impuestos = await getImpuestos();
    let subtotalTotal = 0;
    let ivaTotal = 0;
    let rfTotal = 0;
    let riTotal = 0;
    let rcTotal = 0;

    const serviciosCalculados = servicios.map(s => {
      const calc = calcularTotalesServicio({
        cantidad: s.Cantidad,
        valorUnitario: s['Valor Unitario'],
        retefuente: recibo.Retefuente,
        reteIVA: recibo.ReteIVA,
        reteICA: recibo.ReteICA,
        operacion: recibo['Operación']
      }, impuestos);

      subtotalTotal += calc.valorBase;
      ivaTotal += calc.iva;
      rfTotal += calc.valorReteFuente;
      riTotal += calc.valorReteIVA;
      rcTotal += calc.valorReteICA;

      return {
        ...s,
        ...calc
      };
    });

    const granTotal = subtotalTotal + ivaTotal - rfTotal - riTotal - rcTotal;

    res.json({
      recibo,
      servicios: serviciosCalculados,
      totales: {
        subtotal: subtotalTotal,
        iva: ivaTotal,
        retefuente: rfTotal,
        reteiva: riTotal,
        reteica: rcTotal,
        total: granTotal
      }
    });
  } catch (err) {
    console.error('[facturacion] GET /api/recibos/:idRecibo:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// ── CRUD DE RECIBOS (Agregar / Editar / Eliminar) ─────────────────────────────
// ══════════════════════════════════════════════════════════════════════════════

// Roles con permiso para editar libremente (sin el bloqueo por Estado=Green) y
// para tocar ReteIVA/ReteICA, replicando la regla de negocio definida por el usuario.
// Permisos de Recibos: Config_Parametros facturacion / Recibos (configFacturacion.js).

// Estado agregado del recibo según la validación de sus Servicios (Dynamic_Servicios.Validacion:
// Green=1, Yellow=2, resto=0; Azul cuenta 3 y predomina), igual lógica que GET /api/recibos.
async function obtenerEstadoRecibo(idRecibo) {
  const [rows] = await pool.query(
    `SELECT MAX(${SQL_VALIDACION_RECIBO}) as maxValidacion FROM Dynamic_Servicios WHERE IdRecibo = ?`,
    [idRecibo]
  );
  return estadoDeValidacion(rows.length ? rows[0].maxValidacion : null);
}

async function obtenerSubtotalRecibo(idRecibo) {
  const [rows] = await pool.query(
    'SELECT SUM(COALESCE(Cantidad,0) * COALESCE(`Valor Unitario`,0)) as subtotal FROM Dynamic_Servicios WHERE IdRecibo = ?',
    [idRecibo]
  );
  return Number(rows[0] && rows[0].subtotal) || 0;
}

async function obtenerFlagsCliente(nit) {
  if (!nit) return {};
  const [rows] = await pool.execute(
    'SELECT RTSERVIC as rtservic, RTIVA as rtiva, RTICA as rtica FROM Maestro_Clientes WHERE `Código` = ? LIMIT 1',
    [nit]
  );
  if (!rows.length) return {};
  return { RTSERVIC: rows[0].rtservic, RTIVA: rows[0].rtiva, RTICA: rows[0].rtica };
}

// Determina los valores finales de Retefuente/ReteIVA/ReteICA a guardar:
// - Facturación/Sistema: si envían un valor explícito, se respeta (override manual);
//   si no lo envían, se usa el auto-calculado.
// - Los demás roles: siempre se recalcula automáticamente, sin importar lo que hayan enviado.
async function resolverRetenciones({ rolPrivilegiado, payload, nit, operacion, subtotal }) {
  const clienteFlags = await obtenerFlagsCliente(nit);
  const impuestos = await getImpuestos();
  const sugerido = sugerirRetenciones({ nit, operacion, subtotal }, clienteFlags, impuestos);

  const resolverCampo = (payloadVal, sugeridoVal) => {
    if (rolPrivilegiado && typeof payloadVal !== 'undefined') {
      return payloadVal === 'V' ? 'V' : null;
    }
    return sugeridoVal === 'V' ? 'V' : null;
  };

  return {
    retefuente: resolverCampo(payload.retefuente, sugerido.retefuente),
    reteiva: resolverCampo(payload.reteiva, sugerido.reteiva),
    reteica: resolverCampo(payload.reteica, sugerido.reteica)
  };
}

// Recalcula Retefuente/ReteIVA/ReteICA de un recibo RECAUDO con su subtotal real (suma de sus
// servicios), igual que las fórmulas de AppSheet. El recibo se crea con subtotal 0, así que las
// retenciones que dependen del valor (ReteICA y, para clientes no obligatorios, Fuente/IVA) solo
// quedan bien si se recalculan al agregar, editar, mover o eliminar servicios.
async function recalcularRetencionesRecibo(idRecibo) {
  if (!idRecibo) return;
  try {
    const [rows] = await pool.execute(
      'SELECT Modalidad, Nit, `Operación` AS operacion FROM Dynamic_Recibos WHERE IdRecibo = ? LIMIT 1',
      [idRecibo]
    );
    if (!rows.length || String(rows[0].Modalidad || '').toUpperCase() !== 'RECAUDO') return;
    const r = rows[0];
    const nit = r.Nit ? Number(r.Nit) : null;
    const subtotal = await obtenerSubtotalRecibo(idRecibo);
    const sug = sugerirRetenciones({ nit, operacion: r.operacion, subtotal }, await obtenerFlagsCliente(nit), await getImpuestos());
    await pool.execute(
      'UPDATE Dynamic_Recibos SET Retefuente = ?, ReteIVA = ?, ReteICA = ? WHERE IdRecibo = ?',
      [sug.retefuente === 'V' ? 'V' : null, sug.reteiva === 'V' ? 'V' : null, sug.reteica === 'V' ? 'V' : null, idRecibo]
    );
  } catch (err) {
    console.error('[facturacion] Error recalculando retenciones del recibo', idRecibo, err.message);
  }
}

// ── GET /api/clientes/buscar (búsqueda libre por Razón Social o Nit/Código) ─────
router.get('/api/clientes/buscar', async (req, res) => {
  try {
    const { usuario, q } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoFacturacion(usuario, 'Recibos')
                || await computarAccesoFacturacion(usuario, 'Servicios');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    if (!q || !q.trim() || q.trim().length < 2) return res.json([]);

    // Las columnas distinguen mayúsculas (utf8mb4_bin): se compara con utf8mb4_unicode_ci para
    // que no importen mayúsculas ni tildes.
    const qLike = `%${q.trim()}%`;
    const [rows] = await pool.execute(
      `SELECT \`Código\` as codigo, \`Razón social\` as razonSocial, Telefono as telefono,
              \`Correo F.E.\` as correoFE, \`Desc. condicion de pago\` as condicionPago,
              RTSERVIC as rtservic, RTIVA as rtiva, RTICA as rtica
       FROM Maestro_Clientes
       WHERE \`Buscar Cliente\` COLLATE utf8mb4_unicode_ci LIKE ?
          OR \`Razón social\` COLLATE utf8mb4_unicode_ci LIKE ?
          OR CAST(\`Código\` AS CHAR) LIKE ?
       ORDER BY \`Razón social\` ASC
       LIMIT 20`,
      [qLike, qLike, qLike]
    );
    res.json(rows);
  } catch (err) {
    console.error('[facturacion] GET /api/clientes/buscar:', err);
    res.status(500).json([]);
  }
});

// ── Cliente nuevo desde el formulario del Recibo ────────────────────────────────
// Código (NIT) solo números, sin dígito de verificación: empresas (empieza por 8 o 9) hasta
// 9 dígitos; cualquier otro hasta 11.
function validarCodigoClienteNuevo(raw) {
  const codigo = String(raw || '').trim();
  if (!/^[0-9]+$/.test(codigo) || Number(codigo) <= 0) return { error: 'El Código (NIT) es obligatorio y solo admite números.' };
  if (/^[89]/.test(codigo) && codigo.length > 9) {
    return { error: 'Un NIT que empieza por 8 o 9 no puede tener más de 9 dígitos. No escriba el dígito de verificación.' };
  }
  if (codigo.length > 11) return { error: 'El Código (NIT) no puede tener más de 11 dígitos.' };
  return { codigo: Number(codigo) };
}

const REGEX_CORREO_CLIENTE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Depto/Estado (ZONA), Ciudad (C.C.) y Dirección 1 (la Operación) para prellenar el cliente nuevo
async function ubicacionClienteDeOperacion(operacion) {
  const op = String(operacion || '').trim();
  const ubicacion = { deptoEstado: '', ciudad: '', direccion1: op };
  if (!op) return ubicacion;
  const [rows] = await pool.execute(
    'SELECT ZONA AS zona, `C.C.` AS cc FROM Maestro_Operaciones WHERE `OPERACIÓN` = ? LIMIT 1',
    [op]
  );
  if (rows.length) {
    ubicacion.deptoEstado = rows[0].zona || '';
    ubicacion.ciudad = rows[0].cc || '';
  }
  return ubicacion;
}

// ── GET /api/recibos/cliente-nuevo/ubicacion?operacion= ─────────────────────────
router.get('/api/recibos/cliente-nuevo/ubicacion', async (req, res) => {
  try {
    const { usuario, operacion } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Recibos');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    res.json(await ubicacionClienteDeOperacion(operacion));
  } catch (err) {
    console.error('[facturacion] GET /api/recibos/cliente-nuevo/ubicacion:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/recibos/cliente-nuevo (Crear cliente en Maestro_Clientes) ─────────
// Solicitar Actualización NUEVO, retenciones NULL, condición de pago CONTADO y Fecha última
// venta = hoy; Rut (Documento) opcional.
router.post('/api/recibos/cliente-nuevo', uploadServicio.single('documento'), async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Recibos');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const { codigo, error: errorCodigo } = validarCodigoClienteNuevo(req.body.codigo);
    if (errorCodigo) return res.status(400).json({ error: errorCodigo });

    const [existe] = await pool.execute(
      'SELECT `Razón social` AS razonSocial FROM Maestro_Clientes WHERE `Código` = ? LIMIT 1', [codigo]
    );
    if (existe.length) {
      return res.status(400).json({ error: `Ya existe un cliente con el código ${codigo}${existe[0].razonSocial ? ` (${existe[0].razonSocial})` : ''}.` });
    }

    const razonSocial = String(req.body.razonSocial || '').trim().toUpperCase();
    if (!razonSocial) return res.status(400).json({ error: 'La Razón social es obligatoria.' });
    const telefono = String(req.body.telefono || '').trim();
    if (!telefono) return res.status(400).json({ error: 'El Teléfono es obligatorio.' });
    const correoFE = String(req.body.correoFE || '').trim();
    if (!REGEX_CORREO_CLIENTE.test(correoFE)) return res.status(400).json({ error: 'El Correo F.E. es obligatorio y debe ser un correo electrónico válido.' });

    const ubicacion = await ubicacionClienteDeOperacion(req.body.operacion);
    const textoOpcional = (val, defecto) => {
      const v = String(val === undefined || val === null ? defecto : val).trim();
      return v || null;
    };
    const deptoEstado = textoOpcional(req.body.deptoEstado, ubicacion.deptoEstado);
    const ciudad = textoOpcional(req.body.ciudad, ubicacion.ciudad);
    const direccion1 = textoOpcional(req.body.direccion1, ubicacion.direccion1);
    const observaciones = textoOpcional(req.body.observaciones, '');

    const ahoraBogota = formatearAhoraBogota();
    let documento = null;
    if (req.file && req.file.buffer) {
      try {
        documento = await subirDocumentoCliente(codigo, req.file, ahoraBogota);
      } catch (storageErr) {
        console.error('[facturacion] Error subiendo el Rut del cliente nuevo:', storageErr.message);
        return res.status(500).json({ error: 'No se pudo subir el Documento Rut del Cliente. Intente de nuevo o créelo sin el documento.' });
      }
    }

    const buscarCliente = `${codigo} ** ${razonSocial}`;
    const usuarioVal = acceso.usuarioId || usuario;
    try {
      await pool.execute(
        `INSERT INTO Maestro_Clientes (
          \`Solicitar Actualización\`, \`Código\`, \`Razón social\`,
          \`RTICA\`, \`RTIVA\`, \`RTSERVIC\`,
          \`Fecha última venta\`, \`Depto/Estado\`, \`Ciudad\`, \`Dirección 1\`,
          \`Telefono\`, \`Desc. condicion de pago\`, \`Correo F.E.\`,
          \`Buscar Cliente\`, \`Usuario\`, \`Fecha Registro\`, \`Documento\`, \`Observaciones\`
        ) VALUES ('NUEVO', ?, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?, 'CONTADO', ?, ?, ?, ?, ?, ?)`,
        [
          codigo, razonSocial,
          ahoraBogota.slice(0, 10), deptoEstado, ciudad, direccion1,
          telefono, correoFE,
          buscarCliente, usuarioVal, ahoraBogota, documento, observaciones
        ]
      );
    } catch (dbErr) {
      if (dbErr.code === 'ER_DUP_ENTRY') return res.status(400).json({ error: `Ya existe un cliente con el código ${codigo}.` });
      throw dbErr;
    }

    res.json({ ok: true, codigo, razonSocial, telefono, correoFE, condicionPago: 'CONTADO', rtservic: null, rtiva: null, rtica: null });
  } catch (err) {
    console.error('[facturacion] POST /api/recibos/cliente-nuevo:', err);
    res.status(500).json({ error: err.message });
  }
});

// Clientes (Nit de Maestro_Placas + Razón social de Maestro_Clientes) registrados para la placa
// cuyo ID llega (Maestro_Placas.ID, el PL1 del servicio); busca todas las filas con esa Placa.
async function clientesSugeridosPorPlaca(idPlaca) {
  const [placaRows] = await pool.execute('SELECT Placa FROM Maestro_Placas WHERE ID = ? LIMIT 1', [idPlaca]);
  if (!placaRows.length || !placaRows[0].Placa) return { placa: null, clientes: [] };
  const [clientesRows] = await pool.execute(
    `SELECT DISTINCT mp.Nit as nit, mc.\`Razón social\` as razonSocial
     FROM Maestro_Placas mp
     LEFT JOIN Maestro_Clientes mc ON mc.\`Código\` = mp.Nit
     WHERE mp.Placa = ? AND mp.Nit IS NOT NULL`,
    [placaRows[0].Placa]
  );
  return { placa: placaRows[0].Placa, clientes: clientesRows };
}

// ── GET /api/clientes-sugeridos?placa=<ID> (recibo aún sin guardar: placa del ──
// ── servicio más reciente agregado en el formulario) ─────────────────────────
router.get('/api/clientes-sugeridos', async (req, res) => {
  try {
    const { usuario, placa } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoFacturacion(usuario, 'Recibos')
                || await computarAccesoFacturacion(usuario, 'Servicios');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    if (!placa) return res.json({ placa: null, clientes: [] });

    res.json(await clientesSugeridosPorPlaca(placa));
  } catch (err) {
    console.error('[facturacion] GET /api/clientes-sugeridos:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/recibos/:idRecibo/clientes-sugeridos (clientes sugeridos por la ──
// ── placa del servicio más reciente del recibo) ──────────────────────────────
router.get('/api/recibos/:idRecibo/clientes-sugeridos', async (req, res) => {
  try {
    const { usuario } = req.query;
    const { idRecibo } = req.params;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoFacturacion(usuario, 'Recibos')
                || await computarAccesoFacturacion(usuario, 'Servicios');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [servRows] = await pool.execute(
      'SELECT PL1 FROM Dynamic_Servicios WHERE IdRecibo = ? AND PL1 IS NOT NULL ORDER BY `Hora Inicio` DESC, IdServicio DESC LIMIT 1',
      [idRecibo]
    );
    if (!servRows.length) return res.json({ placa: null, clientes: [] });

    res.json(await clientesSugeridosPorPlaca(servRows[0].PL1));
  } catch (err) {
    console.error('[facturacion] GET /api/recibos/:idRecibo/clientes-sugeridos:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/categorias (Config_Categoria_Serv filtrado por Cliente a Facturar + Operación) ──
router.get('/api/categorias', async (req, res) => {
  try {
    const { usuario, clienteAFacturar, operacion } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoFacturacion(usuario, 'Recibos')
                || await computarAccesoFacturacion(usuario, 'Servicios');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    if (!clienteAFacturar || !operacion) return res.json([]);

    const [rows] = await pool.execute(
      'SELECT Id as id, Categoria as categoria FROM Config_Categoria_Serv WHERE `CLIENTE A FACTURAR` = ? AND `Operación` = ? ORDER BY Categoria ASC',
      [clienteAFacturar, operacion]
    );
    res.json(rows);
  } catch (err) {
    console.error('[facturacion] GET /api/categorias:', err);
    res.status(500).json([]);
  }
});

// ── POST /api/recibos (Agregar Recibo) ─────────────────────────────────────────
// El Nit del cliente RECAUDO no se puede asignar al crear: solo se habilita una vez
// el recibo tiene servicios registrados (ver regla en PUT más abajo).
router.post('/api/recibos', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoFacturacion(usuario, 'Recibos')
                || await computarAccesoFacturacion(usuario, 'Servicios');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    let {
      operacion, modalidad, clienteAFacturar, categoria,
      telefono, email, retefuente, reteiva, reteica, observaciones, nit
    } = req.body;

    const permisosRecibos = await obtenerPermisosRecibos(acceso.rol);
    if (!permisosRecibos.crear) return res.status(403).json({ error: 'Su rol no tiene permiso para crear recibos.' });

    // Registro guardado sin conexión: si ya se subió (reintento) se devuelve el mismo recibo
    const offline = await facturacionOffline.leerRegistroOffline(req.body);
    if (offline && offline.error) return res.status(400).json({ error: offline.error });
    if (offline) {
      const yaSubido = await facturacionOffline.idExistente('Dynamic_Recibos', 'IdRecibo', offline.idOffline);
      if (yaSubido) return res.json({ ok: true, idRecibo: yaSubido, repetido: true });
    }

    if (!operacion) return res.status(400).json({ error: 'La Operación es obligatoria.' });
    if (!acceso.sinFiltro && (!acceso.operacionesFiltro || !acceso.operacionesFiltro.includes(operacion))) {
      return res.status(403).json({ error: 'No autorizado para registrar recibos en esa Operación.' });
    }

    modalidad = (modalidad || '').toUpperCase();
    if (!['RECAUDO', 'CREDITO'].includes(modalidad)) {
      return res.status(400).json({ error: 'La Modalidad debe ser RECAUDO o CREDITO.' });
    }

    if (modalidad === 'CREDITO') {
      if (!clienteAFacturar) return res.status(400).json({ error: 'El Cliente a Facturar es obligatorio para Modalidad CREDITO.' });
      // Teléfono/Email solo aplican para RECAUDO.
      telefono = null;
      email = null;
    } else {
      clienteAFacturar = null;
      categoria = null;
    }
    // Cliente (Nit): solo RECAUDO, y ahí es obligatorio para todas las operaciones. El formulario
    // lo pide una vez el recibo nuevo trae servicios.
    nit = (modalidad === 'RECAUDO' && nit) ? (parseInt(String(nit).replace(/[^0-9]/g, ''), 10) || null) : null;
    if (modalidad === 'RECAUDO') {
      if (!nit) return res.status(400).json({ error: 'El Cliente (Nit) es obligatorio para crear recibos RECAUDO.' });
      const [mc] = await pool.execute('SELECT `Código` FROM Maestro_Clientes WHERE `Código` = ? LIMIT 1', [nit]);
      if (!mc.length) return res.status(400).json({ error: `El Nit ${nit} no existe en Maestro_Clientes.` });
    }

    // Ajustes de la operación (Config_Servicios): valores por defecto, obligatorios y habilitados
    // Cada modalidad revisa solo sus campos; Categoría depende del cliente y la maneja el formulario.
    const camposRecibo = (modalidad === 'CREDITO') ? { modalidad, clienteAFacturar, observaciones } : { modalidad, telefono, email, observaciones };
    const errorAjustes = await configServicios.aplicarConfig({
      seccion: 'Recibo', operacion, modalidad, rol: acceso.rol, body: camposRecibo, crear: true, soloPresentes: true,
      contexto: { clienteAFacturar }
    });
    if (errorAjustes) return res.status(400).json({ error: errorAjustes });
    if (modalidad === 'CREDITO') clienteAFacturar = camposRecibo.clienteAFacturar;
    else ({ telefono, email } = camposRecibo);
    observaciones = camposRecibo.observaciones;

    const retenciones = await resolverRetenciones({
      rolPrivilegiado: permisosRecibos.modificarRetenciones,
      payload: { retefuente, reteiva, reteica },
      nit, operacion, subtotal: 0
    });

    const idRecibo = generarPackedUUID();
    const usuarioVal = acceso.usuarioId || usuario;

    // Sin conexión: la Fecha es la de captura en el celular, y se guardan IdOffline y FechaCaptura
    const colsOffline = offline ? ', IdOffline, FechaCaptura' : '';
    const valsOffline = offline ? ', ?, ?' : '';
    try {
      await pool.execute(
        `INSERT INTO Dynamic_Recibos
          (IdRecibo, \`Operación\`, Usuario, Fecha, \`Cliente a Facturar\`, Categoria, Nit, Telefono, Email,
           Retefuente, ReteIVA, ReteICA, Modalidad, Observaciones${colsOffline})
         VALUES (?, ?, ?, ${offline ? '?' : 'NOW()'}, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?${valsOffline})`,
        [
          idRecibo, operacion, usuarioVal, ...(offline ? [offline.fechaCaptura] : []), clienteAFacturar, categoria, nit,
          (telefono || '').trim() || null, (email || '').trim() || null,
          retenciones.retefuente, retenciones.reteiva, retenciones.reteica, modalidad, (observaciones || '').trim() || null,
          ...(offline ? [offline.idOffline, offline.fechaCaptura] : [])
        ]
      );
    } catch (errIns) {
      // Dos reintentos al mismo tiempo: el índice único de IdOffline evita el duplicado
      if (offline && errIns.code === 'ER_DUP_ENTRY') {
        const yaSubido = await facturacionOffline.idExistente('Dynamic_Recibos', 'IdRecibo', offline.idOffline);
        if (yaSubido) return res.json({ ok: true, idRecibo: yaSubido, repetido: true });
      }
      throw errIns;
    }

    res.json({ ok: true, idRecibo });
  } catch (err) {
    console.error('[facturacion] POST /api/recibos:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── PUT /api/recibos/:idRecibo (Editar Recibo) ──────────────────────────────────
router.put('/api/recibos/:idRecibo', async (req, res) => {
  try {
    const { usuario } = req.query;
    const { idRecibo } = req.params;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    if (!idRecibo) return res.status(400).json({ error: 'idRecibo requerido' });

    const acceso = await computarAccesoFacturacion(usuario, 'Recibos')
                || await computarAccesoFacturacion(usuario, 'Servicios');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [existRows] = await pool.execute('SELECT * FROM Dynamic_Recibos WHERE IdRecibo = ? LIMIT 1', [idRecibo]);
    if (!existRows.length) return res.status(404).json({ error: 'Recibo no encontrado' });
    const existente = existRows[0];

    if (!acceso.sinFiltro && acceso.operacionesFiltro && !acceso.operacionesFiltro.includes(existente['Operación'])) {
      return res.status(403).json({ error: 'No autorizado para editar este recibo' });
    }

    const permisosRecibos = await obtenerPermisosRecibos(acceso.rol);
    if (!permisosRecibos.crear) return res.status(403).json({ error: 'Su rol no tiene permiso para editar recibos.' });

    const body = req.body || {};

    // Recibo validado (verde): quien no edita validados solo cambia los campos marcados "Editable en
    // verde" en Ajustes Servicios (sección Recibo). El cliente (Nit), la Operación, la Modalidad y
    // las retenciones quedan como están.
    if (!permisosRecibos.editarValidados && (await obtenerEstadoRecibo(idRecibo)) === 'Green') {
      const configRecibo = await configServicios.resolverConfig({
        seccion: 'Recibo', operacion: existente['Operación'], modalidad: existente.Modalidad, rol: acceso.rol,
        contexto: { clienteAFacturar: existente['Cliente a Facturar'] },
      });
      const editables = new Set(Object.values(configRecibo).filter((c) => c.editableValidado && c.visible).map((c) => c.bodyKey));
      if (!editables.size) {
        return res.status(403).json({ error: 'Este recibo ya fue validado (verde) y no puede editarse.' });
      }
      configServicios.CAMPOS.Recibo.forEach((c) => { if (!editables.has(c.bodyKey)) delete body[c.bodyKey]; });
      ['operacion', 'modalidad', 'nit', 'retefuente', 'reteiva', 'reteica'].forEach((k) => { delete body[k]; });
    }

    let operacionFinal = existente['Operación'];
    if (typeof body.operacion !== 'undefined' && body.operacion) {
      if (!acceso.sinFiltro && (!acceso.operacionesFiltro || !acceso.operacionesFiltro.includes(body.operacion))) {
        return res.status(403).json({ error: 'No autorizado para mover el recibo a esa Operación.' });
      }
      operacionFinal = body.operacion;
    }

    let modalidadFinal = existente.Modalidad;
    if (typeof body.modalidad !== 'undefined' && body.modalidad) {
      modalidadFinal = body.modalidad.toUpperCase();
      if (!['RECAUDO', 'CREDITO'].includes(modalidadFinal)) {
        return res.status(400).json({ error: 'La Modalidad debe ser RECAUDO o CREDITO.' });
      }
    }

    let clienteAFacturarFinal = existente['Cliente a Facturar'];
    let categoriaFinal = existente.Categoria;
    let nitFinal = existente.Nit;

    if (modalidadFinal === 'CREDITO') {
      if (typeof body.clienteAFacturar !== 'undefined') {
        const nuevoCliente = body.clienteAFacturar || null;
        // Con servicios, solo los roles de Config_Parametros cambian el Cliente a Facturar
        if (nuevoCliente !== existente['Cliente a Facturar'] && existente['Cliente a Facturar'] && !permisosRecibos.cambiarClienteAFacturar) {
          const [cntRows] = await pool.execute('SELECT COUNT(*) as total FROM Dynamic_Servicios WHERE IdRecibo = ?', [idRecibo]);
          if (cntRows[0].total) {
            return res.status(403).json({ error: 'El recibo ya tiene servicios: su rol no puede cambiar el Cliente a Facturar.' });
          }
        }
        clienteAFacturarFinal = nuevoCliente;
      }
      if (!clienteAFacturarFinal) return res.status(400).json({ error: 'El Cliente a Facturar es obligatorio para Modalidad CREDITO.' });
      if (typeof body.categoria !== 'undefined') categoriaFinal = body.categoria || null;
      nitFinal = null;
    } else {
      clienteAFacturarFinal = null;
      categoriaFinal = null;
      // El Nit solo es editable si el recibo ya tiene servicios registrados.
      if (typeof body.nit !== 'undefined') {
        const [cntRows] = await pool.execute('SELECT COUNT(*) as total FROM Dynamic_Servicios WHERE IdRecibo = ?', [idRecibo]);
        if (!cntRows[0].total) {
          return res.status(400).json({ error: 'No se puede asignar el cliente hasta que el recibo tenga servicios registrados.' });
        }
        nitFinal = body.nit ? parseInt(body.nit, 10) : null;
      }
    }

    // Teléfono/Email solo aplican para RECAUDO.
    const telefonoFinal = (modalidadFinal !== 'RECAUDO') ? null
      : (typeof body.telefono !== 'undefined') ? ((body.telefono || '').trim() || null) : existente.Telefono;
    const emailFinal = (modalidadFinal !== 'RECAUDO') ? null
      : (typeof body.email !== 'undefined') ? ((body.email || '').trim() || null) : existente.Email;
    const observacionesFinal = (typeof body.observaciones !== 'undefined') ? ((body.observaciones || '').trim() || null) : existente.Observaciones;

    // Ajustes de la operación (Config_Servicios): obligatorios y datos habilitados
    const errorAjustes = await configServicios.aplicarConfig({
      seccion: 'Recibo', operacion: operacionFinal, modalidad: modalidadFinal, rol: acceso.rol, crear: false, soloPresentes: true,
      contexto: { clienteAFacturar: clienteAFacturarFinal },
      body: (modalidadFinal === 'CREDITO')
        ? { modalidad: modalidadFinal, clienteAFacturar: clienteAFacturarFinal, observaciones: observacionesFinal }
        : { modalidad: modalidadFinal, telefono: telefonoFinal, email: emailFinal, observaciones: observacionesFinal },
      anteriores: {
        modalidad: existente.Modalidad, clienteAFacturar: existente['Cliente a Facturar'], categoria: existente.Categoria, telefono: existente.Telefono,
        email: existente.Email, observaciones: existente.Observaciones,
      },
    });
    if (errorAjustes) return res.status(400).json({ error: errorAjustes });

    const subtotalActual = (modalidadFinal === 'RECAUDO') ? await obtenerSubtotalRecibo(idRecibo) : 0;
    const retenciones = await resolverRetenciones({
      rolPrivilegiado: permisosRecibos.modificarRetenciones,
      payload: { retefuente: body.retefuente, reteiva: body.reteiva, reteica: body.reteica },
      nit: nitFinal, operacion: operacionFinal, subtotal: subtotalActual
    });

    // Auditoría de cambios: el UPDATE y su registro van en la misma transacción
    await auditoria.editarFila(auditoria.contexto(req, acceso), {
      modulo: 'facturacion', seccion: 'Recibos', tabla: 'Dynamic_Recibos', llave: 'IdRecibo',
      registroId: idRecibo, referencia: (r) => r && r['Consecutivo Recibo'],
    }, (conn) => conn.execute(
      `UPDATE Dynamic_Recibos SET
        \`Operación\` = ?, Modalidad = ?, \`Cliente a Facturar\` = ?, Categoria = ?, Nit = ?,
        Telefono = ?, Email = ?, Retefuente = ?, ReteIVA = ?, ReteICA = ?, Observaciones = ?
       WHERE IdRecibo = ?`,
      [
        operacionFinal, modalidadFinal, clienteAFacturarFinal, categoriaFinal, nitFinal,
        telefonoFinal, emailFinal, retenciones.retefuente, retenciones.reteiva, retenciones.reteica, observacionesFinal,
        idRecibo
      ]
    ));

    res.json({ ok: true, idRecibo });
  } catch (err) {
    console.error('[facturacion] PUT /api/recibos/:idRecibo:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── DELETE /api/recibos/:idRecibo (Eliminar Recibo — solo Rol Sistema) ─────────
// ⚠️ Dynamic_Servicios.IdRecibo tiene FK ON DELETE CASCADE: elimina también los
// servicios asociados a este recibo.
router.delete('/api/recibos/:idRecibo', async (req, res) => {
  try {
    const { usuario } = req.query;
    const { idRecibo } = req.params;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoFacturacion(usuario, 'Recibos')
                || await computarAccesoFacturacion(usuario, 'Servicios');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    if (!(await obtenerPermisosRecibos(acceso.rol)).eliminarRecibos) {
      return res.status(403).json({ error: 'Su rol no tiene permiso para eliminar recibos.' });
    }

    const [existRows] = await pool.execute(
      'SELECT `Operación` as operacionActual FROM Dynamic_Recibos WHERE IdRecibo = ? LIMIT 1',
      [idRecibo]
    );
    if (!existRows.length) return res.status(404).json({ error: 'Recibo no encontrado' });

    if (!acceso.sinFiltro && acceso.operacionesFiltro && !acceso.operacionesFiltro.includes(existRows[0].operacionActual)) {
      return res.status(403).json({ error: 'No autorizado para eliminar este recibo' });
    }

    // Auditoría: guarda el recibo y los servicios que se borran en cascada (FK ON DELETE CASCADE)
    await auditoria.eliminarFila(auditoria.contexto(req, acceso), {
      modulo: 'facturacion', seccion: 'Recibos', tabla: 'Dynamic_Recibos', llave: 'IdRecibo',
      registroId: idRecibo, referencia: (r) => r['Consecutivo Recibo'],
    }, (conn) => conn.execute('DELETE FROM Dynamic_Recibos WHERE IdRecibo = ?', [idRecibo]), {
      hijos: [{ tabla: 'Dynamic_Servicios', llave: 'IdServicio', llavePadre: 'IdRecibo', seccion: 'Servicios' }],
    });
    res.json({ ok: true, idRecibo });
  } catch (err) {
    console.error('[facturacion] DELETE /api/recibos/:idRecibo:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── DELETE /api/recibos/:idRecibo/vacio (Descartar recibo nuevo sin servicios) ──
// Al crear un recibo, si ninguno de sus servicios se pudo guardar, el formulario lo descarta.
// Solo quien lo creó y solo si no tiene servicios; su consecutivo vuelve a quedar disponible
// (trigger ad_recibos_free_consec).
router.delete('/api/recibos/:idRecibo/vacio', async (req, res) => {
  try {
    const { usuario } = req.query;
    const { idRecibo } = req.params;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoFacturacion(usuario, 'Recibos')
                || await computarAccesoFacturacion(usuario, 'Servicios');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [result] = await pool.execute(
      `DELETE FROM Dynamic_Recibos
        WHERE IdRecibo = ? AND Usuario = ?
          AND NOT EXISTS (SELECT 1 FROM Dynamic_Servicios s WHERE s.IdRecibo = Dynamic_Recibos.IdRecibo)`,
      [idRecibo, acceso.usuarioId || usuario]
    );
    if (!result.affectedRows) return res.status(409).json({ error: 'El recibo no se puede descartar (tiene servicios o no lo creó este usuario).' });
    res.json({ ok: true, idRecibo });
  } catch (err) {
    console.error('[facturacion] DELETE /api/recibos/:idRecibo/vacio:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// ── CRUD DE SERVICIOS (Dynamic_Servicios) ─────────────────────────────────────
// Solo se agregan/editan desde el Recibo al que corresponden.
// ══════════════════════════════════════════════════════════════════════════════

const TIPO_DOC_FOTO_DOCUMENTO = 90;
const TIPO_DOC_FOTO_EVIDENCIA = 91;
const TIPO_DOC_FOTO_TRANSFERENCIA = 92;

async function obtenerContextoRecibo(idRecibo) {
  const [rows] = await pool.execute(
    'SELECT `Operación` as operacion, Modalidad as modalidad, `Cliente a Facturar` as clienteAFacturar, Nit as nit FROM Dynamic_Recibos WHERE IdRecibo = ? LIMIT 1',
    [idRecibo]
  );
  return rows[0] || null;
}

// Consecutivo del recibo, para la referencia de la auditoría de un servicio
async function consecutivoDeRecibo(idRecibo) {
  if (!idRecibo) return null;
  const [rows] = await pool.execute('SELECT `Consecutivo Recibo` AS c FROM Dynamic_Recibos WHERE IdRecibo = ? LIMIT 1', [idRecibo]);
  return rows.length ? rows[0].c : null;
}

async function obtenerRegionalDeOperacion(operacion) {
  if (!operacion) return null;
  const [rows] = await pool.execute('SELECT REGIONAL FROM Maestro_Operaciones WHERE `OPERACIÓN` = ? LIMIT 1', [operacion]);
  return rows.length ? rows[0].REGIONAL : null;
}

// Reglas de periodo de un servicio nuevo (periodoServicios.js): misma quincena que los demás
// servicios del recibo y bloqueos de Facturación (salvo los roles de Config_Parametros
// "Roles que pueden registrar servicios en periodos bloqueados"). Devuelve el error o null.
async function errorPeriodoServicioNuevo({ idRecibo, horaInicio, operacion, formaDePago, clienteAFacturar, rol, prefijo = '' }) {
  const errorQuincena = idRecibo ? await periodoServicios.errorQuincenaRecibo(idRecibo, horaInicio, null, prefijo) : null;
  if (errorQuincena) return errorQuincena;
  if ((await obtenerPermisosRecibos(rol)).registrarEnPeriodoBloqueado) return null;
  return periodoServicios.errorBloqueo({
    fecha: horaInicio, operacion, regional: await obtenerRegionalDeOperacion(operacion), formaDePago, clienteAFacturar,
  }, prefijo);
}

// ── GET /api/periodo-servicio (formulario del recibo nuevo: revisa un servicio antes de ──
// ── agregarlo a la lista; horaReferencia = Hora Inicio de otro servicio de esa lista) ──
router.get('/api/periodo-servicio', async (req, res) => {
  try {
    const { usuario, operacion, formaDePago, clienteAFacturar, horaInicio, horaReferencia } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Servicios') || await computarAccesoFacturacion(usuario, 'Recibos');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const inicio = datetimeLocalToMySQL(horaInicio);
    if (!inicio) return res.json({ error: null });
    if (horaReferencia) {
      const referencia = await periodoServicios.quincenaDeFecha(datetimeLocalToMySQL(horaReferencia));
      const errorQuincena = await periodoServicios.errorQuincena(inicio, referencia);
      if (errorQuincena) return res.json({ error: errorQuincena });
    }
    res.json({ error: await errorPeriodoServicioNuevo({ horaInicio: inicio, operacion, formaDePago, clienteAFacturar, rol: acceso.rol }) });
  } catch (err) {
    console.error('[facturacion] GET /api/periodo-servicio:', err);
    res.status(500).json({ error: err.message });
  }
});

// Sube la foto a GCS (talenthub_central/general/{Prefijo}.{IdServicio}_{AAAAMMDD_HHmmss}.ext) para
// Foto Documento/Evidencia/Transferencia. Cada foto queda con su propio nombre (no sobrescribe la
// anterior) y la URL se guarda solo en Dynamic_Servicios: ya no se registra en Maestro_docEmpresa.
async function procesarFotoServicio(file, tipoDocumentoId, idServicio) {
  if (!file) return null;
  const docConfig = await obtenerTipoDocumentoConfig(pool, tipoDocumentoId);
  const prefijo = (docConfig && docConfig.Prefijo) || 'DOC';
  return subirFotoServicio(prefijo, idServicio, file.buffer, file.originalname, file.mimetype);
}

// Calcula Hora Final (si Duración != 'Otro', Hora Inicio + Tiempo de Config_Duración) y
// Total Hora (diferencia HH:MM:SS), con aritmética de fecha completa — maneja de forma
// natural los servicios que cruzan la medianoche.
async function calcularHorasServicio({ horaInicioRaw, duracion, horaFinalRaw }) {
  const horaInicioStr = horaInicioRaw ? datetimeLocalToMySQL(horaInicioRaw) : formatearAhoraBogota();
  let horaFinalStr;

  if (duracion && duracion !== 'Otro') {
    const [durRows] = await pool.execute('SELECT Tiempo FROM `Config_Duración` WHERE `Duración` = ? LIMIT 1', [duracion]);
    if (durRows.length && durRows[0].Tiempo) {
      const inicioMs = mysqlDateTimeToMs(horaInicioStr);
      horaFinalStr = msToMysqlDateTime(inicioMs + mysqlTimeToMs(durRows[0].Tiempo));
    } else {
      horaFinalStr = horaInicioStr;
    }
  } else {
    horaFinalStr = horaFinalRaw ? datetimeLocalToMySQL(horaFinalRaw) : formatearAhoraBogota();
  }

  const totalHora = msToHHMMSS(mysqlDateTimeToMs(horaFinalStr) - mysqlDateTimeToMs(horaInicioStr));
  return { horaInicioStr, horaFinalStr, totalHora };
}

// Estado solo puede pasar a 'Green' si Cantidad, Valor Unitario y Forma De Pago tienen valor,
// y si Forma De Pago = 2 (Transferencia) además se exige Foto Transferencia, salvo al editar con
// un rol de 'Roles que pueden pasar a verde un servicio por Transferencia sin Foto de Transferencia'.
// Cantidad y Valor Unitario siempre llevan valor mayor que cero (no depende de Ajustes Servicios):
// para dejar un servicio en 0 está el botón ⛔ Anular. Devuelve el mensaje de error o null.
function errorCantidadValorServicio(cantidad, valorUnitario) {
  if (!(Number(cantidad) > 0)) return 'La Cantidad es obligatoria y debe ser mayor que cero. Para dejar un servicio en 0 use el botón ⛔ Anular.';
  if (!(Number(valorUnitario) > 0)) return 'El Valor Unitario es obligatorio y debe ser mayor que cero. Para dejar un servicio en 0 use el botón ⛔ Anular.';
  return null;
}

function puedeMarcarGreen({ cantidad, valorUnitario, formaDePago, fotoTransferenciaUrl, sinFotoTransferencia = false }) {
  if (cantidad === null || cantidad === undefined) return false;
  if (valorUnitario === null || valorUnitario === undefined) return false;
  if (!formaDePago) return false;
  if (Number(formaDePago) === 2 && !fotoTransferenciaUrl && !sinFotoTransferencia) return false;
  return true;
}

// ── Listas de apoyo para el formulario de Servicio ──────────────────────────────

router.get('/api/config/areas', async (req, res) => {
  try {
    const { usuario, operacion } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Servicios') || await computarAccesoFacturacion(usuario, 'Recibos');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    if (!operacion) return res.json([]);

    const [rows] = await pool.execute(
      "SELECT ID as id, AREA as area FROM Config_Area WHERE `OPERACIÓN` = ? AND OPERATIVO = 'V' ORDER BY AREA ASC",
      [operacion]
    );
    res.json(rows);
  } catch (err) {
    console.error('[facturacion] GET /api/config/areas:', err);
    res.status(500).json([]);
  }
});

router.get('/api/config/actividades', async (req, res) => {
  try {
    const { usuario, operacion } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Servicios') || await computarAccesoFacturacion(usuario, 'Recibos');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    if (!operacion) return res.json([]);

    const [rows] = await pool.execute(
      'SELECT ID as id, Actividad as actividad, Unidad_Defecto as unidadDefecto FROM Config_Actividad WHERE `Operación` = ? ORDER BY Actividad ASC',
      [operacion]
    );
    res.json(rows);
  } catch (err) {
    console.error('[facturacion] GET /api/config/actividades:', err);
    res.status(500).json([]);
  }
});

router.get('/api/config/vehiculos', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Servicios') || await computarAccesoFacturacion(usuario, 'Recibos');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [rows] = await pool.execute('SELECT Vehiculo as vehiculo FROM Config_Vehiculo ORDER BY Vehiculo ASC');
    res.json(rows);
  } catch (err) {
    console.error('[facturacion] GET /api/config/vehiculos:', err);
    res.status(500).json([]);
  }
});

router.get('/api/config/unidades', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Servicios') || await computarAccesoFacturacion(usuario, 'Recibos');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [rows] = await pool.execute('SELECT Unidad as unidad FROM Config_Unidad ORDER BY Unidad ASC');
    res.json(rows);
  } catch (err) {
    console.error('[facturacion] GET /api/config/unidades:', err);
    res.status(500).json([]);
  }
});

router.get('/api/config/duraciones', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Servicios') || await computarAccesoFacturacion(usuario, 'Recibos');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [rows] = await pool.execute('SELECT `Duración` as duracion, Tiempo as tiempo FROM `Config_Duración` ORDER BY Tiempo ASC');
    res.json(rows);
  } catch (err) {
    console.error('[facturacion] GET /api/config/duraciones:', err);
    res.status(500).json([]);
  }
});

// ── Transportadora: búsqueda + creación rápida ("+ Nuevo") ─────────────────────

router.get('/api/transportadoras/buscar', async (req, res) => {
  try {
    const { usuario, q } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Servicios') || await computarAccesoFacturacion(usuario, 'Recibos');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    // Lista desplegable del formulario de servicio: sin texto muestra las primeras; primero
    // las que empiezan por lo escrito y luego las que lo contienen. Las columnas de los maestros
    // distinguen mayúsculas (utf8mb4_bin): se compara con COLLATE utf8mb4_unicode_ci para que no importen ni tildes.
    const texto = (q || '').trim();
    const [rows] = await pool.execute(
      'SELECT ID as id, Transportadora as transportadora FROM Maestro_Transportadora WHERE Transportadora COLLATE utf8mb4_unicode_ci LIKE ? ORDER BY (Transportadora COLLATE utf8mb4_unicode_ci LIKE ?) DESC, Transportadora ASC LIMIT 50',
      [`%${texto}%`, `${texto}%`]
    );
    res.json(rows);
  } catch (err) {
    console.error('[facturacion] GET /api/transportadoras/buscar:', err);
    res.status(500).json([]);
  }
});

router.post('/api/transportadoras', async (req, res) => {
  try {
    const { usuario } = req.query;
    const { transportadora } = req.body;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Servicios') || await computarAccesoFacturacion(usuario, 'Recibos');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    if (!transportadora || !transportadora.trim()) return res.status(400).json({ error: 'El nombre de la Transportadora es obligatorio.' });

    const id = generarId8Hex();
    await pool.execute(
      'INSERT INTO Maestro_Transportadora (ID, Transportadora, Usuario, `Fecha Ingreso`) VALUES (?, ?, ?, ?)',
      [id, transportadora.trim(), acceso.usuarioId || usuario, formatearAhoraBogota()]
    );
    res.json({ ok: true, id, transportadora: transportadora.trim() });
  } catch (err) {
    console.error('[facturacion] POST /api/transportadoras:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── Proveedor: búsqueda (multi) + creación rápida ───────────────────────────────

router.get('/api/proveedores/buscar', async (req, res) => {
  try {
    const { usuario, q } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Servicios') || await computarAccesoFacturacion(usuario, 'Recibos');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    // Lista desplegable del formulario de servicio (mismo criterio que transportadoras)
    const texto = (q || '').trim();
    const [rows] = await pool.execute(
      'SELECT ID as id, Proveedor as proveedor FROM Maestro_Proveedor WHERE Proveedor COLLATE utf8mb4_unicode_ci LIKE ? ORDER BY (Proveedor COLLATE utf8mb4_unicode_ci LIKE ?) DESC, Proveedor ASC LIMIT 50',
      [`%${texto}%`, `${texto}%`]
    );
    res.json(rows);
  } catch (err) {
    console.error('[facturacion] GET /api/proveedores/buscar:', err);
    res.status(500).json([]);
  }
});

router.post('/api/proveedores', async (req, res) => {
  try {
    const { usuario } = req.query;
    const { proveedor } = req.body;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Servicios') || await computarAccesoFacturacion(usuario, 'Recibos');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    if (!proveedor || !proveedor.trim()) return res.status(400).json({ error: 'El nombre del Proveedor es obligatorio.' });

    const id = generarId8Hex();
    await pool.execute(
      'INSERT INTO Maestro_Proveedor (ID, Proveedor, Usuario, `Fecha Ingreso`) VALUES (?, ?, ?, ?)',
      [id, proveedor.trim(), acceso.usuarioId || usuario, formatearAhoraBogota()]
    );
    res.json({ ok: true, id, proveedor: proveedor.trim() });
  } catch (err) {
    console.error('[facturacion] POST /api/proveedores:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── Placas (PL1): búsqueda + creación rápida con lógica de Tipo Cliente ─────────

router.get('/api/placas/buscar', async (req, res) => {
  try {
    const { usuario, q } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Servicios') || await computarAccesoFacturacion(usuario, 'Recibos');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    // Lista desplegable del formulario de servicio (mismo criterio que transportadoras)
    const texto = (q || '').trim().toUpperCase();
    const [rows] = await pool.execute(
      `SELECT mp.ID as id, mp.Placa as placa, mp.\`Tipo Cliente\` as tipoCliente,
              mp.\`Cliente Credito\` as clienteCredito, mp.Nit as nit, mc.\`Razón social\` as razonSocial
       FROM Maestro_Placas mp
       LEFT JOIN Maestro_Clientes mc ON mc.\`Código\` = mp.Nit
       WHERE mp.Placa COLLATE utf8mb4_unicode_ci LIKE ?
       ORDER BY (mp.Placa COLLATE utf8mb4_unicode_ci LIKE ?) DESC, mp.Placa ASC, mp.\`Fecha Registro\` DESC
       LIMIT 50`,
      [`%${texto}%`, `${texto}%`]
    );
    res.json(rows);
  } catch (err) {
    console.error('[facturacion] GET /api/placas/buscar:', err);
    res.status(500).json([]);
  }
});

// body: { placa, idRecibo, nit } — Tipo Cliente y Cliente Credito se derivan de la
// Modalidad/Cliente a Facturar del Recibo indicado (regla exacta dada por el usuario).
router.post('/api/placas', async (req, res) => {
  try {
    const { usuario } = req.query;
    const { placa, idRecibo, nit, modalidad, clienteAFacturar } = req.body;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Servicios') || await computarAccesoFacturacion(usuario, 'Recibos');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    const placaVal = limpiarPlaca(placa);
    if (!placaVal) return res.status(400).json({ error: 'La Placa es obligatoria.' });
    if (!placaValida(placaVal)) return res.status(400).json({ error: MENSAJE_PLACA });

    // Servicio de un recibo que aún no se ha guardado (formulario Agregar Recibo): la
    // Modalidad y el Cliente a Facturar llegan del formulario en vez del recibo.
    let contexto;
    if (idRecibo) {
      contexto = await obtenerContextoRecibo(idRecibo);
      if (!contexto) return res.status(404).json({ error: 'Recibo no encontrado' });
    } else {
      const modalidadForm = String(modalidad || '').toUpperCase();
      if (!['RECAUDO', 'CREDITO'].includes(modalidadForm)) return res.status(400).json({ error: 'idRecibo o Modalidad requerido' });
      contexto = { modalidad: modalidadForm, clienteAFacturar: clienteAFacturar || null };
    }

    const tipoCliente = (contexto.modalidad === 'CREDITO') ? 'CREDITO' : 'CONTADO';
    const clienteCredito = (tipoCliente === 'CREDITO') ? contexto.clienteAFacturar : null;
    const nitVal = (tipoCliente === 'CONTADO') ? placasDepuracion.nitParaPlaca(nit) : null; // nunca consumidor final

    const id = generarId8Hex();
    await pool.execute(
      'INSERT INTO Maestro_Placas (ID, Placa, `Tipo Cliente`, `Cliente Credito`, Nit, Usuario, `Fecha Registro`) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [id, placaVal, tipoCliente, clienteCredito, nitVal, acceso.usuarioId || usuario, formatearAhoraBogota()]
    );
    res.json({ ok: true, id, placa: placaVal, tipoCliente, clienteCredito, nit: nitVal });
  } catch (err) {
    console.error('[facturacion] POST /api/placas:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── Auxiliares: trabajadores activos de la Operación del recibo y los que vinieron ─────
// de otra operación a apoyarla según la Asistencia (configFacturacion.buscarAuxiliaresOperacion)

router.get('/api/auxiliares/buscar', async (req, res) => {
  try {
    const { usuario, operacion, q } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Servicios') || await computarAccesoFacturacion(usuario, 'Recibos');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    if (!operacion) return res.json([]);

    const rows = await buscarAuxiliaresOperacion([operacion], q, 300);
    res.json(rows.map(r => ({ trabajador: r.trabajador, apoyo: r.apoyo || null })));
  } catch (err) {
    console.error('[facturacion] GET /api/auxiliares/buscar:', err);
    res.status(500).json([]);
  }
});

// ── GET /api/offline/catalogos (registro sin conexión) ───────────────────────────
// Placas, transportadoras, proveedores, clientes y auxiliares usados recientemente en las
// operaciones del usuario, para que el formulario busque sin internet.
router.get('/api/offline/catalogos', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Servicios') || await computarAccesoFacturacion(usuario, 'Recibos');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    const cfg = await facturacionOffline.configPantalla();
    if (!cfg.habilitado) return res.status(403).json({ error: 'El registro sin conexión está desactivado.' });
    res.json(await facturacionOffline.catalogos(acceso));
  } catch (err) {
    console.error('[facturacion] GET /api/offline/catalogos:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/recibos/:idRecibo/servicios (Agregar Servicio) ───────────────────
router.post('/api/recibos/:idRecibo/servicios', uploadServicio.fields([
  { name: 'fotoDocumento', maxCount: 1 },
  { name: 'fotoEvidencia', maxCount: 1 },
  { name: 'fotoTransferencia', maxCount: 1 }
]), async (req, res) => {
  try {
    const { usuario } = req.query;
    const { idRecibo } = req.params;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoFacturacion(usuario, 'Servicios') || await computarAccesoFacturacion(usuario, 'Recibos');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const contexto = await obtenerContextoRecibo(idRecibo);
    if (!contexto) return res.status(404).json({ error: 'Recibo no encontrado' });

    if (!acceso.sinFiltro && acceso.operacionesFiltro && !acceso.operacionesFiltro.includes(contexto.operacion)) {
      return res.status(403).json({ error: 'No autorizado para agregar servicios en este recibo' });
    }

    // Registro guardado sin conexión: si ya se subió (reintento) se devuelve el mismo servicio
    const offline = await facturacionOffline.leerRegistroOffline(req.body);
    if (offline && offline.error) return res.status(400).json({ error: offline.error });
    if (offline) {
      const yaSubido = await facturacionOffline.idExistente('Dynamic_Servicios', 'IdServicio', offline.idOffline);
      if (yaSubido) return res.json({ ok: true, idServicio: yaSubido, repetido: true });
      // Las horas que no llegaron toman la fecha de captura (no la de subida)
      const capturaLocal = offline.fechaCaptura.replace(' ', 'T');
      if (!String(req.body.horaInicio || '').trim()) req.body.horaInicio = capturaLocal;
      if (!String(req.body.horaFinal || '').trim() && (!req.body.duracion || req.body.duracion === 'Otro')) req.body.horaFinal = capturaLocal;
      if (!String(req.body.fechaTransferencia || '').trim()) req.body.fechaTransferencia = capturaLocal;
    }

    // Un recibo de RECAUDO validado (verde) no admite más servicios; uno de CREDITO sí, aunque esté en verde.
    if (contexto.modalidad !== 'CREDITO') {
      const estadoRecibo = await obtenerEstadoRecibo(idRecibo);
      if (estadoRecibo === 'Green') {
        return res.status(403).json({ error: 'Este recibo de Recaudo ya fue validado (verde); no se pueden agregar más servicios.' });
      }
    }

    const body = req.body || {};
    const files = req.files || {};
    const idServicio = generarPackedUUID();

    // Área del usuario en las operaciones configuradas (Config_Parametros) si no llegó Área
    if (!String(body.area || '').trim()) {
      const { area } = await obtenerAreaUsuarioServicio(acceso.usuarioId || usuario, contexto.operacion);
      if (area) body.area = area;
    }

    // Unidad por defecto de la Actividad (Config_Actividad.Unidad_Defecto) si no llegó Unidad
    if (!String(body.unidad || '').trim() && body.actividad) {
      const [act] = await pool.execute('SELECT Unidad_Defecto FROM Config_Actividad WHERE ID = ? LIMIT 1', [parseInt(body.actividad, 10) || 0]);
      if (act.length && act[0].Unidad_Defecto) body.unidad = act[0].Unidad_Defecto;
    }

    // Valor Unitario según Maestro_Tarifas si no llegó (si no hay tarifa queda vacío)
    if (!String(body.valorUnitario ?? '').trim()) {
      const tarifa = await buscarTarifa({
        actividad: body.actividad, unidad: body.unidad, vehiculo: body.vehiculo, transportadora: body.transportadora,
        proveedores: String(body.proveedor || '').split(','),
      });
      if (tarifa) body.valorUnitario = String(tarifa.valor);
    }

    // Ajustes de la operación (Config_Servicios): valores por defecto, obligatorios y habilitados
    const configServ = await configServicios.resolverConfig({
      seccion: 'Servicio', operacion: contexto.operacion, modalidad: contexto.modalidad, rol: acceso.rol,
      contexto: { clienteAFacturar: contexto.clienteAFacturar },
    });
    const errorAjustes = await configServicios.aplicarConfig({
      seccion: 'Servicio', operacion: contexto.operacion, modalidad: contexto.modalidad, rol: acceso.rol, body, crear: true, config: configServ,
      archivos: { fotoDocumento: !!files.fotoDocumento?.[0], fotoEvidencia: !!files.fotoEvidencia?.[0] },
    });
    if (errorAjustes) return res.status(400).json({ error: errorAjustes });

    const cantidad = (body.cantidad !== undefined && body.cantidad !== '') ? Math.round(parseFloat(body.cantidad) * 1000) / 1000 : null;
    const valorUnitario = (body.valorUnitario !== undefined && body.valorUnitario !== '') ? Math.round(parseFloat(body.valorUnitario) * 1000) / 1000 : null;
    const errorCantidadValor = errorCantidadValorServicio(cantidad, valorUnitario);
    if (errorCantidadValor) return res.status(400).json({ error: errorCantidadValor });
    const topeValorBase = await obtenerTopeValorBaseServicio();
    if (cantidad !== null && valorUnitario !== null && (cantidad * valorUnitario) > topeValorBase) {
      return res.status(400).json({ error: `El Valor Base (Cantidad x Valor Unitario) no puede superar $${topeValorBase.toLocaleString('es-CO')}.` });
    }

    let formaDePago;
    if (contexto.modalidad === 'CREDITO') {
      formaDePago = 3;
    } else {
      formaDePago = (body.formaDePago !== undefined && body.formaDePago !== '') ? parseInt(body.formaDePago, 10) : null;
      if (formaDePago !== null && ![1, 2].includes(formaDePago)) {
        return res.status(400).json({ error: 'Forma de Pago inválida para RECAUDO (debe ser 1=Efectivo o 2=Transferencia).' });
      }
    }

    const { horaInicioStr, horaFinalStr, totalHora } = await calcularHorasServicio({
      horaInicioRaw: body.horaInicio,
      duracion: body.duracion,
      horaFinalRaw: body.horaFinal
    });

    // Misma quincena que los demás servicios del recibo y bloqueos de Facturación.
    // Un servicio guardado sin conexión se acepta aunque la quincena ya esté bloqueada
    // (Config_Parametros facturacion / Offline "Aceptar servicios sin conexión en quincena bloqueada").
    const errorPeriodo = (offline && offline.aceptarBloqueada)
      ? await periodoServicios.errorQuincenaRecibo(idRecibo, horaInicioStr, null, '')
      : await errorPeriodoServicioNuevo({
        idRecibo, horaInicio: horaInicioStr, operacion: contexto.operacion, formaDePago,
        clienteAFacturar: contexto.clienteAFacturar, rol: acceso.rol,
      });
    if (errorPeriodo) return res.status(400).json({ error: errorPeriodo });

    const fotoDocumentoUrl = await procesarFotoServicio(files.fotoDocumento?.[0], TIPO_DOC_FOTO_DOCUMENTO, idServicio, contexto, acceso);
    const fotoEvidenciaUrl = await procesarFotoServicio(files.fotoEvidencia?.[0], TIPO_DOC_FOTO_EVIDENCIA, idServicio, contexto, acceso);
    const fotoTransferenciaUrl = (formaDePago === 2)
      ? await procesarFotoServicio(files.fotoTransferencia?.[0], TIPO_DOC_FOTO_TRANSFERENCIA, idServicio, contexto, acceso)
      : null;

    // Rojo no se escoge en el formulario: solo queda en rojo al anular (botón ⛔ Anular)
    let estado = (body.estado || 'Yellow');
    if (!['Green', 'Yellow'].includes(estado)) estado = 'Yellow';
    if (estado === 'Green' && !puedeMarcarGreen({ cantidad, valorUnitario, formaDePago, fotoTransferenciaUrl })) {
      return res.status(400).json({ error: 'Para marcar el servicio en Verde debe tener Cantidad, Valor Unitario y Forma de Pago; si la Forma de Pago es Transferencia, también la Foto de Transferencia.' });
    }
    const edicion = (estado === 'Green') ? 'Completado' : 'Pendiente';

    // Manifiesto y Teléfono son de CREDITO, salvo que la operación los muestre también en RECAUDO
    const manifiesto = (contexto.modalidad === 'CREDITO' || configServicios.visibleEnConfig(configServ, 'Manifiesto')) ? ((body.manifiesto || '').trim() || null) : null;
    const telefonoServicio = (contexto.modalidad === 'CREDITO' || configServicios.visibleEnConfig(configServ, 'Telefono')) ? ((body.telefono || '').trim() || null) : null;
    const fechaTransferencia = (formaDePago === 2)
      ? (body.fechaTransferencia ? datetimeLocalToMySQL(body.fechaTransferencia) : formatearAhoraBogota())
      : null;

    await pool.execute(
      `INSERT INTO Dynamic_Servicios (
        IdServicio, IdRecibo, Estado, Usuario, Area, Fecha, Transportadora, Proveedor, Actividad,
        Vehiculo, Remolque, PL1, Unidad, Cantidad, \`Valor Unitario\`, Origen, Destino, Manifiesto,
        \`Foto Documento\`, Etapa, Muelle, \`Hora Inicio\`, \`Hora Final\`, \`Duración\`, \`Total Hora\`,
        \`Grupo Dtjo\`, Auxiliares, Notas, \`Foto Evidencia\`, \`Forma De Pago\`, \`Foto Transferencia\`,
        \`Fecha Transferencia\`, Observaciones, Telefono, \`Edición\`${offline ? ', IdOffline, FechaCaptura' : ''}
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?${offline ? ', ?, ?' : ''})`,
      [
        idServicio, idRecibo, estado, acceso.usuarioId || usuario,
        body.area ? parseInt(body.area, 10) : null,
        offline ? offline.fechaCaptura : formatearAhoraBogota(),
        body.transportadora || null,
        body.proveedor || null,
        body.actividad ? parseInt(body.actividad, 10) : null,
        body.vehiculo || null,
        (body.remolque || '').trim() || null,
        body.pl1 || null,
        body.unidad || null,
        cantidad, valorUnitario,
        (body.origen || '').trim() || null,
        (body.destino || '').trim() || null,
        manifiesto,
        fotoDocumentoUrl,
        (body.etapa || '').trim() || null,
        (body.muelle || '').trim() || null,
        horaInicioStr, horaFinalStr, body.duracion || null, totalHora,
        body.grupoDtjo || 'GRUPAL',
        (body.auxiliares || '').trim() || null,
        (body.notas || '').trim() || null,
        fotoEvidenciaUrl,
        formaDePago,
        fotoTransferenciaUrl,
        fechaTransferencia,
        (body.observaciones || '').trim() || null,
        telefonoServicio,
        edicion,
        ...(offline ? [offline.idOffline, offline.fechaCaptura] : [])
      ]
    );

    await recalcularRetencionesRecibo(idRecibo);
    // Placa de contado sin NIT: se completa con el NIT del recibo (no frena el guardado)
    await placasDepuracion.completarNitPlacaDeServicio(idServicio, auditoria.contexto(req, acceso));
    res.json({ ok: true, idServicio });
  } catch (err) {
    console.error('[facturacion] POST /api/recibos/:idRecibo/servicios:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── PUT /api/servicios/:idServicio (Editar Servicio) ────────────────────────────
router.put('/api/servicios/:idServicio', uploadServicio.fields([
  { name: 'fotoDocumento', maxCount: 1 },
  { name: 'fotoEvidencia', maxCount: 1 },
  { name: 'fotoTransferencia', maxCount: 1 }
]), async (req, res) => {
  try {
    const { usuario } = req.query;
    const { idServicio } = req.params;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoFacturacion(usuario, 'Servicios') || await computarAccesoFacturacion(usuario, 'Recibos');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [existRows] = await pool.execute('SELECT * FROM Dynamic_Servicios WHERE IdServicio = ? LIMIT 1', [idServicio]);
    if (!existRows.length) return res.status(404).json({ error: 'Servicio no encontrado' });
    const existente = existRows[0];

    let contexto = await obtenerContextoRecibo(existente.IdRecibo);
    if (!contexto) return res.status(404).json({ error: 'Recibo del servicio no encontrado' });

    if (!acceso.sinFiltro && acceso.operacionesFiltro && !acceso.operacionesFiltro.includes(contexto.operacion)) {
      return res.status(403).json({ error: 'No autorizado para editar este servicio' });
    }

    // Servicio validado (verde, o su recibo en verde): quien no edita validados solo puede cambiar
    // los campos marcados "Editable en verde" en Ajustes Servicios (Config_Servicios.editable_validado).
    const permisosRecibos = await obtenerPermisosRecibos(acceso.rol);
    let soloEditablesValidado = false;
    if (!permisosRecibos.editarValidados) {
      const estadoRecibo = await obtenerEstadoRecibo(existente.IdRecibo);
      soloEditablesValidado = existente.Estado === 'Green' || estadoRecibo === 'Green';
    }

    const body = req.body || {};
    const files = req.files || {};
    if (soloEditablesValidado) {
      if (typeof body.estado !== 'undefined' && body.estado !== existente.Estado) {
        return res.status(403).json({ error: 'Este servicio ya fue validado (verde): no se puede cambiar su Estado.' });
      }
      delete body.idRecibo; // reasignar a otro recibo no es un campo editable en verde
    }

    // Reasignar a otro Recibo: solo roles autorizados.
    let idReciboFinal = existente.IdRecibo;
    if (typeof body.idRecibo !== 'undefined' && body.idRecibo && body.idRecibo !== existente.IdRecibo) {
      if (!permisosRecibos.reasignarServicios) {
        return res.status(403).json({ error: 'No tiene permiso para reasignar este servicio a otro recibo.' });
      }
      const nuevoContexto = await obtenerContextoRecibo(body.idRecibo);
      if (!nuevoContexto) return res.status(400).json({ error: 'El Recibo destino no existe.' });
      if (!acceso.sinFiltro && acceso.operacionesFiltro && !acceso.operacionesFiltro.includes(nuevoContexto.operacion)) {
        return res.status(403).json({ error: 'No autorizado para mover el servicio a ese Recibo.' });
      }
      idReciboFinal = body.idRecibo;
      contexto = nuevoContexto;
    }

    // Ajustes de la operación (Config_Servicios): obligatorios y habilitados; se aceptan los
    // valores que el servicio ya tenía guardados aunque hoy no estén habilitados.
    const anterioresServ = {};
    configServicios.CAMPOS.Servicio.forEach((c) => { anterioresServ[c.bodyKey] = existente[c.columna]; });
    const configServ = await configServicios.resolverConfig({
      seccion: 'Servicio', operacion: contexto.operacion, modalidad: contexto.modalidad, rol: acceso.rol,
      contexto: { clienteAFacturar: contexto.clienteAFacturar },
    });
    if (soloEditablesValidado) {
      const editables = new Set(Object.values(configServ).filter((c) => c.editableValidado).map((c) => c.bodyKey));
      if (!editables.size) {
        return res.status(403).json({ error: 'Este servicio ya fue validado (verde) y no puede editarse.' });
      }
      // Lo que no es editable en verde conserva lo guardado: se quita del body y de los adjuntos
      configServicios.CAMPOS.Servicio.forEach((c) => {
        if (!editables.has(c.bodyKey)) { delete body[c.bodyKey]; delete files[c.bodyKey]; }
      });
      // Foto Transferencia solo si está marcada "Editable en verde" (ya se quitó arriba si no lo está)
      ['estado', 'formaDePago', 'fechaTransferencia'].forEach((k) => { delete body[k]; delete files[k]; });
      if (!editables.has('horaInicio') && !editables.has('duracion')) delete body.horaFinal;
    }
    const errorAjustes = await configServicios.aplicarConfig({
      seccion: 'Servicio', operacion: contexto.operacion, modalidad: contexto.modalidad, rol: acceso.rol, body,
      anteriores: anterioresServ, crear: false, config: configServ,
      archivos: { fotoDocumento: !!files.fotoDocumento?.[0], fotoEvidencia: !!files.fotoEvidencia?.[0] },
    });
    if (errorAjustes) return res.status(400).json({ error: errorAjustes });

    const cantidad = (typeof body.cantidad !== 'undefined')
      ? ((body.cantidad !== '') ? Math.round(parseFloat(body.cantidad) * 1000) / 1000 : null)
      : existente.Cantidad;
    const valorUnitario = (typeof body.valorUnitario !== 'undefined')
      ? ((body.valorUnitario !== '') ? Math.round(parseFloat(body.valorUnitario) * 1000) / 1000 : null)
      : existente['Valor Unitario'];
    // Un servicio anulado (rojo) conserva su 0; uno validado que solo edita otros campos no se frena
    const revisarCantidadValor = existente.Estado !== 'Red'
      && (!soloEditablesValidado || typeof body.cantidad !== 'undefined' || typeof body.valorUnitario !== 'undefined');
    if (revisarCantidadValor) {
      const errorCantidadValor = errorCantidadValorServicio(cantidad, valorUnitario);
      if (errorCantidadValor) return res.status(400).json({ error: errorCantidadValor });
    }
    const topeValorBase = await obtenerTopeValorBaseServicio();
    if (cantidad !== null && valorUnitario !== null && (cantidad * valorUnitario) > topeValorBase) {
      return res.status(400).json({ error: `El Valor Base (Cantidad x Valor Unitario) no puede superar $${topeValorBase.toLocaleString('es-CO')}.` });
    }

    let formaDePago;
    if (contexto.modalidad === 'CREDITO') {
      formaDePago = 3;
    } else if (typeof body.formaDePago !== 'undefined') {
      formaDePago = (body.formaDePago !== '') ? parseInt(body.formaDePago, 10) : null;
      if (formaDePago !== null && ![1, 2].includes(formaDePago)) {
        return res.status(400).json({ error: 'Forma de Pago inválida para RECAUDO (debe ser 1=Efectivo o 2=Transferencia).' });
      }
    } else {
      formaDePago = existente['Forma De Pago'];
    }
    // Servicio prellenado por el cliente (azul): al completarlo es obligatorio escoger la Forma de Pago
    if (existente.Estado === 'Blue' && contexto.modalidad !== 'CREDITO' && ![1, 2].includes(Number(formaDePago))) {
      return res.status(400).json({ error: 'Escoja la Forma de Pago (Efectivo o Transferencia) para completar el servicio prellenado por el cliente.' });
    }

    // Soporte de transferencia validado por Contabilidad (Contabilidad › Transferencias): ya no se
    // puede cambiar la Foto Transferencia ni quitar la Forma de Pago Transferencia (borraría la foto).
    if (String(existente['Validado Transferencia'] || '').toUpperCase() === 'SI') {
      if (files.fotoTransferencia?.[0]) {
        return res.status(400).json({ error: 'La Foto de Transferencia ya fue validada por Contabilidad y no se puede cambiar.' });
      }
      if (Number(formaDePago) !== 2) {
        return res.status(400).json({ error: 'La transferencia ya fue validada por Contabilidad: no se puede cambiar la Forma de Pago.' });
      }
    }

    // Periodo: solo si cambia la Hora Inicio (quincena y bloqueos) o el recibo (quincena del
    // recibo destino). Sin esos cambios el servicio se edita, valida o mueve sin revisarlos.
    const horaInicioNueva = (typeof body.horaInicio !== 'undefined' && body.horaInicio) ? datetimeLocalToMySQL(body.horaInicio) : null;
    const cambiaHoraInicio = !!horaInicioNueva
      && horaInicioNueva.slice(0, 16) !== periodoServicios.textoFechaHora(existente['Hora Inicio']).slice(0, 16);
    if (cambiaHoraInicio || idReciboFinal !== existente.IdRecibo) {
      const errorQuincena = await periodoServicios.errorQuincenaRecibo(idReciboFinal, horaInicioNueva || existente['Hora Inicio'], idServicio);
      if (errorQuincena) return res.status(400).json({ error: errorQuincena });
    }
    if (cambiaHoraInicio && !permisosRecibos.registrarEnPeriodoBloqueado) {
      const errorBloqueo = await periodoServicios.errorBloqueo({
        fecha: horaInicioNueva, operacion: contexto.operacion, regional: await obtenerRegionalDeOperacion(contexto.operacion),
        formaDePago, clienteAFacturar: contexto.clienteAFacturar,
      });
      if (errorBloqueo) return res.status(400).json({ error: errorBloqueo });
    }

    const fotoDocumentoUrl = files.fotoDocumento?.[0]
      ? await procesarFotoServicio(files.fotoDocumento[0], TIPO_DOC_FOTO_DOCUMENTO, idServicio, contexto, acceso)
      : existente['Foto Documento'];
    const fotoEvidenciaUrl = files.fotoEvidencia?.[0]
      ? await procesarFotoServicio(files.fotoEvidencia[0], TIPO_DOC_FOTO_EVIDENCIA, idServicio, contexto, acceso)
      : existente['Foto Evidencia'];
    let fotoTransferenciaUrl = existente['Foto Transferencia'];
    if (formaDePago === 2 && files.fotoTransferencia?.[0]) {
      fotoTransferenciaUrl = await procesarFotoServicio(files.fotoTransferencia[0], TIPO_DOC_FOTO_TRANSFERENCIA, idServicio, contexto, acceso);
    } else if (formaDePago !== 2) {
      fotoTransferenciaUrl = null;
    }

    // Rojo no se escoge en el formulario (para quitar un servicio está ⛔ Anular); si ya estaba en rojo
    // (anulado o bloqueado por Facturación) se conserva al editar otros campos.
    let estado = (typeof body.estado !== 'undefined') ? body.estado : existente.Estado;
    if (estado === 'Red' && existente.Estado !== 'Red') {
      return res.status(400).json({ error: 'El servicio no se puede pasar a rojo desde el formulario. Para quitarlo use el botón ⛔ Anular.' });
    }
    // Azul = prellenado por el cliente: para guardar hay que completarlo y escoger Verde o Amarillo
    if (existente.Estado === 'Blue' && !['Green', 'Yellow'].includes(estado)) {
      return res.status(400).json({ error: 'Este servicio lo prellenó el cliente (azul). Complete los datos y escoja Verde o Amarillo para guardarlo.' });
    }
    if (!['Green', 'Yellow', 'Red'].includes(estado)) estado = 'Yellow';
    if (estado === 'Green' && !puedeMarcarGreen({
      cantidad, valorUnitario, formaDePago, fotoTransferenciaUrl, sinFotoTransferencia: permisosRecibos.verdeSinFotoTransferencia,
    })) {
      return res.status(400).json({ error: 'Para marcar el servicio en Verde debe tener Cantidad, Valor Unitario y Forma de Pago; si la Forma de Pago es Transferencia, también la Foto de Transferencia.' });
    }
    const edicion = (estado === 'Green') ? 'Completado' : 'Pendiente';

    const horaInicioRaw = (typeof body.horaInicio !== 'undefined') ? body.horaInicio : null;
    const horaFinalRaw = (typeof body.horaFinal !== 'undefined') ? body.horaFinal : null;
    const duracion = (typeof body.duracion !== 'undefined') ? body.duracion : existente['Duración'];
    let horaInicioStr = existente['Hora Inicio'];
    let horaFinalStr = existente['Hora Final'];
    let totalHora = existente['Total Hora'];
    if (typeof body.horaInicio !== 'undefined' || typeof body.duracion !== 'undefined' || typeof body.horaFinal !== 'undefined') {
      const calc = await calcularHorasServicio({
        horaInicioRaw: horaInicioRaw || (existente['Hora Inicio'] ? String(existente['Hora Inicio']).slice(0, 16).replace(' ', 'T') : null),
        duracion,
        horaFinalRaw: horaFinalRaw || (existente['Hora Final'] ? String(existente['Hora Final']).slice(0, 16).replace(' ', 'T') : null)
      });
      horaInicioStr = calc.horaInicioStr;
      horaFinalStr = calc.horaFinalStr;
      totalHora = calc.totalHora;
    }

    const manifiesto = (contexto.modalidad === 'CREDITO' || configServicios.visibleEnConfig(configServ, 'Manifiesto'))
      ? ((typeof body.manifiesto !== 'undefined') ? ((body.manifiesto || '').trim() || null) : existente.Manifiesto)
      : null;
    const telefonoServicio = (contexto.modalidad === 'CREDITO' || configServicios.visibleEnConfig(configServ, 'Telefono'))
      ? ((typeof body.telefono !== 'undefined') ? ((body.telefono || '').trim() || null) : existente.Telefono)
      : null;
    const fechaTransferencia = (formaDePago === 2)
      ? ((typeof body.fechaTransferencia !== 'undefined' && body.fechaTransferencia) ? datetimeLocalToMySQL(body.fechaTransferencia) : (existente['Fecha Transferencia'] || formatearAhoraBogota()))
      : null;

    // IMPORTANTE: `existente` trae las columnas con el nombre EXACTO de MySQL (ej. "Grupo Dtjo",
    // "Valor Unitario"), no el nombre camelCase del body — el segundo argumento debe ser ese
    // nombre real de columna, nunca el mismo que bodyKey.
    const campo = (bodyKey, dbKey, transform) => (typeof body[bodyKey] !== 'undefined') ? transform(body[bodyKey]) : existente[dbKey];

    // Auditoría de cambios: el UPDATE y su registro van en la misma transacción
    const refServicio = await consecutivoDeRecibo(idReciboFinal);
    await auditoria.editarFila(auditoria.contexto(req, acceso), {
      modulo: 'facturacion', seccion: 'Servicios', tabla: 'Dynamic_Servicios', llave: 'IdServicio',
      registroId: idServicio, referencia: refServicio,
    }, (conn) => conn.execute(
      `UPDATE Dynamic_Servicios SET
        IdRecibo = ?, Estado = ?, Area = ?, Transportadora = ?, Proveedor = ?, Actividad = ?,
        Vehiculo = ?, Remolque = ?, PL1 = ?, Unidad = ?, Cantidad = ?, \`Valor Unitario\` = ?,
        Origen = ?, Destino = ?, Manifiesto = ?, \`Foto Documento\` = ?, Etapa = ?, Muelle = ?,
        \`Hora Inicio\` = ?, \`Hora Final\` = ?, \`Duración\` = ?, \`Total Hora\` = ?, \`Grupo Dtjo\` = ?,
        Auxiliares = ?, Notas = ?, \`Foto Evidencia\` = ?, \`Forma De Pago\` = ?, \`Foto Transferencia\` = ?,
        \`Fecha Transferencia\` = ?, Observaciones = ?, Telefono = ?, \`Edición\` = ?
      WHERE IdServicio = ?`,
      [
        idReciboFinal, estado,
        campo('area', 'Area', (v) => v ? parseInt(v, 10) : null),
        campo('transportadora', 'Transportadora', (v) => v || null),
        campo('proveedor', 'Proveedor', (v) => v || null),
        campo('actividad', 'Actividad', (v) => v ? parseInt(v, 10) : null),
        campo('vehiculo', 'Vehiculo', (v) => v || null),
        campo('remolque', 'Remolque', (v) => (v || '').trim() || null),
        campo('pl1', 'PL1', (v) => v || null),
        campo('unidad', 'Unidad', (v) => v || null),
        cantidad, valorUnitario,
        campo('origen', 'Origen', (v) => (v || '').trim() || null),
        campo('destino', 'Destino', (v) => (v || '').trim() || null),
        manifiesto,
        fotoDocumentoUrl,
        campo('etapa', 'Etapa', (v) => (v || '').trim() || null),
        campo('muelle', 'Muelle', (v) => (v || '').trim() || null),
        horaInicioStr, horaFinalStr, duracion || null, totalHora,
        campo('grupoDtjo', 'Grupo Dtjo', (v) => v || 'GRUPAL'),
        campo('auxiliares', 'Auxiliares', (v) => (v || '').trim() || null),
        campo('notas', 'Notas', (v) => (v || '').trim() || null),
        fotoEvidenciaUrl,
        formaDePago,
        fotoTransferenciaUrl,
        fechaTransferencia,
        campo('observaciones', 'Observaciones', (v) => (v || '').trim() || null),
        telefonoServicio,
        edicion,
        idServicio
      ]
    ));

    // Pasó a Transferencia y quedó sin foto: aviso a los responsables de la operación (no frena el guardado)
    if (formaDePago === 2 && Number(existente['Forma De Pago']) !== 2 && !fotoTransferenciaUrl) {
      avisarFotoTransferenciaPendiente({ idServicio, acceso })
        .catch((err) => console.error('[facturacion] Aviso de Foto de Transferencia pendiente:', err.message));
    }

    // Subtotal del recibo cambió (valor, cantidad o se movió a otro recibo): recalcular retenciones
    await recalcularRetencionesRecibo(idReciboFinal);
    if (idReciboFinal !== existente.IdRecibo) await recalcularRetencionesRecibo(existente.IdRecibo);
    await placasDepuracion.completarNitPlacaDeServicio(idServicio, auditoria.contexto(req, acceso));
    res.json({ ok: true, idServicio });
  } catch (err) {
    console.error('[facturacion] PUT /api/servicios/:idServicio:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── Anular servicios (botón ⛔ Anular del detalle y anulación masiva de la tabla) ─────────────
// Estado Rojo, Valor Unitario 0, Forma de Pago 0 (ANULADO), Edición Pendiente, Usuario = quien anula y
// Observaciones = la nota que escriba (vacía: 'anular'). Roles (Config_Parametros facturacion / Recibos):
//   'Roles que pueden anular servicios'             → en cualquier estado (también verdes).
//   'Roles que pueden anular servicios en amarillo' → solo servicios en amarillo.
// Devuelve el acceso y permisos del usuario, o responde el error y devuelve null.
async function accesoAnularServicios(usuario, res) {
  if (!usuario) { res.status(400).json({ error: 'usuario requerido' }); return null; }
  const acceso = await computarAccesoFacturacion(usuario, 'Servicios') || await computarAccesoFacturacion(usuario, 'Recibos');
  if (!acceso) { res.status(403).json({ error: 'No autorizado' }); return null; }
  const permisos = await obtenerPermisosRecibos(acceso.rol);
  if (!permisos.anularServicios && !permisos.anularServiciosAmarillo) {
    res.status(403).json({ error: 'Su rol no tiene permiso para anular servicios.' });
    return null;
  }
  return { acceso, todos: permisos.anularServicios };
}

// Anula los servicios que se puedan y dice por qué no los demás: { anulados: [ids], omitidos: [{ idServicio, motivo }] }
async function anularServicios({ usuario, acceso, todos, ids, observaciones, ctx }) {
  const unicos = [...new Set((ids || []).map(id => String(id || '').trim()).filter(Boolean))];
  const omitidos = [];
  const anulados = [];
  if (!unicos.length) return { anulados, omitidos };
  const [filas] = await pool.query(
    `SELECT s.IdServicio, s.IdRecibo, s.Estado, s.\`Forma De Pago\` AS formaDePago, s.\`Validado Transferencia\` AS validado,
            r.\`Operación\` AS operacion, r.\`Consecutivo Recibo\` AS consecutivo
       FROM Dynamic_Servicios s LEFT JOIN Dynamic_Recibos r ON r.IdRecibo = s.IdRecibo
      WHERE s.IdServicio IN (?)`,
    [unicos]
  );
  const porId = new Map(filas.map(f => [f.IdServicio, f]));
  const nota = String(observaciones || '').trim().slice(0, 512) || 'anular';
  const recibos = new Set();
  for (const id of unicos) {
    const s = porId.get(id);
    let motivo = null;
    if (!s) motivo = 'Servicio no encontrado.';
    else if (servicioYaAnulado(s.Estado, s.formaDePago)) motivo = 'Ya está anulado.';
    else if (String(s.validado || '').toUpperCase() === 'SI') motivo = 'La transferencia ya fue validada por Contabilidad.';
    else if (!acceso.sinFiltro && !(acceso.operacionesFiltro || []).includes(s.operacion)) motivo = 'No tiene acceso a la operación de este servicio.';
    else if (!todos && String(s.Estado || '').toLowerCase() !== 'yellow') motivo = 'Su rol solo puede anular servicios en amarillo.';
    if (motivo) { omitidos.push({ idServicio: id, motivo }); continue; }
    // Auditoría: la anulación queda como EDITAR con la nota como motivo
    await auditoria.editarFila(ctx || auditoria.contexto(null, acceso), {
      modulo: 'facturacion', seccion: 'Servicios', tabla: 'Dynamic_Servicios', llave: 'IdServicio',
      registroId: id, referencia: s.consecutivo, motivo: `Anulación: ${nota}`,
    }, (conn) => conn.execute(
      `UPDATE Dynamic_Servicios SET
        Estado = 'Red', \`Valor Unitario\` = 0, \`Forma De Pago\` = 0, Usuario = ?, Observaciones = ?, \`Edición\` = 'Pendiente'
      WHERE IdServicio = ?`,
      [String(usuario).slice(0, 50), nota, id]
    ));
    anulados.push(id);
    recibos.add(s.IdRecibo);
  }
  for (const idRecibo of recibos) await recalcularRetencionesRecibo(idRecibo);
  return { anulados, omitidos };
}

// Máximo de servicios por anulación masiva (la tabla muestra hasta 500)
const MAX_ANULAR_MASIVO = 500;

// ── POST /api/servicios/anular-masivo  body: { ids: [...], observaciones } ──────
router.post('/api/servicios/anular-masivo', async (req, res) => {
  try {
    const { usuario } = req.query;
    const a = await accesoAnularServicios(usuario, res);
    if (!a) return;
    const ids = Array.isArray(req.body && req.body.ids) ? req.body.ids : [];
    if (!ids.length) return res.status(400).json({ error: 'No hay servicios seleccionados.' });
    if (ids.length > MAX_ANULAR_MASIVO) return res.status(400).json({ error: `Máximo ${MAX_ANULAR_MASIVO} servicios por vez.` });
    const r = await anularServicios({ usuario, acceso: a.acceso, todos: a.todos, ids, observaciones: req.body.observaciones, ctx: auditoria.contexto(req, a.acceso) });
    res.json({ ok: true, ...r });
  } catch (err) {
    console.error('[facturacion] POST /api/servicios/anular-masivo:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── Pasar varios servicios a un solo recibo (casillas de la pestaña Servicios) ─────────────────
// Rol: Config_Parametros facturacion / Recibos 'Roles que pueden pasar varios servicios a otro recibo'.
// El recibo destino debe ser de la misma operación y modalidad que los servicios; cada servicio se
// revisa igual que al editarlo (validados, quincena del recibo destino) y se dice por qué no los demás.
const MAX_REASIGNAR_MASIVO = 500;
const DIAS_RECIBOS_REASIGNAR_MASIVO = 20;

async function accesoReasignarMasivo(usuario, res) {
  if (!usuario) { res.status(400).json({ error: 'usuario requerido' }); return null; }
  const acceso = await computarAccesoFacturacion(usuario, 'Servicios') || await computarAccesoFacturacion(usuario, 'Recibos');
  if (!acceso) { res.status(403).json({ error: 'No autorizado' }); return null; }
  const permisos = await obtenerPermisosRecibos(acceso.rol);
  if (!permisos.reasignarServiciosMasivo) {
    res.status(403).json({ error: 'Su rol no tiene permiso para pasar varios servicios a otro recibo.' });
    return null;
  }
  return { acceso, permisos };
}

function idsUnicos(ids) {
  return [...new Set((Array.isArray(ids) ? ids : []).map(id => String(id || '').trim()).filter(Boolean))];
}

async function serviciosParaReasignar(ids) {
  const [filas] = await pool.query(
    `SELECT s.IdServicio, s.IdRecibo, s.Estado, DATE_FORMAT(s.\`Hora Inicio\`, '%Y-%m-%d %H:%i:%s') AS horaInicio,
            r.\`Operación\` AS operacion, UPPER(COALESCE(r.Modalidad, '')) AS modalidad, r.\`Consecutivo Recibo\` AS consecutivo
       FROM Dynamic_Servicios s LEFT JOIN Dynamic_Recibos r ON r.IdRecibo = s.IdRecibo
      WHERE s.IdServicio IN (?)`,
    [ids]
  );
  return filas;
}

// ── POST /api/servicios/reasignar-masivo/opciones  body: { ids } → recibos a los que se pueden pasar ──
router.post('/api/servicios/reasignar-masivo/opciones', async (req, res) => {
  try {
    const a = await accesoReasignarMasivo(req.query.usuario, res);
    if (!a) return;
    const ids = idsUnicos(req.body && req.body.ids);
    if (!ids.length) return res.status(400).json({ error: 'No hay servicios seleccionados.' });
    if (ids.length > MAX_REASIGNAR_MASIVO) return res.status(400).json({ error: `Máximo ${MAX_REASIGNAR_MASIVO} servicios por vez.` });
    const filas = await serviciosParaReasignar(ids);
    if (!filas.length) return res.status(404).json({ error: 'No se encontraron los servicios seleccionados.' });
    const operaciones = [...new Set(filas.map(f => f.operacion || ''))];
    if (operaciones.length > 1) {
      return res.status(400).json({ error: `Los servicios seleccionados son de varias operaciones (${operaciones.join(', ')}). Seleccione servicios de una sola operación.` });
    }
    const operacion = operaciones[0];
    if (!a.acceso.sinFiltro && !(a.acceso.operacionesFiltro || []).includes(operacion)) {
      return res.status(403).json({ error: 'No tiene acceso a la operación de estos servicios.' });
    }
    // Recibos de la operación con servicios hasta 20 días antes o después de los seleccionados
    const fechas = filas.map(f => f.horaInicio).filter(Boolean).sort();
    const base = fechas.length ? [fechas[0].slice(0, 10), fechas[fechas.length - 1].slice(0, 10)] : [null, null];
    const [recibos] = await pool.query(
      `SELECT r.IdRecibo AS idRecibo, r.\`Consecutivo Recibo\` AS consecutivo, r.Placa AS placa,
              UPPER(COALESCE(r.Modalidad, '')) AS modalidad, r.\`Cliente a Facturar\` AS clienteAFacturar,
              r.\`Cliente por Placa\` AS clientePlaca,
              DATE_FORMAT(MIN(s.\`Hora Inicio\`), '%Y-%m-%d') AS desde, DATE_FORMAT(MAX(s.\`Hora Inicio\`), '%Y-%m-%d') AS hasta,
              COUNT(s.IdServicio) AS servicios
         FROM Dynamic_Recibos r LEFT JOIN Dynamic_Servicios s ON s.IdRecibo = r.IdRecibo
        WHERE r.\`Operación\` = ?
          AND (
            (s.\`Hora Inicio\` BETWEEN DATE_SUB(COALESCE(?, CURDATE()), INTERVAL ? DAY) AND DATE_ADD(COALESCE(?, CURDATE()), INTERVAL ? DAY) + INTERVAL 1 DAY)
            OR (s.IdServicio IS NULL AND r.Fecha >= DATE_SUB(CURDATE(), INTERVAL ? DAY))
          )
        GROUP BY r.IdRecibo
        ORDER BY r.\`Consecutivo Recibo\` DESC
        LIMIT 1000`,
      [operacion, base[0], DIAS_RECIBOS_REASIGNAR_MASIVO, base[1], DIAS_RECIBOS_REASIGNAR_MASIVO, DIAS_RECIBOS_REASIGNAR_MASIVO]
    );
    res.json({
      ok: true, operacion, encontrados: filas.length,
      modalidades: [...new Set(filas.map(f => f.modalidad))],
      recibos: recibos.map(r => ({ ...r, servicios: Number(r.servicios) || 0 })),
      dias: DIAS_RECIBOS_REASIGNAR_MASIVO,
    });
  } catch (err) {
    console.error('[facturacion] POST /api/servicios/reasignar-masivo/opciones:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/servicios/reasignar-masivo  body: { ids, idRecibo } ──────────────────────────────
router.post('/api/servicios/reasignar-masivo', async (req, res) => {
  try {
    const a = await accesoReasignarMasivo(req.query.usuario, res);
    if (!a) return;
    const { acceso, permisos } = a;
    const ids = idsUnicos(req.body && req.body.ids);
    const idRecibo = String((req.body && req.body.idRecibo) || '').trim();
    if (!ids.length) return res.status(400).json({ error: 'No hay servicios seleccionados.' });
    if (ids.length > MAX_REASIGNAR_MASIVO) return res.status(400).json({ error: `Máximo ${MAX_REASIGNAR_MASIVO} servicios por vez.` });
    if (!idRecibo) return res.status(400).json({ error: 'Escoja el recibo al que pasará los servicios.' });
    const destino = await obtenerContextoRecibo(idRecibo);
    if (!destino) return res.status(400).json({ error: 'El Recibo destino no existe.' });
    if (!acceso.sinFiltro && !(acceso.operacionesFiltro || []).includes(destino.operacion)) {
      return res.status(403).json({ error: 'No autorizado para pasar servicios a ese Recibo.' });
    }
    const modalidadDestino = String(destino.modalidad || '').toUpperCase();
    const refDestino = await consecutivoDeRecibo(idRecibo);
    const ctx = auditoria.contexto(req, acceso);
    const filas = await serviciosParaReasignar(ids);
    const porId = new Map(filas.map(f => [f.IdServicio, f]));
    const estadosRecibo = new Map();
    const estadoReciboDe = async (id) => {
      if (!estadosRecibo.has(id)) estadosRecibo.set(id, await obtenerEstadoRecibo(id));
      return estadosRecibo.get(id);
    };
    const movidos = [];
    const omitidos = [];
    const origenes = new Set();
    for (const id of ids) {
      const s = porId.get(id);
      let motivo = null;
      if (!s) motivo = 'Servicio no encontrado.';
      else if (s.IdRecibo === idRecibo) motivo = 'Ya está en ese recibo.';
      else if (!acceso.sinFiltro && !(acceso.operacionesFiltro || []).includes(s.operacion)) motivo = 'No tiene acceso a la operación de este servicio.';
      else if (s.operacion !== destino.operacion) motivo = `Es de otra operación (${s.operacion || 'sin operación'}).`;
      else if (s.modalidad !== modalidadDestino) motivo = `Su recibo es ${s.modalidad || 'sin modalidad'} y el destino ${modalidadDestino || 'sin modalidad'}.`;
      else if (!permisos.editarValidados && (s.Estado === 'Green' || await estadoReciboDe(s.IdRecibo) === 'Green')) motivo = 'Ya fue validado (verde).';
      else motivo = await periodoServicios.errorQuincenaRecibo(idRecibo, s.horaInicio, id);
      if (motivo) { omitidos.push({ idServicio: id, motivo }); continue; }
      await auditoria.editarFila(ctx, {
        modulo: 'facturacion', seccion: 'Servicios', tabla: 'Dynamic_Servicios', llave: 'IdServicio',
        registroId: id, referencia: refDestino, motivo: `Pasado del recibo ${s.consecutivo || s.IdRecibo} al ${refDestino || idRecibo}`,
      }, (conn) => conn.execute('UPDATE Dynamic_Servicios SET IdRecibo = ? WHERE IdServicio = ?', [idRecibo, id]));
      movidos.push(id);
      origenes.add(s.IdRecibo);
    }
    // Subtotales cambiaron: recalcular retenciones del destino y de los recibos de donde salieron
    if (movidos.length) {
      await recalcularRetencionesRecibo(idRecibo);
      for (const idOrigen of origenes) await recalcularRetencionesRecibo(idOrigen);
    }
    res.json({ ok: true, movidos, omitidos, recibo: refDestino || idRecibo });
  } catch (err) {
    console.error('[facturacion] POST /api/servicios/reasignar-masivo:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/servicios/:idServicio/anular ──────────────────────────────────────
router.post('/api/servicios/:idServicio/anular', async (req, res) => {
  try {
    const { usuario } = req.query;
    const a = await accesoAnularServicios(usuario, res);
    if (!a) return;
    const r = await anularServicios({
      usuario, acceso: a.acceso, todos: a.todos, ids: [req.params.idServicio], observaciones: req.body && req.body.observaciones, ctx: auditoria.contexto(req, a.acceso),
    });
    if (r.omitidos.length) return res.status(400).json({ error: r.omitidos[0].motivo });
    res.json({ ok: true, idServicio: req.params.idServicio });
  } catch (err) {
    console.error('[facturacion] POST /api/servicios/:idServicio/anular:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── DELETE /api/servicios/:idServicio (solo Rol Sistema) ────────────────────────
router.delete('/api/servicios/:idServicio', async (req, res) => {
  try {
    const { usuario } = req.query;
    const { idServicio } = req.params;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoFacturacion(usuario, 'Servicios') || await computarAccesoFacturacion(usuario, 'Recibos');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    if (!(await obtenerPermisosRecibos(acceso.rol)).eliminarServicios) return res.status(403).json({ error: 'Su rol no tiene permiso para eliminar servicios.' });

    const [existRows] = await pool.execute('SELECT IdRecibo FROM Dynamic_Servicios WHERE IdServicio = ? LIMIT 1', [idServicio]);
    if (!existRows.length) return res.status(404).json({ error: 'Servicio no encontrado' });

    const contexto = await obtenerContextoRecibo(existRows[0].IdRecibo);
    if (contexto && !acceso.sinFiltro && acceso.operacionesFiltro && !acceso.operacionesFiltro.includes(contexto.operacion)) {
      return res.status(403).json({ error: 'No autorizado para eliminar este servicio' });
    }

    const refServicio = await consecutivoDeRecibo(existRows[0].IdRecibo);
    await auditoria.eliminarFila(auditoria.contexto(req, acceso), {
      modulo: 'facturacion', seccion: 'Servicios', tabla: 'Dynamic_Servicios', llave: 'IdServicio',
      registroId: idServicio, referencia: refServicio,
    }, (conn) => conn.execute('DELETE FROM Dynamic_Servicios WHERE IdServicio = ?', [idServicio]));
    await recalcularRetencionesRecibo(existRows[0].IdRecibo);
    res.json({ ok: true, idServicio });
  } catch (err) {
    console.error('[facturacion] DELETE /api/servicios/:idServicio:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// ── SECCIÓN TICKETS (Dynamic_Tickets) ─────────────────────────────────────────
// Solo se muestran los tickets donde modulo = 'Servicios'
// ══════════════════════════════════════════════════════════════════════════════

const ESTADOS_TICKET_VALIDOS = ['En Proceso', 'Pendiente', 'Resuelto', 'Rechazado'];

// Botón "+ Ticket": widget compartido entre módulos (public/js/ticket-boton.js),
// backend genérico en src/routes/tickets.js (POST /tickets/api/crear, etc.).
// El único endpoint que sigue viviendo aquí es este: la lista de recibos
// recientes es del dominio de Servicios/Facturación (Dynamic_Recibos), así
// que el widget lo llama aparte solo cuando el Módulo elegido es "Servicios".
//
// ── GET /api/tickets/recibos-recientes (selector manual cuando no hay Recibo/Servicio abierto) ──
router.get('/api/tickets/recibos-recientes', async (req, res) => {
  try {
    const { usuario, operacion } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    if (!operacion) return res.status(400).json({ error: 'operacion requerida' });

    const acceso = await computarAccesoFacturacion(usuario, 'Servicios');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    if (!acceso.sinFiltro && !(acceso.operacionesFiltro || []).includes(operacion)) {
      return res.status(403).json({ error: 'No autorizado para esta operación' });
    }

    const [rows] = await pool.execute(
      `SELECT IdRecibo as idRecibo, \`Consecutivo Recibo\` as consecutivo
       FROM Dynamic_Recibos
       WHERE Operación = ? AND Fecha >= (NOW() - INTERVAL 30 DAY)
       ORDER BY Fecha DESC
       LIMIT 300`,
      [operacion]
    );
    // ?consecutivo= (ticket abierto desde una dirección): ese recibo se incluye aunque tenga más de 30 días
    const consecutivo = String(req.query.consecutivo || '').trim();
    if (consecutivo && !rows.some((r) => r.consecutivo === consecutivo || r.idRecibo === consecutivo)) {
      const [extra] = await pool.execute(
        `SELECT IdRecibo as idRecibo, \`Consecutivo Recibo\` as consecutivo
         FROM Dynamic_Recibos WHERE Operación = ? AND (\`Consecutivo Recibo\` = ? OR IdRecibo = ?) LIMIT 1`,
        [operacion, consecutivo, consecutivo]
      );
      rows.unshift(...extra);
    }
    res.json(rows);
  } catch (err) {
    console.error('[facturacion] GET /api/tickets/recibos-recientes:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/tickets ──────────────────────────────────────────────────────────
router.get('/api/tickets', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoFacturacion(usuario, 'Tickets');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const {
      estado,
      regional,
      operacion,
      calificacion,
      q,
      sortCol,
      sortDir,
      limit = 500,
      offset = 0
    } = req.query;

    const whereClauses = [`t.modulo = 'Servicios'`];
    const params = [];

    // Scope por rol
    if (!acceso.sinFiltro) {
      if (!acceso.operacionesFiltro || !acceso.operacionesFiltro.length) {
        return res.json({ total: 0, rows: [] });
      }
      whereClauses.push(`t.\`Operación\` IN (${acceso.operacionesFiltro.map(() => '?').join(',')})`);
      params.push(...acceso.operacionesFiltro);
    }

    // Estado (default: En Proceso)
    const estadoFiltro = (typeof estado === 'undefined' || estado === null || estado === '') ? 'En Proceso' : estado;
    if (estadoFiltro !== 'todos') {
      whereClauses.push('t.Estado = ?');
      params.push(estadoFiltro);
    }

    // Regional
    if (regional && regional !== 'todas') {
      whereClauses.push('mo.REGIONAL = ?');
      params.push(regional);
    }

    // Operación
    if (operacion && operacion !== 'todas') {
      whereClauses.push('t.`Operación` = ?');
      params.push(operacion);
    }

    // Calificación: "5 estrellas" … "1 estrella", "Por calificar", "Sin calificación"
    if (calificacion) {
      whereClauses.push(`(${SQL_ETIQUETA_CALIFICACION}) = ?`);
      params.push(calificacion);
    }

    // Búsqueda libre: Ticket, IdRecibo, Usuario (solicitante)
    if (q && q.trim()) {
      const qLike = `%${q.trim()}%`;
      whereClauses.push(`(
        t.Ticket LIKE ?
        OR t.idrecibo LIKE ?
        OR t.solicitante LIKE ?
      )`);
      params.push(qLike, qLike, qLike);
    }

    const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';

    const sortMap = {
      estado: 't.Estado',
      ticket: 't.Ticket',
      operacion: 't.`Operación`',
      fecha_registro: 't.fecha_registro',
      motivo: 't.motivo',
      idrecibo: 't.idrecibo',
      solicitante: 't.solicitante',
      fecha_finalizacion: 't.fecha_finalizacion',
      satisfaccion: 't.satisfaccion',
      fecha_calificacion: 't.fecha_calificacion'
    };

    const orderCol = sortMap[sortCol] || 't.fecha_registro';
    const orderDir = (String(sortDir || '').toUpperCase() === 'ASC') ? 'ASC' : 'DESC';
    const limitNum = Math.min(Math.max(parseInt(limit, 10) || 500, 1), 1000);
    const offsetNum = Math.max(parseInt(offset, 10) || 0, 0);

    const [rows] = await pool.query(`
      SELECT
        t.Ticket as ticket,
        t.fecha_registro as fechaRegistro,
        t.\`Operación\` as operacion,
        t.solicitante as solicitante,
        t.modulo as modulo,
        t.motivo as motivo,
        t.idrecibo as idrecibo,
        t.descripcion as descripcion,
        t.Evidencia as evidencia,
        t.telefono as telefono,
        t.Estado as estado,
        t.Observaciones as observaciones,
        t.fecha_finalizacion as fechaFinalizacion,
        t.satisfaccion as satisfaccion,
        t.sugerencia as sugerencia,
        t.fecha_calificacion as fechaCalificacion,
        ${SQL_POR_CALIFICAR} as porCalificar,
        mo.REGIONAL as regional
      FROM Dynamic_Tickets t
      LEFT JOIN Maestro_Operaciones mo ON mo.OPERACIÓN = t.\`Operación\`
      ${whereSql}
      ORDER BY ${orderCol} ${orderDir}, t.Ticket DESC
      LIMIT ? OFFSET ?
    `, [...params, limitNum, offsetNum]);

    res.json({ total: rows.length, limit: limitNum, offset: offsetNum, rows });
  } catch (err) {
    console.error('[facturacion] GET /api/tickets:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/tickets/metricas ──────────────────────────────────────────────────
router.get('/api/tickets/metricas', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoFacturacion(usuario, 'Tickets');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const { regional, operacion, q, estado, calificacion } = req.query;

    const commonWhere = [`t.modulo = 'Servicios'`];
    const commonParams = [];

    if (!acceso.sinFiltro) {
      if (!acceso.operacionesFiltro || !acceso.operacionesFiltro.length) {
        return res.json({ estados: [], regionalesOps: [], calificaciones: [] });
      }
      commonWhere.push(`t.\`Operación\` IN (${acceso.operacionesFiltro.map(() => '?').join(',')})`);
      commonParams.push(...acceso.operacionesFiltro);
    }

    if (regional && regional !== 'todas') {
      commonWhere.push('mo.REGIONAL = ?');
      commonParams.push(regional);
    }
    if (operacion && operacion !== 'todas') {
      commonWhere.push('t.`Operación` = ?');
      commonParams.push(operacion);
    }
    if (q && q.trim()) {
      const qLike = `%${q.trim()}%`;
      commonWhere.push(`(t.Ticket LIKE ? OR t.idrecibo LIKE ? OR t.solicitante LIKE ?)`);
      commonParams.push(qLike, qLike, qLike);
    }

    // Filtros de Estado y Calificación: cada conteo aplica el otro, no el suyo
    const estadoFiltro = (typeof estado === 'undefined' || estado === null || estado === '') ? 'En Proceso' : estado;
    const condEstado = estadoFiltro !== 'todos' ? { sql: 't.Estado = ?', param: estadoFiltro } : null;
    const condCalif = calificacion ? { sql: `(${SQL_ETIQUETA_CALIFICACION}) = ?`, param: calificacion } : null;
    const armarWhere = (conds) => {
      const c = conds.filter(Boolean);
      return {
        sql: `WHERE ${[...commonWhere, ...c.map(x => x.sql)].join(' AND ')}`,
        params: [...commonParams, ...c.map(x => x.param)]
      };
    };

    // 1. Conteo por Estado (no filtra por Estado para mostrar panorama del filtro principal)
    const wEstado = armarWhere([condCalif]);
    const [estadoRows] = await pool.query(`
      SELECT t.Estado as estado, COUNT(*) as totalCount
      FROM Dynamic_Tickets t
      LEFT JOIN Maestro_Operaciones mo ON mo.OPERACIÓN = t.\`Operación\`
      ${wEstado.sql}
      GROUP BY t.Estado
    `, wEstado.params);

    // 2. Conteo por Regional / Operación (incluye el Estado y la Calificación seleccionados)
    const wDropdowns = armarWhere([condEstado, condCalif]);
    const [opsRows] = await pool.query(`
      SELECT COALESCE(mo.REGIONAL, 'SIN REGIONAL') as regional, t.\`Operación\` as operacion, COUNT(*) as totalCount
      FROM Dynamic_Tickets t
      LEFT JOIN Maestro_Operaciones mo ON mo.OPERACIÓN = t.\`Operación\`
      ${wDropdowns.sql}
      GROUP BY mo.REGIONAL, t.\`Operación\`
    `, wDropdowns.params);

    // 3. Conteo por Calificación (incluye el Estado seleccionado)
    const wCalif = armarWhere([condEstado]);
    const [califRows] = await pool.query(`
      SELECT ${SQL_ETIQUETA_CALIFICACION} as valor, COUNT(*) as n
      FROM Dynamic_Tickets t
      LEFT JOIN Maestro_Operaciones mo ON mo.OPERACIÓN = t.\`Operación\`
      ${wCalif.sql}
      GROUP BY valor
    `, wCalif.params);

    res.json({
      estados: estadoRows,
      regionalesOps: opsRows,
      calificaciones: ordenarFacetaCalificacion(califRows.map(r => ({ valor: r.valor, n: Number(r.n) })))
    });
  } catch (err) {
    console.error('[facturacion] GET /api/tickets/metricas:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/tickets/dashboard (subpestaña Dashboard de Tickets) ────────────────
// Tickets del módulo Servicios agrupados por mes (fecha_registro, hora de Bogotá), regional, operación,
// motivo, estado y calificación, dentro de las operaciones del rol (Maestro_Menu facturacion / Tickets).
// El navegador cruza los filtros (regional, operación, motivo, estado) sobre estos grupos.
// desde / hasta: 'YYYY-MM' (por defecto, los últimos 12 meses).
router.get('/api/tickets/dashboard', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Tickets');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const reMes = /^\d{4}-(0[1-9]|1[0-2])$/;
    const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);
    const [ay, am] = hoy.split('-').map(Number);
    const haceOnce = new Date(Date.UTC(ay, am - 12, 1)).toISOString().slice(0, 7);
    const where = ["t.modulo = 'Servicios'"];
    const params = [];
    if (!acceso.sinFiltro) {
      if (!acceso.operacionesFiltro || !acceso.operacionesFiltro.length) {
        return res.json({ desde: haceOnce, hasta: hoy, primerMes: null, grupos: [] });
      }
      where.push(`t.\`Operación\` IN (${acceso.operacionesFiltro.map(() => '?').join(',')})`);
      params.push(...acceso.operacionesFiltro);
    }
    const whereAlcance = where.join(' AND ');

    const [[rango]] = await pool.query(
      `SELECT DATE_FORMAT(MIN(t.fecha_registro), '%Y-%m') AS primerMes FROM Dynamic_Tickets t WHERE ${whereAlcance}`, params
    );
    // Sin desde: los últimos 12 meses, pero no antes del primer mes con tickets
    let desde = reMes.test(req.query.desde || '') ? req.query.desde
      : (rango.primerMes && rango.primerMes > haceOnce && rango.primerMes <= hoy ? rango.primerMes : haceOnce);
    let hasta = reMes.test(req.query.hasta || '') ? req.query.hasta : hoy;
    if (desde > hasta) [desde, hasta] = [hasta, desde];
    const [hy, hm] = hasta.split('-').map(Number);
    const finExclusivo = new Date(Date.UTC(hy, hm, 1)).toISOString().slice(0, 10);

    const [grupos] = await pool.query(`
      SELECT DATE_FORMAT(t.fecha_registro, '%Y-%m') AS mes,
             COALESCE(NULLIF(TRIM(mo.REGIONAL), ''), 'SIN REGIONAL') AS regional,
             COALESCE(NULLIF(TRIM(t.\`Operación\`), ''), 'SIN OPERACIÓN') AS operacion,
             CASE WHEN NULLIF(TRIM(t.motivo), '') IS NULL THEN 'Sin motivo'
                  WHEN TRIM(t.motivo) = 'Otros' THEN 'Otro' ELSE TRIM(t.motivo) END AS motivo,
             COALESCE(NULLIF(TRIM(t.Estado), ''), 'Sin estado') AS estado,
             ${SQL_ETIQUETA_CALIFICACION} AS calificacion,
             COUNT(*) AS n,
             SUM(CASE WHEN t.satisfaccion BETWEEN 1 AND 5 THEN t.satisfaccion ELSE 0 END) AS estrellas,
             SUM(t.satisfaccion BETWEEN 1 AND 5) AS calificadas,
             SUM(CASE WHEN t.fecha_finalizacion >= t.fecha_registro
                      THEN TIMESTAMPDIFF(MINUTE, t.fecha_registro, t.fecha_finalizacion) ELSE 0 END) AS minutos,
             SUM(t.fecha_finalizacion >= t.fecha_registro) AS conRespuesta
        FROM Dynamic_Tickets t
        LEFT JOIN Maestro_Operaciones mo ON mo.OPERACIÓN = t.\`Operación\`
       WHERE ${whereAlcance} AND t.fecha_registro >= ? AND t.fecha_registro < ?
       GROUP BY mes, regional, operacion, motivo, estado, calificacion
       ORDER BY mes`, [...params, `${desde}-01`, finExclusivo]);

    res.json({
      desde,
      hasta,
      primerMes: rango.primerMes || null,
      grupos: grupos.map((g) => ({
        mes: g.mes, regional: g.regional, operacion: g.operacion, motivo: g.motivo, estado: g.estado,
        calificacion: g.calificacion, n: Number(g.n), estrellas: Number(g.estrellas), calificadas: Number(g.calificadas),
        minutos: Number(g.minutos), conRespuesta: Number(g.conRespuesta),
      })),
    });
  } catch (err) {
    console.error('[facturacion] GET /api/tickets/dashboard:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/tickets/:ticket/estado (Gestionar Ticket) ────────────────────────
router.post('/api/tickets/:ticket/estado', async (req, res) => {
  try {
    const { usuario } = req.query;
    const { ticket } = req.params;
    const { estado, observaciones } = req.body;

    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Tickets');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    if (!ticket) return res.status(400).json({ error: 'ticket requerido' });
    if (!estado || !ESTADOS_TICKET_VALIDOS.includes(estado)) {
      return res.status(400).json({ error: 'estado inválido' });
    }

    const [existRows] = await pool.execute(
      'SELECT `Operación` as operacion FROM Dynamic_Tickets WHERE Ticket = ? LIMIT 1',
      [ticket]
    );
    if (!existRows.length) return res.status(404).json({ error: 'Ticket no encontrado' });

    if (!acceso.sinFiltro && acceso.operacionesFiltro && !acceso.operacionesFiltro.includes(existRows[0].operacion)) {
      return res.status(403).json({ error: 'No autorizado para modificar este ticket' });
    }

    const finaliza = (estado === 'Resuelto' || estado === 'Rechazado');
    const obsVal = (observaciones || '').trim() || null;

    await pool.execute(
      `UPDATE Dynamic_Tickets SET Estado = ?, Observaciones = ?, fecha_finalizacion = ${finaliza ? 'NOW()' : 'NULL'} WHERE Ticket = ?`,
      [estado, obsVal, ticket]
    );
    if (finaliza) await prepararCalificacionTicket(ticket, process.env.BASE_URL || `${req.protocol}://${req.get('host')}`);

    res.json({ ok: true, ticket, estado, observaciones: obsVal });
  } catch (err) {
    console.error('[facturacion] POST /api/tickets/:ticket/estado:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════
// AJUSTES DE SERVICIOS POR OPERACIÓN (Config_Servicios)
// ══════════════════════════════════════════════════════════════════════════

// ── GET /api/config-servicios (reglas del formulario de Recibo o Servicio) ─────
// Las usa el formulario al escoger Operación y Modalidad; ya considera el rol del usuario.
router.get('/api/config-servicios', async (req, res) => {
  try {
    const { usuario, seccion, operacion, modalidad, clienteAFacturar, categoria } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Servicios') || await computarAccesoFacturacion(usuario, 'Recibos');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    if (!configServicios.SECCIONES.includes(seccion)) return res.status(400).json({ error: 'Sección inválida' });
    res.json(await configServicios.resolverConfig({ seccion, operacion, modalidad, rol: acceso.rol, contexto: { clienteAFacturar, categoria } }));
  } catch (err) {
    console.error('[facturacion] GET /api/config-servicios:', err);
    res.status(500).json({});
  }
});

// ── GET /api/productos-maquila?codigo= (Producto de Maestro_Productos_Maquila por su Código) ──
// Lo usa el formulario de servicio cuando un campo toma el producto del código escrito en Manifiesto.
router.get('/api/productos-maquila', async (req, res) => {
  try {
    const { usuario, codigo } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Servicios') || await computarAccesoFacturacion(usuario, 'Recibos');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    res.json({ producto: await configServicios.productoMaquila(codigo) });
  } catch (err) {
    console.error('[facturacion] GET /api/productos-maquila:', err);
    res.status(500).json({ error: err.message });
  }
});

// Pestaña Tarifas (administrar Maestro_Tarifas): /api/tarifas...
router.use(require('./facturacionTarifas'));

// ── GET /api/tarifa (Valor Unitario según Maestro_Tarifas) ─────────────────────
// actividad, unidad, vehiculo, transportadora (ID) y proveedores (IDs separados por coma).
router.get('/api/tarifa', async (req, res) => {
  try {
    const { usuario, actividad, unidad, vehiculo, transportadora, proveedores } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Servicios') || await computarAccesoFacturacion(usuario, 'Recibos');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    const tarifa = await buscarTarifa({
      actividad, unidad, vehiculo, transportadora,
      proveedores: String(proveedores || '').split(',').map(p => p.trim()).filter(Boolean),
    });
    res.json(tarifa || { valor: null });
  } catch (err) {
    console.error('[facturacion] GET /api/tarifa:', err);
    res.status(500).json({ valor: null });
  }
});

// ── GET /api/clientes-a-facturar (lista del formulario de Recibo CREDITO) ──
router.get('/api/clientes-a-facturar', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoFacturacion(usuario, 'Recibos') || await computarAccesoFacturacion(usuario, 'Servicios');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    res.json((await configServicios.opcionesCatalogo('clienteCredito')).map((o) => o.valor));
  } catch (err) {
    console.error('[facturacion] GET /api/clientes-a-facturar:', err);
    res.status(500).json([]);
  }
});

// Acceso a la pestaña Ajustes Servicios (Maestro_Menu) + permisos (Config_Parametros)
async function accesoAjustesServicios(req, res, accion) {
  const { usuario } = req.query;
  if (!usuario) { res.status(400).json({ error: 'usuario requerido' }); return null; }
  const acceso = await computarAccesoFacturacion(usuario, 'Ajustes_Servicios');
  if (!acceso) { res.status(403).json({ error: 'No autorizado para Ajustes Servicios' }); return null; }
  const permisos = await configServicios.permisosAjustesServicios(acceso.rol);
  if (accion && !permisos[accion]) {
    res.status(403).json({ error: accion === 'eliminar' ? 'Su rol no puede eliminar ajustes de servicios.' : 'Su rol no puede crear ni editar ajustes de servicios.' });
    return null;
  }
  return { ...acceso, permisos };
}

// Valida y normaliza una fila de Config_Servicios que llega del formulario de la pestaña.
function leerAjusteServicio(body) {
  const seccion = String(body.seccion || '').trim();
  if (!configServicios.SECCIONES.includes(seccion)) return { error: 'La Sección debe ser Recibo o Servicio.' };
  const campo = configServicios.campoDe(seccion, body.columna_origen);
  if (!campo) return { error: 'El campo escogido no se puede ajustar.' };
  // La fila del campo Modalidad aplica a ambas modalidades (se usa antes de escoger una)
  const modalidad = campo.columna === 'Modalidad' ? '' : String(body.modalidad || '').trim().toUpperCase();
  if (modalidad && !configServicios.MODALIDADES.includes(modalidad)) return { error: 'La Modalidad debe ser RECAUDO, CREDITO o vacía.' };
  const operacion = String(body.operacion || '').trim();
  const limpiarLista = (v) => configServicios.lista(Array.isArray(v) ? v.join(',') : v).join(', ');
  // Tipo de dato (Origen, Destino, Etapa y Muelle): Texto, Número o Lista; vacío = Texto
  const tipoDato = campo.tipoDato ? configServicios.TIPOS_DATO.find((t) => configServicios.normalizar(t) === configServicios.normalizar(body.tipo_dato)) || '' : '';
  // Lista: las opciones que se escriben (sin repetir) quedan en datos_habilitados
  const opcionesLista = tipoDato === 'Lista'
    ? [...new Map(configServicios.lista(Array.isArray(body.datos_habilitados) ? body.datos_habilitados.join(',') : body.datos_habilitados)
        .map((o) => [configServicios.normalizar(o), o.slice(0, 100)])).values()].join(', ')
    : '';
  if (tipoDato === 'Lista' && !opcionesLista) return { error: 'Escriba al menos una opción para la lista.' };
  const habilitados = campo.tipo === 'lista' ? limpiarLista(body.datos_habilitados) : opcionesLista;
  if (habilitados && !operacion && ['area', 'actividad'].includes(campo.catalogo)) {
    return { error: 'Área y Actividad dependen de la Operación: para limitar sus datos escoja una Operación.' };
  }
  const defecto = (campo.tipo === 'lista' || campo.tipo === 'texto' || campo.defectoBusqueda) ? String(body.valor_defecto || '').trim() : '';
  if (defecto && habilitados && !configServicios.lista(habilitados).some((h) => configServicios.normalizar(h) === configServicios.normalizar(defecto))) {
    return { error: 'El valor por defecto debe estar entre los datos habilitados.' };
  }
  const orden = String(body.orden ?? '').trim();
  if (orden && !/^-?\d+$/.test(orden)) return { error: 'El Orden debe ser un número entero.' };
  if (tipoDato === 'Número' && defecto && !configServicios.esNumero(defecto)) return { error: 'El valor por defecto debe ser un número.' };
  // "Mostrar solo si": dato del recibo y valores con los que el campo aparece
  const condicionCampo = String(body.condicion_campo || '').trim();
  if (condicionCampo && !configServicios.CONDICIONES[condicionCampo]) return { error: 'La condición escogida no se puede usar.' };
  const condicionValores = condicionCampo ? limpiarLista(body.condicion_valores) : '';
  if (condicionCampo && !condicionValores) return { error: `Escoja con qué ${condicionCampo.replace(' no es', '')} se muestra el campo, o quite la condición.` };
  // Condición por la Actividad del servicio: solo campos del Servicio de una operación
  if (condicionCampo && configServicios.CONDICIONES[condicionCampo].porServicio) {
    if (seccion !== 'Servicio') return { error: 'La condición por Actividad solo se usa en los campos del Servicio.' };
    if (!operacion) return { error: 'Las actividades son de cada operación: para mostrar el campo según la actividad escoja una Operación.' };
    if (campo.columna === 'Actividad') return { error: 'La Actividad no puede mostrarse según ella misma.' };
  }
  // Etiqueta según la Actividad: solo campos del servicio de una operación (los IDs de actividad son de cada operación)
  const reglasEnviadas = Array.isArray(body.etiqueta_por_actividad) ? body.etiqueta_por_actividad : [];
  const etiquetasActividad = configServicios.leerEtiquetasActividad(JSON.stringify(reglasEnviadas));
  if (reglasEnviadas.length) {
    if (seccion !== 'Servicio') return { error: 'La etiqueta según la actividad solo se usa en los campos del Servicio.' };
    if (!operacion) return { error: 'Las actividades son de cada operación: para cambiar la etiqueta según la actividad escoja una Operación.' };
    if (campo.columna === 'Actividad') return { error: 'La Actividad no puede cambiar su etiqueta según ella misma.' };
    if (etiquetasActividad.length !== reglasEnviadas.length) return { error: 'Cada etiqueta según la actividad necesita el texto y al menos una actividad.' };
    const vistas = new Set();
    for (const regla of etiquetasActividad) {
      for (const a of regla.actividades) {
        if (vistas.has(a)) return { error: 'Una actividad quedó en dos etiquetas distintas: déjela solo en una.' };
        vistas.add(a);
      }
    }
  }
  // Valor por defecto según la Actividad del servicio o la Categoría del recibo
  const { defectoCondicional, error: errorCondicional } = leerDefectoCondicionalAjuste(body.defecto_condicional, { seccion, operacion, campo, tipoDato, habilitados });
  if (errorCondicional) return { error: errorCondicional };
  return {
    fila: {
      seccion,
      operacion,
      modalidad,
      columna_origen: campo.columna,
      etiqueta_columna: String(body.etiqueta_columna || '').trim().slice(0, 100) || null,
      etiqueta_por_actividad: etiquetasActividad.length ? JSON.stringify(etiquetasActividad) : null,
      datos_habilitados: habilitados || null,
      valor_defecto: defecto.slice(0, 255) || null,
      defecto_condicional: defectoCondicional ? JSON.stringify(defectoCondicional) : null,
      tipo_dato: tipoDato || null,
      visible: Number(body.visible) === 0 ? 0 : 1,
      obligatorio: Number(body.obligatorio) === 1 ? 1 : 0,
      editable_validado: Number(body.editable_validado) === 1 ? 1 : 0,
      rol: limpiarLista(body.rol) || null,
      condicion_campo: condicionCampo || null,
      condicion_valores: condicionValores || null,
      orden: orden ? parseInt(orden, 10) : null,
    },
  };
}

// Campos que pueden tomar valor por defecto según la Actividad: los de texto y las listas Unidad,
// Vehículo y Duración. Según la Categoría o el Cliente a Facturar del recibo: cualquiera con valor por
// defecto (menos Hora Inicio).
function segunesDefectoCondicional(campo) {
  if (campo.columna === 'Hora Inicio' || campo.defectoBusqueda || !['lista', 'texto'].includes(campo.tipo)) return [];
  const porActividad = campo.columna !== 'Actividad' && campo.columna !== 'Area'
    && (campo.tipo === 'texto' || ['unidad', 'vehiculo', 'duracion'].includes(campo.catalogo));
  return porActividad ? ['Actividad', 'Categoria', 'Cliente a Facturar'] : ['Categoria', 'Cliente a Facturar'];
}
// Nombre (singular/plural) y catálogo de cada "según" del valor por defecto condicional
const SEGUN_DEFECTO_INFO = {
  'Actividad':          { nombre: 'actividad', plural: 'actividades', articulo: 'la', catalogo: 'actividad' },
  'Categoria':          { nombre: 'categoría', plural: 'categorías', articulo: 'la', catalogo: 'categoria' },
  'Cliente a Facturar': { nombre: 'cliente a facturar', plural: 'clientes a facturar', articulo: 'el', catalogo: 'clienteCredito' },
};
function leerDefectoCondicionalAjuste(valor, { seccion, operacion, campo, tipoDato, habilitados }) {
  if (!valor || !valor.segun) return { defectoCondicional: null };
  const reglas = Array.isArray(valor.reglas) ? valor.reglas : [];
  if (!reglas.length) return { defectoCondicional: null };
  if (seccion !== 'Servicio') return { error: 'El valor por defecto según la actividad, la categoría o el cliente a facturar solo se usa en los campos del Servicio.' };
  if (!operacion) return { error: 'El valor por defecto según la actividad, la categoría o el cliente a facturar se pone por operación: escoja una Operación.' };
  const info = SEGUN_DEFECTO_INFO[valor.segun];
  if (!info || !configServicios.SEGUN_DEFECTO.includes(valor.segun) || !segunesDefectoCondicional(campo).includes(valor.segun)) {
    return { error: `El campo ${campo.etiqueta} no puede tomar valor por defecto según ${info ? `${info.articulo} ${info.nombre}` : 'ese dato'}.` };
  }
  const nombre = info.nombre;
  const vistos = new Set();
  const limpias = [];
  for (const r of reglas) {
    const valores = [...new Set((Array.isArray(r && r.valores) ? r.valores : []).map((v) => String(v).trim()).filter(Boolean))];
    const productoMaquila = !!(r && r.productoMaquila);
    const defecto = productoMaquila ? '' : String((r && r.defecto) || '').trim().slice(0, 255);
    if (!valores.length) return { error: `Cada valor por defecto según ${info.articulo} ${nombre} necesita al menos ${info.articulo === 'el' ? 'un' : 'una'} ${nombre}.` };
    if (productoMaquila && (valor.segun !== 'Actividad' || campo.tipo !== 'texto' || campo.columna === 'Manifiesto')) {
      return { error: 'Buscar el producto por el código del Manifiesto solo se usa según la actividad, en un campo de texto distinto del Manifiesto.' };
    }
    if (!productoMaquila && !defecto) return { error: `Cada valor por defecto según ${info.articulo} ${nombre} necesita el valor.` };
    if (defecto && tipoDato === 'Número' && !configServicios.esNumero(defecto)) return { error: `El valor por defecto "${defecto}" debe ser un número.` };
    if (defecto && habilitados && !configServicios.lista(habilitados).some((h) => configServicios.normalizar(h) === configServicios.normalizar(defecto))) {
      return { error: `El valor por defecto "${defecto}" debe estar entre los datos habilitados.` };
    }
    for (const v of valores) {
      if (vistos.has(v)) return { error: `${info.articulo === 'el' ? 'Un' : 'Una'} ${nombre} quedó en dos valores por defecto distintos: ${info.articulo === 'el' ? 'déjelo' : 'déjela'} solo en uno.` };
      vistos.add(v);
    }
    limpias.push(productoMaquila ? { valores, productoMaquila: true } : { valores, defecto });
  }
  return { defectoCondicional: { segun: valor.segun, reglas: limpias } };
}

function textoAjuste(f) {
  return `${f.seccion} / ${f.operacion || 'Todas'} / ${f.modalidad || 'Ambas'} / ${f.columna_origen}`;
}

// ── GET /api/ajustes-servicios (listado de Config_Servicios) ────────────────
router.get('/api/ajustes-servicios', async (req, res) => {
  try {
    if (!(await accesoAjustesServicios(req, res))) return;
    const [rows] = await pool.query(
      `SELECT id, seccion, COALESCE(operacion, '') AS operacion, modalidad, columna_origen, etiqueta_columna, etiqueta_por_actividad, datos_habilitados, valor_defecto, defecto_condicional, tipo_dato,
              visible, obligatorio, editable_validado, rol, condicion_campo, condicion_valores, orden, usuario, DATE_FORMAT(fecha_registro, '%Y-%m-%d %H:%i') AS fecha_registro
       FROM Config_Servicios ORDER BY operacion, seccion, modalidad, COALESCE(orden, 999), columna_origen`
    );
    res.json(rows);
  } catch (err) {
    console.error('[facturacion] GET /api/ajustes-servicios:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/ajustes-servicios/opciones (operaciones, roles y catálogo de un campo) ──
router.get('/api/ajustes-servicios/opciones', async (req, res) => {
  try {
    if (!(await accesoAjustesServicios(req, res))) return;
    const { seccion, columna, operacion } = req.query;
    if (seccion && columna) {
      const campo = configServicios.campoDe(seccion, columna);
      const opciones = campo && (campo.tipo === 'lista' || campo.defectoBusqueda)
        ? await configServicios.opcionesCatalogo(campo.catalogo, operacion, { q: req.query.q, id: req.query.id }) : [];
      return res.json({ opciones });
    }
    const [ops] = await pool.query("SELECT `OPERACIÓN` AS operacion FROM Maestro_Operaciones WHERE REGIONAL != 'INACTIVO' ORDER BY `OPERACIÓN`");
    const [roles] = await pool.query(
      "SELECT Rol AS rol FROM Config_Rol WHERE Rol IS NOT NULL AND Rol <> '' UNION SELECT DISTINCT Rol FROM Maestro_Usuarios WHERE Rol IS NOT NULL AND Rol <> '' ORDER BY rol"
    );
    res.json({ operaciones: ops.map((o) => o.operacion), roles: [...new Set(roles.map((r) => String(r.rol).trim()))] });
  } catch (err) {
    console.error('[facturacion] GET /api/ajustes-servicios/opciones:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/ajustes-servicios (crear) y PUT /api/ajustes-servicios/:id (editar) ──
async function guardarAjusteServicio(req, res, id) {
  try {
    const acceso = await accesoAjustesServicios(req, res, 'editar');
    if (!acceso) return;
    const { fila, error } = leerAjusteServicio(req.body || {});
    if (error) return res.status(400).json({ error });
    // Transportadora y Proveedor por defecto: el ID debe existir en su maestro
    const campoAjuste = configServicios.campoDe(fila.seccion, fila.columna_origen);
    if (campoAjuste.defectoBusqueda && fila.valor_defecto
      && !(await configServicios.opcionesCatalogo(campoAjuste.catalogo, '', { id: fila.valor_defecto })).length) {
      return res.status(400).json({ error: `El valor por defecto no existe en el maestro de ${campoAjuste.etiqueta}.` });
    }
    // Valor por defecto según la Actividad, la Categoría o el Cliente a Facturar: los datos deben existir
    // (actividades y categorías de la operación del ajuste), y en las listas el valor debe existir en su catálogo
    if (fila.defecto_condicional) {
      const dc = JSON.parse(fila.defecto_condicional);
      const infoCond = SEGUN_DEFECTO_INFO[dc.segun];
      const catalogoCond = await configServicios.opcionesCatalogo(infoCond.catalogo, fila.operacion);
      const validos = new Set(catalogoCond.map((o) => configServicios.normalizar(o.valor)));
      if (dc.reglas.some((r) => r.valores.some((v) => !validos.has(configServicios.normalizar(v))))) {
        return res.status(400).json({ error: dc.segun === 'Cliente a Facturar'
          ? 'Hay clientes a facturar en el valor por defecto que no existen en Clientes Crédito.'
          : `Hay ${infoCond.plural} en el valor por defecto que no son de la operación ${fila.operacion}.` });
      }
      if (campoAjuste.tipo === 'lista') {
        const opciones = (await configServicios.opcionesCatalogo(campoAjuste.catalogo, fila.operacion)).map((o) => configServicios.normalizar(o.valor));
        const malo = dc.reglas.find((r) => r.defecto && !opciones.includes(configServicios.normalizar(r.defecto)));
        if (malo) return res.status(400).json({ error: `El valor por defecto "${malo.defecto}" no existe en ${campoAjuste.etiqueta}.` });
      }
    }
    // Mostrar solo si (o no) la Actividad es…: las actividades deben ser de la operación del ajuste
    if (fila.condicion_campo && configServicios.CONDICIONES[fila.condicion_campo].porServicio) {
      const ids = configServicios.lista(fila.condicion_valores);
      const [delOp] = await pool.query('SELECT ID FROM Config_Actividad WHERE ID IN (?) AND `Operación` = ?', [ids, fila.operacion]);
      if (delOp.length !== new Set(ids).size) {
        return res.status(400).json({ error: `Hay actividades en "Mostrar solo si" que no son de la operación ${fila.operacion}.` });
      }
    }
    // Etiqueta según la Actividad: las actividades deben ser de la operación del ajuste
    if (fila.etiqueta_por_actividad) {
      const ids = JSON.parse(fila.etiqueta_por_actividad).flatMap((r) => r.actividades);
      const [delOp] = await pool.query('SELECT ID FROM Config_Actividad WHERE ID IN (?) AND `Operación` = ?', [ids, fila.operacion]);
      if (delOp.length !== ids.length) {
        return res.status(400).json({ error: `Hay actividades en la etiqueta según la actividad que no son de la operación ${fila.operacion}.` });
      }
    }
    // La fila de todas las operaciones queda con operacion NULL y la llave única no la compara:
    // el repetido se revisa aquí
    const [repetida] = await pool.execute(
      `SELECT id FROM Config_Servicios
        WHERE seccion = ? AND COALESCE(operacion, '') = ? AND modalidad = ? AND columna_origen = ? AND id <> ? LIMIT 1`,
      [fila.seccion, fila.operacion, fila.modalidad, fila.columna_origen, id || 0]
    );
    if (repetida.length) {
      return res.status(409).json({ error: 'Ya existe un ajuste para ese campo con la misma Sección, Operación y Modalidad. Edítelo en lugar de crear otro.' });
    }
    const usuarioVal = acceso.usuarioId || req.query.usuario;
    const valores = [fila.seccion, fila.operacion, fila.modalidad, fila.columna_origen, fila.etiqueta_columna, fila.etiqueta_por_actividad, fila.datos_habilitados,
      fila.valor_defecto, fila.defecto_condicional, fila.tipo_dato, fila.visible, fila.obligatorio, fila.editable_validado, fila.rol, fila.condicion_campo, fila.condicion_valores, fila.orden, usuarioVal, formatearAhoraBogota()];
    if (id) {
      const [r] = await pool.execute(
        `UPDATE Config_Servicios SET seccion = ?, operacion = ?, modalidad = ?, columna_origen = ?, etiqueta_columna = ?, etiqueta_por_actividad = ?,
           datos_habilitados = ?, valor_defecto = ?, defecto_condicional = ?, tipo_dato = ?, visible = ?, obligatorio = ?, editable_validado = ?, rol = ?, condicion_campo = ?, condicion_valores = ?,
           orden = ?, usuario = ?, fecha_registro = ?
         WHERE id = ?`,
        [...valores, id]
      );
      if (!r.affectedRows) return res.status(404).json({ error: 'Ajuste no encontrado.' });
    } else {
      const [r] = await pool.execute(
        `INSERT INTO Config_Servicios (seccion, operacion, modalidad, columna_origen, etiqueta_columna, etiqueta_por_actividad, datos_habilitados,
           valor_defecto, defecto_condicional, tipo_dato, visible, obligatorio, editable_validado, rol, condicion_campo, condicion_valores, orden, usuario, fecha_registro)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        valores
      );
      id = r.insertId;
    }
    console.log(`[facturacion] ${usuarioVal} ${req.params.id ? 'editó' : 'creó'} ajuste de servicios #${id}: ${textoAjuste(fila)}`);
    res.json({ ok: true, id });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'Ya existe un ajuste para ese campo con la misma Sección, Operación y Modalidad. Edítelo en lugar de crear otro.' });
    }
    console.error('[facturacion] guardar ajuste de servicios:', err);
    res.status(500).json({ error: err.message });
  }
}
router.post('/api/ajustes-servicios', (req, res) => guardarAjusteServicio(req, res, null));
router.put('/api/ajustes-servicios/:id', (req, res) => guardarAjusteServicio(req, res, parseInt(req.params.id, 10) || -1));

// ── DELETE /api/ajustes-servicios/:id ──────────────────────────────────────
router.delete('/api/ajustes-servicios/:id', async (req, res) => {
  try {
    const acceso = await accesoAjustesServicios(req, res, 'eliminar');
    if (!acceso) return;
    const id = parseInt(req.params.id, 10);
    const [filas] = await pool.execute('SELECT * FROM Config_Servicios WHERE id = ?', [id]);
    if (!filas.length) return res.status(404).json({ error: 'Ajuste no encontrado.' });
    await pool.execute('DELETE FROM Config_Servicios WHERE id = ?', [id]);
    console.log(`[facturacion] ${acceso.usuarioId || req.query.usuario} eliminó ajuste de servicios #${id}: ${textoAjuste(filas[0])}`);
    res.json({ ok: true });
  } catch (err) {
    console.error('[facturacion] DELETE /api/ajustes-servicios/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// ── PESTAÑA IMPUESTOS (Config_Impuestos) ─────────────────────────────────────
// Quién ve la pestaña: Maestro_Menu (facturacion / Impuestos).
// Quién agrega y edita: Config_Parametros (facturacion / Impuestos · Roles que pueden agregar impuestos).
// El Porcentaje se guarda como fracción (0.19) y la pantalla lo muestra en % (19).
// ══════════════════════════════════════════════════════════════════════════════

async function accesoImpuestos(req, res, editar = false) {
  const usuario = req.query.usuario || req.body?.usuario;
  if (!usuario) { res.status(400).json({ error: 'usuario requerido' }); return null; }
  const acceso = await computarAccesoFacturacion(usuario, 'Impuestos');
  if (!acceso) { res.status(403).json({ error: 'No autorizado para la pestaña Impuestos.' }); return null; }
  if (editar && !(await puedeAgregarImpuestos(acceso.rol))) {
    res.status(403).json({ error: 'Su rol no puede agregar ni editar impuestos.' });
    return null;
  }
  return acceso;
}

// ── GET /api/impuestos (listado, operaciones y permiso de agregar) ──────────
router.get('/api/impuestos', async (req, res) => {
  try {
    const acceso = await accesoImpuestos(req, res);
    if (!acceso) return;
    const [rows] = await pool.query(
      `SELECT IdImpuesto AS id, Concepto AS concepto, COALESCE(\`Operación\`, '') AS operacion, \`Valor Base\` AS valorBase,
              Porcentaje AS porcentaje, Usuario AS usuario, DATE_FORMAT(Fecha_Registro, '%Y-%m-%d %H:%i') AS fechaRegistro
       FROM Config_Impuestos ORDER BY Concepto, COALESCE(\`Operación\`, ''), IdImpuesto`
    );
    const [ops] = await pool.query("SELECT `OPERACIÓN` AS operacion FROM Maestro_Operaciones WHERE REGIONAL != 'INACTIVO' ORDER BY `OPERACIÓN`");
    res.json({
      // float de MySQL: se redondea para no mostrar 0.009660000354
      impuestos: rows.map(r => ({ ...r, porcentaje: r.porcentaje == null ? null : Number(Number(r.porcentaje).toPrecision(6)) })),
      operaciones: ops.map(o => o.operacion),
      puedeAgregar: await puedeAgregarImpuestos(acceso.rol),
    });
  } catch (err) {
    console.error('[facturacion] GET /api/impuestos:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/impuestos (agregar) y PUT /api/impuestos/:id (editar) ─────────
async function guardarImpuesto(req, res, id) {
  try {
    const acceso = await accesoImpuestos(req, res, true);
    if (!acceso) return;
    const b = req.body || {};
    const concepto = String(b.concepto || '').trim();
    const operacion = String(b.operacion || '').trim() || null;
    const valorBase = b.valorBase === '' || b.valorBase == null ? null : Number(b.valorBase);
    const porcentajeTxt = b.porcentaje === '' || b.porcentaje == null ? null : Number(b.porcentaje);
    if (!concepto) return res.status(400).json({ error: 'El Concepto es obligatorio.' });
    if (concepto.length > 50) return res.status(400).json({ error: 'El Concepto admite máximo 50 caracteres.' });
    if (valorBase != null && (!Number.isInteger(valorBase) || valorBase < 0)) {
      return res.status(400).json({ error: 'El Valor Base debe ser un número entero en pesos, sin decimales.' });
    }
    if (porcentajeTxt != null && (!Number.isFinite(porcentajeTxt) || porcentajeTxt < 0 || porcentajeTxt > 100)) {
      return res.status(400).json({ error: 'El Porcentaje debe estar entre 0 y 100.' });
    }
    const porcentaje = porcentajeTxt == null ? null : Number((porcentajeTxt / 100).toPrecision(6));
    if (operacion) {
      const [op] = await pool.execute('SELECT 1 FROM Maestro_Operaciones WHERE `OPERACIÓN` = ? LIMIT 1', [operacion]);
      if (!op.length) return res.status(400).json({ error: `La operación "${operacion}" no existe en Maestro_Operaciones.` });
    }
    // Un solo registro por Concepto y Operación (los cálculos toman el primero que encuentran)
    const [repetido] = await pool.execute(
      "SELECT IdImpuesto FROM Config_Impuestos WHERE TRIM(Concepto) = ? AND COALESCE(`Operación`, '') = ? AND NOT (IdImpuesto <=> ?) LIMIT 1",
      [concepto, operacion || '', id]
    );
    if (repetido.length) {
      return res.status(409).json({ error: `Ya existe "${concepto}" para ${operacion || 'todas las operaciones'}. Edítelo en lugar de agregar otro.` });
    }
    const usuarioVal = acceso.usuarioId || req.query.usuario;
    if (id) {
      const [r] = await pool.execute(
        'UPDATE Config_Impuestos SET Concepto = ?, `Operación` = ?, `Valor Base` = ?, Porcentaje = ?, Usuario = ?, Fecha_Registro = ? WHERE IdImpuesto = ?',
        [concepto, operacion, valorBase, porcentaje, usuarioVal, formatearAhoraBogota(), id]
      );
      if (!r.affectedRows) return res.status(404).json({ error: 'Impuesto no encontrado.' });
    } else {
      await pool.execute(
        `INSERT INTO Config_Impuestos (IdImpuesto, Concepto, \`Operación\`, \`Valor Base\`, Porcentaje, Usuario, Fecha_Registro)
         SELECT COALESCE(MAX(IdImpuesto), 0) + 1, ?, ?, ?, ?, ?, ? FROM Config_Impuestos`,
        [concepto, operacion, valorBase, porcentaje, usuarioVal, formatearAhoraBogota()]
      );
    }
    cachedImpuestos = null; // los cálculos de Facturación toman el cambio de inmediato
    console.log(`[facturacion] ${usuarioVal} ${id ? 'editó' : 'agregó'} impuesto ${concepto} / ${operacion || 'Todas'}: base ${valorBase}, ${porcentajeTxt}%`);
    res.json({ ok: true });
  } catch (err) {
    console.error('[facturacion] guardar impuesto:', err);
    res.status(500).json({ error: err.message });
  }
}
router.post('/api/impuestos', (req, res) => guardarImpuesto(req, res, null));
router.put('/api/impuestos/:id', (req, res) => guardarImpuesto(req, res, parseInt(req.params.id, 10) || -1));

// ── POST /api/ajustes-servicios/copiar (copiar los ajustes de una operación a otra) ──
// Área y Actividad guardan IDs que son propios de cada operación: se copian sus reglas
// (visible, obligatorio, etiqueta, rol) pero sin datos habilitados ni valor por defecto.
// La etiqueta según la actividad tampoco se copia (usa IDs de actividad de la operación de origen);
// al sobrescribir, la operación de destino conserva la que ya tenía.
router.post('/api/ajustes-servicios/copiar', async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const acceso = await accesoAjustesServicios(req, res, 'editar');
    if (!acceso) return;
    const desde = String(req.body?.desde || '').trim();
    const hacia = String(req.body?.hacia || '').trim();
    const sobrescribir = !!req.body?.sobrescribir;
    if (!desde || !hacia) return res.status(400).json({ error: 'Escoja la operación de origen y la de destino.' });
    if (desde === hacia) return res.status(400).json({ error: 'La operación de origen y la de destino deben ser distintas.' });

    const [origen] = await conn.execute('SELECT * FROM Config_Servicios WHERE operacion = ?', [desde]);
    if (!origen.length) return res.status(400).json({ error: `La operación ${desde} no tiene ajustes para copiar.` });

    const usuarioVal = acceso.usuarioId || req.query.usuario;
    const ahora = formatearAhoraBogota();
    let copiados = 0, omitidos = 0;
    await conn.beginTransaction();
    for (const f of origen) {
      const campo = configServicios.campoDe(f.seccion, f.columna_origen);
      const propioDeOperacion = campo && ['area', 'actividad'].includes(campo.catalogo);
      // La condición por Actividad usa IDs de la operación de origen: no se copia
      const condPorServicio = !!(configServicios.CONDICIONES[f.condicion_campo] || {}).porServicio;
      const datos = [f.etiqueta_columna, propioDeOperacion ? null : f.datos_habilitados, propioDeOperacion ? null : f.valor_defecto,
        f.tipo_dato || null, f.visible, f.obligatorio, f.editable_validado || 0, f.rol,
        condPorServicio ? null : f.condicion_campo, condPorServicio ? null : f.condicion_valores, f.orden, usuarioVal, ahora];
      const [existe] = await conn.execute(
        'SELECT id FROM Config_Servicios WHERE seccion = ? AND operacion = ? AND modalidad = ? AND columna_origen = ?',
        [f.seccion, hacia, f.modalidad, f.columna_origen]
      );
      if (existe.length && !sobrescribir) { omitidos++; continue; }
      if (existe.length) {
        await conn.execute(
          `UPDATE Config_Servicios SET etiqueta_columna = ?, datos_habilitados = ?, valor_defecto = ?, tipo_dato = ?, visible = ?, obligatorio = ?, editable_validado = ?,
             rol = ?, condicion_campo = ?, condicion_valores = ?, orden = ?, usuario = ?, fecha_registro = ? WHERE id = ?`,
          [...datos, existe[0].id]
        );
      } else {
        await conn.execute(
          `INSERT INTO Config_Servicios (seccion, operacion, modalidad, columna_origen, etiqueta_columna, datos_habilitados,
             valor_defecto, tipo_dato, visible, obligatorio, editable_validado, rol, condicion_campo, condicion_valores, orden, usuario, fecha_registro)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [f.seccion, hacia, f.modalidad, f.columna_origen, ...datos]
        );
      }
      copiados++;
    }
    await conn.commit();
    console.log(`[facturacion] ${usuarioVal} copió ajustes de servicios de ${desde} a ${hacia}: ${copiados} copiados, ${omitidos} omitidos`);
    res.json({ ok: true, copiados, omitidos });
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error('[facturacion] POST /api/ajustes-servicios/copiar:', err);
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// ════════════════════════════════════════════════════════════════════════════════
// ── Enlace público para clientes: BASE_URL/facturacion/cliente ─────────────────
// El cliente prellena su servicio (NIT, contacto, vehículo, placa, unidad). El sistema
// registra el cliente, la placa y el proveedor si no existen, crea el recibo (o usa el
// recibo CREDITO de la quincena de su Cliente a Facturar) y agrega un servicio en Azul
// ("Blue"): el líder lo completa y lo pasa a Verde o Amarillo.
// Parámetros: Config_Parametros facturacion / Cliente (sin las filas el enlace está apagado).
// ════════════════════════════════════════════════════════════════════════════════
const CLIENTE_HTML = path.join(__dirname, '../views/facturacion/cliente.html');
const CLIENTE_LOGO = path.join(__dirname, '../assets/email/logo-logyser-header.png');
const PARAM_CLIENTE = {
  HABILITAR: 'Habilitar enlace público para clientes',
  OPERACIONES: 'Operaciones habilitadas para el enlace público para clientes',
  OPERACION: 'Operación del enlace público para clientes', // nombre anterior (una sola operación)
  BLOQUEADOS: 'Clientes a facturar que no pueden usar el enlace público',
  MENSAJE: 'Mensaje inicial del enlace público para clientes',
  AVISO_DIA: 'Aviso de servicio del mismo día en el enlace público',
};
const PARAM_CLIENTE_DEFECTO = {
  [PARAM_CLIENTE.HABILITAR]: '0',
  [PARAM_CLIENTE.OPERACION]: 'Cedi Funza',
  [PARAM_CLIENTE.OPERACIONES]: '',
  [PARAM_CLIENTE.BLOQUEADOS]: 'LTSA',
  [PARAM_CLIENTE.MENSAJE]: 'Si el vehículo corresponde a LTSA, debe ser atendido directamente por nuestros líderes al momento del servicio.',
  [PARAM_CLIENTE.AVISO_DIA]: 'Este registro es solo para vehículos que se atienden hoy. No registre servicios para otro día: lo que quede sin atender se borra en la noche.',
};
const VEHICULOS_CLIENTE = ['SENCILLO', 'TURBO', 'MULA', 'MINIMULA', 'OTRO'];
const UNIDADES_CLIENTE = ['CUPO', 'CAJA', 'TONELADA', 'PACA'];

let cacheParamCliente = { t: 0, data: null };
async function paramsCliente() {
  if (cacheParamCliente.data && Date.now() - cacheParamCliente.t < 60000) return cacheParamCliente.data;
  const mapa = { ...PARAM_CLIENTE_DEFECTO };
  try {
    const [rows] = await pool.execute(
      "SELECT Concepto, Parametro FROM Config_Parametros WHERE Modulo = 'facturacion' AND Seccion = 'Cliente'"
    );
    rows.forEach(r => { mapa[r.Concepto] = r.Parametro == null ? '' : String(r.Parametro); });
  } catch (err) {
    console.error('[facturacion/cliente] No se pudieron leer los parámetros:', err.message);
  }
  const normal = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
  // Operaciones habilitadas: cada punto de atención tiene su enlace ?operacion=... (y su QR).
  // Si la fila nueva no existe se usa la fila anterior de una sola operación.
  const listaOps = String(mapa[PARAM_CLIENTE.OPERACIONES] || mapa[PARAM_CLIENTE.OPERACION] || 'Cedi Funza')
    .split(',').map(x => x.trim()).filter(Boolean);
  const data = {
    habilitado: ['1', 'true', 'si'].includes(normal(mapa[PARAM_CLIENTE.HABILITAR])),
    operaciones: listaOps,
    bloqueados: String(mapa[PARAM_CLIENTE.BLOQUEADOS] || '').split(',').map(normal).filter(Boolean),
    mensaje: String(mapa[PARAM_CLIENTE.MENSAJE] || '').trim(),
    avisoDia: String(mapa[PARAM_CLIENTE.AVISO_DIA] || '').trim(),
    normal,
  };
  cacheParamCliente = { t: Date.now(), data };
  return data;
}

// ¿El usuario ve el círculo Azul en los filtros? Solo si el enlace está activo y alguna de sus
// operaciones está habilitada para que el cliente se autogestione.
async function mostrarFiltroAzulPara(acceso) {
  if (!acceso) return false;
  const cfg = await paramsCliente();
  if (!cfg.habilitado || !cfg.operaciones.length) return false;
  if (acceso.sinFiltro) return true;
  const habilitadas = new Set(cfg.operaciones.map(cfg.normal));
  return (acceso.operacionesFiltro || []).some(op => habilitadas.has(cfg.normal(op)));
}

// Operación del enlace (?operacion=...): debe estar habilitada y existir en Maestro_Operaciones.
// Devuelve { operacion (nombre exacto), direccion, zona, ciudad } o null.
async function resolverOperacionCliente(cfg, nombre) {
  const buscado = cfg.normal(nombre);
  if (!buscado) return cfg.operaciones.length === 1 ? resolverOperacionCliente(cfg, cfg.operaciones[0]) : null;
  if (!cfg.operaciones.some(o => cfg.normal(o) === buscado)) return null;
  const [rows] = await pool.execute(
    'SELECT `OPERACIÓN` AS operacion, DIRECCION AS direccion, ZONA AS zona, `C.C.` AS ciudad FROM Maestro_Operaciones'
  );
  const fila = rows.find(r => cfg.normal(r.operacion) === buscado);
  return fila ? { operacion: fila.operacion, direccion: fila.direccion || '', zona: fila.zona || null, ciudad: fila.ciudad || null } : null;
}

// Límite de peticiones por IP (enlace público, sin usuario). Aproximado: cada instancia lleva su cuenta.
const limitesCliente = new Map();
function excedeLimiteCliente(req, tipo, max, ventanaMs) {
  const ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim() || 'sin-ip';
  const clave = `${tipo}|${ip}`;
  const ahora = Date.now();
  const lista = (limitesCliente.get(clave) || []).filter(t => ahora - t < ventanaMs);
  lista.push(ahora);
  limitesCliente.set(clave, lista);
  if (limitesCliente.size > 5000) {
    for (const [k, v] of limitesCliente) if (!v.length || ahora - v[v.length - 1] > ventanaMs) limitesCliente.delete(k);
  }
  return lista.length > max;
}

// NIT: solo números, sin dígito de verificación. Empresas (empiezan por 8 o 9): hasta 9 dígitos.
function nitClienteValido(nit) {
  const n = String(nit || '').trim();
  if (!/^\d{5,10}$/.test(n)) return false;
  if (/^[89]/.test(n) && n.length > 9) return false;
  return true;
}

// Contacto guardado se muestra enmascarado: el enlace es público y cualquiera puede escribir un NIT
function enmascararTelefono(t) {
  const d = String(t || '').replace(/\D/g, '');
  if (d.length < 7) return '';
  return d.slice(0, 2) + '•'.repeat(d.length - 4) + d.slice(-2);
}
function enmascararCorreo(c) {
  const m = /^([^@\s]+)@([^@\s]+\.[^@\s]+)$/.exec(String(c || '').trim());
  if (!m) return '';
  const u = m[1];
  return `${u.slice(0, Math.min(2, u.length))}${'•'.repeat(Math.max(3, u.length - 2))}@${m[2]}`;
}

async function datosClientePorNit(nit) {
  const [[credito], [cliente]] = await Promise.all([
    pool.execute('SELECT `Cliente a Facturar` AS clienteAFacturar FROM Maestro_Clientes_Credito WHERE Nit = ? LIMIT 1', [nit]).then(([r]) => [r]),
    pool.execute('SELECT `Razón social` AS razonSocial, Telefono AS telefono, `Correo F.E.` AS correo FROM Maestro_Clientes WHERE `Código` = ? LIMIT 1', [nit]).then(([r]) => [r]),
  ]);
  return {
    clienteAFacturar: credito.length ? String(credito[0].clienteAFacturar || '').trim() : '',
    cliente: cliente.length ? cliente[0] : null,
  };
}

// Rango de la quincena actual en Bogotá: { desde, hasta } 'YYYY-MM-DD HH:MM:SS'
function quincenaActualBogota() {
  const hoy = formatearAhoraBogota().slice(0, 10);
  const [a, m, d] = hoy.split('-').map(Number);
  const mm = String(m).padStart(2, '0');
  const ultimo = new Date(a, m, 0).getDate();
  return d <= 15
    ? { desde: `${a}-${mm}-01 00:00:00`, hasta: `${a}-${mm}-15 23:59:59` }
    : { desde: `${a}-${mm}-16 00:00:00`, hasta: `${a}-${mm}-${ultimo} 23:59:59` };
}

// ── GET /facturacion/cliente (página pública) ──
router.get('/cliente', async (req, res) => {
  try {
    const cfg = await paramsCliente();
    const op = cfg.habilitado ? await resolverOperacionCliente(cfg, req.query.operacion) : null;
    const html = fs.readFileSync(CLIENTE_HTML, 'utf8');
    const config = JSON.stringify({
      habilitado: cfg.habilitado,
      operacionValida: !!op,
      operacion: op ? op.operacion : '',
      direccion: op ? op.direccion : '',
      mensaje: cfg.mensaje,
      avisoDia: cfg.avisoDia,
      vehiculos: VEHICULOS_CLIENTE,
      unidades: UNIDADES_CLIENTE,
    }).replace(/<\/script>/gi, '<\\/script>');
    res.set('Cache-Control', 'no-store');
    res.send(html.replace('__CONFIG_CLIENTE__', config));
  } catch (err) {
    console.error('[facturacion/cliente] GET /cliente:', err);
    res.status(500).send('No se pudo cargar el formulario. Intente de nuevo.');
  }
});

// ── GET /facturacion/cliente/qr?operacion=... (cartel con el QR para imprimir) ──
router.get('/cliente/qr', async (req, res) => {
  try {
    const cfg = await paramsCliente();
    const op = await resolverOperacionCliente(cfg, req.query.operacion);
    const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    // Detrás de Cloud Run el protocolo real llega en x-forwarded-proto (el enlace del QR debe ser https)
    const proto = String(req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
    const base = `${proto}://${req.get('host')}`;
    if (!op) {
      const opciones = cfg.operaciones.map(o => `<li><a href="/facturacion/cliente/qr?operacion=${encodeURIComponent(o)}">${esc(o)}</a></li>`).join('');
      return res.status(cfg.operaciones.length ? 200 : 404).send(`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet"></head>
        <body style="font-family:'Inter',system-ui,sans-serif;padding:24px;color:#1a1f36"><h2 style="color:#000b59">Códigos QR del registro de servicios</h2>
        <p>Escoja la operación (solo las habilitadas en Config_Parametros facturacion / Cliente):</p><ul style="line-height:2">${opciones || '<li>No hay operaciones habilitadas.</li>'}</ul></body></html>`);
    }
    const url = `${base}/facturacion/cliente?operacion=${encodeURIComponent(op.operacion)}`;
    res.set('Cache-Control', 'no-store');
    res.send(`<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>QR · ${esc(op.operacion)}</title>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<style>
  @page { size: letter; margin: 12mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: 'Inter', system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #1a1f36; background: #eef1f7; }
  .hoja { width: 190mm; min-height: 250mm; margin: 10mm auto; background: #fff; border-radius: 6mm; overflow: hidden; display: flex; flex-direction: column; box-shadow: 0 4px 18px rgba(0,0,0,.12); }
  .cabeza { background: #1B2A5E; color: #fff; text-align: center; padding: 10mm 8mm 8mm; }
  .cabeza img { height: 15mm; }
  .cabeza h1 { margin: 5mm 0 0; font-size: 26pt; letter-spacing: .5pt; }
  .cabeza p { margin: 2mm 0 0; font-size: 13pt; opacity: .9; }
  .punto { text-align: center; padding: 7mm 8mm 0; }
  .punto small { display: block; font-size: 11pt; color: #5b6478; text-transform: uppercase; letter-spacing: 1.5pt; }
  .punto strong { display: block; font-size: 30pt; color: #1B2A5E; margin-top: 1mm; }
  .punto span { display: block; font-size: 11pt; color: #5b6478; margin-top: 1mm; }
  .qr { display: flex; justify-content: center; padding: 6mm 0 3mm; }
  .qr svg { width: 105mm; height: 105mm; }
  .pasos { display: flex; gap: 5mm; padding: 4mm 12mm; }
  .paso { flex: 1; background: #f3f5fa; border-radius: 4mm; padding: 4mm; text-align: center; font-size: 11pt; line-height: 1.35; }
  .paso b { display: block; font-size: 18pt; color: #1B2A5E; }
  .avisos { padding: 2mm 12mm 6mm; font-size: 10.5pt; line-height: 1.4; color: #92400e; }
  .avisos p { background: #fff7e6; border-radius: 3mm; padding: 3mm 4mm; margin: 2mm 0; }
  .url { text-align: center; font-size: 8.5pt; color: #8a93a6; padding: 0 8mm 6mm; word-break: break-all; margin-top: auto; }
  .imprimir { position: fixed; right: 16px; bottom: 16px; background: #1B2A5E; color: #fff; border: 0; border-radius: 10px; padding: 12px 18px; font: 700 14px system-ui; cursor: pointer; }
  @media print { body { background: #fff; } .hoja { margin: 0 auto; box-shadow: none; border-radius: 0; } .imprimir { display: none; } }
</style></head>
<body>
  <div class="hoja">
    <div class="cabeza">
      <img src="/facturacion/cliente/logo.png" alt="LOG&amp;SER" onerror="this.style.display='none'">
      <h1>Registre su servicio aquí</h1>
      <p>Escanee el código con la cámara de su celular</p>
    </div>
    <div class="punto">
      <small>Punto de atención</small>
      <strong>${esc(op.operacion)}</strong>
      ${op.direccion ? `<span>${esc(op.direccion)}</span>` : ''}
    </div>
    <div class="qr" id="qr"></div>
    <div class="pasos">
      <div class="paso"><b>1</b>Escanee el código QR</div>
      <div class="paso"><b>2</b>Escriba su NIT y los datos del vehículo</div>
      <div class="paso"><b>3</b>Presente la placa a nuestro líder</div>
    </div>
    <div class="avisos">
      ${cfg.avisoDia ? `<p>📅 ${esc(cfg.avisoDia)}</p>` : ''}
      ${cfg.mensaje ? `<p>⚠️ ${esc(cfg.mensaje)}</p>` : ''}
    </div>
    <div class="url">${esc(url)}</div>
  </div>
  <button class="imprimir" onclick="window.print()">🖨️ Imprimir</button>
  <script src="/js/vendor/qrcode-generator.js"></script>
  <script>
    (function () {
      var qr = qrcode(0, 'M');
      qr.addData(${JSON.stringify(url).replace(/</g, '\u003c')});
      qr.make();
      document.getElementById('qr').innerHTML = qr.createSvgTag({ cellSize: 8, margin: 2, scalable: true });
    })();
  </script>
</body></html>`);
  } catch (err) {
    console.error('[facturacion/cliente] GET /cliente/qr:', err);
    res.status(500).send('No se pudo generar el código QR.');
  }
});

router.get('/cliente/logo.png', (req, res) => {
  res.set('Cache-Control', 'public, max-age=86400');
  res.sendFile(CLIENTE_LOGO);
});

// ── GET /facturacion/cliente/api/nit/:nit ──
router.get('/cliente/api/nit/:nit', async (req, res) => {
  try {
    const cfg = await paramsCliente();
    if (!cfg.habilitado) return res.status(403).json({ error: 'El formulario no está disponible en este momento.' });
    if (excedeLimiteCliente(req, 'nit', 40, 10 * 60 * 1000)) {
      return res.status(429).json({ error: 'Demasiadas consultas. Espere unos minutos e intente de nuevo.' });
    }
    const nit = String(req.params.nit || '').trim();
    if (!nitClienteValido(nit)) {
      return res.status(400).json({ error: 'Escriba el NIT solo con números, sin dígito de verificación.' });
    }
    const { clienteAFacturar, cliente } = await datosClientePorNit(nit);
    if (clienteAFacturar && cfg.bloqueados.includes(cfg.normal(clienteAFacturar))) {
      return res.json({ ok: true, bloqueado: true, mensaje: cfg.mensaje || 'Este cliente debe ser atendido directamente por nuestros líderes.' });
    }
    res.json({
      ok: true,
      bloqueado: false,
      registrado: !!cliente,
      razonSocial: cliente ? String(cliente.razonSocial || '').trim() : '',
      telefonoMascara: cliente ? enmascararTelefono(cliente.telefono) : '',
      correoMascara: cliente ? enmascararCorreo(cliente.correo) : '',
      credito: !!clienteAFacturar,
    });
  } catch (err) {
    console.error('[facturacion/cliente] GET nit:', err);
    res.status(500).json({ error: 'No se pudo consultar el NIT. Intente de nuevo.' });
  }
});

// ── POST /facturacion/cliente/api/registro ──
// body: { nit, razonSocial, telefono, usarTelefonoRegistrado, email, usarCorreoRegistrado,
//         proveedor, vehiculo, placa, unidad, cantidad, observaciones, sitioWeb (trampa) }
router.post('/cliente/api/registro', async (req, res) => {
  let conn = null;
  let candado = null;
  try {
    const cfg = await paramsCliente();
    if (!cfg.habilitado) return res.status(403).json({ error: 'El formulario no está disponible en este momento.' });
    if (excedeLimiteCliente(req, 'registro', 12, 10 * 60 * 1000)) {
      return res.status(429).json({ error: 'Se han enviado muchos registros desde este equipo. Espere unos minutos.' });
    }
    const b = req.body || {};
    if (String(b.sitioWeb || '').trim()) return res.json({ ok: true }); // trampa para robots

    const mayus = (t, max) => String(t || '').normalize('NFC').trim().replace(/\s+/g, ' ').toUpperCase().slice(0, max);
    const nit = String(b.nit || '').trim();
    if (!nitClienteValido(nit)) return res.status(400).json({ error: 'Escriba el NIT solo con números, sin dígito de verificación.' });

    const vehiculo = mayus(b.vehiculo, 20);
    if (!VEHICULOS_CLIENTE.includes(vehiculo)) return res.status(400).json({ error: 'Escoja el Tipo de Vehículo.' });
    const placa = limpiarPlaca(b.placa);
    if (!placaValida(placa)) return res.status(400).json({ error: MENSAJE_PLACA });
    const unidad = mayus(b.unidad, 20);
    if (unidad && !UNIDADES_CLIENTE.includes(unidad)) return res.status(400).json({ error: 'Unidad inválida.' });
    let cantidad = null;
    if (unidad === 'CUPO') cantidad = 1;
    else if (unidad) {
      cantidad = Number(String(b.cantidad || '').replace(',', '.'));
      if (!(cantidad > 0) || cantidad > 1000000) return res.status(400).json({ error: 'Escriba la cantidad (mayor que cero).' });
    }
    const proveedorTxt = mayus(b.proveedor, 150);
    const observaciones = String(b.observaciones || '').trim().slice(0, 500);

    const { clienteAFacturar, cliente } = await datosClientePorNit(nit);
    if (clienteAFacturar && cfg.bloqueados.includes(cfg.normal(clienteAFacturar))) {
      return res.status(400).json({ error: cfg.mensaje || 'Este cliente debe ser atendido directamente por nuestros líderes.' });
    }
    const esCredito = !!clienteAFacturar;

    // Razón social: la registrada o la escrita por el cliente
    const razonSocial = cliente ? String(cliente.razonSocial || '').trim() : mayus(b.razonSocial, 255);
    if (!razonSocial) return res.status(400).json({ error: 'Escriba la Razón Social.' });

    // Teléfono (obligatorio, hasta 10 números) y correo (opcional): los escritos o los registrados
    const telRegistrado = cliente ? String(cliente.telefono || '').replace(/\D/g, '') : '';
    let telefono = String(b.telefono || '').replace(/\D/g, '');
    if (!telefono && b.usarTelefonoRegistrado && telRegistrado.length >= 7 && telRegistrado.length <= 10) telefono = telRegistrado;
    if (telefono.length < 7 || telefono.length > 10) return res.status(400).json({ error: 'Escriba un teléfono de 7 a 10 números.' });
    let email = String(b.email || '').trim().toLowerCase().slice(0, 255);
    if (!email && b.usarCorreoRegistrado && cliente) email = String(cliente.correo || '').trim();
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'El correo no es válido.' });

    const op = await resolverOperacionCliente(cfg, b.operacion);
    if (!op) return res.status(400).json({ error: 'El punto de atención no es válido. Escanee el código QR del lugar donde será atendido.' });
    const operacion = op.operacion;
    const ahora = formatearAhoraBogota();

    // Grupo Dtjo por defecto de la operación (Ajustes Servicios)
    let grupoDtjo = null;
    try {
      const ajustes = await configServicios.resolverConfig({ seccion: 'Servicio', operacion, modalidad: esCredito ? 'CREDITO' : 'RECAUDO', rol: 'Sistema', contexto: { clienteAFacturar } });
      grupoDtjo = (ajustes['Grupo Dtjo'] && ajustes['Grupo Dtjo'].defecto) || null;
    } catch (e) { /* sin ajuste por defecto */ }

    conn = await pool.getConnection();
    // Un registro a la vez por Cliente a Facturar (crédito) o NIT, para no crear dos recibos de la quincena
    candado = `fac_cliente_${(esCredito ? cfg.normal(clienteAFacturar) : nit)}`.slice(0, 60);
    await conn.query('SELECT GET_LOCK(?, 10)', [candado]);
    await conn.beginTransaction();

    // 1) Maestro_Clientes (solo si no existe)
    if (!cliente) {
      const ubic = { zona: op.zona, ciudad: op.ciudad };
      await conn.execute(
        `INSERT IGNORE INTO Maestro_Clientes (
          \`Solicitar Actualización\`, \`Código\`, \`Razón social\`, RTICA, RTIVA, RTSERVIC,
          \`Fecha última venta\`, \`Depto/Estado\`, Ciudad, \`Dirección 1\`, Telefono,
          \`Desc. condicion de pago\`, \`Correo F.E.\`, \`Buscar Cliente\`, Usuario, \`Fecha Registro\`, Documento, Observaciones
        ) VALUES ('NUEVO', ?, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?, 'CONTADO', ?, ?, 'Sistema', ?, NULL, 'Registrado por el cliente')`,
        [nit, razonSocial, ahora.slice(0, 10), ubic.zona || null, ubic.ciudad || null, operacion, telefono, email || null, `${nit} ** ${razonSocial}`, ahora]
      );
    }

    // 2) Maestro_Placas: Placa + Nit; si no existe se crea (CREDITO o CONTADO, como el resto del maestro)
    let idPlaca;
    const nitPlaca = esCredito ? nit : placasDepuracion.nitParaPlaca(nit); // consumidor final: la placa queda sin NIT
    const [pl] = await conn.execute('SELECT ID FROM Maestro_Placas WHERE UPPER(TRIM(Placa)) = ? AND Nit <=> ? LIMIT 1', [placa, nitPlaca]);
    if (pl.length) idPlaca = pl[0].ID;
    else {
      idPlaca = crypto.randomUUID();
      await conn.execute(
        'INSERT INTO Maestro_Placas (ID, Placa, `Tipo Cliente`, `Cliente Credito`, Nit, Usuario, `Fecha Registro`) VALUES (?, ?, ?, ?, ?, \'Sistema\', ?)',
        [idPlaca, placa, esCredito ? 'CREDITO' : 'CONTADO', esCredito ? clienteAFacturar : null, nitPlaca, ahora]
      );
    }

    // 3) Maestro_Proveedor por nombre; si no existe se crea
    let idProveedor = null;
    if (proveedorTxt) {
      const [pv] = await conn.execute('SELECT ID FROM Maestro_Proveedor WHERE UPPER(TRIM(Proveedor)) = ? LIMIT 1', [proveedorTxt]);
      if (pv.length) idProveedor = pv[0].ID;
      else {
        idProveedor = generarId8Hex();
        await conn.execute('INSERT INTO Maestro_Proveedor (ID, Proveedor, Usuario, `Fecha Ingreso`) VALUES (?, ?, \'Sistema\', ?)', [idProveedor, proveedorTxt, ahora]);
      }
    }

    // 4) Recibo: CREDITO usa el recibo más reciente de la quincena de su Cliente a Facturar en la operación
    let idRecibo = null;
    let reciboNuevo = false;
    if (esCredito) {
      const q = quincenaActualBogota();
      const [rc] = await conn.execute(
        `SELECT IdRecibo FROM Dynamic_Recibos
         WHERE \`Operación\` = ? AND \`Cliente a Facturar\` = ? AND UPPER(Modalidad) = 'CREDITO'
           AND Fecha BETWEEN ? AND ? AND \`Consecutivo Recibo\` IS NOT NULL AND \`Consecutivo Recibo\` <> ''
         ORDER BY Fecha DESC LIMIT 1`,
        [operacion, clienteAFacturar, q.desde, q.hasta]
      );
      if (rc.length) idRecibo = rc[0].IdRecibo;
    }
    if (!idRecibo) {
      idRecibo = generarPackedUUID();
      reciboNuevo = true;
      await conn.execute(
        `INSERT INTO Dynamic_Recibos
          (IdRecibo, \`Operación\`, Usuario, Fecha, \`Cliente a Facturar\`, Categoria, \`Cliente por Placa\`, Placa, Nit, Telefono, Email,
           Retefuente, ReteIVA, ReteICA, Modalidad, Observaciones)
         VALUES (?, ?, 'Sistema', ?, ?, NULL, NULL, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)`,
        [idRecibo, operacion, ahora, esCredito ? clienteAFacturar : null, placa, nit, telefono, email || null, esCredito ? 'CREDITO' : 'RECAUDO', observaciones || null]
      );
    }

    // 5) Servicio en Azul. Hora Inicio = hora del registro (para que aparezca en su quincena);
    //    el líder la ajusta al completarlo. Forma De Pago queda vacía: el líder la escoge al
    //    completarlo (en CREDITO el sistema pone 3 al guardar).
    const idServicio = generarPackedUUID();
    const obsServicio = 'Prellenado inicial realizado por el cliente' + (observaciones ? `. Observaciones del cliente: ${observaciones}` : '');
    await conn.execute(
      `INSERT INTO Dynamic_Servicios
        (IdServicio, IdRecibo, Estado, Usuario, Fecha, Proveedor, Vehiculo, PL1, Unidad, Cantidad,
         \`Hora Inicio\`, \`Grupo Dtjo\`, \`Forma De Pago\`, Observaciones, Telefono, \`Edición\`)
       VALUES (?, ?, 'Blue', 'Sistema', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pendiente')`,
      [idServicio, idRecibo, ahora, idProveedor, vehiculo === 'OTRO' ? null : vehiculo, idPlaca, unidad || null, cantidad,
       ahora, grupoDtjo, null, obsServicio.slice(0, 1000), esCredito ? telefono : null]
    );

    await conn.commit();
    if (!esCredito) recalcularRetencionesRecibo(idRecibo).catch(() => {});

    const [[rec]] = await pool.execute('SELECT `Consecutivo Recibo` AS consecutivo FROM Dynamic_Recibos WHERE IdRecibo = ?', [idRecibo]).then(([r]) => [[r[0] || {}]]);
    res.json({ ok: true, consecutivo: rec.consecutivo || null, reciboNuevo, placa });
  } catch (err) {
    if (conn) { try { await conn.rollback(); } catch (e) { /* ya cerrada */ } }
    console.error('[facturacion/cliente] POST registro:', err);
    res.status(500).json({ error: 'No se pudo registrar el servicio. Intente de nuevo en unos segundos.' });
  } finally {
    if (conn) {
      if (candado) { try { await conn.query('SELECT RELEASE_LOCK(?)', [candado]); } catch (e) { /* sin candado */ } }
      conn.release();
    }
  }
});

module.exports = router;
