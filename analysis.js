'use strict';
const express = require('express');
const router  = express.Router();
const { analyzeGame, getPositionEval, engineStatus } = require('../controllers/analysisController');
const { optionalAuth } = require('../middleware/auth');

// analyzeGame is an array [requireAnalysisQuota, handler]
router.post('/game', optionalAuth, ...analyzeGame);
router.get('/eval',  getPositionEval);
router.get('/engine-status', engineStatus);

module.exports = router;
