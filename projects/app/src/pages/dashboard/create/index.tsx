'use client';
import React, { useState } from 'react';
import {
  Box,
  Flex,
  Button,
  Input,
  Textarea,
  SimpleGrid,
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td,
  TableContainer,
  Center,
  Fade
} from '@chakra-ui/react';
import { useForm } from 'react-hook-form';
import { postCreateApp } from '@/web/core/app/api';
import { useUploadAvatar } from '@fastgpt/web/common/file/hooks/useUploadAvatar';
import { getUploadAvatarPresignedUrl } from '@/web/common/file/api';
import { useRouter } from 'next/router';
import { getEmptyAppsTemplate } from '@/web/core/app/templates';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import Avatar from '@fastgpt/web/components/common/Avatar';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import { useTranslation } from 'next-i18next';
import { AppTypeEnum, ToolTypeList } from '@fastgpt/global/core/app/constants';
import MyIcon from '@fastgpt/web/components/common/Icon';
import {
  getTemplateMarketItemDetail,
  getTemplateMarketItemList
} from '@/web/core/app/api/template';
import { createAppTypeMap } from '@/pageComponents/app/constants';
import { serviceSideProps } from '@/web/common/i18n/utils';
import MyImage from '@fastgpt/web/components/common/Image/MyImage';
import LeftRadio from '@fastgpt/web/components/common/Radio/LeftRadio';
import HeaderAuthForm from '@/components/common/secret/HeaderAuthForm';
import { postCreateHttpTools } from '@/web/core/app/api/httpTools';
import { getMCPTools, postCreateMCPTools } from '@/web/core/app/api/mcpTools';
import { headerValue2StoreHeader } from '@/components/common/secret/HeaderAuthConfig';
import type { McpToolConfigType } from '@fastgpt/global/core/app/tool/mcpTool/type';
import AppTypeCard from '@/pageComponents/app/create/AppTypeCard';
import type { StoreSecretValueType } from '@fastgpt/global/common/secret/type';
import { useSystem } from '@fastgpt/web/hooks/useSystem';
import MyBox from '@fastgpt/web/components/common/MyBox';
import {
  type HttpToolType,
  HttpToolTypeEnum
} from '@fastgpt/global/core/app/tool/httpTool/constants';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import AIModelSelector from '@/components/Select/AIModelSelector';
import {
  WORKFLOW_COPILOT_TASK_STORAGE_KEY,
  type WorkflowCopilotGenerationTask
} from '@/pageComponents/app/detail/WorkflowComponents/Flow/copilot/constants';

type FormType = {
  avatar: string;
  name: string;
  // http
  createType?: HttpToolType;
  // mcp
  mcpUrl?: string;
  mcpHeaderSecret?: any;
  mcpToolList?: any[];
  workflowGenerationRequirement?: string;
};

export type CreateAppType =
  | AppTypeEnum.chatAgent
  | AppTypeEnum.simple
  | AppTypeEnum.workflow
  | AppTypeEnum.workflowTool
  | AppTypeEnum.mcpToolSet
  | AppTypeEnum.httpToolSet;

