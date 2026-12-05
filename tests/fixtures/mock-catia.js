// Minimal CATIA V5 automation mock (JScript, ES3) used to execute generated scripts end to end
// under cscript. It records what the script does and validates argument shapes. Out-parameter
// measurement methods are not mockable from JScript: they throw, so topology-based features
// (fillet, chamfer, shell) are expected to report "no match" errors in this harness.
var MOCK = { sketches: 0, features: [], formulas: [], params: [], problems: [], saved: [], positions: [], volume: 0, strings: [], sets: 0, cleared: 0, lastDoc: null,
  views: [], texts: 0, leaders: 0, lines2d: 0, tables: 0, genDims: 0, annotations: 0, ftaDims: 0, faceRadius: 0,
  sections: 0, details: 0, ftaTexts: 0, docs: [], app: null, deleted: 0, docsAdded: 0, setsAdded: 0, planesIn: {} };
// FTA tests: makes the topology search return cylindrical faces of this radius (0 = no faces, as before).
function MockSetFaceRadius(r) { MOCK.faceRadius = r; }

function mockProblem(msg) { MOCK.problems.push(msg); }
function toArr(a) { try { return new VBArray(a).toArray(); } catch (e) { return null; } }
function obj(props) { var o = {}; for (var k in props) o[k] = props[k]; return o; }
function param(v) { return obj({ Value: v, Name: 'p', Comment: '' }); }
function limit() { return obj({ LimitMode: 0, Dimension: param(0) }); }

// String parameters (CIMA model storage) and parameter sets of a Part or Product.
function newParams() {
  var params = obj({ Count: 0 });
  params.Item = function (i) { return param(0); };
  params.Remove = function () {};
  params.CreateString = function (n, v) {
    if (arguments.length !== 2 || typeof v !== 'string') mockProblem('CreateString expects (name, string)');
    MOCK.strings.push([n, v]); return obj({ Value: v, Name: n });
  };
  var sets = obj({ Count: 0 });
  var setList = [];
  sets.CreateSet = function (name) {
    MOCK.sets++;
    var set = obj({ Name: name });
    var dps = [];
    set.DirectParameters = obj({ Count: 0 });
    set.DirectParameters.CreateString = function (n, v) {
      var p = params.CreateString(n, v);
      dps.push(p);
      set.DirectParameters.Count = dps.length;
      return p;
    };
    set.DirectParameters.Item = function (i) { return dps[i - 1]; };
    set.__remove = function () {
      for (var k = 0; k < setList.length; k++) if (setList[k] === set) { setList.splice(k, 1); break; }
      sets.Count = setList.length;
    };
    setList.push(set);
    sets.Count = setList.length;
    return set;
  };
  sets.Item = function (i) { return setList[i - 1] || obj({ Name: 'x' }); };
  params.RootParameterSet = obj({ ParameterSets: sets });
  return params;
}

