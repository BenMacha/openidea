import { describe, expect, it } from "vitest";
import { DEFAULT_DEPLOYMENT } from "@/platform/remoteSettings";
import {
  mergeById,
  parseJetBrainsDeployment,
  parseJetBrainsSshConfigs,
  parseJetBrainsWebServers,
  planJetBrainsRemote,
  readJetBrainsRemote,
} from "../jetbrainsRemote";

// As PhpStorm 2026.2 writes them (`.idea/` of a project; `options/` has the same shape under <application>).
const SSH = `<?xml version="1.0" encoding="UTF-8"?>
<project version="4">
  <component name="SshConfigs">
    <configs>
      <sshConfig authType="PASSWORD" host="web.example.test" id="a1" port="22" customName="Production" nameFormat="CUSTOM" username="deploy" useOpenSSHConfig="true">
        <option name="customName" value="Production" />
      </sshConfig>
      <sshConfig authType="KEY_PAIR" host="10.0.0.5" id="b2" port="2222" nameFormat="DESCRIPTIVE" username="root" keyPath="$USER_HOME$/.ssh/id_ed25519" />
      <sshConfig authType="OPEN_SSH" host="bastion" id="c3" port="22" nameFormat="DESCRIPTIVE" username="" />
    </configs>
  </component>
</project>`;

const SERVERS = `<?xml version="1.0" encoding="UTF-8"?>
<project version="4">
  <component name="WebServers">
    <option name="servers">
      <webServer id="s1" name="prod" url="https://www.example.test">
        <fileTransfer rootFolder="/var/www/site" accessType="SFTP" host="web.example.test" port="22" sshConfigId="a1" sshConfig="deploy@web.example.test:22 password">
          <advancedOptions>
            <advancedOptions dataProtectionLevel="Private" keepAliveTimeout="0" passiveMode="true" shareSSLContext="true" />
          </advancedOptions>
        </fileTransfer>
      </webServer>
      <webServer id="s2" name="ovh ftp">
        <fileTransfer host="ftp.example.test" port="2121" username="site">
          <advancedOptions>
            <advancedOptions dataProtectionLevel="Private" keepAliveTimeout="0" passiveMode="false" shareSSLContext="true" />
          </advancedOptions>
        </fileTransfer>
      </webServer>
      <webServer id="s3" name="staging">
        <fileTransfer accessType="SFTP" host="stage.example.test" port="22" sshConfigId="zz" sshConfig="www@stage.example.test:2200 key" />
      </webServer>
      <webServer id="s4" name="webdav">
        <fileTransfer accessType="WEBDAV" host="dav.example.test" />
      </webServer>
    </option>
  </component>
</project>`;

const DEPLOYMENT = `<?xml version="1.0" encoding="UTF-8"?>
<project version="4">
  <component name="PublishConfigData" serverName="prod" remoteFilesAllowedToDisappearOnAutoupload="false">
    <serverData>
      <paths name="prod">
        <serverdata>
          <mappings>
            <mapping deploy="/" local="$PROJECT_DIR$/public" web="/" />
          </mappings>
          <excludedPaths>
            <excludedPath path="/cache" />
            <excludedPath local="true" path="$PROJECT_DIR$/vendor" />
          </excludedPaths>
        </serverdata>
      </paths>
    </serverData>
    <option name="myAutoUpload" value="ON_EXPLICIT_SAVE" />
  </component>
</project>`;

describe("JetBrains SSH configurations", () => {
  it("reads name, host, port, user and authentication; never a secret", () => {
    const configs = parseJetBrainsSshConfigs(SSH)!;
    expect(configs).toEqual([
      {
        id: "a1",
        name: "Production",
        host: "web.example.test",
        port: null,
        user: "deploy",
        auth: "password",
        keyFile: "",
        saveSecret: true,
      },
      {
        id: "b2",
        name: "",
        host: "10.0.0.5",
        port: 2222,
        user: "root",
        auth: "keyPair",
        keyFile: "~/.ssh/id_ed25519",
        saveSecret: true,
      },
      { id: "c3", name: "", host: "bastion", port: null, user: "", auth: "openSsh", keyFile: "", saveSecret: false },
    ]);
  });

  it("returns null for a file that is not XML, nothing for a missing one", () => {
    expect(parseJetBrainsSshConfigs("<project><component")).toBeNull();
    expect(parseJetBrainsSshConfigs(undefined)).toEqual([]);
  });
});

