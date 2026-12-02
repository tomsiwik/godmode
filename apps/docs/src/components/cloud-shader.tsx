import { useEffect, useRef } from "react";
import { armBounds, armPoints } from "./arms";
import { CRACKS_FRAG } from "./cracks";
import { EYES, EYES_GLSL } from "./eyes";
import { RAYS, RAYS_FRAG, RAYS_MASK_FRAG, RAYS_PRESENT_GLSL } from "./godrays";
import { litParams } from "./lit/params";
import { litEntries, setLitLightColor } from "./lit/registry";
import {
  BLUR,
  BRIGHT,
  COMPOSITE,
  LIT_COMMON,
  LIT_SHADE,
  MAX_SHAPES,
  SHADOW_FRAG,
} from "./lit/shader";
import {
  SHATTER_A_FRAG,
  SHATTER_B_FRAG,
  SHATTER_PRESENT_GLSL,
  shatterView,
} from "./shatter";

// WebGL2 port of a multipass Shadertoy volumetric gyroid-cloud shader, with the
// Shadertoy's preview/refine split replaced by one temporally accumulated path:
//   1. Cloud pass: each frame marches 1/16 of the pixels (one cell of a 4x4
//      grid, in Bayer order) with few, jittered steps, into a 1/4-res target.
//   2. Resolve pass: blends those samples into a float history buffer that
//      stores a running mean and sample count per pixel.
//   3. Present pass: tonemap + gamma.
// Rendering stops once every pixel holds MAX_SAMPLES samples.
// The camera is fixed at the Shadertoy's initial view (mouse look dropped).
// The background is a static kaliset nebula; its stars are drawn in the present
// pass so they twinkle after the clouds have converged. The blue-noise texture
// is dropped; dithering uses interleaved gradient noise instead.

const VERT = `#version 300 es
in vec2 position;
void main() { gl_Position = vec4(position, 0.0, 1.0); }`;

// Pixels are marched in a TILE x TILE interleave, one phase per frame.
const TILE = 4;

const CAMERA_GLSL = `
#define FOV 55.0
#define TILE ${TILE}
vec3 rayDirection(float fieldOfView, vec2 fragCoord) {
  vec2 xy = fragCoord - iResolution.xy / 2.0;
  float z = (0.5 * iResolution.y) / tan(radians(fieldOfView) / 2.0);
  return normalize(vec3(xy, -z));
}

mat3 lookAt(vec3 targetDir, vec3 up){
  vec3 zaxis = normalize(targetDir);
  vec3 xaxis = normalize(cross(zaxis, up));
  vec3 yaxis = cross(xaxis, zaxis);
  return mat3(xaxis, yaxis, -zaxis);
}`;

// Shared palette: exact display colours for the present pass's tonemap.
const PALETTE_GLSL = `
// ---- Palette (sRGB, sampled from the godmode reference art) ----
const vec3 PAL_BLACK = vec3(4.0, 5.0, 14.0) / 255.0;          // #04050e empty space
const vec3 PAL_GREY = vec3(55.0, 53.0, 72.0) / 255.0;         // #373548 violet dark grey
const vec3 PAL_VIOLET = vec3(74.0, 55.0, 91.0) / 255.0;       // #4a375b muted violet
const vec3 PAL_LAVENDER = vec3(150.0, 132.0, 178.0) / 255.0;  // #9684b2 lit highlights

// Linear HDR value that presents as the given sRGB colour after the present
// pass (ACES, then gamma 1/2.2): inverse ACES of the decoded colour.
vec3 display(vec3 srgb){
  vec3 y = min(pow(srgb, vec3(2.2)), vec3(0.99));
  vec3 qa = 2.51 - 2.43 * y;
  vec3 qb = 0.03 - 0.59 * y;
  return (-qb + sqrt(qb * qb + 4.0 * qa * 0.14 * y)) / (2.0 * qa);
}`;

// Stars from the kaliset shader, drawn over the converged clouds every frame
// so they twinkle while the clouds stay idle. Same layer positions as space().
const STARS_GLSL = `
const vec3 PAL_STAR = vec3(222.0, 216.0, 236.0) / 255.0;
// Brightness, fraction of pixels per layer holding a star, twinkle depth (0-1).
const float STAR_GAIN = 0.5;
const float STAR_DENSITY = 0.003;
const float STAR_TWINKLE = 0.7;

vec3 nrand3(vec2 co){
  vec3 a = fract(cos(co.x*8.3e-3 + co.y) * vec3(1.3e5, 4.7e5, 2.9e5));
  vec3 b = fract(sin(co.x*0.3e-3 + co.y) * vec3(8.1e5, 1.0e5, 0.1e5));
  return mix(a, b, 0.5);
}

float starLayer(vec2 p, float time){
  vec2 seed = 1.9 * p.xy;
  seed = floor(seed * max(iResolution.x, 600.0) / 1.5);
  vec3 rnd = nrand3(seed);
  float mul = 10.0 * rnd.x;
  // Keep only a sparse subset of cells (the original lights nearly all).
  float keep = step(rnd.z, STAR_DENSITY);
  return keep * (0.25 + 0.75 * rnd.y) * (1.0 - STAR_TWINKLE * (0.5 + 0.5 * sin(time * mul + mul)));
}

float stars(vec2 fragCoord, float iTime){
  float time = iTime / (iResolution.x / 1000.0);
  vec2 uv = 2.0 * fragCoord / iResolution.xy - 1.0;
  vec2 uvs = uv * iResolution.xy / max(iResolution.x, iResolution.y);
  vec2 p = uvs / 2.5 + vec2(0.8, -1.3);
  vec2 p2 = uvs / 4.6 + vec2(2.0, -1.3);
  return starLayer(p, time) + starLayer(p2, time);
}`;

