import React, { useState, useEffect } from 'react';
import { Box, Flex, IconButton, Center } from '@chakra-ui/react';
import MyIcon from '@fastgpt/web/components/common/Icon';
// @ts-ignore - monaco-editor/react is installed under packages/web
import Editor from '@monaco-editor/react';
import { useTranslation } from 'next-i18next';
import { useLatest } from 'ahooks';
import type { OpenedFile } from './FileTabs';
import Markdown from '@fastgpt/web/components/common/Markdown';
import FillRowTabs from '@fastgpt/web/components/common/Tabs/FillRowTabs';
import MyPhotoView from '@fastgpt/web/components/common/Image/PhotoView';
import { getHtmlPreviewLink } from '../api';
import { getSupportsPreviewToggle } from '../utils';
import type { OutLinkChatAuthProps } from '@fastgpt/global/support/permission/chat';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { getErrText } from '@fastgpt/global/common/error/utils';

type EditorInstance = Parameters<NonNullable<Parameters<typeof Editor>[0]['onMount']>>[0];

type Props = {
  activeFile: OpenedFile | undefined;
  activeFilePath: string;
  saving: boolean;
  downloadingFile: boolean;
  downloadCurrentFile: () => void;
  saveFile: (path?: string) => void;
  setOpenedFiles: React.Dispatch<React.SetStateAction<OpenedFile[]>>;
  openedFiles: OpenedFile[];
  editorRef: React.MutableRefObject<EditorInstance | undefined>;
  isUpdatingRef: React.MutableRefObject<boolean>;
  appId: string;
  chatId: string;
  outLinkAuthData?: OutLinkChatAuthProps;
};

