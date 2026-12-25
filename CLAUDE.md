# Instrucciones para asistentes de IA — doclogyser-firmas

Estas reglas aplican a cualquier asistente de IA que trabaje en este repositorio
(Claude en Visual Studio Code, Claude web, u otros). Léelas antes de cambiar código.

## 1. Flujo de trabajo obligatorio

`main` es **producción**: cada push a `main` despliega automáticamente en Cloud Run
(`digital-logyser`, us-east1, y `nomina-logyser`, us-central1).

El flujo depende de **dónde** se está trabajando. En los dos casos, al terminar
todo debe quedar en `main`, para que al pasar del PC al celular (o al revés) no
haya cambios a medias.

### A. En el PC de William (carpeta local, Claude en Visual Studio Code)
Se trabaja **directo en `main`**, en la carpeta principal del repositorio.
1. Antes de empezar: `git status`. Si hay cambios sin guardar o la carpeta está en
   otra rama, **avisa a William y no los descartes**. Si está limpia:
   `git checkout main && git pull`.
2. **No crees ramas ni copias aparte (worktrees).** Una sola sesión de IA trabaja en
   la carpeta a la vez.
3. Haz los cambios y explica cómo probarlos localmente:
   `$env:DISABLE_BACKGROUND_JOBS="true"; node app.js` (PowerShell). El `.env` local
   apunta a la **base de datos de producción**, y sin ese interruptor correrían las
   tareas programadas (PDF, correos) contra datos reales.
4. **Solo cuando William confirme que lo probó**, haz commit en `main` y
   `git push origin main` (se despliega a producción en ~10 min).

### B. Desde el celular (Claude en la nube, sin acceso a la carpeta local)
Se trabaja **por ramas**, nunca directo en `main`.
1. Parte del último `main` y crea una rama con el prefijo **`claude/`** (obligatorio),
   por ejemplo `claude/nomina-activos-parametros`.
2. Haz los cambios y los commits en esa rama, y súbela: `git push -u origin claude/<tema>`.
3. Al subir una rama `claude/...`, Cloud Build la despliega sola en el servicio de
   **prueba** `digital-logyser-prueba`:
   https://digital-logyser-prueba-aqckcbqh4q-ue.a.run.app
   (tarda ~10 min; el activador solo escucha ramas que empiezan por `claude/`).
4. Abre un **pull request** hacia `main` explicando qué cambia, y pide a William que
   lo pruebe en la URL de prueba.
5. **Solo cuando William lo confirme**, se fusiona a `main`.

### Sobre la URL de prueba
- Usa la **misma base de datos de producción**: lo que se guarde ahí es real.
- Tiene `DISABLE_BACKGROUND_JOBS=true`: no corren las tareas programadas
  (`setInterval` en `app.js`). Toda tarea programada nueva debe ir dentro del bloque
  que respeta ese interruptor.

## 2. Cambios en la base de datos
- Todo cambio (crear tablas, columnas, filas de `Config_Parametros` o `Maestro_Menu`) va
  en un archivo `.sql` dentro de `migraciones/`, con fecha en el nombre
  (`AAAA-MM-DD_descripcion.sql`) y escrito para poder ejecutarse más de una vez
  (`INSERT ... WHERE NOT EXISTS`, `INSERT IGNORE`, `CREATE TABLE IF NOT EXISTS`).
- La IA ejecuta la migración en la base de datos (ya no se corre desde Cloud Shell),
  siempre revisando antes qué hace el archivo. La base es la de **producción**: lo que se
  ejecute es real.
- **Desde el PC local (flujo A), la IA tiene autorización para agregar o editar** sin
  esperar confirmación: crear tablas o columnas (`CREATE TABLE`, `ALTER ... ADD`,
  `ALTER ... MODIFY`), insertar filas (`INSERT`) y editar filas (`UPDATE` con `WHERE`
  preciso). Antes de un `UPDATE` o `ALTER ... MODIFY`, revisa cuántas filas o qué datos
  afecta; después, cuéntale a William qué cambió.
