import Foundation

// Pure-Foundation file tools for the Flux assistant. Nothing in this file
// executes a shell command or a subprocess: every operation is a direct
// filesystem read or write. FSFailure is defined here (not in Provider.swift)
// so this file compiles on its own for tests/fs.sh.
//
// Path arguments arrive from the UI as the user typed them: `~` / `~/…` expand
// to the home directory, absolute paths are used as-is, relative paths are
// resolved against the terminal session's working directory, and `.` / `..`
// are standardized. Empty path means the session's working directory.

struct FSFailure: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

// Directory listings are capped after sorting, so the agent gets a stable
// alphabetical prefix instead of an arbitrary filesystem order.
private let fsListLimit = 500
private let fsReadDefaultLimit = 30000
private let fsReadMaxLimit = 200000

func fsResolve(_ path: String, cwd: String) -> String {
    let home = NSHomeDirectory()
    let base: String
    if cwd.isEmpty { base = home }
    else if cwd == "~" { base = home }
    else if cwd.hasPrefix("~/") { base = home + String(cwd.dropFirst(1)) }
    else if cwd.hasPrefix("/") { base = cwd }
    else { base = FileManager.default.currentDirectoryPath + "/" + cwd }

    let raw: String
    if path.isEmpty { raw = base }
    else if path == "~" { raw = home }
    else if path.hasPrefix("~/") { raw = home + String(path.dropFirst(1)) }
    else if path.hasPrefix("~") { raw = home + "/" + String(path.dropFirst(1)) }
    else if path.hasPrefix("/") { raw = path }
    else { raw = base + "/" + path }
    // Absolute paths keep a leading slash; `..` and `.` are collapsed and a
    // trailing slash is dropped. Symlinks are not resolved for plain reads.
    return (raw as NSString).standardizingPath
}

func fsList(_ path: String, cwd: String) throws -> [String: Any] {
    let fm = FileManager.default
    let resolved = fsResolve(path, cwd: cwd)
    var isDir: ObjCBool = false
    guard fm.fileExists(atPath: resolved, isDirectory: &isDir) else {
        throw FSFailure("Каталог не найден: \(resolved)")
    }
    guard isDir.boolValue else { throw FSFailure("Это не каталог: \(resolved)") }
    let names: [String]
    do { names = try fm.contentsOfDirectory(atPath: resolved) }
    catch { throw FSFailure("Не удалось прочитать каталог: \(error.localizedDescription)") }

    // Sort by name, case-insensitively, with a raw-string tie-break so the
    // order is deterministic even on case-sensitive volumes.
    let sorted = names.sorted { a, b in
        let order = a.caseInsensitiveCompare(b)
        return order == .orderedSame ? a < b : order == .orderedAscending
    }
    var entries: [[String: Any]] = []
    entries.reserveCapacity(min(sorted.count, fsListLimit))
    for name in sorted.prefix(fsListLimit) {
        let full = resolved == "/" ? "/" + name : resolved + "/" + name
        var entryIsDir: ObjCBool = false
        let exists = fm.fileExists(atPath: full, isDirectory: &entryIsDir)
        let directory = exists && entryIsDir.boolValue
        var size = 0
        if !directory, let attributes = try? fm.attributesOfItem(atPath: full),
           let bytes = attributes[.size] as? NSNumber {
            size = bytes.intValue
        }
        entries.append(["name": name, "type": directory ? "dir" : "file", "size": size])
    }
    return ["cwd": resolved, "entries": entries]
}

func fsRead(_ path: String, cwd: String, limit: Int = fsReadDefaultLimit) throws -> [String: Any] {
    let fm = FileManager.default
    let resolved = fsResolve(path, cwd: cwd)
    var isDir: ObjCBool = false
    guard fm.fileExists(atPath: resolved, isDirectory: &isDir) else {
        throw FSFailure("Файл не найден: \(resolved)")
    }
    guard !isDir.boolValue else { throw FSFailure("Это не файл: \(resolved)") }
    let capped = min(max(limit, 1), fsReadMaxLimit)
    let fd = open(resolved, O_RDONLY | O_NONBLOCK | O_NOFOLLOW)
    guard fd >= 0 else { throw FSFailure("Не удалось прочитать файл: "+resolved) }
    let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
    defer { file.closeFile() }
    var info = stat()
    guard fstat(fd, &info) == 0, (info.st_mode & S_IFMT) == S_IFREG else {
        throw FSFailure("Это не обычный файл: "+resolved)
    }
    let data = try file.read(upToCount: capped * 4 + 4) ?? Data()
    let clipped = info.st_size > data.count
    var decoded = String(data:data, encoding:.utf8)
    if clipped && decoded == nil {
        for n in 1...3 where n < data.count {
            decoded = String(data:data.dropLast(n), encoding:.utf8)
            if decoded != nil { break }
        }
    }
    guard let original = decoded else { throw FSFailure("Двоичный файл не поддерживается") }
    // Character-based prefix, so multi-byte text is never cut mid-scalar.
    return [
        "content": String(original.prefix(capped)),
        "truncated": clipped || original.count > capped,
        "size": Int(info.st_size),
    ]
}

func fsWrite(_ path: String, cwd: String, content: String) throws -> [String: Any] {
    let fm = FileManager.default
    let resolved = fsResolve(path, cwd: cwd)
    let parent = (resolved as NSString).deletingLastPathComponent
    if !parent.isEmpty && parent != "/" {
        do { try fm.createDirectory(atPath: parent, withIntermediateDirectories: true) }
        catch { throw FSFailure("Не удалось создать каталог: \(error.localizedDescription)") }
    }
    var isDir: ObjCBool = false
    if fm.fileExists(atPath: resolved, isDirectory: &isDir), isDir.boolValue {
        throw FSFailure("Это каталог, а не файл: \(resolved)")
    }
    do { try content.write(toFile: resolved, atomically: true, encoding: .utf8) }
    catch { throw FSFailure("Не удалось записать файл: \(error.localizedDescription)") }
    return ["ok": true, "bytes": content.utf8.count]
}

// Restrict the dedicated file tools to the directory captured at task start.
func agentPath(_ path: String, root: String) throws -> String {
    let denied = FSFailure("Путь вне проекта или защищён: "+path)
    guard root.hasPrefix("/"), root != "/", !path.hasPrefix("~"),
          path.rangeOfCharacter(from:.controlCharacters) == nil,
          !path.split(separator:"/").contains("..") else { throw denied }
    let raw = path.hasPrefix("/") ? path : root + "/" + path
    guard raw == root || raw.hasPrefix(root+"/") else { throw denied }
    var current = ""
    for component in raw.split(separator:"/") where component != "." {
        let name = component.lowercased()
        current += "/" + component
        if [".flux-backups",".ssh",".aws",".gnupg",".kube",".git",".netrc",".npmrc",".zsh_history",".bash_history","credentials","id_rsa","id_ed25519","keychains"].contains(name)
            || name.hasPrefix(".env") || [".pem",".key",".p12"].contains(where:name.hasSuffix)
            || (try? FileManager.default.destinationOfSymbolicLink(atPath:current)) != nil { throw denied }
    }
    return current
}
