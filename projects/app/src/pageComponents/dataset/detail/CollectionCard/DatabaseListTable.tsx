import React, { useCallback } from 'react';
import {
  Box,
  Flex,
  HStack,
  TableContainer,
  Table,
  Thead,
  Tr,
  Th,
  Td,
  Tbody,
  MenuButton,
  Switch,
  Text
} from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyMenu from '@fastgpt/web/components/common/MyMenu';
import { formatTime2YMDHM } from '@fastgpt/global/common/string/time';
import MyTag from '@fastgpt/web/components/common/Tag/index';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import dynamic from 'next/dynamic';
import { useContextSelector } from 'use-context-selector';
import { CollectionPageContext } from './Context';
import StatusFilter from '../RefinedCollectionCard/StatusFilter';

const EmptyCollectionTip = dynamic(() => import('./EmptyCollectionTip'));

interface DatabaseListTableProps {
  formatCollections: any[];
  total: number;
  onUpdateCollection: (params: { id: string; forbid: boolean }) => void;
  onTrainingStatesClick: (collectionId: string) => void;
  onDataConfigClick: (databaseName: string, activeStep: number) => void;
  onRemoveClick: (collectionId: string) => void;
}

const DatabaseListTable: React.FC<DatabaseListTableProps> = ({
  formatCollections,
  total,
  onUpdateCollection,
  onTrainingStatesClick,
  onDataConfigClick,
  onRemoveClick
}) => {
  const { t } = useTranslation();

  const { sortBy, setSortBy, sortOrder, setSortOrder, statusFilter, setStatusFilter } =
    useContextSelector(CollectionPageContext, (v) => v);

  const handleSort = useCallback(
    (field: 'name' | 'updateTime' | 'createTime') => {
      setSortBy((prev) => {
        if (prev === field) {
          setSortOrder((prevOrder) => (prevOrder === 'asc' ? 'desc' : 'asc'));
          return field;
        }
        setSortOrder('asc');
        return field;
      });
    },
    [setSortBy, setSortOrder]
  );

  const renderSortIcon = useCallback(
    (field: 'name' | 'updateTime' | 'createTime') => {
      if (sortBy !== field) {
        return (
          <MyIcon
            name={'common/table/sort'}
            w={'12px'}
            cursor={'pointer'}
            _hover={{ color: 'primary.600' }}
            data-testid="dataset-detail-collection-card-database-list-table-icon-1"
          />
        );
      }
      return (
        <MyIcon
          name={sortOrder === 'asc' ? 'common/table/asc' : 'common/table/desc'}
          w={'12px'}
          cursor={'pointer'}
          data-testid="dataset-detail-collection-card-database-list-table-icon-2"
        />
      );
    },
    [sortBy, sortOrder]
  );

  return (
    <TableContainer
      mt={3}
      overflowY={'auto'}
      overflowX={'auto'}
      fontSize={'sm'}
      flex={'1 0 0'}
      h={0}
      data-testid="dataset-detail-collection-card-database-list-table-table-con"
    >
      <Table
        variant={'simple'}
        draggable={false}
        sx={{ tableLayout: 'fixed', width: '100%', minW: '900px' }}
        data-testid="dataset-detail-collection-card-database-list-table-table-1"
      >
        <Thead
          draggable={false}
          data-testid="dataset-detail-collection-card-database-list-table-thead-1"
        >
          <Tr data-testid="dataset-detail-collection-card-database-list-table-tr-1">
            <Th
              py={4}
              w="22%"
              maxW="250px"
              data-testid="dataset-detail-collection-card-database-list-table-th-1"
            >
              <HStack
                spacing={1}
                cursor={'pointer'}
                onClick={() => handleSort('name')}
                data-testid="dataset-detail-collection-card-database-list-table-hstack-1"
              >
                <Box data-testid="dataset-detail-collection-card-database-list-table-box-1">
                  {t('common:Name')}
                </Box>
                {renderSortIcon('name')}
              </HStack>
            </Th>
            <Th
              py={4}
              w="24%"
              maxW="400px"
              data-testid="dataset-detail-collection-card-database-list-table-th-2"
            >
              {t('dataset:description')}
            </Th>
            <Th
              py={4}
              w="100px"
              data-testid="dataset-detail-collection-card-database-list-table-th-3"
            >
              <HStack
                spacing={1}
                data-testid="dataset-detail-collection-card-database-list-table-hstack-2"
              >
                <Box data-testid="dataset-detail-collection-card-database-list-table-box-2">
                  {t('common:Status')}
                </Box>
                <StatusFilter
                  value={statusFilter}
                  onChange={setStatusFilter}
                  data-testid="dataset-detail-collection-card-database-list-table-statusfil"
                />
              </HStack>
            </Th>
            <Th
              py={4}
              w="150px"
              data-testid="dataset-detail-collection-card-database-list-table-th-4"
            >
              <HStack
                spacing={1}
                cursor={'pointer'}
                onClick={() => handleSort('createTime')}
                data-testid="dataset-detail-collection-card-database-list-table-hstack-3"
              >
                <Box data-testid="dataset-detail-collection-card-database-list-table-box-3">
                  {t('common:create_time')}
                </Box>
                {renderSortIcon('createTime')}
              </HStack>
            </Th>
            <Th
              py={4}
              w="150px"
              data-testid="dataset-detail-collection-card-database-list-table-th-5"
            >
              <HStack
                spacing={1}
                cursor={'pointer'}
                onClick={() => handleSort('updateTime')}
                data-testid="dataset-detail-collection-card-database-list-table-hstack-4"
              >
                <Box data-testid="dataset-detail-collection-card-database-list-table-box-4">
                  {t('common:update_time')}
                </Box>
                {renderSortIcon('updateTime')}
              </HStack>
            </Th>
            <Th
              py={4}
              w="100px"
              data-testid="dataset-detail-collection-card-database-list-table-th-6"
            >
              {t('dataset:Enable')}
            </Th>
            <Th
              py={4}
              w="100px"
              data-testid="dataset-detail-collection-card-database-list-table-th-7"
            />
          </Tr>
        </Thead>
        <Tbody data-testid="dataset-detail-collection-card-database-list-table-tbody-1">
          <Tr h={'5px'} data-testid="dataset-detail-collection-card-database-list-table-tr-2" />
          {formatCollections.map((collection) => (
            <Tr
              key={collection._id}
              _hover={{ bg: 'myGray.50' }}
              cursor={'pointer'}
              data-testid="dataset-detail-collection-card-database-list-table-tr-3"
            >
              <Td
                py={2}
                w="22%"
                maxW="250px"
                data-testid="dataset-detail-collection-card-database-list-table-td-1"
              >
                <MyTooltip
                  label={collection.name}
                  shouldWrapChildren={false}
                  data-testid="dataset-detail-collection-card-database-list-table-tooltip-1"
                >
                  <Box
                    fontSize={'xs'}
                    color={'myWhite.1000'}
                    className="textEllipsis"
                    data-testid="dataset-detail-collection-card-database-list-table-box-5"
                  >
                    {collection.name}
                  </Box>
                </MyTooltip>
              </Td>
              <Td
                py={2}
                w="24%"
                maxW="400px"
                data-testid="dataset-detail-collection-card-database-list-table-td-2"
              >
                <MyTooltip
                  label={collection.tableSchema?.description}
                  shouldWrapChildren={false}
                  data-testid="dataset-detail-collection-card-database-list-table-tooltip-2"
                >
                  <Text
                    fontSize={'xs'}
                    color={'myWhite.1000'}
                    className={'textEllipsis'}
                    data-testid="dataset-detail-collection-card-database-list-table-text-1"
                  >
                    {collection.tableSchema?.description}
                  </Text>
                </MyTooltip>
              </Td>
              <Td
                py={2}
                w="100px"
                data-testid="dataset-detail-collection-card-database-list-table-td-3"
              >
                {collection.statusKey === 'error' ? (
                  <MyTooltip
                    label={t('common:Click_to_expand')}
                    data-testid="dataset-detail-collection-card-database-list-table-tooltip-3"
                  >
                    <MyTag
                      colorSchema={collection.colorSchema as any}
                      type={'fill'}
                      h={'28px'}
                      onClick={(e) => {
                        e.stopPropagation();
                        onTrainingStatesClick(collection._id);
                      }}
                      data-testid="dataset-detail-collection-card-database-list-table-tag-1"
                    >
                      <Flex
                        fontWeight={'medium'}
                        alignItems={'center'}
                        gap={1}
                        data-testid="dataset-detail-collection-card-database-list-table-flex-1"
                      >
                        {t(collection.statusText as any)}
                        <MyIcon
                          name={'common/maximize'}
                          w={'11px'}
                          data-testid="dataset-detail-collection-card-database-list-table-icon-3"
                        />
                      </Flex>
                    </MyTag>
                  </MyTooltip>
                ) : (
                  <MyTag
                    colorSchema={collection.colorSchema as any}
                    type={'fill'}
                    h={'28px'}
                    data-testid="dataset-detail-collection-card-database-list-table-tag-2"
                  >
                    <Flex
                      fontWeight={'medium'}
                      alignItems={'center'}
                      gap={1}
                      data-testid="dataset-detail-collection-card-database-list-table-flex-2"
                    >
                      {t(collection.statusText as any)}
                    </Flex>
                  </MyTag>
                )}
              </Td>
              <Td
                fontSize={'xs'}
                py={2}
                color={'myWhite.1000'}
                w="150px"
                data-testid="dataset-detail-collection-card-database-list-table-td-4"
              >
                {formatTime2YMDHM(collection.createTime)}
              </Td>
              <Td
                fontSize={'xs'}
                py={2}
                color={'myWhite.1000'}
                w="150px"
                data-testid="dataset-detail-collection-card-database-list-table-td-5"
              >
                {formatTime2YMDHM(collection.updateTime)}
              </Td>
              <Td
                py={2}
                onClick={(e) => e.stopPropagation()}
                w="100px"
                data-testid="dataset-detail-collection-card-database-list-table-td-6"
              >
                <Switch
                  isChecked={!collection.forbid}
                  size={'sm'}
                  disabled={collection.statusKey === 'notExist'}
                  onChange={(e) =>
                    onUpdateCollection({
                      id: collection._id,
                      forbid: !e.target.checked
                    })
                  }
                  data-testid="dataset-detail-collection-card-database-list-table-switch-1"
                />
              </Td>
              <Td
                py={2}
                onClick={(e) => e.stopPropagation()}
                w="100px"
                data-testid="dataset-detail-collection-card-database-list-table-td-7"
              >
                {collection.permission.hasWritePer && (
                  <MyMenu
                    width={100}
                    offset={[-70, 5]}
                    Button={
                      <MenuButton
                        w={'1.5rem'}
                        h={'1.5rem'}
                        borderRadius={'md'}
                        _hover={{
                          color: 'primary.500',
                          '& .icon': {
                            bg: 'myGray.200'
                          }
                        }}
                        data-testid="dataset-detail-collection-card-database-list-table-menu-btn-"
                      >
                        <MyIcon
                          className="icon"
                          name={'more'}
                          h={'1rem'}
                          w={'1rem'}
                          px={1}
                          py={1}
                          borderRadius={'md'}
                          cursor={'pointer'}
                          data-testid="dataset-detail-collection-card-database-list-table-icon-4"
                        />
                      </MenuButton>
                    }
                    menuList={[
                      ...(collection.statusKey === 'ready'
                        ? [
                            {
                              children: [
                                {
                                  icon: 'common/setting',
                                  label: t('dataset:data_config'),
                                  onClick: () => {
                                    onDataConfigClick(collection.name, 1);
                                  }
                                }
                              ]
                            }
                          ]
                        : []),
                      {
                        children: [
                          {
                            icon: 'delete',
                            label: t('dataset:remove'),
                            type: 'danger',
                            onClick: () => {
                              onRemoveClick(collection._id);
                            }
                          }
                        ]
                      }
                    ]}
                  />
                )}
              </Td>
            </Tr>
          ))}
        </Tbody>
      </Table>

      {total === 0 && (
        <EmptyCollectionTip data-testid="dataset-detail-collection-card-database-list-table-emptycoll" />
      )}
    </TableContainer>
  );
};

export default React.memo(DatabaseListTable);
