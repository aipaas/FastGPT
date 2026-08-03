import React, { useMemo, useState } from 'react';
import {
  Flex,
  Box,
  Button,
  TableContainer,
  Table,
  Thead,
  Tr,
  Th,
  Td,
  Tbody,
  ModalFooter,
  ModalBody,
  Input,
  Switch,
  Link,
  IconButton,
  HStack,
  UnorderedList,
  ListItem
} from '@chakra-ui/react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useLoading } from '@fastgpt/web/hooks/useLoading';
import { useQuery } from '@tanstack/react-query';
import {
  getShareChatList,
  delShareChatById,
  createShareChat,
  putShareChat
} from '@/web/support/outLink/api';
import { formatTimeToChatTime } from '@fastgpt/global/common/string/time';
import { useCopyData } from '@fastgpt/web/hooks/useCopyData';
import { useForm } from 'react-hook-form';
import { defaultOutLinkForm } from '@/web/core/app/constants';
import type { OutLinkEditType, OutLinkSchemaType } from '@fastgpt/global/support/outLink/type';
import { PublishChannelEnum } from '@fastgpt/global/support/outLink/constant';
import { useTranslation } from 'next-i18next';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import MyModal from '@fastgpt/web/components/common/MyModal';
import dayjs from 'dayjs';
import { getDocPath } from '@/web/common/system/doc';
import dynamic from 'next/dynamic';
import MyMenu from '@fastgpt/web/components/common/MyMenu';
import { useConfirm } from '@fastgpt/web/hooks/useConfirm';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import DateTimePicker from '@fastgpt/web/components/common/DateTimePicker';

const SelectUsingWayModal = dynamic(() => import('./SelectUsingWayModal'));

