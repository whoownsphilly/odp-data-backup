export type Column = { key: string; label: string; format?: "date" | "money" }
export type Dataset = {
  id: string
  name: string
  description: string
  table: string
  archive: boolean
  address: string
  zip: string
  search: string[]
  coverage?: string
  predicate?: string
  columns: Column[]
}

export const datasets: Dataset[] = [
  {
    id: "properties", name: "Properties",
    description: "Browse Philadelphia property assessments, parcel numbers, and market values.",
    table: "opa_properties_public", archive: true, address: "location", zip: "zip_code",
    search: ["location", "parcel_number"],
    columns: [
      { key: "location", label: "Address" }, { key: "zip_code", label: "ZIP code" },
      { key: "parcel_number", label: "Parcel number" }, { key: "market_value", label: "Market value", format: "money" },
      { key: "category_code_description", label: "Property type" },
    ],
  },
  {
    id: "rentals", name: "Rental licenses",
    description: "Look up rental licenses, their status, and the number of units at each address.",
    table: "business_licenses", archive: true, address: "address", zip: "zip",
    search: ["address", "licensenum"], coverage: "Rental licenses",
    predicate: "licensetype = 'Rental'",
    columns: [
      { key: "address", label: "Address" }, { key: "zip", label: "ZIP code" },
      { key: "licensenum", label: "License number" }, { key: "licensestatus", label: "Status" },
      { key: "numberofunits", label: "Units" }, { key: "initialissuedate", label: "First issued", format: "date" },
    ],
  },
  {
    id: "violations", name: "L&I violations",
    description: "Explore Licenses and Inspections violations by address, status, and violation type.",
    table: "violations", archive: true, address: "address", zip: "zip",
    search: ["address", "violationcodetitle", "violationnumber"], coverage: "Violations since January 2020",
    predicate: "violationdate >= '2020-01-01'",
    columns: [
      { key: "address", label: "Address" }, { key: "zip", label: "ZIP code" },
      { key: "violationcodetitle", label: "Violation" }, { key: "violationstatus", label: "Status" },
      { key: "violationdate", label: "Violation date", format: "date" },
    ],
  },
  {
    id: "deeds", name: "Deed transfers",
    description: "Explore recorded deed transfers and transaction amounts for Philadelphia properties.",
    table: "rtt_summary", archive: true, address: "street_address", zip: "zip_code",
    search: ["street_address", "opa_account_num"], coverage: "Deed, sheriff, condemnation, and land bank records",
    predicate: "document_type IN ('DEED', 'DEED_SHERIFF', 'DEED OF CONDEMNATION', 'DEED LAND BANK')",
    columns: [
      { key: "street_address", label: "Address" }, { key: "zip_code", label: "ZIP code" },
      { key: "document_type", label: "Document type" }, { key: "recording_date", label: "Recorded", format: "date" },
      { key: "total_consideration", label: "Total consideration", format: "money" },
    ],
  },
  {
    id: "311", name: "311 requests",
    description: "Map service and information requests submitted to Philadelphia 311.",
    table: "public_cases_fc", archive: false, address: "address", zip: "zipcode",
    search: ["address", "subject", "service_request_id"],
    columns: [
      { key: "address", label: "Address" }, { key: "zipcode", label: "ZIP code" },
      { key: "subject", label: "Subject" }, { key: "status", label: "Status" },
      { key: "requested_datetime", label: "Requested", format: "date" },
    ],
  },
]

export const pageSize = 50
export const maxPage = 200
export const cartoEndpoint = "https://phl.carto.com/api/v2/sql"
export const releaseBase = "https://github.com/whoownsphilly/odp-data-backup/releases"
export const tagPattern = /^v\d{4}-\d{2}-\d{2}T\d{2}_\d{2}_\d{2}$/
export type Snapshot = { tag: string; size: number }
export type RecordRow = { [key: string]: string | number | boolean | null | undefined; lat?: number; lon?: number }
