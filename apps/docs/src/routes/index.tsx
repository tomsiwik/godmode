import { createFileRoute } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { type MouseEvent, useEffect, useState } from "react";
import { CloudShader } from "@/components/cloud-shader";
import { GitHubIcon, githubUrl } from "@/components/layout/landing-header";
import { LitControls } from "@/components/lit/controls";
import { GodmodeTerminal } from "@/components/terminal/godmode-terminal";
import { SITE_URL } from "@/lib/site";
import { jsonLd } from "@/lib/structured-data";

const TITLE = "Godmode — the swiss army knife for coding agents";
const DESCRIPTION =
  "One predictable CLI for every API, MCP server, and local command you install.";
const OG_IMAGE = `${SITE_URL}/og/landing.webp`;

const INSTALL_PROMPT = "Read https://godmode.so/llms.txt and install godmode.";
const FEATURES = { armsAndEyes: false };

// Landing page: volumetric cloud shader background with a lit
// terminal pushed into it. ?lightControls shows the light's controls.
export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>) => ({
    lightControls:
      search.lightControls === "1" ||
      search.lightControls === 1 ||
      search.lightControls === true
        ? true
        : undefined,
  }),
  component: Home,
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:url", content: SITE_URL },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: "Godmode" },
      { property: "og:image", content: OG_IMAGE },
      { property: "og:image:secure_url", content: OG_IMAGE },
      { property: "og:image:type", content: "image/webp" },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { property: "og:image:alt", content: TITLE },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: TITLE },
      { name: "twitter:description", content: DESCRIPTION },
      { name: "twitter:image", content: OG_IMAGE },
      { name: "twitter:image:alt", content: TITLE },
    ],
    links: [
      { rel: "canonical", href: `${SITE_URL}/` },
      { rel: "describedby", href: "/llms.txt" },
    ],
    scripts: [
      jsonLd({
        "@type": "WebSite",
        name: "Godmode",
        url: `${SITE_URL}/`,
        description: DESCRIPTION,
        inLanguage: "en",
      }),
    ],
  }),
});

function Home() {
  const { lightControls } = Route.useSearch();
  const [started, setStarted] = useState(false);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "error">(
    "idle",
  );

  useEffect(() => {
    if (started) return;
    const start = (event: KeyboardEvent) => {
      if (
        event.key !== "Enter" ||
        event.repeat ||
        event.isComposing ||
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      )
        return;
      // Focused controls keep their normal Enter action, including copying.
      if (
        event.target instanceof HTMLElement &&
        event.target.closest(
          "button, a, input, textarea, select, [contenteditable]",
        )
      )
        return;
      event.preventDefault();
      setStarted(true);
    };
    window.addEventListener("keydown", start);
    return () => window.removeEventListener("keydown", start);
  }, [started]);

  useEffect(() => {
    if (copyStatus !== "copied") return;
    const timer = window.setTimeout(() => setCopyStatus("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [copyStatus]);

  const copyPrompt = async (event: MouseEvent<HTMLButtonElement>) => {
    // A pointer copy leaves Enter ready to start; keyboard copying keeps focus.
    if (event.detail > 0) event.currentTarget.blur();
    try {
      await navigator.clipboard.writeText(INSTALL_PROMPT);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("error");
    }
  };

  return (
    <div className="flex flex-col min-h-screen bg-fd-background text-fd-foreground">
      <header className="fixed inset-x-0 top-0 z-40">
        <div className="mx-auto max-w-(--fd-layout-width) flex items-center px-4 md:px-6 h-18">
          <a href="/" aria-label="home" className="flex items-center">
            <img src="/godmode-nav.svg" alt="godmode" className="h-7 invert" />
          </a>
          <nav aria-label="Main navigation" className="ml-auto">
            <a
              href="/docs"
              className="rounded-sm px-3 py-2 text-sm text-white/80 transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              Docs
            </a>
          </nav>
        </div>
      </header>
      <main className="relative flex flex-1 overflow-hidden">
        <h1 className="sr-only">{TITLE}</h1>
        <CloudShader
          className="fixed inset-0 h-full w-full"
          showArmsAndEyes={FEATURES.armsAndEyes}
        />
        <GodmodeTerminal
          active={started}
          className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2"
        >
          {!started && (
            <section
              aria-label="Install Godmode"
              className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-6 px-5 text-[#c4ffd6] sm:px-8"
            >
              <h2 className="text-center text-base">Prompt</h2>
              <div className="flex w-full max-w-sm items-center gap-3">
                <p className="min-w-0 flex-1 text-balance text-sm leading-relaxed sm:text-base">
                  {INSTALL_PROMPT}
                </p>
                <button
                  type="button"
                  onClick={copyPrompt}
                  aria-label={
                    copyStatus === "copied"
                      ? "Copied!"
                      : "Copy installation prompt"
                  }
                  title={
                    copyStatus === "copied"
                      ? "Copied!"
                      : "Copy installation prompt"
                  }
                  className="flex size-10 shrink-0 items-center justify-center rounded-md text-current opacity-70 transition-opacity hover:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                >
                  {copyStatus === "copied" ? (
                    <Check aria-hidden className="size-4" />
                  ) : (
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="21"
                      height="21"
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                    >
                      <g
                        fill="none"
                        stroke="currentColor"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth="1.5"
                      >
                        <path d="M19.4 20H9.6a.6.6 0 0 1-.6-.6V9.6a.6.6 0 0 1 .6-.6h9.8a.6.6 0 0 1 .6.6v9.8a.6.6 0 0 1-.6.6" />
                        <path d="M15 9V4.6a.6.6 0 0 0-.6-.6H4.6a.6.6 0 0 0-.6.6v9.8a.6.6 0 0 0 .6.6H9" />
                      </g>
                    </svg>
                  )}
                </button>
              </div>
              <span
                role="status"
                className={
                  copyStatus === "error"
                    ? "text-center text-sm text-white/80"
                    : "sr-only"
                }
              >
                {copyStatus === "copied"
                  ? "Installation prompt copied."
                  : copyStatus === "error"
                    ? "Could not copy. Select the prompt to copy it manually."
                    : ""}
              </span>
              <button
                type="button"
                onClick={() => setStarted(true)}
                className="rounded-sm px-3 py-2 text-center text-sm text-current opacity-70 transition-opacity hover:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                Press ENTER to try it out...
              </button>
            </section>
          )}
        </GodmodeTerminal>
        {lightControls && <LitControls />}
        <a
          href={githubUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="GitHub"
          className="fixed right-4 bottom-5 z-40 text-white opacity-80 transition-opacity hover:opacity-100 md:right-6"
        >
          <GitHubIcon className="size-7" />
        </a>
      </main>
    </div>
  );
}
