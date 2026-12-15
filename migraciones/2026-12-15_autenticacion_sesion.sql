-- Autenticación con sesión firmada (Fase 1)
-- Fecha: 2026-12-15
-- Código: src/services/authService.js, src/middleware/sesion.js, src/routes/auth.js
-- Se puede ejecutar más de una vez (idempotente).
--
-- Diseño:
--   - NO modifica Maestro_Usuarios (así AppSheet sigue funcionando sin cambios de esquema).
--   - Auth_Usuarios es una tabla satélite 1-a-1 ligada a Maestro_Usuarios.ID.
--   - Contraseña inicial = identificación (cédula en Colaborador; NIT 900318733 para Sistema),
--     con debe_cambiar_clave = 1 para obligar a definir una clave nueva al primer ingreso.
--   - Auth_Tokens_Recuperacion guarda solo el SHA-256 del token temporal de recuperación.

-- ── 1. Tabla Auth_Usuarios ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS Auth_Usuarios (
  usuario_id         VARCHAR(50)  NOT NULL COMMENT 'Maestro_Usuarios.ID',
  identificacion     VARCHAR(30)  NULL     COMMENT 'Cédula extraída de Maestro_Usuarios.Colaborador (o NIT para Sistema)',
  clave_hash         VARCHAR(255) NULL     COMMENT 'Hash scrypt (scrypt$salt$hash); NULL = primer ingreso con identificacion',
  debe_cambiar_clave TINYINT(1)   NOT NULL DEFAULT 1 COMMENT '1 = obliga a cambiar clave tras iniciar sesión',
  activo             TINYINT(1)   NOT NULL DEFAULT 1 COMMENT '1 = puede iniciar sesión, 0 = bloqueado administrativamente',
  intentos_fallidos  INT          NOT NULL DEFAULT 0,
  bloqueado_hasta    DATETIME     NULL     COMMENT 'Hora de Colombia hasta la que queda bloqueado por intentos fallidos',
  session_version    INT          NOT NULL DEFAULT 1 COMMENT 'Se incrementa al cambiar clave o revocar sesiones',
  ultimo_ingreso     DATETIME     NULL     COMMENT 'Hora de Colombia',
  creado_en          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado_en     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (usuario_id),
  UNIQUE KEY uq_auth_identificacion (identificacion)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Credenciales y control de sesión del ERP (satélite 1-a-1 de Maestro_Usuarios)';

-- ── 2. Tabla Auth_Tokens_Recuperacion ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS Auth_Tokens_Recuperacion (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  usuario_id VARCHAR(50)     NOT NULL COMMENT 'Maestro_Usuarios.ID',
  token_hash CHAR(64)        NOT NULL COMMENT 'SHA-256 hex del token enviado por correo',
  expira_en  DATETIME        NOT NULL COMMENT 'Hora de Colombia',
  usado_en   DATETIME        NULL     COMMENT 'Hora de Colombia en que se usó',
  creado_ip  VARCHAR(45)     NULL,
  creado_en  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_auth_token_hash (token_hash),
  KEY ix_auth_token_usuario (usuario_id, creado_en)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Tokens temporales de un solo uso para recuperación de contraseña por correo';

-- ── 3. Precarga inicial desde Maestro_Usuarios (idempotente) ──────────────────
INSERT IGNORE INTO Auth_Usuarios (usuario_id, identificacion, clave_hash, debe_cambiar_clave, activo)
SELECT
  mu.ID,
  CASE
    WHEN mu.ID = 'Sistema' THEN '900318733'
    WHEN TRIM(COALESCE(mu.Colaborador, '')) REGEXP '^[0-9]{5,15}[[:space:]]*\\*\\*'
      THEN REGEXP_SUBSTR(TRIM(mu.Colaborador), '^[0-9]{5,15}')
    ELSE NULL
  END AS identificacion,
  NULL AS clave_hash,
  1 AS debe_cambiar_clave,
  1 AS activo
FROM Maestro_Usuarios mu;

-- ── 4. Parámetros en Config_Parametros (configuracion / Autenticacion) ────────
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT x.m, x.s, x.c, x.co, x.p, x.d FROM (
  SELECT 'configuracion' m, 'Autenticacion' s, 'Duración de sesión (horas)' c, 'Número' co, '12' p,
         'Horas que dura activa la cookie firmada de sesión antes de pedir login de nuevo. Mínimo 1, máximo 168. Vacío: 12.' d
  UNION ALL SELECT 'configuracion', 'Autenticacion', 'Intentos fallidos antes de bloqueo', 'Número', '5',
         'Cantidad de contraseñas incorrectas seguidas antes de bloquear temporalmente el ingreso de esa cuenta. Mínimo 3. Vacío: 5.'
  UNION ALL SELECT 'configuracion', 'Autenticacion', 'Minutos de bloqueo por intentos fallidos', 'Número', '15',
         'Minutos que permanece bloqueado el inicio de sesión de una cuenta tras superar los intentos fallidos. Mínimo 1. Vacío: 15.'
  UNION ALL SELECT 'configuracion', 'Autenticacion', 'Minutos de vigencia del enlace de recuperación', 'Número', '30',
         'Minutos que dura válido el enlace enviado por correo para restablecer contraseña. Mínimo 5, máximo 120. Vacío: 30.'
  UNION ALL SELECT 'configuracion', 'Autenticacion', 'Habilitar notificaciones de correo en Autenticación', 'Booleano', '1',
         '1: envía correos de recuperación de contraseña cuando el usuario tiene Email registrado. 0: desactiva el envío de correos de recuperación. Vacío: 1.'
) x
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros cp WHERE cp.Modulo = x.m AND cp.Seccion = x.s AND cp.Concepto = x.c
);
