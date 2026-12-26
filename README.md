# HiggsFlow

A calm desktop board for generating with [Higgsfield](https://higgsfield.ai): link texts, images,
videos, sounds and 3D models, and reuse what you like. Unofficial, not affiliated with Higgsfield.

**Status: clickable prototype.** Results and credits are fake, and nothing is spent. The models and their
settings are real if Higgsfield's CLI is installed; otherwise a few samples are shown.

## Run it

Needs macOS and Node.js 22.12 or newer.

```sh
npm install
npm start
```

For the real models, also run:

```sh
brew install higgsfield-ai/tap/higgsfield
higgsfield auth login
higgsfield workspace list            # then: higgsfield workspace set <id>
```

## Use it

- **Add a node** with the bar at the bottom, or double-click the board.
- **Link** by dragging from the dot on a node's right side to a dot of the same colour, or drop it on
  empty space to add the next node.
- **Keep** a result (✓) to make it an asset. Only assets pass through links.
- **Remove** a selected node or link with Backspace.

## Documents

- [Design](docs/DESIGN.md), [plan](docs/PLAN.md), [glossary](GLOSSARY.md) and [decisions](docs/adr/)
- [Contributing](CONTRIBUTING.md)

The Python CLI this repository used to hold is
[release v0.1.1](https://github.com/dk2la/higgsflow/releases/tag/v0.1.1).
