import { useState } from 'react';
import * as Clipboard from 'expo-clipboard';
import { Button, Dialog, Portal, Text } from 'react-native-paper';
import { Header, showToast } from './ui';

type Props = {
  title: string;
  subtitle?: string;
  label: '考试ID' | '科目ID';
  value?: string;
  unavailable?: string;
};

export function DetailHeader({ title, subtitle, label, value, unavailable }: Props) {
  const [visible, setVisible] = useState(false);
  const close = () => setVisible(false);
  const id = value?.trim() ? value : undefined;
  async function copy() {
    if (!id) return;
    try {
      if (!(await Clipboard.setStringAsync(id))) throw new Error();
      close();
      showToast(`已复制${label}`);
    } catch {
      showToast('复制失败，请重试');
    }
  }
  return (
    <>
      <Header
        title={title}
        subtitle={subtitle}
        back
        fitTitle={label === '考试ID'}
        onTitleLongPress={() => setVisible(true)}
      />
      {visible && (
        <Portal>
          <Dialog visible onDismiss={close}>
            <Dialog.Title>{label}</Dialog.Title>
            <Dialog.Content>
              <Text variant="bodyLarge">{id ?? unavailable ?? `暂无${label}`}</Text>
            </Dialog.Content>
            <Dialog.Actions>
              <Button disabled={!id} onPress={copy}>
                复制
              </Button>
              <Button onPress={close}>关闭</Button>
            </Dialog.Actions>
          </Dialog>
        </Portal>
      )}
    </>
  );
}
