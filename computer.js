'use strict';

const express = require('express');
const router  = express.Router();
const {
  createComputerGame,
  submitMove,
  resignComputerGame,
  getComputerGame,
  getDifficulties,
} = require('../controllers/computerController');
const { authenticate } = require('../middleware/auth');

// List available difficulties (public — so the lobby can show them pre-login)
router.get('/difficulties', getDifficulties);

// All game routes require a valid JWT
router.use(authenticate);

// Create a new Human-vs-Computer game
router.post('/games', createComputerGame);

// Load an existing computer game
router.get('/games/:gameId', getComputerGame);

// Player submits a move (engine responds synchronously in the same response)
router.post('/games/:gameId/move', submitMove);

// Player resigns
router.post('/games/:gameId/resign', resignComputerGame);

module.exports = router;
