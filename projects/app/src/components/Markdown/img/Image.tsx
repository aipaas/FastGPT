import React, { useState } from 'react';
import { Box, type ImageProps, Skeleton } from '@chakra-ui/react';
import MyPhotoView from '@fastgpt/web/components/common/Image/PhotoView';
import { useBoolean } from 'ahooks';
import { useTranslation } from 'next-i18next';
import type { AProps } from '../A';

const loadedSrcSet = new Set<string>();

const MdImage = ({
  src,
  ...props
}: { src?: string } & ImageProps & { chatAuthData?: AProps['chatAuthData'] }) => {
  const { t } = useTranslation();
  const [isLoaded, { setTrue }] = useBoolean(src ? loadedSrcSet.has(src) : false);
  const [renderSrc, setRenderSrc] = useState(src);

  if (src?.includes('base64') && !src.startsWith('data:image')) {
    return <Box data-testid="markdown-img-image-box-1">Invalid base64 image</Box>;
  }

  if (props.alt?.startsWith('OFFIACCOUNT_MEDIA')) {
    return <Box data-testid="markdown-img-image-box-2">{t('common:not_support_wechat_image')}</Box>;
  }

  return (
    <Skeleton isLoaded={isLoaded} data-testid="markdown-img-image-skeleton-el-1">
      <MyPhotoView
        borderRadius={'md'}
        src={renderSrc}
        alt={''}
        fallbackSrc={'/imgs/errImg.png'}
        fallbackStrategy={'onError'}
        loading="lazy"
        objectFit={'contain'}
        referrerPolicy="no-referrer"
        minW={'120px'}
        minH={'120px'}
        maxH={'500px'}
        my={1}
        mx={'auto'}
        onLoad={() => {
          if (src) loadedSrcSet.add(src);
          setTrue();
        }}
        onError={() => {
          if (src) loadedSrcSet.add(src);
          setRenderSrc('/imgs/errImg.png');
          setTrue();
        }}
        {...props}
        data-testid="markdown-img-image-myphotoview-el-1"
      />
    </Skeleton>
  );
};

export default MdImage;
