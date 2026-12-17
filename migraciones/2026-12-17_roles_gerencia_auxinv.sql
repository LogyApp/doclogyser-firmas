-- Roles nuevos: Gerencia y AuxInv (2026-12-17). Se puede ejecutar más de una vez.
--
-- Gerencia: ve todas las pestañas (Acceso 1 = todo) menos el módulo Configuración y las
--   pestañas Parametros de cada módulo. En Config_Parametros solo aprueba formatos y ve las
--   fichas de Sociodemografica y la Auditoría (permisos de ver, no de ejecutar).
-- AuxInv: hace lo mismo que Auxiliar (su operación), pero en Inventario ve y trabaja su Regional
--   (Acceso 2). En el código AuxInv se resuelve por Operación igual que Auxiliar.

-- ── Config_Rol (tipos de documento de Cloud Docs) ──────────────────────────────
INSERT INTO Config_Rol (ID, Rol, doc_activo, doc_retirado, doc_general)
SELECT (SELECT COALESCE(MAX(ID), 0) + 1 FROM Config_Rol), 'Gerencia', 'Todo', 'Todo', NULL
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM Config_Rol WHERE Rol = 'Gerencia');

INSERT INTO Config_Rol (ID, Rol, doc_activo, doc_retirado, doc_general)
SELECT (SELECT COALESCE(MAX(ID), 0) + 1 FROM Config_Rol), 'AuxInv', a.doc_activo, a.doc_retirado, a.doc_general
FROM Config_Rol a
WHERE a.Rol = 'Auxiliar' AND NOT EXISTS (SELECT 1 FROM Config_Rol WHERE Rol = 'AuxInv')
LIMIT 1;

-- ── Maestro_Menu: Gerencia ─────────────────────────────────────────────────────
UPDATE Maestro_Menu
SET Rol = CONCAT(TRIM(Rol), ', Gerencia')
WHERE Acceso = 1
  AND Modulo <> 'configuracion'
  AND Seccion <> 'Parametros'
  AND Rol IS NOT NULL AND TRIM(Rol) <> '' AND TRIM(Rol) <> 'Todos'
  AND NOT FIND_IN_SET('Gerencia', REPLACE(Rol, ' ', ''));

-- ── Maestro_Menu: AuxInv ───────────────────────────────────────────────────────
-- Fuera de Inventario: en las mismas filas donde está Auxiliar.
UPDATE Maestro_Menu
SET Rol = CONCAT(TRIM(Rol), ', AuxInv')
WHERE Modulo <> 'inventario'
  AND FIND_IN_SET('Auxiliar', REPLACE(Rol, ' ', ''))
  AND NOT FIND_IN_SET('AuxInv', REPLACE(Rol, ' ', ''));

-- En Inventario: en la fila de Acceso 2 (su regional) de cada pestaña donde está Auxiliar.
UPDATE Maestro_Menu m
JOIN (SELECT DISTINCT Seccion FROM (
        SELECT Seccion FROM Maestro_Menu
        WHERE Modulo = 'inventario' AND FIND_IN_SET('Auxiliar', REPLACE(Rol, ' ', ''))
      ) x) s ON s.Seccion = m.Seccion
SET m.Rol = CONCAT(TRIM(m.Rol), ', AuxInv')
WHERE m.Modulo = 'inventario' AND m.Acceso = 2
  AND NOT FIND_IN_SET('AuxInv', REPLACE(m.Rol, ' ', ''));

-- ── Config_Parametros: AuxInv junto a Auxiliar (permisos y destinatarios) ──────
UPDATE Config_Parametros
SET Parametro = CONCAT(TRIM(Parametro), ', AuxInv')
WHERE FIND_IN_SET('Auxiliar', REPLACE(Parametro, ' ', ''))
  AND NOT FIND_IN_SET('AuxInv', REPLACE(Parametro, ' ', ''));

-- ── Config_Parametros: Gerencia ────────────────────────────────────────────────
-- Aprueba formatos (se deja Sistema mientras no haya un usuario con rol Gerencia).
UPDATE Config_Parametros
SET Parametro = CONCAT(TRIM(Parametro), ', Gerencia')
WHERE Modulo = 'CloudDocs' AND Seccion = 'Formatos' AND Concepto = 'Roles que aprueban formatos'
  AND NOT FIND_IN_SET('Gerencia', REPLACE(Parametro, ' ', ''));

-- Permisos de solo ver: fichas de Sociodemografica y Auditoría (sin valores sensibles).
UPDATE Config_Parametros
SET Parametro = CONCAT(TRIM(Parametro), ', Gerencia')
WHERE ((Modulo = 'talenthub' AND Seccion = 'Sociodemografica'
        AND (Concepto LIKE 'Ver %' OR Concepto = 'Activar o desactivar vista Activos y Retirados'))
    OR (Modulo = 'configuracion' AND Seccion = 'Auditoria' AND Concepto LIKE 'Ver auditoría:%'))
  AND NOT FIND_IN_SET('Gerencia', REPLACE(Parametro, ' ', ''));

-- ── Usuario Kevin Aros - 304 pasa a AuxInv ─────────────────────────────────────
UPDATE Maestro_Usuarios SET Rol = 'AuxInv' WHERE ID = 'Kevin Aros - 304' AND Rol = 'Auxiliar';
