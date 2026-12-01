import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import test from "node:test"
import { fileURLToPath } from "node:url"

test("snapshot SQL supports table counts and joins with read-only access", () => {
  const dir = mkdtempSync(join(tmpdir(), "odp-sql-test-"))
  try {
    const path = join(dir, "snapshot.db")
    const db = new DatabaseSync(path)
    db.exec(`
      CREATE TABLE opa_properties_public (parcel_number TEXT, location TEXT);
      INSERT INTO opa_properties_public VALUES ('123', '123 Test St');
      CREATE TABLE business_licenses (opa_account_num TEXT, licensestatus TEXT);
      INSERT INTO business_licenses VALUES ('123', 'Active');
      CREATE TABLE internal (data TEXT);
    `)
    db.close()
    const runner = fileURLToPath(new URL("../lib/snapshot-sql.mjs", import.meta.url))
    function run(sql) {
      const result = spawnSync(process.execPath, [runner], {
        input: JSON.stringify({ path, sql }),
        encoding: "utf8",
        timeout: 5_000,
      })
      assert.equal(result.status, 0, result.stderr)
      return JSON.parse(result.stdout)
    }
    assert.deepEqual(run("SELECT COUNT(*) AS total FROM opa_properties_public").rows, [{ total: 1 }])
    assert.deepEqual(run(`
      SELECT p.location, l.licensestatus FROM opa_properties_public p
      JOIN business_licenses l ON l.opa_account_num = p.parcel_number
    `.trim()).rows, [{ location: "123 Test St", licensestatus: "Active" }])
    assert.ok(run("SELECT COUNT(*) FROM internal").error)
    assert.ok(run("CREATE TABLE example (id INTEGER)").error)
    assert.ok(run("SELECT 1; SELECT 2").error)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
