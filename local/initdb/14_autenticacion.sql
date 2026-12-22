SET NAMES utf8mb4;
-- Inicio de sesión firmado (Fase 1) en la base LOCAL, para probar Logy como en producción.
-- Copia de migraciones/2026-12-15_autenticacion_sesion.sql (con la intercalación del esquema local,
-- utf8mb4_unicode_ci) + identificación de los usuarios de prueba.
-- Primer ingreso: usuario prueba.lider / clave 1000000006 (luego pide cambiarla).

-- Columnas de Maestro_Usuarios que lee el inicio de sesión y que el esquema local no tenía.
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_Usuarios' AND COLUMN_NAME = 'Area');
SET @sql := IF(@existe = 0, 'ALTER TABLE Maestro_Usuarios ADD COLUMN Area VARCHAR(200) NULL', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Maestro_Usuarios' AND COLUMN_NAME = 'Foto');
SET @sql := IF(@existe = 0, 'ALTER TABLE Maestro_Usuarios ADD COLUMN Foto VARCHAR(500) NULL', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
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

-- Auditoria_Cambios (copia de migraciones/2026-12-02_auditoria_cambios.sql): la usa el cambio de clave.
CREATE TABLE IF NOT EXISTS Auditoria_Cambios (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  fecha           DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT 'Hora de Colombia (la envía la app)',
  fecha_origen    DATETIME(3)     NULL COMMENT 'Hora del dispositivo (offline)',
  usuario_id      VARCHAR(50)     NOT NULL COMMENT 'Maestro_Usuarios.ID',
  usuario_nombre  VARCHAR(120)    NOT NULL,
  rol             VARCHAR(50)     NULL,
  modulo          VARCHAR(30)     NOT NULL COMMENT 'Mismos nombres de Config_Parametros.Modulo',
  seccion         VARCHAR(60)     NULL,
  tabla           VARCHAR(64)     NOT NULL,
  registro_id     VARCHAR(64)     NOT NULL,
  referencia      VARCHAR(120)    NULL COMMENT 'Cedula, recibo, placa...',
  accion          ENUM('CREAR','EDITAR','ELIMINAR') NOT NULL,
  cambios         JSON            NOT NULL COMMENT '{"Columna":{"antes":x,"despues":y}}',
  motivo          VARCHAR(255)    NULL,
  origen          ENUM('APP','OFFLINE','PROCESO','BD') NOT NULL DEFAULT 'APP',
  ip              VARCHAR(45)     NULL,
  request_id      CHAR(36)        NULL,
  PRIMARY KEY (id),
  KEY ix_modulo_fecha  (modulo, fecha),
  KEY ix_registro      (tabla, registro_id, fecha),
  KEY ix_usuario_fecha (usuario_id, fecha),
  KEY ix_referencia    (referencia)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Auditoria de cambios del ERP (reemplaza Dynamic_Logueo_*)';

-- ── Usuarios de prueba (datos ficticios): la clave inicial es su "identificación" ──
UPDATE Auth_Usuarios SET identificacion = '1000000006' WHERE usuario_id = 'prueba.lider'  AND identificacion IS NULL;
UPDATE Auth_Usuarios SET identificacion = '1000000007' WHERE usuario_id = 'prueba.lider2' AND identificacion IS NULL;
