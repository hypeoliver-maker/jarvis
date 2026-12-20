# data/ - local CSV files (never committed)

Drop broker exports here (any `.csv`, `.tsv` or `.txt`; name them however you like). This folder is git-ignored.

Check what would be kept and what is discarded:  `npm run import:check` (add `-- --currency EUR` for your base currency)
Then load them into the dashboard:               Settings -> Data -> "Import from data/ folder" -> pick the account for each file -> PREVIEW -> IMPORT

Files are read and cleaned by Node on your own machine. Raw rows never reach the browser: only name/ticker, quantity, cost, value,
currency and type are kept - account numbers, holder names, national IDs and every other column are dropped first.
