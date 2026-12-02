import { EYE_SPOTS } from "./cracks";

/*
 * Eyes in the hole (cracks.ts): after Felipe Tovar-Henao's animated eye
 * mosaic (its eye SDF and blink), simpler, as the reference art has them: a
 * dark grey eye, white sclera, a light grey iris ring and a black pupil, on
 * black. Sixteen (cracks.ts places them), drifting a little.
 * They look to the middle, sometimes out at the viewer, rarely away. Its sine
 * hash is an integer (PCG) hash here.
 *
 * The present pass draws them where Buffer A has the hole: it meets the
 * hole's plane along the same fixed camera ray (shatter.ts), so they stay in it.
 */

export const EYES_GLSL = /* glsl */ `
uniform vec2 uEyeRot;   // the hole's fixed camera (shatter.ts)
uniform float uEyeFov;
uniform float uEyeDist;
uniform float uEyeCell; // the reference eye size (scene units)
uniform float uEyePx;   // of those per screen pixel (antialiasing)

const int EYES = ${EYE_SPOTS.length};
const vec2 EYE_AT[EYES] = vec2[](${EYE_SPOTS.map((e) => `vec2(${e.at[0].toFixed(4)}, ${e.at[1].toFixed(4)})`).join(", ")});
const float EYE_SIZE[EYES] = float[](${EYE_SPOTS.map((e) => e.size.toFixed(4)).join(", ")});
// open (eye SDF exponent), dark eyeball (0/1), stretch, tilt
const vec4 EYE_LOOK[EYES] = vec4[](${EYE_SPOTS.map((e) => `vec4(${e.open.toFixed(3)}, ${e.dark}.0, ${e.stretch.toFixed(3)}, ${e.tilt.toFixed(3)})`).join(", ")});

const float E_PI = 3.14159265359;

uint ePcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
float eHash(vec2 p, float seed) {
  uvec2 q = uvec2(ivec2(floor(p)) + 32768);
  return float(ePcg(q.x ^ ePcg(q.y ^ ePcg(uint(seed))))) / 4294967295.0;
}

float fold(float x) { return abs(mod(x + 1.0, 2.0) - 1.0); }
vec2 eRotate(vec2 v, float a) { return v * mat2(cos(a), -sin(a), sin(a), cos(a)); }

// The eye's outline; s opens (2) and closes (10) it.
float eyeSDF(vec2 v, float s) {
  float o = 0.125;
  vec2 uv = abs(v * vec2(1.0 + o, 1.0));
  float x = clamp(uv.x * (1.0 - o), 0.0, 0.5);
  uv -= vec2(0.5, pow(cos(x * E_PI) / s, s));
  return length(max(vec2(0.0), uv)) + min(0.0, max(uv.x, uv.y));
}

// The reference's colours (display sRGB): dark grey eye, white sclera, light
// grey iris ring, black pupil.
const vec3 E_EYE = vec3(0.2, 0.195, 0.21);
const vec3 E_SCLERA = vec3(0.95);
const vec3 E_SCLERA_DARK = vec3(0.3, 0.295, 0.31);
const vec3 E_RING = vec3(0.74, 0.74, 0.76);
const vec3 E_PUPIL = vec3(0.0);

// gaze: where the iris sits in the sclera (eye units).
vec4 eyeAt(vec2 v, float b, vec2 gaze, vec3 scleraCol, float e) {
  float sdf = eyeSDF(v * 1.06, b);
  float inside = smoothstep(e, 0.0, sdf + e);
  float sclera = smoothstep(e, 0.0, length(v) - 0.25);
  vec3 col = mix(E_EYE, scleraCol, sclera);
  // The upper lid's shadow on the eyeball (faked: the eye shape, lowered;
  // the plane is seen from below, so screen down is +y here).
  float lowered = eyeSDF((v - vec2(0.0, 0.08)) * 1.06, b);
  col *= 1.0 - 0.45 * smoothstep(-0.06, 0.02, lowered) * sclera;
  float d = length(v - gaze);
  float shade = 1.0 - 0.45 * smoothstep(-0.06, 0.02, lowered);
  col = mix(col, E_RING * shade, smoothstep(e, 0.0, d - 0.125) * sclera);
  col = mix(col, E_PUPIL, smoothstep(e, 0.0, d - 0.06) * sclera);
  return vec4(col, inside);
}

// Where an eye looks (-1: out, 0: at the viewer, 1: to the middle), on its own
// slow clock: mostly to the middle, sometimes about straight out (watching
// back), rarely out, and then for longer; quick moves between.
float lookAt(float t, float seed) {
  const float HOLD = 3.5;
  float k = t / HOLD + seed * 17.0;
  float n = floor(k);
  float pick = eHash(vec2(n, seed * 101.0), 11.0);
  float prev = eHash(vec2(n - 1.0, seed * 101.0), 11.0);
  // An outward look lasts two holds (it starts one, the next keeps it).
  float out1 = step(0.94, pick), out0 = step(0.94, prev);
  float now = out1 + out0 > 0.0 ? -1.0 : pick < 0.68 ? 1.0 : 0.15;
  float last;
  {
    float pp = eHash(vec2(n - 2.0, seed * 101.0), 11.0);
    last = out0 + step(0.94, pp) > 0.0 ? -1.0 : prev < 0.68 ? 1.0 : 0.15;
  }
  return mix(last, now, smoothstep(0.0, 0.06, fract(k)));
}

// The eyes at q (the hole's plane, scene units), over col: each at its spot,
// drifting a little about it.
vec3 eyesAt(vec3 col, vec2 q, float time) {
  float e = max(0.005, uEyePx);
  vec4 acc = vec4(0.0);
  for (int k = 0; k < EYES; k++) {
    vec2 at = EYE_AT[k];
    float size = EYE_SIZE[k];
    float seed = float(k) + 1.0;
    float t = time * (0.8 + 0.4 * eHash(vec2(seed), 1.0)) + seed * 37.0;
    at += vec2(cos(t * 0.11), sin(t * 0.13)) * 0.015;
    vec2 v = (q - at) / size;
    if (dot(v, v) > 0.36) continue;
    vec4 look = EYE_LOOK[k];
    // Level on screen, give or take its own fixed tilt.
    float tilt = look.w;
    v = eRotate(v, tilt) * vec2(look.z, 1.0);
    float b = look.x + 8.0 * pow(fold(t * 0.1), 100.0);
    // Toward the middle (the hole's, behind the terminal), in the eye's frame.
    vec2 toMid = eRotate(-normalize(at), tilt);
    vec2 gaze = toMid * 0.1 * lookAt(time, eHash(vec2(seed), 5.0));
    vec3 scleraCol = look.y > 0.5 ? E_SCLERA_DARK : E_SCLERA;
    vec4 eye = eyeAt(v, b, gaze, scleraCol, e / size * uEyeCell);
    acc = mix(acc, eye, eye.a);
  }
  return mix(col, acc.rgb, acc.a);
}

// Where this pixel's ray meets the hole's plane (as Buffer A's march does).
vec2 holePlaneAt(vec2 uv01, float aspect) {
  vec2 uv = uv01 * 2.0 - 1.0;
  uv.x *= aspect;
  vec3 ro = vec3(0.0, 0.0, -uEyeDist);
  vec3 rd = normalize(vec3(uv, uEyeFov));
  rd.yz = eRotate(rd.yz, uEyeRot.y);
  ro.yz = eRotate(ro.yz, uEyeRot.y);
  rd.xz = eRotate(rd.xz, uEyeRot.x);
  ro.xz = eRotate(ro.xz, uEyeRot.x);
  return (ro + rd * (-ro.y / rd.y)).xz;
}`;

export const EYES = { cell: 0.16 };
