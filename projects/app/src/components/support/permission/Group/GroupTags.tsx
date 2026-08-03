import {
  Box,
  Flex,
  Popover,
  PopoverContent,
  PopoverTrigger,
  useDisclosure
} from '@chakra-ui/react';
import Tag from '@fastgpt/web/components/common/Tag';
import React from 'react';

type Props = {
  max: number;
  names?: string[];
};

function GroupTags({ max, names }: Props) {
  const length = names?.length || 0;
  const { isOpen, onToggle, onClose } = useDisclosure();

  return (
    <Flex flexWrap="wrap" rowGap={2} data-testid="support-permission-group-group-tags-flex-1">
      {names?.slice(0, max).map((name, index) => (
        <Tag
          key={index}
          colorSchema={'gray'}
          ml={2}
          data-testid="support-permission-group-group-tags-tag-1"
        >
          {name.length > 10 ? name.slice(0, 10) + '...' : name}
        </Tag>
      ))}

      <Popover
        isOpen={isOpen}
        trigger={'hover'}
        onOpen={onToggle}
        onClose={onClose}
        placement="bottom"
        data-testid="support-permission-group-group-tags-popover-1"
      >
        <PopoverTrigger data-testid="support-permission-group-group-tags-popover-trigger-1">
          <Box data-testid="support-permission-group-group-tags-box-1">
            {length > max && (
              <Tag
                colorSchema={'gray'}
                ml={2}
                cursor={'pointer'}
                data-testid="support-permission-group-group-tags-tag-2"
              >
                {'+' + (length - max)}
              </Tag>
            )}
          </Box>
        </PopoverTrigger>
        <PopoverContent
          w={'fit-content'}
          bg={'white'}
          px={4}
          py={2}
          data-testid="support-permission-group-group-tags-popover-content-1"
        >
          <Flex
            rowGap={2}
            flexWrap={'wrap'}
            columnGap={2}
            data-testid="support-permission-group-group-tags-flex-2"
          >
            {names?.slice(max)?.map((name, index) => (
              <Tag
                key={index + length}
                colorSchema={'gray'}
                data-testid="support-permission-group-group-tags-tag-3"
              >
                {name}
              </Tag>
            ))}
          </Flex>
        </PopoverContent>
      </Popover>
    </Flex>
  );
}

export default GroupTags;
