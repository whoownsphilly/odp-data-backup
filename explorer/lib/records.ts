import { DatabaseSync, type SQLInputValue } from "node:sqlite"
import { cartoEndpoint, maxPage, pageSize, type Dataset, type RecordRow } from "./datasets"

export type Filters = { zip: string; search: string; page: number }
export type Results = { rows: RecordRow[]; hasNext: boolean }

function buildQuery(dataset: Dataset, filters: Filters, localColumns?: Set<string>) {
  const params: SQLInputValue[] = []
  const local = Boolean(localColumns)
  function value(input: string) {
    if (!local) return `convert_from(decode('${Buffer.from(input).toString("hex")}', 'hex'), 'UTF8')`
    params.push(input)
    return "?"
  }
  const conditions = dataset.predicate ? [dataset.predicate] : []
  if (filters.zip) {
    const zip = dataset.zip
    // Let SQLite use the ZIP index before checking the three supported formats.
    if (local) conditions.push(`${zip} >= ${value(filters.zip)} AND ${zip} < ${value(filters.zip + ":")}`)
    conditions.push(`(${zip} = ${value(filters.zip)} OR ${zip} LIKE ${value(`${filters.zip}-____`)}
      OR ${zip} LIKE ${value(`${filters.zip}____`)})`)
  }
  if (filters.search) {
    const pattern = `%${filters.search.toLowerCase().replace(/[!%_]/g, "!$&")}%`
    const fields = dataset.search.filter((field) => !localColumns || localColumns.has(field))
    if (fields.length) {
      conditions.push(`(${fields.map((field) =>
        `LOWER(CAST(${field} AS TEXT)) LIKE ${value(pattern)} ESCAPE '!'`).join(" OR ")})`)
    } else {
      conditions.push("1 = 0")
    }
  }
  const fields = ["cartodb_id", ...dataset.columns.map(({ key }) => key)]
    .map((key) => localColumns && !localColumns.has(key) ? `NULL AS ${key}` : key)
  if (localColumns) {
    for (const key of ["lat", "lng", "lon", "the_geom"]) {
      if (localColumns.has(key)) fields.push(key)
    }
  } else if (dataset.archive) {
    fields.push("ST_Y(the_geom) AS lat", "ST_X(the_geom) AS lon")
  } else {
    fields.push("lat", "lon")
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""
  const sql = `SELECT ${fields.join(", ")} FROM ${dataset.table} ${where}
    ORDER BY cartodb_id DESC LIMIT ${pageSize + 1} OFFSET ${(filters.page - 1) * pageSize}`
  return { sql, params }
}

function geometryPoint(input: unknown): { lat: number; lon: number } | undefined {
  if (typeof input !== "string") return
  // CARTO stores simple point geometries as hex-encoded WKB/EWKB.
  if (!/^(?:00|01)[0-9a-f]{40,48}$/i.test(input) || input.length % 2) return
  const geometry = Buffer.from(input, "hex")
  const little = geometry[0] === 1
  const type = little ? geometry.readUInt32LE(1) : geometry.readUInt32BE(1)
  if (type !== 1 && type !== 0x20000001) return
  const offset = type === 1 ? 5 : 9
  if (geometry.length !== offset + 16) return
  if (offset === 9 && (little ? geometry.readUInt32LE(5) : geometry.readUInt32BE(5)) !== 4326) return
  return little
    ? { lon: geometry.readDoubleLE(offset), lat: geometry.readDoubleLE(offset + 8) }
    : { lon: geometry.readDoubleBE(offset), lat: geometry.readDoubleBE(offset + 8) }
}

function coordinate(value: unknown) {
  return typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : NaN
}

function normalize(rows: Record<string, unknown>[], page: number): Results {
  return {
    hasNext: rows.length > pageSize && page < maxPage,
    rows: rows.slice(0, pageSize).map(({ the_geom, lat, lon, lng, ...fields }) => {
      const point = geometryPoint(the_geom)
      const latitude = coordinate(lat ?? point?.lat)
      const longitude = coordinate(lon ?? lng ?? point?.lon)
      const row = fields as RecordRow
      if (Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 && (latitude !== 0 || longitude !== 0)) {
        row.lat = latitude
        row.lon = longitude
      }
      return row
    }),
  }
}

export async function liveRecords(dataset: Dataset, filters: Filters, signal: AbortSignal) {
  const { sql } = buildQuery(dataset, filters)
  const url = new URL(cartoEndpoint)
  url.searchParams.set("q", sql)
  const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]), cache: "no-store" })
  if (!response.ok) throw new Error(`CARTO returned HTTP ${response.status}`)
  const data = await response.json()
  if (!Array.isArray(data.rows)) throw new Error("CARTO did not return records")
  return normalize(data.rows, filters.page)
}

export function snapshotRecords(path: string, dataset: Dataset, filters: Filters) {
  const db = new DatabaseSync(path, { readOnly: true, enableDoubleQuotedStringLiterals: false })
  try {
    const columns = new Set(db.prepare(`PRAGMA table_info(${dataset.table})`).all().map((row) => String(row.name)))
    if (!columns.size) return undefined
    const { sql, params } = buildQuery(dataset, filters, columns)
    return normalize(db.prepare(sql).all(...params), filters.page)
  } finally {
    db.close()
  }
}
