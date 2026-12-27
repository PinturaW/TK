let currentUser = null;
let currentTab = 'report';
let currentModalTicketId = null;

const STATUS_BADGE = {
  'รอดำเนินการ': 'bg-amber-100 text-amber-800 border-amber-200',
  'กำลังดำเนินการ': 'bg-sky-100 text-sky-800 border-sky-200',
  'เสร็จสิ้น': 'bg-emerald-100 text-emerald-800 border-emerald-200',
  'ไม่สามารถดำเนินการได้': 'bg-rose-100 text-rose-800 border-rose-200',
};

const URGENCY_BADGE = {
  'ปกติ': 'bg-slate-100 text-slate-700',
  'ด่วน': 'bg-orange-100 text-orange-800',
  'ด่วนมาก': 'bg-rose-100 text-rose-800 font-semibold',
};

// --- Helpers ---
function $(id) {
  return document.getElementById(id);
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function api(url, options = {}) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์');
  }
  return data;
}

// --- Auth UI ---
function showAuthError(msg) {
  const el = $('auth-error');
  if (!msg) {
    el.classList.add('hidden');
    el.textContent = '';
  } else {
    el.classList.remove('hidden');
    el.textContent = msg;
  }
}

$('tab-login').addEventListener('click', () => {
  $('tab-login').classList.add('border-emerald-600', 'text-emerald-700', 'bg-emerald-50/40');
  $('tab-register').classList.remove('border-emerald-600', 'text-emerald-700', 'bg-emerald-50/40');
  $('login-form').classList.remove('hidden');
  $('register-form').classList.add('hidden');
  showAuthError('');
});

$('tab-register').addEventListener('click', () => {
  $('tab-register').classList.add('border-emerald-600', 'text-emerald-700', 'bg-emerald-50/40');
  $('tab-login').classList.remove('border-emerald-600', 'text-emerald-700', 'bg-emerald-50/40');
  $('register-form').classList.remove('hidden');
  $('login-form').classList.add('hidden');
  showAuthError('');
});

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  showAuthError('');
  try {
    const data = await api('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: $('login-email').value,
        password: $('login-password').value,
      }),
    });
    onLoggedIn(data.user);
  } catch (err) {
    showAuthError(err.message);
  }
});

$('demo-teacher').addEventListener('click', async () => {
  $('login-email').value = 'teacher@school.ac.th';
  $('login-password').value = 'teacher1234';
  $('login-form').requestSubmit();
});

$('demo-student').addEventListener('click', async () => {
  $('login-email').value = 'student@school.ac.th';
  $('login-password').value = 'student1234';
  $('login-form').requestSubmit();
});

$('demo-admin').addEventListener('click', async () => {
  $('login-email').value = 'admin@school.ac.th';
  $('login-password').value = 'admin1234';
  $('login-form').requestSubmit();
});

$('register-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  showAuthError('');
  try {
    const data = await api('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        role: $('reg-role').value,
        name: $('reg-name').value,
        department: $('reg-dept').value,
        email: $('reg-email').value,
        password: $('reg-password').value,
      }),
    });
    onLoggedIn(data.user);
  } catch (err) {
    showAuthError(err.message);
  }
});

$('btn-logout').addEventListener('click', async () => {
  await api('/api/auth/logout', { method: 'POST' });
  currentUser = null;
  $('navbar').classList.add('hidden');
  $('app-section').classList.add('hidden');
  $('auth-section').classList.remove('hidden');
});

// --- App Initialization ---
function onLoggedIn(user) {
  currentUser = user;
  $('auth-section').classList.add('hidden');
  $('navbar').classList.remove('hidden');
  $('app-section').classList.remove('hidden');

  $('nav-user-name').textContent = user.name;
  const roleLabel =
    user.role === 'admin'
      ? `ผู้ดูแลระบบ (Admin) • ${user.department || 'ฝ่ายไอที'}`
      : user.role === 'student'
        ? `นักเรียน • ${user.department || 'ผู้แจ้ง'}`
        : `คุณครู • ${user.department || 'บุคลากร'}`;
  $('nav-user-role').textContent = roleLabel;

  buildRoleTabs();
  switchTab(user.role === 'admin' ? 'admin' : 'report');
}

