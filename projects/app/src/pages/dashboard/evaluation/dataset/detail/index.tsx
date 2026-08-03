'use client';
import React from 'react';
import { Flex } from '@chakra-ui/react';
import { serviceSideProps } from '@/web/common/i18n/utils';
import NavBar from '@/pageComponents/dashboard/evaluation/dataset/detail/NavBar';
import { DatasetDetailPageContextProvider } from '@/web/core/evaluation/context/datasetDetailPageContext';
import NextHead from '@/components/common/NextHead';

import DataList from '@/pageComponents/dashboard/evaluation/dataset/detail/DataList';

type Props = { collectionId: string; collectionName: string };

const Detail = ({ collectionId, collectionName }: Props) => {
  return (
    <>
      <NextHead
        title={collectionName}
        data-testid="dashboard-evaluation-dataset-detail-index-next-head-1"
      />
      <Flex
        h={'100%'}
        py={3}
        pl={1}
        pr={3}
        gap={2}
        data-testid="dashboard-evaluation-dataset-detail-index-flex-1"
      >
        <Flex
          flex={1}
          w={0}
          bg={'white'}
          flexDir={'column'}
          boxShadow={'2'}
          borderRadius={'md'}
          data-testid="dashboard-evaluation-dataset-detail-index-flex-2"
        >
          <NavBar data-testid="dashboard-evaluation-dataset-detail-index-navbar-el-1" />
          <DataList
            collectionId={collectionId}
            data-testid="dashboard-evaluation-dataset-detail-index-datalist-list-1"
          />
        </Flex>
      </Flex>
    </>
  );
};

const Render = (data: Props) => (
  <DatasetDetailPageContextProvider
    collectionId={data.collectionId}
    collectionName={data.collectionName}
    data-testid="dashboard-evaluation-dataset-detail-index-datasetdetailpagec"
  >
    <Detail {...data} data-testid="dashboard-evaluation-dataset-detail-index-detail-el-1" />
  </DatasetDetailPageContextProvider>
);
export default Render;

export async function getServerSideProps(context: any) {
  const collectionId = context?.query?.collectionId || '';
  const collectionName = context?.query?.collectionName;

  return {
    props: {
      collectionId,
      collectionName,
      ...(await serviceSideProps(context, [
        'dashboard_evaluation',
        'evaluation',
        'file',
        'user',
        'dataset',
        'chat'
      ]))
    }
  };
}
