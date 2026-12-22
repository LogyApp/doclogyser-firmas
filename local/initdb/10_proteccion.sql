SET NAMES utf8mb4;
-- Fase 4: bitácora de consultas, tope de gasto y retención. Solo base LOCAL.

-- Bitácora: quién consultó qué dato y cuándo (sin el contenido ni nombres). Se conserva 12 meses.
CREATE TABLE IF NOT EXISTS IA_Bitacora (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  usuario_id VARCHAR(100) NOT NULL,
  rol VARCHAR(100),
  conversacion_id BIGINT NULL,
  herramienta VARCHAR(80) NOT NULL,
  argumentos JSON NULL,
  resultado ENUM('ok', 'error', 'denegado') NOT NULL,
  personas INT NULL COMMENT 'Cuántas personas (alias) devolvió la consulta',
  creado DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_usuario_fecha (usuario_id, creado),
  KEY idx_creado (creado)
) DEFAULT CHARSET = utf8mb4;

-- Alertas ya enviadas (para avisar una sola vez por mes, p. ej. 'gasto-80-2026-12').
CREATE TABLE IF NOT EXISTS IA_Alertas (
  clave VARCHAR(60) PRIMARY KEY,
  creado DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) DEFAULT CHARSET = utf8mb4;

GRANT SELECT, INSERT ON IA_Bitacora TO 'ia_registro'@'%';
GRANT SELECT, INSERT ON IA_Alertas TO 'ia_registro'@'%';
-- Borrado SOLO para la retención automática y SOLO en las tablas propias del asistente
-- (nunca en IA_Fichas ni en tablas de la plataforma).
GRANT DELETE ON IA_Mensajes TO 'ia_registro'@'%';
GRANT DELETE ON IA_Conversaciones TO 'ia_registro'@'%';
GRANT DELETE ON IA_Enlaces TO 'ia_registro'@'%';
GRANT DELETE ON IA_Sesiones TO 'ia_registro'@'%';
GRANT DELETE ON IA_Bitacora TO 'ia_registro'@'%';

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT * FROM (
  SELECT 'asistente' AS m, 'Limites' AS s, 'Precio USD por millón de tokens de entrada' AS c, '' AS co, '0.30' AS p,
         'Precio del modelo para calcular el gasto mensual (tokens de la pregunta y las fichas). Verificar el precio vigente de Gemini. Vacío: 0.30.' AS d
  UNION ALL SELECT 'asistente', 'Limites', 'Precio USD por millón de tokens de salida', '', '2.50',
         'Precio del modelo para calcular el gasto mensual (tokens de la respuesta, incluido el razonamiento). Verificar el precio vigente de Gemini. Vacío: 2.50.'
  UNION ALL SELECT 'asistente', 'Gobierno', 'Alerta de gasto - Para:', 'Rol', 'Sistema',
         'Roles que reciben el correo cuando el gasto del mes llega al 80 % del tope y cuando el asistente se pausa al 100 %. Vacío: no se envía correo.'
  UNION ALL SELECT 'asistente', 'Retencion', 'Días de conservación de conversaciones', '', '90',
         'Días que se guardan las conversaciones con el asistente; después se borran solas (Ley 1581). Vacío: 90.'
  UNION ALL SELECT 'asistente', 'Retencion', 'Meses de conservación de la bitácora', '', '12',
         'Meses que se guarda la bitácora de consultas de datos (quién consultó qué y cuándo, sin el contenido). Vacío: 12.'
) n
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros cp WHERE cp.Modulo = n.m AND cp.Seccion = n.s AND cp.Concepto = n.c);
