/**
 * SSH configurations and deployment servers of a JetBrains IDE (PhpStorm, IntelliJ IDEA, WebStorm…):
 * `sshConfigs.xml` and `webServers.xml` (in the IDE's `options/` for the configurations visible to all
 * projects, in the project's `.idea/` for the others) and `.idea/deployment.xml` (default server, path
 * mappings, excluded paths, automatic upload). They become Tools › SSH Configurations and
 * Build, Execution, Deployment › Deployment entries, merged by id with the existing ones.
 *
 * Passwords and passphrases stay in the JetBrains IDE (its system keychain): an imported configuration
 * that needs one asks for it on first connection.
 */
import type {
  AutoUploadValid,
  DeploymentMappingValid,
  DeploymentServerValid,
  DeploymentSettingsValid,
  SshAuthValid,
  SshConfigValid,
} from "@/platform/remoteSettings";
import { DEFAULT_DEPLOYMENT_SERVER, DEFAULT_SSH_CONFIG } from "@/platform/remoteSettings";
import { parseJetBrainsSshConfigs } from "@/platform/jetbrainsSsh";

export { parseJetBrainsSshConfigs };

/** The files read, as the IDE names them. */
export const JETBRAINS_REMOTE_FILES = ["sshConfigs.xml", "webServers.xml", "deployment.xml"] as const;
export type JetBrainsRemoteFiles = Partial<Record<(typeof JETBRAINS_REMOTE_FILES)[number], string>>;

export interface JetBrainsRemoteImport {
  ssh: SshConfigValid[];
  servers: DeploymentServerValid[];
  /** From `deployment.xml`, when present. */
  defaultServer?: string;
  autoUpload?: AutoUploadValid;
  /** Servers whose type OpenIDEA has no counterpart for (their name and JetBrains type). */
  skipped: string[];
  /** Files that are not valid XML. */
  invalid: string[];
}

/** JetBrains leaves `accessType` out for its default, FTP. */
const KINDS: Record<string, DeploymentServerValid["kind"]> = {
  "": "ftp",
  FTP: "ftp",
  FTPS: "ftps",
  SFTP: "sftp",
  MOUNT: "local",
  LOCAL: "local",
};
const AUTO_UPLOAD: Record<string, AutoUploadValid> = {
  ALWAYS: "always",
  ON_EXPLICIT_SAVE: "onExplicitSave",
  NEVER: "never",
};

function parse(xml: string | undefined): Element | null | undefined {
  if (xml === undefined) return undefined;
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  return doc.querySelector("parsererror") ? null : doc.documentElement;
}

const children = (el: Element | null | undefined, tag: string) =>
  el ? Array.from(el.children).filter((c) => c.tagName === tag) : [];
const child = (el: Element | null | undefined, tag: string) => children(el, tag)[0];
const component = (root: Element | null | undefined, name: string) =>
  children(root, "component").find((c) => c.getAttribute("name") === name);
/** An `<option name=… value=…>` child, which JetBrains also uses for some attributes. */
const option = (el: Element | undefined, name: string) =>
  children(el, "option")
    .find((o) => o.getAttribute("name") === name)
    ?.getAttribute("value") ?? undefined;
const attr = (el: Element | undefined, name: string) => el?.getAttribute(name) ?? option(el, name) ?? "";

function port(raw: string): number | null {
  const n = Number(raw);
  return raw && Number.isInteger(n) && n > 0 && n < 65536 ? n : null;
}

/** `$USER_HOME$` is the home directory, which OpenIDEA writes `~`; `$PROJECT_DIR$` is the project root. */
function path(raw: string, project = ""): string {
  return raw
    .replace(/^\$USER_HOME\$/, "~")
    .replace(/^\$PROJECT_DIR\$\/?/, project)
    .replace(/\\/g, "/");
}

/** `user@host:port …` as JetBrains writes it in `sshConfig` next to the id it refers to. */
function sshFromLabel(id: string, label: string): SshConfigValid | undefined {
  const m = /^(?:([^@\s]+)@)?([^:\s]+)(?::(\d+))?/.exec(label.trim());
  if (!m) return undefined;
  const p = port(m[3] ?? "");
  const auth: SshAuthValid = /\bkey\b/i.test(label) ? "keyPair" : "password";
  return {
    ...DEFAULT_SSH_CONFIG,
    id,
    host: m[2] ?? "",
    user: m[1] ?? "",
    port: p === 22 ? null : p,
    auth,
    saveSecret: true,
  };
}

export function parseJetBrainsWebServers(
  xml: string | undefined,
  known: readonly SshConfigValid[] = [],
): { servers: DeploymentServerValid[]; ssh: SshConfigValid[]; skipped: string[] } | null {
  const root = parse(xml);
  if (root === null) return null;
  const out = { servers: [] as DeploymentServerValid[], ssh: [] as SshConfigValid[], skipped: [] as string[] };
  const list = children(component(root, "WebServers"), "option").find((o) => o.getAttribute("name") === "servers");
  for (const el of children(list, "webServer")) {
    const id = el.getAttribute("id") ?? "";
    const name = el.getAttribute("name") ?? "";
    const transfer = child(el, "fileTransfer");
    if (!id || !transfer) continue;
    const access = transfer.getAttribute("accessType") ?? "";
    const kind = KINDS[access];
    if (!kind) {
      out.skipped.push(`${name} (${access})`);
      continue;
    }
    const advanced = child(child(transfer, "advancedOptions"), "advancedOptions");
    const server: DeploymentServerValid = {
      ...DEFAULT_DEPLOYMENT_SERVER,
      kind,
      id,
      name,
      rootPath: path(attr(transfer, "rootFolder")),
      webUrl: el.getAttribute("url") ?? "",
      mappings: [],
    };
    if (kind === "sftp") {
      const sshId = transfer.getAttribute("sshConfigId") ?? "";
      server.sshConfig = sshId;
      // A configuration the server refers to but that no sshConfigs.xml declares: rebuilt from its label.
      if (sshId && !known.some((c) => c.id === sshId) && !out.ssh.some((c) => c.id === sshId)) {
        const rebuilt = sshFromLabel(sshId, transfer.getAttribute("sshConfig") ?? "");
        if (rebuilt) out.ssh.push(rebuilt);
      }
    } else if (kind !== "local") {
      server.ftp = {
        host: attr(transfer, "host"),
        port: port(attr(transfer, "port")),
        user: attr(transfer, "username") || attr(transfer, "userName"),
        passive: (advanced?.getAttribute("passiveMode") ?? "true") !== "false",
      };
    }
    out.servers.push(server);
  }
  return out;
}

