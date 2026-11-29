// BELLFORGE — presets.js
// Four deterministic showpiece machines plus JSON snapshot / rewind.
// Every preset is built from the same catalogue entries the player can
// place, so the presets are honest examples, not special-case content.
// Coordinates assume the 960 x 640 drafting board (floor top y = 628).
(function () {
  'use strict';

  var Physics = window.Bellforge.Physics;

  var FLOOR_Y = 628;

  function clearWorld(world) {
    for (var i = world.bodies.length - 1; i >= 0; i--) {
      if (!world.bodies[i].isWall) world.bodies.splice(i, 1);
    }
    world.joints = [];
    world.warmCache = {};
    world.rng = window.Bellforge.Math.mulberry32(0xB311F026);
  }

  function add(world, entryId, x, y, opts) {
    opts = opts || {};
    opts.entryId = entryId;
    opts.x = x;
    opts.y = y;
    var b = Physics.makeBody(opts);
    Physics.addBody(world, b);
    return b;
  }

  // Pin a body to the world at a local anchor point.
  function pin(world, body, lx, ly) {
    var wx = body.pos.x + lx, wy = body.pos.y + ly;
    var j = Physics.makeJoint(body, { x: lx, y: ly }, null, { x: wx, y: wy });
    world.joints.push(j);
    return j;
  }

  // Hinge two bodies together at a world point.
  function hinge(world, a, b, wx, wy) {
    var la = worldPointToLocal(a, wx, wy);
    var lb = worldPointToLocal(b, wx, wy);
    var j = Physics.makeJoint(a, la, b, lb);
    world.joints.push(j);
    return j;
  }

  function worldPointToLocal(body, wx, wy) {
    var dx = wx - body.pos.x, dy = wy - body.pos.y;
    var c = Math.cos(-body.angle), s = Math.sin(-body.angle);
    return { x: dx * c - dy * s, y: dx * s + dy * c };
  }

  // --- Preset 1: Carillon Cascade (default) ---
  // Bearings drop from the top, ring pinned chimes, bounce off a coil
  // bumper and smash a porcelain arch.
  function carillonCascade(world) {
    clearWorld(world);
    // porcelain arch: two slabs as posts + one as lintel
    add(world, 'slab', 620, FLOOR_Y - 13, { angle: 0 });
    add(world, 'slab', 700, FLOOR_Y - 13, { angle: 0 });
    add(world, 'slab', 660, FLOOR_Y - 52, { angle: 0 });
    // pinned chimes in a descending diagonal
    var c1 = add(world, 'chime', 300, 220, { radius: 28 });
    var c2 = add(world, 'chime', 420, 320, { radius: 28 });
    var c3 = add(world, 'chime', 540, 420, { radius: 40 });
    pin(world, c1, 0, 0);
    pin(world, c2, 0, 0);
    pin(world, c3, 0, 0);
    // coil bumper under the chime line
    add(world, 'bumper', 480, FLOOR_Y - 24, {});
    // ramp beam pinned at its centre, tilted
    var ramp = add(world, 'beam', 180, 180, { angle: 0.3, w: 200 });
    pin(world, ramp, 0, 0);
    // bearings queued above the ramp's high side so they roll down it
    // toward the first chime (short drop: no wild bounce off the slope)
    add(world, 'bearing', 250, 120, {});
    add(world, 'bearing', 290, 100, {});
    add(world, 'bearing', 210, 110, {});
    // a few loose beams as clutter / spare material
    add(world, 'beam', 820, FLOOR_Y - 10, { angle: 0.12 });
    add(world, 'beam', 850, FLOOR_Y - 30, { angle: -0.2 });
  }

  // --- Preset 2: Siege Trebuchet ---
  // Mirrored so the arm flings toward the tower on the right: the long
  // arm points left, the heavy chime counterweight hangs on the right
  // end, and when it drops the tip whips up and to the right.
  function siegeTrebuchet(world) {
    clearWorld(world);
    // fulcrum post: a vertical beam pinned at its centre
    var post = add(world, 'beam', 240, FLOOR_Y - 90, { angle: Math.PI / 2, w: 180 });
    pin(world, post, 0, 0);
    // throwing arm, hinged at the top of the post, long end to the left
    var arm = add(world, 'beam', 240, FLOOR_Y - 190, { angle: -2.79, w: 260 });
    hinge(world, arm, post, 240, FLOOR_Y - 180);
    // counterweight: a big chime hinged to the short (right) end
    var weight = add(world, 'chime', 330, FLOOR_Y - 150, { radius: 40 });
    hinge(world, weight, arm, 330, FLOOR_Y - 150);
    // projectile bearings resting on the arm's upper surface near the
    // long (left) end, so the whipping arm carries and releases them
    add(world, 'bearing', 165, 380, {});
    add(world, 'bearing', 212, 397, {});
    // target tower: slabs and beams, stacked exactly touching so the
    // tower stands until something hits it (no self-drop gaps)
    var tx = 720;
    add(world, 'slab', tx, FLOOR_Y - 13, {});
    add(world, 'slab', tx + 90, FLOOR_Y - 13, {});
    add(world, 'beam', tx + 45, FLOOR_Y - 36, { angle: 0 });
    add(world, 'slab', tx + 45, FLOOR_Y - 59, {});
    add(world, 'beam', tx + 45, FLOOR_Y - 82, { angle: 0.08 });
    add(world, 'chime', tx + 45, FLOOR_Y - 110, { radius: 18 });
    // coil bumper as a backstop kicker
    add(world, 'bumper', 880, FLOOR_Y - 24, {});
  }

  // --- Preset 3: Pinwheel Mill ---
  // A motor gear feeds bearings up a ramp onto a seesaw chime bridge.
  function pinwheelMill(world) {
    clearWorld(world);
    // motor gear on the floor, pinned in place
    var gear = add(world, 'gear', 180, FLOOR_Y - 32, {});
    pin(world, gear, 0, 0);
    // feed ramp, pinned
    var ramp = add(world, 'beam', 330, FLOOR_Y - 90, { angle: -0.45, w: 220 });
    pin(world, ramp, 0, 0);
    // seesaw bridge: long beam pinned at its centre
    var bridge = add(world, 'beam', 560, 380, { angle: 0.12, w: 260 });
    pin(world, bridge, 0, 0);
    // chimes resting on the bridge ends
    add(world, 'chime', 460, 330, { radius: 28 });
    add(world, 'chime', 660, 350, { radius: 18 });
    // bearings waiting at the gear
    add(world, 'bearing', 120, FLOOR_Y - 18, {});
    add(world, 'bearing', 90, FLOOR_Y - 18, {});
    add(world, 'bearing', 150, 420, {});
    // porcelain cup at the far end to catch / break
    add(world, 'slab', 800, FLOOR_Y - 13, { angle: 0.1 });
    add(world, 'slab', 860, FLOOR_Y - 13, { angle: -0.1 });
    add(world, 'bumper', 830, FLOOR_Y - 24, {});
  }

  // --- Preset 4: Empty Drafting Board ---
  function emptyBoard(world) {
    clearWorld(world);
    // a single bearing in the corner so the board is not totally bare
    add(world, 'bearing', 80, 80, {});
  }

  var PRESETS = [
    { id: 'carillon', name: 'Carillon Cascade', build: carillonCascade },
    { id: 'trebuchet', name: 'Siege Trebuchet', build: siegeTrebuchet },
    { id: 'pinwheel', name: 'Pinwheel Mill', build: pinwheelMill },
    { id: 'empty', name: 'Empty Drafting Board', build: emptyBoard }
  ];

  function loadPreset(world, id) {
    for (var i = 0; i < PRESETS.length; i++) {
      if (PRESETS[i].id === id) {
        PRESETS[i].build(world);
        return PRESETS[i];
      }
    }
    return null;
  }

  // --- Snapshot / rewind ---
  // Captures bodies + joints so Rewind restores the exact pre-run state,
  // including un-shattered porcelain.
  function takeSnapshot(world) {
    var joints = [];
    for (var i = 0; i < world.joints.length; i++) {
      var j = world.joints[i];
      joints.push({
        bodyA: j.bodyA.id,
        anchorA: { x: j.anchorA.x, y: j.anchorA.y },
        bodyB: j.bodyB ? j.bodyB.id : null,
        anchorB: { x: j.anchorB.x, y: j.anchorB.y }
      });
    }
    return {
      bodies: Physics.snapshot(world),
      joints: joints,
      gravityScale: world.gravityScale,
      stepCount: world.stepCount
    };
  }

  function restoreSnapshot(world, snap) {
    if (!snap) return false;
    // Reset the seeded PRNG so the re-run reproduces the same shatter
    // geometry and spark angles as the first run (determinism gate).
    world.rng = window.Bellforge.Math.mulberry32(0xB311F026);
    Physics.restore(world, snap.bodies);
    var byId = {};
    for (var i = 0; i < world.bodies.length; i++) {
      byId[world.bodies[i].id] = world.bodies[i];
    }
    world.joints = [];
    for (var j = 0; j < snap.joints.length; j++) {
      var s = snap.joints[j];
      var a = byId[s.bodyA];
      var b = s.bodyB ? byId[s.bodyB] : null;
      if (!a) continue;
      if (s.bodyB && !b) continue;
      world.joints.push(Physics.makeJoint(a, s.anchorA, b, s.anchorB));
    }
    world.gravityScale = snap.gravityScale;
    world.warmCache = {};
    return true;
  }

  window.Bellforge.Presets = {
    PRESETS: PRESETS,
    loadPreset: loadPreset,
    takeSnapshot: takeSnapshot,
    restoreSnapshot: restoreSnapshot,
    FLOOR_Y: FLOOR_Y,
    clearWorld: clearWorld,
    addBody: add,
    pin: pin,
    hinge: hinge
  };
})();
