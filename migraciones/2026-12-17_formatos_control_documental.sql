-- Cloud Docs › Formatos: control documental pedido por Calidad.
--   1. Clasificación de cada formato (Calidad, SST, Sistema Integrado).
--   2. Responsables (elaboró, revisó, aprobó) con usuarios del sistema.
--   3. Control de cambios: historial de versiones con el detalle de qué cambió en cada una.
-- Los cambios al documento pasan por un flujo: quien elabora envía el cambio, Calidad lo revisa y
-- Sistema lo aprueba (mientras se crea el rol Gerencia). Solo al aprobarse se aplica en Maestro_Plantillas.
-- Código: src/services/formatosPlantillas.js y src/services/formatosControl.js.
-- Se puede ejecutar más de una vez.

-- ── Bloque 1: clasificación en Maestro_Plantillas ───────────────────────────
SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_Plantillas' AND COLUMN_NAME = 'clasificacion');
SET @sql := IF(@c = 0, 'ALTER TABLE Maestro_Plantillas ADD COLUMN clasificacion VARCHAR(50) NULL COMMENT ''Calidad, SST o Sistema Integrado (Config_Parametros CloudDocs / Formatos)'' AFTER fecha_version', 'SELECT 1');
PREPARE st FROM @sql;
EXECUTE st;
DEALLOCATE PREPARE st;

-- ── Bloque 2: control de cambios (una fila por versión o propuesta de cambio) ─
CREATE TABLE IF NOT EXISTS Formatos_Versiones (
  id                    INT AUTO_INCREMENT PRIMARY KEY,
  id_plantilla          INT          NOT NULL COMMENT 'Maestro_Plantillas.id_plantilla',
  nombre_proceso        VARCHAR(100) NULL,
  origen                VARCHAR(20)  NOT NULL DEFAULT 'Flujo' COMMENT 'Flujo (elaborado en el sistema) o Registro (versión anterior registrada a mano)',
  estado                VARCHAR(20)  NOT NULL COMMENT 'En revisión, En aprobación, Aprobada, Rechazada, Anulada o Registrada',
  version_formato       VARCHAR(10)  NULL COMMENT 'Versión del formato que resulta de este cambio',
  fecha_version         DATE         NULL COMMENT 'Fecha de esa versión (al aprobar, la de aprobación si no se indicó)',
  descripcion_cambio    TEXT         NULL COMMENT 'Qué cambió y por qué (lo escribe quien elabora)',
  detalle_cambios       TEXT         NULL COMMENT 'Detalle automático: campos y textos antes → después',
  version_base          SMALLINT     NULL COMMENT 'Maestro_Plantillas.version cuando se elaboró (para detectar cambios cruzados)',
  valores_propuestos    TEXT         NULL COMMENT 'JSON con código, versión, fecha o estado propuestos',
  contenido_html        LONGTEXT     NULL COMMENT 'Documento propuesto (pendiente) o el que quedó vigente (aprobada)',
  contenido_html_anterior LONGTEXT   NULL COMMENT 'Documento que había antes de aprobar el cambio',
  elaboro_usuario       VARCHAR(100) NULL COMMENT 'Maestro_Usuarios.ID',
  elaboro_nombre        VARCHAR(150) NULL,
  elaboro_fecha         DATETIME     NULL,
  reviso_usuario        VARCHAR(100) NULL,
  reviso_nombre         VARCHAR(150) NULL,
  reviso_fecha          DATETIME     NULL,
  reviso_observacion    VARCHAR(500) NULL,
  aprobo_usuario        VARCHAR(100) NULL,
  aprobo_nombre         VARCHAR(150) NULL,
  aprobo_fecha          DATETIME     NULL,
  aprobo_observacion    VARCHAR(500) NULL,
  rechazo_usuario       VARCHAR(100) NULL,
  rechazo_nombre        VARCHAR(150) NULL,
  rechazo_fecha         DATETIME     NULL,
  rechazo_motivo        VARCHAR(500) NULL,
  rechazo_etapa         VARCHAR(20)  NULL COMMENT 'Revisión, Aprobación o Anulación',
  registrado_por        VARCHAR(100) NULL COMMENT 'Quién creó la fila (Maestro_Usuarios.ID)',
  fecha_registro        DATETIME     NOT NULL DEFAULT (convert_tz(utc_timestamp(), '+00:00', '-05:00')),
  KEY idx_fv_plantilla (id_plantilla, id),
  KEY idx_fv_estado (estado)
);

