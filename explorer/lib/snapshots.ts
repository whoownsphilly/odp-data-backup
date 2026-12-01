import { createHash } from "node:crypto"
import { createWriteStream } from "node:fs"
import { mkdir, open, rename, stat, statfs, unlink } from "node:fs/promises"
import { join, resolve } from "node:path"
import { Readable, Transform } from "node:stream"
import { pipeline } from "node:stream/promises"
import { releaseBase, tagPattern, type Snapshot } from "./datasets"

const github = "https://api.github.com/repos/whoownsphilly/odp-data-backup/releases"
const filename = "open_data_philly.db"
const sqliteHeader = Buffer.from("SQLite format 3\0")
const releasesLifetime = 15 * 60 * 1000
type GitHubRelease = {
  tag_name: string
  draft: boolean
  prerelease: boolean
  assets: { id: number; name: string; size: number; browser_download_url: string; digest?: string }[]
}
type Asset = Snapshot & { id: number; url: string; digest?: string }

let releaseCache: { assets: Asset[]; expires: number } | undefined
let releaseRequest: Promise<Asset[]> | undefined
let activeDownload: { id: number; task: Promise<void> } | undefined
let failedDownload: { id: number; time: number } | undefined

export function snapshotAssetUrl(tag: string) {
  return `${releaseBase}/download/${tag}/${filename}`
}

async function fetchReleases() {
  const assets: Asset[] = []
  let next: string | undefined = `${github}?per_page=100`
  while (next) {
    const response: Response = await fetch(next, { signal: AbortSignal.timeout(12_000), cache: "no-store" })
    if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}`)
    const releases: GitHubRelease[] = await response.json()
    for (const release of releases) {
      if (release.draft || release.prerelease || !tagPattern.test(release.tag_name)) continue
      const asset = release.assets.find((entry) =>
        entry.name === filename && entry.size > 0 && entry.browser_download_url === snapshotAssetUrl(release.tag_name))
      if (asset) assets.push({
        tag: release.tag_name, id: asset.id, size: asset.size,
        url: asset.browser_download_url, digest: asset.digest,
      })
    }
    const candidate: string | undefined = response.headers.get("link")?.match(/<([^>]+)>; rel="next"/)?.[1]
    next = candidate?.startsWith(`${github}?`) ? candidate : undefined
    // GitHub sometimes uses the numeric repository ID for pagination.
    if (!next && candidate && /^https:\/\/api\.github\.com\/repositories\/\d+\/releases\?/.test(candidate)) {
      next = `${github}${new URL(candidate).search}`
    }
  }
  return assets.sort((left, right) => right.tag.localeCompare(left.tag))
}

async function getAssets() {
  if (releaseCache && releaseCache.expires > Date.now()) return releaseCache.assets
  releaseRequest ??= fetchReleases().then((assets) => {
    releaseCache = { assets, expires: Date.now() + releasesLifetime }
    return assets
  }).finally(() => { releaseRequest = undefined })
  try {
    return await releaseRequest
  } catch (error) {
    if (releaseCache) return releaseCache.assets
    throw error
  }
}

export async function listSnapshots(): Promise<Snapshot[]> {
  return (await getAssets()).map(({ tag, size }) => ({ tag, size }))
}

async function checkDatabase(path: string, size: number) {
  const file = await open(path, "r")
  try {
    const header = Buffer.alloc(sqliteHeader.length)
    await file.read(header)
    if (!header.equals(sqliteHeader) || (await file.stat()).size !== size) {
      throw new Error("Snapshot does not match the release asset")
    }
  } finally {
    await file.close()
  }
}

async function download(asset: Asset, output: string) {
  const temp = `${output}.${crypto.randomUUID()}.part`
  try {
    const response = await fetch(asset.url, { signal: AbortSignal.timeout(10 * 60 * 1000), cache: "no-store" })
    if (!response.ok || !response.body) throw new Error(`Snapshot download returned HTTP ${response.status}`)
    let bytes = 0
    const hash = asset.digest?.startsWith("sha256:") ? createHash("sha256") : undefined
    const limit = new Transform({
      transform(chunk: Buffer, _, callback) {
        bytes += chunk.length
        if (bytes > asset.size) callback(new Error("Snapshot download exceeded its published size"))
        else { hash?.update(chunk); callback(null, chunk) }
      },
    })
    await pipeline(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream), limit, createWriteStream(temp))
    if (hash && `sha256:${hash.digest("hex")}` !== asset.digest) {
      throw new Error("Snapshot checksum does not match the release asset")
    }
    await checkDatabase(temp, asset.size)
    await rename(temp, output)
  } finally {
    await unlink(temp).catch(() => {})
  }
}

export async function getSnapshot(tag: string) {
  const asset = (await getAssets()).find((entry) => entry.tag === tag)
  if (!asset) return { state: "missing" } as const
  if (process.env.ODP_SNAPSHOT_FILE && process.env.ODP_SNAPSHOT_TAG === tag) {
    await checkDatabase(process.env.ODP_SNAPSHOT_FILE, asset.size)
    return { state: "ready", path: process.env.ODP_SNAPSHOT_FILE } as const
  }
  const directory = resolve(/* turbopackIgnore: true */ process.env.ODP_SNAPSHOT_DIR || ".snapshots")
  const path = join(directory, `${asset.id}.db`)
  if ((await stat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error
  }))?.size === asset.size) {
    return { state: "ready", path } as const
  }
  if (failedDownload?.id === asset.id && Date.now() - failedDownload.time < 15_000) {
    return { state: "failed" } as const
  }
  if (!activeDownload) {
    const task = mkdir(directory, { recursive: true }).then(async () => {
      const { bavail, bsize } = await statfs(directory)
      if (bavail * bsize < asset.size + 1024 ** 3) throw new Error("Insufficient space for the snapshot cache")
      await download(asset, path)
    }).catch((error) => {
      failedDownload = { id: asset.id, time: Date.now() }
      console.error(`Snapshot download failed for ${asset.tag}`, error)
    }).finally(() => { activeDownload = undefined })
    activeDownload = { id: asset.id, task }
  }
  return { state: activeDownload.id === asset.id ? "downloading" : "queued" } as const
}
