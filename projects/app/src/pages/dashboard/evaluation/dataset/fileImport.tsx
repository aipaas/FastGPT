import React, { useState, useCallback, useMemo } from 'react';
import MyBox from '@fastgpt/web/components/common/MyBox';
import DashboardContainer from '../../../../pageComponents/dashboard/Container';
import { useTranslation } from 'next-i18next';
import {
  Box,
  Button,
  Flex,
  Input,
  VStack,
  IconButton,
  Switch,
  HStack,
  Progress,
  Text,
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td,
  TableContainer
} from '@chakra-ui/react';
import { useRouter } from 'next/router';
import { serviceSideProps } from '@/web/common/i18n/utils';
import { useForm } from 'react-hook-form';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyIconButton from '@fastgpt/web/components/common/Icon/button';
import { useToast } from '@fastgpt/web/hooks/useToast';
import AIModelSelector from '@/components/Select/AIModelSelector';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import FileSelector, { type SelectFileItemType } from '@/components/Select/FileSelectorBox';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import { fileDownload } from '@/web/common/file/utils';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import {
  postCreateEvaluationDataset,
  generateDataByUploadFile
} from '@/web/core/evaluation/dataset';

type FileImportFormType = {
  name: string;
  evaluationModelId: string;
  files: File[];
  autoEvaluation: boolean;
};

const SceneGetUrlMethods = {
  evaluationDatasetDetail: (data: { collectionId: string; collectionName: string }) =>
    `/dashboard/evaluation/dataset/detail?collectionId=${data.collectionId}&collectionName=${data.collectionName}`,
  evaluationDatasetList: () => `/dashboard/evaluation?evaluationTab=datasets`
};

