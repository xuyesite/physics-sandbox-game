// BELLFORGE — vfx.js
// Lightweight visual effects: expanding sound rings, speed ribbons,
// sparks, porcelain dust and screen shake. All particles live in pooled
// plain arrays so a big collapse does not churn the garbage collector.
(function () {
  'use strict';

  var M = window.Bellforge.Math;

  function VFX() {
    this.rings = [];    // {x,y,r,maxR,alpha,color,width}
    this.sparks = [];   // {x,y,vx,vy,life,maxLife,color,size}
    this.dust = [];     // {x,y,vx,vy,life,maxLife,size}
    this.trails = {};   // bodyId -> [{x,y}...] recent positions
    this.shakeTime = 0;
    this.shakeMag = 0;
    this.rng = M.mulberry32(0xB311F026);
  }

  VFX.prototype.ring = function (x, y, color, maxR, width) {
    // Rate-limit: a pinned chime being struck every substep would stack
    // dozens of rings into one opaque blob. Keep at most 8 rings, and
    // skip a new one when a same-colour ring is already expanding
    // nearby — the eye reads one clean ring per hit, not a pile.
    for (var i = 0; i < this.rings.length; i++) {
      var old = this.rings[i];
      if (old.color === color) {
        var dx = old.x - x, dy = old.y - y;
        if (dx * dx + dy * dy < 50 * 50 && old.r < old.maxR * 0.6) return;
      }
    }
    this.rings.push({
      x: x, y: y, r: 6, maxR: maxR || 70, alpha: 0.9,
      color: color || '#e8c15a', width: width || 2.5
    });
    if (this.rings.length > 8) this.rings.shift();
  };

  VFX.prototype.burst = function (x, y, count, color, speed) {
    for (var i = 0; i < count; i++) {
      var a = this.rng() * M.TAU;
      var sp = (speed || 260) * (0.35 + this.rng() * 0.85);
      this.sparks.push({
        x: x, y: y,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 60,
        life: 0.35 + this.rng() * 0.35, maxLife: 0.7,
        color: color || '#ffd76a', size: 1.5 + this.rng() * 2
      });
    }
  };

  VFX.prototype.puff = function (x, y, count) {
    for (var i = 0; i < count; i++) {
      var a = this.rng() * M.TAU;
      var sp = 30 + this.rng() * 90;
      this.dust.push({
        x: x, y: y,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 20,
        life: 0.5 + this.rng() * 0.5, maxLife: 1.0,
        size: 2 + this.rng() * 3
      });
    }
  };

  VFX.prototype.shake = function (mag, ms) {
    this.shakeMag = Math.max(this.shakeMag, mag || 3);
    this.shakeTime = Math.max(this.shakeTime, (ms || 120) / 1000);
  };

  VFX.prototype.recordTrail = function (body) {
    var speed = Math.sqrt(body.vel.x * body.vel.x + body.vel.y * body.vel.y);
    if (speed < 250) {
      if (this.trails[body.id]) this.trails[body.id].length = 0;
      return;
    }
    var trail = this.trails[body.id] || (this.trails[body.id] = []);
    trail.push({ x: body.pos.x, y: body.pos.y });
    if (trail.length > 14) trail.shift();
  };

  VFX.prototype.update = function (dt) {
    for (var i = this.rings.length - 1; i >= 0; i--) {
      var r = this.rings[i];
      r.r += (r.maxR - r.r) * dt * 6 + 30 * dt;
      r.alpha -= dt * 1.8;
      if (r.alpha <= 0 || r.r >= r.maxR) this.rings.splice(i, 1);
    }
    for (var j = this.sparks.length - 1; j >= 0; j--) {
      var s = this.sparks[j];
      s.life -= dt;
      s.x += s.vx * dt; s.y += s.vy * dt;
      s.vy += 500 * dt;
      if (s.life <= 0) this.sparks.splice(j, 1);
    }
    for (var k = this.dust.length - 1; k >= 0; k--) {
      var d = this.dust[k];
      d.life -= dt;
      d.x += d.vx * dt; d.y += d.vy * dt;
      d.vx *= 0.96; d.vy *= 0.96;
      if (d.life <= 0) this.dust.splice(k, 1);
    }
    if (this.shakeTime > 0) {
      this.shakeTime -= dt;
      if (this.shakeTime <= 0) this.shakeMag = 0;
    }
    if (this.sparks.length > 400) this.sparks.splice(0, this.sparks.length - 400);
    if (this.dust.length > 300) this.dust.splice(0, this.dust.length - 300);
  };

  VFX.prototype.shakeOffset = function () {
    if (this.shakeTime <= 0) return { x: 0, y: 0 };
    var m = this.shakeMag * (this.shakeTime / 0.12);
    return {
      x: (Math.random() * 2 - 1) * m,
      y: (Math.random() * 2 - 1) * m
    };
  };

  VFX.prototype.draw = function (ctx) {
    var i, r, s, d;
    // sound / shock rings, additive
    if (this.rings.length) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (i = 0; i < this.rings.length; i++) {
        r = this.rings[i];
        ctx.globalAlpha = Math.max(0, r.alpha);
        ctx.strokeStyle = r.color;
        ctx.lineWidth = r.width;
        ctx.beginPath();
        ctx.arc(r.x, r.y, r.r, 0, M.TAU);
        ctx.stroke();
      }
      ctx.restore();
    }
    // sparks
    if (this.sparks.length) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (i = 0; i < this.sparks.length; i++) {
        s = this.sparks[i];
        ctx.globalAlpha = Math.max(0, s.life / s.maxLife);
        ctx.fillStyle = s.color;
        ctx.fillRect(s.x - s.size / 2, s.y - s.size / 2, s.size, s.size * 2.4);
      }
      ctx.restore();
    }
    // porcelain dust
    if (this.dust.length) {
      ctx.save();
      for (i = 0; i < this.dust.length; i++) {
        d = this.dust[i];
        ctx.globalAlpha = Math.max(0, d.life / d.maxLife) * 0.8;
        ctx.fillStyle = '#f2ead8';
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.size, 0, M.TAU);
        ctx.fill();
      }
      ctx.restore();
    }
  };

  VFX.prototype.drawTrails = function (ctx) {
    for (var id in this.trails) {
      var trail = this.trails[id];
      if (trail.length < 2) continue;
      ctx.save();
      ctx.strokeStyle = 'rgba(217,164,65,0.55)';
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      for (var i = 1; i < trail.length; i++) {
        ctx.globalAlpha = (i / trail.length) * 0.5;
        ctx.beginPath();
        ctx.moveTo(trail[i - 1].x, trail[i - 1].y);
        ctx.lineTo(trail[i].x, trail[i].y);
        ctx.stroke();
      }
      ctx.restore();
    }
  };

  window.Bellforge.VFX = VFX;
})();
