# Incorporar casos propios: plantillas y macros VBA

Hay dos formas de «enseñar» a CIMA vuestros casos. Funcionan de manera distinta:

| | Plantillas paramétricas | Catálogo de macros VBA |
|---|---|---|
| Para qué | Piezas o ensamblajes tipo que la IA (o el usuario) genera rellenando valores | Automatizaciones que ya tenéis y que actúan sobre CATIA |
| Dónde actúa | Generación del modelo 3D en CIMA | CATIA, al enviar el modelo o sobre el documento abierto |
| Estado | **Disponible** | **Formato definido, ejecutor pendiente de implementar** |

---

## 1. Plantillas propias (disponible hoy)

Una plantilla es una función que, a partir de unos pocos valores, devuelve un modelo CIMA completo
y válido. Es la forma más fiable de que incluso un modelo de IA pequeño genere bien vuestras piezas
tipo: la IA solo elige la plantilla y rellena valores.

1. Abre `src/shared/templates/catalog.ts` y copia una plantilla parecida (por ejemplo `flange` o
   `plate_holes`).
2. Rellena:
   - `id`: identificador único en minúsculas (`soporte_ala_tipo_a`).
   - `title`, `category`, `keywords`: título y palabras clave en español para la galería y la búsqueda.
   - `description`: **en inglés**, qué es y cuándo usarla. La IA decide con este texto.
   - `params`: cada valor con `kind` (`length`, `angle`, `count`, `bool`, `enum`), valor por
     defecto, rango (`min`/`max`/`step`) y descripción. Los numéricos se convierten en deslizadores y
     en parámetros de usuario en CATIA. Las opciones `bool`/`enum` cambian la estructura (por ejemplo,
     «con nervio» o «sin nervio»).
   - `build(v, name)`: construye el modelo. Usa expresiones con los nombres de los parámetros
     (`'outer_d/2 - 10'`) para que el modelo siga siendo paramétrico en CIMA y en CATIA.
3. Añádela a la lista `TEMPLATES` al final del archivo.
4. Comprueba que todas sus variantes se construyen y generan un script de CATIA válido:

```powershell
npx vitest run tests/templates.test.ts tests/catia-mock-run.test.ts
```

5. `npm run dist` para regenerar la aplicación. La plantilla aparece en la galería
   «Plantillas» y la IA la ve automáticamente en su catálogo.

**Consejo:** si una macro vuestra *crea* una pieza tipo (por ejemplo, una costilla normalizada), a
menudo es mejor convertirla en plantilla. Así funciona también sin CATIA, se previsualiza, se
audita y se exporta a STEP.

---

## 2. Macros VBA para el futuro catálogo (preparación)

El objetivo es que cada macro revisada se convierta en una **herramienta** con ficha. CIMA (y
cualquier cliente MCP) podrá buscarla y lanzarla con sus parámetros, mostrar un formulario para
ejecutarla a mano y dejar que la IA la use cuando encaje. Podéis ir preparándolas ya con este
procedimiento: el ejecutor usará exactamente este formato.

### 2.1 Inventario y clasificación

Para cada macro, decide:

- **Útil y automatizable**: hace algo concreto y no pide nada por pantalla → candidata directa.
- **Necesita adaptación**: usa `UserForm`, `InputBox` o `MsgBox`, o depende de una selección
  manual previa. Hay que crear una variante sin ventanas: un cuadro modal bloquea la automatización
  hasta que alguien lo cierra.
- **Descartable**: duplicada, obsoleta o de un solo uso.

Anota también:
- **Plataforma**: V5, 3DEXPERIENCE o ambas. La mayoría de las vuestras son V5.
- **Efecto**: `solo_lectura` (consulta o informe), `modifica` (cambia el documento) o
  `guarda_archivos`.

### 2.2 Estructura de carpetas

Una carpeta por macro, fuera del repositorio público:

```
macros/
  v5/
    renombrar_arbol_producto/
      macro.yaml          <- ficha
      Arbol.bas           <- módulo exportado del proyecto VBA (o la librería .catvba)
    informe_masas/
      macro.yaml
      informe_masas.catvbs
  3dx/
    ...
```

> **Confidencialidad:** las macros y sus fichas son propiedad de vuestro departamento. No las subáis
> a un repositorio público: usad un repositorio interno o privado, o una carpeta de red. CIMA leerá
> la carpeta indicada en Ajustes.

