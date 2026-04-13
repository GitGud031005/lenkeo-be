import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import {
  NOTIFICATION_QUEUE,
  SEND_NOTIFICATION_JOB,
} from './notification.constants';
import type { SendNotificationPayload } from './interfaces';
import { NotificationService } from './notification.service';
import { NotificationGateway } from './notification.gateway';
import { FcmService } from '../fcm/fcm.service';

@Processor(NOTIFICATION_QUEUE)
export class NotificationProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationProcessor.name);

  constructor(
    private readonly notificationService: NotificationService,
    private readonly gateway: NotificationGateway,
    private readonly fcmService: FcmService,
  ) {
    super();
  }

  async process(job: Job<SendNotificationPayload>): Promise<void> {
    switch (job.name) {
      case SEND_NOTIFICATION_JOB: {
        const notification = await this.notificationService.processNotification(
          job.data,
        );
        if (notification) {
          // Always emit via WebSocket
          this.gateway.emitToUser(job.data.receiverId, notification);

          // Send FCM push only if user opted in and is not currently online
          // (online users already receive the real-time WS notification)
          const isOnline = this.gateway.isUserOnline(job.data.receiverId);
          const pushEnabled =
            !isOnline &&
            (job.data.type === 'SYSTEM' ||
              (await this.notificationService.isNotificationEnabled(
                job.data.receiverId,
                job.data.type,
              )));
          if (pushEnabled) {
            await this.fcmService.sendToUser(
              job.data.receiverId,
              notification.title,
              notification.message,
              {
                notificationId: notification.id,
                type: notification.type,
                ...(notification.link ? { link: notification.link } : {}),
              },
            );
          }
        }
        break;
      }
      default:
        this.logger.warn(`Unknown job name: ${job.name}`);
    }
  }

  @OnWorkerEvent('completed')
  onCompleted(job: Job): void {
    this.logger.log(`Job completed: ${job.name} [id=${job.id}]`);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job, error: Error): void {
    const attempt = job.attemptsMade;
    const max = job.opts.attempts ?? 1;
    this.logger.error(
      `Job failed: ${job.name} [id=${job.id}] (attempt ${attempt}/${max}): ${error.message}`,
    );
  }
}
