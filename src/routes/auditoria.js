const express = require('express');
const fs = require('fs');
const path = require('path');
const auditoria = require('../services/auditoria');
const { requerirSesion } = require('../middleware/sesion');

// Módulo Auditoría de cambios (/auditoria) y botón Historial de cada registro.
// Quién ve qué módulo: Config_Parametros configuracion / Auditoria (src/services/auditoria.js).
// El filtro por módulo se aplica SIEMPRE en el servidor: si el rol no tiene el módulo, no recibe nada.
const router = express.Router();
router.use(requerirSesion());
const HTML = path.join(__dirname, '../views/auditoria/index.html');

function paginaError(mensaje) {
  return `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Auditoría de cambios</title><link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet"></head>
<body style="font-family:'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#f4f6fb;color:#1B2A5E">
<div style="text-align:center;padding:24px"><h2>Auditoría de cambios</h2><p>${String(mensaje).replace(/[<>&]/g, '')}</p></div></body></html>`;
}

// Acceso del usuario; si no lo tiene, responde y devuelve null
async function exigir(req, res) {
  const usuario = req.query.usuario;
  if (!usuario) { res.status(400).json({ error: 'usuario requerido' }); return null; }
  const acceso = await auditoria.computarAccesoAuditoria(usuario);
  if (!acceso) { res.status(403).json({ error: 'Tu rol no tiene permiso para ver la auditoría.' }); return null; }
  return acceso;
}

function filtrosDe(q) {
  return {
    modulo: q.modulo || '', desde: q.desde || '', hasta: q.hasta || '', accion: q.accion || '',
    seccion: q.seccion || '', usuario: q.quien || '', texto: q.texto || '',
    bajadas: q.bajadas === '1',
    pagina: q.pagina, porPagina: q.porPagina,
  };
}

router.get('/', requerirSesion(), async (req, res) => {
  try {
    if (!req.query.usuario) return res.status(400).send(paginaError('Falta el usuario en la dirección.'));
    const acceso = await auditoria.computarAccesoAuditoria(req.query.usuario);
    if (!acceso) return res.status(403).send(paginaError('Tu rol no tiene permiso para ver la auditoría de cambios.'));
    const config = JSON.stringify({
      usuarioId: acceso.usuarioId,
      usuarioNombre: acceso.usuarioNombre,
      rol: acceso.rol,
      modulos: acceso.modulos.map((m) => ({ id: m, nombre: auditoria.MODULOS[m] })),
      exportar: acceso.exportar,
    }).replace(/<\/script>/gi, '<\\/script>');
    res.send(fs.readFileSync(HTML, 'utf8').replace('__CONFIG__', config));
  } catch (err) {
    console.error('[auditoria] GET /:', err);
    res.status(500).send(paginaError('No se pudo abrir la auditoría.'));
  }
});

// Módulos que el usuario puede consultar (la pantalla y el botón Historial lo usan)
router.get('/api/permisos', async (req, res) => {
  try {
    const usuario = req.query.usuario;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await auditoria.computarAccesoAuditoria(usuario);
    if (!acceso) return res.json({ ok: true, modulos: [], exportar: false });
    res.json({
      ok: true,
      usuarioNombre: acceso.usuarioNombre,
      modulos: acceso.modulos.map((m) => ({ id: m, nombre: auditoria.MODULOS[m] })),
      exportar: acceso.exportar,
    });
  } catch (err) {
    console.error('[auditoria] GET /api/permisos:', err);
    res.status(500).json({ error: 'No se pudieron leer los permisos.' });
  }
});

router.get('/api/cambios', requerirSesion(), async (req, res) => {
  try {
    const acceso = await exigir(req, res);
    if (!acceso) return;
    const r = await auditoria.consultar(acceso.modulos, filtrosDe(req.query));
    if (!r) return res.status(403).json({ error: 'Tu rol no tiene permiso para ver ese módulo.' });
    res.json({ ok: true, ...r });
  } catch (err) {
    console.error('[auditoria] GET /api/cambios:', err);
    res.status(500).json({ error: 'No se pudo consultar la auditoría.' });
  }
});

