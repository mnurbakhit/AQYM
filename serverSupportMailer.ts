import nodemailer from 'nodemailer';
import type { SupportTicket } from './src/data/support.ts';
import type { SupportEmailNotificationConfig } from './src/types/workflow.ts';

export function defaultSupportEmailConfig(): SupportEmailNotificationConfig {
  return {
    enabled: false,
    recipientEmails: process.env.SUPPORT_NOTIFY_EMAILS?.trim() || '',
    notifyOnNewTicket: true,
    notifyOnCustomerReply: true,
    smtpHost: process.env.SUPPORT_SMTP_HOST?.trim() || '',
    smtpPort: Number(process.env.SUPPORT_SMTP_PORT) || 587,
    smtpSecure: process.env.SUPPORT_SMTP_SECURE === 'true',
    smtpUser: process.env.SUPPORT_SMTP_USER?.trim() || '',
    fromEmail: process.env.SUPPORT_SMTP_FROM?.trim() || '',
    fromName: 'A2U Support Inbox',
  };
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHeaderValue(raw: string, maxLen = 160): string {
  return String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function parseRecipientEmails(raw: string): string[] {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  return Array.from(
    new Set(
      String(raw || '')
        .split(/[,;\s]+/)
        .map((s) => s.trim().toLowerCase())
        .filter((s) => emailRegex.test(s))
    )
  ).slice(0, 10);
}

function createTransporter(cfg: SupportEmailNotificationConfig) {
  const host = cfg.smtpHost?.trim() || process.env.SUPPORT_SMTP_HOST?.trim() || '';
  const port = Number(cfg.smtpPort) || Number(process.env.SUPPORT_SMTP_PORT) || 587;
  const secure = Boolean(cfg.smtpSecure || port === 465);
  const user = cfg.smtpUser?.trim() || process.env.SUPPORT_SMTP_USER?.trim() || '';
  const pass = process.env.SUPPORT_SMTP_PASS?.trim() || '';

  if (!host) {
    throw new Error('SMTP host is not configured.');
  }

  return nodemailer.createTransport({
    host,
    port,
    secure,
    ...(user && pass ? { auth: { user, pass } } : {}),
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
}

export async function dispatchSupportInboxEmail(params: {
  config: SupportEmailNotificationConfig;
  fallbackAdminEmails: string[];
  eventType: 'new_ticket' | 'customer_reply';
  ticket: SupportTicket;
  latestMessage: string;
  senderName: string;
  senderEmail: string;
  platformName?: string;
}): Promise<{ sent: boolean; error?: string }> {
  const { config, fallbackAdminEmails, eventType, ticket, latestMessage, senderName, senderEmail } = params;
  if (!config.enabled) return { sent: false };
  if (eventType === 'new_ticket' && config.notifyOnNewTicket === false) return { sent: false };
  if (eventType === 'customer_reply' && config.notifyOnCustomerReply === false) return { sent: false };

  const recipients = parseRecipientEmails(config.recipientEmails);
  const finalRecipients = recipients.length > 0 ? recipients : fallbackAdminEmails;
  if (finalRecipients.length === 0) {
    return { sent: false, error: 'No valid Super Admin notification recipient email configured.' };
  }

  try {
    const transporter = createTransporter(config);
    const brand = sanitizeHeaderValue(params.platformName || 'A2U', 40);
    const fromAddr =
      sanitizeHeaderValue(config.fromEmail || config.smtpUser || `noreply@${config.smtpHost || 'a2u.local'}`, 120);
    const fromName = sanitizeHeaderValue(config.fromName || `${brand} Support Inbox`, 64);

    const subjectPrefix = eventType === 'new_ticket' ? `[${brand} Support] New Ticket` : `[${brand} Support] Customer Reply`;
    const subject = `${subjectPrefix}: ${sanitizeHeaderValue(ticket.subject, 120)}`;

    const plainText = [
      `${brand} Support Inbox Notification`,
      `Event: ${eventType === 'new_ticket' ? 'New Support Ticket' : 'New Customer Reply'}`,
      `Ticket ID: ${ticket.id}`,
      `Subject: ${ticket.subject}`,
      `Status: ${ticket.status} | Priority: ${ticket.priority}`,
      `From: ${senderName} (${senderEmail})`,
      '',
      'Message:',
      latestMessage,
    ].join('\n');

    const html = `
      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:600px;margin:0 auto;padding:20px;border:1px solid #e2e8f0;border-radius:12px;background:#ffffff;color:#0f172a;">
        <div style="font-size:12px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#2563EB;margin-bottom:6px;">
          ${escapeHtml(brand)} · Support Inbox
        </div>
        <h2 style="margin:0 0 12px 0;font-size:18px;color:#0f172a;">
          ${escapeHtml(ticket.subject)}
        </h2>
        <div style="font-size:12px;color:#475569;margin-bottom:16px;padding:10px 12px;background:#f8fafc;border-radius:8px;border:1px solid #e2e8f0;">
          <strong>${eventType === 'new_ticket' ? 'New Ticket' : 'Customer Reply'}</strong> ·
          From: ${escapeHtml(senderName)} (${escapeHtml(senderEmail)}) ·
          Priority: ${escapeHtml(ticket.priority)} ·
          Ticket #${escapeHtml(ticket.id)}
        </div>
        <div style="font-size:14px;line-height:1.6;white-space:pre-wrap;color:#1e293b;padding:14px;border-left:3px solid #2563EB;background:#eff6ff;border-radius:4px;">
          ${escapeHtml(latestMessage)}
        </div>
        <p style="margin:18px 0 0 0;font-size:11px;color:#64748b;">
          Open ${escapeHtml(brand)} → Support Inbox to reply directly to this customer.
        </p>
      </div>
    `;

    await transporter.sendMail({
      from: `"${fromName}" <${fromAddr}>`,
      to: finalRecipients.join(', '),
      replyTo: senderEmail,
      subject,
      text: plainText,
      html,
    });
    return { sent: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'SMTP delivery failed.';
    console.warn('[A2U Support Mailer] Notification failed:', msg);
    return { sent: false, error: msg };
  }
}

export async function sendTestSupportEmail(
  config: SupportEmailNotificationConfig,
  fallbackEmail: string,
  platformName = 'A2U'
): Promise<{ ok: boolean; sentTo?: string[]; error?: string }> {
  const recipients = parseRecipientEmails(config.recipientEmails);
  const targets = recipients.length > 0 ? recipients : parseRecipientEmails(fallbackEmail);
  if (targets.length === 0) {
    return { ok: false, error: 'Enter at least one valid recipient email address.' };
  }
  try {
    const transporter = createTransporter(config);
    const brand = sanitizeHeaderValue(platformName, 40);
    const fromAddr = sanitizeHeaderValue(
      config.fromEmail || config.smtpUser || `noreply@${config.smtpHost || 'a2u.local'}`,
      120
    );
    const fromName = sanitizeHeaderValue(config.fromName || `${brand} Support Inbox`, 64);

    await transporter.sendMail({
      from: `"${fromName}" <${fromAddr}>`,
      to: targets.join(', '),
      subject: `[${brand}] Support Inbox Email Test`,
      text: `Your ${brand} Support Inbox email notifications are working properly. Future customer tickets and replies will be delivered to: ${targets.join(', ')}.`,
      html: `<p>Your <strong>${escapeHtml(brand)} Support Inbox</strong> email forwarding is configured and working properly.</p><p style="font-size:12px;color:#64748b;">Recipients: ${escapeHtml(targets.join(', '))}</p>`,
    });
    return { ok: true, sentTo: targets };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Could not send test email.' };
  }
}
