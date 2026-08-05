import React from 'react';
import { useTheme, type BoxProps } from '@chakra-ui/react';
import MyBox from '@fastgpt/web/components/common/MyBox';

const PageContainer = ({
  children,
  isLoading,
  insertProps = {},
  ...props
}: BoxProps & { isLoading?: boolean; insertProps?: BoxProps }) => {
  return (
    <MyBox
      h={'100%'}
      py={[0, '16px']}
      pr={[0, '16px']}
      {...props}
      data-testid="page-container-index-box-1"
    >
      <MyBox
        isLoading={isLoading}
        h={'100%'}
        borderColor={'borderColor.low'}
        borderWidth={'0px 1px 0px 0px'}
        overflow={'overlay'}
        bg={'myGray.25'}
        borderRadius={[0, '16px']}
        overflowX={'hidden'}
        {...insertProps}
        data-testid="page-container-index-box-2"
      >
        {children}
      </MyBox>
    </MyBox>
  );
};

export default PageContainer;
