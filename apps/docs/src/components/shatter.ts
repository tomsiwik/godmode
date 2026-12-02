import { ARMS_GLSL } from "./arms";
import { FORM_GLSL } from "./cracks";

/*
 * The shattered shards behind the terminal: a Shadertoy's raymarched, cut and
 * pulled-apart prisms (Buffer A: normal + distance) and their outlines by edge
 * detection with a per-channel feedback trail (Buffer B), ported as is. Its
 * Image pass only adds glitches timed to its song, so it's left out. Instead of
 * the Shadertoy's timeline (pieces flying in and closing up), the camera here
 * orbits the pulled-apart pieces slowly, and the present pass shows them as
 * black holes in the nebula with these outlines.
 */

// The extra cuts: planes around the middle, at even angles (jittered), tilted
// a little off the prisms' faces so the pieces come out as triangles.
const EXTRA = (() => {
  let seed = 7;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const n = 2;
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI + rnd() * 0.25;
    const tilt = (rnd() - 0.5) * 0.5;
    const len = Math.hypot(Math.cos(a), tilt, Math.sin(a));
    const r = rnd() * 0.25;
    const b = rnd() * 2 * Math.PI;
    return {
      off: [r * Math.cos(b), 0, r * Math.sin(b) - 0.2],
      dir: [Math.cos(a) / len, tilt / len, Math.sin(a) / len],
    };
  });
})();
const vec = (v: number[]) => `vec3(${v.map((x) => x.toFixed(4)).join(", ")})`;

const COMMON = `
#define PI 3.14159265359
#define SQ1_2 0.70710678118

#define MAX_STEPS 100
#define EPS .0001
`;