describe("JetBrains deployment servers", () => {
  it("maps SFTP and FTP (the default type), skips types OpenIDEA does not have", () => {
    const { servers, skipped } = parseJetBrainsWebServers(SERVERS, parseJetBrainsSshConfigs(SSH)!)!;
    expect(servers.map((s) => [s.id, s.kind, s.sshConfig])).toEqual([
      ["s1", "sftp", "a1"],
      ["s2", "ftp", ""],
      ["s3", "sftp", "zz"],
    ]);
    expect(servers[0]).toMatchObject({ name: "prod", rootPath: "/var/www/site", webUrl: "https://www.example.test" });
    expect(servers[1]?.ftp).toEqual({ host: "ftp.example.test", port: 2121, user: "site", passive: false });
    expect(skipped).toEqual(["webdav (WEBDAV)"]);
  });

  it("rebuilds an SSH configuration a server refers to that no file declares", () => {
    const { ssh } = parseJetBrainsWebServers(SERVERS, parseJetBrainsSshConfigs(SSH)!)!;
    expect(ssh).toEqual([
      {
        id: "zz",
        name: "",
        host: "stage.example.test",
        port: 2200,
        user: "www",
        auth: "keyPair",
        keyFile: "",
        saveSecret: true,
      },
    ]);
  });

  it("reads the default server, path mappings, remote exclusions and automatic upload", () => {
    const d = parseJetBrainsDeployment(DEPLOYMENT)!;
    expect(d.defaultServer).toBe("prod");
    expect(d.autoUpload).toBe("onExplicitSave");
    expect(d.paths.get("prod")).toEqual({
      mappings: [{ local: "public", deployment: "/", web: "/" }],
      excludedPaths: ["cache"],
    });
  });

  it("gives each server its mappings and turns the default server's name into its id", () => {
    const found = readJetBrainsRemote({
      "sshConfigs.xml": SSH,
      "webServers.xml": SERVERS,
      "deployment.xml": DEPLOYMENT,
    });
    expect(found.defaultServer).toBe("s1");
    expect(found.servers[0]?.mappings).toEqual([{ local: "public", deployment: "/", web: "/" }]);
    // A server without mappings keeps the editor's empty row.
    expect(found.servers[1]?.mappings).toEqual([{ local: "", deployment: "", web: "" }]);
    expect(found.ssh.map((c) => c.id)).toEqual(["a1", "b2", "c3", "zz"]);
    expect(found.invalid).toEqual([]);
  });
});

describe("planning the import", () => {
  it("replaces entries with the same id and keeps the others", () => {
    expect(
      mergeById(
        [
          { id: "a", v: 1 },
          { id: "b", v: 1 },
        ],
        [
          { id: "b", v: 2 },
          { id: "c", v: 2 },
        ],
      ),
    ).toEqual([
      { id: "a", v: 1 },
      { id: "b", v: 2 },
      { id: "c", v: 2 },
    ]);
  });

  it("writes ssh.configs and deployment, keeping the current options", () => {
    const found = readJetBrainsRemote({
      "sshConfigs.xml": SSH,
      "webServers.xml": SERVERS,
      "deployment.xml": DEPLOYMENT,
    });
    const current = { ssh: [], deployment: { ...DEFAULT_DEPLOYMENT, deleteRemote: true, exclude: [".git"] } };
    const writes = Object.fromEntries(planJetBrainsRemote(found, current));
    expect((writes["ssh.configs"] as unknown[]).length).toBe(4);
    expect(writes.deployment).toMatchObject({
      defaultServer: "s1",
      autoUpload: "onExplicitSave",
      deleteRemote: true,
      exclude: [".git"],
    });
  });

  it("writes nothing when the project has none of the files", () => {
    expect(planJetBrainsRemote(readJetBrainsRemote({}), { ssh: [], deployment: DEFAULT_DEPLOYMENT })).toEqual([]);
  });
});
