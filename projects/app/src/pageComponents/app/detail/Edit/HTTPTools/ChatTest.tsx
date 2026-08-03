import { useChatStore } from '@/web/core/chat/context/useChatStore';
import React, { useEffect, useMemo, useState } from 'react';
import { useContextSelector } from 'use-context-selector';
import { AppContext } from '../../context';
import ChatItemContextProvider from '@/web/core/chat/context/chatItemContext';
import ChatRecordContextProvider from '@/web/core/chat/context/chatRecordContext';
import { Box, Button, Center, Flex, HStack } from '@chakra-ui/react';
import { cardStyles } from '../../constants';
import { useTranslation } from 'next-i18next';
import { type HttpToolConfigType } from '@fastgpt/global/core/app/tool/httpTool/type';
import { useForm } from 'react-hook-form';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import Markdown from '@/components/Markdown';
import { postRunHTTPTool } from '@/web/core/app/api/httpTools';
import { type StoreSecretValueType } from '@fastgpt/global/common/secret/type';
import { valueTypeToInputType } from '@/components/core/app/formRender/utils';
import { getNodeInputTypeFromSchemaInputType } from '@fastgpt/global/core/app/jsonschema';
import LabelAndFormRender from '@/components/core/app/formRender/LabelAndForm';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import ValueTypeLabel from '../../WorkflowComponents/Flow/nodes/render/ValueTypeLabel';
import LightRowTabs from '@fastgpt/web/components/common/Tabs/LightRowTabs';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';

