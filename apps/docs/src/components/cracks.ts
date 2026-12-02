/*
 * The hole behind the terminal: one shape broken out of the scene like glass,
 * spiked, its edges straight (as glass breaks), its outline as many edges as
 * the flying pieces had on theirs (fewer, as spikes: below). It's flat, in
 * the shards' plane, seen by a fixed camera (shatter.ts's Buffer A meets it
 * once per ray): it stays put while the shards orbit, plain black.
 */

// The hole's outline: 16 spikes, each a tip and a notch (32 edges). The
// flying pieces (41, 3 to 7 edges each, 164 in all) had 39 edges on the
// triangles' outlines between them; the hole has a few fewer (some of its
// breaks come from within the glass), as spikes (stylized).
const SPIKES = 16;

// Its size (scene units: its longest spike).
export const FORM = { size: 1.2 };

const HOLE = (() => {
  let seed = 23;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const step = (2 * Math.PI) / SPIKES;
  const v: [number, number][] = [];
  for (let i = 0; i < SPIKES; i++) {
    const a = i * step + (rnd() - 0.5) * step * 0.5;
    // Tips at uneven lengths (a few long), notches part way in.
    const tip = 0.45 + 0.55 * rnd() ** 1.5;
    const notch = 0.36 + 0.2 * rnd();
    const b = a + step * (0.35 + 0.3 * rnd());
    v.push([Math.cos(a) * tip, Math.sin(a) * tip]);
    v.push([Math.cos(b) * notch, Math.sin(b) * notch]);
  }
  const r = Math.max(...v.map(([x, y]) => Math.hypot(x, y)));
  return v.map(([x, y]) => [(x / r) * FORM.size, (y / r) * FORM.size]);
})();

// The eyes in it (eyes.ts): 16 at random places, wholly inside it and apart,
// their sizes rising steeply (mostly small, one or two big), each a little its
// own: stretched or tilted, some less open, some with a dark eyeball. Placed
// biggest first, where there's room.
const inHole = (x: number, y: number) => {
  let inside = false;
  for (let i = 0, j = HOLE.length - 1; i < HOLE.length; j = i++) {
    const [ax, ay] = HOLE[i];
    const [bx, by] = HOLE[j];
    if (ay > y !== by > y && x < ax + ((y - ay) * (bx - ax)) / (by - ay))
      inside = !inside;
  }
  return inside;
};
export const EYE_SPOTS = (() => {
  let seed = 41;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const n = 16;
  const [small, big] = [0.1, 0.68];
  const sizes = Array.from(
    { length: n },
    (_, k) => small * (big / small) ** ((k / (n - 1)) ** 2.6),
  ).reverse();
  // Mostly out past the terminal (the hole turns behind it).
  const clear = 0.5;
  const placed: { at: [number, number]; size: number }[] = [];
  for (let size of sizes) {
    // Too big to fit anywhere: a little smaller, until it does.
    for (let tries = 0; tries < 20000; tries++) {
      if (tries % 2000 === 1999) size *= 0.9;
      const a = rnd() * 2 * Math.PI;
      const r = clear + rnd() * (FORM.size - clear);
      const at: [number, number] = [Math.cos(a) * r, Math.sin(a) * r];
      const fits = Array.from({ length: 12 }, (_, k) => (k / 12) * 2 * Math.PI)
        .map((b) => [
          at[0] + Math.cos(b) * size * 0.6,
          at[1] + Math.sin(b) * size * 0.6,
        ])
        .every(([x, y]) => inHole(x, y));
      const apart = placed.every(
        (e) =>
          Math.hypot(e.at[0] - at[0], e.at[1] - at[1]) > (e.size + size) * 0.6,
      );
      if (fits && apart) {
        placed.push({ at, size });
        break;
      }
    }
  }
  return placed.map((e) => ({
    ...e,
    // 2 is open; a little more closes it a lot (the eye SDF's exponent).
    open: rnd() < 0.35 ? 2.15 + rnd() * 0.3 : 2.0,
    dark: rnd() < 0.25 ? 1 : 0,
    stretch: 0.9 + rnd() * 0.2,
    tilt: (rnd() - 0.5) * 0.6,
  }));
})();

const f = (x: number) => x.toFixed(5);

/** Its GLSL: inForm, the hole in the scene's xz plane (as the shards lie). */
export const FORM_GLSL = `
const int FORM_N = ${HOLE.length};
const vec2 FORM_V[FORM_N] = vec2[](${HOLE.map((v) => `vec2(${f(v[0])}, ${f(v[1])})`).join(", ")});

// Inside the outline (crossings of a ray along +x, odd: in).
bool inForm(vec2 q) {
    if (dot(q, q) > ${f(FORM.size * FORM.size)}) return false;
    bool inside = false;
    for (int i = 0, j = FORM_N - 1; i < FORM_N; j = i++) {
        vec2 a = FORM_V[i], b = FORM_V[j];
        if ((a.y > q.y) != (b.y > q.y) &&
            q.x < a.x + (q.y - a.y) * (b.x - a.x) / (b.y - a.y))
            inside = !inside;
    }
    return inside;
}`;

