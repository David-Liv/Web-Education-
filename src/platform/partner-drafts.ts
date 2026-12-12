// Local, text-only drafts for the Partner Tutor studio (chapter transcripts and the merged
// manuscript) so a page reload does not lose a tutor's corrections. Audio is never stored.
import type { ChapterTranscripts } from '../partner-studio';
import type { TutorDelivery } from '../tutors';
import { persistentStorage } from './storage';

export interface PartnerLocalDraft {
  transcripts: ChapterTranscripts;
  manuscript: string;
  delivery: TutorDelivery;
}

const key = (partnerId: string, topicId: string) => `hokse.partner-draft.${partnerId}.${topicId}`;
const empty = (): PartnerLocalDraft => ({ transcripts: {}, manuscript: '', delivery: 'chat' });

export function loadPartnerDraft(partnerId: string, topicId: string): PartnerLocalDraft {
  try {
    const raw = persistentStorage.get(key(partnerId, topicId));
    if (!raw) return empty();
    const parsed = JSON.parse(raw) as Partial<PartnerLocalDraft>;
    return {
      transcripts: parsed.transcripts && typeof parsed.transcripts === 'object' ? parsed.transcripts : {},
      manuscript: typeof parsed.manuscript === 'string' ? parsed.manuscript : '',
      delivery: parsed.delivery === 'pdf-first' ? 'pdf-first' : 'chat',
    };
  } catch {
    return empty();
  }
}

export function savePartnerDraft(partnerId: string, topicId: string, draft: PartnerLocalDraft): void {
  persistentStorage.set(key(partnerId, topicId), JSON.stringify(draft));
}

export function clearPartnerDraft(partnerId: string, topicId: string): void {
  persistentStorage.remove(key(partnerId, topicId));
}

export function partnerTopicsWithLocalWork(partnerId: string): Set<string> {
  const prefix = `hokse.partner-draft.${partnerId}.`;
  return new Set(persistentStorage.keys(prefix).map(k => k.slice(prefix.length)));
}