function newPart(doc) {
  var bodyObj = obj({ Name: 'PartBody' });
  var sketchesObj = obj({});
  sketchesObj.Add = function (ref) {
    if (!ref || !ref.__ref) mockProblem('Sketches.Add without a reference');
    MOCK.sketches++;
    var sk = obj({ __sketch: true, CenterLine: null, Name: 'Sketch.' + MOCK.sketches });
    sk.SetAbsoluteAxisData = function (a) {
      var v = toArr(a);
      if (!v || v.length !== 9) { mockProblem('SetAbsoluteAxisData expects 9 values'); return; }
      var u = [v[3], v[4], v[5]], w = [v[6], v[7], v[8]];
      var dot = u[0] * w[0] + u[1] * w[1] + u[2] * w[2];
      var lu = Math.sqrt(u[0] * u[0] + u[1] * u[1] + u[2] * u[2]);
      var lw = Math.sqrt(w[0] * w[0] + w[1] * w[1] + w[2] * w[2]);
      if (Math.abs(dot) > 1e-6 || Math.abs(lu - 1) > 1e-6 || Math.abs(lw - 1) > 1e-6) mockProblem('axis not orthonormal');
    };
    sk.OpenEdition = function () {
      var f2 = obj({});
      f2.CreatePoint = function (x, y) { return obj({ __pt: true, x: x, y: y }); };
      f2.CreateLine = function (x1, y1, x2, y2) {
        if (arguments.length !== 4) mockProblem('CreateLine expects 4 args');
        return obj({ StartPoint: null, EndPoint: null, Construction: false });
      };
      f2.CreateCircle = function (cx, cy, r, a1, a2) {
        if (arguments.length !== 5) mockProblem('CreateCircle expects 5 args');
        if (!(r > 0)) mockProblem('CreateCircle radius <= 0');
        if (!(a2 > a1)) mockProblem('CreateCircle end angle must exceed start angle');
        return obj({ CenterPoint: null, StartPoint: null, EndPoint: null });
      };
      f2.CreateClosedCircle = function (cx, cy, r) {
        if (!(r > 0)) mockProblem('CreateClosedCircle radius <= 0');
        return obj({});
      };
      return f2;
    };
    sk.CloseEdition = function () {};
    return sk;
  };
  sketchesObj.Count = 0;
  sketchesObj.Item = function (i) { return obj({}); };
  bodyObj.Sketches = sketchesObj;
  bodyObj.Shapes = obj({ Count: 0 });
  bodyObj.Shapes.Item = function (i) { return obj({}); };
  var refOf = function (o) { return obj({ __ref: true, target: o, DisplayName: 'ref' }); };
  function feature(kind, sk, val) {
    var f = obj({
      __feat: kind, Name: kind, DirectionOrientation: 0, IsSymmetric: false,
      FirstLimit: limit(), SecondLimit: limit(), FirstAngle: param(360), SecondAngle: param(0),
      Type: 0, Diameter: param(10), BottomLimit: limit(), HeadDiameter: param(0), HeadDepth: param(0), HeadAngle: param(90),
      ThreadingMode: 1, ThreadDepth: param(0), ThreadDiameter: param(0), Radius: param(val), Length1: param(val),
      InternalThickness: param(val)
    });
    f.Reverse = function () {};
    f.AddObjectToFillet = function () {};
    f.AddElementToChamfer = function () {};
    f.AddFaceToRemove = function () {};
    if (sk !== null && sk !== undefined && !sk.__sketch) mockProblem(kind + ' without sketch');
    f.__created = true;
    MOCK.features.push(kind);
    return f;
  }
  var sf = obj({});
  sf.AddNewPad = function (sk, l) { return feature('pad', sk, l); };
  sf.AddNewPocket = function (sk, l) { return feature('pocket', sk, l); };
  sf.AddNewShaft = function (sk) { if (!sk.CenterLine) mockProblem('shaft without CenterLine'); return feature('shaft', sk, 0); };
  sf.AddNewGroove = function (sk) { if (!sk.CenterLine) mockProblem('groove without CenterLine'); return feature('groove', sk, 0); };
  sf.AddNewHoleFromSketch = function (sk, d) { return feature('hole', sk, d); };
  sf.AddNewSolidEdgeFilletWithConstantRadius = function (r, p, v) { return feature('fillet', null, v); };
  sf.AddNewEdgeFilletWithConstantRadius = function (r, p, v) { return feature('fillet', null, v); };
  sf.AddNewChamfer = function (r, a, b, c, d, e) { if (arguments.length !== 6) mockProblem('AddNewChamfer expects 6 args'); return feature('chamfer', null, d); };
  sf.AddNewShell = function (r, a, b) { return feature('shell', null, a); };
  sf.AddNewMirror = function (r) { if (!r || !r.__ref) mockProblem('mirror without plane reference'); return feature('mirror', null, 0); };

  var hsf = obj({});
  hsf.AddNewPlaneEquation = function (a, b, c, d) {
    if (arguments.length !== 4) mockProblem('AddNewPlaneEquation expects 4 args');
    return obj({ __plane: true, Name: 'Plane' });
  };
  var part = obj({
    MainBody: bodyObj, ShapeFactory: sf, HybridShapeFactory: hsf, InWorkObject: null,
    OriginElements: obj({ PlaneXY: obj({}), PlaneYZ: obj({}), PlaneZX: obj({}) })
  });
  part.CreateReferenceFromObject = function (o) { if (!o) mockProblem('CreateReferenceFromObject(null)'); return refOf(o); };
  part.UpdateObject = function (o) {
    if (o && o.__feat) {
      var k = o.__feat;
      if (k === 'pad' || k === 'shaft') MOCK.volume += 100;
      if (k === 'pocket' || k === 'groove' || k === 'hole') MOCK.volume -= 10;
    }
  };
  part.Update = function () {};
  var params = newParams();
  params.CreateDimension = function (n, kind, v) {
    if (kind !== 'LENGTH' && kind !== 'ANGLE') mockProblem('bad dimension kind ' + kind);
    MOCK.params.push(n); return param(v);
  };
  params.CreateReal = function (n, v) { MOCK.params.push(n); return param(v); };
  part.Parameters = params;
  var rel = obj({ Count: 0 });
  rel.Item = function (i) { return obj({ Name: 'r' }); };
  rel.Remove = function () {};
  rel.CreateFormula = function (name, comment, target, body) {
    if (arguments.length !== 4) mockProblem('CreateFormula expects 4 args');
    if (!target || target.Value === undefined) mockProblem('formula ' + name + ' target is not a parameter');
    MOCK.formulas.push(name + ' = ' + body);
    return obj({});
  };
  part.Relations = rel;
  var asets = obj({ Count: 0 });
  var setList = [];
  asets.AddInAProduct = function (prod, std) { if (!prod || std !== 'ISO') mockProblem('AddInAProduct(product, "ISO")'); var s = newAnnotationSet(); setList.push(s); asets.Count = setList.length; return s; };
  asets.Item = function (i) { return setList[i - 1]; };
  part.AnnotationSets = asets;
  var us = obj({});
  us.Generate = function (ref) { if (!ref) mockProblem('UserSurfaces.Generate(null)'); return obj({ __us: true }); };
  us.MakeUserSurfaceNode = function (a, b) { if (!a || !b) mockProblem('MakeUserSurfaceNode'); return obj({ __us: true }); };
  part.UserSurfaces = us;
  var hbs = obj({ Count: 0 });
  var hbList = [];
  hbs.Item = function (i) { return hbList[i - 1] || obj({ Name: 'x' }); };
  hbs.Add = function () {
    MOCK.setsAdded++;
    var hb = obj({ Name: '' });
    var shapes = [];
    hb.HybridShapes = obj({ Count: 0 });
    hb.HybridShapes.Item = function (i) { return typeof i === 'number' ? shapes[i - 1] : (function () { for (var k = 0; k < shapes.length; k++) if (shapes[k].Name === i) return shapes[k]; throw new Error('no item'); })(); };
    hb.AppendHybridShape = function (sh) { shapes.push(sh); hb.HybridShapes.Count = shapes.length; MOCK.planesIn[hb.Name] = (MOCK.planesIn[hb.Name] || 0) + 1; };
    hb.__remove = function () {
      for (var k = 0; k < hbList.length; k++) if (hbList[k] === hb) { hbList.splice(k, 1); break; }
      hbs.Count = hbList.length;
    };
    hbList.push(hb);
    hbs.Count = hbList.length;
    return hb;
  };
  part.HybridBodies = hbs;
  return part;
}

