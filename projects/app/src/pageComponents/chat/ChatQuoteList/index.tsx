import React from 'react';
import { type SearchDataResponseItemType } from '@fastgpt/global/core/dataset/type';
import { type GetQuoteProps } from '@/web/core/chat/context/chatItemContext';
import CollectionQuoteReader from './CollectionQuoteReader';
import QuoteReader from './QuoteReader';
import { isDatabaseSource } from '@fastgpt/global/core/dataset/utils';
import DatabaseQuoteItem from './DatabaseQuoteItem';

const ChatQuoteList = ({
  rawSearch = [],
  metadata,
  onClose
}: {
  rawSearch: SearchDataResponseItemType[];
  metadata: GetQuoteProps;
  onClose: () => void;
}) => {
  console.log(metadata);
  if ('collectionId' in metadata) {
    return isDatabaseSource(metadata.collectionId) ? (
      <DatabaseQuoteItem rawSearch={rawSearch} metadata={metadata} onClose={onClose} />
    ) : (
      <CollectionQuoteReader rawSearch={rawSearch} metadata={metadata} onClose={onClose} />
    );
  } else if ('collectionIdList' in metadata) {
    return <QuoteReader rawSearch={rawSearch} metadata={metadata} onClose={onClose} />;
  }

  return null;
};

export default ChatQuoteList;
