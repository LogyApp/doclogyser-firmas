# Revisión de seguridad: de `?usuario=` a sesiones reales

> Estado: **borrador para revisión de William** · Rama `claude/seguridad-sesiones` · Solo documento, sin cambios de código ni de base de datos.

## 1. Resumen

Hoy la aplicación **no tiene inicio de sesión**. El usuario se identifica con su `ID` de `Maestro_Usuarios`, que viaja en la URL (`?usuario=`) o en el cuerpo de la petición (`usuario`, `usuarioId`, header `x-usuario`). El servidor busca ese ID en `Maestro_Usuarios` y en `Maestro_Menu` para saber el rol y los permisos, pero **nunca comprueba que quien hace la petición sea esa persona**.

Consecuencias:

1. **Suplantación:** quien conozca o adivine un ID de usuario con rol alto (por ejemplo `Sistema`, que aparece como valor por defecto en `public/js/app-launcher-profile.js`) puede hacer todo lo que ese rol permite.
2. **Rutas sin ninguna validación:** hay rutas internas que no piden ni usuario. Las más delicadas están en Cesantías (sección 4.2) y en LogySign (sección 4.1).
3. **Datos de trabajadores accesibles por cédula:** varias rutas «públicas» devuelven datos personales con solo conocer el número de cédula.

Lo que **sí** está bien y hay que conservar: los enlaces de firma del trabajador por token (JWT con `jti` guardado en base y vencimiento, o `uuid` en `Dynamic_Logysign.token` con `token_expira`). Son públicos a propósito y el plan no los toca.

### Cómo se hizo el inventario (y sus límites)
- Lectura completa de `app.js`, `src/routes/logysign.js`, `registrologysign.js`, `formcesantias.js`, `firmarcesantias.js`, `autorizarcesantias.js`, `empleado.js` y las rutas de Cesantías en `nomina.js`; lectura parcial de otros módulos.
- Escaneo automático (script heurístico) de las **863 rutas** en `src/routes/*.js`. Marca «sin validación aparente» si el cuerpo de la ruta no menciona `Maestro_Usuarios`, funciones `acceso*`/`computarAcceso*`/`usuarioLogysign`/`accesoSeccion` ni validación de token. **Da falsos positivos** (rutas que validan en un `router.use`, en un middleware o en un servicio) **y falsos negativos** (rutas que «reciben usuario» pero solo para guardarlo como autor). Úsese como mapa de dónde mirar, no como veredicto. Cada ruta marcada hay que confirmarla al migrar el módulo.
- No se ejecutó nada contra la base de datos ni se probó la aplicación.

## 2. Cómo se identifica al usuario hoy

| Mecanismo | Dónde | Comentario |
|---|---|---|
| `?usuario=<ID>` en la URL de la página | casi todos los módulos internos (`/nomina`, `/logysign`, `/cloud-docs`, …) | Las páginas HTML reciben el ID y lo reenvían en cada llamada a la API (`public/js/*.js` lo leen de `location.search` o de `window.CONFIG.usuarioId`). |
| `usuario` / `usuarioId` en `req.query` o `req.body` | APIs internas | Se valida contra `Maestro_Usuarios` (existe y rol) y `Maestro_Menu` (`accesoSeccion`, `computarAccesoNomina`, `usuarioLogysign`…). |
| Header `x-usuario` | `nomina.js` (asistencia), `ats.js`, `educativo.js`, `directoriocorporativo.js` | Igual de falsificable. |
| Token firmado del trabajador | `/logysign/sign/:token`, `/firmar-*/:id?token=`, `/autorizar-cesantias/:id?token=`, `/doclogyser/...`, ATS `firmar-info` | **Legítimo.** JWT (`src/services/token.js`) o UUID con vencimiento. |
| Cédula en la URL | `/formcesantias/api/trabajador/:identificacion`, `/empleado/api/ingresar/:identificacion`, `/actualizardatos/api/trabajador/:identificacion`… | Autogestión del colaborador sin ninguna prueba de identidad. |
| Nada | ver sección 5 | |

