import {
  Box,
  Button,
  Center,
  Flex,
  ModalBody,
  ModalFooter,
  Switch,
  useDisclosure
} from '@chakra-ui/react';
import React, { useState } from 'react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import { useTranslation } from 'next-i18next';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { AppContext } from '../../context';
import { useContextSelector } from 'use-context-selector';
import MyIconButton from '@fastgpt/web/components/common/Icon/button';
import { type HttpToolConfigType } from '@fastgpt/global/core/app/tool/httpTool/type';
import MyModal from '@fastgpt/web/components/common/MyModal';
import Avatar from '@fastgpt/web/components/common/Avatar';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { putUpdateHttpTool } from '@/web/core/app/api/httpTools';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import SchemaConfigModal from './SchemaConfigModal';
import ManualToolModal from './ManualToolModal';
import type { StoreSecretValueType } from '@fastgpt/global/common/secret/type';
import type { UpdateHttpToolsBodyType } from '@fastgpt/global/openapi/core/app/httpTools/api';

const EditForm = ({
  currentTool,
  setCurrentTool,
  toolList,
  baseUrl,
  headerSecret,
  customHeaders,
  apiSchemaStr
}: {
  currentTool?: HttpToolConfigType;
  setCurrentTool?: (tool: HttpToolConfigType) => void;
  toolList?: HttpToolConfigType[];
  baseUrl?: string;
  headerSecret?: StoreSecretValueType;
  customHeaders?: string;
  apiSchemaStr?: string;
}) => {
  const { t } = useTranslation();

  const appDetail = useContextSelector(AppContext, (v) => v.appDetail);
  const reloadApp = useContextSelector(AppContext, (v) => v.reloadApp);

  const [toolDetail, setToolDetail] = useState<HttpToolConfigType | null>(null);
  const [editingManualTool, setEditingManualTool] = useState<HttpToolConfigType | null>(null);

  const isBatchMode = apiSchemaStr !== undefined;

  const {
    onOpen: onOpenConfigModal,
    isOpen: isOpenConfigModal,
    onClose: onCloseConfigModal
  } = useDisclosure();

  const { runAsync: runDeleteHttpTool, loading: isDeletingTool } = useRequest(
    async (updatedToolList: HttpToolConfigType[]) =>
      await putUpdateHttpTool({
        appId: appDetail._id,
        toolList: updatedToolList
      }),
    {
      manual: true,
      onSuccess: () => {
        reloadApp();
      },
      successToast: t('common:delete_success'),
      errorToast: t('common:delete_failed')
    }
  );

  return (
    <>
      <Box p={6} data-testid="app-detail-edit-httptools-edit-form-box-1">
        <Flex alignItems={'center'} data-testid="app-detail-edit-httptools-edit-form-flex-1">
          <MyIcon
            name={'common/list'}
            w={'20px'}
            color={'primary.600'}
            data-testid="app-detail-edit-httptools-edit-form-icon-1"
          />
          <FormLabel ml={2} flex={1} data-testid="app-detail-edit-httptools-edit-form-form-label-1">
            {t('app:HTTP_tools_list_with_number', {
              total: toolList?.length || 0
            })}
          </FormLabel>
          {isBatchMode ? (
            <Button
              px={'2'}
              leftIcon={
                <MyIcon
                  name={toolList?.length && toolList.length > 0 ? 'change' : 'common/setting'}
                  w={'18px'}
                  data-testid="app-detail-edit-httptools-edit-form-icon-2"
                />
              }
              onClick={onOpenConfigModal}
              data-testid="app-detail-edit-httptools-edit-form-open-config-modal-btn"
            >
              {toolList?.length && toolList.length > 0 ? t('common:Config') : t('app:Start_config')}
            </Button>
          ) : (
            <Button
              px={'2'}
              leftIcon={
                <MyIcon
                  name={'common/addLight'}
                  w={'18px'}
                  data-testid="app-detail-edit-httptools-edit-form-icon-3"
                />
              }
              onClick={() =>
                setEditingManualTool({
                  name: '',
                  description: '',
                  inputSchema: { type: 'object' },
                  outputSchema: { type: 'object' },
                  path: '',
                  method: 'POST'
                })
              }
              data-testid="app-detail-edit-httptools-edit-form-btn-1"
            >
              {t('common:Add')}
            </Button>
          )}
        </Flex>

        <MyBox
          mt={3}
          isLoading={isDeletingTool}
          data-testid="app-detail-edit-httptools-edit-form-box-1-1"
        >
          {toolList && toolList.length > 0 ? (
            toolList.map((tool, index) => {
              return (
                <MyBox
                  key={tool.name}
                  role="group"
                  position="relative"
                  border={'1px solid'}
                  {...(currentTool?.name === tool.name
                    ? {
                        borderRadius: '8px',
                        borderColor: 'primary.600',
                        borderBottomColor: 'primary.600',
                        boxShadow:
                          '0px 4px 4px 0px rgba(19, 51, 107, 0.05), 0px 0px 1px 0px rgba(19, 51, 107, 0.08)'
                      }
                    : {
                        borderRadius: 'none',
                        borderColor: 'transparent',
                        borderBottomColor: 'myGray.150',
                        boxShadow: 'none'
                      })}
                  _hover={{
                    borderRadius: '8px',
                    boxShadow:
                      '0px 4px 4px 0px rgba(19, 51, 107, 0.05), 0px 0px 1px 0px rgba(19, 51, 107, 0.08)'
                  }}
                  cursor={'pointer'}
                  onClick={() => {
                    setCurrentTool?.(tool);
                  }}
                  data-testid="app-detail-edit-httptools-edit-form-box-2"
                >
                  <Flex
                    alignItems={'center'}
                    py={3}
                    px={3}
                    data-testid="app-detail-edit-httptools-edit-form-flex-2"
                  >
                    <Box
                      maxW={'full'}
                      pl={2}
                      position="relative"
                      width="calc(100% - 30px)"
                      data-testid="app-detail-edit-httptools-edit-form-box-2-1"
                    >
                      <Flex
                        alignItems="center"
                        gap={2}
                        mb={1}
                        w={'full'}
                        data-testid="app-detail-edit-httptools-edit-form-flex-3"
                      >
                        <Box
                          flex={'0 0 40px'}
                          data-testid="app-detail-edit-httptools-edit-form-box-3"
                        >
                          {renderHttpMethod(tool.method)}
                        </Box>
                        <Box
                          color={'myGray.900'}
                          fontSize={'14px'}
                          lineHeight={'20px'}
                          letterSpacing={'0.25px'}
                          whiteSpace={'nowrap'}
                          overflow={'hidden'}
                          textOverflow={'ellipsis'}
                          maxW={'200px'}
                          data-testid="app-detail-edit-httptools-edit-form-box-4"
                        >
                          {tool.name}
                        </Box>
                        <Box
                          w={'1px'}
                          h={'12px'}
                          bg={'myGray.250'}
                          data-testid="app-detail-edit-httptools-edit-form-box-5"
                        ></Box>
                        <Box
                          color={'myGray.600'}
                          fontSize={'14px'}
                          lineHeight={'20px'}
                          letterSpacing={'0.25px'}
                          whiteSpace={'nowrap'}
                          overflow={'hidden'}
                          textOverflow={'ellipsis'}
                          maxW={'200px'}
                          data-testid="app-detail-edit-httptools-edit-form-box-6"
                        >
                          {tool.path}
                        </Box>
                      </Flex>
                      <Box
                        overflow="hidden"
                        whiteSpace="nowrap"
                        color={'myGray.500'}
                        textOverflow="ellipsis"
                        fontSize={'12px'}
                        lineHeight={'16px'}
                        letterSpacing={'0.048px'}
                        data-testid="app-detail-edit-httptools-edit-form-box-7"
                      >
                        {tool.description || t('app:tools_no_description')}
                      </Box>
                    </Box>
                    <Box flex={1} data-testid="app-detail-edit-httptools-edit-form-box-8" />
                  </Flex>

                  <Flex
                    position="absolute"
                    right={3}
                    top="50%"
                    transform="translateY(-50%)"
                    gap={2}
                    display="none"
                    _groupHover={{ display: 'flex' }}
                    bg="linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,255,255,1) 15%, rgba(255,255,255,1) 100%)"
                    paddingLeft="20px"
                    data-testid="app-detail-edit-httptools-edit-form-flex-4"
                  >
                    {isBatchMode ? (
                      <MyIconButton
                        size={'16px'}
                        icon={'common/detail'}
                        p={2}
                        border={'1px solid'}
                        borderColor={'myGray.250'}
                        hoverBg={'rgba(51, 112, 255, 0.10)'}
                        hoverBorderColor={'primary.300'}
                        tip={t('app:HTTP_tools_detail')}
                        onClick={(e) => {
                          e.stopPropagation();
                          setToolDetail(tool);
                        }}
                        data-testid="app-detail-edit-httptools-edit-form-icon-btn-1"
                      />
                    ) : (
                      <>
                        <MyIconButton
                          size={'16px'}
                          icon={'edit'}
                          p={2}
                          border={'1px solid'}
                          borderColor={'myGray.250'}
                          hoverBg={'rgba(51, 112, 255, 0.10)'}
                          hoverBorderColor={'primary.300'}
                          tip={t('common:Edit')}
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingManualTool(tool);
                          }}
                          data-testid="app-detail-edit-httptools-edit-form-icon-btn-2"
                        />
                        <MyIconButton
                          size={'16px'}
                          icon={'delete'}
                          p={2}
                          border={'1px solid'}
                          borderColor={'myGray.250'}
                          _hover={{
                            color: 'red.500',
                            bg: 'rgba(255, 0, 0, 0.10)',
                            borderColor: 'red.300'
                          }}
                          tip={t('common:Delete')}
                          onClick={(e) => {
                            e.stopPropagation();
                            const updatedToolList =
                              toolList?.filter((t) => t.name !== tool.name) || [];
                            runDeleteHttpTool(updatedToolList);
                          }}
                          data-testid="app-detail-edit-httptools-edit-form-icon-btn-3"
                        />
                      </>
                    )}
                  </Flex>
                </MyBox>
              );
            })
          ) : (
            <Center
              h={24}
              fontSize={'14px'}
              data-testid="app-detail-edit-httptools-edit-form-center-1"
            >
              {isBatchMode ? t('app:http_toolset_config_tips') : t('app:http_toolset_add_tips')}
            </Center>
          )}
        </MyBox>
      </Box>

      {isOpenConfigModal && (
        <SchemaConfigModal
          onClose={onCloseConfigModal}
          data-testid="app-detail-edit-httptools-edit-form-schemaconfigmodal-modal-"
        />
      )}
      {toolDetail && (
        <ToolDetailModal
          tool={toolDetail}
          onClose={() => setToolDetail(null)}
          toolList={toolList || []}
          baseUrl={baseUrl || ''}
          apiSchemaStr={apiSchemaStr || ''}
          headerSecret={headerSecret || {}}
          customHeaders={customHeaders || '{}'}
          data-testid="app-detail-edit-httptools-edit-form-tooldetailmodal-modal-1"
        />
      )}
      {editingManualTool && (
        <ManualToolModal
          onClose={() => setEditingManualTool(null)}
          editingTool={editingManualTool}
          data-testid="app-detail-edit-httptools-edit-form-manualtoolmodal-modal-1"
        />
      )}
    </>
  );
};

