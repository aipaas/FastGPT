import React, { useEffect, useMemo, useState } from 'react';
import {
  Box,
  Button,
  Flex,
  ModalFooter,
  ModalBody,
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td,
  TableContainer,
  useTheme,
  Link,
  Input,
  IconButton
} from '@chakra-ui/react';
import {
  getOpenApiKeys,
  createAOpenApiKey,
  delOpenApiById,
  putOpenApiKey
} from '@/web/support/openapi/api';
import type { EditApiKeyProps } from '@/global/support/openapi/api';
import dayjs from 'dayjs';
import { AddIcon } from '@chakra-ui/icons';
import { useCopyData } from '@fastgpt/web/hooks/useCopyData';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { useTranslation } from 'next-i18next';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyModal from '@fastgpt/web/components/common/MyModal';
import DateTimePicker from '@fastgpt/web/components/common/DateTimePicker';
import { useForm } from 'react-hook-form';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { getDocPath } from '@/web/common/system/doc';
import MyMenu from '@fastgpt/web/components/common/MyMenu';
import { useConfirm } from '@fastgpt/web/hooks/useConfirm';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { getAppDetailById } from '@/web/core/app/api';
import type { AppDetailType } from '@fastgpt/global/core/app/type';
import { VariableInputEnum } from '@fastgpt/global/core/workflow/constants';
import { AppTypeEnum } from '@fastgpt/global/core/app/constants';

type EditProps = EditApiKeyProps & { _id?: string };
const defaultEditData: EditProps = {
  name: '',
  limit: {
    maxUsagePoints: -1
  }
};

