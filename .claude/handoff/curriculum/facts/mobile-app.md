# Fact sheet — Mobile app (Android)

Read from `mobile/` on `feat/learning-center-2` (2026-12-10).

## What it is
- A native Android app (Expo / React Native), not a web page in a wrapper. Android 7 or newer
  (`app.config.ts` `minSdkVersion: 24`). Where to install it from differs per organisation: the lesson
  tells the learner to ask their administrator (no store claim).

## First launch: choosing the server
- Screen title *"Connect to your Bee Flow"*, field **Server address**, hint *"https:// is assumed if you leave it off."*,
  button **Connect**; alternative **Use Bee Flow Cloud**; *"You can change this later in Settings."*
- Plain http server: *"That connection is not encrypted"* with **Try it over https instead**, **Use a different address**,
  **Connect anyway, unencrypted**.

## Signing in
- **Email or username** + **Password**; single sign-on buttons *"Continue with {provider}"*, *"Opens your browser to finish signing in"*.
- Two-factor: *"A six-digit code from your authenticator, or one recovery code."*; *"Lost your authenticator? Use a recovery code"*;
  *"Each one works once."*; *"Five wrong codes end this sign-in and send you back to your password."*
- Encrypted data: *"Bee Flow is locked"* — *"Your data is encrypted on this device. Unlock it to carry on."*

## Getting around (`features/shell/model/tabs.ts`, `nav.ts`)
- Bottom bar: **Chat**, **Meetings** (only behind its gate), **Studio**.
- Drawer: **New chat**, **Search**, then **Agents**, **Cowork**, **Documents**, **Projects** (as the account allows) and **Approvals** (for people who take part in approvals).
- Notification bell with an unread count; polls every 60 seconds while the app is open.

## Sharing into Bee Flow (`ShareIntentGate.tsx`)
- Android share sheet → Bee Flow: text, links, images, audio, video and documents (PDF, Office, OpenDocument), one or several.
  Lands in a **new chat** once you are signed in and unlocked.

## Notifications (`features/notifications/background.ts`, `README.md`)
- No third-party push service. Android wakes the app (WorkManager); the app asks **your own server** which notifications are unread
  and shows a local notification. Nothing goes anywhere else.
- Every 15 minutes is a **minimum, not a promise**: typically 15–30 minutes, longer at night (Doze) or with aggressive battery savers.
  A chat reply is not a real-time push. Open app: the bell is nearly live.
- Works on Android without Google Play Services.
