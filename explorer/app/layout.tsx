import type { Metadata } from "next"
import "./globals.css"

export const metadata: Metadata = {
  title: "ODP Explorer | Philadelphia Open Data",
  description: "Explore Philadelphia's live public records and dated OpenDataPhilly backups.",
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>
}
