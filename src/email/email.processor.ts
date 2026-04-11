import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { RedisService } from '../redis/redis.service';
import { EmailService } from './email.service';
import { EMAIL_QUEUE, SEND_OTP_JOB } from './email.constants';

interface SendOtpJobPayload {
  email: string;
  subject: string;
  html: string;
}

@Processor(EMAIL_QUEUE)
export class EmailProcessor extends WorkerHost {
  private readonly logger = new Logger(EmailProcessor.name);

  constructor(
    private readonly emailService: EmailService,
    private readonly redis: RedisService,
  ) {
    super();
  }

  async process(job: Job<SendOtpJobPayload>): Promise<void> {
    switch (job.name) {
      case SEND_OTP_JOB:
        await this.emailService.sendMail(
          job.data.email,
          job.data.subject,
          job.data.html,
        );
        break;
      default:
        this.logger.warn(`Unknown job name: ${job.name}`);
    }
  }

  @OnWorkerEvent('completed')
  onCompleted(job: Job<SendOtpJobPayload>): void {
    this.logger.log(`Job completed: ${job.name} [id=${job.id}]`);
  }

  @OnWorkerEvent('failed')
  async onFailed(
    job: Job<SendOtpJobPayload> | undefined,
    error: Error,
  ): Promise<void> {
    if (!job || job.name !== SEND_OTP_JOB) return;

    const maxAttempts = job.opts.attempts ?? 3;
    if (job.attemptsMade < maxAttempts) return; // retries still pending

    // All retries exhausted — remove OTP keys so the user can resend immediately
    this.logger.warn(
      `OTP email to "${job.data.email}" failed after ${maxAttempts} attempts: ${error.message}. Cleaning up Redis keys.`,
    );
    try {
      await this.redis.del(
        `email:otp:${job.data.email}`,
        `email:otp-cooldown:${job.data.email}`,
      );
    } catch (redisError) {
      this.logger.error(
        `Failed to clean up OTP keys for "${job.data.email}": ${redisError}`,
      );
    }
  }
}
