import { listSnapshots } from "@/lib/snapshots"

export const runtime = "nodejs"

export async function GET() {
  try {
    return Response.json({ snapshots: await listSnapshots() })
  } catch (error) {
    console.error("Failed to list ODP snapshots", error)
    return Response.json({ error: "GitHub backup releases are temporarily unavailable." }, { status: 502 })
  }
}
