import AppKit
import WebKit

private let homeURL: URL = {
    guard let value = Bundle.main.object(forInfoDictionaryKey: "HADashboardURL") as? String,
          let parts = URLComponents(string: value),
          let scheme = parts.scheme?.lowercased(), ["http", "https"].contains(scheme),
          let host = parts.host, !host.isEmpty,
          parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
          parts.port.map({ (1...65535).contains($0) }) ?? true,
          let url = parts.url else {
        let alert = NSAlert()
        alert.messageText = "遥控器配置无效"
        alert.informativeText = "请使用有效的 Home Assistant 面板网址重新构建应用。"
        alert.runModal()
        exit(1)
    }
    return url
}()

final class RemoteController: NSViewController, WKNavigationDelegate, WKUIDelegate {
    enum PageState { case loading, ready, failed(String) }
    private(set) var webView: WKWebView!
    private var state: PageState = .loading
    private var started = false
    private let overlay = NSView()
    private let message = NSTextField(wrappingLabelWithString: "正在载入遥控器…")
    private let spinner = NSProgressIndicator()
    private let retry = NSButton(title: "重试", target: nil, action: nil)

    override func loadView() {
        view = NSView(frame: NSRect(x: 0, y: 0, width: 390, height: 650))
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        webView = WKWebView(frame: view.bounds, configuration: configuration)
        webView.autoresizingMask = [.width, .height]
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.setAccessibilityLabel("HA 菜单栏遥控网页")
        view.addSubview(webView)
        overlay.frame = view.bounds
        overlay.autoresizingMask = [.width, .height]
        overlay.wantsLayer = true
        overlay.layer?.backgroundColor = NSColor.windowBackgroundColor.cgColor
        view.addSubview(overlay)
        spinner.style = .spinning
        spinner.controlSize = .regular
        message.alignment = .center
        message.font = .systemFont(ofSize: 14)
        retry.target = self
        retry.action = #selector(loadHome)
        retry.bezelStyle = .rounded
        let stack = NSStackView(views: [spinner, message, retry])
        stack.orientation = .vertical
        stack.spacing = 18
        stack.translatesAutoresizingMaskIntoConstraints = false
        overlay.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: overlay.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: overlay.centerYAnchor),
            stack.widthAnchor.constraint(equalTo: overlay.widthAnchor, constant: -48)
        ])
        render(.loading)
    }

    func prepareToShow() {
        _ = view
        guard started else { loadHome(); return }
        if let url = webView.url,
           url.path != homeURL.path,
           !url.path.hasPrefix("/auth/") { loadHome() }
    }

    @objc func loadHome() {
        _ = view
        started = true
        render(.loading)
        webView.load(URLRequest(url: homeURL))
    }

    private func render(_ next: PageState) {
        state = next
        switch next {
        case .loading:
            overlay.isHidden = false
            retry.isHidden = true
            message.stringValue = "正在载入遥控器…"
            spinner.isHidden = false
            spinner.startAnimation(nil)
        case .ready:
            overlay.isHidden = true
            spinner.stopAnimation(nil)
        case .failed(let explanation):
            overlay.isHidden = false
            spinner.stopAnimation(nil)
            spinner.isHidden = true
            retry.isHidden = false
            message.stringValue = explanation
        }
    }

    private func allowed(_ url: URL) -> Bool {
        url.scheme?.lowercased() == homeURL.scheme?.lowercased() &&
        url.host?.lowercased() == homeURL.host &&
        (url.port ?? (url.scheme?.lowercased() == "https" ? 443 : 80)) == (homeURL.port ?? (homeURL.scheme?.lowercased() == "https" ? 443 : 80)) &&
        url.user == nil && url.password == nil
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, allowed(url), action.targetFrame != nil,
              !action.shouldPerformDownload else { decisionHandler(.cancel); return }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        guard let url = response.response.url, allowed(url), response.canShowMIMEType else {
            decisionHandler(.cancel)
            if response.isForMainFrame { render(.failed("无法显示此页面。请重新载入遥控器。")) }
            return
        }
        if let http = response.response as? HTTPURLResponse, http.statusCode >= 400,
           response.isForMainFrame {
            decisionHandler(.cancel)
            render(.failed("HA 菜单栏遥控页面暂时不可用（\(http.statusCode)）。请稍后重试。"))
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        render(.loading)
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { render(.ready) }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { failed(error) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { failed(error) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        render(.failed("遥控页面已停止响应。请重试。"))
    }
    private func failed(_ error: Error) {
        let issue = error as NSError
        guard issue.domain != NSURLErrorDomain || issue.code != NSURLErrorCancelled else { return }
        let networkCodes = [NSURLErrorNotConnectedToInternet, NSURLErrorCannotConnectToHost,
                            NSURLErrorCannotFindHost, NSURLErrorTimedOut, NSURLErrorNetworkConnectionLost]
        let text = issue.domain == NSURLErrorDomain && networkCodes.contains(issue.code)
            ? "无法连接 Home Assistant。请确认网络和服务器状态，然后重试。"
            : "HA 菜单栏遥控页面载入失败。请重试。"
        render(.failed(text))
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? { nil }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    private var statusItem: NSStatusItem!
    private let popover = NSPopover()
    private let remote = RemoteController()
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)
        let mainMenu = NSMenu()
        let editItem = NSMenuItem(title: "编辑", action: nil, keyEquivalent: "")
        let editMenu = NSMenu(title: "编辑")
        for (title, selector, key) in [
            ("撤销", "undo:", "z"), ("剪切", "cut:", "x"),
            ("复制", "copy:", "c"), ("粘贴", "paste:", "v"),
            ("全选", "selectAll:", "a")
        ] {
            editMenu.addItem(withTitle: title, action: Selector(selector), keyEquivalent: key)
        }
        editItem.submenu = editMenu
        mainMenu.addItem(editItem)
        NSApp.mainMenu = mainMenu
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        if let button = statusItem.button {
            let icon = NSImage(systemSymbolName: "house", accessibilityDescription: "HA 菜单栏遥控")
            icon?.isTemplate = true
            button.image = icon
            button.toolTip = "HA 菜单栏遥控"
            button.setAccessibilityLabel("HA 菜单栏遥控")
            button.target = self
            button.action = #selector(clicked(_:))
            button.sendAction(on: [.leftMouseUp, .rightMouseUp])
        }
        popover.behavior = .transient
        popover.animates = true
        popover.contentViewController = remote
    }
    @objc private func clicked(_ sender: Any?) {
        if NSApp.currentEvent?.type == .rightMouseUp {
            popover.performClose(nil)
            let menu = NSMenu(title: "HA 菜单栏遥控")
            for (title, action) in [("打开遥控器", #selector(openRemote)), ("重新载入", #selector(reloadRemote))] {
                let item = menu.addItem(withTitle: title, action: action, keyEquivalent: "")
                item.target = self
            }
            menu.addItem(.separator())
            let quit = menu.addItem(withTitle: "退出遥控器", action: #selector(quitApp), keyEquivalent: "")
            quit.target = self
            statusItem.menu = menu
            statusItem.button?.performClick(nil)
            statusItem.menu = nil
        } else if popover.isShown { popover.performClose(nil) }
        else { openRemote() }
    }
    @objc private func openRemote() {
        guard let button = statusItem.button else { return }
        remote.prepareToShow()
        let screen = button.window?.screen ?? NSScreen.main
        let available = screen?.visibleFrame.size ?? NSSize(width: 1440, height: 900)
        popover.contentSize = NSSize(width: min(390, max(240, available.width - 24)),
                                     height: min(650, max(300, available.height - 40)))
        NSApp.activate(ignoringOtherApps: true)
        popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
        popover.contentViewController?.view.window?.makeKey()
        remote.view.window?.makeFirstResponder(remote.webView)
    }
    @objc private func reloadRemote() { remote.loadHome(); openRemote() }
    @objc private func quitApp() { NSApp.terminate(nil) }
}

let application = NSApplication.shared
let delegate = AppDelegate()
application.delegate = delegate
application.run()
