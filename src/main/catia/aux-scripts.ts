/** Small VBScripts for status detection, document inspection and parameter writing. */
import { CATIA_LINE_PREFIX } from '@shared/catia/types'
import { vn, vs } from './generator'

const COMMON = `Function Q(s)
  Dim r
  r = CStr(s)
  r = Replace(r, "\\", "\\\\")
  r = Replace(r, """", "\\""")
  r = Replace(r, vbCr, "\\r")
  r = Replace(r, vbLf, "\\n")
  r = Replace(r, vbTab, "\\t")
  Q = """" & r & """"
End Function
Function N(x)
  N = Replace(CStr(x), ",", ".")
End Function
Sub Emit(json)
  WScript.StdOut.WriteLine "${CATIA_LINE_PREFIX}" & json
End Sub
Function Detect(app)
  Dim nm, svc
  nm = ""
  On Error Resume Next
  nm = UCase(CStr(app.Name))
  Err.Clear
  Set svc = app.GetSessionService("PLMNewService")
  If Err.Number = 0 Then
    Detect = "3dx"
  ElseIf nm = "3DEXPERIENCE" Then
    Detect = "3dx"
  Else
    Detect = "v5"
  End If
  Err.Clear
End Function
Function Version(app)
  Dim v
  v = ""
  On Error Resume Next
  v = CStr(app.Name) & " V" & CStr(app.SystemConfiguration.Version) & " R" & CStr(app.SystemConfiguration.Release) & " SP" & CStr(app.SystemConfiguration.ServicePack)
  Err.Clear
  Version = v
End Function
' Active document (V5) or active editor object (3DEXPERIENCE) -> (name, type, parameters owner)
Function ActiveTarget(app, tgt, nm, tp)
  Dim d, ed, obj
  Set ActiveTarget = Nothing
  nm = ""
  tp = ""
  On Error Resume Next
  If tgt = "3dx" Then
    Set ed = app.ActiveEditor
    If Err.Number <> 0 Then Exit Function
    Set obj = ed.ActiveObject
    If Err.Number <> 0 Then Exit Function
    tp = TypeName(obj)
    nm = ""
    nm = obj.Parent.GetAttributeValue("V_Name")
    Err.Clear
    If Len(nm) = 0 Then nm = tp
    Set ActiveTarget = obj
  Else
    Set d = app.ActiveDocument
    If Err.Number <> 0 Then Exit Function
    nm = d.Name
    tp = TypeName(d)
    If tp = "PartDocument" Then
      Set ActiveTarget = d.Part
    ElseIf tp = "ProductDocument" Then
      Set ActiveTarget = d.Product
    End If
  End If
  Err.Clear
End Function
`

const ATTACH = `On Error Resume Next
Set app = GetObject(, "CATIA.Application")
If Err.Number <> 0 Then
  Emit "{""t"":""status"",""running"":false,""error"":" & Q(Err.Description & " (" & Err.Number & ")") & "}"
  WScript.Quit 0
End If
Err.Clear`

/**
 * VBScript: name of the CIMA data a part/product carries: "model" (made by CIMA, parameter set CIMA),
 * "edit" (existing part with changes applied from CIMA, set CIMA_Cambios) or "".
 */
const CIMA_KIND = `Function CimaKind(obj)
  Dim sets, i, n
  CimaKind = ""
  If obj Is Nothing Then Exit Function
  On Error Resume Next
  Set sets = obj.Parameters.RootParameterSet.ParameterSets
  For i = 1 To sets.Count
    n = sets.Item(i).Name
    If n = "CIMA" Then
      CimaKind = "model"
      Exit Function
    End If
    If n = "CIMA_Cambios" Then CimaKind = "edit"
  Next
  Err.Clear
End Function`

export function statusScript(): string {
  return `${COMMON}
${CIMA_KIND}
Dim app, tgt, nm, tp, obj, dp, cap, w, c, ck
${ATTACH}
tgt = Detect(app)
Set obj = ActiveTarget(app, tgt, nm, tp)
ck = CimaKind(obj)
dp = ""
Err.Clear
If tgt = "v5" Then
  Dim d
  Set d = app.ActiveDocument
  If Err.Number = 0 Then dp = d.Path
  Err.Clear
End If
' Caption of the main window (pipe-separated: organization | CATIA.V5Rxx | PROGRAM | DEPARTMENT | ... | User user@host)
cap = ""
Err.Clear
For w = 1 To app.Windows.Count
  If w > 10 Then Exit For
  c = app.Windows.Item(w).Caption
  If Err.Number = 0 And InStr(c, "|") > 0 Then
    cap = c
    Exit For
  End If
  Err.Clear
Next
Emit "{""t"":""status"",""running"":true,""target"":" & Q(tgt) & ",""version"":" & Q(Version(app)) & ",""docName"":" & Q(nm) & ",""docType"":" & Q(tp) & ",""docPath"":" & Q(dp) & ",""caption"":" & Q(cap) & ",""cima"":" & Q(ck) & "}"
WScript.Quit 0
`
}

