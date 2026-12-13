import type { ReactElement } from 'react';
import { QuestionScoreGroups } from '../question-score-groups';
import type { QuestionScore, QuestionScoreSummary } from '../domain/models';
import { flattenQuestions, isWrongQuestion } from '../services/subjects';
import { zhixueQuestionAnswers, zhixueQuestions } from '../providers/zhixue-checksheet';
import { v25QuestionReport } from '../providers/zhixue-v25';

const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup: (element: ReactElement) => string;
}>('react-dom/server');

// 检查实际展示组件的内容；原生布局及触摸操作仍需设备验收。
jest.mock('react-native', () => ({
  FlatList: ({
    data,
    ListHeaderComponent,
    renderItem,
    initialNumToRender,
  }: {
    data: unknown[];
    ListHeaderComponent: ReactElement;
    renderItem: (info: { item: unknown }) => ReactElement;
    initialNumToRender: number;
  }) => (
    <div>
      {ListHeaderComponent}
      {data.slice(0, initialNumToRender).map((item) => renderItem({ item }))}
    </div>
  ),
  View: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
jest.mock('react-native-paper', () => ({
  Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  useTheme: () => ({ colors: { error: 'red' } }),
}));

it('长列表首批仅渲染窗口内题目，折叠时保留页头', () => {
  const items = Array.from({ length: 80 }, (_, index) => ({
    id: String(index),
    label: '题号' + index,
  }));
  const render = (collapsed: boolean) =>
    renderToStaticMarkup(
      <QuestionScoreGroups questions={items} header={<div>成绩概览</div>} collapsed={collapsed} />,
    );
  const expanded = render(false);
  expect(expanded).toContain('题号0');
  expect(expanded).not.toContain('题号79');
  const collapsed = render(true);
  expect(collapsed).toContain('成绩概览');
  expect(collapsed).not.toContain('题号0');
});

const summaries: QuestionScoreSummary[] = [
  { kind: 'objective', score: 4, maxScore: 4 },
  { kind: 'subjective', score: 0, maxScore: 6 },
];
it('智学网分格展示步骤和难度徽标，保留校均并隐藏得分率', () => {
  const row = {
    topicNumber: 1,
    dispTitle: '模拟题',
    score: 2,
    standardScore: 6,
    sectionName: '主观题',
    difficult: '中',
    gradeAvgScore: 3,
    scoreRate: 0.5,
  };
  const sheet = {
    markingTopicDetail: { '1(-1)(1)': '1(甲)', '1(-1)(2)': '' },
    showSingleTopicScore: true,
    sheetDatas: JSON.stringify({
      userAnswerRecordDTO: {
        answerRecordDetails: [
          {
            ...row,
            answerType: 's02Image',
            subTopics: [
              {
                subTopicIndex: -1,
                stepRecords: [
                  { stepNum: 1, score: 0 },
                  { stepNum: 2, score: 2 },
                ],
              },
            ],
          },
        ],
      },
    }),
  };
  const base = zhixueQuestions(sheet).questions;
  const parsed = v25QuestionReport({ answerInfoDTOList: [row] }, base).questions;
  const html = renderToStaticMarkup(<QuestionScoreGroups questions={parsed} />);
  expect(html).toContain('<span>主观题</span><span>校均 3</span><span>中</span>');
  expect(html).toContain('<span>1(甲)</span><span>0分</span>');
  expect(html).toContain('<span>第2步</span><span>2分</span>');
  expect(html.match(/校均/g)).toHaveLength(1);
  expect(html).not.toContain('得分率');
  expect(flattenQuestions(parsed)).toHaveLength(1);
  const changed = v25QuestionReport(
    { answerInfoDTOList: [{ ...row, score: 1, scoreRate: 0.2 }] },
    base,
  );
  expect(changed.questions[0].stepScores).toBeUndefined();
  expect(zhixueQuestions({ ...sheet, showSingleTopicScore: false }).questions).toEqual([]);
});
const questions: QuestionScore[] = [
  { id: 'q1', label: '客观小题', kind: 'objective', score: 4, maxScore: 4 },
  { id: 'q2', label: '主观小题', kind: 'subjective', score: 0, maxScore: 6 },
];
it('renders school averages from modern Zhixue answer data, including a genuine zero', () => {
  const { questions: parsed } = v25QuestionReport({
    answerInfoDTOList: [
      { topicNumber: 1, dispTitle: '虚构小题1', score: 0, standardScore: 4, gradeAvgScore: 0 },
      { topicNumber: 2, dispTitle: '虚构小题2', gradeAvgScore: 2.345 },
      { topicNumber: 3, dispTitle: '虚构小题3' },
    ],
  });
  const html = renderToStaticMarkup(<QuestionScoreGroups questions={parsed} />);
  expect(html).toContain('校均 0');
  expect(html).toContain('校均 2.35');
  expect(html.match(/校均/g)).toHaveLength(2);
});
it('keeps both whole-subject summaries when wrong-only removes a group or all questions', () => {
  const filtered = renderToStaticMarkup(
    <QuestionScoreGroups questions={questions.filter(isWrongQuestion)} summaries={summaries} />,
  );
  expect(filtered).toContain('客观题（4/4）');
  expect(filtered).toContain('主观题（0/6）');
  expect(filtered).not.toContain('客观小题');
  expect(filtered).toContain('主观小题');
  const empty = renderToStaticMarkup(<QuestionScoreGroups questions={[]} summaries={summaries} />);
  expect(empty).toContain('客观题（4/4）');
  expect(empty).toContain('主观题（0/6）');
});
it('does not add group headings for providers without classification or summaries', () => {
  const html = renderToStaticMarkup(
    <QuestionScoreGroups questions={[{ id: 'q1', label: '原有小题' }]} />,
  );
  expect(html).toContain('原有小题');
  expect(html).not.toContain('客观题');
  expect(html).not.toContain('主观题');
});
it('renders the actual zhixue parser output as objective, subjective and unclassified groups', () => {
  const detail = zhixueQuestions({
    showSingleTopicScore: true,
    sheetDatas: JSON.stringify({
      userAnswerRecordDTO: {
        answerRecordDetails: [
          {
            topicNumber: 1,
            dispTitle: '虚构选择题',
            score: 0,
            standardScore: 4,
            answerType: 's01Text',
            answer: 'B',
          },
          {
            topicNumber: 2,
            dispTitle: '虚构解答题',
            score: 2,
            standardScore: 6,
            answerType: 's02Image',
          },
          { topicNumber: 3, dispTitle: '虚构未知题型', score: 1, standardScore: 1 },
          { topicNumber: 4, dispTitle: '仅有得分', score: 2, answerType: 's01Text' },
        ],
      },
      answerSheetLocationDTO: {
        pageSheets: [
          {
            sections: [
              { type: 'SingleChoice', contents: { branch: [{ ixList: [1] }] } },
              { type: 'AnswerQuestion', contents: { branch: [{ ixList: [2] }] } },
            ],
          },
        ],
      },
    }),
  });
  const annotated = zhixueQuestionAnswers(
    detail.questions,
    JSON.stringify({
      typeTopicAnalysis: [
        { topicAnalysisDTOs: [{ topicNumber: 1, answerType: 's01Text', standardAnswer: 'A' }] },
      ],
    }),
  );
  const html = renderToStaticMarkup(
    <QuestionScoreGroups questions={flattenQuestions(annotated.questions)} />,
  );
  expect(html).toMatch(/客观题.*虚构选择题.*仅有得分.*主观题.*虚构解答题.*其它题目.*虚构未知题型/s);
  expect(html).not.toContain('未作答');
  expect(html).toContain('我的答案 B');
  expect(html).toContain('正确答案 A');
});
