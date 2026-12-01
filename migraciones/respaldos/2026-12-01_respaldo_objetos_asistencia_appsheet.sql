-- Respaldo (2026-12-01) de los triggers, procedimientos y vista de asistencia que dejó AppSheet.
-- Se generó desde information_schema antes de proponer su eliminación en
-- migraciones/2026-12-01_limpieza_post_appsheet.sql. Para restaurarlos, ejecutar este archivo completo
-- (en un cliente que entienda DELIMITER, p. ej. MySQL Workbench o la consola mysql).
-- No se ha ejecutado nada: este archivo solo guarda las definiciones.

DELIMITER $$

DROP TRIGGER IF EXISTS `desencadenar_procesamiento_asistencia`$$
CREATE TRIGGER `desencadenar_procesamiento_asistencia` AFTER INSERT ON `Dynamic_Registro_Asistencia` FOR EACH ROW
BEGIN
    -- 1. FLUJO DE ASISTENCIA
    -- Se activa si el registro no ha sido procesado (como los que vienen del trigger de Retiro)
    IF NEW.`Disponible` = 0 THEN
        CALL `Desplegables`.`procesar_asistencia`(NEW.`IdRegistro`);
    END IF;

    -- 2. FLUJO DE DOCUMENTOS (Maestro_docTrabajador)
    -- Se activa si cualquiera de los campos de PDF tiene información
    IF (NULLIF(NEW.`PDF Incapacidad`, '') IS NOT NULL) OR 
       (NULLIF(NEW.`PDF Historia Clinica`, '') IS NOT NULL) OR 
       (NULLIF(NEW.`PDF Soporte`, '') IS NOT NULL) THEN
        
        CALL `Desplegables`.`procesar_documentos_asistencia`(NEW.`IdRegistro`);
    END IF;

END$$

DROP TRIGGER IF EXISTS `trg_asistencia_update_docs`$$
CREATE TRIGGER `trg_asistencia_update_docs` AFTER UPDATE ON `Dynamic_Asistencia` FOR EACH ROW
BEGIN
    -- Se dispara si alguno de los campos de archivo cambió y no está vacío
    IF (NEW.`Archivo Incapacidad` <> OLD.`Archivo Incapacidad` AND NEW.`Archivo Incapacidad` <> '') OR
       (NEW.`Archivo Historia Clinica` <> OLD.`Archivo Historia Clinica` AND NEW.`Archivo Historia Clinica` <> '') OR
       (NEW.`Archivo Soporte` <> OLD.`Archivo Soporte` AND NEW.`Archivo Soporte` <> '') THEN
        
        CALL `procesar_documentos_desde_asistencia`(NEW.`IdAsistencia`);
    END IF;
END$$

DROP PROCEDURE IF EXISTS `procesar_asistencia`$$
CREATE PROCEDURE `procesar_asistencia`(IN p_idRegistro VARCHAR(50))
proc_main: BEGIN
    DECLARE v_disponible TINYINT;
    DECLARE v_novedad VARCHAR(50);
    DECLARE v_es_por_fecha BOOLEAN DEFAULT FALSE;

    SELECT Disponible INTO v_disponible
    FROM Dynamic_Registro_Asistencia
    WHERE IdRegistro = p_idRegistro;

    IF v_disponible = 1 THEN
        LEAVE proc_main;
    END IF;

    SELECT Novedad INTO v_novedad
    FROM Dynamic_Registro_Asistencia
    WHERE IdRegistro = p_idRegistro;

    IF EXISTS (
        SELECT 1 FROM Config_Asistencia
        WHERE Novedad = v_novedad AND `Fecha Final` = 'SI'
    ) THEN
        SET v_es_por_fecha = TRUE;
    END IF;

    IF v_es_por_fecha THEN
        CALL procesar_por_fechas(p_idRegistro);
    ELSE
        CALL procesar_por_trabajador(p_idRegistro);
    END IF;

END$$

