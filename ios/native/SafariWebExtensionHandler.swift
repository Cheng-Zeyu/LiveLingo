//
//  SafariWebExtensionHandler.swift
//  LiveLingo Extension (iOS)
//
//  Native side of the Safari extension. The JavaScript background page calls
//  browser.runtime.sendNativeMessage(...) and ends up here.
//
//  Messages:
//    { type: "ping" }                              -> { ok: true }
//    { type: "ocr",   url: String, lang: String }  -> { image: dataURL, width, height, lines: [...] }
//         Downloads the image (no CORS limits here), shrinks it to at most 1600 px, and reads its text
//         with Apple's Vision framework. Each line: { text, confidence (0-100), bbox: {x0,y0,x1,y1} }
//         in the pixels of the returned image, origin top-left.
//    { type: "fetch", url: String, body: String }  -> { status: Int, text: String }
//         POST proxy, only for the translation endpoint, used when Safari blocks the request in JS.
//

import SafariServices
import UIKit
import Vision
import os.log

final class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {

    func beginRequest(with context: NSExtensionContext) {
        let item = context.inputItems.first as? NSExtensionItem
        let raw: Any?
        if #available(iOS 15.0, macOS 11.0, *) {
            raw = item?.userInfo?[SFExtensionMessageKey]
        } else {
            raw = item?.userInfo?["message"]
        }
        let message = raw as? [String: Any] ?? [:]
        let type = message["type"] as? String ?? ""

        let finish: ([String: Any]) -> Void = { reply in
            let response = NSExtensionItem()
            if #available(iOS 15.0, macOS 11.0, *) {
                response.userInfo = [SFExtensionMessageKey: reply]
            } else {
                response.userInfo = ["message": reply]
            }
            context.completeRequest(returningItems: [response], completionHandler: nil)
        }

        switch type {
        case "ping":
            finish(["ok": true])
        case "ocr":
            ImageTextReader.read(message, completion: finish)
        case "fetch":
            TranslationProxy.post(message, completion: finish)
        default:
            finish(["error": "Unknown message type: \(type)"])
        }
    }
}

// MARK: - OCR with Apple Vision

enum ImageTextReader {
    static let maxSide: CGFloat = 1600
    static let maxBytes = 15 * 1024 * 1024
    private static let log = OSLog(subsystem: "LiveLingo", category: "ocr")

    static func read(_ message: [String: Any], completion: @escaping ([String: Any]) -> Void) {
        guard let source = message["url"] as? String, !source.isEmpty else {
            completion(["error": "No image address"]); return
        }
        let lang = message["lang"] as? String ?? ""

        loadData(source) { data, error in
            guard let data = data else {
                completion(["error": error ?? "Could not load image"]); return
            }
            DispatchQueue.global(qos: .userInitiated).async {
                autoreleasepool {
                    completion(ImageTextReader.recognize(data: data, lang: lang))
                }
            }
        }
    }

