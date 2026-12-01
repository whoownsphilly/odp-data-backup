import { spawn } from "node:child_process"
import { join } from "node:path"
import type { RecordRow } from "./datasets"
import { getSnapshot } from "./snapshots"

type SqlResult = { rows: RecordRow[]; columns: string[]; truncated: boolean }
let activeQueries = 0

function querySnapshot(path: string, sql: string, signal: AbortSignal): Promise<SqlResult | { error: string }> {
  return new Promise((resolve, reject) => {
    // Run the SQLite engine in a separate process so a slow query can be interrupted.
    const script = join(process.cwd(), "lib", "snapshot-sql.mjs")
    const child = spawn(process.execPath, [script], {
      signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
      killSignal: "SIGKILL",
      stdio: ["pipe", "pipe", "ignore"],
    })
    const chunks: Buffer[] = []
    let size = 0
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length
      if (size > 5 * 1024 * 1024) child.kill("SIGKILL")
      else chunks.push(chunk)
    })
    let failure: Error | undefined
    child.on("error", (error) => { failure = error })
    child.stdin.on("error", (error) => { failure ??= error })
    child.on("close", (code) => {
      if (failure || code !== 0) {
        reject(failure || new Error(`SQLite process exited with code ${code}`))
        return
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")))
      } catch (error) {
        reject(error)
      }
    })
    child.stdin.end(JSON.stringify({ path, sql }))
  })
}

export async function runArchiveSql(source: string, sql: string, signal: AbortSignal) {
  const snapshot = await getSnapshot(source)
  if (snapshot.state === "missing") return Response.json({ error: "This backup release is unavailable." }, { status: 404 })
  if (snapshot.state === "failed") {
    return Response.json({ error: "The backup could not be downloaded. Try again in a moment." }, { status: 502 })
  }
  if (snapshot.state !== "ready") {
    return Response.json({ state: snapshot.state }, { status: 202, headers: { "Retry-After": "3" } })
  }
  if (activeQueries >= 2) {
    return Response.json({ error: "The SQL server is busy. Try again in a moment." }, { status: 503 })
  }
  activeQueries++
  try {
    const result = await querySnapshot(snapshot.path, sql, signal)
    return Response.json(result, { status: "error" in result ? 400 : 200 })
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return Response.json({ error: "The SQL query was interrupted or exceeded 12 seconds." }, { status: 504 })
    }
    console.error("Snapshot SQL failed", error)
    return Response.json({ error: "The backup query could not be completed." }, { status: 502 })
  } finally {
    activeQueries--
  }
}