export const SHATTER_A_FRAG = `#version 300 es
precision highp float;
out vec4 fragColor;
uniform vec3 iResolution;
// The pieces' displacement, the camera's rotation (around y, then x) and its
// lens (the Shadertoy's FOV: larger is narrower) and distance (its 3).
uniform float uAmount;
uniform bool uArmsAndEyes;
uniform vec2 uRot;
// The hole's camera: fixed (the orbit's start; the hole and its cracks stay).
uniform vec2 uHoleRot;
// Its cracks (cracks.ts), drawn once: g, where they cut.
uniform sampler2D uCracks;
uniform float uFov;
uniform float uDist;
${COMMON}
// As far past the pieces as the Shadertoy's 5 from its camera at 3.
#define RENDER_DIST (uDist + 2.)

// a bunch of constants to set up the place and directon of the cuts
const vec3 OFF_TOP_M_RIGHT = vec3(0, -.21,0);
const vec3 DIR_TOP_M_RIGHT = normalize(vec3(.2, -.14, -.1));
const vec3 OFF_TOP_M_LEFT = vec3(-.09, 0, 0);
const vec3 DIR_TOP_M_LEFT = normalize(vec3(.2, .075, 0));
const vec3 OFF_TOP_K = vec3(-.57, 0, 0);
const vec3 DIR_TOP_K = normalize(vec3(.1, -.2, -.1));
const vec3 OFF_BOT_K = vec3(-.57, 0, 0);
const vec3 DIR_BOT_K = normalize(vec3(-.1, -.2, .1));
const vec3 OFF_BOT_R = vec3(0, 0, -.17);
const vec3 DIR_BOT_R = normalize(vec3(.1, .18, .1));
const vec3 OFF_A = vec3(.4, 0,0);
const vec3 DIR_A = normalize(vec3(.12, -.1, .1));
const vec3 OFF_I = vec3(.3, 0, 0);
const vec3 DIR_I = normalize(vec3(.1, 0, -.2));
const vec3 OFF_M_LEFT = vec3(-.169, 0, 0);
const vec3 DIR_M_LEFT = normalize(vec3(.1, 0, 0));
const vec3 OFF_R_RIGHT = vec3(0, 0, .21);
const vec3 DIR_R_RIGHT = normalize(vec3(.1, .18, .1));
const vec3 OFF_R_LEFT = vec3(0, 0, -.165);
const vec3 DIR_R_LEFT = normalize(vec3(.1, 0, .1));

// the displacement amount
float _amount;


// rotate 2d space with given angle
void tRotate(inout vec2 p, float angel) {
    float s = sin(angel), c = cos(angel);
    p *= mat2(c, -s, s, c);
}

float opU(float a, float b) { return min(a, b); }
float opS(float a, float b) { return max(a, -b); }

// split down space along a plane with normal 'amount' a the point 'offset' and
// pull apart in two directions; returns the signed distance to the split
float tStretch(inout vec3 p, vec3 offset, vec3 direction, float amount) {
    float s = dot(p -= offset, direction);
    p -= direction * clamp(s, -amount, amount) - offset;
    return abs(s) - amount;
}

// signed distance to a prism
float sdPrism(vec3 p) {
    float d = abs(p.y) - .1;
    d = opS(d, -p.z);
    d = opS(d, .4 + (p.z - abs(p.x)) * SQ1_2);
    return d;
}

${FORM_GLSL}
${ARMS_GLSL}

float sdTopPrism(vec3 p, float amount) {
    p -= clamp(amount, 0., .02) * vec3(0,1, 4);
    float cut = tStretch(p, OFF_TOP_M_RIGHT, DIR_TOP_M_RIGHT, amount);
    cut = opU(cut, tStretch(p, OFF_TOP_M_LEFT, DIR_TOP_M_LEFT, amount));
    cut = opU(cut, tStretch(p, OFF_TOP_K * (1.+amount * 3.), DIR_TOP_K, amount));
    float d = sdPrism(p - vec3(0, .1 + amount, 0));
    return opS(d, cut);
}

float sdBottomPrism(vec3 p, float amount) {
    float cut = tStretch(p, OFF_BOT_K * (1.+amount * 3.), DIR_BOT_K, amount);
    cut = opU(cut, tStretch(p, OFF_BOT_R, DIR_BOT_R, amount));
    float d = sdPrism(p + vec3(0, .1 + amount, 0));
    return opS(d, cut);
}

// More breaks than the Shadertoy's: a ring of cuts through the middle, each
// pulled apart a fraction of its own.
const int EXTRA_CUTS = ${EXTRA.length};
const vec3 EXTRA_OFF[EXTRA_CUTS] = vec3[](${EXTRA.map((c) => vec(c.off)).join(", ")});
const vec3 EXTRA_DIR[EXTRA_CUTS] = vec3[](${EXTRA.map((c) => vec(c.dir)).join(", ")});
uniform float uExtra;

float map(vec3 p) {
    p.z -= .2;
    float cut = 1e9;
    for (int i = 0; i < EXTRA_CUTS; ++i)
        cut = opU(cut, tStretch(p, EXTRA_OFF[i], EXTRA_DIR[i], _amount * uExtra));
    cut = opU(cut, tStretch(p, OFF_A, DIR_A, _amount));
    cut = opU(cut, tStretch(p, OFF_I, DIR_I, _amount));
    cut = opU(cut, tStretch(p, OFF_M_LEFT * (1. + _amount * 15.), DIR_M_LEFT, _amount));
    cut = opU(cut, tStretch(p, OFF_R_RIGHT, DIR_R_RIGHT, _amount));
    cut = opU(cut, tStretch(p, OFF_R_LEFT * (1. + _amount * 10.), DIR_R_LEFT, _amount));
    float d = opU(sdTopPrism(p, _amount), sdBottomPrism(p, _amount));
    return opS(d, cut);
}

float trace(vec3 ro, vec3 rd, float maxDist) {
    float total = 0.;
    for (int i = 0; i < MAX_STEPS; ++i) {
        float d = map(ro + rd * total);
        total += d;
        if (d < EPS || maxDist < total) break;
    }
    return total;
}

vec3 getNormal(vec3 p) {
    vec2 e = vec2(.0001, 0);
    return normalize(vec3(
        map(p + e.xyy) - map(p - e.xyy),
        map(p + e.yxy) - map(p - e.yxy),
        map(p + e.yyx) - map(p - e.yyx)
    ));
}

void main() {
    vec2 uv = gl_FragCoord.xy / iResolution.xy * 2. - 1.;
    uv.x *= iResolution.x / iResolution.y;
    vec3 ro = vec3(0, 0, -uDist);
    vec3 rd = normalize(vec3(uv, uFov));
    _amount = uAmount;
    tRotate(rd.yz, uRot.y);
    tRotate(rd.xz, uRot.x);
    tRotate(ro.yz, uRot.y);
    tRotate(ro.xz, uRot.x);
    float dist = trace(ro, rd, RENDER_DIST);
    // (Buffer B reads no normal where the ray missed: skip it there.)
    vec3 normal = dist < RENDER_DIST ? getNormal(ro + rd * dist) : vec3(0);
    // normal and the distance marched
    fragColor = vec4(normal, dist);
    // The hole: flat in the middle (the shards' plane), whole, and behind
    // every shard (only where the ray missed them). At minus its distance: it
    // casts no shadow.
    // It stays put (seen by the fixed camera), its cracks (cracks.ts) with
    // it; its arms (arms.ts) reach out of it and turn with the orbit at half
    // its pace.
    float t = -ro.y / rd.y;
    vec2 q = (ro + rd * t).xz;
    tRotate(q, -0.5 * uRot.x);
    vec3 ro0 = vec3(0, 0, -uDist);
    vec3 rd0 = normalize(vec3(uv, uFov));
    tRotate(rd0.yz, uHoleRot.y);
    tRotate(ro0.yz, uHoleRot.y);
    vec2 h = (ro0 + rd0 * (-ro0.y / rd0.y)).xz;
    bool crack = texture(uCracks, gl_FragCoord.xy / iResolution.xy).g > .5;
    if (t > 0. && dist >= RENDER_DIST && (crack || inForm(h) || (uArmsAndEyes && inArms(q))))
        fragColor = vec4(0, -sign(rd.y), 0, -t);
}`;

