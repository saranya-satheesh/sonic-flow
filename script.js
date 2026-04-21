'use strict';

// ─── Configuration ────────────────────────────────────────────────────────────
// Tweak these values to change the feel of the piece.

const CFG = {
  // Particle system
  particles:       1200,   // total particle count
  noiseScale:      0.0022, // flow field granularity — smaller = larger, slower swirls
  noiseTimeStep:   0.00020,// how fast the field drifts over time

  // Physics
  damping:         0.88,   // velocity retention per frame (0 = instant stop, 1 = no friction)
  speedBase:       0.055,  // force at rest → equilibrium ~0.46 px/frame
  speedTurb:       0.28,   // extra force at full turbulence

  // Turbulence response
  turbRise:        0.22,   // how fast turbulence rises to a loud sound
  turbFall:        0.028,  // how slowly turbulence settles back to calm

  // Visuals
  trailFadeQuiet:  0.052,  // trail fade speed at rest (lower = longer, smokier trails)
  trailFadeActive: 0.11,   // trail fade speed at peak turbulence

  // Vortices
  vortexThreshold: 0.26,   // turbulence level that begins spawning vortices
  vortexRate:      0.042,  // probability per frame of spawning once threshold is crossed
};

const TAU = Math.PI * 2;


// ─── 2D Perlin Noise ──────────────────────────────────────────────────────────
// Classic gradient noise — provides organic, continuous random values.

const noise2D = (() => {
  const perm = new Uint8Array(512);
  const grad = [[1,1],[-1,1],[1,-1],[-1,-1],[1,0],[-1,0],[0,1],[0,-1]];

  // Fisher-Yates shuffle of 0..255, mirrored into 0..511
  const p = [...Array(256).keys()];
  for (let i = 255; i > 0; i--) {
    const j = (Math.random() * (i + 1)) | 0;
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];

  const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
  const lerp = (a, b, t) => a + t * (b - a);
  const dot  = (g, x, y) => g[0] * x + g[1] * y;

  return (x, y) => {
    const X  = Math.floor(x) & 255, Y = Math.floor(y) & 255;
    const xf = x - Math.floor(x),   yf = y - Math.floor(y);
    const u  = fade(xf), v = fade(yf);
    const a  = perm[X] + Y,     b  = perm[X + 1] + Y;
    return lerp(
      lerp(dot(grad[perm[a]   & 7], xf,     yf    ), dot(grad[perm[b]   & 7], xf - 1, yf    ), u),
      lerp(dot(grad[perm[a+1] & 7], xf,     yf - 1), dot(grad[perm[b+1] & 7], xf - 1, yf - 1), u),
      v
    );
  };
})();


// ─── Particle ─────────────────────────────────────────────────────────────────

class Particle {
  constructor(w, h) {
    this.w      = w;
    this.h      = h;
    this.glow   = 0.45 + Math.random() * 0.55; // per-particle brightness (opacity scale)
    this.reset(true);
  }

  reset(scatter) {
    if (scatter) {
      // Distribute randomly on startup
      this.x = Math.random() * this.w;
      this.y = Math.random() * this.h;
    } else {
      // Re-enter from a random screen edge
      const edge = (Math.random() * 4) | 0;
      this.x = edge < 2  ? Math.random() * this.w : (edge === 2 ? -4 : this.w + 4);
      this.y = edge >= 2 ? Math.random() * this.h : (edge === 0 ? -4 : this.h + 4);
    }
    this.vx   = 0;
    this.vy   = 0;
    this.px   = this.x; // previous position, used to draw a line segment (trail)
    this.py   = this.y;
    this.age  = 0;
    this.life = 90 + (Math.random() * 220) | 0; // varied lifetimes feel more organic
  }

