import React from 'react';
import { Box, Flex, MenuButton, Button, Link, useDisclosure, HStack } from '@chakra-ui/react';
import {
  getDatasetCollectionPathById,
  postDatasetCollection,
  putDatasetCollectionById
} from '@/web/core/dataset/api/collection';
import { useTranslation } from 'next-i18next';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyInput from '@/components/MyInput';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useRouter } from 'next/router';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import MyMenu from '@fastgpt/web/components/common/MyMenu';
import { useEditTitle } from '@/web/common/hooks/useEditTitle';
import {
  DatasetCollectionTypeEnum,
  DatasetTypeEnum,
  DatasetTypeMap,
  DatasetStatusEnum,
  ApiDatasetTypeMap
} from '@fastgpt/global/core/dataset/constants';
import EditFolderModal, { useEditFolder } from '../../EditFolderModal';
import { TabEnum } from '../../../../pages/dataset/detail/index';
import FolderPath from '@/components/common/folder/Path';
import dynamic from 'next/dynamic';

import { ImportDataSourceEnum } from '@fastgpt/global/core/dataset/constants';
import { useContextSelector } from 'use-context-selector';
import { CollectionPageContext } from './Context';
import { DatasetPageContext } from '@/web/core/dataset/context/datasetPageContext';
import { useSystem } from '@fastgpt/web/hooks/useSystem';
import HeaderTagPopOver from './HeaderTagPopOver';
import MyBox from '@fastgpt/web/components/common/MyBox';
import Icon from '@fastgpt/web/components/common/Icon';
import MyTag from '@fastgpt/web/components/common/Tag/index';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';

const FileSourceSelector = dynamic(() => import('../Import/components/FileSourceSelector'));
const BackupImportModal = dynamic(() => import('./BackupImportModal'));
const TemplateImportModal = dynamic(() => import('./TemplateImportModal'));