router.get('/api/historial/:tabla/:registroId', async (req, res) => {
  try {
    const acceso = await exigir(req, res);
    if (!acceso) return;
    const registros = await auditoria.historial(acceso.modulos, req.params.tabla, req.params.registroId);
    res.json({ ok: true, registros: registros || [] });
  } catch (err) {
    console.error('[auditoria] GET /api/historial:', err);
    res.status(500).json({ error: 'No se pudo consultar el historial.' });
  }
});

// Todos los cambios de una referencia (ej. un trabajador por su cédula) dentro de un módulo
router.get('/api/historial-referencia/:referencia', async (req, res) => {
  try {
    const acceso = await exigir(req, res);
    if (!acceso) return;
    const registros = await auditoria.historialPorReferencia(acceso.modulos, req.params.referencia, req.query.modulo || null);
    if (!registros) return res.status(403).json({ error: 'Tu rol no tiene permiso para ver ese módulo.' });
    res.json({ ok: true, registros });
  } catch (err) {
    console.error('[auditoria] GET /api/historial-referencia:', err);
    res.status(500).json({ error: 'No se pudo consultar el historial.' });
  }
});

// Descarga en CSV (abre en Excel). Solo roles de "Exportar auditoría"; la descarga queda registrada.
function celdaCsv(v) {
  const t = v == null ? '' : String(v);
  const segura = /^[=+\-@]/.test(t) ? `'${t}` : t; // evita fórmulas al abrir en Excel
  return `"${segura.replace(/"/g, '""')}"`;
}

function textoValor(v) {
  return v == null ? '(vacío)' : String(v);
}

router.get('/api/exportar', requerirSesion(), async (req, res) => {
  try {
    const acceso = await exigir(req, res);
    if (!acceso) return;
    if (!acceso.exportar) return res.status(403).json({ error: 'Tu rol no tiene permiso para exportar la auditoría.' });
    const filtros = filtrosDe(req.query);
    const registros = await auditoria.consultarTodo(acceso.modulos, filtros, 10000);
    if (!registros) return res.status(403).json({ error: 'Tu rol no tiene permiso para ver ese módulo.' });

    const filas = [['Fecha', 'Usuario', 'Rol', 'Módulo', 'Sección', 'Referencia', 'Registro', 'Acción', 'Campo', 'Antes', 'Después', 'Motivo', 'Origen']];
    registros.forEach((r) => {
      const campos = Object.entries(r.cambios || {});
      if (!campos.length) campos.push(['', { antes: null, despues: null }]);
      campos.forEach(([campo, c]) => filas.push([
        r.fecha, r.usuarioNombre, r.rol, r.moduloNombre, r.seccion, r.referencia, r.registroId, r.accion,
        campo, textoValor(c && c.antes), textoValor(c && c.despues), r.motivo, r.origen,
      ]));
    });
    const csv = '﻿' + filas.map((f) => f.map(celdaCsv).join(';')).join('\r\n');

    await auditoria.registrar(null, auditoria.contexto(req, acceso), {
      modulo: 'configuracion', seccion: 'Auditoria', tabla: 'Auditoria_Cambios', registroId: 'exportacion',
      accion: 'CREAR', cambios: { Exportacion: { antes: null, despues: `${registros.length} registros; filtros ${JSON.stringify({ ...filtros, pagina: undefined, porPagina: undefined })}` } },
    });

    const hoy = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="auditoria_${hoy}.csv"`);
    res.send(csv);
  } catch (err) {
    console.error('[auditoria] GET /api/exportar:', err);
    res.status(500).json({ error: 'No se pudo exportar la auditoría.' });
  }
});

module.exports = router;
