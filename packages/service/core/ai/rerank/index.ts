import { addLog } from '../../../common/system/log';
import { POST } from '../../../common/api/serverRequest';
import { getDefaultRerankModel } from '../model';
import { getAxiosConfig } from '../config';
import { type RerankModelItemType } from '@fastgpt/global/core/ai/model.d';
import { countPromptTokens } from '../../../common/string/tiktoken';
export const DEFAULT_RERANK_INSTRUCTION =
  'Given a customer service question, retrieve the relevant FAQ answer.';

export function formatRerankQuery(
  query: string,
  documents: string[],
  instruction?: string
): { query: string; documents: string[] } {
  if (!instruction) return { query, documents };
  const prefix =
    '<|im_start|>system\nJudge whether the Document meets the requirements based on the Query and the Instruct provided. Note that the answer can only be "yes" or "no".\n<|im_end|>\n<|im_start|>user\n';
  const suffix = '<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n';
  const formattedQuery = `${prefix}<Instruct>: ${instruction}\n<Query>: ${query}`;
  const formattedDocuments = documents.map((doc) => `<Document>: ${doc}${suffix}`);
  addLog.debug('formatRerankQuery result', {
    instruction,
    query: formattedQuery,
    documents: formattedDocuments
  });
  return { query: formattedQuery, documents: formattedDocuments };
}

type PostReRankResponse = {
  id: string;
  results: {
    index: number;
    relevance_score: number;
  }[];
  meta?: {
    tokens: {
      input_tokens: number;
      output_tokens: number;
    };
  };
};
type ReRankCallResult = {
  results: { id: string; score?: number }[];
  inputTokens: number;
};

export function reRankRecall({
  model = getDefaultRerankModel(),
  query,
  documents,
  headers
}: {
  model?: RerankModelItemType;
  query: string;
  documents: { id: string; text: string }[];
  headers?: Record<string, string>;
}): Promise<ReRankCallResult> {
  if (!model) {
    return Promise.reject('no rerank model');
  }
  if (documents.length === 0) {
    return Promise.resolve({
      results: [],
      inputTokens: 0
    });
  }

  const { baseUrl, authorization } = getAxiosConfig();

  let start = Date.now();
  const documentsTextArray = documents.map((doc) => doc.text);

  const isQwen = /qwen/i.test(model.model?.trim() ?? '');
  const instruction = isQwen
    ? ((global as any).systemEnv?.rerankInstruction as string) ?? DEFAULT_RERANK_INSTRUCTION
    : undefined;

  const { query: formattedQuery, documents: formattedDocuments } = formatRerankQuery(
    query,
    documentsTextArray,
    instruction
  );

  return POST<PostReRankResponse>(
    model.requestUrl ? model.requestUrl : `${baseUrl}/rerank`,
    {
      model: model.model,
      query: formattedQuery,
      documents: formattedDocuments
    },
    {
      headers: {
        Authorization: model.requestAuth ? `Bearer ${model.requestAuth}` : authorization,
        ...headers
      },
      timeout: 30000
    }
  )
    .then(async (data) => {
      addLog.info('ReRank finish:', { model: model.model, time: Date.now() - start });

      if (!data?.results || data?.results?.length === 0) {
        addLog.error('ReRank error, empty result', data);
      }

      return {
        results: data?.results?.map((item) => ({
          id: documents[item.index].id,
          score: item.relevance_score
        })),
        inputTokens:
          data?.meta?.tokens?.input_tokens ||
          (await countPromptTokens(documentsTextArray.join('\n') + query, ''))
      };
    })
    .catch((err) => {
      addLog.error('rerank error', { model: model.model, err });

      return Promise.reject(err);
    });
}