  update(noiseScale, t, turb, vortices, mouseInfl) {
    // Save previous position for line-segment trail
    this.px = this.x;
    this.py = this.y;

    // ── Flow field ───────────────────────────────────────────────────────────
    // Primary (low-frequency) angle: smooth laminar curves
    const a1 = noise2D(this.x * noiseScale + t, this.y * noiseScale * 0.88) * TAU;
    let ax = Math.cos(a1);
    let ay = Math.sin(a1);

    // Turbulent (high-frequency) overlay: blends in as sound gets louder
    if (turb > 0.012) {
      const a2 = noise2D(
        this.x * noiseScale * 4.2 - t * 1.7,
        this.y * noiseScale * 3.5 + t * 0.95
      ) * TAU;
      // Lerp from laminar to turbulent direction
      ax = ax + (Math.cos(a2) - ax) * turb;
      ay = ay + (Math.sin(a2) - ay) * turb;
    }

    // Apply force; speed increases with turbulence
    const speed = CFG.speedBase + turb * CFG.speedTurb;
    this.vx = this.vx * CFG.damping + ax * speed;
    this.vy = this.vy * CFG.damping + ay * speed;

    // ── Vortex forces ────────────────────────────────────────────────────────
    // Each active vortex applies a tangential (rotational) push.
    for (const v of vortices) {
      const dx = this.x - v.x;
      const dy = this.y - v.y;
      const d  = Math.sqrt(dx * dx + dy * dy);
      if (d < v.radius && d > 1) {
        const falloff = (1 - d / v.radius);
        this.vx += (-dy / d) * v.str * falloff;
        this.vy += ( dx / d) * v.str * falloff;
      }
    }

    // ── Mouse influence (fallback when mic is off) ───────────────────────────
    if (mouseInfl) {
      const dx = this.x - mouseInfl.x;
      const dy = this.y - mouseInfl.y;
      const d  = Math.sqrt(dx * dx + dy * dy);
      if (d < mouseInfl.radius && d > 1) {
        const falloff = (1 - d / mouseInfl.radius);
        this.vx += (-dy / d) * mouseInfl.str * falloff;
        this.vy += ( dx / d) * mouseInfl.str * falloff;
      }
    }

    this.x += this.vx;
    this.y += this.vy;
    this.age++;

    // Recycle when expired or escaped off-screen
    if (
      this.age > this.life   ||
      this.x < -30           ||
      this.x > this.w + 30   ||
      this.y < -30           ||
      this.y > this.h + 30
    ) {
      this.reset(false);
    }
  }

  draw(ctx) {
    const t = this.age / this.life;
    // Envelope: fade in and out with a sine curve for organic feel
    const alpha = Math.sin(t * Math.PI) * 0.44 * this.glow;
    if (alpha < 0.008) return;

    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.moveTo(this.px, this.py);
    ctx.lineTo(this.x, this.y);
    ctx.stroke();
  }
}


// ─── Vortex ───────────────────────────────────────────────────────────────────
// Invisible rotational disturbances that emerge with turbulence.
// They fade in, persist, then fade out — visible only through particle motion.

class Vortex {
  constructor(x, y, strength, radius) {
    this.x       = x;
    this.y       = y;
    this.maxStr  = strength;
    this.radius  = radius;
    this.age     = 0;
    this.life    = 80 + (Math.random() * 140) | 0;
    // Randomly clockwise or counterclockwise
    this.spin    = Math.random() < 0.5 ? 1 : -1;
  }

  // Strength envelope: fade in and out over lifetime
  get str()   { return this.maxStr * Math.sin((this.age / this.life) * Math.PI) * this.spin; }
  get alive() { return this.age < this.life; }
  tick()      { this.age++; }
}


// ─── Audio Sampler ────────────────────────────────────────────────────────────
// Reads microphone RMS energy and maps it to a smooth 0–1 level value.

class AudioSampler {
  constructor() {
    this.active  = false;
    this.level   = 0;
    this._buf    = null;
    this._an     = null;
  }

  async enable() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      const ac     = new (window.AudioContext || window.webkitAudioContext)();
      const src    = ac.createMediaStreamSource(stream);
      this._an     = ac.createAnalyser();
      this._an.fftSize = 512;
      this._an.smoothingTimeConstant = 0.75;
      src.connect(this._an);
      this._buf    = new Float32Array(this._an.fftSize);
      this.active  = true;
      return true;
    } catch {
      return false;
    }
  }

  sample() {
    if (!this.active) return;
    this._an.getFloatTimeDomainData(this._buf);
    // Root mean square — gives energy of the signal, not just peaks
    let sum = 0;
    for (const v of this._buf) sum += v * v;
    const rms = Math.sqrt(sum / this._buf.length);
    // Scale: typical quiet room ~0.002 RMS, loud voice/noise ~0.15+
    const raw = Math.min(rms * 14, 1);
    // Smooth so brief spikes don't cause jarring jumps
    this.level = this.level * 0.86 + raw * 0.14;
  }
}


// ─── Canvas & Scene ───────────────────────────────────────────────────────────

const canvas = document.getElementById('canvas');
const ctx    = canvas.getContext('2d');

ctx.lineCap     = 'round';
ctx.strokeStyle = '#ffffff';
ctx.lineWidth   = 0.75;

let W, H;
let particles = [];
let vortices  = [];

function resize() {
  W = canvas.width  = window.innerWidth;
  H = canvas.height = window.innerHeight;
  // Fill black immediately so there is no flash on resize
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  // Rebuild particle array for the new dimensions
  particles = Array.from({ length: CFG.particles }, () => new Particle(W, H));
  vortices  = [];
}

