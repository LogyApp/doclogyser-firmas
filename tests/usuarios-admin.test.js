'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const pool = require('../src/services/db');
const auditoria = require('../src/services/auditoria');
const usuariosAdmin = require('../src/services/usuariosAdmin');

// Helper para simular las 4 consultas de usuariosAdmin.opciones()
function stubOpciones(origQuery) {
  pool.query = async (sql) => {
    if (sql.includes('FROM Config_Rol')) return [[{ Rol: 'Sistema' }, { Rol: 'Coordinador' }, { Rol: 'Auxiliar' }]];
    if (sql.includes('FROM Maestro_Operaciones')) {
      return [[
        { operacion: 'Administracion', regional: 'ANTIOQUIA', codigo: 101, sociodemografica: 'Sede Medellín' },
        { operacion: 'Bodega Norte', regional: 'ANTIOQUIA', codigo: 304, sociodemografica: 'Sede Norte' },
      ]];
    }
    if (sql.includes('FROM Config_Cargo_Laboral')) return [[{ Cargo: 'Analista' }, { Cargo: 'Coordinador' }]];
    if (sql.includes('FROM Config_Area')) return [[{ id: 10, area: 'Operaciones', operacion: 'Bodega Norte' }]];
    return origQuery(sql);
  };
}

test('extraerCedula y nombreCorto formatean correctamente', () => {
  assert.equal(usuariosAdmin.extraerCedula('1035421888 ** KEVIN AROS'), '1035421888');
  assert.equal(usuariosAdmin.extraerCedula('  12345**NOMBRE'), '12345');
  assert.equal(usuariosAdmin.extraerCedula('sin cedula'), null);
  assert.equal(usuariosAdmin.extraerCedula(''), null);

  assert.equal(usuariosAdmin.nombreCorto('KEVIN', 'AROS'), 'Kevin Aros');
  assert.equal(usuariosAdmin.nombreCorto('  ana MARIA ', 'perez'), 'Ana Maria Perez');
});

test('validar acepta datos válidos, rechaza inválidos y conserva valores antiguos al editar', async () => {
  const origQuery = pool.query;
  stubOpciones(origQuery);
  try {
    const ok = await usuariosAdmin.validar({
      nombre: 'Kevin Aros',
      operacion: 'Bodega Norte',
      rol: 'Coordinador',
      cargo: 'Analista',
      area: '10',
      dispositivo: ['Sede Norte'],
      colaborador: '1035421888 ** KEVIN AROS',
      email: 'kevin@logyser.com',
      telefono: '3001234567',
    });
    assert.equal(ok.regional, 'ANTIOQUIA');
    assert.equal(ok.codigo, '304');
    assert.equal(ok.cedula, '1035421888');
    assert.equal(ok.telefono, 3001234567);

    // Operación inexistente
    await assert.rejects(
      () => usuariosAdmin.validar({
        nombre: 'X', operacion: 'NoExiste', rol: 'Coordinador', colaborador: '1035421888 ** X',
      }),
      /Maestro_Operaciones/
    );

    // Colaborador sin formato
    await assert.rejects(
      () => usuariosAdmin.validar({
        nombre: 'X', operacion: 'Bodega Norte', rol: 'Coordinador', colaborador: 'SOLO NOMBRE',
      }),
      /cédula \*\* NOMBRE/
    );

    // Al editar, conserva cargo antiguo que ya no está en Config_Cargo_Laboral
    const editLegacy = await usuariosAdmin.validar(
      {
        nombre: 'Kevin Aros',
        operacion: 'Bodega Norte',
        rol: 'Coordinador',
        cargo: 'Cargo Antiguo No Listado',
        colaborador: '1035421888 ** KEVIN AROS',
      },
      { id: 'Kevin Aros - 304', rol: 'Coordinador', cargo: 'Cargo Antiguo No Listado', area: '', dispositivo: '' }
    );
    assert.equal(editLegacy.cargo, 'Cargo Antiguo No Listado');

    // Al editar Sistema: permite colaborador vacío, pero no permite cambiar el rol
    const editSistema = await usuariosAdmin.validar(
      { nombre: 'Sistema', operacion: 'Administracion', rol: 'Sistema', colaborador: '' },
      { id: 'Sistema', rol: 'Sistema', cargo: '', area: '', dispositivo: '' }
    );
    assert.equal(editSistema.colaborador, '');
    assert.equal(editSistema.cedula, null);

    await assert.rejects(
      () => usuariosAdmin.validar(
        { nombre: 'Sistema', operacion: 'Administracion', rol: 'Auxiliar', colaborador: '' },
        { id: 'Sistema', rol: 'Sistema', cargo: '', area: '', dispositivo: '' }
      ),
      /conservar el rol Sistema/
    );
  } finally {
    pool.query = origQuery;
  }
});

