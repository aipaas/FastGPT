import React, { useMemo } from 'react';
import FilesBlock from '@/components/core/chat/ChatContainer/ChatBox/components/FilesBox';
import type { UserInputFileItemType } from '@/components/core/chat/ChatContainer/ChatBox/type';
import { ChatFileTypeEnum } from '@fastgpt/global/core/chat/constants';
import { getFileIcon } from '@fastgpt/global/common/file/icon';
import { SANDBOX_GET_FILE_URL_TOOL_NAME } from '@fastgpt/global/core/ai/sandbox/constants';

export type SandboxFileItem = { fileUrl: string; filename: string };

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|svg)$/i;

/** Parse a sandbox_get_file_url tool response into file items. Empty when not applicable or unparsable. */
export const parseSandboxFilesFromTool = (tool?: {
  functionName?: string;
  response?: string | null;
}): SandboxFileItem[] => {
  if (!tool || tool.functionName !== SANDBOX_GET_FILE_URL_TOOL_NAME || !tool.response) return [];
  try {
    const parsed = JSON.parse(tool.response);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (f) =>
        f &&
        typeof f.fileUrl === 'string' &&
        f.fileUrl &&
        typeof f.filename === 'string' &&
        f.filename.trim()
    );
  } catch (error) {
    console.warn('Failed to parse sandbox file response', error);
    return [];
  }
};

/** Build filename→fileUrl map from tool items of a chat message value list. */
export const buildFileLinkMap = (values: any[]): Map<string, string> => {
  const map = new Map<string, string>();
  for (const value of values) {
    const tools = value?.tool ? [value.tool] : value?.tools;
    for (const tool of tools ?? []) {
      for (const file of parseSandboxFilesFromTool(tool)) {
        map.set(file.filename, file.fileUrl);
      }
    }
  }
  return map;
};

const SandboxFilesPreview = ({ files }: { files: SandboxFileItem[] }) => {
  const items = useMemo<UserInputFileItemType[]>(
    () =>
      files.map((f, i) => {
        const isImage = IMAGE_EXT.test(f.filename);
        return {
          id: `${i}-${f.filename}`,
          type: isImage ? ChatFileTypeEnum.image : ChatFileTypeEnum.file,
          name: f.filename,
          url: f.fileUrl,
          icon: isImage ? '' : getFileIcon(f.filename),
          status: 1
        };
      }),
    [files]
  );

  return (
    <FilesBlock
      files={items}
      data-testid="core-chat-components-sandbox-files-preview-filesblock-el-1"
    />
  );
};

export default React.memo(SandboxFilesPreview);
