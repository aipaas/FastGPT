import React from 'react';
import { Box, Flex } from '@chakra-ui/react';

interface ScoreBarProps {
  dimensionName: string;
  threshold: number;
  actualScore: number;
  maxScore?: number;
  isClickable?: boolean;
  onClick?: () => void;
}

const ScoreBar: React.FC<ScoreBarProps> = ({
  dimensionName,
  threshold,
  actualScore,
  maxScore = 100,
  isClickable = false,
  onClick
}) => {
  // Check if actual score meets threshold
  const isAboveThreshold = actualScore >= threshold;

  // Set color based on threshold
  const scoreColor = isAboveThreshold ? 'blue.600' : 'yellow.400';

  return (
    <Flex
      alignItems={'center'}
      py={'4px'}
      px={'8px'}
      bg={'white'}
      borderRadius={'md'}
      border={'1px solid'}
      borderColor={'myGray.200'}
      mb={2}
      gap={4}
      cursor={isClickable ? 'pointer' : 'default'}
      onClick={onClick}
      data-testid="dashboard-evaluation-task-detail-score-bar-flex-1"
    >
      {/* Dimension name */}
      <Box
        fontSize={'12px'}
        fontWeight={'500'}
        color={'myGray.900'}
        minW={'80px'}
        data-testid="dashboard-evaluation-task-detail-score-bar-box-1"
      >
        {dimensionName}
      </Box>

      {/* Score bar */}
      <Box
        position={'relative'}
        flex={1}
        h={'2px'}
        bg={'myGray.200'}
        data-testid="dashboard-evaluation-task-detail-score-bar-box-2"
      >
        {/* Threshold line */}
        <Box
          position={'absolute'}
          left={`${Math.min((threshold / maxScore) * 100, 100)}%`}
          top={'50%'}
          w={'2px'}
          h={'6px'}
          bg={'myGray.200'}
          transform={'translate(-50%, -50%)'}
          data-testid="dashboard-evaluation-task-detail-score-bar-box-3"
        />

        {/* Actual score line */}
        <Box
          position={'absolute'}
          left={`${Math.min((actualScore / maxScore) * 100, 100)}%`}
          top={'50%'}
          w={'2px'}
          h={'6px'}
          bg={scoreColor}
          transform={'translate(-50%, -50%)'}
          data-testid="dashboard-evaluation-task-detail-score-bar-box-4"
        />
      </Box>

      {/* Score number */}
      <Box
        fontSize={'14px'}
        fontWeight={'600'}
        color={scoreColor}
        minW={'30px'}
        textAlign={'right'}
        data-testid="dashboard-evaluation-task-detail-score-bar-box-5"
      >
        {actualScore}
      </Box>
    </Flex>
  );
};

export default ScoreBar;
