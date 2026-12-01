-- ═══════════════════════════════════════════════════════════════════════════════════════════
-- Limpieza de lo que quedó de AppSheet en la base (Desplegables)            BORRADOR — NO EJECUTADO
-- ═══════════════════════════════════════════════════════════════════════════════════════════
-- Preparado el 2026-12-01 a partir del inventario de solo lectura. Nada de esto se ha ejecutado.
-- William debe confirmar, paso por paso, qué se ejecuta. Se puede ejecutar más de una vez.
--
-- Respaldo de TODAS las definiciones que se quitan (triggers, procedimientos, vista y evento):
--   migraciones/respaldos/2026-12-01_respaldo_objetos_asistencia_appsheet.sql
-- Ninguno de los pasos 1 a 4 borra datos: solo quita lógica (código guardado en la base).
-- Los datos de Dynamic_Asistencia, Dynamic_Registro_Asistencia y Maestro_docTrabajador NO se tocan.
-- ═══════════════════════════════════════════════════════════════════════════════════════════


-- ───────────────────────────────────────────────────────────────────────────────────────────
-- PASO 1 (PRIMERO). Deshabilitar el evento que borra asistencia repetida cada 3 horas.
-- Decisión de William del 2026-11-17 (quitarlo el 1 de diciembre). Condición cumplida: desde el
-- 2026-11-20 09:11 no entra ningún registro con Dynamic_Registro_Asistencia.Disponible = 0
-- (AppSheet dejó de escribir). Se DESHABILITA, no se borra, para conservar la definición.
-- ───────────────────────────────────────────────────────────────────────────────────────────
ALTER EVENT evt_depurar_asistencia DISABLE;

-- Verificación (debe decir DISABLED)
SELECT EVENT_NAME, STATUS FROM information_schema.EVENTS
WHERE EVENT_SCHEMA = DATABASE() AND EVENT_NAME = 'evt_depurar_asistencia';


-- ───────────────────────────────────────────────────────────────────────────────────────────
-- PASO 2. Quitar el trigger de Dynamic_Registro_Asistencia (corrige documentos duplicados).
-- desencadenar_procesamiento_asistencia hacía dos cosas al insertar una cabecera:
--   a) Si Disponible = 0 → llamaba procesar_asistencia (desglose de AppSheet). La app web siempre
--      inserta Disponible = 1, así que esta parte ya no hace nada.
--   b) Si traía PDF → llamaba procesar_documentos_asistencia, que crea filas en Maestro_docTrabajador.
--      La app web YA crea esas filas ella misma (registrarDocumentoSoporte en asistenciaService.js),
--      así que hoy cada PDF queda registrado DOS veces: en noviembre, 148 de los 205 documentos que
--      registró la app tienen un gemelo creado por este trigger.
-- ───────────────────────────────────────────────────────────────────────────────────────────
DROP TRIGGER IF EXISTS desencadenar_procesamiento_asistencia;

-- PASO 2b. Trigger de Dynamic_Asistencia que registraba documentos cuando en AppSheet se editaba
-- una columna "Archivo ...". La app web nunca actualiza esas columnas (solo las llena al insertar
-- y en ese momento ya registra el documento), así que solo servía a AppSheet.
DROP TRIGGER IF EXISTS trg_asistencia_update_docs;


-- ───────────────────────────────────────────────────────────────────────────────────────────
-- PASO 3. Procedimientos que solo llamaban esos triggers (ningún archivo del código los usa,
-- ningún evento ni otro trigger los llama). Sin los triggers del paso 2 quedan huérfanos.
-- depurar_asistencia se CONSERVA mientras el evento siga existiendo (solo deshabilitado).
-- ───────────────────────────────────────────────────────────────────────────────────────────
DROP PROCEDURE IF EXISTS procesar_asistencia;
DROP PROCEDURE IF EXISTS procesar_por_trabajador;
DROP PROCEDURE IF EXISTS procesar_por_fechas;
DROP PROCEDURE IF EXISTS procesar_nuevo_retiro;
DROP PROCEDURE IF EXISTS procesar_documentos_asistencia;
DROP PROCEDURE IF EXISTS procesar_documentos_desde_asistencia;
DROP PROCEDURE IF EXISTS insertar_maestro_doc;


