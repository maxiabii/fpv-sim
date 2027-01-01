// physics.js - quadcopter flight dynamics (rate/acro + angle mode)
(function (root) {
  const M = root.FPVMath;

  const G = 9.81;

  function defaultParams() {
    // 5" freestyle quad, 6S
    const mass = 0.65;                 // kg
    const twr = 8.0;                   // thrust to weight
    const tMax = (mass * G * twr) / 4; // N per motor
    return {
      mass,
      armLen: 0.115,        // m, motor to CoG
      inertia: [0.0038, 0.0065, 0.0038], // pitch(X), yaw(Y), roll(Z) kg m^2
      rpmMax: 26000,        // rpm
      motorTau: 0.035,      // motor spin-up time constant (s)
      tMaxPerMotor: tMax,
      kT: tMax / Math.pow(26000 * Math.PI / 30, 2), // thrust = kT * omega^2
      kq: 0.018,            // yaw torque per N of differential thrust (m)
      dragLin: [0.30, 0.45, 0.30],   // N per m/s
      dragQuad: [0.010, 0.020, 0.010], // N per (m/s)^2
      idle: 0.055,          // idle throttle fraction
      // rate controller
      rateKp: 62, rateKi: 45, rateKd: 0.9,
      angleKp: 9.0,         // angle -> rate setpoint
      maxAngle: 55 * Math.PI / 180,
      ratesMax: 800 * Math.PI / 180, // rad/s at full stick (acro)
      expo: 0.35,
      throttleCurve: 1.0,
    };
  }

  function Quad(opts) {
    this.p = Object.assign(defaultParams(), opts || {});
    this.state = {
      pos: [0, 1, 0],
      vel: [0, 0, 0],
      q: M.qid(),
      w: [0, 0, 0],
      motors: [0, 0, 0, 0],
      rpm: [0, 0, 0, 0],
      armed: false,
      crashed: false,
      crashTime: 0,
      mode: "acro",       // 'acro' | 'angle'
      yawSetpoint: 0,
      rates: [0, 0, 0],   // commanded body rates (rad/s) x=pitch y=yaw z=roll
      throttle: 0,
      battMah: 0,
      battV: 16.8,
      flightTime: 0,
      lastImpact: 0,
      iTerm: [0, 0, 0],
      prevErr: [0, 0, 0],
    };
    this.reset([0, 1, 0], 0);
  }

  Quad.prototype.reset = function (pos, yaw) {
    const s = this.state;
    s.pos = pos.slice();
    s.vel = [0, 0, 0];
    s.q = M.qaxis([0, 1, 0], yaw || 0);
    s.w = [0, 0, 0];
    s.motors = [0, 0, 0, 0];
    s.rpm = [0, 0, 0, 0];
    s.armed = false;
    s.crashed = false;
    s.crashTime = 0;
    s.yawSetpoint = yaw || 0;
    s.iTerm = [0, 0, 0];
    s.prevErr = [0, 0, 0];
    s.flightTime = 0;
    s.battMah = 0;
    s.battV = 16.8;
    s.lastImpact = 0;
  };

  function shapeStick(x, expo) {
    // x in [-1,1] -> expo curve
    const s = Math.sign(x) || 1;
    const a = Math.abs(x);
    return s * ((1 - expo) * a + expo * a * a * a);
  }

  // cmd: {throttle 0..1, roll,pitch,yaw -1..1, mode}
  Quad.prototype.step = function (dt, cmd) {
    const P = this.p, s = this.state;
    if (s.crashed) {
      // spin down and fall
      cmd = { throttle: 0, roll: 0, pitch: 0, yaw: 0 };
      s.armed = false;
    }
    const mode = cmd.mode || s.mode;
    s.mode = mode;

    // ---- stick shaping ----
    const rp = shapeStick(M.clamp(cmd.pitch || 0, -1, 1), P.expo) * P.ratesMax;
    const rr = shapeStick(M.clamp(cmd.roll || 0, -1, 1), P.expo) * P.ratesMax;
    const ry = shapeStick(M.clamp(cmd.yaw || 0, -1, 1), P.expo) * P.ratesMax;

    // stick convention: pitch +1 = nose down (stick forward), roll +1 = roll right,
    // yaw +1 = yaw right. Body axes: +X rotation = nose up, +Y = yaw left, +Z = roll left.
    let setX = -rp, setY = -ry, setZ = -rr;

    if (mode === "angle" && s.armed) {
      // stick -> target angle, self levelling
      const tPitch = -(cmd.pitch || 0) * P.maxAngle;
      const tRoll = -(cmd.roll || 0) * P.maxAngle;
      s.yawSetpoint += (cmd.yaw || 0) * P.ratesMax * dt;
      const qDes = M.qFromEuler(tPitch, s.yawSetpoint, tRoll);
      const qErr = M.qmul(qDes, M.qconj(s.q));
      if (qErr[0] < 0) { qErr[1] = -qErr[1]; qErr[2] = -qErr[2]; qErr[3] = -qErr[3]; }
      const s2 = Math.hypot(qErr[1], qErr[2], qErr[3]);
      const ang = 2 * Math.atan2(s2, qErr[0]);
      const ax = s2 > 1e-6 ? [qErr[1] / s2, qErr[2] / s2, qErr[3] / s2] : [0, 0, 0];
      setX = ax[0] * ang * P.angleKp;
      setY = ax[1] * ang * P.angleKp;
      setZ = ax[2] * ang * P.angleKp;
      // yaw authority cap
      setY = M.clamp(setY, -P.ratesMax * 0.8, P.ratesMax * 0.8);
    } else if (mode === "angle") {
      s.yawSetpoint = M.qEuler(s.q)[1];
    }

    s.rates[0] = setX; s.rates[1] = setY; s.rates[2] = setZ;

    // ---- rate controller ----
    const maxTau = [
      2 * P.armLen * P.tMaxPerMotor,        // pitch (X)
      2 * P.kq * P.tMaxPerMotor,            // yaw   (Y)
      2 * P.armLen * P.tMaxPerMotor,        // roll  (Z)
    ];
    const w = s.w;
    const u = [0, 0, 0];
    const err = [setX - w[0], setY - w[1], setZ - w[2]];
    for (let i = 0; i < 3; i++) {
      s.iTerm[i] += err[i] * dt;
      s.iTerm[i] = M.clamp(s.iTerm[i], -3, 3);
      const dErr = (err[i] - s.prevErr[i]) / Math.max(dt, 1e-4);
      s.prevErr[i] = err[i];
      const alpha = P.rateKp * err[i] + P.rateKi * s.iTerm[i] + P.rateKd * dErr;
      // torque needed = I * alpha  -> normalised command
      u[i] = M.clamp((P.inertia[i] * alpha) / maxTau[i], -1, 1);
    }

    // ---- motor mix ----
    const thr = s.armed ? M.clamp(cmd.throttle || 0, 0, 1) : 0;
    const ux = u[0], uy = u[1], uz = u[2];
    const mix = [
      ux + uz + uy,   // FR
      ux - uz - uy,   // FL
      -ux + uz - uy,  // RR
      -ux - uz + uy,  // RL
    ];
    // air mode: pick the collective base so every motor stays inside [0,1]
    // while the differential (attitude authority) is preserved as far as possible
    const scale = 0.25;
    let mn = 0, mx = 0;
    for (let i = 0; i < 4; i++) { mn = Math.min(mn, mix[i]); mx = Math.max(mx, mix[i]); }
    const lo = -mn * scale;
    const hi = 1 - mx * scale;
    const base = M.clamp(thr, lo, hi);

    const rpmTarget = [0, 0, 0, 0];
    for (let i = 0; i < 4; i++) {
      let c = base + mix[i] * scale;
      if (s.armed) c = M.clamp(c, P.idle, 1);
      else c = 0;
      rpmTarget[i] = c * P.rpmMax;
    }

    // ---- motor dynamics ----
    const k = 1 - Math.exp(-dt / P.motorTau);
    const thrust = [0, 0, 0, 0];
    const omegaMax = (P.rpmMax * Math.PI) / 30;
    for (let i = 0; i < 4; i++) {
      s.rpm[i] += (rpmTarget[i] - s.rpm[i]) * k;
      const om = (s.rpm[i] * Math.PI) / 30;
      thrust[i] = P.kT * om * om;
    }
    s.motors = rpmTarget;

    // ---- forces & torques in body frame ----
    const L = P.armLen;
    const Tz = thrust[0] + thrust[1] + thrust[2] + thrust[3];
    const tauX = L * (thrust[0] + thrust[1] - thrust[2] - thrust[3]); // pitch
    const tauZ = L * (thrust[0] - thrust[1] + thrust[2] - thrust[3]); // roll
    const tauY = P.kq * (thrust[0] + thrust[3] - thrust[1] - thrust[2]); // yaw

    // body velocity
    const vb = M.qrot(M.qconj(s.q), s.vel);
    const dragB = [
      -(P.dragLin[0] * vb[0] + P.dragQuad[0] * vb[0] * Math.abs(vb[0])),
      -(P.dragLin[1] * vb[1] + P.dragQuad[1] * vb[1] * Math.abs(vb[1])),
      -(P.dragLin[2] * vb[2] + P.dragQuad[2] * vb[2] * Math.abs(vb[2])),
    ];
    const forceB = [dragB[0], Tz + dragB[1], dragB[2]];
    const forceW = M.qrot(s.q, forceB);
    forceW[1] -= P.mass * G;

    // ---- integrate ----
    const acc = M.vscale(forceW, 1 / P.mass);
    s.vel = M.vadd(s.vel, M.vscale(acc, dt));
    s.pos = M.vadd(s.pos, M.vscale(s.vel, dt));

    // angular: I w' = tau - w x (I w)
    const I = P.inertia;
    const tau = [tauX, tauY, tauZ];
    const gyro = [
      w[1] * I[2] * w[2] - w[2] * I[1] * w[1],
      w[2] * I[0] * w[0] - w[0] * I[2] * w[2],
      w[0] * I[1] * w[1] - w[1] * I[0] * w[0],
    ];
    const wdot = [
      (tau[0] - gyro[0]) / I[0],
      (tau[1] - gyro[1]) / I[1],
      (tau[2] - gyro[2]) / I[2],
    ];
    s.w = M.vadd(s.w, M.vscale(wdot, dt));
    s.q = M.qIntegrate(s.q, s.w, dt);

    // ---- battery / housekeeping ----
    if (s.armed) {
      s.flightTime += dt;
      let load = 0;
      for (let i = 0; i < 4; i++) load += s.rpm[i] / P.rpmMax;
      s.battMah += load * 0.65 * dt;         // rough draw, mAh
      const sag = load * 0.9;
      s.battV = M.lerp(s.battV, 16.8 - sag - s.battMah * 0.0018, 1 - Math.exp(-dt * 6));
    } else {
      s.battV = M.lerp(s.battV, 16.8, 1 - Math.exp(-dt * 2));
    }
    s.throttle = thr;
    return s;
  };

  root.FPVQuad = Quad;
  root.FPVParams = defaultParams;
  if (typeof module !== "undefined" && module.exports) module.exports = { Quad, defaultParams };
})(typeof window !== "undefined" ? window : globalThis);
