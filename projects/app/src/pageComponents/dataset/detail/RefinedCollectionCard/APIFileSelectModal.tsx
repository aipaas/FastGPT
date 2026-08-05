import React, { useCallback, useState } from 'react';
import { Box, Button, Checkbox, Flex, SimpleGrid, Text, VStack } from '@chakra-ui/react';
import { useContextSelector } from 'use-context-selector';
import { DatasetPageContext } from '@/web/core/dataset/context/datasetPageContext';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import {
  getApiDatasetFileList,
  getApiDatasetFileListExistId
} from '@/web/core/dataset/api/apiDataset';
import { postCreateDatasetApiDatasetCollectionV2 } from '@/web/core/dataset/api/collection';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useTranslation } from 'next-i18next';
import { type ParentTreePathItemType } from '@fastgpt/global/common/parentFolder/type';
import FolderPath from '@/components/common/folder/Path';
import { getSourceNameIcon } from '@fastgpt/global/core/dataset/utils';
import MyBox from '@fastgpt/web/components/common/MyBox';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { RootCollectionId } from '@fastgpt/global/core/dataset/collection/constants';
import { type APIFileItemType } from '@fastgpt/global/core/dataset/apiDataset/type';
import SearchInput from '@fastgpt/web/components/common/Input/SearchInput';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { defaultFormData } from '../Import/Context';
import { FileSelectMode, type FileSelectModeType } from '../constants';

type Props = {
  isOpen: boolean;
  onClose: () => void;
  parentId: string;
  onSuccess: () => void;
};

