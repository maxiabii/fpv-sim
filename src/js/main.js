// main.js - game loop, camera, HUD, course logic
(function () {
  const M = window.FPVMath;
  const DEG = Math.PI / 180;
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);

  const canvas = $("gl");
  const hud = $("hud");

  const DEFAULTS = {
    fov: 120, tilt: 25, rates: 800, expo: 0.35,
    quality: "med", sound: "on", throttleMode: "stick", startMode: "angle", autoArm: true,
  };
  let settings = Object.assign({}, DEFAULTS);
  try {
    const raw = localStorage.getItem("fpvsim.settings2");
    if (raw) settings = Object.assign(settings, JSON.parse(raw));
  } catch (e) { /* ignore */ }

  const QUALITY = {
    low: { scale: 0.62, dpr: 1.0, fog: 0.0060 },
    med: { scale: 0.85, dpr: 1.25, fog: 0.0048 },
    high: { scale: 1.0, dpr: 1.6, fog: 0.0042 },
  };

  let renderer, world, quad, input, audio;
  let diagOpen = false;
  let view = null;
  let lastT = 0, acc = 0;
  const FIXED = 1 / 400;

  const state = {
    mode: "menu",       // menu | flying | paused
    camera: "fpv",
    frozen: false,
    nextGate: 0,
    gatesPassed: 0,
    lapStart: 0,
    lapTime: 0,
    bestLap: null,
    crashAt: 0,
    crashSpeed: 0,
    crashes: 0,
    fps: 60,
    frames: 0,
    fpsT: 0,
    orbitAngle: 0.6,
    prevGateSide: null,
    toastT: 0,
    diagT: 0,
    ready: false,
  };

  function toast(msg, ms) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.add("show");
    state.toastT = performance.now() + (ms || 1600);
  }

  function saveSettings() {
    try { localStorage.setItem("fpvsim.settings2", JSON.stringify(settings)); } catch (e) { /* ignore */ }
  }

  // ---------------- init ----------------
  function init() {
    renderer = new window.FPVRenderer(canvas);
    const atlas = window.FPVAtlas.buildAtlas();
    renderer.makeTexture(atlas.canvas);

    world = window.FPVWorld.build();
    renderer.uploadWorld(world);
    renderer.buildGroundPlane(window.FPVAtlas.T.GRASS_TOP);
    renderer.buildGates(world.gates[0].r);
    renderer.buildDrone();
    renderer.buildClouds(world.clouds);

    quad = new window.FPVQuad({
      ratesMax: settings.rates * DEG,
      expo: settings.expo,
    });
    resetQuad();

    input = new window.FPVInput(canvas);
    input.throttleMode = settings.throttleMode;
    input.onConnect = (name) => {
      $("conn-info").textContent = "Controller verbunden: " + cleanPadName(name);
      toast("Controller verbunden", 1800);
    };
    input.onDisconnect = () => {
      $("conn-info").textContent = "Kein Controller erkannt — Tastatur aktiv.";
    };

    audio = new window.FPVAudio();
    audio.setMuted(settings.sound === "off");

    // throttle ticks
    const ticks = $("throttle-ticks");
    for (let i = 1; i < 4; i++) {
      const d = document.createElement("div");
      d.style.top = (i * 25) + "%";
      ticks.appendChild(d);
    }

    bindUI();
    applyQuality();

    state.ready = true;
    $("loading").style.display = "none";

    if (params.has("selftest")) {
      setTimeout(runSelfTest, 50);
    }
    if (params.has("shot")) {
      setupShot();
    } else {
      showMenu();
    }
    requestAnimationFrame(loop);
  }

  function cleanPadName(name) {
    if (!name) return "Controller";
    if (/dualsense/i.test(name)) return "PS5 DualSense";
    if (/dualshock|wireless controller/i.test(name)) return "PS4 Controller";
    if (/xbox/i.test(name)) return "Xbox Controller";
    return name.slice(0, 28);
  }

  function resetQuad() {
    quad.reset(world.spawn, world.spawnYaw);
    state.nextGate = 0;
    state.gatesPassed = 0;
    state.lapStart = 0;
    state.lapTime = 0;
    state.prevGateSide = null;
    $("crash").classList.remove("show");
  }

  // ---------------- camera ----------------
  function fpvOrientation(q) {
    return M.qmul(q, M.qaxis([1, 0, 0], settings.tilt * DEG));
  }

  // quaternion for a camera at camPos looking at target.
  // quaternions in this sim rotate body->world, so the basis is passed transposed.
  function lookAtQuat(camPos, target) {
    const dir = M.vnorm(M.vsub(target, camPos));
    const up = [0, 1, 0];
    const right = M.vnorm(M.vcross(dir, up));
    const realUp = M.vcross(right, dir);
    return quatFromMat3([
      right[0], realUp[0], -dir[0],
      right[1], realUp[1], -dir[1],
      right[2], realUp[2], -dir[2],
    ]);
  }

  function buildView(dt) {
    const aspect = canvas.width / canvas.height;
    const isFpv = state.camera === "fpv" && state.mode !== "menu";
    const hfov = (isFpv ? settings.fov : state.mode === "menu" ? 62 : 68) * DEG;
    const tanX = Math.tan(hfov / 2);
    const tanY = tanX / aspect;
    const fovy = 2 * Math.atan(tanY);
    const proj = M.m4perspective(fovy, aspect, 0.05, 1400);

    const s = quad.state;
    let camPos, camQ;

    if (state.mode === "menu") {
      const a = state.orbitAngle;
      camPos = [Math.cos(a) * 50, 26, Math.sin(a) * 50];
      camQ = lookAtQuat(camPos, [0, 9, 0]);
    } else if (isFpv) {
      const off = M.qrot(s.q, [0, 0.035, -0.075]);
      camPos = M.vadd(s.pos, off);
      let q = fpvOrientation(s.q);
      // motor vibration
      const vib = 0.0016 * s.throttle * (s.armed ? 1 : 0);
      if (vib > 0) {
        const t = performance.now() * 0.001;
        q = M.qmul(q, M.qaxis([0, 0, 1], Math.sin(t * 190) * vib));
        q = M.qmul(q, M.qaxis([1, 0, 0], Math.cos(t * 231) * vib * 0.7));
      }
      camQ = q;
    } else if (state.camera === "chase") {
      const back = M.qrot(s.q, [0, 0.55, 2.6]);
      const target = M.vadd(s.pos, back);
      if (!state.chasePos) state.chasePos = target.slice();
      const k = 1 - Math.exp(-(dt || 0.016) * 7);
      state.chasePos = [
        M.lerp(state.chasePos[0], target[0], k),
        M.lerp(state.chasePos[1], target[1], k),
        M.lerp(state.chasePos[2], target[2], k),
      ];
      camPos = state.chasePos;
      camQ = lookAtQuat(camPos, M.vadd(s.pos, [0, 0.45, 0]));
    } else {
      // orbit
      const r = Number(params.get("dist") || 6);
      const a = state.orbitAngle;
      const el = 0.28;
      camPos = [
        s.pos[0] + Math.cos(a) * r * Math.cos(el),
        s.pos[1] + r * Math.sin(el),
        s.pos[2] + Math.sin(a) * r * Math.cos(el),
      ];
      camQ = lookAtQuat(camPos, s.pos);
    }

    const vm = M.m4view(camPos, camQ);
    const mvp = M.m4mul(proj, vm);
    const camRight = M.qrot(camQ, [1, 0, 0]);
    const camUp = M.qrot(camQ, [0, 1, 0]);
    const camFwd = M.qrot(camQ, [0, 0, -1]);

    // gate matrices
    const gates = world.gates.map((g, i) => {
      const qn = g.n[0] !== 0 ? M.qaxis([0, 1, 0], Math.PI / 2) : M.qid();
      const gm = M.m4model(g.pos, qn, 1);
      const pulse = 0.55 + 0.45 * Math.sin(performance.now() * 0.004 + i);
      const isNext = i === state.nextGate;
      const tint = isNext ? [1.0, 0.62, 0.18] : [0.35, 0.85, 0.95];
      return {
        mvp: M.m4mul(mvp, gm),
        alpha: isNext ? 0.72 + 0.28 * pulse : 0.30,
        index: i,
        tint,
      };
    });

    // drone model (hidden in fpv)
    let drone = null;
    if (state.camera !== "fpv") {
      const dm = M.m4model(s.pos, s.q, 1);
      const props = [];
      const L = 0.115;
      const spins = [1, -1, -1, 1];
      const spots = [[L, -L], [-L, -L], [L, L], [-L, L]];
      const t = performance.now() * 0.001;
      for (let i = 0; i < 4; i++) {
        const spin = s.rpm[i] / 26000;
        const ang = spins[i] * (t * 40 + i);
        const local = M.m4model([spots[i][0], 0.02, spots[i][1]], M.qaxis([0, 1, 0], ang), 1 + spin * 0.06);
        props.push({ mvp: M.m4mul(M.m4mul(mvp, dm), local) });
      }
      drone = { mvp: M.m4mul(mvp, dm), props };
    }

    return {
      mvp, proj, camPos, camRight, camUp, camFwd,
      tanHalf: [tanX, tanY],
      sunDir: M.vnorm([0.45, 0.78, 0.35]),
      fogDensity: QUALITY[settings.quality].fog,
      noCull: params.has("nocull"),
      gates, drone,
    };
  }

  function quatFromMat3(R) {
    // R row-major 3x3 -> quaternion
    const m00 = R[0], m01 = R[1], m02 = R[2];
    const m10 = R[3], m11 = R[4], m12 = R[5];
    const m20 = R[6], m21 = R[7], m22 = R[8];
    const tr = m00 + m11 + m22;
    let q;
    if (tr > 0) {
      const s = Math.sqrt(tr + 1) * 2;
      q = [0.25 * s, (m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s];
    } else if (m00 > m11 && m00 > m22) {
      const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
      q = [(m21 - m12) / s, 0.25 * s, (m01 + m10) / s, (m02 + m20) / s];
    } else if (m11 > m22) {
      const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
      q = [(m02 - m20) / s, (m01 + m10) / s, 0.25 * s, (m12 + m21) / s];
    } else {
      const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
      q = [(m10 - m01) / s, (m02 + m20) / s, (m12 + m21) / s, 0.25 * s];
    }
    return M.qnorm(q);
  }

  // ---------------- simulation ----------------
  let cmd = { throttle: 0, roll: 0, pitch: 0, yaw: 0, mode: "acro" };

  function handleInput(inp) {
    if (inp.pause && (state.mode === "flying" || state.mode === "paused")) togglePause();
    if (state.mode !== "flying") return;

    if (inp.arm) {
      const s = quad.state;
      if (s.crashed) { respawn(); }
      else {
        s.armed = !s.armed;
        if (s.armed) {
          state.lapStart = performance.now();
          state.lapTime = 0;
          toast("ARMED — Motoren scharf", 1300);
          audio.beep(880, 0.09, 0.12);
        } else {
          toast("DISARMED", 1000);
          audio.beep(440, 0.12, 0.10);
        }
      }
    }
    // Not-Armen: wer Gas gibt, will fliegen. Motoren scharf, ohne extra Knopf.
    const qs = quad.state;
    if (!qs.armed && !qs.crashed && settings.autoArm !== false && inp.throttle > 0.55) {
      qs.armed = true;
      state.lapStart = performance.now();
      state.lapTime = 0;
      toast("ARMED — Motoren scharf", 1200);
      audio.beep(880, 0.09, 0.12);
    }
    if (inp.reset) {
      respawn();
      toast("Reset", 900);
    }
    if (inp.mode) {
      const s = quad.state;
      s.mode = s.mode === "acro" ? "angle" : "acro";
      s.yawSetpoint = M.qEuler(s.q)[1];
      toast(s.mode === "acro" ? "ACRO — volle Kontrolle" : "ANGLE — Selbststabilisierung", 1500);
    }
    if (inp.camera) {
      const order = ["fpv", "chase", "orbit"];
      const i = order.indexOf(state.camera);
      state.camera = order[(i + 1) % 3];
      state.chasePos = null;
      toast("Kamera: " + state.camera.toUpperCase(), 900);
    }

    cmd.throttle = inp.throttle;
    cmd.roll = inp.roll;
    cmd.pitch = inp.pitch;
    cmd.yaw = inp.yaw;
    cmd.mode = quad.state.mode;
  }

  function applyAuto() {
    // scripted test pilot: arm, climb, fly forward, look for gates
    if (!state.autoT0) { state.autoT0 = performance.now(); quad.state.armed = true; quad.state.mode = "angle"; }
    const t = (performance.now() - state.autoT0) / 1000;
    cmd.throttle = t < 2 ? 0.62 : 0.42;
    cmd.pitch = t > 2 ? 0.25 : 0;
    cmd.roll = 0;
    cmd.yaw = t > 6 ? 0.2 : 0;
    window.__auto = { t: +t.toFixed(1), pos: quad.state.pos.map((n) => +n.toFixed(2)), vel: M.vlen(quad.state.vel).toFixed(1), crashed: quad.state.crashed, gates: state.gatesPassed };
  }

  function respawn() {
    const s = quad.state;
    s.crashed = false;
    s.armed = false;
    quad.reset(world.spawn, world.spawnYaw);
    quad.state.mode = settings.startMode;
    state.nextGate = 0;
    state.gatesPassed = 0;
    state.prevGateSide = null;
    state.lapStart = 0;
    $("crash").classList.remove("show");
  }

  function crash(speed) {
    const s = quad.state;
    if (s.crashed) return;
    s.crashed = true;
    s.armed = false;
    state.crashAt = performance.now();
    state.crashSpeed = speed;
    state.crashes++;
    audio.crash();
    $("crash-info").textContent = "Einschlag mit " + Math.round(speed * 3.6) + " km/h — Neustart…";
    $("crash").classList.add("show");
  }

  function physicsStep(dt) {
    if (state.frozen) return;
    quad.step(dt, cmd);
    const s = quad.state;

    if (s.crashed) {
      // settle on the ground
      const gy = world.groundY(s.pos[0], s.pos[2]);
      if (s.pos[1] < gy + 0.1) { s.pos[1] = gy + 0.1; s.vel = [0, 0, 0]; s.w = [0, 0, 0]; }
      return;
    }

    const speed = M.vlen(s.vel);
    const gy = world.groundY(s.pos[0], s.pos[2]);
    const hitTerrain = s.pos[1] - 0.07 < gy;
    const hitBlock = world.solidAt(s.pos[0], s.pos[1], s.pos[2]);

    if (hitTerrain || hitBlock) {
      if (speed > 3.0 || Math.abs(s.w[0]) + Math.abs(s.w[1]) + Math.abs(s.w[2]) > 6) {
        crash(speed);
      } else {
        // soft landing
        s.pos[1] = Math.max(s.pos[1], gy + 0.07);
        s.vel = [0, 0, 0];
        s.w = [s.w[0] * 0.5, s.w[1] * 0.5, s.w[2] * 0.5];
        if (s.armed && cmd.throttle < 0.05) s.armed = false;
      }
    }

    // course logic
    const g = world.gates[state.nextGate];
    if (g && s.armed) {
      const n = g.n;
      const rel = M.vsub(s.pos, g.pos);
      const side = rel[0] * n[0] + rel[1] * n[1] + rel[2] * n[2];
      if (state.prevGateSide !== null && state.prevGateSide * side <= 0 && Math.abs(side - state.prevGateSide) > 0) {
        const lateral = M.vlen(M.vsub(rel, M.vscale(n, side)));
        if (lateral < g.r * 1.05) {
          state.gatesPassed++;
          state.nextGate = (state.nextGate + 1) % world.gates.length;
          audio.beep(1200 + state.gatesPassed * 90, 0.08, 0.1);
          if (state.nextGate === 0) {
            const lap = performance.now() - state.lapStart;
            state.lapTime = lap;
            if (!state.bestLap || lap < state.bestLap) state.bestLap = lap;
            toast("Runde: " + fmtTime(lap), 2200);
            state.lapStart = performance.now();
            state.gatesPassed = 0;
          } else {
            toast("Gate " + state.gatesPassed + "/" + world.gates.length, 800);
          }
          state.prevGateSide = null;
          return;
        }
      }
      state.prevGateSide = side;
    }
  }

  function fmtTime(ms) {
    const s = Math.floor(ms / 1000);
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  }

  // ---------------- loop ----------------
  function loop(ts) {
    requestAnimationFrame(loop);
    if (!state.ready) return;
    const now = ts || performance.now();
    let dt = (now - lastT) / 1000;
    lastT = now;
    if (!isFinite(dt) || dt < 0) dt = 0.016;
    dt = Math.min(dt, 0.1);

    // fps
    state.frames++;
    state.fpsT += dt;
    if (state.fpsT > 0.5) {
      state.fps = state.frames / state.fpsT;
      state.frames = 0;
      state.fpsT = 0;
    }

    const inp = input.poll();
    if (inp.source === "gamepad" && !input.padSeen) { input.padSeen = true; }

    if (state.mode === "flying") {
      handleInput(inp);
      if (params.has("auto")) applyAuto();
      if (!state.frozen) {
        acc += dt;
        let n = 0;
        while (acc >= FIXED && n < 12) {
          physicsStep(FIXED);
          acc -= FIXED;
          n++;
        }
        if (n === 12) acc = 0;
      }
    } else if (state.mode === "paused") {
      if (inp.pause) togglePause();
    } else {
      // menu: slow orbit of the plaza
      state.orbitAngle += dt * 0.06;
    }

    if (state.crashed && state.mode === "flying" && performance.now() - state.crashAt > 2000) {
      respawn();
    }

    // audio
    if (audio && audio.ready) {
      const s = quad.state;
      const rpmFrac = (s.rpm[0] + s.rpm[1] + s.rpm[2] + s.rpm[3]) / (4 * 26000);
      audio.update(rpmFrac, M.vlen(s.vel), s.armed, dt);
    }

    view = buildView(dt);
    renderer.render(view);
    updateHud(inp);

    if (state.toastT && performance.now() > state.toastT) {
      $("toast").classList.remove("show");
      state.toastT = 0;
    }
  }

  // ---------------- HUD ----------------
  function updateHud(inp) {
    if (params.has("nohud")) hud.style.display = "none";
    else hud.style.display = state.mode === "menu" ? "none" : "block";
    if (state.mode === "menu") return;
    const s = quad.state;
    const thrPct = Math.round(s.armed ? s.throttle * 100 : 0);
    $("throttle-fill").style.height = thrPct + "%";
    $("throttle-val").textContent = thrPct + "%";

    $("mode-chip").textContent = s.mode === "acro" ? "ACRO" : "ANGLE";
    const arm = $("arm-chip");
    arm.textContent = s.crashed ? "CRASH" : s.armed ? "ARMED" : "DISARMED";
    arm.className = "chip" + (s.armed ? " armed" : "");

    const src = inp.source === "gamepad" ? "PS CONTROLLER" : inp.source === "touch" ? "TOUCH" : "TASTATUR";
    $("src-chip").textContent = src;
    $("cam-chip").textContent = state.camera.toUpperCase();

    $("volt").textContent = s.battV.toFixed(1);
    $("volt").parentElement.classList.toggle("low", s.battV < 14.4);
    $("mah").textContent = Math.round(s.battMah);
    $("ftime").textContent = fmtTime(s.flightTime * 1000);
    $("gates").textContent = state.gatesPassed + "/" + world.gates.length;

    const speed = M.vlen(s.vel);
    $("speed").textContent = Math.round(speed * 3.6);
    $("alt").textContent = Math.max(0, s.pos[1] - 1).toFixed(1);

    // gate marker
    const marker = $("gate-marker");
    const g = world.gates[state.nextGate];
    if (g && state.camera === "fpv" && state.mode === "flying") {
      const p = projectPoint(g.pos);
      const dist = M.vlen(M.vsub(g.pos, s.pos));
      if (p) {
        marker.style.display = "block";
        marker.style.left = p[0] + "px";
        marker.style.top = p[1] + "px";
        $("gate-dist").textContent = Math.round(dist) + " m";
      } else {
        marker.style.display = "none";
      }
    } else {
      marker.style.display = "none";
    }

    if (params.has("fps")) {
      $("fps").textContent = state.fps.toFixed(0) + " fps · " + renderer.chunks.length + " chunks";
    }
    if (params.has("debug")) {
      const v = view;
      $("fps").textContent = JSON.stringify({
        cam: v.camPos.map((n) => +n.toFixed(2)),
        drone: !!v.drone,
        droneMVP: v.drone ? Array.from(v.drone.mvp).map((n) => +n.toFixed(2)) : null,
        pos: quad.state.pos.map((n) => +n.toFixed(2)),
        chunks: renderer.chunks.length,
        stats: world.stats,
        fog: v.fogDensity,
        gatesPassed: state.gatesPassed,
        nextGate: state.nextGate,
        crashed: quad.state.crashed,
        armed: quad.state.armed,
        mode: quad.state.mode,
        auto: window.__auto || null,
        canvas: [canvas.width, canvas.height],
        errs: window.__errs || [],
      });
    }

    const touchUi = input.touch.device || input.touch.active || params.has("touch");
    const th = $("touchhint"), tb = $("touchbtns");
    th.classList.toggle("show", touchUi);
    th.classList.toggle("dim", inp.source === "gamepad");
    tb.classList.toggle("show", touchUi);
    const ab = $("btn-arm");
    if (ab) {
      ab.textContent = s.crashed ? "RESET" : s.armed ? "STOP" : "ARM";
      ab.classList.toggle("armed", s.armed);
    }
    const mb = $("btn-mode");
    if (mb) mb.textContent = s.mode === "acro" ? "ACRO" : "ANGLE";

    if (diagOpen && performance.now() - state.diagT > 150) {
      state.diagT = performance.now();
      $("diag-text").textContent = input.diagText();
    }
  }

  function projectPoint(p) {
    if (!view) return null;
    const m = view.mvp;
    const x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12];
    const y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
    const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
    if (w <= 0.001) return null;
    const sx = (x / w * 0.5 + 0.5) * canvas.clientWidth;
    const sy = (1 - (y / w * 0.5 + 0.5)) * canvas.clientHeight;
    if (sx < 0 || sy < 0 || sx > canvas.clientWidth || sy > canvas.clientHeight) return null;
    return [sx, sy];
  }

  // ---------------- UI wiring ----------------
  function showMenu() {
    state.mode = "menu";
    $("menu").classList.add("show");
  }

  function startGame() {
    audio.init();
    quad.state.mode = settings.startMode;
    audio.resume();
    $("menu").classList.remove("show");
    $("controls-panel").classList.remove("show");
    $("settings-panel").classList.remove("show");
    $("pause").classList.remove("show");
    state.mode = "flying";
    state.camera = "fpv";
    state.chasePos = null;
    respawn();
    toast("Linker Stick hoch = Gas · ARM-Knopf unten", 3000);
  }

  function togglePause() {
    if (state.mode === "flying") {
      state.mode = "paused";
      $("pause").classList.add("show");
    } else if (state.mode === "paused") {
      state.mode = "flying";
      $("pause").classList.remove("show");
      $("diag-panel").classList.remove("show");
      diagOpen = false;
    }
  }

  function bindUI() {
    $("btn-start").addEventListener("click", startGame);
    $("btn-controls").addEventListener("click", () => $("controls-panel").classList.add("show"));
    $("btn-controls-back").addEventListener("click", () => $("controls-panel").classList.remove("show"));
    $("btn-settings").addEventListener("click", () => { syncSettingsUI(); $("settings-panel").classList.add("show"); });
    $("btn-settings-back").addEventListener("click", () => $("settings-panel").classList.remove("show"));
    $("btn-resume").addEventListener("click", togglePause);
    $("btn-restart").addEventListener("click", () => { $("pause").classList.remove("show"); state.mode = "flying"; respawn(); });
    $("btn-menu").addEventListener("click", () => { $("pause").classList.remove("show"); showMenu(); });
    $("btn-diag").addEventListener("click", () => { diagOpen = true; $("diag-text").textContent = input.diagText(); $("diag-panel").classList.add("show"); });
    $("btn-diag-back").addEventListener("click", () => { diagOpen = false; $("diag-panel").classList.remove("show"); });

    canvas.addEventListener("pointerdown", () => { if (audio) { audio.init(); audio.resume(); } }, { once: true });

    const bindRange = (id, key, fmt, apply) => {
      const el = $(id);
      el.addEventListener("input", () => {
        settings[key] = Number(el.value);
        $(fmt).textContent = el.value;
        if (apply) apply();
        saveSettings();
      });
    };
    bindRange("set-fov", "fov", "val-fov");
    bindRange("set-tilt", "tilt", "val-tilt");
    bindRange("set-rates", "rates", "val-rates", () => { quad.p.ratesMax = settings.rates * DEG; });
    bindRange("set-expo", "expo", "val-expo", () => { quad.p.expo = settings.expo; });

    $("set-throttle").addEventListener("change", (e) => {
      settings.throttleMode = e.target.value;
      input.throttleMode = settings.throttleMode;
      saveSettings();
      toast(settings.throttleMode === "trigger" ? "Gas auf R2" : "Gas auf linkem Stick", 1400);
    });
    $("set-quality").addEventListener("change", (e) => {
      settings.quality = e.target.value;
      applyQuality();
      saveSettings();
    });
    $("set-startmode").addEventListener("change", (e) => {
      settings.startMode = e.target.value;
      quad.state.mode = settings.startMode;
      saveSettings();
    });
    $("set-sound").addEventListener("change", (e) => {
      settings.sound = e.target.value;
      audio.setMuted(settings.sound === "off");
      saveSettings();
    });
  }

  function syncSettingsUI() {
    $("set-fov").value = settings.fov; $("val-fov").textContent = settings.fov;
    $("set-tilt").value = settings.tilt; $("val-tilt").textContent = settings.tilt;
    $("set-rates").value = settings.rates; $("val-rates").textContent = settings.rates;
    $("set-expo").value = settings.expo; $("val-expo").textContent = settings.expo;
    $("set-throttle").value = settings.throttleMode;
    $("set-quality").value = settings.quality;
    $("set-sound").value = settings.sound;
    $("set-startmode").value = settings.startMode;
  }

  function applyQuality() {
    const q = QUALITY[settings.quality] || QUALITY.med;
    const dpr = Math.min(window.devicePixelRatio || 1, q.dpr);
    const w = Math.max(320, Math.round(canvas.clientWidth * dpr * q.scale));
    const h = Math.max(240, Math.round(canvas.clientHeight * dpr * q.scale));
    canvas.width = w;
    canvas.height = h;
  }

  window.addEventListener("resize", () => applyQuality());

  // ---------------- screenshot / debug mode ----------------
  function setupShot() {
    state.mode = "flying";
    state.camera = params.get("cam") || "fpv";
    const pos = (params.get("pos") || "0,14,18").split(",").map(Number);
    const yaw = Number(params.get("yaw") || 0) * DEG;
    const pitch = Number(params.get("pitch") || 0) * DEG;
    const roll = Number(params.get("roll") || 0) * DEG;
    const s = quad.state;
    s.pos = pos;
    s.vel = (params.get("vel") || "0,0,0").split(",").map(Number);
    s.armed = true;
    s.mode = params.get("mode") || "acro";
    s.q = M.qmul(M.qaxis([0, 1, 0], yaw), M.qmul(M.qaxis([1, 0, 0], pitch), M.qaxis([0, 0, 1], roll)));
    s.throttle = 0.6;
    s.rpm = [14000, 14000, 14000, 14000];
    state.frozen = params.has("freeze");
    if (params.has("orbit")) state.orbitAngle = Number(params.get("orbit"));
    if (params.has("nohud")) hud.style.display = "none";
    if (params.has("t")) {
      // advance the sim a bit so props/motors look alive
      for (let i = 0; i < Number(params.get("t")) * 400; i++) quad.step(FIXED, cmd);
      s.pos = pos;
      s.q = M.qmul(M.qaxis([0, 1, 0], yaw), M.qmul(M.qaxis([1, 0, 0], pitch), M.qaxis([0, 0, 1], roll)));
      s.vel = [0, 0, 0];
    }
    $("menu").classList.remove("show");
    $("loading").style.display = "none";
  }

  // ---------------- headless self test ----------------
  function runSelfTest() {
    const rep = {};
    const dt = 1 / 400;
    const run = (n) => { for (let i = 0; i < n; i++) physicsStep(dt); };

    // 1) hover in acro
    respawn();
    quad.state.mode = "acro";
    quad.state.armed = true;
    cmd = { throttle: 0.355, roll: 0, pitch: 0, yaw: 0, mode: "acro" };
    run(1600);
    rep.hover = { alt: +quad.state.pos[1].toFixed(2), vy: +quad.state.vel[1].toFixed(2) };

    // 2) fly through gate 0 (at 0,6,8 facing +z) coming from z=12
    respawn();
    quad.state.mode = "acro";
    quad.state.armed = true;
    quad.state.pos = [0, 6, 18];
    quad.state.vel = [0, 0, -9];
    quad.state.q = M.qid();
    state.prevGateSide = null;
    cmd = { throttle: 0.36, roll: 0, pitch: 0, yaw: 0, mode: "acro" };
    run(300);
    rep.gate = { passed: state.gatesPassed, next: state.nextGate, pos: quad.state.pos.map((n) => +n.toFixed(1)) };

    // 3) crash into the ground
    respawn();
    quad.state.mode = "acro";
    quad.state.armed = true;
    quad.state.pos = [0, 25, 20];
    quad.state.vel = [0, -14, 0];
    cmd = { throttle: 0, roll: 0, pitch: 0, yaw: 0, mode: "acro" };
    run(1600);
    rep.crash = { crashed: quad.state.crashed, crashes: state.crashes, alt: +quad.state.pos[1].toFixed(2) };

    // 4) angle mode self level from a 40 degree roll
    respawn();
    quad.state.mode = "angle";
    quad.state.armed = true;
    quad.state.pos = [0, 30, 20];
    quad.state.q = M.qaxis([0, 0, 1], 0.7);
    cmd = { throttle: 0.45, roll: 0, pitch: 0, yaw: 0, mode: "angle" };
    run(1200);
    rep.angle = { rollDeg: +(M.qEuler(quad.state.q)[2] * 180 / Math.PI).toFixed(1) };

    // 5) forward flight speed in angle mode
    respawn();
    quad.state.mode = "angle";
    quad.state.armed = true;
    quad.state.pos = [0, 40, 30];
    cmd = { throttle: 0.8, roll: 0, pitch: 0.8, yaw: 0, mode: "angle" };
    run(1600);
    rep.speed = { kmh: Math.round(M.vlen(quad.state.vel) * 3.6), alt: +quad.state.pos[1].toFixed(1) };

    respawn();
    document.getElementById("fps").textContent = "SELFTEST " + JSON.stringify(rep);
    window.__selftest = rep;
  }

  // ---------------- go ----------------
  if (document.readyState === "complete" || document.readyState === "interactive") {
    setTimeout(init, 0);
  } else {
    window.addEventListener("DOMContentLoaded", init);
  }
})();
