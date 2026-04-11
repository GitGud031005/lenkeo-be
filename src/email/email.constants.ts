export const EMAIL_TRANSPORTER = 'EMAIL_TRANSPORTER';

// ─── Queue ────────────────────────────────────────────────────────
export const EMAIL_QUEUE = 'email';
export const SEND_OTP_JOB = 'send-otp';

// ─── OTP settings ──────────────────────────────────────────────────
export const OTP_LENGTH = 6;
export const OTP_TTL = 300; // code valid for 5 minutes
export const OTP_RESEND_COOLDOWN = 120; // must wait 2 minutes before resend
