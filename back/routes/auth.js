const express = require('express');
const passport = require('passport');
const jwt = require('jsonwebtoken');
const { isEmailAllowed } = require('../config/authAllowlist');
const router = express.Router();

const getClientUrl = () => (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');

router.get(
  '/google',
  passport.authenticate('google', {
    scope: ['profile', 'email'],
    prompt: 'select_account',
  })
);

router.get('/google/callback', (req, res, next) => {
  passport.authenticate('google', { session: false }, (err, user, info) => {
    const clientUrl = getClientUrl();

    if (err) {
      console.error('Error en Google OAuth callback:', err);
      return res.redirect(`${clientUrl}/login?error=auth_failed`);
    }

    if (!user) {
      const reason = info?.message;
      if (reason === 'email_not_allowed') {
        return res.redirect(`${clientUrl}/login?error=unauthorized_email`);
      }
      if (reason === 'email_not_verified') {
        return res.redirect(`${clientUrl}/login?error=email_not_verified`);
      }
      return res.redirect(`${clientUrl}/login?error=auth_failed`);
    }

    if (!process.env.JWT_SECRET) {
      console.error('JWT_SECRET no está configurado en el servidor');
      return res.redirect(`${clientUrl}/login?error=auth_failed`);
    }

    const token = jwt.sign(
      {
        id: user._id,
        email: user.email,
        name: user.name,
        avatar: user.avatar,
      },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );

    return res.redirect(`${clientUrl}?token=${encodeURIComponent(token)}`);
  })(req, res, next);
});

router.get('/user', (req, res) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ user: null });
  }

  try {
    const token = authHeader.slice(7).trim();
    const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });

    if (!isEmailAllowed(decoded.email)) {
      return res.status(403).json({
        user: null,
        msg: 'Correo no autorizado',
        code: 'UNAUTHORIZED_EMAIL',
      });
    }

    res.json({
      user: {
        _id: decoded.id,
        email: decoded.email,
        name: decoded.name,
        avatar: decoded.avatar,
      },
    });
  } catch {
    res.status(401).json({ user: null });
  }
});

router.post('/logout', (req, res) => {
  res.json({ ok: true });
});

module.exports = router;