DROP PROCEDURE IF EXISTS `procesar_por_trabajador`$$
CREATE PROCEDURE `procesar_por_trabajador`(IN p_idRegistro VARCHAR(50))
BEGIN
    DECLARE v_dia DATE;
    DECLARE v_area VARCHAR(50);
    DECLARE v_novedad VARCHAR(50);
    DECLARE v_horaEntrada TIME;
    DECLARE v_horaSalida TIME;
    DECLARE v_usuario VARCHAR(50);
    DECLARE v_origen VARCHAR(50);
    DECLARE v_operacion VARCHAR(50);
    DECLARE v_apoyoOperacion VARCHAR(50);
    DECLARE v_operacionApoya VARCHAR(50);
    DECLARE v_trabajador TEXT;
    DECLARE v_segmento TEXT;
    DECLARE v_pos INT DEFAULT 1;
    DECLARE v_total INT;
    DECLARE v_contador TEXT;

    SELECT `Día`, `Area`, `Novedad`, `Hora Entrada`, `Hora Salida`,
           `Usuario`, `Origen`, `Operación`, `Apoyo de Otra Operación`,
           `Operación a la que apoya`, `Trabajador`, `Contador`
    INTO
        v_dia, v_area, v_novedad, v_horaEntrada, v_horaSalida,
        v_usuario, v_origen, v_operacion, v_apoyoOperacion,
        v_operacionApoya, v_trabajador, v_contador
    FROM `Dynamic_Registro_Asistencia`
    WHERE `IdRegistro` = p_idRegistro;

    SET v_total = LENGTH(v_trabajador) - LENGTH(REPLACE(v_trabajador, ',', '')) + 1;

    WHILE v_pos <= v_total DO
    SET v_segmento = TRIM(SUBSTRING_INDEX(SUBSTRING_INDEX(v_trabajador, ',', v_pos), ',', -1));

    -- Dentro del WHILE de procesar_por_trabajador
INSERT INTO `Dynamic_Asistencia` (
    `IdAsistencia`, `IdRegistro`, `Operación`, `Novedad`,
    `Día`, `Area`, `Trabajador`, 
    `Cédula`, `Nombre`,
    `Hora Llegada`, `Hora Salida`, `Usuario`, `Apoyo Otra Operación`, 
    `Operación a la que Apoya`, `Origen`, `Estado`, `Observaciones`, 
    `Fecha Registro`,
    `Disponible1` -- Asegúrate de que esta columna esté en la lista
)
SELECT 
    CONCAT(p_idRegistro, '_T', v_pos), 
    p_idRegistro,
    IF(v_apoyoOperacion = 'SI', v_operacion, v_origen),
    v_novedad,
    v_dia,
    v_area,
    v_segmento,
    s.`Identificación`,
   -- Reemplaza el bloque del Nombre en ambos procedimientos:
TRIM(REGEXP_REPLACE(CONCAT_WS(' ', 
    TRIM(s.`Primer Nombre`), 
    TRIM(IFNULL(s.`Segundo Nombre`, '')), 
    TRIM(s.`Primer Apellido`), 
    TRIM(IFNULL(s.`Segundo Apellido`, ''))
), '[[:space:]]+', ' ')),
    v_horaEntrada,
    v_horaSalida,
    v_usuario,
    v_apoyoOperacion,
    v_operacionApoya,
    v_origen,
    'Yellow',
    v_contador,
    CONVERT_TZ(NOW(), '+00:00', '-05:00'),
    v_area -- Aquí le pasamos el valor de Area a Disponible1
FROM `Maestro_Segmentación` s
WHERE s.`Trabajador` = v_segmento 
LIMIT 1;

    SET v_pos = v_pos + 1;
	END WHILE;
END$$