const CLOUD_FRAG = `#version 300 es
precision highp float;
out vec4 fragColor;

uniform vec3 iResolution;
uniform int iFrame;
uniform vec3 uCameraPos;
uniform ivec2 uPhase;

#define PI 3.14159
#define TWO_PI (2.0 * PI)

float saturate(float x){ return clamp(x, 0.0, 1.0); }

// Primary steps are jittered and accumulated over frames; the light march is
// deterministic (jittering it biases brighter, E[exp(-x)] > exp(-E[x])).
#define STEPS_PRIMARY 16
#define STEPS_LIGHT 6

#define DITHERING

${PALETTE_GLSL}

// ---- Cloud controls ----
// Grey extinction: light keeps its colour through the volume, so hue comes
// only from where it scatters (nebula() below) and from the lit rims.
const float EXTINCTION = 70.0;
const vec3 sigmaE = vec3(EXTINCTION);
// Size of the grey/violet regions (higher = smaller patches).
const float NEBULA_SCALE = 1.0;
// Density of the thin haze filling the volume and of the cloud masses.
const float HAZE = 0.5;
const float STRUCTURE = 0.75;
// Noise threshold for the cloud masses: higher = more open space between them.
const float GAPS = 0.05;
// Fraction of extinction that scatters.
const float ALBEDO = 0.6;
// Thinly shadowed cloud facing the sun turns lavender: higher RIM_WHITE keeps
// it to thinner edges, RIM_MU is the view-sun angle (cos) where it starts.
const float RIM_WHITE = 30.0;
const float RIM_MU = 0.3;
// Kaliset nebula behind the clouds (stars are drawn in the present pass).
const float SPACE_GAIN = 0.6;
// Galaxy band across the screen, bottom-left to top-right.
// BAND_SEED picks the fractal variant (the original rerolls it every 15 s),
// BAND_OVER: 0 = behind the clouds, 1 = drawn over them.
const float BAND_SEED = 7.0;
const float BAND_GAIN = 1.0;
const float BAND_OVER = 1.0;
// Soft ceiling on the band's brightness (display value): its stars are its
// brightest points, so a low ceiling flattens them into the haze.
const float BAND_PEAK = 0.15;
// Glow around the sun.
const float SUN_GLOW = 0.5;
// Sun intensity (overall cloud brightness).
const float power = 90.0;

vec3 nebula(vec3 p){
  vec3 q = p * NEBULA_SCALE;
  float a = 0.5 + 0.5 * sin(dot(q, vec3(0.83, 0.41, -0.62)) + 1.6 * sin(dot(q, vec3(-0.37, 0.71, 0.53))));
  return mix(display(PAL_GREY), display(PAL_VIOLET), smoothstep(0.3, 0.7, a));
}

const float sunLocation = -1.0;
const float sunHeight = 0.5;

#define CLOUD_EXTENT 10.0
const vec3 minCorner = vec3(-CLOUD_EXTENT);
const vec3 maxCorner = vec3(CLOUD_EXTENT);

${CAMERA_GLSL}

vec2 intersectAABB(vec3 rayOrigin, vec3 rayDir, vec3 boxMin, vec3 boxMax) {
  vec3 tMin = (boxMin - rayOrigin) / rayDir;
  vec3 tMax = (boxMax - rayOrigin) / rayDir;
  vec3 t1 = min(tMin, tMax);
  vec3 t2 = max(tMin, tMax);
  float tNear = max(max(t1.x, t1.y), t1.z);
  float tFar = min(min(t2.x, t2.y), t2.z);
  return vec2(tNear, tFar);
}

bool insideAABB(vec3 p){
  float eps = 1e-4;
  return (p.x > minCorner.x-eps) && (p.y > minCorner.y-eps) && (p.z > minCorner.z-eps) &&
         (p.x < maxCorner.x+eps) && (p.y < maxCorner.y+eps) && (p.z < maxCorner.z+eps);
}

bool getCloudIntersection(vec3 org, vec3 dir, out float distToStart, out float totalDistance){
  vec2 intersections = intersectAABB(org, dir, minCorner, maxCorner);
  if(insideAABB(org)){
    intersections.x = 1e-4;
  }
  distToStart = intersections.x;
  totalDistance = intersections.y - intersections.x;
  return intersections.x > 0.0 && (intersections.x < intersections.y);
}

float getGlow(float dist, float radius, float intensity){
  return max(0.0, pow(radius/max(dist, 1e-5), intensity));
}

float gyroid(vec3 p, float thickness, float bias, float frequency){
  return clamp(abs(dot(sin(p*0.5), cos(p.zxy*1.23) * frequency) - bias) - thickness, 0.0, 3.0)/3.0;
}

float fbm(vec3 p){
  const int octaves = 12;
  const float fbmScale = 1.95;
  const float a = PI / float(octaves);
  const mat3 m3 = fbmScale * mat3(cos(a), sin(a), 0, -sin(a), cos(a), 0, 0, 0, 1);
  float weight = 0.0;
  float amplitude = 1.0;
  float frequency = 1.0;
  float res = 0.0;
  for(int i = 0; i < octaves; i++){
    res += amplitude * gyroid(p, 0.1, 0.0, frequency);
    p *= m3;
    weight += amplitude;
    amplitude *= (i < 4 ? 0.9 : 0.7);
    frequency *= (i < 3 ? 0.65 : 0.78);
  }
  return saturate(res / weight);
}

float clouds(vec3 p){
  if(!insideAABB(p)){
    return 0.0;
  }
  float noise = fbm(0.25*p);
  float structure = smoothstep(3.0, 5.0, length(p)) * smoothstep(GAPS, GAPS + 0.05, noise);
  float haze = smoothstep(2.0, 10.0, length(p)) * smoothstep(0.02, 0.5, noise);
  return 3e-4+(HAZE*haze + STRUCTURE * structure);
}

// ---- Space background: kaliset fractal nebula with two star layers ----
// Frozen at time 0 (no drift); mouse offsets removed. Stars: see STARS_GLSL.
const int MAX_ITER = 18;

float field(vec3 p, float s, int iter){
  float accum = s / 4.0;
  float prev = 0.0;
  float tw = 0.0;
  for(int i = 0; i < MAX_ITER; ++i){
    if(i >= iter){
      break;
    }
    float mag = dot(p, p);
    p = abs(p) / mag + vec3(-0.5, -0.4, -1.487);
    float w = exp(-float(i) / 5.0);
    accum += w * exp(-9.025 * pow(abs(mag - prev), 2.2));
    tw += w;
    prev = mag;
  }
  return max(0.0, 5.2 * accum / tw - 0.65);
}

vec3 space(vec2 fragCoord){
  vec2 uv = 2.0 * fragCoord / iResolution.xy - 1.0;
  vec2 uvs = uv * iResolution.xy / max(iResolution.x, iResolution.y);
  vec3 p = vec3(uvs / 2.5, 0.0) + vec3(0.8, -1.3, 0.0);
  float t = field(p, 0.15, 13);
  float v = (1.0 - exp((abs(uv.x) - 1.0) * 6.0)) * (1.0 - exp((abs(uv.y) - 1.0) * 6.0));
  vec3 p2 = vec3(uvs / 4.6, 4.0) + vec3(2.0, -1.3, -1.0);
  float t2 = field(p2, 0.9, 18);
  vec3 c2 = mix(0.5, 0.2, v) * vec3(5.5 * t2 * t2 * t2, 2.1 * t2 * t2, 2.2 * t2 * 0.45);
  vec3 c1 = mix(0.6, 1.0, v) * vec3(1.5 * 0.15 * t * t * t, 1.2 * 0.4 * t * t, 0.9 * t);
  // Keep only each layer's brightness and recolour it with the palette
  // (the original is blue and orange).
  const vec3 luma = vec3(0.2126, 0.7152, 0.0722);
  float n1 = dot(pow(c1, vec3(2.2)), luma);
  float n2 = dot(pow(c2, vec3(2.2)), luma);
  return display(PAL_BLACK) + SPACE_GAIN * (n1 * display(PAL_VIOLET) + n2 * display(PAL_LAVENDER));
}

// ---- Galaxy band: static port of a kaliset milky-way shader ----
// Time-dependent build-up and fade-in are frozen at their final state; the
// random rotation is replaced by a fixed diagonal axis; mouse zoom removed.
float bandRnd(float p){
  p *= 1234.5678;
  p = fract(p * 0.1031);
  p *= p + 33.33;
  return fract(2.0 * p * p);
}

float bandHash(vec2 p){
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float bandNoise(vec2 x){
  vec2 i = floor(x);
  vec2 f = fract(x);
  float a = bandHash(i);
  float b = bandHash(i + vec2(1.0, 0.0));
  float c = bandHash(i + vec2(0.0, 1.0));
  float d = bandHash(i + vec2(1.0, 1.0));
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(a, b, u.x) + (c - a) * u.y * (1.0 - u.x) + (d - b) * u.x * u.y;
}

float bandFbm(vec2 p){
  float value = 0.0;
  float freq = 1.0;
  float amp = 0.5;
  for(int i = 0; i < 14; i++){
    value += amp * bandNoise((p - vec2(1.0)) * freq);
    freq *= 1.9;
    amp *= 0.6;
  }
  return value;
}

mat2 bandRot(float a){
  float s = sin(a), c = cos(a);
  return mat2(c, s, -s, c);
}

vec3 galaxyBand(vec2 fragCoord){
  float hash1 = bandRnd(BAND_SEED);
  float hash3 = bandRnd(BAND_SEED + 0.222);
  float hash4 = bandRnd(BAND_SEED + 0.333);
  float hash5 = bandRnd(BAND_SEED + 0.444);
  float hash10 = bandRnd(BAND_SEED + 0.997);
  float hash12 = bandRnd(BAND_SEED + 1.11777);

  vec2 uv = fragCoord / iResolution.xy - 0.5;
  uv.x *= iResolution.x / iResolution.y;
  // Band axis along the screen diagonal, bottom-left to top-right.
  vec2 axis = normalize(vec2(iResolution.x / iResolution.y, 1.0));
  vec2 uvd = vec2(dot(uv, axis), dot(uv, vec2(-axis.y, axis.x)));
  vec3 dir = normalize(vec3(uv, 1.0));

  float s = 0.3, fade = 1.0, sd = 0.2;
  vec3 v = vec3(0.0);
  dir.y += 4.0 * hash4;
  dir.x += hash5;
  for(float r = 0.0; r < 15.0; r++){
    vec3 p = s * dir;
    mat2 rt = bandRot(r);
    p.xz *= rt;
    p.xy *= rt;
    p.yz *= rt;
    p = abs(1.0 - mod(p * (hash1 * 2.0 + 1.0), 2.0));
    float pa = 0.0, a = 0.0;
    for(int i = 0; i < 13; i++){
      p = abs(p) / dot(p, p) - 0.7 - step(0.5, hash10) * 0.1;
      float l = length(p) * 0.5;
      a += abs(l - pa);
      pa = length(p);
    }
    fade *= 0.96;
    sd += 0.5;
    float cv = abs(2.0 - mod(sd, 4.0));
    v += normalize(vec3(cv * 2.0, cv * cv, cv * cv * cv)) * pow(a * 0.02, 2.0) * fade;
    v.rb *= bandRot(hash3 * 3.0);
    v = abs(v);
    s += 0.05;
  }
  float sta = v.x;
  vec3 roj = vec3(1.5, 1.0, 0.8);
  uvd.x *= sign(hash12 - 0.5);
  uvd.y *= 1.0 + (uvd.x + 0.5) * 1.0;
  v = pow(v, 1.0 - 0.5 * vec3(smoothstep(0.5, 0.0, abs(uvd.y))));
  v += 0.04 / (0.1 + abs(uvd.y * uvd.y)) * roj;
  float core = smoothstep(0.3, 0.0, length(uvd)) * 1.2;
  v += core * roj;
  v = mix(vec3(length(v) * 0.7), v, 0.45);
  float neb = bandFbm(dir.xy * 15.0) - 0.5;
  uvd.y += neb * 0.3;
  neb = pow(smoothstep(0.8, 0.0, abs(uvd.y)), 2.0) * 0.9;
  v = mix(v * vec3(1.0, 0.9, 1.2), vec3(0.0), max(neb, 0.7 - neb) + core * 0.06 - sta * 0.1);
  v = pow(max(v, vec3(0.0)), vec3(1.05)) * 1.2;
  float peak = max(v.r, max(v.g, v.b));
  v *= BAND_PEAK / (BAND_PEAK + peak);
  // Display-referred in the original: decode to linear.
  return BAND_GAIN * pow(v, vec3(2.2));
}

float HenyeyGreenstein(float g, float costh){
  return (1.0 / (4.0 * 3.1415)) * ((1.0 - g * g) / pow(1.0 + g*g - 2.0*g*costh, 1.5));
}

vec3 multipleOctaves(float extinction, float mu, float stepL){
  vec3 luminance = vec3(0);
  const float octaves = 6.0;
  float a = 1.0;
  float b = 1.0;
  float c = 1.0;
  float phase;
  for(float i = 0.0; i < octaves; i++){
    phase = mix(HenyeyGreenstein(-0.1 * c, mu), HenyeyGreenstein(0.3 * c, mu), 0.7);
    luminance += b * phase * exp(-stepL * extinction * sigmaE * a);
    a *= 0.3;
    b *= 0.5;
    c *= 0.5;
  }
  return luminance;
}

vec3 lightRay(vec3 org, vec3 p, float phaseFunction, float mu, vec3 sunDirection, out float lightDepth){
  float lightRayDistance = CLOUD_EXTENT*0.25;
  float distToStart = 0.0;
  getCloudIntersection(p, sunDirection, distToStart, lightRayDistance);
  float stepL = lightRayDistance/float(STEPS_LIGHT);
  float lightRayDensity = 0.0;
  for(int j = 0; j < STEPS_LIGHT; j++){
    lightRayDensity += clouds(p + sunDirection * float(j) * stepL);
  }
  lightDepth = lightRayDensity * stepL;
  vec3 beersLaw = multipleOctaves(lightRayDensity, mu, stepL);
  return mix(beersLaw * 2.0 * (1.0 - (exp(-stepL * lightRayDensity * 2.0 * sigmaE))),
             beersLaw,
             0.5 + 0.5 * mu);
}

vec3 mainRay(vec3 org, vec3 dir, vec3 sunDirection, out vec3 totalTransmittance, float offset){
  totalTransmittance = vec3(1.0);
  vec3 colour = vec3(0.0);
  float distToStart = 0.0;
  float totalDistance = 0.0;
  bool renderClouds = getCloudIntersection(org, dir, distToStart, totalDistance);
  if(!renderClouds){
    return colour;
  }
  float stepS = totalDistance / float(STEPS_PRIMARY);
  distToStart += stepS * offset;
  float dist = distToStart;
  vec3 p = org + dist * dir;
  float mu = dot(dir, sunDirection);
  float phaseFunction = mix(HenyeyGreenstein(-0.3, mu), HenyeyGreenstein(0.3, mu), 0.7);
  vec3 sunLight = vec3(1) * power;

  for(int i = 0; i < STEPS_PRIMARY; i++){
    float density = clouds(p);
    vec3 sampleSigmaE = sigmaE * density;
    if(density > 0.0){
      // Stars removed: only attenuated direct light.
      float lightDepth;
      vec3 luminance = sunLight * phaseFunction *
                       lightRay(org, p, phaseFunction, mu, sunDirection, lightDepth);
      vec3 albedo = mix(nebula(p), display(PAL_LAVENDER), exp(-RIM_WHITE * lightDepth) * smoothstep(RIM_MU, 1.0, mu));
      luminance *= sampleSigmaE * ALBEDO * albedo;
      vec3 transmittance = exp(-sampleSigmaE * stepS);
      colour += totalTransmittance * (luminance - luminance * transmittance) / sampleSigmaE;
      totalTransmittance *= transmittance;
      if(length(totalTransmittance) <= 0.001){
        totalTransmittance = vec3(0.0);
        return colour;
      }
    }
    dist += stepS;
    p = org + dir * dist;
  }
  return colour;
}

void main(){
  // This low-resolution texel stands for one full-resolution pixel of the
  // current TILE x TILE phase.
  vec2 fragCoord = floor(gl_FragCoord.xy) * float(TILE) + vec2(uPhase) + 0.5;
  vec3 rayDir = rayDirection(FOV, fragCoord);
  vec3 cameraPos = uCameraPos;
  vec3 targetDir = -cameraPos;
  vec3 up = vec3(0.0, 1.0, 0.0);
  mat3 viewMatrix = lookAt(targetDir, up);
  rayDir = normalize(viewMatrix * rayDir);

  vec3 sunDirection = normalize(vec3(cos(sunLocation), sunHeight, sin(sunLocation)));
  vec3 background = space(fragCoord);
  float mu = 0.5+0.5*dot(rayDir, sunDirection);
  background += SUN_GLOW * display(PAL_LAVENDER) * getGlow(1.0-mu, 0.00015, 0.9);

  vec3 totalTransmittance = vec3(1.0);
  float offset = 0.0;
  #ifdef DITHERING
  // Interleaved gradient noise stands in for Shadertoy's blue-noise texture.
  // Evaluated on the marched (low-res) grid, animated per frame: on the
  // stride-TILE full-res lattice IGN degenerates into diagonal stripes.
  vec2 n = floor(gl_FragCoord.xy) + 5.588238 * float(iFrame);
  offset = fract(52.9829189 * fract(dot(n, vec2(0.06711056, 0.00583715))));
  #endif

  vec3 col = mainRay(cameraPos, rayDir, sunDirection, totalTransmittance, offset);
  col += background * totalTransmittance;
  col += galaxyBand(fragCoord) * mix(totalTransmittance, vec3(1.0), BAND_OVER);
  // Linear HDR; tonemapping happens after accumulation.
  fragColor = vec4(col, 1.0);
}`;