`jsonwebtoken` ya es dependencia (solo para tokens de firma). **No existe** `express-session`, `cookie-parser` ni ruta de login.

## 3. Totales del escaneo por archivo de rutas

(Heurístico, ver límites en la sección 1.)

| Archivo de rutas | Rutas | Reciben usuario | Sin validación aparente | Con token |
|---|---:|---:|---:|---:|
| facturacion.js | 119 | 89 | 25 | 0 |
| seleccion.js | 29 | 20 | 23 | 0 |
| ats.js | 21 | 3 | 17 | 1 |
| descuentonomina.js | 18 | 7 | 12 | 0 |
| actas.js | 28 | 26 | 10 | 0 |
| compromisosst.js | 24 | 17 | 10 | 4 |
| nomina.js | 63 | 26 | 10 | 0 |
| documentClassifier.js | 9 | 0 | 9 | 0 |
| inventario.js | 46 | 43 | 9 | 0 |
| pruebaconsumo.js | 21 | 14 | 9 | 0 |
| capacitacionsst.js | 24 | 16 | 8 | 0 |
| cargosFunciones.js | 8 | 0 | 8 | 0 |
| formcesantias.js | 8 | 0 | 8 | 0 |
| logysign.js | 14 | 6 | 8 | 3 |
| casosmedicos.js | 23 | 13 | 7 | 1 |
| empleado.js | 7 | 0 | 7 | 0 |
| tickets.js | 17 | 11 | 7 | 1 |
| cajaoperativa.js | 35 | 30 | 6 | 0 |
| directoriocorporativo.js | 7 | 5 | 6 | 0 |
| registrologysign.js | 11 | 11 | 6 | 0 |
| evaluacionsst.js | 17 | 13 | 5 | 0 |
| formretiro.js | 11 | 10 | 5 | 0 |
| talenthub.js | 34 | 33 | 5 | 0 |
| reciboPublico.js | 4 | 0 | 4 | 0 |
| actualizardatos.js | 3 | 0 | 3 | 0 |
| docinicial.js | 3 | 3 | 3 | 0 |
| aro.js | 8 | 6 | 2 | 3 |
| bloqueodatos.js | 7 | 5 | 2 | 0 |
| entrevistasRetiro.js | 4 | 0 | 2 | 0 |
| evin.js | 8 | 6 | 2 | 3 |
| inge.js | 8 | 6 | 2 | 3 |
| movilidadyriesgo.js | 6 | 4 | 2 | 0 |
| participacion.js | 21 | 17 | 2 | 2 |
| perfil.js | 5 | 5 | 2 | 0 |
| pesv.js | 8 | 6 | 2 | 3 |
| reportes.js | 2 | 0 | 2 | 0 |
| solicitudes.js | 13 | 10 | 2 | 0 |
| admin.js | 13 | 3 | 1 | 0 |
| biometrico.js | 6 | 1 | 1 | 0 |
| clouddocs.js | 28 | 27 | 1 | 0 |
| dev.js | 1 | 0 | 1 | 0 |
| formtraslado.js | 4 | 3 | 1 | 0 |
| integridad.js | 4 | 4 | 1 | 0 |
| pazysalvoarea.js | 4 | 0 | 1 | 3 |
| sst.js | 13 | 11 | 1 | 0 |
| auditoria.js | 5 | 2 | 0 | 0 |
| autorizarcesantias.js | 2 | 0 | 0 | 2 |
| configuracion.js | 10 | 2 | 0 | 0 |
| contabilidad.js | 14 | 14 | 0 | 0 |
| dotacionley.js | 9 | 9 | 0 | 0 |
| evaluacionretiro.js | 2 | 0 | 0 | 2 |
| firma.js | 2 | 0 | 0 | 2 |
| firmarcertificadoretiro.js | 2 | 0 | 0 | 2 |
| firmarcesantias.js | 2 | 0 | 0 | 2 |
| firmarenuncia.js | 2 | 0 | 0 | 2 |
| firmarexamenegreso.js | 2 | 0 | 0 | 2 |
| formclouddocs.js | 7 | 7 | 0 | 0 |
| formvalidarcap.js | 3 | 3 | 0 | 0 |
| gestionarretiro.js | 6 | 6 | 0 | 0 |
| informesDisciplinarios.js | 14 | 14 | 0 | 0 |
| pazysalvo.js | 2 | 0 | 0 | 2 |
| produccion.js | 10 | 0 | 0 | 0 |
| quincenaExcel.js | 2 | 0 | 0 | 0 |
| **Total** | **863** | **567** | **260** | |


