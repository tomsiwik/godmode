/*
 * Arms reaching out of the hole (cracks.ts), as the reference art has them
 * round its eyed form: long, curling the same way, each ending in a clawed
 * hand. They are more of the hole: flat in its plane, turning with it, cut
 * out of the scene black (Buffer A, at minus their distance: no outline, no
 * shadow). They writhe slowly, reach and pull back, and flex their fingers.
 *
 * Each frame the skeleton is laid out here (a chain of round, tapering
 * segments per arm and per finger) and Buffer A tests the pixel against it.
 */

const COUNT = 5;
// Points along an arm (root to wrist), fingers per hand, points per finger
// (palm to claw).
const POINTS = 10;
const FINGERS = 4;
const JOINTS = 4;
const STRIDE = POINTS + FINGERS * JOINTS;

// Scene units (the hole is 1.2 to its longest spike).
export const ARMS = {
  // From inside the hole out to about here.
  root: 0.42,
  reach: [0.9, 1.05] as const,
  // How far round each curls (radians) as it goes out.
  sweep: [0.55, 0.85] as const,
  // Half-widths: at the root, at the wrist; the palm.
  width: [0.07, 0.026] as const,
  palm: 0.04,
  // A finger joint's length and the claw's spread (radians across the hand).
  joint: 0.1,
  spread: 1.5,
  // Slow motion (seconds): writhing, reaching, flexing.
  writhe: 9,
  breathe: 17,
  flex: 6,
};

interface Arm {
  angle: number;
  reach: number;
  sweep: number;
  size: number;
  phase: number;
  fingers: { angle: number; length: number }[];
}

const SPECS: Arm[] = (() => {
  let seed = 71;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const lerp = ([a, b]: readonly [number, number], t: number) =>
    a + (b - a) * t;
  return Array.from({ length: COUNT }, (_, k) => ({
    // About evenly round, give or take.
    angle: ((k + 0.35 * (rnd() - 0.5)) / COUNT) * 2 * Math.PI,
    reach: lerp(ARMS.reach, rnd()),
    sweep: lerp(ARMS.sweep, rnd()),
    size: 0.85 + 0.3 * rnd(),
    phase: rnd() * 2 * Math.PI,
    // The first is the thumb: shorter, set apart.
    fingers: Array.from({ length: FINGERS }, (_, f) => ({
      angle:
        (f === 0 ? -0.62 : (f - 1) / (FINGERS - 2) - 0.5) * ARMS.spread +
        0.15 * (rnd() - 0.5),
      length: (f === 0 ? 0.65 : 0.9 + 0.25 * rnd()) * ARMS.joint,
    })),
  }));
})();

/** The skeletons at time t (s): (x, y, half-width) per point, arm by arm. */
export function armPoints(
  t: number,
  out = new Float32Array(COUNT * STRIDE * 3),
) {
  const a = ARMS;
  let o = 0;
  const put = (x: number, y: number, r: number) => {
    out[o++] = x;
    out[o++] = y;
    out[o++] = r;
  };
  for (const arm of SPECS) {
    const ph = arm.phase;
    const reach =
      arm.reach + 0.05 * Math.sin((2 * Math.PI * t) / a.breathe + ph);
    let px = 0;
    let py = 0;
    let dx = 1;
    let dy = 0;
    for (let i = 0; i < POINTS; i++) {
      const s = i / (POINTS - 1);
      // Out from the root, curling round more toward the hand; a slow wave
      // runs down it.
      const th =
        arm.angle +
        arm.sweep * s * s +
        0.07 * s * Math.sin(2 * Math.PI * (1.3 * s - t / a.writhe) + ph);
      const r = a.root + (reach - a.root) * s;
      const x = Math.cos(th) * r;
      const y = Math.sin(th) * r;
      if (i > 0) {
        const l = Math.hypot(x - px, y - py) || 1;
        dx = (x - px) / l;
        dy = (y - py) / l;
      }
      px = x;
      py = y;
      put(x, y, (a.width[0] + (a.width[1] - a.width[0]) * s ** 0.7) * arm.size);
    }
    // The hand: a palm past the wrist, the fingers fanned from it and
    // curling (all one way, as claws), tapering to points.
    const curl = 0.32 + 0.14 * Math.sin((2 * Math.PI * t) / a.flex + ph);
    const hx = px + dx * a.palm * arm.size;
    const hy = py + dy * a.palm * arm.size;
    const base = Math.atan2(dy, dx);
    for (const f of arm.fingers) {
      let fa = base + f.angle;
      let fx = hx;
      let fy = hy;
      put(fx, fy, a.palm * 0.8 * arm.size);
      for (let j = 1; j < JOINTS; j++) {
        const l = f.length * arm.size * (1 - 0.15 * j);
        fx += Math.cos(fa) * l;
        fy += Math.sin(fa) * l;
        fa += curl * (f === arm.fingers[0] ? -1 : 1);
        const w = j === JOINTS - 1 ? 0.002 : 0.019 * (1 - 0.35 * j);
        put(fx, fy, w * arm.size);
      }
    }
  }
  return out;
}

/** A circle round each arm (x, y, r): pixels outside it skip that arm. */
export function armBounds(
  points: Float32Array,
  out = new Float32Array(COUNT * 3),
) {
  for (let k = 0; k < COUNT; k++) {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < STRIDE; i++) {
      const o = (k * STRIDE + i) * 3;
      const r = points[o + 2];
      x0 = Math.min(x0, points[o] - r);
      y0 = Math.min(y0, points[o + 1] - r);
      x1 = Math.max(x1, points[o] + r);
      y1 = Math.max(y1, points[o + 1] + r);
    }
    out[k * 3] = (x0 + x1) / 2;
    out[k * 3 + 1] = (y0 + y1) / 2;
    out[k * 3 + 2] = Math.hypot(x1 - x0, y1 - y0) / 2;
  }
  return out;
}

/** Buffer A's part: inArms, in the hole's frame (its plane, turned with it). */
export const ARMS_GLSL = `
const int ARMS = ${COUNT};
const int ARM_POINTS = ${POINTS};
const int ARM_FINGERS = ${FINGERS};
const int ARM_JOINTS = ${JOINTS};
const int ARM_STRIDE = ${STRIDE};
uniform vec3 uArm[${COUNT * STRIDE}];
uniform vec3 uArmBound[${COUNT}];

// A round segment tapering from a's width to b's (z): inside?
bool inLimb(vec2 p, vec3 a, vec3 b) {
    vec2 pa = p - a.xy, ba = b.xy - a.xy;
    float h = clamp(dot(pa, ba) / dot(ba, ba), 0., 1.);
    return length(pa - ba * h) < mix(a.z, b.z, h);
}

bool inArms(vec2 q) {
    for (int k = 0; k < ARMS; k++) {
        vec3 c = uArmBound[k];
        if (distance(q, c.xy) > c.z) continue;
        int o = k * ARM_STRIDE;
        for (int i = 0; i < ARM_POINTS - 1; i++)
            if (inLimb(q, uArm[o + i], uArm[o + i + 1])) return true;
        // The palm joins the wrist.
        if (inLimb(q, uArm[o + ARM_POINTS - 1], uArm[o + ARM_POINTS])) return true;
        for (int f = 0; f < ARM_FINGERS; f++) {
            int b = o + ARM_POINTS + f * ARM_JOINTS;
            for (int j = 0; j < ARM_JOINTS - 1; j++)
                if (inLimb(q, uArm[b + j], uArm[b + j + 1])) return true;
        }
    }
    return false;
}`;