export function parseJetBrainsDeployment(xml: string | undefined): {
  defaultServer: string;
  autoUpload?: AutoUploadValid;
  paths: Map<string, Pick<DeploymentServerValid, "mappings" | "excludedPaths">>;
} | null {
  const root = parse(xml);
  if (root === null) return null;
  const config = component(root, "PublishConfigData");
  const paths = new Map<string, Pick<DeploymentServerValid, "mappings" | "excludedPaths">>();
  for (const p of children(child(config, "serverData"), "paths")) {
    const data = child(p, "serverdata");
    const mappings: DeploymentMappingValid[] = children(child(data, "mappings"), "mapping").map((m) => ({
      local: path(m.getAttribute("local") ?? ""),
      deployment: m.getAttribute("deploy") ?? "",
      web: m.getAttribute("web") ?? "",
    }));
    const excludedPaths = children(child(data, "excludedPaths"), "excludedPath")
      .filter((e) => e.getAttribute("local") !== "true")
      .map((e) => (e.getAttribute("path") ?? "").replace(/^\/+/, ""))
      .filter(Boolean);
    paths.set(p.getAttribute("name") ?? "", { mappings, excludedPaths });
  }
  const auto =
    option(config, "myAutoUpload") ?? (config?.getAttribute("autoUpload") === "Always" ? "ALWAYS" : undefined);
  return {
    defaultServer: config?.getAttribute("serverName") ?? "",
    autoUpload: auto ? AUTO_UPLOAD[auto] : undefined,
    paths,
  };
}

/** Everything the three files say, servers carrying their path mappings. */
export function readJetBrainsRemote(
  files: JetBrainsRemoteFiles,
  known: readonly SshConfigValid[] = [],
): JetBrainsRemoteImport {
  const out: JetBrainsRemoteImport = { ssh: [], servers: [], skipped: [], invalid: [] };
  const ssh = parseJetBrainsSshConfigs(files["sshConfigs.xml"]);
  if (ssh === null) out.invalid.push("sshConfigs.xml");
  else out.ssh.push(...ssh);
  const web = parseJetBrainsWebServers(files["webServers.xml"], [...known, ...out.ssh]);
  if (web === null) out.invalid.push("webServers.xml");
  else {
    out.ssh.push(...web.ssh);
    out.servers.push(...web.servers);
    out.skipped.push(...web.skipped);
  }
  const deployment = parseJetBrainsDeployment(files["deployment.xml"]);
  if (deployment === null) out.invalid.push("deployment.xml");
  else if (files["deployment.xml"] !== undefined) {
    // deployment.xml names servers, webServers.xml gives their ids.
    out.servers = out.servers.map((s) => {
      const p = deployment.paths.get(s.name);
      return p ? { ...s, mappings: p.mappings, excludedPaths: p.excludedPaths } : s;
    });
    const fallback = out.servers.find((s) => s.name === deployment.defaultServer)?.id;
    if (fallback) out.defaultServer = fallback;
    out.autoUpload = deployment.autoUpload;
  }
  // OpenIDEA's editor shows one empty mapping row for a server without any.
  out.servers = out.servers.map((s) =>
    s.mappings.length ? s : { ...s, mappings: [{ local: "", deployment: "", web: "" }] },
  );
  return out;
}

/** Replaces entries with the same id, appends the others. */
export function mergeById<T extends { id: string }>(current: readonly T[], imported: readonly T[]): T[] {
  const byId = new Map(imported.map((x) => [x.id, x]));
  const kept = current.map((x) => byId.get(x.id) ?? x);
  return [...kept, ...imported.filter((x) => !current.some((c) => c.id === x.id))];
}

/** The settings writes of an import: `ssh.configs` and `deployment`, merged with the current values. */
export function planJetBrainsRemote(
  found: JetBrainsRemoteImport,
  current: { ssh: readonly SshConfigValid[]; deployment: DeploymentSettingsValid },
): [key: string, value: unknown][] {
  const writes: [string, unknown][] = [];
  if (found.ssh.length) writes.push(["ssh.configs", mergeById(current.ssh, found.ssh)]);
  if (found.servers.length || found.defaultServer || found.autoUpload) {
    const deployment: DeploymentSettingsValid = {
      ...current.deployment,
      servers: mergeById(current.deployment.servers, found.servers),
      defaultServer: found.defaultServer || current.deployment.defaultServer,
      autoUpload: found.autoUpload ?? current.deployment.autoUpload,
    };
    writes.push(["deployment", deployment]);
  }
  return writes;
}
