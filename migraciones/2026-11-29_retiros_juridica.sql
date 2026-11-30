-- ════════════════════════════════════════════════════════════════════════════
-- Retiro marcado por Jurídica desde LogySign (TCR, TCRP, TCRPOL) + Paz y Salvo
-- Ejecutado en producción el 2026-11-29 (con autorización de William).
-- Se puede ejecutar de nuevo: las columnas se agregan solo si no existen y los
-- INSERT usan WHERE NOT EXISTS.
-- ════════════════════════════════════════════════════════════════════════════

-- Agrega una columna solo si no existe (MySQL 8 no tiene ADD COLUMN IF NOT EXISTS)
DROP PROCEDURE IF EXISTS tmp_agregar_columna;
DELIMITER //
CREATE PROCEDURE tmp_agregar_columna(IN tabla VARCHAR(64), IN columna VARCHAR(64), IN definicion TEXT)
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tabla AND COLUMN_NAME = columna) THEN
    SET @sql = CONCAT('ALTER TABLE `', tabla, '` ADD COLUMN `', columna, '` ', definicion);
    PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
  END IF;
END //
DELIMITER ;

-- 1. Config_condicion_retiros: qué motivos marca Jurídica y con qué documento
CALL tmp_agregar_columna('Config_condicion_retiros', 'GestionaJuridica', "TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1 = lo marca Juridica desde LogySign; se oculta en Gestión de Retiro de la operación' AFTER TienePZ");
CALL tmp_agregar_columna('Config_condicion_retiros', 'PrefijoJuridica', "VARCHAR(20) NULL COMMENT 'Documento de LogySign que genera este motivo' AFTER GestionaJuridica");
CALL tmp_agregar_columna('Config_condicion_retiros', 'OpcionJuridica', "VARCHAR(60) NULL COMMENT 'Texto del selector Tipo de terminación (solo TCR)' AFTER PrefijoJuridica");

INSERT INTO Config_condicion_retiros (Motivo, TerminaProceso, RequiereTipoRenuncia, TieneTCR, TieneTCRP, ObservacionTCR, TieneED, TieneAR, TienePZ, FechaCreacion)
SELECT 'Terminación Obra o Labor', 0, 0, 1, NULL, 'Terminación Obra o Labor', 0, 0, 1, NOW()
WHERE NOT EXISTS (SELECT 1 FROM Config_condicion_retiros WHERE Motivo = 'Terminación Obra o Labor');

UPDATE Config_condicion_retiros SET GestionaJuridica = 1, PrefijoJuridica = 'TCR', OpcionJuridica = 'Con justa causa'                     WHERE Motivo = 'Terminación con Justa Causa';
UPDATE Config_condicion_retiros SET GestionaJuridica = 1, PrefijoJuridica = 'TCR', OpcionJuridica = 'Sin justa causa (con indemnización)' WHERE Motivo = 'Terminación Sin Justa Causa';
UPDATE Config_condicion_retiros SET GestionaJuridica = 1, PrefijoJuridica = 'TCR', OpcionJuridica = 'Vencimiento del término'             WHERE Motivo = 'Terminación del contrato';
UPDATE Config_condicion_retiros SET GestionaJuridica = 1, PrefijoJuridica = 'TCR', OpcionJuridica = 'Mutuo acuerdo'                       WHERE Motivo = 'Mutuo Acuerdo';
UPDATE Config_condicion_retiros SET GestionaJuridica = 1, PrefijoJuridica = 'TCR', OpcionJuridica = 'Pensión'                             WHERE Motivo = 'Terminación por Pensión';
UPDATE Config_condicion_retiros SET GestionaJuridica = 1, PrefijoJuridica = 'TCRP', OpcionJuridica = NULL                                 WHERE Motivo = 'Terminación en Periodo de Prueba';
UPDATE Config_condicion_retiros SET GestionaJuridica = 1, PrefijoJuridica = 'TCRPOL', OpcionJuridica = NULL                               WHERE Motivo = 'Terminación Obra o Labor';

-- 2. Dynamic_Logysign: lo que confirma Jurídica al enviar el documento
CALL tmp_agregar_columna('Dynamic_Logysign', 'id_condicion_retiro', "INT NULL COMMENT 'Motivo de retiro elegido por Juridica (Config_condicion_retiros.id)' AFTER causa");
CALL tmp_agregar_columna('Dynamic_Logysign', 'fecha_retiro', "DATE NULL COMMENT 'Fecha de retiro confirmada por Juridica' AFTER id_condicion_retiro");
CALL tmp_agregar_columna('Dynamic_Logysign', 'retiro_confirmado_por', "VARCHAR(100) NULL AFTER fecha_retiro");
CALL tmp_agregar_columna('Dynamic_Logysign', 'retiro_confirmado_en', "DATETIME NULL AFTER retiro_confirmado_por");
CALL tmp_agregar_columna('Dynamic_Logysign', 'retiro_aplicado_en', "DATETIME NULL COMMENT 'Cuándo se pasó a Retirado en Vinculación; NULL con fecha futura = retiro programado' AFTER retiro_confirmado_en");
-- Llave hacia el motivo (creada el 2026-11-29): fk_logysign_condicion_retiro
--   ALTER TABLE Dynamic_Logysign ADD CONSTRAINT fk_logysign_condicion_retiro FOREIGN KEY (id_condicion_retiro)
--     REFERENCES Config_condicion_retiros (id) ON UPDATE CASCADE ON DELETE RESTRICT;

