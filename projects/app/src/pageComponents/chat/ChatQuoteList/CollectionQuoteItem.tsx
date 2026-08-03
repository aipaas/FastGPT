import Markdown from '@/components/Markdown';
import { Box, Flex } from '@chakra-ui/react';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import { type Dispatch, type MutableRefObject, type SetStateAction, useState } from 'react';
import { useTranslation } from 'next-i18next';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useCopyData } from '@fastgpt/web/hooks/useCopyData';
import InputDataModal from '@/pageComponents/dataset/detail/InputDataModal';

const CollectionQuoteItem = ({
  quoteRefs,
  quoteIndex,
  setQuoteIndex,
  refreshList,
  canEdit,

  updated,
  isCurrentSelected,
  q,
  a,
  dataId,
  collectionId
}: {
  quoteRefs: MutableRefObject<Map<string, HTMLDivElement | null>>;
  quoteIndex: number;
  setQuoteIndex: Dispatch<SetStateAction<number>>;
  refreshList: () => void;
  canEdit: boolean;

  updated?: boolean;
  isCurrentSelected: boolean;
  q: string;
  a?: string;
  dataId: string;
  collectionId: string;
}) => {
  const { t } = useTranslation();
  const { copyData } = useCopyData();
  const hasBeenSearched = quoteIndex !== undefined && quoteIndex > -1;
  const [editInputData, setEditInputData] = useState<{ dataId: string; collectionId: string }>();

  return (
    <>
      <Box
        ref={(el: HTMLDivElement | null) => {
          quoteRefs.current.set(dataId, el);
        }}
        p={2}
        py={2}
        cursor={hasBeenSearched ? 'pointer' : 'default'}
        bg={isCurrentSelected ? '#FFF9E7' : hasBeenSearched ? '#FFFCF2' : ''}
        position={'relative'}
        overflow={'hidden'}
        border={'1px solid '}
        borderColor={isCurrentSelected ? 'yellow.200' : 'transparent'}
        wordBreak={'break-all'}
        fontSize={'sm'}
        _hover={
          hasBeenSearched
            ? {
                '& .hover-data': { visibility: 'visible' }
              }
            : {
                bg: 'linear-gradient(180deg,  #FBFBFC 7.61%, #F0F1F6 100%)',
                borderTopColor: 'myGray.50',
                '& .hover-data': { visibility: 'visible' }
              }
        }
        onClick={(e) => {
          e.stopPropagation();

          if (hasBeenSearched) {
            setQuoteIndex(quoteIndex);
          }
        }}
        data-testid="chat-chat-quote-list-collection-quote-item-box-1"
      >
        {updated && (
          <Flex mt={2} data-testid="chat-chat-quote-list-collection-quote-item-flex-1">
            <Box
              bg={'green.50'}
              border={'1px solid'}
              borderRadius={'xs'}
              borderColor={'green.100'}
              px={1}
              color={'green.600'}
              data-testid="chat-chat-quote-list-collection-quote-item-box-2"
            >
              {t('common:core.dataset.data.Updated')}
            </Box>
            <Box
              flex={1}
              borderBottom={'1px dashed'}
              borderColor={'green.200'}
              data-testid="chat-chat-quote-list-collection-quote-item-box-3"
            />
          </Flex>
        )}
        <Markdown source={q} data-testid="chat-chat-quote-list-collection-quote-item-markdown-1" />
        {!!a && (
          <Box data-testid="chat-chat-quote-list-collection-quote-item-box-4">
            <Markdown
              source={a}
              data-testid="chat-chat-quote-list-collection-quote-item-markdown-2"
            />
          </Box>
        )}
        <Flex
          className="hover-data"
          position={'absolute'}
          bottom={2}
          right={5}
          gap={1.5}
          visibility={'hidden'}
          data-testid="chat-chat-quote-list-collection-quote-item-flex-2"
        >
          <MyTooltip
            label={t('common:core.dataset.Quote Length')}
            data-testid="chat-chat-quote-list-collection-quote-item-tooltip-1"
          >
            <Flex
              alignItems={'center'}
              fontSize={'10px'}
              border={'1px solid'}
              borderColor={'myGray.200'}
              bg={'white'}
              rounded={'sm'}
              px={2}
              py={1}
              boxShadow={
                '0px 1px 2px 0px rgba(19, 51, 107, 0.05), 0px 0px 1px 0px rgba(19, 51, 107, 0.08)'
              }
              data-testid="chat-chat-quote-list-collection-quote-item-flex-3"
            >
              <MyIcon
                name="common/text/t"
                w={'14px'}
                mr={1}
                color={'myGray.500'}
                data-testid="chat-chat-quote-list-collection-quote-item-commontextt-icon"
              />
              {q.length + (a?.length || 0)}
            </Flex>
          </MyTooltip>
          {canEdit && (
            <MyTooltip
              label={t('common:core.dataset.data.Edit')}
              data-testid="chat-chat-quote-list-collection-quote-item-tooltip-2"
            >
              <Flex
                alignItems={'center'}
                fontSize={'10px'}
                border={'1px solid'}
                borderColor={'myGray.200'}
                bg={'white'}
                rounded={'sm'}
                px={1}
                py={1}
                boxShadow={
                  '0px 1px 2px 0px rgba(19, 51, 107, 0.05), 0px 0px 1px 0px rgba(19, 51, 107, 0.08)'
                }
                cursor={'pointer'}
                onClick={() =>
                  setEditInputData({
                    dataId,
                    collectionId
                  })
                }
                data-testid="chat-chat-quote-list-collection-quote-item-flex-4"
              >
                <MyIcon
                  name="common/edit"
                  w={'14px'}
                  color={'myGray.500'}
                  data-testid="chat-chat-quote-list-collection-quote-item-commonedit-icon"
                />
              </Flex>
            </MyTooltip>
          )}
          <MyTooltip
            label={t('common:Copy')}
            data-testid="chat-chat-quote-list-collection-quote-item-tooltip-3"
          >
            <Flex
              alignItems={'center'}
              fontSize={'10px'}
              border={'1px solid'}
              borderColor={'myGray.200'}
              bg={'white'}
              rounded={'sm'}
              px={1}
              py={1}
              boxShadow={
                '0px 1px 2px 0px rgba(19, 51, 107, 0.05), 0px 0px 1px 0px rgba(19, 51, 107, 0.08)'
              }
              cursor={'pointer'}
              onClick={() => copyData(`${q}${a ? '\n' + a : ''}`)}
              data-testid="chat-chat-quote-list-collection-quote-item-flex-5"
            >
              <MyIcon
                name="copy"
                w={'14px'}
                color={'myGray.500'}
                data-testid="chat-chat-quote-list-collection-quote-item-copy-icon"
              />
            </Flex>
          </MyTooltip>
        </Flex>
      </Box>
      {editInputData && (
        <InputDataModal
          onClose={() => setEditInputData(undefined)}
          onSuccess={refreshList}
          dataId={editInputData.dataId}
          collectionId={editInputData.collectionId}
          data-testid="chat-chat-quote-list-collection-quote-item-inputdatamodal-mo"
        />
      )}
    </>
  );
};

export default CollectionQuoteItem;
