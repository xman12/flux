import Foundation

struct SSHProfile: Codable, Equatable {
    let id:String, name:String, group:String, host:String, user:String, port:String, key:String
    let bash:Bool
    let production:Bool?

    static func validHost(_ value:String)->Bool {
        value.range(of:"^[A-Za-z0-9_:][A-Za-z0-9._:-]{0,252}$",options:.regularExpression) != nil &&
          !value.contains(where:{$0.isWhitespace})
    }
    func validate() throws {
        guard !id.isEmpty, id.count<=80, !name.isEmpty, name.count<=80, group.count<=80,
              [name,id,group,host,user,port,key].allSatisfy({$0.rangeOfCharacter(from:.controlCharacters.union(.newlines)) == nil}),
              Self.validHost(host) else {throw Failure("Проверьте название, адрес или псевдоним SSH. Пользователя укажите отдельно.")}
        guard user.isEmpty || user.range(of:"^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$",options:.regularExpression) != nil
        else {throw Failure("Проверьте имя пользователя SSH.")}
        if !port.isEmpty {
            guard let n=UInt16(port), n>0, String(n)==port else {throw Failure("Укажите порт от 1 до 65535.")}
        }
        guard key.isEmpty || ((key.hasPrefix("/") || key.hasPrefix("~/")) && key.utf8.count<4096 && !key.contains("%"))
        else { throw Failure("Укажите путь к ключу от / или ~/.") }
    }

    static func parse(_ raw:String) throws -> [SSHProfile] {
        let profiles=try JSONDecoder().decode([SSHProfile].self,from:Data(raw.utf8))
        guard Set(profiles.map{$0.id}).count==profiles.count else {throw Failure("Повторяющийся профиль SSH.")}
        for profile in profiles { try profile.validate() }
        return profiles
    }

    func arguments(batch:Bool=false) throws -> [String] {
        try validate()
        var args=["ssh",batch ? "-T" : "-t","-o","ServerAliveInterval=20","-o","ServerAliveCountMax=3"]
        if batch {
            args += ["-o","BatchMode=yes","-o","StrictHostKeyChecking=yes","-o","ConnectTimeout=12",
                     "-o","ClearAllForwardings=yes","-o","ForwardAgent=no","-o","ControlPath=none"]
        }
        #if TESTING
        args += ["-F",sshBase.appendingPathComponent("config").path,"-o","BatchMode=yes","-o","StrictHostKeyChecking=yes"]
        #endif
        if !port.isEmpty {args += ["-p",port]}
        if !user.isEmpty {args += ["-l",user]}
        if !key.isEmpty {args += ["-i",(key as NSString).expandingTildeInPath]}
        args += ["--",host]
        if batch {args.append("/bin/sh -s")}
        else if bash {
            let rc = try String(contentsOf:Bundle.main.resourceURL!.appendingPathComponent("shell/ssh.bash"),encoding:.utf8)
            let quoted = "'" + rc.replacingOccurrences(of:"'",with:"'\\''") + "'"
            args.append("exec bash -c 'exec bash --rcfile <(printf \"%s\" \"$1\") -i' flux "+quoted)
        }
        return args
    }
}

private var sshBase:URL {
    #if TESTING
    return URL(fileURLWithPath:FileManager.default.currentDirectoryPath).appendingPathComponent("dist/fixture")
    #else
    return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".ssh")
    #endif
}

// Enumerate literal aliases only. Never invoke ssh -G, Match exec or any
// config directive during import. OpenSSH resolves the alias on connection.
func sshAliases() throws -> [String] {
    let fm=FileManager.default, root=sshBase.resolvingSymlinksInPath()
    var seen=Set<String>(), aliases=Set<String>(), result=[String]()
    func read(_ file:URL, depth:Int) throws {
        let url=file.standardizedFileURL.resolvingSymlinksInPath()
        guard depth<10, seen.count<128, url.path.hasPrefix(root.path+"/"),
              seen.insert(url.path).inserted else {return}
        let attrs=try fm.attributesOfItem(atPath:url.path)
        guard attrs[.type] as? FileAttributeType == .typeRegular, (attrs[.size] as? NSNumber)?.intValue ?? 0 <= 2_000_000 else {return}
        let contents=try String(contentsOf:url,encoding:.utf8)
        for line in contents.split(whereSeparator:{$0.isNewline}) {
            let fields=line.prefix(while:{$0 != "#"}).split(whereSeparator:{$0.isWhitespace || $0=="="})
            guard let option=fields.first?.lowercased(),option=="host" || option=="include" else {continue}
            for raw in fields.dropFirst() {
                let value=String(raw).trimmingCharacters(in:CharacterSet(charactersIn:"\"'"))
                if option=="host" {
                    if SSHProfile.validHost(value),aliases.insert(value.lowercased()).inserted {result.append(value)}
                }else{
                    let relative=value.hasPrefix("~/.ssh/") ? String(value.dropFirst(7)) : value
                    let path=URL(fileURLWithPath:relative,relativeTo:root.appendingPathComponent("",isDirectory:true)).standardizedFileURL
                    let folder=path.deletingLastPathComponent().resolvingSymlinksInPath()
                    guard folder.path==root.path || folder.path.hasPrefix(root.path+"/") else {continue}
                    for name in ((try? fm.contentsOfDirectory(atPath:folder.path)) ?? []).sorted()
                        where fnmatch(path.lastPathComponent,name,FNM_PERIOD)==0 {
                        try? read(folder.appendingPathComponent(name),depth:depth+1)
                    }
                }
            }
        }
    }
    try read(root.appendingPathComponent("config"),depth:0)
    return result
}