export const SHATTER_B_FRAG = `#version 300 es
precision highp float;
out vec4 fragColor;
uniform vec3 iResolution;
uniform sampler2D iChannel0; // Buffer A
uniform sampler2D iChannel1; // this buffer, last frame
uniform float uFar;
uniform float uEdge;
${COMMON}
#define RENDER_DIST uFar
#define SHARD(w) (w >= 0. && w < RENDER_DIST)
// A shard at a, in front of what's at b (another shard, nothing, the hole).
#define FRONT(a, b) (SHARD(a) && (b >= 0. || a < -(b)))

void main() {
    vec2 uv = gl_FragCoord.xy / iResolution.xy;
    vec4 tex = texture(iChannel0, uv);
    vec4 b = texture(iChannel1, uv);

    // radius to check around current point (in pixels: thinner lines)
    vec2 o = uEdge / iResolution.xy;

    fragColor = vec4(0);

    // walk in a circle around the current pixel and check the neighborhood
    for (float t = 0.; t < 2. * PI; t += .125 * PI) {
        vec4 s = texture(iChannel0, uv + vec2(cos(t),sin(t)) * o);
        // Only the shards are outlined (on both sides of their edge): the
        // hole, its arms and cracks (at minus their distance) are plain black,
        // so where one is in front of a shard, that edge is theirs: none.
        // (Whose edge, by the nearest pixel: the filtered sample between the
        // hole and nothing reads as a shard.)
        float n = texelFetch(iChannel0, ivec2(gl_FragCoord.xy + round(vec2(cos(t), sin(t)) * uEdge)), 0).w;
        float k = FRONT(tex.w, n) || FRONT(n, tex.w) ? 1. : 0.;
        if (tex.w < RENDER_DIST) {
            if (abs(tex.w - s.w) > .04 || acos(clamp(dot(tex.xyz, s.xyz), -1., 1.)) > .2) {
                // we're at the edge of a shape
                fragColor += vec4(.15 * k);
            }
        } else {
            if (s.w < RENDER_DIST) {
                // we're at the edge of the geometry
                fragColor += vec4(.15 * k);
            }
        }
    }

    // mix with previous frame, different color channels have
    // different weights for that sweet chromatic aberation feel
    fragColor = mix(fragColor, b, vec4(.96, .97, .98, 1.));
}`;

/** The present pass's part: the pieces cut out of the scene, and outlined. */
export const SHATTER_PRESENT_GLSL = `
uniform sampler2D uShatterB;
// (uShatterA and uShatterFar are LIT_COMMON's: the shards cast shadows.)
vec3 shatter(vec3 col, vec2 p, vec3 inside) {
  // Inside a piece: black (or what's in the hole).
  vec2 uv = vec2(p.x / uSize.x, 1.0 - p.y / uSize.y);
  float cut = 1.0 - step(uShatterFar, texture(uShatterA, uv).w);
  return mix(col, inside, cut) + texture(uShatterB, uv).rgb;
}`;

// Slow orbit of the pulled-apart pieces (seconds per turn) and their framing.
export const SHATTER = {
  amount: 0.1,
  // The extra cuts' share of it.
  extra: 0.6,
  // Outline sampling radius, in device pixels.
  edge: 1,
  breathe: 0.02,
  breathePeriod: 47,
  turn: 240,
  tilt: -1.43,
  tiltSway: 0.25,
  tiltPeriod: 83,
  fov: 9.5,
  dist: 7,
  // Their height off the nebula, in ladder units (the monitor stands 0.3): the
  // shadows they cast.
  height: 0.15,
};

/** Uniforms for time t (s). */
export function shatterView(t: number) {
  const s = SHATTER;
  return {
    amount:
      s.amount + s.breathe * Math.sin((2 * Math.PI * t) / s.breathePeriod),
    rot: [
      (-2 * Math.PI * t) / s.turn,
      s.tilt + s.tiltSway * Math.sin((2 * Math.PI * t) / s.tiltPeriod),
    ] as const,
    // The hole's (and its eyes' and cracks'): where the orbit starts.
    holeRot: [0, s.tilt] as const,
    fov: s.fov,
    dist: s.dist,
    extra: s.extra,
    height: s.height,
    edge: s.edge,
    // RENDER_DIST: marched this far, missed.
    far: s.dist + 2,
  };
}
