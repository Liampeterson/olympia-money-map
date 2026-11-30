#!/usr/bin/env bash
# Creates the project's labels, milestones and task issues on GitHub.
#
# Requirements: the GitHub CLI (https://cli.github.com), logged in with `gh auth login`.
# Run once, from inside your clone of the repo:
#     bash scripts/create_issues.sh
#
# Fill in GitHub usernames below to assign issues automatically.
# Leave a name empty ("") to create that person's issues unassigned and assign them later on GitHub.

set -euo pipefail

YOU=""        # data and network lead
TEAM_A=""     # map lead
TEAM_B=""     # design lead

# ---------- Labels ----------
label() { gh label create "$1" --color "$2" --description "$3" --force >/dev/null && echo "label: $1"; }
label "setup"        "6e7781" "Repo and project setup"
label "data"         "1f6feb" "Data pipeline"
label "network"      "8250df" "Network analysis and explorer"
label "map"          "d1242f" "Map and district pages"
label "design"       "1a7f37" "Shell, styles, legislator and About pages"
label "presentation" "bf8700" "Slides and demo"
label "stretch"      "eaeef2" "Only after December 5"

# ---------- Milestones (due at the end of each day, Pacific time) ----------
milestone() {
  if gh api "repos/{owner}/{repo}/milestones?state=all" --jq '.[].title' | grep -qxF "$1"; then
    echo "milestone exists: $1"
  else
    gh api "repos/{owner}/{repo}/milestones" -f title="$1" -f due_on="$2" -f description="$3" >/dev/null && echo "milestone: $1"
  fi
}
M0="0 · Walking skeleton (Dec 1)"
M1="1 · Core features (Dec 5)"
M2="2 · Ship (Dec 7)"
M3="3 · Present (Dec 9)"
milestone "$M0" "2026-12-02T07:59:00Z" "Shell site live, first real data extracted, data contract v1 approved"
milestone "$M1" "2026-12-06T07:59:00Z" "Every core page works with real data"
milestone "$M2" "2026-12-08T07:59:00Z" "Feature freeze, phone and accessibility pass, slides drafted"
milestone "$M3" "2026-12-10T07:59:00Z" "Rehearsal and presentation"

# ---------- Issues ----------
issue() {
  # issue "title" "labels" "milestone" "assignee" "body"
  local args=(--title "$1" --label "$2" --body "$5")
  [ -n "$3" ] && args+=(--milestone "$3")
  [ -n "$4" ] && args+=(--assignee "$4")
  gh issue create "${args[@]}" >/dev/null && echo "issue: $1"
}

# Phase 0: Walking skeleton (Tue Dec 1)
issue "[Data] Repo setup: branch protection, Pages, labels, milestones" "setup" "$M0" "$YOU" \
"**Owner:** data lead · **Due:** Dec 1