const ChatTest = ({
  currentTool,
  baseUrl,
  headerSecret,
  customHeaders
}: {
  currentTool?: HttpToolConfigType;
  baseUrl: string;
  headerSecret: StoreSecretValueType;
  customHeaders: Record<string, string>;
}) => {
  const { t } = useTranslation();

  const [output, setOutput] = useState<string>('');

  const form = useForm();
  const { handleSubmit, reset } = form;
  const [activeTab, setActiveTab] = useState<'input' | 'output'>('input');

  const tabList = [
    { label: t('common:Input'), value: 'input' as const },
    { label: t('common:Output'), value: 'output' as const }
  ];

  useEffect(() => {
    reset({});
    setOutput('');
  }, [currentTool, reset]);

  const { runAsync: runTool, loading: isRunning } = useRequest(
    async (data: Record<string, any>) => {
      if (!currentTool) return;
      return postRunHTTPTool({
        baseUrl,
        params: data,
        headerSecret: currentTool.headerSecret || headerSecret,
        toolPath: currentTool.path,
        method: currentTool.method,
        customHeaders: customHeaders,
        staticParams: currentTool.staticParams,
        staticHeaders: currentTool.staticHeaders,
        staticBody: currentTool.staticBody
      });
    },
    {
      onSuccess: (res) => {
        try {
          const resStr = JSON.stringify(res, null, 2);
          setOutput(resStr);
          setActiveTab('output');
        } catch (error) {
          console.error(error);
        }
      }
    }
  );

  return (
    <Flex h={'full'} gap={2} data-testid="app-detail-edit-httptools-chat-test-flex-1">
      <Box
        flex={'1 0 0'}
        w={0}
        display={'flex'}
        position={'relative'}
        flexDirection={'column'}
        h={'full'}
        py={4}
        {...cardStyles}
        boxShadow={'3'}
        data-testid="app-detail-edit-httptools-chat-test-box-1"
      >
        <Flex px={[2, 5]} pb={'17px'} data-testid="app-detail-edit-httptools-chat-test-flex-2">
          <Box
            fontSize={['md', 'lg']}
            fontWeight={'bold'}
            color={'myGray.900'}
            mr={3}
            data-testid="app-detail-edit-httptools-chat-test-box-2"
          >
            {t('app:chat_debug')}
          </Box>
          <Box flex={1} data-testid="app-detail-edit-httptools-chat-test-box-3" />
        </Flex>

        {!currentTool ? (
          <Center data-testid="app-detail-edit-httptools-chat-test-center-1">
            <EmptyTip
              text={t('app:empty_tool_tips')}
              data-testid="app-detail-edit-httptools-chat-test-empty-tip-1"
            />
          </Center>
        ) : (
          <>
            <Box px={[2, 5]} mb={6} data-testid="app-detail-edit-httptools-chat-test-box-4">
              <LightRowTabs
                gap={4}
                list={tabList}
                value={activeTab}
                onChange={(value) => {
                  setActiveTab(value);
                }}
                data-testid="app-detail-edit-httptools-chat-test-light-row-tabs-1"
              />
            </Box>

            {activeTab === 'input' ? (
              <Box
                flex={1}
                px={[2, 5]}
                overflow={'auto'}
                data-testid="app-detail-edit-httptools-chat-test-box-5"
              >
                {Object.keys(currentTool?.inputSchema?.properties || {}).length > 0 ? (
                  <>
                    <Box
                      border={'1px solid'}
                      borderColor={'myGray.200'}
                      borderRadius={'8px'}
                      p={3}
                      data-testid="app-detail-edit-httptools-chat-test-box-6"
                    >
                      {Object.entries(currentTool?.inputSchema?.properties || {}).map(
                        ([paramName, paramInfo]) => {
                          const inputType = valueTypeToInputType(
                            getNodeInputTypeFromSchemaInputType({ type: paramInfo.type })
                          );
                          const required = currentTool?.inputSchema?.required?.includes(paramName);

                          return (
                            <LabelAndFormRender
                              label={
                                <HStack
                                  spacing={0}
                                  mr={2}
                                  data-testid="app-detail-edit-httptools-chat-test-hstack-1"
                                >
                                  <FormLabel
                                    required={required}
                                    data-testid="app-detail-edit-httptools-chat-test-form-label-1"
                                  >
                                    {paramName}
                                  </FormLabel>
                                  <ValueTypeLabel
                                    valueType={getNodeInputTypeFromSchemaInputType({
                                      type: paramInfo.type,
                                      arrayItems: paramInfo.items
                                    })}
                                    h={'auto'}
                                    data-testid="app-detail-edit-httptools-chat-test-valuetypelabel-label-1"
                                  />
                                </HStack>
                              }
                              required={required}
                              key={paramName}
                              inputType={inputType}
                              fieldName={paramName}
                              form={form}
                              description={paramName}
                            />
                          );
                        }
                      )}
                    </Box>
                  </>
                ) : (
                  <Box
                    fontWeight={'medium'}
                    pb={4}
                    px={2}
                    data-testid="app-detail-edit-httptools-chat-test-box-7"
                  >
                    {t('app:this_tool_requires_no_input')}
                  </Box>
                )}

                <Button
                  mt={3}
                  isLoading={isRunning}
                  onClick={handleSubmit(runTool)}
                  data-testid="app-detail-edit-httptools-chat-test-submit-btn"
                >
                  {t('common:Run')}
                </Button>
              </Box>
            ) : (
              <Box
                flex={1}
                px={[2, 5]}
                overflow={'auto'}
                data-testid="app-detail-edit-httptools-chat-test-box-8"
              >
                {output && (
                  <Box data-testid="app-detail-edit-httptools-chat-test-box-9">
                    <Markdown
                      source={`~~~json\n${output}`}
                      data-testid="app-detail-edit-httptools-chat-test-markdown-1"
                    />
                  </Box>
                )}
              </Box>
            )}
          </>
        )}
      </Box>
    </Flex>
  );
};

const Render = ({
  currentTool,
  baseUrl,
  headerSecret,
  customHeaders
}: {
  currentTool?: HttpToolConfigType;
  baseUrl: string;
  headerSecret: StoreSecretValueType;
  customHeaders: Record<string, string>;
}) => {
  const { chatId } = useChatStore();
  const { appDetail } = useContextSelector(AppContext, (v) => v);

  const chatRecordProviderParams = useMemo(
    () => ({
      chatId: chatId,
      appId: appDetail._id
    }),
    [appDetail._id, chatId]
  );

  return (
    <ChatItemContextProvider
      showRouteToDatasetDetail={true}
      canDownloadSource={true}
      isShowCite={true}
      isShowFullText={true}
      showRunningStatus={true}
      showSkillReferences={true}
      showWholeResponse={true}
      data-testid="app-detail-edit-httptools-chat-test-chatitemcontextprovider-"
    >
      <ChatRecordContextProvider
        params={chatRecordProviderParams}
        data-testid="app-detail-edit-httptools-chat-test-chatrecordcontextprovide"
      >
        <ChatTest
          currentTool={currentTool}
          baseUrl={baseUrl}
          headerSecret={headerSecret}
          customHeaders={customHeaders}
          data-testid="app-detail-edit-httptools-chat-test-chattest-el-1"
        />
      </ChatRecordContextProvider>
    </ChatItemContextProvider>
  );
};

export default React.memo(Render);
