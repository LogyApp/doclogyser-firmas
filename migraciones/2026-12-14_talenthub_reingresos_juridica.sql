-- TalentHub › Reingresos: un aspirante que ya trabajó en Logyser (tiene una vinculación anterior en
-- Maestro_Vinculación) no pasa directo a la Sociodemográfica: Selección lo envía a Jurídica, que lo
-- marca Apto (se contrata con los datos enviados) o No apto. Se puede ejecutar más de una vez.

-- 1. Solicitudes de aval (una fila por envío; el historial queda aunque se anule o se reabra)
CREATE TABLE IF NOT EXISTS Dynamic_Reingresos_Juridica (
  id                     INT AUTO_INCREMENT PRIMARY KEY,
  id_aspirante           CHAR(12)     NOT NULL,
  proceso_numero         INT          NOT NULL DEFAULT 1,
  identificacion         VARCHAR(20)  NOT NULL,
  nombre                 VARCHAR(200) NULL,
  IdRequisicion          INT          NULL,
  regional               VARCHAR(100) NULL,
  operacion              VARCHAR(100) NULL,
  cargo                  VARCHAR(150) NULL,
  fecha_ingreso          DATE         NULL COMMENT 'Fecha de ingreso con la que se contrata (puede cambiarla Jurídica al aprobar)',
  fecha_ingreso_original DATE         NULL COMMENT 'Fecha que indicó Selección, si Jurídica la cambió',
  salario                BIGINT       NULL,
  confirmar_rechazados   TINYINT      NOT NULL DEFAULT 0,
  es_cambio_cargo        TINYINT      NOT NULL DEFAULT 0 COMMENT '1 = la persona seguía activa (cambio de cargo)',
  solicitado_por         VARCHAR(50)  NULL COMMENT 'ID de Maestro_Usuarios de quien envió a Jurídica (responsable de selección)',
  solicitado_nombre      VARCHAR(200) NULL,
  fecha_solicitud        DATETIME     NOT NULL,
  estado                 VARCHAR(20)  NOT NULL DEFAULT 'PENDIENTE' COMMENT 'PENDIENTE, PROCESANDO, APTO, NO APTO, ANULADO, REABIERTO',
  apto                   TINYINT      NULL COMMENT '1 = apto, 0 = no apto',
  fecha_decision         DATETIME     NULL,
  decidido_por           VARCHAR(50)  NULL,
  decidido_nombre        VARCHAR(200) NULL,
  observaciones          TEXT         NULL,
  documento_path         VARCHAR(500) NULL COMMENT 'Adjunto de Jurídica en el bucket de aspirantes (tipo OTROS)',
  id_vinculacion         VARCHAR(50)  NULL COMMENT 'Vinculación creada al aprobar',
  fecha_cierre           DATETIME     NULL COMMENT 'Anulación o reapertura',
  cerrado_por            VARCHAR(50)  NULL,
  motivo_cierre          VARCHAR(500) NULL,
  recordatorios_enviados INT          NOT NULL DEFAULT 0,
  ultimo_recordatorio    DATETIME     NULL,
  KEY idx_reing_aspirante (id_aspirante, proceso_numero),
  KEY idx_reing_estado (estado),
  KEY idx_reing_identificacion (identificacion)
) DEFAULT CHARSET = utf8mb4;

-- 2. Pestaña Reingresos en TalentHub (quién la ve)
INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'talenthub', 'Reingresos', 'Juridica, CoorSelección, Directorth, Sistema', 1, 'Reingresos',
       '/talenthub?tab=Reingresos', 2, '⚖',
       'Aspirantes que ya trabajaron en Logyser y esperan el aval de Jurídica (Apto / No apto) para pasar a la Sociodemográfica.'
 WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'talenthub' AND Seccion = 'Reingresos');

-- 3. Parámetros (talenthub / Reingresos)
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT * FROM (
  SELECT 'talenthub' AS Modulo, 'Reingresos' AS Seccion, 'Habilitar notificaciones de correo en Reingresos' AS Concepto, '' AS Condicion, '1' AS Parametro,
         '1 = se envían los correos de Reingresos (solicitud a Jurídica, decisión, anulación y recordatorios); 0 = no se envían.' AS Descripcion
  UNION ALL SELECT 'talenthub', 'Reingresos', 'Roles que aprueban reingresos', '', 'Juridica, Sistema',
         'Roles que pueden marcar un reingreso como Apto o No apto en la pestaña Reingresos.'
  UNION ALL SELECT 'talenthub', 'Reingresos', 'Aviso de reingreso - Para:', '', 'Juridica',
         'Roles o correos (separados por coma) que reciben la solicitud de aval de un reingreso y los recordatorios.'
  UNION ALL SELECT 'talenthub', 'Reingresos', 'Aviso de reingreso - Copia:', '', 'admin@logyser.com',
         'Roles o correos en copia de todos los correos de Reingresos. Quien envió a Jurídica siempre va en copia.'
  UNION ALL SELECT 'talenthub', 'Reingresos', 'Roles que pueden anular solicitudes de reingreso', '', 'CoorSelección, Sistema',
         'Roles que pueden anular una solicitud pendiente (por ejemplo si el aspirante desiste). Quien la envió también puede anularla.'
  UNION ALL SELECT 'talenthub', 'Reingresos', 'Roles que pueden reabrir un No apto', '', 'Sistema',
         'Roles que pueden reabrir un aspirante marcado No apto por Jurídica: vuelve a En proceso y se puede enviar de nuevo.'
  UNION ALL SELECT 'talenthub', 'Reingresos', 'Días para recordar reingresos pendientes', '', '2',
         'Cada cuántos días se recuerda a Jurídica una solicitud que sigue pendiente. 0 o vacío = sin recordatorios.'
  UNION ALL SELECT 'talenthub', 'Reingresos', 'Pedir aval de Jurídica en cambio de cargo de un activo', '', '0',
         '1 = también pasa por Jurídica quien sigue activo y entra a otro cargo; 0 = solo los reingresos de personas retiradas.'
) p
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros c
                   WHERE c.Modulo = p.Modulo AND c.Seccion = p.Seccion AND c.Concepto = p.Concepto);
