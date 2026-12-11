/**
 * Content of the Help page ("Ayuda"). Plain data so it is easy to edit: every text field accepts the
 * small markdown subset of the chat (**negrita**, `código`, listas con "- ").
 */

export interface HelpSection {
  id: string
  title: string
}

/** Table of contents (order of the page). */
export const HELP_SECTIONS: HelpSection[] = [
  { id: 'inicio', title: 'Inicio' },
  { id: 'como-funciona', title: 'Cómo funciona' },
  { id: 'capacidades', title: 'Qué puede hacer' },
  { id: 'prompts', title: 'Escribir buenos prompts' },
  { id: 'parametros', title: 'Parámetros y versiones' },
  { id: 'plantillas', title: 'Plantillas y auditoría' },
  { id: 'planos', title: 'Planos y anotaciones 3D' },
  { id: 'fem', title: 'Cálculo FEM' },
  { id: 'catia', title: 'Conector CATIA' },
  { id: 'proveedores', title: 'Modelos de IA y claves' },
  { id: 'exportar', title: 'Exportar' },
  { id: 'atajos', title: 'Atajos de teclado' },
  { id: 'faq', title: 'Preguntas frecuentes' },
]

export const HERO = {
  title: 'Diseño CAD paramétrico con IA, directo a CATIA',
  subtitle:
    'Describe una pieza en lenguaje natural. CIMA genera un modelo paramétrico, lo muestra en 3D con deslizadores y lo construye en CATIA V5 o 3DEXPERIENCE con operaciones nativas.',
}

export const STEPS = [
  {
    icon: 'sparkle',
    title: 'Describe',
    text: 'Escribe qué necesitas (medidas, material, taladros…) o adjunta un croquis o una foto. La IA genera un modelo paramétrico.',
  },
  {
    icon: 'sliders',
    title: 'Ajusta parámetros',
    text: 'Mueve los deslizadores y la vista 3D se actualiza al momento. Pide cambios en el chat: cada respuesta crea una versión nueva.',
  },
  {
    icon: 'bolt',
    title: 'Envía a CATIA',
    text: 'Con un clic CIMA crea el Part o el Product en CATIA con parámetros, fórmulas y operaciones de Part Design editables.',
  },
  {
    icon: 'sheet',
    title: 'Documenta',
    text: 'La pestaña Plano tiene el plano 2D automático (vistas, cotas, taladros, cajetín) para PDF o CATIA, y las anotaciones 3D.',
  },
]

export const CAPABILITIES = [
  { icon: 'cube', title: 'Piezas y ensamblajes', text: 'Una pieza o varias piezas colocadas como instancias de un ensamblaje.' },
  {
    icon: 'layers',
    title: 'Árbol de operaciones',
    text: 'Extrusión, cajera, revolución, ranura, taladro, redondeo, chaflán, vaciado, simetría, patrones y chapa con alma y alas (Aerospace Sheet Metal).',
  },
  { icon: 'sliders', title: 'Parámetros vivos', text: 'Parámetros con unidades, rangos y expresiones derivadas, como en las fórmulas de CATIA.' },
  { icon: 'refresh', title: 'Reparación automática', text: 'Si el modelo no es válido o no se construye, la IA recibe los errores y lo corrige sola.' },
  {
    icon: 'image',
    title: 'Imágenes y vídeo de referencia',
    text: 'Adjunta croquis, planos o fotos (PNG, JPEG o WebP de hasta 5 MB cada una, sin límite de número) o vídeos (MP4, WebM o MOV de hasta 20 MB) si el modelo elegido los admite.',
  },
  {
    icon: 'layers',
    title: 'Piezas existentes de CATIA',
    text: 'Pestaña CATIA › «Traer pieza» (o «Abrir STEP…»): CIMA la muestra tal cual. Pide cambios sobre ella («añade un taladro Ø6,5 en el centro») y se aplican a la geometría exacta y, en CATIA, al final del árbol de esa misma pieza; o diseña piezas nuevas que encajen con ella.',
  },
  {
    icon: 'list',
    title: 'Documentos de requisitos',
    text: 'Adjunta (o arrastra) un txt, Word .docx o PDF con requisitos de diseño: CIMA extrae el texto en tu equipo y la IA los aplica y cita. Los PDF escaneados sin texto no se pueden leer.',
  },
  {
    icon: 'sheet',
    title: 'Planos 2D automáticos',
    text: 'Pestaña **Plano**: vistas en proyección europea o americana, cotas generales, llamadas de taladros, diámetros, secciones, notas y cajetín. PDF, SVG o CATDrawing en CATIA.',
  },
  {
    icon: 'tag',
    title: 'Anotaciones 3D',
    text: 'Las mismas cotas y llamadas sobre el modelo 3D (botón de etiqueta del visor) y como anotaciones FTA en la pieza de CATIA.',
  },
  { icon: 'export', title: 'Exportación', text: 'STEP y STL sin CATIA, plano en PDF o SVG, macros de CATIA (.catvbs) y scripts VBS, y el modelo en JSON.' },
]

