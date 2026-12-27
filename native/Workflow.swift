import Foundation

// Each step has its own process and pipes. No writes to an interactive PTY.
final class WorkflowRunner {
    private var running:[Int:Process] = [:]
    private var reasons:[Int:String] = [:]

    func stopAll() {
        for id in Array(running.keys) { stop(id,force:true) }
    }
    func stop(_ id:Int,force:Bool=false,reason:String="Остановлено") {
        guard let p=running[id],p.isRunning else {return}
        reasons[id]=reason
        let pid=p.processIdentifier
        let target=getpgid(pid)==pid ? -pid : pid
        kill(target,force ? SIGKILL : SIGTERM)
        if !force {
            DispatchQueue.main.asyncAfter(deadline:.now()+2) {
                if p.isRunning {kill(target,SIGKILL)}
            }
        }
    }

    func start(_ id:Int,_ b:Object,profiles:String,stream:((String)->Void)?=nil,reply:@escaping (Any?,String?)->Void) throws {
        let op=b["op"] as? String
        let infra=op=="infraRead" || op=="infraWrite"
        let git=op=="gitRead" || op=="gitWrite"
        let scriptMode=infra || git || op=="memoryScan"
        guard id>0,running[id]==nil,running.count<6,
              let text=b["text"] as? String,!text.isEmpty,text.utf8.count<=(scriptMode ? 140000 : 16384),
              !text.contains(where:{(!scriptMode && $0.isNewline) || $0.asciiValue==0}),
              let timeout=b["timeout"] as? Int,(1...3600).contains(timeout),
              let dest=b["dest"] as? String, !infra || dest.hasPrefix("ssh:") else {throw Failure("Проверьте параметры шага или дождитесь свободного процесса.")}
        let maxOutput=op=="memoryScan" ? 4194304 : git ? 1048576 : (infra || op=="monitorPoll" ? 262144 : 32768)
        let p=Process(),input=Pipe(),output=Pipe()
        if dest=="mac" {
            guard let cwd=b["cwd"] as? String,cwd.hasPrefix("/") else {throw Failure("Укажите абсолютный путь на Mac.")}
            p.currentDirectoryURL=URL(fileURLWithPath:cwd,isDirectory:true)
            p.executableURL=URL(fileURLWithPath:"/bin/sh")
            p.arguments=["-s"]
            var env=ProcessInfo.processInfo.environment
            env["PATH"]="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
            env["PWD"]=cwd
            p.environment=env
        } else {
            guard dest.hasPrefix("ssh:"),let server=try SSHProfile.parse(profiles).first(where:{"ssh:"+$0.id==dest}),
                  let snapshot=b["server"] as? Object,
                  try JSONDecoder().decode(SSHProfile.self,from:JSONSerialization.data(withJSONObject:snapshot))==server
            else {throw Failure("Профиль SSH изменился. Выберите сервер заново.")}
            if (op=="infraWrite" || op=="gitWrite") && server.production==true {throw Failure("Production доступен только для чтения.")}
            p.executableURL=URL(fileURLWithPath:"/usr/bin/ssh")
            p.arguments=Array(try server.arguments(batch:true).dropFirst())
        }
        p.standardInput=input
        p.standardOutput=output
        p.standardError=output
        try p.run()
        running[id]=p
        DispatchQueue.main.asyncAfter(deadline:.now()+Double(timeout)) { [weak self,weak p] in
            if let p,self?.running[id]===p {self?.stop(id,reason:"Превышено время шага")}
        }
        // Keep script text out of argv and disconnect the command's stdin.
        let script=scriptMode ? "{\n"+text+"\n} </dev/null\n" : "exec /bin/sh -c '"+text.replacingOccurrences(of:"'",with:"'\\''")+"' </dev/null\n"
        DispatchQueue.global().async {
            let writer=input.fileHandleForWriting
            _ = fcntl(writer.fileDescriptor,F_SETNOSIGPIPE,1)
            try? writer.write(contentsOf:Data(script.utf8))
            try? writer.close()
        }
        DispatchQueue.global().async {
            let reader=output.fileHandleForReading
            var data=Data(),buffer=[UInt8](repeating:0,count:8192)
            var event=pollfd(fd:reader.fileDescriptor,events:Int16(POLLIN),revents:0)
            var truncated=false
            var pending=Data(),last=ProcessInfo.processInfo.systemUptime
            func flush(_ force:Bool=false) {
                guard let stream,!pending.isEmpty else {return}
                let now=ProcessInfo.processInfo.systemUptime
                if !force && now-last<0.2 {return}
                let n=force ? pending.count : (pending.lastIndex(of:10).map{$0+1} ?? 0)
                guard n>0 else {return}
                let chunk=pending.prefix(n).base64EncodedString()
                pending=Data(pending.dropFirst(n))
                last=now
                DispatchQueue.main.async {stream(chunk)}
            }
            while true {
                let ready=poll(&event,1,100)
                if ready<0 && errno==EINTR {continue}
                flush()
                if ready<=0 {
                    if ready==0 && p.isRunning {continue}
                    break
                }
                let n=read(event.fd,&buffer,buffer.count)
                if n<=0 {break}
                if stream != nil {
                    pending.append(contentsOf:buffer.prefix(n))
                    if pending.count>65536 {
                        pending=Data("… Пропущен фрагмент большого потока\n".utf8)+pending.suffix(32768)
                    }
                    continue
                }
                let count=min(n,maxOutput-data.count)
                data.append(contentsOf:buffer.prefix(count))
                if n>count {truncated=true}
            }
            flush(true)
            try? reader.close()
            p.waitUntilExit()
            let out=String(decoding:data,as:UTF8.self)+(truncated ? "\n… Вывод сокращён" : "")
            DispatchQueue.main.async {
                self.running[id]=nil
                let reason=self.reasons.removeValue(forKey:id)
                reply(["code":reason==nil ? Int(p.terminationStatus) : -1,"out":out,"reason":reason ?? ""] as Object,nil)
            }
        }
    }
}
