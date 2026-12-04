import { describe, expect, it } from "vitest";
import { mergeSources, readJetBrainsDataSources } from "./jetbrainsImport";

// As PhpStorm 2026.2 writes them in `.idea/`.
const SHARED = `<?xml version="1.0" encoding="UTF-8"?>
<project version="4">
  <component name="DataSourceManagerImpl" format="xml" multifile-model="true">
    <data-source source="LOCAL" name="app@localhost" uuid="u-mysql">
      <driver-ref>mysql.8</driver-ref>
      <synchronize>true</synchronize>
      <jdbc-driver>com.mysql.cj.jdbc.Driver</jdbc-driver>
      <jdbc-url>jdbc:mysql://localhost:3307/app?password=secret</jdbc-url>
      <working-dir>$ProjectFileDir$</working-dir>
    </data-source>
    <data-source source="LOCAL" name="reporting" uuid="u-pg">
      <driver-ref>postgresql</driver-ref>
      <jdbc-url>jdbc:postgresql://db.example.test:5432/reporting</jdbc-url>
      <remarks>Read replica</remarks>
    </data-source>
    <data-source source="LOCAL" name="cache" uuid="u-sqlite">
      <driver-ref>sqlite.xerial</driver-ref>
      <jdbc-url>jdbc:sqlite:$PROJECT_DIR$/var/data.db</jdbc-url>
    </data-source>
    <data-source source="LOCAL" name="erp" uuid="u-mssql">
      <driver-ref>sqlserver.ms</driver-ref>
      <jdbc-url>jdbc:sqlserver://sql.example.test:1433;databaseName=ERP;encrypt=true</jdbc-url>
    </data-source>
    <data-source source="LOCAL" name="warehouse" uuid="u-bq">
      <driver-ref>bigquery</driver-ref>
      <jdbc-url>jdbc:bigquery://https://www.googleapis.com/bigquery/v2:443;ProjectId=p</jdbc-url>
    </data-source>
  </component>
</project>`;

const LOCAL = `<?xml version="1.0" encoding="UTF-8"?>
<project version="4">
  <component name="dataSourceStorageLocal" created-in="PS-262">
    <data-source name="app@localhost" uuid="u-mysql">
      <secret-storage>master_key</secret-storage>
      <user-name>root</user-name>
    </data-source>
    <data-source name="reporting" uuid="u-pg">
      <user-name>analyst</user-name>
      <read-only>true</read-only>
      <ssh-properties>
        <enabled>true</enabled>
        <ssh-config-id>ssh-1</ssh-config-id>
      </ssh-properties>
    </data-source>
  </component>
</project>`;

describe("JetBrains data sources", () => {
  const found = readJetBrainsDataSources(SHARED, LOCAL);
  const byId = Object.fromEntries(found.sources.map((s) => [s.id, s]));

  it("reads MySQL, PostgreSQL, SQLite and SQL Server; skips drivers OpenIDEA does not have", () => {
    expect(found.sources.map((s) => [s.id, s.driver])).toEqual([
      ["u-mysql", "mysql"],
      ["u-pg", "postgres"],
      ["u-sqlite", "sqlite"],
      ["u-mssql", "sqlServer"],
    ]);
    expect(found.skipped).toEqual(["warehouse (bigquery)"]);
    expect(found.invalid).toEqual([]);
  });

  it("takes the user, saved password and read-only flag from the local file, never a password", () => {
    expect(byId["u-mysql"]).toMatchObject({
      name: "app@localhost",
      host: "localhost",
      port: 3307,
      database: "app",
      user: "root",
      savePassword: true,
    });
    expect(JSON.stringify(found.sources)).not.toContain("secret");
    expect(byId["u-pg"]).toMatchObject({
      user: "analyst",
      readOnly: true,
      comment: "Read replica",
      ssh: { enabled: true, config: "ssh-1" },
    });
  });

  it("makes a project file relative and reads SQL Server's own URL form", () => {
    expect(byId["u-sqlite"]?.file).toBe("var/data.db");
    expect(byId["u-mssql"]).toMatchObject({ host: "sql.example.test", port: 1433, database: "ERP" });
  });

  it("works without the local file and reports a file that is not XML", () => {
    expect(readJetBrainsDataSources(SHARED).sources).toHaveLength(4);
    expect(readJetBrainsDataSources("<project", undefined).invalid).toEqual(["dataSources.xml"]);
  });

  it("replaces sources with the same id and keeps the others", () => {
    const merged = mergeSources(
      [
        { id: "keep", name: "mine" },
        { id: "u-pg", name: "old" },
      ],
      found.sources,
    );
    expect(merged.map((s) => s.id)).toEqual(["keep", "u-pg", "u-mysql", "u-sqlite", "u-mssql"]);
    expect(merged[1]?.name).toBe("reporting");
  });
});
