import React, { useCallback, useMemo } from 'react';
import { Box, Flex, useDisclosure } from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import type { ChatHistoryItemResType } from '@fastgpt/global/core/chat/type.d';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyBox from '@fastgpt/web/components/common/MyBox';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import { useCopyData } from '@fastgpt/web/hooks/useCopyData';
import Markdown from '@/components/Markdown';
import ChunkInfoCard from './ChunkInfoCard';
import { useSafeTranslation } from '@fastgpt/web/hooks/useSafeTranslation';

// -------- 类型 --------

type MockChunkItem = {
  _id: string;
  q: string;
  a?: string;
  sourceType: 'chunk' | 'faq' | 'sql';
  sourceName?: string;
  index?: number;
  datasetId?: string;
  collectionId?: string;
  score?: { type: string; value: number }[];
  retrievalRank?: number;
};

type DeepSearchItem = {
  id: string;
  queries: string[];
  foundCount: number;
  runningTime: number;
};

// -------- 节点行通用 Header --------

const NodeRowHeader = ({
  isOpen,
  onToggle,
  title,
  badge,
  runningTime
}: {
  isOpen: boolean;
  onToggle: () => void;
  title: React.ReactNode;
  badge?: React.ReactNode;
  runningTime: number;
}) => (
  <Flex
    alignItems={'center'}
    justifyContent={'space-between'}
    cursor={'pointer'}
    onClick={onToggle}
  >
    <Flex alignItems={'center'} flex={1}>
      <MyIcon
        name={isOpen ? 'common/solidChevronDown' : 'common/solidChevronRight'}
        w={'16px'}
        h={'16px'}
        color={'myGray.500'}
        mr={2}
      />
      <Box
        fontSize={'sm'}
        fontWeight={'medium'}
        color={'myGray.900'}
        display={'flex'}
        alignItems={'center'}
      >
        {title}
        {badge && <Box ml={1}>{badge}</Box>}
      </Box>
    </Flex>
    <Box fontSize={'xs'} color={'myGray.500'}>
      {runningTime}s
    </Box>
  </Flex>
);

// -------- SimpleInfoCard：简单信息卡片（第二种卡片样式） --------
// 用于展示"检索问题"列表、"找到 N 个知识"等纯文本信息

const SimpleInfoCard = ({ label, lines }: { label?: string; lines: string[] }) => (
  <Box
    borderRadius={'md'}
    border={'1px solid'}
    borderColor={'borderColor.low'}
    bg={'myGray.50'}
    px={3}
    py={2}
    fontSize={'sm'}
    color={'myGray.900'}
  >
    {label && (
      <Box fontSize={'xs'} color={'myGray.500'} mb={1}>
        {label}
      </Box>
    )}
    {lines.map((line, i) => (
      <Box key={i} lineHeight={'22px'}>
        {line}
      </Box>
    ))}
  </Box>
);

// -------- 问题改写节点 --------

const QuestionRewriteNode = ({
  rewrittenQuery,
  rewriteTime
}: {
  rewrittenQuery: string;
  rewriteTime: number;
}) => {
  const { t } = useTranslation();
  const { copyData } = useCopyData();
  const { isOpen, onToggle } = useDisclosure({ defaultIsOpen: false });

  const handleCopy = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      copyData(rewrittenQuery);
    },
    [copyData, rewrittenQuery]
  );

  return (
    <Box>
      <NodeRowHeader
        isOpen={isOpen}
        onToggle={onToggle}
        runningTime={rewriteTime}
        title={
          <>
            {t('chat:question_rewrite')}
            {rewrittenQuery && (
              <MyTooltip label={t('common:Copy')}>
                <Box
                  ml={1}
                  cursor={'pointer'}
                  onClick={handleCopy}
                  _hover={{ color: 'primary.600' }}
                >
                  <MyIcon name={'copy' as any} w={'16px'} h={'16px'} color={'myGray.600'} />
                </Box>
              </MyTooltip>
            )}
          </>
        }
      />

      {isOpen && (
        <Box ml={2} pl={4} pt={2} pb={0} borderLeft={'1px dashed'} borderColor={'myGray.250'}>
          {rewrittenQuery ? (
            <Box
              borderRadius={'6px'}
              border={'1px solid'}
              borderColor={'borderColor.low'}
              p={'12px 16px'}
            >
              <Markdown source={rewrittenQuery} />
            </Box>
          ) : (
            <Box fontSize={'sm'} color={'myGray.600'}>
              {t('chat:no_rewrite_needed')}
            </Box>
          )}
        </Box>
      )}
    </Box>
  );
};

