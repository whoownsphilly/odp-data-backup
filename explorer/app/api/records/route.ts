import { datasets, maxPage, tagPattern } from "@/lib/datasets"
import { liveRecords, snapshotRecords } from "@/lib/records"
import { getSnapshot } from "@/lib/snapshots"

export const runtime = "nodejs"

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const dataset = datasets.find((entry) => entry.id === params.get("dataset"))
  const source = params.get("source") || "live"
  const zip = params.get("zip") || ""
  const search = (params.get("q") || "").trim()
  const page = Number(params.get("page") || 1)
  if (!dataset || (source !== "live" && (!dataset.archive || !tagPattern.test(source))) ||
    (zip && !/^\d{5}$/.test(zip)) || search.length > 100 || /[\u0000-\u001f]/.test(search) ||
    !Number.isInteger(page) || page < 1 || page > maxPage) {
    return Response.json({ error: "Check the dataset, source, and filters." }, { status: 400 })
  }

  const filters = { zip, search, page }

  try {
    if (source === "live") return Response.json(await liveRecords(dataset, filters, request.signal))
    const snapshot = await getSnapshot(source)
    if (snapshot.state === "missing") {
      return Response.json({ error: "This backup release is unavailable." }, { status: 404 })
    }
    if (snapshot.state === "failed") {
      return Response.json({ error: "The backup could not be downloaded. Try again in a moment." }, { status: 502 })
    }
    if (snapshot.state !== "ready") {
      return Response.json({ state: snapshot.state }, { status: 202, headers: { "Retry-After": "3" } })
    }
    const results = snapshotRecords(snapshot.path, dataset, filters)
    if (!results) {
      return Response.json({ error: "This dataset is missing from the selected backup." }, { status: 404 })
    }
    return Response.json(results)
  } catch (error) {
    console.error(`Failed to query ${dataset.id} from ${source}`, error)
    const message = source === "live" ? "Live data is temporarily unavailable from CARTO." : "The backup could not be opened."
    return Response.json({ error: message }, { status: 502 })
  }
}
