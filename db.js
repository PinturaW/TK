const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const path = require('node:path');

const isVercel = Boolean(process.env.VERCEL);
const dbPath = isVercel ? '/tmp/school_fondue.db' : path.join(__dirname, 'school_fondue.db');
const db = new DatabaseSync(dbPath);

// Enable WAL mode & foreign keys
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('teacher', 'student', 'admin')) DEFAULT 'teacher',
    department TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_code TEXT NOT NULL UNIQUE,
    reporter_id INTEGER NOT NULL,
    category TEXT NOT NULL,
    building TEXT NOT NULL,
    floor TEXT DEFAULT '',
    room_number TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    urgency TEXT NOT NULL CHECK(urgency IN ('ปกติ', 'ด่วน', 'ด่วนมาก')) DEFAULT 'ปกติ',
    photo_url TEXT DEFAULT '',
    status TEXT NOT NULL CHECK(status IN ('รอดำเนินการ', 'กำลังดำเนินการ', 'เสร็จสิ้น', 'ไม่สามารถดำเนินการได้')) DEFAULT 'รอดำเนินการ',
    admin_note TEXT DEFAULT '',
    assigned_to TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS ticket_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id INTEGER NOT NULL,
    actor_id INTEGER NOT NULL,
    old_status TEXT DEFAULT '',
    new_status TEXT NOT NULL,
    note TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE,
    FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE CASCADE
  );
`);

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  const [salt, key] = storedHash.split(':');
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

// Seed demo data if users table is empty
const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get().count;
if (userCount === 0) {
  const insertUser = db.prepare(`
    INSERT INTO users (name, email, password_hash, role, department)
    VALUES (?, ?, ?, ?, ?)
  `);

  const adminRes = insertUser.run(
    'อ.วิชัย เทคโนโลยี (Admin)',
    'admin@school.ac.th',
    hashPassword('admin1234'),
    'admin',
    'ฝ่ายโสตทัศนศึกษาและไอที'
  );
  const t1Res = insertUser.run(
    'ครูสมหญิง ใจดี',
    'teacher@school.ac.th',
    hashPassword('teacher1234'),
    'teacher',
    'กลุ่มสาระฯ วิทยาศาสตร์'
  );
  const t2Res = insertUser.run(
    'ด.ช.นนทพัทธ์ เรียนดี',
    'student@school.ac.th',
    hashPassword('student1234'),
    'student',
    'ม.4/1'
  );

  const insertTicket = db.prepare(`
    INSERT INTO tickets (ticket_code, reporter_id, category, building, floor, room_number, title, description, urgency, status, admin_note, assigned_to)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertLog = db.prepare(`
    INSERT INTO ticket_logs (ticket_id, actor_id, old_status, new_status, note)
    VALUES (?, ?, ?, ?, ?)
  `);

  const tk1 = insertTicket.run(
    'SF-2026-0001',
    t1Res.lastInsertRowid,
    'โปรเจคเตอร์',
    'อาคาร 1 (อาคารอำนวยการ)',
    'ชั้น 3',
    '1304',
    'โปรเจคเตอร์เปิดไม่ติด ไฟสถานะสีแดงกระพริบ',
    'ลองกดรีโมทและปุ่มที่ตัวเครื่องแล้วไม่ติด มีไฟสีแดงกระพริบ ต้องใช้สอนคาบ 3',
    'ด่วนมาก',
    'กำลังดำเนินการ',
    'กำลังตรวจสอบหลอดภาพและสายไฟ HDMI',
    'ช่างเอก (โสตฯ)'
  );
  insertLog.run(tk1.lastInsertRowid, t1Res.lastInsertRowid, '', 'รอดำเนินการ', 'แจ้งปัญหาใหม่');
  insertLog.run(tk1.lastInsertRowid, adminRes.lastInsertRowid, 'รอดำเนินการ', 'กำลังดำเนินการ', 'รับเรื่องและส่งช่างเข้าตรวจสอบ');

  const tk2 = insertTicket.run(
    'SF-2026-0002',
    t2Res.lastInsertRowid,
    'คอมพิวเตอร์',
    'อาคาร 2 (อาคารเรียนมัธยม)',
    'ชั้น 2',
    'Lab Com 1',
    'เครื่องคอมพิวเตอร์โต๊ะที่ 5 เปิดแล้วขึ้นจอฟ้า',
    'นักเรียนเปิดใช้งานแล้วรีสตาร์ทเอง ขึ้น Blue Screen ตลอด',
    'ปกติ',
    'รอดำเนินการ',
    '',
    ''
  );
  insertLog.run(tk2.lastInsertRowid, t2Res.lastInsertRowid, '', 'รอดำเนินการ', 'แจ้งปัญหาใหม่');

  const tk3 = insertTicket.run(
    'SF-2026-0003',
    t1Res.lastInsertRowid,
    'อินเทอร์เน็ต/Wi-Fi',
    'อาคารวิทยาศาสตร์',
    'ชั้น 1',
    'ห้องปฏิบัติการเคมี 1',
    'Wi-Fi โรงเรียนเชื่อมต่อไม่ได้ สัญญาณหลุดบ่อย',
    'โน้ตบุ๊กครูและแท็บเล็ตนักเรียนต่อ Wi-Fi SchoolNet ไม่ได้ตั้งแต่เช้า',
    'ด่วน',
    'เสร็จสิ้น',
    'รีสตาร์ท Access Point หน้าห้องและอัปเดตเฟิร์มแวร์เรียบร้อยแล้ว',
    'อ.วิชัย เทคโนโลยี'
  );
  insertLog.run(tk3.lastInsertRowid, t1Res.lastInsertRowid, '', 'รอดำเนินการ', 'แจ้งปัญหาใหม่');
  insertLog.run(tk3.lastInsertRowid, adminRes.lastInsertRowid, 'รอดำเนินการ', 'เสร็จสิ้น', 'แก้ไข Access Point เรียบร้อย');
}

module.exports = {
  db,
  hashPassword,
  verifyPassword,
};
