import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
// import * as Minio from 'minio'; // old SDK — replaced by AWS SDK S3Client
import {
  S3Client,
  HeadBucketCommand,
  CreateBucketCommand,
  PutBucketPolicyCommand,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Readable } from 'stream';
import sharp from 'sharp';
import { minioConfig } from '../common/config';
import type { MinioConfig } from '../common/config';
import { MINIO_CLIENT, MINIO_PUBLIC_CLIENT } from './minio.constants';

// NOTE: MinIO is S3-compatible. All operations use the AWS SDK S3Client.
// Previously used the `minio` npm SDK — original method bodies are commented
// in-line below each replaced implementation for reference.

@Injectable()
export class MinioService implements OnModuleInit {
  private readonly logger = new Logger(MinioService.name);

  constructor(
    // @Inject(MINIO_CLIENT) private readonly client: Minio.Client, // old
    @Inject(MINIO_CLIENT) private readonly client: S3Client,
    // @Inject(MINIO_PUBLIC_CLIENT) private readonly publicClient: Minio.Client, // old
    @Inject(MINIO_PUBLIC_CLIENT) private readonly publicClient: S3Client,
    @Inject(minioConfig.KEY) private readonly config: MinioConfig,
  ) {}

  async onModuleInit() {
    await this.ensureBucketExists();
  }