- Para **borrar** (`DROP`, `DELETE`, `TRUNCATE`, `ALTER ... DROP`) o cualquier cambio que haga
  perder datos, avísale a William qué se pierde y espera su confirmación expresa antes de
  ejecutarlo. Antes de borrar una tabla, guarda una copia de respaldo.
- Desde el celular (flujo B) no se ejecuta nada en la base sin confirmación de William.
- Después de ejecutarla, verifica el resultado (filas insertadas, comparativo) y cuéntaselo.

## 3. Configuración en tablas, no en el código
- Las reglas de negocio (roles con permiso, destinatarios de correos, cargos,
  operaciones, límites, interruptores) van en **`Config_Parametros`**
  (`Modulo`, `Seccion`, `Concepto`, `Condicion`, `Parametro`, `Descripcion`), no fijas en el código.
  Ejemplos ya implementados: `nomina/Retiros` (`configRetiro.js`),
  `nomina/Traslados` (`configTraslados.js`), `nomina/Cesantias`,
  `talenthub/Requisiciones`, `talenthub/Sociodemografica` (`notificacionIngreso.js`).
- **Toda fila nueva de `Config_Parametros` lleva `Descripcion`**: una frase corta (máx. 500
  caracteres) que explique para qué sirve, qué controla y, si aplica, qué pasa si se deja vacía.
  Inclúyela en el `INSERT` de la migración, por ejemplo:
  `INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)`.
  La columna se creó en `migraciones/2026-10-23_config_parametros_descripcion.sql`.
- Listas separadas por coma; comparación sin distinguir mayúsculas ni tildes.
- Si la fila no existe, el código usa un valor por defecto igual al comportamiento
  anterior, para que nada se rompa antes de ejecutar el SQL.
- Quién ve cada pestaña de Nómina y qué operaciones ve: `Maestro_Menu_Nomina`
  (vía `computarAccesoNomina`). No dupliques listas de roles para eso.
- Grupo de notificación de ingreso de cada cargo: `Config_Cargo_Laboral.Notificar`.

## 4. Correos de notificación
- Destinatarios **por Rol** (Email de `Maestro_Usuarios`), no correos escritos en el código.
- Auxiliar, AuxiliarR, Coordinador y CoordinadorR se resuelven según la Operación del
  trabajador (`resolverResponsablesRetiro` en `configRetiro.js`).
- Quien registra o ejecuta la acción va en copia.
- Encabezado: `encabezadoLogo(color)` con `attachments: [LOGO_HEADER_ATTACHMENT]`
  (azul corporativo oficial `#000b59` = `COLOR_ENCABEZADO_AZUL`).
- En correos internos (que no van al trabajador) se muestra el cargo del trabajador.
- Cada módulo tiene un interruptor `Habilitar notificaciones de correo en ...`.

## 5. Seguridad
- No subas al repositorio contraseñas, `.env`, llaves ni credenciales.
- **Toda API nueva exige sesión.** El personal del ERP: `requerirSesion()` o, para todo un
  router, `router.use('/api', requerirSesionApiSalvo([rutas públicas]))` (`src/middleware/sesion.js`).
  Las únicas rutas públicas son las que se abren por enlace con token (firmar, responder).
  El trabajador: `requerirSesionEmpleado()` y la cédula de `req.sesionEmpleado`, nunca de la URL.
- El usuario que hace la acción sale de la sesión (`req.query.usuario`, `req.body.usuario` y
  `x-usuario` se reemplazan solos). En rutas con archivos (multer) agrega
  `usuarioDeSesionEnCuerpo()` después de `upload.single(...)`.
