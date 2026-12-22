-- Agente de IA basado en Gemini (Vertex AI en GCP, región us-east1) adaptado a los roles del ERP.
-- Piloto inicial: habilitado en Maestro_Menu únicamente para el rol Sistema.
-- Código: src/services/iaConfig.js, src/services/geminiClient.js, src/services/iaPermisos.js,
--         src/services/iaAgentService.js, src/services/iaTools/*, src/routes/ia.js,
--         src/views/ia/index.html, public/js/ia-chat.js.
-- Se puede ejecutar más de una vez de forma segura (idempotente).

-- ── 1. Conversaciones del agente IA Gemini ───────────────────────────────────
CREATE TABLE IF NOT EXISTS IA_Gemini_Conversaciones (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  usuario_id      VARCHAR(50)     NOT NULL COMMENT 'Maestro_Usuarios.ID',
  usuario_nombre  VARCHAR(120)    NOT NULL,
  rol             VARCHAR(50)     NOT NULL,
  modulo_origen   VARCHAR(50)     NOT NULL DEFAULT 'ia' COMMENT 'Módulo desde el que se abrió la conversación',
  titulo          VARCHAR(200)    NOT NULL DEFAULT 'Nueva conversación',
  estado          ENUM('ACTIVA','ARCHIVADA') NOT NULL DEFAULT 'ACTIVA',
  creado_en       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT 'Hora de Colombia',
  actualizado_en  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_ia_gconv_usuario (usuario_id, estado, actualizado_en),
  KEY ix_ia_gconv_actualizado (actualizado_en)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Conversaciones del agente de IA Gemini por usuario y rol';

-- ── 2. Mensajes de cada conversación ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS IA_Gemini_Mensajes (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  conversacion_id     BIGINT UNSIGNED NOT NULL,
  emisor              ENUM('USUARIO','ASISTENTE','SISTEMA') NOT NULL,
  contenido           MEDIUMTEXT      NOT NULL,
  herramientas_usadas JSON            NULL COMMENT 'Lista de herramientas invocadas en el turno (sin datos sensibles)',
  modelo              VARCHAR(80)     NULL,
  tokens_entrada      INT UNSIGNED    NOT NULL DEFAULT 0,
  tokens_salida       INT UNSIGNED    NOT NULL DEFAULT 0,
  costo_estimado_usd  DECIMAL(10,6)   NOT NULL DEFAULT 0.000000,
  latencia_ms         INT UNSIGNED    NOT NULL DEFAULT 0,
  request_id          CHAR(36)        NULL,
  creado_en           DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT 'Hora de Colombia',
  PRIMARY KEY (id),
  KEY ix_ia_gmsg_conv (conversacion_id, id),
  KEY ix_ia_gmsg_request (request_id),
  CONSTRAINT fk_ia_gmsg_conv FOREIGN KEY (conversacion_id) REFERENCES IA_Gemini_Conversaciones(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Historial de mensajes del agente de IA Gemini';

-- ── 3. Bitácora inmutable de uso, auditoría y costos del agente IA ───────────
CREATE TABLE IF NOT EXISTS IA_Auditoria_Uso (
  id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  fecha                  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT 'Hora de Colombia',
  usuario_id             VARCHAR(50)     NOT NULL,
  usuario_nombre         VARCHAR(120)    NOT NULL,
  rol                    VARCHAR(50)     NOT NULL,
  regional               VARCHAR(80)     NULL,
  operacion              VARCHAR(120)    NULL,
  modulo_contexto        VARCHAR(50)     NULL,
  conversacion_id        BIGINT UNSIGNED NULL,
  modelo                 VARCHAR(80)     NULL,
  herramientas_invocadas JSON            NULL,
  tokens_entrada         INT UNSIGNED    NOT NULL DEFAULT 0,
  tokens_salida          INT UNSIGNED    NOT NULL DEFAULT 0,
  costo_estimado_usd     DECIMAL(10,6)   NOT NULL DEFAULT 0.000000,
  latencia_ms            INT UNSIGNED    NOT NULL DEFAULT 0,
  estado                 ENUM('OK','BLOQUEADO','CUOTA_EXCEDIDA','ERROR') NOT NULL DEFAULT 'OK',
  detalle_estado         VARCHAR(255)    NULL,
  ip                     VARCHAR(45)     NULL,
  request_id             CHAR(36)        NULL,
  PRIMARY KEY (id),
  KEY ix_ia_aud_fecha (fecha),
  KEY ix_ia_aud_usuario_fecha (usuario_id, fecha),
  KEY ix_ia_aud_rol_fecha (rol, fecha),
  KEY ix_ia_aud_estado (estado, fecha)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Auditoría inmutable de consultas, herramientas usadas y costos del agente IA';

-- ── 4. Parámetros configurables del Agente IA (Config_Parametros) ────────────
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT x.m, x.s, x.c, x.co, x.p, x.d FROM (
  SELECT 'ia' m, 'General' s, 'Habilitar agente IA' c, 'Interruptor' co, '1' p,
         'Activa (1) o desactiva (0) el servicio del agente IA Gemini en todo el ERP. Sin fila: activo (1).' d
  UNION ALL SELECT 'ia','General','Región Vertex AI','Texto','global',
         'Región/endpoint de Google Cloud Vertex AI donde se invoca Gemini (los modelos Gemini 3 usan el endpoint global). Sin fila: global.'
  UNION ALL SELECT 'ia','General','Modelo por defecto','Texto','gemini-3-flash-preview',
         'Modelo Gemini usado por defecto para consultas rápidas y económicas del ERP. Sin fila: gemini-3-flash-preview.'
  UNION ALL SELECT 'ia','General','Modelo avanzado','Texto','gemini-3.1-pro-preview',
         'Modelo Gemini de mayor capacidad disponible solo para roles autorizados. Sin fila: gemini-3.1-pro-preview.'
  UNION ALL SELECT 'ia','General','Roles con modelo avanzado','Rol','Sistema',
         'Roles que pueden seleccionar o usar el modelo avanzado de Gemini. Lista separada por coma. Sin fila: solo Sistema.'
  UNION ALL SELECT 'ia','General','Temperatura del modelo','Número','0.2',
         'Controla la creatividad de las respuestas (0.0 muy preciso y determinista, 1.0 más creativo). Sin fila: 0.2.'
  UNION ALL SELECT 'ia','General','Límite diario de consultas por usuario','Número','40',
         'Máximo de mensajes que un usuario puede enviar al agente IA en un mismo día (hora Colombia). 0 = sin límite. Sin fila: 40.'
  UNION ALL SELECT 'ia','General','Presupuesto mensual máximo USD','Número','50',
         'Tope mensual estimado en dólares para el uso de Gemini en todo el ERP; al alcanzarlo se bloquean nuevas consultas. 0 = sin tope. Sin fila: 50.'
  UNION ALL SELECT 'ia','General','Límite de filas por herramienta','Número','50',
         'Cantidad máxima de registros que cada herramienta de consulta puede devolver a Gemini para proteger contexto y costos. Sin fila: 50.'
  UNION ALL SELECT 'ia','General','Días de retención de conversaciones','Número','90',
         'Días que se conservan las conversaciones activas antes de archivarse automáticamente. Sin fila: 90.'
  UNION ALL SELECT 'ia','General','Prompt base corporativo','Texto',
         'Eres el Asistente IA interno del ERP de LOG&SER S.A.S. Responde siempre en español, de forma clara, ejecutiva y verificable. Usa únicamente las herramientas autorizadas para consultar datos reales del ERP; nunca inventes cifras ni supongas datos fuera del alcance del usuario. Si una información no está disponible para su rol o regional, indícalo con claridad.',
         'Instrucción base de comportamiento que recibe Gemini en cada conversación. Si se deja vacía se usa la instrucción corporativa por defecto.'
  UNION ALL SELECT 'ia','General','Habilitar notificaciones de correo en IA','Interruptor','1',
         'Activa (1) o desactiva (0) los correos de alerta del módulo IA (por ejemplo al llegar al 80% del presupuesto mensual). Sin fila: 1.'
  UNION ALL SELECT 'ia','General','Alerta de presupuesto IA - Para:','Rol','Sistema',
         'Roles (Maestro_Usuarios.Email) que reciben la alerta por correo cuando el consumo mensual de IA alcanza el 80% del presupuesto. Sin fila: Sistema.'
) x
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros cp WHERE cp.Modulo = x.m AND cp.Seccion = x.s AND cp.Concepto = x.c
);

-- ── 5. Menú y visibilidad por rol (Maestro_Menu) ─────────────────────────────
-- Piloto inicial: únicamente el rol Sistema. Luego se agregan roles desde Configuración > Visual.
INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'ia', 'Asistente', 'Sistema', 1, 'Asistente IA', '/ia', 1, '✦',
       'Agente de IA basado en Gemini adaptado a los permisos, módulos y alcance territorial del usuario.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'ia' AND Seccion = 'Asistente');

INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'ia', 'Consumo', 'Sistema', 1, 'Consumo y Auditoría IA', '/ia?tab=consumo', 2, '📊',
       'Panel de seguimiento de consultas, herramientas invocadas, tokens y costo estimado del agente IA.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'ia' AND Seccion = 'Consumo');
