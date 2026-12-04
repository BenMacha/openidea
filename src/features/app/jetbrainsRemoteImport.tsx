/**
 * Imports the SSH configurations and deployment servers of a JetBrains IDE: those of its settings folder
 * with Import Settings from JetBrains IDE…, those of the open project's `.idea/` with
 * Import SSH and Deployment from JetBrains Project…. SSH configurations go to the global layer (Tools ›
 * SSH Configurations is global), deployment to the project layer (Deployment defaults to the project).
 */
import { Fragment } from "react";
import { executeAction } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { sshLabel, validateDeployment, validateSshConfigs } from "@/platform/remoteSettings";
import { notifications } from "@/workbench/contributions";
import { ask } from "@/workbench/messages";
import styles from "./app.module.css";
import {
  JETBRAINS_REMOTE_FILES,
  planJetBrainsRemote,
  readJetBrainsRemote,
  type JetBrainsRemoteFiles,
  type JetBrainsRemoteImport,
} from "./jetbrainsRemote";
import { parseJetBrainsPhp, planJetBrainsPhp } from "./jetbrainsPhp";

export interface RemoteRows {
  writes: [key: string, value: unknown][];
  rows: { label: string; value: string }[];
  skipped: string[];
  invalid: string[];
}

/** The remote files of `dir` that exist; a missing or unreadable one is left out. */
export async function readRemoteFiles(
  dir: string,
  names: readonly string[] = JETBRAINS_REMOTE_FILES,
): Promise<JetBrainsRemoteFiles> {
  const files: JetBrainsRemoteFiles = {};
  const base = dir.replace(/[\\/]+$/, "");
  await Promise.all(
    names.map(async (name) => {
      try {
        files[name as keyof JetBrainsRemoteFiles] = await call(commands.fsReadText(`${base}/${name}`));
      } catch {
        /* not there */
      }
    }),
  );
  return files;
}

/** What `found` adds, as confirmation rows. */
export function remoteRows(found: JetBrainsRemoteImport): Omit<RemoteRows, "writes"> {
  const rows: RemoteRows["rows"] = [];
  if (found.ssh.length)
    rows.push({ label: tx("SSH configurations"), value: found.ssh.map((c) => c.name || sshLabel(c)).join(", ") });
  if (found.servers.length)
    rows.push({
      label: tx("Deployment servers"),
      value: found.servers.map((s) => `${s.name} (${s.kind.toUpperCase()})`).join(", "),
    });
  const skipped = [...found.skipped];
  if (found.ssh.some((c) => c.auth !== "openSsh") || found.servers.some((s) => s.kind === "ftp" || s.kind === "ftps"))
    skipped.push(tx("Passwords and passphrases (asked on first connection)"));
  return { rows, skipped, invalid: found.invalid };
}

/** The SSH configurations and servers of an IDE settings folder (`options/`), for the global layer. */
export async function planIdeRemote(settingsDir: string, global: unknown): Promise<RemoteRows> {
  const files = await readRemoteFiles(`${settingsDir.replace(/[\\/]+$/, "")}/options`, [
    "sshConfigs.xml",
    "webServers.xml",
  ]);
  const g = (global ?? {}) as { ssh?: { configs?: unknown }; deployment?: unknown };
  const current = { ssh: validateSshConfigs(g.ssh?.configs), deployment: validateDeployment(g.deployment) };
  const found = readJetBrainsRemote(files, current.ssh);
  return { writes: planJetBrainsRemote(found, current), ...remoteRows(found) };
}

function Summary({ rows, skipped }: Pick<RemoteRows, "rows" | "skipped">) {
  return (
    <div className={styles.importSummary}>
      <div>{tx("These settings will be imported:")}</div>
      <dl className={styles.importList}>
        {rows.map((row) => (
          <Fragment key={row.label}>
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
          </Fragment>
        ))}
      </dl>
      {skipped.length > 0 && (
        <div>
          {tx("Not imported:")} {skipped.join(", ")}
        </div>
      )}
    </div>
  );
}

/**
 * Reads the open project's `.idea/` SSH configurations, servers, deployment and PHP settings, asks, writes
 * them, then goes on with its data sources (Import Data Sources from JetBrains Project…).
 */
export async function importJetBrainsProject() {
  const { project, settings } = useProject.getState();
  if (!project) return;
  const idea = `${project.root.replace(/[\\/]+$/, "")}/.idea`;
  const [files, phpXml] = await Promise.all([readRemoteFiles(idea), readRemoteFiles(idea, ["php.xml"])]);
  const global = await commands.settingsGetGlobal().catch(() => ({}));
  const g = global as { ssh?: { configs?: unknown } };
  const current = {
    ssh: validateSshConfigs(g.ssh?.configs),
    deployment: validateDeployment((settings as { deployment?: unknown } | null)?.deployment),
  };
  const found = readJetBrainsRemote(files, current.ssh);
  const { rows, skipped, invalid } = remoteRows(found);
  const php = parseJetBrainsPhp((phpXml as Record<string, string | undefined>)["php.xml"]);
  if (php === null) invalid.push("php.xml");
  if (php?.languageLevel) rows.push({ label: tx("PHP language level"), value: php.languageLevel });
  if (php?.includePaths.length) rows.push({ label: tx("PHP include paths"), value: php.includePaths.join(", ") });
  if (php?.phpstanConfig) rows.push({ label: tx("PHPStan configuration file"), value: php.phpstanConfig });
  if (!rows.length) {
    const names = invalid.join(", ");
    notifications().notify({
      level: "warning",
      title: "No SSH configurations, deployment servers or PHP settings were found in this project's .idea folder",
      body: invalid.length ? tx`Invalid files: ${names}` : undefined,
      key: "app.projectImport",
    });
    void executeAction("db.importJetBrains");
    return;
  }
  const { button } = await ask({
    title: tx("Import Project Settings from JetBrains"),
    body: <Summary rows={rows} skipped={[...skipped, ...invalid]} />,
    buttons: [{ id: "import", label: tx("Import"), primary: true }],
    width: 520,
  });
  if (button !== "import") return;
  let next = settings;
  const writes = [...planJetBrainsRemote(found, current), ...(php ? planJetBrainsPhp(php) : [])];
  for (const [key, value] of writes)
    // oxlint-disable-next-line no-await-in-loop -- each write returns the settings stored once at the end
    next = await call(commands.settingsSet(key === "ssh.configs" ? "global" : "project", key, JSON.stringify(value)));
  useProject.setState({ settings: next });
  notifications().notify({
    level: "info",
    title: "Project settings imported",
    body: rows.map((r) => `${r.label}: ${r.value}`).join("\n"),
    key: "app.projectImport",
  });
  void executeAction("db.importJetBrains");
}
