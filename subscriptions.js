'use strict';
const express = require('express');
const router  = express.Router();
const {
  getPlans, getMySubscription, subscribePlan, cancelSubscription,
} = require('../controllers/subscriptionController');
const { authenticate } = require('../middleware/auth');

router.get('/plans',    getPlans);
router.get('/mine',     authenticate, getMySubscription);
router.post('/subscribe', authenticate, subscribePlan);
router.post('/cancel',    authenticate, cancelSubscription);

module.exports = router;
