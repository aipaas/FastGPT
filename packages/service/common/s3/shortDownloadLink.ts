import { addHours } from 'date-fns';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { EndpointUrl } from '@fastgpt/global/common/file/constants';
import { ERROR_ENUM } from '@fastgpt/global/common/error/errorCode';
import { getNanoid } from '@fastgpt/global/common/string/tools';
import { env } from '../../env';
import { MongoS3DownloadAlias, type S3DownloadAliasType } from './models/downloadAlias';

const signedAliasPattern = /^([A-Za-z0-9_-]{16})\.([0-9a-z]+)\.([A-Za-z0-9_-]{22})$/;
const aliasLeaseHours = 24;

const getAliasKey = ({ bucketName, objectKey }: { bucketName: string; objectKey: string }) =>
  createHash('sha256').update(`${bucketName}\u0000${objectKey}`).digest('hex');

const getSignature = ({ aliasId, expiresAtMinute }: { aliasId: string; expiresAtMinute: string }) =>
  createHmac('sha256', env.FILE_TOKEN_KEY)
    .update(`s3-download-v1\u0000${aliasId}\u0000${expiresAtMinute}`)
    .digest()
    .subarray(0, 16)
    .toString('base64url');

const getExpiresAtMinute = (expiredTime: Date) => Math.ceil(expiredTime.getTime() / 60_000);

const isDuplicateKeyError = (error: unknown) =>
  !!error && typeof error === 'object' && 'code' in error && error.code === 11000;

const createAlias = async ({
  aliasKey,
  bucketName,
  objectKey,
  now,
  purgeAt
}: {
  aliasKey: string;
  bucketName: string;
  objectKey: string;
  now: Date;
  purgeAt: Date;
}): Promise<S3DownloadAliasType> => {
  for (let attempt = 0; attempt < 3; attempt++) {
    const aliasId = getNanoid(16);
    try {
      const [created] = await MongoS3DownloadAlias.create([
        {
          aliasId,
          aliasKey,
          bucketName,
          objectKey,
          createTime: now,
          updateTime: now,
          lastIssuedAt: now,
          purgeAt
        }
      ]);
      return created.toObject() as S3DownloadAliasType;
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;

      const existing = await MongoS3DownloadAlias.findOne({ aliasKey }).lean();
      if (existing) return existing;
    }
  }

  throw new Error('Failed to allocate S3 download alias');
};

/**
 * Returns an opaque, signed URL for a private S3 object. The object key remains server-side.
 * Callers must complete their own business authorization before invoking this helper.
 */
export const createS3ShortDownloadUrl = async ({
  bucketName,
  objectKey,
  expiredTime
}: {
  bucketName: string;
  objectKey: string;
  expiredTime: Date;
}) => {
  const now = new Date();
  const expiresAtMinute = getExpiresAtMinute(expiredTime);
  if (expiresAtMinute * 60_000 <= now.getTime()) throw ERROR_ENUM.unAuthFile;

  const aliasKey = getAliasKey({ bucketName, objectKey });
  const purgeAt = addHours(expiredTime, aliasLeaseHours);
  const existingAlias = await MongoS3DownloadAlias.findOne({ aliasKey }).lean();
  const aliasId =
    existingAlias?.aliasId ??
    (await createAlias({ aliasKey, bucketName, objectKey, now, purgeAt })).aliasId;

  await MongoS3DownloadAlias.updateOne(
    { aliasId },
    {
      $set: {
        updateTime: now,
        lastIssuedAt: now
      },
      $max: { purgeAt }
    }
  );

  const expiresAtMinute36 = expiresAtMinute.toString(36);
  const signature = getSignature({ aliasId, expiresAtMinute: expiresAtMinute36 });

  return `${EndpointUrl}/api/system/file/d/${aliasId}.${expiresAtMinute36}.${signature}`;
};

export const verifyS3ShortDownloadUrl = async (signedAlias: string) => {
  const match = signedAliasPattern.exec(signedAlias);
  if (!match) throw ERROR_ENUM.unAuthFile;

  const [, aliasId, expiresAtMinute36, signature] = match;
  const expiresAtMinute = Number.parseInt(expiresAtMinute36, 36);
  if (!Number.isSafeInteger(expiresAtMinute) || expiresAtMinute * 60_000 <= Date.now()) {
    throw ERROR_ENUM.unAuthFile;
  }

  const expectedSignature = getSignature({ aliasId, expiresAtMinute: expiresAtMinute36 });
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expectedSignature);
  if (
    actualBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(actualBuffer, expectedBuffer)
  ) {
    throw ERROR_ENUM.unAuthFile;
  }

  const alias = await MongoS3DownloadAlias.findOne({
    aliasId,
    purgeAt: { $gt: new Date() }
  }).lean();
  if (!alias) throw ERROR_ENUM.unAuthFile;

  return alias;
};
