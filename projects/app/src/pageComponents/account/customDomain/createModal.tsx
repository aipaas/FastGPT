import {
  ModalBody,
  Box,
  Radio,
  Flex,
  Text,
  Input,
  InputGroup,
  InputRightElement,
  Tag,
  Table,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
  IconButton,
  Button,
  ModalFooter,
  Link
} from '@chakra-ui/react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useTranslation, Trans } from 'next-i18next';
import Icon from '@fastgpt/web/components/common/Icon';
import type { IconNameType } from '@fastgpt/web/components/common/Icon/type';
import { useEffect, useMemo, useState } from 'react';
import { providerMap } from '@/web/support/customDomain/const';
import type { ProviderEnum } from '@fastgpt/global/support/customDomain/type';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { generateCNAMEDomain } from '@fastgpt/global/support/customDomain/utils';
import { useCopyData } from '@fastgpt/web/hooks/useCopyData';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import {
  activeCustomDomain,
  checkCustomDomainDNSResolve,
  createCustomDomain
} from '@/web/support/customDomain/api';
import { getDocPath } from '@/web/common/system/doc';

const ProviderItem = ({
  icon,
  selected,
  onClick,
  isDisabled
}: {
  icon: IconNameType;
  selected: boolean;
  onClick: () => void;
  isDisabled: boolean;
}) => {
  return (
    <Flex
      flex="1"
      paddingInline="32px"
      paddingBlock="12px"
      alignItems="center"
      justifyContent="start"
      gap="8px"
      border="1px solid"
      borderColor={'blue.600'}
      borderRadius="sm"
      {...(selected
        ? {
            backgroundColor: 'blue.50'
          }
        : {})}
      onClick={isDisabled ? undefined : onClick}
      cursor={isDisabled ? 'not-allowed' : 'pointer'}
      data-testid="account-custom-domain-create-modal-flex-1"
    >
      <Radio isChecked={selected} data-testid="account-custom-domain-create-modal-radio-radio-1" />
      <Icon
        name={icon}
        padding={'11px'}
        h="20px"
        w="100px"
        data-testid="account-custom-domain-create-modal-icon-1"
      />
    </Flex>
  );
};

