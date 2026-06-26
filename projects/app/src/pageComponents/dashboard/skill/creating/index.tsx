import React, { useCallback, useEffect, useRef } from 'react';
import { Box, Button, Flex, Text } from '@chakra-ui/react';
import { motion, AnimatePresence } from 'framer-motion';
import { useTranslation } from 'next-i18next';
import { useRouter } from 'next/router';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useCreatingSkill } from './useCreatingSkill';
import StepList from './StepList';
import ProgressBar from './ProgressBar';

const cardVariants = {
  hidden: { opacity: 0, scale: 0.95, y: 12 },
  visible: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: { duration: 0.35, ease: [0.16, 1, 0.3, 1] }
  },
  exit: {
    opacity: 0,
    scale: 0.95,
    transition: { duration: 0.25, ease: 'easeIn' }
  }
};

const successVariants = {
  hidden: { opacity: 0, scale: 0.6 },
  visible: {
    opacity: 1,
    scale: [0.6, 1.1, 1],
    transition: { duration: 0.4, ease: 'easeOut' }
  }
};

const CreatingPage = () => {
  const { t } = useTranslation();
  const router = useRouter();
  const dataRef = useRef<any>(null);
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [showSuccess, setShowSuccess] = React.useState(false);
  const [isRedirecting, setIsRedirecting] = React.useState(false);

  const handleDone = useCallback(
    (skillId: string) => {
      setShowSuccess(true);
      // After brief success animation, redirect
      redirectTimerRef.current = setTimeout(() => {
        setIsRedirecting(true);
        // Clean up sessionStorage
        sessionStorage.removeItem('skillCreatingData');
        // Small delay for exit animation, then navigate
        setTimeout(() => {
          router.replace(`/skill/detail?skillId=${skillId}`);
        }, 300);
      }, 1200);
    },
    [router]
  );

  const { phase, steps, progress, error, start, cancel } = useCreatingSkill({
    onDone: handleDone,
    onError: () => {}
  });

  // Load data from sessionStorage on mount
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('skillCreatingData');
      if (!raw) {
        router.replace('/dashboard/skill');
        return;
      }
      const data = JSON.parse(raw);
      dataRef.current = data;
      start(data);
    } catch {
      router.replace('/dashboard/skill');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
    };
  }, []);

  const handleRetry = () => {
    if (dataRef.current) {
      start(dataRef.current);
    }
  };

  const handleBack = () => {
    cancel();
    sessionStorage.removeItem('skillCreatingData');
    router.replace('/dashboard/skill');
  };

  // Calculate steps progress for the progress bar
  const stepsProgress = (() => {
    if (progress > 0) return progress;
    const stepValues = { validating: 5, generating: 15, packaging: 65, saving: 80 };
    const activeIndex = steps.findIndex((s) => s.status === 'active');
    if (activeIndex > 0) return stepValues[steps[activeIndex - 1].key] || 50;
    return 0;
  })();

  const displayProgress = Math.max(stepsProgress, progress);

  return (
    <Flex flex={1} align="center" justify="center" position="relative">
      <AnimatePresence mode="wait">
        {isRedirecting ? null : (
          <motion.div
            key="card"
            variants={cardVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            style={{
              width: '100%',
              maxWidth: 480,
              margin: '0 auto'
            }}
          >
            <Box
              bg="white"
              borderRadius="16px"
              boxShadow="0 4px 24px rgba(0, 0, 0, 0.08)"
              p={8}
              position="relative"
              overflow="hidden"
              sx={
                showSuccess
                  ? {
                      boxShadow: '0 4px 24px rgba(79, 140, 255, 0.2)',
                      transition: 'box-shadow 0.5s ease'
                    }
                  : undefined
              }
            >
              {/* Title */}
              <Flex align="center" gap={2} mb={6}>
                {!showSuccess && phase !== 'error' && (
                  <motion.div
                    animate={{ rotate: 360 }}
                    transition={{ repeat: Infinity, duration: 2, ease: 'linear' }}
                  >
                    <MyIcon name="common/loading" w="20px" color="primary.500" />
                  </motion.div>
                )}
                {showSuccess && (
                  <motion.div variants={successVariants} initial="hidden" animate="visible">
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
                )}
                <Text fontSize="lg" fontWeight="bold" color="myGray.900">
                  {showSuccess
                    ? t('skill:creating_success')
                    : phase === 'error'
                      ? t('skill:creating_failed')
                      : t('skill:creating_title')}
                </Text>
              </Flex>

              {/* Step list */}
              {!showSuccess && (
                <Box mb={6}>
                  <StepList steps={steps} />
                </Box>
              )}

              {/* Progress bar */}
              {!showSuccess && phase !== 'idle' && (
                <Box mb={6}>
                  <ProgressBar progress={displayProgress} />
                  <Text fontSize="xs" color="myGray.400" textAlign="right" mt={1}>
                    {Math.round(displayProgress)}%
                  </Text>
                </Box>
              )}

              {/* Error state */}
              {phase === 'error' && error && (
                <Box
                  bg="red.50"
                  borderRadius="8px"
                  p={3}
                  mb={4}
                  border="1px solid"
                  borderColor="red.100"
                >
                  <Text fontSize="sm" color="red.600">
                    {error}
                  </Text>
                </Box>
              )}

              {/* Error actions */}
              {phase === 'error' && (
                <Flex gap={3} justify="center">
                  <Button variant="whiteBase" onClick={handleBack}>
                    {t('skill:creating_back')}
                  </Button>
                  <Button onClick={handleRetry}>{t('skill:creating_retry')}</Button>
                </Flex>
              )}
            </Box>
          </motion.div>
        )}
      </AnimatePresence>
    </Flex>
  );
};

export default CreatingPage;
