# IEMA.ai: Google Play release pack

Everything needed to publish this release in Play Console. Work top to bottom. Items marked **TEAM** need a person; everything else is ready to paste or upload.

- App: **IEMA.ai**, package `com.iemaai.app`
- Play Console account: IEM AMERICA
- Files in this folder:
  - `graphics/app-icon-512.png` (512 x 512 store icon)
  - `graphics/feature-graphic-1024x500.png` (feature graphic)
  - `screenshots/` (16 phone screenshots, 1080 x 2400: see section 4)
  - `IEMA-ai-3.2.0-build49.aab` (the file to upload; on this Mac only, not in git)
  - `listing/` (the texts below as plain files, one per field)

## 1. The build to upload

See `BUILD.md` in this folder for the build number, download link and how it was produced. Upload the `.aab` under **Release > Production > Create new release** (or Internal testing first, recommended: see section 9).

## 2. Store listing texts (Grow > Store presence > Main store listing)

| Field | Limit | File |
|---|---|---|
| App name | 30 | `listing/title.txt` |
| Short description | 80 | `listing/short-description.txt` |
| Full description | 4000 | `listing/full-description.txt` |
| Release notes ("What's new") | 500 | `listing/release-notes-en-US.txt` |

- App category: **Education**
- Tags (pick up to 5): Education, Productivity, Job search, Programming, Tutoring
- Contact email: **TEAM** confirm (suggested `support@iema.ai`)
- Website: `https://iema.ai`
- Privacy policy URL: `https://iema.ai/privacy`

## 3. Graphics

- App icon: upload `graphics/app-icon-512.png`
- Feature graphic: upload `graphics/feature-graphic-1024x500.png`

## 4. Screenshots

`screenshots/` holds 16 captures (1080 x 2400, portrait, dark theme) taken from this app on an Android emulator with a demo account. Play accepts up to 8 per device type. Suggested 8, in this order:

1. `01-workspace-timeline.png` (Workspace: `@GitHub` request and the step timeline)
2. `03-interview-session.png` (mock interview in progress)
3. `04-builder.png` (Code Builder project)
4. `05-contest.png` (Hack-a-Thon dashboard)
5. `06-connectors.png` (Connectors)
6. `08-practice-code.png` (Practice code editor)
7. `01-chat.png` (chat answer with code)
8. `09-billing.png` (credits: pay as you go and packs)

**TEAM, optional but recommended:** retake `03-interview-session.png` on a real phone. The emulator's camera shows a placeholder picture in the small self-view instead of a person. Also consider a Workspace capture with a connected app once connectors can be linked from the phone (see `BUILD.md`, item 1).

## 5. App content declarations (Policy > App content)

| Item | Answer |
|---|---|
| Privacy policy | `https://iema.ai/privacy` |
| Ads | **No**, the app contains no ads |
| App access | **Restricted**: login required. Provide the reviewer account from section 6 |
| Target audience | **18 and over** (also acceptable: 16+). Not designed for children |
| News app | No |
| COVID-19 app | No |
| Government app | No |
| Financial features | None |
| Health | None (the counseling module is general guidance, not medical care) |

### Content rating questionnaire

Category: **Reference, News, or Educational**. Answer **No** to violence, sexual content, profanity, controlled substances and gambling. Answer **Yes** to "users can interact or exchange content" only if asked about user-generated content shared between users (contest leaderboards show team names): and state that content can be reported in-app. The app does not share the user's location.

### AI-generated content

The app generates text, images and video with AI. Play requires an in-app way to report offensive AI output: the app has it (the flag/report button on each AI message). Mention this if the form asks.

## 6. Reviewer access

A reviewer account already exists on `https://iema.ai` with 3,000+ credits and 10 mock interview sessions:

- Username: `playreview@iema.ai`
- Password: in the file `.play-reviewer-account` at the repository root on the owner's Mac (not in git). Ask the owner for it.
- Instructions to paste under **App access**:
  > Sign in with the email and password above (email sign-in, no verification code needed). The account has credits and mock interview sessions preloaded. Mock Interview needs camera and microphone permission. Connectors are optional and need a third-party account.