export interface PromptExample {
  label: string
  text: string
}

export const PROMPT_TIPS = [
  'Da **medidas concretas** y unidades (mm, grados). Si no las sabes, dilo: la IA propondrá valores razonables.',
  'Indica **qué debe ser paramétrico** (“quiero poder cambiar el número de taladros”).',
  'Describe la **orientación**: qué cara apoya en el plano XY, dónde está el origen, qué es la cara superior.',
  'Para modificar, pide **un cambio cada vez** y nombra el elemento (“la pared”, “los taladros de fijación”).',
]

export const PROMPT_EXAMPLES: PromptExample[] = [
  { label: 'Brida', text: 'Brida circular de 160 mm de diámetro y 16 mm de espesor, agujero central de 60 mm y 6 taladros de 13.5 mm en un círculo de 110 mm, con los bordes exteriores redondeados a 2 mm.' },
  { label: 'Escuadra con nervio', text: 'Escuadra en L de aluminio de 80x60x50 mm y 6 mm de espesor, con un nervio triangular de refuerzo en el centro y dos taladros avellanados M6 en cada ala.' },
  { label: 'Eje con chavetero', text: 'Eje escalonado de 200 mm de largo con tramos de Ø30 y Ø20 mm, chaflanes de 1 mm en los extremos y un chavetero de 6x3.5 mm y 40 mm de largo en el tramo de Ø20.' },
  { label: 'Caja con tapa', text: 'Ensamblaje de una caja de 120x80x40 mm vaciada con pared de 2.5 mm y una tapa de 3 mm con pestaña interior que encaje en la caja; esquinas redondeadas de 6 mm.' },
  { label: 'Soporte de rodamiento', text: 'Soporte de pie para un rodamiento 6204 (Ø47 mm): base de 120x40x12 mm con dos colisos para tornillos M10 y cuerpo con alojamiento de Ø47 mm a 50 mm de altura.' },
  { label: 'Placa y columnas', text: 'Ensamblaje de dos placas de 200x140x10 mm unidas por cuatro columnas de Ø20 mm y 120 mm de alto situadas a 20 mm de los bordes.' },
  { label: 'Editar: pared', text: 'Haz la pared de 3 mm.' },
  { label: 'Editar: taladros', text: 'Pon 8 taladros en lugar de 6 y aumenta su diámetro a 14 mm.' },
  { label: 'Plano: sección', text: 'En el plano, dibuja el alzado en sección A-A por el centro y añade la nota «Anodizado duro negro».' },
  { label: 'Plano: cajetín', text: 'Pon en el plano material 7075-T6, tolerancia general ISO 2768-fH y número de plano DRW-0042.' },
]

export const PARAMS_TEXT = [
  'El panel **Parámetros** agrupa los parámetros del modelo y de cada pieza. Los deslizadores cambian la vista 3D al instante sin llamar a la IA; los parámetros derivados (con expresión) se muestran en gris.',
  '**Aplicar como valores por defecto** guarda los valores actuales en una versión nueva. Cuando escribes al chat, CIMA adjunta el modelo con tus valores para que la IA parta de ellos.',
  'Cada respuesta de la IA, edición del JSON, activación/desactivación de una operación o pieza **eliminada** (papelera de cada pieza o instancia) en el **Árbol** crea una versión (v1, v2…). Puedes **restaurar** cualquiera desde su tarjeta en el chat o desde el Árbol.',
  'La pestaña **JSON** muestra el modelo completo: puedes editarlo, validarlo y aplicarlo como versión nueva.',
]

export const TEMPLATES_TEXT = {
  templates: [
    'Las **plantillas paramétricas** son modelos probados (brida, placa con taladros, escuadra, eje escalonado, caja, soporte de rodamiento, casquillo, separador hexagonal y ensamblaje de placas con columnas) que se generan a partir de unas pocas medidas.',
    'Úsalas sin IA desde **Plantillas** (barra superior o pantalla de inicio): eliges la plantilla, ajustas las medidas y pulsas **Crear**. Las medidas quedan como parámetros editables.',
    'La IA también puede usarlas: cuando tu petición encaja con una plantilla, solo envía los valores en lugar del modelo completo. Es más rápido y fiable, sobre todo con **modelos pequeños o locales** (Gemini Flash, Ollama).',
  ],
  audit: [
    'La **auditoría** revisa cada modelo generado frente a tu petición: medidas generales escritas como `AxBxC`, número de taladros, diámetros y espesores pedidos, y la geometría (sólidos separados, operaciones sin efecto, interferencias o piezas flotando en ensamblajes).',
    'Si algo no cumple, CIMA se lo envía a la IA para que lo corrija automáticamente (cuenta como intento de reparación). La tarjeta de cada versión muestra **Auditoría OK** o los avisos encontrados.',
    'En la pestaña **Árbol**, el botón **Auditar** revisa el modelo actual cuando lo editas a mano.',
  ],
  toggle: 'Ambas funciones se activan o desactivan en **Ajustes › Opciones de IA**.',
}

