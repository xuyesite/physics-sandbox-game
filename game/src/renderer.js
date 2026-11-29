// BELLFORGE — renderer.js
// Layered Canvas 2D rendering on a deep Prussian-blue blueprint board:
//   1. cached offscreen blueprint grid
//   2. speed ribbons (trails)
//   3. rings / shockwaves (via VFX)
//   4. physical bodies, each drawn in its own local transform
//   5. rivets, joints and tool overlays
//   6. sparks, dust and the brass frame
(function () {
  'use strict';

  var M = window.Bellforge.Math;

  var BG = '#10151e';
  var GRID_FINE = 'rgba(214,178,94,0.10)';
  var GRID_COARSE = 'rgba(214,178,94,0.22)';
  var FRAME = '#c9973f';

  function Renderer(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.gridCache = null;
    this.gridW = 0;
    this.gridH = 0;
  }

  Renderer.prototype._buildGrid = function (w, h) {
    var off = document.createElement('canvas');
    off.width = w; off.height = h;
    var c = off.getContext('2d');
    c.fillStyle = BG;
    c.fillRect(0, 0, w, h);
    // fine 20px grid
    c.strokeStyle = GRID_FINE;
    c.lineWidth = 1;
    c.beginPath();
    for (var x = 20; x < w; x += 20) { c.moveTo(x + 0.5, 0); c.lineTo(x + 0.5, h); }
    for (var y = 20; y < h; y += 20) { c.moveTo(0, y + 0.5); c.lineTo(w, y + 0.5); }
    c.stroke();
    // coarse 100px grid + cross marks
    c.strokeStyle = GRID_COARSE;
    c.beginPath();
    for (var cx = 100; cx < w; cx += 100) { c.moveTo(cx + 0.5, 0); c.lineTo(cx + 0.5, h); }
    for (var cy = 100; cy < h; cy += 100) { c.moveTo(0, cy + 0.5); c.lineTo(w, cy + 0.5); }
    c.stroke();
    c.fillStyle = 'rgba(214,178,94,0.35)';
    for (var gx = 100; gx < w; gx += 100) {
      for (var gy = 100; gy < h; gy += 100) {
        c.beginPath();
        c.arc(gx, gy, 1.6, 0, M.TAU);
        c.fill();
      }
    }
    // faint centre crosshair
    c.strokeStyle = 'rgba(214,178,94,0.18)';
    c.beginPath();
    c.moveTo(w / 2 - 14, h / 2); c.lineTo(w / 2 + 14, h / 2);
    c.moveTo(w / 2, h / 2 - 14); c.lineTo(w / 2, h / 2 + 14);
    c.stroke();
    this.gridCache = off;
    this.gridW = w;
    this.gridH = h;
  };

  Renderer.prototype.resize = function (w, h) {
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this._buildGrid(w, h);
    }
  };

  Renderer.prototype.render = function (world, vfx, overlay) {
    var ctx = this.ctx;
    var w = this.canvas.width, h = this.canvas.height;
    if (!this.gridCache || this.gridW !== w || this.gridH !== h) {
      this._buildGrid(w, h);
    }
    ctx.save();
    var shake = vfx.shakeOffset();
    ctx.translate(shake.x, shake.y);
    // Layer 1: blueprint board
    ctx.drawImage(this.gridCache, 0, 0);
    // Layer 2: speed ribbons
    vfx.drawTrails(ctx);
    // Layer 3 + 6: rings, sparks, dust
    vfx.draw(ctx);
    // Layer 4: bodies
    for (var i = 0; i < world.bodies.length; i++) {
      var b = world.bodies[i];
      if (b.isWall) continue;
      this.drawBody(ctx, b);
    }
    // Layer 5: joints / rivets
    this.drawJoints(ctx, world);
    // Layer 5b: tool overlay (preview, spring line, wind cone, eraser)
    if (overlay) overlay(ctx);
    // Layer 6: brass frame
    ctx.strokeStyle = FRAME;
    ctx.lineWidth = 3;
    ctx.strokeRect(6, 6, w - 12, h - 12);
    ctx.strokeStyle = 'rgba(201,151,63,0.35)';
    ctx.lineWidth = 1;
    ctx.strokeRect(11.5, 11.5, w - 23, h - 23);
    ctx.restore();
  };

  Renderer.prototype.drawBody = function (ctx, b) {
    ctx.save();
    ctx.translate(b.pos.x, b.pos.y);
    ctx.rotate(b.angle);
    if (b.asleep) ctx.globalAlpha = 0.92;
    switch (b.entryId) {
      case 'bearing': this._bearing(ctx, b); break;
      case 'chime': this._chime(ctx, b); break;
      case 'bumper': this._bumper(ctx, b); break;
      case 'gear': this._gear(ctx, b); break;
      case 'beam': this._beam(ctx, b); break;
      case 'slab': this._slab(ctx, b); break;
      default:
        if (b.shape === 'circle') this._bearing(ctx, b);
        else this._poly(ctx, b);
    }
    ctx.restore();
  };

  Renderer.prototype._disc = function (ctx, r, inner, outer, rim) {
    var g = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.1, 0, 0, r);
    g.addColorStop(0, inner);
    g.addColorStop(0.75, outer);
    g.addColorStop(1, rim);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, M.TAU);
    ctx.fill();
  };

  Renderer.prototype._bearing = function (ctx, b) {
    var r = b.radius;
    this._disc(ctx, r, '#f7dc9a', '#d9a441', '#6e4d14');
    ctx.strokeStyle = 'rgba(60,38,8,0.8)';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(0, 0, r - 0.75, 0, M.TAU); ctx.stroke();
    // brushed highlight arc
    ctx.strokeStyle = 'rgba(255,244,200,0.85)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, r * 0.62, Math.PI * 1.05, Math.PI * 1.55); ctx.stroke();
    // rotation spoke so spin is visible
    ctx.strokeStyle = 'rgba(110,77,20,0.7)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(r * 0.8, 0); ctx.stroke();
    ctx.fillStyle = 'rgba(110,77,20,0.8)';
    ctx.beginPath(); ctx.arc(0, 0, 2.2, 0, M.TAU); ctx.fill();
  };

  Renderer.prototype._chime = function (ctx, b) {
    var r = b.radius;
    this._disc(ctx, r, '#d7ecdc', '#7fae8a', '#33523d');
    ctx.strokeStyle = '#cfe8d4';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(0, 0, r * 0.72, 0, M.TAU); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, r * 0.45, 0, M.TAU); ctx.stroke();
    ctx.fillStyle = '#33523d';
    ctx.beginPath(); ctx.arc(0, 0, r * 0.14, 0, M.TAU); ctx.fill();
    // clapper dot marks rotation
    ctx.fillStyle = '#e8c15a';
    ctx.beginPath(); ctx.arc(r * 0.55, 0, 2.5, 0, M.TAU); ctx.fill();
  };

  Renderer.prototype._bumper = function (ctx, b) {
    var r = b.radius;
    var pulse = 0.5 + 0.5 * Math.sin(performance.now() / 280);
    this._disc(ctx, r, '#5fd3e8', '#2fb3c9', '#0f4a58');
    ctx.strokeStyle = '#9fe8f5';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, r * 0.78, 0, M.TAU); ctx.stroke();
    // glowing cyan core
    ctx.save();
    ctx.globalAlpha = 0.55 + 0.45 * pulse;
    ctx.fillStyle = '#bff4ff';
    ctx.beginPath(); ctx.arc(0, 0, r * 0.34, 0, M.TAU); ctx.fill();
    ctx.restore();
    ctx.strokeStyle = 'rgba(15,74,88,0.9)';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(0, 0, r - 0.75, 0, M.TAU); ctx.stroke();
  };

  Renderer.prototype._gear = function (ctx, b) {
    var r = b.radius;
    var teeth = 10;
    ctx.fillStyle = '#c9973f';
    ctx.strokeStyle = '#7d5c1d';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (var i = 0; i < teeth; i++) {
      var a0 = (i / teeth) * M.TAU;
      var a1 = a0 + M.TAU / teeth * 0.45;
      var a2 = a0 + M.TAU / teeth * 0.55;
      var a3 = a0 + M.TAU / teeth;
      var rOut = r, rIn = r * 0.86;
      var p = function (ang, rad) {
        return { x: Math.cos(ang) * rad, y: Math.sin(ang) * rad };
      };
      var pts = [p(a0, rIn), p(a0, rOut), p(a1, rOut), p(a1, rIn),
                 p(a2, rIn), p(a2, rOut), p(a3, rOut), p(a3, rIn)];
      for (var k = 0; k < pts.length; k++) {
        if (i === 0 && k === 0) ctx.moveTo(pts[k].x, pts[k].y);
        else ctx.lineTo(pts[k].x, pts[k].y);
      }
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    this._disc(ctx, r * 0.62, '#f2cd7e', '#c9973f', '#7d5c1d');
    ctx.fillStyle = '#10151e';
    ctx.beginPath(); ctx.arc(0, 0, r * 0.2, 0, M.TAU); ctx.fill();
    ctx.strokeStyle = '#7d5c1d';
    ctx.beginPath(); ctx.arc(0, 0, r * 0.2, 0, M.TAU); ctx.stroke();
    // direction arrow
    ctx.strokeStyle = 'rgba(16,21,30,0.85)';
    ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(0, -r * 0.38); ctx.lineTo(0, -r * 0.5); ctx.stroke();
  };

  Renderer.prototype._beam = function (ctx, b) {
    var hw = b.w / 2, hh = b.h / 2;
    var g = ctx.createLinearGradient(0, -hh, 0, hh);
    g.addColorStop(0, '#c98f4e');
    g.addColorStop(0.5, '#8a5a2b');
    g.addColorStop(1, '#5d3a17');
    ctx.fillStyle = g;
    ctx.strokeStyle = '#3d2509';
    ctx.lineWidth = 1.5;
    this._roundRect(ctx, -hw, -hh, b.w, b.h, 4);
    ctx.fill();
    ctx.stroke();
    // wood grain
    ctx.strokeStyle = 'rgba(61,37,9,0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-hw + 6, -hh * 0.35);
    ctx.bezierCurveTo(-hw * 0.3, -hh * 0.55, hw * 0.3, -hh * 0.15, hw - 6, -hh * 0.35);
    ctx.moveTo(-hw + 6, hh * 0.3);
    ctx.bezierCurveTo(-hw * 0.3, hh * 0.5, hw * 0.3, hh * 0.1, hw - 6, hh * 0.3);
    ctx.stroke();
    // brass end caps
    ctx.fillStyle = '#c9973f';
    ctx.fillRect(-hw, -hh, 5, b.h);
    ctx.fillRect(hw - 5, -hh, 5, b.h);
  };

  Renderer.prototype._slab = function (ctx, b) {
    var hw = b.w / 2, hh = b.h / 2;
    var g = ctx.createLinearGradient(0, -hh, 0, hh);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.5, '#f2ead8');
    g.addColorStop(1, '#cfc3a5');
    ctx.fillStyle = g;
    ctx.strokeStyle = '#2c4d8f';
    ctx.lineWidth = 1.5;
    this._roundRect(ctx, -hw, -hh, b.w, b.h, 3);
    ctx.fill();
    ctx.stroke();
    // cobalt hairline border
    ctx.strokeStyle = 'rgba(44,77,143,0.75)';
    ctx.lineWidth = 1;
    this._roundRect(ctx, -hw + 4, -hh + 4, b.w - 8, b.h - 8, 2);
    ctx.stroke();
    // crack hint when stressed is drawn by the overlay instead
  };

  Renderer.prototype._poly = function (ctx, b) {
    // porcelain shard: small polygon, ivory with blue edge
    ctx.fillStyle = '#f2ead8';
    ctx.strokeStyle = '#2c4d8f';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var i = 0; i < b.verts.length; i++) {
      var v = b.verts[i];
      if (i === 0) ctx.moveTo(v.x, v.y);
      else ctx.lineTo(v.x, v.y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  };

  Renderer.prototype._roundRect = function (ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h - r);
    ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x + r, y + h);
    ctx.arcTo(x, y + h, x, y + h - r, r);
    ctx.lineTo(x, y + r);
    ctx.arcTo(x, y, x + r, y, r);
    ctx.closePath();
  };

  Renderer.prototype.drawJoints = function (ctx, world) {
    for (var i = 0; i < world.joints.length; i++) {
      var j = world.joints[i];
      var a = window.Bellforge.Physics.jointWorldAnchor(j, 'A');
      var b = j.bodyB ? window.Bellforge.Physics.jointWorldAnchor(j, 'B') : j.anchorB;
      // link line for body-body hinges
      if (j.bodyB) {
        ctx.strokeStyle = 'rgba(201,151,63,0.8)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      this._rivet(ctx, a.x, a.y, 7);
      if (j.bodyB) this._rivet(ctx, b.x, b.y, 5);
    }
  };

  Renderer.prototype._rivet = function (ctx, x, y, r) {
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = '#c9973f';
    ctx.strokeStyle = '#5d3a17';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (var i = 0; i < 6; i++) {
      var ang = (i / 6) * M.TAU + Math.PI / 6;
      var px = Math.cos(ang) * r, py = Math.sin(ang) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#5d3a17';
    ctx.beginPath(); ctx.arc(0, 0, r * 0.32, 0, M.TAU); ctx.fill();
    ctx.restore();
  };

  window.Bellforge.Renderer = Renderer;
})();
