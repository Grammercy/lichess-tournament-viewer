import { navigation, readText, core, renderText, validId, advanceSpring, query } from './blood.js';
import {
  gamePosition,
  clockValues,
  formatClock,
  isPlaying,
  isTournamentFinished,
  parseTournament,
  mergeGameData,
  withLivePosition,
  tournamentView,
} from './model.js';
import { tournamentInfo, discoverTournamentGames, refreshGames } from './api.js';
import { LiveGames } from './live.js';
import { PairingStream } from './pairings.js';
import { loadTournamentData } from './load.js';
import { initThemeMenu } from './theme.js';
import { boardHtml } from './board.js';
import { initStudyImport } from './study-import.js';
import { flipGameSlot } from './card-transition.js';
const initial = JSON.parse(readText(core.viewer_initial));
const sessionFields = Object.keys(initial.session);
const displaySettings = initThemeMenu();
const studyImport = initStudyImport();
const $ = id => document.getElementById(id);
const esc = value =>
  String(value ?? '').replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const state = {
  games: new Map(),
  positions: new Map(),
  filter: 'playing',
  search: '',
  player: null,
  flipped: new Set(),
  selected: null,
  tournament: null,
  info: null,
  controller: null,
  ...initial.session,
  timer: null,
  renderTimer: null,
  finishedToRefresh: new Set(),
  liveStatus: 'idle',
  clockPausedAt: performance.now(),
};

function dispatch(kind, cycle = initial.cycle, changed = false, retry = 0) {
  const session = Object.fromEntries(sessionFields.map(key => [key, state[key]]));
  const step = query(core.viewer_session, {
    kind,
    session,
    cycle,
    now: Date.now(),
    retry,
    changed,
    arena: state.tournament?.type === 'tournament',
    watching: Boolean(state.tournament),
    empty: !state.games.size,
    finished: isTournamentFinished(state.info),
    history: Boolean(state.finishedToRefresh.size),
    playing: kind === 'refreshed' && [...state.games.values()].some(isPlaying),
  });
  Object.assign(state, step.session);
  if (step.delay >= 0) scheduleUpdates(step.delay);
  return step;
}
const live = new LiveGames({
  onPosition: applyLivePosition,
  onFinish: finishLiveGame,
  onStatus: updateLiveStatus,
});
const pairings = new PairingStream({
  onGame: applyPairingEvent,
  onRateLimit: retryAt => dispatch('limited', initial.cycle, false, retryAt),
});
live.pause(document.hidden);
pairings.pause(document.hidden);
const cardSlots = [];
let gridContext = null,
  resultHoldTimer = null;
