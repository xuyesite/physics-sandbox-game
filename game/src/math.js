// BELLFORGE — math.js
// Tiny 2D vector helpers, AABB, and a seeded PRNG. No dependencies.
// Everything here is plain arithmetic so the simulation stays deterministic.
(function () {
  'use strict';

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function sign(v) {
    return v < 0 ? -1 : 1;
  }

  // 2D vector as a plain {x, y} object. Helpers allocate fresh objects;
  // hot paths in physics.js reuse scratch slots where it matters.
  function vec(x, y) {
    return { x: x || 0, y: y || 0 };
  }

  function add(a, b) {
    return { x: a.x + b.x, y: a.y + b.y };
  }

  function sub(a, b) {
    return { x: a.x - b.x, y: a.y - b.y };
  }

  function scale(a, s) {
    return { x: a.x * s, y: a.y * s };
  }

  function dot(a, b) {
    return a.x * b.x + a.y * b.y;
  }

  function cross(a, b) {
    // scalar z of a x b
    return a.x * b.y - a.y * b.x;
  }

  function crossScalarVec(s, v) {
    // s (z) cross v => (-s*vy, s*vx)
    return { x: -s * v.y, y: s * v.x };
  }

  function lengthSq(a) {
    return a.x * a.x + a.y * a.y;
  }

  function length(a) {
    return Math.sqrt(a.x * a.x + a.y * a.y);
  }

  function normalize(a) {
    var len = length(a);
    if (len < 1e-9) return { x: 1, y: 0 };
    return { x: a.x / len, y: a.y / len };
  }

  function rotate(v, angle) {
    var c = Math.cos(angle), s = Math.sin(angle);
    return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
  }

  function dist(a, b) {
    var dx = a.x - b.x, dy = a.y - b.y;
    return Math.sqrt(dx * dx + dy * dy);
  }

  // Axis-aligned bounding box {minX, minY, maxX, maxY}.
  function aabbOfPoints(points) {
    var box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (var i = 0; i < points.length; i++) {
      var p = points[i];
      if (p.x < box.minX) box.minX = p.x;
      if (p.y < box.minY) box.minY = p.y;
      if (p.x > box.maxX) box.maxX = p.x;
      if (p.y > box.maxY) box.maxY = p.y;
    }
    return box;
  }

  function aabbOverlap(a, b) {
    return a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY;
  }

  // Mulberry32 seeded PRNG. Same seed => same sequence, which is what
  // makes shatter geometry and spark angles reproducible for rewind.
  function mulberry32(seed) {
    var state = seed >>> 0;
    return function () {
      state = (state + 0x6D2B79F5) >>> 0;
      var t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Deterministic shuffle-free pick: index into an array by PRNG.
  function pick(rng, arr) {
    return arr[Math.floor(rng() * arr.length)];
  }

  window.Bellforge = window.Bellforge || {};
  window.Bellforge.Math = {
    clamp: clamp,
    lerp: lerp,
    sign: sign,
    vec: vec,
    add: add,
    sub: sub,
    scale: scale,
    dot: dot,
    cross: cross,
    crossScalarVec: crossScalarVec,
    lengthSq: lengthSq,
    length: length,
    normalize: normalize,
    rotate: rotate,
    dist: dist,
    aabbOfPoints: aabbOfPoints,
    aabbOverlap: aabbOverlap,
    mulberry32: mulberry32,
    pick: pick,
    TAU: Math.PI * 2
  };
})();