DROP PROCEDURE IF EXISTS `procesar_por_fechas`$$
CREATE PROCEDURE `procesar_por_fechas`(IN p_idRegistro VARCHAR(50))
BEGIN
    DECLARE v_dia DATE;
    DECLARE v_fechaFinal DATE;
    DECLARE v_trabajador2 TEXT;
    DECLARE v_area VARCHAR(50);
    DECLARE v_novedad VARCHAR(50);
    DECLARE v_origen VARCHAR(50);
    DECLARE v_usuario VARCHAR(50);
    DECLARE v_codDiag VARCHAR(50);
    DECLARE v_diag TEXT;
    DECLARE v_pdfIncapacidad TEXT;
    DECLARE v_pdfHistoria TEXT;
    DECLARE v_pdfSoporte TEXT;
    DECLARE v_incapacidad VARCHAR(50);
    DECLARE v_fechaActual DATE;
    DECLARE v_dias INT DEFAULT 0;
    DECLARE v_contador TEXT;

    SELECT
        `Día`, `Fecha Final`, `Trabajador2`, `Area`, `Novedad`, `Origen`, `Usuario`,
        `Cod Diagnostico`, `Diagnostico`, `PDF Incapacidad`, `PDF Historia Clinica`,
        `PDF Soporte`, `Incapacidad`, `Contador`
    INTO
        v_dia, v_fechaFinal, v_trabajador2, v_area, v_novedad, v_origen,
        v_usuario, v_codDiag, v_diag, v_pdfIncapacidad, v_pdfHistoria,
        v_pdfSoporte, v_incapacidad, v_contador
    FROM `Dynamic_Registro_Asistencia`
    WHERE `IdRegistro` = p_idRegistro;

    SET v_dias = DATEDIFF(v_fechaFinal, v_dia) + 1;
    IF v_dias > 90 THEN SET v_dias = 90; END IF;

    SET v_fechaActual = v_dia;

    WHILE v_dias > 0 DO
        -- El INSERT ahora toma los datos del Maestro_Segmentación
        -- Dentro del WHILE de procesar_por_fechas
INSERT INTO `Dynamic_Asistencia` (
    `IdAsistencia`, `IdRegistro`, `Area`, `Novedad`, `Usuario`,
    `Operación`, `Origen`, `Trabajador`, 
    `Cédula`, `Nombre`,
    `Cod Diagnostico`, `Diagnostico`, `Archivo Incapacidad`,
    `Archivo Historia Clinica`, `Archivo Soporte`,
    `Tipo Incapacidad`, `Día`, `Estado`, `Observaciones`,
    `Fecha Registro`,
    `Disponible1` -- Asegúrate de que esta columna esté en la lista
)
SELECT 
    CONCAT(p_idRegistro, '_D', v_dias),
    p_idRegistro, v_area, v_novedad, v_usuario, v_origen,
    v_origen, v_trabajador2,
    s.`Identificación`,
    -- Reemplaza el bloque del Nombre en ambos procedimientos:
TRIM(REGEXP_REPLACE(CONCAT_WS(' ', 
    TRIM(s.`Primer Nombre`), 
    TRIM(IFNULL(s.`Segundo Nombre`, '')), 
    TRIM(s.`Primer Apellido`), 
    TRIM(IFNULL(s.`Segundo Apellido`, ''))
), '[[:space:]]+', ' ')),
    v_codDiag, LEFT(v_diag, 300), v_pdfIncapacidad, v_pdfHistoria, v_pdfSoporte,
    v_incapacidad, v_fechaActual, 'Yellow', v_contador,
    CONVERT_TZ(NOW(), '+00:00', '-05:00'),
    v_area -- Aquí le pasamos el valor de Area a Disponible1
FROM `Maestro_Segmentación` s
WHERE s.`Trabajador` = v_trabajador2
LIMIT 1;

        -- ESTOS SE MANTIENEN SIEMPRE AL FINAL DEL WHILE
        SET v_fechaActual = DATE_ADD(v_fechaActual, INTERVAL 1 DAY);
        SET v_dias = v_dias - 1;
    END WHILE;
END$$

