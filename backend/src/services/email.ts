import nodemailer, { type Transporter } from "nodemailer";
import type { Env } from "../config/env";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface EmailSender {
  sendEmail(message: EmailMessage): Promise<void>;
}

export function createSmtpEmailSender(env: Env): EmailSender {
  let transporter: Transporter | null = null;

  function getTransporter(): Transporter {
    if (!transporter) {
      transporter = nodemailer.createTransport({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure: env.SMTP_PORT === 465,
        ...(env.SMTP_USER && env.SMTP_PASS
          ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASS } }
          : {}),
      });
    }
    return transporter;
  }

  return {
    async sendEmail(message: EmailMessage): Promise<void> {
      await getTransporter().sendMail({
        from: env.EMAIL_FROM,
        to: message.to,
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
      });
    },
  };
}

export function buildIncidentAlertEmail(params: {
  to: string;
  monitorName: string;
  monitorUrl: string;
  incidentType: string;
  event: "OPENED" | "RESOLVED";
  summary: string;
  occurredAt: Date;
}): EmailMessage {
  const statusLabel = params.event === "OPENED" ? "INCIDENT OPENED" : "INCIDENT RESOLVED";
  const subject = `[DriftWatch] ${statusLabel}: ${params.monitorName} (${params.incidentType})`;
  const text = [
    `DriftWatch Alert — ${statusLabel}`,
    "",
    `Monitor: ${params.monitorName}`,
    `Target URL: ${params.monitorUrl}`,
    `Incident Type: ${params.incidentType}`,
    `Time (UTC): ${params.occurredAt.toISOString()}`,
    `Details: ${params.summary}`,
  ].join("\n");

  return {
    to: params.to,
    subject,
    text,
  };
}

export function buildVerificationEmail(params: {
  to: string;
  verifyUrl: string;
}): EmailMessage {
  return {
    to: params.to,
    subject: "[DriftWatch] Verify your alert email address",
    text: [
      "Verify this email address to receive DriftWatch incident notifications.",
      "",
      `Verification link: ${params.verifyUrl}`,
      "",
      "If you did not add this alert channel, you can ignore this message.",
    ].join("\n"),
  };
}
