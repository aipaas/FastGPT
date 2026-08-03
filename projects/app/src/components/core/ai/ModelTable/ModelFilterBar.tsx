import { Box, Flex } from '@chakra-ui/react';
import MySelect from '@fastgpt/web/components/common/MySelect';
import SearchInput from '@fastgpt/web/components/common/Input/SearchInput';
import type { ReactNode, Dispatch, SetStateAction } from 'react';
import type { FilterState, I18nT, ProviderOption } from './types';
import type { ModelTypeEnum } from '@fastgpt/global/core/ai/model';

export type ModelFilterBarProps = {
  t: I18nT;
  filterState: FilterState;
  setFilterState: Dispatch<SetStateAction<FilterState>>;
  providerList: ProviderOption[];
  modelTypeList: { label: string; value: ModelTypeEnum | '' }[];
  tabSlot?: ReactNode;
  actionSlot?: ReactNode;
};

const ModelFilterBar = ({
  t,
  filterState,
  setFilterState,
  providerList,
  modelTypeList,
  tabSlot,
  actionSlot
}: ModelFilterBarProps) => {
  return (
    <Flex
      alignItems={'center'}
      justifyContent={'space-between'}
      gap={3}
      data-testid="core-ai-model-table-model-filter-bar-flex-1"
    >
      {tabSlot ? (
        <Box flexShrink={0} data-testid="core-ai-model-table-model-filter-bar-box-1">
          {tabSlot}
        </Box>
      ) : (
        <Box data-testid="core-ai-model-table-model-filter-bar-box-2" />
      )}
      <Flex alignItems={'center'} gap={3} data-testid="core-ai-model-table-model-filter-bar-flex-2">
        <Box flexShrink={0} minW={'120px'} data-testid="core-ai-model-table-model-filter-bar-box-3">
          <MySelect
            w={'100%'}
            h={'36px'}
            bg={'white'}
            value={filterState.provider}
            onChange={(provider) => setFilterState((state) => ({ ...state, provider }))}
            list={providerList}
            data-testid="core-ai-model-table-model-filter-bar-select-1"
          />
        </Box>
        <Box minW={0} maxW={'350px'} data-testid="core-ai-model-table-model-filter-bar-box-4">
          <SearchInput
            h={'36px'}
            bg={'white'}
            value={filterState.search}
            onChange={(e) => setFilterState((state) => ({ ...state, search: e.target.value }))}
            placeholder={t('common:model.search_name_placeholder')}
            data-testid="core-ai-model-table-model-filter-bar-search-1"
          />
        </Box>
        {actionSlot}
      </Flex>
    </Flex>
  );
};

export default ModelFilterBar;
