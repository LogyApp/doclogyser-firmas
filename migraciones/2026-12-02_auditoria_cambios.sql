-- Auditoría de cambios del ERP (reemplaza poco a poco Dynamic_Logueo_Servicios y Dynamic_Logueo_Trabajadores)
-- Diseño: documento "Diseño: Auditoría de cambios (logueo) en doclogyser" (2026-12-02).
-- Código: src/services/auditoria.js, src/routes/auditoria.js, src/views/auditoria/index.html,
--         public/js/auditoria-historial.js
-- Se puede ejecutar más de una vez.
--
-- Nota: la tabla y las filas de Config_Parametros (pasos 1 y 2) ya se crearon el 2026-12-02
-- directamente en la base; este archivo deja el registro y agrega el paso 3 (menú) y el comentario
-- de la columna fecha (la app guarda la hora de Colombia, igual que el resto de la base).

-- ── 1. Tabla ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS Auditoria_Cambios (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  fecha           DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT 'Hora de Colombia (la envía la app)',
  fecha_origen    DATETIME(3)     NULL COMMENT 'Hora del dispositivo (offline)',
  usuario_id      VARCHAR(50)     NOT NULL COMMENT 'Maestro_Usuarios.ID',
  usuario_nombre  VARCHAR(120)    NOT NULL,
  rol             VARCHAR(50)     NULL,
  modulo          VARCHAR(30)     NOT NULL COMMENT 'Mismos nombres de Config_Parametros.Modulo',
  seccion         VARCHAR(60)     NULL,
  tabla           VARCHAR(64)     NOT NULL,
  registro_id     VARCHAR(64)     NOT NULL,
  referencia      VARCHAR(120)    NULL COMMENT 'Cedula, recibo, placa...',
  accion          ENUM('CREAR','EDITAR','ELIMINAR') NOT NULL,
  cambios         JSON            NOT NULL COMMENT '{"Columna":{"antes":x,"despues":y}}',
  motivo          VARCHAR(255)    NULL,
  origen          ENUM('APP','OFFLINE','PROCESO','BD') NOT NULL DEFAULT 'APP',
  ip              VARCHAR(45)     NULL,
  request_id      CHAR(36)        NULL,
  PRIMARY KEY (id),
  KEY ix_modulo_fecha  (modulo, fecha),
  KEY ix_registro      (tabla, registro_id, fecha),
  KEY ix_usuario_fecha (usuario_id, fecha),
  KEY ix_referencia    (referencia)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Auditoria de cambios del ERP (reemplaza Dynamic_Logueo_*)';

-- La primera versión se creó con el comentario 'UTC'; la app guarda la hora de Colombia
ALTER TABLE Auditoria_Cambios
  MODIFY fecha DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT 'Hora de Colombia (la envía la app)';

-- ── 2. Permisos: quién ve los cambios de cada módulo (Sistema ve todo) ───────
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT x.m, x.s, x.c, x.co, x.p, x.d FROM (
  SELECT 'configuracion' m, 'Auditoria' s, 'Ver auditoría: facturacion' c, 'Rol' co, 'Sistema, Facturación' p,
         'Roles que ven los cambios de este módulo en Auditoría de cambios y en el botón Historial. Sin fila: solo Sistema.' d
  UNION ALL SELECT 'configuracion','Auditoria','Ver auditoría: configuracion','Rol','Sistema',
         'Roles que ven los cambios de este módulo en Auditoría de cambios y en el botón Historial. Sin fila: solo Sistema.'
  UNION ALL SELECT 'configuracion','Auditoria','Ver auditoría: talenthub','Rol','Sistema, Directorth, CoorSelección',
         'Roles que ven los cambios de este módulo en Auditoría de cambios y en el botón Historial. Sin fila: solo Sistema.'
  UNION ALL SELECT 'configuracion','Auditoria','Ver auditoría: nomina','Rol','Sistema, Nomina',
         'Roles que ven los cambios de este módulo en Auditoría de cambios y en el botón Historial. Sin fila: solo Sistema.'
  UNION ALL SELECT 'configuracion','Auditoria','Ver auditoría: CloudDocs','Rol','Sistema, Archivo',
         'Roles que ven los cambios de este módulo en Auditoría de cambios y en el botón Historial. Sin fila: solo Sistema.'
  UNION ALL SELECT 'configuracion','Auditoria','Ver auditoría: sst','Rol','Sistema, AdmSst, LiderSst',
         'Roles que ven los cambios de este módulo en Auditoría de cambios y en el botón Historial. Sin fila: solo Sistema.'
  UNION ALL SELECT 'configuracion','Auditoria','Ver auditoría: inventario','Rol','Sistema, Inventario',
         'Roles que ven los cambios de este módulo en Auditoría de cambios y en el botón Historial. Sin fila: solo Sistema.'
  UNION ALL SELECT 'configuracion','Auditoria','Ver auditoría: contabilidad','Rol','Sistema, Contabilidad',
         'Roles que ven los cambios de este módulo en Auditoría de cambios y en el botón Historial. Sin fila: solo Sistema.'
  UNION ALL SELECT 'configuracion','Auditoria','Ver valores de campos sensibles','Rol','Sistema',
         'Reservado. Hoy las contraseñas y tokens nunca se guardan en la auditoría, así que no hay valores que mostrar.'
  UNION ALL SELECT 'configuracion','Auditoria','Exportar auditoría','Rol','Sistema',
         'Roles que pueden descargar la auditoría en Excel (CSV). Sin fila: solo Sistema.'
) x
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros cp WHERE cp.Modulo = x.m AND cp.Seccion = x.s AND cp.Concepto = x.c
);

-- ── 3. Menú: módulo "Auditoría de cambios" ──────────────────────────────────
-- Lo ven los roles con al menos un módulo permitido en el paso 2; qué módulos ve cada uno lo decide
-- el backend con Config_Parametros (si se agrega un rol allá, agréguelo también aquí).
INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'auditoria', 'Cambios',
       'Sistema, Facturación, Directorth, CoorSelección, Nomina, Archivo, AdmSst, LiderSst, Inventario, Contabilidad',
       1, 'Auditoría de cambios', '/auditoria', 1, '🔍',
       'Consulta de quién cambió qué en el ERP. Cada rol ve solo los módulos que le da Config_Parametros configuracion / Auditoria.'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'auditoria' AND Seccion = 'Cambios');
