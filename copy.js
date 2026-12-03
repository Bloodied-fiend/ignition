// Every user-facing string. Modes override pieces of this; tone gets reviewed here.
// Rules: facts and next action only. No !, no emoji, never: failed, should, forgot, lazy, sorry, streak.
export const COPY = {
  taskPlaceholder: 'Task',
  actionPlaceholder: 'Open laptop, pull up the file',
  now: 'Now',
  commit: 'Commit',
  armedIn: m => `Launch in ${m} min`,
  release: 'Release',
  started: 'Started',
  reentryTitle: 'Two minutes.',
  go: 'Go',
  drop: 'Drop it',
  done: 'Done',
  setupStarted: 'Tap Started when the first action is physically done. Not intended. Done.',
  setupInstall: 'Install it: Share, then Add to Home Screen. Open it from the icon.',
  setupOk: 'Got it',
};
