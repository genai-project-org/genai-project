export default {
  expo: {
    name: "IEMA.ai",
    slug: "iema-ai",
    version: "3.2.0",
    orientation: "portrait",
    icon: "./assets/icon-v2.png",
    userInterfaceStyle: "automatic",
    scheme: "iemaai",
    newArchEnabled: true,
    splash: {
      image: "./assets/logo.png",
      resizeMode: "contain",
      backgroundColor: "#0a0a0f"
    },
    assetBundlePatterns: [
      "**/*"
    ],
    ios: {
      supportsTablet: true,
      bundleIdentifier: "com.iemaai.app",
      // buildNumber intentionally omitted — appVersionSource: "remote" in
      // eas.json means EAS tracks and auto-increments this on its own
      // servers; a local value here is ignored and only invites drift
      // (this used to say "28" while EAS was already at 58).
      usesAppleSignIn: true,
      infoPlist: {
        NSPhotoLibraryUsageDescription: "IEMA.ai needs access to your photos to attach images to your chats.",
        NSCameraUsageDescription: "IEMA.ai needs access to your camera to attach photos to your chats, and to verify you're present during a proctored Mock Interview session.",
        NSMicrophoneUsageDescription: "IEMA.ai needs access to your microphone to record your spoken answers during a Mock Interview session.",
        ITSAppUsesNonExemptEncryption: false
      }
    },
    android: {
      package: "com.iemaai.app",
      // versionCode intentionally omitted — see the buildNumber comment
      // under `ios` above; same remote-versioning story (EAS was already
      // at 37 while this said "1").
      adaptiveIcon: {
        foregroundImage: "./assets/adaptive-foreground-v2.png",
        backgroundImage: "./assets/adaptive-background-v2.png",
        backgroundColor: "#0a0a0f"
      },
      permissions: [
        "android.permission.CAMERA",
        "android.permission.RECORD_AUDIO",
        "android.permission.INTERNET"
      ],
      blockedPermissions: [
        "android.permission.READ_MEDIA_IMAGES",
        "android.permission.READ_MEDIA_VIDEO",
        "android.permission.READ_MEDIA_VISUAL_USER_SELECTED",
        "android.permission.READ_EXTERNAL_STORAGE",
        "android.permission.WRITE_EXTERNAL_STORAGE"
      ]
    },
    web: {
      favicon: "./assets/logo.png"
    },
    plugins: [
      [
        "expo-image-picker",
        {
          photosPermission: "IEMA.ai uses the system photo picker so you can attach images to chats without granting broad photo-library access.",
          cameraPermission: "IEMA.ai needs the camera only when you tap the camera icon to attach a photo.",
          // Not `false`: that strips RECORD_AUDIO from the Android manifest, which the mock
          // interview needs for spoken answers (see the expo-audio entry below).
          microphonePermission: "IEMA.ai uses the microphone for your spoken answers in mock interviews."
        }
      ],
      "expo-secure-store",
      "expo-asset",
      "expo-iap",
      "expo-sharing",
      [
        "expo-audio",
        {
          microphonePermission: "IEMA.ai uses the microphone for your spoken answers in mock interviews.",
          // No background audio: keeps FOREGROUND_SERVICE permissions (and their Play declaration) out.
          enableBackgroundPlayback: false,
          enableBackgroundRecording: false
        }
      ],
      "expo-document-picker",
      [
        "expo-build-properties",
        {
          android: {
            compileSdkVersion: 36,
            targetSdkVersion: 36
          }
        }
      ],
      "expo-font",
      "expo-web-browser",
      "expo-splash-screen",
      "expo-status-bar"
    ],
    extra: {
      apiBaseUrl: "https://iema.ai",
      revenueCatIosKey: process.env.REVENUECAT_IOS_API_KEY,
      revenueCatAndroidKey: process.env.REVENUECAT_ANDROID_API_KEY,
      eas: {
        projectId: "d6e0dba8-f63e-40a4-8cba-baa765a2f423"
      }
    },
    owner: "siddharth1426"
  }
};