const Share = ({ appId }: { appId: string; type: PublishChannelEnum }) => {
  const { t } = useTranslation();
  const { Loading, setIsLoading } = useLoading();
  const { feConfigs } = useSystemStore();
  const { copyData } = useCopyData();
  const [editLinkData, setEditLinkData] = useState<OutLinkEditType>();
  const [selectedLinkData, setSelectedLinkData] = useState<OutLinkSchemaType>();
  const { toast } = useToast();
  const { ConfirmModal, openConfirm } = useConfirm({
    content: t('common:support.outlink.Delete link tip'),
    type: 'delete'
  });

  const {
    isFetching,
    data: shareChatList = [],
    refetch: refetchShareChatList
  } = useQuery(['initShareChatList', appId], () =>
    getShareChatList({ appId, type: PublishChannelEnum.share })
  );

  return (
    <MyBox
      h={'100%'}
      isLoading={isFetching}
      position={'relative'}
      data-testid="app-detail-publish-link-index-box-1"
    >
      <Flex justifyContent={'space-between'} data-testid="app-detail-publish-link-index-flex-1">
        <HStack data-testid="app-detail-publish-link-index-hstack-1">
          <Box
            color={'myGray.900'}
            fontSize={'lg'}
            data-testid="app-detail-publish-link-index-box-1-1"
          >
            {t('publish:web_version')}
          </Box>
        </HStack>
        <Button
          variant={'whitePrimary'}
          colorScheme={'blue'}
          size={['sm', 'md']}
          {...(shareChatList.length >= 10
            ? {
                isDisabled: true,
                title: t('common:core.app.share.Amount limit tip')
              }
            : {})}
          onClick={() => setEditLinkData(defaultOutLinkForm)}
          data-testid="app-detail-publish-link-index-btn-1"
        >
          {t('common:core.app.share.Create link')}
        </Button>
      </Flex>
      <TableContainer mt={3} data-testid="app-detail-publish-link-index-table-container-1">
        <Table
          variant={'simple'}
          w={'100%'}
          overflowX={'auto'}
          fontSize={'sm'}
          data-testid="app-detail-publish-link-index-table-1"
        >
          <Thead data-testid="app-detail-publish-link-index-thead-1">
            <Tr data-testid="app-detail-publish-link-index-tr-1">
              <Th data-testid="app-detail-publish-link-index-th-1">{t('common:Name')}</Th>
              {feConfigs?.isPlus && (
                <>
                  <Th data-testid="app-detail-publish-link-index-th-2">
                    {t('common:expired_time')}
                  </Th>
                </>
              )}
              <Th data-testid="app-detail-publish-link-index-th-3">
                {t('common:support.outlink.Usage points')}
              </Th>
              <Th data-testid="app-detail-publish-link-index-th-4">
                {t('common:core.app.share.Is response quote')}
              </Th>
              <Th data-testid="app-detail-publish-link-index-th-5">
                {t('publish:anonymous_login')}
              </Th>
              {feConfigs?.isPlus && (
                <>
                  <Th data-testid="app-detail-publish-link-index-th-6">
                    {t('common:core.app.share.Ip limit title')}
                  </Th>
                  <Th data-testid="app-detail-publish-link-index-th-7">
                    {t('common:core.app.share.Role check')}
                  </Th>
                </>
              )}
              <Th data-testid="app-detail-publish-link-index-th-8">{t('common:last_use_time')}</Th>
              <Th data-testid="app-detail-publish-link-index-th-9"></Th>
            </Tr>
          </Thead>
          <Tbody data-testid="app-detail-publish-link-index-tbody-1">
            {shareChatList.map((item) => (
              <Tr key={item._id} data-testid="app-detail-publish-link-index-tr-2">
                <Td data-testid="app-detail-publish-link-index-td-1">{item.name}</Td>
                {feConfigs?.isPlus && (
                  <>
                    <Td data-testid="app-detail-publish-link-index-td-2">
                      {item.limit?.expiredTime
                        ? dayjs(item.limit.expiredTime).format('YYYY-MM-DD HH:mm')
                        : '-'}
                    </Td>
                  </>
                )}
                <Td data-testid="app-detail-publish-link-index-td-3">
                  {Math.round(item.usagePoints)}
                  {feConfigs?.isPlus
                    ? `${
                        item.limit?.maxUsagePoints && item.limit.maxUsagePoints > -1
                          ? ` / ${item.limit.maxUsagePoints}`
                          : ` / ${t('common:Unlimited')}`
                      }`
                    : ''}
                </Td>
                <Td data-testid="app-detail-publish-link-index-td-4">
                  {item.showCite ? '✔' : '✖'}
                </Td>
                <Td data-testid="app-detail-publish-link-index-td-5">
                  {item.allowAnonymous ? '✔' : '✖'}
                </Td>
                {feConfigs?.isPlus && (
                  <>
                    <Td data-testid="app-detail-publish-link-index-td-6">
                      {item?.limit?.QPM || '-'}
                    </Td>

                    <Th data-testid="app-detail-publish-link-index-th-10">
                      {item?.limit?.hookUrl ? '✔' : '✖'}
                    </Th>
                  </>
                )}
                <Td data-testid="app-detail-publish-link-index-td-7">
                  {item.lastTime
                    ? t(formatTimeToChatTime(item.lastTime) as any).replace('#', ':')
                    : t('common:un_used')}
                </Td>
                <Td
                  display={'flex'}
                  alignItems={'center'}
                  data-testid="app-detail-publish-link-index-td-8"
                >
                  <Button
                    onClick={() => setSelectedLinkData(item as OutLinkSchemaType)}
                    size={'sm'}
                    mr={3}
                    variant={'whitePrimary'}
                    data-testid="app-detail-publish-link-index-btn-2"
                  >
                    {t('common:core.app.outLink.Select Mode')}
                  </Button>
                  <MyMenu
                    Button={
                      <IconButton
                        icon={
                          <MyIcon
                            name={'more'}
                            w={'14px'}
                            data-testid="app-detail-publish-link-index-icon-1"
                          />
                        }
                        name={'more'}
                        variant={'whiteBase'}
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
                              setEditLinkData({
                                _id: item._id,
                                name: item.name,
                                showCite: item.showCite,
                                canDownloadSource: item.canDownloadSource,
                                showFullText: item.showFullText,
                                showRunningStatus: item.showRunningStatus,
                                showSkillReferences: item.showSkillReferences,
                                allowAnonymous: item.allowAnonymous,
                                limit: item.limit
                              })
                          },
                          {
                            label: t('common:Delete'),
                            icon: 'delete',
                            type: 'danger',
                            onClick: () =>
                              openConfirm({
                                onConfirm: async () => {
                                  setIsLoading(true);
                                  try {
                                    await delShareChatById(item._id);
                                    refetchShareChatList();
                                  } catch (error) {
                                    console.log(error);
                                  }
                                  setIsLoading(false);
                                }
                              })()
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

      {shareChatList.length === 0 && !isFetching && (
        <EmptyTip
          text={t('common:core.app.share.Not share link')}
          data-testid="app-detail-publish-link-index-empty-tip-1"
        />
      )}
      {!!editLinkData && (
        <EditLinkModal
          appId={appId}
          type={PublishChannelEnum.share}
          defaultData={editLinkData}
          onCreate={(id) => {
            const url = `${location.origin}/chat/share?shareId=${id}`;
            copyData(url, t('common:core.app.share.Create link tip'));
            refetchShareChatList();
            setEditLinkData(undefined);
          }}
          onEdit={() => {
            toast({
              status: 'success',
              title: t('common:update_success')
            });
            refetchShareChatList();
            setEditLinkData(undefined);
          }}
          onClose={() => setEditLinkData(undefined)}
          data-testid="app-detail-publish-link-index-editlinkmodal-modal-1"
        />
      )}
      {!!selectedLinkData && (
        <SelectUsingWayModal
          share={selectedLinkData}
          onClose={() => setSelectedLinkData(undefined)}
          data-testid="app-detail-publish-link-index-selectusingwaymodal-modal-1"
        />
      )}
      <ConfirmModal data-testid="app-detail-publish-link-index-confirm-modal-1" />
    </MyBox>
  );
};

// edit link modal
function EditLinkModal({
  appId,
  type,
  defaultData,
  onClose,
  onCreate,
  onEdit
}: {
  appId: string;
  type: PublishChannelEnum;
  defaultData: OutLinkEditType;
  onClose: () => void;
  onCreate: (id: string) => void;
  onEdit: () => void;
}) {
  const { feConfigs } = useSystemStore();
  const { t } = useTranslation();
  const {
    register,
    setValue,
    watch,
    handleSubmit: submitShareChat
  } = useForm({
    defaultValues: defaultData
  });

  const showRunningStatus = watch('showRunningStatus');
  const showSkillReferences = watch('showSkillReferences');
  const showCite = watch('showCite');
  const showFullText = watch('showFullText');
  const canDownloadSource = watch('canDownloadSource');

  const isEdit = useMemo(() => !!defaultData._id, [defaultData]);

  const { runAsync: onclickCreate, loading: creating } = useRequest(
    async (e: OutLinkEditType) =>
      createShareChat({
        ...e,
        appId,
        type
      }),
    {
      errorToast: t('common:create_failed'),
      onSuccess: onCreate
    }
  );
  const { runAsync: onclickUpdate, loading: updating } = useRequest(putShareChat, {
    errorToast: t('common:update_failed'),
    onSuccess: onEdit
  });

  return (
    <MyModal
      isOpen={true}
      iconSrc="/imgs/modal/shareFill.svg"
      title={isEdit ? t('publish:edit_link') : t('publish:create_link')}
      maxW={['90vw', '700px']}
      w={'100%'}
      h={['90vh', 'auto']}
      data-testid="app-detail-publish-link-index-modal-1"
    >
      <ModalBody
        p={6}
        display={['block', 'flex']}
        flex={['1 0 0', 'auto']}
        overflow={'auto'}
        gap={4}
        data-testid="app-detail-publish-link-index-modal-body-1"
      >
        <Box
          pr={[0, 4]}
          flex={1}
          borderRight={['0px', '1px']}
          borderColor={['', 'myGray.150']}
          data-testid="app-detail-publish-link-index-box-2"
        >
          <Box
            fontSize={'sm'}
            fontWeight={'500'}
            color={'myGray.600'}
            data-testid="app-detail-publish-link-index-box-3"
          >
            {t('publish:basic_info')}
          </Box>
          <Flex alignItems={'center'} mt={4} data-testid="app-detail-publish-link-index-flex-2">
            <FormLabel flex={'0 0 90px'} data-testid="app-detail-publish-link-index-form-label-1">
              {t('common:Name')}
            </FormLabel>
            <Input
              placeholder={t('publish:link_name')}
              maxLength={100}
              {...register('name', {
                required: t('common:name_is_empty')
              })}
              data-testid="app-detail-publish-link-index-input-el-1"
            />
          </Flex>
          {feConfigs?.isPlus && (
            <>
              <Flex alignItems={'center'} mt={4} data-testid="app-detail-publish-link-index-flex-3">
                <FormLabel
                  flex={'0 0 90px'}
                  alignItems={'center'}
                  data-testid="app-detail-publish-link-index-form-label-2"
                >
                  {t('common:expired_time')}
                </FormLabel>
                <DateTimePicker
                  value={
                    defaultData.limit?.expiredTime ? new Date(defaultData.limit.expiredTime) : null
                  }
                  onChange={(date) => {
                    setValue('limit.expiredTime', date || undefined);
                  }}
                  data-testid="app-detail-publish-link-index-datetimepicker-el-1"
                />
              </Flex>
              <Flex alignItems={'center'} mt={4} data-testid="app-detail-publish-link-index-flex-4">
                <Flex
                  flex={'0 0 90px'}
                  alignItems={'center'}
                  data-testid="app-detail-publish-link-index-flex-5"
                >
                  <FormLabel data-testid="app-detail-publish-link-index-form-label-3">
                    QPM
                  </FormLabel>
                  <QuestionTip
                    ml={1}
                    label={t('publish:qpm_tips')}
                    data-testid="app-detail-publish-link-index-question-tip-1"
                  ></QuestionTip>
                </Flex>
                <Input
                  max={1000}
                  {...register('limit.QPM', {
                    min: 0,
                    max: 1000,
                    valueAsNumber: true,
                    required: t('publish:qpm_is_empty')
                  })}
                  data-testid="app-detail-publish-link-index-input-el-2"
                />
              </Flex>
              <Flex alignItems={'center'} mt={4} data-testid="app-detail-publish-link-index-flex-6">
                <Flex
                  flex={'0 0 90px'}
                  alignItems={'center'}
                  data-testid="app-detail-publish-link-index-flex-7"
                >
                  <FormLabel data-testid="app-detail-publish-link-index-form-label-4">
                    {t('common:support.outlink.Max usage points')}
                  </FormLabel>
                  <QuestionTip
                    ml={1}
                    label={t('common:support.outlink.Max usage points tip')}
                    data-testid="app-detail-publish-link-index-question-tip-2"
                  ></QuestionTip>
                </Flex>
                <Input
                  {...register('limit.maxUsagePoints', {
                    min: -1,
                    max: 10000000,
                    valueAsNumber: true,
                    required: true
                  })}
                  data-testid="app-detail-publish-link-index-input-el-3"
                />
              </Flex>
              <Flex
                alignItems={'center'}
                mt={4}
                justify={'space-between'}
                height={'36px'}
                data-testid="app-detail-publish-link-index-flex-8"
              >
                <Flex alignItems={'center'} data-testid="app-detail-publish-link-index-flex-9">
                  <FormLabel data-testid="app-detail-publish-link-index-form-label-5">
                    {t('publish:anonymous_login')}
                  </FormLabel>
                  <QuestionTip
                    ml={1}
                    label={
                      <UnorderedList data-testid="app-detail-publish-link-index-unorderedlist-list-1">
                        <ListItem data-testid="app-detail-publish-link-index-listitem-list-1">
                          {t('publish:anonymous_login_enabled_tip')}
                        </ListItem>
                        <ListItem data-testid="app-detail-publish-link-index-listitem-list-2">
                          {t('publish:anonymous_login_disabled_tip')}
                        </ListItem>
                      </UnorderedList>
                    }
                    data-testid="app-detail-publish-link-index-question-tip-3"
                  ></QuestionTip>
                </Flex>
                <Switch
                  {...register('allowAnonymous')}
                  data-testid="app-detail-publish-link-index-switch-el-1"
                />
              </Flex>
              <Flex
                alignItems={'center'}
                mt={4}
                data-testid="app-detail-publish-link-index-flex-10"
              >
                <Flex
                  flex={'0 0 90px'}
                  alignItems={'center'}
                  data-testid="app-detail-publish-link-index-flex-11"
                >
                  <FormLabel data-testid="app-detail-publish-link-index-form-label-6">
                    {t('publish:token_auth')}
                  </FormLabel>
                  <QuestionTip
                    ml={1}
                    label={t('publish:token_auth_tips')}
                    data-testid="app-detail-publish-link-index-question-tip-4"
                  ></QuestionTip>
                </Flex>
                <Input
                  placeholder={t('publish:token_auth_tips')}
                  fontSize={'sm'}
                  {...register('limit.hookUrl')}
                  data-testid="app-detail-publish-link-index-input-el-4"
                />
              </Flex>
              <Link
                href={getDocPath('/docs/openapi/share')}
                target={'_blank'}
                fontSize={'xs'}
                color={'myGray.500'}
                data-testid="app-detail-publish-link-index-link-1"
              >
                {t('publish:token_auth_use_cases')}
              </Link>
            </>
          )}
        </Box>
        <Box flex={1} pt={[6, 0]} data-testid="app-detail-publish-link-index-box-4">
          <Box
            fontSize={'sm'}
            fontWeight={'500'}
            color={'myGray.600'}
            data-testid="app-detail-publish-link-index-box-5"
          >
            {t('publish:private_config')}
          </Box>
          <Flex
            alignItems={'center'}
            mt={4}
            justify={'space-between'}
            height={'36px'}
            data-testid="app-detail-publish-link-index-flex-12"
          >
            <FormLabel data-testid="app-detail-publish-link-index-form-label-7">
              {t('publish:show_node')}
            </FormLabel>
            <Switch
              {...register('showRunningStatus')}
              data-testid="app-detail-publish-link-index-switch-el-2"
            />
          </Flex>
          <Flex
            alignItems={'center'}
            mt={4}
            justify={'space-between'}
            height={'36px'}
            data-testid="app-detail-publish-link-index-flex-13"
          >
            <Flex alignItems={'center'} data-testid="app-detail-publish-link-index-flex-14">
              <FormLabel data-testid="app-detail-publish-link-index-form-label-8">
                {t('common:support.outlink.share.Response Quote')}
              </FormLabel>
              <QuestionTip
                ml={1}
                label={t('common:support.outlink.share.Response Quote tips')}
                data-testid="app-detail-publish-link-index-question-tip-5"
              ></QuestionTip>
            </Flex>
            <Switch
              {...register('showCite', {
                onChange(e) {
                  const checked = e.target.checked;
                  setValue('showCite', checked);
                  setValue('showFullText', checked);
                  if (!checked) {
                    setValue('canDownloadSource', false);
                  }
                }
              })}
              isChecked={showCite}
              data-testid="app-detail-publish-link-index-switch-1"
            />
          </Flex>
          {/*
          <Flex alignItems={'center'} mt={4} justify={'space-between'} height={'36px'} data-testid="app-detail-publish-link-index-flex-15">
            <Flex alignItems={'center'} data-testid="app-detail-publish-link-index-flex-16">
              <FormLabel data-testid="app-detail-publish-link-index-form-label-9">{t('common:core.app.share.Show full text')}</FormLabel>
              <QuestionTip
                ml={1}
                label={t('common:support.outlink.share.Show full text tips')}
               data-testid="app-detail-publish-link-index-question-tip-6"></QuestionTip>
            </Flex>
            <Switch
              {...register('showFullText', {
                onChange(e) {
                  if (!e.target.checked) {
                    setValue('canDownloadSource', false);
                  } else {
                    setValue('showCite', true);
                  }
                }
              })}
              isChecked={showFullText}
             data-testid="app-detail-publish-link-index-switch-2"/>
          </Flex>
          */}
          <Flex
            alignItems={'center'}
            mt={4}
            justify={'space-between'}
            height={'36px'}
            data-testid="app-detail-publish-link-index-flex-17"
          >
            <Flex alignItems={'center'} data-testid="app-detail-publish-link-index-flex-18">
              <FormLabel data-testid="app-detail-publish-link-index-form-label-10">
                {t('common:core.app.share.Download source')}
              </FormLabel>
              <QuestionTip
                ml={1}
                label={t('common:support.outlink.share.Download source tips')}
                data-testid="app-detail-publish-link-index-question-tip-7"
              ></QuestionTip>
            </Flex>
            <Switch
              {...register('canDownloadSource', {
                onChange(e) {
                  if (e.target.checked) {
                    setValue('showFullText', true);
                    setValue('showCite', true);
                  }
                }
              })}
              isChecked={canDownloadSource}
              data-testid="app-detail-publish-link-index-switch-3"
            />
          </Flex>
          <Flex
            alignItems={'center'}
            mt={4}
            justify={'space-between'}
            height={'36px'}
            data-testid="app-detail-publish-link-index-flex-19"
          >
            <Flex alignItems={'center'} data-testid="app-detail-publish-link-index-flex-20">
              <FormLabel data-testid="app-detail-publish-link-index-form-label-11">
                {t('publish:show_skill_reference')}
              </FormLabel>
              <QuestionTip
                ml={1}
                label={t('publish:show_skill_reference_tips')}
                data-testid="app-detail-publish-link-index-question-tip-8"
              ></QuestionTip>
            </Flex>
            <Switch
              {...register('showSkillReferences', {
                onChange(e) {
                  if (e.target.checked) {
                    setValue('showRunningStatus', true);
                  }
                }
              })}
              isChecked={showSkillReferences}
              data-testid="app-detail-publish-link-index-switch-4"
            />
          </Flex>
        </Box>
      </ModalBody>

      <ModalFooter data-testid="app-detail-publish-link-index-modal-footer-1">
        <Button
          variant={'whiteBase'}
          mr={3}
          onClick={onClose}
          data-testid="app-detail-publish-link-index-close-btn"
        >
          {t('common:Close')}
        </Button>
        <Button
          isLoading={creating || updating}
          onClick={submitShareChat((data) => (isEdit ? onclickUpdate(data) : onclickCreate(data)))}
          data-testid="app-detail-publish-link-index-submit-share-chat-btn"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
}

export default React.memo(Share);
