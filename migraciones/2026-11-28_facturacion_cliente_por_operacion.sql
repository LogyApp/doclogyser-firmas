-- Facturación › enlace público para clientes: un enlace (y un QR) por operación.
-- Fecha: 2026-11-28
--   BASE_URL/facturacion/cliente?operacion=Cedi%20Funza
--   QR para imprimir: BASE_URL/facturacion/cliente/qr?operacion=Cedi%20Funza
-- La fila de una sola operación pasa a ser una lista de operaciones habilitadas.
-- Se puede ejecutar más de una vez.

-- Bloque 1: renombrar la fila anterior (conserva su valor)
UPDATE Config_Parametros
   SET Concepto = 'Operaciones habilitadas para el enlace público para clientes',
       Condicion = 'Lista',
       Descripcion = 'Operaciones donde funciona el enlace público para clientes. Cada una tiene su enlace BASE_URL/facturacion/cliente?operacion=Nombre y su código QR para imprimir en BASE_URL/facturacion/cliente/qr?operacion=Nombre. De Maestro_Operaciones se toman la dirección, la ZONA y el C.C. Lista separada por coma.'
 WHERE Modulo = 'facturacion' AND Seccion = 'Cliente' AND Concepto = 'Operación del enlace público para clientes'
   AND NOT EXISTS (SELECT 1 FROM (SELECT Concepto FROM Config_Parametros WHERE Modulo = 'facturacion' AND Seccion = 'Cliente' AND Concepto = 'Operaciones habilitadas para el enlace público para clientes') x);

-- Bloque 2: si no existía ninguna de las dos filas
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'facturacion', 'Cliente', 'Operaciones habilitadas para el enlace público para clientes', 'Lista', 'Cedi Funza',
       'Operaciones donde funciona el enlace público para clientes. Cada una tiene su enlace BASE_URL/facturacion/cliente?operacion=Nombre y su código QR para imprimir en BASE_URL/facturacion/cliente/qr?operacion=Nombre. De Maestro_Operaciones se toman la dirección, la ZONA y el C.C. Lista separada por coma.'
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'facturacion' AND Seccion = 'Cliente'
                  AND Concepto IN ('Operaciones habilitadas para el enlace público para clientes', 'Operación del enlace público para clientes'));
