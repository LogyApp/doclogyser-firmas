-- Nómina › Quincena Excel (Maestro_Visual_Excel): agregar, editar y eliminar operaciones.
-- Cambiar la Quincena de una operación lo siguen haciendo todos los que ven la pestaña (Maestro_Menu
-- nomina / Quincena_Excel). Agregar una operación, editarla (cambiarla por otra o su quincena) y
-- eliminarla: solo los roles de este parámetro. Sin la fila: Sistema, Nomina.
-- Cada cambio queda en la Auditoría de cambios (Auditoria_Cambios, módulo Nómina, sección Quincena_Excel).
-- Solo agrega filas. Se puede ejecutar más de una vez.

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'nomina', 'Quincena_Excel', 'Roles que pueden agregar, editar y eliminar operaciones en Quincena Excel', 'Rol', 'Sistema, Nomina',
       'Roles (separados por coma) que ven el botón "Agregar Operación" y los botones de editar y eliminar en Nómina › Quincena Excel. Cambiar la quincena desde la tabla lo puede hacer cualquiera que vea la pestaña. Vacío = nadie.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'nomina' AND Seccion = 'Quincena_Excel' AND Concepto = 'Roles que pueden agregar, editar y eliminar operaciones en Quincena Excel');

-- Verificación
SELECT id, Concepto, Condicion, Parametro FROM Config_Parametros WHERE Modulo = 'nomina' AND Seccion = 'Quincena_Excel';