const Header = ({ hasTrainingData }: { hasTrainingData: boolean }) => {
  const { t } = useTranslation();
  const { feConfigs } = useSystemStore();
  const { isPc } = useSystem();

  const datasetDetail = useContextSelector(DatasetPageContext, (v) => v.datasetDetail);

  const router = useRouter();
  const { parentId = '' } = router.query as { parentId: string };

  const {
    searchText,
    setSearchText,
    total,
    getData,
    pageNum,
    onOpenWebsiteModal,
    openDatasetSyncConfirm
  } = useContextSelector(CollectionPageContext, (v) => v);

  const { data: paths = [] } = useRequest(() => getDatasetCollectionPathById(parentId), {
    refreshDeps: [parentId],
    manual: false
  });

  const { editFolderData, setEditFolderData } = useEditFolder();
  const { onOpenModal: onOpenCreateVirtualFileModal, EditModal: EditCreateVirtualFileModal } =
    useEditTitle({
      title: t('common:dataset.Create manual collection'),
      tip: t('common:dataset.Manual collection Tip'),
      canEmpty: false
    });

  // Import collection
  const {
    isOpen: isOpenFileSourceSelector,
    onOpen: onOpenFileSourceSelector,
    onClose: onCloseFileSourceSelector
  } = useDisclosure();
  // Backup import modal
  const {
    isOpen: isOpenBackupImportModal,
    onOpen: onOpenBackupImportModal,
    onClose: onCloseBackupImportModal
  } = useDisclosure();
  // Template import modal
  const {
    isOpen: isOpenTemplateImportModal,
    onOpen: onOpenTemplateImportModal,
    onClose: onCloseTemplateImportModal
  } = useDisclosure();

  const { runAsync: onCreateCollection } = useRequest(
    async ({
      name,
      type
    }: {
      name: string;
      type: DatasetCollectionTypeEnum.folder | DatasetCollectionTypeEnum.virtual;
    }) => {
      const id = await postDatasetCollection({
        parentId,
        datasetId: datasetDetail._id,
        name,
        type
      });
      return id;
    },
    {
      onSuccess() {
        getData(pageNum);
      },
      successToast: t('common:create_success'),
      errorToast: t('common:create_failed')
    }
  );

  const isWebSite = datasetDetail?.type === DatasetTypeEnum.websiteDataset;

  return (
    <MyBox
      display={['block', 'flex']}
      alignItems={'center'}
      gap={2}
      data-testid="dataset-detail-collection-card-header-box-1"
    >
      <HStack flex={1} data-testid="dataset-detail-collection-card-header-hstack-1">
        <Box
          flex={1}
          fontWeight={'500'}
          color={'myGray.900'}
          whiteSpace={'nowrap'}
          data-testid="dataset-detail-collection-card-header-box-1-1"
        >
          <FolderPath
            paths={paths.map((path, i) => ({
              parentId: path.parentId,
              parentName: i === paths.length - 1 ? `${path.parentName}` : path.parentName
            }))}
            FirstPathDom={
              <Flex
                flexDir={'column'}
                justify={'center'}
                h={'100%'}
                fontSize={isWebSite ? 'sm' : 'md'}
                fontWeight={'500'}
                color={'myGray.600'}
                data-testid="dataset-detail-collection-card-header-flex-1"
              >
                <Flex align={'center'} data-testid="dataset-detail-collection-card-header-flex-2">
                  {!isWebSite && (
                    <MyIcon
                      name="common/list"
                      mr={2}
                      w={'20px'}
                      color={'black'}
                      data-testid="dataset-detail-collection-card-header-commonlist-icon"
                    />
                  )}
                  {t(DatasetTypeMap[datasetDetail?.type]?.collectionLabel as any)}({total})
                </Flex>
                {/* Website sync */}
                {datasetDetail?.websiteConfig?.url && (
                  <Flex
                    fontSize={'mini'}
                    data-testid="dataset-detail-collection-card-header-flex-3"
                  >
                    <Box data-testid="dataset-detail-collection-card-header-box-2">
                      {t('common:core.dataset.website.Base Url')}:
                    </Box>
                    <Link
                      className="textEllipsis"
                      maxW={'300px'}
                      href={datasetDetail.websiteConfig.url}
                      target="_blank"
                      color={'blue.700'}
                      data-testid="dataset-detail-collection-card-header-link-1"
                    >
                      {datasetDetail.websiteConfig.url}
                    </Link>
                  </Flex>
                )}
              </Flex>
            }
            onClick={(e) => {
              router.replace({
                query: {
                  ...router.query,
                  parentId: e
                }
              });
            }}
          />
        </Box>

        {/* search input */}
        {isPc && (
          <MyInput
            maxW={'250px'}
            flex={1}
            size={'sm'}
            h={'36px'}
            placeholder={t('common:Search') || ''}
            value={searchText}
            leftIcon={
              <MyIcon
                name="common/searchLight"
                position={'absolute'}
                w={'16px'}
                color={'myGray.500'}
                data-testid="dataset-detail-collection-card-header-commonsearch-light-i"
              />
            }
            onChange={(e) => {
              setSearchText(e.target.value);
            }}
          />
        )}

        {/* Tag */}
        {datasetDetail.type !== DatasetTypeEnum.websiteDataset &&
          datasetDetail.permission.hasWritePer &&
          feConfigs?.isPlus && (
            <HeaderTagPopOver data-testid="dataset-detail-collection-card-header-headertagpopover-pop" />
          )}
      </HStack>

      {/* diff collection button */}
      {datasetDetail.permission.hasWritePer && (
        <Box mt={[3, 0]} data-testid="dataset-detail-collection-card-header-box-3">
          {datasetDetail?.type === DatasetTypeEnum.dataset && (
            <MyMenu
              offset={[0, 5]}
              Button={
                <MenuButton
                  _hover={{
                    color: 'primary.500'
                  }}
                  fontSize={['sm', 'md']}
                  data-testid="dataset-detail-collection-card-header-menu-btn-1"
                >
                  <Flex
                    px={3.5}
                    py={2}
                    borderRadius={'sm'}
                    cursor={'pointer'}
                    bg={'primary.500'}
                    overflow={'hidden'}
                    color={'white'}
                    data-testid="dataset-detail-collection-card-header-flex-4"
                  >
                    <Flex
                      h={'20px'}
                      alignItems={'center'}
                      data-testid="dataset-detail-collection-card-header-flex-5"
                    >
                      <MyIcon
                        name={'common/folderImport'}
                        mr={2}
                        w={'18px'}
                        h={'18px'}
                        color={'white'}
                        data-testid="dataset-detail-collection-card-header-icon-1"
                      />
                    </Flex>
                    <Box
                      h={'20px'}
                      fontSize={'sm'}
                      fontWeight={'500'}
                      data-testid="dataset-detail-collection-card-header-box-4"
                    >
                      {t('common:dataset.collections.Create And Import')}
                    </Box>
                  </Flex>
                </MenuButton>
              }
              menuList={[
                {
                  children: [
                    {
                      label: (
                        <Flex data-testid="dataset-detail-collection-card-header-flex-6">
                          <MyIcon
                            name={'common/folderFill'}
                            w={'20px'}
                            mr={2}
                            data-testid="dataset-detail-collection-card-header-icon-2"
                          />
                          {t('common:Folder')}
                        </Flex>
                      ),
                      onClick: () => setEditFolderData({})
                    },
                    {
                      label: (
                        <Flex data-testid="dataset-detail-collection-card-header-flex-7">
                          <MyIcon
                            name={'core/dataset/fileCollection'}
                            mr={2}
                            w={'20px'}
                            data-testid="dataset-detail-collection-card-header-icon-3"
                          />
                          {t('common:core.dataset.Text collection')}
                        </Flex>
                      ),
                      onClick: onOpenFileSourceSelector
                    },
                    ...(feConfigs?.isPlus
                      ? [
                          {
                            label: (
                              <Flex data-testid="dataset-detail-collection-card-header-flex-8">
                                <MyIcon
                                  name={'image'}
                                  mr={2}
                                  w={'20px'}
                                  data-testid="dataset-detail-collection-card-header-icon-4"
                                />
                                {t('dataset:core.dataset.Image collection')}
                              </Flex>
                            ),
                            onClick: () =>
                              router.replace({
                                query: {
                                  ...router.query,
                                  currentTab: TabEnum.import,
                                  source: ImportDataSourceEnum.imageDataset
                                }
                              })
                          }
                        ]
                      : []),

                    {
                      label: (
                        <Flex data-testid="dataset-detail-collection-card-header-flex-9">
                          <MyIcon
                            name={'core/dataset/manualCollection'}
                            mr={2}
                            w={'20px'}
                            data-testid="dataset-detail-collection-card-header-icon-5"
                          />
                          {t('dataset:empty_collection')}
                        </Flex>
                      ),
                      onClick: () => {
                        onOpenCreateVirtualFileModal({
                          defaultVal: '',
                          onSuccess: (name) =>
                            onCreateCollection({ name, type: DatasetCollectionTypeEnum.virtual })
                        });
                      }
                    }
                  ]
                },
                {
                  children: [
                    {
                      label: (
                        <Flex data-testid="dataset-detail-collection-card-header-flex-10">
                          <MyIcon
                            name={'common/layer'}
                            w={'20px'}
                            mr={2}
                            data-testid="dataset-detail-collection-card-header-icon-6"
                          />
                          {t('dataset:template_dataset')}
                        </Flex>
                      ),
                      onClick: onOpenTemplateImportModal
                    },
                    {
                      label: (
                        <Flex data-testid="dataset-detail-collection-card-header-flex-11">
                          <MyIcon
                            name={'backup'}
                            mr={2}
                            w={'20px'}
                            data-testid="dataset-detail-collection-card-header-icon-7"
                          />
                          {t('dataset:backup_dataset')}
                        </Flex>
                      ),
                      onClick: onOpenBackupImportModal
                    }
                  ]
                }
              ]}
            />
          )}
          {datasetDetail?.type === DatasetTypeEnum.websiteDataset && (
            <>
              {datasetDetail?.websiteConfig?.url ? (
                <>
                  {datasetDetail.status === DatasetStatusEnum.active && (
                    <HStack gap={2} data-testid="dataset-detail-collection-card-header-hstack-2">
                      <Button
                        onClick={onOpenWebsiteModal}
                        leftIcon={
                          <Icon
                            name="change"
                            w={'1rem'}
                            data-testid="dataset-detail-collection-card-header-change-icon"
                          />
                        }
                        data-testid="dataset-detail-collection-card-header-open-website-modal-b"
                      >
                        {t('dataset:params_config')}
                      </Button>
                      {!hasTrainingData && feConfigs?.isPlus && (
                        <Button
                          variant={'whitePrimary'}
                          onClick={openDatasetSyncConfirm}
                          leftIcon={
                            <Icon
                              name="common/confirm/restoreTip"
                              w={'1rem'}
                              data-testid="dataset-detail-collection-card-header-commonconfirmresto-i"
                            />
                          }
                          data-testid="dataset-detail-collection-card-header-open-dataset-sync-co"
                        >
                          {t('dataset:immediate_sync')}
                        </Button>
                      )}
                    </HStack>
                  )}
                  {datasetDetail.status === DatasetStatusEnum.syncing && (
                    <MyTag
                      colorSchema="purple"
                      showDot
                      px={3}
                      h={'36px'}
                      DotStyles={{
                        w: '8px',
                        h: '8px',
                        animation: 'zoomStopIcon 0.5s infinite alternate'
                      }}
                      data-testid="dataset-detail-collection-card-header-tag-1"
                    >
                      {t('common:core.dataset.status.syncing')}
                    </MyTag>
                  )}
                  {datasetDetail.status === DatasetStatusEnum.waiting && (
                    <MyTag
                      colorSchema="gray"
                      showDot
                      px={3}
                      h={'36px'}
                      DotStyles={{
                        w: '8px',
                        h: '8px',
                        animation: 'zoomStopIcon 0.5s infinite alternate'
                      }}
                      data-testid="dataset-detail-collection-card-header-tag-2"
                    >
                      {t('common:core.dataset.status.waiting')}
                    </MyTag>
                  )}
                  {datasetDetail.status === DatasetStatusEnum.error && (
                    <MyTag
                      colorSchema="red"
                      showDot
                      px={3}
                      h={'36px'}
                      data-testid="dataset-detail-collection-card-header-tag-3"
                    >
                      <HStack
                        spacing={1}
                        data-testid="dataset-detail-collection-card-header-hstack-3"
                      >
                        <Box data-testid="dataset-detail-collection-card-header-box-5">
                          {t('dataset:status_error')}
                        </Box>
                        <QuestionTip
                          color={'red.500'}
                          label={datasetDetail.errorMsg}
                          data-testid="dataset-detail-collection-card-header-question-tip-1"
                        />
                      </HStack>
                    </MyTag>
                  )}
                </>
              ) : (
                <Button
                  onClick={onOpenWebsiteModal}
                  leftIcon={
                    <Icon
                      name="common/setting"
                      w={'18px'}
                      data-testid="dataset-detail-collection-card-header-commonsetting-icon"
                    />
                  }
                  data-testid="dataset-detail-collection-card-header-open-website-modal-b-1"
                >
                  {t('common:core.dataset.Set Website Config')}
                </Button>
              )}
            </>
          )}
          {datasetDetail?.type === DatasetTypeEnum.externalFile && (
            <MyMenu
              offset={[0, 5]}
              Button={
                <MenuButton
                  _hover={{
                    color: 'primary.500'
                  }}
                  fontSize={['sm', 'md']}
                  data-testid="dataset-detail-collection-card-header-menu-btn-2"
                >
                  <Flex
                    px={3.5}
                    py={2}
                    borderRadius={'sm'}
                    cursor={'pointer'}
                    bg={'primary.500'}
                    overflow={'hidden'}
                    color={'white'}
                    data-testid="dataset-detail-collection-card-header-flex-12"
                  >
                    <Flex
                      h={'20px'}
                      alignItems={'center'}
                      data-testid="dataset-detail-collection-card-header-flex-13"
                    >
                      <MyIcon
                        name={'common/folderImport'}
                        mr={2}
                        w={'18px'}
                        h={'18px'}
                        color={'white'}
                        data-testid="dataset-detail-collection-card-header-icon-8"
                      />
                    </Flex>
                    <Box
                      h={'20px'}
                      fontSize={'sm'}
                      fontWeight={'500'}
                      data-testid="dataset-detail-collection-card-header-box-6"
                    >
                      {t('common:dataset.collections.Create And Import')}
                    </Box>
                  </Flex>
                </MenuButton>
              }
              menuList={[
                {
                  children: [
                    {
                      label: (
                        <Flex data-testid="dataset-detail-collection-card-header-flex-14">
                          <MyIcon
                            name={'common/folderFill'}
                            w={'20px'}
                            mr={2}
                            data-testid="dataset-detail-collection-card-header-icon-9"
                          />
                          {t('common:Folder')}
                        </Flex>
                      ),
                      onClick: () => setEditFolderData({})
                    },
                    {
                      label: (
                        <Flex data-testid="dataset-detail-collection-card-header-flex-15">
                          <MyIcon
                            name={'core/dataset/fileCollection'}
                            mr={2}
                            w={'20px'}
                            data-testid="dataset-detail-collection-card-header-icon-10"
                          />
                          {t('common:core.dataset.Text collection')}
                        </Flex>
                      ),
                      onClick: () =>
                        router.replace({
                          query: {
                            ...router.query,
                            currentTab: TabEnum.import,
                            source: ImportDataSourceEnum.externalFile
                          }
                        })
                    }
                  ]
                }
              ]}
            />
          )}
          {/* apiDataset */}
          {datasetDetail?.type && ApiDatasetTypeMap[datasetDetail.type] && (
            <>
              {datasetDetail.status === DatasetStatusEnum.active && (
                <HStack gap={2} data-testid="dataset-detail-collection-card-header-hstack-4">
                  <Flex
                    px={3.5}
                    py={2}
                    borderRadius={'sm'}
                    cursor={'pointer'}
                    bg={'primary.500'}
                    overflow={'hidden'}
                    color={'white'}
                    onClick={() =>
                      router.replace({
                        query: {
                          ...router.query,
                          currentTab: TabEnum.import,
                          source: ImportDataSourceEnum.apiDataset
                        }
                      })
                    }
                    data-testid="dataset-detail-collection-card-header-flex-16"
                  >
                    <Flex
                      h={'20px'}
                      alignItems={'center'}
                      data-testid="dataset-detail-collection-card-header-flex-17"
                    >
                      <MyIcon
                        name={'common/folderImport'}
                        mr={2}
                        w={'18px'}
                        h={'18px'}
                        color={'white'}
                        data-testid="dataset-detail-collection-card-header-icon-11"
                      />
                    </Flex>
                    <Box
                      h={'20px'}
                      fontSize={'sm'}
                      fontWeight={'500'}
                      data-testid="dataset-detail-collection-card-header-box-7"
                    >
                      {t('dataset:add_file')}
                    </Box>
                  </Flex>
                  {!hasTrainingData && feConfigs?.isPlus && (
                    <Button
                      variant={'whitePrimary'}
                      onClick={openDatasetSyncConfirm}
                      leftIcon={
                        <Icon
                          name="common/confirm/restoreTip"
                          w={'1rem'}
                          data-testid="dataset-detail-collection-card-header-commonconfirmresto-i-1"
                        />
                      }
                      data-testid="dataset-detail-collection-card-header-open-dataset-sync-co-1"
                    >
                      {t('dataset:immediate_sync')}
                    </Button>
                  )}
                </HStack>
              )}
              {datasetDetail.status === DatasetStatusEnum.syncing && (
                <MyTag
                  colorSchema="purple"
                  showDot
                  px={3}
                  h={'36px'}
                  DotStyles={{
                    w: '8px',
                    h: '8px',
                    animation: 'zoomStopIcon 0.5s infinite alternate'
                  }}
                  data-testid="dataset-detail-collection-card-header-tag-4"
                >
                  {t('common:core.dataset.status.syncing')}
                </MyTag>
              )}
              {datasetDetail.status === DatasetStatusEnum.waiting && (
                <MyTag
                  colorSchema="gray"
                  showDot
                  px={3}
                  h={'36px'}
                  DotStyles={{
                    w: '8px',
                    h: '8px',
                    animation: 'zoomStopIcon 0.5s infinite alternate'
                  }}
                  data-testid="dataset-detail-collection-card-header-tag-5"
                >
                  {t('common:core.dataset.status.waiting')}
                </MyTag>
              )}
              {datasetDetail.status === DatasetStatusEnum.error && (
                <MyTag
                  colorSchema="red"
                  showDot
                  px={3}
                  h={'36px'}
                  data-testid="dataset-detail-collection-card-header-tag-6"
                >
                  <HStack spacing={1} data-testid="dataset-detail-collection-card-header-hstack-5">
                    <Box data-testid="dataset-detail-collection-card-header-box-8">
                      {t('dataset:status_error')}
                    </Box>
                    <QuestionTip
                      color={'red.500'}
                      label={datasetDetail.errorMsg}
                      data-testid="dataset-detail-collection-card-header-question-tip-2"
                    />
                  </HStack>
                </MyTag>
              )}
            </>
          )}
        </Box>
      )}

      {/* modal */}
      {!!editFolderData && (
        <EditFolderModal
          onClose={() => setEditFolderData(undefined)}
          editCallback={async (name) => {
            try {
              if (editFolderData.id) {
                await putDatasetCollectionById({
                  id: editFolderData.id,
                  name
                });
                getData(pageNum);
              } else {
                onCreateCollection({
                  name,
                  type: DatasetCollectionTypeEnum.folder
                });
              }
            } catch (error) {
              return Promise.reject(error);
            }
          }}
          isEdit={!!editFolderData.id}
          name={editFolderData.name}
          data-testid="dataset-detail-collection-card-header-editfoldermodal-moda"
        />
      )}
      <EditCreateVirtualFileModal
        iconSrc={'modal/manualDataset'}
        closeBtnText={t('common:Cancel')}
        data-testid="dataset-detail-collection-card-header-editcreatevirtualfil"
      />
      {isOpenFileSourceSelector && (
        <FileSourceSelector
          onClose={onCloseFileSourceSelector}
          data-testid="dataset-detail-collection-card-header-filesourceselector-s"
        />
      )}
      {isOpenBackupImportModal && (
        <BackupImportModal
          onFinish={() => {
            getData(1);
          }}
          onClose={onCloseBackupImportModal}
          data-testid="dataset-detail-collection-card-header-backupimportmodal-mo"
        />
      )}
      {isOpenTemplateImportModal && (
        <TemplateImportModal
          onFinish={() => {
            getData(1);
          }}
          onClose={onCloseTemplateImportModal}
          data-testid="dataset-detail-collection-card-header-templateimportmodal-"
        />
      )}
    </MyBox>
  );
};

export default Header;
