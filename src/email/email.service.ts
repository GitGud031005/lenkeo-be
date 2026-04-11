import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import type { Transporter } from 'nodemailer';
import { randomInt } from 'crypto';
import { emailConfig } from '../common/config';
import type { EmailConfig } from '../common/config';
import { RedisService } from '../redis/redis.service';
import {
  EMAIL_QUEUE,
  EMAIL_TRANSPORTER,
  OTP_LENGTH,
  OTP_RESEND_COOLDOWN,
  OTP_TTL,
  SEND_OTP_JOB,
} from './email.constants';

@Injectable()
export class EmailService implements OnModuleInit {
  private readonly logger = new Logger(EmailService.name);

  constructor(
    @Inject(EMAIL_TRANSPORTER) private readonly transporter: Transporter,
    @Inject(emailConfig.KEY) private readonly config: EmailConfig,
    private readonly redis: RedisService,
    @InjectQueue(EMAIL_QUEUE) private readonly emailQueue: Queue,
  ) {}

  async onModuleInit() {
    await this.verifyConnection();
  }

  // ─── Connection ──────────────────────────────────────────────────────

  private async verifyConnection(retries = 5, delayMs = 3000) {
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        await this.transporter.verify();
        this.logger.log('Email transporter connection verified.');
        return;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (attempt < retries) {
          this.logger.warn(
            `Email transporter not ready (attempt ${attempt}/${retries}): ${message}. Retrying in ${delayMs}ms…`,
          );
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        } else {
          this.logger.error(
            `Email transporter failed after ${retries} attempts: ${message}`,
          );
          throw new Error(
            `Failed to verify email transporter after ${retries} attempts: ${message}`,
          );
        }
      }
    }
  }

  // ─── OTP ─────────────────────────────────────────────────────────────

  /**
   * Generate a cryptographically random OTP, store it in Redis, and send
   * it to the user's email.
   */
  async sendOtp(email: string): Promise<void> {
    const cooldownKey = `email:otp-cooldown:${email}`;
    const otpKey = `email:otp:${email}`;

    try {
      const exists = await this.redis.exists(cooldownKey);
      if (exists) {
        const remaining = await this.redis.ttl(cooldownKey);
        throw new BadRequestException(
          `Please wait ${remaining}s before requesting another OTP.`,
        );
      }
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      this.logger.warn(`Redis read failed for OTP cooldown: ${error}`);
    }

    const otp = this.generateOtp();

    try {
      await this.redis.set(otpKey, otp, OTP_TTL);
      await this.redis.set(cooldownKey, '1', OTP_RESEND_COOLDOWN);
    } catch (error) {
      this.logger.warn(`Redis write failed for OTP: ${error}`);
      // Continue — email still sent; verification may fail if Redis is down
    }

    try {
      await this.emailQueue.add(SEND_OTP_JOB, {
        email,
        subject: 'Your verification code',
        html: this.buildOtpHtml(otp),
      });
    } catch (error) {
      // Enqueue failed — clean up Redis so the user can request a new OTP immediately
      try {
        await this.redis.del(otpKey, cooldownKey);
      } catch {
        this.logger.warn(
          `Failed to clean up OTP keys for ${email} after enqueue error`,
        );
      }
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to enqueue OTP email for ${email}: ${message}`);
      throw new BadRequestException('Failed to send OTP. Please try again.');
    }
  }

  /**
   * Verify an OTP code against the value stored in Redis.
   * Deletes the OTP on success to prevent replay.
   */
  async verifyOtp(email: string, code: string): Promise<boolean> {
    const otpKey = `email:otp:${email}`;

    try {
      const stored = await this.redis.get<string>(otpKey);
      if (stored === null) {
        throw new BadRequestException('OTP expired or not found.');
      }
      if (stored !== code) {
        throw new BadRequestException('Invalid OTP code.');
      }

      await this.redis.del(otpKey, `email:otp-cooldown:${email}`);
      return true;
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      this.logger.error(`Redis read failed during OTP verification: ${error}`);
      throw new BadRequestException('OTP verification failed.');
    }
  }

  // ─── Mail send ───────────────────────────────────────────────────────

  /**
   * Generic mail-send helper. All public methods should go through this.
   */
  async sendMail(to: string, subject: string, html: string): Promise<void> {
    try {
      await this.transporter.sendMail({
        from: `"${this.config.fromName}" <${this.config.user}>`,
        to,
        subject,
        html,
      });
      this.logger.log(`Email sent to ${to}: "${subject}"`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to send email to ${to}: ${message}`);
      throw new BadRequestException(`Failed to send email: ${message}`);
    }
  }

  // ─── Helpers ─────────────────────────────────────────────────────────

  private generateOtp(): string {
    const min = Math.pow(10, OTP_LENGTH - 1);
    const max = Math.pow(10, OTP_LENGTH) - 1;
    return String(randomInt(min, max + 1));
  }

  private buildOtpHtml(otp: string): string {
    return `
      <div style="background-color: #e9eaec; padding: 40px 20px; font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;">
        
        <div style="max-width: 480px; margin: 0 auto; background-color: #fffdf0; border: 4px solid #0b0c0c; border-radius: 12px; box-shadow: 8px 8px 0px #0b0c0c; padding: 32px;">
          
          <h2 style="color: #0b0c0c; margin-top: 0; margin-bottom: 24px; font-size: 32px; font-weight: 900; text-transform: uppercase; letter-spacing: -1px; border-bottom: 4px solid #0b0c0c; padding-bottom: 12px;">
            Verification
          </h2>
          
          <p style="color: #0b0c0c; font-size: 18px; font-weight: bold; margin-bottom: 20px;">
            Your OTP code is:
          </p>
          
          <div style="background-color: #fbe134; border: 4px solid #0b0c0c; border-radius: 8px; box-shadow: 6px 6px 0px #0b0c0c; padding: 24px; text-align: center; margin: 24px 0;">
            <span style="font-size: 42px; font-weight: 900; letter-spacing: 12px; color: #0b0c0c; display: inline-block; margin-left: 12px;">${otp}</span>
          </div>
          
          <div style="margin-top: 32px;">
            <p style="color: #555555; font-size: 14px; font-weight: 600; margin: 0; line-height: 1.6;">
              ⚠️ This code expires in <span style="font-weight: 900; font-size: 15px;">${OTP_TTL / 60} MINS</span>.
              <span style="color: #555555; font-weight: 500;">If you didn't request this, please ignore this email.</span>
            </p>
          </div>
          
        </div>
      </div>
    `;
  }
}