function buildRoleTabs() {
  const container = $('role-tabs');
  container.innerHTML = '';

  const tabs =
    currentUser.role === 'admin'
      ? [
          { id: 'admin', label: '🛠️ แดชบอร์ดผู้ดูแลระบบ (ดูทั้งหมด)' },
          { id: 'report', label: '📝 แจ้งซ่อมอุปกรณ์' },
        ]
      : [
          { id: 'report', label: '📝 แจ้งซ่อมอุปกรณ์' },
          { id: 'my-tickets', label: '📋 รายการที่ฉันแจ้ง' },
        ];

  tabs.forEach((t) => {
    const btn = document.createElement('button');
    btn.dataset.tab = t.id;
    btn.textContent = t.label;
    btn.className = 'tab-nav-btn px-4 py-2 rounded-xl text-sm font-semibold transition';
    btn.addEventListener('click', () => switchTab(t.id));
    container.appendChild(btn);
  });
}

function switchTab(tabId) {
  currentTab = tabId;
  document.querySelectorAll('.tab-nav-btn').forEach((btn) => {
    if (btn.dataset.tab === tabId) {
      btn.classList.add('bg-emerald-600', 'text-white', 'shadow-sm');
      btn.classList.remove('text-slate-600', 'hover:bg-slate-100');
    } else {
      btn.classList.remove('bg-emerald-600', 'text-white', 'shadow-sm');
      btn.classList.add('text-slate-600', 'hover:bg-slate-100');
    }
  });

  $('view-report').classList.toggle('hidden', tabId !== 'report');
  $('view-my-tickets').classList.toggle('hidden', tabId !== 'my-tickets');
  $('view-admin').classList.toggle('hidden', tabId !== 'admin');

  if (tabId === 'my-tickets') loadMyTickets();
  if (tabId === 'admin') loadAdminDashboard();
}

$('btn-refresh').addEventListener('click', () => {
  if (currentTab === 'my-tickets') loadMyTickets();
  if (currentTab === 'admin') loadAdminDashboard();
});

// --- Category Pills & Photo Preview ---
function updateCategoryStyles() {
  const selected = $('rep-category').value;
  document.querySelectorAll('.cat-btn').forEach((btn) => {
    if (btn.dataset.cat === selected) {
      btn.classList.add('border-emerald-600', 'bg-emerald-50', 'text-emerald-800', 'ring-1', 'ring-emerald-600');
      btn.classList.remove('border-slate-200', 'bg-white', 'text-slate-700');
    } else {
      btn.classList.remove('border-emerald-600', 'bg-emerald-50', 'text-emerald-800', 'ring-1', 'ring-emerald-600');
      btn.classList.add('border-slate-200', 'bg-white', 'text-slate-700');
    }
  });
}

document.querySelectorAll('.cat-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    $('rep-category').value = btn.dataset.cat;
    updateCategoryStyles();
  });
});
updateCategoryStyles();

$('rep-photo').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) {
    $('photo-preview-wrap').classList.add('hidden');
    return;
  }
  const reader = new FileReader();
  reader.onload = (ev) => {
    $('photo-preview').src = ev.target.result;
    $('photo-preview-wrap').classList.remove('hidden');
  };
  reader.readAsDataURL(file);
});

