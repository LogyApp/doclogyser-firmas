---
clave: talenthub/modulo
modulo: talenthub
ruta: /talenthub
tipo: modulo
titulo: Módulo TalentHub — visión general
revisor_area: talenthub
fuente: src/views/talenthub/index.html, migraciones/2026-10-25_maestro_menu.sql, migraciones/2026-10-27_talenthub_parametros_menu.sql, app.js
---
TalentHub gestiona la selección y vinculación de personal. Pestañas (cada una visible según el rol):

- **Requisiciones** (/talenthub?tab=Requisiciones): requisiciones de personal que piden las operaciones. Los plazos (ANS) para que Selección cubra la vacante se configuran en Config_Parametros talenthub / Requisiciones.
- **Aspirantes & Hojas de Vida** (/talenthub?tab=Aspirantes): aspirantes y su hoja de vida: datos y contacto, requisición, documentos, experiencia, educación, referencias, familia y emergencia, seguridad y metas. El panel del aspirante permite seguir su proceso hasta la contratación.
- **Sociodemográfica y Vinculación** (/talenthub?tab=Sociodemografica): información sociodemográfica y vinculación de los trabajadores.
- **Integridad de Identificación** (/talenthub?tab=Integridad): revisión de la integridad de los datos de identificación.
- **Registro de Participación / Asistencia**: registros de asistencia y evaluación de eficacia.
- **Parámetros** (/talenthub?tab=Parametros): reglas de negocio del módulo (Config_Parametros), para los roles autorizados.

**Notificación de ingreso:** al finalizar la contratación en Selección se envía la notificación de nuevo ingreso al grupo que corresponde al cargo (Config_Cargo_Laboral.Notificar).

**Reingresos:** las solicitudes de reingreso pasan a Jurídica; el sistema le recuerda las pendientes según los días configurados en Config_Parametros talenthub / Reingresos.