function CreateCustomDomainModal<T extends 'create' | 'refresh'>({
  onClose,
  type,
  data
}: {
  onClose: () => void;
  type: T;
  data?: T extends 'refresh'
    ? {
        domain: string;
        provider: ProviderEnum;
        cnameDomain: string;
      }
    : undefined;
}) {
  const { t } = useTranslation();
  const { feConfigs } = useSystemStore();
  const { copyData } = useCopyData();

  const [provider, setProvider] = useState<ProviderEnum>('tencent');
  const [domain, setDomain] = useState<string>('');
  const [editDomain, setEditDomain] = useState<boolean>(true);

  useEffect(() => {
    if (type === 'refresh') {
      setProvider(data?.provider || 'tencent');
      setDomain(data?.domain || '');
    }
  }, [data, type]);

  const cnameDomain = useMemo(() => {
    if (type === 'refresh') {
      return data?.cnameDomain!;
    }
    const domain = feConfigs?.customDomain?.domain?.[provider];
    if (domain) {
      return generateCNAMEDomain(domain);
    }
    return '';
  }, [data?.cnameDomain, feConfigs?.customDomain?.domain, provider, type]);

  const [DnsResolved, setDnsResolved] = useState<boolean>(false);
  const [startDnsResolve, setStartDnsResolve] = useState<boolean>(type === 'create');

  const { runAsync: checkDNSResolve } = useRequest(
    () => checkCustomDomainDNSResolve({ cnameDomain, domain }),
    {
      manual: true,
      throttleWait: 4000,
      onSuccess: (data) => {
        setDnsResolved(data.success === true);
      }
    }
  );

  const { runAsync: activeDomain } = useRequest(activeCustomDomain, {
    manual: true,
    onSuccess: () => onClose(),
    successToast: t('common:Success')
  });

  const { runAsync: createDomain, loading: loadingCreatingDomain } = useRequest(
    createCustomDomain,
    {
      manual: true,
      onSuccess: () => onClose(),
      successToast: t('common:Success')
    }
  );

  // auto trigger checkDNSResolve per 5s
  useEffect(() => {
    const intervalId = setInterval(() => {
      if (domain && !editDomain && !DnsResolved && startDnsResolve) checkDNSResolve();
    }, 5000);
    return () => clearInterval(intervalId);
  }, [DnsResolved, checkDNSResolve, cnameDomain, domain, editDomain, startDnsResolve]);

  useEffect(() => {
    if (domain && provider) {
      setDnsResolved(false);
    }
  }, [domain, provider]);

  const loading = loadingCreatingDomain;

  return (
    <MyModal
      isOpen
      onClose={onClose}
      iconSrc="common/globalLine"
      title={t('common:custom_domain')}
      minW="800px"
      data-testid="account-custom-domain-create-modal-modal-1"
    >
      <ModalBody data-testid="account-custom-domain-create-modal-modal-body-1">
        <Box
          fontWeight="500"
          color="gray.900"
          data-testid="account-custom-domain-create-modal-box-1"
        >
          {t('account:custom_domain.provider')}
        </Box>
        <Flex
          flexDirection="row"
          gap="16px"
          w="100%"
          marginTop={'10px'}
          data-testid="account-custom-domain-create-modal-flex-2"
        >
          <ProviderItem
            icon="support/account/customDomain/provider/tencent"
            selected={provider === 'tencent'}
            onClick={() => setProvider('tencent')}
            isDisabled={!editDomain || type === 'refresh'}
            data-testid="account-custom-domain-create-modal-provideritem-item-1"
          />
          <ProviderItem
            icon="support/account/customDomain/provider/aliyun"
            selected={provider === 'aliyun'}
            onClick={() => setProvider('aliyun')}
            isDisabled={!editDomain || type === 'refresh'}
            data-testid="account-custom-domain-create-modal-provideritem-item-2"
          />
          <ProviderItem
            icon="support/account/customDomain/provider/volcengine"
            selected={provider === 'volcengine'}
            onClick={() => setProvider('volcengine')}
            isDisabled={!editDomain || type === 'refresh'}
            data-testid="account-custom-domain-create-modal-provideritem-item-3"
          />
        </Flex>
        <Box
          marginTop={'16px'}
          fontSize={'sm'}
          color={'gray.600'}
          data-testid="account-custom-domain-create-modal-box-2"
        >
          <Trans
            i18nKey="account:custom_domain.registration_hint"
            values={{ provider: t(providerMap[provider]) }}
            components={{
              bold: (
                <Text
                  as="span"
                  fontWeight="bold"
                  color="gray.900"
                  data-testid="account-custom-domain-create-modal-text-1"
                />
              )
            }}
          />
        </Box>
        <Flex
          marginTop={'16px'}
          alignItems="center"
          data-testid="account-custom-domain-create-modal-flex-3"
        >
          <InputGroup data-testid="account-custom-domain-create-modal-input-group-1">
            <Input
              h="40px"
              placeholder="www.example.com"
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              isDisabled={!editDomain || type === 'refresh'}
              data-testid="account-custom-domain-create-modal-wwwexamplecom-input"
            />
            <InputRightElement
              width="auto"
              paddingRight={'8px'}
              data-testid="account-custom-domain-create-modal-inputrightelement-input-1"
            >
              {!editDomain && domain && startDnsResolve ? (
                DnsResolved ? (
                  <Tag
                    colorScheme="green"
                    size="sm"
                    data-testid="account-custom-domain-create-modal-tag-1"
                  >
                    {t('account:custom_domain.dns_resolved')}
                  </Tag>
                ) : (
                  <Tag
                    colorScheme="red"
                    size="sm"
                    data-testid="account-custom-domain-create-modal-tag-2"
                  >
                    {t('account:custom_domain.dns_resolving')}
                  </Tag>
                )
              ) : (
                <></>
              )}
            </InputRightElement>
          </InputGroup>
          <Button
            variant="whiteBase"
            marginLeft={'8px'}
            h={'40px'}
            onClick={() => {
              if (type === 'create') {
                setEditDomain(!editDomain);
              } else {
                checkDNSResolve();
                setStartDnsResolve(true);
              }
            }}
            data-testid="account-custom-domain-create-modal-btn-1"
          >
            {type === 'create'
              ? editDomain
                ? t('common:Save')
                : t('common:Edit')
              : t('common:refresh')}
          </Button>
        </Flex>

        <Flex
          padding="16px"
          borderRadius={'12px'}
          border="1px dashed"
          borderColor="#A1A1AA"
          w="full"
          marginTop="24px"
          flexDir="column"
          data-testid="account-custom-domain-create-modal-flex-4"
        >
          <Box
            fontWeight="500"
            color="gray.900"
            data-testid="account-custom-domain-create-modal-box-3"
          >
            {t('account:custom_domain.DNS_record')}
          </Box>
          <Box
            marginTop={'16px'}
            fontSize={'sm'}
            color={'gray.600'}
            data-testid="account-custom-domain-create-modal-box-4"
          >
            <Trans
              i18nKey="account:custom_domain.DNS_resolve_hint"
              values={{ domain: cnameDomain }}
              components={{
                bold: (
                  <Text
                    as="span"
                    fontWeight="bold"
                    color="gray.900"
                    data-testid="account-custom-domain-create-modal-text-2"
                  />
                )
              }}
            />
          </Box>
          <Table
            size="sm"
            marginTop={'16px'}
            w="full"
            data-testid="account-custom-domain-create-modal-table-1"
          >
            <Thead data-testid="account-custom-domain-create-modal-thead-1">
              <Tr data-testid="account-custom-domain-create-modal-tr-1">
                <Th data-testid="account-custom-domain-create-modal-th-1">
                  {t('account:custom_domain.DNS_record.type')}
                </Th>
                <Th data-testid="account-custom-domain-create-modal-th-2">TTL</Th>
                <Th data-testid="account-custom-domain-create-modal-th-3">{t('common:value')}</Th>
              </Tr>
            </Thead>
            <Tbody data-testid="account-custom-domain-create-modal-tbody-1">
              <Tr data-testid="account-custom-domain-create-modal-tr-2">
                <Td data-testid="account-custom-domain-create-modal-td-1">CNAME</Td>
                <Td data-testid="account-custom-domain-create-modal-td-2">Auto</Td>
                <Td data-testid="account-custom-domain-create-modal-td-3">
                  <Flex
                    alignItems="center"
                    gap={2}
                    justifyContent="space-between"
                    data-testid="account-custom-domain-create-modal-flex-5"
                  >
                    <Text data-testid="account-custom-domain-create-modal-text-3">
                      {cnameDomain}
                    </Text>
                    <IconButton
                      icon={
                        <Icon
                          name="copy"
                          w="14px"
                          data-testid="account-custom-domain-create-modal-copy-icon"
                        />
                      }
                      aria-label="copy"
                      size="xs"
                      variant="ghost"
                      onClick={() => copyData(cnameDomain || '')}
                      data-testid="account-custom-domain-create-modal-copy-icon-btn"
                    />
                  </Flex>
                </Td>
              </Tr>
            </Tbody>
          </Table>

          <Link
            href={
              feConfigs.openAPIDocUrl ||
              getDocPath('/docs/introduction/guide/team_permissions/customDomain')
            }
            target={'_blank'}
            mt="2"
            ml="2"
            color={'primary.500'}
            fontSize={'sm'}
            data-testid="account-custom-domain-create-modal-link-1"
          >
            <Flex alignItems={'center'} data-testid="account-custom-domain-create-modal-flex-6">
              <Icon
                w={'17px'}
                h={'17px'}
                name="book"
                mr="1"
                data-testid="account-custom-domain-create-modal-book-icon"
              />
              {t('common:read_doc')}
            </Flex>
          </Link>
        </Flex>
      </ModalBody>
      <ModalFooter data-testid="account-custom-domain-create-modal-modal-footer-1">
        <Button
          onClick={onClose}
          colorScheme="gray"
          variant="outline"
          mr={3}
          data-testid="account-custom-domain-create-modal-close-btn"
        >
          {t('common:Cancel')}
        </Button>
        <Button
          onClick={() => {
            if (type === 'create') {
              return createDomain({
                cnameDomain,
                domain,
                provider
              });
            }
            return activeDomain(domain);
          }}
          colorScheme="blue"
          isLoading={loading}
          isDisabled={!DnsResolved}
          data-testid="account-custom-domain-create-modal-btn-2"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
}

export default CreateCustomDomainModal;
