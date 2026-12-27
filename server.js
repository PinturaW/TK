const express = require('express');
const multer = require('multer');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const { db, hashPassword, verifyPassword } = require('./db');
const { sendNewTicketNotification } = require('./mailer');

const app = express();
const PORT = process.env.PORT || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || 'school-fondue-dev-secret-key-2026';

// Ensure uploads directory exists (use /tmp on Vercel serverless)
const uploadsDir = process.env.VERCEL ? '/tmp/uploads' : path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// Multer config for image uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || '.jpg';
    cb(null, `ticket-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('อนุญาตเฉพาะไฟล์รูปภาพเท่านั้น'));
    }
  },
});

app.use(express.json());
app.use('/uploads', express.static(uploadsDir));
app.use(express.static(path.join(__dirname, 'public')));

// --- Cookie Session Helpers ---
function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  cookieHeader.split(';').forEach((part) => {
    const [k, ...v] = part.trim().split('=');
    if (k) cookies[k] = decodeURIComponent(v.join('='));
  });
  return cookies;
}

function signToken(payloadObj) {
  const data = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [data, sig] = token.split('.');
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (parsed.exp && Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function setSessionCookie(res, user) {
  const token = signToken({
    id: user.id,
    role: user.role,
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000, // 7 days
  });
  res.setHeader(
    'Set-Cookie',
    `sf_session=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${7 * 24 * 60 * 60}`
  );
}

// --- Auth Middleware ---
function requireAuth(req, res, next) {
  const cookies = parseCookies(req.headers.cookie);
  const payload = verifyToken(cookies.sf_session);
  if (!payload) {
    return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบก่อนใช้งาน' });
  }
  const user = db.prepare('SELECT id, name, email, role, department, created_at FROM users WHERE id = ?').get(payload.id);
  if (!user) {
    return res.status(401).json({ error: 'ไม่พบข้อมูลผู้ใช้งาน' });
  }
  req.user = user;
  next();
}

function requireAdmin(req, res, next) {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'สิทธิ์ไม่เพียงพอ (เฉพาะผู้ดูแลระบบเท่านั้น)' });
  }
  next();
}

// --- Auth Routes ---
app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'กรุณากรอกอีเมลและรหัสผ่าน' });
  }
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.trim().toLowerCase());
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'อีเมลหรือรหัสผ่านไม่ถูกต้อง' });
  }
  setSessionCookie(res, user);
  res.json({
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      department: user.department,
    },
  });
});

app.post('/api/auth/register', (req, res) => {
  const { name, email, password, department, role } = req.body || {};
  if (!name || !email || !password) {
    return res.status(400).json({ error: 'กรุณากรอกชื่อ-นามสกุล อีเมล และรหัสผ่าน' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร' });
  }
  const cleanRole = role === 'student' ? 'student' : 'teacher';
  const cleanEmail = email.trim().toLowerCase();
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
  if (existing) {
    return res.status(409).json({ error: 'อีเมลนี้ถูกใช้งานแล้ว' });
  }
  const result = db
    .prepare('INSERT INTO users (name, email, password_hash, role, department) VALUES (?, ?, ?, ?, ?)')
    .run(name.trim(), cleanEmail, hashPassword(password), cleanRole, (department || '').trim());

  const user = db.prepare('SELECT id, name, email, role, department FROM users WHERE id = ?').get(result.lastInsertRowid);
  setSessionCookie(res, user);
  res.status(201).json({ user });
});

app.post('/api/auth/logout', (req, res) => {
  res.setHeader('Set-Cookie', 'sf_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

// --- Ticket Routes ---
app.get('/api/tickets', requireAuth, (req, res) => {
  const { status, building, category, search } = req.query;
  const conditions = [];
  const params = [];

  if (req.user.role !== 'admin') {
    conditions.push('t.reporter_id = ?');
    params.push(req.user.id);
  }
  if (status && status !== 'ทั้งหมด') {
    conditions.push('t.status = ?');
    params.push(status);
  }
  if (building && building !== 'ทั้งหมด') {
    conditions.push('t.building = ?');
    params.push(building);
  }
  if (category && category !== 'ทั้งหมด') {
    conditions.push('t.category = ?');
    params.push(category);
  }
  if (search && search.trim()) {
    const q = `%${search.trim()}%`;
    conditions.push('(t.ticket_code LIKE ? OR t.title LIKE ? OR t.room_number LIKE ? OR u.name LIKE ? OR t.building LIKE ?)');
    params.push(q, q, q, q, q);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const sql = `
    SELECT
      t.*,
      u.name AS reporter_name,
      u.email AS reporter_email,
      u.role AS reporter_role,
      u.department AS reporter_department
    FROM tickets t
    JOIN users u ON t.reporter_id = u.id
    ${whereClause}
    ORDER BY t.created_at DESC, t.id DESC
  `;
  const tickets = db.prepare(sql).all(...params);
  res.json({ tickets });
});

app.post('/api/tickets', requireAuth, upload.single('photo'), async (req, res) => {
  const { category, building, floor, room_number, title, description, urgency } = req.body || {};
  if (!category || !building || !room_number || !title || !description) {
    return res.status(400).json({
      error: 'กรุณากรอกข้อมูลให้ครบถ้วน (ประเภทปัญหา, อาคาร, เลขห้อง, หัวข้อ และรายละเอียด)',
    });
  }

  const validUrgencies = ['ปกติ', 'ด่วน', 'ด่วนมาก'];
  const cleanUrgency = validUrgencies.includes(urgency) ? urgency : 'ปกติ';
  const photoUrl = req.file ? `/uploads/${req.file.filename}` : '';

  const year = new Date().getFullYear();
  const nextNum = (db.prepare('SELECT COALESCE(MAX(id), 0) + 1 AS next_id FROM tickets').get().next_id)
    .toString()
    .padStart(4, '0');
  const ticketCode = `SF-${year}-${nextNum}`;

  const result = db
    .prepare(
      `INSERT INTO tickets (ticket_code, reporter_id, category, building, floor, room_number, title, description, urgency, photo_url)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      ticketCode,
      req.user.id,
      category.trim(),
      building.trim(),
      (floor || '').trim(),
      room_number.trim(),
      title.trim(),
      description.trim(),
      cleanUrgency,
      photoUrl
    );

  const ticketId = result.lastInsertRowid;
  db.prepare('INSERT INTO ticket_logs (ticket_id, actor_id, old_status, new_status, note) VALUES (?, ?, ?, ?, ?)').run(
    ticketId,
    req.user.id,
    '',
    'รอดำเนินการ',
    'แจ้งปัญหาใหม่เข้าระบบ'
  );

  const created = db
    .prepare(
      `SELECT t.*, u.name AS reporter_name, u.email AS reporter_email, u.role AS reporter_role, u.department AS reporter_department
       FROM tickets t JOIN users u ON t.reporter_id = u.id WHERE t.id = ?`
    )
    .get(ticketId);

  // Send email notification (await before responding so Vercel serverless doesn't cut off early)
  try {
    const adminEmails = db.prepare("SELECT email FROM users WHERE role = 'admin'").all().map((r) => r.email);
    await sendNewTicketNotification(created, adminEmails);
  } catch (mailErr) {
    console.error('[Mailer] Failed to send notification:', mailErr.message);
  }

  res.status(201).json({ ticket: created });
});