## 4. Prioridad 1 — LogySign y Cesantías

### 4.1 LogySign

**Rutas públicas legítimas (se quedan públicas; protegidas por token):**

| Ruta | Protección actual | Observación |
|---|---|---|
| `GET /logysign/sign/:token` | `token` en `Dynamic_Logysign`, `estado='PENDIENTE'`, `token_expira` | Correcta. |
| `POST /logysign/api/firmar` | Igual (token en el cuerpo) | Correcta. Con `usarFirmaReciente` usa la cédula del propio registro, no la del cuerpo. |
| `GET /logysign/api/firma-reciente?token=` | Token vigente; devuelve la firma de ese trabajador | Correcta (el código ya documenta que antes bastaba la cédula). |
| `POST /logysign/api/apertura` | Registra apertura por token; solo guarda fecha/IP/navegador | Aceptable. |

**Rutas que hoy son públicas pero deberían ser de token o de sesión:**

| Ruta | Problema | Propuesta |
|---|---|---|
| `GET /logysign/api/pdf/:id` | Sin token ni usuario. Sirve el **PDF original** de cualquier registro por `id`. El `id` es un UUID (difícil de adivinar, pero aparece en URLs, correos y respuestas de otras rutas). La página de firma lo usa (`originalPdfUrl`). | Exigir `?token=` del enlace PENDIENTE vigente **o** sesión con acceso a LogySign y registro en su alcance (`obtenerRegistroVisible`). |
| `GET /logysign/api/signed-pdf/:id` | Sin token ni usuario. Sirve el **PDF firmado** (documento laboral con firma y cédula). | Solo sesión con acceso al registro. Si el trabajador necesita ver su copia, token de un solo uso/corto aparte. |
| `GET /logysign/api/config-docs` | Sin validación; lista `Config_Doc_Trabajador`. | Sesión con acceso a LogySign (baja gravedad). |
| `GET /logysign/api/motivos` | Sin validación (`idConfigDoc`). | Sesión con acceso a LogySign (baja gravedad). |

**Rutas internas que sí validan, pero por un ID falsificable** (`usuarioLogysign(usuario)` comprueba que el ID existe y que su rol tiene LogySign en `Maestro_Menu`; no que el solicitante sea esa persona):
`GET /logysign/` · `/api/search-trabajadores` · `/api/vinculacion` · `/api/motivos-retiro` · `POST /api/validar-retiro` · `POST /api/enviar` (usa `usuarioId` del cuerpo y **crea registros, envía correos y puede confirmar retiros** en nombre de ese usuario).

**`registrologysign.js`** (todas reciben `usuario` y pasan por `usuarioLogysign`/`obtenerRegistroVisible`, que además revisa el alcance del rol):
`/api/parametros`, `/api/registros`, `/api/vista-previa/:id`, `POST /api/reenviar`, `/api/update-causa`, `/api/actualizar-contacto`, `DELETE /api/eliminar/:id` (**borra PDFs en el bucket y filas**), `POST /api/no-firma`, `GET /api/soporte/:id`, `POST /api/soporte/:id/regenerar`.
Riesgo: quien suplante a un usuario con rol que elimina firmados (por defecto `Sistema`) puede borrar evidencia. Con sesión, el `usuario` sale de la cookie y estos controles pasan a ser efectivos.