// --- Submit Report ---
$('report-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const alertEl = $('report-alert');
  alertEl.classList.add('hidden');

  const formData = new FormData();
  formData.append('category', $('rep-category').value);
  formData.append('building', $('rep-building').value);
  formData.append('floor', $('rep-floor').value);
  formData.append('room_number', $('rep-room').value);
  formData.append('title', $('rep-title').value);
  formData.append('urgency', $('rep-urgency').value);
  formData.append('description', $('rep-desc').value);
  if ($('rep-photo').files[0]) {
    formData.append('photo', $('rep-photo').files[0]);
  }

  $('btn-submit-report').disabled = true;
  $('btn-submit-report').textContent = 'กำลังส่งข้อมูล...';

  try {
    const data = await api('/api/tickets', { method: 'POST', body: formData });
    alertEl.className = 'mb-4 p-3.5 rounded-xl text-sm bg-emerald-50 border border-emerald-200 text-emerald-800';
    alertEl.textContent = `✅ แจ้งซ่อมสำเร็จ! รหัสติดตามงานของคุณคือ ${data.ticket.ticket_code}`;
    alertEl.classList.remove('hidden');

    $('report-form').reset();
    $('rep-category').value = 'โปรเจคเตอร์';
    updateCategoryStyles();
    $('photo-preview-wrap').classList.add('hidden');
  } catch (err) {
    alertEl.className = 'mb-4 p-3.5 rounded-xl text-sm bg-rose-50 border border-rose-200 text-rose-800';
    alertEl.textContent = `❌ ${err.message}`;
    alertEl.classList.remove('hidden');
  } finally {
    $('btn-submit-report').disabled = false;
    $('btn-submit-report').textContent = 'ส่งเรื่องแจ้งซ่อม';
  }
});

// --- Teacher: My Tickets ---
async function loadMyTickets() {
  const listEl = $('my-tickets-list');
  listEl.innerHTML = '<div class="col-span-full text-center py-8 text-slate-400">กำลังโหลด...</div>';
  try {
    const { tickets } = await api('/api/tickets');
    $('my-tickets-count').textContent = `ทั้งหมด ${tickets.length} รายการ`;
    if (tickets.length === 0) {
      listEl.innerHTML = '<div class="col-span-full text-center py-12 bg-white rounded-2xl border border-slate-200 text-slate-400">ยังไม่มีรายการแจ้งซ่อม</div>';
      return;
    }

    listEl.innerHTML = tickets
      .map(
        (t) => `
      <div onclick="openTicketModal(${t.id})" class="cursor-pointer bg-white rounded-2xl border border-slate-200 p-5 shadow-sm hover:shadow-md transition space-y-3">
        <div class="flex items-start justify-between gap-2">
          <div>
            <span class="text-xs font-bold text-emerald-700">${escapeHtml(t.ticket_code)}</span>
            <h3 class="font-bold text-slate-900 mt-0.5">${escapeHtml(t.title)}</h3>
          </div>
          <span class="px-2.5 py-1 text-xs font-semibold rounded-full border shrink-0 ${STATUS_BADGE[t.status] || ''}">
            ${escapeHtml(t.status)}
          </span>
        </div>
        <div class="flex flex-wrap gap-2 text-xs">
          <span class="px-2.5 py-1 bg-slate-100 text-slate-700 rounded-lg">🏢 ${escapeHtml(t.building)}</span>
          <span class="px-2.5 py-1 bg-slate-100 text-slate-700 rounded-lg">🚪 ห้อง ${escapeHtml(t.room_number)} ${t.floor ? `(${escapeHtml(t.floor)})` : ''}</span>
          <span class="px-2.5 py-1 bg-slate-100 text-slate-700 rounded-lg">🔧 ${escapeHtml(t.category)}</span>
        </div>
        ${
          t.admin_note
            ? `<div class="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-100 text-xs text-emerald-900">
                <strong>หมายเหตุจากช่าง:</strong> ${escapeHtml(t.admin_note)}
              </div>`
            : ''
        }
        <div class="text-xs text-slate-400 flex justify-between pt-1">
          <span>แจ้งเมื่อ ${escapeHtml(t.created_at)}</span>
          <span class="text-emerald-600 font-medium">ดูรายละเอียด →</span>
        </div>
      </div>
    `
      )
      .join('');
  } catch (err) {
    listEl.innerHTML = `<div class="col-span-full text-rose-600">${escapeHtml(err.message)}</div>`;
  }
}

