const nodemailer = require('nodemailer');

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildTicketEmailContent(ticket) {
  const subject = `[School Fondue] แจ้งซ่อมใหม่ ${ticket.ticket_code}: ${ticket.title} (${ticket.building} ห้อง ${ticket.room_number})`;
  const location = `${ticket.building}${ticket.floor ? ` ${ticket.floor}` : ''} ห้อง ${ticket.room_number}`;

  const text = [
    `มีรายการแจ้งซ่อมใหม่เข้าระบบ School Fondue`,
    `----------------------------------------`,
    `รหัสงาน: ${ticket.ticket_code}`,
    `หัวข้อ: ${ticket.title}`,
    `ประเภทอุปกรณ์: ${ticket.category}`,
    `ความเร่งด่วน: ${ticket.urgency}`,
    `สถานที่: ${location}`,
    `ผู้แจ้ง: ${ticket.reporter_name} (${ticket.reporter_department || ticket.reporter_email})`,
    `รายละเอียด: ${ticket.description}`,
    `เวลาที่แจ้ง: ${ticket.created_at}`,
  ].join('\n');

  const html = `
    <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
      <div style="background: #059669; color: #ffffff; padding: 16px 20px;">
        <h2 style="margin: 0; font-size: 18px;">🛠️ แจ้งซ่อมใหม่: ${escapeHtml(ticket.ticket_code)}</h2>
      </div>
      <div style="padding: 20px; color: #1e293b; font-size: 14px; line-height: 1.6;">
        <p style="margin-top: 0;"><strong>หัวข้อ:</strong> ${escapeHtml(ticket.title)}</p>
        <table style="width: 100%; border-collapse: collapse; margin: 12px 0;">
          <tr><td style="padding: 6px 0; color: #64748b; width: 130px;">ประเภทอุปกรณ์:</td><td><strong>${escapeHtml(ticket.category)}</strong></td></tr>
          <tr><td style="padding: 6px 0; color: #64748b;">สถานที่:</td><td><strong>${escapeHtml(location)}</strong></td></tr>
          <tr><td style="padding: 6px 0; color: #64748b;">ความเร่งด่วน:</td><td><strong>${escapeHtml(ticket.urgency)}</strong></td></tr>
          <tr><td style="padding: 6px 0; color: #64748b;">ผู้แจ้ง:</td><td>${escapeHtml(ticket.reporter_name)} (${escapeHtml(ticket.reporter_department || ticket.reporter_email)})</td></tr>
          <tr><td style="padding: 6px 0; color: #64748b;">เวลาที่แจ้ง:</td><td>${escapeHtml(ticket.created_at)}</td></tr>
        </table>
        <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px; margin-top: 12px;">
          <div style="color: #64748b; font-size: 12px; margin-bottom: 4px;">รายละเอียดอาการ</div>
          <div>${escapeHtml(ticket.description).replace(/\n/g, '<br>')}</div>
        </div>
      </div>
    </div>
  `;

  return { subject, text, html };
}

async function sendNewTicketNotification(ticket, fallbackAdminEmails = []) {
  const rawTargets = process.env.ADMIN_NOTIFY_EMAIL || fallbackAdminEmails.join(',');
  const toList = rawTargets
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (toList.length === 0) {
    console.log('[Mailer] Skip sending email: no ADMIN_NOTIFY_EMAIL configured.');
    return { sent: false, reason: 'no_recipient' };
  }

  const { subject, text, html } = buildTicketEmailContent(ticket);

  // 1) Resend API (recommended on Vercel)
  if (process.env.RESEND_API_KEY) {
    const from = process.env.EMAIL_FROM || 'School Fondue <onboarding@resend.dev>';
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from, to: toList, subject, text, html }),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Resend API error (${res.status}): ${errText}`);
    }
    return { sent: true, provider: 'resend', to: toList };
  }

  // 2) SMTP via Nodemailer (e.g., Gmail App Password / School Mail)
  if (process.env.SMTP_USER && process.env.SMTP_PASS) {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port: Number(process.env.SMTP_PORT || 465),
      secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : true,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });

    await transporter.sendMail({
      from: process.env.EMAIL_FROM || `"School Fondue" <${process.env.SMTP_USER}>`,
      to: toList.join(', '),
      subject,
      text,
      html,
    });
    return { sent: true, provider: 'smtp', to: toList };
  }

  console.log(`[Mailer] Email skipped (set RESEND_API_KEY or SMTP_USER/SMTP_PASS). Target: ${toList.join(', ')}`);
  return { sent: false, reason: 'no_provider_configured' };
}

module.exports = {
  sendNewTicketNotification,
};
