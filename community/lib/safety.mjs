// Only a local operator with the private lab files can change the stop.
// None of these controls are registered as web commands. Pausing commitments
// preserves existing claims, remedies, refunds, savings withdrawals and review.
const remedies = new Set([
  'gig.submit',
  'gig.approve',
  'gig.expire',
  'gig.cancel',
  'gig.dispute',
  'gig.resolve',
  'gig.appeal',
  'proof.revoke',
  'crew.decline',
  'crew.submit',
  'crew.expire',
  'crew.resolve',
  'crew.pay',
  'crew.appeal',
  'crew.dispute',
  'deal.decline',
  'event.withdraw',
  'event.decline',
  'event.cancel',
  'event.refund',
  'event.present',
  'event.checkin',
  'event.scan',
  'machine.stop',
  'machine.fail',
  'machine.report',
  'machine.cancel',
  'meet.revoke',
  'challenge.pause',
  'challenge.decline',
  'challenge.leave',
  'challenge.expire',
  'asset.withdraw',
  'asset.expire',
  'asset.return',
  'play.expire',
  'group.expire',
  'save.withdraw',
  'pos.refund',
  'pos.cancel',
  'pos.close',
]);
export function checkStop(s, command) {
  if (s.paused && !remedies.has(command.type))
    throw Error('New commitments paused. Existing work and review remain open.');
}

export function changeStop(db, pin, version, operation, key) {
  if (!['pause', 'resume'].includes(operation) || pin !== db.fingerprint)
    throw Error('Check operation and pinned issuer.');
  return db.commit(
    { version, actor: 'local-operator', key, command: { type: 'lab.' + operation } },
    (s) => {
      if ((operation === 'pause') === Boolean(s.paused)) throw Error('Already in this state.');
      s.paused = operation === 'pause';
      return { ref: 'community' };
    }
  );
}
