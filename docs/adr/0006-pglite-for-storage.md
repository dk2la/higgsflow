# PGlite holds the boards, folders hold the media

Projects, Nodes, Links and history go into one PGlite database (Postgres running inside the app); images and videos stay normal files in a folder per Project. SQLite is the usual choice for a desktop app and is better proven, but the user ruled it out and may offer the app online later, where the same schema and queries would run on a Postgres server.

Consequences: PGlite allows one connection, so only the main process opens it; copying a Project's folder does not copy its Board, so there has to be an export; and its crash safety must be tested before anything depends on it.

Found while building on it: when PGlite cannot write its log, it does not report an error but never returns, and the app would freeze with it. The core therefore refuses Actions while the disk is almost full.