> Nota: `src/routes/logysign.js` ejecuta `ALTER TABLE` al cargar el módulo (tres bloques «Preventively check and add…»). No es un hueco de acceso, pero va contra la regla de `migraciones/` del `CLAUDE.md`; conviene pasarlo a un `.sql` en otra tarea.

### 4.2 Cesantías

**Públicas legítimas (con token):** `GET/POST /firmar-cesantias/:idVinculacion?token=` (`validarTokenCRS`) y `GET/POST /autorizar-cesantias/:idVinculacion?token=` (`validarTokenAutCesantias`). Se quedan.

**Autogestión del colaborador, sin token ni sesión** (`/formcesantias/*` y el alias `/empleado/formcesantias/*`): `GET /api/trabajador/:identificacion`, `GET /api/firma-previa/:identificacion`, `POST /api/solicitar`. Cualquiera con una cédula obtiene datos del trabajador y su firma previa, y puede **radicar una solicitud de cesantías a su nombre** (se registra como usuario «Autogestión Colaborador» con la IP). Es público por diseño; lo que falta es una prueba de identidad del colaborador (ver Etapa 5).

**Portal del empleado** (`empleado.js`): `GET /empleado/api/ingresar/:identificacion` devuelve `idVinculacion`, nombre, cargo, operación y estado solo con la cédula, y `GET /empleado/api/datos?idvinculacion=` devuelve los datos del portal con solo ese ID. Es la «entrada» del portal y hoy no hay verificación.

**Rutas internas de Nómina › Cesantías** (`nomina.js`, líneas ~2617–2890). Aquí está el hueco más serio:

| Ruta | Validación actual |
|---|---|
| `GET /nomina/api/cesantias` (listado) | `usuario` + `computarAccesoNomina` (falsificable) |
| `POST /nomina/api/cesantias/:id/estado` | `usuario` existe en `Maestro_Usuarios`; el rol se verifica en el servicio (falsificable) |
| `POST /nomina/api/cesantias/:id/tramitar`, `DELETE /nomina/api/cesantias/:id`, `…/documentos`, `…/recordar-juridica` | rol según `usuario` (falsificable) |
| **`GET /nomina/api/cesantias/:id`** | **Ninguna.** Devuelve el detalle completo de la solicitud (datos personales, montos, documentos de soporte) con solo el `id`. |
| **`GET /nomina/api/cesantias/colaboradores?q=`** | **Ninguna.** Búsqueda de colaboradores. |
| **`GET /nomina/api/cesantias/trabajador/:identificacion`** y **`/firma-previa/:identificacion`** | **Ninguna.** Datos del trabajador y su firma por cédula. |
| **`POST /nomina/api/cesantias`** | Lee `usuario` del cuerpo y **no lo valida** antes de crear la solicitud. |
| **`POST /nomina/api/cesantias/:id/firma`** | **Ninguna.** Registra una firma de trabajador sobre la solicitud con solo el `id`. |
| **`POST /nomina/api/cesantias/:id/generar-pdf`** | `usuario` del cuerpo, con valor por defecto `'sistema'`; no se valida. |
| `GET /nomina/api/cesantias/motivos`, `/fondos`, `/ciudades-operacion` | Ninguna (catálogos; baja gravedad). |

Además `GET /nomina/api/cesantias` tiene una lista **fija en el código** de roles de respaldo (`Nomina`, `Sistema`, `Juridica`, …), que contradice la regla de `Config_Parametros`/`Maestro_Menu_Nomina` del `CLAUDE.md`. Se anota, pero no se mezcla con esta migración.

