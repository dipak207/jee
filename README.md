# JEE Main Mock Tests

A free JEE Main Paper 1 simulator using React, Vite, KaTeX, and Node.js with SQLite. It includes a three-question demo, a full-paper publishing workflow, guest attempts, and worked solutions.

## Run locally

Use Node.js 24 or later. In this repository, run the commands below.

```sh
npm ci
npm run dev -- --demo
```

Open [the local web app](http://127.0.0.1:5173). The server and browser app run together. Click **Start exam** and allow browser fullscreen. The demo is for checking the controls and scoring. Published full papers require 20 MCQs and five numerical questions in each of Physics, Chemistry, and Mathematics.

To run the production build on the local server, use the commands below and open [the local production app](http://127.0.0.1:3001).

```sh
npm run build
npm start -- --demo
```

## Exam behavior

- Leaving fullscreen, switching tabs, or losing window focus locks and blurs the exam. Use **Return to fullscreen** to continue. The timer continues while the exam is locked.
- A single interruption can cause several browser events. It counts once until the candidate returns. The 10th distinct violation submits the attempt and grades the saved responses.
- The server stores the deadline and violation count. Refreshing reopens the same attempt in the same browser tab and asks the student to return to fullscreen. An unresolved warning survives refresh.
- Use **Save & next**, **Mark for review & next**, or **Save response** to commit an answer. Exam navigation and the final score follow the saved state. The app needs a browser with fullscreen support and a connection to the API for acknowledged saves.
- Fullscreen enforcement uses browser events. The operating system and browser control exit keys and switching away. The app locks content when it receives those signals.

The student keeps the test in one browser tab. The app shows correct answers and solutions only after finalizing that attempt.

## Write and publish papers

The staff CLI issues private tokens. Run each command once, store the returned tokens privately, then restart the server so it reads the staff configuration.

```sh
npm run staff -- draft-author author physics,chemistry,mathematics
npm run staff -- pcm-reviewer reviewer physics,chemistry,mathematics
npm run staff -- publisher publisher
```

Use the actor's token in an `Authorization: Bearer ...` header. Review permissions depend on the subject, paper status, and question author. Publish with an independent publisher after all included subjects are approved.

| Method | Path | Action |
| --- | --- | --- |
| GET | `/api/staff/papers` | List papers the staff member may see |
| POST | `/api/staff/papers` | Create a draft |
| GET | `/api/staff/papers/:id` | Read the draft or review |
| PUT | `/api/staff/papers/:id/questions/:questionId` | Add or replace a question |
| DELETE | `/api/staff/papers/:id/questions/:questionId` | Remove a draft question |
| POST | `/api/staff/papers/:id/submit` | Request review |
| PUT | `/api/staff/papers/:id/reviews/:subject` | Approve a subject |
| POST | `/api/staff/papers/:id/reopen` | Return to draft and clear approvals |
| POST | `/api/staff/papers/:id/publish` | Make the independently reviewed paper visible |

A draft accepts a title, kind (`full` or `diagnostic`), examYear (`2027`), and durationSeconds for a diagnostic. Each question accepts a subject, chapter, type (`numeric` or `mcq`), prompt, correctAnswer, solution, and source. MCQ options are four strings in A–D order. A numerical key is an integer.

KaTeX renders question prompts, options and solutions. Use `$...$` or `\(...\)` for inline formulas and `$$...$$` or `\[...\]` for display formulas. Bare fractions such as `\frac{1}{2}m(m+6)` also render. The author API reports which field needs fixing if a formula fails validation.

## Verify

```sh
npm test
npm run build
npx playwright install chromium --only-shell
npm run test:e2e
```

The browser suite verifies fullscreen entry and refusal, refresh and deadline recovery, blurred and inert warnings, exact termination at the 10th violation, and rendered fractions in both answers and results. The Node suite covers scoring, deadline persistence, staff permissions, and malformed math.

Local runtime database and staff profiles are kept in `data/`. Set `DB_PATH`, `STAFF_FILE`, or `PORT` to override the defaults.
