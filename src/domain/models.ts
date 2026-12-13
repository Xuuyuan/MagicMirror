import { z } from 'zod';
export const capabilitiesSchema = z.object({
  profile: z.boolean(),
  exams: z.boolean(),
  results: z.boolean(),
  ranking: z.boolean(),
  subjectDetails: z.boolean().optional(),
  questionScores: z.boolean().optional(),
  answerSheets: z.boolean().optional(),
});
export type ProviderCapabilities = z.infer<typeof capabilitiesSchema>;
export interface StudentProfile {
  id: string;
  displayName: string;
  schoolName?: string;
  grade?: string;
  selected?: boolean;
  providerContext?: Record<string, string>;
}
export interface AcademicYear {
  id: string;
  label: string;
}
export interface ExamSummary {
  isUnion?: boolean;
  id: string;
  name: string;
  subtitle?: string;
  date?: string;
  /** 考试性质（如「周测」「月考」），平台未给出时由 Provider 兜底为「其它」。 */ category?: string;
  subjectCount?: number;
  hasResult?: boolean;
  availability?: 'unavailable';
}
/** 仅在平台明确提供分页状态时附加，未知时仍按返回的考试推断。 */
export type ExamPage = ExamSummary[] & { hasNextPage?: boolean };
export interface ExamReport {
  id: string;
  name: string;
}
export interface UnclaimedExam {
  id: string;
  name: string;
  date?: string;
  studentCodes: string[];
}
export interface ClaimCandidate {
  studentCode: string;
  url?: string;
}
export interface SearchableExam {
  id: string;
  name: string;
}
export interface ExamBindingCandidate {
  examId: string;
  examName: string;
  studentId: string;
  studentCode: string;
  displayName: string;
  schoolName: string;
  className: string;
}
export type ExamBindingPreview =
  { status: 'ready'; candidate: ExamBindingCandidate } | { status: 'already-bound' };
export type ExamBindingResult = { status: 'bound' | 'already-bound' };
export interface SubjectScore {
  id?: string;
  subject: string;
  score?: number;
  maxScore?: number;
  grade?: string;
  /** 平台明确标记缺考时设置；不能由分数缺失推断。 */ status?: 'absent';
  providerContext?: Record<string, string>;
}
export interface Ranking {
  rank: number;
  total?: number;
  /** 区间排名的上界（如官方下发「1~20」时 rank=1、rankMax=20）；缺省表示精确名次。 */ rankMax?: number;
  label?: string;
  scope?: 'class' | 'grade' | 'group';
  /** 由分数段人数推算的区间名次（非官方精确名次），界面加“（预估）”。 */
  estimate?: boolean;
}
export interface DefeatRate {
  scope: 'class' | 'grade';
  value: number;
}
/** Provider 解释的页面级提示：显示在详情页顶部，用户可关闭，关闭状态按 id 记忆。 */
export interface ProviderNotice {
  id: string;
  text: string;
}
export interface ExamResult {
  isUnion?: boolean;
  grade?: string;
  gradePercentile?: string;
  defeatRates?: DefeatRate[];
  examId: string;
  /** 当 examId 是内部查询键时，由 Provider 提供可展示的原始考试 ID。 */
  displayExamId?: string;
  examName: string;
  /** True when the Provider only supplied a generic display name. */ examNameIsFallback?: boolean;
  subjects: SubjectScore[];
  totalScore?: number;
  originalTotalScore?: number;
  maxTotalScore?: number;
  /** 与原始总分同口径的卷面满分。 */ originalMaxTotalScore?: number;
  /** 参加该场考试的考生人数。 */ participantCount?: number;
  statistics?: SubjectStatistic[];
  /** 页面级提示（如联考等第口径说明）。 */ notice?: ProviderNotice;
  ranking?: Ranking;
  rankings?: Ranking[];
  publishedAt?: string;
  /** ID of the report whose scores this result contains. */
  resolvedReportId?: string;
  reports?: ExamReport[];
  reportSections?: ReportSection[];
}
/** 原图上的归一化区域；sourceAspectRatio 用于拒绝方向或模板不匹配的图片。 */
export interface ImageRegion {
  x: number;
  y: number;
  width: number;
  height: number;
  sourceAspectRatio?: number;
}
export interface AnswerSheet {
  subject: string;
  subjectId?: string;
  url: string;
  watermarked: boolean;
  headers?: Record<string, string>;
  /** 下载到本地后预览，避免原生图片组件自动附带平台 Cookie。 */
  downloadWithoutCredentials?: boolean;
  /** 只有已确认可公开分享的图片地址才允许复制。 */
  shareableUrl?: boolean;
  region?: ImageRegion;
}
/**
 * 平台侧图片归档状态：cold 可自助恢复，deep 只能联系平台客服。
 * restoring 仅对 cold 有意义，来自平台恢复状态接口。
 */
