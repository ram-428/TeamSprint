import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import nodemailer, { type Transporter } from 'nodemailer';

export const smtpConfigured = () => !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);

const sesFrom = () => (process.env.MAIL_FROM || process.env.SES_FROM || '').trim();

/** Production mail is Amazon SES. It needs a region, an IAM key that can call ses:SendEmail, and a verified From address. */
export const sesConfigured = () => !!(process.env.AWS_REGION && process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY && sesFrom());

/**
 * Local runs (including `next start` on your machine) send with SMTP.
 * Vercel production and preview send with Amazon SES: those functions cannot open an SMTP connection.
 * Set MAIL_PROVIDER to `smtp` or `ses` to override. `sns` selects SES as well — Amazon SNS only
 * emails people who subscribed to a topic, so it cannot deliver a reset code or an invite to one person.
 */
export function mailProvider(): 'smtp' | 'ses' {
  const forced = (process.env.MAIL_PROVIDER || '').trim().toLowerCase();
  if (forced === 'smtp') return 'smtp';
  if (forced === 'ses' || forced === 'sns') return 'ses';
  const vercel = process.env.VERCEL_ENV;
  return vercel === 'production' || vercel === 'preview' ? 'ses' : 'smtp';
}

/** True when the provider for this process has the settings it needs. */
export const mailConfigured = () => (mailProvider() === 'ses' ? sesConfigured() : smtpConfigured());

let tx: Transporter | null = null;
const transport = () => (tx ||= nodemailer.createTransport({
  host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: Number(process.env.SMTP_PORT) === 465,
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  // Fail fast instead of hanging the request (an invite that times out would leave the account created but the admin seeing an error).
  connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 12000,
}));

let ses: SESv2Client | null = null;
const sesClient = () => (ses ||= new SESv2Client({
  region: process.env.AWS_REGION,
  credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID || '', secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || '' },
}));

/** The live site. Every email links here, so invitees always get a working link (also when the mail is sent from a local or preview run). */
export const DEFAULT_SITE_URL = 'https://teamsprint-silk.vercel.app';

/**
 * Public base URL to put in emails. Always the live site; set APP_URL to point emails somewhere else
 * (for example http://localhost:7000 while testing). It is never taken from the request, so a forged Host header can't change email links.
 */
export function siteUrl(_req?: Request): string {
  return (process.env.APP_URL || DEFAULT_SITE_URL).replace(/\/+$/, '');
}

const FREE_MAIL = /@(gmail|googlemail|yahoo|outlook|hotmail|live|icloud|aol|proton|protonmail)\./i;
let warned = false;

const bareEmail = (value: string) => (/<([^>]+)>/.exec(value)?.[1] || value).trim();

export async function sendMail(to: string, subject: string, html: string, text: string) {
  const from = mailProvider() === 'ses' ? sesFrom() : (process.env.MAIL_FROM || `Team Sprint <${process.env.SMTP_USER}>`);
  if (!from) throw new Error('MAIL_FROM is not set');
  if (!warned && FREE_MAIL.test(from)) {
    warned = true;
    console.warn(`[mail] MAIL_FROM (${from}) is a free-mail address. Gmail, Yahoo and Outlook fail the DMARC check for this and put the mail in spam. Send from a domain you own and authenticate it (SPF + DKIM + DMARC).`);
  }
  const replyTo = process.env.MAIL_REPLY_TO || from;
  if (mailProvider() === 'ses') {
    await sesClient().send(new SendEmailCommand({
      FromEmailAddress: from,
      Destination: { ToAddresses: [to] },
      ReplyToAddresses: [bareEmail(replyTo)],
      Content: {
        Simple: {
          Subject: { Data: subject, Charset: 'UTF-8' },
          Body: { Html: { Data: html, Charset: 'UTF-8' }, Text: { Data: text, Charset: 'UTF-8' } },
        },
      },
    }));
    return;
  }
  await transport().sendMail({
    from, to, subject, html, text, replyTo,
    // Marks it as an automatic, one-to-one system message (not marketing) so auto-replies and vacation notices are not triggered.
    headers: { 'Auto-Submitted': 'auto-generated', 'X-Auto-Response-Suppress': 'OOF, AutoReply' },
  });
}

