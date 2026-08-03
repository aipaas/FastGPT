import React, { useState, useCallback, useEffect } from 'react';
import MyBox from '@fastgpt/web/components/common/MyBox';
import DashboardContainer from '@/pageComponents/dashboard/Container';
import { useTranslation } from 'next-i18next';
import { Button, Flex, VStack } from '@chakra-ui/react';
import { useRouter } from 'next/router';
import { serviceSideProps } from '@/web/common/i18n/utils';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import Loading from '@fastgpt/web/components/common/MyLoading';
import EditForm from '@/pageComponents/dashboard/evaluation/dimension/EditForm';
import TestRun from '@/pageComponents/dashboard/evaluation/dimension/TestRun';
import { getMetricDetail, putUpdateMetric } from '@/web/core/evaluation/dimension';
import type { EvaluationDimensionForm } from '@/pageComponents/dashboard/evaluation/dimension/EditForm';

const DimensionEdit = () => {
  const { t } = useTranslation();
  const router = useRouter();
  const { toast } = useToast();
  const [isFormValid, setIsFormValid] = useState(false);
  const [isTestRunOpen, setIsTestRunOpen] = useState(false);
  const [dimensionData, setDimensionData] = useState<EvaluationDimensionForm | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [currentFormData, setCurrentFormData] = useState<EvaluationDimensionForm>({
    name: '',
    description: '',
    prompt: ''
  });

  const dimensionId = router.query.id as string;

  // 获取维度数据的请求
  const { runAsync: fetchDimensionData, loading: isFetching } = useRequest(
    async (id: string) => {
      const response = await getMetricDetail(id);
      return response;
    },
    {
      manual: true,
      onSuccess: (data) => {
        setDimensionData({
          name: data.name,
          description: data.description || '',
          prompt: data.prompt || ''
        });
      },
      onError: (error) => {
        console.error('get dimension data error:', error);
        toast({
          title: t('dashboard_evaluation:dimension_get_data_failed'),
          status: 'error'
        });
        router.push('/dashboard/evaluation?evaluationTab=dimensions');
      }
    }
  );

  // 获取维度数据
  useEffect(() => {
    const loadDimensionData = async () => {
      if (!dimensionId) return;

      try {
        setIsLoading(true);
        await fetchDimensionData(dimensionId);
      } finally {
        setIsLoading(false);
      }
    };

    loadDimensionData();
  }, [dimensionId, fetchDimensionData]);

  const handleValidationChange = useCallback(
    (isValid: boolean, formData?: EvaluationDimensionForm) => {
      setIsFormValid(isValid);
      if (formData) {
        setCurrentFormData(formData);
      }
    },
    []
  );

  const handleTestRun = useCallback(() => {
    setIsTestRunOpen(true);
  }, []);

  const handleCloseTestRun = useCallback(() => {
    setIsTestRunOpen(false);
  }, []);

  // 更新维度的请求
  const { runAsync: updateDimension, loading: isUpdating } = useRequest(
    async (data: EvaluationDimensionForm) => {
      if (!dimensionId) throw new Error('dimensionId is required');

      await putUpdateMetric({
        metricId: dimensionId,
        name: data.name,
        description: data.description,
        prompt: data.prompt
      });
    },
    {
      manual: true,
      onSuccess: () => {
        toast({
          title: t('dashboard_evaluation:dimension_update_success'),
          status: 'success'
        });
        router.push('/dashboard/evaluation?evaluationTab=dimensions');
      }
    }
  );

  const onSubmit = (data: EvaluationDimensionForm) => {
    updateDimension(data);
  };

  if (isLoading || isFetching) {
    return (
      <DashboardContainer data-testid="dashboard-evaluation-dimension-edit-dashboardcontainer-">
        {() => (
          <Loading fixed={false} data-testid="dashboard-evaluation-dimension-edit-loading-1" />
        )}
      </DashboardContainer>
    );
  }

  if (!dimensionData) {
    return (
      <DashboardContainer data-testid="dashboard-evaluation-dimension-edit-dashboardcontainer--1">
        {() => (
          <MyBox
            h={'100%'}
            px={6}
            py={4}
            bg={'white'}
            overflow={'auto'}
            data-testid="dashboard-evaluation-dimension-edit-box-1"
          >
            <Flex
              justify="center"
              align="center"
              h="200px"
              data-testid="dashboard-evaluation-dimension-edit-flex-1"
            >
              {t('dashboard_evaluation:dimension_data_not_exist')}
            </Flex>
          </MyBox>
        )}
      </DashboardContainer>
    );
  }

  return (
    <DashboardContainer data-testid="dashboard-evaluation-dimension-edit-dashboardcontainer--2">
      {() => (
        <MyBox
          h={'100%'}
          px={6}
          py={4}
          bg={'white'}
          overflow={'auto'}
          data-testid="dashboard-evaluation-dimension-edit-box-2"
        >
          <Button
            onClick={() => router.push('/dashboard/evaluation?evaluationTab=dimensions')}
            variant={'whitePrimary'}
            leftIcon={
              <MyIcon
                name={'common/backFill'}
                w={4}
                data-testid="dashboard-evaluation-dimension-edit-icon-1"
              />
            }
            data-testid="dashboard-evaluation-dimension-edit-btn-1"
          >
            {t('dashboard_evaluation:dimension_back')}
          </Button>
          <VStack
            gap={4}
            align="stretch"
            maxW={['90vw', '800px']}
            mx="auto"
            data-testid="dashboard-evaluation-dimension-edit-vstack-1"
          >
            <EditForm
              defaultValues={dimensionData}
              onSubmit={onSubmit}
              onValidationChange={handleValidationChange}
              data-testid="dashboard-evaluation-dimension-edit-editform-form-1"
            />
          </VStack>
          <Flex
            maxW={['90vw', '800px']}
            mx="auto"
            data-testid="dashboard-evaluation-dimension-edit-flex-2"
          >
            <Flex
              w={'100%'}
              justifyContent={'flex-end'}
              pt={8}
              data-testid="dashboard-evaluation-dimension-edit-flex-3"
            >
              <Button
                h={9}
                mr={3}
                variant={'outline'}
                isDisabled={!isFormValid}
                onClick={handleTestRun}
                data-testid="dashboard-evaluation-dimension-edit-test-run-btn"
              >
                {t('dashboard_evaluation:dimension_test_run')}
              </Button>
              <Button
                h={9}
                type="submit"
                form="evaluation-dimension-form"
                isDisabled={!isFormValid}
                isLoading={isUpdating}
                data-testid="dashboard-evaluation-dimension-edit-button-el-1"
              >
                {t('dashboard_evaluation:dimension_save')}
              </Button>
            </Flex>
          </Flex>

          <TestRun
            isOpen={isTestRunOpen}
            onClose={handleCloseTestRun}
            formData={currentFormData}
            data-testid="dashboard-evaluation-dimension-edit-testrun-el-1"
          />
        </MyBox>
      )}
    </DashboardContainer>
  );
};

export default DimensionEdit;

export async function getServerSideProps(content: any) {
  return {
    props: {
      ...(await serviceSideProps(content, ['dashboard_evaluation', 'evaluation', 'account']))
    }
  };
}
