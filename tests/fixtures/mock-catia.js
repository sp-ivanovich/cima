// Minimal CATIA V5 automation mock (JScript, ES3) used to execute generated scripts end to end
// under cscript. It records what the script does and validates argument shapes. Out-parameter
// measurement methods are not mockable from JScript: they throw, so topology-based features
// (fillet, chamfer, shell) are expected to report "no match" errors in this harness.
var MOCK = { sketches: 0, features: [], formulas: [], params: [], problems: [], saved: [], positions: [], volume: 0, strings: [], sets: 0, cleared: 0, lastDoc: null,
  views: [], texts: 0, leaders: 0, lines2d: 0, tables: 0, genDims: 0, annotations: 0, ftaDims: 0, faceRadius: 0,
  sections: 0, details: 0, ftaTexts: 0, docs: [], app: null, deleted: 0, docsAdded: 0, setsAdded: 0, planesIn: {},
  dims: 0, dimMoves: 0, dimPrefixes: 0, dimTypes: [], gbs: [], tplWrites: [], closed: 0, watch: [],
  // Sheet metal: ASD start model (thickness design table) and the PowerCopy of the instance factory.
  asd: null, pc: null, sm: { calls: [], puts: [], values: [], inputs: [], hidden: 0, instances: 0, conf: 0, thickness: -1, opened: 0 } };
// FTA tests: makes the topology search return cylindrical faces of this radius (0 = no faces, as before).
function MockSetFaceRadius(r) { MOCK.faceRadius = r; }

// ASD start model opened by Documents.NewFrom(*.CATPart): sets Imported_Elements and Working_Elements and the design
// table "SheetMetal Thickness Table" (rows "std,thickness,rmin,rdef;..."; the column names are CellAsString row
// headerRow, 0 or 1). underSmp: the table is only reachable under the Sheet Metal Parameter feature (Relations.SubList).
function MockAsdStart(rows, headerRow, underSmp) {
  var data = [];
  var list = String(rows).split(';');
  for (var i = 0; i < list.length; i++) if (list[i]) data.push(list[i].split(','));
  MOCK.asd = { rows: data, headerRow: headerRow || 0, underSmp: !!underSmp };
}

// PowerCopy known by the instance factory: inputs and published parameters ("a|b|c"), behaviour flags:
// refOnly (PutInputData refuses objects), failInput=<name> (that input is refused), newBody (instantiation creates a
// body), needOpen (BeginInstanceFactory fails until the document is opened), noFile (the CATPart does not exist),
// failInstantiate (Instantiate raises an error). angle: expected angle between web and flange planes (degrees);
// volume: volume the instantiated features add to the body (mm3).
function MockPowerCopy(name, inputs, params, flags, angle, volume) {
  MOCK.pc = { name: name, inputs: String(inputs).split('|'), params: params ? String(params).split('|') : [], flags: '|' + (flags || '') + '|', angle: angle || 90, volume: volume || 0 };
}
function pcFlag(f) { return MOCK.pc && MOCK.pc.flags.indexOf('|' + f + '|') >= 0; }
function pcFlagValue(f) {
  if (!MOCK.pc) return null;
  var m = new RegExp('\\|' + f + '=([^|]*)\\|').exec(MOCK.pc.flags);
  return m ? m[1] : null;
}

function mockProblem(msg) { MOCK.problems.push(msg); }
function toArr(a) { try { return new VBArray(a).toArray(); } catch (e) { return null; } }
function obj(props) { var o = {}; for (var k in props) o[k] = props[k]; return o; }
function param(v) { return obj({ Value: v, Name: 'p', Comment: '' }); }
function limit() { return obj({ LimitMode: 0, Dimension: param(0) }); }

