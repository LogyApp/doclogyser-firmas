SET NAMES utf8mb4;
-- Tablas propias del asistente IA. SOLO para la base LOCAL (se ejecuta al crear el contenedor).
-- No va en migraciones/ a propósito: nada de esto se ejecuta en producción en esta fase.

-- Base de conocimiento. La IA solo usa fichas con estado = 'aprobada'.
CREATE TABLE IF NOT EXISTS IA_Fichas (
  id                INT AUTO_INCREMENT PRIMARY KEY,
  clave             VARCHAR(150)  NOT NULL,                 -- identificador estable, ej. nomina/retiros
  modulo            VARCHAR(50)   NOT NULL,                 -- mismo nombre que Maestro_Menu.Modulo
  seccion           VARCHAR(100)  NULL,                     -- mismo nombre que Maestro_Menu.Seccion (NULL = todo el módulo)
  ruta              VARCHAR(300)  NULL,                     -- pantalla relacionada, ej. /nomina?tab=retiros
  tipo              ENUM('modulo','pantalla','proceso','estado','error','regla','normativa') NOT NULL,
  titulo            VARCHAR(200)  NOT NULL,
  contenido         MEDIUMTEXT    NOT NULL,
  fuente            VARCHAR(1000) NULL,                     -- archivos de código de donde salió
  estado            ENUM('borrador','aprobada','retirada') NOT NULL DEFAULT 'borrador',
  version           INT           NOT NULL DEFAULT 1,
  hash_contenido    CHAR(64)      NOT NULL,                 -- para detectar cambios al recargar
  revisor_area      VARCHAR(50)   NULL,                     -- área que debe aprobarla
  aprobada_por      VARCHAR(100)  NULL,
  fecha_aprobacion  DATETIME      NULL,
  creado            DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado       DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ia_fichas_clave (clave),
  KEY ix_ia_fichas_modulo (modulo, seccion, estado),
  FULLTEXT KEY ft_ia_fichas (titulo, contenido)
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- La IA (ia_lectura) solo lee las fichas; el backend del asistente (ia_registro) las administra.
GRANT SELECT ON IA_Fichas TO 'ia_lectura'@'%';
GRANT SELECT, INSERT, UPDATE ON IA_Fichas TO 'ia_registro'@'%';
