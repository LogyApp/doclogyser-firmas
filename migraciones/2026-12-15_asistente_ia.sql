SET NAMES utf8mb4;
-- Asistente IA (solo lectura, solo para líderes de operación).
-- Crea ÚNICAMENTE tablas nuevas IA_* y filas nuevas de Config_Parametros (Modulo = 'asistente').
-- No modifica ninguna tabla, usuario, rol ni fila existente de la plataforma.
-- Se puede ejecutar más de una vez (CREATE TABLE IF NOT EXISTS / INSERT ... WHERE NOT EXISTS).
-- Los usuarios de MySQL del asistente (ia_lectura, ia_registro) NO se crean aquí: los crea un
-- administrador de Cloud SQL (ver docs/asistente-ia/PRODUCCION.md).

-- ── Tablas propias del asistente ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS IA_Fichas (
  id                INT AUTO_INCREMENT PRIMARY KEY,
  clave             VARCHAR(150)  NOT NULL,
  modulo            VARCHAR(50)   NOT NULL,
  seccion           VARCHAR(100)  NULL,
  ruta              VARCHAR(300)  NULL,
  tipo              ENUM('modulo','pantalla','proceso','estado','error','regla','normativa') NOT NULL,
  titulo            VARCHAR(200)  NOT NULL,
  contenido         MEDIUMTEXT    NOT NULL,
  fuente            VARCHAR(1000) NULL,
  estado            ENUM('borrador','aprobada','retirada') NOT NULL DEFAULT 'borrador',
  version           INT           NOT NULL DEFAULT 1,
  hash_contenido    CHAR(64)      NOT NULL,
  revisor_area      VARCHAR(50)   NULL,
  aprobada_por      VARCHAR(100)  NULL,
  fecha_aprobacion  DATETIME      NULL,
  creado            DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado       DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ia_fichas_clave (clave),
  KEY ix_ia_fichas_modulo (modulo, seccion, estado),
  FULLTEXT KEY ft_ia_fichas (titulo, contenido)
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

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
  texto_modelo     MEDIUMTEXT   NULL,
  alias            JSON         NULL,
  fichas_usadas    VARCHAR(1000) NULL,
  tokens_entrada   INT          NULL,
  tokens_salida    INT          NULL,
  calificacion     TINYINT      NULL,
  comentario       VARCHAR(500) NULL,
  creado           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_ia_msj_conv (conversacion_id, id),
  KEY ix_ia_msj_usuario_fecha (usuario_id, rol, creado)
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS IA_Bitacora (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  usuario_id VARCHAR(100) NOT NULL,
  rol VARCHAR(100),
  conversacion_id BIGINT NULL,
  herramienta VARCHAR(80) NOT NULL,
  argumentos JSON NULL,
  resultado ENUM('ok', 'error', 'denegado') NOT NULL,
  personas INT NULL,
  salud TINYINT(1) NOT NULL DEFAULT 0,
  creado DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_usuario_fecha (usuario_id, creado),
  KEY idx_creado (creado)
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS IA_Alertas (
  clave VARCHAR(60) PRIMARY KEY,
  creado DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- ── Configuración (Config_Parametros, Modulo = 'asistente') ─────────────────────────────
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT * FROM (
  SELECT 'asistente' AS m, 'Gobierno' AS s, 'Asistente habilitado' AS c, '' AS co, 'SI' AS p,
         'Enciende o apaga todo el asistente IA. Además, el servicio necesita la variable ASISTENTE_IA_HABILITADO=true. Si se deja vacío, el asistente queda apagado.' AS d
  UNION ALL SELECT 'asistente', 'Gobierno', 'Consultas de datos habilitadas', '', 'SI',
         'SI: el asistente consulta datos de las operaciones del líder (asistencia, novedades, personal activo, resumen de facturación), siempre de solo lectura. NO: solo explica cómo usar la plataforma.'
  UNION ALL SELECT 'asistente', 'Acceso', 'Roles con acceso al asistente', '', 'Lider, Lider 1, Lider 2, Lider 3',
         'Roles que pueden usar el chat del asistente IA (separados por coma). Solo los líderes de operación. Vacío: nadie usa el chat.'
  UNION ALL SELECT 'asistente', 'Acceso', 'Usuarios piloto', '', '',
         'Opcional. IDs de Maestro_Usuarios (separados por coma) para un piloto: si tiene usuarios, solo ellos (y solo si su rol está en "Roles con acceso al asistente") usan el chat. Vacío: todos los líderes.'
  UNION ALL SELECT 'asistente', 'Acceso', 'Verificación por correo', '', 'NO',
         'SI: el asistente se activa con un enlace que llega al correo registrado del usuario. NO: el líder entra directo desde la plataforma con su usuario, sin correo. Si se deja vacío o no existe, se pide el correo.'
  UNION ALL SELECT 'asistente', 'Datos', 'Habilitar salud', '', 'NO',
         'Permite que el asistente muestre a los líderes el tipo, las fechas y el diagnóstico de las incapacidades. Requiere además el usuario de MySQL ia_salud. Debe seguir en NO hasta la aprobación de Jurídica (Ley 1581).'
  UNION ALL SELECT 'asistente', 'Limites', 'Mensajes por dia', '', '60', 'Máximo de mensajes al asistente por usuario al día. Si se deja vacío se usa 60.'
  UNION ALL SELECT 'asistente', 'Limites', 'Filas por consulta', '', '50', 'Máximo de registros que devuelve una consulta del asistente. Si se deja vacío se usa 50.'
  UNION ALL SELECT 'asistente', 'Limites', 'Tope mensual USD', '', '100', 'Gasto máximo mensual en la API de Gemini. Al 80 % avisa al rol Sistema y al 100 % pausa el asistente. Si se deja vacío se usa 100.'
  UNION ALL SELECT 'asistente', 'Limites', 'Precio USD por millón de tokens de entrada', '', '0.30',
         'Precio del modelo para calcular el gasto mensual (tokens de la pregunta y las fichas). Verificar el precio vigente del modelo configurado. Vacío: 0.30.'
  UNION ALL SELECT 'asistente', 'Limites', 'Precio USD por millón de tokens de salida', '', '2.50',
         'Precio del modelo para calcular el gasto mensual (tokens de la respuesta). Verificar el precio vigente del modelo configurado. Vacío: 2.50.'
  UNION ALL SELECT 'asistente', 'Gobierno', 'Alerta de gasto - Para:', '', 'Sistema',
         'Roles (separados por coma) que reciben el correo cuando el gasto del asistente llega al 80 % y al 100 % del tope. Vacío: Sistema.'
  UNION ALL SELECT 'asistente', 'Retencion', 'Días de conservación de conversaciones', '', '90',
         'Las conversaciones del asistente se borran solas después de estos días (Ley 1581). Vacío: 90.'
  UNION ALL SELECT 'asistente', 'Retencion', 'Meses de conservación de la bitácora', '', '12',
         'La bitácora de consultas del asistente (quién consultó qué) se borra sola después de estos meses. Vacío: 12.'
  UNION ALL SELECT 'asistente', 'Modelo', 'Modelo Gemini', '', 'gemini-3.5-flash',
         'Nombre del modelo de Gemini que usa el asistente. Si se deja vacío se usa gemini-3.5-flash.'
  UNION ALL SELECT 'asistente', 'Gobierno', 'Revisores fichas: nomina', '', '', 'IDs de usuarios que aprueban las fichas de conocimiento de Nómina. Vacío = solo el rol Sistema.'
  UNION ALL SELECT 'asistente', 'Gobierno', 'Revisores fichas: sst', '', '', 'IDs de usuarios que aprueban las fichas de SST. Vacío = solo el rol Sistema.'
  UNION ALL SELECT 'asistente', 'Gobierno', 'Revisores fichas: talenthub', '', '', 'IDs de usuarios que aprueban las fichas de TalentHub. Vacío = solo el rol Sistema.'
  UNION ALL SELECT 'asistente', 'Gobierno', 'Revisores fichas: facturacion', '', '', 'IDs de usuarios que aprueban las fichas de Facturación. Vacío = solo el rol Sistema.'
  UNION ALL SELECT 'asistente', 'Gobierno', 'Revisores fichas: inventario', '', '', 'IDs de usuarios que aprueban las fichas de Inventario. Vacío = solo el rol Sistema.'
  UNION ALL SELECT 'asistente', 'Gobierno', 'Revisores fichas: contabilidad', '', '', 'IDs de usuarios que aprueban las fichas de Contabilidad. Vacío = solo el rol Sistema.'
  UNION ALL SELECT 'asistente', 'Gobierno', 'Revisores fichas: juridica', '', '', 'IDs de usuarios de Jurídica que aprueban las fichas de normativa. Vacío = solo el rol Sistema.'
) AS nuevos
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros cp
                  WHERE cp.Modulo = nuevos.m AND cp.Seccion = nuevos.s AND cp.Concepto = nuevos.c);
