import { Module, OnModuleInit } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { PayOS } from '@payos/node';
import { BullModule } from '@nestjs/bullmq';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { payosConfig, payosPayoutConfig } from '../common/config';
import {
  PAYOS_CLIENT,
  PAYOS_PAYOUT_CLIENT,
  PAYMENT_QUEUE,
  SYNC_STALE_ORDERS_JOB,
  RETRY_FAILED_PAYOUTS_JOB,
} from './payment.constants';
import { PaymentService } from './payment.service';
import { PaymentController } from './payment.controller';
import { PaymentProcessor } from './payment.processor';

@Module({
  imports: [BullModule.registerQueue({ name: PAYMENT_QUEUE })],
  providers: [
    {
      provide: PAYOS_CLIENT,
      inject: [payosConfig.KEY],
      useFactory: (config: ConfigType<typeof payosConfig>): PayOS =>
        new PayOS({
          clientId: config.clientId,
          apiKey: config.apiKey,
          checksumKey: config.checksumKey,
        }),
    },
    {
      provide: PAYOS_PAYOUT_CLIENT,
      inject: [payosPayoutConfig.KEY],
      useFactory: (config: ConfigType<typeof payosPayoutConfig>): PayOS =>
        new PayOS({
          clientId: config.clientId,
          apiKey: config.apiKey,
          checksumKey: config.checksumKey,
        }),
    },
    PaymentService,
    PaymentProcessor,
  ],
  controllers: [PaymentController],
  exports: [PaymentService],
})
export class PaymentModule implements OnModuleInit {
  constructor(
    @InjectQueue(PAYMENT_QUEUE) private readonly paymentQueue: Queue,
  ) {}

  async onModuleInit() {
    await this.paymentQueue.upsertJobScheduler(
      SYNC_STALE_ORDERS_JOB,
      { every: 5 * 60 * 1000 },
      { name: SYNC_STALE_ORDERS_JOB },
    );

    await this.paymentQueue.upsertJobScheduler(
      RETRY_FAILED_PAYOUTS_JOB,
      { every: 5 * 60 * 1000 },
      { name: RETRY_FAILED_PAYOUTS_JOB },
    );
  }
}
