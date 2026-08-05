import React, { useState } from 'react';
import { Box, Flex, Link } from '@chakra-ui/react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import Markdown from '@/components/Markdown';
import MyDivider from '@fastgpt/web/components/common/MyDivider';
import MyImage from '@fastgpt/web/components/common/Image/MyImage';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';

interface ChunkInfoCardProps {
  title: string;
  descriptionList?: string[];
  linkText?: string;
  linkUrl?: string;
  q?: string;
  a?: string;
  imagePreviewUrl?: string;
}

const ChunkInfoCard = ({
  title,
  descriptionList = [],
  linkText,
  linkUrl,
  q = '',
  a = '',
  imagePreviewUrl
}: ChunkInfoCardProps) => {
  const [isExpanded, setIsExpanded] = useState(false);

  const handleToggle = () => {
    setIsExpanded(!isExpanded);
  };

  const handleLinkClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (linkUrl) {
      window.open(linkUrl, '_blank');
    }
  };

  return (
    <Box
      pb={3}
      borderRadius={'md'}
      border={'1px solid'}
      borderColor={'borderColor.low'}
      bg={'white'}
      cursor={'pointer'}
      onClick={handleToggle}
      data-testid="core-chat-components-chunk-info-card-box-1"
    >
      {/* Header */}
      <Flex
        alignItems={'center'}
        justifyContent={'space-between'}
        minH={'40px'}
        px={3}
        w={'100%'}
        bg={'#F4F6F8'}
        data-testid="core-chat-components-chunk-info-card-flex-1"
      >
        <Flex
          alignItems={'center'}
          flex={1}
          gap={2}
          minW={0}
          data-testid="core-chat-components-chunk-info-card-flex-2"
        >
          {/* Toggle Button */}
          <Box
            className="toggle-icon"
            display={'flex'}
            alignItems={'center'}
            justifyContent={'center'}
            w={'16px'}
            h={'16px'}
            flexShrink={0}
            color={'myGray.500'}
            data-testid="core-chat-components-chunk-info-card-box-2"
          >
            <MyIcon
              name={isExpanded ? 'common/solidChevronDown' : 'common/solidChevronRight'}
              w={'16px'}
              h={'16px'}
              data-testid="core-chat-components-chunk-info-card-icon-1"
            />
          </Box>

          {/* Title */}
          <Box
            fontSize={'sm'}
            fontWeight={'500'}
            lineHeight={'20px'}
            color={'myGray.900'}
            flexShrink={0}
            data-testid="core-chat-components-chunk-info-card-box-3"
          >
            {title}
          </Box>

          {/* Description List */}
          {descriptionList.length > 0 && (
            <Flex
              alignItems={'center'}
              gap={4}
              flexWrap={'nowrap'}
              ml={2}
              overflow={'hidden'}
              data-testid="core-chat-components-chunk-info-card-flex-3"
            >
              {descriptionList.map((desc, index) => (
                <Box
                  key={index}
                  fontSize={'xs'}
                  lineHeight={'16px'}
                  color={'myGray.500'}
                  flexShrink={0}
                  whiteSpace={'nowrap'}
                  data-testid="core-chat-components-chunk-info-card-box-4"
                >
                  {desc}
                </Box>
              ))}
            </Flex>
          )}
        </Flex>

        {/* Link Button */}
        {linkText && linkUrl && (
          <Box
            onClick={(e) => e.stopPropagation()}
            flexShrink={0}
            ml={2}
            data-testid="core-chat-components-chunk-info-card-box-5"
          >
            <MyTooltip
              label={linkText}
              data-testid="core-chat-components-chunk-info-card-tooltip-1"
            >
              <Link
                onClick={handleLinkClick}
                display={'flex'}
                alignItems={'center'}
                gap={1}
                px={2}
                py={'3px'}
                borderRadius={'md'}
                border={'1px solid'}
                borderColor={'borderColor.low'}
                fontSize={'xs'}
                color={'myGray.600'}
                flexShrink={0}
                cursor={'pointer'}
                maxW={'200px'}
                _hover={{
                  textDecoration: 'none',
                  bg: 'myGray.05'
                }}
                data-testid="core-chat-components-chunk-info-card-link-1"
              >
                <Box
                  overflow={'hidden'}
                  textOverflow={'ellipsis'}
                  whiteSpace={'nowrap'}
                  data-testid="core-chat-components-chunk-info-card-box-6"
                >
                  {linkText}
                </Box>
                <MyIcon
                  name={'common/rightArrowLight'}
                  w={'12px'}
                  h={'12px'}
                  flexShrink={0}
                  data-testid="core-chat-components-chunk-info-card-icon-2"
                />
              </Link>
            </MyTooltip>
          </Box>
        )}
      </Flex>

      {/* Content */}
      {(q || imagePreviewUrl) && (
        <Box
          px={3}
          mt={2}
          {...(isExpanded
            ? {}
            : {
                maxH: '182px',
                overflow: 'hidden'
              })}
          data-testid="core-chat-components-chunk-info-card-box-7"
        >
          {imagePreviewUrl ? (
            <Box
              display={['block', 'flex']}
              alignItems={'center'}
              gap={[3, 6]}
              data-testid="core-chat-components-chunk-info-card-box-8"
            >
              <Box flex="1 0 0" data-testid="core-chat-components-chunk-info-card-box-9">
                <MyImage
                  src={imagePreviewUrl}
                  alt={''}
                  w={'100%'}
                  h="100%"
                  maxH={'300px'}
                  objectFit="contain"
                  data-testid="core-chat-components-chunk-info-card-image-1"
                />
              </Box>
              <Box
                flex="1 0 0"
                maxH={'300px'}
                overflow={'hidden'}
                fontSize="sm"
                data-testid="core-chat-components-chunk-info-card-box-10"
              >
                <Markdown
                  source={q}
                  data-testid="core-chat-components-chunk-info-card-markdown-1"
                />
              </Box>
            </Box>
          ) : (
            <Box wordBreak={'break-all'} data-testid="core-chat-components-chunk-info-card-box-11">
              {!!a ? (
                <>
                  <Box
                    fontSize={'sm'}
                    fontWeight={500}
                    lineHeight={'20px'}
                    color={'myGray.900'}
                    data-testid="core-chat-components-chunk-info-card-box-12"
                  >
                    <Markdown
                      source={q}
                      data-testid="core-chat-components-chunk-info-card-markdown-2"
                    />
                  </Box>
                  <MyDivider
                    my={2}
                    h={'1px'}
                    data-testid="core-chat-components-chunk-info-card-divider-1"
                  />
                  <Box
                    fontSize={'xs'}
                    lineHeight={'20px'}
                    color={'myGray.500'}
                    data-testid="core-chat-components-chunk-info-card-box-13"
                  >
                    <Markdown
                      source={a}
                      data-testid="core-chat-components-chunk-info-card-markdown-3"
                    />
                  </Box>
                </>
              ) : (
                <Box fontSize={'sm'} data-testid="core-chat-components-chunk-info-card-box-14">
                  <Markdown
                    source={q}
                    data-testid="core-chat-components-chunk-info-card-markdown-4"
                  />
                </Box>
              )}
            </Box>
          )}
        </Box>
      )}
    </Box>
  );
};

export default React.memo(ChunkInfoCard);
