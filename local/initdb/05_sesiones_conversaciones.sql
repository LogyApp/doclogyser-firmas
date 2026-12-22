SET NAMES utf8mb4;
-- Sesiones y conversaciones del asistente IA. SOLO base LOCAL.
-- Los tokens y los identificadores de sesión NUNCA se guardan en claro: solo su hash SHA-256.

-- Enlaces de un solo uso enviados al correo registrado (vencen en 15 minutos).
CREATE TABLE IF NOT EXISTS IA_Enlaces (
  id          BIGINT AUTO_INCREMENT PRIMARY KEY,
  usuario_id  VARCHAR(100) NOT NULL,
  token_hash  CHAR(64)     NOT NULL,
  expira      DATETIME     NOT NULL,
  usado_en    DATETIME     NULL,
  creado      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ia_enlaces_token (token_hash),
  KEY ix_ia_enlaces_usuario (usuario_id, creado)
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- Sesiones del asistente (cookie HttpOnly). Duran 12 horas y se pueden revocar.
CREATE TABLE IF NOT EXISTS IA_Sesiones (
  id          BIGINT AUTO_INCREMENT PRIMARY KEY,
  sesion_hash CHAR(64)     NOT NULL,
  usuario_id  VARCHAR(100) NOT NULL,
  csrf        CHAR(64)     NOT NULL,
  expira      DATETIME     NOT NULL,
  revocada    TINYINT(1)   NOT NULL DEFAULT 0,
  creado      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ia_sesiones_hash (sesion_hash),
  KEY ix_ia_sesiones_usuario (usuario_id)
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS IA_Conversaciones (
  id          BIGINT AUTO_INCREMENT PRIMARY KEY,
  usuario_id  VARCHAR(100) NOT NULL,
  modulo      VARCHAR(50)  NULL,
  titulo      VARCHAR(200) NULL,
  creado      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY ix_ia_conv_usuario (usuario_id, actualizado)
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS IA_Mensajes (
  id               BIGINT AUTO_INCREMENT PRIMARY KEY,
  conversacion_id  BIGINT       NOT NULL,
  usuario_id       VARCHAR(100) NOT NULL,
  rol              ENUM('usuario','asistente') NOT NULL,
  texto            MEDIUMTEXT   NOT NULL,
  fichas_usadas    VARCHAR(1000) NULL,
  tokens_entrada   INT          NULL,
  tokens_salida    INT          NULL,
  calificacion     TINYINT      NULL,          -- 1 = útil, -1 = no útil
  comentario       VARCHAR(500) NULL,
  creado           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_ia_msj_conv (conversacion_id, id),
  KEY ix_ia_msj_usuario_fecha (usuario_id, rol, creado)
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

GRANT SELECT, INSERT, UPDATE ON IA_Enlaces        TO 'ia_registro'@'%';
GRANT SELECT, INSERT, UPDATE ON IA_Sesiones       TO 'ia_registro'@'%';
GRANT SELECT, INSERT, UPDATE ON IA_Conversaciones TO 'ia_registro'@'%';
GRANT SELECT, INSERT, UPDATE ON IA_Mensajes       TO 'ia_registro'@'%';

-- Revisores de fichas por área (IDs de Maestro_Usuarios). El rol Sistema revisa todas.
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT * FROM (
  SELECT 'asistente' AS m, 'Gobierno' AS s, 'Revisores fichas: nomina' AS c, '' AS co, 'prueba.nomina' AS p,
         'IDs de usuarios (separados por coma) que aprueban las fichas de conocimiento de Nómina. El rol Sistema siempre puede.' AS d
  UNION ALL SELECT 'asistente', 'Gobierno', 'Revisores fichas: sst', '', '', 'IDs de usuarios que aprueban las fichas de SST. Vacío = solo el rol Sistema.'
  UNION ALL SELECT 'asistente', 'Gobierno', 'Revisores fichas: talenthub', '', '', 'IDs de usuarios que aprueban las fichas de TalentHub. Vacío = solo el rol Sistema.'
  UNION ALL SELECT 'asistente', 'Gobierno', 'Revisores fichas: facturacion', '', '', 'IDs de usuarios que aprueban las fichas de Facturación. Vacío = solo el rol Sistema.'
  UNION ALL SELECT 'asistente', 'Gobierno', 'Revisores fichas: inventario', '', '', 'IDs de usuarios que aprueban las fichas de Inventario. Vacío = solo el rol Sistema.'
  UNION ALL SELECT 'asistente', 'Gobierno', 'Revisores fichas: contabilidad', '', '', 'IDs de usuarios que aprueban las fichas de Contabilidad. Vacío = solo el rol Sistema.'
  UNION ALL SELECT 'asistente', 'Gobierno', 'Revisores fichas: juridica', '', '', 'IDs de usuarios de Jurídica que aprueban las fichas de normativa. Vacío = solo el rol Sistema.'
  UNION ALL SELECT 'asistente', 'Modelo', 'Modelo Gemini', '', 'gemini-3.5-flash', 'Nombre del modelo de Gemini que usa el asistente. Si se deja vacío se usa gemini-3.5-flash.'
) AS nuevos
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros cp WHERE cp.Modulo = nuevos.m AND cp.Seccion = nuevos.s AND cp.Concepto = nuevos.c);