// -------- 知识检索节点 --------
// 展开显示"找到 N 个知识"（SimpleInfoCard）

const KnowledgeSearchNode = ({
  runningTime,
  foundCount
}: {
  runningTime: number;
  foundCount: number;
}) => {
  const { t } = useTranslation();
  const { isOpen, onToggle } = useDisclosure({ defaultIsOpen: false });

  return (
    <Box>
      <NodeRowHeader
        isOpen={isOpen}
        onToggle={onToggle}
        runningTime={runningTime}
        title={t('chat:knowledge_recall')}
      />

      {isOpen && (
        <Box ml={2} pl={4} pt={2} pb={0} borderLeft={'1px dashed'} borderColor={'myGray.250'}>
          <SimpleInfoCard lines={[`找到 ${foundCount} 个知识`]} />
        </Box>
      )}
    </Box>
  );
};

// -------- 补充信息，再次深度检索节点 --------
// 展开显示"检索问题"列表（SimpleInfoCard）+ "找到 N 个知识"（SimpleInfoCard）

const DeepSearchNode = ({ item }: { item: DeepSearchItem }) => {
  const { t } = useTranslation();
  const { isOpen, onToggle } = useDisclosure({ defaultIsOpen: false });

  return (
    <Box>
      <NodeRowHeader
        isOpen={isOpen}
        onToggle={onToggle}
        runningTime={item.runningTime}
        title={t('chat:deep_search' as any) || '补充信息，再次深度检索'}
      />

      {isOpen && (
        <Box
          ml={2}
          pl={4}
          pt={2}
          pb={0}
          borderLeft={'1px dashed'}
          borderColor={'myGray.250'}
          display={'flex'}
          flexDirection={'column'}
          gap={2}
        >
          {/* 检索问题卡片 */}
          {item.queries.length > 0 && <SimpleInfoCard label={'检索问题:'} lines={item.queries} />}
          {/* 找到 N 个知识卡片 */}
          <SimpleInfoCard lines={[`找到 ${item.foundCount} 个知识`]} />
        </Box>
      )}
    </Box>
  );
};

// -------- 汇总检索结果节点 --------
// 展开显示 ChunkInfoCard（TOP1/TOP2...），标题旁显示知识数量 badge

const SummarySearchNode = ({
  runningTime,
  knowledgeCount,
  items,
  isLoading
}: {
  runningTime: number;
  knowledgeCount: number;
  items: MockChunkItem[];
  isLoading?: boolean;
}) => {
  const { t } = useTranslation();
  const { isOpen, onToggle } = useDisclosure({ defaultIsOpen: false });

  return (
    <Box>
      <NodeRowHeader
        isOpen={isOpen}
        onToggle={onToggle}
        runningTime={runningTime}
        title={t('chat:summary_search_results' as any) || '汇总检索结果'}
        badge={
          <Box fontSize={'xs'} color={'primary.600'} fontWeight={'normal'}>
            {knowledgeCount} 个知识
          </Box>
        }
      />

      {isOpen && (
        <Box ml={2} pl={4} pt={2} pb={0} borderLeft={'1px dashed'} borderColor={'myGray.250'}>
          <MyBox isLoading={isLoading} minH={isLoading ? '100px' : 'auto'}>
            {!isLoading && (
              <>
                {items.length > 0 ? (
                  <Flex flexDirection={'column'} gap={3}>
                    {items.map((item, index) => {
                      const descriptionList: string[] = [];
                      if (item.score && Array.isArray(item.score)) {
                        const rrfScore = item.score.find((s) => s.type === 'rrf');
                        const reRankScore = item.score.find((s) => s.type === 'reRank');
                        if (rrfScore)
                          descriptionList.push(
                            `${t('chat:combined_score')}${rrfScore.value.toFixed(4)}`
                          );
                        if (reRankScore)
                          descriptionList.push(
                            `${t('chat:rerank_score')}${reRankScore.value.toFixed(4)}`
                          );
                      }
                      const recallRank =
                        item.retrievalRank !== undefined ? `${item.retrievalRank + 1}` : '-';
                      descriptionList.push(`${t('chat:recall_rank')}${recallRank}`);
                      const title = `TOP${index + 1}`;
                      let linkText = '';
                      let linkUrl = '';
                      if (item.sourceType === 'faq' || item.sourceType === 'chunk') {
                        linkText = `${item.sourceName || ''} / #${item.index}`;
                        linkUrl = `/dataset/detail?datasetId=${item.datasetId || ''}&collectionId=${item.collectionId || ''}&currentTab=dataCard&activeId=${item._id || ''}`;
                      } else if (item.sourceType === 'sql') {
                        linkText = item.sourceName || '';
                        linkUrl = `/dataset/detail?datasetId=${item.datasetId || ''}`;
                      }
                      return (
                        <ChunkInfoCard
                          key={item._id || index}
                          title={title}
                          descriptionList={descriptionList}
                          linkText={linkText}
                          linkUrl={linkUrl}
                          q={item.q}
                          a={item.a}
                        />
                      );
                    })}
                  </Flex>
                ) : (
                  <Box fontSize={'sm'} color={'myGray.600'}>
                    {t('chat:no_recall_content')}
                  </Box>
                )}
              </>
            )}
          </MyBox>
        </Box>
      )}
    </Box>
  );
};

