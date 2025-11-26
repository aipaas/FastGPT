import { TrainingModeEnum, DatasetCollectionTypeEnum, DatasetTypeEnum } from './constants';
import { getFileIcon } from '../../common/file/icon';
import { strIsLink } from '../../common/string/tools';

export function isDatabaseSource(sourceId?: string): boolean {
  if (!sourceId) return false;
  const isStructureDocument = sourceId.startsWith(DatasetTypeEnum.structureDocument as const);
  const isDatabase = sourceId.startsWith(DatasetTypeEnum.database as const);
  if (isStructureDocument || isDatabase) return true;

  return false;
}

export function getDatabaseIcon(sourceId?: string) {
  if (!sourceId) return null;
  const isStructureDocument = sourceId.startsWith(DatasetTypeEnum.structureDocument as const);
  if (!isDatabaseSource(sourceId)) return null;
  return isStructureDocument ? 'core/dataset/fileDbColor' : 'core/dataset/databaseColor';
}
export function getCollectionIcon({
  type = DatasetCollectionTypeEnum.file,
  name = '',
  sourceId
}: {
  type?: DatasetCollectionTypeEnum;
  name?: string;
  sourceId?: string;
}) {
  if (type === DatasetCollectionTypeEnum.folder) {
    return 'common/folderFill';
  }
  if (type === DatasetCollectionTypeEnum.link) {
    return 'common/linkBlue';
  }
  if (type === DatasetCollectionTypeEnum.virtual) {
    return 'file/fill/manual';
  }
  if (type === DatasetCollectionTypeEnum.images) {
    return 'core/dataset/imageFill';
  }
  return getSourceNameIcon({ sourceName: name, sourceId });
}
export function getSourceNameIcon({
  sourceName,
  sourceId
}: {
  sourceName: string;
  sourceId?: string;
}) {
  try {
    const dataBaseIcon = getDatabaseIcon(sourceId);
    if (dataBaseIcon) {
      return dataBaseIcon;
    }
    const fileIcon = getFileIcon(decodeURIComponent(sourceName.replace(/%/g, '%25')), '');
    if (fileIcon) {
      return fileIcon;
    }
    if (strIsLink(sourceId)) {
      return 'common/linkBlue';
    }
  } catch (error) {}

  return 'file/fill/file';
}

export const predictDataLimitLength = (mode: TrainingModeEnum, data: any[]) => {
  if (mode === TrainingModeEnum.qa) return data.length * 20;
  if (mode === TrainingModeEnum.auto) return data.length * 5;
  if (mode === TrainingModeEnum.image) return data.length * 2;
  return data.length;
};
