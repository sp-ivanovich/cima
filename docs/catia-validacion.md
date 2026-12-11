# Validación del conector CATIA en un equipo con CATIA

El generador de scripts se ha probado compilando cada script con el motor VBScript de Windows y
ejecutándolo contra un CATIA simulado. Esta lista sirve para la **primera prueba real** y para
localizar rápidamente cualquier diferencia de API en tu versión de CATIA.

## 1. Preparación

1. Abre CATIA V5 (o 3DEXPERIENCE con sesión iniciada). Sin documentos abiertos es lo más limpio.
2. En CIMA → pestaña **CATIA** → «Actualizar». Debe mostrar la versión (p. ej. `CNEXT V5 R28 SP3`).
   - Si aparece «CATIA no está abierto»: CATIA no está registrado para COM. En V5, desde una consola
     de administrador: `"<instalación>\win_b64\code\bin\CNEXT.exe" /regserver`.
3. Opcional: elige una carpeta de guardado para obtener los CATPart/CATProduct y el STEP.

## 2. Pruebas recomendadas (ejemplos incluidos)

| Ejemplo | Qué valida |
|---|---|
| Brida | parámetros + fórmula derivada, pad con agujero interior, 6 taladros (`AddNewHoleFromSketch`), redondeo por radio |
| Escuadra en L | boceto en ZX (ejes forzados con `SetAbsoluteAxisData`), redondeo por caja, taladros avellanados, taladro en sentido inverso |
| Eje escalonado | `AddNewShaft`/`AddNewGroove` con `Sketch.CenterLine`, chaflanes por plano |
| Caja vaciada | rectángulo con esquinas redondeadas (arcos), redondeo inferior, `AddNewShell` |
| Mesa con columnas | CATProduct, `AddComponent`, `Position.SetComponents`, restricción de fijación |

Tras cada envío, el registro de la pestaña CATIA indica el estado de cada operación. Si algo falla,
el script queda guardado (ruta en el resultado: `%TEMP%\cima\cima-push-*.vbs`) y puede ejecutarse a
mano con:

```powershell
cscript //nologo //U "$env:TEMP\cima\<script>.vbs"
```

## 3. Puntos de la API a confirmar

| Punto | Dónde | Si falla |
|---|---|---|
| `Sketch.CenterLine = linea` | shaft / groove | la revolución falla con error de eje |
| `HybridShapeFactory.AddNewPlaneEquation` | bocetos en planos desplazados | error «sketch» en operaciones con offset |
| Dirección por defecto de `Pocket` / `Hole` | cajeras y taladros | CIMA invierte automáticamente si no quita material (mensaje «direccion invertida») |
| `Hole.Reverse` | taladros | taladro marcado como «no quita material» |
| `Selection.Search "Topology.CGMEdge,sel"` (y variantes por idioma) | redondeos, chaflanes, vaciado | «Ninguna arista/cara coincide…» |
| `Measurable.GetPointsOnCurve / GetPlane / GetCOG / Radius` | filtros de aristas y caras | igual que la fila anterior |
| `AddNewSolidEdgeFilletWithConstantRadius` | redondeos | se intenta `AddNewEdgeFilletWithConstantRadius` |
| `Products.AddComponent(PartDocument.Product)` | ensamblajes | si hay carpeta de guardado se usa `AddComponentsFromFiles` |

Si tu CATIA está en un idioma cuya palabra clave de búsqueda topológica no está en la lista
(`src/main/catia/vbs-runtime.ts`, función `CimaSearch`), graba una macro de «Edición → Buscar» de
aristas y añade la palabra clave que aparezca.

## 4. Plano 2D (CATDrawing) y anotaciones 3D (FTA)

