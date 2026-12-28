# PGlite holds the boards, folders hold the media

Projects, Nodes, Links and history go into one PGlite database (Postgres running inside the app); images and videos stay normal files in a folder per Project. SQLite is the usual choice for a desktop app and is better proven, but the user ruled it out and may offer the app online later, where the same schema and queries would run on a Postgres server.

Consequences: PGlite allows one connection, so only the main process opens it; copying a Project's folder does not copy its Board, so there has to be an export; and its crash safety must be tested before anything depends on it.

Found while building on it: when PGlite cannot write its log, it does not report an error but never returns, and the app would freeze with it. The core therefore refuses Actions while the disk is almost full.

A file and the row that refers to it cannot be saved in one transaction. The file is therefore written completely and renamed first, so a crash can leave an unused file but never a Result without one. Where a Project's folder is belongs to the database but not to the Activity, so undo never moves it.

Deleting a Project spans both as well: its folder goes to the system Trash, which no transaction can take back. The deletion is therefore written down with a fingerprint of what was exported. The folder is moved inside the transaction that removes the Project, as its last step, so a failed move changes nothing. When a crash comes between the move and the end of the transaction, the next start finds the folder gone, compares the Project with the fingerprint, and finishes. A Project that was changed since then stays, because the export would not hold all of it. When the end of the transaction fails without a crash, the core refuses changes to that Project until then, so that this does not happen.

The names of folders that went to the Trash are kept in a file in the HiggsFlow folder and not in the database. A restored backup brings back a database that knows nothing of them, and another Project with the same folder name would then seem to be the deleted one.

The window does not get paths or access to the disk. It asks for media by the id of a Result through the app's own protocol, `higgsflow-media:`, and the core finds the file, refusing whatever lies outside the Project's folder. A Result of several files has a folder of its own there. The window asks for one of them by the name the others call it, so that a 3D viewer finds them by itself, and gets only files that the Result lists.

What the window works out from such a file to show it, for example the still picture of a video or the shape of a sound, belongs neither in the database nor in the Project's folder. It is kept in the app's own folder under a hash of the file's path, size and date, so it is made again by itself when the file changes or the cache is deleted, and never has to be saved, exported or restored.

A Project file, the export this makes necessary, is a ZIP archive with `project.json` and the media, so its content can be reached without the app. Nothing in it is compressed: media would not get smaller, and an archive that cannot expand cannot fill the disk of whoever opens it. It has a version of its own, apart from that of the database. The Models are not in it, because they are the same for everybody and are read again on the other Mac.

The conversations of the chat are in the database too, but outside what the core records of a Project's rows. So they are in backups, and in neither the Activity, undo nor a Project file.

A killed app loses no confirmed change, but PGlite needs help to open again. It leaves its lock file `postmaster.pid` behind and refuses to open when a crash left that file empty, so the core removes it before opening. That is safe only because the app allows one running copy. A new database is created as `database.new` and renamed when complete, so a crash cannot leave half of one under its real name. The crash test (`test/crash`) checks this. It does not cover a power cut: PGlite does not force its data to the disk, so that may lose more.

One thing must survive a power cut too: that a Job is being sent, because a Job that seems not to have been sent could be paid for twice. PGlite was measured not to flush at a commit, and its `fsync` setting is off. Everything saved is in its log first, so the core flushes the files in `pg_wal` itself after a Job was saved as "sending" and before Higgsfield's CLI starts, and again when the Job was accepted. That takes about 50 ms. If it fails, the Job is not sent. All other changes go without it.

Backups are copies of the closed or idle database folder, not SQL dumps, so that restoring one is only putting a folder in place. Copying a folder of 40 to 200 MB takes 0.1 to 0.3 seconds, in which nothing may be written. During work the core therefore copies most of it beside the running Actions, and holds them up only to copy again what changed meanwhile. The copies take their full space on the disk, because Node cannot share it on macOS. A backup counts only when it opens: before one is offered, a copy of it is opened, upgraded and read. PGlite must never be given a damaged folder without its `PG_VERSION` file, because it would write a new, empty database over what is left.
