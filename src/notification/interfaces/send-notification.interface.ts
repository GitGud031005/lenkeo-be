import type { NotiType } from '@prisma/client';

export interface SendNotificationPayload {
  receiverId: string;
  senderId?: string | null;
  type: NotiType;
  title: string;
  message: string;
  relatedId?: string | null;
  link?: string | null;
}
