# Build on Higgsfield's CLI instead of our own API client

HiggsFlow began as a Python CLI with its own client and model catalog for Higgsfield's API. The catalog was read from documentation pages, and within two months it lacked 19 of 102 endpoints and its builder crashed on the current docs. The desktop app therefore calls Higgsfield's official CLI, which reports the current models, settings and rules, and spends the credits of the user's subscription. The old CLI was removed from the repository; release `v0.1.1` and its tag keep it, with ADRs 0001 to 0004.

Consequences: the user has to install the CLI and sign in; a change to its output can break us, so only `src/main/higgsfield.ts` talks to it, and the answers recorded for its stand-in (`test/standIn`) can be recorded again to see what changed; and paying with the separate API balance will need a second connection later.
