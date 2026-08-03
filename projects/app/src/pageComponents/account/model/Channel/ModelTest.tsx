import { getSystemModelList, getTestModel } from '@/web/core/ai/config';
import {
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td,
  TableContainer,
  Box,
  Flex,
  Button,
  HStack,
  ModalBody,
  ModalFooter
} from '@chakra-ui/react';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import React, { useRef, useState } from 'react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useTranslation } from 'next-i18next';
import MyModal from '@fastgpt/web/components/common/MyModal';
import MyTag from '@fastgpt/web/components/common/Tag/index';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import { getErrText } from '@fastgpt/global/common/error/utils';
import { batchRun } from '@fastgpt/global/common/system/utils';
import { useToast } from '@fastgpt/web/hooks/useToast';
import MyIconButton from '@fastgpt/web/components/common/Icon/button';
import { useSystemStore } from '@/web/common/system/useSystemStore';

type ModelTestItem = {
  label: React.ReactNode;
  modelId: string;
  providerModel: string;
  status: 'waiting' | 'running' | 'success' | 'error';
  message?: string;
  duration?: number;
  loading?: boolean; // 单个模型的loading状态
};

const ModelTest = ({
  channelId,
  models,
  onClose
}: {
  channelId: number;
  models: string[];
  onClose: () => void;
}) => {
  const { t, i18n } = useTranslation();
  const { getModelProvider } = useSystemStore();
  const { toast } = useToast();
  const [testModelList, setTestModelList] = useState<ModelTestItem[]>([]);

  const statusMap = useRef({
    waiting: {
      label: t('account_model:waiting_test'),
      colorSchema: 'gray'
    },
    running: {
      label: t('account_model:running_test'),
      colorSchema: 'blue'
    },
    success: {
      label: t('common:Success'),
      colorSchema: 'green'
    },
    error: {
      label: t('common:failed'),
      colorSchema: 'red'
    }
  });

  const { loading: loadingModels } = useRequest(getSystemModelList, {
    manual: false,
    refreshDeps: [models],
    onSuccess(res) {
      const list = models
        .flatMap((model) => {
          const matchedModels = res.filter((item) => item.model === model);

          return matchedModels.map((modelData) => {
            const provider = getModelProvider(modelData.provider, i18n.language);

            return {
              label: (
                <HStack data-testid="account-model-channel-model-test-hstack-1">
                  <MyIcon
                    name={provider.avatar as any}
                    w={'1rem'}
                    data-testid="account-model-channel-model-test-icon-1"
                  />
                  <Box data-testid="account-model-channel-model-test-box-1">
                    {t(modelData.name as any)}
                  </Box>
                </HStack>
              ),
              modelId: modelData.id,
              providerModel: modelData.model,
              status: 'waiting',
              loading: false
            };
          });
        })
        .filter(Boolean) as ModelTestItem[];
      setTestModelList(list);
    }
  });

  const { runAsync: onStartTest, loading: isAnyModelLoading } = useRequest(
    async () => {
      let errorNum = 0;
      setTestModelList((prev) => prev.map((item) => ({ ...item, loading: true })));

      const testModel = async (modelId: string) => {
        setTestModelList((prev) =>
          prev.map((item) =>
            item.modelId === modelId ? { ...item, status: 'running', message: '' } : item
          )
        );
        const start = Date.now();
        try {
          await getTestModel({ id: modelId, channelId });
          const duration = Date.now() - start;
          setTestModelList((prev) =>
            prev.map((item) =>
              item.modelId === modelId
                ? { ...item, status: 'success', duration: duration / 1000, loading: false }
                : item
            )
          );
        } catch (error) {
          setTestModelList((prev) =>
            prev.map((item) =>
              item.modelId === modelId
                ? { ...item, status: 'error', message: getErrText(error), loading: false }
                : item
            )
          );
          errorNum++;
        }
      };

      await batchRun(
        testModelList.map((item) => item.modelId),
        testModel,
        5
      );

      if (errorNum > 0) {
        toast({
          status: 'warning',
          title: t('account_model:test_failed', { num: errorNum })
        });
      }
    },
    {
      refreshDeps: [testModelList]
    }
  );

  const { runAsync: onTestOneModel, loading: testingOneModel } = useRequest(
    async (modelId: string) => {
      const start = Date.now();

      setTestModelList((prev) =>
        prev.map((item) =>
          item.modelId === modelId
            ? { ...item, status: 'running', message: '', loading: true }
            : item
        )
      );

      try {
        await getTestModel({ id: modelId, channelId });
        const duration = Date.now() - start;

        setTestModelList((prev) =>
          prev.map((item) =>
            item.modelId === modelId
              ? { ...item, status: 'success', duration: duration / 1000, loading: false }
              : item
          )
        );
      } catch (error) {
        setTestModelList((prev) =>
          prev.map((item) =>
            item.modelId === modelId
              ? { ...item, status: 'error', message: getErrText(error), loading: false }
              : item
          )
        );
      }
    },
    {
      manual: true
    }
  );

  const isTesting = isAnyModelLoading || testingOneModel;

  return (
    <MyModal
      iconSrc={'core/chat/sendLight'}
      isLoading={loadingModels}
      title={t('account_model:model_test')}
      w={'100%'}
      maxW={['90vw', '1090px']}
      isOpen
      data-testid="account-model-channel-model-test-modal-1"
    >
      <ModalBody data-testid="account-model-channel-model-test-modal-body-1">
        <TableContainer
          h={'100%'}
          overflowY={'auto'}
          fontSize={'sm'}
          maxH={'60vh'}
          data-testid="account-model-channel-model-test-table-container-1"
        >
          <Table data-testid="account-model-channel-model-test-table-1">
            <Thead data-testid="account-model-channel-model-test-thead-1">
              <Tr data-testid="account-model-channel-model-test-tr-1">
                <Th data-testid="account-model-channel-model-test-th-1">
                  {t('account_model:model_name')}
                </Th>
                <Th data-testid="account-model-channel-model-test-th-2">
                  {t('account:model.model_id')}
                </Th>
                <Th data-testid="account-model-channel-model-test-th-3">
                  {t('common:model.name')}
                </Th>
                <Th data-testid="account-model-channel-model-test-th-4">
                  {t('account_model:channel_status')}
                </Th>
                <Th data-testid="account-model-channel-model-test-th-5"></Th>
              </Tr>
            </Thead>
            <Tbody data-testid="account-model-channel-model-test-tbody-1">
              {testModelList.map((item) => {
                const data = statusMap.current[item.status];
                return (
                  <Tr key={item.modelId} data-testid="account-model-channel-model-test-tr-2">
                    <Td data-testid="account-model-channel-model-test-td-1">{item.label}</Td>
                    <Td data-testid="account-model-channel-model-test-td-2">{item.modelId}</Td>
                    <Td data-testid="account-model-channel-model-test-td-3">
                      {item.providerModel}
                    </Td>
                    <Td data-testid="account-model-channel-model-test-td-4">
                      <Flex
                        alignItems={'center'}
                        data-testid="account-model-channel-model-test-flex-1"
                      >
                        <MyTag
                          mr={1}
                          type="borderSolid"
                          colorSchema={data.colorSchema as any}
                          data-testid="account-model-channel-model-test-tag-1"
                        >
                          {data.label}
                        </MyTag>
                        {item.message && (
                          <QuestionTip
                            label={item.message}
                            data-testid="account-model-channel-model-test-question-tip-1"
                          />
                        )}
                        {item.status === 'success' && item.duration && (
                          <Box
                            fontSize={'sm'}
                            color={'myGray.500'}
                            data-testid="account-model-channel-model-test-box-2"
                          >
                            {t('account_model:request_duration', {
                              duration: item.duration.toFixed(2)
                            })}
                          </Box>
                        )}
                      </Flex>
                    </Td>
                    <Td data-testid="account-model-channel-model-test-td-5">
                      {(!isAnyModelLoading || item.loading) && (
                        <MyIconButton
                          isLoading={item.loading}
                          icon={'core/chat/sendLight'}
                          tip={t('account:model.test_model')}
                          onClick={() => onTestOneModel(item.modelId)}
                          data-testid="account-model-channel-model-test-icon-btn-1"
                        />
                      )}
                    </Td>
                  </Tr>
                );
              })}
            </Tbody>
          </Table>
        </TableContainer>
      </ModalBody>
      <ModalFooter data-testid="account-model-channel-model-test-modal-footer-1">
        <Button
          mr={4}
          variant={'whiteBase'}
          onClick={onClose}
          data-testid="account-model-channel-model-test-close-btn"
        >
          {t('common:Cancel')}
        </Button>
        <Button
          isLoading={isTesting}
          variant={'primary'}
          onClick={onStartTest}
          data-testid="account-model-channel-model-test-start-test-btn"
        >
          {t('account_model:start_test', { num: testModelList.length })}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default ModelTest;