DROP PROCEDURE IF EXISTS `procesar_nuevo_retiro`$$
CREATE PROCEDURE `procesar_nuevo_retiro`(IN p_idRegistro VARCHAR(50))
BEGIN
    -- 1. Ejecutamos directamente el desglose por fechas
    CALL Desplegables.procesar_por_fechas(p_idRegistro);

    -- 2. Marcamos como procesado aquí mismo para asegurar que el trigger termine con éxito
    SET SQL_SAFE_UPDATES = 0;
    UPDATE `Dynamic_Registro_Asistencia` 
    SET `Disponible` = 1 
    WHERE `IdRegistro` = p_idRegistro;
    SET SQL_SAFE_UPDATES = 1;
END$$

DROP PROCEDURE IF EXISTS `procesar_documentos_asistencia`$$
CREATE PROCEDURE `procesar_documentos_asistencia`(IN p_idRegistro VARCHAR(50))
BEGIN
    -- Variables para datos comunes
    DECLARE v_origen VARCHAR(50);
    DECLARE v_trabajador2 TEXT;
    DECLARE v_novedad VARCHAR(50);
    DECLARE v_usuario VARCHAR(50);
    DECLARE v_fecha_reg DATETIME;
    
    DECLARE v_identificacion INT;
    DECLARE v_regional VARCHAR(50);
    DECLARE v_estado_vinc VARCHAR(50);
    DECLARE v_fecha_ingreso_vinc DATE;
    
    -- Variables para las columnas de archivos
    DECLARE v_pdf_incapacidad TEXT;
    DECLARE v_pdf_historia TEXT;
    DECLARE v_pdf_soporte TEXT;

    -- 1. Obtener datos base del registro original
    SELECT 
        `Origen`, `Trabajador2`, `Novedad`, `Usuario`, `Fecha Registro`,
        `PDF Incapacidad`, `PDF Historia Clinica`, `PDF Soporte`
    INTO 
        v_origen, v_trabajador2, v_novedad, v_usuario, v_fecha_reg,
        v_pdf_incapacidad, v_pdf_historia, v_pdf_soporte
    FROM `Dynamic_Registro_Asistencia`
    WHERE `IdRegistro` = p_idRegistro;

    -- 2. Extraer Identificación (antes del **)
    SET v_identificacion = CAST(TRIM(SUBSTRING_INDEX(v_trabajador2, '**', 1)) AS UNSIGNED);

    -- 3. Buscar Regional en Maestro_Operaciones
    SELECT `REGIONAL` INTO v_regional 
    FROM `Maestro_Operaciones` 
    WHERE `OPERACIÓN` = v_origen LIMIT 1;

    -- 4. Buscar Estado y Fecha Ingreso en Maestro_Vinculación
    SELECT `Estado`, `Fecha de Ingreso` 
    INTO v_estado_vinc, v_fecha_ingreso_vinc
    FROM `Maestro_Vinculación` 
    WHERE `Identificación` = v_identificacion LIMIT 1;

    -- --- PROCESAMIENTO DE REGISTROS INDEPENDIENTES ---

    -- CASO A: PDF Incapacidad (Tipo 31)
    IF v_pdf_incapacidad IS NOT NULL AND v_pdf_incapacidad <> '' THEN
        CALL insertar_maestro_doc(p_idRegistro, v_regional, v_origen, v_identificacion, v_estado_vinc, v_fecha_ingreso_vinc, '31', v_pdf_incapacidad, v_fecha_reg, v_usuario, 'SI');
    END IF;

    -- CASO B: PDF Historia Clinica (Tipo 62)
    IF v_pdf_historia IS NOT NULL AND v_pdf_historia <> '' THEN
        CALL insertar_maestro_doc(p_idRegistro, v_regional, v_origen, v_identificacion, v_estado_vinc, v_fecha_ingreso_vinc, '62', v_pdf_historia, v_fecha_reg, v_usuario, NULL);
    END IF;

    -- CASO C: PDF Soporte (Tipo Dinámico)
    IF v_pdf_soporte IS NOT NULL AND v_pdf_soporte <> '' THEN
        SET @tipo_soporte = CASE 
            WHEN v_novedad = 'Licencia de Luto' THEN '37'
            WHEN v_novedad = 'Calamidad' THEN '42'
            WHEN v_novedad IN ('Día de Familia', 'Permiso No Remunerado', 'Permiso Remunerado', 'Licencia No Remunerada') THEN '44'
            WHEN v_novedad IN ('Licencia Maternidad', 'Licencia Paternidad') THEN '64'
            WHEN v_novedad = 'Vacaciones' THEN '63'
            ELSE '41'
        END;
        CALL insertar_maestro_doc(p_idRegistro, v_regional, v_origen, v_identificacion, v_estado_vinc, v_fecha_ingreso_vinc, @tipo_soporte, v_pdf_soporte, v_fecha_reg, v_usuario, 'SI');
    END IF;

