/**
 * VBScript runtime library embedded in every generated CATIA script.
 *
 * Written in the common subset of VBScript understood by cscript.exe and by CATIA's VBScript macro
 * engine (.catvbs): no "Dim x As Type", no classes, no Execute, numeric literals for every CATIA enum
 * (external scripts do not know the CATIA enum names).
 *
 * Enum values used (identical on V5 and 3DEXPERIENCE):
 *   CatLimitMode: 0 offset, 2 up to last          CatPrismOrientation: 0 regular, 1 inverse
 *   CatFilletEdgePropagation: 1 tangency           CatChamferPropagation: 0 tangency
 *   CatChamferMode: 1 length-angle                  CatChamferOrientation: 0 no reverse
 *   CatHoleType: 0 simple, 2 counterbored, 3 countersunk
 *   CatHoleThreadingMode: 0 threaded, 1 smooth     CatConstraintType: 0 reference (fix)
 */
import type { CatiaScriptOptions } from '@shared/catia/types'
import { CATIA_LINE_PREFIX } from '@shared/catia/types'

export function vbsRuntime(flavor: CatiaScriptOptions['flavor']): string {
  const emit =
    flavor === 'vbs'
      ? `Sub CimaEmit(json, human)
  WScript.StdOut.WriteLine "${CATIA_LINE_PREFIX}" & json
End Sub`
      : `Sub CimaEmit(json, human)
  If Len(human) > 0 Then CIMA_LOGTEXT = CIMA_LOGTEXT & human & vbLf
End Sub`

  return `' ===================== CIMA runtime =====================
Dim CIMA_ERRORS, CIMA_WARNINGS, CIMA_LOGTEXT
CIMA_ERRORS = 0
CIMA_WARNINGS = 0
CIMA_LOGTEXT = ""
Dim G_TARGET, G_APP, G_DOC, G_EDITOR, G_PART, G_BODY, G_SEL, G_SPA, G_HSF, G_SF, G_CONSTR, G_PARTID, G_EDGE_KW, G_FACE_KW
' G_CONSTR_OWN: False when the construction planes go into a geometrical set of the start model (Working_Elements).
Dim G_CONSTR_OWN, G_PLSEQ
G_CONSTR_OWN = True
G_PLSEQ = 0
G_EDGE_KW = ""
G_FACE_KW = ""

Function CimaQ(s)
  Dim r
  r = CStr(s)
  r = Replace(r, "\\", "\\\\")
  r = Replace(r, """", "\\""")
  r = Replace(r, vbCr, "\\r")
  r = Replace(r, vbLf, "\\n")
  r = Replace(r, vbTab, "\\t")
  CimaQ = """" & r & """"
End Function

Function CimaNum(x)
  CimaNum = Replace(CStr(x), ",", ".")
End Function

${emit}

Sub CimaLog(level, msg)
  If level = "error" Then CIMA_ERRORS = CIMA_ERRORS + 1
  If level = "warn" Then CIMA_WARNINGS = CIMA_WARNINGS + 1
  CimaEmit "{""t"":""log"",""level"":" & CimaQ(level) & ",""msg"":" & CimaQ(msg) & "}", UCase(level) & ": " & msg
End Sub

Sub CimaFeature(featId, status, msg)
  If status = "error" Then CIMA_ERRORS = CIMA_ERRORS + 1
  CimaEmit "{""t"":""feature"",""part"":" & CimaQ(G_PARTID) & ",""feature"":" & CimaQ(featId) & ",""status"":" & CimaQ(status) & ",""msg"":" & CimaQ(msg) & "}", G_PARTID & "/" & featId & ": " & status & " " & msg
End Sub

Sub CimaPartEvent(partId, status, msg)
  CimaEmit "{""t"":""part"",""part"":" & CimaQ(partId) & ",""status"":" & CimaQ(status) & ",""msg"":" & CimaQ(msg) & "}", "Pieza " & partId & ": " & status & " " & msg
End Sub

Sub CimaSaved(path)
  CimaEmit "{""t"":""saved"",""path"":" & CimaQ(path) & "}", "Guardado: " & path
End Sub

Function CimaErr(stage)
  ' Returns True (and logs) if an error is pending.
  CimaErr = False
  If Err.Number <> 0 Then
    CimaErr = True
    CIMA_LASTERR = stage & ": " & Err.Description & " (" & Err.Number & ")"
    Err.Clear
  End If
End Function
Dim CIMA_LASTERR
CIMA_LASTERR = ""

' ---------- application ----------
Function CimaDetect(app)
  Dim nm, svc
  nm = ""
  On Error Resume Next
  nm = UCase(CStr(app.Name))
  Err.Clear
  Set svc = app.GetSessionService("PLMNewService")
  If Err.Number = 0 Then
    CimaDetect = "3dx"
  ElseIf nm = "3DEXPERIENCE" Then
    CimaDetect = "3dx"
  Else
    CimaDetect = "v5"
  End If
  Err.Clear
  On Error GoTo 0
End Function

Function CimaVersion(app)
  Dim v
  v = ""
  On Error Resume Next
  v = CStr(app.Name) & " V" & CStr(app.SystemConfiguration.Version) & "R" & CStr(app.SystemConfiguration.Release) & " SP" & CStr(app.SystemConfiguration.ServicePack)
  Err.Clear
  On Error GoTo 0
  CimaVersion = v
End Function

' ---------- geometry helpers ----------
Sub CimaHide(obj)
  On Error Resume Next
  G_SEL.Clear
  G_SEL.Add obj
  G_SEL.VisProperties.SetShow 1
  G_SEL.Clear
  Err.Clear
End Sub

Function CimaPlaneRef(ox, oy, oz, nx, ny, nz)
  Dim d, pl
  d = nx * ox + ny * oy + nz * oz
  If Abs(d) < 0.000000001 Then
    If Abs(Abs(nz) - 1) < 0.000000001 Then
      Set CimaPlaneRef = G_PART.CreateReferenceFromObject(G_PART.OriginElements.PlaneXY)
      Exit Function
    End If
    If Abs(Abs(nx) - 1) < 0.000000001 Then
      Set CimaPlaneRef = G_PART.CreateReferenceFromObject(G_PART.OriginElements.PlaneYZ)
      Exit Function
    End If
    If Abs(Abs(ny) - 1) < 0.000000001 Then
      Set CimaPlaneRef = G_PART.CreateReferenceFromObject(G_PART.OriginElements.PlaneZX)
      Exit Function
    End If
  End If
  ' Reuse an identical construction plane of this part when possible.
  Dim key, i
  key = CStr(Round(nx, 9)) & "|" & CStr(Round(ny, 9)) & "|" & CStr(Round(nz, 9)) & "|" & CStr(Round(d, 6))
  For i = 0 To G_PLCOUNT - 1
    If G_PLKEYS(i) = key Then
      Set CimaPlaneRef = G_PART.CreateReferenceFromObject(G_PLOBJS(i))
      Exit Function
    End If
  Next
  Set pl = G_HSF.AddNewPlaneEquation(nx, ny, nz, d)
  G_CONSTR.AppendHybridShape pl
  ' Recognisable name: CIMA's planes can be removed from a shared set without touching the user's elements.
  G_PLSEQ = G_PLSEQ + 1
  pl.Name = "CIMA_Plano_" & G_PLSEQ
  If G_EDIT Then G_EDIT_PLANES = G_EDIT_PLANES & pl.Name & "|"
  G_PART.InWorkObject = pl
  G_PART.UpdateObject pl
  CimaHide pl
  If G_PLCOUNT > UBound(G_PLKEYS) Then
    ReDim Preserve G_PLKEYS(G_PLCOUNT * 2)
    ReDim Preserve G_PLOBJS(G_PLCOUNT * 2)
  End If
  G_PLKEYS(G_PLCOUNT) = key
  Set G_PLOBJS(G_PLCOUNT) = pl
  G_PLCOUNT = G_PLCOUNT + 1
  Set CimaPlaneRef = G_PART.CreateReferenceFromObject(pl)
End Function
Dim G_PLKEYS(), G_PLOBJS(), G_PLCOUNT
ReDim G_PLKEYS(7)
ReDim G_PLOBJS(7)
G_PLCOUNT = 0

' Creates a sketch whose absolute axis is exactly (origin, H = u, V = v).
Function CimaSketch(ox, oy, oz, ux, uy, uz, vx, vy, vz)
  Dim nx, ny, nz, ref, sk, ad(8)
  nx = uy * vz - uz * vy
  ny = uz * vx - ux * vz
  nz = ux * vy - uy * vx
  Set ref = CimaPlaneRef(ox, oy, oz, nx, ny, nz)
  Set sk = G_BODY.Sketches.Add(ref)
  ad(0) = ox: ad(1) = oy: ad(2) = oz
  ad(3) = ux: ad(4) = uy: ad(5) = uz
  ad(6) = vx: ad(7) = vy: ad(8) = vz
  sk.SetAbsoluteAxisData ad
  G_PART.InWorkObject = sk
  CimaTrack sk, True
  Set CimaSketch = sk
End Function

Function CimaPt(f2, x, y)
  Set CimaPt = f2.CreatePoint(x, y)
End Function

Sub CimaLine(f2, pa, pb, x1, y1, x2, y2)
  Dim l
  Set l = f2.CreateLine(x1, y1, x2, y2)
  l.StartPoint = pa
  l.EndPoint = pb
End Sub

' Counter-clockwise arc from angle a1 to a2 (radians, a2 > a1) between existing points ps -> pe.
Sub CimaArc(f2, cx, cy, r, a1, a2, ps, pe)
  Dim pc, c
  Set pc = f2.CreatePoint(cx, cy)
  Set c = f2.CreateCircle(cx, cy, r, a1, a2)
  c.CenterPoint = pc
  c.StartPoint = ps
  c.EndPoint = pe
End Sub

Sub CimaCircle(f2, cx, cy, r)
  Dim c
  Set c = f2.CreateClosedCircle(cx, cy, r)
End Sub

Sub CimaAxisLine(f2, sk, isU)
  Dim l
  If isU Then
    Set l = f2.CreateLine(-100, 0, 100, 0)
  Else
    Set l = f2.CreateLine(0, -100, 0, 100)
  End If
  l.Construction = True
  sk.CenterLine = l
End Sub

Sub CimaEndSketch(sk)
  sk.CloseEdition
  G_PART.InWorkObject = sk
  G_PART.UpdateObject sk
  G_PART.InWorkObject = G_BODY
End Sub

' ---------- knowledgeware ----------
Function CimaParam(name, kind, value, comment)
  Dim p
  On Error Resume Next
  If kind = "LENGTH" Or kind = "ANGLE" Then
    Set p = G_PART.Parameters.CreateDimension(name, kind, value)
  Else
    Set p = G_PART.Parameters.CreateReal(name, value)
  End If
  If Err.Number <> 0 Then
    CimaLog "warn", "Parametro " & name & ": " & Err.Description
    Err.Clear
    Set CimaParam = Nothing
    Exit Function
  End If
  If Len(comment) > 0 Then p.Comment = comment
  Err.Clear
  Set CimaParam = p
End Function

' Creates a formula; tries plain parameter names first, then back-quoted names.
Sub CimaFormula(fname, target, plain, quoted)
  Dim f
  On Error Resume Next
  Set f = G_PART.Relations.CreateFormula(fname, "CIMA", target, plain)
  If Err.Number <> 0 Then
    Err.Clear
    If Len(quoted) > 0 Then Set f = G_PART.Relations.CreateFormula(fname, "CIMA", target, quoted)
    If Err.Number <> 0 Then
      CimaLog "warn", "Formula " & fname & " = " & plain & " no aplicada: " & Err.Description
      Err.Clear
    End If
  End If
End Sub

' ---------- measurement ----------
Function CimaVolume()
  Dim m, v
  v = -1
  On Error Resume Next
  Set m = G_SPA.GetMeasurable(G_PART.CreateReferenceFromObject(G_BODY))
  If Err.Number = 0 Then v = m.Volume
  If Err.Number <> 0 Then v = -1
  Err.Clear
  CimaVolume = v
End Function

Function CimaBodyCog(c)
  Dim m
  CimaBodyCog = False
  On Error Resume Next
  Set m = G_SPA.GetMeasurable(G_PART.CreateReferenceFromObject(G_BODY))
  If Err.Number = 0 Then m.GetCOG c
  If Err.Number = 0 Then CimaBodyCog = True
  Err.Clear
End Function

' Deletes a feature that failed so that the part stays consistent.
Sub CimaDelete(obj)
  On Error Resume Next
  G_SEL.Clear
  G_SEL.Add obj
  G_SEL.Delete
  G_SEL.Clear
  G_PART.InWorkObject = G_BODY
  Err.Clear
End Sub

' Updates a feature; returns True on success.
Function CimaUpdate(obj)
  On Error Resume Next
  G_PART.UpdateObject obj
  If Err.Number <> 0 Then
    CIMA_LASTERR = "Update: " & Err.Description
    Err.Clear
    CimaUpdate = False
  Else
    CimaUpdate = True
  End If
End Function

' ---------- topology search ----------
' Selects topology cells (edges or faces) of the current body. Tries several keyword spellings
' because CATIA localizes the search keywords.
Function CimaSearch(isEdge)
  Dim kws, kw, i, n
  If isEdge Then
    If Len(G_EDGE_KW) > 0 Then
      kws = Array(G_EDGE_KW)
    Else
      kws = Array("Topology.CGMEdge", "Topology.Edge", "Topología.Arista", "Topologia.Arista", "Topologie.Arête", "Topologie.Kante", "Topologia.Spigolo")
    End If
  Else
    If Len(G_FACE_KW) > 0 Then
      kws = Array(G_FACE_KW)
    Else
      kws = Array("Topology.CGMFace", "Topology.Face", "Topología.Cara", "Topologia.Cara", "Topologie.Face", "Topologie.Fläche", "Topologia.Faccia")
    End If
  End If
  n = 0
  On Error Resume Next
  For i = 0 To UBound(kws)
    kw = kws(i)
    G_SEL.Clear
    G_SEL.Add G_BODY
    Err.Clear
    G_SEL.Search kw & ",sel"
    If Err.Number = 0 Then
      n = G_SEL.Count
      If n > 0 Then
        If isEdge Then G_EDGE_KW = kw Else G_FACE_KW = kw
        Exit For
      End If
    End If
    Err.Clear
  Next
  Err.Clear
  CimaSearch = n
End Function

Function CimaDist(a, i, b, j)
  CimaDist = Sqr((a(i) - b(j)) ^ 2 + (a(i + 1) - b(j + 1)) ^ 2 + (a(i + 2) - b(j + 2)) ^ 2)
End Function

' Edge criteria: dirAxis (-1 none, 0 X, 1 Y, 2 Z); curve ("" | "line" | "circle");
' onAxis (-1 none) with onAt; useBox with bmin/bmax arrays; radius (<0 none); tol.
Function CimaEdgeMatches(ref, dirAxis, curve, onAxis, onAt, useBox, bmin, bmax, radius, tol)
  Dim m, p(8), L, chord, isLine, isCircle, r, k, d(2), dl, cc(2), ax(2), hasAxis, ok
  CimaEdgeMatches = False
  On Error Resume Next
  Set m = G_SPA.GetMeasurable(ref)
  If Err.Number <> 0 Then
    Err.Clear
    Exit Function
  End If
  m.GetPointsOnCurve p
  If Err.Number <> 0 Then
    Err.Clear
    Exit Function
  End If
  L = m.Length
  If Err.Number <> 0 Then
    L = -1
    Err.Clear
  End If
  chord = CimaDist(p, 0, p, 6)
  isLine = (L > 0 And Abs(chord - L) <= 0.000001 * (1 + L))
  r = m.Radius
  If Err.Number <> 0 Then
    r = -1
    Err.Clear
  End If
  isCircle = (Not isLine) And r > 0
  If curve = "line" And Not isLine Then Exit Function
  If curve = "circle" And Not isCircle Then Exit Function
  If dirAxis >= 0 Then
    If Not isLine Then Exit Function
    For k = 0 To 2
      d(k) = (p(6 + k) - p(k)) / chord
    Next
    If Abs(Abs(d(dirAxis)) - 1) > 0.000001 Then Exit Function
  End If
  If radius > 0 Then
    If Not isCircle Then Exit Function
    If Abs(r - radius) > tol Then Exit Function
  End If
  hasAxis = False
  If isCircle Then
    m.GetCenter cc
    If Err.Number = 0 Then
      m.GetAxis ax
      If Err.Number = 0 Then hasAxis = True
    End If
    Err.Clear
  End If
  If onAxis >= 0 Then
    For k = 0 To 2
      If Abs(p(3 * k + onAxis) - onAt) > tol Then Exit Function
    Next
    If hasAxis Then
      ' A circle lies in the plane only if its axis is normal to it.
      dl = Sqr(ax(0) ^ 2 + ax(1) ^ 2 + ax(2) ^ 2)
      If dl > 0 Then
        If Abs(Abs(ax(onAxis) / dl) - 1) > 0.000001 Then Exit Function
      End If
    End If
  End If
  If useBox Then
    For k = 0 To 2
      If p(k) < bmin(k) - tol Or p(k) > bmax(k) + tol Then Exit Function
      If p(3 + k) < bmin(k) - tol Or p(3 + k) > bmax(k) + tol Then Exit Function
      If p(6 + k) < bmin(k) - tol Or p(6 + k) > bmax(k) + tol Then Exit Function
      If isCircle And hasAxis Then
        If cc(k) - r < bmin(k) - tol And Abs(ax(k)) < 0.999999 Then Exit Function
        If cc(k) + r > bmax(k) + tol And Abs(ax(k)) < 0.999999 Then Exit Function
      End If
    Next
  End If
  Err.Clear
  CimaEdgeMatches = True
End Function

' Face criteria: nAxis (-1 none, 0 X, 1 Y, 2 Z) with nSign (+1/-1); onAxis/onAt; surf ("" | "plane" | "cylinder").
Function CimaFaceMatches(ref, nAxis, nSign, onAxis, onAt, surf, tol, bodyCog, hasBodyCog)
  Dim m, pl(8), cg(2), n(2), nl, isPlane, isCyl, r, k, s
  CimaFaceMatches = False
  On Error Resume Next
  Set m = G_SPA.GetMeasurable(ref)
  If Err.Number <> 0 Then
    Err.Clear
    Exit Function
  End If
  isPlane = False
  m.GetPlane pl
  If Err.Number = 0 Then isPlane = True
  Err.Clear
  isCyl = False
  If Not isPlane Then
    r = m.Radius
    If Err.Number = 0 And r > 0 Then isCyl = True
    Err.Clear
  End If
  If surf = "plane" And Not isPlane Then Exit Function
  If surf = "cylinder" And Not isCyl Then Exit Function
  If nAxis >= 0 Or onAxis >= 0 Then
    If Not isPlane Then Exit Function
    n(0) = pl(4) * pl(8) - pl(5) * pl(7)
    n(1) = pl(5) * pl(6) - pl(3) * pl(8)
    n(2) = pl(3) * pl(7) - pl(4) * pl(6)
    nl = Sqr(n(0) ^ 2 + n(1) ^ 2 + n(2) ^ 2)
    If nl = 0 Then Exit Function
    For k = 0 To 2
      n(k) = n(k) / nl
    Next
    m.GetCOG cg
    If Err.Number <> 0 Then
      Err.Clear
      For k = 0 To 2
        cg(k) = pl(k)
      Next
    End If
    If hasBodyCog Then
      ' Orient the normal outwards (away from the body centre of gravity).
      s = (cg(0) - bodyCog(0)) * n(0) + (cg(1) - bodyCog(1)) * n(1) + (cg(2) - bodyCog(2)) * n(2)
      If s < 0 Then
        For k = 0 To 2
          n(k) = -n(k)
        Next
      End If
    End If
    If nAxis >= 0 Then
      If n(nAxis) * nSign < 0.999999 Then Exit Function
    End If
    If onAxis >= 0 Then
      If Abs(Abs(n(onAxis)) - 1) > 0.000001 Then Exit Function
      If Abs(cg(onAxis) - onAt) > tol Then Exit Function
    End If
  End If
  Err.Clear
  CimaFaceMatches = True
End Function

' Collects references of matching edges into refs (dynamic array); returns the count.
Function CimaCollectEdges(refs, dirAxis, curve, onAxis, onAt, useBox, bmin, bmax, radius, tol)
  Dim n, i, cand(), candV(), candN(), cnt, rf
  cnt = 0
  n = CimaSearch(True)
  If n = 0 Then
    CimaCollectEdges = 0
    Exit Function
  End If
  ReDim cand(n - 1)
  ReDim candV(n - 1)
  ReDim candN(n - 1)
  On Error Resume Next
  For i = 1 To n
    Set cand(i - 1) = G_SEL.Item(i).Reference
    Set candV(i - 1) = G_SEL.Item(i).Value
    candN(i - 1) = ""
    candN(i - 1) = G_SEL.Item(i).Reference.DisplayName
    Err.Clear
  Next
  G_SEL.Clear
  ReDim refs(n - 1)
  ReDim G_TOPO_VALS(n - 1)
  ReDim G_TOPO_NAMES(n - 1)
  For i = 0 To n - 1
    If CimaEdgeMatches(cand(i), dirAxis, curve, onAxis, onAt, useBox, bmin, bmax, radius, tol) Then
      Set refs(cnt) = cand(i)
      Set G_TOPO_VALS(cnt) = candV(i)
      G_TOPO_NAMES(cnt) = candN(i)
      cnt = cnt + 1
    End If
  Next
  Err.Clear
  CimaCollectEdges = cnt
End Function

Function CimaCollectFaces(refs, nAxis, nSign, onAxis, onAt, surf, tol)
  Dim n, i, cand(), candV(), candN(), cnt, cog(2), hasCog
  cnt = 0
  hasCog = CimaBodyCog(cog)
  n = CimaSearch(False)
  If n = 0 Then
    CimaCollectFaces = 0
    Exit Function
  End If
  ReDim cand(n - 1)
  ReDim candV(n - 1)
  ReDim candN(n - 1)
  On Error Resume Next
  For i = 1 To n
    Set cand(i - 1) = G_SEL.Item(i).Reference
    Set candV(i - 1) = G_SEL.Item(i).Value
    candN(i - 1) = ""
    candN(i - 1) = G_SEL.Item(i).Reference.DisplayName
    Err.Clear
  Next
  G_SEL.Clear
  ReDim refs(n - 1)
  ReDim G_TOPO_VALS(n - 1)
  ReDim G_TOPO_NAMES(n - 1)
  For i = 0 To n - 1
    If CimaFaceMatches(cand(i), nAxis, nSign, onAxis, onAt, surf, tol, cog, hasCog) Then
      Set refs(cnt) = cand(i)
      Set G_TOPO_VALS(cnt) = candV(i)
      G_TOPO_NAMES(cnt) = candN(i)
      cnt = cnt + 1
    End If
  Next
  Err.Clear
  CimaCollectFaces = cnt
End Function


' ---------- references for dress-up features ----------
Dim G_TOPO_VALS(), G_TOPO_NAMES()
ReDim G_TOPO_VALS(0)
ReDim G_TOPO_NAMES(0)

Function CimaLastShape()
  On Error Resume Next
  Set CimaLastShape = G_BODY.Shapes.Item(G_BODY.Shapes.Count)
  If Err.Number <> 0 Then Set CimaLastShape = G_BODY
  Err.Clear
End Function

' Rebuilds refs(0..n-1) for dress-up features from the topology search results.
'   mode 0: BRep name of the selection (without the "Selection_" prefix) bound to the last solid feature,
'           the form CATIA's macro recorder uses for fillets / chamfers / shells
'   mode 1: reference created from the selected cell object
'   mode 2: the selection reference itself
' Returns True when every reference could be created.
Function CimaDressRefs(refs, n, mode)
  Dim i, nm, k, last, r
  CimaDressRefs = False
  On Error Resume Next
  Set last = CimaLastShape()
  For i = 0 To n - 1
    Err.Clear
    Set r = Nothing
    If mode = 0 Then
      nm = G_TOPO_NAMES(i)
      k = InStr(nm, "Selection_")
      If k > 0 Then nm = Mid(nm, k + 10)
      If Len(nm) > 0 Then Set r = G_PART.CreateReferenceFromBRepName(nm, last)
    ElseIf mode = 1 Then
      Set r = G_PART.CreateReferenceFromObject(G_TOPO_VALS(i))
    Else
      Set r = G_TOPO_REFS0(i)
    End If
    If Err.Number <> 0 Or r Is Nothing Then
      CIMA_LASTERR = "referencia topologica (modo " & mode & "): " & Err.Description
      Err.Clear
      Exit Function
    End If
    Set refs(i) = r
  Next
  CimaDressRefs = True
End Function

' Keeps a copy of the original selection references (mode 2 and measurement).
Dim G_TOPO_REFS0()
ReDim G_TOPO_REFS0(0)
Sub CimaKeepRefs(refs, n)
  Dim i
  If n <= 0 Then Exit Sub
  ReDim G_TOPO_REFS0(n - 1)
  For i = 0 To n - 1
    Set G_TOPO_REFS0(i) = refs(i)
  Next
End Sub


' ---------- CIMA round trip: model stored inside the CATIA document ----------
Dim G_CIMA_CHUNKS()
ReDim G_CIMA_CHUNKS(0)
G_CIMA_CHUNKS(0) = ""

' Stores the CIMA model JSON (G_CIMA_CHUNKS) in a parameter set "CIMA" of a Part or Product.
Sub CimaStoreModel(owner, partId)
  Dim ps, setObj, i, nm
  On Error Resume Next
  Set ps = owner.Parameters
  Set setObj = Nothing
  Set setObj = ps.RootParameterSet.ParameterSets.CreateSet("CIMA")
  If Err.Number <> 0 Then
    Err.Clear
    Set setObj = Nothing
  End If
  For i = 0 To UBound(G_CIMA_CHUNKS)
    nm = "CIMA_MODEL_" & Right("00" & CStr(i + 1), 3)
    If setObj Is Nothing Then
      ps.CreateString nm, G_CIMA_CHUNKS(i)
    Else
      setObj.DirectParameters.CreateString nm, G_CIMA_CHUNKS(i)
    End If
  Next
  If setObj Is Nothing Then
    ps.CreateString "CIMA_FORMAT", "cima-model-v1"
    ps.CreateString "CIMA_PART_ID", partId
  Else
    setObj.DirectParameters.CreateString "CIMA_FORMAT", "cima-model-v1"
    setObj.DirectParameters.CreateString "CIMA_PART_ID", partId
  End If
  If Err.Number <> 0 Then CimaLog "warn", "No se pudo guardar el modelo CIMA dentro del documento: " & Err.Description
  Err.Clear
End Sub

' Removes from a part everything a previous CIMA build created, so it can be rebuilt in place (call it
' before CimaUsePart): solid features and sketches of the main body, the CIMA_Construccion sets, the CIMA_*
' elements left in sets of the start model (planes, PowerCopy inputs), CIMA_* bodies (sheet metal made by a
' PowerCopy), CIMA formulas, the CIMA parameter set and the user parameters listed in names ("|a|b|").
Sub CimaClearPart(doc, editor, part, names)
  Dim i, rel, prm, n, k, setsCol, sel, body, nb
  On Error Resume Next
  If G_TARGET = "3dx" Then
    Set sel = editor.Selection
  Else
    Set sel = doc.Selection
  End If
  Set body = part.MainBody
  sel.Clear
  For i = body.Shapes.Count To 1 Step -1
    sel.Add body.Shapes.Item(i)
  Next
  For i = body.Sketches.Count To 1 Step -1
    sel.Add body.Sketches.Item(i)
  Next
  For i = part.HybridBodies.Count To 1 Step -1
    If Left(part.HybridBodies.Item(i).Name, 17) = "CIMA_Construccion" Then
      sel.Add part.HybridBodies.Item(i)
    Else
      ' CIMA elements left in a set of the start model (planes in Working_Elements, PowerCopy inputs in Imported_Elements).
      For k = part.HybridBodies.Item(i).HybridShapes.Count To 1 Step -1
        If Left(part.HybridBodies.Item(i).HybridShapes.Item(k).Name, 5) = "CIMA_" Then sel.Add part.HybridBodies.Item(i).HybridShapes.Item(k)
      Next
      Err.Clear
    End If
  Next
  nb = 0
  nb = part.Bodies.Count
  Err.Clear
  For i = nb To 2 Step -1
    If Left(part.Bodies.Item(i).Name, 5) = "CIMA_" Then sel.Add part.Bodies.Item(i)
    Err.Clear
  Next
  If sel.Count > 0 Then sel.Delete
  sel.Clear
  If Err.Number <> 0 Then CimaLog "warn", "Limpieza de operaciones anteriores: " & Err.Description
  Err.Clear
  For i = part.Relations.Count To 1 Step -1
    Set rel = part.Relations.Item(i)
    If InStr(rel.Name, "CIMA_") > 0 Then part.Relations.Remove i
    Err.Clear
  Next
  For i = part.Parameters.Count To 1 Step -1
    Set prm = part.Parameters.Item(i)
    n = prm.Name
    k = InStrRev(n, "\\")
    If k > 0 Then n = Mid(n, k + 1)
    If Left(n, 5) = "CIMA_" Or InStr(names, "|" & n & "|") > 0 Then part.Parameters.Remove i
    Err.Clear
  Next
  Set setsCol = part.Parameters.RootParameterSet.ParameterSets
  For i = setsCol.Count To 1 Step -1
    If setsCol.Item(i).Name = "CIMA" Then
      sel.Clear
      sel.Add setsCol.Item(i)
      sel.Delete
      sel.Clear
    End If
    Err.Clear
  Next
  part.InWorkObject = body
  part.Update
  Err.Clear
  CimaLog "info", "Documento existente limpiado para reconstruirlo"
End Sub

' ---------- changes applied to an existing (native) part ----------
' The changes of one CIMA editing session are appended to the main body of the part. Their feature and
' sketch names, the geometrical set with their construction planes and the CIMA model are kept in the
' parameter set "CIMA_Cambios", so applying the same session again replaces them, and the part can be
' brought back to CIMA with its changes. Changes of earlier sessions stay as ordinary features.
Dim G_EDIT, G_EDIT_FEATS, G_EDIT_SKETCHES, G_EDIT_PLANES
G_EDIT = False
G_EDIT_FEATS = ""
G_EDIT_SKETCHES = ""
G_EDIT_PLANES = ""

Sub CimaTrack(obj, isSketch)
  If Not G_EDIT Then Exit Sub
  On Error Resume Next
  If isSketch Then
    G_EDIT_SKETCHES = G_EDIT_SKETCHES & obj.Name & "|"
  Else
    G_EDIT_FEATS = G_EDIT_FEATS & obj.Name & "|"
  End If
  Err.Clear
End Sub

' Open V5 document by name (case-insensitive; with or without extension).
Function CimaFindDocument(name)
  Dim i, d, a, b
  Set CimaFindDocument = Nothing
  On Error Resume Next
  a = LCase(name)
  For i = 1 To G_APP.Documents.Count
    Set d = G_APP.Documents.Item(i)
    b = LCase(d.Name)
    If b = a Or b = a & ".catpart" Or Left(b, InStrRev(b & ".", ".") - 1) = a Then
      Set CimaFindDocument = d
      Exit Function
    End If
  Next
  Err.Clear
End Function

Function CimaEditSet(part, create)
  Dim sets, i
  Set CimaEditSet = Nothing
  On Error Resume Next
  Set sets = part.Parameters.RootParameterSet.ParameterSets
  For i = 1 To sets.Count
    If sets.Item(i).Name = "CIMA_Cambios" Then
      Set CimaEditSet = sets.Item(i)
      Exit Function
    End If
  Next
  If create Then Set CimaEditSet = sets.CreateSet("CIMA_Cambios")
  Err.Clear
End Function

Function CimaSetString(setObj, name)
  Dim i, p, n
  CimaSetString = ""
  On Error Resume Next
  For i = 1 To setObj.DirectParameters.Count
    Set p = setObj.DirectParameters.Item(i)
    n = p.Name
    If InStrRev(n, "\\") > 0 Then n = Mid(n, InStrRev(n, "\\") + 1)
    If n = name Then
      CimaSetString = p.Value
      Exit Function
    End If
  Next
  Err.Clear
End Function

' Call after CimaUsePart: removes what the same session applied before and starts tracking.
Sub CimaEditBegin(session)
  Dim setObj, names, k, obj, hb, i, removed
  On Error Resume Next
  removed = 0
  Set setObj = CimaEditSet(G_PART, False)
  If Not setObj Is Nothing Then
    If CimaSetString(setObj, "CIMA_SESSION") = session Then
      G_SEL.Clear
      names = Split(CimaSetString(setObj, "CIMA_FEATURES"), "|")
      For k = 0 To UBound(names)
        If Len(names(k)) > 0 Then
          Set obj = Nothing
          Set obj = G_BODY.Shapes.Item(names(k))
          If Err.Number = 0 And Not obj Is Nothing Then
            G_SEL.Add obj
            removed = removed + 1
          End If
          Err.Clear
        End If
      Next
      names = Split(CimaSetString(setObj, "CIMA_SKETCHES"), "|")
      For k = 0 To UBound(names)
        If Len(names(k)) > 0 Then
          Set obj = Nothing
          Set obj = G_BODY.Sketches.Item(names(k))
          If Err.Number = 0 And Not obj Is Nothing Then G_SEL.Add obj
          Err.Clear
        End If
      Next
      hb = CimaSetString(setObj, "CIMA_CONSTR")
      For i = G_PART.HybridBodies.Count To 1 Step -1
        If Len(hb) > 0 And G_PART.HybridBodies.Item(i).Name = hb Then G_SEL.Add G_PART.HybridBodies.Item(i)
      Next
      ' Planes the session put into a shared set (Working_Elements): only those planes.
      names = Split(CimaSetString(setObj, "CIMA_PLANES"), "|")
      For k = 0 To UBound(names)
        If Len(names(k)) > 0 Then
          For i = 1 To G_PART.HybridBodies.Count
            Set obj = Nothing
            Set obj = G_PART.HybridBodies.Item(i).HybridShapes.Item(names(k))
            If Err.Number = 0 And Not obj Is Nothing Then
              G_SEL.Add obj
              Exit For
            End If
            Err.Clear
          Next
        End If
      Next
      If G_SEL.Count > 0 Then G_SEL.Delete
      G_SEL.Clear
      If Err.Number <> 0 Then CimaLog "warn", "No se pudieron quitar los cambios anteriores de esta sesion: " & Err.Description
      Err.Clear
      If removed > 0 Then CimaLog "info", "Sustituidos " & removed & " cambios aplicados antes desde esta sesion de CIMA"
    Else
      CimaLog "info", "La pieza ya tenia cambios de otra sesion de CIMA: se conservan y se anaden los nuevos"
    End If
    ' The tracking data is rewritten at the end.
    G_SEL.Clear
    G_SEL.Add setObj
    G_SEL.Delete
    G_SEL.Clear
    Err.Clear
  End If
  ' Construction planes of this session in their own geometrical set (unless the part has Working_Elements).
  If G_CONSTR_OWN And Not G_CONSTR Is Nothing Then G_CONSTR.Name = "CIMA_Cambios_" & CStr(G_PART.HybridBodies.Count)
  Err.Clear
  G_PART.InWorkObject = G_BODY
  G_PART.Update
  Err.Clear
  G_EDIT = True
  G_EDIT_FEATS = ""
  G_EDIT_SKETCHES = ""
  G_EDIT_PLANES = ""
End Sub

' Call at the end of the build: records what this session created, and the CIMA model.
Sub CimaEditEnd(session)
  Dim setObj, i, nm, dp
  On Error Resume Next
  G_EDIT = False
  Set setObj = CimaEditSet(G_PART, True)
  If setObj Is Nothing Then
    CimaLog "warn", "No se pudo crear el conjunto de parametros CIMA_Cambios: al volver a aplicar, los cambios se anadiran de nuevo"
    Exit Sub
  End If
  Set dp = setObj.DirectParameters
  dp.CreateString "CIMA_FORMAT", "cima-edit-v1"
  dp.CreateString "CIMA_SESSION", session
  dp.CreateString "CIMA_FEATURES", G_EDIT_FEATS
  dp.CreateString "CIMA_SKETCHES", G_EDIT_SKETCHES
  nm = ""
  If G_CONSTR_OWN And Not G_CONSTR Is Nothing Then nm = G_CONSTR.Name
  dp.CreateString "CIMA_CONSTR", nm
  dp.CreateString "CIMA_PLANES", G_EDIT_PLANES
  For i = 0 To UBound(G_CIMA_CHUNKS)
    dp.CreateString "CIMA_MODEL_" & Right("00" & CStr(i + 1), 3), G_CIMA_CHUNKS(i)
  Next
  If Err.Number <> 0 Then CimaLog "warn", "No se pudo guardar el registro de cambios de CIMA en la pieza: " & Err.Description
  Err.Clear
End Sub

' ---------- part context ----------
' Geometrical set of the document meant for auxiliary geometry (Working_Elements and its spellings), or Nothing.
Function CimaWorkingSet(part)
  Dim i, n
  Set CimaWorkingSet = Nothing
  On Error Resume Next
  For i = 1 To part.HybridBodies.Count
    n = LCase(Replace(Replace(part.HybridBodies.Item(i).Name, " ", "_"), "-", "_"))
    If n = "working_elements" Or n = "working_element" Or n = "elementos_de_trabajo" Or n = "elementos_trabajo" Then
      Set CimaWorkingSet = part.HybridBodies.Item(i)
      Exit Function
    End If
  Next
  Err.Clear
End Function

Sub CimaUsePart(partId, doc, editor, part)
  G_PARTID = partId
  G_PLCOUNT = 0
  Set G_DOC = doc
  Set G_EDITOR = editor
  Set G_PART = part
  Set G_BODY = part.MainBody
  Set G_SF = part.ShapeFactory
  Set G_HSF = part.HybridShapeFactory
  On Error Resume Next
  If G_TARGET = "3dx" Then
    Set G_SEL = editor.Selection
    Set G_SPA = editor.GetService("MeasurableService")
  Else
    Set G_SEL = doc.Selection
    Set G_SPA = doc.GetWorkbench("SPAWorkbench")
  End If
  Err.Clear
  ' Start models usually bring a geometrical set for auxiliary elements: use it instead of a new set.
  Set G_CONSTR = CimaWorkingSet(part)
  If G_CONSTR Is Nothing Then
    G_CONSTR_OWN = True
    Set G_CONSTR = part.HybridBodies.Add()
    G_CONSTR.Name = "CIMA_Construccion"
    If Err.Number <> 0 Then CimaLog "warn", "No se pudo crear el set geometrico: " & Err.Description
  Else
    G_CONSTR_OWN = False
    CimaLog "info", "Planos auxiliares en el set geometrico «" & G_CONSTR.Name & "» del documento"
  End If
  Err.Clear
  G_PART.InWorkObject = G_BODY
  Err.Clear
End Sub

Sub CimaColor(obj, r, g, b)
  On Error Resume Next
  G_SEL.Clear
  G_SEL.Add obj
  G_SEL.VisProperties.SetRealColor r, g, b, 1
  G_SEL.Clear
  Err.Clear
End Sub

' ---------- sheet metal: Aerospace Sheet Metal features through PowerCopies ----------
' G_SM_NATIVE: True once CATIA instantiated the PowerCopy of the current part (its web / flanges are not built again
' with Part Design). Every step is logged with CATIA's own error text.
Dim G_SM_NATIVE, G_SM_INST
G_SM_NATIVE = False
Set G_SM_INST = Nothing

' Locale independent number from a cell or value text ("1.6", "1,6", "1.6mm").
Function CimaToNum(s)
  Dim x, sep
  CimaToNum = -1
  On Error Resume Next
  x = Trim(LCase(CStr(s)))
  x = Trim(Replace(Replace(x, "mm", ""), "deg", ""))
  sep = Mid(CStr(1.5), 2, 1)
  x = Replace(Replace(x, ",", sep), ".", sep)
  If Len(x) > 0 And IsNumeric(x) Then CimaToNum = CDbl(x)
  Err.Clear
End Function

Function CimaNameOf(o)
  CimaNameOf = ""
  On Error Resume Next
  CimaNameOf = CStr(o.Name)
  Err.Clear
End Function

' Geometrical set for the PowerCopy inputs: Imported_Elements, else Working_Elements (or CIMA's own set).
Function CimaSmInputSet()
  Dim i, n
  Set CimaSmInputSet = G_CONSTR
  On Error Resume Next
  For i = 1 To G_PART.HybridBodies.Count
    n = LCase(Replace(Replace(G_PART.HybridBodies.Item(i).Name, " ", "_"), "-", "_"))
    If n = "imported_elements" Or n = "imported_element" Or n = "elementos_importados" Then
      Set CimaSmInputSet = G_PART.HybridBodies.Item(i)
      Exit For
    End If
  Next
  Err.Clear
  CimaLog "info", "Chapa nativa: entradas de la PowerCopy en el set geometrico «" & CimaNameOf(CimaSmInputSet) & "»"
End Function

' Plane a x + b y + c z = d (normal a, b, c) named name in the set hb; Nothing (and an error line) on failure.
Function CimaSmPlane(hb, name, a, b, c, d)
  Dim pl
  Set CimaSmPlane = Nothing
  On Error Resume Next
  Err.Clear
  Set pl = G_HSF.AddNewPlaneEquation(a, b, c, d)
  If CimaErr("HybridShapeFactory.AddNewPlaneEquation (" & name & ")") Then
    CimaLog "error", "Chapa nativa: " & CIMA_LASTERR
    Exit Function
  End If
  hb.AppendHybridShape pl
  pl.Name = name
  G_PART.UpdateObject pl
  If CimaErr("plano " & name) Then
    CimaLog "error", "Chapa nativa: " & CIMA_LASTERR
    Exit Function
  End If
  Set CimaSmPlane = pl
End Function

' Line between two points (created hidden in the same set) named name; Nothing (and an error line) on failure.
Function CimaSmLine(hb, name, x1, y1, z1, x2, y2, z2)
  Dim p1, p2, l
  Set CimaSmLine = Nothing
  On Error Resume Next
  Err.Clear
  Set p1 = G_HSF.AddNewPointCoord(x1, y1, z1)
  hb.AppendHybridShape p1
  p1.Name = name & "_Inicio"
  Set p2 = G_HSF.AddNewPointCoord(x2, y2, z2)
  hb.AppendHybridShape p2
  p2.Name = name & "_Fin"
  G_PART.UpdateObject p1
  G_PART.UpdateObject p2
  If CimaErr("HybridShapeFactory.AddNewPointCoord (" & name & ")") Then
    CimaLog "error", "Chapa nativa: " & CIMA_LASTERR
    Exit Function
  End If
  Set l = G_HSF.AddNewLinePtPt(G_PART.CreateReferenceFromObject(p1), G_PART.CreateReferenceFromObject(p2))
  If CimaErr("HybridShapeFactory.AddNewLinePtPt (" & name & ")") Then
    CimaLog "error", "Chapa nativa: " & CIMA_LASTERR
    Exit Function
  End If
  hb.AppendHybridShape l
  l.Name = name
  G_PART.UpdateObject l
  If CimaErr("linea " & name) Then
    CimaLog "error", "Chapa nativa: " & CIMA_LASTERR
    Exit Function
  End If
  CimaHide p1
  CimaHide p2
  Set CimaSmLine = l
End Function

' True for a design table (it has configurations).
Function CimaIsDt(r)
  Dim n
  CimaIsDt = False
  On Error Resume Next
  n = Empty
  n = r.ConfigurationsNb
  If Err.Number = 0 And Not IsEmpty(n) Then
    If n > 0 Then CimaIsDt = True
  End If
  Err.Clear
End Function

' Thickness design table of the start model: the design table whose name has "thickness" ("SheetMetal Thickness
' Table"), else the first design table; first among Part.Relations, then under the Sheet Metal Parameter feature.
Function CimaSmDesignTable()
  Dim rels, i, k, r, cand, smp, names
  Set CimaSmDesignTable = Nothing
  Set cand = Nothing
  On Error Resume Next
  names = Array("Sheet Metal Parameter.1", "Sheet Metal Parameters.1", "SheetMetal Parameter.1", "Sheet Metal Parameter")
  For k = 0 To 1
    Set rels = Nothing
    If k = 0 Then
      Set rels = G_PART.Relations
    Else
      Set smp = Nothing
      For i = 0 To UBound(names)
        Err.Clear
        Set smp = G_PART.FindObjectByName(names(i))
        If Err.Number <> 0 Then Set smp = Nothing
        If Not smp Is Nothing Then Exit For
      Next
      Err.Clear
      If Not smp Is Nothing Then Set rels = G_PART.Relations.SubList(smp, True)
      If Err.Number <> 0 Then Set rels = Nothing
    End If
    Err.Clear
    If Not rels Is Nothing Then
      For i = 1 To rels.Count
        Set r = Nothing
        Set r = rels.Item(i)
        If Err.Number <> 0 Then Set r = Nothing
        Err.Clear
        If Not r Is Nothing Then
          If CimaIsDt(r) Then
            If InStr(LCase(CimaNameOf(r)), "thickness") > 0 Then
              Set CimaSmDesignTable = r
              Exit Function
            End If
            If cand Is Nothing Then Set cand = r
          End If
        End If
      Next
    End If
    If Not cand Is Nothing Then
      Set CimaSmDesignTable = cand
      Exit Function
    End If
  Next
End Function

' Layout of a design table: row of the column names (0 or 1 in CellAsString numbering, -1 unknown) and the columns of
' the standard (SheetMetalStandard / StandardName) and of the thickness.
Sub CimaDtLayout(dt, hdr, colStd, colT)
  Dim r, c, h, nc
  hdr = -1
  colStd = 0
  colT = 0
  On Error Resume Next
  nc = dt.ColumnsNb
  For r = 0 To 1
    For c = 1 To nc
      h = ""
      h = LCase(Trim(dt.CellAsString(r, c)))
      Err.Clear
      If colStd = 0 And InStr(h, "standard") > 0 Then colStd = c
      If colT = 0 And InStr(h, "thickness") > 0 Then colT = c
    Next
    If colStd > 0 Or colT > 0 Then
      hdr = r
      Exit Sub
    End If
  Next
  Err.Clear
End Sub

' Row (CellAsString numbering) of standard std (any column when the standard column is unknown) or, with std = "",
' the first row of thickness t. 0 when absent.
Function CimaDtFind(dt, std, t, hdr, colStd, colT)
  Dim r, c, nr, nc, v, r0
  CimaDtFind = 0
  On Error Resume Next
  nr = dt.ConfigurationsNb
  nc = dt.ColumnsNb
  r0 = hdr + 1
  If hdr < 0 Then r0 = 0
  For r = r0 To nr + 1
    If Len(std) > 0 Then
      For c = 1 To nc
        If colStd = 0 Or c = colStd Then
          v = ""
          v = Trim(dt.CellAsString(r, c))
          Err.Clear
          If StrComp(v, std, 1) = 0 Then
            CimaDtFind = r
            Exit Function
          End If
        End If
      Next
    ElseIf colT > 0 Then
      v = ""
      v = dt.CellAsString(r, colT)
      Err.Clear
      If Abs(CimaToNum(v) - t) < 0.0001 Then
        CimaDtFind = r
        Exit Function
      End If
    End If
  Next
  Err.Clear
End Function

' Parameter of the part whose own name (after the last "\\") is one of names ("|a|b|", lower case); those of the
' sheet metal parameters first. Nothing when absent.
Function CimaSmParam(names)
  Dim i, p, n, k
  Set CimaSmParam = Nothing
  On Error Resume Next
  For i = 1 To G_PART.Parameters.Count
    Set p = Nothing
    Set p = G_PART.Parameters.Item(i)
    If Err.Number <> 0 Then Set p = Nothing
    Err.Clear
    If Not p Is Nothing Then
      n = LCase(CimaNameOf(p))
      k = InStrRev(n, "\\")
      If InStr(names, "|" & Mid(n, k + 1) & "|") > 0 Then
        If CimaSmParam Is Nothing Then Set CimaSmParam = p
        If InStr(n, "sheet") > 0 Then
          Set CimaSmParam = p
          Exit Function
        End If
      End If
    End If
  Next
  Err.Clear
End Function

' Value (mm) of the sheet metal parameter named in names, or -1.
Function CimaSmValue(names)
  Dim p
  CimaSmValue = -1
  On Error Resume Next
  Set p = CimaSmParam(names)
  If p Is Nothing Then Exit Function
  CimaSmValue = p.Value
  If Err.Number <> 0 Or IsEmpty(CimaSmValue) Then
    Err.Clear
    CimaSmValue = CimaToNum(p.ValueAsString)
  End If
  Err.Clear
End Function

' Sets the configuration of the thickness table and updates the part. Returns 1 when the Thickness parameter is then
' t, 0 when it is another value, -1 when there is no Thickness parameter to check.
Function CimaSmApplyConf(dt, conf, t)
  Dim v
  On Error Resume Next
  Err.Clear
  dt.Configuration = conf
  If CimaErr("DesignTable.Configuration = " & conf) Then CimaLog "warn", "Chapa: " & CIMA_LASTERR
  G_PART.Update
  Err.Clear
  v = CimaSmValue("|thickness|")
  If v < 0 Then
    CimaSmApplyConf = -1
  ElseIf Abs(v - t) < 0.0001 Then
    CimaSmApplyConf = 1
  Else
    CimaSmApplyConf = 0
  End If
End Function

' Selects the sheet standard std in the thickness table of the start model (the row whose standard is std; without
' it, the first row of thickness t) and checks the Thickness parameter; reports the bend radius of the standard.
Sub CimaSmStandard(std, t, r)
  Dim dt, nm, hdr, colStd, colT, row, conf, res, alt, rb, label
  On Error Resume Next
  Set dt = CimaSmDesignTable()
  If dt Is Nothing Then
    CimaLog "warn", "Chapa: el modelo de inicio no tiene tabla de espesores (tabla de diseno «SheetMetal Thickness Table»): no se selecciona el estandar " & std
  Else
    nm = CimaNameOf(dt)
    CimaDtLayout dt, hdr, colStd, colT
    row = 0
    If Len(std) > 0 Then
      row = CimaDtFind(dt, std, t, hdr, colStd, colT)
      If row = 0 Then CimaLog "warn", "Chapa: el estandar " & std & " no esta en la tabla «" & nm & "»; se busca una fila de espesor " & CimaNum(t) & " mm"
    End If
    If row = 0 Then row = CimaDtFind(dt, "", t, hdr, colStd, colT)
    If row = 0 Then
      CimaLog "error", "Chapa: la tabla «" & nm & "» no tiene el estandar " & std & " ni una fila de espesor " & CimaNum(t) & " mm: queda la configuracion del modelo de inicio"
    Else
      ' CellAsString numbers the column names as row 0 (or 1): the configuration is the row below them.
      conf = row
      If hdr > 0 Then conf = row - hdr
      res = CimaSmApplyConf(dt, conf, t)
      If res = 0 Then
        alt = row - 1
        If hdr > 0 Then alt = row
        If alt >= 1 And alt <> conf Then
          If CimaSmApplyConf(dt, alt, t) = 1 Then
            CimaLog "info", "Chapa: configuracion " & alt & " (la " & conf & " no daba el espesor " & CimaNum(t) & " mm)"
            conf = alt
            res = 1
          Else
            dt.Configuration = conf
            G_PART.Update
            Err.Clear
          End If
        End If
      End If
      label = std
      If colStd > 0 Then
        label = Trim(dt.CellAsString(row, colStd))
        If Err.Number <> 0 Then label = std
        Err.Clear
      End If
      If res = 1 Then
        CimaLog "info", "Chapa: tabla «" & nm & "», configuracion " & conf & " (" & label & "): espesor " & CimaNum(t) & " mm comprobado"
      ElseIf res = 0 Then
        CimaLog "error", "Chapa: tras elegir la configuracion " & conf & " de «" & nm & "» el parametro Thickness vale " & CimaNum(CimaSmValue("|thickness|")) & " mm y no " & CimaNum(t) & " mm"
      Else
        CimaLog "warn", "Chapa: configuracion " & conf & " de «" & nm & "» elegida; no hay parametro Thickness para comprobar el espesor"
      End If
    End If
  End If
  Err.Clear
  rb = CimaSmValue("|bend radius|bendradius|defaultbendradius|default bend radius|")
  If rb >= 0 And Abs(rb - r) > 0.0001 Then
    CimaLog "warn", "Chapa: el radio de plegado de la chapa en CATIA es " & CimaNum(rb) & " mm y en CIMA " & CimaNum(r) & " mm; el ala de la PowerCopy usa el de CATIA salvo que su radio sea un parametro publicado"
  End If
  Err.Clear
End Sub

' Puts one input of the PowerCopy: first the object itself, then a reference to it.
Function CimaSmPutInput(f, name, obj)
  Dim e0
  CimaSmPutInput = False
  On Error Resume Next
  Err.Clear
  f.PutInputData name, obj
  If Err.Number = 0 Then
    CimaLog "info", "PowerCopy: PutInputData """ & name & """ <- " & CimaNameOf(obj) & " (objeto)"
    CimaSmPutInput = True
    Exit Function
  End If
  e0 = Err.Description & " (" & Err.Number & ")"
  Err.Clear
  f.PutInputData name, G_PART.CreateReferenceFromObject(obj)
  If Err.Number = 0 Then
    CimaLog "info", "PowerCopy: PutInputData """ & name & """ <- " & CimaNameOf(obj) & " (referencia; con el objeto: " & e0 & ")"
    CimaSmPutInput = True
    Exit Function
  End If
  CimaLog "error", "PowerCopy: PutInputData """ & name & """ <- " & CimaNameOf(obj) & ": con el objeto " & e0 & "; con la referencia " & Err.Description & " (" & Err.Number & ")"
  Err.Clear
End Function

' Values a published parameter of the PowerCopy ("30mm", "90deg"); a missing parameter is only a warning.
Sub CimaSmSetParam(f, name, value)
  Dim p
  On Error Resume Next
  Err.Clear
  Set p = Nothing
  Set p = f.GetParameter(name)
  If Err.Number <> 0 Or p Is Nothing Then
    CimaLog "warn", "PowerCopy: no existe el parametro publicado """ & name & """ (" & Err.Description & "): queda el valor de la PowerCopy"
    Err.Clear
    Exit Sub
  End If
  p.ValuateFromString value
  If Err.Number <> 0 Then
    CimaLog "warn", "PowerCopy: """ & name & """ = " & value & " no aplicado: " & Err.Description & " (" & Err.Number & ")"
  Else
    CimaLog "info", "PowerCopy: parametro """ & name & """ = " & value
  End If
  Err.Clear
End Sub

Sub CimaSmCloseDoc(d)
  On Error Resume Next
  If IsObject(d) Then
    If Not d Is Nothing Then
      d.Close
      If Not G_DOC Is Nothing Then G_DOC.Activate
    End If
  End If
  Err.Clear
End Sub

' Instantiates PowerCopy pcName of the CATPart file in G_PART (InstanceFactory). names / objs: input names and
' objects; pnames / pvalues: published parameters and their values. True when CATIA instantiated it (G_SM_INST).
Function CimaSmInstantiate(file, pcName, names, objs, pnames, pvalues)
  Dim f, i, ok, e0, opened, ex
  CimaSmInstantiate = False
  Set G_SM_INST = Nothing
  Set opened = Nothing
  On Error Resume Next
  Err.Clear
  ex = True
  ex = G_APP.FileSystem.FileExists(file)
  If Err.Number <> 0 Then ex = True
  Err.Clear
  If Not ex Then
    CimaLog "error", "PowerCopy: no se encuentra el CATPart de las PowerCopies: " & file
    Exit Function
  End If
  Set f = G_PART.GetCustomerFactory("InstanceFactory")
  If CimaErr("Part.GetCustomerFactory(""InstanceFactory"")") Then
    CimaLog "error", "PowerCopy: " & CIMA_LASTERR
    Exit Function
  End If
  f.BeginInstanceFactory pcName, file
  If Err.Number <> 0 Then
    e0 = Err.Description & " (" & Err.Number & ")"
    Err.Clear
    ' Some versions need the document of the PowerCopy open in the session: open it and try again.
    ok = False
    Set opened = G_APP.Documents.Open(file)
    If Err.Number <> 0 Then
      e0 = e0 & "; Documents.Open: " & Err.Description & " (" & Err.Number & ")"
      Set opened = Nothing
    Else
      CimaLog "info", "PowerCopy: BeginInstanceFactory fallo (" & e0 & "); se abre " & file & " y se reintenta"
      If Not G_DOC Is Nothing Then G_DOC.Activate
      Err.Clear
      f.BeginInstanceFactory pcName, file
      If Err.Number = 0 Then
        ok = True
      Else
        e0 = e0 & "; con el documento abierto: " & Err.Description & " (" & Err.Number & ")"
      End If
    End If
    Err.Clear
    If Not ok Then
      CimaLog "error", "PowerCopy: BeginInstanceFactory """ & pcName & """, """ & file & """: " & e0
      CimaSmCloseDoc opened
      Exit Function
    End If
  End If
  CimaLog "info", "PowerCopy: BeginInstanceFactory """ & pcName & """ correcto"
  f.BeginInstantiate
  If CimaErr("InstanceFactory.BeginInstantiate") Then
    CimaLog "error", "PowerCopy: " & CIMA_LASTERR
    f.EndInstanceFactory
    Err.Clear
    CimaSmCloseDoc opened
    Exit Function
  End If
  ok = True
  For i = 0 To UBound(names)
    If Not CimaSmPutInput(f, names(i), objs(i)) Then ok = False
  Next
  If ok Then
    For i = 0 To UBound(pnames)
      CimaSmSetParam f, pnames(i), pvalues(i)
    Next
    Err.Clear
    Set G_SM_INST = f.Instantiate()
    If CimaErr("InstanceFactory.Instantiate") Then
      CimaLog "error", "PowerCopy: " & CIMA_LASTERR
      Set G_SM_INST = Nothing
      ok = False
    Else
      CimaLog "info", "PowerCopy: Instantiate correcto (" & CimaNameOf(G_SM_INST) & ")"
    End If
  End If
  Err.Clear
  f.EndInstantiate
  If CimaErr("InstanceFactory.EndInstantiate") Then CimaLog "warn", "PowerCopy: " & CIMA_LASTERR
  f.EndInstanceFactory
  If CimaErr("InstanceFactory.EndInstanceFactory") Then CimaLog "warn", "PowerCopy: " & CIMA_LASTERR
  CimaSmCloseDoc opened
  CimaSmInstantiate = ok
End Function

' After a successful instantiation: updates the part, lists what CATIA created (features of the body, new bodies),
' moves on to a new body if the PowerCopy created one, compares the volume with CIMA's and reports the web and flange.
Sub CimaSmReport(webId, flangeId, pcName, nb0, ns0, v0, vExpected)
  Dim nb1, ns1, k, j, created, body, upd, v1, msg
  On Error Resume Next
  Err.Clear
  upd = ""
  G_PART.Update
  If Err.Number <> 0 Then upd = Err.Description & " (" & Err.Number & ")"
  Err.Clear
  created = ""
  ns1 = G_BODY.Shapes.Count
  For k = ns0 + 1 To ns1
    created = created & CimaNameOf(G_BODY.Shapes.Item(k)) & ", "
  Next
  nb1 = G_PART.Bodies.Count
  If nb1 > nb0 Then
    For k = nb0 + 1 To nb1
      Set body = G_PART.Bodies.Item(k)
      created = created & "cuerpo nuevo " & CimaNameOf(body) & " ("
      For j = 1 To body.Shapes.Count
        created = created & CimaNameOf(body.Shapes.Item(j)) & ", "
      Next
      created = created & ") "
    Next
    Set body = G_PART.Bodies.Item(nb1)
    CimaLog "warn", "PowerCopy: CATIA ha creado el cuerpo «" & CimaNameOf(body) & "» (la PowerCopy contiene un cuerpo); se renombra CIMA_Chapa y las operaciones siguientes van en el"
    body.Name = "CIMA_Chapa"
    Set G_BODY = body
    G_PART.InWorkObject = G_BODY
  End If
  Err.Clear
  If Len(created) = 0 Then created = "sin operaciones nuevas visibles en el cuerpo"
  CimaLog "info", "PowerCopy «" & pcName & "» instanciada: " & created
  v1 = CimaVolume()
  msg = ""
  If v1 >= 0 And v0 >= 0 Then
    msg = "volumen en CATIA " & CimaNum(Round(v1 - v0, 1)) & " mm3, en CIMA " & CimaNum(Round(vExpected, 1)) & " mm3"
    If Abs(v1 - v0 - vExpected) <= 0.005 * vExpected Then
      CimaLog "info", "Chapa nativa: " & msg & " (coinciden)"
    ElseIf v1 - v0 <= 0.000001 Then
      CimaLog "error", "Chapa nativa: la PowerCopy no ha anadido material al cuerpo (" & msg & ")"
    Else
      CimaLog "warn", "Chapa nativa: " & msg & ": revisa el espesor (estandar), el radio, la altura del ala y el lado del material (Ajustes › CATIA permite invertir la normal de los planos)"
    End If
  End If
  If Len(upd) > 0 Then
    CimaFeature webId, "error", "PowerCopy «" & pcName & "» instanciada, pero la pieza no se actualiza: " & upd
    If Len(flangeId) > 0 Then CimaFeature flangeId, "error", "PowerCopy «" & pcName & "» instanciada, pero la pieza no se actualiza: " & upd
  Else
    CimaFeature webId, "ok", "Aerospace Sheet Metal (PowerCopy «" & pcName & "»): " & created
    If Len(flangeId) > 0 Then CimaFeature flangeId, "ok", "Aerospace Sheet Metal (PowerCopy «" & pcName & "»)"
  End If
  Err.Clear
End Sub
' =================== end CIMA runtime ===================
`
}
