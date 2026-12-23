// Local fixtures only. Never read or update the user's notifications.
const samples = [
  ['comment_mention', 'Maya Chen mentioned you', 'Can you check the new filing date?', 1],
  ['document_shared', 'Document shared', 'Alex shared the revised engagement letter.', 5],
  ['comment_mention', 'Sam Rivera mentioned you', 'The exhibits are ready for review.', 8],
  ['approval_requested', 'Approval requested', 'Review the settlement letter before it goes out.', 26],
  ['comment_mention', 'Maya Chen mentioned you', 'I added the remaining attachments.', 39],
  ['document_shared', 'Document shared', 'Alex shared the signed agreement.', 72],
  ['automation_run_failed', 'Calendar sync paused', 'Reconnect your account to resume syncing.', 180],
  ['task_due', 'Task due tomorrow', 'Prepare the witness list for the hearing.', 1500]
].map(([type, title, body, age], i) => ({
  id: String(i + 1), type, title, body, read: i >= 4,
  created_at: new Date(Date.now() - age * 60000).toISOString()
}));
window.api = {
  isAuthenticated: () => true,
  getNotifications: async unread => ({
    notifications: samples.filter(n => !unread || !n.read),
    unread_count: samples.filter(n => !n.read).length
  }),
  markNotificationRead: async () => {},
  markAllNotificationsRead: async () => {}
};
const panel = document.querySelector('lex-notification-panel');
function popups() {
  for (const n of samples.slice(0, 5).reverse()) {
    const detail = LanaNotifications.describe(n);
    Lex.Toast.show(detail.message, detail.type, { ...detail, duration: 0, groupKey: LanaNotifications.key(n) });
  }
}
function openPanel() {
  document.querySelectorAll('.lex-toast-close').forEach(button => button.click());
  panel.open();
}
const query = new URLSearchParams(location.search);
const theme = document.documentElement.dataset;
theme.lexTheme = query.has('dark') ? 'dark' : 'light';
document.querySelector('#show').onclick = popups;
document.querySelector('#bell').onclick = openPanel;
document.querySelector('#theme').onclick = () => { theme.lexTheme = theme.lexTheme === 'dark' ? 'light' : 'dark'; };
if (query.has('popups')) popups();
else openPanel();
