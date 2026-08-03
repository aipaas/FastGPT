import { ChatPageContext } from '@/web/core/chat/context/chatPageContext';
import {
  Button,
  Flex,
  HStack,
  IconButton,
  Input,
  InputGroup,
  InputLeftElement,
  useDisclosure
} from '@chakra-ui/react';
import MySelect from '@fastgpt/web/components/common/MySelect';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useContextSelector } from 'use-context-selector';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { AddIcon } from '@chakra-ui/icons';
import { deleteFavouriteApp, getFavouriteApps, updateFavouriteAppOrder } from '@/web/core/chat/api';
import DndDrag, { Draggable } from '@fastgpt/web/components/common/DndDrag';
import Avatar from '@fastgpt/web/components/common/Avatar';
import { Box, Wrap } from '@chakra-ui/react';
import type { ChatFavouriteAppType } from '@fastgpt/global/core/chat/favouriteApp/type';
import MyBox from '@fastgpt/web/components/common/MyBox';
import MyPopover from '@fastgpt/web/components/common/MyPopover';
import type { ChatFavouriteTagType } from '@fastgpt/global/core/chat/favouriteApp/type';
import dynamic from 'next/dynamic';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import PopoverConfirm from '@fastgpt/web/components/common/MyPopover/PopoverConfirm';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';

const TagManageModal = dynamic(
  () => import('@/pageComponents/chat/ChatSetting/FavouriteAppSetting/TagManageModal')
);
const AddFavouriteAppModal = dynamic(
  () => import('@/pageComponents/chat/ChatSetting/FavouriteAppSetting/AddFavouriteAppModal')
);

type Props = {
  Header: React.FC<{ children?: React.ReactNode }>;
};

