const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { signToken, requireAuth } = require('../middleware/auth');

const router = express.Router();

router.post('/register', async (req, res) => {
  try {
    const fullName = String(req.body.fullName || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const phone = String(req.body.phone || '').trim() || null;

    if (!fullName || !email || password.length < 6) {
      return res.status(400).json({
        error: 'Full name, valid email, and password (min 6 characters) are required.'
      });
    }

    const existing = await db.queryOne('SELECT user_id FROM users WHERE email = ?', [email]);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const result = await db.execute(
      `INSERT INTO users (full_name, email, password_hash, phone, role)
       VALUES (?, ?, ?, ?, 'CUSTOMER')`,
      [fullName, email, passwordHash, phone]
    );

    const user = await db.queryOne(
      'SELECT user_id, full_name, email, phone, role, created_at FROM users WHERE user_id = ?',
      [result.insertId]
    );
    const token = signToken(user);

    return res.status(201).json({ user, token });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY' || String(err.message).toLowerCase().includes('unique')) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }
    console.error('Register error:', err);
    return res.status(500).json({ error: 'Registration failed.' });
  }
});

router.post('/login', async (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const userRow = await db.queryOne(
      'SELECT user_id, full_name, email, password_hash, phone, role, created_at FROM users WHERE email = ?',
      [email]
    );

    if (!userRow) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const valid = await bcrypt.compare(password, userRow.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const user = {
      user_id: userRow.user_id,
      full_name: userRow.full_name,
      email: userRow.email,
      phone: userRow.phone,
      role: userRow.role,
      created_at: userRow.created_at
    };
    const token = signToken(user);

    return res.json({ user, token });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ error: 'Sign-in failed.' });
  }
});

router.get('/me', requireAuth, async (req, res) => {
  try {
    const user = await db.queryOne(
      'SELECT user_id, full_name, email, phone, role, created_at FROM users WHERE user_id = ?',
      [req.user.user_id]
    );
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }
    return res.json({ user });
  } catch (err) {
    console.error('Me error:', err);
    return res.status(500).json({ error: 'Failed to load profile.' });
  }
});

router.post('/logout', (_req, res) => {
  return res.json({ message: 'Logged out successfully.' });
});

module.exports = router;
