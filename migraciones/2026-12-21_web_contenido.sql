-- Información editable de la página web pública logyser.com (/web-logyser)
-- Fecha: 2026-12-21
-- Código: src/routes/webcontenido.js, src/services/webContenidoService.js,
--         src/data/webContenidoCampos.js, src/views/webcontenido/index.html
-- Se puede ejecutar más de una vez (idempotente). No borra ni modifica datos existentes.

CREATE TABLE IF NOT EXISTS Web_Contenido (
  clave                  VARCHAR(80)  NOT NULL,
  valor                  TEXT         NOT NULL,
  actualizado_por_id     VARCHAR(50)  NOT NULL,
  actualizado_por_nombre VARCHAR(120) NOT NULL,
  actualizado_en         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (clave)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Textos editables de logyser.com (contacto, horario, misión, valores, cifras). Solo se guardan los campos editados; los demás usan el texto por defecto de la web.';

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT x.m, x.s, x.c, x.co, x.p, x.d FROM (
  SELECT 'configuracion' m, 'Web Logyser' s, 'Roles que editan la página web' c, 'Rol' co, 'Sistema' p,
         'Roles (Maestro_Usuarios.Rol) que pueden cambiar la información de la página web logyser.com (contacto, horario, misión, valores, cifras) desde /web-logyser, separados por coma. Vacío: solo Sistema.' d
) x
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros cp WHERE cp.Modulo = x.m AND cp.Seccion = x.s AND cp.Concepto = x.c
);
