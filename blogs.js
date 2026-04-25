const express = require('express');
const router = express.Router();
const { createPost, getPosts, getPost, addComment } = require('../controllers/blogController');
const { authenticate, requireAdmin } = require('../middleware/auth');

router.get('/', getPosts);
router.post('/', authenticate, requireAdmin, createPost);
router.get('/:slug', getPost);
router.post('/:slug/comments', authenticate, addComment);

module.exports = router;
