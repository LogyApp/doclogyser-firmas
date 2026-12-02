-- ════════════════════════════════════════════════════════════════════════════
-- Logyser Educativo: Plataforma de Capacitaciones, Inducciones y Cursos
-- Tablas Edu_*, permisos en Maestro_Menu, reglas en Config_Parametros y
-- plantilla de Certificado de Culminación (Documento 97, Prefijo CAP) en
-- Maestro_Plantillas (fuente: migraciones/plantillas/certificado_capacitacion.html).
-- Fecha: 2026-12-01
-- Idempotente: se puede ejecutar más de una vez sin duplicar registros.
-- ════════════════════════════════════════════════════════════════════════════

-- 1. Cursos / Capacitaciones / Inducciones
CREATE TABLE IF NOT EXISTS Edu_Cursos (
  id INT AUTO_INCREMENT PRIMARY KEY,
  codigo VARCHAR(40) NOT NULL,
  titulo VARCHAR(255) NOT NULL,
  descripcion TEXT NULL,
  categoria VARCHAR(60) NOT NULL DEFAULT 'Capacitación',
  area_propietaria VARCHAR(100) NOT NULL DEFAULT 'Talento Humano',
  portada_url TEXT NULL,
  duracion_horas DECIMAL(5,2) NOT NULL DEFAULT 1.00,
  duracion_minutos INT NOT NULL DEFAULT 60,
  obligatorio TINYINT(1) NOT NULL DEFAULT 1,
  requiere_evaluacion TINYINT(1) NOT NULL DEFAULT 0,
  nota_minima INT NOT NULL DEFAULT 80,
  intentos_maximos INT NOT NULL DEFAULT 3,
  emite_certificado TINYINT(1) NOT NULL DEFAULT 1,
  alcance_tipo VARCHAR(30) NOT NULL DEFAULT 'TODOS',
  alcance_filtro JSON NULL,
  vigencia_dias INT NULL,
  responsable_usuario_id VARCHAR(120) NULL,
  responsable_nombre VARCHAR(180) NULL,
  responsable_cargo VARCHAR(180) NULL,
  estado VARCHAR(30) NOT NULL DEFAULT 'BORRADOR',
  creado_por VARCHAR(120) NULL,
  actualizado_por VARCHAR(120) NULL,
  fecha_creacion DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fecha_actualizacion DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_edu_cursos_codigo (codigo),
  KEY idx_edu_cursos_area_estado (area_propietaria, estado),
  KEY idx_edu_cursos_estado (estado)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Módulos (secciones) de cada curso
CREATE TABLE IF NOT EXISTS Edu_Modulos (
  id INT AUTO_INCREMENT PRIMARY KEY,
  curso_id INT NOT NULL,
  titulo VARCHAR(255) NOT NULL,
  descripcion TEXT NULL,
  orden INT NOT NULL DEFAULT 1,
  fecha_creacion DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_edu_modulos_curso (curso_id, orden),
  CONSTRAINT fk_edu_modulos_curso FOREIGN KEY (curso_id) REFERENCES Edu_Cursos(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Lecciones / Materiales de cada módulo
CREATE TABLE IF NOT EXISTS Edu_Lecciones (
  id INT AUTO_INCREMENT PRIMARY KEY,
  modulo_id INT NOT NULL,
  titulo VARCHAR(255) NOT NULL,
  tipo VARCHAR(30) NOT NULL DEFAULT 'LECTURA',
  contenido_url TEXT NULL,
  contenido_html LONGTEXT NULL,
  archivo_nombre VARCHAR(255) NULL,
  duracion_minutos INT NOT NULL DEFAULT 5,
  orden INT NOT NULL DEFAULT 1,
  obligatoria TINYINT(1) NOT NULL DEFAULT 1,
  fecha_creacion DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_edu_lecciones_modulo (modulo_id, orden),
  CONSTRAINT fk_edu_lecciones_modulo FOREIGN KEY (modulo_id) REFERENCES Edu_Modulos(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Preguntas de evaluación por curso
CREATE TABLE IF NOT EXISTS Edu_Preguntas (
  id INT AUTO_INCREMENT PRIMARY KEY,
  curso_id INT NOT NULL,
  enunciado TEXT NOT NULL,
  opciones JSON NOT NULL,
  respuesta_correcta INT NOT NULL DEFAULT 0,
  retroalimentacion TEXT NULL,
  orden INT NOT NULL DEFAULT 1,
  KEY idx_edu_preguntas_curso (curso_id, orden),
  CONSTRAINT fk_edu_preguntas_curso FOREIGN KEY (curso_id) REFERENCES Edu_Cursos(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Inscripciones, avance, calificación y certificado por trabajador
CREATE TABLE IF NOT EXISTS Edu_Inscripciones (
  id INT AUTO_INCREMENT PRIMARY KEY,
  curso_id INT NOT NULL,
  identificacion VARCHAR(40) NOT NULL,
  id_vinculacion VARCHAR(80) NULL,
  trabajador_nombre VARCHAR(200) NULL,
  cargo VARCHAR(150) NULL,
  operacion VARCHAR(150) NULL,
  regional VARCHAR(120) NULL,
  asignacion_manual TINYINT(1) NOT NULL DEFAULT 0,
  estado VARCHAR(30) NOT NULL DEFAULT 'PENDIENTE',
  progreso_pct INT NOT NULL DEFAULT 0,
  lecciones_completadas INT NOT NULL DEFAULT 0,
  total_lecciones INT NOT NULL DEFAULT 0,
  mejor_puntaje DECIMAL(5,2) NULL,
  intentos_usados INT NOT NULL DEFAULT 0,
  aprobado TINYINT(1) NOT NULL DEFAULT 0,
  fecha_asignacion DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fecha_inicio DATETIME NULL,
  fecha_completado DATETIME NULL,
  codigo_certificado VARCHAR(60) NULL,
  certificado_url TEXT NULL,
  id_doc_trabajador VARCHAR(80) NULL,
  fecha_certificado DATETIME NULL,
  fecha_actualizacion DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_edu_inscripcion_curso_id (curso_id, identificacion),
  KEY idx_edu_inscripciones_ident (identificacion),
  KEY idx_edu_inscripciones_estado (curso_id, estado),
  CONSTRAINT fk_edu_inscripciones_curso FOREIGN KEY (curso_id) REFERENCES Edu_Cursos(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Progreso individual de cada lección (se marca en verde al completar)
CREATE TABLE IF NOT EXISTS Edu_Progreso_Lecciones (
  id INT AUTO_INCREMENT PRIMARY KEY,
  inscripcion_id INT NOT NULL,
  leccion_id INT NOT NULL,
  completada TINYINT(1) NOT NULL DEFAULT 0,
  segundos_vistos INT NOT NULL DEFAULT 0,
  fecha_completada DATETIME NULL,
  fecha_actualizacion DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_edu_prog_insc_lec (inscripcion_id, leccion_id),
  CONSTRAINT fk_edu_prog_inscripcion FOREIGN KEY (inscripcion_id) REFERENCES Edu_Inscripciones(id) ON DELETE CASCADE,
  CONSTRAINT fk_edu_prog_leccion FOREIGN KEY (leccion_id) REFERENCES Edu_Lecciones(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Maestro_Menu: pestaña LogyserEducativo en TalentHub
INSERT INTO Maestro_Menu (Modulo, Seccion, Rol, Acceso, Etiqueta, Url, Orden, Icono)
SELECT 'talenthub', 'LogyserEducativo',
       'CoorSelección, Directorth, Calidad, Sistema, LiderSst, AdmSst, Juridica, Nomina, Contabilidad, Facturación, Inventario, Contratación, Selección, Selección Centro, Generalista, Control, subgerente',
       1, 'Logyser Educativo', '/talenthub?tab=LogyserEducativo', 7, '🎓'
WHERE NOT EXISTS (
  SELECT 1 FROM Maestro_Menu WHERE Modulo = 'talenthub' AND Seccion = 'LogyserEducativo'
);

-- 8. Config_Parametros: reglas de negocio de Logyser Educativo (con Descripcion obligatoria)
INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'talenthub', 'LogyserEducativo', 'Roles superadministradores', 'Rol',
       'CoorSelección, Directorth, Calidad, Sistema',
       'Roles que ven, editan y administran cursos y seguimiento de todas las áreas en Logyser Educativo. Los demás roles con acceso a la pestaña solo gestionan los cursos de su propia área.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'talenthub' AND Seccion = 'LogyserEducativo' AND Concepto = 'Roles superadministradores'
);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'talenthub', 'LogyserEducativo', 'Areas disponibles', 'Lista',
       'Talento Humano, SST, Calidad, Jurídica, Nómina, Financiero, Inventario, Operaciones, Tecnología, Gerencia',
       'Catálogo de áreas organizacionales disponibles para clasificar cursos en Logyser Educativo (separadas por coma).'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'talenthub' AND Seccion = 'LogyserEducativo' AND Concepto = 'Areas disponibles'
);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'talenthub', 'LogyserEducativo', 'Mapeo rol a area', 'Texto',
       'LiderSst=SST; AdmSst=SST; AuxSst=SST; AnaSst=SST; Calidad=Calidad; Juridica=Jurídica; Nomina=Nómina; Contabilidad=Financiero; Facturación=Financiero; Cuentas=Financiero; Inventario=Inventario; AuxInventario=Inventario; Contratación=Talento Humano; Selección=Talento Humano; Selección Centro=Talento Humano; Generalista=Talento Humano; CoorSelección=Talento Humano; Directorth=Talento Humano; Control=Operaciones; CoordinadorR=Operaciones; Coordinador=Operaciones; Sistema=Tecnología; subgerente=Gerencia',
       'Asignación de cada Rol de Maestro_Usuarios a su Área formativa (formato Rol=Area separado por punto y coma). Determina qué cursos ve y crea un rol no superadministrador.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'talenthub' AND Seccion = 'LogyserEducativo' AND Concepto = 'Mapeo rol a area'
);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'talenthub', 'LogyserEducativo', 'Tamano maximo archivo MB', 'Numero',
       '100',
       'Tamaño máximo en megabytes (MB) permitido al subir videos propios (.mp4/.webm), PDFs o presentaciones a Logyser Educativo. Por defecto 100 MB.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'talenthub' AND Seccion = 'LogyserEducativo' AND Concepto = 'Tamano maximo archivo MB'
);

INSERT INTO Config_Parametros (Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion)
SELECT 'talenthub', 'LogyserEducativo', 'Rol firmante institucional', 'Rol',
       'Directorth',
       'Rol en Maestro_Usuarios cuya firma digital registrada respalda los certificados de Logyser Educativo (Documento 97) junto con el responsable del curso.'
WHERE NOT EXISTS (
  SELECT 1 FROM Config_Parametros
   WHERE Modulo = 'talenthub' AND Seccion = 'LogyserEducativo' AND Concepto = 'Rol firmante institucional'
);

-- 9. Maestro_Plantillas: Certificado de Capacitación / Curso (Documento 97, Prefijo CAP)
INSERT INTO Maestro_Plantillas
  (nombre_proceso, id_config_doc, observaciones, codigo_formato, version_formato, fecha_version,
   tabla_datos, id_campo_fk, bucket_carpeta, requiere_firma_trabajador, activo, version, contenido_html)
SELECT 'certificado_capacitacion', 97,
       'Certificado corporativo horizontal de culminación de cursos, capacitaciones e inducciones en Logyser Educativo (Tipo de documento 97, prefijo CAP)',
       'TH-F-097', '1', '2026-12-01',
       'Edu_Inscripciones', 'id', 'talenthub_central', 0, 1, 1,
'<meta charset="utf-8">
<style>
  @page { size: A4 landscape; margin: 0; }
  html, body { margin: 0; padding: 0; width: 297mm; height: 210mm; background: #ffffff; }
  .cert-edu {
    font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, "Helvetica Neue", Arial, sans-serif;
    color: #0f172a;
    width: 297mm;
    height: 210mm;
    padding: 11mm;
    box-sizing: border-box;
    position: relative;
    background: #ffffff;
    -webkit-font-smoothing: antialiased;
  }
  .cert-edu * { box-sizing: border-box; }
  .cert-edu .outer-frame {
    width: 100%;
    height: 100%;
    border: 3px solid #000b59;
    border-radius: 10px;
    padding: 5px;
    position: relative;
    background: linear-gradient(180deg, #ffffff 0%, #f8fafc 100%);
  }
  .cert-edu .inner-frame {
    width: 100%;
    height: 100%;
    border: 1.5px solid #f55400;
    border-radius: 6px;
    padding: 16px 32px 14px 32px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    position: relative;
    overflow: hidden;
  }
  .cert-edu .corner-accent-tl {
    position: absolute; top: 0; left: 0; width: 120px; height: 8px;
    background: linear-gradient(90deg, #000b59 0%, #f55400 100%);
  }
  .cert-edu .corner-accent-br {
    position: absolute; bottom: 0; right: 0; width: 120px; height: 8px;
    background: linear-gradient(90deg, #f55400 0%, #000b59 100%);
  }
  .cert-edu .top-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    border-bottom: 1.5px solid #e2e8f0;
    padding-bottom: 10px;
  }
  .cert-edu .logo-box { display: flex; align-items: center; gap: 14px; }
  .cert-edu .logo-img { height: 50px; max-width: 190px; object-fit: contain; display: block; }
  .cert-edu .brand-tag {
    border-left: 2px solid #f55400;
    padding-left: 12px;
    line-height: 1.25;
  }
  .cert-edu .brand-tag .t1 { font-size: 11pt; font-weight: 800; color: #000b59; letter-spacing: 0.8px; text-transform: uppercase; }
  .cert-edu .brand-tag .t2 { font-size: 7.8pt; font-weight: 700; color: #f55400; letter-spacing: 1px; text-transform: uppercase; }
  .cert-edu .meta-box {
    text-align: right;
    font-size: 7.5pt;
    color: #475569;
    line-height: 1.4;
  }
  .cert-edu .meta-box .code { font-weight: 800; color: #000b59; font-size: 8.5pt; }

  .cert-edu .body-center {
    text-align: center;
    padding: 4px 18px;
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
  }
  .cert-edu .cat-pill {
    display: inline-block;
    background: #fff7ed;
    color: #c2410c;
    border: 1px solid #fed7aa;
    font-size: 8.5pt;
    font-weight: 800;
    letter-spacing: 1.6px;
    text-transform: uppercase;
    padding: 4px 16px;
    border-radius: 999px;
    margin-bottom: 10px;
  }
  .cert-edu .main-heading {
    font-size: 24pt;
    font-weight: 900;
    color: #000b59;
    letter-spacing: 2px;
    text-transform: uppercase;
    margin: 0 0 6px 0;
  }
  .cert-edu .sub-lead {
    font-size: 10.5pt;
    color: #475569;
    margin: 0 0 8px 0;
  }
  .cert-edu .worker-name {
    font-size: 23pt;
    font-weight: 800;
    color: #0f172a;
    text-transform: uppercase;
    letter-spacing: 0.6px;
    padding: 4px 24px 6px 24px;
    border-bottom: 2.5px solid #f55400;
    margin: 0 0 8px 0;
    max-width: 92%;
  }
  .cert-edu .worker-id {
    font-size: 9.8pt;
    color: #334155;
    font-weight: 600;
    margin: 0 0 12px 0;
  }
  .cert-edu .course-lead {
    font-size: 10pt;
    color: #475569;
    margin: 0 0 5px 0;
  }
  .cert-edu .course-title {
    font-size: 15.5pt;
    font-weight: 800;
    color: #000b59;
    max-width: 88%;
    line-height: 1.25;
    margin: 0 0 10px 0;
  }
  .cert-edu .details-strip {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-wrap: wrap;
    gap: 10px;
    background: #f1f5f9;
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    padding: 6px 18px;
    font-size: 8.8pt;
    color: #1e293b;
  }
  .cert-edu .details-strip span { white-space: nowrap; }
  .cert-edu .details-strip strong { color: #000b59; }
  .cert-edu .details-strip .sep { color: #94a3b8; }

  .cert-edu .sigs-row {
    width: 100%;
    display: flex;
    justify-content: space-around;
    align-items: flex-end;
    gap: 36px;
    padding: 4px 28px 2px 28px;
  }
  .cert-edu .sig-col {
    flex: 1;
    max-width: 310px;
    text-align: center;
  }
  .cert-edu .sig-img-wrap {
    height: 64px;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    margin-bottom: 4px;
  }
  .cert-edu .sig-img-wrap img {
    max-height: 58px;
    max-width: 210px;
    object-fit: contain;
  }
  .cert-edu .sig-line {
    border-top: 1.5px solid #000b59;
    margin-bottom: 5px;
  }
  .cert-edu .sig-name {
    font-size: 9pt;
    font-weight: 800;
    color: #000b59;
    text-transform: uppercase;
  }
  .cert-edu .sig-role {
    font-size: 7.6pt;
    color: #475569;
    font-weight: 600;
    line-height: 1.3;
  }

  .cert-edu .footer-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-top: 1px solid #e2e8f0;
    padding-top: 7px;
    font-size: 7.4pt;
    color: #64748b;
  }
  .cert-edu .verify-code {
    font-family: "Consolas", "Courier New", monospace;
    font-weight: 700;
    color: #000b59;
    background: #e6edf7;
    padding: 2px 8px;
    border-radius: 4px;
  }
</style>
<div class="cert-edu">
  <div class="outer-frame">
    <div class="inner-frame">
      <div class="corner-accent-tl"></div>
      <div class="corner-accent-br"></div>

      <div class="top-bar">
        <div class="logo-box">
          <img src="{{logo_src}}" class="logo-img" alt="LOG&amp;SER">
          <div class="brand-tag">
            <div class="t1">Logyser Educativo</div>
            <div class="t2">Formación y Desarrollo Corporativo</div>
          </div>
        </div>
        <div class="meta-box">
          <div class="code">{{codigo_formato}}</div>
          <div>Versión {{version_formato}} · {{fecha_formato}}</div>
          <div>Capacitaciones</div>
        </div>
      </div>

      <div class="body-center">
        <div class="cat-pill">{{categoria_badge}}</div>
        <h1 class="main-heading">Certificado de Culminación</h1>
        <p class="sub-lead"><strong>LOG&amp;SER S.A.S.</strong> hace constar que</p>
        <div class="worker-name">{{nombre_trabajador}}</div>
        <div class="worker-id">Identificado(a) con C.C. <strong>{{identificacion}}</strong> · Cargo: <strong>{{cargo_trabajador}}</strong></div>
        <p class="course-lead">Completó y aprobó satisfactoriamente la formación corporativa:</p>
        <div class="course-title">{{titulo_curso}}</div>
        <div class="details-strip">
          <span><strong>Área:</strong> {{area_propietaria}}</span>
          <span class="sep">|</span>
          <span><strong>Intensidad:</strong> {{duracion_texto}}</span>
          <span class="sep">|</span>
          <span><strong>Fecha de aprobación:</strong> {{fecha_aprobacion_texto}}</span>
          {{puntaje_bloque}}
        </div>
      </div>

      <div class="sigs-row">
        <div class="sig-col">
          <div class="sig-img-wrap">{{firma_director_img}}</div>
          <div class="sig-line"></div>
          <div class="sig-name">{{director_nombre}}</div>
          <div class="sig-role">{{director_cargo}}</div>
        </div>
        <div class="sig-col">
          <div class="sig-img-wrap">{{firma_responsable_img}}</div>
          <div class="sig-line"></div>
          <div class="sig-name">{{responsable_nombre}}</div>
          <div class="sig-role">{{responsable_cargo}}</div>
        </div>
      </div>

      <div class="footer-bar">
        <div>LOG&amp;SER S.A.S. · NIT 900.281.471-8 · Plataforma Institucional Logyser Educativo</div>
        <div>Código de verificación: <span class="verify-code">{{codigo_certificado}}</span></div>
      </div>
    </div>
  </div>
</div>'
WHERE NOT EXISTS (
  SELECT 1 FROM Maestro_Plantillas WHERE LOWER(nombre_proceso) = 'certificado_capacitacion'
);
