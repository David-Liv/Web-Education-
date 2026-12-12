export interface RefreshScope {
  student?: boolean;
  billing?: boolean;
  catalog?: boolean;
}

const studentPaths = new Set([
  '/resource-clicks', '/notifications/read', '/events', '/profile', '/remediation',
  '/plans/apply', '/plans/reconcile', '/studio/rest', '/studio/resume',
  '/learning/guided', '/calculator',
]);

export function inferRefreshScope(path: string, method = 'POST'): Required<RefreshScope> {
  if (/^\/admin\/content\/[^/]+\/\d+\/publish$/.test(path)) {
    return { student: true, billing: false, catalog: true };
  }
  const studentOnly = studentPaths.has(path)
    || /^\/(notes|tasks)(\/.*)?$/.test(path)
    || /^\/(bookmarks|review-items|tutor-memory)\/.+/.test(path)
    || /^\/(studio\/)?quizzes\/[^/]+\/(answers|hint)$/.test(path)
    || /^\/studio\/attempts\/[^/]+\/dispute$/.test(path)
    || /^\/learning\/items\/[^/]+\/assist$/.test(path)
    || /^\/chats\/[^/]+\/(teaching|save-summary|stop)$/.test(path)
    || (['POST', 'PATCH', 'DELETE'].includes(method) && /^\/chats(?:\/(?!messages$)[^/]+)?$/.test(path))
    || (method === 'PATCH' && /^\/wrong\/[^/]+$/.test(path));
  return { student: true, billing: !studentOnly, catalog: false };
}
