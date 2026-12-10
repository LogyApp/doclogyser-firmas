-- Cloud-Docs › Renovación de documentos: volver a firmar documentos de Selección ("3. Documentos para Firmas")
-- y de SST (Prueba de Consumo, ARO, EVIN, INGE, Compromiso SST, PESV) a trabajadores activos que ya los tienen.
-- El trabajador los firma desde su portal (/seleccion/portal/:id_aspirante). Al firmar, el documento anterior
-- queda en Maestro_docTrabajador con Validación = 'DESACTUALIZADO' (se conserva) y el nuevo entra como PEND.
-- Lógica: src/services/renovacionDocs.js. Solo agrega tablas y filas. Se puede ejecutar más de una vez.

CREATE TABLE IF NOT EXISTS Dynamic_renovacion_docs (
  id_renovacion      CHAR(36)     NOT NULL,
  nombre             VARCHAR(150) NOT NULL COMMENT 'Motivo, ej. Auditoría cliente X',
  docs_seleccion     VARCHAR(500) NULL COMMENT 'Ids de Config_Doc_Trabajador escogidos, separados por coma',
  docs_sst           VARCHAR(100) NULL COMMENT 'Claves SST escogidas: CPC, ARO, EVIN, INGE, CSST, PESV',
  total_trabajadores INT          NOT NULL DEFAULT 0,
  total_documentos   INT          NOT NULL DEFAULT 0,
  usuario            VARCHAR(50)  NULL,
  fecha_creacion     DATETIME     NOT NULL COMMENT 'Hora de Bogotá',
  PRIMARY KEY (id_renovacion),
  KEY idx_ren_fecha (fecha_creacion)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS Dynamic_renovacion_docs_detalle (
  id               INT          NOT NULL AUTO_INCREMENT,
  id_renovacion    CHAR(36)     NOT NULL,
  identificacion   VARCHAR(20)  NOT NULL,
  id_aspirante     CHAR(12)     NULL COMMENT 'Portal del trabajador (Dynamic_hv_aspirante)',
  id_vinculacion   VARCHAR(50)  NULL,
  trabajador       VARCHAR(150) NULL,
  cargo            VARCHAR(100) NULL,
  operacion        VARCHAR(60)  NULL,
  regional         VARCHAR(60)  NULL,
  origen           VARCHAR(10)  NOT NULL COMMENT 'Seleccion o SST',
  documento        VARCHAR(10)  NOT NULL COMMENT 'Id de Config_Doc_Trabajador (Selección) o clave SST',
  tipo_documento   INT          NULL COMMENT 'TipoDocumento en Maestro_docTrabajador',
  nombre_documento VARCHAR(150) NULL,
  id_registro_sst  VARCHAR(50)  NULL COMMENT 'Registro creado en la tabla SST (idprueba, id_aro, id_evin, id_inge, idcsst, id_pesv)',
  doc_anterior     VARCHAR(255) NULL COMMENT 'Documento vigente al crear la renovación',
  estado           VARCHAR(20)  NOT NULL DEFAULT 'Pendiente' COMMENT 'Pendiente, Firmado o Quitado',
  doc_nuevo        VARCHAR(255) NULL COMMENT 'PDF nuevo: con él el anterior ya quedó DESACTUALIZADO',
  fecha_firma      DATETIME     NULL,
  fecha_creacion   DATETIME     NOT NULL COMMENT 'Hora de Bogotá',
  usuario          VARCHAR(50)  NULL,
  PRIMARY KEY (id),
  KEY idx_rend_renovacion (id_renovacion),
  KEY idx_rend_ident_estado (identificacion, estado),
  KEY idx_rend_aspirante (id_aspirante, estado)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- Pestaña en Cloud-Docs: mismo alcance que cada rol ya tiene en el módulo
INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'clouddocs', 'RenovacionDocs', x.rol, x.acceso, 'Renovación de documentos', '/cloud-docs?tab=renovacion', 11, '▤',
       'Volver a firmar documentos de Selección y SST a trabajadores activos. El documento anterior se conserva como DESACTUALIZADO.'
FROM (SELECT 'Sistema, Selección, Archivo, AdmSst, LiderSst' AS rol, 1 AS acceso
      UNION ALL SELECT 'AuxSst', 2
      UNION ALL SELECT 'AnaSst', 6) x
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'clouddocs' AND Seccion = 'RenovacionDocs');

-- Verificación
SELECT Seccion, Rol, Acceso FROM Maestro_Menu WHERE Modulo = 'clouddocs' AND Seccion = 'RenovacionDocs';
SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME LIKE 'Dynamic_renovacion_docs%';
