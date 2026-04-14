import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import { AUTH_QUEUE, RESOLVE_LOCATION_JOB } from './auth.constants';

export interface ResolveLocationPayload {
  refreshTokenId: string;
  ipAddress: string;
}

interface IpApiResponse {
  status: 'success' | 'fail';
  city?: string;
  regionName?: string;
  country?: string;
}

@Processor(AUTH_QUEUE)
export class AuthProcessor extends WorkerHost {
  private readonly logger = new Logger(AuthProcessor.name);

  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async process(job: Job<ResolveLocationPayload>): Promise<void> {
    switch (job.name) {
      case RESOLVE_LOCATION_JOB:
        await this.resolveLocation(job.data);
        break;
      default:
        this.logger.warn(`Unknown job name: ${job.name}`);
    }
  }

  private async resolveLocation(data: ResolveLocationPayload): Promise<void> {
    const { refreshTokenId, ipAddress } = data;

    // Skip private/local IPs — they won't resolve
    if (this.isPrivateIp(ipAddress)) {
      this.logger.debug(`Skipping geo lookup for private IP: ${ipAddress}`);
      return;
    }

    const response = await fetch(
      `http://ip-api.com/json/${encodeURIComponent(ipAddress)}?fields=status,city,regionName,country`,
    );
    if (!response.ok) {
      throw new Error(`ip-api returned ${response.status}`);
    }

    const body = (await response.json()) as IpApiResponse;
    if (body.status !== 'success') {
      this.logger.warn(`Geo lookup failed for IP ${ipAddress}`);
      return;
    }

    const location = [body.city, body.regionName, body.country]
      .filter(Boolean)
      .join(', ');

    if (!location) return;

    await this.prisma.client.refreshToken.update({
      where: { id: refreshTokenId },
      data: { location },
    });
  }

  private isPrivateIp(ip: string): boolean {
    return (
      ip.startsWith('10.') ||
      ip.startsWith('192.168.') ||
      ip.startsWith('172.') ||
      ip.startsWith('127.') ||
      ip === '::1' ||
      ip === '::ffff:127.0.0.1'
    );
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
