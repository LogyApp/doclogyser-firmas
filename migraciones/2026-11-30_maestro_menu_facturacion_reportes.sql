-- Migración: 2026-11-30_maestro_menu_facturacion_reportes.sql
-- Habilita la subpestaña 'Reportes Looker' en Facturación › Resumen gobernada por Maestro_Menu.
-- Acceso 1: Control, Facturación, Sistema, Contabilidad, subgerente (ve todos los reportes).
-- Acceso 2: AuxiliarR, CoordinadorR (ve reportes de su regional).
-- Acceso 3: Auxiliar, Coordinador, Lideres (ve reportes de sus operaciones asignadas).

INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'facturacion', 'Reportes', 'Control, Facturación, Sistema, Contabilidad, subgerente', 1, 'Reportes Looker', '/facturacion?tab=resumen&subtab=reportes', 1, 'fas fa-chart-line', 'Acceso general a todos los reportes de Looker Studio de las operaciones'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'facturacion' AND Seccion = 'Reportes' AND Acceso = 1);

INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'facturacion', 'Reportes', 'AuxiliarR, CoordinadorR', 2, 'Reportes Looker', '/facturacion?tab=resumen&subtab=reportes', 1, 'fas fa-chart-line', 'Acceso a los reportes de Looker Studio de las operaciones de su regional'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'facturacion' AND Seccion = 'Reportes' AND Acceso = 2);

INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono, Descripcion)
SELECT 'facturacion', 'Reportes', 'Auxiliar, Coordinador, Lider, Lider 2, Lider 3, Lider 1', 3, 'Reportes Looker', '/facturacion?tab=resumen&subtab=reportes', 1, 'fas fa-chart-line', 'Acceso a los reportes de Looker Studio de sus operaciones asignadas'
WHERE NOT EXISTS (SELECT 1 FROM Maestro_Menu WHERE Modulo = 'facturacion' AND Seccion = 'Reportes' AND Acceso = 3);
