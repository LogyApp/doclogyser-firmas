-- Entrega 2: Tabla de fragmentos indexados (RAG) para documentos normativos y PDFs corporativos
-- (RIT 2026, Manual de Convivencia MCL 2026, Políticas) en Cloud Storage.
-- Se puede ejecutar más de una vez de forma segura (idempotente).

CREATE TABLE IF NOT EXISTS IA_Gemini_Documentos_Chunks (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  doc_clave      VARCHAR(100)    NOT NULL COMMENT 'Ej: reglamento-interno, manual-convivencia',
  titulo         VARCHAR(200)    NOT NULL,
  codigo         VARCHAR(60)     NULL,
  categoria      VARCHAR(80)     NOT NULL DEFAULT 'Normativa',
  url            VARCHAR(500)    NULL,
  bloque_num     INT UNSIGNED    NOT NULL DEFAULT 1,
  contenido      MEDIUMTEXT      NOT NULL,
  hash_fuente    CHAR(64)        NULL,
  actualizado_en DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_ia_rag_doc_bloque (doc_clave, bloque_num),
  KEY ix_ia_rag_clave (doc_clave),
  FULLTEXT KEY ft_ia_rag_contenido (titulo, contenido)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Fragmentos indexados (RAG) de reglamentos, manuales y políticas corporativas para LIA';

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'ia', 'General', 'Habilitar RAG documentos corporativos', 'Interruptor', '1',
       'Activa (1) o desactiva (0) la búsqueda de LIA sobre reglamentos y PDFs corporativos indexados en IA_Gemini_Documentos_Chunks. Sin fila: 1.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
  WHERE Modulo = 'ia' AND Seccion = 'General' AND Concepto = 'Habilitar RAG documentos corporativos'
);
