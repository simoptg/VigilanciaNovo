const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

// Chave secreta para JWT (usar variável de ambiente em produção)
if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET e obrigatoria em producao');
}
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(48).toString('base64url');
const JWT_OPTIONS = { algorithm: 'HS256', issuer: 'vigilancia-novo', audience: 'vigilancia-novo' };

// Configuração de segurança para tokens
const TOKEN_EXPIRY = '24h'; // Token expira em 24 horas
const REFRESH_TOKEN_EXPIRY = '7d'; // Token de refresh expira em 7 dias

/**
 * Hash seguro de senha com bcrypt
 * @param {string} password - Senha em texto puro
 * @returns {Promise<string>} - Hash da senha
 */
async function hashPassword(password) {
  const saltRounds = 12; // Número de rounds de salt (mais alto = mais seguro mas mais lento)
  return bcrypt.hash(password, saltRounds);
}

/**
 * Verifica se a senha corresponde ao hash
 * @param {string} password - Senha em texto puro
 * @param {string} hash - Hash armazenado
 * @returns {Promise<boolean>}
 */
async function verifyPassword(password, hash) {
  return bcrypt.compare(password, hash);
}

/**
 * Gera um JWT access token
 * @param {object} user - Dados do utilizador
 * @returns {string} - JWT token
 */
function generateAccessToken(user) {
  return jwt.sign(
    {
      id: user.id,
      email: user.email,
      nome: user.nome,
      role: user.role || 'user'
    },
    JWT_SECRET,
    { ...JWT_OPTIONS, expiresIn: TOKEN_EXPIRY }
  );
}

/**
 * Gera um JWT refresh token
 * @param {object} user - Dados do utilizador
 * @returns {string} - JWT refresh token
 */
function generateRefreshToken(user) {
  return jwt.sign(
    { id: user.id, type: 'refresh', jti: crypto.randomUUID() },
    JWT_SECRET,
    { ...JWT_OPTIONS, expiresIn: REFRESH_TOKEN_EXPIRY }
  );
}

/**
 * Verifica e decodifica um JWT token
 * @param {string} token - JWT token
 * @returns {object|null} - Payload decodificado ou null se inválido
 */
function verifyToken(token) {
  try {
    return jwt.verify(token, JWT_SECRET, JWT_OPTIONS);
  } catch (error) {
    return null;
  }
}

/**
 * Middleware para autenticação - verifica se o token é válido
 */
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && /^Bearer\s+(.+)$/i.exec(authHeader)?.[1];

  if (!token) {
    return res.status(401).json({ 
      erro: 'Token não fornecido',
      codigo: 'TOKEN_MISSING' 
    });
  }

  const decoded = verifyToken(token);
  if (!decoded) {
    return res.status(403).json({ 
      erro: 'Token inválido ou expirado',
      codigo: 'TOKEN_INVALID' 
    });
  }

  req.user = decoded;
  next();
}

/**
 * Middleware para verificar se o utilizador é administrador
 */
function requireAdmin(req, res, next) {
  if (req.user && req.user.role === 'admin') {
    next();
  } else {
    return res.status(403).json({ 
      erro: 'Acesso negado - Privilégios de administrador necessários',
      codigo: 'UNAUTHORIZED_ROLE' 
    });
  }
}

/**
 * Middleware para verificar se o utilizador é autenticado
 */
function requireAuth(req, res, next) {
  if (req.user) {
    next();
  } else {
    return res.status(401).json({ 
      erro: 'Autenticação necessária',
      codigo: 'UNAUTHORIZED' 
    });
  }
}

/**
 * Valida a força da senha
 * Requisitos:
 * - Mínimo 8 caracteres
 * - Pelo menos uma maiúscula
 * - Pelo menos uma minúscula
 * - Pelo menos um número
 * - Pelo menos um caractere especial
 */
function validatePassword(password) {
  const errors = [];

  if (password.length < 8) {
    errors.push('A senha deve ter pelo menos 8 caracteres');
  }
  if (!/[A-Z]/.test(password)) {
    errors.push('A senha deve conter pelo menos uma letra maiúscula');
  }
  if (!/[a-z]/.test(password)) {
    errors.push('A senha deve conter pelo menos uma letra minúscula');
  }
  if (!/\d/.test(password)) {
    errors.push('A senha deve conter pelo menos um número');
  }
  if (!/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(password)) {
    errors.push('A senha deve conter pelo menos um caractere especial (!@#$%^&*, etc.)');
  }

  return {
    isValid: errors.length === 0,
    errors
  };
}

/**
 * Valida email
 */
function validateEmail(email) {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email);
}

/**
 * Sanitiza dados do utilizador (remove dados sensíveis)
 */
function sanitizeUser(user) {
  const { password, ...sanitized } = user;
  return sanitized;
}

module.exports = {
  hashPassword,
  verifyPassword,
  generateAccessToken,
  generateRefreshToken,
  verifyToken,
  authenticateToken,
  requireAdmin,
  requireAuth,
  validatePassword,
  validateEmail,
  sanitizeUser,
  JWT_SECRET
};
