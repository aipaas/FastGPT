import { Flex } from '@chakra-ui/react';
import React from 'react';
import Header from './Header';
import Edit from './Edit';

const HTTPTools = () => {
  return (
    <Flex
      h={'100%'}
      flexDirection={'column'}
      px={[3, 4]}
      py={3}
      data-testid="app-detail-edit-httptools-index-flex-1"
    >
      <Header data-testid="app-detail-edit-httptools-index-header-1" />
      <Edit data-testid="app-detail-edit-httptools-index-edit-el-1" />
    </Flex>
  );
};

export default React.memo(HTTPTools);