## 5. Otras rutas sin validación aparente (a confirmar módulo por módulo)

Del escaneo, lo más llamativo (no exhaustivo):

- **`document-classifier`**: las 9 rutas sin validación (incluye `POST /api/errors/delete`, `/api/correct`, `/api/classify`, `GET /api/search-worker/:identificacion`).
- **`cargos-funciones`** (`cargosFunciones.js`): 8 rutas sin validación, incluyendo `PUT` y `POST …/publicar`, que modifican manuales de funciones. (Hay que confirmar si se montan bajo otro módulo con control previo.)
- **`ats`**: 17 de 21 rutas sin validación aparente, incluyendo `DELETE /api/registro/:id` y las de firma/notificación (algunas son por token de trabajador, ver `firmar-info`).
- **`descuentonomina`**: `PUT/DELETE /api/prueba/:id`, `…/regenerar-token`, `…/enviar-enlace`, `…/no-firma`, `…/generar-pdf` sin validación aparente. `regenerar-token` y `enviar-enlace` son especialmente sensibles porque emiten enlaces de firma.
- **`seleccion`**: `POST /actualizar-contacto`, `/api/classify-doc`, `/api/confirm-doc`, `/firmar/:uuid/:idConfigDoc` (esta última probablemente es de token/uuid del candidato: confirmar).
- **`directorio-corporativo`**: `POST /api/sincronizar` sin validación.
- **`cajaoperativa`**: `/reembolso` y `POST /api/reembolsos/solicitar-publico` (públicas por diseño, confirmar), pero `GET /api/reembolsos/gasto-trabajador/:id` y `PUT …/firmar-gasto-trabajador/:id` también sin validación aparente.
- **`recibo/servicio` públicos** (`reciboPublico.js`, montado en `/`): `POST /guardar-firma` no tiene sesión; ya valida el `idServicio` y es idempotente. Probablemente público por diseño (el cliente firma recibido): mantener, evaluar con token.
- **`entrevistas-retiro`**: notificaciones sin validación aparente. **`actualizardatos`**: las 3 rutas por cédula. **`reportes`**: `GET /reportes/api` entrega las URLs de Data Studio de cada operación sin validación. **`pazysalvo-area`**: `GET /:idPz`. **`tickets`**: catálogos y `calificar` (públicos por diseño, confirmar).
- **`/dev`**: `GET /dev/token/:proceso/:id` genera tokens de firma para cualquier proceso e id. Solo se monta si `NODE_ENV !== 'production'`, y el `Dockerfile` fija `NODE_ENV=production`, así que **hoy está cerrado en Cloud Run**. Riesgo: que alguien corra la app en un entorno sin esa variable. Mejor eliminarla o protegerla con `ADMIN`.

## 6. Plan por etapas

Principios: (a) compatible con el flujo actual mientras se migra, (b) no tocar los enlaces por token, (c) cada etapa se puede desplegar y revertir sola, (d) cambios de base de datos solo en `migraciones/` y con tu confirmación, (e) todo pasa primero por la URL de prueba `digital-logyser-prueba`.

### Etapa 0 — Decisiones previas (tú decides)
1. **¿Cómo van a probar quién es el usuario?** Hay que elegir una de estas opciones, porque define todo lo demás:
   - **A. Contraseña propia** en `Maestro_Usuarios` (hash con `scrypt`/`bcrypt`; requiere columna nueva y flujo de cambio/recuperación).
   - **B. Google Workspace / SSO** de Logyser (OAuth). Sin contraseñas que custodiar; depende de que el `Email` de `Maestro_Usuarios` coincida con la cuenta corporativa.
   - **C. Enlace mágico por correo** (token de un solo uso al `Email` del usuario). Más simple de construir; depende del correo.
   - Recomendación: **B** si todos tienen cuenta corporativa; si no, **C** como arranque rápido y **A** después si hace falta.
