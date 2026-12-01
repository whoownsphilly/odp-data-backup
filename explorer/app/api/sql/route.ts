import { tagPattern } from "@/lib/datasets"
import { runArchiveSql } from "@/lib/run-sql"

export const runtime = "nodejs"
const maxBody = 64 * 1024

export async function POST(request: Request) {
  const reader = request.body?.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  let body
  try {
    if (reader) {
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
        length += chunk.value.length
        if (length > maxBody) {
          await reader.cancel()
          return Response.json({ error: "SQL query is too long." }, { status: 413 })
        }
        chunks.push(chunk.value)
      }
    }
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"))
  } catch {
    return Response.json({ error: "Enter a SQL query and select a backup." }, { status: 400 })
  }
  if (typeof body?.source !== "string" || !tagPattern.test(body.source) ||
    typeof body.sql !== "string" || !body.sql.trim() || body.sql.length > 8_000 || body.sql.includes("\0")) {
    return Response.json({ error: "Enter a SQL query of up to 8,000 characters and select a backup." }, { status: 400 })
  }
  try {
    return await runArchiveSql(body.source, body.sql.trim(), request.signal)
  } catch (error) {
    console.error("Failed to open backup for SQL", error)
    return Response.json({ error: "The backup could not be opened." }, { status: 502 })
  }
}
