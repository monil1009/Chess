const express = require('express');
const router = express.Router();
const { getProfile, updateProfile, changePassword, searchUsers, getLeaderboard } = require('../controllers/userController');
const { authenticate } = require('../middleware/auth');

router.get('/search', searchUsers);
router.get('/leaderboard', getLeaderboard);
router.get('/:username', getProfile);
router.patch('/me', authenticate, updateProfile);
router.post('/me/change-password', authenticate, changePassword);

module.exports = router;
