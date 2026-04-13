import { type EmbeddingModelItemType } from '@fastgpt/global/core/ai/model.d';
import { getAIApi } from '../config';
import { countPromptTokens } from '../../../common/string/tiktoken/index';
import { EmbeddingTypeEnm } from '@fastgpt/global/core/ai/constants';
import { addLog } from '../../../common/system/log';
import { retryFn } from '@fastgpt/global/common/system/utils';

type GetVectorProps = {
  model: EmbeddingModelItemType;
  input: string[] | string;
  type?: `${EmbeddingTypeEnm}`;
  headers?: Record<string, string>;
};

// text to vector
export async function getVectorsByText({ model, input, type, headers }: GetVectorProps) {
  if (!input) {
    return Promise.reject({
      code: 500,
      message: 'input is empty'
    });
  }

  // 在 OpenAI SDK 解析响应前拦截，归一化非标准错误格式。
  // 背景：SDK 对非 2xx 响应只提取 body.error 字段，其余字段（如 vllm 的平铺格式 body.message、
  //       Python FastAPI 的 body.detail）会被丢弃，导致 catch 块里拿不到真实错误原因。
  // 支持格式：
  //   标准 OpenAI:  { error: { message, type, code } }
  //   vllm 平铺:    { object: "error", message, type, param, code }
  //   Python/FastAPI:{ detail: "ValueError: ..." }
  //   One-API 代理: { error: { message: "bad response status code 400" } }
  const normalizedFetch: (url: RequestInfo | URL, init?: RequestInit) => Promise<Response> = async (
    url,
    init
  ) => {
    const response = await globalThis.fetch(url as RequestInfo, init);
    if (!response.ok) {
      const cloned = response.clone();
      const rawBody = await cloned.text().catch(() => '');

      let parsedBody: any;
      try {
        parsedBody = JSON.parse(rawBody);
      } catch {
        parsedBody = null;
      }

      // 归一化非标准格式：vllm 平铺（body.message）/ FastAPI（body.detail）
      // 转换为 OpenAI 标准格式 { error: { message } }，使 SDK 能正确解析
      if (parsedBody && typeof parsedBody === 'object' && !parsedBody.error) {
        const realMessage = parsedBody.message || parsedBody.detail;
        if (realMessage) {
          const normalizedBody = JSON.stringify({
            error: {
              message: typeof realMessage === 'string' ? realMessage : JSON.stringify(realMessage),
              type: parsedBody.type || 'api_error',
              code: parsedBody.code ?? response.status
            }
          });
          return new Response(normalizedBody, {
            status: response.status,
            statusText: response.statusText,
            headers: response.headers
          });
        }
      }
    }
    return response;
  };

  const ai = getAIApi({ fetch: normalizedFetch });

  const formatInput = Array.isArray(input) ? input : [input];

  let chunkSize = Number(model.batchSize || 1);
  chunkSize = isNaN(chunkSize) ? 1 : chunkSize;

  const chunks = [];
  for (let i = 0; i < formatInput.length; i += chunkSize) {
    chunks.push(formatInput.slice(i, i + chunkSize));
  }

  try {
    // Process chunks sequentially
    let totalTokens = 0;
    const allVectors: number[][] = [];

    for (const chunk of chunks) {
      // input text to vector
      const result = await retryFn(() =>
        ai.embeddings
          .create(
            {
              ...model.defaultConfig,
              ...(type === EmbeddingTypeEnm.db && model.dbConfig),
              ...(type === EmbeddingTypeEnm.query && model.queryConfig),
              model: model.model,
              input: chunk
            },
            model.requestUrl
              ? {
                  path: model.requestUrl,
                  headers: {
                    ...(model.requestAuth ? { Authorization: `Bearer ${model.requestAuth}` } : {}),
                    ...headers
                  }
                }
              : { headers }
          )
          .then(async (res) => {
            if (!res.data) {
              addLog.error('[Embedding Error] not responding', {
                message: '',
                data: {
                  response: res,
                  model: model.model,
                  inputLength: chunk.length
                }
              });
              return Promise.reject('Embedding API is not responding');
            }
            if (!res?.data?.[0]?.embedding) {
              // @ts-ignore
              const msg = res.data?.err?.message || '';
              addLog.error('[Embedding Error]', {
                message: msg,
                data: {
                  response: res,
                  model: model.model,
                  inputLength: chunk.length
                }
              });
              return Promise.reject('Embedding API is not responding');
            }

            const [tokens, vectors] = await Promise.all([
              (async () => {
                if (res.usage) return res.usage.total_tokens;

                const tokens = await Promise.all(chunk.map((item) => countPromptTokens(item)));
                return tokens.reduce((sum, item) => sum + item, 0);
              })(),
              Promise.all(
                res.data.map((item) => formatVectors(item.embedding, model.normalization))
              )
            ]);

            return {
              tokens,
              vectors
            };
          })
      );

      totalTokens += result.tokens;
      allVectors.push(...result.vectors);
    }

    return {
      tokens: totalTokens,
      vectors: allVectors
    };
  } catch (error: any) {
    addLog.error(`[Embedding Error]`, error);
    return Promise.reject(error);
  }
}

export function formatVectors(vector: number[], normalization = false) {
  // normalization processing
  function normalizationVector(vector: number[]) {
    // Calculate the Euclidean norm (L2 norm)
    const norm = Math.sqrt(vector.reduce((sum, val) => sum + val * val, 0));
    if (norm === 0) {
      return vector;
    }
    // Normalize the vector by dividing each component by the norm
    return vector.map((val) => val / norm);
  }

  // 超过上限，截断，并强制归一化
  if (vector.length > 1536) {
    console.log(
      `The current vector dimension is ${vector.length}, and the vector dimension cannot exceed 1536. The first 1536 dimensions are automatically captured`
    );
    return normalizationVector(vector.slice(0, 1536));
  } else if (vector.length < 1536) {
    const vectorLen = vector.length;

    const zeroVector = new Array(1536 - vectorLen).fill(0);

    vector = vector.concat(zeroVector);
  }

  if (normalization) {
    return normalizationVector(vector);
  }

  return vector;
}
