/** Groups that can act together: chat, shared money under rules, proposals, ownership and exit. */
export const GROUP = {
  /** The person's live membership in a group, or undefined. */
  member: (db, group, person) => void [db, group, person],
};
export default { name: 'groups' };
