import { Box, type BoxProps, Flex } from '@chakra-ui/react';
import type {
  ParentIdType,
  ParentTreePathItemType
} from '@fastgpt/global/common/parentFolder/type';
import React, { useMemo } from 'react';
import { useTranslation } from 'next-i18next';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyMenu from '@fastgpt/web/components/common/MyMenu';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';

const FolderPath = (props: {
  paths: ParentTreePathItemType[];
  rootName?: string;
  FirstPathDom?: React.ReactNode;
  onClick: (parentId: ParentIdType) => void;
  fontSize?: string;
  hoverStyle?: BoxProps;
  forbidLastClick?: boolean;
  isSxfDesign?: boolean;
  showReturnIcon?: boolean;
}) => {
  const { t } = useTranslation();
  const {
    paths,
    rootName = t('common:root_folder'),
    FirstPathDom,
    onClick,
    fontSize,
    hoverStyle,
    forbidLastClick = false,
    isSxfDesign = false,
    showReturnIcon = false
  } = props;

  const concatPaths = useMemo(
    () => [
      {
        parentId: '',
        parentName: rootName
      },
      ...paths
    ],
    [rootName, paths]
  );

  const displayPaths = useMemo(() => {
    if (concatPaths.length <= 3) {
      return concatPaths;
    } else {
      return [
        concatPaths[0],
        null,
        concatPaths[concatPaths.length - 2],
        concatPaths[concatPaths.length - 1]
      ];
    }
  }, [concatPaths]);

  const renderPathItem = (item: (typeof concatPaths)[0] | null, index: number) => {
    if (item === null) {
      const middlePaths = concatPaths.slice(1, -2);

      return (
        <Flex alignItems={'center'} key={index} data-testid="common-folder-path-flex-1">
          <MyMenu
            Button={
              <Box
                fontSize={['sm', fontSize || 'sm']}
                py={0.5}
                px={1}
                color={'myGray.600'}
                borderRadius={'sm'}
                cursor="pointer"
                display={'flex'}
                alignItems={'center'}
                _hover={{
                  bg: 'myGray.200'
                }}
                data-testid="common-folder-path-box-1"
              >
                <MyIcon
                  name={'common/ellipsis'}
                  color={'myGray.500'}
                  width={'12px'}
                  data-testid="common-folder-path-icon-1"
                />
              </Box>
            }
            trigger={'hover'}
            size={'xs'}
            menuList={[
              {
                children: middlePaths.map((pathItem) => ({
                  label: (
                    <Box
                      overflow={'hidden'}
                      textOverflow={'ellipsis'}
                      whiteSpace={'nowrap'}
                      data-testid="common-folder-path-box-2"
                    >
                      {pathItem.parentName}
                    </Box>
                  ),
                  icon: 'file/fill/folder',
                  onClick: () => onClick(pathItem.parentId)
                }))
              }
            ]}
          />
          <MyIcon
            name={'common/line'}
            color={'myGray.500'}
            mx={1}
            width={'5px'}
            data-testid="common-folder-path-icon-2"
          />
        </Flex>
      );
    }

    const isLast = index === displayPaths.length - 1;
    const clickStyles = {
      cursor: 'pointer',
      _hover: {
        bg: 'myGray.100',
        ...hoverStyle
      },
      onClick: () => {
        onClick(item.parentId);
      }
    };

    const shouldTruncate = !isLast && item.parentName.length > 10;
    const displayName = shouldTruncate ? `${item.parentName.slice(0, 10)}...` : item.parentName;

    const pathBox = (
      <Box
        fontSize={['xs', fontSize || 'sm']}
        py={0.5}
        px={1.5}
        borderRadius={'sm'}
        className={'textEllipsis'}
        {...(isSxfDesign
          ? {
              color: 'myGray.500',
              ...(!isLast && clickStyles)
            }
          : isLast && concatPaths.length > 1
            ? {
                color: 'myGray.700',
                fontWeight: 'bold'
              }
            : {
                fontWeight: '500',
                color: 'myWhite.900',
                ...clickStyles
              })}
        {...(isLast && !forbidLastClick && clickStyles)}
        data-testid="common-folder-path-box-3"
      >
        {index === 0 && showReturnIcon ? (
          <Flex alignItems={'center'} gap={'4px'} data-testid="common-folder-path-flex-2">
            <MyIcon
              name={'common/backLight'}
              w={'14px'}
              flexShrink={0}
              data-testid="common-folder-path-icon-3"
            />
            <Box data-testid="common-folder-path-box-4">{displayName}</Box>
          </Flex>
        ) : (
          displayName
        )}
      </Box>
    );

    return (
      <Flex
        key={item.parentId || index}
        alignItems={'center'}
        {...(isLast ? { flex: 1, minW: 0, overflow: 'hidden' } : { flexShrink: 0 })}
        data-testid="common-folder-path-flex-3"
      >
        {shouldTruncate ? (
          <MyTooltip label={item.parentName} data-testid="common-folder-path-tooltip-1">
            {pathBox}
          </MyTooltip>
        ) : (
          pathBox
        )}
        {!isLast && (
          <MyIcon
            name={'common/line'}
            color={'myGray.500'}
            mx={1}
            width={'5px'}
            data-testid="common-folder-path-icon-4"
          />
        )}
      </Flex>
    );
  };

  return paths.length === 0 && !!FirstPathDom ? (
    <>{FirstPathDom}</>
  ) : (
    <Flex flex={1} minW={0} overflow={'hidden'} data-testid="common-folder-path-flex-4">
      {displayPaths.map((item, index) => renderPathItem(item, index))}
    </Flex>
  );
};

export default React.memo(FolderPath);
