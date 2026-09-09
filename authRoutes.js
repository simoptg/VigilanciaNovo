const crypto = require('crypto');
const express = require('express');
const router = express.Router();
const { hashPassword, verifyPassword, generateAccessToken, generateRefreshToken, validatePassword, validateEmail, verifyToken, authenticateToken, requireAdmin, sanitizeUser } = require('./auth');

let db = null;
const attempts = new Map();
const WINDOW = 15 * 60 * 1000;
const MAX_ATTEMPTS = 8;
function setDb(database) { db = database; }
function hash(token) { return crypto.createHash('sha256').update(token).digest('hex'); }
function email(value) { return typeof value === 'string' ? value.trim().toLowerCase() : ''; }
function key(req, address) { return `${req.ip}:${address}`; }
function blocked(id) { const entry = attempts.get(id); if (!entry || entry.until < Date.now()) { attempts.delete(id); return false; } return entry.count >= MAX_ATTEMPTS; }
function failure(id) { const entry = attempts.get(id); if (!entry || entry.until < Date.now()) attempts.set(id, { count: 1, until: Date.now() + WINDOW }); else entry.count += 1; }
async function protectedAdminId() {
  const result = await db.execute("SELECT id FROM users WHERE is_primary_admin = 1 LIMIT 1");
  return result.rows[0] ? Number(result.rows[0].id) : null;
}
async function issueTokens(user) {
  const accessToken = generateAccessToken(user);
  const refreshToken = generateRefreshToken(user);
  const decoded = verifyToken(refreshToken);
  await db.execute({ sql: "INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, datetime('now', '+7 days'))", args: [decoded.jti, user.id, hash(refreshToken)] });
  return { accessToken, refreshToken, expiresIn: '24h' };
}

// Only the first account may be created anonymously. Afterwards, creating an
// account requires an existing administrator session.
router.post('/register', async (req, res) => {
  try {
    const nome = typeof req.body.nome === 'string' ? req.body.nome.trim() : '';
    const address = email(req.body.email);
    const { password, confirmPassword } = req.body;
    if (!nome || !address || !password || !confirmPassword) return res.status(400).json({ erro: 'Nome, email e senha sao obrigatorios.' });
    if (!validateEmail(address)) return res.status(400).json({ erro: 'Email invalido.' });
    if (password !== confirmPassword) return res.status(400).json({ erro: 'As senhas nao coincidem.' });
    const strength = validatePassword(password);
    if (!strength.isValid) return res.status(400).json({ erro: 'Senha fraca.', detalhes: strength.errors });
    const count = await db.execute('SELECT COUNT(*) AS total FROM users');
    if (Number(count.rows[0].total) > 0) {
      const token = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '')?.[1];
      const actor = token && verifyToken(token);
      if (!actor || actor.role !== 'admin') return res.status(403).json({ erro: 'O registo inicial ja foi concluido. Apenas um administrador pode criar contas.' });
    }
    const existing = await db.execute({ sql: 'SELECT id FROM users WHERE email = ?', args: [address] });
    if (existing.rows.length) return res.status(409).json({ erro: 'Email ja registado.' });
    const result = await db.execute({ sql: "INSERT INTO users (nome, email, password, role) VALUES (?, ?, ?, 'admin')", args: [nome, address, await hashPassword(password)] });
    if (Number(count.rows[0].total) === 0) {
      await db.execute({ sql: 'UPDATE users SET is_primary_admin = 1 WHERE id = ?', args: [Number(result.lastInsertRowid)] });
    }
    // libSQL/Turso devolve lastInsertRowid como BigInt, que nao pode ser
    // serializado no payload JSON de um JWT.
    const user = { id: Number(result.lastInsertRowid), nome, email: address, role: 'admin' };
    res.status(201).json({ mensagem: 'Conta criada com sucesso.', user, tokens: await issueTokens(user) });
  } catch (error) { console.error('Erro no registo:', error); res.status(500).json({ erro: 'Erro ao registar utilizador.' }); }
});

