import { useState } from 'react';
import { View } from 'react-native';
import { Button, Menu, Text, useTheme } from 'react-native-paper';
import { useAppStore } from './state/app';
import { gradeDisplayOptions, isGradeDisplayMode } from './services/score-display';
import { bentoTokens, radius, spacing } from './theme';
import { Card } from './ui';

export function ScoreDisplaySettings() {
  const tokens = bentoTokens(useTheme());
  const showAbsent = useAppStore((state) => state.showAbsentSubjects);
  const setShowAbsent = useAppStore((state) => state.setShowAbsentSubjects);
  const showExamStudentName = useAppStore((state) => state.showExamStudentName);
  const setShowExamStudentName = useAppStore((state) => state.setShowExamStudentName);
  const gradeDisplay = useAppStore((state) => state.septnetGradeDisplay);
  const setGradeDisplay = useAppStore((state) => state.setSeptnetGradeDisplay);
  const [openMenu, setOpenMenu] = useState<'absent' | 'student' | 'grade' | null>(null);
  const visibilitySettings = [
    {
      id: 'absent',
      title: '显示缺考科目',
      description: '仅影响部分平台中明确标记有缺考的科目',
      value: showAbsent,
      setValue: setShowAbsent,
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
          <Menu
            anchorPosition="bottom"
            visible={openMenu === setting.id}
            onDismiss={() => setOpenMenu(null)}
            anchor={
              <Button
                mode="outlined"
                icon="chevron-down"
                style={{ borderRadius: radius.md, marginTop: 4 }}
                contentStyle={{ flexDirection: 'row-reverse', justifyContent: 'space-between' }}
                labelStyle={{ flex: 1, textAlign: 'left' }}
                accessibilityLabel={`${setting.title}：${setting.value ? '显示' : '隐藏'}`}
                onPress={() => setOpenMenu(openMenu === setting.id ? null : setting.id)}
              >
                {setting.value ? '显示' : '隐藏'}
              </Button>
            }
          >
            {[
              { value: true, label: '显示' },
              { value: false, label: '隐藏' },
            ].map((option) => (
              <Menu.Item
                key={option.label}
                title={option.label}
                leadingIcon={setting.value === option.value ? 'check' : undefined}
                onPress={() => {
                  setting.setValue(option.value);
                  setOpenMenu(null);
                }}
              />
            ))}
          </Menu>
        </View>
      ))}
      <View style={{ gap: spacing.xs }}>
        <Text variant="labelLarge">七天学堂-等第显示方式</Text>
        <Text variant="bodySmall" style={{ color: tokens.textMuted }}>
          统一作用于总分、科目卡片与单科详情的等第徽标
        </Text>
        <Menu
          anchorPosition="bottom"
          visible={openMenu === 'grade'}
          onDismiss={() => setOpenMenu(null)}
          anchor={
            <Button
              mode="outlined"
              icon="chevron-down"
              style={{ borderRadius: radius.md, marginTop: 4 }}
              contentStyle={{ flexDirection: 'row-reverse', justifyContent: 'space-between' }}
              labelStyle={{ flex: 1, textAlign: 'left' }}
              accessibilityLabel="七天学堂-等第显示方式"
              onPress={() => setOpenMenu(openMenu === 'grade' ? null : 'grade')}
            >
              {gradeDisplayOptions.find((option) => option.mode === gradeDisplay)?.label}
            </Button>
          }
        >
          {gradeDisplayOptions.map((option) => (
            <Menu.Item
              key={option.mode}
              title={option.label}
              leadingIcon={gradeDisplay === option.mode ? 'check' : undefined}
              onPress={() => {
                if (isGradeDisplayMode(option.mode)) setGradeDisplay(option.mode);
                setOpenMenu(null);
              }}
            />
          ))}
        </Menu>
      </View>
    </Card>
  );
}
