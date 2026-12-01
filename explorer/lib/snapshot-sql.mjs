import { readFileSync } from "node:fs"
import { constants, DatabaseSync } from "node:sqlite"

const tables = new Set(["opa_properties_public", "business_licenses", "violations", "rtt_summary"])
const maxRows = 500
const maxBytes = 4 * 1024 * 1024

function query(path, sql) {
  const db = new DatabaseSync(path, { readOnly: true, enableDoubleQuotedStringLiterals: false })
  try {
    db.exec("PRAGMA trusted_schema = OFF; PRAGMA query_only = ON; PRAGMA temp_store = MEMORY; PRAGMA hard_heap_limit = 67108864;")
    db.setAuthorizer((action, target, detail, database) => {
      if (action === constants.SQLITE_SELECT || action === constants.SQLITE_RECURSIVE) return constants.SQLITE_OK
      // For COUNT(*) with no column references, SQLite reports an empty column
      // name and can omit the database name. Only main is open.
      if (action === constants.SQLITE_READ && tables.has(target) &&
        (database === "main" || (database === null && detail === ""))) return constants.SQLITE_OK
      if (action === constants.SQLITE_FUNCTION && !["load_extension", "readfile", "writefile"].includes(detail)) {
        return constants.SQLITE_OK
      }
      return constants.SQLITE_DENY
    })
    const statement = db.prepare(sql)
    // Node's SQLite parser exposes the exact SQL consumed by the first statement.
    if (sql.slice(statement.sourceSQL.length).replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, "").trim()) throw new Error("Run one SQL statement at a time.")
    const columns = [...new Set(statement.columns().map(({ name }) => name))]
    if (!columns.length) throw new Error("Run a SELECT query that returns columns.")
    statement.setReadBigInts(true)
    const rows = []
    let bytes = Buffer.byteLength(JSON.stringify(columns))
    let truncated = false
    for (const row of statement.iterate()) {
      const data = Object.fromEntries(Object.entries(row).map(([key, value]) => {
        if (typeof value === "bigint") {
          const number = Number(value)
          return [key, Number.isSafeInteger(number) ? number : String(value)]
        }
        if (value instanceof Uint8Array) return [key, "[binary data]"]
        return [key, typeof value === "string" && value.length > 16_384 ? value.slice(0, 16_384) + "…" : value]
      }))
      bytes += Buffer.byteLength(JSON.stringify(data)) + 1
      if (rows.length >= maxRows || bytes > maxBytes) {
        truncated = true
        break
      }
      rows.push(data)
    }
    return { columns, rows, truncated }
  } finally {
    db.close()
  }
}

try {
  const { path, sql } = JSON.parse(readFileSync(0, "utf8"))
  process.stdout.write(JSON.stringify(query(path, sql)))
} catch (error) {
  process.stdout.write(JSON.stringify({ error: error instanceof Error ? error.message : "SQLite query failed." }))
}