END$$

DROP PROCEDURE IF EXISTS `procesar_documentos_desde_asistencia`$$
CREATE PROCEDURE `procesar_documentos_desde_asistencia`(IN p_idAsistencia VARCHAR(50))
BEGIN
    -- Variables para datos comunes
    DECLARE v_origen VARCHAR(50);
    DECLARE v_cedula INT;
    DECLARE v_novedad VARCHAR(50);
    DECLARE v_usuario VARCHAR(50);
    DECLARE v_fecha_reg DATETIME;
    DECLARE v_observaciones VARCHAR(255);
    
    DECLARE v_regional VARCHAR(50);
    DECLARE v_estado_vinc VARCHAR(50);
    DECLARE v_fecha_ingreso_vinc DATE;
    
    -- Variables para archivos
    DECLARE v_arc_incapacidad VARCHAR(150);
    DECLARE v_arc_historia VARCHAR(150);
    DECLARE v_arc_soporte VARCHAR(150);

    -- 1. Obtener datos de la tabla Dynamic_Asistencia
    SELECT 
        `Origen`, `Cédula`, `Novedad`, `Usuario`, `Fecha Registro`, `Observaciones`,
        `Archivo Incapacidad`, `Archivo Historia Clinica`, `Archivo Soporte`
    INTO 
        v_origen, v_cedula, v_novedad, v_usuario, v_fecha_reg, v_observaciones,
        v_arc_incapacidad, v_arc_historia, v_arc_soporte
    FROM `Dynamic_Asistencia`
    WHERE `IdAsistencia` = p_idAsistencia;

    -- 2. Buscar Regional
    SELECT `REGIONAL` INTO v_regional 
    FROM `Maestro_Operaciones` 
    WHERE `OPERACIÓN` = v_origen LIMIT 1;

    -- 3. Buscar Estado y Fecha Ingreso en Vinculación
    SELECT `Estado`, `Fecha de Ingreso` 
    INTO v_estado_vinc, v_fecha_ingreso_vinc
    FROM `Maestro_Vinculación` 
    WHERE `Identificación` = v_cedula LIMIT 1;

    -- --- PROCESAMIENTO DE DOCUMENTOS ---

    -- CASO A: Archivo Incapacidad (Tipo 31)
    IF v_arc_incapacidad IS NOT NULL AND v_arc_incapacidad <> '' THEN
        CALL insertar_maestro_doc(p_idAsistencia, v_regional, v_origen, v_cedula, v_estado_vinc, v_fecha_ingreso_vinc, '31', v_arc_incapacidad, v_fecha_reg, v_usuario, 'SI');
    END IF;

    -- CASO B: Archivo Historia Clinica (Tipo 62)
    IF v_arc_historia IS NOT NULL AND v_arc_historia <> '' THEN
        CALL insertar_maestro_doc(p_idAsistencia, v_regional, v_origen, v_cedula, v_estado_vinc, v_fecha_ingreso_vinc, '62', v_arc_historia, v_fecha_reg, v_usuario, NULL);
    END IF;

    -- CASO C: Archivo Soporte (Tipos condicionales)
    IF v_arc_soporte IS NOT NULL AND v_arc_soporte <> '' THEN
        SET @tipo_doc = CASE 
            WHEN v_novedad = 'Licencia de Luto' THEN '37'
            WHEN v_novedad = 'Calamidad' THEN '42'
            WHEN v_novedad IN ('Día de Familia', 'Permiso No Remunerado', 'Permiso Remunerado', 'Licencia No Remunerada') THEN '44'
            WHEN v_novedad IN ('Licencia Maternidad', 'Licencia Paternidad') THEN '64'
            WHEN v_novedad = 'Vacaciones' THEN '63'
            ELSE '41'
        END;
        CALL insertar_maestro_doc(p_idAsistencia, v_regional, v_origen, v_cedula, v_estado_vinc, v_fecha_ingreso_vinc, @tipo_doc, v_arc_soporte, v_fecha_reg, v_usuario, 'SI');
    END IF;