const ApiKeyTable = ({ tips, appId }: { tips: string; appId?: string }) => {
  const { t } = useTranslation();
  const theme = useTheme();
  const { copyData } = useCopyData();
  const { feConfigs } = useSystemStore();
  const [baseUrl, setBaseUrl] = useState('https://fastgpt.io/api');
  const [editData, setEditData] = useState<EditProps>();
  const [apiKey, setApiKey] = useState('');
  const [showCallExampleModal, setShowCallExampleModal] = useState(false);
  const [appDetail, setAppDetail] = useState<AppDetailType | null>(null);

  const { ConfirmModal, openConfirm } = useConfirm({
    type: 'delete',
    content: t('common:delete_api')
  });

  const { runAsync: onclickRemove } = useRequest(delOpenApiById, {
    onSuccess() {
      refetch();
    }
  });

  const {
    data: apiKeys = [],
    loading: isGetting,
    run: refetch
  } = useRequest(() => getOpenApiKeys({ appId }), {
    manual: false,
    refreshDeps: [appId]
  });

  useEffect(() => {
    setBaseUrl(feConfigs?.customApiDomain || `${location.origin}/api`);
  }, [feConfigs?.customApiDomain]);

  useEffect(() => {
    if (appId) {
      getAppDetailById(appId).then((detail) => setAppDetail(detail));
    }
  }, [appId]);

  return (
    <MyBox
      isLoading={isGetting}
      display={'flex'}
      flexDirection={'column'}
      h={'100%'}
      position={'relative'}
      data-testid="support-apikey-table-box-1"
    >
      <Box
        display={['block', 'flex']}
        alignItems={'center'}
        data-testid="support-apikey-table-box-1-1"
      >
        <Box flex={1} data-testid="support-apikey-table-box-2">
          <Flex alignItems={'center'} data-testid="support-apikey-table-flex-1">
            <MyIcon mr={2} name={'key'} w={'20px'} data-testid="support-apikey-table-icon-1" />
            <Box color={'myGray.900'} fontSize={'16px'} data-testid="support-apikey-table-box-3">
              {t('common:support.openapi.Api manager')}
            </Box>
            {feConfigs?.docUrl && (
              <>
                <Link
                  href={
                    feConfigs.openAPIDocUrl ||
                    getDocPath('/docs/introduction/development/openapi/intro')
                  }
                  target={'_blank'}
                  ml={4}
                  color={'primary.500'}
                  fontSize={'sm'}
                  data-testid="support-apikey-table-link-1"
                >
                  {t('common:read_doc')}
                </Link>
                <Box
                  ml={2}
                  color={'primary.500'}
                  fontSize={'sm'}
                  cursor={'pointer'}
                  onClick={() => setShowCallExampleModal(true)}
                  _hover={{ textDecoration: 'underline' }}
                  data-testid="support-apikey-table-box-4"
                >
                  {t('common:support.openapi.Call example')}
                </Box>
              </>
            )}
          </Flex>
          <Box fontSize={'mini'} color={'myGray.600'} data-testid="support-apikey-table-box-5">
            {tips}
          </Box>
        </Box>
        <Flex
          mt={[2, 0]}
          bg={'myGray.100'}
          py={2}
          px={4}
          borderRadius={'md'}
          cursor={'pointer'}
          userSelect={'none'}
          onClick={() => copyData(baseUrl, t('common:support.openapi.Copy success'))}
          data-testid="support-apikey-table-flex-2"
        >
          <Box
            border={theme.borders.md}
            px={2}
            borderRadius={'md'}
            fontSize={'xs'}
            data-testid="support-apikey-table-box-6"
          >
            {t('common:support.openapi.Api baseurl')}
          </Box>
          <Box ml={2} fontSize={'sm'} data-testid="support-apikey-table-box-7">
            {baseUrl}
          </Box>
        </Flex>
        <Box mt={[2, 0]} textAlign={'right'} data-testid="support-apikey-table-box-8">
          <Button
            ml={3}
            leftIcon={<AddIcon fontSize={'md'} data-testid="support-apikey-table-add-icon-1" />}
            variant={'whitePrimary'}
            onClick={() =>
              setEditData({
                ...defaultEditData,
                appId
              })
            }
            data-testid="support-apikey-table-btn-1"
          >
            {t('common:new_create')}
          </Button>
        </Box>
      </Box>
      <TableContainer
        mt={3}
        position={'relative'}
        minH={'300px'}
        data-testid="support-apikey-table-table-container-1"
      >
        <Table data-testid="support-apikey-table-table-1">
          <Thead data-testid="support-apikey-table-thead-1">
            <Tr data-testid="support-apikey-table-tr-1">
              <Th data-testid="support-apikey-table-th-1">{t('common:Name')}</Th>
              <Th data-testid="support-apikey-table-th-2">API key</Th>
              <Th data-testid="support-apikey-table-th-3">
                {t('common:support.outlink.Usage points')}
              </Th>
              {feConfigs?.isPlus && (
                <>
                  <Th data-testid="support-apikey-table-th-4">{t('common:expired_time')}</Th>
                </>
              )}

              <Th data-testid="support-apikey-table-th-5">{t('common:create_time')}</Th>
              <Th data-testid="support-apikey-table-th-6">{t('common:last_use_time')}</Th>
              <Th data-testid="support-apikey-table-th-7" />
            </Tr>
          </Thead>
          <Tbody fontSize={'sm'} data-testid="support-apikey-table-tbody-1">
            {apiKeys.map(({ _id, name, usagePoints, limit, apiKey, createTime, lastUsedTime }) => (
              <Tr key={_id} data-testid="support-apikey-table-tr-2">
                <Td data-testid="support-apikey-table-td-1">{name}</Td>
                <Td data-testid="support-apikey-table-td-2">{apiKey}</Td>
                <Td data-testid="support-apikey-table-td-3">
                  {Math.round(usagePoints)}/
                  {feConfigs?.isPlus && limit?.maxUsagePoints && limit?.maxUsagePoints > -1
                    ? `${limit?.maxUsagePoints}`
                    : t('common:Unlimited')}
                </Td>
                {feConfigs?.isPlus && (
                  <>
                    <Td whiteSpace={'pre-wrap'} data-testid="support-apikey-table-td-4">
                      {limit?.expiredTime
                        ? dayjs(limit?.expiredTime).format('YYYY/MM/DD\nHH:mm')
                        : '-'}
                    </Td>
                  </>
                )}
                <Td whiteSpace={'pre-wrap'} data-testid="support-apikey-table-td-5">
                  {dayjs(createTime).format('YYYY/MM/DD\nHH:mm:ss')}
                </Td>
                <Td whiteSpace={'pre-wrap'} data-testid="support-apikey-table-td-6">
                  {lastUsedTime
                    ? dayjs(lastUsedTime).format('YYYY/MM/DD\nHH:mm:ss')
                    : t('common:un_used')}
                </Td>
                <Td data-testid="support-apikey-table-td-7">
                  <MyMenu
                    offset={[-50, 5]}
                    Button={
                      <IconButton
                        icon={
                          <MyIcon
                            name={'more'}
                            w={'14px'}
                            data-testid="support-apikey-table-icon-2"
                          />
                        }
                        name={'more'}
                        variant={'whitePrimary'}
                        size={'sm'}
                        aria-label={''}
                      />
                    }
                    menuList={[
                      {
                        children: [
                          {
                            label: t('common:Edit'),
                            icon: 'edit',
                            onClick: () =>
                              setEditData({
                                _id,
                                name,
                                limit,
                                appId
                              })
                          },
                          {
                            label: t('common:Delete'),
                            icon: 'delete',
                            type: 'danger',
                            onClick: () => openConfirm({ onConfirm: () => onclickRemove(_id) })()
                          }
                        ]
                      }
                    ]}
                  />
                </Td>
              </Tr>
            ))}
          </Tbody>
        </Table>
      </TableContainer>

      {!!editData && (
        <EditKeyModal
          defaultData={editData}
          onClose={() => setEditData(undefined)}
          onCreate={(id) => {
            setApiKey(id);
            refetch();
            setEditData(undefined);
          }}
          onEdit={() => {
            refetch();
            setEditData(undefined);
          }}
          data-testid="support-apikey-table-editkeymodal-modal-1"
        />
      )}
      <ConfirmModal data-testid="support-apikey-table-confirm-modal-1" />
      {!!showCallExampleModal && (
        <CallExampleModal
          app={appDetail}
          baseUrl={baseUrl}
          onClose={() => setShowCallExampleModal(false)}
          data-testid="support-apikey-table-callexamplemodal-modal-1"
        />
      )}
      <MyModal
        isOpen={!!apiKey}
        w={['400px', '600px']}
        iconSrc="keyPrimary"
        title={
          <Box data-testid="support-apikey-table-box-9">
            <Box fontWeight={'bold'} data-testid="support-apikey-table-box-10">
              {t('common:support.openapi.New api key')}
            </Box>
            <Box fontSize={'xs'} color={'myGray.600'} data-testid="support-apikey-table-box-11">
              {t('common:support.openapi.New api key tip')}
            </Box>
          </Box>
        }
        onClose={() => setApiKey('')}
        data-testid="support-apikey-table-modal-1"
      >
        <ModalBody pt={5} data-testid="support-apikey-table-modal-body-1">
          <Flex
            bg={'myGray.100'}
            px={3}
            py={2}
            whiteSpace={'pre-wrap'}
            wordBreak={'break-all'}
            cursor={'pointer'}
            borderRadius={'md'}
            userSelect={'all'}
            onClick={() => copyData(apiKey)}
            data-testid="support-apikey-table-flex-3"
          >
            <Box flex={1} data-testid="support-apikey-table-box-12">
              {apiKey}
            </Box>
            <MyIcon
              ml={1}
              name={'copy'}
              w={'16px'}
              data-testid="support-apikey-table-icon-3"
            ></MyIcon>
          </Flex>
        </ModalBody>
        <ModalFooter data-testid="support-apikey-table-modal-footer-1">
          <Button
            variant="whiteBase"
            onClick={() => setApiKey('')}
            data-testid="support-apikey-table-btn-2"
          >
            {t('common:OK')}
          </Button>
        </ModalFooter>
      </MyModal>
    </MyBox>
  );
};