// -------- 最终回答节点 --------

const FinalAnswerNode = ({
  finalAnswer,
  totalRunningTime
}: {
  finalAnswer: string;
  totalRunningTime: number;
}) => {
  const { t } = useTranslation();
  const { copyData } = useCopyData();
  const { isOpen, onToggle } = useDisclosure({ defaultIsOpen: false });

  const handleCopy = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      copyData(finalAnswer);
    },
    [copyData, finalAnswer]
  );

  return (
    <Box>
      <NodeRowHeader
        isOpen={isOpen}
        onToggle={onToggle}
        runningTime={totalRunningTime}
        title={
          <>
            {t('chat:final_answer')}
            {finalAnswer && (
              <MyTooltip label={t('common:Copy')}>
                <Box
                  ml={1}
                  cursor={'pointer'}
                  onClick={handleCopy}
                  _hover={{ color: 'primary.600' }}
                >
                  <MyIcon name={'copy' as any} w={'16px'} h={'16px'} color={'myGray.600'} />
                </Box>
              </MyTooltip>
            )}
          </>
        }
      />

      {isOpen && finalAnswer && (
        <Box ml={2} pl={4} pt={2} pb={0}>
          <Box borderRadius={'6px'} border={'1px solid'} borderColor={'borderColor.low'} p={'12px'}>
            <Box fontSize={'14px'} lineHeight={'22px'} color={'myGray.600'}>
              <Markdown source={finalAnswer} />
            </Box>
          </Box>
        </Box>
      )}
    </Box>
  );
};

// -------- SearchProcessNodeList：只负责渲染，不处理数据逻辑 --------

export type SearchProcessNodeListProps = {
  userQuestion: string;
  // 问题改写
  rewrittenQuery: string;
  rewriteTime: number;
  // 知识检索
  knowledgeSearchTime: number;
  knowledgeSearchCount: number;
  // 补充深度检索（可重复多次）
  deepSearchList: DeepSearchItem[];
  // 汇总检索结果
  summaryItems: MockChunkItem[];
  summaryKnowledgeCount: number;
  summaryTime: number;
  // 最终回答
  finalAnswer: string;
  finalAnswerTime: number;
};

export const SearchProcessNodeList = (props: SearchProcessNodeListProps) => {
  const {
    userQuestion,
    rewrittenQuery,
    rewriteTime,
    knowledgeSearchTime,
    knowledgeSearchCount,
    deepSearchList,
    summaryItems,
    summaryKnowledgeCount,
    summaryTime,
    finalAnswer,
    finalAnswerTime
  } = props;

  return (
    <Box display={'flex'} flexDirection={'column'} gap={6}>
      {/* 用户问题气泡 */}
      <Box bg={'primary.50'} px={4} py={3} borderRadius={6}>
        <Box fontSize={'sm'} lineHeight={'22px'} color={'myGray.900'} whiteSpace={'pre-wrap'}>
          {userQuestion}
        </Box>
      </Box>

      {/* 1. 问题改写 */}
      <QuestionRewriteNode rewrittenQuery={rewrittenQuery} rewriteTime={rewriteTime} />

      {/* 2. 知识检索 */}
      <KnowledgeSearchNode runningTime={knowledgeSearchTime} foundCount={knowledgeSearchCount} />

      {/* 3. 补充信息，再次深度检索（可重复） */}
      {deepSearchList.map((item) => (
        <DeepSearchNode key={item.id} item={item} />
      ))}

      {/* 4. 汇总检索结果 */}
      <SummarySearchNode
        runningTime={summaryTime}
        knowledgeCount={summaryKnowledgeCount}
        items={summaryItems}
      />

      {/* 5. 最终回答 */}
      <FinalAnswerNode finalAnswer={finalAnswer} totalRunningTime={finalAnswerTime} />
    </Box>
  );
};

