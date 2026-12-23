import nodemailer from "nodemailer";
import { buildReminderEmailContent } from "./reminders";

export interface EmailTransportConfig {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from: string;
}

export function getEmailConfig(): EmailTransportConfig | null {
  const host = process.env.SMTP_HOST;
  const from = process.env.EMAIL_FROM || process.env.SMTP_FROM || process.env.SMTP_USER || "";
  if (!host || !from) return null;
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = process.env.SMTP_SECURE
    ? process.env.SMTP_SECURE === "true" || process.env.SMTP_SECURE === "1"
    : port === 465;
  const user = process.env.SMTP_USER || undefined;
  const pass = process.env.SMTP_PASS || undefined;
  return { host, port, secure, user, pass, from };
}

export function isEmailConfigured(): boolean {
  return getEmailConfig() !== null;
}

function getTransporter(config: EmailTransportConfig) {
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    ...(config.user ? { auth: { user: config.user, pass: config.pass || "" } } : {}),
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 20_000
  });
}

export async function sendEmail(message: { to: string; subject: string; text: string; html: string }): Promise<void> {
  const config = getEmailConfig();
  if (!config) throw new Error("Email reminders aren't available right now.");
  const transporter = getTransporter(config);
  await transporter.sendMail({
    from: config.from,
    to: message.to,
    subject: message.subject,
    text: message.text,
    html: message.html
  });
}

export async function sendReminderEmail(input: {
  to: string;
  title: string;
  deadlineDate: string;
  deadlineTime?: string | null;
  daysRemaining: number | null;
  timezone?: string;
  displayName?: string;
}): Promise<void> {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  const content = buildReminderEmailContent({ ...input, appUrl });
  await sendEmail({ to: input.to, ...content });
}

export async function sendTestEmail(to: string, displayName?: string): Promise<void> {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  const greeting = displayName ? `Hi ${displayName},` : "Hi,";
  const text = [
    greeting,
    "",
    "This is a test email from Second Brain AI.",
    "Email reminders are working. You will receive reminders 7, 3 and 1 day before a deadline and on the deadline date.",
    "",
    `Open Second Brain AI: ${appUrl}/settings`
  ].join("\n");
  const html = `<p>${greeting}</p><p>This is a test email from <strong>Second Brain AI</strong>.</p><p>Email reminders are working. You will receive reminders 7, 3 and 1 day before a deadline and on the deadline date.</p><p><a href="${appUrl}/settings">Open Second Brain AI</a></p>`;
  await sendEmail({ to, subject: "Second Brain AI email reminders are working", text, html });
}