let gameTabIndicator = null;
const gameTabMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
const boardObserver = new IntersectionObserver(
  entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const game = state.games.get(entry.target.dataset.gameId);
      if (game) {
        const button = entry.target.querySelector('.board-button');
        if (button) button.innerHTML = boardHtml(positionFor(game), state.flipped.has(game.id));
      }
      boardObserver.unobserve(entry.target);
    }
  },
  { rootMargin: '500px' },
);
function positionFor(game) {
  if (!game.live && typeof game.moves !== 'string') return { pending: true };
  const old = state.positions.get(game.id);
  try {
    if (
      old &&
      old.sourceMoves === game.moves &&
      old.sourceLive === game.live &&
      old.initialFen === game.initialFen &&
      old.variant === game.variant
    )
      return old;
    const pos = gamePosition(game, old);
    pos.sourceMoves = game.moves;
    pos.sourceLive = game.live;
    state.positions.set(game.id, pos);
    return pos;
  } catch {
    return null;
  }
}
function clockNow() {
  return live.status === 'connected' ? performance.now() : state.clockPausedAt;
}
function clockPercent(game, time) {
  return core.viewer_percent(time, game.clock?.initial ?? state.info?.clock?.limit);
}
function cardHtml(game, detail = false) {
  const moves = (game.moves ?? '').trim().split(/\s+/).filter(Boolean);
  const firstTurn = game.initialFen?.split(' ')[1] === 'b' ? 1 : 0;
  const pos = detail
    ? positionFor(game)
    : game.live || typeof game.moves === 'string'
      ? { moves, turn: game.live?.turn ?? (core.viewer_turn(moves.length, firstTurn) ? 'black' : 'white') }
      : null;
  const flipped = state.flipped.has(game.id),
    playing = isPlaying(game);
  const clocks = clockValues(game, pos, clockNow());
  function player(color) {
    const p = game.players?.[color],
      time = clocks[color];
    return {
      name: p?.user?.name ?? p?.name ?? 'Anonymous',
      title: p?.user?.title ?? '',
      rating: String(p?.rating ?? ''),
      clock: formatClock(time),
      low: time < 20,
      percent: String(clockPercent(game, time)),
    };
  }
  return renderText(core.viewer_card, {
    id: game.id,
    white: player('white'),
    black: player('black'),
    playing,
    live: Boolean(game.live),
    winner: game.winner ?? '',
    status: game.status ?? '',
    turn: pos?.turn ?? '',
    flipped,
    opening: game.opening?.name ?? '',
    variant: game.variant ?? 'standard',
    last: game.live ? (game.live.uci ?? '') : (pos?.moves?.at(-1) ?? ''),
    board: detail ? boardHtml(pos, flipped) : '',
    label: `View ${game.players?.white?.user?.name ?? 'White'} versus ${game.players?.black?.user?.name ?? 'Black'}`,
    ply: pos?.moves?.length ?? 0,
  });
}
function paintGameTabUnderline() {
  const { tabs, center, width, scale } = gameTabIndicator;
  tabs.style.setProperty('--tab-left', `${center - width / 2}px`);
  tabs.style.setProperty('--tab-width', `${width}px`);
  tabs.style.setProperty('--tab-scale', String(scale));
}
function settleGameTabUnderline() {
  if (!gameTabIndicator) return;
  cancelAnimationFrame(gameTabIndicator.frame);
  for (const key of ['center', 'width', 'scale']) {
    gameTabIndicator[key] = gameTabIndicator.target[key];
    gameTabIndicator.velocity[key] = 0;
  }
  gameTabIndicator.frame = null;
  paintGameTabUnderline();
}
function animateGameTabUnderline(now) {
  const indicator = gameTabIndicator;
  if (gameTabMotion?.matches || document.hidden) {
    settleGameTabUnderline();
    return;
  }
  const settled = advanceSpring(indicator, now);
  if (settled) {
    settleGameTabUnderline();
    return;
  }
  paintGameTabUnderline();
  indicator.frame = requestAnimationFrame(animateGameTabUnderline);
}
function updateGameTabUnderline(animate = true) {
  const tab = document.querySelector('.game-tab.active');
  if (!tab?.offsetWidth) return;
  const tabs = tab.parentElement,
    rect = tab.getBoundingClientRect();
  const target = {
    center: rect.left - tabs.getBoundingClientRect().left + rect.width / 2,
    width: rect.width,
    scale: 1,
  };
  if (!gameTabIndicator) {
    gameTabIndicator = {
      tabs,
      tab,
      ...target,
      target,
      velocity: { center: 0, width: 0, scale: 0 },
      frame: null,
      time: 0,
    };
    paintGameTabUnderline();
    return;
  }
  const indicator = gameTabIndicator,
    changed = indicator.tab !== tab;
  indicator.tab = tab;
  indicator.target = target;
  if (!animate || gameTabMotion?.matches || document.hidden) {
    settleGameTabUnderline();
    return;
  }
  if (changed) {
    advanceSpring(indicator);
  }
  if (!changed && indicator.center === target.center && indicator.width === target.width) return;
  if (indicator.frame === null) {
    indicator.time = performance.now();
    indicator.frame = requestAnimationFrame(animateGameTabUnderline);
  }
}
function clearSlotTransitions() {
  clearTimeout(resultHoldTimer);
  resultHoldTimer = null;
  for (const slot of cardSlots) {
    slot.transition?.cancel();
    slot.transition = null;
    slot.resultUntil = 0;
    slot.node.style.height = '';
  }
}
function updateSlotCard(slot, game, index, redrawUnchanged = false) {
  const signature = game ? JSON.stringify([game, index, state.flipped.has(game.id)]) : null;
  if (!redrawUnchanged && slot.signature === signature) return;
  const drawn = Boolean(slot.transition || slot.card?.querySelector('.board,.position-error'));
  if (slot.card) boardObserver.unobserve(slot.card);
  if (game) {
    const template = document.createElement('template');
    template.innerHTML = cardHtml(game);
    const card = template.content.firstElementChild;
    if (drawn)
      card.querySelector('.board-button').innerHTML = boardHtml(
        positionFor(game),
        state.flipped.has(game.id),
      );
    slot.card = card;
    if (slot.transition) slot.transition.updateCard();
    else slot.node.replaceChildren(card);
    if (!drawn) boardObserver.observe(card);
  } else {
    slot.card = null;
    if (!slot.transition) slot.node.replaceChildren();
  }
  if (slot.gameId !== (game?.id ?? null)) slot.resultUntil = 0;
  slot.gameId = game?.id ?? null;
  slot.playing = Boolean(game && isPlaying(game));
  slot.signature = signature;
}
function updateCardsWithoutMovingThem() {
  for (const [i, slot] of cardSlots.entries()) updateSlotCard(slot, state.games.get(slot.gameId), i);
}
function startSlotFlip(slot, waveIndex, options) {
  slot.transition = flipGameSlot(slot.node, {
    ...options,
    delay: core.viewer_stagger(waveIndex),
    getCard: () => slot.card,
    onComplete() {
      slot.transition = null;
      queueRender();
    },
  });
  return Boolean(slot.transition);
}
function renderGameGrid(games) {
  const context = JSON.stringify([state.tournament?.type, state.tournament?.id]);
  const reducedMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  const { reset, selectionChanged, animate, hold } = query(core.viewer_transition, {
    tournament: gridContext?.context !== context,
    search: gridContext?.search !== state.search,
    player: gridContext?.player !== state.player,
    filter: gridContext?.filter !== state.filter,
    pending: state.pendingLoad,
    hidden: document.hidden,
    reduced: reducedMotion,
    loading: state.loading,
  });
  if (reset || selectionChanged) clearSlotTransitions();
  if (reducedMotion)
    for (const slot of cardSlots) {
      slot.transition?.cancel();
      slot.transition = null;
      slot.node.style.height = '';
    }
  gridContext = { context, filter: state.filter, search: state.search, player: state.player };
  clearTimeout(resultHoldTimer);
  resultHoldTimer = null;
  const now = performance.now();
  let holdUntil = 0;
  if (hold) {
    for (let i = 0; i < cardSlots.length; i++) {
      const slot = cardSlots[i],
        game = state.games.get(slot.gameId);
      slot.resultUntil = core.viewer_hold(slot.playing, game && !isPlaying(game), slot.resultUntil ?? 0, now);
      if (slot.gameId !== (games[i]?.id ?? null)) holdUntil = Math.max(holdUntil, slot.resultUntil ?? 0);
    }
  }
  const waveInProgress = cardSlots.some(slot => slot.transition);
  const resultStillShowing = holdUntil > now;
  if (resultStillShowing && !waveInProgress) {
    updateCardsWithoutMovingThem();
    resultHoldTimer = setTimeout(() => {
      resultHoldTimer = null;
      queueRender();
    }, holdUntil - now);
    return true;
  }
  if (waveInProgress) {
    updateCardsWithoutMovingThem();
    return true;
  }
  let waveIndex = 0;
  const count = Math.max(games.length, cardSlots.length);
  for (let i = 0; i < count; i++) {
    let slot = cardSlots[i];
    const game = games[i];
    if (!slot) {
      const node = document.createElement('div');
      node.className = 'game-slot';
      node.dataset.slot = String(i);
      slot = { node, card: null, gameId: null, signature: null, transition: null };
      cardSlots.push(slot);
      $('game-grid').append(node);
    }
    const changed = slot.gameId !== (game?.id ?? null);
    const entering = animate && changed && !slot.card && Boolean(game);
    if (animate && (changed || selectionChanged) && slot.card) {
      if (startSlotFlip(slot, waveIndex, { clearing: !game })) waveIndex++;
    }
    if (!slot.transition) slot.node.style.height = '';
    const needsNewReverseFace = animate && selectionChanged;
    updateSlotCard(slot, game, i, needsNewReverseFace);
    if (entering) {
      if (startSlotFlip(slot, waveIndex, { entering: true })) waveIndex++;
    }
  }
  const transitioning = cardSlots.some(slot => slot.transition);
  if (!transitioning)
    while (cardSlots.length > games.length) {
      const slot = cardSlots.pop();
      if (slot.card) boardObserver.unobserve(slot.card);
      slot.node.remove();
    }
  return transitioning;
}
function render() {
  const active = [...state.games.values()].filter(isPlaying);
  live.watch(active.map(game => game.id));
  const players = state.info?.rankingPlayers ?? [];
  pairings.watch(
    state.pendingLoad || isTournamentFinished(state.info)
      ? []
      : players.map(
          player => player.username ?? player.id ?? player.name ?? player.user?.id ?? player.user?.name,
        ),
  );
  const loaded = Boolean(state.tournament) || state.pendingLoad;
  document.querySelector('.app-shell').classList.toggle('awaiting-tournament', !loaded);
  $('no-tournament').hidden = loaded;
  for (const id of ['tournament-panel', 'standings-panel', 'page-heading', 'toolbar'])
    $(id).hidden = !loaded || state.pendingLoad;
  document.querySelectorAll('[data-filter]').forEach(tab => {
    const active = tab.dataset.filter === state.filter;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  });
  document
    .querySelectorAll('#standings [data-player]')
    .forEach(button => button.setAttribute('aria-pressed', String(button.dataset.player === state.player)));
  const swiss = state.tournament?.type === 'swiss';
  const infoIncludesStandings = !swiss;
  $('standings-panel').hidden ||= !infoIncludesStandings;
  $('playing-tab-label').textContent = swiss ? 'Current round' : 'Playing';
  const { all, round, playerGames, visible } = tournamentView(state.games.values(), state.info, {
    swiss,
    playingFirst: swiss,
    player: state.player,
    search: state.search,
    filter: state.filter,
  });
  const playerFilter =
    state.player || state.search
      ? { player: state.player, search: state.search, label: $('player-search').value.trim() }
      : null;
  studyImport.update({
    tournament: state.tournament,
    info: state.info,
    pendingLoad: state.pendingLoad,
    loading: state.loading,
    completeExport: state.completeExport,
    gameCount: all.length,
    playing: active.length,
    playerFilter,
    gameIds: playerFilter ? playerGames.map(game => game.id) : null,
  });
  for (const [id, val] of [
    ['playing-count', active.length],
    ['tab-all', all.length],
    ['tab-playing', swiss ? round.length : active.length],
    ['tab-finished', all.length - active.length],
  ])
    $(id).textContent = val.toLocaleString();
  $('round-playing').hidden = !swiss || !active.length;
  updateGameTabUnderline();
  const transitioning = renderGameGrid(visible);
  const { showLoading, showTournamentOver, showEmpty } = query(core.viewer_panels, {
    loaded,
    pending: state.pendingLoad,
    loading: state.loading,
    complete: state.completeExport,
    filter: state.filter,
    finished: isTournamentFinished(state.info),
    active: active.length,
    visible: visible.length,
    transitioning,
    swiss,
  });
  document.querySelector('.app-shell').classList.toggle('loading-tournament', showLoading);
  document.querySelector('.app-shell').classList.toggle('finished-tournament', showTournamentOver);
  $('tournament-over').hidden = !showTournamentOver;
  $('loading-state').hidden = !showLoading;
  $('loading-title').textContent = state.pendingLoad ? 'Loading tournament…' : 'Loading games…';
  $('game-grid').hidden = state.pendingLoad;
  $('game-grid').setAttribute('aria-busy', String(showLoading));
  $('empty-state').hidden = !showEmpty;
  $('empty-title').textContent = state.games.size ? 'No matching games' : 'No games yet';
  if (state.selected && $('game-dialog').open) renderDialog();
}
function queueRender() {
  if (state.renderTimer === null)
    state.renderTimer = requestAnimationFrame(() => {
      state.renderTimer = null;
      render();
    });
}
function applyLivePosition(data) {
  const game = state.games.get(data.id);
  if (!game || !isPlaying(game)) return;
  try {
    const updated = withLivePosition(game, data);
    if (updated !== game) {
      state.games.set(game.id, updated);
      queueRender();
    }
  } catch {}
}
function livePositionWithStoppedClocks(game) {
  if (!game.live) return undefined;
  const now = clockNow();
  return { ...game.live, clocks: clockValues(game, null, now), receivedAt: now };
}
function finishLiveGame(data) {
  const game = state.games.get(data.id);
  if (!game || !isPlaying(game)) return;
  state.games.set(game.id, {
    ...game,
    live: livePositionWithStoppedClocks(game),
    status: 'finished',
    winner: data.win === 'w' ? 'white' : data.win === 'b' ? 'black' : undefined,
  });
  state.finishedToRefresh.add(game.id);
  queueRender();
  if (!isTournamentFinished(state.info)) requestPairingDiscovery();
}
function requestPairingDiscovery() {
  dispatch('pairing');
}
function applyPairingEvent(data) {
  if (!validId(data?.id ?? '') || !state.tournament || state.pendingLoad) return;
  const game = state.games.get(data.id);
  if (game) {
    if (isPlaying(game) && data.statusName && !isPlaying({ status: data.statusName })) {
      mergeGame({
        ...game,
        live: livePositionWithStoppedClocks(game),
        status: data.statusName,
        winner: data.winner,
        moves: undefined,
        clocks: undefined,
      });
      if (!isTournamentFinished(state.info)) requestPairingDiscovery();
    }
    return;
  }
  requestPairingDiscovery();
}
function updateLiveStatus(status) {
  const reconnected = state.liveStatus === 'reconnecting' && status === 'connected';
  if (state.liveStatus === 'connected' || state.liveStatus === 'idle')
    state.clockPausedAt = performance.now();
  state.liveStatus = status;
  if (state.tournament) {
    markUpdated();
    if (reconnected) dispatch('reconnect');
  }
}
function renderClocks() {
  if (document.hidden) return;
  const now = clockNow();
  document.querySelectorAll('[data-clock-game]').forEach(element => {
    const game = state.games.get(element.dataset.clockGame);
    const card = element.closest('.game-card');
    if (!game?.live || card?.hidden) return;
    const color = element.dataset.clockColor;
    const value = clockValues(game, null, now)[color];
    element.textContent = formatClock(value);
    element.classList.toggle('low', isPlaying(game) && value < 20);
    const bar = card?.querySelector(`.clock-bar[data-clock-color="${color}"]`);
    if (bar) bar.style.setProperty('--clock-percent', `${clockPercent(game, value)}%`);
  });
}
function showNotice(message, error = false) {
  $('notice').hidden = !message;
  $('notice').textContent = message;
  $('notice').classList.toggle('error', error);
}
function setStatus(text, connected = false) {
  $('update-status').innerHTML =
    `<span class="${connected ? 'live-dot' : 'connection-dot'}"></span>${esc(text)}`;
}
function updateInfo(info) {
  state.info = info;
  const header = query(core.viewer_heading, {
    name: info.fullName ?? info.name ?? 'Tournament',
    swiss: state.tournament.type === 'swiss',
    id: state.tournament.id,
    perf: info.perf?.name ?? 'ARENA',
    rated: Boolean(info.rated),
    variant: info.variant ?? 'standard',
    finished: isTournamentFinished(info),
    pending: info.status === 'created' || info.isStarted === false,
    round: info.round ?? 0,
    rounds: info.nbRounds ?? 0,
    minutes: String(info.minutes ?? '—'),
    clock: info.clock ? `${info.clock.limit / 60} + ${info.clock.increment}` : '—',
    players: (info.nbPlayers ?? 0).toLocaleString(),
  });
  document.title = header.title;
  $('page-tournament-name').textContent = header.name;
  $('tournament-kind').textContent = header.kind;
  $('tournament-status').textContent = header.status;
  $('tournament-status').classList.toggle('playing', header.playing);
  $('rated-label').textContent = header.rated;
  $('time-control').textContent = header.clock;
  $('player-count').textContent = header.players;
  $('duration').textContent = header.duration;
  $('tournament-external').href = header.url;
  const standings = info.standing?.players ?? info.podium ?? [];
  const leaders = standings.slice(0, 5).map(p => {
    const name = p.name ?? p.user?.name ?? p.id ?? '',
      player = String(p.id ?? p.user?.id ?? name).toLowerCase();
    return {
      name,
      player,
      title: p.title ?? '',
      score: String(p.score ?? ''),
      selected: player === state.player,
    };
  });
  $('standings').innerHTML = leaders.length ? renderText(core.viewer_standings, leaders) : '';
  $('standings-note').textContent = standings.length ? '' : 'No standings yet';
}
function mergeGame(game) {
  if (!game?.id || !game.players) return;
  const previous = state.games.get(game.id);
  const merged = mergeGameData(previous, game);
  state.games.set(game.id, merged);
  const history = core.viewer_game_history(
    isPlaying(game),
    typeof game.moves === 'string',
    isPlaying(merged),
    typeof merged.moves !== 'string',
    Boolean(merged.live),
    previous && isPlaying(previous),
  );
  if (history < 0) state.finishedToRefresh.delete(game.id);
  if (history > 0) state.finishedToRefresh.add(game.id);
  state.newestCreatedAt = Math.max(state.newestCreatedAt, game.createdAt ?? 0);
  queueRender();
}
function markUpdated() {
  const label = renderText(core.viewer_status, {
    playing: [...state.games.values()].some(isPlaying),
    finished: isTournamentFinished(state.info),
    loading: state.loading,
    status: live.status,
  });
  setStatus(label, label === 'Live');
}
function scheduleUpdates(delay) {
  clearTimeout(state.timer);
  if (state.tournament)
    state.timer = setTimeout(() => {
      if (document.hidden) {
        scheduleUpdates(30000);
        return;
      }
      void updateTournament();
    }, delay);
}
function handleError(error, cycle) {
  dispatch('failed', cycle, false, error.status === 429 ? error.retryAfter || 60 : 0);
  if (error.name === 'AbortError') return;
  showNotice(error.message || 'Could not connect to Lichess. Try again.', true);
  markUpdated();
  if (error.status === 429) pairings.deferUntil(state.retryAt);
}
async function loadTournament(value) {
  let tournament;
  try {
    tournament = parseTournament(value);
  } catch (error) {
    showNotice(error.message, true);
    return { ok: false, error: error.message };
  }
  state.controller?.abort();
  pairings.close();
  clearTimeout(state.timer);
  const controller = new AbortController();
  state.controller = controller;
  dispatch('load');
  $('watch-button').disabled = true;
  showNotice('');
  setStatus('Connecting…');
  render();
  try {
    await loadTournamentData(tournament, controller.signal, {
      onInfo(info, confirmedTournament) {
        tournament = confirmedTournament;
        live.close();
        state.tournament = tournament;
        state.filter = 'playing';
        state.games.clear();
        state.positions.clear();
        state.flipped.clear();
        state.finishedToRefresh.clear();
        dispatch('confirmed');
        state.selected = null;
        $('game-dialog').close();
        $('tournament-input').value = `https://lichess.org/${tournament.type}/${tournament.id}`;
        $('watch-button').disabled = false;
        updateInfo(info);
        render();
        history.replaceState(null, '', `?${new URLSearchParams({ [tournament.type]: tournament.id })}`);
        setStatus('Loading games…');
      },
      onRankings(rankingPlayers) {
        state.info = { ...state.info, rankingPlayers };
        queueRender();
      },
      onGame: mergeGame,
      onGamesComplete() {
        dispatch('exported');
        render();
        markUpdated();
      },
    });
    if (controller.signal.aborted) return { ok: false };
    render();
    markUpdated();
    dispatch('loaded');
    return { ok: true, tournament: tournament.id, games: state.games.size };
  } catch (error) {
    if (controller.signal.aborted) return { ok: false };
    handleError(error);
    render();
    return { ok: false, error: error.message };
  } finally {
    if (state.controller === controller) {
      dispatch('release');
      $('watch-button').disabled = false;
    }
  }
}
function discoverPairings(signal, { full = false } = {}) {
  const tournament = state.tournament,
    newestKnownAt = full ? 0 : state.newestCreatedAt;
  return discoverTournamentGames(
    tournament,
    signal,
    game => {
      if (signal.aborted || state.tournament !== tournament) return false;
      if (
        core.viewer_known_game(
          tournament.type === 'tournament',
          newestKnownAt,
          game.createdAt,
          state.games.has(game.id),
        )
      )
        return false;
      mergeGame(game);
    },
    {
      shouldHydrate: game => {
        const current = state.games.get(game.id);
        return !current?.live && typeof current?.moves !== 'string';
      },
    },
  );
}
async function refreshPositions(signal, cycle) {
  const active = cycle.recheck
    ? [...state.games.values()]
        .filter(
          game =>
            isPlaying(game) &&
            core.viewer_refresh(
              cycle.force,
              isTournamentFinished(state.info),
              game.live ? clockNow() - game.live.receivedAt : Infinity,
            ),
        )
        .map(game => game.id)
    : [];
  const history = query(core.viewer_history, {
    active,
    pending: [...state.finishedToRefresh],
    selected: state.selected ?? '',
  });
  const ids = [...active, ...history];
  if (!ids.length) return;
  await refreshGames(ids, signal, game => {
    mergeGame(game);
    if (history.includes(game.id)) {
      state.finishedToRefresh.delete(game.id);
      if (isPlaying(game)) state.finishedToRefresh.add(game.id);
    }
  });
}

