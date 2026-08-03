import AccountContainer from '@/pageComponents/account/AccountContainer';
import { serviceSideProps } from '@/web/common/i18n/utils';
import { deleteCustomDomain, listCustomDomain } from '@/web/support/customDomain/api';
import {
  Box,
  Button,
  Flex,
  Table,
  TableContainer,
  Tbody,
  Td,
  Thead,
  Tr,
  useDisclosure
} from '@chakra-ui/react';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useTranslation } from 'next-i18next';
import dynamic from 'next/dynamic';
import { providerMap, customDomainStatusMap } from '@/web/support/customDomain/const';
import { useConfirm } from '@fastgpt/web/hooks/useConfirm';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import MyLoading from '@fastgpt/web/components/common/MyLoading';
import type { CustomDomainType } from '@fastgpt/global/support/customDomain/type';
import { useState, useMemo } from 'react';
import { useUserStore } from '@/web/support/user/useUserStore';
import { StandardSubLevelEnum } from '@fastgpt/global/support/wallet/sub/constants';
import { useRouter } from 'next/router';
import Tag from '@fastgpt/web/components/common/Tag';

const CreateCustomDomainModal = dynamic(
  () => import('@/pageComponents/account/customDomain/createModal')
);

/** unimplemented */
// const DomainVerifyModal = dynamic(
//   () => import('@/pageComponents/account/customDomain/domainVerifyModal')
// );