If a mock interview shows "resume your active session", choose resume or wait: sessions end on their own after the round time.

## 7. Data safety form (Policy > App content > Data safety)

Answers reflect what the app does today. The privacy policy at `https://iema.ai/privacy` matches these.

- Does the app collect or share user data? **Yes**
- Is all data encrypted in transit? **Yes**
- Can users request deletion? **Yes**: in the app under Settings > Danger zone > Permanently delete account. Deletion URL to enter: `https://iema.ai/settings`

| Data type | Collected | Shared | Purpose | Optional? |
|---|---|---|---|---|
| Name | Yes | No | Account management | Required |
| Email address | Yes | No | Account management, communications | Required |
| User IDs | Yes | No | Account management | Required |
| Photos | Yes (only images the user attaches) | Yes (sent to AI providers to answer) | App functionality | Optional |
| Videos | Yes (short proctoring clips during mock interviews) | No | App functionality, fraud prevention | Optional (only in interviews) |
| Voice or sound recordings | Yes (spoken interview answers) | No | App functionality | Optional (only in interviews) |
| Files and docs | Yes (resume uploads) | Yes (sent to AI providers to analyse) | App functionality | Optional |
| Messages: other in-app messages | Yes (chat, counseling, interview transcripts) | Yes (sent to AI providers to answer) | App functionality | Required for chat |
| Purchase history | Yes | No | App functionality, account management | Optional |
| App interactions | Yes | No | Analytics, app functionality | Required |
| Device or other IDs | No | No | | |
| Location | No | No | | |
| Contacts | No | No | | |
| Financial info: card details | No (handled by the payment processor) | No | | |

Notes for whoever fills the form:
- "Shared" in Play's sense means transferred to a third party. Sending a prompt to an AI provider acting as our processor can be declared as **not shared** under the "service provider" exemption. If the team prefers the conservative answer, keep the "Yes" rows above.
- Face detection in interviews runs on the device; no biometric template is stored for identification.

## 8. Permissions the build requests

| Permission | Why (use this wording if asked) |
|---|---|
| CAMERA | Mock interview proctoring and attaching a photo to a chat |
| RECORD_AUDIO | Spoken answers in mock interviews |
| INTERNET | All features |

The build explicitly blocks `READ_MEDIA_IMAGES`, `READ_MEDIA_VIDEO` and broad storage permissions and uses the system photo picker. This resolves the July 2026 rejection ("Use alternative system pickers"). If the Photo and video permissions declaration still appears, answer that the app does not request those permissions.

## 9. Payments: read before publishing

This build takes payment for credits through **Razorpay** (a hosted payment page opened in the browser), not Google Play Billing. Google Play's Payments policy requires Play Billing for digital goods used inside the app. Publishing this build can lead to **rejection, or removal of the app after it is live**.

Options, safest first:
1. Enrol the app in Google's **alternative billing / user choice billing** programme for India before release (Play Console > Monetise > Alternative billing) and limit the release to eligible countries.
2. Release to **Internal testing** only until the switch back to Play Billing (the native code is still in the app and can be turned back on with one setting: see `BUILD.md`).
3. Publish to production as is, accepting the risk.

The decision is the owner's. Do not tick "This app uses Play Billing" style declarations that are untrue.

## 10. Release steps

1. Upload the `.aab` from `BUILD.md`.
2. Paste release notes from `listing/release-notes-en-US.txt`.
3. Update listing texts and graphics (sections 2 to 4).
4. Complete or re-confirm sections 5 to 7.
5. Countries: **TEAM** confirm (existing selection is kept if unchanged).
6. Roll out. Start with a staged rollout (20%) if going to production.
7. After approval, open the app from Play on a real phone and check: sign in, one chat message, start a mock interview, open Billing.