### 2.3 Contrato de la macro (adaptación mínima)

Para que una macro pueda ejecutarse sin intervención:

1. **Punto de entrada sin ventanas.** Una función pública que recibe los datos como parámetros, en
   el mismo orden que en la ficha, y como **último parámetro** la ruta de un archivo de resultado:

   ```vb
   ' Módulo Arbol (proyecto VBA Macros_MPH.catvba)
   Public Function CimaEntry(prefijo As String, soloSeleccion As Boolean, rutaResultado As String) As Integer
       ' ... lógica existente, sin UserForm / MsgBox ...
       EscribirResultado rutaResultado, "renombradas", nRenombradas
       CimaEntry = 0   ' 0 = OK, otro valor = error
   End Function
   ```

2. **Resultado en archivo**: líneas `clave=valor` (o JSON si ya lo generáis), que CIMA muestra y
   pasa a la IA:

   ```vb
   Sub EscribirResultado(ruta As String, clave As String, valor As Variant)
       Dim f As Integer: f = FreeFile
       Open ruta For Append As #f
       Print #f, clave & "=" & CStr(valor)
       Close #f
   End Sub
   ```

3. **Errores**: devolver un código distinto de 0 y escribir `error=<mensaje>` en el resultado, en
   lugar de mostrar un `MsgBox`.
4. **Documento de trabajo**: actuar sobre `CATIA.ActiveDocument` (V5) o el editor activo (3DX) y
   comprobar el tipo al principio (`TypeName(CATIA.ActiveDocument) = "ProductDocument"`).

La macro original puede seguir existiendo para el uso manual: la versión adaptada solo añade
`CimaEntry` y quita las ventanas.

### 2.4 Ficha (`macro.yaml`)

```yaml
id: renombrar_arbol_producto
titulo: Renombra las instancias del producto según la norma del departamento
cuando_usar: >
  Cuando el usuario pida normalizar nombres de instancias o PartNumbers de un CATProduct
  según la norma MPH (prefijo del programa + numeración).
plataforma: [v5]                 # v5 | 3dx
requiere:
  documento_activo: ProductDocument
efecto: modifica                 # solo_lectura | modifica | guarda_archivos
confirmar: true                  # pedir confirmación antes de ejecutar (obligatorio si modifica)
interactiva: false               # true = aún tiene ventanas: no se ofrece a la IA
entradas:                        # en el orden de los parámetros de CimaEntry (sin la ruta de resultado)
  - nombre: prefijo
    tipo: texto                  # texto | numero | entero | booleano | opcion
    descripcion: Prefijo del programa, p. ej. A400M
  - nombre: soloSeleccion
    tipo: booleano
    defecto: false
    descripcion: Renombrar solo la selección actual
salidas:
  - renombradas: número de instancias renombradas
ejecucion:
  tipo: vba                      # vba (.catvba) | catvbs | catscript | vbs
  libreria: Macros_MPH.catvba
  modulo: Arbol
  funcion: CimaEntry
version: 1.2
responsable: equipo MPH
```

**Consejos para la ficha:**
- `cuando_usar` es lo que la IA lee para decidir: escríbelo como se lo explicarías a un compañero.
- Si la macro modifica o guarda, `confirmar: true`.
- Prueba cada macro adaptada a mano en CATIA con dos o tres documentos reales antes de incluirla.

### 2.5 Qué hará CIMA con esto (siguiente fase)

1. Leer la carpeta de macros indicada en Ajustes y validar cada ficha.
2. Mostrarlas en la pestaña CATIA con un formulario generado desde `entradas` y la ejecución con
   confirmación.
3. Ejecutarlas en el CATIA conectado: proyectos VBA vía `CATIA.SystemService.ExecuteScript`,
   `.catvbs`/`.CATScript`/`.vbs` según su tipo; recoger el resultado y registrarlo.
4. Ofrecerlas a la IA (activable) con dos herramientas, «buscar macro» y «ejecutar macro», sin
   inflar cada petición.
5. Exponerlas también como servidor MCP (`CIMA.exe --mcp`) para Claude Desktop, Claude Code u otros
   clientes.

Cuando tengáis las primeras 10–20 macros revisadas con su ficha, se implementa esta fase y se
prueba con ellas en vuestro CATIA V5.
