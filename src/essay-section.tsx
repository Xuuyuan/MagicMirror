import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Button, IconButton, Text } from 'react-native-paper';
import type { AnswerSheet, EssayDetail, ReportSection } from './domain/models';
import { ReportSectionBody } from './report-sections';
import { Card } from './ui';

/**
 * 作文卡片默认展开，合并展示作文统计（`placement: 'essay'` 的报告卡片）、题干全文与本人作答入口。
 * 统计来自科目详情，题干与作答图在打开概览时通过 Provider 的 getEssayDetail 加载。
 * 两者互不阻塞：数据缺失时不占位，加载中只在有内容时补一行提示。
 * 作答图不内嵌展示，由按钮直接打开放大查看（放大后可长按保存）。
 */
export function EssaySection({
  essay,
  sections,
  available,
  pending,
  failed,
  onRetry,
  onView,
}: {
  essay?: EssayDetail;
  sections?: ReportSection[];
  available: boolean;
  pending: boolean;
  failed: boolean;
  onRetry: () => void;
  onView: (sheets: AnswerSheet[], index: number) => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const prompt = essay?.prompt;
  const sheets = essay?.answerSheets ?? [];
  const hasContent = !!prompt || sheets.length > 0 || !!sections?.length;
  const loading = pending && !prompt && !sheets.length;
  if (!hasContent && !available) return null;
  const toggle = () => setExpanded((current) => !current);
  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Pressable onPress={toggle} style={{ flex: 1 }}>
          <Text variant="titleMedium" style={{ fontWeight: '700' }}>
            作文
          </Text>
        </Pressable>
        <IconButton
          style={{ marginVertical: 0 }}
          icon={expanded ? 'chevron-up' : 'chevron-down'}
          accessibilityLabel={`${expanded ? '收起' : '展开'}作文`}
          onPress={toggle}
        />
      </View>
      {expanded ? (
        <>
          {sections?.map((section) => (
            <ReportSectionBody key={section.id} section={section} expanded />
          ))}
          {loading ? <Text variant="bodySmall">正在加载作文题干与作答…</Text> : null}
          {available && failed ? (
            <Button onPress={onRetry}>作文详情读取失败，点此重试</Button>
          ) : available && !pending && !prompt && !sheets.length ? (
            <Text variant="bodySmall">平台没有提供作文题干或作答图。</Text>
          ) : null}
          {prompt ? <Text variant="bodyMedium">{prompt}</Text> : null}
          {sheets.map((sheet, index) => (
            <Button
              key={`${sheet.url}-${index}`}
              mode="contained-tonal"
              icon="magnify"
              onPress={() => onView(sheets, index)}
            >
              {sheets.length > 1 ? `查看本人作答（第 ${index + 1} 页）` : '查看本人作答'}
            </Button>
          ))}
        </>
      ) : null}
    </Card>
  );
}