const esc = (s: string) => s.replace(/[<>&"]/g, '');

/** One shared, plain layout: real <html> document, a short preview line, one clear button, and a footer that says who sent it and why. */
function layout(title: string, preview: string, inner: string, baseUrl: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>`
    + `<body style="margin:0;padding:24px;background:#f6f7f9;font-family:Arial,Helvetica,sans-serif;color:#1f2430">`
    + `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(preview)}</div>`
    + `<div style="max-width:480px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:10px;padding:28px">${inner}</div>`
    + `<p style="max-width:480px;margin:14px auto 0;font-size:12px;line-height:1.5;color:#6b7280;text-align:center">Team Sprint · <a href="${baseUrl}" style="color:#6b7280">${baseUrl.replace(/^https?:\/\//, '')}</a><br>This is an automatic message about your account. Please do not share it with anyone.</p>`
    + `</body></html>`;
}
const button = (href: string, label: string) => `<p style="margin:22px 0"><a href="${href}" style="display:inline-block;background:#7c5cff;color:#ffffff;text-decoration:none;padding:11px 20px;border-radius:8px;font-weight:600">${label}</a></p>`;

export const sendResetCode = (to: string, name: string, code: string, baseUrl: string) =>
  sendMail(to, `${code} is your Team Sprint password reset code`,
    layout('Reset your Team Sprint password', `Your password reset code is ${code}. It expires in 10 minutes.`,
      `<h2 style="margin:0 0 12px;font-size:20px">Hi ${esc(name)},</h2><p style="margin:0 0 12px">Use this code to reset your Team Sprint password:</p><p style="margin:0 0 6px;font-size:30px;letter-spacing:6px;font-weight:700">${code}</p><p style="margin:0;color:#6b7280;font-size:13px">It expires in 10 minutes.</p>${button(`${baseUrl}/forgot-password`, 'Enter the code')}<p style="margin:0;color:#6b7280;font-size:13px;line-height:1.5">If you did not ask for this, ignore this email. Your password will not change.</p>`, baseUrl),
    `Hi ${name},\n\nYour Team Sprint password reset code is ${code}. It expires in 10 minutes.\n\nEnter it at ${baseUrl}/forgot-password\n\nIf you did not ask for this, ignore this email. Your password will not change.\n\nTeam Sprint - ${baseUrl}`);

/** Emails a new member their one-time temporary password. Never throws; returns whether it was sent. */
export async function sendInviteMail(to: string, name: string, tmp: string, invitedBy: string, orgName: string | undefined, baseUrl: string): Promise<boolean> {
  if (!mailConfigured()) return false;
  const url = `${baseUrl}/login`;
  const where = orgName ? ` (${esc(orgName)})` : '';
  try {
    await sendMail(to, `${esc(invitedBy)} invited you to Team Sprint${orgName ? ` - ${esc(orgName)}` : ''}`,
      layout('You are invited to Team Sprint', `${esc(invitedBy)} added you to Team Sprint${orgName ? ` (${esc(orgName)})` : ''}. Sign in with your temporary password.`,
        `<h2 style="margin:0 0 12px;font-size:20px">Hi ${esc(name)},</h2><p style="margin:0 0 12px">${esc(invitedBy)} added you to Team Sprint${where}.</p><p style="margin:0 0 6px">Your temporary password:</p><p style="margin:0 0 12px;font-size:20px;font-family:Consolas,monospace;font-weight:700;background:#f1f2f4;padding:10px 14px;border-radius:8px;display:inline-block">${esc(tmp)}</p><p style="margin:0;font-size:14px;line-height:1.5">Sign in with <b>${esc(to)}</b>, then change your password.</p>${button(url, 'Sign in to Team Sprint')}<p style="margin:0;color:#6b7280;font-size:13px;line-height:1.5">If the button does not work, open ${url}</p>`, baseUrl),
      `Hi ${name},\n\n${invitedBy} added you to Team Sprint${orgName ? ` (${orgName})` : ''}.\n\nYour temporary password: ${tmp}\n\nSign in with ${to} at ${url} and change your password after your first sign-in.\n\nTeam Sprint - ${baseUrl}`);
    return true;
  } catch (e) { console.error('[mail] invite failed', e); return false; }
}