// -------- Mock 数据 --------

const MOCK_SUMMARY_ITEMS: MockChunkItem[] = [
  {
    _id: 'summary1',
    q: '国家能源局文件\n国能安全〔2015〕36号\n国家能源局关于印发电力监控系统安全防护总体方案等安全防护方案和评估规范的通知',
    sourceType: 'chunk',
    sourceName: '文件名称.pdf',
    index: 68,
    datasetId: 'ds1',
    collectionId: 'col1',
    score: [{ type: 'rrf', value: 0.7885 }],
    retrievalRank: 0
  },
  {
    _id: 'summary2',
    q: '国家能源局文件\n国能安全〔2015〕36号\n各派出机构，各有关电力企业……',
    sourceType: 'chunk',
    sourceName: '文件名称.pdf',
    index: 68,
    datasetId: 'ds1',
    collectionId: 'col1',
    score: [{ type: 'rrf', value: 0.7885 }],
    retrievalRank: 1
  }
];

// -------- DatasetSearchNodeContent：知识库搜索节点展示组件（使用 mock 数据）--------

const DatasetSearchNodeContent = ({ activeModule }: { activeModule: ChatHistoryItemResType }) => {
  const { t } = useSafeTranslation();

  const userQuestion = (activeModule as any)?.query || 'HCI到目前为止有哪些版本?';

  const mockProps: SearchProcessNodeListProps = useMemo(
    () => ({
      userQuestion,
      rewrittenQuery:
        userQuestion +
        '；HCI在中国科幻发展中扮演了什么角色？；章北海的沟通方式如何体现指挥体系中的信任与沟通？',
      rewriteTime: 0.34,
      knowledgeSearchTime: 0.34,
      knowledgeSearchCount: 50,
      deepSearchList: [
        {
          id: 'deep1',
          queries: ['HCI 平台版本列表', 'HCI 各版本发布日期和主要特性'],
          foundCount: 50,
          runningTime: 0.34
        },
        {
          id: 'deep2',
          queries: ['HCI 所有历史版本，从最早到最新', 'HCI 从第一个版本到当前版本的完整列表'],
          foundCount: 50,
          runningTime: 0.34
        }
      ],
      summaryItems: MOCK_SUMMARY_ITEMS,
      summaryKnowledgeCount: 20,
      summaryTime: 0.34,
      finalAnswer: '根据检索到的文档，HCI到目前为止主要包含以下版本……（mock 数据，后端未实现）',
      finalAnswerTime: 0.34
    }),
    [userQuestion]
  );

  const RowRender = useCallback(
    ({ children, label }: { children: React.ReactNode; label: string }) => (
      <Box mb={3}>
        <Box fontSize={'sm'} mb={1} color={'myGray.800'}>
          {label}:
        </Box>
        <Box borderRadius={'sm'} fontSize={['xs', 'sm']}>
          {children}
        </Box>
      </Box>
    ),
    []
  );

  return (
    <Box py={2} px={4}>
      {/* 名称 */}
      <RowRender label={t('chat:response.node_name' as any)}>
        <Box px={3} py={2} border={'base'} borderRadius={'md'} fontSize={'sm'}>
          {t(activeModule.moduleName as any)}
        </Box>
      </RowRender>

      {/* 检索过程 */}
      <RowRender label={t('chat:search_process' as any) || '检索过程'}>
        <Box border={'base'} borderRadius={'md'} px={3} py={3}>
          <SearchProcessNodeList {...mockProps} />
        </Box>
      </RowRender>
    </Box>
  );
};

export default DatasetSearchNodeContent;
