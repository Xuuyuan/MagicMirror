import type {
  AcademicYear,
  AnswerSheet,
  AuthSession,
  ClaimCandidate,
  EssayDetail,
  ExamBindingCandidate,
  ExamBindingPreview,
  ExamBindingResult,
  ExamPage,
  ExamResult,
  ExamSummary,
  ProviderCapabilities,
  SearchableExam,
  SheetArchiveState,
  StudentProfile,
  SubjectDetail,
  SubjectStatistic,
  UnclaimedExam,
} from '@/src/domain/models';
export interface ScoreProviderMetadata {
  id: string;
  name: string;
  /** 仅用于平台选择界面的名称补充。 */ remark?: string;
  description: string;
  officialDomain?: string;
  /** 原生 Cookie 容器在本地账号记录之间共享。 */ usesSharedCookieSession?: boolean;
}
export interface ProviderRequestOptions {
  signal?: AbortSignal;
  /** 列表先展示基础字段，附加属性由 getExamExtras 按需补全。 */
  deferExtras?: boolean;
  /** 平台报告选择器中的报告 ID；缺省使用官方第一条报告。 */
  reportId?: string;
  /** 仅供逐题作答定位复用近期解析结果，平台仍须核对当前身份、权限与图源。 */
  cachedSubject?: SubjectDetail;
}
export interface PasswordLoginMethod {
  id: string;
  label: string;
}
export interface OfficialWebLogin {
  url: string;
  allowedOrigins: readonly string[];
  /** Only read official session material. Never read password fields or log messages. */
  script(attemptId: string, credentials?: { login: string; password: string }): string;
  authenticate(payload: unknown): Promise<AuthSession>;
}
export interface ScoreProvider {
  readonly metadata: ScoreProviderMetadata;
  readonly capabilities: ProviderCapabilities;
  authenticate(account: string, password: string): Promise<AuthSession>;
  authenticateWithToken?(token: string): Promise<AuthSession>;
  getProfile(session: AuthSession, options?: ProviderRequestOptions): Promise<StudentProfile>;
  getProfiles?(session: AuthSession, options?: ProviderRequestOptions): Promise<StudentProfile[]>;
  selectProfile?(
    session: AuthSession,
    profileId: string,
    options?: ProviderRequestOptions,
  ): Promise<AuthSession>;
  getExamList(
    session: AuthSession,
    page?: { offset?: number; academicYear?: string },
    options?: ProviderRequestOptions,
  ): Promise<ExamPage>;
  getExamExtras?(
    session: AuthSession,
    examId: string,
    options?: ProviderRequestOptions,
  ): Promise<Pick<ExamSummary, 'isUnion'>>;
  getExamResult(
    session: AuthSession,
    examId: string,
    options?: ProviderRequestOptions,
  ): Promise<ExamResult>;
  logout(session: AuthSession): Promise<void>;
  getAcademicYears?(
    session: AuthSession,
    options?: ProviderRequestOptions,
  ): Promise<AcademicYear[]>;
  readonly webLogin?: OfficialWebLogin;
  /** 官方 H5 页面诊断入口；页面自行执行官方脚本与请求，Provider 只提供短期启动上下文。WebView 使用系统默认 UA 并追加 userAgentSuffix（与官方 WebView 一致）。 */
  getOfficialH5Bootstrap?(session: AuthSession): Promise<{
    url: string;
    userAgentSuffix: string;
    cookie: string;
    userInfo: Record<string, unknown>;
  }>;
  /** 官方 H5 登录入口（对照实验用）：页面自行完成登录与会话创建，不需要 Provider 提供任何凭据。 */
  getOfficialH5LoginEntry?(): { url: string; userAgentSuffix: string };
  /** 用户主动请求平台加载/认领一场考试时调用；平台未提供时保持省略。 */
  loadExam?(session: AuthSession, examId: string, options?: ProviderRequestOptions): Promise<void>;
  getUnclaimedExams?(
    session: AuthSession,
    options?: ProviderRequestOptions,
  ): Promise<UnclaimedExam[]>;
  getClaimCandidates?(
    session: AuthSession,
    examId: string,
    studentCodes: string[],
    options?: ProviderRequestOptions,
  ): Promise<ClaimCandidate[]>;
  claimExam?(
    session: AuthSession,
    examId: string,
    studentCode: string,
    options?: ProviderRequestOptions,
  ): Promise<void>;
  getSearchableExams?(
    session: AuthSession,
    options?: ProviderRequestOptions,
  ): Promise<SearchableExam[]>;
  previewExamBinding?(
    session: AuthSession,
    examId: string,
    studentCode: string,
    options?: ProviderRequestOptions,
  ): Promise<ExamBindingPreview>;
  /** 仅在用户确认 candidate 后调用；实现必须重新核对，且写请求不得自动重放。 */
  bindExam?(
    session: AuthSession,
    candidate: ExamBindingCandidate,
    options?: ProviderRequestOptions,
  ): Promise<ExamBindingResult>;
  /** 可选能力：本人作答的答题卡（扫描件）地址；平台未提供时返回空数组或省略该方法。 */
  getAnswerSheets?(
    session: AuthSession,
    examId: string,
    subjectId: string,
    cachedResult?: ExamResult,
    options?: ProviderRequestOptions,
  ): Promise<AnswerSheet[]>;
  /**
   * 可选能力：查询某个科目图片集的归档状态（仅当平台区分冷/深归档时实现）。
   * 只读；不得由图片加载失败自动触发恢复。
   */
  getSheetArchiveState?(
    session: AuthSession,
    examId: string,
    subjectId: string,
    options?: ProviderRequestOptions,
  ): Promise<SheetArchiveState>;
  /**
   * 可选能力：请求平台恢复已归档图片。调用即产生平台侧副作用，
   * 只能由用户显式点击恢复按钮触发，禁止自动重放。
   */
  restoreSheetArchive?(
    session: AuthSession,
    examId: string,
    subjectId: string,
    options?: ProviderRequestOptions,
  ): Promise<void>;
  /** 可选能力：带分数水印的答题卡（图片上标注各题得分）；与 `getAnswerSheets` 的无水印版相互独立。 */
  getWatermarkedAnswerSheets?(
    session: AuthSession,
    examId: string,
    subjectId: string,
    cachedResult?: ExamResult,
    options?: ProviderRequestOptions,
  ): Promise<AnswerSheet[]>;
  getSubjectDetail?(
    session: AuthSession,
    examId: string,
    subjectId: string,
    cachedResult?: ExamResult,
    options?: ProviderRequestOptions,
  ): Promise<SubjectDetail>;
  /** 可选能力：本科目试卷原卷扫描图（多页）；与答题卡是独立图片集，使用独立查询键。 */
  getPaperImages?(
    session: AuthSession,
    examId: string,
    subjectId: string,
    cachedResult?: ExamResult,
    options?: ProviderRequestOptions,
  ): Promise<AnswerSheet[]>;
  /** 可选能力：作文题干与本人作答扫描图；平台未提供时 answerSheets 为空数组。 */
  getEssayDetail?(
    session: AuthSession,
    examId: string,
    subjectId: string,
    cachedResult?: ExamResult,
    options?: ProviderRequestOptions,
  ): Promise<EssayDetail>;
  /** 可选能力：科目级统计（如参考人数）。懒加载，避免拖慢科目详情；不可用时返回空数组。 */
  getSubjectStatistics?(
    session: AuthSession,
    examId: string,
    subjectId: string,
    cachedResult?: ExamResult,
    options?: ProviderRequestOptions,
  ): Promise<SubjectStatistic[]>;
  /** 按需获取本人主观题作答切图；不批量预取短期链接。 */
  getQuestionAnswerSheet?(
    session: AuthSession,
    examId: string,
    subjectId: string,
    questionId: string,
    options?: ProviderRequestOptions,
  ): Promise<AnswerSheet>;
  /** 本人一道题的全部作答区域，按阅读顺序返回；旧单图能力继续兼容。 */
  getQuestionAnswerSheets?(
    session: AuthSession,
    examId: string,
    subjectId: string,
    questionId: string,
    cachedResult?: ExamResult,
    options?: ProviderRequestOptions,
  ): Promise<AnswerSheet[]>;
  refreshSession?(session: AuthSession): Promise<AuthSession>;
  /** 首项为旧账号与新增账号的默认密码登录通道。 */
  readonly passwordLoginMethods?: readonly PasswordLoginMethod[];
  authenticateWithMethod?(account: string, password: string, method: string): Promise<AuthSession>;
}
