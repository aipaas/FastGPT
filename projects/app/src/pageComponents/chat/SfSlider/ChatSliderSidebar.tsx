import { useTheme } from '@chakra-ui/react';
import React from 'react';
import MyBox from '@fastgpt/web/components/common/MyBox';
import ChatSliderHeader from '@/pageComponents/chat/SfSlider/ChatSliderHeader';
import ChatSliderMenu from '@/pageComponents/chat/SfSlider/ChatSliderMenu';
import ChatSliderList from '@/pageComponents/chat/SfSlider/ChatSliderList';

type Props = {
  title?: string;
  banner?: string;
  menuConfirmButtonText?: string;
};

const ChatHistorySidebar = ({ title, banner, menuConfirmButtonText }: Props) => {
  const theme = useTheme();

  return (
    <MyBox
      display={'flex'}
      flexDirection={'column'}
      w={'100%'}
      h={'100%'}
      bg={'white'}
      borderRight={['', theme.borders.base]}
      whiteSpace={'nowrap'}
    >
      <ChatSliderHeader title={title} banner={banner} />
      <ChatSliderMenu menuConfirmButtonText={menuConfirmButtonText} />
      <ChatSliderList />
    </MyBox>
  );
};

export default ChatHistorySidebar;