- La revisión de seguridad de todos los módulos se terminó en diciembre de 2026 (fases 1 a 5:
  datos personales, identidad, Cloud Docs, enlaces públicos y refuerzos). Cada router protege
  su API con sesión; las únicas rutas abiertas son las de enlaces con token o UUID (firmas,
  portal del aspirante, reembolso del trabajador, calificar ticket, recibos). Al agregar una
  ruta pública, que use un token o un UUID aleatorio, nunca un número seguido ni una cédula.
- Límites comunes (`src/middleware/seguridad.js`): `limitarPorIp` para inicios de sesión y
  enlaces públicos, y `opcionesSubida()` en todo `multer` (tamaño, cantidad y tipo de archivo).

## 6. Estilos: iguales en todo el ERP
Toda página, pestaña, sección o módulo nuevo (incluido el módulo de IA: `src/views/ia`,
`public/js/ia-chat.js`, `public/js/ia-widget.js`) sigue estas reglas. **No inventes estilos propios.**
- **Base común:** carga `<link rel="stylesheet" href="/css/theme-tokens.css?v=N">` **antes** del
  `<style>` de la página (usa el mismo `?v=` que las demás páginas). Ahí están los colores, las
  sombras, los radios, el modo claro/oscuro (`data-theme`) y la fuente. Si cambias
  `theme-tokens.css`, sube el `?v=` en todas las páginas que lo cargan.
- **Letra:** solo **Inter**. Carga
  `https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap` y usa
  `font-family: var(--font-base)`. No uses Arial, Segoe UI, Outfit ni Plus Jakarta Sans. Para
  códigos o cifras en monoespaciado usa `var(--font-mono)`.
