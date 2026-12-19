-- Configuración › Accesos y Claves › Portal Empleado (/empleado) (2026-12-18).
-- Se puede ejecutar más de una vez.
-- Permite delegar la gestión de accesos del Portal Empleado (reiniciar clave, desbloquear, activar/desactivar)
-- a roles adicionales en Config_Parametros sin otorgar acceso a Usuarios ERP (que sigue siendo exclusivo de Sistema).
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'configuracion', 'Accesos', 'Roles que pueden gestionar accesos del Portal Empleado', 'Rol', 'Sistema',
       'Roles autorizados para consultar, reiniciar clave, desbloquear y activar/desactivar accesos de trabajadores en el Portal Empleado (/empleado). No otorga acceso a Usuarios ERP (exclusivo de Sistema). Si se deja vacío, solo aplica Sistema.'
FROM DUAL
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
  WHERE Modulo = 'configuracion'
    AND Seccion = 'Accesos'
    AND Concepto = 'Roles que pueden gestionar accesos del Portal Empleado'
);
