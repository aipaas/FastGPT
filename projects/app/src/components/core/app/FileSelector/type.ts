import type { ChatFileTypeEnum } from '@fastgpt/global/core/chat/constants';

/** Value persisted by FileSelector: private uploads keep only their stable key. */
export type FileSelectorStoredItemType = {
  id: string;
  type: ChatFileTypeEnum;
  name: string;
} & ({ key: string; url?: string } | { key?: string; url: string });

export type FileSelectorExternalItemType = {
  id?: string;
  type?: ChatFileTypeEnum;
  name?: string;
  key?: string;
  url?: string;
  icon?: string;
};

/** Internal-only upload and preview state. Never emit this object to a form. */
export type FileSelectorRenderItemType = {
  id: string;
  type: ChatFileTypeEnum;
  name: string;
  key?: string;
  url?: string;
  icon?: string;
  rawFile?: File;
  /** Upload state is supplied by multiple callers; keep it compatible with numeric status values. */
  status?: number;
  process?: number;
  error?: string;
};
