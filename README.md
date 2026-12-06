# JEE Main Mock Tests

A free JEE Main Paper 1 simulator using React, Vite, KaTeX, and Node.js with PostgreSQL in hosting and SQLite for local development. It includes a three-question demo, a full-paper publishing workflow, guest attempts, and worked solutions.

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

## Deploy on Render Free

[JEE CI](https://github.com/dipak207/jee/actions/workflows/ci.yml) runs the Node tests on SQLite, repeats the API tests on PostgreSQL, builds the site, and runs Chromium tests. It runs on pull requests targeting `main` and on pushes to `main`.

1. In [Render](https://dashboard.render.com/), connect the GitHub repository `dipak207/jee` and import [render.yaml](render.yaml) with **New → Blueprint**, or use its commands and environment variables to configure an existing Free web service. The Blueprint references the existing `dipak207-jee-mock-db` database in the same Render workspace. Set **Auto-Deploy → After CI Checks Pass** on a GitHub-connected service.
2. If configuring the service manually or switching providers, set `DATABASE_URL` in the Render service environment. Replace the Blueprint's `fromDatabase` reference with `sync: false` when switching to an external provider. For a Render database in the same workspace and region, use the **Internal Database URL**. For Supabase Free, use its IPv4-compatible **Session pooler** URL with TLS. The app creates its tables in the `jee_mock` schema on startup.
3. If a token was provisioned during deployment, copy `PUBLISHER_TOKEN` privately from the Render service’s **Environment** page and use it on `/teacher`. To configure your own token, generate it locally with `npm run staff -- pdf-teacher publisher`. Keep the printed token private. Set `PUBLISHER_TOKEN_SHA256` in Render to the corresponding `hash` from your local `data/staff.json` entry and redeploy. Use the original token on `/teacher`.

PostgreSQL stores published tests, verified answer keys, PNG crops, and student attempts across web service redeploys. Render Free PostgreSQL lasts 30 days, so use [Supabase Free](https://supabase.com/pricing) or [Neon Free](https://neon.com/pricing) for ongoing storage and check the provider's storage and inactivity limits. A fresh PostgreSQL database starts empty. Back up or migrate any existing data before replacing a database. Render Free web services can take time to wake after being idle.

## Make a student link from two PDFs

For local use, create a publisher token and restart the app.

```sh
npm run staff -- pdf-teacher publisher
```

Open **Upload PDFs** in the header or visit `/teacher`. Select the question paper and answer-key PDFs and choose **Prepare test**. The preview pairs numbered questions with answers. Check the preview, enter your publisher token, and choose **Create student link**. Share the resulting `/test/…` URL. Students can open it and sit the same timed, fullscreen exam as catalogue tests.

- PDF.js renders the paper at high resolution. Students see the original printed equations, figures, labels, and choices in zoomable, lossless PNG crops. Authored quizzes keep their editable KaTeX content. OCR and AI locate content for the preview.
- The importer reads PDF text and detects question numbers, column order, and subject headings. For scans, browser-based OCR reads question anchors. A separate pass detects answer-table rules and reads the isolated cells. Text keys support rows such as `1. B` and `2. -14`, repeated question/answer columns, and `Question No. …` / `Answer …` rows.
- For ID-based keys, the question paper must carry matching **Question ID** and, for keyed MCQs, the four **Option IDs**. A numeric ID is matched to its exact printed option. Grading supports single-choice A–D (or 1–4) and whole-number answers. Use **Paste numbered answers** or **Adjust question region** when any entry needs correction.
- Local recognition keeps the PDFs in the teacher's browser and sends the verified keys and crops when publishing. Enable the optional AI workflow below for harder layouts.
- The share URL is unlisted and works for anyone with the link. Correct keys stay on the server until the student submits. Keys without worked solutions produce an answer review after submission.
- A local URL works on your computer. For students to open the link from their own devices, run the app at a HTTPS address they can access. For hosted tests use PostgreSQL with `DATABASE_URL`. Set `HOST=0.0.0.0` when your hosting provider requires a public bind address.
- Limits are 30 MB per input PDF, up to 75 questions, and up to four image regions per question. A 75-question import uses the current 180-minute Paper 1 distribution. Uploaded PDFs are cropped using free local libraries and require zero AI API keys.

## Optional AI-assisted detection

Set `GEMINI_API_KEY` in the server environment to enable **Use Gemini to assist detection** for teachers. Use a Free Tier project with billing disabled for a zero-cost setup. The default is Gemini 3.1 Flash-Lite. On Render, set the secret in the service's Environment settings and redeploy. Leave it unset for fully local recognition.

With the teacher's opt-in, a publisher-authenticated request sends rendered page images to Gemini, up to 25 pages per import. The model returns question boxes and answer-key entries. The importer keeps local crops when available, adds missing crops from the source PDF, and leaves scanner/model disagreements empty for review. If the quota is reached, the importer continues with local results. Google may use Free Tier requests to improve its products. [Gemini pricing](https://ai.google.dev/gemini-api/docs/pricing)

The import follows a pattern used by assessment and document tools. Moodle and Inspera use dedicated math rendering for authored content and allow figures independently. Document OCR pipelines such as PaddleOCR separate layout, tables, and text before reading contents. This app combines layout-aware recognition with the original PDF rendering for imported papers. [Moodle MathJax](https://docs.moodle.org/502/en/MathJax_filter) · [Inspera editor](https://support.inspera.com/hc/en-us/articles/8573991383581-Question-editor-toolbar-overview) · [PaddleOCR layout analysis](https://www.paddleocr.ai/main/en/version2.x/ppstructure/overview.html)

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

The browser suite verifies fullscreen entry and refusal, refresh and deadline recovery, blurred and inert warnings, exact termination at the 10th violation, rendered fractions in both answers and results, PDF-to-link publishing with a separate student browser, and scanned-PDF OCR. The Node suite covers scoring, deadline persistence, staff permissions, and malformed math.

Local runtime database and staff profiles are kept in `data/`. Set `DB_PATH`, `STAFF_FILE`, or `PORT` to override the defaults.
