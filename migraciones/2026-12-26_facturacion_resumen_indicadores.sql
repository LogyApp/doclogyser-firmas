-- Facturación › Resumen › Indicadores: servicios y vehículos cargados o descargados y cantidades por unidad
-- (GET /facturacion/api/resumen/indicadores, src/services/indicadoresServicios.js, public/js/facturacion-indicadores.js).
-- Quién la ve: Maestro_Menu facturacion / Indicadores, con los mismos roles y alcance de Resumen
-- (1 = todo, 2 = su regional, 3 = sus operaciones). Sin estas filas la subpestaña no aparece.
-- Solo agrega filas. Se puede ejecutar más de una vez.

-- 1. Menú: copia los roles de las filas de Resumen
INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT r.Modulo, 'Indicadores', r.Rol, r.Acceso, 'Indicadores', '/facturacion?tab=resumen&subtab=indicadores', 1, 'fas fa-truck-loading',
       'Servicios, vehículos y cantidades cargadas o descargadas (1 = todas las operaciones, 2 = su regional, 3 = sus operaciones).'
  FROM (SELECT Modulo, Rol, Acceso FROM Maestro_Menu WHERE Modulo = 'facturacion' AND Seccion = 'Resumen') r
 WHERE NOT EXISTS (
   SELECT 1 FROM (SELECT Acceso FROM Maestro_Menu WHERE Modulo = 'facturacion' AND Seccion = 'Indicadores') i
    WHERE i.Acceso = r.Acceso
 );

-- 2. Actividades que abren por defecto
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'facturacion', 'Resumen', 'Actividades que abren por defecto en Indicadores', 'Texto', 'DESCARGUE, CARGUE',
       'Actividades (Config_Actividad), separadas por coma, que cuenta Resumen › Indicadores al abrir. Las demás se escogen en el filtro Actividad. Vacío: cuenta todas. Sin la fila se usa DESCARGUE, CARGUE.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'facturacion' AND Seccion = 'Resumen' AND Concepto = 'Actividades que abren por defecto en Indicadores'
);

-- 3. Cantidad máxima por unidad
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'facturacion', 'Resumen', 'Cantidad máxima por unidad en Indicadores', 'Texto', 'CUPO=100, TONELADA=100',
       'Tope de Cantidad por servicio, como UNIDAD=número y separado por coma. En Resumen › Indicadores, lo que pase del tope no se suma y se cuenta como "por revisar"; no cambia el servicio. Vacío: sin topes. Sin la fila se usa CUPO=100, TONELADA=100.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'facturacion' AND Seccion = 'Resumen' AND Concepto = 'Cantidad máxima por unidad en Indicadores'
);

-- 4. Comprobación: 3 filas de menú y 2 parámetros
SELECT 'Maestro_Menu' AS tabla, Seccion AS nombre, Acceso AS valor, Rol AS detalle
  FROM Maestro_Menu WHERE Modulo = 'facturacion' AND Seccion = 'Indicadores'
UNION ALL
SELECT 'Config_Parametros', Concepto, Condicion, Parametro
  FROM Config_Parametros WHERE Modulo = 'facturacion' AND Seccion = 'Resumen' AND Concepto LIKE '%en Indicadores';
