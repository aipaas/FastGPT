import React from 'react';
import { PluginRunBoxTabEnum } from './constants';
import { type PluginRunBoxProps } from './type';
import RenderInput from './components/RenderInput';
import PluginRunContextProvider from './context';
import { useContextSelector } from 'use-context-selector';
import RenderOutput from './components/RenderOutput';
import RenderResponseDetail from './components/RenderResponseDetail';
import { ChatItemContext } from '@/web/core/chat/context/chatItemContext';

const PluginRunBox = (props: PluginRunBoxProps) => {
  const tab = useContextSelector(ChatItemContext, (v) => v.pluginRunTab);
  const formatTab = props.showTab || tab;

  return (
    <PluginRunContextProvider
      {...props}
      data-testid="core-chat-chat-container-plugin-run-box-index-pluginrunconte"
    >
      {formatTab === PluginRunBoxTabEnum.input && (
        <RenderInput data-testid="core-chat-chat-container-plugin-run-box-index-render-input-1" />
      )}
      {formatTab === PluginRunBoxTabEnum.output && (
        <RenderOutput data-testid="core-chat-chat-container-plugin-run-box-index-render-output-" />
      )}
      {formatTab === PluginRunBoxTabEnum.detail && (
        <RenderResponseDetail data-testid="core-chat-chat-container-plugin-run-box-index-renderresponse" />
      )}
    </PluginRunContextProvider>
  );
};

export default PluginRunBox;
