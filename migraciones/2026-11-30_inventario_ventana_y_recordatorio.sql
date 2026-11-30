-- ════════════════════════════════════════════════════════════════════════════
-- Inventario: ventana de confirmación (del día 25 al último día del mes) y correo de
-- recordatorio el día 25.
-- Fecha: 2026-11-30
-- Solo inserta filas nuevas en Config_Parametros (no borra ni modifica datos existentes).
-- Se puede ejecutar más de una vez.
-- ════════════════════════════════════════════════════════════════════════════

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'inventario', 'Inventario', 'Día de inicio de confirmación de inventario', '', '25',
       'Día del mes desde el que se habilita la confirmación de inventario del mes en curso, hasta el último día de ese mes (hora de Bogotá). Fuera de esa ventana solo confirman los roles de ''Roles que pueden confirmar fuera de la ventana''. Vacío o sin fila: sin ventana, rige solo Mes inicial + Meses hacia adelante.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'inventario' AND Seccion = 'Inventario' AND Concepto = 'Día de inicio de confirmación de inventario');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'inventario', 'Inventario', 'Roles que pueden confirmar fuera de la ventana', '', 'Inventario, Sistema',
       'Roles que pueden confirmar inventario fuera de la ventana del día de inicio al fin de mes (para confirmar tarde o corregir); para ellos rige la regla de Mes inicial + Meses hacia adelante. Vacío: nadie confirma fuera de la ventana.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'inventario' AND Seccion = 'Inventario' AND Concepto = 'Roles que pueden confirmar fuera de la ventana');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'inventario', 'Inventario', 'Categorías del recordatorio de confirmación', '', 'ACTIVO FIJO, DOTACIÓN, HERRAMIENTA, EPP, TECNOLOGIA',
       'Categorías que se piden confirmar por operación en el correo de recordatorio de confirmación de inventario (separadas por coma). Solo cambian el texto del correo.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'inventario' AND Seccion = 'Inventario' AND Concepto = 'Categorías del recordatorio de confirmación');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'inventario', 'Inventario', 'Recordatorio de confirmación de inventario - Para:', '', 'Coordinador, CoordinadorR, Auxiliar, AuxiliarR, AuxSst, AnaSst',
       'Roles (o correos) a los que se envía el recordatorio de confirmación de inventario el día de inicio de la ventana; va a todos los usuarios con esos roles en Maestro_Usuarios. Vacío: no se envía.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'inventario' AND Seccion = 'Inventario' AND Concepto = 'Recordatorio de confirmación de inventario - Para:');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'inventario', 'Inventario', 'Recordatorio de confirmación de inventario - Copia:', '', 'Cuentas, Inventario, subgerente, Directorth',
       'Roles (o correos) que van en copia del recordatorio de confirmación de inventario. Vacío: sin copia.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'inventario' AND Seccion = 'Inventario' AND Concepto = 'Recordatorio de confirmación de inventario - Copia:');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'inventario', 'Inventario', 'Habilitar recordatorio de confirmación de inventario', '', '1',
       '1 envía el correo de recordatorio de confirmación de inventario el día de inicio de la ventana (7:50 AM hora de Bogotá); 0 lo desactiva.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'inventario' AND Seccion = 'Inventario' AND Concepto = 'Habilitar recordatorio de confirmación de inventario');
