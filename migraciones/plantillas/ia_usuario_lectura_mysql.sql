-- Plantilla para crear un usuario MySQL dedicado de SOLO LECTURA (ia_lectura) en Cloud SQL.
-- Una vez creado, configura las variables de entorno IA_DB_USER=ia_lectura e IA_DB_PASSWORD=<clave>
-- en Cloud Run (y en .env local si deseas). src/services/iaDbLectura.js lo usará automáticamente
-- para todas las herramientas de consulta de LIA, manteniendo el pool principal solo para escritura IA_*.
--
-- Reemplaza 'CAMBIAR_POR_CLAVE_SEGURA' antes de ejecutarlo en Cloud SQL como usuario administrador.

CREATE USER IF NOT EXISTS 'ia_lectura'@'%' IDENTIFIED BY 'CAMBIAR_POR_CLAVE_SEGURA';

-- Permisos estrictos de SOLO SELECT en las tablas consultadas por LIA (sin Auth_Usuarios ni tablas sensibles)
GRANT SELECT ON Desplegables.Maestro_Usuarios          TO 'ia_lectura'@'%';
GRANT SELECT ON Desplegables.Maestro_Menu              TO 'ia_lectura'@'%';
GRANT SELECT ON Desplegables.Maestro_Operaciones       TO 'ia_lectura'@'%';
GRANT SELECT ON Desplegables.Config_Parametros         TO 'ia_lectura'@'%';
GRANT SELECT ON Desplegables.Home_Novedades            TO 'ia_lectura'@'%';
GRANT SELECT ON Desplegables.IA_Fichas                 TO 'ia_lectura'@'%';
GRANT SELECT ON Desplegables.IA_Gemini_Documentos_Chunks TO 'ia_lectura'@'%';

-- Facturación
GRANT SELECT ON Desplegables.Dynamic_Servicios         TO 'ia_lectura'@'%';
GRANT SELECT ON Desplegables.Dynamic_Recibos           TO 'ia_lectura'@'%';
GRANT SELECT ON Desplegables.Maestro_Clientes_Credito  TO 'ia_lectura'@'%';

-- Inventario
GRANT SELECT ON Desplegables.Vista_Inventario          TO 'ia_lectura'@'%';
GRANT SELECT ON Desplegables.Kardex_Pendiente          TO 'ia_lectura'@'%';
GRANT SELECT ON Desplegables.Dynamic_Kardex            TO 'ia_lectura'@'%';
GRANT SELECT ON Desplegables.Dynamic_Articulos         TO 'ia_lectura'@'%';

-- TalentHub y Nómina
GRANT SELECT ON Desplegables.`Maestro_Vinculación`     TO 'ia_lectura'@'%';
GRANT SELECT ON Desplegables.Dynamic_Requisiciones     TO 'ia_lectura'@'%';
GRANT SELECT ON Desplegables.Dynamic_hv_aspirante      TO 'ia_lectura'@'%';
GRANT SELECT ON Desplegables.Dynamic_Asistencia        TO 'ia_lectura'@'%';
GRANT SELECT ON Desplegables.Config_Asistencia         TO 'ia_lectura'@'%';

-- SST, Cloud Docs y Contabilidad/Caja
GRANT SELECT ON Desplegables.Maestro_casosmedicos      TO 'ia_lectura'@'%';
GRANT SELECT ON Desplegables.Dynamic_ats               TO 'ia_lectura'@'%';
GRANT SELECT ON Desplegables.Dynamic_Inspecciones_Vehiculo TO 'ia_lectura'@'%';
GRANT SELECT ON Desplegables.Maestro_docTrabajador     TO 'ia_lectura'@'%';
GRANT SELECT ON Desplegables.Dynamic_Logysign          TO 'ia_lectura'@'%';
GRANT SELECT ON Desplegables.Dynamic_gastos            TO 'ia_lectura'@'%';

FLUSH PRIVILEGES;
