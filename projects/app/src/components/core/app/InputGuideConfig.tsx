import MyIcon from '@fastgpt/web/components/common/Icon';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import {
  Box,
  Button,
  Flex,
  ModalBody,
  useDisclosure,
  Switch,
  Textarea,
  Checkbox
} from '@chakra-ui/react';
import React, { useMemo, useState } from 'react';
import { useTranslation } from 'next-i18next';
import type { ChatInputGuideConfigType } from '@fastgpt/global/core/app/type';
import MyModal from '@fastgpt/web/components/common/MyModal';
import MyInput from '@/components/MyInput';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import { fileDownload } from '@/web/common/file/utils';
import { getDocPath } from '@/web/common/system/doc';
import {
  delAllChatInputGuide,
  delChatInputGuide,
  getChatInputGuideList,
  getCountChatInputGuideTotal,
  postChatInputGuides,
  putChatInputGuide
} from '@/web/core/chat/inputGuide/api';
import { useQuery } from '@tanstack/react-query';
import { useVirtualScrollPagination } from '@fastgpt/web/hooks/useScrollPagination';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { useSelectFile } from '@/web/common/file/hooks/useSelectFile';
import { readCsvRawText } from '@fastgpt/web/common/file/utils';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import HighlightText from '@fastgpt/web/components/common/String/HighlightText';
import { defaultChatInputGuideConfig } from '@fastgpt/global/core/app/constants';
import ChatFunctionTip from './Tip';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import PopoverConfirm from '@fastgpt/web/components/common/MyPopover/PopoverConfirm';

const csvTemplate = `"第一列内容"
"只会将第一列内容导入，其余列会被忽略"
"AIGC发展分为几个阶段？"`;

