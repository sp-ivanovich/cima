/**
 * VBScript generators for the 2D drawing (native CATDrawing) and the 3D annotations (FTA) in CATIA.
 *
 * Both work on the open CATIA session and its active document (normally the part CIMA has just sent):
 *  - Drawing: views with explicit projection vectors (DefineFrontView / DefineIsometricView), sections, scale and
 *    position taken from the CIMA layout, callouts (texts with leaders), notes, parts list and, without a drawing
 *    template, the frame and title block. Optionally CATIA's own "Generate dimensions" (associative, from 3D).
 *  - FTA: an annotation set with front views on the origin planes; overall distances between the extreme faces,
 *    hole diameters (semantic dimensions) and hole callouts / general notes as texts on the entry faces.
 *
 * Only documented automation calls are used (see docs/catia-validacion.md); every step reports its own result,
 * so a call that a CATIA release does not accept is reported without stopping the rest.
 */
import type { CatiaTarget } from '@shared/catia/types'
import type { Annotation3D, DrawingLayout, ViewId } from '@shared/drawing/types'
import { vn, vs } from './generator'
import { vbsRuntime } from './vbs-runtime'

export interface DrawingScriptRequest {
  target: CatiaTarget
  layout: DrawingLayout
  /** .CATDrawing template (V5). Empty = CIMA frame and title block. */
  template?: string
  /** Run CATIA "Generate dimensions" (associative dimensions from the 3D). */
  generateDimensions: boolean
}

export interface AnnotationScriptRequest {
  target: CatiaTarget
  annotations: Annotation3D[]
  notes: string[]
}

const VIEW_NAME: Record<ViewId, string> = { front: 'Alzado', top: 'Planta', side: 'Perfil', iso: 'Isometrica' }

/** VBScript expression for a multi-line text. */
function vtext(lines: string[]): string {
  return lines.map((l) => vs(l)).join(' & vbLf & ')
}

function entry(): string[] {
  return [
    '',
    "' ---------- entry point (external) ----------",
    'If WScript.Arguments.Count > 0 Then',
    '  If WScript.Arguments(0) = "--check" Then WScript.Quit 0',
    'End If',
    'On Error Resume Next',
    'Set G_APP = GetObject(, "CATIA.Application")',
    'If Err.Number <> 0 Then',
    '  CimaEmit "{""t"":""log"",""level"":""error"",""msg"":" & CimaQ("No se pudo conectar con CATIA (" & Err.Number & "): " & Err.Description & ". Abre CATIA y vuelve a intentarlo.") & "}", ""',
    '  CimaEmit "{""t"":""end"",""ok"":false,""errors"":1,""warnings"":0}", ""',
    '  WScript.Quit 2',
    'End If',
    'On Error GoTo 0',
    'CimaRun',
    'If CIMA_ERRORS > 0 Then WScript.Quit 1',
    'WScript.Quit 0',
    '',
  ]
}

/**
 * CimaRun emits the start and end events around CimaMain (the generated body), so an early "Exit Sub" in the body
 * still produces the final report.
 */
