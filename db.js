const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');

const isVercel = Boolean(process.env.VERCEL);
const DATABASE_URL = process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
const usePg = Boolean(DATABASE_URL);

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, key] = storedHash.split(':');
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function formatNow() {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

// ============================================================================
// 1. PostgreSQL / Supabase Backend (when DATABASE_URL is set)
// ============================================================================
let pool = null;
let pgInitPromise = null;

async function ensurePg() {
  if (!pool) {
    pool = new Pool({
      connectionString: DATABASE_URL,
      ssl: DATABASE_URL.includes('localhost') ? false : { rejectUnauthorized: false },
    });
  }
  if (!pgInitPromise) {
    pgInitPromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS sf_users (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          email TEXT NOT NULL UNIQUE,
          password_hash TEXT DEFAULT '',
          role TEXT NOT NULL CHECK(role IN ('teacher', 'student', 'admin')) DEFAULT 'student',
          department TEXT DEFAULT '',
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sf_tickets (
          id SERIAL PRIMARY KEY,
          ticket_code TEXT NOT NULL UNIQUE,
          reporter_id INTEGER NOT NULL REFERENCES sf_users(id) ON DELETE CASCADE,
          category TEXT NOT NULL,
          building TEXT NOT NULL,
          floor TEXT DEFAULT '',
          room_number TEXT NOT NULL,
          title TEXT NOT NULL,
          description TEXT NOT NULL,
          urgency TEXT DEFAULT 'ปกติ',
          photo_url TEXT DEFAULT '',
          status TEXT NOT NULL DEFAULT 'รอดำเนินการ',
          admin_note TEXT DEFAULT '',
          assigned_to TEXT DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sf_ticket_logs (
          id SERIAL PRIMARY KEY,
          ticket_id INTEGER NOT NULL REFERENCES sf_tickets(id) ON DELETE CASCADE,
          actor_id INTEGER NOT NULL REFERENCES sf_users(id) ON DELETE CASCADE,
          old_status TEXT DEFAULT '',
          new_status TEXT NOT NULL,
          note TEXT DEFAULT '',
          created_at TEXT NOT NULL
        );
      `);

      const { rows } = await pool.query('SELECT COUNT(*)::int AS count FROM sf_users');
      if (rows[0].count === 0) {
        const now = formatNow();
        const adminRes = await pool.query(
          `INSERT INTO sf_users (name, email, password_hash, role, department, created_at)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
          ['อ.วิชัย เทคโนโลยี (Admin)', 'admin@school.ac.th', hashPassword('admin1234'), 'admin', 'ฝ่ายโสตทัศนศึกษาและไอที', now]
        );
        const tRes = await pool.query(
          `INSERT INTO sf_users (name, email, password_hash, role, department, created_at)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
          ['ครูสมหญิง ใจดี', 'teacher@school.ac.th', hashPassword('teacher1234'), 'teacher', 'กลุ่มสาระฯ วิทยาศาสตร์', now]
        );
        const sRes = await pool.query(
          `INSERT INTO sf_users (name, email, password_hash, role, department, created_at)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
          ['ด.ช.นนทพัทธ์ เรียนดี', 'student@school.ac.th', hashPassword('student1234'), 'student', 'ม.4/1', now]
        );

        const adminId = adminRes.rows[0].id;
        const teacherId = tRes.rows[0].id;
        const studentId = sRes.rows[0].id;

        const tk1 = await pool.query(
          `INSERT INTO sf_tickets (ticket_code, reporter_id, category, building, floor, room_number, title, description, status, admin_note, assigned_to, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
          ['SF-2026-0001', teacherId, 'โปรเจคเตอร์', 'อาคาร 1 (อาคารอำนวยการ)', 'ชั้น 3', '1304', 'โปรเจคเตอร์เปิดไม่ติด ไฟสถานะสีแดงกระพริบ', 'ลองกดรีโมทและปุ่มที่ตัวเครื่องแล้วไม่ติด มีไฟสีแดงกระพริบ ต้องใช้สอนคาบ 3', 'กำลังดำเนินการ', 'กำลังตรวจสอบหลอดภาพและสายไฟ HDMI', 'ช่างเอก (โสตฯ)', now, now]
        );
        await pool.query(
          `INSERT INTO sf_ticket_logs (ticket_id, actor_id, old_status, new_status, note, created_at) VALUES ($1,$2,$3,$4,$5,$6)`,
          [tk1.rows[0].id, teacherId, '', 'รอดำเนินการ', 'แจ้งปัญหาใหม่', now]
        );
        await pool.query(
          `INSERT INTO sf_ticket_logs (ticket_id, actor_id, old_status, new_status, note, created_at) VALUES ($1,$2,$3,$4,$5,$6)`,
          [tk1.rows[0].id, adminId, 'รอดำเนินการ', 'กำลังดำเนินการ', 'รับเรื่องและส่งช่างเข้าตรวจสอบ', now]
        );

        const tk2 = await pool.query(
          `INSERT INTO sf_tickets (ticket_code, reporter_id, category, building, floor, room_number, title, description, status, admin_note, assigned_to, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
          ['SF-2026-0002', studentId, 'คอมพิวเตอร์', 'อาคาร 2 (อาคารเรียนมัธยม)', 'ชั้น 2', 'Lab Com 1', 'เครื่องคอมพิวเตอร์โต๊ะที่ 5 เปิดแล้วขึ้นจอฟ้า', 'เปิดใช้งานแล้วรีสตาร์ทเอง ขึ้น Blue Screen ตลอด', 'รอดำเนินการ', '', '', now, now]
        );
        await pool.query(
          `INSERT INTO sf_ticket_logs (ticket_id, actor_id, old_status, new_status, note, created_at) VALUES ($1,$2,$3,$4,$5,$6)`,
          [tk2.rows[0].id, studentId, '', 'รอดำเนินการ', 'แจ้งปัญหาใหม่', now]
        );
      }
    })();
  }
  await pgInitPromise;
  return pool;
}