- Add both teammates as collaborators
- Replace placeholder usernames in \`.github/CODEOWNERS\`
- Settings > Pages > Source: GitHub Actions
- Settings > Branches > protect \`main\`: require a pull request, 1 approval, review from Code Owners
- Create a Projects board (To do / In progress / Review / Done) and add these issues

**Done when:** everyone can clone, branch and open a pull request."

issue "[Data] Quick extraction: roster, draft crosswalk, raw contributions" "data" "$M0" "$YOU" \
"**Owner:** data lead · **Due:** Dec 1

- Pull 2025–26 members from the Legislature web service; keep those seated for the 2026 session
- Draft \`data/reference/legislator_campaigns.csv\` (legislator to PDC filer_id and election year)
- Download contributions for those campaigns from data.wa.gov (dataset kv7h-kjye) into \`data/raw/\`

**Done when:** you've looked at the real columns and values."

issue "[Data] Rough JSON for 2–3 real legislators and districts" "data" "$M0" "$YOU" \
"**Owner:** data lead · **Due:** Dec 1

Replace the sample files in \`site/data/\` with real \`legislators.json\`, two or three \`districts/<n>.json\` and the matching \`legislators/<id>.json\`, in the shape of the data contract.

**Done when:** the live shell site shows real data for those districts."

issue "[Data] Data contract v1, written from the real files" "data" "$M0" "$YOU" \
"**Owner:** data lead · **Due:** Dec 1

Update \`docs/data_contract.md\` to match the real files. Open a pull request; both teammates approve it.

**Done when:** the contract PR is merged with both approvals."

issue "[Design] Take ownership of the shell site" "design" "$M0" "$TEAM_B" \
"**Owner:** design lead · **Due:** Dec 1

The shell (five pages, navigation, banner, \`js/common.js\`, placeholder \`css/style.css\`, sample data) was built on Nov 30.
Read through \`common.js\` and \`style.css\`, preview the site locally, and plan how the design replaces the placeholder styles.

**Done when:** you're comfortable editing the shell."

issue "[Design] Figma wireframes and style guide" "design" "$M0" "$TEAM_B" \
"**Owner:** design lead · **Due:** Dec 1

Wireframes for all five pages; colors (including party colors), fonts and spacing. Put the Figma link in \`docs/design/\`."

issue "[Map] District boundaries as districts.geojson" "map" "$M0" "$TEAM_A" \
"**Owner:** map lead · **Due:** Dec 1

Find the current Washington legislative district boundaries, simplify them so the file loads quickly, and save as \`site/data/districts.geojson\` with a \`district\` number on each shape. Record the source in \`docs/decisions.md\`."

issue "[Map] Standalone map prototype: draw, hover, click-to-zoom" "map" "$M0" "$TEAM_A" \
"**Owner:** map lead · **Due:** Dec 1

Leaflet map of the 49 districts on a test page; hover highlights a district; click zooms to it."

# Phase 1: Build (Dec 2 – Dec 5)
issue "[Data] Finish the crosswalk: all 147 legislators, hand-checked" "data" "$M1" "$YOU" \
"**Owner:** data lead · **Due:** Dec 2

Every legislator matched to their campaign; appointed members without a campaign marked."

issue "[Data] Clean and match donors; donor categories" "data" "$M1" "$YOU" \
"**Owner:** data lead · **Due:** Dec 3

Net refunds; split individuals from organizations; flag self-funding and loans; normalize organization names and assign ids; manual merges in \`data/reference/donor_merges.csv\`; categories from PDC contributor codes."

issue "[Network] Data check and choose the connection score" "network" "$M1" "$YOU" \
"**Owner:** data lead · **Due:** Dec 3 (check-in)

How many legislators each organization funds; how many fund both parties. Compare simple count, distinctive shared donors and overlap. Log the choice in \`docs/decisions.md\`."

issue "[Data] Profile JSON for all legislators and districts" "data" "$M1" "$YOU" \
"**Owner:** data lead · **Due:** Dec 4"

issue "[Network] Build networks: projection, centrality, communities, layout" "network" "$M1" "$YOU" \
"**Owner:** data lead · **Due:** Dec 4

Writes \`site/data/network/\` and adds \`connected\` and \`personal_network\` to each legislator file."

issue "[Network] Network explorer page" "network" "$M1" "$YOU" \
"**Owner:** data lead · **Due:** Dec 5

Toggle between views; color by party or community; size by a chosen measure with a plain explanation; filter by chamber; search; click opens a profile."

issue "[Network] Personal network graph component" "network" "$M1" "$YOU" \
"**Owner:** data lead · **Due:** Dec 5

Used on the legislator profile: the legislator, their top 10 donors and the legislators those donors fund, about 25 nodes, party and caucus committees left out."

issue "[Data] Validation step: schema, totals, privacy check" "data" "$M1" "$YOU" \
"**Owner:** data lead · **Due:** Dec 5

Every file matches the contract; totals add up; no individual's name anywhere in \`site/data/\`."

issue "[Map] Map in index.html with real legislators" "map" "$M1" "$TEAM_A" \
"**Owner:** map lead · **Due:** Dec 3

Hover shows the district's three legislators from \`legislators.json\`; click zooms and opens \`district.html?d=<n>\`."

issue "[Map] District profile page with pie chart" "map" "$M1" "$TEAM_A" \
"**Owner:** map lead · **Due:** Dec 5

Legislator cards linking to profiles; total raised; top organizational donors; pie chart of money by donor type; note on each legislator's campaign cycle."

issue "[Design] Apply the design: styles, header, footer, banner" "design" "$M1" "$TEAM_B" \
"**Owner:** design lead · **Due:** Dec 3"

issue "[Design] Legislator profile page" "design" "$M1" "$TEAM_B" \
"**Owner:** design lead · **Due:** Dec 5

Header; total raised; ranked top organizational donors; money by donor type; individual donors in aggregate; most connected legislators with cross-party ties flagged; space for the personal network graph."

issue "[Design] About page draft" "design" "$M1" "$TEAM_B" \
"**Owner:** design lead · **Due:** Dec 5

Why we built this; the team; data sources and snapshot date; how the numbers work; privacy; limitations; Claude Code disclosure."

# Phase 2: Ship (Dec 6 – Dec 7)
issue "[Data] Hand-check 10 legislators against the PDC website" "data" "$M2" "$YOU" \
"**Owner:** data lead · **Due:** Dec 6"

issue "[Map] Phone and accessibility pass: map and district pages" "map" "$M2" "$TEAM_A" \
"**Owner:** map lead · **Due:** Dec 7"

issue "[Design] Phone and accessibility pass: legislator, About, shared styles" "design" "$M2" "$TEAM_B" \
"**Owner:** design lead · **Due:** Dec 7"

issue "[Slides] Slide deck template and design" "presentation" "$M2" "$TEAM_B" \
"**Owner:** design lead · **Due:** Dec 6

Outline: why we built it → the data → how the network works → live demo → what we found → privacy and limitations → how we worked."

issue "[All] Draft slides for your own part" "presentation" "$M2" "" \
"**Owner:** everyone · **Due:** Dec 7"

issue "[All] Feature freeze and end-to-end check of the live site" "setup" "$M2" "" \
"**Owner:** everyone · **Due:** Dec 7"

# Phase 3: Present (Dec 8 – Dec 9)
issue "[All] Rehearsal with live demo and backup recording" "presentation" "$M3" "" \
"**Owner:** everyone · **Due:** Dec 8"

issue "[All] Present" "presentation" "$M3" "" \
"**Owner:** everyone · **Due:** Dec 9"

# Stretch (only after Dec 5)
issue "[Stretch] Donor profile pages" "stretch,design" "" "$TEAM_B" "Only after milestone 1 is done."
issue "[Stretch] ZIP code search" "stretch,map" "" "$TEAM_A" "Only after milestone 1 is done. ZIP codes can span several districts."
issue "[Stretch] Link to legislation (bill co-sponsorship)" "stretch,network" "" "$YOU" "Only after milestone 1 is done."
issue "[Stretch] Map shading by a measure" "stretch,map" "" "$TEAM_A" "Only after milestone 1 is done."

echo "Done."