// Deleting what the script itself created right after a failed update is a bug in a normal build; deleting
// existing objects (changes of a previous CIMA session, parameter sets) is counted in MOCK.deleted.
function newSelection() {
  var s = obj({ Count: 0 });
  var items = [];
  s.Clear = function () { items = []; s.Count = 0; };
  s.Add = function (o) { items.push(o); s.Count = items.length; };
  s.Search = function (q) { s.Count = (MOCK.faceRadius > 0 && String(q).indexOf('Face') >= 0) ? 2 : 0; };
  s.Delete = function () {
    for (var k = 0; k < items.length; k++) {
      var o = items[k];
      if (o && o.__created) { mockProblem('a feature was deleted after a failed update'); continue; }
      if (o && o.__remove) o.__remove();
      MOCK.deleted++;
    }
    items = [];
    s.Count = 0;
  };
  s.Item = function (i) { return obj({ Reference: obj({ __ref: true }), Value: obj({}) }); };
  s.VisProperties = obj({});
  s.VisProperties.SetShow = function () {};
  s.VisProperties.SetRealColor = function (r, g, b, a) { if (arguments.length !== 4) mockProblem('SetRealColor expects 4 args'); };
  return s;
}

function newSpa() {
  var spa = obj({});
  spa.GetMeasurable = function (ref) {
    if (MOCK.faceRadius > 0) {
      var cyl = obj({ Radius: MOCK.faceRadius, Volume: MOCK.volume });
      cyl.GetCOG = function () { throw new Error('out-params not mockable'); };
      cyl.GetPlane = function () { throw new Error('not a plane'); };
      return cyl;
    }
    var m = obj({ Volume: MOCK.volume, Length: 1 });
    m.GetCOG = function () { throw new Error('out-params not mockable'); };
    m.GetPointsOnCurve = function () { throw new Error('out-params not mockable'); };
    return m;
  };
  return spa;
}