router.post('/login', async (req, res) => {
  const address = email(req.body.email);
  const attemptKey = key(req, address);
  try {
    if (blocked(attemptKey)) return res.status(429).json({ erro: 'Demasiadas tentativas. Tente novamente dentro de alguns minutos.' });
    if (!address || typeof req.body.password !== 'string') return res.status(400).json({ erro: 'Email e senha sao obrigatorios.' });
    const result = await db.execute({ sql: 'SELECT * FROM users WHERE email = ?', args: [address] });
    const user = result.rows[0];
    if (!user || !Number(user.is_active) || !(await verifyPassword(req.body.password, user.password))) { failure(attemptKey); return res.status(401).json({ erro: 'Email ou senha incorretos.' }); }
    attempts.delete(attemptKey);
    await db.execute({ sql: "UPDATE users SET last_login = datetime('now') WHERE id = ?", args: [user.id] });
    res.json({ mensagem: 'Login realizado com sucesso.', user: sanitizeUser(user), tokens: await issueTokens(user) });
  } catch (error) { console.error('Erro no login:', error); res.status(500).json({ erro: 'Erro ao fazer login.' }); }
});

router.post('/refresh', async (req, res) => {
  try {
    const refreshToken = req.body.refreshToken;
    const decoded = refreshToken && verifyToken(refreshToken);
    if (!decoded || decoded.type !== 'refresh' || !decoded.jti) return res.status(403).json({ erro: 'Sessao invalida ou expirada.' });
    const stored = await db.execute({ sql: "SELECT rt.id FROM refresh_tokens rt JOIN users u ON u.id = rt.user_id WHERE rt.id = ? AND rt.token_hash = ? AND rt.revoked_at IS NULL AND rt.expires_at > datetime('now') AND u.is_active = 1", args: [decoded.jti, hash(refreshToken)] });
    if (!stored.rows.length) return res.status(403).json({ erro: 'Sessao invalida ou expirada.' });
    const users = await db.execute({ sql: 'SELECT * FROM users WHERE id = ?', args: [decoded.id] });
    const user = users.rows[0];
    await db.execute({ sql: "UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE id = ?", args: [decoded.jti] });
    res.json({ tokens: await issueTokens(user) });
  } catch (error) { console.error('Erro ao renovar sessao:', error); res.status(500).json({ erro: 'Erro ao renovar sessao.' }); }
});

router.get('/me', authenticateToken, async (req, res) => {
  const result = await db.execute({ sql: 'SELECT * FROM users WHERE id = ? AND is_active = 1', args: [req.user.id] });
  if (!result.rows.length) return res.status(401).json({ erro: 'Utilizador nao encontrado ou inativo.' });
  res.json({ user: sanitizeUser(result.rows[0]) });
});
router.post('/logout', authenticateToken, async (req, res) => {
  if (req.body.refreshToken) await db.execute({ sql: "UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE token_hash = ? AND user_id = ?", args: [hash(req.body.refreshToken), req.user.id] });
  res.json({ mensagem: 'Logout realizado com sucesso.' });
});
router.put('/change-password', authenticateToken, async (req, res) => {
  const { currentPassword, newPassword, confirmPassword } = req.body;
  const strength = validatePassword(newPassword || '');
  if (!currentPassword || newPassword !== confirmPassword || !strength.isValid) return res.status(400).json({ erro: 'Verifique os dados da nova senha.', detalhes: strength.errors });
  const result = await db.execute({ sql: 'SELECT * FROM users WHERE id = ?', args: [req.user.id] });
  const user = result.rows[0];
  if (!user || !(await verifyPassword(currentPassword, user.password))) return res.status(401).json({ erro: 'Senha atual incorreta.' });
  await db.execute({ sql: 'UPDATE users SET password = ? WHERE id = ?', args: [await hashPassword(newPassword), user.id] });
  await db.execute({ sql: "UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL", args: [user.id] });
  res.json({ mensagem: 'Senha alterada com sucesso.' });
});

