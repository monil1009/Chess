const { v4: uuidv4 } = require('uuid');
const { query } = require('../config/database');
const { cache } = require('../config/redis');

const createPost = async (req, res) => {
  try {
    const { title, content, excerpt, category, tags, published } = req.body;
    if (!title || !content) return res.status(400).json({ error: 'Title and content required' });
    
    const id = uuidv4();
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    
    const result = await query(`
      INSERT INTO blog_posts (id, title, slug, content, excerpt, category, tags, author_id, 
        published, created_at, updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW(),NOW())
      RETURNING *
    `, [id, title, slug + '-' + Date.now(), content, excerpt || content.substring(0, 200), 
        category || 'general', JSON.stringify(tags || []), req.user.id, published || false]);

    await cache.del('blog:posts:1');
    res.status(201).json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ error: 'Failed to create post' });
  }
};

const getPosts = async (req, res) => {
  try {
    const { category, page = 1, limit = 10, published = 'true' } = req.query;
    const offset = (page - 1) * limit;
    
    const cacheKey = `blog:posts:${category || 'all'}:${page}`;
    const cached = await cache.get(cacheKey);
    if (cached) return res.json(cached);

    let conditions = ['bp.published = true'];
    let params = [];
    
    if (category) {
      params.push(category);
      conditions.push(`bp.category = $${params.length}`);
    }
    if (req.user?.role === 'admin' && published === 'all') {
      conditions = [];
    }

    const result = await query(`
      SELECT bp.id, bp.title, bp.slug, bp.excerpt, bp.category, bp.tags, bp.published,
             bp.created_at, bp.updated_at, bp.view_count,
             u.username as author_username, u.avatar as author_avatar,
             COUNT(bc.id) as comment_count
      FROM blog_posts bp
      LEFT JOIN users u ON bp.author_id = u.id
      LEFT JOIN blog_comments bc ON bp.id = bc.post_id AND bc.is_deleted = false
      ${conditions.length ? 'WHERE ' + conditions.join(' AND ') : ''}
      GROUP BY bp.id, u.username, u.avatar
      ORDER BY bp.created_at DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}
    `, [...params, parseInt(limit), offset]);

    const countResult = await query(`
      SELECT COUNT(*) FROM blog_posts bp
      ${conditions.length ? 'WHERE ' + conditions.join(' AND ') : ''}
    `, params);

    const data = { posts: result.rows, total: parseInt(countResult.rows[0].count), page: parseInt(page) };
    await cache.set(cacheKey, data, 120);
    res.json(data);
  } catch (error) {
    res.status(500).json({ error: 'Failed to get posts' });
  }
};

const getPost = async (req, res) => {
  try {
    const { slug } = req.params;
    
    const result = await query(`
      SELECT bp.*, u.username as author_username, u.avatar as author_avatar, u.bio as author_bio
      FROM blog_posts bp
      LEFT JOIN users u ON bp.author_id = u.id
      WHERE bp.slug = $1 AND bp.published = true
    `, [slug]);

    if (!result.rows.length) return res.status(404).json({ error: 'Post not found' });

    const post = result.rows[0];
    
    // Increment view count
    await query('UPDATE blog_posts SET view_count = view_count + 1 WHERE id = $1', [post.id]);

    // Get comments
    const comments = await query(`
      SELECT bc.*, u.username, u.avatar
      FROM blog_comments bc
      JOIN users u ON bc.user_id = u.id
      WHERE bc.post_id = $1 AND bc.is_deleted = false
      ORDER BY bc.created_at ASC
    `, [post.id]);

    post.comments = comments.rows;
    res.json(post);
  } catch (error) {
    res.status(500).json({ error: 'Failed to get post' });
  }
};

const addComment = async (req, res) => {
  try {
    const { slug } = req.params;
    const { content } = req.body;
    if (!content || content.length < 3) return res.status(400).json({ error: 'Comment too short' });

    const postResult = await query('SELECT id FROM blog_posts WHERE slug = $1 AND published = true', [slug]);
    if (!postResult.rows.length) return res.status(404).json({ error: 'Post not found' });

    const id = uuidv4();
    const result = await query(`
      INSERT INTO blog_comments (id, post_id, user_id, content, created_at)
      VALUES ($1,$2,$3,$4,NOW())
      RETURNING *
    `, [id, postResult.rows[0].id, req.user.id, content]);

    const comment = await query(`
      SELECT bc.*, u.username, u.avatar
      FROM blog_comments bc
      JOIN users u ON bc.user_id = u.id
      WHERE bc.id = $1
    `, [id]);

    res.status(201).json(comment.rows[0]);
  } catch (error) {
    res.status(500).json({ error: 'Failed to add comment' });
  }
};

module.exports = { createPost, getPosts, getPost, addComment };
