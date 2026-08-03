import React from 'react';
import { Box, Checkbox, Flex } from '@chakra-ui/react';
import Avatar from '@fastgpt/web/components/common/Avatar';
import RoleTags from './RoleTags';
import type { RoleValueType } from '@fastgpt/global/support/permission/type';
import MyIcon from '@fastgpt/web/components/common/Icon';
import OrgTags from '../../user/team/OrgTags';
import RoleSelect from './RoleSelect';
import { ChevronDownIcon } from '@chakra-ui/icons';
import { DefaultGroupName } from '@fastgpt/global/support/user/team/group/constant';
import { useUserStore } from '@/web/support/user/useUserStore';

function MemberItemCard({
  avatar,
  key,
  onChange,
  isChecked,
  onDelete,
  name,
  role,
  orgs,
  rightSlot,
  onRoleChange,
  disabled = false
}: {
  avatar: string;
  key: string;
  onChange?: () => void;
  onRoleChange?: (role: RoleValueType) => void;
  isChecked?: boolean;
  onDelete?: () => void;
  name: string;
  role?: RoleValueType;
  orgs?: string[];
  rightSlot?: React.ReactNode;
  disabled?: boolean;
}) {
  const showRoleSelect = onRoleChange !== undefined;
  const { userInfo } = useUserStore();
  return (
    <Flex
      justifyContent="space-between"
      alignItems="center"
      key={key}
      px="1"
      py="1"
      gap="2"
      borderRadius="sm"
      {...(!showRoleSelect
        ? {
            _hover: { bgColor: 'myGray.50' },
            cursor: 'pointer'
          }
        : {})}
      onClick={() => {
        if (disabled) return;
        onChange?.();
      }}
      data-testid="support-permission-member-manager-member-item-card-flex-1"
    >
      <Flex
        flexDirection={'row'}
        h={showRoleSelect ? '36px' : 'unset'}
        p="1"
        alignItems={'center'}
        gap="2"
        w="full"
        data-testid="support-permission-member-manager-member-item-card-flex-2"
      >
        {isChecked !== undefined && (
          <Checkbox
            isDisabled={disabled}
            isChecked={isChecked}
            pointerEvents="none"
            data-testid="support-permission-member-manager-member-item-card-checkbox-"
          />
        )}
        <Avatar
          src={avatar}
          w="1.5rem"
          borderRadius={'50%'}
          data-testid="support-permission-member-manager-member-item-card-avatar-1"
        />
        <Box
          flex={'1 0 0'}
          w={0}
          data-testid="support-permission-member-manager-member-item-card-box-1"
        >
          <Box
            fontSize={'sm'}
            w={'100%'}
            noOfLines={1}
            data-testid="support-permission-member-manager-member-item-card-box-2"
          >
            {name === DefaultGroupName ? userInfo?.team.teamName : name}
          </Box>
          <Box
            lineHeight={1}
            w={'100%'}
            data-testid="support-permission-member-manager-member-item-card-box-3"
          >
            {orgs && orgs.length > 0 && (
              <OrgTags
                orgs={orgs}
                data-testid="support-permission-member-manager-member-item-card-orgtags-e"
              />
            )}
          </Box>
        </Box>
      </Flex>
      {showRoleSelect && (
        <RoleSelect
          disabled={disabled}
          value={role}
          Button={
            <Flex
              bg={'myGray.50'}
              border="base"
              fontSize={'sm'}
              borderRadius={'md'}
              minH={'18px'}
              w="300px"
              p="1"
              alignItems={'end'}
              justifyContent={'space-between'}
              data-testid="support-permission-member-manager-member-item-card-flex-3"
            >
              <RoleTags
                permission={role}
                data-testid="support-permission-member-manager-member-item-card-roletags-"
              />
              <Flex
                h="18px"
                alignItems={'center'}
                justifyContent={'center'}
                data-testid="support-permission-member-manager-member-item-card-flex-4"
              >
                <ChevronDownIcon
                  fontSize="md"
                  data-testid="support-permission-member-manager-member-item-card-chevron-d"
                />
              </Flex>
            </Flex>
          }
          onChange={onRoleChange}
        />
      )}
      <Flex
        flexDirection={'row'}
        h={showRoleSelect ? '36px' : 'unset'}
        alignItems={'center'}
        data-testid="support-permission-member-manager-member-item-card-flex-5"
      >
        {onDelete !== undefined && !disabled ? (
          <MyIcon
            name="common/closeLight"
            w="1rem"
            cursor={disabled ? 'not-allowed' : 'pointer'}
            _hover={{
              color: 'red.600'
            }}
            onClick={() => {
              if (disabled) return;
              onDelete?.();
            }}
            data-testid="support-permission-member-manager-member-item-card-commonclo"
          />
        ) : (
          <Box
            minW="16px"
            data-testid="support-permission-member-manager-member-item-card-box-4"
          ></Box>
        )}
      </Flex>
      {!!rightSlot && rightSlot}
    </Flex>
  );
}

export default MemberItemCard;
