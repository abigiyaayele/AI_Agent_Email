# GoalFlow for Android

The Android app opens the live GoalFlow site (goalflow-abigo.vercel.app) full screen, with no
browser bar. It is a **Trusted Web Activity**: the same approach Google recommends for putting a
PWA on Google Play. That means:

- You sign in with the same account and see the same data as on the web.
- Every change to the web app shows up in the Android app right away, with no app update.
- Reminders arrive as GoalFlow notifications with the GoalFlow icon.
- It has a real launcher icon, a splash screen, and the phone's back button works.
- Links to GoalFlow (for example in a reminder email) open in the app.

On phones without Chrome or another supporting browser, it falls back to a built-in WebView.

## Install it on your phone

1. On your Android phone, open
   <https://github.com/abigiyaayele/AI_Agent_Email/releases/tag/android-latest>.
2. Tap **GoalFlow.apk** to download it.
3. Open the downloaded file. If the phone asks, allow your browser to "install unknown apps"
   (Settings opens for you; switch it on, then go back).
4. Tap **Install**, then **Open**, and sign in.

A newer build installs over the old one the same way; you stay signed in.

## How it's built

`.github/workflows/android.yml` builds the app on GitHub on every change to `android/`:

- **GoalFlow.apk**: for installing on a phone directly.
- **GoalFlow.aab**: the file Google Play asks for.

Both are on each workflow run's page under *Artifacts*. Pushes to `main` also put the APK on
the `android-latest` release, linked above.

### Signing key

The app is signed with the GoalFlow upload key, read from these repository secrets
(Settings → Secrets and variables → Actions):

| Secret | What it is |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | The keystore file, base64 encoded (`base64 -w0 goalflow-upload.jks`) |
| `ANDROID_KEYSTORE_PASSWORD` | Its password |
| `ANDROID_KEY_ALIAS` | `goalflow` |
| `ANDROID_KEY_PASSWORD` | Optional; defaults to the keystore password |

Keep a private copy of the keystore. Every update must be signed with the same key.

The key's SHA-256 fingerprint is listed in `goalflow/public/.well-known/assetlinks.json`. That
file is what proves to Android that the app and the site belong together; without a match the
app still works but shows a small browser bar at the top. Without the secrets, the workflow
signs with a throwaway debug key, so those builds show the bar and can't update an earlier
install.

### Google Play

When you publish on Google Play with Play App Signing, Play re-signs the app with its own key.
Copy the "App signing key certificate" SHA-256 fingerprint from Play Console (Setup → App
signing) into the `sha256_cert_fingerprints` list in `assetlinks.json`, next to the existing one.

### Build it yourself

With Android Studio, open the `android/` folder and press Run. From a terminal:
`cd android && ./gradlew assembleRelease` (needs JDK 17 and the Android SDK).

To point the app at a different address, change `goalflowHost` in `android/gradle.properties`
and serve the same `assetlinks.json` on the new site.
