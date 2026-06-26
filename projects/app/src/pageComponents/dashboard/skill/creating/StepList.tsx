import React from 'react';
import { Box, Flex, Text } from '@chakra-ui/react';
import { motion, AnimatePresence } from 'framer-motion';
import type { StepState, StepKey } from './useCreatingSkill';
import { useTranslation } from 'next-i18next';

const STEP_LABELS: Record<StepKey, string> = {
  validating: 'skill:creating_step_validating',
  generating: 'skill:creating_step_generating',
  packaging: 'skill:creating_step_packaging',
  saving: 'skill:creating_step_saving'
};

const stepVariants = {
  hidden: { opacity: 0, x: -16 },
  visible: (i: number) => ({
    opacity: 1,
    x: 0,
    transition: { delay: i * 0.12, duration: 0.25, ease: 'easeOut' as const }
  }),
  exit: { opacity: 0, x: 16, transition: { duration: 0.15 } }
};

interface StepIconProps {
  status: 'pending' | 'active' | 'done' | 'error';
}

const StepIcon = ({ status }: StepIconProps) => {
  if (status === 'done') {
    return (
      <motion.div
        key="done"
        initial={{ opacity: 0, scale: 0.4 }}
        animate={{ opacity: 1, scale: [0.4, 1.15, 1] }}
        transition={{ duration: 0.35, ease: 'easeOut' }}
      >
        <Box
          w={6}
          h={6}
          borderRadius="full"
          bg="green.500"
          display="flex"
          alignItems="center"
          justifyContent="center"
          color="white"
          fontSize="sm"
          fontWeight="bold"
        >
          ✓
        </Box>
      </motion.div>
    );
  }

  if (status === 'error') {
    return (
      <motion.div
        key="error"
        initial={{ opacity: 0, scale: 0.6 }}
        animate={{ opacity: 1, x: [0, -4, 4, -4, 4, 0] }}
        transition={{ duration: 0.4 }}
      >
        <Box
          w={6}
          h={6}
          borderRadius="full"
          bg="red.500"
          display="flex"
          alignItems="center"
          justifyContent="center"
          color="white"
          fontSize="sm"
          fontWeight="bold"
        >
          ✕
        </Box>
      </motion.div>
    );
  }

  if (status === 'active') {
    return (
      <motion.div
        key="active"
        initial={{ opacity: 0, scale: 0.6 }}
        animate={{ opacity: [0.5, 1, 0.5] }}
        transition={{ repeat: Infinity, duration: 1.5, ease: 'easeInOut' }}
      >
        <Box
          w={6}
          h={6}
          borderRadius="full"
          bg="primary.500"
          display="flex"
          alignItems="center"
          justifyContent="center"
          boxShadow="0 0 8px rgba(66, 153, 225, 0.5)"
        >
          <Box w={2.5} h={2.5} borderRadius="full" bg="white" />
        </Box>
      </motion.div>
    );
  }

  // pending
  return (
    <motion.div
      key="pending"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
    >
      <Box
        w={6}
        h={6}
        borderRadius="full"
        border="2px solid"
        borderColor="myGray.300"
        display="flex"
        alignItems="center"
        justifyContent="center"
      >
        <Box w={2} h={2} borderRadius="full" bg="myGray.300" />
      </Box>
    </motion.div>
  );
};

interface StepItemProps {
  step: StepState;
  index: number;
}

const StepItem = ({ step, index }: StepItemProps) => {
  const { t } = useTranslation();
  const label = t(STEP_LABELS[step.key] as any) || step.key;

  return (
    <motion.div
      custom={index}
      variants={stepVariants}
      initial="hidden"
      animate="visible"
      exit="exit"
    >
      <Flex
        align="center"
        gap={3}
        py={2.5}
        opacity={step.status === 'pending' ? 0.4 : 1}
        transition="opacity 0.3s"
      >
        <StepIcon status={step.status} />
        <Text
          fontSize="sm"
          color={
            step.status === 'done'
              ? 'green.600'
              : step.status === 'error'
                ? 'red.600'
                : step.status === 'active'
                  ? 'primary.600'
                  : 'myGray.500'
          }
          fontWeight={step.status === 'active' ? 'medium' : 'normal'}
        >
          {label}
        </Text>
        {step.status === 'active' && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: [0, 1, 0] }}
            transition={{ repeat: Infinity, duration: 1.5 }}
          >
            <Text fontSize="xs" color="primary.400">
              ●●·
            </Text>
          </motion.div>
        )}
      </Flex>
    </motion.div>
  );
};

interface StepListProps {
  steps: StepState[];
}

const StepList = ({ steps }: StepListProps) => {
  return (
    <Box>
      <AnimatePresence mode="popLayout">
        {steps.map((step, i) => (
          <StepItem key={step.key} step={step} index={i} />
        ))}
      </AnimatePresence>
    </Box>
  );
};

export default StepList;
