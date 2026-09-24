import type { NextApiRequest, NextApiResponse } from 'next';
import { jsonRes } from '@fastgpt/service/common/response';
import { getLogger, LogCategories } from '@fastgpt/service/common/logger';
import { verifyS3ShortDownloadUrl } from '@fastgpt/service/common/s3/shortDownloadLink';
import { getContentDisposition } from '@fastgpt/global/common/file/tools';
import path from 'path';

const logger = getLogger(LogCategories.INFRA.FILE);

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  try {
    if (!['GET', 'HEAD'].includes(req.method || '')) {
      return jsonRes(res, { code: 405, error: 'Method not allowed' });
    }

    const { signedAlias } = req.query as { signedAlias: string };
    const { objectKey, bucketName } = await verifyS3ShortDownloadUrl(signedAlias);
    const bucket = global.s3BucketMap[bucketName];

    if (!bucket) {
      return jsonRes(res, { code: 404, error: 'S3 bucket not found' });
    }

    const [stream, metadata] = await Promise.all([
      bucket.getFileStream(objectKey),
      bucket.getFileMetadata(objectKey)
    ]);
    if (!stream) {
      return jsonRes(res, { code: 404, error: 'File not found' });
    }

    if (metadata?.contentType) res.setHeader('Content-Type', metadata.contentType);
    if (metadata?.contentLength) res.setHeader('Content-Length', metadata.contentLength);
    res.setHeader(
      'Content-Disposition',
      getContentDisposition({
        filename: metadata?.filename || path.basename(objectKey) || 'file',
        type: 'inline'
      })
    );
    res.setHeader('Cache-Control', 'public, max-age=31536000');

    if (req.method === 'HEAD') {
      res.status(200).end();
      return;
    }

    stream.pipe(res);
    stream.on('error', (error) => {
      logger.error('Error reading short-link proxy download stream', {
        objectKey,
        bucketName,
        error
      });
      if (!res.headersSent) jsonRes(res, { code: 500, error });
    });
    stream.on('end', () => res.end());
  } catch (error) {
    jsonRes(res, { code: 404, error });
  }
}
