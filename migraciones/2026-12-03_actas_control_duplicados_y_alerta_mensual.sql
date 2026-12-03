-- Parámetros de control de duplicados y alerta mensual de entregas repetidas en Actas de Entrega.
-- Modulo: inventario | Seccion: Actas
-- Seguro y re-ejecutable (INSERT ... WHERE NOT EXISTS). No borra ni modifica datos existentes.

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'inventario', 'Actas',
       'Clasificaciones con alerta de entrega repetida en el mes',
       'Texto',
       'GUANTES',
       'Lista separada por coma de clasificaciones (ClaseArticulo en Dynamic_Articulos) que muestran advertencia al registrar y etiqueta/filtro de auditoría cuando un trabajador recibe más de una entrega en el mismo mes calendario (no bloquea el registro). Si se deja vacía, se desactiva la alerta mensual.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'inventario' AND Seccion = 'Actas'
     AND Concepto = 'Clasificaciones con alerta de entrega repetida en el mes'
);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'inventario', 'Actas',
       'Segundos de bloqueo contra duplicado exacto en Actas',
       'Número',
       '60',
       'Segundos durante los cuales el servidor rechaza automáticamente crear un acta idéntica (mismo trabajador, operación, categoría, fecha de entrega y artículos/cantidades) registrada por el mismo usuario, para evitar duplicados por doble clic o reintentos. 0 desactiva este bloqueo.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'inventario' AND Seccion = 'Actas'
     AND Concepto = 'Segundos de bloqueo contra duplicado exacto en Actas'
);

SELECT Concepto, Condicion, Parametro, Descripcion
  FROM Config_Parametros
 WHERE Modulo = 'inventario' AND Seccion = 'Actas'
   AND Concepto IN (
     'Clasificaciones con alerta de entrega repetida en el mes',
     'Segundos de bloqueo contra duplicado exacto en Actas'
   );
