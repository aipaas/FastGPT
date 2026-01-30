import type { Processor } from 'bullmq';
import type { RerankTrainTaskJobData } from './mq';
import { MongoRerankTrainTask } from './schema';
import {
  getRerankTrainTask,
  updateTaskStatus,
  updateCheckpointStage,
  updateCheckpointData
} from './controller';
import {
  RerankTrainTaskStatusEnum,
  RerankTaskCheckpointStageEnum
} from '@fastgpt/global/core/train/rerank/constants';
import { addLog } from '../../../../common/system/log';
import type { RerankEvalResult } from '@fastgpt/global/core/train/rerank/type';

import { runPrepareStage } from './stages/prepare';
import { runFinetuneStage } from './stages/finetune';
import { runRegisterStage } from './stages/register';
import { runApplyingStage } from './stages/apply';
import {
  runGenerateEvalDataset,
  runEvaluateBaseModel,
  runEvaluateTunedModel
} from './stages/evaluate';
import {
  RerankTrainErrEnum,
  RerankTrainSuggestionEnum
} from '@fastgpt/global/common/error/code/train';
import { createEnhancedError } from '../utils';
import { deleteRerankModelConfig } from '../model/controller';
import { findBestTunedModelForApp, isCurrentModelBetterOrEqual } from './helpers/bestModel';
import { TrainTaskUnrecoverableError } from './errors';
import { MongoAppVersion } from '../../../../core/app/version/schema';
import { MongoApp } from '../../../../core/app/schema';

/**
 * Handle inferior model cleanup and ensure only one tuned model per app
 *
 * Compares current model with historical best model and ensures only the best model is kept:
 *
 * Case 1: Current model is better or equal to historical best:
 *   - Delete the old historical best model (AI Proxy channel + model config + SFT Bridge)
 *   - Delete the old historical best version
 *   - Keep current model as the new best
 *
 * Case 2: Current model is inferior to historical best:
 *   - Delete current model (AI Proxy channel + model config + SFT Bridge)
 *   - Delete current version
 *   - Rollback app to the historical best model's version
 *
 * @param taskId - Current training task ID
 * @param appId - Application ID
 * @param currentTunedModelConfigId - Current tuned model config ID
 * @param currentEvalResult - Current model evaluation result
 * @param currentVersionId - Current app version ID created by this task
 * @param currentSftTaskId - Current SFT task ID for cleanup
 * @returns isCurrentBest - Whether current model is the best (determines if original deletion logic should run)
 */