/** "Planos y anotaciones 3D" section. */
export const DRAWING_TEXT = {
  intro:
    'Cada modelo tiene su **plano 2D automático** en la pestaña **Plano**: no hay que configurar nada. CIMA elige la vista principal, el formato y la escala, coloca las vistas y acota a partir del propio modelo paramétrico siguiendo la norma de acotación **UNE 1-039** (ISO 129).',
  what: [
    '**Vista principal automática**: CIMA elige el lado de la pieza que más informa (mayor superficie, taladros vistos como círculos, perfil de la pieza, entradas de los taladros a la vista); las piezas de revolución se dibujan con el eje horizontal. Puedes elegir otro lado en **Vista principal**.',
    '**Vistas**: alzado, planta, perfil e isométrica en proyección europea (1.er diedro, ISO E) o americana, con ejes y centros y, con **Líneas ocultas**, las aristas ocultas en trazo discontinuo fino (ISO 128) en alzado, planta y perfil (no en secciones ni en la isométrica). Si la isométrica no cabe a la escala de la hoja, se dibuja más pequeña con su escala indicada.',
    '**Secciones** que pasan por los taladros y huecos (no por el centro de la pieza si ahí no hay nada) y, sin sección elegida, una **sección automática** cuando hay avellanados, abocardados, roscas, taladros ciegos o vaciados que solo se verían con líneas ocultas. Las secciones finas (chapa) se rellenan en negro.',
    '**Detalles ampliados** (`DETALLE B (5:1)`) de lo que no se lee a la escala de la hoja: el plegado de una chapa fina con su espesor y radio, una ranura estrecha de un eje.',
    '**Cotas automáticas** según UNE 1-039: medidas generales, posición de los taladros desde las mismas aristas de referencia, llamadas de taladro agrupando los iguales (`2× Ø6,5 pasante`, avellanados `⌵`, abocardados `⌴`, roscas), diámetros, escalones de ejes sin cadenas cerradas y círculos de taladros. Flechas de 15°, cifras de 3,5 mm sobre la línea de cota y nunca cortadas por otras líneas.',
    '**Siempre fuera de la pieza**: ninguna línea de cota ni cifra queda sobre la geometría. Los diámetros de un eje se acotan al lado de la vista, desde el extremo al que se llega sin cruzar un escalón mayor (si no, con una línea de referencia).',
    '**Escalones y extremos redondeados**: cada escalón de la pieza en la dirección de una cota general (espesor de la base, de una pared, anchura de una orejeta) se acota en cadena abierta. Si el extremo de la pieza es redondeado (orejeta, horquilla), la cota general llega al **centro del redondeo**, no a su tangente, y el redondeo lleva su radio `R` (o su `Ø` si es un círculo completo).',
    '**Notas** con las tolerancias generales, radios y chaflanes no indicados, espesor de pared o de chapa, y las tuyas.',
    '**Cajetín** con título, nº de plano, material, autor (tu usuario de CATIA), fecha, escala, formato y símbolo de proyección. En ensamblajes, **lista de piezas**.',
  ],
  use: [
    '**Ampliar** abre el plano a pantalla completa (rueda con Ctrl para zoom, arrastra para moverte). **PDF** y **SVG** lo guardan a tamaño real del formato.',
    'Lo básico se cambia en la propia pestaña: formato, escala, proyección, vista principal, vistas, sección A-A, detalles y secciones automáticos, cajetín y notas. **Restablecer el plano automático** vuelve a los valores por defecto.',
    'Para todo lo demás, **pídeselo al asistente** con tus palabras: «añade una sección por los taladros», «pon como vista principal la de la izquierda», «tolerancia general ISO 2768-fH», «el material es 7075-T6». El plano se actualiza solo.',
    'Las opciones del plano se guardan con el proyecto.',
  ],
  annotations: [
    'El botón de **etiqueta** del visor muestra sobre el modelo 3D las mismas cotas y llamadas que lleva el plano.',
    'En CATIA, **Anotaciones 3D (FTA)** crea esas mismas cotas en la pieza: cotas generales entre las caras planas extremas, diámetros de taladros, discos y escalones de ejes (semánticos cuando CATIA lo permite), llamadas de taladro sobre el cilindro del taladro y notas generales, en un conjunto de anotaciones ISO cuyas vistas siguen la orientación del plano.',
    'Cada anotación prueba las vistas de anotación compatibles hasta que CATIA la acepta; si no puede crearse, el registro dice por qué (por ejemplo, «no hay cara plana en X = …» cuando el extremo está redondeado).',
  ],
  catia: [
    'La sección **En CATIA** muestra de qué documento se hará el plano: la **pieza o el producto activo**. Si el activo es un plano, se usa la pieza que muestran sus vistas; si no hay pieza activa, la última pieza de CIMA abierta en la sesión. El registro indica siempre el documento usado.',
    '**Crear plano en CATIA** genera un CATDrawing nuevo con las mismas vistas, escala, secciones, detalles y llamadas, y **las mismas cotas de CIMA como cotas de CATIA**, en el mismo sitio que en el plano de CIMA (fuera de la pieza). Las vistas ortogonales llevan las líneas ocultas activadas si lo está **Líneas ocultas**.',
    'Con **Usar modelo de inicio (plantilla de plano)** activado (por defecto, si el programa tiene plantillas `.CATDrawing` en el catálogo MODLOCAL), marco, cajetín y notas los pone la plantilla y la sección «Cajetín y notas» se oculta; desactivado, CIMA dibuja los suyos.',
    '**Cajetín de la plantilla**: **Leer de la plantilla** abre la plantilla en CATIA, lee los textos de su fondo de hoja (textos sueltos, celdas de tablas y textos de componentes 2D o «dittos») y la cierra sin guardar. CIMA rellena los campos que reconoce por su nombre o por la etiqueta de al lado (título, nº de plano, material, escala, fecha, autor, formato, hoja, proyección, tolerancia, revisión, organización; etiquetas en español, inglés o francés). Cambia lo que quieras: lo que escribas se guarda con el proyecto, y lo que queda igual que en la plantilla no se toca. Al crear el plano, el registro indica cada campo escrito.',
    '**Añadir también las cotas propias de CATIA** (desactivado por defecto) ejecuta además «Generar cotas» de CATIA: cotas ligadas al 3D que **CATIA coloca sobre la geometría**, por lo que suelen requerir recolocarse a mano.',
    'El registro de la pestaña CATIA muestra el resultado de cada vista y anotación.',
  ],
  limits: [
    'Las cotas del plano de CIMA (PDF/SVG) se recalculan con cada versión del modelo; en el CATDrawing, las vistas son asociativas, las cotas de CIMA se apoyan en puntos de construcción ocultos (no se actualizan si cambia la pieza: vuelve a crear el plano) y las llamadas son textos con línea de referencia. Si CATIA no acepta una cota, su valor se escribe como texto en su sitio y el registro lo indica.',
    'Las anotaciones 3D se crean pieza a pieza (en ensamblajes, elige la pieza en «Dibujar»).',
    'En 3DEXPERIENCE el plano y las anotaciones usan la misma API que V5 y están pendientes de validar en vuestra versión.',
  ],
}

