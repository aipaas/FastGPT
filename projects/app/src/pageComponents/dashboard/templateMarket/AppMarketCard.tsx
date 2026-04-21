import { Box, Flex } from '@chakra-ui/react';
import Avatar from '@fastgpt/web/components/common/Avatar';
import MyIcon from '@fastgpt/web/components/common/Icon';
import {
  type AppTemplateSchemaType,
  type TemplateTypeSchemaType
} from '@fastgpt/global/core/app/type';
import { useTranslation } from 'next-i18next';
import { appTypeTagMap } from '../constant';
import MyTag from '@fastgpt/web/components/common/Tag/index';

type AppMarketCardProps = {
  item: AppTemplateSchemaType;
  templateTags: TemplateTypeSchemaType[];
  onClick: (item: AppTemplateSchemaType) => void;
};

const AppMarketCard = ({ item, templateTags, onClick }: AppMarketCardProps) => {
  const { t } = useTranslation();

  const typeData = appTypeTagMap[item.type as keyof typeof appTypeTagMap];
  const typeIcon = typeData?.icon;

  const visibleTags = item.tags
    .map((tagId) => {
      const tag = templateTags.find((tag) => tag.typeId === tagId);
      return tag ? t(tag.typeName as any) : undefined;
    })
    .filter(Boolean) as string[];

  return (
    <Box
      role="group"
      w="100%"
      h="152px"
      bg="#FFFFFF"
      border="1px solid"
      borderColor="#DCE0E6"
      borderRadius="8px"
      position="relative"
      overflow="hidden"
      cursor="pointer"
      transition="border-color 0.15s"
      _hover={{ borderColor: '#91BBF2' }}
      onClick={() => onClick(item)}
      data-promoted={item.isPromoted ? 'true' : undefined}
      className="app-market-card"
    >
      <Flex direction="column" h="100%" pt="20px" px="20px" pb="16px">
        {/* 顶部行：avatar + 类型图标 | tagType badges */}
        <Flex align="center" justify="space-between">
          <Flex alignContent="center" gap="8px">
            <Flex>
              <Avatar src={item.avatar} w="24px" h="24px" borderRadius="4px" flexShrink={0} />
            </Flex>
            {/* 名称 */}
            <Box
              fontSize="16px"
              fontWeight="500"
              lineHeight={'24px'}
              color="myWhite.1000"
              overflow="hidden"
              textOverflow="ellipsis"
              whiteSpace="nowrap"
            >
              {item.name}
            </Box>
          </Flex>
          <Flex gap="8px" align="center">
            {visibleTags.map((tagName) => (
              <MyTag
                colorSchema="gray"
                key={tagName}
                borderRadius="4px"
                px={'8px'}
                py={'3px'}
                height={'22px'}
                color={'#505F73'}
                bg={'#F4F4F7'}
                fontSize="12px"
              >
                {tagName}
              </MyTag>
            ))}
            {item.isPromoted && (
              <Box
                p="1px"
                bgGradient="linear(201deg, #E6B3FF 13.74%, #006AFF 89.76%)"
                borderRadius="full"
                flexShrink={0}
              >
                <Box px={1.5} fontSize="10px" bg="myGray.25" borderRadius="full" color="myGray.900">
                  {t('app:template.recommended')}
                </Box>
              </Box>
            )}
          </Flex>
        </Flex>

        {/* 弹性空间，将作者信息推至底部 */}
        <Box
          flex="1"
          mt="12px"
          mb="24px"
          fontSize="12px"
          color="myWhite.900"
          overflow="hidden"
          display="-webkit-box"
          sx={{ WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}
        >
          {item.intro}
        </Box>

        {/* 底部左下角：贡献者 */}
        <Flex align="center" gap="4px">
          <MyIcon name="common/user" w="16px" color="myGray.400" />
          <Box fontSize="12px" color="myGray.500" whiteSpace="nowrap">
            {item.author || 'SF-FastGPT'}
          </Box>
        </Flex>
      </Flex>

      {/* 精选 Hover Overlay */}
      {item.isPromoted && (
        <Box
          position="absolute"
          inset={0}
          bg="rgba(255,255,255,0.93)"
          opacity={0}
          transition="opacity 0.2s"
          _groupHover={{ opacity: 1 }}
          display="flex"
          flexDirection="column"
          justifyContent="center"
          alignItems="center"
          px={5}
          gap={2}
          borderRadius="inherit"
        >
          <Box fontSize="12px" color="myGray.700" textAlign="center" lineHeight="1.7">
            可免费体验，如需购买搭建同款应用，请联系销售人员
          </Box>
          {item.intro && (
            <Box fontSize="12px" color="myGray.500" textAlign="center" lineHeight="1.7">
              {item.intro}
            </Box>
          )}
        </Box>
      )}
    </Box>
  );
};

export default AppMarketCard;