-- ── Bloque 3: reglas (Config_Parametros CloudDocs / Formatos) ───────────────
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'Formatos', 'Exigir revisión y aprobación de los cambios en formatos', 'Booleano', '1',
       '1 = los cambios al documento, código, versión, fecha o estado de un formato no se aplican al guardar: quedan en revisión, luego en aprobación, y solo al aprobarse llegan a los PDF. 0 = se guardan de una vez (sin flujo).'
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT id FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'Formatos' AND Concepto = 'Exigir revisión y aprobación de los cambios en formatos') ya);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'Formatos', 'Roles que revisan formatos', 'Rol', 'Calidad',
       'Roles que revisan los cambios de formatos enviados (segundo paso del flujo). Pueden pasarlos a aprobación o devolverlos con un motivo. Vacío = nadie revisa y los cambios no avanzan.'
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT id FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'Formatos' AND Concepto = 'Roles que revisan formatos') ya);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'Formatos', 'Roles que aprueban formatos', 'Rol', 'Sistema',
       'Roles que aprueban los cambios de formatos ya revisados (último paso): al aprobar, el cambio se aplica y queda como versión vigente. Hoy Sistema; cambiar a Gerencia cuando exista ese rol. Vacío = nadie aprueba.'
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT id FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'Formatos' AND Concepto = 'Roles que aprueban formatos') ya);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'Formatos', 'Permitir que quien elabora un cambio de formato también lo revise o apruebe', 'Booleano', '1',
       '1 = la misma persona puede elaborar y revisar (o aprobar) un cambio, siempre en pasos separados. 0 = quien elaboró no puede revisarlo ni aprobarlo. Se deja en 1 mientras Calidad tiene una sola persona.'
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT id FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'Formatos' AND Concepto = 'Permitir que quien elabora un cambio de formato también lo revise o apruebe') ya);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'Formatos', 'Clasificaciones de los formatos', 'Lista', 'Calidad, SST, Sistema Integrado',
       'Opciones de Clasificación de un formato en Cloud Docs › Formatos, separadas por coma. Se usan en el filtro y en el campo Clasificación de cada formato.'
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT id FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'Formatos' AND Concepto = 'Clasificaciones de los formatos') ya);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'Formatos', 'Campos de los formatos que se guardan sin aprobación', 'Lista', 'clasificacion, observaciones',
       'Campos que se guardan de una vez aunque se exija revisión y aprobación (datos de catálogo que no cambian el documento): clasificacion, observaciones (descripción). Los demás pasan por el flujo.'
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT id FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'Formatos' AND Concepto = 'Campos de los formatos que se guardan sin aprobación') ya);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'CloudDocs', 'Formatos', 'Habilitar notificaciones de correo en Formatos', 'Booleano', '1',
       '1 = se envía correo a los revisores cuando se envía un cambio, a los aprobadores cuando se revisa y a quien lo elaboró cuando se aprueba o se devuelve. 0 = sin correos.'
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT id FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'Formatos' AND Concepto = 'Habilitar notificaciones de correo en Formatos') ya);

-- Clasificación se suma a los campos editables (solo si aún no está)
UPDATE Config_Parametros
   SET Parametro = CONCAT(Parametro, ', clasificacion')
 WHERE Modulo = 'CloudDocs' AND Seccion = 'Formatos' AND Concepto = 'Campos editables de los formatos'
   AND CONCAT(',', REPLACE(LOWER(Parametro), ' ', ''), ',') NOT LIKE '%,clasificacion,%';

-- "Roles que pueden editar formatos" ahora son los que elaboran cambios
UPDATE Config_Parametros
   SET Descripcion = 'Roles que elaboran cambios en Cloud Docs › Formatos (primer paso del flujo; si no se exige aprobación, guardan directo). Quién ve la pestaña se define en Maestro_Menu (clouddocs / Formatos); un rol que la ve pero no está aquí solo consulta. Vacío = nadie edita.'
 WHERE Modulo = 'CloudDocs' AND Seccion = 'Formatos' AND Concepto = 'Roles que pueden editar formatos';

-- ── Bloque 4: verificación ──────────────────────────────────────────────────
SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_Plantillas' AND COLUMN_NAME = 'clasificacion';
SELECT COUNT(*) AS filas_versiones FROM Formatos_Versiones;
SELECT Concepto, Parametro FROM Config_Parametros WHERE Modulo = 'CloudDocs' AND Seccion = 'Formatos' ORDER BY id;
