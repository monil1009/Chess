const express = require('express');
const router = express.Router();
const { createGame, getGame, getGames, getUserGames } = require('../controllers/gameController');
const { authenticate, optionalAuth } = require('../middleware/auth');

router.post('/', authenticate, createGame);
router.get('/', getGames);
router.get('/:id', optionalAuth, getGame);
router.get('/user/:username', getUserGames);

module.exports = router;
