import type { ApiRequestProps, ApiResponseType } from '@fastgpt/service/type/next';
import { NextAPI } from '@/service/middleware/entry';
import { MongoSystemModel } from '@fastgpt/service/core/ai/config/schema';
import { authSystemAdmin } from '@fastgpt/service/support/permission/user/auth';
import { addLog } from '@fastgpt/service/common/system/log';

async function handler(
  req: ApiRequestProps<any, any>,
  res: ApiResponseType<any>
): Promise<any> {
  await authSystemAdmin({ req });

  // 为现有自定义模型设置默认值：owner=null, isGlobal=true
  const result = await MongoSystemModel.updateMany(
    {
      $or: [{ owner: { $exists: false } }, { isGlobal: { $exists: false } }]
    },
    {
      $set: {
        owner: null,
        isGlobal: true
      }
    }
  );

  addLog.info(`Model owner/isGlobal migration completed, modified: ${result.modifiedCount}`);

  return {
    message: 'Migration completed',
    modifiedCount: result.modifiedCount
  };
}

export default NextAPI(handler);
