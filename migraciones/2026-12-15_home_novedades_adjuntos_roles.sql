-- Home Corporativo: adjuntos en Novedades, visibilidad por roles y actualización de Maestro_Menu (directorio -> home)
-- Fecha: 2026-12-15
-- Se puede ejecutar más de una vez (idempotente).

-- ── 1. Home_Novedades: resumen opcional + adjuntos + roles_visibles ──────────
ALTER TABLE Home_Novedades
  MODIFY COLUMN resumen VARCHAR(320) NULL;

SET @db = DATABASE();

SET @sql = (SELECT IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'Home_Novedades' AND COLUMN_NAME = 'adjunto_url') = 0,
  'ALTER TABLE Home_Novedades ADD COLUMN adjunto_url VARCHAR(600) NULL AFTER enlace_texto',
  'SELECT 1'
));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = (SELECT IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'Home_Novedades' AND COLUMN_NAME = 'adjunto_nombre') = 0,
  'ALTER TABLE Home_Novedades ADD COLUMN adjunto_nombre VARCHAR(200) NULL AFTER adjunto_url',
  'SELECT 1'
));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = (SELECT IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'Home_Novedades' AND COLUMN_NAME = 'adjunto_tipo') = 0,
  'ALTER TABLE Home_Novedades ADD COLUMN adjunto_tipo VARCHAR(100) NULL AFTER adjunto_nombre',
  'SELECT 1'
));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = (SELECT IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'Home_Novedades' AND COLUMN_NAME = 'roles_visibles') = 0,
  "ALTER TABLE Home_Novedades ADD COLUMN roles_visibles VARCHAR(500) NOT NULL DEFAULT 'Todos' AFTER adjunto_tipo",
  'SELECT 1'
));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ── 2. Maestro_Menu: migrar módulo 'directorio' -> 'home' ────────────────────
INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'home', 'Inicio', 'Todos', 1, 'Inicio', '/home', 1, '🏠',
       'Portal corporativo LOG&SER: novedades, identidad, políticas, mapa de procesos y accesos rápidos.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'home' AND Seccion = 'Inicio');

UPDATE Maestro_Menu
SET Modulo = 'home',
    Etiqueta = 'Directorio',
    Url = '/home?tab=departamentos',
    Orden = 2,
    Descripcion = 'Directorio corporativo y organigrama integrados en Home. Rol "Todos": lo ve cualquier usuario registrado.'
WHERE Modulo = 'directorio' AND Seccion = 'Directorio';

UPDATE Maestro_Menu
SET Modulo = 'home',
    Url = '/home?tab=tickets',
    Orden = 3
WHERE Modulo = 'directorio' AND Seccion = 'Tickets';