export function inspectScript(): string {
  return `${COMMON}
Dim app, tgt, nm, tp, obj, ps, i, p, val, kind, num, isUser
${ATTACH}
tgt = Detect(app)
Set obj = ActiveTarget(app, tgt, nm, tp)
If obj Is Nothing Then
  Emit "{""t"":""inspect"",""ok"":false,""error"":" & Q("No hay ningun documento de pieza o producto activo en CATIA") & "}"
  WScript.Quit 0
End If
Emit "{""t"":""inspect"",""ok"":true,""docName"":" & Q(nm) & ",""docType"":" & Q(tp) & "}"
Set ps = obj.Parameters
For i = 1 To ps.Count
  Err.Clear
  Set p = ps.Item(i)
  val = ""
  val = p.ValueAsString
  kind = TypeName(p)
  num = ""
  If kind = "Length" Or kind = "Angle" Or kind = "RealParam" Or kind = "IntParam" Or kind = "Dimension" Then
    num = N(p.Value)
  End If
  isUser = "false"
  If InStr(p.Name, "\\") = 0 Then isUser = "true"
  If Err.Number = 0 Then
    Emit "{""t"":""param"",""name"":" & Q(p.Name) & ",""value"":" & Q(val) & ",""numeric"":" & Q(num) & ",""kind"":" & Q(kind) & ",""user"":" & isUser & "}"
  End If
Next
Err.Clear
WScript.Quit 0
`
}

/**
 * Exports the active document (V5 part or product) to <dir>\<document name>.stp (overwritten on each export)
 * and reports the path. A part with changes applied from CIMA (parameter set CIMA_Cambios) is exported with
 * those features temporarily deactivated, so CIMA gets the original geometry, and the stored CIMA model and
 * session are reported (one "chunk" event per stored piece of the model JSON).
 */
export function exportStepScript(dir: string): string {
  return `${COMMON}
Dim app, tgt, d, nm, tp, base, sp, i, ch, prt, es, sess, feats, arr, k, fobj, offList(), nOff, p, pn
${ATTACH}
tgt = Detect(app)
If tgt = "3dx" Then
  Emit "{""t"":""export"",""ok"":false,""error"":" & Q("3DEXPERIENCE no permite exportar STEP por automatizacion: exportalo desde CATIA y usa Abrir STEP de referencia") & "}"
  WScript.Quit 0
End If
Set d = app.ActiveDocument
If Err.Number <> 0 Then
  Emit "{""t"":""export"",""ok"":false,""error"":" & Q("No hay ningun documento activo en CATIA") & "}"
  WScript.Quit 0
End If
nm = d.Name
tp = TypeName(d)
If tp <> "PartDocument" And tp <> "ProductDocument" Then
  Emit "{""t"":""export"",""ok"":false,""error"":" & Q("El documento activo no es una pieza ni un producto (" & tp & ")") & "}"
  WScript.Quit 0
End If
' File name = document name without extension, with characters not allowed in file names replaced.
base = nm
If InStrRev(base, ".") > 1 Then base = Left(base, InStrRev(base, ".") - 1)
For i = 1 To 9
  ch = Mid("\\/:*?""<>|", i, 1)
  base = Replace(base, ch, "_")
Next
If Len(base) = 0 Then base = "referencia"
sp = ${vs(dir)} & "\\" & base & ".stp"
' Changes applied from CIMA before: off during the export (original geometry), on again afterwards.
sess = ""
nOff = 0
ReDim offList(0)
Set es = Nothing
If tp = "PartDocument" Then
  Set prt = d.Part
  For i = 1 To prt.Parameters.RootParameterSet.ParameterSets.Count
    If prt.Parameters.RootParameterSet.ParameterSets.Item(i).Name = "CIMA_Cambios" Then Set es = prt.Parameters.RootParameterSet.ParameterSets.Item(i)
  Next
  Err.Clear
End If
If Not es Is Nothing Then
  feats = ""
  For i = 1 To es.DirectParameters.Count
    Set p = es.DirectParameters.Item(i)
    pn = p.Name
    If InStrRev(pn, "\\") > 0 Then pn = Mid(pn, InStrRev(pn, "\\") + 1)
    If pn = "CIMA_SESSION" Then sess = p.Value
    If pn = "CIMA_FEATURES" Then feats = p.Value
    If Left(pn, 11) = "CIMA_MODEL_" Then Emit "{""t"":""chunk"",""name"":" & Q(pn) & ",""value"":" & Q(p.Value) & "}"
  Next
  Err.Clear
  arr = Split(feats, "|")
  ReDim offList(UBound(arr) + 1)
  For k = 0 To UBound(arr)
    If Len(arr(k)) > 0 Then
      Err.Clear
      Set fobj = Nothing
      Set fobj = prt.MainBody.Shapes.Item(arr(k))
      If Err.Number = 0 And Not fobj Is Nothing Then
        If Not prt.IsInactive(fobj) Then
          prt.Inactivate fobj
          If Err.Number = 0 Then
            Set offList(nOff) = fobj
            nOff = nOff + 1
          End If
        End If
      End If
    End If
  Next
  Err.Clear
  If nOff > 0 Then prt.Update
  Err.Clear
End If
app.DisplayFileAlerts = False
d.ExportData sp, "stp"
If Err.Number <> 0 Then
  Emit "{""t"":""export"",""ok"":false,""error"":" & Q("ExportData: " & Err.Description) & "}"
Else
  Emit "{""t"":""export"",""ok"":true,""docName"":" & Q(nm) & ",""docType"":" & Q(tp) & ",""path"":" & Q(sp) & ",""session"":" & Q(sess) & ",""changesOff"":" & nOff & "}"
End If
Err.Clear
For k = 0 To nOff - 1
  prt.Activate offList(k)
Next
If nOff > 0 Then prt.Update
Err.Clear
app.DisplayFileAlerts = True
WScript.Quit 0
`
}

