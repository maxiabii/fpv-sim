// math.js - small vec3/quat/mat4 helpers (no dependencies)
(function (root) {
  const M = {};
  M.clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  M.lerp = (a, b, t) => a + (b - a) * t;
  M.DEG = Math.PI / 180;

  // ---- vec3 (plain arrays) ----
  M.v3 = (x, y, z) => [x || 0, y || 0, z || 0];
  M.vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  M.vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  M.vscale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  M.vlen = (a) => Math.hypot(a[0], a[1], a[2]);
  M.vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  M.vcross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  M.vnorm = (a) => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  };

  // ---- quaternion [w,x,y,z] ----
  M.qid = () => [1, 0, 0, 0];
  M.qmul = (a, b) => [
    a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
    a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
    a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
  ];
  M.qnorm = (q) => {
    const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
    return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
  };
  M.qconj = (q) => [q[0], -q[1], -q[2], -q[3]];
  M.qaxis = (axis, ang) => {
    const h = ang * 0.5;
    const s = Math.sin(h);
    const n = M.vnorm(axis);
    return [Math.cos(h), n[0] * s, n[1] * s, n[2] * s];
  };
  // rotate vector by quaternion
  M.qrot = (q, v) => {
    const [w, x, y, z] = q;
    const tx = 2 * (y * v[2] - z * v[1]);
    const ty = 2 * (z * v[0] - x * v[2]);
    const tz = 2 * (x * v[1] - y * v[0]);
    return [
      v[0] + w * tx + (y * tz - z * ty),
      v[1] + w * ty + (z * tx - x * tz),
      v[2] + w * tz + (x * ty - y * tx),
    ];
  };
  // integrate body rate into attitude
  M.qIntegrate = (q, w, dt) => {
    const dq = [0, w[0] * 0.5 * dt, w[1] * 0.5 * dt, w[2] * 0.5 * dt];
    const nq = [
      q[0] + (dq[0] * q[0] - dq[1] * q[1] - dq[2] * q[2] - dq[3] * q[3]),
      q[1] + (dq[0] * q[1] + dq[1] * q[0] + dq[2] * q[3] - dq[3] * q[2]),
      q[2] + (dq[0] * q[2] - dq[1] * q[3] + dq[2] * q[0] + dq[3] * q[1]),
      q[3] + (dq[0] * q[3] + dq[1] * q[2] - dq[2] * q[1] + dq[3] * q[0]),
    ];
    return M.qnorm(nq);
  };
  // row-major 3x3 from quaternion
  M.qmat3 = (q) => {
    const [w, x, y, z] = q;
    return [
      1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
      2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
      2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y),
    ];
  };
  // euler from quaternion (radians): [pitch(nose up +), yaw(+ = left), roll(+ = right side up)]
  M.qEuler = (q) => {
    const f = M.qrot(q, [0, 0, -1]);
    const r = M.qrot(q, [1, 0, 0]);
    const u = M.qrot(q, [0, 1, 0]);
    const pitch = Math.asin(M.clamp(f[1], -1, 1));
    const yaw = Math.atan2(-f[0], -f[2]);
    const roll = Math.atan2(r[1], u[1]);
    return [pitch, yaw, roll];
  };
  // quaternion from euler (pitch X, yaw Y, roll Z), radians
  M.qFromEuler = (pitch, yaw, roll) => {
    const qx = M.qaxis([1, 0, 0], pitch);
    const qy = M.qaxis([0, 1, 0], yaw);
    const qz = M.qaxis([0, 0, 1], roll);
    return M.qmul(M.qmul(qy, qx), qz);
  };

  // ---- mat4 (column major, WebGL) ----
  M.m4 = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  M.m4mul = (a, b, out) => {
    out = out || new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        out[c * 4 + r] =
          a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      }
    }
    return out;
  };
  M.m4perspective = (fovy, aspect, near, far) => {
    const f = 1 / Math.tan(fovy / 2);
    const nf = 1 / (near - far);
    return new Float32Array([
      f / aspect, 0, 0, 0,
      0, f, 0, 0,
      0, 0, (far + near) * nf, -1,
      0, 0, 2 * far * near * nf, 0,
    ]);
  };
  // view matrix from camera position + orientation quaternion
  M.m4view = (pos, q) => {
    const R = M.qmat3(q);
    return new Float32Array([
      R[0], R[1], R[2], 0,
      R[3], R[4], R[5], 0,
      R[6], R[7], R[8], 0,
      -(R[0] * pos[0] + R[3] * pos[1] + R[6] * pos[2]),
      -(R[1] * pos[0] + R[4] * pos[1] + R[7] * pos[2]),
      -(R[2] * pos[0] + R[5] * pos[1] + R[8] * pos[2]),
      1,
    ]);
  };
  // model matrix from position + quaternion + uniform scale
  M.m4model = (pos, q, s) => {
    const R = M.qmat3(q);
    const k = s === undefined ? 1 : s;
    return new Float32Array([
      R[0] * k, R[1] * k, R[2] * k, 0,
      R[3] * k, R[4] * k, R[5] * k, 0,
      R[6] * k, R[7] * k, R[8] * k, 0,
      pos[0], pos[1], pos[2], 1,
    ]);
  };

  M.rng = (seed) => {
    let s = seed >>> 0 || 1;
    return () => {
      s ^= s << 13; s >>>= 0;
      s ^= s >> 17;
      s ^= s << 5; s >>>= 0;
      return s / 4294967296;
    };
  };

  root.FPVMath = M;
  if (typeof module !== "undefined" && module.exports) module.exports = M;
})(typeof window !== "undefined" ? window : globalThis);
