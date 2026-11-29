// BELLFORGE — materials.js
// The object catalogue: six placeable parts, their physical constants,
// visual identity, and the porcelain shatter rule.
// Densities are in arbitrary mass units per square pixel (scaled so a
// bearing of r=18 ends up near mass 4.0, matching the design sheet).
(function () {
  'use strict';

  var M = window.Bellforge.Math;

  // --- global simulation constants (design sheet) ---
  var CONSTANTS = {
    GRAVITY_PX: 980,          // 1.0g in px/s^2
    FIXED_DT: 1 / 60,
    SUBSTEPS: 2,
    VELOCITY_ITERATIONS: 12,
    BAUMGARTE_BETA: 0.25,
    POSITION_SLOP: 0.2,       // px (kept small: stacks rest on it)
    RESTITUTION_SLOP: 65,     // px/s closing speed below which e = 0
    WARM_START: 0.85,
    SLEEP_LINEAR: 12,         // px/s (above one substep of gravity: 980/120)
    SLEEP_ANGULAR: 0.1,       // rad/s
    SLEEP_TIME: 0.6,          // s
    SHATTER_IMPULSE: 380,     // normal impulse that breaks porcelain
    SHATTER_MIN_PIECES: 3,
    SHATTER_MAX_PIECES: 4,
    LINEAR_DAMPING: 0.999,    // per substep
    ANGULAR_DAMPING: 0.998,
    MAX_BODIES: 400
  };

  // --- the six placeable parts ---
  // shape: 'circle' | 'box' (oriented rectangle)
  // size: radius for circles, [w, h] for boxes
  // density: mass per unit area, scaled by DENSITY_SCALE below
  var DENSITY_SCALE = 0.00394; // makes a r=18 bearing ~ mass 4.0

  var CATALOG = [
    {
      id: 'bearing',
      name: 'Brass Bearing',
      short: 'Bearing',
      shape: 'circle',
      radius: 18,
      density: 1.0,
      restitution: 0.55,
      frictionStatic: 0.20,
      frictionDynamic: 0.15,
      color: '#d9a441',
      colorDark: '#8a6420',
      highlight: '#f7dc9a',
      sound: 'brass',
      blurb: 'Dense brass ball. Rolls far, hits hard.',
      trail: true
    },
    {
      id: 'beam',
      name: 'Oak Beam',
      short: 'Beam',
      shape: 'box',
      size: [140, 20],
      sizeMin: 60,
      sizeMax: 260,
      density: 0.55,
      restitution: 0.15,
      frictionStatic: 0.65,
      frictionDynamic: 0.50,
      color: '#8a5a2b',
      colorDark: '#5d3a17',
      highlight: '#c98f4e',
      sound: 'wood',
      blurb: 'Wooden plank. Ramps, trusses, levers.'
    },
    {
      id: 'chime',
      name: 'Bronze Chime',
      short: 'Chime',
      shape: 'circle',
      radius: 28,
      radiusSizes: [18, 28, 40],
      density: 0.95,
      restitution: 0.85,
      frictionStatic: 0.25,
      frictionDynamic: 0.20,
      color: '#7fae8a',
      colorDark: '#4d7a5c',
      highlight: '#cfe8d4',
      sound: 'chime',
      massBase: 7.5,          // design mass at the default radius (28)
      massRadius: 28,
      blurb: 'Heavy bronze bell. Rings a pentatonic note.',
      trail: false
    },
    {
      id: 'slab',
      name: 'Porcelain Slab',
      short: 'Slab',
      shape: 'box',
      size: [80, 26],
      density: 0.62,
      restitution: 0.10,
      frictionStatic: 0.55,
      frictionDynamic: 0.45,
      color: '#f2ead8',
      colorDark: '#b9ac8f',
      highlight: '#ffffff',
      sound: 'porcelain',
      shatter: true,
      massBase: 3.2,          // design mass (density formula would give 5.07)
      blurb: 'Glazed ceramic. Breaks above 380 impulse.'
    },
    {
      id: 'bumper',
      name: 'Coil Bumper',
      short: 'Bumper',
      shape: 'circle',
      radius: 24,
      density: 0.0,           // static by default
      restitution: 1.35,
      frictionStatic: 0.10,
      frictionDynamic: 0.10,
      color: '#2fb3c9',
      colorDark: '#176b7d',
      highlight: '#9fe8f5',
      sound: 'coil',
      isStatic: true,
      blurb: 'Static spring coil. Kicks things away.'
    },
    {
      id: 'gear',
      name: 'Pinwheel Gear',
      short: 'Gear',
      shape: 'circle',
      radius: 32,
      density: 0.62,
      restitution: 0.30,
      frictionStatic: 0.80,
      frictionDynamic: 0.65,
      color: '#c9973f',
      colorDark: '#7d5c1d',
      highlight: '#f2cd7e',
      sound: 'brass',
      motor: true,
      motorSpeed: 4.5,        // rad/s target
      massBase: 5.0,          // design mass
      massRadius: 32,
      blurb: 'Motor-driven gear. Conveyor wheel, R reverses.'
    }
  ];

  function byId(id) {
    for (var i = 0; i < CATALOG.length; i++) {
      if (CATALOG[i].id === id) return CATALOG[i];
    }
    return null;
  }

  // Mass / inertia for a fresh body from a catalogue entry.
  // Entries with a design mass (massBase) use it instead: the design
  // sheet's headline masses (bearing 4.0, chime 7.5, slab 3.2, gear 5.0)
  // do not all follow from one density constant, so the headline
  // numbers win. Circles scale with (r / massRadius)^2.
  function bodyMass(entry, radius, w, h) {
    if (entry.massBase) {
      if (entry.shape === 'circle' && entry.massRadius && radius) {
        var s = radius / entry.massRadius;
        return Math.max(0.1, entry.massBase * s * s);
      }
      return Math.max(0.1, entry.massBase);
    }
    var area = entry.shape === 'circle'
      ? Math.PI * radius * radius
      : w * h;
    // k chosen so the r=18 bearing lands at ~4.0 mass units.
    var k = 4.0 / (Math.PI * 18 * 18);
    return Math.max(0.1, entry.density * area * k);
  }

  function bodyInertia(entry, mass, radius, w, h) {
    if (entry.shape === 'circle') {
      return 0.5 * mass * radius * radius;
    }
    return (mass * (w * w + h * h)) / 12;
  }

  // --- porcelain shatter ---
  // Splits a slab's rectangle into 3-4 small polygon shards using the
  // seeded PRNG so a rewind reproduces the same fragments.
  // Returns an array of { verts: [{x,y}...] (local, relative to slab
  // centre), } — the caller turns each into a dynamic body.
  function shatterVerts(rng, w, h) {
    var count = CONSTANTS.SHATTER_MIN_PIECES +
      Math.floor(rng() * (CONSTANTS.SHATTER_MAX_PIECES - CONSTANTS.SHATTER_MIN_PIECES + 1));
    var hw = w / 2, hh = h / 2;
    var shards = [];
    if (count === 3) {
      // one vertical cut + one diagonal cut
      var cut = (rng() - 0.5) * w * 0.4;
      shards.push([
        { x: -hw, y: -hh }, { x: cut, y: -hh }, { x: cut - 6, y: hh }, { x: -hw, y: hh }
      ]);
      shards.push([
        { x: cut, y: -hh }, { x: hw, y: -hh }, { x: hw, y: 4 }, { x: cut + 10, y: hh }, { x: cut - 6, y: hh }
      ]);
      shards.push([
        { x: cut + 10, y: hh }, { x: hw, y: 4 }, { x: hw, y: hh }
      ]);
    } else {
      // two vertical cuts => four strips, middle one split diagonally
      var c1 = -w / 6 + (rng() - 0.5) * 8;
      var c2 = w / 6 + (rng() - 0.5) * 8;
      shards.push([
        { x: -hw, y: -hh }, { x: c1, y: -hh }, { x: c1, y: hh }, { x: -hw, y: hh }
      ]);
      shards.push([
        { x: c1, y: -hh }, { x: c2, y: -hh }, { x: c2 - 4, y: 0 }, { x: c1 + 2, y: hh }, { x: c1, y: hh }
      ]);
      shards.push([
        { x: c2, y: -hh }, { x: hw, y: -hh }, { x: hw, y: hh }, { x: c2 + 6, y: hh }, { x: c2 - 4, y: 0 }
      ]);
      shards.push([
        { x: c2 + 6, y: hh }, { x: hw, y: hh }, { x: hw, y: 2 }
      ]);
      // drop the degenerate sliver if it came out too small
      shards = shards.filter(function (s) { return polygonArea(s) > 40; });
      if (shards.length < 3) {
        shards.push([{ x: -hw, y: -hh }, { x: 0, y: -hh }, { x: 0, y: hh }, { x: -hw, y: hh }]);
      }
    }
    return shards;
  }

  function polygonArea(verts) {
    var a = 0;
    for (var i = 0; i < verts.length; i++) {
      var p = verts[i], q = verts[(i + 1) % verts.length];
      a += p.x * q.y - q.x * p.y;
    }
    return Math.abs(a) / 2;
  }

  window.Bellforge.Materials = {
    CONSTANTS: CONSTANTS,
    CATALOG: CATALOG,
    byId: byId,
    bodyMass: bodyMass,
    bodyInertia: bodyInertia,
    shatterVerts: shatterVerts,
    polygonArea: polygonArea
  };
  // keep a short alias for physics.js
  window.Bellforge.M = M;
})();
