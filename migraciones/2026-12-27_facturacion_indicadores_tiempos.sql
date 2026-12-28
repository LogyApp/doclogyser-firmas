-- Facturación › Resumen › Indicadores, fase 2: reglas de los tiempos de atención y las franjas horarias
-- (src/services/indicadoresServicios.js). Solo agrega filas. Se puede ejecutar más de una vez.

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'facturacion', 'Resumen', 'Minutos mínimos de un tiempo válido en Indicadores', 'Número', '6',
       'Duración mínima (Hora Final menos Hora Inicio), en minutos, para que un servicio cuente en los tiempos de Resumen › Indicadores. Los que duran menos no entran en tiempos, pero sí se cuentan como servicios. Vacío o sin la fila: 6.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'facturacion' AND Seccion = 'Resumen' AND Concepto = 'Minutos mínimos de un tiempo válido en Indicadores'
);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'facturacion', 'Resumen', 'Minutos máximos de un tiempo válido en Indicadores', 'Número', '720',
       'Duración máxima, en minutos, para que un servicio cuente en los tiempos de Resumen › Indicadores (720 = 12 horas). Los que duran más no entran en tiempos, pero sí se cuentan como servicios. Vacío o sin la fila: 720.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'facturacion' AND Seccion = 'Resumen' AND Concepto = 'Minutos máximos de un tiempo válido en Indicadores'
);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'facturacion', 'Resumen', 'Fecha desde la que las horas son reales en Indicadores', 'Fecha', '2025-01-01',
       'Fecha AAAA-MM-DD. Los servicios anteriores no entran en tiempos ni franjas de Resumen › Indicadores, porque el histórico de 2024 se cargó con 60 minutos fijos. Vacío: se usan las horas de cualquier fecha. Sin la fila: 2025-01-01.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'facturacion' AND Seccion = 'Resumen' AND Concepto = 'Fecha desde la que las horas son reales en Indicadores'
);

-- Comprobación: 5 parámetros de Indicadores
SELECT Concepto, Condicion, Parametro FROM Config_Parametros
 WHERE Modulo = 'facturacion' AND Seccion = 'Resumen' AND Concepto LIKE '%en Indicadores';