-- ───────────────────────────────────────────────────────────────────────────────────────────
-- PASO 4. Vista que reemplazó Nómina › Control de quincena (ningún archivo del código la usa).
-- OJO: una vista puede estar conectada a Looker Studio o a un Excel; William confirma que no.
-- ───────────────────────────────────────────────────────────────────────────────────────────
DROP VIEW IF EXISTS reporte_asistencia_30_dias;


-- Verificación de los pasos 2 a 4 (las tres cifras deben ser 0)
SELECT
  (SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()
     AND TRIGGER_NAME IN ('desencadenar_procesamiento_asistencia','trg_asistencia_update_docs')) AS triggers_quedan,
  (SELECT COUNT(*) FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = DATABASE()
     AND ROUTINE_NAME IN ('procesar_asistencia','procesar_por_trabajador','procesar_por_fechas','procesar_nuevo_retiro',
                          'procesar_documentos_asistencia','procesar_documentos_desde_asistencia','insertar_maestro_doc')) AS procedimientos_quedan,
  (SELECT COUNT(*) FROM information_schema.VIEWS WHERE TABLE_SCHEMA = DATABASE()
     AND TABLE_NAME = 'reporte_asistencia_30_dias') AS vista_queda;


-- ───────────────────────────────────────────────────────────────────────────────────────────
-- PASO 5 (opcional, poco peso). Columnas de Dynamic_Registro_Asistencia que no tienen ni un valor
-- (0 de 13.845 filas) y que solo leían los procedimientos del paso 3: Contador y Contador2.
-- Ejecutar solo DESPUÉS del paso 3. Escrito para poder repetirse (MySQL no tiene DROP COLUMN IF EXISTS).
-- ───────────────────────────────────────────────────────────────────────────────────────────
SET @sql := (SELECT IF(COUNT(*) > 0,
  'ALTER TABLE Dynamic_Registro_Asistencia DROP COLUMN Contador', 'SELECT ''Contador ya no existe''')
  FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'Dynamic_Registro_Asistencia' AND COLUMN_NAME = 'Contador');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @sql := (SELECT IF(COUNT(*) > 0,
  'ALTER TABLE Dynamic_Registro_Asistencia DROP COLUMN Contador2', 'SELECT ''Contador2 ya no existe''')
  FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'Dynamic_Registro_Asistencia' AND COLUMN_NAME = 'Contador2');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;


-- ═══════════════════════════════════════════════════════════════════════════════════════════
-- NO INCLUIDO (requiere decisión de William o un cambio de código antes):
--
-- • Documentos duplicados ya existentes en Maestro_docTrabajador (148 en noviembre; hay más en
--   meses anteriores). Limpiarlos es un DELETE: se prepara aparte, con copia previa, si William lo pide.
--
-- • Dynamic_Logueo_Servicios (976 MB, 2,9 millones de filas, la tabla más pesada de la base).
--   La llenan 4 triggers (logueo_servicios_insert/update, logueo_recibos_insert/update) en cada
--   cambio de un recibo o servicio. El código de la app NO la lee; solo la leen las vistas
--   Auditoria_Servicios y Logueo_Servicios, que eran de AppSheet. Opciones:
--     a) Si nadie consulta esa auditoría: DROP de los 4 triggers (deja de crecer ~250 mil filas/mes).
--     b) Exportar los meses viejos (p. ej. a BigQuery / Cloud Storage) y luego borrarlos.
--   Las dos opciones requieren confirmación expresa. Ver informe.
--
-- • Columna Diagnostico (Dynamic_Asistencia y Dynamic_Registro_Asistencia): la app todavía la escribe
--   y la lee (asistenciaService.js), y la usa la vista Visual_Incapacidades. Ocupa ~0,5 MB. Primero
--   cambiar el código para leer la descripción desde Config_Diagnostico.
--
-- • Dynamic_Registro_Asistencia: la app solo escribe ahí (cabecera por compatibilidad) y nunca la lee.
--   Para quitarla hay que cambiar asistenciaService.js (3 INSERT) y talenthub.js (cambio de nombre).
--
-- • Vistas sin uso en el código pero que podrían alimentar Looker Studio o Excel (ver informe):
--   vista_consignaciones_appsheet (William dijo el 2026-11-12 que la usan Excel de nómina),
--   vista_servicios_appsheet, vistas_transferencias_appsheet, Auditoria_Servicios, Logueo_Servicios, etc.
--
-- • Tabla bkp_doctrabajador_doc_20261028 (7,5 MB): copia de respaldo del 28 de octubre.
-- ═══════════════════════════════════════════════════════════════════════════════════════════