Se lanzan desde la pestaña **Plano**. La sección «En CATIA» muestra el documento de origen: la **pieza o el
producto activo**; si el activo es un plano, la pieza que muestran sus vistas; si no hay pieza activa, la última
pieza de CIMA abierta en la sesión (por nombre o número de pieza). El registro de la pestaña CATIA dice siempre qué
documento se usó («Documento de origen: …») y el resultado de cada vista y de cada anotación. Los scripts quedan en
`%TEMP%\cima\cima-drawing-*.vbs` / `cima-fta-*.vbs`.

Pruebas recomendadas:

1. Carga el ejemplo «Escuadra en L», envíala a CATIA y, con la pieza activa, pulsa **Crear plano en CATIA** con
   **Usar modelo de inicio** desactivado y después activado (plantilla `.CATDrawing` del programa). La escuadra lleva
   una **sección automática A-A** por un taladro avellanado.
2. Con el plano recién creado como documento activo, vuelve a pulsar **Crear plano en CATIA**: debe usar la pieza de
   sus vistas y decirlo en el registro.
3. Carga un angular de chapa fina, elige escala 1:2 y «Perfil en sección A-A»: la sección pasa por un taladro y
   aparece un **DETALLE B (5:1)** del plegado.
4. Con la escuadra y la brida activas, pulsa **Anotaciones 3D (FTA)** y compara con las etiquetas del visor.
5. **Cotas de CIMA en CATIA**: con la escuadra (y una pieza con orejeta redondeada, como `tests/fixtures/orejeta.json`,
   cargada en la pestaña JSON) crea el plano con «Añadir también las cotas propias de CATIA» desactivado. Cada cota
   del PDF de CIMA debe aparecer como cota de CATIA **en el mismo sitio, fuera de la pieza**, con su valor; la
   altura de la orejeta llega al centro del redondeo (60), no a su parte superior (80). El registro termina con
   «Cotas de CIMA: N de N creadas como cotas de CATIA fuera de la pieza».
6. **Líneas ocultas**: con «Líneas ocultas» activado, alzado, planta y perfil deben mostrar las aristas ocultas en
   discontinuo (la escuadra: avellanados en el perfil); la isométrica y las secciones, sin ellas. Desactívalo y
   vuelve a crear el plano: ninguna vista con ocultas.
7. **Cajetín de la plantilla**: con «Usar modelo de inicio» activado, abre «Cajetín de la plantilla», pulsa
   **Leer de la plantilla** y comprueba que aparecen los textos, las celdas de las tablas y los textos de los
   componentes (dittos) del fondo de la hoja, con los campos reconocidos ya rellenos (título, nº de plano, material,
   escala, fecha, autor, formato…). La plantilla no debe quedar abierta ni modificada. Cambia un campo, crea el plano
   y comprueba que el cajetín del CATDrawing nuevo lleva esos valores y que el registro lista cada campo escrito.