/** "Cálculo FEM" section. */
export const FEM_TEXT = {
  intro:
    'La etapa **FEM** calcula cómo trabaja la pieza (tensiones, desplazamientos y coeficiente de seguridad) dentro de CIMA, sin otro programa. Es un **cálculo estático lineal**: material elástico e isótropo, pequeñas deformaciones y cargas que no cambian con el tiempo. Se abre desde la barra de etapas, con el diseño validado en DFM o con «Calcular sin validar».',
  steps: [
    '**Material**: se propone según el material de la pieza (por ejemplo «Aluminio 6061-T6»); puedes elegir otro de la biblioteca o escribir E, ν, límite elástico y densidad.',
    '**Fijaciones**: pulsa **Empotramiento** (la cara no se mueve) o **Deslizante** (la cara puede deslizar sobre su plano, pero no separarse ni penetrar) y pulsa las caras en la vista 3D; vuelve a pulsar una cara para quitarla. **Listo** o **Esc** terminan.',
    '**Cargas**: **Fuerza** total en N repartida por área (normal a la cara, hacia la pieza, o en una dirección global ±X/±Y/±Z) o **Presión** en MPa; y, si quieres, el **peso propio**.',
    '**Malla** Gruesa, Media o Fina: el panel muestra el tamaño y el número de elementos. **Calcular** muestra el avance y se puede cancelar.',
  ],
  results: [
    'Mapas de color sobre la pieza: **von Mises** (MPa), **desplazamiento** (mm) y **coeficiente de seguridad** (límite elástico / von Mises), con su leyenda y la **deformada** exagerada (ajustable).',
    'El resumen da la tensión máxima y dónde está, el desplazamiento máximo, el coeficiente de seguridad mínimo (rojo < 1, ámbar 1–1,5, verde ≥ 1,5), las reacciones (deben igualar la carga aplicada), la malla y el tiempo de cálculo.',
    'Si cambias el modelo o el estudio, los resultados quedan **desactualizados**: vuelve a calcular. El estudio se guarda con el proyecto y sus caras se vuelven a encontrar aunque el modelo cambie; si una cara ya no existe, su condición se marca en rojo.',
  ],
  method:
    'La pieza se convierte en una malla de **vóxeles** (celdas iguales, ajustadas a sus caras planas principales) con **hexaedros de 8 nodos con modos incompatibles**, que flexionan bien en paredes finas; el sistema se resuelve en tu equipo con **gradiente conjugado** precondicionado. La pared más fina recibe al menos dos elementos en el espesor cuando el tamaño de malla lo permite; si no, el panel avisa.',
  limits: [
    'Las superficies curvas e inclinadas quedan escalonadas: las tensiones junto a aristas vivas, redondeos, taladros y apoyos son aproximadas (los picos en esquinas y apoyos crecen al refinar la malla).',
    'Solo estático lineal: sin plasticidad, contacto, grandes desplazamientos, pandeo, fatiga ni dinámica. Material isótropo (no compuestos).',
    'Sirve para predimensionar y comparar diseños, no para certificar: el cálculo de certificación se hace con las herramientas y procedimientos aprobados.',
  ],
}

