import type {
  DitingModelConfigType,
  EvalModelConfigType
} from '@fastgpt/global/core/evaluation/metric/type';

export function toDitingModelConfig(
  config: EvalModelConfigType | undefined | null
): DitingModelConfigType | undefined {
  if (!config) {
    return undefined;
  }

  const { name, baseUrl, apiKey, timeout, parameters } = config;

  if (!name) {
    throw new Error('DiTing model name is required');
  }

  return {
    name,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
    ...(apiKey !== undefined ? { apiKey } : {}),
    ...(timeout !== undefined ? { timeout } : {}),
    ...(parameters ? { parameters } : {})
  };
}