const CreateAppsPage = () => {
  const { t } = useTranslation();
  const router = useRouter();
  const { isPc } = useSystem();
  const { llmModelList, defaultModels } = useSystemStore();
  const { query } = router;
  const { parentId, appType } = query;

  const [selectedAppType, setSelectedAppType] = useState<CreateAppType>(
    (appType as CreateAppType) || AppTypeEnum.chatAgent
  );
  const [creatingTemplateId, setCreatingTemplateId] = useState<string | null>(null);
  const [copilotModel, setCopilotModel] = useState(
    defaultModels.llm?.id || llmModelList[0]?.id || ''
  );
  const isToolType = ToolTypeList.includes(selectedAppType);
  const modelList = llmModelList.map((m) => ({ label: m.name, value: m.id }));

  const { data: templateData, loading: isLoadingTemplates } = useRequest(
    () => getTemplateMarketItemList({ isQuickTemplate: true, type: selectedAppType }),
    {
      manual: false,
      refreshDeps: [selectedAppType]
    }
  );

  const { register, setValue, watch, handleSubmit } = useForm<FormType>({
    defaultValues: {
      avatar: createAppTypeMap[selectedAppType]?.icon || '',
      name: '',
      createType: HttpToolTypeEnum.batch,
      mcpUrl: '',
      mcpHeaderSecret: {},
      mcpToolList: [],
      workflowGenerationRequirement: ''
    }
  });
  const avatar = watch('avatar');
  const createType = watch('createType');
  const mcpUrl = watch('mcpUrl');
  const mcpHeaderSecret = watch('mcpHeaderSecret');
  const mcpToolList = watch('mcpToolList');
  const workflowGenerationRequirement = watch('workflowGenerationRequirement');

  const { Component: AvatarUploader, handleFileSelectorOpen: handleAvatarSelectorOpen } =
    useUploadAvatar(getUploadAvatarPresignedUrl, {
      onSuccess(avatar) {
        setValue('avatar', avatar);
      }
    });

  const { runAsync: runGetMCPTools, loading: isGettingMCPTools } = useRequest(
    (data: { url: string; headerSecret: StoreSecretValueType }) => getMCPTools(data),
    {
      onSuccess: (res: McpToolConfigType[]) => {
        setValue('mcpToolList', res);
      },
      errorToast: t('app:MCP_tools_parse_failed')
    }
  );

  const { runAsync: onClickCreate, loading: isCreating } = useRequest(
    async (
      { avatar, name, createType, mcpUrl, mcpHeaderSecret, mcpToolList }: FormType,
      templateId?: string
    ): Promise<string> => {
      if (templateId) {
        setCreatingTemplateId(templateId);
      }

      const appType = selectedAppType;
      const baseParams = {
        parentId: parentId as string,
        avatar: avatar,
        name: name?.trim() || t('app:unnamed_app')
      };

      if (appType === AppTypeEnum.mcpToolSet) {
        const headerSecret = headerValue2StoreHeader(mcpHeaderSecret || {});
        return postCreateMCPTools({
          ...baseParams,
          url: mcpUrl || '',
          headerSecret,
          toolList: (mcpToolList || []) as McpToolConfigType[]
        });
      }

      if (appType === AppTypeEnum.httpToolSet) {
        return postCreateHttpTools({
          ...baseParams,
          createType: createType || HttpToolTypeEnum.batch
        });
      }

      if (templateId) {
        const templateDetail = await getTemplateMarketItemDetail(templateId);
        return postCreateApp({
          ...baseParams,
          avatar: templateDetail.avatar,
          name: templateDetail.name,
          type: appType,
          modules: templateDetail.workflow.nodes || [],
          edges: templateDetail.workflow.edges || [],
          chatConfig: templateDetail.workflow.chatConfig || {},
          templateId: templateDetail.templateId
        });
      }

      const emptyTemplate = getEmptyAppsTemplate(t);
      return postCreateApp({
        ...baseParams,
        type: appType,
        modules: emptyTemplate[appType].nodes,
        edges: emptyTemplate[appType].edges,
        chatConfig: emptyTemplate[appType].chatConfig
      });
    },
    {
      onSuccess(id) {
        router.push(`/app/detail?appId=${id}`);
      },
      successToast: t('common:create_success'),
      errorToast: t('common:create_failed')
    }
  );

  const { runAsync: onClickSmartGenerate, loading: isCreatingSmartWorkflow } = useRequest(
    async ({ avatar, name, workflowGenerationRequirement }: FormType) => {
      const emptyTemplate = getEmptyAppsTemplate(t);
      const id = await postCreateApp({
        parentId: parentId as string,
        avatar,
        name: name?.trim() || t('app:unnamed_app'),
        type: AppTypeEnum.workflow,
        modules: emptyTemplate[AppTypeEnum.workflow].nodes,
        edges: emptyTemplate[AppTypeEnum.workflow].edges,
        chatConfig: emptyTemplate[AppTypeEnum.workflow].chatConfig
      });

      const task: WorkflowCopilotGenerationTask = {
        appId: id,
        requirement: workflowGenerationRequirement?.trim() || '',
        model: copilotModel,
        createdAt: Date.now()
      };

      sessionStorage.setItem(WORKFLOW_COPILOT_TASK_STORAGE_KEY, JSON.stringify(task));

      return id;
    },
    {
      onSuccess(id) {
        router.push(`/app/detail?appId=${id}`);
      },
      successToast: t('common:create_success'),
      errorToast: t('common:create_failed')
    }
  );

  return (
    <Box h={'100vh'} overflow={'hidden'} data-testid="dashboard-create-index-box-1">
      <Flex px={2} py={3} bg={'myGray.25'} data-testid="dashboard-create-index-flex-1">
        <Button
          variant={'transparentBase'}
          leftIcon={
            <MyIcon
              name={'common/backLight'}
              w={4}
              color={'myGray.600'}
              data-testid="dashboard-create-index-icon-1"
            />
          }
          onClick={() =>
            router.replace(
              ToolTypeList.includes(appType as CreateAppType)
                ? '/dashboard/tool'
                : '/dashboard/agent'
            )
          }
          fontSize={'20px'}
          data-testid="dashboard-create-index-btn-1"
        >
          {t('common:Create') + (isToolType ? t('app:type.Tool') : ' Agent')}
        </Button>
      </Flex>
      <Flex
        bg={'white'}
        flex={1}
        gap={7}
        p={6}
        h={'calc(100vh - 60px)'}
        data-testid="dashboard-create-index-flex-2"
      >
        <Flex
          flex={1}
          p={6}
          flexDirection={'column'}
          rounded={'16px'}
          boxShadow={'0 4px 22.1px 0 rgba(130, 141, 168, 0.20)'}
          h={'full'}
          overflow={'auto'}
          sx={{
            scrollbarWidth: 'thin',
            scrollbarColor: 'var(--chakra-colors-myGray-300) transparent',
            '&::-webkit-scrollbar': {
              width: '6px'
            },
            '&::-webkit-scrollbar-thumb': {
              background: 'rgba(0, 0, 0, 0.06)',
              borderRadius: '3px'
            },
            '&:hover::-webkit-scrollbar-thumb': {
              background: 'rgba(0, 0, 0, 0.10)'
            },
            '&::-webkit-scrollbar-thumb:hover': {
              background: 'rgba(0, 0, 0, 0.15)'
            }
          }}
          data-testid="dashboard-create-index-flex-3"
        >
          <Box
            mb={5}
            borderBottom={'1px solid'}
            borderColor={'myGray.200'}
            data-testid="dashboard-create-index-box-2"
          >
            <Box
              color={'myGray.900'}
              fontWeight={'medium'}
              mb={2.5}
              data-testid="dashboard-create-index-box-3"
            >
              {(isToolType ? t('app:type.Tool') : 'Agent ') + t('common:support.standard.type')}
            </Box>
            <SimpleGrid columns={3} gap={2.5} pb={5} data-testid="dashboard-create-index-grid-1">
              {Object.values(createAppTypeMap)
                .filter((option) =>
                  isToolType
                    ? ToolTypeList.includes(option.type as CreateAppType)
                    : !ToolTypeList.includes(option.type as CreateAppType)
                )
                .map((option) => (
                  <AppTypeCard
                    key={option.type}
                    selectedAppType={selectedAppType}
                    onClick={() => {
                      setSelectedAppType(option.type as CreateAppType);
                      setValue(
                        'avatar',
                        createAppTypeMap[option.type as CreateAppType]?.icon || ''
                      );
                    }}
                    option={option}
                    data-testid="dashboard-create-index-apptypecard-card-1"
                  />
                ))}
            </SimpleGrid>
          </Box>
          <Box mb={5} data-testid="dashboard-create-index-box-4">
            <Box
              color={'myGray.900'}
              fontWeight={'medium'}
              mb={2.5}
              letterSpacing={'0.15px'}
              data-testid="dashboard-create-index-box-5"
            >
              {t('common:app_icon_and_name')}
            </Box>
            <Flex alignItems={'center'} data-testid="dashboard-create-index-flex-4">
              <MyTooltip
                label={t('common:set_avatar')}
                data-testid="dashboard-create-index-tooltip-1"
              >
                <Flex
                  borderRadius={'6px'}
                  w={10}
                  h={10}
                  border={'1px solid'}
                  borderColor={'myGray.200'}
                  justifyContent={'center'}
                  alignItems={'center'}
                  mr={2.5}
                  data-testid="dashboard-create-index-flex-5"
                >
                  <Avatar
                    src={avatar}
                    borderRadius={'4.667px'}
                    cursor={'pointer'}
                    onClick={handleAvatarSelectorOpen}
                    data-testid="dashboard-create-index-avatar-1"
                  />
                </Flex>
              </MyTooltip>
              <Input
                flex={1}
                h={'34px'}
                mr={selectedAppType !== AppTypeEnum.mcpToolSet ? 3 : 0}
                placeholder={t('app:unnamed_app')}
                {...register('name')}
                data-testid="dashboard-create-index-input-el-1"
              />
              {selectedAppType !== AppTypeEnum.mcpToolSet && (
                <Button
                  isLoading={isCreating}
                  onClick={handleSubmit((data) => onClickCreate(data))}
                  h={'34px'}
                  data-testid="dashboard-create-index-submit-btn"
                >
                  {t('common:Create')}
                </Button>
              )}
            </Flex>
          </Box>
          {selectedAppType === AppTypeEnum.workflow && (
            <Box mb={5} data-testid="dashboard-create-index-box-6">
              <Flex
                justifyContent={'space-between'}
                alignItems={'center'}
                mb={2.5}
                data-testid="dashboard-create-index-flex-6"
              >
                <Box
                  color={'myGray.900'}
                  fontWeight={'medium'}
                  data-testid="dashboard-create-index-box-7"
                >
                  智能生成
                </Box>
                <Button
                  size={'sm'}
                  variant={'primary'}
                  isLoading={isCreatingSmartWorkflow}
                  isDisabled={!workflowGenerationRequirement?.trim() || !copilotModel}
                  onClick={handleSubmit((data) => onClickSmartGenerate(data))}
                  data-testid="dashboard-create-index-submit-btn-1"
                >
                  确认生成
                </Button>
              </Flex>
              {modelList.length > 0 && (
                <Box mb={2.5} data-testid="dashboard-create-index-box-8">
                  <AIModelSelector
                    w={'100%'}
                    value={copilotModel}
                    list={modelList}
                    onChange={setCopilotModel}
                    data-testid="dashboard-create-index-model-selector-1"
                  />
                </Box>
              )}
              <Textarea
                minH={'170px'}
                resize={'vertical'}
                bg={'myWhite.600'}
                placeholder={
                  '业务背景：请描述业务场景、服务对象、已有系统或数据来源。\n\n核心流程：请描述用户从发起请求到完成业务目标的主要步骤。\n\n要求：请描述节点、分支、工具等要求。'
                }
                {...register('workflowGenerationRequirement')}
                data-testid="dashboard-create-index-textarea-el-1"
              />
            </Box>
          )}
          {templateData?.list && templateData.list.length > 0 && (
            <Box data-testid="dashboard-create-index-box-9">
              <Flex
                justifyContent={'space-between'}
                mb={2.5}
                data-testid="dashboard-create-index-flex-7"
              >
                <Box
                  color={'myGray.900'}
                  fontWeight={'medium'}
                  data-testid="dashboard-create-index-box-10"
                >
                  {t('app:create_by_template')}
                </Box>
                <Flex
                  alignItems={'center'}
                  cursor={'pointer'}
                  onClick={() => router.push('/dashboard/templateMarket')}
                  data-testid="dashboard-create-index-flex-8"
                >
                  <Box
                    fontSize={'mini'}
                    fontWeight={'medium'}
                    data-testid="dashboard-create-index-box-11"
                  >
                    {t('common:template_market')}
                  </Box>
                  <MyIcon
                    name={'core/chat/chevronRight'}
                    w={'14px'}
                    h={'14px'}
                    color={'myGray.500'}
                    data-testid="dashboard-create-index-icon-2"
                  />
                </Flex>
              </Flex>
              <Fade
                in={!isLoadingTemplates && templateData?.list && templateData.list.length > 0}
                data-testid="dashboard-create-index-fade-el-1"
              >
                <SimpleGrid
                  columns={[1, 3]}
                  gridGap={2.5}
                  data-testid="dashboard-create-index-grid-2"
                >
                  {templateData.list.map((item) => (
                    <MyBox
                      key={item.templateId}
                      p={4}
                      borderRadius={'10px'}
                      border={'1px solid'}
                      borderColor={'myGray.200'}
                      cursor={'pointer'}
                      boxShadow={'none'}
                      bg={'white'}
                      _hover={{
                        boxShadow:
                          '0 4px 10px 0 rgba(19, 51, 107, 0.08), 0 0 1px 0 rgba(19, 51, 107, 0.08)'
                      }}
                      isLoading={creatingTemplateId === item.templateId}
                      onClick={() => {
                        if (!creatingTemplateId) {
                          handleSubmit((data) => onClickCreate(data, item.templateId))();
                        }
                      }}
                      data-testid="dashboard-create-index-box-1-1"
                    >
                      <Box
                        position={'relative'}
                        h={28}
                        borderRadius={'12px'}
                        overflow={'hidden'}
                        mb={2}
                        data-testid="dashboard-create-index-box-12"
                      >
                        <Avatar
                          src={item.avatar}
                          position={'absolute'}
                          w={'full'}
                          opacity={0.5}
                          top={'50%'}
                          transform={'translate(0, -50%)'}
                          filter={'blur(20px)'}
                          zIndex={0}
                          data-testid="dashboard-create-index-avatar-2"
                        />
                        <Box
                          position={'absolute'}
                          top={0}
                          left={0}
                          right={0}
                          bottom={0}
                          opacity={0.08}
                          background={
                            'linear-gradient(180deg, rgba(51, 51, 51, 0.00) 50%, #333 131.5%)'
                          }
                          zIndex={1}
                          data-testid="dashboard-create-index-box-13"
                        />

                        <Box
                          position={'absolute'}
                          top={'50%'}
                          left={'50%'}
                          transform={'translate(-50%, -50%)'}
                          zIndex={2}
                          data-testid="dashboard-create-index-box-14"
                        >
                          <Avatar
                            src={item.avatar}
                            w={6}
                            borderRadius={'4px'}
                            data-testid="dashboard-create-index-avatar-3"
                          />
                        </Box>
                      </Box>

                      <Box color={'myGray.900'} data-testid="dashboard-create-index-box-15">
                        {t(item.name as any)}
                      </Box>
                      <Box
                        fontSize={'mini'}
                        color={'myGray.500'}
                        flex={1}
                        noOfLines={2}
                        mt={1}
                        data-testid="dashboard-create-index-box-16"
                      >
                        {t(item.intro as any)}
                      </Box>
                    </MyBox>
                  ))}
                </SimpleGrid>
              </Fade>
            </Box>
          )}

          {/* mcp */}
          {selectedAppType === AppTypeEnum.mcpToolSet && (
            <>
              <Box mb={5} data-testid="dashboard-create-index-box-17">
                <HeaderAuthForm
                  headerSecretValue={mcpHeaderSecret || {}}
                  onChange={(data) => {
                    setValue('mcpHeaderSecret', data);
                  }}
                  bg={'white'}
                  data-testid="dashboard-create-index-headerauthform-form-1"
                />
              </Box>

              <Box mb={5} data-testid="dashboard-create-index-box-18">
                <Box
                  color={'myGray.900'}
                  fontWeight={'medium'}
                  mb={2.5}
                  data-testid="dashboard-create-index-box-19"
                >
                  {t('app:MCP_tools_url')}
                </Box>
                <Flex alignItems={'center'} gap={2} data-testid="dashboard-create-index-flex-9">
                  <Input
                    flex={1}
                    h={8}
                    placeholder={t('app:MCP_tools_url_placeholder')}
                    {...register('mcpUrl', {
                      required: t('app:MCP_tools_url_is_empty')
                    })}
                    data-testid="dashboard-create-index-input-el-2"
                  />
                  <Button
                    size={'sm'}
                    variant={'whitePrimary'}
                    h={8}
                    isLoading={isGettingMCPTools}
                    onClick={() => {
                      const headerSecret = headerValue2StoreHeader(mcpHeaderSecret || {});
                      runGetMCPTools({
                        url: mcpUrl || '',
                        headerSecret
                      });
                    }}
                    data-testid="dashboard-create-index-btn-2"
                  >
                    {t('common:Parse')}
                  </Button>
                </Flex>
              </Box>

              <Box mb={5} data-testid="dashboard-create-index-box-20">
                <Box
                  color={'myGray.900'}
                  fontWeight={'medium'}
                  mb={2.5}
                  data-testid="dashboard-create-index-box-21"
                >
                  {t('app:MCP_tools_list')}
                </Box>
                <Box
                  borderRadius={'md'}
                  overflow={'hidden'}
                  borderWidth={'1px'}
                  position={'relative'}
                  data-testid="dashboard-create-index-box-22"
                >
                  <TableContainer
                    maxH={360}
                    minH={200}
                    overflowY={'auto'}
                    data-testid="dashboard-create-index-table-container-1"
                  >
                    <Table bg={'white'} data-testid="dashboard-create-index-table-1">
                      <Thead bg={'myGray.50'} data-testid="dashboard-create-index-thead-1">
                        <Tr data-testid="dashboard-create-index-tr-1">
                          <Th
                            fontSize={'mini'}
                            py={0}
                            h={'34px'}
                            data-testid="dashboard-create-index-th-1"
                          >
                            {t('common:Name')}
                          </Th>
                          <Th
                            fontSize={'mini'}
                            py={0}
                            h={'34px'}
                            data-testid="dashboard-create-index-th-2"
                          >
                            {t('common:plugin.Description')}
                          </Th>
                        </Tr>
                      </Thead>
                      <Tbody data-testid="dashboard-create-index-tbody-1">
                        {(mcpToolList || []).map((item: McpToolConfigType) => (
                          <Tr
                            key={item.name}
                            height={'28px'}
                            data-testid="dashboard-create-index-tr-2"
                          >
                            <Td
                              fontSize={'mini'}
                              color={'myGray.900'}
                              fontWeight={'medium'}
                              py={2}
                              maxW={'50%'}
                              overflow={'hidden'}
                              textOverflow={'ellipsis'}
                              whiteSpace={'nowrap'}
                              data-testid="dashboard-create-index-td-1"
                            >
                              {item.name}
                            </Td>
                            <Td
                              fontSize={'mini'}
                              color={'myGray.900'}
                              fontWeight={'medium'}
                              py={2}
                              maxW={'50%'}
                              overflow={'hidden'}
                              textOverflow={'ellipsis'}
                              whiteSpace={'nowrap'}
                              data-testid="dashboard-create-index-td-2"
                            >
                              {item.description}
                            </Td>
                          </Tr>
                        ))}
                      </Tbody>
                    </Table>
                  </TableContainer>
                  {(!mcpToolList || mcpToolList.length === 0) && (
                    <Center
                      position={'absolute'}
                      top={0}
                      left={0}
                      right={0}
                      bottom={0}
                      fontSize={'mini'}
                      color={'myGray.500'}
                      bg={'white'}
                      data-testid="dashboard-create-index-center-1"
                    >
                      {t('app:no_mcp_tools_list')}
                    </Center>
                  )}
                </Box>
              </Box>
              <Flex justifyContent={'end'} data-testid="dashboard-create-index-flex-10">
                <Button
                  isLoading={isCreating}
                  isDisabled={!mcpToolList || mcpToolList.length === 0}
                  onClick={handleSubmit((data) => onClickCreate(data))}
                  w={20}
                  data-testid="dashboard-create-index-submit-btn-2"
                >
                  {t('common:Create')}
                </Button>
              </Flex>
            </>
          )}
          {/* http */}
          {selectedAppType === AppTypeEnum.httpToolSet && (
            <>
              <Box mb={5} data-testid="dashboard-create-index-box-23">
                <Flex alignItems={'center'} mb={2.5} data-testid="dashboard-create-index-flex-11">
                  <Box
                    color={'myGray.900'}
                    fontWeight={'medium'}
                    data-testid="dashboard-create-index-box-24"
                  >
                    {t('app:HTTPTools_Create_Type')}
                  </Box>
                  <Flex
                    ml={'auto'}
                    alignItems={'center'}
                    gap={1}
                    data-testid="dashboard-create-index-flex-12"
                  >
                    <MyIcon
                      name={'common/info'}
                      w={'14px'}
                      h={'14px'}
                      color={'myGray.500'}
                      data-testid="dashboard-create-index-icon-3"
                    />
                    <Box
                      fontSize={'xs'}
                      color={'myGray.500'}
                      data-testid="dashboard-create-index-box-25"
                    >
                      {t('app:HTTPTools_Create_Type_Tip')}
                    </Box>
                  </Flex>
                </Flex>
                <LeftRadio
                  list={[
                    {
                      title: t('app:type.Http batch'),
                      value: HttpToolTypeEnum.batch,
                      desc: t('app:type.Http batch tip')
                    },
                    {
                      title: t('app:type.Http manual'),
                      value: HttpToolTypeEnum.manual,
                      desc: t('app:type.Http manual tip')
                    }
                  ]}
                  value={createType || HttpToolTypeEnum.batch}
                  fontSize={'xs'}
                  onChange={(e) => setValue('createType', e as HttpToolType)}
                  defaultBg={'white'}
                  activeBg={'white'}
                  py={2}
                  px={3}
                  gridGap={2.5}
                  data-testid="dashboard-create-index-leftradio-el-1"
                />
              </Box>
            </>
          )}
        </Flex>
        {isPc && (
          <Box flex={1} position={'relative'} data-testid="dashboard-create-index-box-26">
            <Box
              position={'absolute'}
              zIndex={10}
              top={'60px'}
              left={'50%'}
              transform={'translateX(-50%)'}
              w={'full'}
              data-testid="dashboard-create-index-box-27"
            >
              <Flex
                alignItems={'center'}
                justifyContent={'center'}
                data-testid="dashboard-create-index-flex-13"
              >
                <Box
                  color={'myGray.900'}
                  fontSize={'32px'}
                  fontWeight={'medium'}
                  data-testid="dashboard-create-index-box-28"
                >
                  {t(createAppTypeMap[selectedAppType].title)}
                </Box>
              </Flex>
              <Flex
                color={'myGray.500'}
                fontSize={'md'}
                letterSpacing={'0.5px'}
                px={16}
                mt={2.5}
                textAlign={'center'}
                justifyContent={'center'}
                data-testid="dashboard-create-index-flex-14"
              >
                {t(createAppTypeMap[selectedAppType].description)}
              </Flex>
            </Box>
            <MyImage
              src={createAppTypeMap[selectedAppType].imgUrl}
              w={'full'}
              position={'absolute'}
              top={0}
              left={0}
              right={0}
              bottom={0}
              style={{ pointerEvents: 'none' }}
              data-testid="dashboard-create-index-image-1"
            />
          </Box>
        )}
      </Flex>
      <AvatarUploader data-testid="dashboard-create-index-avatar-uploader-1" />
    </Box>
  );
};

export default CreateAppsPage;

export async function getServerSideProps(content: any) {
  return {
    props: {
      ...(await serviceSideProps(content, ['app', 'user']))
    }
  };
}
