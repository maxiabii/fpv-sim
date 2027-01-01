// world.js - voxel city + chunk meshing + collision queries
(function (root) {
  const T = root.FPVAtlas.T;

  const BLOCK = {
    AIR: 0, GRASS: 1, DIRT: 2, STONE: 3, CONCRETE: 4, CONCRETE_DARK: 5, BRICK: 6,
    GLASS: 7, WINDOW_LIT: 8, WOOD: 9, ROOF_RED: 10, ROOF_DARK: 11, ASPHALT: 12,
    ROAD_LINE: 13, METAL: 14, LEAVES: 15, SAND: 16, PAD: 17, GRAVEL: 18,
    WHITE: 19, DARK: 20, GLASS_DARK: 21, ROOF_TILE: 22,
  };

  const W = 160, H = 56, D = 160;
  const CHUNK = 16;

  function texFor(block, face) {
    switch (block) {
      case BLOCK.GRASS:
        if (face === 2) return T.GRASS_TOP;
        if (face === 3) return T.DIRT;
        return T.GRASS_SIDE;
      case BLOCK.DIRT: return T.DIRT;
      case BLOCK.STONE: return T.STONE;
      case BLOCK.CONCRETE: return T.CONCRETE;
      case BLOCK.CONCRETE_DARK: return T.CONCRETE_DARK;
      case BLOCK.BRICK: return T.BRICK;
      case BLOCK.GLASS: return T.GLASS;
      case BLOCK.WINDOW_LIT: return T.WINDOW_LIT;
      case BLOCK.WOOD: return T.WOOD;
      case BLOCK.ROOF_RED: return T.ROOF_RED;
      case BLOCK.ROOF_DARK: return T.ROOF_DARK;
      case BLOCK.ROOF_TILE: return T.ROOF_TILE;
      case BLOCK.ASPHALT: return T.ASPHALT;
      case BLOCK.ROAD_LINE: return face === 2 ? T.ROAD_LINE : T.ASPHALT;
      case BLOCK.METAL: return T.METAL;
      case BLOCK.LEAVES: return T.LEAVES;
      case BLOCK.SAND: return T.SAND;
      case BLOCK.PAD: return T.PAD;
      case BLOCK.GRAVEL: return T.GRAVEL;
      case BLOCK.WHITE: return T.WHITE;
      case BLOCK.DARK: return T.DARK;
      case BLOCK.GLASS_DARK: return T.GLASS_DARK;
      default: return T.STONE;
    }
  }

  function rng(seed) {
    let s = seed >>> 0 || 1;
    return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  }

  function build() {
    const vox = new Uint8Array(W * H * D);
    const idx = (x, y, z) => (y * D + z) * W + x;
    const set = (x, y, z, b) => {
      if (x < 0 || x >= W || z < 0 || z >= D || y < 0 || y >= H) return;
      vox[(y * D + z) * W + x] = b;
    };
    const get = (x, y, z) => {
      if (y < 0) return BLOCK.STONE;              // solid below the world
      if (x < 0 || x >= W || z < 0 || z >= D || y >= H) return BLOCK.AIR;
      return vox[(y * D + z) * W + x];
    };
    // grid index <-> world coords
    const wx = (x) => x - W / 2;
    const wz = (z) => z - D / 2;
    const toGridX = (x) => Math.floor(x + W / 2);
    const toGridZ = (z) => Math.floor(z + D / 2);

    const R = rng(20261231);
    const inPlaza = (x, z) => Math.abs(x) < 34 && Math.abs(z) < 34;

    // ---------- ground ----------
    for (let x = 0; x < W; x++) {
      for (let z = 0; z < D; z++) {
        set(x, 0, z, BLOCK.GRASS);
      }
    }

    // ---------- ring road ----------
    for (let x = 0; x < W; x++) {
      for (let z = 0; z < D; z++) {
        const X = wx(x), Z = wz(z);
        const m = Math.max(Math.abs(X), Math.abs(Z));
        if (m >= 34 && m <= 43) {
          const line = Math.abs(m - 38.5) < 0.6;
          set(x, 0, z, line ? BLOCK.ROAD_LINE : BLOCK.ASPHALT);
        }
      }
    }

    // ---------- plaza floor ----------
    for (let x = 0; x < W; x++) {
      for (let z = 0; z < D; z++) {
        const X = wx(x), Z = wz(z);
        if (Math.abs(X) < 34 && Math.abs(Z) < 34) {
          const r = Math.hypot(X, Z);
          if (r > 27 && r < 33.5) set(x, 0, z, BLOCK.GRAVEL);
          else if (r < 13) set(x, 0, z, BLOCK.CONCRETE);
          else set(x, 0, z, (Math.floor((X + 40) / 7) + Math.floor((Z + 40) / 7)) % 2 ? BLOCK.CONCRETE : BLOCK.CONCRETE_DARK);
        }
      }
    }

    // ---------- launch pad ----------
    const spawn = [0, 1.25, 20];
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        set(toGridX(spawn[0]) + dx, 0, toGridZ(spawn[2]) + dz, BLOCK.PAD);
      }
    }
    for (let dx = -3; dx <= 3; dx++) {
      for (let dz = -3; dz <= 3; dz++) {
        if (Math.abs(dx) === 3 || Math.abs(dz) === 3) {
          set(toGridX(spawn[0]) + dx, 0, toGridZ(spawn[2]) + dz, BLOCK.DARK);
        }
      }
    }

    // ---------- trees ----------
    function tree(cx, cy, cz) {
      const h = 4 + Math.floor(R() * 3);
      for (let i = 0; i < h; i++) set(cx, cy + i, cz, BLOCK.WOOD);
      const top = cy + h;
      for (let dx = -2; dx <= 2; dx++) {
        for (let dz = -2; dz <= 2; dz++) {
          for (let dy = -1; dy <= 1; dy++) {
            const d = Math.abs(dx) + Math.abs(dz) + Math.abs(dy);
            if (d > 3) continue;
            if (d === 3 && R() > 0.5) continue;
            if (dx === 0 && dz === 0 && dy <= 0) continue;
            if (get(cx + dx, top + dy, cz + dz) === BLOCK.AIR) set(cx + dx, top + dy, cz + dz, BLOCK.LEAVES);
          }
        }
      }
    }
    const treeSpots = [
      [14, 14], [-14, 14], [16, -16], [-16, -16], [24, 4], [-24, 4],
      [4, -26], [-4, -26], [22, -26], [-22, -26], [26, 22], [-26, 22],
    ];
    for (const [tx, tz] of treeSpots) {
      const gx = toGridX(tx), gz = toGridZ(tz);
      set(gx, 0, gz, BLOCK.GRASS);
      tree(gx, 1, gz);
    }

    // ---------- street props: lamps and parked cars on the ring road ----------
    const lampAt = (x, z) => {
      const gx = toGridX(x), gz = toGridZ(z);
      for (let y = 1; y <= 4; y++) set(gx, y, gz, BLOCK.METAL);
      set(gx, 5, gz, BLOCK.WHITE);
    };
    for (let a = -42; a <= 42; a += 12) {
      lampAt(a, 44.5); lampAt(a, -44.5); lampAt(44.5, a); lampAt(-44.5, a);
    }
    const carColors = [BLOCK.ROOF_RED, BLOCK.ROOF_DARK, BLOCK.GLASS_DARK, BLOCK.WHITE, BLOCK.BRICK];
    const carAt = (x, z, alongX, ci) => {
      const gx = toGridX(x), gz = toGridZ(z);
      const body = carColors[ci % carColors.length];
      for (let i = -1; i <= 1; i++) {
        for (let j = -1; j <= 0; j++) {
          const bx = alongX ? gx + i : gx + j;
          const bz = alongX ? gz + j : gz + i;
          set(bx, 1, bz, body);
        }
      }
      // cabin
      const cx2 = alongX ? gx : gx;
      const cz2 = alongX ? gz : gz;
      set(cx2, 2, cz2, BLOCK.GLASS_DARK);
    };
    let ci = 0;
    for (let a = -30; a <= 30; a += 11) {
      carAt(a, 35.5, true, ci++);
      carAt(a + 5, -35.5, true, ci++);
      carAt(35.5, a, false, ci++);
      carAt(-35.5, a + 5, false, ci++);
    }

    // ---------- plaza details: low pavilion + pillars ----------
    // pavilion
    const pavX = 12, pavZ = 22;
    for (let dx = -3; dx <= 3; dx++) {
      for (let dz = -3; dz <= 3; dz++) {
        const edge = Math.abs(dx) === 3 || Math.abs(dz) === 3;
        if (edge) {
          for (let dy = 1; dy <= 4; dy++) set(toGridX(pavX) + dx, dy, toGridZ(pavZ) + dz, dy === 4 ? BLOCK.CONCRETE : BLOCK.CONCRETE_DARK);
        }
        set(toGridX(pavX) + dx, 5, toGridZ(pavZ) + dz, BLOCK.ROOF_TILE);
      }
    }

    // ---------- city blocks ----------
    function building(bx, bz, w, d, h, style) {
      const x0 = toGridX(bx - w / 2), z0 = toGridZ(bz - d / 2);
      const x1 = toGridX(bx + w / 2) - 1, z1 = toGridZ(bz + d / 2) - 1;
      const facade = style === 0 ? BLOCK.CONCRETE : style === 1 ? BLOCK.BRICK : style === 2 ? BLOCK.GLASS_DARK : BLOCK.CONCRETE_DARK;
      for (let x = x0; x <= x1; x++) {
        for (let z = z0; z <= z1; z++) {
          for (let y = 1; y <= h; y++) {
            const edge = x === x0 || x === x1 || z === z0 || z === z1;
            const roof = y === h;
            if (roof) { set(x, y, z, y === h && (x === x0 || x === x1 || z === z0 || z === z1) ? BLOCK.ROOF_DARK : BLOCK.ROOF_TILE); continue; }
            if (!edge) { set(x, y, z, BLOCK.CONCRETE_DARK); continue; }
            let b = facade;
            if (y >= 3 && (y - 3) % 3 !== 2) {
              // window bands
              const along = (x === x0 || x === x1) ? z : x;
              if (along % 2 === 0) b = (R() > 0.72) ? BLOCK.WINDOW_LIT : BLOCK.GLASS;
            }
            set(x, y, z, b);
          }
        }
      }
      // roof edge
      for (let x = x0; x <= x1; x++) { set(x, h + 1, z0, BLOCK.ROOF_DARK); set(x, h + 1, z1, BLOCK.ROOF_DARK); }
      for (let z = z0; z <= z1; z++) { set(x0, h + 1, z, BLOCK.ROOF_DARK); set(x1, h + 1, z, BLOCK.ROOF_DARK); }
      // occasional antenna
      if (R() > 0.6) {
        const ax = Math.floor((x0 + x1) / 2), az = Math.floor((z0 + z1) / 2);
        const ah = 4 + Math.floor(R() * 8);
        for (let i = 0; i < ah; i++) set(ax, h + 1 + i, az, BLOCK.METAL);
      }
    }

    const lots = [];
    for (let lx = -72; lx <= 72; lx += 24) {
      for (let lz = -72; lz <= 72; lz += 24) {
        if (Math.abs(lx) < 34 && Math.abs(lz) < 34) continue; // keep the plaza open
        lots.push([lx, lz]);
      }
    }
    for (const [lx, lz] of lots) {
      const dist = Math.max(Math.abs(lx), Math.abs(lz));
      const tall = dist > 55;
      const n = 1 + (R() > 0.55 ? 1 : 0);
      for (let i = 0; i < n; i++) {
        const w = 10 + Math.floor(R() * 7);
        const d = 10 + Math.floor(R() * 7);
        const h = tall ? 16 + Math.floor(R() * 30) : 7 + Math.floor(R() * 16);
        const offX = (i === 0 ? -4 : 4) + (R() * 3 - 1.5);
        const offZ = (i === 0 ? 3 : -4) + (R() * 3 - 1.5);
        building(lx + offX, lz + offZ, w, d, h, Math.floor(R() * 4));
      }
    }

    // ---------- a few landmarks ----------
    // arch over the north plaza entrance
    const archZ = -30;
    for (let side = -1; side <= 1; side += 2) {
      for (let y = 1; y <= 11; y++) {
        set(toGridX(side * 10), y, toGridZ(archZ), BLOCK.CONCRETE_DARK);
        set(toGridX(side * 10 + (side > 0 ? -1 : 1)), y, toGridZ(archZ), BLOCK.CONCRETE_DARK);
      }
    }
    for (let x = -10; x <= 10; x++) {
      set(toGridX(x), 12, toGridZ(archZ), BLOCK.CONCRETE);
      set(toGridX(x), 13, toGridZ(archZ), BLOCK.CONCRETE);
    }

    // ---------- gates ----------
    const gates = [
      { pos: [0, 6, 14], n: [0, 0, 1], r: 2.6 },
      { pos: [18, 10, 0], n: [1, 0, 0], r: 2.6 },
      { pos: [6, 16, -18], n: [0, 0, 1], r: 2.6 },
      { pos: [-14, 12, -6], n: [1, 0, 0], r: 2.6 },
      { pos: [-10, 7, 12], n: [0, 0, 1], r: 2.6 },
    ];

    // ---------- clouds ----------
    const clouds = [];
    for (let i = 0; i < 9; i++) {
      const ang = (i / 9) * Math.PI * 2 + R() * 0.4;
      const dist = 150 + R() * 380;
      const cx = Math.cos(ang) * dist, cz = Math.sin(ang) * dist;
      const cy = 120 + R() * 30;
      const baseW = 34 + R() * 26, baseD = 26 + R() * 20;
      clouds.push([cx, cy, cz, baseW, 4, baseD]);
      const n = 2 + Math.floor(R() * 3);
      for (let k = 0; k < n; k++) {
        clouds.push([
          cx + (R() - 0.5) * baseW * 1.6,
          cy + (R() - 0.5) * 3,
          cz + (R() - 0.5) * baseD * 1.6,
          baseW * (0.5 + R() * 0.55), 3 + R() * 2.5, baseD * (0.5 + R() * 0.55),
        ]);
      }
    }

    // ---------- meshing ----------
    const solid = (x, y, z) => get(x, y, z) !== BLOCK.AIR;

    // face tables: [normal axis, sign, 4 corner offsets]
    const FACES = [
      { n: [1, 0, 0], axis: 0, sign: 1, c: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]] },
      { n: [-1, 0, 0], axis: 0, sign: -1, c: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]] },
      { n: [0, 1, 0], axis: 1, sign: 1, c: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]] },
      { n: [0, -1, 0], axis: 1, sign: -1, c: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] },
      { n: [0, 0, 1], axis: 2, sign: 1, c: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] },
      { n: [0, 0, -1], axis: 2, sign: -1, c: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]] },
    ];
    const FACE_SHADE = [0.86, 0.86, 1.0, 0.62, 0.74, 0.74];
    const AO_LEVELS = [0.48, 0.68, 0.85, 1.0];
    // per-corner uv for each face (matches corner order above)
    const FACE_UV = [
      [[0, 1], [0, 0], [1, 0], [1, 1]],
      [[1, 1], [0, 1], [0, 0], [1, 0]],
      [[0, 0], [0, 1], [1, 1], [1, 0]],
      [[0, 1], [1, 1], [1, 0], [0, 0]],
      [[1, 1], [0, 1], [0, 0], [1, 0]],
      [[0, 1], [0, 0], [1, 0], [1, 1]],
    ];

    // texture atlas uv for a tile id, with a small inset to avoid bleeding
    const ATLAS_GRID = 8;
    const INSET = 0.5 / 256;
    function tileUV(t, u, v) {
      const cx = t % ATLAS_GRID, cy = Math.floor(t / ATLAS_GRID);
      const s = 1 / ATLAS_GRID;
      return [cx * s + INSET + u * (s - 2 * INSET), cy * s + INSET + v * (s - 2 * INSET)];
    }

    const hashTint = (x, y, z) => {
      let h = (x * 374761393 + y * 668265263 + z * 2147483647) | 0;
      h = (h ^ (h >> 13)) * 1274126177;
      return 0.94 + (((h >>> 8) & 255) / 255) * 0.12;
    };

    const chunks = [];
    const ncx = Math.ceil(W / CHUNK), ncz = Math.ceil(D / CHUNK);

    for (let cx = 0; cx < ncx; cx++) {
      for (let cz = 0; cz < ncz; cz++) {
        const pos = [], nrm = [], uvs = [], col = [], ind = [];
        let vcount = 0;
        const x0 = cx * CHUNK, x1 = Math.min(W, x0 + CHUNK);
        const z0 = cz * CHUNK, z1 = Math.min(D, z0 + CHUNK);

        for (let x = x0; x < x1; x++) {
          for (let z = z0; z < z1; z++) {
            for (let y = 0; y < H; y++) {
              const b = vox[(y * D + z) * W + x];
              if (b === BLOCK.AIR) continue;
              const px = x - W / 2, pz = z - D / 2;
              const tint = hashTint(x, y, z);
              for (let f = 0; f < 6; f++) {
                const F = FACES[f];
                const nb = get(x + F.n[0], y + F.n[1], z + F.n[2]);
                if (nb !== BLOCK.AIR) continue;
                const tex = texFor(b, f);
                const shadeF = FACE_SHADE[f];
                // AO neighbours
                const ax = F.axis, sgn = F.sign;
                const uAxis = ax === 0 ? 2 : ax === 1 ? 0 : 0;
                const vAxis = ax === 0 ? 1 : ax === 1 ? 2 : 1;
                const nx = x + F.n[0], ny = y + F.n[1], nz = z + F.n[2];
                const aoCorner = (du, dv) => {
                  const p1 = [nx, ny, nz]; p1[uAxis] += du;
                  const p2 = [nx, ny, nz]; p2[vAxis] += dv;
                  const p3 = [nx, ny, nz]; p3[uAxis] += du; p3[vAxis] += dv;
                  const s1 = solid(p1[0], p1[1], p1[2]) ? 1 : 0;
                  const s2 = solid(p2[0], p2[1], p2[2]) ? 1 : 0;
                  const s3 = solid(p3[0], p3[1], p3[2]) ? 1 : 0;
                  if (s1 && s2) return 0;
                  return 3 - (s1 + s2 + s3);
                };
                const cornerDirs = [[-1, -1], [-1, 1], [1, 1], [1, -1]];
                for (let k = 0; k < 4; k++) {
                  const c = F.c[k];
                  pos.push(px + c[0], y + c[1], pz + c[2]);
                  nrm.push(F.n[0], F.n[1], F.n[2]);
                  const uv = tileUV(tex, FACE_UV[f][k][0], FACE_UV[f][k][1]);
                  uvs.push(uv[0], uv[1]);
                  const ao = aoCorner(cornerDirs[k][0], cornerDirs[k][1]);
                  const lit = AO_LEVELS[ao] * shadeF;
                  const v = Math.round(255 * Math.min(1, lit));
                  const t = Math.round(255 * tint);
                  col.push(Math.min(255, t), Math.min(255, t), Math.min(255, t), v);
                }
                ind.push(vcount, vcount + 1, vcount + 2, vcount, vcount + 2, vcount + 3);
                vcount += 4;
              }
            }
          }
        }

        if (vcount > 0) {
          chunks.push({
            min: [x0 - W / 2, 0, z0 - D / 2],
            max: [x1 - W / 2, H, z1 - D / 2],
            positions: new Float32Array(pos),
            normals: new Float32Array(nrm),
            uvs: new Float32Array(uvs),
            colors: new Uint8Array(col),
            indices: new Uint16Array(ind),
            vertexCount: vcount,
          });
        }
      }
    }

    // ---------- queries ----------
    function solidAt(worldX, worldY, worldZ) {
      return get(toGridX(worldX), Math.floor(worldY), toGridZ(worldZ)) !== BLOCK.AIR;
    }
    function groundY(worldX, worldZ) {
      const gx = toGridX(worldX), gz = toGridZ(worldZ);
      if (gx < 0 || gx >= W || gz < 0 || gz >= D) return 1;
      for (let y = H - 1; y >= 0; y--) {
        if (vox[(y * D + gz) * W + gx] !== BLOCK.AIR) return y + 1;
      }
      return 1;
    }

    let vertTotal = 0;
    for (const c of chunks) vertTotal += c.vertexCount;

    return {
      W, H, D, vox, chunks, gates, spawn, spawnYaw: 0, clouds,
      solidAt, groundY, BLOCK,
      stats: { chunks: chunks.length, vertices: vertTotal, faces: vertTotal / 4 },
    };
  }

  root.FPVWorld = { build, BLOCK, W, H, D };
})(typeof window !== "undefined" ? window : globalThis);
