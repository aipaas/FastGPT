import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Tooltip, type TooltipProps } from '@chakra-ui/react';

interface Props extends TooltipProps {
  /**
   * 仅当触发元素内容溢出时展示 Tooltip
   */
  showOnlyWhenOverflow?: boolean;
}

const useOverflowTooltipTrigger = ({
  children,
  enabled
}: {
  children: React.ReactNode;
  enabled: boolean;
}) => {
  const triggerRef = useRef<HTMLElement | null>(null);
  const [isOverflow, setIsOverflow] = useState(false);

  const checkOverflow = useCallback(() => {
    if (!enabled) {
      setIsOverflow(false);
      return;
    }
    const target = triggerRef.current;
    if (!target) {
      setIsOverflow(false);
      return;
    }
    setIsOverflow(
      target.scrollWidth > target.clientWidth || target.scrollHeight > target.clientHeight
    );
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;

    const frame = window.requestAnimationFrame(checkOverflow);
    const target = triggerRef.current;
    if (!target) {
      return () => window.cancelAnimationFrame(frame);
    }

    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(checkOverflow);
    observer?.observe(target);

    window.addEventListener('resize', checkOverflow);

    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', checkOverflow);
    };
  }, [checkOverflow, children, enabled]);

  const triggerElement = React.isValidElement(children) ? children : null;
  const childOriginRef = triggerElement
    ? ((triggerElement as any).ref as React.Ref<HTMLElement> | undefined)
    : undefined;

  const mergedRef = useCallback(
    (node: HTMLElement | null) => {
      triggerRef.current = node;
      if (typeof childOriginRef === 'function') childOriginRef(node);
      else if (childOriginRef) (childOriginRef as any).current = node;
    },
    [childOriginRef]
  );

  if (!enabled) {
    return {
      isOverflow: false,
      triggerChildren: children
    };
  }

  return {
    isOverflow,
    triggerChildren: triggerElement ? (
      React.cloneElement(triggerElement as React.ReactElement<any>, {
        ref: mergedRef
      })
    ) : (
      <span
        ref={mergedRef as React.Ref<HTMLSpanElement>}
        style={{ display: 'inline-block', maxWidth: '100%' }}
      >
        {children}
      </span>
    )
  };
};

const MyTooltip = ({
  children,
  shouldWrapChildren = true,
  showOnlyWhenOverflow = false,
  isDisabled,
  ...props
}: Props) => {
  const { isOverflow, triggerChildren } = useOverflowTooltipTrigger({
    children,
    enabled: showOnlyWhenOverflow
  });

  const finalChildren = showOnlyWhenOverflow ? triggerChildren : children;
  const finalShouldWrapChildren = showOnlyWhenOverflow ? false : shouldWrapChildren;
  const finalIsDisabled = isDisabled || (showOnlyWhenOverflow && !isOverflow);

  return (
    <Tooltip
      className="chakra-tooltip"
      bg={'white'}
      arrowShadowColor={'rgba(0,0,0,0.05)'}
      hasArrow
      arrowSize={12}
      offset={[-15, 15]}
      color={'myGray.800'}
      px={4}
      py={2}
      borderRadius={'8px'}
      whiteSpace={'pre-wrap'}
      maxWidth={'400px'}
      boxShadow={'1px 1px 10px rgba(0,0,0,0.2)'}
      shouldWrapChildren={finalShouldWrapChildren}
      isDisabled={finalIsDisabled}
      {...props}
    >
      {finalChildren}
    </Tooltip>
  );
};

export default MyTooltip;
