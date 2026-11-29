// BELLFORGE — physics.js
// A small hand-written 2D rigid-body engine: sweep-and-prune broadphase,
// circle/circle, circle/polygon and polygon/polygon (SAT + clipping)
// narrowphase, sequential-impulse solving with friction, restitution,
// warm starting, Baumgarte correction, point-to-point joints and sleep.
// Fixed timestep, deterministic: body ids are monotonic, contact pairs
// are sorted, and every random choice comes from a seeded PRNG.
(function () {
  'use strict';

  var M = window.Bellforge.Math;
  var MAT = window.Bellforge.Materials;
  var C = MAT.CONSTANTS;

  var _nextBodyId = 1;
  var _nextJointId = 1;

  // ---------------- Body ----------------
  function makeBody(opts) {
    var entry = MAT.byId(opts.entryId);
    var body = {
      id: _nextBodyId++,
      entryId: opts.entryId,
      shape: opts.shape || entry.shape, // 'circle' | 'box' | 'poly' (shard)
      pos: { x: opts.x || 0, y: opts.y || 0 },
      angle: opts.angle || 0,
      vel: { x: 0, y: 0 },
      angVel: 0,
      radius: opts.radius || entry.radius || 0,
      w: opts.w || (entry.size ? entry.size[0] : 0),
      h: opts.h || (entry.size ? entry.size[1] : 0),
      verts: opts.verts || null,    // local verts for 'poly' shards
      isStatic: !!opts.isStatic || !!entry.isStatic,
      restitution: entry.restitution,
      frictionS: entry.frictionStatic,
      frictionD: entry.frictionDynamic,
      sound: entry.sound,
      shatter: !!entry.shatter,
      motor: !!entry.motor,
      motorSpeed: entry.motorSpeed || 0,
      motorDir: 1,
      asleep: false,
      sleepTime: 0,
      // world-space geometry, refreshed each substep
      worldVerts: null,
      worldNormals: null,
      aabb: null,
      // per-body scratch used by the solver
      _contacts: 0
    };
    if (body.shape === 'box' && !opts.verts) {
      var hw = body.w / 2, hh = body.h / 2;
      body.verts = [
        { x: -hw, y: -hh }, { x: hw, y: -hh },
        { x: hw, y: hh }, { x: -hw, y: hh }
      ];
    }
    var mass, inertia;
    if (body.isStatic) {
      mass = 0; inertia = 0;
    } else if (body.shape === 'circle') {
      mass = MAT.bodyMass(entry, body.radius, 0, 0);
      inertia = MAT.bodyInertia(entry, mass, body.radius, 0, 0);
    } else {
      // Catalogue boxes use their design mass (slab 3.2); custom
      // polygons (porcelain shards, shape 'poly') use density * area.
      if (entry.massBase && body.shape === 'box') {
        mass = entry.massBase;
      } else {
        var area = body.verts ? MAT.polygonArea(body.verts) : body.w * body.h;
        var k = 4.0 / (Math.PI * 18 * 18);
        mass = Math.max(0.1, entry.density * area * k);
      }
      inertia = (mass * (body.w * body.w + body.h * body.h)) / 12;
    }
    body.mass = mass;
    body.invMass = mass > 0 ? 1 / mass : 0;
    body.inertia = inertia;
    body.invInertia = inertia > 0 ? 1 / inertia : 0;
    updateWorldGeometry(body);
    return body;
  }

  function updateWorldGeometry(body) {
    if (body.shape === 'circle') {
      var r = body.radius;
      body.aabb = {
        minX: body.pos.x - r, minY: body.pos.y - r,
        maxX: body.pos.x + r, maxY: body.pos.y + r
      };
      body.worldVerts = null;
      body.worldNormals = null;
      return;
    }
    var c = Math.cos(body.angle), s = Math.sin(body.angle);
    var verts = body.verts, n = verts.length;
    var wv = [], wn = [];
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (var i = 0; i < n; i++) {
      var v = verts[i];
      var wx = body.pos.x + v.x * c - v.y * s;
      var wy = body.pos.y + v.x * s + v.y * c;
      wv.push({ x: wx, y: wy });
      if (wx < minX) minX = wx;
      if (wy < minY) minY = wy;
      if (wx > maxX) maxX = wx;
      if (wy > maxY) maxY = wy;
    }
    // outward face normals (verts are CCW in local space)
    for (var j = 0; j < n; j++) {
      var a = wv[j], b = wv[(j + 1) % n];
      var ex = b.x - a.x, ey = b.y - a.y;
      var len = Math.sqrt(ex * ex + ey * ey) || 1;
      wn.push({ x: ey / len, y: -ex / len });
    }
    body.worldVerts = wv;
    body.worldNormals = wn;
    body.aabb = { minX: minX, minY: minY, maxX: maxX, maxY: maxY };
  }

  // ---------------- Joint (point-to-point pin) ----------------
  // bodyB null => pinned to the world at anchorB.
  function makeJoint(bodyA, anchorA, bodyB, anchorB) {
    return {
      id: _nextJointId++,
      bodyA: bodyA,
      anchorA: { x: anchorA.x, y: anchorA.y }, // local to A
      bodyB: bodyB || null,
      anchorB: bodyB ? { x: anchorB.x, y: anchorB.y } : { x: anchorB.x, y: anchorB.y },
      // accumulated impulse for warm starting
      impX: 0, impY: 0
    };
  }

  function jointWorldAnchor(joint, which) {
    var body = which === 'A' ? joint.bodyA : joint.bodyB;
    var local = which === 'A' ? joint.anchorA : joint.anchorB;
    if (!body) return { x: local.x, y: local.y };
    var c = Math.cos(body.angle), s = Math.sin(body.angle);
    return {
      x: body.pos.x + local.x * c - local.y * s,
      y: body.pos.y + local.x * s + local.y * c
    };
  }

  // ---------------- World ----------------
  function createWorld(opts) {
    opts = opts || {};
    var world = {
      bodies: [],
      joints: [],
      gravity: { x: 0, y: C.GRAVITY_PX },
      gravityScale: 1,
      width: opts.width || 960,
      height: opts.height || 640,
      boundsMargin: 12,
      rng: M.mulberry32(opts.seed || 0xB311F026),
      warmCache: {},      // "minId:maxId:feature" -> {jn, jt}
      contacts: [],       // contacts of the last substep
      events: [],         // collision events of the last step (audio/vfx)
      shatterQueue: [],   // bodies that broke this step
      stepCount: 0,
      onShatter: null,    // callback(body) set by main.js
      onCollide: null     // callback(event) set by main.js
    };
    addBounds(world);
    return world;
  }

  function addBounds(world) {
    // Four thick static walls aligned to the drafting frame.
    var m = world.boundsMargin, w = world.width, h = world.height, t = 200;
    var walls = [
      { x: w / 2, y: -t / 2 + m, w: w + 2 * t, h: t },          // top
      { x: w / 2, y: h + t / 2 - m, w: w + 2 * t, h: t },      // bottom
      { x: -t / 2 + m, y: h / 2, w: t, h: h + 2 * t },         // left
      { x: w + t / 2 - m, y: h / 2, w: t, h: h + 2 * t }       // right
    ];
    for (var i = 0; i < walls.length; i++) {
      var wall = walls[i];
      var b = makeBody({
        entryId: 'beam', x: wall.x, y: wall.y, w: wall.w, h: wall.h, isStatic: true
      });
      b.isWall = true;
      b.sound = 'wood';
      world.bodies.push(b);
    }
  }

  function addBody(world, body) {
    if (world.bodies.length >= C.MAX_BODIES) return null;
    world.bodies.push(body);
    return body;
  }

  function removeBody(world, body) {
    var i = world.bodies.indexOf(body);
    if (i >= 0) world.bodies.splice(i, 1);
    // drop joints attached to it
    for (var j = world.joints.length - 1; j >= 0; j--) {
      var jt = world.joints[j];
      if (jt.bodyA === body || jt.bodyB === body) world.joints.splice(j, 1);
    }
    // wake neighbours
    for (var k = 0; k < world.bodies.length; k++) {
      var other = world.bodies[k];
      if (!other.isStatic && other.asleep &&
          M.dist(other.pos, body.pos) < 120) wake(other);
    }
  }

  function wake(body) {
    body.asleep = false;
    body.sleepTime = 0;
  }

  function applyImpulse(body, impulse, point) {
    // A sleeping body counts as infinitely heavy until something wakes
    // it (see the impact wake-up in the broadphase); impulses to it are
    // dropped instead of being stored as a phantom velocity.
    if (body.isStatic || body.asleep || body.invMass === 0) return;
    body.vel.x += impulse.x * body.invMass;
    body.vel.y += impulse.y * body.invMass;
    var r = { x: point.x - body.pos.x, y: point.y - body.pos.y };
    body.angVel += body.invInertia * M.cross(r, impulse);
  }

  // Effective inverse mass/inertia: sleeping bodies act as static
  // supports in the solver until woken.
  function effInvMass(b) { return (b.isStatic || b.asleep) ? 0 : b.invMass; }
  function effInvInertia(b) { return (b.isStatic || b.asleep) ? 0 : b.invInertia; }

  function pointVelocity(body, point) {
    var r = { x: point.x - body.pos.x, y: point.y - body.pos.y };
    var rot = M.crossScalarVec(body.angVel, r);
    return { x: body.vel.x + rot.x, y: body.vel.y + rot.y };
  }

  // ---------------- Narrowphase ----------------
  function collideCircleCircle(a, b) {
    var dx = b.pos.x - a.pos.x, dy = b.pos.y - a.pos.y;
    var rs = a.radius + b.radius;
    var d2 = dx * dx + dy * dy;
    if (d2 >= rs * rs) return null;
    var d = Math.sqrt(d2) || 1e-6;
    var n = { x: dx / d, y: dy / d };
    var point = { x: a.pos.x + n.x * a.radius, y: a.pos.y + n.y * a.radius };
    return {
      a: a, b: b, normal: n,
      points: [{ point: point, penetration: rs - d, featureId: 0 }]
    };
  }

  function collideCirclePolygon(circle, poly) {
    var verts = poly.worldVerts, normals = poly.worldNormals;
    var bestSep = -Infinity, bestEdge = -1;
    for (var i = 0; i < verts.length; i++) {
      var sep = (circle.pos.x - verts[i].x) * normals[i].x +
                (circle.pos.y - verts[i].y) * normals[i].y;
      if (sep > circle.radius) return null;
      if (sep > bestSep) { bestSep = sep; bestEdge = i; }
    }
    if (bestSep <= 0) {
      // Centre inside: push out along the shallowest face.
      // Normal points from the polygon (a) to the circle (b).
      var n = normals[bestEdge];
      var pen = circle.radius - bestSep;
      var pt = {
        x: circle.pos.x - n.x * circle.radius,
        y: circle.pos.y - n.y * circle.radius
      };
      return {
        a: poly, b: circle,
        normal: { x: n.x, y: n.y },
        points: [{ point: pt, penetration: pen, featureId: bestEdge }]
      };
    }
    var v1 = verts[bestEdge], v2 = verts[(bestEdge + 1) % verts.length];
    var ex = v2.x - v1.x, ey = v2.y - v1.y;
    var edgeLenSq = ex * ex + ey * ey || 1;
    var t = M.clamp(
      ((circle.pos.x - v1.x) * ex + (circle.pos.y - v1.y) * ey) / edgeLenSq, 0, 1);
    var closest = { x: v1.x + ex * t, y: v1.y + ey * t };
    var dx = circle.pos.x - closest.x, dy = circle.pos.y - closest.y;
    var d2 = dx * dx + dy * dy;
    if (d2 >= circle.radius * circle.radius) return null;
    var d = Math.sqrt(d2) || 1e-6;
    // diff runs from the polygon toward the circle: that is a -> b.
    return {
      a: poly, b: circle,
      normal: { x: dx / d, y: dy / d },
      points: [{ point: closest, penetration: circle.radius - d, featureId: bestEdge }]
    };
  }

  // SAT + Sutherland-Hodgman clipping for polygon vs polygon.
  function collidePolyPoly(a, b) {
    var best = findMinAxis(a, b);
    var best2 = findMinAxis(b, a);
    if (!best || !best2) return null;
    var ref, inc, flip;
    if (best.penetration <= best2.penetration) {
      ref = a; inc = b; flip = false;
    } else {
      ref = b; inc = a; flip = true;
    }
    var refFace = flip ? best2 : best;
    var refVerts = ref.worldVerts, refNormals = ref.worldNormals;
    var fi = refFace.faceIndex;
    var rv1 = refVerts[fi], rv2 = refVerts[(fi + 1) % refVerts.length];
    var refNormal = refNormals[fi];
    // Incident face: the face of `inc` most anti-parallel to refNormal.
    var incVerts = inc.worldVerts, incNormals = inc.worldNormals;
    var minDot = Infinity, incFace = -1;
    for (var i = 0; i < incNormals.length; i++) {
      var d = incNormals[i].x * refNormal.x + incNormals[i].y * refNormal.y;
      if (d < minDot) { minDot = d; incFace = i; }
    }
    var iv1 = incVerts[incFace], iv2 = incVerts[(incFace + 1) % incVerts.length];
    var edge = clipSegment([iv1, iv2], refNormal, -dot2(refNormal, rv1), rv1, rv2);
    if (!edge || edge.length === 0) return null;
    var tangent = { x: -refNormal.y, y: refNormal.x };
    var points = [];
    for (var k = 0; k < edge.length; k++) {
      var p = edge[k];
      var sep = (p.x - rv1.x) * refNormal.x + (p.y - rv1.y) * refNormal.y;
      if (sep <= 0.5) {
        points.push({
          point: { x: p.x, y: p.y },
          penetration: -sep,
          featureId: fi * 10 + k
        });
      }
    }
    if (points.length === 0) return null;
    // Sort the clipped points so the warm-start feature ids are stable:
    // the clip order can flip between substeps, which used to apply the
    // cached impulse at the wrong end of the edge and rock tall stacks.
    points.sort(function (p, q) {
      return (p.point.x - q.point.x) || (p.point.y - q.point.y);
    });
    for (var s = 0; s < points.length; s++) points[s].featureId = fi * 10 + s;
    var normal = flip
      ? { x: -refNormal.x, y: -refNormal.y }
      : { x: refNormal.x, y: refNormal.y };
    return { a: a, b: b, normal: normal, points: points.slice(0, 2) };
  }

  function dot2(a, b) { return a.x * b.x + a.y * b.y; }

  function findMinAxis(a, b) {
    var bestPen = Infinity, bestFace = -1;
    var vertsA = a.worldVerts, normalsA = a.worldNormals, vertsB = b.worldVerts;
    for (var i = 0; i < vertsA.length; i++) {
      var n = normalsA[i];
      var minSep = Infinity;
      for (var j = 0; j < vertsB.length; j++) {
        var sep = (vertsB[j].x - vertsA[i].x) * n.x +
                  (vertsB[j].y - vertsA[i].y) * n.y;
        if (sep < minSep) minSep = sep;
      }
      if (minSep > 0) return null; // separating axis found
      var pen = -minSep;
      if (pen < bestPen) { bestPen = pen; bestFace = i; }
    }
    return { penetration: bestPen, faceIndex: bestFace };
  }

  // Clip a 2-point segment against the half-planes of the reference face.
  function clipSegment(seg, refNormal, refOffset, rv1, rv2) {
    var tangent = { x: -refNormal.y, y: refNormal.x };
    var out = seg.slice();
    // keep points with dot(tangent, p - rv1) >= 0  (inside first side plane)
    out = clipAgainstPlane(out, tangent, dot2(tangent, rv1), true);
    // keep points with dot(tangent, p - rv2) <= 0  (inside second side plane)
    out = clipAgainstPlane(out, tangent, dot2(tangent, rv2), false);
    return out;
  }

  // Clip an open segment (not a closed polygon) against one half-plane.
  // Returns the surviving endpoints, in order, at most two points.
  function clipAgainstPlane(points, axis, offset, keepAbove) {
    if (points.length === 0) return [];
    var out = [];
    function inside(p) {
      var d = dot2(axis, p) - offset;
      return keepAbove ? d >= -1e-6 : d <= 1e-6;
    }
    for (var i = 0; i < points.length - 1; i++) {
      var p = points[i];
      var q = points[i + 1];
      var pIn = inside(p), qIn = inside(q);
      if (pIn) out.push(p);
      if (pIn !== qIn) {
        var dp = dot2(axis, p) - offset;
        var dq = dot2(axis, q) - offset;
        var t = dp / (dp - dq);
        out.push({
          x: p.x + (q.x - p.x) * t,
          y: p.y + (q.y - p.y) * t
        });
      }
    }
    var last = points[points.length - 1];
    if (inside(last)) out.push(last);
    return out;
  }

  function collide(a, b) {
    var ca = a.shape === 'circle', cb = b.shape === 'circle';
    if (ca && cb) return collideCircleCircle(a, b);
    if (ca && !cb) {
      var r = collideCirclePolygon(a, b);
      if (r) { // swap back to (a=circle, b=poly) and flip the normal with it
        var tmp = r.a; r.a = r.b; r.b = tmp;
        r.normal = { x: -r.normal.x, y: -r.normal.y };
      }
      return r;
    }
    if (!ca && cb) return collideCirclePolygon(b, a);
    return collidePolyPoly(a, b);
  }

  // ---------------- Solver ----------------
  // Target normal velocity for one substep, computed ONCE from the
  // pre-solve closing speed. Recomputing it inside the iteration loop
  // would let a later call see the already-separated velocity and pull
  // the accumulated impulse back down to the Baumgarte bias alone.
  function prepareContact(contact, dt) {
    var a = contact.a, b = contact.b;
    var e = Math.sqrt(a.restitution * b.restitution);
    var n = contact.normal;
    for (var p = 0; p < contact.points.length; p++) {
      var cp = contact.points[p];
      var va = pointVelocity(a, cp.point);
      var vb = pointVelocity(b, cp.point);
      var vn = (vb.x - va.x) * n.x + (vb.y - va.y) * n.y;
      var closing = -vn;
      // Velocity bias: restitution from the pre-solve closing speed plus
      // a Baumgarte term that pushes penetrating pairs apart. (Earlier
      // tried split-impulse with bias removed: the stack sank 15 px,
      // because the projection pass alone cannot hold penetration down.)
      var bias = (C.BAUMGARTE_BETA / dt) *
        Math.max(cp.penetration - C.POSITION_SLOP, 0);
      cp.targetVn = bias + (closing > C.RESTITUTION_SLOP ? e * closing : 0);
      // Impact speed of this substep, before solving. A resting contact
      // reads ~one substep of gravity here; a fresh hit reads the true
      // closing speed. Used for the porcelain severity metric below.
      cp.impactSpeed = Math.max(0, closing);
      cp.accJn = cp.accJn || 0;
      cp.accJt = cp.accJt || 0;
    }
  }

  // One sequential-impulse iteration for a contact (normal + friction).
  // The caller runs VELOCITY_ITERATIONS of these per substep.
  function solveContact(contact, dt) {
    var a = contact.a, b = contact.b;
    var muS = Math.sqrt(a.frictionS * b.frictionS);
    var muD = Math.sqrt(a.frictionD * b.frictionD);
    var n = contact.normal;
    var t = { x: -n.y, y: n.x };
    for (var p = 0; p < contact.points.length; p++) {
      var cp = contact.points[p];
      var ra = { x: cp.point.x - a.pos.x, y: cp.point.y - a.pos.y };
      var rb = { x: cp.point.x - b.pos.x, y: cp.point.y - b.pos.y };
      var va = pointVelocity(a, cp.point);
      var vb = pointVelocity(b, cp.point);
      var rvx = vb.x - va.x, rvy = vb.y - va.y;
      var vn = rvx * n.x + rvy * n.y;
      var vt = rvx * t.x + rvy * t.y;
      var rnA = M.cross(ra, n), rnB = M.cross(rb, n);
      var rtA = M.cross(ra, t), rtB = M.cross(rb, t);
      var meffN = effInvMass(a) + effInvMass(b) +
        effInvInertia(a) * rnA * rnA + effInvInertia(b) * rnB * rnB;
      var meffT = effInvMass(a) + effInvMass(b) +
        effInvInertia(a) * rtA * rtA + effInvInertia(b) * rtB * rtB;
      if (meffN <= 0) continue;
      // Normal impulse driving vn toward the fixed per-substep target.
      var jn = (cp.targetVn - vn) / meffN;
      var oldJn = cp.accJn || 0;
      var newJn = Math.max(0, oldJn + jn);
      var dJn = newJn - oldJn;
      cp.accJn = newJn;
      var impN = { x: n.x * dJn, y: n.y * dJn };
      applyImpulse(a, { x: -impN.x, y: -impN.y }, cp.point);
      applyImpulse(b, impN, cp.point);
      // Coulomb friction, clamped by the accumulated normal impulse.
      if (meffT > 0) {
        var jt = -vt / meffT;
        var oldJt = cp.accJt || 0;
        var maxF = muS * newJn;
        var newJt = M.clamp(oldJt + jt, -maxF, maxF);
        if (Math.abs(oldJt + jt) > maxF) {
          // exceeded static cone: fall back to dynamic friction cap
          newJt = M.clamp(oldJt + jt, -muD * newJn, muD * newJn);
        }
        var dJt = newJt - oldJt;
        cp.accJt = newJt;
        var impT = { x: t.x * dJt, y: t.y * dJt };
        applyImpulse(a, { x: -impT.x, y: -impT.y }, cp.point);
        applyImpulse(b, impT, cp.point);
      }
      // Track the hardest hit for shatter + sound.
      if (newJn > (cp.maxJn || 0)) cp.maxJn = newJn;
    }
  }

  function solveJoint(joint, dt) {
    var a = joint.bodyA, b = joint.bodyB;
    var pa = jointWorldAnchor(joint, 'A');
    var pb = b ? jointWorldAnchor(joint, 'B') : joint.anchorB;
    var ra = { x: pa.x - a.pos.x, y: pa.y - a.pos.y };
    var rb = b ? { x: pb.x - b.pos.x, y: pb.y - b.pos.y } : { x: 0, y: 0 };
    var va = pointVelocity(a, pa);
    var vb = b ? pointVelocity(b, pb) : { x: 0, y: 0 };
    var rvx = vb.x - va.x, rvy = vb.y - va.y;
    // Positional error with Baumgarte bias.
    var cx = pb.x - pa.x, cy = pb.y - pa.y;
    var biasX = (C.BAUMGARTE_BETA / dt) * cx;
    var biasY = (C.BAUMGARTE_BETA / dt) * cy;
    // 2x2 effective mass matrix K (sleeping bodies act as static).
    var invMassSum = effInvMass(a) + (b ? effInvMass(b) : 0);
    var k11 = invMassSum + effInvInertia(a) * ra.y * ra.y + (b ? effInvInertia(b) * rb.y * rb.y : 0);
    var k12 = -effInvInertia(a) * ra.x * ra.y - (b ? effInvInertia(b) * rb.x * rb.y : 0);
    var k22 = invMassSum + effInvInertia(a) * ra.x * ra.x + (b ? effInvInertia(b) * rb.x * rb.x : 0);
    var det = k11 * k22 - k12 * k12;
    if (Math.abs(det) < 1e-9) return;
    var rhsX = -(rvx + biasX), rhsY = -(rvy + biasY);
    var lx = (k22 * rhsX - k12 * rhsY) / det;
    var ly = (-k12 * rhsX + k11 * rhsY) / det;
    var imp = { x: lx, y: ly };
    applyImpulse(a, { x: -imp.x, y: -imp.y }, pa);
    if (b) applyImpulse(b, imp, pb);
  }

  // ---------------- Step ----------------
  function step(world, dt) {
    var subDt = dt / C.SUBSTEPS;
    world.events = [];
    world.shatterQueue = [];
    for (var s = 0; s < C.SUBSTEPS; s++) {
      stepSub(world, subDt);
    }
    world.stepCount += 1;
  }

  function stepSub(world, dt) {
    var bodies = world.bodies;
    // 1. Integrate forces: gravity + motor drive + damping.
    for (var i = 0; i < bodies.length; i++) {
      var b = bodies[i];
      if (b.isStatic || b.asleep) continue;
      b.vel.x += world.gravity.x * world.gravityScale * dt;
      b.vel.y += world.gravity.y * world.gravityScale * dt;
      if (b.motor) {
        var target = b.motorSpeed * b.motorDir;
        b.angVel += (target - b.angVel) * Math.min(1, 10 * dt);
      }
      b.vel.x *= C.LINEAR_DAMPING;
      b.vel.y *= C.LINEAR_DAMPING;
      b.angVel *= C.ANGULAR_DAMPING;
      updateWorldGeometry(b);
    }
    // 2. Broadphase: sweep-and-prune on AABB minX (insertion sort keeps
    // the list nearly sorted between frames).
    var sorted = bodies.slice().sort(function (p, q) {
      return p.aabb.minX - q.aabb.minX;
    });
    var contacts = [];
    for (var j = 0; j < sorted.length; j++) {
      var a = sorted[j];
      for (var k = j + 1; k < sorted.length; k++) {
        var b2 = sorted[k];
        if (b2.aabb.minX > a.aabb.maxX) break;
        if (a.isStatic && b2.isStatic) continue;
        if (a.asleep && b2.asleep) continue;
        if (!M.aabbOverlap(a.aabb, b2.aabb)) continue;
        var contact = collide(a, b2);
        if (contact) {
          // Wake a sleeping partner only on a real impact. Waking on
          // every resting contact (e.g. the bottom beam touching the
          // static floor) re-wakes the whole stack each substep, so a
          // settled tower could never fall asleep.
          var relVx = b2.vel.x - a.vel.x, relVy = b2.vel.y - a.vel.y;
          var relSpeed = Math.sqrt(relVx * relVx + relVy * relVy);
          if (relSpeed > 30) {
            if (a.asleep) wake(a);
            if (b2.asleep) wake(b2);
          }
          for (var p = 0; p < contact.points.length; p++) {
            contact.points[p].accJn = 0;
            contact.points[p].accJt = 0;
            contact.points[p].maxJn = 0;
          }
          contacts.push(contact);
        }
      }
    }
    // 3. Warm start from the previous substep's cached impulses.
    for (var c = 0; c < contacts.length; c++) {
      var ct = contacts[c];
      for (var q = 0; q < ct.points.length; q++) {
        var cp = ct.points[q];
        var key = warmKey(ct.a, ct.b, cp.featureId);
        var cached = world.warmCache[key];
        if (!cached) continue;
        var imp = {
          x: ct.normal.x * cached.jn * C.WARM_START + (-ct.normal.y) * cached.jt * C.WARM_START,
          y: ct.normal.y * cached.jn * C.WARM_START + ct.normal.x * cached.jt * C.WARM_START
        };
        applyImpulse(ct.a, { x: -imp.x, y: -imp.y }, cp.point);
        applyImpulse(ct.b, imp, cp.point);
        cp.accJn = cached.jn * C.WARM_START;
        cp.accJt = cached.jt * C.WARM_START;
      }
    }
    // 4. Velocity iterations: joints first, then contacts.
    for (var ci0 = 0; ci0 < contacts.length; ci0++) {
      prepareContact(contacts[ci0], dt);
    }
    for (var it = 0; it < C.VELOCITY_ITERATIONS; it++) {
      for (var ji = 0; ji < world.joints.length; ji++) {
        solveJoint(world.joints[ji], dt);
      }
      for (var ci = 0; ci < contacts.length; ci++) {
        solveContact(contacts[ci], dt);
      }
    }
    // 5. Cache impulses for the next substep; record events + shatter.
    var nextCache = {};
    for (var ci2 = 0; ci2 < contacts.length; ci2++) {
      var ct2 = contacts[ci2];
      for (var q2 = 0; q2 < ct2.points.length; q2++) {
        var cp2 = ct2.points[q2];
        var key2 = warmKey(ct2.a, ct2.b, cp2.featureId);
        nextCache[key2] = { jn: cp2.accJn || 0, jt: cp2.accJt || 0 };
        var hit = cp2.maxJn || 0; // total normal impulse, mass * px/s
        // Porcelain severity is the PAIR impact impulse: reduced mass *
        // (1+e) * closing speed. The raw solver impulse grows when the
        // slab is floor-supported, which would make even a 2 px drop
        // "break" it; the pair impulse is what the design's 380
        // threshold and its 10 px light / 300 px heavy test describe
        // (bearing r18 vs slab: mu=1.78, e=0.235 -> 308 at 10 px,
        // 1686 at 300 px).
        var invSum = ct2.a.invMass + ct2.b.invMass;
        var mu = invSum > 0 ? 1 / invSum : 0;
        var ePair = Math.sqrt(ct2.a.restitution * ct2.b.restitution);
        var severity = mu * (1 + ePair) * (cp2.impactSpeed || 0);
        if (hit > 28) {
          world.events.push({
            a: ct2.a, b: ct2.b, impulse: hit, severity: severity,
            point: cp2.point, normal: ct2.normal
          });
        }
        // Shatter only counts when the slab is struck by a DYNAMIC body.
        // A slab resting on the floor is pushed into the floor by the
        // same hit; scoring that slab-floor contact (reduced mass = the
        // slab's own mass against an infinite floor) would break the
        // slab on any light tap, which is not the designed behaviour.
        var otherA = ct2.b, otherB = ct2.a;
        if (ct2.a.shatter && !ct2.a.isStatic && !otherA.isStatic &&
            severity > C.SHATTER_IMPULSE &&
            world.shatterQueue.indexOf(ct2.a) < 0) {
          world.shatterQueue.push(ct2.a);
        }
        if (ct2.b.shatter && !ct2.b.isStatic && !otherB.isStatic &&
            severity > C.SHATTER_IMPULSE &&
            world.shatterQueue.indexOf(ct2.b) < 0) {
          world.shatterQueue.push(ct2.b);
        }
      }
    }
    world.warmCache = nextCache;
    world.contacts = contacts;
    // 6. Integrate positions.
    for (var i2 = 0; i2 < bodies.length; i2++) {
      var bd = bodies[i2];
      if (bd.isStatic || bd.asleep) continue;
      bd.pos.x += bd.vel.x * dt;
      bd.pos.y += bd.vel.y * dt;
      bd.angle += bd.angVel * dt;
      updateWorldGeometry(bd);
    }
    // 6b. Linear position projection: push overlapping pairs apart so a
    // resting stack cannot slowly sink through its own slop. Baumgarte
    // alone leaves ~0.3 px of penetration per contact per substep, which
    // adds up to ~7 px over an 8-beam tower; projection holds every
    // contact near POSITION_SLOP instead.
    for (var pc = 0; pc < contacts.length; pc++) {
      var ctc = contacts[pc];
      var pa = ctc.a, pb = ctc.b;
      var invSum = pa.invMass + pb.invMass;
      if (invSum <= 0) continue;
      for (var pp = 0; pp < ctc.points.length; pp++) {
        var cpp = ctc.points[pp];
        var excess = cpp.penetration - C.POSITION_SLOP;
        if (excess <= 0) continue;
        // Split one face's correction across its points: two points on
        // the same face share one penetration, so each carries half.
        var corr = excess * 0.8 / ctc.points.length;
        var pushA = corr * (pa.invMass / invSum);
        var pushB = corr * (pb.invMass / invSum);
        pa.pos.x -= ctc.normal.x * pushA;
        pa.pos.y -= ctc.normal.y * pushA;
        pb.pos.x += ctc.normal.x * pushB;
        pb.pos.y += ctc.normal.y * pushB;
      }
      updateWorldGeometry(pa);
      updateWorldGeometry(pb);
    }
    // 7. Sleep check.
    for (var i3 = 0; i3 < bodies.length; i3++) {
      var bs = bodies[i3];
      if (bs.isStatic) continue;
      var speed = Math.sqrt(bs.vel.x * bs.vel.x + bs.vel.y * bs.vel.y);
      if (speed < C.SLEEP_LINEAR && Math.abs(bs.angVel) < C.SLEEP_ANGULAR) {
        bs.sleepTime += dt;
        if (bs.sleepTime > C.SLEEP_TIME && !bs.asleep) {
          bs.asleep = true;
          bs.vel.x = 0; bs.vel.y = 0; bs.angVel = 0;
        }
      } else {
        bs.sleepTime = 0;
      }
    }
    // 8. Shatter porcelain whose impulse threshold was crossed.
    for (var si = 0; si < world.shatterQueue.length; si++) {
      var victim = world.shatterQueue[si];
      if (world.bodies.indexOf(victim) >= 0 && world.onShatter) {
        world.onShatter(victim);
      }
    }
  }

  function warmKey(a, b, featureId) {
    var lo = Math.min(a.id, b.id), hi = Math.max(a.id, b.id);
    return lo + ':' + hi + ':' + featureId;
  }

  // Serialize the dynamic state for snapshot / rewind.
  function snapshot(world) {
    var out = [];
    for (var i = 0; i < world.bodies.length; i++) {
      var b = world.bodies[i];
      if (b.isWall) continue;
      out.push({
        id: b.id, entryId: b.entryId, shape: b.shape,
        x: b.pos.x, y: b.pos.y, angle: b.angle,
        vx: b.vel.x, vy: b.vel.y, w: b.angVel,
        radius: b.radius, w2: b.w, h2: b.h,
        verts: b.verts, isStatic: b.isStatic,
        motorDir: b.motorDir, asleep: b.asleep
      });
    }
    return out;
  }

  function restore(world, snap) {
    // remove all non-wall bodies and joints, then rebuild from snapshot
    for (var i = world.bodies.length - 1; i >= 0; i--) {
      if (!world.bodies[i].isWall) world.bodies.splice(i, 1);
    }
    world.joints = [];
    world.warmCache = {};
    var maxId = 0;
    for (var j = 0; j < snap.length; j++) {
      var s = snap[j];
      var entry = MAT.byId(s.entryId);
      var b = makeBody({
        entryId: s.entryId, x: s.x, y: s.y, angle: s.angle,
        radius: s.radius, w: s.w2, h: s.h2, shape: s.shape,
        verts: s.verts, isStatic: s.isStatic
      });
      b.vel.x = s.vx; b.vel.y = s.vy; b.angVel = s.w;
      b.motorDir = s.motorDir || 1;
      b.asleep = !!s.asleep;
      b.sleepTime = 0;
      b.id = s.id;
      if (s.id > maxId) maxId = s.id;
      world.bodies.push(b);
    }
    _nextBodyId = maxId + 1; // rewind must reproduce the same ids, so the
    // counter rewinds too (all non-wall bodies were just removed, and
    // wall ids sit below maxId, so no live body can collide with it)
    return world;
  }

  window.Bellforge.Physics = {
    makeBody: makeBody,
    makeJoint: makeJoint,
    jointWorldAnchor: jointWorldAnchor,
    createWorld: createWorld,
    addBody: addBody,
    removeBody: removeBody,
    wake: wake,
    applyImpulse: applyImpulse,
    pointVelocity: pointVelocity,
    step: step,
    snapshot: snapshot,
    restore: restore,
    updateWorldGeometry: updateWorldGeometry,
    collide: collide
  };
})();
