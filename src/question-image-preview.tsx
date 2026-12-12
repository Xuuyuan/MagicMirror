import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import {
  ProviderError,
  type AnswerSheet,
  type ExamResult,
  type QuestionScore,
  type SubjectDetail,
} from './domain/models';
import type { QuestionImageKind } from './question-score-groups';
import { httpImageUrl, scopedImageHeaders } from './domain/image-uri';
import { withAccount } from './services/accounts';
import { accountQueryKeys } from './services/queries';
import { archivedSheetMessage } from './services/sheet-messages';
import { SheetArchiveNotice } from './sheet-archive';
import { SheetViewerModal } from './sheet-image';
import { Card, ErrorCard, LoadingState } from './ui';

export interface QuestionImageSelection {
  question: QuestionScore;
  kind: QuestionImageKind;
}
export function QuestionImagePreview({
  selection,
  accountId,
  revision,
  examId,
  subjectId,
  subjectName,
  reportId,
  headers,
  onDismiss,
  onLongPress,
}: {
  selection?: QuestionImageSelection;
  accountId: string;
  revision?: string;
  examId: string;
  subjectId: string;
  subjectName?: string;
  reportId?: string;
  headers?: Record<string, string>;
  onDismiss: () => void;
  onLongPress: (sheet: AnswerSheet) => void;
}) {
  const queryClient = useQueryClient();
  const [archiveFailure, setArchiveFailure] = useState<{
    selection: QuestionImageSelection;
    sheets: AnswerSheet[];
  }>();
  const query = useQuery({
    queryKey: [
      'account',
      accountId,
      revision,
      'question-images',
      examId,
      subjectId,
      reportId,
      selection?.question.id,
      selection?.kind,
    ],
    enabled: !!selection && !!revision,
    staleTime: 0,
    queryFn: async ({ signal }): Promise<AnswerSheet[]> => {
      if (!selection) throw new ProviderError('NOT_FOUND', '请选择题目');
      const { question, kind } = selection;
      if (kind === 'student')
        return withAccount(
          accountId,
          async (provider, session, requestSignal) => {
            if (provider.getQuestionAnswerSheets) {
              const cached = queryClient.getQueryData<ExamResult>(
                accountQueryKeys.result(accountId, revision, examId, reportId),
              );
              const detail = queryClient.getQueryState<SubjectDetail>(
                accountQueryKeys.subject(accountId, revision, examId, subjectId, reportId),
              );
              const cachedSubject =
                detail?.status === 'success' &&
                detail.fetchStatus === 'idle' &&
                !detail.isInvalidated &&
                Date.now() - detail.dataUpdatedAt < 60_000
                  ? detail.data
                  : undefined;
              const sheets = await provider.getQuestionAnswerSheets(
                session,
                examId,
                subjectId,
                question.id,
                cached,
                { signal: requestSignal, reportId, cachedSubject },
              );
              if (!sheets.length) throw new ProviderError('NOT_FOUND', '平台未提供此题作答区域');
              return sheets;
            }
            if (!provider.getQuestionAnswerSheet)
              throw new ProviderError('UNSUPPORTED', '平台未提供逐题作答图片');
            return [
              await provider.getQuestionAnswerSheet(session, examId, subjectId, question.id, {
                signal: requestSignal,
                reportId,
              }),
            ];
          },
          signal,
          revision,
        );
      const url =
        kind === 'answer'
          ? question.providerContext?.correctAnswer
          : question.providerContext?.testImage;
      if (!url || !httpImageUrl(url)) throw new ProviderError('NOT_FOUND', '平台未提供此题图片');
      const requestHeaders = scopedImageHeaders(url, headers);
      return [
        {
          subject: question.label,
          subjectId,
          url,
          watermarked: false,
          headers: requestHeaders,
          ...(!requestHeaders &&
          question.providerContext?.downloadImageWithoutCredentials === 'true'
            ? { downloadWithoutCredentials: true }
            : {}),
        },
      ];
    },
  });
  if (!selection || !revision) return null;
  // 重新打开本人作答时等待本次核验，避免在权限错误前短暂显示上次的图。
  const sheets =
    query.error || (selection.kind === 'student' && query.fetchStatus !== 'idle')
      ? undefined
      : query.data;
  const archived = archiveFailure?.selection === selection && archiveFailure.sheets === sheets;
  function dismissPreview() {
    setArchiveFailure(undefined);
    onDismiss();
  }
  // 小题作答图被平台归档时不再打开空白的全屏图片区域，直接显示归档说明与恢复入口。
  if (sheets?.length && archived && selection.kind === 'student')
    return (
      <Modal transparent visible onRequestClose={dismissPreview} statusBarTranslucent>
        <View
          style={{
            flex: 1,
            justifyContent: 'center',
            padding: 24,
            backgroundColor: 'rgba(0,0,0,0.6)',
          }}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={dismissPreview}
            accessibilityRole="button"
            accessibilityLabel="关闭归档提示"
          />
          <View onStartShouldSetResponder={() => true}>
            <Card>
              <SheetArchiveNotice
                accountId={accountId}
                revision={revision}
                examId={examId}
                subjectId={subjectId}
                retry={dismissPreview}
                retryText="关闭"
              />
            </Card>
          </View>
        </View>
      </Modal>
    );
  if (sheets?.length)
    return (
      <SheetViewerModal
        sheets={sheets}
        subjectName={subjectName}
        kind="答题详情"
        cacheAccountId={accountId}
        onDismiss={dismissPreview}
        onLongPress={onLongPress}
        onImageError={(message) => {
          if (selection.kind === 'student' && message === archivedSheetMessage)
            setArchiveFailure({ selection, sheets });
        }}
      />
    );
  return (
    <Modal transparent visible onRequestClose={dismissPreview} statusBarTranslucent>
      <View
        style={{
          flex: 1,
          justifyContent: 'center',
          padding: 24,
          backgroundColor: 'rgba(0,0,0,0.6)',
        }}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={dismissPreview}
          accessibilityRole="button"
          accessibilityLabel="关闭图片预览"
        />
        <View onStartShouldSetResponder={() => true}>
          {query.error ? (
            <ErrorCard error={query.error} retry={() => void query.refetch()} />
          ) : (
            <Card>
              <LoadingState label="正在获取作答图片…" />
            </Card>
          )}
        </View>
      </View>
    </Modal>
  );
}
