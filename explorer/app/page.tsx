"use client"

import dynamic from "next/dynamic"
import { useEffect, useState, type FormEvent } from "react"
import {
  cartoEndpoint, datasets, maxPage, pageSize, releaseBase, tagPattern,
  type Column, type RecordRow, type Snapshot,
} from "@/lib/datasets"

const RecordMap = dynamic(() => import("@/components/record-map"), { ssr: false })
type View = {
  dataset: string; source: string; zip: string; q: string; page: number
  mode: "map" | "table"; workspace: "browse" | "sql"
}
const initialView: View = { dataset: "properties", source: "live", zip: "", q: "", page: 1, mode: "map", workspace: "browse" }
const emptyRows: RecordRow[] = []
const dollar = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })

function readView(): View {
  const params = new URLSearchParams(window.location.search)
  const dataset = datasets.find(({ id }) => id === params.get("dataset")) || datasets[0]
  const source = params.get("source") || ""
  const zip = params.get("zip") || ""
  const page = Number(params.get("page"))
  return {
    dataset: dataset.id,
    source: dataset.archive && tagPattern.test(source) ? source : "live",
    zip: /^\d{5}$/.test(zip) ? zip : "",
    q: (params.get("q") || "").trim().replace(/[\u0000-\u001f]/g, " ").slice(0, 100),
    page: Number.isInteger(page) && page >= 1 && page <= maxPage ? page : 1,
    workspace: params.get("workspace") === "sql" ? "sql" : "browse",
    mode: params.get("view") === "table" || (!params.has("view") && params.get("workspace") === "sql") ? "table" : "map",
  }
}

function snapshotDate(tag: string) {
  const date = new Date(`${tag.slice(1, 11)}T00:00:00Z`)
  return Number.isNaN(+date) ? tag : new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium", timeZone: "UTC",
  }).format(date)
}

function formatRecord(value: RecordRow[string], column: Column) {
  if (value == null || value === "") return "—"
  if (column.format === "date") return String(value).slice(0, 10)
  if (column.format === "money" && Number.isFinite(Number(value))) return dollar.format(Number(value))
  return String(value)
}

function sampleSql(dataset: typeof datasets[number], source: string, example: "preview" | "count" | "map") {
  const where = dataset.predicate ? ` WHERE ${dataset.predicate}` : ""
  if (example === "count") return `SELECT COUNT(*) AS record_count FROM ${dataset.table}${where}`
  if (example === "map") {
    const coordinates = dataset.id === "311" ? "lat, lon"
      : source === "live" ? "ST_Y(the_geom) AS lat, ST_X(the_geom) AS lon"
        : "lat, lng AS lon"
    return `SELECT ${dataset.address}, ${dataset.zip}, ${coordinates}
FROM ${dataset.table}${where}
LIMIT 50`
  }
  return `SELECT * FROM ${dataset.table}${where}
LIMIT 50`
}