const InputGuideConfig = ({
  appId,
  value = defaultChatInputGuideConfig,
  onChange
}: {
  appId: string;
  value?: ChatInputGuideConfigType;
  onChange: (e: ChatInputGuideConfigType) => void;
}) => {
  const { t } = useTranslation();
  const { isOpen, onOpen, onClose } = useDisclosure();
  const {
    isOpen: isOpenLexiconConfig,
    onOpen: onOpenLexiconConfig,
    onClose: onCloseLexiconConfig
  } = useDisclosure();
  const isOpenQuestionGuide = value.open;

  const { data } = useQuery(
    [appId, isOpenLexiconConfig],
    () => {
      return getCountChatInputGuideTotal({
        appId
      });
    },
    {
      enabled: !!appId
    }
  );
  const total = data?.total || 0;

  const formLabel = useMemo(() => {
    if (!isOpenQuestionGuide) {
      return t('common:core.app.whisper.Close');
    }
    return t('common:core.app.whisper.Open');
  }, [t, isOpenQuestionGuide]);

  return (
    <Flex alignItems={'center'} data-testid="core-app-input-guide-config-flex-1">
      <MyIcon
        name={'core/app/inputGuides'}
        mr={2}
        w={'20px'}
        data-testid="core-app-input-guide-config-icon-1"
      />
      <Flex alignItems={'center'} data-testid="core-app-input-guide-config-flex-2">
        <FormLabel data-testid="core-app-input-guide-config-form-label-1">
          {t('chat:input_guide')}
        </FormLabel>
        <ChatFunctionTip
          type={'inputGuide'}
          data-testid="core-app-input-guide-config-chatfunctiontip-el-1"
        />
      </Flex>
      <Box flex={1} data-testid="core-app-input-guide-config-box-1" />
      <MyTooltip
        label={t('chat:config_input_guide')}
        data-testid="core-app-input-guide-config-tooltip-1"
      >
        <Button
          variant={'transparentBase'}
          iconSpacing={1}
          size={'sm'}
          mr={'-5px'}
          color={'myGray.600'}
          onClick={onOpen}
          data-testid="core-app-input-guide-config-open-btn"
        >
          {formLabel}
        </Button>
      </MyTooltip>
      <MyModal
        title={t('chat:input_guide')}
        iconSrc="core/app/inputGuides"
        isOpen={isOpen}
        onClose={onClose}
        w={'500px'}
        data-testid="core-app-input-guide-config-modal-1"
      >
        <ModalBody px={[5, 16]} py={[4, 8]} data-testid="core-app-input-guide-config-modal-body-1">
          <Flex
            justifyContent={'space-between'}
            alignItems={'center'}
            data-testid="core-app-input-guide-config-flex-3"
          >
            <FormLabel data-testid="core-app-input-guide-config-form-label-2">
              {t('common:is_open')}
            </FormLabel>
            <Switch
              isChecked={isOpenQuestionGuide}
              onChange={(e) => {
                onChange({
                  ...value,
                  open: e.target.checked
                });
              }}
              data-testid="core-app-input-guide-config-switch-1"
            />
          </Flex>
          {isOpenQuestionGuide && (
            <>
              <Flex mt={8} alignItems={'center'} data-testid="core-app-input-guide-config-flex-4">
                <FormLabel data-testid="core-app-input-guide-config-form-label-3">
                  {t('chat:input_guide_lexicon')}
                </FormLabel>
                <Box
                  fontSize={'xs'}
                  px={2}
                  bg={'myGray.100'}
                  ml={1}
                  rounded={'full'}
                  data-testid="core-app-input-guide-config-box-2"
                >
                  {total}
                </Box>
                <Box flex={'1 0 0'} data-testid="core-app-input-guide-config-box-3" />
                <Button
                  variant={'whiteBase'}
                  size={'sm'}
                  leftIcon={
                    <MyIcon
                      boxSize={'4'}
                      name={'common/settingLight'}
                      data-testid="core-app-input-guide-config-icon-2"
                    />
                  }
                  onClick={() => {
                    onOpenLexiconConfig();
                  }}
                  data-testid="core-app-input-guide-config-btn-1"
                >
                  {t('chat:config_input_guide_lexicon')}
                </Button>
              </Flex>
              <>
                <Flex mt={8} alignItems={'center'} data-testid="core-app-input-guide-config-flex-5">
                  <FormLabel data-testid="core-app-input-guide-config-form-label-4">
                    {t('chat:custom_input_guide_url')}
                  </FormLabel>
                  <Flex
                    onClick={() =>
                      window.open(getDocPath('/docs/introduction/guide/course/chat_input_guide/'))
                    }
                    color={'primary.700'}
                    alignItems={'center'}
                    cursor={'pointer'}
                    data-testid="core-app-input-guide-config-flex-6"
                  >
                    <MyIcon
                      name={'book'}
                      w={'17px'}
                      ml={4}
                      mr={1}
                      color={'myGray.600'}
                      data-testid="core-app-input-guide-config-icon-3"
                    />
                    {t('common:Documents')}
                  </Flex>
                  <Box flex={'1 0 0'} data-testid="core-app-input-guide-config-box-4" />
                </Flex>
                <Textarea
                  mt={2}
                  bg={'myGray.50'}
                  defaultValue={value.customUrl}
                  onBlur={(e) =>
                    onChange({
                      ...value,
                      customUrl: e.target.value
                    })
                  }
                  data-testid="core-app-input-guide-config-textarea-1"
                />
              </>
            </>
          )}
        </ModalBody>
      </MyModal>

      {isOpenLexiconConfig && (
        <LexiconConfigModal
          appId={appId}
          onClose={onCloseLexiconConfig}
          data-testid="core-app-input-guide-config-lexiconconfigmodal-modal-1"
        />
      )}
    </Flex>
  );
};

export default React.memo(InputGuideConfig);