// ============================================================================
// 2. Pure-JS JSON Store Fallback (works on any Node version, local & Vercel /tmp)
// ============================================================================
const jsonPath = isVercel ? '/tmp/school_fondue_data.json' : path.join(__dirname, 'school_fondue_data.json');

function loadJsonStore() {
  if (fs.existsSync(jsonPath)) {
    try {
      return JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    } catch {
      // fall through to seed
    }
  }
  const now = formatNow();
  const initial = {
    seq: { users: 3, tickets: 3, logs: 5 },
    users: [
      { id: 1, name: 'อ.วิชัย เทคโนโลยี (Admin)', email: 'admin@school.ac.th', password_hash: hashPassword('admin1234'), role: 'admin', department: 'ฝ่ายโสตทัศนศึกษาและไอที', created_at: now },
      { id: 2, name: 'ครูสมหญิง ใจดี', email: 'teacher@school.ac.th', password_hash: hashPassword('teacher1234'), role: 'teacher', department: 'กลุ่มสาระฯ วิทยาศาสตร์', created_at: now },
      { id: 3, name: 'ด.ช.นนทพัทธ์ เรียนดี', email: 'student@school.ac.th', password_hash: hashPassword('student1234'), role: 'student', department: 'ม.4/1', created_at: now },
    ],
    tickets: [
      { id: 1, ticket_code: 'SF-2026-0001', reporter_id: 2, category: 'โปรเจคเตอร์', building: 'อาคาร 1 (อาคารอำนวยการ)', floor: 'ชั้น 3', room_number: '1304', title: 'โปรเจคเตอร์เปิดไม่ติด ไฟสถานะสีแดงกระพริบ', description: 'ลองกดรีโมทและปุ่มที่ตัวเครื่องแล้วไม่ติด มีไฟสีแดงกระพริบ ต้องใช้สอนคาบ 3', urgency: 'ปกติ', photo_url: '', status: 'กำลังดำเนินการ', admin_note: 'กำลังตรวจสอบหลอดภาพและสายไฟ HDMI', assigned_to: 'ช่างเอก (โสตฯ)', created_at: now, updated_at: now },
      { id: 2, ticket_code: 'SF-2026-0002', reporter_id: 3, category: 'คอมพิวเตอร์', building: 'อาคาร 2 (อาคารเรียนมัธยม)', floor: 'ชั้น 2', room_number: 'Lab Com 1', title: 'เครื่องคอมพิวเตอร์โต๊ะที่ 5 เปิดแล้วขึ้นจอฟ้า', description: 'เปิดใช้งานแล้วรีสตาร์ทเอง ขึ้น Blue Screen ตลอด', urgency: 'ปกติ', photo_url: '', status: 'รอดำเนินการ', admin_note: '', assigned_to: '', created_at: now, updated_at: now },
      { id: 3, ticket_code: 'SF-2026-0003', reporter_id: 2, category: 'อินเทอร์เน็ต/Wi-Fi', building: 'อาคารวิทยาศาสตร์', floor: 'ชั้น 1', room_number: 'ห้องปฏิบัติการเคมี 1', title: 'Wi-Fi โรงเรียนเชื่อมต่อไม่ได้ สัญญาณหลุดบ่อย', description: 'โน้ตบุ๊กครูและแท็บเล็ตนักเรียนต่อ Wi-Fi SchoolNet ไม่ได้ตั้งแต่เช้า', urgency: 'ปกติ', photo_url: '', status: 'เสร็จสิ้น', admin_note: 'รีสตาร์ท Access Point หน้าห้องและอัปเดตเฟิร์มแวร์เรียบร้อยแล้ว', assigned_to: 'อ.วิชัย เทคโนโลยี', created_at: now, updated_at: now },
    ],
    logs: [
      { id: 1, ticket_id: 1, actor_id: 2, old_status: '', new_status: 'รอดำเนินการ', note: 'แจ้งปัญหาใหม่', created_at: now },
      { id: 2, ticket_id: 1, actor_id: 1, old_status: 'รอดำเนินการ', new_status: 'กำลังดำเนินการ', note: 'รับเรื่องและส่งช่างเข้าตรวจสอบ', created_at: now },
      { id: 3, ticket_id: 2, actor_id: 3, old_status: '', new_status: 'รอดำเนินการ', note: 'แจ้งปัญหาใหม่', created_at: now },
      { id: 4, ticket_id: 3, actor_id: 2, old_status: '', new_status: 'รอดำเนินการ', note: 'แจ้งปัญหาใหม่', created_at: now },
      { id: 5, ticket_id: 3, actor_id: 1, old_status: 'รอดำเนินการ', new_status: 'เสร็จสิ้น', note: 'แก้ไข Access Point เรียบร้อย', created_at: now },
    ],
  };
  saveJsonStore(initial);
  return initial;
}

