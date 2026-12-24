-- Facturación › Recibos: confirmación de datos del cliente en el recibo provisional RECAUDO.
-- Antes de ver el recibo por el enlace público, el cliente confirma o corrige sus datos de facturación.
-- Cada confirmación o corrección queda como evidencia en Dynamic_Recibos_Confirmacion. Se puede ejecutar más de una vez.

CREATE TABLE IF NOT EXISTS Dynamic_Recibos_Confirmacion (
  id                INT AUTO_INCREMENT PRIMARY KEY,
  IdRecibo          VARCHAR(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL COMMENT 'Dynamic_Recibos.IdRecibo (misma intercalación que Dynamic_Recibos)',
  consecutivo       VARCHAR(50)  NULL,
  tipo              VARCHAR(20)  NOT NULL COMMENT 'Confirmado o Corregido',
  datos_mostrados   JSON         NOT NULL COMMENT 'Datos que se le mostraron al cliente (nit, nombre, correo, telefono, placa, total)',
  datos_corregidos  JSON         NULL     COMMENT 'Datos que escribió el cliente al corregir',
  texto_aceptado    TEXT         NOT NULL COMMENT 'Declaración y autorización de datos que aceptó',
  version_texto     VARCHAR(20)  NULL,
  autoriza_datos    TINYINT(1)   NOT NULL DEFAULT 0,
  ip                VARCHAR(64)  NULL,
  user_agent        VARCHAR(500) NULL,
  huella            CHAR(64)     NOT NULL COMMENT 'SHA-256 del registro para comprobar que no se alteró',
  fecha             DATETIME     NOT NULL COMMENT 'Hora de Bogotá',
  estado_correccion VARCHAR(20)  NULL     COMMENT 'Pendiente, Aplicada o Rechazada (solo correcciones)',
  revisado_por      VARCHAR(50)  NULL,
  fecha_revision    DATETIME     NULL,
  nota_revision     VARCHAR(500) NULL,
  INDEX idx_recibo_conf (IdRecibo, fecha),
  INDEX idx_conf_estado (estado_correccion)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'facturacion', 'Confirmación de datos', 'Habilitar confirmación de datos en el recibo RECAUDO', 'Booleano', '1',
       'Con 1, el cliente que abre el enlace de un recibo RECAUDO debe confirmar o corregir sus datos de facturación antes de ver el recibo, y queda la evidencia. Con 0 o vacío, el recibo se ve directo como antes.'
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'facturacion' AND Seccion = 'Confirmación de datos' AND Concepto = 'Habilitar confirmación de datos en el recibo RECAUDO');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'facturacion', 'Confirmación de datos', 'Operaciones con confirmación de datos del recibo', 'Texto', '',
       'Operaciones (separadas por coma) donde se pide la confirmación de datos. Si se deja vacío, aplica a todas las operaciones.'
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'facturacion' AND Seccion = 'Confirmación de datos' AND Concepto = 'Operaciones con confirmación de datos del recibo');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'facturacion', 'Confirmación de datos', 'Roles que validan correcciones de datos del recibo', 'Rol', 'Facturación, Sistema',
       'Roles que ven los botones Aplicar y Rechazar cuando un cliente corrige sus datos desde el enlace del recibo. Si se deja vacío, nadie puede aplicar correcciones.'
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'facturacion' AND Seccion = 'Confirmación de datos' AND Concepto = 'Roles que validan correcciones de datos del recibo');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'facturacion', 'Confirmación de datos', 'Texto de la declaración de confirmación de datos', 'Texto',
       'Confirmo que los datos de facturación que aparecen arriba son correctos y autorizo a LOG&SER S.A.S. a expedir la factura electrónica con ellos. Entiendo que, si los datos no son correctos y no los corrijo en este momento, cualquier corrección posterior de la factura estará sujeta a las políticas y condiciones definidas por LOG&SER.',
       'Declaración que acepta el cliente al confirmar o corregir sus datos (la revisa Jurídica). Si cambia, suba también la Versión del texto. Si se deja vacío, se usa el texto por defecto.'
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'facturacion' AND Seccion = 'Confirmación de datos' AND Concepto = 'Texto de la declaración de confirmación de datos');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'facturacion', 'Confirmación de datos', 'Versión del texto de confirmación de datos', 'Texto', '2',
       'Número de versión de la declaración y de la autorización de datos. Queda guardado en cada confirmación para saber qué texto aceptó el cliente. Súbalo cada vez que cambie un texto.'
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'facturacion' AND Seccion = 'Confirmación de datos' AND Concepto = 'Versión del texto de confirmación de datos');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'facturacion', 'Confirmación de datos', 'Texto de autorización de tratamiento de datos personales', 'Texto',
       'Autorizo a LOG&SER S.A.S. a tratar mis datos personales para la facturación y la atención de este servicio, de acuerdo con la Ley 1581 de 2012 y su política de tratamiento de datos.',
       'Texto de la casilla obligatoria de autorización de tratamiento de datos (Ley 1581 de 2012) en la confirmación del recibo. Si se deja vacío, se usa el texto por defecto.'
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'facturacion' AND Seccion = 'Confirmación de datos' AND Concepto = 'Texto de autorización de tratamiento de datos personales');

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'facturacion', 'Confirmación de datos', 'Enlace de la política de tratamiento de datos personales', 'Texto', '',
       'Dirección web de la política de tratamiento de datos de LOG&SER. Si se llena, aparece el enlace "Ver política" junto a la casilla de autorización; si se deja vacío, no se muestra enlace.'
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM Config_Parametros WHERE Modulo = 'facturacion' AND Seccion = 'Confirmación de datos' AND Concepto = 'Enlace de la política de tratamiento de datos personales');
