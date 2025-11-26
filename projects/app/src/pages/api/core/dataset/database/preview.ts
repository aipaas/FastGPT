import type { NextApiRequest } from 'next';
import { authDatasetCollection } from '@fastgpt/service/support/permission/dataset/auth';
import { NextAPI } from '@/service/middleware/entry';
import { ReadPermissionVal } from '@fastgpt/global/support/permission/constant';
import { CommonErrEnum } from '@fastgpt/global/common/error/code/common';
import { sqlQuery } from '@fastgpt/service/core/dataset/dative/client/req';
import type {
  PreviewDataResponse,
  SqlQueryRequest
} from '@fastgpt/global/core/dataset/database/api';
import { DatasetCollectionTypeEnum } from '@fastgpt/global/core/dataset/constants';

async function handler(req: NextApiRequest): Promise<PreviewDataResponse> {
  // Extract collectionId from query or body
  const collectionId = req.query.collectionId as string;

  if (!collectionId) {
    return Promise.reject(CommonErrEnum.missingParams);
  }

  // Authenticate collection access
  const { collection } = await authDatasetCollection({
    req,
    authToken: true,
    authApiKey: true,
    collectionId,
    per: ReadPermissionVal
  });

  // Validate collection type
  if (collection.type !== DatasetCollectionTypeEnum.file) {
    return Promise.reject(new Error('Invalid collection type, expected file type'));
  }

  // Build SQL query
  const filename = collection.name;
  const sql = `SELECT * FROM "${filename.split('.')[0]}" LIMIT 20`;

  // Call Dative SQL query interface
  const requestBody: SqlQueryRequest = {
    source_config: {
      type: 'duckdb',
      store: {
        type: 'mongo',
        bucket: 'dataset',
        kid: collection.datasetId
      }
    },
    sql
  };

  const { cols, data } = await sqlQuery(requestBody);

  return {
    cols,
    data
  };
}

export default NextAPI(handler);
