/** Import Data Sources from JetBrains Project…: reads the open project's `.idea/dataSources*.xml`, asks, saves. */
import { tx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { parseJetBrainsSshConfigs } from "@/platform/jetbrainsSsh";
import { useProject } from "@/platform/project";
import { sshLabel, validateSshConfigs } from "@/platform/remoteSettings";
import { notifications } from "@/workbench/contributions";
import { ask } from "@/workbench/messages";
import styles from "./Database.module.css";
import { mergeSources, readJetBrainsDataSources } from "./jetbrainsImport";
import { loadSources, useDatabase } from "./store";

async function readText(path: string): Promise<string | undefined> {
  try {
    return await call(commands.fsReadText(path));
  } catch {
    return undefined;
  }
}

export async function importJetBrainsDataSources() {
  const root = useProject.getState().project?.root;
  if (!root) return;
  const idea = `${root.replace(/[\\/]+$/, "")}/.idea`;
  const [shared, local] = await Promise.all([
    readText(`${idea}/dataSources.xml`),
    readText(`${idea}/dataSources.local.xml`),
  ]);
  const found = readJetBrainsDataSources(shared, local);
  if (!found.sources.length) {
    const files = [...found.skipped, ...found.invalid].join(", ");
    notifications().notify({
      level: "warning",
      title: "No data sources OpenIDEA can import were found in this project's .idea folder",
      body: files || undefined,
      key: "db.jetbrainsImport",
    });
    return;
  }
  // The SSH configurations the tunnels use, when Tools › SSH Configurations does not have them yet.
  const known = validateSshConfigs(
    ((await commands.settingsGetGlobal().catch(() => ({}))) as { ssh?: { configs?: unknown } }).ssh?.configs,
  );
  const used = new Set(found.sources.flatMap((s) => (s.ssh?.config ? [s.ssh.config] : [])));
  const missing = [...used].filter((id) => !known.some((c) => c.id === id));
  const projectSsh = missing.length ? (parseJetBrainsSshConfigs(await readText(`${idea}/sshConfigs.xml`)) ?? []) : [];
  const tunnels = projectSsh.filter((c) => missing.includes(c.id));
  const left = [...found.skipped, ...found.invalid];
  const { button } = await ask({
    title: tx("Import Data Sources from JetBrains Project"),
    body: (
      <div className={styles.importSummary}>
        <div>{tx("These data sources will be imported:")}</div>
        <ul className={styles.importList}>
          {found.sources.map((s) => (
            <li key={s.id}>{s.name}</li>
          ))}
        </ul>
        {tunnels.length > 0 && (
          <div>
            {tx("SSH configurations for the tunnels:")} {tunnels.map((c) => c.name || sshLabel(c)).join(", ")}
          </div>
        )}
        {left.length > 0 && (
          <div>
            {tx("Not imported:")} {left.join(", ")}
          </div>
        )}
        <div>{tx("Passwords stay in the JetBrains IDE; each is asked on first connection.")}</div>
      </div>
    ),
    buttons: [{ id: "import", label: tx("Import"), primary: true }],
    width: 520,
  });
  if (button !== "import") return;
  if (tunnels.length) {
    const settings = await call(commands.settingsSet("global", "ssh.configs", JSON.stringify([...known, ...tunnels])));
    useProject.setState({ settings });
  }
  if (!useDatabase.getState().loaded) await loadSources();
  await call(commands.dbSaveSources(mergeSources(useDatabase.getState().sources, found.sources)));
  await loadSources();
  notifications().notify({
    level: "info",
    title: "Data sources imported",
    body: found.sources.map((s) => s.name).join(", "),
    key: "db.jetbrainsImport",
  });
}
