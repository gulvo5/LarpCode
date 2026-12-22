import UIKit
import Capacitor
import UniformTypeIdentifiers

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(
        _ scene: UIScene,
        willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = LarpCodeViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}

open class LarpCodeViewController: CAPBridgeViewController {
    override open var preferredStatusBarStyle: UIStatusBarStyle {
        return .lightContent
    }

    override open func viewDidLoad() {
        super.viewDidLoad()
        overrideUserInterfaceStyle = .dark
        view.backgroundColor = UIColor(red: 0.031, green: 0.031, blue: 0.031, alpha: 1.0)
    }

    override open func capacitorDidLoad() {
        super.capacitorDidLoad()
        webView?.isOpaque = false
        let darkBg = UIColor(red: 0.031, green: 0.031, blue: 0.031, alpha: 1.0)
        webView?.backgroundColor = darkBg
        webView?.scrollView.backgroundColor = darkBg
        bridge?.registerPluginInstance(LarpCodeNativePlugin())
    }
}

@objc(LarpCodeNativePlugin)
public class LarpCodeNativePlugin: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate, URLSessionDataDelegate, URLSessionDownloadDelegate {
    public let identifier = "LarpCodeNativePlugin"
    public let jsName = "LarpCodeNative"

    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getPaths", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "listDir", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "findFiles", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "grepFiles", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "writeFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "mkdir", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deletePath", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stat", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pickDirectory", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pickFiles", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "revealPath", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "httpFetch", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "httpStreamStart", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "httpStreamAbort", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "downloadFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getDownloadStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancelDownload", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "writeState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readBackup", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "writeBackup", returnType: CAPPluginReturnPromise),
    ]

    private let bookmarksKey = "larpcode.ios.bookmarks.v1"
    private let fm = FileManager.default
    private let streamQueue = DispatchQueue(label: "rocks.larpcode.ios.stream")
    private var activeStreams: [Int: (id: String, task: URLSessionDataTask)] = [:]
    private let downloadQueue = DispatchQueue(label: "rocks.larpcode.ios.download")
    private var activeDownloads: [Int: (id: String, destUrl: URL, request: URLRequest, retriesLeft: Int, task: URLSessionDownloadTask)] = [:]
    private var downloadStates: [String: [String: Any]] = [:]
    private var latestDownloadId: String?
    private lazy var streamSession: URLSession = {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 120
        config.timeoutIntervalForResource = 600
        return URLSession(configuration: config, delegate: self, delegateQueue: nil)
    }()
    private lazy var downloadSession: URLSession = {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 180
        config.timeoutIntervalForResource = 7200
        config.waitsForConnectivity = true
        config.allowsCellularAccess = true
        config.allowsExpensiveNetworkAccess = true
        config.allowsConstrainedNetworkAccess = true
        config.httpMaximumConnectionsPerHost = 2
        config.httpAdditionalHeaders = [
            "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 LarpCode/1.3",
            "Accept": "*/*",
        ]
        return URLSession(configuration: config, delegate: self, delegateQueue: nil)
    }()

    private var pendingPickerCall: CAPPluginCall?
    private var pendingPickerMode: String = "directory"
    private var securityScopedUrls: [URL] = []

    override public func load() {
        _ = try? ensureWorkspaceDirs()
        restoreBookmarks()
    }

    private func documentsUrl() -> URL {
        fm.urls(for: .documentDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSTemporaryDirectory())
    }

    private func appSupportUrl() -> URL {
        let base = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? documentsUrl()
        if !fm.fileExists(atPath: base.path) {
            try? fm.createDirectory(at: base, withIntermediateDirectories: true)
        }
        return base
    }

    private func ensureWorkspaceDirs() throws -> (home: URL, root: URL, workspace: URL, models: URL, imageModels: URL, generatedImages: URL) {
        let docs = documentsUrl().standardizedFileURL
        let root = docs.appendingPathComponent("LarpCode", isDirectory: true)
        let workspace = root.appendingPathComponent("Workspace", isDirectory: true)
        let models = root.appendingPathComponent("Models", isDirectory: true)
        let imageModels = root.appendingPathComponent("ImageModels", isDirectory: true)
        let generatedImages = root.appendingPathComponent("GeneratedImages", isDirectory: true)
        for dir in [workspace, models, imageModels, generatedImages] where !fm.fileExists(atPath: dir.path) {
            try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        }
        return (docs, root, workspace, models, imageModels, generatedImages)
    }

    private func resolvePath(_ raw: String) -> URL {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            return (try? ensureWorkspaceDirs().workspace) ?? documentsUrl()
        }
        if trimmed.hasPrefix("/") {
            return URL(fileURLWithPath: trimmed).standardizedFileURL
        }
        let base = (try? ensureWorkspaceDirs().workspace) ?? documentsUrl()
        return base.appendingPathComponent(trimmed).standardizedFileURL
    }

    private func restoreBookmarks() {
        guard let saved = UserDefaults.standard.array(forKey: bookmarksKey) as? [Data] else { return }
        var kept: [Data] = []
        for data in saved {
            var stale = false
            if let url = try? URL(resolvingBookmarkData: data, options: [], relativeTo: nil, bookmarkDataIsStale: &stale) {
                if url.startAccessingSecurityScopedResource() {
                    securityScopedUrls.append(url)
                }
                if stale, let refreshed = try? url.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil) {
                    kept.append(refreshed)
                } else {
                    kept.append(data)
                }
            }
        }
        UserDefaults.standard.set(kept, forKey: bookmarksKey)
    }

    private func saveBookmark(for url: URL) {
        var list = (UserDefaults.standard.array(forKey: bookmarksKey) as? [Data]) ?? []
        if let data = try? url.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil) {
            list.append(data)
            UserDefaults.standard.set(list, forKey: bookmarksKey)
        }
    }

    @objc func getPaths(_ call: CAPPluginCall) {
        do {
            let dirs = try ensureWorkspaceDirs()
            let stateFile = appSupportUrl().appendingPathComponent("larpcode-device-state.json")
            call.resolve([
                "home": dirs.home.path,
                "documents": dirs.home.path,
                "root": dirs.root.path,
                "defaultWorkspace": dirs.workspace.path,
                "modelsDir": dirs.models.path,
                "imageModelsDir": dirs.imageModels.path,
                "generatedImagesDir": dirs.generatedImages.path,
                "stateFile": stateFile.path,
            ])
        } catch {
            call.reject("Failed to resolve iOS workspace directories: \(error.localizedDescription)")
        }
    }

    @objc func listDir(_ call: CAPPluginCall) {
        guard let path = call.getString("path") else {
            call.reject("Missing path")
            return
        }
        let target = resolvePath(path)
        do {
            let urls = try fm.contentsOfDirectory(
                at: target,
                includingPropertiesForKeys: [.isDirectoryKey, .fileSizeKey, .contentModificationDateKey],
                options: []
            )
            let entries: [[String: Any]] = urls.sorted {
                $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending
            }.compactMap { item in
                let values = try? item.resourceValues(forKeys: [.isDirectoryKey, .fileSizeKey, .contentModificationDateKey])
                let isDir = values?.isDirectory ?? false
                return [
                    "name": item.lastPathComponent,
                    "path": item.path,
                    "type": isDir ? "directory" : "file",
                    "size": values?.fileSize ?? 0,
                    "mtimeMs": Int((values?.contentModificationDate?.timeIntervalSince1970 ?? 0) * 1000),
                ]
            }
            call.resolve(["entries": entries])
        } catch {
            call.reject("Failed to list directory \(target.path): \(error.localizedDescription)")
        }
    }

    @objc func findFiles(_ call: CAPPluginCall) {
        guard let root = call.getString("root") else {
            call.reject("Missing root")
            return
        }
        let limit = min(max(call.getInt("limit") ?? 500, 1), 2000)
        let typeFilter = call.getString("type") ?? "all"
        let rootUrl = resolvePath(root)
        let ignored: Set<String> = [".git", "node_modules", ".DS_Store", "DerivedData"]
        var results: [[String: Any]] = []

        guard let enumerator = fm.enumerator(
            at: rootUrl,
            includingPropertiesForKeys: [.isDirectoryKey],
            options: [.skipsPackageDescendants]
        ) else {
            call.resolve(["entries": []])
            return
        }

        let rootPrefix = rootUrl.path.hasSuffix("/") ? rootUrl.path : rootUrl.path + "/"
        while let item = enumerator.nextObject() as? URL {
            let name = item.lastPathComponent
            let isDir = (try? item.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) ?? false
            if ignored.contains(name) {
                if isDir { enumerator.skipDescendants() }
                continue
            }
            let rel = item.path.hasPrefix(rootPrefix) ? String(item.path.dropFirst(rootPrefix.count)) : item.lastPathComponent
            if rel.isEmpty { continue }
            if typeFilter == "file" && isDir { continue }
            if typeFilter == "directory" && !isDir { continue }
            results.append([
                "path": rel,
                "absolute": item.path,
                "type": isDir ? "directory" : "file",
            ])
            if results.count >= limit { break }
        }
        call.resolve(["entries": results])
    }

    @objc func grepFiles(_ call: CAPPluginCall) {
        guard let root = call.getString("root"), let pattern = call.getString("pattern"), !pattern.isEmpty else {
            call.reject("Missing root or pattern")
            return
        }
        let limit = min(max(call.getInt("limit") ?? 200, 1), 500)
        let rootUrl = resolvePath(root)
        guard let regex = try? NSRegularExpression(pattern: pattern, options: []) else {
            call.reject("Invalid regex pattern")
            return
        }
        let rootPrefix = rootUrl.path.hasSuffix("/") ? rootUrl.path : rootUrl.path + "/"
        let ignored: Set<String> = [".git", "node_modules", ".DS_Store", "DerivedData"]
        var matches: [[String: Any]] = []

        guard let enumerator = fm.enumerator(
            at: rootUrl,
            includingPropertiesForKeys: [.isDirectoryKey, .fileSizeKey],
            options: [.skipsPackageDescendants]
        ) else {
            call.resolve(["matches": []])
            return
        }

        while let item = enumerator.nextObject() as? URL {
            let values = try? item.resourceValues(forKeys: [.isDirectoryKey, .fileSizeKey])
            let isDir = values?.isDirectory ?? false
            if ignored.contains(item.lastPathComponent) {
                if isDir { enumerator.skipDescendants() }
                continue
            }
            if isDir { continue }
            if (values?.fileSize ?? 0) > 2 * 1024 * 1024 { continue }
            guard let data = try? Data(contentsOf: item),
                  let text = String(data: data, encoding: .utf8) else { continue }
            let rel = item.path.hasPrefix(rootPrefix) ? String(item.path.dropFirst(rootPrefix.count)) : item.lastPathComponent
            let lines = text.components(separatedBy: "\n")
            for (idx, line) in lines.enumerated() {
                let nsLine = line as NSString
                let range = NSRange(location: 0, length: nsLine.length)
                if regex.firstMatch(in: line, options: [], range: range) != nil {
                    matches.append([
                        "path": rel,
                        "line": idx + 1,
                        "text": String(line.prefix(300)),
                    ])
                    if matches.count >= limit {
                        call.resolve(["matches": matches])
                        return
                    }
                }
            }
        }
        call.resolve(["matches": matches])
    }

    @objc func readFile(_ call: CAPPluginCall) {
        guard let path = call.getString("path") else {
            call.reject("Missing path")
            return
        }
        let target = resolvePath(path)
        let encoding = call.getString("encoding") ?? "utf8"
        do {
            let data = try Data(contentsOf: target)
            if encoding == "base64" {
                call.resolve(["dataBase64": data.base64EncodedString(), "size": data.count])
                return
            }
            if let text = String(data: data, encoding: .utf8) {
                call.resolve(["content": text, "size": data.count, "binary": false])
            } else {
                call.resolve(["dataBase64": data.base64EncodedString(), "size": data.count, "binary": true])
            }
        } catch {
            call.reject("Failed to read file \(target.path): \(error.localizedDescription)")
        }
    }

    @objc func writeFile(_ call: CAPPluginCall) {
        guard let path = call.getString("path") else {
            call.reject("Missing path")
            return
        }
        let target = resolvePath(path)
        let data: Data
        if let base64 = call.getString("dataBase64") {
            guard let decoded = Data(base64Encoded: base64) else {
                call.reject("Invalid base64 payload")
                return
            }
            data = decoded
        } else {
            let content = call.getString("content") ?? ""
            data = Data(content.utf8)
        }

        do {
            let parent = target.deletingLastPathComponent()
            if !fm.fileExists(atPath: parent.path) {
                try fm.createDirectory(at: parent, withIntermediateDirectories: true)
            }
            try data.write(to: target, options: .atomic)
            call.resolve(["path": target.path, "size": data.count])
        } catch {
            call.reject("Failed to write file \(target.path): \(error.localizedDescription)")
        }
    }

    @objc func mkdir(_ call: CAPPluginCall) {
        guard let path = call.getString("path") else {
            call.reject("Missing path")
            return
        }
        let target = resolvePath(path)
        do {
            try fm.createDirectory(at: target, withIntermediateDirectories: true)
            call.resolve(["path": target.path])
        } catch {
            call.reject("Failed to create directory \(target.path): \(error.localizedDescription)")
        }
    }

    @objc func deletePath(_ call: CAPPluginCall) {
        guard let path = call.getString("path") else {
            call.reject("Missing path")
            return
        }
        let target = resolvePath(path)
        do {
            if fm.fileExists(atPath: target.path) {
                try fm.removeItem(at: target)
            }
            call.resolve(["deleted": true])
        } catch {
            call.reject("Failed to delete \(target.path): \(error.localizedDescription)")
        }
    }

    @objc func stat(_ call: CAPPluginCall) {
        guard let path = call.getString("path") else {
            call.reject("Missing path")
            return
        }
        let target = resolvePath(path)
        var isDir: ObjCBool = false
        let exists = fm.fileExists(atPath: target.path, isDirectory: &isDir)
        if !exists {
            call.resolve(["exists": false, "path": target.path])
            return
        }
        let attrs = try? fm.attributesOfItem(atPath: target.path)
        let size = (attrs?[.size] as? NSNumber)?.intValue ?? 0
        let mtime = (attrs?[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0
        call.resolve([
            "exists": true,
            "path": target.path,
            "type": isDir.boolValue ? "directory" : "file",
            "size": size,
            "mtimeMs": Int(mtime * 1000),
        ])
    }

    @objc func pickDirectory(_ call: CAPPluginCall) {
        presentPicker(call: call, mode: "directory", multiple: false)
    }

    @objc func pickFiles(_ call: CAPPluginCall) {
        presentPicker(call: call, mode: "files", multiple: call.getBool("multiple") ?? true)
    }

    private func presentPicker(call: CAPPluginCall, mode: String, multiple: Bool) {
        DispatchQueue.main.async {
            guard let presenter = self.bridge?.viewController else {
                call.reject("No active view controller")
                return
            }
            if self.pendingPickerCall != nil {
                self.pendingPickerCall?.resolve(["cancelled": true])
                self.pendingPickerCall = nil
            }
            self.pendingPickerCall = call
            self.pendingPickerMode = mode

            let types: [UTType] = mode == "directory" ? [.folder] : [.item]
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: types)
            picker.allowsMultipleSelection = multiple
            picker.delegate = self
            presenter.present(picker, animated: true)
        }
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        guard let call = pendingPickerCall else { return }
        pendingPickerCall = nil
        call.resolve(["cancelled": true])
    }

    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let call = pendingPickerCall else { return }
        pendingPickerCall = nil
        var paths: [String] = []
        for url in urls {
            if url.startAccessingSecurityScopedResource() {
                securityScopedUrls.append(url)
                saveBookmark(for: url)
            }
            paths.append(url.standardizedFileURL.path)
        }
        call.resolve(["paths": paths, "cancelled": false])
    }

    @objc func revealPath(_ call: CAPPluginCall) {
        guard let path = call.getString("path") else {
            call.reject("Missing path")
            return
        }
        let target = resolvePath(path)
        DispatchQueue.main.async {
            guard let presenter = self.bridge?.viewController else {
                call.resolve(["ok": false])
                return
            }
            let activity = UIActivityViewController(activityItems: [target], applicationActivities: nil)
            if let popover = activity.popoverPresentationController {
                popover.sourceView = presenter.view
                popover.sourceRect = CGRect(x: presenter.view.bounds.midX, y: presenter.view.bounds.maxY - 80, width: 1, height: 1)
            }
            presenter.present(activity, animated: true)
            call.resolve(["ok": true])
        }
    }

    private func buildRequest(_ call: CAPPluginCall, timeout: TimeInterval = 30) -> URLRequest? {
        guard let urlStr = call.getString("url"), let url = URL(string: urlStr) else {
            return nil
        }
        var request = URLRequest(url: url)
        let method = (call.getString("method") ?? "GET").uppercased()
        request.httpMethod = method
        request.timeoutInterval = timeout
        if let headers = call.getObject("headers") {
            for (key, value) in headers {
                if let str = value as? String {
                    request.setValue(str, forHTTPHeaderField: key)
                }
            }
        }
        if method != "GET" && method != "HEAD" {
            if let bodyBase64 = call.getString("bodyBase64"),
               !bodyBase64.isEmpty,
               let data = Data(base64Encoded: bodyBase64),
               !data.isEmpty {
                request.httpBody = data
            } else if let body = call.getString("body"), !body.isEmpty {
                request.httpBody = Data(body.utf8)
            }
        }
        return request
    }

    @objc func httpFetch(_ call: CAPPluginCall) {
        guard let request = buildRequest(call) else {
            call.reject("Invalid URL")
            return
        }
        URLSession.shared.dataTask(with: request) { data, response, error in
            if let error = error {
                call.reject("HTTP request failed: \(error.localizedDescription)")
                return
            }
            guard let http = response as? HTTPURLResponse else {
                call.reject("Non-HTTP response received")
                return
            }
            var headersOut: [String: String] = [:]
            for (key, value) in http.allHeaderFields {
                headersOut[String(describing: key).lowercased()] = String(describing: value)
            }
            call.resolve([
                "status": http.statusCode,
                "headers": headersOut,
                "bodyBase64": (data ?? Data()).base64EncodedString(),
            ])
        }.resume()
    }

    @objc func httpStreamStart(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), let request = buildRequest(call, timeout: 120) else {
            call.reject("Invalid stream id or URL")
            return
        }
        let task = streamSession.dataTask(with: request)
        streamQueue.sync {
            activeStreams[task.taskIdentifier] = (id: id, task: task)
        }
        task.resume()
        call.resolve(["started": true])
    }

    @objc func httpStreamAbort(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else {
            call.resolve(["aborted": false])
            return
        }
        var target: URLSessionDataTask?
        streamQueue.sync {
            for (_, entry) in activeStreams where entry.id == id {
                target = entry.task
                break
            }
        }
        target?.cancel()
        call.resolve(["aborted": target != nil])
    }

    public func urlSession(
        _ session: URLSession,
        dataTask: URLSessionDataTask,
        didReceive response: URLResponse,
        completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
    ) {
        let streamId = streamQueue.sync { activeStreams[dataTask.taskIdentifier]?.id }
        if let id = streamId, let http = response as? HTTPURLResponse {
            var headersOut: [String: String] = [:]
            for (key, value) in http.allHeaderFields {
                headersOut[String(describing: key).lowercased()] = String(describing: value)
            }
            notifyListeners("httpStreamResponse", data: [
                "id": id,
                "status": http.statusCode,
                "headers": headersOut,
            ])
        }
        completionHandler(.allow)
    }

    public func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        let streamId = streamQueue.sync { activeStreams[dataTask.taskIdentifier]?.id }
        guard let id = streamId, !data.isEmpty else { return }
        notifyListeners("httpStreamChunk", data: [
            "id": id,
            "dataBase64": data.base64EncodedString(),
        ])
    }

    public func urlSession(
        _ session: URLSession,
        downloadTask: URLSessionDownloadTask,
        didWriteData bytesWritten: Int64,
        totalBytesWritten: Int64,
        totalBytesExpectedToWrite: Int64
    ) {
        let nowMs = Int(Date().timeIntervalSince1970 * 1000)
        downloadQueue.sync {
            guard let entry = activeDownloads[downloadTask.taskIdentifier] else { return }
            let total = totalBytesExpectedToWrite > 0 ? totalBytesExpectedToWrite : 0
            let pct = total > 0 ? min(99, Int((Double(totalBytesWritten) / Double(total)) * 100.0)) : nil
            var state: [String: Any] = downloadStates[entry.id] ?? [:]
            state["taskId"] = entry.id
            state["phase"] = "downloading"
            state["downloadedBytes"] = totalBytesWritten
            if total > 0 { state["totalBytes"] = total }
            if let pct = pct { state["percent"] = pct }
            state["updatedAt"] = nowMs
            downloadStates[entry.id] = state
        }
    }

    public func urlSession(
        _ session: URLSession,
        downloadTask: URLSessionDownloadTask,
        didFinishDownloadingTo location: URL
    ) {
        let nowMs = Int(Date().timeIntervalSince1970 * 1000)
        let httpStatus = (downloadTask.response as? HTTPURLResponse)?.statusCode ?? 200
        downloadQueue.sync {
            guard let entry = activeDownloads[downloadTask.taskIdentifier] else { return }
            var state: [String: Any] = downloadStates[entry.id] ?? ["taskId": entry.id]
            if httpStatus >= 400 {
                state["phase"] = "error"
                state["error"] = "HTTP \(httpStatus)"
                state["updatedAt"] = nowMs
                downloadStates[entry.id] = state
                return
            }
            do {
                let parent = entry.destUrl.deletingLastPathComponent()
                if !fm.fileExists(atPath: parent.path) {
                    try fm.createDirectory(at: parent, withIntermediateDirectories: true)
                }
                if fm.fileExists(atPath: entry.destUrl.path) {
                    try fm.removeItem(at: entry.destUrl)
                }
                try fm.moveItem(at: location, to: entry.destUrl)
                let attrs = try? fm.attributesOfItem(atPath: entry.destUrl.path)
                let size = (attrs?[.size] as? NSNumber)?.int64Value ?? 0
                state["phase"] = "completed"
                state["percent"] = 100
                state["downloadedBytes"] = size
                state["totalBytes"] = size
                state["savedPath"] = entry.destUrl.path
                state["updatedAt"] = nowMs
                downloadStates[entry.id] = state
            } catch {
                state["phase"] = "error"
                state["error"] = error.localizedDescription
                state["updatedAt"] = nowMs
                downloadStates[entry.id] = state
            }
        }
    }

    public func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) {
        completionHandler(request)
    }

    public func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if let dlTask = task as? URLSessionDownloadTask {
            let nowMs = Int(Date().timeIntervalSince1970 * 1000)
            var retryEntry: (id: String, destUrl: URL, request: URLRequest, retriesLeft: Int, resumeData: Data?)?
            downloadQueue.sync {
                guard let entry = activeDownloads.removeValue(forKey: dlTask.taskIdentifier) else { return }
                guard let error = error else { return }
                let nsErr = error as NSError
                let isTransient = nsErr.code == NSURLErrorNetworkConnectionLost
                    || nsErr.code == NSURLErrorTimedOut
                    || nsErr.code == NSURLErrorNotConnectedToInternet
                    || nsErr.code == NSURLErrorCannotConnectToHost
                if isTransient && entry.retriesLeft > 0 {
                    let resumeData = nsErr.userInfo[NSURLSessionDownloadTaskResumeData] as? Data
                    var state: [String: Any] = downloadStates[entry.id] ?? ["taskId": entry.id]
                    state["phase"] = "downloading"
                    state.removeValue(forKey: "error")
                    state["updatedAt"] = nowMs
                    downloadStates[entry.id] = state
                    retryEntry = (entry.id, entry.destUrl, entry.request, entry.retriesLeft - 1, resumeData)
                    return
                }
                var state: [String: Any] = downloadStates[entry.id] ?? ["taskId": entry.id]
                state["phase"] = nsErr.code == NSURLErrorCancelled ? "cancelled" : "error"
                if nsErr.code != NSURLErrorCancelled {
                    state["error"] = error.localizedDescription
                }
                state["updatedAt"] = nowMs
                downloadStates[entry.id] = state
            }
            if let retry = retryEntry {
                downloadQueue.asyncAfter(deadline: .now() + 1.2) { [weak self] in
                    guard let self = self else { return }
                    let currentPhase = self.downloadStates[retry.id]?["phase"] as? String
                    if currentPhase == "cancelled" { return }
                    let nextTask: URLSessionDownloadTask
                    if let data = retry.resumeData, !data.isEmpty {
                        nextTask = self.downloadSession.downloadTask(withResumeData: data)
                    } else {
                        nextTask = self.downloadSession.downloadTask(with: retry.request)
                    }
                    self.activeDownloads[nextTask.taskIdentifier] = (
                        id: retry.id,
                        destUrl: retry.destUrl,
                        request: retry.request,
                        retriesLeft: retry.retriesLeft,
                        task: nextTask
                    )
                    nextTask.resume()
                }
            }
            return
        }

        let streamId: String? = streamQueue.sync {
            let entry = activeStreams.removeValue(forKey: task.taskIdentifier)
            return entry?.id
        }
        guard let id = streamId else { return }
        var payload: [String: Any] = ["id": id]
        if let error = error {
            payload["error"] = error.localizedDescription
        }
        notifyListeners("httpStreamEnd", data: payload)
    }

    @objc func downloadFile(_ call: CAPPluginCall) {
        guard let rawUrl = call.getString("url"),
              let url = URL(string: rawUrl),
              let scheme = url.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              let rawDest = call.getString("destPath"),
              !rawDest.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            call.reject("Invalid download url or destPath")
            return
        }

        let taskId = call.getString("taskId") ?? "iosdl-\(Int(Date().timeIntervalSince1970 * 1000))"
        let destUrl = resolvePath(rawDest)
        var request = URLRequest(url: url)
        request.httpMethod = "GET"
        request.setValue(
            "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 LarpCode/1.3",
            forHTTPHeaderField: "User-Agent"
        )
        if let headers = call.getObject("headers") {
            for (k, v) in headers {
                if let str = v as? String {
                    request.setValue(str, forHTTPHeaderField: k)
                }
            }
        }

        let task = downloadSession.downloadTask(with: request)
        let nowMs = Int(Date().timeIntervalSince1970 * 1000)
        downloadQueue.sync {
            latestDownloadId = taskId
            downloadStates[taskId] = [
                "taskId": taskId,
                "phase": "downloading",
                "percent": 0,
                "downloadedBytes": 0,
                "savedPath": destUrl.path,
                "updatedAt": nowMs,
            ]
            activeDownloads[task.taskIdentifier] = (id: taskId, destUrl: destUrl, request: request, retriesLeft: 3, task: task)
        }
        task.resume()
        call.resolve(["started": true, "taskId": taskId, "destPath": destUrl.path])
    }

    @objc func getDownloadStatus(_ call: CAPPluginCall) {
        let requestedId = call.getString("taskId")
        let state = downloadQueue.sync { () -> [String: Any] in
            if let id = requestedId, let found = downloadStates[id] {
                return found
            }
            if let latest = latestDownloadId, let found = downloadStates[latest] {
                return found
            }
            return [
                "taskId": requestedId ?? "idle",
                "phase": "idle",
                "updatedAt": Int(Date().timeIntervalSince1970 * 1000),
            ]
        }
        call.resolve(state)
    }

    @objc func cancelDownload(_ call: CAPPluginCall) {
        let requestedId = call.getString("taskId")
        var targets: [URLSessionDownloadTask] = []
        downloadQueue.sync {
            for (_, entry) in activeDownloads {
                if requestedId == nil || entry.id == requestedId {
                    targets.append(entry.task)
                }
            }
        }
        for task in targets {
            task.cancel()
        }
        call.resolve(["cancelled": !targets.isEmpty])
    }

    @objc func readState(_ call: CAPPluginCall) {
        let stateFile = appSupportUrl().appendingPathComponent("larpcode-device-state.json")
        guard fm.fileExists(atPath: stateFile.path),
              let data = try? Data(contentsOf: stateFile),
              let text = String(data: data, encoding: .utf8) else {
            call.resolve(["exists": false])
            return
        }
        call.resolve(["exists": true, "json": text])
    }

    @objc func writeState(_ call: CAPPluginCall) {
        guard let json = call.getString("json") else {
            call.reject("Missing json")
            return
        }
        let stateFile = appSupportUrl().appendingPathComponent("larpcode-device-state.json")
        do {
            try Data(json.utf8).write(to: stateFile, options: .atomic)
            call.resolve(["ok": true])
        } catch {
            call.reject("Failed to persist state: \(error.localizedDescription)")
        }
    }

    @objc func readBackup(_ call: CAPPluginCall) {
        let backupFile = appSupportUrl().appendingPathComponent("larpcode-backup.json")
        guard fm.fileExists(atPath: backupFile.path),
              let data = try? Data(contentsOf: backupFile),
              let text = String(data: data, encoding: .utf8) else {
            call.resolve(["exists": false])
            return
        }
        call.resolve(["exists": true, "json": text])
    }

    @objc func writeBackup(_ call: CAPPluginCall) {
        guard let json = call.getString("json") else {
            call.reject("Missing json")
            return
        }
        let backupFile = appSupportUrl().appendingPathComponent("larpcode-backup.json")
        do {
            try Data(json.utf8).write(to: backupFile, options: .atomic)
            call.resolve(["ok": true])
        } catch {
            call.reject("Failed to write backup: \(error.localizedDescription)")
        }
    }
}
