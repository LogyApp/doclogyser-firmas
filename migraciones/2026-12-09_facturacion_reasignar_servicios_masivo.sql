-- Facturación › Servicios: pasar varios servicios (casillas) a un solo recibo.
-- Roles que ven el botón "Pasar a un recibo" y pueden ejecutar POST /api/servicios/reasignar-masivo.
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'facturacion', 'Recibos', 'Roles que pueden pasar varios servicios a otro recibo', 'Rol', 'Sistema, Facturación',
       'Roles que pueden marcar varios servicios con las casillas de la pestaña Servicios y pasarlos a un solo recibo (de la misma operación y modalidad, dentro de las operaciones que ven).'
 WHERE NOT EXISTS (
   SELECT 1 FROM Config_Parametros
    WHERE Modulo = 'facturacion' AND Seccion = 'Recibos' AND Concepto = 'Roles que pueden pasar varios servicios a otro recibo'
 );
