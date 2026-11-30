# How we work

## The one rule

**Never commit directly to `main`.** Merging to `main` republishes the live site, so `main` must always work.

## Every task, step by step

1. **Pick your issue** on the Projects board and move it to *In progress*.
2. **Get the latest code:** switch to `main` (bottom-left corner of VS Code) and click *Sync*, or run:
   ```
   git checkout main
   git pull
   ```
3. **Make a branch for this task**, named by area:
   ```
   git checkout -b map/click-to-zoom
   ```
   Prefixes: `data/`, `net/`, `map/`, `ui/`, `docs/`, `slides/`.
4. **Work and commit** whenever something small works:
   ```
   git add .
   git commit -m "Zoom to district on click"
   ```
5. **Preview the site locally** before you push:
   ```
   cd site
   python -m http.server
   ```
   Open <http://localhost:8000>.
6. **Push your branch:**
   ```
   git push -u origin map/click-to-zoom
   ```
7. **Open a pull request** on GitHub. Write `Closes #<issue number>` in the description so the issue closes when it merges.
8. **Review:** one teammate approves. If you changed someone else's files, GitHub automatically asks them.
9. **Merge**, then start the next task from step 2.

## How we avoid overwriting each other

- Each person owns separate files (see `.github/CODEOWNERS`). A change to your files can't merge without your approval.
- Shared files have one owner: `site/css/` and `site/js/common.js` (design lead), `docs/data_contract.md` and `site/data/` (data lead). Ask the owner instead of editing them yourself.
- Pull from `main` at the start of every work session.
- Keep branches small and merge within a day or two.
- Never use `git push --force`.
- If you hit a merge conflict in someone else's file, ask them before resolving it.

## Privacy

- `data/raw/` and `data/interim/` are in `.gitignore` and are never committed.
- Nothing with an individual donor's name, address or employer goes into `site/data/`.

## Claude Code

- Commit before asking it for large changes, so you can roll back.
- Use it only on your own task branch.
- Read what it changed before opening a pull request. Your reviewer should be able to understand the code.

## Decisions

Any choice that affects someone else (a field name, a color, a page address) gets one dated line in `docs/decisions.md`.

## Page addresses

`index.html` · `district.html?d=36` · `legislator.html?id=leg-1002` · `network.html?highlight=leg-1002` · `about.html`
