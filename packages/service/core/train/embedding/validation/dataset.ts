import { EmbeddingTrainErrEnum } from '@fastgpt/global/common/error/code/train';

/**
 * Validate that all given datasets have ready synthesis indexes for embedding training
 *
 * NOTE: synthesis 索引功能已移除，此验证函数保留但不再进行 synthesis 检查
 *
 * @param datasetIds - Dataset IDs to validate (must be non-empty)
 * @throws {EmbeddingTrainErrEnum.validationNoDatasetConfigured} If datasetIds is empty
 */
export async function validateDatasetSynthesisIndexes(datasetIds: string[]): Promise<void> {
  if (datasetIds.length === 0) {
    return Promise.reject(EmbeddingTrainErrEnum.embeddingValidationNoDatasetConfigured);
  }
}
