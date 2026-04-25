'use strict';
const express = require('express');
const router  = express.Router();
const {
  registerCoach, listCoaches, getCoach, getMyCoachProfile,
  setAvailability, bookSession, getMySessions, updateSession, leaveReview,
} = require('../controllers/coachController');
const { authenticate, optionalAuth } = require('../middleware/auth');

router.get('/',           optionalAuth, listCoaches);
router.get('/me',         authenticate, getMyCoachProfile);
router.get('/:coachId',   optionalAuth, getCoach);

router.post('/register',       authenticate, registerCoach);
router.put('/availability',    authenticate, setAvailability);
router.post('/:coachId/book',  authenticate, bookSession);

router.get('/sessions/mine',          authenticate, getMySessions);
router.patch('/sessions/:sessionId',  authenticate, updateSession);
router.post('/sessions/:sessionId/review', authenticate, leaveReview);

module.exports = router;
