import { Flex } from '@chakra-ui/react';
import { type PermissionValueType } from '@fastgpt/global/support/permission/type';
import Tag from '@fastgpt/web/components/common/Tag';
import React from 'react';
import { useContextSelector } from 'use-context-selector';
import { CollaboratorContext } from './context';
import { useTranslation } from 'next-i18next';

export type PermissionTagsProp = {
  permission?: PermissionValueType;
};

function RoleTags({ permission }: PermissionTagsProp) {
  const { getRoleLabelList } = useContextSelector(CollaboratorContext, (v) => v);
  const { t } = useTranslation();

  if (permission === undefined) return null;

  const roleTagList = getRoleLabelList(permission);

  return (
    <Flex
      gap="2"
      alignItems="center"
      flexWrap="wrap"
      minH="15px"
      data-testid="support-permission-member-manager-role-tags-flex-1"
    >
      {roleTagList.map((item) => (
        <Tag
          mixBlendMode={'multiply'}
          key={item}
          colorSchema="blue"
          border="none"
          py={1}
          px={2}
          fontSize={'2xs'}
          data-testid="support-permission-member-manager-role-tags-tag-1"
        >
          {t(item as any)}
        </Tag>
      ))}
    </Flex>
  );
}

export default RoleTags;