    private static func loadData(_ source: String, completion: @escaping (Data?, String?) -> Void) {
        if source.hasPrefix("data:") {
            guard let comma = source.firstIndex(of: ","),
                  source[..<comma].contains(";base64"),
                  let data = Data(base64Encoded: String(source[source.index(after: comma)...]),
                                  options: .ignoreUnknownCharacters) else {
                completion(nil, "Unsupported data URL"); return
            }
            completion(data, nil); return
        }
        guard let url = URL(string: source), let scheme = url.scheme?.lowercased(),
              scheme == "https" || scheme == "http" else {
            completion(nil, "Unsupported image address"); return
        }
        var request = URLRequest(url: url, cachePolicy: .returnCacheDataElseLoad, timeoutInterval: 20)
        request.setValue("image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8", forHTTPHeaderField: "Accept")
        URLSession.shared.dataTask(with: request) { data, response, error in
            if let error = error { completion(nil, error.localizedDescription); return }
            if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
                completion(nil, "Image HTTP \(http.statusCode)"); return
            }
            if let mime = response?.mimeType, mime.contains("svg") {
                completion(nil, "SVG images are skipped"); return
            }
            guard let data = data, data.count <= ImageTextReader.maxBytes else {
                completion(nil, "Image too large"); return
            }
            completion(data, nil)
        }.resume()
    }

    private static func recognize(data: Data, lang: String) -> [String: Any] {
        guard let original = UIImage(data: data), original.size.width > 0, original.size.height > 0 else {
            return ["error": "Could not decode image"]
        }

        // Redraw upright (applies EXIF orientation) and at most maxSide px, 1 pixel per point.
        let scale = min(1, maxSide / max(original.size.width, original.size.height))
        let size = CGSize(width: (original.size.width * scale).rounded(),
                          height: (original.size.height * scale).rounded())
        let hasAlpha: Bool = {
            guard let info = original.cgImage?.alphaInfo else { return false }
            return !(info == .none || info == .noneSkipFirst || info == .noneSkipLast)
        }()
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = !hasAlpha
        let image = UIGraphicsImageRenderer(size: size, format: format).image { _ in
            original.draw(in: CGRect(origin: .zero, size: size))
        }
        guard let cgImage = image.cgImage else { return ["error": "Could not prepare image"] }

        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = true
        configureLanguages(request, lang: lang)

        do {
            try VNImageRequestHandler(cgImage: cgImage, options: [:]).perform([request])
        } catch {
            os_log("Vision failed: %{public}@", log: ImageTextReader.log, type: .error, error.localizedDescription)
            return ["error": "Text recognition failed"]
        }

        let W = Double(cgImage.width), H = Double(cgImage.height)
        var lines: [[String: Any]] = []
        for observation in request.results ?? [] {
            guard let best = observation.topCandidates(1).first else { continue }
            let text = best.string.trimmingCharacters(in: .whitespacesAndNewlines)
            if text.isEmpty { continue }
            let box = observation.boundingBox            // normalised, origin bottom-left
            lines.append([
                "text": text,
                "confidence": Double(best.confidence) * 100,
                "bbox": [
                    "x0": (Double(box.minX) * W).rounded(),
                    "y0": ((1 - Double(box.maxY)) * H).rounded(),
                    "x1": (Double(box.maxX) * W).rounded(),
                    "y1": ((1 - Double(box.minY)) * H).rounded()
                ]
            ])
        }
        if lines.isEmpty { return ["lines": [], "width": W, "height": H] }

        let encoded: String
        if hasAlpha, let png = image.pngData() {
            encoded = "data:image/png;base64," + png.base64EncodedString()
        } else if let jpeg = image.jpegData(compressionQuality: 0.88) {
            encoded = "data:image/jpeg;base64," + jpeg.base64EncodedString()
        } else {
            return ["error": "Could not encode image"]
        }
        return ["image": encoded, "width": W, "height": H, "lines": lines]
    }

    // lang is a short code from the extension ("de", "zh", "zh-Hant", "ja", ...).
    private static func configureLanguages(_ request: VNRecognizeTextRequest, lang: String) {
        guard #available(iOS 15.0, macOS 12.0, *) else { return }
        let supported = (try? request.supportedRecognitionLanguages()) ?? []
        let wanted = lang.lowercased()
        if !wanted.isEmpty, let match = supported.first(where: { code in
            let c = code.lowercased()
            if wanted == "zh-hant" { return c == "zh-hant" }
            if wanted == "zh" { return c == "zh-hans" }
            return c == wanted || c.hasPrefix(wanted + "-")
        }) {
            var languages = [match]
            if !match.lowercased().hasPrefix("en"), let english = supported.first(where: { $0.lowercased().hasPrefix("en") }) {
                languages.append(english)                // pages often mix in English words
            }
            request.recognitionLanguages = languages
        } else if #available(iOS 16.0, macOS 13.0, *) {
            request.automaticallyDetectsLanguage = true
        }
    }
}

// MARK: - Translation request proxy

enum TranslationProxy {
    private static let allowedHosts: Set<String> = ["translate.googleapis.com"]

    static func post(_ message: [String: Any], completion: @escaping ([String: Any]) -> Void) {
        guard let address = message["url"] as? String, let url = URL(string: address),
              url.scheme == "https", let host = url.host, allowedHosts.contains(host) else {
            completion(["error": "Address not allowed"]); return
        }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded;charset=UTF-8", forHTTPHeaderField: "Content-Type")
        request.httpBody = (message["body"] as? String ?? "").data(using: .utf8)
        URLSession.shared.dataTask(with: request) { data, response, error in
            if let error = error { completion(["error": error.localizedDescription]); return }
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            let text = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
            completion(["status": status, "text": text])
        }.resume()
    }
}
