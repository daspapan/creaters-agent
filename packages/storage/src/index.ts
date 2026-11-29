/**
 * Object storage helpers.
 *
 * Locally we run SeaweedFS, which speaks the Amazon S3 API, so we use the
 * official AWS SDK. (MinIO was the original plan, but its community edition is
 * no longer maintained and its Docker images were withdrawn in late 2025.)
 *
 * The important idea is PRESIGNED URLs: instead of giving the Windows laptop
 * (or Instagram) our storage password, we hand out a URL that allows exactly
 * one action (upload this file / download that file) and expires soon.
 */

import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export interface StorageConfig {
  /** Where this process reaches the storage, e.g. http://localhost:8333 on the Mac. */
  endpoint: string;
  /**
   * The address OTHER machines use, e.g. http://macbook.local:8333.
   * Presigned URLs given to the Windows laptop must use this host, because the
   * signature covers the host name and "localhost" means something else over there.
   */
  publicEndpoint?: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

export function storageConfigFromEnv(env: NodeJS.ProcessEnv = process.env): StorageConfig {
  return {
    endpoint: env.S3_ENDPOINT ?? "http://localhost:8333",
    publicEndpoint: env.S3_PUBLIC_LAN_ENDPOINT,
    region: env.S3_REGION ?? "us-east-1",
    accessKeyId: env.S3_ACCESS_KEY ?? "",
    secretAccessKey: env.S3_SECRET_KEY ?? "",
    bucket: env.S3_BUCKET ?? "kids-content",
  };
}

function makeClient(config: StorageConfig, endpoint: string): S3Client {
  return new S3Client({
    endpoint,
    region: config.region,
    forcePathStyle: true, // http://host/bucket/key, not bucket.host (no wildcard DNS on a LAN)
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    // Newer AWS SDKs add checksum headers to every upload by default. Non-AWS S3
    // servers and presigned URLs can reject those, so only send them when required.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
}

export class Storage {
  private readonly internalClient: S3Client;
  private readonly publicClient: S3Client;

  constructor(private readonly config: StorageConfig) {
    this.internalClient = makeClient(config, config.endpoint);
    this.publicClient = makeClient(config, config.publicEndpoint ?? config.endpoint);
  }

  get bucket(): string {
    return this.config.bucket;
  }

  /** URL another machine can PUT a file to. Default lifetime: 1 hour. */
  async presignPut(key: string, contentType: string, expiresInSeconds = 3600): Promise<string> {
    const command = new PutObjectCommand({ Bucket: this.config.bucket, Key: key, ContentType: contentType });
    return getSignedUrl(this.publicClient, command, { expiresIn: expiresInSeconds });
  }

  /** URL another machine can GET a file from. Default lifetime: 1 hour. */
  async presignGet(key: string, expiresInSeconds = 3600): Promise<string> {
    const command = new GetObjectCommand({ Bucket: this.config.bucket, Key: key });
    return getSignedUrl(this.publicClient, command, { expiresIn: expiresInSeconds });
  }

  /** Create the bucket if it does not exist yet. Called once when the API starts. */
  async ensureBucket(): Promise<void> {
    try {
      await this.internalClient.send(new HeadBucketCommand({ Bucket: this.config.bucket }));
    } catch {
      await this.internalClient.send(new CreateBucketCommand({ Bucket: this.config.bucket }));
    }
  }

  /** Used by /readyz: is the storage reachable and does the bucket exist? */
  async ping(): Promise<boolean> {
    try {
      await this.internalClient.send(new HeadBucketCommand({ Bucket: this.config.bucket }));
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Object key layout, kept from the AWS design in Part 02 so the folders look the
 * same in the storage browser:
 *   drafts/2026-12-01/ST-004/reel-v2.md
 *   assets/images/ST-004/thumb_1x1.png
 */
export const objectKeys = {
  draft: (date: string, storyId: string, format: string, version: number) =>
    `drafts/${date}/${storyId}/${format}-v${version}.md`,
  image: (storyId: string, name: string, extension = "png") =>
    `assets/images/${storyId}/${name}.${extension}`,
  video: (storyId: string) => `assets/video/${storyId}/final.mp4`,
  rawTrends: (date: string, source: string) => `raw/trends/${date}/${source}.json`,
};
