'use strict';
const { Chess }  = require('chess.js');
const pool       = require('../engine/EnginePool');
const { query }  = require('../config/database');
const { cache }  = require('../config/redis');
const logger     = require('../utils/logger');
const {
  requireAnalysisQuota, incrementAnalysisUsage, detectBrilliancy,
} = require('./subscriptionController');

const classifyMove = (cpLoss) => {
  if (cpLoss <=  0) return { label: 'Best',       emoji: '✨', color: '#00ff88' };
  if (cpLoss <= 10) return { label: 'Excellent',  emoji: '!',  color: '#66ff66' };
  if (cpLoss <= 25) return { label: 'Good',       emoji: '⬡',  color: '#88ff44' };
  if (cpLoss <= 50) return { label: 'Inaccuracy', emoji: '?!', color: '#ffcc00' };
  if (cpLoss <= 100)return { label: 'Mistake',    emoji: '?',  color: '#ff8800' };
  return              { label: 'Blunder',     emoji: '??', color: '#ff2200' };
};
const calculateAccuracy = (moves) => {
  if (!moves.length) return 100;
  return Math.round(Math.max(0, 100 - moves.reduce((s,m)=>s+(m.cpLoss||0),0)/moves.length)*10)/10;
};

const analyzeGame = [
  requireAnalysisQuota,
  async (req, res) => {
    try {
      const { pgn, fen, gameId } = req.body;
      const quota = req.analysisQuota || { plan:'free', depth:12, multipv:1, brilliancy:false };

      if (gameId) {
        const cached = await cache.get(`analysis:${gameId}:${quota.plan}`);
        if (cached) return res.json(cached);
      }

      if (!pool.isAvailable) {
        return res.json({ error:'Engine not available', fallback:true,
          message:'Stockfish is starting up. Try again in a moment.' });
      }

      const chess = new Chess();
      if (pgn)      { try { chess.loadPgn(pgn); } catch { return res.status(400).json({error:'Invalid PGN'}); } }
      else if (fen) { try { chess.load(fen);    } catch { return res.status(400).json({error:'Invalid FEN'}); } }

      const moves = chess.history({ verbose: true });
      if (!moves.length) return res.json({ analysis:[], accuracy:{white:100,black:100} });

      const replay = new Chess();
      const analysis = [];
      let prevCp = 0;

      for (let i = 0; i < moves.length; i++) {
        const fenBefore = replay.fen();
        const move = moves[i];
        let engineResult = null;
        try { engineResult = await pool.analyze(fenBefore, quota.depth, quota.multipv); }
        catch (e) { logger.warn(`Analysis skip move ${i+1}: ${e.message}`); }
        replay.move(move);

        let cpLoss = 0;
        let classification = { label:'Book', emoji:'●', color:'#888888' };
        if (engineResult?.score) {
          const s = engineResult.score;
          const rawCp = s.scoreType==='cp' ? s.score : (s.score>0?9999:-9999);
          cpLoss = Math.max(0, Math.round((prevCp-rawCp)*(move.color==='w'?1:-1)));
          classification = classifyMove(cpLoss);
          prevCp = rawCp;
        }

        analysis.push({
          moveNumber: Math.ceil((i+1)/2), color:move.color, move:move.san,
          uci: move.from+move.to+(move.promotion||''),
          from:move.from, to:move.to, fen:replay.fen(),
          classification, cpLoss,
          bestMove: engineResult?.bestmove||null,
          score:    engineResult?.score||null,
          lines:    quota.multipv > 1 ? (engineResult?.lines||[]) : undefined,
        });
      }

      const brilliancies = quota.brilliancy ? detectBrilliancy(analysis) : [];

      const result = {
        analysis,
        accuracy: {
          white: calculateAccuracy(analysis.filter(m=>m.color==='w')),
          black: calculateAccuracy(analysis.filter(m=>m.color==='b')),
        },
        brilliancies,
        plan:      quota.plan,
        depth_used:quota.depth,
      };

      if (gameId) await cache.set(`analysis:${gameId}:${quota.plan}`, result, 3600*24);
      if (req.user) {
        await incrementAnalysisUsage(req.user.id);
        await query(
          'INSERT INTO analysis_log (user_id, game_id, depth_used, brilliancy) VALUES ($1,$2,$3,$4)',
          [req.user.id, gameId||null, quota.depth, brilliancies.length?JSON.stringify(brilliancies):null]
        );
      }
      res.json(result);
    } catch (error) {
      logger.error('analyzeGame:', error);
      res.status(500).json({ error:'Analysis failed' });
    }
  }
];

const getPositionEval = async (req, res) => {
  try {
    const { fen, depth='18', multiPV='3' } = req.query;
    if (!fen) return res.status(400).json({ error:'FEN required' });
    const cacheKey = `eval:${fen}:${depth}:${multiPV}`;
    const cached = await cache.get(cacheKey);
    if (cached) return res.json(cached);
    if (!pool.isAvailable) return res.json({ error:'Engine not available', eval:0 });
    const result = await pool.analyze(fen, parseInt(depth,10), parseInt(multiPV,10));
    if (result) await cache.set(cacheKey, result, 3600);
    res.json(result||{error:'No result'});
  } catch (error) {
    res.status(500).json({ error:'Evaluation failed' });
  }
};

const engineStatus = (_req, res) =>
  res.json({ available: pool.isAvailable, ...pool.stats });

module.exports = { analyzeGame, getPositionEval, engineStatus };
