-- Nuevo tipo de documento de Jurídica: "Comunicación Incapacidad superior a 180 días" (CINC180).
-- Misma configuración que los demás documentos de Jurídica (Cargue, Trabajador, área 237, duplicados SI).
-- Lo ven los mismos roles que ven el Cierre Proceso Disciplinario (CPDIS) en Config_Rol;
-- los roles con 'Todo' ya lo ven. Se puede ejecutar más de una vez.

INSERT INTO Config_Doc_Trabajador (Prefijo, Documento, Clasificacion, Permisos, usuario, tipo_doc, area, duplicados)
SELECT 'CINC180', 'Comunicación Incapacidad superior a 180 días', c.Clasificacion, c.Permisos, 'sistema', c.tipo_doc, c.area, c.duplicados
  FROM Config_Doc_Trabajador c
 WHERE c.Prefijo = 'CPDIS'
   AND NOT EXISTS (SELECT 1 FROM Config_Doc_Trabajador WHERE Prefijo = 'CINC180')
 LIMIT 1;

SET @nuevo := (SELECT Id FROM Config_Doc_Trabajador WHERE Prefijo = 'CINC180' LIMIT 1);
SET @cpdis := (SELECT Id FROM Config_Doc_Trabajador WHERE Prefijo = 'CPDIS' LIMIT 1);

UPDATE Config_Rol
   SET doc_activo = CONCAT(doc_activo, ', ', @nuevo)
 WHERE @nuevo IS NOT NULL
   AND LOWER(TRIM(doc_activo)) <> 'todo'
   AND FIND_IN_SET(@cpdis, REPLACE(doc_activo, ' ', '')) > 0
   AND FIND_IN_SET(@nuevo, REPLACE(doc_activo, ' ', '')) = 0;

UPDATE Config_Rol
   SET doc_retirado = CONCAT(doc_retirado, ', ', @nuevo)
 WHERE @nuevo IS NOT NULL
   AND LOWER(TRIM(doc_retirado)) <> 'todo'
   AND FIND_IN_SET(@cpdis, REPLACE(doc_retirado, ' ', '')) > 0
   AND FIND_IN_SET(@nuevo, REPLACE(doc_retirado, ' ', '')) = 0;