function saveJsonStore(store) {
  fs.writeFileSync(jsonPath, JSON.stringify(store, null, 2), 'utf8');
}

// ============================================================================
// Unified Async Data Access API
// ============================================================================
async function findUserByEmail(email) {
  const clean = email.trim().toLowerCase();
  if (usePg) {
    const pg = await ensurePg();
    const { rows } = await pg.query('SELECT * FROM sf_users WHERE email = $1', [clean]);
    return rows[0] || null;
  }
  const store = loadJsonStore();
  return store.users.find((u) => u.email === clean) || null;
}

async function findUserById(id) {
  if (usePg) {
    const pg = await ensurePg();
    const { rows } = await pg.query('SELECT id, name, email, role, department, created_at FROM sf_users WHERE id = $1', [Number(id)]);
    return rows[0] || null;
  }
  const store = loadJsonStore();
  const u = store.users.find((u) => u.id === Number(id));
  if (!u) return null;
  const { password_hash, ...safe } = u;
  return safe;
}

async function createUser({ name, email, passwordHash = '', role = 'student', department = '' }) {
  const clean = email.trim().toLowerCase();
  const now = formatNow();
  if (usePg) {
    const pg = await ensurePg();
    const { rows } = await pg.query(
      `INSERT INTO sf_users (name, email, password_hash, role, department, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, name, email, role, department, created_at`,
      [name.trim(), clean, passwordHash, role, department.trim(), now]
    );
    return rows[0];
  }
  const store = loadJsonStore();
  store.seq.users += 1;
  const user = {
    id: store.seq.users,
    name: name.trim(),
    email: clean,
    password_hash: passwordHash,
    role,
    department: department.trim(),
    created_at: now,
  };
  store.users.push(user);
  saveJsonStore(store);
  const { password_hash, ...safe } = user;
  return safe;
}

async function getAdminEmails() {
  if (usePg) {
    const pg = await ensurePg();
    const { rows } = await pg.query("SELECT email FROM sf_users WHERE role = 'admin'");
    return rows.map((r) => r.email);
  }
  const store = loadJsonStore();
  return store.users.filter((u) => u.role === 'admin').map((u) => u.email);
}