test('eliminar bloquea Sistema y propia cuenta; desactiva si ya ingresó y borra si no tiene historia', async () => {
  const origExecute = pool.execute;
  const origQuery = pool.query;
  const origConTx = auditoria.conTransaccion;
  const origEditarFilaEn = auditoria.editarFilaEn;
  const origEliminarFilaEn = auditoria.eliminarFilaEn;

  const sqlEjecutados = [];
  const connFake = {
    execute: async (sql, params) => { sqlEjecutados.push({ sql, params }); return [{ affectedRows: 1 }]; },
  };
  auditoria.conTransaccion = async (fn) => fn(connFake);
  auditoria.editarFilaEn = async (conn, _ctx, _meta, fn) => fn(conn);
  auditoria.eliminarFilaEn = async (conn, _ctx, _meta, fn) => fn(conn);

  const ctx = { usuarioId: 'Admin - 101', usuarioNombre: 'Admin', rol: 'Sistema' };

  try {
    // 1. No permite eliminar a Sistema
    pool.execute = async () => [[{
      ID: 'Sistema', Nombre: 'Sistema', Colaborador: '', Operacion: 'Administracion', Regional: 'ANTIOQUIA',
      Rol: 'Sistema', Cargo: '', Area: null, Dispositivo: null, Telefono: null, Email: null,
      VistaPeriodo: 'Todo', identificacion: '0', activo: 1, ultimo_ingreso: null,
    }]];
    await assert.rejects(() => usuariosAdmin.eliminar('Sistema', ctx), /no se puede eliminar/);

    // 2. No permite eliminarse a sí mismo
    pool.execute = async () => [[{
      ID: 'Admin - 101', Nombre: 'Admin', Colaborador: '123456 ** ADMIN', Operacion: 'Administracion', Regional: 'ANTIOQUIA',
      Rol: 'Sistema', Cargo: '', Area: null, Dispositivo: null, Telefono: null, Email: null,
      VistaPeriodo: 'Todo', identificacion: '123456', activo: 1, ultimo_ingreso: null,
    }]];
    await assert.rejects(() => usuariosAdmin.eliminar('Admin - 101', ctx), /propia cuenta/);

    // 3. Usuario que ya ingresó -> desactiva (no borra)
    sqlEjecutados.length = 0;
    pool.execute = async () => [[{
      ID: 'Juan Perez - 304', Nombre: 'Juan Perez', Colaborador: '1035000111 ** JUAN PEREZ', Operacion: 'Bodega Norte',
      Regional: 'ANTIOQUIA', Rol: 'Auxiliar', Cargo: '', Area: null, Dispositivo: null, Telefono: null, Email: null,
      VistaPeriodo: 'Todo', identificacion: '1035000111', activo: 1, ultimo_ingreso: '2026-12-01 10:00:00',
    }]];
    const rDesact = await usuariosAdmin.eliminar('Juan Perez - 304', ctx);
    assert.equal(rDesact.accion, 'desactivado');
    assert.ok(sqlEjecutados.some((s) => s.sql.includes('INSERT INTO Auth_Usuarios') && s.sql.includes('activo = 0')));
    assert.ok(!sqlEjecutados.some((s) => s.sql.includes('DELETE FROM Maestro_Usuarios')));

    // 4. Usuario sin ingreso ni registros -> borra en Auth_Usuarios y Maestro_Usuarios
    sqlEjecutados.length = 0;
    pool.execute = async (sql) => {
      if (sql.includes('FROM Maestro_Usuarios')) {
        return [[{
          ID: 'Nuevo Error - 304', Nombre: 'Nuevo Error', Colaborador: '1035000222 ** NUEVO ERROR', Operacion: 'Bodega Norte',
          Regional: 'ANTIOQUIA', Rol: 'Auxiliar', Cargo: '', Area: null, Dispositivo: null, Telefono: null, Email: null,
          VistaPeriodo: 'Todo', identificacion: '1035000222', activo: 1, ultimo_ingreso: null,
        }]];
      }
      return [[]];
    };
    pool.query = async () => [[]];
    const rElim = await usuariosAdmin.eliminar('Nuevo Error - 304', ctx);
    assert.equal(rElim.accion, 'eliminado');
    assert.ok(sqlEjecutados.some((s) => s.sql.includes('DELETE FROM Auth_Usuarios')));
    assert.ok(sqlEjecutados.some((s) => s.sql.includes('DELETE FROM Maestro_Usuarios')));
  } finally {
    pool.execute = origExecute;
    pool.query = origQuery;
    auditoria.conTransaccion = origConTx;
    auditoria.editarFilaEn = origEditarFilaEn;
    auditoria.eliminarFilaEn = origEliminarFilaEn;
  }
});

test('rutas /api/accesos exigen rol Sistema y la vista incluye botones Nuevo, Editar y Eliminar', () => {
  const rutas = fs.readFileSync(path.join(__dirname, '../src/routes/configuracion.js'), 'utf8');
  for (const ruta of [
    "router.get('/api/accesos/opciones', requerirRol('Sistema')",
    "router.get('/api/accesos/trabajadores', requerirRol('Sistema')",
    "router.get('/api/accesos/trabajadores/:cedula', requerirRol('Sistema')",
    "router.get('/api/accesos/usuarios/:id', requerirRol('Sistema')",
    "router.post('/api/accesos/usuarios', requerirRol('Sistema')",
    "router.put('/api/accesos/usuarios/:id', requerirRol('Sistema')",
    "router.delete('/api/accesos/usuarios/:id', requerirRol('Sistema')",
  ]) {
    assert.ok(rutas.includes(ruta), `Falta protección Sistema en ${ruta}`);
  }

  const html = fs.readFileSync(path.join(__dirname, '../src/views/configuracion/index.html'), 'utf8');
  assert.ok(html.includes('+ Nuevo usuario'));
  assert.ok(html.includes('abrirUsuario('));
  assert.ok(html.includes('confirmarEliminarUsuarioPorId('));
  assert.ok(html.includes('PERM.accesos && PERM.accesos.ver'));
});