| Punto | Dónde | Qué comprobar / si falla |
|---|---|---|
| `Documents.Add("Drawing")` / `Documents.NewFrom(<plantilla>.CATDrawing)` | plano | se abre un CATDrawing nuevo; con plantilla, CIMA no dibuja marco, cajetín ni notas |
| Documento de origen: `TypeName(doc)` = `PartDocument` / `ProductDocument` / `DrawingDocument` (si no, extensión y propiedades `Sheets` / `Part`) | plano y FTA | el registro nombra el documento correcto |
| Plano activo → `DrawingView.GenerativeBehavior.Document` (lectura) y su `.Parent` / `.ReferenceProduct.Parent` | plano y FTA con un plano activo | se encuentra la pieza de las vistas; si no, se busca por nombre en `Documents` |
| `PaperSize = 13` (formato de usuario) + `SetPaperWidth/Height` | plano sin plantilla | la hoja mide lo que indica CIMA; si no, aviso «la composición se adapta a la hoja» |
| `GenerativeBehavior.Document = <pieza>` | cada vista, **también secciones y detalles** | sin enlace propio CATIA deja la sección en blanco; si falla se prueba `GenerativeLinks.CopyLinksTo` desde la vista base |
| `DefineFrontView` / `DefineIsometricView` con vectores H y V | alzado, planta, perfil, isométrica | orientación igual que en el plano de CIMA para cada **vista principal** (Frente −Y, Detrás +Y, Izquierda −X, Derecha +X, Superior +Z, Inferior −Z) |
| `xAxisData` / `yAxisData` y `Scale` de cada vista (la isométrica y los detalles pueden tener su propia escala) | posición y escala | vistas en el mismo sitio que en el PDF de CIMA |
| `DefineSectionView perfil, "SectionView", "Offset", lado, vistaBase` (perfil en coordenadas de la vista base, mm de modelo) | sección A-A | la sección debe cortar por la misma posición que en CIMA; si sale mirando al lado contrario, el lado (0/1) está invertido; si sale desplazada, revisar el origen de la vista de sección |
| `DefineCircularDetailView cx, cy, r, vistaBase` + `Scale` del detalle | detalle B | círculo en la vista base alrededor del plegado o la ranura, vista ampliada en su sitio |
| `Texts.Add` + `Leaders.Add` | llamadas de taladros (también en detalles) | texto con línea de referencia apuntando al taladro |
| `Views.Item(2)` (fondo) + `Factory2D.CreateLine` | marco, cajetín y notas sin plantilla | dibujados en la vista de fondo; con plantilla no se dibuja nada de esto |
| `Tables.Add` + `SetCellString` | lista de piezas (conjuntos) | tabla encima del cajetín |
| `GenerativeBehavior.HiddenLineMode` = 1 (`catHlrModeOn`) en alzado, planta, perfil y detalles; 0 (`catHlrModeOff`) en isométrica y secciones | «Líneas ocultas» | ocultas en discontinuo en las vistas ortogonales. **Confirmar el valor**: la enumeración `CatHiddenLineMode` es `catHlrModeOff = 0`, `catHlrModeOn = 1` (pycatia, R28), pero el ejemplo de la documentación de CATIA dice que `catHLRModeOn` indica que no se dibujan: si salen al revés, invertir los valores en `CimaDrwLines`. Si CATIA rechaza la propiedad, el registro lo avisa |
| `GenerativeBehavior.FilletRepresentation` = 1 (`catFilletRepBoundary`) | todas las vistas | los redondeos se ven como sus aristas límite, como en el plano de CIMA |
| `Factory2D.CreatePoint x, y` (coordenadas de la vista, mm de modelo) + `Selection.VisProperties.SetShow 1` | cotas de CIMA | dos puntos de construcción por cota, ocultos; comprobar que la cota sigue visible con sus puntos ocultos |
| `View.Dimensions.Add(0 = catDimDistance, Array(p1, p2), Array(x1, y1, x2, y2), 1 = catDimHoriz / 2 = catDimVert / 3 = catDimAuto)` | cotas lineales y Ø de ejes | la cota mide la distancia horizontal o vertical entre los puntos (el valor debe coincidir con el de CIMA); si falla se prueba `Dimensions.Add2(0, …, Nothing, 0/90)` y, si tampoco, el valor se escribe como texto en su sitio (aviso en el registro). Confirmar si `Add2` toma el ángulo en grados |
| `DrawingDimension.MoveValue x, y, 0, 0` (subparte 0 = línea de cota y valor) | posición de cada cota | la línea de cota pasa por el punto dado (coordenadas de la vista) y el valor queda donde lo puso CIMA, **fuera de la pieza**. Si queda en otro sitio, confirmar si `MoveValue` usa coordenadas de la vista o de la hoja |
| `DrawingDimension.GetValue().SetPSText 1, "Ø", ""` | diámetros de ejes acotados como distancia | el valor lleva el símbolo Ø delante |
| `Factory2D.CreateClosedCircle cx, cy, r` + `Dimensions.Add(5 = catDimRadius, Array(círculo), Array(x, y), 3)` | radio del plegado en el detalle de chapa | cota de radio con su R; si falla, texto en su sitio |
| `DrawingSheet.GenerateDimensions` | «Añadir también las cotas propias de CATIA» (desactivado por defecto) | cotas generadas por CATIA, que las coloca sobre la geometría; si CATIA muestra un diálogo y el trabajo se queda esperando, desactiva la opción |
| Lectura de la plantilla: `Documents.NewFrom(<plantilla>)`, `Sheets.ActiveSheet.Views.Item(2)` (fondo), `Texts.Item(i).Name/.Text/.x/.y`, `Tables.Item(i).NumberOfRows/NumberOfColumns/GetCellString(f, c)`, `Components.Item(i).Name/.x/.y/.CompRef.Texts`, `GetModifiableObject(nombre)`, `Document.Close` | «Leer de la plantilla» (`%TEMP%\cima\cima-template.vbs`) | lista completa de textos, celdas y textos de dittos; la plantilla se cierra sin guardar y sin preguntar (`DisplayFileAlerts = False`) |
| Escritura del cajetín: `DrawingText.Text = valor` (por nombre, si no por índice), `DrawingTable.SetCellString f, c, valor`, ditto: `GetModifiableObject(nombre).Text = valor` y, si el texto no es modificable en la instancia, el texto de `CompRef` | «Crear plano en CATIA» con plantilla | cada campo cambiado en la pestaña Plano aparece en el cajetín; el registro lista «Cajetin: …» por campo (omitido con motivo si la plantilla no lo tiene). Si un ditto se modifica en su referencia, cambia en todas sus instancias de la hoja |
| `Part.AnnotationSets` + `AddInAProduct(Product, "ISO")` | FTA | se crea (o reutiliza) el conjunto de anotaciones; error claro si la licencia FTA no está disponible |
| `TPSViewFactory.CreateView(plano, 1)` + `ActiveView` | FTA | vistas de anotación en XY, YZ y ZX, creadas en el orden de las vistas del plano (vista principal primero) |
| `UserSurfaces.Generate` / `MakeUserSurfaceNode` | FTA | caras extremas planas buscadas por posición (sin depender del sentido de la normal); cilindros por radio y, si `GetCOG` responde, por el eje del taladro |
| `AnnotationFactory2.CreateSemanticDimension(sup, 1, 1)` (diámetro) y `CreateNonSemanticDimension(sup, 1, 0)` (distancia) | FTA | cada cota prueba las vistas compatibles (la distancia en vistas que contienen su dirección; el diámetro primero en la vista normal al eje); si ninguna sirve, el registro da el error de CATIA por vista |
| `CreateEvoluateText(cilindro, x, y, z, True)` + `Text.Get2dAnnot.Text` | llamadas de taladro | apoyadas en el cilindro del taladro (una llamada con línea de referencia no admite un apoyo paralelo a la vista); notas sin línea de referencia en la cara superior o, si no es plana, en el plano de origen |