async function updateTournament() {
  let step = dispatch('poll');
  if (step.action === 'idle') return;
  const { controller, info: previous } = state;
  const { signal } = controller;
  $('refresh-button').disabled = true;
  let failed = false;
  try {
    while (!signal.aborted) {
      switch (step.action) {
        case 'discover':
        case 'full':
          if (step.action === 'full') setStatus('Loading games…');
          await discoverPairings(signal, { full: step.action === 'full' });
          break;
        case 'info': {
          const info = await tournamentInfo(state.tournament, signal);
          if (signal.aborted) return;
          updateInfo(info);
          break;
        }
        case 'games':
          await refreshPositions(signal, step.cycle);
          if (signal.aborted) return;
          render();
          showNotice('');
          markUpdated();
          dispatch('refreshed', step.cycle);
          return;
        default:
          throw new Error('Invalid tournament update action');
      }
      if (signal.aborted) return;
      const changed = previous?.round !== state.info?.round || previous?.nbOngoing !== state.info?.nbOngoing;
      step = dispatch(step.action === 'discover' ? 'discovered' : step.action, step.cycle, changed);
    }
  } catch (error) {
    failed = true;
    if (!signal.aborted) handleError(error, step.cycle);
  } finally {
    if (state.controller === controller) {
      dispatch(failed ? 'cancel' : 'release');
      $('refresh-button').disabled = false;
    }
  }
}
function renderDialog() {
  const g = state.games.get(state.selected);
  if (!g) return;
  const white = g.players.white.user?.name ?? 'White',
    black = g.players.black.user?.name ?? 'Black';
  $('dialog-title').textContent = `${white} – ${black}`;
  $('dialog-content').innerHTML =
    cardHtml(g, true) +
    `<a class="dialog-link" href="https://lichess.org/${esc(g.id)}" target="_blank" rel="noopener">View on Lichess</a>`;
}
document.addEventListener('click', event => {
  const flip = event.target.closest('[data-flip]');
  if (flip) {
    const id = flip.dataset.flip;
    state.flipped.has(id) ? state.flipped.delete(id) : state.flipped.add(id);
    render();
    return;
  }
  const open = event.target.closest('[data-open]');
  if (open) {
    state.selected = open.dataset.open;
    renderDialog();
    $('game-dialog').showModal();
  }
});
$('close-dialog').addEventListener('click', () => $('game-dialog').close());
$('game-dialog').addEventListener('click', e => {
  if (e.target === $('game-dialog')) {
    $('game-dialog').close();
  }
});
document.querySelectorAll('[data-filter]').forEach(b =>
  b.addEventListener('click', () => {
    state.filter = b.dataset.filter;
    render();
  }),
);
$('standings').addEventListener('click', event => {
  const player = event.target.closest('[data-player]');
  if (!player) return;
  const selection = query(core.viewer_select, {
    current: state.player ?? '',
    player: player.dataset.player,
    search: player.dataset.playerName.toLowerCase(),
    label: player.dataset.playerName,
  });
  state.player = selection.player || null;
  state.search = selection.search;
  state.filter = selection.filter;
  $('player-search').value = selection.label;
  render();
});
window.addEventListener('resize', () => {
  clearSlotTransitions();
  queueRender();
  updateGameTabUnderline(false);
});
document.fonts?.ready.then(() => updateGameTabUnderline(false));
gameTabMotion?.addEventListener('change', () => updateGameTabUnderline(false));
document.querySelectorAll('[data-filter]').forEach((button, index) => {
  button.setAttribute('aria-controls', 'game-grid');
  button.addEventListener('keydown', event => {
    const tabs = [...document.querySelectorAll('[data-filter]')];
    const next = navigation(event.key, index, tabs.length);
    if (next >= 0) {
      event.preventDefault();
      tabs[next].focus();
      tabs[next].click();
    }
  });
});
$('player-search').addEventListener('input', e => {
  clearSlotTransitions();
  gridContext = null;
  state.player = null;
  state.search = e.target.value.trim().toLowerCase();
  render();
});
document.querySelectorAll('[data-density]').forEach(b =>
  b.addEventListener('click', () => {
    clearSlotTransitions();
    displaySettings.set('density', b.dataset.density);
    queueRender();
  }),
);
render();
$('tournament-form').addEventListener('submit', event => {
  event.preventDefault();
  void loadTournament($('tournament-input').value);
});
$('paste-link-prompt').addEventListener('click', () => {
  $('tournament-input').focus();
});
$('refresh-button').addEventListener('click', () => {
  dispatch('manual');
  void updateTournament();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearSlotTransitions();
  live.pause(document.hidden);
  pairings.pause(document.hidden);
  if (!document.hidden && state.tournament) {
    queueRender();
    dispatch('resume');
  }
});
const clockTimer = setInterval(renderClocks, 1000);
window.addEventListener('pagehide', () => {
  settleGameTabUnderline();
  clearSlotTransitions();
  state.controller?.abort();
  clearTimeout(state.timer);
  cancelAnimationFrame(state.renderTimer);
  clearInterval(clockTimer);
  live.close();
  pairings.close();
});
async function initializeTournament() {
  const authorization = await studyImport.restoreAuthorization();
  const parameters = new URLSearchParams(location.search),
    initial = parameters.get('swiss') ?? parameters.get('tournament');
  const tournament = authorization?.intent?.tournament;
  const value = tournament
    ? `https://lichess.org/${tournament.type}/${tournament.id}`
    : initial
      ? `https://lichess.org/${parameters.has('swiss') ? 'swiss' : 'tournament'}/${initial}`
      : null;
  if (value) {
    const loaded = await loadTournament(value);
    if (loaded.ok && authorization?.intent) {
      const filter = authorization.intent.playerFilter;
      state.player = filter?.player ?? null;
      state.search = filter?.search ?? '';
      $('player-search').value = filter?.label ?? '';
      if (filter) state.filter = 'all';
      render();
      studyImport.open(authorization.intent, authorization.error);
    }
  }
  if (authorization?.error && !authorization.intent) showNotice(authorization.error.message, true);
}
void initializeTournament();
if (document.modelContext) {
  const lifecycle = new AbortController();
  window.addEventListener('pagehide', () => lifecycle.abort(), { once: true });
  try {
    Promise.resolve(
      document.modelContext.registerTool(
        {
          name: 'load_tournament',
          title: 'Load tournament',
          description: 'Load a Lichess Arena or Swiss tournament and display its games.',
          inputSchema: {
            type: 'object',
            properties: { url: { type: 'string' } },
            required: ['url'],
            additionalProperties: false,
          },
          annotations: { readOnlyHint: false, untrustedContentHint: true },
          execute: async input => {
            if (typeof input?.url !== 'string') throw new Error('A tournament URL or ID is required.');
            return loadTournament(input.url);
          },
        },
        { signal: lifecycle.signal },
      ),
    ).catch(() => {});
  } catch {}
}