async function listTickets({ user, status, building, category, search }) {
  if (usePg) {
    const pg = await ensurePg();
    const conds = [];
    const params = [];
    let idx = 1;

    if (user.role !== 'admin') {
      conds.push(`t.reporter_id = $${idx++}`);
      params.push(user.id);
    }
    if (status && status !== 'ทั้งหมด') {
      conds.push(`t.status = $${idx++}`);
      params.push(status);
    }
    if (building && building !== 'ทั้งหมด') {
      conds.push(`t.building = $${idx++}`);
      params.push(building);
    }
    if (category && category !== 'ทั้งหมด') {
      conds.push(`t.category = $${idx++}`);
      params.push(category);
    }
    if (search && search.trim()) {
      const q = `%${search.trim()}%`;
      conds.push(`(t.ticket_code ILIKE $${idx} OR t.title ILIKE $${idx} OR t.room_number ILIKE $${idx} OR u.name ILIKE $${idx} OR t.building ILIKE $${idx})`);
      params.push(q);
      idx++;
    }

    const whereClause = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const { rows } = await pg.query(
      `SELECT t.*, u.name AS reporter_name, u.email AS reporter_email, u.role AS reporter_role, u.department AS reporter_department
       FROM sf_tickets t JOIN sf_users u ON t.reporter_id = u.id
       ${whereClause}
       ORDER BY t.created_at DESC, t.id DESC`,
      params
    );
    return rows;
  }

  const store = loadJsonStore();
  const userMap = new Map(store.users.map((u) => [u.id, u]));
  const q = search && search.trim() ? search.trim().toLowerCase() : '';

  return store.tickets
    .map((t) => {
      const u = userMap.get(t.reporter_id) || {};
      return {
        ...t,
        reporter_name: u.name || '-',
        reporter_email: u.email || '',
        reporter_role: u.role || 'student',
        reporter_department: u.department || '',
      };
    })
    .filter((t) => {
      if (user.role !== 'admin' && t.reporter_id !== user.id) return false;
      if (status && status !== 'ทั้งหมด' && t.status !== status) return false;
      if (building && building !== 'ทั้งหมด' && t.building !== building) return false;
      if (category && category !== 'ทั้งหมด' && t.category !== category) return false;
      if (q) {
        const hay = `${t.ticket_code} ${t.title} ${t.room_number} ${t.reporter_name} ${t.building}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => b.id - a.id);
}

async function createTicket({ reporterId, category, building, floor, roomNumber, title, description, photoUrl }) {
  const now = formatNow();
  const year = new Date().getFullYear();

  if (usePg) {
    const pg = await ensurePg();
    const { rows: maxRows } = await pg.query('SELECT COALESCE(MAX(id), 0) + 1 AS next_id FROM sf_tickets');
    const ticketCode = `SF-${year}-${String(maxRows[0].next_id).padStart(4, '0')}`;

    const { rows } = await pg.query(
      `INSERT INTO sf_tickets (ticket_code, reporter_id, category, building, floor, room_number, title, description, photo_url, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [ticketCode, reporterId, category, building, floor, roomNumber, title, description, photoUrl, now, now]
    );
    const ticketId = rows[0].id;
    await pg.query(
      `INSERT INTO sf_ticket_logs (ticket_id, actor_id, old_status, new_status, note, created_at) VALUES ($1,$2,$3,$4,$5,$6)`,
      [ticketId, reporterId, '', 'รอดำเนินการ', 'แจ้งปัญหาใหม่เข้าระบบ', now]
    );
    const full = await getTicketWithLogs(ticketId);
    return full.ticket;
  }

  const store = loadJsonStore();
  store.seq.tickets += 1;
  const ticketCode = `SF-${year}-${String(store.seq.tickets).padStart(4, '0')}`;
  const ticket = {
    id: store.seq.tickets,
    ticket_code: ticketCode,
    reporter_id: reporterId,
    category,
    building,
    floor,
    room_number: roomNumber,
    title,
    description,
    urgency: 'ปกติ',
    photo_url: photoUrl,
    status: 'รอดำเนินการ',
    admin_note: '',
    assigned_to: '',
    created_at: now,
    updated_at: now,
  };
  store.tickets.push(ticket);
  store.seq.logs += 1;
  store.logs.push({
    id: store.seq.logs,
    ticket_id: ticket.id,
    actor_id: reporterId,
    old_status: '',
    new_status: 'รอดำเนินการ',
    note: 'แจ้งปัญหาใหม่เข้าระบบ',
    created_at: now,
  });
  saveJsonStore(store);

  const full = await getTicketWithLogs(ticket.id);
  return full.ticket;
}

async function getTicketWithLogs(ticketId) {
  const id = Number(ticketId);
  if (usePg) {
    const pg = await ensurePg();
    const { rows } = await pg.query(
      `SELECT t.*, u.name AS reporter_name, u.email AS reporter_email, u.role AS reporter_role, u.department AS reporter_department
       FROM sf_tickets t JOIN sf_users u ON t.reporter_id = u.id WHERE t.id = $1`,
      [id]
    );
    if (!rows[0]) return null;
    const { rows: logs } = await pg.query(
      `SELECT l.*, u.name AS actor_name, u.role AS actor_role
       FROM sf_ticket_logs l JOIN sf_users u ON l.actor_id = u.id
       WHERE l.ticket_id = $1 ORDER BY l.id ASC`,
      [id]
    );
    return { ticket: rows[0], logs };
  }

  const store = loadJsonStore();
  const userMap = new Map(store.users.map((u) => [u.id, u]));
  const t = store.tickets.find((item) => item.id === id);
  if (!t) return null;
  const rep = userMap.get(t.reporter_id) || {};
  const ticket = {
    ...t,
    reporter_name: rep.name || '-',
    reporter_email: rep.email || '',
    reporter_role: rep.role || 'student',
    reporter_department: rep.department || '',
  };
  const logs = store.logs
    .filter((l) => l.ticket_id === id)
    .map((l) => {
      const actor = userMap.get(l.actor_id) || {};
      return { ...l, actor_name: actor.name || '-', actor_role: actor.role || '' };
    });
  return { ticket, logs };
}

async function updateTicket({ id, actorId, status, adminNote, assignedTo }) {
  const ticketId = Number(id);
  const now = formatNow();

  if (usePg) {
    const pg = await ensurePg();
    const { rows } = await pg.query('SELECT * FROM sf_tickets WHERE id = $1', [ticketId]);
    const existing = rows[0];
    if (!existing) return null;

    const nextStatus = status || existing.status;
    const nextNote = adminNote !== undefined ? adminNote.trim() : existing.admin_note;
    const nextAssigned = assignedTo !== undefined ? assignedTo.trim() : existing.assigned_to;

    await pg.query(
      `UPDATE sf_tickets SET status = $1, admin_note = $2, assigned_to = $3, updated_at = $4 WHERE id = $5`,
      [nextStatus, nextNote, nextAssigned, now, ticketId]
    );

    if (nextStatus !== existing.status || nextNote !== existing.admin_note) {
      await pg.query(
        `INSERT INTO sf_ticket_logs (ticket_id, actor_id, old_status, new_status, note, created_at) VALUES ($1,$2,$3,$4,$5,$6)`,
        [ticketId, actorId, existing.status, nextStatus, nextNote || `เปลี่ยนสถานะเป็น ${nextStatus}`, now]
      );
    }
    const full = await getTicketWithLogs(ticketId);
    return full.ticket;
  }

  const store = loadJsonStore();
  const existing = store.tickets.find((t) => t.id === ticketId);
  if (!existing) return null;

  const oldStatus = existing.status;
  const oldNote = existing.admin_note;
  existing.status = status || existing.status;
  existing.admin_note = adminNote !== undefined ? adminNote.trim() : existing.admin_note;
  existing.assigned_to = assignedTo !== undefined ? assignedTo.trim() : existing.assigned_to;
  existing.updated_at = now;

  if (existing.status !== oldStatus || existing.admin_note !== oldNote) {
    store.seq.logs += 1;
    store.logs.push({
      id: store.seq.logs,
      ticket_id: ticketId,
      actor_id: actorId,
      old_status: oldStatus,
      new_status: existing.status,
      note: existing.admin_note || `เปลี่ยนสถานะเป็น ${existing.status}`,
      created_at: now,
    });
  }
  saveJsonStore(store);
  const full = await getTicketWithLogs(ticketId);
  return full.ticket;
}

async function getAdminStats() {
  if (usePg) {
    const pg = await ensurePg();
    const totalRes = await pg.query('SELECT COUNT(*)::int AS count FROM sf_tickets');
    const statusRes = await pg.query('SELECT status, COUNT(*)::int AS count FROM sf_tickets GROUP BY status');
    const repRes = await pg.query('SELECT COUNT(DISTINCT reporter_id)::int AS count FROM sf_tickets');
    return {
      total: totalRes.rows[0].count,
      reporterCount: repRes.rows[0].count,
      byStatus: statusRes.rows,
    };
  }

  const store = loadJsonStore();
  const statusMap = new Map();
  const reporters = new Set();
  for (const t of store.tickets) {
    statusMap.set(t.status, (statusMap.get(t.status) || 0) + 1);
    reporters.add(t.reporter_id);
  }
  return {
    total: store.tickets.length,
    reporterCount: reporters.size,
    byStatus: Array.from(statusMap.entries()).map(([status, count]) => ({ status, count })),
  };
}

module.exports = {
  hashPassword,
  verifyPassword,
  findUserByEmail,
  findUserById,
  createUser,
  getAdminEmails,
  listTickets,
  createTicket,
  getTicketWithLogs,
  updateTicket,
  getAdminStats,
};
