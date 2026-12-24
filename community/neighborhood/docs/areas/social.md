# People, conversations, safety and local alerts

## What it does

- **Profiles** list finished deals as counts: how many, for how many people, how many came back, how often the money was set aside first, and how the work was shown. There is no score and nothing about price, so working for less improves nothing. Someone new is shown as new, with no warning attached. Agents and devices name who answers for them. You see your own page exactly as others do.
- **People tools**: follow privately, save, share a link that opens with no account, invite, ask in public, recommend, reply, and rehire with the same terms filled in.
- **Conversations** between two people, with cards for posts and deals. Public questions, private messages and dispute statements stay in separate places. A message never changes a deal.
- **Safety**: report a post, person, message, question or recommendation. A person decides with a written reason, and a different person hears the appeal.
- **Local alerts** (PS-LOCAL-ALARM): save a search by place, distance, kind, pay or remote. For each funded post, everyone who has alerts on gets one recorded decision with a plain reason, told or not.
- **Near you**: the same posts as a list or as a drawing with no outside map service, plus a low-data mode remembered on the phone.

## Rules it enforces

- Only a party to a finished deal can recommend the other, once per deal. A person cannot recommend an organization they belong to, and those deals are left out of the counts.
- A first message to someone new is one message of up to 400 characters with no link or email address, to at most 5 new people a day. Public questions: 3 waiting on one post, 20 a day.
- A block closes messages, claims, invitations, new terms and recommendations both ways. The other person gets the same words as from anyone who is not taking new contact. A deal under way keeps its messages, proof, dispute, appeal and payment.
- Reports never limit anyone by themselves, however many arrive. The only automatic hold is on a funded post that asks the worker to pay first. It ends when the words change, a person decides, or 24 hours pass.
- Reports are due within 48 hours and appeals within 72. An appeal nobody answers ends in favor of the person limited, and a second answer can only be lighter. A limited account keeps its deals and money.
- Text that asks for payment first, payment outside, or the refund of an overpayment, or that excludes people unfairly, gets a warning with the reason. It stops nobody.
- Alerts are opt-in, wait for money to be set aside, respect quiet hours in the person's own time zone and a daily cap, and arrive once per person per post. When the place fills, unread alerts say so. The poster sees counts only, and any count under 5 is shown as "fewer than 5", so posting twice cannot locate one person.

## How it fails and recovers

- The alert run works in batches. Each batch commits with its own place in the list, so a crash between batches, or after a batch lands but before it is marked done, continues without a second alert.
- If a job fills halfway through a run, the people not yet reached are recorded as "already filled" and are not interrupted.
- With no signal, a message waits on the phone, says so, and is sent once.
- Two people who write at the same moment share one conversation.

## Check it yourself

Run from the repository root.

| Claim | Command |
| --- | --- |
| Alerts, crash, last place, widening | `node --test community/neighborhood/test/accept/ps-local-alarm.test.mjs` |
| Profiles, messages, blocks, reports, appeals, limits | `node --test community/neighborhood/test/accept/social.test.mjs` |
| The whole journey on four screens, in two languages, with accessibility checks | `node --test community/neighborhood/test/browser/social.browser.mjs` |
| Who wins contested work | `node community/neighborhood/bench/fairness.mjs --seed 7` |
| Alert speed | `node community/neighborhood/bench/alarm.mjs --people 10000` |

## Measured

**Alerts, 10,000 people with saved searches**, one shared 4-core machine, a real database file: 3.8 seconds when the machine was fairly quiet and 7.1 when other test suites were running on it. The longest batch took 116 and 257 ms. Taking the job and marking every alert as filled took 58 and 158 ms.

**Low data**: with the list open while 10 posts opened and closed, the phone downloaded 23 KB instead of 262 KB. The first visit is about 260 KB either way, mostly the app itself. Measured once by hand; the browser test checks the behavior, not the bytes.

**Fair access. This is a simulation, not a study of real people.** Seed 7, ten towns of 400 people, 30 jobs a day for 30 days. The script prints its assumptions about phones, screen readers and habits. 1.00 is an equal chance.

| Rule | Fast phone | Slow phone | Screen reader | New account | Weak signal | Useless alerts a day | Told no a day |
| --- | --- | --- | --- | --- | --- | --- | --- |
| First to answer | 1.69 | 0.48 | 0.41 | 0.58 | 0.28 | 3.74 | 0 |
| 10-minute draw | 1.13 | 0.94 | 0.92 | 0.97 | 0.71 | 2.16 | 0.50 |
| 30-minute draw | 1.04 | 0.99 | 0.99 | 1.07 | 0.80 | 0.89 | 0.93 |
| Rotation, 10 minutes | 1.06 | 0.99 | 0.98 | 0.98 | 0.95 | 2.16 | 0.50 |

A useless alert is for work already gone when it is opened. Telling everyone about every job would send 30 a day each, 86% of them not asked for. Saved searches send 4.3, none of that kind.

**Recommendation:** a 30-minute draw when work starts three hours or more from now, a 10-minute draw when it is sooner, and first to answer only when it starts within the hour or the poster asks for it. The cost is a 30-minute wait instead of about 2, and about one "no" a day per person. Rotation spreads work best, but one quick person with five new accounts wins 73% of the jobs they answer, so it should wait until one person can hold only one account. In a town of 60 every rule was close to fair.

The posting form still starts on "first to answer" and has no field for the length of the draw. Both are open decisions for the owner of that form.

## Simulated or missing, and what a live version needs

- Alerts appear inside the app only. Live needs a push or text provider, consent, and measured delivery.
- Reviewers are test accounts. The time limits run, but nobody is on duty. Live needs trained reviewers in both languages.
- One person can open several accounts. Live needs a check that prevents it before counts and draws can be relied on.
- Warnings match word patterns in English and Spanish. They miss new wording and can be wrong.
- What people write is not translated. Its language is marked, so a screen reader can pronounce it.
- Accessibility was checked with an automated tool and by keyboard, not by people who use screen readers. The fair-access rules also need a trial with real people.
- Private messages need a published privacy policy and a process for legal requests.