export async function handleInferiorModelCleanup(
  taskId: string,
  appId: string,
  currentTunedModelConfigId: string,
  currentEvalResult: RerankEvalResult,
  currentVersionId: string,
  currentSftTaskId?: string
): Promise<{ isCurrentBest: boolean; bestModelTaskId?: string }> {
  // 1. Find historical best model (excluding current task)
  const bestModel = await findBestTunedModelForApp(appId, taskId);

  // If no historical best model exists, current model is automatically the best
  if (!bestModel) {
    addLog.info('No historical best model found, current model is the best', {
      taskId,
      currentTunedModelConfigId
    });
    return { isCurrentBest: true };
  }

  // 2. Compare current model with historical best
  const isCurrentBest = isCurrentModelBetterOrEqual(currentEvalResult, bestModel.evalResult);

  if (isCurrentBest) {
    addLog.info('Current model is better or equal to historical best, will delete old best model', {
      taskId,
      currentTunedModelConfigId,
      previousBestModelConfigId: bestModel.tunedModelConfigId,
      previousBestTaskId: bestModel.taskId,
      currentMRR: currentEvalResult.detailed_results?.overall_mrr,
      bestMRR: bestModel.evalResult.detailed_results?.overall_mrr,
      currentPrecision: currentEvalResult.detailed_results?.overall_precision,
      bestPrecision: bestModel.evalResult.detailed_results?.overall_precision
    });

    // Delete the old historical best model to ensure only one tuned model exists per app
    try {
      // Delete old best model
      await deleteRerankModelConfig(bestModel.tunedModelConfigId, bestModel.sftTaskId);
      addLog.info('Deleted old historical best model', {
        taskId,
        deletedModelConfigId: bestModel.tunedModelConfigId,
        deletedTaskId: bestModel.taskId
      });

      // Mark historical best model as deleted in its task checkpoint
      await MongoRerankTrainTask.updateOne(
        { _id: bestModel.taskId },
        {
          'checkpoint.data.registering.modelDeleted': true,
          'checkpoint.data.registering.deletedBy': 'handleInferiorModelCleanup',
          'checkpoint.data.registering.deletedAt': new Date(),
          'checkpoint.data.registering.deletedReason': 'superseded_by_better_model',
          'checkpoint.data.registering.supersededByTaskId': taskId
        }
      );

      // Delete old best version
      await MongoAppVersion.deleteOne({ _id: bestModel.versionId });
      addLog.info('Deleted old historical best model version', {
        taskId,
        deletedVersionId: bestModel.versionId
      });
    } catch (error) {
      addLog.warn('Failed to delete old historical best model, continuing', {
        taskId,
        previousBestModelConfigId: bestModel.tunedModelConfigId,
        error: error instanceof Error ? error.message : String(error)
      });
    }

    return { isCurrentBest: true, bestModelTaskId: bestModel.taskId };
  }

  // 3. Current model is inferior to historical best, execute cleanup and rollback
  addLog.info('Current model is inferior to historical best, cleaning up', {
    taskId,
    currentTunedModelConfigId,
    bestModelTaskId: bestModel.taskId,
    currentMRR: currentEvalResult.detailed_results?.overall_mrr,
    bestMRR: bestModel.evalResult.detailed_results?.overall_mrr,
    currentPrecision: currentEvalResult.detailed_results?.overall_precision,
    bestPrecision: bestModel.evalResult.detailed_results?.overall_precision
  });

  try {
    // 3.1 Delete current inferior model
    await deleteRerankModelConfig(currentTunedModelConfigId, currentSftTaskId);
    addLog.info('Deleted inferior tuned model', { taskId, currentTunedModelConfigId });

    // Mark current model as deleted in checkpoint
    await MongoRerankTrainTask.updateOne(
      { _id: taskId },
      {
        'checkpoint.data.registering.modelDeleted': true,
        'checkpoint.data.registering.deletedBy': 'handleInferiorModelCleanup',
        'checkpoint.data.registering.deletedAt': new Date(),
        'checkpoint.data.registering.deletedReason': 'inferior_to_best_model'
      }
    );

    // 3.2 Delete current version
    await MongoAppVersion.deleteOne({ _id: currentVersionId });
    addLog.info('Deleted inferior model version', { taskId, currentVersionId });

    // 3.3 Rollback app to historical best model's version
    const bestVersion = await MongoAppVersion.findById(bestModel.versionId).lean();
    if (bestVersion) {
      await MongoApp.findByIdAndUpdate(appId, {
        modules: bestVersion.nodes || [],
        edges: bestVersion.edges || [],
        chatConfig: bestVersion.chatConfig || {},
        'pluginData.nodeVersion': String(bestVersion._id),
        updateTime: new Date()
      });
      addLog.info('Rolled back app to best model version', {
        taskId,
        bestVersionId: bestModel.versionId,
        bestModelTaskId: bestModel.taskId
      });
    } else {
      addLog.warn('Best model version not found, skipping rollback', {
        taskId,
        bestVersionId: bestModel.versionId
      });
    }
  } catch (error) {
    addLog.warn('Failed to cleanup inferior model, continuing', {
      taskId,
      error: error instanceof Error ? error.message : String(error)
    });
  }

  return { isCurrentBest: false, bestModelTaskId: bestModel.taskId };
}

/**
 * Rerank training task processor
 *
 * Executes complete rerank model training pipeline:
 * 1. Preparing - Data preparation (includes waiting for trainset to be ready)
 * 2. Finetuning - Model finetuning
 * 3. Registering - Model registration
 * 4. Evaluating - Performance evaluation
 * 5. Applying - Apply trained model to app workflow
 */