const RESOLVE_FRAG = `#version 300 es
precision highp float;
out vec4 fragColor;

uniform vec3 iResolution;
uniform sampler2D uSamples; // 1/TILE resolution: this frame's phase
uniform sampler2D uHistory; // full resolution: rgb = mean, a = sample count
uniform ivec2 uPhase;
uniform float uMaxSamples;
#define TILE ${TILE}

void main(){
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec2 fragCoord = gl_FragCoord.xy;
  vec4 history = texelFetch(uHistory, px, 0);

  if(all(equal(px % TILE, uPhase))){
    vec3 s = texelFetch(uSamples, px / TILE, 0).rgb;
    float n = history.a + 1.0;
    fragColor = vec4(mix(history.rgb, s, 1.0 / n), min(n, uMaxSamples));
  }else if(history.a < 1.0){
    // No sample yet: show this frame's upsampled neighbours, keep count 0.
    vec2 lowCoord = (fragCoord - vec2(uPhase) - 0.5) / float(TILE) + 0.5;
    vec2 lowSize = vec2(textureSize(uSamples, 0));
    fragColor = vec4(texture(uSamples, lowCoord / lowSize).rgb, 0.0);
  }else{
    fragColor = history;
  }
}`;

const PRESENT_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uHistory;
uniform vec3 iResolution;
uniform float iTime;
uniform float uDpr;
out vec4 fragColor;

