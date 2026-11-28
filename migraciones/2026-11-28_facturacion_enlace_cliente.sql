-- Facturación: enlace público para clientes (BASE_URL/facturacion/cliente).
-- Fecha: 2026-11-28
-- El cliente prellena su servicio; el sistema crea cliente, placa, proveedor, recibo (o usa el
-- recibo CREDITO de la quincena) y un servicio en Azul ("Blue") que el líder completa.
-- Se puede ejecutar más de una vez. Sin estas filas el enlace queda apagado.

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'facturacion', 'Cliente', 'Habilitar enlace público para clientes', 'Booleano', '1',
       '1 = el enlace BASE_URL/facturacion/cliente permite a los clientes prellenar su servicio (queda en Azul para que el líder lo complete). 0 o sin la fila = el enlace muestra que no está disponible.'
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'facturacion' AND Seccion = 'Cliente' AND Concepto = 'Habilitar enlace público para clientes');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'facturacion', 'Cliente', 'Operación del enlace público para clientes', 'Operacion', 'Cedi Funza',
       'Operación en la que se crean los recibos y servicios del enlace público para clientes (prueba piloto). De Maestro_Operaciones se toman la ZONA y el C.C. para el cliente nuevo. Vacío = Cedi Funza.'
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'facturacion' AND Seccion = 'Cliente' AND Concepto = 'Operación del enlace público para clientes');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'facturacion', 'Cliente', 'Clientes a facturar que no pueden usar el enlace público', 'Lista', 'LTSA',
       'Clientes a Facturar (Maestro_Clientes_Credito) que no pueden registrarse por el enlace público: deben ser atendidos directamente por los líderes. Lista separada por coma; vacío = ninguno bloqueado.'
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'facturacion' AND Seccion = 'Cliente' AND Concepto = 'Clientes a facturar que no pueden usar el enlace público');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'facturacion', 'Cliente', 'Mensaje inicial del enlace público para clientes', 'Texto', 'Si el vehículo corresponde a LTSA, debe ser atendido directamente por nuestros líderes al momento del servicio.',
       'Mensaje que ve el cliente al abrir el enlace público y cuando su NIT pertenece a un Cliente a Facturar bloqueado. Vacío = sin mensaje inicial.'
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'facturacion' AND Seccion = 'Cliente' AND Concepto = 'Mensaje inicial del enlace público para clientes');
