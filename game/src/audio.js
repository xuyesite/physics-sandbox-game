// BELLFORGE — audio.js
// Fully procedural Web Audio collision sounds. Zero audio files.
// The AudioContext is created lazily on the first user gesture, as
// browsers require; every voice is a short-lived oscillator/noise node
// graph capped at 16 concurrent voices behind a compressor.
(function () {
  'use strict';

  var PENTA = [293.7, 329.6, 370.0, 440.0, 493.9, 587.3, 659.3, 740.0];
  var MAX_VOICES = 16;
  var MIN_IMPULSE = 28;     // hits softer than this stay silent
  var PAIR_COOLDOWN_MS = 45;

  function AudioEngine() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this.volume = 0.8;
    this.activeVoices = 0;
    this.pairCooldown = {};  // "minId:maxId" -> last ms
  }

  AudioEngine.prototype.ensure = function () {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return true;
    }
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    this.ctx = new AC();
    var comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 20;
    comp.ratio.value = 8;
    comp.attack.value = 0.003;
    comp.release.value = 0.18;
    comp.connect(this.ctx.destination);
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(comp);
    return true;
  };

  AudioEngine.prototype.setMuted = function (muted) {
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : this.volume;
  };

  AudioEngine.prototype.setVolume = function (v) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master && !this.muted) this.master.gain.value = this.volume;
  };

  AudioEngine.prototype._gate = function (a, b, impulse) {
    if (!this.ctx || this.muted) return false;
    if (impulse < MIN_IMPULSE) return false;
    if (this.activeVoices >= MAX_VOICES) return false;
    var key = Math.min(a.id, b.id) + ':' + Math.max(a.id, b.id);
    var now = performance.now();
    if (this.pairCooldown[key] && now - this.pairCooldown[key] < PAIR_COOLDOWN_MS) {
      return false;
    }
    this.pairCooldown[key] = now;
    return true;
  };

  AudioEngine.prototype._track = function (node, stopAt) {
    var self = this;
    this.activeVoices++;
    node.onended = function () { self.activeVoices--; };
    try { node.start(); } catch (e) { this.activeVoices--; return; }
    if (stopAt) node.stop(stopAt);
  };

  AudioEngine.prototype._noiseBuffer = function (seconds) {
    var len = Math.max(1, Math.floor(this.ctx.sampleRate * seconds));
    var buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    var data = buf.getChannelData(0);
    for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  };

  // kind: 'chime' | 'brass' | 'wood' | 'porcelain' | 'coil'
  // opts: { impulse, size (radius or area proxy), pitch }
  AudioEngine.prototype.playHit = function (a, b, impulse, point) {
    if (!this._gate(a, b, impulse)) return;
    // The louder / harder body decides the sound; chime wins ties.
    var body = (a.sound === 'chime' || b.sound === 'chime')
      ? (a.sound === 'chime' ? a : b)
      : (impulse > 0 && a.invMass <= b.invMass ? a : b);
    var kind = body.sound || 'brass';
    var loud = Math.min(1, impulse / 900);
    var size = body.radius || Math.sqrt((body.w || 40) * (body.h || 20));
    if (kind === 'chime') this._chime(size, loud);
    else if (kind === 'wood') this._wood(loud);
    else if (kind === 'porcelain') this._porcelain(loud, false);
    else if (kind === 'coil') this._coil(loud);
    else this._brass(loud);
  };

  AudioEngine.prototype.playShock = function () {
    if (!this.ctx || this.muted) return;
    if (this.activeVoices >= MAX_VOICES) return;
    this._wood(1);
    this._coil(0.8);
  };

  AudioEngine.prototype.playShatter = function (point) {
    if (!this.ctx || this.muted) return;
    if (this.activeVoices >= MAX_VOICES) return;
    this._porcelain(1, true);
  };

  AudioEngine.prototype._chime = function (radius, loud) {
    var ctx = this.ctx, t0 = ctx.currentTime;
    // Bigger bell => lower note: map radius 18..40 across the scale.
    var idx = Math.max(0, Math.min(PENTA.length - 1,
      Math.round((40 - radius) / 22 * (PENTA.length - 1))));
    var f0 = PENTA[idx];
    var decay = 0.9 + loud * 0.9;
    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(0.12 + 0.35 * loud, t0 + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + decay);
    gain.connect(this.master);
    var partials = [[1, 1], [2.0, 0.55], [2.76, 0.35], [4.07, 0.18]];
    for (var i = 0; i < partials.length; i++) {
      var osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f0 * partials[i][0];
      var g = ctx.createGain();
      g.gain.value = partials[i][1];
      osc.connect(g); g.connect(gain);
      this._track(osc, t0 + decay + 0.05);
    }
  };

  AudioEngine.prototype._brass = function (loud) {
    var ctx = this.ctx, t0 = ctx.currentTime;
    // short band-passed noise click
    var src = ctx.createBufferSource();
    src.buffer = this._noiseBuffer(0.08);
    var bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2400;
    bp.Q.value = 1.2;
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.25 * loud + 0.05, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.08);
    src.connect(bp); bp.connect(g); g.connect(this.master);
    this._track(src, t0 + 0.09);
    // high ping
    var osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = 1800 + Math.random() * 1200;
    var g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.10 * loud + 0.02, t0);
    g2.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.08);
    osc.connect(g2); g2.connect(this.master);
    this._track(osc, t0 + 0.09);
  };

  AudioEngine.prototype._wood = function (loud) {
    var ctx = this.ctx, t0 = ctx.currentTime;
    var src = ctx.createBufferSource();
    src.buffer = this._noiseBuffer(0.09);
    var lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 700;
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.30 * loud + 0.05, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.09);
    src.connect(lp); lp.connect(g); g.connect(this.master);
    this._track(src, t0 + 0.10);
    var osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(220, t0);
    osc.frequency.exponentialRampToValueAtTime(95, t0 + 0.09);
    var g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.14 * loud + 0.02, t0);
    g2.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.09);
    osc.connect(g2); g2.connect(this.master);
    this._track(osc, t0 + 0.10);
  };

  AudioEngine.prototype._porcelain = function (loud, shatter) {
    var ctx = this.ctx, t0 = ctx.currentTime;
    if (!shatter) {
      var osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = 3400;
      var g = ctx.createGain();
      g.gain.setValueAtTime(0.10 * loud + 0.02, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.12);
      osc.connect(g); g.connect(this.master);
      this._track(osc, t0 + 0.13);
      return;
    }
    // shatter: four staggered micro-pings + crisp noise burst
    var freqs = [2800, 3600, 4400, 5200];
    for (var i = 0; i < freqs.length; i++) {
      var o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = freqs[i];
      var gg = ctx.createGain();
      var start = t0 + i * 0.02;
      gg.gain.setValueAtTime(0.0001, start);
      gg.gain.exponentialRampToValueAtTime(0.12, start + 0.005);
      gg.gain.exponentialRampToValueAtTime(0.0001, start + 0.18);
      o.connect(gg); gg.connect(this.master);
      this._track(o, start + 0.20);
    }
    var src = ctx.createBufferSource();
    src.buffer = this._noiseBuffer(0.12);
    var bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 4200;
    bp.Q.value = 0.8;
    var g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.22, t0);
    g2.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.12);
    src.connect(bp); bp.connect(g2); g2.connect(this.master);
    this._track(src, t0 + 0.13);
  };

  AudioEngine.prototype._coil = function (loud) {
    var ctx = this.ctx, t0 = ctx.currentTime;
    var osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(180, t0);
    osc.frequency.exponentialRampToValueAtTime(640, t0 + 0.14);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.16 * loud + 0.03, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.14);
    osc.connect(g); g.connect(this.master);
    this._track(osc, t0 + 0.15);
  };

  window.Bellforge.AudioEngine = AudioEngine;
})();
