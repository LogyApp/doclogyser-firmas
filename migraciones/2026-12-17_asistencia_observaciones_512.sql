-- Dynamic_Asistencia.Observaciones: de VARCHAR(255) a VARCHAR(512), igual que Dynamic_Servicios.
-- Motivo: el bloqueo de Nómina agrega " [Bloqueado por Nomina]" a la observación y fallaba con
-- "Data too long for column 'Observaciones'" en registros con observaciones largas.
-- Solo amplía la columna: no se pierden datos. Ya ejecutada el 2026-12-17; se puede ejecutar de nuevo.
ALTER TABLE Dynamic_Asistencia
  MODIFY COLUMN Observaciones VARCHAR(512) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL DEFAULT NULL,
  ALGORITHM=INPLACE, LOCK=NONE;