/**
 * Reads the title block of a drawing start model (V5): opens a new drawing from the template (Documents.NewFrom,
 * the template file itself is not touched), reports every text of the background view of its active sheet and
 * closes it without saving. Events: "template" (ok / error, sheet), "field" per free text (index, name, text,
 * x, y), per table cell (table, row, col, text) and per ditto text (component index and name, text index and name,
 * text, position on the sheet, modifiable in the instance), "table" per table (rows, cols), "done" at the end.
 */
export function drawingTemplateScript(template: string): string {
  return `${COMMON}
Dim app, d, sh, bg, i, j, r, c, cnt, nr, nc, tb, comp, rf, t, m, nm, txt, cn, cx, cy, px, py, modi, ok
${ATTACH}
app.DisplayFileAlerts = False
Set d = Nothing
Set d = app.Documents.NewFrom(${vs(template)})
If Err.Number <> 0 Or d Is Nothing Then
  Emit "{""t"":""template"",""ok"":false,""error"":" & Q("No se pudo abrir la plantilla: " & Err.Description) & "}"
  app.DisplayFileAlerts = True
  WScript.Quit 0
End If
Err.Clear
Set sh = Nothing
Set sh = d.Sheets.ActiveSheet
If Err.Number <> 0 Or sh Is Nothing Then
  Err.Clear
  Set sh = d.Sheets.Item(1)
End If
Err.Clear
' The background view is the second view of a sheet (Views.Item(2)).
Set bg = Nothing
Set bg = sh.Views.Item(2)
If Err.Number <> 0 Or bg Is Nothing Then
  Emit "{""t"":""template"",""ok"":false,""error"":" & Q("La plantilla no tiene vista de fondo: " & Err.Description) & "}"
  Err.Clear
  d.Close
  app.DisplayFileAlerts = True
  WScript.Quit 0
End If
Err.Clear
Emit "{""t"":""template"",""ok"":true,""sheet"":" & Q(sh.Name) & "}"
Err.Clear
' Free texts.
cnt = 0
cnt = bg.Texts.Count
For i = 1 To cnt
  Err.Clear
  Set t = Nothing
  Set t = bg.Texts.Item(i)
  nm = ""
  txt = ""
  cx = ""
  cy = ""
  nm = t.Name
  txt = t.Text
  cx = N(t.x)
  cy = N(t.y)
  If Err.Number = 0 Or txt <> "" Then Emit "{""t"":""field"",""kind"":""text"",""index"":" & i & ",""name"":" & Q(nm) & ",""text"":" & Q(txt) & ",""x"":" & Q(cx) & ",""y"":" & Q(cy) & "}"
Next
Err.Clear
' Tables: every cell.
cnt = 0
cnt = bg.Tables.Count
For i = 1 To cnt
  Err.Clear
  Set tb = Nothing
  Set tb = bg.Tables.Item(i)
  nr = 0
  nc = 0
  nr = tb.NumberOfRows
  nc = tb.NumberOfColumns
  Emit "{""t"":""table"",""index"":" & i & ",""rows"":" & nr & ",""cols"":" & nc & "}"
  For r = 1 To nr
    For c = 1 To nc
      Err.Clear
      txt = ""
      txt = tb.GetCellString(r, c)
      Emit "{""t"":""field"",""kind"":""cell"",""table"":" & i & ",""row"":" & r & ",""col"":" & c & ",""text"":" & Q(txt) & "}"
    Next
  Next
Next
Err.Clear
' 2D components (dittos): the texts of their reference, with the instance's value when modifiable there.
cnt = 0
cnt = bg.Components.Count
Emit "{""t"":""components"",""count"":" & cnt & "}"
For i = 1 To cnt
  Err.Clear
  Set comp = Nothing
  Set comp = bg.Components.Item(i)
  cn = ""
  cn = comp.Name
  cx = 0
  cy = 0
  cx = comp.x
  cy = comp.y
  Set rf = Nothing
  Set rf = comp.CompRef
  Err.Clear
  ok = False
  ok = Not (rf Is Nothing)
  If ok Then
    nr = 0
    nr = rf.Texts.Count
    For j = 1 To nr
      Err.Clear
      Set t = Nothing
      Set t = rf.Texts.Item(j)
      nm = ""
      txt = ""
      nm = t.Name
      txt = t.Text
      modi = "false"
      Set m = Nothing
      If nm <> "" Then Set m = comp.GetModifiableObject(nm)
      Err.Clear
      ok = False
      ok = Not (m Is Nothing)
      If ok Then
        txt = m.Text
        modi = "true"
      End If
      Err.Clear
      px = ""
      py = ""
      px = N(cx + t.x)
      py = N(cy + t.y)
      Err.Clear
      Emit "{""t"":""field"",""kind"":""ditto"",""component"":" & i & ",""componentName"":" & Q(cn) & ",""index"":" & j & ",""name"":" & Q(nm) & ",""text"":" & Q(txt) & ",""x"":" & Q(px) & ",""y"":" & Q(py) & ",""modifiable"":" & modi & "}"
    Next
  End If
Next
Err.Clear
d.Close
app.DisplayFileAlerts = True
Emit "{""t"":""done""}"
WScript.Quit 0
`
}