export const CATIA_TEXT = {
  intro:
    'CIMA genera un script que CATIA ejecuta por automatización COM (solo Windows) sobre la **sesión abierta**. La pestaña CATIA tiene tres bloques: la **conexión** (con el documento activo y qué es: modelo CIMA, pieza nativa, plano…), **Enviar a CATIA** y **Traer desde CATIA**. Un modelo CIMA se crea como documento **nuevo**; los cambios sobre una pieza nativa se añaden a **esa pieza**.',
  targets: [
    { title: 'CATIA V5', text: 'Crea un **CATPart** (o un **CATProduct** con sus piezas para ensamblajes) con parámetros de usuario, fórmulas y operaciones de Part Design. Puede guardar los archivos y exportar STEP.' },
    { title: '3DEXPERIENCE', text: 'Crea una **3D Shape** por pieza con parámetros y operaciones nativas. Los ensamblajes todavía no se crean como Physical Product.' },
  ],
  usage: [
    'Abre CATIA, ve a la pestaña **CATIA** y pulsa **Enviar a CATIA**. El registro muestra cada operación creada o con error.',
    'Opciones: destino (automático, V5 o 3DEXPERIENCE), crear parámetros, fórmulas, colores, carpeta de guardado y STEP. CIMA siempre trabaja sobre la sesión de CATIA abierta.',
    '**Modelo de inicio**: en lugar de un documento vacío, CIMA puede partir de una plantilla local tuya (`.CATPart` para piezas, `.CATProduct` para ensamblajes) con sus tablas y geometrical sets. El desplegable se rellena con las plantillas del **catálogo automático** del programa (línea `Mmaterial;…` de su `DLNames` de MODLOCAL) filtrando por naturaleza del modelo. Al elegir plantilla puedes poner el **nombre que quieras** al Part/Product resultante (PartNumber y nombre de archivo al guardar). Sin plantilla elegida se crea un documento vacío; sin acceso a MODLOCAL/DLNames o a la carpeta de red no hay plantillas y, si la plantilla no abre al generar, el trabajo falla con un error claro.',
    'Si el documento tiene un set geométrico **Working_Elements** (lo normal en los modelos de inicio), CIMA pone ahí sus planos auxiliares (nombrados `CIMA_Plano_N`) en lugar de crear su propio set.',
    '**Traer desde CATIA** se adapta al documento activo: si lo creó CIMA, **Importar modelo CIMA** recupera su modelo paramétrico (con los valores cambiados en CATIA) y **Actualizar** aplica tus cambios en ese mismo documento.',
    'Si es una **pieza nativa**, **Traer pieza** la exporta a STEP (%TEMP%\\cima) y CIMA la muestra tal cual. Pide los cambios al asistente («añade un taladro…», «haz un rebaje…»): solo se generan esas operaciones, sobre la geometría exacta, y **Aplicar cambios en CATIA** las añade al final del cuerpo principal de esa pieza, que debe estar abierta. Volver a aplicarlas sustituye las de la misma sesión; al traer otra vez la pieza, sus cambios de CIMA vuelven para seguir editándolos.',
    '**Exportar macro** guarda el script como `.catvbs` (macro VBScript: en CATIA, Herramientas › Macro › Macros › bibliotecas VBScript › `CATMain`) o `.vbs` (se ejecuta con cscript con CATIA abierto).',
    'Si CATIA se ejecuta como administrador, abre también CIMA como administrador.',
  ],
  native: [
    'Parámetros de usuario y fórmulas que gobiernan las cotas',
    'Bocetos sobre planos de origen o desplazados',
    'Pad, Pocket, Shaft, Groove y Hole, también añadidos a piezas existentes',
    'Fillet, Chamfer, Shell y Mirror',
    'Products con instancias colocadas (V5)',
    'Chapa: Web y Surfacic Flange de Aerospace Sheet Metal instanciando vuestra PowerCopy (V5)',
  ],
  limits: [
    'Las cotas internas de los bocetos son numéricas; las fórmulas actúan sobre las operaciones.',
    'Los patrones se crean como copias individuales (desenrollados).',
    'Los redondeos y chaflanes dependen de la búsqueda de aristas por topología y pueden fallar en geometrías complejas.',
    'Los cambios sobre una pieza nativa se crean con valores fijos (sin parámetros ni fórmulas de CIMA) para no alterar la estructura de la pieza.',
    'En 3DEXPERIENCE se crean 3D Shapes sueltas, sin ensamblaje.',
    'Plano y anotaciones 3D en 3DEXPERIENCE: pendientes de validar en vuestra versión.',
    'Chapa nativa: de momento un alma con un ala (la PowerCopy disponible); con más alas, o sin PowerCopy, se crea un sólido de Part Design.',
  ],
  /** "Chapa nativa (Aerospace Sheet Metal)" block of the CATIA section. */
  sheetMetal: [
    'Con **Chapa** activado, la IA describe las piezas de chapa con un **alma** (placa plana de 4 lados) y sus **alas** (pestañas plegadas desde un borde, con su altura, ángulo y lado), con el espesor y el radio del estándar que confirmaste. El visor, el plano, el FEM y el STEP muestran ya la pieza plegada: radio interior r, exterior r + t y alivio en las esquinas entre alas.',
    'Las medidas son **exteriores** (líneas de molde): el contorno del alma llega hasta la cara exterior del ala y la altura del ala se mide desde la cara exterior del alma.',
    'En CATIA V5, con un modelo de inicio **ASD**, CIMA elige el estándar en la tabla de espesores del modelo de inicio, crea las entradas en **Imported_Elements** (plano del alma, cuatro líneas de borde y plano del ala, con nombres `CIMA_…`) e **instancia vuestra PowerCopy** «Alma + ala»: el resultado son operaciones **Web** y **Surfacic Flange** reales.',
    'Configúrala en **Ajustes › CATIA**: el CATPart que contiene las PowerCopies, el nombre de la PowerCopy, los nombres de sus entradas y de los parámetros publicados (por ejemplo la altura del ala). Si un parámetro no está publicado, queda el valor de la PowerCopy y el registro lo avisa.',
    'La pestaña CATIA dice antes de enviar cómo se va a crear cada pieza de chapa. Si la PowerCopy no se puede instanciar, el registro da el error de CATIA paso a paso y la pieza se crea como sólido de Part Design. Al terminar se compara el volumen de CATIA con el de CIMA.',
  ],
}

