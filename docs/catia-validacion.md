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

Se lanzan desde la pestaña **Plano** sobre el documento activo de CATIA (abre o envía antes la pieza). El
script queda en `%TEMP%\cima\cima-drawing-*.vbs` / `cima-fta-*.vbs` y el registro de la pestaña CATIA indica el
resultado de cada vista y de cada anotación.

Prueba recomendada: carga el ejemplo «Escuadra en L», envíala a CATIA y, con la pieza activa, pulsa
**Crear plano en CATIA** (sin plantilla y luego con una plantilla `.CATDrawing` del programa) y
**Anotaciones 3D (FTA)**.

| Punto | Dónde | Qué comprobar / si falla |
|---|---|---|
| `Documents.Add("Drawing")` / `Documents.NewFrom(<plantilla>.CATDrawing)` | plano | se abre un CATDrawing nuevo |
| `PaperSize = 13` (formato de usuario) + `SetPaperWidth/Height` | plano sin plantilla | la hoja mide lo que indica CIMA; si no, aviso «la composición se adapta a la hoja» |
| `GenerativeBehavior.Document = <pieza>` | cada vista | se prueban la pieza, su Product y el documento; error «No se pudo asociar la pieza 3D a la vista» si ninguno vale |
| `DefineFrontView` / `DefineIsometricView` con vectores H y V | alzado, planta, perfil, isométrica | orientación igual que en el plano de CIMA (alzado visto desde −Y, planta desde +Z) |
| `xAxisData` / `yAxisData` y `Scale` de la vista | posición y escala | vistas en el mismo sitio que en el PDF de CIMA |
| `DefineSectionView perfil, "SectionView", "Offset", lado, vistaBase` | sección A-A | si la sección sale mirando al lado contrario, el lado (0/1) está invertido |
| `Texts.Add` + `Leaders.Add` | llamadas de taladros | texto con línea de referencia apuntando al taladro |
| `Views.Item(2)` (fondo) + `Factory2D.CreateLine` | marco y cajetín sin plantilla | marco y cajetín dibujados en la vista de fondo |
| `Tables.Add` + `SetCellString` | lista de piezas (conjuntos) | tabla encima del cajetín |
| `DrawingSheet.GenerateDimensions` | «Cotas asociativas de CATIA» | cotas generadas; si CATIA muestra un diálogo y el trabajo se queda esperando, desactiva la opción |
| `Part.AnnotationSets` + `AddInAProduct(Product, "ISO")` | FTA | se crea (o reutiliza) el conjunto de anotaciones; error claro si la licencia FTA no está disponible |
| `TPSViewFactory.CreateView(plano, 1)` + `ActiveView` | FTA | vistas de anotación en XY, YZ y ZX |
| `UserSurfaces.Generate` / `MakeUserSurfaceNode` | FTA | depende de la búsqueda topológica (mismas palabras clave que los redondeos) |
| `AnnotationFactory2.CreateSemanticDimension(sup, 1, 1)` (diámetro) y `CreateNonSemanticDimension(sup, 1, 0)` (distancia) | FTA | cotas de diámetro de taladros y cotas generales |
| `CreateEvoluateText` + `Text.Get2dAnnot.Text` | FTA | llamadas de taladro y notas con el texto de CIMA |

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
