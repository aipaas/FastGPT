import { Box, Flex, Text } from '@chakra-ui/react';
import Avatar from '@fastgpt/web/components/common/Avatar';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useTranslation } from 'next-i18next';
import MyTag from '@fastgpt/web/components/common/Tag/index';
import EllipsisTooltip from '@fastgpt/web/components/common/EllipsisTooltip';
import React, { useState } from 'react';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { DEFAULT_SYSTEM_TITLE } from '@fastgpt/global/common/system/constants';

type MyCardProps = {
  avatar: string;
  name: string;
  intro?: string;
  author?: string;
  tags?: string[];
  isPromoted?: boolean;
  experienceUrl?: string;
  isMarketFeatured?: boolean;
  // 悬浮时右上角显示的操作节点，不传则始终显示 tags
  hoverAction?: React.ReactNode;
  onClick?: () => void;
};

const MyCard = ({
  avatar,
  name,
  intro,
  author,
  tags = [],
  experienceUrl,
  isMarketFeatured,
  hoverAction,
  onClick
}: MyCardProps) => {
  const { t } = useTranslation();
  const { feConfigs } = useSystemStore();
  const [introOverflowed, setIntroOverflowed] = useState(false);

  const handleClick = () => {
    if (experienceUrl) {
      window.open(experienceUrl, '_blank');
      return;
    }
    onClick?.();
  };

  const isClickable = !!(experienceUrl || onClick);

  const hasHoverAction = !!hoverAction;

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
      cursor={isClickable ? 'pointer' : 'default'}
      transition="border-color 0.15s"
      _hover={{ borderColor: '#91BBF2' }}
      onClick={handleClick}
      data-testid="my-card-index-box-1"
    >
      <Flex
        direction="column"
        h="100%"
        pt="20px"
        px="20px"
        pb="16px"
        data-testid="my-card-index-flex-1"
      >
        {/* 顶部行：avatar + 名称 | tags / hover action */}
        <Flex align="center" justify="space-between" data-testid="my-card-index-flex-2">
          <Flex
            alignContent="center"
            gap="8px"
            overflow="hidden"
            flex="1"
            mr="8px"
            data-testid="my-card-index-flex-3"
          >
            <Avatar
              src={avatar}
              w="24px"
              h="24px"
              borderRadius="4px"
              flexShrink={0}
              data-testid="my-card-index-avatar-1"
            />
            <Box
              fontSize="16px"
              fontWeight="500"
              lineHeight="24px"
              color="myWhite.1000"
              overflow="hidden"
              textOverflow="ellipsis"
              whiteSpace="nowrap"
              data-testid="my-card-index-box-2"
            >
              {name}
            </Box>
          </Flex>

          <Flex gap="8px" align="center" flexShrink={0} data-testid="my-card-index-flex-4">
            {/* 默认态：tags + 精选徽章；有 hoverAction 时悬浮隐藏 */}
            <Flex
              gap="8px"
              align="center"
              {...(hasHoverAction && !isMarketFeatured ? { _groupHover: { display: 'none' } } : {})}
              data-testid="my-card-index-flex-5"
            >
              {tags.map((tagName) => (
                <MyTag
                  colorSchema="gray"
                  key={tagName}
                  borderRadius="4px"
                  px="8px"
                  py="3px"
                  height="22px"
                  color="#505F73"
                  bg="#F4F4F7"
                  fontSize="12px"
                  data-testid="my-card-index-tag-1"
                >
                  {tagName}
                </MyTag>
              ))}
              {isMarketFeatured && (
                <MyTag
                  colorSchema="yellow"
                  borderRadius="4px"
                  px="8px"
                  py="3px"
                  height="22px"
                  fontSize="12px"
                  data-testid="my-card-index-tag-2"
                >
                  {t('app:template.recommended')}
                </MyTag>
              )}
            </Flex>

            {/* 悬浮态：自定义操作区 */}
            {hasHoverAction && !isMarketFeatured && (
              <Box
                display="none"
                _groupHover={{ display: 'flex' }}
                data-testid="my-card-index-box-3"
              >
                {hoverAction}
              </Box>
            )}
          </Flex>
        </Flex>

        {/* 简介 */}
        <EllipsisTooltip
          label={intro || ''}
          lineClamp={2}
          tooltipLabel={
            <Box lineHeight={'24px'} data-testid="my-card-index-box-4">
              {isMarketFeatured && (
                <Flex
                  color="myGray.500"
                  alignItems={'center'}
                  mt="4px"
                  data-testid="my-card-index-flex-6"
                >
                  <MyIcon
                    name="common/info"
                    w="16px"
                    h="16px"
                    mr={'4px'}
                    flexShrink={0}
                    data-testid="my-card-index-commoninfo-icon"
                  />
                  <Text fontWeight="600" fontSize="12px" data-testid="my-card-index-text-1">
                    {t('app:template.market_featured_tip')}
                  </Text>
                </Flex>
              )}
              {introOverflowed && (
                <Text fontSize={'12px'} color={'myWhite.1000'} data-testid="my-card-index-text-2">
                  {intro}
                </Text>
              )}
            </Box>
          }
          flex="1"
          mt="12px"
          mb="36px"
          fontSize="12px"
          lineHeight="20px"
          color="myWhite.900"
          tooltipProps={{ maxW: '350px' }}
          forceShow={isMarketFeatured}
          onOverflowChange={setIntroOverflowed}
        />

        {/* 底部：贡献者 */}
        {/* 用绝对定位，避免介绍不存在时位置不对 */}
        <Flex
          align="center"
          gap="4px"
          position="absolute"
          bottom="16px"
          left="20px"
          data-testid="my-card-index-flex-7"
        >
          <MyIcon
            name="common/user"
            w="16px"
            color="myGray.400"
            data-testid="my-card-index-commonuser-icon"
          />
          <Box
            fontSize="12px"
            color="myGray.500"
            whiteSpace="nowrap"
            data-testid="my-card-index-box-5"
          >
            {author || feConfigs?.systemTitle || DEFAULT_SYSTEM_TITLE}
          </Box>
        </Flex>
      </Flex>
    </Box>
  );
};

export default MyCard;
