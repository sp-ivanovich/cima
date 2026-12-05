/**
 * VBScript generators for the 2D drawing (native CATDrawing) and the 3D annotations (FTA) in CATIA.
 *
 * Both work on the open CATIA session. The 3D document is the active part or product; when the active document is
 * a drawing, the part or product its views show; else the part CIMA sent last if it is still open (CatiaSourceHint).
 * The log says which document was used.
 *  - Drawing: views with explicit projection vectors (DefineFrontView / DefineIsometricView), sections
 *    (DefineSectionView) and detail views (DefineCircularDetailView), each with its own link to the 3D document,
 *    scale and position taken from the CIMA layout, callouts (texts with leaders), parts list and, without a drawing
 *    start model, the frame, title block and notes (a start model brings its own). Optionally CATIA's own
 *    "Generate dimensions" (associative, from 3D).
 *  - FTA: an annotation set with front views on the origin planes (main view of the drawing first); overall
 *    distances between the extreme planar faces, diameters of holes, discs and shaft steps (semantic dimensions
 *    when possible) and hole callouts / general notes as texts. Each annotation tries the compatible views in turn
 *    and logs why it could not be created.
 *
 * Only documented automation calls are used (see docs/catia-validacion.md); every step reports its own result,
 * so a call that a CATIA release does not accept is reported without stopping the rest.
 */
import type { CatiaSourceHint, CatiaTarget, TemplateWrite } from '@shared/catia/types'
import type { Annotation3D, DrawingLayout, LayoutDimension } from '@shared/drawing/types'
import { coveredOverallAxes, fmtDim } from '@shared/drawing/annotate'
import { vn, vs } from './generator'
import { vbsRuntime } from './vbs-runtime'

export interface DrawingScriptRequest {
  target: CatiaTarget
  layout: DrawingLayout
  /** .CATDrawing start model (V5): it brings frame, title block and notes. Empty = CIMA ones. */
  template?: string
  /** Title block values of the start model (only with a template). */
  templateFields?: TemplateWrite[]
  /** Also run CATIA "Generate dimensions" (CATIA's own dimensions, on the geometry). */
  generateDimensions: boolean
  source?: CatiaSourceHint
}

export interface AnnotationScriptRequest {
  target: CatiaTarget
  annotations: Annotation3D[]
  notes: string[]
  bbox?: [[number, number, number], [number, number, number]]
  /** Normals of the drawing's principal views, main view first. */
  viewNormals?: Array<[number, number, number]>
  source?: CatiaSourceHint
}

/** VBScript expression for a multi-line text. */
function vtext(lines: string[]): string {
  return lines.map((l) => vs(l)).join(' & vbLf & ')
}

