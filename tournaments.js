// tournaments.js
const express = require('express');
const router = express.Router();
const { createTournament, getTournaments, getTournament, joinTournament, leaveTournament } = require('../controllers/tournamentController');
const { authenticate, requireAdmin } = require('../middleware/auth');

router.get('/', getTournaments);
router.get('/:id', getTournament);
router.post('/', authenticate, requireAdmin, createTournament);
router.post('/:id/join', authenticate, joinTournament);
router.post('/:id/leave', authenticate, leaveTournament);

module.exports = router;
