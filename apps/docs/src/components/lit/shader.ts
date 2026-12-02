// The light model, ported from ui_experiment's Lit shader (src/lab/shader.ts):
// the main light's shading (FRAG), its ray-marched shadows (shadowAt, pass 1 at
// half resolution, upsampled by shadowsAt), the neumorphic bevel (BEVEL and the
// bevel functions) and the bloom (BRIGHT, BLUR, COMPOSITE).
//
// What differs: the height, material and bevel maps are not rasterised from the
// registry into textures (registryMaps.ts) but evaluated from the registered
// shapes directly (at most MAX_SHAPES, the same SDF, profiles and bevel), the
// page is the nebula (it keeps its own light: ambient 1 there, and the light
// doesn't light it, only the surfaces' shadows fall on it), recessed surfaces
// (negative raise) bevel inward, and the video,
// sun, emitters, sand, goo and loupe paths are left out.
//
// Coordinates are CSS px with the origin at the top left, as in the original.

export const MAX_SHAPES = 8;

export const LIT_COMMON = /* glsl */ `
uniform vec2 uSize;       // css px
uniform vec2 uLight;      // css px, top-left origin
uniform float uLightZ;    // px
uniform vec3 uLightColor;
uniform float uBrightness;
uniform float uFalloff;
uniform float uAmbient;
uniform float uLuminance;
uniform float uEmissiveText;
uniform float uMaxH;      // px height of level 8
uniform float uBevel;
uniform float uShadow;
uniform float uSoftness;
uniform float uReach;
uniform float uShadowDark;
uniform float uHeightFade;
uniform float uShadowFalloff;
uniform float uSpecular;
uniform float uGloss;
uniform float uBevelSize;
uniform float uBevelDepth;
uniform float uBevelHighlight;
uniform float uBevelShadow;
uniform sampler2D uShadowTex;
uniform vec2 uShadowSize;
uniform int uOCount;
uniform vec4 uOBox[4];
uniform float uORound[4];
uniform float uOCorner[4];
uniform float uOCen[4];
uniform float uCenterBlur;

// The registered shapes, in paint order.
uniform int uSCount;
uniform vec4 uSBox[${MAX_SHAPES}];     // centre.xy, half size.zw
uniform float uSRound[${MAX_SHAPES}];
uniform float uSCorner[${MAX_SHAPES}];
uniform float uSH[${MAX_SHAPES}];      // height, ladder units
uniform float uSStep[${MAX_SHAPES}];   // ladder units it stands above what's under it
uniform int uSProfile[${MAX_SHAPES}];  // 0 flat, 1 pillow, 2 gloss
uniform vec4 uSColor[${MAX_SHAPES}];   // sRGB background; a = 1: pixels from uSTex
uniform vec3 uSFlags[${MAX_SHAPES}];   // emissive, gloss, text may glow
uniform sampler2D uSTex;   // a = 1: the screen (shown through the CRT below)
uniform sampler2D uSImage; // a = 2: a picture with alpha, its light baked in
uniform float uScreenClear; // the screen's dark glass shows this much of what's behind
// (declared before H(), which follows the picture's silhouette)
uniform float uCrtCurve;
uniform float uCrtScanlines;
uniform float uCrtAberration;
uniform float uCrtVignette;

float cornerLen(vec2 v, float n) {
  v = max(v, 0.0);
  if (n == 2.0) return length(v);
  if (n == 4.0) {
    vec2 v2 = v * v;
    return sqrt(sqrt(dot(v2, v2)));
  }
  return pow(pow(v.x, n) + pow(v.y, n), 1.0 / n);
}
float sdBox(vec2 p, vec4 box, float r, float n) {
  vec2 q = abs(p - box.xy) - box.zw + r;
  return cornerLen(q, n) + min(max(q.x, q.y), 0.0) - r;
}

vec3 toLin(vec3 c) {
  c = max(c, 0.0);
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
vec3 toSrgb(vec3 c) {
  c = max(c, 0.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

// The shards behind everything (shatter.ts): Buffer A, its distance short of
// uShatterFar where one is (the hole, at negative distances, casts none);
// they stand uShatterH (ladder units) off the page.
uniform sampler2D uShatterA;
uniform float uShatterFar;
uniform float uShatterH;
float shardAt(vec2 p) {
  float w = texture(uShatterA, vec2(p.x / uSize.x, 1.0 - p.y / uSize.y)).w;
  return step(0.0, w) * (1.0 - step(uShatterFar, w));
}
// Their shadow on the page at p: they're all at one height, so it's where the
// way to the light crosses that height (no march, which stipples against their
// hard edges), softened by a ring of taps that widens with the distance.
float shardShadowAt(vec2 p) {
  if (uShatterH <= 0.0) return 1.0;
  float h = uShatterH * uMaxH * uReach;
  if (uLightZ <= h) return 1.0;
  vec2 q = p + (uLight - p) * (h / uLightZ);
  float r = 1.0 + 0.25 * length(q - p) * pow(1.0 / 16.0, 1.0 - uSoftness);
  float block = shardAt(q) * 0.2;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.785398 + 0.39;
    block += shardAt(q + vec2(cos(a), sin(a)) * r) * 0.1;
  }
  return 1.0 - block;
}

// The height map: each shape paints its height over what's under it.
float H(vec2 p) {
  float h = 0.0;
  for (int i = 0; i < ${MAX_SHAPES}; i++) {
    if (i >= uSCount) break;
    float cov = clamp(0.5 - sdBox(p, uSBox[i], uSRound[i], uSCorner[i]), 0.0, 1.0);
    // A picture stands where it's opaque (its silhouette, not its box).
    if (cov > 0.0 && uSColor[i].a > 1.5) {
      vec4 b = uSBox[i];
      cov *= texture(uSImage, (p - (b.xy - b.zw)) / (2.0 * b.zw)).a;
    }
    h = mix(h, uSH[i], cov);
  }
  return h * uMaxH;
}

float shadowAt(vec3 P, vec3 L) {
  if (L.z <= P.z) return 0.0;
  float softMax = 1.0;
  for (int j = 0; j < 4; j++) {
    if (j >= uOCount) break;
    softMax = max(softMax, 1.0 + uCenterBlur * uOCen[j]);
  }
  float top = uMaxH * uReach * softMax;
  float tEnd = clamp((top - P.z) / (L.z - P.z), 0.0, 1.0);
  float span = length(L.xy - P.xy) * tEnd;
  int steps = int(clamp(span / 2.0, 1.0, 96.0));
  float len3 = length(L - P);
  float k = 48.0 * pow(1.0 / 16.0, uSoftness);
  float diffuse = 1.0 + uShadowFalloff * length(L.xy - P.xy) / max(uFalloff, 1.0);
  float vis = 1.0;
  for (int i = 1; i <= 96; i++) {
    if (i > steps) break;
    float t = tEnd * float(i) / float(steps);
    vec3 q = mix(P, L, t);
    float hq = H(q.xy);
    float soft = 1.0;
    float raised = smoothstep(1.0, 3.0, hq * uReach - P.z);
    for (int j = 0; j < 4; j++) {
      if (j >= uOCount) break;
      float inside = clamp(0.5 - sdBox(q.xy, uOBox[j], uORound[j], 2.0), 0.0, 1.0);
      soft = max(soft, 1.0 + uCenterBlur * uOCen[j] * inside * raised);
    }
    float clearance = q.z - hq * uReach + 0.75;
    float above = max(hq * uReach - P.z, 0.0) / max(uMaxH * uReach, 1e-3);
    float spread = 1.0 + uHeightFade * above;
    float block = 1.0 - smoothstep(-1.0, 1.0, k * clearance / (t * len3 * soft * spread * diffuse));
    block *= smoothstep(0.5, 2.0, hq * uReach - P.z);
    vis = min(vis, 1.0 - block * inversesqrt(spread));
    if (vis <= 0.0) break;
  }
  return vis;
}

vec2 shadowsAt(vec2 uv, float h) {
  vec2 f = vec2(uv.x, 1.0 - uv.y) * uShadowSize - 0.5;
  vec2 i0 = floor(f);
  vec2 fr = f - i0;
  vec2 acc = vec2(0.0);
  float wsum = 0.0;
  for (int k = 0; k < 4; k++) {
    vec2 o = vec2(k & 1, k >> 1);
    vec3 s = texture(uShadowTex, (i0 + o + 0.5) / uShadowSize).rgb;
    vec2 wb = mix(1.0 - fr, fr, o);
    float w = wb.x * wb.y * exp(-abs(s.b - h) * 4.0) + 1e-4;
    acc += s.rg * w;
    wsum += w;
  }
  return acc / wsum;
}

// The bevel (BEVEL): a smootherstep across its width, its tilt a smooth bell.
float bevelBell(float H, float w, float t) {
  float s = 1.875 * H / w;
  float b = 4.0 * t * (1.0 - t);
  return s / sqrt(1.0 + s * s) * b * b;
}
vec2 bevelTilt(float d, vec2 o, float stepPx) {
  float H = stepPx * uBevelDepth;
  if (d > 0.5 || H <= 0.0 || uBevelSize <= 0.0) return vec2(0.0);
  float w = uBevelSize * max(H / 10.0, 1.0);
  return o * bevelBell(H, w, clamp(-d / w, 0.0, 1.0));
}
vec2 outward(vec2 p, int i) {
  vec2 g = vec2(sdBox(p + vec2(1.0, 0.0), uSBox[i], uSRound[i], uSCorner[i]) - sdBox(p - vec2(1.0, 0.0), uSBox[i], uSRound[i], uSCorner[i]),
                sdBox(p + vec2(0.0, 1.0), uSBox[i], uSRound[i], uSCorner[i]) - sdBox(p - vec2(0.0, 1.0), uSBox[i], uSRound[i], uSCorner[i]));
  return length(g) > 1e-4 ? normalize(g) : vec2(0.0);
}
// CSS linear-gradient between two stops, in 0..255 steps.
float ramp(float x, float x0, float x1, float v0, float v1) {
  return mix(v0, v1, clamp((x - x0) / max(x1 - x0, 1e-3), 0.0, 1.0));
}

vec3 gN;
vec2 gTilt;
void bevelSetup(vec3 N, vec2 tilt) {
  gN = N;
  gTilt = tilt * min(1.0, 0.98 / max(length(tilt), 1e-6));
}
float bevelDelta(vec3 L) { return dot(gTilt, L.xy); }
float bevelLambert(vec3 L) { return max(max(dot(gN, L), 0.0) + min(bevelDelta(L), 0.0) * uBevelShadow, 0.0); }
vec3 bevelHi(vec3 E, vec3 L) { return E * max(bevelDelta(L), 0.0) * uBevelHighlight; }
`;

