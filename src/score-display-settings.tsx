import { useState } from 'react';
import { View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { InlineSelect } from './inline-select';
import { useAppStore } from './state/app';
import { gradeDisplayOptions } from './services/score-display';
import { bentoTokens, spacing } from './theme';
import { Card } from './ui';

export function ScoreDisplaySettings() {
  const tokens = bentoTokens(useTheme());
  const showAbsent = useAppStore((state) => state.showAbsentSubjects);
  const setShowAbsent = useAppStore((state) => state.setShowAbsentSubjects);
  const showSubjectRateComparison = useAppStore((state) => state.showSubjectRateComparison);
  const setShowSubjectRateComparison = useAppStore((state) => state.setShowSubjectRateComparison);
  const showExamStudentName = useAppStore((state) => state.showExamStudentName);
  const setShowExamStudentName = useAppStore((state) => state.setShowExamStudentName);
  const gradeDisplay = useAppStore((state) => state.septnetGradeDisplay);
  const setGradeDisplay = useAppStore((state) => state.setSeptnetGradeDisplay);
  const [openMenu, setOpenMenu] = useState<'absent' | 'subject-rate' | 'student' | 'grade' | null>(
    null,
  );
  const visibilitySettings = [
    {
      id: 'absent',
      title: '显示缺考科目',
      description: '仅影响部分平台中明确标记有缺考的科目',
      value: showAbsent,
      setValue: setShowAbsent,
    },
    {
      id: 'subject-rate',
      title: '显示各科得分率对比',
      value: showSubjectRateComparison,
      setValue: setShowSubjectRateComparison,
    },
    {
      id: 'student',
      title: '在考试界面显示学生名字',
      value: showExamStudentName,
      setValue: setShowExamStudentName,
    },
  ] as const;
  return (
    <Card>
      <Text variant="titleMedium" style={{ fontWeight: '700' }}>
        成绩显示
      </Text>
      {visibilitySettings.map((setting) => (
        <View key={setting.id} style={{ gap: spacing.xs }}>
          <Text variant="labelLarge">{setting.title}</Text>
          {'description' in setting ? (
            <Text variant="bodySmall" style={{ color: tokens.textMuted }}>
              {setting.description}
            </Text>
          ) : null}
          <InlineSelect
            label={setting.value ? '显示' : '隐藏'}
            accessibilityLabel={`${setting.title}：${setting.value ? '显示' : '隐藏'}`}
            value={setting.value}
            options={[
              { value: true, label: '显示' },
              { value: false, label: '隐藏' },
            ]}
            open={openMenu === setting.id}
            onOpenChange={(open) => setOpenMenu(open ? setting.id : null)}
            onSelect={setting.setValue}
            style={{ marginTop: 4 }}
          />
        </View>
      ))}
      <View style={{ gap: spacing.xs }}>
        <Text variant="labelLarge">七天学堂-等第显示方式</Text>
        <Text variant="bodySmall" style={{ color: tokens.textMuted }}>
          统一作用于总分、科目卡片与单科详情的等第徽标
        </Text>
        <InlineSelect
          label={
            gradeDisplayOptions.find((option) => option.mode === gradeDisplay)?.label ??
            '选择显示方式'
          }
          accessibilityLabel="七天学堂-等第显示方式"
          value={gradeDisplay}
          options={gradeDisplayOptions.map((option) => ({
            value: option.mode,
            label: option.label,
          }))}
          open={openMenu === 'grade'}
          onOpenChange={(open) => setOpenMenu(open ? 'grade' : null)}
          onSelect={setGradeDisplay}
          style={{ marginTop: 4 }}
        />
      </View>
    </Card>
  );
}
