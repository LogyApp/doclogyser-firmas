-- Facturación · Enlaces públicos de recibos y servicios (seguridad, fase 4)
-- Los enlaces /recibo/:id y /servicio/:id con ID corto (8 hex de AppSheet, MIG24-R000001…, PECDH10…)
-- se pueden adivinar. Solo quedan abiertos al público estos días desde la fecha del recibo o servicio;
-- después solo los ve el personal con sesión. Los ID nuevos (22 caracteres aleatorios) no cambian.
-- Se puede ejecutar más de una vez.

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'facturacion', 'Recibos', 'Días que sigue abierto un enlace público de recibo o servicio con ID corto', 'Número', '90',
       'Los enlaces públicos de recibos y servicios con ID corto (los viejos de AppSheet y las migraciones, fáciles de adivinar) solo se pueden abrir sin sesión durante estos días desde la fecha del recibo o servicio. Después solo los ve el personal del ERP. Los enlaces nuevos no tienen límite. Vacío o 0 = sin límite.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'facturacion' AND Seccion = 'Recibos'
                    AND Concepto = 'Días que sigue abierto un enlace público de recibo o servicio con ID corto');
