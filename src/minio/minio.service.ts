import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import * as Minio from 'minio';
import { Readable } from 'stream';
import { minioConfig } from '../common/config';
import type { MinioConfig } from '../common/config';
import { MINIO_CLIENT, MINIO_PUBLIC_CLIENT } from './minio.constants';

@Injectable()
export class MinioService implements OnModuleInit {
  private readonly logger = new Logger(MinioService.name);

  constructor(
    @Inject(MINIO_CLIENT) private readonly client: Minio.Client,
    @Inject(MINIO_PUBLIC_CLIENT) private readonly publicClient: Minio.Client,
    @Inject(minioConfig.KEY) private readonly config: MinioConfig,
  ) {}

  async onModuleInit() {
    await this.ensureBucketExists();
  }

  private async ensureBucketExists(retries = 10, delayMs = 3000) {
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        const exists = await this.client.bucketExists(this.config.bucket);
        if (!exists) {
          await this.client.makeBucket(this.config.bucket);
          this.logger.log(`Bucket "${this.config.bucket}" created.`);
        } else {
          this.logger.log(`Bucket "${this.config.bucket}" already exists.`);
        }
        return;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (attempt < retries) {
          this.logger.warn(
            `MinIO not ready (attempt ${attempt}/${retries}): ${message}. Retrying in ${delayMs}ms…`,
          );
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        } else {
          this.logger.error(
            `MinIO bucket initialization failed after ${retries} attempts: ${message}`,
            error instanceof Error ? error.stack : undefined,
          );
          throw new Error(
            `Failed to initialize MinIO bucket after ${retries} attempts: ${message}`,
          );
        }
      }
    }
  }

  /**
   * Upload a file from a Buffer or stream.
   * Returns the object name (key) stored in MinIO.
   * @throws {BadRequestException} if upload fails
   */
  async upload(
    objectName: string,
    data: Buffer | Readable,
    size?: number,
    contentType = 'application/octet-stream',
  ): Promise<string> {
    try {
      const metaData = { 'Content-Type': contentType };
      await this.client.putObject(
        this.config.bucket,
        objectName,
        data,
        size,
        metaData,
      );
      this.logger.debug(`File uploaded successfully: ${objectName}`);
      return objectName;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Failed to upload file "${objectName}": ${message}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw new BadRequestException(`Failed to upload file: ${message}`);
    }
  }

  /**
   * Generate a pre-signed URL for temporary read access.
   * Default expiry: 1 hour (3600 seconds).
   * @throws {BadRequestException} if URL generation fails
   */
  async getPresignedUrl(
    objectName: string,
    expiresInSeconds = 3600,
  ): Promise<string> {
    try {
      const url = await this.publicClient.presignedGetObject(
        this.config.bucket,
        objectName,
        expiresInSeconds,
      );
      this.logger.debug(`Presigned GET URL generated for: ${objectName}`);
      return url;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Failed to generate presigned GET URL for "${objectName}": ${message}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw new BadRequestException(
        `Failed to generate presigned URL: ${message}`,
      );
    }
  }

  /**
   * Generate a pre-signed URL for direct browser upload.
   * Default expiry: 10 minutes (600 seconds).
   * @throws {BadRequestException} if URL generation fails
   */
  async getPresignedUploadUrl(
    objectName: string,
    expiresInSeconds = 600,
  ): Promise<string> {
    try {
      const url = await this.publicClient.presignedPutObject(
        this.config.bucket,
        objectName,
        expiresInSeconds,
      );
      this.logger.debug(`Presigned PUT URL generated for: ${objectName}`);
      return url;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Failed to generate presigned PUT URL for "${objectName}": ${message}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw new BadRequestException(
        `Failed to generate presigned upload URL: ${message}`,
      );
    }
  }

  /**
   * Download an object and return it as a Readable stream.
   * @throws {BadRequestException} if download fails
   */
  async download(objectName: string): Promise<Readable> {
    try {
      const stream = await this.client.getObject(
        this.config.bucket,
        objectName,
      );
      this.logger.debug(`File download started: ${objectName}`);
      return stream;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Failed to download file "${objectName}": ${message}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw new BadRequestException(`Failed to download file: ${message}`);
    }
  }

  /**
   * Delete a single object.
   * @throws {BadRequestException} if deletion fails
   */
  async delete(objectName: string): Promise<void> {
    try {
      await this.client.removeObject(this.config.bucket, objectName);
      this.logger.debug(`File deleted successfully: ${objectName}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Failed to delete file "${objectName}": ${message}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw new BadRequestException(`Failed to delete file: ${message}`);
    }
  }

  /**
   * Delete multiple objects.
   * @throws {BadRequestException} if deletion fails
   */
  async deleteMany(objectNames: string[]): Promise<void> {
    if (objectNames.length === 0) {
      return;
    }

    try {
      await this.client.removeObjects(this.config.bucket, objectNames);
      this.logger.debug(`${objectNames.length} file(s) deleted successfully`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Failed to delete ${objectNames.length} file(s): ${message}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw new BadRequestException(`Failed to delete file(s): ${message}`);
    }
  }
}
