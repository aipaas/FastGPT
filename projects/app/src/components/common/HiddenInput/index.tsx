import React from 'react';
import { Button, Input, InputGroup, InputRightElement } from '@chakra-ui/react';
import { ViewOffIcon, ViewIcon } from '@chakra-ui/icons';
function HiddenInput(props: any) {
  const [show, setShow] = React.useState(false);
  return (
    <>
      <InputGroup data-testid="common-hidden-input-index-input-group-1">
        <Input
          {...props}
          type={show ? 'text' : 'password'}
          data-testid="common-hidden-input-index-input-el-1"
        />
        <InputRightElement
          width="4.5rem"
          data-testid="common-hidden-input-index-inputrightelement-input-1"
        >
          <Button
            h="1.75rem"
            size="sm"
            onClick={() => setShow(!show)}
            data-testid="common-hidden-input-index-btn-1"
          >
            {show ? (
              <ViewOffIcon data-testid="common-hidden-input-index-view-off-icon-1" />
            ) : (
              <ViewIcon data-testid="common-hidden-input-index-view-icon-1" />
            )}
          </Button>
        </InputRightElement>
      </InputGroup>
    </>
  );
}

export default HiddenInput;
