import Foundation

// Keep source indexes outside the app bundle, terminal history and synced preferences.
enum ProjectMemory {
    static func access(_ op:String, id:String, namespace:String, text:String) throws -> String {
        guard id=="catalog" || id=="journal" || UUID(uuidString:id) != nil else {throw Failure("Неизвестный индекс.")}
        let fm=FileManager.default
        #if TESTING
        let dir=URL(fileURLWithPath:fm.currentDirectoryPath).appendingPathComponent("dist/"+namespace+".memory")
        #else
        let dir=try fm.url(for:.applicationSupportDirectory,in:.userDomainMask,appropriateFor:nil,create:true).appendingPathComponent("Flux/Memory-v1")
        #endif
        try fm.createDirectory(at:dir,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        let url=dir.appendingPathComponent(id+".json")
        let max=id=="catalog" ? 2_000_000 : (id=="journal" ? 6_000_000 : 32_000_000)
        switch op {
        case "memorySave":
            let data=Data(text.utf8)
            guard data.count<=max else {throw Failure("Превышен размер хранилища. Уменьшите объём индекса.")}
            try data.write(to:url,options:.atomic)
            try fm.setAttributes([.posixPermissions:0o600],ofItemAtPath:url.path)
        case "memoryDelete":
            guard id != "catalog" else {throw Failure("Некорректный индекс.")}
            if fm.fileExists(atPath:url.path) {try fm.removeItem(at:url)}
        default:
            if fm.fileExists(atPath:url.path) {
                let info=try fm.attributesOfItem(atPath:url.path)
                guard info[.type] as? FileAttributeType == .typeRegular,(info[.size] as? NSNumber)?.intValue ?? Int.max <= max else {throw Failure("Некорректный файл индекса.")}
                return try String(contentsOf:url,encoding:.utf8)
            }
        }
        return ""
    }
}
