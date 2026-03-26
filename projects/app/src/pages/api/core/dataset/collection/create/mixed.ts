import { authDataset } from '@fastgpt/service/support/permission/dataset/auth';
import type {
  MixedCreateDatasetCollectionParams,
  MixedCreateCollectionResponse
} from '@fastgpt/global/core/dataset/api';
import { NextAPI } from '@/service/middleware/entry';
import type { ApiRequestProps } from '@fastgpt/service/type/next';
import { WritePermissionVal } from '@fastgpt/global/support/permission/constant';
import { i18nT } from '@fastgpt/web/i18n/utils';
import { authFrequencyLimit } from '@fastgpt/service/common/system/frequencyLimit/utils';
import { addSeconds } from 'date-fns';
import { multer } from '@fastgpt/service/common/file/multer';
import { getTeamPlanStatus } from '@fastgpt/service/support/wallet/sub/utils';
import { classifyFilesByType } from '@fastgpt/service/core/dataset/collection/fileClassifier';
import { processDocumentFiles } from '@/service/core/dataset/collection/mixedUpload/processDocuments';
import { processImageFiles } from '@/service/core/dataset/collection/mixedUpload/processImages';
import { addLog } from '@fastgpt/service/common/system/log';
import { getErrText } from '@fastgpt/global/common/error/utils';

async function handler(
  req: ApiRequestProps<MixedCreateDatasetCollectionParams>
): Promise<MixedCreateCollectionResponse> {
  const filepaths: string[] = [];

  try {
    // 1. Parse uploaded files
    const result = await multer.resolveMultipleFormData({
      request: req,
      maxFileSize: global.feConfigs.uploadFileMaxSize
    });
    filepaths.push(...result.fileMetadata.map((item) => item.path));
    const { parentId, datasetId, collectionNamePrefix } = result.data;

    // 2. Auth check
    const { dataset, teamId, tmbId } = await authDataset({
      datasetId,
      per: WritePermissionVal,
      req,
      authToken: true,
      authApiKey: true
    });

    // 3. Frequency limit
    const planStatus = await getTeamPlanStatus({ teamId });
    await authFrequencyLimit({
      eventId: `${tmbId}-uploadfile`,
      maxAmount:
        planStatus.standardConstants?.maxUploadFileCount ||
        global.feConfigs.uploadFileMaxAmount,
      expiredTime: addSeconds(new Date(), 30),
      num: result.fileMetadata.length
    });

    // 4. Classify files by type
    const { imageFiles, documentFiles, unsupportedFiles } = classifyFilesByType(
      result.fileMetadata
    );

    addLog.debug('Files classified', {
      imageCount: imageFiles.length,
      documentCount: documentFiles.length,
      unsupportedCount: unsupportedFiles.length
    });

    // 5. Early validation: VLM required for images
    if (imageFiles.length > 0 && !dataset.vlmModel) {
      return Promise.reject(i18nT('file:Image_dataset_requires_VLM_model_to_be_configured'));
    }

    // 6. Validate that at least one supported file type exists
    if (imageFiles.length === 0 && documentFiles.length === 0) {
      return {
        success: false,
        results: {},
        errors: {
          unsupportedFiles: unsupportedFiles.map((f) => f.filename),
          message: i18nT('file:All_files_are_unsupported_types')
        }
      };
    }

    const results: MixedCreateCollectionResponse['results'] = {};
    const errors: MixedCreateCollectionResponse['errors'] = {};

    // 7. Process document files
    if (documentFiles.length > 0) {
      try {
        const docResult = await processDocumentFiles({
          files: documentFiles,
          dataset,
          parentId,
          teamId,
          tmbId,
          datasetId,
          collectionName: collectionNamePrefix
            ? `${collectionNamePrefix}-documents`
            : 'Documents'
        });
        results.documents = docResult;
        addLog.info('Documents processed successfully', { collectionIds: docResult.collectionIds });
      } catch (error) {
        addLog.error('Document processing failed', { error });
        errors.documentError = getErrText(error);
      }
    }

    // 8. Process image files
    if (imageFiles.length > 0) {
      try {
        const imgResult = await processImageFiles({
          files: imageFiles,
          dataset,
          parentId,
          teamId,
          tmbId,
          datasetId,
          collectionName: collectionNamePrefix ? `${collectionNamePrefix}-images` : 'Images'
        });
        results.images = imgResult;
        addLog.info('Images processed successfully', { collectionIds: imgResult.collectionIds });
      } catch (error) {
        addLog.error('Image processing failed', { error });
        errors.imageError = getErrText(error);
      }
    }

    // 9. Track unsupported files
    if (unsupportedFiles.length > 0) {
      errors.unsupportedFiles = unsupportedFiles.map((f) => f.filename);
      addLog.warn('Unsupported files detected', { files: errors.unsupportedFiles });
    }

    // 10. Check if anything succeeded
    const hasResults = Object.keys(results).length > 0;
    if (!hasResults && Object.keys(errors).length > 0) {
      return Promise.reject(errors);
    }

    return {
      success: true,
      results,
      errors: Object.keys(errors).length > 0 ? errors : undefined
    };
  } catch (error) {
    addLog.error('Mixed upload failed', { error });
    return Promise.reject(error);
  } finally {
    multer.clearDiskTempFiles(filepaths);
  }
}

export default NextAPI(handler);

export const config = {
  api: {
    bodyParser: false
  }
};