export function setParametersScript(values: Array<{ name: string; value: number }>): string {
  const sets = values
    .map(
      (v) => `Err.Clear
Set p = ps.Item(${vs(v.name)})
If Err.Number <> 0 Then
  Emit "{""t"":""feature"",""part"":""active"",""feature"":" & Q(${vs(v.name)}) & ",""status"":""error"",""msg"":" & Q("Parametro no encontrado") & "}"
  errs = errs + 1
Else
  p.Value = ${vn(v.value)}
  If Err.Number <> 0 Then
    Emit "{""t"":""feature"",""part"":""active"",""feature"":" & Q(${vs(v.name)}) & ",""status"":""error"",""msg"":" & Q(Err.Description) & "}"
    errs = errs + 1
  Else
    Emit "{""t"":""feature"",""part"":""active"",""feature"":" & Q(${vs(v.name)}) & ",""status"":""ok"",""msg"":""""}"
  End If
End If`,
    )
    .join('\n')
  return `${COMMON}
Dim app, tgt, nm, tp, obj, ps, p, errs, okS
${ATTACH}
errs = 0
tgt = Detect(app)
Set obj = ActiveTarget(app, tgt, nm, tp)
If obj Is Nothing Then
  Emit "{""t"":""log"",""level"":""error"",""msg"":" & Q("No hay ningun documento activo en CATIA") & "}"
  Emit "{""t"":""end"",""ok"":false,""errors"":1,""warnings"":0}"
  WScript.Quit 1
End If
Set ps = obj.Parameters
${sets}
Err.Clear
obj.Update
If Err.Number <> 0 Then
  Emit "{""t"":""log"",""level"":""error"",""msg"":" & Q("Actualizacion: " & Err.Description) & "}"
  errs = errs + 1
End If
If errs = 0 Then okS = "true" Else okS = "false"
Emit "{""t"":""end"",""ok"":" & okS & ",""errors"":" & errs & ",""warnings"":0}"
WScript.Quit 0
`
}