export default function Page() {
  const [view, setView] = useState(initialView)
  const [ready, setReady] = useState(false)
  const [snapshots, setSnapshots] = useState<Snapshot[]>([])
  const [snapshotStatus, setSnapshotStatus] = useState("Loading backup dates…")
  const [zip, setZip] = useState("")
  const [search, setSearch] = useState("")
  const [selected, setSelected] = useState(-1)
  const [notice, setNotice] = useState("")
  const [retry, setRetry] = useState(0)
  const [backupRetry, setBackupRetry] = useState(0)
  const [sql, setSql] = useState(sampleSql(datasets[0], "live", "preview"))
  const [submittedSql, setSubmittedSql] = useState("")
  const [customRun, setCustomRun] = useState(0)
  const [result, setResult] = useState<{
    key: string; rows: RecordRow[]; columns?: string[]; truncated?: boolean; hasNext?: boolean; message?: string; error?: string
  }>()

  const { dataset: id, source, zip: appliedZip, q, page, mode, workspace } = view
  const dataset = datasets.find((entry) => entry.id === id) || datasets[0]
  const custom = workspace === "sql"
  const sourceLabel = source === "live" ? "Live · CARTO" : snapshotDate(source)
  const query = new URLSearchParams({ dataset: id, source, zip: appliedZip, q, page: String(page) }).toString()
  const requestKey = custom ? `sql-${id}-${source}-${customRun}` : `${query}-${retry}`

  useEffect(() => {
    function sync() {
      const next = readView()
      setView(next)
      setZip(next.zip)
      setSearch(next.q)
      setSelected(-1)
      setSql(sampleSql(datasets.find(({ id }) => id === next.dataset) || datasets[0], next.source, "preview"))
      setSubmittedSql("")
      setNotice("")
    }
    sync()
    setReady(true)
    window.addEventListener("popstate", sync)
    return () => window.removeEventListener("popstate", sync)
  }, [])

  useEffect(() => {
    if (!dataset.archive) return
    const controller = new AbortController()
    fetch("/api/snapshots", { signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error()
      const data = await response.json()
      setSnapshots(data.snapshots)
      setSnapshotStatus(data.snapshots.length ? "" : "No backup releases are listed.")
    }).catch(() => { if (!controller.signal.aborted) setSnapshotStatus("Backup dates are unavailable.") })
    return () => controller.abort()
  }, [dataset.archive, backupRetry])

  useEffect(() => {
    if (!ready || (custom && !submittedSql)) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    async function load() {
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)])
        const response = !custom ? await fetch(`/api/records?${query}`, { signal })
          : source === "live" ? await fetch(cartoEndpoint, {
            method: "POST", body: new URLSearchParams({ q: submittedSql }), signal,
          })
            : await fetch("/api/sql", {
              method: "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ source, sql: submittedSql }), signal,
            })
        const data = await response.json()
        if (controller.signal.aborted) return
        if (response.status === 202) {
          const message = data.state === "queued"
            ? "Waiting for another backup to finish downloading…"
            : "Downloading the backup to the server. The first load can take a few minutes."
          setResult({ key: requestKey, rows: [], message })
          timer = setTimeout(load, 3_000)
          return
        }
        if (!response.ok || !Array.isArray(data.rows)) {
          const detail = Array.isArray(data.error) ? data.error[0] : data.error
          throw new Error((typeof detail === "string" ? detail : detail?.message) || "Unable to load records.")
        }
        const limit = 500
        const rows = custom ? data.rows.slice(0, limit).map((row: RecordRow): RecordRow => {
          const latitude = Number(row.lat)
          const longitude = Number(row.lon ?? row.lng)
          return {
            ...row,
            lat: row.lat != null && Math.abs(latitude) <= 90 ? latitude : undefined,
            lon: (row.lon ?? row.lng) != null && Math.abs(longitude) <= 180 ? longitude : undefined,
          }
        }) : data.rows
        const columns = custom
          ? data.columns || (data.fields && Object.keys(data.fields)) || Object.keys(rows[0] || {})
          : undefined
        setResult({ key: requestKey, rows, columns, hasNext: data.hasNext, truncated: data.truncated || (custom && data.rows.length > limit) })
      } catch (error) {
        if (!controller.signal.aborted) {
          setResult({ key: requestKey, rows: [], error: error instanceof Error ? error.message : "Unable to load records." })
        }
      }
    }
    void load()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [ready, custom, submittedSql, query, requestKey, source])

  function navigate(next: View) {
    const params = new URLSearchParams({ dataset: next.dataset })
    if (next.source !== "live") params.set("source", next.source)
    if (next.zip) params.set("zip", next.zip)
    if (next.q) params.set("q", next.q)
    if (next.page > 1) params.set("page", String(next.page))
    if (next.workspace === "sql") params.set("workspace", "sql")
    if (next.mode !== (next.workspace === "sql" ? "table" : "map")) params.set("view", next.mode)
    window.history.pushState(null, "", `?${params}`)
    if (next.dataset !== id || next.source !== source || next.zip !== appliedZip || next.q !== q || next.page !== page || next.workspace !== workspace) {
      setSelected(-1)
    }
    if (next.dataset !== id || next.source !== source || next.workspace !== workspace) setSubmittedSql("")
    if (next.dataset !== id) {
      const nextDataset = datasets.find((entry) => entry.id === next.dataset) || datasets[0]
      setSql(sampleSql(nextDataset, next.source, "preview"))
    }
    setNotice("")
    setView(next)
  }

  function handleFilters(event: FormEvent) {
    event.preventDefault()
    navigate({ ...view, zip, q: search.trim(), page: 1 })
  }

  function runSql(event: FormEvent) {
    event.preventDefault()
    if (!sql.trim()) return
    setSelected(-1)
    setSubmittedSql(sql.trim())
    setCustomRun((run) => run + 1)
  }

  const current = result?.key === requestKey && (!custom || submittedSql) ? result : undefined
  const rows = current?.rows || emptyRows
  const noRows = current?.error ? "Records could not be loaded."
    : custom && !submittedSql ? "Run a query to see results." : "No records to display."
  const points = rows.filter((row) => row.lat !== undefined && row.lon !== undefined).length
  const selectedRecord = rows[selected]
  const busy = ready && (!custom || Boolean(submittedSql)) && (!current || Boolean(current.message))
  const first = (page - 1) * pageSize + 1
  const availableSource = snapshots.some(({ tag }) => tag === source)
  const columns = custom
    ? (current?.columns || []).map((key): Column => ({ key, label: key }))
    : dataset.columns

  return (
    <>
      <header className="site-header">
        <div className="wordmark"><span className="brand-icon" aria-hidden="true"><i /><i /><i /><i /></span> ODP Explorer</div>
        <a href="https://opendataphilly.org/">OpenDataPhilly</a>
      </header>

      <div className="shell">
        <aside className="sidebar">
          <h2>Datasets</h2>
          <nav aria-label="Datasets">
            {datasets.map((entry) => (
              <button key={entry.id} type="button" aria-current={entry.id === id ? "page" : undefined}
                onClick={() => {
                  if (entry.id === id) return
                  navigate({ ...view, dataset: entry.id, source: entry.archive ? source : "live", page: 1 })
                }}>
                <span>{entry.name}</span>
                <span className="nav-detail">{entry.archive ? "Live + backups" : "Live"}</span>
              </button>
            ))}
          </nav>
          <a className="releases-link" href={releaseBase}>Browse backup releases</a>
        </aside>

        <main>
          <div className="intro">
            <div>
              <h1>{dataset.name}</h1>
              <p>{dataset.description}</p>
            </div>
            <div className="source">
              <label htmlFor="source">Data source</label>
              {dataset.archive ? (
                <select id="source" value={source} onChange={(event) => navigate({ ...view, source: event.target.value, page: 1 })}>
                  <option value="live">Live · CARTO</option>
                  {source !== "live" && !availableSource && <option value={source}>{snapshotDate(source)}</option>}
                  {snapshots.map(({ tag }) => (
                    <option key={tag} value={tag}>
                      {snapshotDate(tag)}{snapshots.some((item) => item.tag !== tag && item.tag.slice(1, 11) === tag.slice(1, 11))
                        ? ` · ${tag.slice(12).replaceAll("_", ":")} UTC` : ""}
                    </option>
                  ))}
                </select>
              ) : <span id="source" className="source-label">Live · CARTO</span>}
              {source !== "live" && <a href={`${releaseBase}/download/${source}/open_data_philly.db`}>Download this SQLite backup</a>}
              {dataset.archive && snapshotStatus && <span className="source-note">{snapshotStatus}{" "}
                {snapshotStatus.includes("unavailable") && <button type="button" className="link" onClick={() => {
                  setSnapshotStatus("Loading backup dates…")
                  setBackupRetry((count) => count + 1)
                }}>Retry</button>}
              </span>}
            </div>
          </div>

          <div className="workbench">
            <div className="workspace-bar">
              <div className="view-toggle" aria-label="Explorer mode">
                <button type="button" aria-pressed={!custom} onClick={() =>
                  custom && navigate({ ...view, workspace: "browse", mode: "map", page: 1 })}>Browse</button>
                <button type="button" aria-pressed={custom} onClick={() =>
                  !custom && navigate({ ...view, workspace: "sql", mode: "table", page: 1 })}>SQL explorer</button>
              </div>
              <code>{dataset.table}</code>
            </div>
            {custom ? (
              <form className="filters sql-filter" onSubmit={runSql}>
                <div className="sql-toolbar">
                  <label htmlFor="sql-editor">{source === "live" ? "CARTO SQL (PostgreSQL)" : "Backup SQL (read-only SQLite)"}</label>
                  <div className="samples" aria-label="SQL examples">
                    <button type="button" className="quiet" onClick={() => setSql(sampleSql(dataset, source, "preview"))}>Preview rows</button>
                    <button type="button" className="quiet" onClick={() => setSql(sampleSql(dataset, source, "count"))}>Count records</button>
                    <button type="button" className="quiet" onClick={() => setSql(sampleSql(dataset, source, "map"))}>Map rows</button>
                  </div>
                </div>
                <textarea id="sql-editor" value={sql} maxLength={8000} spellCheck={false}
                  onChange={(event) => setSql(event.target.value)} rows={5}
                  onKeyDown={(event) => {
                    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                      event.preventDefault()
                      runSql(event)
                    }
                  }} />
                <div className="sql-toolbar">
                  <span className="sql-hint">Map queries need columns named <code>lat</code> and <code>lon</code> or <code>lng</code>.</span>
                  <button className="primary" type="submit" disabled={!sql.trim()}>Run SQL</button>
                </div>
              </form>
            ) : (
              <form className="filters" onSubmit={handleFilters}>
                <label className="search-field">Search<input value={search} maxLength={100}
                  onChange={(event) => setSearch(event.target.value)} placeholder={id === "311" ? "Address or request subject" : "Address or record details"} /></label>
                <label className="zip-field">ZIP code<input value={zip} inputMode="numeric" pattern="[0-9]{5}" maxLength={5}
                  onChange={(event) => setZip(event.target.value)} placeholder="e.g. 19143" /></label>
                <button className="primary" type="submit">Apply filters</button>
                {(appliedZip || q) && <button type="button" className="quiet" onClick={() => {
                  setZip(""); setSearch(""); navigate({ ...view, zip: "", q: "", page: 1 })
                }}>Clear</button>}
              </form>
            )}

            <div className="results-bar">
              <div className="result-meta">
                <strong>Results</strong>
                <span role="status">
                  {busy ? (current?.message || "Loading records…") : current?.error ? "Unavailable" : rows.length
                    ? custom ? `${rows.length.toLocaleString()} ${rows.length === 1 ? "record" : "records"}${current?.truncated ? " (result limit reached)" : ""}` : `${first.toLocaleString()}–${(first + rows.length - 1).toLocaleString()} records`
                    : custom && !submittedSql ? "Run a query to see records" : "No matching records"}
                </span>
              </div>
              <div className="result-actions">
                {!custom && <button className="quiet share-link" type="button" onClick={async () => {
                  try { await navigator.clipboard.writeText(window.location.href); setNotice("Link copied") }
                  catch { setNotice("Copy the link from your address bar") }
                }}>Copy link</button>}
                <div className="view-toggle" aria-label="Results view">
                  <button type="button" aria-pressed={mode === "map"} onClick={() => mode !== "map" && navigate({ ...view, mode: "map" })}>Map</button>
                  <button type="button" aria-pressed={mode === "table"} onClick={() => mode !== "table" && navigate({ ...view, mode: "table" })}>Table</button>
                </div>
              </div>
            </div>

            {current?.error && <div className="error" role="alert">
              {current.error} <button type="button" className="link" onClick={() =>
                custom ? setCustomRun((run) => run + 1) : setRetry((count) => count + 1)}>Retry</button>
            </div>}

            {mode === "map" ? (
              <div className="map-results">
                <div className="map-panel">
                  <RecordMap rows={rows} addressKey={dataset.address} selected={selected} onSelect={setSelected} />
                  <div className="map-caption"><span aria-hidden="true" /> {points.toLocaleString()} on map</div>
                </div>
                <section className="records-panel" aria-label="Records">
                  <div className="records-heading">
                    <strong>{selectedRecord ? "Record details" : "Records on this page"}</strong>
                    {selectedRecord && <button type="button" className="link" onClick={() => setSelected(-1)}>Back to list</button>}
                  </div>
                  {selectedRecord ? (
                    <dl>
                      {columns.map((column) => <div key={column.key}>
                        <dt>{column.label}</dt><dd>{formatRecord(selectedRecord[column.key], column)}</dd>
                      </div>)}
                      {selectedRecord.lat === undefined && <p>This record has no map coordinates.</p>}
                    </dl>
                  ) : (
                    <ul>
                      {rows.map((row, index) => {
                        const detail = columns.filter(({ key }) => key !== dataset.address && key !== dataset.zip)
                          .map((column) => formatRecord(row[column.key], column)).filter((value) => value !== "—").slice(0, 2).join(" · ")
                        return <li key={index}>
                          <button type="button" onClick={() => setSelected(index)}>
                            <strong>{row[dataset.address] || `Record ${(custom ? 1 : first) + index}`}</strong>
                            {detail && <span>{detail}</span>}
                          </button>
                        </li>
                      })}
                    </ul>
                  )}
                  {!busy && !rows.length && <p className="panel-message">{noRows}</p>}
                </section>
              </div>
            ) : (
              <div className="table-panel" tabIndex={0} aria-label="Scrollable records table">
                <table>
                  <thead><tr>{columns.map((column) => <th scope="col" key={column.key}>{column.label}</th>)}</tr></thead>
                  <tbody>{rows.map((row, index) => <tr key={index}>
                    {columns.map((column) => <td key={column.key}>{formatRecord(row[column.key], column)}</td>)}
                  </tr>)}</tbody>
                </table>
                {!busy && !rows.length && <p className="panel-message">{noRows}</p>}
              </div>
            )}

            <div className="results-footer">
              <div><strong>{sourceLabel}</strong>{!custom && dataset.coverage && <span> · {dataset.coverage}</span>}</div>
              {!custom && <div className="pagination" aria-label="Results pages">
                <button type="button" className="quiet" disabled={page <= 1 || busy} onClick={() => navigate({ ...view, page: page - 1 })}>Previous</button>
                <span>Page {page}</span>
                <button type="button" className="quiet" disabled={!current?.hasNext || busy} onClick={() => navigate({ ...view, page: page + 1 })}>Next</button>
              </div>}
            </div>
          </div>

          <p className="notice" role="status">{notice}</p>
        </main>
      </div>
    </>
  )
}
