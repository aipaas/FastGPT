import { type EmbeddingModelItemType } from '@fastgpt/global/core/ai/model.schema';
import { getAIApi } from '../config';
import { countPromptTokens, truncateTextByTokens } from '../../../common/string/tiktoken/index';
import { EmbeddingTypeEnm } from '@fastgpt/global/core/ai/constants';
import { retryFn } from '@fastgpt/global/common/system/utils';
import { getLogger, LogCategories } from '../../../common/logger';

const logger = getLogger(LogCategories.MODULE.AI.EMBEDDING);

export function formatEmbeddingQuery(queries: string[], instruction?: string): string[] {
  if (!instruction) return queries;
  const formatted = queries.map((query) => `Instruct: ${instruction}\nQuery: ${query}`);
  logger.debug('formatEmbeddingQuery result', { instruction, formatted });
  return formatted;
}

type GetVectorProps = {
  model: EmbeddingModelItemType;
  input: string[] | string;
  type?: `${EmbeddingTypeEnm}`;
  headers?: Record<string, string>;
  useInstruction?: boolean;
};

// text to vector
export async function getVectorsByText({
  model,
  input,
  type,
  headers,
  useInstruction = true
}: GetVectorProps) {
  if (!input) {
    return Promise.reject({
      code: 500,
      message: 'input is empty'
    });
  }
  // 30-second timeout prevents workers from hanging indefinitely
  // when the embedding API is overloaded by concurrent requests.
  const embeddingTimeout = model.dbConfig?.timeout || model.defaultConfig?.timeout || 30000;
  const ai = getAIApi({ timeout: embeddingTimeout });

  const formatInput = Array.isArray(input) ? input : [input];

  // Truncate texts that exceed the model's maxToken limit to avoid API errors
  const rawMaxToken = model.maxToken || 8192;
  // Reserve tokens for instruction prefix added by formatEmbeddingQuery (query mode only)
  const instructionPrefix =
    type === EmbeddingTypeEnm.query && useInstruction && model.instruction
      ? `Instruct: ${model.instruction}\nQuery: `
      : '';
  const prefixTokens = instructionPrefix
    ? await countPromptTokens(instructionPrefix).catch(() => 0)
    : 0;
  const maxToken = Math.max(rawMaxToken - prefixTokens, Math.floor(rawMaxToken * 0.5));
  for (let i = 0; i < formatInput.length; i++) {
    const text = formatInput[i];
    if (!text) continue;
    try {
      const tokens = await countPromptTokens(text);
      if (tokens > maxToken) {
        logger.warn('Truncating text for embedding: exceeds model maxToken', {
          model: model.model,
          maxToken,
          originalTokens: tokens,
          originalChars: text.length
        });
        formatInput[i] = truncateTextByTokens(text, maxToken);
      }
    } catch (error) {
      // If token counting fails, fall through and let the API handle it
      logger.warn('Token count failed, skipping pre-flight check', { error, model: model.model });
    }
  }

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

    // Check if an embedding API error is a context-length exceeded error.
    // Covers OpenAI, Azure OpenAI, Ollama, DashScope, and other providers.
    const isContextLengthError = (msg?: string) =>
      !!msg &&
      (/maximum\s+context\s+length/i.test(msg) ||
        /exceed.*token\s+limit/i.test(msg) ||
        /context\s+(length|limit)/i.test(msg) ||
        /request\s+length\s+exceeded/i.test(msg) ||
        /max\s+(token|context|input)/i.test(msg));

    const makeEmbeddingRequest = (inputTexts: string[]) =>
      ai.embeddings
        .create(
          {
            model: model.model,
            input:
              type === EmbeddingTypeEnm.query && useInstruction
                ? formatEmbeddingQuery(inputTexts, model.instruction)
                : inputTexts,
            encoding_format: 'float',
            ...model.defaultConfig,
            ...(type === EmbeddingTypeEnm.db && model.dbConfig),
            ...(type === EmbeddingTypeEnm.query && model.queryConfig)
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
            logger.error('Embedding API returned empty data', {
              model: model.model,
              inputLength: inputTexts.length,
              response: res
            });
            return Promise.reject('Embedding API is not responding');
          }
          if (!res?.data?.[0]?.embedding) {
            // @ts-ignore
            const msg = res.data?.err?.message || '';
            logger.error('Embedding API returned invalid embedding', {
              model: model.model,
              inputLength: inputTexts.length,
              response: res,
              apiMessage: msg
            });
            return Promise.reject('Embedding API is not responding');
          }

          const [tokens, vectors] = await Promise.all([
            (async () => {
              if (res.usage) return res.usage.total_tokens;

              const tokens = await Promise.all(inputTexts.map((item) => countPromptTokens(item)));
              return tokens.reduce((sum, item) => sum + item, 0);
            })(),
            Promise.all(res.data.map((item) => formatVectors(item.embedding, model.normalization)))
          ]);

          return {
            tokens,
            vectors
          };
        });

    for (const chunk of chunks) {
      // input text to vector
      let truncationMultiplier = 1;
      let lastError: any;
      let result: { tokens: number; vectors: number[][] } | null = null;

      // Retry with progressively more aggressive truncation when the API reports a
      // context-length error. Uses a while loop to keep retryFn focused on transient
      // failures (network, timeout) rather than mixing in truncation retries.
      while (truncationMultiplier > 0.4) {
        try {
          result = await retryFn(() => makeEmbeddingRequest(chunk));
          break; // success
        } catch (error: any) {
          lastError = error;
          if (!isContextLengthError(error?.message)) throw error;

          truncationMultiplier -= 0.2;
          const match = error.message.match(/maximum context length is (\d+) tokens/);
          const actualLimit = match ? parseInt(match[1]) : model.maxToken || 8192;
          const safeLimit = Math.floor(actualLimit * truncationMultiplier);
          logger.warn('Embedding exceeds API max context, retrying with aggressive truncation', {
            model: model.model,
            configuredMaxToken: model.maxToken,
            actualApiLimit: actualLimit,
            safeLimit,
            multiplier: truncationMultiplier
          });
          for (let i = 0; i < chunk.length; i++) {
            chunk[i] = truncateTextByTokens(chunk[i], safeLimit);
          }
        }
      }

      if (!result) throw lastError;

      totalTokens += result.tokens;
      allVectors.push(...result.vectors);
    }

    return {
      tokens: totalTokens,
      vectors: allVectors
    };
  } catch (error) {
    logger.error('Embedding request failed', {
      model: model.model,
      inputLengths: formatInput.map((item) => item.length),
      error
    });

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
    logger.warn('Embedding vector dimension exceeded, truncating to 1536', {
      vectorLength: vector.length,
      limit: 1536
    });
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
