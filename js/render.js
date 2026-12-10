/* Rattle renderer.
   Everything is drawn from the ASCII sprites in assets/sprites.js plus a few
   procedural backgrounds. No image files, so the whole site stays a handful
   of text files on GitHub Pages. */

const Render = (() => {
  'use strict';

  // ---------------------------------------------------------------- sprites
  const cache = new Map();          // name -> offscreen canvas at scale 1

  function tintFor(name, ch) {
    const t = SPRITE_TINT[name];
    return (t && t[ch]) || PALETTE[ch] || null;
  }

  function bake(name) {
    if (cache.has(name)) return cache.get(name);
    const rows = SPRITES[name];
    const w = Math.max(...rows.map(r => r.length));
    const h = rows.length;
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const c = cv.getContext('2d');
    for (let y = 0; y < h; y++) {
      const row = rows[y];
      for (let x = 0; x < row.length; x++) {
        const col = tintFor(name, row[x]);
        if (!col) continue;
        c.fillStyle = `rgb(${col[0]},${col[1]},${col[2]})`;
        c.fillRect(x, y, 1, 1);
      }
    }
    cache.set(name, cv);
    return cv;
  }

  function sprite(ctx, name, x, y, scale, flip) {
    const img = bake(name);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.translate(Math.round(x), Math.round(y));
    if (flip) { ctx.scale(-1, 1); ctx.translate(-img.width * scale, 0); }
    ctx.drawImage(img, 0, 0, img.width * scale, img.height * scale);
    ctx.restore();
  }

  function spriteSize(name, scale) {
    const rows = SPRITES[name];
    return { w: Math.max(...rows.map(r => r.length)) * scale, h: rows.length * scale };
  }

  // ------------------------------------------------------------- utilities
  function hash(n) {
    n = (n ^ 61) ^ (n >>> 16);
    n = n + (n << 3);
    n = n ^ (n >>> 4);
    n = Math.imul(n, 0x27d4eb2d);
    n = n ^ (n >>> 15);
    return (n >>> 0) / 4294967296;
  }
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function mix(c1, c2, t) {
    return `rgb(${Math.round(lerp(c1[0], c2[0], t))},${Math.round(lerp(c1[1], c2[1], t))},${Math.round(lerp(c1[2], c2[2], t))})`;
  }

  // ---------------------------------------------------------- zone palettes
  // bg = [top, bottom], wall = main wall colour, accent = trim, glow = light
  const ZONE_ART = [
    { bg: [[24, 22, 34], [40, 36, 54]],  wall: [58, 54, 74],  accent: [247, 205, 92], glow: [255, 240, 180], kind: 'tile' },
    { bg: [[20, 19, 30], [32, 30, 46]],  wall: [50, 47, 66],  accent: [120, 214, 236], glow: [200, 240, 255], kind: 'turnstile' },
    { bg: [[14, 13, 22], [24, 22, 34]],  wall: [40, 38, 54],  accent: [150, 150, 170], glow: [255, 168, 46], kind: 'track' },
    { bg: [[10, 16, 22], [16, 26, 34]],  wall: [34, 44, 52],  accent: [90, 170, 200], glow: [120, 214, 236], kind: 'drain' },
    { bg: [[16, 14, 12], [28, 22, 18]],  wall: [52, 40, 32],  accent: [120, 88, 60], glow: [150, 240, 170], kind: 'brick' },
    { bg: [[6, 6, 10], [14, 12, 18]],    wall: [30, 28, 38],  accent: [96, 92, 108], glow: [150, 240, 170], kind: 'deep' },
    { bg: [[10, 8, 14], [26, 18, 30]],   wall: [44, 34, 52],  accent: [247, 205, 92], glow: [255, 240, 180], kind: 'court' }
  ];

  // ------------------------------------------------------------ prop scatter
  // Props are placed once per dig from a fixed seed so the shaft looks the
  // same for everyone on a given day.
  const ZONE_PROPS = [
    ['bread', 'drop', 'roach'],
    ['grate', 'cheese', 'roach', 'bread'],
    ['bone', 'grate', 'roach', 'bread'],
    ['drop', 'grate', 'roach', 'cheese'],
    ['cheese', 'roach', 'bone', 'cat'],
    ['bone', 'cat', 'cheese_gem', 'grate'],
    ['crown', 'cheese_gem', 'cat']
  ];

  function buildProps(seed, maxDepth) {
    const out = [];
    let n = 0;
    for (let z = 0; z < ZONE_ART.length; z++) {
      const zc = PACK.zones[z];
      const next = PACK.zones[z + 1] ? PACK.zones[z + 1].depth : maxDepth + 400;
      const span = next - zc.depth;
      const count = Math.round(span / 220) + 3;
      for (let i = 0; i < count; i++) {
        const r1 = hash(seed + z * 977 + i * 31);
        const r2 = hash(seed + z * 977 + i * 31 + 7);
        const r3 = hash(seed + z * 977 + i * 31 + 13);
        const list = ZONE_PROPS[z];
        out.push({
          depth: zc.depth + span * ((i + 0.5) / count) + (r1 - 0.5) * 90,
          name: list[Math.floor(r2 * list.length) % list.length],
          side: r3 > 0.5 ? 1 : -1,
          scale: 1 + Math.floor(r1 * 2),
          bob: r2 * 6.28
        });
        n++;
      }
    }
    return out;
  }

  // ------------------------------------------------------------- backgrounds
  function drawWall(ctx, w, h, camY, art, zoneIdx) {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, `rgb(${art.bg[0].join(',')})`);
    g.addColorStop(1, `rgb(${art.bg[1].join(',')})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // side walls, 46px each side
    const wallW = 46;
    for (const side of [0, 1]) {
      const x0 = side ? w - wallW : 0;
      ctx.fillStyle = `rgb(${art.wall.join(',')})`;
      ctx.fillRect(x0, 0, wallW, h);

      // masonry / tiling scrolls with the camera
      const step = art.kind === 'brick' ? 14 : 18;
      const off = ((camY * 0.55) % step + step) % step;
      ctx.fillStyle = 'rgba(0,0,0,0.30)';
      for (let y = -step + off; y < h; y += step) ctx.fillRect(x0, y, wallW, 2);
      const vstep = art.kind === 'brick' ? 28 : 23;
      const voff = ((camY * 0.55) % (vstep * 2) + vstep * 2) % (vstep * 2);
      for (let y = -vstep * 2 + voff; y < h; y += vstep * 2) {
        ctx.fillRect(x0 + (side ? 6 : wallW - 8), y, 2, vstep);
        ctx.fillRect(x0 + (side ? wallW - 8 : 6), y + vstep, 2, vstep);
      }
      // inner edge highlight
      ctx.fillStyle = `rgba(${art.accent.join(',')},0.35)`;
      ctx.fillRect(side ? x0 : x0 + wallW - 2, 0, 2, h);
    }

    // zone furniture between the walls
    const inner = w - wallW * 2;
    ctx.save();
    ctx.beginPath(); ctx.rect(wallW, 0, inner, h); ctx.clip();
    if (art.kind === 'track') {
      // sleepers + two rails
      const step = 26, off = ((camY * 0.8) % step + step) % step;
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      for (let y = -step + off; y < h; y += step) ctx.fillRect(wallW + 8, y, inner - 16, 6);
      ctx.fillStyle = `rgba(${art.accent.join(',')},0.5)`;
      ctx.fillRect(wallW + 26, 0, 3, h);
      ctx.fillRect(w - wallW - 29, 0, 3, h);
      // third rail warning stripe
      ctx.fillStyle = `rgba(${art.glow.join(',')},0.20)`;
      ctx.fillRect(w / 2 - 3, 0, 6, h);
    } else if (art.kind === 'drain') {
      const step = 60, off = ((camY * 0.7) % step + step) % step;
      ctx.strokeStyle = `rgba(${art.accent.join(',')},0.18)`;
      ctx.lineWidth = 2;
      for (let y = -step + off; y < h + step; y += step) {
        ctx.beginPath();
        ctx.moveTo(wallW, y);
        ctx.bezierCurveTo(w / 3, y + 8, (2 * w) / 3, y - 8, w - wallW, y);
        ctx.stroke();
      }
    } else if (art.kind === 'turnstile') {
      const step = 90, off = ((camY * 0.6) % step + step) % step;
      ctx.fillStyle = `rgba(${art.accent.join(',')},0.16)`;
      for (let y = -step + off; y < h; y += step) {
        for (let i = 0; i < 3; i++) ctx.fillRect(wallW + 18 + i * 34, y, 20, 4);
      }
    } else if (art.kind === 'court') {
      // cobwebs in the corners
      ctx.strokeStyle = 'rgba(255,252,245,0.10)';
      ctx.lineWidth = 1;
      for (let i = 0; i < 6; i++) {
        ctx.beginPath();
        ctx.moveTo(wallW, 0); ctx.lineTo(wallW + 10 + i * 22, h);
        ctx.moveTo(w - wallW, 0); ctx.lineTo(w - wallW - 10 - i * 22, h);
        ctx.stroke();
      }
    } else if (art.kind === 'deep') {
      // glowing fungus speckles
      for (let i = 0; i < 26; i++) {
        const r1 = hash(i * 131 + 5), r2 = hash(i * 131 + 19);
        const y = ((r1 * h * 2 + camY * 0.4) % (h + 40)) - 20;
        const x = wallW + 6 + r2 * (inner - 12);
        const a = 0.10 + 0.16 * hash(i * 7 + Math.floor(camY / 300));
        ctx.fillStyle = `rgba(${art.glow.join(',')},${a})`;
        ctx.beginPath(); ctx.arc(x, y, 1.5 + r2 * 2, 0, 6.283); ctx.fill();
      }
    } else {
      // platform edge line, tile seams
      const step = 22, off = ((camY * 0.8) % step + step) % step;
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      for (let y = -step + off; y < h; y += step) ctx.fillRect(wallW, y, inner, 1);
      ctx.fillStyle = `rgba(${art.accent.join(',')},0.13)`;
      ctx.fillRect(wallW + 4, 0, 3, h);
      ctx.fillRect(w - wallW - 7, 0, 3, h);
    }
    ctx.restore();
  }

  function drawProps(ctx, w, h, camY, props, t) {
    const wallW = 46;
    for (const p of props) {
      const sy = h * 0.42 - (p.depth - camY);
      if (sy < -40 || sy > h + 40) continue;
      const s = spriteSize(p.name, p.scale);
      const x = p.side > 0 ? w - wallW - s.w - 4 : wallW + 4;
      const bob = Math.sin(t / 700 + p.bob) * 2;
      sprite(ctx, p.name, x, sy + bob, p.scale);
    }
  }

  function drawDepthMarks(ctx, w, h, camY) {
    const wallW = 46;
    const startM = Math.floor((camY - h * 0.42) / 250) * 250;
    ctx.font = '9px monospace';
    ctx.textBaseline = 'middle';
    for (let m = startM; m < camY + h; m += 250) {
      if (m < 0) continue;
      const sy = h * 0.42 - (m - camY);
      if (sy < 8 || sy > h - 8) continue;
      ctx.fillStyle = 'rgba(255,252,245,0.30)';
      ctx.fillRect(wallW - 6, sy, 6, 1);
      ctx.textAlign = 'right';
      ctx.fillText(m + 'm', wallW - 9, sy);
    }
  }

  // ------------------------------------------------------------------- shaft
  class Shaft {
    constructor(canvas) {
      this.cv = canvas;
      this.ctx = canvas.getContext('2d');
      this.depth = 0;        // metres actually shown (eased)
      this.target = 0;
      this.props = buildProps(20261210, 7000);
      this.ratFrame = 0;
      this.fall = 0;
      this.dust = [];
      this.flash = 0;
    }

    reset() {
      this.depth = 0; this.target = 0; this.fall = 0; this.dust = [];
    }

    setDepth(m) { this.target = m; }

    burst(kind) {
      // kind: 'hit' | 'gem' | 'miss'
      const n = kind === 'gem' ? 26 : 14;
      for (let i = 0; i < n; i++) {
        this.dust.push({
          x: 180 + (Math.random() - 0.5) * 60,
          y: 420 * 0.42 + (Math.random() - 0.5) * 20,
          vx: (Math.random() - 0.5) * 2.4,
          vy: -Math.random() * 2.6 - 0.4,
          life: 1,
          c: kind === 'gem' ? [247, 205, 92] : kind === 'miss' ? [200, 70, 70] : [176, 169, 188]
        });
      }
      if (kind === 'gem') this.flash = 1;
    }

    zoneIndex(depth) {
      let z = 0;
      for (let i = 0; i < PACK.zones.length; i++) if (depth >= PACK.zones[i].depth) z = i;
      return z;
    }

    step(dt, t) {
      const diff = this.target - this.depth;
      this.depth += diff * Math.min(1, dt / 260);
      if (Math.abs(diff) < 0.4) this.depth = this.target;
      this.fall = clamp(Math.abs(diff) / 220, 0, 1);

      for (const d of this.dust) {
        d.x += d.vx; d.y += d.vy; d.vy += 0.12; d.life -= dt / 900;
      }
      this.dust = this.dust.filter(d => d.life > 0);
      this.flash = Math.max(0, this.flash - dt / 700);
      this.ratFrame = Math.floor(t / (this.fall > 0.2 ? 70 : 220)) % 2;
    }

    draw(t) {
      const { ctx, cv } = this;
      const w = cv.width, h = cv.height;
      const camY = this.depth;
      const z = this.zoneIndex(camY);
      const art = ZONE_ART[z];

      // blend towards the next zone as we approach its depth
      const next = PACK.zones[z + 1];
      let blend = 0;
      if (next) {
        const from = PACK.zones[z].depth;
        blend = clamp((camY - (next.depth - 260)) / 260, 0, 1);
      }

      drawWall(ctx, w, h, camY, art, z);
      if (blend > 0 && next) {
        ctx.save();
        ctx.globalAlpha = blend;
        drawWall(ctx, w, h, camY, ZONE_ART[Math.min(z + 1, ZONE_ART.length - 1)], z + 1);
        ctx.restore();
      }

      drawProps(ctx, w, h, camY, this.props, t);
      drawDepthMarks(ctx, w, h, camY);

      // waterline in the wet zones
      if (z >= 3) {
        const wl = h * 0.86 + Math.sin(t / 500) * 3;
        ctx.fillStyle = 'rgba(58,150,190,0.20)';
        ctx.fillRect(46, wl, w - 92, h - wl);
        ctx.strokeStyle = 'rgba(120,214,236,0.35)';
        ctx.beginPath();
        for (let x = 46; x < w - 46; x += 4) {
          const y = wl + Math.sin((x + t / 6) / 14) * 1.6;
          x === 46 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      // speed lines while dropping
      if (this.fall > 0.05) {
        ctx.strokeStyle = `rgba(255,252,245,${0.10 + this.fall * 0.16})`;
        for (let i = 0; i < 10; i++) {
          const r1 = hash(i * 97 + Math.floor(t / 60));
          const x = 50 + r1 * (w - 100);
          const y = ((r1 * h + t * (0.6 + this.fall)) % h);
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 12 + this.fall * 26); ctx.stroke();
        }
      }

      // the rat
      const name = this.fall > 0.25 ? 'rat_tuck' : (this.ratFrame ? 'rat_run2' : 'rat_run1');
      const s = spriteSize(name, 3);
      const rx = w / 2 - s.w / 2;
      const ry = h * 0.42 - s.h / 2 + Math.sin(t / 300) * (this.fall > 0.25 ? 0 : 2);
      // shadow
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath();
      ctx.ellipse(w / 2, h * 0.42 + s.h / 2 + 4, s.w * 0.4, 4, 0, 0, 6.283);
      ctx.fill();
      sprite(ctx, name, rx, ry, 3);

      // dust bursts
      for (const d of this.dust) {
        ctx.fillStyle = `rgba(${d.c.join(',')},${clamp(d.life, 0, 1)})`;
        ctx.fillRect(d.x, d.y, 2, 2);
      }

      if (this.flash > 0) {
        ctx.fillStyle = `rgba(247,205,92,${this.flash * 0.30})`;
        ctx.fillRect(0, 0, w, h);
      }

      // vignette
      const vg = ctx.createRadialGradient(w / 2, h / 2, h * 0.25, w / 2, h / 2, h * 0.75);
      vg.addColorStop(0, 'rgba(0,0,0,0)');
      vg.addColorStop(1, 'rgba(0,0,0,0.55)');
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, w, h);
    }
  }

  // ------------------------------------------------------------------ title
  function titleArt(canvas) {
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    let trainX = -160, next = 2200;
    return function draw(t, dt) {
      // platform backdrop
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#1a1622'); g.addColorStop(1, '#2a2436');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);

      // tiles
      ctx.fillStyle = 'rgba(255,252,245,0.05)';
      for (let y = 0; y < h - 40; y += 16) for (let x = 0; x < w; x += 24) ctx.fillRect(x + ((y / 16) % 2) * 12, y, 22, 14);

      // a train goes past now and then
      next -= dt;
      if (next <= 0 && trainX < -160) { trainX = -170; next = 5200 + Math.random() * 4000; }
      if (trainX > -170) {
        trainX += dt * 0.42;
        if (trainX > w + 40) trainX = -170;
        ctx.fillStyle = '#3a3648';
        ctx.fillRect(trainX, 46, 150, 44);
        ctx.fillStyle = 'rgba(255,240,180,0.75)';
        for (let i = 0; i < 5; i++) ctx.fillRect(trainX + 10 + i * 28, 54, 18, 14);
        ctx.fillStyle = 'rgba(255,252,245,0.10)';
        ctx.fillRect(trainX - 26, 46, 26, 44);
      }

      // platform + yellow line
      ctx.fillStyle = '#241f2e'; ctx.fillRect(0, h - 40, w, 40);
      ctx.fillStyle = '#f7cd5c'; ctx.fillRect(0, h - 40, w, 3);
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      for (let x = 0; x < w; x += 20) ctx.fillRect(x, h - 37, 1, 37);

      // the rat, blinking now and then
      const blink = (t % 3600) < 140;
      sprite(ctx, blink ? 'rat_blink' : 'rat_idle', w / 2 - 42, h - 40 - 60, 3);
      // tail flick
      ctx.fillStyle = 'rgb(198,116,133)';
      const tw = Math.sin(t / 420) * 4;
      ctx.fillRect(w / 2 - 46 + tw, h - 40 - 26, 2, 2);
      ctx.fillRect(w / 2 - 50 + tw, h - 40 - 30, 2, 2);
    };
  }

  // --------------------------------------------------------------- results
  function resultsArt(canvas) {
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    return function draw(depth, crowned) {
      ctx.clearRect(0, 0, w, h);
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#16131e'); g.addColorStop(1, '#0a0810');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);

      // shaft cross-section
      const x0 = 26, x1 = w - 26;
      ctx.fillStyle = '#2a2436';
      ctx.fillRect(x0, 8, x1 - x0, h - 20);
      ctx.fillStyle = '#15121c';
      ctx.fillRect(x0 + 8, 8, x1 - x0 - 16, h - 20);

      // zone ticks
      PACK.zones.forEach((z, i) => {
        const y = 10 + (z.depth / 7000) * (h - 24);
        ctx.fillStyle = 'rgba(255,252,245,0.22)';
        ctx.fillRect(x0 + 8, y, x1 - x0 - 16, 1);
        ctx.font = '8px monospace';
        ctx.textAlign = 'left';
        ctx.fillStyle = 'rgba(255,252,245,0.45)';
        ctx.fillText(z.name, x1 + 4 > w ? x0 - 2 : x0 - 2, y + 3);
      });

      // how far you got
      const yEnd = 10 + (clamp(depth, 0, 7000) / 7000) * (h - 24);
      ctx.fillStyle = 'rgba(247,205,92,0.25)';
      ctx.fillRect(x0 + 8, 8, x1 - x0 - 16, Math.max(0, yEnd - 8));
      ctx.fillStyle = '#f7cd5c';
      ctx.fillRect(x0 + 8, yEnd - 2, x1 - x0 - 16, 2);

      // the rat where it stopped
      sprite(ctx, crowned ? 'rat_idle' : 'rat_tuck', w / 2 - 21, yEnd - 30, 1.5);
      if (crowned) sprite(ctx, 'crown', w / 2 - 12, yEnd - 46, 1.5);
    };
  }

  return { Shaft, sprite, spriteSize, titleArt, resultsArt, bake };
})();
