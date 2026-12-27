import Foundation
import CryptoKit
import Darwin

struct FluxVersion:Comparable {
    let name:String,build:Int
    init(_ name:String,_ build:Int)throws{
        guard name.range(of:"^[0-9]{1,6}\\.[0-9]{1,6}\\.[0-9]{1,6}$",options:.regularExpression) != nil,build>0 else {throw Failure("Неверная версия Flux.")}
        self.name=name;self.build=build
    }
    var order:[Int]{name.split(separator:".").compactMap{Int($0)}+[build]}
    static func <(a:Self,b:Self)->Bool{a.order.lexicographicallyPrecedes(b.order)}
    var label:String{"\(name) · сборка \(build)"}
}

struct FluxRelease {
    static let feed="https://api.github.com/repos/xman12/flux/releases/latest"
    static let project="https://github.com/xman12/flux/releases"
    static let identifier="local.flux.terminal"
    #if arch(arm64)
    static let arch="arm64"
    #else
    static let arch="x86_64"
    #endif
    static func latest(_ json:Object,current:FluxVersion)throws->Object{
        guard let tag=json["tag_name"] as? String,tag.hasPrefix("v"),json["draft"] as? Bool==false,json["prerelease"] as? Bool==false,
              let files=json["assets"] as? [Object] else{throw Failure("Проверьте формат выпуска GitHub.")}
        let name=String(tag.dropFirst())
        _=try FluxVersion(name,1)
        let prefix="Flux-"+name+"-",suffix="-"+arch+".dmg"
        var choice:FluxVersion?,link=""
        for asset in files{
            guard let file=asset["name"] as? String,file.hasPrefix(prefix),file.hasSuffix(suffix),file.count>prefix.count+suffix.count,
                  let n=Int(file.dropFirst(prefix.count).dropLast(suffix.count)),file==prefix+String(n)+suffix,
                  let url=asset["browser_download_url"] as? String,url==project+"/download/"+tag+"/"+file,
                  let candidate=try? FluxVersion(name,n),choice==nil || candidate>choice! else {continue}
            choice=candidate;link=url
        }
        guard let choice else{throw Failure("В последнем выпуске нет DMG для "+arch+".")}
        return ["available":choice>current,"version":choice.label,"link":link,"notes":String((json["body"] as? String ?? "").prefix(3500))]
    }
    static func version(_ url:URL)throws->FluxVersion{
        let data=try Data(contentsOf:url.appendingPathComponent("Contents/Info.plist"))
        guard let plist=try PropertyListSerialization.propertyList(from:data,format:nil) as? Object,
              plist["CFBundleIdentifier"] as? String==identifier,plist["CFBundleExecutable"] as? String=="Flux",
              let version=plist["CFBundleShortVersionString"] as? String,let revision=plist["CFBundleVersion"] as? String,let build=Int(revision) else{throw Failure("Это не версионная сборка Flux.")}
        if let min=plist["LSMinimumSystemVersion"] as? String {
            let v=min.split(separator:".").compactMap{Int($0)}+[0,0,0]
            guard ProcessInfo.processInfo.isOperatingSystemAtLeast(.init(majorVersion:v[0],minorVersion:v[1],patchVersion:v[2])) else{throw Failure("Требуется macOS "+min+".")}
        }
        return try FluxVersion(version,build)
    }
    @discardableResult static func run(_ exe:String,_ args:[String])throws->String{
        let p=Process(),pipe=Pipe()
        p.executableURL=URL(fileURLWithPath:exe)
        p.arguments=args;p.standardOutput=pipe;p.standardError=pipe
        try p.run()
        let data=pipe.fileHandleForReading.readDataToEndOfFile()
        p.waitUntilExit()
        guard p.terminationStatus==0 else{throw Failure("Не прошла проверка или операция "+URL(fileURLWithPath:exe).lastPathComponent+" (код \(p.terminationStatus)).")}
        return String(decoding:data,as:UTF8.self)
    }
    static func verify(_ url:URL)throws->String{
        let fm=FileManager.default
        _=try version(url)
        for path in ["Contents/MacOS/Flux","Contents/Resources/index.html","Contents/Resources/main.js","Contents/Resources/main.css","Contents/Resources/shell/.zshrc"]{
            let file=url.appendingPathComponent(path)
            guard (try file.resourceValues(forKeys:[.isRegularFileKey])).isRegularFile==true,file.resolvingSymlinksInPath().path.hasPrefix(url.resolvingSymlinksInPath().path+"/") else{throw Failure("Пакет Flux неполный.")}
        }
        let exe=url.appendingPathComponent("Contents/MacOS/Flux").path
        guard fm.isExecutableFile(atPath:exe) else{throw Failure("Файл Flux не исполняемый.")}
        let handle=try FileHandle(forReadingFrom:URL(fileURLWithPath:exe))
        defer{try? handle.close()}
        let header=try handle.read(upToCount:8)
        let cpu:UInt8=arch=="arm64" ? 12 : 7
        guard header==Data([207,250,237,254,cpu,0,0,1]) else{throw Failure("Нужна сборка для "+arch+".")}
        try run("/usr/bin/codesign",["--verify","--deep","--strict",url.path])
        let description=try run("/usr/bin/codesign",["-dv","--verbose=4",url.path])
        if description.contains("Signature=adhoc"){return ""}
        guard let line=description.split(separator:"\n").first(where:{$0.hasPrefix("TeamIdentifier=")}) else{throw Failure("Нет идентификатора команды Apple.")}
        let team=String(line.dropFirst(15))
        guard team.range(of:"^[A-Z0-9]{10}$",options:.regularExpression) != nil else{throw Failure("Некорректная подпись разработчика.")}
        try run("/usr/bin/codesign",["--verify","--strict","-R","anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and identifier \""+identifier+"\" and certificate leaf[subject.OU] = \""+team+"\"",url.path])
        return team
    }
    static func digest(_ url:URL)throws->String{
        Data(SHA256.hash(data:try Data(contentsOf:url,options:.mappedIfSafe))).base64EncodedString()
    }
    static func archive(_ app:URL,in dir:URL)throws->Object{
        let file=UUID().uuidString+".zip"
        let url=dir.appendingPathComponent(file)
        try run("/usr/bin/ditto",["-c","-k","--keepParent",app.path,url.path])
        return ["file":file,"hash":try digest(url),"version":try version(app).label]
    }
    static func unpack(_ info:Object,in dir:URL,to stage:URL)throws->URL{
        guard let file=info["file"] as? String,file.hasSuffix(".zip"),UUID(uuidString:String(file.dropLast(4))) != nil else{throw Failure("Нет предыдущей версии.")}
        let url=dir.appendingPathComponent(file)
        guard try digest(url)==info["hash"] as? String else{throw Failure("Архив предыдущей версии изменён.")}
        try run("/usr/bin/ditto",["-x","-k",url.path,stage.path])
        return stage.appendingPathComponent("Flux.app")
    }
    static func swap(_ a:URL,_ b:URL)throws{
        guard renamex_np(a.path,b.path,UInt32(RENAME_SWAP))==0 else{throw Failure("Не удалось заменить приложение. Проверьте права на папку Applications.")}
    }
}
