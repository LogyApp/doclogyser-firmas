-- Bloque A/B/C: Fichas de conocimiento (IA_Fichas), navegación guiada, privacidad (seudonimización)
-- y permisos de gestión de fichas del Agente IA Gemini.
-- Se puede ejecutar más de una vez de forma segura (idempotente).

-- ── 1. Tabla IA_Fichas (base de conocimiento aprobada por área) ──────────────
CREATE TABLE IF NOT EXISTS IA_Fichas (
  id               INT AUTO_INCREMENT PRIMARY KEY,
  clave            VARCHAR(120) NOT NULL,
  modulo           VARCHAR(50)  NOT NULL,
  seccion          VARCHAR(100) NULL,
  ruta             VARCHAR(200) NULL,
  tipo             VARCHAR(40)  NOT NULL DEFAULT 'proceso',
  titulo           VARCHAR(200) NOT NULL,
  contenido        MEDIUMTEXT   NOT NULL,
  fuente           VARCHAR(300) NULL,
  estado           ENUM('borrador','aprobada','retirada') NOT NULL DEFAULT 'borrador',
  version          INT          NOT NULL DEFAULT 1,
  hash_contenido   CHAR(64)     NULL,
  revisor_area     VARCHAR(60)  NOT NULL DEFAULT 'sistema',
  aprobada_por     VARCHAR(120) NULL,
  fecha_aprobacion DATETIME     NULL,
  creado           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ia_fichas_clave (clave),
  KEY ix_ia_fichas_mod_estado (modulo, estado),
  FULLTEXT KEY ft_ia_fichas (titulo, contenido)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Base de conocimiento aprobada de procesos, pantallas y reglas del ERP para el Agente IA';

-- ── 2. Parámetros nuevos en Config_Parametros (Modulo='ia', Seccion='General') ──
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT x.m, x.s, x.c, x.co, x.p, x.d FROM (
  SELECT 'ia' m, 'General' s, 'Habilitar navegación guiada en IA' c, 'Interruptor' co, '1' p,
         'Activa (1) o desactiva (0) que el agente IA ofrezca enlaces validados contra Maestro_Menu para abrir pantallas del ERP. Sin fila: 1.' d
  UNION ALL SELECT 'ia','General','Roles revisores de fichas IA','Rol','Sistema',
         'Roles que pueden crear, editar, aprobar o retirar fichas de conocimiento en /ia?tab=fichas. Lista separada por coma. Sin fila: Sistema.'
  UNION ALL SELECT 'ia','General','Habilitar salud en consultas IA','Interruptor','0',
         'Activa (1) o desactiva (0) el detalle de incapacidades/salud en consultas de Nómina del agente IA. Por defecto apagado (0) para privacidad.'
  UNION ALL SELECT 'ia','General','Seudonimizar personas hacia Gemini','Interruptor','1',
         'Activa (1) o desactiva (0) el reemplazo reversible de nombres y cédulas por alias PERSONA_XXXXXX antes de enviarlos a Gemini (Ley 1581). Sin fila: 1.'
) x
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros cp WHERE cp.Modulo = x.m AND cp.Seccion = x.s AND cp.Concepto = x.c
);

-- ── 3. Menú: pestaña Fichas dentro del módulo IA (solo Sistema en piloto) ────
INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'ia', 'Fichas', 'Sistema', 1, 'Fichas de Conocimiento', '/ia?tab=fichas', 3, '📘',
       'Administración y aprobación de las fichas de procesos, pantallas y reglas que usa el Agente IA.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'ia' AND Seccion = 'Fichas');