var docCount = 0;
function newDocument(kind) {
  docCount++;
  var d = obj({ Name: kind + docCount });
  d.Selection = newSelection();
  d.GetWorkbench = function (n) { if (n !== 'SPAWorkbench') mockProblem('unknown workbench ' + n); return newSpa(); };
  d.SaveAs = function (p) { MOCK.saved.push(p); };
  d.ExportData = function (p, fmt) { if (fmt !== 'stp') mockProblem('ExportData format ' + fmt); MOCK.saved.push(p); };
  var product = obj({ PartNumber: kind + docCount, Name: kind + docCount });
  product.ReferenceProduct = product;
  product.Parent = d;
  if (kind === 'Part') d.Part = newPart(d);
  if (kind === 'Product') {
    var items = [];
    var prods = obj({ Count: 0 });
    prods.AddComponent = function (ref) {
      if (!ref || ref.PartNumber === undefined) mockProblem('AddComponent without a product');
      var inst = obj({ Name: 'inst', ReferenceProduct: ref });
      inst.Position = obj({});
      inst.Position.SetComponents = function (a) {
        var v = toArr(a);
        if (!v || v.length !== 12) mockProblem('SetComponents expects 12 values');
        else MOCK.positions.push(v.join(','));
      };
      items.push(inst);
      prods.Count = items.length;
      return inst;
    };
    prods.Item = function (i) { return items[i - 1]; };
    prods.AddComponentsFromFiles = function () {};
    product.Products = prods;
    product.Connections = function (n) {
      if (n !== 'CATIAConstraints') mockProblem('Connections(' + n + ')');
      var c = obj({});
      c.AddMonoEltCst = function (t, r) { if (t !== 0) mockProblem('fix constraint type ' + t); };
      return c;
    };
    product.CreateReferenceFromName = function (s) { if (s.indexOf('!') < 0) mockProblem('bad reference name ' + s); return obj({}); };
    product.Update = function () {};
    product.Parameters = newParams();
  }
  d.Product = product;
  MOCK.lastDoc = d;
  MOCK.docs.push(d);
  return d;
}

function checkPlaneVectors(name, a) {
  if (a.length !== 6) { mockProblem(name + ' expects 6 args'); return; }
  var u = [a[0], a[1], a[2]], w = [a[3], a[4], a[5]];
  var dot = u[0] * w[0] + u[1] * w[1] + u[2] * w[2];
  var lu = Math.sqrt(u[0] * u[0] + u[1] * u[1] + u[2] * u[2]);
  var lw = Math.sqrt(w[0] * w[0] + w[1] * w[1] + w[2] * w[2]);
  if (Math.abs(dot) > 1e-6 || Math.abs(lu - 1) > 1e-6 || Math.abs(lw - 1) > 1e-6) mockProblem(name + ': vectors not orthonormal');
}