export const PROVIDERS = [
  {
    name: 'Proveedores compatibles con OpenAI',
    badge: 'Único tipo de proveedor',
    text: 'CIMA trabaja con cualquier servidor que implemente la API de *Chat Completions* de OpenAI: OpenAI, una pasarela corporativa o un servidor local (Ollama, LM Studio, vLLM…). Añádelo en **Ajustes › Modelos de IA** con su URL base (p. ej. `https://api.openai.com/v1`), su clave API y, si tu red lo necesita, proxy y certificado CA. **Probar conexión** lo comprueba.',
  },
  {
    name: 'Modelos y lo que aceptan',
    badge: 'Texto · Imágenes · Vídeo',
    text: 'En cada proveedor añade sus modelos por el **nombre exacto** que usa el servidor (o elígelos con **Consultar modelos del servidor**) y marca si, además de texto, aceptan **imágenes** y **vídeo**. CIMA solo les envía lo que tienen marcado. Cada modelo puede tener un nombre visible, notas y la opción de enviar el esfuerzo de razonamiento, y se puede probar (también con una imagen de prueba). La estrella elige el modelo del chat.',
  },
  {
    name: 'En el chat',
    badge: '',
    text: 'El selector de modelo muestra los iconos de texto, imagen y vídeo de cada modelo. Si el modelo elegido no admite un adjunto, el botón aparece tachado y, si ya lo has adjuntado, **el mensaje no se envía**: CIMA te ofrece cambiar a un modelo compatible o quitar el adjunto.',
  },
  {
    name: 'Modelo que responde',
    badge: '',
    text: 'CIMA siempre pide el modelo elegido. Si el servidor contesta con otro (alias, enrutado o *fallback* del servidor), la respuesta lo indica: «Respondió *X* en lugar de *Y*», y queda en el registro.',
  },
]