function runWrapper(target: CatiaTarget, body: string[]): string[] {
  return [
    'Sub CimaMain()',
    '  On Error Resume Next',
    ...body,
    'End Sub',
    '',
    'Sub CimaRun()',
    '  On Error Resume Next',
    `  G_TARGET = ${vs(target)}`,
    '  G_APP.RefreshDisplay = False',
    '  G_APP.DisplayFileAlerts = False',
    '  Err.Clear',
    `  CimaEmit "{""t"":""start"",""target"":" & CimaQ(G_TARGET) & ",""version"":" & CimaQ(CimaVersion(G_APP)) & "}", "CIMA -> " & CimaVersion(G_APP)`,
    '  CimaMain',
    '  G_APP.RefreshDisplay = True',
    '  G_APP.DisplayFileAlerts = True',
    '  Err.Clear',
    '  Dim okS',
    '  If CIMA_ERRORS = 0 Then okS = "true" Else okS = "false"',
    '  CimaEmit "{""t"":""end"",""ok"":" & okS & ",""errors"":" & CIMA_ERRORS & ",""warnings"":" & CIMA_WARNINGS & "}", "Fin: " & CIMA_ERRORS & " errores, " & CIMA_WARNINGS & " avisos"',
    'End Sub',
  ]
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

const DRAWING_RUNTIME = `
' ---------- CIMA drawing helpers ----------
Dim G_DRW_SHEET, G_DRW_K, G_DRW_VIEWS, G_3DDOC, G_3DOBJ
Set G_DRW_VIEWS = CreateObject("Scripting.Dictionary")
G_DRW_K = 1
Set G_3DDOC = Nothing
Set G_3DOBJ = Nothing

' Paper width (which = 0) or height (1) of the sheet, mm. GetPaperWidth is a function or takes an output argument.
Function CimaPaper(which)
  Dim v
  v = 0
  On Error Resume Next
  If which = 0 Then v = G_DRW_SHEET.GetPaperWidth Else v = G_DRW_SHEET.GetPaperHeight
  If Err.Number <> 0 Or v <= 0 Then
    Err.Clear
    If which = 0 Then G_DRW_SHEET.GetPaperWidth v Else G_DRW_SHEET.GetPaperHeight v
  End If
  Err.Clear
  If Not IsNumeric(v) Then v = 0
  CimaPaper = v
End Function

' Assigns an object to the Document property (by reference first, then by value).
Function CimaSetDoc(gb, obj)
  CimaSetDoc = False
  If IsEmpty(obj) Then Exit Function
  If obj Is Nothing Then Exit Function
  On Error Resume Next
  Err.Clear
  Set gb.Document = obj
  If Err.Number = 0 Then
    CimaSetDoc = True
    Exit Function
  End If
  Err.Clear
  gb.Document = obj
  If Err.Number = 0 Then CimaSetDoc = True
  CIMA_LASTERR = Err.Description
  Err.Clear
End Function

' Links a generative view to the 3D document (the accepted object differs between releases).
Function CimaGenDoc(gb)
  Dim o
  CimaGenDoc = True
  On Error Resume Next
  If Not G_3DOBJ Is Nothing Then
    If CimaSetDoc(gb, G_3DOBJ) Then Exit Function
    Set o = Nothing
    Set o = G_3DOBJ.Parent
    Err.Clear
    If CimaSetDoc(gb, o) Then Exit Function
  End If
  If Not G_3DDOC Is Nothing Then
    Set o = Nothing
    Set o = G_3DDOC.Product
    Err.Clear
    If CimaSetDoc(gb, o) Then Exit Function
    If CimaSetDoc(gb, G_3DDOC) Then Exit Function
    Set o = Nothing
    Set o = G_3DDOC.Part
    Err.Clear
    If CimaSetDoc(gb, o) Then Exit Function
  End If
  Err.Clear
  CimaGenDoc = False
End Function

' Creates a view. kind: "front", "iso" or "section" (prof = Array(x1, y1, x2, y2) in the parent view).
Sub CimaDrwView(id, name, kind, hx, hy, hz, vx, vy, vz, scl, ox, oy, parentId, prof, side)
  Dim v, gb, parent
  On Error Resume Next
  Err.Clear
  Set v = G_DRW_SHEET.Views.Add(name)
  If CimaErr("Views.Add " & name) Then
    CimaFeature id, "error", CIMA_LASTERR
    Exit Sub
  End If
  Set gb = v.GenerativeBehavior
  If kind = "section" Then
    Set parent = Nothing
    If G_DRW_VIEWS.Exists(parentId) Then Set parent = G_DRW_VIEWS(parentId)
    If parent Is Nothing Then
      CimaFeature id, "error", "La vista base de la seccion no existe"
      Exit Sub
    End If
    gb.DefineSectionView prof, "SectionView", "Offset", side, parent.GenerativeBehavior
  Else
    If Not CimaGenDoc(gb) Then
      CimaFeature id, "error", "No se pudo asociar la pieza 3D a la vista: " & CIMA_LASTERR
      Exit Sub
    End If
    If kind = "iso" Then
      gb.DefineIsometricView hx, hy, hz, vx, vy, vz
    Else
      gb.DefineFrontView hx, hy, hz, vx, vy, vz
    End If
  End If
  If CimaErr("Definir vista " & name) Then
    CimaFeature id, "error", CIMA_LASTERR
    Exit Sub
  End If
  v.Scale = scl * G_DRW_K
  If Err.Number <> 0 Then
    Err.Clear
    v.Scale2 = scl * G_DRW_K
  End If
  Err.Clear
  v.xAxisData = ox * G_DRW_K
  v.yAxisData = oy * G_DRW_K
  If Err.Number <> 0 Then
    Err.Clear
    v.X = ox * G_DRW_K
    v.Y = oy * G_DRW_K
  End If
  Err.Clear
  gb.Update
  If Err.Number <> 0 Then
    CimaFeature id, "error", "Actualizar vista: " & Err.Description
    Err.Clear
    Exit Sub
  End If
  G_DRW_VIEWS.Add id, v
  CimaFeature id, "ok", name
End Sub

' Leader text of a view, coordinates in the view (model mm).
Sub CimaDrwCallout(viewId, txt, ax, ay, tx, ty)
  Dim v, t, ld
  On Error Resume Next
  If Not G_DRW_VIEWS.Exists(viewId) Then Exit Sub
  Set v = G_DRW_VIEWS(viewId)
  Err.Clear
  Set t = v.Texts.Add(txt, tx, ty)
  If Err.Number = 0 Then
    t.SetFontSize 0, 0, 3.5
    Set ld = t.Leaders.Add(ax, ay)
  End If
  If Err.Number <> 0 Then CimaLog "warn", "Llamada " & Replace(txt, vbLf, " ") & ": " & Err.Description
  Err.Clear
End Sub

' Line and text of the background view (sheet mm, scaled with the sheet factor).
Sub CimaBgLine(f2, x1, y1, x2, y2)
  On Error Resume Next
  f2.CreateLine x1 * G_DRW_K, y1 * G_DRW_K, x2 * G_DRW_K, y2 * G_DRW_K
  Err.Clear
End Sub

Sub CimaBgText(bg, txt, x, y, size)
  Dim t
  On Error Resume Next
  Set t = bg.Texts.Add(txt, x * G_DRW_K, y * G_DRW_K)
  If Err.Number = 0 Then t.SetFontSize 0, 0, size
  Err.Clear
End Sub
`

function drawingBody(req: DrawingScriptRequest): string[] {
  const L = req.layout
  const B: string[] = ['  Dim ed3, svc, edD, root, ddoc, aw, ah, bg, f2, tbl, i']
  const fail = (msg: string) => [`    CimaLog "error", ${msg}`, '    Exit Sub']
  if (req.target === '3dx') {
    B.push(
      "  ' 3DEXPERIENCE: the 3D object of the active editor, then a new Drawing representation.",
      '  Set ed3 = G_APP.ActiveEditor',
      '  Set G_3DOBJ = ed3.ActiveObject',
      '  If Err.Number <> 0 Or G_3DOBJ Is Nothing Then',
      ...fail('"Abre en CATIA la pieza (3D Shape) de la que quieres el plano"'),
      '  End If',
      '  Err.Clear',
      '  Set svc = G_APP.GetSessionService("PLMNewService")',
      '  Set edD = Nothing',
      '  svc.PLMCreate "Drawing", edD',
      '  If Err.Number <> 0 Or edD Is Nothing Then',
      ...fail('"No se pudo crear el Drawing en 3DEXPERIENCE (PLMCreate): " & Err.Description'),
      '  End If',
      '  Set root = edD.ActiveObject',
      '  Set G_DRW_SHEET = root.Sheets.ActiveSheet',
      '  If Err.Number <> 0 Then',
      '    Err.Clear',
      '    Set G_DRW_SHEET = root.Sheets.Item(1)',
      '  End If',
    )
  } else {
    B.push(
      "  ' V5: the active part or product, then a new drawing document.",
      '  Set G_3DDOC = G_APP.ActiveDocument',
      '  If Err.Number <> 0 Then',
      ...fail('"No hay ningun documento activo en CATIA: abre la pieza o el producto"'),
      '  End If',
      '  If TypeName(G_3DDOC) = "DrawingDocument" Then',
      ...fail('"El documento activo ya es un plano: activa la pieza o el producto"'),
      '  End If',
      '  Err.Clear',
      req.template ? `  Set ddoc = G_APP.Documents.NewFrom(${vs(req.template)})` : '  Set ddoc = G_APP.Documents.Add("Drawing")',
      '  If CimaErr("Documento de plano") Then',
      ...fail(req.template ? '"No se pudo abrir la plantilla de plano: " & CIMA_LASTERR' : 'CIMA_LASTERR'),
      '  End If',
      '  Set G_DRW_SHEET = ddoc.Sheets.ActiveSheet',
      '  If Err.Number <> 0 Then',
      '    Err.Clear',
      '    Set G_DRW_SHEET = ddoc.Sheets.Item(1)',
      '  End If',
    )
  }
  if (!req.template) {
    B.push(
      "  ' Sheet size: user-defined paper (catPaperUser), checked by reading it back.",
      '  Err.Clear',
      '  G_DRW_SHEET.PaperSize = 13',
      `  G_DRW_SHEET.SetPaperWidth ${vn(L.width)}`,
      `  G_DRW_SHEET.SetPaperHeight ${vn(L.height)}`,
      '  Err.Clear',
    )
  }
  B.push(
    '  aw = CimaPaper(0)',
    '  ah = CimaPaper(1)',
    '  If aw > 0 And ah > 0 Then',
    `    G_DRW_K = aw / ${vn(L.width)}`,
    `    If ah / ${vn(L.height)} < G_DRW_K Then G_DRW_K = ah / ${vn(L.height)}`,
    '  End If',
    `  If Abs(G_DRW_K - 1) > 0.01 Then CimaLog "warn", "La hoja mide " & Round(aw) & " x " & Round(ah) & " mm (CIMA la preparo en ${L.format}): la composicion se adapta a la hoja."`,
    `  G_PARTID = "plano"`,
  )
  // Views: base views first, sections after their parent.
  const ordered = [...L.views].sort((a, b) => Number(!!a.section) - Number(!!b.section))
  for (const v of ordered) {
    const kind = v.section ? 'section' : v.id === 'iso' ? 'iso' : 'front'
    const name = v.section ? `Seccion ${v.section.label}-${v.section.label}` : VIEW_NAME[v.id]
    const prof = v.section ? `Array(${v.section.profile.map(vn).join(', ')})` : 'Array(0, 0, 0, 0)'
    B.push(
      `  CimaDrwView ${vs(v.id)}, ${vs(name)}, ${vs(kind)}, ${v.H.map(vn).join(', ')}, ${v.V.map(vn).join(', ')}, ${vn(L.scale)}, ${vn(v.ox)}, ${vn(v.oy)}, ${vs(v.section?.parent ?? '')}, ${prof}, ${v.section?.side ?? 0}`,
    )
  }
  for (const c of L.callouts) {
    B.push(`  CimaDrwCallout ${vs(c.view)}, ${vtext(c.lines)}, ${vn(c.anchor[0])}, ${vn(c.anchor[1])}, ${vn(c.at[0])}, ${vn(c.at[1])}`)
  }
  // Background: notes, parts list and (without template) frame and title block.
  B.push('  Err.Clear', '  Set bg = G_DRW_SHEET.Views.Item(2)', '  bg.Activate', '  Set f2 = bg.Factory2D', '  Err.Clear')
  if (!req.template) {
    const [fx0, fy0, fx1, fy1] = L.frame
    const [tx0, ty0, tx1, ty1] = L.titleRect
    const lines: Array<[number, number, number, number]> = [
      [fx0, fy0, fx1, fy0],
      [fx1, fy0, fx1, fy1],
      [fx1, fy1, fx0, fy1],
      [fx0, fy1, fx0, fy0],
      [tx0, ty0, tx0, ty1],
      [tx0, ty1, tx1, ty1],
      [tx0, ty0 + 24, tx1, ty0 + 24],
      [tx0, ty0 + 12, tx1, ty0 + 12],
      [tx0 + 50, ty0 + 24, tx0 + 50, ty1],
      [tx0 + 35, ty0 + 12, tx0 + 35, ty0 + 24],
      [tx0 + 62, ty0 + 12, tx0 + 62, ty0 + 24],
      [tx0 + 150, ty0, tx0 + 150, ty0 + 24],
      [tx0 + 70, ty0, tx0 + 70, ty0 + 12],
      [tx0 + 95, ty0, tx0 + 95, ty0 + 12],
      [tx0 + 115, ty0, tx0 + 115, ty0 + 12],
    ]
    for (const [a, b, c, d] of lines) B.push(`  CimaBgLine f2, ${vn(a)}, ${vn(b)}, ${vn(c)}, ${vn(d)}`)
    const t = L.title
    const cell = (label: string, value: string, x: number, yTop: number, h: number, size = 3.5) => {
      B.push(`  CimaBgText bg, ${vs(label)}, ${vn(x + 1.5)}, ${vn(yTop - 0.6)}, 1.8`)
      if (value) B.push(`  CimaBgText bg, ${vs(value)}, ${vn(x + 1.5)}, ${vn(yTop - h / 2 + size / 2)}, ${size}`)
    }
    cell('Organizacion', t.organization ?? '', tx0, ty1, 16)
    cell('Titulo', t.title, tx0 + 50, ty1, 16, 5)
    cell('Autor', t.author ?? '', tx0, ty0 + 24, 12)
    cell('Fecha', t.date, tx0 + 35, ty0 + 24, 12)
    cell('N. de plano', t.number, tx0 + 62, ty0 + 24, 12)
    cell('Rev.', t.revision ?? '', tx0 + 150, ty0 + 24, 12)
    cell('Material', t.material ?? '', tx0, ty0 + 12, 12)
    cell('Escala', t.scaleText, tx0 + 70, ty0 + 12, 12)
    cell('Formato', L.format, tx0 + 95, ty0 + 12, 12)
    cell('Proyeccion', L.projection === 'first' ? 'Europea (ISO E)' : 'Americana (ISO A)', tx0 + 115, ty0 + 12, 12, 2.5)
    cell('Hoja', '1 / 1', tx0 + 150, ty0 + 12, 12)
  }
  if (L.notes.length) {
    const notes = ['NOTAS', ...L.notes.map((n, i) => `${i + 1}. ${n}`)]
    B.push(`  CimaBgText bg, ${vtext(notes)}, ${vn(L.frame[0] + 5)}, ${vn(L.frame[1] + 6 + 4.6 * notes.length)}, 3`)
  }
  if (L.bom.length) {
    const rows = L.bom.length + 1
    const x = L.titleRect[0]
    const y = L.titleRect[3] + 6 * rows
    B.push(
      `  Set tbl = bg.Tables.Add(${vn(x)} * G_DRW_K, ${vn(y)} * G_DRW_K, ${rows}, 4, 6, 45)`,
      '  If Err.Number = 0 Then',
      '    tbl.SetColumnSize 1, 15',
      '    tbl.SetColumnSize 2, 95',
      '    tbl.SetColumnSize 3, 20',
      '    tbl.SetColumnSize 4, 50',
      ...[['Pos.', 'Denominacion', 'Cant.', 'Material'], ...L.bom.map((r) => [String(r.item), r.name, String(r.qty), r.material ?? ''])].flatMap(
        (row, ri) => row.map((cellText, ci) => `    tbl.SetCellString ${ri + 1}, ${ci + 1}, ${vs(cellText)}`),
      ),
      '  End If',
      '  If Err.Number <> 0 Then CimaLog "warn", "Lista de piezas: " & Err.Description',
      '  Err.Clear',
    )
  }
  B.push('  Err.Clear', '  G_DRW_SHEET.Views.Item(1).Activate', '  Err.Clear')
  if (req.generateDimensions) {
    B.push(
      "  ' Associative dimensions from the 3D (CATIA Generate Dimensions).",
      '  G_DRW_SHEET.GenerateDimensions',
      '  If Err.Number <> 0 Then',
      '    CimaFeature "cotas", "error", "Generar cotas: " & Err.Description',
      '    Err.Clear',
      '  Else',
      '    CimaFeature "cotas", "ok", "Cotas generadas desde el 3D"',
      '  End If',
    )
  }
  B.push('  G_DRW_SHEET.Update', '  Err.Clear')
  return B
}

export function generateDrawingScript(req: DrawingScriptRequest): string {
  const header = [
    `' CIMA -> CATIA ${req.target.toUpperCase()} - plano 2D generado automaticamente`,
    `' Hoja ${req.layout.format}, escala ${req.layout.title.scaleText}`,
    "' Ejecucion: cscript //nologo //U este_archivo.vbs   (con CATIA abierto y la pieza activa)",
    '',
  ]
  return [...header, vbsRuntime('vbs'), DRAWING_RUNTIME, ...runWrapper(req.target, drawingBody(req)), ...entry()].join('\r\n')
}

// ---------------------------------------------------------------------------
// 3D annotations (FTA)
// ---------------------------------------------------------------------------

const FTA_RUNTIME = `
' ---------- CIMA 3D annotation (FTA) helpers ----------
Dim G_FTA_SET, G_FTA_FAC, G_FTA_FAC2, G_FTA_VIEWS(2)

' Annotation set of the part: an existing one, else a new ISO set.
Function CimaFtaSet()
  Dim sets, aset
  Set aset = Nothing
  Set CimaFtaSet = Nothing
  On Error Resume Next
  Set sets = G_PART.AnnotationSets
  If Err.Number <> 0 Then
    CIMA_LASTERR = "Esta sesion no expone la API de anotaciones (licencia FTA?): " & Err.Description
    Err.Clear
    Exit Function
  End If
  If sets.Count > 0 Then Set aset = sets.Item(1)
  Err.Clear
  If aset Is Nothing And Not G_DOC Is Nothing Then
    Set aset = sets.AddInAProduct(G_DOC.Product, "ISO")
    If Err.Number <> 0 Then Set aset = Nothing
    Err.Clear
  End If
  If aset Is Nothing Then
    Set aset = sets.Add("ISO")
    If Err.Number <> 0 Then
      CIMA_LASTERR = "No se pudo crear el conjunto de anotaciones: " & Err.Description
      Set aset = Nothing
    End If
    Err.Clear
  End If
  Set CimaFtaSet = aset
End Function

' Front annotation view on an origin plane (0 = XY, 1 = YZ, 2 = ZX).
Function CimaFtaView(which)
  Dim pl
  Set CimaFtaView = Nothing
  On Error Resume Next
  If which = 0 Then Set pl = G_PART.OriginElements.PlaneXY
  If which = 1 Then Set pl = G_PART.OriginElements.PlaneYZ
  If which = 2 Then Set pl = G_PART.OriginElements.PlaneZX
  Set CimaFtaView = G_FTA_SET.TPSViewFactory.CreateView(G_PART.CreateReferenceFromObject(pl), 1)
  Err.Clear
End Function

Sub CimaFtaUseView(which)
  On Error Resume Next
  If G_FTA_VIEWS(which) Is Nothing Then Exit Sub
  Set G_FTA_SET.ActiveView = G_FTA_VIEWS(which)
  If Err.Number <> 0 Then
    Err.Clear
    G_FTA_SET.ActiveView = G_FTA_VIEWS(which)
  End If
  Err.Clear
End Sub

' User surface of the first face matching the filter (cylinders can be filtered by radius).
Function CimaFtaSurface(nAxis, nSign, onAxis, onAt, surf, radius)
  Dim refs(), n, i, mode, us, m, r, pick
  Set CimaFtaSurface = Nothing
  ReDim refs(0)
  n = CimaCollectFaces(refs, nAxis, nSign, onAxis, onAt, surf, 0.01)
  If n = 0 Then Exit Function
  pick = 0
  On Error Resume Next
  If radius > 0 Then
    pick = -1
    For i = 0 To n - 1
      Err.Clear
      Set m = G_SPA.GetMeasurable(refs(i))
      r = m.Radius
      If Err.Number = 0 Then
        If Abs(r - radius) < 0.01 Then
          pick = i
          Exit For
        End If
      End If
    Next
    Err.Clear
    If pick < 0 Then Exit Function
  End If
  Set refs(0) = refs(pick)
  G_TOPO_NAMES(0) = G_TOPO_NAMES(pick)
  Set G_TOPO_VALS(0) = G_TOPO_VALS(pick)
  CimaKeepRefs refs, 1
  For mode = 0 To 2
    Set refs(0) = G_TOPO_REFS0(0)
    If CimaDressRefs(refs, 1, mode) Then
      Err.Clear
      Set us = G_PART.UserSurfaces.Generate(refs(0))
      If Err.Number = 0 Then
        Set CimaFtaSurface = us
        Exit Function
      End If
    End If
  Next
  Err.Clear
End Function

Sub CimaFtaSetText(an, txt)
  Dim t2
  On Error Resume Next
  Set t2 = an.Text.Get2dAnnot
  t2.Text = txt
  If Err.Number <> 0 Then
    Err.Clear
    an.Text.Text = txt
  End If
  Err.Clear
  an.ModifyVisu
  Err.Clear
End Sub

' Text on a face, with or without leader. (x, y, z) is a point on the face.
Sub CimaFtaText(id, view, nAxis, nSign, onAxis, onAt, x, y, z, txt, withLeader)
  Dim us, an
  Set us = CimaFtaSurface(nAxis, nSign, onAxis, onAt, "plane", 0)
  If us Is Nothing Then
    CimaFeature id, "skipped", "No se encontro la cara para la nota"
    Exit Sub
  End If
  CimaFtaUseView view
  On Error Resume Next
  Err.Clear
  Set an = G_FTA_FAC.CreateEvoluateText(us, x, y, z, withLeader)
  If CimaErr("CreateEvoluateText") Then
    CimaFeature id, "error", CIMA_LASTERR
    Exit Sub
  End If
  CimaFtaSetText an, txt
  CimaFeature id, "ok", ""
End Sub

' Diameter of a cylindrical face of the given radius.
Sub CimaFtaDiameter(id, view, radius)
  Dim us, an
  Set us = CimaFtaSurface(-1, 0, -1, 0, "cylinder", radius)
  If us Is Nothing Then
    CimaFeature id, "skipped", "No se encontro el cilindro"
    Exit Sub
  End If
  CimaFtaUseView view
  On Error Resume Next
  Set an = Nothing
  Err.Clear
  If Not IsEmpty(G_FTA_FAC2) Then
    If Not G_FTA_FAC2 Is Nothing Then Set an = G_FTA_FAC2.CreateSemanticDimension(us, 1, 1)
  End If
  If Err.Number <> 0 Or an Is Nothing Then
    Err.Clear
    Set an = G_FTA_FAC.CreateNonSemanticDimension(us, 1, 1)
  End If
  If CimaErr("Cota de diametro") Then
    CimaFeature id, "error", CIMA_LASTERR
    Exit Sub
  End If
  an.ModifyVisu
  Err.Clear
  CimaFeature id, "ok", ""
End Sub

' Distance between the two extreme planar faces along an axis.
Sub CimaFtaDistance(id, view, axis, vmin, vmax)
  Dim us1, us2, node, an
  Set us1 = CimaFtaSurface(axis, -1, axis, vmin, "plane", 0)
  Set us2 = CimaFtaSurface(axis, 1, axis, vmax, "plane", 0)
  If us1 Is Nothing Or us2 Is Nothing Then
    CimaFeature id, "skipped", "Los extremos no son caras planas"
    Exit Sub
  End If
  CimaFtaUseView view
  On Error Resume Next
  Err.Clear
  Set node = G_PART.UserSurfaces.MakeUserSurfaceNode(us1, us2)
  Set an = G_FTA_FAC.CreateNonSemanticDimension(node, 1, 0)
  If CimaErr("Cota de distancia") Then
    CimaFeature id, "error", CIMA_LASTERR
    Exit Sub
  End If
  an.ModifyVisu
  Err.Clear
  CimaFeature id, "ok", ""
End Sub
`

const AXIS_VIEW: Record<0 | 1 | 2, number> = { 0: 1, 1: 2, 2: 0 }

function axisOf(d: readonly number[]): 0 | 1 | 2 | null {
  for (const i of [0, 1, 2] as const) if (Math.abs(Math.abs(d[i]!) - 1) < 1e-6) return i
  return null
}

function annotationBody(req: AnnotationScriptRequest): string[] {
  const B: string[] = [
    '  Dim doc, ed, prt',
    '  Set doc = Nothing',
    '  Set ed = Nothing',
    '  Set prt = Nothing',
    '  If G_TARGET = "3dx" Then',
    '    Set ed = G_APP.ActiveEditor',
    '    Set prt = ed.ActiveObject',
    '    Set G_SEL = ed.Selection',
    '    Set G_SPA = ed.GetService("MeasurableService")',
    '  Else',
    '    Set doc = G_APP.ActiveDocument',
    '    Set prt = doc.Part',
    '    Set G_SEL = doc.Selection',
    '    Set G_SPA = doc.GetWorkbench("SPAWorkbench")',
    '  End If',
    '  If Err.Number <> 0 Or prt Is Nothing Then',
    '    CimaLog "error", "El documento activo de CATIA no es una pieza: abre la pieza que quieres anotar"',
    '    Exit Sub',
    '  End If',
    '  Err.Clear',
    '  Set G_DOC = doc',
    '  Set G_PART = prt',
    '  Set G_BODY = prt.MainBody',
    '  G_PARTID = "anotaciones"',
    '  Set G_FTA_SET = CimaFtaSet()',
    '  If G_FTA_SET Is Nothing Then',
    '    CimaLog "error", CIMA_LASTERR',
    '    Exit Sub',
    '  End If',
    '  Set G_FTA_FAC = G_FTA_SET.AnnotationFactory',
    '  Set G_FTA_FAC2 = Nothing',
    '  Set G_FTA_FAC2 = G_FTA_SET.AnnotationFactory2',
    '  Err.Clear',
    '  Set G_FTA_VIEWS(0) = CimaFtaView(0)',
    '  Set G_FTA_VIEWS(1) = CimaFtaView(1)',
    '  Set G_FTA_VIEWS(2) = CimaFtaView(2)',
    '  Err.Clear',
  ]
  let top: { axis: 0 | 1 | 2; at: number; p: number[] } | null = null
  for (const a of req.annotations) {
    if (a.kind === 'overall') {
      const k = a.axis
      B.push(`  CimaFtaDistance ${vs(a.id)}, ${AXIS_VIEW[k === 2 ? 1 : 2]}, ${k}, ${vn(a.min)}, ${vn(a.max)}`)
      if (k === 2) top = { axis: 2, at: a.max, p: [0, 0, a.max] }
    } else if (a.kind === 'hole') {
      const k = axisOf(a.axis)
      if (k === null) {
        B.push(`  G_PARTID = "anotaciones": CimaFeature ${vs(a.id)}, "skipped", "Taladro con eje inclinado"`)
        continue
      }
      const view = AXIS_VIEW[k]
      const c = a.centers[0]!
      // Point on the entry face next to the hole (outside its radius).
      const u = k === 0 ? 1 : 0
      const p = [...c]
      p[u] = p[u]! + a.diameter / 2 + 1.5
      const outward = -a.axis[k]! // entry face normal points against the drilling direction
      B.push(`  CimaFtaText ${vs(`${a.id}_txt`)}, ${view}, ${k}, ${outward > 0 ? 1 : -1}, ${k}, ${vn(c[k]!)}, ${p.map(vn).join(', ')}, ${vtext(a.lines)}, True`)
      B.push(`  CimaFtaDiameter ${vs(`${a.id}_dia`)}, ${view}, ${vn(a.diameter / 2)}`)
    } else if (a.kind === 'diameter' && !a.inner) {
      const k = axisOf(a.axis)
      if (k === null) continue
      B.push(`  CimaFtaDiameter ${vs(a.id)}, ${AXIS_VIEW[k]}, ${vn(a.diameter / 2)}`)
    }
  }
  if (req.notes.length) {
    const t = top ?? { axis: 2 as const, at: 0, p: [0, 0, 0] }
    B.push(`  CimaFtaText "notas", 0, ${t.axis}, 1, ${t.axis}, ${vn(t.at)}, ${t.p.map(vn).join(', ')}, ${vtext(req.notes)}, False`)
  }
  B.push('  G_PART.Update', '  Err.Clear')
  return B
}

export function generateAnnotationScript(req: AnnotationScriptRequest): string {
  const header = [
    `' CIMA -> CATIA ${req.target.toUpperCase()} - anotaciones 3D (FTA) generadas automaticamente`,
    "' Ejecucion: cscript //nologo //U este_archivo.vbs   (con CATIA abierto y la pieza activa)",
    '',
  ]
  return [...header, vbsRuntime('vbs'), FTA_RUNTIME, ...runWrapper(req.target, annotationBody(req)), ...entry()].join('\r\n')
}
