/**
 * Data sources of a JetBrains project (PhpStorm, IntelliJ IDEA, DataGrip…): `.idea/dataSources.xml`
 * (name, driver, JDBC URL, comment) and its `dataSources.local.xml` (user, read-only, SSH tunnel,
 * saved password). They become Database tool window sources, merged by id with the existing ones.
 * A password written in a JDBC URL is dropped; the saved one stays in the JetBrains keychain and is
 * asked on first connection.
 */
import type { DataSource } from "@/platform/ipc";
import { parseSourceUrl } from "./model";

export interface JetBrainsDataSources {
  sources: DataSource[];
  /** Sources whose driver OpenIDEA has no counterpart for: name and JetBrains driver. */
  skipped: string[];
  invalid: string[];
}

function parse(xml: string | undefined): Element | null | undefined {
  if (xml === undefined) return undefined;
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  return doc.querySelector("parsererror") ? null : doc.documentElement;
}

const kids = (el: Element | null | undefined, tag: string) =>
  el ? Array.from(el.children).filter((c) => c.tagName === tag) : [];
const text = (el: Element | undefined, tag: string) => kids(el, tag)[0]?.textContent?.trim() ?? "";

/** `DataSourceManagerImpl` (shared file) or `dataSourceStorageLocal` (local file). */
function sources(root: Element | null | undefined, component: string): Element[] {
  return kids(root, "component")
    .filter((c) => c.getAttribute("name") === component)
    .flatMap((c) => kids(c, "data-source"));
}

/** `jdbc:sqlserver://host[:port][;key=value…]`, which the URL parser does not read. */
function sqlServer(url: string): Partial<DataSource> | null {
  const m = /^jdbc:sqlserver:\/\/([^:;\\/]*)(?:\\[^:;]*)?(?::(\d+))?(.*)$/i.exec(url);
  if (!m) return null;
  const props = new Map(
    (m[3] ?? "")
      .split(";")
      .filter(Boolean)
      .map((kv) => {
        const at = kv.indexOf("=");
        return [kv.slice(0, at).trim().toLowerCase(), kv.slice(at + 1).trim()] as const;
      }),
  );
  const port = m[2] ? Number(m[2]) : null;
  return {
    driver: "sqlServer",
    host: m[1] || "localhost",
    port,
    database: props.get("databasename") ?? props.get("database") ?? "",
    user: props.get("user") ?? "",
  };
}

/** The connection fields of `url`, without any password; `$PROJECT_DIR$` becomes the project root. */
function fromUrl(url: string): Partial<DataSource> | null {
  const local = url.replace(/\$PROJECT_DIR\$\/?/g, "").replace(/\$USER_HOME\$/g, "~");
  if (/^jdbc:sqlserver:/i.test(local)) return sqlServer(local);
  const parsed = parseSourceUrl(local);
  return parsed ? parsed.source : null;
}

export function readJetBrainsDataSources(shared: string | undefined, local?: string): JetBrainsDataSources {
  const out: JetBrainsDataSources = { sources: [], skipped: [], invalid: [] };
  const root = parse(shared);
  if (root === null) out.invalid.push("dataSources.xml");
  const localRoot = parse(local);
  if (localRoot === null) out.invalid.push("dataSources.local.xml");
  const locals = new Map(sources(localRoot, "dataSourceStorageLocal").map((el) => [el.getAttribute("uuid") ?? "", el]));
  for (const el of sources(root, "DataSourceManagerImpl")) {
    const id = el.getAttribute("uuid") ?? "";
    const name = el.getAttribute("name") ?? "";
    const url = text(el, "jdbc-url");
    const driver = text(el, "driver-ref");
    if (!id) continue;
    const fields = url ? fromUrl(url) : null;
    if (!fields) {
      out.skipped.push(`${name} (${driver || "?"})`);
      continue;
    }
    const mine = locals.get(id);
    const ssh = kids(mine, "ssh-properties")[0];
    const sshConfig = text(ssh, "ssh-config-id");
    const source: DataSource = {
      ...fields,
      id,
      name: name || fields.name || "",
      user: text(mine, "user-name") || fields.user || "",
      comment: text(el, "remarks"),
      readOnly: text(mine, "read-only") === "true" || text(el, "read-only") === "true",
      savePassword: kids(mine, "secret-storage").length > 0,
      ...(sshConfig ? { ssh: { enabled: text(ssh, "enabled") !== "false", config: sshConfig } } : {}),
    } as DataSource;
    out.sources.push(source);
  }
  return out;
}

/** Replaces sources with the same id, appends the others. */
export function mergeSources(current: readonly DataSource[], imported: readonly DataSource[]): DataSource[] {
  const byId = new Map(imported.map((s) => [s.id, s]));
  return [...current.map((s) => byId.get(s.id) ?? s), ...imported.filter((s) => !current.some((c) => c.id === s.id))];
}
