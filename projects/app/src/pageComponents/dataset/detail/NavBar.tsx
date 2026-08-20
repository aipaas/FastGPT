import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'next-i18next';
import { Box, Button, Flex, Grid } from '@chakra-ui/react';
import { useRouter } from 'next/router';
import { useContextSelector } from 'use-context-selector';
import { DatasetPageContext } from '@/web/core/dataset/context/datasetPageContext';
import { MyTabs } from '@fastgpt/web/components/common/MyTabs';
import LightRowTabs from '@fastgpt/web/components/common/Tabs/LightRowTabs';
import { useSystem } from '@fastgpt/web/hooks/useSystem';
import FolderPath from '@/components/common/folder/Path';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { isDatabaseDataset } from '@/pageComponents/dataset/utils/index';
import {
  DatasetTypeEnum,
  DatasetCollectionTypeEnum,
  DatasetCollectionDataProcessModeEnum,
  ApiDatasetTypeMap
} from '@fastgpt/global/core/dataset/constants';
import { getDatasetCollectionPathById, getDatasetCollectionById } from '@/web/core/dataset/api';
import { getCollectionSource } from '@/web/core/dataset/api/collection';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import dynamic from 'next/dynamic';
import { CollectionPageContext } from './CollectionCard/Context';
import ChunkSettingModal from '@/pageComponents/dataset/detail/RefinedCollectionCard/ChunkSettingModal';

const CollectionNavActions = dynamic(
  () => import('@/pageComponents/dataset/detail/RefinedCollectionCard/CollectionNavActions')
);

export enum TabEnum {
  dataCard = 'dataCard',
  fileDataCard = 'fileDataCard',
  collectionCard = 'collectionCard',
  test = 'test',
  info = 'info',
  import = 'import',
  synonym = 'synonym'
}

