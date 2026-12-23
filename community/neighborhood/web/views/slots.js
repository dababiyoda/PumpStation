/** Shared extension points, so one view never has to import another. */

/** Actions inside a private conversation: { icon, en, es, run({ person, thread }) } */
export const chatActions = [];
/** How a card in a conversation is drawn: cards[kind] = (card) => Node */
export const cards = {};
/** Actions on someone's profile: { icon, en, es, run(person), when?(person) } */
export const profileActions = [];
/** Sections on someone's profile: (profile) => Node | null */
export const profileParts = [];
/** Above the feed, at most one shown: () => Node | null */
export const feedTop = [];
/** Advice under the pay while someone writes a post: (form, { side }) => Node | null. Read fields with form.elements; listen for 'input'. */
export const postHints = [];
