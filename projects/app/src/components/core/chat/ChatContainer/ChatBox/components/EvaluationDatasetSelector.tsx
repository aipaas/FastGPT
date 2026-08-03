import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { Button, Box, Text, HStack, Flex, useDisclosure } from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import MySelect from '@fastgpt/web/components/common/MySelect';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyMenu from '@fastgpt/web/components/common/MyMenu';
import dynamic from 'next/dynamic';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { getEvaluationDatasetListV2 } from '@/web/core/evaluation/dataset';

const IntelligentGeneration = dynamic(
  () => import('@/pageComponents/dashboard/evaluation/dataset/IntelligentGeneration')
);

interface EvaluationDatasetSelectorProps {
  value: string;
  onChange: (datasetId: string) => void;
}

const EvaluationDatasetSelector: React.FC<EvaluationDatasetSelectorProps> = ({
  value,
  onChange
}) => {
  const { t } = useTranslation();

  // 智能生成数据集弹窗控制
  const {
    isOpen: isIntelligentModalOpen,
    onOpen: onOpenIntelligentModal,
    onClose: onCloseIntelligentModal
  } = useDisclosure();

  const {
    data: evaluationDatasetList,
    loading: isLoadingDatasets,
    runAsync: fetchDatasets
  } = useRequest(getEvaluationDatasetListV2);

  useEffect(() => {
    fetchDatasets({});
  }, []);

  // 转换评测数据集列表为 MySelect 需要的格式
  const evaluationDatasetSelectList = useMemo(() => {
    const data = (evaluationDatasetList?.list || []).map((item: any) => ({
      label: item.name,
      value: item._id
    }));

    return [{ label: t('dashboard_evaluation:not_join_evaluation_dataset'), value: 'null' }].concat(
      data
    );
  }, [evaluationDatasetList, t]);

  // 处理创建数据集
  const handleCreateDataset = useCallback(
    (type: 'smart' | 'import') => {
      if (type === 'smart') {
        onOpenIntelligentModal();
      } else {
        // 在新标签页打开文件导入页面
        window.open(
          '/dashboard/evaluation/dataset/fileImport?scene=evaluationDatasetList',
          '_blank'
        );
      }
    },
    [onOpenIntelligentModal]
  );

  // 智能生成数据集确认回调
  const handleIntelligentGenerationConfirm = useCallback(
    (data: any, datasetId?: string) => {
      onCloseIntelligentModal();
      fetchDatasets({});
    },
    [onCloseIntelligentModal, fetchDatasets]
  );

  return (
    <>
      <Flex
        flexDirection={'column'}
        data-testid="core-chat-chat-container-chat-box-components-evaluation-data"
      >
        <HStack
          spacing={2}
          mb={2}
          data-testid="core-chat-chat-container-chat-box-components-evaluation-2"
        >
          <Box flex={1} data-testid="core-chat-chat-container-chat-box-components-evaluation-3">
            <Text
              fontSize="14px"
              fontWeight="medium"
              color="myGray.900"
              data-testid="core-chat-chat-container-chat-box-components-evaluation-4"
            >
              {t('dashboard_evaluation:join_evaluation_dataset')}
            </Text>
          </Box>
          <MyMenu
            offset={[0, 5]}
            Button={
              <Button
                variant="whiteBase"
                size="md"
                flexShrink={0}
                data-testid="core-chat-chat-container-chat-box-components-evaluation-5"
              >
                {t('dashboard_evaluation:create_new_dataset_btn_text')}
              </Button>
            }
            menuList={[
              {
                children: [
                  {
                    label: (
                      <Flex data-testid="core-chat-chat-container-chat-box-components-evaluation-6">
                        <MyIcon
                          name={'core/app/aiLightSmall'}
                          w={'16px'}
                          mr={2}
                          data-testid="core-chat-chat-container-chat-box-components-evaluation-7"
                        />
                        {t('dashboard_evaluation:smart_generation')}
                      </Flex>
                    ),
                    onClick: () => handleCreateDataset('smart')
                  },
                  {
                    label: (
                      <Flex data-testid="core-chat-chat-container-chat-box-components-evaluation-8">
                        <MyIcon
                          name={'core/dataset/tableCollection'}
                          mr={2}
                          w={'16px'}
                          data-testid="core-chat-chat-container-chat-box-components-evaluation-9"
                        />
                        {t('dashboard_evaluation:file_import')}
                      </Flex>
                    ),
                    onClick: () => handleCreateDataset('import')
                  }
                ]
              }
            ]}
          />
        </HStack>
        <MySelect
          value={value}
          placeholder={t('dashboard_evaluation:please_select_evaluation_dataset')}
          list={evaluationDatasetSelectList}
          isLoading={isLoadingDatasets}
          onChange={onChange}
          data-testid="core-chat-chat-container-chat-box-components-evaluation-10"
        />
      </Flex>

      {/* 智能生成数据集弹窗 */}
      {isIntelligentModalOpen && (
        <IntelligentGeneration
          isOpen={isIntelligentModalOpen}
          onClose={onCloseIntelligentModal}
          onConfirm={handleIntelligentGenerationConfirm}
          returnDatasetId={true}
          data-testid="core-chat-chat-container-chat-box-components-evaluation-11"
        />
      )}
    </>
  );
};

export default React.memo(EvaluationDatasetSelector);