// --- Admin Dashboard ---
async function loadAdminDashboard() {
  try {
    const params = new URLSearchParams();
    if ($('filter-search').value.trim()) params.set('search', $('filter-search').value.trim());
    if ($('filter-status').value !== 'ทั้งหมด') params.set('status', $('filter-status').value);
    if ($('filter-building').value !== 'ทั้งหมด') params.set('building', $('filter-building').value);
    if ($('filter-category').value !== 'ทั้งหมด') params.set('category', $('filter-category').value);

    const [statsData, ticketsData] = await Promise.all([
      api('/api/admin/stats'),
      api(`/api/tickets?${params.toString()}`),
    ]);

    renderAdminStats(statsData);
    renderAdminTable(ticketsData.tickets);
  } catch (err) {
    console.error(err);
  }
}

function renderAdminStats(stats) {
  const getCount = (st) => (stats.byStatus.find((s) => s.status === st) || { count: 0 }).count;
  const cards = [
    { label: 'แจ้งซ่อมทั้งหมด', val: stats.total, cls: 'bg-white border-slate-200 text-slate-900' },
    { label: 'รอดำเนินการ', val: getCount('รอดำเนินการ'), cls: 'bg-amber-50 border-amber-200 text-amber-900' },
    { label: 'กำลังดำเนินการ', val: getCount('กำลังดำเนินการ'), cls: 'bg-sky-50 border-sky-200 text-sky-900' },
    { label: 'เสร็จสิ้น', val: getCount('เสร็จสิ้น'), cls: 'bg-emerald-50 border-emerald-200 text-emerald-900' },
    { label: 'ผู้แจ้งทั้งหมด (คน)', val: stats.reporterCount, cls: 'bg-purple-50 border-purple-200 text-purple-900' },
  ];

  $('admin-stats-cards').innerHTML = cards
    .map(
      (c) => `
    <div class="p-4 rounded-2xl border shadow-sm ${c.cls}">
      <div class="text-xs font-medium opacity-80">${c.label}</div>
      <div class="text-2xl font-bold mt-1">${c.val}</div>
    </div>
  `
    )
    .join('');
}

function renderAdminTable(tickets) {
  const tbody = $('admin-tickets-tbody');
  if (tickets.length === 0) {
    tbody.innerHTML = '';
    $('admin-empty').classList.remove('hidden');
    return;
  }
  $('admin-empty').classList.add('hidden');

  tbody.innerHTML = tickets
    .map(
      (t) => `
    <tr class="hover:bg-slate-50 transition">
      <td class="py-3.5 px-4 align-top">
        <div class="font-bold text-emerald-700">${escapeHtml(t.ticket_code)}</div>
        <div class="text-xs text-slate-400 mt-0.5">${escapeHtml(t.created_at)}</div>
      </td>
      <td class="py-3.5 px-4 align-top">
        <div class="font-semibold text-slate-900 flex items-center gap-1.5 flex-wrap">
          <span>${escapeHtml(t.reporter_name)}</span>
          <span class="px-1.5 py-0.5 text-[10px] rounded font-medium ${t.reporter_role === 'student' ? 'bg-sky-100 text-sky-800' : t.reporter_role === 'admin' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}">
            ${t.reporter_role === 'student' ? 'นักเรียน' : t.reporter_role === 'admin' ? 'Admin' : 'คุณครู'}
          </span>
        </div>
        <div class="text-xs text-slate-500">${escapeHtml(t.reporter_department || t.reporter_email)}</div>
      </td>
      <td class="py-3.5 px-4 align-top">
        <div class="font-medium text-slate-800">${escapeHtml(t.building)}</div>
        <div class="text-xs text-slate-600 mt-0.5">ห้อง <strong>${escapeHtml(t.room_number)}</strong> ${t.floor ? `(${escapeHtml(t.floor)})` : ''}</div>
      </td>
      <td class="py-3.5 px-4 align-top max-w-xs">
        <div class="flex items-center gap-1.5 mb-1">
          <span class="px-2 py-0.5 text-xs bg-slate-100 text-slate-700 rounded-md">${escapeHtml(t.category)}</span>
          <span class="px-2 py-0.5 text-xs rounded-md ${URGENCY_BADGE[t.urgency] || ''}">${escapeHtml(t.urgency)}</span>
        </div>
        <div class="font-medium text-slate-900 truncate">${escapeHtml(t.title)}</div>
      </td>
      <td class="py-3.5 px-4 align-top">
        <span class="inline-block px-2.5 py-1 text-xs font-semibold rounded-full border ${STATUS_BADGE[t.status] || ''}">
          ${escapeHtml(t.status)}
        </span>
        ${t.assigned_to ? `<div class="text-xs text-slate-500 mt-1">ช่าง: ${escapeHtml(t.assigned_to)}</div>` : ''}
      </td>
      <td class="py-3.5 px-4 align-top text-right">
        <button onclick="openTicketModal(${t.id})"
          class="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-semibold rounded-lg text-xs transition">
          ดู / อัปเดต
        </button>
      </td>
    </tr>
  `
    )
    .join('');
}

