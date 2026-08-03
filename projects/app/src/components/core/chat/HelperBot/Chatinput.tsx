import type { FlexProps } from '@chakra-ui/react';
import { Box, Flex, Textarea, useBoolean, Image } from '@chakra-ui/react';
import MyBox from '@fastgpt/web/components/common/MyBox';
import React, { useRef, useCallback, useMemo } from 'react';
import { useTranslation } from 'next-i18next';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import MyIcon from '@fastgpt/web/components/common/Icon';
import {
  type ChatBoxInputFormType,
  type ChatBoxInputType,
  type SendPromptFnType
} from '../ChatContainer/ChatBox/type';
import { textareaMinH } from '../ChatContainer/ChatBox/constants';
import { useFieldArray, type UseFormReturn } from 'react-hook-form';
import { ChatBoxContext } from '../ChatContainer/ChatBox/Provider';
import dynamic from 'next/dynamic';
import { useContextSelector } from 'use-context-selector';
import { WorkflowRuntimeContext } from '../ChatContainer/context/workflowRuntimeContext';
import { useSystem } from '@fastgpt/web/hooks/useSystem';
import { documentFileType } from '@fastgpt/global/common/file/constants';
import FilePreview from '../ChatContainer/components/FilePreview';
import { useFileUpload } from './hooks/useFileUpload';
import ComplianceTip from '@/components/common/ComplianceTip/index';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { HelperBotContext } from './context';
import type { onSendMessageFnType } from './type';

const fileTypeFilter = (file: File) => {
  return (
    file.type.includes('image') ||
    documentFileType.split(',').some((type) => file.name.endsWith(type.trim()))
  );
};

