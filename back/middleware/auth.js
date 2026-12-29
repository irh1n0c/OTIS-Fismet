const jwt = require('jsonwebtoken');
const { isEmailAllowed } = require('../config/authAllowlist');

function ensureAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ msg: 'No autorizado' });
  }

  try {
    const token = authHeader.slice(7).trim();
    const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });

    if (!isEmailAllowed(decoded.email)) {
      return res.status(403).json({
        msg: 'Correo no autorizado',
        code: 'UNAUTHORIZED_EMAIL',
      });
    }

    req.user = decoded;
    next();
  } catch {
    res.status(401).json({ msg: 'Token inválido' });
  }
}

module.exports = { ensureAuth };