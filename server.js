const express = require('express');
const multer = require('multer');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const db = require('./db');
const { sendNewTicketNotification } = require('./mailer');

const app = express();
const PORT = process.env.PORT || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || 'school-fondue-dev-secret-key-2026';

// Ensure uploads directory exists (use /tmp on Vercel serverless)
const uploadsDir = process.env.VERCEL ? '/tmp/uploads' : path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || '.jpg';
    cb(null, `ticket-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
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
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
  });
  const secureFlag = process.env.VERCEL ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `sf_session=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax${secureFlag}; Max-Age=${7 * 24 * 60 * 60}`
  );
}

function getBaseUrl(req) {
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  return `${proto}://${host}`;
}

const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// --- Auth Middleware ---
const requireAuth = asyncHandler(async (req, res, next) => {
  const cookies = parseCookies(req.headers.cookie);
  const payload = verifyToken(cookies.sf_session);
  if (!payload) {
    return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบก่อนใช้งาน' });
  }
  const user = await db.findUserById(payload.id);
  if (!user) {
    return res.status(401).json({ error: 'ไม่พบข้อมูลผู้ใช้งาน' });
  }
  req.user = user;
  next();
});

function requireAdmin(req, res, next) {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'สิทธิ์ไม่เพียงพอ (เฉพาะผู้ดูแลระบบเท่านั้น)' });
  }
  next();
}

// --- Auth Routes ---
app.post(
  '/api/auth/login',
  asyncHandler(async (req, res) => {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'กรุณากรอกอีเมลและรหัสผ่าน' });
    }
    const user = await db.findUserByEmail(email);
    if (!user || !db.verifyPassword(password, user.password_hash)) {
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
  })
);

app.post(
  '/api/auth/register',
  asyncHandler(async (req, res) => {
    const { name, email, password, department, role } = req.body || {};
    if (!name || !email || !password) {
      return res.status(400).json({ error: 'กรุณากรอกชื่อ-นามสกุล อีเมล และรหัสผ่าน' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร' });
    }
    const cleanRole = role === 'student' ? 'student' : 'teacher';
    const existing = await db.findUserByEmail(email);
    if (existing) {
      return res.status(409).json({ error: 'อีเมลนี้ถูกใช้งานแล้ว' });
    }
    const user = await db.createUser({
      name,
      email,
      passwordHash: db.hashPassword(password),
      role: cleanRole,
      department: department || '',
    });
    setSessionCookie(res, user);
    res.status(201).json({ user });
  })
);

// --- Google OAuth 2.0 ---
app.get('/api/auth/google', (req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    const msg = encodeURIComponent('ยังไม่ได้ตั้งค่า GOOGLE_CLIENT_ID และ GOOGLE_CLIENT_SECRET ในระบบ');
    return res.redirect(`/?auth_error=${msg}`);
  }
  const redirectUri = `${getBaseUrl(req)}/api/auth/google/callback`;
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    prompt: 'select_account',
  });
  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
});

app.get(
  '/api/auth/google/callback',
  asyncHandler(async (req, res) => {
    const { code, error } = req.query;
    if (error || !code) {
      return res.redirect(`/?auth_error=${encodeURIComponent('ยกเลิกการเข้าสู่ระบบด้วย Google')}`);
    }

    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    const redirectUri = `${getBaseUrl(req)}/api/auth/google/callback`;

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });

    const tokenData = await tokenRes.json();
    if (!tokenRes.ok || !tokenData.access_token) {
      return res.redirect(`/?auth_error=${encodeURIComponent('ไม่สามารถยืนยันตัวตนกับ Google ได้')}`);
    }

    const profileRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const profile = await profileRes.json();
    if (!profile.email) {
      return res.redirect(`/?auth_error=${encodeURIComponent('ไม่พบอีเมลจากบัญชี Google')}`);
    }

    const adminList = (process.env.ADMIN_EMAILS || process.env.ADMIN_NOTIFY_EMAIL || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    let user = await db.findUserByEmail(profile.email);
    if (!user) {
      const assignedRole = adminList.includes(profile.email.toLowerCase()) ? 'admin' : 'student';
      user = await db.createUser({
        name: profile.name || profile.email.split('@')[0],
        email: profile.email,
        passwordHash: '',
        role: assignedRole,
        department: 'Google Account',
      });
    }

    setSessionCookie(res, user);
    res.redirect('/');
  })
);

app.post('/api/auth/logout', (req, res) => {
  res.setHeader('Set-Cookie', 'sf_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

// --- Ticket Routes ---
app.get(
  '/api/tickets',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { status, building, category, search } = req.query;
    const tickets = await db.listTickets({ user: req.user, status, building, category, search });
    res.json({ tickets });
  })
);

app.post(
  '/api/tickets',
  requireAuth,
  upload.single('photo'),
  asyncHandler(async (req, res) => {
    const { category, building, floor, room_number, title, description } = req.body || {};
    if (!category || !building || !room_number || !title || !description) {
      return res.status(400).json({
        error: 'กรุณากรอกข้อมูลให้ครบถ้วน (ประเภทปัญหา, อาคาร, เลขห้อง, หัวข้อ และรายละเอียด)',
      });
    }

    const photoUrl = req.file ? `/uploads/${req.file.filename}` : '';
    const created = await db.createTicket({
      reporterId: req.user.id,
      category: category.trim(),
      building: building.trim(),
      floor: (floor || '').trim(),
      roomNumber: room_number.trim(),
      title: title.trim(),
      description: description.trim(),
      photoUrl,
    });

    try {
      const adminEmails = await db.getAdminEmails();
      await sendNewTicketNotification(created, adminEmails);
    } catch (mailErr) {
      console.error('[Mailer] Failed to send notification:', mailErr.message);
    }

    res.status(201).json({ ticket: created });
  })
);

app.get(
  '/api/tickets/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const data = await db.getTicketWithLogs(req.params.id);
    if (!data) {
      return res.status(404).json({ error: 'ไม่พบรายการแจ้งซ่อมนี้' });
    }
    if (req.user.role !== 'admin' && data.ticket.reporter_id !== req.user.id) {
      return res.status(403).json({ error: 'ไม่มีสิทธิ์เข้าถึงรายการนี้' });
    }
    res.json(data);
  })
);

app.patch(
  '/api/tickets/:id',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { status, admin_note, assigned_to } = req.body || {};
    const validStatuses = ['รอดำเนินการ', 'กำลังดำเนินการ', 'เสร็จสิ้น', 'ไม่สามารถดำเนินการได้'];
    const cleanStatus = status && validStatuses.includes(status) ? status : undefined;

    const updated = await db.updateTicket({
      id: req.params.id,
      actorId: req.user.id,
      status: cleanStatus,
      adminNote: admin_note,
      assignedTo: assigned_to,
    });

    if (!updated) {
      return res.status(404).json({ error: 'ไม่พบรายการแจ้งซ่อมนี้' });
    }
    res.json({ ticket: updated });
  })
);

app.get(
  '/api/admin/stats',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const stats = await db.getAdminStats();
    res.json(stats);
  })
);

// Error handler
app.use((err, req, res, next) => {
  console.error('[Server Error]', err);
  res.status(err.status || 500).json({ error: err.message || 'เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์' });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`School Fondue server running at http://localhost:${PORT}`);
  });
}

module.exports = app;
