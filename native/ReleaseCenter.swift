import Cocoa
import UniformTypeIdentifiers

extension App {
    var rel:String {layoutKey+".release."}
    var releaseDir:URL {
        #if TESTING
        return URL(fileURLWithPath:FileManager.default.currentDirectoryPath).appendingPathComponent("dist/"+layoutKey+".releases")
        #else
        return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Flux/Releases")
        #endif
    }
    var releaseKeys:[String] {
        [layoutKey,profileKey,sshKey,appearanceKey,mcpKey,layoutKey+".monitor",layoutKey+".workflows",layoutKey+".infra",rel+"automatic"]
    }
    var backups:[Object] {UserDefaults.standard.array(forKey:rel+"copies") as? [Object] ?? []}
    var installed:Bool {
        let path=Bundle.main.bundleURL.path
        return path=="/Applications/Flux.app" || path==NSHomeDirectory()+"/Applications/Flux.app"
    }
    var crashFolder:URL{FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/DiagnosticReports")}
    func releaseEvent(_ text:String){
        let key=rel+"log",d=UserDefaults.standard
        var log=d.stringArray(forKey:key) ?? []
        log.insert(ISO8601DateFormatter().string(from:Date())+" · "+String(text.prefix(220)),at:0)
        d.set(Array(log.prefix(150)),forKey:key)
    }
    func startRelease(){
        let d=UserDefaults.standard
        let version=(try? FluxRelease.version(Bundle.main.bundleURL).label) ?? ""
        if d.string(forKey:rel+"checkedBuild") != version {
            for key in ["last","latest","failure"] {d.removeObject(forKey:rel+key)}
            d.set(version,forKey:rel+"checkedBuild")
        }
        let previous=d.integer(forKey:rel+"pid")
        if previous>0 && (previous==Int(getpid()) || kill(pid_t(previous),0) != 0){
            releaseEvent("Предыдущий сеанс завершился нештатно. Проверьте отчёты macOS.")
        }
        d.set(Int(getpid()),forKey:rel+"pid")
        releaseEvent("Запуск Flux "+version)
    }
    func endRelease(){
        let d=UserDefaults.standard
        if d.integer(forKey:rel+"pid")==Int(getpid()){d.removeObject(forKey:rel+"pid")}
        d.synchronize()
    }
    func releaseStorage()throws{
        let fm=FileManager.default
        try fm.createDirectory(at:releaseDir,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        guard try releaseDir.resourceValues(forKeys:[.isSymbolicLinkKey]).isSymbolicLink != true else {throw Failure("Папка резервных копий не должна быть ссылкой.")}
        try fm.setAttributes([.posixPermissions:0o700],ofItemAtPath:releaseDir.path)
    }
    @discardableResult func snapshotSettings(_ reason:String)throws->String{
        try releaseStorage()
        let defaults=UserDefaults.standard
        var values=Object()
        for key in releaseKeys {values[key]=defaults.object(forKey:key)}
        let raw=try sealSnapshot(PropertyListSerialization.data(fromPropertyList:values,format:.binary,options:0))
        let id=UUID().uuidString,file=releaseDir.appendingPathComponent(id+".plist")
        try raw.write(to:file,options:.atomic)
        try FileManager.default.setAttributes([.posixPermissions:0o600],ofItemAtPath:file.path)
        let record:Object=["id":id,"encrypted":true,"date":Date().timeIntervalSince1970,"reason":reason,"bytes":raw.count,"hash":try FluxRelease.digest(file)]
        let list=[record]+backups
        defaults.set(Array(list.prefix(10)),forKey:rel+"copies")
        for old in list.dropFirst(10){
            if let key=old["id"] as? String,UUID(uuidString:key) != nil {try? FileManager.default.removeItem(at:releaseDir.appendingPathComponent(key+".plist"))}
        }
        releaseEvent("Резервная копия настроек · "+reason)
        return id
    }
    func restoreSettings(_ id:String)throws{
        guard UUID(uuidString:id) != nil,let item=backups.first(where:{$0["id"] as? String==id}) else{throw Failure("Копия не найдена.")}
        let file=releaseDir.appendingPathComponent(id+".plist")
        guard try FluxRelease.digest(file)==item["hash"] as? String else{throw Failure("Контрольная сумма резервной копии не совпала.")}
        let values=try readSnapshot(Data(contentsOf:file),encrypted:item["encrypted"] as? Bool == true)
        try snapshotSettings("Перед восстановлением")
        let d=UserDefaults.standard
        for key in releaseKeys{
            if let value=values[key]{d.set(value,forKey:key)}
            else{d.removeObject(forKey:key)}
        }
        releaseEvent("Настройки восстановлены")
        d.synchronize()
    }
    func releaseConfirm(_ title:String,_ message:String,_ action:String)->Bool{
        let alert=NSAlert()
        alert.messageText=title;alert.informativeText=message+"\n\nFlux закроется вместе с сеансами. Сохраните изменения. Откройте приложение снова вручную."
        alert.addButton(withTitle:"Отмена")
        alert.addButton(withTitle:action)
        return alert.runModal() == .alertSecondButtonReturn
    }
    func replaceRelease(rollback:Bool)throws{
        let fm=FileManager.default,app=Bundle.main.bundleURL,d=UserDefaults.standard
        guard installed else{throw Failure("Для замены откройте Flux из папки Applications.")}
        guard NSRunningApplication.runningApplications(withBundleIdentifier:FluxRelease.identifier).count<=1 else{throw Failure("Закройте другие копии Flux.")}
        try releaseStorage()
        let prev=d.dictionary(forKey:rel+"previous") ?? [:]
        let current=try FluxRelease.version(app),team=try FluxRelease.verify(app)
        let stage=app.deletingLastPathComponent().appendingPathComponent(".Flux-"+UUID().uuidString)
        try fm.createDirectory(at:stage,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        defer{try? fm.removeItem(at:stage)}
        let next=stage.appendingPathComponent("Flux.app")
        if rollback{
            _=try FluxRelease.unpack(prev,in:releaseDir,to:stage)
        }else{
            let panel=NSOpenPanel()
            panel.allowedContentTypes=[.application];panel.allowsMultipleSelection=false
            panel.message="Выберите Flux.app из открытого DMG или доверенной локальной сборки."
            guard panel.runModal() == .OK,let url=panel.url,url.lastPathComponent=="Flux.app" else{return}
            guard url.resolvingSymlinksInPath() != app.resolvingSymlinksInPath() else{throw Failure("Выбрана текущая копия.")}
            try FluxRelease.run("/usr/bin/ditto",[url.path,next.path])
        }
        let target=try FluxRelease.version(next)
        guard rollback || target>current else{throw Failure("Выберите более новую сборку. Для возврата используйте «Откат».")}
        let signer=try FluxRelease.verify(next)
        guard team.isEmpty || signer==team else{throw Failure("Подпись не соответствует разработчику установленного Flux.")}
        if !signer.isEmpty{try FluxRelease.run("/usr/sbin/spctl",["--assess","--type","execute",next.path])}
        let source=signer.isEmpty ? "Локальная подпись без подтверждения Apple. Продолжайте только для собственной проверенной сборки." : "Developer ID · "+signer
        guard releaseConfirm(rollback ? "Откатить Flux?" : "Заменить Flux?",current.label+" → "+target.label+"\n"+source+"\nБудут сохранены текущая версия и настройки.","Заменить и выйти") else{return}
        try snapshotSettings(rollback ? "Перед откатом" : "Перед обновлением")
        let saved=try FluxRelease.archive(app,in:releaseDir)
        try FluxRelease.swap(app,next)
        d.set(saved,forKey:rel+"previous")
        d.synchronize()
        if let file=prev["file"] as? String,file.hasSuffix(".zip"),UUID(uuidString:String(file.dropLast(4))) != nil{
            try? fm.removeItem(at:releaseDir.appendingPathComponent(file))
        }
        releaseEvent((rollback ? "Откат · " : "Обновление · ")+target.label)
        releaseQuit=true
    }
    func releaseStatus()throws->Object{
        let d=UserDefaults.standard,app=Bundle.main.bundleURL
        let current=try FluxRelease.version(app)
        return ["current":current.label,"arch":FluxRelease.arch,"installed":installed,"path":app.path,
                "previous":d.dictionary(forKey:rel+"previous")?["version"] as? String ?? "",
                "automatic":d.bool(forKey:rel+"automatic"),"last":d.double(forKey:rel+"last"),
                "latest":d.dictionary(forKey:rel+"latest") ?? [:],"failure":d.string(forKey:rel+"failure") ?? "",
                "backups":backups,"log":d.stringArray(forKey:rel+"log") ?? []]
    }
    func diagnoseRelease()->Object{
        let app=Bundle.main.bundleURL,fm=FileManager.default
        var rows=[Object]()
        func row(_ title:String,_ value:String,_ ok:Bool=true){rows.append(["title":title,"value":value,"ok":ok])}
        row("macOS",ProcessInfo.processInfo.operatingSystemVersionString+" · "+FluxRelease.arch)
        do{
            let signer=try FluxRelease.verify(app)
            row("Целостность Flux",signer.isEmpty ? "Проверена · локальная подпись" : "Developer ID · "+signer)
        }catch{row("Пакет Flux",error.localizedDescription,false)}
        do{try releaseStorage();row("Хранилище","Доступно",fm.isWritableFile(atPath:releaseDir.path))}
        catch{row("Хранилище",error.localizedDescription,false)}
        for path in ["/bin/zsh","/usr/bin/ssh","/usr/bin/git","/usr/bin/ditto"]{
            let ok=fm.isExecutableFile(atPath:path)
            row(path,ok ? "Файл доступен":"Не найден",ok)
        }
        row("Панели и подключения","PTY · \(shells.count)   MCP · \(mcp.count)")
        let files=(try? fm.contentsOfDirectory(at:crashFolder,includingPropertiesForKeys:nil)) ?? []
        let reports=files.filter{$0.lastPathComponent.hasPrefix("Flux-") && ["ips","crash"].contains($0.pathExtension)}.map{$0.lastPathComponent}.sorted(by:>)
        return ["rows":rows,"reports":Array(reports.prefix(20))]
    }
    func checkRelease()async throws->Object{
        let d=UserDefaults.standard
        d.set(Date().timeIntervalSince1970,forKey:rel+"last")
        do{
            #if TESTING
            let url=URL(string:"http://127.0.0.1:"+(ProcessInfo.processInfo.environment["FLUX_MOCK_PORT"] ?? "0")+"/flux-release")!
            #else
            let url=URL(string:FluxRelease.feed)!
            #endif
            var req=URLRequest(url:url,cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:15)
            req.setValue("application/vnd.github+json",forHTTPHeaderField:"Accept")
            req.setValue("Flux-macOS",forHTTPHeaderField:"User-Agent")
            let session=URLSession(configuration:.ephemeral,delegate:api,delegateQueue:nil)
            defer{session.invalidateAndCancel()}
            let (bytes,response)=try await session.bytes(for:req)
            let code=(response as? HTTPURLResponse)?.statusCode ?? 0
            if code==404{throw Failure("Нет доступного публичного релиза GitHub.")}
            guard code==200 else{throw Failure("GitHub вернул HTTP \(code).")}
            var payload=Data()
            for try await byte in bytes{
                guard payload.count<1048576 else{throw Failure("Слишком большой ответ GitHub.")}
                payload.append(byte)
            }
            guard let json=try JSONSerialization.jsonObject(with:payload) as? Object else{throw Failure("Ошибка формата выпуска.")}
            let result=try FluxRelease.latest(json,current:FluxRelease.version(Bundle.main.bundleURL))
            d.set(result,forKey:rel+"latest")
            d.removeObject(forKey:rel+"failure")
            releaseEvent("Проверка обновлений завершена")
            return result
        }catch{
            d.removeObject(forKey:rel+"latest")
            d.set(error.localizedDescription,forKey:rel+"failure")
            releaseEvent("Ошибка проверки обновлений")
            throw error
        }
    }
    func handleRelease(_ op:String,_ body:Object,_ reply:@escaping(Any?,String?)->Void)throws{
        let d=UserDefaults.standard
        switch op{
        case "releaseStatus":break
        case "releaseAuto":d.set(body["enabled"] as? Bool==true,forKey:rel+"automatic")
        case "releaseCheck":
            Task { @MainActor in
                do{_=try await checkRelease();reply(try releaseStatus(),nil)}
                catch{reply(nil,error.localizedDescription)}
            }
            return
        case "releaseBackup":try snapshotSettings("Вручную")
        case "releaseRestore":
            if releaseConfirm("Восстановить настройки?","Разрешения ИИ и MCP будут сброшены, расписания приостановлены. Будут заменены профили, раскладки, персонализация, мониторинг и сценарии. Текущие настройки сохранятся отдельной копией.","Восстановить и выйти"){
                try restoreSettings(body["key"] as? String ?? "")
                releaseQuit=true
            }
        case "releaseInstall","releaseRollback":try replaceRelease(rollback:op=="releaseRollback")
        case "releaseDiagnostics":reply(diagnoseRelease(),nil);return
        case "releaseReports":NSWorkspace.shared.open(crashFolder)
        case "releaseFolder":try releaseStorage();NSWorkspace.shared.open(releaseDir)
        case "releaseDownload":
            guard let link=d.dictionary(forKey:rel+"latest")?["link"] as? String,link.hasPrefix(FluxRelease.project+"/download/"),let url=URL(string:link),NSWorkspace.shared.open(url) else{throw Failure("Сначала проверьте наличие обновлений.")}
        case "releaseIssue":
            let line=body["line"] as? Int ?? 0
            releaseEvent((body["promise"] as? Bool==true ? "Ошибка фоновой операции":"Ошибка интерфейса")+" · строка \(line)")
            reply(true,nil);return
        case "releaseClear":d.removeObject(forKey:rel+"log")
        default:throw Failure("Неизвестная операция.")
        }
        if releaseQuit{
            reply(true,nil)
            DispatchQueue.main.async{NSApp.terminate(nil)}
        }else{reply(try releaseStatus(),nil)}
    }
}
