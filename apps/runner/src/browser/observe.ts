/// <reference lib="dom" />

import {
  observationSchema,
  type Observation,
} from "@agent-gauntlet/contracts";
import type { Page } from "playwright";

export class ObservationError extends Error {
  readonly code = "OBSERVATION_FAILED";

  constructor(message: string) {
    super(message);
    this.name = "ObservationError";
  }
}

export async function observePage(page: Page): Promise<Observation> {
  const raw: unknown = await page.evaluate(collectObservation);
  const parsed = observationSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ObservationError(
      `Page produced an invalid observation: ${parsed.error.message}`,
    );
  }
  return parsed.data;
}

// Runs inside the page. Everything it needs must be defined here; Playwright
// serializes the function source.
function collectObservation(): unknown {
  const MAX_ELEMENTS = 120;
  const MAX_TEXT = 1500;
  const MAX_NAME = 300;
  const MAX_TOTAL_CHARS = 20_000;
  const INTERACTIVE_SELECTOR = [
    "a[href]",
    "button",
    "input:not([type='hidden'])",
    "select",
    "textarea",
    "[role='button']",
    "[role='link']",
    "[role='checkbox']",
    "[role='radio']",
    "[role='combobox']",
    "[role='textbox']",
    "[role='tab']",
    "[role='switch']",
    "[role='menuitem']",
    "[contenteditable='true']",
  ].join(",");
  const HEADING_SELECTOR = "h1,h2,h3,h4,h5,h6,[role='heading']";

  for (const element of Array.from(
    document.querySelectorAll("[data-gauntlet-ref]"),
  )) {
    element.removeAttribute("data-gauntlet-ref");
  }

  const isVisible = (element: Element): boolean => {
    if (element.closest("[aria-hidden='true']") !== null) return false;
    const style = window.getComputedStyle(element);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.visibility === "collapse"
    ) {
      return false;
    }
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };

  const nameOf = (element: Element): string => {
    const ariaLabel = element.getAttribute("aria-label")?.trim();
    if (ariaLabel) return ariaLabel;

    const labelledBy = element.getAttribute("aria-labelledby");
    if (labelledBy) {
      const text = labelledBy
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent ?? "")
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      if (text) return text;
    }

    if (
      element instanceof HTMLInputElement ||
      element instanceof HTMLSelectElement ||
      element instanceof HTMLTextAreaElement
    ) {
      const labels = element.labels;
      if (labels && labels.length > 0) {
        const text = Array.from(labels)
          .map((label) => label.textContent ?? "")
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
        if (text) return text;
      }
      const placeholder = element.getAttribute("placeholder");
      if (placeholder) return placeholder;
    }

    if (element instanceof HTMLImageElement && element.alt) return element.alt;

    const text = (element.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text) return text;
    return element.getAttribute("title") ?? "";
  };

  const roleOf = (element: Element): string => {
    const explicit = element.getAttribute("role");
    if (explicit) return explicit;

    const tag = element.tagName.toLowerCase();
    if (/^h[1-6]$/.test(tag)) return "heading";
    if (tag === "a") return "link";
    if (tag === "button") return "button";
    if (tag === "select") return "combobox";
    if (tag === "textarea") return "textbox";
    if (tag === "input") {
      const type = (element as HTMLInputElement).type;
      if (type === "checkbox") return "checkbox";
      if (type === "radio") return "radio";
      if (type === "submit" || type === "button" || type === "reset") {
        return "button";
      }
      return "textbox";
    }
    if (element.getAttribute("contenteditable") === "true") return "textbox";
    return tag;
  };

  const statesOf = (element: Element): string[] => {
    const states = new Set<string>();
    const formControl =
      element instanceof HTMLButtonElement ||
      element instanceof HTMLInputElement ||
      element instanceof HTMLSelectElement ||
      element instanceof HTMLTextAreaElement;
    if (
      (formControl && element.disabled) ||
      element.getAttribute("aria-disabled") === "true"
    ) {
      states.add("disabled");
    }
    if (
      (element instanceof HTMLInputElement &&
        (element.type === "checkbox" || element.type === "radio") &&
        element.checked) ||
      element.getAttribute("aria-checked") === "true"
    ) {
      states.add("checked");
    }
    if (element.getAttribute("aria-expanded") === "true") {
      states.add("expanded");
    }
    if (element.getAttribute("aria-selected") === "true") {
      states.add("selected");
    }
    return [
      ...(["disabled", "checked", "expanded", "selected"] as const).filter(
        (state) => states.has(state),
      ),
    ];
  };

  const valueOf = (element: Element): string | undefined => {
    if (element instanceof HTMLInputElement) {
      if (element.type === "checkbox" || element.type === "radio") {
        return undefined;
      }
      return element.value.slice(0, MAX_NAME);
    }
    if (
      element instanceof HTMLSelectElement ||
      element instanceof HTMLTextAreaElement
    ) {
      return element.value.slice(0, MAX_NAME);
    }
    return undefined;
  };

  const levelOf = (element: Element): number | undefined => {
    const ariaLevel = element.getAttribute("aria-level");
    if (ariaLevel !== null && /^[1-6]$/.test(ariaLevel)) {
      return Number(ariaLevel);
    }
    const match = /^h([1-6])$/i.exec(element.tagName);
    return match?.[1] === undefined ? undefined : Number(match[1]);
  };

  const interactiveElements = Array.from(
    document.querySelectorAll(INTERACTIVE_SELECTOR),
  ).filter(isVisible);
  const headingElements = Array.from(
    document.querySelectorAll(HEADING_SELECTOR),
  ).filter(isVisible);

  const ordered = new Map<Element, boolean>();
  for (const element of interactiveElements) ordered.set(element, true);
  for (const element of headingElements) {
    if (!ordered.has(element)) ordered.set(element, false);
  }
  const entries = Array.from(ordered.entries()).sort((a, b) =>
    a[0].compareDocumentPosition(b[0]) & Node.DOCUMENT_POSITION_FOLLOWING
      ? -1
      : 1,
  );

  const interactiveTotal = interactiveElements.length;
  const selected = entries.slice(0, MAX_ELEMENTS);
  let truncated = entries.length > MAX_ELEMENTS;

  let text = (document.body.innerText ?? "").replace(/\s+/g, " ").trim();
  if (text.length > MAX_TEXT) {
    text = text.slice(0, MAX_TEXT);
    truncated = true;
  }

  const cartAttribute = document
    .querySelector("[data-gauntlet-cart-items]")
    ?.getAttribute("data-gauntlet-cart-items");
  const subtotalAttribute = document
    .querySelector("[data-gauntlet-subtotal-cents]")
    ?.getAttribute("data-gauntlet-subtotal-cents");
  const noticeText = document
    .querySelector("[data-gauntlet-notice]")
    ?.textContent?.trim();

  const state = {
    cartItems:
      cartAttribute !== null &&
      cartAttribute !== undefined &&
      /^\d+$/.test(cartAttribute)
        ? Number(cartAttribute)
        : null,
    subtotalCents:
      subtotalAttribute !== null &&
      subtotalAttribute !== undefined &&
      /^\d+$/.test(subtotalAttribute)
        ? Number(subtotalAttribute)
        : null,
    notice: noticeText && noticeText.length > 0 ? noticeText : null,
  };

  const build = (): Record<string, unknown> => ({
    schemaVersion: "gauntlet.observation.v1",
    url: `${location.pathname || "/"}${location.search}`,
    title: document.title,
    state,
    elements: selected.map(([element], index) => {
      const entry: Record<string, unknown> = {
        ref: `e${index + 1}`,
        role: roleOf(element),
        name: nameOf(element).slice(0, MAX_NAME),
      };
      const value = valueOf(element);
      if (value !== undefined) entry.value = value;
      const states = statesOf(element);
      if (states.length > 0) entry.states = states;
      const level = levelOf(element);
      if (level !== undefined) entry.level = level;
      return entry;
    }),
    counts: {
      interactiveShown: selected.filter(([, interactive]) => interactive)
        .length,
      interactiveTotal,
      textChars: text.length,
    },
    text,
    truncated,
  });

  let observation = build();
  while (
    JSON.stringify(observation).length > MAX_TOTAL_CHARS &&
    selected.length > 0
  ) {
    selected.pop();
    truncated = true;
    observation = build();
  }

  selected.forEach(([element], index) => {
    element.setAttribute("data-gauntlet-ref", `e${index + 1}`);
  });
  observation.truncated = truncated;

  return observation;
}
