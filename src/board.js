import { core, renderText } from './blood.js';

export function boardHtml(pos, flipped = false) {
  if (pos?.pending) return '<div class="position-error">Loading position…</div>';
  if (!pos) return '<div class="position-error">Position unavailable</div>';
  const board = {
    squares: pos.squares.map(piece => piece ?? ''),
    flipped, origin: pos.last?.from ?? -1, target: pos.last?.to ?? -1,
  };
  return renderText(core.viewer_board, board, 16384);
}