app.get('/api/tickets/:id', requireAuth, (req, res) => {
  const ticket = db
    .prepare(
      `SELECT t.*, u.name AS reporter_name, u.email AS reporter_email, u.role AS reporter_role, u.department AS reporter_department
       FROM tickets t JOIN users u ON t.reporter_id = u.id WHERE t.id = ?`
    )
    .get(req.params.id);

  if (!ticket) {
    return res.status(404).json({ error: 'ไม่พบรายการแจ้งซ่อมนี้' });
  }
  if (req.user.role !== 'admin' && ticket.reporter_id !== req.user.id) {
    return res.status(403).json({ error: 'ไม่มีสิทธิ์เข้าถึงรายการนี้' });
  }

  const logs = db
    .prepare(
      `SELECT l.*, u.name AS actor_name, u.role AS actor_role
       FROM ticket_logs l JOIN users u ON l.actor_id = u.id
       WHERE l.ticket_id = ? ORDER BY l.created_at ASC, l.id ASC`
    )
    .all(ticket.id);

  res.json({ ticket, logs });
});

app.patch('/api/tickets/:id', requireAuth, requireAdmin, (req, res) => {
  const { status, admin_note, assigned_to } = req.body || {};
  const existing = db.prepare('SELECT * FROM tickets WHERE id = ?').get(req.params.id);
  if (!existing) {
    return res.status(404).json({ error: 'ไม่พบรายการแจ้งซ่อมนี้' });
  }

  const validStatuses = ['รอดำเนินการ', 'กำลังดำเนินการ', 'เสร็จสิ้น', 'ไม่สามารถดำเนินการได้'];
  const nextStatus = status && validStatuses.includes(status) ? status : existing.status;
  const nextNote = admin_note !== undefined ? admin_note.trim() : existing.admin_note;
  const nextAssigned = assigned_to !== undefined ? assigned_to.trim() : existing.assigned_to;

  db.prepare(
    `UPDATE tickets
     SET status = ?, admin_note = ?, assigned_to = ?, updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  ).run(nextStatus, nextNote, nextAssigned, existing.id);

  if (nextStatus !== existing.status || nextNote !== existing.admin_note) {
    db.prepare('INSERT INTO ticket_logs (ticket_id, actor_id, old_status, new_status, note) VALUES (?, ?, ?, ?, ?)').run(
      existing.id,
      req.user.id,
      existing.status,
      nextStatus,
      nextNote || `เปลี่ยนสถานะเป็น ${nextStatus}`
    );
  }

  const updated = db
    .prepare(
      `SELECT t.*, u.name AS reporter_name, u.email AS reporter_email, u.role AS reporter_role, u.department AS reporter_department
       FROM tickets t JOIN users u ON t.reporter_id = u.id WHERE t.id = ?`
    )
    .get(existing.id);

  res.json({ ticket: updated });
});

// --- Admin Stats Route ---
app.get('/api/admin/stats', requireAuth, requireAdmin, (req, res) => {
  const total = db.prepare('SELECT COUNT(*) AS count FROM tickets').get().count;
  const byStatus = db.prepare('SELECT status, COUNT(*) AS count FROM tickets GROUP BY status').all();
  const byBuilding = db.prepare('SELECT building, COUNT(*) AS count FROM tickets GROUP BY building ORDER BY count DESC').all();
  const byCategory = db.prepare('SELECT category, COUNT(*) AS count FROM tickets GROUP BY category ORDER BY count DESC').all();
  const reporterCount = db.prepare('SELECT COUNT(DISTINCT reporter_id) AS count FROM tickets').get().count;

  res.json({
    total,
    reporterCount,
    byStatus,
    byBuilding,
    byCategory,
  });
});

// Error handler for multer / JSON
app.use((err, req, res, next) => {
  if (err) {
    return res.status(400).json({ error: err.message || 'เกิดข้อผิดพลาดในการส่งข้อมูล' });
  }
  next();
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`School Fondue server running at http://localhost:${PORT}`);
  });
}

module.exports = app;