const FileImport = () => {
  const { t } = useTranslation();
  const router = useRouter();
  const { toast } = useToast();
  const { llmModelList } = useSystemStore();
  const [isFormValid, setIsFormValid] = useState(false);
  const [selectFiles, setSelectFiles] = useState<SelectFileItemType[]>([]);
  const [percent, setPercent] = useState(0);
  const [collectionId, setCollectionId] = useState<string>(
    (router.query.collectionId as string) || ''
  );

  const collectionName = router.query.collectionName as string;
  const scene = router.query.scene as string;

  const evalModelList = useMemo(() => {
    return llmModelList.filter((item) => item.useInEvaluation);
  }, [llmModelList]);

  const { register, setValue, watch, handleSubmit } = useForm<FileImportFormType>({
    defaultValues: {
      name: '',
      evaluationModelId: evalModelList[0]?.id || '',
      files: [],
      autoEvaluation: true
    }
  });

  const name = watch('name');
  const evaluationModelId = watch('evaluationModelId');
  const files = watch('files');
  const autoEvaluation = watch('autoEvaluation');

  // 检查表单是否有效
  const checkFormValid = useCallback(() => {
    const isValid =
      (router.query.collectionId ? true : name.trim() !== '') && selectFiles.length > 0;
    setIsFormValid(isValid);
  }, [name, selectFiles, router.query.collectionId]);

  React.useEffect(() => {
    checkFormValid();
  }, [checkFormValid]);

  React.useEffect(() => {
    setValue(
      'files',
      selectFiles.map((item) => item.file)
    );
  }, [setValue, selectFiles]);

  // 根据场景获取跳转URL
  const getRedirectUrl = () => {
    if (scene && SceneGetUrlMethods[scene as keyof typeof SceneGetUrlMethods]) {
      if (scene === 'evaluationDatasetDetail') {
        return SceneGetUrlMethods.evaluationDatasetDetail({
          collectionId,
          collectionName: collectionName
        });
      } else if (scene === 'evaluationDatasetList') {
        return SceneGetUrlMethods.evaluationDatasetList();
      }
    }
    // 默认跳转到评测数据集列表
    return '/dashboard/evaluation?evaluationTab=datasets';
  };

  const { runAsync: onSubmitForm, loading: isSubmitting } = useRequest(
    async (data: FileImportFormType) => {
      let currentCollectionId = collectionId;

      // 如果collectionId不存在，先创建评测数据集
      if (!currentCollectionId) {
        currentCollectionId = await postCreateEvaluationDataset({
          name: data.name
        });
        setCollectionId(currentCollectionId);
      }

      // 使用 generateDataByUploadFile 上传多个文件
      await generateDataByUploadFile({
        fileList: data.files,
        percentListen: setPercent,
        collectionId: currentCollectionId,
        enableQualityEvaluation: data.autoEvaluation,
        evaluationModelId: data.autoEvaluation ? data.evaluationModelId : undefined
      });
    },
    {
      successToast: t('dashboard_evaluation:file_import_success'),
      onSuccess() {
        router.push(getRedirectUrl());
      }
    }
  );

  const handleDownloadTemplate = () => {
    const templateContent = `userInput,expectedOutput,actualOutput,context,retrievalContext
"What is the capital of France?","Paris","","",""
"How do you install FastGPT?","Follow the installation guide in the documentation","","",""
"What are the main features of FastGPT?","AI Agent construction platform with data processing and visual workflow orchestration","","",""`;
    fileDownload({
      text: templateContent,
      type: 'text/csv;charset=utf-8',
      filename: 'evaluation_template.csv'
    });
  };

  const onSubmit = async (data: FileImportFormType) => {
    // 只有在没有collectionId时才检查名称
    if (!router.query.collectionId && !data.name) {
      return toast({
        title: t('dashboard_evaluation:file_import_name_placeholder'),
        status: 'warning'
      });
    }

    if (!data.files || data.files.length === 0) {
      return toast({
        title: t('dashboard_evaluation:file_import_select_file'),
        status: 'warning'
      });
    }

    await onSubmitForm(data);
  };

  return (
    <DashboardContainer data-testid="dashboard-evaluation-dataset-file-import-dashboardcontainer-">
      {() => (
        <MyBox
          h={'100%'}
          px={6}
          py={4}
          bg={'white'}
          overflow={'auto'}
          data-testid="dashboard-evaluation-dataset-file-import-box-1"
        >
          <Flex alignItems={'center'} data-testid="dashboard-evaluation-dataset-file-import-flex-1">
            <Button
              leftIcon={
                <MyIcon
                  name={'common/backFill'}
                  w={4}
                  data-testid="dashboard-evaluation-dataset-file-import-icon-1"
                />
              }
              variant={'whitePrimary'}
              onClick={() => router.push(getRedirectUrl())}
              data-testid="dashboard-evaluation-dataset-file-import-btn-1"
            >
              {t('dashboard_evaluation:file_import_back')}
            </Button>
          </Flex>
          <VStack
            gap={4}
            align="stretch"
            maxW={['90vw', '800px']}
            mx="auto"
            mt={8}
            data-testid="dashboard-evaluation-dataset-file-import-vstack-1"
          >
            <VStack
              as="form"
              id="file-import-form"
              spacing={6}
              align="stretch"
              onSubmit={handleSubmit(onSubmit)}
              px={7}
              py={4}
              data-testid="dashboard-evaluation-dataset-file-import-vstack-2"
            >
              {/* 名称输入框 - 只在没有collectionId时显示 */}
              {!router.query.collectionId && (
                <HStack data-testid="dashboard-evaluation-dataset-file-import-hstack-1">
                  <FormLabel
                    mb={1}
                    w="110px"
                    mr="54px"
                    data-testid="dashboard-evaluation-dataset-file-import-form-label-1"
                  >
                    {t('dashboard_evaluation:file_import_name_label')}
                  </FormLabel>
                  <Input
                    bgColor="myGray.50"
                    placeholder={t('dashboard_evaluation:file_import_name_placeholder')}
                    autoFocus
                    flex={1}
                    {...register('name', { required: true })}
                    data-testid="dashboard-evaluation-dataset-file-import-input-el-1"
                  />
                </HStack>
              )}

              {/* 文件上传 */}
              <HStack
                alignItems={'flex-start'}
                data-testid="dashboard-evaluation-dataset-file-import-hstack-2"
              >
                <FormLabel
                  mb={1}
                  w="110px"
                  mr="54px"
                  lineHeight={'34px'}
                  h={'34px'}
                  data-testid="dashboard-evaluation-dataset-file-import-form-label-2"
                >
                  {t('dashboard_evaluation:file_import_file_label')}
                </FormLabel>
                <VStack flex={1} data-testid="dashboard-evaluation-dataset-file-import-vstack-3">
                  <Flex
                    align="center"
                    w={'100%'}
                    position={'relative'}
                    data-testid="dashboard-evaluation-dataset-file-import-flex-2"
                  >
                    <Button
                      variant={'whiteBase'}
                      w={'100%'}
                      leftIcon={
                        <MyIcon
                          name={'common/download'}
                          w={4}
                          data-testid="dashboard-evaluation-dataset-file-import-icon-2"
                        />
                      }
                      onClick={handleDownloadTemplate}
                      data-testid="dashboard-evaluation-dataset-file-import-download-template-b"
                    >
                      {t('dashboard_evaluation:file_import_download_template')}
                    </Button>
                    <QuestionTip
                      position={'absolute'}
                      top="10px"
                      ml={1}
                      label={
                        <Box data-testid="dashboard-evaluation-dataset-file-import-box-1-1">
                          <Text
                            fontSize={'sm'}
                            color={'myGray.700'}
                            mb={2}
                            data-testid="dashboard-evaluation-dataset-file-import-text-1"
                          >
                            {t('dashboard_evaluation:file_import_download_template_tip')}
                          </Text>
                          <TableContainer data-testid="dashboard-evaluation-dataset-file-import-table-container-1">
                            <Table data-testid="dashboard-evaluation-dataset-file-import-table-1">
                              <Thead data-testid="dashboard-evaluation-dataset-file-import-thead-1">
                                <Tr data-testid="dashboard-evaluation-dataset-file-import-tr-1">
                                  <Th
                                    p={2}
                                    data-testid="dashboard-evaluation-dataset-file-import-th-1"
                                  >
                                    input
                                  </Th>
                                  <Th
                                    p={2}
                                    data-testid="dashboard-evaluation-dataset-file-import-th-2"
                                  >
                                    excepted_output
                                  </Th>
                                </Tr>
                              </Thead>
                              <Tbody data-testid="dashboard-evaluation-dataset-file-import-tbody-1">
                                <Tr
                                  _hover={{ bg: 'myGray.100' }}
                                  data-testid="dashboard-evaluation-dataset-file-import-tr-2"
                                >
                                  <Td
                                    p={2}
                                    data-testid="dashboard-evaluation-dataset-file-import-td-1"
                                  >
                                    {t('dashboard_evaluation:example_highest_mountain_question')}
                                  </Td>
                                  <Td
                                    p={2}
                                    data-testid="dashboard-evaluation-dataset-file-import-td-2"
                                  >
                                    {t('dashboard_evaluation:example_highest_mountain_answer')}
                                  </Td>
                                </Tr>
                              </Tbody>
                            </Table>
                          </TableContainer>
                        </Box>
                      }
                    />
                  </Flex>
                  <FileSelector
                    autoFilterOverSize={true}
                    fileType=".csv"
                    selectFiles={selectFiles}
                    w={'100%'}
                    setSelectFiles={(e) => setSelectFiles(e)}
                    data-testid="dashboard-evaluation-dataset-file-import-fileselector-select"
                  />

                  {/* 渲染已选择的文件 */}
                  {selectFiles.length > 0 && (
                    <VStack
                      mt={4}
                      gap={2}
                      w={'100%'}
                      maxH={'200px'}
                      overflowY={'auto'}
                      borderColor={'myGray.200'}
                      borderRadius={'md'}
                      p={3}
                      data-testid="dashboard-evaluation-dataset-file-import-vstack-4"
                    >
                      {selectFiles.map((item, index) => (
                        <VStack
                          key={index}
                          w={'100%'}
                          align="stretch"
                          data-testid="dashboard-evaluation-dataset-file-import-vstack-5"
                        >
                          <HStack
                            w={'100%'}
                            data-testid="dashboard-evaluation-dataset-file-import-hstack-3"
                          >
                            <MyIcon
                              name={item.icon as any}
                              w={'1rem'}
                              data-testid="dashboard-evaluation-dataset-file-import-icon-3"
                            />
                            <Box
                              fontSize={'sm'}
                              color={'myGray.900'}
                              data-testid="dashboard-evaluation-dataset-file-import-box-2"
                            >
                              {item.name}
                            </Box>
                            <Box
                              fontSize={'xs'}
                              color={'myGray.500'}
                              flex={1}
                              data-testid="dashboard-evaluation-dataset-file-import-box-3"
                            >
                              {item.size}
                            </Box>
                            <MyIconButton
                              icon="delete"
                              hoverColor="red.500"
                              hoverBg="red.50"
                              onClick={() => {
                                setSelectFiles(selectFiles.filter((_, i) => i !== index));
                              }}
                              data-testid="dashboard-evaluation-dataset-file-import-delete-icon-btn"
                            />
                          </HStack>
                          {/* 显示上传进度条 */}
                          {isSubmitting && (
                            <Progress
                              value={percent}
                              size="sm"
                              colorScheme="blue"
                              borderRadius="md"
                              ml={6}
                              data-testid="dashboard-evaluation-dataset-file-import-progress-el-1"
                            />
                          )}
                        </VStack>
                      ))}
                    </VStack>
                  )}
                </VStack>
              </HStack>

              {/* 自动评测开关 */}
              <HStack data-testid="dashboard-evaluation-dataset-file-import-hstack-4">
                <Flex
                  align="center"
                  mb={1}
                  w="110px"
                  mr="54px"
                  data-testid="dashboard-evaluation-dataset-file-import-flex-3"
                >
                  <FormLabel
                    mb={0}
                    data-testid="dashboard-evaluation-dataset-file-import-form-label-3"
                  >
                    {t('dashboard_evaluation:auto_quality_eval_after_add')}
                  </FormLabel>
                  <QuestionTip
                    label={t('dashboard_evaluation:auto_quality_eval_add_tip')}
                    ml={1}
                    data-testid="dashboard-evaluation-dataset-file-import-question-tip-1"
                  />
                </Flex>
                <Switch
                  isChecked={autoEvaluation}
                  onChange={(e) => setValue('autoEvaluation', e.target.checked)}
                  colorScheme="blue"
                  flex={1}
                  data-testid="dashboard-evaluation-dataset-file-import-switch-1"
                />
              </HStack>

              {/* 质量评测模型 - 只在自动评测开启时显示 */}
              {autoEvaluation && (
                <HStack data-testid="dashboard-evaluation-dataset-file-import-hstack-5">
                  <FormLabel
                    mb={1}
                    w="110px"
                    mr="54px"
                    data-testid="dashboard-evaluation-dataset-file-import-form-label-4"
                  >
                    {t('dashboard_evaluation:file_import_evaluation_model_label')}
                  </FormLabel>
                  <Box flex={1} data-testid="dashboard-evaluation-dataset-file-import-box-4">
                    <AIModelSelector
                      bg="myGray.50"
                      value={evaluationModelId}
                      list={evalModelList.map((item) => ({
                        value: item.id,
                        label: item.name
                      }))}
                      onChange={(value) => setValue('evaluationModelId', value)}
                      placeholder={t(
                        'dashboard_evaluation:file_import_evaluation_model_placeholder'
                      )}
                      data-testid="dashboard-evaluation-dataset-file-import-model-selector-1"
                    />
                  </Box>
                </HStack>
              )}
            </VStack>
          </VStack>
          <Flex
            maxW={['90vw', '800px']}
            mx="auto"
            data-testid="dashboard-evaluation-dataset-file-import-flex-4"
          >
            <Flex
              w={'100%'}
              justifyContent={'flex-end'}
              pt={'48px'}
              px={7}
              data-testid="dashboard-evaluation-dataset-file-import-flex-5"
            >
              <Button
                h={9}
                type="submit"
                form="file-import-form"
                isDisabled={!isFormValid}
                isLoading={isSubmitting}
                data-testid="dashboard-evaluation-dataset-file-import-button-el-1"
              >
                {isSubmitting
                  ? percent === 100
                    ? t('dataset:data_parsing')
                    : t('dataset:data_uploading', { num: percent })
                  : t('dashboard_evaluation:file_import_confirm')}
              </Button>
            </Flex>
          </Flex>
        </MyBox>
      )}
    </DashboardContainer>
  );
};

export default FileImport;

export async function getServerSideProps(content: any) {
  return {
    props: {
      ...(await serviceSideProps(content, [
        'dashboard_evaluation',
        'evaluation',
        'file',
        'account',
        'dataset'
      ]))
    }
  };
}
