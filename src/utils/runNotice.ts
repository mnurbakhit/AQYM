export type MainSection =
  | 'editor'
  | 'workflows'
  | 'ai_builder'
  | 'templates'
  | 'executions'
  | 'insights'
  | 'credentials'
  | 'support'
  | 'profile'
  | 'super_admin';

export interface RunNoticeState {
  type: 'success' | 'error';
  text: string;
  section?: MainSection;
  workflowId?: string;
}

export function shouldDisplayRunNotice(
  notice: RunNoticeState | null | undefined,
  currentSection: MainSection,
  activeWorkflowId?: string | null
): boolean {
  if (!notice) return false;
  if (currentSection === 'editor') {
    if (notice.section && notice.section !== 'editor') return false;
    if (notice.workflowId && activeWorkflowId && notice.workflowId !== activeWorkflowId) return false;
    return true;
  }
  if (notice.section === 'editor') return false;
  if (notice.section && notice.section !== currentSection) return false;
  if (!notice.section && notice.workflowId) return false;
  return true;
}

export function clearEditorRunNotice(prev: RunNoticeState | null): RunNoticeState | null {
  if (!prev) return null;
  if (prev.section === 'editor' || Boolean(prev.workflowId)) return null;
  return prev;
}
