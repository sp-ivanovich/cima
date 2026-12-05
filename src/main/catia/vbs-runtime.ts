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
' before CimaUsePart): solid features and sketches of the main body, the CIMA_Construccion sets, CIMA
' formulas, the CIMA parameter set and the user parameters listed in names ("|a|b|", model parameters).
Sub CimaClearPart(doc, editor, part, names)
  Dim i, rel, prm, n, k, setsCol, sel, body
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
      ' CIMA planes left in a set of the start model (Working_Elements).
      For k = part.HybridBodies.Item(i).HybridShapes.Count To 1 Step -1
        If Left(part.HybridBodies.Item(i).HybridShapes.Item(k).Name, 11) = "CIMA_Plano_" Then sel.Add part.HybridBodies.Item(i).HybridShapes.Item(k)
      Next
      Err.Clear
    End If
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
' =================== end CIMA runtime ===================
`
}