/** Pass 1: the main light's shadows at half resolution (r), and the height they
    were computed at (b), for the bilateral upsampling. */
export const SHADOW_FRAG = /* glsl */ `#version 300 es
precision highp float;
out vec4 outColor;
${LIT_COMMON}
void main() {
  vec2 fc = gl_FragCoord.xy / uShadowSize * uSize;
  vec2 p = vec2(fc.x, uSize.y - fc.y);
  float h0 = H(p);
  vec3 P0 = vec3(p, h0 * uReach + 0.5);
  float vis = shadowAt(P0, vec3(uLight, uLightZ));
  // The shards' falls on the page only (the surfaces stand above them); none
  // falls in the hole (it's empty: negative distances in Buffer A).
  if (h0 < 1e-3) vis = min(vis, shardShadowAt(p));
  if (h0 < 1e-3 && texture(uShatterA, vec2(p.x / uSize.x, 1.0 - p.y / uSize.y)).w < 0.0)
    vis = 1.0;
  outColor = vec4(vis, 1.0, h0, 1.0);
}`;

/** The scene pass's shading (FRAG's main light), over the page's own colour
    (sRGB). Returns the shaded colour; glare = what may bloom. */
export const LIT_SHADE = /* glsl */ `
// A CRT's face: the screen's pixels through curved glass, with scanlines,
// a slight RGB split toward the edges and the tube's vignette. uv: 0..1 over
// the glass; outside the curved picture the glass is dark.
vec3 crt(vec2 uv, vec2 p, vec3 glass) {
  vec2 c = uv * 2.0 - 1.0;
  c += c * (c.yx * c.yx) * uCrtCurve;
  vec2 q = c * 0.5 + 0.5;
  if (any(lessThan(q, vec2(0.0))) || any(greaterThan(q, vec2(1.0)))) return glass;
  vec2 split = c * uCrtAberration / vec2(textureSize(uSTex, 0));
  vec3 col = vec3(texture(uSTex, q + split).r, texture(uSTex, q).g, texture(uSTex, q - split).b);
  col *= 1.0 - uCrtScanlines * (0.5 - 0.5 * cos(p.y * 6.28318 / 3.0));
  float v = 16.0 * q.x * q.y * (1.0 - q.x) * (1.0 - q.y);
  // (v is 0 at the picture's edge, where pow(0, y) can be NaN on some GPUs.)
  return col * mix(1.0, sqrt(sqrt(max(v, 0.0))), uCrtVignette);
}

vec3 litShade(vec2 p, vec3 page, out float glare) {
  float h = 0.0;
  vec3 albedo = page;
  float emit = 0.0, gloss = 0.0, onShape = 0.0, bgLuma = 0.0, textGlow = 0.0;
  float baked = 0.0;
  // How much of the shape is see-through glass (no text glow from behind it).
  float through = 0.0;
  vec2 tilt = vec2(0.0);
  vec2 n = vec2(128.0);
  const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
  for (int i = 0; i < ${MAX_SHAPES}; i++) {
    if (i >= uSCount) break;
    float d = sdBox(p, uSBox[i], uSRound[i], uSCorner[i]);
    // A recess (negative step) bevels inward.
    tilt += bevelTilt(d, outward(p, i) * sign(uSStep[i]), abs(uSStep[i]) * uMaxH) * clamp(0.5 - d, 0.0, 1.0);
    float cov = clamp(0.5 - d, 0.0, 1.0);
    if (cov <= 0.0) continue;
    vec4 box = uSBox[i];
    vec2 l = p - (box.xy - box.zw);
    float w = box.z * 2.0, hh = box.w * 2.0;
    vec3 c = uSColor[i].rgb;
    float th = 0.0;
    if (uSColor[i].a > 1.5) {
      vec4 m = texture(uSImage, l / vec2(w, hh));
      c = m.rgb;
      cov *= m.a;
      if (cov <= 0.0) continue;
    } else if (uSColor[i].a > 0.5) {
      // Its shape: the texture's alpha (unbent: it's the tube's, not the
      // picture's).
      // Its shape: the texture's alpha (unbent: it's the tube's, not the
      // picture's).
      cov *= texture(uSTex, l / vec2(w, hh)).a;
      if (cov <= 0.0) continue;
      c = crt(l / vec2(w, hh), p, uSColor[i].rgb);
      if (uScreenClear > 0.0) {
        // Its near-black background is black glass: what's behind shows a
        // little (darkened); its text and cursor stay.
        float a = smoothstep(0.035, 0.2, max(c.r, max(c.g, c.b)));
        c = mix(page * uScreenClear, c, a);
        th = 1.0 - a;
      }
    }
    vec2 sn = vec2(128.0);
    if (uSProfile[i] == 1) {
      sn.x = l.x < 8.0 ? ramp(l.x, 0.0, 8.0, 100.0, 128.0) : ramp(l.x, w - 8.0, w, 128.0, 156.0);
      sn.y = l.y < 8.0 ? ramp(l.y, 0.0, 8.0, 100.0, 128.0) : ramp(l.y, hh - 8.0, hh, 128.0, 156.0);
    } else if (uSProfile[i] == 2) {
      const float A = 36.0;
      float s0 = min(w * 0.5, 16.0), s1 = max(w * 0.5, w - 16.0);
      sn.x = l.x < s0 ? ramp(l.x, 0.0, s0, 128.0 - A, 128.0) : ramp(l.x, s1, w, 128.0, 128.0 + A);
      sn.y = ramp(l.y, 0.0, hh, 128.0 - A, 128.0 + A);
    }
    h = mix(h, uSH[i], cov);
    albedo = mix(albedo, c, cov);
    n = mix(n, sn, cov);
    emit = mix(emit, uSFlags[i].x, cov);
    gloss = mix(gloss, uSFlags[i].y, cov);
    textGlow = mix(textGlow, uSFlags[i].z * uSColor[i].a, cov);
    bgLuma = mix(bgLuma, dot(uSColor[i].rgb, LUMA), cov);
    onShape = max(onShape, cov);
    baked = mix(baked, max(step(1.5, uSColor[i].a), th), cov);
    through = mix(through, th, cov);
  }
  h *= uMaxH;
  // Text has no shape of its own: its glow is the pixels that differ from the
  // background of the shape it's on.
  float ink = abs(dot(albedo, LUMA) - bgLuma) * (1.0 - through);
  emit = max(emit, smoothstep(0.06, 0.16, ink) * textGlow * uEmissiveText);

  float b = max(uBevel, 0.5);
  float dx = H(p + vec2(b, 0.0)) - H(p - vec2(b, 0.0));
  float dy = H(p + vec2(0.0, b)) - H(p - vec2(0.0, b));
  vec3 Nh = normalize(vec3(-dx, -dy, 2.0 * b));
  vec2 nm = n / 255.0 * 2.0 - 1.0;
  nm *= step(0.02, abs(nm));
  vec3 Nd = vec3(nm, sqrt(max(1.0 - dot(nm, nm), 0.0)));
  vec3 N = normalize(vec3(Nh.xy + Nd.xy, Nh.z * Nd.z));
  bevelSetup(N, tilt);

  vec3 P = vec3(p, h);
  vec3 toL = vec3(uLight, uLightZ) - P;
  float d = length(toL);
  vec3 Ld = toL / d;
  float k = d / max(uFalloff, 1.0);
  float att = 1.0 / (1.0 + k * k);
  float diff = max(dot(N, Ld), 0.0);
  vec3 Hv = normalize(Ld + vec3(0.0, 0.0, 1.0));
  float spec = pow(max(dot(N, Hv), 0.0), 48.0) * uSpecular;
  vec2 shadows = shadowsAt(p / uSize, h);
  float farL = length(uLight - p) / max(uFalloff, 1.0);
  float sh = mix(1.0, shadows.r, uShadow / (1.0 + uShadowFalloff * farL * farL));
  // (The page is the light's own source: no attached shadow or direct light on it,
  // only what the surfaces cast.)
  sh *= mix(1.0, mix(1.0, smoothstep(-0.35, 0.35, dot(N, Ld)), 0.5), uShadow * onShape);

  vec3 lightU = uLightColor * uBrightness * att * (bevelLambert(Ld) + spec) * onShape;
  spec *= onShape;
  vec3 bevelGlow = bevelHi(toLin(uLightColor) * uBrightness * att * sh, Ld);
  float e = emit * uLuminance;
  float shE = mix(sh, 1.0, e);
  // The page is the nebula: it keeps its own light (ambient 1), shadows take from it.
  // Pictures with their light baked in keep it too.
  float amb = mix(1.0, uAmbient, onShape * (1.0 - baked)) * mix(1.0, shE, uShadowDark);
  vec3 col = albedo * (vec3(mix(amb, 1.0, e)) + lightU * shE * (1.0 - 0.6 * e))
           + uLightColor * spec * att * sh * 0.25;
  float nh = max(dot(N, Hv), 0.0);
  float specG = pow(nh, 36.0) * 0.6 + pow(nh, 120.0);
  float rim = pow(1.0 - clamp(N.z, 0.0, 1.0), 2.0) * diff;
  float inkL = smoothstep(0.08, 0.4, dot(albedo, LUMA));
  col += uLightColor * uBrightness * att * sh * gloss * uGloss * inkL * (specG * 1.8 + rim * 0.8);
  col += toSrgb(bevelGlow);
  // What may glare: what makes light (the glowing parts).
  glare = e;
  return col;
}`;