2. **¿Desde dónde entran hoy los usuarios?** Si hay un portal o lanzador externo que arma los enlaces `?usuario=…` (hay un `app-launcher-profile.js`), hay que saber quién lo mantiene, porque tendrá que apuntar al login.
3. Duración de sesión (sugerido: 8–12 h con renovación por actividad) y si se permite una sola sesión por usuario.

### Etapa 1 — Infraestructura de sesión (sin cambiar el comportamiento)
- Agregar `express-session` (o cookie firmada propia con `jsonwebtoken`, que ya está instalado) con cookie `HttpOnly; Secure; SameSite=Lax`, secreto en variable de entorno (`SESSION_SECRET`, nunca en el repo).
- **Almacén de sesiones:** Cloud Run puede tener varias instancias, por lo que la memoria del proceso no sirve. Opciones: (i) **cookie firmada sin estado** que guarda solo `usuarioId` y vencimiento (más simple, sin tabla nueva), o (ii) tabla `Sesiones` en MySQL (permite cerrar sesiones a la fuerza; requiere migración).
- Middleware `identificarUsuario(req)` que fija `req.usuarioId` así: **1)** de la sesión si existe; **2)** si no, del `?usuario`/`usuario`/`x-usuario` (modo compatible) y lo registra en un log con la ruta (para saber qué se sigue usando).
- Todavía **sin bloquear nada**. Se despliega a prueba y debe comportarse igual que hoy.

### Etapa 2 — Inicio de sesión y entrada compatible
- Rutas `/login`, `/logout` y (según etapa 0) el callback de SSO o el enlace mágico.
- Compatibilidad de entrada: si llega `GET /<modulo>?usuario=X` **sin sesión**, se manda a `/login` y, al autenticarse, se redirige al módulo. Si hay sesión y `X` ≠ usuario de la sesión, **gana la sesión** (se ignora `X` y se registra el intento).
- Las páginas HTML dejan de recibir el ID por URL: `window.CONFIG.usuarioId` lo inyecta el servidor desde la sesión. Los `public/js/*.js` que leen `?usuario=` siguen funcionando mientras tanto.
- Fecha de corte para actualizar el lanzador/enlaces externos.

### Etapa 3 — Cerrar los huecos sin validación (por orden de riesgo)
Se cambia primero **lo que hoy no valida nada**, porque ahí no hay nada que romper para quien ya iba bien:
1. **Cesantías internas** (`nomina.js`): `GET /api/cesantias/:id`, `/colaboradores`, `/trabajador/:id`, `/firma-previa/:id`, `POST /api/cesantias`, `/:id/firma`, `/:id/generar-pdf` → exigir sesión + `computarAccesoNomina('Cesantias')`.
2. **LogySign**: `/api/pdf/:id` (token **o** sesión con alcance), `/api/signed-pdf/:id`, `/api/config-docs`, `/api/motivos` (sesión). Antes de cerrar `/api/pdf/:id` hay que añadir `?token=` a `originalPdfUrl` en `sign.html` para no romper los enlaces de firma.
3. `document-classifier`, `cargos-funciones`, `descuentonomina` (emisión de enlaces), `directorio-corporativo/sincronizar`, `cajaoperativa` (rutas internas), `reportes/api`, `/dev`.
4. Revisar cada ruta marcada en la sección 5 y clasificarla: *interna* (sesión), *pública por token* (token) o *pública por diseño* (se documenta).

Cada ruta nueva protegida usa un middleware `exigirSesion` y, cuando aplica, el helper de acceso que ya existe (`usuarioLogysign`, `computarAccesoNomina`, `accesoSeccion`), **pero leyendo el usuario de `req.usuarioId`**, no de `req.query/body`.

