import React, { useState } from 'react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useTranslation } from 'next-i18next';
import {
  Button,
  Flex,
  Box,
  ModalFooter,
  ModalBody,
  Menu,
  MenuButton,
  HStack,
  Tag,
  TagCloseButton,
  MenuList,
  Input,
  MenuOptionGroup,
  MenuItemOption,
  TagLabel
} from '@chakra-ui/react';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { getTeamsTags } from '@/web/support/user/team/api';
import { useQuery } from '@tanstack/react-query';
import { useContextSelector } from 'use-context-selector';
import { AppContext } from './context';

const TagsEditModal = ({ onClose }: { onClose: () => void }) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { appDetail, updateAppDetail } = useContextSelector(AppContext, (v) => v);
  const [selectedTags, setSelectedTags] = useState<string[]>(appDetail?.teamTags || []);

  // submit config
  const { runAsync: saveSubmitSuccess, loading: btnLoading } = useRequest(
    async () => {
      await updateAppDetail({
        teamTags: selectedTags
      });
    },
    {
      onSuccess() {
        onClose();
        toast({
          title: t('common:update_success'),
          status: 'success'
        });
      },
      errorToast: t('common:update_failed')
    }
  );

  const { data: teamTags = [] } = useQuery(['getTeamsTags'], getTeamsTags);
  const [searchKey, setSearchKey] = useState('');
  const filterTeamTags = teamTags.filter((item) => {
    return item.label.includes(searchKey);
  }, []);

  return (
    <MyModal
      style={{ width: '900px' }}
      isOpen
      onClose={onClose}
      iconSrc="/imgs/workflow/ai.svg"
      title={t('common:core.app.Team tags')}
      data-testid="app-detail-tags-edit-modal-modal-1"
    >
      <ModalBody data-testid="app-detail-tags-edit-modal-modal-body-1">
        <Box mb={3} fontWeight="semibold" data-testid="app-detail-tags-edit-modal-box-1">
          {t('common:team_tag')}
        </Box>
        <Menu closeOnSelect={false} data-testid="app-detail-tags-edit-modal-menu-1">
          <MenuButton
            className="menu-btn"
            maxHeight={'250'}
            w={'100%'}
            data-testid="app-detail-tags-edit-modal-menu-btn-1"
          >
            <Flex
              alignItems={'center'}
              borderWidth={'1px'}
              borderColor={'borderColor.base'}
              borderRadius={'md'}
              px={3}
              py={2}
              flexWrap={'wrap'}
              minH={'50px'}
              gap={3}
              data-testid="app-detail-tags-edit-modal-flex-1"
            >
              {teamTags.map((item, index) => {
                const key: string = item?.key;
                if (selectedTags.indexOf(key as never) > -1) {
                  return (
                    <Tag
                      key={index}
                      size={'md'}
                      colorScheme="blue"
                      borderRadius="full"
                      data-testid="app-detail-tags-edit-modal-tag-1"
                    >
                      <TagLabel data-testid="app-detail-tags-edit-modal-taglabel-label-1">
                        {item.label}
                      </TagLabel>
                      <TagCloseButton data-testid="app-detail-tags-edit-modal-tagclosebutton-btn-1" />
                    </Tag>
                  );
                }
              })}
            </Flex>
          </MenuButton>
          <MenuList data-testid="app-detail-tags-edit-modal-menu-list-1">
            <Box px={2} data-testid="app-detail-tags-edit-modal-box-2">
              <Input
                m={'auto'}
                placeholder={t('common:core.app.Search team tags')}
                value={searchKey}
                onChange={(e) => {
                  setSearchKey(e.target.value);
                }}
                data-testid="app-detail-tags-edit-modal-input-1"
              />
            </Box>
            <Box
              maxH={'300px'}
              overflow={'auto'}
              mt={1}
              data-testid="app-detail-tags-edit-modal-box-3"
            >
              <MenuOptionGroup
                defaultValue={selectedTags}
                type="checkbox"
                onChange={(e) => {
                  //@ts-ignore
                  setSelectedTags(e);
                }}
                data-testid="app-detail-tags-edit-modal-menuoptiongroup-menu-1"
              >
                {filterTeamTags.map((item) => {
                  return (
                    <MenuItemOption
                      key={item.key}
                      value={item.key}
                      borderRadius={'md'}
                      _hover={{ bg: 'myGray.100' }}
                      data-testid="app-detail-tags-edit-modal-menuitemoption-menu-1"
                    >
                      {item?.label}
                    </MenuItemOption>
                  );
                })}
              </MenuOptionGroup>
            </Box>
          </MenuList>
        </Menu>
      </ModalBody>
      <ModalFooter data-testid="app-detail-tags-edit-modal-modal-footer-1">
        <Button
          variant={'whiteBase'}
          mr={3}
          onClick={onClose}
          data-testid="app-detail-tags-edit-modal-close-btn"
        >
          {t('common:Close')}
        </Button>
        <Button
          isLoading={btnLoading}
          onClick={(e) => saveSubmitSuccess()}
          data-testid="app-detail-tags-edit-modal-btn-1"
        >
          {t('common:Save')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};
export default TagsEditModal;
