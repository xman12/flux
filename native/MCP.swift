import Foundation
import CryptoKit

// One negotiated MCP session. A lost session never repeats a tool invocation.
@MainActor final class MCPConnection {
    let identity=UUID().uuidString
    let provider:Provider
    var lost:((String)->Void)?
    var process:Process?,writer:FileHandle?,reader:FileHandle?
    var pending:CheckedContinuation<Object,Error>?
    var buffer=Data(),sequence=0,version="",sessionID="",token=""
    var endpoint:URL?
    var closed=false,busy=false
    var task:Task<Void,Never>?
    var names=Set<String>()
    private let network:URLSession
    init(_ provider:Provider){
        self.provider=provider
        let config=URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies=false
        config.urlCache=nil
        config.timeoutIntervalForRequest=35
        network=URLSession(configuration:config,delegate:provider,delegateQueue:nil)
    }
    func stop(_ reason:String="Отключено"){
        guard !closed else {return}
        closed=true
        task?.cancel()
        reader?.readabilityHandler=nil
        pending?.resume(throwing:Failure(reason));pending=nil
        if let p=process,p.isRunning {
            let pid=p.processIdentifier
            let target=getpgid(pid)==pid ? -pid : pid
            kill(target,SIGTERM)
            DispatchQueue.main.asyncAfter(deadline:.now()+1){if p.isRunning {kill(target,SIGKILL)}}
        }
        network.invalidateAndCancel()
        if let url=endpoint,!sessionID.isEmpty {
            var req=request(url)
            req.httpMethod="DELETE";req.timeoutInterval=4
            let session=URLSession(configuration:.ephemeral,delegate:provider,delegateQueue:nil)
            session.dataTask(with:req).resume()
            session.finishTasksAndInvalidate()
        }
        lost?(reason)
    }
    private func request(_ url:URL)->URLRequest{
        var req=URLRequest(url:url)
        req.setValue("application/json, text/event-stream",forHTTPHeaderField:"Accept")
        if !version.isEmpty {req.setValue(version,forHTTPHeaderField:"MCP-Protocol-Version")}
        if !sessionID.isEmpty {req.setValue(sessionID,forHTTPHeaderField:"Mcp-Session-Id")}
        if !token.isEmpty {req.setValue("Bearer "+token,forHTTPHeaderField:"Authorization")}
        return req
    }
    private func startLocal(_ profile:Object) throws {
        guard let path=profile["address"] as? String,path.hasPrefix("/"),!path.contains("\0"),FileManager.default.isExecutableFile(atPath:path),
              let args=profile["args"] as? [String],args.count<=100,args.allSatisfy({!$0.contains("\0")}) else {throw Failure("Проверьте путь к исполняемому файлу и аргументы.")}
        let p=Process(),input=Pipe(),output=Pipe()
        p.executableURL=URL(fileURLWithPath:path);p.arguments=args
        let home=FileManager.default.homeDirectoryForCurrentUser
        p.currentDirectoryURL=home
        p.environment=["HOME":home.path,"PATH":"/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin","LANG":"en_US.UTF-8","TMPDIR":NSTemporaryDirectory()]
        p.standardInput=input;p.standardOutput=output;p.standardError=FileHandle.nullDevice
        try p.run()
        process=p;writer=input.fileHandleForWriting;reader=output.fileHandleForReading
        reader?.readabilityHandler={ [weak self] handle in
            let bytes=handle.availableData
            DispatchQueue.main.async {self?.receive(bytes)}
        }
    }
    private func write(_ data:Data){
        guard let writer else {return}
        writes.async{[weak self] in
            do{try writer.write(contentsOf:data+Data([10]))}
            catch{DispatchQueue.main.async{self?.stop("Не удалось передать запрос процессу MCP.")}}
        }
    }
    private let writes=DispatchQueue(label:"flux.mcp.stdin")
    private func receive(_ bytes:Data){
        guard !closed else {return}
        if bytes.isEmpty {stop("Процесс MCP завершился. Проверьте программу и аргументы.");return}
        buffer.append(bytes)
        do{
            while let end=buffer.firstIndex(of:10){
                let line=Data(buffer[..<end]);buffer.removeSubrange(...end)
                if line.isEmpty {continue}
                if let reply=try parse(line),let handle=pending{
                    pending=nil;handle.resume(returning:reply)
                }
            }
            if buffer.count>2097152 {stop("Слишком большой ответ MCP.")}
        }catch{stop(error.localizedDescription)}
    }
    private func parse(_ data:Data)throws->Object?{
        guard data.count<=2097152,let msg=try JSONSerialization.jsonObject(with:data) as? Object,msg["jsonrpc"] as? String=="2.0" else {throw Failure("Некорректный ответ MCP.")}
        if let method=msg["method"] as? String{
            if method=="notifications/tools/list_changed",!names.isEmpty{
                throw Failure("Набор инструментов изменился. Переподключитесь для проверки разрешений.")
            }
            if let id=msg["id"]{
                var reply:Object=["jsonrpc":"2.0","id":id]
                if method=="ping"{reply["result"]=Object()}else{reply["error"]=["code":-32601,"message":"Unsupported method"] as Object}
                let encoded=try JSONSerialization.data(withJSONObject:reply)
                if let url=endpoint{
                    Task {try? await self.post(url,encoded,true)}
                }else{write(encoded)}
            }
            return nil
        }
        guard msg["id"] as? Int==sequence else {return nil}
        return msg
    }
    private func post(_ url:URL,_ data:Data,_ notification:Bool)async throws->Object{
        var req=request(url);req.httpMethod="POST";req.httpBody=data
        req.setValue("application/json",forHTTPHeaderField:"Content-Type")
        let (bytes,response)=try await network.bytes(for:req)
        defer{bytes.task.cancel()}
        guard let http=response as? HTTPURLResponse,(200..<300).contains(http.statusCode) else{
            throw Failure("MCP HTTP "+String((response as? HTTPURLResponse)?.statusCode ?? 0)+" · проверьте адрес, авторизацию или срок сессии.")
        }
        if version.isEmpty,let sid=http.value(forHTTPHeaderField:"Mcp-Session-Id"){
            guard (1...1024).contains(sid.utf8.count),sid.utf8.allSatisfy({(33...126).contains($0)}) else {throw Failure("Некорректный идентификатор сеанса.")}
            sessionID=sid
        }
        if notification{return [:]}
        var packet=Data(),event=Data(),total=0
        let streaming=response.mimeType=="text/event-stream"
        for try await byte in bytes{
            total+=1
            if total>2097152{throw Failure("Ответ MCP превышает 2 МБ.")}
            if !streaming||byte != 10 {packet.append(byte);continue}
            if packet.last==13{packet.removeLast()}
            if packet.isEmpty{
                if !event.isEmpty,let reply=try parse(event){return reply}
                event.removeAll()
            }else if packet.starts(with:Data("data:".utf8)){
                let payload=packet.dropFirst(5)
                if payload.contains(where:{$0>32}){event.append(contentsOf:payload);event.append(10)}
            }
            packet.removeAll()
        }
        if let reply=try parse(streaming ? event : packet){return reply}
        throw Failure("Нет ответа на запрос MCP.")
    }
    private func rpc(_ method:String,_ params:Object=[:],notify:Bool=false)async throws->Object{
        try Task.checkCancellation()
        guard !closed else {throw Failure("Соединение закрыто.")}
        sequence+=1
        var msg:Object=["jsonrpc":"2.0","method":method,"params":params]
        if !notify {msg["id"]=sequence}
        let data=try JSONSerialization.data(withJSONObject:msg)
        guard data.count<=131072 else {throw Failure("Слишком большой запрос MCP.")}
        let response:Object
        if let url=endpoint{response=try await post(url,data,notify)}
        else if notify {write(data);return [:]}
        else {response=try await withCheckedThrowingContinuation {pending=$0;write(data)}}
        if notify{return [:]}
        try Task.checkCancellation()
        if let problem=response["error"] as? Object {throw Failure("MCP \(problem["code"] as? Int ?? 0) · "+String((problem["message"] as? String ?? "Ошибка").prefix(350)))}
        guard let result=response["result"] as? Object else {throw Failure("Нет результата MCP.")}
        return result
    }
    func connect(_ profile:Object)async throws->Object{
        if profile["transport"] as? String=="stdio"{try startLocal(profile)}
        else{
            guard let path=profile["address"] as? String,let id=profile["id"] as? String,let url=URL(string:path) else {throw Failure("Проверьте URL MCP.")}
            _=try provider.endpoint(path)
            endpoint=url
            token=try provider.key("mcp:"+id+":"+path)
        }
        let hello=try await rpc("initialize",["protocolVersion":"2025-11-25","capabilities":Object(),"clientInfo":["name":"Flux","version":"1.0"]])
        guard let v=hello["protocolVersion"] as? String,["2025-11-25","2025-06-18","2025-03-26","2024-11-05"].contains(v),
              (hello["capabilities"] as? Object)?["tools"] != nil else {throw Failure("Сервер не согласовал версию MCP или не предоставляет tools.")}
        version=v
        _=try await rpc("notifications/initialized",notify:true)
        var tools=[Object](),params=Object(),seen=Set<String>(),size=0
        while true{
            let page=try await rpc("tools/list",params)
            guard let list=page["tools"] as? [Object] else {throw Failure("Нет списка инструментов.")}
            for item in list{
                guard let name=item["name"] as? String,name.range(of:"^[A-Za-z0-9._-]{1,128}$",options:.regularExpression) != nil,names.insert(name).inserted,
                      let schema=item["inputSchema"] as? Object,schema["type"] as? String=="object" else {throw Failure("Повтор имени или некорректная схема MCP.")}
                let encoded=try JSONSerialization.data(withJSONObject:item,options:.sortedKeys)
                size+=encoded.count
                guard names.count<=512,size<=2097152 else {throw Failure("Слишком большой каталог MCP.")}
                var tool=item
                tool["signature"]=Data(SHA256.hash(data:encoded)).base64EncodedString()
                tools.append(tool)
            }
            guard let cursor=page["nextCursor"] as? String,!cursor.isEmpty else {break}
            guard seen.insert(cursor).inserted,seen.count<=64 else {throw Failure("Некорректная пагинация MCP.")}
            params=["cursor":cursor]
        }
        let info=hello["serverInfo"] as? Object
        return ["session":identity,"version":version,"tools":tools,"name":info?["name"] as? String ?? "MCP","release":info?["version"] as? String ?? ""]
    }
    func perform(_ body:Object)async throws->Object{
        if body["op"] as? String=="mcpPing"{return try await rpc("ping")}
        guard let name=body["name"] as? String,names.contains(name),let args=body["args"] as? Object else {throw Failure("Инструмент недоступен.")}
        return try await rpc("tools/call",["name":name,"arguments":args])
    }
}

