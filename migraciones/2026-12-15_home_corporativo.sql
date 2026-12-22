-- Home Corporativo (/home): tabla de Novedades/Noticias y parámetros de permisos
-- Fecha: 2026-12-15
-- Código: src/routes/home.js, src/services/homeService.js, src/views/home/index.html
-- Se puede ejecutar más de una vez (idempotente).

CREATE TABLE IF NOT EXISTS Home_Novedades (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  titulo         VARCHAR(160)    NOT NULL,
  categoria      ENUM('Comunicado','Novedad','Evento','Importante') NOT NULL DEFAULT 'Novedad',
  resumen        VARCHAR(320)    NOT NULL,
  contenido      TEXT            NULL,
  enlace_url     VARCHAR(500)    NULL,
  enlace_texto   VARCHAR(80)     NULL,
  fijada         TINYINT(1)      NOT NULL DEFAULT 0,
  activo         TINYINT(1)      NOT NULL DEFAULT 1,
  autor_id       VARCHAR(50)     NOT NULL,
  autor_nombre   VARCHAR(120)    NOT NULL,
  creado_en      DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado_en DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_home_nov_activo (activo, fijada, creado_en)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Novedades, comunicados y noticias corporativas mostradas en /home';

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT x.m, x.s, x.c, x.co, x.p, x.d FROM (
  SELECT 'configuracion' m, 'Home' s, 'Roles que publican novedades en Home' c, 'Rol' co, 'Sistema, Directorth' p,
         'Roles (Maestro_Usuarios.Rol) autorizados para crear, editar y archivar novedades/noticias en /home, separados por coma. Vacío: Sistema.' d
) x
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros cp WHERE cp.Modulo = x.m AND cp.Seccion = x.s AND cp.Concepto = x.c
);

-- Novedad de bienvenida inicial (solo si la tabla está vacía)
INSERT INTO Home_Novedades (titulo, categoria, resumen, contenido, fijada, activo, autor_id, autor_nombre)
SELECT
  'Bienvenido al nuevo Portal Corporativo LOG&SER',
  'Comunicado',
  'Ya puedes consultar desde un solo lugar nuestra Misión, Visión 2030, Valores, Políticas oficiales, Mapa de Procesos, Directorio y Tickets.',
  'Este espacio reúne la identidad corporativa de LOG&SER S.A.S. y tus herramientas diarias con acceso seguro mediante sesión personal. Explora cada sección desde el menú lateral o usa los accesos rápidos a tus módulos habilitados.',
  1,
  1,
  'Sistema',
  'Sistema'
WHERE NOT EXISTS (SELECT 1 FROM Home_Novedades LIMIT 1);
