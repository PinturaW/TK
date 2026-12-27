-- ============================================================================
-- School Fondue - PostgreSQL / Supabase Schema
-- ใช้สำหรับนำไปรันใน Supabase SQL Editor เมื่อต้องการขึ้นระบบจริง (Production)
-- ============================================================================

-- 1. ตารางโปรไฟล์ผู้ใช้ (เชื่อมกับ auth.users ของ Supabase)
CREATE TABLE public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('teacher', 'student', 'admin')) DEFAULT 'student',
  department TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. ตารางแจ้งซ่อมอุปกรณ์ (Tickets)
CREATE TABLE public.tickets (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ticket_code TEXT NOT NULL UNIQUE,
  reporter_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  building TEXT NOT NULL,
  floor TEXT DEFAULT '',
  room_number TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  urgency TEXT NOT NULL CHECK (urgency IN ('ปกติ', 'ด่วน', 'ด่วนมาก')) DEFAULT 'ปกติ',
  photo_url TEXT DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('รอดำเนินการ', 'กำลังดำเนินการ', 'เสร็จสิ้น', 'ไม่สามารถดำเนินการได้')) DEFAULT 'รอดำเนินการ',
  admin_note TEXT DEFAULT '',
  assigned_to TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. ตารางประวัติการเปลี่ยนสถานะ (Audit Logs)
CREATE TABLE public.ticket_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ticket_id BIGINT NOT NULL REFERENCES public.tickets(id) ON DELETE CASCADE,
  actor_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  old_status TEXT DEFAULT '',
  new_status TEXT NOT NULL,
  note TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. เปิดใช้งาน Row Level Security (RLS)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ticket_logs ENABLE ROW LEVEL SECURITY;

-- นโยบายความปลอดภัย (Policies)
-- ทุกคนที่ล็อกอินอ่านโปรไฟล์ตัวเองได้, Admin อ่านได้ทุกคน
CREATE POLICY "Users can read own profile" ON public.profiles
  FOR SELECT USING (auth.uid() = id);

CREATE POLICY "Admins can read all profiles" ON public.profiles
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin')
  );

-- คุณครูและนักเรียนแจ้งปัญหาได้ และดูรายการที่ตัวเองแจ้งได้ ส่วน Admin ดูได้ทั้งหมด
CREATE POLICY "Reporters can insert tickets" ON public.tickets
  FOR INSERT WITH CHECK (auth.uid() = reporter_id);

CREATE POLICY "Reporters can view own tickets" ON public.tickets
  FOR SELECT USING (auth.uid() = reporter_id);

CREATE POLICY "Admins can view and update all tickets" ON public.tickets
  FOR ALL USING (
    EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin')
  );
