/**
 * PHP settings of a JetBrains project (PhpStorm): `.idea/php.xml` language level, include paths outside
 * the project (those inside it, `vendor/` mostly, are indexed anyway) and PHPStan configuration file. They
 * become Languages & Frameworks › PHP settings of the project.
 */

export interface JetBrainsPhp {
  languageLevel?: string;
  includePaths: string[];
  phpstanConfig?: string;
}

const kids = (el: Element | null | undefined, tag: string) =>
  el ? Array.from(el.children).filter((c) => c.tagName === tag) : [];
const component = (root: Element, name: string) => kids(root, "component").find((c) => c.getAttribute("name") === name);

/** `$PROJECT_DIR$/x` is `x` (relative to the project), `$USER_HOME$/x` is `~/x`. */
function path(raw: string): string {
  return raw.replace(/^\$PROJECT_DIR\$\/?/, "").replace(/^\$USER_HOME\$/, "~");
}

/** Null when `xml` is not XML. */
export function parseJetBrainsPhp(xml: string | undefined): JetBrainsPhp | null {
  const out: JetBrainsPhp = { includePaths: [] };
  if (xml === undefined) return out;
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.querySelector("parsererror")) return null;
  const root = doc.documentElement;
  const level = component(root, "PhpProjectSharedConfiguration")?.getAttribute("php_language_level");
  if (level && /^\d+\.\d+$/.test(level)) out.languageLevel = level;
  for (const p of kids(kids(component(root, "PhpIncludePathManager"), "include_path")[0], "path")) {
    const value = p.getAttribute("value") ?? "";
    if (value && !value.startsWith("$PROJECT_DIR$")) out.includePaths.push(path(value));
  }
  const phpstan = kids(component(root, "PhpStanOptionsConfiguration"), "option").find(
    (o) => o.getAttribute("name") === "config",
  );
  const config = phpstan?.getAttribute("value") ?? "";
  if (config) out.phpstanConfig = path(config);
  return out;
}

/** The project settings writes of `php`. */
export function planJetBrainsPhp(php: JetBrainsPhp): [key: string, value: unknown][] {
  const writes: [string, unknown][] = [];
  if (php.languageLevel) writes.push(["languages.php.languageLevel", php.languageLevel]);
  if (php.includePaths.length) writes.push(["languages.php.includePaths", php.includePaths]);
  if (php.phpstanConfig) writes.push(["languages.php.phpstanConfig", php.phpstanConfig]);
  return writes;
}
