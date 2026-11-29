// BELLFORGE — tools.js
// The five tools plus object placement. Tools work on the live world:
//   Grab & Fling — damped-spring drag of any dynamic body
//   Rivet        — pin one body to the world, hinge two, remove a rivet
//   Wind Bellows — cone of air force along the drag direction
//   Shockwave    — radial blast that scatters stacks and shatters slabs
//   Eraser       — click or sweep to delete bodies and rivets
// Placement: pick an object from the palette, click to drop it; Q/E or
// the wheel rotates in 15-degree steps; dragging while placing a beam
// stretches it from 60 to 260 px; the wheel cycles chime sizes S/M/L.
(function () {
  'use strict';

  var M = window.Bellforge.Math;
  var Physics = window.Bellforge.Physics;

  function Tools(game) {
    this.game = game;             // { world, vfx, audio, canvas }
    this.tool = 'place';          // place | grab | rivet | wind | shock | erase
    this.objectId = 'bearing';    // palette selection while placing
    this.angle = 0;               // placement rotation
    this.chimeSize = 1;           // index into radiusSizes
    this.mouse = { x: 0, y: 0 };
    this.mouseDown = false;
    this.placeStart = null;       // {x, y} while stretching a beam
    this.grabbed = null;          // { body, local }
    this.windFrom = null;
    this.windTo = null;
    this.eraseSweep = false;
  }

  Tools.prototype.setTool = function (tool) {
    this.tool = tool;
    this.grabbed = null;
    this.placeStart = null;
    this.windFrom = null;
    this.windTo = null;
  };

  Tools.prototype.setObject = function (objectId) {
    this.objectId = objectId;
    this.tool = 'place';
    this.angle = 0;
    this.placeStart = null;
  };

  Tools.prototype.rotate = function (dir) {
    this.angle += dir * Math.PI / 12; // 15-degree steps
  };

  Tools.prototype.cycleSize = function (dir) {
    var entry = window.Bellforge.Materials.byId(this.objectId);
    if (entry && entry.radiusSizes) {
      this.chimeSize = (this.chimeSize + dir + entry.radiusSizes.length) %
        entry.radiusSizes.length;
    }
  };

  // --- hit testing ---
  Tools.prototype.bodyAt = function (x, y) {
    var bodies = this.game.world.bodies;
    for (var i = bodies.length - 1; i >= 0; i--) {
      var b = bodies[i];
      if (b.isWall) continue;
      if (b.shape === 'circle') {
        var dx = x - b.pos.x, dy = y - b.pos.y;
        if (dx * dx + dy * dy <= b.radius * b.radius) return b;
      } else if (b.worldVerts) {
        if (pointInPoly(x, y, b.worldVerts)) return b;
      }
    }
    return null;
  };

  Tools.prototype.bodiesAt = function (x, y) {
    var out = [];
    var bodies = this.game.world.bodies;
    for (var i = 0; i < bodies.length; i++) {
      var b = bodies[i];
      if (b.isWall) continue;
      if (b.shape === 'circle') {
        var dx = x - b.pos.x, dy = y - b.pos.y;
        if (dx * dx + dy * dy <= b.radius * b.radius) out.push(b);
      } else if (b.worldVerts && pointInPoly(x, y, b.worldVerts)) {
        out.push(b);
      }
    }
    return out;
  };

  Tools.prototype.jointAt = function (x, y) {
    var joints = this.game.world.joints;
    for (var i = 0; i < joints.length; i++) {
      var p = Physics.jointWorldAnchor(joints[i], 'A');
      var dx = x - p.x, dy = y - p.y;
      if (dx * dx + dy * dy <= 16 * 16) return joints[i];
    }
    return null;
  };

  function pointInPoly(x, y, verts) {
    var inside = false;
    for (var i = 0, j = verts.length - 1; i < verts.length; j = i++) {
      var xi = verts[i].x, yi = verts[i].y;
      var xj = verts[j].x, yj = verts[j].y;
      if (((yi > y) !== (yj > y)) &&
          (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) {
        inside = !inside;
      }
    }
    return inside;
  }

  // --- pointer events (canvas coords) ---
  Tools.prototype.down = function (x, y) {
    this.mouse.x = x; this.mouse.y = y;
    this.mouseDown = true;
    var world = this.game.world;
    if (this.tool === 'place') {
      var entry = window.Bellforge.Materials.byId(this.objectId);
      if (entry && entry.shape === 'box' && entry.size) {
        this.placeStart = { x: x, y: y }; // stretch-to-size drag
      } else {
        this.spawnAt(x, y);
      }
      return;
    }
    if (this.tool === 'grab') {
      var body = this.bodyAt(x, y);
      if (body && !body.isStatic) {
        Physics.wake(body);
        this.grabbed = { body: body, local: toLocal(body, x, y) };
      }
      return;
    }
    if (this.tool === 'rivet') {
      var joint = this.jointAt(x, y);
      if (joint) {
        var idx = world.joints.indexOf(joint);
        if (idx >= 0) world.joints.splice(idx, 1);
        return;
      }
      var hit = this.bodiesAt(x, y);
      if (hit.length >= 2) {
        // hinge the two topmost overlapping bodies at this point
        var a = hit[hit.length - 1], b = hit[hit.length - 2];
        var la = toLocal(a, x, y), lb = toLocal(b, x, y);
        world.joints.push(Physics.makeJoint(a, la, b, lb));
      } else if (hit.length === 1) {
        var one = hit[0];
        var l = toLocal(one, x, y);
        var wx = one.pos.x + l.x, wy = one.pos.y + l.y;
        // anchor in world space at the click point
        var wa = { x: wx, y: wy };
        world.joints.push(Physics.makeJoint(one, l, null, wa));
        Physics.wake(one);
      }
      return;
    }
    if (this.tool === 'wind') {
      this.windFrom = { x: x, y: y };
      this.windTo = { x: x, y: y };
      return;
    }
    if (this.tool === 'shock') {
      this.blast(x, y);
      return;
    }
    if (this.tool === 'erase') {
      this.eraseSweep = true;
      this.eraseAt(x, y);
    }
  };

  Tools.prototype.move = function (x, y) {
    this.mouse.x = x; this.mouse.y = y;
    if (this.tool === 'wind' && this.mouseDown && this.windFrom) {
      this.windTo = { x: x, y: y };
    }
    if (this.tool === 'erase' && this.eraseSweep) {
      this.eraseAt(x, y);
    }
  };

  Tools.prototype.up = function (x, y) {
    this.mouse.x = x; this.mouse.y = y;
    this.mouseDown = false;
    if (this.tool === 'place' && this.placeStart) {
      this.spawnAt(this.placeStart.x, this.placeStart.y,
        Math.abs(x - this.placeStart.x));
      this.placeStart = null;
      return;
    }
    if (this.tool === 'grab') this.grabbed = null;
    if (this.tool === 'wind') { this.windFrom = null; this.windTo = null; }
    if (this.tool === 'erase') this.eraseSweep = false;
  };

  Tools.prototype.spawnAt = function (x, y, dragLen) {
    var world = this.game.world;
    var entry = window.Bellforge.Materials.byId(this.objectId);
    if (!entry) return null;
    var opts = { angle: this.angle };
    if (entry.shape === 'circle' && entry.radiusSizes) {
      opts.radius = entry.radiusSizes[this.chimeSize];
    }
    if (entry.shape === 'box' && entry.size && dragLen) {
      var len = M.clamp(60 + dragLen, entry.sizeMin || 60, entry.sizeMax || 260);
      opts.w = len;
    }
    var body = Physics.makeBody(
      Object.assign({ entryId: this.objectId, x: x, y: y }, opts));
    if (Physics.addBody(world, body)) {
      this.game.vfx.ring(x, y, 'rgba(232,193,90,0.9)', 34, 2);
      return body;
    }
    return null;
  };

  Tools.prototype.eraseAt = function (x, y) {
    var joint = this.jointAt(x, y);
    if (joint) {
      var ji = this.game.world.joints.indexOf(joint);
      if (ji >= 0) this.game.world.joints.splice(ji, 1);
      return;
    }
    var body = this.bodyAt(x, y);
    if (body) {
      this.game.vfx.puff(body.pos.x, body.pos.y, 10);
      Physics.removeBody(this.game.world, body);
    }
  };

  Tools.prototype.blast = function (x, y) {
    var R = 220, PEAK = 650;
    var world = this.game.world;
    for (var i = 0; i < world.bodies.length; i++) {
      var b = world.bodies[i];
      if (b.isStatic || b.isWall) continue;
      var dx = b.pos.x - x, dy = b.pos.y - y;
      var d = Math.sqrt(dx * dx + dy * dy);
      if (d > R) continue;
      var dir = d > 1e-6 ? { x: dx / d, y: dy / d } : { x: 0, y: -1 };
      var mag = PEAK * (1 - d / R);
      Physics.wake(b);
      b.vel.x += dir.x * mag * b.invMass * b.mass * 0.12 + dir.x * mag * 0.25;
      b.vel.y += dir.y * mag * b.invMass * b.mass * 0.12 + dir.y * mag * 0.25;
      b.angVel += (Math.random() - 0.5) * 4;
    }
    this.game.vfx.ring(x, y, '#e85a4a', R, 4);
    this.game.vfx.burst(x, y, 18, '#ffb066', 320);
    this.game.vfx.shake(3, 120);
    if (this.game.audio) this.game.audio.playShock();
  };

  // --- per-frame updates (called from the main loop) ---
  Tools.prototype.update = function (dt) {
    var world = this.game.world;
    if (this.grabbed) {
      var g = this.grabbed;
      var body = g.body;
      if (world.bodies.indexOf(body) < 0) { this.grabbed = null; return; }
      Physics.wake(body);
      var wp = worldPoint(body, g.local);
      var pv = Physics.pointVelocity(body, wp);
      // damped spring toward the cursor (k=18, c=4 in design units,
      // scaled here for a responsive hand feel)
      var fx = (this.mouse.x - wp.x) * 220 - pv.x * 10;
      var fy = (this.mouse.y - wp.y) * 220 - pv.y * 10;
      Physics.applyImpulse(body, { x: fx * dt, y: fy * dt }, wp);
    }
    if (this.tool === 'wind' && this.mouseDown && this.windFrom && this.windTo) {
      var dx = this.windTo.x - this.windFrom.x;
      var dy = this.windTo.y - this.windFrom.y;
      var len = Math.sqrt(dx * dx + dy * dy);
      if (len > 8) {
        var dir = { x: dx / len, y: dy / len };
        for (var i = 0; i < world.bodies.length; i++) {
          var b = world.bodies[i];
          if (b.isStatic || b.isWall) continue;
          var rx = b.pos.x - this.windFrom.x, ry = b.pos.y - this.windFrom.y;
          var along = rx * dir.x + ry * dir.y;
          if (along < 0 || along > 300) continue;
          var perp = Math.abs(-rx * dir.y + ry * dir.x);
          var halfWidth = 30 + along * 0.35;
          if (perp > halfWidth) continue;
          var falloff = 1 - along / 300;
          var f = 1800 * falloff;
          Physics.wake(b);
          b.vel.x += dir.x * f * b.invMass * dt * 0.6;
          b.vel.y += dir.y * f * b.invMass * dt * 0.6;
        }
      }
    }
  };

  function toLocal(body, wx, wy) {
    var dx = wx - body.pos.x, dy = wy - body.pos.y;
    var c = Math.cos(-body.angle), s = Math.sin(-body.angle);
    return { x: dx * c - dy * s, y: dx * s + dy * c };
  }

  function worldPoint(body, local) {
    var c = Math.cos(body.angle), s = Math.sin(body.angle);
    return {
      x: body.pos.x + local.x * c - local.y * s,
      y: body.pos.y + local.x * s + local.y * c
    };
  }

  // --- overlay drawing (placement preview, spring line, wind cone) ---
  Tools.prototype.drawOverlay = function (ctx) {
    var g = this.game;
    if (this.tool === 'place') {
      var entry = window.Bellforge.Materials.byId(this.objectId);
      if (entry) {
        var x = this.mouse.x, y = this.mouse.y;
        var w = entry.size ? entry.size[0] : 0;
        if (this.placeStart) {
          w = M.clamp(60 + Math.abs(x - this.placeStart.x),
            entry.sizeMin || 60, entry.sizeMax || 260);
          x = this.placeStart.x; y = this.placeStart.y;
        }
        ctx.save();
        ctx.globalAlpha = 0.65;
        ctx.translate(x, y);
        ctx.rotate(this.angle);
        ctx.strokeStyle = '#e8c15a';
        ctx.fillStyle = entry.color;
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        if (entry.shape === 'circle') {
          var r = entry.radiusSizes ? entry.radiusSizes[this.chimeSize] : entry.radius;
          ctx.beginPath(); ctx.arc(0, 0, r, 0, M.TAU); ctx.fill(); ctx.stroke();
        } else {
          var hh = (entry.size ? entry.size[1] : 20) / 2;
          ctx.beginPath(); ctx.rect(-w / 2, -hh, w, hh * 2); ctx.fill(); ctx.stroke();
        }
        ctx.restore();
      }
    }
    if (this.grabbed) {
      var wp = worldPoint(this.grabbed.body, this.grabbed.local);
      ctx.save();
      ctx.strokeStyle = 'rgba(232,193,90,0.9)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(this.mouse.x, this.mouse.y);
      ctx.lineTo(wp.x, wp.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#e8c15a';
      ctx.beginPath(); ctx.arc(this.mouse.x, this.mouse.y, 5, 0, M.TAU); ctx.fill();
      ctx.restore();
    }
    if (this.tool === 'wind' && this.windFrom && this.windTo) {
      var dx = this.windTo.x - this.windFrom.x;
      var dy = this.windTo.y - this.windFrom.y;
      var len = Math.sqrt(dx * dx + dy * dy);
      if (len > 8) {
        var ux = dx / len, uy = dy / len;
        var px = -uy, py = ux;
        ctx.save();
        ctx.fillStyle = 'rgba(47,179,201,0.25)';
        ctx.strokeStyle = 'rgba(159,232,245,0.8)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(this.windFrom.x, this.windFrom.y);
        ctx.lineTo(this.windTo.x + px * (30 + len * 0.35),
                   this.windTo.y + py * (30 + len * 0.35));
        ctx.lineTo(this.windTo.x - px * (30 + len * 0.35),
                   this.windTo.y - py * (30 + len * 0.35));
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }
    if (this.tool === 'erase') {
      ctx.save();
      ctx.strokeStyle = '#e85a4a';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(this.mouse.x, this.mouse.y, 12, 0, M.TAU); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(this.mouse.x - 8, this.mouse.y - 8);
      ctx.lineTo(this.mouse.x + 8, this.mouse.y + 8);
      ctx.moveTo(this.mouse.x + 8, this.mouse.y - 8);
      ctx.lineTo(this.mouse.x - 8, this.mouse.y + 8);
      ctx.stroke();
      ctx.restore();
    }
    if (this.tool === 'shock') {
      ctx.save();
      ctx.strokeStyle = 'rgba(232,90,74,0.6)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.arc(this.mouse.x, this.mouse.y, 220, 0, M.TAU); ctx.stroke();
      ctx.restore();
    }
  };

  window.Bellforge.Tools = Tools;
})();