export interface SheetArchiveState {
  tier: 'cold' | 'deep';
  restoring: boolean;
  /** 平台下发的预计剩余恢复秒数；仅在 restoring 时可能出现。 */
  remainingSeconds?: number;
}
/** 作文：题干全文与本人作答扫描图；平台未提供时 answerSheets 为空数组。 */
export interface EssayDetail {
  prompt?: string;
  answerSheets: AnswerSheet[];
}
export interface SubjectStatistic {
  scope: string;
  averageScore?: number;
  participantCount?: number;
  rank?: number;
  /** 区间排名上界：与 rank 组成名次范围（如 164~211）。 */ rankMax?: number;
  /** 估算值：界面在标签上加「（预估）」，表示不是平台下发的精确名次。 */ estimate?: boolean;
}
export interface SubjectAnalysisItem {
  label: string;
  values: Record<string, string>;
  scoreBreakdown?: {
    score?: number;
    maxScore?: number;
    grade?: string;
    benchmarks: { label: string; score: number }[];
  };
}
/** Provider 已解释字段含义；UI 只负责展示，不识别平台字段。 */
export interface RadarReport {
  scale?: { min: number; max: number; reference?: number };
  axes: string[];
  series: { label: string; values: (number | null)[] }[];
}
export interface ReportSection {
  id: string;
  title: string;
  /** 分区归属：界面把同一分区的报告卡片并入该功能卡片展示（当前仅 `essay`）；缺省时作为独立报告卡片。 */ placement?: 'essay';
  items?: SubjectAnalysisItem[];
  itemGroups?: { label: string; columns: { key: string; label: string }[] }[];
  distributions?: DistributionGroup[];
  radar?: RadarReport;
  notes?: string[];
  notesPosition?: 'bottom' | 'before-items';
  /** 说明随明细一起展开收起。 */ collapseNotes?: boolean;
  highlightColumns?: 2 | 3;
  highlightRows?: number[];
  highlights?: { label: string; value: string; unit?: string }[];
  comparisonMetric?: '得分率' | '超过比例';
  comparisons?: { label: string; series: { label: string; percent: number }[] }[];
}
/** percent 使用 0–100 刻度；无法解释的原值只显示 value，不绘制条形。 */
export interface DistributionGroup {
  id: string;
  title: string;
  layout: 'options' | 'bars';
  /** 标题里“N 题”的单位；设为空字符串时不显示计数（用于分数分布等非题目维度）。 */
  unitLabel?: string;
  questions: {
    label: string;
    bins: {
      label: string;
      value: string;
      percent?: number;
      highlight?: boolean;
    }[];
  }[];
}
export interface QuestionScore {
  stepScores?: { label: string; score: number }[];
  questionType?: string;
  difficultyLabel?: string;
  id: string;
  label: string;
  score?: number;
  maxScore?: number;
  children?: QuestionScore[];
  providerContext?: Record<string, string>;
  /** 题目类型：objective=客观题（带作答与正确答案），subjective=主观题。平台未区分时缺省。 */ kind?:
    'objective' | 'subjective';
  /** 我的作答（客观题）。 */ myAnswer?: string;
  /** 正确答案（客观题）。 */ answer?: string;
}
export interface QuestionScoreSummary {
  kind: 'objective' | 'subjective';
  score: number;
  maxScore: number;
  inferred?: boolean;
}
export interface SubjectDetail {
  subjectId: string;
  /** 当 subjectId 是组合查询键时使用平台原始科目 ID。 */
  displaySubjectId?: string;
  subject: string;
  score?: number;
  /** 科目原始卷面分；平台明确提供或可由完整逐题得分合计时设置。 */
  originalScore?: number;
  maxScore?: number;
  grade?: string;
  defeatRates?: DefeatRate[];
  providerContext?: Record<string, string>;
  statistics?: SubjectStatistic[];
  chapterAnalysis?: SubjectAnalysisItem[];
  abilityAnalysis?: SubjectAnalysisItem[];
  abilityScoreAnalysis?: SubjectAnalysisItem[];
  questions?: QuestionScore[];
  questionScoreSummaries?: QuestionScoreSummary[];
  answerSheets?: AnswerSheet[];
  reportSections?: ReportSection[];
  questionNotice?: string;
}
export interface LocalAccount {
  id: string;
  revision: string;
  label: string;
  providerId: string;
  login: string;
  authMode?: 'password' | 'token' | 'webview';
  loginMethod?: string;
  password?: string;
  session?: AuthSession;
  selectedProfile?: StudentProfile;
  academicYear?: string;
}
export interface AuthSession {
  providerId: string;
  accountId: string;
  accessToken: string;
  expiresAt?: number;
  providerContext?: Record<string, string>;
}
export type ProviderErrorCode =
  | 'INVALID_CREDENTIALS'
  | 'SESSION_EXPIRED'
  | 'NETWORK'
  | 'NOT_FOUND'
  | 'UNSUPPORTED'
  | 'RESTRICTED'
  | 'UNKNOWN';
export class ProviderError extends Error {
  constructor(
    public readonly code: ProviderErrorCode,
    message: string,
    public readonly retryable = false,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}
