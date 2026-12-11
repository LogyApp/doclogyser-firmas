-- Facturación · Servicios: en Auxiliares, además de los trabajadores activos de la Operación del
-- recibo, salen los que en la Asistencia de los últimos N días vinieron de otra operación a apoyarla
-- (Dynamic_Asistencia: Origen = operación del recibo, Operación = la del trabajador).
-- Se puede ejecutar más de una vez.

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'facturacion', 'Servicios', 'Días de Asistencia para listar auxiliares de apoyo', 'Número', '7',
       'Al escoger Auxiliares en un servicio, además de los activos de la operación salen los trabajadores de otras operaciones que tienen Asistencia de apoyo en ella en los últimos N días (contando hoy). 0 = no mostrar apoyos. Máximo 90. Sin la fila se usa 7.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'facturacion' AND Seccion = 'Servicios'
     AND Concepto = 'Días de Asistencia para listar auxiliares de apoyo'
);