END$$

DROP PROCEDURE IF EXISTS `insertar_maestro_doc`$$
CREATE PROCEDURE `insertar_maestro_doc`(IN p_idReg VARCHAR(50), IN p_reg VARCHAR(50), IN p_ope VARCHAR(50), IN p_ide INT, IN p_est VARCHAR(50), IN p_fec_ing DATE, IN p_tipo VARCHAR(50), IN p_doc TEXT, IN p_fec_reg DATETIME, IN p_usu VARCHAR(50), IN p_vis VARCHAR(10))
BEGIN
    DECLARE v_prefijo VARCHAR(10);
    
    -- Obtener Prefijo
    SELECT `Prefijo` INTO v_prefijo FROM `Config_Doc_Trabajador` WHERE `Id` = p_tipo LIMIT 1;

    INSERT INTO `Maestro_docTrabajador` (
        `id`, `Validación`, `Regional`, `Operación`, `Identificación`, 
        `Estado`, `Fecha_Ingreso`, `TipoDocumento`, `Prefijo`, `Doc`, 
        `Visualizar`, `FechaRegistro`, `Usuario`
    ) VALUES (
        UUID(), 'PEND', p_reg, p_ope, p_ide, 
        p_est, p_fec_ing, p_tipo, v_prefijo, p_doc, 
        p_vis, p_fec_reg, p_usu
    );
END$$

DROP PROCEDURE IF EXISTS `depurar_asistencia`$$
CREATE PROCEDURE `depurar_asistencia`()
BEGIN
    DELETE t FROM Dynamic_Asistencia t
    JOIN (
      SELECT IdAsistencia,
             ROW_NUMBER() OVER (
               PARTITION BY `Cédula`, `Día`, `Operación a la que Apoya`, `Origen`
               ORDER BY `Fecha Registro` DESC, IdAsistencia DESC
             ) AS rn
      FROM Dynamic_Asistencia
    ) x ON x.IdAsistencia = t.IdAsistencia
    WHERE x.rn > 1;
END$$

DELIMITER ;

