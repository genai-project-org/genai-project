# Build for this release

| | |
|---|---|
| App version | 3.2.0 |
| Version code | **49** (previous on Play: 45, version 3.1.1) |
| Package | `com.iemaai.app` |
| Built from | branch `main`, commit `b906847` |
| Build service | Expo EAS, account `siddharth1426`, project `iema-ai`, profile `production` |
| Build page | https://expo.dev/accounts/siddharth1426/projects/iema-ai/builds (open build **49**) |
| File to upload | `IEMA-ai-3.2.0-build49.aab` in this folder (111 MB; not in git because of GitHub's 100 MB limit, so copy it from this Mac or download it from the build page) |
| Direct download | https://expo.dev/artifacts/eas/f2JdX78tpJcjtnoV7KDmZONzSOAinrNn1T1OUQ6hrYo.aab |
| SHA-256 | `dadabb175dccfaf956872ec82264035bb00e8ec102f9ac359ad76d76b3057700` |
| Backend the app talks to | `https://iema.ai` |

Status: **finished**. Builds 46 to 48 were test or cancelled builds; do not upload them.

## What changed since 3.1.1

- New: AI Workspace in chat (`@GitHub`, `@Slack` and others, with a live step timeline) and a Connectors screen
- New: Practice, Resume, Roadmap and Career Pipeline screens; contest problems open in Practice
- Code Builder: GitHub push without a token, share links
- Mock interview: spoken warnings, resume an active session, retry on a failed start, interviewer voice now plays
- Payments: Razorpay for credit packs, pay as you go (minimum $20) and interview packs
- The app now talks to the `https://iema.ai` backend (was `https://api.iema.ai`)
- Fixed: the microphone permission was missing from the Android build, which blocked mock interviews at the microphone check
- Fixed: the keyboard covered the message box and other inputs on Android
- New app icon in the current dark and blue theme
- Removed the unused background-audio service (no foreground-service declaration needed)

## Must be true before the build is released to users

1. **The website must be redeployed first.** Connecting an app (GitHub, Slack and others) from the phone depends on a change to the website's `/connectors/oauth-callback` page that is in `main` but not yet live. Until then "Connect" ends as cancelled. Everything else works without it.
2. **Existing app users.** Versions up to 3.1.1 used the old backend at `api.iema.ai`, which has its own user database. This build uses `iema.ai`. Unless the old accounts are moved across, existing users will not be able to sign in after updating and will have to register again (their credits and history stay on the old system). Decide this before a production rollout.
3. **Payments policy.** See section 9 of `PLAY_STORE_RELEASE.md`.
4. **Tested on an Android emulator only, not on a physical phone.** On build 49 these were run by hand on an Android 15 emulator: sign in, chat with a streamed answer, the `@` connector picker and Workspace timeline, Connectors list, Practice (list, problem, code editor), contest registration and dashboard, Code Builder (template project), Billing screen, Roadmap, Resume, Career Pipeline, and a mock interview up to the interviewer's greeting (camera and microphone prompts both appear). Not exercised: a real Razorpay payment, connecting a third-party app, voice answers with a real microphone, GitHub push, and anything on a physical device. Run the smoke list below from Internal testing before production.

## Smoke test on a real phone (about 15 minutes)

1. Register a new account, sign out, sign in
2. Chat: send a message; type `@` and pick a connector
3. Connectors: switch one on (needs item 1 above), then switch it off
4. Mock interview: start one, answer by voice, hear the interviewer, switch apps once to hear the warning, finish, open the report
5. Practice: open a problem, Run, Submit
6. Hack-a-Thon: open the live contest, open a problem, submit
7. Code Builder: create a project, refine, share, push to GitHub
8. Resume, Roadmap, Career Pipeline: open each
9. Billing: buy the smallest pack through Razorpay and check the wallet balance updates (this is a real charge)
10. Settings: open the privacy policy link

## Switching payments back to Google Play Billing later

One setting: in `apps/mobile/src/config/payments.js` change `PAYMENT_PROVIDER` from `'razorpay'` to `'native'`, update its test, and rebuild. The native purchase code and the store plugin are still in the app. Interview packs stay on Razorpay because they have no store products yet.

## Rebuilding

From `apps/mobile`: `npx eas-cli build --platform android --profile production`
