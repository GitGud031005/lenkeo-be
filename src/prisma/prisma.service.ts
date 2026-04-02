import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PRISMA_CLIENT } from './prisma.constants';

@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor(@Inject(PRISMA_CLIENT) readonly client: PrismaClient) {}

  async onModuleInit() {
    await this.connect();
  }

  async onModuleDestroy() {
    await this.client.$disconnect();
    this.logger.log('Database connection closed.');
  }

  private async connect(retries = 10, delayMs = 3000) {
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        await this.client.$connect();
        this.logger.log('Database connection established.');
        return;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (attempt < retries) {
          this.logger.warn(
            `Database not ready (attempt ${attempt}/${retries}): ${message}. Retrying in ${delayMs}ms…`,
          );
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        } else {
          this.logger.error(
            `Database connection failed after ${retries} attempts: ${message}`,
            error instanceof Error ? error.stack : undefined,
          );
          throw new Error(
            `Failed to connect to database after ${retries} attempts: ${message}`,
          );
        }
      }
    }
  }
}
