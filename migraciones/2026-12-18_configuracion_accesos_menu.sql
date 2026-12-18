-- Configuración › Accesos y Claves en el menú OTROS (2026-12-18). Se puede ejecutar más de una vez.
-- La pestaña ya existía solo para Sistema, pero sin fila en Maestro_Menu no salía en el menú OTROS.
-- Crear, editar y eliminar usuarios sigue siendo exclusivo del rol Sistema (validado en el servidor).
INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'configuracion', 'Accesos', 'Sistema', 1, 'Accesos y Claves', '/configuracion?tab=accesos', 4, '🔑',
       'Usuarios del ERP: crear, editar, eliminar o desactivar, reiniciar la clave. Exclusivo del rol Sistema.'
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'configuracion' AND Seccion = 'Accesos');