extension App {
    var mcpKey:String {layoutKey+".mcp.v1"}
    func mcpProfiles(_ raw:String)throws->[Object]{
        guard raw.utf8.count<=1500000,let data=try JSONSerialization.jsonObject(with:Data(raw.utf8)) as? Object,
              let profiles=data["servers"] as? [Object],profiles.count<=100 else{throw Failure("Проверьте размер настроек MCP.")}
        var ids=Set<String>()
        for p in profiles{
            guard let id=p["id"] as? String,UUID(uuidString:id) != nil,ids.insert(id).inserted,
                  let path=p["address"] as? String,!path.isEmpty,let transport=p["transport"] as? String,["http","stdio"].contains(transport) else {throw Failure("Проверьте параметры сервера MCP.")}
            if transport=="http"{_=try api.endpoint(path)}
        }
        return profiles
    }
    func handleMCP(_ op:String,_ body:Object,_ reply:@escaping(Any?,String?)->Void)throws{
        let defaults=UserDefaults.standard
        let saved=defaults.string(forKey:mcpKey) ?? "{\"servers\":[],\"events\":[]}"
        if op=="mcpLoad"{reply(saved,nil);return}
        let id=body["server"] as? String ?? ""
        if op=="mcpStop"{
            if let c=mcp[id],body["session"]==nil || body["session"] as? String==c.identity {c.stop()}
            reply(true,nil);return
        }
        let profiles=try mcpProfiles(saved)
        if op=="mcpSave"{
            let text=body["text"] as? String ?? ""
            let next=try mcpProfiles(text)
            if let value=body["secret"] as? String,let item=next.first(where:{$0["id"] as? String==id}),item["transport"] as? String=="http",let path=item["address"] as? String {
                guard !value.contains(where:{$0.isNewline}),value.utf8.count<=8192 else {throw Failure("Проверьте токен.")}
                _=try api.key("mcp:"+id+":"+path,update:value)
            }
            for old in profiles where old["transport"] as? String=="http"{
                guard let oldID=old["id"] as? String,let path=old["address"] as? String else{continue}
                if !next.contains(where:{$0["id"] as? String==oldID && $0["address"] as? String==path && $0["transport"] as? String=="http"}){
                    _=try api.key("mcp:"+oldID+":"+path,update:"")
                }
            }
            defaults.set(text,forKey:mcpKey)
            reply(true,nil);return
        }
        guard let profile=profiles.first(where:{$0["id"] as? String==id}) else{throw Failure("Сервер не найден.")}
        let c:MCPConnection
        if op=="mcpOpen"{
            mcp[id]?.stop()
            guard mcp.count<12 else{throw Failure("Доступно до 12 подключений MCP.")}
            c=MCPConnection(api);mcp[id]=c
            c.lost={ [weak self,weak c] reason in
                guard let self,let c,self.mcp[id]===c else{return}
                self.mcp[id]=nil
                let arg=String(decoding:(try? JSONEncoder().encode([id,c.identity,String(reason.prefix(500))])) ?? Data(),as:UTF8.self)
                self.web.evaluateJavaScript("window.mcpLost?.(..."+arg+")")
            }
        }else{
            guard let existing=mcp[id],existing.identity==body["session"] as? String,!existing.busy else{throw Failure("Сеанс MCP изменился или занят.")}
            c=existing
        }
        c.busy=true
        let timer=Task { @MainActor in
            try? await Task.sleep(nanoseconds:op=="mcpInvoke" ? 90_000_000_000 : 35_000_000_000)
            if !Task.isCancelled {c.stop("Истекло время ожидания MCP. Проверьте результат перед повтором.")}
        }
        c.task=Task { @MainActor in
            defer{timer.cancel();c.busy=false;c.task=nil}
            do{
                let result=try await (op=="mcpOpen" ? c.connect(profile) : c.perform(body))
                try Task.checkCancellation()
                reply(result,nil)
            }catch{
                c.stop(error.localizedDescription)
                reply(nil,error.localizedDescription)
            }
        }
    }
}