En 3DEXPERIENCE el plano se crea con `PLMNewService.PLMCreate "Drawing"` y las anotaciones con la misma API
que en V5: ambas cosas están pendientes de validar en vuestra versión.

## 5. Cambios sobre una pieza existente (pieza nativa traída con «Traer pieza»)

Prueba: abre en CATIA V5 una pieza que no haya creado CIMA, pestaña CATIA › **Traer pieza**, pide en el chat
«añade un taladro de Ø6,5 en el centro de la pieza» y pulsa **Aplicar cambios en CATIA**. Después pide «hazlo de
Ø8», aplica otra vez (debe sustituir el taladro, no añadir otro) y vuelve a pulsar **Traer pieza** (deben volver la
pieza original y el taladro como cambio editable).

| Llamada | Para qué | Qué comprobar |
| --- | --- | --- |
| `Documents.Item(i).Name` + `doc.Activate` | localizar la pieza de la que salió el STEP | si no está abierta, error claro «No se encuentra la pieza…» |
| `MainBody.Sketches.Add` / `ShapeFactory.AddNew…` sobre la pieza existente | añadir los cambios | las operaciones aparecen al final del PartBody, con su nombre de CIMA |
| `RootParameterSet.ParameterSets.CreateSet("CIMA_Cambios")` + `DirectParameters.CreateString` | registro de la sesión (operaciones, bocetos, set de construcción, modelo) | aparece el conjunto de parámetros `CIMA_Cambios` |
| `MainBody.Shapes.Item(nombre)` / `Sketches.Item(nombre)` + `Selection.Delete` | volver a aplicar en la misma sesión | se borran solo las operaciones de esa sesión, nunca las de la pieza |
| `Part.Inactivate` / `Part.Activate` / `Part.IsInactive` | «Traer pieza» de una pieza con cambios de CIMA | el STEP sale sin los cambios de CIMA y, al terminar, quedan activos otra vez |

