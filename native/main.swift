import Cocoa
import WebKit
import UserNotifications

final class App: NSObject, NSApplicationDelegate, WKScriptMessageHandlerWithReply, WKScriptMessageHandler, WKNavigationDelegate, NSWindowDelegate {
    var releaseQuit=false
    var mcp=[String:MCPConnection]()
    var bindings=[NSMenuItem]()
    var window:NSWindow!
    var web:WKWebView!
    var shells:[Int:Terminal] = [:]
    var requests:[Int:Task<Void,Never>] = [:]
    let api = Provider()
    let workflows = WorkflowRunner()
    var dockAlerts=Set<String>()
    #if TESTING
    let layoutKey = "workspaceTest." + (ProcessInfo.processInfo.environment["FLUX_TEST_LAYOUT"] ?? UUID().uuidString)
    #else
    let layoutKey = "workspaceLayout.v1"
    #endif
    #if TESTING
    var profileKey:String {layoutKey+".profiles"}
    #else
    let profileKey="profiles"
    #endif
    var sshKey:String { layoutKey+".ssh" }
    var sshProfiles:String { UserDefaults.standard.string(forKey:sshKey) ?? "[]" }
    let index = Bundle.main.url(forResource:"index",withExtension:"html")!
    func applicationDidFinishLaunching(_ notification:Notification) {
        startRelease()
        let config = WKWebViewConfiguration()
        config.userContentController.addScriptMessageHandler(self,contentWorld:.page,name:"flux")
        config.userContentController.add(self, name:"terminalInput")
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
        let updates=app.addItem(withTitle:"Обновления и диагностика…",action:#selector(shortcut(_:)),keyEquivalent:"")
        updates.tag=27;updates.target=self
        app.addItem(.separator())
        app.addItem(withTitle:"Завершить Flux",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q")
        let terminal = submenu("Терминал")
        for (i,pair) in [("Новая вкладка","t"),("Закрыть панель или вкладку","w"),("Поиск","f"),("Ассистент","j"),("История","y"),("Очистить","k"),("Настройки моделей",","),("Увеличить","="),("Уменьшить","-"),("Исходный размер","0")].enumerated() {
            let item = terminal.addItem(withTitle:pair.0,action:#selector(shortcut(_:)),keyEquivalent:pair.1)
            item.tag = i
            item.target = self
            bindings.append(item)
        }
        terminal.addItem(.separator())
        let workspaceItems:[(String,String,NSEvent.ModifierFlags)] = [
            ("Разделить справа","d",.command),("Разделить снизу","d",[.command,.shift]),
            ("Следующая панель","]",[.command,.option]),("Предыдущая панель","[",[.command,.option]),
            ("Рабочие пространства","k",[.command,.shift]),("Серверы SSH","s",[.command,.shift]),
            ("Редактор файлов","e",[.command,.shift]),("Сохранить файл","s",.command),
            ("Палитра команд","p",.command),("Центр автоматизации","r",[.command,.shift]),
            ("Мониторинг серверов","m",[.command,.shift]),
            ("Инфраструктура","i",[.command,.shift]),
            ("Git-центр","g",[.command,.shift]),
            ("Память проектов","l",[.command,.shift]),("Общая история","y",[.command,.shift]),
            ("Персонализация",",",[.command,.option]),("Центр MCP","b",[.command,.shift])]
        for (i,pair) in workspaceItems.enumerated() {
            let item = terminal.addItem(withTitle:pair.0,action:#selector(shortcut(_:)),keyEquivalent:pair.1)
            item.keyEquivalentModifierMask = pair.2
            item.tag = 10+i
            item.target = self
            bindings.append(item)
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
    func webViewWebContentProcessDidTerminate(_ webView:WKWebView){
        guard !releaseQuit else{return}
        releaseEvent("Процесс интерфейса остановлен")
        requests.values.forEach{$0.cancel()}
        workflows.stopAll()
        Array(mcp.values).forEach{$0.stop()}
        let alert=NSAlert()
        alert.messageText="Интерфейс Flux неожиданно завершился"
        alert.informativeText="При перезапуске откроется сохранённая раскладка. Текущие сеансы завершатся. Несохранённые изменения могут быть потеряны."
        alert.addButton(withTitle:"Перезапустить Flux")
        alert.addButton(withTitle:"Выйти")
        releaseQuit=true
        guard alert.runModal() == .alertFirstButtonReturn else{NSApp.terminate(nil);return}
        let options=NSWorkspace.OpenConfiguration()
        options.createsNewApplicationInstance=true
        endRelease()
        NSWorkspace.shared.openApplication(at:Bundle.main.bundleURL,configuration:options){_,error in
            DispatchQueue.main.async{
                if let error{NSAlert(error:error).runModal()}
                NSApp.terminate(nil)
            }
        }
    }
    func windowShouldClose(_ sender:NSWindow)->Bool {
        let alert = NSAlert()
        alert.messageText = "Завершить все сеансы терминала?"
        alert.informativeText = "Несохранённые изменения в редакторе будут потеряны."
        alert.addButton(withTitle:"Завершить")
        alert.addButton(withTitle:"Отмена")
        return alert.runModal() == .alertFirstButtonReturn
    }
    func applicationShouldTerminate(_ sender:NSApplication)->NSApplication.TerminateReply {
        !releaseQuit && window.isVisible && !windowShouldClose(window) ? .terminateCancel : .terminateNow
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication)->Bool {true}
    func applicationWillTerminate(_ notification:Notification) { endRelease(); Array(mcp.values).forEach{$0.stop()}; workflows.stopAll(); shells.values.forEach{$0.stop()} }
    // Interactive input is one-way. Only the PTY response needs to reach WebKit.
    func userContentController(_ controller:WKUserContentController, didReceive message:WKScriptMessage) {
        guard message.name == "terminalInput", message.frameInfo.isMainFrame, web.url == index,
              let body = message.body as? Object, let id = body["id"] as? Int,
              let text = body["text"] as? String else { return }
        shells[id]?.input(text)
    }
    func userContentController(_ controller:WKUserContentController,didReceive message:WKScriptMessage,replyHandler:@escaping(Any?,String?)->Void) {
        guard message.frameInfo.isMainFrame, web.url == index, let b = message.body as? Object, let op = b["op"] as? String else {replyHandler(nil,"Access denied"); return}
        let id = b["id"] as? Int ?? 0
        let rows = b["rows"] as? Int32 ?? 24, cols = b["cols"] as? Int32 ?? 80
        let text = b["text"] as? String ?? ""
        do {
            if op.hasPrefix("release"){try handleRelease(op,b,replyHandler);return}
            switch op {
            case "mcpLoad","mcpSave","mcpOpen","mcpPing","mcpInvoke","mcpStop":
                try handleMCP(op,b,replyHandler)
                return
            case "appearanceInfo":
                replyHandler(appearanceInfo(),nil)
                return
            case "appearanceApply","appearanceSave":
                guard text.utf8.count<=512000 else {throw Failure("Слишком много профилей.")}
                if op=="appearanceApply" {try applyAppearance(b)}
                if !text.isEmpty {UserDefaults.standard.set(text,forKey:appearanceKey)}
            case "appearanceImport","appearanceExport":
                replyHandler(try exchangeAppearance(op=="appearanceExport",text),nil)
                return
            case "commandNotice":
                commandNotice(b)
            case "allowNotices":
                UNUserNotificationCenter.current().requestAuthorization(options:[.alert]) { granted,error in
                    DispatchQueue.main.async {replyHandler(granted,error?.localizedDescription)}
                }
                return
            case "memoryLoad","memorySave","memoryDelete":
                let slot=b["slot"] as? String ?? ""
                let namespace=layoutKey
                DispatchQueue.global(qos:.userInitiated).async {
                    do {
                        let result=try ProjectMemory.access(op,id:slot,namespace:namespace,text:text)
                        DispatchQueue.main.async {replyHandler(result,nil)}
                    } catch {DispatchQueue.main.async {replyHandler(nil,error.localizedDescription)}}
                }
                return
            case "infraHistory":
                replyHandler(UserDefaults.standard.string(forKey:layoutKey+".infra"),nil)
                return
            case "infraRecord":
                guard text.utf8.count<=500_000 else {throw Failure("Журнал переполнен.")}
                UserDefaults.standard.set(text,forKey:layoutKey+".infra")
            case "monitorLoad":
                replyHandler(UserDefaults.standard.string(forKey:layoutKey+".monitor"),nil)
                return
            case "monitorSave":
                guard text.utf8.count<1024 else {throw Failure("Проверьте параметры мониторинга.")}
                UserDefaults.standard.set(text,forKey:layoutKey+".monitor")
            case "monitorStream":
                try workflows.start(id,b,profiles:sshProfiles,stream:{ [weak self] chunk in
                    self?.web.evaluateJavaScript("window.monitorChunk?.(\(id),'\(chunk)')")
                },reply:replyHandler)
                return
            case "workflowLoad":
                replyHandler(UserDefaults.standard.string(forKey:layoutKey+".workflows"),nil)
                return
            case "workflowSave":
                guard text.utf8.count<=1_000_000 else {throw Failure("Библиотека слишком большая. Удалите ненужные сценарии.")}
                UserDefaults.standard.set(text,forKey:layoutKey+".workflows")
            case "workflowRun","monitorPoll","infraRead","infraWrite","gitRead","gitWrite","memoryScan":
                try workflows.start(id,b,profiles:sshProfiles,reply:replyHandler)
                return
            case "workflowStop": workflows.stop(id)
            case "workflowAlert","monitorAlert":
                if text.isEmpty {dockAlerts.remove(op)} else {dockAlerts.insert(op)}
                NSApp.dockTile.badgeLabel = dockAlerts.isEmpty ? nil : "!"
                if !text.isEmpty && !NSApp.isActive {NSApp.requestUserAttention(.informationalRequest)}
            case "loadSSH":
                replyHandler(sshProfiles,nil)
                return
            case "importSSH":
                replyHandler(try sshAliases(),nil)
                return
            case "saveSSH":
                let list = try SSHProfile.parse(text)
                UserDefaults.standard.set(String(decoding:try JSONEncoder().encode(list),as:UTF8.self),forKey:sshKey)
            case "loadLayout":
                replyHandler(UserDefaults.standard.string(forKey:layoutKey),nil)
                return
            case "saveLayout":
                UserDefaults.standard.set(text,forKey:layoutKey)
            case "cwd":
                guard let shell = shells[id] else { throw Failure("Сеанс уже закрыт.") }
                replyHandler(processCwd(shell.pid,fallback:""),nil)
                return
            case "open","connectSSH":
                var ssh:SSHProfile?
                if op=="connectSSH" {
                    guard let key=b["profileID"] as? String,
                          let item=try SSHProfile.parse(sshProfiles).first(where:{$0.id==key})
                    else {throw Failure("Профиль SSH не найден.")}
                    ssh=item
                }
                #if TESTING
                var directory = FileManager.default.currentDirectoryPath+"/dist/test-home"
                #else
                var directory = NSHomeDirectory()
                #endif
                if text.hasPrefix("/"), !text.utf8.contains(0), FileManager.default.isExecutableFile(atPath:text) {
                    var folder:ObjCBool = false
                    if FileManager.default.fileExists(atPath:text,isDirectory:&folder), folder.boolValue { directory = text }
                }
                shells[id] = try Terminal(rows,cols,directory:directory,ssh:ssh) { [weak self] data in
                    if data == nil { self?.shells[id] = nil }
                    self?.web.evaluateJavaScript("window.output(\(id),'\(data ?? "")')")
                }
                replyHandler(directory,nil)
                return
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
                if let address=b["base"] as? String {
                    let base=try api.endpoint(address)
                    if let token=b["token"] as? String { _ = try api.key(base,update:token) }
                }
                UserDefaults.standard.set(text,forKey:profileKey)
            case "load":
                if let saved=UserDefaults.standard.string(forKey:profileKey){replyHandler(saved,nil);return}
                #if TESTING
                if let port=ProcessInfo.processInfo.environment["FLUX_MOCK_PORT"], Int(port) != nil {
                    let profile = ["base":"http://127.0.0.1:\(port)/v1","model":"test"]
                    let data = try JSONSerialization.data(withJSONObject:["index":0,"profiles":Array(repeating:profile,count:8)])
                    replyHandler(String(decoding:data,as:UTF8.self),nil)
                    return
                }
                #endif
                replyHandler(UserDefaults.standard.string(forKey:profileKey) ?? "",nil);return
            case "cancel": requests[id]?.cancel()
            case "complete":
                guard let shell = shells[id] else { replyHandler(["start":0,"end":0,"words":[String]()],nil); return }
                let cursor = b["cursor"] as? Int ?? (text as NSString).length
                let path = (ProcessInfo.processInfo.environment["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin")+":/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin"
                let pid = shell.pid
                DispatchQueue.global(qos: .userInitiated).async {
                    let result = completeInput(text, cursor: cursor, cwd: processCwd(pid), path: path)
                    DispatchQueue.main.async { replyHandler(result, nil) }
                }
                return
            case "adminFile":
                guard let shell=shells[id],let root=shell.agentRoot,b["root"] as? String==root,
                      b["target"] as? Int32==shell.pid,commandTarget(shell.fd,shell.pid)==shell.pid,
                      let path=b["path"] as? String, text.utf8.count<=120000 else {throw Failure("Область задачи изменилась.")}
                _ = try agentPath(path,root:root)
                try runLocalChange(text,root:root,reply:replyHandler)
                return
            case "fs_list","fs_read":
                guard let shell = shells[id], let root = shell.agentRoot,
                      commandTarget(shell.fd,shell.pid) == shell.pid else { throw Failure("Сеанс изменился.") }
                let path = try agentPath(text,root:root)
                if op == "fs_list" { replyHandler(try fsList(path,cwd:root),nil) }
                else {replyHandler(try fsRead(path,cwd:root),nil)}
                return
            case "chat","models","embeddings":
                requests[id] = Task { @MainActor in
                    defer { requests[id] = nil }
                    do {
                        let value = try await api.request(b) { [weak self] chunk in
                            let data=Data(chunk.utf8).base64EncodedString()
                            self?.web.evaluateJavaScript("window.fluxDelta?.(\(id),'\(data)')")
                        }
                        replyHandler(value,nil)
                    }
                    catch { replyHandler(nil,error.localizedDescription) }
                }
                return
            default: throw Failure("Unknown operation")
            }
            replyHandler(true,nil)
        } catch {
            if op.range(of:"^[A-Za-z_]{1,40}$",options:.regularExpression) != nil {releaseEvent("Ошибка операции · "+op)}
            replyHandler(nil,error.localizedDescription)
        }
    }
}
let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
