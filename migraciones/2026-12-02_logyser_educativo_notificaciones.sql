-- ============================================================================
-- Migración: Notificaciones por correo en lotes BCC para Logyser Educativo
-- Fecha: 2026-12-02
-- Descripción:
--   1. Crea la tabla Edu_Notificaciones_Log para auditoría de envíos masivos,
--      control del tope diario y control de enfriamiento (reintento) por curso.
--   2. Inserta en Config_Parametros (talenthub / LogyserEducativo) los
--      parámetros configurables de notificaciones (interruptor, tamaño de lote
--      BCC, tope diario, enfriamiento en horas, pausa entre lotes y URL portal).
-- Script idempotente (puede ejecutarse más de una vez de forma segura).
-- ============================================================================

CREATE TABLE IF NOT EXISTS Edu_Notificaciones_Log (
  id                     INT AUTO_INCREMENT PRIMARY KEY,
  curso_id               INT NOT NULL,
  enviado_por            VARCHAR(120) NOT NULL,
  enviado_por_email      VARCHAR(160) NULL,
  alcance_envio          ENUM('PENDIENTES', 'TODOS_OBJETIVO') NOT NULL DEFAULT 'PENDIENTES',
  nota_adicional         VARCHAR(500) NULL,
  total_objetivo         INT NOT NULL DEFAULT 0,
  total_con_correo       INT NOT NULL DEFAULT 0,
  total_sin_correo       INT NOT NULL DEFAULT 0,
  tamano_lote            INT NOT NULL DEFAULT 40,
  total_lotes            INT NOT NULL DEFAULT 0,
  lotes_enviados         INT NOT NULL DEFAULT 0,
  lotes_fallidos         INT NOT NULL DEFAULT 0,
  destinatarios_enviados INT NOT NULL DEFAULT 0,
  estado                 ENUM('ENVIANDO', 'COMPLETADO', 'PARCIAL', 'ERROR') NOT NULL DEFAULT 'ENVIANDO',
  detalle_error          TEXT NULL,
  fecha_inicio           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fecha_fin              DATETIME NULL,
  INDEX idx_edu_notif_curso_fecha (curso_id, fecha_inicio),
  INDEX idx_edu_notif_fecha_estado (fecha_inicio, estado),
  CONSTRAINT fk_edu_notif_curso FOREIGN KEY (curso_id) REFERENCES Edu_Cursos(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── Parámetros en Config_Parametros (todos con Descripcion) ─────────────────

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'talenthub', 'LogyserEducativo', 'Habilitar notificaciones de correo en Logyser Educativo', 'General', 'SI',
       'Interruptor general (SI/NO) para permitir el envío de avisos por correo a trabajadores desde Logyser Educativo. Si está en NO o vacío, se deshabilita el botón de envío.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'talenthub' AND Seccion = 'LogyserEducativo'
     AND Concepto = 'Habilitar notificaciones de correo en Logyser Educativo'
);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'talenthub', 'LogyserEducativo', 'Tamano lote BCC notificaciones', 'General', '40',
       'Cantidad de trabajadores que se agrupan en copia oculta (BCC) en cada correo enviado por Microsoft 365. Recomendado entre 30 y 50 para evitar límites SMTP.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'talenthub' AND Seccion = 'LogyserEducativo'
     AND Concepto = 'Tamano lote BCC notificaciones'
);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'talenthub', 'LogyserEducativo', 'Limite diario destinatarios correo', 'General', '2000',
       'Tope máximo de destinatarios que se pueden notificar por correo en un mismo día desde Logyser Educativo, para proteger el buzón corporativo de Microsoft 365.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'talenthub' AND Seccion = 'LogyserEducativo'
     AND Concepto = 'Limite diario destinatarios correo'
);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'talenthub', 'LogyserEducativo', 'Horas enfriamiento reenvio curso', 'General', '24',
       'Horas mínimas de espera antes de volver a enviar un aviso masivo por correo para el mismo curso. Evita envíos repetidos por accidente.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'talenthub' AND Seccion = 'LogyserEducativo'
     AND Concepto = 'Horas enfriamiento reenvio curso'
);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'talenthub', 'LogyserEducativo', 'Pausa entre lotes BCC segundos', 'General', '5',
       'Segundos de espera entre cada lote BCC enviado al servidor SMTP para respetar el límite de velocidad de Microsoft 365.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'talenthub' AND Seccion = 'LogyserEducativo'
     AND Concepto = 'Pausa entre lotes BCC segundos'
);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'talenthub', 'LogyserEducativo', 'URL portal empleado notificaciones', 'General', 'https://digital.logyser.com/empleado',
       'Enlace al portal del empleado que se incluye en el botón del correo de aviso para que el colaborador ingrese con su identificación e inicie el curso.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'talenthub' AND Seccion = 'LogyserEducativo'
     AND Concepto = 'URL portal empleado notificaciones'
);
