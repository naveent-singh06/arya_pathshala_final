import { useContent, useIsAdmin } from '../../cms/hooks';
import { canUseLocalPreview, useLocalPreview } from '../../cms/localPreview';
import { useHubProgress, useEnrollments } from '../../cms/userData';
import { useLearn } from '../../components/learn/LearnContext';

/** Published content plus this student's own progress and joined batches, shared by the Hub, My Courses, Batches and the dashboard. */
export default function useHubData() {
  const { user } = useLearn();
  const content = useContent({ admin: false, deferQuestions: true });
  const prog = useHubProgress(user ? user.uid : null);
  const enr = useEnrollments(user ? user.uid : null);
  const isAdmin = useIsAdmin();
  const preview = useLocalPreview(canUseLocalPreview(content.status !== 'unconfigured', typeof window !== 'undefined' ? window.location.hostname : ''));
  if (preview) return { status: 'ready', error: '', reload: content.reload, value: preview };
  return {
    status: content.status, error: content.error, code: content.code, reload: content.reload,
    value: { data: content.data, questionsDeferred: true, user, isAdmin, progress: prog.progress, progressActions: prog.actions, progressError: prog.error, enrolled: enr.enrolled, enroll: enr.enroll, leave: enr.leave },
  };
}
