import React from 'react';
import {
  Accordion,
  AccordionButton,
  AccordionIcon,
  AccordionItem,
  AccordionPanel,
  Flex,
  VStack
} from '@chakra-ui/react';

export interface AccordionSectionProps {
  title: string | React.ReactNode;
  children: React.ReactNode;
  defaultIndex?: number[];
  /**
   * true: 无内边距（px=0），适用于嵌套场景或父容器已有内边距的场景
   * false: 有内边距（pr=6, pl='25px', py=4），适用于卡片顶层场景
   */
  nested?: boolean;
  /** false: 禁止折叠，始终展开且不显示折叠图标，默认 true */
  collapsible?: boolean;
  /** VStack 子项间距，Chakra spacing 值，默认 3 (12px) */
  spacing?: number;
}

const AccordionSection: React.FC<AccordionSectionProps> = ({
  title,
  children,
  defaultIndex = [0],
  nested = false,
  collapsible = true,
  spacing = 3
}) => (
  <Accordion
    allowToggle={collapsible}
    {...(collapsible ? { defaultIndex } : { index: [0], onChange: () => {} })}
    data-testid="core-app-accordion-section-accordion-1"
  >
    <AccordionItem border="none" data-testid="core-app-accordion-section-accordion-item-1">
      <AccordionButton
        _hover={{}}
        cursor={collapsible ? 'pointer' : 'default'}
        pr={nested ? 0 : 6}
        pl={nested ? 0 : '25px'}
        py={4}
        {...(!collapsible && { onClick: (e) => e.preventDefault() })}
        data-testid="core-app-accordion-section-accordion-btn-1"
      >
        <Flex
          flex="1"
          color={'myWhite.1000'}
          fontSize={'14px'}
          fontWeight="600"
          data-testid="core-app-accordion-section-flex-1"
        >
          {title}
        </Flex>
        {collapsible && <AccordionIcon data-testid="core-app-accordion-section-accordion-icon-1" />}
      </AccordionButton>
      <AccordionPanel
        pt={0}
        pb={4}
        pr={nested ? 0 : 6}
        pl={nested ? 0 : '25px'}
        data-testid="core-app-accordion-section-accordion-panel-1"
      >
        <VStack spacing={spacing} align="stretch" data-testid="core-app-accordion-section-vstack-1">
          {children}
        </VStack>
      </AccordionPanel>
    </AccordionItem>
  </Accordion>
);

export default AccordionSection;