const CustomDomain = () => {
  const { t } = useTranslation();
  const router = useRouter();
  const { teamPlanStatus } = useUserStore();

  const {
    data: customDomainList,
    refreshAsync: refreshCustomDomainList,
    loading: loadingCustomDomainList
  } = useRequest(listCustomDomain, {
    manual: false
  });
  const {
    isOpen: isOpenCreateModal,
    onOpen: onOpenCreateModal,
    onClose: onCloseCreateModal
  } = useDisclosure();

  // const {
  //   isOpen: isOpenDomainVerify,
  //   onOpen: onOpenDomainVerify,
  //   onClose: onCloseDomainVerify
  // } = useDisclosure();

  const { runAsync: onDelete, loading: loadingDelete } = useRequest(deleteCustomDomain, {
    manual: true,
    successToast: t('common:Success'),
    onSuccess: () => refreshCustomDomainList()
  });

  const { ConfirmModal, openConfirm } = useConfirm({
    content: t('account:custom_domain.delete_confirm'),
    type: 'delete'
  });

  const [editDomain, setEditDomain] = useState<CustomDomainType | undefined>(undefined);

  // 检查用户是否支持使用自定义域名
  const isSupportCustomDomain = useMemo(() => {
    const plan = teamPlanStatus?.standard;
    if (!plan) return false;

    return !!(plan.customDomain && plan.customDomain > 0);
  }, [teamPlanStatus?.standard]);

  return (
    <>
      <AccountContainer data-testid="account-custom-domain-index-accountcontainer-container-1">
        <Flex
          flexDirection="column"
          h="100%"
          padding="24px"
          data-testid="account-custom-domain-index-flex-1"
        >
          <TableContainer
            flex="1"
            display="flex"
            flexDirection="column"
            data-testid="account-custom-domain-index-table-container-1"
          >
            {loadingCustomDomainList ? (
              <MyLoading data-testid="account-custom-domain-index-myloading-el-1" />
            ) : null}
            <Flex
              justifyContent="space-between"
              alignItems="center"
              w="100%"
              data-testid="account-custom-domain-index-flex-2"
            >
              <Box fontSize="20px" fontWeight="500" data-testid="account-custom-domain-index-box-1">
                {t('common:custom_domain')}
                {customDomainList?.length ? (
                  `: (${customDomainList.length}/${teamPlanStatus?.standard?.customDomain})`
                ) : (
                  <></>
                )}
              </Box>

              <Button
                variant="whitePrimaryOutline"
                onClick={onOpenCreateModal}
                isDisabled={!isSupportCustomDomain}
                data-testid="account-custom-domain-index-open-create-modal-btn"
              >
                {t('common:Add')}
              </Button>
            </Flex>

            <Table marginTop="12px" data-testid="account-custom-domain-index-table-1">
              <Thead data-testid="account-custom-domain-index-thead-1">
                <Tr data-testid="account-custom-domain-index-tr-1">
                  <Td data-testid="account-custom-domain-index-td-1">
                    {t('account:custom_domain.domain')}
                  </Td>
                  <Td data-testid="account-custom-domain-index-td-2">CNAME</Td>
                  <Td data-testid="account-custom-domain-index-td-3">
                    {t('account:custom_domain.provider')}
                  </Td>
                  <Td data-testid="account-custom-domain-index-td-4">{t('common:Status')}</Td>
                  <Td data-testid="account-custom-domain-index-td-5">{t('common:Action')}</Td>
                </Tr>
              </Thead>
              <Tbody data-testid="account-custom-domain-index-tbody-1">
                {customDomainList?.length ? (
                  customDomainList.map((customDomain) => (
                    <Tr key={customDomain.domain} data-testid="account-custom-domain-index-tr-2">
                      <Td data-testid="account-custom-domain-index-td-6">{customDomain.domain}</Td>
                      <Td data-testid="account-custom-domain-index-td-7">
                        {customDomain.cnameDomain}
                      </Td>
                      <Td data-testid="account-custom-domain-index-td-8">
                        {t(providerMap[customDomain.provider])}
                      </Td>
                      <Td data-testid="account-custom-domain-index-td-9">
                        {customDomain.status === 'active' ? (
                          <Tag colorSchema="green" data-testid="account-custom-domain-index-tag-1">
                            {t(customDomainStatusMap[customDomain.status])}
                          </Tag>
                        ) : (
                          <Tag colorSchema="red" data-testid="account-custom-domain-index-tag-2">
                            {t(customDomainStatusMap[customDomain.status])}
                          </Tag>
                        )}
                      </Td>
                      <Td data-testid="account-custom-domain-index-td-10">
                        <Flex gap="2" data-testid="account-custom-domain-index-flex-3">
                          <Button
                            variant="whiteDanger"
                            onClick={() => {
                              return openConfirm({
                                onConfirm: () => onDelete(customDomain.domain)
                              })();
                            }}
                            data-testid="account-custom-domain-index-btn-1"
                          >
                            {t('common:Delete')}
                          </Button>
                          {customDomain.status === 'inactive' ? (
                            <Button
                              variant="whitePrimary"
                              onClick={() => {
                                setEditDomain(customDomain);
                                onOpenCreateModal();
                              }}
                              data-testid="account-custom-domain-index-btn-2"
                            >
                              {t('common:Edit')}
                            </Button>
                          ) : (
                            <></>
                            // <Button
                            //   variant="whitePrimary"
                            //   onClick={() => {
                            //     setEditDomain(customDomain);
                            //     onOpenDomainVerify();
                            //   }}
                            // >
                            //   {t('account:custom_domain.domain_verify')}
                            // </Button>
                          )}
                        </Flex>
                      </Td>
                    </Tr>
                  ))
                ) : (
                  <Tr h="100%" data-testid="account-custom-domain-index-tr-3">
                    <Td
                      colSpan={5}
                      textAlign="center"
                      h="100%"
                      data-testid="account-custom-domain-index-td-11"
                    >
                      <Flex
                        h="100%"
                        alignItems="center"
                        justifyContent="center"
                        minH="400px"
                        flexDirection="column"
                        gap={4}
                        data-testid="account-custom-domain-index-flex-4"
                      >
                        <EmptyTip
                          text={
                            !isSupportCustomDomain && (
                              <Flex
                                flexDir="column"
                                alignItems="center"
                                data-testid="account-custom-domain-index-flex-5"
                              >
                                <Box data-testid="account-custom-domain-index-box-2">
                                  {t('account:upgrade_to_use_custom_domain')}
                                </Box>
                                <Button
                                  mt="4"
                                  variant="primary"
                                  onClick={() => router.push('/price')}
                                  size="md"
                                  data-testid="account-custom-domain-index-btn-4"
                                >
                                  {t('account:upgrade_plan')}
                                </Button>
                              </Flex>
                            )
                          }
                        />
                      </Flex>
                    </Td>
                  </Tr>
                )}
              </Tbody>
            </Table>
          </TableContainer>
        </Flex>
      </AccountContainer>
      <ConfirmModal data-testid="account-custom-domain-index-confirm-modal-1" />
      {isOpenCreateModal && (
        <CreateCustomDomainModal
          onClose={() => {
            onCloseCreateModal();
            refreshCustomDomainList();
            setEditDomain(undefined);
          }}
          type={editDomain ? 'refresh' : 'create'}
          data={editDomain!}
          data-testid="account-custom-domain-index-createcustomdomainmodal-modal"
        />
      )}
      {/*{isOpenDomainVerify && editDomain?.domain && (
        <DomainVerifyModal
          domain={editDomain?.domain}
          onClose={() => {
            onCloseDomainVerify();
            setEditDomain(undefined);
          }}
         data-testid="account-custom-domain-index-domainverifymodal-modal-1"/>
      )}*/}
    </>
  );
};

export default CustomDomain;

export async function getServerSideProps(content: any) {
  return {
    props: {
      ...(await serviceSideProps(content, ['account']))
    }
  };
}
