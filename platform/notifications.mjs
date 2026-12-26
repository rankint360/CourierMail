import nodemailer from 'nodemailer';

export function createNotifications(env) {
  const configured = Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASSWORD && env.NOTIFICATION_FROM);
  const port = Number(env.SMTP_PORT || 465);
  if (configured && ![465, 587].includes(port)) throw new Error('Notification SMTP must use TLS submission on 465 or 587.');
  const transport = configured ? nodemailer.createTransport({ host: env.SMTP_HOST, port, secure: port === 465, requireTLS: true,
    tls: { servername: env.SMTP_TLS_SERVERNAME || env.SMTP_HOST, rejectUnauthorized: true },
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
    disableFileAccess: true, disableUrlAccess: true }) : null;
  return { configured, async send(to, subject, text) {
    if (!transport) throw Object.assign(new Error('Account email delivery is not configured. Contact your administrator.'), { status: 503 });
    await transport.sendMail({ from: env.NOTIFICATION_FROM, to, subject, text });
  } };
}