const LexiconConfigModal = ({ appId, onClose }: { appId: string; onClose: () => void }) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { File, onOpen: onOpenSelectFile } = useSelectFile({
    fileType: '.csv'
  });
  const [newData, setNewData] = useState<string>();

  const [selectedRows, setSelectedRows] = useState<string[]>([]);
  const [editDataId, setEditDataId] = useState<string>();

  const [searchKey, setSearchKey] = useState('');

  const {
    scrollDataList,
    setData,
    ScrollList,
    isLoading: isRequesting,
    fetchData,
    scroll2Top
  } = useVirtualScrollPagination(getChatInputGuideList, {
    refreshDeps: [searchKey],
    // debounceWait: 300,

    itemHeight: 48,
    overscan: 20,

    pageSize: 20,
    defaultParams: {
      appId,
      searchKey
    }
  });

  const { run: createNewData, loading: isCreating } = useRequest(
    async (textList: string[]) => {
      if (textList.filter(Boolean).length === 0) {
        return Promise.resolve();
      }
      scroll2Top();
      return postChatInputGuides({
        appId,
        textList
      }).then((res) => {
        if (res.insertLength < textList.length) {
          toast({
            status: 'warning',
            title: t('chat:insert_input_guide,_some_data_already_exists', { len: res.insertLength })
          });
        } else {
          toast({
            status: 'success',
            title: t('common:add_success')
          });
        }
        fetchData({ init: true });
      });
    },
    {
      onSuccess() {
        setNewData(undefined);
      },
      errorToast: t('common:create_failed')
    }
  );

  const onUpdateData = ({ text, dataId }: { text: string; dataId: string }) => {
    setData((state) =>
      state.map((item) => {
        if (item._id === dataId) {
          return {
            ...item,
            text
          };
        }
        return item;
      })
    );

    if (text) {
      putChatInputGuide({
        appId,
        text,
        dataId
      });
    }

    setEditDataId(undefined);
  };
  const onDeleteData = (dataIdList: string[]) => {
    setData((state) => state.filter((item) => !dataIdList.includes(item._id)));
    delChatInputGuide({
      appId,
      dataIdList
    });
  };
  const onDeleteAllData = () => {
    setData([]);
    delAllChatInputGuide({
      appId
    });
  };

  const onSelectFile = async (files: File[]) => {
    const file = files?.[0];
    if (file) {
      const list = await readCsvRawText({ file });
      const textList = list.map((item) => item[0]?.trim() || '').filter(Boolean);
      createNewData(textList);
    }
  };

  const isLoading = isRequesting || isCreating;

  return (
    <MyModal
      title={t('chat:config_input_guide_lexicon_title')}
      iconSrc="core/app/inputGuides"
      isOpen={true}
      onClose={onClose}
      isLoading={isLoading}
      h={'600px'}
      w={'500px'}
      data-testid="core-app-input-guide-config-modal-2"
    >
      <Flex
        gap={4}
        px={8}
        py={4}
        mb={4}
        alignItems={'center'}
        borderBottom={'base'}
        data-testid="core-app-input-guide-config-flex-7"
      >
        <Box flex={1} data-testid="core-app-input-guide-config-box-5">
          <MyInput
            leftIcon={
              <MyIcon
                name={'common/searchLight'}
                boxSize={4}
                color={'myGray.500'}
                data-testid="core-app-input-guide-config-icon-4"
              />
            }
            bg={'myGray.50'}
            w={'full'}
            h={9}
            placeholder={t('common:Search')}
            onChange={(e) => setSearchKey(e.target.value)}
          />
        </Box>
        <Button
          onClick={onOpenSelectFile}
          variant={'whiteBase'}
          size={'sm'}
          leftIcon={
            <MyIcon
              name={'common/importLight'}
              boxSize={4}
              data-testid="core-app-input-guide-config-icon-5"
            />
          }
          data-testid="core-app-input-guide-config-open-select-file-btn"
        >
          {t('common:Import')}
        </Button>
        <Box
          cursor={'pointer'}
          onClick={() => {
            fileDownload({
              text: csvTemplate,
              type: 'text/csv;charset=utf-8',
              filename: 'questionGuide_template.csv'
            });
          }}
          data-testid="core-app-input-guide-config-box-6"
        >
          <QuestionTip
            ml={-2}
            label={t('chat:csv_input_lexicon_tip')}
            data-testid="core-app-input-guide-config-question-tip-1"
          />
        </Box>
      </Flex>
      <Box px={8} data-testid="core-app-input-guide-config-box-7">
        {/* button */}
        <Flex
          mb={1}
          justifyContent={'space-between'}
          data-testid="core-app-input-guide-config-flex-8"
        >
          <Box flex={1} data-testid="core-app-input-guide-config-box-8" />
          <Flex gap={4} data-testid="core-app-input-guide-config-flex-9">
            <Button
              variant={'whiteBase'}
              display={selectedRows.length === 0 ? 'none' : 'flex'}
              size={'sm'}
              leftIcon={
                <MyIcon
                  name={'delete'}
                  boxSize={4}
                  data-testid="core-app-input-guide-config-icon-6"
                />
              }
              onClick={() => {
                onDeleteData(selectedRows);
                setSelectedRows([]);
              }}
              data-testid="core-app-input-guide-config-btn-2"
            >
              {t('common:Delete')}
            </Button>

            <PopoverConfirm
              Trigger={
                <Button
                  variant={'whiteBase'}
                  display={selectedRows.length !== 0 ? 'none' : 'flex'}
                  size={'sm'}
                  leftIcon={
                    <MyIcon
                      name={'delete'}
                      boxSize={4}
                      data-testid="core-app-input-guide-config-icon-7"
                    />
                  }
                >
                  {t('chat:Delete_all')}
                </Button>
              }
              type="delete"
              content={t('chat:delete_all_input_guide_confirm')}
              onConfirm={() => {
                onDeleteAllData();
                setSelectedRows([]);
              }}
            />

            <Button
              display={selectedRows.length !== 0 ? 'none' : 'flex'}
              onClick={() => {
                setNewData('');
              }}
              size={'sm'}
              leftIcon={
                <MyIcon
                  name={'common/addLight'}
                  boxSize={4}
                  data-testid="core-app-input-guide-config-icon-8"
                />
              }
              data-testid="core-app-input-guide-config-btn-3"
            >
              {t('common:Add')}
            </Button>
          </Flex>
        </Flex>
        {/* new data input */}
        {newData !== undefined && (
          <Box
            mt={5}
            ml={scrollDataList.length > 0 ? 7 : 0}
            data-testid="core-app-input-guide-config-box-9"
          >
            <MyInput
              autoFocus
              rightIcon={
                <MyIcon
                  name={'save'}
                  w={'14px'}
                  cursor={'pointer'}
                  data-testid="core-app-input-guide-config-icon-9"
                />
              }
              placeholder={t('chat:new_input_guide_lexicon')}
              onBlur={(e) => {
                createNewData([e.target.value.trim()]);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  createNewData([e.currentTarget.value.trim()]);
                }
              }}
            />
          </Box>
        )}
      </Box>
      <ScrollList
        px={8}
        flex={'1 0 0'}
        fontSize={'sm'}
        EmptyChildren={
          <EmptyTip
            text={t('chat:chat_input_guide_lexicon_is_empty')}
            data-test
            data-testid="core-app-input-guide-config-scroll-list-1"
            id="core-app-empty-tip-1"
          />
        }
      >
        {scrollDataList.map((data, index) => {
          const item = data.data;

          const selected = selectedRows.includes(item._id);
          const edited = editDataId === item._id;

          return (
            <Flex
              key={index}
              alignItems={'center'}
              h={10}
              mt={2}
              _hover={{
                '& .icon-list': {
                  display: 'flex'
                }
              }}
              data-testid="core-app-input-guide-config-flex-10"
            >
              <Checkbox
                mr={2}
                isChecked={selected}
                icon={
                  <MyIcon
                    name={'common/check'}
                    w={'12px'}
                    data-testid="core-app-input-guide-config-icon-10"
                  />
                }
                onChange={(e) => {
                  if (e.target.checked) {
                    setSelectedRows([...selectedRows, item._id]);
                  } else {
                    setSelectedRows(selectedRows.filter((id) => id !== item._id));
                  }
                }}
                data-testid="core-app-input-guide-config-checkbox-1"
              />
              {edited ? (
                <Box h={'full'} flex={'1 0 0'} data-testid="core-app-input-guide-config-box-10">
                  <MyInput
                    autoFocus
                    defaultValue={item.text}
                    rightIcon={
                      <MyIcon
                        name={'save'}
                        boxSize={4}
                        cursor={'pointer'}
                        data-testid="core-app-input-guide-config-icon-11"
                      />
                    }
                    onBlur={(e) => {
                      onUpdateData({
                        text: e.target.value.trim(),
                        dataId: item._id
                      });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        onUpdateData({
                          text: e.currentTarget.value.trim(),
                          dataId: item._id
                        });
                      }
                    }}
                  />
                </Box>
              ) : (
                <Flex
                  h={'40px'}
                  w={0}
                  flex={'1 0 0'}
                  rounded={'md'}
                  px={4}
                  bg={'myGray.50'}
                  alignItems={'center'}
                  border={'base'}
                  _hover={{ borderColor: 'primary.300' }}
                  data-testid="core-app-input-guide-config-flex-11"
                >
                  <Box
                    className="textEllipsis"
                    w={0}
                    flex={'1 0 0'}
                    data-testid="core-app-input-guide-config-box-11"
                  >
                    <HighlightText
                      rawText={item.text}
                      matchText={searchKey}
                      data-testid="core-app-input-guide-config-highlighttext-el-1"
                    />
                  </Box>
                  {selectedRows.length === 0 && (
                    <Box
                      className="icon-list"
                      display={'none'}
                      data-testid="core-app-input-guide-config-box-12"
                    >
                      <MyIcon
                        name={'edit'}
                        boxSize={4}
                        mr={2}
                        color={'myGray.600'}
                        cursor={'pointer'}
                        onClick={() => setEditDataId(item._id)}
                        data-testid="core-app-input-guide-config-icon-12"
                      />
                      <MyIcon
                        name={'delete'}
                        boxSize={4}
                        color={'myGray.600'}
                        cursor={'pointer'}
                        _hover={{ color: 'red.600' }}
                        onClick={() => onDeleteData([item._id])}
                        data-testid="core-app-input-guide-config-icon-13"
                      />
                    </Box>
                  )}
                </Flex>
              )}
            </Flex>
          );
        })}
      </ScrollList>

      <File onSelect={onSelectFile} data-testid="core-app-input-guide-config-file-el-1" />
    </MyModal>
  );
};
