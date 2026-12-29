-- SST › Inspecciones (3.ª parte, mismo día): firma del coordinador antes o después de guardar, y una sola firma
-- cuando el coordinador hace la inspección.
--   · Dynamic_Inspecciones_SST.coordinador_usuario: ID de Maestro_Usuarios del coordinador escogido (como Informes
--     Disciplinarios con quien reporta). Con él, el coordinador abre la inspección con su sesión y firma con su firma
--     registrada; si no tiene usuario (se escribe el nombre), firma en el equipo de quien registró.
--   · Dynamic_Inspecciones_SST.fecha_firma_coordinador: cuándo firmó (el PDF se regenera y reemplaza el del bucket).
--   · Dynamic_Inspecciones_SST.inspector_es_coordinador: 1 si quien registró tiene un rol de 'Roles que se sugieren
--     como coordinador en las inspecciones SST'; el PDF lleva una sola firma.
--   · Plantilla INSP_AMBIENTAL: las dos celdas de firma reciben una clase ({{clase_firma_1}}, {{clase_firma_2}}) para
--     ocultar la del coordinador y dejar la otra a todo el ancho. El mismo cambio está en src/templates/inspeccion_sst.html.
-- No cambia Maestro_Menu ni los roles de Config_Parametros. Solo agrega columnas y edita la plantilla. Se puede
-- ejecutar más de una vez.

SET @c1 = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Dynamic_Inspecciones_SST' AND COLUMN_NAME = 'inspector_es_coordinador');
SET @s1 = IF(@c1 = 0, 'ALTER TABLE Dynamic_Inspecciones_SST ADD COLUMN inspector_es_coordinador tinyint(1) NOT NULL DEFAULT 0 COMMENT ''1: la registró un coordinador, una sola firma'' AFTER inspector_cargo', 'SELECT 1');
PREPARE e1 FROM @s1; EXECUTE e1; DEALLOCATE PREPARE e1;

SET @c2 = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Dynamic_Inspecciones_SST' AND COLUMN_NAME = 'coordinador_usuario');
SET @s2 = IF(@c2 = 0, 'ALTER TABLE Dynamic_Inspecciones_SST ADD COLUMN coordinador_usuario varchar(60) DEFAULT NULL COMMENT ''Maestro_Usuarios.ID del coordinador'' AFTER coordinador_nombre', 'SELECT 1');
PREPARE e2 FROM @s2; EXECUTE e2; DEALLOCATE PREPARE e2;

SET @c3 = (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Dynamic_Inspecciones_SST' AND COLUMN_NAME = 'fecha_firma_coordinador');
SET @s3 = IF(@c3 = 0, 'ALTER TABLE Dynamic_Inspecciones_SST ADD COLUMN fecha_firma_coordinador datetime DEFAULT NULL COMMENT ''Hora de Bogotá en que firmó el coordinador'' AFTER firma_coordinador_url', 'SELECT 1');
PREPARE e3 FROM @s3; EXECUTE e3; DEALLOCATE PREPARE e3;

UPDATE Maestro_Plantillas
   SET contenido_html = REPLACE(REPLACE(REPLACE(contenido_html,
         '<td>{{firma_1_html}}', '<td class="{{clase_firma_1}}">{{firma_1_html}}'),
         '<td>{{firma_2_html}}', '<td class="{{clase_firma_2}}">{{firma_2_html}}'),
         '.insp .firmas .nom {', '.insp .firmas td.oculta { display: none; } .insp .firmas td.unica { width: 100%; }\n  .insp .firmas .nom {')
 WHERE nombre_proceso = 'INSP_AMBIENTAL' AND contenido_html NOT LIKE '%clase_firma_1%';

-- Verificación
SELECT COLUMN_NAME, COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS
 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Dynamic_Inspecciones_SST'
   AND COLUMN_NAME IN ('inspector_es_coordinador', 'coordinador_usuario', 'fecha_firma_coordinador');
SELECT nombre_proceso, LENGTH(contenido_html) AS largo,
       contenido_html LIKE '%clase_firma_1%' AS celda_1, contenido_html LIKE '%clase_firma_2%' AS celda_2,
       contenido_html LIKE '%td.unica%' AS estilo
  FROM Maestro_Plantillas WHERE nombre_proceso = 'INSP_AMBIENTAL';
