const express = require('express');
const router = express.Router();
const { getStats, getUsers, banUser, unbanUser, updatePuzzle, setUserRole } = require('../controllers/adminController');
const { authenticate, requireAdmin } = require('../middleware/auth');

router.use(authenticate, requireAdmin);

router.get('/stats', getStats);
router.get('/users', getUsers);
router.post('/users/:id/ban', banUser);
router.post('/users/:id/unban', unbanUser);
router.post('/users/:id/role', setUserRole);
router.patch('/puzzles/:id', updatePuzzle);

module.exports = router;
