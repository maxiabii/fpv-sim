// input.js - PS/Xbox controller (Gamepad API, Safari-safe), keyboard and touch fallback
//
// Wichtig fuer iOS/Safari:
//  - Das Gamepad-Objekt aus dem "gamepadconnected"-Event ist eine Momentaufnahme und
//    aktualisiert sich dort NICHT. Es muss jede Frame neu ueber navigator.getGamepads()
//    geholt werden, sonst kommen Knopfdruecke und Achsen nie an.
//  - Die Achsen-Reihenfolge ist nicht ueberall (LX,LY,RX,RY): iOS legt die Trigger
//    manchmal mitten in die Stick-Achsen. Deshalb wird das Layout erkannt, nicht geraten.
//  - Knoepfe werden auf Flanken geprueft, sonst schaltet ein gehaltener Knopf jedes Frame.
(function (root) {
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const dz = (v, d) => (Math.abs(v) < d ? 0 : (v - Math.sign(v) * d) / (1 - d));

  // Kandidaten fuer (LX, LY, RX, RY)
  const LAYOUTS = [
    [0, 1, 2, 3], // Standard (Chrome, die meisten Pads)
    [0, 1, 3, 4], // iOS/PS: Trigger liegt auf Achse 2
    [0, 1, 4, 5], // Trigger auf 2 und 3
    [2, 3, 4, 5], // verschobene Belegung
  ];

  function Input(canvas) {
    this.canvas = canvas;
    this.keys = {};
    this.pad = null;
    this.padIndex = null;
    this.padName = "";
    this.throttleMode = "stick"; // 'stick' (linker Stick, Mitte = Schweben) | 'trigger' (R2)
    this.hoverThrottle = 0.355;
    this.edges = {};
    this.padPrev = {};
    this.axStat = [];
    this.layout = null;
    this.layoutWhy = "-";
    this.ui = { arm: false, mode: false };
    this.touch = { active: false, touched: false, left: null, right: null, leftVec: [0, 0], rightVec: [0, 0], device: false };
    this.lastSource = "keyboard";
    this.keyThrottle = 0;

    const self = this;

    // Touch-Geraet? Dann Sticks von Anfang an zeigen.
    try {
      this.touch.device = window.matchMedia("(pointer: coarse)").matches ||
        (navigator.maxTouchPoints || 0) > 0;
    } catch (e) { this.touch.device = false; }

    window.addEventListener("keydown", (e) => {
      if (!self.keys[e.code]) self.edges[e.code] = true;
      self.keys[e.code] = true;
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) e.preventDefault();
    });
    window.addEventListener("keyup", (e) => { self.keys[e.code] = false; });
    window.addEventListener("blur", () => { self.keys = {}; });

    // Nur als Hinweis - die echten Werte kommen jede Frame aus getGamepads()
    window.addEventListener("gamepadconnected", () => { self.padSeen = true; });
    window.addEventListener("gamepaddisconnected", () => {
      self.pad = null; self.padIndex = null; self.padName = "";
      self.padPrev = {}; self.axStat = []; self.layout = null;
    });

    // ---- on-screen Sticks (iPad/Handy) ----
    const bindStick = (el, which) => {
      if (!el) return;
      const knob = el.querySelector(".knob");
      let id = null, ox = 0, oy = 0, radius = 60;
      const setVec = (x, y) => {
        if (which === "left") self.touch.leftVec = [x, y];
        else self.touch.rightVec = [x, y];
        if (knob) knob.style.transform = "translate(" + (x * radius * 0.62).toFixed(1) + "px," + (y * radius * 0.62).toFixed(1) + "px)";
      };
      const start = (e) => {
        e.preventDefault();
        if (id !== null) return;
        id = e.pointerId;
        const r = el.getBoundingClientRect();
        radius = Math.max(30, Math.min(r.width, r.height) / 2);
        ox = e.clientX; oy = e.clientY;
        self.touch.active = true;
        self.touch.touched = true;
        setVec(0, 0);
        try { el.setPointerCapture(id); } catch (err) { /* ignore */ }
      };
      const move = (e) => {
        if (id === null || e.pointerId !== id) return;
        e.preventDefault();
        let x = (e.clientX - ox) / radius;
        let y = (e.clientY - oy) / radius;
        const m = Math.hypot(x, y);
        if (m > 1) { x /= m; y /= m; }
        setVec(x, y);
      };
      const end = (e) => {
        if (id === null || (e && e.pointerId !== id)) return;
        id = null;
        setVec(0, 0);
        self.touch.touched = !!(self.touch.left || self.touch.right);
        if (!self.touch.touched) { self.touch.active = false; }
      };
      el.addEventListener("pointerdown", start);
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", end);
      el.addEventListener("pointercancel", end);
      el.addEventListener("pointerleave", end);
      el._reset = () => { id = null; setVec(0, 0); };
    };
    bindStick(document.getElementById("tstick-l"), "left");
    bindStick(document.getElementById("tstick-r"), "right");

    // ---- on-screen Knoepfe ----
    const tap = (id, key) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener("pointerdown", (e) => { e.preventDefault(); self.ui[key] = true; self.touch.active = true; });
    };
    tap("btn-arm", "arm");
    tap("btn-mode", "mode");

    // ---- Fallback: Sticks ueber die ganze Canvas-Haelfte ----
    const rect = () => canvas.getBoundingClientRect();
    canvas.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse") return;
      if (document.getElementById("tstick-l")) return; // DOM-Sticks uebernehmen
      const r = rect();
      const x = (e.clientX - r.left) / r.width;
      const y = (e.clientY - r.top) / r.height;
      self.touch.active = true;
      const stick = x < 0.5 ? "left" : "right";
      self.touch[stick] = { id: e.pointerId, x, y };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener("pointermove", (e) => {
      if (e.pointerType === "mouse") return;
      if (document.getElementById("tstick-l")) return;
      const r = rect();
      const x = (e.clientX - r.left) / r.width;
      const y = (e.clientY - r.top) / r.height;
      for (const s of ["left", "right"]) {
        const t = self.touch[s];
        if (t && t.id === e.pointerId) {
          t.x = x; t.y = y;
          const cx = s === "left" ? 0.13 : 0.87, cy = 0.72;
          const nx = clamp((x - cx) / 0.11, -1, 1);
          const ny = clamp((y - cy) / 0.11, -1, 1);
          if (s === "left") self.touch.leftVec = [nx, ny];
          else self.touch.rightVec = [nx, ny];
        }
      }
    });
    const endCanvas = (e) => {
      for (const s of ["left", "right"]) {
        const t = self.touch[s];
        if (t && t.id === e.pointerId) {
          self.touch[s] = null;
          if (s === "left") self.touch.leftVec = [0, 0];
          else self.touch.rightVec = [0, 0];
        }
      }
    };
    canvas.addEventListener("pointerup", endCanvas);
    canvas.addEventListener("pointercancel", endCanvas);
  }

  // ---- Achsen-Statistik: Ruhelage und Ausschlag pro Achse ----
  Input.prototype.trackAxes = function (pad) {
    const a = pad.axes || [];
    for (let i = 0; i < a.length; i++) {
      let s = this.axStat[i];
      if (!s) s = this.axStat[i] = { rest: a[i], min: a[i], max: a[i] };
      if (a[i] < s.min) s.min = a[i];
      if (a[i] > s.max) s.max = a[i];
    }
  };

  Input.prototype.pickLayout = function (pad) {
    const a = pad.axes || [];
    const range = (i) => { const s = this.axStat[i]; return s ? s.max - s.min : 0; };
    const rest = (i) => { const s = this.axStat[i]; return Math.abs(s ? s.rest : (a[i] || 0)); };

    // Wenn eine Achse ausserhalb der Zuordnung bewegt wird, waehrend eine zugeordnete
    // Achse tot ist, ist die Zuordnung falsch -> aus den aktivsten Achsen neu bestimmen.
    if (this.layout) {
      const L = this.layout;
      let minMapped = Infinity, bestOut = -1, bestOutAct = 0;
      for (const i of L) minMapped = Math.min(minMapped, range(i));
      for (let i = 0; i < a.length; i++) {
        if (L.indexOf(i) >= 0) continue;
        if (range(i) > bestOutAct) { bestOutAct = range(i); bestOut = i; }
      }
      if (bestOut >= 0 && bestOutAct > 0.4 && minMapped < 0.15) {
        const act = [];
        for (let i = 0; i < a.length; i++) act.push([i, range(i)]);
        act.sort((x, y) => y[1] - x[1]);
        const top = act.slice(0, 4).map((x) => x[0]).sort((x, y) => x - y);
        if (top.length === 4 && top.join() !== L.join()) { this.layout = top; this.layoutWhy = "Aktivitaet"; }
        return this.layout;
      }
      return this.layout;
    }

    // Erste Zuordnung: das Layout, dessen vier Achsen am naechsten an der Mitte ruhen
    let best = null, bestScore = Infinity;
    for (const L of LAYOUTS) {
      if (L.some((i) => i >= a.length)) continue;
      let s = 0;
      for (const i of L) s += rest(i);
      if (s < bestScore) { bestScore = s; best = L; }
    }
    if (!best) {
      const cand = [];
      for (let i = 0; i < a.length; i++) if (rest(i) < 0.35) cand.push(i);
      while (cand.length < 4) cand.push(cand.length ? cand[cand.length - 1] : 0);
      best = cand.slice(0, 4);
      this.layoutWhy = "Ruhelage";
    } else {
      this.layoutWhy = "Standard";
    }
    this.layout = best;
    return best;
  };

  Input.prototype.poll = function () {
    const out = {
      throttle: 0, roll: 0, pitch: 0, yaw: 0,
      arm: false, reset: false, mode: false, camera: false, pause: false, help: false,
      source: "keyboard", connected: false, padName: "", diag: null,
    };

    // ---- Gamepad: jede Frame frisch holen (Safari liefert sonst alte Werte) ----
    let pad = null;
    if (navigator.getGamepads) {
      const list = navigator.getGamepads() || [];
      let first = null;
      for (const p of list) {
        if (!p || !p.connected) continue;
        if (!first) first = p;
        if (this.padIndex != null && p.index === this.padIndex) { first = p; break; }
      }
      pad = first;
      if (pad && !this.pad) {
        this.axStat = [];
        this.layout = null;
        this.padIndex = pad.index;
        this.padName = pad.id;
        if (this.onConnect) this.onConnect(pad.id);
      }
      if (!pad && this.pad) {
        this.padIndex = null;
        if (this.onDisconnect) this.onDisconnect();
      }
      this.pad = pad || null;
    }

    if (pad) {
      out.connected = true;
      out.source = "gamepad";
      out.padName = pad.id;
      this.trackAxes(pad);

      const L = this.pickLayout(pad);
      const a = pad.axes || [];
      const b = pad.buttons || [];
      const lx = dz(a[L[0]] || 0, 0.08);
      const ly = dz(a[L[1]] || 0, 0.08);
      const rx = dz(a[L[2]] || 0, 0.08);
      const ry = dz(a[L[3]] || 0, 0.08);

      const pressed = (i) => !!(b[i] && (b[i].pressed || b[i].value > 0.5));
      const l2 = b[6] ? (b[6].value || 0) : 0;

      // Trigger: als Knopf oder (iOS) als Achse ausserhalb der Stick-Achsen
      let trig = b[7] ? (b[7].value || 0) : 0;
      for (let i = 0; i < a.length; i++) {
        if (L.indexOf(i) >= 0) continue;
        const st = this.axStat[i];
        if (!st) continue;
        const span = 1 - st.rest;
        const v = Math.abs(span) > 0.2 ? (a[i] - st.rest) / span : 0;
        if (v > trig) trig = v;
      }
      trig = clamp(trig, 0, 1);

      out.yaw = -lx;
      out.roll = rx;
      out.pitch = -ry;

      const stickThr = clamp(this.hoverThrottle + (-ly) * 0.65, 0, 1);
      // Gas: linker Stick (Mitte = Schweben) und R2 gleichzeitig akzeptiert - was mehr gibt, gilt.
      out.throttle = this.throttleMode === "trigger" ? trig : Math.max(stickThr, trig);

      // Knoepfe auf Flanken pruefen
      const edge = (k, v) => { const prev = !!this.padPrev[k]; this.padPrev[k] = v; return v && !prev; };
      out.arm = edge("arm", pressed(0));
      out.reset = edge("reset", pressed(1) || l2 > 0.7);
      out.mode = edge("mode", pressed(2));
      out.camera = edge("camera", pressed(3));
      out.pause = edge("pause", pressed(9) || pressed(8));
      out.help = edge("help", pressed(8));
      out.diag = {
        id: pad.id, mapping: pad.mapping || "", index: pad.index,
        axes: a.length, buttons: b.length,
        layout: L, why: this.layoutWhy, raw: Array.from(a),
        thr: out.throttle, roll: out.roll, pitch: out.pitch, yaw: out.yaw,
      };
    } else {
      this.padPrev = {};
    }

    // ---- Tastatur (immer dazu, Tasten gewinnen) ----
    const k = this.keys;
    let kThr = 0, kRoll = 0, kPitch = 0, kYaw = 0, used = false;
    if (k.KeyW) { kThr += 1; used = true; }
    if (k.KeyS) { kThr -= 1; used = true; }
    if (k.KeyA) { kYaw -= 1; used = true; }
    if (k.KeyD) { kYaw += 1; used = true; }
    if (k.ArrowLeft) { kRoll -= 1; used = true; }
    if (k.ArrowRight) { kRoll += 1; used = true; }
    if (k.ArrowUp) { kPitch += 1; used = true; }
    if (k.ArrowDown) { kPitch -= 1; used = true; }
    if (kThr !== 0) this.keyThrottle = clamp(this.keyThrottle + kThr * 0.02, 0, 1);
    if (used) {
      out.throttle = Math.max(out.throttle, this.keyThrottle);
      out.roll += kRoll;
      out.pitch += kPitch;
      out.yaw += kYaw;
      out.source = "keyboard";
    }
    if (k.Space && this.edges.Space) out.arm = true;
    if (k.KeyR && this.edges.KeyR) out.reset = true;
    if (k.KeyM && this.edges.KeyM) out.mode = true;
    if (k.KeyC && this.edges.KeyC) out.camera = true;
    if (k.Escape && this.edges.Escape) out.pause = true;
    if (k.KeyH && this.edges.KeyH) out.help = true;

    // ---- Touch-Sticks ----
    const L0 = this.touch.leftVec, R0 = this.touch.rightVec;
    const anyStick = this.touch.touched || Math.hypot(L0[0], L0[1]) > 0.02 || Math.hypot(R0[0], R0[1]) > 0.02;
    if (this.touch.active && (anyStick || !out.connected)) {
      out.source = "touch";
      out.throttle = clamp(this.hoverThrottle + (-L0[1]) * 0.65, 0, 1);
      out.yaw = -L0[0];
      out.roll = R0[0];
      out.pitch = -R0[1];
    }

    // ---- On-Screen-Knoepfe ----
    if (this.ui.arm) { out.arm = true; this.ui.arm = false; }
    if (this.ui.mode) { out.mode = true; this.ui.mode = false; }

    out.throttle = clamp(out.throttle, 0, 1);
    out.roll = clamp(out.roll, -1, 1);
    out.pitch = clamp(out.pitch, -1, 1);
    out.yaw = clamp(out.yaw, -1, 1);

    this.lastThr = out.throttle;
    this.lastRoll = out.roll;
    this.lastPitch = out.pitch;
    this.lastYaw = out.yaw;

    this.edges = {};
    return out;
  };

  // Text fuer den Stick-Test im Spiel
  Input.prototype.diagText = function () {
    const p = this.pad;
    const lines = [];
    if (!p) {
      lines.push("Kein Controller gefunden.");
      lines.push("");
      lines.push("Tastatur: W/S Gas, Pfeiltasten Neigen, A/D Gieren");
      lines.push("Touch: linke Seite Gas/Yaw, rechte Seite Pitch/Roll");
      return lines.join("\n");
    }
    const a = p.axes || [], b = p.buttons || [];
    const btn = [];
    for (let i = 0; i < b.length; i++) if (b[i] && (b[i].pressed || b[i].value > 0.5)) btn.push(i);
    const f = (v) => (v === undefined ? "--" : (v < 0 ? "" : " ") + v.toFixed(2));
    lines.push("id: " + p.id);
    lines.push("mapping: " + (p.mapping || "(leer)"));
    lines.push("index " + p.index + " · Achsen " + a.length + " · Knoepfe " + b.length);
    lines.push("Layout LX,LY,RX,RY: " + (this.layout ? this.layout.join(",") : "-") + " (" + this.layoutWhy + ")");
    lines.push("");
    lines.push("Achsen: " + Array.from(a).map(f).join(" "));
    lines.push("gedrueckt: " + (btn.length ? btn.join(", ") : "-"));
    lines.push("");
    lines.push("Gas " + (this.lastThr || 0).toFixed(2) + " · Roll " + (this.lastRoll || 0).toFixed(2) +
      " · Pitch " + (this.lastPitch || 0).toFixed(2) + " · Yaw " + (this.lastYaw || 0).toFixed(2));
    return lines.join("\n");
  };

  root.FPVInput = Input;
})(typeof window !== "undefined" ? window : globalThis);
