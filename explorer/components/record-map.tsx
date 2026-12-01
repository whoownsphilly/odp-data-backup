"use client"

import { useEffect, useRef } from "react"
import L from "leaflet"
import "leaflet/dist/leaflet.css"
import type { RecordRow } from "@/lib/datasets"

type Props = {
  rows: RecordRow[]
  addressKey: string
  selected: number
  onSelect: (index: number) => void
}

const center: L.LatLngTuple = [39.997, -75.133]

export default function RecordMap({ rows, addressKey, selected, onSelect }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map>(null)
  const markers = useRef(new Map<number, L.CircleMarker>())
  const select = useRef(onSelect)

  useEffect(() => { select.current = onSelect }, [onSelect])

  useEffect(() => {
    if (!container.current) return
    const view = L.map(container.current, { scrollWheelZoom: false }).setView(center, 11)
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 19,
    }).addTo(view)
    map.current = view
    const resize = new ResizeObserver(() => view.invalidateSize({ pan: false }))
    resize.observe(container.current)
    return () => {
      resize.disconnect()
      view.remove()
      map.current = null
    }
  }, [])

  useEffect(() => {
    const view = map.current
    if (!view) return
    const points = L.featureGroup().addTo(view)
    const plotted = markers.current
    rows.forEach((row, index) => {
      if (typeof row.lat !== "number" || typeof row.lon !== "number") return
      const marker = L.circleMarker([row.lat, row.lon], {
        radius: 6, color: "#ffffff", weight: 2, fillColor: "#165c42", fillOpacity: 0.88,
      })
      const label = document.createElement("span")
      label.textContent = String(row[addressKey] || `Record ${index + 1}`)
      marker.bindTooltip(label).on("click", () => select.current(index)).addTo(points)
      plotted.set(index, marker)
    })
    if (points.getBounds().isValid()) view.fitBounds(points.getBounds(), { padding: [32, 32], maxZoom: 16 })
    else view.setView(center, 11)
    return () => {
      points.remove()
      plotted.clear()
    }
  }, [rows, addressKey])

  useEffect(() => {
    for (const [index, marker] of markers.current) {
      const active = index === selected
      marker.setRadius(active ? 9 : 6).setStyle({ fillColor: active ? "#ce692d" : "#165c42" })
      if (active) {
        marker.bringToFront()
        map.current?.panInside(marker.getLatLng(), { padding: [32, 32] })
      }
    }
  }, [rows, selected])

  return <div ref={container} className="leaflet-map" aria-label="Map of Philadelphia records" />
}