Si una operación termina con «La operación no quita material», el mensaje lleva ahora los volúmenes medidos
(antes, después y con la dirección invertida): con ese dato se sabe si el boceto quedó fuera de la pieza o si
falla la dirección. Si una operación da «UpdateObject failed», CIMA prueba antes la dirección contraria.

## 6. Chapa nativa (PowerCopy)

Aerospace Sheet Metal no tiene API de automatización (y grabar una macro no captura nada): CIMA crea el alma y el
ala **instanciando la PowerCopy «Alma + ala»** del usuario con `InstanceFactory`. Esta prueba confirma cada llamada
y fija lo que solo CATIA puede decir: **a qué lado de cada plano de apoyo va el material** (los planos son líneas de
molde, OML), **si la PowerCopy crea un cuerpo nuevo** (su componente es el PartBody entero) y los **nombres
definitivos** de entradas y parámetros.

Convención de CIMA (la que CATIA debe reproducir): el plano del alma es su **cara exterior** y el material va hacia
su normal; el borde del contorno donde va el ala es la arista viva virtual donde se cortan las caras exteriores de
alma y ala; la altura del ala se mide por la cara exterior del ala desde ese borde («Length from OML»); radio
interior r (el del estándar) y exterior r + t.

### Preparación

1. En CATIA abre el CATPart de las PowerCopies, edita `PowerCopy.1` (doble clic) y anota en **Inputs** el nombre de
   cada entrada y en **Parameters** los parámetros publicados. Publica al menos la longitud del ala (`F_EOPLength`
   de la Surfacic Flange, «Length from OML»; sin publicar, el ala sale siempre con la altura del CATPart de origen) y,
   si quieres, el ángulo. Guarda y cierra.
2. En CIMA, **Ajustes › CATIA**: elige el CATPart de cada PowerCopy y comprueba los nombres (los valores por
   defecto son los publicados en P1 y P1b; ajustes guardados con los nombres antiguos `Plane.1`, `Line.2`… se
   actualizan solos):

   | PowerCopy | Campo de CIMA | Qué es | Por defecto |
   |---|---|---|---|
   | Alma + ala (P1) | Nombre | | `PowerCopy.1` |
   | | Plano del alma | plano de apoyo del alma (su cara exterior) | `PLANO_WEB` |
   | | Borde del ala | línea del contorno donde va el ala | `BORDE_FLANGE` |
   | | Lateral 1 | línea del lado al principio del borde del ala | `LATERAL_1` |
   | | Borde opuesto | línea opuesta al borde del ala | `BORDE_OPUESTO` |
   | | Lateral 2 | línea del lado al final del borde del ala | `LATERAL_2` |
   | | Plano del ala | plano de apoyo del ala, por el borde del ala | `PLANO_FLANGE` |
   | | Altura | longitud del ala (Length from OML) | `ALTURA_FLANGE` |
   | | Ángulo / radio | el plano del ala ya lleva el ángulo: rellena el ángulo solo si el parámetro publicado es el ángulo alma-ala | vacíos |
   | Alma (P1b) | CATPart | vacío = el mismo que P1 | vacío |
   | | Nombre | | `PowerCopy.1` |
   | | Plano del alma | | `PLANO_WEB` |
   | | Bordes 1 a 4 | líneas en orden alrededor del contorno | `BORDE_1` … `BORDE_4` |

   Un alma sin alas va por P1b; un alma con un ala, por P1; con dos o más alas, sólido de Part Design (falta P2).

