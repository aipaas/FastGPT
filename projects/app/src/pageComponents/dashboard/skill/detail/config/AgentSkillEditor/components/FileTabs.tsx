import React from 'react';
import { Box, Flex, Text } from '@chakra-ui/react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { getIconByFilename } from '../utils';

export type OpenedFile = {
  path: string;
  name: string;
  content: string;
  language: string;
  isBinary: boolean;
  // 非媒体文件 UTF-8 解码失败时为 true，前端走「无法预览」兜底
  isUnknown?: boolean;
};

type Props = {
  openedFiles: OpenedFile[];
  activeFilePath: string;
  setActiveFilePath: (path: string) => void;
  closeFile: (path: string, e?: React.MouseEvent) => void;
};

const FileTabs = ({ openedFiles, activeFilePath, setActiveFilePath, closeFile }: Props) => {
  return (
    <Box
      flexShrink={0}
      p={1}
      bg="myGray.25"
      borderRadius="md"
      border="sm"
      m={3}
      mb={0}
      overflowX="auto"
      overflowY="hidden"
      flexWrap="nowrap"
      css={{
        '&::-webkit-scrollbar': {
          height: '6px'
        },
        '&::-webkit-scrollbar-thumb': {
          background: '#E2E8F0',
          borderRadius: '3px'
        },
        '&::-webkit-scrollbar-track': {
          background: 'transparent'
        }
      }}
      data-testid="dashboard-skill-detail-config-agent-skill-editor-compon-16"
    >
      <Flex
        gap={2}
        alignItems={'center'}
        data-testid="dashboard-skill-detail-config-agent-skill-editor-compon-17"
      >
        {openedFiles.map((file) => {
          const active = activeFilePath === file.path;
          return (
            <Flex
              key={file.path}
              px={2}
              py={1}
              h={'22px'}
              bg={'white'}
              borderRadius="4px"
              align="center"
              gap={1}
              fontSize="12px"
              cursor="pointer"
              onClick={() => setActiveFilePath(file.path)}
              maxW="150px"
              flexShrink={0}
              position="relative"
              boxShadow={'1.5'}
              role="group"
              _hover={{
                bg: active ? 'white' : 'myGray.100'
              }}
              data-testid="dashboard-skill-detail-config-agent-skill-editor-compon-18"
            >
              <MyIcon
                name={getIconByFilename(file.name)}
                w="16px"
                color="myGray.600"
                data-testid="dashboard-skill-detail-config-agent-skill-editor-compon-19"
              />
              <Text
                flex={1}
                noOfLines={1}
                fontWeight={active ? '500' : '400'}
                color={active ? 'primary.700' : 'myGray.500'}
                data-testid="dashboard-skill-detail-config-agent-skill-editor-compon-20"
              >
                {file.name}
              </Text>
              <MyIcon
                name="common/closeLight"
                w="14px"
                color="myGray.500"
                opacity={active ? 1 : 0}
                _groupHover={{ opacity: 1 }}
                _hover={{
                  color: 'primary.600'
                }}
                onClick={(e) => closeFile(file.path, e)}
                data-testid="dashboard-skill-detail-config-agent-skill-editor-compon-21"
              />
            </Flex>
          );
        })}
      </Flex>
    </Box>
  );
};

export default FileTabs;
