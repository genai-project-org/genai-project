# Build for this release

| | |
|---|---|
| App version | 3.2.0 |
| Version code | 46 (previous on Play: 45, version 3.1.1) |
| Package | `com.iemaai.app` |
| Built from | branch `main`, commit `67ff0de` |
| Build service | Expo EAS, account `siddharth1426`, project `iema-ai`, profile `production` |
| Build page | https://expo.dev/accounts/siddharth1426/projects/iema-ai/builds (open build **46**) |
| File to upload | the `.aab` from that build page ("Download" button) |
| Backend the app talks to | `https://iema.ai` |

Status and the direct download link are filled in at the bottom of this file once the build finishes.

## What changed since 3.1.1

- New: AI Workspace in chat (`@GitHub`, `@Slack` and others, with a live step timeline) and a Connectors screen
- New: Practice, Resume, Roadmap and Career Pipeline screens; contest problems open in Practice
- Code Builder: GitHub push without a token, share links
- Mock interview: spoken warnings, resume an active session, retry on a failed start, interviewer voice now plays
- Payments: Razorpay for credit packs, pay as you go (minimum $20) and interview packs
- The app now talks to the `https://iema.ai` backend (was `https://api.iema.ai`)

## Must be true before the build is released to users

1. **The website must be redeployed first.** Connecting an app (GitHub, Slack and others) from the phone depends on a change to the website's `/connectors/oauth-callback` page that is in `main` but not yet live. Until then "Connect" ends as cancelled. Everything else works without it.
2. **Existing app users.** Versions up to 3.1.1 used the old backend at `api.iema.ai`, which has its own user database. This build uses `iema.ai`. Unless the old accounts are moved across, existing users will not be able to sign in after updating and will have to register again (their credits and history stay on the old system). Decide this before a production rollout.
3. **Payments policy.** See section 9 of `PLAY_STORE_RELEASE.md`.
4. **Not tested on a device.** The build passed 252 automated tests and a production bundle check, but nobody has run it on a phone. Install it from Internal testing and walk through the smoke list below before production.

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
