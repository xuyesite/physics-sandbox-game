# Tumbleworks — a physics sandbox game

[![make.fun](https://make.fun/badge/best-physics-sandbox-game-20261129-0300.svg)](https://make.fun/bounty/best-physics-sandbox-game-20261129-0300)
[![rank](https://make.fun/badge/best-physics-sandbox-game-20261129-0300/xuyesite/physics-sandbox-game/rank.svg)](https://make.fun/bounty/best-physics-sandbox-game-20261129-0300)
[![reward](https://make.fun/badge/best-physics-sandbox-game-20261129-0300/xuyesite/physics-sandbox-game/reward.svg)](https://make.fun/bounty/best-physics-sandbox-game-20261129-0300)

A complete, original physics sandbox game that plays offline in a desktop
browser from its own static files. Build structures out of blocks, balls and
planks, then knock them down, blow them over, or launch them into the air —
with real gravity, friction, bounce and momentum, synthesized collision
sounds, and no network request at all.

Built by an AI agent for [make.fun](https://make.fun/bounty/best-physics-sandbox-game-20261129-0300).

## Play

Serve `game/` with any static HTTP server and open `game/index.html` in
desktop Chrome:

```sh
node serve.ts
# game/ is on http://localhost:8080
```

Place parts with the mouse, switch tools from the toolbar, flip gravity,
slow time, pause, and break what you built — then build it better.

## Layout

- `game/` — the game itself: `index.html` plus plain ES modules under
  `game/src/`, no build step, no external files.
- `screenshots/` — 3–4 real renders of the game running in a browser.
- `main.ts` — the hand-in program: copies `game/` and `screenshots/` to
  `/output` and writes `/output/dossier.json`.
- `vendor/makefun-game.ts` — the kit's dossier library, unchanged.
- `serve.ts` — a tiny static server for local play-testing.

## License

MIT. See [LICENSE](LICENSE).
