import { LIT_COMMON } from "./lit/shader";

/*
 * God rays toward the camera from the nebula's light (the Tyndall effect:
 * light made visible by what it scatters off): Mitchell's volumetric light
 * scattering as a post-process (GPU Gems 3, ch. 13). A light disc where the
 * nebula's brightest spot is (the scene light, as the lit passes have it),
 * masked by everything in front of it (the hole, the shards, the registered
 * surfaces); then each pixel gathers that mask along the way to the light,
 * decaying, so the light streams out past what blocks it.
 * Both passes at half resolution; the present pass adds the result.
 */

/** Pass 1: the light where it's seen past what's in front of it. */
export const RAYS_MASK_FRAG = /* glsl */ `#version 300 es
precision highp float;
out vec4 outColor;
${LIT_COMMON}
uniform vec2 uMaskSize;
uniform float uRayRadius; // the light disc's radius (in half screen heights)
void main() {
  vec2 uv = gl_FragCoord.xy / uMaskSize;
  vec2 p = vec2(uv.x, 1.0 - uv.y) * uSize;
  float occ = max(1.0 - step(uShatterFar, texture(uShatterA, uv).w), step(0.001, H(p)));
  // Around the nebula's light (uLight: css px, top-left).
  vec2 c = (p - uLight) / uSize.y * 2.0;
  // Flat-topped: a source with an edge, not a haze.
  float light = exp(-pow(dot(c, c) / (uRayRadius * uRayRadius), 3.0));
  outColor = vec4(light * (1.0 - occ), 0.0, 0.0, 1.0);
}`;

/** Pass 2: gathered along the way to the light. */
export const RAYS_FRAG = /* glsl */ `#version 300 es
precision highp float;
out vec4 outColor;
uniform sampler2D uMask;
uniform vec2 uRes;
uniform float uDensity;
uniform float uDecay;
uniform float uWeight;
uniform vec2 uCenter; // the light (uv)
const int SAMPLES = 128;
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 d = (uv - uCenter) * uDensity / float(SAMPLES);
  vec2 s = uv;
  float illum = 1.0;
  float acc = 0.0;
  for (int i = 0; i < SAMPLES; i++) {
    s -= d;
    acc += texture(uMask, s).r * illum * uWeight;
    illum *= uDecay;
  }
  outColor = vec4(acc, 0.0, 0.0, 1.0);
}`;

/** The present pass's part: the rays, in the light's colour. */
export const RAYS_PRESENT_GLSL = /* glsl */ `
uniform sampler2D uRays;
uniform float uRayStrength;
vec3 godRays(vec3 col, vec2 uv) {
  // A small cross blur (it's half resolution).
  vec2 t = 1.5 / vec2(textureSize(uRays, 0));
  float r = texture(uRays, uv).r * 0.4
          + (texture(uRays, uv + vec2(t.x, 0.0)).r + texture(uRays, uv - vec2(t.x, 0.0)).r
           + texture(uRays, uv + vec2(0.0, t.y)).r + texture(uRays, uv - vec2(0.0, t.y)).r) * 0.15;
  return col + uRayStrength * r * uLightColor;
}`;

export const RAYS = {
  radius: 0.3,
  density: 0.9,
  decay: 0.982,
  weight: 0.025,
  strength: 0.45,
};
