import { Box, Button, Flex, Grid, useDisclosure } from '@chakra-ui/react';
import React from 'react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useTranslation } from 'next-i18next';
import { SmallAddIcon } from '@chakra-ui/icons';
import type { SelectedAgentSkillItemType } from '@fastgpt/global/core/app/formEdit/type';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import Avatar from '@fastgpt/web/components/common/Avatar';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import MyIconButton from '@fastgpt/web/components/common/Icon/button';
import SkillSelectModal from './SkillSelectModal';

const SkillSelect = ({
  selectedSkills = [],
  onAddSkill,
  onRemoveSkill,
  title
}: {
  selectedSkills?: SelectedAgentSkillItemType[];
  title?: string;
  onAddSkill: (skill: SelectedAgentSkillItemType) => void;
  onRemoveSkill: (skillId: string) => void;
}) => {
  const { t } = useTranslation();

  const {
    isOpen: isOpenSkillSelect,
    onOpen: onOpenSkillSelect,
    onClose: onCloseSkillSelect
  } = useDisclosure();

  return (
    <>
      <Flex
        h={'32px'}
        alignItems={'center'}
        data-testid="app-detail-edit-form-component-tool-selector-skill-select-fl"
      >
        <Flex
          alignItems={'center'}
          flex={1}
          data-testid="app-detail-edit-form-component-tool-selector-skill-sele-2"
        >
          <FormLabel
            color={'myWhite.1000'}
            fontWeight="600"
            data-testid="app-detail-edit-form-component-tool-selector-skill-select-fo"
          >
            {title || t('skill:associated_skills')}
          </FormLabel>
        </Flex>
        <Button
          variant={'transparentBase'}
          leftIcon={
            <MyIcon
              name="core/chat/sendLight"
              w={'14px'}
              transform="rotate(-135deg)"
              data-testid="app-detail-edit-form-component-tool-selector-skill-select-co"
            />
          }
          mr={'-5px'}
          size={'sm'}
          fontSize={'sm'}
          onClick={onOpenSkillSelect}
          data-testid="app-detail-edit-form-component-tool-selector-skill-select-op"
        >
          {t('common:Choose')}
        </Button>
      </Flex>
      <Grid
        mt={selectedSkills.length > 0 ? 2 : 0}
        gridTemplateColumns={'repeat(2, minmax(0, 1fr))'}
        gridGap={[2, 2]}
        data-testid="app-detail-edit-form-component-tool-selector-skill-select-gr"
      >
        {selectedSkills.map((item) => (
          <MyTooltip
            key={item.skillId}
            label={item.description}
            data-testid="app-detail-edit-form-component-tool-selector-skill-select-to"
          >
            <Flex
              overflow={'hidden'}
              alignItems={'center'}
              py={1}
              px={3}
              bg={'white'}
              h="40px"
              borderRadius={'4px'}
              border={'base'}
              userSelect={'none'}
              _hover={{
                borderColor: 'primary.300',
                '.delete': {
                  display: 'flex'
                },
                '.hoverStyle': {
                  display: 'flex'
                }
              }}
              data-testid="app-detail-edit-form-component-tool-selector-skill-sele-3"
            >
              {item.avatar ? (
                <Avatar
                  src={item.avatar}
                  w={'1.5rem'}
                  h={'1.5rem'}
                  borderRadius={'sm'}
                  data-testid="app-detail-edit-form-component-tool-selector-skill-select-av"
                />
              ) : (
                <MyIcon
                  name={'core/skill/default'}
                  w={'1.5rem'}
                  h={'1.5rem'}
                  data-testid="app-detail-edit-form-component-tool-selector-skill-select-ic"
                />
              )}
              <Box
                flex={'1 0 0'}
                ml={2}
                className={'textEllipsis'}
                fontSize={'sm'}
                color={'myGray.900'}
                data-testid="app-detail-edit-form-component-tool-selector-skill-select-bo"
              >
                {item.name}
              </Box>
              {/* Delete icon */}
              <Box
                className="hoverStyle"
                display={['flex', 'none']}
                ml={0.5}
                data-testid="app-detail-edit-form-component-tool-selector-skill-sele-31"
              >
                <MyIconButton
                  icon="delete"
                  hoverBg="red.50"
                  hoverColor="red.600"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveSkill(item.skillId);
                  }}
                  data-testid="app-detail-edit-form-component-tool-selector-skill-select-de"
                />
              </Box>
            </Flex>
          </MyTooltip>
        ))}
      </Grid>

      {isOpenSkillSelect && (
        <SkillSelectModal
          selectedSkills={selectedSkills}
          onAddSkill={onAddSkill}
          onRemoveSkill={onRemoveSkill}
          onClose={onCloseSkillSelect}
          data-testid="app-detail-edit-form-component-tool-selector-skill-select-sk"
        />
      )}
    </>
  );
};

export default React.memo(SkillSelect);
