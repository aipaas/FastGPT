import * as detailApi from '@/pages/api/core/ai/model/detail';
import type { GetModelDetailResponse } from '@fastgpt/global/openapi/core/ai/model/api';
import { ModelTypeEnum } from '@fastgpt/global/core/ai/constants';
import type { LLMModelItemType } from '@fastgpt/global/core/ai/model.schema';
import { getFakeUsers } from '@test/datas/users';
import { Call } from '@test/utils/request';
import { describe, expect, it, onTestFinished } from 'vitest';

const REQUEST_URL = 'https://upstream.example.com/v1/chat/completions';
const REQUEST_AUTH = 'sk-secret-of-creator';

const createSharedModel = ({
  id,
  tmbId,
  teamId
}: {
  id: string;
  tmbId: string;
  teamId: string;
}): LLMModelItemType => ({
  id,
  type: ModelTypeEnum.llm,
  model: 'deepseek-v3',
  name: 'deepseek-v3',
  avatar: 'deepseek-v3',
  provider: 'OpenAI',
  isActive: true,
  isCustom: true,
  isShared: true,
  tmbId,
  teamId,
  requestUrl: REQUEST_URL,
  requestAuth: REQUEST_AUTH,
  functionCall: false,
  toolChoice: false,
  maxContext: 4096,
  maxResponse: 4096,
  quoteMaxToken: 2048
});

/** 把自定义模型挂到全局模型表，并在用例结束后还原，避免污染同 worker 内的其他测试文件 */
const installModel = (model: LLMModelItemType) => {
  const snapshot = {
    systemModelList: global.systemModelList,
    systemActiveModelList: global.systemActiveModelList,
    systemModelIdMap: global.systemModelIdMap,
    llmModelIdMap: global.llmModelIdMap
  };

  global.systemModelList = [...snapshot.systemModelList, model];
  global.systemActiveModelList = [...snapshot.systemActiveModelList, model];
  global.systemModelIdMap = new Map(snapshot.systemModelIdMap).set(model.id, model);
  global.llmModelIdMap = new Map(snapshot.llmModelIdMap).set(model.id, model);

  onTestFinished(() => {
    global.systemModelList = snapshot.systemModelList;
    global.systemActiveModelList = snapshot.systemActiveModelList;
    global.systemModelIdMap = snapshot.systemModelIdMap;
    global.llmModelIdMap = snapshot.llmModelIdMap;
  });
};

describe('get model detail api', () => {
  it('should not expose upstream credential when reading others shared model', async () => {
    const users = await getFakeUsers(2);
    const [userA, userB] = users.members;
    const modelId = '000000000000000000000101';

    installModel(
      createSharedModel({
        id: modelId,
        tmbId: String(userA.tmbId),
        teamId: String(userA.teamId)
      })
    );

    const res = await Call<{}, { id: string }, GetModelDetailResponse>(detailApi.default, {
      auth: userB,
      query: { id: modelId }
    });

    expect(res.code).toBe(200);
    expect(res.data.id).toBe(modelId);
    expect(res.data.isShared).toBe(true);
    expect(res.data.requestUrl).toBeUndefined();
    expect(res.data.requestAuth).toBeUndefined();
  });

  it('should keep upstream credential for the model owner', async () => {
    const users = await getFakeUsers(1);
    const [userA] = users.members;
    const modelId = '000000000000000000000102';

    installModel(
      createSharedModel({
        id: modelId,
        tmbId: String(userA.tmbId),
        teamId: String(userA.teamId)
      })
    );

    const res = await Call<{}, { id: string }, GetModelDetailResponse>(detailApi.default, {
      auth: userA,
      query: { id: modelId }
    });

    expect(res.code).toBe(200);
    expect(res.data.requestUrl).toBe(REQUEST_URL);
    expect(res.data.requestAuth).toBe(REQUEST_AUTH);
  });
});
