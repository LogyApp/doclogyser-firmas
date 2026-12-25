-- Perfil (datos y foto) de las cuentas del ERP que no están enlazadas a un trabajador
-- (Maestro_Usuarios.Colaborador vacío, por ejemplo "Sistema"). Las cuentas enlazadas siguen
-- usando Maestro_firma_corporativa. Se puede ejecutar más de una vez.
CREATE TABLE IF NOT EXISTS Maestro_Perfil_Usuario (
  ID VARCHAR(50) NOT NULL PRIMARY KEY,
  nombre VARCHAR(100) NULL,
  cargo VARCHAR(100) NULL,
  direccion VARCHAR(255) NULL,
  email VARCHAR(100) NULL,
  celular VARCHAR(20) NULL,
  foto_url TEXT NULL,
  usuario_actualiza VARCHAR(100) NULL,
  fecha_actualizacion DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