export default React.memo(ApiKeyTable);

// edit link modal
function EditKeyModal({
  defaultData,
  onClose,
  onCreate,
  onEdit
}: {
  defaultData: EditProps;
  onClose: () => void;
  onCreate: (id: string) => void;
  onEdit: () => void;
}) {
  const { t } = useTranslation();
  const isEdit = useMemo(() => !!defaultData._id, [defaultData]);
  const { feConfigs } = useSystemStore();

  const {
    register,
    setValue,
    handleSubmit: submitShareChat
  } = useForm({
    defaultValues: defaultData
  });

  const { runAsync: onclickCreate, loading: creating } = useRequest(
    async (e: EditProps) => createAOpenApiKey(e),
    {
      errorToast: t('workflow:create_link_error'),
      onSuccess: onCreate
    }
  );

  const { runAsync: onclickUpdate, loading: updating } = useRequest(
    (e: EditProps) => {
      //@ts-ignore
      return putOpenApiKey(e);
    },
    {
      errorToast: t('workflow:update_link_error'),
      onSuccess: onEdit
    }
  );

  return (
    <MyModal
      isOpen={true}
      iconSrc="keyPrimary"
      title={isEdit ? t('publish:edit_api_key') : t('publish:create_api_key')}
      data-testid="support-apikey-table-modal-2"
    >
      <ModalBody data-testid="support-apikey-table-modal-body-2">
        <Flex alignItems={'center'} data-testid="support-apikey-table-flex-4">
          <FormLabel flex={'0 0 90px'} data-testid="support-apikey-table-form-label-1">
            {t('common:Name')}
          </FormLabel>
          <Input
            placeholder={t('publish:key_alias') || 'key_alias'}
            maxLength={100}
            {...register('name', {
              required: t('common:name_is_empty') || 'name_is_empty'
            })}
            data-testid="support-apikey-table-input-el-1"
          />
        </Flex>
        {feConfigs?.isPlus && (
          <>
            <Flex alignItems={'center'} mt={4} data-testid="support-apikey-table-flex-5">
              <FormLabel
                display={'flex'}
                flex={'0 0 90px'}
                alignItems={'center'}
                data-testid="support-apikey-table-form-label-2"
              >
                {t('common:support.outlink.Max usage points')}
                <QuestionTip
                  ml={1}
                  label={t('common:support.outlink.Max usage points tip')}
                  data-testid="support-apikey-table-question-tip-1"
                ></QuestionTip>
              </FormLabel>
              <Input
                {...register('limit.maxUsagePoints', {
                  min: -1,
                  max: 10000000,
                  valueAsNumber: true,
                  required: true
                })}
                data-testid="support-apikey-table-input-el-2"
              />
            </Flex>
            <Flex alignItems={'center'} mt={4} data-testid="support-apikey-table-flex-6">
              <FormLabel flex={'0 0 90px'} data-testid="support-apikey-table-form-label-3">
                {t('common:expired_time')}
              </FormLabel>
              <DateTimePicker
                value={
                  defaultData.limit?.expiredTime ? new Date(defaultData.limit.expiredTime) : null
                }
                onChange={(date) => {
                  setValue('limit.expiredTime', date || undefined);
                }}
                data-testid="support-apikey-table-datetimepicker-el-1"
              />
            </Flex>
          </>
        )}
      </ModalBody>

      <ModalFooter data-testid="support-apikey-table-modal-footer-2">
        <Button
          variant={'whiteBase'}
          mr={3}
          onClick={onClose}
          data-testid="support-apikey-table-close-btn"
        >
          {t('common:Close')}
        </Button>

        <Button
          isLoading={creating || updating}
          onClick={submitShareChat((data) => (isEdit ? onclickUpdate(data) : onclickCreate(data)))}
          data-testid="support-apikey-table-submit-share-chat-btn"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
}

// 根据变量类型获取示例值
function getVariableExampleValue(v: any, t: (key: string) => string): string {
  const type = v.type || v.valueType;

  const exampleMap: Record<string, string> = {
    input: t('common:support.openapi.example_input'),
    textarea: t('common:support.openapi.example_textarea'),
    numberInput: '123',
    select: t('common:support.openapi.example_select'),
    multipleSelect: t('common:support.openapi.example_multipleSelect'),
    switch: 'true',
    timePointSelect: '2024-01-01 10:00:00',
    timeRangeSelect: '["2024-01-01", "2024-01-31"]',
    password: t('common:support.openapi.example_password')
  };

  const typeKey = type
    .replace(/([A-Z])/g, '_$1')
    .toLowerCase()
    .replace(/^_/, '');

  // 尝试找到匹配的类型
  for (const [key, value] of Object.entries(exampleMap)) {
    if (type === key || type.includes(key)) {
      return value;
    }
  }

  // 如果是select类型，返回第一个enum值
  if (type === VariableInputEnum.select || type === VariableInputEnum.multipleSelect) {
    return v.enums?.[0]?.value || exampleMap.select;
  }

  return t('common:support.openapi.example_default');
}

// 根据变量类型获取i18n key
function getVariableTypeI18nKey(v: any): string {
  const type = v.type || v.valueType;

  const typeI18nKeyMap: Record<string, string> = {
    [VariableInputEnum.input]: 'core.workflow.inputType.textInput',
    [VariableInputEnum.textarea]: 'core.workflow.inputType.textarea',
    [VariableInputEnum.numberInput]: 'core.workflow.inputType.number input',
    [VariableInputEnum.select]: 'core.workflow.inputType.select',
    [VariableInputEnum.multipleSelect]: 'core.workflow.inputType.multipleSelect',
    [VariableInputEnum.switch]: 'core.workflow.inputType.switch',
    [VariableInputEnum.timePointSelect]: 'core.workflow.inputType.timePointSelect',
    [VariableInputEnum.timeRangeSelect]: 'core.workflow.inputType.timeRangeSelect',
    [VariableInputEnum.password]: 'core.workflow.inputType.password',
    [VariableInputEnum.file]: 'core.workflow.inputType.file'
  };

  return typeI18nKeyMap[type] || '';
}

// 生成不带注释的 curl 命令（用于复制）
// 这个函数生成的命令用于【用户复制粘贴执行】，去除所有说明注释
// 用户点击"复制"按钮后，得到的是这个简洁版本，可直接在终端运行
function generateCurlCommandWithoutComments(
  app: AppDetailType | null,
  baseUrl: string,
  t: (key: string) => string
): string {
  // 确保使用 HTTPS 协议
  const secureBaseUrl = baseUrl.replace(/^http:/, 'https:');

  // 检查应用类型：assistant 类型不需要传变量
  const isAssistant = app?.type === AppTypeEnum.assistant;
  const variables = !isAssistant ? app?.chatConfig?.variables || [] : [];
  const hasVariables = variables.length > 0;

  // 检查应用是否支持文件上传
  const fileSelectConfig = app?.chatConfig?.fileSelectConfig;
  const canUploadFile =
    fileSelectConfig?.canSelectFile ||
    fileSelectConfig?.canSelectImg ||
    fileSelectConfig?.canSelectVideo ||
    fileSelectConfig?.canSelectAudio ||
    fileSelectConfig?.canSelectCustomFileExtension;

  const variablesExample = hasVariables
    ? `,
    "variables": {
${variables.map((v) => `      "${v.label}": "${getVariableExampleValue(v, t)}"`).join(',\n')}
    }`
    : '';

  // 生成文件示例（如果应用支持文件上传）
  const filesExample = canUploadFile
    ? `,
      {
        "role": "user",
        "content": [
          {
            "type": "text",
            "text": "${t('common:support.openapi.example_text')}"
          },
          {
            "type": "file_url",
            "url": "https://your-s3-domain/xxx",
            "name": "document.pdf",
            "key": "chat-files/xxx"
          }
        ]
      }`
    : '';

  const appIdParam = app ? '' : '\n    "appId": "your_app_id",';

  return `curl '${secureBaseUrl}/v1/chat/completions' \\
  -H 'Authorization: Bearer YOUR_API_KEY' \\
  -H 'Content-Type: application/json' \\
  -d '{${appIdParam}
    "chatId": "",
    "stream": false,
    "detail": false,
    "messages": [
      {
        "role": "user",
        "content": "${t('common:support.openapi.content_text')}"
      }${filesExample}
    ]${variablesExample}
  }'`;
}

// 生成文件上传示例命令（无注释版本，用于复制）
function generateFileUploadCommand(
  app: AppDetailType | null,
  baseUrl: string,
  t: (key: string) => string
): string {
  const secureBaseUrl = baseUrl.replace(/^http:/, 'https:');
  const appId = app?._id || 'your_app_id';

  return `# ${t('common:support.openapi.file_upload_step1_desc')}
curl '${secureBaseUrl}/core/chat/file/presignChatFilePostUrl' \\
  -H 'Authorization: Bearer YOUR_API_KEY' \\
  -H 'Content-Type: application/json' \\
  -d '{
    "filename": "document.pdf",
    "appId": "${appId}",
    "chatId": "your_chat_id"
  }'

# ${t('common:support.openapi.file_upload_step2_desc')}
curl -X PUT '<url from step 1>' \\
  --data-binary @document.pdf \\
  -H 'x-amz-meta-content-disposition: <from step 1 headers>' \\
  -H 'x-amz-meta-origin-filename: <from step 1 headers>' \\
  -H 'x-amz-meta-upload-time: <from step 1 headers>'

# ${t('common:support.openapi.file_upload_step3_desc')}
curl '${secureBaseUrl}/core/chat/file/presignChatFileGetUrl' \\
  -H 'Authorization: Bearer YOUR_API_KEY' \\
  -H 'Content-Type: application/json' \\
  -d '{
    "key": "<key from step 1>",
    "appId": "${appId}"
  }'`;
}

// 调用示例弹窗组件
function CallExampleModal({
  app,
  baseUrl,
  onClose
}: {
  app: AppDetailType | null;
  baseUrl: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { copyData } = useCopyData();

  // 检查应用是否支持文件上传
  const fileSelectConfig = app?.chatConfig?.fileSelectConfig;
  const canUploadFile =
    fileSelectConfig?.canSelectFile ||
    fileSelectConfig?.canSelectImg ||
    fileSelectConfig?.canSelectVideo ||
    fileSelectConfig?.canSelectAudio ||
    fileSelectConfig?.canSelectCustomFileExtension;

  // 展示和复制都使用无注释版本，保持一致
  const curlCommand = useMemo(
    () => generateCurlCommandWithoutComments(app, baseUrl, t),
    [app, baseUrl, t]
  );

  // 文件上传示例，展示和复制都使用无注释版本
  const fileUploadCommand = useMemo(() => {
    if (!canUploadFile) return '';
    return generateFileUploadCommand(app, baseUrl, t);
  }, [app, baseUrl, canUploadFile, t]);

  // 获取参数说明表格数据
  const paramDescription = useMemo(() => {
    const isAssistant = app?.type === AppTypeEnum.assistant;
    const variables = !isAssistant ? app?.chatConfig?.variables || [] : [];

    return {
      title: t('common:support.openapi.param_desc_title'),
      headers: [
        t('common:support.openapi.param_name'),
        t('common:support.openapi.param_required'),
        t('common:support.openapi.param_type'),
        t('common:support.openapi.param_description')
      ],
      baseParams: [
        [
          'chatId',
          t('common:support.openapi.param_optional'),
          'string',
          t('common:support.openapi.chatId_comment').replace(/^#\s*/, '')
        ],
        [
          'stream',
          t('common:support.openapi.param_optional'),
          'boolean',
          t('common:support.openapi.stream_comment').replace(/^#\s*/, '')
        ],
        [
          'detail',
          t('common:support.openapi.param_optional'),
          'boolean',
          t('common:support.openapi.detail_comment').replace(/^#\s*/, '')
        ],
        [
          'messages',
          t('common:support.openapi.param_required'),
          'array',
          t('common:support.openapi.content_comment').replace(/^#\s*/, '')
        ]
      ],
      appIdParam: app
        ? []
        : [
            [
              'appId',
              t('common:support.openapi.param_required'),
              'string',
              t('common:support.openapi.appId_comment').replace(/^#\s*/, '')
            ]
          ],
      variables: variables.map((v) => {
        const typeLabel = getVariableTypeI18nKey(v)
          ? t(`common:${getVariableTypeI18nKey(v)}`)
          : t('common:support.openapi.param_name');
        return [
          `variables.${v.label}`,
          v.required
            ? t('common:support.openapi.variable_required')
            : t('common:support.openapi.variable_optional'),
          typeLabel,
          v.description || ''
        ];
      }),
      fileUploadTitle: t('common:support.openapi.file_upload_process'),
      fileUploadHeaders: [
        t('common:support.openapi.step'),
        t('common:support.openapi.api_endpoint'),
        t('common:support.openapi.param_description')
      ],
      fileUploadParams: [
        [
          `${t('common:support.openapi.step')} 1`,
          'POST /core/chat/file/presignChatFilePostUrl',
          t('common:support.openapi.file_upload_step1_desc')
        ],
        [
          `${t('common:support.openapi.step')} 2`,
          'PUT <presigned-url>',
          t('common:support.openapi.file_upload_step2_desc')
        ],
        [
          `${t('common:support.openapi.step')} 3`,
          'POST /core/chat/file/presignChatFileGetUrl',
          t('common:support.openapi.file_upload_step3_desc')
        ]
      ]
    };
  }, [app, t]);

  return (
    <MyModal
      isOpen
      onClose={onClose}
      iconSrc="code"
      title={t('common:support.openapi.Call example')}
      maxW={['90vw', '900px']}
      data-testid="support-apikey-table-modal-3"
    >
      <ModalBody data-testid="support-apikey-table-modal-body-3">
        <Box fontSize={'sm'} color={'myGray.600'} mb={3} data-testid="support-apikey-table-box-13">
          {t('common:support.openapi.Call example desc')}
        </Box>

        {/* 文件上传流程 */}
        {canUploadFile && (
          <>
            <Box
              fontSize={'sm'}
              color={'myGray.900'}
              fontWeight="bold"
              mt={4}
              mb={2}
              data-testid="support-apikey-table-box-14"
            >
              {paramDescription.fileUploadTitle}
            </Box>

            {/* 文件上传流程说明表格 */}
            <TableContainer
              mb={3}
              borderRadius={'md'}
              border={'1px solid'}
              borderColor={'myGray.200'}
              data-testid="support-apikey-table-table-container-2"
            >
              <Table size="sm" variant="simple" data-testid="support-apikey-table-simple-table">
                <Thead bg={'myGray.50'} data-testid="support-apikey-table-thead-2">
                  <Tr data-testid="support-apikey-table-tr-3">
                    {paramDescription.fileUploadHeaders.map((header, index) => (
                      <Th key={index} fontSize={'xs'} data-testid="support-apikey-table-th-8">
                        {header}
                      </Th>
                    ))}
                  </Tr>
                </Thead>
                <Tbody fontSize={'xs'} data-testid="support-apikey-table-tbody-2">
                  {paramDescription.fileUploadParams.map((row, rowIndex) => (
                    <Tr key={rowIndex} data-testid="support-apikey-table-tr-4">
                      {row.map((cell, cellIndex) => (
                        <Td key={cellIndex} data-testid="support-apikey-table-td-8">
                          {cell}
                        </Td>
                      ))}
                    </Tr>
                  ))}
                </Tbody>
              </Table>
            </TableContainer>

            {/* SSL 证书注意事项 */}
            <Box
              mb={3}
              p={3}
              bg={'yellow.50'}
              borderRadius={'md'}
              border={'1px solid'}
              borderColor={'yellow.200'}
              fontSize={'xs'}
              data-testid="support-apikey-table-box-15"
            >
              <Flex alignItems={'flex-start'} data-testid="support-apikey-table-flex-7">
                <MyIcon
                  name={'common/error'}
                  w={'14px'}
                  h={'14px'}
                  color={'yellow.600'}
                  mt={'2px'}
                  mr={2}
                  data-testid="support-apikey-table-icon-4"
                />
                <Box color={'yellow.900'} data-testid="support-apikey-table-box-16">
                  {t('common:support.openapi.ssl_note')}
                </Box>
              </Flex>
            </Box>

            {/* 文件上传示例代码块 */}
            <Box
              my={3}
              borderRadius={'md'}
              overflow={'overlay'}
              boxShadow={
                '0px 0px 1px 0px rgba(19, 51, 107, 0.08), 0px 1px 2px 0px rgba(19, 51, 107, 0.05)'
              }
              data-testid="support-apikey-table-box-17"
            >
              <Flex
                className="code-header"
                py={2}
                px={5}
                bg={'myGray.600'}
                color={'white'}
                fontSize={'sm'}
                userSelect={'none'}
                justifyContent={'space-between'}
                alignItems={'center'}
                data-testid="support-apikey-table-flex-8"
              >
                <Box data-testid="support-apikey-table-box-18">bash</Box>
                <Flex
                  cursor={'pointer'}
                  onClick={() => copyData(fileUploadCommand, t('common:copy_successful'))}
                  alignItems={'center'}
                  data-testid="support-apikey-table-flex-9"
                >
                  <MyIcon
                    name={'copy'}
                    w={'15px'}
                    h={'15px'}
                    data-testid="support-apikey-table-icon-5"
                  ></MyIcon>
                  <Box ml={1} data-testid="support-apikey-table-box-19">
                    {t('common:Copy')}
                  </Box>
                </Flex>
              </Flex>
              {/* 展示和复制内容保持一致，都使用无注释版本 */}
              <Box
                bg={'#1e1e1e'}
                p={4}
                overflow={'auto'}
                fontSize={'sm'}
                fontFamily={'monospace'}
                color={'#d4d4d4'}
                whiteSpace={'pre-wrap'}
                wordBreak={'break-word'}
                data-testid="support-apikey-table-box-20"
              >
                {fileUploadCommand}
              </Box>
            </Box>
          </>
        )}

        {/* 对话调用 */}
        <Box
          fontSize={'sm'}
          color={'myGray.900'}
          fontWeight="bold"
          mt={4}
          mb={2}
          data-testid="support-apikey-table-box-21"
        >
          {canUploadFile
            ? t('common:support.openapi.file_based_conversation')
            : t('common:support.openapi.conversation')}
        </Box>

        {/* 参数说明表格 */}
        <Box
          fontSize={'xs'}
          color={'myGray.900'}
          fontWeight="bold"
          mb={2}
          data-testid="support-apikey-table-box-22"
        >
          {paramDescription.title}
        </Box>
        <TableContainer
          mb={3}
          borderRadius={'md'}
          border={'1px solid'}
          borderColor={'myGray.200'}
          data-testid="support-apikey-table-table-container-3"
        >
          <Table size="sm" variant="simple" data-testid="support-apikey-table-simple-table-1">
            <Thead bg={'myGray.50'} data-testid="support-apikey-table-thead-3">
              <Tr data-testid="support-apikey-table-tr-5">
                {paramDescription.headers.map((header, index) => (
                  <Th key={index} fontSize={'xs'} data-testid="support-apikey-table-th-9">
                    {header}
                  </Th>
                ))}
              </Tr>
            </Thead>
            <Tbody fontSize={'xs'} data-testid="support-apikey-table-tbody-3">
              {[
                ...paramDescription.appIdParam,
                ...paramDescription.baseParams,
                ...paramDescription.variables
              ].map((row, rowIndex) => (
                <Tr key={rowIndex} data-testid="support-apikey-table-tr-6">
                  {row.map((cell, cellIndex) => (
                    <Td key={cellIndex} data-testid="support-apikey-table-td-9">
                      {cell}
                    </Td>
                  ))}
                </Tr>
              ))}
            </Tbody>
          </Table>
        </TableContainer>

        {/* SSL 证书注意事项 */}
        <Box
          mb={3}
          p={3}
          bg={'yellow.50'}
          borderRadius={'md'}
          border={'1px solid'}
          borderColor={'yellow.200'}
          fontSize={'xs'}
          data-testid="support-apikey-table-box-23"
        >
          <Flex alignItems={'flex-start'} data-testid="support-apikey-table-flex-10">
            <MyIcon
              name={'common/error'}
              w={'14px'}
              h={'14px'}
              color={'yellow.600'}
              mt={'2px'}
              mr={2}
              data-testid="support-apikey-table-icon-6"
            />
            <Box color={'yellow.900'} data-testid="support-apikey-table-box-24">
              {t('common:support.openapi.ssl_note')}
            </Box>
          </Flex>
        </Box>

        {/* 对话调用示例代码块 */}
        <Box
          my={3}
          borderRadius={'md'}
          overflow={'overlay'}
          boxShadow={
            '0px 0px 1px 0px rgba(19, 51, 107, 0.08), 0px 1px 2px 0px rgba(19, 51, 107, 0.05)'
          }
          data-testid="support-apikey-table-box-25"
        >
          <Flex
            className="code-header"
            py={2}
            px={5}
            bg={'myGray.600'}
            color={'white'}
            fontSize={'sm'}
            userSelect={'none'}
            justifyContent={'space-between'}
            alignItems={'center'}
            data-testid="support-apikey-table-flex-11"
          >
            <Box data-testid="support-apikey-table-box-26">bash</Box>
            <Flex
              cursor={'pointer'}
              onClick={() => copyData(curlCommand, t('common:copy_successful'))}
              alignItems={'center'}
              data-testid="support-apikey-table-flex-12"
            >
              <MyIcon
                name={'copy'}
                w={'15px'}
                h={'15px'}
                data-testid="support-apikey-table-icon-7"
              ></MyIcon>
              <Box ml={1} data-testid="support-apikey-table-box-27">
                {t('common:Copy')}
              </Box>
            </Flex>
          </Flex>
          {/* 展示和复制内容保持一致，都使用无注释版本 */}
          <Box
            bg={'#1e1e1e'}
            p={4}
            overflow={'auto'}
            fontSize={'sm'}
            fontFamily={'monospace'}
            color={'#d4d4d4'}
            whiteSpace={'pre-wrap'}
            wordBreak={'break-word'}
            data-testid="support-apikey-table-box-28"
          >
            {curlCommand}
          </Box>
        </Box>
      </ModalBody>
    </MyModal>
  );
}
