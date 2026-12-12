import { beginProposal, signCard } from './actions';
import { fail, type Adapter, type Binding } from './contracts';
import { operationSignal } from './operation';
import { readAssignmentSubmissionPreview } from './assignmentSubmission';
export { parseAssignmentSubmissionRequest } from './assignmentSubmission';

/** Deterministic: only explicit user text reaches this path; no model is invoked. */
export async function prepareAssignmentSubmission(options: {
  binding: Binding; adapter: Adapter; secret: string; writes: boolean; now: number; request: unknown;
}) {
  if (!options.writes) return fail('ASSISTANT_WRITE_UNAVAILABLE', 403);
  const args = await readAssignmentSubmissionPreview(options.binding, options.adapter, options.request, options.now);
  operationSignal()?.throwIfAborted();
  const seq = beginProposal(options.binding, options.now);
  return {
    answer: '請核對作業與繳交內容。',
    steps: [{ name: 'assignment_submission_preview', status: 'ok', summary: '已核對課程、作業及目前繳交狀態。' }],
    cards: [signCard(options.binding, 'propose_assignment_submission', args, 0, options.secret, options.now, seq)],
  };
}