/** VBScript array of strings. */
function vsArray(names: string[] | undefined): string {
  const list = [...new Set((names ?? []).map((n) => n.trim()).filter(Boolean))]
  return `Array(${list.map(vs).join(', ')})`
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
// Source document (V5): active part/product, the 3D document of an active drawing, or a document by name
// ---------------------------------------------------------------------------

const SOURCE_RUNTIME = `
' ---------- CIMA source document ----------
' Kind of a CATIA document: "part", "product", "drawing" or "" (type name, file extension, then its properties).
Function CimaDocKind(d)
  Dim t, n, o
  CimaDocKind = ""
  On Error Resume Next
  t = ""
  t = TypeName(d)
  If t = "PartDocument" Then CimaDocKind = "part"
  If t = "ProductDocument" Then CimaDocKind = "product"
  If t = "DrawingDocument" Then CimaDocKind = "drawing"
  If CimaDocKind <> "" Then Exit Function
  n = ""
  n = LCase(CStr(d.Name))
  If Right(n, 8) = ".catpart" Then CimaDocKind = "part"
  If Right(n, 11) = ".catproduct" Then CimaDocKind = "product"
  If Right(n, 11) = ".catdrawing" Then CimaDocKind = "drawing"
  If CimaDocKind <> "" Then Exit Function
  Err.Clear
  Set o = Nothing
  Set o = d.Sheets
  If Err.Number = 0 And Not o Is Nothing Then
    CimaDocKind = "drawing"
    Exit Function
  End If
  Err.Clear
  Set o = Nothing
  Set o = d.Part
  If Err.Number = 0 And Not o Is Nothing Then
    CimaDocKind = "part"
    Exit Function
  End If
  Err.Clear
  Set o = Nothing
  Set o = d.Product
  If Err.Number = 0 And Not o Is Nothing Then
    Set o = Nothing
    Set o = d.Selection
    If Err.Number = 0 And Not o Is Nothing Then CimaDocKind = "product"
  End If
  Err.Clear
End Function

' Document owning an object (product, part, body...): its reference product's document, else up the Parent chain.
Function CimaOwnerDoc(o)
  Dim cur, nxt, i, k
  Set CimaOwnerDoc = Nothing
  On Error Resume Next
  Set cur = o
  Err.Clear
  Set nxt = Nothing
  Set nxt = o.ReferenceProduct.Parent
  If Err.Number = 0 And Not nxt Is Nothing Then
    k = CimaDocKind(nxt)
    If k = "part" Or k = "product" Then
      Set CimaOwnerDoc = nxt
      Exit Function
    End If
  End If
  Err.Clear
  For i = 0 To 8
    If cur Is Nothing Then Exit Function
    k = CimaDocKind(cur)
    If k = "part" Or k = "product" Then
      Set CimaOwnerDoc = cur
      Exit Function
    End If
    Set nxt = Nothing
    Set nxt = cur.Parent
    If Err.Number <> 0 Then
      Err.Clear
      Exit Function
    End If
    Set cur = nxt
  Next
End Function

' 3D document shown by the views of a drawing document (the first generative view linked to a part or product).
Function CimaDrawingSource(drw)
  Dim sh, i, j, o, d
  Set CimaDrawingSource = Nothing
  On Error Resume Next
  For i = 1 To drw.Sheets.Count
    Set sh = drw.Sheets.Item(i)
    For j = 1 To sh.Views.Count
      Set o = Nothing
      Set o = sh.Views.Item(j).GenerativeBehavior.Document
      Err.Clear
      If Not IsEmpty(o) Then
        If Not o Is Nothing Then
          Set d = CimaOwnerDoc(o)
          If Not d Is Nothing Then
            Set CimaDrawingSource = d
            Exit Function
          End If
        End If
      End If
      Err.Clear
    Next
  Next
  Err.Clear
End Function

' Open part (or product) whose name or part number is one of names (array, in order of preference).
Function CimaFindDoc(names, wantPart)
  Dim i, j, d, k, nm, pn
  Set CimaFindDoc = Nothing
  On Error Resume Next
  For j = 0 To UBound(names)
    For i = 1 To G_APP.Documents.Count
      Set d = Nothing
      Set d = G_APP.Documents.Item(i)
      k = CimaDocKind(d)
      If k = "part" Or (k = "product" And Not wantPart) Then
        nm = LCase(CStr(d.Name))
        If InStrRev(nm, ".") > 1 Then nm = Left(nm, InStrRev(nm, ".") - 1)
        pn = ""
        pn = LCase(CStr(d.Product.PartNumber))
        Err.Clear
        If nm = LCase(names(j)) Or pn = LCase(names(j)) Then
          Set CimaFindDoc = d
          Exit Function
        End If
      End If
      Err.Clear
    Next
  Next
  Err.Clear
End Function

Function CimaActiveName()
  CimaActiveName = "ninguno"
  On Error Resume Next
  CimaActiveName = G_APP.ActiveDocument.Name
  Err.Clear
End Function

' 3D document to work on (wantPart: the 3D annotations need a part). Logs which one and why.
Function CimaSourceDoc(names, wantPart)
  Dim ad, k, d, what
  Set CimaSourceDoc = Nothing
  On Error Resume Next
  Set ad = Nothing
  Set ad = G_APP.ActiveDocument
  Err.Clear
  k = ""
  If Not ad Is Nothing Then k = CimaDocKind(ad)
  If k = "part" Or (k = "product" And Not wantPart) Then
    CimaLog "info", "Documento de origen: " & ad.Name & " (documento activo)"
    Set CimaSourceDoc = ad
    Exit Function
  End If
  Set d = Nothing
  If k = "drawing" Then
    Set d = CimaDrawingSource(ad)
    If Not d Is Nothing Then
      If wantPart And CimaDocKind(d) <> "part" Then Set d = Nothing
    End If
    If Not d Is Nothing Then
      CimaLog "info", "Documento de origen: " & d.Name & " (el documento activo, " & ad.Name & ", es un plano: se usa la pieza que muestran sus vistas)"
      Set CimaSourceDoc = d
      Exit Function
    End If
  End If
  Set d = CimaFindDoc(names, wantPart)
  If Not d Is Nothing Then
    what = "no hay documento activo"
    If k = "drawing" Then what = "el documento activo es un plano"
    If k = "product" Then what = "el documento activo es un producto"
    CimaLog "info", "Documento de origen: " & d.Name & " (" & what & ": se usa la pieza de CIMA abierta en la sesion)"
    Set CimaSourceDoc = d
    Exit Function
  End If
  Err.Clear
End Function
`

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

const DRAWING_RUNTIME = `
' ---------- CIMA drawing helpers ----------
Dim G_DRW_SHEET, G_DRW_K, G_DRW_VIEWS, G_3DDOC, G_3DOBJ, G_DRW_SEL, G_DRW_HLR, G_DRW_HLRERR, G_DRW_DIMS(2)
Set G_DRW_VIEWS = CreateObject("Scripting.Dictionary")
G_DRW_K = 1
Set G_3DDOC = Nothing
Set G_3DOBJ = Nothing
Set G_DRW_SEL = Nothing
G_DRW_HLR = True
G_DRW_HLRERR = ""
G_DRW_DIMS(0) = 0
G_DRW_DIMS(1) = 0
G_DRW_DIMS(2) = 0

Function CimaIf(c, a, b)
  If c Then CimaIf = a Else CimaIf = b
End Function

' Hidden lines (CatHiddenLineMode: 0 = catHlrModeOff, 1 = catHlrModeOn) and fillets drawn as their boundaries
' (CatFilletRepresentation: 1 = catFilletRepBoundary), as in the CIMA sheet. Isometric and section views: no hidden
' lines (ISO 128-44).
Sub CimaDrwLines(gb, kind)
  Dim want
  On Error Resume Next
  want = 0
  If G_DRW_HLR And (kind = "front" Or kind = "detail") Then want = 1
  Err.Clear
  gb.HiddenLineMode = want
  If Err.Number <> 0 Then G_DRW_HLRERR = Err.Description
  Err.Clear
  gb.FilletRepresentation = 1
  Err.Clear
End Sub

' Hides a construction element of a view (the points CIMA's dimensions are attached to).
Sub CimaDrwHide(o)
  On Error Resume Next
  If G_DRW_SEL Is Nothing Then Exit Sub
  G_DRW_SEL.Clear
  G_DRW_SEL.Add o
  G_DRW_SEL.VisProperties.SetShow 1
  G_DRW_SEL.Clear
  Err.Clear
End Sub

' CIMA dimension of a view as a CATIA drawing dimension, at the position of the CIMA sheet (outside the part).
' orient: "h" / "v" horizontal / vertical distance, "a" aligned distance between (x1, y1) and (x2, y2); "r" radius
' (centre x1, y1; point on the arc x2, y2). (px, py): middle of the value on the dimension line. View coordinates.
' Two construction points (hidden) carry the dimension (CatDimType 0 = catDimDistance, 5 = catDimRadius;
' CatDimLineRep 1 = catDimHoriz, 2 = catDimVert, 3 = catDimAuto); MoveValue puts its line and value where CIMA
' placed them. When CATIA refuses the dimension its value is written as a text at the same place.
Sub CimaDrwDim(viewId, what, orient, x1, y1, x2, y2, px, py, pre, txt)
  Dim v, f2, p1, p2, c, d, rep, ang, why, t
  On Error Resume Next
  If Not G_DRW_VIEWS.Exists(viewId) Then
    CimaFeature what, "skipped", "La vista " & viewId & " no se creo"
    Exit Sub
  End If
  Set v = G_DRW_VIEWS(viewId)
  Err.Clear
  Set f2 = v.Factory2D
  Set d = Nothing
  why = ""
  If orient = "r" Then
    Set c = f2.CreateClosedCircle(x1, y1, Sqr((x2 - x1) ^ 2 + (y2 - y1) ^ 2))
    If Err.Number = 0 Then
      CimaDrwHide c
      Set d = v.Dimensions.Add(5, Array(c), Array(x2, y2), 3)
    End If
  Else
    Set p1 = f2.CreatePoint(x1, y1)
    Set p2 = f2.CreatePoint(x2, y2)
    If Err.Number = 0 Then
      CimaDrwHide p1
      CimaDrwHide p2
      rep = 3
      If orient = "h" Then rep = 1
      If orient = "v" Then rep = 2
      Set d = v.Dimensions.Add(0, Array(p1, p2), Array(x1, y1, x2, y2), rep)
      If Err.Number <> 0 Or d Is Nothing Then
        why = Err.Description
        Err.Clear
        Set d = Nothing
        ang = 0
        If orient = "v" Then ang = 90
        If orient = "h" Or orient = "v" Then Set d = v.Dimensions.Add2(0, Array(p1, p2), Array(x1, y1, x2, y2), Nothing, ang)
      End If
    End If
  End If
  If Err.Number <> 0 Or d Is Nothing Then
    If why = "" Then why = Err.Description
    Err.Clear
    Set t = v.Texts.Add(txt, px, py)
    If Err.Number = 0 Then t.SetFontSize 0, 0, 3.5
    Err.Clear
    G_DRW_DIMS(1) = G_DRW_DIMS(1) + 1
    CimaFeature what, "skipped", "CATIA no acepto la cota (" & why & "): su valor se escribe como texto en su sitio"
    Exit Sub
  End If
  Err.Clear
  d.MoveValue px, py, 0, 0
  If Err.Number <> 0 Then
    CimaLog "warn", what & ": no se pudo colocar fuera de la pieza (MoveValue: " & Err.Description & ")"
    G_DRW_DIMS(2) = G_DRW_DIMS(2) + 1
  End If
  Err.Clear
  If pre <> "" Then d.GetValue().SetPSText 1, pre, ""
  If Err.Number <> 0 Then CimaLog "warn", what & ": sin simbolo " & pre & " (" & Err.Description & ")"
  Err.Clear
  G_DRW_DIMS(0) = G_DRW_DIMS(0) + 1
  CimaFeature what, "ok", "Cota " & txt
End Sub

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

' Creates a view. kind: "front", "iso", "section" (prof = Array(x1, y1, x2, y2) in the parent view, side 0/1) or
' "detail" (circle cx, cy, cr in the parent view). Parent coordinates are model mm in the parent view axes.
Sub CimaDrwView(id, name, kind, hx, hy, hz, vx, vy, vz, scl, ox, oy, parentId, prof, side, cx, cy, cr)
  Dim v, gb, parent
  On Error Resume Next
  Err.Clear
  Set v = G_DRW_SHEET.Views.Add(name)
  If CimaErr("Views.Add " & name) Then
    CimaFeature id, "error", CIMA_LASTERR
    Exit Sub
  End If
  Set gb = v.GenerativeBehavior
  If kind = "section" Or kind = "detail" Then
    Set parent = Nothing
    If G_DRW_VIEWS.Exists(parentId) Then Set parent = G_DRW_VIEWS(parentId)
    If parent Is Nothing Then
      CimaFeature id, "error", "La vista base (" & parentId & ") no existe"
      Exit Sub
    End If
    ' The derived view needs its own link to the 3D document: without it CATIA leaves it empty (blank section).
    If Not CimaGenDoc(gb) Then
      Err.Clear
      parent.GenerativeLinks.CopyLinksTo v.GenerativeLinks
      If Err.Number <> 0 Then CimaLog "warn", name & ": sin enlace a la pieza 3D (" & CIMA_LASTERR & ")"
      Err.Clear
    End If
    If kind = "section" Then
      gb.DefineSectionView prof, "SectionView", "Offset", side, parent.GenerativeBehavior
    Else
      gb.DefineCircularDetailView cx, cy, cr, parent.GenerativeBehavior
    End If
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
  CimaDrwLines gb, kind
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

' ---------- title block of the start model ----------
' (On Error Resume Next skips a failing statement, and a failing If condition runs its block: every test below is
' first stored in a variable.)
' Text of a collection by name (when given), else by index; Nothing when not found.
Function CimaTplFind(texts, idx, nm)
  Dim i, n, t, same
  Set CimaTplFind = Nothing
  On Error Resume Next
  n = 0
  n = texts.Count
  If nm <> "" Then
    For i = 1 To n
      Set t = Nothing
      Set t = texts.Item(i)
      same = False
      same = (CStr(t.Name) = nm)
      If same Then
        Set CimaTplFind = t
        Exit Function
      End If
    Next
  End If
  Err.Clear
  If idx >= 1 And idx <= n Then Set CimaTplFind = texts.Item(idx)
  Err.Clear
End Function

Sub CimaTplReport(what, val, how, en, ed)
  If en <> 0 Then
    CimaFeature "Cajetin: " & what, "skipped", "CATIA no acepto el valor (" & ed & ")"
  Else
    CimaFeature "Cajetin: " & what, "ok", Replace(val, vbLf, " ") & how
  End If
End Sub

' Free text of the background view.
Sub CimaTplText(bg, what, idx, nm, val)
  Dim t, missing
  On Error Resume Next
  Set t = CimaTplFind(bg.Texts, idx, nm)
  missing = True
  missing = (t Is Nothing)
  If missing Then
    CimaFeature "Cajetin: " & what, "skipped", "No esta en el fondo de la hoja de esta plantilla"
    Exit Sub
  End If
  Err.Clear
  t.Text = val
  CimaTplReport what, val, "", Err.Number, Err.Description
  Err.Clear
End Sub

' Cell of a table of the background view.
Sub CimaTplCell(bg, what, ti, r, c, val)
  Dim tb, n, nr, nc, missing
  On Error Resume Next
  Set tb = Nothing
  n = 0
  n = bg.Tables.Count
  If ti >= 1 And ti <= n Then Set tb = bg.Tables.Item(ti)
  Err.Clear
  missing = True
  missing = (tb Is Nothing)
  If missing Then
    CimaFeature "Cajetin: " & what, "skipped", "La tabla " & ti & " no esta en el fondo de la hoja"
    Exit Sub
  End If
  nr = 0
  nc = 0
  nr = tb.NumberOfRows
  nc = tb.NumberOfColumns
  Err.Clear
  If nr > 0 And nc > 0 And (r > nr Or c > nc) Then
    CimaFeature "Cajetin: " & what, "skipped", "La celda no existe en la tabla " & ti
    Exit Sub
  End If
  tb.SetCellString r, c, val
  CimaTplReport what, val, "", Err.Number, Err.Description
  Err.Clear
End Sub

' Text of a 2D component (ditto): the instance's modifiable text, else the text of its reference.
Sub CimaTplDitto(bg, what, ci, cname, idx, nm, val)
  Dim comp, i, n, o, t, rf, same, missing
  On Error Resume Next
  Set comp = Nothing
  n = 0
  n = bg.Components.Count
  If cname <> "" Then
    For i = 1 To n
      same = False
      same = (CStr(bg.Components.Item(i).Name) = cname)
      If same Then
        Set comp = bg.Components.Item(i)
        Exit For
      End If
    Next
  End If
  Err.Clear
  missing = True
  missing = (comp Is Nothing)
  If missing And ci >= 1 And ci <= n Then Set comp = bg.Components.Item(ci)
  Err.Clear
  missing = True
  missing = (comp Is Nothing)
  If missing Then
    CimaFeature "Cajetin: " & what, "skipped", "El componente no esta en el fondo de la hoja"
    Exit Sub
  End If
  ' Texts modifiable in the instance (by name, then by looking through them).
  Set o = Nothing
  If nm <> "" Then Set o = comp.GetModifiableObject(nm)
  Err.Clear
  missing = True
  missing = (o Is Nothing)
  If missing And nm <> "" Then
    n = 0
    n = comp.GetModifiableObjectsCount
    For i = 1 To n
      Set t = Nothing
      Set t = comp.GetModifiableObject(i)
      same = False
      same = (CStr(t.Name) = nm)
      If same Then
        Set o = t
        Exit For
      End If
    Next
  End If
  Err.Clear
  missing = True
  missing = (o Is Nothing)
  If Not missing Then
    o.Text = val
    CimaTplReport what, val, "", Err.Number, Err.Description
    Err.Clear
    Exit Sub
  End If
  ' Else the text of the component's reference (shared by every instance of that ditto).
  Set rf = Nothing
  Set rf = comp.CompRef
  Set t = Nothing
  missing = True
  missing = (rf Is Nothing)
  If Not missing Then Set t = CimaTplFind(rf.Texts, idx, nm)
  Err.Clear
  missing = True
  missing = (t Is Nothing)
  If missing Then
    CimaFeature "Cajetin: " & what, "skipped", "El texto no esta en el componente"
    Exit Sub
  End If
  t.Text = val
  CimaTplReport what, val, " (texto de la referencia del componente)", Err.Number, Err.Description
  Err.Clear
End Sub
`

/** Name of a dimension in the log: "Cota 80 (Alzado)". */
function dimLabel(d: LayoutDimension, view: string | undefined): string {
  return `Cota ${d.text} (${view ?? d.view})`
}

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
      '  Set G_DRW_SEL = edD.Selection',
      '  Err.Clear',
      '  Set root = edD.ActiveObject',
      '  Set G_DRW_SHEET = root.Sheets.ActiveSheet',
      '  If Err.Number <> 0 Then',
      '    Err.Clear',
      '    Set G_DRW_SHEET = root.Sheets.Item(1)',
      '  End If',
    )
  } else {
    B.push(
      "  ' V5: the 3D document (active part or product, the one shown by an active drawing, or CIMA's last part).",
      `  Set G_3DDOC = CimaSourceDoc(${vsArray(req.source?.names)}, False)`,
      '  If G_3DDOC Is Nothing Then',
      ...fail('"No hay pieza ni producto del que hacer el plano: activa en CATIA la pieza o el producto (documento activo: " & CimaActiveName() & ")"'),
      '  End If',
      '  Err.Clear',
      req.template ? `  Set ddoc = G_APP.Documents.NewFrom(${vs(req.template)})` : '  Set ddoc = G_APP.Documents.Add("Drawing")',
      '  If CimaErr("Documento de plano") Then',
      ...fail(req.template ? '"No se pudo abrir el modelo de inicio de plano: " & CIMA_LASTERR' : 'CIMA_LASTERR'),
      '  End If',
      '  Set G_DRW_SEL = ddoc.Selection',
      '  Err.Clear',
      '  Set G_DRW_SHEET = ddoc.Sheets.ActiveSheet',
      '  If Err.Number <> 0 Then',
      '    Err.Clear',
      '    Set G_DRW_SHEET = ddoc.Sheets.Item(1)',
      '  End If',
    )
    if (req.template) B.push(`  CimaLog "info", "Modelo de inicio de plano: ${req.template.replace(/"/g, '""')} (marco, cajetin y notas de la plantilla)"`)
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
    `  G_DRW_HLR = ${L.hiddenLines === false ? 'False' : 'True'}`,
  )
  // Views: base views first, then sections and details (after their parent).
  const rank = (v: DrawingLayout['views'][number]) => (v.detail ? 2 : v.section ? 1 : 0)
  const ordered = [...L.views].sort((a, b) => rank(a) - rank(b))
  for (const v of ordered) {
    const kind = v.detail ? 'detail' : v.section ? 'section' : v.id === 'iso' ? 'iso' : 'front'
    const prof = v.section ? `Array(${v.section.profile.map(vn).join(', ')})` : 'Array(0, 0, 0, 0)'
    const parent = v.section?.parent ?? v.detail?.parent ?? ''
    const det = v.detail ? `${vn(v.detail.center[0])}, ${vn(v.detail.center[1])}, ${vn(v.detail.radius)}` : '0, 0, 0'
    B.push(
      `  CimaDrwView ${vs(v.id)}, ${vs(v.name)}, ${vs(kind)}, ${v.H.map(vn).join(', ')}, ${v.V.map(vn).join(', ')}, ${vn(v.scale)}, ${vn(v.ox)}, ${vn(v.oy)}, ${vs(parent)}, ${prof}, ${v.section?.side ?? 0}, ${det}`,
    )
  }
  if (L.hiddenLines !== false) {
    B.push(
      '  If G_DRW_HLRERR <> "" Then',
      '    CimaLog "warn", "Lineas ocultas: CATIA no acepto HiddenLineMode (" & G_DRW_HLRERR & "): activalas en las propiedades de las vistas"',
      '  Else',
      '    CimaLog "info", "Lineas ocultas activadas (discontinuas) en las vistas ortogonales"',
      '  End If',
    )
  }
  for (const c of L.callouts) {
    B.push(`  CimaDrwCallout ${vs(c.view)}, ${vtext(c.lines)}, ${vn(c.anchor[0])}, ${vn(c.anchor[1])}, ${vn(c.at[0])}, ${vn(c.at[1])}`)
  }
  // CIMA's dimensions, where the sheet has them (outside the part, UNE 1-039).
  const dims = L.dimensions ?? []
  const viewName = new Map(L.views.map((v) => [v.id, v.name]))
  for (const d of dims) {
    B.push(
      `  CimaDrwDim ${vs(d.view)}, ${vs(dimLabel(d, viewName.get(d.view)))}, ${vs(d.orient)}, ${vn(d.a[0])}, ${vn(d.a[1])}, ${vn(d.b[0])}, ${vn(d.b[1])}, ${vn(d.at[0])}, ${vn(d.at[1])}, ${vs(d.prefix && d.prefix !== 'R' ? d.prefix : '')}, ${vs(d.text)}`,
    )
  }
  if (dims.length) {
    B.push(
      `  CimaLog "info", "Cotas de CIMA: " & G_DRW_DIMS(0) & " de ${dims.length} creadas como cotas de CATIA fuera de la pieza" & CimaIf(G_DRW_DIMS(1) > 0, ", " & G_DRW_DIMS(1) & " como texto", "") & CimaIf(G_DRW_DIMS(2) > 0, ", " & G_DRW_DIMS(2) & " sin recolocar", "")`,
    )
  }
  // Background: parts list and, without a start model, frame, title block and notes (the start model has its own).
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
    if (L.notes.length) {
      const notes = ['NOTAS', ...L.notes.map((n, i) => `${i + 1}. ${n}`)]
      B.push(`  CimaBgText bg, ${vtext(notes)}, ${vn(L.frame[0] + 5)}, ${vn(L.frame[1] + 6 + 4.6 * notes.length)}, 3`)
    }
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
  // Title block of the start model: the values edited in the Plano tab, into its texts, cells and ditto texts.
  if (req.template && req.templateFields?.length) {
    B.push(`  CimaLog "info", "Cajetin de la plantilla: ${req.templateFields.length} campo${req.templateFields.length === 1 ? '' : 's'} a rellenar"`)
    for (const w of req.templateFields) {
      const f = { ...w.field, name: w.field.byIndex ? '' : w.field.name }
      if (f.kind === 'cell') B.push(`  CimaTplCell bg, ${vs(w.label)}, ${f.table ?? 0}, ${f.row ?? 0}, ${f.col ?? 0}, ${vtext(w.value.split(/\r?\n/))}`)
      else if (f.kind === 'ditto') B.push(`  CimaTplDitto bg, ${vs(w.label)}, ${f.component ?? 0}, ${vs(f.componentName ?? '')}, ${f.index ?? 0}, ${vs(f.name ?? '')}, ${vtext(w.value.split(/\r?\n/))}`)
      else B.push(`  CimaTplText bg, ${vs(w.label)}, ${f.index ?? 0}, ${vs(f.name ?? '')}, ${vtext(w.value.split(/\r?\n/))}`)
    }
  }
  B.push('  Err.Clear', '  G_DRW_SHEET.Views.Item(1).Activate', '  Err.Clear')
  if (req.generateDimensions) {
    B.push(
      "  ' CATIA's own associative dimensions from the 3D (Generate Dimensions): CATIA places them on the geometry.",
      '  G_DRW_SHEET.GenerateDimensions',
      '  If Err.Number <> 0 Then',
      '    CimaFeature "cotas", "error", "Generar cotas: " & Err.Description',
      '    Err.Clear',
      '  Else',
      '    CimaFeature "cotas", "ok", "Cotas propias de CATIA generadas desde el 3D (sobre la geometria)"',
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
  return [...header, vbsRuntime('vbs'), SOURCE_RUNTIME, DRAWING_RUNTIME, ...runWrapper(req.target, drawingBody(req)), ...entry()].join('\r\n')
}

// ---------------------------------------------------------------------------
// 3D annotations (FTA)
// ---------------------------------------------------------------------------

const FTA_RUNTIME = `
' ---------- CIMA 3D annotation (FTA) helpers ----------
Dim G_FTA_SET, G_FTA_FAC, G_FTA_FAC2, G_FTA_VIEWS(2), G_FTA_WHY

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

Function CimaFtaViewName(which)
  CimaFtaViewName = Array("XY", "YZ", "ZX")(which)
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
  If Err.Number <> 0 Then CimaLog "warn", "Vista de anotacion " & CimaFtaViewName(which) & ": " & Err.Description
  Err.Clear
End Function

Function CimaFtaUseView(which)
  CimaFtaUseView = False
  On Error Resume Next
  If G_FTA_VIEWS(which) Is Nothing Then Exit Function
  Err.Clear
  Set G_FTA_SET.ActiveView = G_FTA_VIEWS(which)
  If Err.Number <> 0 Then
    Err.Clear
    G_FTA_SET.ActiveView = G_FTA_VIEWS(which)
  End If
  CimaFtaUseView = (Err.Number = 0)
  Err.Clear
End Function

' User surface from the face refs(0): the reference forms that CATIA accepts differ between releases.
Function CimaFtaUS(refs)
  Dim mode, us
  Set CimaFtaUS = Nothing
  On Error Resume Next
  CimaKeepRefs refs, 1
  For mode = 0 To 2
    Set refs(0) = G_TOPO_REFS0(0)
    If CimaDressRefs(refs, 1, mode) Then
      Err.Clear
      Set us = G_PART.UserSurfaces.Generate(refs(0))
      If Err.Number = 0 Then
        Set CimaFtaUS = us
        Exit Function
      End If
      G_FTA_WHY = "UserSurfaces.Generate: " & Err.Description
    End If
  Next
  Err.Clear
End Function

' Keeps only candidate i of the last topology search in refs(0).
Sub CimaFtaPick(refs, i)
  Set refs(0) = refs(i)
  G_TOPO_NAMES(0) = G_TOPO_NAMES(i)
  Set G_TOPO_VALS(0) = G_TOPO_VALS(i)
End Sub

' Planar face normal to axis k at coordinate atK (the side does not matter: extreme faces always face outwards).
Function CimaFtaPlane(k, atK)
  Dim refs(), n
  Set CimaFtaPlane = Nothing
  ReDim refs(0)
  n = CimaCollectFaces(refs, -1, 0, k, atK, "plane", 0.01)
  If n = 0 Then
    G_FTA_WHY = "no hay cara plana en " & Array("X", "Y", "Z")(k) & " = " & CimaNum(atK) & " (borde redondeado, chaflan o superficie curva)"
    Exit Function
  End If
  CimaFtaPick refs, 0
  Set CimaFtaPlane = CimaFtaUS(refs)
End Function

' Cylindrical face of the radius; with a centre (cx, cy, cz) and axis k the one whose axis passes there.
Function CimaFtaCylinder(radius, k, cx, cy, cz)
  Dim refs(), n, i, m, r, cg(2), pick, off, c(2), j
  Set CimaFtaCylinder = Nothing
  ReDim refs(0)
  n = CimaCollectFaces(refs, -1, 0, -1, 0, "cylinder", 0.01)
  If n = 0 Then
    G_FTA_WHY = "no se encontraron caras cilindricas"
    Exit Function
  End If
  c(0) = cx: c(1) = cy: c(2) = cz
  pick = -1
  On Error Resume Next
  For i = 0 To n - 1
    Err.Clear
    Set m = G_SPA.GetMeasurable(refs(i))
    r = -1
    r = m.Radius
    If Err.Number = 0 And Abs(r - radius) < 0.01 Then
      If pick < 0 Then pick = i
      If k >= 0 Then
        Err.Clear
        m.GetCOG cg
        If Err.Number = 0 Then
          off = 0
          For j = 0 To 2
            If j <> k Then off = off + (cg(j) - c(j)) ^ 2
          Next
          If Sqr(off) < 0.05 Then
            pick = i
            Exit For
          End If
        End If
      End If
    End If
  Next
  Err.Clear
  If pick < 0 Then
    G_FTA_WHY = "ningun cilindro de radio " & CimaNum(radius)
    Exit Function
  End If
  CimaFtaPick refs, pick
  Set CimaFtaCylinder = CimaFtaUS(refs)
End Function

' Dimension on a user surface (or node), trying each candidate view ("0,2"): semantic first, then non-semantic.
' typ/subTyp: 1,0 distance; 1,1 diameter. Returns "" when created, else why it failed.
Function CimaFtaDim(us, views, typ, subTyp, semantic)
  Dim vv, i, an, why
  why = "ninguna vista de anotacion disponible"
  vv = Split(views, ",")
  On Error Resume Next
  For i = 0 To UBound(vv)
    If CimaFtaUseView(CInt(vv(i))) Then
      Set an = Nothing
      Err.Clear
      If semantic Then
        If Not IsEmpty(G_FTA_FAC2) Then
          If Not G_FTA_FAC2 Is Nothing Then Set an = G_FTA_FAC2.CreateSemanticDimension(us, typ, subTyp)
        End If
      End If
      If Err.Number <> 0 Or an Is Nothing Then
        Err.Clear
        Set an = G_FTA_FAC.CreateNonSemanticDimension(us, typ, subTyp)
      End If
      If Err.Number = 0 And Not an Is Nothing Then
        an.ModifyVisu
        Err.Clear
        CimaFtaDim = ""
        Exit Function
      End If
      why = "vista " & CimaFtaViewName(CInt(vv(i))) & ": " & Err.Description
      Err.Clear
    End If
  Next
  CimaFtaDim = why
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

' Text on a user surface at the point (x, y, z), trying each candidate view. Returns "" when created.
Function CimaFtaTextOn(us, views, x, y, z, txt, withLeader)
  Dim vv, i, an, why
  why = "ninguna vista de anotacion disponible"
  vv = Split(views, ",")
  On Error Resume Next
  For i = 0 To UBound(vv)
    If CimaFtaUseView(CInt(vv(i))) Then
      Set an = Nothing
      Err.Clear
      Set an = G_FTA_FAC.CreateEvoluateText(us, x, y, z, withLeader)
      If Err.Number = 0 And Not an Is Nothing Then
        CimaFtaSetText an, txt
        CimaFtaTextOn = ""
        Exit Function
      End If
      why = "vista " & CimaFtaViewName(CInt(vv(i))) & ": " & Err.Description
      Err.Clear
    End If
  Next
  CimaFtaTextOn = why
End Function

' Overall distance between the two extreme planar faces along axis k.
Sub CimaFtaDistance(id, views, k, vmin, vmax)
  Dim us1, us2, node, why
  G_FTA_WHY = ""
  Set us1 = CimaFtaPlane(k, vmin)
  If us1 Is Nothing Then
    CimaFeature id, "skipped", "Sin apoyo: " & G_FTA_WHY
    Exit Sub
  End If
  Set us2 = CimaFtaPlane(k, vmax)
  If us2 Is Nothing Then
    CimaFeature id, "skipped", "Sin apoyo: " & G_FTA_WHY
    Exit Sub
  End If
  On Error Resume Next
  Err.Clear
  Set node = G_PART.UserSurfaces.MakeUserSurfaceNode(us1, us2)
  If Err.Number <> 0 Then
    CimaFeature id, "error", "MakeUserSurfaceNode: " & Err.Description
    Err.Clear
    Exit Sub
  End If
  why = CimaFtaDim(node, views, 1, 0, False)
  If why = "" Then
    CimaFeature id, "ok", ""
  Else
    CimaFeature id, "error", "CATIA no acepto la cota (" & why & ")"
  End If
End Sub

' Diameter of a cylindrical face (hole, disc, shaft step).
Sub CimaFtaDiameter(id, views, radius, k, cx, cy, cz)
  Dim us, why
  G_FTA_WHY = ""
  Set us = CimaFtaCylinder(radius, k, cx, cy, cz)
  If us Is Nothing Then
    CimaFeature id, "skipped", "Sin apoyo: " & G_FTA_WHY
    Exit Sub
  End If
  why = CimaFtaDim(us, views, 1, 1, True)
  If why = "" Then
    CimaFeature id, "ok", ""
  Else
    CimaFeature id, "error", "CATIA no acepto la cota (" & why & ")"
  End If
End Sub

' Hole callout: text with leader on the hole's cylinder (a leader needs a support not parallel to the view).
Sub CimaFtaHoleText(id, views, radius, k, cx, cy, cz, x, y, z, txt)
  Dim us, why
  G_FTA_WHY = ""
  Set us = CimaFtaCylinder(radius, k, cx, cy, cz)
  If us Is Nothing Then
    CimaFeature id, "skipped", "Sin apoyo: " & G_FTA_WHY
    Exit Sub
  End If
  why = CimaFtaTextOn(us, views, x, y, z, txt, True)
  If why = "" Then
    CimaFeature id, "ok", ""
  Else
    CimaFeature id, "error", "CATIA no acepto la llamada (" & why & ")"
  End If
End Sub

' General notes without leader: on the extreme planar face (k, atK), else on the origin plane of the view.
Sub CimaFtaNotes(id, views, k, atK, x, y, z, txt)
  Dim us, why, pl
  G_FTA_WHY = ""
  Set us = CimaFtaPlane(k, atK)
  On Error Resume Next
  If us Is Nothing Then
    Err.Clear
    If k = 2 Then Set pl = G_PART.OriginElements.PlaneXY
    If k = 0 Then Set pl = G_PART.OriginElements.PlaneYZ
    If k = 1 Then Set pl = G_PART.OriginElements.PlaneZX
    Set us = G_PART.UserSurfaces.Generate(G_PART.CreateReferenceFromObject(pl))
    If Err.Number <> 0 Then Set us = Nothing
    Err.Clear
  End If
  If us Is Nothing Then
    CimaFeature id, "skipped", "Sin apoyo: " & G_FTA_WHY
    Exit Sub
  End If
  why = CimaFtaTextOn(us, views, x, y, z, txt, False)
  If why = "" Then
    CimaFeature id, "ok", ""
  Else
    CimaFeature id, "error", "CATIA no acepto las notas (" & why & ")"
  End If
End Sub
`

/** Origin plane index of the annotation view normal to a global axis: XY (0) for Z, YZ (1) for X, ZX (2) for Y. */
const PLANE_OF_NORMAL: Record<0 | 1 | 2, number> = { 0: 1, 1: 2, 2: 0 }
const AXIS = ['X', 'Y', 'Z'] as const

function axisOf(d: readonly number[]): 0 | 1 | 2 | null {
  for (const i of [0, 1, 2] as const) if (Math.abs(Math.abs(d[i]!) - 1) < 1e-6) return i
  return null
}

function annotationBody(req: AnnotationScriptRequest): string[] {
  const normals = (req.viewNormals ?? [
    [0, -1, 0],
    [0, 0, 1],
    [-1, 0, 0],
  ]) as Array<[number, number, number]>
  // Annotation views in the order of the drawing views (main view first), then the remaining origin planes.
  const planeOrder: number[] = []
  for (const n of normals) {
    const k = axisOf(n)
    if (k !== null && !planeOrder.includes(PLANE_OF_NORMAL[k])) planeOrder.push(PLANE_OF_NORMAL[k])
  }
  for (const p of [0, 1, 2]) if (!planeOrder.includes(p)) planeOrder.push(p)
  /** Views whose plane contains axis k (a distance along k, a shaft axis), in drawing order. */
  const containing = (k: number) => planeOrder.filter((p) => p !== PLANE_OF_NORMAL[k as 0 | 1 | 2]).join(',')
  /** The view normal to axis k first (circles seen as circles), then the others. */
  const normalFirst = (k: number) => [PLANE_OF_NORMAL[k as 0 | 1 | 2], ...planeOrder.filter((p) => p !== PLANE_OF_NORMAL[k as 0 | 1 | 2])].join(',')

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
    `    Set doc = CimaSourceDoc(${vsArray(req.source?.names)}, True)`,
    '    If doc Is Nothing Then',
    '      CimaLog "error", "Las anotaciones 3D se crean en una pieza: activa en CATIA la pieza (documento activo: " & CimaActiveName() & ")"',
    '      Exit Sub',
    '    End If',
    '    doc.Activate',
    '    Err.Clear',
    '    Set prt = doc.Part',
    '    Set G_SEL = doc.Selection',
    '    Set G_SPA = doc.GetWorkbench("SPAWorkbench")',
    '  End If',
    '  If Err.Number <> 0 Or prt Is Nothing Then',
    '    CimaLog "error", "El documento de CATIA no es una pieza: abre la pieza que quieres anotar"',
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
    ...planeOrder.map((p) => `  Set G_FTA_VIEWS(${p}) = CimaFtaView(${p})`),
    '  Err.Clear',
  ]
  const covered = req.bbox ? coveredOverallAxes(req.annotations, req.bbox, false) : new Set<number>()
  let top: { axis: 0 | 1 | 2; at: number; p: number[] } | null = null
  for (const a of req.annotations) {
    if (a.kind === 'overall') {
      const k = a.axis
      if (k === 2) top = { axis: 2, at: a.max, p: [0, 0, a.max] }
      // As in the viewer and the drawing: an overall size given by a diameter is not repeated.
      if (covered.has(k)) continue
      B.push(`  CimaFtaDistance ${vs(`Cota ${AXIS[k]} ${fmtDim(a.max - a.min)}`)}, ${vs(containing(k))}, ${k}, ${vn(a.min)}, ${vn(a.max)}`)
    } else if (a.kind === 'hole') {
      const k = axisOf(a.axis)
      const label = a.lines.join(' ')
      if (k === null) {
        B.push(`  CimaFeature ${vs(`Taladro ${label}`)}, "skipped", "Taladro con eje inclinado: sin vista de anotacion paralela"`)
        continue
      }
      const c = a.centers[0]!
      // Text position: next to the hole on its entry plane (global coordinates, mm).
      const u = k === 0 ? 1 : 0
      const p = [...c]
      p[u] = p[u]! + a.diameter / 2 + 3
      B.push(`  CimaFtaHoleText ${vs(`Llamada ${label}`)}, ${vs(normalFirst(k))}, ${vn(a.diameter / 2)}, ${k}, ${c.map(vn).join(', ')}, ${p.map(vn).join(', ')}, ${vtext(a.lines)}`)
      B.push(`  CimaFtaDiameter ${vs(`Ø${fmtDim(a.diameter)} (taladro)`)}, ${vs(normalFirst(k))}, ${vn(a.diameter / 2)}, ${k}, ${c.map(vn).join(', ')}`)
    } else if (a.kind === 'diameter' && !a.inner) {
      const k = axisOf(a.axis)
      if (k === null) continue
      B.push(`  CimaFtaDiameter ${vs(`Ø${fmtDim(a.diameter)}`)}, ${vs(normalFirst(k))}, ${vn(a.diameter / 2)}, ${k}, ${a.center.map(vn).join(', ')}`)
    } else if (a.kind === 'revolved') {
      const k = axisOf(a.axis)
      if (k === null) continue
      // Shaft steps: diameters shown in a view that contains the axis, as in the drawing.
      for (const s of a.steps.slice(0, 6)) {
        B.push(`  CimaFtaDiameter ${vs(`Ø${fmtDim(s.diameter)} (eje)`)}, ${vs(containing(k))}, ${vn(s.diameter / 2)}, -1, 0, 0, 0`)
      }
    }
  }
  if (req.notes.length) {
    const t = top ?? { axis: 2 as const, at: 0, p: [0, 0, 0] }
    B.push(`  CimaFtaNotes "Notas", ${vs(normalFirst(t.axis))}, ${t.axis}, ${vn(t.at)}, ${t.p.map(vn).join(', ')}, ${vtext(req.notes)}`)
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
  return [...header, vbsRuntime('vbs'), SOURCE_RUNTIME, FTA_RUNTIME, ...runWrapper(req.target, annotationBody(req)), ...entry()].join('\r\n')
}
