-- Depuración de Maestro_Placas: placas sin servicios (su ID no está en Dynamic_Servicios.PL1, la única
-- tabla que guarda el ID de la placa) creadas antes del 2026-11-29. Ejecutado el 2026-12-29 desde HiSQL:
-- 4.801 placas respaldadas en Auditoria_Cambios (ELIMINAR, origen BD) y borradas.
-- Se puede ejecutar más de una vez. Para restaurar: los valores 'antes' de cada fila en Auditoria_Cambios
-- con request_id = '92af0b62-68b2-4dd1-8057-52b183d9e168'.

-- 1) Respaldo de las filas completas en la auditoría
INSERT INTO Auditoria_Cambios
  (fecha, usuario_id, usuario_nombre, rol, modulo, seccion, tabla, registro_id, referencia, accion, cambios, motivo, origen, request_id)
SELECT NOW(3), 'Sistema', 'Depuración manual (BD)', 'Sistema', 'facturacion', 'Maestro placas', 'Maestro_Placas',
       mp.ID, mp.Placa, 'ELIMINAR',
       JSON_OBJECT(
         'ID', JSON_OBJECT('antes', mp.ID, 'despues', NULL),
         'Placa', JSON_OBJECT('antes', mp.Placa, 'despues', NULL),
         'Tipo Cliente', JSON_OBJECT('antes', mp.`Tipo Cliente`, 'despues', NULL),
         'Nit', JSON_OBJECT('antes', mp.Nit, 'despues', NULL),
         'Cliente Credito', JSON_OBJECT('antes', mp.`Cliente Credito`, 'despues', NULL),
         'Usuario', JSON_OBJECT('antes', mp.Usuario, 'despues', NULL),
         'Fecha Registro', JSON_OBJECT('antes', mp.`Fecha Registro`, 'despues', NULL)
       ),
       'Placa sin servicios (sin uso en Dynamic_Servicios.PL1), creada antes del 2026-11-29',
       'BD', '92af0b62-68b2-4dd1-8057-52b183d9e168'
FROM Maestro_Placas mp
WHERE mp.`Fecha Registro` < '2026-11-29'
  AND NOT EXISTS (SELECT 1 FROM Dynamic_Servicios s WHERE s.PL1 = mp.ID)
  AND NOT EXISTS (SELECT 1 FROM Auditoria_Cambios a
                  WHERE a.request_id = '92af0b62-68b2-4dd1-8057-52b183d9e168' AND a.registro_id = mp.ID);

-- 2) Borrado: solo las respaldadas que siguen sin servicios
DELETE mp FROM Maestro_Placas mp
JOIN Auditoria_Cambios a
  ON a.registro_id = mp.ID
 AND a.tabla = 'Maestro_Placas'
 AND a.request_id = '92af0b62-68b2-4dd1-8057-52b183d9e168'
WHERE NOT EXISTS (SELECT 1 FROM Dynamic_Servicios s WHERE s.PL1 = mp.ID);
