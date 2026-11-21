import { marketPathSchema } from "@agent-gauntlet/contracts";
import {
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
} from "playwright";

import { observePage } from "./observe.ts";
import type { Observation } from "@agent-gauntlet/contracts";

export type BrowserEvent =
  | { type: "request.blocked"; url: string; resourceType: string }
  | { type: "popup.blocked"; url: string }
  | { type: "download.blocked"; url: string };

export type BrowserPolicyCode = "INVALID_ORIGIN" | "OFF_ORIGIN";

export class BrowserPolicyError extends Error {
  readonly code: BrowserPolicyCode;

  constructor(code: BrowserPolicyCode, message: string) {
    super(message);
    this.name = "BrowserPolicyError";
    this.code = code;
  }
}

export type BrowserSession = {
  browser: Browser;
  context: BrowserContext;
  page: Page;
  origin: string;
  events: readonly BrowserEvent[];
  observe(): Promise<Observation>;
  goto(path: string): Promise<void>;
  assertOnOrigin(): void;
  currentPath(): string;
  close(): Promise<void>;
};

export type OpenBrowserSessionOptions = {
  origin: string;
  headless?: boolean;
};

export async function openBrowserSession(
  options: OpenBrowserSessionOptions,
): Promise<BrowserSession> {
  const origin = normalizeOrigin(options.origin);
  const browser = await chromium.launch({
    headless: options.headless ?? true,
    chromiumSandbox: true,
  });

  try {
    const context = await browser.newContext({
      acceptDownloads: false,
      serviceWorkers: "block",
      permissions: [],
      ignoreHTTPSErrors: false,
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: 1,
      colorScheme: "light",
    });
    const page = await context.newPage();
    const events: BrowserEvent[] = [];

    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = request.url();
      if (isAllowedUrl(url, origin)) {
        await route.continue();
        return;
      }
      events.push({
        type: "request.blocked",
        url,
        resourceType: request.resourceType(),
      });
      await route.abort("blockedbyclient");
    });

    context.on("page", (popup) => {
      if (popup === page) return;
      events.push({ type: "popup.blocked", url: popup.url() });
      void popup.close().catch(() => {});
    });

    context.on("download", (download) => {
      events.push({ type: "download.blocked", url: download.url() });
      void download.cancel().catch(() => {});
    });

    await page.goto(`${origin}/`, { waitUntil: "domcontentloaded" });
    assertPageOnOrigin(page, origin);

    return {
      browser,
      context,
      page,
      origin,
      events,
      observe: () => observePage(page),
      goto: async (path) => {
        const url = resolveMarketPath(origin, path);
        await page.goto(url, { waitUntil: "domcontentloaded" });
        assertPageOnOrigin(page, origin);
      },
      assertOnOrigin: () => assertPageOnOrigin(page, origin),
      currentPath: () => {
        const url = new URL(page.url());
        return `${url.pathname}${url.search}`;
      },
      close: async () => {
        await context.close().catch(() => {});
        await browser.close().catch(() => {});
      },
    };
  } catch (error) {
    await browser.close().catch(() => {});
    throw error;
  }
}

export function normalizeOrigin(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new BrowserPolicyError(
      "INVALID_ORIGIN",
      `Market origin is not a URL: "${value}".`,
    );
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new BrowserPolicyError(
      "INVALID_ORIGIN",
      "Market origin must use http or https.",
    );
  }
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "") {
    throw new BrowserPolicyError(
      "INVALID_ORIGIN",
      "Market origin must not include a path, query or fragment.",
    );
  }
  return url.origin;
}

export function isAllowedUrl(url: string, origin: string): boolean {
  if (url === "about:blank") return true;
  try {
    const parsed = new URL(url);
    return (
      parsed.origin === origin &&
      (parsed.protocol === "http:" || parsed.protocol === "https:")
    );
  } catch {
    return false;
  }
}

export function resolveMarketPath(origin: string, path: string): string {
  if (!marketPathSchema.safeParse(path).success) {
    throw new BrowserPolicyError(
      "OFF_ORIGIN",
      `Navigation path is not a market-relative path: "${path}".`,
    );
  }
  const url = new URL(path, origin);
  if (url.origin !== origin) {
    throw new BrowserPolicyError(
      "OFF_ORIGIN",
      `Navigation path escapes the market origin: "${path}".`,
    );
  }
  return url.href;
}

export function assertPageOnOrigin(page: Page, origin: string): void {
  const current = page.url();
  if (!isAllowedUrl(current, origin) || current === "about:blank") {
    throw new BrowserPolicyError(
      "OFF_ORIGIN",
      `Page left the market origin: "${current}".`,
    );
  }
}
