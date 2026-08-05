'use client';
import React, { useState } from 'react';
import { useRouter } from 'next/router';
import { Box, Flex } from '@chakra-ui/react';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { getErrText } from '@fastgpt/global/common/error/utils';
import dynamic from 'next/dynamic';
import PageContainer from '@/components/PageContainer';
import { serviceSideProps } from '@/web/common/i18n/utils';
import { useTranslation } from 'next-i18next';
import NavBar from '@/pageComponents/dataset/detail/NavBar';
import MyBox from '@fastgpt/web/components/common/MyBox';
import {
  DatasetPageContext,
  DatasetPageContextProvider
} from '@/web/core/dataset/context/datasetPageContext';
import CollectionPageContextProvider from '@/pageComponents/dataset/detail/CollectionCard/Context';
import { useContextSelector } from 'use-context-selector';
import NextHead from '@/components/common/NextHead';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useSystem } from '@fastgpt/web/hooks/useSystem';
import { DashboardNavbar, SIDEBAR_COLLAPSED_WIDTH } from '@/pageComponents/dashboard/Container';
import BgDecoration from '@/pageComponents/dashboard/BgDecoration';

const CollectionCard = dynamic(
  () => import('@/pageComponents/dataset/detail/RefinedCollectionCard/index')
);
const DataCard = dynamic(() => import('@/pageComponents/dataset/detail/RefinedDataCard/index'));
const FileDataCard = dynamic(() => import('@/pageComponents/dataset/detail/FileDataCard'));
const Test = dynamic(() => import('@/pageComponents/dataset/detail/Test'));
const Import = dynamic(() => import('@/pageComponents/dataset/detail/Import'));
const Synonym = dynamic(() => import('@/pageComponents/dataset/detail/Synonym'));
const Info = dynamic(() => import('@/pageComponents/dataset/detail/Info/index'));

export enum TabEnum {
  dataCard = 'dataCard',
  fileDataCard = 'fileDataCard',
  collectionCard = 'collectionCard',
  test = 'test',
  info = 'info',
  import = 'import',
  synonym = 'synonym'
}
type Props = { datasetId: string; currentTab: TabEnum };

