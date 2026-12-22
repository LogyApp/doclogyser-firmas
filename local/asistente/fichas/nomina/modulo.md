---
clave: nomina/modulo
modulo: nomina
ruta: /nomina
tipo: modulo
titulo: Módulo de Nómina — visión general
revisor_area: nomina
fuente: src/views/nomina/index.html, src/routes/nomina.js, migraciones/2026-10-25_maestro_menu.sql
---
El módulo de Nómina administra la situación laboral de los trabajadores vinculados. Sus pestañas (cada una visible solo si el rol la tiene habilitada):

- **Activos**: trabajadores activos; desde aquí se inicia el proceso de retiro y se confirma la toma de cargo.
- **Retiros**: trabajadores con proceso de retiro registrado y su estado de legalización.
- **Traslados**: documentos de traslado de operación de los trabajadores.
- **Cesantías**: gestión, radicación y flujo de validación y pago de solicitudes de retiro de cesantías.
- **Asistencia y Novedades**: registro diario de colaboradores por operación y novedades por fechas (incapacidades, vacaciones, permisos).
- **Biométrico y Asistencia**: control de asistencia facial, recorridos GPS y auditoría de distancias a la operación asignada.
- **Bloqueo de Datos**: historial de cierres de novedades y bloqueo quincenal de asistencia.
- **Producción**: destajo colectivo (servicios del día, bolsa a repartir y valor por trabajador).
- **Quincena Excel**: quincena que trae el Excel de nómina para cada operación.
- **Informes Disciplinarios**: registro y seguimiento de informes disciplinarios.
- **Reportes e Indicadores**: indicadores de operaciones.

Lo que cada usuario ve dentro de una pestaña depende de su nivel de acceso (todas las operaciones, su regional o sus operaciones).
