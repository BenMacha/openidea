import { describe, expect, it } from "vitest";
import { localeOf, planJetBrainsAppearance } from "../jetbrainsAppearance";

const LAF = `<application>
  <component name="LafManager" autodetect="true">
    <laf themeId="ExperimentalDark" />
    <preferred-light-laf themeId="ExperimentalLight" />
    <preferred-dark-laf themeId="JetBrainsHighContrastTheme" />
  </component>
</application>`;

const UI = `<application>
  <component name="UISettings">
    <option name="fontFace" value="Inter" />
    <option name="fontSize" value="14" />
    <option name="overrideLafFonts" value="true" />
  </component>
</application>`;

const LANGUAGE = (tag: string) => `<application>
  <component name="LocalizationStateService"><option name="selectedLocale" value="${tag}" /></component>
</application>`;

describe("JetBrains appearance", () => {
  it("imports the theme, Sync with OS and its preferred themes", () => {
    const { writes } = planJetBrainsAppearance({ "options/laf.xml": LAF });
    expect(writes).toEqual([
      ["appearance.theme", "dark"],
      ["appearance.preferredLightTheme", "light"],
      ["appearance.preferredDarkTheme", "dark-hc"],
      ["appearance.syncWithOs", true],
    ]);
  });

  it("reads the Look and Feel class of older versions", () => {
    const old = `<application><component name="LafManager"><laf class-name="com.intellij.ide.ui.laf.darcula.DarculaLaf" /></component></application>`;
    expect(planJetBrainsAppearance({ "options/laf.xml": old }).writes).toEqual([["appearance.theme", "dark"]]);
  });

  it("imports the UI font only when it overrides the theme's", () => {
    expect(planJetBrainsAppearance({ "options/ui.lnf.xml": UI }).writes).toEqual([
      ["appearance.useCustomFont", true],
      ["appearance.uiFontFamily", "Inter"],
      ["appearance.uiFontSize", 14],
    ]);
    const kept = UI.replace('value="true"', 'value="false"');
    expect(planJetBrainsAppearance({ "options/ui.lnf.xml": kept }).writes).toEqual([]);
  });

  it("imports the interface language OpenIDEA is translated into, lists the others", () => {
    expect(planJetBrainsAppearance({ "options/localization.xml": LANGUAGE("fr") }).writes).toEqual([
      ["appearance.locale", "fr"],
    ]);
    expect(planJetBrainsAppearance({ "options/localization.xml": LANGUAGE("ja") }).skipped).toEqual(["ja"]);
    expect(localeOf("zh-CN")).toBe("zh");
    expect(localeOf("zh_TW")).toBe("zh-TW");
    expect(localeOf("pt-BR")).toBe("pt");
  });

  it("imports nothing when the IDE keeps its defaults (no file)", () => {
    expect(planJetBrainsAppearance({})).toEqual({ writes: [], rows: [], skipped: [] });
  });
});
