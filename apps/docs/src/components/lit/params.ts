// The light model's parameters: the subset of ui_experiment's LightParams
// (src/lab/lighting.ts) the terminal uses, with its Storybook defaults and
// control ranges (src/stories/Surfaces.stories.tsx). The light's position and
// colour come from the nebula instead of the pointer and `color`.
//
// A plain mutable store: the renderer reads it every frame, so moving a slider
// never re-renders the canvas.

export interface LitParams {
  height: number;
  falloff: number;
  brightness: number;
  ambient: number;
  luminance: number;
  emissiveText: number;
  elevation: number;
  bevel: number;
  shadow: number;
  shadowDarkness: number;
  softness: number;
  centerBlur: number;
  shadowReach: number;
  shadowHeightFade: number;
  shadowFalloff: number;
  specular: number;
  gloss: number;
  bevelSize: number;
  bevelDepth: number;
  bevelHighlight: number;
  bevelShadow: number;
  bloom: number;
  bloomThreshold: number;
  bloomRadius: number;
  crtCurve: number;
  crtScanlines: number;
  crtAberration: number;
  crtVignette: number;
}

// Storybook's defaults, except brightness, falloff and bloom (here the light is
// the nebula's brightest spot, far from the terminal, and the text should glow)
// and the bevel (none: the recess has no lit rim).
export const LIT_DEFAULTS: LitParams = {
  height: 62,
  falloff: 2000,
  brightness: 5,
  ambient: 0.22,
  luminance: 1,
  emissiveText: 1,
  elevation: 1,
  bevel: 0.5,
  shadow: 0.9,
  shadowDarkness: 0.6,
  softness: 1.5,
  centerBlur: 3,
  shadowReach: 6,
  shadowHeightFade: 1,
  shadowFalloff: 1,
  specular: 0.09,
  gloss: 0.6,
  bevelSize: 0,
  bevelDepth: 6,
  bevelHighlight: 0.05,
  bevelShadow: 0.5,
  bloom: 1,
  bloomThreshold: 0.5,
  bloomRadius: 3,
  // The terminal's CRT (not in ui_experiment).
  crtCurve: 0.045,
  crtScanlines: 0.18,
  crtAberration: 0.6,
  crtVignette: 0.5,
};

export interface LitControl {
  key: keyof LitParams;
  min: number;
  max: number;
  step: number;
  description: string;
}

export const LIT_CONTROLS: LitControl[] = [
  {
    key: "height",
    min: 10,
    max: 800,
    step: 1,
    description: "Light height above the page, px",
  },
  {
    key: "falloff",
    min: 50,
    max: 2000,
    step: 10,
    description: "Distance where intensity halves, px",
  },
  { key: "brightness", min: 0, max: 5, step: 0.05, description: "" },
  { key: "ambient", min: 0, max: 1, step: 0.01, description: "" },
  {
    key: "luminance",
    min: 0,
    max: 1,
    step: 0.01,
    description: "Luminance-mask strength (emissive ignores the light)",
  },
  {
    key: "emissiveText",
    min: 0,
    max: 1,
    step: 1,
    description: "Put text in the luminance mask",
  },
  {
    key: "elevation",
    min: 0,
    max: 40,
    step: 1,
    description: "px per Surfaces level",
  },
  {
    key: "bevel",
    min: 0,
    max: 16,
    step: 0.5,
    description: "Normal sampling radius, px",
  },
  {
    key: "shadow",
    min: 0,
    max: 1,
    step: 0.01,
    description: "How much shadows block the light",
  },
  {
    key: "shadowDarkness",
    min: 0,
    max: 1,
    step: 0.01,
    description: "How much shadows also take away the ambient (1 = black)",
  },
  {
    key: "softness",
    min: 0,
    max: 2.5,
    step: 0.01,
    description: "Shadow blur: 0 hard, 1 soft, above 1 very blurry",
  },
  {
    key: "centerBlur",
    min: 0,
    max: 10,
    step: 0.1,
    description:
      "Extra shadow blur the more centred the light is over a surface",
  },
  {
    key: "shadowReach",
    min: 1,
    max: 30,
    step: 0.5,
    description: "Multiplies the height used for casting shadows only",
  },
  {
    key: "shadowHeightFade",
    min: 0,
    max: 6,
    step: 0.1,
    description: "Higher surfaces' shadows travel further and spread",
  },
  {
    key: "shadowFalloff",
    min: 0,
    max: 6,
    step: 0.1,
    description: "Shadows weaken and diffuse with distance from the light",
  },
  { key: "specular", min: 0, max: 1, step: 0.01, description: "" },
  {
    key: "gloss",
    min: 0,
    max: 2,
    step: 0.05,
    description: "Highlights on gloss parts",
  },
  {
    key: "bevelSize",
    min: 0,
    max: 12,
    step: 0.5,
    description: "px every raised edge is rounded over. 0 = sharp edges",
  },
  {
    key: "bevelDepth",
    min: 0,
    max: 24,
    step: 0.5,
    description: "How tall edges read to the lights, x their real step",
  },
  {
    key: "bevelHighlight",
    min: 0,
    max: 2,
    step: 0.05,
    description: "The bevel's side facing a light gets more of its light",
  },
  {
    key: "bevelShadow",
    min: 0,
    max: 2,
    step: 0.05,
    description: "The bevel's side facing away from a light darkens",
  },
  { key: "bloom", min: 0, max: 2, step: 0.05, description: "" },
  {
    key: "bloomThreshold",
    min: 0,
    max: 3,
    step: 0.01,
    description:
      "Luminance where bloom starts; 1 = only overexposed parts glow",
  },
  { key: "bloomRadius", min: 0.5, max: 6, step: 0.1, description: "" },
  {
    key: "crtCurve",
    min: 0,
    max: 0.3,
    step: 0.005,
    description: "CRT glass curvature",
  },
  {
    key: "crtScanlines",
    min: 0,
    max: 1,
    step: 0.01,
    description: "Scanline darkening",
  },
  {
    key: "crtAberration",
    min: 0,
    max: 4,
    step: 0.1,
    description: "RGB split toward the edges, texels",
  },
  {
    key: "crtVignette",
    min: 0,
    max: 1,
    step: 0.01,
    description: "The tube's darkening toward its corners",
  },
];

export const litParams: LitParams = { ...LIT_DEFAULTS };
let version = 0;
const listeners = new Set<() => void>();

export function setLitParam(key: keyof LitParams, value: number) {
  litParams[key] = value;
  version++;
  for (const l of listeners) l();
}

export function resetLitParams() {
  Object.assign(litParams, LIT_DEFAULTS);
  version++;
  for (const l of listeners) l();
}

/** Bumps on every change: the renderer re-casts its shadows when it moves. */
export const litParamsVersion = () => version;

export function subscribeLitParams(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Dev only: lets probes (and the console) drive the controls.
if (import.meta.env.DEV && typeof window !== "undefined") {
  (window as unknown as { __lit: unknown }).__lit = {
    params: litParams,
    set: setLitParam,
    reset: resetLitParams,
  };
}
