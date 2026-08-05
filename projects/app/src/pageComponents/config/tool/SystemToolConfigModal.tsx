import React, { useEffect, useMemo, useRef } from 'react';
import {
  Box,
  Button,
  HStack,
  Input,
  ModalBody,
  ModalFooter,
  Switch,
  Flex,
  Text,
  Table,
  Thead,
  Tr,
  Th,
  Tbody,
  Td,
  TableContainer
} from '@chakra-ui/react';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useForm } from 'react-hook-form';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import MyNumberInput from '@fastgpt/web/components/common/Input/NumberInput';
import PopoverConfirm from '@fastgpt/web/components/common/MyPopover/PopoverConfirm';
import { deletePkgPlugin } from '@/web/core/plugin/admin/api';
import { getAdminSystemToolDetail, putAdminUpdateTool } from '@/web/core/plugin/admin/tool/api';
import { parseI18nString } from '@fastgpt/global/common/i18n/utils';
import type { InputConfigType } from '@fastgpt/global/core/workflow/type/io';
import MyDivider from '@fastgpt/web/components/common/MyDivider';
import { PluginStatusEnum } from '@fastgpt/global/core/plugin/type';
import MySelect from '@fastgpt/web/components/common/MySelect';
import { useTranslation } from 'next-i18next';
import MultipleSelect, {
  useMultipleSelect
} from '@fastgpt/web/components/common/MySelect/MultipleSelect';
import { UserTagsEnum } from '@fastgpt/global/support/user/type';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { getPluginToolTags } from '@/web/core/plugin/toolTag/api';
import { useToast } from '@fastgpt/web/hooks/useToast';
import type { UpdateToolBodyType } from '@fastgpt/global/openapi/core/plugin/admin/tool/api';

const COST_LIMITS = { max: 1000, min: 0, step: 0.1 };