- **Colores por variable, no HEX fijos:** `--primary` (azul corporativo oficial **#000b59**),
  `--accent` (naranja, solo para la acción principal), `--success`, `--danger`, `--warning`,
  `--info` (y sus versiones `-soft`/`-dark`), `--bg`, `--card-bg`, `--bg-elevated`, `--text`,
  `--text-muted`, `--border`. Así funcionan el modo oscuro y el color que cada usuario elige.
- **Forma:** interfaz de tarjetas (`card`), plana y minimalista. Esquinas con `--radius-sm/md/lg`,
  sombras con `--shadow-sm/md/lg`, foco con `--focus-ring`, animaciones con `--transition`.
- **Tablas:** las cifras ya salen alineadas (`tabular-nums` en la base). Números a la derecha.
- **Densidad de las tablas:** cada usuario elige Cómoda o Compacta en Mi perfil (`data-densidad`
  en `<html>`, regla en `theme-tokens.css`). No uses `!important` en el `padding` de `td`/`th` de una
  tabla nueva, para no romperla. Una tabla que no deba cambiar (por ejemplo, un formato para imprimir)
  lleva la clase `no-densidad`.
- **Cargas sin pantalla en blanco (componente común "carga suave"):** carga
  `<link rel="stylesheet" href="/css/carga-suave.css?v=N">` y `<script src="/js/carga-suave.js?v=N"></script>`
  (en el `<head>`). Al cambiar de pestaña, filtro o página de una tabla, envuelve la carga:
  `CargaSuave.mostrar(contenedor, 'Cargando…')` antes del `fetch` y `CargaSuave.ocultar(contenedor)`
  en el `finally` (o `await CargaSuave.envolver(contenedor, () => cargar(), 'Cargando…')`). El
  contenedor es el `div` que envuelve la tabla o el panel, no un `<tbody>`. Para una tabla, lo más
  simple es `CargaSuave.tabla('idDeLaTablaOTbody', () => cargar(), 'Cargando…')`: busca solo el
  contenedor y, si se está escribiendo en un buscador, solo atenúa. `CargaSuave.tieneDatos(tbody)`
  dice si la tabla ya muestra datos (para no vaciarla). Así lo usan todos los módulos. **No vacíes la tabla
  ni pongas una fila "Cargando…" si ya tiene datos**: deja los anteriores atenuados hasta que
  lleguen los nuevos. Al escribir en Buscar usa `{ aviso: false }` / `{ fundido: false }`. Si la
  lista ya está cargada en el navegador, la búsqueda se filtra ahí, sin volver al servidor. La
  pantalla de carga completa solo se usa para acciones que guardan (eliminar, validar, generar PDF…).
  Ejemplo: `filtrar()` en `src/views/clouddocs/index.html`.
- **Tarjetas en el celular (componente común):** carga `<link rel="stylesheet" href="/css/tabla-tarjetas.css?v=N">`
  y `<script src="/js/tabla-tarjetas.js?v=N"></script>` en el `<head>` y agrega la clase `tarjetas-movil`
  a la tabla. En pantallas menores de 768 px cada fila se ve como tarjeta y arriba aparece el selector
  Tarjetas / Filas (se guarda en el equipo). Los nombres salen del `<thead>` solos (`<th data-label="...">`
  para cambiarlo); el título de la tarjeta es la primera columna con datos (o el `<th class="tt-titulo-col">`).
  Marcas en el `<th>`: `tt-ocultar` (esa columna no sale en la tarjeta), `tt-acciones` (botones al final)
  y `tt-sel` (casilla en la esquina). Si la tabla se crea con JS después de cargar la página, llama
  `TablaTarjetas.registrar(tabla)`.
  Para que la tarjeta muestre solo algunos datos, agrega también la clase `tt-campos` y al final de cada
  fila las celdas `<td class="tt-campo" data-label="Nombre">` (solo se ven en tarjetas); `.tt-siempre`
  deja visible otra celda, como los botones. Ejemplo: `CAMPOS_TARJETA` en `src/views/facturacion/index.html`.
  Variante **tipo contacto** (tarjeta baja: cuadro de color, dos o tres líneas y datos a la derecha):
  clase `tt-contacto` y una sola celda `<td class="tt-campo tt-contacto-celda">` con el HTML `.ttc`
  (ejemplos: `celdaContactoServicio` y `celdaContactoRecibo` en `src/views/facturacion/index.html`).
  Las acciones de una tarjeta van en el botón ⋯ (`.ttc-menu`), que abre `TablaTarjetas.abrirMenu(boton, items)`.
  Úsalo en las tablas que se consultan desde el celular; no en hojas de carga masiva ni de configuración.
- **Celular** (líderes en zonas industriales y trabajadores que firman): campos de al menos
  16 px, botones de al menos 44 px, buen contraste, sin transparencias ni grises claros sobre blanco.
- **Excepciones:** las plantillas de PDF y los correos (`src/services/email.js`) no usan la base
  común. En las páginas de firma, la vista previa `.documento` conserva la letra del PDF.
- **Rojos, verdes, amarillos y azules de estado** van siempre con `var(--danger)`,
  `var(--success)`, `var(--warning)`, `var(--info)` (o `-dark`) dentro de CSS y de `style="..."`.
  Las gráficas (Chart.js) y los SVG no leen variables CSS: ahí sí va el HEX.
- **Fondos suaves de avisos y etiquetas:** `var(--danger-soft)`, `var(--success-soft)`,
  `var(--warning-soft)`, `var(--info-soft)`, no `#fee2e2`, `#dcfce7`, `#fef3c7`…
- **No repitas las variables del tema** en el `:root` de una página: solo define las que sean
  propias de esa página (alias o tonos distintos), como hace `src/views/empleado/index.html`.
- **Grises:** texto con `--text` / `--text-muted`, bordes con `--border` / `--border-strong`,
  fondos con `--bg` / `--bg-elevated`. No uses `#64748b`, `#e2e8f0`, `#f8fafc`… Si un JS también
  se carga en una página sin la base común, usa la variable con respaldo: `var(--border, #e2e8f0)`.

## 7. Idioma
Explica los cambios a William en español, en lenguaje claro.
