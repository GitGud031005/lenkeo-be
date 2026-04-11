import { Global, Module } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { createTransport, Transporter } from 'nodemailer';
import { emailConfig } from '../common/config';
import { EMAIL_TRANSPORTER, EMAIL_QUEUE } from './email.constants';
import { EmailService } from './email.service';
import { EmailProcessor } from './email.processor';

@Global()
@Module({
  imports: [BullModule.registerQueue({ name: EMAIL_QUEUE })],
  providers: [
    {
      provide: EMAIL_TRANSPORTER,
      inject: [emailConfig.KEY],
      useFactory: (config: ConfigType<typeof emailConfig>): Transporter =>
        createTransport({
          host: config.host,
          port: config.port,
          auth: {
            user: config.user,
            pass: config.password,
          },
        }),
    },
    EmailService,
    EmailProcessor,
  ],
  exports: [EmailService],
})
export class EmailModule {}
