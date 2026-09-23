import { ChatFileTypeEnum } from '@fastgpt/global/core/chat/constants';
import { getNanoid } from '@fastgpt/global/common/string/tools';
import type {
  FileSelectorExternalItemType,
  FileSelectorRenderItemType,
  FileSelectorStoredItemType
} from './type';

const imageExtensions = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'ico', 'tiff', 'avif'];

export const inferFileSelectorType = (filename?: string): ChatFileTypeEnum => {
  const name = (filename || '').split(/[?#]/)[0].toLowerCase();
  const ext = name.match(/\.[^./\\]+$/)?.[0]?.slice(1);
  return ext && imageExtensions.includes(ext) ? ChatFileTypeEnum.image : ChatFileTypeEnum.file;
};

export const isFileSelectorUploading = (file: FileSelectorRenderItemType) =>
  !file.key &&
  !file.url &&
  !file.error &&
  (!!file.rawFile || file.status === 0 || file.process !== undefined);

export const isFileSelectorPreviewUrlMissing = (
  file: FileSelectorRenderItemType
): file is FileSelectorRenderItemType & { key: string } => !!file.key && !file.url && !file.error;

type FileSelectorInput =
  | FileSelectorRenderItemType
  | FileSelectorExternalItemType
  | string
  | null
  | undefined;

/** Remove transient preview, base64 and upload state before values leave the component. */
export const sanitizeFileSelectValue = (value: FileSelectorInput[]): FileSelectorStoredItemType[] =>
  (Array.isArray(value) ? value : [])
    .map<FileSelectorStoredItemType | undefined>((file) => {
      if (typeof file === 'string') {
        const url = file.trim();
        if (!url || url.startsWith('data:')) return;
        return { id: getNanoid(6), type: inferFileSelectorType(url), name: url, url };
      }
      if (!file || typeof file !== 'object') return;
      const key = file.key || undefined;
      const url = file.url && !file.url.startsWith('data:') ? file.url : undefined;
      if (!key && !url) return;
      const base = {
        id: file.id || getNanoid(6),
        type: file.type || inferFileSelectorType(file.name || file.key || file.url),
        name: file.name || file.key || file.url || ''
      };
      return key ? { ...base, key } : { ...base, url: url! };
    })
    .filter((file): file is FileSelectorStoredItemType => !!file);

/** Convert external persisted values to render state; keys deliberately start without a URL. */
export const toRenderFileSelectorItems = (
  value: FileSelectorInput[]
): FileSelectorRenderItemType[] =>
  (Array.isArray(value) ? value : [])
    .map<FileSelectorRenderItemType | undefined>((file) => {
      if (typeof file === 'string') {
        const url = file.trim();
        if (!url || url.startsWith('data:')) return;
        return { id: getNanoid(6), type: inferFileSelectorType(url), name: url, url };
      }
      if (!file || typeof file !== 'object') return;
      const key = file.key || undefined;
      const url = !key && file.url && !file.url.startsWith('data:') ? file.url : undefined;
      if (!key && !url) return;
      return {
        id: file.id || getNanoid(6),
        type: file.type || inferFileSelectorType(file.name || file.key || file.url),
        name: file.name || file.key || file.url || '',
        key,
        url,
        icon: file.icon
      };
    })
    .filter((file): file is FileSelectorRenderItemType => !!file);

export const mergeExternalRenderItems = ({
  currentFiles,
  externalFiles
}: {
  currentFiles: FileSelectorRenderItemType[];
  externalFiles: FileSelectorRenderItemType[];
}) => [
  ...currentFiles.filter(
    (file) => !file.key && !file.url && (!!file.rawFile || !!file.error || file.status === 0)
  ),
  ...externalFiles
];
