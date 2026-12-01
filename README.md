# OpenDataPhilly Explorer and Backups

Explore live Philadelphia public records and dated backups in the Explorer.
The monthly backup workflow publishes a SQLite database as a
[GitHub release](https://github.com/whoownsphilly/odp-data-backup/releases).

| Dataset | Explorer sources | Backup coverage |
| --- | --- | --- |
| Properties | Live and backups | Property assessments |
| Rental licenses | Live and backups | Rental records in `business_licenses` |
| L&I violations | Live and backups | Violations since January 2020 |
| Deed transfers | Live and backups | Deed, sheriff, condemnation, and land bank records |
| 311 requests | Live | |

Use the dataset and source pickers to switch between live CARTO data and a
dated database. The map plots the current page of records with coordinates.
The table includes every result on that page. Links can include the dataset,
snapshot, filters, and results view.

The **SQL explorer** runs PostgreSQL queries against live CARTO in the browser
and read-only SQLite queries against a selected backup on the server. Use
the preview, count, and map examples to get started. The SQL table displays
up to 500 results. Queries with latitude and longitude columns can also be
plotted. SQLite queries can join the backed-up tables in the same release.

## Run the Explorer

Use Node.js 24.10 or later.

```bash
cd explorer
npm ci
npm run dev
```

Open the local URL printed by Next.js. For a production build, run
`npm run build` and `npm start` in `explorer/`.

The Explorer needs a long-running Node.js server with access to CARTO and the
public GitHub releases. On first use, it downloads the selected release to
`explorer/.snapshots/` and reuses that file for later queries. The browser only
receives result rows. Point `ODP_SNAPSHOT_DIR` to a writable persistent volume
on a hosted server. Allow space for the releases you want to cache, with
headroom for a download in progress. Each release is roughly 1–2 GB. You can
remove cached databases to reclaim space. The Explorer downloads them again
when requested.

To use an existing, locally downloaded release, set `ODP_SNAPSHOT_FILE` to its
absolute path and `ODP_SNAPSHOT_TAG` to its full GitHub release tag. The
Explorer checks the file size and SQLite header against the selected release.

## Run the backups

The [backup workflow](.github/workflows/main.yml) downloads the datasets,
creates indexes, verifies SQLite integrity, and publishes `open_data_philly.db`.
The generic downloading code lives in
[phillycivic/open-data-philly-downloader](https://github.com/phillycivic/open-data-philly-downloader).

To use the downloader locally, install the dependency from the lockfile and
run a command, for example:

```bash
uv sync --locked
uv run odp-download table --table rtt_summary --db-filepath open_data_philly.db
```

The downloader supports full tables, column and date splits, pagination,
retries, optional CSV outputs, SQLite indexes, and CARTO SQL filters. Run
`uv run odp-download --help` for details.
