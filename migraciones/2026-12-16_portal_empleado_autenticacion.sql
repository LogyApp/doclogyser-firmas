-- Portal Empleado (/empleado): autenticación con contraseña y recuperación por correo
-- Fecha: 2026-12-16
-- Código: src/services/authEmpleadoService.js, src/middleware/sesionEmpleado.js, src/routes/empleado.js
-- Se puede ejecutar más de una vez (idempotente).
--
-- Diseño:
--   - NO modifica Maestro_Vinculación ni Maestro_Segmentación.
--   - Si el trabajador existe en Maestro_Usuarios (Auth_Usuarios), comparte la MISMA contraseña
--     del ERP (una sola clave por persona) y puede saltar entre /empleado y /home sin reingresar.
--   - Si el trabajador NO está en Maestro_Usuarios, su clave se guarda en Auth_Empleados
--     (clave inicial = su identificación, con debe_cambiar_clave = 1).

CREATE TABLE IF NOT EXISTS Auth_Empleados (
  identificacion     VARCHAR(30)  NOT NULL COMMENT 'Maestro_Vinculación.Identificación',
  clave_hash         VARCHAR(255) NULL     COMMENT 'Hash scrypt; NULL = primer ingreso con identificacion',
  debe_cambiar_clave TINYINT(1)   NOT NULL DEFAULT 1,
  activo             TINYINT(1)   NOT NULL DEFAULT 1,
  intentos_fallidos  INT          NOT NULL DEFAULT 0,
  bloqueado_hasta    DATETIME     NULL     COMMENT 'Hora de Colombia',
  session_version    INT          NOT NULL DEFAULT 1,
  ultimo_ingreso     DATETIME     NULL     COMMENT 'Hora de Colombia',
  creado_en          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado_en     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (identificacion)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Credenciales del Portal Empleado (/empleado) para trabajadores sin cuenta en Maestro_Usuarios';

CREATE TABLE IF NOT EXISTS Auth_Tokens_Recuperacion_Empleado (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  identificacion VARCHAR(30)     NOT NULL,
  token_hash     CHAR(64)        NOT NULL COMMENT 'SHA-256 hex del token enviado por correo',
  expira_en      DATETIME        NOT NULL COMMENT 'Hora de Colombia',
  usado_en       DATETIME        NULL     COMMENT 'Hora de Colombia',
  creado_ip      VARCHAR(45)     NULL,
  creado_en      DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_auth_emp_token_hash (token_hash),
  KEY ix_auth_emp_token_id (identificacion, creado_en)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Tokens temporales de un solo uso para recuperación de contraseña en /empleado';
