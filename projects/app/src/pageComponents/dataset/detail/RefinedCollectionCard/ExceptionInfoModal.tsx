import {
  Box,
  Button,
  Flex,
  ModalBody,
  ModalFooter,
  Table,
  TableContainer,
  Tbody,
  Td,
  Th,
  Thead,
  Tr
} from '@chakra-ui/react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useTranslation } from 'next-i18next';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import { useScrollPagination } from '@fastgpt/web/hooks/useScrollPagination';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import { getTrainingError, updateTrainingData } from '@/web/core/dataset/api';
import { useRequest } from '@fastgpt/web/hooks/useRequest';

const ExceptionInfoModal = ({
  datasetId,
  collectionId,
  onClose,
  onSuccess
}: {
  datasetId: string;
  collectionId: string;
  onClose: () => void;
  onSuccess?: () => void;
}) => {
  const { t } = useTranslation();

  const {
    data: errorList,
    ScrollData,
    isLoading,
    refreshList
  } = useScrollPagination(getTrainingError, {
    pageSize: 15,
    params: {
      collectionId
    },
    EmptyTip: (
      <EmptyTip data-testid="dataset-detail-refined-collection-card-exception-info-modal-" />
    )
  });

  const { runAsync: handleRetryAll, loading: retrying } = useRequest(
    () => updateTrainingData({ datasetId, collectionId }),
    {
      manual: true,
      onSuccess: () => {
        refreshList();
        onSuccess?.();
        onClose();
      },
      errorToast: t('dataset:retry_failed')
    }
  );

  const { runAsync: updateData, loading: updateLoading } = useRequest(
    (data: { datasetId: string; collectionId: string; dataId: string }) => {
      return updateTrainingData(data);
    },
    {
      manual: true,
      onSuccess: () => {
        refreshList();
        onSuccess?.();
      }
    }
  );

  return (
    <MyModal
      isOpen
      onClose={onClose}
      iconSrc="common/info"
      iconColor={'primary.600'}
      title={t('dataset:exception_info')}
      minW={['90vw', '712px']}
      data-testid="dataset-detail-refined-collection-card-exception-info-m-2"
    >
      <ModalBody
        px={9}
        minH={['90vh', '400px']}
        data-testid="dataset-detail-refined-collection-card-exception-info-m-3"
      >
        <ScrollData
          h={'400px'}
          isLoading={isLoading || updateLoading}
          data-testid="dataset-detail-refined-collection-card-exception-info-m-4"
        >
          <TableContainer
            overflowY={'auto'}
            fontSize={'12px'}
            data-testid="dataset-detail-refined-collection-card-exception-info-m-5"
          >
            <Table
              variant={'simple'}
              data-testid="dataset-detail-refined-collection-card-exception-info-m-6"
            >
              <Thead data-testid="dataset-detail-refined-collection-card-exception-info-m-7">
                <Tr data-testid="dataset-detail-refined-collection-card-exception-info-m-8">
                  <Th
                    pr={0}
                    data-testid="dataset-detail-refined-collection-card-exception-info-m-9"
                  >
                    {t('dataset:dataset.Chunk_Number')}
                  </Th>
                  <Th data-testid="dataset-detail-refined-collection-card-exception-info-m-10">
                    {t('dataset:dataset.Error_Message')}
                  </Th>
                  <Th
                    w={'120px'}
                    data-testid="dataset-detail-refined-collection-card-exception-info-m-11"
                  >
                    {t('dataset:dataset.Operation')}
                  </Th>
                </Tr>
              </Thead>
              <Tbody data-testid="dataset-detail-refined-collection-card-exception-info-m-12">
                {errorList.map((item, index) => (
                  <Tr
                    key={index}
                    data-testid="dataset-detail-refined-collection-card-exception-info-m-13"
                  >
                    <Td data-testid="dataset-detail-refined-collection-card-exception-info-m-14">
                      {item.chunkIndex}
                    </Td>
                    <Td
                      maxW={50}
                      data-testid="dataset-detail-refined-collection-card-exception-info-m-15"
                    >
                      <MyTooltip
                        shouldWrapChildren={false}
                        placement={'auto'}
                        label={t(item.errorMsg)}
                        data-testid="dataset-detail-refined-collection-card-exception-info-m-16"
                      >
                        {t(item.errorMsg)}
                      </MyTooltip>
                    </Td>
                    <Td
                      w={'120px'}
                      px={3}
                      data-testid="dataset-detail-refined-collection-card-exception-info-m-17"
                    >
                      <Button
                        variant={'ghost'}
                        size={'sm'}
                        color={'myGray.600'}
                        leftIcon={
                          <MyIcon
                            name={'common/confirm/restoreTip'}
                            w={4}
                            data-testid="dataset-detail-refined-collection-card-exception-info-m-18"
                          />
                        }
                        fontSize={'mini'}
                        onClick={() => updateData({ datasetId, collectionId, dataId: item._id })}
                        data-testid="dataset-detail-refined-collection-card-exception-info-m-19"
                      >
                        {t('dataset:dataset.ReTrain')}
                      </Button>
                    </Td>
                  </Tr>
                ))}
              </Tbody>
            </Table>
          </TableContainer>
        </ScrollData>
      </ModalBody>
      <ModalFooter px={9} data-testid="dataset-detail-refined-collection-card-exception-info-m-20">
        <Flex
          justifyContent={'flex-end'}
          gap={4}
          data-testid="dataset-detail-refined-collection-card-exception-info-m-21"
        >
          <Button
            variant={'whiteBase'}
            onClick={onClose}
            data-testid="dataset-detail-refined-collection-card-exception-info-m-22"
          >
            {t('common:Close')}
          </Button>
          <Button
            variant={'primary'}
            isLoading={retrying}
            onClick={handleRetryAll}
            isDisabled={errorList.length === 0}
            data-testid="dataset-detail-refined-collection-card-exception-info-m-23"
          >
            {t('dataset:retry_all')}
          </Button>
        </Flex>
      </ModalFooter>
    </MyModal>
  );
};

export default ExceptionInfoModal;
