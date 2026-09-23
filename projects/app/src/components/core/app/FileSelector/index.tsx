import type { DragEvent } from 'react';
import React, { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import {
  Box,
  CircularProgress,
  HStack,
  IconButton,
  Input,
  InputGroup,
  VStack
} from '@chakra-ui/react';
import MyBox from '@fastgpt/web/components/common/MyBox';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { ChatFileTypeEnum } from '@fastgpt/global/core/chat/constants';
import { getFileIcon } from '@fastgpt/global/common/file/icon';
import type { AppFileSelectConfigType } from '@fastgpt/global/core/app/type/config.schema';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { useUserStore } from '@/web/support/user/useUserStore';
import { getUploadFileType } from '@fastgpt/global/core/app/constants';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { useSelectFile } from '@/web/common/file/hooks/useSelectFile';
import { getNanoid } from '@fastgpt/global/common/string/tools';
import MyDivider from '@fastgpt/web/components/common/MyDivider';
import MyAvatar from '@fastgpt/web/components/common/Avatar';
import z from 'zod';
import { getPresignedChatFileGetUrl, getUploadChatFilePresignedUrl } from '@/web/common/file/api';
import { useContextSelector } from 'use-context-selector';
import { getErrText } from '@fastgpt/global/common/error/utils';
import { formatFileSize } from '@fastgpt/global/common/file/tools';
import { WorkflowRuntimeContext } from '@/components/core/chat/ChatContainer/context/workflowRuntimeContext';
import { useSafeTranslation } from '@fastgpt/web/hooks/useSafeTranslation';
import { putFileToS3 } from '@fastgpt/web/common/file/utils';
import type { FileSelectorExternalItemType, FileSelectorRenderItemType } from './type';
import {
  isFileSelectorPreviewUrlMissing,
  isFileSelectorUploading,
  mergeExternalRenderItems,
  sanitizeFileSelectValue,
  toRenderFileSelectorItems
} from './utils';

const FileSelector = ({
  value,
  onChange,
  maxFiles,
  canSelectFile,
  canSelectImg,
  canSelectVideo,
  canSelectAudio,
  canSelectCustomFileExtension,
  customFileExtensionList,
  canLocalUpload,
  canUrlUpload,
  isDisabled = false,
  isInvalid = false
}: AppFileSelectConfigType & {
  value?: FileSelectorExternalItemType[];
  onChange?: (e: any[]) => void;
  canLocalUpload?: boolean;
  canUrlUpload?: boolean;
  isDisabled?: boolean;
  isInvalid?: boolean;
}) => {
  const { feConfigs } = useSystemStore();
  const { teamPlanStatus } = useUserStore();
  const { toast } = useToast();
  const { t } = useSafeTranslation();

  const appId = useContextSelector(WorkflowRuntimeContext, (v) => v.appId);
  const chatId = useContextSelector(WorkflowRuntimeContext, (v) => v.chatId);
  const outLinkAuthData = useContextSelector(WorkflowRuntimeContext, (v) => v.outLinkAuthData);
  const runtimeFileSelectConfig = useContextSelector(
    WorkflowRuntimeContext,
    (v) => v.runtimeFileSelectConfig
  );
  const setFileUploadingCount = useContextSelector(
    WorkflowRuntimeContext,
    (v) => v.setFileUploadingCount
  );

  const fileType = useMemo(() => {
    return getUploadFileType({
      canSelectFile,
      canSelectImg,
      canSelectVideo,
      canSelectAudio,
      canSelectCustomFileExtension,
      customFileExtensionList
    });
  }, [
    canSelectFile,
    canSelectImg,
    canSelectVideo,
    canSelectAudio,
    canSelectCustomFileExtension,
    customFileExtensionList
  ]);
  // 文件数量限制：组件参数 || 团队套餐 || 系统配置 || 默认值
  const maxSelectFiles =
    maxFiles ||
    teamPlanStatus?.standard?.maxUploadFileCount ||
    feConfigs?.uploadFileMaxAmount ||
    10;
  // 文件大小限制（MB）：团队套餐 || 系统配置 || 默认值
  const maxSize =
    (teamPlanStatus?.standard?.maxUploadFileSize || feConfigs?.uploadFileMaxSize || 500) *
    1024 *
    1024;
  // Preview URLs and local upload state are deliberately internal. Forms receive only key/url values.
  const [files, setFiles] = useState<FileSelectorRenderItemType[]>(() =>
    toRenderFileSelectorItems(value ?? [])
  );
  const filesRef = useRef(files);
  filesRef.current = files;
  const lastEmittedJson = useRef(JSON.stringify(sanitizeFileSelectValue(value ?? [])));
  const mountedRef = useRef(false);
  const fetchingPreviewKeys = useRef(new Set<string>());

  const emitFiles = useCallback(
    (nextFiles: FileSelectorRenderItemType[]) => {
      const clean = sanitizeFileSelectValue(nextFiles);
      const json = JSON.stringify(clean);
      if (json === lastEmittedJson.current) return;
      lastEmittedJson.current = json;
      onChange?.(clean);
    },
    [onChange]
  );
  const handleChangeFiles = useCallback((nextFiles: FileSelectorRenderItemType[]) => {
    setFiles([...nextFiles]);
  }, []);

  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    const externalJson = JSON.stringify(sanitizeFileSelectValue(value ?? []));
    if (externalJson === lastEmittedJson.current) return;
    setFiles(
      mergeExternalRenderItems({
        currentFiles: filesRef.current,
        externalFiles: toRenderFileSelectorItems(value ?? [])
      })
    );
    lastEmittedJson.current = externalJson;
  }, [value]);

  useEffect(() => {
    files.filter(isFileSelectorPreviewUrlMissing).forEach((file) => {
      if (!appId || fetchingPreviewKeys.current.has(file.key)) return;
      fetchingPreviewKeys.current.add(file.key);
      getPresignedChatFileGetUrl({
        key: file.key,
        appId,
        ...(chatId ? { chatId } : {}),
        ...(outLinkAuthData ? { outLinkAuthData } : {})
      })
        .then((url) => {
          if (url)
            setFiles((prev) =>
              prev.map((item) => (item.key === file.key && !item.url ? { ...item, url } : item))
            );
        })
        .catch(() => {})
        .finally(() => fetchingPreviewKeys.current.delete(file.key));
    });
  }, [files, appId, chatId, outLinkAuthData]);

  const canSelectFileAmount = maxSelectFiles - files.length;
  const isMaxSelected = canSelectFileAmount <= 0;

  const uploadFiles = useCallback(
    async (files: FileSelectorRenderItemType[]) => {
      const filterFiles = files.filter((item) => item.status === 0);
      if (filterFiles.length === 0) return;

      files.forEach((file) => {
        file.status = 1;
        file.process = 0;
      });
      handleChangeFiles(files);

      await Promise.allSettled(
        filterFiles.map(async (file) => {
          if (!file.rawFile) return;
          setFileUploadingCount((state) => state + 1);

          try {
            // Get Upload Post Presigned URL
            const { url, key, headers, previewUrl } = await getUploadChatFilePresignedUrl({
              filename: file.rawFile.name,
              appId,
              chatId,
              fileSelectConfig: runtimeFileSelectConfig,
              outLinkAuthData
            });

            await putFileToS3({
              url,
              file: file.rawFile,
              headers,
              onUploadProgress: (e) => {
                if (!e.total) return;
                const percent = Math.round((e.loaded / e.total) * 100);
                files.forEach((item) => {
                  if (item.id === file.id) {
                    item.process = percent;
                  }
                });
                handleChangeFiles(files);
              },
              t,
              maxSize
            });

            // Update file url and key
            files.forEach((item) => {
              if (item.id === file.id) {
                item.url = previewUrl || '';
                item.key = key;
                item.process = 100;
              }
            });
            handleChangeFiles(files);
            emitFiles(files);
          } catch (error) {
            files.forEach((item) => {
              if (item.id === file.id) {
                item.error = getErrText(error);
              }
            });
            handleChangeFiles(files);
          }

          setFileUploadingCount((state) => state - 1);
        })
      );
    },
    [
      handleChangeFiles,
      setFileUploadingCount,
      appId,
      chatId,
      runtimeFileSelectConfig,
      outLinkAuthData,
      emitFiles,
      maxSize,
      t
    ]
  );

  // Selector props
  const [isDragging, setIsDragging] = useState(false);
  const onSelectFile = useCallback(
    async (files: File[]) => {
      if (files.length > maxSelectFiles) {
        files = files.slice(0, maxSelectFiles);
        toast({
          status: 'warning',
          title: t('chat:file_amount_over', { max: maxSelectFiles })
        });
      }
      const filterFilesByMaxSize = files.filter((file) => file.size <= maxSize);
      if (filterFilesByMaxSize.length < files.length) {
        toast({
          status: 'warning',
          title: t('file:some_file_size_exceeds_limit', { maxSize: formatFileSize(maxSize) })
        });
      }

      const loadFiles = await Promise.all(
        filterFilesByMaxSize.map(
          (file) =>
            new Promise<FileSelectorRenderItemType>((resolve, reject) => {
              if (file.type.includes('image')) {
                const reader = new FileReader();
                reader.readAsDataURL(file);
                reader.onload = () => {
                  const item: FileSelectorRenderItemType = {
                    id: getNanoid(6),
                    rawFile: file,
                    type: ChatFileTypeEnum.image,
                    name: file?.name,
                    icon: reader.result as string,
                    status: 0
                  };
                  resolve(item);
                };
                reader.onerror = () => {
                  reject(reader.error);
                };
              } else {
                resolve({
                  id: getNanoid(6),
                  rawFile: file,
                  type: ChatFileTypeEnum.file,
                  name: file?.name,
                  icon: getFileIcon(file?.name),
                  status: 0
                });
              }
            })
        )
      );
      const newFiles = [...loadFiles, ...filesRef.current];
      handleChangeFiles(newFiles);
      uploadFiles(newFiles);
    },
    [maxSelectFiles, handleChangeFiles, uploadFiles, toast, t, maxSize]
  );
  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(true);
  };
  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
  };
  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);

    const filterTypeReg = new RegExp(
      `(${fileType
        .split(',')
        .map((item) => item.trim())
        .join('|')})$`,
      'i'
    );
    const items = e.dataTransfer.items;

    const firstEntry = items[0].webkitGetAsEntry();

    if (firstEntry?.isDirectory && items.length === 1) {
      {
        const readFile = (entry: any) => {
          return new Promise((resolve) => {
            entry.file((file: File) => {
              if (filterTypeReg.test(file?.name)) {
                onSelectFile([file]);
              }
              resolve(file);
            });
          });
        };
        const traverseFileTree = (dirReader: any) => {
          return new Promise((resolve) => {
            let fileNum = 0;
            dirReader.readEntries(async (entries: any[]) => {
              for await (const entry of entries) {
                if (entry.isFile) {
                  await readFile(entry);
                  fileNum++;
                } else if (entry.isDirectory) {
                  await traverseFileTree(entry.createReader());
                }
              }

              // chrome: readEntries will return 100 entries at most
              if (fileNum === 100) {
                await traverseFileTree(dirReader);
              }
              resolve('');
            });
          });
        };

        for await (const item of items) {
          const entry = item.webkitGetAsEntry();
          if (entry) {
            if (entry.isFile) {
              await readFile(entry);
            } else if (entry.isDirectory) {
              //@ts-ignore
              await traverseFileTree(entry.createReader());
            }
          }
        }
      }
    } else if (firstEntry?.isFile) {
      const files = Array.from(e.dataTransfer.files);

      onSelectFile(files.filter((item) => filterTypeReg.test(item.name)));
    } else {
      return toast({
        title: t('file:upload_error_description'),
        status: 'error'
      });
    }
  };

  const { File, onOpen } = useSelectFile({
    fileType,
    multiple: canSelectFileAmount > 1,
    maxCount: canSelectFileAmount
  });

  // Url upload props
  const [urlInput, setUrlInput] = useState('');
  const handleAddUrl = useCallback(
    (url: string) => {
      if (!url) return;

      const urlSchema = z.string().url();
      const result = urlSchema.safeParse(url);
      if (!result.success) {
        return toast({
          title: t('common:invalid_url'),
          status: 'error'
        });
      }

      const trimmedUrl = url.trim();
      if (trimmedUrl) {
        const nextFiles = [
          {
            id: getNanoid(6),
            status: 1,
            type: ChatFileTypeEnum.file,
            url: trimmedUrl,
            name: trimmedUrl,
            icon: 'common/link'
          },
          ...filesRef.current
        ];
        handleChangeFiles(nextFiles);
        emitFiles(nextFiles);
      }

      setUrlInput('');
    },
    [t, toast, handleChangeFiles, emitFiles]
  );

  const handleDeleteFile = useCallback(
    (id: string) => {
      const nextFiles = filesRef.current.filter((file) => file.id !== id);
      handleChangeFiles(nextFiles);
      emitFiles(nextFiles);
    },
    [handleChangeFiles, emitFiles]
  );

  const isUploading = files.some(isFileSelectorUploading);
  const disabled = isDisabled || isUploading;

  return (
    <>
      {/* Selector */}
      <VStack data-testid="core-app-file-selector-index-vstack-1">
        {canLocalUpload && (
          <MyBox
            w={'100%'}
            display={'flex'}
            flexDirection={'column'}
            alignItems={'center'}
            justifyContent={'center'}
            px={3}
            py={[4, 7]}
            border={'1.5px dashed'}
            borderColor={isInvalid ? 'red.500' : 'myGray.250'}
            borderRadius={'md'}
            userSelect={'none'}
            {...(isMaxSelected || disabled
              ? {
                  cursor: 'not-allowed',
                  opacity: disabled ? 0.6 : 1
                }
              : {
                  cursor: 'pointer',
                  _hover: {
                    bg: 'primary.50',
                    borderColor: isInvalid ? 'red.500' : 'primary.600'
                  },
                  borderColor: isInvalid
                    ? 'red.500'
                    : isDragging
                      ? 'primary.600'
                      : 'borderColor.high',
                  onDragEnter: handleDragEnter,
                  onDragOver: (e) => e.preventDefault(),
                  onDragLeave: handleDragLeave,
                  onDrop: handleDrop,
                  onClick: onOpen
                })}
          >
            <MyIcon
              name={'common/uploadFileFill'}
              w={'32px'}
              data-testid="core-app-file-selector-index-icon-1"
            />
            {isMaxSelected ? (
              <>
                <Box
                  fontWeight={'500'}
                  fontSize={'sm'}
                  data-testid="core-app-file-selector-index-box-1"
                >
                  {t('file:reached_max_file_count')}
                </Box>
              </>
            ) : (
              <>
                <Box
                  fontWeight={'500'}
                  fontSize={'sm'}
                  data-testid="core-app-file-selector-index-box-2"
                >
                  {isDragging
                    ? t('file:release_the_mouse_to_upload_the_file')
                    : t('file:select_and_drag_file_tip')}
                </Box>
                <File
                  onSelect={(files) => onSelectFile(files)}
                  data-testid="core-app-file-selector-index-file-el-1"
                />
              </>
            )}
          </MyBox>
        )}
        {canUrlUpload && (
          <Box w={'100%'} data-testid="core-app-file-selector-index-box-3">
            <InputGroup
              display={'flex'}
              alignItems={'center'}
              data-testid="core-app-file-selector-index-input-group-1"
            >
              <MyIcon
                position={'absolute'}
                left={2.5}
                name="common/addLight"
                w={'1.2rem'}
                color={'primary.600'}
                zIndex={10}
                data-testid="core-app-file-selector-index-commonadd-light-icon"
              />
              <Input
                isDisabled={isMaxSelected || disabled}
                isInvalid={isInvalid}
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                onBlur={(e) => handleAddUrl(e.target.value)}
                border={'1.5px dashed'}
                borderColor={isInvalid ? 'red.500' : 'myGray.250'}
                borderRadius={'md'}
                pl={8}
                py={1.5}
                placeholder={
                  isMaxSelected ? t('file:reached_max_file_count') : t('chat:click_to_add_url')
                }
                _hover={{
                  borderColor: isInvalid ? 'red.500' : 'myGray.300'
                }}
                _focus={{
                  borderColor: isInvalid ? 'red.500' : 'primary.600',
                  boxShadow: isInvalid ? '0 0 0 1px var(--chakra-colors-red-500)' : undefined
                }}
                data-testid="core-app-file-selector-index-input-1"
              />
            </InputGroup>
          </Box>
        )}
      </VStack>

      {/* Preview */}
      {files.length > 0 && (
        <>
          <MyDivider data-testid="core-app-file-selector-index-divider-1" />
          <VStack data-testid="core-app-file-selector-index-vstack-2">
            {files.map((file) => {
              const fileIcon =
                file.type === ChatFileTypeEnum.image
                  ? file.url || file.icon || getFileIcon(file?.name || file?.key || file?.url)
                  : getFileIcon(file?.name || file?.key || file?.url);
              return (
                <Box key={file?.id} w={'full'} data-testid="core-app-file-selector-index-box-4">
                  <HStack
                    py={1}
                    px={3}
                    bg={'white'}
                    borderRadius={'md'}
                    border={'sm'}
                    data-testid="core-app-file-selector-index-hstack-1"
                  >
                    <MyAvatar
                      src={fileIcon}
                      w={'1.2rem'}
                      data-testid="core-app-file-selector-index-myavatar-el-1"
                    />
                    <Box
                      fontSize={'sm'}
                      flex={'1 0 0'}
                      className="textEllipsis"
                      title={file?.name}
                      {...(file?.error && {
                        color: 'red.600'
                      })}
                      data-testid="core-app-file-selector-index-box-5"
                    >
                      {file?.name}
                    </Box>

                    {/* Status icon */}
                    <>
                      {!!file?.url || !!file?.error || file.process === undefined ? (
                        <HStack spacing={1} data-testid="core-app-file-selector-index-hstack-2">
                          {/* View button - 查看文件 */}
                          {file?.url && (
                            <IconButton
                              size={'xsSquare'}
                              variant={'grayGhost'}
                              aria-label={'View file'}
                              icon={
                                <MyIcon
                                  name={'common/viewLight'}
                                  w={'1rem'}
                                  data-testid="core-app-file-selector-index-icon-2"
                                />
                              }
                              onClick={() => window.open(file.url, '_blank')}
                              data-testid="core-app-file-selector-index-icon-btn-1"
                            />
                          )}
                          {/* Delete button - 只在未禁用时显示 */}
                          {!disabled && (
                            <IconButton
                              size={'xsSquare'}
                              borderRadius={'xs'}
                              variant={'transparentDanger'}
                              aria-label={'Delete file'}
                              icon={
                                <MyIcon
                                  name={'close'}
                                  w={'1rem'}
                                  data-testid="core-app-file-selector-index-icon-3"
                                />
                              }
                              onClick={() => handleDeleteFile(file?.id)}
                              data-testid="core-app-file-selector-index-icon-btn-2"
                            />
                          )}
                        </HStack>
                      ) : (
                        <HStack
                          w={'24px'}
                          h={'24px'}
                          justifyContent={'center'}
                          data-testid="core-app-file-selector-index-hstack-3"
                        >
                          <CircularProgress
                            value={file.process}
                            color="primary.600"
                            bg={'white'}
                            size={'1.2rem'}
                            data-testid="core-app-file-selector-index-circularprogress-el-1"
                          />
                        </HStack>
                      )}
                    </>
                  </HStack>
                  {file?.error && (
                    <Box
                      mt={1}
                      fontSize={'xs'}
                      color={'red.600'}
                      data-testid="core-app-file-selector-index-box-6"
                    >
                      {t(file.error)}
                    </Box>
                  )}
                </Box>
              );
            })}
          </VStack>
        </>
      )}
    </>
  );
};

export default React.memo(FileSelector);
