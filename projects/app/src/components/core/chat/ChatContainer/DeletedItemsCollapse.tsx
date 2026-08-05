import React from 'react';
import { Box, Flex, Text } from '@chakra-ui/react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useTranslation } from 'next-i18next';

export type DeletedItemsCollapseProps = {
  count: number;
  isExpanded: boolean;
  onToggle: () => void;
  position?: 'top' | 'bottom';
};

const DeletedItemsCollapse: React.FC<DeletedItemsCollapseProps> = ({
  count,
  isExpanded,
  onToggle,
  position = 'top'
}) => {
  const { t } = useTranslation();

  // 展开状态 + top 位置：只显示一条横线
  if (isExpanded && position === 'top') {
    return (
      <Box my={4} data-testid="core-chat-chat-container-deleted-items-collapse-box-1">
        <Box
          h="1px"
          bg="myGray.200"
          data-testid="core-chat-chat-container-deleted-items-collapse-box-2"
        />
      </Box>
    );
  }

  return (
    <Box my={4} data-testid="core-chat-chat-container-deleted-items-collapse-box-3">
      <Flex
        align="center"
        cursor="pointer"
        onClick={onToggle}
        py={2}
        px={4}
        _hover={{ bg: 'myGray.50' }}
        borderRadius="md"
        transition="background 0.2s"
        data-testid="core-chat-chat-container-deleted-items-collapse-flex-1"
      >
        <Box
          flex={1}
          h="1px"
          bg="myGray.200"
          data-testid="core-chat-chat-container-deleted-items-collapse-box-4"
        />
        <Flex
          align="center"
          px={3}
          gap={2}
          data-testid="core-chat-chat-container-deleted-items-collapse-flex-2"
        >
          <Text
            fontSize="sm"
            color="myGray.500"
            userSelect="none"
            data-testid="core-chat-chat-container-deleted-items-collapse-text-1"
          >
            {isExpanded ? t('app:chat.collapse_deleted_items') : t('app:chat.expand_deleted_items')}{' '}
            ({count})
          </Text>
          <MyIcon
            name={isExpanded ? 'core/chat/chevronUp' : 'core/chat/chevronDown'}
            w="14px"
            h="14px"
            color="myGray.500"
            data-testid="core-chat-chat-container-deleted-items-collapse-icon-1"
          />
        </Flex>
        <Box
          flex={1}
          h="1px"
          bg="myGray.200"
          data-testid="core-chat-chat-container-deleted-items-collapse-box-5"
        />
      </Flex>
    </Box>
  );
};

export default DeletedItemsCollapse;