const APIFileSelectModal = ({ isOpen, onClose, parentId, onSuccess }: Props) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const datasetDetail = useContextSelector(DatasetPageContext, (v) => v.datasetDetail);

  const [selectFiles, setSelectFiles] = useState<APIFileItemType[]>([]);
  const [isSelectAll, setIsSelectAll] = useState(false);
  const [fileMode, setFileMode] = useState<FileSelectModeType>(FileSelectMode.All);
  const [parent, setParent] = useState<ParentTreePathItemType>({
    parentId: '',
    parentName: ''
  });
  const [paths, setPaths] = useState<ParentTreePathItemType[]>([]);
  const [searchKey, setSearchKey] = useState('');

  const { data: fileList = [], loading } = useRequest(
    async () => {
      return getApiDatasetFileList({
        datasetId: datasetDetail._id,
        parentId: parent?.parentId,
        searchKey: searchKey
      });
    },
    {
      refreshDeps: [
        datasetDetail._id,
        datasetDetail.apiDatasetServer?.apiServer,
        parent,
        searchKey
      ],
      throttleWait: 500,
      manual: false
    }
  );

  const { data: existIdList = new Set() } = useRequest(
    async () => {
      return new Set<string>(await getApiDatasetFileListExistId({ datasetId: datasetDetail._id }));
    },
    {
      manual: false
    }
  );

  const { runAsync: onclickSubmit, loading: onSubmitLoading } = useRequest(
    async () => {
      const finalSelectedFiles: APIFileItemType[] =
        fileMode === FileSelectMode.All || isSelectAll
          ? [
              {
                id: RootCollectionId,
                rawId: RootCollectionId,
                parentId: '',
                name: 'ROOT_FOLDER',
                type: 'folder',
                hasChild: true,
                updateTime: new Date(),
                createTime: new Date()
              }
            ]
          : selectFiles;

      await postCreateDatasetApiDatasetCollectionV2({
        ...defaultFormData,
        parentId,
        datasetId: datasetDetail._id,
        apiFiles: finalSelectedFiles
      });
    },
    {
      onSuccess() {
        toast({
          title: t('common:core.dataset.import.import_success'),
          status: 'success'
        });
        onSuccess();
        onClose();
      },
      onError(error: any) {
        toast({
          title: error.message || t('file:upload_failed'),
          status: 'error'
        });
      }
    }
  );

  const handleSelectAll = useCallback(() => {
    if (parent?.parentId) return;
    setIsSelectAll((prev) => !prev);
    setSelectFiles([]);
  }, [parent?.parentId]);

  return (
    <MyModal
      title={t('dataset:import_select_api_file')}
      isOpen={isOpen}
      onClose={onClose}
      w={'600px'}
      isCentered
      data-testid="dataset-detail-refined-collection-card-apifile-select-modal-"
    >
      <MyBox
        isLoading={loading}
        data-testid="dataset-detail-refined-collection-card-apifile-select-m-2"
      >
        <Flex
          flexDirection={'column'}
          h={fileMode === FileSelectMode.Partial ? '547px' : 'auto'}
          py={2}
          px={4}
          data-testid="dataset-detail-refined-collection-card-apifile-select-m-3"
        >
          {/* 全部文件 / 部分文件 切换卡片 */}
          <SimpleGrid
            columns={2}
            spacing={4}
            mb={4}
            flexShrink={0}
            data-testid="dataset-detail-refined-collection-card-apifile-select-m-4"
          >
            <Box
              border="1px solid"
              borderColor={fileMode === FileSelectMode.All ? 'primary.600' : 'myGray.200'}
              borderRadius="md"
              px={3}
              py={2.5}
              cursor="pointer"
              onClick={() => {
                setFileMode(FileSelectMode.All);
                setSelectFiles([]);
                setIsSelectAll(false);
              }}
              transition="all 0.2s"
              bg={fileMode === FileSelectMode.All ? 'primary.50' : 'transparent'}
              _hover={{ borderColor: 'primary.300' }}
              data-testid="dataset-detail-refined-collection-card-apifile-select-m-5"
            >
              <VStack
                align="start"
                spacing={1}
                data-testid="dataset-detail-refined-collection-card-apifile-select-m-6"
              >
                <Text
                  fontWeight="medium"
                  fontSize="14px"
                  color="myGray.900"
                  data-testid="dataset-detail-refined-collection-card-apifile-select-m-7"
                >
                  {t('dataset:all_files')}
                </Text>
                <Text
                  fontSize="12px"
                  color="myGray.500"
                  data-testid="dataset-detail-refined-collection-card-apifile-select-m-8"
                >
                  {t('dataset:all_files_desc')}
                </Text>
              </VStack>
            </Box>

            <Box
              border="1px solid"
              borderColor={fileMode === FileSelectMode.Partial ? 'primary.600' : 'myGray.200'}
              borderRadius="md"
              px={3}
              py={2.5}
              cursor="pointer"
              onClick={() => setFileMode(FileSelectMode.Partial)}
              transition="all 0.2s"
              bg={fileMode === FileSelectMode.Partial ? 'primary.50' : 'transparent'}
              _hover={{ borderColor: 'primary.300' }}
              data-testid="dataset-detail-refined-collection-card-apifile-select-m-9"
            >
              <VStack
                align="start"
                spacing={1}
                data-testid="dataset-detail-refined-collection-card-apifile-select-m-10"
              >
                <Text
                  fontWeight="medium"
                  fontSize="14px"
                  color="myGray.900"
                  data-testid="dataset-detail-refined-collection-card-apifile-select-m-11"
                >
                  {t('dataset:partial_files')}
                </Text>
                <Text
                  fontSize="12px"
                  color="myGray.500"
                  data-testid="dataset-detail-refined-collection-card-apifile-select-m-12"
                >
                  {t('dataset:partial_files_desc')}
                </Text>
              </VStack>
            </Box>
          </SimpleGrid>

          {/* 部分文件模式：显示文件导航和文件列表 */}
          {fileMode === FileSelectMode.Partial && (
            <>
              <Flex
                justifyContent={'space-between'}
                mb={2}
                flexShrink={0}
                data-testid="dataset-detail-refined-collection-card-apifile-select-m-13"
              >
                <FolderPath
                  forbidLastClick
                  paths={paths}
                  onClick={(clickedParentId) => {
                    const index = paths.findIndex((item) => item.parentId === clickedParentId);
                    if (index === -1) {
                      setParent({ parentId: '', parentName: '' });
                      setPaths([]);
                      return;
                    }
                    setParent(paths[index]);
                    setPaths(paths.slice(0, index + 1));
                  }}
                  data-testid="dataset-detail-refined-collection-card-apifile-select-m-14"
                />
                {datasetDetail?.apiDatasetServer?.apiServer && (
                  <Box
                    w={'240px'}
                    data-testid="dataset-detail-refined-collection-card-apifile-select-m-15"
                  >
                    <SearchInput
                      value={searchKey}
                      onChange={(e) => setSearchKey(e.target.value)}
                      placeholder={t('common:core.workflow.template.Search')}
                      data-testid="dataset-detail-refined-collection-card-apifile-select-m-16"
                    />
                  </Box>
                )}
              </Flex>

              <Box
                overflowY="auto"
                flex={'1 1 0'}
                mb={4}
                userSelect={'none'}
                data-testid="dataset-detail-refined-collection-card-apifile-select-m-17"
              >
                <Box data-testid="dataset-detail-refined-collection-card-apifile-select-m-18">
                  <Flex
                    alignItems={'center'}
                    py={3}
                    cursor={'pointer'}
                    bg={'myGray.50'}
                    pl={7}
                    rounded={'8px'}
                    fontSize={'sm'}
                    fontWeight={'medium'}
                    color={'myGray.900'}
                    data-testid="dataset-detail-refined-collection-card-apifile-select-m-19"
                  >
                    {parent?.parentId ? (
                      <>{t('dataset:filename')}</>
                    ) : (
                      <Checkbox
                        className="checkbox"
                        isChecked={isSelectAll}
                        onChange={handleSelectAll}
                        data-testid="dataset-detail-refined-collection-card-apifile-select-m-20"
                      >
                        <Box data-testid="dataset-detail-refined-collection-card-apifile-select-m-21">
                          {t('dataset:Select_all')}
                        </Box>
                      </Checkbox>
                    )}
                  </Flex>

                  {fileList.map((item) => {
                    const isExists = existIdList.has(item.id);
                    const isChecked =
                      isExists || selectFiles.some((file) => file.id === item.id) || isSelectAll;
                    const canEnter = item.hasChild && !isChecked;

                    return (
                      <Flex
                        key={item.id}
                        py={3}
                        _hover={{ bg: 'primary.50' }}
                        pl={7}
                        cursor={'pointer'}
                        onClick={(e) => {
                          if ((e.target as HTMLElement).closest('.checkbox')) return;
                          if (item.hasChild) {
                            if (!canEnter) return;
                            setPaths((state) => [
                              ...state,
                              { parentId: item.id, parentName: item.name }
                            ]);
                            return setParent({ parentId: item.id, parentName: item.name });
                          } else {
                            if (isSelectAll) {
                              setIsSelectAll(false);
                              setSelectFiles(fileList.filter((file) => file.id !== item.id));
                            } else {
                              if (isChecked) {
                                setSelectFiles((state) =>
                                  state.filter((file) => file.id !== item.id)
                                );
                              } else {
                                setSelectFiles((state) => [...state, item]);
                              }
                            }
                          }
                        }}
                        data-testid="dataset-detail-refined-collection-card-apifile-select-m-22"
                      >
                        <Checkbox
                          className="checkbox"
                          mr={2.5}
                          isChecked={isChecked}
                          isDisabled={isExists}
                          onChange={(e) => {
                            e.stopPropagation();
                            if (isSelectAll) {
                              setIsSelectAll(false);
                              setSelectFiles(fileList.filter((file) => file.id !== item.id));
                            } else {
                              if (isChecked) {
                                setSelectFiles((state) =>
                                  state.filter((file) => file.id !== item.id)
                                );
                              } else {
                                setSelectFiles((state) => [...state, item]);
                              }
                            }
                          }}
                          data-testid="dataset-detail-refined-collection-card-apifile-select-m-23"
                        />
                        <MyIcon
                          name={
                            item.type === 'folder'
                              ? 'common/folderFill'
                              : (getSourceNameIcon({ sourceName: item.name }) as any)
                          }
                          w={'18px'}
                          mr={1.5}
                          data-testid="dataset-detail-refined-collection-card-apifile-select-m-24"
                        />
                        <Box
                          fontSize={'sm'}
                          fontWeight={'medium'}
                          color={'myGray.900'}
                          data-testid="dataset-detail-refined-collection-card-apifile-select-m-25"
                        >
                          {item.name}
                        </Box>
                        {canEnter && (
                          <MyIcon
                            name="core/chat/chevronRight"
                            w={'18px'}
                            ml={2}
                            data-testid="dataset-detail-refined-collection-card-apifile-select-m-26"
                          />
                        )}
                      </Flex>
                    );
                  })}
                </Box>
              </Box>
            </>
          )}

          <Box
            display={'flex'}
            justifyContent={'end'}
            flexShrink={0}
            pt={3}
            data-testid="dataset-detail-refined-collection-card-apifile-select-m-27"
          >
            <Button
              variant="outline"
              mr={3}
              onClick={onClose}
              data-testid="dataset-detail-refined-collection-card-apifile-select-m-28"
            >
              {t('common:Cancel')}
            </Button>
            <Button
              isDisabled={
                fileMode === FileSelectMode.Partial && selectFiles.length === 0 && !isSelectAll
              }
              isLoading={onSubmitLoading}
              onClick={onclickSubmit}
              data-testid="dataset-detail-refined-collection-card-apifile-select-m-29"
            >
              {fileMode === FileSelectMode.Partial && selectFiles.length > 0
                ? `${t('dataset:total_num_files', { total: selectFiles.length })} | `
                : ''}
              {t('common:Confirm')}
            </Button>
          </Box>
        </Flex>
      </MyBox>
    </MyModal>
  );
};

export default APIFileSelectModal;