const Detail = ({ datasetId, currentTab }: Props) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const router = useRouter();
  const { isPc } = useSystem();
  const datasetDetail = useContextSelector(DatasetPageContext, (v) => v.datasetDetail);
  const loadDatasetDetail = useContextSelector(DatasetPageContext, (v) => v.loadDatasetDetail);

  useRequest(() => loadDatasetDetail(datasetId), {
    onError(err: any) {
      router.replace(`/dataset/list`);
      toast({
        title: t(getErrText(err, t('common:load_failed')) as any),
        status: 'error'
      });
    },
    manual: false
  });

  return (
    <>
      <NextHead
        title={datasetDetail?.name}
        icon={datasetDetail?.avatar}
        data-testid="dataset-detail-index-next-head-1"
      />

      {isPc ? (
        (() => {
          const showNavBar = currentTab !== TabEnum.import;
          const layout = (
            <Flex
              h={'100%'}
              pb={3}
              pl={4}
              pr={3}
              flexDir={'column'}
              data-testid="dataset-detail-index-flex-1"
            >
              {showNavBar && (
                <NavBar currentTab={currentTab} data-testid="dataset-detail-index-navbar-el-1" />
              )}
              <Flex
                flex={1}
                bg={'white'}
                flexDir={'column'}
                boxShadow={'2'}
                borderRadius={'md'}
                overflow={'hidden'}
                data-testid="dataset-detail-index-flex-2"
              >
                <Box flex={'1'} overflowY={'auto'} data-testid="dataset-detail-index-box-1">
                  {currentTab === TabEnum.collectionCard && (
                    <CollectionCard data-testid="dataset-detail-index-collectioncard-card-1" />
                  )}
                  {currentTab === TabEnum.test && (
                    <Test datasetId={datasetId} data-testid="dataset-detail-index-test-el-1" />
                  )}
                  {currentTab === TabEnum.dataCard && (
                    <DataCard data-testid="dataset-detail-index-datacard-card-1" />
                  )}
                  {currentTab === TabEnum.fileDataCard && (
                    <FileDataCard data-testid="dataset-detail-index-filedatacard-card-1" />
                  )}
                  {currentTab === TabEnum.import && (
                    <Import data-testid="dataset-detail-index-import-el-1" />
                  )}
                  {currentTab === TabEnum.synonym && (
                    <Synonym data-testid="dataset-detail-index-synonym-el-1" />
                  )}
                </Box>
              </Flex>
            </Flex>
          );

          return showNavBar ? (
            <CollectionPageContextProvider data-testid="dataset-detail-index-collectionpagecontextprovider-col-1">
              {layout}
            </CollectionPageContextProvider>
          ) : (
            layout
          );
        })()
      ) : (
        <PageContainer
          insertProps={{ bg: 'white' }}
          data-testid="dataset-detail-index-pagecontainer-container-1"
        >
          <MyBox
            display={'flex'}
            flexDirection={'column'}
            h={'100%'}
            pt={1}
            data-testid="dataset-detail-index-box-1-1"
          >
            <CollectionPageContextProvider data-testid="dataset-detail-index-collectionpagecontextprovider-col-2">
              <NavBar currentTab={currentTab} data-testid="dataset-detail-index-navbar-el-2" />

              {!!datasetDetail._id && (
                <Box
                  flex={'1 0 0'}
                  pb={0}
                  overflow={'auto'}
                  data-testid="dataset-detail-index-box-2"
                >
                  {currentTab === TabEnum.collectionCard && (
                    <CollectionCard data-testid="dataset-detail-index-collectioncard-card-2" />
                  )}
                  {currentTab === TabEnum.synonym && (
                    <Synonym data-testid="dataset-detail-index-synonym-el-2" />
                  )}
                  {currentTab === TabEnum.dataCard && (
                    <DataCard data-testid="dataset-detail-index-datacard-card-2" />
                  )}
                  {currentTab === TabEnum.fileDataCard && (
                    <FileDataCard data-testid="dataset-detail-index-filedatacard-card-2" />
                  )}
                  {currentTab === TabEnum.test && (
                    <Test datasetId={datasetId} data-testid="dataset-detail-index-test-el-2" />
                  )}
                  {currentTab === TabEnum.info && (
                    <Info datasetId={datasetId} data-testid="dataset-detail-index-info-el-1" />
                  )}
                  {currentTab === TabEnum.import && (
                    <Import data-testid="dataset-detail-index-import-el-2" />
                  )}
                </Box>
              )}
            </CollectionPageContextProvider>
          </MyBox>
        </PageContainer>
      )}
    </>
  );
};

const Render = (data: Props) => {
  const { isPc } = useSystem();
  const [isCollapsed] = useState(true);

  return (
    <>
      {isPc && (
        <DashboardNavbar
          isCollapsed={isCollapsed}
          setIsCollapsed={() => {}}
          hideCollapseButton
          data-testid="dataset-detail-index-dashboardnavbar-el-1"
        />
      )}
      <Box
        h={'100%'}
        pl={isPc ? SIDEBAR_COLLAPSED_WIDTH : 0}
        position={'relative'}
        bgGradient="linear(180deg, #F2F8FF 0%, #F7F9FC 12%)"
        transition="padding-left 0.2s ease"
        data-testid="dataset-detail-index-box-3"
      >
        {/* <BgDecoration  data-testid="dataset-detail-index-bgdecoration-el-1"/> */}
        <DatasetPageContextProvider
          datasetId={data.datasetId}
          data-testid="dataset-detail-index-datasetpagecontextprovider-provider"
        >
          <Detail {...data} data-testid="dataset-detail-index-detail-el-1" />
        </DatasetPageContextProvider>
      </Box>
    </>
  );
};
export default Render;

export async function getServerSideProps(context: any) {
  const currentTab = context?.query?.currentTab || TabEnum.collectionCard;
  const datasetId = context?.query?.datasetId;

  return {
    props: {
      currentTab,
      datasetId,
      ...(await serviceSideProps(context, ['dataset', 'file', 'user', 'database_client', 'chat']))
    }
  };
}