export const KEYS_NOTE = 'Las claves API se guardan cifradas en este equipo y nunca se muestran de nuevo. Configúralas en **Ajustes › Modelos de IA**, pestaña **Conexión** de cada proveedor.'

export const EXPORTS = [
  { format: 'STEP (.step)', text: 'Sólido exacto para cualquier CAD. No necesita CATIA.' },
  { format: 'STL (.stl)', text: 'Malla triangulada para impresión 3D o visualización.' },
  { format: 'Plano (.pdf / .svg)', text: 'Plano 2D automático a tamaño real del formato (pestaña Plano).' },
  { format: 'Macro (.catvbs / .vbs)', text: 'Script que reconstruye el modelo en CATIA en otro equipo.' },
  { format: 'Modelo (.json)', text: 'El modelo paramétrico CIMA con los valores actuales.' },
  { format: 'Proyecto (.cima)', text: 'Modelo, versiones y conversación completa (Guardar / Abrir).' },
]

export const SHORTCUTS: Array<[string, string]> = [
  ['Ctrl+N', 'Nuevo proyecto'],
  ['Ctrl+O', 'Abrir proyecto'],
  ['Ctrl+S', 'Guardar'],
  ['Ctrl+Mayús+S', 'Guardar como'],
  ['Intro', 'Enviar mensaje'],
  ['Mayús+Intro', 'Nueva línea en el mensaje'],
  ['F', 'Encuadrar el modelo'],
  ['0 · 1 · 2 · 3', 'Vista Iso · Frente · Superior · Derecha'],
  ['F1', 'Abrir esta ayuda'],
  ['Esc', 'Cerrar ayuda o diálogos'],
  ['F12', 'Herramientas de desarrollo'],
]