export const BRIGHT = /* glsl */ `#version 300 es
precision highp float;
out vec4 outColor;
uniform sampler2D uSrc;
uniform vec2 uRes;
uniform float uThreshold;
void main() {
  // The scene is already encoded (sRGB) here.
  vec4 s = texture(uSrc, gl_FragCoord.xy / uRes);
  float l = dot(s.rgb, vec3(0.2126, 0.7152, 0.0722));
  outColor = vec4(s.rgb * smoothstep(uThreshold, uThreshold + 0.6, l) * s.a, 1.0);
}`;

export const BLUR = /* glsl */ `#version 300 es
precision highp float;
out vec4 outColor;
uniform sampler2D uSrc;
uniform vec2 uRes;
uniform vec2 uDir;   // texel step * radius
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  const float w[5] = float[](0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);
  vec3 c = texture(uSrc, uv).rgb * w[0];
  for (int i = 1; i < 5; i++) {
    c += texture(uSrc, uv + uDir * float(i)).rgb * w[i];
    c += texture(uSrc, uv - uDir * float(i)).rgb * w[i];
  }
  outColor = vec4(c, 1.0);
}`;

export const COMPOSITE = /* glsl */ `#version 300 es
precision highp float;
out vec4 outColor;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform vec2 uRes;
uniform float uStrength;
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 col = texture(uScene, uv).rgb + texture(uBloom, uv).rgb * uStrength;
  float peak = max(col.r, max(col.g, col.b));
  if (peak > 1.0) col = mix(col / peak, vec3(1.0), clamp((peak - 1.0) * 0.3, 0.0, 1.0));
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  outColor = vec4(col + (n - 0.5) / 255.0, 1.0);
}`;