const EditorContent = ({
  activeFile,
  activeFilePath,
  saving,
  downloadingFile,
  downloadCurrentFile,
  saveFile,
  setOpenedFiles,
  openedFiles,
  editorRef,
  isUpdatingRef,
  appId,
  chatId,
  outLinkAuthData
}: Props) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [viewMode, setViewMode] = useState<'source' | 'preview'>('source');
  const [generatingLink, setGeneratingLink] = useState(false);
  const openedFilesRef = useLatest(openedFiles);

  // 切换文件时，如果新文件支持预览则切换到预览模式，否则重置为源码模式。
  useEffect(() => {
    if (getSupportsPreviewToggle(activeFile?.language)) {
      setViewMode('preview');
    } else {
      setViewMode('source');
    }
  }, [activeFilePath]);

  const handleHtmlPreview = async () => {
    if (!activeFile) return;

    try {
      setGeneratingLink(true);
      const url = await getHtmlPreviewLink({
        appId,
        chatId,
        filePath: activeFile.path,
        outLinkAuthData
      });
      window.open(url, '_blank');
    } catch (error) {
      toast({
        title: t('chat:sandbox_html_preview_failed'),
        description: getErrText(error),
        status: 'error'
      });
    } finally {
      setGeneratingLink(false);
    }
  };

  const renderFileContent = () => {
    if (!activeFile) return null;

    // 非媒体文件 UTF-8 解码失败 → 走兜底（如 xlsx/zip 等真二进制）
    if (activeFile.isUnknown) {
      return t('chat:sandbox_binary_file_no_preview');
    }

    // 二进制文件预览 (图片/音频/视频)
    if (activeFile.isBinary) {
      const { language, content, name } = activeFile;

      if (content.startsWith('blob:') && language === 'image') {
        return (
          <Box
            h="full"
            overflow="auto"
            data-testid="chat-sandbox-editor-components-editor-content-box-1"
          >
            <MyPhotoView
              src={content}
              alt={name}
              maxW="100%"
              objectFit="contain"
              data-testid="chat-sandbox-editor-components-editor-content-myphotoview-el"
            />
          </Box>
        );
      }

      if (content.startsWith('blob:') && language === 'audio') {
        return (
          <Center h="full" data-testid="chat-sandbox-editor-components-editor-content-center-1">
            <audio controls src={content}>
              Your browser does not support the audio element.
            </audio>
          </Center>
        );
      }

      if (content.startsWith('blob:') && language === 'video') {
        return (
          <Center h="full" data-testid="chat-sandbox-editor-components-editor-content-center-2">
            <video
              controls
              src={content}
              style={{ maxWidth: '100%', maxHeight: '100%' }}
              data-testid="projects-app-src-pageComponents-chat-SandboxEditor-components-EditorContent-audio-1"
            >
              Your browser does not support the video element.
            </video>
          </Center>
        );
      }

      // 无渲染器的二进制文件（如 PDF）
      return t('chat:sandbox_binary_file_no_preview');
    }

    // 文本文件预览模式
    if (viewMode === 'preview') {
      const { language, content } = activeFile;
      if (language === 'markdown') {
        return (
          <Box
            h="full"
            overflowY="auto"
            bg="white"
            data-testid="chat-sandbox-editor-components-editor-content-box-2"
          >
            <Markdown
              source={content}
              data-testid="chat-sandbox-editor-components-editor-content-markdown-1"
            />
          </Box>
        );
      }
      if (language === 'svg') {
        const svgUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(content)}`;
        return (
          <Box
            h="full"
            overflow="auto"
            data-testid="chat-sandbox-editor-components-editor-content-box-3"
          >
            <MyPhotoView
              src={svgUri}
              alt={activeFile.name}
              maxW="100%"
              objectFit="contain"
              data-testid="chat-sandbox-editor-components-editor-content-myphotovi-2"
            />
          </Box>
        );
      }
    }

    // 文本文件源码模式 (Monaco Editor)
    return (
      <Editor
        height="100%"
        language={activeFile.language || 'plaintext'}
        value={activeFile.content || ''}
        theme="vs-light"
        options={{
          minimap: { enabled: false },
          overviewRulerLanes: 0,
          overviewRulerBorder: false,
          fontSize: 13,
          lineNumbers: 'on',
          lineNumbersMinChars: 4,
          scrollBeyondLastLine: false,
          automaticLayout: true,
          lineHeight: 20,
          fontFamily: "'Monaco', 'Menlo', 'Consolas', 'Courier New', monospace",
          tabSize: 2,
          wordWrap: 'on',
          smoothScrolling: true,
          cursorBlinking: 'smooth',
          renderLineHighlight: 'line',
          scrollbar: {
            verticalScrollbarSize: 10,
            horizontalScrollbarSize: 10
          }
        }}
        onMount={(editor: any, monaco: any) => {
          editorRef.current = editor;

          // 保存快捷键 Ctrl/Cmd + S
          editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
            saveFile();
          });

          // 全部保存快捷键 Ctrl/Cmd + Shift + S
          editor.addCommand(
            monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyS,
            () => {
              openedFilesRef.current?.forEach((file) => {
                if (file.isDirty) {
                  saveFile(file.path);
                }
              });
            }
          );
        }}
        onChange={(value: string | undefined) => {
          // 防止循环更新
          if (isUpdatingRef.current) return;

          // 更新当前文件内容
          if (activeFilePath && value !== undefined) {
            setOpenedFiles((prev) =>
              prev.map((f) =>
                f.path === activeFilePath ? { ...f, content: value, isDirty: true } : f
              )
            );
          }
        }}
        data-testid="chat-sandbox-editor-components-editor-content-editor-editor-"
      />
    );
  };

  return (
    <Flex
      flex={'1 0 0'}
      m={3}
      p={3}
      border="base"
      flexDirection="column"
      borderRadius={'md'}
      bg={'white'}
      minH={0}
      h="100%"
      data-testid="chat-sandbox-editor-components-editor-content-flex-1"
    >
      <Flex
        align="center"
        justify="space-between"
        borderBottom={'sm'}
        mt={'-3px'}
        pb={'9px'}
        mb={3}
        data-testid="chat-sandbox-editor-components-editor-content-flex-2"
      >
        <Box
          fontSize="20px"
          fontWeight="500"
          color="black"
          data-testid="chat-sandbox-editor-components-editor-content-box-4"
        >
          {activeFile?.name || ''}
        </Box>
        <Flex
          align="center"
          gap={2}
          data-testid="chat-sandbox-editor-components-editor-content-flex-3"
        >
          {/* HTML Preview Icon */}
          {activeFile?.language === 'html' && (
            <IconButton
              size="sm"
              icon={
                <MyIcon
                  name="common/htmlPreview"
                  w="16px"
                  data-testid="chat-sandbox-editor-components-editor-content-commonhtml-pre"
                />
              }
              aria-label={'Preview'}
              isLoading={generatingLink}
              onClick={handleHtmlPreview}
              variant="whiteBase"
              data-testid="chat-sandbox-editor-components-editor-content-html-preview-i"
            />
          )}
          {/* Source/Preview Toggle Switch */}
          {getSupportsPreviewToggle(activeFile?.language) && (
            <FillRowTabs
              list={[
                { label: t('chat:sandbox_preview'), value: 'preview' },
                { label: t('chat:sandbox_source'), value: 'source' }
              ]}
              value={viewMode}
              onChange={(v) => setViewMode(v as 'source' | 'preview')}
              py="1"
              px="2"
              fontSize="xs"
              data-testid="chat-sandbox-editor-components-editor-content-row-tabs-1"
            />
          )}
          {activeFilePath && (
            <IconButton
              size="sm"
              icon={
                <MyIcon
                  name="common/downloadLine"
                  w="16px"
                  data-testid="chat-sandbox-editor-components-editor-content-commondownload"
                />
              }
              aria-label="Download"
              onClick={downloadCurrentFile}
              isLoading={downloadingFile}
              variant="whiteBase"
              data-testid="chat-sandbox-editor-components-editor-content-download-icon-"
            />
          )}
          {activeFile?.isDirty && (
            <IconButton
              size="sm"
              icon={
                <MyIcon
                  name="save"
                  w="16px"
                  data-testid="chat-sandbox-editor-components-editor-content-save-icon"
                />
              }
              aria-label="Save"
              onClick={() => saveFile()}
              isLoading={saving}
              variant="whiteBase"
              data-testid="chat-sandbox-editor-components-editor-content-save-icon-btn"
            />
          )}
        </Flex>
      </Flex>

      <Box
        flex={1}
        overflow="hidden"
        position="relative"
        zIndex={1}
        minH={0}
        data-testid="chat-sandbox-editor-components-editor-content-box-5"
      >
        {renderFileContent()}
      </Box>
    </Flex>
  );
};

export default EditorContent;
