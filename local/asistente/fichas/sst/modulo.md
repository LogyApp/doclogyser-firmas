---
clave: sst/modulo
modulo: sst
ruta: /sst
tipo: modulo
titulo: Módulo de SST — visión general
revisor_area: sst
fuente: src/views/sst/index.html, migraciones/2026-10-25_maestro_menu.sql, src/renderers/*.js
---
El módulo de Seguridad y Salud en el Trabajo (SST) gestiona los registros y firmas de SST de los trabajadores. Pestañas (cada una visible según el rol):

- **Evaluación SST / Inducción y Reinducción**: evaluaciones de conocimiento y seguridad (Evaluación de Inducción y Comprobante de Inducción).
- **Capacitación**: capacitaciones de SST, evaluaciones y banco de temas y preguntas.
- **Participación**: registro y control de firmas de asistentes en capacitaciones y charlas.
- **Prueba de Consumo**: consentimientos informados y pruebas de alcohol y drogas.
- **Compromisos SST**: normas de seguridad laboral y compromisos con flujo de triple firma.
- **Análisis de Riesgo (ARO)** y **Seguridad Vial (PESV)**.
- **Gestión médica — Casos Médicos e Incapacidades**: control de restricciones laborales, incapacidades y casos médicos agrupados por trabajador. Contiene datos de salud.
- **Inspecciones de Vehículos**: control preoperacional de medios de transporte y equipos (motos, carros, camiones, montacargas, transpaletas y transporte público).
- **ATS**: control semanal de Análisis de Trabajo Seguro en muelles de cargue y descargue, para estibador manual y eléctrico (formato SST-F-036 v02).

Los documentos firmados (ARO, PESV, EVIN, INGE, compromisos, capacitaciones, pruebas de consumo) quedan como PDF en la carpeta de documentos del trabajador.
