/**
 * Appearance of a JetBrains IDE: the theme (`options/laf.xml`, Look and Feel, with Sync with OS and its
 * preferred light and dark themes), the UI font (`options/ui.lnf.xml`) and the language of the interface
 * (`options/localization.xml`). JetBrains writes none of them while they keep their default, so a missing
 * file imports nothing.
 */
import { SUPPORTED_LOCALES } from "@/platform/i18n";

export interface AppearanceImport {
  writes: [key: string, value: unknown][];
  /** What the confirmation lists: an untranslated setting label and its value. */
  rows: { label: "Theme" | "Sync with OS" | "Language" | "UI font" | "UI font size"; value: string }[];
  /** Values with no counterpart here (a language OpenIDEA is not translated into). */
  skipped: string[];
}

const kids = (el: Element | null | undefined, tag: string) =>
  el ? Array.from(el.children).filter((c) => c.tagName === tag) : [];

function component(xml: string | undefined, name: string): Element | undefined {
  if (!xml) return undefined;
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.querySelector("parsererror")) return undefined;
  return kids(doc.documentElement, "component").find((c) => c.getAttribute("name") === name);
}

const optionMap = (el: Element | undefined) =>
  new Map(kids(el, "option").map((o) => [o.getAttribute("name") ?? "", o.getAttribute("value") ?? ""]));

/** A JetBrains theme (`themeId`, or the Look and Feel class of older versions) as a built-in theme id. */
export function themeOf(laf: Element | undefined): string | undefined {
  const raw = laf?.getAttribute("themeId") ?? laf?.getAttribute("class-name") ?? "";
  if (!raw) return undefined;
  const id = raw.toLowerCase();
  if (id.includes("contrast")) return "dark-hc";
  if (id.includes("solarized")) return id.includes("dark") ? "solarized-dark" : "solarized-light";
  return /dark|darcula/.test(id) ? "dark" : "light";
}

/** `zh-CN`, `fr`, `pt-BR`… as an OpenIDEA locale; undefined when it has no translation. */
export function localeOf(tag: string): string | undefined {
  const t = tag.replace("_", "-");
  if (/^zh-(TW|HK|Hant)/i.test(t)) return "zh-TW";
  const base = t.split("-")[0]!.toLowerCase();
  return (SUPPORTED_LOCALES as readonly string[]).includes(base) ? base : undefined;
}

export function planJetBrainsAppearance(files: Record<string, string | undefined>): AppearanceImport {
  const out: AppearanceImport = { writes: [], rows: [], skipped: [] };
  const laf = component(files["options/laf.xml"], "LafManager");
  if (laf) {
    const sync = laf.getAttribute("autodetect") === "true";
    const theme = themeOf(kids(laf, "laf")[0]);
    const light = themeOf(kids(laf, "preferred-light-laf")[0]);
    const dark = themeOf(kids(laf, "preferred-dark-laf")[0]);
    if (theme) {
      out.writes.push(["appearance.theme", theme]);
      out.rows.push({ label: "Theme", value: theme });
    }
    if (light) out.writes.push(["appearance.preferredLightTheme", light]);
    if (dark) out.writes.push(["appearance.preferredDarkTheme", dark]);
    if (laf.hasAttribute("autodetect")) {
      out.writes.push(["appearance.syncWithOs", sync]);
      out.rows.push({ label: "Sync with OS", value: sync ? "on" : "off" });
    }
  }

  const ui = optionMap(component(files["options/ui.lnf.xml"], "UISettings"));
  const override = (ui.get("overrideLafFonts") ?? ui.get("OVERRIDE_NONIDEA_LAF_FONTS")) === "true";
  const face = (ui.get("fontFace") ?? ui.get("FONT_FACE") ?? "").trim();
  const size = Number(ui.get("fontSize") ?? ui.get("FONT_SIZE") ?? "");
  if (override && (face || size > 0)) {
    out.writes.push(["appearance.useCustomFont", true]);
    if (face) {
      out.writes.push(["appearance.uiFontFamily", face]);
      out.rows.push({ label: "UI font", value: face });
    }
    if (size > 0) {
      out.writes.push(["appearance.uiFontSize", size]);
      out.rows.push({ label: "UI font size", value: String(size) });
    }
  }

  const tag = optionMap(component(files["options/localization.xml"], "LocalizationStateService")).get("selectedLocale");
  if (tag) {
    const locale = localeOf(tag);
    if (locale) {
      out.writes.push(["appearance.locale", locale]);
      out.rows.push({ label: "Language", value: locale });
    } else out.skipped.push(tag);
  }
  return out;
}
