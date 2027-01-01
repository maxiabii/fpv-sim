// atlas.js - procedural 16px pixel-art texture atlas (Minecraft-style blocks)
(function (root) {
  const TILE = 32;      // atlas cell in px
  const GRID = 8;       // 8x8 cells
  const SIZE = TILE * GRID;
  const ART = 16;       // logical pixel art resolution
  const S = TILE / ART; // 2

  // texture ids
  const T = {
    STONE: 0, GRASS_TOP: 1, GRASS_SIDE: 2, DIRT: 3, CONCRETE: 4, CONCRETE_DARK: 5,
    BRICK: 6, GLASS: 7, WINDOW_LIT: 8, WOOD: 9, ROOF_RED: 10, ROOF_DARK: 11,
    ASPHALT: 12, ROAD_LINE: 13, METAL: 14, LEAVES: 15, SAND: 16, PAD: 17,
    GRAVEL: 18, WHITE: 19, DARK: 20, GLASS_DARK: 21, ROOF_TILE: 22,
  };

  function rng(seed) {
    let s = seed >>> 0 || 1;
    return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  }

  function shade(hex, f) {
    const r = Math.min(255, Math.max(0, Math.round(((hex >> 16) & 255) * f)));
    const g = Math.min(255, Math.max(0, Math.round(((hex >> 8) & 255) * f)));
    const b = Math.min(255, Math.max(0, Math.round((hex & 255) * f)));
    return `rgb(${r},${g},${b})`;
  }

  function makeCanvas() {
    const c = document.createElement("canvas");
    c.width = SIZE; c.height = SIZE;
    const ctx = c.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    return { c, ctx };
  }

  function drawTile(ctx, id, fn) {
    const cx = (id % GRID) * TILE;
    const cy = Math.floor(id / GRID) * TILE;
    ctx.save();
    ctx.translate(cx, cy);
    fn(ctx);
    ctx.restore();
  }

  function noiseFill(ctx, base, amp, seed, extra) {
    const r = rng(seed);
    for (let y = 0; y < ART; y++) {
      for (let x = 0; x < ART; x++) {
        const f = 1 + (r() * 2 - 1) * amp;
        ctx.fillStyle = shade(base, f);
        ctx.fillRect(x * S, y * S, S, S);
      }
    }
    if (extra) extra(ctx, r);
  }

  function buildAtlas() {
    const { c, ctx } = makeCanvas();
    ctx.clearRect(0, 0, SIZE, SIZE);

    drawTile(ctx, T.STONE, (g) => noiseFill(g, 0x8c8c8c, 0.12, 11, (gg, r) => {
      for (let i = 0; i < 10; i++) {
        const x = Math.floor(r() * ART), y = Math.floor(r() * ART);
        gg.fillStyle = shade(0x6f6f6f, 1);
        gg.fillRect(x * S, y * S, S, S);
      }
    }));

    drawTile(ctx, T.GRASS_TOP, (g) => noiseFill(g, 0x5f9a3c, 0.14, 23, (gg, r) => {
      for (let i = 0; i < 14; i++) {
        const x = Math.floor(r() * ART), y = Math.floor(r() * ART);
        gg.fillStyle = shade(0x4d8030, 1);
        gg.fillRect(x * S, y * S, S, S);
      }
    }));

    drawTile(ctx, T.DIRT, (g) => noiseFill(g, 0x8a6440, 0.14, 31, (gg, r) => {
      for (let i = 0; i < 8; i++) {
        const x = Math.floor(r() * ART), y = Math.floor(r() * ART);
        gg.fillStyle = shade(0x6e4e31, 1);
        gg.fillRect(x * S, y * S, S, S);
      }
    }));

    drawTile(ctx, T.GRASS_SIDE, (g) => {
      noiseFill(g, 0x8a6440, 0.14, 41, (gg, r) => {
        for (let i = 0; i < 8; i++) {
          const x = Math.floor(r() * ART), y = Math.floor(r() * ART);
          gg.fillStyle = shade(0x6e4e31, 1);
          gg.fillRect(x * S, y * S, S, S);
        }
      });
      // grass fringe on top
      const r = rng(53);
      for (let x = 0; x < ART; x++) {
        const h = 3 + Math.floor(r() * 2);
        for (let y = 0; y < h; y++) {
          g.fillStyle = shade(0x5f9a3c, 1 + (r() * 2 - 1) * 0.12);
          g.fillRect(x * S, y * S, S, S);
        }
      }
    });

    drawTile(ctx, T.CONCRETE, (g) => noiseFill(g, 0xb8b8b2, 0.07, 61, (gg) => {
      gg.fillStyle = "rgba(0,0,0,0.10)";
      gg.fillRect(0, 15 * S, TILE, S);
      gg.fillRect(15 * S, 0, S, TILE);
    }));

    drawTile(ctx, T.CONCRETE_DARK, (g) => noiseFill(g, 0x7d7d78, 0.08, 67));

    drawTile(ctx, T.BRICK, (g) => {
      noiseFill(g, 0x9a4a3a, 0.10, 71);
      g.fillStyle = "#d8cfc4";
      for (let row = 0; row < 8; row++) {
        g.fillRect(0, row * 4 * S, TILE, S);
        const off = row % 2 ? 0 : 4 * S;
        for (let bx = 0; bx < 4; bx++) g.fillRect(off + bx * 8 * S, row * 4 * S, S, 4 * S);
      }
    });

    drawTile(ctx, T.GLASS, (g) => {
      g.fillStyle = "#243b5c"; g.fillRect(0, 0, TILE, TILE);
      g.fillStyle = "#31517a";
      g.fillRect(S, S, TILE - 2 * S, TILE - 2 * S);
      g.fillStyle = "rgba(190,220,255,0.45)";
      g.fillRect(2 * S, 2 * S, 4 * S, 3 * S);
      g.fillRect(2 * S, 2 * S, 2 * S, 7 * S);
      g.fillStyle = "#1b2c45";
      g.fillRect(7 * S, 0, S, TILE);
    });

    drawTile(ctx, T.GLASS_DARK, (g) => {
      g.fillStyle = "#1d2c42"; g.fillRect(0, 0, TILE, TILE);
      g.fillStyle = "rgba(150,190,235,0.25)";
      g.fillRect(2 * S, 2 * S, 5 * S, 2 * S);
      g.fillStyle = "#141f30";
      g.fillRect(7 * S, 0, S, TILE); g.fillRect(0, 7 * S, TILE, S);
    });

    drawTile(ctx, T.WINDOW_LIT, (g) => {
      g.fillStyle = "#3a3f46"; g.fillRect(0, 0, TILE, TILE);
      g.fillStyle = "#e8c86a"; g.fillRect(2 * S, 2 * S, TILE - 4 * S, TILE - 4 * S);
      g.fillStyle = "#f6e6a8"; g.fillRect(3 * S, 3 * S, 4 * S, 3 * S);
      g.fillStyle = "#3a3f46"; g.fillRect(7 * S, 0, S, TILE);
    });

    drawTile(ctx, T.WOOD, (g) => {
      noiseFill(g, 0x8a6a42, 0.10, 83);
      g.fillStyle = "rgba(60,40,20,0.35)";
      for (let x = 0; x < ART; x += 4) g.fillRect(x * S, 0, S, TILE);
    });

    drawTile(ctx, T.ROOF_RED, (g) => {
      noiseFill(g, 0x8c3b30, 0.10, 89, (gg) => {
        gg.fillStyle = "rgba(0,0,0,0.22)";
        for (let y = 0; y < ART; y += 4) gg.fillRect(0, y * S, TILE, S);
      });
    });

    drawTile(ctx, T.ROOF_TILE, (g) => {
      noiseFill(g, 0x5a6068, 0.09, 97, (gg) => {
        gg.fillStyle = "rgba(0,0,0,0.25)";
        for (let y = 0; y < ART; y += 4) gg.fillRect(0, y * S, TILE, S);
        for (let x = 0; x < ART; x += 4) gg.fillRect(x * S, 0, S, TILE);
      });
    });

    drawTile(ctx, T.ROOF_DARK, (g) => noiseFill(g, 0x3d4247, 0.10, 101));

    drawTile(ctx, T.ASPHALT, (g) => noiseFill(g, 0x3a3c40, 0.13, 103, (gg, r) => {
      for (let i = 0; i < 12; i++) {
        const x = Math.floor(r() * ART), y = Math.floor(r() * ART);
        gg.fillStyle = shade(0x5a5d63, 1);
        gg.fillRect(x * S, y * S, S, S);
      }
    }));

    drawTile(ctx, T.ROAD_LINE, (g) => {
      noiseFill(g, 0x3a3c40, 0.13, 107);
      g.fillStyle = "#ded9c8";
      g.fillRect(6 * S, 0, 4 * S, TILE);
    });

    drawTile(ctx, T.METAL, (g) => {
      noiseFill(g, 0x9aa0a6, 0.06, 109);
      g.fillStyle = "rgba(0,0,0,0.25)";
      g.fillRect(0, 0, TILE, S); g.fillRect(0, TILE - S, TILE, S);
      g.fillStyle = "rgba(255,255,255,0.25)";
      g.fillRect(3 * S, 3 * S, 2 * S, 2 * S); g.fillRect(11 * S, 3 * S, 2 * S, 2 * S);
      g.fillRect(3 * S, 11 * S, 2 * S, 2 * S); g.fillRect(11 * S, 11 * S, 2 * S, 2 * S);
    });

    drawTile(ctx, T.LEAVES, (g) => noiseFill(g, 0x3f7a34, 0.18, 113, (gg, r) => {
      for (let i = 0; i < 18; i++) {
        const x = Math.floor(r() * ART), y = Math.floor(r() * ART);
        gg.fillStyle = shade(0x2c5a24, 1);
        gg.fillRect(x * S, y * S, S, S);
      }
    }));

    drawTile(ctx, T.SAND, (g) => noiseFill(g, 0xd8c48a, 0.08, 127));

    drawTile(ctx, T.PAD, (g) => {
      for (let y = 0; y < ART; y++) {
        for (let x = 0; x < ART; x++) {
          const on = (Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0;
          g.fillStyle = on ? "#b9b8b1" : "#3a3d42";
          g.fillRect(x * S, y * S, S, S);
        }
      }
    });

    drawTile(ctx, T.GRAVEL, (g) => noiseFill(g, 0x7d7469, 0.16, 131));

    drawTile(ctx, T.WHITE, (g) => noiseFill(g, 0xe8e8e8, 0.05, 137));

    drawTile(ctx, T.DARK, (g) => noiseFill(g, 0x23262a, 0.08, 139));

    return { canvas: c, tile: T, grid: GRID, size: SIZE };
  }

  root.FPVAtlas = { buildAtlas, T };
})(typeof window !== "undefined" ? window : globalThis);
