import { useSyncExternalStore } from "react";
import {
  LIT_CONTROLS,
  litParams,
  litParamsVersion,
  resetLitParams,
  setLitParam,
  subscribeLitParams,
} from "./params";

/** The light's controls (ui_experiment's Storybook args), for /v2?lightControls. */
export function LitControls() {
  useSyncExternalStore(subscribeLitParams, litParamsVersion, litParamsVersion);
  return (
    <aside className="fixed right-4 bottom-4 z-50 max-h-[calc(100vh-2rem)] w-72 overflow-y-auto rounded-lg border border-fd-border bg-fd-background/95 p-4 text-left shadow-xl backdrop-blur">
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm font-medium">Light controls</p>
        <button
          type="button"
          className="text-xs text-fd-muted-foreground hover:text-fd-foreground"
          onClick={resetLitParams}
        >
          Reset
        </button>
      </div>
      <div className="space-y-3">
        {LIT_CONTROLS.map(({ key, min, max, step, description }) => (
          <label
            key={key}
            className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-xs"
            title={description}
          >
            <span className="text-fd-muted-foreground">{key}</span>
            <output className="font-mono tabular-nums">{litParams[key]}</output>
            <input
              className="col-span-2 w-full accent-fd-primary"
              type="range"
              min={min}
              max={max}
              step={step}
              value={litParams[key]}
              onChange={(event) => setLitParam(key, Number(event.target.value))}
            />
          </label>
        ))}
      </div>
    </aside>
  );
}
