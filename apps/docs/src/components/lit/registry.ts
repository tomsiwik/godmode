import { type RefCallback, useCallback, useRef } from "react";

/*
 * The lighting registry, after ui_experiment's (src/lab/registry.tsx):
 * components declare what they are made of where they are declared (useLit),
 * and the renderer builds the scene's heights and materials from those
 * declarations. Geometry is read by the renderer each frame through the
 * elements, outside React, so nothing re-renders per frame.
 *
 * Reduced to what the terminal uses: solid surfaces with a level and raise,
 * the flat / pillow / gloss normal profiles, emissive parts and text glow.
 */

export type LitMaterial = "flat" | "pillow" | "gloss";

export interface LitSpec {
  /** The element's own surface level (like bg-surface-N). */
  level?: number;
  /** Height above its level, in ladder units (1 = the whole ladder). */
  raise?: number;
  material?: LitMaterial;
  gloss?: boolean;
  emissive?: boolean;
  /** Text drawn on it may glow (default true). */
  textGlow?: boolean;
  /** Its pixels instead of its background colour, from textureSource (read
      every frame): "screen" is shown through the CRT, "image" is a picture with
      alpha and its light baked in. */
  texture?: "screen" | "image";
  textureSource?: () => HTMLCanvasElement | null;
  /** A screen whose dark glass is see-through: how much of what's behind it
      shows (0: none). Its text stays. */
  clear?: number;
}

export interface LitEntry {
  el: HTMLElement;
  spec: LitSpec;
}

const entries: LitEntry[] = [];

// The scene light's colour (sRGB 0..1), once the renderer has found it.
let lightColor: number[] | null = null;
const lightListeners = new Set<(c: number[]) => void>();
export function setLitLightColor(c: number[]) {
  lightColor = c;
  for (const l of lightListeners) l(c);
}
/** Calls back with the light's colour now (if known) and whenever it changes. */
export function onLitLightColor(listener: (c: number[]) => void) {
  lightListeners.add(listener);
  if (lightColor) listener(lightColor);
  return () => {
    lightListeners.delete(listener);
  };
}

/** Registered elements in DOM (paint) order. */
export function litEntries(): readonly LitEntry[] {
  return entries;
}

export function registerLit(el: HTMLElement, spec: LitSpec) {
  const entry = { el, spec };
  entries.push(entry);
  entries.sort((a, b) =>
    a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING
      ? -1
      : 1,
  );
  return () => {
    const i = entries.indexOf(entry);
    if (i >= 0) entries.splice(i, 1);
  };
}

/** Registers the element it's attached to with its material. */
export function useLit<T extends HTMLElement>(spec: LitSpec): RefCallback<T> {
  const latest = useRef(spec);
  latest.current = spec;
  return useCallback((el: T | null) => {
    if (!el) return;
    return registerLit(el, latest.current);
  }, []);
}