const ChatInput = ({
  chatId,
  onSendMessage,
  onStop,
  TextareaDom,
  chatForm,
  isChatting
}: {
  chatId: string;
  onSendMessage: onSendMessageFnType;
  onStop: () => void;
  TextareaDom: React.MutableRefObject<HTMLTextAreaElement | null>;
  chatForm: UseFormReturn<ChatBoxInputFormType>;
  isChatting: boolean;
}) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { isPc } = useSystem();

  const { setValue, watch, control } = chatForm;
  const inputValue = watch('input');

  const type = useContextSelector(HelperBotContext, (v) => v.type);
  const fileSelectConfig = useContextSelector(HelperBotContext, (v) => v.fileSelectConfig);

  const [focusing, { on: onFocus, off: offFocus }] = useBoolean();

  const fileCtrl = useFieldArray({
    control,
    name: 'files'
  });
  const {
    File,
    onOpenSelectFile,
    fileList,
    onSelectFile,
    selectFileIcon,
    selectFileLabel,
    showSelectFile,
    showSelectImg,
    showSelectVideo,
    showSelectAudio,
    showSelectCustomFileExtension,
    removeFiles,
    replaceFiles,
    hasFileUploading
  } = useFileUpload({
    fileSelectConfig,
    fileCtrl,
    type,
    chatId
  });
  const havInput = !!inputValue || fileList.length > 0;
  const canSendMessage = havInput && !hasFileUploading;
  const canUploadFile =
    showSelectFile ||
    showSelectImg ||
    showSelectVideo ||
    showSelectAudio ||
    showSelectCustomFileExtension;

  /* on send */
  const handleSend = useCallback(
    async (val?: string) => {
      if (!canSendMessage) return;
      const textareaValue = val || TextareaDom.current?.value || '';

      onSendMessage({
        query: textareaValue.trim(),
        files: fileList
      });
      replaceFiles([]);
    },
    [TextareaDom, canSendMessage, fileList, onSendMessage, replaceFiles]
  );

  const RenderTextarea = useMemo(
    () => (
      <Flex
        direction={'column'}
        mt={fileList.length > 0 ? 1 : 0}
        data-testid="core-chat-helper-bot-chatinput-flex-1"
      >
        {/* Textarea */}
        <Flex w={'100%'} data-testid="core-chat-helper-bot-chatinput-flex-2">
          {/* Prompt Container */}
          <Textarea
            ref={TextareaDom}
            py={0}
            mx={[2, 4]}
            px={2}
            border={'none'}
            _focusVisible={{
              border: 'none'
            }}
            placeholder={
              isPc ? t('common:core.chat.Type a message') : t('chat:input_placeholder_phone')
            }
            resize={'none'}
            rows={1}
            height={[5, 6]}
            lineHeight={[5, 6]}
            maxHeight={[24, 32]}
            minH={textareaMinH}
            mb={0}
            maxLength={-1}
            overflowY={'hidden'}
            overflowX={'hidden'}
            whiteSpace={'pre-wrap'}
            wordBreak={'break-word'}
            boxShadow={'none !important'}
            color={'myGray.900'}
            fontWeight={400}
            fontSize={'1rem'}
            letterSpacing={'0.5px'}
            w={'100%'}
            _placeholder={{
              color: 'myWhite.850',
              fontSize: 'sm'
            }}
            value={inputValue}
            onChange={(e) => {
              const textarea = e.target;
              textarea.style.height = textareaMinH;
              const maxHeight = 128;
              const newHeight = Math.min(textarea.scrollHeight, maxHeight);
              textarea.style.height = `${newHeight}px`;

              // Only show scrollbar when content exceeds max height
              if (textarea.scrollHeight > maxHeight) {
                textarea.style.overflowY = 'auto';
              } else {
                textarea.style.overflowY = 'hidden';
              }

              setValue('input', textarea.value);
            }}
            onKeyDown={(e) => {
              // enter send.(pc or iframe && enter and unPress shift)
              const isEnter = e.key === 'Enter';
              if (isEnter && TextareaDom.current && (e.ctrlKey || e.altKey)) {
                // Add a new line
                const index = TextareaDom.current.selectionStart;
                const val = TextareaDom.current.value;
                TextareaDom.current.value = `${val.slice(0, index)}\n${val.slice(index)}`;
                TextareaDom.current.selectionStart = index + 1;
                TextareaDom.current.selectionEnd = index + 1;

                TextareaDom.current.style.height = textareaMinH;
                TextareaDom.current.style.height = `${TextareaDom.current.scrollHeight}px`;

                return;
              }

              // Select all content
              // @ts-ignore
              e.key === 'a' && e.ctrlKey && e.target?.select();

              if ((isPc || window !== parent) && e.keyCode === 13 && !e.shiftKey) {
                handleSend();
                e.preventDefault();
              }
            }}
            onPaste={(e) => {
              const clipboardData = e.clipboardData;
              if (clipboardData && canUploadFile) {
                const items = clipboardData.items;
                const files = Array.from(items)
                  .map((item) => (item.kind === 'file' ? item.getAsFile() : undefined))
                  .filter((file) => {
                    return file && fileTypeFilter(file);
                  }) as File[];
                onSelectFile({ files });

                if (files.length > 0) {
                  e.preventDefault();
                  e.stopPropagation();
                }
              }
            }}
            onFocus={onFocus}
            onBlur={offFocus}
            data-testid="core-chat-helper-bot-chatinput-textarea-1"
          />
        </Flex>
      </Flex>
    ),
    [
      fileList.length,
      TextareaDom,
      isPc,
      t,
      inputValue,
      onFocus,
      offFocus,
      setValue,
      handleSend,
      canUploadFile,
      onSelectFile
    ]
  );

  const RenderButtonGroup = useMemo(() => {
    const iconSize = {
      w: isPc ? '30px' : '16px',
      h: isPc ? '30px' : '16px'
    };

    return (
      <Flex
        alignItems={'flex-start'}
        justifyContent={'space-between'}
        w={'100%'}
        mt={0}
        pr={[3, 4]}
        pl={[3, 4]}
        h={[8, 9]}
        gap={[0, 1]}
        data-testid="core-chat-helper-bot-chatinput-flex-3"
      >
        <Flex
          alignItems={'center'}
          gap={2}
          flex={'1 0 0'}
          w={0}
          data-testid="core-chat-helper-bot-chatinput-flex-4"
        />
        {/* Right button group */}
        <Flex
          alignItems={'center'}
          gap={[0, 1]}
          data-testid="core-chat-helper-bot-chatinput-flex-5"
        >
          {/* Attachment Group */}
          <Flex
            alignItems={'center'}
            h={[8, 9]}
            data-testid="core-chat-helper-bot-chatinput-flex-6"
          >
            {/* file selector button */}
            {canUploadFile && (
              <Flex
                alignItems={'center'}
                justifyContent={'center'}
                w={[8, 9]}
                h={[8, 9]}
                p={[1, 2]}
                borderRadius={'sm'}
                cursor={'pointer'}
                _hover={{ bg: 'myGray.05' }}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenSelectFile();
                }}
                data-testid="core-chat-helper-bot-chatinput-flex-7"
              >
                <MyTooltip
                  label={selectFileLabel}
                  data-testid="core-chat-helper-bot-chatinput-tooltip-1"
                >
                  <MyIcon
                    name={selectFileIcon as any}
                    w="18px"
                    h="18px"
                    color={'myWhite.850'}
                    data-testid="core-chat-helper-bot-chatinput-icon-1"
                  />
                </MyTooltip>
                <File
                  onSelect={(files) => onSelectFile({ files })}
                  data-testid="core-chat-helper-bot-chatinput-file-el-1"
                />
              </Flex>
            )}
          </Flex>

          {/* Divider Container */}
          {canUploadFile && (
            <Flex
              alignItems={'center'}
              justifyContent={'center'}
              w={2}
              h={4}
              mr={2}
              data-testid="core-chat-helper-bot-chatinput-flex-8"
            >
              <Box
                w={'2px'}
                h={5}
                bg={'myGray.200'}
                data-testid="core-chat-helper-bot-chatinput-box-1"
              />
            </Flex>
          )}

          {/* Send Button Container */}
          <Flex
            alignItems={'center'}
            w={[8, 9]}
            h={[8, 9]}
            borderRadius={'lg'}
            data-testid="core-chat-helper-bot-chatinput-flex-9"
          >
            <MyBox
              display={'flex'}
              alignItems={'center'}
              justifyContent={'center'}
              w={[7, 9]}
              h={[7, 9]}
              p={0}
              bg={'transparent'}
              opacity={!isChatting && !canSendMessage ? 0.4 : 1}
              borderRadius={['md', 'lg']}
              cursor={isChatting ? 'pointer' : canSendMessage ? 'pointer' : 'not-allowed'}
              onClick={(e) => {
                e.stopPropagation();
                if (isChatting) {
                  return onStop();
                }
                return handleSend();
              }}
              data-testid="core-chat-helper-bot-chatinput-box-1-1"
            >
              {isChatting ? (
                <Image
                  src="/imgs/stop.svg"
                  w={iconSize.w}
                  h={iconSize.h}
                  alt="stop"
                  data-testid="core-chat-helper-bot-chatinput-image-el-1"
                />
              ) : (
                <MyTooltip
                  label={t('common:core.chat.Send Message')}
                  data-testid="core-chat-helper-bot-chatinput-tooltip-2"
                >
                  <Image
                    src="/imgs/sendIcon.svg"
                    w={iconSize.w}
                    h={iconSize.h}
                    alt="send"
                    data-testid="core-chat-helper-bot-chatinput-image-el-2"
                  />
                </MyTooltip>
              )}
            </MyBox>
          </Flex>
        </Flex>
      </Flex>
    );
  }, [
    isPc,
    canUploadFile,
    selectFileLabel,
    selectFileIcon,
    File,
    isChatting,
    canSendMessage,
    t,
    onOpenSelectFile,
    onSelectFile,
    handleSend,
    onStop
  ]);

  const activeStyles: FlexProps = {
    boxShadow: '0px 4px 12px 0px rgba(0, 65, 178, 0.12)',
    border: '1px solid',
    borderColor: 'borderColor.low'
  };

  return (
    <Box
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();

        if (!canUploadFile) return;
        const files = Array.from(e.dataTransfer.files);

        const droppedFiles = files.filter((file) => fileTypeFilter(file));
        if (droppedFiles.length > 0) {
          onSelectFile({ files: droppedFiles });
        }

        const invalidFileName = files
          .filter((file) => !fileTypeFilter(file))
          .map((file) => file.name)
          .join(', ');
        if (invalidFileName) {
          toast({
            status: 'warning',
            title: t('chat:unsupported_file_type'),
            description: invalidFileName
          });
        }
      }}
      data-testid="core-chat-helper-bot-chatinput-box-2"
    >
      {/* Real Chat Input */}
      <Flex
        direction={'column'}
        minH={'96px'}
        pt={fileList.length > 0 ? '0' : [3, 4]}
        pb={3}
        position={'relative'}
        borderRadius={'8px'}
        bg={'white'}
        overflow={'display'}
        {...(focusing
          ? activeStyles
          : {
              _hover: activeStyles,
              border: '1px solid',
              borderColor: 'borderColor.low',
              boxShadow: '0px 2px 6px 0px rgba(0, 65, 178, 0.06)'
            })}
        onClick={() => TextareaDom?.current?.focus()}
        data-testid="core-chat-helper-bot-chatinput-flex-10"
      >
        <Box flex={1} data-testid="core-chat-helper-bot-chatinput-box-3">
          {/* file preview */}
          <Box px={[2, 3]} data-testid="core-chat-helper-bot-chatinput-box-4">
            <FilePreview
              fileList={fileList}
              removeFiles={removeFiles}
              data-testid="core-chat-helper-bot-chatinput-filepreview-preview-1"
            />
          </Box>

          {RenderTextarea}
        </Box>

        <Box data-testid="core-chat-helper-bot-chatinput-box-5">{RenderButtonGroup}</Box>
      </Flex>
      <ComplianceTip
        type={'chat'}
        data-testid="core-chat-helper-bot-chatinput-compliancetip-el-1"
      />
    </Box>
  );
};

export default React.memo(ChatInput);