export default React.memo(EditForm);

const ToolDetailModal = ({
  tool,
  onClose,
  toolList,
  baseUrl,
  apiSchemaStr,
  headerSecret,
  customHeaders
}: {
  tool: HttpToolConfigType;
  onClose: () => void;
  toolList: HttpToolConfigType[];
  baseUrl: string;
  apiSchemaStr: string;
  headerSecret: StoreSecretValueType;
  customHeaders: string;
}) => {
  const { t } = useTranslation();
  const appDetail = useContextSelector(AppContext, (v) => v.appDetail);
  const reloadApp = useContextSelector(AppContext, (v) => v.reloadApp);

  const [enabledParams, setEnabledParams] = useState<Set<string>>(() => {
    const initial = new Set<string>();
    Object.entries(tool.inputSchema?.properties || {}).forEach(([key, value]) => {
      if (value['x-tool-description'] !== '') {
        initial.add(key);
      }
    });
    return initial;
  });

  const { runAsync: runUpdateHttpPlugin, loading: isUpdating } = useRequest(
    async (data: UpdateHttpToolsBodyType) => await putUpdateHttpTool(data),
    {
      manual: true,
      successToast: t('common:update_success'),
      onSuccess: () => {
        onClose();
        reloadApp();
      },
      errorToast: t('common:update_failed')
    }
  );

  return (
    <MyModal
      isOpen={true}
      iconSrc="common/detail"
      iconColor={'primary.600'}
      title={t('app:tool_detail')}
      onClose={onClose}
      w={'530px'}
      data-testid="app-detail-edit-httptools-edit-form-modal-1"
    >
      <ModalBody pt={0} data-testid="app-detail-edit-httptools-edit-form-modal-body-1">
        <Flex
          py={6}
          borderBottom={'1px solid'}
          borderColor={'myGray.200'}
          data-testid="app-detail-edit-httptools-edit-form-flex-5"
        >
          <Avatar
            src={appDetail.avatar}
            borderRadius={'md'}
            w={'40px'}
            data-testid="app-detail-edit-httptools-edit-form-avatar-1"
          />
          <Box ml={'14px'} data-testid="app-detail-edit-httptools-edit-form-box-9">
            <Box
              fontSize={'16px'}
              color={'myGray.900'}
              data-testid="app-detail-edit-httptools-edit-form-box-10"
            >
              {tool.name}
            </Box>
            <Box
              fontSize={'12px'}
              color={'myGray.500'}
              data-testid="app-detail-edit-httptools-edit-form-box-11"
            >
              {tool.description}
            </Box>
          </Box>
        </Flex>

        <Flex
          py={'16px'}
          borderBottom={'1px solid'}
          borderColor={'myGray.200'}
          gap={2}
          alignItems={'center'}
          data-testid="app-detail-edit-httptools-edit-form-flex-6"
        >
          <Box data-testid="app-detail-edit-httptools-edit-form-box-12">
            {renderHttpMethod(tool.method)}
          </Box>
          <Box
            color={'myGray.600'}
            fontSize={'14px'}
            fontStyle={'normal'}
            fontWeight={'400'}
            lineHeight={'20px'}
            letterSpacing={'0.25px'}
            data-testid="app-detail-edit-httptools-edit-form-box-13"
          >
            {tool.path}
          </Box>
        </Flex>

        <Box
          mt={6}
          color={'myGray.900'}
          fontWeight={'medium'}
          data-testid="app-detail-edit-httptools-edit-form-box-14"
        >
          {t('common:Params')}
        </Box>

        <Flex
          justifyContent={'space-between'}
          my={2}
          py={'10px'}
          px={3}
          borderRadius={'6px'}
          bg={'myGray.100'}
          color={'myGray.600'}
          fontSize={'12px'}
          fontWeight={'500'}
          data-testid="app-detail-edit-httptools-edit-form-flex-7"
        >
          <Box data-testid="app-detail-edit-httptools-edit-form-box-15">
            {t('workflow:tool_params.params_description')}
          </Box>
          <Box
            display={'flex'}
            alignItems={'center'}
            gap={1}
            data-testid="app-detail-edit-httptools-edit-form-box-16"
          >
            {t('workflow:field_used_as_tool_input')}
            <QuestionTip
              label={t('app:tool_tip')}
              data-testid="app-detail-edit-httptools-edit-form-question-tip-1"
            />
          </Box>
        </Flex>

        <Box mt={3} px={3} data-testid="app-detail-edit-httptools-edit-form-box-17">
          {Object.entries(tool.inputSchema?.properties || {}).map(
            ([paramName, paramInfo]: [string, any]) => (
              <Box
                key={paramName}
                py={2}
                borderBottom={'1px solid'}
                borderColor={'myGray.150'}
                display={'flex'}
                justifyContent={'space-between'}
                alignItems={'center'}
                data-testid="app-detail-edit-httptools-edit-form-box-18"
              >
                <Box pr={4} data-testid="app-detail-edit-httptools-edit-form-box-19">
                  <Flex
                    alignItems="center"
                    data-testid="app-detail-edit-httptools-edit-form-flex-8"
                  >
                    {tool.inputSchema?.required?.includes(paramName) && (
                      <Box
                        mr={1}
                        color="red.500"
                        data-testid="app-detail-edit-httptools-edit-form-box-20"
                      >
                        *
                      </Box>
                    )}
                    <Box
                      fontSize="14px"
                      color="myGray.900"
                      data-testid="app-detail-edit-httptools-edit-form-box-21"
                    >
                      {paramName}
                    </Box>

                    <Box
                      ml={1}
                      fontSize={'12px'}
                      color={'myGray.600'}
                      px={1}
                      bg={'myGray.25'}
                      borderRadius={'sm'}
                      border={'1px solid'}
                      borderColor={'myGray.200'}
                      data-testid="app-detail-edit-httptools-edit-form-box-22"
                    >
                      {paramInfo.type}
                    </Box>
                  </Flex>
                  <Box
                    mt={1}
                    fontSize="13px"
                    color="myGray.600"
                    data-testid="app-detail-edit-httptools-edit-form-box-23"
                  >
                    {paramInfo.description}
                  </Box>
                </Box>
                <Switch
                  isChecked={enabledParams.has(paramName)}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setEnabledParams((prev) => {
                      const next = new Set(prev);
                      if (checked) {
                        next.add(paramName);
                      } else {
                        next.delete(paramName);
                      }
                      return next;
                    });
                  }}
                  data-testid="app-detail-edit-httptools-edit-form-switch-1"
                />
              </Box>
            )
          )}
        </Box>
      </ModalBody>
      <ModalFooter
        mx={'28px'}
        px={0}
        gap={3}
        data-testid="app-detail-edit-httptools-edit-form-modal-footer-1"
      >
        <Button
          variant={'whiteBase'}
          onClick={onClose}
          data-testid="app-detail-edit-httptools-edit-form-close-btn"
        >
          {t('common:Close')}
        </Button>
        {Object.keys(tool.inputSchema?.properties || {}).length > 0 && (
          <Button
            size={'md'}
            isLoading={isUpdating}
            onClick={() => {
              const updatedTool = {
                ...tool,
                inputSchema: {
                  ...tool.inputSchema,
                  properties: Object.fromEntries(
                    Object.entries(tool.inputSchema?.properties || {}).map(([key, value]) => [
                      key,
                      {
                        ...value,
                        'x-tool-description': enabledParams.has(key) ? value.description || key : ''
                      }
                    ])
                  )
                }
              };

              const updatedToolList = toolList.map((item) =>
                item.name === tool.name ? updatedTool : item
              );

              runUpdateHttpPlugin({
                appId: appDetail._id,
                toolList: updatedToolList,
                baseUrl,
                apiSchemaStr,
                headerSecret,
                customHeaders
              });
            }}
            data-testid="app-detail-edit-httptools-edit-form-btn-2"
          >
            {t('common:Confirm')}
          </Button>
        )}
      </ModalFooter>
    </MyModal>
  );
};

const renderHttpMethod = (method?: string) => {
  if (!method) return null;

  const HTTP_METHOD_STYLES = {
    GET: { bg: 'green.50', color: 'green.600' },
    POST: { bg: 'yellow.50', color: 'yellow.600' },
    PUT: { bg: 'blue.50', color: 'blue.600' },
    DELETE: { bg: 'red.50', color: 'red.600' },
    PATCH: { bg: 'adora.50', color: 'adora.600' },
    DEFAULT: { bg: 'adora.50', color: 'adora.600' }
  };

  const methodUpper = method.toUpperCase();
  const style =
    HTTP_METHOD_STYLES[methodUpper as keyof typeof HTTP_METHOD_STYLES] ||
    HTTP_METHOD_STYLES.DEFAULT;

  return (
    <Box
      display="inline-flex"
      padding="2px 4px"
      justifyContent="center"
      alignItems="center"
      borderRadius="4px"
      fontSize="12px"
      fontWeight="500"
      lineHeight="16px"
      {...style}
      data-testid="app-detail-edit-httptools-edit-form-box-24"
    >
      {methodUpper}
    </Box>
  );
};