// Breaks running out from the hole into the scene, as glass cracks from a
// hole: short straight runs from some of its spikes' tips, bending
// a little at each step, now and then forking, tapering to nothing; a few
// cross-cracks between neighbours. More of the hole: Buffer A cuts them out
// (black, unoutlined, as it is), the present pass draws their black
// antialiased, the tips fading out.
export const CRACKS = {
  // Half-width at the root (scene units; ~0.0016 to a css px at 900 high).
  width: 0.0025,
  // A run's length out from its tip.
  length: [0.22, 0.55] as const,
  // The share of tips that crack, of runs that fork (per step), of
  // neighbours joined by a cross-crack.
  tips: 0.6,
  forks: 0.08,
  cross: 0.3,
};

const OUT = (() => {
  let seed = 59;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  type Seg = [number, number, number, number, number, number];
  const segs: Seg[] = [];
  const groups: { from: number; to: number }[] = [];
  const runs: [number, number][][] = [];
  // One run from p heading a: segment by segment, drawn back toward going
  // straight out, tapering by what's left of it.
  const run = (
    x: number,
    y: number,
    a: number,
    length: number,
    width: number,
    fork: boolean,
  ) => {
    const pts: [number, number][] = [[x, y]];
    let left = length;
    while (left > 0.01) {
      const step = Math.min(left, 0.06 + 0.08 * rnd());
      const out = Math.atan2(y, x);
      a += (rnd() - 0.5) * 0.5;
      a += Math.atan2(Math.sin(out - a), Math.cos(out - a)) * 0.2;
      const nx = x + Math.cos(a) * step;
      const ny = y + Math.sin(a) * step;
      const w0 = width * (left / length) ** 0.8;
      left -= step;
      const w1 = width * (left / length) ** 0.8;
      segs.push([x, y, nx, ny, w0, w1]);
      [x, y] = [nx, ny];
      pts.push([x, y]);
      if (fork && left > 0.15 && rnd() < CRACKS.forks)
        run(
          x,
          y,
          a + (rnd() < 0.5 ? -1 : 1) * (0.45 + 0.4 * rnd()),
          left * (0.35 + 0.3 * rnd()),
          w1 * 0.8,
          false,
        );
    }
    return pts;
  };
  for (let i = 0; i < HOLE.length; i++) {
    const tip = i % 2 === 0;
    if (rnd() > (tip ? CRACKS.tips : 0)) continue;
    const [x, y] = HOLE[i];
    const from = segs.length;
    const [l0, l1] = CRACKS.length;
    const pts = run(
      x,
      y,
      Math.atan2(y, x) + (rnd() - 0.5) * 0.4,
      l0 + (l1 - l0) * rnd(),
      CRACKS.width * (tip ? 1 : 0.7),
      true,
    );
    runs.push(pts);
    groups.push({ from, to: segs.length });
  }
  // Cross-cracks: neighbouring runs joined part way out, jagged.
  for (let k = 0; k < runs.length; k++) {
    if (rnd() > CRACKS.cross) continue;
    const a = runs[k];
    const b = runs[(k + 1) % runs.length];
    const pa = a[Math.min(a.length - 1, 2 + Math.floor(rnd() * 4))];
    const r = Math.hypot(pa[0], pa[1]);
    const pb = b.reduce((m, p) =>
      Math.abs(Math.hypot(p[0], p[1]) - r) <
      Math.abs(Math.hypot(m[0], m[1]) - r)
        ? p
        : m,
    );
    if (Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) > 0.7) continue;
    const from = segs.length;
    let [x, y] = pa;
    const n = 3;
    for (let j = 1; j <= n; j++) {
      const t = j / n;
      const jit = j < n ? (rnd() - 0.5) * 0.06 : 0;
      const nx = pa[0] + (pb[0] - pa[0]) * t - (pb[1] - pa[1]) * jit;
      const ny = pa[1] + (pb[1] - pa[1]) * t + (pb[0] - pa[0]) * jit;
      if (inHole(nx, ny) || inHole((x + nx) / 2, (y + ny) / 2)) break;
      segs.push([x, y, nx, ny, CRACKS.width * 0.5, CRACKS.width * 0.5]);
      [x, y] = [nx, ny];
    }
    if (segs.length > from) groups.push({ from, to: segs.length });
  }
  // A circle round each group: pixels outside skip it.
  const bounds = groups.map(({ from, to }) => {
    const xs = segs.slice(from, to).flatMap((s) => [s[0], s[2]]);
    const ys = segs.slice(from, to).flatMap((s) => [s[1], s[3]]);
    const [x0, x1, y0, y1] = [
      Math.min(...xs),
      Math.max(...xs),
      Math.min(...ys),
      Math.max(...ys),
    ];
    return [
      (x0 + x1) / 2,
      (y0 + y1) / 2,
      Math.hypot(x1 - x0, y1 - y0) / 2 + CRACKS.width,
    ];
  });
  return { segs, groups, bounds };
})();

