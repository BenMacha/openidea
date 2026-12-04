import { describe, expect, it } from "vitest";
import { parseJetBrainsPhp, planJetBrainsPhp } from "../jetbrainsPhp";

const PHP = `<?xml version="1.0" encoding="UTF-8"?>
<project version="4">
  <component name="PhpIncludePathManager">
    <include_path>
      <path value="$PROJECT_DIR$/vendor/symfony/console" />
      <path value="$USER_HOME$/libs/shared" />
      <path value="/opt/platform/core" />
    </include_path>
  </component>
  <component name="PhpProjectSharedConfiguration" php_language_level="8.4" />
  <component name="PhpStanOptionsConfiguration">
    <option name="config" value="$PROJECT_DIR$/phpstan.dist.neon" />
    <option name="transferred" value="true" />
  </component>
</project>`;

describe("JetBrains PHP settings", () => {
  it("reads the language level, the include paths outside the project and the PHPStan file", () => {
    expect(parseJetBrainsPhp(PHP)).toEqual({
      languageLevel: "8.4",
      includePaths: ["~/libs/shared", "/opt/platform/core"],
      phpstanConfig: "phpstan.dist.neon",
    });
  });

  it("writes the project's PHP settings", () => {
    expect(planJetBrainsPhp(parseJetBrainsPhp(PHP)!)).toEqual([
      ["languages.php.languageLevel", "8.4"],
      ["languages.php.includePaths", ["~/libs/shared", "/opt/platform/core"]],
      ["languages.php.phpstanConfig", "phpstan.dist.neon"],
    ]);
  });

  it("writes nothing for a project without php.xml, and reports one that is not XML", () => {
    expect(planJetBrainsPhp(parseJetBrainsPhp(undefined)!)).toEqual([]);
    expect(parseJetBrainsPhp("<project")).toBeNull();
  });
});
