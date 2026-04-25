'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import { Chessboard } from 'react-chessboard';
import { Chess } from 'chess.js';
import { motion, AnimatePresence } from 'framer-motion';
import { Flag, RefreshCw, Handshake, ChevronLeft, ChevronRight, RotateCcw, MessageCircle, Send } from 'lucide-react';
import { clsx } from 'clsx';

interface ChessGameProps {
  gameId?: string;
  playerColor?: 'white' | 'black';
  whitePlayer?: { username: string; rating: number; avatar?: string };
  blackPlayer?: { username: string; rating: number; avatar?: string };
  whiteTime?: number;
  blackTime?: number;
  onMove?: (move: string, fen: string) => void;
  onResign?: () => void;
  onDrawOffer?: () => void;
  onTakeback?: () => void;
  isGameOver?: boolean;
  result?: string;
  spectatorMode?: boolean;
  initialFen?: string;
}

const PIECE_SYMBOLS: Record<string, string> = {
  wK: '♔', wQ: '♕', wR: '♖', wB: '♗', wN: '♘', wP: '♙',
  bK: '♚', bQ: '♛', bR: '♜', bB: '♝', bN: '♞', bP: '♟'
};

const formatTime = (ms: number) => {
  const totalSecs = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
};

export function ChessGame({
  gameId, playerColor = 'white', whitePlayer, blackPlayer,
  whiteTime = 300000, blackTime = 300000,
  onMove, onResign, onDrawOffer, onTakeback,
  isGameOver = false, result, spectatorMode = false,
  initialFen
}: ChessGameProps) {
  const [chess] = useState(() => new Chess(initialFen));
  const [fen, setFen] = useState(initialFen || chess.fen());
  const [history, setHistory] = useState<any[]>([]);
  const [viewIndex, setViewIndex] = useState(-1);
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [legalMoves, setLegalMoves] = useState<Record<string, string>>({});
  const [lastMove, setLastMove] = useState<{ from: string; to: string } | null>(null);
  const [checkSquare, setCheckSquare] = useState<string | null>(null);
  const [whiteTimeMs, setWhiteTimeMs] = useState(whiteTime);
  const [blackTimeMs, setBlackTimeMs] = useState(blackTime);
  const [isFlipped, setIsFlipped] = useState(playerColor === 'black');
  const [chatMessages, setChatMessages] = useState<Array<{ username: string; message: string; ts: number }>>([]);
  const [chatInput, setChatInput] = useState('');
  const [showChat, setShowChat] = useState(false);
  const [capturedPieces, setCapturedPieces] = useState({ white: [] as string[], black: [] as string[] });
  const moveListRef = useRef<HTMLDivElement>(null);
  const clockRef = useRef<NodeJS.Timeout | null>(null);

  // Clock management
  useEffect(() => {
    if (isGameOver || chess.isGameOver()) {
      if (clockRef.current) clearInterval(clockRef.current);
      return;
    }

    clockRef.current = setInterval(() => {
      const turn = chess.turn();
      if (turn === 'w') {
        setWhiteTimeMs(t => Math.max(0, t - 100));
      } else {
        setBlackTimeMs(t => Math.max(0, t - 100));
      }
    }, 100);

    return () => { if (clockRef.current) clearInterval(clockRef.current); };
  }, [chess, isGameOver, fen]);

  const getLegalMovesForSquare = useCallback((square: string) => {
    const moves = chess.moves({ square: square as any, verbose: true });
    const highlightSquares: Record<string, string> = {};
    moves.forEach(move => {
      highlightSquares[move.to] = chess.get(move.to as any) ? 
        'rgba(232, 80, 80, 0.5)' : 'radial-gradient(circle, rgba(0,200,100,0.7) 25%, transparent 26%)';
    });
    return highlightSquares;
  }, [chess]);

  const updateCheckState = useCallback(() => {
    if (chess.inCheck()) {
      const pieces = chess.board().flat().filter(Boolean);
      const king = pieces.find(p => p!.type === 'k' && p!.color === chess.turn());
      setCheckSquare(king ? king.square : null);
    } else {
      setCheckSquare(null);
    }
  }, [chess]);

  const handleSquareClick = useCallback((square: string) => {
    if (spectatorMode || isGameOver) return;
    
    const isMyTurn = (chess.turn() === 'w' && playerColor === 'white') || 
                     (chess.turn() === 'b' && playerColor === 'black');
    if (!isMyTurn) return;

    if (selectedSquare) {
      // Try to make the move
      try {
        const move = chess.move({ from: selectedSquare, to: square, promotion: 'q' });
        if (move) {
          const newFen = chess.fen();
          setFen(newFen);
          setLastMove({ from: move.from, to: move.to });
          setHistory(chess.history({ verbose: true }));
          setViewIndex(-1);
          updateCheckState();
          setSelectedSquare(null);
          setLegalMoves({});
          onMove?.(move.from + move.to + (move.promotion || ''), newFen);
          return;
        }
      } catch {}
    }

    // Select piece
    const piece = chess.get(square as any);
    if (piece && piece.color === (playerColor === 'white' ? 'w' : 'b')) {
      setSelectedSquare(square);
      setLegalMoves(getLegalMovesForSquare(square));
    } else {
      setSelectedSquare(null);
      setLegalMoves({});
    }
  }, [chess, selectedSquare, playerColor, spectatorMode, isGameOver, onMove, getLegalMovesForSquare, updateCheckState]);

  const onPieceDrop = useCallback((from: string, to: string) => {
    if (spectatorMode || isGameOver) return false;
    const isMyTurn = (chess.turn() === 'w' && playerColor === 'white') || 
                     (chess.turn() === 'b' && playerColor === 'black');
    if (!isMyTurn) return false;

    try {
      const move = chess.move({ from, to, promotion: 'q' });
      if (move) {
        const newFen = chess.fen();
        setFen(newFen);
        setLastMove({ from: move.from, to: move.to });
        setHistory(chess.history({ verbose: true }));
        setViewIndex(-1);
        updateCheckState();
        setSelectedSquare(null);
        setLegalMoves({});
        onMove?.(from + to, newFen);
        return true;
      }
    } catch {}
    return false;
  }, [chess, playerColor, spectatorMode, isGameOver, onMove, updateCheckState]);

  // External move (opponent or load)
  const makeExternalMove = useCallback((moveStr: string, fenStr?: string) => {
    try {
      if (fenStr) {
        chess.load(fenStr);
        setFen(fenStr);
      } else {
        const from = moveStr.slice(0, 2);
        const to = moveStr.slice(2, 4);
        const promotion = moveStr.length > 4 ? moveStr[4] : 'q';
        chess.move({ from, to, promotion });
        setFen(chess.fen());
        setLastMove({ from, to });
      }
      setHistory(chess.history({ verbose: true }));
      updateCheckState();
    } catch {}
  }, [chess, updateCheckState]);

  const getSquareStyles = () => {
    const styles: Record<string, any> = {};
    
    if (lastMove) {
      styles[lastMove.from] = { background: 'rgba(255, 215, 0, 0.3)' };
      styles[lastMove.to] = { background: 'rgba(255, 215, 0, 0.5)' };
    }
    if (checkSquare) {
      styles[checkSquare] = { background: 'radial-gradient(circle, #ff3333 20%, rgba(255,0,0,0.3) 70%)' };
    }
    if (selectedSquare) {
      styles[selectedSquare] = { background: 'rgba(0, 160, 255, 0.5)' };
    }
    Object.assign(styles, legalMoves);
    
    return styles;
  };

  const displayFen = viewIndex >= 0 && history[viewIndex] 
    ? history[viewIndex].after 
    : fen;

  const navigateHistory = (index: number) => {
    setViewIndex(index);
  };

  const PlayerCard = ({ username, rating, avatar, timeMs, isActive, isTop }: any) => (
    <div className={clsx(
      'flex items-center justify-between p-3 rounded-lg transition-all',
      isActive && !isGameOver ? 'bg-bg-tertiary ring-1 ring-chess-accent/50' : 'bg-bg-secondary/50'
    )}>
      <div className="flex items-center gap-3">
        <div className="w-9 h-9 rounded-full bg-bg-tertiary flex items-center justify-center border border-border-default overflow-hidden">
          {avatar ? (
            <img src={avatar} alt={username} className="w-full h-full object-cover" />
          ) : (
            <span className="text-sm font-bold text-chess-accent">{username?.[0]?.toUpperCase() || '?'}</span>
          )}
        </div>
        <div>
          <div className="font-medium text-sm">{username || 'Anonymous'}</div>
          <div className="text-xs text-text-muted">{rating || '?'}</div>
        </div>
      </div>
      <div className={clsx(
        'font-mono font-bold text-xl px-3 py-1 rounded-lg',
        timeMs < 10000 ? 'clock-urgent bg-red-500/20 text-red-400' :
        timeMs < 30000 ? 'text-orange-400 bg-orange-500/10' :
        isActive && !isGameOver ? 'text-white bg-bg-tertiary' : 'text-text-secondary'
      )}>
        {formatTime(timeMs)}
      </div>
    </div>
  );

  const currentTurn = chess.turn();
  const groupedHistory: Array<[any, any]> = [];
  for (let i = 0; i < history.length; i += 2) {
    groupedHistory.push([history[i], history[i + 1]]);
  }

  return (
    <div className="flex gap-4 items-start justify-center flex-wrap lg:flex-nowrap">
      {/* Board column */}
      <div className="flex flex-col gap-2 w-full max-w-[580px]">
        {/* Top player */}
        <PlayerCard
          username={isFlipped ? whitePlayer?.username : blackPlayer?.username}
          rating={isFlipped ? whitePlayer?.rating : blackPlayer?.rating}
          avatar={isFlipped ? whitePlayer?.avatar : blackPlayer?.avatar}
          timeMs={isFlipped ? whiteTimeMs : blackTimeMs}
          isActive={isFlipped ? currentTurn === 'w' : currentTurn === 'b'}
        />

        {/* Chess Board */}
        <div className="relative rounded-xl overflow-hidden shadow-board">
          <Chessboard
            position={displayFen}
            onSquareClick={handleSquareClick}
            onPieceDrop={onPieceDrop}
            boardOrientation={isFlipped ? 'black' : 'white'}
            customSquareStyles={getSquareStyles()}
            customDarkSquareStyle={{ backgroundColor: '#B58863' }}
            customLightSquareStyle={{ backgroundColor: '#F0D9B5' }}
            animationDuration={150}
            areArrowsAllowed={true}
            arePremovesAllowed={!spectatorMode}
          />
          
          {/* Game over overlay */}
          {isGameOver && result && (
            <div className="absolute inset-0 bg-black/70 flex items-center justify-center backdrop-blur-sm">
              <motion.div 
                initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
                className="text-center bg-bg-secondary border border-border-default rounded-2xl p-8"
              >
                <div className="text-5xl mb-3">
                  {result === 'draw' ? '🤝' : result === playerColor ? '🏆' : '😔'}
                </div>
                <div className="font-display font-black text-2xl text-white mb-1">
                  {result === 'draw' ? 'Draw!' : result === playerColor ? 'You Win!' : 'You Lose'}
                </div>
                <div className="text-text-secondary text-sm">{result === 'draw' ? 'Well played by both' : `${result} wins`}</div>
              </motion.div>
            </div>
          )}
        </div>

        {/* Bottom player */}
        <PlayerCard
          username={isFlipped ? blackPlayer?.username : whitePlayer?.username}
          rating={isFlipped ? blackPlayer?.rating : whitePlayer?.rating}
          avatar={isFlipped ? blackPlayer?.avatar : whitePlayer?.avatar}
          timeMs={isFlipped ? blackTimeMs : whiteTimeMs}
          isActive={isFlipped ? currentTurn === 'b' : currentTurn === 'w'}
        />

        {/* Controls */}
        {!spectatorMode && !isGameOver && (
          <div className="flex gap-2 justify-center">
            <button onClick={onResign} className="flex items-center gap-1.5 px-3 py-2 bg-red-500/10 hover:bg-red-500/20 text-red-400 rounded-lg text-sm transition-colors border border-red-500/20">
              <Flag size={14} /> Resign
            </button>
            <button onClick={onDrawOffer} className="flex items-center gap-1.5 px-3 py-2 bg-bg-tertiary hover:bg-bg-hover text-text-secondary rounded-lg text-sm transition-colors border border-border-default">
              <Handshake size={14} /> Draw
            </button>
            <button onClick={onTakeback} className="flex items-center gap-1.5 px-3 py-2 bg-bg-tertiary hover:bg-bg-hover text-text-secondary rounded-lg text-sm transition-colors border border-border-default">
              <RotateCcw size={14} /> Takeback
            </button>
            <button onClick={() => setIsFlipped(f => !f)} className="flex items-center gap-1.5 px-3 py-2 bg-bg-tertiary hover:bg-bg-hover text-text-secondary rounded-lg text-sm transition-colors border border-border-default">
              <RefreshCw size={14} />
            </button>
          </div>
        )}
      </div>

      {/* Move list & chat column */}
      <div className="w-full lg:w-72 space-y-3">
        {/* Move history */}
        <div className="bg-bg-secondary border border-border-default rounded-xl p-4">
          <h3 className="text-sm font-semibold text-text-secondary mb-3">Moves</h3>
          <div ref={moveListRef} className="max-h-64 overflow-y-auto space-y-1 move-list">
            {groupedHistory.length === 0 ? (
              <p className="text-text-muted text-xs text-center py-4">Game not started</p>
            ) : (
              groupedHistory.map(([wMove, bMove], idx) => (
                <div key={idx} className="flex gap-1 text-sm">
                  <span className="text-text-muted w-8 shrink-0">{idx + 1}.</span>
                  <button 
                    onClick={() => navigateHistory(idx * 2)}
                    className={clsx('flex-1 text-left px-2 py-0.5 rounded transition-colors hover:bg-bg-tertiary',
                      viewIndex === idx * 2 ? 'bg-chess-accent/20 text-chess-accent' : 'text-text-primary'
                    )}
                  >
                    {wMove?.san}
                  </button>
                  {bMove && (
                    <button
                      onClick={() => navigateHistory(idx * 2 + 1)}
                      className={clsx('flex-1 text-left px-2 py-0.5 rounded transition-colors hover:bg-bg-tertiary',
                        viewIndex === idx * 2 + 1 ? 'bg-chess-accent/20 text-chess-accent' : 'text-text-primary'
                      )}
                    >
                      {bMove?.san}
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
          
          {/* Navigation */}
          <div className="flex justify-center gap-1 mt-3">
            <button onClick={() => setViewIndex(0)} className="p-1.5 hover:bg-bg-tertiary rounded transition-colors">
              <ChevronLeft size={14} className="rotate-0" />
            </button>
            <button onClick={() => setViewIndex(Math.max(0, (viewIndex < 0 ? history.length - 1 : viewIndex) - 1))} className="p-1.5 hover:bg-bg-tertiary rounded transition-colors">
              <ChevronLeft size={14} />
            </button>
            <button onClick={() => setViewIndex(Math.min(history.length - 1, (viewIndex < 0 ? history.length - 1 : viewIndex) + 1))} className="p-1.5 hover:bg-bg-tertiary rounded transition-colors">
              <ChevronRight size={14} />
            </button>
            <button onClick={() => setViewIndex(-1)} className="p-1.5 hover:bg-bg-tertiary rounded transition-colors">
              <ChevronRight size={14} className="rotate-0" />
            </button>
          </div>
        </div>

        {/* Chat */}
        <div className="bg-bg-secondary border border-border-default rounded-xl overflow-hidden">
          <button 
            onClick={() => setShowChat(s => !s)}
            className="w-full flex items-center justify-between p-4 hover:bg-bg-tertiary transition-colors"
          >
            <span className="text-sm font-semibold flex items-center gap-2">
              <MessageCircle size={14} /> Chat
            </span>
            <span className="text-xs text-text-muted">{showChat ? '▲' : '▼'}</span>
          </button>
          {showChat && (
            <div className="border-t border-border-default">
              <div className="h-40 overflow-y-auto p-3 space-y-2">
                {chatMessages.map((msg, i) => (
                  <div key={i} className="text-xs">
                    <span className="text-chess-accent font-medium">{msg.username}: </span>
                    <span className="text-text-secondary">{msg.message}</span>
                  </div>
                ))}
              </div>
              <div className="flex gap-2 p-2 border-t border-border-default">
                <input value={chatInput} onChange={e => setChatInput(e.target.value)}
                       placeholder="Say something..." className="input text-xs py-1.5 flex-1" />
                <button className="p-2 hover:bg-bg-tertiary rounded transition-colors">
                  <Send size={14} className="text-text-muted" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
