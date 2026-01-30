import type { RerankEvalResult } from '@fastgpt/global/core/train/rerank/type';
import { MongoRerankTrainTask } from '../schema';
import { RerankTrainTaskStatusEnum } from '@fastgpt/global/core/train/rerank/constants';
import { addLog } from '../../../../../common/system/log';

export interface BestModelInfo {
  taskId: string;
  tunedModelConfigId: string;
  evalResult: RerankEvalResult;
  versionId: string;
  sftTaskId?: string;
}

/**
 * Find the best tuned model for a given app
 * Searches through all completed training tasks and finds the one with best evaluation metrics
 *
 * Best model definition: highest overall_mrr, with overall_precision as tiebreaker
 * Comparison strategy: prioritize overall_mrr, compare overall_precision when equal
 *
 * @param appId - Application ID
 * @param excludeTaskId - Task ID to exclude from search (usually current task)
 * @returns Best model info or null if no completed tasks found
 */
export async function findBestTunedModelForApp(
  appId: string,
  excludeTaskId?: string
): Promise<BestModelInfo | null> {
  // Query all completed training tasks for this app
  const query: Record<string, unknown> = {
    appId,
    status: RerankTrainTaskStatusEnum.completed,
    'result.tunedModelConfigId': { $exists: true, $ne: '' },
    'result.tunedModelEvalResult.detailed_results': { $exists: true }
  };

  if (excludeTaskId) {
    query._id = { $ne: excludeTaskId };
  }

  const completedTasks = await MongoRerankTrainTask.find(query, {
    _id: 1,
    'result.tunedModelConfigId': 1,
    'result.tunedModelEvalResult': 1,
    'result.versionId': 1,
    'checkpoint.data.finetuning.sftTaskId': 1
  }).lean();

  if (completedTasks.length === 0) {
    addLog.info('No completed training tasks found for app', { appId, excludeTaskId });
    return null;
  }

  // Find the best model
  let bestTask = completedTasks[0];
  let bestMRR = bestTask.result?.tunedModelEvalResult?.detailed_results?.overall_mrr ?? -1;
  let bestPrecision =
    bestTask.result?.tunedModelEvalResult?.detailed_results?.overall_precision ?? -1;

  for (const task of completedTasks.slice(1)) {
    const mrr = task.result?.tunedModelEvalResult?.detailed_results?.overall_mrr ?? -1;
    const precision = task.result?.tunedModelEvalResult?.detailed_results?.overall_precision ?? -1;

    // Prioritize MRR, compare Precision when equal
    if (mrr > bestMRR || (mrr === bestMRR && precision > bestPrecision)) {
      bestTask = task;
      bestMRR = mrr;
      bestPrecision = precision;
    }
  }

  addLog.info('Found best tuned model for app', {
    appId,
    bestTaskId: String(bestTask._id),
    bestMRR,
    bestPrecision,
    totalCompletedTasks: completedTasks.length
  });

  return {
    taskId: String(bestTask._id),
    tunedModelConfigId: bestTask.result!.tunedModelConfigId,
    evalResult: bestTask.result!.tunedModelEvalResult,
    versionId: bestTask.result!.versionId,
    sftTaskId: bestTask.checkpoint?.data?.finetuning?.sftTaskId
  };
}

/**
 * Compare if current model is better than or equal to historical best model
 *
 * When current model is better or equal, it should become the new best,
 * and the old best model should be deleted to ensure only one tuned model per app.
 *
 * @param currentEvalResult - Current model evaluation result
 * @param bestEvalResult - Historical best model evaluation result
 * @returns true if current model is better or equal (current model should be kept, old best should be deleted)
 */
export function isCurrentModelBetterOrEqual(
  currentEvalResult: RerankEvalResult,
  bestEvalResult: RerankEvalResult
): boolean {
  const currentMRR = currentEvalResult.detailed_results?.overall_mrr ?? -1;
  const currentPrecision = currentEvalResult.detailed_results?.overall_precision ?? -1;
  const bestMRR = bestEvalResult.detailed_results?.overall_mrr ?? -1;
  const bestPrecision = bestEvalResult.detailed_results?.overall_precision ?? -1;

  // Current is better or equal: higher MRR, or same MRR with higher/equal Precision
  return currentMRR > bestMRR || (currentMRR === bestMRR && currentPrecision >= bestPrecision);
}