// User management is restricted to administrators. All accounts are
// administrators because the operational API is intentionally admin-only.
router.get('/users', authenticateToken, requireAdmin, async (req, res) => {
  const result = await db.execute('SELECT id, nome, email, role, is_active, created_at, last_login FROM users ORDER BY nome COLLATE NOCASE');
  const protectedId = await protectedAdminId();
  res.json({ users: result.rows.map(user => ({ ...user, id: Number(user.id), is_active: Number(user.is_active), is_protected: Number(user.id) === protectedId })) });
});
router.post('/users', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const nome = typeof req.body.nome === 'string' ? req.body.nome.trim() : '';
    const address = email(req.body.email);
    const password = req.body.password;
    if (!nome || !address || !password) return res.status(400).json({ erro: 'Nome, email e senha sao obrigatorios.' });
    if (!validateEmail(address)) return res.status(400).json({ erro: 'Email invalido.' });
    const strength = validatePassword(password);
    if (!strength.isValid) return res.status(400).json({ erro: 'Senha fraca.', detalhes: strength.errors });
    const existing = await db.execute({ sql: 'SELECT id FROM users WHERE email = ?', args: [address] });
    if (existing.rows.length) return res.status(409).json({ erro: 'Email ja registado.' });
    const result = await db.execute({ sql: "INSERT INTO users (nome, email, password, role) VALUES (?, ?, ?, 'admin')", args: [nome, address, await hashPassword(password)] });
    res.status(201).json({ user: { id: Number(result.lastInsertRowid), nome, email: address, role: 'admin', is_active: 1 } });
  } catch (error) { console.error('Erro ao criar utilizador:', error); res.status(500).json({ erro: 'Erro ao criar utilizador.' }); }
});
router.patch('/users/:id', authenticateToken, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const isActive = req.body.is_active === true || req.body.is_active === 1 ? 1 : 0;
  if (!Number.isInteger(id)) return res.status(400).json({ erro: 'Utilizador invalido.' });
  if (id === await protectedAdminId()) return res.status(400).json({ erro: 'A conta de administrador principal nao pode ser desativada.' });
  if (id === Number(req.user.id) && !isActive) return res.status(400).json({ erro: 'Nao pode desativar a sua propria conta.' });
  const result = await db.execute({ sql: 'UPDATE users SET is_active = ? WHERE id = ?', args: [isActive, id] });
  if (!result.changes) return res.status(404).json({ erro: 'Utilizador nao encontrado.' });
  if (!isActive) await db.execute({ sql: "UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL", args: [id] });
  res.json({ mensagem: isActive ? 'Utilizador ativado.' : 'Utilizador desativado.' });
});
router.put('/users/:id/password', authenticateToken, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const password = req.body.password;
  const strength = validatePassword(password || '');
  if (!Number.isInteger(id) || !strength.isValid) return res.status(400).json({ erro: 'Senha invalida.', detalhes: strength.errors });
  const result = await db.execute({ sql: 'UPDATE users SET password = ? WHERE id = ?', args: [await hashPassword(password), id] });
  if (!result.changes) return res.status(404).json({ erro: 'Utilizador nao encontrado.' });
  await db.execute({ sql: "UPDATE refresh_tokens SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL", args: [id] });
  res.json({ mensagem: 'Senha redefinida. As sessoes anteriores foram terminadas.' });
});
router.patch('/users/:id/primary', authenticateToken, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const currentPrimaryId = await protectedAdminId();
  if (Number(req.user.id) !== currentPrimaryId) return res.status(403).json({ erro: 'Apenas o administrador principal pode transferir esta funcao.' });
  if (!Number.isInteger(id)) return res.status(400).json({ erro: 'Utilizador invalido.' });
  if (id === currentPrimaryId) return res.json({ mensagem: 'Este utilizador ja e o administrador principal.' });
  const result = await db.execute({ sql: "SELECT id FROM users WHERE id = ? AND role = 'admin' AND is_active = 1", args: [id] });
  if (!result.rows.length) return res.status(400).json({ erro: 'Escolha um administrador ativo.' });
  await db.execute({ sql: 'UPDATE users SET is_primary_admin = 0 WHERE is_primary_admin = 1', args: [] });
  await db.execute({ sql: 'UPDATE users SET is_primary_admin = 1 WHERE id = ?', args: [id] });
  res.json({ mensagem: 'Administrador principal atualizado.' });
});
router.delete('/users/:id', authenticateToken, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ erro: 'Utilizador invalido.' });
  if (id === await protectedAdminId()) return res.status(400).json({ erro: 'A conta de administrador principal nao pode ser removida.' });
  if (id === Number(req.user.id)) return res.status(400).json({ erro: 'Nao pode remover a sua propria conta.' });
  const existing = await db.execute({ sql: 'SELECT id FROM users WHERE id = ?', args: [id] });
  if (!existing.rows.length) return res.status(404).json({ erro: 'Utilizador nao encontrado.' });
  await db.execute({ sql: 'DELETE FROM refresh_tokens WHERE user_id = ?', args: [id] });
  await db.execute({ sql: 'DELETE FROM users WHERE id = ?', args: [id] });
  res.json({ mensagem: 'Utilizador removido.' });
});
module.exports = { router, setDb };
