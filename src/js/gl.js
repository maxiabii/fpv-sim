// gl.js - minimal WebGL renderer for the FPV sim
(function (root) {
  const M = root.FPVMath;

  const VS_WORLD = `
  attribute vec3 aPos;
  attribute vec3 aNormal;
  attribute vec2 aUV;
  attribute vec4 aColAO;
  uniform mat4 uMVP;
  uniform vec3 uCamPos;
  uniform vec3 uSunDir;
  uniform float uFogDensity;
  varying vec2 vUV;
  varying vec3 vTint;
  varying float vFog;
  void main() {
    vec3 n = normalize(aNormal);
    float ndl = max(dot(n, uSunDir), 0.0);
    float light = 0.80 + 0.30 * ndl;
    vTint = aColAO.rgb * aColAO.a * light;
    vUV = aUV;
    float d = length(aPos - uCamPos);
    float f = d * uFogDensity;
    vFog = 1.0 - exp(-f * f);
    gl_Position = uMVP * vec4(aPos, 1.0);
  }`;

  const FS_WORLD = `
  precision mediump float;
  uniform sampler2D uTex;
  uniform vec3 uFogColor;
  varying vec2 vUV;
  varying vec3 vTint;
  varying float vFog;
  void main() {
    vec4 t = texture2D(uTex, vUV);
    vec3 c = t.rgb * vTint;
    gl_FragColor = vec4(mix(c, uFogColor, clamp(vFog, 0.0, 1.0)), 1.0);
  }`;

  const VS_SKY = `
  attribute vec2 aPos;
  uniform vec3 uCamRight, uCamUp, uCamFwd;
  uniform vec2 uTanHalf;
  uniform vec3 uSunDir;
  varying vec3 vDir;
  void main() {
    vDir = normalize(uCamFwd + uCamRight * (aPos.x * uTanHalf.x) + uCamUp * (aPos.y * uTanHalf.y));
    gl_Position = vec4(aPos, 0.999, 1.0);
  }`;

  const FS_SKY = `
  precision mediump float;
  uniform vec3 uZenith, uHorizon, uSunDir;
  varying vec3 vDir;
  void main() {
    vec3 d = normalize(vDir);
    float h = clamp(d.y, -1.0, 1.0);
    float t = pow(clamp(h * 1.25 + 0.08, 0.0, 1.0), 0.55);
    vec3 c = mix(uHorizon, uZenith, t);
    float sun = max(dot(d, uSunDir), 0.0);
    c += vec3(1.0, 0.92, 0.72) * pow(sun, 48.0) * 0.55;
    c += vec3(1.0, 0.85, 0.6) * pow(sun, 6.0) * 0.10;
    gl_FragColor = vec4(c, 1.0);
  }`;

  const VS_UNLIT = `
  attribute vec3 aPos;
  attribute vec4 aCol;
  uniform mat4 uMVP;
  uniform mat4 uModel;
  uniform vec3 uCamPos;
  uniform float uFogDensity;
  varying vec4 vCol;
  varying float vFog;
  void main() {
    vCol = aCol;
    vec3 wp = (uModel * vec4(aPos, 1.0)).xyz;
    float d = length(wp - uCamPos);
    float f = d * uFogDensity;
    vFog = 1.0 - exp(-f * f);
    gl_Position = uMVP * vec4(aPos, 1.0);
  }`;

  const FS_UNLIT = `
  precision mediump float;
  varying vec4 vCol;
  varying float vFog;
  uniform float uAlpha;
  uniform vec3 uTint;
  uniform vec3 uFogColor;
  void main() {
    vec3 c = mix(vCol.rgb * uTint, uFogColor, clamp(vFog, 0.0, 1.0));
    gl_FragColor = vec4(c, vCol.a * uAlpha);
  }`;

  function compile(gl, type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      throw new Error("shader: " + gl.getShaderInfoLog(s) + "\n" + src);
    }
    return s;
  }

  function program(gl, vs, fs, attribs) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error("link: " + gl.getProgramInfoLog(p));
    const o = { prog: p, a: {}, u: {} };
    for (const a of attribs) o.a[a] = gl.getAttribLocation(p, a);
    const nu = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < nu; i++) {
      const info = gl.getActiveUniform(p, i);
      const name = info.name.replace(/\[0\]$/, "");
      o.u[name] = gl.getUniformLocation(p, name);
    }
    return o;
  }

  function Renderer(canvas) {
    const gl = canvas.getContext("webgl", { antialias: true, alpha: false, powerPreference: "high-performance" })
      || canvas.getContext("experimental-webgl");
    if (!gl) throw new Error("WebGL not available");
    this.gl = gl;
    this.canvas = canvas;

    this.pWorld = program(gl, VS_WORLD, FS_WORLD, ["aPos", "aNormal", "aUV", "aColAO"]);
    this.pSky = program(gl, VS_SKY, FS_SKY, ["aPos"]);
    this.pUnlit = program(gl, VS_UNLIT, FS_UNLIT, ["aPos", "aCol"]);

    // fullscreen triangle strip
    this.skyBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.skyBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    this.chunks = [];
    this.gates = [];
    this.groundQuad = null;
    this.droneMesh = null;
    this.uintExt = !!gl.getExtension("OES_element_index_uint");
  }

  Renderer.prototype.makeTexture = function (canvas) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.tex = tex;
    return tex;
  };

  Renderer.prototype.uploadWorld = function (world) {
    const gl = this.gl;
    const P = this.pWorld;
    this.chunks = world.chunks.map((c) => {
      const vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, c.positions, gl.STATIC_DRAW);
      const nbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, nbo);
      gl.bufferData(gl.ARRAY_BUFFER, c.normals, gl.STATIC_DRAW);
      const ubo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, ubo);
      gl.bufferData(gl.ARRAY_BUFFER, c.uvs, gl.STATIC_DRAW);
      const cbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, cbo);
      gl.bufferData(gl.ARRAY_BUFFER, c.colors, gl.STATIC_DRAW);
      const ibo = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, c.indices, gl.STATIC_DRAW);
      const cxm = (c.min[0] + c.max[0]) / 2, cym = (c.min[1] + c.max[1]) / 2, czm = (c.min[2] + c.max[2]) / 2;
      const rad = Math.hypot(c.max[0] - c.min[0], c.max[1] - c.min[1], c.max[2] - c.min[2]) / 2;
      return { vbo, nbo, ubo, cbo, ibo, count: c.indices.length, center: [cxm, cym, czm], radius: rad, min: c.min, max: c.max };
    });
    this.gates = world.gates;
    this.world = world;
  };

  // build a big tiled ground grid to hide the world edge (kept below the voxel ground)
  Renderer.prototype.buildGroundPlane = function (tileId) {
    const gl = this.gl;
    const R = 520, N = 14, y = -0.45;
    const positions = [], normals = [], uvs = [], colors = [], indices = [];
    const G = 8, s = 1 / G, inset = 0.5 / 256;
    const u0 = (tileId % G) * s + inset, v0 = Math.floor(tileId / G) * s + inset;
    const u1 = u0 + s - 2 * inset, v1 = v0 + s - 2 * inset;
    const reps = 140;
    let v = 0;
    for (let i = 0; i <= N; i++) {
      for (let j = 0; j <= N; j++) {
        const fx = -R + (2 * R * i) / N;
        const fz = -R + (2 * R * j) / N;
        positions.push(fx, y, fz);
        normals.push(0, 1, 0);
        uvs.push(u0 + (u1 - u0) * (i / N) * reps, v0 + (v1 - v0) * (j / N) * reps);
        colors.push(96, 140, 72, 215);
      }
    }
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        const a = i * (N + 1) + j, b = (i + 1) * (N + 1) + j;
        indices.push(a, b, b + 1, a, b + 1, a + 1);
      }
    }
    const buf = (arr, type) => {
      const bb = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, bb);
      gl.bufferData(gl.ARRAY_BUFFER, type ? new type(arr) : new Float32Array(arr), gl.STATIC_DRAW);
      return bb;
    };
    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);
    this.groundQuad = {
      vbo: buf(positions), nbo: buf(normals), ubo: buf(uvs), cbo: buf(colors, Uint8Array),
      ibo, count: indices.length,
    };
  };

  Renderer.prototype.buildGates = function (radius) {
    const gl = this.gl;
    const segs = 28, tubeSegs = 6;
    const pos = [], col = [], ind = [];
    let v = 0;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      for (let j = 0; j < tubeSegs; j++) {
        const b = (j / tubeSegs) * Math.PI * 2;
        const cb = Math.cos(b), sb = Math.sin(b);
        const rr = radius + 0.16 * cb;
        pos.push(ca * rr, sa * rr, 0.16 * sb);
        col.push(255, 255, 255, 255);
      }
    }
    for (let i = 0; i < segs; i++) {
      for (let j = 0; j < tubeSegs; j++) {
        const i2 = (i + 1) % segs, j2 = (j + 1) % tubeSegs;
        const a = i * tubeSegs + j, b = i2 * tubeSegs + j, c = i2 * tubeSegs + j2, d = i * tubeSegs + j2;
        ind.push(a, b, c, a, c, d);
      }
    }
    const mk = (arr, T) => {
      const bb = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, bb);
      gl.bufferData(gl.ARRAY_BUFFER, T ? new T(arr) : new Float32Array(arr), gl.STATIC_DRAW);
      return bb;
    };
    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ind), gl.STATIC_DRAW);
    this.gateMesh = { vbo: mk(pos), cbo: mk(col, Uint8Array), ibo, count: ind.length };
  };

  Renderer.prototype.buildDrone = function () {
    const gl = this.gl;
    const pos = [], col = [], ind = [];
    let v = 0;
    const push = (x0, y0, z0, x1, y1, z1, r, g, b) => {
      const faces = [
        [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]],
        [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]],
        [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]],
        [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]],
        [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
        [[x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]],
      ];
      for (const f of faces) {
        for (const p of f) { pos.push(p[0], p[1], p[2]); col.push(r, g, b, 255); }
        ind.push(v, v + 1, v + 2, v, v + 2, v + 3);
        v += 4;
      }
    };
    // body
    push(-0.045, -0.012, -0.075, 0.045, 0.028, 0.075, 34, 37, 42);
    // top plate
    push(-0.035, 0.028, -0.05, 0.035, 0.036, 0.05, 52, 56, 62);
    // arms (X layout, 0.115 arm length)
    const L = 0.115;
    const arm = (dx, dz) => {
      const steps = 5;
      for (let i = 0; i < steps; i++) {
        const t0 = i / steps, t1 = (i + 1) / steps;
        const x0 = dx * L * t0, x1 = dx * L * t1;
        const z0 = dz * L * t0, z1 = dz * L * t1;
        push(Math.min(x0, x1) - 0.011, -0.008, Math.min(z0, z1) - 0.011,
          Math.max(x0, x1) + 0.011, 0.008, Math.max(z0, z1) + 0.011, 40, 44, 50);
      }
      // motor bell
      push(dx * L - 0.019, 0.006, dz * L - 0.019, dx * L + 0.019, 0.03, dz * L + 0.019, 96, 100, 108);
    };
    arm(1, -1); arm(-1, -1); arm(1, 1); arm(-1, 1);
    // camera
    push(-0.022, 0.006, -0.095, 0.022, 0.048, -0.055, 26, 29, 34);
    push(-0.012, 0.016, -0.1, 0.012, 0.04, -0.09, 12, 14, 18);
    // battery on top
    push(-0.028, 0.036, -0.03, 0.028, 0.062, 0.04, 60, 64, 72);

    const mk = (arr, T) => {
      const b = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, T ? new T(arr) : new Float32Array(arr), gl.STATIC_DRAW);
      return b;
    };
    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ind), gl.STATIC_DRAW);
    this.droneMesh = { vbo: mk(pos), cbo: mk(col, Uint8Array), ibo, count: ind.length };

    // prop discs (4 quads, drawn with spin)
    const ppos = [], pcol = [], pind = [];
    const R = 0.063;
    const seg = 12;
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      ppos.push(0, 0, 0, Math.cos(a0) * R, 0, Math.sin(a0) * R, Math.cos(a1) * R, 0, Math.sin(a1) * R);
      pcol.push(120, 120, 130, 90, 150, 150, 160, 60, 150, 150, 160, 60);
    }
    for (let i = 0; i < seg; i++) pind.push(i * 3, i * 3 + 1, i * 3 + 2);
    this.propMesh = {
      vbo: mk(ppos), cbo: mk(pcol, Uint8Array),
      ibo: (() => { const b = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(pind), gl.STATIC_DRAW); return b; })(),
      count: pind.length,
    };
  };

  const IDENT = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);

  Renderer.prototype.buildClouds = function (clouds) {
    const gl = this.gl;
    const pos = [], col = [], ind = [];
    let v = 0;
    for (const c of clouds) {
      const [cx, cy, cz, sx, sy, sz] = c;
      const x0 = cx - sx / 2, x1 = cx + sx / 2;
      const y0 = cy - sy / 2, y1 = cy + sy / 2;
      const z0 = cz - sz / 2, z1 = cz + sz / 2;
      const faces = [
        [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], 0.95],
        [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], 0.95],
        [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], 1.0],
        [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], 0.80],
        [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], 0.92],
        [[x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0], 0.92],
      ];
      for (const f of faces) {
        const sh = f[4];
        for (let i = 0; i < 4; i++) {
          const p = f[i];
          pos.push(p[0], p[1], p[2]);
          col.push(Math.round(255 * sh), Math.round(255 * sh), Math.round(255 * sh), 235);
        }
        ind.push(v, v + 1, v + 2, v, v + 2, v + 3);
        v += 4;
      }
    }
    const mk = (arr, T) => {
      const b = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, T ? new T(arr) : new Float32Array(arr), gl.STATIC_DRAW);
      return b;
    };
    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ind), gl.STATIC_DRAW);
    this.cloudMesh = { vbo: mk(pos), cbo: mk(col, Uint8Array), ibo, count: ind.length };
  };

  // exact AABB vs clip volume test
  function aabbVisible(m, min, max) {
    let allL = true, allR = true, allB = true, allT = true, allN = true, allF = true;
    for (let i = 0; i < 8; i++) {
      const x = i & 1 ? max[0] : min[0];
      const y = i & 2 ? max[1] : min[1];
      const z = i & 4 ? max[2] : min[2];
      const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
      const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
      const cz = m[2] * x + m[6] * y + m[10] * z + m[14];
      const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
      if (cx >= -cw) allL = false;
      if (cx <= cw) allR = false;
      if (cy >= -cw) allB = false;
      if (cy <= cw) allT = false;
      if (cz >= -cw) allN = false;
      if (cz <= cw) allF = false;
      if (!(allL || allR || allB || allT || allN || allF)) return true;
    }
    return false;
  }

  Renderer.prototype.render = function (view) {
    const gl = this.gl;
    const { mvp, camPos, camRight, camUp, camFwd, tanHalf, proj } = view;

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.clearColor(0.72, 0.85, 0.95, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // ---- sky ----
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    const sky = this.pSky;
    gl.useProgram(sky.prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.skyBuf);
    gl.enableVertexAttribArray(sky.a.aPos);
    gl.vertexAttribPointer(sky.a.aPos, 2, gl.FLOAT, false, 0, 0);
    gl.uniform3fv(sky.u.uCamRight, camRight);
    gl.uniform3fv(sky.u.uCamUp, camUp);
    gl.uniform3fv(sky.u.uCamFwd, camFwd);
    gl.uniform2fv(sky.u.uTanHalf, tanHalf);
    gl.uniform3f(sky.u.uZenith, 0.18, 0.42, 0.72);
    gl.uniform3f(sky.u.uHorizon, 0.74, 0.85, 0.94);
    gl.uniform3f(sky.u.uSunDir, view.sunDir[0], view.sunDir[1], view.sunDir[2]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // ---- clouds ----
    if (this.cloudMesh && view.clouds !== false) {
      const U0 = this.pUnlit;
      gl.useProgram(U0.prog);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.DEPTH_TEST);
      gl.uniform1f(U0.u.uAlpha, 0.92);
      gl.uniform3f(U0.u.uTint, 1, 1, 1);
      gl.uniform3fv(U0.u.uCamPos, camPos);
      gl.uniform1f(U0.u.uFogDensity, 0.0012);
      gl.uniform3f(U0.u.uFogColor, 0.72, 0.83, 0.93);
      gl.uniformMatrix4fv(U0.u.uModel, false, IDENT);
      gl.uniformMatrix4fv(U0.u.uMVP, false, mvp);
      const cm = this.cloudMesh;
      gl.bindBuffer(gl.ARRAY_BUFFER, cm.vbo);
      gl.enableVertexAttribArray(U0.a.aPos);
      gl.vertexAttribPointer(U0.a.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, cm.cbo);
      gl.enableVertexAttribArray(U0.a.aCol);
      gl.vertexAttribPointer(U0.a.aCol, 4, gl.UNSIGNED_BYTE, true, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, cm.ibo);
      gl.drawElements(gl.TRIANGLES, cm.count, gl.UNSIGNED_SHORT, 0);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }

    // ---- world ----
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    const P = this.pWorld;
    gl.useProgram(P.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.uniform1i(P.u.uTex, 0);
    gl.uniformMatrix4fv(P.u.uMVP, false, mvp);
    gl.uniform3fv(P.u.uCamPos, camPos);
    gl.uniform3fv(P.u.uSunDir, view.sunDir);
    gl.uniform3f(P.u.uFogColor, 0.72, 0.83, 0.93);
    gl.uniform1f(P.u.uFogDensity, view.fogDensity || 0.0045);

    const bindChunk = (c) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, c.vbo);
      gl.enableVertexAttribArray(P.a.aPos);
      gl.vertexAttribPointer(P.a.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, c.nbo);
      gl.enableVertexAttribArray(P.a.aNormal);
      gl.vertexAttribPointer(P.a.aNormal, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, c.ubo);
      gl.enableVertexAttribArray(P.a.aUV);
      gl.vertexAttribPointer(P.a.aUV, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, c.cbo);
      gl.enableVertexAttribArray(P.a.aColAO);
      gl.vertexAttribPointer(P.a.aColAO, 4, gl.UNSIGNED_BYTE, true, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, c.ibo);
    };

    const noCull = view.noCull;
    let drawn = 0;
    for (const c of this.chunks) {
      if (!noCull && c.min && !aabbVisible(mvp, c.min, c.max)) continue;
      bindChunk(c);
      gl.drawElements(gl.TRIANGLES, c.count, gl.UNSIGNED_SHORT, 0);
      drawn++;
    }
    if (this.groundQuad) {
      bindChunk(this.groundQuad);
      gl.drawElements(gl.TRIANGLES, this.groundQuad.count, gl.UNSIGNED_SHORT, 0);
    }

    // ---- unlit pass (gates, drone) ----
    const U = this.pUnlit;
    gl.useProgram(U.prog);
    gl.enable(gl.BLEND);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.uniform1f(U.u.uAlpha, 1.0);
    gl.uniform3fv(U.u.uCamPos, camPos);
    gl.uniform1f(U.u.uFogDensity, view.fogDensity || 0.0045);
    gl.uniform3f(U.u.uFogColor, 0.72, 0.83, 0.93);
    gl.uniform3f(U.u.uTint, 1, 1, 1);
    gl.uniformMatrix4fv(U.u.uModel, false, IDENT);

    // gates
    if (this.gateMesh && view.gates) {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      const g = this.gateMesh;
      gl.bindBuffer(gl.ARRAY_BUFFER, g.vbo);
      gl.enableVertexAttribArray(U.a.aPos);
      gl.vertexAttribPointer(U.a.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, g.cbo);
      gl.enableVertexAttribArray(U.a.aCol);
      gl.vertexAttribPointer(U.a.aCol, 4, gl.UNSIGNED_BYTE, true, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g.ibo);
      for (const gt of view.gates) {
        gl.uniformMatrix4fv(U.u.uMVP, false, gt.mvp);
        gl.uniform1f(U.u.uAlpha, gt.alpha);
        gl.uniform3fv(U.u.uTint, gt.tint);
        gl.drawElements(gl.TRIANGLES, g.count, gl.UNSIGNED_SHORT, 0);
      }
      gl.uniform3f(U.u.uTint, 1, 1, 1);
    }

    // drone body
    if (view.drone && this.droneMesh) {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      const d = this.droneMesh;
      gl.uniform1f(U.u.uAlpha, 1.0);
      gl.uniformMatrix4fv(U.u.uMVP, false, view.drone.mvp);
      gl.bindBuffer(gl.ARRAY_BUFFER, d.vbo);
      gl.enableVertexAttribArray(U.a.aPos);
      gl.vertexAttribPointer(U.a.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, d.cbo);
      gl.enableVertexAttribArray(U.a.aCol);
      gl.vertexAttribPointer(U.a.aCol, 4, gl.UNSIGNED_BYTE, true, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, d.ibo);
      gl.drawElements(gl.TRIANGLES, d.count, gl.UNSIGNED_SHORT, 0);

      // props
      const pm = this.propMesh;
      gl.bindBuffer(gl.ARRAY_BUFFER, pm.vbo);
      gl.enableVertexAttribArray(U.a.aPos);
      gl.vertexAttribPointer(U.a.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, pm.cbo);
      gl.enableVertexAttribArray(U.a.aCol);
      gl.vertexAttribPointer(U.a.aCol, 4, gl.UNSIGNED_BYTE, true, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, pm.ibo);
      for (const p of view.drone.props) {
        gl.uniformMatrix4fv(U.u.uMVP, false, p.mvp);
        gl.uniform1f(U.u.uAlpha, 0.55);
        gl.drawElements(gl.TRIANGLES, pm.count, gl.UNSIGNED_SHORT, 0);
      }
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    return drawn;
  };

  root.FPVRenderer = Renderer;
})(typeof window !== "undefined" ? window : globalThis);
