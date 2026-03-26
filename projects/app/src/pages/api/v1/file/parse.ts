import type { NextApiRequest } from 'next';
import { NextAPI } from '@/service/middleware/entry';
import { multer } from '@fastgpt/service/common/file/multer';
import { readS3FileContentByBuffer } from '@fastgpt/service/common/file/read/utils';
import { authApiKey } from '@fastgpt/service/support/permission/auth/common';
import { authFrequencyLimit } from '@fastgpt/service/common/system/frequencyLimit/utils';
import { addDays, addSeconds } from 'date-fns';
import { getNanoid } from '@fastgpt/global/common/string/tools';
import path from 'path';
import fs from 'fs';
import type { ApiRequestProps } from '@fastgpt/service/type/next';

type ParseFileBody = {
  customPdfParse?: boolean;
  getFormatText?: boolean;
};

type ParseFileResponse = {
  filename: string;
  extension: string;
  rawText: string;
  images: Array<{
    index: number;
    url: string;
    expiresAt: Date;
  }>;
};

async function handler(req: NextApiRequest): Promise<ParseFileResponse> {
  const filepaths: string[] = [];

  try {
    // 1. 解析上传文件
    const result = await multer.resolveFormData<ParseFileBody>({
      request: req,
      maxFileSize: global.feConfigs.uploadFileMaxSize
    });
    filepaths.push(result.fileMetadata.path);

    // 2. API Key 鉴权
    const { teamId, tmbId } = await authApiKey({
      req,
      authApiKey: true
    });

    // 3. 频率限制
    await authFrequencyLimit({
      eventId: `${tmbId}-parse-file`,
      maxAmount: 100,
      expiredTime: addSeconds(new Date(), 60)
    });

    // 4. 读取文件
    const buffer = await fs.promises.readFile(result.fileMetadata.path);
    const filename = decodeURIComponent(result.fileMetadata.originalname);
    const extension = path.extname(filename).toLowerCase().replace('.', '');

    // 5. 解析文件
    const { rawText } = await readS3FileContentByBuffer({
      teamId,
      tmbId,
      extension,
      buffer,
      encoding: 'utf-8',
      customPdfParse: result.data.customPdfParse || false,
      getFormatText: result.data.getFormatText !== false,
      imageKeyOptions: {
        prefix: `temp/${teamId}/${getNanoid()}`,
        expiredTime: addDays(new Date(), 1)
      },
      filename
    });

    // 6. 提取图片 URL（从 markdown 中提取）
    const imageRegex = /!\[.*?\]\((https?:\/\/[^\)]+)\)/g;
    const images: Array<{ index: number; url: string; expiresAt: Date }> = [];
    let match;
    let index = 0;
    while ((match = imageRegex.exec(rawText)) !== null) {
      images.push({
        index: index++,
        url: match[1],
        expiresAt: addDays(new Date(), 1)
      });
    }

    // 7. 返回结果
    return {
      filename,
      extension,
      rawText,
      images
    };
  } finally {
    multer.clearDiskTempFiles(filepaths);
  }
}

export const config = {
  api: {
    bodyParser: false,
    responseLimit: '100mb'
  }
};

export default NextAPI(handler);
