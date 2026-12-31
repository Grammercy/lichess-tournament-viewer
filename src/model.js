import { core, query, readText, withText, validId, orderedGames } from './blood.js';
import { defaultPosition, setupPosition } from 'chessops/variant';
import { lichessRules } from 'chessops/compat';
import { parseFen, makeFen } from 'chessops/fen';
import { parseSan } from 'chessops/san';
import { parseUci } from 'chessops/util';

export function parseTournament(value) {
  const input=String(value??'').trim();
  if(validId(input)) return {id:input,type:'tournament'};
  let url; try {url=new URL(/^https?:\/\//i.test(input)?input:`https://${input}`);} catch {throw new Error('Enter a Lichess tournament link or 8-character ID.');}
  const {hostname,protocol,pathname}=url;
  const {kind,id,error}=query(core.viewer_link,{hostname,protocol,pathname});
  if(error)throw new Error(error);
  return {type:kind,id};
}
const statuses = new Map();
function gameState(game) {
  const status = game.status ?? '';
  if (statuses.has(status)) return statuses.get(status);
  const state = withText(status, core.viewer_game_state);
  if (statuses.size < 64) statuses.set(status, state);
  return state;
}
export function isPlaying(game) { return gameState(game) === 1; }
export function isTournamentFinished(info) { return info?.isFinished===true||info?.status==='finished'; }
export function tournamentView(games, info, options) {
  const ranks=new Map();
  for(const player of info?.rankingPlayers??info?.standing?.players??info?.podium??[]){
    const name=player.username??player.id??player.name??player.user?.id??player.user?.name;
    if(name&&Number.isInteger(player.rank)&&player.rank>0)ranks.set(name.toLowerCase(),player.rank);
  }
  return orderedGames(games, ranks, gameState, {
    ...options, swiss: options.swiss ? (info?.round === 0 ? -1 : 1) : 0,
  });
}
export function orderTournamentGames(games, info, {playingFirst=false}={}) {
  return tournamentView(games, info, {playingFirst}).all;
}
export function currentSwissRoundGames(games, info) {
  return tournamentView(games, info, {swiss:true}).round;
}
export function resultOf(game) {
  return withText(game.winner ?? '', (winner, winnerLen) =>
    withText(game.status ?? '', (status, statusLen) =>
      readText((ptr, len) => core.viewer_result(isPlaying(game), winner, winnerLen, status, statusLen, ptr, len))));
}
export function mergeGameData(previous, game) {
  const merged={...previous,...game,moves:game.moves??previous?.moves,clocks:game.clocks??previous?.clocks,opening:game.opening??previous?.opening};
  const action=core.viewer_merge(Boolean(previous),previous&&isPlaying(previous),isPlaying(game),typeof game.moves==='string');
  if(action>0){merged.status=previous.status;merged.winner=previous.winner;}
  if(action<0)delete merged.live;
  return merged;
}
export function withLivePosition(game, data, now=performance.now()) {
  const setup=parseFen(data.fen).unwrap();
  const last=parseUci(data.lm??'');
  const clocks={white:Number.isFinite(data.wc)?data.wc:undefined,black:Number.isFinite(data.bc)?data.bc:undefined};
  const live={fen:data.fen,last,clocks,receivedAt:now,turn:setup.turn};
  if(game.live?.fen===live.fen&&game.live?.uci===data.lm&&game.live.clocks.white===clocks.white&&game.live.clocks.black===clocks.black)return game;
  live.uci=data.lm;
  return {...game,live};
}
export function gamePosition(game, previous) {
  const moves=(game.moves??'').trim().split(/\s+/).filter(Boolean);
  if(game.live) {
    const setup=parseFen(game.live.fen).unwrap();
    return {...boardPosition(setup.board),turn:setup.turn,moves,last:game.live.last,fen:game.live.fen,initialFen:game.initialFen,variant:game.variant};
  }
  if(typeof game.moves!=='string')return null;
  const rules=lichessRules(game.variant??'standard');
  let pos,last;
  let start=0;
  if(previous?.position && previous.moves.length<=moves.length && previous.moves.every((m,i)=>moves[i]===m) && previous.initialFen===game.initialFen && previous.variant===game.variant){pos=previous.position.clone();last=previous.last;start=previous.moves.length;}
  else pos=game.initialFen&&game.initialFen!=='startpos'?setupPosition(rules,parseFen(game.initialFen).unwrap()).unwrap():defaultPosition(rules);
  for(let i=start;i<moves.length;i++) {const move=parseSan(pos,moves[i]);if(!move)throw new Error(`Could not read move ${i+1}.`);last=move;pos.play(move);}
  return {...boardPosition(pos.board),turn:pos.turn,moves,last,position:pos,fen:makeFen(pos.toSetup()),initialFen:game.initialFen,variant:game.variant};
}
function boardPosition(board) {
  const squares=[];for(let i=0;i<64;i++){const piece=board.get(i);squares.push(piece?`${piece.color==='white'?'w':'b'}${({pawn:'P',knight:'N',bishop:'B',rook:'R',queen:'Q',king:'K'})[piece.role]}`:null);}
  return {squares};
}
export function clockValues(game, position, now=performance.now()) {
  if(game.live) {
    const values={...game.live.clocks};
    const color=game.live.turn;
    if (isPlaying(game) && Number.isFinite(values[color])) {
      values[color] = withText(game.live.fen, (ptr, len) =>
        core.viewer_remaining(values[color], now - game.live.receivedAt, color === 'white', ptr, len));
    }
    return values;
  }
  if(typeof game.moves!=='string'&&!game.clocks?.length)return {white:undefined,black:undefined};
  const initial=game.clock?.initial;
  const clocks=game.clocks??[];
  const offset=game.initialFen&&game.initialFen!=='startpos'?(parseFen(game.initialFen).unwrap().turn==='black'?1:0):0;
  function sample(black){
    const time=core.viewer_clock_sample(initial,clocks.at(-1),clocks.at(-2),clocks.length,offset,black);
    return Number.isNaN(time)?undefined:time;
  }
  return {white:sample(false),black:sample(true)};
}
export function formatClock(value) {
  return readText((ptr, len) => core.viewer_clock(Number.isFinite(value) ? value : NaN, ptr, len));
}
