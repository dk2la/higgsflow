# PGlite holds the boards, folders hold the media

Projects, Nodes, Links and history go into one PGlite database (Postgres running inside the app); images and videos stay normal files in a folder per Project. SQLite is the usual choice for a desktop app and is better proven, but the user ruled it out and may offer the app online later, where the same schema and queries would run on a Postgres server.

Consequences: PGlite allows one connection, so only the main process opens it; copying a Project's folder does not copy its Board, so there has to be an export; and its crash safety must be tested before anything depends on it.

Found while building on it: when PGlite cannot write its log, it does not report an error but never returns, and the app would freeze with it. The core therefore refuses Actions while the disk is almost full.

A killed app loses no confirmed change, but PGlite needs help to open again. It leaves its lock file `postmaster.pid` behind and refuses to open when a crash left that file empty, so the core removes it before opening. That is safe only because the app allows one running copy. A new database is created as `database.new` and renamed when complete, so a crash cannot leave half of one under its real name. The crash test (`test/crash`) checks this. It does not cover a power cut: PGlite appears not to force its data to the disk, so that may lose more.