function newDrawingView(name) {
  var v = obj({ Name: name, Scale: 1, xAxisData: 0, yAxisData: 0, X: 0, Y: 0 });
  var gb = obj({ Document: null, defined: false });
  gb.DefineFrontView = function () { checkPlaneVectors('DefineFrontView', arguments); if (!gb.Document) mockProblem('view ' + name + ' without 3D document'); gb.defined = true; };
  gb.DefineIsometricView = function () { checkPlaneVectors('DefineIsometricView', arguments); if (!gb.Document) mockProblem('view ' + name + ' without 3D document'); gb.defined = true; };
  gb.DefineSectionView = function (prof, type, profType, side, parent) {
    var p = toArr(prof);
    if (!p || p.length < 4 || p.length % 2) mockProblem('DefineSectionView profile');
    if (type !== 'SectionView' && type !== 'SectionCut') mockProblem('DefineSectionView type ' + type);
    if (profType !== 'Offset' && profType !== 'Aligned') mockProblem('DefineSectionView profile type ' + profType);
    if (side !== 0 && side !== 1) mockProblem('DefineSectionView side ' + side);
    if (!parent || !parent.defined) mockProblem('DefineSectionView without a defined parent view');
    // A derived view without its own 3D link comes out empty in CATIA.
    if (!gb.Document) mockProblem('section view ' + name + ' without 3D document');
    MOCK.sections++;
    gb.defined = true;
  };
  gb.DefineCircularDetailView = function (cx, cy, r, parent) {
    if (arguments.length !== 4 || typeof cx !== 'number' || typeof cy !== 'number') mockProblem('DefineCircularDetailView(x, y, r, parent)');
    if (!(r > 0)) mockProblem('DefineCircularDetailView radius <= 0');
    if (!parent || !parent.defined) mockProblem('DefineCircularDetailView without a defined parent view');
    if (!gb.Document) mockProblem('detail view ' + name + ' without 3D document');
    MOCK.details++;
    gb.defined = true;
  };
  gb.Update = function () { if (!gb.defined) mockProblem('Update of undefined view ' + name); };
  v.GenerativeBehavior = gb;
  v.GenerativeLinks = obj({});
  v.GenerativeLinks.CopyLinksTo = function () {};
  v.Activate = function () {};
  var texts = obj({});
  texts.Add = function (t, x, y) {
    if (arguments.length !== 3 || typeof t !== 'string' || typeof x !== 'number' || typeof y !== 'number') mockProblem('Texts.Add(text, x, y)');
    MOCK.texts++;
    var tx = obj({ Text: t });
    tx.SetFontSize = function (a, b, c) { if (arguments.length !== 3) mockProblem('SetFontSize expects 3 args'); };
    var lds = obj({});
    lds.Add = function (x2, y2) { if (arguments.length !== 2) mockProblem('Leaders.Add expects 2 args'); MOCK.leaders++; return obj({}); };
    tx.Leaders = lds;
    return tx;
  };
  v.Texts = texts;
  var f2 = obj({});
  f2.CreateLine = function (a, b, c, d) { if (arguments.length !== 4) mockProblem('Factory2D.CreateLine expects 4 args'); MOCK.lines2d++; return obj({}); };
  v.Factory2D = f2;
  var tables = obj({});
  tables.Add = function (x, y, r, c, rh, cw) {
    if (arguments.length !== 6) mockProblem('Tables.Add expects 6 args');
    MOCK.tables++;
    var t = obj({});
    t.SetCellString = function (rr, cc, s) { if (arguments.length !== 3 || rr < 1 || cc < 1 || rr > r || cc > c) mockProblem('SetCellString(' + rr + ',' + cc + ')'); };
    t.SetColumnSize = function (cc, w) { if (arguments.length !== 2) mockProblem('SetColumnSize'); };
    return t;
  };
  v.Tables = tables;
  return v;
}