-- 3. Maestro_Vinculación: trazabilidad del retiro
CALL tmp_agregar_columna('Maestro_Vinculación', 'Origen Retiro', "VARCHAR(20) NULL COMMENT 'Juridica u Operacion' AFTER `Motivo del Retiro`");
CALL tmp_agregar_columna('Maestro_Vinculación', 'Id Logysign Retiro', "VARCHAR(36) NULL COMMENT 'Documento de LogySign que originó el retiro' AFTER `Origen Retiro`");

DROP PROCEDURE IF EXISTS tmp_agregar_columna;

-- 4. Config_Parametros
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'LogySign', 'Roles que pueden confirmar la Fecha de Retiro', 'Rol', 'Juridica, Sistema',
       'Al enviar un documento de terminación (TCR, TCRP, TCRPOL), estos roles confirman la Fecha de Retiro y el motivo: se guardan en Maestro_Vinculación y se pasa a Retirado (o queda programado si la fecha es futura).'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'LogySign' AND Concepto = 'Roles que pueden confirmar la Fecha de Retiro');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'LogySign', 'Días de periodo de prueba (advertencia en TCRP)', 'Numero', '60',
       'Si la Fecha de Retiro supera estos días desde la Fecha de Ingreso, se muestra una advertencia pero se permite continuar.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'LogySign' AND Concepto = 'Días de periodo de prueba (advertencia en TCRP)');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'nomina', 'Retiros', 'Paz y Salvo - Cargos de varias áreas', 'Cargo',
       'COORDINADOR LOGISTICO, AUXILIAR ADMINISTRATIVO DE OPERACIÓN, AUXILIAR ADMINISTRATIVO REGIONAL, ANALISTA DE NOMINA, ASISTENTE CONTABLE, COORDINADOR REGIONAL, ANALISTA DE FACTURACIÓN, ANALISTA DE TESORERIA, ANALISTA Y CONTROL DE DATOS, AUDITORA DE RECAUDO, AUXILIAR DE ARCHIVO, AUXILIAR FACTURACION, CONTADOR, COORDINADOR DE CALIDAD, COORDINADOR DE NOMINA, COORDINADOR DE SELECCIÓN, DIRECTOR DE CALIDAD, DIRECTOR SST, DIRECTOR TALENTO HUMANO, JEFE DE CUENTAS, JEFE DE FACTURACION, JEFE DE TECNOLOGIA, RECEPCIONISTA, SUBGERENTE DE OPERACIONES, ANALISTA DE SST, AUXILIAR SST',
       'Cargos con Paz y Salvo de nivel alto: firman Tecnología, Facturación, Contabilidad, Cuentas y Nómina, y se avisa a todas las áreas al generar los documentos, sin esperar los artículos. Los demás cargos solo firman con Nómina.'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'nomina' AND Seccion = 'Retiros' AND Concepto = 'Paz y Salvo - Cargos de varias áreas');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'nomina', 'Retiros', 'Paz y Salvo - Cargos de varias áreas con SST', 'Cargo', 'ANALISTA DE SST, AUXILIAR SST',
       'De los cargos de varias áreas, los que firman solo con Tecnología, SST y Nómina. Deben estar también en "Paz y Salvo - Cargos de varias áreas".'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'nomina' AND Seccion = 'Retiros' AND Concepto = 'Paz y Salvo - Cargos de varias áreas con SST');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'nomina', 'Retiros', 'Paz y Salvo - Cargos de varias áreas con Gerencia de Operaciones', 'Cargo', 'COORDINADOR LOGISTICO, COORDINADOR REGIONAL',
       'De los cargos de varias áreas, los que además firman con Gerencia de Operaciones. Deben estar también en "Paz y Salvo - Cargos de varias áreas".'
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'nomina' AND Seccion = 'Retiros' AND Concepto = 'Paz y Salvo - Cargos de varias áreas con Gerencia de Operaciones');

-- 5. Limpieza de datos (2026-11-29): los retiros con documento TCRPOL y los de contrato de Obra
--    labor que tenían "Terminación del contrato" pasaron a "Terminación Obra o Labor" (46 registros).
