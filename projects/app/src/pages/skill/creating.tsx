'use client';
import React from 'react';
import { Box, Flex } from '@chakra-ui/react';
import { serviceSideProps } from '@/web/common/i18n/utils';
import { DashboardNavbar, SIDEBAR_COLLAPSED_WIDTH } from '@/pageComponents/dashboard/Container';
import CreatingPage from '@/pageComponents/dashboard/skill/creating';

const SkillCreating = () => {
  const [isCollapsed, setIsCollapsed] = React.useState(true);

  return (
    <>
      <DashboardNavbar
        isCollapsed={isCollapsed}
        setIsCollapsed={setIsCollapsed}
        hideCollapseButton
      />
      <Box
        h={'100%'}
        pl={isCollapsed ? SIDEBAR_COLLAPSED_WIDTH : 0}
        position={'relative'}
        bgGradient="linear(180deg, #F2F8FF 0%, #F7F9FC 12%)"
        transition="padding-left 0.2s ease"
      >
        <Flex h={'100%'} flexDirection={'column'} px={'16px'} pb={'12px'}>
          <CreatingPage />
        </Flex>
      </Box>
    </>
  );
};

export default SkillCreating;

export async function getServerSideProps(content: any) {
  return {
    props: {
      ...(await serviceSideProps(content, ['app', 'common', 'skill', 'user']))
    }
  };
}
