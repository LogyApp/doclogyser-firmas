SET NAMES utf8mb4;
-- Logy: manejo completo del apartado de Asistencia y Novedades (src/services/asistente/operaciones.js).
-- Interruptor propio para que Logy pueda proponer ELIMINAR registros de asistencia. Igual que el resto,
-- solo se ejecuta cuando el usuario pulsa Confirmar, por la misma ruta de la pantalla, con sus permisos
-- y con auditoría. Sin esta fila (o con NO) Logy no ofrece eliminar.
-- Se puede ejecutar más de una vez: solo inserta si la fila no existe.
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'asistente', 'Operaciones', 'Permitir eliminar asistencia', '', 'SI',
       'SI: Logy puede proponer eliminar registros de asistencia (tarjeta en rojo; se ejecuta solo al pulsar Confirmar, con las mismas reglas y auditoría de la pantalla). NO o vacío: Logy no ofrece eliminar.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros
                  WHERE Modulo = 'asistente' AND Seccion = 'Operaciones' AND Concepto = 'Permitir eliminar asistencia');
