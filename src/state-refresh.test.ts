import { expect, test } from 'vitest';
import { inferRefreshScope } from './state-refresh';

test.each([
  ['/notes'], ['/notes/1', 'DELETE'], ['/tasks'], ['/tasks/1', 'PATCH'],
  ['/profile', 'PATCH'], ['/learning/guided'], ['/review-items/1'],
  ['/bookmarks/1'], ['/resource-clicks'], ['/notifications/read'], ['/events'],
  ['/remediation'], ['/plans/apply'], ['/plans/reconcile'], ['/studio/rest'],
  ['/studio/resume'], ['/studio/quizzes/1/answers'], ['/studio/quizzes/1/hint'],
  ['/studio/attempts/1/dispute'], ['/quizzes/1/answers'], ['/quizzes/1/hint'],
  ['/learning/items/1/assist'], ['/chats'], ['/chats/1', 'PATCH'], ['/chats/1', 'DELETE'],
  ['/chats/1/teaching'], ['/chats/1/save-summary'], ['/chats/1/stop'],
  ['/tutor-memory/1'], ['/calculator'], ['/wrong/1', 'PATCH'],
])('%s updates only the student record', (path: string, method?: string) => {
  expect(inferRefreshScope(path, method)).toEqual({ student: true, billing: false, catalog: false });
});

test.each([
  '/billing/orders/1/pay', '/admin/billing/users/1', '/studio/quizzes',
  '/studio/quizzes/1/submit', '/wrong/1/analyse', '/wrong/1', '/plans/explain',
  '/learning/attempts/1/appeal', '/quizzes/1/submit', '/reset', '/chats/1/messages',
  '/admin/content/maths-quadratic/1/review', '/admin/content/maths-quadratic/x/publish', '/unknown',
])('%s refreshes billing and student state without fetching the catalog', path => {
  expect(inferRefreshScope(path)).toEqual({ student: true, billing: true, catalog: false });
});

test('publishing a version refreshes the catalog and student state', () => {
  expect(inferRefreshScope('/admin/content/maths-quadratic/1/publish'))
    .toEqual({ student: true, billing: false, catalog: true });
});