const NavBar = ({ currentTab }: { currentTab: TabEnum }) => {
  const { t } = useTranslation();
  const router = useRouter();
  const query = router.query;
  const { isPc } = useSystem();
  const { toast } = useToast();
  const { datasetDetail, paths } = useContextSelector(DatasetPageContext, (v) => v);
  const { parentId = '', collectionId = '' } = router.query as {
    parentId: string;
    collectionId: string;
  };

  const { data: collectionPaths = [] } = useRequest(() => getDatasetCollectionPathById(parentId), {
    refreshDeps: [parentId],
    manual: false,
    ready: currentTab === TabEnum.collectionCard
  });

  const { data: dataCardCollectionPaths = [] } = useRequest(
    () => getDatasetCollectionPathById(collectionId),
    {
      refreshDeps: [collectionId],
      manual: false,
      ready: [TabEnum.dataCard, TabEnum.fileDataCard].includes(currentTab)
    }
  );

  // dataset list folder ancestor IDs, used to distinguish list-folder clicks from collection-folder clicks
  const datasetListFolderIds = useMemo(
    () =>
      new Set(
        paths
          .slice(0, -1)
          .map((p) => p.parentId)
          .filter(Boolean) as string[]
      ),
    [paths]
  );

  const combinedCollectionPaths = useMemo(
    () => [
      ...paths.slice(0, -1),
      { parentId: datasetDetail._id, parentName: datasetDetail.name },
      ...collectionPaths
    ],
    [paths, datasetDetail._id, datasetDetail.name, collectionPaths]
  );

  const dataCardPaths = useMemo(
    () => [
      ...paths.slice(0, -1),
      { parentId: datasetDetail._id, parentName: datasetDetail.name },
      ...dataCardCollectionPaths
    ],
    [paths, datasetDetail._id, datasetDetail.name, dataCardCollectionPaths]
  );

  const isDataCardTab = [TabEnum.dataCard, TabEnum.fileDataCard].includes(currentTab);

  const { data: collection } = useRequest(() => getDatasetCollectionById(collectionId), {
    refreshDeps: [collectionId],
    manual: false,
    ready: isDataCardTab
  });

  const [showChunkSetting, setShowChunkSetting] = useState(false);
  const canWrite = datasetDetail.permission.hasWritePer;
  // 分块设置显示条件：
  // - 通用知识库 AddFileModal 上传文件(file)/读取网页(link)
  // - 第三方知识库(apiDataset/feishu/yuque)的 apiFile
  // 均排除 FAQ/template 与图片
  const canShowChunkSetting =
    ((datasetDetail.type === DatasetTypeEnum.dataset &&
      (collection?.type === DatasetCollectionTypeEnum.file ||
        collection?.type === DatasetCollectionTypeEnum.link)) ||
      (!!ApiDatasetTypeMap[datasetDetail.type] &&
        collection?.type === DatasetCollectionTypeEnum.apiFile)) &&
    canWrite &&
    collection?.trainingType !== DatasetCollectionDataProcessModeEnum.imageParse &&
    collection?.trainingType !== DatasetCollectionDataProcessModeEnum.template;

  const isApiDataset = !!(datasetDetail?.type && ApiDatasetTypeMap[datasetDetail.type]);
  const isLink = collection?.type === DatasetCollectionTypeEnum.link;

  const sourceLabel = useMemo(() => {
    if (!collection) return '';
    if (isApiDataset) return t('dataset:view_original');
    if (isLink || collection.name?.toLowerCase().endsWith('.txt'))
      return t('dataset:view_original');
    if (collection.type === DatasetCollectionTypeEnum.images) return t('dataset:view_image');
    return t('dataset:download_file');
  }, [collection, isApiDataset, isLink, t]);

  const handleReadSource = useCallback(async () => {
    if (!collectionId) return;
    try {
      const { value } = await getCollectionSource({ collectionId });

      if (!value) {
        toast({
          title: t('common:error.fileNotFound'),
          status: 'error'
        });
        return;
      }

      if (isApiDataset) {
        // If value is an absolute URL, navigate directly; otherwise, resolve against API server base URL
        if (/^https?:\/\//i.test(value)) {
          window.open(value, '_blank');
        } else {
          const baseUrl = datasetDetail?.apiDatasetServer?.apiServer?.baseUrl || '';
          const fullUrl = `${baseUrl.replace(/\/+$/, '')}${value.startsWith('/') ? value : `/${value}`}`;
          window.open(fullUrl, '_blank');
        }
        return;
      }

      if (value.startsWith('/')) {
        window.open(`${location.origin}${value}`, '_blank');
      } else {
        window.open(value, '_blank');
      }
    } catch (error) {
      toast({
        title: t('common:error.fileNotFound'),
        status: 'error'
      });
    }
  }, [collectionId, isApiDataset, datasetDetail?.apiDatasetServer?.apiServer?.baseUrl, t, toast]);

  const total = useContextSelector(CollectionPageContext, (v) => v.total);
  const refreshCollectionList = useContextSelector(CollectionPageContext, (v) => v.getData);
  const collectionListPageNum = useContextSelector(CollectionPageContext, (v) => v.pageNum);

  const collectionTabLabel = useMemo(() => {
    if (datasetDetail.type === DatasetTypeEnum.websiteDataset) {
      return t('dataset:tab_collection_website', { count: total });
    }
    if (datasetDetail.type === DatasetTypeEnum.database) {
      return t('dataset:tab_collection_database', { count: total });
    }
    return t('dataset:tab_collection_file', { count: total });
  }, [datasetDetail.type, total, t]);

  const tabList = [
    {
      label: collectionTabLabel,
      value: TabEnum.collectionCard
    },
    // 同义词Tab - 仅对非数据库类型和结构化文档类型知识库显示
    ...(!isDatabaseDataset(datasetDetail.type)
      ? [{ label: t('dataset:synonym_tab_title'), value: TabEnum.synonym }]
      : []),
    { label: t('common:core.dataset.test.Search Test'), value: TabEnum.test },
    ...(datasetDetail.permission.hasManagePer && !isPc
      ? [{ label: t('common:Config'), value: TabEnum.info }]
      : [])
  ];

  const setCurrentTab = useCallback(
    (tab: TabEnum) => {
      router.replace({
        query: {
          datasetId: query.datasetId,
          currentTab: tab
        }
      });
    },
    [query, router]
  );

  const showNavTab = useMemo(() => !isDataCardTab, [isDataCardTab]);

  return (
    <>
      {isPc ? (
        <Grid
          h={showNavTab ? '16' : '12'}
          alignItems={'center'}
          flexShrink={0}
          templateColumns={'330px 1fr auto'}
          data-testid="dataset-detail-nav-bar-grid-1"
        >
          {/* 左列：面包屑路径 */}
          <Flex
            alignItems={'center'}
            py={'0.38rem'}
            pr={4}
            h={10}
            minW={0}
            overflow={'hidden'}
            data-testid="dataset-detail-nav-bar-flex-1"
          >
            {isDataCardTab ? (
              <FolderPath
                paths={dataCardPaths}
                rootName={t('common:core.dataset.Dataset')}
                showReturnIcon
                forbidLastClick
                hoverStyle={{ bg: 'rgba(50, 136, 250, 0.06)' }}
                onClick={(id) => {
                  if (!id) {
                    router.push('/dataset/list');
                  } else if (id === datasetDetail._id) {
                    router.replace({
                      query: { datasetId: query.datasetId, currentTab: TabEnum.collectionCard }
                    });
                  } else if (datasetListFolderIds.has(id as string)) {
                    router.push(`/dataset/list?parentId=${id}`);
                  } else {
                    router.replace({
                      query: {
                        datasetId: query.datasetId,
                        parentId: id,
                        currentTab: TabEnum.collectionCard
                      }
                    });
                  }
                }}
                data-testid="dataset-detail-nav-bar-folder-path-1"
              />
            ) : currentTab === TabEnum.collectionCard ? (
              <FolderPath
                paths={combinedCollectionPaths}
                rootName={t('common:core.dataset.Dataset')}
                showReturnIcon
                hoverStyle={{ bg: 'rgba(50, 136, 250, 0.06)' }}
                onClick={(id) => {
                  if (!id) {
                    router.push('/dataset/list');
                  } else if (id === datasetDetail._id) {
                    router.replace({
                      query: { datasetId: query.datasetId, currentTab: TabEnum.collectionCard }
                    });
                  } else if (datasetListFolderIds.has(id as string)) {
                    router.push(`/dataset/list?parentId=${id}`);
                  } else {
                    router.replace({ query: { ...router.query, parentId: id } });
                  }
                }}
                data-testid="dataset-detail-nav-bar-folder-path-2"
              />
            ) : (
              <FolderPath
                paths={paths}
                rootName={t('common:core.dataset.Dataset')}
                showReturnIcon
                hoverStyle={{ bg: 'rgba(50, 136, 250, 0.06)' }}
                onClick={(e) => {
                  router.push(`/dataset/list?parentId=${e}`);
                }}
                data-testid="dataset-detail-nav-bar-folder-path-3"
              />
            )}
          </Flex>

          {/* 中列：TabList，内容宽度 auto */}
          <Flex alignItems={'center'} data-testid="dataset-detail-nav-bar-flex-2">
            {showNavTab && (
              <MyTabs
                tabs={tabList}
                value={currentTab}
                onChange={(val) => setCurrentTab(val as TabEnum)}
                testIdPrefix="dataset-tab"
                data-testid="dataset-detail-nav-bar-mytabs-tab-1"
              />
            )}
          </Flex>

          {/* 右列：操作按钮 */}
          <Flex
            justifyContent={'flex-end'}
            alignItems={'center'}
            visibility={
              currentTab === TabEnum.collectionCard ||
              (isDataCardTab && collection && (sourceLabel || canShowChunkSetting))
                ? 'visible'
                : 'hidden'
            }
            data-testid="dataset-detail-nav-bar-flex-3"
          >
            {currentTab === TabEnum.collectionCard ? (
              <CollectionNavActions data-testid="dataset-detail-nav-bar-collectionnavactions-col-1" />
            ) : isDataCardTab && collection ? (
              <Flex alignItems={'center'} gap={'8px'}>
                {canShowChunkSetting && (
                  <Button
                    variant={'whiteBase'}
                    size={'sm'}
                    flexShrink={0}
                    onClick={() => setShowChunkSetting(true)}
                    data-testid="dataset-detail-nav-bar-chunk-setting-btn"
                  >
                    {t('dataset:chunk_setting')}
                  </Button>
                )}
                {sourceLabel && (
                  <Button
                    variant={'whiteBase'}
                    size={'sm'}
                    flexShrink={0}
                    leftIcon={
                      <MyIcon
                        name={isLink ? 'common/routePushLight' : 'common/download'}
                        w={'14px'}
                        data-testid="dataset-detail-nav-bar-icon-1"
                      />
                    }
                    onClick={handleReadSource}
                    data-testid="dataset-detail-nav-bar-read-source-btn"
                  >
                    {sourceLabel}
                  </Button>
                )}
              </Flex>
            ) : null}
          </Flex>
        </Grid>
      ) : (
        <Box mb={2} data-testid="dataset-detail-nav-bar-box-1">
          <LightRowTabs<TabEnum>
            m={'auto'}
            w={'full'}
            size={'sm'}
            list={tabList}
            value={currentTab}
            onChange={setCurrentTab}
          />
        </Box>
      )}

      {collection && (
        <ChunkSettingModal
          isOpen={showChunkSetting}
          onClose={() => setShowChunkSetting(false)}
          datasetId={datasetDetail._id}
          collectionId={collection._id}
          onSuccess={async () => {
            // 切回文件列表后显式刷新，共享的列表上下文不会因 tab 变化自动请求。
            await router.replace({
              query: {
                datasetId: datasetDetail._id
              }
            });
            await refreshCollectionList(collectionListPageNum);
          }}
          data-testid="dataset-detail-nav-bar-chunk-setting-modal"
        />
      )}
    </>
  );
};

export default NavBar;