// String parameters (CIMA model storage) and parameter sets of a Part or Product.
function newParams() {
  var params = obj({ Count: 0 });
  var named = [];
  params.Item = function (i) { return named[i - 1] || param(0); };
  params.__add = function (p) { named.push(p); params.Count = named.length; };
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

// Shapes of a body: a real list (features created by a PowerCopy are listed; Part Design features of the mock are not).
function newShapes() {
  var list = [];
  var s = obj({ Count: 0 });
  s.Item = function (i) { return list[i - 1] || obj({}); };
  s.__add = function (o) { list.push(o); s.Count = list.length; };
  return s;
}

// Checks the geometry given to the web + flange PowerCopy: the four lines lie in the web plane, the flange edge
// lies in the flange plane and both planes make the expected angle.
function checkPowerCopyInputs(given) {
  var names = MOCK.pc.inputs;
  if (names.length === 5) {
    // Web only: a plane and the four lines on it, consecutive lines sharing a corner.
    var w = given[names[0]];
    if (!w || !w.eq) { mockProblem('PowerCopy: plane expected for ' + names[0]); return; }
    for (var j = 1; j <= 4; j++) {
      var ln = given[names[j]];
      if (!ln || !ln.a || !ln.b) { mockProblem('PowerCopy: line expected for ' + names[j]); continue; }
      var dd = function (e, p) { return Math.abs(e[0] * p[0] + e[1] * p[1] + e[2] * p[2] - e[3]); };
      if (dd(w.eq, ln.a) > 1e-6 || dd(w.eq, ln.b) > 1e-6) mockProblem('PowerCopy: line ' + names[j] + ' is not in the web plane');
    }
    return;
  }
  if (names.length !== 6) return;
  var wp = given[names[0]], fp = given[names[5]];
  if (!wp || !wp.eq || !fp || !fp.eq) { mockProblem('PowerCopy: planes expected for ' + names[0] + ' and ' + names[5]); return; }
  var unit = function (e) { return Math.abs(Math.sqrt(e[0] * e[0] + e[1] * e[1] + e[2] * e[2]) - 1) < 1e-9; };
  if (!unit(wp.eq) || !unit(fp.eq)) mockProblem('PowerCopy: plane normals must be unit vectors');
  var dist = function (e, p) { return Math.abs(e[0] * p[0] + e[1] * p[1] + e[2] * p[2] - e[3]); };
  for (var i = 1; i <= 4; i++) {
    var l = given[names[i]];
    if (!l || !l.a || !l.b) { mockProblem('PowerCopy: line expected for ' + names[i]); continue; }
    if (dist(wp.eq, l.a) > 1e-6 || dist(wp.eq, l.b) > 1e-6) mockProblem('PowerCopy: line ' + names[i] + ' is not in the web plane');
  }
  var edge = given[names[1]];
  if (edge && edge.a && (dist(fp.eq, edge.a) > 1e-6 || dist(fp.eq, edge.b) > 1e-6)) mockProblem('PowerCopy: the flange edge is not in the flange plane');
  var c = Math.abs(wp.eq[0] * fp.eq[0] + wp.eq[1] * fp.eq[1] + wp.eq[2] * fp.eq[2]);
  if (Math.abs(c - Math.abs(Math.cos(MOCK.pc.angle * Math.PI / 180))) > 1e-6) mockProblem('PowerCopy: angle between the planes is not ' + MOCK.pc.angle);
}

// Part.GetCustomerFactory("InstanceFactory"): checks the call order and the inputs, and creates the features.
function newInstanceFactory(part) {
  var f = obj({}), state = 0, given = {};
  f.BeginInstanceFactory = function (name, path) {
    MOCK.sm.calls.push('BeginInstanceFactory');
    if (arguments.length !== 2 || typeof name !== 'string' || typeof path !== 'string') mockProblem('BeginInstanceFactory(name, path)');
    if (!MOCK.pc) throw new Error('no PowerCopy in this mock');
    if (!/\.catpart$/i.test(path)) mockProblem('BeginInstanceFactory: document ' + path);
    if (pcFlag('needOpen') && !MOCK.sm.opened) throw new Error('The document of the reference is not loaded');
    if (name !== MOCK.pc.name) throw new Error('Reference ' + name + ' not found');
    state = 1;
  };
  f.BeginInstantiate = function () {
    MOCK.sm.calls.push('BeginInstantiate');
    if (state !== 1) mockProblem('BeginInstantiate without BeginInstanceFactory');
    state = 2;
  };
  f.PutInputData = function (name, o) {
    if (state !== 2) mockProblem('PutInputData outside BeginInstantiate');
    if (arguments.length !== 2) mockProblem('PutInputData(name, input)');
    var known = false;
    for (var i = 0; i < MOCK.pc.inputs.length; i++) if (MOCK.pc.inputs[i] === name) known = true;
    if (!known || pcFlagValue('failInput') === name) throw new Error('Input ' + name + ' is not an input of the reference');
    if (!o) { mockProblem('PutInputData(' + name + ', Nothing)'); throw new Error('no input'); }
    var target = o.__ref ? o.target : o;
    if (!target || !target.__hs) mockProblem('PutInputData(' + name + '): not a geometrical element');
    if (!o.__ref && pcFlag('refOnly')) throw new Error('A reference is expected');
    given[name] = target;
    MOCK.sm.puts.push(name + '=' + target.Name + (o.__ref ? '(ref)' : ''));
  };
  f.GetParameter = function (name) {
    if (state !== 2) mockProblem('GetParameter outside BeginInstantiate');
    var known = false;
    for (var i = 0; i < MOCK.pc.params.length; i++) if (MOCK.pc.params[i] === name) known = true;
    if (!known) throw new Error('Parameter ' + name + ' is not published');
    var p = param(0);
    p.ValuateFromString = function (s) {
      if (typeof s !== 'string' || !/^-?[0-9]+(\.[0-9]+)?(mm|deg)$/.test(s)) mockProblem('ValuateFromString(' + s + ')');
      MOCK.sm.values.push(name + '=' + s);
    };
    return p;
  };
  f.Instantiate = function () {
    MOCK.sm.calls.push('Instantiate');
    if (state !== 2) mockProblem('Instantiate outside BeginInstantiate');
    for (var i = 0; i < MOCK.pc.inputs.length; i++) if (!given[MOCK.pc.inputs[i]]) throw new Error('Input ' + MOCK.pc.inputs[i] + ' missing');
    if (pcFlag('failInstantiate')) throw new Error('The instantiation failed');
      checkPowerCopyInputs(given);
    MOCK.sm.instances++;
    var body = part.MainBody;
    if (pcFlag('newBody')) body = part.Bodies.__add('Body.' + (part.Bodies.Count + 1));
    body.Shapes.__add(obj({ Name: 'Web.' + MOCK.sm.instances }));
    if (MOCK.pc.inputs.length !== 5) body.Shapes.__add(obj({ Name: 'Surfacic Flange.' + MOCK.sm.instances }));
    MOCK.volume += MOCK.pc.volume || 0;
    return obj({ Name: MOCK.pc.name });
  };
  f.EndInstantiate = function () {
    MOCK.sm.calls.push('EndInstantiate');
    if (state !== 2) mockProblem('EndInstantiate without BeginInstantiate');
    state = 1;
  };
  f.EndInstanceFactory = function () {
    MOCK.sm.calls.push('EndInstanceFactory');
    if (state !== 1) mockProblem('EndInstanceFactory with the instantiation still open');
    state = 0;
  };
  return f;
}

// Thickness design table of an ASD start model (see MockAsdStart).
function newDesignTable(asd) {
  var header = ['SheetMetalStandard', 'Thickness (mm)', 'MinimumBendRadius (mm)', 'DefaultBendRadius (mm)'];
  var dt = obj({ Name: 'SheetMetal Thickness Table', Configuration: 1, ConfigurationsNb: asd.rows.length, ColumnsNb: 4 });
  dt.CellAsString = function (r, c) {
    if (arguments.length !== 2) mockProblem('CellAsString(row, column)');
    var k = r - asd.headerRow;
    if (c < 1 || c > 4 || k < 0 || k > asd.rows.length) throw new Error('CellAsString(' + r + ', ' + c + '): out of the table');
    return k === 0 ? header[c - 1] : String(asd.rows[k - 1][c - 1]);
  };
  return dt;
}

// ASD content of a part created from an ASD start model: sets, design table and sheet metal parameters.
function makeAsdPart(part) {
  var asd = MOCK.asd;
  part.HybridBodies.Add().Name = 'Imported_Elements';
  part.HybridBodies.Add().Name = 'Working_Elements';
  MOCK.setsAdded -= 2;
  var dt = newDesignTable(asd);
  var formula = obj({ Name: 'CornerReliefRadiusFormula' });
  var thickness = obj({ Name: 'Sheet Metal Parameter.1\\Thickness', Value: Number(asd.rows[0][1]) });
  var bend = obj({ Name: 'Sheet Metal Parameter.1\\Bend Radius', Value: Number(asd.rows[0][3]) });
  part.Parameters.__add(thickness);
  part.Parameters.__add(bend);
  part.Relations.__add(formula);
  if (!asd.underSmp) part.Relations.__add(dt);
  var smp = obj({ Name: 'Sheet Metal Parameter.1', __smp: true });
  part.FindObjectByName = function (n) { if (n === smp.Name) return smp; throw new Error('No object named ' + n); };
  part.Relations.SubList = function (o, rec) {
    if (!o || !o.__smp) mockProblem('Relations.SubList of another object');
    var list = [formula, dt];
    var c = obj({ Count: 2 });
    c.Item = function (i) { return list[i - 1]; };
    return c;
  };
  // The design table drives the sheet metal parameters when the part is updated.
  part.__applyDesignTable = function () {
    var row = asd.rows[dt.Configuration - 1];
    MOCK.sm.conf = dt.Configuration;
    if (!row) return;
    thickness.Value = Number(row[1]);
    bend.Value = Number(row[3]);
    MOCK.sm.thickness = thickness.Value;
  };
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
  bodyObj.Shapes = newShapes();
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
  var isNum = function (x) { return typeof x === 'number' && isFinite(x); };
  hsf.AddNewPlaneEquation = function (a, b, c, d) {
    if (arguments.length !== 4 || !isNum(a) || !isNum(b) || !isNum(c) || !isNum(d)) mockProblem('AddNewPlaneEquation(a, b, c, d)');
    return obj({ __plane: true, __hs: true, Name: 'Plane', eq: [a, b, c, d] });
  };
  hsf.AddNewPointCoord = function (x, y, z) {
    if (arguments.length !== 3 || !isNum(x) || !isNum(y) || !isNum(z)) mockProblem('AddNewPointCoord(x, y, z)');
    return obj({ __point: true, __hs: true, Name: 'Point', xyz: [x, y, z] });
  };
  hsf.AddNewLinePtPt = function (r1, r2) {
    if (arguments.length !== 2 || !r1 || !r1.__ref || !r2 || !r2.__ref) mockProblem('AddNewLinePtPt(reference, reference)');
    var p1 = r1 && r1.target, p2 = r2 && r2.target;
    if (!p1 || !p1.__point || !p2 || !p2.__point) { mockProblem('AddNewLinePtPt: references to points expected'); return obj({ __hs: true, Name: 'Line' }); }
    var d = Math.sqrt(Math.pow(p1.xyz[0] - p2.xyz[0], 2) + Math.pow(p1.xyz[1] - p2.xyz[1], 2) + Math.pow(p1.xyz[2] - p2.xyz[2], 2));
    if (!(d > 1e-6)) mockProblem('AddNewLinePtPt: coincident points');
    return obj({ __line: true, __hs: true, Name: 'Line', a: p1.xyz, b: p2.xyz });
  };
  var part = obj({
    MainBody: bodyObj, ShapeFactory: sf, HybridShapeFactory: hsf, InWorkObject: null,
    OriginElements: obj({ PlaneXY: obj({}), PlaneYZ: obj({}), PlaneZX: obj({}) })
  });
  // Bodies: the main body plus the bodies a PowerCopy may create.
  var bodyList = [bodyObj];
  var bodies = obj({ Count: 1 });
  bodies.Item = function (i) { return bodyList[i - 1]; };
  bodies.__add = function (name) {
    var b = obj({ Name: name });
    b.Shapes = newShapes();
    b.Sketches = sketchesObj;
    bodyList.push(b);
    bodies.Count = bodyList.length;
    return b;
  };
  part.Bodies = bodies;
  part.GetCustomerFactory = function (n) {
    if (n !== 'InstanceFactory') { mockProblem('GetCustomerFactory(' + n + ')'); throw new Error('unknown factory'); }
    return newInstanceFactory(part);
  };
  part.FindObjectByName = function (n) { throw new Error('No object named ' + n); };
  part.CreateReferenceFromObject = function (o) { if (!o) mockProblem('CreateReferenceFromObject(null)'); return refOf(o); };
  part.UpdateObject = function (o) {
    if (o && o.__feat) {
      var k = o.__feat;
      if (k === 'pad' || k === 'shaft') MOCK.volume += 100;
      if (k === 'pocket' || k === 'groove' || k === 'hole') MOCK.volume -= 10;
    }
  };
  part.Update = function () { if (part.__applyDesignTable) part.__applyDesignTable(); };
  var params = newParams();
  params.CreateDimension = function (n, kind, v) {
    if (kind !== 'LENGTH' && kind !== 'ANGLE') mockProblem('bad dimension kind ' + kind);
    MOCK.params.push(n); return param(v);
  };
  params.CreateReal = function (n, v) { MOCK.params.push(n); return param(v); };
  part.Parameters = params;
  var rel = obj({ Count: 0 });
  var relList = [];
  rel.Item = function (i) { return relList[i - 1] || obj({ Name: 'r' }); };
  rel.__add = function (r) { relList.push(r); rel.Count = relList.length; };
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
  s.VisProperties.SetShow = function (v) { for (var k = 0; k < items.length; k++) if (items[k] && items[k].__point && v === 1) MOCK.sm.hidden++; };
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
  d.Activate = function () {};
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

// Texts collection of a drawing view (Add, Count, Item); items carry Name, Text and position.
function newTexts(list) {
  var texts = obj({ Count: list.length });
  texts.Item = function (i) { if (i < 1 || i > list.length) throw new Error('Texts.Item(' + i + ')'); return list[i - 1]; };
  texts.Add = function (t, x, y) {
    if (arguments.length !== 3 || typeof t !== 'string' || typeof x !== 'number' || typeof y !== 'number') mockProblem('Texts.Add(text, x, y)');
    MOCK.texts++;
    var tx = obj({ Text: t, Name: 'Text.' + (list.length + 1), x: x, y: y });
    tx.SetFontSize = function (a, b, c) { if (arguments.length !== 3) mockProblem('SetFontSize expects 3 args'); };
    var lds = obj({});
    lds.Add = function (x2, y2) { if (arguments.length !== 2) mockProblem('Leaders.Add expects 2 args'); MOCK.leaders++; return obj({}); };
    tx.Leaders = lds;
    list.push(tx);
    texts.Count = list.length;
    return tx;
  };
  return texts;
}

function newDrawingView(name) {
  var v = obj({ Name: name, Scale: 1, xAxisData: 0, yAxisData: 0, X: 0, Y: 0 });
  var gb = obj({ Document: null, defined: false, HiddenLineMode: -1, FilletRepresentation: -1, kind: '' });
  MOCK.gbs.push(gb);
  gb.DefineFrontView = function () { checkPlaneVectors('DefineFrontView', arguments); if (!gb.Document) mockProblem('view ' + name + ' without 3D document'); gb.defined = true; gb.kind = 'front'; };
  gb.DefineIsometricView = function () { checkPlaneVectors('DefineIsometricView', arguments); if (!gb.Document) mockProblem('view ' + name + ' without 3D document'); gb.defined = true; gb.kind = 'iso'; };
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
    gb.kind = 'section';
  };
  gb.DefineCircularDetailView = function (cx, cy, r, parent) {
    if (arguments.length !== 4 || typeof cx !== 'number' || typeof cy !== 'number') mockProblem('DefineCircularDetailView(x, y, r, parent)');
    if (!(r > 0)) mockProblem('DefineCircularDetailView radius <= 0');
    if (!parent || !parent.defined) mockProblem('DefineCircularDetailView without a defined parent view');
    if (!gb.Document) mockProblem('detail view ' + name + ' without 3D document');
    MOCK.details++;
    gb.defined = true;
    gb.kind = 'detail';
  };
  gb.Update = function () {
    if (!gb.defined) mockProblem('Update of undefined view ' + name);
    // CatHiddenLineMode 0/1 and CatFilletRepresentation 0..4 are set on every generative view.
    if (gb.HiddenLineMode !== 0 && gb.HiddenLineMode !== 1) mockProblem('view ' + name + ': HiddenLineMode not set (' + gb.HiddenLineMode + ')');
    if (gb.FilletRepresentation < 0 || gb.FilletRepresentation > 4) mockProblem('view ' + name + ': FilletRepresentation ' + gb.FilletRepresentation);
  };
  v.GenerativeBehavior = gb;
  v.GenerativeLinks = obj({});
  v.GenerativeLinks.CopyLinksTo = function () {};
  v.Activate = function () {};
  v.__texts = [];
  v.Texts = newTexts(v.__texts);
  var f2 = obj({});
  f2.CreateLine = function (a, b, c, d) { if (arguments.length !== 4) mockProblem('Factory2D.CreateLine expects 4 args'); MOCK.lines2d++; return obj({}); };
  f2.CreatePoint = function (x, y) { if (arguments.length !== 2 || typeof x !== 'number' || typeof y !== 'number') mockProblem('Factory2D.CreatePoint(x, y)'); return obj({ __pt: true, x: x, y: y }); };
  f2.CreateClosedCircle = function (x, y, r) { if (arguments.length !== 3 || !(r > 0)) mockProblem('Factory2D.CreateClosedCircle(x, y, r)'); return obj({ __circle: true, x: x, y: y, r: r }); };
  v.Factory2D = f2;
  // DrawingDimensions.Add(CatDimType, geometry array, selection points array, CatDimLineRep).
  var dims = obj({ Count: 0 });
  var newDim = function () {
    MOCK.dims++;
    dims.Count++;
    var d = obj({});
    d.MoveValue = function (x, y, sub, beh) {
      if (arguments.length !== 4 || typeof x !== 'number' || typeof y !== 'number') mockProblem('MoveValue(x, y, subPart, angleBehavior)');
      if (sub < -1 || sub > 7) mockProblem('MoveValue subPart ' + sub);
      MOCK.dimMoves++;
    };
    var val = obj({});
    val.SetPSText = function (i, pre, suf) { if (arguments.length !== 3 || (i !== 1 && i !== 2)) mockProblem('SetPSText(index, prefix, suffix)'); MOCK.dimPrefixes++; };
    d.GetValue = function () { return val; };
    return d;
  };
  dims.Add = function (type, geoms, pts, rep) {
    var g = toArr(geoms), p = toArr(pts);
    if (arguments.length !== 4) mockProblem('Dimensions.Add expects 4 args');
    if (typeof type !== 'number' || type < 0 || type > 20) mockProblem('Dimensions.Add type ' + type);
    if (typeof rep !== 'number' || rep < 0 || rep > 7) mockProblem('Dimensions.Add line representation ' + rep);
    if (!g || !p) { mockProblem('Dimensions.Add arrays'); return null; }
    for (var k = 0; k < g.length; k++) if (!g[k] || !(g[k].__pt || g[k].__circle)) mockProblem('Dimensions.Add geometry ' + k);
    if (type === 0 && (g.length !== 2 || p.length !== 4)) mockProblem('distance between two points: 2 elements, 4 coordinates');
    if (type === 5 && (g.length !== 1 || p.length !== 2 || !g[0].__circle)) mockProblem('radius: 1 circle, 2 coordinates');
    MOCK.dimTypes.push(type + '/' + rep);
    return newDim();
  };
  dims.Add2 = function () { mockProblem('Dimensions.Add2 should not be needed'); return newDim(); };
  v.Dimensions = dims;
  var tables = obj({ Count: 0 });
  var tlist = [];
  tables.Add = function (x, y, r, c, rh, cw) {
    if (arguments.length !== 6) mockProblem('Tables.Add expects 6 args');
    MOCK.tables++;
    var t = newTable(r, c, []);
    tlist.push(t);
    tables.Count = tlist.length;
    return t;
  };
  tables.Item = function (i) { if (i < 1 || i > tlist.length) throw new Error('Tables.Item(' + i + ')'); return tlist[i - 1]; };
  v.__tables = tlist;
  v.Tables = tables;
  var clist = [];
  v.__components = clist;
  v.Components = obj({ Count: 0 });
  v.Components.Item = function (i) { if (i < 1 || i > clist.length) throw new Error('Components.Item(' + i + ')'); return clist[i - 1]; };
  return v;
}

function newTable(r, c, cells) {
  var t = obj({ NumberOfRows: r, NumberOfColumns: c, x: 0, y: 0, __index: 0 });
  t.SetCellString = function (rr, cc, s) {
    if (arguments.length !== 3 || rr < 1 || cc < 1 || rr > r || cc > c) mockProblem('SetCellString(' + rr + ',' + cc + ')');
    cells[(rr - 1) * c + (cc - 1)] = s;
    if (t.__index) MOCK.tplWrites.push('c:' + t.__index + ':' + rr + ':' + cc + '=' + s);
  };
  t.GetCellString = function (rr, cc) {
    if (arguments.length !== 2 || rr < 1 || cc < 1 || rr > r || cc > c) mockProblem('GetCellString(' + rr + ',' + cc + ')');
    return cells[(rr - 1) * c + (cc - 1)] || '';
  };
  t.SetColumnSize = function (cc, w) { if (arguments.length !== 2) mockProblem('SetColumnSize'); };
  return t;
}

// A title block text whose changes are reported (JScript has no setters: MockReport compares Text with the original).
function tplText(name, text, x, y, tag) {
  var t = obj({ Name: name, Text: text, x: x, y: y, __text: text, __tag: tag });
  MOCK.watch.push(t);
  return t;
}

// Background of a drawing start model: free texts (labels and values), a 3x4 table and a ditto (2D component)
// whose ORGANIZATION text is modifiable in the instance.
function fillTemplateBackground(bg) {
  var L = bg.__texts;
  L.push(tplText('Text.1', 'TITULO', 225, 46, 't'));
  L.push(tplText('TITLE', 'XXX', 225, 38, 't'));
  L.push(tplText('Text.3', 'ESCALA', 300, 20, 't'));
  L.push(tplText('Text.4', '-', 300, 14, 't'));
  L.push(tplText('Text.5', 'Fecha:', 330, 20, 't'));
  bg.Texts.Count = L.length;
  var t = newTable(3, 4, ['DIBUJADO', '', 'MATERIAL', '', 'Nº DE PLANO', '', 'FORMATO', '', 'HOJA', '', 'REV.', 'A']);
  t.__index = 1;
  bg.__tables.push(t);
  bg.Tables.Count = 1;
  var ref = newDrawingView('Cajetin');
  MOCK.gbs.pop();
  ref.__texts.push(tplText('ORGANIZATION', 'EMPRESA', 5, 5, 'r'));
  ref.Texts.Count = 1;
  var comp = obj({ Name: 'Cajetin.1', x: 220, y: 10, CompRef: ref });
  var mod = tplText('ORGANIZATION', 'EMPRESA', 5, 5, 'm');
  comp.GetModifiableObjectsCount = function () { return 1; };
  comp.GetModifiableObject = function (k) { if (k === 1 || k === 'ORGANIZATION') return mod; throw new Error('GetModifiableObject(' + k + ')'); };
  bg.__components.push(comp);
  bg.Components.Count = 1;
}

function newDrawing(templatePath) {
  docCount++;
  var d = obj({ Name: 'Drawing' + docCount });
  d.Selection = newSelection();
  d.Close = function () { MOCK.closed++; };
  var sheet = obj({ PaperSize: 2, w: 1189, h: 841, Name: 'Hoja.1' });
  sheet.SetPaperWidth = function (w) { if (sheet.PaperSize !== 13) mockProblem('SetPaperWidth without user paper size'); sheet.w = w; };
  sheet.SetPaperHeight = function (h) { if (sheet.PaperSize !== 13) mockProblem('SetPaperHeight without user paper size'); sheet.h = h; };
  sheet.GetPaperWidth = function () { return sheet.w; };
  sheet.GetPaperHeight = function () { return sheet.h; };
  sheet.GenerateDimensions = function () { MOCK.genDims++; };
  sheet.Update = function () {};
  var list = [newDrawingView('Main View'), newDrawingView('Background View')];
  // The two views of a new sheet are not generative: their behaviour is not checked.
  MOCK.gbs.splice(MOCK.gbs.length - 2, 2);
  if (templatePath) {
    sheet.w = 420;
    sheet.h = 297;
    fillTemplateBackground(list[1]);
  }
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
  docs.NewFrom = function (path) {
    if (typeof path === 'string' && /\.catpart$/i.test(path)) {
      // Part start model: an ASD one (MockAsdStart) brings its sets, thickness table and sheet metal parameters.
      var pd = newDocument('Part');
      if (MOCK.asd) makeAsdPart(pd.Part);
      return pd;
    }
    if (typeof path !== 'string' || !/\.catdrawing$/i.test(path)) mockProblem('Documents.NewFrom(' + path + ')');
    return newDrawing(path);
  };
  // Opening the CATPart of the PowerCopies (InstanceFactory retry).
  docs.Open = function (path) {
    if (typeof path !== 'string' || !/\.catpart$/i.test(path)) mockProblem('Documents.Open(' + path + ')');
    MOCK.sm.opened++;
    var od = obj({ Name: 'PowerCopies.CATPart' });
    od.Close = function () { MOCK.sm.calls.push('Close'); };
    return od;
  };
  app.Documents = docs;
  app.FileSystem = obj({});
  app.FileSystem.FileExists = function (p) { return !pcFlag('noFile'); };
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

// Hidden line mode / fillet representation per generative view kind: "front:1/1 iso:0/1 section:0/1".
function mockHlr() {
  var out = [];
  for (var i = 0; i < MOCK.gbs.length; i++) if (MOCK.gbs[i].kind) out.push(MOCK.gbs[i].kind + ':' + MOCK.gbs[i].HiddenLineMode + '/' + MOCK.gbs[i].FilletRepresentation);
  return out.join(' ');
}

// Title block texts whose value changed (t = free text, r = ditto reference, m = modifiable ditto text) and cells.
function mockTplWrites() {
  var out = [];
  for (var i = 0; i < MOCK.watch.length; i++) {
    var t = MOCK.watch[i];
    if (t.Text !== t.__text) out.push(t.__tag + ':' + t.Name + '=' + t.Text);
  }
  return out.concat(MOCK.tplWrites);
}

// Sheet metal: names of the elements of the Imported_Elements sets and of the bodies of the parts created.
function mockSheetMetal() {
  var imported = [], bodies = [];
  for (var d = 0; d < MOCK.docs.length; d++) {
    var p = MOCK.docs[d].Part;
    if (!p || !p.HybridBodies) continue;
    for (var i = 1; i <= p.HybridBodies.Count; i++) {
      var hb = p.HybridBodies.Item(i);
      if (hb.Name !== 'Imported_Elements') continue;
      for (var k = 1; k <= hb.HybridShapes.Count; k++) imported.push(hb.HybridShapes.Item(k).Name);
    }
    for (var b = 2; b <= p.Bodies.Count; b++) bodies.push(p.Bodies.Item(b).Name);
  }
  var q = function (a) { return '"' + a.join('|').replace(/\\/g, '/').replace(/"/g, "'") + '"'; };
  return '{"calls":' + q(MOCK.sm.calls) + ',"puts":' + q(MOCK.sm.puts) + ',"values":' + q(MOCK.sm.values) + ',"imported":' + q(imported) +
    ',"bodies":' + q(bodies) + ',"instances":' + MOCK.sm.instances + ',"conf":' + MOCK.sm.conf + ',"thickness":' + MOCK.sm.thickness +
    ',"hidden":' + MOCK.sm.hidden + ',"opened":' + MOCK.sm.opened + '}';
}

function MockReport() {
  WScript.StdOut.WriteLine('@@MOCK@@' + '{"sketches":' + MOCK.sketches + ',"features":' + MOCK.features.length + ',"sm":' + mockSheetMetal() +
    ',"formulas":' + MOCK.formulas.length + ',"params":' + MOCK.params.length + ',"saved":' + MOCK.saved.length +
    ',"positions":' + MOCK.positions.length + ',"sets":' + MOCK.sets + ',"strings":' + MOCK.strings.length +
    ',"views":' + MOCK.views.length + ',"texts":' + MOCK.texts + ',"leaders":' + MOCK.leaders + ',"lines2d":' + MOCK.lines2d +
    ',"tables":' + MOCK.tables + ',"genDims":' + MOCK.genDims + ',"annotations":' + MOCK.annotations + ',"ftaDims":' + MOCK.ftaDims + ',"sections":' + MOCK.sections + ',"details":' + MOCK.details + ',"ftaTexts":' + MOCK.ftaTexts +
    ',"deleted":' + MOCK.deleted + ',"docsAdded":' + MOCK.docsAdded + ',"setsAdded":' + MOCK.setsAdded +
    ',"planesIn":' + (function () { var a = []; for (var k in MOCK.planesIn) a.push('"' + k + '":' + MOCK.planesIn[k]); return '{' + a.join(',') + '}'; })() +
    ',"dims":' + MOCK.dims + ',"dimMoves":' + MOCK.dimMoves + ',"dimPrefixes":' + MOCK.dimPrefixes + ',"closed":' + MOCK.closed +
    ',"hlr":"' + mockHlr() + '","dimTypes":"' + MOCK.dimTypes.join(' ') + '","tplWrites":"' + mockTplWrites().join('|').replace(/\\/g, '/').replace(/"/g, "'") + '"' +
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
