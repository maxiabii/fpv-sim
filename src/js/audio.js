// audio.js - simple motor sound (WebAudio, no assets)
(function (root) {
  function MotorAudio() {
    this.ctx = null;
    this.ready = false;
    this.muted = false;
  }

  MotorAudio.prototype.init = function () {
    if (this.ready) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;

    this.master = ctx.createGain();
    this.master.gain.value = 0.0;
    this.master.connect(ctx.destination);

    // motor tone: two saws slightly detuned + lowpass
    this.osc1 = ctx.createOscillator();
    this.osc1.type = "sawtooth";
    this.osc1.frequency.value = 120;
    this.osc2 = ctx.createOscillator();
    this.osc2.type = "square";
    this.osc2.frequency.value = 181;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = "lowpass";
    this.filter.frequency.value = 900;
    this.filter.Q.value = 3;

    this.gain = ctx.createGain();
    this.gain.gain.value = 0.0;

    this.osc1.connect(this.filter);
    this.osc2.connect(this.filter);
    this.filter.connect(this.gain);
    this.gain.connect(this.master);

    // wind noise
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * 0.5;
    this.noise = ctx.createBufferSource();
    this.noise.buffer = buf;
    this.noise.loop = true;
    this.noiseFilter = ctx.createBiquadFilter();
    this.noiseFilter.type = "bandpass";
    this.noiseFilter.frequency.value = 600;
    this.noiseFilter.Q.value = 0.7;
    this.noiseGain = ctx.createGain();
    this.noiseGain.gain.value = 0;
    this.noise.connect(this.noiseFilter);
    this.noiseFilter.connect(this.noiseGain);
    this.noiseGain.connect(this.master);

    this.osc1.start();
    this.osc2.start();
    this.noise.start();
    this.ready = true;
    this.master.gain.value = this.muted ? 0 : 0.35;
  };

  MotorAudio.prototype.update = function (rpmFraction, speed, armed, dt) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const f = 70 + rpmFraction * 320;
    this.osc1.frequency.setTargetAtTime(f, t, 0.04);
    this.osc2.frequency.setTargetAtTime(f * 1.51, t, 0.04);
    this.filter.frequency.setTargetAtTime(500 + rpmFraction * 2400, t, 0.05);
    const g = armed ? 0.05 + rpmFraction * 0.22 : 0.0;
    this.gain.gain.setTargetAtTime(g, t, 0.06);
    this.noiseGain.gain.setTargetAtTime(Math.min(0.10, speed * 0.004) * (armed ? 1 : 0.3), t, 0.1);
    this.noiseFilter.frequency.setTargetAtTime(400 + speed * 30, t, 0.1);
  };

  MotorAudio.prototype.beep = function (freq, dur, vol) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sine";
    o.frequency.value = freq;
    g.gain.value = 0;
    o.connect(g);
    g.connect(this.master);
    const t = ctx.currentTime;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol || 0.15, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (dur || 0.12));
    o.start(t);
    o.stop(t + (dur || 0.12) + 0.02);
  };

  MotorAudio.prototype.crash = function () {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const len = Math.floor(ctx.sampleRate * 0.35);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.5);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = 0.4;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = 1200;
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t);
  };

  MotorAudio.prototype.setMuted = function (m) {
    this.muted = m;
    if (this.ready) this.master.gain.value = m ? 0 : 0.35;
  };

  MotorAudio.prototype.resume = function () {
    if (this.ctx && this.ctx.state === "suspended") this.ctx.resume();
  };

  root.FPVAudio = MotorAudio;
})(typeof window !== "undefined" ? window : globalThis);