export const rerankTrainTaskProcessor: Processor<RerankTrainTaskJobData> = async (job) => {
  const { taskId } = job.data;

  const task = await getRerankTrainTask(taskId);
  if (!task) {
    const enhancedError = createEnhancedError(
      null,
      RerankTrainErrEnum.processorTaskNotFound,
      RerankTrainSuggestionEnum.processorTaskNotFound
    );
    throw new TrainTaskUnrecoverableError(enhancedError);
  }

  const currentStage = task.checkpoint.stage;

  addLog.info('Task execution started', {
    taskId,
    attemptsMade: job.attemptsMade,
    checkpointStage: task.checkpoint.stage,
    currentStage,
    totalAttempts: job.opts.attempts
  });

  try {
    if (task.status === RerankTrainTaskStatusEnum.pending) {
      await updateTaskStatus(taskId, RerankTrainTaskStatusEnum.running);
    }

    if (shouldRunStage(currentStage, RerankTaskCheckpointStageEnum.preparing)) {
      const prepareResult = await runPrepareStage(task);
      await updateCheckpointData(taskId, 'preparing', {
        trainDatasetId: prepareResult.trainDatasetId,
        trainDatasetFilePath: prepareResult.trainDatasetFilePath
      });
      await updateCheckpointStage(taskId, RerankTaskCheckpointStageEnum.preparing);
    }

    if (shouldRunStage(currentStage, RerankTaskCheckpointStageEnum.finetuning)) {
      const taskAfterPrepare = await getRerankTrainTask(taskId);
      if (!taskAfterPrepare) {
        const enhancedError = createEnhancedError(
          RerankTaskCheckpointStageEnum.finetuning,
          RerankTrainErrEnum.processorTaskLostAfterPrepare,
          RerankTrainSuggestionEnum.processorTaskLostAfterPrepare
        );
        throw new TrainTaskUnrecoverableError(enhancedError);
      }

      const finetuneResult = await runFinetuneStage(taskAfterPrepare);
      await updateCheckpointData(taskId, 'finetuning', {
        sftTaskId: finetuneResult.sftTaskId,
        tunedModelEndpoint: finetuneResult.tunedModelEndpoint
      });
      await updateCheckpointStage(taskId, RerankTaskCheckpointStageEnum.finetuning);
    }

    if (shouldRunStage(currentStage, RerankTaskCheckpointStageEnum.registering)) {
      const taskAfterFinetune = await getRerankTrainTask(taskId);
      if (!taskAfterFinetune) {
        const enhancedError = createEnhancedError(
          RerankTaskCheckpointStageEnum.registering,
          RerankTrainErrEnum.processorTaskLostAfterFinetune,
          RerankTrainSuggestionEnum.processorTaskLostAfterFinetune
        );
        throw new TrainTaskUnrecoverableError(enhancedError);
      }

      const registerResult = await runRegisterStage(taskAfterFinetune);
      await updateCheckpointData(taskId, 'registering', {
        tunedModelConfigId: registerResult.tunedModelConfigId
      });
      await updateCheckpointStage(taskId, RerankTaskCheckpointStageEnum.registering);
    }

    if (shouldRunStage(currentStage, RerankTaskCheckpointStageEnum.evaluating)) {
      const updatedTask = await getRerankTrainTask(taskId);
      if (!updatedTask) {
        const enhancedError = createEnhancedError(
          RerankTaskCheckpointStageEnum.evaluating,
          RerankTrainErrEnum.processorTaskLostAfterRegister,
          RerankTrainSuggestionEnum.processorTaskLostAfterRegister
        );
        throw new TrainTaskUnrecoverableError(enhancedError);
      }

      const checkpointData = updatedTask.checkpoint.data || {};
      const evaluatingData = checkpointData.evaluating || {};

      if (!checkpointData.registering?.tunedModelConfigId) {
        const enhancedError = createEnhancedError(
          RerankTaskCheckpointStageEnum.evaluating,
          RerankTrainErrEnum.processorModelConfigNotInCheckpoint,
          RerankTrainSuggestionEnum.processorModelConfigNotInCheckpoint
        );
        throw new TrainTaskUnrecoverableError(enhancedError);
      }

      if (!evaluatingData.evalDatasetId) {
        const evalDatasetId = await runGenerateEvalDataset(updatedTask);
        await updateCheckpointData(taskId, 'evaluating', { evalDatasetId: evalDatasetId }, true);
      }

      const taskAfterEvalDataset = await getRerankTrainTask(taskId);
      if (!taskAfterEvalDataset) {
        const enhancedError = createEnhancedError(
          RerankTaskCheckpointStageEnum.evaluating,
          RerankTrainErrEnum.processorTaskLostAfterEvalGen,
          RerankTrainSuggestionEnum.processorTaskLostAfterEvalGen
        );
        throw new TrainTaskUnrecoverableError(enhancedError);
      }
      const evalData = taskAfterEvalDataset.checkpoint.data?.evaluating || {};

      if (!evalData.baseModelEvalResult) {
        const baseModelEvalResult = await runEvaluateBaseModel(
          taskId,
          evalData.evalDatasetId!,
          taskAfterEvalDataset.baseModelConfigId
        );
        await updateCheckpointData(taskId, 'evaluating', { baseModelEvalResult }, true);
      }

      if (!evalData.tunedModelEvalResult) {
        const taskCheckpointData = taskAfterEvalDataset.checkpoint.data || {};
        const tunedModelEvalResult = await runEvaluateTunedModel(
          taskId,
          evalData.evalDatasetId!,
          taskCheckpointData.registering?.tunedModelConfigId!
        );
        await updateCheckpointData(taskId, 'evaluating', { tunedModelEvalResult }, true);
      }

      await updateCheckpointStage(taskId, RerankTaskCheckpointStageEnum.evaluating);
    }

    if (shouldRunStage(currentStage, RerankTaskCheckpointStageEnum.applying)) {
      const updatedTask = await getRerankTrainTask(taskId);
      if (!updatedTask) {
        const enhancedError = createEnhancedError(
          RerankTaskCheckpointStageEnum.applying,
          RerankTrainErrEnum.processorTaskLostAfterEval,
          RerankTrainSuggestionEnum.processorTaskLostAfterEval
        );
        throw new TrainTaskUnrecoverableError(enhancedError);
      }

      const applyResult = await runApplyingStage(updatedTask);
      await updateCheckpointData(taskId, 'applying', {
        versionId: applyResult.versionId,
        versionName: applyResult.versionName,
        previousModelConfigId: applyResult.previousModelConfigId,
        previousTaskId: applyResult.previousTaskId,
        updatedNodesCount: applyResult.updatedNodesCount
      });
      await updateCheckpointStage(taskId, RerankTaskCheckpointStageEnum.applying);
    }

    const finalTask = await getRerankTrainTask(taskId);
    if (!finalTask) {
      const enhancedError = createEnhancedError(
        null,
        RerankTrainErrEnum.processorTaskLostAfterApply,
        RerankTrainSuggestionEnum.processorTaskLostAfterApply
      );
      throw new TrainTaskUnrecoverableError(enhancedError);
    }
    const finalCheckpoint = finalTask.checkpoint.data || {};
    await MongoRerankTrainTask.updateOne(
      { _id: taskId },
      {
        result: {
          trainDatasetId: finalCheckpoint.preparing?.trainDatasetId || '',
          trainDatasetFilePath: finalCheckpoint.preparing?.trainDatasetFilePath || '',
          tunedModelConfigId: finalCheckpoint.registering?.tunedModelConfigId || '',
          evalDatasetId: finalCheckpoint.evaluating?.evalDatasetId!,
          baseModelEvalResult: finalCheckpoint.evaluating?.baseModelEvalResult!,
          tunedModelEvalResult: finalCheckpoint.evaluating?.tunedModelEvalResult!,
          versionId: finalCheckpoint.applying?.versionId || '',
          versionName: finalCheckpoint.applying?.versionName || '',
          previousModelConfigId: finalCheckpoint.applying?.previousModelConfigId || '',
          previousTaskId: finalCheckpoint.applying?.previousTaskId || '',
          updatedNodesCount: finalCheckpoint.applying?.updatedNodesCount || 0
        }
      }
    );

    await updateTaskStatus(taskId, RerankTrainTaskStatusEnum.completed);

    // Ensure only one tuned model per app:
    // - If current model is best: delete the old historical best model
    // - If current model is inferior: delete current model and rollback to best version
    await handleInferiorModelCleanup(
      taskId,
      String(finalTask.appId),
      finalCheckpoint.registering?.tunedModelConfigId!,
      finalCheckpoint.evaluating?.tunedModelEvalResult!,
      finalCheckpoint.applying?.versionId!,
      finalCheckpoint.finetuning?.sftTaskId
    );

    addLog.info('Rerank train task completed', { taskId });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    const isUnrecoverable = error instanceof TrainTaskUnrecoverableError;

    addLog.error('Rerank train task failed', {
      taskId,
      error: errorMessage,
      isUnrecoverable,
      errorType: error instanceof Error ? error.constructor.name : 'Unknown'
    });

    throw error;
  }
};

/**
 * Determine whether to run a stage (skip completed stages, run remaining stages)
 */
function shouldRunStage(
  currentStage: `${RerankTaskCheckpointStageEnum}` | null,
  targetStage: `${RerankTaskCheckpointStageEnum}`
): boolean {
  if (currentStage === null) return true;

  const stageOrder: RerankTaskCheckpointStageEnum[] = [
    RerankTaskCheckpointStageEnum.preparing,
    RerankTaskCheckpointStageEnum.finetuning,
    RerankTaskCheckpointStageEnum.registering,
    RerankTaskCheckpointStageEnum.evaluating,
    RerankTaskCheckpointStageEnum.applying
  ];

  const currentStageEnum = currentStage as RerankTaskCheckpointStageEnum;
  const targetStageEnum = targetStage as RerankTaskCheckpointStageEnum;

  return stageOrder.indexOf(targetStageEnum) > stageOrder.indexOf(currentStageEnum);
}
