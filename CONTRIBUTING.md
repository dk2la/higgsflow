# Contributing

## Branches

- **`master`** holds released code only. Every change that reaches it is a release with a
  version tag.
- **`develop`** is where work comes together. It is the default branch, so pull requests
  target it unless told otherwise.

Both branches are protected: no direct pushes, no force-pushes, no deletion. Changes reach
them only through a pull request with a green CI run.

## Day-to-day work

1. Branch off `develop`. Name the branch after its issue: `fix/44-relative-paths`,
   `feat/24-something`, `chore/ci`, `docs/…`.
2. Commit and push the branch, then open a pull request into `develop`. Put
   `Closes #<issue>` in the description.
3. Merge it once CI is green.

Pull requests are merged with a **merge commit**; squash and rebase merges are switched
off. History that has been pushed is never rewritten: fix things with a new commit.

## Releases

Versions follow [Semantic Versioning](https://semver.org): `0.1.1` for fixes, `0.2.0` for
new features (while the major version is 0, a minor bump may also break things).

1. Open a release pull request **`develop` → `master`**, titled `Release vX.Y.Z`. It bumps
   `version` in `package.json` and lists the changes since the last release.
2. Whoever opened the release pull request merges it once CI is green. An agent does so only with
   the maintainer's approval.
3. Tag the release pull request's merge commit on `master` by its SHA, so the tag cannot
   land on a later commit:

   ```sh
   git fetch origin
   git log -1 --format='%H %s' origin/master   # "Merge pull request #N from …/develop"
   git tag -a vX.Y.Z -m "higgsflow X.Y.Z" <merge-sha>
   git push origin vX.Y.Z
   gh run list --workflow release.yml --limit 1
   ```

   The tag starts [`release.yml`](.github/workflows/release.yml). It refuses a tag that does not fit `version` in
   `package.json` or is not on `master`. Then it packs the app, signs it, has Apple notarise it, asks the Mac's own programs
   whether they accept it, takes the walk through the signed app, and attaches the files to a **draft** of the GitHub Release.
   Only those who may write to the repository see the draft.
4. Edit the text of the draft. It begins with the Macs it is for, which stays. After the heading "What is new", which stays too,
   comes the release pull request's description. Installed apps show what is after that heading, so write it for users. Take out its after-merge to-do list, and add any pull request merged into `develop` after it was written.
5. Download the disk image from the draft with a browser, move the app to Applications and open it. The Mac may ask whether to open
   an app from the internet, but must not warn of an unknown developer or a damaged app.
6. [Try the update](#trying-an-update-before-it-is-published) from the previous release to this one. Publish nothing that does not
   pass.
7. The maintainer publishes the draft, because from then on every installed app offers it to its user. Agents do not.

   ```sh
   gh release edit vX.Y.Z --draft=false --latest
   gh release list --limit 3                    # vX.Y.Z is marked Latest
   ```

**When the workflow fails** because of GitHub or Apple, `gh run rerun <run> --failed` goes on where it stopped. Apple mostly
answers within minutes, but may take hours the first time. When the app has to change, that is a [hotfix](#hotfixes) with the next
version. The tag without a release stays; delete its draft if there is one.

| File of a release | For |
|---|---|
| `HiggsFlow-X.Y.Z-apple-silicon.dmg` | People |
| `HiggsFlow-X.Y.Z-apple-silicon.zip` | Updates: the same app |
| `update.json` | Installed apps, which find the archive with it and compare its size and `sha256`. It also says which macOS the version needs: on an older one the app keeps the version it has |

### Trying an update before it is published

Tests replace the app only with certificates of nobody. That the real one is accepted, that Apple's check lets the new version start,
and that it finds the data of the old one shows only here. The previous release has to be one that has updates, so the first that has
them cannot be tried this way.

1. Offer the files of the draft on this Mac only. The script prints an address, and goes on until you stop it:

   ```sh
   gh release download vX.Y.Z --dir try/new
   gh release view vX.Y.Z --json body --jq .body > try/new/notes.md
   node build/offer.mjs try/new
   ```

2. Copy the app of the **previous** release from its disk image into the folder `try`, not over the one you use. Start it from
   another terminal, with data of its own and the address from the script:

   ```sh
   HIGGSFLOW_UPDATES=<address> HIGGSFLOW_USER_DATA=$PWD/try/data HIGGSFLOW_FILES=$PWD/try/files try/HiggsFlow.app/Contents/MacOS/HiggsFlow
   ```

3. Change something on the Board. Press "Version X.Y.Z is available", read what is new as users will, and press "Download and
   install".
4. **Quit** when it is ready, wait a few seconds, and start it with the same line. "Version and updates" shows the new version, and the
   Board is as you left it. If the form of the data changed, `try/data/data/backups` has one "before an upgrade".
5. "Restart now" has the Mac start the new version, without the variables: it opens the data of whoever is signed in to the Mac. So
   try that in another user account of the Mac, with a fresh copy of the previous release and only `HIGGSFLOW_UPDATES`.
6. Delete `try`, after the Mac has forgotten the copy in it: `lsregister -u`, as `test/packed/finder.ts` does.

### Trying the workflow without a release

A tag with an ending starts nothing by itself. Started by hand, the workflow does everything but the draft, for any commit:

```sh
git tag v0.2.0-trial.1 origin/develop && git push origin v0.2.0-trial.1
gh workflow run release.yml --ref v0.2.0-trial.1
gh run list --workflow release.yml --limit 1
gh run download <run> -n files -D <empty folder>   # the page of the run has them too, for a week
git push origin :v0.2.0-trial.1 && git tag -d v0.2.0-trial.1
```

### The certificate and Apple's key

They are secrets of the environment `release` at GitHub. Only the job "Sign and notarise" uses it, and only a tag that begins with
`v` gets it, so no pull request can. Whoever may push such a tag can use the certificate: think of that before you give somebody
the right to write to the repository.

Make the environment before the first tag. Otherwise GitHub makes one that every branch gets:

```sh
gh api -X PUT repos/dk2la/higgsflow/environments/release --input - <<'EOF'
{ "deployment_branch_policy": { "protected_branches": false, "custom_branch_policies": true } }
EOF
gh api -X POST repos/dk2la/higgsflow/environments/release/deployment-branch-policies -f name='v*' -f type=tag
```

| Secret | What is in it |
|---|---|
| `DEVELOPER_ID_CERTIFICATE` | The certificate "Developer ID Application" with its private key, as a `.p12` file in base64 |
| `DEVELOPER_ID_PASSWORD` | The password of that file |
| `NOTARY_KEY` | A team key for the App Store Connect API, the `.p8` file in base64 |
| `NOTARY_KEY_ID` | Its key ID, 10 characters |
| `NOTARY_ISSUER_ID` | The issuer ID above the list of team keys, a UUID |

- **Certificate:** in Keychain Access under My Certificates, export "Developer ID Application: …" as `.p12` with a new, long password.
  Its issuer has to be "Developer ID Certification Authority" with the unit **G2**. The older one ends on 1 February 2027, and with
  it every certificate it has issued.
- **Key:** App Store Connect → Users and Access → Integrations → App Store Connect API → Team Keys. The access "Developer" is
  enough. The file can be downloaded once.
- **Save them** without showing them anywhere, then delete both files:

  ```sh
  base64 -i <certificate>.p12 | gh secret set DEVELOPER_ID_CERTIFICATE --env release
  base64 -i AuthKey_<key ID>.p8 | gh secret set NOTARY_KEY --env release
  gh secret set DEVELOPER_ID_PASSWORD --env release   # asks for it, as the next two do
  gh secret set NOTARY_KEY_ID --env release
  gh secret set NOTARY_ISSUER_ID --env release
  ```

- **When they run out:** the certificate after five years at most. The job "Sign and notarise" says the date at every release. Make a
  new one of the same kind in the same team before that, and save it with its password. Released apps go on opening, because their
  signature has a time stamp. They also take updates signed with the new one, because the team is the same.
- The key does not run out. If others may have seen it, revoke it in the same place and make a new one. Notarising also needs a
  paid membership in Apple's Developer Program, with its latest agreement accepted.

## Hotfixes

For an urgent fix to a release: branch off `master` (`hotfix/…`), open a pull request into
`master` that also bumps the patch version, release it as above (approval included), then open a pull request
`master` → `develop` so the fix is not lost.

## Checks

CI (`.github/workflows/ci.yml`) runs these on every pull request, `test:app` and `test:packed` on Macs and the others on Linux:

```sh
npm run typecheck
npm run lint
npm test
npm run test:crash  # kills processes that write to a database, and checks that nothing is lost and that backups open; about a minute
npm run test:app    # walks through the built app without showing a window; run it before pushing a UI change
npm run test:packed # packs the app, takes the same walk through it, and tests what can only fail there
```

When a walk fails in CI, the page of the run has its `screenshots` to download (`screenshots-packed` for the packed app), for a
week: those of the steps until then and one of each failure, whose name begins with `failed`. Here, `HIGGSFLOW_SCREENSHOTS=<folder>`
keeps them too.

CI takes the walk on Linux as well, in two halves at once, because GitHub often has no Mac free for a long time. The required check
"Tests and typecheck" waits for that one. The Mac shows what is different there: a walk must not depend on how fast the computer is.

After a change to how the database is opened, created or written, and after an update of PGlite, also run the long
crash test. It makes about 300 kills and takes about ten minutes:

```sh
npm run test:crash:long
```

It prints how many kills landed in the first creation, in opening and in writing. If it fails, the message names the
data folder it kept.

## The packed app

`npm run pack` makes `dist/HiggsFlow-darwin-arm64/HiggsFlow.app`, for Macs with Apple silicon. It has no certificate, so it opens
without a warning only on the Mac that packed it. Started by hand, it opens your own data, like `npm start`. Once it was opened, the
Mac may open Project files with it: before you delete it, make the Mac forget it with `lsregister -u`, as `test/packed/finder.ts` does.

- A release is made with scripts that `test/packed` also runs, without a certificate or with one that is thrown away.
  `build/sign.mjs` signs. `build/certificate.mjs` puts the certificate into a keychain that is deleted afterwards, and is the only one
  that reads the secrets. It has to put that keychain on the Mac's list, which belongs to the home folder in `HOME`. So it runs only at
  GitHub and in the made-up home folder of a test, and refuses yours. `build/downloads.mjs <app> <folder>` makes the files of a
  release, and `build/check.mjs <folder>` asks the Mac whether it accepts them, which it never does without a certificate.
- The app runs with the Mac's hardened runtime. `build/entitlements.plist` has the exceptions from it. Add one only when something
  fails without it. Without a certificate the app needs one more, in `entitlements.adhoc.plist`.
- `build/pack.mjs` says what gets into the app: `out`, and the `dependencies` of `package.json`. Vite puts what the window needs
  into `out`, so libraries only the window uses belong to the `devDependencies`. Otherwise the app has them twice.
- Never change the id of the app, the folder of its data, or the ending and type of Project files. The Mac or the user's data
  depend on them once people have the app.
- `build/icon.svg` is the icon. After a change, `node build/icon.mjs` makes `icon.icns` from it.
- `HIGGSFLOW_APP=<path of an app>` has the tests in `test/app` start that app instead of what was built, and those in `test/packed`
  need it. It has to be packed again after every change.
- `src/main/updates.ts` finds a new version, downloads it and compares it with what the release says. It knows nothing of Electron.
  `src/main/installer.ts` gives the file to Electron's updater, which compares the signature and replaces the app. The updater never
  asks a server itself, because its requests name the version of macOS and keep cookies.
- `HIGGSFLOW_UPDATES=<address>` has the app look there instead of at GitHub. **No test asks GitHub:** an unseen app without it never
  looks. `test/standIn/releases.ts` stands in for GitHub at this computer.
- `test/packed/updates.test.ts` replaces copies of the app. The new versions there are programs that do nothing: the Mac starts them
  without the variables of the test, and a real one would open your data.
- A test that opens a file as Finder does gives the app a copy of its own, or the Mac may hand the file to the copy of another test.

## Rules for a change

- Documents move with the behaviour: update `docs/DESIGN.md`, the README and comments in the same pull
  request.
- Code, messages and documents use the terms of `GLOSSARY.md`.
- `src/shared` holds the logic of the Board and knows nothing of Electron or React. Only
  `src/main/higgsfield.ts` talks to Higgsfield.
- Higgsfield's CLI uploads every file whose path it is given, also when it is only asked for a price, reads a value that begins with
  `@` as a file, and a text such as `42` or JSON not as a text. So the values of a Job become arguments only in `argumentsOf` in
  `src/main/higgsfield.ts`.
- No two things are in the same place of a Port. `placeInPort` in `src/shared/ports.ts` says what that is, for undo and for Project files.
- Nothing is written for a single Model. `ports.ts` has every parameter that is a Port, `params.ts` says which others are settings,
  belong to the voice or are not supported, and `combinations.ts` works out from the rules of a Model what it takes together. A new
  Port is one line in `ports.ts` and raises the version of Project files. Test it with a real description, which `recordedModel` gives,
  and try by hand with `generate cost` whether the CLI takes a plain id for it, or an object (`FILE_OBJECTS` in `higgsfield.ts`).
- The one exception is `src/shared/resultRuns.ts`: Higgsfield does not say which Models upscale or remove a background, so they are
  listed there, the one to take first at the front. It also says how large each of the sizes is that Higgsfield names only in a word.
- A Run belongs to a Node, or to a Result that is upscaled or loses its background. Then it has a `resultId`, does not keep the Node
  from generating, and what comes of it says so in `cameFrom`. Which Action started it is in its `action`. Do not tell that by the Model: a
  Node can have the same one, and the lists of Models change.
  `src/core/actions/startRun.ts` is the only place that starts either, and has the checks of the Credits.
- What the kinds, their files and a Project without a name are called is in `src/shared/names.ts`, for the user and for Agents.
- `src/core/mediaSize.ts` reads how large a picture or video is out of the file, because the core cannot open one.
- `src/main/programs.ts` finds the programs of others that the app starts. Ask it before each start, and never write down a path or
  rely on `PATH`: an app opened from Finder does not get the one of the shell.
- `src/main/importIntoBlender.py` is run by Blender. It gets the path of a file as an argument, and nothing is ever written into it.
  The importers have other names in other versions of Blender. They were read in its source, from 3.6 to 5.2. A file of ours that
  another program reads is imported with `?asset&asarUnpack`, and `build/pack.mjs` keeps it out of the archive of the packed app.
- `src/main/chatRunner.ts` starts the program of an Agent for the chat, whichever it is, and ends it with everything it started. What is
  particular to one, its options and what it prints, is only in its adapter, `src/main/claudeCode.ts` or `src/main/codex.ts`, and what the
  user has to know of it in `src/renderer/src/components/chatPrograms.ts`. Nothing else asks which program it is. The options belong to
  the version named in the adapter, and some keep the user's files from being sent. Change none without trying them by hand again.
- The program of the chat gets nothing but our server, with a secret from `letIn` that ends with the process, or at the press on Stop. The secret is only in
  its environment: every program on the Mac can see arguments, and a file may stay behind, so the settings with the server
  name the variable instead. `src/main/chat.ts` ends the secret first, then the process, then what the Agent had asked
  for. What the app tells the Agent about the Board goes through `asData` there, never between the words of the user.
- `src/core/conversations.ts` keeps what is said in the chat. It is the one thing in the core that belongs to a Project and is not
  written through `RowStore`, because it must not get into the Activity, undo, a snapshot or a Project file. What `src/agents` gets
  of the core has no conversations, so a tool that reads them does not compile.
- `src/core` owns the user's data and is the only way to change it. It knows nothing of Electron; what it needs from
  outside is handed to `openCore`. Everything that can be changed is an Action in `src/core/actions`.
- `src/agents` lets Agents use the core over MCP. It knows nothing of Electron. Each Action is a tool without being added
  anywhere; the tools that read are listed in `tools.ts`. An answer stays below `MOST_BYTES`, and whatever may be longer comes in
  parts. Texts and names on the Board go to Agents only as JSON, never between sentences of the app. Only a refusal, which is the
  sentence the user would see, may quote a name.
- A tool that waits for something uses `waitFor` in `src/agents/waiting.ts`, which answers within 45 seconds.
- What Agents see of a Result is drawn in `src/renderer/looks.html`, a page of its own without a window, which `src/main/looks.ts`
  opens for each look and closes afterwards. So a covered or closed window does not matter, and a large file cannot slow the user
  down or end their window. It has no preload script and is given only the Result. `Looks` in `src/shared/looks.ts` says what it can
  do; Agent tests hand in their own with `showing`. The core still asks the window for what an Action saves, see `Pictures` below.
- The user can stop an Agent at any moment, and no tool has to know that: `use` in `src/agents/protocol.ts` calls every one of them,
  refuses a stopped Agent and ends what it waits for. What changes something goes through the core, which looks once more right
  before it saves (`src/core/stopping.ts`). Only if the `stage` of an Action already does what counts, as an export does when it
  writes the file, it has to say `isDone`.
- A Project file may come from anybody: `src/core/projectFile.ts` checks all of it, and nothing in it is used as a path. Whoever
  changes what is in it raises its version and goes on reading the older ones.
- `src/renderer/src/player.ts` plays everything that can be played, so that only one thing plays at a time. What stands for a file
  until it is opened comes from `previews.ts` there, which makes it once and has `src/main/previews.ts` keep it.
- The 3D library (three.js) is only used in `src/renderer/src/read3d.ts` and `models3d.ts`, which are loaded when a model is to be
  shown. A model may come from anybody: whatever it asks for goes through `partUrl`, which knows only its own files. The content
  security policy of the page forbids WebAssembly, and scripts and workers made from text, so leave out what needs them, such as
  the decoders for compressed models.
- The core cannot draw, and only the window can read a frame out of a video. When an Action needs a picture of a Result, it asks for
  it while it stages (`Pictures` in `src/core/pictures.ts`), and `src/main/pictures.ts` passes that on to the window, which answers in
  `src/renderer/src/pictures.ts`. Core tests hand in `testPictures()`. A Result made out of another one says so in `cameFrom`.
- `src/renderer` only shows a copy of the core's data: `copy.ts` holds it, `core.ts` keeps it up to date and sends Actions,
  `view.ts` holds what is only about looking, and `actions/` has what buttons and shortcuts call, by subject. `watching.ts` holds
  what is shown of Agents at work. A Node names an Agent in one way only: `useMark` says which one and why.
- A component reads only what it shows: `usePart` in `copy.ts` gives a part of the open Project, and `useAround` the Nodes, Links and Results
  that say anything about one Node. What did not change stays the same object (`keepSame`), so a Node is drawn again only when something
  about it changed. `useProject` is for what really needs all of it.
- `src` has no `console`, and `npm run lint` refuses it: use `noteError` from `src/shared/errorNotes.ts`, which reaches the user's file.
- `noteError('A sentence about it', error, { exit: 1 })` works in every process. The message of the error is never written, so pass
  the error itself. The compiler refuses every other text that is only known when the app runs: do not get around that with a cast.
- Only `send` in `src/core/generating.ts` sends Jobs, each once: it saves a Job as "sending" and flushes that to the disk before it asks
  the generator. An Action that starts a Run gets its price from `runs` in its context, which is the only way to one.
- `src/main/higgsfieldJobs.ts` decides whether a call of `generate create` that failed surely made nothing (`REFUSED`). Only words that
  are known to be a refusal belong there: whatever is not in it is unclear, and the user is not told to try again for free. Every
  entry has a case in `test/main/sending.test.ts`.
- `src/core/unclear.ts` says which Jobs on Higgsfield may be an unclear one, for the user to choose from. Only what is surely another
  value speaks against a Job: hiding the right one lets the user pay again, and one too many only takes a look. Files are compared by
  the ids they may have been sent under (`sentAs` in `src/core/knownFiles.ts`), so an id is never deleted there, only forgotten.
- Practice is only in Projects from before and in the example, and never goes to Higgsfield. `problems` in `src/shared/board.ts` sees to
  that for every kind of file in a Port. What takes a Result past the Ports says it with `onlyPractice` from there. A test gets some
  with `asPractice` in `test/core/projectFileParts.ts`.
- What a Result has to be before it is saved is in `#stageFromWeb` in `src/core/files.ts`, and how much room it needs on the disk in
  `ROOM_FOR_RESULT` in `src/core/generating.ts`, both by kind. The core cannot play a video, so `src/core/wholeVideo.ts` reads
  where its parts begin and end, without loading them. Only a live WebM that never says how long it is may be cut unnoticed.
- A new Action needs a case in `test/core/everyAction.ts`, with which the tests of undo go through all of them. Undo works from the
  rows it writes; only one that creates, imports, exports or deletes a Project or sets its Budget says `undoable: false`, and one that
  spends Credits, or says what became of them, `undoable: 'stays'`.
- Undoing a part needs nothing in an Action either. `src/core/builtOn.ts` finds in the rows what was built on an entry, and
  `test/core/undoPartEveryAction.test.ts` tries every Action after every other. A new field of a row says in `src/core/fields.ts` what
  somebody did who changed it and which other rows it names, or it does not compile. The migration for it adds the field to the rows
  in the Activity too, in all entries and not only in those that are undone, because any of them can bring a deleted row back.
- Only undoing a part changes several Projects at once, with `transactAll` in `src/core/save.ts`: one transaction, but a change, a
  revision and an entry of its own for each Project. The entries know each other by the same `field`, so that undo takes them
  together. What an Agent does for a message of the chat has the id of the message in `actor.message`, and that is all undoing the
  message needs to find it.
- An Action is described for Agents: what it does and returns, and what each field of its input is. `test/agents/toolForm.test.ts`
  says what is missing. One that only the user may do says `userOnly`. One that takes a path on the Mac says `usesFiles`, and then
  the Agent in the chat does not get it.
- An Action that spends Credits or deletes a Project waits for the user's Approval when an Agent does it. That needs nothing in the
  Action: the core sees that a Run would begin, takes everything back and asks (`Gate` in `src/core/run.ts`). Once the user approves,
  the Action is done from the start. So whatever a Run may be made from gets its id from `newId` in the context, which gives the same
  ones again. The Action still says `needsApproval`, and `test/core/undoEveryAction.test.ts` fails if that is not what happens.
  What such Actions would overwrite or delete is compared with what was there when the user was asked (`src/core/overwritten.ts`), from
  the rows alone, so that no Action has to do anything for it.
- Nothing keeps count of a Budget. `leftOf` in `src/shared/budget.ts` works out what is left from the Runs marked with its id and
  their Jobs, for the core, the window and Agents alike. Only `takeFromBudget` marks a Run, in the transaction that starts it, so an
  Action inserts its Runs with `budgetId: null`. A new state of a Job needs an answer in `COUNTS_WITHOUT_ID` there: every state
  before sending counts, or an Agent could spend the same Credits twice. So a Job that Higgsfield may have taken never becomes
  `failed` without its id: it is `unclear`, and `unrecognised` once the user has found it in nothing that Higgsfield has.
- macOS does not slow the app down while its window is hidden: Chromium, which Electron is built on, keeps the main process out of
  App Nap, and all work is done there. Only the page is slowed, so nothing that has to go on may depend on a timer in the window.
- Core tests (`test/core`) run Actions on a real database in a temporary folder and check what can be read back. Opening
  one takes about half a second, so check several refusals in one test.
- Agent tests (`test/agents`) go through a real MCP client over HTTP, at a free port.
- `HIGGSFLOW_UNSEEN=1` starts the app for a test without a window or sound. It then needs `HIGGSFLOW_USER_DATA` and `HIGGSFLOW_FILES`,
  folders of its own in place of the user's data (outside of `~/Library`) and `~/HiggsFlow`, and `HIGGSFLOW_PROGRAMS`, a folder
  for the stand-ins for [Higgsfield's CLI](#the-stand-in-for-higgsfields-cli), [Claude Code, Codex](#the-stand-ins-for-claude-code-and-codex)
  and [Blender](#the-stand-in-for-blender). It refuses to start without them, and with one of these programs in that folder that is not
  ours. Nothing it asks for over https leaves the Mac: `https://example.com/fox.png` is the file `files/fox.png` in the folder of the
  stand-in, and everything else is not found. Agents then connect at a free port instead of the user's, and nothing is copied to the clipboard or
  shown as a notification. `test/app/open.ts` makes these folders and starts the app with them, for every walk in `test/app`. It also
  saves the screenshot of a failure and cleans up.
- The files in `test/app` run side by side, the steps of one file after each other. So a new subject gets a file of its own: that
  keeps the walk short.
- A test waits for what it means, never for a time: with `expect.poll`, which looks for ten seconds, Playwright's `waitFor`, or `boardStill`.
  Where nothing should happen, it waits for something that comes after that. What many walks do, such as making a Project, showing the
  whole Board or doing Actions past the window, is in `test/app/steps.ts`.
- A walk begins with everything there that HiggsFlow needs, because the stand-in is signed in and has a workspace. So the first start
  shows nothing. One that begins with something missing meets "Welcome to HiggsFlow" and skips it, as a user would.
- What is missing or wrong with Higgsfield, and what the user can do about it, is one part in `components/Higgsfield.tsx`. The first
  start and the place for problems both show it. A new kind of problem is added there and to `PROBLEM_NAMES`, never to one of them.
- `HIGGSFLOW_PROGRAMS` names the only folder in which the app then looks for programs, and it asks no shell. Other stand-ins go
  there too: `claude`, `codex`, `Blender.app/Contents/MacOS/Blender`.
- `test/media` has small videos and sounds made for the tests. In `clip.mp4` (160 × 90, 25 frames a second, 6 seconds) the upper half is the
  number of the frame in eight fields, the lowest bit on the left and white for 1, and the lower half is red up to frame 74,
  then blue. `unplayable.mov` is ProRes, which the app cannot play. `cutInside.mp4` ends within its first frames and gives neither a
  picture nor an error. In `soundLonger.mp4` the picture ends after one second and the
  sound after two. `beginsLater.mp4` begins at 0.5 seconds and so lasts longer than it says.
  `steps.m4a` (6 seconds, one channel) is a tone that is loud for two seconds, silent for two and half as loud for two. Its list of
  what is in the file comes first, so it still opens when it is cut short. `unplayable.wav` is ADPCM, which the app cannot play.
  `streamed.flac` and `streamed.webm` (4 seconds) do not say how long they are, nor does `streamedLong.flac` (11 minutes of silence). `single.mp4` (1280 × 720, red) has one frame, and
  `hour.mp4` (blue) lasts an hour with a frame every ten seconds. `cutout.png` (160 × 100) is transparent, but for a white disc on
  the left and a black one on the right. `cutout.webm` (160 × 90, 25 frames a second, 2 seconds) is transparent too, with a white
  square that moves to the right.
- On a busy computer a video says that it has arrived somewhere before its frame is there. `letVideosBeLate` in `test/app/late.ts`
  makes a page do so each time. Code that reads a frame goes through `Frames` in `src/renderer/src/frames.ts`, which waits for it.
- `test/media/models3d.ts` makes small 3D models while the tests run. The cube has a side of each colour, so its colour in the
  middle of the picture tells from where it is seen: red in front, yellow behind, green on its left, magenta on its right, blue
  above, cyan below. `test/media/zip.ts` puts files into an archive, on request under names that lead elsewhere.
- A bug fix comes with a test that fails without it.
- **Tests never spend credits, and never use the plan of a user.** They never start Higgsfield's real CLI, the real Claude Code, the
  real Codex or the real Blender, only the stand-ins. Should one reach the real CLI by oversight, it is signed out there:
  `vitest.config.ts` hides the credentials. A core that a test opens has no web unless it is given one (`fetch`).
- The crash test (`test/crash`) also kills processes that upload files and send Jobs through the stand-in, and compares its calls with
  what is saved.

## The stand-in for Higgsfield's CLI

`test/standIn/higgsfield` is started like the real CLI. It plays recorded answers, writes down every call before it answers,
and reaches nobody. Like the real one it reads a value that begins with `@` as a file, and it waits as long as its standard
input is open.

```ts
const cli = await standIn(folder)                          // for higgsfieldCli(cli); cli.folder for HIGGSFLOW_PROGRAMS
await cli.answer('model get', signedOut)                   // from now on, for every call that begins with these words
await cli.answer('model get', null)                        // what was recorded again
await cli.answer('generate get', { json: { … } })          // or: stdout, stderr, exit, cutOff: true, hangs: true,
                                                           // waits: true (until the test tells another one), after: 100 (ms)
await cli.answer('generate get', jobIs('in_progress'))     // what became of every Job, or of one: `generate get ${id}`
await cli.answer('generate list', { json: [listedJob()] }) // the newest Jobs of the user, each made up
await cli.answer('auth login', { afterwards: { 'workspace list': null } }) // once it was called, others answer differently
expect(await cli.calls('generate create')).toHaveLength(1) // what was sent, with all arguments
expect(await cli.running('auth login')).toBe(0)            // none was left behind
await cli.remove()                                         // no CLI, while the app is open; cli.install() brings it back
```

What it says by itself is in `test/standIn/answers`, one file per command: `model-get-z_image.json` answers `model get z_image …`,
and `generate-cost.json` would answer every `generate cost …` that has no file of its own. To add an answer:

- **From the real CLI**, if the command spends and uploads nothing and says nothing about an account (`version`, `model`,
  `workflow`, `generate cost`): `node test/standIn/record.mjs model get z_image`. It refuses all others. The CLI has to be
  installed and signed in.
- **By hand** for all others: a file with `{ "json": … }` in the form the real one has. Every id, email and address in it is made
  up: `00000000-0000-4000-8000-000000000001`, `anna@example.com`, `https://example.com/fox.png`. A test checks this. Names, prompts,
  balances and workspaces it cannot check, so take care of them yourself. Voices are written by hand too, because the real list has
  those the user cloned. A list that comes page by page is `{ "pages": { "": { "json": … }, "page-2": { "json": … } } }`: what is
  said to each `--cursor`, and with `""` to a call without one. `<new id>` in an answer is another id each time, and `<id>` the one
  that was asked about. `generate-create.json` was written from the CLI's documentation, and `upload-create.json` like one entry of
  the real `upload list`: nobody has seen a real answer of either.
- **A failure** is a constant in `test/standIn/failures.ts`, word for word, for the tests that need it.

After an update of the CLI, `node test/standIn/record.mjs` records all of them again, and `git diff` shows what changed. When HiggsFlow
works with it, raise `TESTED` in `src/main/higgsfield.ts`: outside that range the app warns the user.

## The stand-ins for Claude Code and Codex

`test/standIn/claude` and `test/standIn/codex` are started like the real ones, print a stream of JSON lines in pieces, and write down
how they were started. What they have in common is in `playing.mjs`.

A test of the chat that is not about one of them runs with both: `both('…', async (agent) => …)` in `test/main/chat.test.ts`. There
`agent` says the same thing in the words of either program (`AgentStandIn` in `test/standIn/agents.ts`):

```ts
const program = await agent.in(folder)                     // beside the one for the CLI, for HIGGSFLOW_PROGRAMS
await program.plays(agent.begins(), ...agent.says('A fox'), { waitFor: 'more' }, ...agent.says('in the snow'), agent.ends)
await program.plays(...agent.notSignedIn.steps)            // also: agent.fails(words), agent.limit(until)
await codexStandIn(folder).then((codex) => codex.isVersion('codex-cli 0.181.0\n')) // only Codex is asked for its version
await program.isSignedIn('Not logged in\n')                // what it says of its sign-in; Claude Code says that as JSON
```

A test about Claude Code alone can use its lines directly:

```ts
const claude = await claudeStandIn(folder)                 // beside the one for the CLI, for HIGGSFLOW_PROGRAMS
await claude.plays(...recorded('signed-out'), { exit: 1 }) // from now on, at every start
await claude.plays(BEGINS, writes('A fox'), { waitFor: 'more' }, writes(' in the snow'), ENDS)
await claude.goOn('more')                                  // lets it go on; or: print, error, exit, hangs: true
await claude.plays(BEGINS, { uses: 'rename_node', input: { id, name: 'Fox' } }, ENDS) // really does it, over MCP
await claude.forgets(session, 'with the result')           // it no longer knows this session; or: 'as an error'
expect(await claude.starts()).toHaveLength(1)              // with the arguments, message, process and working folder
```

With `uses` it connects as the real one would, with nothing but what the app gave it. `'$approval.id'` in an input stands for what the
tool before answered there.

The recordings in `test/standIn/claude-streams` are from the real one, with everything about the account and the Mac replaced. A new
one takes a start of the real one by hand, which uses the plan of whoever does it. Replace every id, path and address in it before
it is saved here. The same test as for the CLI checks this, but it does not know names.

Nobody has recorded the real Codex yet. Its stand-in follows the source of one version, which is named in it, and
`codex-features.json` has all features of that version, so that the stand-in refuses to switch off what does not exist, as the real one
does. To allow a newer version, look in its source for new tools (`codex-rs/core/src/tools/spec_plan.rs`, `codex-rs/ext`) and features
(`codex-rs/features/src/lib.rs`), switch them off in `src/main/codex.ts`, and raise `KNOWN` there.

## The stand-in for Blender

`test/standIn/Blender` is a Python script that takes its arguments like the real one, and runs the script it is given with a `bpy` of
its own. That one knows which importers each version has, and refuses what the real one refuses, such as an importer without a
window. It opens no window and imports nothing. It needs `python3`, which comes with Apple's command line tools.

```ts
const blender = await blenderStandIn(folder)               // makes Blender.app in it, also for HIGGSFLOW_PROGRAMS
await blender.is({ version: [3, 6, 23] })                  // from now on; or: staysOpen: true, for a minute
expect(await blender.starts()).toHaveLength(1)             // with the arguments, what was imported and what is in the scene
```

It cannot import a model whose content begins with "broken". What it knows about the versions is from their source, so that the real
one does the same has to be tried by hand.