const FavouriteAppSetting = ({ Header }: Props) => {
  const { t } = useTranslation();

  // search apps input
  const {
    register,
    setValue: setSearchValue,
    watch: watchSearchValue
  } = useForm<{ search: string; tag: string }>({
    defaultValues: {
      search: '',
      tag: ''
    }
  });

  const searchAppNameValue = watchSearchValue('search');

  const searchAppTagValue = watchSearchValue('tag');
  // apps' tags options
  const tagOptions = useContextSelector(ChatPageContext, (v) => {
    const tags = v.chatSettings?.favouriteTags || [];
    return [
      { label: t('chat:setting.favourite.category_all'), value: '' },
      ...tags.map((c) => ({ label: c.name, value: c.id }))
    ];
  });
  // app's tags cache map
  const tagMap = useContextSelector(ChatPageContext, (v) =>
    (v.chatSettings?.favouriteTags || []).reduce<Record<string, ChatFavouriteTagType>>(
      (acc, tag) => {
        acc[tag.id] = { ...tag };
        return acc;
      },
      {}
    )
  );

  const [localFavourites, setLocalFavourites] = useState<ChatFavouriteAppType[]>([]);

  // search favourite apps by apps' name and tag
  const { loading: isSearching, runAsync: getApps } = useRequest(
    async () => {
      const apps = await getFavouriteApps({
        name: searchAppNameValue,
        tag: searchAppTagValue
      });

      setLocalFavourites(apps);
    },
    {
      manual: false,
      throttleWait: 500,
      refreshDeps: [searchAppNameValue, searchAppTagValue]
    }
  );

  // update app order
  const { runAsync: orderApp } = useRequest(
    async (list: ChatFavouriteAppType[]) => {
      await updateFavouriteAppOrder(list.map((item, idx) => ({ id: item._id, order: idx })));
      getApps();
    },
    { manual: true }
  );

  // delete app
  const { runAsync: deleteApp } = useRequest(
    async (id: string) => {
      await deleteFavouriteApp({ id });
      getApps();
    },
    { manual: true }
  );

  // open tag manage modal
  const {
    isOpen: isOpenTagManageModal,
    onOpen: onOpenTagManageModal,
    onClose: onCloseTagManageModal
  } = useDisclosure();

  // open add app modal
  const {
    isOpen: isOpenAddAppModal,
    onOpen: onOpenAddAppModal,
    onClose: onCloseAddAppModal
  } = useDisclosure();

  const TagBox = ({ id }: { id: string }) => {
    const tag = tagMap[id];

    if (!tag) return null;

    return (
      <Box
        maxW={['120px', '160px']}
        key={id}
        fontSize="xs"
        borderRadius="sm"
        bg="myGray.100"
        px="1.5"
        py="0.5"
        cursor="text"
        minW="40px"
        textAlign="center"
        overflow="hidden"
        whiteSpace="nowrap"
        textOverflow="ellipsis"
        onClick={(e) => e.stopPropagation()}
        data-testid="chat-chat-setting-favourite-app-setting-index-box-1"
      >
        {tag.name}
      </Box>
    );
  };

  return (
    <>
      <MyBox
        display="flex"
        flexDir="column"
        isLoading={isSearching}
        h={['calc(100vh - 69px)', 'full']}
        data-testid="chat-chat-setting-favourite-app-setting-index-box-1-1"
      >
        <Header data-testid="chat-chat-setting-favourite-app-setting-index-header-1">
          <HStack
            spacing="3"
            flexWrap="wrap"
            data-testid="chat-chat-setting-favourite-app-setting-index-hstack-1"
          >
            <InputGroup
              w={['auto', '200px']}
              data-testid="chat-chat-setting-favourite-app-setting-index-input-group-1"
            >
              <InputLeftElement
                w="36px"
                h="36px"
                data-testid="chat-chat-setting-favourite-app-setting-index-inputleftelem"
              >
                <MyIcon
                  name="common/searchLight"
                  w="4"
                  color="myGray.500"
                  data-testid="chat-chat-setting-favourite-app-setting-index-commonsearch-"
                />
              </InputLeftElement>
              <Input
                pl="8"
                placeholder={t('chat:setting.favourite.search_placeholder')}
                {...register('search')}
                data-testid="chat-chat-setting-favourite-app-setting-index-input-el-1"
              />
            </InputGroup>

            <MySelect
              fontWeight="400"
              minW={['auto', '120px']}
              list={tagOptions}
              placeholder={t('chat:setting.favourite.category_placeholder')}
              value={searchAppTagValue}
              onChange={(tag) => setSearchValue('tag', tag)}
              data-testid="chat-chat-setting-favourite-app-setting-index-select-1"
            />

            <Button
              variant="whitePrimary"
              w={'auto'}
              fontWeight="400"
              onClick={onOpenTagManageModal}
              data-testid="chat-chat-setting-favourite-app-setting-index-open-tag-mana"
            >
              {t('chat:setting.favourite.manage_categories_button')}
            </Button>

            <Button
              leftIcon={
                <AddIcon
                  fontSize={'xs'}
                  data-testid="chat-chat-setting-favourite-app-setting-index-add-icon-1"
                />
              }
              variant="primary"
              fontWeight="400"
              w={'auto'}
              onClick={onOpenAddAppModal}
              data-testid="chat-chat-setting-favourite-app-setting-index-open-add-app-"
            >
              {t('chat:setting.favourite.add_new_app')}
            </Button>
          </HStack>
        </Header>

        {/* 表头 */}
        <Flex
          bg={'myGray.100'}
          my={['13px', '26px']}
          pl={2}
          pr={[2, 0]}
          py={2}
          rounded={'md'}
          alignItems={'center'}
          fontSize={'sm'}
          fontWeight={'medium'}
          color="myGray.600"
          position="sticky"
          top="0"
          zIndex="1"
          data-testid="chat-chat-setting-favourite-app-setting-index-flex-1"
        >
          <Box w="40px" data-testid="chat-chat-setting-favourite-app-setting-index-box-2"></Box>
          <Box
            w={[3 / 10, 2.5 / 10]}
            data-testid="chat-chat-setting-favourite-app-setting-index-box-3"
          >
            {t('chat:setting.favourite.table_column_name')}
          </Box>
          <Box
            w={3.5 / 10}
            display={['none', 'block']}
            data-testid="chat-chat-setting-favourite-app-setting-index-box-4"
          >
            {t('chat:setting.favourite.table_column_intro')}
          </Box>
          <Box
            w={[2.5 / 10, 2 / 10]}
            flexShrink={0}
            pl={[2, 4]}
            data-testid="chat-chat-setting-favourite-app-setting-index-box-5"
          >
            {t('chat:setting.favourite.table_column_category')}
          </Box>
          <Box
            w={[1.5 / 10, 2 / 10]}
            textAlign="center"
            ml="auto"
            data-testid="chat-chat-setting-favourite-app-setting-index-box-6"
          >
            {t('chat:setting.favourite.table_column_action')}
          </Box>
        </Flex>

        {/* 表格内容 */}
        <Box
          overflow={'auto'}
          flex="1 0 0"
          h={0}
          px={[2, 0]}
          data-testid="chat-chat-setting-favourite-app-setting-index-box-7"
        >
          {localFavourites.length > 0 ? (
            <DndDrag<ChatFavouriteAppType>
              dataList={localFavourites}
              renderInnerPlaceholder={false}
              onDragEndCb={(list) => {
                const next = list.map((item, idx) => ({ ...item, order: idx }));
                setLocalFavourites(next);
                orderApp(next);
              }}
            >
              {({ provided }) => (
                <Flex
                  gap={1}
                  flexDirection={'column'}
                  ref={provided.innerRef}
                  {...provided.droppableProps}
                  data-testid="chat-chat-setting-favourite-app-setting-index-flex-2"
                >
                  {localFavourites.map((row, index) => (
                    <Draggable
                      key={row._id}
                      draggableId={row._id}
                      index={index}
                      data-testid="chat-chat-setting-favourite-app-setting-index-draggable-el-"
                    >
                      {(provided, snapshot) => (
                        <MyBox
                          py="1"
                          ref={provided.innerRef}
                          {...provided.draggableProps}
                          style={{
                            ...provided.draggableProps.style,
                            opacity: snapshot.isDragging ? 0.8 : 1
                          }}
                          display={'flex'}
                          pl={2}
                          bg={snapshot.isDragging ? 'myGray.50' : 'white'}
                          borderRadius={'md'}
                          // h={12}
                          w={'full'}
                          border={'1px solid transparent'}
                          _hover={{
                            borderColor: 'rgba(51, 112, 255, 0.10)',
                            bg: 'myGray.50'
                          }}
                          fontSize={'sm'}
                          alignItems={'center'}
                          data-testid="chat-chat-setting-favourite-app-setting-index-box-2-1"
                        >
                          {/* 拖拽手柄 */}
                          <Box
                            w="40px"
                            display="flex"
                            alignItems="center"
                            justifyContent="center"
                            data-testid="chat-chat-setting-favourite-app-setting-index-box-8"
                          >
                            <Flex
                              {...provided.dragHandleProps}
                              align="center"
                              justify="center"
                              h="full"
                              rounded="xs"
                              _hover={{ bg: 'myGray.05' }}
                              onClick={(e) => e.stopPropagation()}
                              data-testid="chat-chat-setting-favourite-app-setting-index-flex-3"
                            >
                              <MyIcon
                                name={'drag'}
                                cursor={'grab'}
                                color={'myGray.500'}
                                w="14px"
                                data-testid="chat-chat-setting-favourite-app-setting-index-icon-1"
                              />
                            </Flex>
                          </Box>

                          {/* 名称列 */}
                          <Box
                            w={[3 / 10, 2.5 / 10]}
                            display="flex"
                            alignItems="center"
                            pr={4}
                            data-testid="chat-chat-setting-favourite-app-setting-index-box-9"
                          >
                            <Avatar
                              src={row.avatar}
                              borderRadius={'xs'}
                              w={'20px'}
                              mr={2}
                              data-testid="chat-chat-setting-favourite-app-setting-index-avatar-1"
                            />
                            <Box
                              fontWeight={'medium'}
                              whiteSpace={'nowrap'}
                              overflow={'hidden'}
                              textOverflow={'ellipsis'}
                              cursor="default"
                              flex="1"
                              data-testid="chat-chat-setting-favourite-app-setting-index-box-10"
                            >
                              {row.name || ''}
                            </Box>
                          </Box>

                          {/* 介绍列 */}
                          <Box
                            w={3.5 / 10}
                            display={['none', 'block']}
                            pr={4}
                            flexShrink={0}
                            data-testid="chat-chat-setting-favourite-app-setting-index-box-11"
                          >
                            <Box
                              color={'myGray.600'}
                              cursor="default"
                              data-testid="chat-chat-setting-favourite-app-setting-index-box-12"
                            >
                              <MyPopover
                                placement="top"
                                trigger="hover"
                                width="fit-content"
                                Trigger={
                                  <Box
                                    as="span"
                                    maxW="100%"
                                    cursor="help"
                                    overflow="hidden"
                                    whiteSpace="nowrap"
                                    verticalAlign="middle"
                                    display="inline-block"
                                    textOverflow="ellipsis"
                                    data-testid="chat-chat-setting-favourite-app-setting-index-box-13"
                                  >
                                    {row.intro || t('common:no_intro')}
                                  </Box>
                                }
                              >
                                {() => (
                                  <Box
                                    p="3"
                                    maxW="400px"
                                    wordBreak="break-word"
                                    lineHeight="1.5"
                                    fontSize="sm"
                                    data-testid="chat-chat-setting-favourite-app-setting-index-box-14"
                                  >
                                    {row.intro || t('common:no_intro')}
                                  </Box>
                                )}
                              </MyPopover>
                            </Box>
                          </Box>

                          {/* 标签列 */}
                          <Box
                            w={[2.5 / 10, 2 / 10]}
                            pr={3}
                            flexShrink={0}
                            data-testid="chat-chat-setting-favourite-app-setting-index-box-15"
                          >
                            <Wrap
                              spacing={1}
                              overflow="hidden"
                              data-testid="chat-chat-setting-favourite-app-setting-index-wrap-1"
                            >
                              {row.favouriteTags.slice(0, 2).map((id) => (
                                <TagBox
                                  key={id}
                                  id={id}
                                  data-testid="chat-chat-setting-favourite-app-setting-index-tagbox-box-1"
                                />
                              ))}

                              {row.favouriteTags.length > 2 && (
                                <MyPopover
                                  placement="bottom"
                                  trigger="hover"
                                  width="fit-content"
                                  Trigger={
                                    <Box
                                      fontSize="xs"
                                      borderRadius="sm"
                                      bg="myGray.100"
                                      px="1.5"
                                      py="0.5"
                                      cursor="pointer"
                                      minW="30px"
                                      textAlign="center"
                                      onClick={(e) => e.stopPropagation()}
                                      data-testid="chat-chat-setting-favourite-app-setting-index-box-16"
                                    >
                                      +{row.favouriteTags.length - 2}
                                    </Box>
                                  }
                                >
                                  {() => (
                                    <Flex
                                      p="2"
                                      gap="2"
                                      flexWrap="wrap"
                                      maxW="300px"
                                      onClick={(e) => e.stopPropagation()}
                                      data-testid="chat-chat-setting-favourite-app-setting-index-flex-4"
                                    >
                                      {row.favouriteTags.slice(2).map((id) => (
                                        <TagBox
                                          key={id}
                                          id={id}
                                          data-testid="chat-chat-setting-favourite-app-setting-index-tagbox-box-2"
                                        />
                                      ))}
                                    </Flex>
                                  )}
                                </MyPopover>
                              )}
                            </Wrap>
                          </Box>

                          {/* 操作列 */}
                          <Flex
                            w={[1.5 / 10, 2 / 10]}
                            alignItems="center"
                            justifyContent="center"
                            ml="auto"
                            data-testid="chat-chat-setting-favourite-app-setting-index-flex-5"
                          >
                            <PopoverConfirm
                              type="delete"
                              content={t('chat:setting.favourite.delete_app_confirm')}
                              onConfirm={() => {
                                setLocalFavourites((prev) => {
                                  const next = prev.filter((_, i) => i !== index);
                                  // reset order
                                  const ordered = next.map((item, idx) => ({
                                    ...item,
                                    order: idx
                                  }));
                                  deleteApp(row._id);
                                  return ordered;
                                });
                              }}
                              Trigger={
                                <IconButton
                                  size="sm"
                                  aria-label="delete"
                                  variant="grayGhost"
                                  color="myGray.500"
                                  onClick={(e) => e.stopPropagation()}
                                  icon={
                                    <MyIcon
                                      name="common/trash"
                                      w="16px"
                                      color="myGray.400"
                                      data-testid="chat-chat-setting-favourite-app-setting-index-commontrash-i"
                                    />
                                  }
                                  data-testid="chat-chat-setting-favourite-app-setting-index-delete-icon-b"
                                />
                              }
                            />
                          </Flex>
                        </MyBox>
                      )}
                    </Draggable>
                  ))}
                  {provided.placeholder}
                </Flex>
              )}
            </DndDrag>
          ) : (
            <EmptyTip data-testid="chat-chat-setting-favourite-app-setting-index-empty-tip-1" />
          )}
        </Box>
      </MyBox>

      {isOpenTagManageModal && (
        <TagManageModal
          onClose={onCloseTagManageModal}
          onRefresh={getApps}
          data-testid="chat-chat-setting-favourite-app-setting-index-tagmanagemoda"
        />
      )}

      {isOpenAddAppModal && (
        <AddFavouriteAppModal
          onClose={onCloseAddAppModal}
          onRefresh={getApps}
          data-testid="chat-chat-setting-favourite-app-setting-index-addfavouritea"
        />
      )}
    </>
  );
};

export default FavouriteAppSetting;