3. Carga el ejemplo **Angular de chapa (alma + ala)** (alma de 60 × 200 en XY, ala de 35 en el borde x = 60, chapa de
   1,6 y radio interior 2,4) o, con **Chapa** activado, pide «angular de chapa de 60 x 35 x 200 con tres taladros».
4. Pestaña **CATIA**: elige un modelo de inicio **ASD**. Bajo «Enviar a CATIA» debe leerse «Alma y ala con la
   PowerCopy «PowerCopy.1» de …». Si dice «sólido de Part Design», el texto explica por qué (3DEXPERIENCE, sin modelo
   ASD, PowerCopies sin configurar, más de un ala).

### Prueba

1. **Enviar a CATIA**. El registro debe mostrar, en este orden:
   - `Chapa: tabla «SheetMetal Thickness Table», configuracion N (estándar): espesor t mm comprobado`;
   - `Chapa nativa: entradas de la PowerCopy en el set geometrico «Imported_Elements»`;
   - `PowerCopy: BeginInstanceFactory "PowerCopy.1" correcto`;
   - seis líneas `PowerCopy: PutInputData "…" <- CIMA_… (objeto)` (o `(referencia; …)` si CATIA solo acepta referencias);
   - `PowerCopy: parametro "…" = 35mm` (si la altura está publicada; si no, un aviso);
   - `PowerCopy: Instantiate correcto`, `PowerCopy «PowerCopy.1» instanciada: Web.N, Surfacic Flange.N, …`;
   - `Chapa nativa: volumen en CATIA X mm3, en CIMA Y mm3 (coinciden)` (sin taladros: los taladros van después).
2. En el árbol: **Imported_Elements** con `CIMA_Alma_Plano`, `CIMA_Alma_Borde_Ala`, `CIMA_Alma_Borde_Opuesto`,
   `CIMA_Alma_Lateral_1`, `CIMA_Alma_Lateral_2` y `CIMA_Ala_Plano` (visibles; los puntos `…_Inicio` / `…_Fin`,
   ocultos). Las líneas sobresalen de las esquinas 5 mm (el 10 % del borde más corto en piezas pequeñas). Web y
   Surfacic Flange en el PartBody (o en un cuerpo nuevo `CIMA_Chapa`), y detrás los taladros de Part Design.
3. Compara con el visor de CIMA: material del alma por encima del plano XY, ala hacia +Z en el borde x = 60 con su
   cara exterior en x = 60, borde libre del ala a z = 35, radio interior 2,4 y espesor 1,6 (el del estándar elegido).

| Si en CATIA… | Entonces… |
|---|---|
| el material del alma queda por debajo de XY | marca **Invertir la normal del plano del alma** y repite |
| el ala sale hacia abajo, o su material queda por fuera de x = 60 | marca **Invertir la normal del plano del ala** (si sigue mal, también la del alma) |
| la forma está bien pero el volumen no coincide | estándar elegido (espesor), radio (el de la tabla si no está publicado) o altura del ala (sin publicar queda la de la PowerCopy) |
| aparece el cuerpo `CIMA_Chapa` | la PowerCopy tiene el PartBody como componente. Si el alma y el ala deben entrar en el PartBody, redefine la PowerCopy con Web.1 y Surfacic Flange.1 como componentes |
| `PutInputData "…"` falla con el objeto y con la referencia | el nombre de esa entrada no es el de la PowerCopy: corrígelo en Ajustes › CATIA |
| `BeginInstanceFactory` falla | ruta del CATPart o nombre de la PowerCopy; CIMA ya reintenta abriendo el CATPart y lo dice en el registro |

