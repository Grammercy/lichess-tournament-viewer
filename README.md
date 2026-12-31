# Lichess tournament viewer

A minimal Lichess-style board wall for Arena and Swiss tournaments. Paste a tournament link or ID to load every game, including completed games, into one grid. There is no game limit or pagination. Boards outside the viewport render when approached to keep large tournaments responsive.

Open the viewer on [GitHub Pages](https://grammercy.github.io/lichess-tournament-viewer/) or [ChatGPT Sites](https://lichess-tournament-viewer.aralani.chatgpt.site). Arena tournaments open on Playing. Swiss tournaments open on Current round, where completed games stay visible below ongoing games until the next round starts. The final round remains visible after the tournament ends. Completed cards have subdued boards, a result label, and a Won badge beside the winner. Choose All games or Finished to view earlier results.

A loading screen appears immediately after submitting a tournament and stays visible until the first game in the current filter arrives. If loading finishes without any matching games, the viewer shows the empty state.

After an Arena or Swiss tournament finishes, **Import to study** appears beside the tournament name. Choose a study name and visibility, sign in with Lichess, then choose **Import all games**. Selecting a player in the standings or using player search limits the import to that player's matching games and changes the action to **Import filtered games**. The dialog shows the matching count, and sign-in preserves the selection. Game tabs do not limit the import. The import downloads tournament PGN and preserves moves, tags, custom positions, variants, and clock comments. Each imported game becomes a chapter. Imports with more than Lichess's 64-chapter limit create numbered studies automatically. The import shows progress and links to each study. A partial import can retry the remaining games in the same study; a lost write response asks you to check the studies before starting another import.

Study imports use Lichess OAuth with PKCE and request only `study:write` permission. The pending sign-in and chosen tournament settings use session storage for the redirect. The access token stays in memory and requests go directly to Lichess; the viewer's server never receives the token. Display cookie preferences do not affect sign-in. Reloading the viewer requires signing in again for a new import. Viewing tournaments still requires no account.

Tournament details, full player rankings, and lightweight game discovery start concurrently. Games that arrive before the details are confirmed are buffered, then displayed immediately. Ongoing games subscribe to live updates as soon as they arrive, and their move histories and clocks load before finished-game histories. Finished histories load in background batches of up to 32 games, with pairing discovery taking priority between batches. Boards show "Loading position…" until their position arrives. The grid fills without waiting for the rankings; once those arrive, the cards reorder by tournament rank. Switching tournaments cancels the requests, and an Arena ID that resolves to a Swiss tournament restarts them together.

Games are ordered by the highest-placed tournament participant in each pairing: a game with #1 comes before a game whose best participant is #2. Arena and Swiss use the full tournament results stream to include ranks beyond the first standings page, and refresh those ranks with tournament information. Lichess's Swiss exports omit round numbers, so the viewer infers the current round from repeated players and gaps between games. Swiss always puts ongoing games first, then applies rank within ongoing and completed games. Arena applies rank first in every filter. When several games involve the same highest-placed participant, ongoing games come first, then newest games.

Active boards receive positions, clocks, and results through Lichess's public WebSocket, using the same `fen` and `finish` messages as Lichess's own mini-game boards. Moves render on the next animation frame, and live clocks count down between updates. Games stay in Playing until Lichess confirms a result, even when a stale clock estimate reaches zero or the tournament uses a zero-second initial clock with increments. Positive fractions display at least one second. Each connection watches up to 16 games, with additional connections for larger tournaments. Lichess adds subscriptions cumulatively, so a connection is replaced before new subscriptions could evict a game still playing. Third-party clients must use `/api/socket`; `/socket/v5` is reserved for Lichess. Connections automatically reconnect and restore their subscriptions. They pause while the tab is hidden and resume when it becomes visible. On tab return or socket reconnection, the viewer refreshes tournament information and exports every game still awaiting a result, including games in an ended tournament. Every 30 seconds it also rechecks ongoing games whose live updates are stale or missing, and every unconfirmed game in ended tournaments. A tab return during an existing request queues another catch-up, and rate limits delay retries.

New games are announced through one direct connection to Lichess's public player game stream. It does not go through the Worker proxy, because Lichess limits streams per IP address and every visitor would share that limit. It watches up to 300 tournament participants and reports starts and finishes. Start events trigger a tournament pairing check, with bursts batched and checks spaced at least five seconds apart. Games are confirmed against the tournament export before appearing, since participants can also play unrelated games. Finished games also trigger pairing checks. A 30-second Arena discovery fallback covers missed events and participants beyond the stream's 300-player limit. Swiss also checks for changed rounds or ongoing-game counts, with a periodic full export. Standings refresh every 30 seconds. The player stream pauses while hidden, reconnects with backoff, and batches roster changes at most once a minute. A 429 response pauses updates for at least a full minute, or longer when Lichess requests it. Game exports seed boards that have no position and supply completed move histories; ongoing boards with a live or exported position skip repeated history downloads during discovery. Exports have Lichess's three-move API delay for ongoing games, but they never replace a newer streamed board. Only one game export runs at a time.

The viewer starts with a small Homura illustration and a speech bubble prompting you to paste a link, centered in the empty view. The bubble and its text are rendered in HTML and CSS. Clicking the prompt focuses the tournament input. After an Arena finishes and its last active game ends, Homura returns in the Playing tab to announce the end and point to the Finished tab. Filters, player search, board size, board flipping, and an enlarged game view are available after loading. Browsers with WebMCP also get a `load_tournament` tool. Tournament links can also be opened with `?tournament=ID` or `?swiss=ID`.

Cards stay in fixed grid slots. Finished games show their result and winner badge in their current slots for half a second before clearing or moving. When a result, new pairing, or ranking update changes the game in a slot, the affected cards flip in a wave through the grid. Switching between All games, Playing, and Finished uses the same wave for every visible card, including games that remain in their slots. Selecting a player in the standings flips to all their games. Clicking that player again clears the selection and flips back to Playing. Swiss tournaments have no standings list, because Lichess's Swiss details do not include one. Each makes one 0.3-second half-turn with its next game on the reverse face. Visible slots start 0.08 seconds apart. A slot without a replacement flips to the Lichess logo, fades its card background away in 0.16 seconds, holds the logo for 1.5 seconds, then fades the logo away in 0.16 seconds. New games entering empty slots reverse that sequence without the hold: the logo fades in over 0.16 seconds, the background fades in over 0.16 seconds, then the card flips to the game over 0.3 seconds. Card swaps and cleanup follow the animation timeline. Live moves update the incoming cards during the wave, and further ordering changes follow in the next wave. The logo and background fade separately, because fading their rotating parent would flatten its 3D faces. The tab underline uses small physics steps so its spring stays stable at any refresh rate. Selecting another filter or player interrupts the current wave and transitions to the latest selection. Search, offscreen cards, and reduced-motion preferences update immediately.

The header's Theme dropdown has Appearance, Board, and Pieces tabs with a live, flippable preview. Appearance follows [Lichess's options](https://github.com/lichess-org/lila/blob/master/ui/dasher/src/theme.ts): Device theme, Light, and Dark, with an optional background picture, image opacity, and interface roundness. Pictures use the Lichess landscape by default or a custom HTTPS image URL. The board and piece catalogs include all 25 selectable 2D boards, 19 3D boards, 42 2D piece sets, and 11 3D piece sets from Lichess. Board controls also offer custom square colors, opacity, brightness, contrast, hue, coordinates, move highlights, and board size. Changes apply immediately to existing boards and the enlarged game view. The light and dark palettes use Lichess's [theme colors](https://github.com/lichess-org/lila/tree/master/ui/lib/css/theme), including its 116-pixel page gradient, neutral text, blue links, gold accents, and shaded green buttons, checked on October 8, 2026.

A cookie notice offers “Save my preferences” or “Use without saving.” Display preferences are stored for one year in the `tv_display` cookie only after accepting; a separate `tv_cookie_choice` cookie remembers the choice. Cookies use `SameSite=Lax`, the root path, and `Secure` on HTTPS. Cookie settings in the dropdown lets visitors change their choice and delete saved preferences. Without saving, settings apply for the current visit. Previously saved local preferences migrate only after accepting. Saved preferences synchronize when another tab gains focus.

## Run locally

Install Node.js 22 or newer, [Blood 0.0.22](https://github.com/anomalyco/blood/releases/tag/v0.0.22), and LLVM’s `wasm-ld` linker. The build looks for `$BLOOD`, then `~/.blood/bin/blood`, then `blood` on your PATH.

The Worker and Pages builds compile `src/*.blood` to WebAssembly and embed the module in `app.js`. Both use the same tournament, display, study, and live update rules.

`src/session.blood` takes a tournament event and returns the updated session, the next request, and the delay before the next poll. `src/app.js` runs those requests and sends the results back to Blood. The browser modules also handle DOM events, animations, storage, OAuth, WebSockets, and chessops. The Worker proxy runs in JavaScript.

```sh
npm install
npm run dev
```

Open `http://127.0.0.1:4173`. The local server watches source files; reload the browser after edits.

```sh
blood test
npm test
npm run validate
```

The build produces a Cloudflare-compatible ESM Worker at `dist/server/index.js`. Assets are bundled into the Worker. The API proxy permits only the public Lichess tournament and game-export endpoints used by the viewer. Live positions connect directly to Lichess's `/api/socket` endpoint. Viewing tournaments requires no account. Study imports authenticate directly with Lichess.

## GitHub Pages

The [GitHub Pages site](https://grammercy.github.io/lichess-tournament-viewer/) deploys automatically when app changes reach `main`. The `Deploy GitHub Pages` workflow runs the tests, builds the static site, and publishes it. You can also run it manually from GitHub Actions.

```sh
npm run build:pages
```

The static files are in `dist/pages`. Asset paths are relative so the viewer works under the repository's URL path. This build calls the public Lichess API directly from the browser. Live updates and study sign-in also connect directly to Lichess. The default `npm run build` still produces the Worker used by ChatGPT Sites and the local development server.

## Sources and licensing

- Data: [Lichess API](https://lichess.org/api).
- Rules and notation: [chessops](https://github.com/niklasf/chessops), GPL-3.0-or-later.
- Chess pieces: Colin M. L. Burnett’s Cburnett set, from [Lichess](https://github.com/lichess-org/lila/tree/master/public/piece/cburnett), used under GPL-3.0-or-later.
- Additional board textures and piece sets load from Lichess's asset CDN. Board coordinate colors follow `ui/lib/css/theme/board/_boards.scss` in the Lichess source. Catalogs follow the official [board themes](https://github.com/lichess-org/lila/blob/master/modules/pref/src/main/Theme.scala) and [piece sets](https://github.com/lichess-org/lila/blob/master/modules/pref/src/main/PieceSet.scala), checked on October 5, 2026. Asset credits and individual licenses are listed in [Lichess's copying information](https://github.com/lichess-org/lila/blob/master/COPYING.md).
- Homura illustration: the user-supplied transparent reference, used without image generation. This third-party character artwork is excluded from the project's code license.
- This project is distributed under GPL-3.0-or-later. See `LICENSE`.

This is an independent tournament viewer and is not an official Lichess product.