function newDrawing() {
  docCount++;
  var d = obj({ Name: 'Drawing' + docCount });
  var sheet = obj({ PaperSize: 2, w: 1189, h: 841 });
  sheet.SetPaperWidth = function (w) { if (sheet.PaperSize !== 13) mockProblem('SetPaperWidth without user paper size'); sheet.w = w; };
  sheet.SetPaperHeight = function (h) { if (sheet.PaperSize !== 13) mockProblem('SetPaperHeight without user paper size'); sheet.h = h; };
  sheet.GetPaperWidth = function () { return sheet.w; };
  sheet.GetPaperHeight = function () { return sheet.h; };
  sheet.GenerateDimensions = function () { MOCK.genDims++; };
  sheet.Update = function () {};
  var list = [newDrawingView('Main View'), newDrawingView('Background View')];
  var views = obj({ Count: 2 });
  views.Add = function (name) { var v = newDrawingView(name); list.push(v); views.Count = list.length; MOCK.views.push(name); return v; };
  views.Item = function (i) { return list[i - 1]; };
  sheet.Views = views;
  var sheets = obj({ Count: 1, ActiveSheet: sheet });
  sheets.Item = function () { return sheet; };
  d.Sheets = sheets;
  MOCK.lastDrawing = d;
  MOCK.docs.push(d);
  return d;
}

function newAnnotationSet() {
  var set = obj({ Name: 'Set', ActiveView: null });
  var annotation = function () {
    MOCK.annotations++;
    var a = obj({});
    var d2 = obj({ Text: '' });
    var t = obj({ Text: '' });
    t.Get2dAnnot = function () { return d2; };
    a.Text = t;
    a.ModifyVisu = function () {};
    return a;
  };
  var fac = obj({});
  fac.CreateEvoluateText = function (us, x, y, z, lead) { if (arguments.length !== 5 || !us) mockProblem('CreateEvoluateText(us, x, y, z, leader)'); MOCK.ftaTexts++; return annotation(); };
  fac.CreateNonSemanticDimension = function (us, t, st) { if (arguments.length !== 3 || !us) mockProblem('CreateNonSemanticDimension(us, type, subtype)'); MOCK.ftaDims++; return annotation(); };
  fac.CreateSemanticDimension = function (us, t, st) { if (arguments.length !== 3 || !us) mockProblem('CreateSemanticDimension(us, type, subtype)'); MOCK.ftaDims++; return annotation(); };
  set.AnnotationFactory = fac;
  set.AnnotationFactory2 = fac;
  var vf = obj({});
  vf.CreateView = function (ref, type) { if (!ref || !ref.__ref) mockProblem('TPSViewFactory.CreateView without plane reference'); if (type !== 1) mockProblem('TPS view type ' + type); return obj({}); };
  set.TPSViewFactory = vf;
  return set;
}

function MockCATIA() {
  var app = obj({ Name: 'CNEXT', RefreshDisplay: true, DisplayFileAlerts: true, Visible: true });
  app.SystemConfiguration = obj({ Version: 5, Release: 28, ServicePack: 3 });
  app.GetSessionService = function () { throw new Error('Object doesn\'t support this property or method'); };
  var docs = obj({ Count: 0 });
  docs.Add = function (kind) {
    if (kind === 'Drawing') return newDrawing();
    if (kind !== 'Part' && kind !== 'Product') mockProblem('Documents.Add(' + kind + ')');
    MOCK.docsAdded++;
    return newDocument(kind);
  };
  docs.Item = function (i) { return MOCK.docs[i - 1]; };
  app.Documents = docs;
  // In-place rebuild works on the active document: a pre-existing part.
  app.ActiveDocument = newDocument('Part');
  docs.Count = 1;
  MOCK.app = app;
  return app;
}

// Keeps Documents.Count in step with the documents created so far.
function mockSyncDocs() { if (MOCK.app) MOCK.app.Documents.Count = MOCK.docs.length; }

// Drawing tests: an existing drawing of the open part becomes the active document.
function MockActivateDrawing() {
  var part = MOCK.docs[0];
  var drw = newDrawing();
  var v = drw.Sheets.ActiveSheet.Views.Add('Front view');
  MOCK.views = [];
  v.GenerativeBehavior.Document = part.Product;
  MOCK.app.ActiveDocument = drw;
  mockSyncDocs();
}

