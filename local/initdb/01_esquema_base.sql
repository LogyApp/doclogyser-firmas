SET NAMES utf8mb4;
-- Esquema base RECONSTRUIDO del código (no copiado de producción).
-- Solo las tablas y columnas que usa el asistente para identidad y permisos; las de cada
-- módulo se agregan en la fase 3. Fuentes:
--   Maestro_Usuarios     -> consultas en src/services/accesoNomina.js, accesoInventario.js, email.js
--   Maestro_Operaciones  -> consultas "SELECT DISTINCT OPERACIÓN, REGIONAL FROM Maestro_Operaciones"
--   Maestro_Menu         -> migraciones/2026-10-25_maestro_menu.sql (definición literal)
--   Config_Parametros    -> src/routes/configuracion.js + migraciones/2026-10-23_config_parametros_descripcion.sql
-- Los tipos y longitudes de las tablas sin CREATE TABLE en el repositorio son una suposición razonable.

CREATE TABLE IF NOT EXISTS Maestro_Usuarios (
  ID            VARCHAR(100) NOT NULL PRIMARY KEY,
  Nombre        VARCHAR(200) NULL,
  Colaborador   VARCHAR(200) NULL,
  Rol           VARCHAR(100) NULL,
  Cargo         VARCHAR(200) NULL,
  Regional      VARCHAR(100) NULL,
  Dispositivo   VARCHAR(200) NULL,
  `Operación`   VARCHAR(200) NULL,
  Email         VARCHAR(200) NULL,
  Telefono      VARCHAR(50)  NULL
);

CREATE TABLE IF NOT EXISTS Maestro_Operaciones (
  `OPERACIÓN`   VARCHAR(200) NOT NULL PRIMARY KEY,
  REGIONAL      VARCHAR(100) NOT NULL
);

CREATE TABLE IF NOT EXISTS Maestro_Menu (
  ID          INT AUTO_INCREMENT PRIMARY KEY,
  Modulo      VARCHAR(50)   NOT NULL,
  Seccion     VARCHAR(100)  NOT NULL,
  Rol         VARCHAR(1000) NOT NULL,
  Acceso      TINYINT       NOT NULL DEFAULT 1,
  Etiqueta    VARCHAR(150)  NULL,
  Url         VARCHAR(300)  NULL,
  Orden       INT           NULL,
  Icono       VARCHAR(300)  NULL,
  Descripcion VARCHAR(500)  NULL,
  UNIQUE KEY uq_maestro_menu (Modulo, Seccion, Acceso)
);

CREATE TABLE IF NOT EXISTS Config_Parametros (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  Modulo      VARCHAR(100)  NOT NULL,
  Seccion     VARCHAR(100)  NOT NULL,
  Concepto    VARCHAR(200)  NOT NULL,
  Condicion   VARCHAR(500)  NULL,
  Parametro   TEXT          NULL,
  Descripcion VARCHAR(500)  NULL
);
