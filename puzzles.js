const express = require('express');
const router = express.Router();
const { 
  getPuzzle, getRandomPuzzle, submitPuzzleSolution, getPuzzleThemes,
  startPuzzleRush, submitRushAnswer, getRushLeaderboard 
} = require('../controllers/puzzleController');
const { authenticate, optionalAuth } = require('../middleware/auth');

router.get('/random', optionalAuth, getRandomPuzzle);
router.get('/themes', getPuzzleThemes);
router.post('/rush/start', optionalAuth, startPuzzleRush);
router.post('/rush/answer', optionalAuth, submitRushAnswer);
router.get('/rush/leaderboard', getRushLeaderboard);
router.get('/:id', getPuzzle);
router.post('/:id/solve', optionalAuth, submitPuzzleSolution);

module.exports = router;