  private async ensureBucketExists(retries = 10, delayMs = 3000) {
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        // Old (minio SDK): await this.client.bucketExists(this.config.bucket)
        let exists = true;
        try {
          await this.client.send(
            new HeadBucketCommand({ Bucket: this.config.bucket }),
          );
        } catch {
          exists = false;
        }
        if (!exists) {
          // Old (minio SDK): await this.client.makeBucket(this.config.bucket)
          // AWS S3 requires LocationConstraint for all regions except us-east-1
          await this.client.send(
            new CreateBucketCommand({
              Bucket: this.config.bucket,
              ...(this.config.region !== 'us-east-1'
                ? {
                    CreateBucketConfiguration: {
                      LocationConstraint: this.config
                        .region as import('@aws-sdk/client-s3').BucketLocationConstraint,
                    },
                  }
                : {}),
            }),
          );
          this.logger.log(`Bucket "${this.config.bucket}" created.`);
        } else {
          this.logger.log(`Bucket "${this.config.bucket}" already exists.`);
        }
        // Ensure bucket has a public-read policy so avatars/media are
        // directly accessible by browsers without signed URLs.
        await this.client.send(
          new PutBucketPolicyCommand({
            Bucket: this.config.bucket,
            Policy: JSON.stringify({
              Version: '2012-10-17',
              Statement: [
                {
                  Effect: 'Allow',
                  Principal: { AWS: ['*'] },
                  Action: ['s3:GetObject'],
                  Resource: [`arn:aws:s3:::${this.config.bucket}/*`],
                },
              ],
            }),
          }),
        );
        this.logger.log(
          `Public-read policy applied to bucket "${this.config.bucket}".`,
        );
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
   * Images (image/*) are automatically converted to WebP before upload.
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
      let body: Buffer | Readable = data;
      let finalContentType = contentType;
      let finalObjectName = objectName;

      // Convert all image uploads to WebP for consistency and smaller footprint
      if (contentType.startsWith('image/') && contentType !== 'image/webp') {
        const input = Buffer.isBuffer(data)
          ? data
          : await this.streamToBuffer(data);
        body = await this.toWebP(input);
        finalContentType = 'image/webp';
        // Replace the file extension with .webp
        finalObjectName = objectName.replace(/\.[^.]+$/, '') + '.webp';
        this.logger.debug(
          `Converted image to WebP: ${objectName} → ${finalObjectName}`,
        );
      }

      // Old (minio SDK): await this.client.putObject(bucket, objectName, data, size, { 'Content-Type': contentType })
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.config.bucket,
          Key: finalObjectName,
          Body: body,
          ContentLength: Buffer.isBuffer(body) ? body.length : undefined,
          ContentType: finalContentType,
        }),
      );
      this.logger.debug(`File uploaded successfully: ${finalObjectName}`);
      return finalObjectName;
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
   * Download an image from a remote HTTPS URL and re-upload it to MinIO.
   *
   * SSRF protection: only `https:` scheme and hostnames ending with
   * `googleusercontent.com` are accepted — this method is intended solely
   * for mirroring Google OAuth profile photos.
   *
   * The downloaded image passes through the same WebP conversion pipeline
   * as regular uploads. Returns the object name (key) stored in MinIO.
   *
   * @throws {BadRequestException} if the URL is invalid, from a disallowed
   *   domain, the download fails, or the upload fails.
   */
  async downloadAndUpload(url: string, folder: string): Promise<string> {
    // ── SSRF protection ──────────────────────────────────────────────────
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new BadRequestException('Invalid avatar URL');
    }
    if (parsed.protocol !== 'https:') {
      throw new BadRequestException('Avatar URL must use HTTPS');
    }
    // Only allow Google CDN hostnames (lh3.googleusercontent.com, etc.)
    if (!parsed.hostname.endsWith('googleusercontent.com')) {
      throw new BadRequestException('Avatar URL domain is not allowed');
    }
    // ─────────────────────────────────────────────────────────────────────

    try {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const contentType =
        response.headers.get('content-type')?.split(';')[0].trim() ??
        'image/jpeg';
      const buffer = Buffer.from(await response.arrayBuffer());
      const ext = contentType.includes('png')
        ? 'png'
        : contentType.includes('gif')
          ? 'gif'
          : contentType.includes('webp')
            ? 'webp'
            : 'jpg';
      const objectName = `${folder}/${Date.now()}-google-avatar.${ext}`;
      return await this.upload(objectName, buffer, buffer.length, contentType);
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to download avatar from "${url}": ${message}`);
      throw new BadRequestException(`Failed to download avatar: ${message}`);
    }
  }

  /**
   * Convert an image Buffer to WebP using sharp.
   * Quality is set to 85 — good visual fidelity with ~30-50% smaller file size
   * compared to JPEG/PNG.
   */
  private async toWebP(input: Buffer): Promise<Buffer> {
    return sharp(input).webp({ quality: 85 }).toBuffer();
  }

  /**
   * Drain a Readable stream into a Buffer.
   */
  private streamToBuffer(stream: Readable): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      stream.on('end', () => resolve(Buffer.concat(chunks)));
      stream.on('error', reject);
    });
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
      // Old (minio SDK): await this.publicClient.presignedGetObject(bucket, objectName, expiresInSeconds)
      const url = await getSignedUrl(
        this.publicClient,
        new GetObjectCommand({ Bucket: this.config.bucket, Key: objectName }),
        { expiresIn: expiresInSeconds },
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
      // Old (minio SDK): await this.publicClient.presignedPutObject(bucket, objectName, expiresInSeconds)
      const url = await getSignedUrl(
        this.publicClient,
        new PutObjectCommand({ Bucket: this.config.bucket, Key: objectName }),
        { expiresIn: expiresInSeconds },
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
      // Old (minio SDK): await this.client.getObject(bucket, objectName)
      const response = await this.client.send(
        new GetObjectCommand({ Bucket: this.config.bucket, Key: objectName }),
      );
      if (!response.Body) {
        throw new Error('Empty response body');
      }
      this.logger.debug(`File download started: ${objectName}`);
      return response.Body as Readable;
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
      // Old (minio SDK): await this.client.removeObject(bucket, objectName)
      await this.client.send(
        new DeleteObjectCommand({
          Bucket: this.config.bucket,
          Key: objectName,
        }),
      );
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
  /**
   * Build the full public URL for an object stored in MinIO/S3.
   * If the value is already a full URL (starts with http:// or https://), it is
   * returned unchanged — safe to call on both legacy relative paths and
   * already-migrated full URLs.
   */
  getPublicUrl(objectNameOrUrl: string): string {
    if (
      objectNameOrUrl.startsWith('http://') ||
      objectNameOrUrl.startsWith('https://')
    ) {
      return objectNameOrUrl;
    }
    const protocol = this.config.useSSL ? 'https' : 'http';
    const host = this.config.publicEndpoint ?? this.config.endPoint;
    if (!host) {
      // AWS S3 virtual-hosted style
      return `https://${this.config.bucket}.s3.${this.config.region}.amazonaws.com/${objectNameOrUrl}`;
    }
    const portSuffix = this.config.port ? `:${this.config.port}` : '';
    return `${protocol}://${host}${portSuffix}/${this.config.bucket}/${objectNameOrUrl}`;
  }

  async deleteMany(objectNames: string[]): Promise<void> {
    if (objectNames.length === 0) {
      return;
    }

    try {
      // Old (minio SDK): await this.client.removeObjects(bucket, objectNames)
      await this.client.send(
        new DeleteObjectsCommand({
          Bucket: this.config.bucket,
          Delete: {
            Objects: objectNames.map((Key) => ({ Key })),
          },
        }),
      );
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
