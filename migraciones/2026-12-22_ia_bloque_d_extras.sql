-- Bloque D del Agente IA Gemini:
--   1. Tarjetas de confirmación (IA_Gemini_Propuestas) para acciones asistidas con confirmación explícita
--      y auditoría en Auditoria_Cambios.
--   2. Perfil y preferencias visuales por usuario (IA_Gemini_Perfiles: trato, detalle, color del panel).
-- Se puede ejecutar más de una vez de forma segura (idempotente).

-- ── 1. Propuestas pendientes de confirmación explícita del usuario ───────────
CREATE TABLE IF NOT EXISTS IA_Gemini_Propuestas (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  usuario_id      VARCHAR(50)     NOT NULL COMMENT 'Maestro_Usuarios.ID',
  rol             VARCHAR(50)     NOT NULL,
  conversacion_id BIGINT UNSIGNED NULL,
  tipo            VARCHAR(60)     NOT NULL COMMENT 'Ej: registrar_asistencia, registrar_novedad',
  titulo          VARCHAR(200)    NOT NULL,
  resumen         TEXT            NOT NULL,
  payload         JSON            NOT NULL,
  estado          ENUM('PENDIENTE','CONFIRMADA','CANCELADA','ERROR') NOT NULL DEFAULT 'PENDIENTE',
  resultado_msg   VARCHAR(500)    NULL,
  request_id      CHAR(36)        NULL,
  creado_en       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  ejecutado_en    DATETIME(3)     NULL,
  PRIMARY KEY (id),
  KEY ix_ia_prop_usuario (usuario_id, estado, creado_en),
  KEY ix_ia_prop_conv (conversacion_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Propuestas de operación del Agente IA que requieren confirmación explícita del usuario';

-- ── 2. Preferencias y apariencia por usuario ─────────────────────────────────
CREATE TABLE IF NOT EXISTS IA_Gemini_Perfiles (
  usuario_id            VARCHAR(50)  NOT NULL COMMENT 'Maestro_Usuarios.ID',
  trato                 ENUM('usted','tu') NOT NULL DEFAULT 'usted',
  nivel_detalle         ENUM('breve','equilibrado','detallado') NOT NULL DEFAULT 'equilibrado',
  operaciones_frecuentes VARCHAR(300) NULL,
  notas_preferencia     VARCHAR(500) NULL,
  color_panel           VARCHAR(20)  NULL COMMENT 'Color hex #RRGGBB elegido para el panel IA',
  actualizado_en        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (usuario_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Preferencias de comunicación y apariencia del Agente IA por usuario';

-- ── 3. Parámetros configurables del Bloque D (Config_Parametros) ─────────────
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT x.m, x.s, x.c, x.co, x.p, x.d FROM (
  SELECT 'ia' m, 'General' s, 'Habilitar acciones asistidas IA' c, 'Interruptor' co, '1' p,
         'Activa (1) o desactiva (0) las tarjetas de propuesta con confirmación explícita (proponer_*). Nunca ejecuta sin clic en Confirmar. Sin fila: 1.' d
  UNION ALL SELECT 'ia','General','Roles con acciones asistidas IA','Rol','Sistema',
         'Roles que pueden usar herramientas proponer_* con tarjeta de confirmación en el Agente IA. Lista separada por coma. Sin fila: Sistema.'
  UNION ALL SELECT 'ia','General','Habilitar perfil y apariencia IA','Interruptor','1',
         'Activa (1) o desactiva (0) que cada usuario guarde preferencias de trato/detalle y personalice el color de su panel IA. Sin fila: 1.'
) x
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros cp WHERE cp.Modulo = x.m AND cp.Seccion = x.s AND cp.Concepto = x.c
);