### Etapa 4 — Migrar módulo por módulo al usuario de la sesión
- Orden sugerido: **LogySign + registros → Cesantías/Nómina → Cloud Docs → Talenthub/Selección → SST → Facturación/Contabilidad/Inventario → resto**.
- En cada módulo: reemplazar `req.query.usuario`/`req.body.usuario` por `req.usuarioId`; el campo del cliente se ignora (no se borra todavía para no romper pantallas viejas).
- **Interruptor** en `Config_Parametros` (por ejemplo `Seguridad / Sesiones / Exigir sesión en <módulo>`, con `Descripcion`) para activar el modo estricto módulo por módulo y poder volver atrás sin redeploy. Esa fila se crearía con migración, con tu confirmación.
- Pruebas por módulo en la URL de prueba antes de pasar a `main`.

### Etapa 5 — Autogestión del colaborador (rutas públicas por cédula)
Para `/formcesantias`, `/empleado/api/ingresar`, `/actualizardatos`, `/cajaoperativa/reembolso`: añadir una prueba de identidad simple y configurable en `Config_Parametros` — por ejemplo cédula + fecha de ingreso o de nacimiento, o un código enviado al celular/correo registrado — y limitar intentos (rate limit por IP y por cédula). Los datos que hoy devuelve la ruta (firma previa, cargo, operación) se entregan **solo después** de pasar esa verificación. Se necesita tu decisión sobre qué dato usar.

### Etapa 6 — Apagar el modo compatible
- Cuando el log de la Etapa 1 muestre que ya nadie usa `?usuario=` sin sesión: quitar el modo compatible y el parámetro `usuario` de las APIs y de los `public/js`.
- Endurecimiento adicional: cabeceras (`helmet`), límite de peticiones (`express-rate-limit`) en login y en rutas públicas, cookies `Secure`, rotación de `SESSION_SECRET` y `JWT_SECRET`, y registro de accesos en `Auditoria_Cambios`.

### Cosas que NO se tocan
- `GET /logysign/sign/:token`, `POST /logysign/api/firmar`, `/api/firma-reciente`, `/api/apertura`, `/firmar-*`, `/autorizar-cesantias`, `/doclogyser/*` y demás enlaces por token del trabajador: mismo comportamiento, mismos vencimientos.
- `src/services/token.js` y la generación de enlaces en correos y WhatsApp.
- El comportamiento de los trabajos programados (`DISABLE_BACKGROUND_JOBS`).

### Riesgos a vigilar
- **Cloud Run con varias instancias:** la sesión debe ser sin estado o en base de datos, no en memoria.
- **Iframes:** hay páginas embebidas (ver comentario de `trust proxy` en `app.js`); `SameSite=Lax` puede bloquear la cookie dentro de un iframe de otro dominio. Hay que probar los lugares donde se incrusta la app.
- **Descargas de PDF y vistas previas** abiertas en pestañas nuevas: llevan la cookie, pero cualquier enlace que hoy trae `?usuario=` en el correo dejará de dar acceso sin login (es el comportamiento deseado).
- **Usuario `Sistema`:** hay llamadas internas que usan `'sistema'` como usuario (ej. `generar-pdf`). Hay que separar «proceso interno» de «persona».
- **Correos existentes** con enlaces `?usuario=` quedarán apuntando al login.

## 7. Por dónde empezar (propuesta)

1. **Decidir el método de identificación** (Etapa 0, punto 1).
2. En paralelo y sin esperar esa decisión, se puede hacer la **Etapa 3 punto 1 y 2 en versión mínima**: las rutas de Cesantías internas que hoy no validan nada y los PDF de LogySign. Aun con el `?usuario=` falsificable, exigir al menos un usuario válido con acceso a la sección sube el costo de un ataque casual y es un cambio pequeño.
3. Luego Etapas 1 → 2 → resto.

**William:** por favor revisa y dime (1) qué método de login prefieres, (2) si arrancamos por el parche mínimo de Cesantías/LogySign mientras tanto, y (3) qué datos usamos para verificar al colaborador en la autogestión.
