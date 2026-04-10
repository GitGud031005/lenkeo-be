import { Module } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { PayOS } from '@payos/node';
import { payosConfig, payosPayoutConfig } from '../common/config';
import { PAYOS_CLIENT, PAYOS_PAYOUT_CLIENT } from './payment.constants';
import { PaymentService } from './payment.service';
import { PaymentController } from './payment.controller';

@Module({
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
  ],
  controllers: [PaymentController],
  exports: [PaymentService],
})
export class PaymentModule {}