Si la PowerCopy no llega a instanciarse, el registro da el paso y el texto de CATIA, y CIMA crea el alma y el ala como
sólido de Part Design para que la pieza no quede vacía (el trabajo termina con error para que se vea). **Actualizar**
(reconstruir en el documento) borra antes las entradas `CIMA_…` y el cuerpo `CIMA_Chapa` de la vez anterior.

### Llamadas a confirmar

| Llamada | Para qué | Qué comprobar / si falla |
|---|---|---|
| `Part.Relations.Item(i)`: `.Name`, `.ConfigurationsNb`, `.ColumnsNb`, `.CellAsString(fila, columna)` | encontrar la tabla de espesores y la fila del estándar (`SheetMetalStandard` / `StandardName`) | el registro nombra la tabla y la configuración. Confirmar si `CellAsString(0, c)` devuelve los nombres de columna (CIMA prueba la fila 0 y la 1) |
| `Part.FindObjectByName("Sheet Metal Parameter.1")` + `Part.Relations.SubList(objeto, True)` | tabla colgada del Sheet Metal Parameter, si `Part.Relations` no la lista | idem |
| `DesignTable.Configuration = n` + `Part.Update` | elegir el estándar | el parámetro `…\Thickness` pasa a valer t; si no, CIMA prueba la configuración contigua y lo dice. Sin estándar en el modelo se busca la primera fila de espesor t |
| `Part.Parameters.Item(i)`: `.Name`, `.Value` (`Thickness`, `Bend Radius`) | comprobar espesor y radio | aviso si el radio de la tabla no es el de CIMA |
| `Application.FileSystem.FileExists(ruta)` | el CATPart de las PowerCopies existe | error claro si no |
| `HybridShapeFactory.AddNewPlaneEquation(a, b, c, d)` + `HybridBody.AppendHybridShape` | planos del alma y del ala, normal (a, b, c) hacia el material | **la orientación de la normal decide el lado del material**: es lo que fijan las dos casillas de inversión |
| `HybridShapeFactory.AddNewPointCoord(x, y, z)` + `AddNewLinePtPt(ref1, ref2)` | cuatro líneas de borde, prolongadas más allá de las esquinas | la Web se recorta limpia en las cuatro líneas |
| `Part.GetCustomerFactory("InstanceFactory")` | fábrica de instancias | |
| `InstanceFactory.BeginInstanceFactory nombre, ruta` (si falla: `Documents.Open(ruta)`, `Document.Activate` y reintento; al final `Close`) | cargar la PowerCopy | confirmar si hace falta tener el CATPart abierto |
| `InstanceFactory.BeginInstantiate` + `PutInputData nombre, objeto` (si falla, con `Part.CreateReferenceFromObject(objeto)`) | entradas | el registro dice qué forma aceptó CATIA |
| `InstanceFactory.GetParameter(nombre).ValuateFromString "35mm"` | parámetros publicados (`mm`, `deg`) | aviso si el parámetro no existe |
| `Part.InWorkObject = PartBody` + `InstanceFactory.Instantiate()` + `EndInstantiate` + `EndInstanceFactory` + `Part.Update` | crear Web y Surfacic Flange | operaciones nuevas en el cuerpo; si la pieza no se actualiza, el error de CATIA en el alma y el ala |
| `Part.Bodies.Count`, `Body.Shapes.Item(i).Name` | qué se ha creado y dónde | si aparece un cuerpo nuevo se renombra `CIMA_Chapa` y las operaciones siguientes van en él |
| `SPAWorkbench.GetMeasurable(cuerpo).Volume` | comparar el volumen con el de CIMA | coincide (±0,5 %) |