// Source tests: no active document; the open part is called name (found by its part number).
function MockNoActiveDocument(name) {
  MOCK.docs[0].Product.PartNumber = name;
  MOCK.app.ActiveDocument = null;
  mockSyncDocs();
}

// An existing part open in the session (changes from CIMA are applied to it). With prevSession, the part
// already carries the record of changes applied from CIMA in that session (features in prevFeatures).
function MockOpenPart(name, prevSession, prevFeatures, workingSet) {
  var d = newDocument('Part');
  d.Name = name;
  d.Activate = function () {};
  if (workingSet) { d.Part.HybridBodies.Add().Name = workingSet; MOCK.setsAdded--; }
  if (prevSession) {
    var set = d.Part.Parameters.RootParameterSet.ParameterSets.CreateSet('CIMA_Cambios');
    set.DirectParameters.CreateString('CIMA_FORMAT', 'cima-edit-v1');
    set.DirectParameters.CreateString('CIMA_SESSION', prevSession);
    set.DirectParameters.CreateString('CIMA_FEATURES', prevFeatures);
    set.DirectParameters.CreateString('CIMA_SKETCHES', 'Sketch.9|');
    set.DirectParameters.CreateString('CIMA_CONSTR', 'CIMA_Cambios_1');
    d.Part.HybridBodies.Add().Name = 'CIMA_Cambios_1';
    MOCK.setsAdded--;
    // Only what the script under test does is reported.
    MOCK.sets = 0;
    MOCK.strings = [];
  }
  mockSyncDocs();
}

function MockReport() {
  WScript.StdOut.WriteLine('@@MOCK@@' + '{"sketches":' + MOCK.sketches + ',"features":' + MOCK.features.length +
    ',"formulas":' + MOCK.formulas.length + ',"params":' + MOCK.params.length + ',"saved":' + MOCK.saved.length +
    ',"positions":' + MOCK.positions.length + ',"sets":' + MOCK.sets + ',"strings":' + MOCK.strings.length +
    ',"views":' + MOCK.views.length + ',"texts":' + MOCK.texts + ',"leaders":' + MOCK.leaders + ',"lines2d":' + MOCK.lines2d +
    ',"tables":' + MOCK.tables + ',"genDims":' + MOCK.genDims + ',"annotations":' + MOCK.annotations + ',"ftaDims":' + MOCK.ftaDims + ',"sections":' + MOCK.sections + ',"details":' + MOCK.details + ',"ftaTexts":' + MOCK.ftaTexts +
    ',"deleted":' + MOCK.deleted + ',"docsAdded":' + MOCK.docsAdded + ',"setsAdded":' + MOCK.setsAdded +
    ',"planesIn":' + (function () { var a = []; for (var k in MOCK.planesIn) a.push('"' + k + '":' + MOCK.planesIn[k]); return '{' + a.join(',') + '}'; })() +
    ',"problems":["' + MOCK.problems.join('","').replace(/\\/g, '/') + '"]}');
  var strs = [];
  for (var s = 0; s < MOCK.strings.length; s++) {
    var nm = MOCK.strings[s][0];
    if (nm.indexOf('CIMA_MODEL_') !== 0) strs.push('"' + nm + '":"' + String(MOCK.strings[s][1]).replace(/\\/g, '/').replace(/"/g, "'") + '"');
  }
  WScript.StdOut.WriteLine('@@MOCKSTRINGS@@{' + strs.join(',') + '}');
  // CIMA model stored in the first document (chunks in creation order).
  var chunks = [], seen = {};
  for (var i = 0; i < MOCK.strings.length; i++) {
    var n = MOCK.strings[i][0];
    if (n.indexOf('CIMA_MODEL_') === 0 && !seen[n]) { seen[n] = true; chunks.push(MOCK.strings[i][1]); }
  }
  WScript.StdOut.WriteLine('@@MOCKSTORE@@' + chunks.join(''));
}
