SET NAMES utf8mb4;
-- Copia de migraciones/2026-12-16_asistente_perfiles_operaciones.sql para la base local de Docker.
-- Logy: personalización por usuario (perfil aprendido) y operaciones confirmadas (asistencia y recibos).
-- Solo crea tablas nuevas IA_*, filas nuevas de Config_Parametros (Modulo = 'asistente') y permisos
-- del usuario ia_registro sobre esas tablas. Se puede ejecutar más de una vez.

-- ── Perfil aprendido de cada usuario (separado de los datos operativos) ──────────────────
-- Un registro por usuario. Solo estilo, preferencias y procesos que usa: nunca salarios, salud,
-- cédulas ni datos de terceros. El usuario lo puede ver y borrar desde el panel.
CREATE TABLE IF NOT EXISTS IA_Perfiles (
  usuario_id        VARCHAR(100) NOT NULL PRIMARY KEY,
  perfil            JSON         NOT NULL,
  ultimo_mensaje_id BIGINT       NOT NULL DEFAULT 0 COMMENT 'Último IA_Mensajes.id ya analizado',
  actualizaciones   INT          NOT NULL DEFAULT 0,
  creado            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- Consumo de Gemini que no es una respuesta del chat (p. ej. actualizar el perfil): cuenta en el tope.
CREATE TABLE IF NOT EXISTS IA_Consumo (
  id             BIGINT AUTO_INCREMENT PRIMARY KEY,
  usuario_id     VARCHAR(100) NOT NULL,
  concepto       VARCHAR(50)  NOT NULL,
  tokens_entrada INT          NOT NULL DEFAULT 0,
  tokens_salida  INT          NOT NULL DEFAULT 0,
  creado         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_ia_consumo_creado (creado)
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- ── Operaciones que Logy propone y el usuario confirma con un botón ─────────────────────
-- Logy nunca ejecuta por sí solo: deja la operación 'pendiente'; al confirmar, el servidor la envía a
-- la misma ruta de la plataforma que usa la pantalla, con la identidad del usuario (mismos permisos,
-- validaciones y auditoría). Aquí queda la trazabilidad completa.
CREATE TABLE IF NOT EXISTS IA_Operaciones (
  id               BIGINT AUTO_INCREMENT PRIMARY KEY,
  usuario_id       VARCHAR(100) NOT NULL,
  rol              VARCHAR(100) NULL,
  conversacion_id  BIGINT       NULL,
  tipo             VARCHAR(60)  NOT NULL,
  parametros       JSON         NOT NULL,
  resumen          VARCHAR(2000) NOT NULL,
  estado           ENUM('pendiente','ejecutando','ejecutada','fallida','cancelada','vencida') NOT NULL DEFAULT 'pendiente',
  http_estado      INT          NULL,
  respuesta        JSON         NULL,
  ip               VARCHAR(45)  NULL,
  expira           DATETIME     NOT NULL,
  confirmada_en    DATETIME     NULL,
  creado           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY ix_ia_oper_usuario (usuario_id, creado),
  KEY ix_ia_oper_estado (estado, expira)
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- ── Configuración ───────────────────────────────────────────────────────────────────────
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT * FROM (
  SELECT 'asistente' AS m, 'Personalizacion' AS s, 'Aprendizaje por usuario' AS c, '' AS co, 'SI' AS p,
         'SI: Logy aprende el estilo, las preferencias y los procesos que usa cada usuario (perfil propio en IA_Perfiles, sin datos sensibles) y adapta sus respuestas. El usuario puede verlo y borrarlo desde el panel. NO o vacío: no aprende ni usa perfiles.' AS d
  UNION ALL SELECT 'asistente', 'Personalizacion', 'Mensajes entre actualizaciones del perfil', '', '4',
         'Cada cuántos mensajes del usuario Logy actualiza su perfil (cada actualización es una llamada a Gemini que cuenta en el tope de gasto). Vacío: 4.'
  UNION ALL SELECT 'asistente', 'Operaciones', 'Operaciones habilitadas', '', 'SI',
         'SI: Logy puede proponer operaciones de asistencia y recibos (registrar o editar). Solo se ejecutan cuando el usuario pulsa Confirmar, con sus propios permisos de la plataforma y con auditoría. NO o vacío: Logy es solo informativo.'
  UNION ALL SELECT 'asistente', 'Operaciones', 'Minutos para confirmar', '', '10',
         'Minutos que tiene el usuario para confirmar una operación propuesta por Logy; después vence y no se puede ejecutar. Vacío: 10.'
) AS nuevos
WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros cp
                  WHERE cp.Modulo = nuevos.m AND cp.Seccion = nuevos.s AND cp.Concepto = nuevos.c);

-- ── Permisos del usuario ia_registro (escribe solo en tablas IA_*) ─────────────────────
GRANT SELECT, INSERT, UPDATE, DELETE ON IA_Perfiles    TO 'ia_registro'@'%';
GRANT SELECT, INSERT, DELETE         ON IA_Consumo     TO 'ia_registro'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON IA_Operaciones TO 'ia_registro'@'%';
