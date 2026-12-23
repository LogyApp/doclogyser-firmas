-- Modo "Ver como usuario" (suplantación segura para pruebas de vistas y permisos)
-- Fecha: 2026-12-23
-- Código: src/services/authService.js, src/services/authEmpleadoService.js,
--         src/middleware/sesion.js, src/middleware/sesionEmpleado.js,
--         src/routes/auth.js, public/js/ver-como.js
-- Se puede ejecutar más de una vez (idempotente).

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT x.m, x.s, x.c, x.co, x.p, x.d FROM (
  SELECT 'configuracion' m, 'Autenticacion' s, 'Habilitar Ver como usuario' c, 'Booleano' co, '1' p,
         '1: permite a los roles autorizados probar vistas y permisos como otro usuario del ERP o colaborador sin conocer su contraseña. 0: desactiva la función. Vacío: 1.' d
  UNION ALL SELECT 'configuracion', 'Autenticacion', 'Roles permitidos para Ver como usuario', 'Lista', 'Sistema',
         'Lista separada por coma de roles de Maestro_Usuarios autorizados a usar Ver como usuario (ERP y Portal Colaborador). Vacío: Sistema.'
  UNION ALL SELECT 'configuracion', 'Autenticacion', 'Minutos de duración de Ver como usuario', 'Número', '120',
         'Minutos máximos que dura activa una sesión de prueba Ver como usuario antes de expirar. Mínimo 15, máximo 480. Vacío: 120.'
) x
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros cp WHERE cp.Modulo = x.m AND cp.Seccion = x.s AND cp.Concepto = x.c
);