window.addEventListener('resize', resize);
resize();


// ─── Mouse Input ──────────────────────────────────────────────────────────────

const mouse = { x: 0, y: 0, vx: 0, vy: 0, lx: 0, ly: 0 };
const cursorEl = document.getElementById('cursor');

window.addEventListener('mousemove', e => {
  // Instantaneous velocity (smoothed in the loop)
  mouse.vx = (e.clientX - mouse.lx) * 0.55;
  mouse.vy = (e.clientY - mouse.ly) * 0.55;
  mouse.lx = mouse.x;
  mouse.ly = mouse.y;
  mouse.x  = e.clientX;
  mouse.y  = e.clientY;
  cursorEl.style.left = e.clientX + 'px';
  cursorEl.style.top  = e.clientY + 'px';
});

// Basic touch support — maps first touch to mouse position
window.addEventListener('touchmove', e => {
  e.preventDefault();
  const t = e.touches[0];
  mouse.vx = (t.clientX - mouse.lx) * 0.55;
  mouse.vy = (t.clientY - mouse.ly) * 0.55;
  mouse.lx = mouse.x;
  mouse.ly = mouse.y;
  mouse.x  = t.clientX;
  mouse.y  = t.clientY;
}, { passive: false });


// ─── Microphone UI ────────────────────────────────────────────────────────────

const audio    = new AudioSampler();
const micBtn   = document.getElementById('mic-btn');
const statusEl = document.getElementById('status');
let   micOn    = false;

micBtn.addEventListener('click', async () => {
  micBtn.textContent = 'Listening…';
  micBtn.disabled    = true;
  const ok = await audio.enable();
  if (ok) {
    micOn              = true;
    micBtn.textContent = 'Microphone Active';
    statusEl.textContent = 'Sound is now shaping the field';
  } else {
    micBtn.disabled    = false;
    micBtn.textContent = 'Enable Microphone';
    statusEl.textContent = 'Permission denied — using mouse as input';
  }
});


// ─── Main Loop ────────────────────────────────────────────────────────────────

let time       = 0;
let turbulence = 0;

(function loop() {
  requestAnimationFrame(loop);

  // 1. Sample audio or derive turbulence from mouse speed ───────────────────
  audio.sample();

  let target;
  if (micOn && audio.active) {
    target = audio.level;
  } else {
    // Use mouse velocity magnitude as the turbulence proxy
    target  = Math.min(Math.hypot(mouse.vx, mouse.vy) / 22, 1);
    // Decay stored velocity so field calms when mouse stops
    mouse.vx *= 0.87;
    mouse.vy *= 0.87;
  }

  // Asymmetric smoothing: react quickly to loud sound, decay slowly to quiet
  const k = target > turbulence ? CFG.turbRise : CFG.turbFall;
  turbulence += (target - turbulence) * k;

  // 2. Vortex lifecycle ─────────────────────────────────────────────────────
  if (turbulence > CFG.vortexThreshold && Math.random() < turbulence * CFG.vortexRate) {
    vortices.push(new Vortex(
      Math.random() * W,
      Math.random() * H,
      0.006 + turbulence * 0.016, // stronger vortices with more turbulence
      50 + Math.random() * 130    // varied sizes
    ));
  }
  for (const v of vortices) v.tick();
  vortices = vortices.filter(v => v.alive);

  // 3. Fade previous frame — this creates the smoky trail ───────────────────
  // Higher turbulence = faster fade = shorter, crisper trails
  const fade = CFG.trailFadeQuiet + turbulence * (CFG.trailFadeActive - CFG.trailFadeQuiet);
  ctx.globalAlpha = fade;
  ctx.fillStyle   = '#000';
  ctx.fillRect(0, 0, W, H);

  // 4. Update and draw particles ────────────────────────────────────────────
  // Scale increases with turbulence → noise pattern gets tighter, more chaotic
  const noiseScale = CFG.noiseScale * (1 + turbulence * 2.2);
  const t          = time * CFG.noiseTimeStep;

  // Build mouse influence object (only used when mic is not active)
  const mouseInfl = micOn ? null : {
    x:      mouse.x,
    y:      mouse.y,
    radius: 145,
    str:    Math.min(Math.hypot(mouse.vx, mouse.vy) * 0.0004, 0.006),
  };

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth   = 0.75;

  for (const p of particles) {
    p.update(noiseScale, t, turbulence, vortices, mouseInfl);
    p.draw(ctx);
  }

  time++;
})();
