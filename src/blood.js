import binary from '../dist/viewer.js';

const bytes = Uint8Array.from(atob(binary), char => char.charCodeAt(0));
export const core = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
core.__wasm_call_ctors();
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function buffer(size, run) {
  const ptr = core.blood_alloc(size, 16) >>> 0;
  if (!ptr) throw new Error('Could not allocate viewer memory.');
  try {
    return run(ptr);
  } finally {
    core.blood_free(ptr, size);
  }
}

export function withText(text, run) {
  const data = encoder.encode(text);
  return buffer(data.length || 1, ptr => {
    new Uint8Array(core.memory.buffer, ptr, data.length).set(data);
    return run(ptr, data.length);
  });
}

export function readText(run, capacity = 128) {
  return buffer(capacity, ptr => {
    const length = run(ptr, capacity);
    if (!length) throw new Error('Invalid viewer data.');
    if (length > capacity) return readText(run, length);
    return decoder.decode(new Uint8Array(core.memory.buffer, ptr, length));
  });
}

export function validId(id) {
  return id.length === 8 && !!withText(id, core.viewer_id);
}

export function orderedGames(games, ranks, gameState, options) {
  const { playingFirst, swiss, player, search, filter } = options;
  const tab = filter === 'playing' ? 1 : filter === 'finished' ? 2 : 0;
  const list = [...games].sort((a, b) => a.id.localeCompare(b.id));
  const result = { all: [], round: [], playerGames: [], visible: [] };
  if (!list.length) return result;
  const states = list.map(gameState);
  const players = new Map();
  const width = 9;
  const length = list.length * width;
  return buffer(length * Float64Array.BYTES_PER_ELEMENT, ptr => {
    const rows = new Float64Array(core.memory.buffer, ptr, length);
    list.forEach((game, index) => {
      const offset = index * width;
      let matched = false;
      for (const [side, participant] of [game.players?.white, game.players?.black].entries()) {
        const name = (
          participant?.user?.id ??
          participant?.user?.name ??
          participant?.name ??
          ''
        ).toLowerCase();
        if (player && player === name) matched = true;
        if (name && !players.has(name)) players.set(name, players.size + 1);
        rows[offset + side] = players.get(name) ?? 0;
        rows[offset + side + 2] = ranks.get(name) ?? Number.MAX_SAFE_INTEGER;
      }
      rows[offset + 4] = game.createdAt ?? 0;
      rows[offset + 5] = game.lastMoveAt ?? 0;
      rows[offset + 6] = states[index] === 1;
      rows[offset + 7] = states[index] === 2;
      rows[offset + 8] = player
        ? matched
        : !search || JSON.stringify(game.players).toLowerCase().includes(search);
    });
    const roundSize = core.viewer_order(ptr, length, playingFirst, swiss, tab);
    const output = new Float64Array(core.memory.buffer, ptr, length);
    for (let i = 0; i < roundSize; i++) result.round.push(list[output[i]]);
    for (let i = 0; i < list.length; i++) {
      const game = list[output[list.length + i]];
      const selection = output[2 * list.length + i];
      result.all.push(game);
      if (selection) result.playerGames.push(game);
      if (selection === 2) result.visible.push(game);
    }
    return result;
  });
}

export function renderText(fn, data, capacity = 4096) {
  return withText(JSON.stringify(data), (ptr, len) =>
    readText((out, size) => fn(ptr, len, out, size), capacity),
  );
}

export function query(fn, data) {
  return JSON.parse(renderText(fn, data));
}

export function advanceSpring(indicator, now) {
  const keys = ['center', 'width', 'scale'];
  return buffer(9 * Float64Array.BYTES_PER_ELEMENT, ptr => {
    const values = new Float64Array(core.memory.buffer, ptr, 9);
    keys.forEach((key, i) => {
      values[i] = indicator[key];
      values[i + 3] = indicator.velocity[key];
      values[i + 6] = indicator.target[key];
    });
    const settled =
      now === undefined ? core.viewer_impulse(ptr, 9) : core.viewer_spring(ptr, 9, now - indicator.time);
    if (now !== undefined) indicator.time = now;
    keys.forEach((key, i) => {
      indicator[key] = values[i];
      indicator.velocity[key] = values[i + 3];
    });
    return settled;
  });
}

export function navigation(key, index, count, columns = 0) {
  return withText(key, (ptr, len) => core.viewer_navigation(ptr, len, index, count, columns));
}
