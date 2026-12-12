import nodemailer from 'nodemailer';
import { env, isTest } from '../config/env';

/** Last reset link sent; only kept in test mode so automated tests can follow it. */
export const testOutbox: { to: string; link: string }[] = [];

const transporter = env.SMTP_HOST
  ? nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    })
  : null;

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export async function sendPasswordResetEmail(to: string, name: string, link: string) {
  if (isTest) {
    testOutbox.push({ to, link });
    return;
  }
  const subject = 'Reset your AI Chatbot password';
  const text = `Hi ${name},\n\nUse this link to reset your password (valid for 30 minutes):\n${link}\n\nIf you didn't ask for this, you can ignore this email.`;
  if (!transporter) {
    console.log(`\n[email:console] To: ${to}\n[email:console] Subject: ${subject}\n[email:console] Reset link: ${link}\n`);
    return;
  }
  await transporter.sendMail({
    from: env.SMTP_FROM,
    to,
    subject,
    text,
    html: `<p>Hi ${escapeHtml(name)},</p><p><a href="${escapeHtml(link)}">Reset your password</a> (valid for 30 minutes).</p><p>If you didn't ask for this, you can ignore this email.</p>`,
  });
}
