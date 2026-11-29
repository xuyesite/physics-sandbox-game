// BELLFORGE — main.js
// Game bootstrap: fixed-step main loop, DOM control bindings, keyboard
// shortcuts, collision-event fan-out (sound + VFX + coil boost + shatter),
// snapshot/rewind, and URL parameters for deterministic screenshots
// (?preset=trebuchet&steps=180&paused=1).
(function () {
  'use strict';

  var BF = window.Bellforge;
  var M = BF.Math;
  var C = BF.Materials.CONSTANTS;

  var W = 960, H = 640;

  function Game() {
    this.canvas = document.getElementById('board');
    this.world = BF.Physics.createWorld({ width: W, height: H });
    this.renderer = new BF.Renderer(this.canvas);
    this.renderer.resize(W, H);
    this.vfx = new BF.VFX();
    this.audio = new BF.AudioEngine();
    this.tools = new BF.Tools({
      world: this.world, vfx: this.vfx, audio: this.audio, canvas: this.canvas
    });
    this.paused = true;           // start paused on the blueprint
    this.timeScale = 1;
    this.accumulator = 0;
    this.lastTime = 0;
    this.fps = 60;
    this.snapshot = null;
    this.presetId = 'carillon';
    this.autoSnapshotTaken = false;
    this._bindWorldCallbacks();
    this._bindDom();
    this._bindPointer();
    this._bindKeys();
    this.loadPreset('carillon');
    this._applyUrlParams();
    this._updateHud();
  }

  Game.prototype._bindWorldCallbacks = function () {
    var self = this;
    this.world.onShatter = function (body) {
      self._shatter(body);
    };
  };

  Game.prototype._shatter = function (body) {
    var world = this.world;
    var shards = BF.Materials.shatterVerts(world.rng, body.w, body.h);
    var entry = BF.Materials.byId('slab');
    for (var i = 0; i < shards.length; i++) {
      var verts = shards[i];
      var cx = 0, cy = 0;
      for (var k = 0; k < verts.length; k++) { cx += verts[k].x; cy += verts[k].y; }
      cx /= verts.length; cy /= verts.length;
      var local = [];
      for (var m = 0; m < verts.length; m++) {
        local.push({ x: verts[m].x - cx, y: verts[m].y - cy });
      }
      // world position of the shard centroid
      var c = Math.cos(body.angle), s = Math.sin(body.angle);
      var wx = body.pos.x + cx * c - cy * s;
      var wy = body.pos.y + cx * s + cy * c;
      var shard = BF.Physics.makeBody({
        entryId: 'slab', x: wx, y: wy, angle: body.angle,
        shape: 'poly', verts: local, w: body.w, h: body.h
      });
      shard.shatter = false; // fragments never shatter again
      shard.vel.x = body.vel.x + (world.rng() - 0.5) * 120;
      shard.vel.y = body.vel.y - 40 - world.rng() * 80;
      shard.angVel = (world.rng() - 0.5) * 6;
      BF.Physics.addBody(world, shard);
    }
    this.vfx.puff(body.pos.x, body.pos.y, 16);
    this.vfx.ring(body.pos.x, body.pos.y, '#f2ead8', 60, 2);
    this.audio.playShatter(body.pos);
    BF.Physics.removeBody(world, body);
  };

  Game.prototype.loadPreset = function (id) {
    BF.Presets.loadPreset(this.world, id);
    this.presetId = id;
    this.snapshot = BF.Presets.takeSnapshot(this.world);
    this.autoSnapshotTaken = true;
    this.paused = true;
    this.accumulator = 0;
    var sel = document.getElementById('preset');
    if (sel) sel.value = id;
    this._updateHud();
  };

  Game.prototype.setPaused = function (paused) {
    if (paused === this.paused) return;
    if (!paused) {
      // leaving pause starts a run: capture the pre-run snapshot
      this.snapshot = BF.Presets.takeSnapshot(this.world);
      this.autoSnapshotTaken = true;
    }
    this.paused = paused;
    this._updateHud();
  };

  Game.prototype.stepOnce = function () {
    this._fixedStep(C.FIXED_DT);
  };

  Game.prototype.rewind = function () {
    if (this.snapshot) {
      BF.Presets.restoreSnapshot(this.world, this.snapshot);
      this.paused = true;
      this.accumulator = 0;
      this._updateHud();
    }
  };

  Game.prototype.clearBoard = function () {
    BF.Presets.loadPreset(this.world, 'empty');
    this.presetId = 'empty';
    this.snapshot = BF.Presets.takeSnapshot(this.world);
    this.paused = true;
    this._updateHud();
  };

  Game.prototype._fixedStep = function (dt) {
    BF.Physics.step(this.world, dt);
    this._handleEvents();
    // record trails for fast bodies
    for (var i = 0; i < this.world.bodies.length; i++) {
      var b = this.world.bodies[i];
      if (!b.isWall && b.shape === 'circle') this.vfx.recordTrail(b);
    }
    this.vfx.update(dt);
  };

  Game.prototype._handleEvents = function () {
    var events = this.world.events;
    for (var i = 0; i < events.length; i++) {
      var ev = events[i];
      this.audio.playHit(ev.a, ev.b, ev.impulse, ev.point);
      var chimeBody = ev.a.sound === 'chime' ? ev.a :
        (ev.b.sound === 'chime' ? ev.b : null);
      if (chimeBody) {
        this.vfx.ring(ev.point.x, ev.point.y, '#e8c15a', 80, 2.5);
      }
      var bumper = ev.a.entryId === 'bumper' ? ev.a :
        (ev.b.entryId === 'bumper' ? ev.b : null);
      if (bumper) {
        var other = bumper === ev.a ? ev.b : ev.a;
        // coil kick: extra outward shove, capped at 950 px/s
        var dx = other.pos.x - bumper.pos.x, dy = other.pos.y - bumper.pos.y;
        var d = Math.sqrt(dx * dx + dy * dy) || 1;
        var along = other.vel.x * dx / d + other.vel.y * dy / d;
        var boost = Math.min(320, Math.max(0, 950 - along));
        if (boost > 0 && !other.isStatic) {
          other.vel.x += dx / d * boost;
          other.vel.y += dy / d * boost;
          BF.Physics.wake(other);
        }
        this.vfx.ring(bumper.pos.x, bumper.pos.y, '#2fb3c9', 90, 3);
        this.audio.playHit(ev.a, ev.b, ev.impulse, ev.point);
      }
      if (ev.impulse > 500) {
        var metal = ev.a.sound === 'brass' || ev.b.sound === 'brass';
        if (metal) this.vfx.burst(ev.point.x, ev.point.y, 8, '#ffd76a', 300);
      }
    }
  };

  // --- main loop ---
  Game.prototype.frame = function (t) {
    var self = this;
    requestAnimationFrame(function (nt) { self.frame(nt); });
    var frameDt = Math.min(0.05, (t - this.lastTime) / 1000 || 0.016);
    this.lastTime = t;
    this.fps = this.fps * 0.95 + (1 / Math.max(frameDt, 1e-4)) * 0.05;
    if (!this.paused) {
      this.accumulator += frameDt * this.timeScale;
      var steps = 0;
      while (this.accumulator >= C.FIXED_DT && steps < 5) {
        this._fixedStep(C.FIXED_DT);
        this.accumulator -= C.FIXED_DT;
        steps++;
      }
      if (steps === 5) this.accumulator = 0; // drop backlog, never spiral
    }
    this.tools.update(frameDt);
    var self2 = this;
    this.renderer.render(this.world, this.vfx, function (ctx) {
      self2.tools.drawOverlay(ctx);
    });
    this._updateHud();
  };

  Game.prototype.start = function () {
    var self = this;
    this.lastTime = performance.now();
    requestAnimationFrame(function (t) { self.frame(t); });
  };

  // --- URL params for deterministic screenshots ---
  // ?preset=trebuchet&steps=180&paused=1&gravity=1&timescale=0.25
  Game.prototype._applyUrlParams = function () {
    var q = new URLSearchParams(window.location.search);
    var preset = q.get('preset');
    if (preset) this.loadPreset(preset);
    var g = parseFloat(q.get('gravity') || '');
    if (!isNaN(g)) this.setGravity(g);
    var ts = parseFloat(q.get('timescale') || '');
    if (!isNaN(ts)) this.setTimeScale(ts);
    var steps = parseInt(q.get('steps') || '', 10);
    if (!isNaN(steps) && steps > 0) {
      for (var i = 0; i < steps; i++) this._fixedStep(C.FIXED_DT);
    }
    if (q.get('paused') === '1' || q.get('paused') === 'true') {
      this.paused = true;
    } else if (steps > 0) {
      this.paused = false;
    }
    // tool / object preselect for staged shots
    var tool = q.get('tool');
    if (tool) this.tools.setTool(tool);
    var obj = q.get('object');
    if (obj) this.tools.setObject(obj);
  };

  // --- controls ---
  Game.prototype.setGravity = function (scale) {
    this.world.gravityScale = M.clamp(scale, -2, 2);
    // gravity changes wake everything
    for (var i = 0; i < this.world.bodies.length; i++) {
      BF.Physics.wake(this.world.bodies[i]);
    }
    var slider = document.getElementById('gravity');
    if (slider) slider.value = String(this.world.gravityScale);
    this._updateHud();
  };

  Game.prototype.setTimeScale = function (scale) {
    this.timeScale = scale;
    var buttons = document.querySelectorAll('[data-timescale]');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].classList.toggle('active',
        parseFloat(buttons[i].getAttribute('data-timescale')) === scale);
    }
    this._updateHud();
  };

  Game.prototype.setMuted = function (muted) {
    this.audio.ensure();
    this.audio.setMuted(muted);
    var btn = document.getElementById('mute');
    if (btn) btn.textContent = muted ? 'Sound: off (M)' : 'Sound: on (M)';
    this._updateHud();
  };

  Game.prototype.reverseGear = function () {
    for (var i = 0; i < this.world.bodies.length; i++) {
      var b = this.world.bodies[i];
      if (b.motor) b.motorDir *= -1;
    }
  };

  Game.prototype._updateHud = function () {
    var hud = document.getElementById('hud');
    if (!hud) return;
    var count = 0;
    for (var i = 0; i < this.world.bodies.length; i++) {
      if (!this.world.bodies[i].isWall) count++;
    }
    var g = this.world.gravityScale;
    var gLabel = g === 0 ? '0g (Zero-G)' : (g > 0 ? g.toFixed(2) + 'g' : g.toFixed(2) + 'g');
    hud.textContent =
      'Bodies ' + count +
      '  ·  FPS ' + Math.round(this.fps) +
      '  ·  Gravity ' + gLabel +
      '  ·  Time ' + this.timeScale + 'x' +
      '  ·  ' + (this.paused ? 'PAUSED — build now, Space to run' : 'RUNNING — Space to pause');
    var playBtn = document.getElementById('play');
    if (playBtn) playBtn.textContent = this.paused ? '▶ Run (Space)' : '⏸ Pause (Space)';
    var gravVal = document.getElementById('gravity-val');
    if (gravVal) gravVal.textContent = gLabel;
  };

  Game.prototype._bindDom = function () {
    var self = this;
    var $ = function (id) { return document.getElementById(id); };
    var play = $('play');
    if (play) play.addEventListener('click', function () {
      self.audio.ensure();
      self.setPaused(!self.paused);
    });
    var stepBtn = $('step');
    if (stepBtn) stepBtn.addEventListener('click', function () {
      if (self.paused) self.stepOnce();
    });
    var rewind = $('rewind');
    if (rewind) rewind.addEventListener('click', function () { self.rewind(); });
    var mute = $('mute');
    if (mute) mute.addEventListener('click', function () {
      self.setMuted(!self.audio.muted);
    });
    var clearBtn = $('clear');
    if (clearBtn) clearBtn.addEventListener('click', function () { self.clearBoard(); });
    var preset = $('preset');
    if (preset) preset.addEventListener('change', function () {
      self.loadPreset(preset.value);
    });
    var gravity = $('gravity');
    if (gravity) gravity.addEventListener('input', function () {
      self.setGravity(parseFloat(gravity.value));
    });
    var gravBtns = document.querySelectorAll('[data-gravity]');
    for (var i = 0; i < gravBtns.length; i++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          self.setGravity(parseFloat(btn.getAttribute('data-gravity')));
        });
      })(gravBtns[i]);
    }
    var tsBtns = document.querySelectorAll('[data-timescale]');
    for (var j = 0; j < tsBtns.length; j++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          self.setTimeScale(parseFloat(btn.getAttribute('data-timescale')));
        });
      })(tsBtns[j]);
    }
    // palette: object buttons
    var objBtns = document.querySelectorAll('[data-object]');
    for (var k = 0; k < objBtns.length; k++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          self.audio.ensure();
          self.tools.setObject(btn.getAttribute('data-object'));
          self._markPalette();
        });
      })(objBtns[k]);
    }
    // tool buttons
    var toolBtns = document.querySelectorAll('[data-tool]');
    for (var m = 0; m < toolBtns.length; m++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          self.audio.ensure();
          self.tools.setTool(btn.getAttribute('data-tool'));
          self._markPalette();
        });
      })(toolBtns[m]);
    }
    this._markPalette();
  };

  Game.prototype._markPalette = function () {
    var objBtns = document.querySelectorAll('[data-object]');
    for (var i = 0; i < objBtns.length; i++) {
      objBtns[i].classList.toggle('active',
        this.tools.tool === 'place' &&
        objBtns[i].getAttribute('data-object') === this.tools.objectId);
    }
    var toolBtns = document.querySelectorAll('[data-tool]');
    for (var j = 0; j < toolBtns.length; j++) {
      toolBtns[j].classList.toggle('active',
        toolBtns[j].getAttribute('data-tool') === this.tools.tool);
    }
    var hint = document.getElementById('hint');
    if (hint) {
      var entry = BF.Materials.byId(this.tools.objectId);
      if (this.tools.tool === 'place' && entry) {
        hint.textContent = entry.name + ' — ' + entry.blurb +
          ' Click to place. Q/E rotate, wheel resizes chimes.';
      } else if (this.tools.tool === 'grab') {
        hint.textContent = 'Grab & Fling — drag any part, fling it across the board.';
      } else if (this.tools.tool === 'rivet') {
        hint.textContent = 'Rivet — click one part to pin it, two overlapping parts to hinge them, a rivet to remove it.';
      } else if (this.tools.tool === 'wind') {
        hint.textContent = 'Wind Bellows — press and drag to blow a cone of air.';
      } else if (this.tools.tool === 'shock') {
        hint.textContent = 'Shockwave Mallet — click to detonate a radial blast (R 220).';
      } else if (this.tools.tool === 'erase') {
        hint.textContent = 'Eraser — click or sweep to delete parts and rivets.';
      }
    }
  };

  Game.prototype._bindPointer = function () {
    var self = this;
    var canvas = this.canvas;
    function toCanvas(e) {
      var rect = canvas.getBoundingClientRect();
      return {
        x: (e.clientX - rect.left) * (W / rect.width),
        y: (e.clientY - rect.top) * (H / rect.height)
      };
    }
    canvas.addEventListener('pointerdown', function (e) {
      self.audio.ensure();
      canvas.setPointerCapture(e.pointerId);
      var p = toCanvas(e);
      self.tools.down(p.x, p.y);
      e.preventDefault();
    });
    canvas.addEventListener('pointermove', function (e) {
      var p = toCanvas(e);
      self.tools.move(p.x, p.y);
    });
    canvas.addEventListener('pointerup', function (e) {
      var p = toCanvas(e);
      self.tools.up(p.x, p.y);
    });
    canvas.addEventListener('wheel', function (e) {
      e.preventDefault();
      if (self.tools.tool === 'place') {
        var entry = BF.Materials.byId(self.tools.objectId);
        if (entry && entry.radiusSizes) self.tools.cycleSize(e.deltaY > 0 ? 1 : -1);
        else self.tools.rotate(e.deltaY > 0 ? 1 : -1);
      }
    }, { passive: false });
    canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  };

  Game.prototype._bindKeys = function () {
    var self = this;
    window.addEventListener('keydown', function (e) {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
      var k = e.key;
      if (k === ' ') { e.preventDefault(); self.audio.ensure(); self.setPaused(!self.paused); }
      else if (k === '.') { if (self.paused) self.stepOnce(); }
      else if (k === 'z' || k === 'Z') { self.rewind(); }
      else if (k === 'm' || k === 'M') { self.setMuted(!self.audio.muted); }
      else if (k === 'r' || k === 'R') { self.reverseGear(); }
      else if (k === 'q' || k === 'Q') { self.tools.rotate(-1); }
      else if (k === 'e' || k === 'E') { self.tools.rotate(1); }
      else if (k === '1') { self.tools.setTool('grab'); self._markPalette(); }
      else if (k === '2') { self.tools.setTool('rivet'); self._markPalette(); }
      else if (k === '3') { self.tools.setTool('wind'); self._markPalette(); }
      else if (k === '4') { self.tools.setTool('shock'); self._markPalette(); }
      else if (k === '5') { self.tools.setTool('erase'); self._markPalette(); }
      else if (k === 'Escape') { self.tools.setTool('place'); self._markPalette(); }
    });
  };

  // boot once the DOM is ready (scripts are deferred, so this is immediate)
  var game = new Game();
  game.start();
  window.Bellforge.game = game;
  window.__bellforge = game; // headless-test hook
})();
