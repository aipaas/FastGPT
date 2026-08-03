import { Box, Flex } from '@chakra-ui/react';
import React from 'react';
import CollaboratorContextProvider, {
  type MemberManagerInputPropsType
} from '@/components/support/permission/MemberManager/context';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useTranslation } from 'next-i18next';

function MemberManager({ managePer }: { managePer: MemberManagerInputPropsType }) {
  const { t } = useTranslation();
  return (
    <Box data-testid="dataset-member-manager-box-1">
      <CollaboratorContextProvider
        {...managePer}
        data-testid="dataset-member-manager-collaboratorcontextprovider-col-1"
      >
        {({ MemberListCard, onOpenManageModal }) => {
          return (
            <>
              <Flex
                alignItems="center"
                flexDirection="row"
                justifyContent="space-between"
                w="full"
                data-testid="dataset-member-manager-flex-1"
              >
                <Box
                  color={'myGray.900'}
                  fontSize={'mini'}
                  fontWeight={'bold'}
                  data-testid="dataset-member-manager-box-2"
                >
                  {t('common:permission.Collaborator')}
                </Box>
                <Flex gap={2} data-testid="dataset-member-manager-flex-2">
                  <Box data-testid="dataset-member-manager-box-3">
                    <MyIcon
                      onClick={onOpenManageModal}
                      name="common/setting"
                      w={'1rem'}
                      h={'1rem'}
                      color={'myGray.600'}
                      cursor={'pointer'}
                      _hover={{ color: 'primary.500' }}
                      data-testid="dataset-member-manager-commonsetting-icon"
                    />
                  </Box>
                </Flex>
              </Flex>
              <MemberListCard
                mt={2}
                p={1.5}
                bg="myGray.100"
                borderRadius="md"
                data-testid="dataset-member-manager-memberlistcard-list-1"
              />
            </>
          );
        }}
      </CollaboratorContextProvider>
    </Box>
  );
}

export default MemberManager;