export const FAQ: Array<{ q: string; a: string }> = [
  {
    q: '¿Puedo modificar una pieza que ya existe en CATIA?',
    a: 'Sí: actívala en CATIA, pestaña **CATIA › Traer pieza** y pide el cambio en el chat. CIMA no la redibuja: solo crea las operaciones nuevas sobre su geometría exacta (en el visor) y **Aplicar cambios en CATIA** las añade al final del árbol de esa misma pieza.',
  },
  {
    q: '¿Se crean operaciones o un sólido en CATIA?',
    a: 'Operaciones nativas: parámetros, fórmulas, bocetos y operaciones de Part Design que puedes editar en el árbol de CATIA. No se importa un sólido muerto.',
  },
  {
    q: '¿Necesito CATIA para usar CIMA?',
    a: 'No. El modelado, la vista 3D, los parámetros y la exportación a STEP y STL funcionan sin CATIA. CATIA solo hace falta para crear el modelo nativo.',
  },
  {
    q: '¿Incluye chapa / Aerospace Sheet Metal?',
    a: 'Activa **Chapa** junto al clip del asistente: CIMA lee las tablas `AEROSPACE-SHEETMETAL-TABLE` de tu programa (los estándares ANULADO no se ofrecen) y confirmas el estándar (espesor, radio mínimo y por defecto). Las piezas nuevas salen de chapa con esos valores, descritas con **alma y alas**, y la auditoría lo comprueba. En CATIA V5 se crean dentro del **modelo de inicio ASD**: un alma con un ala, con las operaciones **Web** y **Surfacic Flange** de vuestra PowerCopy (Ajustes › CATIA); el resto, como sólido de espesor constante de Part Design. Aerospace Sheet Metal no tiene API de automatización propia: las PowerCopies son la vía para crear sus operaciones.',
  },
  {
    q: '¿Cómo saco el plano 2D?',
    a: 'Pestaña **Plano**: ya está hecho. Expórtalo en **PDF** o **SVG**, o con CATIA abierto pulsa **Crear plano en CATIA** (se hace de la pieza o el producto activo; la sección «En CATIA» dice cuál). Para cambiarlo, usa las opciones de la pestaña o pídeselo al asistente.',
  },
  {
    q: '¿Cómo elige CIMA la vista principal del plano?',
    a: 'En **Vista principal: Automática** elige el lado de la pieza que más informa: el de mayor superficie proyectada, con los taladros vistos como círculos y el perfil de la pieza, mirando desde donde entran los taladros; las piezas planas se ven desde arriba y las de revolución con el eje horizontal. El desplegable indica el lado elegido y puedes forzar Frente, Detrás, Izquierda, Derecha, Superior o Inferior: las demás vistas, el plano de CATIA y las anotaciones 3D lo siguen.',
  },
  {
    q: '¿Por qué una sección salía en blanco?',
    a: 'Una sección por el centro de la pieza no corta nada útil si allí no hay material (por ejemplo, el ala fina de un angular de chapa). Ahora la sección pasa por los taladros, o por donde corta los huecos de la pieza, las secciones finas se rellenan en negro y, en CATIA, cada vista de sección o detalle lleva su propio enlace a la pieza 3D.',
  },
  {
    q: '¿Las cotas del plano son asociativas?',
    a: 'En el plano de CIMA se recalculan solas con cada versión del modelo. En CATIA las vistas son asociativas y, con **Cotas asociativas de CATIA**, también las cotas que CATIA genera desde el 3D; las llamadas de taladro y las notas son textos.',
  },
  {
    q: '¿Mis datos salen del equipo?',
    a: 'Solo los mensajes (y las imágenes, los vídeos y el texto de los documentos adjuntos) que envías al proveedor de IA elegido. Los proyectos, el modelo y CATIA se quedan en tu equipo. Con un servidor local (p. ej. Ollama o LM Studio) todo se queda en tu equipo.',
  },
  {
    q: '¿Por qué no se envía mi imagen o mi vídeo?',
    a: 'Porque el modelo elegido no está marcado como compatible. Cada modelo tiene en **Ajustes › Modelos de IA** las casillas **Imágenes** y **Vídeo**: CIMA nunca envía (ni descarta en silencio) un adjunto que el modelo no admite. Elige otro modelo en el selector del chat o, si el modelo sí lo admite, márcalo y pruébalo con el botón de imagen de prueba. No hay límite de imágenes por mensaje (5 MB cada una; vídeos MP4, WebM o MOV de hasta 20 MB); si no caben, la tira se desplaza en horizontal.',
  },
  {
    q: '¿Qué significa «Respondió X en lugar de Y»?',
    a: 'Que el servidor dice que la respuesta la generó un modelo distinto del que CIMA pidió: un alias que apunta a otra versión, un enrutado de tu pasarela o un *fallback* del servidor cuando el modelo pedido no está disponible. CIMA no cambia de modelo por su cuenta. Si se repite, revisa el nombre del modelo en Ajustes o la configuración del servidor.',
  },
  {
    q: '¿Qué hace la auditoría?',
    a: 'Tras cada generación compara el modelo con tu petición (medidas generales, número de taladros, diámetros y espesores) y comprueba la geometría. Lo que no cumple se envía a la IA para que lo corrija; el resto se muestra como aviso en la tarjeta de la versión. Puedes desactivarla en Ajustes › Opciones de IA.',
  },
  {
    q: '¿Qué hago si el modelo sale con errores?',
    a: 'CIMA envía los errores a la IA y reintenta automáticamente (configurable en Ajustes). Si persisten, describe el problema en el chat, desactiva la operación conflictiva en el Árbol o restaura una versión anterior.',
  },
  {
    q: '¿Dónde están los registros de errores?',
    a: 'Todo lo que falla (generación de la IA, construcción del modelo, envío a CATIA, errores internos) se escribe en `%APPDATA%\\CIMA\\logs\\` en un fichero diario `cima-AAAA-MM-DD.log`. Ábrelo desde el botón **Abrir carpeta de registros** de esta ayuda. Los ficheros de más de 14 días se borran solos.',
  },
  {
    q: '¿Cómo funcionan los modelos de inicio de CATIA?',
    a: 'El desplegable se rellena con las plantillas del **catálogo automático** del programa: CIMA lee el `DLNames` de MODLOCAL (`%USERPROFILE%\\MODLOCAL\\{programa}\\CATSettingsRefV5R{versión}\\{programa}_DLNames.txt`), toma la ruta de la línea `Mmaterial;…` y lista sus `.CATPart` (piezas) y `.CATProduct` (ensamblajes) según la naturaleza del modelo. **No hay fallback**: sin acceso a MODLOCAL, al DLNames o a la carpeta de red no se muestran plantillas. Al elegir una plantilla puedes **poner el nombre que quieras** al Part/Product: ese nombre se usa como PartNumber y como nombre de archivo al guardar. Sin plantilla se crea un documento vacío; si la plantilla elegida no puede abrirse al generar, el trabajo falla con un error claro en el registro.',
  },
  {
    q: '¿Puedo usarlo sin clave API?',
    a: 'Sí, en modo demostración: carga cualquiera de los ejemplos para probar el visor, los parámetros, la exportación y el envío a CATIA.',
  },
]