const SystemToolConfigModal = ({
  toolId,
  onSuccess,
  onClose
}: {
  toolId: string;
  onSuccess: () => void;
  onClose: () => void;
}) => {
  const { t, i18n } = useTranslation();
  const { feConfigs } = useSystemStore();
  const { toast } = useToast();
  const { register, reset, handleSubmit, setValue, watch } = useForm<UpdateToolBodyType>();

  const { data: tool, loading } = useRequest(() => getAdminSystemToolDetail({ toolId }), {
    onSuccess(res) {
      // 转换 AdminSystemToolDetailType 到 UpdateToolBodyType
      const formData: Partial<UpdateToolBodyType> = {
        status: res.status,
        defaultInstalled: res.defaultInstalled,
        inputListVal: res.inputListVal,
        systemKeyCost: res.systemKeyCost,
        childTools: res.childTools?.map((t) => ({
          pluginId: t.pluginId,
          systemKeyCost: t.systemKeyCost
        })),
        promoteTags: res.promoteTags,
        hideTags: res.hideTags,
        tagIds: res.tags || []
      };
      reset(formData);
      setSelectedTags(res.tags || []);
    },
    manual: false
  });

  // 从表单 watch 可变数据
  const [status, defaultInstalled, inputListVal, promoteTags, hideTags] = watch([
    'status',
    'defaultInstalled',
    'inputListVal',
    'promoteTags',
    'hideTags'
  ]);

  // 从 tool 读取只读数据
  const inputList = tool?.inputList;
  const isFolder = tool?.isFolder;

  const { value: selectedTags, setValue: setSelectedTags } = useMultipleSelect<string>(
    tool?.tags ?? [],
    false
  );

  useEffect(() => {
    setValue('tagIds', selectedTags);
  }, [selectedTags, setValue]);

  // 是否显示系统密钥配置
  const showSystemSecretInput = !!inputList && inputList.length > 0;

  // 准备用户标签列表
  const userTagsList = UserTagsEnum.options.map((tag) => ({
    label: tag,
    value: tag
  }));

  const { data: toolTags = [], loading: loadingTags } = useRequest(getPluginToolTags, {
    manual: false
  });

  const pluginTypeSelectList = useMemo(
    () =>
      toolTags?.map((tag) => ({
        label: parseI18nString(tag.tagName, i18n.language),
        value: tag.tagId
      })) || [],
    [i18n.language, toolTags]
  );

  const hasFilteredOrphanTags = useRef(false);
  useEffect(() => {
    hasFilteredOrphanTags.current = false;
  }, [toolId]);

  useEffect(() => {
    if (!hasFilteredOrphanTags.current && tool?.tags?.length && toolTags.length > 0) {
      hasFilteredOrphanTags.current = true;
      const validTagIds = tool.tags.filter((tagId) => toolTags.some((tag) => tag.tagId === tagId));
      if (validTagIds.length !== tool.tags.length) {
        setSelectedTags(validTagIds);
      }
    }
  }, [tool?.tags, toolTags]);

  const { runAsync: onSubmit, loading: submitting } = useRequest(
    (formData: UpdateToolBodyType) =>
      putAdminUpdateTool({
        ...formData,
        pluginId: toolId
      }),
    {
      successToast: t('common:Config') + t('common:Success'),
      onSuccess() {
        onSuccess();
        onClose();
      }
    }
  );

  const { runAsync: onDelete, loading: deleteLoading } = useRequest(
    () => deletePkgPlugin({ toolId: toolId.split('-')[1] }),
    {
      onSuccess() {
        onSuccess();
        onClose();
      }
    }
  );

  // Secret input render
  const renderInputField = (item: InputConfigType) => {
    const labelSection = (
      <HStack data-testid="config-tool-system-tool-config-modal-hstack-1">
        <Box
          position={'relative'}
          fontSize={'sm'}
          fontWeight={'medium'}
          data-testid="config-tool-system-tool-config-modal-box-1"
        >
          {item.required && (
            <Box
              position={'absolute'}
              color={'red.600'}
              left={'-2'}
              top={'-1'}
              data-testid="config-tool-system-tool-config-modal-box-2"
            >
              *
            </Box>
          )}
          {item.label}
        </Box>
        {item.description && (
          <QuestionTip
            label={item.description}
            pt={1}
            data-testid="config-tool-system-tool-config-modal-question-tip-1"
          />
        )}
      </HStack>
    );

    if (item.inputType === 'switch') {
      return (
        <Box key={item.key} data-testid="config-tool-system-tool-config-modal-box-3">
          {labelSection}
          <Box mt={1} data-testid="config-tool-system-tool-config-modal-box-4">
            <Switch
              {...register(`inputListVal.${item.key}`)}
              data-testid="config-tool-system-tool-config-modal-switch-el-1"
            />
          </Box>
        </Box>
      );
    }

    return (
      <Box key={item.key} data-testid="config-tool-system-tool-config-modal-box-5">
        {labelSection}
        <Box mt={1} data-testid="config-tool-system-tool-config-modal-box-6">
          <Input
            bg={'myGray.50'}
            {...register(`inputListVal.${item.key}`, {
              required: item.required
            })}
            data-testid="config-tool-system-tool-config-modal-input-el-1"
          />
        </Box>
      </Box>
    );
  };

  const systemConfigSection = showSystemSecretInput && !!inputListVal && (
    <>
      <MyDivider my={2} data-testid="config-tool-system-tool-config-modal-divider-1" />

      {!isFolder && (
        <HStack data-testid="config-tool-system-tool-config-modal-hstack-2">
          <Box
            flex={1}
            fontSize={'sm'}
            fontWeight={'medium'}
            data-testid="config-tool-system-tool-config-modal-box-7"
          >
            {t('app:toolkit_system_key_cost')}
          </Box>
          <MyNumberInput
            width={'100px'}
            register={register}
            name="systemKeyCost"
            defaultValue={0}
            {...COST_LIMITS}
            data-testid="config-tool-system-tool-config-modal-system-key-cost-num-inp"
          />
        </HStack>
      )}
      {inputList?.map(renderInputField)}
    </>
  );

  return (
    <MyModal
      isOpen
      isLoading={loading || loadingTags}
      title={t('app:toolkit_tool_config', { name: tool?.name })}
      iconSrc={tool?.avatar}
      onClose={onClose}
      width={isFolder ? '900px' : '450px'}
      height={isFolder ? '500px' : 'auto'}
      maxW={isFolder ? '900px' : '600px'}
      bg={'white'}
      data-testid="config-tool-system-tool-config-modal-modal-1"
    >
      <ModalBody data-testid="config-tool-system-tool-config-modal-modal-body-1">
        {isFolder ? (
          <Flex gap={5} data-testid="config-tool-system-tool-config-modal-flex-1">
            <Flex
              flexDirection={'column'}
              gap={5}
              flex={'0 0 300px'}
              data-testid="config-tool-system-tool-config-modal-flex-2"
            >
              <Box
                fontWeight={'medium'}
                color={'myGray.900'}
                data-testid="config-tool-system-tool-config-modal-box-8"
              >
                {t('app:toolkit_basic_config')}
              </Box>

              <HStack data-testid="config-tool-system-tool-config-modal-hstack-3">
                <Box
                  flex={1}
                  fontSize={'sm'}
                  fontWeight={'medium'}
                  data-testid="config-tool-system-tool-config-modal-box-9"
                >
                  {t('app:toolkit_plugin_status')}
                </Box>
                <MySelect<PluginStatusEnum>
                  width={'120px'}
                  value={status}
                  list={[
                    { label: t('app:toolkit_status_normal'), value: PluginStatusEnum.Normal },
                    {
                      label: t('app:toolkit_status_soon_offline'),
                      value: PluginStatusEnum.SoonOffline
                    },
                    { label: t('app:toolkit_status_offline'), value: PluginStatusEnum.Offline }
                  ]}
                  onChange={(e) => {
                    setValue('status', e);
                    if (e !== PluginStatusEnum.Normal) {
                      setValue('defaultInstalled', false);
                    }
                  }}
                />
              </HStack>

              <HStack data-testid="config-tool-system-tool-config-modal-hstack-4">
                <Box
                  flex={1}
                  fontSize={'sm'}
                  fontWeight={'medium'}
                  data-testid="config-tool-system-tool-config-modal-box-10"
                >
                  {t('app:toolkit_default_install')}
                </Box>
                <Switch
                  isChecked={defaultInstalled}
                  onChange={(e) => {
                    const newDefaultInstalled = e.target.checked;
                    setValue('defaultInstalled', newDefaultInstalled);
                    if (newDefaultInstalled && status !== PluginStatusEnum.Normal) {
                      setValue('status', PluginStatusEnum.Normal);
                    }
                  }}
                />
              </HStack>

              <Box data-testid="config-tool-system-tool-config-modal-box-11">
                <Box
                  color={'myGray.900'}
                  fontSize={'sm'}
                  fontWeight={'medium'}
                  mb={2}
                  data-testid="config-tool-system-tool-config-modal-box-12"
                >
                  {t('app:custom_plugin_tags_label')}
                </Box>
                <MultipleSelect
                  list={pluginTypeSelectList}
                  value={selectedTags}
                  onSelect={(newTags) => {
                    if (newTags.length > 3) {
                      toast({
                        title: t('app:custom_plugin_tags_max_limit'),
                        status: 'warning'
                      });
                      return;
                    }
                    setSelectedTags(newTags);
                  }}
                  placeholder={t('app:custom_plugin_tags_label')}
                  w={'100%'}
                />
              </Box>

              {showSystemSecretInput && (
                <>
                  <HStack data-testid="config-tool-system-tool-config-modal-hstack-5">
                    <Box
                      flex={1}
                      fontSize={'sm'}
                      fontWeight={'medium'}
                      data-testid="config-tool-system-tool-config-modal-box-13"
                    >
                      {t('app:toolkit_config_system_key')}
                    </Box>
                    <Switch
                      isChecked={!!inputListVal}
                      onChange={(e) => {
                        const val = e.target.checked;
                        if (val) {
                          setValue('inputListVal', {});
                        } else {
                          setValue('inputListVal', null);
                        }
                      }}
                    />
                  </HStack>
                  {systemConfigSection}
                </>
              )}

              {feConfigs?.showWecomConfig && (
                <>
                  <Box data-testid="config-tool-system-tool-config-modal-box-14">
                    <Box
                      color={'myGray.900'}
                      fontSize={'sm'}
                      fontWeight={'medium'}
                      mb={2}
                      data-testid="config-tool-system-tool-config-modal-box-15"
                    >
                      {t('app:toolkit_promote_tags')}
                    </Box>
                    <Box
                      color={'myGray.500'}
                      fontSize={'xs'}
                      mb={2}
                      data-testid="config-tool-system-tool-config-modal-box-16"
                    >
                      {t('app:toolkit_promote_tags_tip')}
                    </Box>
                    <MultipleSelect
                      list={userTagsList}
                      value={promoteTags || []}
                      onSelect={(val) => setValue('promoteTags', val)}
                      placeholder={t('app:toolkit_select_user_tags')}
                      w={'100%'}
                    />
                  </Box>

                  <Box data-testid="config-tool-system-tool-config-modal-box-17">
                    <Box
                      color={'myGray.900'}
                      fontSize={'sm'}
                      fontWeight={'medium'}
                      mb={2}
                      data-testid="config-tool-system-tool-config-modal-box-18"
                    >
                      {t('app:toolkit_hide_tags')}
                    </Box>
                    <Box
                      color={'myGray.500'}
                      fontSize={'xs'}
                      mb={2}
                      data-testid="config-tool-system-tool-config-modal-box-19"
                    >
                      {t('app:toolkit_hide_tags_tip')}
                    </Box>
                    <MultipleSelect
                      list={userTagsList}
                      value={hideTags || []}
                      onSelect={(val) => setValue('hideTags', val)}
                      placeholder={t('app:toolkit_select_user_tags')}
                      w={'100%'}
                    />
                  </Box>
                </>
              )}
            </Flex>

            <Flex
              flex={'3 0 0'}
              flexDirection={'column'}
              data-testid="config-tool-system-tool-config-modal-flex-3"
            >
              <Box
                mb={4}
                fontWeight={'medium'}
                color={'myGray.900'}
                data-testid="config-tool-system-tool-config-modal-box-20"
              >
                {t('app:toolkit_tool_list')}
              </Box>
              <TableContainer data-testid="config-tool-system-tool-config-modal-table-container-1">
                <Table size="sm" data-testid="config-tool-system-tool-config-modal-table-1">
                  <Thead
                    bg={'myGray.50'}
                    data-testid="config-tool-system-tool-config-modal-thead-1"
                  >
                    <Tr data-testid="config-tool-system-tool-config-modal-tr-1">
                      <Th
                        fontSize="xs"
                        py={2}
                        px={2}
                        width="50px"
                        data-testid="config-tool-system-tool-config-modal-th-1"
                      >
                        {t('app:toolkit_tool_name')}
                      </Th>
                      <Th
                        fontSize="xs"
                        py={2}
                        px={2}
                        width="50px"
                        data-testid="config-tool-system-tool-config-modal-th-2"
                      >
                        {t('app:toolkit_key_price')}
                      </Th>
                    </Tr>
                  </Thead>
                  <Tbody data-testid="config-tool-system-tool-config-modal-tbody-1">
                    {tool?.childTools?.map((childTool, index) => {
                      return (
                        <Tr
                          key={childTool.pluginId}
                          data-testid="config-tool-system-tool-config-modal-tr-2"
                        >
                          <Td fontSize="xs" data-testid="config-tool-system-tool-config-modal-td-1">
                            <Text
                              fontSize="xs"
                              fontWeight="medium"
                              data-testid="config-tool-system-tool-config-modal-text-1"
                            >
                              {childTool.name}
                            </Text>
                          </Td>
                          <Td fontSize="xs" data-testid="config-tool-system-tool-config-modal-td-2">
                            <MyNumberInput
                              width={'100px'}
                              register={register}
                              defaultValue={0}
                              name={`childTools.${index}.systemKeyCost`}
                              {...COST_LIMITS}
                              data-testid="config-tool-system-tool-config-modal-num-input-1"
                            />
                            <Input
                              type="hidden"
                              {...register(`childTools.${index}.pluginId`)}
                              value={childTool.pluginId}
                              data-testid="config-tool-system-tool-config-modal-input-el-2"
                            />
                          </Td>
                        </Tr>
                      );
                    })}
                  </Tbody>
                </Table>
              </TableContainer>
            </Flex>
          </Flex>
        ) : (
          <Flex
            flexDirection={'column'}
            gap={5}
            data-testid="config-tool-system-tool-config-modal-flex-4"
          >
            <HStack data-testid="config-tool-system-tool-config-modal-hstack-6">
              <Box
                flex={1}
                fontSize={'sm'}
                fontWeight={'medium'}
                data-testid="config-tool-system-tool-config-modal-box-21"
              >
                {t('app:toolkit_plugin_status')}
              </Box>
              <MySelect<PluginStatusEnum>
                width={'120px'}
                value={status}
                list={[
                  { label: t('app:toolkit_status_normal'), value: PluginStatusEnum.Normal },
                  {
                    label: t('app:toolkit_status_soon_offline'),
                    value: PluginStatusEnum.SoonOffline
                  },
                  { label: t('app:toolkit_status_offline'), value: PluginStatusEnum.Offline }
                ]}
                onChange={(e) => {
                  setValue('status', e);
                  if (e !== PluginStatusEnum.Normal) {
                    setValue('defaultInstalled', false);
                  }
                }}
              />
            </HStack>

            <HStack data-testid="config-tool-system-tool-config-modal-hstack-7">
              <Box
                flex={1}
                fontSize={'sm'}
                fontWeight={'medium'}
                data-testid="config-tool-system-tool-config-modal-box-22"
              >
                {t('app:toolkit_default_install')}
              </Box>
              <Switch
                isChecked={defaultInstalled}
                onChange={(e) => {
                  const newDefaultInstalled = e.target.checked;
                  setValue('defaultInstalled', newDefaultInstalled);
                  if (newDefaultInstalled && status !== PluginStatusEnum.Normal) {
                    setValue('status', PluginStatusEnum.Normal);
                  }
                }}
                data-testid="config-tool-system-tool-config-modal-switch-1"
              />
            </HStack>

            {showSystemSecretInput && (
              <>
                <HStack data-testid="config-tool-system-tool-config-modal-hstack-8">
                  <Box
                    flex={1}
                    fontSize={'sm'}
                    fontWeight={'medium'}
                    data-testid="config-tool-system-tool-config-modal-box-23"
                  >
                    {t('app:toolkit_config_system_key')}
                  </Box>
                  <Switch
                    isChecked={!!inputListVal}
                    onChange={(e) => {
                      const val = e.target.checked;
                      if (val) {
                        setValue('inputListVal', {});
                      } else {
                        setValue('inputListVal', null);
                      }
                    }}
                    data-testid="config-tool-system-tool-config-modal-switch-2"
                  />
                </HStack>
                {systemConfigSection}
              </>
            )}

            <HStack data-testid="config-tool-system-tool-config-modal-hstack-9">
              <Box
                flex={'0 0 160px'}
                color={'myGray.900'}
                fontWeight={'medium'}
                fontSize={'sm'}
                mb={2}
                data-testid="config-tool-system-tool-config-modal-box-24"
              >
                {t('app:custom_plugin_tags_label')}
              </Box>
              <MultipleSelect
                list={pluginTypeSelectList}
                value={selectedTags}
                onSelect={(newTags) => {
                  if (newTags.length > 3) {
                    toast({
                      title: t('app:custom_plugin_tags_max_limit'),
                      status: 'warning'
                    });
                    return;
                  }
                  setSelectedTags(newTags);
                }}
                placeholder={t('app:custom_plugin_tags_label')}
                maxW={270}
                h={9}
                borderRadius={'sm'}
                bg={'myGray.50'}
                data-testid="config-tool-system-tool-config-modal-multi-select-1"
              />
            </HStack>

            {feConfigs?.showWecomConfig && (
              <>
                <Box data-testid="config-tool-system-tool-config-modal-box-25">
                  <Box
                    color={'myGray.900'}
                    fontSize={'sm'}
                    fontWeight={'medium'}
                    mb={2}
                    data-testid="config-tool-system-tool-config-modal-box-26"
                  >
                    {t('app:toolkit_promote_tags')}
                  </Box>
                  <Box
                    color={'myGray.500'}
                    fontSize={'xs'}
                    mb={2}
                    data-testid="config-tool-system-tool-config-modal-box-27"
                  >
                    {t('app:toolkit_promote_tags_tip')}
                  </Box>
                  <MultipleSelect
                    list={userTagsList}
                    value={promoteTags || []}
                    onSelect={(val) => setValue('promoteTags', val)}
                    placeholder={t('app:toolkit_select_user_tags')}
                    w={'100%'}
                    data-testid="config-tool-system-tool-config-modal-multi-select-2"
                  />
                </Box>

                <Box data-testid="config-tool-system-tool-config-modal-box-28">
                  <Box
                    color={'myGray.900'}
                    fontSize={'sm'}
                    fontWeight={'medium'}
                    mb={2}
                    data-testid="config-tool-system-tool-config-modal-box-29"
                  >
                    {t('app:toolkit_hide_tags')}
                  </Box>
                  <Box
                    color={'myGray.500'}
                    fontSize={'xs'}
                    mb={2}
                    data-testid="config-tool-system-tool-config-modal-box-30"
                  >
                    {t('app:toolkit_hide_tags_tip')}
                  </Box>
                  <MultipleSelect
                    list={userTagsList}
                    value={hideTags || []}
                    onSelect={(val) => setValue('hideTags', val)}
                    placeholder={t('app:toolkit_select_user_tags')}
                    w={'100%'}
                    data-testid="config-tool-system-tool-config-modal-multi-select-3"
                  />
                </Box>
              </>
            )}
          </Flex>
        )}
      </ModalBody>
      <ModalFooter
        gap={4}
        justifyContent={'space-between'}
        data-testid="config-tool-system-tool-config-modal-modal-footer-1"
      >
        <PopoverConfirm
          type="delete"
          content={t('app:confirm_delete_tool')}
          onConfirm={onDelete}
          Trigger={
            <Button variant={'whiteDanger'} isLoading={deleteLoading}>
              {t('common:Delete')}
            </Button>
          }
        />

        <Flex gap={4} data-testid="config-tool-system-tool-config-modal-flex-5">
          <Button variant={'whiteBase'} onClick={onClose}>
            {t('common:Close')}
          </Button>
          <Button isLoading={submitting} onClick={handleSubmit(onSubmit)}>
            {t('common:Confirm')}
          </Button>
        </Flex>
      </ModalFooter>
    </MyModal>
  );
};

export default SystemToolConfigModal;