${PALETTE_GLSL}
${STARS_GLSL}
${LIT_COMMON}
${LIT_SHADE}
${SHATTER_PRESENT_GLSL}
${RAYS_PRESENT_GLSL}
${EYES_GLSL}
uniform sampler2D uCracks;
uniform bool uArmsAndEyes;

// https://knarkowicz.wordpress.com/2016/01/06/aces-filmic-tone-mapping-curve/
vec3 ACESFilm(vec3 x){
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main(){
  // The canvas runs at device pixels (crisp text); the clouds at CSS pixels.
  vec2 pb = gl_FragCoord.xy / uDpr;
  vec3 nebula = texture(uHistory, pb / iResolution.xy).rgb;
  // Stars shine through the clouds unattenuated.
  vec3 col = nebula + STAR_GAIN * stars(floor(pb) + 0.5, iTime) * display(PAL_STAR);
  col = pow(ACESFilm(col), vec3(0.4545));
  // The shards, cut out of it (behind everything registered).
  vec2 suv = pb / iResolution.xy;
  // The hole (at negative distances in Buffer A) has eyes in it.
  float sw = texture(uShatterA, suv).w;
  vec2 hq = holePlaneAt(suv, iResolution.x / iResolution.y);
  vec3 inside = uArmsAndEyes && sw < 0.0 ? eyesAt(vec3(0.0), hq, iTime) : vec3(0.0);
  col = min(shatter(col, vec2(pb.x, iResolution.y - pb.y), inside), 1.0);
  // The light behind the hole, streaming out toward the camera.
  col = min(godRays(col, pb / iResolution.xy), 1.0);
  // Its breaks out into the scene (fixed, as it is): black, where no shard
  // is in front.
  if (sw >= uShatterFar || sw < 0.0)
    col *= 1.0 - texture(uCracks, suv).r;
  // The registered surfaces (the terminal), lit by the main light over the
  // page's own colour; top-left coordinates, as in ui_experiment.
  float glare;
  col = litShade(vec2(pb.x, iResolution.y - pb.y), col, glare);
  fragColor = vec4(col, glare);
}`;

// Fixed view: the Shadertoy's initial polar angles (Buffer A, first frame).
const CAMERA_DIST = 0.01;
const ANGLE_EPS = 0.01;
const THETA = -1.96 + (2 * Math.PI - ANGLE_EPS); // GLSL mod(-1.96, 2pi - eps)
const PHI = 2.0;
const CAMERA = [
  -Math.cos(THETA) * Math.sin(PHI) * CAMERA_DIST,
  Math.cos(PHI) * CAMERA_DIST,
  -Math.sin(THETA) * Math.sin(PHI) * CAMERA_DIST,
];
// Samples per pixel before rendering stops (x TILE^2 frames).
const MAX_SAMPLES = 8;
// Phase order: 4x4 Bayer matrix, so any prefix of frames covers evenly.
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const PHASES = BAYER.map((_, k) => {
  const i = BAYER.indexOf(k);
  return [i % TILE, Math.floor(i / TILE)] as const;
});

function compile(gl: WebGL2RenderingContext, type: number, src: string) {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("createShader failed");
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(shader) ?? "shader compile failed");
  }
  return shader;
}

function link(gl: WebGL2RenderingContext, frag: string) {
  const program = gl.createProgram();
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERT));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, frag));
  gl.bindAttribLocation(program, 0, "position");
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program) ?? "program link failed");
  }
  return program;
}

interface Target {
  texture: WebGLTexture;
  framebuffer: WebGLFramebuffer;
}

// Linear-filtered RGBA16F render target (bilinear upsampling of placeholders).
function createTarget(gl: WebGL2RenderingContext): Target {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const framebuffer = gl.createFramebuffer();
  return { texture, framebuffer };
}

function resizeTarget(
  gl: WebGL2RenderingContext,
  target: Target,
  w: number,
  h: number,
) {
  gl.bindTexture(gl.TEXTURE_2D, target.texture);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA16F,
    w,
    h,
    0,
    gl.RGBA,
    gl.HALF_FLOAT,
    null,
  );
  gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
  gl.framebufferTexture2D(
    gl.FRAMEBUFFER,
    gl.COLOR_ATTACHMENT0,
    gl.TEXTURE_2D,
    target.texture,
    0,
  );
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
}

export function CloudShader({
  className,
  showArmsAndEyes = false,
}: {
  className?: string;
  showArmsAndEyes?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const armsAndEyesRef = useRef(showArmsAndEyes);

  useEffect(() => {
    armsAndEyesRef.current = showArmsAndEyes;
  }, [showArmsAndEyes]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const gl = canvas?.getContext("webgl2", { antialias: false });
    if (!canvas || !gl) return;
    if (!gl.getExtension("EXT_color_buffer_float")) {
      console.warn("CloudShader: EXT_color_buffer_float unavailable");
      return;
    }

    const cloudProgram = link(gl, CLOUD_FRAG);
    const resolveProgram = link(gl, RESOLVE_FRAG);
    const presentProgram = link(gl, PRESENT_FRAG);
    const loc = (program: WebGLProgram, name: string) =>
      gl.getUniformLocation(program, name);
    const cloudU = {
      resolution: loc(cloudProgram, "iResolution"),
      frame: loc(cloudProgram, "iFrame"),
      camera: loc(cloudProgram, "uCameraPos"),
      phase: loc(cloudProgram, "uPhase"),
    };
    const resolveU = {
      resolution: loc(resolveProgram, "iResolution"),
      samples: loc(resolveProgram, "uSamples"),
      history: loc(resolveProgram, "uHistory"),
      phase: loc(resolveProgram, "uPhase"),
      maxSamples: loc(resolveProgram, "uMaxSamples"),
    };
    const presentU = {
      history: loc(presentProgram, "uHistory"),
      resolution: loc(presentProgram, "iResolution"),
      time: loc(presentProgram, "iTime"),
      dpr: loc(presentProgram, "uDpr"),
    };
    const shadowProgram = link(gl, SHADOW_FRAG);
    const raysMaskProgram = link(gl, RAYS_MASK_FRAG);
    const raysProgram = link(gl, RAYS_FRAG);
    const brightProgram = link(gl, BRIGHT);
    const blurProgram = link(gl, BLUR);
    const compositeProgram = link(gl, COMPOSITE);
    const shatterAProgram = link(gl, SHATTER_A_FRAG);
    const shatterBProgram = link(gl, SHATTER_B_FRAG);
    const cracksProgram = link(gl, CRACKS_FRAG);
    const cache = new Map<
      WebGLProgram,
      Map<string, WebGLUniformLocation | null>
    >();
    const uni = (program: WebGLProgram, name: string) => {
      let m = cache.get(program);
      if (!m) {
        m = new Map();
        cache.set(program, m);
      }
      if (!m.has(name)) m.set(name, gl.getUniformLocation(program, name));
      return m.get(name) ?? null;
    };

    // The light: the converged nebula's brightest spot (its position and
    // colour), found on a 1/16-resolution mip of the history. Off until found.
    const LIGHT_FADE_MS = 1500;
    const light = { x: 0, y: 0, color: [0, 0, 0], since: -1 };
    const probe = gl.createFramebuffer();
    const findLight = (now: number) => {
      const level = 4;
      const lw = Math.max(1, width >> level);
      const lh = Math.max(1, height >> level);
      gl.bindTexture(gl.TEXTURE_2D, history[read].texture);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.bindFramebuffer(gl.FRAMEBUFFER, probe);
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        history[read].texture,
        level,
      );
      const px = new Float32Array(lw * lh * 4);
      gl.readPixels(0, 0, lw, lh, gl.RGBA, gl.FLOAT, px);
      let best = -1;
      for (let j = 0; j < lh; j++) {
        for (let i = 0; i < lw; i++) {
          // Top-left coordinates (the history's rows run bottom-up).
          const x = ((i + 0.5) * width) / lw;
          const y = height - ((j + 0.5) * height) / lh;
          // Not behind a registered surface, where it can't be seen.
          let hidden = false;
          for (let n = 0; n < shapes.count; n++) {
            const b = shapes.box.subarray(n * 4, n * 4 + 4);
            if (Math.abs(x - b[0]) < b[2] && Math.abs(y - b[1]) < b[3])
              hidden = true;
          }
          if (hidden) continue;
          const k = (j * lw + i) * 4;
          const lum = 0.2126 * px[k] + 0.7152 * px[k + 1] + 0.0722 * px[k + 2];
          if (lum <= best) continue;
          best = lum;
          const max = Math.max(px[k], px[k + 1], px[k + 2], 1e-6);
          light.x = x;
          light.y = y;
          // The light's colour is sRGB in the light model.
          light.color = [px[k], px[k + 1], px[k + 2]].map(
            (c) => (c / max) ** (1 / 2.2),
          );
        }
      }
      light.since = now;
      setLitLightColor(light.color);
    };

    // The registered surfaces (lit/registry), read each frame.
    const shapes = {
      count: 0,
      box: new Float32Array(MAX_SHAPES * 4),
      round: new Float32Array(MAX_SHAPES),
      corner: new Float32Array(MAX_SHAPES).fill(2),
      h: new Float32Array(MAX_SHAPES),
      step: new Float32Array(MAX_SHAPES),
      profile: new Int32Array(MAX_SHAPES),
      color: new Float32Array(MAX_SHAPES * 4),
      flags: new Float32Array(MAX_SHAPES * 3),
      texture: null as HTMLCanvasElement | null,
      image: null as HTMLCanvasElement | null,
      clear: 0,
    };
    const rgba = (css: string) => {
      const m = css.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0];
      return [m[0] / 255, m[1] / 255, m[2] / 255, m[3] ?? 1];
    };
    const gather = () => {
      const origin = canvas.getBoundingClientRect();
      const list = litEntries().slice(0, MAX_SHAPES);
      const heights = new Map<HTMLElement, number>();
      shapes.texture = null;
      shapes.image = null;
      shapes.clear = 0;
      list.forEach(({ el, spec }, i) => {
        const r = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        const hR = ((spec.level ?? 1) - 1) / 7 + (spec.raise ?? 0);
        const under = list.findLast((m, j) => j < i && m.el.contains(el));
        heights.set(el, hR);
        const cx = r.left - origin.left + r.width / 2;
        const cy = r.top - origin.top + r.height / 2;
        shapes.box.set([cx, cy, r.width / 2, r.height / 2], i * 4);
        shapes.round[i] = Math.min(
          Number.parseFloat(style.borderTopLeftRadius) || 0,
          r.width / 2,
          r.height / 2,
        );
        if (spec.texture === "screen") shapes.clear = spec.clear ?? 0;
        shapes.h[i] = hR;
        shapes.step[i] = hR - (under ? (heights.get(under.el) ?? 0) : 0);
        shapes.profile[i] =
          spec.material === "pillow" ? 1 : spec.material === "gloss" ? 2 : 0;
        // A canvas (the terminal's) has no background: its parent's shows.
        const bg = rgba(style.backgroundColor);
        const fill =
          bg[3] > 0.05
            ? bg
            : rgba(getComputedStyle(el.parentElement ?? el).backgroundColor);
        shapes.color.set(
          [
            fill[0],
            fill[1],
            fill[2],
            spec.texture === "image" ? 2 : spec.texture ? 1 : 0,
          ],
          i * 4,
        );
        shapes.flags.set(
          [
            spec.emissive ? 1 : 0,
            spec.gloss || spec.material === "gloss" ? 1 : 0,
            spec.textGlow === false ? 0 : 1,
          ],
          i * 3,
        );
        const source =
          spec.textureSource?.() ??
          (el instanceof HTMLCanvasElement ? el : null);
        if (spec.texture === "image") shapes.image = source;
        else if (spec.texture) shapes.texture = source;
      });
      shapes.count = list.length;
    };
    const imageTexture = gl.createTexture();
    let imageUploaded: HTMLCanvasElement | null = null;
    const shapeTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, shapeTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      null,
    );

    // The shadows (pass 1), re-cast every frame (the shards move). Bloom: bright
    // pass, blur, composite (ui_experiment's).
    const shadowTarget = createTarget(gl);
    // The god rays: their mask, then gathered (half resolution).
    const raysMask = createTarget(gl);
    const raysTarget = createTarget(gl);
    const sceneTarget = createTarget(gl);
    const bloomTargets = [createTarget(gl), createTarget(gl)];
    let shadowW = 1;
    let shadowH = 1;
    let bloomW = 1;
    let bloomH = 1;

    const setLit = (program: WebGLProgram, lightOn: number) => {
      const p = litParams;
      const u = (name: string) => uni(program, name);
      gl.uniform2f(u("uSize"), width, height);
      gl.uniform2f(u("uLight"), light.x, light.y);
      gl.uniform1f(u("uLightZ"), p.height);
      gl.uniform3fv(
        u("uLightColor"),
        light.color.map((c) => c * lightOn),
      );
      gl.uniform1f(u("uBrightness"), p.brightness);
      gl.uniform1f(u("uFalloff"), p.falloff);
      gl.uniform1f(u("uAmbient"), p.ambient);
      gl.uniform1f(u("uLuminance"), p.luminance);
      gl.uniform1f(u("uEmissiveText"), p.emissiveText);
      gl.uniform1f(u("uMaxH"), p.elevation * 7);
      gl.uniform1f(u("uBevel"), p.bevel);
      gl.uniform1f(u("uShadow"), p.shadow * lightOn);
      gl.uniform1f(u("uSoftness"), p.softness);
      gl.uniform1f(u("uReach"), p.shadowReach);
      gl.uniform1f(u("uShadowDark"), p.shadowDarkness);
      gl.uniform1f(u("uHeightFade"), p.shadowHeightFade);
      gl.uniform1f(u("uShadowFalloff"), p.shadowFalloff);
      gl.uniform1f(u("uSpecular"), p.specular);
      gl.uniform1f(u("uGloss"), p.gloss);
      gl.uniform1f(u("uBevelSize"), p.bevelSize);
      gl.uniform1f(u("uBevelDepth"), p.bevelDepth);
      gl.uniform1f(u("uBevelHighlight"), p.bevelHighlight);
      gl.uniform1f(u("uBevelShadow"), p.bevelShadow);
      gl.uniform1f(u("uCenterBlur"), p.centerBlur);
      // Surfaces above the page the light is over, and how centred it is on each.
      let o = 0;
      const oBox = new Float32Array(16);
      const oRound = new Float32Array(4);
      const oCen = new Float32Array(4);
      for (let i = 0; i < shapes.count && o < 4; i++) {
        if (shapes.h[i] <= 0) continue;
        const [cx, cy, hw, hh] = shapes.box.subarray(i * 4, i * 4 + 4);
        const c =
          1 -
          Math.max(Math.abs(light.x - cx) / hw, Math.abs(light.y - cy) / hh);
        if (!(c > 0)) continue;
        oBox.set([cx, cy, hw, hh], o * 4);
        oRound[o] = shapes.round[i];
        oCen[o] = c;
        o++;
      }
      gl.uniform1i(u("uOCount"), o);
      gl.uniform4fv(u("uOBox"), oBox);
      gl.uniform1fv(u("uORound"), oRound);
      gl.uniform1fv(u("uOCorner"), new Float32Array(4).fill(2));
      gl.uniform1fv(u("uOCen"), oCen);
      gl.uniform1i(u("uSCount"), shapes.count);
      gl.uniform4fv(u("uSBox"), shapes.box);
      gl.uniform1fv(u("uSRound"), shapes.round);
      gl.uniform1fv(u("uSCorner"), shapes.corner);
      gl.uniform1f(u("uScreenClear"), shapes.clear);
      gl.uniform1fv(u("uSH"), shapes.h);
      gl.uniform1fv(u("uSStep"), shapes.step);
      gl.uniform1iv(u("uSProfile"), shapes.profile);
      gl.uniform4fv(u("uSColor"), shapes.color);
      gl.uniform3fv(u("uSFlags"), shapes.flags);
      gl.uniform2f(u("uShadowSize"), shadowW, shadowH);
      gl.uniform1i(u("uShadowTex"), 2);
      gl.uniform1i(u("uSTex"), 3);
      gl.uniform1i(u("uSImage"), 4);
      gl.uniform1f(u("uCrtCurve"), p.crtCurve);
      gl.uniform1f(u("uCrtScanlines"), p.crtScanlines);
      gl.uniform1f(u("uCrtAberration"), p.crtAberration);
      gl.uniform1f(u("uCrtVignette"), p.crtVignette);
    };

    // Fullscreen triangle.
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 3, -1, -1, 3]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const samples = createTarget(gl);
    const history = [createTarget(gl), createTarget(gl)];
    let read = 0;
    // The shards: Buffer A (normal, distance) and Buffer B (outlines, with
    // their trail: read last frame's, write this one's).
    const shatterA = createTarget(gl);
    // The hole's cracks: they stay put, so drawn once a size.
    const cracks = createTarget(gl);
    let cracksDrawn = false;
    const arms = armPoints(0);
    const armBound = armBounds(arms);
    const shatterB = [createTarget(gl), createTarget(gl)];
    let shatterRead = 0;
    let width = 0;
    let height = 0;
    let lowWidth = 0;
    let lowHeight = 0;
    let dpr = 1;

    let frame = 0;
    // Frames since history was reset; idle once all phases converged.
    let rendered = 0;
    let raf = 0;

    const resize = () => {
      // Soft volumes upscale invisibly; 1x density cuts work 4x on retina.
      const w = Math.max(1, Math.round(canvas.clientWidth));
      const h = Math.max(1, Math.round(canvas.clientHeight));
      const d = Math.min(window.devicePixelRatio || 1, 2);
      if (w === width && h === height && d === dpr) return;
      width = w;
      height = h;
      dpr = d;
      lowWidth = Math.ceil(w / TILE);
      lowHeight = Math.ceil(h / TILE);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      light.since = -1;
      shadowW = Math.ceil(w / 2);
      shadowH = Math.ceil(h / 2);
      resizeTarget(gl, shadowTarget, shadowW, shadowH);
      for (const target of [raysMask, raysTarget])
        resizeTarget(gl, target, shadowW, shadowH);
      resizeTarget(gl, sceneTarget, canvas.width, canvas.height);
      bloomW = Math.ceil(canvas.width / 2);
      bloomH = Math.ceil(canvas.height / 2);
      for (const target of bloomTargets)
        resizeTarget(gl, target, bloomW, bloomH);
      resizeTarget(gl, samples, lowWidth, lowHeight);
      for (const target of history) resizeTarget(gl, target, w, h);
      // At device pixels: the outlines are a device pixel or two.
      for (const target of [shatterA, ...shatterB, cracks])
        resizeTarget(gl, target, canvas.width, canvas.height);
      cracksDrawn = false;
      rendered = 0;
    };

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    const render = (now: number) => {
      raf = requestAnimationFrame(render);
      // Clouds idle once converged; the present pass keeps running for stars.
      const total = MAX_SAMPLES * PHASES.length;
      if (rendered < total) {
        accumulate();
        if (rendered === total) findLight(now);
      }
      present(now);
    };

    const accumulate = () => {
      const [px, py] = PHASES[frame % PHASES.length];

      // 1. March this frame's 1/TILE^2 of the pixels.
      gl.bindFramebuffer(gl.FRAMEBUFFER, samples.framebuffer);
      gl.viewport(0, 0, lowWidth, lowHeight);
      // biome-ignore lint/correctness/useHookAtTopLevel: WebGL call, not a React hook
      gl.useProgram(cloudProgram);
      gl.uniform3f(cloudU.resolution, width, height, 1);
      gl.uniform1i(cloudU.frame, frame);
      gl.uniform3f(cloudU.camera, CAMERA[0], CAMERA[1], CAMERA[2]);
      gl.uniform2i(cloudU.phase, px, py);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // 2. Blend into history.
      const write = 1 - read;
      gl.bindFramebuffer(gl.FRAMEBUFFER, history[write].framebuffer);
      gl.viewport(0, 0, width, height);
      // biome-ignore lint/correctness/useHookAtTopLevel: WebGL call, not a React hook
      gl.useProgram(resolveProgram);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, samples.texture);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, history[read].texture);
      gl.uniform1i(resolveU.samples, 0);
      gl.uniform1i(resolveU.history, 1);
      gl.uniform3f(resolveU.resolution, width, height, 1);
      gl.uniform2i(resolveU.phase, px, py);
      gl.uniform1f(resolveU.maxSamples, MAX_SAMPLES);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      read = write;

      frame++;
      rendered++;
    };

    const draw = (target: Target | null, w: number, h: number) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.framebuffer : null);
      gl.viewport(0, 0, w, h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const bind = (unit: number, texture: WebGLTexture | null) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
    };

    // 3. The lit scene (stars, tonemap, the registered surfaces), then bloom.
    const present = (now: number) => {
      gather();
      // The light fades in once found (eased).
      const t =
        light.since < 0 ? 0 : Math.min((now - light.since) / LIGHT_FADE_MS, 1);
      const on = t * t * (3 - 2 * t);
      // A picture only changes when it's replaced (it's uploaded once).
      if (shapes.image && shapes.image !== imageUploaded) {
        imageUploaded = shapes.image;
        bind(4, imageTexture);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          shapes.image,
        );
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      }
      if (shapes.texture && shapes.texture.width > 0) {
        bind(3, shapeTexture);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          shapes.texture,
        );
      }

      // The shards: march them, then outline them into their trail.
      const view = shatterView(now / 1000);
      if (!cracksDrawn) {
        // biome-ignore lint/correctness/useHookAtTopLevel: WebGL call, not a React hook
        gl.useProgram(cracksProgram);
        gl.uniform3f(
          uni(cracksProgram, "iResolution"),
          canvas.width,
          canvas.height,
          1,
        );
        gl.uniform1f(uni(cracksProgram, "uDist"), view.dist);
        gl.uniform1f(uni(cracksProgram, "uFov"), view.fov);
        gl.uniform1f(uni(cracksProgram, "uTilt"), view.holeRot[1]);
        draw(cracks, canvas.width, canvas.height);
        cracksDrawn = true;
      }
      // biome-ignore lint/correctness/useHookAtTopLevel: WebGL call, not a React hook
      gl.useProgram(shatterAProgram);
      const sw = canvas.width;
      const sh = canvas.height;
      gl.uniform3f(uni(shatterAProgram, "iResolution"), sw, sh, 1);
      gl.uniform1f(uni(shatterAProgram, "uExtra"), view.extra);
      gl.uniform1f(uni(shatterAProgram, "uAmount"), view.amount);
      gl.uniform2f(uni(shatterAProgram, "uRot"), view.rot[0], view.rot[1]);
      gl.uniform2f(
        uni(shatterAProgram, "uHoleRot"),
        view.holeRot[0],
        view.holeRot[1],
      );
      gl.uniform1f(uni(shatterAProgram, "uFov"), view.fov);
      gl.uniform1f(uni(shatterAProgram, "uDist"), view.dist);
      gl.uniform1i(
        uni(shatterAProgram, "uArmsAndEyes"),
        Number(armsAndEyesRef.current),
      );
      if (armsAndEyesRef.current) {
        armPoints(now / 1000, arms);
        gl.uniform3fv(uni(shatterAProgram, "uArm"), arms);
        gl.uniform3fv(
          uni(shatterAProgram, "uArmBound"),
          armBounds(arms, armBound),
        );
      }
      bind(1, cracks.texture);
      gl.uniform1i(uni(shatterAProgram, "uCracks"), 1);
      draw(shatterA, sw, sh);
      const shatterWrite = 1 - shatterRead;
      // biome-ignore lint/correctness/useHookAtTopLevel: WebGL call, not a React hook
      gl.useProgram(shatterBProgram);
      bind(0, shatterA.texture);
      bind(1, shatterB[shatterRead].texture);
      gl.uniform3f(uni(shatterBProgram, "iResolution"), sw, sh, 1);
      gl.uniform1f(uni(shatterBProgram, "uEdge"), view.edge);
      gl.uniform1i(uni(shatterBProgram, "iChannel0"), 0);
      gl.uniform1i(uni(shatterBProgram, "iChannel1"), 1);
      gl.uniform1f(uni(shatterBProgram, "uFar"), view.far);
      draw(shatterB[shatterWrite], sw, sh);
      shatterRead = shatterWrite;

      // What the lit passes read of them (they cast shadows).
      const setShards = (program: WebGLProgram) => {
        bind(5, shatterA.texture);
        gl.uniform1i(uni(program, "uShatterA"), 5);
        gl.uniform1f(uni(program, "uShatterFar"), view.far);
        gl.uniform1f(uni(program, "uShatterH"), view.height);
      };

      // Re-cast every frame: the shards move.
      // biome-ignore lint/correctness/useHookAtTopLevel: WebGL call, not a React hook
      gl.useProgram(shadowProgram);
      setLit(shadowProgram, on);
      setShards(shadowProgram);
      draw(shadowTarget, shadowW, shadowH);

      // The god rays: the light past what's in front of it, then gathered.
      // biome-ignore lint/correctness/useHookAtTopLevel: WebGL call, not a React hook
      gl.useProgram(raysMaskProgram);
      setLit(raysMaskProgram, on);
      setShards(raysMaskProgram);
      gl.uniform2f(uni(raysMaskProgram, "uMaskSize"), shadowW, shadowH);
      gl.uniform1f(uni(raysMaskProgram, "uRayRadius"), RAYS.radius);
      draw(raysMask, shadowW, shadowH);
      // biome-ignore lint/correctness/useHookAtTopLevel: WebGL call, not a React hook
      gl.useProgram(raysProgram);
      bind(0, raysMask.texture);
      gl.uniform1i(uni(raysProgram, "uMask"), 0);
      gl.uniform2f(uni(raysProgram, "uRes"), shadowW, shadowH);
      gl.uniform1f(uni(raysProgram, "uDensity"), RAYS.density);
      gl.uniform1f(uni(raysProgram, "uDecay"), RAYS.decay);
      gl.uniform1f(uni(raysProgram, "uWeight"), RAYS.weight);
      gl.uniform2f(
        uni(raysProgram, "uCenter"),
        light.x / width,
        1 - light.y / height,
      );
      draw(raysTarget, shadowW, shadowH);

      // biome-ignore lint/correctness/useHookAtTopLevel: WebGL call, not a React hook
      gl.useProgram(presentProgram);
      gl.uniform1i(
        uni(presentProgram, "uArmsAndEyes"),
        Number(armsAndEyesRef.current),
      );
      bind(0, history[read].texture);
      bind(6, shatterB[shatterRead].texture);
      bind(7, raysTarget.texture);
      bind(8, cracks.texture);
      gl.uniform1i(uni(presentProgram, "uCracks"), 8);
      gl.uniform1i(uni(presentProgram, "uRays"), 7);
      gl.uniform1f(uni(presentProgram, "uRayStrength"), RAYS.strength);
      gl.uniform2f(
        uni(presentProgram, "uEyeRot"),
        view.holeRot[0],
        view.holeRot[1],
      );
      gl.uniform1f(uni(presentProgram, "uEyeFov"), view.fov);
      gl.uniform1f(uni(presentProgram, "uEyeDist"), view.dist);
      gl.uniform1f(uni(presentProgram, "uEyeCell"), EYES.cell);
      // Mosaic cells per css pixel (the plane seen about face on).
      gl.uniform1f(
        uni(presentProgram, "uEyePx"),
        (2 * view.dist) / view.fov / height / EYES.cell,
      );
      gl.uniform1i(uni(presentProgram, "uShatterB"), 6);
      bind(2, shadowTarget.texture);
      bind(3, shapeTexture);
      bind(4, imageTexture);
      gl.uniform1i(presentU.history, 0);
      gl.uniform3f(presentU.resolution, width, height, 1);
      gl.uniform1f(presentU.time, now / 1000);
      gl.uniform1f(presentU.dpr, dpr);
      setLit(presentProgram, on);
      setShards(presentProgram);
      draw(sceneTarget, canvas.width, canvas.height);

      const p = litParams;
      // biome-ignore lint/correctness/useHookAtTopLevel: WebGL call, not a React hook
      gl.useProgram(brightProgram);
      bind(0, sceneTarget.texture);
      gl.uniform1i(uni(brightProgram, "uSrc"), 0);
      gl.uniform2f(uni(brightProgram, "uRes"), bloomW, bloomH);
      gl.uniform1f(uni(brightProgram, "uThreshold"), p.bloomThreshold);
      draw(bloomTargets[0], bloomW, bloomH);
      // biome-ignore lint/correctness/useHookAtTopLevel: WebGL call, not a React hook
      gl.useProgram(blurProgram);
      gl.uniform1i(uni(blurProgram, "uSrc"), 0);
      gl.uniform2f(uni(blurProgram, "uRes"), bloomW, bloomH);
      bind(0, bloomTargets[0].texture);
      gl.uniform2f(uni(blurProgram, "uDir"), p.bloomRadius / bloomW, 0);
      draw(bloomTargets[1], bloomW, bloomH);
      bind(0, bloomTargets[1].texture);
      gl.uniform2f(uni(blurProgram, "uDir"), 0, p.bloomRadius / bloomH);
      draw(bloomTargets[0], bloomW, bloomH);
      // biome-ignore lint/correctness/useHookAtTopLevel: WebGL call, not a React hook
      gl.useProgram(compositeProgram);
      bind(0, sceneTarget.texture);
      bind(1, bloomTargets[0].texture);
      gl.uniform1i(uni(compositeProgram, "uScene"), 0);
      gl.uniform1i(uni(compositeProgram, "uBloom"), 1);
      gl.uniform2f(uni(compositeProgram, "uRes"), canvas.width, canvas.height);
      gl.uniform1f(uni(compositeProgram, "uStrength"), p.bloom);
      draw(null, canvas.width, canvas.height);
    };
    // The shader draws the registered DOM from here on: hide the DOM itself.
    document.documentElement.style.setProperty("--lit-dom-opacity", "0");
    raf = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      // Don't lose the context: getContext returns the same one on remount.
      document.documentElement.style.removeProperty("--lit-dom-opacity");
      for (const target of [
        samples,
        ...history,
        shadowTarget,
        sceneTarget,
        ...bloomTargets,
        raysMask,
        raysTarget,
        shatterA,
        ...shatterB,
        cracks,
      ]) {
        gl.deleteFramebuffer(target.framebuffer);
        gl.deleteTexture(target.texture);
      }
      gl.deleteProgram(cloudProgram);
      gl.deleteProgram(resolveProgram);
      gl.deleteProgram(presentProgram);
      for (const program of [
        shadowProgram,
        brightProgram,
        blurProgram,
        compositeProgram,
        shatterAProgram,
        shatterBProgram,
        cracksProgram,
        raysMaskProgram,
        raysProgram,
      ])
        gl.deleteProgram(program);
      gl.deleteTexture(shapeTexture);
      gl.deleteTexture(imageTexture);
      gl.deleteFramebuffer(probe);
      gl.deleteVertexArray(vao);
    };
  }, []);

  return <canvas ref={canvasRef} className={className} />;
}
