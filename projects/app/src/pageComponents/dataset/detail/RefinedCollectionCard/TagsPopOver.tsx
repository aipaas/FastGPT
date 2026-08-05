import { Box, Checkbox, Flex, Input } from '@chakra-ui/react';
import MyPopover from '@fastgpt/web/components/common/MyPopover';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { putDatasetCollectionById } from '@/web/core/dataset/api';
import { useContextSelector } from 'use-context-selector';
import { DatasetPageContext } from '@/web/core/dataset/context/datasetPageContext';
import { useTranslation } from 'next-i18next';
import { useMemo, useRef, useState } from 'react';
import { useDeepCompareEffect } from 'ahooks';
import {
  type DatasetCollectionItemType,
  type DatasetTagType
} from '@fastgpt/global/core/dataset/type';
import { isEqual } from 'lodash';
import { type DatasetCollectionsListItemType } from '@fastgpt/global/core/dataset/type';

const TagsPopOver = ({
  currentCollection,
  hoverBg = 'myGray.50'
}: {
  currentCollection: DatasetCollectionItemType | DatasetCollectionsListItemType;
  hoverBg?: string;
}) => {
  const { t } = useTranslation();
  const {
    searchTagKey,
    setSearchTagKey,
    searchDatasetTagsResult,
    allDatasetTags,
    onCreateCollectionTag,
    isCreateCollectionTagLoading
  } = useContextSelector(DatasetPageContext, (v) => v);

  const [collectionTags, setCollectionTags] = useState<string[]>(
    (currentCollection.tags ?? []).filter((t): t is string => typeof t === 'string')
  );
  const [checkedTags, setCheckedTags] = useState<DatasetTagType[]>([]);
  const [showTagManage, setShowTagManage] = useState(false);
  const [isUpdateLoading, setIsUpdateLoading] = useState(false);

  const tagList = useMemo(
    () =>
      (collectionTags
        ?.map((item) => {
          const tagObject = allDatasetTags.find((tag) => tag.tag === item);
          return tagObject
            ? { _id: tagObject._id, tag: tagObject.tag, tagType: tagObject.tagType }
            : null;
        })
        .filter((tag) => tag !== null) as DatasetTagType[]) || [],
    [collectionTags, allDatasetTags]
  );

  const [visibleTags, setVisibleTags] = useState<DatasetTagType[]>(tagList);
  const [overflowTags, setOverflowTags] = useState<DatasetTagType[]>([]);
  const containerRef = useRef<HTMLDivElement>(null);

  useDeepCompareEffect(() => {
    const calculateTags = () => {
      if (!containerRef.current || !tagList) return;

      const containerWidth = containerRef.current.offsetWidth;
      const tagWidth = 11;
      let totalWidth = 30;
      let visibleCount = 0;

      for (let i = 0; i < tagList.length; i++) {
        const tag = tagList[i];
        const estimatedWidth = tag.tag.length * tagWidth + 16; // 加上左右 padding 的宽度
        if (totalWidth + estimatedWidth <= containerWidth) {
          totalWidth += estimatedWidth;
          visibleCount++;
        } else {
          break;
        }
      }

      setVisibleTags(tagList.slice(0, visibleCount));
      setOverflowTags(tagList.slice(visibleCount));
    };

    setTimeout(calculateTags, 100);
    setCheckedTags(tagList);

    window.addEventListener('resize', calculateTags);

    return () => {
      window.removeEventListener('resize', calculateTags);
    };
  }, [tagList]);

  return (
    <MyPopover
      placement={showTagManage ? 'bottom' : 'bottom-end'}
      hasArrow={false}
      offset={[2, 2]}
      w={'180px'}
      trigger={'hover'}
      Trigger={
        <MyBox
          ref={containerRef}
          display={'flex'}
          isLoading={isUpdateLoading}
          size={'xs'}
          mt={1}
          py={0.5}
          px={0.25}
          _hover={{
            bg: hoverBg,
            borderRadius: '3px'
          }}
          onClick={(e) => {
            e.stopPropagation();
            setShowTagManage(true);
          }}
          cursor={'pointer'}
          data-testid="dataset-detail-refined-collection-card-tags-pop-over-box-1"
        >
          <Flex data-testid="dataset-detail-refined-collection-card-tags-pop-over-flex-1">
            {visibleTags.map((item, index) => (
              <Box
                key={index}
                h={5}
                mr={2}
                px={2}
                fontSize={'11px'}
                fontWeight={'500'}
                bg={'#F0FBFF'}
                color={'#0884DD'}
                borderRadius={'xs'}
                data-testid="dataset-detail-refined-collection-card-tags-pop-over-box-1-1"
              >
                {item.tag}
              </Box>
            ))}
          </Flex>
          {overflowTags.length > 0 && (
            <Box
              h={5}
              px={2}
              bg={'#1118240D'}
              borderRadius={'33px'}
              fontSize={'11px'}
              data-testid="dataset-detail-refined-collection-card-tags-pop-over-box-2"
            >
              {`+${overflowTags.length}`}
            </Box>
          )}
        </MyBox>
      }
      onCloseFunc={async () => {
        setSearchTagKey('');

        setShowTagManage(false);
        if (isEqual(checkedTags, tagList) || !showTagManage) return;
        setIsUpdateLoading(true);
        await putDatasetCollectionById({
          id: currentCollection._id,
          tags: checkedTags.map((tag) => tag.tag)
        });
        setCollectionTags(checkedTags.map((tag) => tag.tag));
        setIsUpdateLoading(false);
      }}
      display={showTagManage || overflowTags.length > 0 ? 'block' : 'none'}
    >
      {({}) => (
        <>
          {showTagManage ? (
            <MyBox
              isLoading={isCreateCollectionTagLoading}
              onClick={(e) => e.stopPropagation()}
              data-testid="dataset-detail-refined-collection-card-tags-pop-over-box-2-1"
            >
              <Box
                px={1.5}
                pt={1.5}
                data-testid="dataset-detail-refined-collection-card-tags-pop-over-box-3"
              >
                <Input
                  pl={2}
                  h={7}
                  borderRadius={'xs'}
                  value={searchTagKey}
                  placeholder={t('dataset:tag.searchOrAddTag')}
                  onChange={(e) => setSearchTagKey(e.target.value)}
                  data-testid="dataset-detail-refined-collection-card-tags-pop-over-input-1"
                />
              </Box>
              <Box
                my={1}
                px={1.5}
                maxH={'200px'}
                overflow={'auto'}
                data-testid="dataset-detail-refined-collection-card-tags-pop-over-box-4"
              >
                {searchTagKey &&
                  !searchDatasetTagsResult.map((item) => item.tag).includes(searchTagKey) && (
                    <Flex
                      alignItems={'center'}
                      fontSize={'xs'}
                      px={1}
                      cursor={'pointer'}
                      _hover={{ bg: '#1118240D', color: '#2B5FD9' }}
                      borderRadius={'xs'}
                      onClick={() => onCreateCollectionTag(searchTagKey)}
                      data-testid="dataset-detail-refined-collection-card-tags-pop-over-flex-2"
                    >
                      <MyIcon
                        name={'common/addLight'}
                        w={'1rem'}
                        data-testid="dataset-detail-refined-collection-card-tags-pop-over-icon-1"
                      />
                      <Box
                        ml={1}
                        py={1}
                        data-testid="dataset-detail-refined-collection-card-tags-pop-over-box-5"
                      >
                        {t('dataset:tag.add') + ` "${searchTagKey}"`}
                      </Box>
                    </Flex>
                  )}
                {searchDatasetTagsResult?.map((item) => {
                  const tagsList = checkedTags.map((tag) => tag.tag);
                  return (
                    <Flex
                      alignItems={'center'}
                      fontSize={'xs'}
                      px={1}
                      py={1}
                      my={1}
                      key={item._id}
                      cursor={'pointer'}
                      color={tagsList.includes(item.tag) ? '#2B5FD9' : 'myGray.600'}
                      _hover={{
                        bg: '#1118240D',
                        color: '#2B5FD9',
                        ...(tagsList.includes(item.tag) ? {} : { svg: { color: '#F3F3F4' } })
                      }}
                      borderRadius={'xs'}
                      onClick={(e) => {
                        e.preventDefault();
                        if (tagsList.includes(item.tag)) {
                          setCheckedTags(checkedTags.filter((t) => t.tag !== item.tag));
                        } else {
                          setCheckedTags([...checkedTags, item]);
                        }
                      }}
                      data-testid="dataset-detail-refined-collection-card-tags-pop-over-flex-3"
                    >
                      <Checkbox
                        isChecked={tagsList.includes(item.tag)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setCheckedTags([...checkedTags, item]);
                          } else {
                            setCheckedTags(checkedTags.filter((t) => t._id !== item._id));
                          }
                        }}
                        icon={
                          <MyIcon
                            name={'common/check'}
                            w={'12px'}
                            data-testid="dataset-detail-refined-collection-card-tags-pop-over-icon-2"
                          />
                        }
                        data-testid="dataset-detail-refined-collection-card-tags-pop-over-checkbo"
                      />
                      <Box
                        ml={2}
                        data-testid="dataset-detail-refined-collection-card-tags-pop-over-box-6"
                      >
                        {item.tag}
                      </Box>
                    </Flex>
                  );
                })}
              </Box>
            </MyBox>
          ) : (
            <Flex
              gap={1}
              p={3}
              flexWrap={'wrap'}
              data-testid="dataset-detail-refined-collection-card-tags-pop-over-flex-4"
            >
              {overflowTags.map((tag, index) => (
                <Box
                  key={index}
                  h={5}
                  px={2}
                  fontSize={'11px'}
                  bg={'#F0FBFF'}
                  color={'#0884DD'}
                  borderRadius={'xs'}
                  data-testid="dataset-detail-refined-collection-card-tags-pop-over-box-7"
                >
                  {tag.tag}
                </Box>
              ))}
            </Flex>
          )}
        </>
      )}
    </MyPopover>
  );
};

export default TagsPopOver;