-- Evento (solo se deshabilita en la migración; esta es su definición por si se borrara):
-- CREATE EVENT `evt_depurar_asistencia` ON SCHEDULE EVERY 3 HOUR DO CALL Desplegables.depurar_asistencia();
-- Vista reporte_asistencia_30_dias (la reemplaza Nómina › Control de quincena):
CREATE OR REPLACE VIEW `reporte_asistencia_30_dias` AS
with recursive `params` as (select curdate() AS `fecha` union all select (`params`.`fecha` - interval 1 day) AS `fecha` from `params` where (`params`.`fecha` > (curdate() - interval 30 day))), `ops` as (select `mo`.`REGIONAL` AS `Regional`,`mo`.`OPERACIÓN` AS `Operación` from `Desplegables`.`Maestro_Operaciones` `mo` where ((`mo`.`REGIONAL` <> 'INACTIVO') and (`mo`.`OPERACIÓN` <> 'Administracion'))), `activos_diarios` as (select `p`.`fecha` AS `fecha`,`mv`.`Operación` AS `Operación`,`mv`.`Identificación` AS `Identificación` from (`Desplegables`.`Maestro_Vinculación` `mv` join `params` `p`) where ((`mv`.`Estado` = 'Activo') and (`mv`.`Fecha de Ingreso` <= `p`.`fecha`))), `da_activos` as (select `da`.`Día` AS `fecha`,`da`.`Origen` AS `Operación`,`da`.`Cédula` AS `Cedula`,`da`.`Prefijo Novedad` AS `PrefijoNovedad` from (`Desplegables`.`Dynamic_Asistencia` `da` join `activos_diarios` `ad` on(((`da`.`Día` = `ad`.`fecha`) and (`da`.`Origen` = `ad`.`Operación`) and (`da`.`Cédula` = `ad`.`Identificación`)))) where (`da`.`Día` >= (curdate() - interval 30 day))), `metricas_dia` as (select `da_activos`.`fecha` AS `fecha`,`da_activos`.`Operación` AS `Operación`,count(0) AS `Registros_Asistencia`,count(distinct `da_activos`.`Cedula`) AS `Cedulas_Unicas`,count(distinct (case when (`da_activos`.`PrefijoNovedad` = 'SI') then `da_activos`.`Cedula` end)) AS `Asistencia`,count(distinct (case when (`da_activos`.`PrefijoNovedad` <> 'SI') then `da_activos`.`Cedula` end)) AS `Novedad` from `da_activos` group by `da_activos`.`fecha`,`da_activos`.`Operación`), `activos_op_dia` as (select `activos_diarios`.`fecha` AS `fecha`,`activos_diarios`.`Operación` AS `Operación`,count(distinct `activos_diarios`.`Identificación`) AS `Activos` from `activos_diarios` group by `activos_diarios`.`fecha`,`activos_diarios`.`Operación`) select `p`.`fecha` AS `Fecha`,`o`.`Regional` AS `Regional`,`o`.`Operación` AS `Operación`,(case when (coalesce(`aop`.`Activos`,0) = 0) then NULL else (1 - (greatest((coalesce(`aop`.`Activos`,0) - (coalesce(`md`.`Asistencia`,0) + coalesce(`md`.`Novedad`,0))),0) / coalesce(`aop`.`Activos`,0))) end) AS `Avance`,coalesce(`aop`.`Activos`,0) AS `Activos`,coalesce(`md`.`Asistencia`,0) AS `Asistencia`,coalesce(`md`.`Novedad`,0) AS `Novedad`,greatest((coalesce(`aop`.`Activos`,0) - (coalesce(`md`.`Asistencia`,0) + coalesce(`md`.`Novedad`,0))),0) AS `Pendiente Reportar`,coalesce(`md`.`Registros_Asistencia`,0) AS `Registros_Asistencia`,greatest((coalesce(`md`.`Registros_Asistencia`,0) - coalesce(`md`.`Cedulas_Unicas`,0)),0) AS `Duplicados`,concat(month(`p`.`fecha`),'. ',(case month(`p`.`fecha`) when 1 then 'Enero' when 2 then 'Febrero' when 3 then 'Marzo' when 4 then 'Abril' when 5 then 'Mayo' when 6 then 'Junio' when 7 then 'Julio' when 8 then 'Agosto' when 9 then 'Septiembre' when 10 then 'Octubre' when 11 then 'Noviembre' when 12 then 'Diciembre' end),if((dayofmonth(`p`.`fecha`) > 15),' Q2',' Q1')) AS `QUINCENA` from (((`params` `p` join `ops` `o`) left join `activos_op_dia` `aop` on(((`aop`.`fecha` = `p`.`fecha`) and (`aop`.`Operación` = `o`.`Operación`)))) left join `metricas_dia` `md` on(((`md`.`fecha` = `p`.`fecha`) and (`md`.`Operación` = `o`.`Operación`)))) where (coalesce(`aop`.`Activos`,0) > 0) order by `p`.`fecha` desc,`o`.`Regional`,`o`.`Operación`;
