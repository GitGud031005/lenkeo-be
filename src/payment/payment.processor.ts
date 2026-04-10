import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import {
  PAYMENT_QUEUE,
  RETRY_FAILED_PAYOUTS_JOB,
  SYNC_STALE_ORDERS_JOB,
} from './payment.constants';
import { PaymentService } from './payment.service';

@Processor(PAYMENT_QUEUE)
export class PaymentProcessor extends WorkerHost {
  private readonly logger = new Logger(PaymentProcessor.name);

  constructor(private readonly paymentService: PaymentService) {
    super();
  }

  async process(job: Job): Promise<void> {
    switch (job.name) {
      case SYNC_STALE_ORDERS_JOB:
        await this.paymentService.syncStalePendingOrders();
        break;
      case RETRY_FAILED_PAYOUTS_JOB:
        await this.paymentService.retryFailedPayouts();
        break;
      default:
        this.logger.warn(`Unknown job name: ${job.name}`);
    }
  }

  @OnWorkerEvent('completed')
  onCompleted(job: Job) {
    this.logger.log(`Job completed: ${job.name} [id=${job.id}]`);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job, error: Error) {
    const attempt = job.attemptsMade;
    const max = job.opts.attempts ?? 1;
    this.logger.error(
      `Job failed: ${job.name} [id=${job.id}] (attempt ${attempt}/${max}): ${error.message}`,
    );
  }
}
