# HiggsFlow

A calm desktop board (Electron, React, TypeScript) where the whole path from an idea to a clip lives on one
Board of linked Nodes, and Higgsfield does the generating through its official CLI. The user's own Agents
can do everything on the Board that the user can.

## Read before you work

- [GLOSSARY.md](GLOSSARY.md): before naming anything in code, messages or documents. Use its terms and
  avoid the words it lists under _Avoid_.
- [docs/DESIGN.md](docs/DESIGN.md): before changing behaviour. It says how the app should behave, including
  what version 1 leaves out. What to build now is in the GitHub issues.
- [docs/PLAN.md](docs/PLAN.md): before starting a feature. It shows what can be built in parallel, where steps join and what to check first.
- [docs/adr/](docs/adr/): before touching storage, the Higgsfield connection, or how changes to a Project are made.
- [CONTRIBUTING.md](CONTRIBUTING.md): before pushing, releasing or hotfixing. It has the checks to run, the
  rules for a change and the exact release steps.

**Credits are real money.** Get the user's OK before each command that makes Higgsfield generate something.

Write code, documents, commits, issues and pull requests in English, whatever language the chat is in.

## GitFlow

Every change, documents included, starts on its own branch. `master` and `develop` change only through pull
requests with green CI.

| Branch | Starts from | Pull request into |
|---|---|---|
| `feat/…`, `fix/…`, `docs/…`, `chore/…` | `develop` | `develop` |
| release: `develop` itself | | `master`, then tag `vX.Y.Z` |
| `hotfix/…` | `master` | `master`, then `master` → `develop` |

1. Before the first edit, check the current branch. On `develop` or `master`, start a new one:
   `git fetch origin && git switch --no-track -c feat/24-short-name origin/develop`
   (`origin/master` for a hotfix).
2. Put the issue number in the name when there is an issue, and `Closes #<issue>` in the pull request.
3. Start commit messages with the type: `feat: …`, `fix: …`, `docs: …`, `chore: …`.
4. Bring a branch up to date by merging its base into it. Pushed history stays as it is: correct it with a
   new commit. Pull requests are merged with a merge commit.
5. Merge your own pull request into `develop` once CI is green. If CI fails, fix it.
6. Merge into `master` (a release or hotfix) only with the user's approval. Tell them what you want to release
   and wait for their answer. If they already told you to release it, that is the approval. Once CI is green,
   merge, then finish the release steps in `CONTRIBUTING.md`.