/** The present pass's part: how much of a crack covers q (the hole's frame). */
export const CRACKS_GLSL = `
const int CRACK_SEGS = ${OUT.segs.length};
const int CRACK_GROUPS = ${OUT.groups.length};
const vec4 CRACK_AB[CRACK_SEGS] = vec4[](${OUT.segs.map((s) => `vec4(${f(s[0])}, ${f(s[1])}, ${f(s[2])}, ${f(s[3])})`).join(", ")});
const vec2 CRACK_W[CRACK_SEGS] = vec2[](${OUT.segs.map((s) => `vec2(${f(s[4])}, ${f(s[5])})`).join(", ")});
const ivec2 CRACK_RANGE[CRACK_GROUPS] = ivec2[](${OUT.groups.map((g) => `ivec2(${g.from}, ${g.to})`).join(", ")});
const vec3 CRACK_BOUND[CRACK_GROUPS] = vec3[](${OUT.bounds.map((b) => `vec3(${f(b[0])}, ${f(b[1])}, ${f(b[2])})`).join(", ")});

// Buffer A's: inside one, where it's wide enough to cut (px: scene units per
// device pixel; past that the present pass fades it out).
bool inCracks(vec2 q, float px) {
  for (int g = 0; g < CRACK_GROUPS; g++) {
    vec3 c = CRACK_BOUND[g];
    if (distance(q, c.xy) > c.z + px) continue;
    for (int i = CRACK_RANGE[g].x; i < CRACK_RANGE[g].y; i++) {
      vec4 s = CRACK_AB[i];
      vec2 pa = q - s.xy, ba = s.zw - s.xy;
      float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
      float w = mix(CRACK_W[i].x, CRACK_W[i].y, h);
      if (w > 0.3 * px && length(pa - ba * h) < max(w, 0.5 * px)) return true;
    }
  }
  return false;
}

// The present pass's: how much of one covers q. A tip thinner than a pixel
// fades.
float outsideCracks(vec2 q, float px) {
  float cov = 0.0;
  for (int g = 0; g < CRACK_GROUPS; g++) {
    vec3 c = CRACK_BOUND[g];
    if (distance(q, c.xy) > c.z + px) continue;
    for (int i = CRACK_RANGE[g].x; i < CRACK_RANGE[g].y; i++) {
      vec4 s = CRACK_AB[i];
      vec2 pa = q - s.xy, ba = s.zw - s.xy;
      float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
      float w = mix(CRACK_W[i].x, CRACK_W[i].y, h);
      float d = length(pa - ba * h) - max(w, 0.5 * px);
      cov = max(cov, clamp(0.5 - d / px, 0.0, 1.0) * min(1.0, w / (0.5 * px)));
    }
  }
  return cov;
}`;

/**
 * Their mask, drawn once (they stay put; the hole's fixed camera, as Buffer
 * A's): r, how much of a crack covers the pixel (the present pass's black);
 * g, 1 where Buffer A cuts one out.
 */
export const CRACKS_FRAG = `#version 300 es
precision highp float;
out vec4 fragColor;
uniform vec3 iResolution;
uniform float uDist;
uniform float uFov;
uniform float uTilt;
${CRACKS_GLSL}
vec2 cRotate(vec2 p, float a) { float s = sin(a), c = cos(a); return p * mat2(c, -s, s, c); }
void main() {
  vec2 uv = gl_FragCoord.xy / iResolution.xy * 2. - 1.;
  uv.x *= iResolution.x / iResolution.y;
  vec3 ro = vec3(0, 0, -uDist);
  vec3 rd = normalize(vec3(uv, uFov));
  rd.yz = cRotate(rd.yz, uTilt);
  ro.yz = cRotate(ro.yz, uTilt);
  vec2 h = (ro + rd * (-ro.y / rd.y)).xz;
  float px = 2. * uDist / uFov / iResolution.y;
  fragColor = vec4(outsideCracks(h, px), inCracks(h, px) ? 1. : 0., 0, 1);
}`;
