// 如需在当前页面直接弹窗选择文件，请使用 RefinedCollectionCard/APIFileSelectModal.tsx。(API知识库)
import { useContextSelector } from 'use-context-selector';
import { DatasetImportContext } from '../Context';
import React, { useCallback, useState } from 'react';
import dynamic from 'next/dynamic';
import Loading from '@fastgpt/web/components/common/MyLoading';
import { Box, Button, Checkbox, Flex } from '@chakra-ui/react';
import { DatasetPageContext } from '@/web/core/dataset/context/datasetPageContext';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import {
  getApiDatasetFileList,
  getApiDatasetFileListExistId
} from '@/web/core/dataset/api/apiDataset';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useTranslation } from 'next-i18next';
import { type ParentTreePathItemType } from '@fastgpt/global/common/parentFolder/type';
import FolderPath from '@/components/common/folder/Path';
import { getSourceNameIcon } from '@fastgpt/global/core/dataset/utils';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { RootCollectionId } from '@fastgpt/global/core/dataset/collection/constants';
import { type APIFileItemType } from '@fastgpt/global/core/dataset/apiDataset/type';
import SearchInput from '@fastgpt/web/components/common/Input/SearchInput';
import { useMount } from 'ahooks';

const DataProcess = dynamic(() => import('../commonProgress/DataProcess'), {
  loading: () => (
    <Loading fixed={false} data-testid="dataset-detail-import-diff-source-apidataset-loading-1" />
  )
});
const Upload = dynamic(() => import('../commonProgress/Upload'));
const PreviewData = dynamic(() => import('../commonProgress/PreviewData'));

const APIDatasetCollection = () => {
  const activeStep = useContextSelector(DatasetImportContext, (v) => v.activeStep);

  return (
    <>
      {activeStep === 0 && (
        <CustomAPIFileInput data-testid="dataset-detail-import-diff-source-apidataset-customapifilein" />
      )}
      {activeStep === 1 && (
        <DataProcess data-testid="dataset-detail-import-diff-source-apidataset-dataprocess-el-" />
      )}
      {activeStep === 2 && (
        <PreviewData data-testid="dataset-detail-import-diff-source-apidataset-previewdata-pre" />
      )}
      {activeStep === 3 && (
        <Upload data-testid="dataset-detail-import-diff-source-apidataset-upload-el-1" />
      )}
    </>
  );
};

export default React.memo(APIDatasetCollection);

