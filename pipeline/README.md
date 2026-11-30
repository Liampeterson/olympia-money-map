# Pipeline

Python scripts that turn public data into the JSON files in `site/data/`. Run them in number order,
or all at once with `python pipeline/run_all.py`. Owner: data lead.

| Step | Script | Reads | Writes |
| --- | --- | --- | --- |
| 1 | `01_roster.py` | Legislature web service (2025–26 members) | `site/data/legislators.json` |
| 2 | Crosswalk (by hand, drafted by script) | Roster, PDC campaigns | `data/reference/legislator_campaigns.csv` |
| 3 | `03_download.py` | data.wa.gov dataset `kv7h-kjye` | `data/raw/` (not committed) |
| 4 | `04_clean.py` | Raw contributions, `data/reference/donor_merges.csv` | `data/interim/` (not committed) |
| 5 | `05_profiles.py` | Clean contributions | `site/data/legislators/`, `site/data/districts/` |
| 6 | `06_network.py` | Clean contributions | `site/data/network/`, plus `connected` and `personal_network` in legislator files |
| 7 | `07_validate.py` | Everything in `site/data/` | A report; fails if any individual's name appears |

**Data check (after step 4):** how many legislators each organization funds, and how many fund both parties.
This decides the connection score.