['filter-status', 'filter-building', 'filter-category'].forEach((id) => {
  $(id).addEventListener('change', loadAdminDashboard);
});
let searchTimer;
$('filter-search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadAdminDashboard, 250);
});

// --- Ticket Modal ---
window.openTicketModal = async function (ticketId) {
  currentModalTicketId = ticketId;
  try {
    const { ticket, logs } = await api(`/api/tickets/${ticketId}`);
    $('modal-code').textContent = ticket.ticket_code;
    $('modal-title').textContent = ticket.title;
    $('modal-reporter').textContent = `${ticket.reporter_name} (${ticket.reporter_email})`;
    $('modal-dept').textContent = ticket.reporter_department || '-';
    $('modal-building').textContent = ticket.building;
    $('modal-room').textContent = `${ticket.room_number} ${ticket.floor ? `(${ticket.floor})` : ''}`;
    $('modal-category').textContent = ticket.category;
    $('modal-urgency').textContent = ticket.urgency;
    $('modal-desc').textContent = ticket.description;

    if (ticket.photo_url) {
      $('modal-photo').src = ticket.photo_url;
      $('modal-photo-wrap').classList.remove('hidden');
    } else {
      $('modal-photo-wrap').classList.add('hidden');
    }

    if (currentUser.role === 'admin') {
      $('admin-update-form').classList.remove('hidden');
      $('edit-status').value = ticket.status;
      $('edit-assigned').value = ticket.assigned_to || '';
      $('edit-note').value = ticket.admin_note || '';
    } else {
      $('admin-update-form').classList.add('hidden');
    }

    $('modal-logs').innerHTML = logs
      .map(
        (l) => `
      <div class="flex items-start gap-2.5 bg-slate-50 p-2.5 rounded-xl border border-slate-100">
        <div class="w-2 h-2 rounded-full bg-emerald-500 mt-1.5 shrink-0"></div>
        <div class="flex-1">
          <div class="font-semibold text-slate-800">
            ${escapeHtml(l.new_status)}
            <span class="font-normal text-slate-500">โดย ${escapeHtml(l.actor_name)}</span>
          </div>
          ${l.note ? `<div class="text-slate-600 mt-0.5">${escapeHtml(l.note)}</div>` : ''}
          <div class="text-slate-400 mt-0.5">${escapeHtml(l.created_at)}</div>
        </div>
      </div>
    `
      )
      .join('');

    $('ticket-modal').classList.remove('hidden');
  } catch (err) {
    alert(err.message);
  }
};

$('modal-close').addEventListener('click', () => {
  $('ticket-modal').classList.add('hidden');
});

$('admin-update-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!currentModalTicketId) return;
  try {
    await api(`/api/tickets/${currentModalTicketId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: $('edit-status').value,
        assigned_to: $('edit-assigned').value,
        admin_note: $('edit-note').value,
      }),
    });
    $('ticket-modal').classList.add('hidden');
    loadAdminDashboard();
  } catch (err) {
    alert(err.message);
  }
});

// Check existing session on page load
(async function init() {
  try {
    const { user } = await api('/api/auth/me');
    onLoggedIn(user);
  } catch {
    // Not logged in
  }
})();
