import React from 'react';
import { Box } from '@chakra-ui/react';
import { motion } from 'framer-motion';

interface ProgressBarProps {
  progress: number; // 0-100
}

const ProgressBar = ({ progress }: ProgressBarProps) => {
  return (
    <Box position="relative" w="100%" h={1.5} bg="myGray.200" borderRadius="full" overflow="hidden">
      <motion.div
        style={{
          height: '100%',
          borderRadius: '999px',
          background: `linear-gradient(90deg, #4F8CFF, #6AE2FF)`,
          position: 'relative',
          overflow: 'hidden'
        }}
        animate={{ width: `${Math.min(progress, 100)}%` }}
        transition={{ duration: 0.6, ease: 'easeInOut' }}
      >
        {/* Shimmer overlay */}
        <Box
          position="absolute"
          top={0}
          left={0}
          right={0}
          bottom={0}
          bg="linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.4) 50%, transparent 100%)"
          bgSize="200% 100%"
          animation={progress < 100 ? 'shimmer 1.5s infinite' : 'none'}
          sx={{
            '@keyframes shimmer': {
              '0%': { backgroundPosition: '-200% 0' },
              '100%': { backgroundPosition: '200% 0' }
            }
          }}
        />
      </motion.div>
    </Box>
  );
};

export default ProgressBar;
