---
clave: nomina/otras-pestanas
modulo: nomina
tipo: pantalla
titulo: Nómina · Traslados, Cesantías, Asistencia, Biométrico, Bloqueo, Producción y Quincena Excel
revisor_area: nomina
fuente: src/views/nomina/index.html, app.js, migraciones/2026-11-05_nomina_menu_asistencia.sql
---
**Traslados** (/nomina?tab=traslados): documentos de traslado de operación de los trabajadores. Un traslado con fecha futura cambia la Operación del trabajador automáticamente el día del traslado (el sistema lo revisa cada hora).

**Cesantías** (/nomina?tab=cesantias): gestión, radicación y flujo de validación y pago de las solicitudes de retiro de cesantías. Los motivos de solicitud y los fondos se configuran en el sistema.

**Asistencia y Novedades** (/nomina?tab=asistencia): registro diario de colaboradores por operación y reporte de novedades por rango de fechas (incapacidades, vacaciones, permisos). Los días hacia atrás y hacia adelante que se permiten registrar se configuran en Config_Parametros nomina / Asistencia (por ejemplo, Dias_Maximos_Pasados y Dias_Maximos_Futuros_Novedades). Cuando la quincena está bloqueada, no se pueden modificar sus registros.

**Biométrico y Asistencia** (/nomina?tab=biometrico): control de asistencia facial, recorridos GPS y auditoría de la distancia a la operación asignada.

**Bloqueo de Datos** (/nomina?tab=bloqueo): historial de cierres de novedades y bloqueo quincenal de asistencia. Una vez bloqueado el periodo, sus datos quedan cerrados para edición.

**Producción** (/nomina?tab=produccion): destajo colectivo. Para cada operación y día muestra el valor de los servicios, el valor del día, los trabajadores que asistieron, el promedio por trabajador y lo que quedó sin repartir. Toma servicios con Forma de Pago 1, 2 o 3 según el día de Hora Inicio; la bolsa es el valor de los servicios por el ASIGNADO del área. El rango máximo de consulta es de 62 días. Subpestañas: Registros, Áreas y Valor fijo Nómina.

**Quincena Excel** (/nomina?tab=quincenaexcel): define qué quincena trae el Excel de nómina (Power Query) para cada operación. El Excel filtra el año.

**Informes Disciplinarios**: registro y seguimiento de informes disciplinarios con evidencias y documento PDF.
