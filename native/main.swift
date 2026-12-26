import Cocoa
import WebKit

final class App: NSObject, NSApplicationDelegate, WKScriptMessageHandlerWithReply, WKNavigationDelegate, NSWindowDelegate {
    var window:NSWindow!
    var web:WKWebView!
    var shells:[Int:Terminal] = [:]
    var requests:[Int:Task<Void,Never>] = [:]
    let api = Provider()
    let index = Bundle.main.url(forResource:"index",withExtension:"html")!
    func applicationDidFinishLaunching(_ notification:Notification) {
        let config = WKWebViewConfiguration()
        config.userContentController.addScriptMessageHandler(self,contentWorld:.page,name:"flux")
        web = WKWebView(frame:.zero,configuration:config)
        web.navigationDelegate = self
        window = NSWindow(contentRect:NSMakeRect(0,0,1240,790),styleMask:[.titled,.closable,.resizable,.miniaturizable,.fullSizeContentView],backing:.buffered,defer:false)
        window.title = "Flux"
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.appearance = NSAppearance(named:.darkAqua)
        window.minSize = NSMakeSize(780,480)
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.contentView = web
        window.center()
        window.setFrameAutosaveName("Flux")
        let menu = NSMenu()
        func submenu(_ name:String)->NSMenu {
            let item = NSMenuItem()
            menu.addItem(item)
            let sub = NSMenu(title:name)
            item.submenu = sub
            return sub
        }
        let app = submenu("Flux")
        app.addItem(withTitle:"Завершить Flux",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q")
        let terminal = submenu("Терминал")
        for (i,pair) in [("Новая вкладка","t"),("Закрыть вкладку","w"),("Поиск","f"),("Ассистент","j"),("История","y"),("Очистить","k"),("Настройки",","),("Увеличить","="),("Уменьшить","-"),("Исходный размер","0")].enumerated() {
            let item = terminal.addItem(withTitle:pair.0,action:#selector(shortcut(_:)),keyEquivalent:pair.1)
            item.tag = i
            item.target = self
        }
        let edit = submenu("Правка")
        for (title,name,key) in [("Отменить","undo:","z"),("Вырезать","cut:","x"),("Копировать","copy:","c"),("Вставить","paste:","v"),("Выделить всё","selectAll:","a")] {
            edit.addItem(withTitle:title,action:Selector(name),keyEquivalent:key)
        }
        NSApp.mainMenu = menu
        web.loadFileURL(index,allowingReadAccessTo:index.deletingLastPathComponent())
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
        #if TESTING
        runChecks(self)
        #endif
    }
    @objc func shortcut(_ sender:NSMenuItem) { web.evaluateJavaScript("window.shortcut?.(\(sender.tag))") }
    func webView(_ webView:WKWebView, decidePolicyFor action:WKNavigationAction,decisionHandler:@escaping(WKNavigationActionPolicy)->Void) {
        decisionHandler(action.request.url == index ? .allow : .cancel)
    }
    func windowShouldClose(_ sender:NSWindow)->Bool {
        if shells.isEmpty {return true}
        let alert = NSAlert()
        alert.messageText = "Завершить все сеансы терминала?"
        alert.addButton(withTitle:"Завершить")
        alert.addButton(withTitle:"Отмена")
        return alert.runModal() == .alertFirstButtonReturn
    }
    func applicationShouldTerminate(_ sender:NSApplication)->NSApplication.TerminateReply {
        window.isVisible && !windowShouldClose(window) ? .terminateCancel : .terminateNow
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication)->Bool {true}
    func applicationWillTerminate(_ notification:Notification) { shells.values.forEach{$0.stop()} }
    func userContentController(_ controller:WKUserContentController,didReceive message:WKScriptMessage,replyHandler:@escaping(Any?,String?)->Void) {
        guard message.frameInfo.isMainFrame, web.url == index, let b = message.body as? Object, let op = b["op"] as? String else {replyHandler(nil,"Access denied"); return}
        let id = b["id"] as? Int ?? 0
        let rows = b["rows"] as? Int32 ?? 24, cols = b["cols"] as? Int32 ?? 80
        let text = b["text"] as? String ?? ""
        do {
            switch op {
            case "open":
                shells[id] = try Terminal(rows,cols) { [weak self] data in
                    if data == nil { self?.shells[id] = nil }
                    self?.web.evaluateJavaScript("window.output(\(id),'\(data ?? "")')")
                }
            case "endScope": shells[id]?.agentRoot = nil
            case "target", "execute", "remoteExecute", "scope":
                guard let shell = shells[id] else { throw Failure("Сеанс уже закрыт.") }
                let target = commandTarget(shell.fd,shell.pid)
                guard target != 0 else { throw Failure("Дождитесь приглашения zsh или SSH.") }
                if op == "target" { replyHandler(Int(target),nil);return }
                guard b["target"] as? Int32 == target else { throw Failure("Сеанс изменился.") }
                if op == "scope" {
                    let root = processCwd(shell.pid,fallback:"")
                    guard target == shell.pid, !root.isEmpty else { throw Failure("Не удалось определить каталог.") }
                    shell.agentRoot = root
                    replyHandler(root,nil)
                    return
                }
                guard op != "remoteExecute" || target < 0, !text.isEmpty,
                      text.utf8.count <= (op == "remoteExecute" ? 600000 : 2000),
                      text.rangeOfCharacter(from:.controlCharacters.union(.newlines)) == nil
                else { throw Failure("Сеанс изменился или команда содержит недопустимые символы.") }
                shell.input(text+"\r",target:target) { ok in
                    replyHandler(nil,ok ? nil : "Сеанс изменился. Отправка остановлена.")
                }
                return
            case "write": shells[id]?.input(text)
            case "resize": if let shell = shells[id] { resizeTTY(shell.fd,rows,cols) }
            case "close": shells.removeValue(forKey:id)?.stop()
            case "drag": if let event = NSApp.currentEvent, event.type == .leftMouseDown || event.type == .leftMouseDragged {window.performDrag(with:event)}
            case "copy": NSPasteboard.general.clearContents(); NSPasteboard.general.setString(text,forType:.string)
            case "ollama":
                guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier:"com.electron.ollama") else { throw Failure("Установите Ollama или запустите ollama serve.") }
                let options = NSWorkspace.OpenConfiguration()
                options.activates = false
                NSWorkspace.shared.openApplication(at:url,configuration:options) { _,error in
                    if let error { replyHandler(nil,error.localizedDescription) }
                    else { replyHandler(true,nil) }
                }
                return
            case "save":
                let base = try api.endpoint(b["base"] as? String ?? "")
                if let token = b["token"] as? String { _ = try api.key(base,update:token) }
                UserDefaults.standard.set(text,forKey:"profiles")
            case "load":
                #if TESTING
                if let port=ProcessInfo.processInfo.environment["FLUX_MOCK_PORT"], Int(port) != nil {
                    let profile = ["base":"http://127.0.0.1:\(port)/v1","model":"test"]
                    let data = try JSONSerialization.data(withJSONObject:["index":0,"profiles":Array(repeating:profile,count:8)])
                    replyHandler(String(decoding:data,as:UTF8.self),nil)
                    return
                }
                #endif
                replyHandler(UserDefaults.standard.string(forKey:"profiles") ?? "",nil);return
            case "cancel": requests[id]?.cancel()
            case "complete":
                guard let shell = shells[id] else { replyHandler(["start":0,"end":0,"words":[String]()],nil); return }
                let cursor = b["cursor"] as? Int ?? (text as NSString).length
                let path = (ProcessInfo.processInfo.environment["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin")+":/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin"
                replyHandler(completeInput(text, cursor: cursor, cwd: processCwd(shell.pid), path: path), nil)
                return
            case "fs_list","fs_read","fs_write":
                guard let shell = shells[id], let root = shell.agentRoot,
                      commandTarget(shell.fd,shell.pid) == shell.pid else { throw Failure("Сеанс изменился.") }
                let path = try agentPath(text,root:root)
                if op == "fs_list" { replyHandler(try fsList(path,cwd:root),nil) }
                else if op == "fs_read" { replyHandler(try fsRead(path,cwd:root),nil) }
                else {
                    guard let content = b["content"] as? String else { throw Failure("Нет содержимого файла.") }
                    replyHandler(try fsWrite(path,cwd:root,content:content),nil)
                }
                return
            case "chat","models":
                requests[id] = Task { @MainActor in
                    defer { requests[id] = nil }
                    do { let value = try await api.request(b); replyHandler(value,nil) }
                    catch { replyHandler(nil,error.localizedDescription) }
                }
                return
            default: throw Failure("Unknown operation")
            }
            replyHandler(true,nil)
        } catch { replyHandler(nil,error.localizedDescription) }
    }
}
let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
