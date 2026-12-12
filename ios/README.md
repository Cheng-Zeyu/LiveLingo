# LiveLingo for iPhone and iPad (Safari extension)

The iPhone version is a Safari extension inside a small app. It uses the same code as the Chrome extension, so it does the same things in Safari: translates whole pages live, including dropdown menus, buttons and placeholders. It also translates the text inside pictures, and never changes what you type into forms.

**What's different on iPhone**
- **Text in pictures** is read on the phone by Apple's own text recognition (the Vision framework), in `native/SafariWebExtensionHandler.swift`. It's faster and more accurate than the OCR library Chrome uses, and there's nothing to download.
- **Translation** uses Google Translate, as in Chrome. If Safari blocks the request from the extension, the app's native code sends it instead. That native code is restricted to `translate.googleapis.com`.
- **Other apps:** iOS doesn't let any app read or change the screen of other apps, so LiveLingo translates webpages in Safari only.

## Build and run on your iPhone

You need a Mac with **Xcode 15 or newer**, an iPhone with **iOS 16 or newer**, and an Apple ID.

1. Generate the Xcode project:
   ```
   git clone https://github.com/Cheng-Zeyu/LiveLingo.git
   cd LiveLingo
   ./ios/build-ios.sh
   ```
   To use your own bundle ID, run `BUNDLE_ID=com.yourname.livelingo ./ios/build-ios.sh`. The script copies the shared extension code, swaps out the Chrome-only parts, runs Apple's `safari-web-extension-packager`, and installs LiveLingo's native code and app screen.
2. Open `ios/build/LiveLingo/LiveLingo.xcodeproj`.
3. In **Signing & Capabilities**, pick your **Team** for **both** targets, `LiveLingo` and `LiveLingo Extension`. If Xcode says the bundle ID is taken, re-run step 1 with a different `BUNDLE_ID`.
4. Optional: to set the app icon, drag `ios/AppIcon-1024.png` into **Assets › AppIcon**.
5. Connect your iPhone, choose it as the run destination, and press **Run** (⌘R). The first time, the iPhone asks you to turn on **Developer Mode**: go to **Settings › Privacy & Security › Developer Mode**.
6. On the iPhone, go to **Settings › Apps › Safari › Extensions › LiveLingo** (on iOS 17 and earlier, **Settings › Safari › Extensions**). Switch it on and set **All Websites** to **Allow**.
7. In Safari, tap the extensions button in the address bar, choose **LiveLingo**, and tap **Translate page**.

With a free Apple ID, apps you install from Xcode stop opening after 7 days; press Run again to reinstall. A paid Apple Developer Program membership ($99 a year) removes that limit and lets you use TestFlight and the App Store.

## After changing the extension code

Edit the shared code in `extension/`, then run `./ios/build-ios.sh` again and press Run. The project in `ios/build/` is generated, so don't edit it by hand: the next build overwrites it.

## Troubleshooting

- **`unable to find utility "safari-web-extension-converter"`:** your Mac is using the Command Line Tools instead of Xcode. Install Xcode from the App Store if needed, open it once, then run `sudo xcode-select -s /Applications/Xcode.app/Contents/Developer` and run the build script again.
- **Swift concurrency errors on build:** set **Swift Language Version** to **Swift 5** in the extension target's Build Settings.
- **LiveLingo isn't listed under Safari › Extensions:** open the LiveLingo app once, then check again.
- **Pages translate but pictures don't:** check that **All Websites** is set to **Allow**. Pictures smaller than about 80 × 24 points and SVG drawings are skipped.
- **Debugging:** on the Mac, open **Safari › Develop › [your iPhone]** to inspect the page and the extension's background page. To turn on the Develop menu, go to Safari Settings › Advanced, and on the iPhone turn on **Settings › Apps › Safari › Advanced › Web Inspector**.

## Publishing on the App Store

1. Join the Apple Developer Program.
2. In Xcode, choose **Product › Archive**, then **Distribute App › App Store Connect**.
3. In App Store Connect, fill in the listing. Reuse the text in `STORE_LISTING.md` and the screenshots, taken on an iPhone.
4. Fill in the privacy details: **Website content** is sent to Google Translate when the user translates a page, and nothing is collected by you. The privacy policy URL is https://github.com/Cheng-Zeyu/LiveLingo/blob/main/PRIVACY.md.
5. Submit for review.
