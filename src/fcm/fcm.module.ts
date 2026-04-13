import { Global, Module } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import * as admin from 'firebase-admin';
import { fcmConfig } from '../common/config';
import { FCM_APP } from './fcm.constants';
import { FcmService } from './fcm.service';

@Global()
@Module({
  providers: [
    {
      provide: FCM_APP,
      inject: [fcmConfig.KEY],
      useFactory: (config: ConfigType<typeof fcmConfig>): admin.app.App => {
        if (admin.apps.length > 0 && admin.apps[0]) return admin.apps[0];
        return admin.initializeApp({
          credential: admin.credential.cert({
            projectId: config.projectId,
            clientEmail: config.clientEmail,
            privateKey: config.privateKey,
          }),
        });
      },
    },
    FcmService,
  ],
  exports: [FcmService],
})
export class FcmModule {}
