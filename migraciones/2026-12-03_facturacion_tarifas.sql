-- Facturación › Tarifas: pestaña para administrar Maestro_Tarifas (el Valor Unitario que se propone
-- al registrar un servicio; ver src/services/tarifasServicio.js y src/routes/facturacionTarifas.js).
-- Quién ve la pestaña: Maestro_Menu facturacion / Tarifas (Acceso 1 = todas las operaciones).
-- Quién agrega, edita y elimina: Config_Parametros facturacion / Tarifas. Sin la fila: Facturación y Sistema.
-- Cada cambio queda en la Auditoría de cambios (Auditoria_Cambios, módulo Facturación, sección Tarifas).
-- Solo agrega filas. Se puede ejecutar más de una vez.

INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'facturacion', 'Tarifas', 'Facturación, Sistema', 1, 'Tarifas', '/facturacion?tab=tarifas', 12, '▣',
       'Tarifas de los servicios (Maestro_Tarifas): Valor Unitario por actividad, unidad o vehículo, general o de una transportadora o proveedor.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'facturacion' AND Seccion = 'Tarifas');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'facturacion', 'Tarifas', 'Roles que pueden agregar y editar tarifas', 'Rol', 'Facturación, Sistema',
       'Roles (separados por coma) que pueden agregar y editar tarifas en Facturación › Tarifas. Deben tener también la pestaña en Maestro_Menu (facturacion / Tarifas). Vacío = nadie.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'facturacion' AND Seccion = 'Tarifas' AND Concepto = 'Roles que pueden agregar y editar tarifas');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'facturacion', 'Tarifas', 'Roles que pueden eliminar tarifas', 'Rol', 'Facturación, Sistema',
       'Roles (separados por coma) que pueden eliminar tarifas en Facturación › Tarifas. Los servicios ya registrados conservan su Valor Unitario. Vacío = nadie.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'facturacion' AND Seccion = 'Tarifas' AND Concepto = 'Roles que pueden eliminar tarifas');

-- Verificación
SELECT 'Maestro_Menu' AS tabla, Seccion AS concepto, Rol AS valor FROM Maestro_Menu WHERE Modulo = 'facturacion' AND Seccion = 'Tarifas'
UNION ALL
SELECT 'Config_Parametros', Concepto, Parametro FROM Config_Parametros WHERE Modulo = 'facturacion' AND Seccion = 'Tarifas';
