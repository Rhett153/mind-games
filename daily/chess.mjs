// Validate composed positions with no castling or en passant rights.
const files = 'abcdefgh';
const ranks = '12345678';
const cells = [...files].flatMap(file => [...ranks].map(rank => file+rank));
const isWhite = piece => piece && piece===piece.toUpperCase();

function readBoard(fen) {
  const rows = fen?.split('/');
  if (rows?.length!==8) throw Error('Use eight ranks of FEN placement.');
  const board = {};
  rows.forEach((row,y)=>{
    let x=0;
    for (const value of row) {
      if (/^[1-8]$/.test(value)) x+=Number(value);
      else if (/^[kqrbnp]$/i.test(value) && x<8) {
        board[files[x]+ranks[7-y]]=value;
        x++;
      } else throw Error('Invalid FEN piece.');
    }
    if (x!==8) throw Error('Each FEN rank must contain eight squares.');
  });
  for (const king of ['K','k']) {
    if (Object.values(board).filter(piece=>piece===king).length!==1) throw Error('A chess position needs one king per side.');
  }
  if (Object.entries(board).some(([square,piece])=>/[18]$/.test(square) && /p/i.test(piece))) throw Error('A pawn cannot start on a promotion rank.');
  return board;
}

function attacks(board,from,to) {
  const x=files.indexOf(from[0]),y=ranks.indexOf(from[1]);
  const dx=files.indexOf(to[0])-x,dy=ranks.indexOf(to[1])-y;
  const ax=Math.abs(dx),ay=Math.abs(dy);
  if (!ax && !ay) return false;
  const piece=board[from].toLowerCase();
  if (piece==='p') return ax===1 && dy===(isWhite(board[from]) ? 1 : -1);
  if (piece==='k') return ax<=1 && ay<=1;
  if (piece==='n') return ax*ay===2;
  if (!(ax===ay ? piece==='b' || piece==='q' : (!ax || !ay) && (piece==='r' || piece==='q'))) return false;
  for (let i=1;i<Math.max(ax,ay);i++) {
    if (board[files[x+i*Math.sign(dx)]+ranks[y+i*Math.sign(dy)]]) return false;
  }
  return true;
}

function checked(board,white) {
  const king=Object.keys(board).find(square=>board[square]===(white ? 'K' : 'k'));
  return Object.keys(board).some(from=>isWhite(board[from])!==white && attacks(board,from,king));
}

function move(board,from,to) {
  const next={...board,[to]:board[from]};
  delete next[from];
  return next;
}

function* legalMoves(board,white) {
  for (const [from,piece] of Object.entries(board)) {
    if (isWhite(piece)!==white) continue;
    for (const to of cells) {
      if (board[to] && (isWhite(board[to])===white || /k/i.test(board[to]))) continue;
      let legal=attacks(board,from,to);
      if (/p/i.test(piece)) {
        const step=white?1:-1;
        if (from[0]===to[0] && !board[to]) {
          legal=Number(to[1])===Number(from[1])+step ||
            (Number(from[1])===(white?2:7) && Number(to[1])===Number(from[1])+2*step && !board[from[0]+(Number(from[1])+step)]);
        } else if (!board[to]) legal=false;
        if (legal && /[18]$/.test(to)) throw Error('Compose a position without a promotion move in the solution tree.');
      }
      if (!legal) continue;
      const after=move(board,from,to);
      if (!checked(after,white)) yield [from+to,after];
    }
  }
}

export function validateChess(puzzle) {
  const board=readBoard(puzzle.fen);
  if (checked(board,false)) throw Error('Black cannot be in check before White moves.');
  const legal=[...legalMoves(board,true)];
  const afterSetup=legal.find(([uci])=>uci===puzzle.setup?.[0])?.[1];
  if (!afterSetup || !puzzle.setup?.[1] || !puzzle.reply?.[1]) throw Error('Give a legal first move and a named Black reply.');
  const replies=[...legalMoves(afterSetup,false)];
  if (replies.length!==1 || replies[0][0]!==puzzle.reply[0]) throw Error('The first move must force the displayed Black reply.');
  const mates=[...legalMoves(replies[0][1],true)].filter(([,after])=>checked(after,false) && [...legalMoves(after,false)].length===0);
  if (!Array.isArray(puzzle.mate) || mates.length!==puzzle.mate.length ||
      !mates.every(([uci])=>puzzle.mate.some(([move,san])=>move===uci && typeof san==='string' && san.endsWith('#')))) {
    throw Error('List every legal finishing mate.');
  }
}