const CustomAPIFileInput = () => {
  const { t } = useTranslation();
  const datasetDetail = useContextSelector(DatasetPageContext, (v) => v.datasetDetail);
  const goToNext = useContextSelector(DatasetImportContext, (v) => v.goToNext);

  const sources = useContextSelector(DatasetImportContext, (v) => v.sources);
  const setSources = useContextSelector(DatasetImportContext, (v) => v.setSources);

  const [selectFiles, setSelectFiles] = useState<APIFileItemType[]>([]);
  const [isSelectAll, setIsSelectAll] = useState(false);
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

  // Init selected files
  useMount(() => {
    const hasRootFolder = sources.some((item) => item.apiFile?.id === RootCollectionId);
    if (hasRootFolder) {
      setIsSelectAll(true);
      setSelectFiles([]);
    } else {
      setSelectFiles(sources.map((item) => item.apiFile).filter(Boolean) as APIFileItemType[]);
    }
  });

  const { runAsync: onclickNext, loading: onNextLoading } = useRequest(
    async () => {
      const finalSelectedFiles: APIFileItemType[] = await (async () => {
        if (isSelectAll) {
          return [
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
          ];
        }

        return selectFiles;
      })();

      setSources(
        finalSelectedFiles.map((item) => ({
          id: item.id,
          apiFileId: item.id,
          apiFile: item,
          createStatus: 'waiting',
          sourceName: item.name,
          icon:
            item.type === 'folder'
              ? 'common/folderFill'
              : (getSourceNameIcon({ sourceName: item.name }) as any)
        }))
      );
    },
    {
      onSuccess() {
        goToNext();
      }
    }
  );

  const handleSelectAll = useCallback(() => {
    if (parent?.parentId) return;

    if (isSelectAll) {
      // cancel the selection of the root directory
      setIsSelectAll(false);
      setSelectFiles([]);
    } else {
      // select the root directory
      setIsSelectAll(true);
      setSelectFiles([]);
    }
  }, [isSelectAll, parent?.parentId]);

  return (
    <MyBox
      isLoading={loading}
      position="relative"
      h="full"
      data-testid="dataset-detail-import-diff-source-apidataset-box-1"
    >
      <Flex
        flexDirection={'column'}
        h="full"
        data-testid="dataset-detail-import-diff-source-apidataset-flex-1"
      >
        <Flex
          justifyContent={'space-between'}
          data-testid="dataset-detail-import-diff-source-apidataset-flex-2"
        >
          <FolderPath
            forbidLastClick
            paths={paths}
            onClick={(parentId) => {
              const index = paths.findIndex((item) => item.parentId === parentId);
              if (index === -1) {
                setParent({
                  parentId: '',
                  parentName: ''
                });
                setPaths([]);
                return;
              }
              setParent(paths[index]);
              setPaths(paths.slice(0, index + 1));
            }}
            data-testid="dataset-detail-import-diff-source-apidataset-folder-path-1"
          />
          {datasetDetail?.apiDatasetServer?.apiServer && (
            <Box w={'240px'} data-testid="dataset-detail-import-diff-source-apidataset-box-1-1">
              <SearchInput
                value={searchKey}
                onChange={(e) => setSearchKey(e.target.value)}
                placeholder={t('common:core.workflow.template.Search')}
                data-testid="dataset-detail-import-diff-source-apidataset-search-1"
              />
            </Box>
          )}
        </Flex>
        <Box
          flex={1}
          overflowY="auto"
          mb={16}
          userSelect={'none'}
          data-testid="dataset-detail-import-diff-source-apidataset-box-2"
        >
          <Box ml={2} mt={3} data-testid="dataset-detail-import-diff-source-apidataset-box-3">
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
              data-testid="dataset-detail-import-diff-source-apidataset-flex-3"
            >
              {parent?.parentId ? (
                <>{t('dataset:filename')}</>
              ) : (
                <Checkbox
                  className="checkbox"
                  isChecked={isSelectAll}
                  onChange={(e) => {
                    handleSelectAll();
                  }}
                  data-testid="dataset-detail-import-diff-source-apidataset-checkbox-1"
                >
                  <Box data-testid="dataset-detail-import-diff-source-apidataset-box-4">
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
                    if ((e.target as HTMLElement).closest('.checkbox')) {
                      return;
                    }
                    if (item.hasChild) {
                      if (!canEnter) return;
                      setPaths((state) => [...state, { parentId: item.id, parentName: item.name }]);
                      return setParent({
                        parentId: item.id,
                        parentName: item.name
                      });
                    } else {
                      // when choose single file, cancel the selection of the root directory
                      if (isSelectAll) {
                        // if in root selection mode, select all files except the clicked one
                        setIsSelectAll(false);
                        setSelectFiles(fileList.filter((file) => file.id !== item.id));
                      } else {
                        // normal selection mode
                        if (isChecked) {
                          setSelectFiles((state) => state.filter((file) => file.id !== item.id));
                        } else {
                          setSelectFiles((state) => [...state, item]);
                        }
                      }
                    }
                  }}
                  data-testid="dataset-detail-import-diff-source-apidataset-flex-4"
                >
                  <Checkbox
                    className="checkbox"
                    mr={2.5}
                    isChecked={isChecked}
                    isDisabled={isExists}
                    onChange={(e) => {
                      e.stopPropagation();
                      // when choose single file, cancel the selection of the root directory
                      if (isSelectAll) {
                        // if in root selection mode, select all files except the clicked one
                        setIsSelectAll(false);
                        setSelectFiles(fileList.filter((file) => file.id !== item.id));
                      } else {
                        // normal selection mode
                        if (isChecked) {
                          setSelectFiles((state) => state.filter((file) => file.id !== item.id));
                        } else {
                          setSelectFiles((state) => [...state, item]);
                        }
                      }
                    }}
                    data-testid="dataset-detail-import-diff-source-apidataset-checkbox-2"
                  />
                  <MyIcon
                    name={
                      item.type === 'folder'
                        ? 'common/folderFill'
                        : (getSourceNameIcon({ sourceName: item.name }) as any)
                    }
                    w={'18px'}
                    mr={1.5}
                    data-testid="dataset-detail-import-diff-source-apidataset-icon-1"
                  />
                  <Box
                    fontSize={'sm'}
                    fontWeight={'medium'}
                    color={'myGray.900'}
                    data-testid="dataset-detail-import-diff-source-apidataset-box-5"
                  >
                    {item.name}
                  </Box>
                  {canEnter && (
                    <MyIcon
                      name="core/chat/chevronRight"
                      w={'18px'}
                      ml={2}
                      data-testid="dataset-detail-import-diff-source-apidataset-corechatchevron"
                    />
                  )}
                </Flex>
              );
            })}
          </Box>
        </Box>

        <Box
          position="absolute"
          display={'flex'}
          justifyContent={'end'}
          bottom={0}
          left={0}
          right={0}
          p={4}
          data-testid="dataset-detail-import-diff-source-apidataset-box-6"
        >
          <Button
            isDisabled={selectFiles.length === 0 && !isSelectAll}
            isLoading={onNextLoading}
            onClick={onclickNext}
            data-testid="dataset-detail-import-diff-source-apidataset-click-next-btn"
          >
            {selectFiles.length > 0
              ? `${t('dataset:total_num_files', { total: selectFiles.length })} | `
              : ''}
            {t('common:next_step')}
          </Button>
        </Box>
      </Flex>
    </MyBox>
  );
};
